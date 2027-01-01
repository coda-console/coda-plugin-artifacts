// 图片的合成：把一叠层算成像素。页面和后台跑同一份，n 为 1 时两边一个字节不差。
// 所以这里只用加减乘除、开方和查表：不引 node: 模块、不碰画布，也不用各家引擎算得不一样的那几个函数（三角、乘方、指数）。
//
// 吃的不是存的文档，是 scene.mjs 转出来的样子：
//   { w, h, layers: [层…从下到上], end }，另配一个 get(编号) → 像素。三种层：
//   { id, kind: 'fill', color: [r, g, b] }                              铺满一色，不透明
//   { id, kind: 'pixel', at: [x, y], w, h, px, opacity, blend, shadow } 一块像素；get(px) 是 RGBA，透明没有预乘
//     可以多带 color: [r, g, b]：形状照那块像素的透明，颜色一律是它；get(px) 是空的就是实实在在的一块（JPG 的白纸）
//     可以多带 mask，写法和下面的一样：只画圈着的那一块（抠出来的照片），这时照平常的叠，不看 opacity、blend
//   { id, kind: 'adjust', adjust, opacity, blend, mask, base }          调它下面所有的层，调好的照 blend 和底下合；mask 可以没有
//     base: { px, map } 是拨了阴影、高光的才有：get(px) 是底图（base.mjs），map 九个数，画布上第几格 → 底图上第几格（scene.mjs 算）
//   shadow：{ color: [r, g, b], blur, opacity, dx, dy }；mask：{ at: [x, y], w, h, px }，框外算 0。get(px) 按块要：block(i, j) 是画布上第 i 列、
//   第 j 行那一块（BLOCK 见方，从画布的左上角数起）落在框里的那一截，一个字节一点。画到哪一块才要哪一块，整张有多大、有几圈都不多占。
// 坐标都是整数，已经是缩过的画布上的。`end` 只有裁过的才带，合成完由 finish 做：{ fill, round, flat }。

import { FAMILIES, baseAt, byColour, lumOf, shadowsHighlights, vibrance } from './tone.mjs';

// ---- 混合 ----
// b 是底下的，s 是上面的，0～1。
const channels = {
  multiply: (b, s) => b * s,
  screen: (b, s) => b + s - b * s,
  overlay: (b, s) => (b <= 0.5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s)),
  'hard light': (b, s) => (s <= 0.5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s)),
  darken: Math.min,
  lighten: Math.max,
  'color dodge': (b, s) => (b === 0 ? 0 : s >= 1 ? 1 : Math.min(1, b / (1 - s))),
  'color burn': (b, s) => (b >= 1 ? 1 : s <= 0 ? 0 : 1 - Math.min(1, (1 - b) / s)),
  'linear dodge': (b, s) => Math.min(1, b + s),
  'linear burn': (b, s) => Math.max(0, b + s - 1),
  difference: (b, s) => Math.abs(b - s),
  exclusion: (b, s) => b + s - 2 * b * s,
  subtract: (b, s) => Math.max(0, b - s),
  divide: (b, s) => (s <= 0 ? 1 : Math.min(1, b / s)),
  'soft light': (b, s) => (s <= 0.5
    ? b - (1 - 2 * s) * b * (1 - b)
    : b + (2 * s - 1) * ((b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b)) - b)),
};

