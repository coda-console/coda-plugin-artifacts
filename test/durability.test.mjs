// 「回过成功的改动不能悄悄没了」和依据不能认错：重启恢复、依据、版本记录里的坏行、读不了的取值、文件不在时的重交。
import assert from 'node:assert/strict';
import { appendFile, readFile, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { fileDir } from '../plugin/lib/files.mjs';
import { registerFormat } from '../plugin/lib/formats/index.mjs';
import { TEXT_PATH, markdownFormat } from '../plugin/lib/formats/markdown.mjs';
import { groupVersions, readHistory, stateAt } from '../plugin/lib/history.mjs';
import { runtimeFor, unchangedSince } from '../plugin/lib/runtime.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { FILE, loadLib, startEnv } from './support/env.mjs';
import { failAppend, failRename } from './support/faults.mjs';
import { baselineEnv, editFile } from './support/baseline.mjs';
import { readLines, request, setup, workspaceOf } from './support/mock-coda.mjs';
import { TEXT_PATH as PLAIN_PATH, textFormat } from './support/text-format.mjs';

const lib = await loadLib();
const update = (id, patch) => ({ op: 'update', path: `elements/${id}`, patch });
const basis = (version, more = {}) => ({ kind: 'artifact', version, ...more });
const commit = (env, body) => env.svc('POST', `/files/${env.id}/commit`, body);
const snapshot = (env) => env.svc('GET', `/files/${env.id}/snapshot`).then((reply) => reply.body);
const logOf = (env) => join(fileDir(env.state, env.id), 'ops.jsonl');
// 要「崩溃」的那一套：之后不会真的停掉，监听推到永远不触发，免得它在新的一套之外又把文件的改动合并一遍。
const doomed = { ...lib, createBuffer: (options) => lib.createBuffer({ ...options, watchDelayMs: 1e9 }) };
async function crashable(t) {
  const { workspace, state, file } = await setup();
  const env = await startEnv({ lib: doomed, workspace, state, threads: { s1: workspaceOf(workspace) } });
  t.after(() => env.buffer.close().catch(() => {}));
  return { ...env, file };
}
const panel = { title: '间距', controls: [{ id: 'gap', kind: 'toggle', label: '间距', value: false }], compute: '() => []' };

/** 不关旧的缓冲层、直接用同一份状态和工作目录起一套新的：宿主重启时模块没有关停的机会。 */
async function restart(t, env, { open = true } = {}) {
  const again = await startEnv({ lib, workspace: env.workspace, state: env.state, open });
  t.after(() => again.buffer.close().catch(() => {}));
  return { ...again, file: env.file, id: env.id };
}
const item = async (file, id) => JSON.parse(await readFile(file, 'utf8')).items.find((one) => one.id === id);

// ---------- 恢复 ----------

test('外部改动夹在写回标记和没写回的提交之间：重启后提交的内容在文件里，同号重交仍回原来的回执', async (t) => {
  const env = await crashable(t);
  await env.buffer.write(env.id, [update('e4', { text: '人打的字' })], { actor: 'person' }); // 没写回
  await editFile(env, (board) => { board.items.find((one) => one.id === 'e2').text = '外部改动'; });
  const { version } = await snapshot(env);
  const body = { basis: basis(version), operation: 'crash', writes: [update('e3', { text: '收到 200 的内容' })] };
  const saved = await commit(env, body);
  assert.equal(saved.status, 200);

  const after = await restart(t, env);
  await after.buffer.flush(after.id);
  assert.deepEqual([(await item(env.file, 'e3')).text, (await item(env.file, 'e4')).text, (await item(env.file, 'e2')).text], ['收到 200 的内容', '人打的字', '外部改动']);
  const replay = await commit(after, body);
  assert.deepEqual([replay.status, replay.body.version], [200, saved.body.version]);
  assert.equal((await readHistory(env.state, env.id)).head, saved.body.version, '单纯没写完：不多记版本');
});

test('没写回期间外部又改了同一个元素：以文件为准，记冲突，提交过的那一版还在历史里', async (t) => {
  const env = await crashable(t);
  await env.buffer.write(env.id, [update('e5', { text: '人打的字' })], { actor: 'person' }); // 没写回：之后并进来的外部改动记不了写回标记
  await editFile(env, (board) => { board.items.find((one) => one.id === 'e2').text = '第一次外部改动'; });
  const { version } = await snapshot(env);
  const saved = await commit(env, { basis: basis(version), operation: 'crash', writes: [update('e3', { text: '提交的' }), update('e4', { text: '也是提交的' })] });
  const board = JSON.parse(await readFile(env.file, 'utf8'));
  board.items.find((one) => one.id === 'e3').text = '关停期间外部改的';
  await writeFile(env.file, JSON.stringify(board));

  const after = await restart(t, env);
  await after.buffer.flush(after.id);
  assert.deepEqual([(await item(env.file, 'e3')).text, (await item(env.file, 'e4')).text, (await item(env.file, 'e5')).text], ['关停期间外部改的', '也是提交的', '人打的字']);
  assert.equal((await stateAt(env.state, env.id, saved.body.version)).get('elements/e3').text, '提交的');
  const conflicts = (await readLines(logOf(env))).filter((line) => line.type === 'conflict');
  assert.deepEqual(conflicts.map((line) => [line.id, line.mine.text, line.theirs.text]), [['e3', '提交的', '关停期间外部改的']]);
});

// 改名成功、写回标记没落盘就退出：文件里只要有一处（删除不算）已经是新值，那次写回就是成了，底取最新版本而不是标记那一版。
/** 一次提交（改 e3、e4、删 e1），返回提交前的白板、文件的写法和提交的版本。`written`：文件换过、只差标记。 */
async function pendingCommit(t, { written }) {
  const env = await crashable(t);
  const before = JSON.parse(await readFile(env.file, 'utf8'));
  const { version } = await snapshot(env);
  const saved = await commit(env, { basis: basis(version), operation: 'window', writes: [update('e3', { text: '提交的' }), update('e4', { text: '也是提交的' }), { op: 'delete', path: 'elements/e1' }] });
  assert.equal(saved.status, 200);
  if (written) {
    await env.buffer.flush(env.id);
    const rows = (await readFile(logOf(env), 'utf8')).trimEnd().split('\n');
    assert.equal(JSON.parse(rows.at(-1)).type, 'written');
    await writeFile(logOf(env), `${rows.slice(0, -1).join('\n')}\n`);
  }
  const old = (id) => before.items.find((one) => one.id === id);
  const external = async (change) => {
    const board = JSON.parse(await readFile(env.file, 'utf8'));
    change(board);
    await writeFile(env.file, JSON.stringify(board));
  };
  return { env, before, old, external, version: saved.body.version };
}
// 冲突里的元素（整块的顺序表跟着元素的增删走，记成 'meta'）。
const conflictsIn = async (env) => (await readLines(logOf(env))).filter((line) => line.type === 'conflict').map((line) => (line.id === null ? 'meta' : [line.id, line.mine?.text ?? null, line.theirs?.text ?? null])).sort();
const textsIn = async (file) => Promise.all(['e3', 'e4', 'e1'].map(async (id) => (await item(file, id))?.text ?? null));

test('改名成功、标记没记上，之后外部把一处改回旧值、把删掉的加回来：认作外部改动，以文件为准并记冲突', async (t) => {
  const { env, old, external, version } = await pendingCommit(t, { written: true });
  await external((board) => {
    board.items.find((one) => one.id === 'e3').text = old('e3').text;
    board.items.push(old('e1'));
  });
  const after = await restart(t, env);
  await after.buffer.flush(after.id);
  assert.deepEqual(await textsIn(env.file), [old('e3').text, '也是提交的', old('e1').text]);
  assert.deepEqual(await conflictsIn(env), [['e1', null, old('e1').text], ['e3', '提交的', old('e3').text], 'meta']);
  assert.equal((await stateAt(env.state, env.id, version)).get('elements/e3').text, '提交的');
  assert.equal((await readHistory(env.state, env.id)).head, version + 1);
  // 再载入一次什么也不变。
  await after.buffer.close();
  const log = await readFile(logOf(env), 'utf8');
  const again = await restart(t, env);
  await again.buffer.flush(again.id);
  assert.equal(await readFile(logOf(env), 'utf8'), log);
});

// 标记记不上、之后又记了一批还没写回：文件停在中间那一版。证据只担保到改过那个元素的版本，后一批照旧当没写回。
for (const reverted of [false, true]) {
  test(`改名成功、标记没记上、又记了一批没写回${reverted ? '，外部把前一批的一处改回旧值' : ''}：后一批照样补上`, async (t) => {
    const { env, old, external } = await pendingCommit(t, { written: true });
    await env.buffer.write(env.id, [update('e8', { text: '后一批' })], { actor: 'person' });
    if (reverted) {
      // 直接改文件再重启（不经旧的那个进程）。
      await external((board) => { board.items.find((one) => one.id === 'e3').text = old('e3').text; });
    }
    const after = await restart(t, env);
    await after.buffer.flush(after.id);
    assert.deepEqual([(await item(env.file, 'e3')).text, (await item(env.file, 'e4')).text, (await item(env.file, 'e8')).text], [reverted ? old('e3').text : '提交的', '也是提交的', '后一批']);
    assert.deepEqual(await conflictsIn(env), reverted ? [['e3', '提交的', old('e3').text]] : []);
  });
}

// 一次都没试过写回（没有「打算写」）：文件里碰巧有一处是新值也不算写成了，别的处照样补上。
test('还没写回、外部恰好做了同样的一处改动：别的处照样补上，不记冲突', async (t) => {
  const { env, external } = await pendingCommit(t, { written: false });
  await external((board) => { board.items.find((one) => one.id === 'e3').text = '提交的'; });
  const after = await restart(t, env);
  await after.buffer.flush(after.id);
  assert.deepEqual(await textsIn(env.file), ['提交的', '也是提交的', null]);
  assert.deepEqual(await conflictsIn(env), []);
});

/** 写回停在改名之前就退出：记了「打算写」，改名没做，撤掉它的那一行也没记。 */
async function dieBeforeRename(env) {
  const restore = [failRename(env.file), failAppend(logOf(env), 'disk')];
  await env.buffer.flush(env.id);
  restore.reverse().forEach((undo) => undo());
}

test('改名失败、外部恰好做了同样的一处改动：记下了那次没写成，别的处照样补上', async (t) => {
  const { env, external } = await pendingCommit(t, { written: false });
  const restore = failRename(env.file);
  await env.buffer.flush(env.id);
  restore();
  await external((board) => { board.items.find((one) => one.id === 'e3').text = '提交的'; });
  const after = await restart(t, env);
  await after.buffer.flush(after.id);
  assert.deepEqual(await textsIn(env.file), ['提交的', '也是提交的', null]);
  assert.deepEqual(await conflictsIn(env), []);
});

// 停在改名之前和改名成功、标记没记上，记录里是同一个样子：这时外部做了同样的改动，只能认作写成了，但每一处都记冲突。
test('停在改名之前、外部恰好做了同样的一处改动：别的处以文件为准，逐处记冲突，内容还在历史里', async (t) => {
  const { env, old, external, version } = await pendingCommit(t, { written: false });
  await dieBeforeRename(env);
  await external((board) => { board.items.find((one) => one.id === 'e3').text = '提交的'; });
  const after = await restart(t, env);
  await after.buffer.flush(after.id);
  assert.deepEqual(await textsIn(env.file), ['提交的', old('e4').text, old('e1').text]);
  assert.deepEqual(await conflictsIn(env), [['e1', null, old('e1').text], ['e4', '也是提交的', old('e4').text], 'meta']);
  assert.equal((await stateAt(env.state, env.id, version)).get('elements/e4').text, '也是提交的');
});

test('停在改名之前、之后模块并进来过外部改动：那次没写成，没写回的照样补上', async (t) => {
  const { env, external } = await pendingCommit(t, { written: false });
  await dieBeforeRename(env);
  await external((board) => { board.items.find((one) => one.id === 'e3').text = '提交的'; });
  await env.buffer.snapshot(env.id, { checkDisk: true });
  const after = await restart(t, env);
  await after.buffer.flush(after.id);
  assert.deepEqual(await textsIn(env.file), ['提交的', '也是提交的', null]);
  assert.deepEqual(await conflictsIn(env), []);
});

// 撤掉那一行的必要：不撤的话，改回过旧值的那一处让整份换回旧字节看起来像是写成了，之后的提交会无声盖掉它。
test('改名失败、后来又改过，外部把文件整份换回旧字节：按没写成判断，两边都改的记冲突', async (t) => {
  const env = await crashable(t);
  const bytes = await readFile(env.file, 'utf8');
  const original = (await item(env.file, 'e3')).text;
  await post(env, 'v2', [update('e3', { text: '甲' })]);
  await env.buffer.flush(env.id);
  await post(env, 'v3', [update('e3', { text: original }), update('e4', { text: '乙' })]);
  const restore = failRename(env.file);
  await env.buffer.flush(env.id);
  restore();
  await post(env, 'v4', [update('e3', { text: '丙' })]);
  await writeFile(env.file, bytes);
  const after = await restart(t, env);
  await after.buffer.flush(after.id);
  assert.deepEqual([(await item(env.file, 'e3')).text, (await item(env.file, 'e4')).text], [original, '乙']);
  assert.deepEqual(await conflictsIn(env), [['e3', '丙', original]]);
});

/** 写回一次，但「写回标记」追加不上。 */
async function writeUnmarked(env) {
  const restore = failAppend(logOf(env), 'written');
  await env.buffer.flush(env.id);
  restore();
  assert.ok(restore.state.count > 0);
}
const post = async (env, operation, writes) => {
  const { version } = await snapshot(env);
  const body = { basis: basis(version), operation, writes };
  assert.equal((await commit(env, body)).status, 200);
  return body;
};

test('值绕回来：标记没记上之后改掉又改回、同批还改了别处，重启后照样补上', async (t) => {
  const env = await crashable(t);
  await post(env, 'v2', [update('e3', { text: '落盘值' })]);
  await writeUnmarked(env);
  await post(env, 'v3', [update('e3', { text: '中间值' })]);
  const last = await post(env, 'v4', [update('e3', { text: '落盘值' }), update('e4', { text: '最新确认内容' })]);
  const after = await restart(t, env);
  await after.buffer.flush(after.id);
  assert.deepEqual([(await item(env.file, 'e3')).text, (await item(env.file, 'e4')).text], ['落盘值', '最新确认内容']);
  assert.deepEqual(await conflictsIn(env), []);
  const replay = await commit(after, last);
  assert.deepEqual([replay.status, replay.body.version], [200, 4]);
});

test('标记没记上，外部改过又撤回、撤回时模块不在：看到过的那次算数，撤回认作外部改动', async (t) => {
  const env = await crashable(t);
  const initial = (await item(env.file, 'e2')).text;
  await post(env, 'v2', [update('e3', { text: '落盘值' })]);
  await writeUnmarked(env);
  await post(env, 'v3', [update('e4', { text: '未写回的提交' })]);
  await editFile(env, (board) => { board.items.find((one) => one.id === 'e2').text = '外部第一次编辑'; });
  const disk = JSON.parse(await readFile(env.file, 'utf8'));
  disk.items.find((one) => one.id === 'e2').text = initial;
  await writeFile(env.file, JSON.stringify(disk));
  const after = await restart(t, env);
  await after.buffer.flush(after.id);
  assert.deepEqual([(await item(env.file, 'e2')).text, (await item(env.file, 'e4')).text], [initial, '未写回的提交']);
  const head = (await readHistory(env.state, env.id)).versions.at(-1);
  assert.deepEqual([head.actor, head.entries.map((entry) => entry.path)], ['external', ['elements/e2']]);
});

// 「打算写」记不上不挡写回。标记也没记上时，没记上的标记跟着下一批一起补上：改掉又改回的那一批不会被当成没改过。
test('「打算写」和标记都记不上：标记跟着下一批补上，之后改回原值的提交不丢', async (t) => {
  const env = await crashable(t);
  const original = (await item(env.file, 'e3')).text;
  await post(env, 'v2', [update('e3', { text: '写出去的' })]);
  const restore = [failAppend(logOf(env), 'writing'), failAppend(logOf(env), 'written')];
  await env.buffer.flush(env.id);
  restore.reverse().forEach((undo) => undo());
  assert.equal((await item(env.file, 'e3')).text, '写出去的');
  await post(env, 'v3', [update('e3', { text: original })]);
  const rows = await readLines(logOf(env));
  assert.deepEqual(rows.slice(-2).map((line) => [line.type, line.v]), [['written', 2], [undefined, 3]]);
  const after = await restart(t, env);
  await after.buffer.flush(after.id);
  assert.equal((await item(env.file, 'e3')).text, original);
  assert.deepEqual(await conflictsIn(env), []);
});

test('只记不上「打算写」：照常写回，重启后和只有标记时一样判断', async (t) => {
  const env = await crashable(t);
  await post(env, 'v2', [update('e3', { text: '写出去的' })]);
  const restore = failAppend(logOf(env), 'writing');
  await env.buffer.flush(env.id);
  restore();
  assert.equal(restore.state.count, 1);
  assert.equal((await item(env.file, 'e3')).text, '写出去的');
  await post(env, 'v3', [update('e4', { text: '后一批' })]);
  const after = await restart(t, env);
  await after.buffer.flush(after.id);
  assert.deepEqual([(await item(env.file, 'e3')).text, (await item(env.file, 'e4')).text], ['写出去的', '后一批']);
  assert.deepEqual(await conflictsIn(env), []);
});

// 旧版读记录时不认识的行一律不当版本、不当标记：多出来的 writing 行不影响版本和回执。
test('「打算写」的行不是版本，也不改版本列表', async (t) => {
  const env = await crashable(t);
  await post(env, 'v2', [update('e3', { text: '写出去的' })]);
  await env.buffer.flush(env.id);
  const rows = await readLines(logOf(env));
  assert.deepEqual(rows.slice(-2).map((line) => [line.type, line.v, line.from?.v]), [['writing', 2, 1], ['written', 2, undefined]]);
  const before = await readHistory(env.state, env.id);
  await writeFile(logOf(env), rows.filter((line) => line.type !== 'writing').map((line) => `${JSON.stringify(line)}\n`).join(''));
  const without = await readHistory(env.state, env.id);
  assert.deepEqual([without.head, without.versions.length, without.written], [before.head, before.versions.length, before.written]);
});

test('还没写回、外部只做了同样的删除：删除不算写回成了的证据，别的处照样补上', async (t) => {
  const { env, external } = await pendingCommit(t, { written: false });
  await external((board) => { board.items = board.items.filter((one) => one.id !== 'e1'); });
  const after = await restart(t, env);
  await after.buffer.flush(after.id);
  assert.deepEqual(await textsIn(env.file), ['提交的', '也是提交的', null]);
  assert.deepEqual(await conflictsIn(env), []);
});

test('合并过外部改动、又改回原值还没写回，文件被整份还原成标记那一版：标记那一版本来就有的值不算证据', async (t) => {
  const env = await crashable(t);
  const written = await readFile(env.file, 'utf8');
  const original = JSON.parse(written).items.find((one) => one.id === 'e2').text;
  await env.buffer.write(env.id, [update('e4', { text: '人打的字' })], { actor: 'person' }); // 没写回
  await editFile(env, (board) => { board.items.find((one) => one.id === 'e2').text = '外部改动'; });
  const { version } = await snapshot(env);
  await commit(env, { basis: basis(version), operation: 'back', writes: [update('e2', { text: original }), update('e3', { text: '提交的' })] });
  await writeFile(env.file, written); // git checkout
  const after = await restart(t, env);
  await after.buffer.flush(after.id);
  assert.deepEqual([(await item(env.file, 'e3')).text, (await item(env.file, 'e4')).text], ['提交的', '人打的字']);
});

test('外部改动合并过、之后文件被还原成最后写出的字节：外部改过的跟着还原，没写回的提交照样补上', async (t) => {
  const env = await crashable(t);
  const written = await readFile(env.file, 'utf8');
  await env.buffer.write(env.id, [update('e4', { text: '人打的字' })], { actor: 'person' }); // 没写回
  await editFile(env, (board) => { board.items.find((one) => one.id === 'e2').text = '外部改动'; });
  const { version } = await snapshot(env);
  await commit(env, { basis: basis(version), operation: 'crash', writes: [update('e3', { text: '提交的' })] });
  await writeFile(env.file, written); // git checkout

  const after = await restart(t, env);
  await after.buffer.flush(after.id);
  assert.deepEqual([(await item(env.file, 'e3')).text, (await item(env.file, 'e4')).text, (await item(env.file, 'e2')).text], ['提交的', '人打的字', JSON.parse(written).items.find((one) => one.id === 'e2').text]);
});

test('整块白板的字段合并过（外部改标题、内存里加元素没写回）：重启后两边都在', async (t) => {
  const env = await crashable(t);
  await env.buffer.write(env.id, [{ op: 'set', path: 'elements/new1', data: { type: 'text', x: 0, y: 900, text: '新加的', size: 'medium', color: 'ink' } }], { actor: 'person' });
  await editFile(env, (board) => { board.title = '外部改的标题'; });
  const after = await restart(t, env);
  await after.buffer.flush(after.id);
  const file = JSON.parse(await readFile(env.file, 'utf8'));
  assert.deepEqual([file.title, file.items.some((one) => one.id === 'new1')], ['外部改的标题', true]);
});

test('文本：外部改动和没写回的打字合并过之后重启，合并结果在文件里（记录里的合并结果不是磁盘上的样子）', async (t) => {
  t.after(registerFormat(markdownFormat));
  const env = await setup();
  const file = join(env.workspace, 'notes.md');
  const middle = '中间一行'.repeat(600); // 超过 4 KiB：记录里存成 blob 引用
  await writeFile(file, `第一行\n${middle}\n最后一行\n`);
  const options = { writeDelayMs: 60_000, watchDelayMs: 60_000 };
  const first = createBuffer({ host: env.mock.host, state: env.state, ...options });
  t.after(() => first.close().catch(() => {}));
  const { id } = await first.open({ session: 's1', path: 'notes.md' });
  await first.write(id, [{ op: 'set', path: TEXT_PATH, data: { text: `第一行，打了字\n${middle}\n最后一行\n` } }], { actor: 'person' });
  await writeFile(file, `第一行\n${middle}\n最后一行，外部改的\n`);
  await first.snapshot(id, { checkDisk: true });
  const disk = (await readFile(join(fileDir(env.state, id), 'ops.jsonl'), 'utf8')).split('\n').find((line) => line.startsWith('{"at"') && line.includes('"type":"disk"'));
  assert.ok(disk.includes('$blob') && disk.length < 1000, '文件里的样子进 blob，不整份内联在行里');

  const second = createBuffer({ host: env.mock.host, state: env.state, ...options });
  t.after(() => second.close().catch(() => {}));
  await second.open({ session: 's1', path: 'notes.md' });
  await second.flush(id);
  assert.equal(await readFile(file, 'utf8'), `第一行，打了字\n${middle}\n最后一行，外部改的\n`);
});

// ---------- 依据 ----------

test('依据之后的版本缺了一版：按不成立算', async () => {
  const history = async () => ({ versions: [7, 8, 10].map((v) => ({ v, actor: 'agent', session: 's1', entries: [{ b: `b${v}` }] })) });
  await assert.rejects(unchangedSince(7, 's1')({ version: 10, history }), { code: 'stale' });
  await unchangedSince(8, 's1')({ version: 8, history });
});

/** 清空版本记录、离线改文件、重启：版本号从头数。 */
async function relog(t, env) {
  await env.buffer.close();
  await writeFile(logOf(env), '');
  const board = JSON.parse(await readFile(env.file, 'utf8'));
  board.items.find((one) => one.id === 'e3').text = '离线改的';
  await writeFile(env.file, JSON.stringify(board));
  return restart(t, env);
}

test('版本记录换过、版本号又对上了：提交带着原来那本的 log 就是 stale；旧视图不带 log 照现在的规矩', async (t) => {
  const env = await baselineEnv(t);
  const before = await snapshot(env);
  assert.equal(typeof before.log, 'string');
  const after = await relog(t, env);
  const now = await snapshot(after);
  assert.deepEqual([now.version, now.log === before.log], [before.version, false]);
  const stale = await commit(after, { basis: basis(before.version, { log: before.log }), operation: 'old', writes: [update('e3', { text: '旧预览' })] });
  assert.deepEqual([stale.status, stale.body.error.code], [409, 'stale']);
  assert.equal((await commit(after, { basis: basis(now.version, { log: now.log }), operation: 'new', writes: [update('e3', { x: 1 })] })).status, 200);
  assert.equal((await commit(after, { basis: basis(now.version + 1), operation: 'no-log', writes: [update('e3', { x: 2 })] })).status, 200);
});

test('版本记录换过、版本号又对上了：助手按旧依据写是 stale，重新读过才写得进', async (t) => {
  const env = await baselineEnv(t);
  await env.call('read', { file: FILE });
  const after = await relog(t, env);
  // 只新建一个元素：没有 ifMatch 挡着，拦它的只能是整份依据。
  const write = () => after.call('write', { file: FILE, writes: [{ op: 'set', path: 'elements/note1', data: { type: 'text', x: 0, y: 900, text: '新的', size: 'medium', color: 'ink' } }] });
  const refused = await write();
  assert.equal(refused.stale, true);
  assert.match(refused.message, /版本记录换过/);
  await after.call('read', { file: FILE });
  assert.equal((await write()).written, true);
});

test('测试用的文本格式（整份一个文档、不会合）：改名成功、标记没记上、外部又改过：找不出证据，和原来一样以文件为准、记冲突', async (t) => {
  t.after(registerFormat(textFormat));
  const env = await setup();
  const file = join(env.workspace, 'notes.fake.txt');
  await writeFile(file, '第一版\n');
  const options = { writeDelayMs: 60_000, watchDelayMs: 60_000 };
  const first = createBuffer({ host: env.mock.host, state: env.state, ...options });
  t.after(() => first.close().catch(() => {}));
  const { id } = await first.open({ session: 's1', path: 'notes.fake.txt' });
  await first.write(id, [{ op: 'set', path: PLAIN_PATH, data: { text: '改过的第一版\n' } }], { actor: 'person' });
  await first.flush(id);
  const log = join(fileDir(env.state, id), 'ops.jsonl');
  const rows = (await readFile(log, 'utf8')).trimEnd().split('\n');
  await writeFile(log, `${rows.slice(0, -1).join('\n')}\n`);
  await writeFile(file, '改过的第一版\n外部加的\n');

  const second = createBuffer({ host: env.mock.host, state: env.state, ...options });
  t.after(() => second.close().catch(() => {}));
  await second.open({ session: 's1', path: 'notes.fake.txt' });
  await second.flush(id);
  assert.equal(await readFile(file, 'utf8'), '改过的第一版\n外部加的\n');
  assert.deepEqual((await readLines(log)).filter((line) => line.type === 'conflict').map((line) => [line.mine.text, line.theirs.text]), [['改过的第一版\n', '改过的第一版\n外部加的\n']]);
});

test('测试用的文本格式：版本记录换过之后，提交和助手写入一样认得出', async (t) => {
  t.after(registerFormat(textFormat));
  const env = await setup();
  const file = join(env.workspace, 'notes.fake.txt');
  await writeFile(file, '第一版\n');
  const open = async () => {
    const buffer = createBuffer({ host: env.mock.host, state: env.state, writeDelayMs: 60_000, watchDelayMs: 60_000 });
    t.after(() => buffer.close().catch(() => {}));
    const comments = createComments({ host: env.mock.host, state: env.state, buffer });
    const handler = filesHandler(buffer, comments, env.state);
    const { id } = await buffer.open({ session: 's1', path: 'notes.fake.txt' });
    return { buffer, comments, id, commit: (body) => request(handler, 'POST', `/files/${id}/commit`, body) };
  };
  const first = await open();
  const { log, version } = await first.buffer.snapshot(first.id);
  await runtimeFor(first.buffer, env.state).read(first.id, 's1', version);
  await first.buffer.close();
  await writeFile(join(fileDir(env.state, first.id), 'ops.jsonl'), '');
  await writeFile(file, '离线改过\n');

  const second = await open();
  assert.equal((await second.buffer.snapshot(second.id)).version, version);
  const writes = [{ op: 'set', path: PLAIN_PATH, data: { text: '按旧内容写的\n' } }];
  assert.equal((await second.commit({ basis: basis(version, { log }), operation: 'old-log', writes })).status, 409);
  await assert.rejects(second.comments.agentWrite(second.id, writes, { session: 's1' }), { code: 'stale' });
  assert.equal((await second.buffer.snapshot(second.id)).documents[0].data.text, '离线改过\n');
});

test('版本记录的尾巴丢了、又长出同样的版本号：助手的旧依据不成立', async (t) => {
  const env = await baselineEnv(t);
  const kept = await readFile(logOf(env), 'utf8').catch(() => '');
  await env.buffer.write(env.id, [update('e3', { x: 1 })], { actor: 'person' });
  await env.call('read', { file: FILE }); // 依据：版本 2
  await env.buffer.close();
  await writeFile(logOf(env), kept);
  const after = await restart(t, env); // 文件是版本 2 的样子之外：载入版本又编成 2
  assert.equal((await snapshot(after)).version, 2);
  assert.equal((await after.call('write', { file: FILE, writes: [{ op: 'set', path: 'elements/note1', data: { type: 'text', x: 0, y: 900, text: '新的', size: 'medium', color: 'ink' } }] })).stale, true);
});

// ---------- 版本记录里的坏行 ----------

test('版本记录里缺字段、类型不对的行按坏行处理：文件照样打开，列表照样读', async (t) => {
  const env = await baselineEnv(t);
  await commit(env, { basis: basis(1), operation: 'first', writes: [update('e3', { x: 420 })] });
  await env.buffer.flush(env.id);
  await env.buffer.close();
  const good = (await readFile(logOf(env), 'utf8')).trimEnd().split('\n').map(JSON.parse);
  const template = good.find((row) => row.operation === 'first');
  const damaged = [
    ['path'], ['path', 3], ['actor'], ['actor', 'robot'], ['after', 'text'], ['before', 7], ['at'], ['session', {}], ['v', '2'], ['b'], ['i', -1], ['n'],
  ].map(([field, value], n) => ({ ...template, operation: `bad-${n}`, v: 100 + n, b: `bad${n}`, i: 0, n: 1, [field]: value }));
  damaged.push({ type: 'disk', changes: { 'elements/e3': 5 } }, { type: 'disk' }, { type: 'operation', operation: 'x' }, null, 5, ['a']);
  await appendFile(logOf(env), damaged.map((row) => `${JSON.stringify(row)}\n`).join(''));
  // 提交那一行缺 path：那一版整批不算。
  const rows = (await readFile(logOf(env), 'utf8')).trimEnd().split('\n').map((line) => {
    const row = JSON.parse(line);
    if (row?.operation === 'first') delete row.path;
    return JSON.stringify(row);
  });
  await writeFile(logOf(env), `${rows.join('\n')}\n`);

  const after = await restart(t, env, { open: false });
  assert.equal((await after.svc('POST', '/open', { session: 's1', path: FILE })).status, 200);
  assert.equal((await snapshot(after)).problem, null);
  const listed = await after.svc('POST', `/files/${env.id}/history`, {});
  assert.equal(listed.status, 200);
  assert.ok(listed.body.current < 100);
  assert.equal((await item(env.file, 'e3')).x, 420);
});

test('版本记录里待补写的内容这个格式收不了：放弃恢复、记一行，不写进文件', async (t) => {
  const env = await baselineEnv(t);
  const written = await readFile(env.file, 'utf8');
  await env.buffer.write(env.id, [update('e3', { x: 420 })], { actor: 'person' });
  const rows = (await readFile(logOf(env), 'utf8')).trimEnd().split('\n').map(JSON.parse);
  rows.find((row) => row.path === 'elements/e3' && row.actor === 'person').after = { nothing: true };
  await writeFile(logOf(env), rows.map((row) => `${JSON.stringify(row)}\n`).join(''));
  const after = await restart(t, env);
  await after.buffer.flush(after.id);
  assert.equal(await readFile(env.file, 'utf8'), written);
  assert.ok((await readLines(logOf(env))).some((line) => line.type === 'recovery_skipped'));
});

// ---------- 采纳的取值读不了 ----------

test('一条采纳的取值读不了：这一条给 null 并标明，版本列表、回执和别的采纳告知照常', async (t) => {
  const env = await baselineEnv(t);
  const { proposal } = await env.call('propose', { file: FILE, at: 'e3', ...panel });
  const lost = { basis: basis(1), operation: 'lost', proposal, inputs: { text: '丢'.repeat(2000) }, writes: [update('e3', { x: 420 })] };
  assert.equal((await commit(env, lost)).status, 200);
  assert.equal((await commit(env, { basis: basis(2), operation: 'good', proposal, inputs: { gap: true }, writes: [] })).status, 200);
  const dir = join(fileDir(env.state, env.id), 'blobs');
  for (const name of await readdir(dir)) await rm(join(dir, name));
  await env.buffer.close();

  const after = await restart(t, env);
  const listed = await after.svc('POST', `/files/${env.id}/history`, {});
  assert.equal(listed.status, 200);
  const adopted = listed.body.versions.find((one) => one.operation === 'lost');
  assert.deepEqual([adopted.inputs, adopted.inputsUnreadable], [null, true]);
  const agent = await after.call('versions', { file: FILE });
  assert.equal(agent.versions.find((one) => one.operation === 'lost').inputsUnreadable, true);
  assert.equal((await after.call('versions', { file: FILE, version: 2 })).inputs, null);
  const receipt = await after.svc('GET', `/files/${env.id}/operations/lost`);
  assert.deepEqual([receipt.status, receipt.body.inputs, receipt.body.inputsUnreadable], [200, null, true]);
  assert.equal((await commit(after, lost)).status, 200);
  const read = await after.call('read', { file: FILE });
  assert.equal(read.adoptNotice.total, 2);
  assert.deepEqual(read.adoptNotice.adopted.map((one) => [one.operation, one.inputsUnreadable ?? false, one.inputs]), [['lost', true, null], ['good', false, { gap: true }]]);
  assert.match(read.adoptNotice.message, /取值读不出来/);
});

test('采纳告知没取到内容就不记为说过', async (t) => {
  const env = await baselineEnv(t);
  const { proposal } = await env.call('propose', { file: FILE, at: 'e3', ...panel });
  await commit(env, { basis: basis(1), operation: 'one', proposal, inputs: { gap: true }, writes: [] });
  const runtime = runtimeFor(env.buffer, env.state);
  const original = env.buffer.adoptions;
  env.buffer.adoptions = async (...args) => (await original(...args)).map((record) => ({ ...record, get inputs() { throw new Error('读取失败'); } }));
  await assert.rejects(runtime.adoptions(env.id, 's1'));
  env.buffer.adoptions = original;
  assert.deepEqual((await runtime.adoptions(env.id, 's1')).map((one) => one.operation), ['one']);
});

// ---------- 文件不在时的重交 ----------

test('文件被移走、模块重启后：同号重交仍回原来的回执，内容不同的同号仍是 operation_reused', async (t) => {
  const env = await baselineEnv(t);
  const body = { basis: basis(1), operation: 'moved', writes: [update('e3', { x: 420 })] };
  const saved = await commit(env, body);
  await env.buffer.close();
  await rename(env.file, `${env.file}.moved`);
  const after = await restart(t, env, { open: false });
  const replay = await commit(after, body);
  assert.deepEqual([replay.status, replay.body], [200, saved.body]);
  const reused = await commit(after, { ...body, writes: [update('e3', { x: 1 })] });
  assert.deepEqual([reused.status, reused.body.error.code], [409, 'operation_reused']);
  const fresh = await commit(after, { ...body, operation: 'fresh' });
  assert.deepEqual([fresh.status, fresh.body.error.code], [404, 'not_found']);
});

// ---------- 改了又改回 ----------

test('一批里改了又改回：不算新版本，别人的依据不受影响', async (t) => {
  const env = await baselineEnv(t);
  const { x } = (await snapshot(env)).documents.find((one) => one.path === 'elements/e3').data;
  const reply = await commit(env, { basis: basis(1), operation: 'noop', writes: [update('e3', { x: x + 1 }), update('e3', { x })] });
  assert.deepEqual([reply.status, reply.body.version, reply.body.changed], [200, 1, []]);
  assert.equal(groupVersions(await readHistory(env.state, env.id)).length, 1);
  await env.buffer.write(env.id, [update('e3', { x: x + 1 }), update('e3', { x }), update('e4', { x: 1 })], { actor: 'person' });
  assert.equal((await snapshot(env)).version, 2);
});

test('版本记录里任何一个字段丢了、换了类型：打开、快照、版本列表、回执不抛错，采纳告知不整个丢掉', async (t) => {
  const warnings = [];
  t.mock.method(console, 'warn', (message) => warnings.push(String(message)));
  const env = await baselineEnv(t);
  const { proposal } = await env.call('propose', { file: FILE, at: 'e3', ...panel });
  await commit(env, { basis: basis(1), operation: 'adopt', proposal, inputs: { gap: true }, writes: [update('e3', { x: 420 })] });
  await commit(env, { basis: basis(2), operation: 'empty', writes: [] }); // 没产生版本：单记一行
  const resent = { session: 's1', writeId: 'from-view', writes: [update('e3', { y: 5 })] };
  await env.svc('POST', `/files/${env.id}/write`, resent);
  await env.svc('POST', `/files/${env.id}/write`, { ...resent, writeId: 'same-again' }); // 内容没变：只在行上记编号
  await env.buffer.close();
  const log = logOf(env);
  const original = (await readFile(log, 'utf8')).trimEnd().split('\n');
  const targets = [original.findIndex((line) => line.includes('"operation":"adopt"')), original.findIndex((line) => line.includes('"type":"operation"')), original.findIndex((line) => line.includes('"writeId":"from-view"')), original.findIndex((line) => line.includes('"writeId":"same-again"'))];
  assert.ok(targets.every((index) => index >= 0));
  const extra = ['proposal', 'proposalSession', 'inputs', 'hashes', 'request', 'item', 'inferred', 'restoredFrom', 'note', 'normalized', 'blobs', 'load', 'type', 'changes', 'writeId', 'unversioned', 'named'];
  const values = [undefined, 7, 'x', [], {}, null, [null], { id: 7 }];
  const failures = [];
  for (const index of targets) {
    for (const field of new Set([...Object.keys(JSON.parse(original[index])), ...extra])) {
      for (const value of values) {
        const lines = [...original];
        lines[index] = JSON.stringify({ ...JSON.parse(lines[index]), [field]: value });
        await writeFile(log, `${lines.join('\n')}\n`);
        const again = await startEnv({ lib, workspace: env.workspace, state: env.state, open: false });
        try {
          const opened = await again.svc('POST', '/open', { session: 's1', path: FILE });
          const replies = [opened, await again.svc('GET', `/files/${env.id}/snapshot`), await again.svc('POST', `/files/${env.id}/history`, { session: 's1', scope: 'all' })];
          for (const operation of ['adopt', 'empty']) replies.push(await again.svc('GET', `/files/${env.id}/operations/${operation}`));
          replies.push(await again.svc('POST', `/files/${env.id}/write`, resent));
          const bad = replies.filter((reply) => reply.status !== 200 && reply.status !== 404);
          if (bad.length > 0) failures.push(`${index} ${field}=${JSON.stringify(value)}: ${bad.map((reply) => `${reply.status} ${reply.body.error?.message}`)}`);
          warnings.length = 0;
          await again.call('read', { file: FILE });
          const lost = warnings.find((message) => message.includes('不附告知'));
          if (lost) failures.push(`${index} ${field}=${JSON.stringify(value)}: ${lost}`);
        } catch (error) {
          failures.push(`${index} ${field}=${JSON.stringify(value)}: ${error.message}`);
        }
        await again.buffer.close();
      }
    }
  }
  assert.deepEqual(failures, []);
});

// ---------- 写入编号和「打算写」 ----------

const writeAs = (env, writeId, writes) => env.buffer.write(env.id, writes, { actor: 'person', writeId });
/** 重启后同一编号重发（带一个对不上的 ifMatch，不认得的话会以 conflict 拒绝）：认得回 true。 */
const recognized = (env, writeId, writes) => writeAs(env, writeId, writes.map((write) => ({ ...write, ifMatch: '0'.repeat(64) })))
  .then((receipt) => receipt.recorded === true, (error) => (error.code === 'conflict' ? false : Promise.reject(error)));

test('认定「打算写」那一版写成了、又记了冲突：那一版的写入编号照认', async (t) => {
  const env = await crashable(t);
  const writes = [update('e3', { text: '甲' }), update('e4', { text: '乙' })];
  await writeAs(env, 'landed', writes);
  await writeUnmarked(env);
  const board = JSON.parse(await readFile(env.file, 'utf8'));
  board.items.find((one) => one.id === 'e3').text = '外部后来改的';
  await writeFile(env.file, JSON.stringify(board));
  const after = await restart(t, env);
  await after.buffer.flush(after.id);
  assert.deepEqual((await conflictsIn(env)).map(([id]) => id), ['e3'], '靠值认的底：改过的那处记冲突');
  assert.equal(await recognized(after, 'landed', writes), true);
  await after.buffer.close();
  const again = await restart(t, env);
  assert.equal(await recognized(again, 'landed', writes), true, '读记录也一样认');
});

// 「打算写」没撤掉（改名没做、撤掉它的那行也没记上）、之后又记了一批，外部恰好做了打算写的改动：认定写成了的只是那一版。
test('补记的标记只结清它那一版：之后记的那批被外部盖掉，编号不认', async (t) => {
  const env = await crashable(t);
  await post(env, 'v2', [update('e3', { text: '甲' }), update('e4', { text: '乙' })]);
  const restore = [failRename(env.file), failAppend(logOf(env), 'disk')];
  await env.buffer.flush(env.id);
  restore.reverse().forEach((undo) => undo());
  const later = [update('e5', { text: '丙' })];
  await writeAs(env, 'later', later);
  const board = JSON.parse(await readFile(env.file, 'utf8'));
  board.items.find((one) => one.id === 'e3').text = '甲';
  board.items.find((one) => one.id === 'e5').text = '外部的';
  await writeFile(env.file, JSON.stringify(board));
  const after = await restart(t, env);
  await after.buffer.flush(after.id);
  assert.equal((await item(env.file, 'e5')).text, '外部的');
  assert.equal(await recognized(after, 'later', later), false, '没写进文件');
  await after.buffer.close();
  assert.equal(await recognized(await restart(t, env), 'later', later), false);
});

test('放弃恢复时文件正是打算写出的字节：那一批确实写进去了，编号照认', async (t) => {
  const env = await crashable(t);
  const writes = [update('e3', { text: '长'.repeat(3000) })];
  await writeAs(env, 'landed', writes);
  await writeUnmarked(env);
  const blobs = join(fileDir(env.state, env.id), 'blobs');
  for (const name of await readdir(blobs)) await rm(join(blobs, name));
  const after = await restart(t, env);
  assert.ok((await readLines(logOf(env))).some((line) => line.type === 'recovery_skipped'));
  assert.equal(await recognized(after, 'landed', writes), true);
});

// ---------- 追加写了一半、文件的身份 ----------

/** 进程停在最后那次追加中间：日志只留前 `keep` 行，再加下一行的前一半。 */
async function tear(log, rows, keep) {
  const next = rows[keep] ?? '';
  await writeFile(log, `${rows.slice(0, keep).map((row) => `${row}\n`).join('')}${next.slice(0, next.length >> 1)}`);
}
const rowsOf = async (log) => (await readFile(log, 'utf8')).split('\n').slice(0, -1);
/** 外部换掉整个文件（新的 inode），内容照给的字节。 */
async function replaceFile(file, text) {
  await writeFile(`${file}.external`, text);
  await rename(`${file}.external`, file);
}

// 外部那一版和它的 disk 行要么都算、要么都不算：这次追加停在哪儿都一样。
// 要两边的改动落在同一个文档里才看得出来（合并出来的文档和文件里的不一样）：board/meta 的元素顺序和标题。
test('合并外部改动的那次追加只写进了一部分：回过成功的顺序改动还在，停在哪一行都一样', async (t) => {
  const env = await crashable(t);
  const meta = async (file) => JSON.parse(await readFile(file, 'utf8'));
  const { documents } = await snapshot(env);
  const order = [...documents.find((one) => one.path === 'board/meta').data.order];
  [order[0], order[1]] = [order[1], order[0]];
  await post(env, 'order', [{ op: 'update', path: 'board/meta', patch: { order } }]); // 没写回
  const before = (await rowsOf(logOf(env))).length;
  await editFile(env, (board) => { board.title = '外部改的标题'; });
  await env.buffer.snapshot(env.id, { checkDisk: true });
  const rows = await rowsOf(logOf(env));
  const file = await readFile(env.file, 'utf8');
  assert.ok(rows.length - before >= 2 && rows.at(-1).includes('"type":"disk"'));
  for (let keep = before; keep < rows.length; keep += 1) {
    await writeFile(env.file, file);
    await tear(logOf(env), rows, keep);
    const after = await restart(t, env);
    await after.buffer.flush(after.id);
    const written = await meta(env.file);
    assert.deepEqual([keep - before, written.items.slice(0, 2).map((one) => one.id), written.title], [keep - before, order.slice(0, 2), '外部改的标题']);
    await after.buffer.close();
  }
});

// 两边改了同一处：追加停在哪儿，没写进去的内容都要在冲突记录里（重启后重新合出来的那一条）。
test('合并外部改动的那次追加只写进了一部分、两边改了同一处：回过成功的改动在冲突记录里', async (t) => {
  const env = await crashable(t);
  await post(env, 'typed', [update('e3', { text: '回过成功的' })]); // 没写回
  const before = (await rowsOf(logOf(env))).length;
  await editFile(env, (board) => { board.items.find((one) => one.id === 'e3').text = '外部改的'; });
  await env.buffer.snapshot(env.id, { checkDisk: true });
  // 合并完就和文件一致了，后面还跟着单独一次追加的写回标记：进程停在它之前。
  const rows = (await rowsOf(logOf(env))).filter((row, i) => i < before || !row.includes('"type":"written"'));
  const file = await readFile(env.file, 'utf8');
  assert.ok(rows.length - before >= 2 && rows.at(-1).includes('"type":"disk"'));
  for (let keep = before; keep < rows.length; keep += 1) {
    await writeFile(env.file, file);
    await tear(logOf(env), rows, keep);
    const torn = (await readLines(logOf(env))).length;
    const after = await restart(t, env);
    await after.buffer.flush(after.id);
    const added = (await readLines(logOf(env))).slice(torn);
    assert.deepEqual([keep - before, (await item(env.file, 'e3')).text, added.filter((line) => line.type === 'conflict').map((line) => line.mine?.text)], [keep - before, '外部改的', ['回过成功的']]);
    await after.buffer.close();
  }
});

test('Markdown：合并外部改动的那次追加停在 disk 行中间，没写回的打字还在', async (t) => {
  t.after(registerFormat(markdownFormat));
  const env = await setup();
  const file = join(env.workspace, 'notes.md');
  await writeFile(file, '第一段\n\n中间\n\n最后一段\n');
  const options = { writeDelayMs: 60_000, watchDelayMs: 1e9 };
  const open = async () => {
    const buffer = createBuffer({ host: env.mock.host, state: env.state, ...options });
    t.after(() => buffer.close().catch(() => {}));
    return { buffer, ...(await buffer.open({ session: 's1', path: 'notes.md' })) };
  };
  const first = await open();
  await first.buffer.write(first.id, [{ op: 'set', path: TEXT_PATH, data: { text: '第一段，打了字\n\n中间\n\n最后一段\n' } }], { actor: 'person' });
  await writeFile(file, '第一段\n\n中间\n\n最后一段，外部改的\n');
  await first.buffer.snapshot(first.id, { checkDisk: true });
  const log = join(fileDir(env.state, first.id), 'ops.jsonl');
  const rows = await rowsOf(log);
  assert.ok(rows.at(-1).includes('"type":"disk"'));
  await tear(log, rows, rows.length - 1);
  const second = await open();
  await second.buffer.flush(second.id);
  assert.equal(await readFile(file, 'utf8'), '第一段，打了字\n\n中间\n\n最后一段，外部改的\n');
});

for (const [name, restore] of [['原地覆盖', writeFile], ['整个换掉文件', replaceFile]]) {
  test(`改名成功、标记没记上，之后外部换回写之前的字节（${name}）：认出是换回去的，以文件为准并记冲突`, async (t) => {
    const env = await crashable(t);
    const bytes = await readFile(env.file, 'utf8');
    const original = (await item(env.file, 'e3')).text;
    await post(env, 'typed', [update('e3', { text: '写进去过的' })]);
    await writeUnmarked(env);
    await restore(env.file, bytes);
    const after = await restart(t, env);
    await after.buffer.flush(after.id);
    assert.equal(await readFile(env.file, 'utf8'), bytes);
    assert.deepEqual(await conflictsIn(env), [['e3', '写进去过的', original]]);
  });

  test(`改名成功、标记没记上，之后外部又改了写进去的那处（${name}）：以文件为准并记冲突`, async (t) => {
    const env = await crashable(t);
    await post(env, 'typed', [update('e3', { text: '写进去过的' })]);
    await writeUnmarked(env);
    const board = JSON.parse(await readFile(env.file, 'utf8'));
    board.items.find((one) => one.id === 'e3').text = '外部改的';
    await restore(env.file, JSON.stringify(board));
    const after = await restart(t, env);
    await after.buffer.flush(after.id);
    assert.equal((await item(env.file, 'e3')).text, '外部改的');
    assert.deepEqual(await conflictsIn(env), [['e3', '写进去过的', '外部改的']]);
  });
}

// 整份一个文档的格式没有「带编号的元素」可当证据：原地改过的话，靠身份认出写成了，外部改回旧值的那一行才不会被盖掉。
test('Markdown：改名成功、标记没记上，之后外部原地把一行改回旧值、又改了另一行：两行都以文件为准，记冲突', async (t) => {
  t.after(registerFormat(markdownFormat));
  const env = await setup();
  const file = join(env.workspace, 'notes.md');
  const text = (one, two, three) => `${one}\n\n中间\n\n${two}\n\n中间\n\n${three}\n`;
  await writeFile(file, text('一', '二', '三'));
  const options = { writeDelayMs: 60_000, watchDelayMs: 1e9 };
  const open = async () => {
    const buffer = createBuffer({ host: env.mock.host, state: env.state, ...options });
    t.after(() => buffer.close().catch(() => {}));
    return { buffer, ...(await buffer.open({ session: 's1', path: 'notes.md' })) };
  };
  const first = await open();
  await first.buffer.write(first.id, [{ op: 'set', path: TEXT_PATH, data: { text: text('一改', '二改', '三') } }], { actor: 'person' });
  const log = join(fileDir(env.state, first.id), 'ops.jsonl');
  const restore = failAppend(log, 'written');
  await first.buffer.flush(first.id);
  restore();
  await writeFile(file, text('一', '二改', '三，外部改的'));
  const second = await open();
  await second.buffer.flush(second.id);
  assert.equal(await readFile(file, 'utf8'), text('一', '二改', '三，外部改的'));
  const conflicts = (await readLines(log)).filter((line) => line.type === 'conflict').map((line) => [line.mine.text, line.theirs.text]);
  assert.deepEqual(conflicts, [[text('一改', '二改', '三'), text('一', '二改', '三，外部改的')]]);
});

// 外部改的恰好和没写回的一样：合并出来没有要记的版本，也还是要记下文件变过（写回标记是另一次追加，可能没记上）。
test('外部做了和没写回内容一样的改动、写回标记没记上，之后又改回去：改回去的不被盖掉', async (t) => {
  const env = await crashable(t);
  const bytes = await readFile(env.file, 'utf8');
  await env.buffer.write(env.id, [update('e3', { text: '两边一样' })], { actor: 'person' }); // 没写回
  const same = JSON.parse(bytes);
  same.items.find((one) => one.id === 'e3').text = '两边一样';
  await writeFile(env.file, JSON.stringify(same));
  const restore = failAppend(logOf(env), 'written');
  await env.buffer.snapshot(env.id, { checkDisk: true });
  restore();
  await writeFile(env.file, bytes);
  const after = await restart(t, env);
  await after.buffer.flush(after.id);
  assert.equal(await readFile(env.file, 'utf8'), bytes);
});

test('Markdown：外部做了和没写回内容一样的改动、写回标记没记上，之后又改回去：改回去的不被盖掉', async (t) => {
  t.after(registerFormat(markdownFormat));
  const env = await setup();
  const file = join(env.workspace, 'notes.md');
  await writeFile(file, '原来的\n');
  const options = { writeDelayMs: 60_000, watchDelayMs: 1e9 };
  const open = async () => {
    const buffer = createBuffer({ host: env.mock.host, state: env.state, ...options });
    t.after(() => buffer.close().catch(() => {}));
    return { buffer, ...(await buffer.open({ session: 's1', path: 'notes.md' })) };
  };
  const first = await open();
  await first.buffer.write(first.id, [{ op: 'set', path: TEXT_PATH, data: { text: '两边一样\n' } }], { actor: 'person' });
  await writeFile(file, '两边一样\n');
  const restore = failAppend(join(fileDir(env.state, first.id), 'ops.jsonl'), 'written');
  await first.buffer.snapshot(first.id, { checkDisk: true });
  restore();
  await writeFile(file, '原来的\n');
  const second = await open();
  await second.buffer.flush(second.id);
  assert.equal(await readFile(file, 'utf8'), '原来的\n');
});

// 文件正好换回最后一个标记的字节：那时还并进来过别的外部改动，字节对得上标记也不算「没改名」，身份说了算。
test('并进过外部改动之后写回、标记没记上，外部原地换回更早那次标记的字节：认出写成过了，记冲突', async (t) => {
  const env = await crashable(t);
  const bytes = await readFile(env.file, 'utf8');
  const original = (await item(env.file, 'e3')).text;
  await env.buffer.write(env.id, [update('e3', { text: '写进去过的' })], { actor: 'person' });
  const board = JSON.parse(bytes);
  board.items.find((one) => one.id === 'e4').text = '外部改的';
  await writeFile(env.file, JSON.stringify(board));
  await env.buffer.snapshot(env.id, { checkDisk: true }); // 还有没写回的，不记标记
  await writeUnmarked(env);
  await writeFile(env.file, bytes);
  const after = await restart(t, env);
  await after.buffer.flush(after.id);
  assert.equal((await item(env.file, 'e3')).text, original);
  assert.ok((await conflictsIn(env)).some(([id, mine, theirs]) => id === 'e3' && mine === '写进去过的' && theirs === original));
});

test('Markdown：并进过外部改动之后写回、标记没记上，外部原地换回更早那次标记的字节：改回去的不被盖掉', async (t) => {
  t.after(registerFormat(markdownFormat));
  const env = await setup();
  const file = join(env.workspace, 'notes.md');
  const bytes = '第一段\n\n中间\n\n最后一段\n';
  await writeFile(file, bytes);
  const options = { writeDelayMs: 60_000, watchDelayMs: 1e9 };
  const open = async () => {
    const buffer = createBuffer({ host: env.mock.host, state: env.state, ...options });
    t.after(() => buffer.close().catch(() => {}));
    return { buffer, ...(await buffer.open({ session: 's1', path: 'notes.md' })) };
  };
  const first = await open();
  await first.buffer.write(first.id, [{ op: 'set', path: TEXT_PATH, data: { text: '第一段，打了字\n\n中间\n\n最后一段\n' } }], { actor: 'person' });
  await writeFile(file, '第一段\n\n中间\n\n最后一段，外部改的\n');
  await first.buffer.snapshot(first.id, { checkDisk: true });
  const log = join(fileDir(env.state, first.id), 'ops.jsonl');
  const restore = failAppend(log, 'written');
  await first.buffer.flush(first.id);
  restore();
  await writeFile(file, bytes);
  const second = await open();
  await second.buffer.flush(second.id);
  assert.equal(await readFile(file, 'utf8'), bytes);
  assert.ok((await readLines(log)).some((line) => line.type === 'conflict'));
});

test('停在改名之前、外部用同样的字节换掉了文件：按外部改动处理，没写进去的记冲突', async (t) => {
  const env = await crashable(t);
  const bytes = await readFile(env.file, 'utf8');
  const original = (await item(env.file, 'e3')).text;
  await post(env, 'typed', [update('e3', { text: '没写进去的' })]);
  await dieBeforeRename(env);
  await replaceFile(env.file, bytes);
  const after = await restart(t, env);
  await after.buffer.flush(after.id);
  assert.equal(await readFile(env.file, 'utf8'), bytes);
  assert.deepEqual(await conflictsIn(env), [['e3', '没写进去的', original]]);
});

test('停在改名之前、文件原封没动：照旧补写，不记冲突；旧记录没有身份字段也照旧', async (t) => {
  for (const old of [false, true]) {
    const env = await crashable(t);
    await post(env, 'typed', [update('e3', { text: '补写的' })]);
    await dieBeforeRename(env);
    if (old) {
      const rows = (await rowsOf(logOf(env))).map((row) => { const { temp, was, ...line } = JSON.parse(row); return JSON.stringify(line); });
      await writeFile(logOf(env), rows.map((row) => `${row}\n`).join(''));
      await replaceFile(env.file, await readFile(env.file, 'utf8')); // 没有身份可比，只看字节
    }
    const after = await restart(t, env);
    await after.buffer.flush(after.id);
    assert.equal((await item(env.file, 'e3')).text, '补写的');
    assert.deepEqual(await conflictsIn(env), []);
  }
});

// ---------- 追加写了一半、身份认出来的改名，碰上写入编号 ----------

/** 一份 notes.md：open() 起一套新的缓冲层打开它（旧的不关，像进程没有关停的机会）。 */
async function markdownNotes(t, content) {
  t.after(registerFormat(markdownFormat));
  const env = await setup();
  const file = join(env.workspace, 'notes.md');
  await writeFile(file, content);
  const open = async () => {
    const buffer = createBuffer({ host: env.mock.host, state: env.state, writeDelayMs: 60_000, watchDelayMs: 1e9 });
    t.after(() => buffer.close().catch(() => {}));
    return { buffer, state: env.state, ...(await buffer.open({ session: 's1', path: 'notes.md' })) };
  };
  return { file, open };
}
const wholeText = (text) => [{ op: 'set', path: TEXT_PATH, data: { text } }];

// 文件身份说「改名之后有人换过文件」，可能是没改名、外部用同样的字节重写过：分不清。编号照认（重发不再执行）——
// 要是其实改过名、是外部换回去的，重发一遍就把换回去的内容悄悄盖掉了；没写进文件的内容在冲突记录里。
test('停在改名之前、文件被换成同样的字节：那一批按外部改动处理、记冲突，写入编号照认，重发不盖掉文件', async (t) => {
  const env = await crashable(t);
  const bytes = await readFile(env.file, 'utf8');
  const writes = [update('e3', { text: '打的字' })];
  await writeAs(env, 'presumed', writes);
  await dieBeforeRename(env);
  await replaceFile(env.file, bytes);
  const after = await restart(t, env);
  assert.equal((await readFile(env.file, 'utf8')), bytes);
  assert.deepEqual((await conflictsIn(env)).map(([id, mine]) => [id, mine]), [['e3', '打的字']]);
  assert.equal(await recognized(after, 'presumed', writes), true);
  await after.buffer.close();
  assert.equal(await recognized(await restart(t, env), 'presumed', writes), true, '读记录也一样认');
  assert.equal((await readFile(env.file, 'utf8')), bytes);
});

test('Markdown：停在改名之前、文件被换成同样的字节：记冲突，写入编号照认', async (t) => {
  const { file, open } = await markdownNotes(t, '原来的\n');
  const first = await open();
  const writes = wholeText('打的字\n');
  await writeAs(first, 'presumed', writes);
  const restore = [failRename(file), failAppend(logOf(first), 'disk')];
  await first.buffer.flush(first.id);
  restore.reverse().forEach((undo) => undo());
  await replaceFile(file, '原来的\n');
  const second = await open();
  assert.equal(await readFile(file, 'utf8'), '原来的\n');
  assert.deepEqual((await readLines(logOf(second))).filter((line) => line.type === 'conflict').map((line) => line.mine.text), ['打的字\n']);
  assert.equal(await recognized(second, 'presumed', writes), true);
});

// 只写进了一部分的追加整次不算，里面的冲突行也不能算「这个编号被顶掉了」：重启后照样补写进了文件。
for (const name of ['白板', 'Markdown']) {
  test(`${name}：合并的那次追加停在冲突行之后、外部又改回原样：打的字补写进文件，写入编号照认`, async (t) => {
    const board = name === '白板';
    let env; let file; let open; let writes; let edit; let typed;
    if (board) {
      env = await crashable(t);
      file = env.file;
      open = () => restart(t, env);
      writes = [update('e3', { text: '打的字' })];
      edit = () => editFile(env, (content) => { content.items.find((one) => one.id === 'e3').text = '外部改的'; });
      typed = async () => assert.equal((await item(file, 'e3')).text, '打的字');
    } else {
      ({ file, open } = await markdownNotes(t, '原来的\n'));
      env = await open();
      writes = wholeText('打的字\n');
      edit = () => writeFile(file, '外部改的\n');
      typed = async () => assert.equal(await readFile(file, 'utf8'), '打的字\n');
    }
    const bytes = await readFile(file, 'utf8');
    await writeAs(env, 'kept', writes);
    await edit();
    await env.buffer.snapshot(env.id, { checkDisk: true });
    const rows = await rowsOf(logOf(env));
    const at = rows.findLastIndex((row) => row.includes('"type":"conflict"'));
    assert.ok(at > 0 && at < rows.length - 1);
    await tear(logOf(env), rows, at + 1);
    await writeFile(file, bytes);
    const after = await open();
    await after.buffer.flush(after.id);
    await typed();
    assert.equal(await recognized(after, 'kept', writes), true);
  });
}

// ---------- 写入编号只看写的人点名的文档 ----------

// 加、删元素会顺带改 board/meta 里的顺序。别人在标题上记了冲突，顶掉的是改标题的那一批，不是顺带动过 board/meta 的。
const addNew = [{ op: 'set', path: 'elements/n1', data: { type: 'text', x: 0, y: 900, text: '新加的', size: 'medium', color: 'ink' } }];
const retitle = [{ op: 'update', path: 'board/meta', patch: { title: '人改的标题' } }];
const elsewhere = async (file) => {
  const content = JSON.parse(await readFile(file, 'utf8'));
  content.title = '别处改的标题';
  await writeFile(file, JSON.stringify(content));
};

for (const [when, merge] of [
  ['重启时合出来的', async (t, env) => { await elsewhere(env.file); return restart(t, env); }],
  // 重启时写回没做成：编号从版本记录里读出来、还在内存里欠着，之后在这个进程里才合出冲突。
  ['重启后在进程里合出来的', async (t, env) => {
    const undo = failRename(env.file);
    const after = await restart(t, env);
    undo();
    await elsewhere(env.file);
    await after.buffer.snapshot(after.id, { checkDisk: true });
    return after;
  }],
]) {
  test(`标题冲突（${when}）：加元素的编号照认，改标题的不认`, async (t) => {
    const env = await crashable(t);
    await writeAs(env, 'add', addNew);
    await writeAs(env, 'retitle', retitle);
    const after = await merge(t, env);
    await after.buffer.flush(after.id);
    assert.equal((await item(env.file, 'n1')).text, '新加的');
    assert.deepEqual((await conflictsIn(env)), ['meta']);
    assert.equal(await recognized(after, 'retitle', retitle), false, '标题没写进去');
    assert.equal(await recognized(after, 'add', addNew), true, '加的元素写进去了');
    await after.buffer.close();
    const again = await restart(t, env);
    assert.equal(await recognized(again, 'add', addNew), true, '读版本记录也一样认');
    assert.equal(await recognized(again, 'retitle', retitle), false);
  });
}

test('删掉又加回来、之后标题冲突：原样重发那次删除不再执行，加回来的还在', async (t) => {
  const env = await crashable(t);
  await writeAs(env, 'first', addNew);
  await env.buffer.flush(env.id);
  const remove = [{ op: 'delete', path: 'elements/n1' }];
  await writeAs(env, 'remove', remove);
  await writeAs(env, 'again', addNew);
  await writeAs(env, 'retitle', retitle);
  await elsewhere(env.file);
  const after = await restart(t, env);
  await after.buffer.flush(after.id);
  const written = await readFile(env.file, 'utf8');
  const receipt = await writeAs(after, 'remove', remove);
  assert.equal(receipt.recorded, true);
  await after.buffer.flush(after.id);
  assert.equal(await readFile(env.file, 'utf8'), written);
  assert.equal((await item(env.file, 'n1')).text, '新加的');
});

// 一批写了两个文档、其中一个记了冲突：整批按没写进去（重发时两条都再执行一次）。
test('一批写两个元素、其中一个被外部改动顶掉：这一批的编号不认', async (t) => {
  const env = await crashable(t);
  const writes = [update('e3', { text: '甲' }), update('e4', { text: '乙' })];
  await writeAs(env, 'both', writes);
  const content = JSON.parse(await readFile(env.file, 'utf8'));
  content.items.find((one) => one.id === 'e3').text = '外部的';
  await writeFile(env.file, JSON.stringify(content));
  const after = await restart(t, env);
  await after.buffer.flush(after.id);
  assert.deepEqual([(await item(env.file, 'e3')).text, (await item(env.file, 'e4')).text], ['外部的', '乙']);
  assert.equal(await recognized(after, 'both', writes), false);
});

// 停在改名之前，原文件只被动过时间戳或原样重写：还是那个文件（inode 没变、创建时间没变），内容就是写之前的，没改过名，
// 回过成功的写入照旧补写。换成同样字节的新文件才当外部换过。
const later = () => new Date(Date.now() + 60_000);
const disturbances = [
  ['只刷新时间戳', async (file) => { await utimes(file, later(), later()); }, true],
  ['就地原样重写', async (file, bytes) => { await writeFile(file, bytes); await utimes(file, later(), later()); }, true],
  ['换成同样字节的新文件', replaceFile, false],
];
for (const [name, disturb, kept] of disturbances) {
  test(`停在改名之前、之后${name}：${kept ? '照旧补写，不记冲突' : '按外部改动处理，记冲突'}`, async (t) => {
    const env = await crashable(t);
    const bytes = await readFile(env.file, 'utf8');
    const original = (await item(env.file, 'e3')).text;
    await post(env, 'typed', [update('e3', { text: '回过成功的' })]);
    await dieBeforeRename(env);
    await disturb(env.file, bytes);
    const after = await restart(t, env);
    await after.buffer.flush(after.id);
    assert.equal((await item(env.file, 'e3')).text, kept ? '回过成功的' : original);
    assert.deepEqual(await conflictsIn(env), kept ? [] : [['e3', '回过成功的', original]]);
  });

  test(`Markdown：停在改名之前、之后${name}：${kept ? '照旧补写，不记冲突' : '按外部改动处理，记冲突'}`, async (t) => {
    const { file, open, type, log, conflicts } = await twoLines(t);
    const bytes = await readFile(file, 'utf8');
    const first = await open();
    await type(first, '甲，打的字\n\n中间\n\n乙\n');
    const restore = [failRename(file), failAppend(log(first), 'disk')];
    await first.buffer.flush(first.id);
    restore.reverse().forEach((undo) => undo());
    await disturb(file, bytes);
    const second = await open();
    await second.buffer.flush(second.id);
    assert.equal(await readFile(file, 'utf8'), kept ? '甲，打的字\n\n中间\n\n乙\n' : bytes);
    assert.deepEqual(await conflicts(second), kept ? [] : [['甲，打的字\n\n中间\n\n乙\n', bytes]]);
  });
}

// inode 相同、两个时间都对不上：可能是原 inode 分给了外部的新文件，按换过算。
test('停在改名之前、inode 相同但创建时间和修改时间都对不上：按外部改动处理，记冲突', async (t) => {
  const env = await crashable(t);
  await post(env, 'typed', [update('e3', { text: '回过成功的' })]);
  await dieBeforeRename(env);
  const rows = (await rowsOf(logOf(env))).map((row) => {
    const line = JSON.parse(row);
    if (line.was) Object.assign(line.was, { birth: '1', mtime: '1' });
    return JSON.stringify(line);
  });
  await writeFile(logOf(env), rows.map((row) => `${row}\n`).join(''));
  const after = await restart(t, env);
  await after.buffer.flush(after.id);
  assert.equal((await conflictsIn(env)).length, 1);
});

// 早先的记录没有创建时间：照原来的做法，修改时间变了就当换过。
test('「打算写」没记创建时间的旧记录：时间戳变了按外部改动处理', async (t) => {
  const env = await crashable(t);
  await post(env, 'typed', [update('e3', { text: '回过成功的' })]);
  await dieBeforeRename(env);
  const rows = (await rowsOf(logOf(env))).map((row) => {
    const line = JSON.parse(row);
    if (line.was) delete line.was.birth;
    return JSON.stringify(line);
  });
  await writeFile(logOf(env), rows.map((row) => `${row}\n`).join(''));
  await utimes(env.file, later(), later());
  const after = await restart(t, env);
  await after.buffer.flush(after.id);
  assert.equal((await conflictsIn(env)).length, 1);
});

// ---------- 打算写的没写成、同一文档之后又改过 ----------

// 底取了打算写的那一版时，那次的改动在三方合并里算「内存没改」。同一个文档之后又改过（要走合并），被文件盖掉的部分
// 也得记冲突。
test('停在改名之前、又改了同一个文档、外部用原来的字节换掉文件：没写成的顺序改动记冲突，后改的标题写进去', async (t) => {
  const env = await crashable(t);
  const bytes = await readFile(env.file, 'utf8');
  const { documents } = await snapshot(env);
  const order = [...documents.find((one) => one.path === 'board/meta').data.order];
  [order[0], order[1]] = [order[1], order[0]];
  await post(env, 'order', [{ op: 'update', path: 'board/meta', patch: { order } }]);
  await dieBeforeRename(env);
  await post(env, 'title', [{ op: 'update', path: 'board/meta', patch: { title: '后改的标题' } }]);
  await replaceFile(env.file, bytes);
  const after = await restart(t, env);
  await after.buffer.flush(after.id);
  const written = JSON.parse(await readFile(env.file, 'utf8'));
  const original = JSON.parse(bytes);
  assert.deepEqual([written.items.slice(0, 2).map((one) => one.id), written.title], [original.items.slice(0, 2).map((one) => one.id), '后改的标题']);
  const conflicts = (await readLines(logOf(env))).filter((line) => line.type === 'conflict');
  assert.deepEqual(conflicts.map((line) => [line.path, line.mine.order.slice(0, 2), line.theirs.order.slice(0, 2)]), [['board/meta', order.slice(0, 2), [order[1], order[0]]]]);
});

/** 一份两行的 notes.md：open() 起一套新的缓冲层打开它（旧的不关，像进程没有关停的机会）。 */
async function twoLines(t) {
  t.after(registerFormat(markdownFormat));
  const env = await setup();
  const file = join(env.workspace, 'notes.md');
  await writeFile(file, '甲\n\n中间\n\n乙\n');
  const open = async () => {
    const buffer = createBuffer({ host: env.mock.host, state: env.state, writeDelayMs: 60_000, watchDelayMs: 1e9 });
    t.after(() => buffer.close().catch(() => {}));
    return { buffer, ...(await buffer.open({ session: 's1', path: 'notes.md' })) };
  };
  const type = (one, text) => one.buffer.write(one.id, [{ op: 'set', path: TEXT_PATH, data: { text } }], { actor: 'person' });
  const log = (one) => join(fileDir(env.state, one.id), 'ops.jsonl');
  const conflicts = async (one) => (await readLines(log(one))).filter((line) => line.type === 'conflict').map((line) => [line.mine.text, line.theirs.text]);
  return { file, open, type, log, conflicts };
}

test('Markdown：停在改名之前、又打了别的行、外部用原来的字节重写文件：没写成的那一行记冲突', async (t) => {
  const { file, open, type, log, conflicts } = await twoLines(t);
  const first = await open();
  await type(first, '甲，改过\n\n中间\n\n乙\n');
  const restore = [failRename(file), failAppend(log(first), 'disk')];
  await first.buffer.flush(first.id);
  restore.reverse().forEach((undo) => undo());
  await type(first, '甲，改过\n\n中间\n\n乙，后改的\n');
  await replaceFile(file, '甲\n\n中间\n\n乙\n');
  const second = await open();
  await second.buffer.flush(second.id);
  assert.equal(await readFile(file, 'utf8'), '甲\n\n中间\n\n乙，后改的\n');
  assert.deepEqual(await conflicts(second), [['甲，改过\n\n中间\n\n乙，后改的\n', '甲\n\n中间\n\n乙\n']]);
});

test('Markdown：写成了、标记没记上、又打了别的行，外部只改了第三处：都在，不记冲突', async (t) => {
  const { file, open, type, log, conflicts } = await twoLines(t);
  const first = await open();
  await type(first, '甲，改过\n\n中间\n\n乙\n');
  const restore = failAppend(log(first), 'written');
  await first.buffer.flush(first.id);
  restore();
  await type(first, '甲，改过\n\n中间\n\n乙，后改的\n');
  await writeFile(file, '甲，改过\n\n中间，外部改的\n\n乙\n');
  const second = await open();
  await second.buffer.flush(second.id);
  assert.equal(await readFile(file, 'utf8'), '甲，改过\n\n中间，外部改的\n\n乙，后改的\n');
  assert.deepEqual(await conflicts(second), []);
});
