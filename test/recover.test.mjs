// 预写日志恢复（buffer.mjs 的 recover）：按崩溃点直接构造状态目录和文件，再新建缓冲层载入。
// a 追加了批、没写回；b 改名成功、标记没记上；c 写回暂停期间记的批；d 没写回期间文件又被外部改了；e 文件被删了；f 引用的 blob 坏了。
// 端到端：子进程写一批后直接退出（插件更新、宿主重启时模块没有关停的机会），再用同一个状态目录新建缓冲层。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFile, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { sha256 } from '../plugin/lib/files.mjs';
import { boardFormat } from '../plugin/lib/formats/board.mjs';
import { readHistory, stateAt } from '../plugin/lib/history.mjs';
import { readLines, setup } from './support/mock-coda.mjs';

const OPTIONS = { writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 };

// 正常打开、关闭一次：ops.jsonl 里有载入版本 1 和写回标记 { 文件的哈希, 1 }。
async function prepare() {
  const env = await setup();
  const first = createBuffer({ host: env.mock.host, state: env.state, ...OPTIONS });
  const { id } = await first.open({ session: 's1', path: 'board.board.json' });
  await first.close();
  const ops = join(env.state, 'files', id, 'ops.jsonl');
  const text = await readFile(env.file, 'utf8');
  return { ...env, id, ops, text, parsed: boardFormat.parse(text) };
}
const lines = (ops) => readLines(ops);
const marks = async (ops) => (await lines(ops)).filter((line) => line.type === 'written');

// 一批记上了的改动（版本 v）：changes 是 路径 → 新值（null 删掉），before 取 `documents`。
async function commit(env, v, changes, documents, actor = 'person', writeId = undefined) {
  const b = randomBytes(6).toString('hex');
  const entries = Object.entries(changes).map(([path, after], i, all) => ({
    at: new Date().toISOString(), file: env.id, actor, session: 's1', op: after === null ? 'delete' : 'set', path,
    id: path.startsWith('elements/') ? path.slice(9) : null, before: documents.get(path) ?? null, after, v, b, i, n: all.length, blobs: 1, ...(i === 0 ? { writeId } : {}),
  }));
  await appendFile(env.ops, entries.map((entry) => JSON.stringify(entry) + '\n').join(''));
  const next = new Map(documents);
  for (const [path, after] of Object.entries(changes)) after === null ? next.delete(path) : next.set(path, after);
  return next;
}
async function reopen(t, env) {
  const buffer = createBuffer({ host: env.mock.host, state: env.state, ...OPTIONS });
  t.after(() => buffer.close().catch(() => {}));
  const { id } = await buffer.open({ session: 's1', path: 'board.board.json' });
  return { buffer, id, snapshot: await buffer.snapshot(id) };
}
const text = (documents, path) => documents.get(path).text;
// 恢复过一次之后关掉再载入：文件的字节和 ops.jsonl 都不再变。
async function settled(t, env, buffer) {
  await buffer.close();
  const before = [await readFile(env.file, 'utf8'), await readFile(env.ops, 'utf8')];
  const again = await reopen(t, env);
  await again.buffer.close();
  assert.deepEqual([await readFile(env.file, 'utf8'), await readFile(env.ops, 'utf8')], before, '再载入一次什么也不变');
}
const persisted = (documents) => new Map([...documents].filter(([path]) => boardFormat.isPersisted(path)));
// 文件里的文档（只留进文件的：board/meta、elements/<id>）。
const fileDocuments = async (file) => persisted(boardFormat.parse(await readFile(file, 'utf8')).documents);

test('a：追加了批、还没写回就退出：重放这些批、走写回、记标记；不新增版本', async (t) => {
  const env = await prepare();
  const e3 = { ...env.parsed.documents.get('elements/e3'), text: '没写回的' };
  const expected = await commit(env, 2, { 'elements/e3': e3 }, env.parsed.documents);
  const before = (await lines(env.ops)).length;
  const { buffer, snapshot } = await reopen(t, env);
  assert.equal(snapshot.version, 2);
  assert.equal(snapshot.saved, true);
  assert.equal(text(await fileDocuments(env.file), 'elements/e3'), '没写回的');
  assert.deepEqual(await fileDocuments(env.file), persisted(expected));
  const added = (await lines(env.ops)).slice(before);
  const hash = sha256(await readFile(env.file, 'utf8'));
  assert.deepEqual(added.map((line) => [line.type, line.v, line.hash]), [['writing', 2, hash], ['written', 2, hash]], '只多了写回前后的两行');
  assert.equal(added[0].from.v, 1);
  await settled(t, env, buffer);
});

