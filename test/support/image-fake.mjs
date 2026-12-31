// 测试用的假图片模块：批注、版本、原料、事件流、写回文件、人的动作和撤销都是真插件的（一个临时登记的成品格式）；只有要起算图进程的那几条请求在这里答：
// made、save-as 和字体。答的样子照接口说明，画面用的合成代码也是真的（lib/image/）。
// 只认一种图：自己编的 PNG（picture()），用不着三个图片库。字默认画成一个个方块；要看真的字，给 `words`（测试台用浏览器画）。
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { setImmediate as turn } from 'node:timers/promises';
import { promisify } from 'node:util';
import { crc32, deflate as deflating, deflateSync } from 'node:zlib';
import { BufferError } from '../../plugin/lib/errors.mjs';
import { readMeta } from '../../plugin/lib/files.mjs';
import { act, baseOf, ready } from '../../plugin/lib/image/acts.mjs';
import { docPlaces } from './doc-places.mjs';
import { finish, render, soft } from '../../plugin/lib/image/core.mjs';
import { LIMITS, isPath, layersOf, problemOf, sizeGiven } from '../../plugin/lib/image/doc.mjs';
import { planeOf } from '../../plugin/lib/image/frame.mjs';
import { BASE_N, basesOf, needing } from '../../plugin/lib/image/base.mjs';
import { scene, shotAt } from '../../plugin/lib/image/scene.mjs';
import { photoOn } from '../../plugin/lib/image/warp.mjs';
import { heldBy, itemsOf, putItem, sayOf } from '../../plugin/lib/image/items.mjs';
import { P3, SRGB, profileOf, tablesOf } from '../../plugin/lib/image/icc.mjs';
import { maskOf } from '../../plugin/lib/image/mask.mjs';
import { fontHome } from '../../plugin/lib/image/type.mjs';
import { imageKit } from '../../plugin/lib/proposal/kits/image.mjs';
import { failure, json, readBody } from '../../plugin/lib/service.mjs';
import { decodePng } from '../../vendor/open-artifacts/packages/image-editor/src/png.ts';

const deflate = promisify(deflating);
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const TILE = 1024;
const LAYER = 'layers/';
export const VIEW_ONLY = '这种图看得了，存不回去。要改就另存一份 PNG';
export const NOTE = '存回去会变成无损的，文件可能大不少';

/* ---- 图 ---- */

function chunk(name, data) {
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length, 0);
  out.write(name, 4, 'latin1');
  out.set(data, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
function wrapPng(w, h, packed, note) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk('IHDR', head), ...(note ? [chunk('tEXt', Buffer.from(`fake\0${JSON.stringify(note)}`))] : []), chunk('IDAT', packed), chunk('IEND', Buffer.alloc(0))]);
}
const noteIn = (bytes) => JSON.parse(/fake\0(\{.*?\})/.exec(bytes.toString('latin1', 0, 1500))?.[1] ?? '{}');
function lines(w, h, data) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y += 1) raw.set(data.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
  return raw;
}
const encode = async ({ w, h, data }, note) => wrapPng(w, h, await deflate(lines(w, h, data), { level: 1 }), note);
/** 现成的像素编成一份文件。`note`：{ kind, space, icc（base64，space 是 other 时的色彩配置，不给是认不得的） }，不给是 png、srgb。 */
export const png = ({ w, h, data }, note) => wrapPng(w, h, deflateSync(lines(w, h, data), { level: 1 }), note);

/** 一张看得出位置、放大看得出细节的图：底色渐变、一轮亮的、斜纹，每 256 点一道细线。 */
export function picture(w, h, { seed = 0, kind, space, icc, clear = false } = {}) {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0, i = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1, i += 4) {
      const far = Math.hypot(x - w * 0.62, y - h * 0.4) / Math.min(w, h);
      const lit = far < 0.22 ? 70 : 0;
      const stripe = ((x + y + seed) >> 3) % 9 === 0 ? 14 : 0;
      const line = x % 256 === 0 || y % 256 === 0 ? 40 : 0;
      data[i] = Math.min(255, 70 + (x / w) * 90 + lit + stripe + seed);
      data[i + 1] = Math.min(255, 90 + (y / h) * 80 + lit + stripe);
      data[i + 2] = Math.max(0, Math.min(255, 150 - (x / w) * 60 + stripe - line));
      data[i + 3] = clear && far > 0.45 ? 0 : 255;
    }
  }
  return png({ w, h, data }, kind || space ? { kind, space, icc: icc?.toString('base64') } : undefined);
}

