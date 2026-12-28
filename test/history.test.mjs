// 版本（plugin/lib/history.mjs、缓冲层的版本号和恢复、agent 工具 versions / version / compare / restore、视图用的 history 路由）。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fsp, { appendFile, chmod, copyFile, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { elementForAgent } from '../plugin/lib/formats/board-elements.mjs';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { boardFormat } from '../plugin/lib/formats/board.mjs';
import { CHECKPOINT_EVERY, groupVersions } from '../plugin/lib/history.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { sha256 } from '../plugin/lib/files.mjs';
import { registerTools } from '../plugin/lib/tools.mjs';
import { kindOf, readJson, readLines, readOps, request, setup, tempDir, waitFor, workspaceOf } from './support/mock-coda.mjs';

const FILE = 'board.board.json';
const OPTIONS = { writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 };

// `open` 为假时不打开文件（源文件已经删掉的情形）。
async function start(t, env, { open = true, ...options } = {}) {
  env ??= await setup();
  const buffer = createBuffer({ host: env.mock.host, state: env.state, ...OPTIONS, ...options });
  t.after(() => buffer.close().catch(() => {}));
  const comments = createComments({ host: env.mock.host, state: env.state, buffer });
  await registerTools(env.mock.host, { buffer, comments });
  const id = open ? (await buffer.open({ session: 's1', path: FILE })).id : null;
  const call = (operation, input, session = 's1') => env.mock.invoke(kindOf(operation), operation, input, session);
  const handler = filesHandler(buffer, comments, env.state);
  return { ...env, buffer, id, call, handler };
}

// 现在的白板：只留进文件的文档（board/meta、elements/<id>），路径 → 文档。图片的 data URL 换成摘要，和 agent 工具 version 给的一样（sha256 照样核对内容）。
const board = async (buffer, id) => Object.fromEntries((await buffer.snapshot(id)).documents.filter((doc) => doc.path === 'board/meta' || doc.path.startsWith('elements/')).map((doc) => [doc.path, elementForAgent(doc.data)]));
// agent 工具 version 的 full 结果 → 同样的形状。
const asBoard = (full) => Object.fromEntries([['board/meta', full.meta], ...full.elements.map(({ id, data }) => [`elements/${id}`, data])]);
const edit = (id, text) => [{ op: 'update', path: `elements/${id}`, patch: { text } }];
async function replaceExternally(file, change) {
  const value = await readJson(file);
  change(value.items, value);
  await writeFile(`${file}.external`, JSON.stringify(value, null, 2));
  await rename(`${file}.external`, file);
}

test('列出合并规则：同一会话、同一身份、相隔不超过 2 分钟的连续版本合成一条；agent 每批、恢复各自一条', () => {
  const at = (seconds) => new Date(Date.UTC(2026, 11, 10, 10, 0, seconds)).toISOString();
  const batch = (v, seconds, actor, session, path, extra = {}) => ({ v, at: at(seconds), actor, session, ...extra, entries: [{ path, before: { v: v - 1 }, after: { v } }] });
  const history = {
    format: boardFormat,
    versions: [
      { v: 1, at: at(0), actor: 'external', session: null, entries: [{ path: 'board/meta', before: null, after: { v: 1 } }, { path: 'elements/a', before: null, after: { v: 1 } }, { path: 'elements/c', before: null, after: { text: '原来的' } }] },
      batch(2, 10, 'person', 's1', 'elements/a'),
      { ...batch(3, 100, 'person', 's1', 'elements/b'), entries: [ // 相隔 90 秒：合进上一条；c 在这一条里改了又改回
        { path: 'elements/b', before: { v: 2 }, after: { v: 3 } },
        { path: 'elements/c', before: { text: '原来的' }, after: { text: '临时' } },
        { path: 'elements/c', before: { text: '临时' }, after: { text: '原来的' } },
      ] },
      batch(4, 300, 'person', 's1', 'elements/a'), // 相隔 200 秒：新的一条
      batch(5, 301, 'person', 's2', 'elements/a'), // 别的会话
      batch(6, 302, 'agent', 's1', 'elements/a'),
      batch(7, 303, 'agent', 's1', 'elements/a'), // agent 每批单独
      batch(8, 304, 'person', 's1', 'elements/a', { restoredFrom: 2 }), // 恢复单独
      batch(9, 305, 'person', 's1', 'elements/a'),
    ],
  };
  const groups = groupVersions(history);
  assert.deepEqual(groups.map((group) => [group.from, group.version, group.actor, group.session]).reverse(), [
    [1, 1, 'external', null],
    [2, 3, 'person', 's1'],
    [4, 4, 'person', 's1'],
    [5, 5, 'person', 's2'],
    [6, 6, 'agent', 's1'],
    [7, 7, 'agent', 's1'],
    [8, 8, 'person', 's1'],
    [9, 9, 'person', 's1'],
  ]);
  const merged = groups.find((group) => group.version === 3);
  assert.deepEqual([merged.first, merged.at, merged.elements, merged.meta], [at(10), at(100), { count: 2, ids: ['a', 'b'] }, false], '改了又改回的 c 不算');
  assert.deepEqual(groups.at(-1).changes, [{ path: 'board/meta', op: 'added' }, { path: 'elements/a', op: 'added' }, { path: 'elements/c', op: 'added' }]);
  assert.equal(groups.find((group) => group.version === 8).restoredFrom, 2);
});

