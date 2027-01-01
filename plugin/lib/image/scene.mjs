// 图片的文档（doc.mjs）变成合成（core.mjs）吃的那一叠层。页面和后台跑同一份，不引 node: 模块。
import { gridMap, mipsOf, pixelBounds, pixelSource, pixels, reversed } from './area.mjs';
import { BLOCK, boundsOf, polygon, serialOf, shelf } from './core.mjs';
import { aim, boxOf, layersOf, outOf, ringOf } from './doc.mjs';
import { followed, frameOf, offsetOnPlane } from './frame.mjs';
import { usesBase } from './tone.mjs';
import { patchOn } from './warp.mjs';

/** 圈的蒙版，一格是一圈的一块。128 MB：同一块上叠满 100 圈也放得下；份数放宽到几千：小圈一块不到，一百个各跨四块就是四百份。 */
export const masks = shelf(4000, 128 * 1048576);
/**
 * 只留 `docs` 这几份合成单子（`scene` 回的头一样）用着的蒙版，别的扔掉。圈每改一回就换一个代号，旧的那几块再也没人要，不扔就一直攒到上限。
 * 页面每画完一帧叫一次。后台写文件的不叫：一趟就完，上限管着。
 */
export function keepMasks(docs) {
  const used = new Set(docs.flatMap((doc) => doc.layers.map((layer) => layer.mask?.px)));
  masks.only((_, { of }) => used.has(of));
}
const listed = (piece) => (Array.isArray(piece) ? piece : piece ? [piece] : []);
const rgb = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));

/**
 * 四边以内那一块在画布上占哪儿：[x, y, 宽, 高]，照片就取这么大。
 * `size` 是画布多大：给了的，横竖各照「画布这一边 ÷ 平面这一边」换，两头同一个比例，照片横竖各照各的铺满，不露边；至少占一个点，不落到画布外面。
 * 不给就是平面缩到 `n` 分之一、往上取整。
 */
export function shotAt({ w, h, shot: [x, y, sw, sh] }, n, size) {
  if (!size) return [Math.round(x / n), Math.round(y / n), Math.ceil(sw / n), Math.ceil(sh / n)];
  const [across, down] = [[x, sw, w, size[0]], [y, sh, h, size[1]]].map(([from, span, whole, most]) => {
    const at = Math.min(most - 1, Math.round((from * most) / whole));
    return [at, Math.max(1, Math.round(((from + span) * most) / whole) - at)];
  });
  return [across[0], down[0], across[1], down[1]];
}

const STILL = [1, 0, 0, 0, 1, 0, 0, 0, 1];
/** 画布一格是平面几个点，横、竖。一律拿两边真的多大去除，不用缩了几倍：宽 101 的缩 8 倍是 13 格，一格合 101 ÷ 13 个点。 */
const stepOn = (on, doc) => [on.w / doc.w, on.h / doc.h];
/**
 * 画布上第几格 → 底图上第几格：九个数，只在这里算。格子的正中 → 平面 → 照 `back` 换回原图 → 底图，再退回半格。
 */
function lookup(canvas, plane, doc, grid) {
  const [across, down] = stepOn(plane ?? canvas, doc), m = (plane ? plane.back : STILL).map((v, i) => (i % 3 === 0 ? v * across : i % 3 === 1 ? v * down : v));
  for (const at of [0, 3, 6]) m[at + 2] = (m[at] + m[at + 1]) / 2 + m[at + 2];
  const wide = grid.w / canvas.w, high = grid.h / canvas.h;
  return m.map((v, i) => (i < 3 ? v * wide - m[i + 6] / 2 : i < 6 ? v * high - m[i + 3] / 2 : v));
}

const mips = new WeakMap(); // 蒙版的数 → 它缩过一半的那几档：同一张只缩一回
const mipsFor = (mask) => {
  if (!mips.has(mask.data)) mips.set(mask.data, mipsOf(mask));
  return mips.get(mask.data);
};

/**
 * `layer` 圈的那一块在 `doc` 那么大的画布上：{ code, bounds, make }，`make([左, 上, 右, 下])` 算那一截。画出来的和问一点露没露的都从这里来。
 * 整张都算的回 null：没有圈的；反过来、圈又整个在裁掉的地方的。没东西可画的回 undefined；料还没到的（跟着的字没量到、蒙版没来）也是，另喊一声 `late`。
 */
