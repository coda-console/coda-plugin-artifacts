// 白板（.board.json）的格式适配器：缓冲层只经这里的接口处理格式（接口见 formats/index.mjs），不认识白板的字段。
// 文件与 db 文档的互转在 board-format.mjs（用 OA 的 board-core）；这里另管路径、校验、限额、合并和规整。
import { isDeepStrictEqual } from 'node:util';
import { adoptBoard, boardHeadTitle, boardText, parseBoardText } from '../board-format.mjs';
import { BufferError } from '../errors.mjs';
import { changedPaths } from '../changed-paths.mjs';
import { ARTIFACT_KIND } from '../protocols.mjs';
import { boardKit } from '../proposal/kits/board.mjs';
import { ANCHOR_KIND_LABELS, ELEMENT_ID_PATTERN, FLUSH_STYLE, MAX_ANCHOR_ITEMS, MAX_BOARD_ELEMENTS, MAX_SYNC_RECORD_BYTES, encodeCommentAnchor, encodeItemsAnchor, followedStickers, isBoxElement, normalizeCommentLabelText, normalizeElement, partCell, partText, textParts, toStoredElement, partLayer, drawingLayerName, elementLayers, layerDrawn, layerPart, areaAnchorFor, areaCommentLabel, commentAreaCover } from '../oa/board-core.mjs';
import { boardAgentOn } from './board-agent.mjs';
import { boardWorking } from './board-working.mjs';
import { fits, saidBefore } from '../text/anchor.mjs';
import { anchorIn, changeOf, drift } from '../text/drift.mjs';
import { oneLine } from '../text.mjs';
import { anchorMembers, anchorWhere, describeElement, elementForAgent, elementSummary, elementText, NAMED_ELEMENTS, normalizedElement, orderedIds, partOf } from './board-elements.mjs';
import { BOARD_TYPED } from './board-names.mjs';
import { isLocked, isPath, isPersisted, settled } from './board-paths.mjs';
import { boardThumb } from './board-thumb.mjs';

const META = 'board/meta';
const ELEMENTS = 'elements/';
const FOCUS_IDS = 40; // 焦点里眼前的、选中的元素最多各列这么多个
const BIG = 300; // 比较时字段值的 JSON 超过这么长就只给长度