test('按文件列出：载入、人、agent、外部改动各带会话和身份；mine 只看自己的会话', async (t) => {
  const { buffer, id, call, file, handler } = await start(t);
  await buffer.write(id, edit('e3', '人改 1'), { actor: 'person', session: 's1' });
  await buffer.write(id, edit('e4', '人改 2'), { actor: 'person', session: 's1' });
  await buffer.write(id, [{ op: 'update', path: 'board/inks', patch: { colors: { a: '#fff' } } }], { actor: 'person', session: 's1' }); // 不进文件：不是版本
  const { elements } = await call('read', { file: FILE });
  const hash = (name) => elements.find((element) => element.id === name).hash;
  await call('write', { file: FILE, writes: [{ op: 'update', path: 'elements/e3', patch: { text: 'agent 1' }, ifMatch: hash('e3') }] });
  await call('write', { file: FILE, writes: [{ op: 'update', path: 'elements/e5', patch: { text: 'agent 2' }, ifMatch: hash('e5') }] });
  await buffer.write(id, edit('e8', '别的会话的人'), { actor: 'person', session: 's2' });
  await buffer.flush(id);
  await replaceExternally(file, (items) => (items.find((item) => item.id === 'e2').text = '外部改的'));
  await waitFor(async () => (await board(buffer, id))['elements/e2'].text === '外部改的');

  const listed = await call('versions', { file: FILE });
  assert.equal(listed.file, FILE);
  assert.equal(listed.current, 7);
  assert.deepEqual(listed.versions.map((v) => [v.version, v.from, v.actor, v.session, v.mine, v.elements.ids]), [
    [7, 7, 'external', null, false, ['e2']],
    [6, 6, 'person', 's2', false, ['e8']],
    [5, 5, 'agent', 's1', true, ['e5']],
    [4, 4, 'agent', 's1', true, ['e3']],
    [3, 2, 'person', 's1', true, ['e3', 'e4']],
    [1, 1, 'external', null, false, listed.versions.at(-1).elements.ids],
  ]);
  assert.ok(listed.versions.at(-1).elements.count > 5 && listed.versions.at(-1).meta, '第一个版本是载入时的整块白板');
  assert.ok(listed.versions.every((v) => !Number.isNaN(Date.parse(v.at)) && !Number.isNaN(Date.parse(v.first))));
  const mine = await call('versions', { file: FILE, mine: true });
  assert.deepEqual(mine.versions.map((v) => v.version), [5, 4, 3]);
  // 视图的路由：scope 为 session 时只列这个会话的。
  const response = await request(handler, 'POST', `/files/${id}/history`, { session: 's2', scope: 'session' });
  const scoped = await response.json();
  assert.equal(scoped.current, 7);
  assert.deepEqual(scoped.versions.map((v) => [v.version, v.actor, v.session, v.elements.ids]), [[6, 'person', 's2', ['e8']]]);
});

test('按会话列出：跨文件，只列这个会话在它工作目录里改过的文件；别的工作树的不列', async (t) => {
  const env = await setup();
  await writeFile(join(env.workspace, 'second.board.json'), await readFile(env.file, 'utf8'));
  await writeFile(join(env.workspace, 'untouched.board.json'), await readFile(env.file, 'utf8'));
  const other = await tempDir('coda-artifacts-ws-');
  await writeFile(join(other, FILE), await readFile(env.file, 'utf8'));
  env.mock.threads.s2 = workspaceOf(env.workspace);
  env.mock.threads.s3 = workspaceOf(other);
  const { buffer, call } = await start(t, env);
  const open = async (path, session = 's1') => (await buffer.open({ session, path })).id;
  await buffer.write(await open(FILE), edit('e3', '一'), { actor: 'person', session: 's1' });
  await buffer.write(await open('second.board.json'), edit('e3', '二'), { actor: 'person', session: 's1' });
  await buffer.write(await open('untouched.board.json'), edit('e3', '别的会话'), { actor: 'person', session: 's2' });
  await buffer.write(await open(FILE, 's3'), edit('e3', '别的工作树'), { actor: 'person', session: 's1' }); // 同一会话编号，检出目录不同
  const answer = await call('versions', {});
  assert.equal(answer.session, 's1');
  assert.deepEqual(answer.files.map((one) => one.file).sort(), [FILE, 'second.board.json']);
  for (const one of answer.files) {
    assert.deepEqual(one.versions.map((v) => [v.version, v.actor, v.session, v.elements.ids]), [[2, 'person', 's1', ['e3']]]);
    assert.equal(one.current, 2);
  }
  assert.deepEqual((await call('versions', {}, 's2')).files.map((one) => one.file), ['untouched.board.json']);
});