function shapeFor(documents, layer, { canvas, plane, doc, n, sizeOf, maskOf, late = () => {} }) {
  const { area } = layer;
  if (!area) return null;
  const at = (id) => boxOf(documents, id, sizeOf), it = followed(documents, plane, layer, at);
  if (plane && it.rider !== null && !at(it.rider)) return late(); // 跟着的字还没量到，在哪都不知道
  const ring = it.ring(ringOf(area)), { invert = false } = area;
  if (!ring) return invert ? null : undefined;
  const feather = (plane ? Math.min(500, area.feather * ring.grow) : area.feather) / n;
  let code, make, bounds;
  // 代号就是这一圈的几何，按像素的再加上是哪一份蒙版：没变就还是它，变了一点就是另一个，不用先算出像素。
  if (area.type === 'pixels') {
    const mask = maskOf(layer);
    if (!mask) return late();
    const [across, down] = stepOn(plane ?? canvas, doc);
    const map = gridMap({ back: plane?.back, across, down, by: it.by, aim: it.map, box: area.box, of: [mask.w, mask.h] });
    const corners = ring.points, source = pixelSource(mipsFor(mask), map, corners.map(([x, y]) => [x / across, y / down]));
    code = `mask:${JSON.stringify([serialOf(mask.data), map, source.ring, feather, invert, doc.w, doc.h])}`;
    bounds = pixelBounds(source, feather, invert, doc.w, doc.h);
    make = (part) => pixels(source, feather, invert, doc.w, doc.h, part);
  } else {
    const points = ring.points.map((point) => point.map((v) => v / n));
    code = `mask:${invert ? 'not:' : ''}${JSON.stringify([points, feather, doc.w, doc.h])}`;
    bounds = invert ? { at: [0, 0], w: doc.w, h: doc.h } : boundsOf(points, feather, doc.w, doc.h);
    make = (part) => (invert ? reversed(polygon(points, feather, doc.w, doc.h, part), part) : polygon(points, feather, doc.w, doc.h, part));
  }
  return { code, bounds, make };
}

/** 同一块，做成 core.mjs 吃的蒙版 { at, w, h, px }，算到哪一块才备哪一块；`null`、`undefined` 照 shapeFor，回 undefined 的那一层先不画。 */
function maskFor(documents, layer, how) {
  const it = shapeFor(documents, layer, how), { doc, held } = how;
  if (!it) return it;
  const { code, bounds, make } = it;
  held.set(code, { block: (i, j) => masks.take(`${code} ${i},${j}`, () => ({ ...make([i * BLOCK, j * BLOCK, Math.min(doc.w, (i + 1) * BLOCK), Math.min(doc.h, (j + 1) * BLOCK)]), of: code })).px });
  return { ...bounds, px: code };
}

/**
 * 平面上的一点（没裁过的，平面就是原图），这一层的圈让不让它露出来。只看圈：没有圈的都算露着，那一点上有没有像素另看。
 * 和画出来的同一条取样，照原大小；盖到一半以上算露着，羽化的、反过来的都一样。平面外面的、停用了的回 false。
 * 还答不出的回 null：蒙版没到（`maskOf` 回 null），或者裁过的图上圈着的字还没量到（`sizeOf`）。`maskOf`、`sizeOf` 同 `scene`。
 */
export function showsAt(documents, layer, [x, y], { maskOf = () => null, sizeOf = () => null } = {}) {
  const canvas = documents.get('canvas'), cropped = frameOf(documents), plane = cropped.way === 'same' ? null : cropped, { w, h } = plane ?? canvas;
  const at = [Math.floor(x), Math.floor(y)];
  if (at[0] < 0 || at[1] < 0 || at[0] >= w || at[1] >= h || !aim(documents, layer).ok) return false;
  let known = true;
  const it = shapeFor(documents, layer, { canvas, plane, doc: { w, h }, n: 1, sizeOf, maskOf, late() { known = false; } });
  if (!known) return null;
  if (!it) return it === null;
  const one = it.make([at[0], at[1], at[0] + 1, at[1] + 1]);
  return one.w * one.h > 0 && one.px[0] >= 128;
}

/**
 * 文档 → [doc, get]，直接给 core.mjs 的 render。
 * - `n`：缩到几分之一（1、2、4、8），画布宽高除以它向上取整。
 * - `pieceOf(层)` → 那一层缩好的像素 { w, h, at, data }：data 是没预乘的 RGBA，at 是离那一层 at（除以 n 取整）多远；
 *   字可以多带 glow: [r, g, b]，是光晕的颜色换到这张图的色彩空间以后的数，不带就照 #rrggbb 原样；
 *   原图可以回一个数组，切成几块并排放。还没到的回 null，先不画。
 *   像素换了要换一个新的 data，别在原来那份上改：光晕、哪儿该重画都照它是不是同一个来认。
 * - `maskOf(层)`：圈的一块按像素存的，它那张蒙版解开的 { w, h, data }，一格一个字节，0～255。换了要换一个新的 data。还没到的回 null，那一层先不画。
 * - `only(层)`：只画哪几层，不给就是全画。
 * - `framed`：照文档里 `frame` 那份裁过的样子画，平面自己算；不给就是照原图的坐标画。写了等于没写的，两种出来一样。这时：
 *   `n` 可以是小数；画布是 `size`（[宽, 高]），不给就是平面除以 `n` 向上取整。成品比平面大的，照平面那么大合，合完再放大。
 *   `pieceOf(原图)` 回的是取好样的（warp.mjs）`shotAt` 那一块，`at` 从那一块的左上角量。
 *   `sizeOf(层)` → { w, h, at }：字在 `n` 为 1 时多大，`boxOf` 的第三个参数就是它；还没量到的回 null，那一层先不画。
 *   `doc` 多带 `end`：合成完还要做的，交给 core.mjs 的 finish。
 * - `bases`：层编号 → 底图，base.mjs 的 basesOf 做的那份 Map。拨了阴影、高光的层要它；这里面没有的，那一层照这两样是 0 画、别的几样照算，
 *   编号记在 `doc.lacks` 里（一层都不缺就没有这一项）：页面照它知道这一帧没画全，写文件的不许照这样写出去。
 * - `flat`：写出来的那一份没有透明，不给就看原图是不是 JPG 这一类。JPG 另存成 PNG 的给 false。
 * - 照片、小图带圈的只画圈着的那一块，别处透明；`flat` 的，照片底下垫一张和它一样形状的白纸。
 */
