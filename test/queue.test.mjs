// 待交队列（docs/module-api.md 第 10 节「待交队列」）：放进队列、移出、交出（一封多条的信）、读队列和事件、谁可以做什么集中在一个函数里、身份。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createComments } from '../plugin/lib/comments.mjs';
import { mayDo } from '../plugin/lib/items.mjs';
import { baselineEnv } from './support/baseline.mjs';
import { lettersTold, writeText } from './support/items.mjs';
import { dequeue, draft, enqueue, handout, itemsOf, ledgerOf, post, queueState, queued } from './support/queue.mjs';
import { readEvents, request } from './support/mock-coda.mjs';

const code = (answer) => answer.body.error?.code;

test('放进队列：按给的顺序排队尾，重复的只放一次，已在队列里的原位不动；回答是队列，每项记下谁放进来的、谁写的', async (t) => {
  const env = await baselineEnv(t);
  const [a, b, c] = [await draft(env, 'e3', { session: 's2' }), await draft(env, 'e4'), await draft(env, 'e5')];
  const first = await enqueue(env, [b.id, a.id, b.id], 's3');
  assert.equal(first.status, 200);
  assert.deepEqual(first.body.queue.map(({ thread, position, by, writer }) => [thread, position, by, writer]), [[b.id, 1, 's3', 's1'], [a.id, 2, 's3', 's2']]);
  assert.ok(Date.parse(first.body.queue[0].at));
  const second = await enqueue(env, [c.id, b.id], 's1');
  assert.deepEqual(second.body.queue.map((entry) => [entry.thread, entry.by]), [[b.id, 's3'], [a.id, 's3'], [c.id, 's1']], '已在队列里的原位、原来的人');
  assert.ok(second.body.rev > first.body.rev);
  assert.deepEqual((await dequeue(env, [a.id, 'not-in-queue'])).body.queue.map((entry) => entry.thread), [b.id, c.id], '移出：不在队列里的跳过，其余顺延');
  assert.deepEqual(await queued(env), [b.id, c.id]);
});

test('放进队列：全有或全无——线程不存在报 not_found，线程已关闭报 conflict，缺会话或没给线程报 invalid；失败时队列和账都不动', async (t) => {
  const env = await baselineEnv(t);
  const [a, b] = [await draft(env, 'e3'), await draft(env, 'e4')];
  await env.comments.setResolved(env.id, b.id, true);
  const before = await readFile(join(env.state, 'files', env.id, 'comments.json'), 'utf8');
  assert.equal(code(await enqueue(env, [a.id, 't-gone'])), 'not_found');
  const closed = await enqueue(env, [a.id, b.id]);
  assert.equal(code(closed), 'conflict');
  assert.match(closed.body.error.message, /已经关闭/);
  assert.equal(code(await post(env, 'queue/add', { threads: [a.id] })), 'invalid');
  assert.equal(code(await post(env, 'queue/add', { session: 's1' })), 'invalid');
  assert.equal(code(await post(env, 'queue/add', { session: 's1', threads: [] })), 'invalid');
  assert.equal(await readFile(join(env.state, 'files', env.id, 'comments.json'), 'utf8'), before, '一次都没有落盘');
  assert.equal((await enqueue(env, [a.id])).status, 200);
});

