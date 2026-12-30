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
