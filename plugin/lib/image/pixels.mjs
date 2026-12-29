// 一块像素上的几件事：缩、裁、数颜色。像素都是 RGBA、8 位、没预乘。纯函数。

/** 横着或竖着，每个新的点由哪几个旧的点、各占多少合成：三角滤波，缩小时按倍数放宽。 */
function weights(from, to) {
  const ratio = from / to, reach = Math.max(1, ratio);
  return Array.from({ length: to }, (_, i) => {
    const middle = (i + 0.5) * ratio - 0.5, first = Math.max(0, Math.ceil(middle - reach)), last = Math.min(from - 1, Math.floor(middle + reach));
    const parts = Array.from({ length: last - first + 1 }, (_, k) => Math.max(0, 1 - Math.abs(first + k - middle) / reach)), sum = parts.reduce((a, b) => a + b, 0);
    return { first, parts: parts.map((v) => v / sum) };
  });
}

/** 缩放到 W × H。每次都从原料算，来回拖不会越来越糊；颜色按透明加权，边上不会带出底下藏着的颜色。 */
export function resize({ w, h, data }, W, H) {
  if (w === W && h === H) return { w, h, data: new Uint8ClampedArray(data) };
  const across = weights(w, W), down = weights(h, H), rows = new Map(), spare = [], out = new Uint8ClampedArray(W * H * 4), sum = new Float64Array(W * 4);
  const rowOf = (y) => { // 横着缩好的一行，用过的留给后面的行接着写：一张大图几千行，每行新开一块会占着很多不还
    let row = rows.get(y);
    if (row) return row;
    row = spare.pop() ?? new Float32Array(W * 4);
    for (let x = 0; x < W; x++) {
      const { first, parts } = across[x], o = x * 4;
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = 0; k < parts.length; k++) {
        const p = (y * w + first + k) * 4, part = data[p + 3] * parts[k];
        r += data[p] * part;
        g += data[p + 1] * part;
        b += data[p + 2] * part;
        a += part;
      }
      row[o] = r;
      row[o + 1] = g;
      row[o + 2] = b;
      row[o + 3] = a;
    }
    rows.set(y, row);
    return row;
  };
  for (let y = 0; y < H; y++) {
    const { first, parts } = down[y];
    for (const [old, row] of rows) {
      if (old >= first) continue;
      rows.delete(old);
      spare.push(row);
    }
    sum.fill(0);
    for (let k = 0; k < parts.length; k++) {
      const row = rowOf(first + k), part = parts[k];
      for (let i = 0; i < sum.length; i++) sum[i] += row[i] * part;
    }
    for (let i = 0, o = y * W * 4; i < sum.length; i += 4, o += 4) {
      const a = sum[i + 3];
      if (a <= 0) continue;
      out[o] = sum[i] / a;
      out[o + 1] = sum[i + 1] / a;
      out[o + 2] = sum[i + 2] / a;
      out[o + 3] = a;
    }
  }
  return { w: W, h: H, data: out };
}

/** 裁出一块；超出去的地方是透明的。 */
export function crop({ w, h, data }, [x, y, cw, ch]) {
  const out = new Uint8ClampedArray(cw * ch * 4), x0 = Math.max(0, x), x1 = Math.min(w, x + cw);
  for (let j = Math.max(0, y); x0 < x1 && j < Math.min(h, y + ch); j++) out.set(data.subarray((j * w + x0) * 4, (j * w + x1) * 4), ((j - y) * cw + x0 - x) * 4);
  return { w: cw, h: ch, data: out };
}

/** 有颜色的像素正好占哪一块：[x, y, 宽, 高]；全透明是 null。 */
export function inkOf({ w, h, data }) {
  let left = w, top = -1, right = -1, bottom = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] === 0) continue;
      if (top < 0) top = y;
      bottom = y;
      if (x < left) left = x;
      if (x > right) right = x;
    }
  }
  return top < 0 ? null : [left, top, right - left + 1, bottom - top + 1];
}

const MANY = 2_000_000; // 超过这么多点就隔着取
/**
 * 一块的数字：{ mean: '#rrggbb', light: [1、50、99 分位], black, white }。
 * 亮度 ＝ 0.2126 R ＋ 0.7152 G ＋ 0.0722 B；black、white 是三个通道都为 0、都为 255 的占百分之几，一位小数。
 * 全透明的点不算，一个点都没有就是 null。
 */
export function numbersOf({ w, h, data }) {
  const skip = Math.ceil(Math.sqrt((w * h) / MANY)), sum = [0, 0, 0], lights = new Float64Array(256);
  let n = 0, black = 0, white = 0;
  for (let y = 0; y < h; y += skip) {
    for (let x = 0; x < w; x += skip) {
      const i = (y * w + x) * 4, r = data[i], g = data[i + 1], b = data[i + 2];
      if (data[i + 3] === 0) continue;
      n++;
      sum[0] += r;
      sum[1] += g;
      sum[2] += b;
      lights[Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)]++;
      if (r + g + b === 0) black++;
      if (r + g + b === 765) white++;
    }
  }
  if (n === 0) return null;
  const at = (share) => { // 从暗到亮排好，第 ⌈share × n⌉ 个
    let left = Math.ceil(share * n);
    for (let v = 0; v < 256; v++) if ((left -= lights[v]) <= 0) return v;
    return 255;
  };
  const percent = (k) => Math.round((k / n) * 1000) / 10;
  return { mean: `#${sum.map((v) => Math.round(v / n).toString(16).padStart(2, '0')).join('')}`, light: [at(0.01), at(0.5), at(0.99)], black: percent(black), white: percent(white) };
}
