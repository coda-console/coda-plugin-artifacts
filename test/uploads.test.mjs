// 一个会话能打开的是几个根：工作目录，和宿主给的上传目录（docs/module-api.md 第 1 节）。
// 这是权限边界：每次请求现问宿主，解开链接以后再判；两个根里同名的文件各是各的；对外叫的名字原样喂回去还是那一份。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join, relative } from 'node:path';
import test from 'node:test';
import { boardsHandler } from '../plugin/lib/boards.mjs';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { findPredecessor } from '../plugin/lib/carry.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { fileIdOf, linkedFile, readMeta, writeMeta } from '../plugin/lib/files.mjs';
import { createLost } from '../plugin/lib/lost.mjs';
import { proposalsFor } from '../plugin/lib/proposals.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { ARTIFACT_KIND, registerTools, TEXT_KIND } from '../plugin/lib/tools.mjs';
import { createTuning } from '../plugin/lib/tuning.mjs';
import { mockCoda, request, SAMPLE, sleep, tempDir, waitFor, workspaceOf } from './support/mock-coda.mjs';

const NOTE = '# 附件\n\n先备份，再发布。\n\n## 二\n\n完。\n';
const PAGE = '<!doctype html>\n<html><body><p>页</p></body></html>\n';

const put = async (path, text) => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
  return path;
};

/**
 * `ws`、`up`：两个根。`s1`、`s2` 的工作目录是 ws、ws2，都带上传目录 up；`old` 是旧宿主：同一个工作目录，没有这个字段。
 * `lay(base)`：换一种摆法，回答 { ws, up }。
 */
async function world(t, { lay = (base) => ({ ws: join(base, 'ws'), up: join(base, 'uploads') }) } = {}) {
  const base = await tempDir('coda-artifacts-roots-');
  const { ws, up } = lay(base);
  const ws2 = join(base, 'ws2');
  const state = await tempDir('coda-artifacts-state-');
  for (const dir of [ws, up, ws2]) await mkdir(dir, { recursive: true });
  const threads = {
    s1: { ...workspaceOf(ws), uploadsPath: up },
    s2: { ...workspaceOf(ws2), uploadsPath: up },
    old: workspaceOf(ws),
  };
  const mock = mockCoda({ state, threads });
  const buffer = createBuffer({ host: mock.host, state, writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 });
  t.after(() => buffer.close().catch(() => {}));
  const comments = createComments({ host: mock.host, state, buffer });
  const proposals = proposalsFor(buffer, state);
  await registerTools(mock.host, { buffer, comments, proposals });
  const files = filesHandler(buffer, comments, state, { proposals });
  const boards = boardsHandler(mock.host, SAMPLE, state);
  const read = async (handler, method, path, body) => {
    const response = await request(handler, method, path, body);
    return { status: response.status, body: await response.json() };
  };
  const view = {
    open: (path, session = 's1', format = 'markdown') => read(files, 'POST', '/open', { session, path, format }),
    files: (method, path, body) => read(files, method, path, body),
    boards: (path, body) => read(boards, 'POST', path, body),
  };
  const call = (kind, operation, input, session = 's1') => mock.invoke(kind, operation, input, session);
  const text = (operation, input, session) => call(TEXT_KIND, operation, input, session);
  const artifact = (operation, input, session) => call(ARTIFACT_KIND, operation, input, session);
  const board = (operation, input, session) => call(ARTIFACT_KIND, operation, input, session);
  return { base, ws, up, ws2, state, mock, threads, buffer, comments, view, text, artifact, board };
}

const refused = async (w, path, session = 's1', code = 'outside_workspace') => {
  const { status, body } = await w.view.open(path, session);
  assert.ok(status >= 400, `${path} 不该打得开`);
  assert.equal(body.error.code, code, `${path}：${body.error.message}`);
  return body.error.message;
};

test('上传目录里的文件：写绝对路径打开，对外叫绝对路径；登记记它那个根，没有项目、不记工作树的记号', async (t) => {
  const w = await world(t);
  const file = await put(join(w.up, 'a', 'note.md'), NOTE);
  const { status, body } = await w.view.open(file);
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual([body.path, body.checkout, body.place, body.project, body.id], [file, w.up, 'uploads', null, fileIdOf(w.up, 'a/note.md', 'uploads')]);
  const meta = await readMeta(w.state, body.id);
  assert.deepEqual([meta.path, meta.checkout, meta.place, 'seat' in meta], ['a/note.md', w.up, 'uploads', false]);
  // 工作目录里的照旧：相对路径，不带 place。
  await put(join(w.ws, 'docs', 'own.md'), NOTE);
  const own = (await w.view.open(join(w.ws, 'docs', 'own.md'))).body;
  assert.deepEqual([own.path, own.id, 'place' in own, 'seat' in (await readMeta(w.state, own.id))], ['docs/own.md', fileIdOf(w.ws, 'docs/own.md'), false, true]);
});

