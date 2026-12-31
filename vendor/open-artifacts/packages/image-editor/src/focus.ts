// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 焦点，两半都在这里接：人看着哪一块、哪几层，选着什么（助手来问时答）；助手指着的、正弄着的画在那一层现在的地方
 * （圈、那句话、边上的指路、怎么收掉，是各编辑器共用的 `@openartifactsai/editor-kit/focus`）。
 *
 * 报的样子：`seeing` 是 `{ x, y, w, h, zoom, ids }`，都是原图的数（看着的那块照片外面框多大），`ids` 从上到下；`selected` 和批注的 `location` 一个样子。
 * 指着的一处也是批注的 `location`：一层，或这层里一点 `p`，或圈着的一块 `area`。
 * 停在哪（宿主替这一页记着，再打开时还给它）：`{ x?, y?, zoom?, old? }`，内容那一块正中对着原图上的哪一点、放多大、看着哪个旧版本；整张放着的不写位置。
 */
import { createPointed, createWorking } from '@openartifactsai/editor-kit/focus';
import type { Rect } from '@openartifactsai/editor-kit/chrome';
import type { FocusCapability, JsonRecord, PictureDocs, PointedSpot, Sight as Seen, WorkMark } from '@openartifactsai/runtime';
import type { Desk } from './desk.ts';
import type { Place } from './camera.ts';
import type { Layer } from './pieces.ts';
import { boundsOf, loopIn, loopOf, outside, seen, type Bounds, type Loop, type Point } from './sight.ts';

/** 指着的是一点，不是一层：圈多大，屏幕上的。 */
const AROUND = 22;

export interface FocusHost {
  desk: Desk;
  focus: FocusCapability;
  content: HTMLElement;
  /** 圈和那句话画在哪。 */
  layer: HTMLElement;
  /** 说一句时写下的那种位置。 */
  placeOf(about: { layer: string; p: Point | null } | { area: Loop }): object | null;
  /** 看着哪一个旧版本。 */
  old(): number | null;
  /** 这会儿圈不出来的缘故：那一版读不出来、图还没画出来。 */
  blank(): string | null;
  /** 图画出来过没有：没有的时候，指着的那一处圈上了也不算人看见了。 */
  painted(): boolean;
  /** 页面藏着：圈先收掉，露回来重新画。 */
  away(): boolean;
  /** 手上这一份（看着旧版本的是那一份）都画到屏幕上了。没画完就说不出看着的是第几版；画完、像素到了，都会叫 moved()。 */
  shown(): boolean;
  /** 这一层画着的就是现在的样子，不是先垫着的旧字、旧图。 */
  fresh(layer: Layer): boolean;
  /** 效果正画着的那块面板。 */
  trying(): string | null;
  typing(): Bounds | null;
  /** 现在停在哪；还说不出是 `null`。 */
  stay(): JsonRecord | null;
  onPage(box: Bounds): Rect;
}
export interface PageFocus {
  /** 画面动了、选了别的、内容变了。每帧最多一回。 */
  moved(): void;
  dismiss(): boolean;
  stop(): void;
}

const cornersOf = ([l, t, r, b]: Bounds): Point[] => [[l, t], [r, t], [r, b], [l, b]];

/** 宿主记着的里头，停在原图上的哪儿；没有、认不出是 `null`。 */
export function placeIn(stayed: JsonRecord | undefined): Place | null {
  const { x, y, zoom } = stayed ?? {};
  return [x, y, zoom].every(Number.isFinite) ? { x, y, zoom } as Place : null;
}

