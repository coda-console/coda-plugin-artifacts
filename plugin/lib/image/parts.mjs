// 四种图片文件的外壳：拆成一段一段，不解像素。半截的、断了的抛 bad_file「文件不完整」。
import { BufferError } from '../errors.mjs';

export const cut = () => new BufferError('bad_file', '文件不完整');
export const strange = (say = '这种图打不开') => new BufferError('bad_file', say);
export const MOST_PARTS = 200_000;
/** 一个文件最多拆成多少段：一段最小几个字节，塞满了读一遍要占文件的几十倍。1.5 亿像素的 PNG 每 8 KB 切一段也不到这么多。 */
const many = () => strange('这个文件里的小段太多，打不开');
const add = (parts, part) => {
  if (parts.push(part) > MOST_PARTS) throw many();
};
const name = (bytes, at) => bytes.toString('latin1', at, at + 4);

/** 看开头几个字节是哪种；都不是回 null。 */
export function formatOf(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (bytes.length >= 8 && bytes.readUInt32BE(0) === 0x89504e47 && bytes.readUInt32BE(4) === 0x0d0a1a0a) return 'png';
  if (name(bytes, 0) === 'RIFF' && name(bytes, 8) === 'WEBP') return 'webp';
  if (name(bytes, 4) === 'ftyp' && /hei[cxms]|hev[cx]|mif1/.test(bytes.toString('latin1', 8, Math.min(bytes.length, bytes.readUInt32BE(0)))) && !/avi[fs]/.test(name(bytes, 8))) return 'heic';
  return null;
}

/**
 * JPG：{ parts, frame, tail }。parts 是到第一次扫描为止的各段 { mark, data }（data 不含标记和长度），frame 是画面那一段，
 * tail 是收尾标记后面还有多少字节（手机把副图放在那儿）。
 */
export function jpegParts(bytes) {
  const parts = [];
  let at = 2, frame = null, scanned = false;
  for (;;) {
    while (bytes[at] === 0xff && bytes[at + 1] === 0xff) at++; // 垫的字节
    const mark = bytes[at + 1];
    if (bytes[at] !== 0xff || mark === undefined) throw cut();
    if (mark === 0xd9) break;
    if (at + 4 > bytes.length) throw cut();
    const end = at + 2 + bytes.readUInt16BE(at + 2), data = bytes.subarray(at + 4, end);
    if (end > bytes.length) throw cut();
    if (mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc) {
      if (frame || data.length < 6 || data.length < 6 + data[5] * 3) throw strange('这种 JPG 打不开');
      frame = {
        mark, bits: data[0], h: data.readUInt16BE(1), w: data.readUInt16BE(3),
        channels: Array.from({ length: data[5] }, (_, i) => ({ id: data[6 + i * 3], h: data[7 + i * 3] >> 4, v: data[7 + i * 3] & 15 })),
      };
    }
    at = end;
    if (mark !== 0xda) {
      if (!scanned) add(parts, { mark, data });
      continue;
    }
    if (!frame) throw strange('这种 JPG 打不开');
    scanned = true;
    for (;;) { // 跳过这一次扫描的数据：里面的 FF 后面不是 00 就是重启标记
      at = bytes.indexOf(0xff, at);
      if (at < 0 || at + 1 >= bytes.length) throw cut();
      const next = bytes[at + 1];
      if (next !== 0 && !(next >= 0xd0 && next <= 0xd7) && next !== 0xff) break;
      at += next === 0xff ? 1 : 2;
    }
  }
  if (!scanned) throw cut();
  return { parts, frame, tail: bytes.length - at - 2 };
}
const starts = (data, text) => data.toString('latin1', 0, text.length) === text;
export const isExif = ({ mark, data }) => mark === 0xe1 && starts(data, 'Exif\0');
export const isIcc = ({ mark, data }) => mark === 0xe2 && starts(data, 'ICC_PROFILE\0');
export const isMpf = ({ mark, data }) => mark === 0xe2 && starts(data, 'MPF\0');
export function jpegIcc(parts) {
  const found = parts.filter(isIcc).sort((a, b) => a.data[12] - b.data[12]);
  return found.length ? Buffer.concat(found.map(({ data }) => data.subarray(14))) : null;
}
/** 三个分量存的是红绿蓝，还是亮度和色差：照 libjpeg 的认法，写出去的时候标记照抄，两边才说得通。 */
export function storesRgb(parts, { channels }) {
  if (parts.some(({ mark, data }) => mark === 0xe0 && starts(data, 'JFIF\0'))) return false;
  const adobe = parts.find(({ mark, data }) => mark === 0xee && data.length >= 12 && starts(data, 'Adobe'));
  if (adobe) return adobe.data[11] === 0;
  return String.fromCharCode(...channels.map(({ id }) => id)) === 'RGB';
}

/** PNG：各段 [{ kind, data }]，第一段总是 IHDR。 */
export function pngParts(bytes) {
  const parts = [];
  for (let at = 8; ;) {
    if (at + 12 > bytes.length) throw cut();
    const size = bytes.readUInt32BE(at), kind = name(bytes, at + 4), end = at + 12 + size;
    if (end > bytes.length) throw cut();
    add(parts, { kind, data: bytes.subarray(at + 8, at + 8 + size) });
    if (parts.length === 1 && (kind !== 'IHDR' || size !== 13)) throw strange('这种 PNG 打不开');
    if (kind === 'IEND') return parts;
    at = end;
  }
}

/** WebP：各段 [{ kind, data }]。 */
export function webpParts(bytes) {
  const end = 8 + bytes.readUInt32LE(4), parts = [];
  if (end > bytes.length) throw cut();
  for (let at = 12; at + 8 <= end;) {
    const size = bytes.readUInt32LE(at + 4);
    if (at + 8 + size > end) throw cut();
    add(parts, { kind: name(bytes, at), data: bytes.subarray(at + 8, at + 8 + size) });
    at += 8 + size + (size & 1);
  }
  if (!parts.length) throw cut();
  return parts;
}

/** 一份 HEIC 所有的表合着算，最多多少个盒子：1.5 亿像素切成 512 见方的小块也才六百来个。 */
const MOST_BOXES = 50_000;
/** HEIC 一层盒子：[{ kind, data }]。`count` 是 { boxes }，这份文件已经拆出来多少个，几层共用一份。 */
export function boxes(bytes, count) {
  const found = [];
  for (let at = 0; at + 8 <= bytes.length;) {
    let size = bytes.readUInt32BE(at), head = 8;
    if (size === 1) {
      if (at + 16 > bytes.length) throw cut();
      size = Number(bytes.readBigUInt64BE(at + 8));
      head = 16;
    } else if (size === 0) size = bytes.length - at;
    if (size < head || at + size > bytes.length) throw cut();
    if (++count.boxes > MOST_BOXES) throw many();
    found.push({ kind: name(bytes, at + 4), data: bytes.subarray(at + head, at + size) });
    at += size;
  }
  return found;
}
