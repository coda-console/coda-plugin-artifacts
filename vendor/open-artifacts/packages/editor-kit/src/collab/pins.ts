// 已修改（Coda Artifacts）：图钉按压不压字挑摆在点的哪一边。图钉可以停在元素旁边、和那一行齐。小点坐到哪（`seatSpares`）、手指点标记的那一圈多出多少（`pinReach`）。见 vendor/open-artifacts/CHANGES.md。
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

/** 小点画出来多大（px）。和 `cds/comments.css` 里 `.cds-spare-pin` 的宽、高是同一个数。 */
export const SPARE = 12;
/**
 * 两颗小点至少隔多远（px）：看得见的那一颗不落进隔壁接点按的那一圈。圈每边比小点多出 8，手指是 14：
 * 和 `cds/comments.css` 里 `.cds-spare-pin::after` 的两个 `inset` 是同一对数，改了一处，另一处跟着改。
 */
export const SPARE_GAP = { mouse: SPARE + 8, touch: SPARE + 14 } as const;

/** 手指点标记，接点按的比画着的每边多出多少（px）。和 `cds/comments.css` 里 `--cds-pin-reach` 没给时的那个数是同一个。 */
export const PIN_REACH = 4;

/** 四边各多出多少：朝着它指的那一点的一边不多，那儿可能站着小点；摆在一行旁边的没有朝着谁的一边。 */
export function pinReach({ flip, beside }: { flip: boolean; beside?: boolean | undefined }): { top: number; right: number; bottom: number; left: number } {
  return { top: beside || flip ? PIN_REACH : 0, right: PIN_REACH, bottom: beside || !flip ? PIN_REACH : 0, left: PIN_REACH };
}

/** 往外找几格。 */
const SEAT_STEPS = 4;
/** 小点的正中离标记那一圈至少多远（px）。正好在边上的那一下归标记；画到屏幕上还要凑整，差一点就在里面。 */
const MARK_ROOM = 1;

/** 自己那一点四周的格子，从近到远；一样近的先右、再左、再上、再下。 */
const SEATS: readonly (readonly [number, number])[] = (() => {
  const steps = Array.from({ length: SEAT_STEPS * 2 + 1 }, (_, n) => n - SEAT_STEPS);
  const side = (dx: number): number => (dx > 0 ? 0 : dx < 0 ? 1 : 2);
  return steps
    .flatMap((dx) => steps.map((dy) => [dx, dy] as const))
    .filter(([dx, dy]) => dx !== 0 || dy !== 0)
    .sort(([ax, ay], [bx, by]) => ax * ax + ay * ay - (bx * bx + by * by) || side(ax) - side(bx) || Math.abs(bx) - Math.abs(ax) || ay - by);
})();

/**
 * 小点各坐到哪（屏幕坐标，正中）。标记先排好，小点再照先后各自坐进最近的空位：不在哪个标记接点按的那一圈里（`marks`），
 * 离已经坐好的每一颗都够 `gap`，整颗在 `within` 里。自己那一点空着就一动不动；几格以内都满了、或者那一点本来就在 `within`
 * 外面，待在原处。后来的不动先来的。
 */
export function seatSpares(points: readonly Point[], gap: number, marks: readonly Box[], within: Box): Point[] {
  const seated: Point[] = [];
  // 屏幕坐标带小数：正好隔 `gap` 的，不因为算出来的零头算成挨着。
  const near = gap - 0.01;
  const free = ({ x, y }: Point): boolean =>
    !marks.some((m) => x > m.x - MARK_ROOM && x < m.x + m.w + MARK_ROOM && y > m.y - MARK_ROOM && y < m.y + m.h + MARK_ROOM) &&
    !seated.some((one) => Math.abs(one.x - x) < near && Math.abs(one.y - y) < near);
  /** 正中在 `within` 里，四边各让出 `room`。 */
  const inside = ({ x, y }: Point, room: number): boolean =>
    x >= within.x + room && x <= within.x + within.w - room && y >= within.y + room && y <= within.y + within.h - room;
  for (const own of points) {
    const seat = !inside(own, 0) || free(own) ? undefined : SEATS.map(([dx, dy]) => ({ x: own.x + dx * gap, y: own.y + dy * gap })).find((one) => inside(one, SPARE / 2) && free(one));
    seated.push(seat ?? own);
  }
  return seated;
}

/**
 * 卡片贴着的那一颗标记或小点（`mark`，屏幕坐标）整个出了画面、它站着的那样东西（`on`）还露着：贴露着的那一块上离它
 * 最近的地方——东西比画面大时，角没了不等于东西没了。还在画面里（露一截也算）、整样都出了画面的，照旧贴它，跟着走。
 */
export function stickSpot(
  mark: { left: number; top: number; width: number; height: number },
  on: { left: number; top: number; width: number; height: number } | null,
  screen: { width: number; height: number },
): { left: number; top: number; width: number; height: number } {
  if (!on || (mark.left + mark.width >= 0 && mark.left <= screen.width && mark.top + mark.height >= 0 && mark.top <= screen.height)) return mark;
  const [left, top] = [Math.max(on.left, 0), Math.max(on.top, 0)];
  const [right, bottom] = [Math.min(on.left + on.width, screen.width), Math.min(on.top + on.height, screen.height)];
  if (left > right || top > bottom) return mark;
  const near = (at: number, from: number, to: number): number => Math.min(Math.max(at, from), to);
  return { left: near(mark.left + mark.width / 2, left, right), top: near(mark.top + mark.height / 2, top, bottom), width: 0, height: 0 };
}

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
