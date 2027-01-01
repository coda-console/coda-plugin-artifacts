// 随机测试里「真的图片」那一种（derived-rounds.mjs、image-beside.test.mjs、image-newer.test.mjs 用）：真的适配器（formats/image.mjs）、真的写回（image/child.mjs 的 out，
// 解码、合成、存回去都是产品那几份），只是在本进程里算、不起进程。图是几十个点的真 PNG、JPG。
// 「画出来是什么」在这里另算：自己解 PNG（image-files.mjs 的 samplesOf）、借画布解 JPG，一层层照定义叠，不引 core.mjs 和 doc.mjs。
// 只算得准这几样，画得出来的层也只造这几样：原图、照原大小贴的小图、字（一块字的像素借 type.mjs 的 draw）、透明度、整张或圈一块的反相、只露一块的原图和小图（圈着照片，或者圈着自己、挪过）、藏、先后。
// 圈的：方方正正的，或者一格一个点的蒙版，都不羽化，可以反过来：这样盖住几成不用取样就算得准。
// 调色的别的种类、光晕、羽化、缩放过的小图、别的混合只藏着放进来：文档照样走，画面归 image-core.test.mjs 管。
import { createRequire } from 'node:module';
import { BufferError } from '../../plugin/lib/errors.mjs';
import { sha256 } from '../../plugin/lib/files.mjs';
import { imageFormatOn } from '../../plugin/lib/formats/image.mjs';
import { draw } from '../../plugin/lib/image/type.mjs';
import { pictures } from './derived-env.mjs';
import { createDesk } from './derived-format.mjs';
import { chunk, chunksOf, COUNT, look, pngOf, samplesOf } from './image-files.mjs';
import { another } from './image-world.mjs';
import { random } from './random.mjs';

const { createCanvas } = createRequire(new URL('../../plugin/lib/image/', import.meta.url))('@napi-rs/canvas');
const plain = (value) => JSON.parse(JSON.stringify(value));

/* ---- 算图：产品的写回，搬到本进程里 ---- */

// 说话、收垃圾、写盘三样换掉，「一件接一件」往后的不要。
const { work, hold } = await another('child.mjs', [
  ["const sweep = runInNewContext('gc');", 'const sweep = () => {};'],
  ['function say(...lines) {', 'function say() {}\nfunction unused(...lines) {'],
  ['  now.files.push(to);\n  writeFileSync(to, bytes);', '  now.made = bytes;'],
], {}, { until: '// ---- 一件接一件 ----', more: 'export const hold = (one) => { now = one; };\nexport { work };\n' });
let tail = Promise.resolve();
/** 照文档算出一张 { bytes, pixels }。一次一件，和重的那条队一样；坏图、太大的带 `final`，和 image/desk.mjs 一样。 */
function computed(documents, source) {
  const run = tail.then(async () => {
    const job = { stopped: false, files: [], made: null };
    const keys = new Set([...documents.values()].filter((data) => !data.hidden).flatMap((data) => [data.src ?? data.px, data.area?.px].filter(Boolean)));
    const pieces = Object.fromEntries(await Promise.all([...keys].map(async (key) => [key, await source(key)])));
    hold(job);
    try {
      const { pixels } = await work.out({ id: 0, docs: plain(Object.fromEntries(documents)), pieces, to: '' });
      return { bytes: job.made, pixels };
    } catch (error) {
      throw ['bad_file', 'too_large'].includes(error.code) ? new BufferError(error.code, error.message, { final: true }) : error;
    }
  });
  tail = run.catch(() => {});
  return run;
}
/** 随机测试用的台子（拖着、失败、写一半停照 derived-format.mjs 的），接成适配器要的样子。 */
const deskOn = (desk) => ({ out: ({ documents, ...rest }) => desk.render(documents, rest), convert: () => Promise.reject(new Error('用不着')), busy: () => false, close: async () => {} });

/* ---- 图 ---- */

