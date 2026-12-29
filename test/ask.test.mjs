// 「想问你」（point 带 choices）：钉成一条批注；点答法、打字回给提问的会话，它收不到了才发给选中的会话。
import assert from 'node:assert/strict';
import { chmodSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createFocus } from '../plugin/lib/focus.mjs';
import { fileDir } from '../plugin/lib/files.mjs';
import { failure } from './support/baseline.mjs';
import { loadLib, startEnv } from './support/env.mjs';
import { lettersTold, sleep } from './support/items.mjs';
import { setup, waitFor, workspaceOf } from './support/mock-coda.mjs';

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
  const env = await startEnv({ lib, workspace, state, threads, tell, open: false, focus: (buffer) => createFocus({ buffer }) });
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

test('处理掉的问题不收现成答法：没记上、没发信；重新打开以后再点就成；原来那一次重交照回', async (t) => {
  const env = await start(t);
  const { thread } = await env.ask();
  const id = await env.open(BOARD);
  const resolve = async (resolved) => assert.equal((await env.post(id, 'resolve', { thread, resolved })).status, 200);
  await resolve(true);
  const stale = await click(env, id, thread, '保留');
  assert.equal(stale.status, 409);
  assert.match(stale.body.error.message, /处理过了/);
  assert.deepEqual([(await env.list(id))[0].messages.length, (await env.list(id))[0].status, env.mock.told.length], [1, 'resolved', 0]);
  await resolve(false);
  assert.equal((await click(env, id, thread, '保留', 'op-again')).status, 200);
  assert.equal(env.mock.told.length, 1);
  // 记下以后被处理掉了，页面没收到回答又交了一次：还是那一句，不算新的。
  await resolve(true);
  assert.equal((await env.post(id, 'reply', { thread, text: '保留', choice: true, operation: 'op-again' })).status, 200);
  assert.equal((await env.list(id))[0].messages.length, 2);
});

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

