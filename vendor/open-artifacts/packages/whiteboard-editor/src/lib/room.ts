// 已修改（Coda Artifacts）：新增文件。把白板上的一片挪进看得见的地方：避开工具栏和面板的气泡，只缩不放、尽量少动。见 vendor/open-artifacts/CHANGES.md。
/**
 * Bringing a part of the board into sight beside the card that changes it.
 */

import { boardToScreen, MIN_ZOOM, type Camera, type Rect } from './camera.ts';

/** A rectangle on the surface, screen px. */
export interface Sides {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** What is on the surface: its size, the bars over its edges, and the card over it (`null`: none). */
export interface Surface {
  width: number;
  height: number;
  insets: Sides;
  card: Sides | null;
}

/** Screen px kept between what is brought into sight and the card. */
const ROOM = 16;
/** A strip beside the card narrower than this shows nothing worth looking at. */
const STRIP = 80;
/** Two places whose zooms are this close count as alike: then the nearer one wins. */
const ALIKE = 1.05;
/** A pixel over an edge is still in sight. */
const SLACK = 1;

export const crosses = (a: Sides, b: Sides): boolean => a.left < b.right - SLACK && a.right > b.left + SLACK && a.top < b.bottom - SLACK && a.bottom > b.top + SLACK;

/** Where `area` (board units) is on the surface. */
export function onScreen(camera: Camera, area: Rect): Sides {
  const { x: left, y: top } = boardToScreen(camera, area);
  return { left, top, right: left + area.w * camera.zoom, bottom: top + area.h * camera.zoom };
}

const openOf = ({ width, height, insets }: Surface): Sides => ({ left: insets.left, top: insets.top, right: width - insets.right, bottom: height - insets.bottom });

/** Whether all of `area` shows, clear of the bars and the card. */
export function inSight(area: Rect, camera: Camera, surface: Surface): boolean {
  const [now, open] = [onScreen(camera, area), openOf(surface)];
  return now.left >= open.left - SLACK && now.top >= open.top - SLACK && now.right <= open.right + SLACK && now.bottom <= open.bottom + SLACK && !(surface.card && crosses(now, surface.card));
}

/**
 * The camera that shows all of `area` clear of the bars and the card, or `null` when `camera` does already. Never
 * closer than `camera`; no smaller and no further away than it takes.
 */
export function bringIntoSight(area: Rect, camera: Camera, surface: Surface): Camera | null {
  if (inSight(area, camera, surface)) return null;
  const { card } = surface;
  const [open, now] = [openOf(surface), onScreen(camera, area)];
  const strips = card
    ? [{ ...open, right: Math.min(open.right, card.left - ROOM) }, { ...open, left: Math.max(open.left, card.right + ROOM) }, { ...open, bottom: Math.min(open.bottom, card.top - ROOM) }, { ...open, top: Math.max(open.top, card.bottom + ROOM) }]
        .filter((strip) => strip.right - strip.left >= STRIP && strip.bottom - strip.top >= STRIP)
    : [];
  const [cx, cy] = [(now.left + now.right) / 2, (now.top + now.bottom) / 2];
  const places = (strips.length > 0 ? strips : [open]).map((strip) => {
    const [across, down] = [strip.right - strip.left, strip.bottom - strip.top];
    const zoom = Math.max(MIN_ZOOM, Math.min(camera.zoom, across / Math.max(area.w, 1e-6), down / Math.max(area.h, 1e-6)));
    const [w, h] = [area.w * zoom, area.h * zoom];
    // As near as it gets to where it is; what is too big even at the smallest zoom goes in the middle.
    const left = w > across ? strip.left + (across - w) / 2 : Math.min(Math.max(cx - w / 2, strip.left), strip.right - w);
    const top = h > down ? strip.top + (down - h) / 2 : Math.min(Math.max(cy - h / 2, strip.top), strip.bottom - h);
    return { camera: { x: area.x - left / zoom, y: area.y - top / zoom, zoom }, far: Math.hypot(left + w / 2 - cx, top + h / 2 - cy) };
  });
  const best = Math.max(...places.map((place) => place.camera.zoom));
  return places.filter((place) => place.camera.zoom * ALIKE >= best).reduce((a, b) => (b.far < a.far ? b : a)).camera;
}
