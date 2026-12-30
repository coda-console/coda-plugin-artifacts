// 交出的边界：多条的信投递失败（场景 6）、队列里的线程在交出前被关闭或删除（场景 7）、「发给助手」等价于放进队列并立刻交出一条（场景 8）、信太长。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { baselineEnv } from './support/baseline.mjs';
import { normalize } from './support/golden.mjs';
import { defer, learned, lettersTold, onElement } from './support/items.mjs';
import { draft, enqueue, handout, itemsOf, ledgerOf, ledgerPath, queueState, queued } from './support/queue.mjs';

const code = (answer) => answer.body.error?.code;
const deliveries = async (env) => (await env.svc('GET', `/files/${env.id}/deliveries`)).body;

// ---- 场景 6：多条的信投递失败 ----

for (const [name, tell, message, result] of [
  ['没送到（会话已归档，told: false）', () => ({ told: false }), /会话已归档/, 'not_told'],
  ['tell 抛错', () => { throw new Error('通道断了'); }, /通道断了/, 'failed'],
]) {
  test(`场景 6：一封三条的信${name}：什么都不落账（账文件一个字节都不变，rev 不涨，没有轮次），队列原样，线程的 agent 状态不变；每个线程记一行没送到的投递；重试能送出`, async (t) => {
    let failing = true;
    const env = await baselineEnv(t, { tell: (...args) => (failing ? tell(...args) : { told: true }) });
    const [a, b, c] = [await draft(env, 'e3'), await draft(env, 'e4'), await draft(env, 'e5')];
    await enqueue(env, [b.id, a.id, c.id]);
    const before = await readFile(ledgerPath(env), 'utf8');
    const failed = await handout(env, { to: 's2' });
    assert.equal(code(failed), 'unavailable');
    assert.match(failed.body.error.message, message);
    assert.equal(await readFile(ledgerPath(env), 'utf8'), before, '账原样');
    assert.deepEqual([await queued(env), await itemsOf(env)], [[b.id, a.id, c.id], []]);
    assert.deepEqual((await env.comments.list(env.id)).threads.map((one) => one.agent), [undefined, undefined, undefined]);
    const lines = (await deliveries(env)).threads;
    assert.deepEqual(Object.keys(lines).sort(), [a.id, b.id, c.id].sort());
    for (const id of [a.id, b.id, c.id]) assert.deepEqual([lines[id].result, lines[id].to], [result, 's2']);
    assert.equal(new Set(Object.values(lines).map((line) => line.id)).size, 3, '每个线程一行，编号各自不同');
    failing = false;
    const retry = await handout(env, { to: 's2' });
    assert.deepEqual(retry.body.items, [`${b.id}#1`, `${a.id}#1`, `${c.id}#1`]);
    assert.deepEqual(await queued(env), []);
  });
}

test('场景 6：会话的工作目录不对（不是这份文件所在的目录）同样算没送到：不落账、队列原样', async (t) => {
  const env = await baselineEnv(t);
  const [a, b] = [await draft(env, 'e3'), await draft(env, 'e4')];
  await enqueue(env, [a.id, b.id]);
  const before = await readFile(ledgerPath(env), 'utf8');
  const answer = await handout(env, { to: 's-elsewhere' });
  assert.ok(['invalid', 'unavailable', 'not_found'].includes(code(answer)), code(answer));
  assert.equal(await readFile(ledgerPath(env), 'utf8'), before);
  assert.equal(env.mock.told.length, 0);
});

// ---- 场景 7：队列里的线程在交出前被关闭或删除 ----