test('读队列：每个线程在哪一站（草稿、待交、已交出、处理中、已关闭），待交的带位置，最近一轮的状态另给；有没结束的一轮又在队列里时两样都看得到', async (t) => {
  const env = await baselineEnv(t);
  const [a, b, c, d] = [await draft(env, 'e3'), await draft(env, 'e4'), await draft(env, 'e5'), await draft(env, 'e8')];
  await env.comments.setResolved(env.id, d.id, true);
  let state = await queueState(env);
  assert.deepEqual(Object.fromEntries(Object.entries(state.threads).map(([id, one]) => [id, one.state])), { [a.id]: 'draft', [b.id]: 'draft', [c.id]: 'draft', [d.id]: 'closed' });
  await enqueue(env, [b.id, a.id]);
  await handout(env, { threads: [b.id] });
  await writeText(env, '开始', { item: `${b.id}#1`, elem: 'e4' });
  await enqueue(env, [c.id, b.id, a.id]); // b 追问：已经有一轮在处理中，又排进了队列
  state = await queueState(env);
  assert.deepEqual(Object.entries(state.threads).map(([id, one]) => [id, one.state, one.queued, one.position]), [
    [a.id, 'queued', true, 1], [b.id, 'processing', true, 3], [c.id, 'queued', true, 2], [d.id, 'closed', false, null],
  ]);
  assert.deepEqual(state.threads[b.id].round, { item: `${b.id}#1`, state: 'processing' }, '没结束的一轮');
  assert.deepEqual(state.threads[a.id].round, null);
  assert.deepEqual(state.threads[b.id].last, { item: `${b.id}#1`, state: 'processing' });
  assert.deepEqual(state.queue.map((entry) => entry.thread), [a.id, c.id, b.id]);
  assert.equal(state.rev, (await env.comments.list(env.id)).rev, '队列和线程是同一个账、同一个 rev');
});

test('交出整个队列：一封信、一次知会，条目按队列顺序，每条一轮；线程移出队列、agent 状态是已交出；回答 { letter, items, skipped, rev, queue }', async (t) => {
  const env = await baselineEnv(t);
  const [a, b, c] = [await draft(env, 'e3'), await draft(env, 'e4'), await draft(env, 'e5')];
  await enqueue(env, [c.id, a.id, b.id]);
  const out = await handout(env, { to: 's2' });
  assert.equal(out.status, 200);
  assert.match(out.body.letter, /^l-[0-9a-f]{12}$/);
  assert.deepEqual(out.body.items, [`${c.id}#1`, `${a.id}#1`, `${b.id}#1`]);
  assert.deepEqual([out.body.skipped, out.body.queue], [[], []]);
  assert.equal(env.mock.told.length, 1, '一封信，一次知会');
  const { session, text } = env.mock.told[0];
  assert.equal(session, 's2');
  assert.match(text, new RegExp(`^信：${out.body.letter}，共 3 条。$`, 'm'));
  assert.deepEqual([...text.matchAll(/^条目：(.*)$/gm)].map((m) => m[1]), out.body.items);
  assert.deepEqual([...text.matchAll(/^第 (\d) 条$/gm)].map((m) => m[1]), ['1', '2', '3']);
  assert.match(text, /^5\. 按信里的顺序一条一条处理。写入被拒绝、说这一条已被撤回/m);
  assert.ok(text.length <= 4000);
  // /items 按线程出现的先后列，信里的顺序是队列的顺序；每条都是第 1 轮、已交出、同一封信。
  assert.deepEqual((await itemsOf(env)).map((one) => [one.item, one.state, one.letter, one.from, one.to]), [a, b, c].map((one) => [`${one.id}#1`, 'delivered', out.body.letter, 's1', 's2']));
  const threads = (await env.comments.list(env.id)).threads;
  assert.deepEqual(threads.map((one) => one.agent), [{ status: 'delivered' }, { status: 'delivered' }, { status: 'delivered' }]);
  assert.deepEqual(await queued(env), []);
  assert.deepEqual(lettersTold(env).map((one) => one.to), ['s2']);
});

test('交出一个子集：按队列顺序（不按请求里的顺序），没点名的留在队列里；点名的不在队列里（没放进来、已关闭）报 invalid，不存在报 not_found，什么都不发', async (t) => {
  const env = await baselineEnv(t);
  const [a, b, c, d] = [await draft(env, 'e3'), await draft(env, 'e4'), await draft(env, 'e5'), await draft(env, 'e8')];
  await enqueue(env, [a.id, b.id, c.id]);
  assert.equal(code(await handout(env, { threads: [d.id] })), 'invalid');
  assert.equal(code(await handout(env, { threads: [a.id, 't-gone'] })), 'not_found');
  assert.equal(env.mock.told.length, 0);
  const out = await handout(env, { threads: [c.id, a.id] });
  assert.deepEqual(out.body.items, [`${a.id}#1`, `${c.id}#1`]);
  assert.deepEqual(out.body.queue.map((entry) => [entry.thread, entry.position]), [[b.id, 1]], '剩下的顺延');
  assert.deepEqual(await queued(env), [b.id]);
  assert.equal(code(await handout(env, { threads: [a.id] })), 'invalid', '已经交出的不在队列里了');
  await handout(env);
  assert.equal(code(await handout(env)), 'invalid', '队列空了');
  assert.match((await handout(env)).body.error.message, /队列是空的/);
});