test('对外叫的名字原样喂回去还是那一份：/open、/last、/link、每个文档工具、批注和版本工具、两种信', async (t) => {
  const w = await world(t);
  const file = await put(join(w.up, 'a', 'note.md'), NOTE);
  const { id, path } = (await w.view.open(file)).body;
  assert.equal(path, file);
  assert.equal((await w.view.open(path)).body.id, id);
  await w.view.boards('/remember', { session: 's1', id });
  assert.equal((await w.view.boards('/last', { session: 's1' })).body.path, file);
  assert.equal((await w.view.boards('/link', { session: 's1', path: file, from: id })).body.path, file);

  const read = await w.text('read', { file: path });
  assert.equal(read.file, file);
  const written = await w.text('write', { file: path, edits: [{ old: '完。', new: '写完了。' }] });
  assert.equal(written.written, true, JSON.stringify(written));
  if (written.file !== undefined) assert.equal(written.file, file);

  const thread = await w.comments.create(id, { anchor: '', label: '这里', location: {}, text: '看看这里', session: 's1' });
  assert.equal((await w.artifact('threads', { file: path })).file, file);
  assert.equal((await w.artifact('threads', { file: path, thread: thread.id })).file, file);
  assert.equal((await w.artifact('reply', { file: path, thread: thread.id, text: '好' })).file, file);
  const versions = await w.artifact('versions', { file: path });
  assert.equal(versions.file, file);
  assert.equal((await w.artifact('versions', { file: path, version: versions.current })).file, file);
  assert.equal((await w.artifact('compare', { file: path, from: 1, to: versions.current })).file, file);
  // 「我改过的全部文件」：两个根都算，叫法一样。
  await put(join(w.ws, 'own.md'), NOTE);
  await w.text('read', { file: 'own.md' });
  assert.equal((await w.text('write', { file: 'own.md', edits: [{ old: '完。', new: '改了。' }] })).written, true);
  assert.deepEqual((await w.artifact('versions', {})).files.map((one) => one.file).sort(), [file, 'own.md'].sort());
  assert.equal((await w.artifact('restore', { file: path, version: 1, current: versions.current })).restored, true);
  assert.deepEqual(await w.artifact('point', { file: path, at: [] }), { file, cleared: false });
  assert.equal((await w.artifact('resolve', { file: path, thread: thread.id })).file, file);

  const other = await w.comments.create(id, { anchor: '', label: '另一处', location: {}, text: '再看一处', session: 's1' });
  await w.comments.send(id, other.id, { session: 's1' });
  await w.comments.ask(id, { session: 's1', request: { text: '总结一下' } });
  assert.equal(w.mock.told.length, 2);
  for (const { text } of w.mock.told) assert.equal(/^(?:有人在〔(.+?) · .*|文件：(.+))$/m.exec(text).slice(1).find(Boolean), file);
});

test('正看着哪：上传目录里开着的也答，叫绝对路径；只答本会话的画面', async (t) => {
  const w = await world(t);
  const file = await put(join(w.up, 'note.md'), NOTE);
  const { id } = (await w.view.open(file)).body;
  const controller = new AbortController();
  t.after(() => controller.abort());
  const boards = filesHandler(w.buffer, w.comments, w.state);
  await request(boards, 'GET', `/files/${id}/events?view=v1`, undefined, { signal: controller.signal });
  await request(boards, 'POST', `/files/${id}/focus`, { view: 'v1', n: 1, session: 's1', visible: true, idle: 0, version: 1 });
  assert.deepEqual((await w.artifact('focus', {})).open.map((one) => one.file), [file]);
  assert.deepEqual((await w.artifact('focus', { file })).open.map((one) => one.file), [file]);
  // 上传目录是大家共用的：别的会话开着什么、选着什么不说给这个会话，点名问也一样。
  assert.deepEqual(await w.artifact('focus', {}, 's2'), { open: [] });
  assert.deepEqual(await w.artifact('focus', { file }, 's2'), { open: [] });
  assert.deepEqual(await w.artifact('focus', {}, 'old'), { open: [] });
});

test('白板工具和可调的面板：回答叫绝对路径；方案文件仍从工作目录读，不从上传目录读', async (t) => {
  const w = await world(t);
  const file = join(w.up, 'plan.board.json');
  await copyFile(SAMPLE, file);
  const got = await w.board('read', { file });
  assert.equal(got.file, file);
  const controls = [{ id: 'gap', kind: 'slider', label: '间距', min: 0, max: 40, value: 8 }];
  const compute = '(artifact, inputs) => []';
  await put(join(w.ws, 'plan.json'), JSON.stringify({ title: '松紧', controls, compute }));
  await put(join(w.up, 'only-there.json'), JSON.stringify({ title: '上传目录里的', controls, compute }));
  const at = got.elements.find((one) => one.type !== 'connector').id;
  const offered = await w.artifact('propose', { file, at, proposalFile: 'plan.json' });
  assert.ok(offered.proposal, JSON.stringify(offered));
  await assert.rejects(w.artifact('propose', { file, at, proposalFile: 'only-there.json' }), { code: 'not_found' });
  await assert.rejects(w.artifact('propose', { file, at, proposalFile: join(w.up, 'only-there.json') }), { code: 'outside_workspace' });
});

