// 条目（写入归属、回报结果）在别的格式（假文本适配器，test/support/text-format.mjs，整份文件是一个文档）上：
// 同一套逻辑在缓冲层、批注存储、版本记录里，不在白板的工具处理函数里。文本没有写文件的插件工具（board@1 只收白板），
// 所以写入经批注存储的 agentWrite（白板的 write 工具也是经它）；批注、回报、版本工具（artifact@1）对任何格式都能用。
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { registerFormat } from '../plugin/lib/formats/index.mjs';
import { runtimeFor } from '../plugin/lib/runtime.mjs';
import { registerTools } from '../plugin/lib/tools.mjs';
import { kindOf, readOps, setup } from './support/mock-coda.mjs';
import { TEXT_PATH, textFormat } from './support/text-format.mjs';

const OPTIONS = { writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 };
const NAME = 'notes.fake.txt';
const ORIGINAL = '第一行\n第二行\n';
after(registerFormat(textFormat));

async function start(t) {
  const env = await setup();
  await writeFile(join(env.workspace, NAME), ORIGINAL);
  const buffer = createBuffer({ host: env.mock.host, state: env.state, ...OPTIONS });
  t.after(() => buffer.close().catch(() => {}));
  const comments = createComments({ host: env.mock.host, state: env.state, buffer });
  await registerTools(env.mock.host, { buffer, comments });
  const { id } = await buffer.open({ session: 's1', path: NAME });
  const call = (operation, input, session = 's1') => env.mock.invoke(kindOf(operation), operation, input, session);
  return { ...env, buffer, comments, id, call };
}
const set = (text) => [{ op: 'set', path: TEXT_PATH, data: { text } }];
const itemOf = async (env, item) => (await env.comments.items(env.id)).items.find((one) => one.item === item);
const body = async (env) => (await env.buffer.snapshot(env.id)).documents.find((doc) => doc.path === TEXT_PATH).data.text;

async function handed(env, to = 's1') {
  const thread = await env.comments.create(env.id, { anchor: '', label: '第二行', location: {}, text: '这行改一下' });
  await env.comments.send(env.id, thread.id, { session: 's1', to });
  return { thread, item: `${thread.id}#1` };
}

test('文本：交出开一轮（基准版本是文本当时的版本）；带编号写入 → 处理中；版本记录和操作记录里有条目编号', async (t) => {
  const env = await start(t);
  const { item } = await handed(env);
  const opened = await itemOf(env, item);
  assert.deepEqual([opened.state, opened.base, opened.to], ['delivered', 1, 's1']);
  const { receipt, item: attributed, inferred, notice } = await env.comments.agentWrite(env.id, set('改了第二行'), { session: 's1', item });
  assert.deepEqual([attributed, inferred, notice, receipt.version], [item, false, null, 2], '回执带现在的版本号');
  assert.equal(await body(env), '改了第二行');
  const started = await itemOf(env, item);
  assert.deepEqual([started.state, started.versionPoint], ['processing', 2]);
  assert.ok(Date.parse(started.startedAt));
  const ops = await readOps(env.state, env.id);
  assert.deepEqual(ops.filter((line) => line.actor === 'agent').map((line) => [line.path, line.item, line.v]), [[TEXT_PATH, item, 2]]);
  const { versions } = await env.call('versions', { file: NAME });
  assert.deepEqual(versions.map((line) => [line.version, line.item]), [[2, item], [1, undefined]]);
  assert.deepEqual(Object.keys(versions[0]), ['version', 'from', 'first', 'at', 'actor', 'session', 'mine', 'item', 'operation', 'changed']);
  assert.deepEqual(Object.keys(versions[1]), ['version', 'from', 'first', 'at', 'actor', 'session', 'mine', 'changed']);
});

