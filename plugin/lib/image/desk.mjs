// 图片算图这一侧的台面：派什么活、走哪条队（进程是 child.mjs、pick-child.mjs）。只在模块里跑，自己不引三个图片库。
// 排队、起进程、喊停、成品缓存这些哪种格式都要的在 ../desk/lane.mjs，规矩写在那里；这里给它图片的那份名单。
// - 两条队，各有一个进程：重的（写回、看一眼、转存）和轻的（写字、缩小图、白板卡面，它排最后）。原图切块、自动摆平有人等着看，走轻的，不排在写回后面；图太大、轻的放不下的才走重的。
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile, rm, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FINAL, lanesFor, remember, replaced, stopped } from '../desk/lane.mjs';
import { BufferError } from '../errors.mjs';
import { copyOriginal, hashOf, madeKey } from '../matter.mjs';
import { frameOf, planeOf } from './frame.mjs';
import { headOf } from './head.mjs';
import { SEEN_BYTES, SIZES } from './pick.mjs';

const CHILD = fileURLToPath(new URL('./child.mjs', import.meta.url));
const PICKER = fileURLToPath(new URL('./pick-child.mjs', import.meta.url)); // 点选的进程，自己一条队
/** 没下载点选时对人、对助手说的话。 */
export const NEED_PICK = '点选还没下载（60 MB），要由人在页面上点「下载」。可以先用 polygon 圈。';
const SIPS = '/usr/bin/sips'; // macOS 自带的，四色 JPG、HEIC 靠它转成 PNG
/**
 * macOS 的分配器把放掉的大块攒着，下一块大小对不上就用不着、也不还，几步下来占的是加起来那么多。关掉这份缓存，放掉的当场就还。
 * 画布库自带一个分配器（mimalloc），也一样：解开的 JPG、WebP 是它给的整张像素，放掉了它留着。不让它从大池子里切，放掉的就还。
 * 前一个苹果没写进文档、别的系统不认，后一个是那个库自己的开关：哪天不灵了只是多占，步子拆开、超了换干净的、占得多就退这几道照样管着。
 */
export const THRIFTY = { env: { MallocLargeCache: '0', MIMALLOC_DISALLOW_ARENA_ALLOC: '1' } };
/** 内存上限，MB。 */
export const MEGABYTES = Object.freeze({ heavy: 2500, light: 1000, pick: 1000 });
/** 切块、自动摆平最多占多少 MB：底子，加上每一百万个点多少，照噪点最重的图量切块，再留一成（PNG 照 16 位带透明的，WebP 照无损的）；摆平占多少和框无关，同一批图量到的也都在这个数以内。四色 JPG、HEIC 要先由系统转，又从来不写回，不在里面，照旧走重的。 */
const BASE = 110, EACH = { jpeg: 16, webp: 24, png: 24 };
const BIG = 24_000_000;
const [LONG_MS, LONGER_MS, SHORT_MS] = [60_000, 120_000, 20_000];
const SAY = {
  died: '没做成，原图没动',
  large: '这张图太大，没做成，原图没动',
  late: '算得太久，停了，原图没动',
  slow: '没做成，原图没动（进程 12 秒还没起来）',
  unopened: '这台机器打不开这种图',
  broken: '这张图坏了，打不开',
};

let version = null;
/** 算法版本：算图用到的代码和三个库的版本合起来的哈希，改了哪一行都会变，不用记着改号。 */
function by() {
  if (version) return version;
  const hash = createHash('sha256');
  for (const file of ['area', 'base', 'child', 'core', 'doc', 'exif', 'file', 'frame', 'head', 'heic', 'icc', 'jpg', 'level', 'parts', 'pick', 'pick-child', 'pixels', 'png', 'scene', 'tone', 'type', 'warp', 'webp']) hash.update(readFileSync(new URL(`./${file}.mjs`, import.meta.url)));
  hash.update(readFileSync(new URL('../desk/worker.mjs', import.meta.url))); // 进程里收发的那一半搬在那儿
  hash.update(JSON.stringify(JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).dependencies));
  return (version = hash.digest('hex').slice(0, 16));
}

