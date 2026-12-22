// 投递期间（tell 还没返回）队列、线程被别人改了：一次交出返回后，只移出它出发时实际选中的队列项，
// 投递期间新放进去的项（哪怕是同一个线程）原样留着；账里这封信照常记。重复的撤回、放进、移出什么都不写。
// 情况表见 docs/module-api.md 第 10 节「交出」里的「投递期间队列被改」。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { baselineEnv } from './support/baseline.mjs';
import { defer, settle } from './support/items.mjs';
import { dequeue, draft, enqueue, handout, itemsOf, ledgerOf, ledgerPath, post, queueState, queued, withdraw } from './support/queue.mjs';
import { readEvents, request } from './support/mock-coda.mjs';

/** 第 `at` 次 tell 停住，等 release；`fail` 为真时放行后抛错（投递失败）。 */
async function gated(t, { at = 1, fail = false } = {}) {
  const entered = defer();
  const release = defer();
  let calls = 0;
  const env = await baselineEnv(t, {
    tell: async () => {
      calls += 1;
      if (calls === at) {
        entered.resolve();
        await release.promise;
        if (fail) throw new Error('通道断了');
      }
      return { told: true };
    },
  });
  return { env, entered: entered.promise, release: release.resolve };
}
const entryOf = async (env, thread) => (await queueState(env)).queue.find((entry) => entry.thread === thread);
const letters = async (env, round) => (await itemsOf(env)).find((one) => one.item === round)?.letters ?? [];

test('投递期间：移出再放回（同一会话）：新放回的是另一项，留在队列里；这封信照常记账，信里没有期间补的新要求（下次交出时带上）', async (t) => {
  const { env, entered, release } = await gated(t);
  const a = await draft(env, 'e3');
  await enqueue(env, [a.id], 's1');
  const first = await entryOf(env, a.id);
  const handing = handout(env);
  await entered;
  await dequeue(env, [a.id]);
  await env.comments.reply(env.id, a.id, '补一句新要求');
  await enqueue(env, [a.id], 's1');
  const again = await entryOf(env, a.id);
  assert.notEqual(again.id, first.id);
  release();
  const out = await handing;
  assert.deepEqual(out.body.items, [`${a.id}#1`]);
  assert.doesNotMatch(env.mock.told[0].text, /补一句新要求/);
  assert.deepEqual((await queueState(env)).queue.map((entry) => entry.id), [again.id], '新放进去的原样留着');
  assert.deepEqual(out.body.queue.map((entry) => entry.id), [again.id]);
  assert.deepEqual((await itemsOf(env)).map((one) => [one.item, one.state, one.letters.length]), [[`${a.id}#1`, 'delivered', 1]]);
  // 下次交出：同一轮重发（助手还没动），这回的信里有新要求。
  const next = await handout(env);
  assert.deepEqual(next.body.items, [`${a.id}#1`]);
  assert.match(env.mock.told[1].text, /补一句新要求/);
  assert.deepEqual(await queued(env), []);
  assert.equal((await letters(env, `${a.id}#1`)).length, 2);
});

test('投递期间：移出再放回（另一个会话放的）：同样留在队列里，by 是另一个会话', async (t) => {
  const { env, entered, release } = await gated(t);
  const a = await draft(env, 'e3');
  await enqueue(env, [a.id], 's1');
  const handing = handout(env);
  await entered;
  await dequeue(env, [a.id], 's2');
  await enqueue(env, [a.id], 's3');
  release();
  assert.equal((await handing).status, 200);
  assert.deepEqual((await queueState(env)).queue.map((entry) => [entry.thread, entry.by]), [[a.id, 's3']]);
});

test('投递期间：移出，没有放回：队列里没有它；这一轮照常记账（信已经送出）', async (t) => {
  const { env, entered, release } = await gated(t);
  const [a, b] = [await draft(env, 'e3'), await draft(env, 'e4')];
  await enqueue(env, [a.id, b.id]);
  const handing = handout(env);
  await entered;
  await dequeue(env, [a.id]);
  release();
  const out = await handing;
  assert.deepEqual(out.body.items, [`${a.id}#1`, `${b.id}#1`]);
  assert.deepEqual(await queued(env), []);
  assert.equal((await itemsOf(env)).length, 2);
});

