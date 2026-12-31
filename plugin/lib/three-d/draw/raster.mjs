// 三角形 → 屏幕：切掉近平面以内的部分、分正反面、按像素走一遍。
// 屏幕坐标吸到 1/256 像素，相邻三角形之间不漏缝；正好压在共边上的像素只归一边。

const SNAP = 256;
/** 每个三角形记 12 个数（三个角各 x、y、z、1/w）和 7 个整数（见 {@link setup}）。 */
export const SCREEN = 12, REFS = 7;

/** 装不下了就翻倍的数组。一百万个三角形用普通数组攒要多占几倍内存。 */
function growing(Type, size) {
  let data = new Type(Math.max(64, size)), length = 0;
  return {
    add(values) {
      if (length + values.length > data.length) {
        const bigger = new Type(Math.max(data.length * 2, length + values.length));
        bigger.set(data);
        data = bigger;
      }
      for (let i = 0; i < values.length; i++) data[length++] = values[i];
    },
    get values() {
      return data.subarray(0, length);
    },
  };
}

/**
 * 把一批东西的三角形摆上屏幕。→ { screen, refs, barys, count }。
 * `refs` 每个三角形：第几件东西、用到的三个顶点、是不是正面、近平面切出来的重心坐标在 `barys` 第几个（没切过是 -1）、走向。
 */
export function setup(items, viewProj, width, height) {
  const size = items.reduce((n, it) => n + it.prim.indices.length / 3, 0);
  const screen = growing(Float64Array, size * SCREEN), refs = growing(Int32Array, size * REFS), barys = [];
  const m = viewProj;
  for (let n = 0; n < items.length; n++) {
    const it = items[n], p = it.position, count = p.length / 3, clip = new Float64Array(count * 4);
    for (let v = 0; v < count; v++) {
      const x = p[v * 3], y = p[v * 3 + 1], z = p[v * 3 + 2];
      for (let r = 0; r < 4; r++) clip[v * 4 + r] = m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r];
    }
    const idx = it.prim.indices, double = it.prim.material.double;
    const emit = (verts, bary, i0, i1, i2) => {
      const s = [];
      for (const c of verts) {
        const iw = 1 / c[3];
        s.push(Math.round((c[0] * iw * 0.5 + 0.5) * width * SNAP) / SNAP, Math.round((0.5 - c[1] * iw * 0.5) * height * SNAP) / SNAP, c[2] * iw, iw);
      }
      const area = (s[4] - s[0]) * (s[9] - s[1]) - (s[8] - s[0]) * (s[5] - s[1]);
      if (area === 0) return;
      const front = (area < 0) !== it.flip;
      if (!front && !double) return;
      screen.add(s);
      refs.add([n, i0, i1, i2, front ? 1 : 0, bary ? barys.push(bary) - 1 : -1, area > 0 ? 1 : 0]);
    };
    for (let t = 0; t + 2 < idx.length; t += 3) {
      const i0 = idx[t], i1 = idx[t + 1], i2 = idx[t + 2];
      const a = clip.subarray(i0 * 4, i0 * 4 + 4), b = clip.subarray(i1 * 4, i1 * 4 + 4), c = clip.subarray(i2 * 4, i2 * 4 + 4);
      let out = false; // 三个角都在同一面之外：整个看不见
      for (let k = 0; k < 3 && !out; k++) out = (a[k] > a[3] && b[k] > b[3] && c[k] > c[3]) || (a[k] < -a[3] && b[k] < -b[3] && c[k] < -c[3]);
      if (out) continue;
      const da = a[2] + a[3], db = b[2] + b[3], dc = c[2] + c[3];
      if (da >= 0 && db >= 0 && dc >= 0) {
        emit([a, b, c], null, i0, i1, i2);
        continue;
      }
      // 跨过近平面：切成一个多边形，记住每个新角在原三角形里的重心坐标
      const poly = [], src = [[a, [1, 0, 0], da], [b, [0, 1, 0], db], [c, [0, 0, 1], dc]];
      for (let k = 0; k < 3; k++) {
        const [u, ub, ud] = src[k], [v, vb, vd] = src[(k + 1) % 3];
        if (ud >= 0) poly.push([u, ub]);
        if (ud >= 0 !== vd >= 0) {
          const f = ud / (ud - vd);
          poly.push([[0, 1, 2, 3].map((e) => u[e] + (v[e] - u[e]) * f), ub.map((e, q) => e + (vb[q] - e) * f)]);
        }
      }
      for (let k = 1; k + 1 < poly.length; k++) emit([poly[0][0], poly[k][0], poly[k + 1][0]], [...poly[0][1], ...poly[k][1], ...poly[k + 1][1]], i0, i1, i2);
    }
  }
  return { screen: screen.values, refs: refs.values, barys, count: refs.values.length / REFS };
}

