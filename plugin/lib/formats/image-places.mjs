// 图片上的位置：批注锚在哪、助手指哪几层、人正看着哪。位置有三种（批注线程的 location，接口见 docs/module-api.md 第 23 节）：
// 一层上的一点 { layer, p, at, src }，圈着一块 { layer: 'photo', p, at, src, area }，整张 { whole: true, src }；助手开的可以只有 { layer, src }。
// `area` 按点存的是 { type: 'polygon', points }，按像素存的是 { type: 'pixels', px, box }（蒙版的编号、摆在画布上哪一块），说的是圈外面的另带 invert: true。
// `p` 是那一层自己的坐标，`at` 是那时的画布坐标，`src` 是原图编号的前 16 位。
import { apply, layersOf, matrixOf, ringOf } from '../image/doc.mjs';
import { areaIn } from '../image/serve.mjs';
import { oneLine } from '../text.mjs';

const LAYER = 'layers/';
const PHOTO = 'photo';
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

export const imagePlaces = Object.freeze({
  /** 锚着的是哪份文档；整张的没有具体哪一份。 */
  anchorPaths: ({ location }) => (layerOf(location) === null ? [] : [`${LAYER}${layerOf(location)}`]),
  anchorText: () => null,

  /** 那一层删掉的时候，把它最后在画布哪里记进 `at`：以后标记就钉在那儿。别的改动不用动，位置是照那一层自己的坐标记的。 */
  followAnchor(location, changes) {
    const change = changes.find(({ path }) => path === `${LAYER}${layerOf(location)}`);
    if (!change?.before || change.after || !isPair(location.p) || !['text', 'picture'].includes(change.before.kind)) return null;
    const at = apply(matrixOf(change.before), location.p).map(Math.round);
    return isPair(location.at) && at.every((v, i) => v === location.at[i]) ? null : { ...location, at };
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
    return { anchor: '', label: `${oneLine(documents.get(`${LAYER}${asked[0]}`).name, 60)}${listed(asked)}`, location: { layer: asked[0], src: stamp(documents) } };
  },

  /** 助手圈的一块 { x, y, w, h }：和人在图上圈的同一种位置。 */
  anchorForArea({ x, y, w, h }, documents) {
    const [left, top] = [Math.floor(x), Math.floor(y)];
    const [l, t, wide, high] = areaIn([left, top, Math.ceil(x + w) - left, Math.ceil(y + h) - top], documents.get('canvas')), [r, b] = [l + wide, t + high];
    return { anchor: '', label: '圈的一块', location: { layer: PHOTO, p: [r, t], at: [r, t], src: stamp(documents), area: { type: 'polygon', points: [[l, t], [r, t], [r, b], [l, b]] } } };
  },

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
