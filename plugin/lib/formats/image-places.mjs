// 图片上的位置：批注锚在哪、助手指哪几层、人正看着哪。位置有三种（批注线程的 location，接口见 docs/module-api.md 第 23 节）：
// 一层上的一点 { layer, p, at, src }，圈着一块 { layer: 'photo', p, at, src, area }，整张 { whole: true, src }；助手开的可以只有 { layer, src }。
// `area` 按点存的是 { type: 'polygon', points }，按像素存的是 { type: 'pixels', px, box }（蒙版的编号、摆在画布上哪一块），说的是圈外面的另带 invert: true。
// `p` 是那一层自己的坐标，`at` 是那时的画布坐标，`src` 是原图编号的前 16 位。
//
// 地址里的路径（写法见 lib/place.mjs）：layers/<编号> 是整一层，后面接 [x,y] 是它上面的一点（照那一层自己的坐标，照片就是原图的），照片还许接 [x,y,宽,高] 是一块；什么都没有是整张图。
// 手画的圈、按像素圈的、说的是圈外面的，一行写不尽：给它外面的框，说清只是外框。
import { isDeepStrictEqual } from 'node:util';
import { BufferError } from '../errors.mjs';
import { apply, layersOf, matrixOf, ringOf } from '../image/doc.mjs';
import { areaIn } from '../image/serve.mjs';
import { boxBlock, boxIn, inVersion, oneBlock, pointBlock, pointIn, quoteOf, sameWords } from '../place.mjs';
import { oneLine } from '../text.mjs';

const LAYER = 'layers/';
const PHOTO = 'photo';
const WHOLE = '整张图';
/** 人的焦点里最多列几层。 */
const FOCUS_IDS = 50;
const isPair = (value) => Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);
const layerOf = (location) => (typeof location?.layer === 'string' ? location.layer : null);
const MASK = /^[0-9a-f]{64}$/;
/** 圈着的那一块，只留认得的几项；没圈的、写坏了的是 null。 */
function shapeOf(location) {
  const { type, points, px, box, invert } = location?.area ?? {}, outside = invert === true ? { invert } : {};
  if (type === 'pixels') return typeof px === 'string' && MASK.test(px) && Array.isArray(box) && box.length === 4 && box.every(Number.isInteger) && box[2] > 0 && box[3] > 0 ? { type, px, box, ...outside } : null;
  return Array.isArray(points) && points.length > 0 && points.every(isPair) ? { type: 'polygon', points, ...outside } : null;
}
const stamp = (documents) => documents.get('canvas').src.slice(0, 16);
/** 这个位置照的还是不是现在这张图。没记着照哪张的当是。 */
const sameImage = (location, documents) => location.src === undefined || location.src === stamp(documents);
const listed = (ids) => (ids.length > 1 ? ` 等 ${ids.length} 层` : '');

/** 圈的那一块外面的框 [x, y, 宽, 高]。反过来的也是那一圈的框。 */
function boxOfShape(shape) {
  const points = ringOf(shape), [xs, ys] = [0, 1].map((i) => points.map((point) => point[i])), x = Math.floor(Math.min(...xs)), y = Math.floor(Math.min(...ys));
  return [x, y, Math.ceil(Math.max(...xs)) - x, Math.ceil(Math.max(...ys)) - y];
}

const invalid = (message) => new BufferError('invalid', message);
const absent = (message) => new BufferError('not_found', message);
/** 图层叫什么。 */
const nameOf = (layer) => oneLine(layer.name ?? '', 60);
/** 那一层自己的一点此刻在画布哪里。 */
const onCanvas = (layer, p) => apply(matrixOf(layer), p).map(Math.round);

/** 指着整的几层：标记摆哪由画面挑一处不挡着的。几层的锚在头一层上。 */
const layersSpot = (ids, documents) => ({ anchor: '', label: `${nameOf(documents.get(`${LAYER}${ids[0]}`))}${listed(ids)}`, location: { layer: ids[0], src: stamp(documents) } });

/** 照片上方方正正的一块 { x, y, w, h }，和人在图上圈的同一种位置；出了图的切掉，全在外面的抛错。 */
function areaSpot({ x, y, w, h }, documents) {
  const [left, top] = [Math.floor(x), Math.floor(y)];
  const [l, t, wide, high] = areaIn([left, top, Math.ceil(x + w) - left, Math.ceil(y + h) - top], documents.get('canvas')), [r, b] = [l + wide, t + high];
  return { anchor: '', label: '圈的一块', location: { layer: PHOTO, p: [r, t], at: [r, t], src: stamp(documents), area: { type: 'polygon', points: [[l, t], [r, t], [r, b], [l, b]] } } };
}

