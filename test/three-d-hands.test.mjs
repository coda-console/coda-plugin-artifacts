// 三维上的手（model-editor/src/hands.ts）怎么收尾：一根手指没了只放那一根；整个收掉什么都不留；正框着时镜头不动。
import assert from 'node:assert/strict';
import test from 'node:test';
import { connectHands } from '../vendor/open-artifacts/packages/model-editor/src/hands.ts';

class Node {
  listeners = new Map();
  captured = new Set();
  addEventListener(type, run) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), run]); }
  removeEventListener(type, run) { this.listeners.set(type, (this.listeners.get(type) ?? []).filter((one) => one !== run)); }
  fire(type, event = {}) {
    for (const run of this.listeners.get(type) ?? []) run({ type, target: this, preventDefault() {}, composedPath: () => [], ...event });
  }
  setPointerCapture(id) { this.captured.add(id); }
  releasePointerCapture(id) { this.captured.delete(id); }
}

/** 一页假的：记下镜头动了什么、框收成什么样。`touch`：手机。 */
function page(t, { touch = false, grip = false } = {}) {
  const had = globalThis.window;
  globalThis.window = Object.assign(new Node(), { setTimeout, clearTimeout });
  const box = new Node();
  const content = Object.assign(new Node(), { querySelector: () => box, focus() {}, toggleAttribute() {}, getBoundingClientRect: () => ({ x: 0, y: 0 }) });
  const moved = [], frames = [];
  const stage = {
    eye: { pan: () => moved.push('pan'), turn: () => moved.push('turn'), zoom: () => moved.push('zoom') },
    zoom: () => moved.push('zoom'), gliding: () => false, hold() {}, soon() {}, playing: () => false, time: () => 0, hitNear: () => null, hitAt: () => null,
  };
  const boxing = { may: () => true, arm() {}, start: () => frames.push('start'), move() {}, end: (commit) => frames.push(commit ? 'done' : 'drop'), got: () => null };
  const taps = [], gripped = [];
  const grips = { grab: () => grip, pull: () => gripped.push('pull'), release: (keep) => gripped.push(keep ? 'keep' : 'drop'), near: () => false };
  const hands = connectHands({ content, stage, touch, grips, undo: () => gripped.push('undo'), redo: () => gripped.push('redo'), tug() {}, tap: () => taps.push(1), picking: () => false, box: boxing, twice() {}, play() {}, escape: () => false });
  t.after(() => {
    hands.stop();
    globalThis.window = had;
  });
  let clock = 0;
  const pointer = (type, id, x, y, more = {}) => box.fire(type, { pointerId: id, clientX: x, clientY: y, button: 0, pointerType: touch ? 'touch' : 'mouse', timeStamp: (clock += 500), ...more });
  const down = (id, x, y, more) => pointer('pointerdown', id, x, y, more);
  const move = (id, x, y) => pointer('pointermove', id, x, y);
  /** 浏览器抬手：先 pointerup，再丢掉指针捕获。 */
  const up = (id, x = 0, y = 0) => {
    pointer('pointerup', id, x, y);
    pointer('lostpointercapture', id, x, y);
  };
  /** 拖一下，回答镜头动了什么。 */
  const drag = (id, x = 100, y = 100) => {
    moved.length = 0;
    down(id, x, y);
    move(id, x + 40, y + 30);
    return [...new Set(moved)];
  };
  return { gripped, hands, box, content, moved, frames, taps, pointer, down, move, up, drag };
}

test('捏着抬起一根、再放回去，还是捏；抬手之后跟着来的丢捕获不把另一根也忘了', (t) => {
  const p = page(t, { touch: true });
  p.down(1, 100, 100);
  p.down(2, 200, 100);
  p.move(2, 260, 100);
  assert.ok(p.moved.includes('zoom'));
  p.up(2, 260, 100);
  assert.deepEqual(p.drag(3, 220, 100), ['pan', 'zoom']);
});