test('b：改名成功、标记还没记上：文件已经是最新版本，只补标记，不当外部改动、不再记版本，文件不动', async (t) => {
  const env = await prepare();
  const latest = await commit(env, 2, { 'elements/e3': { ...env.parsed.documents.get('elements/e3'), text: '写出去了' } }, env.parsed.documents);
  const written = boardFormat.serialize(latest, env.parsed.context);
  await writeFile(env.file, written);
  const before = (await lines(env.ops)).length;
  const { buffer, snapshot } = await reopen(t, env);
  assert.deepEqual([snapshot.version, snapshot.saved], [2, true]);
  assert.equal(await readFile(env.file, 'utf8'), written, '文件没动');
  const added = (await lines(env.ops)).slice(before);
  // disk 行记的是「文件相对底变了什么」（这里是自己那次写回），和标记一起把记录补齐。
  assert.deepEqual(added.map((line) => [line.type, line.v, line.hash]), [['disk', undefined, undefined], ['written', 2, sha256(written)]]);
  await settled(t, env, buffer);
});

test('c：写回暂停期间记下的批（超限）：照 a 重放；仍然超限就保持暂停、不写文件，删回上限以内后写回', async (t) => {
  const env = await prepare();
  const note = env.parsed.documents.get('elements/e3');
  const many = Object.fromEntries(Array.from({ length: 800 }, (_, i) => [`elements/m${i}`, { ...note, text: `第 ${i} 个`, y: 1000 + i }]));
  await commit(env, 2, many, env.parsed.documents);
  const { buffer, snapshot } = await reopen(t, env);
  assert.equal(snapshot.problem?.code, 'too_many_elements');
  assert.equal(snapshot.saved, false);
  assert.equal(await readFile(env.file, 'utf8'), env.text, '超限：文件不动');
  assert.equal(snapshot.documents.filter((doc) => doc.path.startsWith('elements/m')).length, 800);
  await buffer.write(env.id, Array.from({ length: 20 }, (_, i) => ({ op: 'delete', path: `elements/m${i}` })), { actor: 'person', session: 's1' });
  await buffer.flush(env.id);
  const items = await fileDocuments(env.file);
  assert.equal([...items.keys()].filter((path) => path.startsWith('elements/m')).length, 780);
  assert.equal((await marks(env.ops)).at(-1).v, 3);
});

test('d：没写回期间文件又被外部改了：以最后写回的为底按元素合并；外部那部分记成外部的一批，两边都改的以文件为准并记冲突', async (t) => {
  const env = await prepare();
  const doc = (path, text) => ({ ...env.parsed.documents.get(path), text });
  await commit(env, 2, { 'elements/e3': doc('elements/e3', '日志里改的 e3'), 'elements/e5': doc('elements/e5', '只在日志里改的 e5') }, env.parsed.documents);
  const external = new Map(env.parsed.documents);
  external.set('elements/e3', doc('elements/e3', '文件里改的 e3'));
  external.set('elements/e4', doc('elements/e4', '只在文件里改的 e4'));
  await writeFile(env.file, boardFormat.serialize(external, env.parsed.context));
  const { buffer, snapshot } = await reopen(t, env);
  const items = await fileDocuments(env.file);
  assert.deepEqual(['elements/e3', 'elements/e4', 'elements/e5'].map((path) => text(items, path)), ['文件里改的 e3', '只在文件里改的 e4', '只在日志里改的 e5']);
  assert.equal(snapshot.version, 3);
  const history = await readHistory(env.state, env.id);
  const merged = history.versions.at(-1);
  assert.deepEqual([merged.v, merged.actor, merged.entries.every((entry) => entry.load), merged.entries.map((entry) => entry.path).sort()], [3, 'external', true, ['elements/e3', 'elements/e4']]);
  const conflicts = (await lines(env.ops)).filter((line) => line.type === 'conflict');
  assert.deepEqual(conflicts.map((line) => [line.path, line.mine.text, line.theirs.text]), [['elements/e3', '日志里改的 e3', '文件里改的 e3']]);
  assert.deepEqual(new Map([...(await stateAt(env.state, env.id, 3))].sort()), new Map([...items].sort()), '最新版本和文件一致');
  assert.equal((await marks(env.ops)).at(-1).hash, sha256(await readFile(env.file, 'utf8')));
  await settled(t, env, buffer);
});

// 写入编号：恢复时没写进文件的那一批（和磁盘上的改动撞了、或放弃恢复）不能再当「写过了」交回，否则人的字就没了。
const resend = (buffer, id, path, value) => buffer.write(id, [{ op: 'update', path, patch: { text: value }, ifMatch: '0'.repeat(64) }], { actor: 'person', session: 's1', writeId: 'w' });

