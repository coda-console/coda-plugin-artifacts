// 圈的一块按像素存时的两样算式：格子怎么定（一格多大、能圈到哪、存哪个框），和画布上某一块的蒙版怎么从格子里取。页面、页面的后台线程、模块跑同一份，不引 node: 模块。
//
// 规矩和 core.mjs 一样：只用加减乘除、开方和查表，哪边算都一个字节不差。
//
// 取样的坐标：画布第 (X, Y) 格的正中 (X + 0.5, Y + 0.5) 经九个数换成「框里第几格」(u, v)，连续的数，蒙版第 i 格占 i～i+1。
// 框外（u 不在 0～of 的宽）是 0；框内贴边的地方照抄最外一格，不和外面的 0 掺。
import { blur, boundsOf, reachOf } from './core.mjs';
import { LIMITS, inverse } from './doc.mjs';
import { KIT } from './frame.mjs';

// ---- 格子 ----
// 一格是 k × k 个原图点，都照整格对齐；下面的「地界」「框」是 [左, 上, 右, 下]，数的是格子。存进文档的 box 是原图上的 [x, y, 宽, 高]，每个数都是 k 的倍数。

const MOST_ALONG = 4096; // 照片长边最多分成这么多格
const MOST_SIDE = LIMITS.cells; // 一边最多这么多格
const NEAR = 1, OUT = 2; // 离边不到这么近（格）的，往外推这么远

/** 一格是几乘几个原图点。只看照片多大，裁没裁、圈多大都不管；这一圈头一次变成像素时定，以后一直是它。 */
export const cellOf = (w, h) => Math.max(1, Math.ceil(Math.max(w, h) / MOST_ALONG));

/**
 * 能圈到哪（地界）：`points` 是原图上的点（露着的照片那一圈，或者画面的四个角），往外凑成整格。
 * `about`：这一圈的正中，原图上的点；一边超过上限时以它为准两头收，不给就是地界自己的正中。
 */
export function roomOf(points, cell, about) {
  const side = (i) => {
    const all = points.map((point) => point[i] / cell);
    // 换过来的数会差在小数末位，差那么一点的不多凑一格。
    const from = Math.floor(Math.min(...all) + 1e-6), to = Math.ceil(Math.max(...all) - 1e-6);
    if (to - from <= MOST_SIDE) return [from + 0, to + 0]; // 去掉 -0
    const middle = about ? about[i] / cell : (from + to) / 2;
    const start = Math.min(to - MOST_SIDE, Math.max(from, Math.round(middle) - MOST_SIDE / 2));
    return [start, start + MOST_SIDE];
  };
  const [left, right] = side(0), [top, bottom] = side(1);
  return [left, top, right, bottom];
}

/**
 * 地界连上这一圈原来占着的框：后来裁小了的，裁掉的那一头一格不变地留着。
 * 助手圈的能远在画外：并起来一边超过上限的，地界整个留着，剩下的份额两头平分给框伸出去的部分，哪头用不完给另一头。
 */
export function roomWith(room, box) {
  if (!box) return room;
  const side = (i) => {
    const spare = MOST_SIDE - (room[i + 2] - room[i]), before = Math.max(0, room[i] - box[i]), after = Math.max(0, box[i + 2] - room[i + 2]);
    const first = before + after <= spare ? before : Math.min(before, Math.max(Math.floor(spare / 2), spare - after));
    return [room[i] - first, room[i + 2] + Math.min(after, spare - first)];
  };
  const [left, right] = side(0), [top, bottom] = side(1);
  return [left, top, right, bottom];
}

/**
 * 离露着的照片的边不到一格的，往外推两格：边多半不在整格上，不推的话最外一圈只盖住半格，调色以后留一条淡线。
 * `shown`：露着的照片，画面上凸的一圈，哪个方向绕都行；`cell`：一格在画面上多大。已经在外面一格以上的不动。
 */
export function pushedOut(point, shown, cell) {
  let [x, y] = point, twice = 0; // 两倍的面积，带正负：绕的方向
  shown.forEach(([ax, ay], i) => {
    const [bx, by] = shown[(i + 1) % shown.length];
    twice += ax * by - bx * ay;
  });
  const turn = twice < 0 ? -1 : 1;
  shown.forEach(([ax, ay], i) => {
    const [bx, by] = shown[(i + 1) % shown.length], long = Math.sqrt((bx - ax) * (bx - ax) + (by - ay) * (by - ay));
    if (long < 1e-9) return;
    const nx = ((by - ay) / long) * turn, ny = (-(bx - ax) / long) * turn; // 朝外
    const inside = -((x - ax) * nx + (y - ay) * ny);
    if (inside >= NEAR * cell || inside <= -NEAR * cell) return;
    x += nx * OUT * cell;
    y += ny * OUT * cell;
  });
  return [x, y];
}