test('相对路径永远相对工作目录；写 ..、链接指到两个根之外的打不开', async (t) => {
  const w = await world(t);
  await put(join(w.up, 'note.md'), NOTE);
  const secret = await put(join(w.base, 'secret.md'), '# 外面\n');
  await refused(w, '../uploads/note.md');
  await refused(w, `${w.up}/../secret.md`);
  await refused(w, `${w.up}/x/../../secret.md`, 's1', 'not_found');
  await symlink(secret, join(w.up, 'out.md'));
  await symlink(secret, join(w.ws, 'out.md'));
  await symlink(w.base, join(w.up, 'updir'));
  for (const path of [join(w.up, 'out.md'), 'out.md', join(w.up, 'updir', 'secret.md')]) await refused(w, path);
  await assert.rejects(w.text('read', { file: join(w.up, 'out.md') }), { code: 'outside_workspace' });
  await assert.rejects(w.artifact('versions', { file: join(w.up, 'out.md') }), { code: 'outside_workspace' });
});

test('跨过去的链接照解开后的真实路径算：上传目录里指进工作目录的算工作目录的，反过来算上传目录的', async (t) => {
  const w = await world(t);
  await put(join(w.ws, 'own.md'), NOTE);
  await put(join(w.up, 'att.md'), NOTE);
  await symlink(join(w.ws, 'own.md'), join(w.up, 'to-ws.md'));
  await symlink(join(w.up, 'att.md'), join(w.ws, 'to-up.md'));
  const own = (await w.view.open(join(w.up, 'to-ws.md'))).body;
  assert.deepEqual([own.path, own.id], ['own.md', fileIdOf(w.ws, 'own.md')]);
  const att = (await w.view.open('to-up.md')).body;
  assert.deepEqual([att.path, att.id], [join(w.up, 'att.md'), fileIdOf(w.up, 'att.md', 'uploads')]);
});

test('大小写写得不一样的：解开成磁盘上的写法，还是同一个编号；带着大小写也走不出根', async (t) => {
  const w = await world(t);
  await put(join(w.up, 'Note.md'), NOTE);
  await put(join(w.base, 'secret.md'), '# 外面\n');
  const insensitive = await stat(join(w.up, 'NOTE.MD')).then(() => true, () => false);
  if (!insensitive) return t.skip('这块盘分大小写');
  const { body } = await w.view.open(join(w.up, 'NOTE.md'));
  assert.deepEqual([body.path, body.id], [join(w.up, 'Note.md'), fileIdOf(w.up, 'Note.md', 'uploads')]);
  await refused(w, join(w.base, 'UPLOADS', '..', 'SECRET.md'));
});

test('每次请求现问宿主：没有这个字段、写的不是绝对路径、中途没了，都只认工作目录', async (t) => {
  const w = await world(t);
  const file = await put(join(w.up, 'note.md'), NOTE);
  assert.match(await refused(w, file, 'old'), /不在会话的工作目录之内/);
  const { id } = (await w.view.open(file)).body;
  await w.view.boards('/remember', { session: 's1', id });
  for (const uploadsPath of [undefined, '', 'uploads', 42]) {
    w.mock.threads.s1 = { ...workspaceOf(w.ws), uploadsPath };
    await refused(w, file);
    await assert.rejects(w.artifact('versions', { file }), { code: 'outside_workspace' });
    await assert.rejects(w.text('read', { file }), { code: 'outside_workspace' });
    assert.deepEqual((await w.view.boards('/last', { session: 's1' })).body, { path: null });
    assert.equal((await w.view.boards('/link', { session: 's1', path: file, from: id })).body.error.code, 'outside_workspace');
    assert.deepEqual((await w.artifact('versions', {})).files, []);
  }
  w.mock.threads.s1 = { ...workspaceOf(w.ws), uploadsPath: w.up };
  assert.equal((await w.view.open(file)).status, 200);
  assert.equal((await w.view.boards('/last', { session: 's1' })).body.path, file);
});

test('根没了、根被换成链接：说清楚，不崩；登记过的也不再写进别处', async (t) => {
  const w = await world(t);
  const file = await put(join(w.up, 'd', 'note.md'), NOTE);
  const { id } = (await w.view.open(file)).body;
  const elsewhere = join(w.base, 'elsewhere');
  await put(join(elsewhere, 'd', 'note.md'), '# 别处\n');
  await rename(w.up, `${w.up}-gone`);
  assert.match(await refused(w, file, 's1', 'not_found'), /文件不存在/);
  await symlink(elsewhere, w.up);
  // 上传目录本身是链接：宿主给的路径解开到哪就是哪，但这份登记记的是原来那个目录，编号另算。
  const moved = (await w.view.open(file)).body;
  assert.notEqual(moved.id, id);
  w.mock.threads.s1 = workspaceOf(w.ws);
  await refused(w, file);
  await w.buffer.close();
  const again = createBuffer({ host: w.mock.host, state: w.state });
  t.after(() => again.close().catch(() => {}));
  await assert.rejects(again.snapshot(id), (error) => ['outside_workspace', 'not_found'].includes(error.code));
  assert.equal(await readFile(join(elsewhere, 'd', 'note.md'), 'utf8'), '# 别处\n');
});