/** 那一层删掉的时候，把它最后在画布哪里记进 `at`：以后标记就钉在那儿。 */
function leaving(location, layer) {
  if (!isPair(location.p) || !['text', 'picture'].includes(layer.kind)) return location;
  const at = onCanvas(layer, location.p);
  return isPair(location.at) && at.every((v, i) => v === location.at[i]) ? location : { ...location, at };
}

// ---- 读出 ----

/** 地址里写着的一处。 */
function written({ path, blocks, words, v }, documents) {
  const block = oneBlock(blocks);
  if (path.length === 0) {
    if (block !== undefined || words !== undefined) throw invalid(`整张图不带方括号和原话。照片上的一点写 ${LAYER}${PHOTO}[x,y]，一块写 ${LAYER}${PHOTO}[x,y,宽,高]`);
    return { anchor: '', label: WHOLE, location: { whole: true, src: stamp(documents) } };
  }
  const [kind, id, ...rest] = path, layer = kind === 'layers' && rest.length === 0 ? documents.get(`${LAYER}${id}`) : undefined;
  if (!layer) throw absent(`${inVersion(v)}里没有 ${path.join('/')}`);
  if (block === undefined) {
    if (words !== undefined && !sameWords(layer.name ?? '', words)) throw invalid(`对不上：写的是「${words}」，${inVersion(v)}那一层叫「${quoteOf(layer.name ?? '')}」`);
    return layersSpot([id], documents);
  }
  if (words !== undefined) throw invalid('一层上的一点、一块不带原话');
  const [point, box] = [pointIn(block), boxIn(block)];
  if (box) {
    if (id !== PHOTO) throw invalid(`一块只圈在照片上，写 ${LAYER}${PHOTO}[x,y,宽,高]；别的层写 [x,y] 是它上面的一点`);
    return areaSpot(box, documents);
  }
  if (!point) throw invalid('方括号里写 [x,y] 是一点，[x,y,宽,高] 是一块（宽高大于 0）');
  const { w, h } = documents.get('canvas'), p = [point.x, point.y];
  if (id === PHOTO && !within([...p, 0, 0], { w, h })) throw invalid(`[${block}] 在图外面：照片是 ${w}×${h}`);
  return { ...layersSpot([id], documents), location: { layer: id, p, at: onCanvas(layer, p), src: stamp(documents) } };
}

/** 手写的：四个数是照片上的一块，别的是图层编号。 */
function shorthand(short, documents) {
  if (Array.isArray(short)) {
    const box = short.length === 4 && short.every(Number.isFinite) ? boxIn(short.join(',')) : null;
    if (!box) throw invalid('at 给数字是圈照片上的一块 [x,y,宽,高]（宽高大于 0）');
    return areaSpot(box, documents);
  }
  if (!documents.has(`${LAYER}${short}`)) throw absent(`没有这一层：${oneLine(String(short), 80)}。写图层编号，或照抄给过的地址`);
  return layersSpot([short], documents);
}

/** 已经认得的一处：位置原样，照 `documents` 配上标题。 */
function knownSpot(location, documents) {
  const id = layerOf(location);
  if (id === null) return { anchor: '', label: WHOLE, location };
  const layer = documents.get(`${LAYER}${id}`);
  if (!layer) throw absent(`没有 ${LAYER}${id}`);
  return { anchor: '', label: location.area ? '圈的一块' : nameOf(layer), location };
}

function readPlace(list, documents) {
  const spots = list.map((one) => (one.location ? knownSpot(one.location, documents) : one.short !== undefined ? shorthand(one.short, documents) : written(one, documents)));
  if (spots.length === 1) return spots[0];
  if (!spots.every(({ location }) => layerOf(location) !== null && !location.p && !location.area)) throw invalid('图上的一点、一块、整张图一次只能给一个；几层整的才能一起给');
  return layersSpot([...new Set(spots.map(({ location }) => location.layer))], documents);
}

// ---- 跟一步 ----

/** 位置照那一层自己的坐标记，层挪了、变大了都不用换；只有删掉时记下它最后在哪。 */
function follow(location, { path, before, after }) {
  if (!docsOf(location).includes(path)) return { location, touched: false };
  if (before === undefined) return { location, touched: false, ...(after === null ? { missed: true } : {}) };
  return { location: before && after === null ? leaving(location, before) : location, touched: !isDeepStrictEqual(before, after) };
}

// ---- 叫什么 ----