test('读出的版本和当时的白板一致：人、agent、外部改动、释放期间文件被改、快照之后的版本都对得上', async (t) => {
  const env = await setup();
  let { buffer, id, file } = await start(t, env);
  const seen = new Map(); // 版本 → 当时的白板
  const remember = async () => seen.set((await buffer.snapshot(id)).version, await board(buffer, id));
  await remember(); // 载入版本
  await buffer.write(id, [...edit('e3', '人改的'), { op: 'delete', path: 'elements/e8' }], { actor: 'person', session: 's1' });
  await remember();
  await buffer.write(id, [{ op: 'set', path: 'elements/n1', data: { type: 'text', x: 0, y: 900, text: '新的' } }, { op: 'update', path: 'board/meta', patch: { title: '新标题' } }], { actor: 'agent', session: 's1' });
  await remember();
  // 还没写回时外部改了文件：两边合并，外部改动是一个版本。
  await replaceExternally(file, (items) => (items.find((item) => item.id === 'e4').text = '外部改的'));
  // 合并先改内存、再记日志：等版本号也跟上（version 只算记进 ops.jsonl 的）。
  await waitFor(async () => (await board(buffer, id))['elements/e4'].text === '外部改的' && (await buffer.snapshot(id)).version === 4);
  await remember();
  await buffer.close();
  // 没载入时文件被改：重新载入时记一个载入版本（外部）。
  await replaceExternally(file, (items) => (items.find((item) => item.id === 'e5').text = '没载入时改的'));
  const restarted = await start(t, env);
  assert.equal(restarted.id, id);
  buffer = restarted.buffer;
  await remember();
  // 很多个版本：过了 CHECKPOINT_EVERY 个存一份快照，之后的版本从快照重放。
  for (let i = 0; i < CHECKPOINT_EVERY + 5; i += 1) {
    await buffer.write(id, edit('e3', `第 ${i} 次`), { actor: 'person', session: 's1' });
    if (i % 10 === 0 || i >= CHECKPOINT_EVERY - 1) await remember();
  }
  const snapshots = await readdir(join(env.state, 'files', id, 'snapshots'));
  assert.ok(snapshots.length > 0 && snapshots.every((name) => /^\d+\.json$/.test(name)), `有快照：${snapshots}`);
  // 两个载入版本（第一次打开、没载入时文件被改）都在 ops.jsonl 里，身份外部。
  const loads = (await readLines(join(env.state, 'files', id, 'ops.jsonl'))).filter((line) => line.load);
  assert.deepEqual([...new Set(loads.map((line) => `${line.v} ${line.actor}`))], ['1 external', '5 external']);
  // 第二个载入版本只有没载入时改的 e5：写回时 OA 规整的差别（去掉连到已删 e8 的箭头 e9、给 n1 补默认值、order 去掉 e8）
  // 已经在写的那一批里一并规整、记在写的一方名下（格式适配器的 normalize），不再多出外部的差别。
  assert.deepEqual(loads.filter((line) => line.v === 5).map((line) => line.path), ['elements/e5']);
  // 快照坏了：跳过它，从更早的快照或从头重放，读出的照样对。
  for (const name of snapshots) await writeFile(join(env.state, 'files', id, 'snapshots', name), '{坏了');
  for (const [version, expected] of seen) {
    assert.deepEqual(asBoard(await restarted.call('versions', { file: FILE, version, full: true })), expected, `版本 ${version}`);
    const { documents } = await (await request(restarted.handler, 'GET', `/files/${id}/history/${version}`)).json();
    assert.deepEqual(Object.fromEntries(Object.entries(documents).map(([path, data]) => [path, elementForAgent(data)])), expected, `路由读版本 ${version}`);
  }
  const brief = await restarted.call('versions', { file: FILE, version: 2 });
  assert.deepEqual(brief.elements.find((element) => element.id === 'e3'), { ...brief.elements.find((element) => element.id === 'e3'), type: 'shape', text: '人改的' });
  assert.equal(brief.elements.some((element) => element.id === 'e8'), false);
  await assert.rejects(restarted.call('versions', { file: FILE, version: 999 }), { code: 'not_found', effects: 'none' });
});

test('比较两个版本：新增、删除、改动的元素，改动写到字段；board/meta 也逐字段', async (t) => {
  const { buffer, id, call } = await start(t);
  await buffer.write(id, [
    { op: 'update', path: 'elements/e3', patch: { text: '改了文字', x: 99 } },
    { op: 'delete', path: 'elements/e8' },
    { op: 'set', path: 'elements/n1', data: { type: 'text', x: 0, y: 900, text: '新的' } },
    { op: 'update', path: 'board/meta', patch: { title: '新标题' } },
  ], { actor: 'person', session: 's1' });
  const answer = await call('compare', { file: FILE, from: 1, to: 2 });
  assert.deepEqual(answer.added.map((element) => [element.id, element.type, element.text]), [['n1', 'text', '新的']]);
  assert.deepEqual(answer.removed.map((element) => element.id), ['e8', 'e9'], '连着 e8 的箭头 e9 一并删掉');
  assert.deepEqual(answer.changed, [{ id: 'e3', type: 'shape', fields: [{ field: 'text', before: '文件', after: '改了文字' }, { field: 'x', before: 40, after: 99 }] }]);
  assert.deepEqual(answer.meta.fields.find((field) => field.field === 'title'), { field: 'title', before: 'Coda Artifacts 示例白板', after: '新标题' });
  // 反过来比：新增和删除对调。
  const back = await call('compare', { file: FILE, from: 2, to: 1 });
  assert.deepEqual([back.added.map((element) => element.id), back.removed.map((element) => element.id)], [['e8', 'e9'], ['n1']]);
});

