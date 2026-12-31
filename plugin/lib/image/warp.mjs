// 裁剪里取照片：四边以内那一块上的每个点，在照片的哪一处、是什么颜色。页面和后台跑同一份，只引 frame.mjs，只用加减乘除：一个字节不差。
import { planeOf } from './frame.mjs';

const ONE = 4096;
const EDGE = 1e-6; // 正中刚好压在照片边上的算照片里的。除不尽的数末几位会差一点，不许这一点，原样大小取的和缩过的取的就会差一整行
/** 双三次（Catmull-Rom）的四个权，按 1/256 一档备好，整数，合起来正好是 ONE。 */
const CUBIC = (() => {
  const out = new Int16Array(257 * 4);
  for (let i = 0; i <= 256; i++) {
    const t = i / 256, t2 = t * t, t3 = t2 * t;
    const parts = [-0.5 * t3 + t2 - 0.5 * t, 1.5 * t3 - 2.5 * t2 + 1, -1.5 * t3 + 2 * t2 + 0.5 * t, 0.5 * t3 - 0.5 * t2].map((v) => Math.round(v * ONE));
    parts[t < 0.5 ? 1 : 2] += ONE - parts.reduce((a, b) => a + b, 0);
    out.set(parts, i * 4);
  }
  return out;
})();

/** 只换了位置的，那一块的第 (x, y) 个点是照片的第几列、第几行。换的是点的正中，再退回半个点，正好还是整数。 */
const onto = ([a, b, c, d, e, f], x, y) => [a * x + b * y + c + (a + b - 1) / 2, d * x + e * y + f + (d + e - 1) / 2];
/** 只换了位置的（裁、翻、转 90 度）：一个一个照搬。`back` 全是整数，两条边各对着原来的一条边。 */
function moved({ back }, { w: sw, h: sh, data: from }, [x0, y0, w, h], out) {
  for (let y = 0, o = 0; y < h; y++) {
    let [sx, sy] = onto(back, x0, y0 + y);
    for (let x = 0; x < w; x++, o += 4, sx += back[0], sy += back[3]) {
      if (sx < 0 || sy < 0 || sx >= sw || sy >= sh) continue;
      const p = (sy * sw + sx) * 4;
      out[o] = from[p];
      out[o + 1] = from[p + 1];
      out[o + 2] = from[p + 2];
      out[o + 3] = from[p + 3];
    }
  }
}

/** 照九个数取样，双三次，颜色按透明加权：透明的点里藏着的颜色不会渗出来。`m`：那一块上的点 → 照片上的点。 */
function sampled([a, b, c, d, e, f, g, h, i], { w: sw, h: sh, data: s }, [x0, y0, w, tall], out) {
  const X = sw - 1, Y = sh - 1, cols = new Int32Array(4);
  for (let y = 0, o = 0; y < tall; y++) {
    // 照整块上的第几点算，不从这一格的边上起、也不一步步加：一格一格取的才和整块取的一样。
    const v = y0 + y + 0.5, nx = b * v + c, ny = e * v + f, nk = h * v + i;
    for (let x = 0; x < w; x++, o += 4) {
      const u = x0 + x + 0.5, k = g * u + nk;
      if (!(k > 0)) continue; // 消失线那一头：除出来也许落在照片里，那是翻到背后的
      const px = (a * u + nx) / k, py = (d * u + ny) / k;
      if (!(px >= -EDGE && py >= -EDGE && px <= sw + EDGE && py <= sh + EDGE)) continue;
      const cx = px < 0.5 ? 0 : px > X + 0.5 ? X : px - 0.5, cy = py < 0.5 ? 0 : py > Y + 0.5 ? Y : py - 0.5, ix = cx | 0, iy = cy | 0;
      const wx = (((cx - ix) * 256 + 0.5) | 0) * 4, wy = (((cy - iy) * 256 + 0.5) | 0) * 4;
      const c0 = CUBIC[wx], c1 = CUBIC[wx + 1], c2 = CUBIC[wx + 2], c3 = CUBIC[wx + 3];
      cols[0] = (ix > 0 ? ix - 1 : 0) * 4;
      cols[1] = ix * 4;
      cols[2] = (ix < X ? ix + 1 : X) * 4;
      cols[3] = (ix + 2 < X ? ix + 2 : X) * 4;
      const p0 = cols[0], p1 = cols[1], p2 = cols[2], p3 = cols[3];
      let solid = 255, red = 0, green = 0, blue = 0;
      for (let j = 0; j < 4; j++) {
        const at = iy - 1 + j, row = (at < 0 ? 0 : at > Y ? Y : at) * sw * 4, part = CUBIC[wy + j], q0 = row + p0, q1 = row + p1, q2 = row + p2, q3 = row + p3;
        solid &= s[q0 + 3] & s[q1 + 3] & s[q2 + 3] & s[q3 + 3];
        red += part * ((s[q0] * c0 + s[q1] * c1 + s[q2] * c2 + s[q3] * c3) >> 6);
        green += part * ((s[q0 + 1] * c0 + s[q1 + 1] * c1 + s[q2 + 1] * c2 + s[q3 + 1] * c3) >> 6);
        blue += part * ((s[q0 + 2] * c0 + s[q1 + 2] * c1 + s[q2 + 2] * c2 + s[q3 + 2] * c3) >> 6);
      }
      if (solid === 255) { // 十六个点都不透明，不用加权
        out[o] = (red + 131072) >> 18;
        out[o + 1] = (green + 131072) >> 18;
        out[o + 2] = (blue + 131072) >> 18;
        out[o + 3] = 255;
        continue;
      }
      let alpha = 0;
      red = green = blue = 0;
      for (let j = 0; j < 4; j++) {
        const at = iy - 1 + j, row = (at < 0 ? 0 : at > Y ? Y : at) * sw * 4;
        for (let l = 0; l < 4; l++) {
          const p = row + cols[l], part = CUBIC[wy + j] * CUBIC[wx + l] * s[p + 3];
          alpha += part;
          red += s[p] * part;
          green += s[p + 1] * part;
          blue += s[p + 2] * part;
        }
      }
      const cover = Math.floor(alpha / (ONE * ONE) + 0.5);
      if (cover <= 0) continue;
      out[o] = Math.floor(red / alpha + 0.5);
      out[o + 1] = Math.floor(green / alpha + 0.5);
      out[o + 2] = Math.floor(blue / alpha + 0.5);
      out[o + 3] = cover;
    }
  }
}