/** 选中的是什么，一句话。认得出是哪一版时照「在哪」说，不然只有编号和原话。 */
function pickedWords({ ids, more = 0, part, quote, where }) {
  if (where) return where.replace(/^元素 /, '');
  const named = ids.slice(0, NAMED_ELEMENTS).join('、');
  const count = ids.length + more;
  if (quote !== undefined) return `${named} 里的「${quote}」`;
  const layer = partLayer(part ?? '');
  const inside = layer !== null ? ` 的「${drawingLayerName(layer) || layer}」这一层（${part}）` : partCell(part ?? '') ? ` 的一格（${part}）` : '';
  return `${named}${inside}${count > NAMED_ELEMENTS ? ` 等 ${count} 个` : ''}`;
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const elementId = (path) => (path.startsWith(ELEMENTS) ? path.slice(ELEMENTS.length) : null);
const isMeta = (meta) => isObject(meta) && Array.isArray(meta.order);
const isLockedElement = (data) => isObject(data) && data.locked === true;
const withoutLock = (data) => {
  if (!isObject(data)) return data;
  const { locked: _locked, ...rest } = data;
  return rest;
};
const arrowEnds = (element) => [element.from, element.to].filter((end) => typeof end === 'string');

// 一个元素写出再读回后的样子：只拿它（箭头再带上两端的元素）走一遍 serialize、parse，和写回整份文件时一样。
// 读不回来（OA 丢掉它）时为 undefined。
function storedForm(documents, path) {
  const data = documents.get(path);
  const mini = new Map([[path, data]]);
  if (data?.type === 'arrow') for (const end of arrowEnds(data)) if (documents.has(`${ELEMENTS}${end}`)) mini.set(`${ELEMENTS}${end}`, documents.get(`${ELEMENTS}${end}`));
  mini.set(META, { v: 1, title: '', order: [...mini.keys()].map(elementId) });
  try {
    return parseBoardText(boardText(mini)).documents.get(path);
  } catch {
    return undefined;
  }
}

const brief = (value) => {
  const text = JSON.stringify(value ?? null);
  return text.length > BIG ? `（${text.length} 字节，太长不列出）` : (value ?? null);
};
const fieldChanges = (before, after) => [...new Set([...Object.keys(before), ...Object.keys(after)])]
  .filter((field) => !isDeepStrictEqual(before[field], after[field]))
  .sort()
  .map((field) => ({ field, before: brief(before[field]), after: brief(after[field]) }));

/**
 * board/meta 两边都改了时逐字段三方合并，order 单独算：
 * - 其他字段（title 等）：只一边改了用改了的；两边改得不一样算冲突，用文件的。
 * - order：两边共有的元素，只一边调了先后就用那一边的先后，两边都调了（调得不一样）算冲突、用文件的；
 *   再去掉任何一边删掉的，补上任何一边新加的（插到它在那一边顺序里前一个还在的元素之后）。
 * 任何一方不是正常的 meta 时回答 null（整个按冲突处理，用文件的）。
 */
function mergeMeta(base, mine, theirs) {
  if (!isMeta(base) || !isMeta(mine) || !isMeta(theirs)) return null;
  const meta = {};
  let conflict = false;
  for (const key of new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])) {
    if (key === 'order') continue;
    const mineChanged = !isDeepStrictEqual(mine[key], base[key]);
    const theirsChanged = !isDeepStrictEqual(theirs[key], base[key]);
    if (mineChanged && theirsChanged && !isDeepStrictEqual(mine[key], theirs[key])) conflict = true;
    const value = mineChanged && !theirsChanged ? mine[key] : theirs[key];
    if (value !== undefined) meta[key] = value;
  }
  const inBase = new Set(base.order);
  const inMine = new Set(mine.order);
  const inTheirs = new Set(theirs.order);
  const shared = new Set(base.order.filter((id) => inMine.has(id) && inTheirs.has(id)));
  const sequence = (order) => order.filter((id) => shared.has(id));
  const mineMoved = !isDeepStrictEqual(sequence(mine.order), sequence(base.order));
  const theirsMoved = !isDeepStrictEqual(sequence(theirs.order), sequence(base.order));
  if (mineMoved && theirsMoved && !isDeepStrictEqual(sequence(mine.order), sequence(theirs.order))) conflict = true;
  const order = (mineMoved && !theirsMoved ? mine.order : theirs.order).filter((id) => !inBase.has(id) || shared.has(id));
  for (const side of [mine.order, theirs.order]) {
    side.forEach((id, index) => {
      if (inBase.has(id) || order.includes(id)) return;
      const before = side.slice(0, index).findLast((other) => order.includes(other));
      order.splice(before === undefined ? 0 : order.indexOf(before) + 1, 0, id);
    });
  }
  meta.order = order;
  return { meta, conflict };
}

/**
 * 视图（人）写 board/meta 时合并 order：视图给的顺序 `incoming` 和模块现在的顺序 `current`。
 * - 双方都知道的、视图新加的：按视图给的顺序；
 * - 已经不在的（`exists` 为假）：去掉；
 * - 模块里有、视图不知道的（别人并发新加的）：留在原来的相对位置，插到它在模块顺序里前一个还在的之后。
 */
export function mergeOrder(current, incoming, exists) {
  const order = [...new Set(incoming)].filter(exists);
  const listed = new Set(order);
  current.forEach((id, index) => {
    if (listed.has(id) || incoming.includes(id) || !exists(id)) return;
    const before = current.slice(0, index).findLast((other) => listed.has(other));
    order.splice(before === undefined ? 0 : order.indexOf(before) + 1, 0, id);
    listed.add(id);
  });
  return order;
}

// 一版白板交给 agent 看的样子（元素经 elementForAgent，图片的 data URL 换成摘要）。
const forAgent = (documents) => new Map([...documents].map(([path, data]) => [path, path.startsWith(ELEMENTS) ? elementForAgent(data) : data]));