test('恢复：那一版的内容作为一次新改动写进来（记为调用者和它的会话），多一个版本，历史不删；没有差别时什么也不写', async (t) => {
  const { buffer, id, call, state, handler } = await start(t);
  const first = await board(buffer, id);
  await buffer.write(id, [...edit('e3', '人改的'), { op: 'delete', path: 'elements/e8' }], { actor: 'person', session: 's1' });
  await buffer.write(id, [{ op: 'set', path: 'elements/n1', data: { type: 'text', x: 0, y: 900, text: '新的' } }], { actor: 'person', session: 's2' });
  const before = await readLines(join(state, 'files', id, 'ops.jsonl'));
  const { current } = await call('versions', { file: FILE });
  assert.equal(current, 3);
  const answer = await call('restore', { file: FILE, version: 1, current });
  // 删 e8 时连着它的箭头 e9 一并删了、加 n1 时 order 一并规整了：恢复时它们也回来。
  assert.deepEqual(answer, { restored: true, version: 4, changed: ['board/meta', 'elements/e3', 'elements/e8', 'elements/e9', 'elements/n1'] });
  assert.deepEqual(await board(buffer, id), first);
  const lines = await readLines(join(state, 'files', id, 'ops.jsonl'));
  assert.deepEqual(lines.slice(0, before.length), before, '历史不删');
  assert.deepEqual(lines.slice(before.length).map((line) => [line.v, line.actor, line.session, line.restoredFrom, line.path]), [
    [4, 'agent', 's1', 1, 'board/meta'],
    [4, 'agent', 's1', 1, 'elements/e3'],
    [4, 'agent', 's1', 1, 'elements/e8'],
    [4, 'agent', 's1', 1, 'elements/e9'],
    [4, 'agent', 's1', 1, 'elements/n1'],
  ]);
  const listed = await call('versions', { file: FILE });
  assert.deepEqual([listed.current, listed.versions[0].version, listed.versions[0].actor, listed.versions[0].restoredFrom], [4, 4, 'agent', 1]);
  assert.equal(asBoard(await call('versions', { file: FILE, version: 3, full: true }))['elements/n1'].text, '新的', '恢复前的版本还能读');
  assert.deepEqual(await call('restore', { file: FILE, version: 1, current: 4 }), { restored: false, version: null, message: '白板已经和版本 1 一样，没有写' });
  // 视图的恢复：记为 person，可以只恢复部分路径。
  const response = await request(handler, 'POST', `/files/${id}/history/restore`, { session: 's2', version: 3, paths: ['elements/n1'] });
  assert.deepEqual(await response.json(), { version: 5, changed: ['elements/n1'] });
  // 这一批还带一行规整出来的 board/meta（order 补上 n1），同样记在恢复的一方名下。
  const restored = (await readLines(join(state, 'files', id, 'ops.jsonl'))).filter((line) => line.v === 5);
  assert.deepEqual(restored.map((line) => [line.actor, line.session, line.restoredFrom, line.path]), [['person', 's2', 3, 'elements/n1'], ['person', 's2', 3, 'board/meta']]);
  assert.equal((await board(buffer, id))['elements/e3'].text, '文件', '没给的路径不动');
});

test('恢复时白板在看到的版本之后又变过：以冲突拒绝，什么也不写', async (t) => {
  const { buffer, id, call, state } = await start(t);
  await buffer.write(id, edit('e3', '人改的'), { actor: 'person', session: 's1' });
  const { current } = await call('versions', { file: FILE });
  await buffer.write(id, edit('e4', '人刚改的'), { actor: 'person', session: 's1' }); // 2 分钟内：列表上并进同一条，但版本号变了
  const now = await board(buffer, id);
  const lines = await readLines(join(state, 'files', id, 'ops.jsonl'));
  const answer = await call('restore', { file: FILE, version: 1, current });
  assert.equal(answer.restored, false);
  assert.equal(answer.conflict, true);
  assert.equal(answer.current, 3);
  assert.match(answer.message, /版本 2 之后又变过/);
  assert.deepEqual(await board(buffer, id), now);
  assert.deepEqual(await readLines(join(state, 'files', id, 'ops.jsonl')), lines);
  assert.equal((await call('restore', { file: FILE, version: 1, current: answer.current })).restored, true);
});