/** 四边以内那一块自己的平面。只认 `box`、`pose`：带着四边算的末几位会差。 */
const kept = (canvas, frame) => planeOf(canvas, { box: frame?.box, pose: frame?.pose });
/** 照片的点是不是只换了位置：一个一个照搬，一位不差。 */
const moves = ({ back: [a, b, c, d, e, f, g, h, i] }) => [a, b, c, d, e, f].every(Number.isInteger) && g === 0 && h === 0 && i === 1 && Math.abs(a) + Math.abs(b) === 1 && Math.abs(d) + Math.abs(e) === 1;
/** 取样用的九个数：那一块画成 `W × H` 时上面的点 → `it` 上的点。 */
function scaled(canvas, plane, it, [W, H]) {
  const across = plane.w / W, down = plane.h / H, wide = it.w / canvas.w, high = it.h / canvas.h;
  return plane.back.map((v, i) => v * [across, down, 1][i % 3] * [wide, high, 1][(i - (i % 3)) / 3]);
}

/**
 * 把照片 `it`（{ w, h, data }，RGBA，没预乘）取到四边以内那一块上，那一块整个是 `W × H`。回 { w, h, data }，照不到的是全透明。
 * - `frame` 是文档里那一份，可以没有；只认 `box` 和 `pose`，自己去算平面。
 * - `it` 可以是缩过的，照它的宽高和 `canvas` 的比算。缩小超过一半的先用 `resize` 缩好再给，不然会起毛。
 * - `part`：只要其中哪一格 [x, y, w, h]，不给就是整块。一格一格取和整块取一样。
 * - `data`：直接写进这一份（全是零、正好那么大），不给就另开。大图一条条取时用它，不留下一堆临时的。
 */
export function photoOn(canvas, frame, it, [W, H], part = [0, 0, W, H], data = new Uint8ClampedArray(part[2] * part[3] * 4)) {
  const plane = kept(canvas, frame);
  if (it.w === canvas.w && it.h === canvas.h && W === plane.w && H === plane.h && moves(plane)) moved(plane, it, part, data);
  else sampled(scaled(canvas, plane, it, [W, H]), it, part, data);
  return { w: part[2], h: part[3], data };
}

/**
 * 没歪、没拉正的，照片占那一块（`W × H`）里正正的一格 [x, y, w, h]：和 `photoOn` 取一张不透明的图，不空的正是这些点。一点不占的宽高是 0。
 * 歪了、拉正了的回 null：占的不是正正的一格，得真的取来看。
 */
export function patchOn(canvas, frame, [W, H]) {
  const [a, b, c, d, e, f, g, k] = scaled(canvas, kept(canvas, frame), canvas, [W, H]), { w, h } = canvas;
  if (g !== 0 || k !== 0 || !((b === 0 && d === 0) || (a === 0 && e === 0))) return null;
  // 横着走一步，照片上只动横的或者只动竖的，所以一列一列、一行一行地看就够了。
  const within = (at, most) => at >= -EDGE && at <= most + EDGE;
  const [left, wide] = run(W, a ? (u) => within(a * u + c, w) : (u) => within(d * u + f, h)), [top, tall] = run(H, a ? (v) => within(e * v + f, h) : (v) => within(b * v + c, w));
  return [left, top, wide, tall];
}
/** 0～n 里正中落在里面的那一段：[从第几个起, 几个]。 */
function run(n, holds) {
  let from = 0, to = n;
  while (from < n && !holds(from + 0.5)) from++;
  while (to > from && !holds(to - 0.5)) to--;
  return [from, to - from];
}

/**
 * 成品的每个点原来是照片的哪个点，写回时留得住原来的位数。成品就是平面那么大、照片只是换了位置的才有，不然回 null：每个点都是新算出来的。
 * 回 { box, from, across, down }：`box` 是成品里有照片的那一格 [x, y, w, h]；成品的 (0, 0) 对着照片的 `from`，往右、往下走一步各挪多少。没有照片的点照着算出来会在照片外面，别拿去用。
 */
export function sourceOf(canvas, frame, [W, H]) {
  const plane = planeOf(canvas, frame), own = kept(canvas, frame);
  if (W !== plane.w || H !== plane.h || !moves(own)) return null;
  const [a, b, , d, e] = own.back, [x, y, w, h] = plane.shot, patch = patchOn(canvas, frame, [w, h]);
  return { box: [x + patch[0], y + patch[1], patch[2], patch[3]], from: onto(own.back, -x, -y), across: [a, d], down: [b, e] };
}