for (const [name, theirs, recognized] of [['磁盘上改的是别的元素', 'elements/e4', true], ['磁盘上改的是同一个元素', 'elements/e3', false]]) {
  test(`写入编号与恢复：没写回期间${name}，重启后那个编号${recognized ? '照认' : '不再认'}`, async (t) => {
    const env = await prepare();
    const doc = (path, value) => ({ ...env.parsed.documents.get(path), text: value });
    await commit(env, 2, { 'elements/e3': doc('elements/e3', '日志里改的') }, env.parsed.documents, 'person', 'w');
    const external = new Map(env.parsed.documents);
    external.set(theirs, doc(theirs, '文件里改的'));
    await writeFile(env.file, boardFormat.serialize(external, env.parsed.context));
    const { buffer, id } = await reopen(t, env);
    const check = async (buffer) => {
      if (!recognized) return assert.rejects(resend(buffer, id, 'elements/e3', '日志里改的'), { code: 'conflict' });
      const replayed = await resend(buffer, id, 'elements/e3', '日志里改的');
      assert.deepEqual([replayed.recorded, replayed.version, replayed.documents['elements/e3'].text], [true, 2, '日志里改的']);
    };
    await check(buffer);
    await buffer.close(); // 写回标记记上之后再载入一次，结论不变（靠记下的 conflict 行）
    await check((await reopen(t, env)).buffer);
  });
}

// 内容没变的那一批不成版本，它说的内容在那时的版本里：那一版没写进文件、又被盖掉的，编号同样不认。
for (const [name, theirs, recognized] of [['磁盘上改的是别的元素', 'elements/e4', true], ['磁盘上改的是同一个元素', 'elements/e3', false]]) {
  test(`写入编号与恢复：内容没变的一批、那时的版本没写回期间${name}，重启后那个编号${recognized ? '照认' : '不再认'}`, async (t) => {
    const env = await prepare();
    const doc = (path, value) => ({ ...env.parsed.documents.get(path), text: value });
    await commit(env, 2, { 'elements/e3': doc('elements/e3', '助手改的') }, env.parsed.documents, 'agent');
    const e3 = doc('elements/e3', '助手改的');
    await appendFile(env.ops, `${JSON.stringify({ at: new Date().toISOString(), file: env.id, actor: 'person', session: 's1', op: 'update', path: 'elements/e3', id: 'e3', before: e3, after: e3, writeId: 'w', unversioned: 2, wrote: { 'elements/e3': '0'.repeat(64) }, blobs: 1 })}\n`);
    const external = new Map(env.parsed.documents);
    external.set(theirs, doc(theirs, '文件里改的'));
    await writeFile(env.file, boardFormat.serialize(external, env.parsed.context));
    const { buffer, id } = await reopen(t, env);
    const check = async (buffer) => {
      if (!recognized) return assert.rejects(resend(buffer, id, 'elements/e3', '助手改的'), { code: 'conflict' });
      const replayed = await resend(buffer, id, 'elements/e3', '助手改的');
      assert.deepEqual([replayed.recorded, replayed.version], [true, 2]);
    };
    await check(buffer);
    await buffer.close();
    await check((await reopen(t, env)).buffer);
  });
}

test('写入编号与恢复：放弃恢复的那一批，编号不再认，这次和下次载入都一样', async (t) => {
  const env = await prepare();
  const e3 = { ...env.parsed.documents.get('elements/e3'), text: '没写回的' };
  await commit(env, 2, { 'elements/e3': e3 }, env.parsed.documents, 'person', 'w');
  // 让这一批补不回来：引用一个不在的 blob。
  const rows = (await readFile(env.ops, 'utf8')).trimEnd().split('\n');
  rows[rows.length - 1] = JSON.stringify({ ...JSON.parse(rows.at(-1)), after: { ...e3, text: { $blob: '0'.repeat(64) } } });
  await writeFile(env.ops, `${rows.join('\n')}\n`);
  const { buffer, id } = await reopen(t, env);
  assert.equal((await lines(env.ops)).at(-1).type, 'recovery_skipped');
  await assert.rejects(resend(buffer, id, 'elements/e3', '没写回的'), { code: 'conflict' });
  await buffer.close();
  await assert.rejects(resend((await reopen(t, env)).buffer, id, 'elements/e3', '没写回的'), { code: 'conflict' });
});

