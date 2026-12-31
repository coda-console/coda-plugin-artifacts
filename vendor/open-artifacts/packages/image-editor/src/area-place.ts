// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 「圈一块」手上那张格子和眼前这张画之间怎么换：手指进来、线画出去、能圈到哪、框和圆落成哪几格。
 * 几何都是 `lib/image/frame.mjs` 的，格子的规矩在 area-grid.ts，这里只把两头接上。
 * 不经 `sight.toPaper`：那一个要取整、差得多的还不收，拖着的线会一跳一跳。
 */
import type { LayersCode, PictureCanvas, PicturePlane } from '@openartifactsai/runtime';
import { cellOf, pushedOut, roomOf, roomWith, type Room } from './area-grid.ts';
import { boxOf, fromRing, type Mask } from './area-mask.ts';
import { boundsOf, type Bounds, type Point } from './sight.ts';

export interface Ground {
  plane: PicturePlane;
  /** 一格几个原图点。 */
  cell: number;
  /** 露着的照片：平面上凸的一圈，和它的外框。 */
  shown: Point[];
  bounds: Bounds;
  /** 能圈到哪；手上有一圈的，连它原来占着的。 */
  room(now?: Mask): Room;
  /** 平面上的一点是第几格，不取整；换不过去是 `null`。 */
  toCells(p: Point): Point | null;
  toPlane(at: Point): Point | null;
  /** 那一处一格在平面上多大。 */
  scale(at: Point): number;
  /** 平面上凸的一圈（先切到露着的照片里）涂成格子。`square`：框，画面没歪的落在整格上。一格都没盖住是空的。 */
  mask(points: readonly Point[], square: boolean): Mask;
  /** 那一点在不在露着的照片里。 */
  on(p: Point): boolean;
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

export function groundOf({ frame, core }: Pick<LayersCode, 'frame' | 'core'>, canvas: PictureCanvas, plane: PicturePlane, cell = cellOf(canvas.w, canvas.h)): Ground {
  const shown = frame.visibleOf(canvas, plane);
  const own = roomOf(shown.map((p) => frame.through(plane.back, p)!), cell);
  const toCells = (p: Point): Point | null => {
    const at = frame.through(plane.back, p);
    return at && [at[0] / cell, at[1] / cell];
  };
  const toPlane = ([x, y]: Point): Point | null => frame.toPlane(plane, [x * cell, y * cell]);
  /** 往右、往下各走一格，围成多大一块，开方。 */
  const scale = ([x, y]: Point): number => {
    const [o, u, v] = [toPlane([x, y]), toPlane([x + 1, y]), toPlane([x, y + 1])];
    if (!o || !u || !v) return cell;
    return Math.sqrt(Math.abs((u[0] - o[0]) * (v[1] - o[1]) - (u[1] - o[1]) * (v[0] - o[0]))) || cell;
  };
  const [a, b, , d, e, , g, h] = plane.back;
  const upright = g === 0 && h === 0 && ((b === 0 && d === 0) || (a === 0 && e === 0));
  return {
    plane, cell, shown, bounds: boundsOf(shown), toCells, toPlane, scale,
    room: (now) => (now?.w ? roomWith(own, boxOf(now)) : own),
    mask(points, square) {
      const ring = frame.KIT.onPhoto(canvas, plane, points).flatMap((p): Point[] => {
        const at = toCells(p);
        if (!at) return [];
        const out = toCells(pushedOut(p, shown, scale(at))) ?? at;
        return [square && upright ? [Math.round(out[0]), Math.round(out[1])] : out];
      });
      return fromRing(ring.length > 2 ? ring : [[0, 0], [0, 0], [0, 0]], own, core.polygon);
    },
    on: (p) => inside(shown, p),
  };
}
