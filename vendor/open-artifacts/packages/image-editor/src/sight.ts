// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 哪一层在哪：框、圈、点着谁。像素多大照手上那一份（pieces.ts），还没到的字不知道多大，先当没有。
 *
 * 坐标有两套，页面里只在这一份里换，换的算法是 `lib/image/frame.mjs`：
 * - 原图：文档里记的、和助手说的。不管怎么裁、转、加边，它都不变。
 * - 平面：裁过、转过、加过边以后眼前的那一张，画的、点的都照它；它到屏幕归 camera.ts。没裁过时两套一样。
 * 长在一层里的一点（光标、批注的 `p`）照那一层自己的坐标记：字从 `at` 量起，小图是原料的点，照片就是原图。
 */
import type { LayersCode, PictureCanvas, PictureDocs, PictureFrame, PictureLayer, PicturePlane } from '@openartifactsai/runtime';
import { SOLID, type Layer, type Pieces } from './pieces.ts';

export type Point = [x: number, y: number];
/** 左上右下。 */
export type Bounds = [left: number, top: number, right: number, bottom: number];

const LAYER = 'layers/';
export const layerIn = (docs: PictureDocs, id: string): Layer | null => {
  const found = docs.get(LAYER + id) as PictureLayer | undefined;
  return found ? { ...found, id } : null;
};
/** 裁剪那一份和图层一样能先试着、能收住，这是它的编号：图层的编号里没有 `/`，不会撞上。 */
export const FRAME = '/frame';
export const pathOf = (id: string): string => (id === FRAME ? 'frame' : LAYER + id);
/** 换上这样裁；`null` 是没裁过。 */
export function croppedAs(docs: PictureDocs, frame: PictureFrame | null): PictureDocs {
  const out = new Map(docs);
  if (frame) out.set('frame', frame);
  else out.delete('frame');
  return out;
}
export const seen = (layer: PictureLayer): boolean => !layer.hidden && layer.opacity !== 0;

export const boundsOf = (points: readonly Point[]): Bounds => {
  const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};

/** 手画的一笔 → 一块：直直一拖是框，绕着走是圈。点收进平面里，化简到 120 个以内。 */
export function drawnArea(path: readonly Point[], w: number, h: number, step: number): Point[] {
  const [a, z] = [path[0]!, path.at(-1)!];
  let length = 0;
  for (let i = 1; i < path.length; i++) length += Math.hypot(path[i]![0] - path[i - 1]![0], path[i]![1] - path[i - 1]![1]);
  const far = Math.hypot(z[0] - a[0], z[1] - a[1]);
  const clamp = ([x, y]: Point): Point => [Math.round(Math.min(w, Math.max(0, x))), Math.round(Math.min(h, Math.max(0, y)))];
  if (far > 0 && length < far * 1.25) return ([[a[0], a[1]], [z[0], a[1]], [z[0], z[1]], [a[0], z[1]]] as Point[]).map(clamp);
  return thinned(path.map(clamp), 120, step);
}
/** 挨得近的点去掉几个，剩下的不超过 `most` 个。 */
export function thinned(path: readonly Point[], most: number, step = 1): Point[] {
  for (let apart = step; ; apart *= 1.4) {
    const points: Point[] = [];
    for (const next of path) {
      const last = points.at(-1);
      if (!last || Math.hypot(next[0] - last[0], next[1] - last[1]) >= apart) points.push(next);
    }
    if (points.length <= most) return points;
  }
}
/** 圈上靠右上的那一点：说话的框贴着它出，不压在圈里。 */
export const cornerOf = (points: readonly Point[]): Point => points.reduce((a, b) => (b[0] - b[1] > a[0] - a[1] ? b : a));
/** 整个在外面。 */
export const outside = ([l, t, r, b]: Bounds, [L, T, R, B]: Bounds): boolean => r <= L || b <= T || l >= R || t >= B;
/** 一点在不在一圈凸的点里头：每条边都偏在同一侧。 */
const ringed = (ring: readonly (readonly [number, number])[], [x, y]: readonly [number, number]): boolean => {
  const sides = ring.map(([ax, ay], i) => {
    const [bx, by] = ring[(i + 1) % ring.length]!;
    return (bx - ax) * (y - ay) - (by - ay) * (x - ax);
  });
  return ring.length > 2 && (sides.every((side) => side >= 0) || sides.every((side) => side <= 0));
};
/** 字不缩时量出来的那一块：从 `at` 到左上角有多远、多大。 */
export interface Size { at: Point; w: number; h: number }