/** 投递记录盘上的每一行，和清单里这个线程现在是哪一行。 */
async function delivered(env, id, thread) {
  const rows = (await readFile(join(fileDir(env.state, id), 'deliveries.jsonl'), 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
  const { threads } = (await env.svc('GET', `/files/${id}/deliveries`)).body;
  const { to, instead, result } = threads[thread];
  return { rows: rows.length, now: [to, instead, result] };
}
/** 写下答法以后单独点「发给助手」：这一下自己带编号，和写下的那一句不是一个（账上认不出「交过了」，只能靠投递记录认）。 */
const press = (env, id, thread, operation = 'send-1') => env.post(id, 'send', { thread, session: 's2', to: 's2', operation });
const answered = (env, id, thread) => env.post(id, 'reply', { thread, text: '保留', choice: true, operation: 'op-0' });
const sessions = (env) => env.mock.told.map((one) => one.session);

for (const [what, back] of [['提问的那个还是收不到', false], ['提问的那个又收得到了', true]]) {
  test(`改投成功、回答丢了，拿同一个编号重试时${what}：不再发信，卡片还是改投成功`, async (t) => {
    let gone = true;
    const env = await start(t, { tell: (session) => ({ told: !(session === 's1' && gone) }) });
    const { thread } = await env.ask();
    const id = await env.open(BOARD);
    await answered(env, id, thread);
    assert.equal((await press(env, id, thread)).status, 200);
    gone = !back;
    assert.equal((await press(env, id, thread)).status, 200);
    assert.deepEqual(sessions(env), ['s1', 's2']);
    assert.deepEqual(await delivered(env, id, thread), { rows: 1, now: ['s2', 's1', 'told'] });
  });
}

test('两次叠在一起（第一次停在投提问的那个和改投之间）：只有一封信，也只记一行', async (t) => {
  let gone = true;
  const gate = Promise.withResolvers();
  const env = await start(t, { tell: async (session) => {
    if (session === 's2') await gate.promise;
    return { told: !(session === 's1' && gone) };
  } });
  const { thread } = await env.ask();
  const id = await env.open(BOARD);
  await answered(env, id, thread);
  const first = press(env, id, thread);
  await waitFor(() => env.mock.told.length === 2, '正在改投');
  gone = false;
  const second = press(env, id, thread);
  await env.svc('GET', `/files/${id}/queue`);
  gate.resolve();
  assert.deepEqual([(await first).status, (await second).status], [200, 200]);
  assert.deepEqual(sessions(env), ['s1', 's2']);
  assert.deepEqual(await delivered(env, id, thread), { rows: 1, now: ['s2', 's1', 'told'] });
});

const pressTo = (env, id, thread, to) => env.post(id, 'send', { thread, session: 's2', to, operation: 'send-1' });

for (const overlapping of [false, true]) {
  test(`带记号的同一次发送换了备用的会话（${overlapping ? '叠着来' : '一前一后'}）：提问的那个只收一封`, async (t) => {
    const gate = Promise.withResolvers();
    if (!overlapping) gate.resolve();
    let gone = false;
    const env = await start(t, { tell: async (session) => { await gate.promise; return { told: !(session === 's1' && gone) }; } });
    const { thread } = await env.ask();
    const id = await env.open(BOARD);
    await answered(env, id, thread);
    const first = pressTo(env, id, thread, 's2');
    if (overlapping) await waitFor(() => env.mock.told.length === 1, '第一封在送');
    else await first;
    const second = pressTo(env, id, thread, 's3');
    if (overlapping) {
      await env.svc('GET', `/files/${id}/queue`);
      gate.resolve();
    }
    assert.deepEqual([(await first).status, (await second).status], [200, 200]);
    assert.deepEqual(sessions(env), ['s1']);
    assert.deepEqual(await delivered(env, id, thread), { rows: 1, now: ['s1', undefined, 'told'] });
    // 它收到过了：后来归档了、换个备用的再来，也不再送。
    gone = true;
    assert.equal((await pressTo(env, id, thread, 's3')).status, 200);
    assert.deepEqual(sessions(env), ['s1']);
  });
}

test('提问的那个没了、改投过备用的：再选同一个不重送，换一个备用的照送', async (t) => {
  const env = await start(t, { tell: (session) => ({ told: session !== 's1' }) });
  const { thread } = await env.ask();
  const id = await env.open(BOARD);
  await answered(env, id, thread);
  for (const [to, told] of [['s2', ['s1', 's2']], ['s2', ['s1', 's2']], ['s3', ['s1', 's2', 's1', 's3']], ['s3', ['s1', 's2', 's1', 's3']]]) {
    assert.equal((await pressTo(env, id, thread, to)).status, 200);
    assert.deepEqual(sessions(env), told, `再发给 ${to}`);
  }
  assert.deepEqual(await delivered(env, id, thread), { rows: 2, now: ['s3', 's1', 'told'] });
});

test('提问的和选中的都收不到：记一行没送到，写着原来该给谁；好了以后再点照发', async (t) => {
  let gone = true;
  const env = await start(t, { tell: () => ({ told: !gone }) });
  const { thread } = await env.ask();
  const id = await env.open(BOARD);
  await answered(env, id, thread);
  assert.equal((await press(env, id, thread)).status, 503);
  assert.deepEqual(await delivered(env, id, thread), { rows: 1, now: ['s2', 's1', 'not_told'] });
  gone = false;
  assert.equal((await press(env, id, thread)).status, 200);
  assert.deepEqual(sessions(env), ['s1', 's2', 's1']);
  assert.deepEqual(await delivered(env, id, thread), { rows: 2, now: ['s1', undefined, 'told'] });
});

test('提问的会话换了工作目录：同样改投选中的那个，一行', async (t) => {
  const env = await start(t);
  const { thread } = await env.ask();
  const id = await env.open(BOARD);
  env.mock.threads.s1 = workspaceOf((await setup()).workspace);
  await answered(env, id, thread);
  assert.equal((await press(env, id, thread)).status, 200);
  assert.deepEqual(sessions(env), ['s2']);
  assert.deepEqual(await delivered(env, id, thread), { rows: 1, now: ['s2', 's1', 'told'] });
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

/** 人点那句话回一句：页面带着那句话的记号写下批注，再发给选中的会话 s2。 */
async function replyTo(env, id, mark, words = '好', operation = 'op-r') {
  const posted = await env.post(id, 'create', { anchor: '#wb-n1', label: '便签', location: { ids: ['n1'] }, text: words, mark, operation, session: 's2' });
  if (posted.status !== 200) return posted;
  const { thread } = posted.body;
  await env.post(id, 'send', { thread: thread.id, session: 's2', to: 's2', operation });
  return { ...posted, thread: thread.id };
}

test('回一句「看这儿」：那句话单存着，发给说话的会话；挪了图钉、接着说，话和信里都还在', async (t) => {
  const env = await start(t);
  const id = await env.open(BOARD);
  const mark = { id: 'p-1', session: 's1', say: '看看这张' };
  const made = await replyTo(env, id, mark);
  assert.equal(made.status, 200);
  assert.deepEqual(env.mock.told.map((one) => one.session), ['s1']);
  assert.ok(env.mock.told[0].text.includes('你在这里写过：“看看这张”'), env.mock.told[0].text);
  await env.post(id, 'move', { thread: made.thread, anchor: '#wb-n2', location: { ids: ['n2'] } });
  const [moved] = await env.list(id);
  assert.equal(moved.anchor, '#wb-n2');
  assert.deepEqual(moved.mark, mark);
  await env.post(id, 'reply', { thread: made.thread, text: '再问一句', operation: 'op-m' });
  await env.post(id, 'send', { thread: made.thread, session: 's2', to: 's2', operation: 'op-m' });
  assert.deepEqual(env.mock.told.map((one) => one.session), ['s1', 's1']);
  assert.ok(env.mock.told[1].text.includes('你在这里写过：“看看这张”'), env.mock.told[1].text);
});

test('没写话的记号照收，信里不添那一行', async (t) => {
  const env = await start(t);
  const id = await env.open(BOARD);
  await replyTo(env, id, { id: 'w-1', session: 's1' });
  assert.deepEqual((await env.list(id))[0].mark, { id: 'w-1', session: 's1' });
  assert.ok(!env.mock.told[0].text.includes('你在这里写过'));
  assert.equal(env.mock.told[0].session, 's1');
});

test('记号缺东西、太长、多带别的：不收', async (t) => {
  const env = await start(t);
  const id = await env.open(BOARD);
  for (const mark of [{ id: 'p-1' }, { session: 's1' }, { id: 'p-1', session: '' }, { id: 'p-1', session: 's1', say: '长'.repeat(201) }, { id: 'p-1', session: 's1', choices: ['好'] }, 's1']) {
    assert.equal((await env.post(id, 'create', { anchor: '#wb-n1', label: '便签', text: '好', mark })).status, 400, JSON.stringify(mark));
  }
  assert.equal((await env.list(id)).length, 0);
});

test('圈空地、圈几张在改的，模块给得出回话落在哪', async (t) => {
  const env = await start(t);
  const id = await env.open(BOARD);
  await env.svc('POST', `/files/${id}/focus`, { view: 'v1', n: 1, visible: true, seeing: null, selected: null, session: 's1' });
  const read = async () => (await env.svc('GET', `/files/${id}/focus`)).body.work[0];
  await env.call('point', { file: BOARD, at: [700, 0, 200, 120], work: true }, 's1');
  assert.match((await read()).anchor.anchor, /./);
  await env.call('point', { file: BOARD, at: ['n1', 'n2'], work: true }, 's1');
  assert.deepEqual((await read()).anchor.location.ids, ['n1', 'n2']);
  await env.call('point', { file: BOARD, at: ['n1'], work: true }, 's1');
  assert.equal((await read()).anchor, undefined);
});

/* ---- 全部发给助手：收件人每条自己定 ---- */

/** 写一句不带记号的批注，回答线程编号。 */
const plain = async (env, id, text, more = {}) => (await env.post(id, 'create', { anchor: '#wb-n2', label: '便签', location: { ids: ['n2'] }, text, session: 's2', ...more })).body.thread.id;
/** 人在选着 s2 的画面点「全部发给助手」：放进待交、一次交出。不给 `threads` 是整个队列。 */
async function sendAll(env, id, threads) {
  if (threads) await env.svc('POST', `/files/${id}/queue/add`, { threads, session: 's2' });
  return env.svc('POST', `/files/${id}/queue/handout`, { ...(threads ? { threads } : {}), session: 's2', to: 's2' });
}
/** 每封信给了谁、里头有哪几句。 */
const mail = (env, words) => env.mock.told.map(({ session, text }) => [session, words.filter((one) => text.includes(one))]).sort();
const ledger = async (env, id) => JSON.parse(await readFile(join(fileDir(env.state, id), 'comments.json'), 'utf8'));
const queuedNow = async (env, id) => (await env.svc('GET', `/files/${id}/queue`)).body.queue.map((one) => one.thread);
const rowOf = async (env, id, thread) => {
  const { to, instead, result } = (await env.svc('GET', `/files/${id}/deliveries`)).body.threads[thread] ?? {};
  return [to, instead, result];
};
const WORDS = ['人：保留', '另一句', '第三句'];

/** 一条带记号（问话的是 s1，人答了、还没送到）加两条普通的。 */
async function mixed(t, options) {
  const env = await start(t, options);
  const { thread } = await env.ask();
  const id = await env.open(BOARD);
  await answered(env, id, thread);
  const others = [await plain(env, id, '另一句'), await plain(env, id, '第三句')];
  return { env, id, marked: thread, others };
}

test('全部发给助手：带记号的照样回给它自己的会话，别的合成一封给选中的', async (t) => {
  const { env, id, marked, others } = await mixed(t);
  const sent = await sendAll(env, id, [marked, ...others]);
  assert.equal(sent.status, 200);
  assert.deepEqual(mail(env, WORDS), [['s1', ['人：保留']], ['s2', ['另一句', '第三句']]]);
  assert.deepEqual(sent.body.items, [`${marked}#1`, `${others[0]}#1`, `${others[1]}#1`]);
  assert.equal(sent.body.undelivered, undefined);
  assert.deepEqual(sent.body.queue, []);
  assert.deepEqual(sent.body.letters.map(({ to, items }) => [to, items.length]), [['s1', 1], ['s2', 2]]);
  assert.deepEqual([await rowOf(env, id, marked), await rowOf(env, id, others[0])], [['s1', undefined, 'told'], ['s2', undefined, 'told']]);
  const { rounds } = await ledger(env, id);
  assert.deepEqual([rounds[marked][0].letters[0].to, rounds[others[0]][0].letters[0].to], ['s1', 's2']);
});

test('全部发给助手：回指示、回工作框写的那一条，也回给画记号的会话', async (t) => {
  const env = await start(t);
  const id = await env.open(BOARD);
  const reply = await plain(env, id, '另一句', { mark: { id: 'm1', session: 's3', say: '在改这张' } });
  const other = await plain(env, id, '第三句');
  assert.equal((await sendAll(env, id, [reply, other])).status, 200);
  assert.deepEqual(mail(env, WORDS), [['s2', ['第三句']], ['s3', ['另一句']]]);
});

test('全部发给助手：提问的会话归档了，它那一条改投选中的，记着原来该给谁', async (t) => {
  const { env, id, marked, others } = await mixed(t, { tell: (session) => ({ told: session !== 's1' }) });
  const sent = await sendAll(env, id, [marked, ...others]);
  assert.equal(sent.status, 200);
  assert.equal(sent.body.undelivered, undefined);
  assert.deepEqual(await rowOf(env, id, marked), ['s2', 's1', 'told']);
  assert.deepEqual(await rowOf(env, id, others[0]), ['s2', undefined, 'told']);
  assert.equal((await ledger(env, id)).rounds[marked][0].letters[0].to, 's2');
});

test('全部发给助手：一组暂时送不到：别的照常落账，这一组账和队列不动，再点一次只发这组', async (t) => {
  let down = true;
  const { env, id, marked, others } = await mixed(t, { tell: (session) => { if (session === 's1' && down) throw new Error('暂时不通'); return { told: true }; } });
  const sent = await sendAll(env, id, [marked, ...others]);
  assert.equal(sent.status, 200);
  assert.deepEqual(sent.body.items, [`${others[0]}#1`, `${others[1]}#1`]);
  assert.deepEqual(sent.body.undelivered.map(({ thread, item }) => [thread, item]), [[marked, `${marked}#1`]]);
  assert.match(sent.body.undelivered[0].message, /暂时不通/);
  assert.deepEqual(await queuedNow(env, id), [marked]);
  const after = await ledger(env, id);
  assert.equal(after.rounds[marked], undefined);
  assert.equal(after.threads.find((one) => one.id === marked).agent.status, 'replied', '线程一点没动');
  assert.deepEqual(await rowOf(env, id, marked), ['s1', undefined, 'failed']);
  down = false;
  const again = await sendAll(env, id);
  assert.deepEqual([again.status, again.body.items, again.body.undelivered, again.body.letters], [200, [`${marked}#1`], undefined, undefined]);
  // 头一次的两封是一起送的，谁先到没有先后；再点的那一次只有它这组。
  const asked = env.mock.told.map((one) => one.session);
  assert.deepEqual([asked.slice(0, 2).sort(), asked.slice(2)], [['s1', 's2'], ['s1']]);
});

test('全部发给助手：几组都送不到，照旧报错，账和队列不动', async (t) => {
  const { env, id, marked, others } = await mixed(t, { tell: () => { throw new Error('暂时不通'); } });
  await env.svc('POST', `/files/${id}/queue/add`, { threads: [marked, ...others], session: 's2' });
  const before = await ledger(env, id);
  const sent = await sendAll(env, id);
  assert.equal(sent.status, 503);
  assert.match(sent.body.error.message, /暂时不通/);
  assert.deepEqual(await ledger(env, id), before);
  assert.equal(env.mock.told.length, 2, '两组各试过一次');
});

test('全部发给助手：有一组放不下，一封都不发、什么都不动', async (t) => {
  const env = await start(t);
  const { thread } = await env.ask();
  const id = await env.open(BOARD);
  await answered(env, id, thread);
  const heavy = [];
  for (let n = 0; n < 8; n += 1) heavy.push(await plain(env, id, `第${n}条：${'说明'.repeat(200)}`, { label: `标签${'很'.repeat(80)}`, detail: '详'.repeat(300) }));
  await env.svc('POST', `/files/${id}/queue/add`, { threads: [thread, ...heavy], session: 's2' });
  const before = await ledger(env, id);
  const sent = await sendAll(env, id);
  assert.equal(sent.status, 413);
  assert.match(sent.body.error.message, /最前面的 \d+ 条放得下/);
  assert.equal(env.mock.told.length, 0);
  assert.deepEqual(await ledger(env, id), before);
});

test('全部发给助手：连点两下，每组只有一封', async (t) => {
  const gate = Promise.withResolvers();
  const { env, id, marked, others } = await mixed(t, { tell: async () => { await gate.promise; return { told: true }; } });
  await env.svc('POST', `/files/${id}/queue/add`, { threads: [marked, ...others], session: 's2' });
  const first = sendAll(env, id);
  const second = sendAll(env, id);
  await waitFor(() => env.mock.told.length === 2, '两组都在送');
  await env.svc('GET', `/files/${id}/queue`);
  gate.resolve();
  const answers = await Promise.all([first, second]);
  assert.deepEqual(answers.map((one) => one.status), [200, 200]);
  assert.equal(env.mock.told.length, 2);
  assert.equal(Object.values((await ledger(env, id)).rounds).flat().flatMap((one) => one.letters).length, 3, '三条各记一封');
});

/** 每封信的编号，和账上记着的那些。 */
const lettersOf = (told) => told.map(({ text }) => /信：(l-[^，]+)，/.exec(text)[1]).toSorted();
const bookedLetters = async (env, id) => [...new Set(Object.values((await ledger(env, id)).rounds ?? {}).flat().flatMap((one) => one.letters.map(({ letter }) => letter)))].toSorted();

/** 批注账锁成写不进；回答解开它的那一下。 */
function lockLedger(t, env, id) {
  const dir = fileDir(env.state, id);
  t.after(() => chmodSync(dir, 0o700));
  chmodSync(dir, 0o500);
  return () => chmodSync(dir, 0o700);
}
/** 等这条线程记上账，最多十秒。等不到也往下走，让后面的断言说清差在哪。 */
async function awaitBooked(env, id, thread) {
  for (let n = 0; n < 1000 && !(await ledger(env, id)).rounds?.[thread]; n += 1) await sleep(10);
}
/** `held` 那几个会话的信扣在 `tell` 里，`down` 说收不到的抛错，别的照常送到。 */
function holding(t, held, down = () => false) {
  const hold = Promise.withResolvers();
  t.after(() => hold.resolve());
  const tell = async (session) => {
    if (held.includes(session)) await hold.promise;
    if (down(session)) throw new Error('暂时不通');
    return { told: true };
  };
  return { hold, tell };
}
const items = (threads) => threads.map((one) => `${one}#1`);
const lettersIn = (body) => body.letters.map(({ to, items: booked }) => [to, booked]);

test('全部发给助手：一组的信还在路上，收到信的那一组已经能拿着编号写、报结果', async (t) => {
  const { hold, tell } = holding(t, ['s2']);
  const { env, id, marked, others } = await mixed(t, { tell });
  const all = [marked, ...others];
  await env.svc('POST', `/files/${id}/queue/add`, { threads: all, session: 's2' });
  const sent = sendAll(env, id);
  await waitFor(() => env.mock.told.length === 2, '两组都在送');
  await awaitBooked(env, id, marked);
  const { item } = lettersTold(env).find((one) => one.to === 's1');
  assert.equal(item, `${marked}#1`);
  const { full: [doc] } = await env.call('read', { file: BOARD, ids: ['n1'] }, 's1');
  await env.call('write', { file: BOARD, item, writes: [{ op: 'update', path: 'elements/n1', patch: { text: '留着' }, ifMatch: doc.hash }] }, 's1');
  await env.call('reply', { file: BOARD, thread: item, text: '改好了', result: 'done' }, 's1');
  assert.deepEqual(await queuedNow(env, id), others);
  hold.resolve();
  const answer = await sent;
  assert.equal(answer.status, 200);
  assert.deepEqual(lettersIn(answer.body), [['s1', items([marked])], ['s2', items(others)]]);
  assert.deepEqual([answer.body.items, answer.body.queue], [items(all), []]);
  assert.equal((await env.list(id)).find((one) => one.id === marked).agent.status, 'replied');
});

test('全部发给助手：后排的那一组先记上，回答仍按组的次序拼，队列和 rev 取最后那一次改动的', async (t) => {
  const { hold, tell } = holding(t, ['s1']);
  const { env, id, marked, others } = await mixed(t, { tell });
  const all = [marked, ...others];
  await env.svc('POST', `/files/${id}/queue/add`, { threads: all, session: 's2' });
  const sent = sendAll(env, id);
  await waitFor(() => env.mock.told.length === 2, '两组都在送');
  await awaitBooked(env, id, others[0]);
  assert.deepEqual(await queuedNow(env, id), [marked], '送到的那组已经出队');
  hold.resolve();
  const answer = await sent;
  assert.deepEqual(lettersIn(answer.body), [['s1', items([marked])], ['s2', items(others)]]);
  assert.deepEqual([answer.body.items, answer.body.letter, answer.body.queue], [items(all), answer.body.letters[0].letter, []]);
  assert.equal(answer.body.rev, (await env.svc('GET', `/files/${id}/queue`)).body.rev);
});

test('全部发给助手：一组记上了、一组还在路上时再点一下：在路上的那组不另发', async (t) => {
  const { hold, tell } = holding(t, ['s2']);
  const { env, id, marked, others } = await mixed(t, { tell });
  await env.svc('POST', `/files/${id}/queue/add`, { threads: [marked, ...others], session: 's2' });
  const first = sendAll(env, id);
  await waitFor(() => env.mock.told.length === 2, '两组都在送');
  await awaitBooked(env, id, marked);
  const second = sendAll(env, id);
  await env.svc('GET', `/files/${id}/queue`);
  hold.resolve();
  const answers = await Promise.all([first, second]);
  assert.deepEqual(answers.map((one) => one.status), [200, 200]);
  assert.deepEqual(answers[1].body.items, items(others), '后一次读到的队列里只剩它们');
  assert.equal(env.mock.told.length, 2);
  assert.equal(Object.values((await ledger(env, id)).rounds).flat().flatMap((one) => one.letters).length, 3, '三条各记一封');
});

test('全部发给助手：两组都送到、第二组写账失败：照回第一组，第二组另列、原样排着；再点只补记，两边都没多收', async (t) => {
  const { hold, tell } = holding(t, ['s2']);
  const { env, id, marked, others } = await mixed(t, { tell });
  const all = [marked, ...others];
  await env.svc('POST', `/files/${id}/queue/add`, { threads: all, session: 's2' });
  const sent = sendAll(env, id);
  await waitFor(() => env.mock.told.length === 2, '两组都在送');
  await awaitBooked(env, id, marked);
  const unlock = lockLedger(t, env, id);
  hold.resolve();
  const answer = await sent;
  unlock();
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.deepEqual([answer.body.items, lettersIn(answer.body)], [items([marked]), [['s1', items([marked])]]]);
  assert.deepEqual(answer.body.unrecorded.map(({ thread, item }) => [thread, item]), others.map((one) => [one, `${one}#1`]));
  assert.match(answer.body.unrecorded[0].message, /送达状态没能保存/);
  assert.equal(answer.body.undelivered, undefined);
  assert.deepEqual(await queuedNow(env, id), others);
  assert.deepEqual(Object.keys((await ledger(env, id)).rounds), [marked]);
  const again = await sendAll(env, id);
  assert.deepEqual([again.status, again.body.items, again.body.unrecorded], [200, items(others), undefined]);
  assert.equal(env.mock.told.length, 2, '两边都没多收一封');
  assert.deepEqual(await bookedLetters(env, id), lettersOf(env.mock.told));
  assert.deepEqual(await queuedNow(env, id), []);
});

test('全部发给助手：一组送不到、一组没记上、一组成了：三样各在各的地方；再点只重送没送到的', async (t) => {
  let down = true;
  const { hold, tell } = holding(t, ['s2'], (session) => session === 's3' && down);
  const { env, id, marked, others } = await mixed(t, { tell });
  const third = await plain(env, id, '第四句', { mark: { id: 'm3', session: 's3' } });
  const all = [marked, ...others, third];
  await env.svc('POST', `/files/${id}/queue/add`, { threads: all, session: 's2' });
  const sent = sendAll(env, id);
  await waitFor(() => env.mock.told.length === 3, '三组都在送');
  await awaitBooked(env, id, marked);
  const unlock = lockLedger(t, env, id);
  hold.resolve();
  const answer = await sent;
  unlock();
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.deepEqual(lettersIn(answer.body), [['s1', items([marked])]]);
  assert.deepEqual(answer.body.unrecorded.map((one) => one.thread), others);
  assert.deepEqual(answer.body.undelivered.map((one) => one.thread), [third]);
  assert.match(answer.body.undelivered[0].message, /暂时不通/);
  assert.deepEqual(await queuedNow(env, id), [...others, third]);
  down = false;
  const again = await sendAll(env, id);
  assert.deepEqual([again.status, again.body.items.toSorted(), again.body.undelivered, again.body.unrecorded], [200, items([...others, third]).toSorted(), undefined, undefined]);
  assert.deepEqual(env.mock.told.slice(3).map((one) => one.session), ['s3']);
  const got = env.mock.told.filter((one, n) => n >= 3 || one.session !== 's3');
  assert.deepEqual(await bookedLetters(env, id), lettersOf(got));
});

test('全部发给助手：只有一组、送到了没记上：错误上写明是哪几条，不让页面当没送到说；再点只补记', async (t) => {
  const { hold, tell } = holding(t, ['s2']);
  const { env, id, others } = await mixed(t, { tell });
  await env.svc('POST', `/files/${id}/queue/add`, { threads: others, session: 's2' });
  const go = () => env.svc('POST', `/files/${id}/queue/handout`, { threads: others, session: 's2', to: 's2' });
  const sent = go();
  await waitFor(() => env.mock.told.length === 1, '在送');
  const unlock = lockLedger(t, env, id);
  hold.resolve();
  const { body: { error } } = await sent;
  unlock();
  assert.deepEqual([error?.code, error?.undelivered, error?.unrecorded?.map((one) => one.thread)], ['internal', undefined, others]);
  assert.deepEqual([(await go()).body.items, env.mock.told.length], [items(others), 1]);
});

test('全部发给助手：一组都没记上：报没保存，账和队列一个字节不变；再点只补记、只重送没送到的', async (t) => {
  let down = true;
  const { hold, tell } = holding(t, ['s1', 's2'], (session) => session === 's3' && down);
  const { env, id, marked, others } = await mixed(t, { tell });
  const third = await plain(env, id, '第四句', { mark: { id: 'm3', session: 's3' } });
  const all = [marked, ...others, third];
  await env.svc('POST', `/files/${id}/queue/add`, { threads: all, session: 's2' });
  const before = await readFile(join(fileDir(env.state, id), 'comments.json'), 'utf8');
  const sent = sendAll(env, id);
  await waitFor(() => env.mock.told.length === 3, '三组都在送');
  const unlock = lockLedger(t, env, id);
  hold.resolve();
  const answer = await sent;
  unlock();
  assert.equal(answer.body.error?.code, 'internal', JSON.stringify(answer.body));
  assert.match(answer.body.error.message, /送达状态没能保存/);
  assert.equal(await readFile(join(fileDir(env.state, id), 'comments.json'), 'utf8'), before, '账和队列一个字节不变');
  down = false;
  const again = await sendAll(env, id);
  assert.deepEqual([again.status, again.body.items.toSorted()], [200, items(all).toSorted()]);
  assert.deepEqual(env.mock.told.slice(3).map((one) => one.session), ['s3']);
  assert.deepEqual(await bookedLetters(env, id), lettersOf(env.mock.told.filter((one, n) => n >= 3 || one.session !== 's3')), '送到过的几封一封不丢');
  assert.deepEqual(await queuedNow(env, id), []);
});
