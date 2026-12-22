// 假的文本适配器（test/support/text-format.mjs）：一个文件一份整文本，包成 { text } 放进一个文档，用 registerFormat 登记。
// 目的是在整份文本（Markdown）接进来之前，确认内核各环节都只经适配器、不认白板：
// 打开、写入（带 ifMatch）、写回、外部改动，以及版本：崩溃恢复、重新载入、快照、重放某一版、版本列表的摘要、读某一版、两版比较、恢复旧版本。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createBuffer, documentHash } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { registerFormat } from '../plugin/lib/formats/index.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { CHECKPOINT_EVERY, compactStateAt, groupVersions, readHistory, stateAt } from '../plugin/lib/history.mjs';
import { mockCoda, readLines, request, setup, tempDir, waitFor, workspaceOf } from './support/mock-coda.mjs';
import { TEXT_PATH, textFormat } from './support/text-format.mjs';

const OPTIONS = { writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 };
const NAME = 'notes.fake.txt';
const ORIGINAL = '第一行\n第二行\n';
after(registerFormat(textFormat));

async function start(t, env) {
  env ??= await textEnv();
  const buffer = createBuffer({ host: env.mock.host, state: env.state, ...OPTIONS });
  t.after(() => buffer.close().catch(() => {}));
  const { id } = await buffer.open({ session: 's1', path: NAME });
  return { ...env, buffer, id };
}
async function textEnv() {
  const workspace = await tempDir('coda-artifacts-ws-');
  const state = await tempDir('coda-artifacts-state-');
  const file = join(workspace, NAME);
  await writeFile(file, ORIGINAL);
  return { workspace, state, file, mock: mockCoda({ state, threads: { s1: workspaceOf(workspace) } }) };
}
const set = (text, ifMatch) => [{ op: 'set', path: TEXT_PATH, data: { text }, ...(ifMatch === undefined ? {} : { ifMatch }) }];
const person = (buffer, id, writes) => buffer.write(id, writes, { actor: 'person', session: 's1' });
// 外部改文件：先写同目录的临时文件再改名（原子替换，监听不会读到写了一半的空文件），再核对磁盘上确实是这份内容。
async function replaceExternally(file, text) {
  await writeFile(`${file}.external`, text);
  await rename(`${file}.external`, file);
  assert.equal(await readFile(file, 'utf8'), text, '磁盘上已经是外部改的内容');
}
const body = async (buffer, id) => (await buffer.snapshot(id)).documents.find((doc) => doc.path === TEXT_PATH);

test('打开：按 .fake.txt 登记的格式载入，整份文本是一个文档 text/body；快照带哈希、版本 1（载入）、已保存', async (t) => {
  const { buffer, id, file } = await start(t);
  const snapshot = await buffer.snapshot(id);
  assert.deepEqual(snapshot.documents, [{ path: TEXT_PATH, data: { text: ORIGINAL }, sha256: documentHash({ text: ORIGINAL }) }]);
  assert.deepEqual([snapshot.saved, snapshot.problem, snapshot.version], [true, null, 1]);
  assert.equal(await readFile(file, 'utf8'), ORIGINAL, '打开不改文件');
});

