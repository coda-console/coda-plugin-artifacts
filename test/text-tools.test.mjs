// 工具、批注、知会在别的格式（假文本适配器，test/support/text-format.mjs）的文件上：
// board@1 只收白板（别的格式报 not_board、什么都不动），artifact@1 对任何已登记的格式都能用，
// 知会和报错里和格式有关的部分（锚点、怎么改文件、文件的叫法）来自文件的适配器，不出现白板。见 docs/module-api.md 第 11 节。
import assert from 'node:assert/strict';
import { readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { sha256 } from '../plugin/lib/files.mjs';
import { registerFormat } from '../plugin/lib/formats/index.mjs';
import { BOARD_KIND, registerTools } from '../plugin/lib/tools.mjs';
import { kindOf, mockCoda, setup, tempDir, workspaceOf } from './support/mock-coda.mjs';
import { TEXT_PATH, textFormat } from './support/text-format.mjs';

const OPTIONS = { writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 };
const NAME = 'notes.fake.txt';
const ORIGINAL = '第一行\n第二行\n';
const NOT_BOARD = { code: 'not_board' };
after(registerFormat(textFormat));

// 工作目录里有示例白板和一份文本；open 为真时文本已经打开。
async function start(t, { open = true } = {}) {
  const env = await setup();
  await writeFile(join(env.workspace, NAME), ORIGINAL);
  const buffer = createBuffer({ host: env.mock.host, state: env.state, ...OPTIONS });
  t.after(() => buffer.close().catch(() => {}));
  const comments = createComments({ host: env.mock.host, state: env.state, buffer });
  await registerTools(env.mock.host, { buffer, comments });
  const id = open ? (await buffer.open({ session: 's1', path: NAME })).id : null;
  const call = (operation, input, session = 's1') => env.mock.invoke(kindOf(operation), operation, input, session);
  return { ...env, buffer, comments, id, call };
}
const set = (text) => [{ op: 'set', path: TEXT_PATH, data: { text } }];
const person = (buffer, id, text) => buffer.write(id, set(text), { actor: 'person', session: 's1' });
// 状态目录和工作目录里的全部文件（路径 → 内容）：前后比较，没被动过。
async function tree(dir, base = dir, found = new Map()) {
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await tree(path, base, found);
    else if (entry.isFile()) found.set(path.slice(base.length), await readFile(path, 'utf8'));
  }
  return found;
}
const everything = async ({ state, workspace }) => ({ state: await tree(state), workspace: await tree(workspace) });

test('board@1 的读、写、取原图：对别的格式的文件报 not_board，文件和状态都不动（没打开过的文件也不登记）', async (t) => {
  const env = await start(t, { open: false });
  const before = await everything(env);
  await assert.rejects(env.call('read', { file: NAME }), NOT_BOARD);
  await assert.rejects(env.call('write', { file: NAME, writes: [{ op: 'set', path: TEXT_PATH, data: { text: 'x' }, ifMatch: null }] }), NOT_BOARD);
  await assert.rejects(env.mock.openStream(BOARD_KIND, 'image', { file: NAME, id: 'e1' }, 's1'), NOT_BOARD);
  assert.deepEqual(await everything(env), before, '没打开的文件：什么都没登记、没载入');
  assert.equal(await readFile(join(env.workspace, NAME), 'utf8'), ORIGINAL);
});

test('board@1：已经打开的文本文件照样拒绝，文件内容、版本记录、内存里的文本都不变；白板照常读', async (t) => {
  const env = await start(t);
  await person(env.buffer, env.id, '第二版');
  await env.buffer.flush(env.id);
  const before = await everything(env);
  const documents = (await env.buffer.snapshot(env.id)).documents;
  await assert.rejects(env.call('read', { file: NAME, ids: [TEXT_PATH] }), NOT_BOARD);
  await assert.rejects(env.call('write', { file: NAME, writes: [{ op: 'set', path: TEXT_PATH, data: { text: 'x' }, ifMatch: documents[0].sha256 }] }), NOT_BOARD);
  await assert.rejects(env.mock.openStream(BOARD_KIND, 'image', { file: NAME, id: 'e1' }, 's1'), NOT_BOARD);
  await env.buffer.flush(env.id);
  assert.deepEqual(await everything(env), before);
  assert.deepEqual((await env.buffer.snapshot(env.id)).documents, documents);
  assert.equal((await env.call('read', { file: 'board.board.json' })).file, 'board.board.json');
});

