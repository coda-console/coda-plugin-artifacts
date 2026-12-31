// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 哪一层在哪：框、圈、点着谁。像素多大照手上那一份（pieces.ts），还没到的字不知道多大，先当没有。
 *
 * 坐标有两套，页面里只在这一份里换，换的算法是 `lib/image/frame.mjs`：
 * - 原图：文档里记的、和助手说的。不管怎么裁、转、加边，它都不变。
 * - 平面：裁过、转过、加过边以后眼前的那一张，画的、点的都照它；它到屏幕归 camera.ts。没裁过时两套一样。
 * 圈分两问：这一层占着画面的哪（{@link Sight.box}），它的圈在哪（{@link Sight.ring}）。字、小图占的总是自己那一整张的框，露出来几成都一样；
 * 照片、调色没有自己的框，圈了就占圈着的那一块（{@link tied}）。
 * 长在一层里的一点（光标、批注的 `p`）照那一层自己的坐标记：字从 `at` 量起，小图是原料的点，照片就是原图。
 */
import type { LayersCode, PictureArea, PictureCanvas, PictureDocs, PictureFrame, PictureLayer, PictureMask, PicturePlane } from '@openartifactsai/runtime';
import { SOLID, type Layer, type Pieces } from './pieces.ts';

export type Point = [x: number, y: number];
/** 圈着的一块是哪儿：不说羽化、跟着谁。手上圈好的、批注说的，都是圈在照片上的。 */
export type Loop = { invert?: true } & ({ type: 'polygon'; points: Point[] } | { type: 'pixels'; px: string; box: [x: number, y: number, w: number, h: number]; /** 几格，先画着的时候要；文件里的由模块自己量。 */ of?: [w: number, h: number] });
/** 圈在照片上的一圈点，写成这样。 */
export const loopOf = (points: Point[], invert: boolean): Loop => ({ type: 'polygon', points, ...(invert ? { invert: true } : {}) });
/** 从外面来的（批注的位置、助手指着的）：认不出是 `null`。早先存下的圈没写 `type`。 */
export function loopIn(area: unknown): Loop | null {
  const { type, points, px, box, invert } = (area ?? {}) as Record<string, unknown>;
  const outside = invert === true ? { invert } as const : {};
  if (type === 'pixels') return typeof px === 'string' && Array.isArray(box) ? { type, px, box: box as [number, number, number, number], ...outside } : null;
  return Array.isArray(points) ? { type: 'polygon', points: points as Point[], ...outside } : null;
}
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

/** 有自己的框：字、小图。 */
const free = ({ kind }: PictureLayer): boolean => kind === 'text' || kind === 'picture';
/** 占着的就是圈着的那一块：照片、调色的圈。有自己框的，圈只管露哪，不管占哪，没有这一份。 */
export const tied = (layer: PictureLayer): PictureArea | undefined => (free(layer) ? undefined : layer.area);
/** 人能动手改的那一圈：占着的就是它的，和圈钉在照片上的小图（换的背景）。圈着自己的小图不给。 */
export const mendable = (layer: PictureLayer): PictureArea | undefined => tied(layer) ?? (layer.area?.about[0]?.layer === 'photo' ? layer.area : undefined);

export const boundsOf = (points: readonly Point[]): Bounds => {
  const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};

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
  /** 平面上的框：字、小图的，露着几成都是整张；圈了一块的调色是圈的框，整张的调色是整张，照片是露着的那一块。字的像素还没到、换不过去是 `null`。 */
  box(docs: PictureDocs, id: string): Bounds | null;
  /** 同一个框，原图上的：要算出新的 `at` 来记的，和交给面板算法的，才用它。 */
  boxOnPaper(docs: PictureDocs, id: string): Bounds | null;
  /** 圈的那一圈此刻在平面的哪；没圈、换不过去是 `null`。 */
  ring(docs: PictureDocs, layer: Layer): Point[] | null;
  /**
   * 圈着的一层连羽化化开的那一圈，在缩到 `n` 分之一的画布上最多画到哪。反过来的，有自己框的（换的背景）照它的框，别的哪儿都算，和没圈、换不过去一样是 `null`。
   * 和合成单子里蒙版的框是一个算法（core.mjs 的 boundsOf）：那一层没进单子的时候照它。
   */
  reach(docs: PictureDocs, layer: Layer, n: number): Bounds | null;
  /** 圈着照片的一块（批注的、手上圈好的）：它在平面的哪。按像素存的是它的框，真的边在 rims.ts。 */
  loop(docs: PictureDocs, area: Loop): Point[] | null;
  /** 圈的那一刻的坐标 → 平面，九个数。换不过去（跟着的字还没量到）是 `null`。`rider`：跟着哪一层走，跟着照片的是 `null`。 */
  spread(docs: PictureDocs, layer: Layer): { map: readonly number[]; rider: string | null } | null;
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
  /** 那一点有哪几层：真点到的从上到下（字的笔画细，容 `slack`），再是没点到笔画、但落在它框里的字，照片垫底。调色没有自己的画面，点不中，只能从图层里选。小图只露一块的，挖空的地方点不中。 */
  under(docs: PictureDocs, p: Point, slack: number): string[];
  /** 平面上的一点，这一层的圈让不让它露出来，和画的同一个算法；盖到一半以上算露着，没圈的都算。蒙版还没到是 `null`。羽化很大时一问要上百毫秒，同一份文档里问过的记着。 */
  shows(docs: PictureDocs, layer: Layer, p: Point): boolean | null;
  /** 只露一块的小图上，离 `p` 最近的、露着的一点；本来就露着、还答不出、找不着，都是 `p`。照片、调色的不挪。`rough`：手正拖着，羽化先不算，松手再问准的。 */
  shown(docs: PictureDocs, layer: Layer, p: Point, rough?: boolean): Point;
}