const lightOf = (c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
const spanOf = (c) => Math.max(...c) - Math.min(...c);
function clip(c) {
  const l = lightOf(c), low = Math.min(...c), high = Math.max(...c);
  if (low < 0) c = c.map((v) => l + ((v - l) * l) / (l - low));
  if (high > 1) c = c.map((v) => l + ((v - l) * (1 - l)) / (high - l));
  return c;
}
const withLight = (c, l) => {
  const d = l - lightOf(c);
  return clip(c.map((v) => v + d));
};
const withSpan = (c, s) => {
  const low = Math.min(...c), high = Math.max(...c);
  return high > low ? c.map((v) => ((v - low) * s) / (high - low)) : [0, 0, 0];
};
const colors = {
  hue: (b, s) => withLight(withSpan(s, spanOf(b)), lightOf(b)),
  saturation: (b, s) => withLight(withSpan(b, spanOf(s)), lightOf(b)),
  color: (b, s) => withLight(s, lightOf(b)),
  luminosity: (b, s) => withLight(b, lightOf(s)),
};

export const BLENDS = Object.freeze(['normal', ...Object.keys(channels), ...Object.keys(colors)]);
/** 一种混合：{ plain, one（一个通道一个通道地算）, all（三个一起算） }，三样里只有一样。 */
function mixOf(blend) {
  const one = channels[blend], all = colors[blend], plain = blend === 'normal';
  if (!plain && !one && !all) throw new Error(`不认识的混合：${blend}`);
  return { one, all, plain };
}

// ---- 调色：都落成查表或几步加减乘除 ----
const table = (f) => Uint8ClampedArray.from({ length: 256 }, (_, i) => f(i));

/** 过这几个点的曲线：自然三次样条。点是 [进, 出]，0～255，「进」递增。 */
export function spline(points) {
  const n = points.length, last = n - 1;
  const bend = new Float64Array(n), carry = new Float64Array(n), out = new Uint8ClampedArray(256);
  for (let i = 1; i < last; i++) {
    const [[x0, y0], [x1, y1], [x2, y2]] = [points[i - 1], points[i], points[i + 1]];
    const share = (x1 - x0) / (x2 - x0), pivot = share * bend[i - 1] + 2;
    bend[i] = (share - 1) / pivot;
    const turn = (y2 - y1) / (x2 - x1) - (y1 - y0) / (x1 - x0);
    carry[i] = ((6 * turn) / (x2 - x0) - share * carry[i - 1]) / pivot;
  }
  for (let i = n - 2; i >= 0; i--) bend[i] = bend[i] * bend[i + 1] + carry[i];
  for (let x = 0, k = 0; x < 256; x++) {
    if (x <= points[0][0]) out[x] = points[0][1];
    else if (x >= points[last][0]) out[x] = points[last][1];
    else {
      while (x > points[k + 1][0]) k++;
      const h = points[k + 1][0] - points[k][0], a = (points[k + 1][0] - x) / h, b = 1 - a;
      out[x] = a * points[k][1] + b * points[k + 1][1] + (((a * a * a - a) * bend[k] + (b * b * b - b) * bend[k + 1]) * h * h) / 6;
    }
  }
  return out;
}

const perChannel = ([red, green, blue]) => (r, g, b, out) => {
  out[0] = red[r];
  out[1] = green[g];
  out[2] = blue[b];
};
const same = (t) => perChannel([t, t, t]);
const STRAIGHT = [[0, 0], [255, 255]];

/** 调色里动过的几种颜色；一种都没有回 null。 */
const coloursOf = (a) => {
  const some = FAMILIES.filter((name) => a[name] && (a[name].hue || a[name].saturation || a[name].lightness));
  return some.length ? Object.fromEntries(some.map((name) => [name, a[name]])) : null;
};

const adjusters = {
  curves(a) {
    const all = spline(a.rgb ?? STRAIGHT);
    return perChannel(['red', 'green', 'blue'].map((k) => spline(a[k] ?? STRAIGHT).map((v) => all[v])));
  },
  levels: (a) => same(table((v) => a.outBlack + Math.min(1, Math.max(0, (v - a.black) / (a.white - a.black))) * (a.outWhite - a.outBlack))),
  'brightness/contrast'(a) {
    const k = 1 + (a.contrast ?? 0) / 100;
    return same(table((v) => (v - 128) * k + 128 + (a.brightness ?? 0)));
  },
  'white balance'(a) {
    const warm = (a.warm ?? 0) / 400, tint = (a.tint ?? 0) / 400;
    return perChannel([1 + warm + tint / 2, 1 - tint, 1 - warm + tint / 2].map((k) => table((v) => v * k)));
  },
  'hue/saturation'(a) {
    const more = 1 + (a.saturation ?? 0) / 100, lift = (a.lightness ?? 0) / 100, turn = ((((a.hue ?? 0) % 360) + 360) % 360) / 60;
    return (r, g, b, out) => {
      const high = Math.max(r, g, b), low = Math.min(r, g, b), span = high - low, l = (high + low) / 510;
      let h = span === 0 ? 0 : high === r ? ((g - b) / span + 6) % 6 : high === g ? (b - r) / span + 2 : (r - g) / span + 4;
      h = (h + turn) % 6;
      const room = 1 - Math.abs(2 * l - 1), s = room <= 0 ? 0 : Math.min(1, (span / 255 / room) * more);
      const l2 = lift >= 0 ? l + (1 - l) * lift : l * (1 + lift);
      const c = (1 - Math.abs(2 * l2 - 1)) * s, x = c * (1 - Math.abs((h % 2) - 1)), m = l2 - c / 2;
      let R = c, G = x, B = 0; // 直接赋值：每个点新开一个数组，WebKit 会慢一截
      if (!(h < 1)) {
        if (h < 2) { R = x; G = c; } else if (h < 3) { R = 0; G = c; B = x; } else if (h < 4) { R = 0; G = x; B = c; } else if (h < 5) { R = x; G = 0; B = c; } else { R = c; G = 0; B = x; }
      }
      out[0] = Math.round((R + m) * 255);
      out[1] = Math.round((G + m) * 255);
      out[2] = Math.round((B + m) * 255);
    };
  },
  'black & white': () => (r, g, b, out) => {
    out[0] = out[1] = out[2] = Math.round(0.3 * r + 0.59 * g + 0.11 * b);
  },
  invert: () => (r, g, b, out) => {
    out[0] = 255 - r;
    out[1] = 255 - g;
    out[2] = 255 - b;
  },
  /** 人拨的那一栏：阴影高光 → 明暗 → 对比 → 冷暖 → 浓淡 → 鲜艳度 → 按颜色，零的跳过。拨了阴影、高光的多收一个 near：这一处周围有多亮。 */
  tone(a) {
    // 明暗、对比、冷暖都是一个通道一张表，先拼成一张：拼完和一段段查一个字节不差。
    const tables = [];
    if (a.light) tables.push(adjusters.curves({ rgb: [[0, 0], [110, 110 + Math.round(a.light * 0.75)], [255, 255]] }));
    if (a.contrast) tables.push(adjusters['brightness/contrast']({ contrast: a.contrast * 0.6 }));
    if (a.warm) tables.push(adjusters['white balance']({ warm: a.warm }));
    let red = null, green = null, blue = null;
    if (tables.length) {
      red = new Uint8ClampedArray(256);
      green = new Uint8ClampedArray(256);
      blue = new Uint8ClampedArray(256);
      const o = [0, 0, 0];
      for (let v = 0; v < 256; v++) {
        o[0] = o[1] = o[2] = v;
        for (const t of tables) t(o[0], o[1], o[2], o);
        red[v] = o[0];
        green[v] = o[1];
        blue[v] = o[2];
      }
    }
    const saturate = a.saturation ? adjusters['hue/saturation']({ saturation: a.saturation }) : null;
    const vivid = a.vibrance ? vibrance(a) : null;
    const colours = coloursOf(a), dye = colours ? byColour(colours) : null;
    // 一样一处叫，不走「一串步骤挨个叫」：那样一处要叫好几种函数，引擎内联不了。
    const rest = (out) => {
      if (red) {
        out[0] = red[out[0]];
        out[1] = green[out[1]];
        out[2] = blue[out[2]];
      }
      if (saturate) saturate(out[0], out[1], out[2], out);
      if (vivid) vivid(out[0], out[1], out[2], out);
      if (dye) dye(out[0], out[1], out[2], out);
    };
    if (!a.shadows && !a.highlights) return (r, g, b, out) => {
      out[0] = r;
      out[1] = g;
      out[2] = b;
      rest(out);
    };
    const first = shadowsHighlights(a);
    return (r, g, b, out, near) => {
      first(r, g, b, out, near);
      rest(out);
    };
  },
};

/** 一种调色 → (r, g, b, out)，进出都是 0～255 的整数。 */
export function adjuster(adjust) {
  if (!Object.hasOwn(adjusters, adjust.type)) throw new Error(`不认识的调色：${adjust.type}`);
  return adjusters[adjust.type](adjust);
}

// ---- 圈的一块、羽化、光晕 ----
/** 盒子模糊，横竖各三遍，整数累加。`r` 不到 1 原样给回去。 */
export function blur(source, w, h, r) {
  if (r < 1) return source;
  const reach = Math.max(1, Math.round(r / 1.5)), size = 2 * reach + 1;
  // 平均值先列成表，循环里只剩整数：WebKit 碰上除不尽的会慢十几倍。
  const mean = new Uint8Array(255 * size + 1);
  for (let sum = 0; sum < mean.length; sum++) mean[sum] = (sum / size + 0.5) | 0;
  const pass = (from, to, w, h) => { // 横着模糊一遍，顺手横竖对调
    for (let y = 0; y < h; y++) {
      const o = y * w;
      let sum = 0;
      for (let x = -reach; x <= reach; x++) sum += from[o + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        to[x * h + y] = mean[sum];
        sum += from[o + Math.min(w - 1, x + reach + 1)] - from[o + Math.max(0, x - reach)];
      }
    }
  };
  const a = Uint8Array.from(source), b = new Uint8Array(w * h);
  for (let i = 0; i < 3; i++) {
    pass(a, b, w, h);
    pass(b, a, h, w);
  }
  return a;
}

/** 盒子模糊伸到多远：横竖各三遍，每遍一个盒子的半径。 */
export const reachOf = (r) => (r < 1 ? 0 : 3 * Math.max(1, Math.round(r / 1.5)));

/** 一圈点连羽化出去的那一圈占的框，裁在 w × h 的画布里：{ at, w, h }。全在画外时宽和高都是 0。 */
export function boundsOf(points, feather, w, h) {
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]), more = Math.ceil(feather * 2.2) + 2;
  const x0 = Math.max(0, Math.floor(Math.min(...xs)) - more), y0 = Math.max(0, Math.floor(Math.min(...ys)) - more);
  const mw = Math.max(0, Math.min(w, Math.ceil(Math.max(...xs)) + more) - x0), mh = Math.max(0, Math.min(h, Math.ceil(Math.max(...ys)) + more) - y0);
  return mw === 0 || mh === 0 ? { at: [x0, y0], w: 0, h: 0 } : { at: [x0, y0], w: mw, h: mh };
}