test('交出时每个线程记一行投递（送达状态按线程取）；一个线程的信也还是一行，和「发给助手」一样', async (t) => {
  const env = await baselineEnv(t);
  const [a, b] = [await draft(env, 'e3'), await draft(env, 'e4')];
  await enqueue(env, [a.id, b.id]);
  const out = await handout(env);
  const latest = (await env.svc('GET', `/files/${env.id}/deliveries`)).body;
  assert.deepEqual(Object.keys(latest.threads).sort(), [a.id, b.id].sort());
  for (const id of [a.id, b.id]) assert.deepEqual([latest.threads[id].result, latest.threads[id].to, latest.threads[id].kind, latest.threads[id].by], ['told', 's1', 'comment', { actor: 'person', session: 's1' }]);
  assert.notEqual(latest.threads[a.id].id, latest.threads[b.id].id);
  assert.equal(latest.threads[a.id].chars, env.mock.told[0].text.length);
  assert.ok(out.body.letter);
});

test('事件：只动队列的操作（放进、移出）只推 queue 事件，不推 comments；交出推 comments、deliveries、queue；「发给助手」不碰队列就不推 queue', async (t) => {
  const env = await baselineEnv(t);
  const controller = new AbortController();
  const stream = readEvents(await request(env.handler, 'GET', `/files/${env.id}/events`, undefined, { signal: controller.signal }), controller);
  t.after(() => stream.close());
  const types = async (run) => {
    const from = stream.events.length;
    await run();
    await new Promise((done) => setTimeout(done, 80));
    return stream.events.slice(from).map((event) => event.type);
  };
  const a = await draft(env, 'e3');
  const b = await draft(env, 'e4');
  assert.deepEqual(await types(() => enqueue(env, [a.id])), ['queue']);
  assert.deepEqual(await types(() => enqueue(env, [a.id])), [], '没变化不推');
  assert.deepEqual(await types(() => dequeue(env, [a.id])), ['queue']);
  await enqueue(env, [a.id]);
  const out = await types(() => handout(env));
  assert.deepEqual([...new Set(out)].sort(), ['comments', 'deliveries', 'queue']);
  const sent = await types(() => env.svc('POST', `/files/${env.id}/comments/send`, { thread: b.id, session: 's1' }));
  assert.deepEqual([...new Set(sent)].sort(), ['comments', 'deliveries'], '没用过队列的路径，事件和以前一样');
  const revs = stream.events.filter((event) => event.type === 'queue').map((event) => event.rev);
  assert.deepEqual(revs, [...revs].sort((x, y) => x - y));
});

