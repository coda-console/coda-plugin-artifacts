// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 「圈一块」手上那张格子和眼前这张画之间怎么换：手指进来、线画出去、能圈到哪、框和圆落成哪几格。
 * 几何都是 `lib/image/frame.mjs` 的，格子的规矩在 `lib/image/area.mjs`，这里只把两头接上。
 * 不经 `sight.toPaper`：那一个要取整、差得多的还不收，拖着的线会一跳一跳。
 */
import type { LayersCode, PictureCanvas, PicturePlane, PictureRoom as Room } from '@openartifactsai/runtime';
import { boxOf, fromRing, type Mask } from './area-mask.ts';
import { boundsOf, type Bounds, type Point } from './sight.ts';

export interface Ground {
  plane: PicturePlane;
  /** 圈的那一刻的坐标（原图的点）→ 平面，九个数。圈着照片的就是 `plane.map`；改着的圈跟着字、小图走的，连它们挪了多少都算上。 */
  map: readonly number[];
  /** 一格几个原图点。 */
  cell: number;
  /** 能圈的地方：平面上凸的一圈，和它的外框。圈着照片的是露着的照片，跟着别的走的是整个画面。 */
  shown: Point[];
  bounds: Bounds;
  /** 能圈到哪；手上有一圈的，连它原来占着的。 */
  room(now?: Mask): Room;
  /** 平面上的一点是第几格，不取整；换不过去是 `null`。 */
  toCells(p: Point): Point | null;
  toPlane(at: Point): Point | null;
  /** 那一处一格在平面上多大。 */
  scale(at: Point): number;
  /** 平面上凸的一圈（先切到能圈的地方里）涂成格子。`square`：框，画面没歪的落在整格上。一格都没盖住是空的。 */
  mask(points: readonly Point[], square: boolean): Mask;
  /** 那一点在不在能圈的地方里。 */
  on(p: Point): boolean;
  /** 平面上的一点是没裁的原图上的哪一处；那儿没有露着的照片是 `null`。 */
  photo(p: Point): Point | null;
  /** 没裁的原图上 `box`（`[x, y, 宽, 高]`）那一块、一共 `of` 格的一张，摆在手上的格子的哪儿，怎么取，见 area-work.ts 的 Sheet。 */
  sheet(box: readonly [number, number, number, number], of: readonly [number, number]): { box: Room; map?: number[] };
}

/** 改着的一个圈，和新圈的不一样的几处。 */
export interface Mended {
  /** 跟着别的走的，见 {@link Ground.map}；圈着照片的没有。 */
  map?: readonly number[] | undefined;
  /** 原来占着哪几格：裁掉的那一头也留着。 */
  box: Room;
}

/** 换过来的前面再乘一格多大。 */
export const scaled = (map: readonly number[], cell: number): number[] => map.map((v, i) => (i % 3 === 2 ? v : v * cell));
/** 一串点经九个数换过去；落在消失线那一头的不要。 */
export function across(map: readonly number[], line: readonly Point[]): Point[] {
  const [a, b, c, d, e, f, g, h, i] = map as [number, number, number, number, number, number, number, number, number];
  const out: Point[] = [];
  for (const [x, y] of line) {
    const k = g * x + h * y + i;
    if (k > 0) out.push([(a * x + b * y + c) / k, (d * x + e * y + f) / k]);
  }
  return out;
}
/** 先过 `b` 再过 `a`。 */
const times = (a: readonly number[], b: readonly number[]): number[] => Array.from({ length: 9 }, (_, i) => {
  const [row, k] = [i - (i % 3), i % 3];
  return a[row]! * b[k]! + a[row + 1]! * b[k + 3]! + a[row + 2]! * b[k + 6]!;
});
/** 九个数的反。 */
function backOf(map: readonly number[]): number[] {
  const [a, b, c, d, e, f, g, h, i] = map as [number, number, number, number, number, number, number, number, number];
  const out = [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d];
  const all = a * out[0]! + b * out[3]! + c * out[6]!;
  return out.map((v) => v / all);
}

export const cornersOf = ([l, t, r, b]: Bounds): Point[] => [[l, t], [r, t], [r, b], [l, b]];

