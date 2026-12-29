// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 哪一层在哪：框、圈、点着谁。坐标都是画布的。像素多大照手上那一份（pieces.ts），还没到的字不知道多大，先当没有。
 */
import type { LayersCode, PictureDocs, PictureLayer } from '@openartifactsai/runtime';
import { SOLID, type Layer, type Pieces } from './pieces.ts';

export type Point = [x: number, y: number];
/** 左上右下。 */
export type Bounds = [left: number, top: number, right: number, bottom: number];

const LAYER = 'layers/';
export const layerIn = (docs: PictureDocs, id: string): Layer | null => {
  const found = docs.get(LAYER + id) as PictureLayer | undefined;
  return found ? { ...found, id } : null;
};
export const pathOf = (id: string): string => LAYER + id;
export const seen = (layer: PictureLayer): boolean => !layer.hidden && layer.opacity !== 0;

export const boundsOf = (points: readonly Point[]): Bounds => {
  const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};

/** 手画的一笔 → 一块：直直一拖是框，绕着走是圈。点收进画面里，化简到 120 个以内。 */
export function drawnArea(path: readonly Point[], w: number, h: number, step: number): Point[] {
  const [a, z] = [path[0]!, path.at(-1)!];
  let length = 0;
  for (let i = 1; i < path.length; i++) length += Math.hypot(path[i]![0] - path[i - 1]![0], path[i]![1] - path[i - 1]![1]);
  const far = Math.hypot(z[0] - a[0], z[1] - a[1]);
  const clamp = ([x, y]: Point): Point => [Math.round(Math.min(w, Math.max(0, x))), Math.round(Math.min(h, Math.max(0, y)))];
  if (far > 0 && length < far * 1.25) return ([[a[0], a[1]], [z[0], a[1]], [z[0], z[1]], [a[0], z[1]]] as Point[]).map(clamp);
  for (let apart = step; ; apart *= 1.4) {
    const points: Point[] = [];
    for (const one of path) {
      const next = clamp(one);
      const last = points.at(-1);
      if (!last || Math.hypot(next[0] - last[0], next[1] - last[1]) >= apart) points.push(next);
    }
    if (points.length <= 120) return points;
  }
}
/** 圈上靠右上的那一点：说话的框贴着它出，不压在圈里。 */
export const cornerOf = (points: readonly Point[]): Point => points.reduce((a, b) => (b[0] - b[1] > a[0] - a[1] ? b : a));

export interface Sight {
  /** 从上到下。 */
  list(docs: PictureDocs): Layer[];
  /** 字、小图的框；圈了一块的调色是圈的框，整张的调色、原图是整张。字的像素还没到是 `null`。 */
  box(docs: PictureDocs, id: string): Bounds | null;
  /** 圈的那一圈此刻在哪；没圈是 `null`。 */
  ring(docs: PictureDocs, layer: Layer): Point[] | null;
  /** 圈着的停用了：为什么。 */
  idle(docs: PictureDocs, layer: Layer): string | null;
  /** 那一点有哪几层：真点到的从上到下（字的笔画细，容 `slack`），再是没点到笔画、但落在它框里的字，照片垫底。调色没有自己的画面，点不中，只能从图层里选。 */
  under(docs: PictureDocs, p: Point, slack: number): string[];
}

export function createSight({ doc }: LayersCode, pieces: Pieces): Sight {
  const paper = (docs: PictureDocs): Bounds => {
    const { w, h } = docs.get('canvas') as { w: number; h: number };
    return [0, 0, w, h];
  };
  const list = (docs: PictureDocs): Layer[] => doc.layersOf(docs).reverse();
  /** 字看得见的那一块有多大，照原来的点数。 */
  const sizeOf = (layer: Layer): { w: number; h: number; at: Point } | null => {
    const held = pieces.held(layer);
    if (!held) return null;
    const { n, ink: [left, top, right, bottom], block: { at } } = held;
    return { w: (right - left) * n, h: (bottom - top) * n, at: [(at[0] + left) * n, (at[1] + top) * n] };
  };
  const ring = (docs: PictureDocs, layer: Layer): Point[] | null => {
    if (!layer.area) return null;
    const now = doc.aim(docs, layer);
    return now.ok ? layer.area.points.map((point) => doc.apply(now.map, point)) : layer.area.points;
  };
  const box = (docs: PictureDocs, id: string): Bounds | null => {
    const layer = layerIn(docs, id);
    if (!layer) return null;
    const points = ring(docs, layer);
    if (points) return boundsOf(points);
    if (layer.kind === 'adjust' || layer.kind === 'photo') return paper(docs);
    const at = doc.boxOf(docs, id, () => sizeOf(layer));
    return at && [at[0], at[1], at[0] + at[2], at[1] + at[3]];
  };

  return {
    list, ring, box,
    idle(docs, layer) {
      const now = layer.area ? doc.aim(docs, layer) : null;
      return now && !now.ok ? now.why : null;
    },
    under(docs, p, slack) {
      const [, , w, h] = paper(docs);
      if (p[0] < 0 || p[1] < 0 || p[0] >= w || p[1] >= h) return [];
      const shown = list(docs).filter((layer) => layer.kind !== 'adjust' && seen(layer));
      const inked = (layer: Layer): boolean => {
        const held = pieces.held(layer);
        if (!held) return false;
        const { n, block } = held;
        const [u, v] = [(p[0] - layer.at![0]) / n - block.at[0], (p[1] - layer.at![1]) / n - block.at[1]];
        const r = layer.kind === 'text' ? slack / n : 0;
        const step = Math.max(1, r / 3);
        for (let y = -r; y <= r; y += step) for (let x = -r; x <= r; x += step) {
          const [X, Y] = [Math.floor(u + x), Math.floor(v + y)];
          if (X >= 0 && Y >= 0 && X < block.w && Y < block.h && block.data[(Y * block.w + X) * 4 + 3]! >= SOLID) return true;
        }
        return false;
      };
      const around = ({ kind, id }: Layer): boolean => {
        const at = kind === 'text' ? box(docs, id) : null;
        return at !== null && p[0] >= at[0] && p[1] >= at[1] && p[0] < at[2] && p[1] < at[3];
      };
      const things = shown.filter(({ kind }) => kind !== 'photo');
      const hit = things.filter(inked);
      // 真点到的在前；落在字缝里的随后；照片垫底。
      return [...hit, ...things.filter((layer) => !hit.includes(layer) && around(layer)), ...shown.filter(({ kind }) => kind === 'photo')].map(({ id }) => id);
    },
  };
}
