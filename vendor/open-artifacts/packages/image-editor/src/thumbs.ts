// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 图层每行前面的小图：照片、小图照原样缩小，字取头两三个，圈了一块的调色把圈外压暗，整张调色画一个半圆。 */
import type { LayersCode, PictureArea, PictureCanvas, PictureDocs, PictureFrame, PictureLayer } from '@openartifactsai/runtime';
import type { Masks } from './masks.ts';
import { TILE, type Layer, type Pieces } from './pieces.ts';
import { boundsOf, layerIn } from './sight.ts';

/** 画多大；页面上摆成一半，高分屏上才清楚。 */
export const SIDE = 72;
const KEEP = 120;

/** 头两三个字：在字和字中间的空当断开，不切到半个字。`ink` 左上右下。 */
function firstWords(data: Uint8Array | Uint8ClampedArray, w: number, [left, top, right, bottom]: [number, number, number, number], most: number): number {
  for (let x = Math.min(right - 1, Math.floor(left + most)); x > left + most * 0.35; x--) {
    let clear = true;
    for (let y = top; y < bottom && clear; y++) clear = data[(y * w + x) * 4 + 3]! <= 8;
    if (clear) return x - left;
  }
  return most;
}

/** 从 `from` 起 `side` 个点，落在 0～`most` 里的那一段经过哪几块。 */
const tilesFrom = (from: number, side: number, most: number): number[] => {
  const [first, last] = [Math.max(0, from), Math.min(most, from + side) - 1].map((at) => Math.floor(at / TILE)) as [number, number];
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
};

export interface Thumbs {
  /** 这一层的小图；像素还没到是 `null`。没变的给同一张。 */
  of(docs: PictureDocs, layer: Layer): HTMLCanvasElement | null;
  stop(): void;
}

/** 大图先隔着取到长边不过一千点：整张另开一块画布，手机上要多占几十 MB，就为画六十四个点。 */
function thinnedOut(w: number, h: number, data: Uint8Array): [w: number, h: number, data: Uint8Array] {
  const step = Math.floor(Math.max(w, h) / 512);
  if (step < 2) return [w, h, data];
  const [W, H] = [Math.max(1, Math.floor(w / step)), Math.max(1, Math.floor(h / step))];
  const [from, out] = [new Uint32Array(data.buffer, data.byteOffset, w * h), new Uint32Array(W * H)];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out[y * W + x] = from[y * step * w + x * step]!;
  return [W, H, new Uint8Array(out.buffer)];
}