/**
 * 一圈点围出来的蒙版：{ at, w, h, px }，px 一个字节一点。`part`：只要画布上 [左, 上, 右, 下] 里的那一截，不给就是整个框。
 * 只算那一截，四边各多算模糊够得着的那么远再裁掉，和整个算完再裁一个字节不差。所以盖住多宽照旧从整圈的框起算，不从那一截起算。
 */
export function polygon(points, feather, w, h, [left, top, right, bottom] = [0, 0, w, h]) {
  const { at: [x0, y0], w: mw, h: mh } = boundsOf(points, feather, w, h), r = Math.round(feather), more = reachOf(r);
  // 从这里起都是整圈那个框里的坐标：a 是要的，b 是连多算的。
  const ax0 = Math.max(0, left - x0), ay0 = Math.max(0, top - y0), ax1 = Math.min(mw, right - x0), ay1 = Math.min(mh, bottom - y0);
  if (ax0 >= ax1 || ay0 >= ay1) return { at: [x0, y0], w: 0, h: 0, px: new Uint8Array(0) };
  const bx0 = Math.max(0, ax0 - more), by0 = Math.max(0, ay0 - more), bx1 = Math.min(mw, ax1 + more), by1 = Math.min(mh, ay1 + more), bw = bx1 - bx0, bh = by1 - by0;
  // 一行分四条细线，每条算出进去、出来的地方，按盖住多宽记分；一整点正好是 4 × 64。
  const sum = new Uint16Array(bw * bh), hits = [];
  for (let y = by0; y < by1; y++) {
    for (let k = 0; k < 4; k++) {
      const line = y0 + y + (k + 0.5) / 4;
      hits.length = 0;
      for (let i = 0; i < points.length; i++) {
        const [ax, ay] = points[i], [bx, by] = points[(i + 1) % points.length];
        if ((ay <= line) !== (by <= line)) hits.push(ax + ((line - ay) / (by - ay)) * (bx - ax));
      }
      hits.sort((a, b) => a - b);
      for (let i = 0; i + 1 < hits.length; i += 2) {
        const from = Math.max(0, hits[i] - x0), to = Math.min(mw, hits[i + 1] - x0), end = Math.min(to, bx1), row = (y - by0) * bw - bx0;
        for (let x = Math.max(bx0, Math.floor(from)); x < end; x++) sum[row + x] += Math.round(64 * (Math.min(to, x + 1) - Math.max(from, x)));
      }
    }
  }
  const hard = new Uint8Array(bw * bh);
  for (let i = 0; i < hard.length; i++) hard[i] = Math.min(255, sum[i]);
  const soft = blur(hard, bw, bh, r), aw = ax1 - ax0, ah = ay1 - ay0, it = { at: [x0 + ax0, y0 + ay0], w: aw, h: ah };
  if (aw === bw && ah === bh) return { ...it, px: soft };
  const px = new Uint8Array(aw * ah);
  for (let y = 0, i = (ay0 - by0) * bw + ax0 - bx0; y < ah; y++, i += bw) px.set(soft.subarray(i, i + aw), y * aw);
  return { ...it, px };
}

