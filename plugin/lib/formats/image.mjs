// 图片（.jpg .png .webp，.heic 只能看）：文件是照图层算出来的成品（derived），图层存在版本记录里。文档写成什么样见 image/doc.mjs，字段的意思见 image/README.md。
// 算图在另起的进程里（image/desk.mjs）；没有图片要算时不起进程，这里也不载入那三个图片库。
import { readFile, stat } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { BufferError } from '../errors.mjs';
import { act, baseOf, ready } from '../image/acts.mjs';
import { LIMITS, blankOf, idOf, isPath, known, layersIn, lighter, problemOf, problemOfBase, sameRing } from '../image/doc.mjs';
import { filled, problemOfWritten } from '../image/fill.mjs';
import { frameProblem } from '../image/frame.mjs';
import { headOf, MOST, megabytesOf, newer, opened, parse } from '../image/head.mjs';
import { heldBy, itemsOf, joinSays, putItem, sayOf, sayOne } from '../image/items.mjs';
import { maskOf } from '../image/mask.mjs';
import { panelLacks } from '../image/panel.mjs';
import { serveOn } from '../image/serve.mjs';
import { IMAGE_ASKS, createAsks } from '../oa/asks.mjs';
import { imageKit } from '../proposal/kits/image.mjs';
import { ARTIFACT_KIND } from '../protocols.mjs';
import { imageAgentOn } from './image-agent.mjs';
import { imagePlaces, listLayers } from './image-places.mjs';

const LAYER = 'layers/';
const EXTENSIONS = Object.freeze(['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif']);
const KEEP = 1000; // 记着多少张原图的位数
/**
 * 白板卡面：照写回估出来这么多 MB 以内的走轻的那条队（上限 1000 MB），再大的走重的那条、排在最后。
 * 分在 JPG 约 4000 万、PNG 约 3600 万（16 位的 2800 万）、WebP 约 2700 万像素。
 */
const LIGHT_CARD = 1170;
/** 首页那张小图的长边。 */
const HOME_CARD = 480;

/** 卡上出事只写文件名和一句话：再试也一样的说成画不出来，还能再试的照原样抛。 */
function unpaintable(error) {
  if (error?.code === 'too_large') return new BufferError('too_large', '这张图太大，画不出小样');
  if (error?.code === 'bad_file') return new BufferError('bad_file', error.message);
  return error?.final ? new BufferError('bad_file', '这张图画不出小样') : error;
}
/** 画到一半文件换没换过：换过的话，刚才出的事不算数。 */
const stampOf = (path) => stat(path, { bigint: true }).then((info) => `${info.ino} ${info.mtimeNs} ${info.size}`, () => null);

/** 两份之间不一样的几项：{ 项: { before, after } }，没有的一边是 null。 */
function differing(path, before, after) {
  const [a, b] = [itemsOf(path, before), itemsOf(path, after)];
  return Object.fromEntries([...new Set([...a.keys(), ...b.keys()])].filter((item) => !isDeepStrictEqual(a.get(item), b.get(item))).map((item) => [item, { before: a.get(item) ?? null, after: b.get(item) ?? null }]));
}
/** 说不认得的那一份：只说它在，不说它是什么。 */
const brief = (id, data, unknown) => (unknown ? { id, unknown: true } : { id, kind: data.kind, name: data.name, by: data.by });

