// 三样调色的算式：阴影高光（带底图）、鲜艳度、按颜色分别调。它们和旧的四样怎么排成一条链在 core.mjs，底图怎么合出来在 base.mjs。
// 规矩和 core.mjs 一样：不引任何东西，只用加减乘除和 round、floor、min、max、abs，页面和后台一个字节不差。
// 进出的颜色都是 0～255 的整数。tune(r, g, b, out)；高光阴影多收一个 base（这一处周围有多亮，0～255）。

export const lumOf = (r, g, b) => (r * 54 + g * 183 + b * 19) >> 8;
const byte = (v) => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v));

// ---- 阴影、高光 ----
/** 这份调色要不要底图。 */
export const usesBase = (adjust) => adjust.type === 'tone' && Boolean(adjust.shadows || adjust.highlights);
/** 亮度 x（0～1）该变成多少。阴影 a、高光 b：−1～1。两头不动，单调。 */
export function curve(x, a, b) {
  const y = 1 - x, ca = a > 0 ? 1.8 : 0.9, cb = b > 0 ? 0.9 : 1.8;
  return x + a * ca * x * y * y * y + b * cb * x * x * x * y;
}
/** 周围亮度 → 乘几倍。 */
export function gains(shadows, highlights) {
  const a = shadows / 100, b = highlights / 100, k = new Float64Array(256);
  for (let i = 1; i < 256; i++) k[i] = curve(i / 255, a, b) * 255 / i;
  k[0] = 1 + a * (a > 0 ? 1.8 : 0.9);
  return k;
}
/** 颜色跟着亮度放大，最多放大这么多：再暗的地方，三个通道的差也不超过原来的两倍。 */
const CHROMA_MOST = 2;
export function shadowsHighlights({ shadows = 0, highlights = 0 }) {
  const k = gains(shadows, highlights);
  return (r, g, b, out, base) => {
    const low = Math.max(0, Math.min(254, Math.floor(base))), t = base - low, m = k[low] + (k[low + 1] - k[low]) * t;
    const l = lumOf(r, g, b), c = m < CHROMA_MOST ? m : CHROMA_MOST;
    let nr = l * m + (r - l) * c, ng = l * m + (g - l) * c, nb = l * m + (b - l) * c;
    // 提亮时顶到头的：三个通道往亮度那一点收，色相不变，不许削平某一个通道。
    const top = Math.max(nr, ng, nb);
    if (top > 255) {
      const nl = Math.min(255, l * m), f = top > nl ? (255 - nl) / (top - nl) : 0;
      nr = nl + (nr - nl) * f; ng = nl + (ng - nl) * f; nb = nl + (nb - nl) * f;
    }
    out[0] = byte(nr); out[1] = byte(ng); out[2] = byte(nb);
  };
}

// ---- 底图：带透明度加权的引导滤波（He、Sun、Tang 2010） ----
/** 半径，底图格子为单位：照原图长边的六十分之一。`w h` 是底图的大小。 */
const radiusOf = (w, h) => Math.max(2, Math.round(Math.max(w, h) / 60));
const EPS = 400, A_ONE = 65536, B_ONE = 256;

