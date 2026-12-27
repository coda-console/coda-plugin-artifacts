// 「想问你」（point 带 choices）：钉成一条批注；点答法、打字回给提问的会话，它收不到了才发给选中的会话。
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { failure } from './support/baseline.mjs';
import { loadLib, startEnv } from './support/env.mjs';
import { setup, workspaceOf } from './support/mock-coda.mjs';

const lib = await loadLib();
const BOARD = 'ask.board.json';
const PLAN = '# 方案\n\n先发给一成的人，看一天。\n\n## 回滚\n\n由当天值班的人决定。\n';
const note = (id, x) => ({ type: 'note', id, x, y: 0, w: 220, h: 150, color: 'yellow', text: id, tilt: 0 });
const SESSIONS = ['s1', 's2', 's3'];
const CHOICES = ['保留', '删掉'];

async function start(t, { tell } = {}) {
  const { workspace, state } = await setup();
  const threads = Object.fromEntries(SESSIONS.map((one) => [one, workspaceOf(workspace)]));
  await writeFile(join(workspace, BOARD), JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: 't', items: [note('n1', 0), note('n2', 400)] }));
  await writeFile(join(workspace, 'plan.md'), PLAN);
  const env = await startEnv({ lib, workspace, state, threads, tell, open: false });
  t.after(() => env.buffer.close());
  const open = async (file) => (await env.buffer.open({ session: 's1', path: file })).id;
  const list = async (id) => (await env.svc('GET', `/files/${id}/comments`)).body.threads;
  const post = (id, action, body) => env.svc('POST', `/files/${id}/comments/${action}`, body);
  const ask = (more = {}, session = 's1') => env.call('point', { file: BOARD, at: ['n1'], say: '这张还要吗？', choices: CHOICES, ...more }, session);
  return { ...env, workspace, open, list, post, ask, reopen: () => startEnv({ lib, workspace, state, threads, tell, open: false }) };
}

/** 人在页面上点一个答法（页面这时选着会话 s2）：先写下，再发。 */
async function click(env, id, thread, choice, operation = `op-${CHOICES.indexOf(choice)}`) {
  const posted = await env.post(id, 'reply', { thread, text: choice, choice: true, operation });
  if (posted.status !== 200) return posted;
  return env.post(id, 'send', { thread, session: 's2', to: 's2', operation });
}

test('问一句：钉成一条批注，第一句是问的话，带着答法和提问的会话', async (t) => {
  const env = await start(t);
  const answer = await env.ask();
  const id = await env.open(BOARD);
  const [thread] = await env.list(id);
  assert.equal(answer.thread, thread.id);
  assert.deepEqual(thread.mark, { session: 's1', choices: CHOICES, at: ['n1'] });
  assert.deepEqual(thread.messages.map((one) => [one.author.kind, one.text]), [['agent', '这张还要吗？']]);
  assert.equal(thread.agent.status, 'replied');
  assert.deepEqual(thread.location.ids, ['n1']);
});

test('同一处、同一句、同样的答法问两次，只有一条；换一样就是新的；答过以后再问是新的', async (t) => {
  const env = await start(t);
  const first = await env.ask();
  const id = await env.open(BOARD);
  const before = await env.svc('GET', `/files/${id}/comments`);
  assert.equal((await env.ask()).thread, first.thread);
  assert.equal((await env.svc('GET', `/files/${id}/comments`)).body.rev, before.body.rev, '重复的那次不写盘');
  assert.notEqual((await env.ask({ say: '删吗？' })).thread, first.thread);
  assert.notEqual((await env.ask({ choices: ['好'] })).thread, first.thread);
  assert.notEqual((await env.ask({ at: ['n2'] })).thread, first.thread);
  assert.notEqual((await env.ask({}, 's3')).thread, first.thread);
  await click(env, id, first.thread, '保留');
  assert.notEqual((await env.ask()).thread, first.thread);
});

test('点答法：发给提问的会话，不发给选中的；信里有问的话、答法、人的回答；线程标成送到', async (t) => {
  const env = await start(t);
  const { thread } = await env.ask();
  const id = await env.open(BOARD);
  const sent = await click(env, id, thread, '删掉');
  assert.equal(sent.status, 200);
  assert.deepEqual(env.mock.told.map((one) => one.session), ['s1']);
  const [{ text }] = env.mock.told;
  for (const part of ['agent：这张还要吗？', '给过的答法：「保留」「删掉」', '人：删掉']) assert.ok(text.includes(part), `${part}\n${text}`);
  assert.equal((await env.list(id))[0].agent.status, 'delivered');
  const { threads } = (await env.svc('GET', `/files/${id}/deliveries`)).body;
  assert.equal(threads[thread].to, 's1');
  assert.equal(threads[thread].instead, undefined);
});

