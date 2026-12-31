// PNG 自己读写：16 位照旧 16 位，没动的点、没动的通道一位不差，别的段（色彩配置、拍摄信息…）照抄。
// 装不下新颜色、新透明的才升格：灰度加了彩色变 RGB，查色表的、不足 8 位的升到 8 位，等等。隔行的读得了，存回去不隔行。
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { carried, withoutThumb } from './exif.mjs';
import { colored, packProfile, unpackProfile } from './icc.mjs';
import { cut, pngParts } from './parts.mjs';

const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const PASSES = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]]; // 隔行的七遍：从哪起、隔几个

/** 解开一遍的过滤，就地改：每行开头那个字节是过滤的种类。回用掉多少字节。 */
function unfilter(z, from, row, rows, step) {
  for (let y = 0; y < rows; y++) {
    const at = from + y * (row + 1) + 1, up = at - row - 1, kind = z[at - 1];
    if (kind > 4) throw cut();
    if (kind === 1) for (let x = step; x < row; x++) z[at + x] += z[at + x - step];
    else if (kind === 2) { if (y) for (let x = 0; x < row; x++) z[at + x] += z[up + x]; }
    else if (kind === 3) for (let x = 0; x < row; x++) z[at + x] += ((x >= step ? z[at + x - step] : 0) + (y ? z[up + x] : 0)) >> 1;
    else if (kind === 4) {
      for (let x = 0; x < row; x++) {
        const a = x >= step ? z[at + x - step] : 0, b = y ? z[up + x] : 0, c = x >= step && y ? z[up + x - step] : 0;
        const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - c - c);
        z[at + x] += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
    }
  }
  return rows * (row + 1);
}

/** 不隔行、8 位以上的，就是平常的图：就地挤掉每行开头那个字节，高低字节就地对调，不另开一份。别的回 undefined。 */
function plainly(z, passes, { bits, step, deep }) {
  const [{ row, ph }] = passes, size = row * ph;
  if (passes.length > 1 || bits < 8 || (deep && z.byteOffset % 2)) return undefined;
  unfilter(z, 0, row, ph, step);
  for (let y = 0; y < ph; y++) z.copyWithin(y * row, y * (row + 1) + 1, (y + 1) * (row + 1));
  if (!deep) return new Uint8Array(z.buffer, z.byteOffset, size);
  z.subarray(0, size).swap16();
  return new Uint16Array(z.buffer, z.byteOffset, size / 2);
}
/** 隔行的、一个字节装几个点的：一个点一个点地摆。 */
function woven(z, passes, { w, h, bits, count, step, deep }) {
  const samples = deep ? new Uint16Array(w * h * count) : new Uint8Array(w * h * count), mask = (1 << bits) - 1;
  let from = 0;
  for (const { x0, y0, dx, dy, pw, ph, row } of passes) {
    const used = unfilter(z, from, row, ph, step);
    for (let y = 0; y < ph; y++) {
      const at = from + y * (row + 1) + 1, start = (y0 + y * dy) * w + x0;
      for (let x = 0; x < pw; x++) {
        for (let c = 0; c < count; c++) {
          const i = x * count + c;
          samples[(start + x * dx) * count + c] = deep ? (z[at + i * 2] << 8) | z[at + i * 2 + 1] : bits === 8 ? z[at + i] : (z[at + ((i * bits) >> 3)] >> (8 - bits - ((i * bits) & 7))) & mask;
        }
      }
    }
    from += used;
  }
  return samples;
}

/** 像素解开以后最多多出来多少字节还照开：有的软件会多写几行、补几个字节，别的看图软件都照样显示。 */
const TAIL = 1024 * 1024;

/** 各段像素拼成一整块：只有一段的不用再抄一份。 */
const packedIn = (parts) => {
  const found = parts.filter(({ kind }) => kind === 'IDAT').map(({ data }) => data);
  return found.length === 1 ? found[0] : Buffer.concat(found);
};

/** 不解像素的那几样：{ w, h, bits, type, parts, clear, table }。 */
export function outline(bytes) {
  const parts = pngParts(bytes), head = parts[0].data, type = head[9], of = (kind) => parts.find((part) => part.kind === kind)?.data;
  return { w: head.readUInt32BE(0), h: head.readUInt32BE(4), bits: head[8], type, parts, clear: type === 4 || type === 6 ? undefined : of('tRNS'), table: of('PLTE') };
}