test('恢复和 agent 的写以磁盘为准：外部改动已落盘、监听还没合并时，旧的 current、旧的 ifMatch 都以冲突拒绝；文件读不了时以问题码失败', async (t) => {
  // 监听等 60 秒才去读：外部改动在磁盘上，缓冲层还不知道。
  const { buffer, id, call, file, state, mock } = await start(t, null, { watchDelayMs: 60_000 });
  await buffer.write(id, edit('e3', '人改的'), { actor: 'person', session: 's1' });
  await buffer.flush(id);
  const { current } = await call('versions', { file: FILE });
  const { elements } = await call('read', { file: FILE });
  const hash = elements.find((element) => element.id === 'e4').hash;
  await replaceExternally(file, (items) => (items.find((item) => item.id === 'e4').text = '外部改的'));
  const agentLines = async () => (await readOps(state, id)).filter((line) => line.actor === 'agent');
  const attempt = { file: FILE, writes: [{ op: 'update', path: 'elements/e4', patch: { text: 'agent 改的' }, ifMatch: hash }] };
  // 没读过的会话只新建时不核对整份依据：逐文档核对，拿磁盘上的版本比。
  mock.threads.s2 = mock.threads.s1;
  const answer = await call('write', { file: FILE, writes: [{ op: 'set', path: 'elements/e4', data: { type: 'note', x: 0, y: 0, w: 100, h: 100, text: '当新的建' } }] }, 's2');
  assert.equal(answer.written, false);
  assert.deepEqual(answer.conflicts.map((one) => [one.path, one.current.text]), [['elements/e4', '外部改的']]);
  // 读过的会话：读到之后外部改过，整批不写。
  const outdated = await call('write', attempt);
  assert.deepEqual([outdated.written, outdated.stale, outdated.version], [false, true, current + 1]);
  // 恢复单独造一次还没合并的外部改动：拿合并后看到的版本号去恢复，也以冲突拒绝。
  const { current: seen } = await call('versions', { file: FILE });
  assert.equal(seen, current + 1);
  await replaceExternally(file, (items) => (items.find((item) => item.id === 'e5').text = '又一次外部改的'));
  const restored = await call('restore', { file: FILE, version: 1, current: seen });
  assert.deepEqual([restored.restored, restored.conflict, restored.current], [false, true, seen + 1]);
  // 调用者的改动都没写：白板是文件里的样子（外部改动合并进来了），日志里只多了那次外部改动，没有 agent 的行。
  const now = await board(buffer, id);
  assert.deepEqual([now['elements/e3'].text, now['elements/e4'].text, now['elements/e5'].text], ['人改的', '外部改的', '又一次外部改的']);
  assert.deepEqual(await agentLines(), []);
  assert.deepEqual((await readOps(state, id)).filter((line) => line.v > current).map((line) => [line.v, line.actor, line.path]), [[current + 1, 'external', 'elements/e4'], [current + 2, 'external', 'elements/e5']]);
  // 文件坏了：以 bad_file 失败，什么也不写。
  const lines = await readLines(join(state, 'files', id, 'ops.jsonl'));
  await writeFile(file, '{坏了');
  await assert.rejects(call('write', { file: FILE, writes: [{ op: 'set', path: 'elements/n1', data: { type: 'text', x: 0, y: 0, text: '新的' } }] }), { code: 'bad_file', effects: 'none' });
  await assert.rejects(call('restore', { file: FILE, version: 1, current: seen + 1 }), { code: 'bad_file', effects: 'none' });
  assert.deepEqual(await readLines(join(state, 'files', id, 'ops.jsonl')), lines);
  assert.equal((await board(buffer, id))['elements/n1'], undefined);
});

test('外部改动记不进日志时：版本号、快照都不跑在日志前面；补记后版本连续', async (t) => {
  // 不等目录通知（等 60 秒才读）：用 agent 写入的磁盘核对同步触发合并。
  const { buffer, id, call, file, state } = await start(t, null, { watchDelayMs: 60_000 });
  // 前置版本推到快照阈值：第 CHECKPOINT_EVERY 版的快照没存上（快照目录被换成了文件），之后快照一直是到期的。
  // 这时合并进来、还没记上的外部改动不能存进快照，版本号也不能为它前进。
  const snapshots = join(state, 'files', id, 'snapshots');
  await rm(snapshots, { recursive: true });
  await writeFile(snapshots, '');
  for (let i = 2; i <= CHECKPOINT_EVERY; i += 1) await buffer.write(id, edit('e3', `第 ${i} 版`), { actor: 'person', session: 's1' });
  await rm(snapshots);
  await mkdir(snapshots);
  assert.equal((await buffer.snapshot(id)).version, CHECKPOINT_EVERY);
  const hash = (await call('read', { file: FILE })).elements.find((element) => element.id === 'e5').hash;
  const ops = join(state, 'files', id, 'ops.jsonl');
  await rename(ops, `${ops}.saved`);
  await mkdir(ops); // 追加到目录上会失败
  await replaceExternally(file, (items) => (items.find((item) => item.id === 'e4').text = '外部改的'));
  await assert.rejects(call('write', { file: FILE, writes: [{ op: 'update', path: 'elements/e5', patch: { text: 'agent 改的' }, ifMatch: hash }] }), { code: 'log_failed' });
  const failed = await buffer.snapshot(id);
  assert.deepEqual([failed.problem?.code, failed.version, failed.documents.find((doc) => doc.path === 'elements/e4').data.text], ['log_failed', CHECKPOINT_EVERY, '外部改的'], '合并了，但还没记上，版本号不前进');
  assert.deepEqual(await readdir(snapshots), [], '不为还没记上的版本存快照');
  await rm(ops, { recursive: true });
  await rename(`${ops}.saved`, ops);
  await buffer.write(id, edit('e5', '之后改的'), { actor: 'person', session: 's1' });
  const { versions, current } = await call('versions', { file: FILE });
  const external = CHECKPOINT_EVERY + 1;
  const last = CHECKPOINT_EVERY + 2;
  assert.deepEqual([current, ...versions.map((v) => [v.from, v.version, v.actor, v.elements.ids.join()])], [
    last, [last, last, 'person', 'e5'], [external, external, 'external', 'e4'], [2, CHECKPOINT_EVERY, 'person', 'e3'], [1, 1, 'external', versions.at(-1).elements.ids.join()],
  ]);
  assert.deepEqual(await readdir(snapshots), [`${last}.json`], '快照只为记上的版本存');
  assert.equal((await call('versions', { file: FILE, version: CHECKPOINT_EVERY, full: true })).elements.find((element) => element.id === 'e4').data.text, '缓冲层');
  assert.equal((await call('versions', { file: FILE, version: external, full: true })).elements.find((element) => element.id === 'e4').data.text, '外部改的');
  assert.equal((await buffer.snapshot(id)).problem, null);
});

