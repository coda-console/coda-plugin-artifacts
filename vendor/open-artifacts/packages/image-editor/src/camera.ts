// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 看哪儿、多大：屏幕上的位置 = 画布上的 × `zoom` + (x, y)，都从内容那一块的左上角算，单位是 CSS 像素。
 * 「画布」是眼前的那一张（裁过、转过、加过边的，sight.ts 里叫平面），不是原图；原图那一头归 sight.ts。
 * 画布和屏幕之间只在这里换。别处拿 `zoom` 只换长短：屏幕上 6 点那么宽，在画布上是 `6 / zoom`。
 */
import { watched, type Watched } from './watch.ts';
import type { Bounds, Point } from './sight.ts';

export interface View { x: number; y: number; zoom: number; /** 整张放得下的那个样子：窗口变了跟着重放。 */ fitted: boolean }

/** 停在哪：没被压住的那块地方不算，只说内容那一块的正中对着画布上的哪一点。 */
export interface Place { x: number; y: number; zoom: number }

export interface Camera extends Watched<View> {
  /** 整张放下。 */
  fit(): void;
  /** 正好放得下的那个倍数。 */
  whole(): number;
  /** 以屏幕上的一点为中心放大到 `zoom`。 */
  zoomTo(zoom: number, at: Point): void;
  /** 大一号、小一号，以中间为准。 */
  step(by: 1 | -1): void;
  /** 从 `from` 起挪这么多。 */
  pan(from: { x: number; y: number }, dx: number, dy: number): void;
  /** 比整张放下还大，挪得动。 */
  loose(): boolean;
  /** 那块地方、四边压住的变了，或换了一张：放得下的重放，放大过的只收回边界里。 */
  again(): void;
  /** 说着的那一处被底下的卡片盖住了：往上让这么多，不收边界。放回去叫 {@link again}。 */
  lift(by: number): void;
  /** 打字时：把画布上的 `p` 放到屏幕上的 `at`，倍数换成 `zoom`，不收边界，窗口变了也不动。放回原来的样子叫 {@link release}。 */
  take(p: Point, at: Point, zoom: number): void;
  /** 打字时光标跑到外面了：挪这么多。 */
  follow(dx: number, dy: number): void;
  release(): void;
  /** 停到这一处。外框还没摆好、窗口又变了，都照它重摆，直到人动了画面。 */
  put(place: Place): void;
  /** 现在停在哪；整张放着是 `null`。打着字时是原来看着的那里。 */
  stays(): Place | null;
  /** 挪到让画布上的这一点停在 {@link middle}，不露出太多边外的空。 */
  center(p: Point): void;
  /** 屏幕上的一点在画布的哪。 */
  fromScreen(at: Point): Point;
  /** 画布上的一点在屏幕的哪。 */
  toScreen(p: Point): Point;
  /** 画布上的一块在屏幕的哪。 */
  boxToScreen(box: Bounds): Bounds;
  /** 没被压住的那一块的正中，屏幕上的。 */
  middle(): Point;
}

export interface CameraHost {
  /** 画布多大；还没有是 `null`。 */
  paper(): { w: number; h: number } | null;
  /** 那块地方多大，浮着的东西压住四边多少。 */
  room(): { w: number; h: number; top: number; bottom: number; side: number };
}

const MOST = 8;
const STEP = 1.4;
/** 小数留这么多位：再回来，画出来的一点不差。 */
const fine = (value: number): number => Math.round(value * 1e8) / 1e8;