/** 每个点存着的数：outline 的那几样，再加 samples，一个通道一个（查色表的是第几号），原来几位就是几位。 */
function stored(bytes) {
  const it = outline(bytes), { w, h, bits, type, parts } = it, count = CHANNELS[type], deep = bits === 16;
  const passes = (parts[0].data[12] ? PASSES : [[0, 0, 1, 1]]).map(([x0, y0, dx, dy]) => {
    const pw = Math.ceil((w - x0) / dx), ph = Math.ceil((h - y0) / dy);
    return { x0, y0, dx, dy, pw, ph, row: Math.ceil((pw * count * bits) / 8) };
  }).filter(({ pw, ph }) => pw > 0 && ph > 0);
  const whole = passes.reduce((sum, { ph, row }) => sum + ph * (row + 1), 0); // 解开该有多少字节：少了是坏的，多一点的不看
  let z;
  try {
    z = inflateSync(packedIn(parts), { maxOutputLength: whole + TAIL, chunkSize: whole + 64 }); // 一块装下：默认一小块一小块地解，拼起来要多占一整份
  } catch {
    throw cut();
  }
  if (z.length < whole) throw cut();
  const step = Math.max(1, (count * bits) >> 3), samples = plainly(z, passes, { bits, step, deep }) ?? woven(z, passes, { w, h, bits, count, step, deep });
  return { ...it, samples };
}

/** 读：stored 的那几样，再加 data，8 位的 RGBA，没预乘，还没转正。 */
export function read(bytes) {
  const it = stored(bytes);
  return { ...it, data: toBytes(it) };
}

/** 圈的蒙版：{ w, h, data }，一格一个字节，不摊成 RGBA。收下时核过是 8 位灰度（mask.mjs），不是的当坏的。 */
export function greyOf(bytes) {
  const { w, h, bits, type, samples } = stored(bytes);
  if (type !== 0 || bits !== 8) throw cut();
  return { w, h, data: samples };
}

/** 一个点存着的数 → 0～255。 */
const down = (v, bits) => (bits === 8 ? v : bits === 16 ? Math.round(v / 257) : (v * 255) / ((1 << bits) - 1));

/** 整张 → 8 位 RGBA。 */
function toBytes(it) {
  const { w, h, bits, type, samples, clear, table } = it, count = CHANNELS[type], out = new Uint8ClampedArray(w * h * 4);
  const key = clear && (type === 0 || type === 2) && clear.length >= count * 2 ? Array.from({ length: count }, (_, c) => clear.readUInt16BE(c * 2)) : null;
  for (let i = 0, s = 0, o = 0; i < w * h; i++, s += count, o += 4) {
    if (type === 3) {
      const n = samples[s];
      if (n * 3 + 2 >= table.length) throw cut();
      out[o] = table[n * 3];
      out[o + 1] = table[n * 3 + 1];
      out[o + 2] = table[n * 3 + 2];
      out[o + 3] = clear && n < clear.length ? clear[n] : 255;
      continue;
    }
    const color = count > 2;
    out[o] = down(samples[s], bits);
    out[o + 1] = color ? down(samples[s + 1], bits) : out[o];
    out[o + 2] = color ? down(samples[s + 2], bits) : out[o];
    out[o + 3] = count === 2 || count === 4 ? down(samples[s + count - 1], bits) : key?.every((v, c) => v === samples[s + c]) ? 0 : 255;
  }
  return out;
}

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/** 一张 8 位灰度图 { w, h, data（一点一个字节） } → PNG：圈的蒙版用。行不加过滤：大片一个数，直接压就小。 */
export function greyPng({ w, h, data }, { level = 6 } = {}) {
  const z = Buffer.alloc((w + 1) * h), head = Buffer.alloc(13);
  for (let y = 0; y < h; y++) z.set(data.subarray(y * w, (y + 1) * w), y * (w + 1) + 1);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head[8] = 8;
  return Buffer.concat([SIGNATURE, ...part('IHDR', head), ...part('IDAT', deflateSync(z, { level })), ...part('IEND', Buffer.alloc(0))]);
}

