// 白板里的一处：读出来（readPlace）、跟着改动走一步（follow）、叫什么（tell）。三件的意思见 formats/index.mjs，地址的写法见 lib/place.mjs。
//
// 一处的路径：elements/<编号>（整样东西），后面接 text（它上面的字）、rows/<行>/<列>（一格）、layers/<层的编号>（插图的一层）；字、一格后面许接 [起:止]。
// 空地：路径空着，只有一个方括号，[x,y] 是一点，[x,y,宽,高] 是一块；什么都没有是整块白板。
// 批注线程上的 location：{ ids, part?, text? }，几样一起的带 picked；空地是 { x, y } 或 { x, y, w, h, ids }；整块是 {}。
import { isDeepStrictEqual } from 'node:util';
import { BufferError } from '../errors.mjs';
import { ANCHOR_KIND_LABELS, ELEMENT_ID_PATTERN, MAX_ANCHOR_ITEMS, areaAnchorFor, areaCommentLabel, cellName, commentAreaCover, drawingLayerName, elementLayers, encodeCommentAnchor, encodeItemsAnchor, layerDrawn, layerPart, normalizeCommentLabelText, partCell, partLayer, partText } from '../oa/board-core.mjs';
import { boxBlock, boxIn, inVersion, oneBlock, pointBlock, pointIn, spanBlock, spanIn } from '../place.mjs';
import { fits, makeAnchor, repeated, saidBefore, saying } from '../text/anchor.mjs';
import { anchorIn, changeOf, drift, placeOf } from '../text/drift.mjs';
import { oneLine } from '../text.mjs';
import { elementText, normalizedElement, partOf } from './board-elements.mjs';

const ELEMENTS = 'elements/';
const WHOLE = '整块白板';
const invalid = (message) => new BufferError('invalid', message);
const absent = (message) => new BufferError('not_found', message);
const elementIn = (documents, id) => (ELEMENT_ID_PATTERN.test(id) && documents.has(`${ELEMENTS}${id}`) ? normalizedElement(id, documents.get(`${ELEMENTS}${id}`)) : undefined);
const idsOf = (location) => (Array.isArray(location?.ids) ? [...new Set(location.ids.filter((id) => typeof id === 'string' && ELEMENT_ID_PATTERN.test(id)))] : []);
const isArea = ({ x, y, w, h } = {}) => [x, y, w, h].every(Number.isFinite) && w > 0 && h > 0;

// ---- 批注线程上的 { anchor, label, location } ----

/**
 * 指着几样整的：一样钉在它的右上角（箭头没有自己的位置，钉在中间）；几样和人选中几样说一句是同一个形状（锚点串带全部编号，location.picked），
 * 图钉在它们围成的区域上，删掉其中几样还锚着剩下的。有不在的回答 { missing: [编号] }。
 */
export function itemsSpot(asked, documents) {
  const missing = asked.filter((id) => !elementIn(documents, id));
  if (missing.length > 0) return { missing };
  const ids = [...new Set(asked)];
  const elements = ids.map((id) => elementIn(documents, id));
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
}

/** 一块空地，写法同画面上拖出来的区域批注。 */
export function areaSpot({ x, y, w, h }, documents) {
  const elements = [...documents].filter(([path]) => path.startsWith(ELEMENTS)).map(([path, data]) => normalizedElement(path.slice(ELEMENTS.length), data));
  const cover = commentAreaCover({ x, y, w, h }, elements);
  return {
    anchor: encodeCommentAnchor(areaAnchorFor({ x, y, w, h }, 1, cover)),
    label: areaCommentLabel(cover, '区域'),
    location: { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h), ids: cover.items.slice(0, 50).map((element) => element.id) },
  };
}
const pointSpot = ({ x, y }) => ({ anchor: encodeCommentAnchor({ kind: 'board', x, y }), label: '白板', location: { x: Math.round(x), y: Math.round(y) } });