/** 存的时候的框：收到有东西为止再留两格空的，碰到地界的那一侧不留。 */
export const boxIn = (room, [left, top, right, bottom]) => [Math.max(room[0], left - 2), Math.max(room[1], top - 2), Math.min(room[2], right + 2), Math.min(room[3], bottom + 2)];

// ---- 取样 ----

const EDGE = 1e-6;
const STILL = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** doc.mjs 的六个数的反，写成九个数。 */
const unaim = (aim) => {
  const [a, b, c, d, e, f] = inverse(aim);
  return [a, c, e, b, d, f, 0, 0, 1];
};

/**
 * 画布 → 框里的格子。
 * - `back`：平面 → 原图的九个数（planeOf 的 back；没裁就不给）。
 * - `across` `down`：画布一格是平面几个点（平面宽 ÷ 画布宽）。
 * - `by`：跟着一层走的（followed 的 rider），那一层在平面上挪了多少（offsetOnPlane）；给了它就不走 `back`。
 * - `aim`：followed 的 map（圈的那一刻 → 现在的原图），六个数。
 * - `box` [x, y, w, h]：蒙版盖着原图的哪一块；`of` [w, h]：蒙版多少格。
 */
export function gridMap({ back = STILL, across = 1, down = across, by = null, aim = null, box: [x, y, w, h], of: [ow, oh] }) {
  let m = [across, 0, 0, 0, down, 0, 0, 0, 1];
  m = KIT.times(by ? [1, 0, -by[0], 0, 1, -by[1], 0, 0, 1] : back, m);
  if (aim) m = KIT.times(unaim(aim), m);
  return KIT.times([ow / w, 0, (-x * ow) / w, 0, oh / h, (-y * oh) / h, 0, 0, 1], m);
}

/** 一张蒙版 { w, h, data } 和它缩过一半的那几档。用到哪一档做到哪一档；整数平均，单数的那一边最后一格照抄。 */
export function mipsOf(mask) {
  const made = [mask];
  return {
    of: [mask.w, mask.h],
    level(want) {
      while (made.length <= want) {
        const { w, h, data } = made[made.length - 1], W = (w + 1) >> 1, H = (h + 1) >> 1, out = new Uint8Array(W * H);
        for (let y = 0; y < H; y++) {
          const a = 2 * y * w, b = 2 * y + 1 < h ? a + w : a;
          for (let x = 0; x < W; x++) {
            const i = 2 * x, j = i + 1 < w ? i + 1 : i;
            out[y * W + x] = (data[a + i] + data[a + j] + data[b + i] + data[b + j] + 2) >> 2;
          }
        }
        made.push({ w: W, h: H, data: out });
      }
      return made[want];
    },
  };
}

/** (X, Y) 处画布走一格，蒙版走几格（两个方向里大的那个），回平方。消失线那一头回 0。 */
function stepAt([a, b, c, d, e, f, g, h, i], X, Y) {
  const k = g * X + h * Y + i;
  if (!(k > 0)) return 0;
  const u = (a * X + b * Y + c) / k, v = (d * X + e * Y + f) / k;
  const ux = (a - u * g) / k, vx = (d - v * g) / k, uy = (b - u * h) / k, vy = (e - v * h) / k;
  return Math.max(ux * ux + vx * vx, uy * uy + vy * vy);
}

/**
 * 备料：`map` 是 gridMap 的结果，`ring` 是框的四个角在画布上的位置（frame.mjs 的 followed 换到平面上，再 ÷ across、down）。
 * 用哪一档整层定一次（照这一圈正中那一处），按块、按整张一样。
 */
export function pixelSource(mips, map, ring) {
  const middle = [0, 1].map((k) => (Math.min(...ring.map((p) => p[k])) + Math.max(...ring.map((p) => p[k]))) / 2);
  let f = stepAt(map, middle[0], middle[1]), level = 0;
  while (f >= 4 && level < 8) {
    f /= 4;
    level++;
  }
  return { mips, map, ring, level };
}

/** 这一圈画在画布上占哪儿：{ at, w, h }。反过来的是整张画布。 */
export function pixelBounds(src, feather, invert, w, h) {
  return invert ? { at: [0, 0], w, h } : boundsOf(src.ring, feather, w, h);
}

