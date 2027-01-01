// 图片对外的几样算图的活：看一眼、要数字、量框、页面要的块（made）、另存、放图收进来。排队和进程在 desk.mjs，这里只核对入参、找原料。
// `hand`：hands.mjs 的 handFor。文档都是 Map(路径 → 文档)。
import { chmod, readFile, utimes } from 'node:fs/promises';
import { BufferError } from '../errors.mjs';
import { sha256 } from '../files.mjs';
import { copyOriginal, hashOf, madeKey } from '../matter.mjs';
import { applied, mergePatch } from '../merge-patch.mjs';
import { cellOf } from './area.mjs';
import { LIMITS, aim, apply, boxOf, color as problemOfColor, known, outOf, problemOf, sameRing, sizeGiven } from './doc.mjs';
import { followed, offsetOnPlane, planeOf, ringOnPlane, tilted } from './frame.mjs';
import { headOf } from './head.mjs';
import { colorIn, P3, SRGB, tablesOf } from './icc.mjs';
import { maskOf, sizeOfMask } from './mask.mjs';

/** 看一眼交回的图，最长边。 */
const LOOK_SIDE = 2000;
/** 只看一小块时，整数倍放大到长边这么长左右。 */
const SPOT_SIDE = 800;
const TILE = 1024;
const MOST_TILES = 64;
const COARSEST = 512; // 裁成多大的画布，缩到这么小也放得进一屏
const MOST_POINTS = 32; // 点一样东西时要的、不要的各最多几处
const SCREENS = { srgb: SRGB, 'display-p3': P3 };
const SLOT = /^[\w-]{1,64}$/;
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const invalid = (message) => new BufferError('invalid', message);
const whole = (value, low) => Number.isInteger(value) && value >= low;

/** 随便一层里换上 `more`，借 doc.mjs 查：尺寸、字的规矩只写在那里。 */
const check = (kind, more) => {
  const wrong = problemOf('layers/x', { kind, name: 'x', place: { in: null, ord: '1' }, by: 'person', at: [0, 0], ...more });
  if (wrong) throw invalid(wrong);
};

/** [x, y, 宽, 高] 落在画布里的那一块；写法不对、全在外面的抛 invalid。 */
export function areaIn(area, { w, h }) {
  if (!Array.isArray(area) || area.length !== 4 || !area.every(Number.isInteger) || area[2] < 1 || area[3] < 1) throw invalid('area 应为 [x, y, 宽, 高]，画布像素，整数，宽高至少 1');
  const [x, y] = [Math.max(0, area[0]), Math.max(0, area[1])];
  const cut = [x, y, Math.min(w, area[0] + area[2]) - x, Math.min(h, area[1] + area[3]) - y];
  if (cut[2] < 1 || cut[3] < 1) throw invalid(`area 全在图外面：画布是 ${w}×${h}`);
  return cut;
}

/**
 * 一张要放进来的图：不能直接用的（太大、四色、HEIC、16 位）先转一份。`convert(路径, { max, side })` → { path, w, h, from }。
 * 回答 { path（该留成原料的那一份）, of: [宽, 高], hash?（没转的：量的那份字节的编号）, from?（缩小过的，原来多大） }。
 */
export async function fitPicture(path, convert) {
  const bytes = await readFile(path), { kind, w, h, bits } = headOf(bytes);
  const small = w * h <= LIMITS.pixels && Math.max(w, h) <= LIMITS.side;
  if (small && bits !== 16 && kind !== 'cmyk' && kind !== 'heic') return { path, of: [w, h], hash: sha256(bytes) };
  const made = await convert(path, { max: LIMITS.pixels, side: LIMITS.side });
  return { path: made.path, of: [made.w, made.h], ...(small ? {} : { from: made.from }) };
}