/** 缩成 1/n：每边除以 n 向上取整，一格的平均，透明的按多少算。 */
function shrink({ w, h, data }, n) {
  if (n === 1) return { w, h, data };
  const [W, H] = [Math.ceil(w / n), Math.ceil(h / n)];
  const out = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) out.set(mean(data, w, x * n, y * n, Math.min(w, (x + 1) * n), Math.min(h, (y + 1) * n)), (y * W + x) * 4);
  return { w: W, h: H, data: out };
}
function mean(data, w, x0, y0, x1, y1) {
  const sum = [0, 0, 0, 0];
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) {
    const i = (y * w + x) * 4;
    const a = data[i + 3];
    for (let c = 0; c < 3; c += 1) sum[c] += data[i + c] * a;
    sum[3] += a;
  }
  return sum[3] === 0 ? [0, 0, 0, 0] : [...sum.slice(0, 3).map((v) => Math.round(v / sum[3])), Math.round(sum[3] / ((x1 - x0) * (y1 - y0)))];
}
/** 缩放到 W × H。 */
function fitTo({ w, h, data }, W, H) {
  const out = new Uint8Array(W * H * 4);
  const cut = (i, from, to) => [Math.floor((i * from) / to), Math.max(Math.floor((i * from) / to) + 1, Math.floor(((i + 1) * from) / to))];
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const [[x0, x1], [y0, y1]] = [cut(x, w, W), cut(y, h, H)];
    out.set(mean(data, w, x0, y0, x1, y1), (y * W + x) * 4);
  }
  return { w: W, h: H, data: out };
}
function crop({ w, h, data }, x, y) {
  const [cw, ch] = [Math.min(TILE, w - x), Math.min(TILE, h - y)];
  const out = new Uint8Array(cw * ch * 4);
  for (let j = 0; j < ch; j += 1) out.set(data.subarray(((y + j) * w + x) * 4, ((y + j) * w + x + cw) * 4), j * cw * 4);
  return { w: cw, h: ch, data: out };
}

/** 一个字一个方块，汉字宽一点，中间留个缝。量出来的大小和真的字差不多。 */
export function blocks(text, n) {
  const size = text.size / n;
  const rows = text.t.split('\n').map((line) => [...line].map((one) => (one.codePointAt(0) > 0x2e80 ? size : size * 0.58)));
  const wide = rows.map((row) => row.reduce((sum, one) => sum + one, 0));
  const [w, up, step] = [Math.max(1, Math.ceil(Math.max(...wide))), Math.ceil(size * 0.86), size * text.line];
  const h = Math.max(1, Math.ceil(up + size * 0.14 + step * (rows.length - 1)));
  const data = new Uint8Array(w * h * 4);
  const rgb = [1, 3, 5].map((i) => Number.parseInt(text.color.slice(i, i + 2), 16));
  const share = { left: 0, center: 0.5, right: 1 }[text.align];
  rows.forEach((row, r) => {
    let x = (w - wide[r]) * share;
    for (const one of row) {
      const [x0, x1, y0, y1] = [x + size * 0.06, x + one - size * 0.06, r * step + size * 0.08, r * step + size * 0.94];
      for (let v = Math.ceil(y0); v < Math.min(h, y1); v += 1) for (let u = Math.ceil(x0); u < Math.min(w, x1); u += 1) {
        const hollow = u > x0 + one * 0.3 && u < x1 - one * 0.3 && v > y0 + size * 0.28 && v < y1 - size * 0.28;
        if (!hollow) data.set([...rgb, 255], (v * w + u) * 4);
      }
      x += one;
    }
  });
  return { w, h, at: [Math.round(-w * share), -up], data, missing: [] };
}

/** 小图缩成 1/n 以后多大。 */
const smaller = (size, n) => size.map((v) => Math.max(1, Math.round(v / n)));
const rgbOf = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));

/* ---- 模块那半 ---- */

/**
 * `state`：插件的状态目录；`buffer()`：真插件的缓冲层；`words(文字, n)` → { w, h, at, data, missing }：画字。
 * 回答 { format（交给 registerFormat）, wrap(处理函数) → 包好的 files 服务, asked（来问过的）, once（下一次 `路由` 改答这个错误） }。
 */
