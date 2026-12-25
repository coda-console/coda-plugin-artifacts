// 同步已停（模块不认这个文件、事件流不再重连）之后，改一处再改回去，待发应归零：那一批一个请求都没发出去，
// 不算结果不明，编辑器退回待发，撤销抵得掉。真的 db.mjs 接真的同步引擎；不依赖「没发出去」用什么记号传。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createLiveStore } from '../vendor/open-artifacts/packages/live-store/src/engine.ts';
import { waitFor } from './support/mock-coda.mjs';
import { start } from './support/view-db.mjs';

const codec = { collections: ['elements'], metaPath: 'board/meta', decompose: (value) => new Map(Object.entries(value)), compose: (documents) => ({ value: Object.fromEntries(documents) }), replaceOnly: () => false, refuse: () => undefined };

test('同步已停后改一处再改回去：那一批没发出去过，撤销抵得掉，待发归零', { timeout: 20_000 }, async (t) => {
  const { db, net, reported } = await start(t, { attemptMs: 1000, limitMs: 600 });
  const live = createLiveStore({ transport: db.capability, codec, initial: {} });
  t.after(() => live.dispose());
  await waitFor(() => live.getSnapshot().loadState === 'live', '编辑器载入');
  await waitFor(() => db.sync.connected, '连上');
  net.answerEvents = () => new Response(JSON.stringify({ error: { code: 'not_found', message: '没有这个文件编号' } }), { status: 404, headers: { 'content-type': 'application/json' } });
  net.drop();
  await waitFor(() => reported.some((event) => event.type === 'gone'), '同步停了');
  const writes = net.writes.length;
  const before = live.value()['elements/e3'];
  live.commit({ ...live.value(), 'elements/e3': { ...before, text: '停了以后改的' } });
  await live.flush();
  assert.equal(live.getSnapshot().pending, 1);
  live.commit({ ...live.value(), 'elements/e3': before });
  await live.flush();
  await new Promise((resolve) => setTimeout(resolve, 1500)); // 给按退避的重试留时间：没发出去过的话，这里应当早已没有待发
  assert.equal(net.writes.length, writes, '停了以后不该有写请求');
  assert.equal(live.getSnapshot().pending, 0);
});
