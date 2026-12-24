import assert from 'node:assert/strict';
import test from 'node:test';
import { steady } from '../vendor/open-artifacts/packages/markdown-editor/src/steady.ts';

/** 一个假的正文：越窄每一行越高；计时到点、尺寸通知什么时候来，都由用例定。 */
function world(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let notify;
  globalThis.ResizeObserver = class {
    constructor(run) { notify = run; }
    observe() {}
    disconnect() {}
  };
  t.after(() => delete globalThis.ResizeObserver);
  const listeners = [];
  const scroller = { clientWidth: 640, clientHeight: 720, scrollTop: 0, addEventListener: (_, run) => listeners.push(run), removeEventListener() {} };
  const tall = () => 6400 / scroller.clientWidth;
  /** 第 `line` 行现在在屏幕上多高。 */
  const at = (line) => line * tall() - scroller.scrollTop;
  const hold = () => {
    const line = Math.ceil(scroller.scrollTop / tall());
    const was = at(line);
    return Object.assign(() => void (scroller.scrollTop = line * tall() - was), { still: () => at(line) === was, map() {} });
  };
  const rest = steady({ scroller, hold });
  const scroll = (top) => {
    scroller.scrollTop = top;
    for (const run of listeners) run();
  };
  return { scroller, at, rest, scroll, notify: () => notify(), wait: (ms) => t.mock.timers.tick(ms) };
}

test('正文变窄又变宽：眼前那一行留在原来的高度', (t) => {
  const { scroller, at, scroll, notify, wait } = world(t);
  scroll(500);
  wait(80);
  assert.equal(at(50), 0);
  for (const width of [320, 640]) {
    scroller.clientWidth = width;
    notify();
    assert.equal(at(50), 0, `宽 ${width}`);
    wait(80);
  }
});

test('尺寸变了、通知还没到时计时到点：不把重折后的位置当成人看的那一处', (t) => {
  const { scroller, at, rest, scroll, notify, wait } = world(t);
  scroll(500);
  wait(80);
  // 又有一次滚动的消息在等计时，这时正文变窄了，通知晚一帧。
  scroll(500);
  wait(40);
  scroller.clientWidth = 320;
  wait(60);
  assert.notEqual(at(50), 0);
  assert.equal(rest.resting().still(), false, '这时问，答的还是变窄之前');
  notify();
  assert.equal(at(50), 0);
});

test('尺寸变了又马上变回去、没有通知：滚到的新地方照样记上', (t) => {
  const { scroller, at, scroll, notify, wait } = world(t);
  scroll(500);
  wait(80);
  scroll(800);
  scroller.clientWidth = 320;
  wait(80);
  scroller.clientWidth = 640;
  wait(80);
  scroller.clientWidth = 320;
  notify();
  assert.equal(at(80), 0);
});