/** 有数的缓存：不说就是最多 100 份、64 MB，多了先扔最久没用的；刚放进来的那份总是留着。 */
export function shelf(most = 100, bytes = 64 * 1048576) {
  const kept = new Map();
  let held = 0;
  return {
    get size() { return kept.size; },
    get bytes() { return held; },
    take(key, make) {
      let value = kept.get(key);
      if (value) kept.delete(key);
      else {
        value = make();
        held += value.px.length;
      }
      kept.set(key, value);
      for (const [old, { px }] of kept) {
        if (old === key || (kept.size <= most && held <= bytes)) break;
        kept.delete(old);
        held -= px.length;
      }
      return value;
    },
    /** 只留 `wanted(钥匙, 值)` 答是的，别的当场扔。 */
    only(wanted) {
      for (const [key, value] of kept) {
        if (wanted(key, value)) continue;
        kept.delete(key);
        held -= value.px.length;
      }
    },
  };
}

// 像素换了就是另一个数据对象，照对象给号：同一层改了字，不会拿到改之前的光晕。
const serials = new WeakMap();
let serial = 0;
export const serialOf = (data) => {
  if (!serials.has(data)) serials.set(data, ++serial);
  return serials.get(data);
};

export const halos = shelf();
/** 一块像素的光晕。缓存里只有模糊好的形状，位置、颜色、浓淡都是现给的：挪了那一层，光晕跟着走。 */
function haloOf(layer, px) {
  const { blur: r, dx, dy } = layer.shadow, more = r * 2 + 2;
  const w = layer.w + 2 * more, h = layer.h + 2 * more;
  const { px: alpha } = halos.take(`${serialOf(px)}|${layer.w}|${r}`, () => {
    const spread = new Uint8Array(w * h);
    for (let y = 0; y < layer.h; y++) for (let x = 0; x < layer.w; x++) spread[(y + more) * w + x + more] = px[(y * layer.w + x) * 4 + 3];
    return { px: blur(spread, w, h, r) };
  });
  return { x: layer.at[0] - more + dx, y: layer.at[1] - more + dy, w, h, alpha };
}

// ---- 合成 ----
/** 重画时一格多大。 */
export const CELL = 256;
/** 蒙版一块多大。 */
export const BLOCK = 1024;

// 下面三个都往 `acc` 上叠一层：acc 是没预乘的 RGBA，0～1。`view` 是要算的那一块 { x, y, w, h, step }。
// 循环写成直的，不经回调：拖着东西的时候，时间都花在这里。
/** 从 at 起、宽 lw 高 lh 的一层，落在这一块里的是 [第几列, 到第几列, 第几行, 到第几行]。 */
function overlap({ x, y, w, h, step }, at, lw, lh) {
  const from = (start, origin) => Math.max(0, Math.ceil((start - origin) / step)), to = (end, origin, count) => Math.min(count, Math.ceil((end - origin) / step));
  return [from(at[0], x), to(at[0] + lw, x, w), from(at[1], y), to(at[1] + lh, y, h)];
}