export interface Sight {
  /** 从上到下。 */
  list(docs: PictureDocs): Layer[];
  /** 眼前的那一张。没变还是同一个对象。 */
  plane(docs: PictureDocs): PicturePlane;
  /** 平面上的框：字、小图的；圈了一块的调色是圈的框，整张的调色是整张，照片是露着的那一块。字的像素还没到、换不过去是 `null`。 */
  box(docs: PictureDocs, id: string): Bounds | null;
  /** 同一个框，原图上的：要算出新的 `at` 来记的，和交给面板算法的，才用它。 */
  boxOnPaper(docs: PictureDocs, id: string): Bounds | null;
  /** 圈的那一圈此刻在平面的哪；没圈、换不过去是 `null`。 */
  ring(docs: PictureDocs, layer: Layer): Point[] | null;
  /** 圈着照片的一块（批注的、手上圈好的）：原图上的一圈在平面的哪。 */
  loop(docs: PictureDocs, points: readonly Point[]): Point[] | null;
  /** 反过来：平面上圈的，圈着照片的哪一块；一点照片都没圈着是 `null`。 */
  loopOnPaper(docs: PictureDocs, points: readonly Point[]): Point[] | null;
  /** 摆正了的一样东西，原图上的 [x, y, 宽, 高] 在平面的哪。 */
  across(docs: PictureDocs, box: readonly [x: number, y: number, w: number, h: number]): Bounds | null;
  /** 照片的一点（原图的）→ 平面，和反过来。换不过去、记不下来是 `null`。 */
  onPlane(docs: PictureDocs, p: Point): Point | null;
  onPaper(docs: PictureDocs, p: Point): Point | null;
  /** 那一层自己的坐标 → 平面，和反过来。换不过去是 `null`。 */
  toPlane(docs: PictureDocs, layer: Layer, p: Point): Point | null;
  toOwn(docs: PictureDocs, layer: Layer, p: Point): Point | null;
  /** 那一层自己的坐标 → 原图。 */
  toPaper(docs: PictureDocs, layer: Layer, p: Point): Point;
  /** 字、小图的 `at` 看着在平面的哪。 */
  anchor(docs: PictureDocs, layer: Layer): Point | null;
  /** 反过来：要它的 `at` 看着在平面的 `spot`（整数），记下来该是多少。记不下来是 `null`。 */
  atFor(docs: PictureDocs, layer: Layer, spot: Point): Point | null;
  /** 字不缩时多大，照它定画在哪；还没量到是 `null`。 */
  sizeOf(layer: Layer): Size | null;
  /** 在裁掉的地方：平面上一点都露不出来。 */
  cropped(docs: PictureDocs, layer: Layer): boolean;
  /** 圈着的停用了：为什么。 */
  idle(docs: PictureDocs, layer: Layer): string | null;
  /** 那一点有哪几层：真点到的从上到下（字的笔画细，容 `slack`），再是没点到笔画、但落在它框里的字，照片垫底。调色没有自己的画面，点不中，只能从图层里选。 */
  under(docs: PictureDocs, p: Point, slack: number): string[];
}

