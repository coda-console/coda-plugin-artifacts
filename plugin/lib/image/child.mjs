// 算图的进程（desk.mjs 起它，轻重同一份）：`node child.mjs heavy 2500 [闲多少毫秒就退]`，第二个数是内存上限（MB）。
// 标准输入一行一件活，标准输出一行一句回话，写法见 README.md「算图的进程」。像素只走文件，管道里只有路径和数字。
// 从不碰用户的文件：原料只读，算好的写到 `to`，换不换上去是模块的事。
import { createHash } from 'node:crypto';
import { readFileSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { setImmediate as breathe } from 'node:timers/promises';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { Worker } from 'node:worker_threads';
import { deflateSync } from 'node:zlib';
import { BufferError } from '../errors.mjs';
import { BASE_N, basing, needing } from './base.mjs';
import { BLOCK, CELL, finish, render, soft } from './core.mjs';
import { LIMITS, layersIn, layersOf, shown, sizeAt } from './doc.mjs';
import { open, preview, relay, saving, shotOf } from './file.mjs';
import { frameOf, planeOf } from './frame.mjs';
import { headOf, megabytesOf, MOST } from './head.mjs';
import { colored, colorIn, convert as recolor, SRGB } from './icc.mjs';
import { levelOf } from './level.mjs';
import { packSmall, smallSize } from './pick.mjs';
import { crop, numbersOf, resize } from './pixels.mjs';
import { greyOf, make } from './png.mjs';
import { scene, shotAt } from './scene.mjs';
import { draw } from './type.mjs';
import { photoOn } from './warp.mjs';

const [kind, limit, idle = '30000'] = process.argv.slice(2);
/**
 * 做完一件、收过垃圾，还占着这么多 MB 就退，下一件从干净的开始。
 * 1200 万像素的照片反复切块、看一眼、写回以后占 250～550（后一个是分配器那个开关不灵时），门槛在它上面：平常看细处不用重起。
 */
const FULL = { heavy: 700, light: 600 }[kind];
const TILE = 1024;
// 每件做完就收一次垃圾，不等引擎自己想起来：不收的话，连着做几张 2400 万像素的，轻的会顶到 1 GB。
setFlagsFromString('--expose-gc');
const sweep = runInNewContext('gc');

// ---- 说话 ----
/** 几句一起写，读的那头一次收到。 */
function say(...lines) {
  let left = Buffer.from(lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
  while (left.length > 0) {
    try {
      left = left.subarray(writeSync(1, left));
    } catch (error) {
      if (error.code !== 'EAGAIN') process.exit(0); // 模块没了
    }
  }
}

/** 画到几成，画完算九成：后面还要存。每画完一格都说，模块照它知道这一件没停住（desk.mjs 的时限从最近一次说话算起）。 */
const tell = (id, at) => say({ id, at: Math.round(at * 90_000) / 100_000 });

// ---- 喊停 ----
class Stopped extends Error {}
let now = null; // 手上这件：{ id, stopped, files }
const queue = [];
/** 让一下，看有没有喊停。 */
async function pause() {
  await breathe();
  if (now.stopped) throw new Stopped();
}
/** 两步之间：上一步放掉的先收回来，再看有没有喊停。 */
async function between() {
  sweep();
  await pause();
}
/** 算好的写到 `to`。半路没了的由 drop 收掉。 */
function put(to, bytes) {
  now.files.push(to);
  writeFileSync(to, bytes);
}
function drop(files = now?.files ?? []) {
  for (const path of files) {
    try {
      unlinkSync(path);
    } catch {
      // 还没写出来
    }
  }
}

// ---- 原料 ----
const hashOf = (data) => createHash('sha256').update(data).digest('hex');
/** 读一块原料；给了编号就核对。 */
function fetch(path, key) {
  let bytes;
  try {
    bytes = readFileSync(path);
  } catch (error) {
    throw new BufferError('bad_file', `原料读不了（${error.code}）`);
  }
  if (key && hashOf(bytes) !== key) throw new BufferError('bad_file', '原料和编号对不上');
  return bytes;
}
async function load(bytes) {
  const it = await open(bytes);
  await pause();
  return it;
}
const tooLarge = () => new BufferError('too_large', '这张图太大');
/** 写着 sRGB 的一律按标准的那一份：轻的进程不读原图也算得一样。 */
const spaceOf = (head) => (head.space === 'srgb' ? SRGB : head.profile);

/** 放进来的一张小图画成那么大：先缩，再换到底下那张图的色彩。轻的、重的都用它，页面看到的和文件里的才一样。 */
async function pictureOf(bytes, size, n, to) {
  const { small, from } = await relay({ bytes }, [
    async ({ bytes }) => ({ it: await load(bytes) }),
    ({ it }) => {
      const [w, h] = sizeAt(size, n);
      return { small: w === it.w && h === it.h ? { w, h, data: it.data } : resize(it, w, h), from: spaceOf(it.head) ?? SRGB }; // 一样大的不另抄：一张 2400 万像素的是 96 MB
    },
  ], between);
  return { ...small, at: [0, 0], data: from === to ? small.data : recolor(small.data, from, to) };
}

/** 那几层按像素存的圈，蒙版一张一张解开，一样的只解一回 → 给 scene.mjs 的 `maskOf`。没备的不许悄悄不画，所以抛。 */
async function masksFor(layers, pieces) {
  const made = new Map();
  for (const { area } of layers) {
    if (area?.type !== 'pixels' || made.has(area.px)) continue;
    made.set(area.px, greyOf(fetch(pieces[area.px], area.px)));
    await between();
  }
  return ({ area: { px } }) => {
    if (!made.has(px)) throw new Error('圈的蒙版没备好');
    return made.get(px);
  };
}

/**
 * 阴影、高光要的底图（base.mjs 的那份 Map），没有哪层要就是空的。`photo` 是没裁、没缩的原图：趁它还在手上先做，做完只剩底图自己。
 * 料和页面要的「缩 8 倍」那一档一个字节不差。每做完一层报一声、看一眼有没有喊停：报的只占开头千分之一，是让模块知道没停住。
 */
async function basesFor(id, documents, { photo, pieces, to }) {
  const wanted = needing(documents), layers = layersOf(documents), made = new Map();
  if (wanted.length === 0) return made;
  const below = layers.slice(0, layers.findIndex((one) => one.id === wanted.at(-1).id)).filter((layer) => shown(documents, layer));
  for (const layer of below) {
    if (layer.kind === 'photo') made.set(layer.id, { ...resize(photo, Math.ceil(photo.w / BASE_N), Math.ceil(photo.h / BASE_N)), at: [0, 0] });
    if (layer.kind === 'picture') made.set(layer.id, await pictureOf(fetch(pieces[layer.px], layer.px), layer.size, BASE_N, to));
    if (layer.kind === 'text') made.set(layer.id, draw(layer.text, { n: BASE_N, to, glow: layer.glow }));
    await (layer.kind === 'picture' ? between : pause)();
  }
  const steps = basing(documents, { pieceOf: (layer) => made.get(layer.id) ?? null, maskOf: await masksFor(below, pieces) });
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
    tell(id, value * 0.001);
    await pause();
  }
}

/** 每一层的像素先备好。`photo` 是原图那块，没给就是用不着。`bases`：basesFor 做的。`framed`、`size`、`flat`：照裁过的样子画、写出来的有没有透明，见 scene.mjs。 */
async function sceneOf(documents, { n, only, photo, bases, pieces, to, framed = false, size, flat }) {
  const wanted = (layer) => only === undefined || layer.id === only, made = new Map();
  for (const layer of layersOf(documents)) {
    if (framed && layer.kind === 'photo') made.set(layer.id, { ...photo, at: [0, 0] }); // 藏了也给：JPG 的白纸要照它的形状
    if (!wanted(layer) || !shown(documents, layer)) continue;
    if (layer.kind === 'photo' && !framed) made.set(layer.id, { ...photo, at: [0, 0] });
    if (layer.kind === 'picture') made.set(layer.id, await pictureOf(fetch(pieces[layer.px], layer.px), layer.size, n, to));
    if (layer.kind === 'text') made.set(layer.id, draw(layer.text, { n, to, glow: layer.glow }));
    await (layer.kind === 'picture' ? between : pause)();
  }
  const sizes = new Map(), sizeOf = ({ text }) => { // 字没缩时多大。藏着的也量：有的圈跟着它走
    if (!sizes.has(text)) sizes.set(text, (({ at, w, h }) => ({ at, w, h }))(draw(text)));
    return sizes.get(text);
  };
  const maskOf = await masksFor(layersOf(documents).filter((layer) => wanted(layer) && shown(documents, layer)), pieces);
  const picture = scene(documents, { n, only: wanted, pieceOf: (layer) => made.get(layer.id), maskOf, bases, framed, size, sizeOf, flat });
  if (picture[0].lacks) throw new Error('阴影、高光要的底图没备好'); // 不许悄悄照 0 画了写出去
  return picture;
}

/** 从 `from` 到 `to` 按 `size` 切成一段一段，切口照画布的左上角数起。 */
function spans(from, to, size) {
  const out = [];
  for (let at = from; at < to; at = out.at(-1)[1]) out.push([at, Math.min(to, (Math.floor(at / size) + 1) * size)]);
  return out;
}
/** 一格一格画出 [x, y, 宽, 高] 那一块：圈的蒙版一块一块算，一块里的格子画完再走下一块，免得来回重算。每格看一眼有没有喊停，报一次做到几成。 */
async function paint([doc, get], [x, y, w, h], progress = () => {}) {
  const data = new Uint8ClampedArray(w * h * 4);
  let done = 0;
  for (const [y0, y1] of spans(y, y + h, BLOCK)) for (const [x0, x1] of spans(x, x + w, BLOCK)) {
    for (const [top, low] of spans(y0, y1, CELL)) for (const [left, right] of spans(x0, x1, CELL)) {
      const cw = right - left, ch = low - top, cell = render(doc, get, left, top, cw, ch);
      for (let j = 0; j < ch; j++) data.set(cell.subarray(j * cw * 4, (j + 1) * cw * 4), ((top - y + j) * w + left - x) * 4);
      progress((done += cw * ch) / (w * h));
      await pause();
    }
  }
  return { w, h, data };
}

/**
 * 裁过的图，成品整张做好 → { w, h, data }，色彩还是文件自己的。`max`：长边最多这么长，不给就是成品多大就多大。
 * 底图先从原图备好（裁掉的那部分也算在周围里），取好照片就放掉原图，合完就放掉各层，放大完再垫底、切圆角（见 relay）。成品比平面大的照平面合，合完整张放大。
 */
async function finished({ id, documents, pieces, bytes, to, max = Infinity, flat }) {
  const canvas = documents.get('canvas'), frame = documents.get('frame'), plane = frameOf(documents), { out } = plane, scale = Math.min(1, max / Math.max(out.w, out.h));
  const size = [out.w, out.h].map((v) => Math.max(1, Math.round(v * scale))), n = scale === 1 ? plane.n : Math.max(1, Math.max(plane.w, plane.h) / Math.max(...size));
  const sheet = n === 1 ? [plane.w, plane.h] : size, shot = shotAt(plane, n, sheet), [, , w, h] = shot;
  const { now } = await relay({ bytes }, [
    async ({ bytes }) => {
      const { w, h, data } = await load(bytes);
      return { it: { w, h, data } }; // PNG 原来的位数到写回那一步再解一遍，这儿先放掉
    },
    async ({ it }) => ({ it, bases: await basesFor(id, documents, { photo: it, pieces, to }) }),
    ({ it, bases }) => ({ it: n > 2 ? resize(it, Math.ceil(it.w / n), Math.ceil(it.h / n)) : it, bases }),
    async ({ it, bases }) => {
      const data = new Uint8ClampedArray(w * h * 4);
      for (const [top, low] of spans(0, h, CELL)) {
        photoOn(canvas, frame, it, [w, h], [0, top, w, low - top], data.subarray(top * w * 4, low * w * 4));
        tell(id, (low / h) * 0.3);
        await pause();
      }
      return { photo: { w, h, data }, bases };
    },
    async ({ photo, bases }) => ({ picture: await sceneOf(documents, { n, photo, bases, pieces, to, framed: true, size: sheet, flat }) }),
    async ({ picture }) => ({ end: picture[0].end, now: await paint(picture, [0, 0, ...sheet], (at) => tell(id, 0.3 + at * 0.6)) }),
    ({ end, now }) => {
      if (end.fill !== 'blur') return { end, now, under: end.fill && colorIn(end.fill, to) };
      const it = w === now.w && h === now.h ? now : crop(now, shot);
      return { end, now, under: soft(it.data, w, h) };
    },
    ({ end, now, under }) => ({ end, under, now: now.w === size[0] && now.h === size[1] ? now : resize(now, ...size) }),
    async ({ end, now, under }) => {
      for (const [top, low] of spans(0, now.h, CELL)) {
        finish(now.data.subarray(top * now.w * 4, low * now.w * 4), { x: 0, y: top, w: now.w, h: low - top }, { w: now.w, h: now.h, end }, under);
        tell(id, 0.9 + (low / now.h) * 0.1);
        await pause();
      }
      return { now };
    },
  ], between);
  return now;
}

/** 给点选看的缩图（pick.mjs），写到 `to`。`it` 是没裁的原图。 */
function shrinkTo(it, to) {
  const [w, h] = smallSize(it.w, it.h);
  put(to, packSmall([it.w, it.h], w === it.w && h === it.h ? { w, h, data: it.data } : resize(it, w, h)));
}

/** 存成一张新的 PNG，颜色在哪儿看都对：有色彩配置就带上，没有的换成 sRGB。 */
function pngOf({ w, h, data }, { icc, profile, shot }) {
  if (icc) return make({ w, h, data }, { icc: colored(icc), shot });
  return make({ w, h, data: profile ? recolor(data, profile, SRGB) : data }, { shot });
}

// ---- 几样活 ----
/** `free`：由系统转过的，内容和编号本来就对不上。 */
function original(documents, { pieces, free }) {
  const { src, w, h } = documents.get('canvas'), bytes = fetch(pieces[src], free ? null : src), head = headOf(bytes);
  if (head.w !== w || head.h !== h) throw new BufferError('bad_file', '原图的大小和记的不一样');
  return { bytes, head, to: spaceOf(head) ?? SRGB };
}

const work = {
  /** 写回：照文档从原图算起，存成原来那种格式。 */
  async out({ id, docs, pieces, to: path }) {
    const documents = new Map(Object.entries(docs)), hand = original(documents, { pieces });
    if (megabytesOf(hand.head, layersIn(documents)) > MOST.megabytes) throw tooLarge();
    const { way, out } = frameOf(documents);
    let pixels, step = 0;
    if (way !== 'same') {
      const { bytes, head, to } = hand, { w, h } = head;
      Object.assign(hand, { it: { head, bytes, w, h, ...(head.turn > 4 ? { sw: h, sh: w } : { sw: w, sh: h }) }, cut: { way, frame: documents.get('frame'), size: { w: out.w, h: out.h } }, now: await finished({ id, documents, pieces, bytes, to }) });
      pixels = hashOf(hand.now.data);
    } else await relay(hand, [
      async ({ bytes, to }) => ({ to, it: await load(bytes) }),
      async ({ to, it }) => ({ to, it, bases: await basesFor(id, documents, { photo: it, pieces, to }) }),
      async ({ to, it, bases }) => ({ it, picture: await sceneOf(documents, { n: 1, photo: it, bases, pieces, to }) }),
      async ({ it, picture }) => {
        const now = await paint(picture, [0, 0, it.w, it.h], (at) => tell(id, at));
        pixels = hashOf(now.data);
        return { it, now };
      },
    ], between);
    const made = await saving(hand, way === 'same' ? between : async () => {
      await between();
      tell(id, 1 + ++step * 0.02); // 每一步都要解一遍、压一遍整张的，接着报
    });
    put(path, made);
    return { hash: hashOf(made), pixels, bytes: made.length };
  },

  /** 看一眼：整张、一块、一层，或者只要数字。裁过的图，整张是成品的样子，别的照原图。`from`：用户那份文件在哪，给了就把它的拍摄信息带上，空着的地方透明（另存成 PNG 用）。 */
  async look({ id, docs, pieces, free, only, area, max, times = 1, numbers, from, as, to: path }) {
    const documents = new Map(Object.entries(docs)), { bytes, head, to } = original(documents, { pieces, free }), flat = from ? false : undefined;
    const give = async (small) => {
      await pause();
      if (as === 'webp') put(path, await preview(small, { icc: head.icc, profile: to }));
      else {
        const shot = from ? shotOf(free ? fetch(from, documents.get('canvas').src) : bytes, small) : null;
        put(path, pngOf(small, { icc: head.icc, profile: to, shot }));
      }
      return { w: small.w, h: small.h };
    };
    if (!area && only === undefined && !numbers && frameOf(documents).way !== 'same') return give(await finished({ id, documents, pieces, bytes, to, max, flat }));
    const { w, h } = head, [x, y, aw, ah] = area ?? [0, 0, w, h];
    const scale = max && !numbers ? Math.min(1, max / Math.max(aw, ah)) : 1, n = [8, 4, 2, 1].find((v) => v <= 1 / scale);
    let photo, bases;
    if (only === undefined || only === 'photo') {
      photo = await load(bytes);
      if (only === undefined) bases = await basesFor(id, documents, { photo, pieces, to }); // 单看一层的不要：也不为它多解一遍原图
      if (n > 1) photo = resize(photo, Math.ceil(w / n), Math.ceil(h / n));
    }
    const picture = await sceneOf(documents, { n, only, photo, bases, pieces, to, flat });
    const left = Math.max(0, Math.floor(x / n)), top = Math.max(0, Math.floor(y / n));
    const right = Math.min(Math.ceil(w / n), Math.ceil((x + aw) / n)), low = Math.min(Math.ceil(h / n), Math.ceil((y + ah) / n));
    if (right <= left || low <= top) throw new Error('这一块在图外面');
    const seen = await paint(picture, [left, top, right - left, low - top], (at) => tell(id, at));
    if (numbers) return { numbers: numbersOf(seen) };
    return give(scale < 1 ? resize(seen, Math.max(1, Math.round(aw * scale)), Math.max(1, Math.round(ah * scale))) : times > 1 ? resize(seen, seen.w * times, seen.h * times) : seen);
  },

  /** 原图缩到 n 分之一，切成 1024 见方的几块。里面是文件自己的数，不带色彩配置。给了 `box`、`pose` 的，切的是裁过的平面里四边以内那一块，格子从它的左上角数起。 */
  async tiles({ id, src, key, n, tiles, box, pose, shrink }) {
    const it = await load(fetch(src, key)), plane = box || pose ? planeOf(it, { box, pose }) : it, [W, H] = [plane.w, plane.h].map((side) => Math.ceil(side / n));
    const small = n > 1 ? resize(it, Math.ceil(it.w / n), Math.ceil(it.h / n)) : it, made = [];
    for (const { tile: [column, row], to } of tiles) {
      const x = column * TILE, y = row * TILE, w = Math.min(TILE, W - x), h = Math.min(TILE, H - y);
      if (w <= 0 || h <= 0) throw new Error('这一块在图外面');
      await pause();
      put(to, make(plane === it ? crop(small, [x, y, w, h]) : photoOn(it, { box, pose }, small, [W, H], [x, y, w, h]), { level: 1 }));
      made.push({ w, h });
      tell(id, made.length / tiles.length); // 时限从最近一次说话算起，所以是按一块算的
    }
    try {
      if (shrink) shrinkTo(it, shrink); // 原图正好在手上
    } catch {
      drop([shrink]); // 搭车的：写不成（盘快满了）只收掉它自己，切好的照交；点的时候 small 再做，那时做不成会说
    }
    return { tiles: made };
  },

  /** 只做给点选看的缩图：打开时那一趟没顺手做上的。 */
  async small({ src, key, to }) {
    const it = await load(fetch(src, key));
    shrinkTo(it, to);
    return {};
  },

  /** 自动摆平。整张照片交给 levelOf，缩到多大、照 `box` `pose` 怎么摆正都在它里头：在哪儿量都是一个数。 */
  async level({ src, key, box, pose }) {
    const it = await load(fetch(src, key));
    return { level: levelOf(it, it, { box, pose }) };
  },

  /** 转成 PNG，超过 `max` 个点、`side` 那么长的缩小。 */
  async convert({ src, max = MOST.open, side = Infinity, to }) {
    const it = await load(fetch(src)), scale = Math.min(1, Math.sqrt(max / (it.w * it.h)), side / Math.max(it.w, it.h));
    const small = scale < 1 ? resize(it, Math.max(1, Math.floor(it.w * scale)), Math.max(1, Math.floor(it.h * scale))) : it;
    await pause();
    put(to, pngOf(small, it.head));
    return { w: small.w, h: small.h, from: [it.w, it.h] };
  },

  /** 一层字。`like`：是 sRGB 以外的那张图，{ src, key }。回话里的 `size` 是没缩的时候多大：裁过以后画在哪照它算，不拿缩过的乘回去。 */
  async text({ n, text, glow, like, to: path }) {
    const { data, ...rest } = draw(text, { n, to: likeOf(like), glow }), { at, w, h } = n === 1 ? rest : draw(text);
    await pause();
    put(path, deflateSync(data, { level: 1 }));
    return { ...rest, size: { at, w, h } };
  },

  /** 一张小图缩到 n 分之一的 `size`。 */
  async scale({ src, key, n, size, like, to: path }) {
    const bytes = fetch(src, key), { w, h } = headOf(bytes);
    if (w * h > LIMITS.pixels) throw tooLarge();
    const { data, ...rest } = await pictureOf(bytes, size, n, likeOf(like));
    put(path, deflateSync(data, { level: 1 }));
    return rest;
  },
};

let last = null; // 上回那张图的色彩：连着改一层字时不用每次都读原图
function likeOf(like) {
  if (!like) return SRGB;
  if (last?.key !== like.key) last = { key: like.key, to: spaceOf(headOf(fetch(like.src, like.key))) ?? SRGB };
  return last.to;
}

// ---- 一件接一件 ----
let timer;
function rest() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    say({ bye: 'idle' });
    process.exit(0);
  }, Number(idle));
}

