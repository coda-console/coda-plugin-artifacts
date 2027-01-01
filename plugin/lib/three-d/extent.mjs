// 一件现在占多大、最低点在哪：只有这里答，助手、面板的算法、页面问的是同一个。纯函数，不引 node:，也不解几何。
// 一件自己的网格先收成几十个「最靠外的点」（照原件静止的样子，模型坐标）；之后它怎么挪、转、缩，拿改动的矩阵带着这些点走，再包成框。
// 顶点谁手上有谁喂：后台进程解原件（child.mjs），页面用画面已有的。`outlines`：路径 → 一串数 [x, y, z, …]，自己没有网格的不在里面。
// 准到这一件自己对角线的百分之一上下（128 个方向，十份真模型里最差 1.3%）；没转过的一点不差。
import { shiftIn } from './edit.mjs';
import { join } from './parts.mjs';

/** 沿哪几个方向找最靠外的点：球面上匀开的 128 个，加上六个正对着轴的；三个数一个，摊平了算得快。 */
const DIRECTIONS = Float64Array.from([
  ...Array.from({ length: 128 }, (_, n) => {
    const y = 1 - (2 * n + 1) / 128, r = Math.sqrt(1 - y * y), a = n * Math.PI * (3 - Math.sqrt(5));
    return [r * Math.cos(a), y, r * Math.sin(a)];
  }),
  [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
].flat());
const MANY = DIRECTIONS.length / 3;

/**
 * 收一件的外形：几片网格一片片 `add`，最后 `points()` 一次。
 * `position`：三个一组的顶点；`indices`：画得到的是哪几个（几片共用一份顶点时别的不算），不给就是全部；`to`：这些顶点到模型坐标的矩阵（原件静止时），已经在了就不给。
 */
export function outliner() {
  const reach = new Float64Array(MANY).fill(-Infinity), at = new Float64Array(MANY * 3);
  let any = false;
  return {
    add(position, indices = null, to = null) {
      const count = position.length / 3, seen = indices && new Uint8Array(count);
      for (let n = 0, many = indices ? indices.length : count; n < many; n += 1) {
        const v = indices ? indices[n] : n;
        if (seen) {
          if (seen[v]) continue;
          seen[v] = 1;
        }
        const [a, b, c] = [position[v * 3], position[v * 3 + 1], position[v * 3 + 2]];
        const x = to ? to[0] * a + to[4] * b + to[8] * c + to[12] : a, y = to ? to[1] * a + to[5] * b + to[9] * c + to[13] : b, z = to ? to[2] * a + to[6] * b + to[10] * c + to[14] : c;
        if (!Number.isFinite(x + y + z)) continue;
        any = true;
        for (let d = 0; d < MANY; d += 1) {
          const far = DIRECTIONS[d * 3] * x + DIRECTIONS[d * 3 + 1] * y + DIRECTIONS[d * 3 + 2] * z;
          if (far > reach[d]) {
            reach[d] = far;
            at[d * 3] = x;
            at[d * 3 + 1] = y;
            at[d * 3 + 2] = z;
          }
        }
      }
    },
    /** 最靠外的那些点，一样的只留一个；一个顶点都没有回 null。 */
    points() {
      if (!any) return null;
      const out = new Map();
      for (let d = 0; d < MANY; d += 1) {
        const point = [at[d * 3], at[d * 3 + 1], at[d * 3 + 2]].map((v) => Number(v.toPrecision(9)) + 0);
        out.set(point.join(), point);
      }
      return [...out.values()].flat();
    },
  };
}

/** 一串点照 `m` 带过去以后的框 [最小 x,y,z, 最大 x,y,z]。 */
function around(points, m) {
  const out = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let n = 0; n < points.length; n += 3) {
    for (let k = 0; k < 3; k += 1) {
      const v = m ? m[k] * points[n] + m[4 + k] * points[n + 1] + m[8 + k] * points[n + 2] + m[12 + k] : points[n + k];
      if (v < out[k]) out[k] = v;
      if (v > out[k + 3]) out[k + 3] = v;
    }
  }
  return out;
}

/**
 * `paths` 里每一件现在占的框，连它底下的 → Map(路径 → [最小 x,y,z, 最大 x,y,z])，模型坐标；底下一个顶点都没有的不在里面。
 * `table`：带着改动的零件表（别先过 nowOf）。照静止的样子量：动画里的那一刻不归这里。
 */
export function extentsIn(table, outlines, paths) {
  const points = outlines instanceof Map ? outlines : new Map(Object.entries(outlines ?? {})), wanted = new Set(paths), out = new Map();
  for (const [path, mine] of points) {
    if (!table.has(path)) continue;
    let box;
    for (let at = path; at !== null; at = at === 'model' ? null : table.get(at).up === null ? 'model' : `parts/${table.get(at).up}`) {
      if (wanted.has(at)) out.set(at, join(out.get(at) ?? null, (box ??= around(mine, shiftIn(table, path)))));
    }
  }
  return out;
}

/** 送进面板算法那条线程的几样（连同 edit.mjs 的 KIT）。 */
export const KIT = Object.freeze({ around, extentsIn });
