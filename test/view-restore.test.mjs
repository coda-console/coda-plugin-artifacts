// 视图侧「回到这条之前」「版本恢复」的数据来源（plugin/view/host/capabilities/comments.mjs 的 restorePoints、history.mjs），跑在真模块上。
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { connectComments } from '../plugin/view/host/capabilities/comments.mjs';
import { authorOf, connectHistory } from '../plugin/view/host/capabilities/history.mjs';
import { baselineEnv } from './support/baseline.mjs';
import { FILE } from './support/env.mjs';
import { defer, handOut, report, writeText } from './support/items.mjs';
import { enqueue, handout, withdraw } from './support/queue.mjs';
import { viaModule } from './support/view-host.mjs';

test('回到这条之前：每个线程取最近一轮的 before，为 null 或没有这个键的不给；版本记录读不了（log_failed）时回答空，不报错', async (t) => {
  const env = await baselineEnv(t);
  const rows = [
    { thread: 't-a', round: 1, before: 3 }, { thread: 't-a', round: 2, before: 9 },
    { thread: 't-b', round: 1, before: 4 }, { thread: 't-b', round: 2, before: null },
    { thread: 't-c', round: 1 },
    { thread: 't-d', round: 2, before: 12 }, { thread: 't-d', round: 1, before: 5 },
  ];
  let failing = false;
  viaModule(t, env, { override: (path) => (path.endsWith('/items') ? (failing ? { status: 500, body: { error: { code: 'log_failed', message: '版本记录读不了' } } } : { body: { rev: 1, items: rows } }) : undefined) });
  const view = connectComments({ id: env.id, session: 's1' });
  assert.deepEqual(await view.capability.restorePoints(), { 't-a': 9, 't-d': 12 }, '最近一轮；最近一轮为 null 的不退回更早的轮次');
  failing = true;
  assert.deepEqual(await view.capability.restorePoints(), {});
  view.close();
});

test('版本恢复：回答里有 skippedLocked 就原样交给编辑器，没有这个键时回答和以前一样；versionsAfter 列 n 之后所有人的版本', async (t) => {
  const env = await baselineEnv(t);
  let restore = { version: 7, changed: ['elements/e3'] };
  const calls = viaModule(t, env, { override: (path) => (path.endsWith('/history/restore') ? { body: restore } : undefined) });
  await writeText(env, '助手一', { elem: 'e3' });
  const history = connectHistory({ id: env.id, session: 's1' });
  const listed = await history.capability.list();
  assert.ok(listed.versions.length > 0);
  assert.deepEqual(await history.capability.restore(1), { version: 7, changed: ['db/elements/e3'] }, '没有 skippedLocked 时没有这个键');
  restore = { version: null, changed: [], skippedLocked: ['e3', 'e4'] };
  assert.deepEqual(await history.capability.restore(1), { version: null, changed: [], skippedLocked: ['e3', 'e4'] });
  restore = { version: 8, changed: ['elements/e5'], skippedLocked: [] };
  assert.deepEqual(await history.capability.restore(1, ['db/elements/e5']), { version: 8, changed: ['db/elements/e5'] }, '空数组等于没有');
  history.capability.setScope('session');
  const after = await history.capability.versionsAfter(0);
  assert.ok(after.length > 0 && after.every((one) => one.n > 0 && one.author));
  assert.ok(calls.some((call) => call.path.endsWith('/history') && call.method === 'POST'), '经版本列表的路由，范围是全部');
  assert.equal(authorOf({ actor: 'agent', session: 's1' }, 's1').name, '助手');
  history.close();
});

test('回到这条之前：白板有改动时通知（一阵连着的改动只通知一次），关掉之后不再通知；别的事件不通知', async (t) => {
  const env = await baselineEnv(t);
  viaModule(t, env);
  const view = connectComments({ id: env.id, session: 's1' });
  let calls = 0;
  const stop = view.capability.onRestorePointsChange(() => { calls += 1; });
  for (let n = 0; n < 3; n++) view.take({ type: 'change', seq: n, changes: {} });
  view.take({ type: 'ping' });
  assert.equal(calls, 0, '停手之后才通知');
  await new Promise((done) => setTimeout(done, 450));
  assert.equal(calls, 1, '一阵改动通知一次');
  stop();
  view.take({ type: 'change', seq: 9, changes: {} });
  await new Promise((done) => setTimeout(done, 450));
  assert.equal(calls, 1, '取消之后不再通知');
  view.close();
});