/**
 * 一块像素存成一张新的 PNG，RGBA 一位不差；都不透明就不存透明。`icc` 是色彩配置的原字节，不给就不带。
 * `shot` 是拍摄信息（file.mjs 的 shotOf）；`level` 是压得多狠：给页面看的块用 1，存成文件的用 6。
 */
export function make({ w, h, data }, { icc = null, shot = null, level = 6 } = {}) {
  let clear = false;
  for (let i = 3; i < data.length && !clear; i += 4) clear = data[i] < 255;
  const count = clear ? 4 : 3, row = w * count, z = Buffer.allocUnsafe((row + 1) * h), head = Buffer.alloc(13);
  const line = Buffer.alloc(row), before = Buffer.alloc(row);
  for (let y = 0, i = 0; y < h; y++) {
    line.copy(before);
    for (let x = 0; x < row; x += count, i += 4) for (let c = 0; c < count; c++) line[x + c] = data[i + c];
    filter(z, y * (row + 1), line, before, count, y === 0);
  }
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head[8] = 8;
  head[9] = clear ? 6 : 2;
  const color = icc ? part('iCCP', packProfile(icc)) : [], said = shot ? part('eXIf', shot) : [];
  return Buffer.concat([SIGNATURE, ...part('IHDR', head), ...color, ...said, ...part('IDAT', squeeze(z, level)), ...part('IEND', Buffer.alloc(0))]);
}

const DROPPED = new Set(['PLTE', 'tRNS', 'bKGD', 'sBIT', 'hIST']); // 换了存法就说不通的段

/**
 * 写的前一半：摆好要压的那些行，回 { z, head, parts, … } 给 pack。`now` 是改过的样子，和 `it.data` 一样摆（还没转正回来的、8 位 RGBA）。
 * 一样的通道照原来的数写，不一样的照 `now`。原来全透明、现在也全透明的点算没动：底下藏着的颜色留着。
 *
 * 裁过的多给一样 `cut`：{ w, h, was }，成品多大；`was` 是 { box: [x, y, w, h], at, du, dv, gone }：成品的 (x, y) 原来是第 at + x × du + y × dv 个点，
 * `box` 外面的、`gone(x, y)` 的没有原来的点，`was` 是 null 就是一个都没有（那时 `it` 不用带 samples 和 data）。没有的一律当变过，照 `now` 写。
 */
export function rows(it, now, cut = { w: it.w, h: it.h, was: { box: [0, 0, it.w, it.h], at: 0, du: 1, dv: it.w } }) {
  const { bits, type, samples, clear, data, parts } = it, { w, h, was } = cut;
  const [left, top, right, low] = was ? [was.box[0], was.box[1], was.box[0] + was.box[2], was.box[1] + was.box[3]] : [0, 0, 0, 0], { at = 0, du = 0, dv = 0, gone } = was ?? {};
  /** 成品的 (x, y) 原来是第几个点，没有的 -1。 */
  const from = (x, y) => (x >= left && x < right && y >= top && y < low && !gone?.(x, y) ? at + x * du + y * dv : -1);
  let color = type === 2 || type === 3 || type === 6, alpha = type === 4 || type === 6 || !!clear, moved = false;
  for (let y = 0, i = 0; y < h && !(color && alpha && moved); y++) for (let x = 0; x < w; x++, i += 4) {
    const a = now[i + 3], o = from(x, y) * 4;
    if (o >= 0 && ((a === 0 && data[o + 3] === 0) || (a === data[o + 3] && now[i] === data[o] && now[i + 1] === data[o + 1] && now[i + 2] === data[o + 2]))) continue;
    moved = true;
    if (a !== 0 && (now[i] !== now[i + 1] || now[i] !== now[i + 2])) color = true;
    if (a !== 255) alpha = true;
  }
  const deep = bits === 16, count = (color ? 3 : 1) + (alpha ? 1 : 0), type2 = (color ? 2 : 0) + (alpha ? 4 : 0);
  const same = type2 === type && bits >= 8, had = CHANNELS[type], direct = type !== 3 && bits >= 8;
  const row = w * count * (deep ? 2 : 1), step = count * (deep ? 2 : 1), line = Buffer.alloc(row), before = Buffer.alloc(row), z = Buffer.allocUnsafe((row + 1) * h);
  const hadAlpha = type === 4 || type === 6, full = deep ? 65535 : 255;
  for (let y = 0; y < h; y++) {
    line.copy(before);
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4, i = from(x, y), o = i * 4, s = i * had, none = i < 0, hidden = !none && now[p + 3] === 0 && data[o + 3] === 0;
      for (let c = 0; c < count; c++) {
        const isAlpha = alpha && c === count - 1, q = isAlpha ? 3 : c, value = now[p + q];
        let v;
        if (none || (!hidden && value !== data[o + q])) v = deep ? value * 257 : value;
        else if (!direct) v = data[o + q];
        else if (isAlpha) v = hadAlpha ? samples[s + had - 1] : data[o + 3] === 0 ? 0 : full;
        else v = samples[s + (had > 2 ? q : 0)];
        if (deep) {
          line[(x * count + c) * 2] = v >> 8;
          line[(x * count + c) * 2 + 1] = v & 255;
        } else line[x * count + c] = v;
      }
    }
    filter(z, y * (row + 1), line, before, step, y === 0);
  }
  const head = Buffer.from(parts[0].data);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head[8] = deep ? 16 : 8;
  head[9] = type2;
  head[12] = 0;
  return { z, head, parts, same, grown: color && (type === 0 || type === 4) };
}

