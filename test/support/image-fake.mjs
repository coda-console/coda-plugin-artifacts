// 测试用的假图片模块：批注、版本、原料、事件流、写回文件都是真插件的（一个临时登记的成品格式）；只有图片自己的那几条请求在这里答：
// act、steps、made、save-as，和只能看的那句 problem。答的样子照接口说明，画面用的合成代码也是真的（lib/image/）。
// 只认一种图：自己编的 PNG（picture()），用不着三个图片库。字默认画成一个个方块；要看真的字，给 `words`（测试台用浏览器画）。
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { setImmediate as turn } from 'node:timers/promises';
import { promisify } from 'node:util';
import { crc32, deflate as deflating, deflateSync } from 'node:zlib';
import { BufferError } from '../../plugin/lib/errors.mjs';
import { readMeta } from '../../plugin/lib/files.mjs';
import { render } from '../../plugin/lib/image/core.mjs';
import { LIMITS, between, isPath, layersOf, matrixOf, problemOf, sawOf, scene } from '../../plugin/lib/image/doc.mjs';
import { putItem, sayOf } from '../../plugin/lib/image/items.mjs';
import { failure, json, readBody } from '../../plugin/lib/service.mjs';
import { decodePng } from '../../vendor/open-artifacts/packages/image-editor/src/png.ts';

const deflate = promisify(deflating);
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const TILE = 1024;
const LAYER = 'layers/';
export const VIEW_ONLY = '这种图看得了，存不回去。要改就另存一份 PNG';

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
function lines(w, h, data) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y += 1) raw.set(data.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
  return raw;
}
const encode = async ({ w, h, data }, note) => wrapPng(w, h, await deflate(lines(w, h, data), { level: 1 }), note);
/** 现成的像素编成一份文件。`note`：{ kind, space }，不给是 png、srgb。 */
export const png = ({ w, h, data }, note) => wrapPng(w, h, deflateSync(lines(w, h, data), { level: 1 }), note);