test('文本：只给线程编号、编号不存在（整批拒绝、文本不变）、不给编号的推断与提醒，规则和白板一样', async (t) => {
  const env = await start(t);
  const { thread, item } = await handed(env);
  await assert.rejects(env.comments.agentWrite(env.id, set('不该写进去'), { session: 's1', item: `${thread.id}#9` }), { code: 'not_found' });
  await assert.rejects(env.comments.agentWrite(env.id, set('不该写进去'), { session: 's1', item: 't-000000000000' }), { code: 'not_found' });
  assert.equal(await body(env), ORIGINAL);
  assert.equal((await env.buffer.snapshot(env.id)).version, 1);
  // 已交出但没开始处理：不推断。
  const plain = await env.comments.agentWrite(env.id, set('没带编号'), { session: 's1' });
  assert.deepEqual([plain.item, plain.notice], [null, null]);
  assert.equal((await itemOf(env, item)).state, 'delivered');
  const byThread = await env.comments.agentWrite(env.id, set('带线程编号'), { session: 's1', item: thread.id });
  assert.equal(byThread.item, item);
  const inferred = await env.comments.agentWrite(env.id, set('没带编号，推断'), { session: 's1' });
  assert.deepEqual([inferred.item, inferred.inferred], [item, true]);
  assert.deepEqual((await env.call('versions', { file: NAME })).versions.slice(0, 2).map((line) => [line.item, line.inferred]), [[item, true], [item, undefined]]);
  // 第二条处理中的线程出现后，不带编号的写入只给提醒。
  const other = await env.comments.create(env.id, { anchor: '', label: '第一行', location: {}, text: '这行也改' });
  await env.comments.send(env.id, other.id, { session: 's1' });
  await env.comments.agentWrite(env.id, set('开始第二条'), { session: 's1', item: `${other.id}#1` });
  const warned = await env.comments.agentWrite(env.id, set('分不清'), { session: 's1' });
  assert.equal(warned.item, null);
  assert.match(warned.notice, new RegExp(`${item}、${other.id}#1`));
});

test('文本：冲突的写入（ifMatch 对不上）不归属，条目仍是已交出', async (t) => {
  const env = await start(t);
  const { item } = await handed(env);
  const writes = [{ op: 'set', path: TEXT_PATH, data: { text: 'x' }, ifMatch: '0'.repeat(64) }];
  await runtimeFor(env.buffer, env.state).snapshot(env.id, { session: 's1' });
  await assert.rejects(env.comments.agentWrite(env.id, writes, { session: 's1', item }), { code: 'conflict' });
  assert.equal((await itemOf(env, item)).state, 'delivered');
  assert.equal(await body(env), ORIGINAL);
});

test('文本：报完成 → 已处理且有版本点；报没做成；关闭的兜底；结束后再写入版本点更新——对任何格式的文件都一样', async (t) => {
  const env = await start(t);
  const { thread, item } = await handed(env);
  await env.comments.agentWrite(env.id, set('改了第二行'), { session: 's1', item });
  const replied = await env.call('reply', { file: NAME, thread: thread.id, text: '改好了', result: 'done' });
  assert.deepEqual([replied.thread.status, replied.thread.agent], ['open', { status: 'replied' }]);
  const done = await itemOf(env, item);
  assert.deepEqual([done.state, done.versionPoint, done.reason], ['done', 2, null]);
  await env.comments.agentWrite(env.id, set('又改了一处'), { session: 's1', item });
  assert.deepEqual([(await itemOf(env, item)).state, (await itemOf(env, item)).versionPoint], ['done', 3]);
  // 第 2 轮：没做成，原因是回复的文字；第 1 轮不变。
  await env.comments.reply(env.id, thread.id, '再来一次');
  await env.comments.send(env.id, thread.id, { session: 's1' });
  assert.equal((await itemOf(env, `${thread.id}#2`)).base, 3);
  await env.call('reply', { file: NAME, thread: thread.id, text: '这次做不了', result: 'failed' });
  const failed = await itemOf(env, `${thread.id}#2`);
  assert.deepEqual([failed.state, failed.reason, failed.versionPoint], ['failed', '这次做不了', null]);
  assert.deepEqual([(await itemOf(env, item)).state, (await itemOf(env, item)).versionPoint], ['done', 3]);
  // 关闭的兜底。
  const other = await env.comments.create(env.id, { anchor: '', label: '第一行', location: {}, text: '这行也改' });
  await env.comments.send(env.id, other.id, { session: 's1' });
  await env.comments.agentWrite(env.id, set('第三处'), { session: 's1', item: other.id });
  await env.call('resolve', { file: NAME, thread: other.id });
  const closed = await itemOf(env, `${other.id}#1`);
  assert.deepEqual([closed.state, closed.inferred, closed.versionPoint], ['done', true, 4]);
  assert.deepEqual((await env.call('versions', { file: NAME })).versions.map((line) => line.item).filter(Boolean), [`${other.id}#1`, item, item]);
});