/** 盒子和：整数进、整数出（都远小于 2^53），和从哪头累加起无关。边上照抄最外一格。 */
function boxSum(src, w, h, r, out, tmp) {
  for (let y = 0; y < h; y++) {
    const o = y * w;
    let s = 0;
    for (let x = -r; x <= r; x++) s += src[o + (x < 0 ? 0 : x >= w ? w - 1 : x)];
    for (let x = 0; x < w; x++) {
      tmp[o + x] = s;
      s += src[o + Math.min(w - 1, x + r + 1)] - src[o + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += tmp[(y < 0 ? 0 : y >= h ? h - 1 : y) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = s;
      s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

/**
 * 缩小了的那张 RGBA（没预乘）→ 每一格两个系数：这一处周围的亮度 ＝ a × 这个点自己的亮度 ＋ b。
 * 照透明度加权：透明的地方不算进去。一片都没有东西的地方 a＝1、b＝0，就是只看自己。
 */
export function around({ w, h, data }) {
  const r = radiusOf(w, h), n = w * h, W = new Float64Array(n), WI = new Float64Array(n), WII = new Float64Array(n), tmp = new Float64Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const a = data[p + 3], l = lumOf(data[p], data[p + 1], data[p + 2]);
    W[i] = a; WI[i] = a * l; WII[i] = a * l * l;
  }
  const s0 = boxSum(W, w, h, r, new Float64Array(n), tmp), s1 = boxSum(WI, w, h, r, new Float64Array(n), tmp), s2 = boxSum(WII, w, h, r, new Float64Array(n), tmp);
  const A = W.slice(), B = WI, C = WII; // 复用：A 存权，B 存权×a，C 存权×b
  for (let i = 0; i < n; i++) {
    const weight = data[i * 4 + 3];
    let a = 0, b = 0;
    if (s0[i] > 0) {
      const mean = s1[i] / s0[i], v = Math.max(0, s2[i] / s0[i] - mean * mean), k = v / (v + EPS);
      a = Math.round(k * A_ONE);
      b = Math.round(mean * (1 - k) * B_ONE);
    }
    A[i] = weight; B[i] = weight * a; C[i] = weight * b;
  }
  const t0 = boxSum(A, w, h, r, s0, tmp), t1 = boxSum(B, w, h, r, s1, tmp), t2 = boxSum(C, w, h, r, s2, tmp);
  const a = new Float32Array(n), b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (t0[i] > 0) { a[i] = t1[i] / t0[i] / A_ONE; b[i] = t2[i] / t0[i] / B_ONE; }
    else a[i] = 1;
  }
  return { w, h, a, b };
}

/** 细碎的地方照 a、b 算出来可以离自己很远（大白字压在黑底上）：离自己最多这么多。 */
const REACH = 64;
/**
 * 一处的周围亮度。`(u, v)` 是底图格子坐标（第一格正中是 0, 0）；落在原图外面的只看自己。
 * `l` 是这个点自己现在的亮度。
 */
export function baseAt({ w, h, a, b }, u, v, l) {
  if (!(u >= -0.5 && v >= -0.5 && u <= w - 0.5 && v <= h - 0.5)) return l;
  const x = u < 0 ? 0 : u > w - 1 ? w - 1 : u, y = v < 0 ? 0 : v > h - 1 ? h - 1 : v;
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = x0 + 1 < w ? x0 + 1 : x0, y1 = y0 + 1 < h ? y0 + 1 : y0, tx = x - x0, ty = y - y0;
  const p = (1 - tx) * (1 - ty), q = tx * (1 - ty), s = (1 - tx) * ty, t = tx * ty, i = y0 * w + x0, j = y0 * w + x1, k = y1 * w + x0, m = y1 * w + x1;
  const base = (a[i] * p + a[j] * q + a[k] * s + a[m] * t) * l + b[i] * p + b[j] * q + b[k] * s + b[m] * t;
  const near = base > l + REACH ? l + REACH : base < l - REACH ? l - REACH : base;
  return near < 0 ? 0 : near > 255 ? 255 : near;
}

// ---- 按颜色分别调 ----
export const FAMILIES = ['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas'];
/** 色相 h（0～6）落在哪两种颜色上：正中 30° 全算，两边各 30° 平着过渡（相邻两种加起来是 1）。回 [哪一种, 下一种, 下一种占几成]。 */
export function familiesOf(h) {
  const i = Math.floor(h), f = h - i, t = f <= 0.25 ? 0 : f >= 0.75 ? 1 : (f - 0.25) * 2;
  return [i % 6, (i + 1) % 6, t];
}
/** 三个通道的差不到这么多的按比例少调：灰附近的色相是乱的。 */
const GATE = 32;

/** 六种颜色各拨多少：`adjust` 里只看六个颜色键，一种是 { hue, saturation, lightness }，没写的不动。 */
export function byColour(adjust) {
  const shift = FAMILIES.map((name) => { const c = adjust[name] ?? {}; return [(c.hue ?? 0) / 60, (c.saturation ?? 0) / 100, (c.lightness ?? 0) / 100]; });
  return (r, g, b, out) => {
    const high = Math.max(r, g, b), low = Math.min(r, g, b), span = high - low, l = (high + low) / 510;
    let h = span === 0 ? 0 : high === r ? ((g - b) / span + 6) % 6 : high === g ? (b - r) / span + 2 : (r - g) / span + 4;
    let dh = 0, ds = 0, dl = 0;
    if (span > 0) { // 和 familiesOf 一样，摊开写：每个点新开一个数组，WebKit 会慢一截
      const at = Math.floor(h), f = h - at, t = f <= 0.25 ? 0 : f >= 0.75 ? 1 : (f - 0.25) * 2, gate = span >= GATE ? 1 : span / GATE, p = shift[at % 6], q = shift[(at + 1) % 6];
      dh = (p[0] + (q[0] - p[0]) * t) * gate;
      ds = (p[1] + (q[1] - p[1]) * t) * gate;
      dl = (p[2] + (q[2] - p[2]) * t) * gate;
    }
    // 这一点上什么都没改：原样给回去（走一趟 HSL 再回来会差 1）。
    if (dh === 0 && ds === 0 && dl === 0) {
      out[0] = r; out[1] = g; out[2] = b;
      return;
    }
    if (dh !== 0) h = (h + dh + 12) % 6;
    const room = 1 - Math.abs(2 * l - 1), s = room <= 0 ? 0 : Math.min(1, (span / 255 / room) * (1 + ds)), l2 = dl >= 0 ? l + (1 - l) * dl : l * (1 + dl);
    const c = (1 - Math.abs(2 * l2 - 1)) * s, x = c * (1 - Math.abs((h % 2) - 1)), m = l2 - c / 2;
    let R = c, G = x, B = 0;
    if (!(h < 1)) {
      if (h < 2) { R = x; G = c; } else if (h < 3) { R = 0; G = c; B = x; } else if (h < 4) { R = 0; G = x; B = c; } else if (h < 5) { R = x; G = 0; B = c; } else { R = c; G = 0; B = x; }
    }
    out[0] = Math.round((R + m) * 255); out[1] = Math.round((G + m) * 255); out[2] = Math.round((B + m) * 255);
  };
}

// ---- 鲜艳度 ----
/** 肤色那一段：色相 30° 上下 30°，加得少一半。 */
const SKIN = 0.5, SKIN_HALF = 0.5, SKIN_LESS = 0.5;
/** 提浓时通道差不到这么多的按比例少加：灰里的噪点不许被翻倍。 */
const DULL_GATE = 32;
const PUSH = 2;
export function vibrance({ vibrance: amount = 0 }) {
  const v = amount / 100;
  return (r, g, b, out) => {
    const high = Math.max(r, g, b), low = Math.min(r, g, b), span = high - low;
    if (v === 0 || span === 0) { out[0] = r; out[1] = g; out[2] = b; return; }
    const l = lumOf(r, g, b), dull = 1 - span / 255;
    let f = 1 + v * dull;
    if (v > 0) {
      const h = high === r ? ((g - b) / span + 6) % 6 : high === g ? (b - r) / span + 2 : (r - g) / span + 4;
      const off = Math.abs(h - SKIN), skin = off >= SKIN_HALF ? 0 : 1 - off / SKIN_HALF;
      const want = PUSH * v * dull * (1 - SKIN_LESS * skin) * (span < DULL_GATE ? span / DULL_GATE : 1);
      // 离顶到头还有多少余地：越靠近越加得少，到不了头，几种颜色不会并成一种，色相和亮度都不动。
      const room = Math.min(high > l ? (255 - l) / (high - l) : 256, l > low ? l / (l - low) : 256) - 1;
      f = room <= 0 || want <= 0 ? 1 : 1 + (want * room) / (want + room);
    }
    out[0] = byte(l + (r - l) * f); out[1] = byte(l + (g - l) * f); out[2] = byte(l + (b - l) * f);
  };
}