test('写入：整份替换、update 合并字段；带 ifMatch（读到的哈希对得上才写，null 要求不存在，对不上整批不写）；写之后快照和哈希跟上', async (t) => {
  const { buffer, id } = await start(t);
  const before = (await body(buffer, id)).sha256;
  const receipt = await person(buffer, id, set('改了', before));
  assert.deepEqual(receipt.documents, { [TEXT_PATH]: { text: '改了' } });
  assert.equal(receipt.hashes[TEXT_PATH], documentHash({ text: '改了' }));
  assert.deepEqual(await body(buffer, id), { path: TEXT_PATH, data: { text: '改了' }, sha256: documentHash({ text: '改了' }) });
  await assert.rejects(person(buffer, id, set('旧哈希', before)), (error) => error.code === 'conflict' && error.paths[0].path === TEXT_PATH && error.paths[0].expected === before);
  await assert.rejects(person(buffer, id, set('要求不存在', null)), { code: 'conflict' });
  assert.equal((await body(buffer, id)).data.text, '改了', '冲突的批没写');
  await person(buffer, id, [{ op: 'update', path: TEXT_PATH, patch: { text: '合并字段' } }]);
  assert.equal((await body(buffer, id)).data.text, '合并字段');
  await assert.rejects(person(buffer, id, [{ op: 'set', path: TEXT_PATH, data: { text: 5 } }]), { code: 'invalid', message: 'text/body：text 要是字符串' });
  await assert.rejects(person(buffer, id, [{ op: 'set', path: 'elements/e1', data: { text: 'x' } }]), { code: 'invalid', message: '不合法的文档路径：elements/e1' });
});

test('写回：改动停手后写进文件，文件内容就是文本本身（换行、没有结尾换行、CRLF 原样）；写回后已保存，再载入读回一样的文本', async (t) => {
  const env = await start(t);
  const { buffer, id, file } = env;
  for (const text of ['没有结尾换行', '两行\r\nCRLF\r\n', '', '末尾空行\n\n']) {
    await person(buffer, id, set(text));
    assert.equal((await buffer.snapshot(id)).saved, false);
    await buffer.flush(id);
    assert.equal(await readFile(file, 'utf8'), text);
    assert.equal((await buffer.snapshot(id)).saved, true);
  }
  await buffer.close();
  const again = await start(t, env);
  assert.equal((await body(again.buffer, again.id)).data.text, '末尾空行\n\n');
});

test('版本记录：每次写是一个版本，ops.jsonl 里有这批的行（路径、写之前和之后的文档），写回后记写回标记', async (t) => {
  const { buffer, id, state } = await start(t);
  await person(buffer, id, set('第二版'));
  await person(buffer, id, set('第三版'));
  await buffer.flush(id);
  const lines = await readLines(join(state, 'files', id, 'ops.jsonl'));
  const versions = lines.filter((line) => line.type === undefined);
  assert.deepEqual(versions.map((line) => [line.v, line.actor, line.path, line.before?.text ?? null, line.after.text]), [
    [1, 'external', TEXT_PATH, null, ORIGINAL],
    [2, 'person', TEXT_PATH, ORIGINAL, '第二版'],
    [3, 'person', TEXT_PATH, '第二版', '第三版'],
  ]);
  assert.deepEqual(lines.filter((line) => line.type === 'written').map((line) => line.v), [1, 3], '载入时记一个标记（版本 1），写回之后记一个（版本 3）');
  assert.equal((await readHistory(state, id)).head, 3);
});

test('外部改动：文件被换掉后合并进来（文件为准）；内存里没写回的和外部的不一样时记冲突、以文件为准', async (t) => {
  const { buffer, id, file } = await start(t);
  await replaceExternally(file, '外部改的\n');
  await buffer.snapshot(id, { checkDisk: true });
  assert.equal((await body(buffer, id)).data.text, '外部改的\n');
  await person(buffer, id, set('内存里没写回的'));
  const events = [];
  await buffer.connect(id, {}, { send: (event) => events.push(event), end() {} });
  await replaceExternally(file, '外部又改的\n');
  await buffer.snapshot(id, { checkDisk: true });
  await waitFor(() => events.some((event) => event.type === 'conflict'), '冲突事件');
  assert.equal((await body(buffer, id)).data.text, '外部又改的\n');
  assert.deepEqual(events.filter((event) => event.type === 'conflict').map(({ path, mine, theirs }) => [path, mine.text, theirs.text]), [[TEXT_PATH, '内存里没写回的', '外部又改的\n']]);
});

