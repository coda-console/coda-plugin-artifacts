// 批注指着的那一点：此刻在哪、从镜头看不看得见。两条规则都照页面（model-editor 的 world.ts 的 at、stage.ts 的 sight），
// 人看到的是实心还是淡的空心，这里画出来一样。记法见 ../README.md「批注里的位置」。
import { reach } from '../view.mjs';
import { cross, dot, IDENTITY } from './math.mjs';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vertex = (list, n) => [list[n * 3], list[n * 3 + 1], list[n * 3 + 2]];

/** 三角 abc 上离 `p` 最近的那一点落在哪：三个角各占几成。压扁成一条的算在头一个角上。 */
function nearest(p, a, b, c) {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a), d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return [1, 0, 0];
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return [0, 1, 0];
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return [1 - d1 / (d1 - d3), d1 / (d1 - d3), 0];
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return [0, 0, 1];
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return [1 - d2 / (d2 - d6), 0, d2 / (d2 - d6)];
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return [0, 1 - w, w];
  }
  const sum = va + vb + vc;
  return sum ? [va / sum, vb / sum, vc / sum] : [1, 0, 0];
}

/**
 * 那一点的世界坐标。`items`、`posed`：这一刻要画的东西和姿势（scene.mjs）；`mine(节点号)`：是不是那一件自己的网格。
 * 平常的件记的是节点的局部坐标，整个模型记的就是世界坐标。带骨骼的记的是网格没摆姿势时的坐标：
 * 找最近的那个三角和落在里头的哪儿，再用摆好姿势的三个角合出来。
 */
export function spotAt(items, posed, { part, point }, mine) {
  let best = null;
  for (const it of items) {
    if (!it.skinned || !mine(it.node)) continue;
    const { position, indices } = it.prim;
    for (let n = 0; n + 2 < indices.length; n += 3) {
      const corners = [indices[n], indices[n + 1], indices[n + 2]], [a, b, c] = corners.map((v) => vertex(position, v));
      const share = nearest(point, a, b, c);
      const off = sub([0, 1, 2].map((k) => a[k] * share[0] + b[k] * share[1] + c[k] * share[2]), point), away = dot(off, off);
      if (!best || away < best.away) best = { it, corners, share, away };
    }
  }
  if (best) {
    const now = best.corners.map((v) => vertex(best.it.position, v));
    return [0, 1, 2].map((k) => now[0][k] * best.share[0] + now[1][k] * best.share[1] + now[2][k] * best.share[2]);
  }
  const m = part === 'model' ? IDENTITY : posed.world[Number(part.slice('parts/'.length))];
  return [0, 1, 2].map((k) => m[k] * point[0] + m[4 + k] * point[1] + m[8 + k] * point[2] + m[12 + k]);
}

/**
 * 从 `eye` 看 `to`，中间有没有东西挡着。半透明（BLEND）的不算；单面的只算朝着眼睛的那一面；镂空的按整片算。
 * `big`：整个模型的半径，贴着那一点的面不算挡。
 */
export async function covered(items, eye, to, big, tick = async () => {}) {
  const way = sub(to, eye), far = Math.hypot(...way), d = way.map((v) => v / far), limit = reach(far, big);
  for (const { prim, position, flip } of items) {
    const { mode, double } = prim.material, indices = prim.indices;
    if (mode === 'BLEND') continue;
    for (let n = 0; n + 2 < indices.length; n += 3) {
      const a = vertex(position, indices[n]), e1 = sub(vertex(position, indices[n + 1]), a), e2 = sub(vertex(position, indices[n + 2]), a);
      const h = cross(d, e2), det = dot(e1, h);
      if (det === 0 || (!double && (flip ? det > 0 : det < 0))) continue;
      const s = sub(eye, a), u = dot(s, h) / det;
      if (u < 0 || u > 1) continue;
      const q = cross(s, e1), v = dot(d, q) / det;
      if (v < 0 || u + v > 1) continue;
      const t = dot(e2, q) / det;
      if (t >= 0 && t <= limit) return true;
    }
    await tick();
  }
  return false;
}