test('场景 7：队列里的线程在交出前被关闭或删除：关闭、删除都在同一次改动里把它移出队列，交出的是剩下的；点名交出已关闭的报 invalid、已删除的报 not_found，什么都不发', async (t) => {
  const env = await baselineEnv(t);
  const [a, b, c, d] = [await draft(env, 'e3'), await draft(env, 'e4'), await draft(env, 'e5'), await draft(env, 'e8')];
  await enqueue(env, [a.id, b.id, c.id, d.id]);
  await env.comments.setResolved(env.id, b.id, true);
  await env.comments.remove(env.id, c.id);
  assert.equal(code(await handout(env, { threads: [b.id] })), 'invalid');
  assert.equal(code(await handout(env, { threads: [c.id] })), 'not_found');
  assert.equal(env.mock.told.length, 0);
  const out = await handout(env);
  assert.deepEqual(out.body.items, [`${a.id}#1`, `${d.id}#1`]);
  assert.deepEqual(lettersTold(env).map((one) => one.items), [[`${a.id}#1`, `${d.id}#1`]]);
  assert.deepEqual((await itemsOf(env)).map((one) => one.thread), [a.id, d.id]);
});

test('场景 7：交出之前账被别的版本改过、队列里留着已关闭或已删除的线程（防御）：交出时这些项被略过，不进信', async (t) => {
  const env = await baselineEnv(t);
  const [a, b] = [await draft(env, 'e3'), await draft(env, 'e4')];
  await enqueue(env, [a.id, b.id]);
  // 手工造：线程 b 关闭了，但队列项还在；另有一项指向不存在的线程。
  const { writeFile } = await import('node:fs/promises');
  const stored = await ledgerOf(env);
  stored.threads.find((one) => one.id === b.id).status = 'resolved';
  stored.queue.push({ id: 'q-ghost', thread: 't-ghost', by: 's1', at: stored.queue[0].at });
  await writeFile(ledgerPath(env), JSON.stringify(stored));
  const fresh = await baselineEnv(t);
  await writeFile(ledgerPath(fresh), JSON.stringify(stored));
  assert.deepEqual((await queueState(fresh)).queue.map((entry) => entry.thread), [a.id]);
  const out = await handout(fresh);
  assert.deepEqual(out.body.items, [`${a.id}#1`]);
});

test('场景 7：投递期间（还没有回答）线程被删：信已经送出，没被删的照常记账，被删的略过并在回答的 skipped 里写明；投递期间线程被关闭：照常记账、移出队列', async (t) => {
  const gate = defer();
  const entered = defer();
  const env = await baselineEnv(t, { tell: async () => { entered.resolve(); await gate.promise; return { told: true }; } });
  const [a, b, c] = [await draft(env, 'e3'), await draft(env, 'e4'), await draft(env, 'e5')];
  await enqueue(env, [a.id, b.id, c.id]);
  const handing = handout(env);
  await entered.promise;
  await env.comments.remove(env.id, b.id);
  await env.comments.setResolved(env.id, c.id, true);
  gate.resolve();
  const out = await handing;
  assert.equal(out.status, 200);
  assert.deepEqual(out.body.items, [`${a.id}#1`, `${c.id}#1`]);
  assert.deepEqual(out.body.skipped, [{ thread: b.id, item: `${b.id}#1`, reason: 'gone' }]);
  assert.deepEqual(await queued(env), []);
  assert.deepEqual((await itemsOf(env)).map((one) => [one.item, one.state]), [[`${a.id}#1`, 'delivered'], [`${c.id}#1`, 'delivered']]);
});

// ---- 场景 8：「发给助手」等价于放进队列并立刻交出一条 ----

const generic = (value, env) => normalize(value, env.exact);

test('场景 8：「发给助手」和「放进队列、交出这一条」发出的知会、投递记录、条目的账逐项一致（只差随机编号和时间）', async (t) => {
  const run = async (viaQueue) => {
    const env = await baselineEnv(t);
    const thread = await env.comments.create(env.id, { ...onElement(['e3', 'e4'], '改成红色'), detail: '数据库形状' });
    await env.comments.reply(env.id, thread.id, '再补一句');
    if (viaQueue) {
      await enqueue(env, [thread.id]);
      await handout(env, { to: 's2' });
    } else await env.svc('POST', `/files/${env.id}/comments/send`, { thread: thread.id, session: 's1', to: 's2' });
    const { threads } = await env.comments.list(env.id);
    const items = (await env.comments.items(env.id)).items.map((one) => ({ ...one, sentAt: '<AT>' }));
    const latest = (await deliveries(env)).threads[thread.id];
    return generic({ told: env.mock.told.map(({ session, text }) => ({ session, text })), heard: await learned(env), thread: threads[0], items, delivery: latest }, env);
  };
  const legacy = await run(false);
  const queued = await run(true);
  assert.deepEqual(queued, legacy);
  assert.equal(legacy.told.length, 1);
});