export function fakeImages({ state, buffer, words = blocks }) {
  const images = new Map(); // 原料编号 → 像素
  const made = new Map(); // 算出来的编号 → 字节
  const drawn = new Map(); // 画好的字
  const levels = new Map();
  const asked = [];
  const faults = [];

  const imageOf = (key, read) => {
    if (!images.has(key)) images.set(key, read().then(decodePng));
    return images.get(key);
  };
  const textOf = (text, n) => {
    const key = JSON.stringify([text, n]);
    if (!drawn.has(key)) drawn.set(key, Promise.resolve(words(text, n)));
    return drawn.get(key);
  };
  async function piecesOf(documents, read) {
    const [held, canvas, cut] = [new Map(), documents.get('canvas'), documents.get('frame')], [, , W, H] = shotAt(planeOf(canvas, cut), 1);
    for (const layer of layersOf(documents)) {
      if (layer.kind === 'photo') held.set(layer.id, { ...photoOn(canvas, cut, await imageOf(layer.px, () => read(layer.px)), [W, H]), at: [0, 0] });
      else if (layer.kind === 'picture') held.set(layer.id, { ...fitTo(await imageOf(layer.px, () => read(layer.px)), ...layer.size), at: [0, 0] });
      else if (layer.kind === 'text') held.set(layer.id, await textOf(layer.text, 1));
    }
    return (layer) => held.get(layer.id) ?? null;
  }
  /** 按像素存的圈，那几张蒙版。照四份的解法取头一份：和页面自己的解法是两处。 */
  async function masksOf(documents, read) {
    const held = new Map();
    for (const { area } of layersOf(documents)) if (area?.type === 'pixels' && !held.has(area.px)) {
      const { w, h, data } = await imageOf(area.px, () => read(area.px));
      held.set(area.px, { w, h, data: Uint8Array.from({ length: w * h }, (_, i) => data[i * 4]) });
    }
    return ({ area }) => held.get(area.px);
  }
  /** 阴影、高光的底图：料和页面问 made 要到的那一份一个取法。 */
  async function basesFor(documents, read) {
    if (needing(documents).length === 0) return undefined;
    const low = new Map();
    for (const layer of layersOf(documents)) {
      if (layer.kind === 'photo') low.set(layer.id, { ...shrink(await imageOf(layer.px, () => read(layer.px)), BASE_N), at: [0, 0] });
      else if (layer.kind === 'picture') low.set(layer.id, { ...fitTo(await imageOf(layer.px, () => read(layer.px)), ...smaller(layer.size, BASE_N)), at: [0, 0] });
      else if (layer.kind === 'text') low.set(layer.id, await textOf(layer.text, BASE_N));
    }
    return basesOf(documents, { pieceOf: (layer) => low.get(layer.id) ?? null, maskOf: await masksOf(documents, read) });
  }
  /** 整张画出来，n 为 1：裁过、转过、垫过底、切过角的那一张，不管 `size` 要多大。一条一条地算，中间让别的事做一做。`bases`：换一份底图（`null` 是一份都没有）。 */
  async function flat(documents, read, bases) {
    const pieceOf = await piecesOf(documents, read);
    const [doc, get] = scene(documents, { n: 1, framed: true, bases: bases === undefined ? await basesFor(documents, read) : bases ?? undefined, pieceOf, maskOf: await masksOf(documents, read), sizeOf: (one) => pieceOf({ id: [...documents].find(([, layer]) => layer === one)[0].slice(LAYER.length) }) });
    const data = new Uint8ClampedArray(doc.w * doc.h * 4);
    for (let y = 0; y < doc.h; y += 128) {
      data.set(render(doc, get, 0, y, doc.w, Math.min(128, doc.h - y)), y * doc.w * 4);
      await turn();
    }
    if (!doc.end) return { w: doc.w, h: doc.h, data };
    const { fill } = doc.end, [x, y, w, h] = shotAt(planeOf(documents.get('canvas'), documents.get('frame')), 1), kept = new Uint8ClampedArray(w * h * 4);
    for (let j = 0; j < h; j += 1) kept.set(data.subarray(((y + j) * doc.w + x) * 4, ((y + j) * doc.w + x + w) * 4), j * w * 4);
    const under = fill === 'blur' ? soft(kept, w, h) : fill ? rgbOf(fill) : null;
    return { w: doc.w, h: doc.h, data: finish(data, { x: 0, y: 0, w: doc.w, h: doc.h }, doc, under) };
  }

  const format = Object.freeze({
    name: 'image', extensions: ['.png', '.jpg', '.jpeg', '.webp', '.heic', '.heif'], typed: ['.png', '.jpg', '.jpeg', '.webp', '.heic', '.heif'],
    labels: { file: '图片', entity: '图层', persistedPaths: 'canvas、layers/<编号>', at: '图层', atMany: '图层' },
    limits: { entities: LIMITS.layers, documentBytes: 65_536 },
    derived: true,
    decode: (bytes) => bytes,
    isPath, isPersisted: () => true,
    entityId: (path) => (path.startsWith(LAYER) ? path.slice(LAYER.length) : null),
    countEntities: (documents) => [...documents.keys()].filter((path) => path.startsWith(LAYER)).length,
    parse(bytes) {
      if (bytes.length < 40 || bytes.readUInt32BE(0) !== 0x89504e47 || bytes.toString('latin1', bytes.length - 8, bytes.length - 4) !== 'IEND') throw new BufferError('bad_file', '不是一张完整的图');
      const src = sha(bytes);
      const { kind = 'png', space = 'srgb' } = noteIn(bytes);
      return { documents: new Map([
        ['canvas', { v: 1, w: bytes.readUInt32BE(16), h: bytes.readUInt32BE(20), src, kind, space }],
        ['layers/photo', { kind: 'photo', name: '照片', by: 'file', place: { in: null, ord: '1' }, px: src }],
      ]), context: undefined, ...(['heic', 'cmyk'].includes(kind) ? { viewOnly: { message: VIEW_ONLY, saveAs: true } } : kind === 'webp' ? { note: NOTE } : {}) };
    },
    serialize() {
      throw new Error('成品不走这条');
    },
    pieces: (data) => [data.px, data.src, data.area?.px].filter(Boolean),
    pieceChecks: { mask: maskOf },
    async render(documents, { to, source }) {
      const { space } = documents.get('canvas');
      const image = await flat(documents, async (key) => readFile(await source(key)));
      const bytes = await encode(image, space === 'srgb' ? undefined : { space });
      await writeFile(to, bytes);
      return { hash: sha(bytes), pixels: sha(image.data) };
    },
    validate: (path, data) => {
      const wrong = problemOf(path, data);
      return wrong && `${path}：${wrong}`;
    },
    merge: () => null,
    mergeIncoming: (path, current, incoming) => incoming,
    annotate: (path, before, after) => (before === undefined || after === undefined ? undefined : { say: sayOf(new Map([[path, before]]), new Map([[path, after]])) }),
    summarize: (changes, notes = []) => ({ say: [...new Set(notes.map((one) => one.say).filter(Boolean))].slice(0, 3).join('，') }),
    normalize: () => new Map(),
    versionForAgent: (documents) => ({ layers: Object.fromEntries(documents) }),
    compareForAgent: (before, after) => ({ before: Object.fromEntries(before), after: Object.fromEntries(after) }),
    act, baseOf, ready, itemsOf, putItem, heldBy, sayOf,
    kit: imageKit,
    anchorFor(ids, documents) {
      const missing = ids.filter((id) => !documents.has(LAYER + id));
      return missing.length > 0 ? { missing } : { anchor: '', label: documents.get(LAYER + ids[0]).name, location: { layer: ids[0] } };
    },
    working: { ids: ({ location }) => [location.layer], join: () => false, empty: () => false },
    focusForAgent: ({ seeing, selected }) => ({ ...(seeing ? { seeing } : {}), ...(selected ? { selected } : {}) }),
    ...docPlaces({ at: (location) => (location?.layer ? LAYER + location.layer : null), of: (id, documents) => (documents.has(LAYER + id) ? { anchor: '', label: documents.get(LAYER + id).name, location: { layer: id } } : undefined) }),
    anchorPaths: ({ location }) => (location?.layer ? [LAYER + location.layer] : []),
    describeAnchor: ({ location }) => (location?.layer ? `图层 ${location.layer}` : '整张图'),
    editHint: '',
  });

  const pixelsAt = (id, key, n) => {
    const at = `${key} ${n}`;
    if (!levels.has(at)) levels.set(at, imageOf(key, () => bytesOf(id, key)).then((image) => shrink(image, n)));
    return levels.get(at);
  };
  /** 和真模块从同一处取：原图不一定留了底（磁盘不能写时复制的，第一次改之前才留）。 */
  const bytesOf = (id, key) => buffer().original(id, key, readFile);
  const keep = (bytes) => {
    const key = sha(bytes);
    made.set(key, bytes);
    return key;
  };
  async function make(id, body, documents) {
    if (body.do === 'screen') {
      const { icc } = noteIn(await bytesOf(id, body.src)), profile = icc ? profileOf(Buffer.from(icc, 'base64')) : null;
      if (!profile) return { tables: null };
      const { light, m, back } = tablesOf(profile, { srgb: SRGB, 'display-p3': P3 }[body.to]);
      return { tables: { light: light.map((one) => [...one]), m, back: [...back[0]] } };
    }
    if (body.do === 'color') return { color: rgbOf(body.color) };
    const { n } = body;
    if (!Number.isInteger(Math.log2(n)) || n < 1 || n > (body.do === 'tiles' ? 512 : 8)) throw new BufferError('invalid', 'n 应为 1、2、4、8');
    if (body.do === 'tiles') {
      const [canvas, { box, pose }] = [documents.get('canvas'), body], [, , W, H] = shotAt(planeOf(canvas, { box, pose }), n);
      const image = await pixelsAt(id, body.src, box || pose ? Math.min(8, n) : n);
      return { tiles: await Promise.all(body.tiles.map(async ([x, y]) => {
        const [left, top] = [x * TILE, y * TILE];
        if (left >= W || top >= H) throw new BufferError('invalid', '没有这一块');
        const tile = box || pose ? photoOn(canvas, { box, pose }, image, [W, H], [left, top, Math.min(TILE, W - left), Math.min(TILE, H - top)]) : crop(image, left, top);
        return { tile: [x, y], key: keep(await encode(tile)), as: 'png', w: tile.w, h: tile.h };
      })) };
    }
    if (body.do === 'scale' && !sizeGiven(body.size, n)) throw new BufferError('invalid', '这一档太大，不单给');
    const block = body.do === 'text' ? await textOf(body.text, n)
      : { ...fitTo(await imageOf(body.px, () => bytesOf(id, body.px)), ...smaller(body.size, n)), at: [0, 0], missing: [] };
    const full = body.do === 'text' ? await textOf(body.text, 1) : null;
    return { key: keep(await deflate(block.data)), as: 'rgba-deflate', w: block.w, h: block.h, at: block.at, missing: block.missing, ...(full ? { size: { at: full.at, w: full.w, h: full.h } } : {}), ...(body.glow ? { glow: block.glow ?? [1, 3, 5].map((i) => Number.parseInt(body.glow.color.slice(i, i + 2), 16)) } : {}) };
  }

  async function saveAs(id, documents) {
    const { checkout, path } = await readMeta(state, id);
    const image = await flat(documents, (key) => bytesOf(id, key));
    const name = `${path.slice(0, -extname(path).length)} 2.png`;
    await writeFile(join(checkout, dirname(name), name.split('/').pop()), await encode(image));
    return { path: name, w: image.w, h: image.h };
  }

  let real;
  const wrap = (handler) => {
    real = handler;
    return async (request, more) => {
      const url = new URL(request.url);
      const [, files, id, action, rest] = url.pathname.split('/');
      if (files === 'fonts') return readFile(join(fontHome(), url.pathname.slice('/fonts/'.length))).then((bytes) => new Response(bytes), () => new Response('{}', { status: 404 }));
      if (files !== 'files' || !['act', 'steps', 'made', 'save-as', 'matter'].includes(action)) return real(request, more);
      if (action === 'matter') return request.method === 'GET' && made.has(rest) ? new Response(made.get(rest)) : real(request, more);
      if (!(await readMeta(state, id).then(({ path }) => format.extensions.includes(extname(path).toLowerCase()), () => false))) return real(request, more);
      try {
        const own = action === 'made' || action === 'save-as';
        const body = request.method === 'POST' ? await readBody(own ? request : request.clone()) : null;
        asked.push({ action, body });
        const bad = faults.findIndex((one) => one.action === action && (one.when?.(body) ?? true));
        if (bad >= 0) throw faults.splice(bad, 1)[0].error;
        if (!own) return await real(request, more);
        const documents = new Map((await buffer().snapshot(id)).documents.map(({ path, data }) => [path, data]));
        if (action === 'made') return json(await make(id, body, documents));
        return json(await saveAs(id, documents));
      } catch (error) {
        return failure(error);
      }
    };
  };
  return {
    format, wrap, asked, flat, bases: basesFor,
    /** 下一次问 `action`（给了 `when` 的，还得交的内容对得上）时答这个错误。 */
    once: (action, error, when) => faults.push({ action, error, when }),
  };
}
