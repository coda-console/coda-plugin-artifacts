// 一张图的读和写：读出来是转正的、文件自己的数（不换色彩）；写回去只动动过的地方。只在算图的进程里跑。
import { createRequire } from 'node:module';
import { BufferError } from '../errors.mjs';
import { carried, dated, EMPTY, facing, timed, upright } from './exif.mjs';
import { headOf } from './head.mjs';
import { shotIn, whenIn } from './heic.mjs';
import { colored, convert, SRGB } from './icc.mjs';
import * as jpg from './jpg.mjs';
import { formatOf, isExif, isIcc, jpegParts, pngParts, webpParts } from './parts.mjs';
import * as png from './png.mjs';
import * as webp from './webp.mjs';

const find = createRequire(import.meta.url), kit = () => find('@napi-rs/canvas');

/** 借画布解开，回存着的样子的 RGBA。半透明的点经画布会差一点点（最多约 1.3 级），不透明的不差。 */
async function decode(bytes, { w, h }) {
  const { createCanvas, loadImage } = kit();
  let image;
  try {
    image = await loadImage(bytes);
  } catch (error) {
    throw new BufferError('bad_file', `文件不完整（${error.message}）`);
  }
  if (image.width !== w || image.height !== h) throw new BufferError('bad_file', `文件不完整（写着 ${w}×${h}，解出来 ${image.width}×${image.height}）`);
  const paper = createCanvas(w, h), pen = paper.getContext('2d');
  pen.drawImage(image, 0, 0);
  const data = pen.getImageData(0, 0, w, h).data;
  paper.width = paper.height = 1; // 早点把画布占的放掉
  return new Uint8ClampedArray(data.buffer, data.byteOffset, data.length);
}

/** JPG 去掉色彩配置和拍摄信息：解出来的是文件里原本的数、原本的方向。 */
function bare(bytes) {
  const { parts } = jpegParts(bytes), dropped = parts.filter((part) => isIcc(part) || isExif(part)).map(({ data }) => [data.byteOffset - bytes.byteOffset - 4, data.byteOffset - bytes.byteOffset + data.length]);
  const kept = [];
  let at = 0;
  for (const [from, to] of dropped) {
    kept.push(bytes.subarray(at, from));
    at = to;
  }
  return Buffer.concat([...kept, bytes.subarray(at)]);
}

/** 打开一张图：{ head, w, h, data, … }。data 是转正的 RGBA，没预乘。四色的、HEIC 要先转成 PNG 再来。 */
export async function open(bytes) {
  const head = headOf(bytes), { kind, turn } = head, [sw, sh] = turn > 4 ? [head.h, head.w] : [head.w, head.h];
  if (kind === 'heic' || kind === 'cmyk') throw new BufferError('bad_file', '这种图要先转成 PNG');
  const held = kind === 'png' ? png.read(bytes) : null;
  const data = upright(held ? held.data : await decode(kind === 'jpeg' ? bare(bytes) : webp.bare(bytes), { w: sw, h: sh }), sw, sh, turn);
  if (held && turn !== 1) held.data = null; // 转过的另是一份，没转的存的时候再转回来，不留着
  return { head, bytes, w: head.w, h: head.h, data, png: held, sw, sh };
}

/** 转正的再转回存着的样子。 */
function stored(data, { head: { turn }, sw, sh }) {
  if (turn === 1) return data;
  const { at, du, dv } = facing(turn, sw, sh), from = new Uint32Array(data.buffer, data.byteOffset, sw * sh), out = new Uint32Array(sw * sh);
  for (let v = 0, i = 0; v < sh; v++) for (let u = 0, o = at + v * dv; u < sw; u++, o += du) out[i++] = from[o];
  return new Uint8ClampedArray(out.buffer);
}

/** 一张图的拍摄信息，写成能放进一张 w × h 的新 PNG 的样子。没有、读不出都是 null：不耽误存。HEIC 的拍摄时间只写在说明（XMP）里的，补进去。 */
export function shotOf(bytes, size) {
  const find = {
    jpeg: () => jpegParts(bytes).parts.find(isExif)?.data, heic: () => shotIn(bytes),
    png: () => pngParts(bytes).find(({ kind }) => kind === 'eXIf')?.data, webp: () => webpParts(bytes).find(({ kind }) => kind === 'EXIF')?.data,
  };
  try {
    const kind = formatOf(bytes), block = find[kind](), when = kind === 'heic' && !dated(block) && whenIn(bytes);
    const now = block ? carried(block, size) : null;
    return when?.length ? timed(now ?? carried(EMPTY, size), when) : now;
  } catch {
    return null;
  }
}