/** 插图里编号是 `asked` 之一的一层，先认排前面的；几层同一个编号、认不出是哪层的，按整张图。没有这一层回答 null。 */
export function layerSpot(id, asked, documents) {
  const layers = elementLayers(elementIn(documents, id))?.layers ?? [];
  const name = asked.find((one) => layers.some((layer) => layer.id === one));
  if (name === undefined) return null;
  const spot = itemsSpot([id], documents);
  const part = layers.filter((layer) => layer.id === name).length === 1 ? layerPart(name) : null;
  return part === null ? spot : { ...spot, label: `${ANCHOR_KIND_LABELS.image} · ${drawingLayerName(name)}`, location: { ...spot.location, part } };
}

/** 指着字、指着格子的标题，和画面上写的一样（whiteboard-editor 的 part-label.ts）。 */
function partLabel(element, part, words) {
  const cell = partCell(part);
  const name = normalizeCommentLabelText(cell ? elementText(element) : partText(element, part) ?? '', words === null ? 16 : 6);
  const head = `${ANCHOR_KIND_LABELS[element.type]}${name ? `「${name}」` : ''}`;
  return `${head}${cell ? `的「${cellName(element, cell.row, cell.column)}」` : ''}${words === null ? '' : `里的「${normalizeCommentLabelText(words, 24)}」`}`;
}
function partSpot(element, part, text, documents) {
  const at = text && placeOf(partText(element, part), text);
  const words = at ? partText(element, part).slice(at.start, at.end) : text?.quote ?? null;
  const spot = itemsSpot([element.id], documents);
  return { ...spot, label: partLabel(element, part, words), location: { ...spot.location, part, ...(text ? { text } : {}) } };
}

// ---- 读出 ----

/** 地址里写着的一处。 */
function written({ path, blocks, words, v }, documents) {
  const bare = blocks.length === 0 && words === undefined;
  if (path.length === 0) {
    if (bare) return { anchor: '', label: WHOLE, location: {} };
    const block = oneBlock(blocks) ?? '';
    if (words !== undefined) throw invalid(`${block ? '空地上的一点、一块' : WHOLE}不带原话`);
    const [point, box] = [pointIn(block), boxIn(block)];
    if (!point && !box) throw invalid('空地上写 [x,y] 是一点，[x,y,宽,高] 是一块（宽高大于 0）');
    return point ? pointSpot(point) : areaSpot(box, documents);
  }
  const [kind, id = '', ...rest] = path;
  const element = kind === 'elements' ? elementIn(documents, id) : undefined;
  if (!element) throw absent(`${inVersion(v)}里没有 ${path.slice(0, 2).join('/')}`);
  if (rest.length === 0) {
    if (!bare) throw invalid(`整样东西不带方括号和原话。指上面的字写 ${ELEMENTS}${id}/text[起:止]「原话」`);
    return itemsSpot([id], documents);
  }
  const missing = absent(`${inVersion(v)}里没有 ${path.join('/')}`);
  if (rest[0] === 'layers' && rest.length === 2) {
    if (!bare) throw invalid('插图的一层不带方括号和原话');
    const spot = layerSpot(id, [rest[1]], documents);
    if (!spot) throw missing;
    return spot;
  }
  const part = rest.join('/');
  const text = part === 'text' || partCell(part) ? partText(element, part) : null;
  if (text === null) throw missing;
  // 只写到「它上面的字」、没写哪几个：就是全部的字。一格是一处，不用写字。
  const span = spanIn(text, { blocks, words, v }) ?? (part === 'text' ? { start: 0, end: text.length } : null);
  if (span?.end === 0) throw absent(`${inVersion(v)}里 ${ELEMENTS}${id} 上没有字`);
  if (!span) return partSpot(element, part, null, documents);
  const anchor = makeAnchor(text, span.start, span.end); // 半个表情的，它补全了
  return partSpot(element, part, saying(anchor, text.slice(anchor.start, anchor.start + (anchor.length ?? anchor.quote.length))), documents);
}