test('谁可以做什么集中在 mayDo 一个函数里：放进、移出、交出、「发给助手」、撤回都问它，换成拒绝的函数它们就都报 forbidden，什么都不改不发；现在的答案是谁都可以', async (t) => {
  assert.equal(mayDo('enqueue', { session: 's9' }, {}), true);
  const env = await baselineEnv(t);
  const [a, b, c] = [await draft(env, 'e3'), await draft(env, 'e4'), await draft(env, 'e5')];
  await enqueue(env, [a.id]);
  await handout(env); // a 已交出，可以撤回
  await enqueue(env, [b.id]);
  const asked = [];
  const strict = createComments({ host: env.mock.host, state: env.state, buffer: env.buffer, permit: (action, who) => { asked.push([action, who.session]); return false; } });
  const before = await readFile(join(env.state, 'files', env.id, 'comments.json'), 'utf8');
  const told = env.mock.told.length;
  const refused = (run) => assert.rejects(run(), { code: 'forbidden' });
  await refused(() => strict.enqueue(env.id, { session: 's2', threads: [c.id] }));
  await refused(() => strict.dequeue(env.id, { session: 's2', threads: [b.id] }));
  await refused(() => strict.handout(env.id, { session: 's2', threads: [b.id] }));
  await refused(() => strict.send(env.id, c.id, { session: 's2' }));
  await refused(() => strict.withdraw(env.id, { session: 's2', item: `${a.id}#1` }));
  assert.equal(await readFile(join(env.state, 'files', env.id, 'comments.json'), 'utf8'), before, '什么都没改');
  assert.equal(env.mock.told.length, told, '什么都没发');
  assert.deepEqual(asked.map(([action]) => action), ['enqueue', 'dequeue', 'handout', 'handout', 'withdraw']);
  assert.ok(asked.every(([, who]) => who === 's2'), '问的是请求自报的会话');
});

test('身份：人这一侧的请求只带视图所在的会话（body.session），队列里记「谁放进来的」，线程记「谁写的」（创建它的请求带的会话）；会话是信的收件人，不给 to 就是发起请求的会话；谁都可以交出', async (t) => {
  const env = await baselineEnv(t);
  const a = await draft(env, 'e3', { session: 's2' });
  const direct = await env.comments.create(env.id, { anchor: '', label: '直接调用', text: '没有会话' });
  assert.equal(Object.hasOwn((await ledgerOf(env)).writers, direct.id), false, '没带会话就不记');
  assert.equal((await ledgerOf(env)).writers[a.id], 's2');
  await enqueue(env, [a.id, direct.id], 's3');
  const state = await queueState(env);
  assert.deepEqual(state.queue.map((entry) => [entry.by, entry.writer]), [['s3', 's2'], ['s3', null]]);
  assert.deepEqual(Object.keys(a).sort(), ['anchor', 'id', 'label', 'location', 'messages', 'status'], '线程对象的形状不变，写者不在里面');
  const out = await handout(env, { session: 's1' }); // 第三个人交出，不是写的人，也不是放进队列的人
  assert.equal(out.status, 200);
  assert.deepEqual((await itemsOf(env)).map((one) => [one.from, one.to]), [['s1', 's1'], ['s1', 's1']], '不给 to：收件人是发起请求的会话');
  assert.equal(env.mock.told[0].session, 's1');
  assert.equal(code(await handout(env, { session: '' })), 'invalid');
  await enqueue(env, [a.id], 's3');
  await handout(env, { session: 's1', to: 's2' });
  assert.equal(env.mock.told.at(-1).session, 's2', '会话是收件人：交给 s2');
});

test('删除和关闭：线程被删时一起移出队列、写者一起删；被人或助手关闭时移出队列，重新打开后是草稿，不会自己回到队列', async (t) => {
  const env = await baselineEnv(t);
  const [a, b, c] = [await draft(env, 'e3'), await draft(env, 'e4'), await draft(env, 'e5')];
  await enqueue(env, [a.id, b.id, c.id]);
  await env.comments.remove(env.id, a.id);
  await env.comments.setResolved(env.id, b.id, true);
  assert.deepEqual(await queued(env), [c.id]);
  assert.equal(Object.hasOwn((await ledgerOf(env)).writers, a.id), false);
  await env.comments.setResolved(env.id, b.id, false);
  assert.deepEqual([await queued(env), (await queueState(env)).threads[b.id].state], [[c.id], 'draft']);
  await handout(env);
  await enqueue(env, [b.id, c.id]);
  await env.comments.agentResolve(env.id, c.id, null);
  assert.deepEqual(await queued(env), [b.id], '助手关闭线程同样移出队列');
  await env.comments.remove(env.id, b.id, (await env.comments.thread(env.id, b.id)).messages[0].id);
  assert.deepEqual(await queued(env), [b.id], '只删一条批注不影响队列');
});
