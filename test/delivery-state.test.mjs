// 外壳的送达状态（plugin/view/host/delivery-state.mjs）：投递记录 → 栏上和面板里的字。
import assert from 'node:assert/strict';
import test from 'node:test';
import { deliveryRows, unsentLine, deliveryState, timeOf } from '../plugin/view/host/delivery-state.mjs';

const now = new Date(2026, 11, 11, 15, 0);
const at = (day, hour, minute) => new Date(2026, 11, day, hour, minute).toISOString();
const sessions = [{ id: 's1', title: '架构梳理', current: true }, { id: 's2', title: '另一个会话', current: false }];

test('送到：写明送进了哪个会话、是当场叫到了还是等它下一轮读、时间；不能重发', () => {
  assert.deepEqual(deliveryState({ to: 's1', result: 'told', at: at(11, 9, 5) }, { sessions, now }), {
    ok: true, retry: false, text: '「架构梳理」下一轮会读到 · 09:05',
  });
  assert.deepEqual(deliveryState({ to: 's1', result: 'told', how: 'start', at: at(11, 9, 5) }, { sessions, now }), {
    ok: true, retry: false, text: '交给「架构梳理」了 · 09:05',
  });
  assert.deepEqual(deliveryState({ to: 's1', result: 'told', how: 'start', asleep: true, at: at(11, 9, 5) }, { sessions, now }), {
    ok: true, retry: false, text: '「架构梳理」还没开始。在会话里发一句话，它就会接着做 · 09:05',
  });
});

test('没送到：写明原因（会话已归档、出错的消息），可以重发；不在列表里的会话写编号开头；别的天带上月日', () => {
  assert.deepEqual(deliveryState({ to: 's2', result: 'not_told', at: at(11, 14, 30) }, { sessions, now }), {
    ok: false, retry: true, text: '「另一个会话」归档了，换一个 · 14:30',
  });
  assert.deepEqual(deliveryState({ to: 's1', result: 'unknown', message: '没有回音', at: at(11, 14, 30) }, { sessions, now }), {
    ok: false, retry: true, text: '没听到回音，先记下了 · 14:30',
  });
  assert.deepEqual(deliveryState({ to: 'abcdef1234567', result: 'failed', message: '插件在这个目录不生效', at: at(9, 8, 0) }, { sessions, now }), {
    ok: false, retry: true, text: '没送到「会话 abcdef12」：插件在这个目录不生效 · 12月9日 08:00',
  });
  assert.equal(timeOf(at(11, 0, 1), now), '00:01');
});

test('列表：每个线程最近一次和最近一次 Ask，新的在前；Ask 按投递编号重发，没存请求的不能重发', () => {
  const rows = deliveryRows({
    threads: {
      't-1': { kind: 'comment', thread: 't-1', to: 's1', result: 'told', at: at(11, 10, 0) },
      't-2': { kind: 'comment', thread: 't-2', to: 's1', result: 'failed', message: '超长', at: at(11, 12, 0) },
    },
    ask: { kind: 'ask', id: 'd-a', thread: null, to: 's2', result: 'told', at: at(11, 11, 0) },
  }, { sessions, now });
  assert.deepEqual(rows.map(({ thread, delivery, label, ok, retry }) => [thread, delivery, label, ok, retry]), [
    ['t-2', null, '批注 t-2', false, true],
    [null, 'd-a', '向助手提问', true, false],
    ['t-1', null, '批注 t-1', true, false],
  ]);
  // 没送到的 Ask：模块存了请求原文（resendable）才能重发。
  const failedAsk = (extra) => deliveryRows({ ask: { kind: 'ask', id: 'd-b', to: 's1', result: 'failed', message: '出错', at: at(11, 13, 0), ...extra } }, { now })[0].retry;
  assert.equal(failedAsk({ resendable: true }), true);
  assert.equal(failedAsk({}), false);
  assert.deepEqual(deliveryRows({ threads: {}, ask: null }), []);
});

test('左上那一句：还要再点一次的才数；全是没听到回音的照实说，混着时各数各的、重发两样都带；关了的、那句删了的不数', () => {
  const row = (thread, result, more) => [thread, { to: 's1', kind: 'comment', thread, result, at: at(11, 14, 30), ...more }];
  const line = (...rows) => unsentLine(deliveryRows({ threads: Object.fromEntries(rows) }, { sessions, now }));
  assert.equal(line(row('t-1', 'told')), null);
  assert.equal(line(row('t-1', 'unknown', { owed: true }), row('t-2', 'unknown', { owed: true })).text, '没听到回音，先记下了');
  const mixed = line(row('t-1', 'unknown', { owed: true }), row('t-2', 'not_told', { owed: true }), row('t-3', 'failed', { owed: false }));
  assert.equal(mixed.text, '没送到 1 条，1 条没听到回音');
  assert.equal(line(row('t-1', 'not_told', { owed: true }), row('t-2', 'failed', { owed: true })).text, '没送到 2 条');
  assert.deepEqual(mixed.rows.map((one) => one.thread).toSorted(), ['t-1', 't-2']);
  assert.equal(line(row('t-1', 'unknown', { owed: false })), null);
  // 交到了、会话还没开始的：说是哪个会话、要怎么办，没有要再点的；有要再点的先说要再点的，几个会话都没开始就说最近那个。
  const asleep = (thread, to, minute) => row(thread, 'told', { how: 'start', asleep: true, to, at: at(11, 14, minute) });
  assert.deepEqual(line(asleep('t-1', 's1', 1), asleep('t-2', 's2', 2), row('t-3', 'told', { how: 'start' })), { text: '「另一个会话」还没开始。在会话里发一句话，它就会接着做', rows: [] });
  assert.deepEqual(line(asleep('t-1', 's1', 1), row('t-2', 'not_told', { owed: true })).rows.map((one) => one.thread), ['t-2']);
});
