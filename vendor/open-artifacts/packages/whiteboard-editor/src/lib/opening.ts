// 已修改（Coda Artifacts）：新增文件。打开白板那一下从哪看起：装得下就居中；只差一点（再缩不到 15%）就缩一点全露出来；否则按正文不小于 11px 的缩放、从左上角摆起，竖着只被底边盖住一点点的往上挪这么多。见 vendor/open-artifacts/CHANGES.md。
/**
 * Where a board opens: whole when it can be read whole, or nearly so, else at
 * a zoom its text can be read at, from its top-left corner on.
 */

import { READING_ROW_TOLERANCE } from '@openartifactsai/whiteboard-core';
import { fitRect, visibleRect, type Camera, type Rect } from './camera.ts';
import { onScreen, type Sides } from './room.ts';

/** Body text (16 board units) shows at 11 px. A board that does not fit at about this opens at it. */
export const READABLE_ZOOM = 11 / 16;
/** A board that shows whole when zoomed out from that by no more than this much opens whole instead. */
export const SQUEEZE = 0.15;

/** Screen px the insets keep free at the foot beyond what the bar there really covers (chrome/tools.ts adds them). */
export const FOOT_ROOM = 24;
/** Screen px between the edges of the clear part of the surface and the content: less than "Fit" leaves, to read more. */
const MARGIN = 16;
/** An element is there to be seen when this much of it shows each way (all of it when it is smaller), board units. */
const GLIMPSE = 80;

/** The surface a board opens on: its size and the bars over its edges. */
export interface OpeningSurface {
  width: number;
  height: number;
  insets: Sides;
}

/** The camera with the board point (`x`, `y`) at the top-left of the clear part of the surface. */
function from({ x, y }: { x: number; y: number }, zoom: number, { insets }: OpeningSurface): Camera {
  return { x: x - (insets.left + MARGIN) / zoom, y: y - (insets.top + MARGIN) / zoom, zoom };
}

/** Whether a piece of `box` worth looking at lies in `view`, from its top-left corner on. */
function beginsIn(view: Rect, box: Rect): boolean {
  return box.x >= view.x && box.y >= view.y && view.x + view.w - box.x >= Math.min(box.w, GLIMPSE) && view.y + view.h - box.y >= Math.min(box.h, GLIMPSE);
}

/**
 * From the corner, content reaching under the bar at the foot by no more than the margin kept at the top moves up by
 * that much: its foot shows whole, and its top still lies below what covers the top.
 */
function lifted(camera: Camera, content: Rect, { height, insets }: OpeningSurface): Camera {
  const under = onScreen(camera, content).bottom - (height - insets.bottom + FOOT_ROOM);
  return under > 0 && under <= MARGIN + 1e-6 ? { ...camera, y: camera.y + under / camera.zoom } : camera;
}

/**
 * The camera a board opens at. `content` bounds everything on it (`undefined`: nothing); `items` are the boxes of what
 * there is to read.
 *
 * An empty board opens at 100% with its origin where content would begin. A corner with nothing at it (a mind map, a
 * staircase going up) is no place to begin: such a board opens at the start of its first row.
 */
export function openingCamera(content: Rect | undefined, items: readonly Rect[], surface: OpeningSurface): Camera {
  if (content === undefined) return from({ x: 0, y: 0 }, 1, surface);
  const { width, height, insets } = surface;
  const whole = fitRect(content, width, height, { insets, padding: MARGIN, minZoom: READABLE_ZOOM * (1 - SQUEEZE) });
  const at = onScreen(whole, content);
  if (at.left >= insets.left && at.top >= insets.top && at.right <= width - insets.right && at.bottom <= height - insets.bottom) return whole;
  const corner = from(content, READABLE_ZOOM, surface);
  const seen = visibleRect(corner, width - insets.right, height - insets.bottom);
  if (items.length === 0 || items.some((item) => beginsIn(seen, item))) return lifted(corner, content, surface);
  const top = Math.min(...items.map((item) => item.y));
  const left = Math.min(...items.filter((item) => item.y < top + READING_ROW_TOLERANCE).map((item) => item.x));
  return from({ x: left, y: top }, READABLE_ZOOM, surface);
}
