// 已修改（Coda Artifacts）：图钉按压不压字挑摆在点的哪一边。图钉可以停在元素旁边、和那一行齐。`spreadPins` 右边放不下就往左排，用来错开小点。见 vendor/open-artifacts/CHANGES.md。
/**
 * Pin geometry shared by every editor's comments. Pure.
 *
 * Editor-agnostic: this folder
 * imports only `@openartifactsai/runtime`, `@openartifactsai/ui`, React, zustand
 * and lucide-react, never an editor's own stores. Where a comment sits is the
 * editor's business; it hands these modules world points and boxes.
 */

/** A point (world or screen px). */
export interface Point {
  x: number;
  y: number;
}

/** A box (world or screen px). */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  /** A dragged area (a highlight draws it dashed, as it was drawn). */
  area?: boolean;
}

/** A pan-and-zoom camera: screen = world × zoom + (x, y). */
export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

/**
 * How a stored anchor resolves against the document now:
 *
 * - `ok`: what it names is there.
 * - `moved`: found again at another address (by a fingerprint).
 * - `detached`: the element is gone; the thread falls back to its container.
 * - `orphaned`: the container is gone too (the thread shows in the list only).
 */
export type AnchorState = 'ok' | 'moved' | 'detached' | 'orphaned';

/** Where a thread's pin sits, as the editor resolved its anchor. */
export interface PinPlace {
  world: Point;
  state: AnchorState;
  /**
   * Coda Artifacts: the comment is on a row of a thing, not on a spot: its pin stands `gap` screen px outside the
   * thing's right edge (`world`), level with the row, or outside the left edge (`other`) where words are in the way.
   */
  beside?: { other: Point; gap: number };
}

/** A world point on screen. */
export function toScreenPoint(camera: Camera, world: Point): Point {
  return { x: world.x * camera.zoom + camera.x, y: world.y * camera.zoom + camera.y };
}

/** A screen point in the world. */
export function toWorldPoint(camera: Camera, screen: Point): Point {
  const zoom = camera.zoom || 1;
  return { x: (screen.x - camera.x) / zoom, y: (screen.y - camera.y) / zoom };
}

/** A world box on screen, as CSS `left/top/width/height`. */
export function screenBox(camera: Camera, r: Box): { left: number; top: number; width: number; height: number } {
  return { left: r.x * camera.zoom + camera.x, top: r.y * camera.zoom + camera.y, width: r.w * camera.zoom, height: r.h * camera.zoom };
}

/**
 * Pins that would sit on top of each other are fanned out: a pin within
 * `gap` screen px of an earlier one moves right by `gap` until it is clear,
 * or left when that would take it past `right`.
 * Input order is kept; returns the shifted screen points.
 */
export function spreadPins(points: readonly Point[], gap = 20, right = Infinity): Point[] {
  const placed: Point[] = [];
  for (const p of points) {
    // Screen points carry fractions: one exactly `gap` along must not count as near for a rounding error.
    const near = gap - 0.01;
    const clear = (step: number): number => {
      let x = p.x;
      for (let tries = 0; tries < 50 && placed.some((q) => Math.abs(q.x - x) < near && Math.abs(q.y - p.y) < near); tries++) x += step;
      return x;
    };
    const x = clear(gap);
    placed.push({ x: x > p.x && x > right ? clear(-gap) : x, y: p.y });
  }
  return placed;
}

/** 小点画出来多大（px）。和 `cds/comments.css` 里 `.cds-spare-pin` 的宽、高是同一个数。 */
export const SPARE = 12;
/**
 * 两颗小点至少隔多远（px）：看得见的那一颗不落进隔壁接点按的那一圈。圈每边比小点多出 8，手指是 14：
 * 和 `cds/comments.css` 里 `.cds-spare-pin::after` 的两个 `inset` 是同一对数，改了一处，另一处跟着改。
 */
export const SPARE_GAP = { mouse: SPARE + 8, touch: SPARE + 14 } as const;

/**
 * Where a thread card opens next to its pin: to the right when it fits in
 * the viewport, else to the left; kept inside vertically.
 */
export function cardPosition(pin: Point, viewport: { width: number; height: number }, card = { w: 288, h: 320 }): Point {
  const right = pin.x + 18 + card.w <= viewport.width - 8;
  return { x: right ? pin.x + 18 : Math.max(8, pin.x - 14 - card.w), y: Math.max(8, Math.min(pin.y - 8, viewport.height - card.h)) };
}

/** Which way a pin lies from the point its corner is on (`right`, `left`: level with it, see {@link PinPlace.beside}). */
export type PinSide = 'below' | 'above' | 'below-left' | 'above-left' | 'right' | 'left';

export const BESIDE_SIDES: readonly PinSide[] = ['right', 'left'];

/** The sides, in the order they are tried. */
export const PIN_SIDES: readonly PinSide[] = ['below', 'above', 'below-left', 'above-left'];

/**
 * The side a pin takes: the one it has while that is still clear, so that it does not jump back and forth as the view
 * moves; else the first clear one. With none clear it stays where it is (`preferred` for a pin not placed yet).
 */
export function choosePinSide(clear: (side: PinSide) => boolean, had: PinSide | undefined, preferred: PinSide, sides: readonly PinSide[] = PIN_SIDES): PinSide {
  if (had !== undefined && sides.includes(had) && clear(had)) return had;
  return sides.find(clear) ?? (had !== undefined && sides.includes(had) ? had : preferred);
}
