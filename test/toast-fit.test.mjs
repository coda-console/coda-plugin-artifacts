// 提示条限高要看尺寸变化。限高的钩子会在组件库量提示条的尺寸回调里被当场重跑，那里开始看一个新元素，浏览器这一帧派不到，就报尺寸观察循环。
import assert from 'node:assert/strict';
import test from 'node:test';
import { watchSizes } from '../vendor/open-artifacts/packages/ui/src/toast-fit.ts';

/** 假的窗口：记下在看谁，帧要自己放。 */
function view() {
  const seen = [];
  const frames = new Map();
  let next = 0;
  let report = null;
  return {
    seen,
    report: () => report?.(),
    frame: () => { for (const [id, run] of [...frames]) { frames.delete(id); run(); } },
    requestAnimationFrame: (run) => { frames.set(++next, run); return next; },
    cancelAnimationFrame: (id) => frames.delete(id),
    ResizeObserver: class {
      constructor(changed) { report = changed; }
      observe(node) { seen.push(node); }
      disconnect() { seen.length = 0; report = null; }
    },
  };
}

test('提示条的尺寸到下一帧才开始看，不在调用它的那一下里看', () => {
  const page = view();
  let told = 0;
  const stop = watchSizes(['卡片', '标题'], () => { told += 1; }, page);
  assert.deepEqual(page.seen, [], '当场就开始看了');
  page.frame();
  assert.deepEqual(page.seen, ['卡片', '标题']);
  page.report();
  assert.equal(told, 1);
  stop();
  assert.deepEqual(page.seen, []);
});

test('还没到下一帧这批提示就换掉了：旧的不再开始看', () => {
  const page = view();
  watchSizes(['卡片'], () => {}, page)();
  page.frame();
  assert.deepEqual(page.seen, []);
});
