// 视图侧「回到这条之前」「版本恢复」的数据来源（plugin/view/host/capabilities/comments.mjs 的 restorePoints、history.mjs），跑在真模块上。
import assert from 'node:assert/strict';
import test from 'node:test';
import { connectComments } from '../plugin/view/host/capabilities/comments.mjs';
import { authorOf, connectHistory } from '../plugin/view/host/capabilities/history.mjs';
import { baselineEnv } from './support/baseline.mjs';
import { writeText } from './support/items.mjs';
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
