// 贴图：解码（PNG、JPEG、WebP 交给画布库，KTX2 交给 three 带的 Basis 转码器）、做缩小层、取样。
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';

export const toLinear = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
const SRGB = Uint8Array.from({ length: 4097 }, (_, i) => {
  const c = i / 4096;
  return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055));
});
export const toSrgb = (c) => SRGB[c <= 0 ? 0 : c >= 1 ? 4096 : (c * 4096 + 0.5) | 0];

const require = createRequire(import.meta.url);

let basis = null;
function transcoder() {
  basis ??= (async () => {
    // 转码器和页面用的是同一个包里的同一份。它是给浏览器写的脚本，不是模块，所以读进来当函数体跑。
    const file = require.resolve('three/examples/jsm/libs/basis/basis_transcoder.js'), dir = dirname(file);
    const make = new Function('require', '__dirname', '__filename', `${readFileSync(file, 'utf8')}\nreturn BASIS;`)(require, dir, file);
    const made = await make({ wasmBinary: readFileSync(file.replace(/js$/, 'wasm')) });
    made.initializeBasis();
    return made;
  })();
  return basis;
}

const RGBA32 = 13; // 转码器里 cTFRGBA32 的号

/** KTX2 自带缩小层：从不超过 `limit` 的那一层起全部解成 RGBA。 */
async function decodeKtx2(bytes, limit) {
  const m = await transcoder(), file = new m.KTX2File(new Uint8Array(bytes));
  try {
    if (!file.isValid() || !file.startTranscoding()) throw new Error('KTX2 解不开');
    const levels = [], count = file.getLevels();
    for (let level = 0; level < count; level++) {
      const info = file.getImageLevelInfo(level, 0, 0), w = info.origWidth, h = info.origHeight;
      if (Math.max(w, h) > limit && level < count - 1) continue;
      const data = new Uint8Array(file.getImageTranscodedSizeInBytes(level, 0, 0, RGBA32));
      if (!file.transcodeImage(data, level, 0, 0, RGBA32, 0, -1, -1)) throw new Error('KTX2 转码失败');
      levels.push({ w, h, data });
    }
    return levels;
  } finally {
    file.close();
    file.delete();
  }
}

/** 长边收到 `limit` 以内的宽高：一次砍一半。 */
export function sizeWithin([w, h], limit) {
  while (Math.max(w, h) > limit) [w, h] = [Math.max(1, w >> 1), Math.max(1, h >> 1)];
  return [w, h];
}

function halve({ w, h, data }, color) {
  const W = Math.max(1, w >> 1), H = Math.max(1, h >> 1), out = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const x0 = Math.min(w - 1, x * 2), x1 = Math.min(w - 1, x * 2 + 1), y0 = Math.min(h - 1, y * 2), y1 = Math.min(h - 1, y * 2 + 1);
      const a = (y0 * w + x0) * 4, b = (y0 * w + x1) * 4, c = (y1 * w + x0) * 4, d = (y1 * w + x1) * 4, o = (y * W + x) * 4;
      for (let k = 0; k < 4; k++) {
        out[o + k] = color && k < 3
          ? toSrgb((toLinear[data[a + k]] + toLinear[data[b + k]] + toLinear[data[c + k]] + toLinear[data[d + k]]) / 4)
          : (data[a + k] + data[b + k] + data[c + k] + data[d + k] + 2) >> 2;
      }
    }
  }
  return { w: W, h: H, data: out };
}

/** 一张图 → { levels: 缩小层, color }。`color`：颜色贴图，缩小在线性空间里做。`limit`：长边超过它的层不留。 */
export async function decode(bytes, mime, color, limit) {
  let levels;
  if (mime === 'image/ktx2') levels = await decodeKtx2(bytes, limit);
  else {
    const { createCanvas, loadImage } = require('@napi-rs/canvas');
    const image = await loadImage(Buffer.from(bytes)), [w, h] = sizeWithin([image.width, image.height], limit);
    const pen = createCanvas(w, h).getContext('2d');
    pen.drawImage(image, 0, 0, w, h);
    levels = [{ w, h, data: new Uint8Array(pen.getImageData(0, 0, w, h).data.buffer) }];
  }
  while (levels.at(-1).w > 1 || levels.at(-1).h > 1) levels.push(halve(levels.at(-1), color));
  return { levels, color };
}

const CLAMP = 33071, MIRROR = 33648; // glTF 的取样方式编号；别的都是重复
function wrap(i, n, mode) {
  if (mode === CLAMP) return i < 0 ? 0 : i >= n ? n - 1 : i;
  if (mode === MIRROR) {
    const p = ((i % (2 * n)) + 2 * n) % (2 * n);
    return p < n ? p : 2 * n - 1 - p;
  }
  const p = i % n;
  return p < 0 ? p + n : p;
}

function bilinear(level, u, v, slot, color, weight, out) {
  const { w, h, data } = level, x = u * w - 0.5, y = v * h - 0.5, x0 = Math.floor(x), y0 = Math.floor(y);
  let fx = x - x0, fy = y - y0;
  if (slot.nearest) [fx, fy] = [fx < 0.5 ? 0 : 1, fy < 0.5 ? 0 : 1];
  const xa = wrap(x0, w, slot.wrapS), xb = wrap(x0 + 1, w, slot.wrapS), ya = wrap(y0, h, slot.wrapT) * w, yb = wrap(y0 + 1, h, slot.wrapT) * w;
  const a = (ya + xa) * 4, b = (ya + xb) * 4, c = (yb + xa) * 4, d = (yb + xb) * 4;
  const wa = (1 - fx) * (1 - fy) * weight, wb = fx * (1 - fy) * weight, wc = (1 - fx) * fy * weight, wd = fx * fy * weight;
  if (color) for (let k = 0; k < 3; k++) out[k] += toLinear[data[a + k]] * wa + toLinear[data[b + k]] * wb + toLinear[data[c + k]] * wc + toLinear[data[d + k]] * wd;
  else for (let k = 0; k < 3; k++) out[k] += (data[a + k] * wa + data[b + k] * wb + data[c + k] * wc + data[d + k] * wd) / 255;
  out[3] += (data[a + 3] * wa + data[b + 3] * wb + data[c + 3] * wc + data[d + 3] * wd) / 255;
}

/** 三线性取样。`rho2`：屏幕上挪一点，贴图上挪了几个「整张图」的平方（两个方向里大的那个）。 */
export function sample(tex, slot, u, v, rho2, out) {
  out[0] = out[1] = out[2] = out[3] = 0;
  const top = tex.levels[0], lod = 0.5 * Math.log2(rho2 * top.w * top.h + 1e-20), most = tex.levels.length - 1;
  if (!(lod > 0) || slot.noMips) {
    bilinear(top, u, v, slot, tex.color, 1, out);
    return out;
  }
  const level = Math.min(most, Math.floor(lod)), f = level === most ? 0 : lod - level;
  bilinear(tex.levels[level], u, v, slot, tex.color, 1 - f, out);
  if (f > 0) bilinear(tex.levels[level + 1], u, v, slot, tex.color, f, out);
  return out;
}
