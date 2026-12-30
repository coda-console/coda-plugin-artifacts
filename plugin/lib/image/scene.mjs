// 图片的文档（doc.mjs）变成合成（core.mjs）吃的那一叠层。页面和后台跑同一份，不引 node: 模块。
import { BLOCK, boundsOf, polygon, serialOf, shelf } from './core.mjs';
import { aim, apply, layersOf } from './doc.mjs';

/** 圈的蒙版，一格是一圈的一块。128 MB：同一块上叠满 100 圈也放得下；份数放宽到几千：小圈一块不到，一百个各跨四块就是四百份。 */
export const masks = shelf(4000, 128 * 1048576);
const rgb = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));

/**
 * 文档 → [doc, get]，直接给 core.mjs 的 render。
 * - `n`：缩到几分之一（1、2、4、8），画布宽高除以它向上取整。
 * - `pieceOf(层)` → 那一层缩好的像素 { w, h, at, data }：data 是没预乘的 RGBA，at 是离那一层 at（除以 n 取整）多远；
 *   字可以多带 glow: [r, g, b]，是光晕的颜色换到这张图的色彩空间以后的数，不带就照 #rrggbb 原样；
 *   原图可以回一个数组，切成几块并排放。还没到的回 null，先不画。
 *   像素换了要换一个新的 data，别在原来那份上改：光晕、哪儿该重画都照它是不是同一个来认。
 * - `only(层)`：只画哪几层，不给就是全画。
 */
export function scene(documents, { n = 1, pieceOf, only = () => true }) {
  const { w, h, kind } = documents.get('canvas'), doc = { w: Math.ceil(w / n), h: Math.ceil(h / n), layers: [] }, held = new Map();
  const small = (v) => Math.round(v / n);
  const layers = layersOf(documents);
  for (const layer of layers) {
    if (!only(layer)) continue;
    // JPG 没有透明，原图藏了底下是白的。
    if (layer.kind === 'photo' && layer.hidden && kind !== 'png' && kind !== 'webp') doc.layers.push({ id: 'paper', kind: 'fill', color: [255, 255, 255] });
    if (layer.hidden) continue;
    const opacity = layer.opacity ?? 1;
    if (layer.kind === 'adjust') {
      const { ok, map } = aim(documents, layer);
      if (!ok) continue;
      const it = { id: layer.id, kind: 'adjust', adjust: layer.adjust, opacity, blend: layer.blend ?? 'normal' };
      if (layer.area) {
        const points = layer.area.points.map((point) => apply(map, point).map((v) => v / n)), feather = layer.area.feather / n;
        // 代号就是这一圈的几何：圈没变就还是它，变了一点就是另一个，不用先算出像素。
        const code = `mask:${JSON.stringify([points, feather, doc.w, doc.h])}`;
        held.set(code, { block: (i, j) => masks.take(`${code} ${i},${j}`, () => polygon(points, feather, doc.w, doc.h, [i * BLOCK, j * BLOCK, (i + 1) * BLOCK, (j + 1) * BLOCK])).px });
        it.mask = { ...boundsOf(points, feather, doc.w, doc.h), px: code };
      }
      doc.layers.push(it);
      continue;
    }
    const at = layer.kind === 'photo' ? [0, 0] : layer.at.map(small), piece = pieceOf(layer);
    for (const { w, h, at: off, data, glow } of Array.isArray(piece) ? piece : piece ? [piece] : []) {
      const code = `${layer.id}:${serialOf(data)}`;
      held.set(code, data);
      const it = { id: layer.id, kind: 'pixel', at: [at[0] + off[0], at[1] + off[1]], w, h, px: code, opacity, blend: layer.blend ?? 'normal' };
      if (layer.glow) it.shadow = { color: glow ?? rgb(layer.glow.color), blur: small(layer.glow.blur), opacity: layer.glow.opacity, dx: small(layer.glow.dx), dy: small(layer.glow.dy) };
      doc.layers.push(it);
    }
  }
  return [doc, (code) => held.get(code)];
}
