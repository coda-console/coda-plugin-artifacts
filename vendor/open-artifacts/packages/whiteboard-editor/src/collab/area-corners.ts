// 已修改（Coda Artifacts）：新增文件。区域角上那个拖柄的几何（原在 ask-marks.ts、area-pick.ts）。见 vendor/open-artifacts/CHANGES.md。
/** The geometry of resizing a drawn area by its corner grip. */

import type { Box } from '@openartifactsai/whiteboard-core';
import type { Point } from '../lib/camera.ts';

/** Screen pixels an area is at least (each way). */
export const AREA_MIN_PX = 8;

/** A drawn area's corner: its origin, where the outline's dot sits, or the one its grip drags. */
export type AreaCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

/** Where a corner of a box is. */
export function areaCornerPoint(box: Box, corner: AreaCorner): Point {
  return { x: corner.endsWith('right') ? box.x + box.w : box.x, y: corner.startsWith('bottom') ? box.y + box.h : box.y };
}

/** The corner across from another. */
export function oppositeCorner(corner: AreaCorner): AreaCorner {
  const vertical = corner.startsWith('top') ? 'bottom' : 'top';
  const horizontal = corner.endsWith('left') ? 'right' : 'left';
  return `${vertical}-${horizontal}`;
}

/**
 * The area spanned by a fixed `origin` and a dragged `corner` (either way
 * round), at least `min` board units each way: a grip dragged past the
 * origin flips the area to that side.
 */
export function areaFromCorners(origin: Point, corner: Point, min = 0): Box {
  const span = (from: number, to: number): [number, number] => {
    const size = Math.max(Math.abs(to - from), min);
    return to < from ? [from - size, size] : [from, size];
  };
  const [x, w] = span(origin.x, corner.x);
  const [y, h] = span(origin.y, corner.y);
  return { x, y, w, h };
}
