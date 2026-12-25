// 网页里的动静换成外框的几件事（vendor 的 html-editor/src/fingers.ts）：iPhone 上划了藏、点空处出来、说不准的等一秒；Mac 上滚了、点进输入框就让开，⌘\ 收和放。手指怎么认出来在 scripts/harness-inside.mjs 里走。
import assert from 'node:assert/strict';
import test from 'node:test';
import { hearFingers, UNSURE_MS } from '../vendor/open-artifacts/packages/html-editor/src/fingers.ts';
import { random } from './support/random.mjs';

const [EMPTY, UNSURE, OTHER] = [{ kind: 'pressed', on: 'empty' }, { kind: 'pressed', on: 'unsure' }, { kind: 'pressed' }];
function world(t, touch = true) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const did = [];
  const state = { pointing: false };
  const fingers = hearFingers({ motion: { swiped: () => did.push('藏'), tapped: () => did.push('出') }, toggleTucked: () => did.push('收') }, () => state.pointing, touch);
  return { did, state, pass: (ms) => t.mock.timers.tick(ms), stop: fingers.stop, hear: (...all) => all.forEach((one) => fingers.hear(typeof one === 'string' ? { kind: one } : one)), take: () => did.splice(0).join('') };
}

test('划了藏；点空处当场出来；点在有用处的东西上什么也不做', (t) => {
  const w = world(t);
  w.hear('down', 'swiped');
  assert.equal(w.take(), '藏');
  w.hear('down', EMPTY);
  assert.equal(w.take(), '出');
  w.hear('down', OTHER);
  w.pass(5000);
  assert.equal(w.take(), '');
});

test('说不准的：一秒里没再碰才出来；又按下、划了、点了别的、换了一份、收掉了都不算', (t) => {
  const w = world(t);
  w.hear('down', UNSURE);
  w.pass(UNSURE_MS - 1);
  assert.equal(w.take(), '');
  w.pass(1);
  assert.equal(w.take(), '出');
  for (const next of ['down', 'ready', OTHER, { kind: 'mark' }, { kind: 'pointed' }]) {
    w.hear('down', UNSURE);
    w.pass(900);
    w.hear(next);
    w.pass(5000);
    assert.equal(w.take(), '', JSON.stringify(next));
  }
  w.hear('down', UNSURE, { kind: 'where' }, { kind: 'words' });
  w.pass(UNSURE_MS);
  assert.equal(w.take(), '出', '不是手指的不打断');
  w.hear('down', UNSURE);
  w.stop();
  w.pass(5000);
  assert.equal(w.take(), '');
});

test('在指的时候：划照样藏，点按不拿来叫四角；等的那一秒里开始指了也不叫', (t) => {
  const w = world(t);
  w.state.pointing = true;
  w.hear('down', EMPTY, 'down', 'swiped');
  assert.equal(w.take(), '藏');
  w.state.pointing = false;
  w.hear('down', UNSURE);
  w.state.pointing = true;
  w.pass(5000);
  assert.equal(w.take(), '');
});

test('iPhone：不是手指划的不算（接着键盘、触控板滚的），也不打断等着的那一秒', (t) => {
  const w = world(t);
  w.hear('swiped');
  assert.equal(w.take(), '');
  w.hear('down', 'swiped', 'swiped');
  assert.equal(w.take(), '藏', '一次手势一回');
  w.hear('down', OTHER, 'swiped');
  assert.equal(w.take(), '');
  w.hear('down', UNSURE, 'swiped');
  w.pass(UNSURE_MS);
  assert.equal(w.take(), '出');
});

test('Mac：滚了、点进输入框就让开；在指的时候滚是在找要指的，不让开；⌘\\ 什么时候都转', (t) => {
  const w = world(t, false);
  w.hear('swiped');
  assert.equal(w.take(), '藏');
  w.hear(OTHER, 'swiped');
  assert.equal(w.take(), '藏');
  w.state.pointing = true;
  w.hear('swiped', 'swiped');
  assert.equal(w.take(), '');
  w.hear('tuck');
  assert.equal(w.take(), '收');
  w.state.pointing = false;
  w.hear('tuck', 'swiped');
  assert.equal(w.take(), '收藏');
  const old = hearFingers({ motion: { swiped() {}, tapped() {} } }, () => false, false);
  old.hear({ kind: 'tuck' }); // 没有这个口子的外框：不出错
});

test('⌘\\ 不打断等着的那一秒', (t) => {
  const w = world(t);
  w.hear('down', UNSURE, 'tuck');
  w.pass(UNSURE_MS);
  assert.equal(w.take(), '收出');
});

test('随便点随便划：和逐毫秒数的笨办法一样', (t) => {
  const w = world(t);
  for (let seed = 1; seed <= 60; seed += 1) {
    const { next } = random(seed);
    let [clock, touched, waiting, finger] = [0, 0, false, false];
    const want = [];
    w.take();
    for (let i = 0; i < 40; i += 1) {
      const wait = Math.floor(next() * 1500);
      for (let ms = 0; ms < wait; ms += 1) {
        clock += 1;
        if (waiting && clock - touched === UNSURE_MS) { want.push('出'); waiting = false; }
      }
      w.pass(wait);
      const what = ['down', 'swiped', EMPTY, UNSURE, OTHER][Math.floor(next() * 5)];
      w.hear(what);
      if (what === 'swiped' && !finger) continue;
      [touched, waiting, finger] = [clock, what === UNSURE, what === 'down'];
      if (what === 'swiped') want.push('藏');
      if (what === EMPTY) want.push('出');
    }
    w.hear('ready');
    assert.equal(w.take(), want.join(''), `种子 ${seed}`);
  }
});
