// 底边、选中条、右键的测试用：造一份快照、照外框的规则查结构、窄了怎么收、把每一层都打开看。
import { editorSource } from './editor.mjs';

const load = editorSource({ 'editor-kit/src/collab/restore-points': 'export const useRestoreItems = () => []; export const forgetRestorePoints = () => {};' });
const from = (file) => load(`whiteboard-editor/src/${file}`);
export const core = await load('whiteboard-core/src/index');
export const facts = await from('chrome/facts');
export const { selectionTools } = await from('chrome/selection');
export const { itemMenu, boardMenu, moreRows } = await from('chrome/menus');
export const { bottomTools, penTools } = await from('chrome/bottom');
export const spots = await from('lib/free-spot');
export const marks = await from('elements/mark-across');

const at = (x, y = 0, w = 160, h = 100) => ({ x, y, w, h });
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
/** 每一种东西各一样，类型照 core 的 ELEMENT_TYPES，视频单算。 */
export const SAMPLES = {
  note: { type: 'note', ...at(0), color: 'yellow', text: '便签', tilt: 0 },
  shape: { type: 'shape', kind: 'rounded', ...at(200), color: 'blue', text: '形状' },
  container: { type: 'container', ...at(400, 0, 480, 320), color: 'green', text: '分区' },
  text: { type: 'text', x: 0, y: 400, text: '一段文字', color: 'ink' },
  stroke: { type: 'stroke', ...at(200, 400), points: [0, 0, 100, 60], color: 'terracotta', width: 4 },
  arrow: { type: 'arrow', from: [0, 600], to: [200, 600], color: 'ink', head: 'end', dash: false },
  image: { type: 'image', ...at(400, 400), src: PIXEL },
  video: { type: 'image', ...at(600, 400), src: PIXEL, video: `/_blob/${'0'.repeat(32)}` },
  sticker: { type: 'sticker', ...at(800, 400, 60, 60), art: 'heart' },
  html: { type: 'html', ...at(0, 800), html: '<b>1</b>' },
  timer: { type: 'timer', ...at(200, 800) },
  link: { type: 'link', ...at(400, 800), href: 'https://example.com/', title: '网页' },
  table: { type: 'table', ...at(600, 800, 300, 120), color: 'blue', head: true, cols: { c1: { at: 1 }, c2: { at: 2 } }, rows: { r1: { at: 1, c1: '甲' }, r2: { at: 2, c1: '1' }, r3: { at: 3, c1: '2' } } },
};
/** 过一遍真的规整：样子写错了当场就知道，不会拿着白板上不可能有的东西去测。 */
export const sample = (what, id = what, more = {}) => {
  const made = core.normalizeElement({ id, ...structuredClone(SAMPLES[what]), ...more });
  need(made?.type === SAMPLES[what].type && made.id === id && (what !== 'video' || made.video), `${what} 的样子不对`);
  return made;
};

/** 一份快照：没给的都是平常值（Mac、浅色、能改、什么也没拿）。 */
export const snapshot = (elements, ids, { tool, ...more } = {}) => ({
  elements, inks: [], measures: new Map(), ids, editing: null, typed: null, busy: false, layered: false, layer: null, styled: false, tool: { tool: 'select', ink: 'ink', width: 4, erasing: false, ...tool }, links: [], sections: [], playing: null,
  undo: true, redo: false, editable: true, touch: false, apple: true, scheme: 'light', letterKeys: false, wheelZooms: false, animateLines: true, panel: false, say: true, noPaste: null, card: null, ...more,
});

/** 点了什么都记在 sent 里；自己画的各块只记名字，mount 出来的节点是个空壳。 */
export function hands() {
  const sent = [];
  const mount = (name) => (...args) => Object.assign(() => () => {}, { block: [name, ...args] });
  return { sent, send: (what) => sent.push(what), draw: { link: mount('link'), stickers: mount('stickers'), mix: mount('mix'), scrub: mount('scrub'), layers: mount('layers'), looks: mount('looks'), files: mount('files') } };
}