/** 点在不在凸的一圈里，压在边上也算。 */
function inside(ring: readonly Point[], [x, y]: Point): boolean {
  let turn = 0;
  return ring.length > 2 && ring.every(([ax, ay], i) => {
    const [bx, by] = ring[(i + 1) % ring.length]!;
    const side = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    if (side * turn < 0) return false;
    if (side !== 0) turn = side;
    return true;
  });
}

export function groundOf({ frame, core, area }: Pick<LayersCode, 'frame' | 'core' | 'area'>, canvas: PictureCanvas, plane: PicturePlane, cell = area.cellOf(canvas.w, canvas.h), mended: Mended | null = null): Ground {
  const by = mended?.map;
  const shown: Point[] = by ? cornersOf([0, 0, plane.w, plane.h]) : frame.visibleOf(canvas, plane);
  const [map, back] = by ? [by, backOf(by)] : [plane.map, plane.back];
  const box = mended?.box;
  const ends = shown.map((p) => frame.through(back, p)).filter((p) => p !== null);
  const own = area.roomOf(ends, cell, box && [((box[0] + box[2]) / 2) * cell, ((box[1] + box[3]) / 2) * cell]);
  const all = box ? area.roomWith(own, box) : own;
  const toCells = (p: Point): Point | null => {
    const at = frame.through(back, p);
    return at && [at[0] / cell, at[1] / cell];
  };
  const toPlane = ([x, y]: Point): Point | null => frame.through(map, [x * cell, y * cell]);
  /** 往右、往下各走一格，围成多大一块，开方。 */
  const scale = ([x, y]: Point): number => {
    const [o, u, v] = [toPlane([x, y]), toPlane([x + 1, y]), toPlane([x, y + 1])];
    if (!o || !u || !v) return cell;
    return Math.sqrt(Math.abs((u[0] - o[0]) * (v[1] - o[1]) - (u[1] - o[1]) * (v[0] - o[0]))) || cell;
  };
  const [a, b, , d, e, , g, h] = back;
  const upright = g === 0 && h === 0 && ((b === 0 && d === 0) || (a === 0 && e === 0));
  return {
    plane, map, cell, shown, bounds: boundsOf(shown), toCells, toPlane, scale,
    room: (now) => (now?.w ? area.roomWith(all, boxOf(now)) : all),
    mask(points, square) {
      const ring = (by ? points : frame.KIT.onPhoto(canvas, plane, points)).flatMap((p): Point[] => {
        const at = toCells(p);
        if (!at) return [];
        const out = toCells(area.pushedOut(p, shown, scale(at))) ?? at;
        return [square && upright ? [Math.round(out[0]), Math.round(out[1])] : out];
      });
      return fromRing(ring.length > 2 ? ring : [[0, 0], [0, 0], [0, 0]], own, core.polygon);
    },
    on: (p) => inside(shown, p),
    photo(p) {
      const at = !by || inside(frame.visibleOf(canvas, plane), p) ? frame.through(plane.back, p) : null;
      return at && [Math.max(0, Math.min(canvas.w, at[0])), Math.max(0, Math.min(canvas.h, at[1]))];
    },
    sheet([x, y, wide, tall], [w, h]) {
      const [u, v] = [wide / w, tall / h];
      if (!by && u === cell && v === cell && x % cell === 0 && y % cell === 0) return { box: [x / cell, y / cell, x / cell + w, y / cell + h] };
      // 手上的格子 → 平面 → 原图 → 那一张的格子；圈着照片的，手上的格子就在原图上
      const over = by ? times(plane.back, by) : [1, 0, 0, 0, 1, 0, 0, 0, 1];
      const map = times([1 / u, 0, -x / u, 0, 1 / v, -y / v, 0, 0, 1], scaled(over, cell));
      const ends = across(backOf(map), cornersOf([0, 0, w, h]));
      if (ends.length < 4) return { box: all, map };
      const [l, t, r, b] = boundsOf(ends);
      return { box: [Math.floor(l), Math.floor(t), Math.ceil(r), Math.ceil(b)], map };
    },
  };
}