export function createCamera({ paper, room }: CameraHost): Camera {
  const view = watched<View>({ x: 0, y: 0, zoom: 1, fitted: true });
  let lifted = false;
  /** 打字时占着：原来看着哪儿。 */
  let taken: View | null = null;
  /** 停到过、人还没动过的那一处。 */
  let kept: Place | null = null;
  const place = (): { x: number; y: number; w: number; h: number } => {
    const { w, h, top, bottom, side } = room();
    return { x: side, y: top + 4, w: Math.max(40, w - 2 * side), h: Math.max(40, h - top - bottom - 8) };
  };
  const whole = (): number => {
    const [size, at] = [paper(), place()];
    return size ? Math.min(at.w / size.w, at.h / size.h, 2) : 1;
  };
  /** 小于这一格就居中，大于就不露出太多边外的空。 */
  function settled(next: View): View {
    const size = paper();
    if (!size || taken) return next;
    const at = place();
    const along = (now: number, long: number, from: number, space: number): number =>
      (long <= space + 1 ? from + (space - long) / 2 : Math.min(from + space * 0.3, Math.max(from + space * 0.7 - long, now)));
    return { ...next, x: along(next.x, size.w * next.zoom, at.x, at.w), y: lifted ? next.y : along(next.y, size.h * next.zoom, at.y, at.h) };
  }
  const loose = (): boolean => view.get().zoom > whole() * 1.001;
  const fit = (): void => {
    lifted = false;
    taken = null;
    kept = null;
    view.set(settled({ x: 0, y: 0, zoom: whole(), fitted: true }));
  };
  function zoomTo(zoom: number, [px, py]: Point): void {
    lifted = false;
    taken = null;
    kept = null;
    const now = view.get();
    const least = whole();
    const next = Math.min(Math.max(MOST, least), Math.max(least, zoom));
    const k = next / now.zoom;
    view.set(settled({ x: px - (px - now.x) * k, y: py - (py - now.y) * k, zoom: next, fitted: next <= least * 1.001 }));
  }
  function put(place: Place): void {
    lifted = false;
    taken = null;
    kept = place;
    const { w, h } = room();
    const least = whole();
    const zoom = Math.min(Math.max(MOST, least), Math.max(least, place.zoom));
    view.set(settled({ x: w / 2 - place.x * zoom, y: h / 2 - place.y * zoom, zoom, fitted: zoom <= least * 1.001 }));
  }
  function pan(from: { x: number; y: number }, dx: number, dy: number): void {
    taken = null;
    kept = null;
    view.set(settled({ ...view.get(), x: from.x + dx, y: from.y + dy, fitted: false }));
  }
  const middle = (): Point => {
    const { x, y, w, h } = place();
    return [x + w / 2, y + h / 2];
  };
  const toScreen = ([x, y]: Point): Point => {
    const now = view.get();
    return [x * now.zoom + now.x, y * now.zoom + now.y];
  };
  return {
    get: view.get, subscribe: view.subscribe, whole, fit, zoomTo, pan, loose, middle, toScreen,
    step(by) {
      const { w, h } = room();
      zoomTo(view.get().zoom * STEP ** by, [w / 2, h / 2]);
    },
    again() {
      if (taken) return;
      lifted = false;
      if (kept) put(kept);
      else if (view.get().fitted) fit();
      else view.set(settled({ ...view.get(), zoom: Math.max(view.get().zoom, whole()) }));
    },
    lift(by) {
      lifted = true;
      view.set({ y: view.get().y - by });
    },
    take(p, at, zoom) {
      const before = taken ?? view.get();
      taken = before;
      view.set({ x: at[0] - p[0] * zoom, y: at[1] - p[1] * zoom, zoom, fitted: false });
    },
    follow(dx, dy) {
      taken ??= view.get();
      const { x, y } = view.get();
      view.set({ x: x + dx, y: y + dy, fitted: false });
    },
    release() {
      const before = taken;
      if (!before) return;
      taken = null;
      if (kept) put(kept);
      else if (before.fitted) fit();
      else view.set(settled(before));
    },
    put,
    stays() {
      if (kept) return kept;
      const { x, y, zoom, fitted } = taken ?? view.get();
      if (fitted || zoom <= whole() * 1.001) return null;
      const { w, h } = room();
      return { x: fine((w / 2 - x) / zoom), y: fine((h / 2 - y) / zoom), zoom: fine(zoom) };
    },
    center(p) {
      const [[mx, my], [x, y]] = [middle(), toScreen(p)];
      pan(view.get(), mx - x, my - y);
    },
    fromScreen([x, y]) {
      const now = view.get();
      return [(x - now.x) / now.zoom, (y - now.y) / now.zoom];
    },
    boxToScreen: ([left, top, right, bottom]) => [...toScreen([left, top]), ...toScreen([right, bottom])],
  };
}
