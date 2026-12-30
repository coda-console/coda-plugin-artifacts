// WebP 的外壳：写回只存无损的，色彩配置、拍摄信息和别的段照抄；看一眼的小样只换色彩配置。编码借 @napi-rs/canvas，外壳自己拼。
import { carried, withoutThumb } from './exif.mjs';
import { webpParts } from './parts.mjs';

const part = (kind, data) => {
  const head = Buffer.alloc(8);
  head.write(kind, 0, 'latin1');
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data, Buffer.alloc(data.length & 1)]);
};
const wrap = (parts) => {
  const body = Buffer.concat([Buffer.from('WEBP'), ...parts.map(({ kind, data }) => part(kind, data))]), head = Buffer.from('RIFF\0\0\0\0', 'latin1');
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
};
const IMAGE = new Set(['VP8X', 'VP8 ', 'VP8L', 'ALPH']);

/** 去掉色彩配置和拍摄信息：这样解出来的就是文件里原本的数、原本的方向。 */
export const bare = (bytes) => wrap(webpParts(bytes).filter(({ kind }) => kind !== 'ICCP' && kind !== 'EXIF').map(({ kind, data }) => {
  if (kind !== 'VP8X') return { kind, data };
  const flags = Buffer.from(data);
  flags[0] &= ~0x28;
  return { kind, data: flags };
}));

/** `encoded`：画布编出来的无损 WebP；`bytes`：原来那个文件。`fresh`：裁过的，像素是正的、大小是新的，拍摄信息跟着写对。回装好的一份。 */
export function write(bytes, encoded, { w, h, clear, fresh = false }) {
  const old = webpParts(bytes), image = webpParts(encoded).find(({ kind }) => kind === 'VP8L');
  if (!image) throw new Error('编出来的不是无损的 WebP');
  const of = (kind) => old.filter((one) => one.kind === kind), rest = old.filter(({ kind }) => !IMAGE.has(kind) && kind !== 'ICCP' && kind !== 'EXIF');
  const exif = of('EXIF').map(({ kind, data }) => ({ kind, data: fresh ? carried(data, { w, h }) : withoutThumb(data) })).filter(({ data }) => data);
  if (!of('ICCP').length && !exif.length && !rest.length) return wrap([image]);
  const wide = Buffer.alloc(10);
  wide[0] = (of('ICCP').length ? 0x20 : 0) | (clear ? 0x10 : 0) | (exif.length ? 0x08 : 0) | (rest.some(({ kind }) => kind === 'XMP ') ? 0x04 : 0);
  wide.writeUIntLE(w - 1, 4, 3);
  wide.writeUIntLE(h - 1, 7, 3);
  return wrap([{ kind: 'VP8X', data: wide }, ...of('ICCP'), image, ...exif, ...rest]);
}

/** 画布编出来的一份，里面的色彩配置换成 `icc`（画布自己带的是 sRGB 那一份）。 */
export function profiled(encoded, icc) {
  const parts = webpParts(encoded);
  if (!parts.some(({ kind }) => kind === 'ICCP')) throw new Error('编出来的 WebP 没有放色彩配置的地方');
  return wrap(parts.map(({ kind, data }) => ({ kind, data: kind === 'ICCP' ? icc : data })));
}