/** 两版（路径 → 文档，只含进文件的文档）的差别：{ added: [id], removed: [id], changed: [{ id, fields: [{ field, before, after }] }], meta: { fields } | null }。 */
function diffBoards(before, after) {
  const result = { added: [], removed: [], changed: [], meta: null };
  for (const path of changedPaths(before, after)) {
    const old = before.get(path) ?? null;
    const now = after.get(path) ?? null;
    if (path === META) result.meta = { fields: fieldChanges(old ?? {}, now ?? {}) };
    else if (old === null) result.added.push(elementId(path));
    else if (now === null) result.removed.push(elementId(path));
    else result.changed.push({ id: elementId(path), fields: fieldChanges(old, now) });
  }
  return result;
}

/**
 * 指着插图里的一层：`<元素编号>/layers/<层的编号>`，编号照地址里的写法、照原样写都认，先照地址的写法认。不是这种写法回答 undefined；
 * 没有这一层回答 missing；几层同一个编号、认不出是哪层的，按整张图。
 */
function layerSpot(asked, documents) {
  const [, id, rest] = /^([^/]+)\/layers\/([^]+)$/.exec(asked) ?? [];
  if (id === undefined) return undefined;
  const data = ELEMENT_ID_PATTERN.test(id) ? documents.get(`${ELEMENTS}${id}`) : undefined;
  const layers = (data && elementLayers(normalizedElement(id, data))?.layers) || [];
  const name = [partLayer(`layers/${rest}`), rest].find((one) => layers.some((layer) => layer.id === one));
  const same = layers.filter((layer) => layer.id === name).length;
  if (same === 0) return { missing: [asked] };
  const spot = boardFormat.anchorFor([id], documents);
  const part = same === 1 ? layerPart(name) : null;
  return part === null ? spot : { ...spot, label: `${ANCHOR_KIND_LABELS.image} · ${drawingLayerName(name)}`, location: { ...spot.location, part } };
}

/** 指着的那一处改之前、之后画出来的字（插图里的一层：它自己的那段图）；没有这一处了是 null。 */
const wordsIn = ({ id, part }, { before, after }) =>
  [before, after].map((data) => (data ? (partLayer(part) === null ? partText : layerDrawn)(normalizedElement(id, data), part) : null));
/** 锚跟着这一处的字走一步。删掉的行、元素又回来了（改之前没有）：原样还在原处的不动。 */
const step = (anchor, old, now, by) => (old === null && fits(now, anchor) ? { anchor, touched: true } : drift(anchor, changeOf(old ?? '', now, by)));

