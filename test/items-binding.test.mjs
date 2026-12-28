// 结果回报绑定到轮次：reply、resolve、thread 的 thread 入参既收线程编号也收完整条目编号（<线程>#<轮次>）。
// 带完整编号：结果登记到那一轮；只给线程编号：仅当当前有一轮没结束、且调用者就是那一轮的收件会话才登记。docs/module-api.md 第 10、11 节。
import assert from 'node:assert/strict';
import test from 'node:test';
import { baselineEnv } from './support/baseline.mjs';
import { FILE } from './support/env.mjs';
import { assertShape, handOut, report, roundsOf, versionOf, writeText } from './support/items.mjs';

const reply = (env, thread, extra = {}, session = 's1') => env.call('reply', { file: FILE, thread, text: '回复', ...extra }, session);

// 第 1 轮交给 s1 并已处理，第 2 轮交给 s2：评审里「旧信的指示把新一轮报没做成」的场景。
async function twoRounds(env) {
  const thread = await handOut(env, 'e3', 's1');
  await writeText(env, '第一轮', { item: `${thread.id}#1` });
  await report(env, thread, 'done');
  await env.comments.reply(env.id, thread.id, '再来一次');
  await env.comments.send(env.id, thread.id, { session: 's1', to: 's2' });
  return thread;
}

test('只给线程编号报结果、调用者不是当前这一轮的收件会话（旧信的指示）：回复照记，结果不登记，返回里说明为什么、该怎么填', async (t) => {
  const env = await baselineEnv(t);
  const thread = await twoRounds(env);
  const answer = await reply(env, thread.id, { result: 'failed', text: '第一轮的信晚回' }, 's1');
  assert.equal(answer.thread.messages.at(-1).text, '第一轮的信晚回');
  assert.match(answer.notice, new RegExp(`${thread.id}#2.*别的会话.*thread 填.*${thread.id}#2`));
  const [first, second] = await roundsOf(env, thread);
  assertShape(first, { state: 'done' });
  assertShape(second, { state: 'delivered', reason: null });
});

test('只给线程编号报结果、调用者就是当前这一轮的收件会话：登记到当前这一轮', async (t) => {
  const env = await baselineEnv(t);
  const thread = await twoRounds(env);
  const answer = await reply(env, thread.id, { result: 'done', text: '第二轮做完了' }, 's2');
  assert.equal('notice' in answer, false);
  assertShape((await roundsOf(env, thread))[1], { state: 'done', versionPoint: null });
});

test('只给线程编号报结果、当前这一轮已经结束：回复照记，结果不登记，提示要填完整编号', async (t) => {
  const env = await baselineEnv(t);
  const thread = await handOut(env);
  await report(env, thread, 'done');
  const answer = await reply(env, thread.id, { result: 'failed', text: '又报一次' });
  assert.match(answer.notice, new RegExp(`${thread.id}#1.*已经结束.*完整的条目编号`));
  assertShape((await roundsOf(env, thread))[0], { state: 'done', reason: null });
});

test('带完整条目编号报结果：登记到那一轮，不论调用者是谁、那一轮是否已结束（以最后一次为准）；别的轮不动；版本点不受回报影响', async (t) => {
  const env = await baselineEnv(t);
  const thread = await twoRounds(env);
  const before = await roundsOf(env, thread);
  const answer = await reply(env, `${thread.id}#1`, { result: 'failed', text: '改主意：第一轮其实没做成' }, 's3');
  assert.equal('notice' in answer, false);
  const [first, second] = await roundsOf(env, thread);
  assertShape(first, { state: 'failed', reason: '改主意：第一轮其实没做成', versionPoint: before[0].versionPoint });
  assert.equal(first.versionPoint, 2);
  assert.deepEqual([second.state, second.reason], ['delivered', null]);
  assert.equal(await versionOf(env), 2);
});

test('带完整条目编号、轮次不存在：回复不记，报 not_found，什么都没变', async (t) => {
  const env = await baselineEnv(t);
  const thread = await handOut(env);
  const before = await env.comments.thread(env.id, thread.id);
  await assert.rejects(reply(env, `${thread.id}#9`, { result: 'done' }), { code: 'not_found', effects: 'none' });
  assert.deepEqual(await env.comments.thread(env.id, thread.id), before);
  assert.equal((await roundsOf(env, thread))[0].state, 'delivered');
});

test('不带 result：thread 填完整条目编号照样回复到线程上（取 # 前面的线程）；和只给线程编号一样，条目不动', async (t) => {
  const env = await baselineEnv(t);
  const thread = await handOut(env);
  const answer = await reply(env, `${thread.id}#1`);
  assert.deepEqual([answer.thread.id, answer.thread.agent], [thread.id, { status: 'replied' }]);
  assert.equal((await roundsOf(env, thread))[0].state, 'delivered');
});

test('resolve：thread 填完整条目编号时结束的是那一轮（没结束才补记已处理），轮次不存在报 not_found 且不关闭线程；thread 工具也收完整编号', async (t) => {
  const env = await baselineEnv(t);
  const thread = await twoRounds(env);
  await assert.rejects(env.call('resolve', { file: FILE, thread: `${thread.id}#7` }), { code: 'not_found', effects: 'none' });
  assert.equal((await env.comments.thread(env.id, thread.id)).status, 'open');
  const read = await env.call('threads', { file: FILE, thread: `${thread.id}#2` });
  assert.equal(read.thread.id, thread.id);
  const closed = await env.call('resolve', { file: FILE, thread: `${thread.id}#1` });
  assert.equal(closed.thread.status, 'resolved');
  const [first, second] = await roundsOf(env, thread);
  assertShape(first, { state: 'done', inferred: false });
  assertShape(second, { state: 'delivered' });
  await env.comments.setResolved(env.id, thread.id, false);
  await env.call('resolve', { file: FILE, thread: `${thread.id}#2` });
  assertShape((await roundsOf(env, thread))[1], { state: 'done', inferred: true });
});