/** 手写的：四个数是一块空地；`<编号>/layers/<层>` 是插图的一层，层的编号照地址的写法、照原样写都认；别的是元素编号。 */
function shorthand(short, documents) {
  if (Array.isArray(short)) {
    const box = short.length === 4 && short.every(Number.isFinite) ? boxIn(short.join(',')) : null;
    if (!box) throw invalid('at 给数字是圈一块空地 [x,y,宽,高]（宽高大于 0）');
    return areaSpot(box, documents);
  }
  const [, id, rest] = /^([^/]+)\/layers\/([^]+)$/.exec(short) ?? [];
  const spot = id === undefined ? itemsSpot([short], documents) : layerSpot(id, [partLayer(`layers/${rest}`), rest], documents);
  if (!spot || spot.missing) throw absent(`没有这样东西：${oneLine(short, 80)}。写元素编号，或照抄给过的地址`);
  return spot;
}

/** 已经认得的一处，照 `documents` 配上锚点串和标题。 */
function known(location, documents) {
  if (isArea(location)) return areaSpot(location, documents);
  const ids = idsOf(location);
  if (ids.length === 0) return Number.isFinite(location.x) && Number.isFinite(location.y) ? pointSpot(location) : { anchor: '', label: WHOLE, location: {} };
  const spot = itemsSpot(ids, documents);
  if (spot.missing) throw absent(`没有这几样：${spot.missing.map((id) => `${ELEMENTS}${id}`).join('、')}`);
  const pointed = partOf(location);
  if (!pointed) return spot;
  const element = elementIn(documents, pointed.id);
  const layer = partLayer(pointed.part);
  const made = layer !== null ? layerSpot(pointed.id, [layer], documents) : partText(element, pointed.part) === null ? null : partSpot(element, pointed.part, pointed.anchor, documents);
  if (!made) throw absent(`没有 ${ELEMENTS}${pointed.id}/${pointed.part}`);
  return made;
}

function readPlace(list, documents) {
  const spots = list.map((one) => (one.location ? known(one.location, documents) : one.short !== undefined ? shorthand(one.short, documents) : written(one, documents)));
  if (spots.length === 1) return spots[0];
  if (!spots.every(({ location }) => location.ids && !isArea(location) && location.part === undefined)) throw invalid('几个字、一格、一层、一块空地一次只能给一个；几样整的东西才能一起给');
  return itemsSpot(spots.flatMap(({ location }) => location.ids), documents);
}

// ---- 跟一步 ----

/** 指着的那一处画出来的字（插图里的一层：它自己的那段图）；没有这一处了是 null。`data` 是元素的文档，没有为 null。 */
export const wordsAt = ({ id, part }, data) => (data ? (partLayer(part) === null ? partText : layerDrawn)(normalizedElement(id, data), part) : null);
/** 锚跟着这一处的字走一步。删掉的行、元素又回来了（改之前没有）：原样还在原处的不动。 */
export const step = (anchor, old, now, by) => (old === null && fits(now, anchor) ? { anchor, touched: true } : drift(anchor, changeOf(old ?? '', now, by)));

/** 锚在这段字里站得怎么样：{ at（没了为 null）, gone?, sure? }。 */
function standing(text, anchor) {
  const at = placeOf(text, anchor);
  return { at, ...(at ? {} : { gone: true }), ...(at?.how === 'fuzzy' ? { sure: 'guess' } : at?.soft ? { sure: 'likely' } : {}) };
}

function follow(location, { path, before, after, s, actor }) {
  const ids = idsOf(location);
  if (!path.startsWith(ELEMENTS) || !ids.includes(path.slice(ELEMENTS.length))) return { location, touched: false };
  const pointed = partOf(location);
  const again = before === undefined; // 不知道改之前：照这份字重认一次
  if (!pointed) return { location, touched: !again && !isDeepStrictEqual(before, after), ...(after === null && !isArea(location) ? { gone: true } : {}) };
  const [old, now] = [again ? null : wordsAt(pointed, before), wordsAt(pointed, after)];
  if (now === null) return { location, touched: !again && old !== null, gone: true }; // 整段没了（行、列、元素删了）位置不动：撤销回来照原样认
  if (!pointed.anchor) return { location, touched: !again && old !== now };
  const { anchor, touched } = again ? { anchor: anchorIn(now, pointed.anchor), touched: false } : step(pointed.anchor, old, now, { s, actor });
  if (anchor === null) return { location, touched, missed: true };
  const { gone, sure } = standing(now, anchor);
  const twins = !gone && repeated(now, anchor) && (anchor !== pointed.anchor || old === null || !repeated(old, anchor));
  return {
    location: anchor === pointed.anchor ? location : { ...location, text: anchor }, touched,
    ...(gone ? { gone } : {}), ...(sure ? { sure } : {}), ...(twins ? { twins } : {}),
  };
}