test('提问的会话归档了：发给选中的那个，投递记录上写着原来该给谁', async (t) => {
  const env = await start(t, { tell: (session) => ({ told: session !== 's1' }) });
  const { thread } = await env.ask();
  const id = await env.open(BOARD);
  assert.equal((await click(env, id, thread, '保留')).status, 200);
  assert.deepEqual(env.mock.told.map((one) => one.session), ['s1', 's2']);
  const { threads } = (await env.svc('GET', `/files/${id}/deliveries`)).body;
  assert.deepEqual([threads[thread].to, threads[thread].instead, threads[thread].result], ['s2', 's1', 'told']);
});

test('这一次没发成（不是收不到了）：不改发别人，再点一次还给提问的会话', async (t) => {
  let down = true;
  const env = await start(t, { tell: () => { if (down) throw new Error('暂时不通'); return { told: true }; } });
  const { thread } = await env.ask();
  const id = await env.open(BOARD);
  assert.equal((await click(env, id, thread, '保留')).status, 503);
  down = false;
  assert.equal((await env.post(id, 'send', { thread, session: 's2', to: 's2', operation: 'op-0' })).status, 200);
  assert.deepEqual(env.mock.told.map((one) => one.session), ['s1', 's1']);
});

test('答过以后别的答法点不进去；同一次重交回答原样；还能接着打字，照样给提问的会话', async (t) => {
  const env = await start(t);
  const { thread } = await env.ask();
  const id = await env.open(BOARD);
  await click(env, id, thread, '保留');
  const late = await env.post(id, 'reply', { thread, text: '删掉', choice: true, operation: 'op-late' });
  assert.equal(late.status, 409);
  assert.equal((await env.post(id, 'reply', { thread, text: '保留', choice: true, operation: 'op-0' })).status, 200);
  assert.equal((await env.list(id))[0].messages.length, 2);
  await env.post(id, 'reply', { thread, text: '不过标题改一下', operation: 'op-more' });
  await env.post(id, 'send', { thread, session: 's2', to: 's2', operation: 'op-more' });
  assert.deepEqual(env.mock.told.map((one) => one.session), ['s1', 's1']);
  assert.ok(env.mock.told[1].text.includes('人：不过标题改一下'));
});

test('不在给的几个里的话不能当答法记', async (t) => {
  const env = await start(t);
  const { thread } = await env.ask();
  const id = await env.open(BOARD);
  assert.equal((await env.post(id, 'reply', { thread, text: '别的', choice: true })).status, 400);
});

test('入参：答法 1～4 个、每个 20 字、不重样；要有 say（200 字内）；不和 work 一起', async (t) => {
  const env = await start(t);
  const bad = async (more) => assert.equal((await failure(() => env.ask(more))).code, 'invalid', JSON.stringify(more));
  await bad({ choices: [] });
  await bad({ choices: ['1', '2', '3', '4', '5'] });
  await bad({ choices: ['一二三四五六七八九十一二三四五六七八九十一'] });
  await bad({ choices: ['好', ' 好 '] });
  await bad({ choices: ['好', 3] });
  await bad({ say: undefined });
  await bad({ say: '长'.repeat(201) });
  await bad({ work: true });
  await bad({ at: [] });
  assert.ok((await env.ask({ say: '长'.repeat(200) })).thread);
  assert.ok((await env.ask({ choices: ['一二三四五六七八九十一二三四五六七八九十'] })).thread);
  // 不带 choices 的还是 40 字
  assert.equal((await failure(() => env.call('point', { file: BOARD, at: ['n1'], say: '长'.repeat(41) }))).code, 'invalid');
});

test('白板能对一块空地问；文档对一段问，对数字不收', async (t) => {
  const env = await start(t);
  const { thread } = await env.ask({ at: [700, 0, 200, 120] });
  const id = await env.open(BOARD);
  const [made] = await env.list(id);
  assert.equal(made.id, thread);
  assert.deepEqual(made.location, { x: 700, y: 0, w: 200, h: 120, ids: [] });
  assert.match(made.anchor, /./);
  assert.equal((await env.ask({ at: [700, 0, 200, 120] })).thread, thread);
  const doc = await env.call('point', { file: 'plan.md', at: '由当天值班的人决定。', say: '还这么定吗？', choices: ['是'] });
  const [inDoc] = await env.list(await env.open('plan.md'));
  assert.equal(inDoc.id, doc.thread);
  assert.equal((await failure(() => env.call('point', { file: 'plan.md', at: [0, 0, 10, 10], say: '？', choices: ['是'] }))).code, 'invalid');
});

test('模块重启：问题还在，点答法照样回给提问的会话', async (t) => {
  const env = await start(t);
  const { thread } = await env.ask();
  await env.buffer.close();
  const again = await env.reopen();
  t.after(() => again.buffer.close());
  const id = (await again.buffer.open({ session: 's1', path: BOARD })).id;
  const listed = (await again.svc('GET', `/files/${id}/comments`)).body.threads;
  assert.deepEqual(listed.map((one) => one.id), [thread]);
  const post = (action, body) => again.svc('POST', `/files/${id}/comments/${action}`, body);
  await post('reply', { thread, text: '保留', choice: true, operation: 'op-x' });
  await post('send', { thread, session: 's2', to: 's2', operation: 'op-x' });
  assert.deepEqual(again.mock.told.map((one) => one.session), ['s1']);
});