function layPixels(acc, view, { at, w: lw, h: lh, opacity, blend = 'normal' }, px) {
  const { one, all, plain } = mixOf(blend);
  if (opacity === 0) return;
  const { x, y, w, step } = view, [k0, k1, j0, j1] = overlap(view, at, lw, lh);
  for (let j = j0; j < j1; j++) {
    let p = (j * w + k0) * 4, i = ((y + j * step - at[1]) * lw + x + k0 * step - at[0]) * 4;
    for (let k = k0; k < k1; k++, p += 4, i += step * 4) {
      const cover = px[i + 3];
      if (cover === 0) continue;
      const a = (cover / 255) * opacity, under = acc[p + 3];
      if (a === 1 && (plain || under === 0)) { // 盖得严严实实
        acc[p] = px[i] / 255;
        acc[p + 1] = px[i + 1] / 255;
        acc[p + 2] = px[i + 2] / 255;
        acc[p + 3] = 1;
        continue;
      }
      const over = a + under * (1 - a), part = a / over;
      const r = px[i] / 255, g = px[i + 1] / 255, b = px[i + 2] / 255;
      if (plain || under === 0) {
        acc[p] += (r - acc[p]) * part;
        acc[p + 1] += (g - acc[p + 1]) * part;
        acc[p + 2] += (b - acc[p + 2]) * part;
      } else {
        const r0 = acc[p], g0 = acc[p + 1], b0 = acc[p + 2];
        const c = one ? [one(r0, r), one(g0, g), one(b0, b)] : all([r0, g0, b0], [r, g, b]);
        acc[p] = r0 * (1 - part) + part * ((1 - under) * r + under * c[0]);
        acc[p + 1] = g0 * (1 - part) + part * ((1 - under) * g + under * c[1]);
        acc[p + 2] = b0 * (1 - part) + part * ((1 - under) * b + under * c[2]);
      }
      acc[p + 3] = over;
    }
  }
}

/** 只要形状、颜色一律是 `color` 的一块；没给像素的整块都是实的。 */
function layPaper(acc, view, { at, w: lw, h: lh, color }, px) {
  const { x, y, w, step } = view, [k0, k1, j0, j1] = overlap(view, at, lw, lh), [r, g, b] = color.map((v) => v / 255);
  for (let j = j0; j < j1; j++) {
    let p = (j * w + k0) * 4, i = ((y + j * step - at[1]) * lw + x + k0 * step - at[0]) * 4 + 3;
    for (let k = k0; k < k1; k++, p += 4, i += step * 4) {
      const a = px ? px[i] / 255 : 1, over = a + acc[p + 3] * (1 - a), part = a / over;
      if (a === 0) continue;
      acc[p] += (r - acc[p]) * part;
      acc[p + 1] += (g - acc[p + 1]) * part;
      acc[p + 2] += (b - acc[p + 2]) * part;
      acc[p + 3] = over;
    }
  }
}

/** 一块像素只画 `shape` 盖着的：`mask` 是那一块蒙版占的框。单独一个循环，不给平常的像素层添判断；混的算法和 layPixels 一个写法，整张都盖着的和没有圈的一位不差。 */
function layCut(acc, view, { at, w: lw, h: lh, opacity, blend = 'normal' }, px, { at: from, w: mw, h: mh }, shape) {
  const { one: single, all, plain } = mixOf(blend);
  if (opacity === 0) return;
  const { x, y, w, step } = view, one = overlap(view, at, lw, lh), two = overlap(view, from, mw, mh);
  const k0 = Math.max(one[0], two[0]), k1 = Math.min(one[1], two[1]), j0 = Math.max(one[2], two[2]), j1 = Math.min(one[3], two[3]);
  for (let j = j0; j < j1; j++) {
    const Y = y + j * step;
    let p = (j * w + k0) * 4, i = ((Y - at[1]) * lw + x + k0 * step - at[0]) * 4, m = (Y - from[1]) * mw + x + k0 * step - from[0];
    for (let k = k0; k < k1; k++, p += 4, i += step * 4, m += step) {
      const a = (px[i + 3] / 255) * opacity * (shape[m] / 255), under = acc[p + 3];
      if (a === 0) continue;
      const r = px[i] / 255, g = px[i + 1] / 255, b = px[i + 2] / 255;
      if (a === 1 && (plain || under === 0)) { // 盖得严严实实
        acc[p] = r;
        acc[p + 1] = g;
        acc[p + 2] = b;
        acc[p + 3] = 1;
        continue;
      }
      const over = a + under * (1 - a), part = a / over;
      if (plain || under === 0) {
        acc[p] += (r - acc[p]) * part;
        acc[p + 1] += (g - acc[p + 1]) * part;
        acc[p + 2] += (b - acc[p + 2]) * part;
      } else {
        const r0 = acc[p], g0 = acc[p + 1], b0 = acc[p + 2];
        const c = single ? [single(r0, r), single(g0, g), single(b0, b)] : all([r0, g0, b0], [r, g, b]);
        acc[p] = r0 * (1 - part) + part * ((1 - under) * r + under * c[0]);
        acc[p + 1] = g0 * (1 - part) + part * ((1 - under) * g + under * c[1]);
        acc[p + 2] = b0 * (1 - part) + part * ((1 - under) * b + under * c[2]);
      }
      acc[p + 3] = over;
    }
  }
}