test('场景 8：「发给助手」不碰队列：账里不出现 queue、writers，一次改动 rev 加一；线程在队列里时发出去之后移出队列；线程已关闭的不发，重新打开再发', async (t) => {
  const env = await baselineEnv(t);
  const a = await env.comments.create(env.id, onElement(['e3'], '一'));
  const rev = (await env.comments.list(env.id)).rev;
  await env.comments.send(env.id, a.id, { session: 's1' });
  assert.equal((await env.comments.list(env.id)).rev, rev + 1);
  assert.deepEqual(Object.keys(await ledgerOf(env)), ['rev', 'threads', 'rounds']);
  const b = await draft(env, 'e4');
  await enqueue(env, [b.id]);
  await env.svc('POST', `/files/${env.id}/comments/send`, { thread: b.id, session: 's1' });
  assert.deepEqual(await queued(env), []);
  await env.comments.setResolved(env.id, a.id, true);
  await assert.rejects(env.comments.send(env.id, a.id, { session: 's1' }), { code: 'conflict', message: '这条已经处理完了，要交给助手先重新打开' });
  assert.equal(env.mock.told.length, 2);
  await env.comments.setResolved(env.id, a.id, false);
  await env.comments.reply(env.id, a.id, '还差一点');
  await env.comments.send(env.id, a.id, { session: 's1' });
  assert.equal(env.mock.told.length, 3);
});

test('场景 8：「发给助手」的错误和以前一样——线程不存在 not_found、没送到 unavailable（线程不变）、缺会话 invalid', async (t) => {
  const env = await baselineEnv(t, { tell: () => ({ told: false }) });
  const a = await env.comments.create(env.id, onElement(['e3'], '一'));
  await assert.rejects(env.comments.send(env.id, 't-gone', { session: 's1' }), { code: 'not_found' });
  await assert.rejects(env.comments.send(env.id, a.id, { session: 's1' }), { code: 'unavailable' });
  await assert.rejects(env.comments.send(env.id, a.id, { to: 's1' }), { code: 'invalid' });
  assert.deepEqual((await env.comments.list(env.id)).threads[0].agent, undefined);
});

// ---- 信太长 ----

const heavy = (env, label) => env.comments.create(env.id, { ...onElement(['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', 'e8', 'e9', 'e10'], `${label}：${'说明'.repeat(200)}`), label: `标签${'很'.repeat(80)}`, detail: '详'.repeat(300) });

test('信太长：先截短每条里人说的话；不算人的话仍然放不下就拒绝（too_large），错误里写明按队列顺序最多能放几条；不发、不落账、队列原样，不会悄悄拆成几封；按它说的少交几条就行', async (t) => {
  const env = await baselineEnv(t);
  const ids = [];
  for (let n = 0; n < 30; n += 1) ids.push((await heavy(env, `第${n}条`)).id);
  await enqueue(env, ids);
  const before = await readFile(ledgerPath(env), 'utf8');
  const refused = await handout(env);
  assert.equal(code(refused), 'too_large');
  assert.equal(refused.status, 413);
  const fit = Number(/最前面的 (\d+) 条放得下/.exec(refused.body.error.message)?.[1]);
  assert.ok(fit >= 1 && fit < 30, refused.body.error.message);
  assert.match(refused.body.error.message, /放不下 30 条/);
  assert.equal(env.mock.told.length, 0, '一封都没发');
  assert.equal(await readFile(ledgerPath(env), 'utf8'), before);
  assert.deepEqual(await queued(env), ids);
  // 比它说的多一条放不下，正好这么多放得下。
  assert.equal(code(await handout(env, { threads: ids.slice(0, fit + 1) })), 'too_large');
  const out = await handout(env, { threads: ids.slice(0, fit) });
  assert.equal(out.status, 200);
  assert.deepEqual(out.body.items, ids.slice(0, fit).map((id) => `${id}#1`));
  assert.ok(env.mock.told[0].text.length <= 4000);
  assert.deepEqual(await queued(env), ids.slice(fit));
});

