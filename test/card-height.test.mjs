// 批注气泡多高要告诉正文，正文照着让出地方。在尺寸回调里当场让，层级更浅的正文这一帧派不到，浏览器就报尺寸观察循环。
import assert from 'node:assert/strict';
import test from 'node:test';
import { followHeight } from '../vendor/open-artifacts/packages/markdown-editor/src/card-height.ts';

/** 假的窗口：帧要自己放，尺寸回调要自己叫。 */
function view() {
  const frames = new Map();
  let next = 0;
  let report = null;
  return {
    report: () => report?.(),
    frame: () => { for (const [id, run] of [...frames]) { frames.delete(id); run(); } },
    requestAnimationFrame: (run) => { frames.set(++next, run); return next; },
    cancelAnimationFrame: (id) => frames.delete(id),
    ResizeObserver: class {
      constructor(changed) { report = changed; }
      observe() {}
      disconnect() { report = null; }
    },
  };
}

test('气泡长高了：尺寸回调里先不告诉正文，下一帧告诉最后的高度', () => {
  const page = view();
  const card = { offsetHeight: 158 };
  const told = [];
  followHeight(card, (height) => told.push(height), page);
  assert.deepEqual(told, [158], '一出来就要告诉');
  card.offsetHeight = 188;
  page.report();
  assert.deepEqual(told, [158], '在尺寸回调里当场告诉了');
  card.offsetHeight = 208;
  page.report();
  page.frame();
  assert.deepEqual(told, [158, 208], '一帧里变了两次只告诉一次');
});

test('还没到下一帧气泡就关了：不再告诉', () => {
  const page = view();
  const card = { offsetHeight: 158 };
  const told = [];
  const stop = followHeight(card, (height) => told.push(height), page);
  card.offsetHeight = 188;
  page.report();
  stop();
  page.frame();
  assert.deepEqual(told, [158]);
});
