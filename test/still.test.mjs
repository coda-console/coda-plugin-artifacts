import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { untilStill } from '../scripts/still.mjs';

/** 一个假页面：每 `each` 毫秒画一帧；`at(第几帧)` 是那一帧量到的位置。 */
const page = (each, at) => {
  let clock = 0, frame = 0;
  return {
    run: (options) => runInNewContext(untilStill('() => at()', options), {
      at: () => at(frame), performance: { now: () => clock },
      requestAnimationFrame: (done) => { clock += each; frame += 1; queueMicrotask(done); },
    }),
    frames: () => frame,
  };
};

test('连着四帧一样才算停稳，半路停一下的不算', async () => {
  const one = page(16, (frame) => [Math.min(frame, 5) + (frame >= 8 ? 1 : 0), 0]);
  assert.deepEqual([...await one.run()], [6, 0]);
  assert.equal(one.frames(), 11);
});

test('机器忙、三秒才画一帧：晚一点才画出来、早就停着的，照样认得出停稳了', async () => {
  const one = page(3000, (frame) => (frame < 3 ? null : [40, 8]));
  assert.deepEqual([...await one.run()], [40, 8]);
  assert.equal(one.frames(), 6);
});

test('一直在动的，画过六百帧就说没停稳，说清是哪一样', async () => {
  const one = page(16, (frame) => [frame, 0]);
  await assert.rejects(one.run({ what: '滑块' }), { message: '画过 600 帧（10 秒）还没停稳：滑块' });
});

test('一直量不到的也停得下来；画面出得极慢时两分钟为止', async () => {
  await assert.rejects(page(16, () => null).run(), { message: '画过 600 帧（10 秒）还没停稳，一直量不到' });
  await assert.rejects(page(5000, (frame) => [frame]).run(), { message: '画过 25 帧（125 秒）还没停稳' });
});

test('说好量不到就回空的，不等', async () => {
  const one = page(16, () => null);
  assert.equal(await one.run({ gone: 'none' }), null);
  assert.equal(one.frames(), 0);
});