/** 找露着的一点：框里横竖各看几处。 */
const LOOKS = 24;

/** `measure`：新写的字后台还没画好时，页面自己量的，差不到两个点。`maskOf`：按像素存的圈那一张蒙版，还没到是 `null`。 */
export function createSight({ doc, frame, scene }: Pick<LayersCode, 'doc' | 'frame' | 'scene'>, pieces: Pick<Pieces, 'held'>, measure: (layer: Layer) => Size | null = () => null, maskOf: (layer: PictureLayer) => PictureMask | null = () => null): Sight {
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

  /* ---- 原图 ---- */

  /** 定画在哪用的框：跟着照片走的是它的正中。 */
  const rect = (layer: Layer): [number, number, number, number] | null => {
    const { at, w, h } = layer.kind === 'picture' ? { at: [0, 0], w: layer.size![0], h: layer.size![1] } : sizeOf(layer) ?? {};
    return at ? [layer.at![0] + at[0]!, layer.at![1] + at[1]!, w!, h!] : null;
  };
  /** 圈了一块的跟着它圈的那样东西走。跟着谁、怎么换只问 `frame.followed`。 */
  const follow = (docs: PictureDocs, layer: Layer) => frame.followed(docs, plane(docs), layer, (id) => {
    const it = layerIn(docs, id);
    return it && rect(it);
  });
  const mapOf = (docs: PictureDocs, layer: Layer): readonly number[] => (tied(layer) ? follow(docs, layer).map : doc.matrixOf(layer));
  const ringOnPaper = (docs: PictureDocs, layer: Layer): Point[] => doc.ringOf(layer.area!).map((point) => doc.apply(mapOf(docs, layer), point));
  const boxOnPaper = (docs: PictureDocs, id: string): Bounds | null => {
    const layer = layerIn(docs, id);
    if (!layer) return null;
    if (tied(layer)) return boundsOf(ringOnPaper(docs, layer));
    const at = doc.boxOf(docs, id, () => inkOf(layer));
    return at && [at[0], at[1], at[0] + at[2], at[1] + at[3]];
  };

  /* ---- 平面 ---- */

  const offset = (docs: PictureDocs, layer: Layer): Point | null => {
    const at = rect(layer);
    return at && frame.offsetOnPlane(plane(docs), at);
  };
  /** 照哪一层挪到平面上：有自己框的是它自己；圈着的只有一个字、一张小图，跟着那一层走；跟着照片走的是 `null`。 */
  const onto = (docs: PictureDocs, layer: Layer): Layer | null => {
    if (free(layer)) return layer;
    const id = tied(layer) ? follow(docs, layer).rider : null;
    return id === null ? null : layerIn(docs, id);
  };
  const by = (p: Point, move: Point | null, way: 1 | -1 = 1): Point | null => move && [p[0] + way * move[0], p[1] + way * move[1]];
  const ring = (docs: PictureDocs, layer: Layer): Point[] | null => (layer.area ? follow(docs, layer).ring(doc.ringOf(layer.area))?.points ?? null : null);
  const box = (docs: PictureDocs, id: string): Bounds | null => {
    const layer = layerIn(docs, id);
    if (!layer) return null;
    if (tied(layer)) {
      const points = ring(docs, layer);
      return points && boundsOf(points);
    }
    if (layer.kind === 'photo') return boundsOf(frame.visibleOf(canvasOf(docs), plane(docs))); // 收得下的裁剪里总露着一块
    if (layer.kind === 'adjust') return whole(docs);
    const [at, move] = [boxOnPaper(docs, id), offset(docs, layer)];
    return at && move && [at[0] + move[0], at[1] + move[1], at[2] + move[0], at[3] + move[1]];
  };
  const toPlane = (docs: PictureDocs, layer: Layer, p: Point): Point | null => {
    const at = doc.apply(mapOf(docs, layer), p);
    const it = onto(docs, layer);
    return it ? by(at, offset(docs, it)) : frame.toPlane(plane(docs), at);
  };

  /* ---- 露没露 ---- */

  const asked = new WeakMap<PictureDocs, Map<string, boolean>>();
  const shows = (docs: PictureDocs, layer: Layer, p: Point): boolean | null => {
    if (!layer.area) return true;
    const known = asked.get(docs) ?? new Map<string, boolean>();
    asked.set(docs, known);
    const key = `${layer.id} ${Math.floor(p[0])} ${Math.floor(p[1])}`;
    const had = known.get(key);
    if (had !== undefined) return had;
    const now = scene.showsAt(docs, layer, p, { maskOf, sizeOf });
    if (now !== null) known.set(key, now); // 蒙版到了，文档还是这一份：没答上的不记
    return now;
  };
  function shown(docs: PictureDocs, layer: Layer, p: Point, rough = false): Point {
    if (!layer.area || tied(layer)) return p; // 占着的就是圈着的那一块：说它就是说那一块，不用挪
    // 不算羽化的那一问不到半毫秒，不记：文档里没有这样一层。
    const plain: Layer = { ...layer, area: { ...layer.area, feather: 0 } };
    const bare = (at: Point): boolean | null => scene.showsAt(docs, plain, at, { maskOf, sizeOf });
    if ((rough ? bare(p) : shows(docs, layer, p)) !== false) return p;
    const at = box(docs, layer.id);
    if (!at) return p;
    const [, , W, H] = whole(docs);
    const [l, t, r, b] = [Math.max(at[0], 0), Math.max(at[1], 0), Math.min(at[2], W), Math.min(at[3], H)];
    const spots = Array.from({ length: LOOKS ** 2 }, (_, i): Point => [l + ((i % LOOKS + 0.5) * (r - l)) / LOOKS, t + ((Math.floor(i / LOOKS) + 0.5) * (b - t)) / LOOKS]);
    const far = ([x, y]: Point, [u, v]: Point): number => Math.hypot(x - u, y - v);
    spots.sort((a, b) => far(a, p) - far(b, p));
    const first = spots.find((spot) => bare(spot));
    if (!first || rough || shows(docs, layer, first)) return first ?? p;
    // 羽化得很开，挨着边的都淡了：去离边最远的那一处。
    const all = spots.map((spot) => ({ spot, open: bare(spot) }));
    const shut = all.filter(({ open }) => !open);
    const deep = (spot: Point): number => Math.min(...shut.map((one) => far(one.spot, spot)));
    return all.filter(({ open }) => open).map(({ spot }) => ({ spot, room: deep(spot) })).reduce((a, b) => (b.room > a.room ? b : a)).spot;
  }

  return {
    list, plane, ring, box, boxOnPaper, toPlane, sizeOf, shows, shown,
    reach(docs, layer, n) {
      const { area } = layer;
      const it = area && !area.invert ? follow(docs, layer).ring(doc.ringOf(area)) : null;
      const at = it ? boundsOf(it.points as Point[]) : area?.invert && free(layer) ? box(docs, layer.id) : null;
      if (!at) return null;
      const [l, t, r, b] = at;
      const more = it ? Math.ceil((Math.min(500, area!.feather * it.grow) / n) * 2.2) + 2 : 1;
      return [Math.floor(l / n) - more, Math.floor(t / n) - more, Math.ceil(r / n) + more, Math.ceil(b / n) + more];
    },
    loop: (docs, area) => frame.ringOnPlane(docs, plane(docs), [], doc.ringOf(area as PictureArea), () => null)?.points ?? null,
    spread(docs, layer) {
      const { map, rider, by: move } = follow(docs, layer);
      const [a, b, c, d, e, f] = map as [number, number, number, number, number, number];
      if (rider !== null && !move) return null; // 跟着的字还没量到
      return { map: frame.KIT.times(move ? [1, 0, move[0], 0, 1, move[1], 0, 0, 1] : plane(docs).map, [a, c, e, b, d, f, 0, 0, 1]), rider };
    },
    loopOnPaper: (docs, points) => frame.ringOnPaper(canvasOf(docs), plane(docs), points),
    across(docs, at) {
      const move = frame.offsetOnPlane(plane(docs), at);
      return move && [at[0] + move[0], at[1] + move[1], at[0] + move[0] + at[2], at[1] + move[1] + at[3]];
    },
    onPlane: (docs, p) => frame.toPlane(plane(docs), p),
    onPaper: (docs, p) => frame.toPaper(plane(docs), p),
    toOwn(docs, layer, p) {
      const it = onto(docs, layer);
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
      if (tied(layer) ? doc.aim(docs, layer).ok : free(layer) && rect(layer) !== null) {
        const at = box(docs, layer.id);
        return at === null ? tied(layer) !== undefined || offset(docs, layer) === null : outside(at, whole(docs));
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
      const [x, y, w, h] = plane(docs).shot;
      const photo = within([x, y, x + w, y + h], p) && ringed(frame.outlineOf(canvasOf(docs), plane(docs)), p);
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
      const hit = things.filter((layer) => inked(layer) && shows(docs, layer, p) === true);
      // 真点到的在前；落在字缝里的随后；照片垫底。
      return [...hit, ...things.filter((layer) => !hit.includes(layer) && around(layer)), ...shown.filter(({ kind }) => kind === 'photo' && photo)].map(({ id }) => id);
    },
  };
}
