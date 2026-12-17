// 视图侧「回到这条之前」「版本恢复」的数据来源（plugin/view/host/capabilities/comments.mjs 的 restorePoints、history.mjs），跑在真模块上。
import assert from 'node:assert/strict';
import test from 'node:test';
import { connectComments } from '../plugin/view/host/capabilities/comments.mjs';
import { authorOf, connectHistory } from '../plugin/view/host/capabilities/history.mjs';
import { baselineEnv } from './support/baseline.mjs';
import { report, writeText } from './support/items.mjs';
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

test('回到这条之前：重连后经快照补回写入也通知（断线期间的改动不会再当 change 推来）；通知后读到的是新的 before', async (t) => {
  const env = await baselineEnv(t);
  viaModule(t, env);
  const thread = await env.comments.create(env.id, { anchor: '#wb-e4', label: 'e4', location: { ids: ['e4'] }, text: '改一下', session: 's1' });
  await env.comments.send(env.id, thread.id, { session: 's1' });
  const view = connectComments({ id: env.id, session: 's1' });
  const seen = [];
  view.capability.onRestorePointsChange(async () => seen.push(await view.capability.restorePoints()));
  assert.deepEqual(await view.capability.restorePoints(), {}, '助手还没写');
  await writeText(env, '断线期间助手写的', { item: `${thread.id}#1`, elem: 'e4' }); // 视图没收到 change
  view.take({ type: 'snapshot' }); // 重连：只有快照
  await new Promise((done) => setTimeout(done, 500));
  assert.equal(seen.length, 1, '快照也通知了');
  assert.ok(Number.isInteger(seen[0][thread.id]), `读到真实的 before：${JSON.stringify(seen[0])}`);
  view.close();
});

test('这几条线程最近一轮里助手报了「没做成」的有几条：线程上只有 replied，分不出，要读条目；读不了回答 null', async (t) => {
  const env = await baselineEnv(t);
  let failing = false;
  viaModule(t, env, { override: (path) => (failing && path.endsWith('/items') ? { status: 500, body: { error: { code: 'log_failed', message: '读不了' } } } : undefined) });
  const [a, b, c] = [await env.comments.create(env.id, { anchor: '#wb-e3', label: 'e3', location: { ids: ['e3'] }, text: 'a', session: 's1' }), await env.comments.create(env.id, { anchor: '#wb-e4', label: 'e4', location: { ids: ['e4'] }, text: 'b', session: 's1' }), await env.comments.create(env.id, { anchor: '#wb-e5', label: 'e5', location: { ids: ['e5'] }, text: 'c', session: 's1' })];
  for (const one of [a, b, c]) await env.comments.send(env.id, one.id, { session: 's1' });
  await report(env, `${a.id}#1`, 'done');
  await report(env, `${b.id}#1`, 'failed');
  const view = connectComments({ id: env.id, session: 's1' });
  assert.deepEqual(await view.capability.itemOutcomes([a.id, b.id, c.id]), { failed: 1 });
  assert.deepEqual(await view.capability.itemOutcomes([a.id]), { failed: 0 });
  assert.deepEqual(await view.capability.itemOutcomes(['t-gone']), { failed: 0 }, '被删的线程没有条目，不算失败');
  failing = true;
  assert.equal(await view.capability.itemOutcomes([a.id]), null);
  view.close();
});