test('投递期间：新放进去别的线程：留在队列里，不在这封信里，不被带走', async (t) => {
  const { env, entered, release } = await gated(t);
  const [a, b] = [await draft(env, 'e3'), await draft(env, 'e4')];
  await enqueue(env, [a.id]);
  const handing = handout(env);
  await entered;
  await enqueue(env, [b.id], 's2');
  release();
  const out = await handing;
  assert.deepEqual(out.body.items, [`${a.id}#1`]);
  assert.deepEqual(await queued(env), [b.id]);
  assert.deepEqual((await itemsOf(env)).map((one) => one.thread), [a.id]);
});

test('「发给助手」：出发时线程不在队列里，投递期间被人放进队列：返回后队列原样（那一项不是它选中的）；账里这一轮照常记', async (t) => {
  const { env, entered, release } = await gated(t);
  const a = await draft(env, 'e3');
  const sending = env.svc('POST', `/files/${env.id}/comments/send`, { thread: a.id, session: 's1' });
  await entered;
  await enqueue(env, [a.id], 's2');
  const entry = await entryOf(env, a.id);
  release();
  assert.equal((await sending).status, 200);
  assert.deepEqual((await queueState(env)).queue.map((one) => [one.id, one.by]), [[entry.id, 's2']]);
  assert.deepEqual((await itemsOf(env)).map((one) => [one.item, one.state]), [[`${a.id}#1`, 'delivered']]);
});

test('「发给助手」：出发时线程在队列里：返回后那一项移出；期间移出再放回的新项留着', async (t) => {
  const { env, entered, release } = await gated(t);
  const [a, b] = [await draft(env, 'e3'), await draft(env, 'e4')];
  await enqueue(env, [a.id, b.id]);
  const sendingA = env.svc('POST', `/files/${env.id}/comments/send`, { thread: a.id, session: 's1' });
  await entered;
  await dequeue(env, [b.id]);
  await enqueue(env, [b.id]);
  const keep = await entryOf(env, b.id);
  release();
  await sendingA;
  assert.deepEqual((await queueState(env)).queue.map((entry) => [entry.thread, entry.id]), [[b.id, keep.id]], 'a 的项被移出，b 的新项原样');
});

test('投递期间同一个线程被另一次交出选中（交给另一个会话）：两封信记在同一轮里，队列里这一项移出一次，不多删', async (t) => {
  const { env, entered, release } = await gated(t);
  const [a, b] = [await draft(env, 'e3'), await draft(env, 'e4')];
  await enqueue(env, [a.id, b.id]);
  const first = handout(env, { threads: [a.id], to: 's1' });
  await entered;
  const second = await handout(env, { threads: [a.id], to: 's2' }); // 第 2 次 tell 不停：先落账
  assert.equal(second.status, 200);
  assert.deepEqual(await queued(env), [b.id], '第二次交出移出了 a，b 还在');
  release();
  const out = await first;
  assert.equal(out.status, 200);
  assert.deepEqual(out.body.items, [`${a.id}#1`]);
  assert.deepEqual(await queued(env), [b.id]);
  assert.deepEqual((await letters(env, `${a.id}#1`)).map((one) => one.to).sort(), ['s1', 's2']);
  assert.equal((await itemsOf(env)).length, 1);
});

test('投递期间同一个线程被「发给助手」抢先发出：交出返回后记进同一轮，队列不动（那一项已经被抢先的移出了）', async (t) => {
  const { env, entered, release } = await gated(t);
  const a = await draft(env, 'e3');
  await enqueue(env, [a.id]);
  const handing = handout(env);
  await entered;
  await env.comments.send(env.id, a.id, { session: 's1', to: 's2' });
  assert.deepEqual(await queued(env), []);
  release();
  assert.equal((await handing).status, 200);
  assert.deepEqual(await queued(env), []);
  assert.equal((await letters(env, `${a.id}#1`)).length, 2);
});

test('投递期间线程被追加了新的人的批注（出发时在队列里）：这一轮照常记账，队列项留着（信里没有新要求，下次交出带上）；助手的回复不算新要求', async (t) => {
  const { env, entered, release } = await gated(t);
  const [a, b] = [await draft(env, 'e3'), await draft(env, 'e4')];
  await enqueue(env, [a.id, b.id]);
  const before = await queueState(env);
  const handing = handout(env);
  await entered;
  await env.comments.reply(env.id, a.id, '又想到一点');
  await env.comments.agentReply(env.id, b.id, '助手的话');
  release();
  const out = await handing;
  assert.deepEqual(out.body.items, [`${a.id}#1`, `${b.id}#1`]);
  assert.deepEqual((await queueState(env)).queue.map((entry) => entry.id), [before.queue[0].id], 'a 的项留着，原来的那一项；b 的项移出了');
  assert.deepEqual((await itemsOf(env)).map((one) => one.state), ['delivered', 'delivered']);
});