test('e：文件被外部删了：载入以 not_found 失败，不重新建文件；历史照样能读', async (t) => {
  const env = await prepare();
  await commit(env, 2, { 'elements/e3': { ...env.parsed.documents.get('elements/e3'), text: '没写回的' } }, env.parsed.documents);
  await rm(env.file);
  const buffer = createBuffer({ host: env.mock.host, state: env.state, ...OPTIONS });
  t.after(() => buffer.close().catch(() => {}));
  await assert.rejects(buffer.open({ session: 's1', path: 'board.board.json' }), { code: 'not_found' });
  await assert.rejects(stat(env.file), { code: 'ENOENT' });
  const history = await readHistory(env.state, env.id);
  assert.equal(history.head, 2);
  assert.equal(text(await stateAt(env.state, env.id, 2, history), 'elements/e3'), '没写回的');
});

test('f：没写回的批引用的 blob 不在：放弃恢复，以磁盘为准；不记载入版本，只记一行说明；文件不动', async (t) => {
  const env = await prepare();
  const src = `data:image/png;base64,${'Q29kYSBm'.repeat(1000)}`;
  // 一张图（存进 blob）的那一批，以及之后的一批，都没写回。
  const buffer = createBuffer({ host: env.mock.host, state: env.state, ...OPTIONS });
  await buffer.open({ session: 's1', path: 'board.board.json' });
  const blobs = join(env.state, 'files', env.id, 'blobs');
  // 用缓冲层把图记进日志（blob 落盘、行里是引用），再把写回改成失败、关掉：文件还是原样。
  await buffer.write(env.id, [{ op: 'set', path: 'elements/img', data: { type: 'image', x: 0, y: 900, w: 100, h: 100, src }, ifMatch: null }], { actor: 'agent', session: 's1' });
  await rm(env.file);
  await buffer.close().catch(() => {});
  await writeFile(env.file, env.text);
  const [hash] = await readdir(blobs);
  await rm(join(blobs, hash));
  const before = await lines(env.ops);
  const { snapshot } = await reopen(t, env);
  assert.equal(await readFile(env.file, 'utf8'), env.text, '文件不动');
  assert.equal(snapshot.documents.some((doc) => doc.path === 'elements/img'), false, '以磁盘为准');
  assert.equal(snapshot.problem, null);
  const added = (await lines(env.ops)).slice(before.length);
  assert.deepEqual(added.map((line) => line.type), ['recovery_skipped']);
  assert.match(added[0].message, new RegExp(`blobs/${hash}`));
  assert.equal((await readHistory(env.state, env.id)).head, 2, '没写回的那一批留在历史里，没有载入版本把它撤掉');
});

test('端到端：写了一批、还没写回进程就退出（插件更新、宿主重启）；新实例载入后文件里有这批改动，这批在版本列表里只出现一次，没有外部版本', async (t) => {
  const env = await setup();
  const child = fileURLToPath(new URL('./support/crash-after-write.mjs', import.meta.url));
  await promisify(execFile)(process.execPath, [child, env.state, env.workspace]);
  assert.equal(await readFile(env.file, 'utf8').then((value) => value.includes('崩溃前写的')), false, '退出前没写回');
  const { id, snapshot } = await reopen(t, env);
  assert.equal(text(await fileDocuments(env.file), 'elements/e3'), '崩溃前写的');
  assert.equal(snapshot.saved, true);
  const history = await readHistory(env.state, id);
  assert.deepEqual(history.versions.map((version) => [version.v, version.actor, version.entries.some((entry) => entry.load === true)]), [[1, 'external', true], [2, 'person', false]]);
  assert.equal(history.versions.filter((version) => version.entries.some((entry) => entry.after?.text === '崩溃前写的')).length, 1);
});

test('运行中合并过外部改动，之后文件在没载入期间被还原成最后写出的字节：重新载入时以磁盘为准，不把那批外部改动重写进文件', async (t) => {
  const env = await prepare();
  const buffer = createBuffer({ host: env.mock.host, state: env.state, ...OPTIONS });
  const { id } = await buffer.open({ session: 's1', path: 'board.board.json' });
  const external = new Map(env.parsed.documents);
  external.set('elements/e3', { ...env.parsed.documents.get('elements/e3'), text: '外部改的' });
  await writeFile(env.file, boardFormat.serialize(external, env.parsed.context));
  await buffer.snapshot(id, { checkDisk: true }); // 合并完、版本前进
  assert.equal((await readHistory(env.state, id)).head, 2);
  await buffer.close();
  await writeFile(env.file, env.text); // git checkout：还原成最后写出的字节
  await reopen(t, env);
  assert.equal(await readFile(env.file, 'utf8'), env.text, '文件一个字节不动');
});