test('回到这条之前：重连后经快照补回写入也通知（断线期间的改动不会再当 change 推来）；通知后读到的是新的 before', { timeout: 20_000 }, async (t) => {
  const env = await baselineEnv(t);
  viaModule(t, env);
  const thread = await env.comments.create(env.id, { anchor: '#wb-e4', label: 'e4', location: { ids: ['e4'] }, text: '改一下', session: 's1' });
  await env.comments.send(env.id, thread.id, { session: 's1' });
  const view = connectComments({ id: env.id, session: 's1' });
  const reread = defer();
  view.capability.onRestorePointsChange(() => reread.resolve(view.capability.restorePoints()));
  assert.deepEqual(await view.capability.restorePoints(), {}, '助手还没写');
  await writeText(env, '断线期间助手写的', { item: `${thread.id}#1`, elem: 'e4' }); // 视图没收到 change
  view.take({ type: 'snapshot' }); // 重连：只有快照
  const points = await reread.promise; // 等通知后的那次读取真的读完；一直不通知就由测试超时报出来
  assert.ok(Number.isInteger(points[thread.id]), `读到真实的 before：${JSON.stringify(points)}`);
  view.close();
});

test('交出去的几个条目：只看这几轮自己的状态——上一轮迟到的回报、之后再交出的一轮都不算；没做成的照条数算', async (t) => {
  const env = await baselineEnv(t);
  viaModule(t, env);
  const thread = (label) => env.comments.create(env.id, { anchor: `#wb-${label}`, label, location: { ids: [label] }, text: `改 ${label}`, session: 's1' });
  const give = async (...threads) => {
    await enqueue(env, threads.map((one) => one.id));
    return (await handout(env)).body.items;
  };
  const [a, b] = [await thread('e3'), await thread('e4')];
  assert.deepEqual(await give(a), [`${a.id}#1`]);
  await report(env, `${a.id}#1`, 'done');
  await env.comments.reply(env.id, a.id, '再改一下');
  const items = await give(a, b);
  assert.deepEqual(items, [`${a.id}#2`, `${b.id}#1`]);
  const view = connectComments({ id: env.id, session: 's1' });
  await view.capability.list();
  const outcomes = () => view.capability.itemOutcomes(items);
  assert.deepEqual(await outcomes(), { open: 2, failed: 0 });
  // 助手又按上一轮的编号报了一次：线程写成「已回复」，这一轮还没有
  await report(env, `${a.id}#1`, 'failed');
  assert.equal((await env.comments.thread(env.id, a.id)).agent.status, 'replied', '前提：线程上看已经回复了');
  await report(env, `${b.id}#1`, 'done');
  assert.deepEqual(await outcomes(), { open: 1, failed: 0 }, '上一轮迟到的回报不算数，也不算进没做成的');
  await report(env, `${a.id}#2`, 'failed');
  assert.deepEqual(await outcomes(), { open: 0, failed: 1 });
  // 之后又交出新的一轮、又做成了：这一次交出的结果不变
  await env.comments.reply(env.id, a.id, '第三次');
  assert.deepEqual(await give(a), [`${a.id}#3`]);
  await report(env, `${a.id}#3`, 'done');
  assert.deepEqual(await outcomes(), { open: 0, failed: 1 });
  view.close();
});

test('交出去的几个条目：线程被删、被人关闭、被撤回的不再等；助手关闭的算处理完', async (t) => {
  const env = await baselineEnv(t);
  viaModule(t, env);
  const threads = [];
  for (const label of ['e3', 'e4', 'e5', 'e8']) threads.push(await env.comments.create(env.id, { anchor: `#wb-${label}`, label, location: { ids: [label] }, text: `改 ${label}`, session: 's1' }));
  const [removed, closed, taken, resolved] = threads;
  await enqueue(env, threads.map((one) => one.id));
  const { items } = (await handout(env)).body;
  const view = connectComments({ id: env.id, session: 's1' });
  const outcomes = async () => {
    view.take({ type: 'snapshot' }); // 视图手里的线程跟上
    await view.capability.list();
    return view.capability.itemOutcomes(items);
  };
  assert.deepEqual(await outcomes(), { open: 4, failed: 0 });
  await env.comments.remove(env.id, removed.id);
  assert.deepEqual(await outcomes(), { open: 3, failed: 0 }, '删掉的');
  await env.comments.setResolved(env.id, closed.id, true);
  assert.deepEqual(await outcomes(), { open: 2, failed: 0 }, '人关闭的');
  assert.equal((await withdraw(env, `${taken.id}#1`)).status, 200);
  assert.deepEqual(await outcomes(), { open: 1, failed: 0 }, '撤回的');
  await env.call('resolve', { file: FILE, thread: `${resolved.id}#1` });
  assert.deepEqual(await outcomes(), { open: 0, failed: 0 }, '助手关闭的');
  view.close();
});