/** 写的后一半：压好，和别的段装在一起。像素都在 `z` 里了，原图、改过的那份这时已经用不着。`fresh`：裁过的，像素是正的、大小是新的，拍摄信息跟着写对；读不出的不带。 */
export function pack({ z, head, parts, same, grown }, { fresh = false } = {}) {
  const out = [SIGNATURE], size = { w: head.readUInt32BE(0), h: head.readUInt32BE(4) };
  let packed = false;
  for (const { kind, data: body } of parts) {
    if (kind === 'IHDR') out.push(...part(kind, head));
    else if (kind === 'IDAT') {
      if (!packed) out.push(...part(kind, squeeze(z, 6)));
      packed = true;
    } else if (grown && kind === 'iCCP') out.push(...part(kind, packProfile(colored(unpackProfile(body)))));
    else if (kind === 'eXIf') {
      const said = fresh ? carried(body, size) : withoutThumb(body);
      if (said) out.push(...part(kind, said));
    } else if (same || !DROPPED.has(kind)) out.push(...part(kind, body));
  }
  return Buffer.concat(out);
}

export const write = (it, now) => pack(rows(it, now));

/** 一行挑一种过滤：看哪种剩下的数最小。 */
const tries = [];
function filter(z, at, line, before, step, first) {
  const n = line.length;
  while (tries.length < 3) tries.push(Buffer.alloc(0));
  for (let k = 0; k < 3; k++) if (tries[k].length !== n) tries[k] = Buffer.alloc(n);
  const [sub, up, paeth] = tries;
  let a1 = 0, a2 = 0, a4 = 0;
  const cost = (v) => (v < 128 ? v : 256 - v);
  for (let x = 0; x < n; x++) {
    const v = line[x], a = x >= step ? line[x - step] : 0, b = before[x], c = x >= step ? before[x - step] : 0;
    const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - c - c);
    a1 += cost(sub[x] = v - a);
    a2 += cost(up[x] = v - b);
    a4 += cost(paeth[x] = v - (pa <= pb && pa <= pc ? a : pb <= pc ? b : c));
  }
  const best = first ? 1 : a2 <= a1 && a2 <= a4 ? 2 : a1 <= a4 ? 1 : 4;
  z[at] = best;
  (best === 1 ? sub : best === 2 ? up : paeth).copy(z, at + 1);
}

const squeeze = (z, level) => deflateSync(z, { level, chunkSize: Math.min(z.length + 64, 1024 * 1024) });

/** 一段的几截：长度和名字、内容、校验。先不拼，像素那段大，拼一次就多占一份。 */
function part(kind, data) {
  const head = Buffer.alloc(8), tail = Buffer.alloc(4);
  head.writeUInt32BE(data.length, 0);
  head.write(kind, 4, 'latin1');
  tail.writeUInt32BE(crc32(data, crc32(head.subarray(4))), 0);
  return [head, data, tail];
}