const OF_KIND = {
  act: ['run'], choice: ['value', 'options', 'pick'], swatches: ['value', 'options', 'pick'], switch: ['on', 'toggle'], field: ['value', 'commit'], custom: ['mount'], open: ['icon', 'rows'],
};
const need = (ok, text) => {
  if (!ok) throw new Error(text);
};
function checkItem(item, where) {
  const fields = OF_KIND[item.kind];
  need(fields, `${where}：不认识的种类 ${item.kind}`);
  need(typeof item.id === 'string' && item.id !== '', `${where}：没有 id`);
  if (item.kind !== 'custom') need(typeof item.label === 'string' && item.label !== '', `${where}/${item.id}：没有名字`);
  for (const field of fields) need(field in item && item[field] !== undefined, `${where}/${item.id}：缺 ${field}`);
  for (const [field, value] of Object.entries(item)) need(value !== undefined, `${where}/${item.id}：${field} 是 undefined`);
  if (item.options) {
    need(item.options.length > 1, `${where}/${item.id}：没得选`);
    need(new Set(item.options.map(({ value }) => value)).size === item.options.length, `${where}/${item.id}：两个选项一样`);
  }
}
/** 一层：没有「再开一层」的，id 不重复，没有空行。 */
export function checkRows(rows, where) {
  need(rows.length > 0, `${where}：点开是空的`);
  const ids = new Set();
  for (const row of rows) {
    need(row.length > 0, `${where}：有空行`);
    for (const item of row) {
      checkItem(item, where);
      need(item.kind !== 'open', `${where}/${item.id}：一层里还要再开一层`);
      need(!ids.has(item.id), `${where}/${item.id}：重复了`);
      ids.add(item.id);
    }
  }
  return rows;
}
/** 一条：只有直接办的、点开一层的、几个里挑一个的；收进哪颗要真有那颗，收进去还要用得了。 */
export function checkGroups(groups, where) {
  const all = groups.flat();
  need(all.length > 0 && groups.every((group) => group.length > 0), `${where}：有空组`);
  need(new Set(all.map(({ id }) => id)).size === all.length, `${where}：id 重复`);
  for (const item of all) {
    checkItem(item, where);
    need(['act', 'open', 'choice'].includes(item.kind), `${where}/${item.id}：条上放不了 ${item.kind}`);
    if (item.kind === 'open') checkRows(item.rows(), `${where}/${item.id}`);
    if (!item.fold) continue;
    need(all.some((other) => other.kind === 'open' && other.id === item.fold.into && other !== item), `${where}/${item.id}：没有能收进去的 ${item.fold.into}`);
    if (item.kind === 'open') need(item.press || item.unroll || item.again, `${where}/${item.id}：收进去以后点了没用`);
  }
  return groups;
}

// `again` 的那颗收进别的层以后，点它换成它自己的那一层：这里记成一颗，带着它的那一层。
const packed = (item) => {
  if (item.kind !== 'open') return [[item]];
  if (item.unroll) return item.rows();
  return [[{ kind: 'act', id: item.id, label: item.label, ...(item.again ? { run: () => {}, opens: item } : { run: item.press }) }]];
};
/** 照外框的规则摆：宽不宽，面上再收掉 `drop` 颗。回答面上的，和每一层里有什么。 */
export function laidOut(groups, wide, drop = 0) {
  const all = groups.flat();
  const inside = all.filter((item) => !wide && item.wide);
  const rest = all.filter((item) => !inside.includes(item));
  inside.push(...rest.filter((item) => item.fold).sort((a, b) => a.fold.rank - b.fold.rank).slice(0, drop));
  const face = all.filter((item) => !inside.includes(item));
  const layers = new Map(face.filter((item) => item.kind === 'open').map((item) => [item.id, [...item.rows()]]));
  for (const item of inside) if (item.fold) layers.get(item.fold.into).push(...packed(item));
  for (const [id, rows] of layers) checkRows(rows, `收起后的 ${id}`);
  return { face, layers };
}
/** iPhone 的 ＋：各组铺成一层。 */
export const plusRows = (groups) => checkRows(groups.flat().flatMap(packed), '＋');

/** 一层里每一下能点的都点一遍（几个里挑一个的，每个都挑），回答交出来的命令。 */
export function pressAll(rows, hand) {
  const start = hand.sent.length;
  for (const item of rows.flat()) {
    if (item.opens) pressAll(item.opens.rows(), hand);
    else if (item.kind === 'act') item.run();
    else if (item.kind === 'switch') item.toggle();
    else if (item.kind === 'field') item.commit('31');
    else if (item.kind === 'custom') hand.sent.push({ do: 'block', block: item.mount.block });
    else for (const { value } of item.options) item.pick(value);
  }
  return hand.sent.slice(start);
}
/** 一条上所有够得着的命令：面上直接点的，加上每一层里的。 */
export function reachable(groups, hand, wide = true, drop = 0) {
  const { face, layers } = laidOut(groups, wide, drop);
  return [...pressAll([face.filter((item) => item.kind !== 'open')], hand), ...[...layers.values()].flatMap((rows) => pressAll(rows, hand)), ...face.filter((item) => item.press).flatMap((item) => (item.press(), hand.sent.slice(-1)))];
}
export const idsOf = (rows) => rows.flat().map(({ id }) => id);
