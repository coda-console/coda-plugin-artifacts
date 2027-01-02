// 拍和秒：两种轴的速度表。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clockOf } from '../plugin/lib/timeline/q.mjs';

const near = (got, want, what = '') => assert.ok(Math.abs(got - want) < 1e-9, `${what} ${got} 应当是 ${want}`);

test('按拍的轴：拍原样，秒照速度走；不舍入的那个和 axis 差在六位以内', () => {
  const clock = clockOf('b', [[0, 120, 'hold'], [4, 90, 'hold']]);
  assert.equal(clock.beats(7.5), 7.5);
  assert.equal(clock.from.beats(7.5), 7.5);
  near(clock.seconds(10), 2 + 4);
  near(clock.from.seconds(2 + 1 / 3), 4.5);
  near(clock.from.seconds(2.0000007), 4.00000105);
  assert.equal(clock.axis(2.0000007), 4.000001);
});

test('按秒的轴：秒原样，拍照速度走，渐变照秒匀', () => {
  const clock = clockOf('s', [[0, 60, 'line'], [4, 120, 'hold'], [6, 30, 'hold']]);
  assert.equal(clock.seconds(3.25), 3.25);
  assert.equal(clock.from.seconds(3.25), 3.25);
  assert.equal(clock.axis(1 / 3), 0.333333);
  // 0–4 秒从 60 匀到 120，平均 90：6 拍。4–6 秒 120：4 拍。往后 30。
  near(clock.beats(4), 6);
  near(clock.beats(2), 2.5);
  near(clock.beats(6), 10);
  near(clock.beats(8), 11);
  for (const beat of [0, 1, 2.5, 6, 9, 10, 12]) near(clock.beats(clock.from.beats(beat)), beat, `第 ${beat} 拍`);
  near(clockOf('s', []).beats(3), 6); // 空着按 120
});

test('开头以前照第一个速度走，渐变再陡也换得出数', () => {
  for (const unit of ['b', 's']) {
    const clock = clockOf(unit, [[0, 40, 'line'], [1, 400, 'hold']]);
    const other = unit === 'b' ? 'seconds' : 'beats';
    near(clock[other](-3), unit === 'b' ? -4.5 : -2);
    near(clock.from[other](clock[other](-3)), -3);
  }
});

test('很缓的渐变来回不丢数', () => {
  for (const unit of ['b', 's']) {
    const clock = clockOf(unit, [[0, 120, 'line'], [1000, 120.000001, 'hold']]);
    const other = unit === 'b' ? 'seconds' : 'beats';
    for (const x of [0.5, 333, 999.999]) near(clock.from[other](clock[other](x)), x, `${unit} ${x}`);
  }
});