test('信太长：人说的话太长、别的放得下：不拒绝，每条各自截短、写明读全文', async (t) => {
  const env = await baselineEnv(t);
  const ids = [];
  for (const label of ['e3', 'e4', 'e5']) {
    const one = await env.comments.create(env.id, onElement([label], `开头${'字'.repeat(1300)}`));
    for (const n of [2, 3, 4]) await env.comments.reply(env.id, one.id, `第 ${n} 条${'字'.repeat(1300)}`);
    ids.push(one.id);
  }
  await enqueue(env, ids);
  const out = await handout(env);
  assert.equal(out.status, 200);
  const { text } = env.mock.told[0];
  assert.equal(text.match(/…（后面还有，读这一条看全文）\n\[Coda Artifacts 批注 /g).length, 3);
  assert.ok(text.length <= 4000);
});

test('信太长的边界：固定部分在上限前后的几个字之内扫一遍，结果只有两种——送出（200），或拒绝（too_large）；拒绝时它说的最多条数真的能交出去', async (t) => {
  // 十五条重的、m 条轻的，末两条的叫法一共长 d：d 每加 1，固定部分加 1 个字；m 加 1 约加 90 个字，比 d 的范围（150）小，所以总有一个 m 让边界落在 d 的范围里。
  const attempt = async (m, d) => {
    const env = await baselineEnv(t);
    const ids = [];
    for (let n = 0; n < 15; n += 1) ids.push((await heavy(env, `重${n}`)).id);
    for (let n = 0; n < m; n += 1) ids.push((await env.comments.create(env.id, onElement(['e1'], `轻${n}`))).id);
    for (const long of [Math.min(d, 75), Math.max(d - 75, 0)]) ids.push((await env.comments.create(env.id, { ...onElement(['e1'], '末'), label: `末${'长'.repeat(long)}` })).id);
    await enqueue(env, ids);
    return { env, ids, answer: await handout(env) };
  };
  let m = 0;
  while ((await attempt(m + 3, 150)).answer.status === 200) m += 3; // 开头几步大一点
  while ((await attempt(m, 150)).answer.status === 200) m += 1;
  assert.equal((await attempt(m, 0)).answer.status, 200, '叫法最短时放得下：边界就在 d 的范围里');
  let [low, high] = [0, 150];
  while (low + 1 < high) {
    const mid = Math.floor((low + high) / 2);
    if ((await attempt(m, mid)).answer.status === 200) low = mid;
    else high = mid;
  }
  const seen = new Set();
  for (let d = Math.max(0, low - 20); d <= low + 3; d += 1) {
    const { env, ids, answer } = await attempt(m, d);
    seen.add(answer.status);
    assert.ok([200, 413].includes(answer.status), `d=${d}：${answer.status} ${answer.body.error?.message}`);
    if (answer.status === 413) {
      const fit = Number(/最前面的 (\d+) 条放得下/.exec(answer.body.error.message)?.[1]);
      assert.ok(fit >= 1 && fit < ids.length, `d=${d}：${answer.body.error.message}`);
      const again = await handout(env, { threads: ids.slice(0, fit) });
      assert.equal(again.status, 200, `d=${d}：它说的 ${fit} 条交不出去：${again.body.error?.message}`);
    }
  }
  assert.deepEqual([...seen].sort(), [200, 413], '扫过的范围两边都有');
});