/** 写进来的一圈说的是圈着谁：改动单没写的接着原来那一圈 `old` 的；写了 null 是删掉，和整份没写的一样，照默认圈在原图上。 */
const aboutIn = (area, old, patch) => (patch && area.about === undefined ? old?.about : area.about);
/** 每一种圈自己的几项，换一种就不要了。 */
const OWN = { polygon: ['points'], pixels: ['px', 'box', 'of'] };
/**
 * 助手写的一圈，照原来那一圈 `old` 收拾好，再并进去。`patch`：是改动单（要和原来的合并），不是整份。
 * - 整份写的，没写就是没有，照默认：没写 `about` 是圈在原图上（原来就圈在原图上、形状也没换的，记着的那一刻照旧）。改动单没写的，才照原来的。
 * - 换了形状的，都照现在这一刻重记：`about` 只留圈着哪几层；「接着原来那一刻改」只有人的动作有（doc.mjs 的 aboutOf）。形状没换的 `about` 原样留着。
 * - 改动单换了一种（`type`）：只去掉原来那一种自己的几项，羽化、反过来照合并的规矩留着。
 * - 收拾完还没有羽化的当 0：整份写的不从原来那份补，新圈的也一样。落账的一定写着。
 * - 蒙版多大在这里填：没换的照原来的，换了的核过再量；`of` 写了什么都不认。
 * `old` 可能是同一批里前面刚写的：还没查过、没填过，`about`、`of` 可能缺、可能写坏。坏的留给缓冲层说。
 */
async function ringIn({ of, ...area }, old, patch, held) {
  const given = { ...area }, next = patch ? mergePatch(old, structuredClone(given)) : given;
  if (isObject(old)) {
    const moved = !sameRing(next, old);
    // 整份没写的照默认。默认就是账上记着的那样、形状也没换时不重记：换过底图停用着的，不该整份写一遍又活过来。
    if (!patch && !moved && given.about === undefined && old.about?.length === 1 && old.about[0]?.layer === 'photo') given.about = old.about;
    const about = aboutIn(given, old, patch);
    if (moved && about !== undefined) given.about = Array.isArray(about) ? about.map((one) => (isObject(one) ? { layer: one.layer } : one)) : about;
    if (patch && next.type !== old.type) for (const key of OWN[old.type] ?? []) given[key] ??= null;
  }
  if (next.feather === undefined) given.feather = 0;
  const size = await sizeOfMask(given, old, held);
  return size ? { ...given, of: size } : given;
}

/** 「点这儿」→ 模型那一步要的 { on, not, box }（照片坐标，写法定死，同样的意思编出同一个号）。`canvas`：照片多大。 */
function pointsOf({ on, not, box }, { w, h }) {
  const spots = (value, name) => {
    if (value === undefined) return [];
    const spot = (one) => Array.isArray(one) && one.length === 2 && one.every(Number.isFinite);
    if (!Array.isArray(value) || value.length > MOST_POINTS || !value.every(spot)) throw invalid(`pick 的 ${name} 应为 [[x, y], …]，最多 ${MOST_POINTS} 处`);
    const out = value.find(([x, y]) => x < 0 || y < 0 || x > w || y > h);
    if (out) throw invalid(`pick 的点 [${out}] 在照片外面：照片是 ${w}×${h}`);
    return value.map(([x, y]) => [x + 0, y + 0]);
  };
  if (box !== undefined && !(Array.isArray(box) && box.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0 && box[0] < w && box[1] < h && box[0] + box[2] > 0 && box[1] + box[3] > 0)) {
    throw invalid(`pick 的 box 应为 [x, y, 宽, 高]，落在照片上（照片是 ${w}×${h}）`);
  }
  const points = { on: spots(on, 'on'), not: spots(not, 'not') };
  if (points.on.length === 0 && box === undefined) throw invalid('pick 至少给一处要的（on）或一个框（box）');
  if (box === undefined) return points;
  const [x, y] = [Math.max(0, box[0]), Math.max(0, box[1])];
  return { ...points, box: [x, y, Math.min(w, box[0] + box[2]) - x, Math.min(h, box[1] + box[3]) - y] };
}

