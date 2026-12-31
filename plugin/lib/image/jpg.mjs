// JPG 的改写：只重编动过的小格（16×16 或 8×8），没动的系数原样抄，拍摄信息、色彩配置整段照抄。渐进式的存回普通式，像素不变。
//
// 系数借 jpeg-js（Apache-2.0）解，它没有给系数的口子，所以改它的源码：版本写死，哪一句对不上当场报错，不会悄悄读错。
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { BufferError } from '../errors.mjs';
import { carried, facing, facingTo, withoutThumb } from './exif.mjs';
import { colored } from './icc.mjs';
import { isExif, isIcc, isMpf, jpegIcc, jpegParts, storesRgb } from './parts.mjs';

const VERSION = '0.4.4', HEAD = 'Exif\0\0', MOST_PART = 65_533; // 一段最多装这么多
const PATCHES = [
  // 系数放进一整块 Int16，每格 64 个；原来是一格一个 Int32Array，大图占的地方翻两番。
  [`var blocks = [];

            // Each block is a Int32Array of length 64 (4 x 64 = 256 bytes)
            requestMemoryAllocation(blocksToAllocate * 256);

            for (var i = 0; i < blocksPerColumnForMcu; i++) {
              var row = [];
              for (var j = 0; j < blocksPerLineForMcu; j++)
                row.push(new Int32Array(64));
              blocks.push(row);
            }`, 'var blocks = new Int16Array(blocksToAllocate * 64); component.across = blocksPerLineForMcu; component.down = blocksPerColumnForMcu;'],
  [`      // If the block is missing and we're in tolerant mode, just skip it.
      if (component.blocks[blockRow] === undefined && opts.tolerantDecoding)
        return;
      decode(component, component.blocks[blockRow][blockCol]);`, `      if (blockRow >= component.down) throw new Error('多出来的格子');
      var from = (blockRow * component.across + blockCol) * 64;
      decode(component, component.blocks.subarray(from, from + 64));`, 2],
  // 只有一个分量的一次扫描带重启间隔时，最后一段会多读几格。
  [`decodeBlock(component, decodeFn, mcu);
          mcu++;`, 'decodeBlock(component, decodeFn, mcu);\n          if (++mcu === mcuExpected) break;'],
  // 要的是系数，不用它算像素。
  ['this.components = [];\n      for', 'this.frame = frame;\n      this.components = [];\n      for'],
  ['lines: buildComponentData(frame, component),', ''],
];

let Decoder = null;
function load() {
  const find = createRequire(import.meta.url), { version } = find('jpeg-js/package.json');
  if (version !== VERSION) throw new Error(`jpeg-js 应为 ${VERSION}，装的是 ${version}`);
  let code = readFileSync(find.resolve('jpeg-js/lib/decoder.js'), 'utf8');
  for (const [from, to, times = 1] of PATCHES) {
    if (code.split(from).length !== times + 1) throw new Error(`jpeg-js 的源码和想的不一样：${from.slice(0, 60)}`);
    code = code.replaceAll(from, () => to);
  }
  return new Function(`${code.replace(/if \(typeof module[\s\S]*$/, '')}; return JpegImage;`)();
}

/**
 * 读出系数：{ w, h, maxH, maxV, mx, my, rgb, keep, parts: 分量 }。一个分量是 { id, h, v, q, across, blocks }，
 * blocks 每格 64 个数，第 (行, 列) 格从 (行 × across + 列) × 64 起。
 */
export function read(bytes) {
  Decoder ??= load();
  const { parts, frame } = jpegParts(bytes), image = new Decoder();
  if (frame.channels.length === 4) throw new BufferError('bad_file', '四色的 JPG 存不回去');
  image.opts = { maxResolutionInMP: 300, tolerantDecoding: false };
  Decoder.resetMaxMemoryUsage(8192 * 1048576);
  try {
    image.parse(bytes);
  } catch (error) {
    throw new BufferError('bad_file', `文件不完整（${error.message}）`);
  }
  const { components, componentsOrder, maxH, maxV, mcusPerLine, mcusPerColumn } = image.frame;
  const channels = componentsOrder.map((id) => {
    const { h, v, quantizationTable: q, across, blocks } = components[id];
    if (!q) throw new BufferError('bad_file', '文件不完整（缺量化表）');
    return { id, h, v, q, across, blocks };
  });
  // 只有一个分量时，写着几乘几的采样不算数：一格就是 8×8，横竖各多少格照画面的大小。
  const alone = channels.length === 1;
  if (alone) Object.assign(channels[0], { h: 1, v: 1 });
  return {
    w: image.width, h: image.height, channels, rgb: channels.length === 3 && storesRgb(parts, frame),
    maxH: alone ? 1 : maxH, maxV: alone ? 1 : maxV, mx: alone ? Math.ceil(image.width / 8) : mcusPerLine, my: alone ? Math.ceil(image.height / 8) : mcusPerColumn,
    keep: parts.filter(({ mark }) => (mark >= 0xe0 && mark <= 0xef) || mark === 0xfe),
  };
}