/** `desk`：image/desk.mjs 的 deskFor；`made`：matter.mjs 的 sharedMade，给了才画得出白板卡面。登记在模块起来时，见 docs/module-api.md 第 23 节。 */
export function imageFormatOn(desk, { made } = {}) {
  const serve = serveOn(desk), bits = new Map(); // 原图 → 每个通道几位，估内存用
  const note = (src, deep) => {
    bits.set(src, deep);
    if (bits.size > KEEP) bits.delete(bits.keys().next().value);
  };
  /** 重启以后磁盘上是写回的成品，原图几位没见过：读留着的那份。读不出按 16 位估，宁可估多。 */
  async function bitsOf({ src, kind }, held) {
    if (kind !== 'png') return 8; // 别的都只有 8 位
    if (!bits.has(src)) {
      try {
        note(src, headOf(await readFile(await held(src))).bits);
      } catch {
        return 16;
      }
    }
    return bits.get(src);
  }

  /**
   * 白板卡面：照磁盘上那个文件画一张小样，开没开着一样（成品就在文件里）。只看不登记。
   * → { made 图在 `made` 里的编号, content 文件内容的哈希, width, height }。图片不分深浅。
   */
  async function face({ real, width, height, signal }) {
    const before = await stampOf(real);
    try {
      const bytes = await readFile(real);
      const { documents } = parse(bytes), src = documents.get('canvas').src;
      // 原料就是那个文件本身：算图的进程按内容核对，半路换过的做不成，不会记错。
      const draw = (quick) => desk.look({ documents, source: () => real, store: made, max: Math.max(width, height), as: 'webp', signal, last: true, quick });
      const shown = megabytesOf(headOf(bytes)) > LIGHT_CARD ? await draw(false) : await draw(true).catch((error) => {
        if (error?.code !== 'too_large') throw error;
        return draw(false); // 是估的，也有装不下的：重的那条上限高得多
      });
      return { made: shown.key, content: src, width: shown.w, height: shown.h };
    } catch (error) {
      if (!signal?.aborted && await stampOf(real) !== before) throw new BufferError('unavailable', '文件刚换过，重取');
      throw unpaintable(error);
    }
  }

  return Object.freeze({
    name: 'image',
    ...(made ? { face } : {}),
    // 首页列它：没有标题，小图就是卡面，长边这么多。
    home: Object.freeze({ face: HOME_CARD }),
    extensions: EXTENSIONS,
    typed: EXTENSIONS,
    labels: Object.freeze({ file: '图片', entity: '图层', persistedPaths: 'canvas、frame、layers/<编号>', at: '图层编号' }),
    limits: Object.freeze({ entities: LIMITS.layers, documentBytes: 32 * 1024 }),
    derived: true,

    isPath,
    isPersisted: () => true,
    blankOf,
    entityId: idOf,
    countEntities: (documents) => [...documents.keys()].filter((path) => path.startsWith(LAYER)).length,

    // ---- 文件 ----
    decode: (bytes) => bytes,
    parse(bytes) {
      const { bits: deep, ...found } = parse(bytes), { src } = found.documents.get('canvas');
      note(src, deep);
      return found;
    },
    newer,
    untouched: (documents) => isDeepStrictEqual(documents, opened(documents.get('canvas'))),
    serialize() {
      throw new Error('图片是算出来的，不从文档直接写成文字');
    },
    /** 交的时候就核（`as=mask`）：圈的蒙版。 */
    pieceChecks: Object.freeze({ mask: maskOf }),
    pieces: (data) => [data.src, data.px, data.area?.px].filter((key) => typeof key === 'string'),
    render: async (documents, { to, source, signal }) => {
      const { hash, pixels } = await desk.out({ documents, to, source, signal });
      return { hash, pixels };
    },
    /** 加完这一批还存不存得回去：存不了回一句话。`held`：hands.mjs 里的那个。 */
    async roomFor(documents, { held }) {
      const canvas = documents.get('canvas'), { kind, w, h } = canvas;
      return megabytesOf({ kind, bits: await bitsOf(canvas, held), w, h }, layersIn(documents)) > MOST.megabytes ? '加完就存不回去了：图太大，字和小图又太多。放小一点、少放几层，或者先把图缩小' : undefined;
    },
    lighter,

    // ---- 收不收 ----
    /** 三个入参都一样的是查记录里的一份：由模块填的几样也要在。写进来的先不管那几样，normalize 填。 */
    validate(path, data, before) {
      const wrong = before === data ? problemOf(path, data) : problemOfWritten(path, data, before);
      return wrong && `${path}：${wrong}`;
    },
    /**
     * 写到的几层：助手的写和采纳（`place`）、查锁（`follow: false`）时填好 by、place、of、about（image/fill.mjs）；人的动作和恢复给的已经是填好的，差一样都不收。
     * 新的层没给先后、最上面又放不下的，让开的那几层一起换（查锁时不换）。
     * 裁剪的框里露没露着照片也在这里看：框变了、底图变了才看，别的几项不受它管。
     * 只有「底子不对」「填不了」「填完还是不对」「框里几乎没有照片」会抛，都是 invalid。
     */
    normalize(documents, touched = [], before = new Map(), { place = false, follow = true } = {}) {
      const wrong = problemOfBase(documents);
      if (wrong) throw new BufferError('invalid', wrong === '缺画布或原图' ? '画布和原图删不掉' : wrong);
      const next = place || !follow ? filled(documents, touched, before, 'agent', { follow }) : new Map(), changes = new Map();
      for (const path of new Set([...touched, ...next.keys()])) {
        const data = next.get(path) ?? documents.get(path);
        if (data === undefined) continue; // 删掉的
        const why = problemOf(path, data);
        if (why) throw new BufferError('invalid', `${path}：${why}`);
        if (!isDeepStrictEqual(data, documents.get(path))) changes.set(path, data);
      }
      const framed = frameProblem(documents, before);
      if (framed) throw new BufferError('invalid', `frame：${framed}`);
      return changes;
    },
    merge: () => null,
    mergeIncoming: (path, current, incoming) => incoming,
    isLocked: (path, data) => data?.locked === true,
    withoutLock: ({ locked, ...rest }) => rest,
    /** 只有先后变了的：给别的层让开，不算动了锁着的它。直接写它的另查，不放过。 */
    followsOnly: (before, after) => isDeepStrictEqual({ ...before, place: after.place }, after),
    unlockHint: '用一次只改 locked 的写入解锁（update，patch 写 {"locked": null}，带读到的 ifMatch），下一次调用再改',
    /** 面板只调已有的层：预览那一刻没人替它填由模块填的几样，换进来的图也没法先看。裁剪没有要替它填的，加、改、去掉都行。 */
    refusesProposal(path, before, after) {
      if (path === 'canvas') return '面板改不了画布';
      if (path === 'frame') return undefined;
      if (after === null) return path === `${LAYER}photo` ? '原图删不掉' : undefined;
      if (before === null) return `${path}：面板不能新加一层。先用 write 加好，再给面板调`;
      if (!isDeepStrictEqual([before.px, before.of], [after.px, after.of])) return `${path}：面板换不了图`;
      // 按像素存的圈要交蒙版，面板交不了：只能拨已有那一圈的羽化、反过来。
      const [was, now] = [before.area, after.area];
      return [was, now].some((area) => area?.type === 'pixels') && !(was && now && sameRing(was, now) && isDeepStrictEqual(was.of, now.of)) ? `${path}：面板换不了圈的蒙版，只能拨羽化、反过来` : undefined;
    },

    /** 面板写明要动的层得在。 */
    panelProblem: (panel, documents) => panelLacks(panel, documents.keys()),

    // ---- 版本 ----
    annotate(path, before, after) {
      const strange = [before, after].some((data) => data === undefined || (data !== null && !known(path, data)));
      const say = strange ? '' : sayOne(path, before, after);
      return say ? { path, say } : undefined;
    },
    summarize(changes, notes = []) {
      const paths = new Set(changes.map(({ path }) => path)), say = joinSays(notes.filter((note) => typeof note?.say === 'string' && paths.has(note.path)));
      return say ? { say } : {};
    },
    versionForAgent(documents, { full }) {
      const canvas = documents.get('canvas'), crop = documents.get('frame'), layers = listLayers(documents, known);
      return {
        canvas: known('canvas', canvas ?? null) ? (full ? canvas : { w: canvas.w, h: canvas.h, kind: canvas.kind }) : { unknown: true },
        ...(crop ? { frame: known('frame', crop) ? crop : { unknown: true } } : {}),
        layers: layers.map(({ id, data, unknown }) => (full && !unknown ? { id, data } : brief(id, data, unknown))),
      };
    },
    compareForAgent(before, after) {
      const [old, now] = [before, after].map((documents) => new Map(listLayers(documents, known).map((one) => [one.id, one])));
      const base = differing('canvas', before.get('canvas'), after.get('canvas')), crops = [before, after].map((documents) => documents.get('frame') ?? {});
      const crop = isDeepStrictEqual(...crops) ? {} : crops.every((data) => known('frame', data)) ? differing('frame', ...crops) : { unknown: true };
      const told = ({ id, data, unknown }) => brief(id, data, unknown);
      const changed = [...now.values()].filter(({ id }) => old.has(id)).flatMap((one) => {
        const was = old.get(one.id), path = one.unknown && !before.has(`${LAYER}${one.id}`) ? one.id : `${LAYER}${one.id}`;
        if (isDeepStrictEqual(before.get(path), after.get(path))) return [];
        if (one.unknown || was.unknown) return [{ id: one.id, unknown: true }];
        return [{ ...told(one), ...(was.data.kind === one.data.kind ? {} : { was: was.data.kind }), fields: differing(path, was.data, one.data) }];
      });
      return {
        added: [...now.values()].filter(({ id }) => !old.has(id)).map(told),
        removed: [...old.values()].filter(({ id }) => !now.has(id)).map(told),
        changed,
        ...(Object.keys(base).length > 0 ? { canvas: base[''] } : {}),
        ...(Object.keys(crop).length > 0 ? { frame: crop } : {}),
      };
    },
    itemsOf, putItem, heldBy, sayOf,

    // ---- 人的动作 ----
    act, baseOf, ready,

    // ---- 位置、面板、助手 ----
    ...imagePlaces,
    kit: imageKit,
    editHint: (toolName) => `要改图片：先用 ${toolName(ARTIFACT_KIND, 'read')} 看有哪几层，改哪层就带上 ids 取完整内容和 hash，再 ${toolName(ARTIFACT_KIND, 'write')}（改、删带 ifMatch）；样子用 ${toolName(ARTIFACT_KIND, 'look')} 看。人圈的那块写 "area": { "item": "<条目>", "feather": 40 }，点会照批注填好。裁剪、摆平写 frame 那一份，写法见技能 image 的 references/crop.md。`,
    panelGuide: '写法见技能 image 的 references/tweak-panel.md',
    proposalHint: (toolName) => `人说不准数值、想自己调时，可以用 ${toolName(ARTIFACT_KIND, 'propose')} 给一块能调的面板：只能调已有的层，没有就先加一层，裁剪除外（写法见技能 image 的 references/tweak-panel.md）。`,
    agent: imageAgentOn(serve),
    asks: createAsks(IMAGE_ASKS),
    skill: 'image',
    dialsFirst: '没有能调的层就先加一层全是 0 的',

    // ---- 请后台算的 ----
    made: serve.made,
    copy: serve.copy,
    intake: serve.intake,
    convert: desk.convert,
    /** 有没有在算、要放进这一格的：清 made/ 之前问。 */
    busy: desk.busy,
    /** 模块在关：进程停掉。 */
    close: desk.close,
  });
}