export function serveOn(desk) {
  const heads = new Map(); // 旧的原图 → 它的画布；看旧版本时要
  /** `src` 那张图的画布：现在这张，或这份文件留着的一张旧图。 */
  async function canvasOf(src, documents, hand) {
    const now = documents.get('canvas');
    if (src === now.src) return now;
    const path = typeof src === 'string' ? await hand.held(src) : null;
    if (path === null) throw invalid('没有这张图');
    if (!heads.has(src)) {
      const { w, h, kind, space } = headOf(await readFile(path));
      heads.set(src, { src, w, h, kind, space });
      if (heads.size > 100) heads.delete(heads.keys().next().value);
    }
    return heads.get(src);
  }
  /** `src` 那张图自己的色彩配置，认不得的是 null。 */
  async function profileOf(src, documents, hand) {
    const canvas = await canvasOf(src, documents, hand), run = async (source) => headOf(await readFile(await source(src))).profile;
    return canvas === documents.get('canvas') ? hand.from(src, run) : run(hand.source);
  }
  /** 用得到原图才去碰它：文件这会儿不在，不耽误写字。 */
  const near = (needs, { src }, hand, run) => (needs ? hand.from(src, run) : run(hand.source));

  /** 一层字多大、哪些字换成了系统的。放在内存和 made/ 里，一样的不重算。 */
  const sizeOf = (layer, canvas, hand) => near(canvas.space !== 'srgb', canvas, hand, (source) => desk.text({ canvas, source, store: hand.store, n: 1, text: layer.text, signal: hand.signal }));

  /**
   * 页面把 `src` 那张图的数换成屏幕认得的（`to`）要查的表，见 icc.mjs 的 tablesOf。认不得的色彩配置是 null：页面照 sRGB 画。
   * 四色、HEIC 切块前先转成 PNG：认得的配置原样留着，认不得的转出来就是 sRGB 的数，所以看原来那份的头就够了。
   */
  async function screenOf({ src, to }, documents, hand) {
    if (!Object.hasOwn(SCREENS, to)) throw invalid(`to 应为 ${Object.keys(SCREENS).join(' 或 ')}`);
    const profile = await profileOf(src, documents, hand);
    if (!profile) return { tables: null };
    const { light, m, back } = tablesOf(profile, SCREENS[to]);
    return { tables: { light: light.map((one) => [...one]), m, back: [...back[0]] } }; // 屏幕的三条曲线是同一条
  }

  /** 垫底的颜色换到 `src` 那张图的色彩空间：和字的颜色（child.mjs 的 likeOf）换得一样，同一个色号才看着是同一个颜色。 */
  async function colorOf({ src, color }, documents, hand) {
    const wrong = problemOfColor(color);
    if (wrong) throw invalid(`color ${wrong}`);
    const { space } = await canvasOf(src, documents, hand);
    return { color: colorIn(color, space === 'srgb' ? SRGB : await profileOf(src, documents, hand) ?? SRGB) };
  }

  /** 自动摆平：`src` 那张图照 `box`、`pose` 裁着，歪几度，见 level.mjs。换过底图以后来问旧的那张，答的也是旧的那张：拿着 `src` 比就知道还作不作数。 */
  async function levelFor({ src, box, pose }, documents, hand) {
    const canvas = await canvasOf(src, documents, hand), cut = { ...(box === undefined ? {} : { box }), ...(pose === undefined ? {} : { pose }) };
    const wrong = Object.keys(cut).length > 0 && problemOf('frame', cut);
    if (wrong) throw invalid(wrong);
    return near(canvas === documents.get('canvas'), canvas, hand, (source) => desk.level({ canvas, source, store: hand.store, ...cut, signal: hand.signal }));
  }

  /**
   * 交给助手带走的一份原料：放在算出来的那一格，能写时复制就写时复制，回它的路径。给出去的那份被原地改过（和编号对不上）就重抄，原料不受影响。
   * 原图可能还没留底，照 hand.from 的规矩拿。
   */
  async function copyOf(key, canvas, hand) {
    const name = madeKey({ how: ['hand-out'], from: [key], by: '' }), path = hand.store.path(name);
    if (await hashOf(path).catch(() => null) !== key) {
      await near(key === canvas.src, canvas, hand, (source) => hand.store.take([name], async ([to]) => {
        await copyOriginal(await source(key), to);
        await chmod(to, 0o600); // 复制会连只读一起带过来
        if (await hashOf(to) !== key) throw new BufferError('bad_file', '原料和编号对不上');
      }));
    }
    const now = new Date(); // 复制带着原来的日子：从现在算
    await utimes(path, now, now);
    return path;
  }

  /** 台面认出的一张 → { area: { type: 'pixels', px, of, box }, picked: { box, percent } }。蒙版是原料，和页面交上来的过同一道核对。 */
  async function ringOf({ key, of, box, share }, { store, put }) {
    const path = store.path(key);
    await maskOf(path);
    return { area: { type: 'pixels', px: await put(path), of, box }, picked: { box, percent: Math.max(0.1, Math.round(share * 1000) / 10) } };
  }
  /**
   * 点 `points` 那几处，认出的那一样收成一圈像素圈（ringOf 的样子），没认出回 null。
   * 页面和助手都走这里：同一张照片、同几点拿到同一个编号。
   */
  async function ringAt(canvas, source, { store, put, signal, slot }, points) {
    const { key, found } = await desk.pick({ canvas, source, store, points, signal, slot });
    return found && ringOf({ key, ...found }, { store, put });
  }

  /** 页面点一下（`on`、`not`、`box`）→ { area, picked }，没认出是 { area: null }；什么都没给只是先看图（按下「圈一块」时叫），回 {}。`every: true` 几种大小都要 → { areas: [{ area, picked }, …] }。 */
  async function pickFor({ src, on, not, box, every }, documents, hand) {
    if (every !== undefined && every !== true) throw invalid('every 只能是 true，不要就别写');
    const now = documents.get('canvas'), canvas = await canvasOf(src ?? now.src, documents, hand);
    const points = [on, not, box, every].every((one) => one === undefined) ? null : pointsOf({ on, not, box }, canvas);
    return near(canvas === now, canvas, hand, async (source) => {
      // 点得快的只做最新那一下；先看图另占一格，免得把点的那一下顶掉。
      if (!points) return desk.pick({ canvas, source, store: hand.store, signal: hand.signal, slot: `${hand.id} see` });
      const slot = `${hand.id} pick`;
      if (!every) return await ringAt(canvas, source, { store: hand.store, put: hand.put, signal: hand.signal, slot }, points) ?? { area: null };
      const { found } = await desk.pick({ canvas, source, store: hand.store, points, every, signal: hand.signal, slot }), areas = [];
      for (const one of found) areas.push(await ringOf(one, hand));
      return { areas };
    });
  }

  /** 助手交的抠图、蒙版 `src` 铺在原图的 `over` 上 → 一圈像素圈（ringOf 的样子）。 */
  async function cutAt({ w: W, h: H }, src, over, { locate, convert, put, store, signal }) {
    const cell = cellOf(W, H), fits = (i) => {
      const from = over[i], to = from + over[i + 2];
      return Math.abs(from) <= LIMITS.canvas && Math.abs(to) <= LIMITS.canvas && over[i + 2] > 0 && Math.ceil(to / cell) - Math.floor(from / cell) <= LIMITS.cells;
    };
    if (!(Array.isArray(over) && over.length === 4 && over.every(Number.isFinite) && fits(0) && fits(1))) throw invalid(`box 应为 [x, y, 宽, 高]，原图上的点，宽高大于 0，一边最多 ${LIMITS.cells * cell}`);
    const fit = await fitPicture(await locate(src), convert), [w, h] = fit.from ?? fit.of, [, , bw, bh] = over;
    // 按宽放或按高放，另一边差不过图上的一个点。
    if (Math.min(Math.abs(h - (w * bh) / bw), Math.abs(w - (h * bw) / bh)) > 1) throw invalid(`图是 ${w}×${h}，盖着的那块是 ${bw}×${bh}，比例对不上。按摆正以后的原图算`);
    const bytes = await readFile(fit.path), { key, found } = await desk.ring({ path: fit.path, head: headOf(bytes), hash: fit.hash ?? sha256(bytes), box: over, size: [W, H], store, signal });
    if (!found) throw invalid('这张图里没有圈得上的地方（全是透明的，或者全黑），整批没有写入');
    return ringOf({ key, ...found }, { store, put });
  }

  /** 助手写在 `id` 那一层的 `area: { pick | src, … }`：换成那一圈像素圈，别的几项照留。`old` 是它原来那一圈，`patch`：是改动单；圈着谁见 aboutIn。 */
  async function foundIn(area, id, old, patch, documents, hands) {
    const way = area.pick !== undefined ? 'pick' : 'src', { [way]: said, ...rest } = area;
    const other = ['type', 'points', 'px', 'of', 'item', ...(way === 'pick' ? ['box', 'src'] : [])].find((key) => rest[key] !== undefined);
    if (other) throw invalid(`area 里 ${way} 和 ${other} 只给一个`);
    const canvas = documents.get('canvas');
    let found;
    if (way === 'src') {
      found = await cutAt(canvas, said, rest.box ?? [0, 0, canvas.w, canvas.h], hands).catch((error) => {
        throw error instanceof BufferError ? new BufferError(error.code, `${said}：${error.message}`) : error;
      });
    } else {
      const about = aboutIn(rest, old, patch);
      if (Array.isArray(about) && about.some((one) => one?.layer === id && id !== 'photo')) throw invalid('pick 只认照片上的东西，圈着自己的不能用：改用 polygon，或者写 "about": [{ "layer": "photo" }]');
      const given = Array.isArray(said) ? { on: [said] } : said;
      if (!isObject(given) || Object.keys(given).some((key) => !['on', 'not', 'box'].includes(key))) throw invalid('pick 应为 [x, y]，或 { "on": [[x, y]], "not": [[x, y]], "box": [x, y, 宽, 高] }');
      const points = pointsOf(given, canvas), { original, put, store, signal } = hands;
      found = await original(canvas.src, (path) => ringAt(canvas, async () => path, { store, put, signal }, points));
      if (!found) throw invalid('那一处没认出什么，整批没有写入。换一处点、多给几处，或者用 polygon 圈');
    }
    return { area: { ...rest, ...found.area }, picked: { ...found.picked, say: '看一眼对不对' } };
  }

  return {
    /** 这几层在画布上的框，和字里换成系统字的那几个：{ boxes: Map(编号 → 框), missing: { 编号: [字] } }。量不出的不给，不算错。 */
    async measure(documents, ids, hand) {
      const canvas = documents.get('canvas'), boxes = new Map(), missing = {};
      await Promise.all(ids.map(async (id) => {
        const layer = documents.get(`layers/${id}`);
        try {
          const size = layer?.kind === 'text' ? await sizeOf(layer, canvas, hand) : null;
          const box = layer && boxOf(documents, id, () => size);
          if (box) boxes.set(id, box);
          if (size?.missing.length > 0) missing[id] = size.missing;
        } catch (error) {
          if (!(error instanceof BufferError)) throw error;
        }
      }));
      return { boxes, missing };
    },

    /**
     * `paths` 那几份里，助手能带走的原料 → Map(路径 → { file?, ring? })。`file` 是这一层自己的图：photo、canvas 是原图，小图是它那张。
     * `ring` 是它的像素圈 { src, box }，`box` 是现在盖着原图的哪一块（圈跟着字、小图走的换过来了）；停用了的不给。拿不到的那一项写 { error }。
     */
    async carried(documents, paths, hand) {
      const canvas = documents.get('canvas'), out = new Map();
      // 抄不出来（磁盘满、原料丢了）只在那一项里说：这一版已经记成读过的依据了，内容照给。
      const got = (run) => run().catch((error) => ({ error: error instanceof BufferError ? error.message : `没抄出来（${error.code ?? error.message}）` }));
      await Promise.all(paths.map(async (path) => {
        const data = documents.get(path);
        if (!data || !known(path, data)) return;
        const own = path === 'canvas' ? data.src : data.px, { area } = data, said = {};
        if (own) said.file = await got(() => copyOf(own, canvas, hand));
        const aimed = area?.type === 'pixels' && aim(documents, data);
        if (aimed?.ok) {
          const [x, y, w, h] = area.box, [left, top] = apply(aimed.map, [x, y]), [right, bottom] = apply(aimed.map, [x + w, y + h]);
          const box = [left, top, right - left, bottom - top].map((v) => Math.round(v * 1e6) / 1e6);
          said.ring = await got(async () => ({ src: await copyOf(area.px, canvas, hand), box }));
        }
        out.set(path, said);
      }));
      return out;
    },

    /** 现在这一份歪几度：{ tilt, along, box }，`box` 是摆平又收好的整个框，照着写进 `frame` 就行。没裁过的照整张量。量不准的、摆平了框里放不下照片的是 null。 */
    async level(documents, hand) {
      const canvas = documents.get('canvas'), frame = documents.get('frame'), { level } = await levelFor({ src: canvas.src, box: frame?.box, pose: frame?.pose }, documents, hand);
      const box = level && tilted(canvas, frame, level.tilt);
      return box && { ...level, box };
    },

    /** 合成以后那一块的数字。 */
    async numbers(documents, area, hand) {
      const canvas = documents.get('canvas'), cut = areaIn(area, canvas);
      const { numbers } = await hand.from(canvas.src, (source) => desk.look({ documents, source, store: hand.store, area: cut, numbers: true, signal: hand.signal }));
      return { area: cut, ...numbers };
    },

    /** 看一眼，存成 PNG → { path, mime }。`only`：只看一层；`area`：放大一块。应答体就是图，写不了话：放大了几倍，拿图宽除以那块的宽。 */
    async look(documents, { only, area }, hand) {
      // 从工具的流里来的是 "x,y,宽,高" 这样一串。
      const box = typeof area === 'string' ? area.split(',').map(Number) : area;
      const canvas = documents.get('canvas'), cut = box === undefined ? undefined : areaIn(box, canvas), times = cut && Math.max(1, Math.round(SPOT_SIDE / Math.max(cut[2], cut[3])));
      if (only !== undefined) {
        const layer = documents.get(`layers/${only}`);
        if (!layer) throw new BufferError('not_found', `没有这一层：${only}`);
        if (layer.kind === 'adjust') throw invalid(`「${layer.name}」是调色，自己没有样子。看整张，或给 area 放大一块`);
        if (layer.hidden) throw invalid(`「${layer.name}」藏着，画不出来`);
      }
      const { key } = await hand.from(canvas.src, (source) => desk.look({ documents, source, store: hand.store, only, area: cut, max: LOOK_SIDE, times, signal: hand.signal }));
      return { path: hand.store.path(key), mime: 'image/png' };
    },

    /** 另存用的一份 PNG，原来多大就多大，拍摄信息带着 → { path, w, h }。带不过去的，打开时就在 `viewOnly` 里说了（head.mjs）。 */
    async copy(documents, hand) {
      const { key, w, h } = await hand.from(documents.get('canvas').src, (source) => desk.look({ documents, source, store: hand.store, shot: true, signal: hand.signal }));
      return { path: hand.store.path(key), w, h };
    },

    /** 页面要的一块（POST /files/<编号>/made）：写字、缩小图、原图切块；还有换颜色的表、换好的一个颜色、自动摆平。 */
    async made(body, documents, hand) {
      if (body.do === 'screen') return screenOf(body, documents, hand);
      if (body.do === 'color') return colorOf(body, documents, hand);
      if (body.do === 'level') return levelFor(body, documents, hand);
      if (body.do === 'pick') return pickFor(body, documents, hand);
      const { n } = body, now = documents.get('canvas');
      if (!whole(n, 1) || n > COARSEST || (n & (n - 1)) !== 0) throw invalid(`n 应为 1、2、4、8，往上翻倍到 ${COARSEST}`);
      if (body.slot !== undefined && !(typeof body.slot === 'string' && SLOT.test(body.slot))) throw invalid('slot 应为 1～64 个字母、数字或横线');
      const rest = { store: hand.store, n, signal: hand.signal, ...(body.slot === undefined ? {} : { slot: `${hand.id} ${body.slot}` }) }; // 各文件各排各的
      // 字和小图照哪张图的色彩算：页面正看着的那张，可能是旧版本里的；不给就是现在这张。
      const base = body.src === undefined || body.do === 'tiles' ? now : await canvasOf(body.src, documents, hand), foreign = base === now && now.space !== 'srgb';
      if (body.do === 'text') {
        const glow = body.glow ?? null;
        check('text', { text: body.text, ...(glow === null ? {} : { glow }) });
        return near(foreign, now, hand, (source) => desk.text({ canvas: base, source, text: body.text, glow, ...rest }));
      }
      if (body.do === 'scale') {
        const { px, size } = body;
        if (px !== now.src && (typeof px !== 'string' || await hand.held(px) === null)) throw invalid('没有这张图');
        check('picture', { px, of: [1, 1], size });
        if (!sizeGiven(size, n)) throw invalid(`这一档太大，不单给：n 用 ${n * 2}`);
        return near(px === now.src || foreign, now, hand, (source) => desk.scale({ canvas: base, source, px, size, ...rest }));
      }
      if (body.do === 'tiles') {
        const canvas = await canvasOf(body.src, documents, hand), { tiles } = body, cut = Object.fromEntries(['box', 'pose'].flatMap((key) => (body[key] === undefined ? [] : [[key, body[key]]])));
        const wrong = Object.keys(cut).length > 0 && problemOf('frame', cut);
        if (wrong) throw invalid(wrong);
        const plane = planeOf(canvas, cut), [columns, rows] = [plane.w, plane.h].map((side) => Math.ceil(Math.ceil(side / n) / TILE));
        const fits = (tile) => Array.isArray(tile) && tile.length === 2 && tile.every((v) => whole(v, 0)) && tile[0] < columns && tile[1] < rows;
        if (!Array.isArray(tiles) || tiles.length < 1 || tiles.length > MOST_TILES || !tiles.every(fits)) throw invalid(`tiles 应为 1～${MOST_TILES} 块 [列, 行]，这一档一共 ${columns} 列、${rows} 行`);
        if (new Set(tiles.map(String)).size < tiles.length) throw invalid('tiles 里同一块写了两次');
        return near(canvas === now, now, hand, (source) => desk.tiles({ canvas, source, tiles, ...cut, ...rest }));
      }
      throw invalid(`不会做：${String(body.do).slice(0, 20)}`);
    },

    /**
     * 助手放图：写着 `src`（图片文件的路径）的，读进来留成原料，换成 `px`；直接写 `px`（交过的原料）的照用。`of` 都由这里量，写了什么都不认。
     * 圈着一块的（`area`）见 ringIn；蒙版只收交过的原料，写 `pick`、`src` 的先换成那一圈像素圈（见 foundIn）。
     * 回答 { writes, shrunk: { 编号: { from, to } }, picked: { 编号: { box, percent, say } } }。`documents`：现在的文档；后面几样是 hands.mjs 的 intakeHands。
     */
    async intake(writes, documents, { locate, held, original, put, convert, store, signal }) {
      const next = [], shrunk = {}, picked = {}, walked = new Map(documents); // 走到这一条为止是什么样：这一批前面写过的照写过的算
      const take = (write) => {
        next.push(write);
        walked.set(write.path, applied(write, walked.get(write.path)));
      };
      for (const one of writes) {
        const field = one.op === 'update' ? 'patch' : 'data';
        let write = one;
        if (isObject(one[field]?.area)) {
          const named = (error) => {
            throw error instanceof BufferError ? new BufferError(error.code, `${one.path}：${error.message}`) : error;
          };
          const id = one.path.slice('layers/'.length), old = walked.get(one.path)?.area;
          let given = one[field].area;
          if (given.pick !== undefined || given.src !== undefined) {
            const found = await foundIn(given, id, old, one.op === 'update', documents, { locate, original, put, convert, store, signal }).catch(named);
            given = found.area;
            picked[id] = found.picked;
          }
          const area = await ringIn(given, old, one.op === 'update', held).catch(named);
          write = { ...one, [field]: { ...one[field], area } };
        }
        const given = write[field];
        if (!isObject(given) || write.path === 'layers/photo' || (given.src === undefined && given.px === undefined && given.of === undefined)) {
          take(write);
          continue;
        }
        const { src, of, ...layer } = given, now = walked.get(write.path);
        // 没换图的不用量：原来多大还是多大。改动单合并时自己带着；整份写的照走到这儿的带上，fill.mjs 只认这一批之前的。
        if (src === undefined && (typeof layer.px !== 'string' || layer.px === now?.px)) {
          take({ ...write, [field]: field === 'data' && typeof layer.px === 'string' && now.of ? { ...layer, of: now.of } : layer });
          continue;
        }
        const add = async (path) => {
          const fit = await fitPicture(path, convert);
          if (src === undefined && fit.path === path) return { fit, key: layer.px };
          const key = await put(fit.path);
          // 量的和留的得是同一份：正有人在写这个文件。
          if (fit.hash !== undefined && fit.hash !== key) throw new BufferError('conflict', '这个文件正在变，再试一次');
          return { fit, key };
        };
        const place = async () => {
          if (src !== undefined) return add(await locate(src));
          const path = await held(layer.px);
          if (path !== null) return add(path);
          if (layer.px === documents.get('canvas').src) return original(layer.px, add); // 原图可能还没留底
          throw new BufferError('missing_pieces', '这张图还没交上来，或者坏了，整批没有写入');
        };
        let fit, key;
        try {
          ({ fit, key } = await place());
        } catch (error) {
          throw error instanceof BufferError ? new BufferError(error.code, `${src ?? write.path}：${error.message}`) : error;
        }
        take({ ...write, [field]: { ...layer, px: key, of: fit.of } });
        if (fit.from) shrunk[write.path.slice('layers/'.length)] = { from: fit.from, to: fit.of };
      }
      return { writes: next, shrunk, ...(Object.keys(picked).length > 0 ? { picked } : {}) };
    },
  };
}