test('投递失败：期间队列怎么被改都原样保留（含期间新放进去的），没有轮次，批注账里的轮次和线程一个没变', async (t) => {
  const { env, entered, release } = await gated(t, { fail: true });
  const [a, b] = [await draft(env, 'e3'), await draft(env, 'e4')];
  await enqueue(env, [a.id]);
  const handing = handout(env);
  await entered;
  await enqueue(env, [b.id]);
  const during = await readFile(ledgerPath(env), 'utf8');
  release();
  assert.equal((await handing).body.error.code, 'unavailable');
  assert.equal(await readFile(ledgerPath(env), 'utf8'), during, '批注账原样（送达日志另记，不在账里）');
  assert.deepEqual(await queued(env), [a.id, b.id]);
  assert.equal((await ledgerOf(env)).rounds, undefined);
});

// ---- 什么都没改的操作什么都不写 ----

test('重复撤回：不写盘、不涨 rev、不推事件；两个并发的撤回只有一次改动，返回的 rev 相同', async (t) => {
  const env = await baselineEnv(t);
  const controller = new AbortController();
  const stream = readEvents(await request(env.handler, 'GET', `/files/${env.id}/events`, undefined, { signal: controller.signal }), controller);
  t.after(() => stream.close());
  const a = await draft(env, 'e3');
  await enqueue(env, [a.id]);
  await handout(env);
  const [one, two] = await Promise.all([withdraw(env, `${a.id}#1`, 's1'), withdraw(env, `${a.id}#1`, 's2')]);
  assert.deepEqual([one.status, two.status, one.body.rev === two.body.rev], [200, 200, true]);
  assert.equal(one.body.item.withdrawnBy, two.body.item.withdrawnBy, '两个回答说的是同一次撤回');
  await settle();
  const file = await readFile(ledgerPath(env), 'utf8');
  const rev = (await ledgerOf(env)).rev;
  const events = stream.events.length;
  const third = await withdraw(env, `${a.id}#1`, 's3');
  await settle();
  assert.equal(third.status, 200);
  assert.deepEqual([third.body.rev, third.body.item.withdrawnBy], [rev, one.body.item.withdrawnBy]);
  assert.equal(await readFile(ledgerPath(env), 'utf8'), file, '账一个字节没变');
  assert.equal((await ledgerOf(env)).rev, rev);
  assert.equal(stream.events.length, events, '没有事件');
  // 撤回只涨了一次 rev、推了一轮事件：并发的两个撤回之间，queue 事件只有一条。
  assert.equal(stream.events.filter((event) => event.type === 'queue' && event.rev === rev).length, 1);
});

test('放进已经在队列里的、移出不在队列里的：同样什么都不写；真有改动时涨 rev、回答的 rev 是新的', async (t) => {
  const env = await baselineEnv(t);
  const a = await draft(env, 'e3');
  const added = await enqueue(env, [a.id]);
  const file = await readFile(ledgerPath(env), 'utf8');
  const again = await enqueue(env, [a.id], 's2');
  assert.equal(again.body.rev, added.body.rev);
  assert.equal(await readFile(ledgerPath(env), 'utf8'), file);
  const removed = await dequeue(env, [a.id]);
  assert.equal(removed.body.rev, added.body.rev + 1);
  const gone = await dequeue(env, [a.id]);
  assert.equal(gone.body.rev, removed.body.rev);
  assert.equal((await ledgerOf(env)).rev, removed.body.rev);
  assert.ok(post);
});

test('已关闭线程上的条目：可以撤回，这一轮记为已撤回，线程不进队列；重新打开后也不自己回到队列，要人再放', async (t) => {
  const env = await baselineEnv(t);
  const a = await draft(env, 'e3');
  await enqueue(env, [a.id]);
  await handout(env);
  await env.comments.setResolved(env.id, a.id, true);
  const out = await withdraw(env, `${a.id}#1`);
  assert.equal(out.status, 200);
  assert.equal(out.body.item.state, 'withdrawn');
  assert.deepEqual(out.body.queue, []);
  assert.deepEqual((await queueState(env)).threads[a.id].state, 'closed');
  await env.comments.setResolved(env.id, a.id, false);
  const state = await queueState(env);
  assert.deepEqual([state.queue, state.threads[a.id].state, state.threads[a.id].queued], [[], 'draft', false]);
  assert.equal((await enqueue(env, [a.id])).status, 200, '要人再放');
  assert.deepEqual(await queued(env), [a.id]);
});