test('不认识的扩展名照旧：登记的格式只管自己的扩展名，白板之外的文件仍被拒绝', async () => {
  const env = await setup();
  const buffer = createBuffer({ host: env.mock.host, state: env.state, ...OPTIONS });
  await assert.rejects(buffer.open({ session: 's1', path: 'notes.txt' }), { code: 'not_board' });
  assert.equal((await buffer.open({ session: 's1', path: 'board.board.json' })).path, 'board.board.json');
  await buffer.close();
});

// ---- 版本：history.mjs 经文件的格式适配器重放、列摘要、比较 ----

test('崩溃恢复：写了一批没写回就退出，重新载入后恢复出这批改动（文件和内存里都是写的那份）', async (t) => {
  const env = await textEnv();
  const child = fileURLToPath(new URL('./support/crash-text-after-write.mjs', import.meta.url));
  await promisify(execFile)(process.execPath, [child, env.state, env.workspace]);
  assert.equal(await readFile(env.file, 'utf8'), ORIGINAL, '退出前没写回');
  const { buffer, id } = await start(t, env);
  assert.equal((await body(buffer, id)).data.text, '崩溃前写的', '重新载入后内存里是崩溃前写的那份');
  await buffer.flush(id);
  assert.equal(await readFile(env.file, 'utf8'), '崩溃前写的', '写回到文件');
});

test('重新载入：文件和记录一致时不多记载入版本，版本号停在写回时的样子', async (t) => {
  const env = await start(t);
  await person(env.buffer, env.id, set('第二版'));
  await env.buffer.flush(env.id);
  const version = (await env.buffer.snapshot(env.id)).version;
  await env.buffer.close();
  const again = await start(t, env);
  assert.equal((await again.buffer.snapshot(again.id)).version, version);
  assert.equal((await body(again.buffer, again.id)).data.text, '第二版');
});

test('重放某一版：stateAt 取出每个版本之后的文本', async (t) => {
  const { buffer, id, state } = await start(t);
  await person(buffer, id, set('第二版'));
  await person(buffer, id, set('第三版'));
  const history = await readHistory(state, id);
  assert.equal(history.format, textFormat, '历史带着这个文件的格式适配器');
  assert.deepEqual([...await stateAt(state, id, 1, history)], [[TEXT_PATH, { text: ORIGINAL }]]);
  assert.deepEqual([...await stateAt(state, id, 2, history)], [[TEXT_PATH, { text: '第二版' }]]);
  assert.deepEqual([...await stateAt(state, id, 3, history)], [[TEXT_PATH, { text: '第三版' }]]);
  assert.deepEqual([...await stateAt(state, id, 3)], [[TEXT_PATH, { text: '第三版' }]], '不给 history 时现读');
});

test('快照：到期存的快照被用到（不是静默退回从头重放），之后的版本从快照往后重放', async (t) => {
  const { buffer, id, state } = await start(t);
  for (let v = 2; v <= CHECKPOINT_EVERY; v += 1) await person(buffer, id, set(`第${v}版`));
  for (const v of [CHECKPOINT_EVERY + 1, CHECKPOINT_EVERY + 2]) await person(buffer, id, set(`第${v}版`));
  const history = await readHistory(state, id);
  assert.deepEqual([history.head, history.snapshots], [CHECKPOINT_EVERY + 2, [CHECKPOINT_EVERY]]);
  const at = async (v) => {
    const documents = await compactStateAt(state, id, v, history);
    return [documents.base, documents.get(TEXT_PATH).text];
  };
  assert.deepEqual(await at(CHECKPOINT_EVERY - 1), [0, `第${CHECKPOINT_EVERY - 1}版`], '快照之前的版本从头重放');
  assert.deepEqual(await at(CHECKPOINT_EVERY), [CHECKPOINT_EVERY, `第${CHECKPOINT_EVERY}版`]);
  assert.deepEqual(await at(CHECKPOINT_EVERY + 2), [CHECKPOINT_EVERY, `第${CHECKPOINT_EVERY + 2}版`], '快照之后的版本从快照往后重放');
  assert.equal((await stateAt(state, id, CHECKPOINT_EVERY + 2, history)).get(TEXT_PATH).text, `第${CHECKPOINT_EVERY + 2}版`);
});

