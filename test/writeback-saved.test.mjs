// 写回途中的 saved：一次写回没有成功（改名完成）之前，快照不报 saved: true；失败后改动照旧没保存、照旧重试；途中进来的改动不丢。
// 注入点是假文本适配器的 serialize：写回过程中同步调用它，此时 dirty 已经挪到写回的局部变量里，正是之前快照误报 saved 的那一段。
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import fsPromises, { copyFile, readFile, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { boardFormat } from '../plugin/lib/formats/board.mjs';
import { registerFormat } from '../plugin/lib/formats/index.mjs';
import { SAMPLE, mockCoda, readJson, tempDir, workspaceOf } from './support/mock-coda.mjs';
import { TEXT_PATH, textFormat } from './support/text-format.mjs';

const OPTIONS = { writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 };
const NAME = 'inflight.hook.txt';
const ORIGINAL = '原文\n';

// serialize 被调用时执行 hook.run（同步）；之后照常序列化。
const hook = { run: null };
const hooked = Object.freeze({
  ...textFormat,
  name: 'hooked-text',
  extensions: ['.hook.txt'],
  serialize: (documents, context) => {
    hook.run?.();
    return textFormat.serialize(documents, context);
  },
});
// 同样的注入点，白板格式：两个元素是两个互相独立、都会进文件的文档。
const hookBoard = { run: null };
const hookedBoard = Object.freeze({
  ...boardFormat,
  name: 'hooked-board',
  extensions: ['.hookboard.json'],
  serialize: (documents, context) => {
    hookBoard.run?.();
    return boardFormat.serialize(documents, context);
  },
});
after(registerFormat(hooked));
after(registerFormat(hookedBoard));

async function start(t) {
  const workspace = await tempDir('coda-artifacts-ws-');
  const state = await tempDir('coda-artifacts-state-');
  const file = join(workspace, NAME);
  await writeFile(file, ORIGINAL);
  const mock = mockCoda({ state, threads: { s1: workspaceOf(workspace) } });
  const buffer = createBuffer({ host: mock.host, state, ...OPTIONS });
  t.after(() => {
    hook.run = null;
    return buffer.close().catch(() => {});
  });
  const { id } = await buffer.open({ session: 's1', path: NAME });
  return { buffer, id, file };
}
async function startBoard(t) {
  const workspace = await tempDir('coda-artifacts-ws-');
  const state = await tempDir('coda-artifacts-state-');
  const file = join(workspace, 'inflight.hookboard.json');
  await copyFile(SAMPLE, file);
  const mock = mockCoda({ state, threads: { s1: workspaceOf(workspace) } });
  const buffer = createBuffer({ host: mock.host, state, ...OPTIONS });
  t.after(() => {
    hookBoard.run = null;
    return buffer.close().catch(() => {});
  });
  const { id } = await buffer.open({ session: 's1', path: 'inflight.hookboard.json' });
  return { buffer, id, file };
}
const fileItems = async (file) => Object.fromEntries((await readJson(file)).items.map(({ id, ...rest }) => [id, rest]));
const set = (text) => [{ op: 'set', path: TEXT_PATH, data: { text } }];
const person = (buffer, id, text) => buffer.write(id, set(text), { actor: 'person', session: 's1' });

test('写回途中取快照：saved 为 false；写回成功后为 true', async (t) => {
  const { buffer, id, file } = await start(t);
  await person(buffer, id, '改了');
  assert.equal((await buffer.snapshot(id)).saved, false);
  let during;
  hook.run = () => {
    during = buffer.snapshot(id); // 写回里同步取：快照在这次写回的 await 之间回答
  };
  await buffer.flush(id);
  assert.equal((await during).saved, false, '途中不能报已保存');
  assert.equal(await readFile(file, 'utf8'), '改了');
  assert.equal((await buffer.snapshot(id)).saved, true);
});

test('写回途中失败：途中和之后 saved 都是 false，问题上报，改动没丢，之后重试能写进文件', async (t) => {
  const { buffer, id, file } = await start(t);
  await person(buffer, id, '要写的');
  let during;
  hook.run = () => {
    during = buffer.snapshot(id);
    hook.run = null;
    throw new Error('写不出去');
  };
  await buffer.flush(id);
  assert.equal((await during).saved, false, '途中不能报已保存');
  const after = await buffer.snapshot(id);
  assert.equal(after.saved, false);
  assert.equal(after.problem?.code, 'write_failed');
  assert.equal(after.documents.find((doc) => doc.path === TEXT_PATH).data.text, '要写的', '内存里的改动还在');
  assert.equal(await readFile(file, 'utf8'), ORIGINAL, '失败的写回不动文件');
  await buffer.flush(id); // 重试
  assert.equal(await readFile(file, 'utf8'), '要写的');
  assert.equal((await buffer.snapshot(id)).saved, true);
});

test('写回途中又写入一批（两个互相独立的文档）：这次写回只带第一批、第二批仍没保存，第二次写回后文件两批都有', async (t) => {
  const { buffer, id, file } = await startBoard(t);
  const add = (name, text) => buffer.write(id, [{ op: 'set', path: `elements/${name}`, data: { type: 'text', x: 0, y: 0, text }, ifMatch: null }], { actor: 'person', session: 's1' });
  await add('b1', '第一批');
  let second;
  hookBoard.run = () => {
    hookBoard.run = null;
    second = add('b2', '第二批'); // 写回进行中到达：排在这次写回后面
  };
  await buffer.flush(id);
  await second;
  const first = await fileItems(file);
  assert.equal(first.b1?.text, '第一批');
  assert.equal(first.b2, undefined, '这次写回只带第一批');
  assert.equal((await buffer.snapshot(id)).saved, false, '第二批还没写进文件');
  await buffer.flush(id);
  const both = await fileItems(file);
  assert.deepEqual([both.b1?.text, both.b2?.text], ['第一批', '第二批'], '两批都进了文件，第一批没被丢');
  assert.equal((await buffer.snapshot(id)).saved, true);
});

test('没写进文件而且清理临时文件也失败：待写的改动照旧恢复、write_failed 照旧上报（报的是原始写回错误），之后重试能写进文件', async (t) => {
  const { buffer, id, file } = await start(t);
  await person(buffer, id, '要写的');
  // 清理（rm 临时文件）失败：换掉 rm，让它对 .tmp 一律拒绝（模拟父目录的写权限被撤掉）。
  const real = fsPromises.rm;
  t.mock.method(fsPromises, 'rm', (path, options) => (String(path).endsWith('.tmp') ? Promise.reject(Object.assign(new Error('清理失败'), { code: 'EACCES' })) : real(path, options)));
  syncBuiltinESMExports();
  hook.run = () => {
    hook.run = null;
    throw new Error('写不出去');
  };
  let failed;
  try {
    await buffer.flush(id);
    failed = await buffer.snapshot(id);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  assert.equal(failed.problem?.code, 'write_failed');
  assert.equal(failed.problem.message, '写不出去', '报的是原始写回错误，不是清理的');
  assert.equal(failed.saved, false, '改动还在待写集合里');
  assert.equal(await readFile(file, 'utf8'), ORIGINAL);
  await buffer.flush(id); // 重试
  assert.equal(await readFile(file, 'utf8'), '要写的');
  assert.equal((await buffer.snapshot(id)).saved, true);
});

test('写回前文件被外部改了（合并分支）：途中 saved 为 false；合并后内存和文件一致才算已保存，外部的内容留在文件里', async (t) => {
  const { buffer, id, file } = await start(t);
  await person(buffer, id, '内存里的');
  let during;
  hook.run = () => {
    hook.run = null;
    during = buffer.snapshot(id);
    writeFileSync(file, '外部改的\n'); // 序列化之后、改名之前文件变了：这次写回不覆盖，改成先合并
  };
  await buffer.flush(id);
  assert.equal((await during).saved, false, '途中不能报已保存');
  assert.equal(await readFile(file, 'utf8'), '外部改的\n', '外部的改动没被盖掉');
  const after = await buffer.snapshot(id);
  assert.equal(after.documents.find((doc) => doc.path === TEXT_PATH).data.text, '外部改的\n', '文本整份没法合并，以文件为准');
  assert.equal(after.saved, true);
});
