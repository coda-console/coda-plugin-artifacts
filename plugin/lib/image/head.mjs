// 只读文件头：这张图多大、哪种、能不能改。同步，不解像素，在模块里跑，不引三个图片库。
import { createHash } from 'node:crypto';
import { isPath, known, LIMITS } from './doc.mjs';
import { facing, turnOf } from './exif.mjs';
import { P3, profileOf, profileOfCodes, profileOfGamma, unpackProfile } from './icc.mjs';
import { boxes, cut, formatOf, isExif, isMpf, jpegIcc, jpegParts, pngParts, storesRgb, strange, webpParts } from './parts.mjs';

/** 多少像素以上打不开、只能看；估出来多少 MB（2.3 GB）以上只能看。 */
export const MOST = Object.freeze({ open: 150e6, edit: 50e6, megabytes: 2355 });

/** 改这张图再写回去，大约要多少 MB。`layers` 是有几层整张大的像素，小的按面积折。 */
export function megabytesOf({ kind, bits = 8, w, h }, layers = 0) {
  const each = kind === 'webp' ? 38 : kind === 'png' && bits === 16 ? 44 : 28;
  return 200 + ((w * h) / 1e6) * (each + 4 * layers);
}

const SAY = {
  other: { message: '这种图看得了，存不回去。要改就另存一份 PNG', saveAs: true },
  big: { message: '这张图太大，只能看', saveAs: false },
  yet: { message: '这种图还改不了，只能看', saveAs: false },
};

const RARE = [0xc3, 0xc9, 0xca]; // 无损的、算术编码的：画布解得开，系数我们读不了。12 位的画布解出来是花的，算打不开
function readJpeg(bytes) {
  const { parts, frame, tail } = jpegParts(bytes), { mark, bits, w, h, channels } = frame;
  if (![0xc0, 0xc1, 0xc2, ...RARE].includes(mark) || bits !== 8 || ![1, 3, 4].includes(channels.length)) throw strange('这种 JPG 打不开');
  const icc = jpegIcc(parts), profile = profileOf(icc), [most, tall] = ['h', 'v'].map((k) => Math.max(...channels.map((c) => c[k])));
  const look = RARE.includes(mark) || !profile || channels.some((c) => !c.h || !c.v || most % c.h || tall % c.v);
  const loses = tail > 0 && parts.some(isMpf) ? '这个文件里还带着一张副图（HDR 或连拍用的），改过再存就没有了' : undefined;
  return {
    kind: channels.length === 4 ? 'cmyk' : 'jpeg', w, h, bits: 8, rgb: channels.length === 3 && storesRgb(parts, frame),
    turn: turnOf(parts.find(isExif)?.data), icc, profile, look: look ? 'yet' : undefined, note: loses,
  };
}

function readPng(bytes) {
  const parts = pngParts(bytes), head = parts[0].data, of = (kind) => parts.find((part) => part.kind === kind)?.data;
  const [bits, type] = [head[8], head[9]], allowed = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] }[type];
  if (!allowed?.includes(bits) || head[12] > 1 || !of('IDAT') || (type === 3 && !of('PLTE'))) throw strange('这种 PNG 打不开');
  const packed = of('iCCP'), codes = of('cICP'), icc = packed ? unpackProfile(packed) : null, gamma = of('gAMA');
  const profile = icc?.length === 0 ? null : codes ? profileOfCodes(codes) : icc || of('sRGB') || !gamma ? profileOf(icc) : profileOfGamma(gamma.readUInt32BE(0));
  return { kind: 'png', w: head.readUInt32BE(0), h: head.readUInt32BE(4), bits, turn: turnOf(of('eXIf')), icc, profile, look: of('acTL') || !profile ? 'yet' : undefined };
}

function readWebp(bytes) {
  const parts = webpParts(bytes), of = (kind) => parts.find((part) => part.kind === kind)?.data;
  const wide = of('VP8X'), lossy = of('VP8 '), clean = of('VP8L'), size = (d, at) => d.readUIntLE(at, 3) + 1;
  let w, h;
  if (wide) [w, h] = [size(wide, 4), size(wide, 7)];
  else if (clean) [w, h] = [(clean.readUInt32LE(1) & 0x3fff) + 1, ((clean.readUInt32LE(1) >>> 14) & 0x3fff) + 1];
  else if (lossy) [w, h] = [lossy.readUInt16LE(6) & 0x3fff, lossy.readUInt16LE(8) & 0x3fff];
  else throw strange('这种 WebP 打不开');
  const moves = !!of('ANIM') || !!of('ANMF');
  if (!moves && !lossy && !clean) throw cut();
  const icc = of('ICCP') ?? null, profile = profileOf(icc);
  return { kind: 'webp', w, h, bits: 8, turn: turnOf(of('EXIF')), icc, profile, look: moves || !profile ? 'yet' : undefined, note: clean ? undefined : '存回去会变成无损的，文件可能大不少' };
}