const COS = Array.from({ length: 64 }, (_, i) => ((i >> 3 ? 1 : Math.SQRT1_2) / 2) * Math.cos(((2 * (i & 7) + 1) * (i >> 3) * Math.PI) / 16));
const half = new Float64Array(64);
/** 8×8 个数 → 量化过的系数，写进 `out` 的第 `at` 个起。 */
function transform(from, q, out, at) {
  for (let y = 0; y < 8; y++) {
    for (let u = 0; u < 8; u++) {
      let sum = 0;
      for (let x = 0; x < 8; x++) sum += COS[u * 8 + x] * from[y * 8 + x];
      half[y * 8 + u] = sum;
    }
  }
  for (let v = 0; v < 8; v++) {
    for (let u = 0; u < 8; u++) {
      let sum = 0;
      for (let y = 0; y < 8; y++) sum += COS[v * 8 + y] * half[y * 8 + u];
      out[at + v * 8 + u] = Math.max(-1023, Math.min(1023, Math.round(sum / q[v * 8 + u])));
    }
  }
}

/** 读出来的那份换成一张新的、还空着的 w × h：量化表、采样、别的段照原来的，一格系数都还没有。 */
export function blank(it, w, h) {
  const mx = Math.ceil(w / (8 * it.maxH)), my = Math.ceil(h / (8 * it.maxV));
  return { ...it, w, h, mx, my, channels: it.channels.map((one) => ({ ...one, across: mx * one.h, blocks: new Int16Array(mx * one.h * my * one.v * 64) })) };
}

/** 拍摄信息里的方向写成 `turn`；裁成新的一张的（给了 `size`）是正的，宽高也换。没有这一段、又不是正的，补一段最短的。 */
export function face(it, turn, size) {
  const at = it.keep.findIndex(isExif), said = it.keep[at]?.data;
  const next = size ? (said ? carried(said, size) : null) : facingTo(said ? withoutThumb(said) : Buffer.from(HEAD, 'latin1'), turn);
  const whole = next && (next.toString('latin1', 0, 6) === HEAD ? next : Buffer.concat([Buffer.from(HEAD, 'latin1'), next]));
  const short = whole?.length > MOST_PART ? facingTo(Buffer.from(HEAD, 'latin1'), turn) : whole; // 只有补上一行就装不下的那种才会
  const rest = it.keep.filter((one) => !isExif(one)), first = rest[0]?.mark === 0xe0 ? 1 : 0;
  it.keep = short ? rest.toSpliced(at < 0 ? first : at, 0, { mark: 0xe1, data: short }) : rest;
}

/**
 * 只重编动过的小格，就地改 `it` 的系数，回重编了几格。`was`、`now` 是人看的样子的 RGBA，`turn`、`next` 是它们各照哪个方向摆出来的；没有 `was` 的整张都编。
 * 黑白的图上加了彩色，就多出两个色差分量；原来的明暗一位不动。
 */