function layHalo(acc, view, { x: hx, y: hy, w: hw, h: hh, alpha }, color, strength, opacity) {
  if (strength * opacity === 0) return;
  const { x, y, w, step } = view, [k0, k1, j0, j1] = overlap(view, [hx, hy], hw, hh), [r, g, b] = color.map((v) => v / 255);
  for (let j = j0; j < j1; j++) {
    let p = (j * w + k0) * 4, i = (y + j * step - hy) * hw + x + k0 * step - hx;
    for (let k = k0; k < k1; k++, p += 4, i += step) {
      if (alpha[i] === 0) continue;
      const a = (alpha[i] / 255) * strength * opacity, over = a + acc[p + 3] * (1 - a), part = a / over;
      acc[p] += (r - acc[p]) * part;
      acc[p + 1] += (g - acc[p + 1]) * part;
      acc[p + 2] += (b - acc[p + 2]) * part;
      acc[p + 3] = over;
    }
  }
}

/**
 * 拨了阴影、高光的一层：一条链一次算完，照旧只和底下混一次。单独一个循环：和别的调色挤在同一处调用，WebKit 里会慢几倍。
 * `grid` 是底图。落在照片外面的、消失线背后的（`d` 不大于 0，除出来也许又落回照片里），只看自己这个点有多亮。
 */
function layBased(acc, view, { adjust, opacity, blend = 'normal', mask, base }, shape, full, grid) {
  const { one, all, plain } = mixOf(blend);
  if (opacity === 0) return;
  const { x, y, w, step } = view, at = mask ? mask.at : [0, 0], lw = mask ? mask.w : full.w, [k0, k1, j0, j1] = overlap(view, at, lw, mask ? mask.h : full.h);
  if (k0 >= k1 || j0 >= j1) return;
  const tune = adjuster(adjust), out = [0, 0, 0], m = base.map;
  for (let j = j0; j < j1; j++) {
    let p = (j * w + k0) * 4, i = (y + j * step - at[1]) * lw + x + k0 * step - at[0];
    for (let k = k0; k < k1; k++, p += 4, i += step) {
      let a = opacity * acc[p + 3];
      if (shape) a *= shape[i] / 255;
      if (a === 0) continue;
      const r = acc[p], g = acc[p + 1], b = acc[p + 2], R = (acc[p] * 255 + 0.5) | 0, G = (acc[p + 1] * 255 + 0.5) | 0, B = (acc[p + 2] * 255 + 0.5) | 0;
      const X = x + k * step, Y = y + j * step, d = m[6] * X + m[7] * Y + m[8], l = lumOf(R, G, B);
      const near = d > 0 ? baseAt(grid, (m[0] * X + m[1] * Y + m[2]) / d, (m[3] * X + m[4] * Y + m[5]) / d, l) : l;
      tune(R, G, B, out, near);
      if (plain) {
        acc[p] = r + (out[0] / 255 - r) * a;
        acc[p + 1] = g + (out[1] / 255 - g) * a;
        acc[p + 2] = b + (out[2] / 255 - b) * a;
        continue;
      }
      const r1 = out[0] / 255, g1 = out[1] / 255, b1 = out[2] / 255;
      const c = one ? [one(r, r1), one(g, g1), one(b, b1)] : all([r, g, b], [r1, g1, b1]);
      acc[p] = r * (1 - a) + a * c[0];
      acc[p + 1] = g * (1 - a) + a * c[1];
      acc[p + 2] = b * (1 - a) + a * c[2];
    }
  }
}

/** 调好的当成盖在上面的一层，照那种混合和底下合，再按浓淡混进去；透明度不动。 */
function layAdjust(acc, view, { adjust, opacity, blend = 'normal', mask }, shape, full) {
  const { one, all, plain } = mixOf(blend);
  if (opacity === 0) return;
  const { x, y, w, step } = view, at = mask ? mask.at : [0, 0], lw = mask ? mask.w : full.w, [k0, k1, j0, j1] = overlap(view, at, lw, mask ? mask.h : full.h);
  if (k0 >= k1 || j0 >= j1) return;
  const tune = adjuster(adjust), out = [0, 0, 0];
  for (let j = j0; j < j1; j++) {
    let p = (j * w + k0) * 4, i = (y + j * step - at[1]) * lw + x + k0 * step - at[0];
    for (let k = k0; k < k1; k++, p += 4, i += step) {
      let a = opacity * acc[p + 3];
      if (shape) a *= shape[i] / 255;
      if (a === 0) continue;
      const r = acc[p], g = acc[p + 1], b = acc[p + 2];
      tune((r * 255 + 0.5) | 0, (g * 255 + 0.5) | 0, (b * 255 + 0.5) | 0, out);
      if (plain) {
        acc[p] = r + (out[0] / 255 - r) * a;
        acc[p + 1] = g + (out[1] / 255 - g) * a;
        acc[p + 2] = b + (out[2] / 255 - b) * a;
        continue;
      }
      const r1 = out[0] / 255, g1 = out[1] / 255, b1 = out[2] / 255;
      const c = one ? [one(r, r1), one(g, g1), one(b, b1)] : all([r, g, b], [r1, g1, b1]);
      acc[p] = r * (1 - a) + a * c[0];
      acc[p + 1] = g * (1 - a) + a * c[1];
      acc[p + 2] = b * (1 - a) + a * c[2];
    }
  }
}