/** 一张 w × h 的 RGBA：4 × 4 一块颜色，块里再抖一点，换个说法就完全不一样。`clear`：有的块是空的。 */
function sheet(r, w, h, clear) {
  const colors = Array.from({ length: 80 }, () => [r.int(256), r.int(256), r.int(256), clear && r.int(6) === 0 ? 0 : 255]), data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set(colors[(((i / w) >> 2) * 9 + ((i % w) >> 2)) % 80].map((v, q) => (q < 3 ? v ^ r.int(4) : v)), i * 4);
  return data;
}
function pngFrom(r, w, h, data, type, bits = 8) {
  const samples = [];
  for (let i = 0; i < data.length; i += 4) samples.push(...[data[i], data[i + 1], data[i + 2]].slice(0, COUNT[type] > 2 ? 3 : 1), ...(COUNT[type] % 2 === 0 ? [data[i + 3]] : []));
  return pngOf({ w, h, bits, type, samples: bits === 16 ? samples.map((v) => v * 257) : samples }, r);
}
function jpgFrom(w, h, data) {
  const paper = createCanvas(w, h), pen = paper.getContext('2d'), image = pen.createImageData(w, h);
  image.data.set(data);
  pen.putImageData(image, 0, 0);
  return paper.toBuffer('image/jpeg', 100); // 100 不缩色差：解出来和画的最多差几级
}
const isJpg = (bytes) => bytes[0] === 0xff && bytes[1] === 0xd8;
/** 解成 8 位的 RGBA，不经产品的读法。 */
async function seen(bytes) {
  if (isJpg(bytes)) return look(bytes);
  const { w, h, bits, type, samples } = samplesOf(bytes), count = COUNT[type], data = new Float64Array(w * h * 4), v = (i) => (bits === 16 ? samples[i] / 257 : samples[i]);
  for (let i = 0; i < w * h; i++) data.set([0, 1, 2].map((q) => v(i * count + (count > 2 ? q : 0))).concat(count % 2 ? 255 : v(i * count + count - 1)), i * 4);
  return { w, h, data };
}

/* ---- 笨办法：这些文档画出来是什么 ---- */