test('登记以后里面的文件夹换成链接：读写照旧拒绝', async (t) => {
  const w = await world(t);
  const file = await put(join(w.up, 'd', 'note.md'), NOTE);
  const { id } = (await w.view.open(file)).body;
  await w.buffer.close();
  const outside = join(w.base, 'outside');
  await put(join(outside, 'note.md'), '# 外面\n');
  await rename(join(w.up, 'd'), join(w.up, 'd-moved'));
  await symlink(outside, join(w.up, 'd'));
  const again = createBuffer({ host: w.mock.host, state: w.state });
  t.after(() => again.close().catch(() => {}));
  await assert.rejects(again.write(id, [{ op: 'update', path: 'text/body', patch: { text: '改\n' } }], { actor: 'person', session: 's1' }), { code: 'outside_workspace' });
  await assert.rejects(again.open({ session: 's1', path: file }), { code: 'outside_workspace' });
  assert.equal(await readFile(join(outside, 'note.md'), 'utf8'), '# 外面\n');
});

test('打开以后文件本身换成指到外面的链接：读写照旧拒绝，参数文件排先后也不去读外面的', async (t) => {
  const w = await world(t);
  const file = await put(join(w.up, 'd', 'note.md'), NOTE);
  const tune = await put(join(w.up, 'feel.tune'), '{ "gravity": 1, "shake": 2 }\n');
  const { id } = (await w.view.open(file)).body;
  const tuned = (await w.view.open(tune, 's1', 'tune')).body;
  const tuning = createTuning({ buffer: w.buffer, state: w.state, port: 0 });
  t.after(() => tuning.close());
  const names = async () => (await tuning.arranged(tuned.id, await w.buffer.snapshot(tuned.id))).documents.map((one) => one.path);
  const before = await names();
  assert.deepEqual(before, ['keys/gravity', 'keys/shake']);
  const outside = await put(join(w.base, 'outside', 'note.md'), '# 外面\n');
  const other = await put(join(w.base, 'outside', 'feel.tune'), '{ "shake": 2, "gravity": 1 }\n');
  await rm(tune);
  await symlink(other, tune);
  assert.deepEqual(await names(), before);
  await w.buffer.close();
  await rm(file);
  await symlink(outside, file);
  const again = createBuffer({ host: w.mock.host, state: w.state });
  t.after(() => again.close().catch(() => {}));
  await assert.rejects(again.snapshot(id), { code: 'outside_workspace' });
  await assert.rejects(again.write(id, [{ op: 'update', path: 'text/body', patch: { text: '改\n' } }], { actor: 'person', session: 's1' }), { code: 'outside_workspace' });
  await assert.rejects(again.open({ session: 's1', path: file }), { code: 'outside_workspace' });
  assert.equal(await readFile(outside, 'utf8'), '# 外面\n');
});

test('还在内存里时文件换成指到外面的链接：不往外面写，也不去盯外面那个', async (t) => {
  const w = await world(t);
  const file = await put(join(w.up, 'note.md'), NOTE);
  const { id } = (await w.view.open(file)).body;
  const outside = await put(join(w.base, 'outside', 'note.md'), '# 外面\n');
  const watched = t.mock.method(fs, 'watch');
  syncBuiltinESMExports();
  t.after(() => {
    watched.mock.restore();
    syncBuiltinESMExports();
  });
  await rm(file);
  await symlink(outside, file);
  await w.buffer.snapshot(id, { checkDisk: true });
  await w.buffer.write(id, [{ op: 'update', path: 'text/body', patch: { text: '改\n' } }], { actor: 'person', session: 's1' });
  await w.buffer.flush(id);
  assert.equal((await w.buffer.snapshot(id, { checkDisk: true })).problem.code, 'outside_workspace');
  assert.equal(await readFile(outside, 'utf8'), '# 外面\n');
  assert.deepEqual(watched.mock.calls.map((call) => call.arguments[0]).filter((path) => path === file || path === outside), []);
  w.buffer.close().catch(() => {}); // 改动写不回去，关闭以失败结束
});

test('指给人看：上传目录里的只亮给本会话开着的画面，别的会话的不亮、不报、也收不掉', async (t) => {
  const w = await world(t);
  const file = await put(join(w.up, 'note.md'), NOTE);
  const { id } = (await w.view.open(file)).body;
  const controller = new AbortController();
  t.after(() => controller.abort());
  const handler = filesHandler(w.buffer, w.comments, w.state);
  const show = async (view, session) => {
    await request(handler, 'GET', `/files/${id}/events?view=${view}`, undefined, { signal: controller.signal });
    await request(handler, 'POST', `/files/${id}/focus`, { view, n: 1, session, visible: true, idle: 0, version: 1 });
  };
  const lit = async (session) => (await (await request(handler, 'GET', `/files/${id}/focus?session=${session}`)).json()).point?.spots.map((one) => one.label) ?? null;
  await show('v1', 's1');
  const theirs = await w.artifact('point', { file, at: '先备份' }, 's2');
  assert.deepEqual([theirs.shown, theirs.views, await lit('s1'), await lit('s2')], [false, undefined, null, null]);
  await show('v2', 's2');
  const mine = await w.artifact('point', { file, at: '先备份' }, 's2');
  assert.deepEqual([mine.shown, mine.views], [true, [{ here: true }]]);
  assert.deepEqual([await lit('s1'), (await lit('s2'))?.length], [null, 1]);
  assert.deepEqual(await w.artifact('point', { file, at: [] }, 's1'), { file, cleared: false });
  assert.equal((await lit('s2'))?.length, 1);
  assert.deepEqual(await w.artifact('point', { file, at: [] }, 's2'), { file, cleared: true });
  assert.equal(await lit('s2'), null);
  // 工作目录里的照旧：开着的都亮，写着是谁指的。
  await put(join(w.ws, 'own.md'), NOTE);
  w.mock.threads.s2 = w.mock.threads.s1;
  const own = (await w.view.open('own.md')).body.id;
  for (const [view, session] of [['v3', 's1'], ['v4', 's2']]) {
    await request(handler, 'GET', `/files/${own}/events?view=${view}`, undefined, { signal: controller.signal });
    await request(handler, 'POST', `/files/${own}/focus`, { view, n: 1, session, visible: true, idle: 0, version: 1 });
  }
  assert.equal((await w.artifact('point', { file: 'own.md', at: '先备份' }, 's2')).views.length, 2);
  for (const session of ['s1', 's2']) assert.equal((await (await request(handler, 'GET', `/files/${own}/focus?session=${session}`)).json()).point.session, 's2');
});