test('board@1：名字是 .board.json、链接指到文本文件时，读、写、取原图都按真实文件拒绝，不登记、不载入，文件和状态都不动', async (t) => {
  const env = await start(t, { open: false });
  await symlink(join(env.workspace, NAME), join(env.workspace, 'alias.board.json'));
  const before = await everything(env);
  assert.deepEqual([...before.state.keys()], [], '事先状态目录里什么都没有');
  await assert.rejects(env.call('read', { file: 'alias.board.json' }), NOT_BOARD);
  await assert.rejects(env.call('write', { file: 'alias.board.json', writes: [{ op: 'set', path: TEXT_PATH, data: { text: 'x' }, ifMatch: null }] }), NOT_BOARD);
  await assert.rejects(env.mock.openStream(BOARD_KIND, 'image', { file: 'alias.board.json', id: 'e1' }, 's1'), NOT_BOARD);
  assert.deepEqual(await everything(env), before, '没有登记、没有版本记录，文件内容没变');
  assert.deepEqual(await readdir(env.state), [], '状态目录里没有新建任何东西（没有 files/）');
  assert.equal(await readFile(join(env.workspace, NAME), 'utf8'), ORIGINAL);
  // 没载入：用这个文件的编号（检出目录 + 真实相对路径派生）在缓冲层里取不到。
  await assert.rejects(env.buffer.snapshot(sha256(`${env.workspace}\0${NAME}`).slice(0, 24)), { code: 'not_found' });
});

test('artifact@1 的版本：列表条目是适配器的摘要（没有白板的 elements、meta），读某一版、比较两版给适配器的形状', async (t) => {
  const env = await start(t);
  await person(env.buffer, env.id, '第二版');
  const { versions, current, file } = await env.call('versions', { file: NAME });
  assert.deepEqual([file, current], [NAME, 2]);
  assert.deepEqual(Object.keys(versions[0]), ['version', 'from', 'first', 'at', 'actor', 'session', 'mine', 'changed']);
  assert.deepEqual(versions.map(({ version, actor, session, mine, changed }) => [version, actor, session, mine, changed]), [
    [2, 'person', 's1', true, true],
    [1, 'external', null, false, true],
  ]);
  const all = await env.call('versions', {});
  assert.deepEqual(all.files.map((one) => [one.file, one.versions.map((v) => v.version)]), [[NAME, [2]]], '不给文件：调用会话改过的文件');
  assert.deepEqual(await env.call('version', { file: NAME, version: 1 }), { file: NAME, version: 1, text: ORIGINAL });
  assert.deepEqual(await env.call('version', { file: NAME, version: 2, full: true }), { file: NAME, version: 2, text: '第二版' });
  assert.deepEqual(await env.call('compare', { file: NAME, from: 1, to: 2 }), { file: NAME, from: 1, to: 2, before: ORIGINAL, after: '第二版' });
  await assert.rejects(env.call('version', { file: NAME, version: 9 }), { code: 'not_found' });
});

test('artifact@1 的恢复：对文本文件能用，文案用适配器的叫法（文本），不写白板', async (t) => {
  const env = await start(t);
  await person(env.buffer, env.id, '第二版');
  assert.deepEqual(await env.call('restore', { file: NAME, version: 1, current: 2 }), { restored: true, version: 3, changed: [TEXT_PATH] });
  assert.equal((await env.buffer.snapshot(env.id)).documents[0].data.text, ORIGINAL);
  assert.deepEqual(await env.call('restore', { file: NAME, version: 1, current: 3 }), { restored: false, version: null, message: '文本已经和版本 1 一样，没有写' });
  const stale = await env.call('restore', { file: NAME, version: 2, current: 1 });
  assert.deepEqual([stale.restored, stale.conflict, stale.current], [false, true, 3]);
  assert.match(stale.message, /^文本在版本 1 之后又变过，现在是版本 3，没有恢复。/);
  assert.doesNotMatch(JSON.stringify(stale), /白板/);
});

test('文本文件上的批注线程：创建、回复、标记已处理（人和 agent 两边）都能用', async (t) => {
  const env = await start(t);
  const thread = await env.comments.create(env.id, { anchor: '', label: '第二行', location: {}, text: '这行改一下' });
  await env.comments.reply(env.id, thread.id, '再补一句');
  const listed = await env.call('threads', { file: NAME });
  assert.deepEqual(listed.threads.map(({ id, label, messages }) => [id, label, messages]), [[thread.id, '第二行', 2]]);
  assert.equal('ids' in listed.threads[0], false); // 元素编号是白板的事
  const replied = await env.call('reply', { file: NAME, thread: thread.id, text: '改好了' });
  assert.deepEqual([replied.thread.agent.status, replied.thread.messages.length], ['replied', 3]);
  assert.equal((await env.call('resolve', { file: NAME, thread: thread.id })).thread.status, 'resolved');
});

