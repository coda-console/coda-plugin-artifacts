// 镜头：画布和屏幕之间只在 camera.ts 一处换。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createCamera } from '../vendor/open-artifacts/packages/image-editor/src/camera.ts';
import { random } from './support/random.mjs';

const [W, H] = [4000, 3000];
const open = () => createCamera({ paper: () => ({ w: W, h: H }), room: () => ({ w: 1000, h: 700, top: 50, bottom: 90, side: 20 }) });
const near = (got, want, what) => got.forEach((one, i) => assert.ok(Math.abs(one - want[i]) < 1e-6, `${what}：${got}，该是 ${want}`));

test('画布上的点、一块换到屏幕，再换回来还是它；放大、挪开以后也一样', () => {
  const [camera, { next: rand }] = [open(), random(1004000)];
  const some = (long) => (rand() * 3 - 1) * long;
  for (let round = 0; round < 300; round += 1) {
    if (rand() < 0.5) camera.zoomTo(0.05 + rand() * 8, [some(1000), some(700)]);
    else camera.pan(camera.get(), some(600), some(600));
    const [a, b] = [[some(W), some(H)], [some(W), some(H)]];
    near(camera.fromScreen(camera.toScreen(a)), a, '来回');
    assert.deepEqual(camera.boxToScreen([...a, ...b]), [...camera.toScreen(a), ...camera.toScreen(b)]);
    const { x, y, zoom } = camera.get();
    near(camera.toScreen(a), [a[0] * zoom + x, a[1] * zoom + y], '照镜头说的那几个数');
  }
});

test('让一点居中：停在没被压住的那一块的正中；靠边的只挪到边上；整张放得下的不动', () => {
  const camera = open();
  camera.fit();
  const whole = camera.get();
  camera.center([100, 100]);
  near([camera.get().x, camera.get().y], [whole.x, whole.y], '整张放着');

  camera.zoomTo(2, [500, 300]);
  camera.center([2100, 1300]);
  near(camera.toScreen([2100, 1300]), camera.middle(), '中间的一点');
  camera.center([0, 0]);
  const [x, y] = camera.toScreen([0, 0]);
  assert.ok(x < camera.middle()[0] && y < camera.middle()[1], '左上角外面不露太多空');
});

test('裁的时候要看全的一块可以从画布外面起；框太小就凑近它，最多四倍；换台面时框在屏幕上不动，还算整张放着', () => {
  let paper = { x: -400, y: -300, w: W + 400, h: H + 300 };
  let near = null;
  const camera = createCamera({ paper: () => paper, near: () => near, room: () => ({ w: 1000, h: 700, top: 50, bottom: 90, side: 20 }) });
  camera.fit();
  const all = camera.boxToScreen([-400, -300, W, H]);
  assert.ok(all[0] >= 20 && all[1] >= 50 && all[2] <= 980 && all[3] <= 610, `${all}`);
  assert.ok(Math.abs(all[0] + all[2] - 1000) < 1e-6, '左右正中');

  near = { box: [1000, 1000, 1200, 1150], least: 120 };
  camera.fit();
  const [l, t, r, b] = camera.boxToScreen(near.box);
  assert.ok(Math.abs(b - t - 120) < 1e-6 && camera.get().fitted, `框的短边 ${b - t}`);
  assert.ok(Math.abs((l + r) / 2 - camera.middle()[0]) < 1e-6);
  near = { box: [1000, 1000, 1010, 1010], least: 120 };
  camera.fit();
  assert.equal(camera.get().zoom, 4);

  const { x, y } = camera.get();
  camera.shift(30, -20);
  assert.deepEqual([camera.get().x - x, camera.get().y - y, camera.get().fitted], [30, -20, true]);
  near = null;
  camera.again();
  assert.equal(camera.get().zoom, camera.whole());
  // 没有动画的地方一步到。
  camera.zoomTo(3, [100, 100]);
  camera.glide();
  assert.equal(camera.get().zoom, camera.whole());
  paper = { w: W, h: H };
  camera.again();
  const flat = camera.boxToScreen([0, 0, W, H]);
  assert.ok(Math.abs(flat[0] + flat[2] - 1000) < 1e-6);
});

test('滑到一半：看到的是走到的那里，谁一动手就当已经到了', () => {
  const frames = [];
  const before = { document: globalThis.document, matchMedia: globalThis.matchMedia, requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame };
  Object.assign(globalThis, { document: { visibilityState: 'visible' }, matchMedia: () => ({ matches: false }), requestAnimationFrame: (f) => frames.push(f), cancelAnimationFrame: (n) => { frames[n - 1] = null; } });
  try {
    const camera = open();
    camera.fit();
    const end = { ...camera.get() };
    camera.zoomTo(2, [500, 300]);
    const start = camera.get().zoom;
    camera.glide();
    const step = (now) => frames.splice(0).forEach((f) => f?.(now));
    step(1000);
    step(1060);
    const { zoom, fitted } = camera.get();
    assert.ok(zoom < start && zoom > end.zoom && fitted, `走到 ${zoom}`);
    camera.shift(5, 0);
    assert.deepEqual([camera.get().zoom, camera.get().x], [end.zoom, end.x + 5]);
    step(1120);
    assert.equal(camera.get().x, end.x + 5, '停了的不再往前走');
    camera.zoomTo(2, [500, 300]);
    camera.glide();
    for (const now of [2000, 2050, 2100, 2200]) step(now);
    assert.deepEqual(camera.get(), end);
    camera.zoomTo(2, [500, 300]);
    camera.glide();
    step(3000);
    step(3050);
    camera.put({ x: 2000, y: 1500, zoom: 3 });
    const kept = { ...camera.get() };
    for (const now of [3100, 3300]) step(now);
    assert.deepEqual(camera.get(), kept);
  } finally {
    Object.assign(globalThis, before);
  }
});