/** `measure`：新写的字后台还没画好时，页面自己量的，差不到两个点。 */
export function createSight({ doc, frame }: Pick<LayersCode, 'doc' | 'frame'>, pieces: Pick<Pieces, 'held'>, measure: (layer: Layer) => Size | null = () => null): Sight {
  const canvasOf = (docs: PictureDocs): PictureCanvas => docs.get('canvas') as PictureCanvas;
  const planes = new WeakMap<object, { w: number; h: number; plane: PicturePlane }>();
  const plane = (docs: PictureDocs): PicturePlane => {
    const canvas = canvasOf(docs);
    const how = docs.get('frame') as PictureFrame | undefined;
    const kept = planes.get(how ?? canvas);
    if (kept?.w === canvas.w && kept.h === canvas.h) return kept.plane;
    const made = frame.planeOf(canvas, how);
    planes.set(how ?? canvas, { w: canvas.w, h: canvas.h, plane: made });
    return made;
  };
  const whole = (docs: PictureDocs): Bounds => [0, 0, plane(docs).w, plane(docs).h];
  const shot = (docs: PictureDocs): Bounds => {
    const [x, y, w, h] = plane(docs).shot;
    return [x, y, x + w, y + h];
  };
  const list = (docs: PictureDocs): Layer[] => doc.layersOf(docs).reverse();
  /** 字看得见的那一块有多大，照原来的点数：描边、点没点中照它。 */
  const inkOf = (layer: Layer): Size | null => {
    const held = pieces.held(layer);
    if (!held) return null;
    const { n, ink: [left, top, right, bottom], block: { at } } = held;
    return { w: (right - left) * n, h: (bottom - top) * n, at: [(at[0] + left) * n, (at[1] + top) * n] };
  };
  const sizeOf = (layer: Layer): Size | null => {
    const held = pieces.held(layer);
    return held?.same ? held.full : measure(layer) ?? held?.full ?? null;
  };
  const free = ({ kind }: PictureLayer): boolean => kind === 'text' || kind === 'picture';

  /* ---- 原图 ---- */

  /** 定画在哪用的框：跟着照片走的是它的正中。 */
  const rect = (layer: Layer): [number, number, number, number] | null => {
    const { at, w, h } = layer.kind === 'picture' ? { at: [0, 0], w: layer.size![0], h: layer.size![1] } : sizeOf(layer) ?? {};
    return at ? [layer.at![0] + at[0]!, layer.at![1] + at[1]!, w!, h!] : null;
  };
  /** 圈了一块的调色跟着它圈的那样东西走。 */
  const mapOf = (docs: PictureDocs, layer: Layer): readonly number[] => {
    const now = layer.area ? doc.aim(docs, layer) : null;
    return now ? (now.ok ? now.map : [1, 0, 0, 1, 0, 0]) : doc.matrixOf(layer);
  };
  const ringOnPaper = (docs: PictureDocs, layer: Layer): Point[] => layer.area!.points.map((point) => doc.apply(mapOf(docs, layer), point));
  const boxOnPaper = (docs: PictureDocs, id: string): Bounds | null => {
    const layer = layerIn(docs, id);
    if (!layer) return null;
    if (layer.area) return boundsOf(ringOnPaper(docs, layer));
    const at = doc.boxOf(docs, id, () => inkOf(layer));
    return at && [at[0], at[1], at[0] + at[2], at[1] + at[3]];
  };

  /* ---- 平面 ---- */

  const offset = (docs: PictureDocs, layer: Layer): Point | null => {
    const at = rect(layer);
    return at && frame.offsetOnPlane(plane(docs), at);
  };
  /** 圈着的只有一个字、一张小图：跟着它走，不跟着照片走。 */
  const onto = (docs: PictureDocs, layer: Layer): Layer | null => {
    const about = layer.area?.about ?? [];
    const it = about.length === 1 && doc.aim(docs, layer).ok ? layerIn(docs, about[0]!.layer) : null;
    return it && free(it) ? it : null;
  };
  const by = (p: Point, move: Point | null, way: 1 | -1 = 1): Point | null => move && [p[0] + way * move[0], p[1] + way * move[1]];
  const ring = (docs: PictureDocs, layer: Layer): Point[] | null => {
    if (!layer.area) return null;
    const about = doc.aim(docs, layer).ok ? layer.area.about ?? [] : [];
    return frame.ringOnPlane(docs, plane(docs), about, ringOnPaper(docs, layer), (id) => {
      const it = layerIn(docs, id);
      return it && rect(it);
    })?.points ?? null;
  };
  const box = (docs: PictureDocs, id: string): Bounds | null => {
    const layer = layerIn(docs, id);
    if (!layer) return null;
    if (layer.area) {
      const points = ring(docs, layer);
      return points && boundsOf(points);
    }
    if (layer.kind === 'photo') return shot(docs);
    if (layer.kind === 'adjust') return whole(docs);
    const [at, move] = [boxOnPaper(docs, id), offset(docs, layer)];
    return at && move && [at[0] + move[0], at[1] + move[1], at[2] + move[0], at[3] + move[1]];
  };
  const toPlane = (docs: PictureDocs, layer: Layer, p: Point): Point | null => {
    const at = doc.apply(mapOf(docs, layer), p);
    const it = free(layer) ? layer : onto(docs, layer);
    return it ? by(at, offset(docs, it)) : frame.toPlane(plane(docs), at);
  };

  return {
    list, plane, ring, box, boxOnPaper, toPlane, sizeOf,
    loop: (docs, points) => frame.ringOnPlane(docs, plane(docs), [], points, () => null)?.points ?? null,
    loopOnPaper: (docs, points) => frame.ringOnPaper(canvasOf(docs), plane(docs), points),
    across(docs, at) {
      const move = frame.offsetOnPlane(plane(docs), at);
      return move && [at[0] + move[0], at[1] + move[1], at[0] + move[0] + at[2], at[1] + move[1] + at[3]];
    },
    onPlane: (docs, p) => frame.toPlane(plane(docs), p),
    onPaper: (docs, p) => frame.toPaper(plane(docs), p),
    toOwn(docs, layer, p) {
      const it = free(layer) ? layer : onto(docs, layer);
      const at = it ? by(p, offset(docs, it), -1) : frame.toPaper(plane(docs), p);
      return at && doc.apply(doc.inverse(mapOf(docs, layer)), at);
    },
    toPaper: (docs, layer, p) => doc.apply(mapOf(docs, layer), p),
    anchor: (docs, layer) => by(layer.at!, offset(docs, layer)),
    atFor(docs, layer, spot) {
      const at = rect(layer);
      return at && by(layer.at!, frame.offsetOnPaper(plane(docs), at, [spot[0] + at[0] - layer.at![0], spot[1] + at[1] - layer.at![1]]));
    },
    cropped(docs, layer) {
      if (layer.area ? doc.aim(docs, layer).ok : free(layer) && rect(layer) !== null) {
        const at = box(docs, layer.id);
        return at === null ? layer.area !== undefined || offset(docs, layer) === null : outside(at, whole(docs));
      }
      return false;
    },
    idle(docs, layer) {
      const now = layer.area ? doc.aim(docs, layer) : null;
      return now && !now.ok ? now.why : null;
    },
    under(docs, p, slack) {
      const within = ([l, t, r, b]: Bounds, [x, y]: Point): boolean => x >= l && y >= t && x < r && y < b;
      if (!within(whole(docs), p)) return [];
      // 照片点没点中只看那一点在不在照片里，不问记不记得下：特别长的图远处超出了能记的坐标，照样是照片。
      const photo = within(shot(docs), p) && ringed(frame.outlineOf(canvasOf(docs), plane(docs)), p);
      const shown = list(docs).filter((layer) => layer.kind !== 'adjust' && seen(layer));
      const inked = (layer: Layer): boolean => {
        const [held, at] = [pieces.held(layer), by(p, offset(docs, layer), -1)];
        if (!held || !at) return false;
        const { n, block } = held;
        const [u, v] = [(at[0] - layer.at![0]) / n - block.at[0], (at[1] - layer.at![1]) / n - block.at[1]];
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
        return at !== null && within(at, p);
      };
      const things = shown.filter(({ kind }) => kind !== 'photo');
      const hit = things.filter(inked);
      // 真点到的在前；落在字缝里的随后；照片垫底。
      return [...hit, ...things.filter((layer) => !hit.includes(layer) && around(layer)), ...shown.filter(({ kind }) => kind === 'photo' && photo)].map(({ id }) => id);
    },
  };
}
