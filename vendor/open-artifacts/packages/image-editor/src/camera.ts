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
  /** 平滑地挪过去再整张放下。系统说少些动画的、页面藏着的一步到。人一动手就当已经到了。 */
  glide(): void;
  /** 眼前的那一张换了、原点挪了：屏幕上的东西留在原处，不收边界，还算整张放着。 */
  shift(dx: number, dy: number): void;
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
  /** 画布多大；还没有是 `null`。裁的时候框伸到画布外面，`x`、`y` 是整个要看到的那一块的左上角（没有就是 0）。 */
  paper(): { x?: number; y?: number; w: number; h: number } | null;
  /** 整张放下时，这一块短边在屏幕上至少要这么宽：放不下整张也凑近它。没有就只看整张。 */
  near?(): { box: Bounds; least: number } | null;
  /** 那块地方多大，浮着的东西压住四边多少。 */
  room(): { w: number; h: number; top: number; bottom: number; side: number };
}

const MOST = 8;
/** 凑近一小块时最多放大几倍。 */
const NEAR = 4;
const GLIDE_MS = 180;
const STEP = 1.4;
/** 小数留这么多位：再回来，画出来的一点不差。 */
const fine = (value: number): number => Math.round(value * 1e8) / 1e8;

export function createCamera({ paper, room, near }: CameraHost): Camera {
  const shown = watched<View>({ x: 0, y: 0, zoom: 1, fitted: true });
  /** 正滑着：到哪儿。 */
  let gliding: { to: View; frame: number } | null = null;
  const landed = (): void => {
    if (!gliding) return;
    const { to, frame } = gliding;
    gliding = null;
    cancelAnimationFrame(frame);
    shown.set(to);
  };
  // 滑到一半谁要看、要动，都当已经到了；正画着的那几帧照走到的那里（`shown`）。
  const view = {
    get: shown.get,
    set(next: Partial<View>): void {
      if (gliding) cancelAnimationFrame(gliding.frame);
      gliding = null;
      shown.set(next);
    },
  };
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
  function settled(next: View, spare = 0.3): View {
    const size = paper();
    if (!size || taken) return next;
    const at = place();
    const along = (now: number, start: number, long: number, from: number, space: number): number =>
      (long <= space + 1 ? from + (space - long) / 2 : Math.min(from + space * spare, Math.max(from + space * (1 - spare) - long, now + start))) - start;
    const { x = 0, y = 0, w, h } = size;
    return { ...next, x: along(next.x, x * next.zoom, w * next.zoom, at.x, at.w), y: lifted ? next.y : along(next.y, y * next.zoom, h * next.zoom, at.y, at.h) };
  }
  /** 整张放下是什么样。 */
  function rest(): View {
    const zoom = whole();
    const one = near?.() ?? null;
    if (!one) return settled({ x: 0, y: 0, zoom, fitted: true });
    const [at, [left, top, right, bottom]] = [place(), one.box];
    const [w, h] = [right - left, bottom - top];
    const close = Math.min(at.w / w, at.h / h, NEAR, Math.max(zoom, one.least / Math.min(w, h)));
    return settled({ x: at.x + at.w / 2 - ((left + right) / 2) * close, y: at.y + at.h / 2 - ((top + bottom) / 2) * close, zoom: close, fitted: true }, 0);
  }
  const loose = (): boolean => view.get().zoom > whole() * 1.001;
  const fit = (): void => {
    lifted = false;
    taken = null;
    kept = null;
    view.set(rest());
  };
  function glide(): void {
    landed();
    lifted = false;
    taken = null;
    kept = null;
    const [from, to] = [shown.get(), rest()];
    const still = typeof document === 'undefined' || document.visibilityState === 'hidden' || matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (still || Math.hypot(from.x - to.x, from.y - to.y) + Math.abs(from.zoom - to.zoom) * 900 < 1) return shown.set(to);
    let began = 0;
    const one = (now: number): void => {
      if (!gliding) return;
      began ||= now;
      const part = Math.min(1, (now - began) / GLIDE_MS);
      if (part === 1) return landed();
      const eased = 1 - (1 - part) ** 3;
      gliding.frame = requestAnimationFrame(one);
      shown.set({ x: from.x + (to.x - from.x) * eased, y: from.y + (to.y - from.y) * eased, zoom: from.zoom + (to.zoom - from.zoom) * eased, fitted: true });
    };
    gliding = { to, frame: requestAnimationFrame(one) };
  }
  function zoomTo(zoom: number, [px, py]: Point): void {
    landed();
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
    landed();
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
    get: view.get, subscribe: shown.subscribe, whole, fit, glide, zoomTo, pan, loose, middle, toScreen,
    shift(dx, dy) {
      landed();
      const { x, y } = view.get();
      view.set({ x: x + dx, y: y + dy });
    },
    step(by) {
      landed();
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