/** 框 [x, y, 宽, 高] 整个在画布里；不知道画布多大的当在。 */
const within = ([x, y, w, h], canvas) => !canvas || (x >= 0 && y >= 0 && x + w <= canvas.w && y + h <= canvas.h);
/** 方方正正的一块：四个点就是外框的四个角，照着一圈的次序。 */
function isBox(shape, box) {
  const { points } = shape;
  return shape.type === 'polygon' && !shape.invert && points.length === 4 && box[2] > 0 && box[3] > 0
    && ringOf({ type: 'pixels', box }).every(([x, y]) => points.some((point) => point[0] === x && point[1] === y))
    && points.every(([x, y], i) => x === points[(i + 1) % 4][0] || y === points[(i + 1) % 4][1]);
}
/** 只说得出大概的一块：外框在画布里的那一截，一点都不在里面的给整张照片。 */
function nearBox([x, y, w, h], canvas) {
  const [l, t] = canvas ? [Math.max(0, x), Math.max(0, y)] : [x, y], [r, b] = canvas ? [Math.min(canvas.w, x + w), Math.min(canvas.h, y + h)] : [x + w, y + h];
  return { path: ['layers', PHOTO], ...(r > l && b > t ? { blocks: [boxBlock({ x: l, y: t, w: r - l, h: b - t })] } : {}) };
}
/** 圈的一块：写得成一行的给 { path, blocks }，写不尽的给 { near, say }。 */
function tellArea(location, canvas) {
  const shape = shapeOf(location), path = ['layers', PHOTO];
  if (!shape) return { near: { path }, say: '圈的一块，认不出是什么形状' };
  const box = boxOfShape(shape), [x, y, w, h] = box;
  if (isBox(shape, box) && within(box, canvas)) return { path, blocks: [boxBlock({ x, y, w, h })] };
  return { near: nearBox(box, canvas), say: `圈的一块${shape.invert ? '以外的地方，' : '，'}[${box.join(', ')}] 只是${shape.invert ? '那一圈的' : ''}外框` };
}
function tellPoint(id, p, canvas) {
  const path = ['layers', id];
  if (id === PHOTO && !within([...p, 0, 0], canvas)) return { near: { path }, say: `点的是 [${p.join(', ')}]，在现在这张图外面` };
  return { path, blocks: [pointBlock({ x: p[0], y: p[1] })] };
}

const docsOf = (location) => (layerOf(location) === null ? [] : [`${LAYER}${layerOf(location)}`]);

function tell(location, documents) {
  const id = layerOf(location), base = { docs: docsOf(location), moves: id !== null && id !== PHOTO && isPair(location.p) }; // 只在那一层删掉时换一次 `at`
  if (id === null) return { ...base, path: [] };
  const layer = documents?.get(`${LAYER}${id}`), canvas = documents?.get('canvas'), point = !location.area && isPair(location.p) ? location.p : null;
  if (documents && !layer) return { ...base, gone: true, ...(isPair(location.at) ? { note: `原来在画布 [${location.at.map(Math.round).join(', ')}]` } : {}) };
  const { say, near, ...told } = location.area ? tellArea(location, canvas) : point ? tellPoint(id, point, canvas) : { path: ['layers', id], ...(layer?.name ? { words: layer.name } : {}) };
  const note = [
    say,
    point && layer && id !== PHOTO ? `${nameOf(layer) ? `「${nameOf(layer)}」` : '这一层'}上的一点，画布 [${onCanvas(layer, point).join(', ')}]` : '',
    layer?.kind === 'text' ? `写着「${oneLine(layer.text.t, 60)}」` : '',
    layer?.hidden ? '这一层现在藏着' : '',
    documents && !sameImage(location, documents) ? '图后来在外面换过，位置照的是以前那张' : '',
  ].filter(Boolean).join('；');
  return { ...base, ...told, ...(near ? { near } : {}), ...(note ? { note } : {}) };
}