export function createThumbs({ core, scene: { scene: sceneOf }, frame: { planeOf }, doc: { ringOf } }: LayersCode, pieces: Pieces, masks: Pick<Masks, 'of' | 'coming'>): Thumbs {
  const kept = new Map<string, HTMLCanvasElement>();
  /** 一张小画布。`data` 是照文件自己的数合成的像素，和舞台一样换成屏幕认得的再贴。 */
  const sheet = (w: number, h: number, data?: Uint8Array | Uint8ClampedArray): HTMLCanvasElement => {
    const node = document.createElement('canvas');
    [node.width, node.height] = [w, h];
    if (data) {
      const { space, paint } = pieces.color()!;
      node.getContext('2d', { colorSpace: space })!.putImageData(new ImageData(paint(new Uint8ClampedArray(data)), w, h, { colorSpace: space }), 0, 0);
    }
    return node;
  };
  /** 照片怎么裁的。四边、底色、圆角不管：小图上看的是照片。 */
  const cutOf = (docs: PictureDocs): PictureFrame => {
    const { box, pose } = (docs.get('frame') ?? {}) as PictureFrame;
    return { ...(box ? { box } : {}), ...(pose ? { pose } : {}) };
  };
  /** 圈里圈外：一块地方摆在正中、最长 52 点，圈外压暗。反过来的压暗圈里。 */
  function shade(g: CanvasRenderingContext2D, area: PictureArea): boolean {
    const dim = 'rgba(20,20,24,.62)';
    if (area.type !== 'pixels') {
      const ring = ringOf(area);
      const [left, top, right, bottom] = boundsOf(ring);
      const [w, h] = [Math.max(1, right - left), Math.max(1, bottom - top)];
      const k = Math.min(52 / w, 52 / h);
      g.fillStyle = dim;
      g.beginPath();
      if (!area.invert) g.rect(0, 0, SIDE, SIDE);
      ring.forEach(([x, y], i) => g[i ? 'lineTo' : 'moveTo']((SIDE - w * k) / 2 + (x - left) * k, (SIDE - h * k) / 2 + (y - top) * k));
      g.closePath();
      g.fill('evenodd');
      return true;
    }
    const grid = masks.of({ area });
    if (!grid) return false;
    const { w, h, data } = grid;
    const k = Math.min(52 / w, 52 / h);
    const out = g.createImageData(SIDE, SIDE);
    for (let y = 0, at = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++, at += 4) {
      const [i, j] = [Math.floor((x + 0.5 - SIDE / 2) / k + w / 2), Math.floor((y + 0.5 - SIDE / 2) / k + h / 2)];
      const inside = i >= 0 && j >= 0 && i < w && j < h ? data[j * w + i]! : 0;
      [out.data[at], out.data[at + 1], out.data[at + 2]] = [20, 20, 24];
      out.data[at + 3] = 0.62 * (area.invert ? inside : 255 - inside);
    }
    const veil = sheet(SIDE, SIDE);
    veil.getContext('2d')!.putImageData(out, 0, 0);
    g.drawImage(veil, 0, 0);
    return true;
  }
  /** 照片中间一块正方的，照裁过的样子。 */
  function photo(docs: PictureDocs): HTMLCanvasElement | null {
    const layer = layerIn(docs, 'photo');
    const canvas = docs.get('canvas') as PictureCanvas;
    if (!layer) return null;
    const n = pieces.coarse();
    const cut = cutOf(docs);
    const plane = planeOf(canvas, cut);
    const [w, h] = [Math.ceil(plane.w / n), Math.ceil(plane.h / n)];
    const step = Math.max(1, Math.floor(Math.min(w, h) / SIDE));
    const side = SIDE * step;
    const [left, top] = [(w - side) >> 1, Math.round((h - side) * 0.42)];
    // 问的是真要画的那几块：整块在照片外面的一开头就算到了，头几块到了不等于中间的到了。
    if (tilesFrom(top, side, h).some((y) => tilesFrom(left, side, w).some((x) => !pieces.has(n, [x, y])))) return null;
    if (layer.area && !masks.of(layer) && layer.area.type === 'pixels') return null;
    const { hidden: _, id: __, ...bare } = layer;
    const [scene, get] = sceneOf(new Map<string, PictureCanvas | PictureFrame | PictureLayer>([['canvas', canvas], ['frame', cut], ['layers/photo', bare]]), { n, framed: true, maskOf: masks.of, pieceOf: (one) => pieces.of(n, one) });
    return sheet(SIDE, SIDE, core.render(scene, get, left, top, SIDE, SIDE, step));
  }
  function draw(docs: PictureDocs, layer: Layer): HTMLCanvasElement | null {
    if (layer.kind === 'photo') return photo(docs);
    const node = sheet(SIDE, SIDE);
    const g = node.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    if (layer.kind === 'adjust') {
      if (layer.area) {
        const under = photo(docs);
        if (!under) return null;
        g.drawImage(under, 0, 0);
        if (!shade(g, layer.area)) return null;
        return node;
      }
      g.fillStyle = '#f1f1f3';
      g.fillRect(0, 0, SIDE, SIDE);
      g.lineWidth = 4;
      g.fillStyle = g.strokeStyle = Number(layer.adjust?.warm) > 0 ? '#e08a2c' : '#55555c';
      g.beginPath();
      g.arc(36, 36, 19, 0, 7);
      g.stroke();
      g.beginPath();
      g.arc(36, 36, 19, -Math.PI / 2, Math.PI / 2);
      g.fill();
      return node;
    }
    const held = pieces.held(layer);
    if (!held) return null;
    const { ink, n } = held;
    if (layer.kind === 'picture') {
      const [w, h, data] = thinnedOut(held.block.w, held.block.h, held.block.data);
      const k = Math.min(64 / w, 64 / h);
      g.fillStyle = '#fbf7f0';
      g.fillRect(0, 0, SIDE, SIDE);
      g.drawImage(sheet(w, h, data), (SIDE - w * k) / 2, (SIDE - h * k) / 2, w * k, h * k);
      return node;
    }
    const { block: { w, h, data } } = held;
    const { color, size } = layer.text!;
    g.fillStyle = parseInt(color.slice(1, 3), 16) > 170 ? '#6d6a66' : '#fbf7f0'; // 浅字垫深底
    g.fillRect(0, 0, SIDE, SIDE);
    const [left, top, right, bottom] = ink;
    const tall = Math.min(bottom - top, (size / n) * 1.2);
    const wide = right - left <= tall * 2.6 ? right - left : firstWords(data, w, ink, tall * 2.5);
    const k = Math.min(60 / wide, 40 / tall);
    g.drawImage(sheet(w, h, data), left, top, wide, tall, (SIDE - wide * k) / 2, (SIDE - tall * k) / 2, wide * k, tall * k);
    return node;
  }
  const of = (docs: PictureDocs, layer: Layer): HTMLCanvasElement | null => {
    const base = docs.get('canvas') as PictureCanvas;
    const held = pieces.held(layer);
    const cut = planeOf(base, cutOf(docs)).key;
    const photo = [base.src, cut, layerIn(docs, 'photo')?.area];
    // 羽化在这么小的图上看不出。
    const key = JSON.stringify(layer.kind === 'photo' ? photo : layer.kind === 'adjust' ? [Number(layer.adjust?.warm) > 0, layer.area && [{ ...layer.area, feather: 0 }, photo]] : [held?.key, held?.block.w]);
    if (!kept.has(key)) {
      const node = pieces.color() ? draw(docs, layer) : null;
      if (!node) return null;
      if (kept.size > KEEP) kept.clear();
      kept.set(key, node);
    }
    return kept.get(key)!;
  };
  return {
    of,
    stop() {
      for (const one of kept.values()) one.width = one.height = 0;
      kept.clear();
    },
  };
}