/**
 * 接力：一步一步做，每步开始时手上只有上一步交出来的那几样，没交出来的当场放掉，`between` 再收一次垃圾。
 * 大图占多少内存看最费的那一步，不是几步加起来。要省就把一步拆成两步，别在步子里头清。
 * `hand` 归它了：做的时候一直在变，叫它的人自己别另外留着里面的东西。回最后手上那几样。
 */
export async function relay(hand, steps, between = () => {}) {
  for (const step of steps) {
    const next = await step(hand);
    for (const name of Object.keys(hand)) delete hand[name];
    Object.assign(hand, next);
    await between();
  }
  return hand;
}

const equal = (a, b) => Buffer.from(a.buffer, a.byteOffset, a.length).equals(Buffer.from(b.buffer, b.byteOffset, b.length));

/**
 * 白板卡面那张小样：有损的 WebP（走网络取，比 PNG 小一个数量级），带透明的照样透明。
 * 颜色在哪儿看都对：原图带色彩配置 `icc` 的照样带上，没有的按 `profile` 换成 sRGB。
 */
export async function preview({ w, h, data }, { icc, profile }) {
  const { createCanvas, ImageData } = kit(), paper = createCanvas(w, h);
  paper.getContext('2d').putImageData(new ImageData(!icc && profile ? convert(data, profile, SRGB) : data, w, h), 0, 0);
  const made = await paper.encode('webp', 85);
  paper.width = paper.height = 1;
  return icc ? webp.profiled(made, colored(icc)) : made;
}

function sameSize({ it, now }) {
  if (now.w !== it.w || now.h !== it.h || now.data.length !== it.data.length) throw new Error(`要写回的是 ${now.w}×${now.h}，原图是 ${it.w}×${it.h}`);
}

/** 每种格式怎么存：从 { it, now } 接到 { made }。一步里写着的就是它要用的，别的上一步已经放掉了。 */
const SAVE = {
  jpeg: [
    ({ it, now }) => {
      const inside = jpg.read(it.bytes);
      jpg.restamp(inside, it.data, now.data, it.head.turn);
      return { inside };
    },
    ({ inside }) => ({ made: jpg.write(inside) }),
  ],
  png: [
    ({ it, now }) => ({ held: { ...it.png, data: stored(it.data, it) }, flat: stored(now.data, it) }),
    ({ held, flat }) => ({ drawn: png.rows(held, flat) }),
    ({ drawn }) => ({ made: png.pack(drawn) }),
  ],
  webp: [
    ({ it, now }) => ({ bytes: it.bytes, w: it.sw, h: it.sh, flat: stored(now.data, it) }),
    ({ bytes, w, h, flat }) => {
      const { createCanvas, ImageData } = kit(), paper = createCanvas(w, h);
      paper.getContext('2d').putImageData(new ImageData(flat, w, h), 0, 0); // 不经 createImageData：那样多占一整张
      let clear = false;
      for (let i = 3; i < flat.length && !clear; i += 4) clear = flat[i] < 255;
      return { bytes, w, h, clear, paper };
    },
    async ({ paper, ...rest }) => {
      const encoded = await paper.encode('webp', 100);
      paper.width = paper.height = 1;
      return { ...rest, encoded };
    },
    ({ bytes, encoded, ...rest }) => ({ made: webp.write(bytes, encoded, rest) }),
  ],
};

/**
 * 把改过的样子写回原来那种格式，回新的一份字节。`now` 是 { w, h, data }，和 `it` 一样摆。一个点都没变就是原来的字节。
 * 下面几步都照原图的大小走，两边不一样大会不报错地写坏，所以先比：对不上是我们自己算错了，不是用户的图有问题。
 * `hand` 是 { it, now }，交出来就归它了（见 relay）；两样自己还要用的，叫下面的 save。
 */
export async function saving(hand, between) {
  const { head } = hand.it;
  if (head.viewOnly) throw new BufferError('read_only', head.viewOnly.message);
  sameSize(hand);
  if (equal(hand.it.data, hand.now.data)) return hand.it.bytes;
  return (await relay(hand, SAVE[head.kind], between)).made;
}
/** `data`：和 `it` 一样大的一份像素。 */
export const save = (it, data) => saving({ it, now: { w: it.w, h: it.h, data } });