export function restamp(it, was, now, turn = 1, next = turn) {
  const { w, h } = it, { at, du, dv } = facing(next, w, h), old = facing(turn, w, h), b = new Uint32Array(now.buffer, now.byteOffset, w * h);
  const a = was && new Uint32Array(was.buffer, was.byteOffset, w * h);
  /** 存着的这一块 [x0, x1) × [y0, y1) 里，有没有哪个动过的点 `also`。 */
  const some = (x0, y0, x1, y1, also) => {
    for (let y = y0; y < y1; y++) for (let x = x0, o = at + x0 * du + y * dv, p = old.at + x0 * old.du + y * old.dv; x < x1; x++, o += du, p += old.du) if ((!a || a[p] !== b[o]) && (!also || also(o * 4))) return true;
    return false;
  };
  if (it.channels.length === 1 && some(0, 0, w, h, (o) => now[o] !== now[o + 1] || now[o] !== now[o + 2])) {
    const [light] = it.channels, flat = () => new Int16Array(light.blocks.length);
    it.channels = [{ ...light, id: 1 }, { ...light, id: 2, blocks: flat() }, { ...light, id: 3, blocks: flat() }];
    const icc = jpegIcc(it.keep);
    it.keep = it.keep.filter((part) => !isIcc(part) && part.mark !== 0xee); // Adobe 那段说的是只有一个分量
    if (icc) it.keep.push({ mark: 0xe2, data: Buffer.concat([Buffer.from('ICC_PROFILE\0\x01\x01', 'latin1'), colored(icc)]) });
  }
  const mw = it.maxH * 8, mh = it.maxV * 8, planes = it.channels.map(() => new Float64Array(mw * mh)), tile = new Float64Array(64);
  let count = 0;
  for (let my = 0; my < it.my; my++) {
    for (let mx = 0; mx < it.mx; mx++) {
      const x0 = mx * mw, y0 = my * mh, x1 = Math.min(w, x0 + mw), y1 = Math.min(h, y0 + mh);
      if (!some(x0, y0, x1, y1)) continue;
      count++;
      for (let y = 0, i = 0; y < mh; y++) {
        const row = at + Math.min(h - 1, y0 + y) * dv;
        for (let x = 0; x < mw; x++, i++) {
          const o = (row + Math.min(w - 1, x0 + x) * du) * 4, r = now[o], g = now[o + 1], l = now[o + 2];
          if (it.rgb) {
            planes[0][i] = r - 128;
            planes[1][i] = g - 128;
            planes[2][i] = l - 128;
            continue;
          }
          planes[0][i] = 0.299 * r + 0.587 * g + 0.114 * l - 128;
          if (planes.length === 1) continue;
          planes[1][i] = -0.168736 * r - 0.331264 * g + 0.5 * l;
          planes[2][i] = 0.5 * r - 0.418688 * g - 0.081312 * l;
        }
      }
      for (const [i, one] of it.channels.entries()) {
        const sx = it.maxH / one.h, sy = it.maxV / one.v;
        for (let v = 0; v < one.v; v++) {
          for (let u = 0; u < one.h; u++) {
            for (let y = 0; y < 8; y++) {
              for (let x = 0; x < 8; x++) {
                let sum = 0;
                for (let j = 0; j < sy; j++) for (let k = 0; k < sx; k++) sum += planes[i][((v * 8 + y) * sy + j) * mw + (u * 8 + x) * sx + k];
                tile[y * 8 + x] = sum / (sx * sy);
              }
            }
            transform(tile, one.q, one.blocks, ((my * one.v + v) * one.across + mx * one.h + u) * 64);
          }
        }
      }
    }
  }
  return count;
}

const ZIGZAG = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];

/** 照每个字出现几次定码长（JPEG 标准附录 K.2 的做法），最长 16 位。 */
function codesFor(counts) {
  const left = Float64Array.from([...counts, 1]), size = new Int32Array(257), chain = new Int32Array(257).fill(-1);
  for (;;) {
    let a = -1, b = -1;
    for (let i = 0; i < 257; i++) {
      if (!left[i]) continue;
      if (a < 0 || left[i] <= left[a]) [a, b] = [i, a];
      else if (b < 0 || left[i] <= left[b]) b = i;
    }
    if (b < 0) break;
    left[a] += left[b];
    left[b] = 0;
    let i = a;
    for (size[i]++; chain[i] >= 0; size[i]++) i = chain[i];
    chain[i] = b;
    for (i = b; i >= 0; i = chain[i]) size[i]++;
  }
  const bits = new Int32Array(258);
  for (let i = 0; i < 257; i++) if (size[i]) bits[size[i]]++;
  for (let i = 257; i > 16; i--) {
    while (bits[i] > 0) {
      let j = i - 2;
      while (!bits[j]) j--;
      bits[i] -= 2;
      bits[i - 1]++;
      bits[j + 1] += 2;
      bits[j]--;
    }
  }
  let longest = 16;
  while (longest > 0 && !bits[longest]) longest--;
  if (longest > 0) bits[longest]--; // 空出全是 1 的那个码
  const values = [...Array(256).keys()].filter((i) => size[i]).sort((a, b) => size[a] - size[b] || a - b);
  const length = new Uint8Array(256), code = new Uint16Array(256);
  for (let l = 1, next = 0, k = 0; l <= 16; l++, next <<= 1) {
    for (let i = 0; i < bits[l]; i++, k++) {
      length[values[k]] = l;
      code[values[k]] = next++;
    }
  }
  return { lengths: [...bits.slice(1, 17)], values, length, code };
}

