// 页面的眼睛（model-editor/src/eye.ts，真 three）和后台的镜头对得上：同一个 turn、同样的宽高比，同一点落在同一处；
// 「整个放进来」（view.mjs 的 fit）在页面的眼睛里看确实都在、也够满。
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { cameraOf } from '../plugin/lib/three-d/draw/camera.mjs';
import { multiply } from '../plugin/lib/three-d/draw/math.mjs';
import * as view from '../plugin/lib/three-d/view.mjs';
import { random } from './fixtures/three-d/make.mjs';

const THREE = new URL('../plugin/node_modules/three/build/three.module.js', import.meta.url);
const skip = !existsSync(THREE) ? '没装 three' : !process.features.typescript && '这个 Node 不能直接载 .ts';

const page = async () => ({
  T: await import(THREE.href),
  newEye: (await import('../vendor/open-artifacts/packages/model-editor/src/eye.ts')).newEye,
});

/** 后台镜头下这一点在 `w`×`h` 画面上的 [x, y, 深度]。 */
function ours({ view: at, proj }, p, w, h) {
  const m = multiply(proj, at), clip = [0, 1, 2, 3].map((r) => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]);
  return [((clip[0] / clip[3] + 1) / 2) * w, ((1 - clip[1] / clip[3]) / 2) * h, clip[2] / clip[3]];
}

test('同一个 turn：页面的眼睛和后台的镜头把同一点投在同一处', { skip }, async (t) => {
  const { T, newEye } = await page(), { next: r } = random(7);
  let [worst, deep, seen] = [0, 0, 0];
  for (let round = 0; round < 400; round++) {
    const w = 320 + Math.floor(r() * 1600), h = 320 + Math.floor(r() * 1200), big = 10 ** (r() * 3 - 1);
    const turn = {
      yaw: (r() - 0.5) * 14,
      pitch: round % 10 === 0 ? (r() < 0.5 ? -1 : 1) * Math.PI / 2 : (r() - 0.5) * Math.PI,
      dist: big * (0.1 + r() * 8),
      target: [0, 1, 2].map(() => (r() - 0.5) * big * 4),
    };
    const eye = newEye(T, view);
    Object.assign(eye, { w, h, big });
    eye.set(turn);
    const camera = cameraOf(turn, { big, aspect: w / h });
    for (let n = 0; n < 60; n++) {
      const p = turn.target.map((v) => v + (r() - 0.5) * 0.8 * turn.dist);
      const [x, y, z] = ours(camera, p, w, h);
      if (!(x >= 0 && x <= w && y >= 0 && y <= h && z > -1 && z < 1)) continue; // 画面外、镜头后的不比
      const theirs = eye.toScreen(new T.Vector3(...p));
      worst = Math.max(worst, Math.hypot(theirs[0] - x, theirs[1] - y));
      deep = Math.max(deep, Math.abs(theirs[2] - z));
      seen++;
    }
  }
  t.diagnostic(`比了 ${seen} 个点：屏幕上最多差 ${worst.toExponential(1)} 像素，深度最多差 ${deep.toExponential(1)}`);
  assert.ok(seen > 3000, `只比到 ${seen} 个点`);
  assert.ok(worst < 0.5, `屏幕上差了 ${worst} 像素`);
  assert.ok(deep < 1e-6, `深度差了 ${deep}：近处远处切的不是一处`);
});

test('整个放进来：页面的眼睛里看，点在留出来那一块的正中，紧的那一头正好占 1/1.12，细长的斜着朝镜头也一样', { skip }, async () => {
  const { T, newEye } = await page(), { next: r } = random(11);
  for (let round = 0; round < 200; round++) {
    const w = 360 + Math.floor(r() * 1200), h = 480 + Math.floor(r() * 800);
    const insets = { top: r() * 90, right: r() * 40, bottom: r() * 120, left: r() * 40 };
    const sides = [0, 1, 2].map(() => 10 ** (r() * 2 - 1)), middle = [0, 1, 2].map(() => (r() - 0.5) * 20);
    const points = Array.from({ length: 30 }, () => middle.map((v, k) => v + (r() - 0.5) * sides[k]));
    const big = view.extent([points.flat()]).radius;
    const yaw = (r() - 0.5) * 7, pitch = (r() - 0.5) * 3;
    const turn = view.fit([points.flat()], { yaw, pitch, w, h, insets, big });
    assert.deepEqual([turn.yaw, turn.pitch], [yaw, pitch]);
    const eye = newEye(T, view);
    Object.assign(eye, { w, h, big, shift: [(insets.left - insets.right) / 2, (insets.top - insets.bottom) / 2] });
    eye.set(turn);
    const at = points.map((p) => eye.toScreen(new T.Vector3(...p)));
    const spread = [0, 1].map((k) => [Math.min(...at.map((q) => q[k])), Math.max(...at.map((q) => q[k]))]);
    const room = [[insets.left, w - insets.right], [insets.top, h - insets.bottom]];
    for (const k of [0, 1]) {
      const off = (spread[k][0] + spread[k][1]) / 2 - (room[k][0] + room[k][1]) / 2;
      assert.ok(Math.abs(off) < 0.5, `第 ${round} 轮偏了 ${off.toFixed(1)} 点`);
    }
    const full = Math.max(...[0, 1].map((k) => (spread[k][1] - spread[k][0]) / (room[k][1] - room[k][0])));
    assert.ok(Math.abs(full - 1 / 1.12) < 0.002, `第 ${round} 轮占了 ${full.toFixed(3)}`);
  }
  // 没有点、只有一个点、正对着镜头的一根细杆：给得出一个摆得出的镜头
  for (const points of [[], [1, 2, 3], [0, 0, -5, 0, 0, 5]]) {
    const turn = view.fit([points], { yaw: 0, pitch: 0, w: 800, h: 600, insets: { top: 0, right: 0, bottom: 0, left: 0 }, big: view.extent([points]).radius });
    assert.ok([turn.dist, ...turn.target].every(Number.isFinite) && turn.dist > 0, JSON.stringify(turn));
  }
});