/** HEIC：主图的大小和朝向写在 meta 盒子的属性里。 */
function readHeic(bytes) {
  const of = (list, kind) => list.find((box) => box.kind === kind)?.data, top = boxes(bytes), meta = of(top, 'meta');
  if (!meta || !top.some(({ kind }) => kind === 'mdat')) throw cut();
  const inside = boxes(meta.subarray(4)), first = of(inside, 'pitm'), shelf = of(inside, 'iprp');
  if (!first || !shelf) throw strange();
  const main = first[0] ? first.readUInt32BE(4) : first.readUInt16BE(4), lists = boxes(shelf), all = boxes(of(lists, 'ipco')), table = of(lists, 'ipma');
  const wide = table[0] > 0, long = table[3] & 1;
  const every = new Set(); // 用到过的盒子，一个只记一次：表里可以把同一个指上千万遍
  let at = 8, mine = [];
  for (let i = table.readUInt32BE(4); i > 0; i--) {
    const id = wide ? table.readUInt32BE(at) : table.readUInt16BE(at), n = table[at + (wide ? 4 : 2)];
    at += wide ? 5 : 3;
    if (id === main) mine = [];
    for (let k = 0; k < n; k++, at += long ? 2 : 1) {
      const box = all[(long ? table.readUInt16BE(at) & 0x7fff : table[at] & 0x7f) - 1];
      if (!box) continue;
      every.add(box);
      if (id === main) mine.push(box);
    }
  }
  const size = of(mine, 'ispe'), colored = (list) => list.filter(({ kind }) => kind === 'colr').map(({ data }) => data);
  const own = colored(mine), colors = own.length ? own : colored([...every]); // 切成小块存的，色彩可以只写在小块上
  const icc = colors.find((data) => ['prof', 'rICC'].includes(data.toString('latin1', 0, 4)))?.subarray(4) ?? null, codes = colors.find((data) => data.toString('latin1', 0, 4) === 'nclx');
  if (!size) throw strange();
  const quarter = (of(mine, 'irot')?.[0] ?? 0) & 1, [w, h] = [size.readUInt32BE(4), size.readUInt32BE(8)];
  return { kind: 'heic', w: quarter ? h : w, h: quarter ? w : h, bits: 8, turn: 1, icc, profile: !icc && codes?.readUInt16BE(4) === 12 ? P3 : profileOf(icc) };
}

/**
 * 一张图的头：{ kind, w, h（转正以后的）, turn, bits, icc, profile, space, note?, viewOnly? }。`icc` 是色彩配置的原字节或 null；
 * `profile` 是 null 就是色彩配置认不得；`note` 是第一次改之前要说的一句；`viewOnly` 是 { message, saveAs }。
 * 读不了的抛 bad_file。
 */
export function headOf(bytes, { platform = process.platform } = {}) {
  const read = { jpeg: readJpeg, png: readPng, webp: readWebp, heic: readHeic }[formatOf(bytes)];
  if (!read) throw bytes.length < 12 ? cut() : strange();
  let head;
  try {
    head = read(bytes);
  } catch (error) {
    if (error.code === 'bad_file') throw error;
    throw cut(); // 往下读读出了界
  }
  if (!(head.w > 0 && head.h > 0)) throw strange();
  if (head.w * head.h > MOST.open || Math.max(head.w, head.h) > LIMITS.canvas) throw strange('这张图太大，打不开');
  const { w, h } = facing(head.turn, head.w, head.h), foreign = head.kind === 'cmyk' || head.kind === 'heic';
  if (foreign && platform !== 'darwin') throw strange('这台机器打不开这种图');
  const big = head.w * head.h > MOST.edit || megabytesOf(head) > MOST.megabytes;
  const { look, ...rest } = head, viewOnly = big ? SAY.big : foreign ? SAY.other : look && SAY[look], named = head.profile?.name;
  return { ...rest, w, h, space: named === 'p3' ? 'p3' : named === 'srgb' ? 'srgb' : 'other', ...(viewOnly ? { viewOnly: { ...viewOnly }, note: undefined } : {}) };
}

/** 一张图 → 刚打开时的两份文档：{ documents, bits, viewOnly?, note? }，`bits` 是每个通道几位。坏的抛 bad_file。 */
export function parse(bytes, options) {
  const { w, h, kind, space, bits, viewOnly, note } = headOf(bytes, options), src = createHash('sha256').update(bytes).digest('hex');
  const documents = new Map([
    ['canvas', { v: 1, w, h, src, kind, space }],
    ['layers/photo', { kind: 'photo', name: '照片', by: 'file', place: { in: null, ord: '1' }, px: src }],
  ]);
  return { documents, bits, ...(viewOnly ? { viewOnly } : {}), ...(note ? { note } : {}) };
}

/** 太长的画布以前收过：那不是更新的写法，换一张普通的图就该又能改。 */
const within = ({ w, h, ...rest }) => ({ ...rest, w: Number.isInteger(w) ? Math.min(w, LIMITS.canvas) : w, h: Number.isInteger(h) ? Math.min(h, LIMITS.canvas) : h });
/** 版本记录里有没有这一版不认识的。`entries` 是每一行的 { path, before, after }，没筛过的原文。 */
export const newer = (entries) => entries.some(({ path, before, after }) => !isPath(path) || [before, after].some((data) => data != null && !known(path, path === 'canvas' ? within(data) : data)));