test('「上次打开」只接回同一份：工作目录换成罩着上传目录的、换成上传目录本身，都从首页开始', async (t) => {
  const w = await world(t);
  const file = await put(join(w.up, 'd', 'note.md'), NOTE);
  const { id } = (await w.view.open(file)).body;
  await w.view.boards('/remember', { session: 's1', id });
  const last = async () => (await w.view.boards('/last', { session: 's1' })).body.path;
  assert.equal(await last(), file);
  // 上传根还在，可是照这个名字打开的已经是工作目录里的那一份登记：批注、版本都不是记下的那些。
  for (const ws of [w.base, w.up]) {
    w.mock.threads.s1 = { ...workspaceOf(ws), uploadsPath: w.up };
    assert.notEqual((await w.view.open(file)).body.id, id);
    assert.equal(await last(), null);
  }
  w.mock.threads.s1 = { ...workspaceOf(w.ws2), uploadsPath: w.up };
  assert.equal(await last(), file, '换到不相干的工作目录：还是那一份');
  // 反过来：记下的是工作目录里的，后来那个目录只当上传目录用。
  w.mock.threads.s1 = workspaceOf(w.up);
  await w.view.boards('/remember', { session: 's1', id: (await w.view.open(file)).body.id });
  assert.equal(await last(), 'd/note.md');
  w.mock.threads.s1 = { ...workspaceOf(w.ws), uploadsPath: w.up };
  assert.equal(await last(), null);
});

/** 上传目录里打开着一篇文档。`show(view, session)`：那个会话的一块画面连上、报到；`drawn()`：画面取到的这一份的标记。 */
async function attached(t) {
  const w = await world(t);
  const file = await put(join(w.up, 'note.md'), NOTE);
  const { id } = (await w.view.open(file)).body;
  const controller = new AbortController();
  t.after(() => controller.abort());
  const handler = filesHandler(w.buffer, w.comments, w.state);
  const show = async (view, session) => {
    await request(handler, 'GET', `/files/${id}/events?view=${view}`, undefined, { signal: controller.signal });
    await request(handler, 'POST', `/files/${id}/focus`, { view, n: 1, session, visible: true, idle: 0, version: 1 });
  };
  const drawn = async (session = 's1') => (await request(handler, 'GET', `/files/${id}/focus?session=${session}`)).json();
  return { w, file, id, handler, show, drawn };
}

test('上传目录里的看这儿：回答里的名字原样喂回去，收得掉同一处', async (t) => {
  const { w, file, show, drawn } = await attached(t);
  await show('v1', 's1');
  const pointed = await w.artifact('point', { file, at: '先备份' });
  assert.deepEqual([pointed.file, pointed.shown], [file, true]);
  assert.deepEqual(await w.artifact('point', { file: pointed.file, at: [] }), { file, cleared: true });
  assert.equal((await drawn()).point, null);
});

test('上传目录里的在改这儿：别的会话开着、本会话没开时说没有画面开着，框照记、不画给那一个；名字原样喂回去收得掉', async (t) => {
  const { w, file, show, drawn } = await attached(t);
  await show('v1', 's2');
  const unseen = await w.artifact('point', { file, at: '先备份', work: true, say: '在改这句' });
  assert.deepEqual([unseen.file, unseen.framed, unseen.shown], [file, true, false]);
  assert.match(unseen.message, /没有画面开着/);
  assert.deepEqual([(await drawn()).work.map((one) => one.session), (await drawn('s2')).work], [['s1'], []]);
  await show('v2', 's1');
  const seen = await w.artifact('point', { file: unseen.file, at: '先备份', work: true, say: '在改这句' });
  assert.deepEqual([seen.shown, seen.message], [true, undefined]);
  assert.deepEqual(await w.artifact('point', { file: seen.file, at: [], work: true }), { file, cleared: true });
  assert.deepEqual((await drawn()).work ?? [], []);
});