async function next() {
  if (now) return;
  const job = queue.shift();
  if (!job) return rest();
  clearTimeout(timer);
  now = { id: job.id, stopped: false, files: [] };
  let answer;
  try {
    if (!Object.hasOwn(work, job.do)) throw new Error(`不会做：${job.do}`);
    await pause();
    answer = { id: job.id, ok: true, ...await work[job.do](job) };
  } catch (error) {
    drop();
    const code = error instanceof Stopped ? 'stopped' : ['bad_file', 'too_large'].includes(error.code) ? error.code : 'failed';
    answer = { id: job.id, ok: false, code, why: error instanceof Stopped ? '取消了' : String(error.message) };
  }
  now = null;
  sweep();
  if (process.memoryUsage.rss() / 1e6 > FULL) {
    say(answer, { bye: 'full' }); // 连在一起写：模块不会夹在中间再派一件
    process.exit(0);
  }
  say(answer);
  next();
}

function hear(line) {
  let it;
  try {
    it = JSON.parse(line);
  } catch {
    return; // 半行：模块正在关
  }
  if (it.cancel !== undefined) {
    if (now?.id === it.cancel) now.stopped = true;
    const at = queue.findIndex(({ id }) => id === it.cancel);
    if (at >= 0) say({ id: queue.splice(at, 1)[0].id, ok: false, code: 'stopped', why: '取消了' });
    return;
  }
  queue.push(it);
  next();
}

// 自己盯内存：另起一条线程，主线程正忙着解码也停得下。前面先换行，免得接在写了一半的那句后面。
const dog = new Worker(`
  const { parentPort } = require('node:worker_threads'), { writeSync } = require('node:fs');
  setInterval(() => {
    const now = Math.round(process.memoryUsage.rss() / 1e6);
    if (now <= ${Number(limit)}) return;
    try { writeSync(1, '\\n' + JSON.stringify({ over: now }) + '\\n'); } catch {}
    process.kill(process.pid, 'SIGKILL');
  }, 100);
  parentPort.postMessage('up');`, { eval: true });
await new Promise((resolve) => dog.once('message', resolve));

process.on('SIGTERM', () => {
  drop();
  process.exit(143);
});
say({ up: process.pid });
createInterface({ input: process.stdin }).on('line', hear).on('close', () => { // 模块没了，跟着走
  drop();
  say({ bye: 'eof' });
  process.exit(0);
});
next();