/** 一张看得出位置、放大看得出细节的图：底色渐变、一轮亮的、斜纹，每 256 点一道细线。 */
export function picture(w, h, { seed = 0, kind, space, clear = false } = {}) {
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
  return png({ w, h, data }, kind || space ? { kind, space } : undefined);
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

/* ---- 模块那半 ---- */

/**
 * `state`：插件的状态目录；`buffer()`：真插件的缓冲层；`words(文字, n)` → { w, h, at, data, missing }：画字。
 * 回答 { format（交给 registerFormat）, wrap(处理函数) → 包好的 files 服务, asked（来问过的）, once（下一次 `路由` 改答这个错误） }。
 */
export function fakeImages({ state, buffer, words = blocks }) {
  const images = new Map(); // 原料编号 → 像素
  const made = new Map(); // 算出来的编号 → 字节
  const drawn = new Map(); // 画好的字
  const stacks = new Map();
  const receipts = new Map();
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
    const held = new Map();
    for (const layer of layersOf(documents)) {
      if (layer.kind === 'photo') held.set(layer.id, { ...await imageOf(layer.px, () => read(layer.px)), at: [0, 0] });
      else if (layer.kind === 'picture') held.set(layer.id, { ...fitTo(await imageOf(layer.px, () => read(layer.px)), ...layer.size), at: [0, 0] });
      else if (layer.kind === 'text') held.set(layer.id, await textOf(layer.text, 1));
    }
    return (layer) => held.get(layer.id) ?? null;
  }
  /** 整张画出来，n 为 1：写进文件的就是它。一条一条地算，中间让别的事做一做。 */
  async function flat(documents, read) {
    const [doc, get] = scene(documents, { n: 1, pieceOf: await piecesOf(documents, read) });
    const data = new Uint8Array(doc.w * doc.h * 4);
    for (let y = 0; y < doc.h; y += 128) {
      data.set(render(doc, get, 0, y, doc.w, Math.min(128, doc.h - y)), y * doc.w * 4);
      await turn();
    }
    return { w: doc.w, h: doc.h, data };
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
      const { kind = 'png', space = 'srgb' } = JSON.parse(/fake\0(\{.*?\})/.exec(bytes.toString('latin1', 0, 200))?.[1] ?? '{}');
      return { documents: new Map([
        ['canvas', { v: 1, w: bytes.readUInt32BE(16), h: bytes.readUInt32BE(20), src, kind, space }],
        ['layers/photo', { kind: 'photo', name: '照片', by: 'file', place: { in: null, ord: '1' }, px: src }],
      ]), context: undefined };
    },
    serialize() {
      throw new Error('成品不走这条');
    },
    pieces: (data) => [data.px, data.src].filter(Boolean),
    async render(documents, { to, piece }) {
      const { space } = documents.get('canvas');
      const image = await flat(documents, piece);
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
    summarize: (changes) => ({ layers: changes.length }),
    normalize: () => new Map(),
    versionForAgent: (documents) => ({ layers: Object.fromEntries(documents) }),
    compareForAgent: (before, after) => ({ before: Object.fromEntries(before), after: Object.fromEntries(after) }),
    anchorPaths: ({ location }) => (location?.layer ? [LAYER + location.layer] : []),
    anchorText: () => null,
    describeAnchor: ({ location }) => (location?.layer ? `图层 ${location.layer}` : '整张图'),
    editHint: '',
  });

  const pixelsAt = (id, key, n) => {
    const at = `${key} ${n}`;
    if (!levels.has(at)) levels.set(at, imageOf(key, () => bytesOf(id, key)).then((image) => shrink(image, n)));
    return levels.get(at);
  };
  async function bytesOf(id, key) {
    const answer = await real(new Request(`http://service/files/${id}/matter/${key}`), { caller: { local: true }, signal: new AbortController().signal });
    if (!answer.ok) throw new BufferError('invalid', '没有这张图');
    return Buffer.from(await answer.arrayBuffer());
  }
  const keep = (bytes) => {
    const key = sha(bytes);
    made.set(key, bytes);
    return key;
  };
  async function make(id, body, documents) {
    const { n } = body;
    if (![1, 2, 4, 8].includes(n)) throw new BufferError('invalid', 'n 应为 1、2、4、8');
    if (body.do === 'tiles') {
      if (body.src !== documents.get('canvas').src) throw new BufferError('invalid', 'src 不是现在这张');
      const image = await pixelsAt(id, body.src, n);
      return { tiles: await Promise.all(body.tiles.map(async ([x, y]) => {
        const tile = crop(image, x * TILE, y * TILE);
        return { tile: [x, y], key: keep(await encode(tile)), as: 'png', w: tile.w, h: tile.h };
      })) };
    }
    const block = body.do === 'text' ? await textOf(body.text, n)
      : { ...fitTo(await imageOf(body.px, () => bytesOf(id, body.px)), ...body.size.map((v) => Math.max(1, Math.round(v / n)))), at: [0, 0], missing: [] };
    return { key: keep(await deflate(block.data)), as: 'rgba-deflate', w: block.w, h: block.h, at: block.at, missing: block.missing };
  }

  /* ---- 人的动作 ---- */

  const sayStep = (step) => (step ? { say: step.say } : null);
  const stackOf = (id, name, src) => {
    const key = `${id} ${name}`;
    if (stacks.get(key)?.src !== src) stacks.set(key, { src, undo: [], redo: [] });
    return stacks.get(key);
  };
  const stepsOf = (stack) => ({ undo: sayStep(stack.undo.at(-1)), redo: sayStep(stack.redo.at(-1)) });
  /** 一个动作 → 几份文档的新样子。 */
  function change(body, documents) {
    const path = LAYER + body.layer;
    const layer = documents.get(path);
    const gone = (id) => new BufferError('missing_document', '那一层已经不在了，这一步没做', { paths: [{ path: LAYER + id }] });
    const over = (id, skip) => {
      const all = layersOf(documents).filter((one) => one.id !== skip);
      const at = id === undefined ? all.length - 1 : all.findIndex((one) => one.id === id);
      if (at < 0) throw gone(id);
      return { in: null, ord: between(all[at].place.ord, all[at + 1]?.place.ord ?? null) };
    };
    if (body.do === 'add') {
      if (layer) throw new BufferError('invalid', `已经有 ${body.layer} 了`);
      const { fit, ...data } = structuredClone(body.data);
      if (data.area) data.area.about = [{ layer: 'photo', was: matrixOf(documents.get('layers/photo')), saw: sawOf(documents.get('layers/photo')) }];
      return { [path]: { ...data, by: 'person', place: over(body.after) } };
    }
    if (!layer) throw gone(body.layer);
    if (layer.kind === 'photo' && body.do !== 'hide') throw new BufferError('invalid', '原图动不了');
    if (body.do === 'move') return { [path]: { ...layer, at: body.to } };
    if (body.do === 'order') return { [path]: { ...layer, place: over(body.after, body.layer) } };
    if (body.do === 'hide') return { [path]: putItem(path, layer, 'hidden', body.hidden || undefined) };
    if (body.do === 'remove') return { [path]: null };
    if (body.do === 'set') return { [path]: Object.entries(body.set).reduce((now, [item, value]) => putItem(path, now, item, value ?? undefined), layer) };
    throw new BufferError('invalid', `不认识的动作：${body.do}`);
  }
  async function act(id, body) {
    const key = `${id} ${body.writeId}`;
    if (receipts.has(key)) return receipts.get(key);
    const { documents: list, version } = await buffer().snapshot(id);
    const documents = new Map(list.map(({ path, data }) => [path, data]));
    if (viewOnly(documents)) throw new BufferError('read_only', VIEW_ONLY);
    if (body.src !== documents.get('canvas').src) throw new BufferError('stale', '图在外面换过，这一步没做', { current: version });
    const stack = stackOf(id, body.stack, body.src);
    const write = (changes) => buffer().write(id, Object.entries(changes).map(([path, data]) => (data ? { op: 'set', path, data } : { op: 'delete', path })), { actor: 'person', session: body.session, origin: body.origin, writeId: body.writeId });
    let receipt;
    let undone;
    if (body.do === 'undo' || body.do === 'redo') {
      const step = stack[body.do].pop();
      const { epoch, seq } = await buffer().snapshot(id);
      receipt = step ? await write(body.do === 'undo' ? step.before : step.after) : { epoch, seq, documents: {}, hashes: {}, named: [], version };
      if (step) stack[body.do === 'undo' ? 'redo' : 'undo'].push(step);
      undone = { undone: { done: Boolean(step), say: step?.say ?? null, skipped: [] } };
    } else {
      const after = change(body, documents);
      const before = Object.fromEntries(Object.keys(after).map((path) => [path, documents.get(path) ?? null]));
      receipt = await write(after);
      stack.undo.push({ before, after, say: sayOf(new Map(Object.entries(before)), new Map(Object.entries(after))) });
      stack.redo = [];
    }
    const answer = { ...receipt, steps: stepsOf(stack), ...undone };
    receipts.set(key, answer);
    return answer;
  }
  const viewOnly = (documents) => ['heic', 'cmyk'].includes(documents.get('canvas').kind);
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
      if (files !== 'files' || !['snapshot', 'act', 'steps', 'made', 'save-as', 'matter'].includes(action)) return real(request, more);
      if (action === 'matter') return request.method === 'GET' && made.has(rest) ? new Response(made.get(rest)) : real(request, more);
      if (!(await readMeta(state, id).then(({ path }) => format.extensions.includes(extname(path).toLowerCase()), () => false))) return real(request, more);
      try {
        const snapshot = await buffer().snapshot(id);
        const documents = new Map(snapshot.documents.map(({ path, data }) => [path, data]));
        if (action === 'snapshot') return json(viewOnly(documents) ? { ...snapshot, problem: { code: 'read_only', message: VIEW_ONLY, saveAs: true } } : snapshot);
        const body = request.method === 'POST' ? await readBody(request) : null;
        asked.push({ action, body });
        const bad = faults.findIndex((one) => one.action === action);
        if (bad >= 0) throw faults.splice(bad, 1)[0].error;
        if (action === 'act') return json(await act(id, body));
        if (action === 'steps') return json(stepsOf(stackOf(id, url.searchParams.get('stack'), documents.get('canvas').src)));
        if (action === 'made') return json(await make(id, body, documents));
        return json(await saveAs(id, documents));
      } catch (error) {
        return failure(error);
      }
    };
  };
  return {
    format, wrap, asked, flat: (documents, read) => flat(documents, read),
    /** 下一次问 `action` 时答这个错误。 */
    once: (action, error) => faults.push({ action, error }),
  };
}