/** 等 `work`，`signal` 一撤就不等了；`work` 自己照做，结果照存。 */
function awaiting(work, signal) {
  if (!signal) return work;
  return new Promise((resolve, reject) => {
    const gone = () => reject(stopped());
    signal.addEventListener('abort', gone, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', gone));
    if (signal.aborted) gone();
  });
}
const sizedAs = (path, bytes) => stat(path).then((found) => found.size === bytes, () => false);

/**
 * `host`：要有 spawn。`note(一句话)`：认不得的回话记一笔。`models`：要下载的大件（models.mjs），没给就当点选没下载。`script`、`picker`、`sips`、`idleMs`、`clock` 只给测试换。
 * 几样活共用的入参：`source(原料编号)` → Promise<绝对路径>；`store`：算出来的放哪一格（matter.mjs 的 shelfAt）；`signal` 不要了；`slot`、`last` 见上。
 */
export function deskFor(host, { note, models = null, script = CHILD, picker = PICKER, sips = SIPS, idleMs, megabytes = MEGABYTES, clock } = {}) {
  const lanes = lanesFor(host, { script, spawning: THRIFTY, megabytes, by, say: SAY, note, idleMs, clock }), { answers, jobIn, kept } = lanes;
  const latest = new Map(); // 点选：slot → 最后叫的那一下
  let taps = 0;

  const heavy = lanes.lane('heavy'), light = lanes.lane('light'), picking = lanes.lane('pick', picker);
  /** 点的时候才发现缺缩图的大图走这条：人在等，不排在写回后面。进程和 heavy 一样，用时才起。 */
  const aside = lanes.lane('heavy');
  /** 切这张图、量它歪几度，走哪条队。只看图多大，不看手上忙不忙：同一张总走同一条，合成一件、顶掉旧的才都还算数。 */
  const laneOf = ({ kind, w, h }) => (BASE + (w * h / 1e6) * EACH[kind] <= megabytes.light ? light : heavy);

  const size = ({ w, h }) => w * h;
  const long = (points) => (points >= BIG ? LONGER_MS : LONG_MS);
  /** 整张做一遍要过手多少个点：裁过的看成品，加了边、放大了的比原图多。 */
  const mostOf = (documents) => Math.max(size(documents.get('canvas')), size(frameOf(documents).out));
  const plain = (documents) => Object.fromEntries(documents);
  /** 文档里画得到的原料在哪儿：{ 编号: 路径 }。 */
  async function piecesOf(documents, source) {
    const keys = new Set([...documents.values()].filter((data) => !data.hidden).flatMap((data) => [data.src ?? data.px ?? [], data.area?.px ?? []].flat()));
    return Object.fromEntries(await Promise.all([...keys].map(async (key) => [key, await source(key)])));
  }
  /** 原图在哪儿：四色 JPG、HEIC 先转成 PNG，转好的留在 `store`。 */
  async function photoOf({ kind, src }, source, store, hand) {
    if (kind !== 'cmyk' && kind !== 'heic') return { path: await source(src), free: false };
    const key = madeKey({ how: ['png'], from: [src], by: by() });
    if (!(await store.has(key))) await store.take([key], async ([to]) => {
      const copy = `${to}.source.part`;
      try {
        await copyOriginal(await source(src), copy);
        if (await hashOf(copy) !== src) throw new BufferError('bad_file', '原料和编号对不上');
        await hand.tool(sips, ['-s', 'format', 'png', copy, '--out', to]);
      } finally {
        await rm(copy, { force: true }).catch(() => {});
      }
    });
    return { path: store.path(key), free: true };
  }
  /** 字和小图要照哪张图的色彩算。sRGB 的都一样，不用带。 */
  const likeOf = async ({ space, src }, source) => (space === 'srgb' ? {} : { like: { src: await source(src), key: src } });
  const likeKey = ({ space, src }) => (space === 'srgb' ? null : src);

  const smallKey = ({ src }) => madeKey({ how: ['pick-small'], from: [src], by: by() });
  /** 给点选看的缩图放在 `store` 里哪一格；打开时那一趟没顺手做上的，这里补一趟。 */
  async function smallOf(canvas, source, store) {
    const key = smallKey(canvas);
    if (!(await store.has(key))) await (laneOf(canvas) === heavy ? aside : light).ask({
      ...jobIn(store, key),
      async work(hand) {
        if (await store.has(key)) return;
        const { path, free } = await photoOf(canvas, source, store, hand);
        await store.take([key], ([to]) => hand.talk({ do: 'small', src: path, ...(free ? {} : { key: canvas.src }), to }, SHORT_MS));
      },
    });
    return key;
  }
  /** 切块那一趟原图正好在手上：点选下好了、又没做过缩图的顺手做上。`run(缩图写到哪)` 派活。搭车的不耽误切块：读不出下没下好的不做，没写成的不收；点的时候有 smallOf 补。 */
  async function alongside(canvas, store, run) {
    const key = smallKey(canvas), wanted = models && await models.paths('pick').catch(() => null) && !await store.has(key);
    if (!wanted) return run();
    let answer;
    await store.take([key], async ([to]) => (answer = await run(to))).catch((error) => {
      if (!answer) throw error; // 切块自己没做成
    });
    return answer;
  }

  /** 点选那条队上的一件，见下面的 pick。 */
  async function onPick(paths, { canvas, source, store, points, every, slot, stale }) {
    const { w, h } = canvas, seen = madeKey({ how: ['pick-see', basename(paths.encoder), basename(paths.runtime)], from: [canvas.src], by: by() });
    const seenThere = () => sizedAs(store.path(seen), SEEN_BYTES);
    const key = points && madeKey({ how: ['pick', basename(paths.decoder), seen, points, ...(every ? ['every'] : [])], from: [canvas.src], by: by() });
    const keys = every ? Array.from({ length: SIZES }, (_, i) => madeKey({ how: ['pick-size', key, i], from: [canvas.src], by: by() })) : [key]; // 蒙版各放哪一格
    const told = (found) => (every ? { found: found.map((one, i) => ({ key: keys[i], ...one })) } : { key, found });
    const small = await seenThere() ? null : await smallOf(canvas, source, store);
    // 进队以前要读盘、也许还要缩图，快慢不一：谁后叫的谁算数，不照谁先进队（换了照片时，前一张的缩图常常后到）。
    if (stale()) throw replaced();
    return picking.ask({
      ...jobIn(store, key ?? seen),
      async ready() {
        if (!points) return await seenThere() && {};
        const known = answers.get(key);
        return known && (await Promise.all(keys.map((one) => store.has(one)))).every(Boolean) && told(known.found);
      },
      async work(hand) {
        const have = await seenThere();
        if (!have && !small) throw new BufferError('unavailable', '看过的结果刚被清掉了，再点一次');
        /** 派一回；`to` 是蒙版写到哪。没看过的顺手把看图结果存下来。 */
        const send = (to) => {
          const talk = async (keep) => {
            const got = await hand.talk({ do: 'pick', models: paths, size: [w, h], see: have ? store.path(seen) : null, small: small && store.path(small), keep, points, ...(every && { every }), to }, have ? SHORT_MS : LONG_MS); // 头一回要跑编码器，慢的机器上不止 20 秒
            if (got.bad === 'model') {
              await models.verify('pick'); // 坏的那份删掉，页面上回到没下载
              throw new BufferError('need_model', `点选下载的文件坏了。${NEED_PICK}`);
            }
            if (got.bad) {
              await rm(store.path(small), { force: true });
              throw new BufferError('unavailable', '给点选看的缩图坏了，再点一次');
            }
            return got;
          };
          return have ? talk(null) : store.take([seen], ([keep]) => talk(keep));
        };
        if (!points) {
          await send(null);
          return {};
        }
        const { found } = await store.take(keys, (to) => send(every ? to : to[0]));
        remember(answers, key, { found });
        return told(found);
      },
    }, { slot });
  }

  return {
    /**
     * 点一样东西：`points` { on, not, box }（照片坐标）→ { key, found: { of, box, share } | null }，`key` 是蒙版那张 PNG 在 `store` 里的编号；不给 `points` 只看图，回 {}。
     * `every`：几种大小都要（只问一次模型）→ { found: [{ key, of, box, share }, …] }，先后和去重见 ringsFrom，没认出是空的。
     * `slot`：同一格里排着的旧的一下不做了。缩图、看图都不带 `signal`：撤了的只是不等，看图半路停不住，做完照存。没下载抛 need_model。
     */
    async pick({ canvas, source, store, points = null, every = false, slot, signal }) {
      const mine = ++taps;
      if (slot !== undefined) latest.set(slot, mine);
      const stale = () => slot !== undefined && latest.get(slot) !== mine;
      try {
        const paths = models && await models.paths('pick');
        if (!paths) throw new BufferError('need_model', NEED_PICK);
        if (signal?.aborted) throw stopped();
        return await awaiting(onPick(paths, { canvas, source, store, points, every, slot, stale }), signal);
      } finally {
        if (latest.get(slot) === mine) latest.delete(slot);
      }
    },

    /** 写回：照文档出一张，写到 `to`。→ { hash, pixels, bytes }。 */
    async out({ documents, to, source, signal, progress }) {
      const docs = plain(documents), canvas = documents.get('canvas');
      const { hash, pixels, bytes } = await heavy.ask({
        key: to, blame: madeKey({ how: ['out', docs], from: [canvas.src], by: by() }), progress,
        work: async (hand) => hand.talk({ do: 'out', docs, pieces: await piecesOf(documents, source), to }, long(mostOf(documents))),
      }, { signal });
      return { hash, pixels, bytes };
    },

    /** 看一眼：整张，或 `area` 那一块、`only` 那一层，最长边不超过 `max`，`times` 放大几倍。→ { key, w, h }；`shot` 带上原来那份文件的拍摄信息；`numbers` 要数字：→ { numbers }；`quick` 走轻的那条队（白板卡面），`as: 'webp'` 存成有损的 WebP（默认 PNG）。 */
    async look({ documents, source, store, only, area, max, times = 1, shot = false, numbers = false, quick = false, as, ...rest }) {
      const docs = plain(documents), canvas = documents.get('canvas'), what = { only, area, max, shot, numbers, ...(as && { as }), ...(times > 1 && { times }) };
      const ask = async (hand, to) => {
        const photo = await photoOf(canvas, source, store, hand), pieces = await piecesOf(documents, async (key) => (key === canvas.src ? photo.path : source(key)));
        return hand.talk({ do: 'look', docs, pieces, free: photo.free, only, area, max, times, numbers, as, ...(shot ? { from: await source(canvas.src) } : {}), to }, max ? SHORT_MS : long(mostOf(documents))); // 不缩的要按原大小合一遍、存一遍
      };
      const recipe = { how: ['look', docs, what], from: [canvas.src] };
      if (numbers) {
        const key = madeKey({ ...recipe, by: by() });
        return heavy.ask({
          ...jobIn(store, key), ready: () => answers.get(key),
          async work(hand) {
            const answer = { numbers: (await ask(hand)).numbers };
            remember(answers, key, answer);
            return answer;
          },
        }, rest);
      }
      const [made] = await (quick ? light : heavy).ask(kept(store, [recipe], async (_, [to], hand) => {
        const { w, h } = await ask(hand, to);
        return [{ w, h }];
      }), rest);
      return made;
    },

    /** 原图缩到 `n` 分之一，要 `tiles` 里的几块 [列, 行]；给了 `box`、`pose` 的，切的是裁过的平面里四边以内那一块。→ { tiles: [{ tile, key, as, w, h }] }。 */
    async tiles({ canvas, source, store, n, tiles, box, pose, ...rest }) {
      const { key: taken } = planeOf(canvas, { box, pose }), cut = taken === null ? {} : { box, pose }; // 照片一个点都没动过的，和没裁是同一件
      const made = await laneOf(canvas).ask(kept(store, tiles.map((tile) => ({ how: ['tile', n, tile, ...(taken === null ? [] : [taken])], from: [canvas.src] })), async (lacking, paths, hand) => {
        const { path, free } = await photoOf(canvas, source, store, hand);
        const answer = await alongside(canvas, store, (shrink) => hand.talk({ do: 'tiles', src: path, ...(free ? {} : { key: canvas.src }), n, ...cut, tiles: lacking.map((i, k) => ({ tile: tiles[i], to: paths[k] })), ...(shrink ? { shrink } : {}) }, SHORT_MS));
        return answer.tiles;
      }), rest);
      return { tiles: made.map(({ key, w, h }, i) => ({ tile: tiles[i], key, as: 'png', w, h })) };
    },

    /**
     * 交进来的一张抠图、蒙版（`path`；`head` 是它的头，`hash` 是它内容的编号）铺在原图的 `box` 上 → { key, found: { of, box, share } | null }，
     * `key` 是圈的蒙版那张 PNG 在 `store` 里的编号。`size`：照片 [宽, 高]。走哪条队照这张图多大。
     */
    async ring({ path, head, hash, box, size, store, signal }) {
      const key = madeKey({ how: ['ring', box, size], from: [hash], by: by() });
      return laneOf(head).ask({
        ...jobIn(store, key),
        async work(hand) {
          const found = await store.take([key], async ([to]) => (await hand.talk({ do: 'ring', src: path, key: hash, box, size, to }, long(head.w * head.h))).found);
          return { key, found };
        },
      }, { signal });
    },

    /** 自动摆平：量裁剪框里那一块歪几度，见 level.mjs 的 levelOf。→ { level: { tilt, along } | null }。 */
    async level({ canvas, source, store, box, pose, ...rest }) {
      const { key: taken } = planeOf(canvas, { box, pose }), cut = taken === null ? {} : { box, pose }; // 和切块一样：照片一个点都没动过的，和没裁是同一件
      const key = madeKey({ how: ['level', taken], from: [canvas.src], by: by() });
      return laneOf(canvas).ask({
        ...jobIn(store, key), ready: () => answers.get(key),
        async work(hand) {
          const { path, free } = await photoOf(canvas, source, store, hand);
          const { level } = await hand.talk({ do: 'level', src: path, ...(free ? {} : { key: canvas.src }), ...cut }, SHORT_MS), answer = { level };
          remember(answers, key, answer);
          return answer;
        },
      }, rest);
    },

    /** 一层字。→ { key, as, w, h, at, missing, size, glow? }；`size` 是 `n` 为 1 时的 { at, w, h }，`glow` 是照那张图换好的光晕颜色。 */
    async text({ canvas, source, store, n, text, glow = null, ...rest }) {
      const color = glow && { color: glow.color }; // 光晕的模糊、挪多远不影响字的像素
      const [made] = await light.ask(kept(store, [{ how: ['text', n, text, color, likeKey(canvas)], from: [] }], async (_, [to], hand) => {
        const { w, h, at, missing, size: whole, glow: mixed } = await hand.talk({ do: 'text', n, text, glow: color, ...await likeOf(canvas, source), to }, SHORT_MS);
        return [{ w, h, at, missing, size: whole, ...(mixed ? { glow: mixed } : {}) }];
      }), rest);
      return { as: 'rgba-deflate', ...made };
    },

    /** 一张小图。→ { key, as, w, h, at, missing }。 */
    async scale({ canvas, source, store, n, px, size: wanted, ...rest }) {
      const [made] = await light.ask(kept(store, [{ how: ['scale', n, wanted, likeKey(canvas)], from: [px] }], async (_, [to], hand) => {
        const { w, h, at } = await hand.talk({ do: 'scale', src: await source(px), key: px, n, size: wanted, ...await likeOf(canvas, source), to }, SHORT_MS);
        return [{ w, h, at, missing: [] }];
      }), rest);
      return { as: 'rgba-deflate', ...made };
    },

    /** 一个图片文件转成 PNG 写到 `to`，超过 `max` 个点、`side` 那么长的缩小。→ { w, h, from }。 */
    async convert({ src, to, max, side, signal }) {
      let head;
      try {
        head = headOf(await readFile(src));
      } catch (error) {
        throw error.code === 'bad_file' ? new BufferError('bad_file', error.message, FINAL) : error;
      }
      const { w, h, from } = await heavy.ask({
        key: to, blame: madeKey({ how: ['convert', src, max, side], from: [], by: by() }),
        async work(hand) {
          const foreign = head.kind === 'cmyk' || head.kind === 'heic', first = foreign ? `${to}.png` : src;
          try {
            if (foreign) await hand.tool(sips, ['-s', 'format', 'png', src, '--out', first]);
            return await hand.talk({ do: 'convert', src: first, max, side, to }, long(size(head)));
          } finally {
            if (foreign) await rm(first, { force: true });
          }
        },
      }, { signal });
      return { w, h, from };
    },

    /** 有没有在算、在排要放进这一格的：清 `made/` 之前问。 */
    busy: lanes.busy,
    close: lanes.close,
  };
}