const sizeOf = (v) => 32 - Math.clz32(v < 0 ? -v : v);
/** 照写出去的次序走一遍所有的格子：`dc`、`ac` 收（第几套表，符号，几位，值）。 */
function walk({ channels, mx, my }, dc, ac) {
  const last = channels.map(() => 0);
  for (let row = 0; row < my; row++) {
    for (let col = 0; col < mx; col++) {
      for (let c = 0; c < channels.length; c++) {
        const { h, v, across, blocks } = channels[c], set = c ? 1 : 0;
        for (let j = 0; j < v; j++) {
          for (let i = 0; i < h; i++) {
            const at = ((row * v + j) * across + col * h + i) * 64, diff = blocks[at] - last[c];
            last[c] = blocks[at];
            dc(set, sizeOf(diff), sizeOf(diff), diff);
            let run = 0;
            for (let k = 1; k < 64; k++) {
              const value = blocks[at + ZIGZAG[k]];
              if (value === 0) {
                run++;
                continue;
              }
              for (; run > 15; run -= 16) ac(set, 0xf0, 0, 0);
              const size = sizeOf(value);
              ac(set, (run << 4) | size, size, value);
              run = 0;
            }
            if (run) ac(set, 0, 0, 0);
          }
        }
      }
    }
  }
}

/** 存成普通式的 JPG。 */
export function write(it) {
  const { channels, w, h } = it;
  const counts = Array.from({ length: 4 }, () => new Float64Array(256));
  walk(it, (set, symbol) => { counts[set][symbol]++; }, (set, symbol) => { counts[set + 2][symbol]++; });
  const codes = counts.map(codesFor);

  const done = [];
  let out = Buffer.allocUnsafe(1 << 20), o = 0, held = 0, bits = 0;
  const put = (value, n) => {
    held = (held << n) | (value & ((1 << n) - 1));
    for (bits += n; bits >= 8; bits -= 8) {
      const byte = (held >> (bits - 8)) & 255;
      out[o++] = byte;
      if (byte === 255) out[o++] = 0;
    }
    held &= (1 << bits) - 1;
    if (o > out.length - 16) {
      done.push(out.subarray(0, o));
      out = Buffer.allocUnsafe(1 << 20);
      o = 0;
    }
  };
  const emit = (shift) => (set, symbol, size, value) => {
    const { code, length } = codes[set + shift];
    put(code[symbol], length[symbol]);
    if (size) put(value < 0 ? value + (1 << size) - 1 : value, size);
  };
  walk(it, emit(0), emit(2));
  if (bits) put(255, 8 - bits);

  const part = (mark, data) => {
    const head = Buffer.from([255, mark, 0, 0]);
    head.writeUInt16BE(data.length + 2, 2);
    return Buffer.concat([head, Buffer.from(data)]);
  };
  const tables = [...new Set(channels.map(({ q }) => q))], wide = tables.map((q) => q.some((v) => v > 255));
  return Buffer.concat([
    Buffer.from([255, 0xd8]),
    ...it.keep.filter((one) => !isMpf(one)).map((one) => part(one.mark, tidy(one))), // 副图跟着去掉，指向它的那段也去掉
    ...tables.map((q, i) => part(0xdb, [(wide[i] ? 16 : 0) | i, ...ZIGZAG.flatMap((k) => (wide[i] ? [q[k] >> 8, q[k] & 255] : [q[k]]))])),
    part(wide.includes(true) ? 0xc1 : 0xc0, [8, h >> 8, h & 255, w >> 8, w & 255, channels.length, ...channels.flatMap((one) => [one.id, (one.h << 4) | one.v, tables.indexOf(one.q)])]),
    ...(channels.length > 1 ? [0, 1, 2, 3] : [0, 2]).map((i) => part(0xc4, [((i >> 1) << 4) | (i & 1), ...codes[i].lengths, ...codes[i].values])),
    part(0xda, [channels.length, ...channels.flatMap((one, i) => [one.id, i ? 0x11 : 0]), 0, 63, 0]),
    ...done, out.subarray(0, o), Buffer.from([255, 0xd9]),
  ]);
}

/** 里面自带的小缩略图是改之前的样子，去掉。 */
function tidy(part) {
  const { mark, data } = part;
  if (isExif(part)) return withoutThumb(data);
  if (mark === 0xe0 && data.toString('latin1', 0, 5) === 'JFIF\0' && (data[12] || data[13])) return Buffer.concat([data.subarray(0, 12), Buffer.from([0, 0])]);
  if (mark === 0xed && data.toString('latin1', 0, 14) === 'Photoshop 3.0\0') return withoutPhotoshopThumb(data);
  return data;
}

function withoutPhotoshopThumb(data) {
  const kept = [data.subarray(0, 14)];
  for (let at = 14; at < data.length;) {
    if (at + 12 > data.length || data.toString('latin1', at, at + 4) !== '8BIM') return data; // 看不懂就不动
    const id = data.readUInt16BE(at + 4), named = data[at + 6] + 1, from = at + 6 + named + (named & 1);
    if (from + 4 > data.length) return data;
    const size = data.readUInt32BE(from), end = from + 4 + size + (size & 1);
    if (end > data.length + 1) return data;
    if (id !== 1033 && id !== 1036) kept.push(data.subarray(at, end));
    at = end;
  }
  return Buffer.concat(kept);
}