test('版本记录读不了、快照坏了时白板照样能打开；能读后接着记，版本连续', async (t) => {
  const env = await setup();
  const first = await start(t, env);
  await first.buffer.write(first.id, edit('e3', '人改的'), { actor: 'person', session: 's1' });
  await first.buffer.close();
  const ops = join(env.state, 'files', first.id, 'ops.jsonl');
  await rename(ops, `${ops}.saved`);
  await mkdir(ops); // 读不了
  await writeFile(join(env.state, 'files', first.id, 'snapshots', '2.json'), '{坏了');
  const { buffer, id, call } = await start(t, env);
  const snapshot = await buffer.snapshot(id);
  assert.equal(snapshot.problem.code, 'log_failed');
  assert.equal(snapshot.version, null);
  assert.equal(snapshot.documents.find((doc) => doc.path === 'elements/e3').data.text, '人改的', '白板照样打开');
  await assert.rejects(buffer.write(id, edit('e4', '读不了时改的'), { actor: 'person', session: 's1' }), { code: 'log_failed' });
  await rm(ops, { recursive: true });
  await rename(`${ops}.saved`, ops);
  await buffer.write(id, edit('e4', '能读了再改的'), { actor: 'person', session: 's1' });
  const { versions } = await call('versions', { file: FILE });
  // 版本 2、3 是同一会话两分钟内的人工改动，列表上合成一条。
  assert.deepEqual(versions.map((v) => [v.from, v.version, v.actor, v.elements.ids.join()]), [[2, 3, 'person', 'e3,e4'], [1, 1, 'external', versions.at(-1).elements.ids.join()]]);
  assert.equal((await call('versions', { file: FILE, version: 2, full: true })).elements.find((element) => element.id === 'e3').data.text, '人改的', '坏了的快照跳过');
  assert.equal((await buffer.snapshot(id)).problem, null);
});

test('重启后的列表和读取结果和重启前一样', async (t) => {
  const env = await setup();
  const first = await start(t, env);
  await first.buffer.write(first.id, edit('e3', '一'), { actor: 'person', session: 's1' });
  // 不删有连线的元素：箭头会悬空，写回时被 OA 去掉，重新载入就和内存不一样了（会多一个载入版本，见 module-api 第 12 节）。
  await first.call('write', { file: FILE, writes: [{ op: 'update', path: 'elements/e5', patch: { text: 'agent 改的' }, ifMatch: (await first.call('read', { file: FILE })).elements.find((e) => e.id === 'e5').hash }] });
  const before = await first.call('versions', { file: FILE });
  const reads = await Promise.all(before.versions.map((v) => first.call('versions', { file: FILE, version: v.version, full: true })));
  await first.buffer.close();
  const { call } = await start(t, env);
  assert.deepEqual(await call('versions', { file: FILE }), before);
  assert.deepEqual(await Promise.all(before.versions.map((v) => call('versions', { file: FILE, version: v.version, full: true }))), reads);
});

test('写了一半的批（进程中断）列表和读取都看不到；之后成功的一批单独成为一版', async (t) => {
  const env = await setup();
  const first = await start(t, env);
  await first.buffer.write(first.id, edit('e3', '人改的'), { actor: 'person', session: 's1' });
  await first.buffer.close();
  // 进程在记版本 3 时中断：三行只写下一行整的和半行。
  const ops = join(env.state, 'files', first.id, 'ops.jsonl');
  const line = (i) => JSON.stringify({ at: new Date().toISOString(), file: first.id, actor: 'person', session: 's1', op: 'update', path: `elements/e${4 + i}`, id: `e${4 + i}`, before: null, after: { text: '半批' }, v: 3, b: 'deadbeef0000', i, n: 3 });
  await appendFile(ops, `${line(0)}\n${line(1).slice(0, 40)}`);
  const { buffer, id, call } = await start(t, env);
  assert.deepEqual((await call('versions', { file: FILE })).versions.map((v) => v.version), [2, 1]);
  await assert.rejects(call('versions', { file: FILE, version: 3 }), { code: 'not_found' });
  await buffer.write(id, edit('e8', '之后的一批'), { actor: 'agent', session: 's1' }); // 箭头存不下 text（OA 规整时去掉），改形状 e8
  const { versions } = await call('versions', { file: FILE });
  assert.deepEqual(versions.map((v) => [v.version, v.actor, v.elements.ids.join()]), [[3, 'agent', 'e8'], [2, 'person', 'e3'], [1, 'external', versions.at(-1).elements.ids.join()]]);
  const after = await call('versions', { file: FILE, version: 3, full: true });
  assert.notEqual(after.elements.find((element) => element.id === 'e4').data.text, '半批');
});

test('源文件删掉后：同一会话仍能列出、读取、比较；别的工作目录的会话读不到；恢复以 not_found 失败', async (t) => {
  const env = await setup();
  const first = await start(t, env);
  await first.buffer.write(first.id, edit('e3', '人改的'), { actor: 'person', session: 's1' });
  await first.buffer.close();
  await rm(env.file);
  const other = await tempDir('coda-artifacts-ws-');
  env.mock.threads.s3 = workspaceOf(other);
  const { call } = await start(t, env, { open: false });
  const listed = await call('versions', { file: FILE });
  assert.deepEqual(listed.versions.map((v) => [v.version, v.actor]), [[2, 'person'], [1, 'external']]);
  assert.equal((await call('versions', { file: FILE, version: 2 })).elements.find((element) => element.id === 'e3').text, '人改的');
  assert.deepEqual((await call('compare', { file: FILE, from: 1, to: 2 })).changed.map((one) => one.id), ['e3']);
  await assert.rejects(call('versions', { file: FILE }, 's3'), { code: 'not_found' });
  await assert.rejects(call('versions', { file: join(env.workspace, FILE), version: 2 }, 's3'), { code: 'outside_workspace' });
  await assert.rejects(call('restore', { file: FILE, version: 1, current: 2 }), { code: 'not_found' });
});

