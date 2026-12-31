// 镜头摆在哪。和页面的眼睛（转盘式，头永远朝上）同一套算法：角度的意思照 ../view.mjs，
// 「整个放进来」照页面那样拿点反复凑，近处远处切在哪也一样——人看到什么，这里画出什么。
import { directionOf, FOV } from '../view.mjs';
import { cross, dot, perspective } from './math.mjs';

/** 整个放进来时四周留的边（点），和页面左右留的一样。 */
const MARGIN = 14;
/** 边上再松一点。 */
const LOOSE = 1.12;
/** 凑近一件时比贴着边退远多少，最近到模型半径的几分之几。 */
const BACK_OFF = 1.35, NEAREST = 0.12;

/** 这个角度下镜头的右、上、后。 */
function axes(yaw, pitch) {
  const back = directionOf(yaw, pitch), right = [Math.cos(yaw), 0, -Math.sin(yaw)];
  return { right, up: cross(back, right), back };
}

/** 这些顶点数组（x y z 连着排）合起来的外框中心和半径（半条对角线）；没有点、或缩成一个点的半径记 1。 */
export function extent(arrays) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const array of arrays) {
    for (let i = 0; i < array.length; i++) {
      const v = array[i], k = i % 3;
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  }
  if (!(min[0] <= max[0])) return { center: [0, 0, 0], radius: 1 };
  const radius = Math.hypot(...max.map((v, k) => v - min[k])) / 2;
  return { center: min.map((v, k) => (v + max[k]) / 2), radius: Number.isFinite(radius) && radius > 0 ? radius : 1 };
}

/**
 * 从 `yaw`、`pitch` 看过去，把 `arrays` 里的点全放进 `w`×`h` 的画面：→ { yaw, pitch, dist, target }。
 * `big`：整个模型的半径。
 */
export function fit(arrays, { yaw, pitch, w, h, big }) {
  const { right, up, back } = axes(yaw, pitch), slope = Math.tan((FOV * Math.PI) / 360);
  const halfW = (slope * Math.max(80, w - 2 * MARGIN)) / h / LOOSE, halfH = (slope * Math.max(80, h - 2 * MARGIN)) / h / LOOSE;
  const target = extent(arrays).center;
  let far = big * 3;
  for (let round = 0; round < 12; round++) {
    let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
    for (const array of arrays) {
      for (let i = 0; i < array.length; i += 3) {
        const dx = array[i] - target[0], dy = array[i + 1] - target[1], dz = array[i + 2] - target[2];
        const z = Math.max(far * 0.05, far - (dx * back[0] + dy * back[1] + dz * back[2]));
        const x = (dx * right[0] + dy * right[1] + dz * right[2]) / z, y = (dx * up[0] + dy * up[1] + dz * up[2]) / z;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
    if (x0 > x1) break; // 一个点都没有
    for (let k = 0; k < 3; k++) target[k] += (right[k] * (x0 + x1) + up[k] * (y0 + y1)) * far / 2;
    far *= Math.max((x1 - x0) / 2 / halfW, (y1 - y0) / 2 / halfH, 0.2);
  }
  return { yaw, pitch, dist: Math.max(far, big * 0.06), target };
}

/** 凑近一件：照 {@link fit} 放进它，再退开一点，周围看得到一些。 */
export function closeUp(arrays, how) {
  const turn = fit(arrays, how);
  return { ...turn, dist: Math.max(turn.dist * BACK_OFF, how.big * NEAREST) };
}

/** `turn` 摆出来的镜头 → { view, proj }。`big`：整个模型的半径；`aspect`：宽比高。 */
export function cameraOf({ yaw, pitch, dist, target }, { big, aspect }) {
  const { right, up, back } = axes(yaw, pitch), eye = target.map((v, k) => v + back[k] * dist);
  const view = [right[0], up[0], back[0], 0, right[1], up[1], back[1], 0, right[2], up[2], back[2], 0, -dot(right, eye), -dot(up, eye), -dot(back, eye), 1];
  const near = Math.max(dist * 0.01, (dist - big * 3) * 0.5), far = dist + big * 4;
  return { view, proj: perspective(FOV, aspect, near, far) };
}