/** 这一块画得到的几块蒙版，一块一块给：[那一块当成一整个蒙版, 它的像素]。 */
function* blocksOf(view, { at: [left, top], w, h, px }, get) {
  const [k0, k1, j0, j1] = overlap(view, [left, top], w, h);
  if (k0 >= k1 || j0 >= j1) return;
  const { x, y, step } = view, first = (v) => Math.floor(v / BLOCK), from = get(px);
  for (let j = first(y + j0 * step); j <= first(y + (j1 - 1) * step); j++) {
    for (let i = first(x + k0 * step); i <= first(x + (k1 - 1) * step); i++) {
      const at = [Math.max(left, i * BLOCK), Math.max(top, j * BLOCK)];
      yield [{ at, w: Math.min(left + w, (i + 1) * BLOCK) - at[0], h: Math.min(top + h, (j + 1) * BLOCK) - at[1] }, from.block(i, j)];
    }
  }
}

/** 画这一块要的蒙版先备好。算蒙版的时间和画的时间要分开量的（舞台照画一格多久定隔几点），先叫它；不叫也一样画。 */
export function ready(doc, get, x, y, w, h, step = 1) {
  for (const { kind, mask, opacity } of doc.layers) if (mask && (kind === 'pixel' || opacity !== 0)) for (const _ of blocksOf({ x, y, w, h, step }, mask, get));
}

/**
 * 算出一块：从 (x, y) 起，w × h 个点，每隔 `step` 个取一个。回 RGBA，透明没有预乘。
 * 任取一块算，和整张算完再裁出来一个字节不差。
 */
export function render(doc, get, x, y, w, h, step = 1) {
  const acc = new Float32Array(w * h * 4), view = { x, y, w, h, step };
  for (const layer of doc.layers) {
    if (layer.kind === 'fill') {
      const [r, g, b] = layer.color;
      for (let p = 0; p < acc.length; p += 4) acc.set([r / 255, g / 255, b / 255, 1], p);
      continue;
    }
    const it = { ...layer, opacity: layer.opacity ?? 1 };
    if (it.kind === 'adjust') {
      const lay = it.base ? layBased : layAdjust, grid = it.base ? get(it.base.px) : null;
      if (!it.mask || it.opacity === 0) lay(acc, view, it, null, doc, grid);
      else for (const [mask, shape] of blocksOf(view, it.mask, get)) lay(acc, view, { ...it, mask }, shape, doc, grid);
      continue;
    }
    const px = get(it.px);
    if (it.color) {
      layPaper(acc, view, it, px);
      continue;
    }
    if (it.mask) {
      for (const [mask, shape] of blocksOf(view, it.mask, get)) layCut(acc, view, it, px, mask, shape);
      continue;
    }
    if (it.shadow) layHalo(acc, view, haloOf(it, px), it.shadow.color, it.shadow.opacity, it.opacity);
    layPixels(acc, view, it, px);
  }
  const out = new Uint8ClampedArray(acc.length);
  for (let i = 0; i < out.length; i++) out[i] = Math.floor(acc[i] * 255 + 0.5);
  return out;
}

// ---- 合成完：垫底、切角（裁剪） ----
const BED = 96, ZOOM = 1.12; // 模糊垫底：先缩到长边这么多个点；铺满以后再放大一点，边上不露

/**
 * 「照片模糊垫底」的料：合成好的、四边以内那一块（RGBA，没预乘，w × h）缩到长边 96，横竖各糊三遍。回小小的一张 { w, h, data }，不透明；什么都没画的回 null。
 * 颜色按透明加权，透明的地方由旁边的漫过去，太远漫不到的慢慢变成平均的颜色。
 */