/** 画布上 [x0, y0] 起 w × h 那么大一截，取样，不羽化。 */
function sample({ mips, map: [a, b, c, d, e, f, g, h, i], level }, x0, y0, w, tall, out) {
  const [ow, oh] = mips.of, { w: lw, h: lh, data } = mips.level(level), s = 1 / (1 << level), X = lw - 1, Y = lh - 1;
  const flat = g === 0 && h === 0 && i === 1;
  for (let y = 0, o = 0; y < tall; y++) {
    // 每一点都照画布上的绝对格号算，一步都不累加：按块取和整张取才一样。
    const v = y0 + y + 0.5, nx = b * v + c, ny = e * v + f, nk = h * v + i;
    for (let x = 0; x < w; x++, o++) {
      const u = x0 + x + 0.5;
      let px = a * u + nx, py = d * u + ny;
      if (!flat) {
        const k = g * u + nk;
        if (!(k > 0)) continue; // 消失线那一头
        px /= k;
        py /= k;
      }
      if (!(px >= -EDGE && py >= -EDGE && px <= ow + EDGE && py <= oh + EDGE)) continue;
      let cx = px * s - 0.5, cy = py * s - 0.5;
      cx = cx < 0 ? 0 : cx > X ? X : cx;
      cy = cy < 0 ? 0 : cy > Y ? Y : cy;
      const ix = cx | 0, iy = cy | 0, fx = ((cx - ix) * 256 + 0.5) | 0, fy = ((cy - iy) * 256 + 0.5) | 0;
      const p = iy * lw + ix, q = iy < Y ? p + lw : p, r = ix < X ? 1 : 0;
      out[o] = ((data[p] * (256 - fx) + data[p + r] * fx) * (256 - fy) + (data[q] * (256 - fx) + data[q + r] * fx) * fy + 32768) >> 16;
    }
  }
}

/** 按点存的那一圈反过来：polygon() 回的 `one`，在画布上 [左, 上, 右, 下] 那一截里，有的变没有、没有的变有。写法和它一样，盖满那一截。 */
export function reversed({ at: [x, y], w, h, px }, [left, top, right, bottom]) {
  const wide = right - left, out = new Uint8Array(wide * (bottom - top)).fill(255);
  for (let j = 0; j < h; j++) for (let i = 0, o = (y - top + j) * wide + x - left; i < w; i++) out[o + i] = 255 - px[j * w + i];
  return { at: [left, top], w: wide, h: bottom - top, px: out };
}

/**
 * 像素圈的蒙版，形状和 polygon() 一样：{ at, w, h, px }。`part` 是只要画布上 [左, 上, 右, 下] 里的那一截。
 * 先取样，再羽化（四边多算模糊够得着的那么远，和 polygon 用同一个 blur），最后反过来。
 */
export function pixels(src, feather, invert, w, h, [left, top, right, bottom] = [0, 0, w, h]) {
  const want = pixelBounds(src, feather, invert, w, h), r = Math.round(feather), more = reachOf(r);
  const ax0 = Math.max(want.at[0], left), ay0 = Math.max(want.at[1], top), ax1 = Math.min(want.at[0] + want.w, right), ay1 = Math.min(want.at[1] + want.h, bottom);
  if (ax0 >= ax1 || ay0 >= ay1) return { at: want.at, w: 0, h: 0, px: new Uint8Array(0) };
  const aw = ax1 - ax0, ah = ay1 - ay0, px = new Uint8Array(aw * ah);
  // 有值的只在不反过来的那个框里；框外取样和模糊出来都是 0。
  const { at: [x0, y0], w: mw, h: mh } = invert ? boundsOf(src.ring, feather, w, h) : want;
  const cx0 = Math.max(ax0, x0), cy0 = Math.max(ay0, y0), cx1 = Math.min(ax1, x0 + mw), cy1 = Math.min(ay1, y0 + mh);
  if (cx0 < cx1 && cy0 < cy1) {
    const bx0 = Math.max(x0, cx0 - more), by0 = Math.max(y0, cy0 - more), bx1 = Math.min(x0 + mw, cx1 + more), by1 = Math.min(y0 + mh, cy1 + more), bw = bx1 - bx0, bh = by1 - by0;
    const hard = new Uint8Array(bw * bh);
    sample(src, bx0, by0, bw, bh, hard);
    const soft = blur(hard, bw, bh, r);
    for (let y = cy0; y < cy1; y++) {
      const i = (y - by0) * bw + cx0 - bx0;
      px.set(soft.subarray(i, i + cx1 - cx0), (y - ay0) * aw + cx0 - ax0);
    }
  }
  if (invert) for (let i = 0; i < px.length; i++) px[i] = 255 - px[i];
  return { at: [ax0, ay0], w: aw, h: ah, px };
}
