// 撤回（docs/module-api.md 第 10 节「待交队列」的「撤回」）和再次交出、多条的信里一条被撤回、撤回与助手第一笔写入的并发。
// 场景 1～5 的规则和测试名对照写在 docs/module-api.md 的「场景」表里。
import assert from 'node:assert/strict';
import test from 'node:test';
import { baselineEnv } from './support/baseline.mjs';
import { FILE } from './support/env.mjs';
import { assertShape, defer, lettersTold, report, settle, versionsOf, writeText } from './support/items.mjs';
import { draft, enqueue, handout, itemOf, itemsOf, queueState, queued, withdraw } from './support/queue.mjs';

const code = (answer) => answer.body.error?.code;
/** 草稿放进队列并交出（整个队列）给 to，回答信的回答。 */
async function deliver(env, ids, to = 's1') {
  await enqueue(env, ids);
  return (await handout(env, { to })).body;
}
const threadOf = async (env, id) => (await env.comments.list(env.id)).threads.find((one) => one.id === id);
const doc = async (env, elem) => (await env.call('read', { file: FILE, ids: [elem] })).full[0];

test('撤回：只有已交出、没有任何版本归属到它的条目能撤；成功后这一轮结束（已撤回，记下谁撤的），线程回到队尾，agent 状态不再是已交出', async (t) => {
  const env = await baselineEnv(t);
  const [a, b] = [await draft(env, 'e3'), await draft(env, 'e4')];
  await deliver(env, [a.id]);
  await enqueue(env, [b.id], 's2');
  const out = await withdraw(env, `${a.id}#1`, 's3');
  assert.equal(out.status, 200);
  assertShape(out.body.item, { item: `${a.id}#1`, state: 'withdrawn', withdrawnBy: 's3', inferred: false, reason: null, startedAt: null, versionPoint: null });
  assert.ok(Date.parse(out.body.item.endedAt));
  assert.deepEqual(out.body.queue.map((entry) => [entry.thread, entry.by]), [[b.id, 's2'], [a.id, 's3']], '回到队尾，记的是撤回的人');
  assert.equal((await threadOf(env, a.id)).agent, undefined);
  assertShape(await itemOf(env, `${a.id}#1`), { state: 'withdrawn', withdrawnBy: 's3' });
  const stage = (await queueState(env)).threads[a.id];
  assert.deepEqual([stage.state, stage.queued, stage.position, stage.last], ['queued', true, 2, { item: `${a.id}#1`, state: 'withdrawn' }]);
  assert.equal(code(await withdraw(env, 't-gone#1')), 'not_found');
  assert.equal(code(await withdraw(env, `${a.id}#9`)), 'not_found');
  assert.equal(code(await withdraw(env, a.id)), 'invalid', '要写完整的条目编号');
  assert.equal(code(await withdraw(env, `${a.id}#1`, '')), 'invalid');
  const again = await withdraw(env, `${a.id}#1`, 's1');
  assert.equal(again.status, 200, '再撤回一次：什么都不动，照常回答');
  assertShape(again.body.item, { state: 'withdrawn', withdrawnBy: 's3' });
  assert.deepEqual(await queued(env), [b.id, a.id]);
});