test('发给会话的批注知会：全文来自文本的适配器（文本、锚点、editHint），不出现白板和白板的工具名', async (t) => {
  const env = await start(t);
  const thread = await env.comments.create(env.id, { anchor: '', label: '第二行', detail: '语气太硬', location: {}, text: '这行改一下' });
  await env.comments.send(env.id, thread.id, { session: 's1' });
  const [{ session, text }] = env.mock.told;
  assert.equal(session, 's1');
  const letter = /^信：(l-[0-9a-f]{12})，共 1 条。$/.exec(text.split('\n')[1])?.[1];
  assert.ok(letter, '信的编号');
  assert.equal(text, [
    '[Coda Artifacts 批注] 有人在文本上给你留了批注，请处理后用插件工具回复。',
    `信：${letter}，共 1 条。`,
    '约定：',
    '1. 先把整封信看完再动手。',
    '2. 按条处理：改文件时，写入工具的 item 填这条的条目编号。',
    '3. 每条做完，用 coda-artifacts_artifact_reply 回报：file 填这条的文件，thread 填同一个条目编号，result 填 done；做不成填 failed，text 写明原因。',
    '4. 只有人明确要求关闭线程时，才用 coda-artifacts_artifact_resolve。',
    `例（第 1 条）：item 填 ${thread.id}#1；回报时 thread 填 ${thread.id}#1，result 填 done。`,
    textFormat.editHint,
    '第 1 条',
    `条目：${thread.id}#1`,
    `文件：${NAME}`,
    `锚点：整份文本（共 ${ORIGINAL.length} 字）；标签 第二行；语气太硬`,
    '批注原文：',
    '人：这行改一下',
  ].join('\n'));
  assert.equal((await env.comments.items(env.id)).items[0].letter, letter, '信里的编号就是条目上记的');
  assert.doesNotMatch(text, /白板|coda-artifacts_board/);
});

test('发给会话的提问知会：同样来自适配器，不出现白板和白板的工具名', async (t) => {
  const env = await start(t);
  await env.comments.ask(env.id, { session: 's1', request: { text: '把第二行写得软一点', title: '改写' } });
  const [{ text }] = env.mock.told;
  assert.equal(text, [
    '[Coda Artifacts 请求] 有人在文本上请你做一件事。',
    `文件：${NAME}`,
    '请求（改写）：把第二行写得软一点',
    textFormat.editHint,
  ].join('\n'));
  assert.doesNotMatch(text, /白板|coda-artifacts_board/);
});

test('发到别的工作目录的会话被拒的说明，也用适配器的叫法', async (t) => {
  const env = await start(t);
  const other = await tempDir('coda-artifacts-other-');
  const mock = mockCoda({ state: env.state, threads: { s1: workspaceOf(env.workspace), s9: workspaceOf(other) } });
  const comments = createComments({ host: mock.host, state: env.state, buffer: env.buffer });
  const thread = await comments.create(env.id, { anchor: '', label: 'x', location: {}, text: 'y' });
  await assert.rejects(comments.send(env.id, thread.id, { session: 's1', to: 's9' }), { code: 'invalid', message: '这个会话的工作目录不是这份文本所在的目录，读不到这条批注' });
});

test('批注线程上限：报错里文件的叫法是适配器的（一块文本）', async (t) => {
  const env = await start(t);
  const threads = Array.from({ length: 500 }, (_, n) => ({ id: `t-${n}`, anchor: '', label: 'x', location: {}, status: 'open', messages: [] }));
  await writeFile(join(env.state, 'files', env.id, 'comments.json'), JSON.stringify({ rev: 1, threads }));
  await assert.rejects(env.comments.create(env.id, { anchor: '', label: 'x', location: {}, text: 'y' }), { code: 'invalid', message: '一块文本最多 500 个批注线程' });
});

test('适配器新增的成员：版本、比较、锚点、editHint 的形状固定', () => {
  assert.deepEqual(textFormat.versionForAgent(new Map(), { full: false }), { text: null });
  assert.deepEqual(textFormat.compareForAgent(new Map(), new Map([[TEXT_PATH, { text: 'a' }]])), { before: null, after: 'a' });
  assert.equal(textFormat.describeAnchor({}, new Map()), '整份文本（共 0 字）');
  assert.equal(typeof textFormat.editHint, 'string');
  assert.equal(textFormat.editHint.includes('\n'), false);
});