/** 第 `t` 个三角形盖到哪些像素，每个叫一次 `visit(像素号, x, y, 深度)`。回它扫过的格子数（估它花了多少工夫）。 */
export function cover(list, t, width, height, visit) {
  const s = list.screen, o = t * SCREEN;
  let x0 = s[o], y0 = s[o + 1], z0 = s[o + 2], x1 = s[o + 4], y1 = s[o + 5], z1 = s[o + 6], x2 = s[o + 8], y2 = s[o + 9], z2 = s[o + 10];
  if (!list.refs[t * REFS + 6]) [x1, x2, y1, y2, z1, z2] = [x2, x1, y2, y1, z2, z1];
  const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
  const left = Math.max(0, Math.ceil(Math.min(x0, x1, x2) - 0.5)), right = Math.min(width - 1, Math.floor(Math.max(x0, x1, x2) - 0.5));
  const top = Math.max(0, Math.ceil(Math.min(y0, y1, y2) - 0.5)), bottom = Math.min(height - 1, Math.floor(Math.max(y0, y1, y2) - 0.5));
  if (!(left <= right && top <= bottom)) return 0;
  // 正好压在边上的点只归「上边、左边」那一侧
  const e0 = y2 === y1 ? x2 > x1 : y2 < y1, e1 = y0 === y2 ? x0 > x2 : y0 < y2, e2 = y1 === y0 ? x1 > x0 : y1 < y0;
  for (let y = top; y <= bottom; y++) {
    const py = y + 0.5;
    for (let x = left; x <= right; x++) {
      const px = x + 0.5;
      const w0 = (x2 - x1) * (py - y1) - (y2 - y1) * (px - x1);
      if (w0 < 0 || (w0 === 0 && !e0)) continue;
      const w1 = (x0 - x2) * (py - y2) - (y0 - y2) * (px - x2);
      if (w1 < 0 || (w1 === 0 && !e1)) continue;
      const w2 = (x1 - x0) * (py - y0) - (y1 - y0) * (px - x0);
      if (w2 < 0 || (w2 === 0 && !e2)) continue;
      const z = (w0 * z0 + w1 * z1 + w2 * z2) / area;
      if (z <= 1) visit(y * width + x, x, y, z);
    }
  }
  return (right - left + 1) * (bottom - top + 1);
}

/** 屏幕上一点在原三角形里的重心坐标（透视校正过的），写进 `out`。 */
export function baryAt(list, t, px, py, out) {
  const s = list.screen, o = t * SCREEN;
  const x0 = s[o], y0 = s[o + 1], x1 = s[o + 4], y1 = s[o + 5], x2 = s[o + 8], y2 = s[o + 9];
  const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
  const l1 = ((px - x0) * (y2 - y0) - (x2 - x0) * (py - y0)) / area, l2 = ((x1 - x0) * (py - y0) - (px - x0) * (y1 - y0)) / area;
  let q0 = (1 - l1 - l2) * s[o + 3], q1 = l1 * s[o + 7], q2 = l2 * s[o + 11];
  const sum = q0 + q1 + q2;
  q0 /= sum;
  q1 /= sum;
  q2 /= sum;
  const c = list.refs[t * REFS + 5];
  if (c < 0) {
    out[0] = q0;
    out[1] = q1;
    out[2] = q2;
    return out;
  }
  const b = list.barys[c];
  out[0] = q0 * b[0] + q1 * b[3] + q2 * b[6];
  out[1] = q0 * b[1] + q1 * b[4] + q2 * b[7];
  out[2] = q0 * b[2] + q1 * b[5] + q2 * b[8];
  return out;
}