test('撤回被拒：助手已经开始（有版本归属到它）、这一轮已经结束；但没有产生版本的写入（原值 update、ifMatch 对不上）不算开始', async (t) => {
  const env = await baselineEnv(t);
  const [a, b, c] = [await draft(env, 'e3'), await draft(env, 'e4'), await draft(env, 'e5')];
  await deliver(env, [a.id, b.id, c.id]);
  // a：产生了版本。
  await writeText(env, '真改了', { item: `${a.id}#1` });
  const started = await withdraw(env, `${a.id}#1`);
  assert.equal(code(started), 'already_started');
  assert.match(started.body.error.message, /已经开始处理/);
  assertShape(await itemOf(env, `${a.id}#1`), { state: 'processing' });
  // b：原值 update（接受、返回，但不产生版本）和 ifMatch 对不上的写入（整批没写）。
  const e4 = await doc(env, 'e4');
  const noop = await env.call('write', { file: FILE, item: `${b.id}#1`, writes: [{ op: 'update', path: 'elements/e4', patch: { text: e4.data.text }, ifMatch: e4.hash }] });
  assert.equal(noop.written, true);
  const stale = await env.call('write', { file: FILE, item: `${b.id}#1`, writes: [{ op: 'update', path: 'elements/e4', patch: { text: 'x' }, ifMatch: '0'.repeat(64) }] });
  assert.equal(stale.written, false);
  assert.equal((await versionsOf(env)).filter((line) => line.item === `${b.id}#1`).length, 0);
  assert.equal((await withdraw(env, `${b.id}#1`)).status, 200, '没有版本归属到它：还能撤回');
  // c：已经结束的撤不了。
  await report(env, `${c.id}#1`, 'done');
  assert.equal(code(await withdraw(env, `${c.id}#1`)), 'already_started');
  assertShape(await itemOf(env, `${c.id}#1`), { state: 'done' });
});

test('撤回读不到版本记录：拒绝（log_failed），不把读不到当作没开始；这一轮原样', async (t) => {
  const env = await baselineEnv(t);
  const a = await draft(env, 'e3');
  await deliver(env, [a.id]);
  const real = env.buffer.itemVersions;
  env.buffer.itemVersions = async () => { throw Object.assign(new Error('读不了'), { code: 'log_failed' }); };
  assert.equal(code(await withdraw(env, `${a.id}#1`)), 'log_failed');
  env.buffer.itemVersions = real;
  assertShape(await itemOf(env, `${a.id}#1`), { state: 'delivered' });
  assert.equal((await withdraw(env, `${a.id}#1`)).status, 200);
});

test('线程已经关闭时撤回：这一轮照常结束，但线程不回队列；线程已经在队列里（追问排着）时原位不动', async (t) => {
  const env = await baselineEnv(t);
  const [a, b, c] = [await draft(env, 'e3'), await draft(env, 'e4'), await draft(env, 'e5')];
  await deliver(env, [a.id, b.id]);
  await env.comments.setResolved(env.id, a.id, true); // 人关闭线程不动条目
  assertShape(await itemOf(env, `${a.id}#1`), { state: 'delivered' });
  await enqueue(env, [c.id, b.id]); // b 在已交出之后又排进队列
  const closed = await withdraw(env, `${a.id}#1`);
  assert.equal(closed.status, 200);
  assert.deepEqual(closed.body.queue.map((entry) => entry.thread), [c.id, b.id], 'a 已关闭，不进队列');
  const queuedAlready = await withdraw(env, `${b.id}#1`);
  assert.deepEqual(queuedAlready.body.queue.map((entry) => entry.thread), [c.id, b.id], 'b 已经在队列里：不重复、不挪位置');
});