export const imagePlaces = Object.freeze({
  readPlace, follow, tell,

  // ---- 从前的成员，等都换成上面三件再删 ----
  /** 锚着的是哪份文档；整张的没有具体哪一份。 */
  anchorPaths: ({ location }) => docsOf(location),
  anchorText: () => null,

  /** 只有那一层删掉的时候要换：见 leaving。 */
  followAnchor(location, changes) {
    const change = changes.find(({ path }) => docsOf(location).includes(path));
    if (!change?.before || change.after) return null;
    const next = leaving(location, change.before);
    return next === location ? null : next;
  },

  /** 批注列表里这一条锚着什么：哪一层；圈着一块的另给它的框，说的是圈外面的另带 invert。 */
  anchorSummary({ location }) {
    const shape = shapeOf(location);
    return layerOf(location) === null ? { whole: true } : { layer: location.layer, ...(shape ? { area: boxOfShape(shape), ...(shape.invert && { invert: true }) } : {}) };
  },

  /** 锚着哪里，给助手看的一句。 */
  describeAnchor({ location }, documents) {
    const id = layerOf(location);
    if (id === null) return '整张图';
    const old = sameImage(location, documents) ? '' : '（图后来在外面换过，位置照的是以前那张）';
    const shape = shapeOf(location);
    if (shape) return `在图上圈的一块${shape.invert ? '以外的地方，那一圈的' : '，'}外框 [${boxOfShape(shape).join(', ')}]${old}`;
    const layer = documents.get(`${LAYER}${id}`), at = isPair(location.at) ? location.at.map(Math.round).join(', ') : null;
    if (!layer) return `图层 ${id}（已经删了${at ? `，那时在画布 [${at}]` : ''}）${old}`;
    const now = isPair(location.p) ? `，画布 [${apply(matrixOf(layer), location.p).map(Math.round).join(', ')}] 那一点` : '';
    return id === PHOTO ? `照片${now}${old}` : `图层 ${id}「${oneLine(layer.name, 60)}」${layer.kind === 'text' ? `，写着「${oneLine(layer.text.t, 80)}」` : ''}${now}${old}`;
  },

  /** 助手指着几层：标记摆哪由画面挑一处不挡着的。几层的锚在头一层上。 */
  anchorFor(asked, documents) {
    const missing = asked.filter((id) => !documents.has(`${LAYER}${id}`));
    if (missing.length > 0) return { missing };
    return layersSpot(asked, documents);
  },

  /** 助手圈的一块 { x, y, w, h }：和人在图上圈的同一种位置。 */
  anchorForArea: areaSpot,

  /** 「我在改这儿」的框：指着的就是那一层，不归进别的；一直留着，到这一轮结束。 */
  working: Object.freeze({ area: true, ids: ({ location }) => [location.layer], join: () => false, empty: () => false }),

  /** 人的焦点：`seeing` 是 { x, y, w, h, zoom, ids（眼前的层，从上到下） }，`selected` 和批注的位置一个样子。 */
  focusForAgent({ seeing, selected }, documents) {
    const answer = {}, { x, y, w, h, zoom } = seeing ?? {};
    if ([x, y, w, h, zoom].every(Number.isFinite) && w > 0 && h > 0 && zoom > 0) {
      const ids = [...new Set(Array.isArray(seeing.ids) ? seeing.ids.filter((id) => typeof id === 'string') : [])], more = ids.length - FOCUS_IDS;
      answer.seeing = { x, y, w, h, zoom, ids: ids.slice(0, FOCUS_IDS), ...(more > 0 ? { more } : {}) };
    }
    if (layerOf(selected) !== null) answer.selected = { ...this.anchorSummary({ location: selected }), ...(documents?.get('canvas') ? { where: this.describeAnchor({ location: selected }, documents) } : {}) };
    return answer;
  },
  sightForAgent({ seeing, selected }, stage) {
    if (!seeing) return undefined;
    const [x, y, w, h] = [seeing.x, seeing.y, seeing.w, seeing.h].map(Math.round);
    return `画布 [${x}, ${y}, ${w}, ${h}] 这一片，缩放 ${Math.round(seeing.zoom * 100) / 100}${stage}；${selected ? `选中了 ${selected.where ?? `图层 ${selected.layer}`}` : '没有选中图层'}`;
  },
});

/** 一条批注圈的那一块，给层的 `area` 用（助手写 area.item）：形状那几项。没圈、圈的是换掉以前那张图的，回一句话。 */
export function circledIn(location, documents) {
  const shape = shapeOf(location);
  if (!shape) return '这条批注没有圈出一块，点自己写';
  if (!sameImage(location, documents)) return '这条批注圈在以前那张图上，图后来换过了';
  return shape.points ? { ...shape, points: shape.points.map((point) => point.map(Math.round)) } : shape;
}

/** 每一层：{ id, data }，从下到上；这一版不认识的排在后面，只有 { id, unknown: true }。画布和裁剪不是层。 */
export function listLayers(documents, known) {
  const fine = new Map([...documents].filter(([path, data]) => known(path, data)));
  const strange = [...documents.keys()].filter((path) => path !== 'canvas' && path !== 'frame' && !fine.has(path)).sort();
  return [...layersOf(fine).map(({ id }) => ({ id, data: fine.get(`${LAYER}${id}`) })), ...strange.map((path) => ({ id: path.startsWith(LAYER) ? path.slice(LAYER.length) : path, unknown: true }))];
}
