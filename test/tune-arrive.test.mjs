// 打开「调整」以后什么时候把它说的带到眼前（editor-kit 的 tune/arrive.ts，三种格式共用）：画出来、让好地方、人没动过才办。帧自己推。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createArrival, whenSteady } from '../vendor/open-artifacts/packages/editor-kit/src/tune/arrive.ts';
import { random } from './support/random.mjs';

function world() {
  const state = { room: 'a' };
  let queue = [];
  const host = { room: () => state.room, frame: (run) => void queue.push(run) };
  const frame = (n = 1) => {
    for (; n > 0; n -= 1) for (const run of queue.splice(0)) run();
  };
  const done = [];
  const arrival = createArrival(host);
  return { state, host, frame, arrival, done, bring: (name = 'x') => arrival.bring(() => done.push(name)) };
}

test('等那一片连着四帧不变；一直在变的最多等三十帧', () => {
  const { state, host, frame } = world();
  let at = null;
  whenSteady(host, () => (at = 'ok'));
  frame(3);
  state.room = 'b';
  frame(4);
  assert.equal(at, null);
  frame(1);
  assert.equal(at, 'ok');
  let n = 0;
  let ran = 0;
  whenSteady(host, () => (ran = n));
  for (n = 1; n <= 60; n += 1) (state.room = `c${n}`), frame();
  assert.equal(ran, 30);
});

test('画出来和「带过来」谁先谁后都一样，只办一回；另一块画出来不算', () => {
  for (const first of ['画', '带']) {
    const { arrival, frame, bring, done } = world();
    arrival.open('甲');
    if (first === '画') arrival.drawn('甲');
    else bring();
    frame(50);
    assert.deepEqual(done, []);
    arrival.drawn('乙');
    if (first === '带') frame(10), assert.deepEqual(done, []);
    if (first === '画') bring(), frame(10), assert.deepEqual(done, [], '画着的已经是别的一块');
    arrival.drawn('甲');
    frame(10);
    assert.deepEqual(done, ['x'], first);
    frame(50);
    assert.deepEqual(done, ['x'], first);
  }
});

test('等地方让好的时候那一块重画：等它再画出来，不丢', () => {
  const { arrival, frame, bring, done } = world();
  arrival.open('甲');
  arrival.drawn('甲');
  bring();
  frame(2);
  arrival.drawn(null);
  frame(20);
  assert.deepEqual(done, []);
  arrival.drawn('甲');
  frame(10);
  assert.deepEqual(done, ['x']);
});

test('连着叫几回只办最后一回，从头等', () => {
  const { arrival, frame, bring, done } = world();
  arrival.open('甲');
  arrival.drawn('甲');
  bring('一');
  frame(3);
  bring('二');
  frame(3);
  assert.deepEqual(done, []);
  frame(1);
  assert.deepEqual(done, ['二']);
});

test('随机先后：办的时候这一块一定画着、从打开起人没动过；该办的最后都办了，办的是最后叫的那一回', () => {
  let [ran, refused] = [0, 0];
  for (let seed = 1; seed <= 2000; seed += 1) {
    const { int: next } = random(seed);
    const { state, arrival, frame } = world();
    let [id, painted, acted, asked, last] = [null, null, false, 0, null];
    for (let step = 0; step < 30; step += 1) {
      const op = next(7);
      if (op === 0) {
        const to = [null, '甲', '乙'][next(3)];
        if (to !== id) [id, acted, last] = [to, false, null];
        arrival.open(to);
      } else if (op === 1) arrival.drawn((painted = [null, '甲', '乙'][next(3)]));
      else if (op === 2 && next(3) === 0) (acted = true), (last = null), arrival.act();
      else if (op === 3) {
        const mine = ++asked;
        if (id !== null && !acted) last = mine;
        else refused += 1;
        arrival.bring(() => {
          assert.deepEqual([mine, painted, acted], [last, id, false], `种子 ${seed} 第 ${step} 步`);
          last = null;
          ran += 1;
        });
      } else {
        if (op === 4) state.room = `r${next(4)}`;
        frame(next(6));
      }
    }
    if (last !== null) {
      arrival.drawn((painted = id));
      frame(40);
      assert.equal(last, null, `种子 ${seed}：没办`);
    }
  }
  assert.ok(ran > 500 && refused > 500, `${ran} ${refused}`);
});