test('上传目录里的在改这儿：框只画给圈它的那个会话，各收各的；工作目录里的两边都画', async (t) => {
  const { w, file, handler, show, drawn } = await attached(t);
  await show('v1', 's1');
  await show('v2', 's2');
  const frames = async () => Promise.all(['s1', 's2'].map(async (session) => (await drawn(session)).work.map((one) => one.session)));
  const circle = (session, more, path = file) => w.artifact('point', { file: path, at: '先备份', work: true, ...more }, session);
  assert.equal((await circle('s2')).shown, true);
  assert.deepEqual(await frames(), [[], ['s2']]);
  assert.equal((await circle('s1')).shown, true);
  assert.deepEqual(await frames(), [['s1'], ['s2']]);
  // 同一轮里又圈同一处、换一句话：还是只给自己。
  await circle('s2', { say: '换一句' });
  assert.deepEqual(await frames(), [['s1'], ['s2']]);
  await circle('s1', { at: [] });
  assert.deepEqual(await frames(), [[], ['s2']]);

  await put(join(w.ws, 'own.md'), NOTE);
  const own = (await w.view.open('own.md')).body.id;
  await circle('old', {}, 'own.md'); // 和 s1 同一个工作目录
  const seen = await Promise.all(['s1', 'old'].map(async (session) => (await (await request(handler, 'GET', `/files/${own}/focus?session=${session}`)).json()).work.map((one) => one.session)));
  assert.deepEqual(seen, [['old'], ['old']]);
});

test('上传目录里的想问你：回答里的名字读得到那条、再问不另开；点了答法交给提问的会话，信里写的也是这个名字', async (t) => {
  const { w, file, id, handler } = await attached(t);
  const ask = { at: '先备份', say: '这句还要吗？', choices: ['要', '不要'] };
  const asked = await w.artifact('point', { file, ...ask });
  assert.equal(asked.file, file);
  assert.equal((await w.artifact('threads', { file: asked.file, thread: asked.thread })).thread.id, asked.thread);
  assert.equal((await w.artifact('point', { file: asked.file, ...ask })).thread, asked.thread);
  // 页面这时选着的是另一个会话：答法照样回给提问的那个。
  const post = async (action, body) => (await request(handler, 'POST', `/files/${id}/comments/${action}`, body)).status;
  assert.equal(await post('reply', { thread: asked.thread, text: '不要', choice: true, operation: 'op-1' }), 200);
  assert.equal(await post('send', { thread: asked.thread, session: 's2', to: 's2', operation: 'op-1' }), 200);
  assert.deepEqual(w.mock.told.map((one) => one.session), ['s1']);
  assert.ok(w.mock.told[0].text.includes(file), w.mock.told[0].text);
});

for (const [name, lay] of [
  ['上传目录在工作目录里', (base) => ({ ws: join(base, 'ws'), up: join(base, 'ws', 'uploads') })],
  ['工作目录在上传目录里', (base) => ({ ws: join(base, 'uploads', 'ws'), up: join(base, 'uploads') })],
]) {
  test(`两个目录套着（${name}）：都算工作目录的，编号和没有上传目录时一样`, async (t) => {
    const w = await world(t, { lay });
    await put(join(w.ws, 'a.md'), NOTE);
    const inner = w.up.startsWith(w.ws) ? await put(join(w.up, 'b.md'), NOTE) : join(w.ws, 'a.md');
    const rel = inner.slice(w.ws.length + 1);
    const withUploads = (await w.view.open(inner)).body;
    const without = (await w.view.open(inner, 'old')).body;
    assert.deepEqual([withUploads.path, withUploads.id, without.id], [rel, fileIdOf(w.ws, rel), fileIdOf(w.ws, rel)]);
    assert.equal((await w.view.open(rel)).body.id, withUploads.id);
  });
}

test('两个目录里同名的文件各是各的：编号、批注、版本、上次打开、发给谁', async (t) => {
  const w = await world(t);
  await put(join(w.ws, 'd', 'same.md'), NOTE);
  const there = await put(join(w.up, 'd', 'same.md'), NOTE);
  const own = (await w.view.open('d/same.md')).body;
  const att = (await w.view.open(there)).body;
  assert.notEqual(own.id, att.id);
  await w.comments.create(att.id, { anchor: '', label: '附件上的', location: {}, text: '附件上的话', session: 's1' });
  assert.equal((await w.artifact('threads', { file: 'd/same.md' })).threads.length, 0);
  assert.equal((await w.artifact('threads', { file: there })).threads.length, 1);
  await w.text('read', { file: there });
  assert.equal((await w.text('write', { file: there, edits: [{ old: '完。', new: '只改附件。' }] })).written, true);
  assert.equal((await w.artifact('versions', { file: 'd/same.md' })).current, 1);
  await w.view.boards('/remember', { session: 's1', id: att.id });
  assert.equal((await w.view.boards('/last', { session: 's1' })).body.path, there);
  await w.view.boards('/remember', { session: 's1', id: own.id });
  assert.equal((await w.view.boards('/last', { session: 's1' })).body.path, 'd/same.md');
  // 首页「最近」只列工作目录的。
  assert.deepEqual((await w.view.boards('/recent', { session: 's1' })).body.files.map((one) => one.path), ['d/same.md']);
});

test('上传目录里的批注只发给打开它的会话；收信的会话照信里的名字找不到这一份的，不发', async (t) => {
  const w = await world(t);
  const file = await put(join(w.up, 'note.md'), NOTE);
  const { id } = (await w.view.open(file)).body;
  const listed = (await w.view.boards('/sessions', { session: 's1', id })).body;
  assert.deepEqual([listed.listed, listed.sessions.map((one) => [one.id, one.current])], [true, [['s1', true]]]);
  const thread = await w.comments.create(id, { anchor: '', label: '这里', location: {}, text: '看看', session: 's1' });
  // 没有上传目录的会话够不着；工作目录罩着上传目录的会话，照这个名字找到的是另一份记录。
  w.mock.threads.wide = workspaceOf(w.base);
  for (const to of ['old', 'wide']) await assert.rejects(w.comments.send(id, thread.id, { session: 's1', to }), { code: 'invalid' });
  assert.equal(w.mock.told.length, 0);
  await w.comments.send(id, thread.id, { session: 's1', to: 's2' });
  assert.deepEqual(w.mock.told.map((one) => one.session), ['s2']);
});

