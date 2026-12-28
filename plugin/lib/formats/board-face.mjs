// 白板卡要的内容：规整过的元素，画法在编辑器里（whiteboard-editor/src/export/paint.ts）。和首页的缩略图（board-thumb.mjs）是两份：那张只有色块。
import { parseBoardText } from '../board-format.mjs';
import { elementBounds, htmlTitleTagFor } from '../oa/board-core.mjs';
import { normalizedElement, orderedIds } from './board-elements.mjs';

/** 一块板交给卡片的 JSON 最多这么多字节。 */
export const FACE_BYTES = 512 * 1024;

const sizeOf = (value) => Buffer.byteLength(JSON.stringify(value));
/** 换下来的东西在原处留一块灰底框：画法里没有图的图片就是这个样子。编号不变，连到它的箭头还在。 */
const blankFor = (element) => {
  if (element.type === 'image') return { ...element, src: '' };
  const { x, y, w, h } = elementBounds(element) ?? { x: element.x, y: element.y, w: 160, h: 100 };
  return { id: element.id, type: 'image', x, y, w, h, src: '' };
};

/**
 * 超过 {@link FACE_BYTES} 的：先从最大的图片起换成灰底框，还超就接着换别的里面大的（连线和分区换不出样子，留着）；
 * 换完还超（元素实在太多）就只要排在前面的这些。
 */
function within(elements) {
  const sizes = elements.map(sizeOf);
  let total = sizes.reduce((sum, size) => sum + size + 1, 0);
  if (total <= FACE_BYTES) return { elements, cut: false };
  const kept = [...elements];
  const order = [...kept.keys()]
    .filter((at) => kept[at].type !== 'arrow' && kept[at].type !== 'container')
    .sort((a, b) => (kept[b].type === 'image') - (kept[a].type === 'image') || sizes[b] - sizes[a]);
  for (const at of order) {
    if (total <= FACE_BYTES) break;
    const blank = blankFor(kept[at]);
    const size = sizeOf(blank);
    if (size >= sizes[at]) continue;
    kept[at] = blank;
    total += size - sizes[at];
    sizes[at] = size;
  }
  let room = FACE_BYTES - 64;
  const fits = sizes.findIndex((size) => (room -= size + 1) < 0);
  return { elements: fits < 0 ? kept : kept.slice(0, fits), cut: true };
}

/** 白板文件的文字 → { data, cut }。一个元素都没有的回答 { blank: true }；读不成抛 bad_file。 */
export function boardFace(text) {
  const { documents } = parseBoardText(text);
  const all = orderedIds([...documents.keys()], (path) => documents.get(path)).map((id) => normalizedElement(id, documents.get(`elements/${id}`)));
  if (all.length === 0) return { data: { blank: true }, cut: false };
  // 嵌着的网页卡里只画名字，正文不带出去，也就跑不了。
  const { elements, cut } = within(all.map((element) => (element.type === 'html' ? { ...element, html: htmlTitleTagFor(element.html) } : element)));
  return { data: { elements }, cut };
}