export const boardFormat = Object.freeze({
  /** 「我在改这儿」的框归哪些东西（board-working.mjs）。 */
  working: boardWorking,
  name: 'board',
  faceBytes: () => ({ limit: 4 * 1024 ** 2 }),
  async face({ text }) {
    const data = boardThumb(text);
    if (!data) throw new BufferError('bad_file', '白板读不成');
    return { data, cut: false };
  },
  extensions: ['.board.json'],
  typed: BOARD_TYPED,
  home: {
    headBytes: 64 * 1024,
    titleOf: boardHeadTitle,
    thumb: boardThumb,
    blank: (title) => boardText(new Map([[META, { v: 1, title, order: [] }]])),
    adopt: { extensions: ['.json'], read: adoptBoard },
  },
  labels: { file: '白板', entity: '元素', persistedPaths: 'board/meta、elements/<id>', at: '元素编号', atMany: '编号' },
  limits: { entities: MAX_BOARD_ELEMENTS, documentBytes: MAX_SYNC_RECORD_BYTES },
  /** 助手的 read、write、look（board-agent.mjs）。 */
  agent: boardAgentOn({ documentBytes: MAX_SYNC_RECORD_BYTES }),
  /** 给方案的现成算法（docs/runtime.md 第 4.2 节）：一个自成一体的函数，视图把它的源码送进跑方案的 Worker。 */
  kit: boardKit,
  /** 面板的写法在哪：propose 收到写错的面板时接在原因后面。 */
  panelGuide: '写法见技能 board 的 references/tweak-panel.md',

  /** 合法的文档路径（含只在内存里的 board/inks、board/timer、board/claim-*）。和 isPersisted、isLocked、settled 一起写在 board-paths.mjs，视图用同一份。 */
  isPath,
  /** 进文件的文档（board/meta、elements/<id>）；别的只在内存里。 */
  isPersisted,
  /** 能放进隔离框跑的网页：网页卡片。去掉边距，和视图画替身时用的同一句。 */
  page: { path: (card) => (card === undefined ? null : `${ELEMENTS}${card}`), text: (document) => (document.type === 'html' && typeof document.html === 'string' ? document.html : null), style: FLUSH_STYLE },
  /** 计入限额的实体（元素）编号；别的路径为 null。 */
  entityId: elementId,
  countEntities: (documents) => [...documents.keys()].filter((path) => elementId(path) !== null).length,

  /** 软锁（元素的 locked: true，只在助手的写入和恢复时核对）：这个文档现在锁着吗；board/meta 和别的路径没有锁。 */
  isLocked,
  /** 同一个意思的几种写法归成一种，只用来比较（applyWrites 判断改没改）。 */
  settled,
  /** 去掉锁的标记之后的文档：两个值只差 locked，就是纯粹的加锁、解锁。 */
  withoutLock,
  /**
   * 这两个值只差贴纸跟着宿主走带出来的几项（x、y、on）和锁的标记：不算改了锁着的元素。
   * 只拿来看规整后的值：这一批没写到的贴纸只有跟随会改它，写到的先按不带跟随的样子核过。
   */
  followsOnly(before, after) {
    if (before?.type !== 'sticker' || after?.type !== 'sticker') return false;
    const rest = ({ x: _x, y: _y, on: _on, locked: _locked, ...others }) => others;
    return isDeepStrictEqual(rest(before), rest(after));
  },
  /** 教助手怎么解锁，写进 locked 错误的说明里。 */
  unlockHint: '用一次只改 locked 的写入解锁（update，patch 写 {"locked": false}，带读到的 ifMatch），下一次调用再改',

  /** 文件文本 → { documents, context }；读不了抛 bad_file。context 原样交回 serialize（白板是文件里的 url）。 */
  parse(text) {
    const { documents, url } = parseBoardText(text);
    return { documents, context: { url } };
  },
  serialize: (documents, context) => boardText(documents, context?.url),

  /** 文档能不能写进来：不能时回答原因。OA 读不了的元素写回时会被丢掉，不收（箭头连不上的另算，见 normalize）。 */
  validate(path, data) {
    const id = elementId(path);
    if (id === null) return undefined;
    const element = normalizeElement({ ...data, id });
    if (element === undefined) return `${path}：不是 OA 能读的元素`;
    if (element.type === 'image' && Buffer.byteLength(JSON.stringify(toStoredElement(element))) > MAX_SYNC_RECORD_BYTES) {
      return `${path}：图片规整后单元素 JSON 超过 ${MAX_SYNC_RECORD_BYTES} 字节，请缩小图片`;
    }
    return undefined;
  },

  /** 采纳面板的提交不收的改动，回答原因：白板标题改了，撤销退不回来（编辑器的撤销步骤只装元素和先后）。 */
  refusesProposal(path, before, after) {
    if (path !== META || (before?.title ?? '') === (after?.title ?? '')) return undefined;
    return `${path}：面板改不了白板标题（title）：采纳后撤销退不回来`;
  },

  /** 外部改动与内存两边都改了同一文档时的三方合并：回答 { value, conflict }，合不了回答 null（以文件为准并记冲突）。 */
  merge(path, base, mine, theirs) {
    if (path !== META) return null;
    const merged = mergeMeta(base, mine, theirs);
    return merged && { value: merged.meta, conflict: merged.conflict };
  },

  /** 版本列表上一条的摘要，并进那一条：changes（[{ path, op }]，只含进文件的文档）→ { elements: { count, ids }, meta（改没改 board/meta） }。 */
  summarize(changes) {
    const ids = changes.map(({ path }) => elementId(path)).filter((id) => id !== null);
    return { elements: { count: ids.length, ids }, meta: changes.some(({ path }) => path === META) };
  },

  /** 批注列表里这一条锚着什么：元素编号；指着字、指着格子的另有部件地址、那几个字、原话（改过了才有）、是否改掉了。 */
  anchorSummary(thread) {
    const ids = anchorMembers(thread) ?? (Array.isArray(thread.location?.ids) ? thread.location.ids : []);
    const pointed = partOf(thread.location);
    if (!pointed) return { ids };
    const { part, anchor } = pointed;
    if (!anchor) return { ids, part };
    const said = anchor.tail === undefined ? saidBefore(anchor, anchor.quote) : null;
    return { ids, part, quote: oneLine(anchor.quote, 80), ...(said === null ? {} : { said: oneLine(said, 80) }), ...(anchor.lost ? { lost: true } : {}) };
  },

  /** 写的人说的「换了哪几处」（text/spans.mjs）是哪两份字之间的：这一样东西里只有一处的字变了（一张便利贴、一格）时，是那一处画出来的字；不止一处回答 null。 */
  wordsChanged(path, before, after) {
    const id = elementId(path);
    if (id === null || !before || !after) return null;
    const [old, now] = [normalizedElement(id, before), normalizedElement(id, after)];
    const pairs = textParts(now).map((part) => [partText(old, part), partText(now, part)]).filter(([was, is]) => was !== null && was !== is);
    return pairs.length === 1 ? pairs[0] : null;
  },

  /** 这一条批注指着的东西会不会挪：指着几个字、一格的才会。 */
  tracksAnchor: (location) => partOf(location) !== null,

  /**
   * 这一版改动（`before`、`after` 是那个元素文档改前改后，没有为 null）碰没碰到批注指着的那几个字或那一格，以及跟到这一版之后的位置。
   * 指着整样元素的回答 undefined：按文档判断。
   */
  anchorTouched(location, before, after, by) {
    const pointed = partOf(location);
    if (!pointed) return undefined;
    const [old, now] = wordsIn(pointed, { before, after });
    if (!pointed.anchor) return { touched: old !== now, location };
    if (now === null) return { touched: old !== null, location };
    const { anchor, touched } = step(pointed.anchor, old, now, by);
    return { touched, location: { ...location, text: anchor } };
  },

  /** 位置换成照元素这时候的字记的：本来就是的、指着整样东西的原样回来，认不出回答 null。 */
  anchorIn(location, data) {
    const pointed = partOf(location);
    const text = pointed?.anchor && anchorIn(wordsIn(pointed, { after: data })[1] ?? '', pointed.anchor);
    return !pointed?.anchor || text === pointed.anchor ? location : text && { ...location, text };
  },

  anchorText(location, data) {
    const pointed = partOf(location);
    return pointed?.anchor && data ? partText(normalizedElement(pointed.id, data), pointed.part) : null;
  },
  /** 这一批改动之后，指着几个字的批注位置该记成什么样（`changes`：[{ path, before, after, s?, actor? }]）；不用动回答 null。 */
  followAnchor(location, changes) {
    const pointed = partOf(location);
    if (!pointed?.anchor) return null;
    const change = changes.find((one) => one.path === `${ELEMENTS}${pointed.id}`);
    if (!change) return null;
    const [old, now] = wordsIn(pointed, change);
    if (now === null) return null; // 整段没了（行、列、元素删了）不记：撤销回来照原样认
    const { anchor } = step(pointed.anchor, old, now, change);
    return anchor === pointed.anchor ? null : { ...location, text: anchor };
  },

  /** 读某一版给 agent 的内容（artifact@1 的 version）：documents 是那一版的（路径 → 文档）。full：整块（board/meta 和元素原文）；否则标题和元素摘要。 */
  versionForAgent(documents, { full }) {
    const data = (path) => documents.get(path);
    const ids = orderedIds([...documents.keys()], data);
    if (full) return { meta: data(META) ?? null, elements: ids.map((id) => ({ id, data: elementForAgent(data(`${ELEMENTS}${id}`)) })) };
    return { title: data(META)?.title ?? '', elements: ids.map((id) => elementSummary(id, data(`${ELEMENTS}${id}`))) };
  },

  /**
   * 两版给 agent 的比较（artifact@1 的 compare）：{ added: [元素摘要], removed: [元素摘要], changed: [{ id, type, fields }], meta }。
   * 字段的前后值在两版交给 agent 的样子上比（图片的 src 是摘要）。
   */
  compareForAgent(before, after) {
    const { added, removed, changed, meta } = diffBoards(forAgent(before), forAgent(after));
    const brief = (documents) => (id) => elementSummary(id, documents.get(`${ELEMENTS}${id}`));
    return {
      added: added.map(brief(after)),
      removed: removed.map(brief(before)),
      changed: changed.map(({ id, fields }) => ({ id, type: normalizedElement(id, after.get(`${ELEMENTS}${id}`)).type, fields })),
      meta,
    };
  },

  /** 批注锚点指向哪里（知会里「锚点：」后面的第一段）：documents 是现在的全部文档（路径 → 文档）。 */
  describeAnchor(thread, documents) {
    const elements = new Map([...documents].filter(([path]) => elementId(path) !== null).map(([path, data]) => [elementId(path), normalizedElement(elementId(path), data)]));
    return anchorWhere(thread, elements);
  },

  /**
   * 批注锚着的文档路径（改动告知的锚点提示用）：线程 location.ids 里的元素（elements/<id>）。
   * 锚点是整块白板、或一处位置（没有元素编号）时没有具体的文档，回答 []。区域按「现在碰到哪些元素」算出的元素不算：锚点提示只看人当初锚在了哪些元素上。
   */
  anchorPaths(thread) {
    const ids = anchorMembers(thread) ?? thread.location?.ids;
    return Array.isArray(ids) ? [...new Set(ids.filter((id) => typeof id === 'string' && ELEMENT_ID_PATTERN.test(id)))].map((id) => `${ELEMENTS}${id}`) : [];
  },

  /**
   * 助手给一块面板、要在元素上新开批注时的锚点：{ anchor, label, location }；有不存在的元素回答 { missing: [编号] }。
   * 一个元素：图钉钉在它的右上角（箭头没有自己的位置，钉在中间）。几个元素：和人选中几样说一句是同一个形状（锚点串带全部编号，
   * location.picked），图钉在它们围成的区域上，删掉其中几个还锚着剩下的。location.ids 带上全部元素：锚点提示和知会里的描述读它。
   * 只给一个、写成 `<元素>/layers/<层>` 的：指着图里的那一层（见 layerSpot）。
   */
  /** 一块空地 { x, y, w, h } 上的批注锚，写法同画面上拖出来的区域批注。 */
  anchorForArea({ x, y, w, h }, documents) {
    const elements = [...documents].filter(([path]) => elementId(path) !== null).map(([path, data]) => normalizedElement(elementId(path), data));
    const cover = commentAreaCover({ x, y, w, h }, elements);
    return {
      anchor: encodeCommentAnchor(areaAnchorFor({ x, y, w, h }, 1, cover)),
      label: areaCommentLabel(cover, '区域'),
      location: { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h), ids: cover.items.slice(0, 50).map((element) => element.id) },
    };
  },

  anchorFor(asked, documents) {
    const layer = asked.length === 1 ? layerSpot(asked[0], documents) : undefined;
    if (layer !== undefined) return layer;
    const missing = asked.filter((id) => !ELEMENT_ID_PATTERN.test(id) || !documents.has(`${ELEMENTS}${id}`));
    if (missing.length > 0) return { missing };
    const ids = [...new Set(asked)];
    const elements = ids.map((id) => normalizedElement(id, documents.get(`${ELEMENTS}${id}`)));
    const placed = (element) => Number.isFinite(element.x) && Number.isFinite(element.y);
    // 头一个钉得住旧版本的图钉：有自己位置的排在箭头前面。
    const first = elements.find(placed) ?? elements[0];
    const text = normalizeCommentLabelText(elementText(first), 32);
    const label = `${ANCHOR_KIND_LABELS[first.type]}${text ? ` "${text}"` : ''}${ids.length > 1 ? ` 等 ${ids.length} 个` : ''}`;
    if (ids.length === 1 || ids.length > MAX_ANCHOR_ITEMS) {
      return {
        anchor: encodeCommentAnchor({ kind: 'item', id: first.id, fx: placed(first) ? 1 : 0.5, fy: placed(first) ? 0 : 0.5 }),
        label,
        location: { ...(placed(first) ? { x: Math.round(first.x + (first.w ?? 0)), y: Math.round(first.y) } : {}), ids },
      };
    }
    const members = [first.id, ...ids.filter((id) => id !== first.id)];
    const boxed = elements.filter(placed);
    return {
      anchor: encodeItemsAnchor(members),
      label,
      location: {
        ...(boxed.length ? { x: Math.round(Math.min(...boxed.map((element) => element.x))), y: Math.round(Math.min(...boxed.map((element) => element.y))) } : {}),
        ids: members,
        picked: true,
      },
    };
  },

  /**
   * 人的焦点：`seeing` 是 { x, y, w, h, zoom, ids（眼前的元素）}，`selected` 是选中的东西，样子同批注的 location（{ ids, part?, text? }）。
   * 编号太多时画面只报前一截，另带 `total`：一共几个。
   */
  focusForAgent({ seeing, selected }, documents) {
    const answer = {};
    const known = (ids) => [...new Set(Array.isArray(ids) ? ids.filter((id) => typeof id === 'string' && ELEMENT_ID_PATTERN.test(id)) : [])];
    const listed = (ids, total) => {
      const told = ids.slice(0, FOCUS_IDS); // 画面报来的可能已经不到这么多
      const more = Math.max(Number.isInteger(total) ? total : 0, ids.length) - told.length;
      return { ids: told, ...(more > 0 ? { more } : {}) };
    };
    const { x, y, w, h, zoom } = seeing ?? {};
    if ([x, y, w, h, zoom].every(Number.isFinite) && w > 0 && h > 0 && zoom > 0) {
      answer.seeing = { x, y, w, h, zoom, ...listed(known(seeing.ids), seeing.total) };
    }
    const ids = known(selected?.ids);
    if (ids.length > 0) {
      const location = { ids, total: selected.total, ...(typeof selected.part === 'string' ? { part: selected.part, text: selected.text } : {}) };
      const thread = { anchor: null, location };
      answer.selected = { ...this.anchorSummary(thread), ...listed(ids, selected.total), ...(documents ? { where: this.describeAnchor(thread, documents) } : {}) };
    }
    return answer;
  },

  /** 人发批注给助手那一刻正看着哪里，来信里的一句，从 focusForAgent 的答案写出来；`stage`：第几版、是不是旧版本（通用代码给）。眼前有哪些元素不列。 */
  sightForAgent({ seeing, selected }, stage) {
    if (!seeing) return undefined;
    const { x, y, w, h, zoom } = seeing;
    return `x=${Math.round(x)}, y=${Math.round(y)}, w=${Math.round(w)}, h=${Math.round(h)} 这一片，缩放 ${Math.round(zoom * 100) / 100}${stage}；${selected ? `选中了 ${pickedWords(selected)}` : '没有选中元素'}`;
  },

  /** 批注的来信里，这种格式收方案（有 kit）时多的一句：告诉助手可以给面板。 */
  proposalHint: (toolName) => `人说不准数值、想自己调时，可以用 ${toolName(ARTIFACT_KIND, 'propose')} 给一块能调的面板（写法见技能 board 的 references/tweak-panel.md）。`,

  /** 知会（批注、提问）的最后一行：建议 agent 用哪些工具改这类文件。改元素前先带上 ids 取完整内容（read 的摘要会截断文字），再带 ifMatch 写。 */
  // 知会里按工具名教 agent 改白板（协议 ARTIFACT_KIND，tools.mjs）；工具名由适配层给（host.toolName），见 formats/index.mjs 的 editHintOf。
  editHint: (toolName) => `要改白板：改元素前先用 ${toolName(ARTIFACT_KIND, 'read')} 带上 ids 取完整内容和 hash（摘要里的文字是截断的），再 ${toolName(ARTIFACT_KIND, 'write')}，改、删已有元素时带 ifMatch。`,

  /**
   * 视图（人）的写不带 ifMatch，按字段合并、后写的赢；写 board/meta 时 order 和模块现在的合并（mergeOrder），
   * 免得别人刚加的元素因为人调了层级而丢出顺序。`exists(path)`：这一批写完后文档在不在。
   */
  mergeIncoming(path, current, incoming, exists) {
    if (path !== META || !isMeta(current) || !isMeta(incoming) || isDeepStrictEqual(current.order, incoming.order)) return incoming;
    return { ...incoming, order: mergeOrder(current.order, incoming.order, (id) => exists(`${ELEMENTS}${id}`)) };
  },

  /**
   * 让内存和写出的文件一致：回答要一并改掉的文档（路径 → 新值，null 为删掉）。`documents`：这一批写完后的全部文档（Map），
   * `touched`：这一批写到的路径。
   * - 写到的元素：换成写出再读回后的样子（OA 规整时会补默认字段、改写图片地址等）；
   * - 端点不在（或不是盒子，OA 的 isBoxElement）的箭头：OA 写文件时丢掉，这里一起删；
   * - 贴纸跟着宿主走（OA 的 followStickerHosts）：只管这一批写到了宿主的那些，和这一批挪了（x、y、on 和写之前 `before`
   *   不一样；不给 before 时写到就算）的那些。载入和合并外部改动时 `touched` 为空，不为这个改文件。
   *   `place`（助手的写和采纳面板）时，这一批新建、没写 on 的贴纸照放贴纸时的找法记上贴着谁。
   *   模块量不了字，贴纸放在、挪到文字、长便签、表格上时认宿主按估算的尺寸，可能和页面不一样。
   *   `follow: false` 时不做贴纸这一步：查锁要看这一批自己写的是什么（buffer.mjs 的 checkDirectLocks）。
   * - board/meta：和元素一样换成写出再读回后的样子（title、order 等），整份白板走一遍 serialize、parse 取读回的 meta。
   *   写到了它、它不在或不是正常的 meta、或 order 不是文件里的样子（不在的元素没去掉、没列的没补上）时才算，
   *   只挪元素的批不必整份往返。文件里元素的先后：按 order，去掉不在的、去重，没列进去的按编号排在后面。
   *   超过元素上限时 order 不取读回的（会被截短），用这样算出的。
   */
  normalize(documents, touched = [], before = new Map(), { follow = true, place = false } = {}) {
    const changes = new Map();
    for (const path of touched) {
      const data = documents.get(path);
      if (elementId(path) === null || data === undefined) continue;
      const stored = storedForm(documents, path);
      if (stored !== undefined && !isDeepStrictEqual(stored, data)) changes.set(path, stored);
    }
    const boxes = new Set();
    for (const [path, data] of documents) if (elementId(path) !== null && isBoxElement(changes.get(path) ?? data)) boxes.add(elementId(path));
    for (const [path, data] of documents) {
      if (elementId(path) === null || data?.type !== 'arrow') continue;
      if (!arrowEnds(changes.get(path) ?? data).every((end) => boxes.has(end))) changes.set(path, null);
    }
    if (follow && touched.length > 0 && [...documents.values()].some((data) => data?.type === 'sticker' && (place || Array.isArray(data.on)))) {
      const board = new Map(documents);
      for (const [path, data] of changes) data === null ? board.delete(path) : board.set(path, data);
      for (const [path, data] of followedStickers(board, before, touched, { place })) {
        const stored = storedForm(board.set(path, data), path);
        if (stored !== undefined && !isDeepStrictEqual(stored, documents.get(path))) changes.set(path, stored);
      }
    }
    const meta = documents.get(META);
    const exists = (id) => typeof id === 'string' && documents.has(`${ELEMENTS}${id}`) && changes.get(`${ELEMENTS}${id}`) !== null;
    const order = [...new Set(isMeta(meta) ? meta.order : [])].filter(exists);
    const listed = new Set(order);
    order.push(...[...documents.keys()].map(elementId).filter((id) => id !== null && !listed.has(id) && exists(id)).sort());
    if (touched.includes(META) || !isMeta(meta) || !isDeepStrictEqual(order, meta.order)) {
      const board = new Map(documents);
      for (const [path, data] of changes) data === null ? board.delete(path) : board.set(path, data);
      // 交给 OA 的是规整后的 order：OA 先截前 800 项再去掉不在的，原样交过去，前面不在的编号会把后面的挤出顺序。
      board.set(META, { ...meta, order });
      const stored = parseBoardText(boardText(board)).documents.get(META);
      // 超过元素上限（外部合并造成，写回暂停）时 OA 生成文件只留前面的元素，读回的 order 跟着截短：order 用上面不截短的。
      if (order.length > MAX_BOARD_ELEMENTS) stored.order = order;
      if (!isDeepStrictEqual(stored, meta)) changes.set(META, stored);
    }
    return changes;
  },
});