test('同一个目录在这边是工作目录、在那边是上传目录：各登记各的，怎么交替打开都不改对方的叫法，信也不送错', async (t) => {
  const w = await world(t);
  const file = await put(join(w.up, 'note.md'), NOTE);
  await put(join(w.ws, 'note.md'), '# 工作目录里同名的\n');
  w.mock.threads.own = workspaceOf(w.up);
  const own = (await w.view.open('note.md', 'own')).body;
  const att = (await w.view.open(file)).body;
  assert.notEqual(own.id, att.id);
  assert.deepEqual([own.path, att.path], ['note.md', file]);
  const talk = async (id, session) => (await w.comments.create(id, { anchor: '', label: '这里', location: {}, text: '看看', session })).id;
  const [ours, theirs] = [await talk(own.id, 'own'), await talk(att.id, 's1')];
  for (const [path, session, id] of [['note.md', 'own', own.id], [file, 's1', att.id], [file, 'own', own.id], [file, 's2', att.id], ['note.md', 'own', own.id]]) {
    assert.equal((await w.view.open(path, session)).body.id, id, `${session} 打开 ${path}`);
    assert.deepEqual([(await readMeta(w.state, own.id)).place, (await readMeta(w.state, att.id)).place], [undefined, 'uploads']);
    // 那边照「note.md」找到的是它自己工作目录里的；这边照绝对路径找到的是这边那一份。
    await assert.rejects(w.comments.send(own.id, ours, { session: 'own', to: 's1' }), { code: 'invalid' });
    await assert.rejects(w.comments.send(att.id, theirs, { session: 's1', to: 'own' }), { code: 'invalid' });
  }
  assert.equal(w.mock.told.length, 0);
  await w.comments.send(own.id, ours, { session: 'own', to: 'own' });
  await w.comments.send(att.id, theirs, { session: 's1', to: 's2' });
  assert.deepEqual(w.mock.told.map((one) => [one.session, /^有人在〔(.+?) · /.exec(one.text)[1]]), [['own', 'note.md'], ['s2', file]]);
  // 各自改一笔：版本列表里叫的是自己那边的名字，「最近」只列一次。
  for (const [session, words] of [['own', '这边改的。'], ['s1', '那边改的。']]) {
    await w.text('read', { file }, session);
    assert.equal((await w.text('write', { file, edits: [{ old: '## 二', new: `${words}\n\n## 二` }] }, session)).written, true);
    await w.buffer.flush(session === 'own' ? own.id : att.id);
  }
  const listed = async (session) => (await w.artifact('versions', {}, session)).files.map((one) => one.file);
  assert.deepEqual([await listed('own'), await listed('s1')], [['note.md'], [file]]);
  assert.deepEqual((await w.view.boards('/recent', { session: 'own' })).body.files.map((one) => one.path), ['note.md']);
  assert.match(await readFile(file, 'utf8'), /这边改的。[^]*那边改的。/);
});

for (const [what, rootOf] of [['同一个目录的两种用法', (w) => w.up], ['工作目录罩着上传目录', (w) => w.base]]) {
  test(`同一个文件有两份登记（${what}），两边同时存：后存的先看到先存的，两处改动都在盘上`, async (t) => {
    const w = await world(t);
    const file = await put(join(w.up, 'note.md'), NOTE);
    w.mock.threads.own = workspaceOf(rootOf(w));
    const name = relative(rootOf(w), file);
    const [own, att] = [(await w.view.open(name, 'own')).body.id, (await w.view.open(file)).body.id];
    assert.notEqual(own, att);
    for (const [path, session, old, words] of [[name, 'own', '先备份，再发布。', '这边改的。'], [file, 's1', '完。', '那边改的。']]) {
      await w.text('read', { file: path }, session);
      assert.equal((await w.text('write', { file: path, edits: [{ old, new: words }] }, session)).written, true);
    }
    // 头一个要改名的停住，等另一个也走到改名（没排队时两个都已经核对过了）；排着队的到不了，过一会儿就放行。
    const { rename: real } = fs.promises;
    const both = Promise.withResolvers();
    let arrived = 0;
    fs.promises.rename = async (from, to) => {
      if (to === file && (arrived += 1) >= 2) both.resolve();
      if (to === file) await Promise.race([both.promise, sleep(300)]);
      return real(from, to);
    };
    syncBuiltinESMExports();
    t.after(() => {
      fs.promises.rename = real;
      syncBuiltinESMExports();
    });
    const saved = async (id) => (await w.buffer.flush(id), (await w.buffer.snapshot(id)).saved);
    await Promise.all([own, att].map((id) => waitFor(() => saved(id), '存下了')));
    assert.match(await readFile(file, 'utf8'), /这边改的。[^]*那边改的。/);
    // 先存的那一份随后也认出后存的，两边一样。
    const textIn = async (id) => (await w.buffer.snapshot(id, { checkDisk: true })).documents.find((one) => one.path === 'text/body').data.text;
    assert.deepEqual([await textIn(own), await textIn(att)], Array(2).fill(await readFile(file, 'utf8')));
  });
}