test('交出去的几个条目：读不了时不说处理完了，过一会儿自己再读；页面关掉就不再读，回答 null', { timeout: 20_000 }, async (t) => {
  const env = await baselineEnv(t);
  let failures = 2;
  let reads = 0;
  viaModule(t, env, {
    override: (path) => {
      if (!path.endsWith('/outcomes')) return undefined;
      reads += 1;
      return failures > 0 && failures-- ? { status: 500, body: { error: { code: 'log_failed', message: '读不了' } } } : undefined;
    },
  });
  const thread = await env.comments.create(env.id, { anchor: '#wb-e3', label: 'e3', location: { ids: ['e3'] }, text: 'a', session: 's1' });
  await env.comments.send(env.id, thread.id, { session: 's1' });
  const view = connectComments({ id: env.id, session: 's1' });
  assert.deepEqual(await view.capability.itemOutcomes([`${thread.id}#1`]), { open: 1, failed: 0 });
  assert.equal(reads, 3, '失败两次之后读到');
  failures = Infinity;
  const pending = view.capability.itemOutcomes([`${thread.id}#1`]);
  view.close();
  assert.equal(await pending, null);
});

test('交出去的几个条目：版本记录一直读不了、结果都已落账，那一行照样收尾，没做成的条数对', { timeout: 20_000 }, async (t) => {
  const env = await baselineEnv(t);
  let view = null;
  let reads = 0;
  // 读法要是还依赖版本记录，就会一直重试：第 4 次读时关掉页面，让它回答 null 而不是干等。
  viaModule(t, env, {
    override: (path) => {
      if (path.endsWith('/items') || path.endsWith('/outcomes')) {
        reads += 1;
        if (reads > 3) view.close();
      }
      return undefined;
    },
  });
  const threads = [];
  for (const label of ['e3', 'e4', 'e5']) threads.push(await handOut(env, label));
  const [a, b, c] = threads;
  await report(env, `${a.id}#1`, 'done');
  await report(env, `${b.id}#1`, 'failed');
  await report(env, `${c.id}#1`, 'failed');
  await env.buffer.close();
  const ops = join(env.state, 'files', env.id, 'ops.jsonl');
  await rm(ops, { force: true });
  await mkdir(ops);
  await assert.rejects(() => env.comments.items(env.id), { code: 'log_failed' }, '前提：经版本记录的读法读不出来');
  view = connectComments({ id: env.id, session: 's1' });
  assert.deepEqual(await view.capability.itemOutcomes(threads.map((one) => `${one.id}#1`)), { open: 0, failed: 2 });
  assert.equal(reads, 1);
  view.close();
});

test('交出去的几个条目：人关掉一条已交出的批注又重新打开，它的条目仍算助手欠着的', async (t) => {
  const env = await baselineEnv(t);
  viaModule(t, env);
  const thread = await handOut(env);
  const view = connectComments({ id: env.id, session: 's1' });
  const outcomes = async () => {
    view.take({ type: 'snapshot' }); // 视图手里的线程跟上
    await view.capability.list();
    return view.capability.itemOutcomes([`${thread.id}#1`]);
  };
  assert.deepEqual(await outcomes(), { open: 1, failed: 0 });
  await env.comments.setResolved(env.id, thread.id, true);
  assert.deepEqual(await outcomes(), { open: 0, failed: 0 }, '关着的时候不等它');
  await env.comments.setResolved(env.id, thread.id, false);
  assert.deepEqual(await outcomes(), { open: 1, failed: 0 }, '重新打开：这一轮没结束过，照样欠着');
  assert.equal((await env.comments.items(env.id)).items[0].state, 'delivered');
  view.close();
});