test('版本列表：每一版有摘要（适配器的 summarize 并进条目），changes 里有 text/body（载入是 added，之后是 edited）', async (t) => {
  const { buffer, id, state } = await start(t);
  await person(buffer, id, set('第二版'));
  await person(buffer, id, set('第二版')); // 没变：不是版本
  const groups = groupVersions(await readHistory(state, id));
  assert.deepEqual(groups.map((group) => [group.version, group.actor, group.changes, group.changed]), [
    [2, 'person', [{ path: TEXT_PATH, op: 'edited' }], true],
    [1, 'external', [{ path: TEXT_PATH, op: 'added' }], true],
  ]);
  assert.equal('elements' in groups[0] || 'meta' in groups[0], false, '没有白板的摘要');
  assert.deepEqual(textFormat.summarize([]), { changed: false });
  assert.deepEqual(textFormat.summarize([{ path: TEXT_PATH, op: 'edited' }]), { changed: true });
  await person(buffer, id, set('第三版'));
  await person(buffer, id, set('第二版')); // 同一会话两分钟内的连续版本合成一条，摘要按合成后的 changes 算
  const merged = groupVersions(await readHistory(state, id))[0];
  assert.deepEqual([merged.from, merged.version, merged.changes, merged.changed], [2, 4, [{ path: TEXT_PATH, op: 'edited' }], true]);
});

test('读某一版：视图的 history 路由取出这一版的文本和哈希，diff 给出这一条之前和之后的文本', async (t) => {
  const { buffer, id, state, mock } = await start(t);
  await person(buffer, id, set('第二版'));
  const handler = filesHandler(buffer, createComments({ host: mock.host, state, buffer }), state);
  const read = await request(handler, 'GET', `/files/${id}/history/2`);
  assert.deepEqual(await read.json(), { version: 2, documents: { [TEXT_PATH]: { text: '第二版' } }, hashes: { [TEXT_PATH]: documentHash({ text: '第二版' }) } });
  const diff = await request(handler, 'POST', `/files/${id}/history/diff`, { version: 2, path: TEXT_PATH });
  assert.deepEqual(await diff.json(), { path: TEXT_PATH, op: 'edited', before: { text: ORIGINAL }, after: { text: '第二版' } });
});

test('两版比较：适配器的 diff 给出两边的文本（那一版没有这个文档时为 null）', async (t) => {
  const { buffer, id, state } = await start(t);
  await person(buffer, id, set('第二版'));
  const history = await readHistory(state, id);
  assert.deepEqual(history.format.compareForAgent(await stateAt(state, id, 1, history), await stateAt(state, id, 2, history)), { before: ORIGINAL, after: '第二版' });
  assert.deepEqual(history.format.compareForAgent(await stateAt(state, id, 0, history), await stateAt(state, id, 2, history)), { before: null, after: '第二版' });
});

test('恢复到旧版本：内存和文件都回到那一版，记一个带 restoredFrom 的新版本', async (t) => {
  const { buffer, id, state, file } = await start(t);
  await person(buffer, id, set('第二版'));
  await buffer.flush(id);
  assert.equal(await readFile(file, 'utf8'), '第二版');
  assert.deepEqual(await buffer.restore(id, { version: 1, actor: 'person', session: 's1' }), { version: 3, changed: [TEXT_PATH] });
  assert.equal((await body(buffer, id)).data.text, ORIGINAL);
  await buffer.flush(id);
  assert.equal(await readFile(file, 'utf8'), ORIGINAL, '写回到文件');
  const [latest] = groupVersions(await readHistory(state, id));
  assert.deepEqual([latest.version, latest.restoredFrom, latest.changes], [3, 1, [{ path: TEXT_PATH, op: 'edited' }]]);
  assert.deepEqual(await buffer.restore(id, { version: 1, actor: 'person', session: 's1' }), { version: null, changed: [] }, '已经一样：不写');
});