export function scene(documents, { n = 1, pieceOf, maskOf = () => null, only = () => true, framed = false, size, sizeOf = () => null, bases, flat }) {
  const canvas = documents.get('canvas'), { kind } = canvas, bare = flat ?? (kind !== 'png' && kind !== 'webp'); // JPG 没有透明
  const cropped = framed ? frameOf(documents) : null, plane = cropped && cropped.way !== 'same' ? cropped : null, held = new Map();
  const [w, h] = size ?? [plane ?? canvas].flatMap((it) => [Math.ceil(it.w / n), Math.ceil(it.h / n)]), doc = { w, h, layers: [] };
  const frame = documents.get('frame'), { round = 0, fill = bare ? '#ffffff' : null } = frame ?? {};
  if (plane) doc.end = { fill, round, flat: bare };
  const shot = plane && shotAt(plane, n, size);
  const small = (v) => Math.round(v / n);
  const layers = layersOf(documents);
  for (const layer of layers) {
    if (!only(layer)) continue;
    // 没有透明的，照片藏了、只露一块，底下是一张白纸：照片在哪它在哪。裁过的，照片露着正正一格的就是那一格，不另摆像素；歪了、拉正了的照取来的那一块哪儿有东西。
    if (layer.kind === 'photo' && bare && (layer.hidden || layer.area)) {
      const color = [255, 255, 255], patch = plane && patchOn(canvas, frame, shot.slice(2));
      if (!plane) doc.layers.push({ id: 'paper', kind: 'fill', color });
      else for (const { w, h, at, data } of patch ? [{ w: patch[2], h: patch[3], at: patch }] : listed(pieceOf(layer))) {
        if (w === 0 || h === 0) continue;
        const code = data ? `${layer.id}:${serialOf(data)}` : 'paper';
        held.set(code, data);
        doc.layers.push({ id: 'paper', kind: 'pixel', color, at: [shot[0] + at[0], shot[1] + at[1]], w, h, px: code, opacity: 1, blend: 'normal' });
      }
    }
    if (layer.hidden) continue;
    const opacity = layer.opacity ?? 1, mask = aim(documents, layer).ok ? maskFor(documents, layer, { canvas, plane, doc, n, sizeOf, maskOf, held }) : undefined;
    if (mask === undefined) continue;
    if (layer.kind === 'adjust') {
      const it = { id: layer.id, kind: 'adjust', adjust: layer.adjust, opacity, blend: layer.blend ?? 'normal' };
      const grid = usesBase(layer.adjust) ? bases?.get(layer.id) : undefined;
      if (grid) {
        it.base = { px: `base:${serialOf(grid)}`, map: lookup(canvas, plane, doc, grid) };
        held.set(it.base.px, grid);
      } else if (usesBase(layer.adjust)) {
        const { shadows, highlights, ...rest } = layer.adjust;
        it.adjust = rest;
      }
      if (mask) it.mask = mask;
      doc.layers.push(it);
      if (!grid && it.adjust !== layer.adjust && opacity !== 0) (doc.lacks ??= []).push(layer.id);
      continue;
    }
    let at = layer.kind === 'photo' ? [0, 0] : layer.at.map(small);
    if (plane && layer.kind === 'photo') at = shot;
    else if (plane) {
      const box = boxOf(documents, layer.id, sizeOf), move = box && offsetOnPlane(plane, box);
      // 中心换不过去、整个在裁掉的地方：不画，光晕也不画。
      if (!move || outOf(plane, [box[0] + move[0], box[1] + move[1], box[2], box[3]]) === 'all') continue;
      at = layer.at.map((v, i) => small(v + move[i]));
    }
    for (const { w, h, at: off, data, glow } of listed(pieceOf(layer))) {
      const code = `${layer.id}:${serialOf(data)}`;
      held.set(code, data);
      const it = { id: layer.id, kind: 'pixel', at: [at[0] + off[0], at[1] + off[1]], w, h, px: code, opacity, blend: layer.blend ?? 'normal' };
      if (mask) it.mask = mask;
      if (layer.glow) it.shadow = { color: glow ?? rgb(layer.glow.color), blur: small(layer.glow.blur), opacity: layer.glow.opacity, dx: small(layer.glow.dx), dy: small(layer.glow.dy) };
      doc.layers.push(it);
    }
  }
  return [doc, (code) => held.get(code)];
}