const drawn = new Map(); // 字的像素，照写法留着
function wordsOf(text) {
  const key = JSON.stringify(text);
  if (!drawn.has(key)) drawn.set(key, draw(text));
  return drawn.get(key);
}
/** `find(编号)` → 那块原料解开的 { w, h, data }。回 { w, h, data }，0～255 的小数，没预乘。 */
async function painted(documents, find) {
  const { canvas: { w: across, h: down, kind, src }, frame } = documents, { at, size } = frame?.box ?? { at: [0, 0], size: [across, down] }, [north, east, south, west] = frame?.pad ?? [0, 0, 0, 0];
  // 裁过的（这里只造正着裁、加边、垫一色的）：画布换成裁好的那么大，什么都跟着挪 `by`；照片和白纸只在框里露着，别的层加的边上也画。
  const w = size[0] + west + east, h = size[1] + north + south, by = [west - at[0], north - at[1]], out = new Float64Array(w * h * 4);
  const inBox = (X, Y) => X >= west && Y >= north && X < west + size[0] && Y < north + size[1];
  if (kind === 'jpeg') for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inBox(x, y) && x >= by[0] && y >= by[1] && x < by[0] + across && y < by[1] + down) out.fill(255, (y * w + x) * 4, (y * w + x) * 4 + 4);
  /** 圈在原图上的一块：(X, Y) 那一点算进几成。没有圈的整张都算。`moved`：圈完以后跟着挪了多少。 */
  const covering = async (area, [dx, dy] = [0, 0]) => {
    if (!area) return () => 1;
    let of;
    if (area.type === 'pixels') {
      const [left, top, wide, tall] = area.box, cells = await find(area.px);
      of = (x, y) => (x >= left && y >= top && x < left + wide && y < top + tall ? cells.data[((y - top) * wide + x - left) * 4] / 255 : 0);
    } else {
      const [[x0, y0], , [x1, y1]] = area.points;
      of = (x, y) => (x >= x0 && y >= y0 && x < x1 && y < y1 ? 1 : 0);
    }
    return (X, Y) => { const v = of(X - by[0] - dx, Y - by[1] - dy); return area.invert ? 1 - v : v; };
  };
  /** 一块像素盖上去。`clip`：那一点算几成。 */
  const lay = (piece, [left, top], strength, clip = () => true) => {
    for (let y = 0; y < piece.h; y++) {
      for (let x = 0; x < piece.w; x++) {
        const [X, Y] = [left + x + by[0], top + y + by[1]];
        if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
        const p = (Y * w + X) * 4, i = (y * piece.w + x) * 4, a = (piece.data[i + 3] / 255) * strength * clip(X, Y), under = out[p + 3] / 255, over = a + under * (1 - a);
        if (a === 0) continue;
        for (let q = 0; q < 3; q++) out[p + q] = (piece.data[i + q] * a + out[p + q] * under * (1 - a)) / over;
        out[p + 3] = over * 255;
      }
    }
  };
  const layers = Object.entries(documents).filter(([path, { kind: what }]) => path.startsWith('layers/') && what !== 'photo')
    .sort(([a, x], [b, y]) => (x.place.ord < y.place.ord ? -1 : x.place.ord > y.place.ord ? 1 : a < b ? -1 : 1));
  const photo = documents['layers/photo'];
  const bare = await covering(photo.area);
  if (!photo.hidden) lay(await find(photo.px), [0, 0], 1, (X, Y) => (inBox(X, Y) ? bare(X, Y) : 0));
  for (const [path, layer] of layers) {
    if (layer.hidden) continue;
    if (layer.kind === 'picture') {
      const [{ layer: whom, was } = {}] = layer.area?.about ?? [], mine = whom !== undefined && whom !== 'photo';
      if (mine && (was[0] !== layer.size[0] || was[3] !== layer.size[1])) throw new Error('笨办法不会画：跟着自己变了大小的圈');
      lay(await find(layer.px), layer.at, layer.opacity ?? 1, await covering(layer.area, mine ? [layer.at[0] - was[4], layer.at[1] - was[5]] : undefined));
    }
    else if (layer.kind === 'text') {
      const words = wordsOf(layer.text);
      lay(words, layer.at.map((v, i) => v + words.at[i]), layer.opacity ?? 1);
    } else if (layer.adjust.type === 'invert') {
      // 圈在原图上的：原图藏了、换了，这一层就先停用。
      if (layer.area && (photo.hidden || layer.area.about[0].saw.px !== src)) continue;
      const inside = await covering(layer.area);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const p = (y * w + x) * 4, a = (out[p + 3] / 255) * (layer.opacity ?? 1) * inside(x, y);
          for (let q = 0; q < 3; q++) out[p + q] += (255 - 2 * out[p + q]) * a;
        }
      }
    } else throw new Error(`笨办法不会画：${path}`);
  }
  const under = frame?.fill ? [1, 3, 5].map((i) => Number.parseInt(frame.fill.slice(i, i + 2), 16)) : kind === 'jpeg' ? [255, 255, 255] : null;
  if (under) for (let p = 0; p < out.length; p += 4) {
    const a = out[p + 3] / 255;
    for (let q = 0; q < 3; q++) out[p + q] = out[p + q] * a + under[q] * (1 - a);
    out[p + 3] = 255;
  }
  return { w, h, data: out };
}
/** 差多少：PNG 每个通道最多差 1（两边取整不同），JPG 差几级。全透明的地方不看颜色。 */
const NEAR = { png: 1.01, jpeg: 8 };
export function farthest(want, got, jpg) {
  if (want.w !== got.w || want.h !== got.h) return Infinity;
  let most = 0;
  for (let i = 0; i < want.data.length; i += 4) {
    if (jpg) for (let q = 0; q < 3; q++) most = Math.max(most, Math.abs(want.data[i + q] - got.data[i + q]));
    else {
      most = Math.max(most, Math.abs(want.data[i + 3] - got.data[i + 3]));
      // 越透明，颜色取整的差别越看不出：按有多实折。
      for (let q = 0; q < 3; q++) most = Math.max(most, (Math.abs(want.data[i + q] - got.data[i + q]) * want.data[i + 3]) / 255);
    }
  }
  return most;
}

/* ---- 一种图（derived-rounds.mjs 的 picture） ---- */

const IDS = ['a', 'b', 'c'];
const WHOLE = [1, 0, 0, 1, 0, 0];
/** 几种只藏着放进来的。 */
const FANCY = [
  { kind: 'adjust', name: '调色', adjust: { type: 'tone', light: 30, contrast: 0, warm: -20, saturation: 0 }, hidden: true },
  { kind: 'text', name: '发光', at: [2, 9], text: { t: '光', size: 12, weight: 500, color: '#ffffff', align: 'left', line: 1.3 }, glow: { color: '#000000', blur: 3, opacity: 0.5, dx: 0, dy: 1 }, blend: 'screen', hidden: true },
];