test('场景 3：撤回 → 放回队列 → 再交出：新开一轮，轮次接着加（#2），不重用 #1；持有旧信的助手带 #1 来写入整批被拒，没写任何东西，错误信息告诉它怎么办；带 #2 照常', async (t) => {
  const env = await baselineEnv(t);
  const a = await draft(env, 'e3');
  const first = await deliver(env, [a.id]);
  await withdraw(env, `${a.id}#1`);
  // 撤回之后、再交出之前：旧信的持有者写入，只给线程编号也拒绝（最近一轮就是被撤回的这一轮）。
  const version = (await env.buffer.snapshot(env.id)).version;
  await assert.rejects(writeText(env, '旧信', { item: `${a.id}#1` }), (error) => error.code === 'withdrawn' && /条目 .*#1 已被人撤回，这一条不要处理.*继续处理下一条/.test(error.message));
  await assert.rejects(writeText(env, '旧信', { item: a.id }), { code: 'withdrawn' });
  assert.equal((await env.buffer.snapshot(env.id)).version, version, '什么都没写');
  // 再交出：线程在队列里（撤回放回去的），整个队列交出。
  const second = (await handout(env, { to: 's2' })).body;
  assert.deepEqual([first.items, second.items], [[`${a.id}#1`], [`${a.id}#2`]]);
  assert.deepEqual((await itemsOf(env)).map((one) => [one.item, one.state]), [[`${a.id}#1`, 'withdrawn'], [`${a.id}#2`, 'delivered']]);
  assert.deepEqual(lettersTold(env).at(-1).items, [`${a.id}#2`]);
  assert.deepEqual(await queued(env), []);
  // 持有旧信的助手：带旧编号写入仍然被拒（#2 已经存在也一样），整批没写。
  await assert.rejects(writeText(env, '旧信又来', { item: `${a.id}#1`, session: 's1' }), { code: 'withdrawn' });
  assert.equal((await env.buffer.snapshot(env.id)).version, version);
  // 新信：#2 照常写入；只给线程编号归到当前没结束的 #2。
  assert.equal((await writeText(env, '新信', { item: `${a.id}#2`, session: 's2' })).item, `${a.id}#2`);
  assert.equal((await writeText(env, '新信二', { item: a.id, session: 's2' })).item, `${a.id}#2`);
  assertShape(await itemOf(env, `${a.id}#2`), { state: 'processing' });
  assertShape(await itemOf(env, `${a.id}#1`), { state: 'withdrawn', startedAt: null, versionPoint: null });
  // 旧编号的回报：回复照记，结果不登记，状态不变，说明里写明怎么做。
  const reply = await report(env, `${a.id}#1`, 'done', { text: '旧信的回报' });
  assert.match(reply.notice, /已被人撤回.*回复已记下，结果没有记，状态不变.*继续处理下一条/);
  assert.equal((await threadOf(env, a.id)).messages.at(-1).text, '旧信的回报');
  assertShape(await itemOf(env, `${a.id}#1`), { state: 'withdrawn', reason: null, inferred: false });
  // 再撤回 #2 不可能（已经开始）；#2 之后再来一轮是 #3。
  assert.equal(code(await withdraw(env, `${a.id}#2`)), 'already_started');
});

test('撤回之后再次交出：新开的一轮编号取账上最大的轮次加一（不重用被撤回的），轮次一路接着加：#1 撤回 → #2 撤回 → #3', async (t) => {
  const env = await baselineEnv(t);
  const a = await draft(env, 'e3');
  await deliver(env, [a.id]);
  await withdraw(env, `${a.id}#1`);
  await handout(env);
  await withdraw(env, `${a.id}#2`);
  const third = (await handout(env)).body;
  assert.deepEqual(third.items, [`${a.id}#3`]);
  assert.deepEqual((await itemsOf(env)).map((one) => one.state), ['withdrawn', 'withdrawn', 'delivered']);
});

test('场景 4：一封三条的信，其中一条被撤回：另外两条不受影响（状态、信、写入）；助手按信的顺序处理到被撤回的那条，写入被拒、回报只记回复，继续下一条', async (t) => {
  const env = await baselineEnv(t);
  const [a, b, c] = [await draft(env, 'e3'), await draft(env, 'e4'), await draft(env, 'e5')];
  const letter = (await deliver(env, [a.id, b.id, c.id])).letter;
  const before = await itemsOf(env);
  await withdraw(env, `${b.id}#1`);
  const after = await itemsOf(env);
  assert.deepEqual(after.filter((one) => one.thread !== b.id), before.filter((one) => one.thread !== b.id), '另外两条一个字段都没变');
  assertShape(after.find((one) => one.thread === b.id), { state: 'withdrawn', letter });
  assert.deepEqual(await queued(env), [b.id], '只有被撤回的这条回到队列');
  // 助手处理：第 1 条。
  assert.equal((await writeText(env, '一', { item: `${a.id}#1`, elem: 'e3' })).item, `${a.id}#1`);
  await report(env, `${a.id}#1`, 'done');
  // 第 2 条被撤回：写入被拒，信息让它继续下一条；回报只记回复。
  await assert.rejects(writeText(env, '二', { item: `${b.id}#1`, elem: 'e4' }), (error) => error.code === 'withdrawn' && error.message.includes(`${b.id}#1`) && error.message.includes('继续处理下一条'));
  const note = await report(env, `${b.id}#1`, 'failed', { text: '做不了' });
  assert.match(note.notice, /已被人撤回/);
  // 第 3 条照常。
  assert.equal((await writeText(env, '三', { item: `${c.id}#1`, elem: 'e5' })).item, `${c.id}#1`);
  await report(env, `${c.id}#1`, 'done');
  assert.deepEqual((await itemsOf(env)).map((one) => one.state), ['done', 'withdrawn', 'done']);
  assert.deepEqual((await versionsOf(env)).filter((line) => line.item).map((line) => line.item).sort(), [`${a.id}#1`, `${c.id}#1`].sort());
});

test('场景 1：线程的第一封信已交出、助手还没动，又说了话再交给同一个会话：不新开一轮，沿用这一轮（#1），两封信都记在它的信里，基准版本不变；收件人带 #1 写入照常', async (t) => {
  const env = await baselineEnv(t);
  const a = await draft(env, 'e3');
  const first = await deliver(env, [a.id]);
  const [round] = await itemsOf(env);
  await env.comments.reply(env.id, a.id, '再深一点');
  await enqueue(env, [a.id]); // 线程有没结束的一轮，也能再排进队列
  assert.equal((await queueState(env)).threads[a.id].state, 'delivered');
  assert.equal((await queueState(env)).threads[a.id].queued, true);
  const second = (await handout(env)).body;
  assert.deepEqual([first.items, second.items], [[`${a.id}#1`], [`${a.id}#1`]], '信里写的是同一个编号');
  assert.notEqual(first.letter, second.letter);
  const items = await itemsOf(env);
  assert.equal(items.length, 1);
  assert.deepEqual(items[0].letters.map((one) => [one.letter, one.to]), [[first.letter, 's1'], [second.letter, 's1']]);
  assert.deepEqual([items[0].base, items[0].state, items[0].letter], [round.base, 'delivered', second.letter]);
  assert.deepEqual(lettersTold(env).map((one) => one.items), [[`${a.id}#1`], [`${a.id}#1`]]);
  assert.deepEqual(await queued(env), []);
  // 和「发给助手」重发一样：第三封也只是记进同一轮。
  await env.comments.reply(env.id, a.id, '还差一点');
  await env.comments.send(env.id, a.id, { session: 's1' });
  assert.equal((await itemsOf(env))[0].letters.length, 3);
  assert.equal((await writeText(env, '收到', { item: `${a.id}#1` })).item, `${a.id}#1`);
  assertShape((await itemsOf(env))[0], { state: 'processing' });
});

test('场景 2：第二次交给另一个会话：同一轮的两封信，收件人是 s1、s2；s2 带完整编号、s1 只带线程编号写入都归到这一轮；不带编号时两个收件会话都能推断，没收到信的不行；回报的规则按收件会话和完整编号分开', async (t) => {
  const env = await baselineEnv(t);
  const a = await draft(env, 'e3');
  await deliver(env, [a.id], 's1');
  await deliver(env, [a.id], 's2');
  const [round] = await itemsOf(env);
  assert.deepEqual([round.round, round.state, round.letters.map((one) => one.to)], [1, 'delivered', ['s1', 's2']]);
  assert.equal((await itemsOf(env)).length, 1);
  // 写入：s2 带完整编号，s1 只带线程编号；都是 #1，不是推断。
  const byS2 = await writeText(env, '乙写', { item: `${a.id}#1`, session: 's2', elem: 'e3' });
  assert.deepEqual([byS2.item, byS2.inferred], [`${a.id}#1`, undefined]);
  const byS1 = await writeText(env, '甲写', { item: a.id, session: 's1', elem: 'e4' });
  assert.deepEqual([byS1.item, byS1.inferred], [`${a.id}#1`, undefined]);
  // 不带编号：处理中了，两个收件会话都推断到 #1；没收到过信的 s3 不归属。
  assert.deepEqual([(await writeText(env, '无编号甲', { session: 's1', elem: 'e5' })).item, (await writeText(env, '无编号乙', { session: 's2', elem: 'e8' })).item], [`${a.id}#1`, `${a.id}#1`]);
  assert.equal((await writeText(env, '无编号丙', { session: 's3', elem: 'e2' })).item, undefined);
  // 回报：s3（没收到过信）只给线程编号，回复照记、结果不登记；s1 只给线程编号（它是收件会话）登记；s2 用完整编号再报，以最后一次为准。
  const stray = await report(env, a.id, 'failed', { text: '丙的回报', session: 's3' });
  assert.match(stray.notice, /交给了别的会话/);
  assertShape((await itemsOf(env))[0], { state: 'processing', reason: null });
  await report(env, a.id, 'done', { text: '甲的回报', session: 's1' });
  assertShape((await itemsOf(env))[0], { state: 'done', reason: null });
  await report(env, `${a.id}#1`, 'failed', { text: '乙的回报', session: 's2' });
  assertShape((await itemsOf(env))[0], { state: 'failed', reason: '乙的回报' });
});

// ---- 场景 5：撤回和助手第一笔写入并发，结果只能是二者之一 ----

test('场景 5a：撤回先拿到批注队列（它在读版本记录的时候，写入已经排在后面）：撤回成功，写入被拒（withdrawn），什么都没写', async (t) => {
  const env = await baselineEnv(t);
  const a = await draft(env, 'e3');
  await deliver(env, [a.id]);
  const gate = defer();
  const entered = defer();
  const real = env.buffer.itemVersions.bind(env.buffer);
  env.buffer.itemVersions = async (...args) => {
    entered.resolve();
    await gate.promise;
    return real(...args);
  };
  const version = (await env.buffer.snapshot(env.id)).version;
  const revoking = withdraw(env, `${a.id}#1`);
  await entered.promise;
  const writing = writeText(env, '来晚了', { item: `${a.id}#1` }).then((value) => ({ value }), (error) => ({ error }));
  await settle();
  gate.resolve();
  const [revoked, written] = await Promise.all([revoking, writing]);
  assert.equal(revoked.status, 200);
  assert.equal(written.error?.code, 'withdrawn');
  assert.equal((await env.buffer.snapshot(env.id)).version, version);
  assertShape(await itemOf(env, `${a.id}#1`), { state: 'withdrawn', startedAt: null });
});

test('场景 5b：助手的写入先拿到批注队列（写入落成版本之后停住）：写入成功，撤回被拒（already_started），条目是处理中；放行后撤回读到的是写入已经落成的版本记录', async (t) => {
  const env = await baselineEnv(t);
  const a = await draft(env, 'e3');
  await deliver(env, [a.id]);
  const real = env.buffer.write.bind(env.buffer);
  const committed = defer();
  const release = defer();
  env.buffer.write = async (...args) => {
    const receipt = await real(...args);
    if (args[2].actor === 'agent') {
      committed.resolve();
      await release.promise;
    }
    return receipt;
  };
  const writing = writeText(env, '先到', { item: `${a.id}#1` });
  await committed.promise;
  const revoking = withdraw(env, `${a.id}#1`);
  const early = await Promise.race([revoking.then(() => 'answered'), settle().then(() => 'waiting')]);
  assert.equal(early, 'waiting', '撤回排在写入后面等着，不会插进去');
  release.resolve();
  const [written, revoked] = await Promise.all([writing, revoking]);
  assert.equal(written.written, true);
  assert.equal(code(revoked), 'already_started');
  assertShape(await itemOf(env, `${a.id}#1`), { state: 'processing', versionPoint: 2 });
  assert.deepEqual(await queued(env), [], '撤回没成，线程没回队列');
});

test('场景 5（不变量）：撤回和第一笔写入同时发出，多次：写入成功和撤回成功永不同时发生；两种先后各自的确定性测试是 5a、5b', async (t) => {
  const env = await baselineEnv(t);
  const outcomes = new Set();
  for (let n = 0; n < 12; n += 1) {
    const a = await draft(env, 'e3');
    await deliver(env, [a.id]);
    const [revoked, written] = await Promise.all([
      withdraw(env, `${a.id}#1`),
      writeText(env, `并发 ${n}`, { item: `${a.id}#1` }).then((value) => ({ value }), (error) => ({ error })),
    ]);
    const item = await itemOf(env, `${a.id}#1`);
    if (revoked.status === 200) {
      assert.equal(written.error?.code, 'withdrawn');
      assert.equal(item.state, 'withdrawn');
      assert.equal(item.versionPoint, null);
      outcomes.add('撤回成功');
    } else {
      assert.equal(code(revoked), 'already_started');
      assert.equal(written.value?.written, true);
      assert.equal(item.state, 'processing');
      outcomes.add('撤回被拒');
    }
    await env.comments.remove(env.id, a.id);
  }
  assert.ok(outcomes.size >= 1, '至少一种');
});

test('带已撤回编号的回报和关闭：回复照记、结果不登记、状态不变；只给线程编号而最近一轮是被撤回的，notice 写明撤回；关闭线程（人要求）照常，已撤回的不被改成已处理', async (t) => {
  const env = await baselineEnv(t);
  const a = await draft(env, 'e3');
  await deliver(env, [a.id]);
  await withdraw(env, `${a.id}#1`);
  const bare = await report(env, a.id, 'done', { text: '线程编号的回报' });
  assert.match(bare.notice, new RegExp(`条目 ${a.id}#1 已被人撤回`));
  const full = await report(env, `${a.id}#1`, 'failed', { text: '完整编号的回报' });
  assert.match(full.notice, /结果没有记，状态不变/);
  assert.deepEqual((await threadOf(env, a.id)).messages.slice(-2).map((one) => one.text), ['线程编号的回报', '完整编号的回报']);
  assertShape(await itemOf(env, `${a.id}#1`), { state: 'withdrawn', reason: null });
  assert.equal((await env.call('reply', { file: FILE, thread: `${a.id}#1`, text: '不带结果' })).notice, undefined, '不带结果的回复和以前一样');
  await env.call('resolve', { file: FILE, thread: `${a.id}#1` });
  assertShape(await itemOf(env, `${a.id}#1`), { state: 'withdrawn', inferred: false });
  assert.deepEqual(await queued(env), [], '线程关闭了，移出队列');
});

test('不带编号的写入：已撤回的条目不参与推断（它不是处理中）；撤回之后别的条目照常推断', async (t) => {
  const env = await baselineEnv(t);
  const [a, b] = [await draft(env, 'e3'), await draft(env, 'e4')];
  await deliver(env, [a.id, b.id]);
  await writeText(env, '开始 b', { item: `${b.id}#1`, elem: 'e4' });
  await withdraw(env, `${a.id}#1`);
  const loose = await writeText(env, '无编号', { elem: 'e5' });
  assert.deepEqual([loose.item, loose.inferred, loose.notice], [`${b.id}#1`, true, undefined]);
});

test('投递期间信里写的那一轮被撤回：撤回算数，这封信不记账（skipped: withdrawn），线程仍在队列里、轮次仍是已撤回；再交出是新的一轮', async (t) => {
  const gate = defer();
  const entered = defer();
  let told = 0;
  const env = await baselineEnv(t, { tell: async () => { told += 1; if (told === 2) { entered.resolve(); await gate.promise; } return { told: true }; } });
  const a = await draft(env, 'e3');
  await deliver(env, [a.id]);
  await env.comments.reply(env.id, a.id, '再深一点');
  await enqueue(env, [a.id]); // 重发：信里写的还是 #1
  const handing = handout(env);
  await entered.promise;
  assert.equal((await withdraw(env, `${a.id}#1`)).status, 200);
  gate.resolve();
  const out = await handing;
  assert.equal(out.status, 200);
  assert.deepEqual([out.body.items, out.body.skipped], [[], [{ thread: a.id, item: `${a.id}#1`, reason: 'withdrawn' }]]);
  assertShape((await itemsOf(env))[0], { state: 'withdrawn' });
  assert.equal((await itemsOf(env))[0].letters.length, 1, '第二封信没有记');
  assert.deepEqual(await queued(env), [a.id]);
  assert.deepEqual((await handout(env)).body.items, [`${a.id}#2`]);
});

test('场景 5a（助手侧的判定）：撤回占着批注队列时，不经工具前置核对、直接调批注存储的 agentWrite：写入在队列里按那一刻的账判定，被拒（withdrawn），什么都没写', async (t) => {
  const env = await baselineEnv(t);
  const a = await draft(env, 'e3');
  await deliver(env, [a.id]);
  const gate = defer();
  const entered = defer();
  const real = env.buffer.itemVersions.bind(env.buffer);
  env.buffer.itemVersions = async (...args) => {
    entered.resolve();
    await gate.promise;
    return real(...args);
  };
  const version = (await env.buffer.snapshot(env.id)).version;
  const revoking = withdraw(env, `${a.id}#1`);
  await entered.promise;
  const writes = [{ op: 'update', path: 'elements/e3', patch: { text: '直接写' }, ifMatch: (await doc(env, 'e3')).hash }];
  const writing = env.comments.agentWrite(env.id, writes, { session: 's1', item: `${a.id}#1` }).then((value) => ({ value }), (error) => ({ error }));
  await settle();
  gate.resolve();
  const [revoked, written] = await Promise.all([revoking, writing]);
  assert.equal(revoked.status, 200);
  assert.equal(written.error?.code, 'withdrawn');
  assert.equal((await env.buffer.snapshot(env.id)).version, version, '什么都没写');
  assert.equal((await versionsOf(env)).filter((line) => line.item).length, 0);
});

test('撤回之后线程的 agent 状态：之前助手回复过的回到已回复，没回复过的回到没发过的样子', async (t) => {
  const env = await baselineEnv(t);
  const [a, b] = [await draft(env, 'e3'), await draft(env, 'e4')];
  await env.comments.agentReply(env.id, a.id, '先前的回复');
  await deliver(env, [a.id, b.id]);
  assert.deepEqual((await threadOf(env, a.id)).agent, { status: 'delivered' });
  await withdraw(env, `${a.id}#1`);
  await withdraw(env, `${b.id}#1`);
  assert.deepEqual([(await threadOf(env, a.id)).agent, (await threadOf(env, b.id)).agent], [{ status: 'replied' }, undefined]);
});

test('场景 2（另外两种组合）：s2 只给线程编号、s1 给完整编号，写入和回报同样都归到这一轮', async (t) => {
  const env = await baselineEnv(t);
  const a = await draft(env, 'e3');
  await deliver(env, [a.id], 's1');
  await deliver(env, [a.id], 's2');
  const bareS2 = await writeText(env, '乙只给线程编号', { item: a.id, session: 's2', elem: 'e3' });
  assert.deepEqual([bareS2.item, bareS2.inferred], [`${a.id}#1`, undefined]);
  const fullS1 = await writeText(env, '甲给完整编号', { item: `${a.id}#1`, session: 's1', elem: 'e4' });
  assert.deepEqual([fullS1.item, fullS1.inferred], [`${a.id}#1`, undefined]);
  await report(env, a.id, 'done', { text: '乙只给线程编号的回报', session: 's2' });
  assertShape((await itemsOf(env))[0], { state: 'done', reason: null });
  await report(env, `${a.id}#1`, 'failed', { text: '甲完整编号的回报', session: 's1' });
  assertShape((await itemsOf(env))[0], { state: 'failed', reason: '甲完整编号的回报' });
});