/**
 * 这批写的几层的框，写成回执里的样子：{ 编号: { box, out? } }。`box` 一律是原图坐标；裁过的，`out` 照眼前的样子看，加的边也算画里。
 * 裁过的图上，原图、整张的调色、反过来的圈本来就有一部分在外面，不说；圈着一个字、一张小图的跟着那一层走，看那一层就够。
 */
export function boxesFor(documents, boxes) {
  const canvas = documents.get('canvas'), frame = documents.get('frame'), plane = planeOf(canvas, frame);
  const outside = (id, [x, y, w, h]) => {
    if (!frame) return outOf(canvas, [x, y, w, h]);
    const { kind, area } = documents.get(`layers/${id}`);
    if (kind === 'text' || kind === 'picture') {
      const by = offsetOnPlane(plane, [x, y, w, h]);
      return by ? outOf(plane, [x + by[0], y + by[1], w, h]) : 'all';
    }
    if (!area || area.invert || followed(documents, plane, { ...documents.get(`layers/${id}`), id }, () => null).rider !== null) return undefined;
    const ring = ringOnPlane(documents, plane, [], [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);
    if (!ring) return 'all';
    const [xs, ys] = [0, 1].map((k) => ring.points.map((point) => point[k])), [l, t] = [Math.min(...xs), Math.min(...ys)];
    return outOf(plane, [l, t, Math.max(...xs) - l, Math.max(...ys) - t]);
  };
  return Object.fromEntries([...boxes].map(([id, box]) => {
    const out = outside(id, box);
    return [id, { box, ...(out ? { out } : {}) }];
  }));
}