export function soft(pixels, w, h) {
  const k = Math.max(1, Math.max(w, h) / BED), W = Math.max(1, Math.round(w / k)), H = Math.max(1, Math.round(h / k)), many = W * H;
  const sum = new Float64Array(many * 4), count = new Float64Array(many), column = Int32Array.from({ length: w }, (_, x) => Math.floor((x * W) / w));
  for (let y = 0, i = 0; y < h; y++) {
    const row = Math.floor((y * H) / h) * W;
    for (let x = 0; x < w; x++, i += 4) {
      const o = (row + column[x]) * 4, a = pixels[i + 3];
      count[o / 4] += 1;
      if (a === 0) continue;
      sum[o] += pixels[i] * a;
      sum[o + 1] += pixels[i + 1] * a;
      sum[o + 2] += pixels[i + 2] * a;
      sum[o + 3] += a;
    }
  }
  const whole = [0, 1, 2, 3].map((c) => { let all = 0; for (let o = c; o < sum.length; o += 4) all += sum[o]; return all; });
  if (whole[3] === 0) return null;
  // 四样都是 0～65025 的整数，下面只加不除：糊几遍都一点不差，到最后才除一次。
  let from = sum.map((v, o) => Math.round((o % 4 === 3 ? v * 255 : v) / count[(o - (o % 4)) / 4])), to = new Float64Array(sum.length);
  const reach = Math.max(1, Math.round((5 * Math.max(W, H)) / BED)), wide = 2 * reach + 1;
  const pass = (length, step, lines, by) => {
    for (let l = 0; l < lines; l++) for (let c = 0; c < 4; c++) {
      const start = l * by + c, at = (i) => from[start + Math.min(length - 1, Math.max(0, i)) * step];
      let held = 0;
      for (let i = -reach; i <= reach; i++) held += at(i);
      for (let i = 0; i < length; i++) {
        to[start + i * step] = held;
        held += at(i + reach + 1) - at(i - reach);
      }
    }
    [from, to] = [to, from];
  };
  for (let i = 0; i < 3; i++) {
    pass(W, 4, H, W * 4);
    pass(H, W * 4, W, 4);
  }
  const full = 65025 * wide * wide * wide * wide * wide * wide, data = new Uint8ClampedArray(many * 4);
  for (let o = 0; o < data.length; o += 4) {
    const a = from[o + 3] / full, rest = (1 - a) / 64;
    for (let c = 0; c < 3; c++) data[o + c] = Math.floor(((255 * from[o + c]) / full + (whole[c] / whole[3]) * rest) / (a + rest) + 0.5);
    data[o + 3] = 255;
  }
  return { w: W, h: H, data };
}

/** 小小的一张放大铺满 `full`，横着或竖着第 `at` 个点落在它的哪两个点中间：[前一个, 后一个, 离前一个几个 1/256]。 */
function between(at, full, small, k) {
  const spot = Math.min(small - 1, Math.max(0, small / 2 + (at + 0.5 - full / 2) / k - 0.5)), first = Math.floor(spot);
  return [first, Math.min(small - 1, first + 1), Math.floor((spot - first) * 256 + 0.5)];
}

/** 圆角多大；离两条直边各多近（`dx`、`dy`，往角里算）的那个点还剩几成。 */
const cornerOf = ({ w, h }, round) => (Math.min(w, h) * round) / 200;
const leftOf = (r, dx, dy) => Math.max(0, r - Math.sqrt(dx * dx + dy * dy) + 0.5);
/** 一张 w × h 的图，圆角把 (x, y) 那个点整个切掉了没有。 */
export function goneBy({ w, h }, round) {
  const r = cornerOf({ w, h }, round);
  return (x, y) => {
    const dx = r - Math.min(x + 0.5, w - x - 0.5), dy = r - Math.min(y + 0.5, h - y - 0.5);
    return dx > 0 && dy > 0 && leftOf(r, dx, dy) === 0;
  };
}

/**
 * 合成完、换给屏幕看的颜色之前：先垫底，再切圆角，就地改 `pixels`。`view` 就是 render 那几样；一格一格做和整张做一样。
 * `under`：[r, g, b]（换到这张图色彩空间的数）、`soft` 的结果，或者 null（JPG 垫白，别的不垫）。只填还空着的地方。
 * 放大过的成品，`doc` 的宽高给放大以后的。没有 `end` 的一个点都不碰。
 */
export function finish(pixels, { x, y, w, h, step = 1 }, { w: W, h: H, end }, under) {
  if (!end) return pixels;
  const bed = under ?? (end.flat ? [255, 255, 255] : null), r = cornerOf({ w: W, h: H }, end.round);
  const k = bed?.data && Math.max(W / bed.w, H / bed.h) * ZOOM, across = bed?.data && Array.from({ length: w }, (_, i) => between(x + i * step, W, bed.w, k));
  for (let j = 0, p = 0; j < h; j++) {
    const v = y + j * step, down = bed?.data && between(v, H, bed.h, k), dy = r - Math.min(v + 0.5, H - v - 0.5);
    if (bed) for (let i = 0, q = p; i < w; i++, q += 4) {
      const a = pixels[q + 3];
      if (a === 255) continue;
      for (let c = 0; c < 3; c++) {
        let color = bed[c];
        if (down) {
          const { w: bw, data } = bed, [l, m, fx] = across[i], [t, b, fy] = down, one = (row, col) => data[(row * bw + col) * 4 + c];
          color = ((one(t, l) * (256 - fx) + one(t, m) * fx) * (256 - fy) + (one(b, l) * (256 - fx) + one(b, m) * fx) * fy + 32768) >> 16;
        }
        pixels[q + c] = Math.floor((pixels[q + c] * a + color * (255 - a)) / 255 + 0.5);
      }
      pixels[q + 3] = 255;
    }
    if (dy > 0) for (let i = 0, q = p; i < w; i++, q += 4) {
      const u = x + i * step, dx = r - Math.min(u + 0.5, W - u - 0.5);
      if (dx <= 0) continue;
      const a = leftOf(r, dx, dy);
      if (a >= 1) continue;
      if (end.flat) for (let c = 0; c < 3; c++) pixels[q + c] = Math.floor(pixels[q + c] * a + 255 * (1 - a) + 0.5);
      else pixels[q + 3] = Math.floor(pixels[q + 3] * a + 0.5);
    }
    p += w * 4;
  }
  return pixels;
}
