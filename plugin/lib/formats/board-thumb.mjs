// 白板的缩略图：只算出位置、大小和颜色的编号，怎么画由视图定（view/host/formats/board-thumb.mjs）。
// 文件是别人能写的，这里直接看原始的 JSON（不走 OA 的规整，快），所以每个值都先查：不是数的当没有，太大的夹住，个数封顶，颜色只回答色板里的编号。

import { createHash } from 'node:crypto';

// 首页和卡面算同一份几何。结果由各自的缓存留着，这里只留弱引用。
const geometry = new Map();

/** 图的宽；高按内容算，最多 HEIGHT。 */
export const WIDTH = 240;
const HEIGHT = 192;
const MAX_ITEMS = 5000; // 再往后的不看
const MAX_SHAPES = 160; // 最多送这么多个，先丢小的
const LOWEST = 10 * HEIGHT; // 纵坐标和高最多到这里
const FAR = 1e7;

/** 颜色的编号：在这里的下标。和 whiteboard-core 的 BLOCK_COLORS 同名同值（测试核对）。 */
export const COLORS = Object.freeze({ white: '#EFEFEF', yellow: '#F9E56F', peach: '#F9BD85', pink: '#F7ABC9', green: '#AEE2AB', blue: '#9DC8F7', purple: '#C6BDFA' });
const NAMES = Object.keys(COLORS);
/** 自己调的浅色：编号加上它，画的时候用便签那一套浅的。 */
export const LIGHT = 10;

/** '#rrggbb' → [色相（0～6）, 彩度, 亮度]，后两个 0～1。 */
function hueOf(hex) {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  const [most, least] = [Math.max(r, g, b), Math.min(r, g, b)];
  const chroma = most - least;
  const hue = chroma === 0 ? 0 : most === r ? ((g - b) / chroma + 6) % 6 : most === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
  return [hue, chroma, (most + least) / 2];
}
const HUES = Object.values(COLORS).map((hex) => hueOf(hex)[0]);

/** 元素的颜色 → 编号：色板里的名字照用，自己调的颜色取色相最近的，灰的和认不出的都算白。 */
function colorOf(value) {
  if (typeof value !== 'string') return 0;
  const named = NAMES.indexOf(value);
  if (named >= 0) return named;
  if (!/^#[0-9a-f]{6}$/i.test(value)) return 0;
  const [hue, chroma, light] = hueOf(value);
  const pale = light > 0.8 ? LIGHT : 0;
  if (chroma < 0.04) return pale;
  const far = HUES.map((one, at) => (at === 0 ? Infinity : Math.min(Math.abs(one - hue), 6 - Math.abs(one - hue))));
  return far.indexOf(Math.min(...far)) + pale;
}

const TEXT_SIZES = { title: 44, heading: 30, body: 18, small: 14 };
/** 种类的编号：0 分区、1 形状、2 便签、3 文字、4 表格、5 图片和嵌进来的东西，6 是连线。 */
const KINDS = { container: 0, shape: 1, note: 2, text: 3, table: 4, image: 5, sticker: 5, html: 5, link: 5 };
const LINE = 6;

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const length = (value, fallback) => (Number.isFinite(value) && value > 0 ? Math.min(value, FAR) : fallback);
const place = (value) => (Number.isFinite(value) ? Math.max(-FAR, Math.min(FAR, value)) : null);

/** 元素的 [宽, 高, 大字]。 */
function sizeOf(item) {
  if (item.type === 'text') {
    const size = Math.min(400, typeof item.size === 'number' ? length(item.size, 18) : Object.hasOwn(TEXT_SIZES, item.size) ? TEXT_SIZES[item.size] : 18);
    const text = typeof item.text === 'string' ? item.text.slice(0, 2000).split('\n') : [''];
    const wide = text.map((line) => [...line].reduce((sum, char) => sum + (char.charCodeAt(0) > 255 ? 1 : 0.55), 0) * size);
    return [length(item.w, Math.max(size, ...wide)), length(item.h, text.length * size * 1.35), size >= 28 ? 1 : 0];
  }
  if (item.type === 'table') {
    const cols = isObject(item.cols) ? Object.values(item.cols).slice(0, 50) : [];
    const rows = isObject(item.rows) ? Math.min(200, Object.keys(item.rows).length) : 0;
    return [length(cols.reduce((sum, one) => sum + length(one?.w, 160), 0), 160), length(rows * 56, 56), 0];
  }
  return [length(item.w, 160), length(item.h, 100), 0];
}

/**
 * 白板文件的文字 → { size: [宽, 高], shapes: [[种类, 颜色, x, y, 宽, 高], ...] }，全是整数；连线的后四个数是两头的坐标，文字的颜色 1 是大字。
 * 一个元素都没有回答 { blank: true }；读不成、没有能画的回答 null。太长的白板只取开头一截，免得缩成一条线。
 */
export function boardThumb(text) {
  const key = createHash('sha256').update(text).digest('hex');
  const data = geometry.get(key)?.deref() ?? drawThumb(text);
  if (data) {
    geometry.delete(key);
    geometry.set(key, new WeakRef(data));
    if (geometry.size > 32) geometry.delete(geometry.keys().next().value);
  }
  return data;
}

function drawThumb(text) {
  let file;
  try {
    file = JSON.parse(text);
  } catch {
    return null;
  }
  if (!Array.isArray(file?.items)) return null;
  if (file.items.length === 0) return { blank: true };
  const boxes = new Map();
  const arrows = [];
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const item of file.items.slice(0, MAX_ITEMS)) {
    if (!isObject(item)) continue;
    if (item.type === 'arrow') arrows.push(item);
    const [x, y] = [place(item.x), place(item.y)];
    if (!Object.hasOwn(KINDS, item.type) || x === null || y === null) continue;
    const [w, h, big] = sizeOf(item);
    boxes.set(typeof item.id === 'string' ? item.id : boxes.size, { x, y, w, h, kind: KINDS[item.type], color: item.type === 'text' ? big : colorOf(item.color) });
    [left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x + w), Math.max(bottom, y + h)];
  }
  if (boxes.size === 0) return null;
  const scale = WIDTH / Math.max(1, right - left);
  const height = Math.max(1, Math.min(HEIGHT, Math.round((bottom - top) * scale)));
  const at = (value) => Math.min(LOWEST, Math.round(value * scale)); // 又窄又长的白板，再往下的反正看不见
  const shown = [...boxes.values()].map((box) => ({ box, area: box.w * box.h, shape: [box.kind, box.color, at(box.x - left), at(box.y - top), Math.max(1, at(box.w)), Math.max(1, at(box.h))] })).filter(({ shape }) => shape[3] <= height);
  const middle = (id) => {
    const box = typeof id === 'string' ? boxes.get(id) : undefined;
    return box ? [at(box.x + box.w / 2 - left), at(box.y + box.h / 2 - top)] : null;
  };
  const lines = arrows.map((arrow) => [middle(arrow.from), middle(arrow.to)]).filter(([from, to]) => from && to && Math.min(from[1], to[1]) <= height).map(([from, to]) => [LINE, 0, ...from, ...to]);
  const kept = new Set([...shown].sort((a, b) => b.area - a.area).slice(0, MAX_SHAPES).map(({ shape }) => shape));
  const solid = shown.map(({ shape }) => shape).filter((shape) => kept.has(shape));
  // 先画分区，再画连线，其余的在上面。
  return { size: [WIDTH, height], shapes: [...solid.filter(([kind]) => kind === 0), ...lines.slice(0, MAX_SHAPES - solid.length), ...solid.filter(([kind]) => kind !== 0)] };
}