test('追加时中断、最后一行 JSON 完整只差换行的批不算；同一进程里截不回时，下一次追加让残行读不成 JSON，版本号不重复', async (t) => {
  const env = await setup();
  const first = await start(t, env);
  await first.buffer.write(first.id, edit('e3', '人改的'), { actor: 'person', session: 's1' });
  await first.buffer.close();
  const ops = join(env.state, 'files', first.id, 'ops.jsonl');
  const failedBatch = (v, b, text) => JSON.stringify({ at: new Date().toISOString(), file: first.id, actor: 'person', session: 's1', op: 'update', path: 'elements/e4', id: 'e4', before: null, after: { text }, v, b, i: 0, n: 1 });
  // 进程中断：版本 3 唯一的一行写完了，只差换行。
  await appendFile(ops, failedBatch(3, 'aaaaaaaaaaaa', '中断的批'));
  const { buffer, id, call } = await start(t, env);
  assert.deepEqual((await call('versions', { file: FILE })).versions.map((v) => v.version), [2, 1]);
  await buffer.write(id, edit('e5', '重启后'), { actor: 'agent', session: 's1' });
  // 同一进程里：追加写下了完整的一行、没写换行就失败，而且截不回（文件只读）。
  await appendFile(ops, failedBatch(4, 'bbbbbbbbbbbb', '失败的批'));
  await chmod(ops, 0o444);
  await assert.rejects(buffer.write(id, edit('e6', '写不进'), { actor: 'agent', session: 's1' }), { code: 'log_failed' });
  await chmod(ops, 0o644);
  await buffer.write(id, edit('e8', '之后成功的'), { actor: 'agent', session: 's1' }); // 箭头存不下 text（OA 规整时去掉），改形状 e8
  const { versions } = await call('versions', { file: FILE });
  assert.deepEqual(versions.map((v) => [v.version, v.elements.ids.join()]), [[4, 'e8'], [3, 'e5'], [2, 'e3'], [1, versions.at(-1).elements.ids.join()]]);
  assert.equal(new Set(versions.map((v) => v.version)).size, versions.length);
  const all = await readLines(ops);
  assert.equal(all.some((line) => line.after?.text === '中断的批' || line.after?.text === '失败的批'), false, '残行都读不成 JSON');
  assert.equal((await call('versions', { file: FILE, version: 4, full: true })).elements.find((element) => element.id === 'e4').data.text, '缓冲层');
});

test('结构不对的快照（documents 是数组、键或值不对）当坏快照跳过：读取、比较、恢复和没有这份快照时一样', async (t) => {
  const { buffer, id, call, state } = await start(t);
  for (let i = 2; i <= CHECKPOINT_EVERY + 2; i += 1) await buffer.write(id, edit('e3', `第 ${i} 版`), { actor: i % 2 ? 'person' : 'agent', session: 's1' });
  const snapshots = join(state, 'files', id, 'snapshots');
  const [name] = await readdir(snapshots);
  const v = Number.parseInt(name, 10);
  const read = () => call('versions', { file: FILE, version: v + 1, full: true });
  const compare = () => call('compare', { file: FILE, from: 1, to: v + 1 });
  const expected = [await read(), await compare()];
  // documents 换成数组、键不是 board/meta 或 elements/<id>、值不是对象，哈希都照着重算：只靠结构核对认出它是坏的。
  for (const documents of [[], { 'board/inks': {} }, { 'elements/e3': '不是对象' }]) {
    await writeFile(join(snapshots, name), JSON.stringify({ v, sha256: sha256(JSON.stringify(documents)), documents }));
    assert.deepEqual([await read(), await compare()], expected, JSON.stringify(documents));
  }
  const { current } = await call('versions', { file: FILE });
  assert.equal((await call('restore', { file: FILE, version: v + 1, current })).restored, true);
  assert.deepEqual(await board(buffer, id), asBoard(expected[0]));
});