for (const [name, drop] of [
  ['窗口丢了焦点', () => globalThis.window.fire('blur')],
  ['按 Esc', () => globalThis.window.fire('keydown', { key: 'Escape' })],
  ['标签切走、换了画面', (p) => p.hands.drop()],
]) {
  test(`${name}：记着的手指全忘掉、抓着的指针放掉，回来按一根就是转`, (t) => {
    const p = page(t, { touch: true });
    p.down(1, 100, 100);
    p.down(2, 200, 100);
    drop(p);
    assert.deepEqual([...p.box.captured], []);
    assert.deepEqual(p.drag(3), ['turn']);
    p.up(3);
    // 按着一根的时候收掉：那一下不算点。
    p.down(4, 100, 100);
    drop(p);
    p.up(4, 100, 100);
    assert.equal(p.taps.length, 0);
  });
}

test('没等到抬手就丢了指针捕获：只放那一根；里头的元素丢的不算', (t) => {
  const p = page(t, { touch: true });
  p.down(1, 100, 100);
  p.box.fire('lostpointercapture', { pointerId: 1, target: new Node() });
  p.moved.length = 0;
  p.move(1, 150, 150);
  assert.deepEqual(p.moved, ['turn']);
  p.pointer('lostpointercapture', 1, 150, 150);
  assert.deepEqual(p.drag(2), ['turn']);
});

test('正框着时丢了指针捕获：框作废', (t) => {
  const p = page(t);
  p.down(1, 100, 100, { shiftKey: true });
  p.move(1, 160, 160);
  p.pointer('lostpointercapture', 1, 160, 160);
  assert.deepEqual(p.frames, ['start', 'drop']);
});

test('正框着时镜头不动：滚轮、触控板捏合都不理，整页也不跟着滚', (t) => {
  const p = page(t);
  p.down(1, 100, 100, { shiftKey: true });
  p.move(1, 160, 160);
  p.moved.length = 0;
  let held = 0;
  const event = { target: { closest: () => null }, clientX: 10, clientY: 10, deltaMode: 0, deltaX: 0, deltaY: 120, preventDefault: () => (held += 1) };
  p.content.fire('wheel', event);
  p.content.fire('wheel', { ...event, ctrlKey: true, deltaY: 4 });
  p.content.fire('gesturestart', { ...event, scale: 1 });
  p.content.fire('gesturechange', { ...event, scale: 1.5 });
  assert.deepEqual([p.moved, held], [[], 4]);
  p.up(1, 160, 160);
  p.content.fire('wheel', { ...event, ctrlKey: true, deltaY: 4 });
  assert.deepEqual(p.moved, ['zoom']);
});

test('从手柄上起手才是挪，镜头不动；没拖就松手照点算；第二根手指、Esc、丢了捕获都作废', (t) => {
  const p = page(t, { touch: true, grip: true });
  assert.deepEqual(p.drag(1), []);
  p.up(1);
  assert.deepEqual(p.gripped.splice(0), ['pull', 'keep']);
  p.down(2, 100, 100);
  p.move(2, 104, 103);
  p.up(2);
  assert.deepEqual([p.gripped.splice(0), p.taps.length], [['drop'], 1]);
  for (const stop of [() => p.down(9, 200, 100), () => globalThis.window.fire('keydown', { key: 'Escape' }), () => p.pointer('lostpointercapture', 3, 0, 0), () => p.pointer('pointercancel', 3, 0, 0)]) {
    p.drag(3);
    stop();
    assert.deepEqual(p.gripped.splice(0), ['pull', 'drop']);
    p.hands.drop();
    p.gripped.length = 0;
  }
  globalThis.window.fire('keydown', { key: 'z', metaKey: true });
  globalThis.window.fire('keydown', { key: 'Z', metaKey: true, shiftKey: true });
  assert.deepEqual(p.gripped, ['undo', 'redo']);
});