export function connectFocus({ desk, focus, content, layer, placeOf, old, blank, painted, away, shown, fresh, trying, typing, stay, onPage }: FocusHost): PageFocus {
  const { camera, sight, layers } = desk;
  const spotBox = ({ location }: Pick<PointedSpot, 'location'>): Bounds | null => {
    const { layer: id, p, area } = location as { layer?: string; p?: Point; area?: unknown };
    if (typeof id !== 'string') return null;
    const docs = desk.docs();
    const loop = loopIn(area);
    const ring = loop && !loop.invert ? sight.loop(docs, loop) : null;
    if (loop) return loop.invert ? sight.box(docs, 'photo') : ring && boundsOf(ring);
    const found = desk.layer(id);
    if (!found || !seen(found)) return null;
    if (found.kind === 'photo' && p) {
      const at = sight.toPlane(docs, found, p);
      if (!at) return null;
      const [x, y] = at;
      const r = AROUND / camera.get().zoom;
      return [x - r, y - r, x + r, y + r];
    }
    return sight.box(docs, id);
  };
  /** 指着的层里有在、看得见，可像素还没到、圈不出来的。没有了的、藏着的画不了更多，不等。 */
  const awaited = (): boolean => (focus.point()?.spots ?? []).some((spot) => {
    const found = desk.layer(String((spot.location as { layer?: unknown }).layer));
    return found !== null && seen(found) && spotBox(spot) === null;
  });
  const workBox = ({ area, ids, spots }: WorkMark): Bounds | null => {
    // 助手说的是原图上的一块；照片歪着的，取它在眼前占的外框。
    const ring = area ? sight.loop(desk.docs(), loopOf(cornersOf([area.x, area.y, area.x + area.w, area.y + area.h]), false)) : null;
    const boxes = [
      ...(ring ? [boundsOf(ring)] : []),
      ...(ids ?? []).map((id) => sight.box(desk.docs(), id)), ...spots.map(spotBox),
    ].filter((one) => one !== null);
    return boxes.length === 0 ? null : boundsOf(boxes.flatMap(([l, t, r, b]) => [[l, t], [r, b]] as Point[]));
  };
  const go = (box: Bounds | null): void => {
    if (!box) return;
    camera.center([(box[0] + box[2]) / 2, (box[1] + box[3]) / 2]);
  };
  const drawn = (): boolean => shown() && sight.list(desk.docs()).every((one) => !seen(one) || (one.kind !== 'text' && one.kind !== 'picture') || fresh(one));
  const hidden = (): boolean => old() !== null || trying() !== null || away();

  /** 眼前这一块看得见照片的哪儿，原图上的外框。一点照片都没有（只看着加的边）的，零大小，停在照片离得最近的那条边上。 */
  function photoIn(docs: PictureDocs, view: Bounds): { x: number; y: number; w: number; h: number } {
    const ring = view[2] > view[0] && view[3] > view[1] ? sight.loopOnPaper(docs, cornersOf(view)) : null;
    if (ring) {
      const [x, y, r, b] = boundsOf(ring);
      return { x, y, w: r - x, h: b - y };
    }
    const { w, h } = desk.paper()!;
    const [left, top, right, bottom] = sight.box(docs, 'photo')!;
    const near = (at: number, low: number, high: number): number => Math.min(high, Math.max(low, at));
    const [x, y] = sight.onPaper(docs, [near((view[0] + view[2]) / 2, left, right), near((view[1] + view[3]) / 2, top, bottom)]) ?? [w / 2, h / 2];
    return { x: Math.round(near(x, 0, w)), y: Math.round(near(y, 0, h)), w: 0, h: 0 };
  }

  const watching = focus.watch((): Seen | null => {
    const paper = desk.paper();
    if (!layers.ready() || !paper) return null;
    const { zoom } = camera.get();
    const docs = desk.docs();
    const plane = sight.plane(docs);
    const [l, t] = camera.fromScreen([0, 0]);
    const [r, b] = camera.fromScreen([content.clientWidth, content.clientHeight]);
    const view: Bounds = [Math.max(0, Math.round(l)), Math.max(0, Math.round(t)), Math.min(plane.w, Math.round(r)), Math.min(plane.h, Math.round(b))];
    const { x, y, w, h } = photoIn(docs, view);
    const ids = sight.list(desk.docs()).filter((one) => {
      const box = seen(one) ? sight.box(desk.docs(), one.id) : null;
      return box !== null && !outside(box, view);
    }).map(({ id }) => id);
    const { picked, area } = desk.hand.get();
    const place = area ? placeOf({ area }) : picked ? placeOf({ layer: picked.id, p: picked.p }) : null;
    const now = { seeing: { x, y, w, h, zoom: Math.round(zoom * 100) / 100, ids }, selected: place as JsonRecord | null };
    const was = old();
    const wrong = blank();
    if (was !== null) return { at: drawn() ? was : null, ...now, old: true, ...(wrong ? { blank: wrong } : {}) };
    const title = trying();
    if (title !== null) return { at: null, ...now, trying: title };
    return { at: layers.caughtUp() && !desk.trial() && drawn() ? layers.version() : null, ...now, ...(wrong ? { blank: wrong } : {}) };
  }, stay);
  const paged = (box: Bounds | null): Rect | null => box && onPage(box);
  const surface = { frame: () => content, layer: () => ({ near: layer, edge: layer }), hidden };
  const pointed = createPointed(focus, {
    ...surface, box: (spot) => paged(spotBox(spot)), typing: () => paged(typing()), go: (spot) => go(spotBox(spot)),
    ready: () => painted() && !awaited(), // 图画出来、像素到了，都会叫 moved()
  });
  const working = createWorking(focus, { ...surface, box: (work) => paged(workBox(work)), go: (work) => go(workBox(work)) });
  const tap = (event: PointerEvent): void => pointed.tap(event.clientX, event.clientY);
  content.addEventListener('click', tap as (event: Event) => void);
  return {
    moved() {
      watching.moved();
      pointed.moved();
      working.moved();
    },
    dismiss: pointed.dismiss,
    stop() {
      content.removeEventListener('click', tap as (event: Event) => void);
      watching.stop();
      pointed.stop();
      working.stop();
    },
  };
}
