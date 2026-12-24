// 调整面板那一块什么时候收紧：完整排法放不下才收。节点和观察者是假的，只认它们的关系：这一段要多高、给它多高。
import assert from 'node:assert/strict';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';

const { watchFit } = await editorSource()('editor-kit/src/tune/fit');

/** `full`、`compact`：两种排法各要多高；`room`：装它的地方给多高。 */
function scene({ full = 200, compact = 150, room = 300 } = {}) {
  const size = { full, compact, room };
  const attrs = new Set();
  const listeners = new Set();
  const observers = new Set();
  let frames = [];
  class Observer {
    constructor(run) {
      this.run = run;
      this.seen = [];
      observers.add(this);
    }
    observe(node) {
      this.seen.push(node);
    }
    disconnect() {
      observers.delete(this);
    }
  }
  class Sizes extends Observer {}
  class Styles extends Observer {}
  const win = {
    ResizeObserver: Sizes,
    MutationObserver: Styles,
    requestAnimationFrame: (run) => frames.push(run),
    cancelAnimationFrame: (id) => (frames[id - 1] = null),
    addEventListener: (type, run) => listeners.add(run),
    removeEventListener: (type, run) => listeners.delete(run),
  };
  const need = () => (attrs.has('data-compact') ? size.compact : size.full);
  const region = {
    get scrollHeight() {
      return Math.max(need(), size.room);
    },
    get clientHeight() {
      return size.room;
    },
  };
  // 影子根里的那一块：往上是影子根，再往上是挂着它的元素和它的父亲。
  const outer = { nodeType: 1, parentNode: null };
  const host = { nodeType: 1, parentNode: outer };
  const shadow = { nodeType: 11, parentNode: null, host };
  const block = {
    nodeType: 1,
    parentNode: shadow,
    ownerDocument: { defaultView: win },
    querySelector: () => region,
    querySelectorAll: () => [region],
    setAttribute: (name) => attrs.add(name),
    removeAttribute: (name) => attrs.delete(name),
  };
  const run = () => {
    const now = frames;
    frames = [];
    for (const frame of now) frame?.();
  };
  return {
    size,
    block,
    outer,
    host,
    compact: () => attrs.has('data-compact'),
    /** 尺寸观察者、上面改样式、窗口变了：各来一下，跑掉排着的那一帧。 */
    resized: () => ([...observers].find((one) => one instanceof Sizes).run(), run()),
    restyled: () => ([...observers].find((one) => one instanceof Styles).run(), run()),
    window: () => ([...listeners].forEach((one) => one()), run()),
    watched: () => [...observers].find((one) => one instanceof Styles).seen,
    left: () => [observers.size, listeners.size, frames.filter(Boolean).length],
  };
}

test('放得下用完整的排法，放不下才收紧', () => {
  const roomy = scene();
  watchFit(roomy.block);
  assert.equal(roomy.compact(), false);
  const tight = scene({ room: 180 });
  watchFit(tight.block);
  assert.equal(tight.compact(), true);
});

test('收紧以后装得下也不松回去；装它的地方真放宽了才松', () => {
  const at = scene({ full: 200, compact: 150, room: 180 });
  watchFit(at.block);
  at.resized();
  at.resized();
  assert.equal(at.compact(), true);
  at.size.room = 260;
  at.restyled();
  assert.equal(at.compact(), false);
  at.size.room = 120;
  at.window();
  assert.equal(at.compact(), true);
});

test('上面各层改样式都看着，跨出影子根', () => {
  const at = scene();
  watchFit(at.block);
  assert.deepEqual(at.watched(), [at.host, at.outer]);
});

test('停下以后什么都不留', () => {
  const at = scene();
  const stop = watchFit(at.block);
  stop();
  assert.deepEqual(at.left(), [0, 0, 0]);
});