test('追加前读不出 ops.jsonl 的长度（EIO）：这一批以 log_failed 结束、不追加，日志原样不动，已有版本都在', async (t) => {
  const { buffer, id, call, state } = await start(t);
  await buffer.write(id, edit('e3', '人改的'), { actor: 'person', session: 's1' });
  const ops = join(state, 'files', id, 'ops.jsonl');
  const before = await readFile(ops, 'utf8');
  const versions = (await call('versions', { file: FILE })).versions;
  // 只对这个 ops.jsonl：stat 报 EIO，追加也失败（旧的做法会把长度当 0，回滚时截成空文件）。
  const eio = () => Promise.reject(Object.assign(new Error('EIO: i/o error'), { code: 'EIO' }));
  const { stat: realStat, appendFile: realAppend } = fsp;
  t.mock.method(fsp, 'stat', (path, ...rest) => (path === ops ? eio() : realStat(path, ...rest)));
  t.mock.method(fsp, 'appendFile', (path, ...rest) => (path === ops ? eio() : realAppend(path, ...rest)));
  syncBuiltinESMExports();
  try {
    await assert.rejects(buffer.write(id, edit('e4', '写不进'), { actor: 'person', session: 's1' }), { code: 'log_failed' });
    assert.equal(fsp.appendFile.mock.calls.filter((one) => one.arguments[0] === ops).length, 0, '不知道原长度就不追加');
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  assert.equal(await readFile(ops, 'utf8'), before);
  assert.deepEqual((await call('versions', { file: FILE })).versions, versions);
  assert.equal((await board(buffer, id))['elements/e4'].text, '缓冲层', '这一批没生效');
});

test('崩溃恢复：载入时 meta.json 再读失败一次也不影响，没写回的那一版照样恢复并写进文件（缓冲层用手里的格式读历史，不重读 meta.json）', async (t) => {
  const env = await setup();
  const child = fileURLToPath(new URL('./support/crash-after-write.mjs', import.meta.url));
  await promisify(execFile)(process.execPath, [child, env.state, env.workspace]); // 版本 1 已写回，版本 2 已提交没写回
  assert.equal((await readFile(env.file, 'utf8')).includes('崩溃前写的'), false, '退出前没写回');
  // 读到白板文件之后第一次读 meta.json 失败（恢复读历史时就是这一次）。
  const { open: realOpen, readFile: realReadFile } = fsp;
  let armed = false;
  let failed = false;
  t.mock.method(fsp, 'open', (path, ...rest) => {
    if (String(path).endsWith(FILE)) armed = true;
    return realOpen(path, ...rest);
  });
  t.mock.method(fsp, 'readFile', (path, ...rest) => {
    if (armed && !failed && String(path).endsWith('meta.json')) {
      failed = true;
      return Promise.reject(Object.assign(new Error('EIO: i/o error'), { code: 'EIO' }));
    }
    return realReadFile(path, ...rest);
  });
  syncBuiltinESMExports();
  let loaded;
  try {
    loaded = await start(t, env);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  const { buffer, id } = loaded;
  assert.equal((await board(buffer, id))['elements/e3'].text, '崩溃前写的', '内存里是版本 2');
  await buffer.flush(id);
  assert.equal((await readFile(env.file, 'utf8')).includes('崩溃前写的'), true, '写进了文件');
  const snapshot = await buffer.snapshot(id);
  assert.deepEqual([snapshot.saved, snapshot.problem, snapshot.version], [true, null, 2], '没有多记载入版本，没有问题');
});

test('不给 file 的 versions：一个文件的 ops.jsonl 读不了就跳过它（记一条警告），别的文件照常列出，结果形状不变', async (t) => {
  const env = await setup();
  const { buffer, id, call, workspace, state } = await start(t, env);
  await copyFile(join(workspace, FILE), join(workspace, 'other.board.json'));
  const other = (await buffer.open({ session: 's1', path: 'other.board.json' })).id;
  await buffer.write(id, edit('e3', '好的文件'), { actor: 'person', session: 's1' });
  await buffer.write(other, edit('e3', '坏的文件'), { actor: 'person', session: 's1' });
  await buffer.flush(other);
  const ops = join(state, 'files', other, 'ops.jsonl');
  await rename(ops, `${ops}.saved`);
  await mkdir(ops); // 读不了
  const warn = t.mock.method(console, 'warn', () => {});
  const { session, files } = await call('versions', {});
  assert.equal(session, 's1');
  assert.deepEqual(files.map((one) => one.file), [FILE]);
  assert.deepEqual(Object.keys(files[0]), ['file', 'current', 'versions']);
  assert.equal(warn.mock.callCount(), 1);
  assert.match(String(warn.mock.calls[0].arguments[0]), new RegExp(other));
});

test('外部改动已合并但记不进 ops.jsonl：agent 恢复报 log_failed（带 current 重试没有用），记录能写了以后才按新的 current 恢复', async (t) => {
  const { buffer, id, call, file, state } = await start(t, null, { watchDelayMs: 60_000 });
  await buffer.write(id, edit('e3', '人改的'), { actor: 'person', session: 's1' });
  const current = (await buffer.snapshot(id)).version;
  const ops = join(state, 'files', id, 'ops.jsonl');
  await rename(ops, `${ops}.saved`);
  await mkdir(ops); // 追加到目录上会失败
  await replaceExternally(file, (items) => (items.find((item) => item.id === 'e4').text = '外部改的'));
  // 合并在恢复里（syncDisk）发生：这时 current 对得上现在的版本号，但还有没记上的外部改动，版本号不会前进。
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await assert.rejects(call('restore', { file: FILE, version: 1, current }), { code: 'log_failed', effects: 'none' });
  }
  assert.equal((await buffer.snapshot(id)).version, current, '版本号没前进');
  await rm(ops, { recursive: true });
  await rename(`${ops}.saved`, ops);
  // 能写了：补记外部改动，版本号前进；旧的 current 照常冲突，交回新的。
  const stale = await call('restore', { file: FILE, version: 1, current });
  assert.deepEqual([stale.restored, stale.conflict, stale.current], [false, true, current + 1]);
  const restored = await call('restore', { file: FILE, version: 1, current: stale.current });
  assert.equal(restored.restored, true);
  assert.equal((await buffer.snapshot(id)).problem, null);
});