/** 按种子定是 PNG 还是 JPG、多大。`formatOf(真的适配器, 哪一版)`：再包一层。`crops`：也裁、也加边；`rings`：也圈像素的、反过来、照片和小图只露一块。 */
export function realPicture(seed, { formatOf = (format) => format, crops = false, rings = false, ...more } = {}) {
  const jpg = seed % 8 >= 4, r = random(seed * 7919 + 13), size = [8 + r.int(25), 8 + r.int(25)];
  const library = new Map(); // 造过的每一块原料：编号 → 字节
  const known = new Map(); // 编号 → [宽, 高]
  const opened = new Map(); // 解开过的
  const spoiled = new Set(); // 图头好好的、画不了的：不拿去当小图，那样停手以后写不进去是应该的，「没毛病」那条就没得核对
  const masks = new Map(); // 造过的蒙版：编号 → [宽, 高]
  const deep = new Set(); // 16 位的：放进来当小图要先转一份，这里不走那条
  const keep = (bytes, w, h) => {
    const hash = sha256(bytes);
    library.set(hash, bytes);
    known.set(hash, [w, h]);
    return bytes;
  };
  const photo = (what) => {
    const r = random(parseInt(sha256(what).slice(0, 8), 16)), [w, h] = r.int(5) < 3 ? size : [8 + r.int(25), 8 + r.int(25)];
    if (jpg) return keep(jpgFrom(w, h, sheet(r, w, h, false)), w, h);
    const type = r.pick([6, 6, 2, 2, 0, 4]);
    const bits = r.int(5) === 0 ? 16 : 8, bytes = keep(pngFrom(r, w, h, sheet(r, w, h, true), type, bits), w, h);
    if (bits === 16) deep.add(sha256(bytes));
    return bytes;
  };
  const top = (documents, over = {}) => ({ in: null, ord: `${Math.max(0, ...Object.entries({ ...documents, ...over }).filter(([path, data]) => data?.place && path.length === 8).map(([, { place }]) => Number(place.ord[0]))) + 1}`.slice(0, 1).replace('0', '1') });
  const act = async (env, action, writeId = `act-${known.size}-${Math.random()}`) => {
    const src = (await env.documents()).canvas?.src;
    return env.buffer.act(env.id, { session: env.session, origin: 'p1', stack: 's1', src, writeId, action, ready: (one) => env.format.ready(one, { held: async (key) => (await env.matter.hold(env.id, key))?.path ?? null }) });
  };
  const kind = {
    name: jpg ? 'jpg' : 'png',
    env: (options) => pictures({ path: jpg ? 'a.jpg' : 'a.png', desk: createDesk(computed), formatOf: (desk, edition) => formatOf(imageFormatOn(deskOn(desk)), edition), ...more, ...options }),
    photo,
    interrupt: 5, // 断一下、换一下的多来几回：每一步之前都要碰到
    /** 半路断了的、空的、根本不是图的。 */
    odd(what) {
      const bytes = photo(what);
      return [() => bytes.subarray(0, bytes.length >> 1), () => bytes.subarray(0, 20), () => Buffer.from(what), () => Buffer.alloc(0)][parseInt(sha256(what).slice(0, 2), 16) % 4]();
    },
    /** 图头好好的，里面的像素坏了。 */
    rotten(what) {
      const bytes = photo(what), [w, h] = known.get(sha256(bytes));
      const same = (made) => (spoiled.add(sha256(made)), deep.has(sha256(bytes)) && deep.add(sha256(made)), made);
      if (!jpg) return same(keep(Buffer.concat([bytes.subarray(0, 8), ...chunksOf(bytes).map(([name, data]) => chunk(name, name === 'IDAT' ? data.subarray(0, data.length >> 1) : data))]), w, h));
      // 去掉量化表：图头齐全，一解就错。
      const kept = [];
      let at = 2;
      for (; bytes[at + 1] !== 0xda; at += 2 + bytes.readUInt16BE(at + 2)) if (bytes[at + 1] !== 0xdb) kept.push(bytes.subarray(at, at + 2 + bytes.readUInt16BE(at + 2)));
      return same(keep(Buffer.concat([bytes.subarray(0, 2), ...kept, bytes.subarray(at)]), w, h));
    },
    base: 'layers/photo',
    keyOf: (data) => data?.px,
    keysOf: (data) => [data?.src, data?.px, data?.area?.px].filter((key) => key !== undefined),
    async shows(documents, bytes, outside = () => undefined) {
      const find = (hash) => {
        const found = library.get(hash) ?? outside(hash);
        if (!found) throw new Error(`台子的毛病：没造过这一块 ${hash}`);
        if (!opened.has(hash)) opened.set(hash, seen(found));
        return opened.get(hash);
      };
      if (isJpg(bytes) !== (documents.canvas.kind === 'jpeg')) return false;
      return farthest(await painted(documents, find), await seen(bytes), isJpg(bytes)) <= NEAR[documents.canvas.kind];
    },
    plain: (id) => [{ op: 'set', path: `layers/${id}`, data: { kind: 'adjust', name: '反相', by: 'person', place: { in: null, ord: '9' }, adjust: { type: 'invert' } } }],
    act,
    async edit({ dice: { int, pick }, chance, count, env, kept, actor = 'person' }) {
      const documents = await env.documents().catch(() => ({})), { w, h, src } = documents.canvas ?? { w: 8, h: 8 };
      const { undo = null, redo = null } = actor === 'person' ? await Promise.resolve(env.steps('s1')).catch(() => ({})) : {};
      if (redo ? chance(0.4) : undo ? chance(0.35) : actor === 'person' && chance(0.03)) { // 没得撤的也按几下
        const what = redo && chance(0.7) ? 'redo' : 'undo';
        return { what, send: ({ writeId }) => act(env, { do: what }, writeId ?? `act-${count()}`) };
      }
      if (crops && documents.canvas && chance(0.45)) {
        const inside = (at, size) => [w, h].reduce((all, most, i) => all * Math.max(0, Math.min(most, at[i] + size[i]) - Math.max(0, at[i])), 1) >= 64;
        let box = { at: [0, 0], size: [Math.max(16, w), Math.max(16, h)], tilt: 0 };
        for (let i = 0; i < 9; i++) {
          const one = { at: [int(w) - 6, int(h) - 6], size: [16 + int(w), 16 + int(h)], tilt: 0 };
          if (inside(one.at, one.size)) box = one;
        }
        const set = pick([{ box }, { box }, { box: null }, { pad: [int(5), int(5), int(5), int(5)] }, { pad: null }, { fill: pick(['#20c040', '#ffffff', null]) }]);
        if (actor === 'person') return { what: 'frame', path: 'frame', send: ({ writeId }) => act(env, { do: 'frame', set }, writeId ?? `act-${count()}`) };
        const data = Object.fromEntries(Object.entries({ ...documents.frame, ...set }).filter(([, value]) => value !== null));
        const writes = [Object.keys(data).length > 0 || !documents.frame ? { op: 'set', path: 'frame', data } : { op: 'delete', path: 'frame' }];
        return { what: `${writes[0].op} frame`, path: 'frame', send: (options) => env.write(writes, options) };
      }
      const id = pick(IDS), path = `layers/${id}`, now = documents[path], spot = () => [int(w + 8) - 8, int(h + 8) - 4];
      let key;
      /** `like`：要和它一样大。圈着自己的换原料时大小不变，笨办法才算得准。 */
      const piece = async (like) => {
        const old = chance(0.3) ? (await kept()).filter((one) => known.has(one) && !deep.has(one) && !spoiled.has(one) && (!like || String(known.get(one)) === String(like))) : []; // 以前交过的，也可能是一张原图；可能坏了
        if (old.length > 0) key = pick(old);
        else {
          const r = random(int(2 ** 31)), size = like ?? [1 + int(12), 1 + int(12)], bytes = keep(pngFrom(r, ...size, sheet(r, ...size, true), 6), ...size);
          key = await env.matter.put(env.id, bytes).catch(() => sha256(bytes));
        }
        return { px: key, of: known.get(key), size: known.get(key) };
      };
      const words = () => ({ t: pick(['周', '去哪', '好\n的']), size: 8 + int(8), weight: 500, color: pick(['#ff0000', '#00ff00', '#ffffff', '#102030']), align: 'left', line: 1.2 });
      /** 随便圈一块：`rings` 时有一半是蒙版。蒙版是黑白的，灰的一格盖住几成也算得准，混几格。 */
      const mask = async () => {
        const old = chance(0.3) ? (await kept()).filter((one) => masks.has(one)) : [];
        const px = old.length > 0 ? pick(old) : await (async () => {
          const [mw, mh] = [2 + int(w), 2 + int(h)], r = random(int(2 ** 31)), [cut, edge] = [r.int(mw + mh), 1 + r.int(4)];
          const cells = Array.from({ length: mw * mh }, (_, i) => { const far = (i % mw) + Math.floor(i / mw) - cut; return far < 0 ? 255 : far < edge ? 60 * (edge - far) : 0; });
          const bytes = keep(pngOf({ w: mw, h: mh, bits: 8, type: 0, samples: cells }, r), mw, mh);
          masks.set(sha256(bytes), [mw, mh]);
          return env.matter.put(env.id, bytes).catch(() => sha256(bytes));
        })();
        key = px;
        const of = masks.get(px);
        return { type: 'pixels', px, of, box: [int(w) - (of[0] >> 1), int(h) - (of[1] >> 1), ...of], feather: 0 };
      };
      const ring = async () => ({ ...(rings && chance(0.6) ? await mask() : square()), ...(rings && chance(0.3) ? { invert: true } : {}) });
      /** 小图身上的一圈：多半落在它里头，露着一截、空着一截。 */
      const ringOn = async ({ at, size: [pw, ph] }) => {
        const one = await ring(), [x, y] = [at[0] + int((pw >> 1) + 1), at[1] + int((ph >> 1) + 1)];
        if (one.type === 'pixels') return { ...one, box: [x - (one.of[0] >> 1), y - (one.of[1] >> 1), ...one.of] };
        const [X, Y] = [x + 2 + int(pw), y + 2 + int(ph)];
        return { ...one, points: [[x, y], [X, y], [X, Y], [x, Y]] };
      };
      const whose = () => (chance(0.5) ? [{ layer: id }] : undefined);
      const square = () => {
        const [x, y] = [int(w - 2), int(h - 2)], [X, Y] = [x + 2 + int(w), y + 2 + int(h)];
        return { type: 'polygon', points: [[x, y], [X, y], [X, Y], [x, Y]], feather: 0 };
      };
      /** 新的一层，没填该由模块填的。 */
      const fresh = async () => {
        const looks = { ...(chance(0.2) ? { hidden: true } : {}), ...(chance(0.2) ? { opacity: pick([0, 0.4, 0.75]) } : {}) };
        return pick([
          async () => ({ kind: 'picture', name: '小图', at: spot(), ...await piece(), ...looks }), async () => ({ kind: 'picture', name: '小图', at: spot(), ...await piece(), ...looks }),
          ...(rings ? Array(3).fill(async () => { const at = spot(), it = await piece([8 + int(14), 8 + int(14)]); return { kind: 'picture', name: '小图', at, ...it, area: { ...await ringOn({ at, ...it }), about: whose() }, ...looks }; }) : []),
          () => ({ kind: 'text', name: '字', at: spot(), text: words(), ...looks }), () => ({ kind: 'adjust', name: '反相', adjust: { type: 'invert' }, ...looks }),
          async () => ({ kind: 'adjust', name: '圈一块', adjust: { type: 'invert' }, area: await ring(), ...looks }), () => pick(FANCY),
          async () => ({ kind: 'picture', name: '缩过的', at: spot(), ...await piece(), size: [1 + int(20), 1 + int(20)], hidden: true }),
        ])();
      };
      /** 由模块填的几样自己填好：人的写入给的就是填好的。圈着自己的，记此刻的框。 */
      const about = (data) => (data.area.about?.[0].layer === id ? [{ layer: id, was: [data.size[0], 0, 0, data.size[1], ...data.at], saw: { px: data.px } }] : [{ layer: 'photo', was: WHOLE, saw: { px: src } }]);
      const filled = (data, was) => ({
        ...data, by: was?.by ?? 'person', place: was?.place ?? top(documents),
        ...(data.area && !data.area.about?.[0].was ? { area: { ...data.area, about: about(data) } } : {}),
      });
      const others = IDS.filter((one) => one !== id && documents[`layers/${one}`]);
      const holed = rings ? IDS.filter((one) => documents[`layers/${one}`]?.kind === 'picture' && documents[`layers/${one}`].area) : [];
      if (holed.length > 0 && chance(0.45)) { // 带圈的小图多挪几下
        const one = pick(holed), at = `layers/${one}`, to = spot();
        if (actor === 'person') return { what: `move ${one}`, path: at, send: ({ writeId }) => act(env, { do: 'move', layer: one, to }, writeId ?? `act-${count()}`) };
        return { what: `挪 ${one}`, path: at, send: (options) => env.write([{ op: 'update', path: at, patch: { at: to } }], options) };
      }
      if (rings && chance(0.3)) {
        const to = chance(0.4) || !(now?.name === '小图' || (now?.kind === 'adjust' && now.adjust?.type === 'invert')) ? 'photo' : id, at = `layers/${to}`, it = documents[at];
        if (it) {
          const area = it.area && chance(0.35) ? null : it.kind === 'picture' ? { ...await ringOn(it), about: whose() } : await ring();
          if (actor === 'person') {
            const set = it.area && area && chance(0.4) ? { 'area.invert': !it.area.invert } : { area };
            return { what: `set ${to} 圈`, key, path: at, send: ({ writeId }) => act(env, { do: 'set', layer: to, set }, writeId ?? `act-${count()}`) };
          }
          const { area: was, ...rest } = it;
          return { what: `圈 ${to}`, key, path: at, send: (options) => env.write([{ op: 'set', path: at, data: area ? filled({ ...rest, area }, it) : rest }], options) };
        }
      }
      if (actor === 'person' && chance(0.75)) {
        const action = await pick([
          ...(now ? [
            () => ({ do: 'order', layer: id, after: pick(['photo', ...others]) }), () => ({ do: 'hide', layer: id, hidden: now.hidden ? !FANCY.some(({ name }) => name === now.name) && now.name !== '缩过的' ? false : true : true }),
            () => ({ do: 'remove', layer: id }),
            ...(now.at ? [() => ({ do: 'move', layer: id, to: spot() })] : []),
            now.kind === 'text' ? () => ({ do: 'set', layer: id, set: { 'text.t': words().t, 'text.color': words().color } }) : () => ({ do: 'set', layer: id, set: { opacity: pick([0.3, 0.6, null]) } }),
          ] : Array(4).fill(async () => {
            const { of, size, at, hidden, opacity, ...data } = await fresh();
            return { do: 'add', layer: id, data: { ...data, ...(at ? { at } : {}), ...(size ? { size } : {}), ...(of ? { of } : {}), ...(opacity === undefined ? {} : { opacity }), ...(hidden ? { hidden } : {}) }, ...(chance(0.3) ? { after: pick(['photo', ...others]) } : {}) };
          })),
          () => ({ do: 'hide', layer: 'photo', hidden: chance(0.6) }),
        ])();
        return { what: `${action.do} ${action.layer}`, key, path, send: ({ writeId }) => act(env, action, writeId ?? `act-${count()}`) };
      }
      const writes = [];
      if (!now) {
        const data = await fresh();
        writes.push({ op: 'set', path, data: actor === 'person' ? filled(data) : data });
      } else if (chance(0.2)) writes.push({ op: 'delete', path });
      else {
        const data = { ...now, ...(now.at ? { at: spot() } : { opacity: pick([0.3, 0.6]) }), ...(now.kind === 'picture' && !now.hidden && chance(0.5) ? await piece(now.area && now.size) : {}), ...(now.kind === 'text' && !now.hidden ? { text: words() } : {}) };
        writes.push({ op: 'set', path, data });
      }
      if (others.length > 0 && chance(0.2)) writes.push({ op: 'delete', path: `layers/${pick(others)}` });
      if (chance(0.15) && documents[kind.base]) {
        const { hidden, ...photo } = documents[kind.base];
        writes.push({ op: 'set', path: kind.base, data: hidden ? photo : { ...photo, hidden: true } });
      }
      return { what: `${writes.map(({ op, path: at }) => `${op} ${at.slice(7)}`).join('、')}`, key, path, send: (options) => env.write(writes, options) };
    },
  };
  return kind;
}