test('上传目录里的不参加接着用，也不进找回', async (t) => {
  const w = await world(t);
  const file = await put(join(w.up, 'note.md'), NOTE);
  const { id } = (await w.view.open(file)).body;
  await w.buffer.close();
  // 登记里哪怕带着项目，也照样挡在前面。
  const meta = { ...await readMeta(w.state, id), project: { id: 'project-1' } };
  await writeMeta(w.state, meta);
  const twin = { ...meta, id: fileIdOf(w.ws, 'note.md'), checkout: w.ws };
  delete twin.place;
  assert.equal(await findPredecessor(w.state, twin, NOTE), null);
  await rm(w.up, { recursive: true, force: true });
  const lost = createLost({ host: w.mock.host, state: w.state, buffer: w.buffer });
  assert.deepEqual(await lost.list('s1'), { files: [], total: 0 });
  await lost.settled();
});

test('文档里的链接：从上传目录的哪份点的，就限在上传目录里；工作目录的照旧', async (t) => {
  const w = await world(t);
  await put(join(w.ws, 'own.md'), NOTE);
  await put(join(w.up, 'd', 'a.md'), NOTE);
  const next = await put(join(w.up, 'd', 'b.md'), NOTE);
  const pdf = await put(join(w.up, 'x.pdf'), 'pdf');
  const secret = await put(join(w.base, 'secret.md'), '# 外面\n');
  await symlink(secret, join(w.up, 'out.md'));
  await symlink(join(w.ws, 'own.md'), join(w.up, 'to-ws.md'));
  await symlink(next, join(w.ws, 'to-up.md'));
  const from = (await w.view.open(join(w.up, 'd', 'a.md'))).body.id;
  const own = (await w.view.open('own.md')).body.id;
  const link = async (path, more = { from }) => (await w.view.boards('/link', { session: 's1', path, ...more })).body;
  assert.deepEqual(await link(next), { path: next, absolute: next, format: 'markdown' });
  assert.deepEqual(await link(pdf), { path: pdf, absolute: pdf, format: null });
  for (const path of [secret, join(w.up, 'out.md'), join(w.ws, 'own.md'), join(w.up, 'to-ws.md')]) assert.equal((await link(path)).error?.code, 'outside_workspace', path);
  assert.equal((await link(`${w.up}/d/../x.pdf`)).error.code, 'invalid');
  // 绝对路径不带「从哪份点的」、带的是工作目录里那份的，都不收。
  assert.equal((await link(next, {})).error.code, 'invalid');
  assert.equal((await link(next, { from: own })).error.code, 'outside_workspace');
  assert.equal((await link(next, { from: '0'.repeat(24) })).error.code, 'not_found');
  // 相对路径（工作目录文档里的、批注里的）照旧只认工作目录。
  assert.equal((await link('own.md')).path, 'own.md');
  assert.equal((await link('to-up.md', {})).error.code, 'outside_workspace');
  await assert.rejects(linkedFile(w.mock.host, w.state, { session: 'old', path: next, from }), { code: 'outside_workspace' });
});

test('上传目录里的网页：旁边的文件只给它自己那个文件夹里的；直接放在最上一层的一个都不给', async (t) => {
  const w = await world(t);
  await put(join(w.up, 'top.html'), PAGE);
  await put(join(w.up, 'other.css'), 'b{}');
  await put(join(w.up, 'site', 'index.html'), PAGE);
  await put(join(w.up, 'site', 'a.css'), 'a{}');
  await put(join(w.ws, 'page.html'), PAGE);
  await put(join(w.ws, 'style.css'), 'i{}');
  const handler = filesHandler(w.buffer, w.comments, w.state);
  const beside = async (path, name) => {
    const { id } = (await w.view.open(path, 's1', 'html')).body;
    return (await request(handler, 'GET', `/files/${id}/page/1/${name}`)).status;
  };
  assert.equal(await beside(join(w.up, 'top.html'), 'other.css'), 404);
  assert.equal(await beside(join(w.up, 'top.html'), 'site/a.css'), 404);
  assert.equal(await beside(join(w.up, 'site', 'index.html'), 'a.css'), 200);
  assert.equal(await beside(join(w.up, 'site', 'index.html'), '../other.css'), 404);
  assert.equal(await beside(join(w.up, 'top.html'), 'index.html'), 200, '它自己照给');
  assert.equal(await beside('page.html', 'style.css'), 200, '工作目录最上一层的照旧');
});

test('报错里的叫法也是那一个名字', async (t) => {
  const w = await world(t);
  const file = await put(join(w.up, 'd', 'note.md'), NOTE);
  const { id } = (await w.view.open(file)).body;
  await w.buffer.close();
  await rm(join(w.up, 'd'), { recursive: true, force: true });
  const again = createBuffer({ host: w.mock.host, state: w.state });
  t.after(() => again.close().catch(() => {}));
  await assert.rejects(again.snapshot(id), (error) => error.message.includes(file));
});