// ---- 叫什么 ----

const blockOf = (location) => (isArea(location) ? boxBlock(location) : pointBlock(location));
/** 一样东西叫什么：便签「周会结论」。 */
function nameOf(element) {
  const words = oneLine(elementText(element), 20);
  return `${ANCHOR_KIND_LABELS[element.type]}${words ? `「${words}」` : ''}`;
}

/** 指着元素里头的：字、一格、一层。 */
function tellPart({ id, part, anchor }, documents) {
  const layer = partLayer(part);
  const path = ['elements', id, ...(layer === null ? part.split('/') : ['layers', layer])];
  if (!documents) {
    if (!anchor) return { path };
    const words = `${anchor.quote}${anchor.tail ?? ''}`;
    return { path, blocks: [spanBlock({ start: anchor.start, end: anchor.start + (anchor.length ?? anchor.quote.length) })], words };
  }
  const element = elementIn(documents, id);
  if (layer !== null) {
    const same = elementLayers(element)?.layers.filter((one) => one.id === layer) ?? [];
    if (same.length === 0) return { gone: true, note: `原来是图里的「${oneLine(drawingLayerName(layer) || layer, 40)}」这一层` };
    if (same.length > 1) return { path, sure: 'guess', note: `现在有 ${same.length} 层都叫这个编号` };
    return { path, ...(same[0].hidden ? { note: '这一层现在藏着' } : {}) };
  }
  const text = element ? partText(element, part) : null;
  const said = anchor && oneLine(anchor.said ?? anchor.quote, 60);
  if (text === null) return { gone: true, note: anchor ? `原来说的是「${said}」` : '原来是表格里的一格' };
  const cell = partCell(part);
  const where = cell ? `${nameOf(element)}的「${cellName(element, cell.row, cell.column)}」这一格` : '';
  if (!anchor) return { path, note: `${where}，现在是「${oneLine(text, 60)}」` };
  const { at, gone, sure } = standing(text, anchor);
  if (gone) return { gone, note: `原来说的是「${said}」` };
  const words = text.slice(at.start, at.end);
  const before = saidBefore(anchor, words);
  const note = [where, before === null ? '' : `原来说的是「${oneLine(before, 60)}」`].filter(Boolean).join('；');
  return { path, blocks: [spanBlock(at)], words, ...(note ? { note } : {}), ...(sure ? { sure } : {}) };
}

function tell(location, documents) {
  const ids = idsOf(location);
  const docs = ids.map((id) => `${ELEMENTS}${id}`);
  const pointed = partOf(location);
  if (pointed && ids.length === 1) return { docs, moves: true, ...tellPart(pointed, documents) };
  if (isArea(location)) return { docs, moves: false, path: [], blocks: [blockOf(location)] };
  if (ids.length > 1) return { docs, moves: false, each: ids.map((id) => ({ ids: [id] })), ...(documents && ids.every((id) => !elementIn(documents, id)) ? { gone: true } : {}) };
  if (ids.length === 1) {
    const element = documents && elementIn(documents, ids[0]);
    if (documents && !element) return { docs, moves: false, gone: true };
    return { docs, moves: false, path: ['elements', ids[0]], ...(element ? { note: nameOf(element) } : {}) };
  }
  if (Number.isFinite(location?.x) && Number.isFinite(location?.y)) return { docs, moves: false, path: [], blocks: [blockOf(location)] };
  return { docs, moves: false, whole: true, path: [] };
}

export const boardPlaces = { readPlace, follow, tell };
