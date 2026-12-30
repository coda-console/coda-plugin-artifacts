// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 手和键盘：点中谁、拖着挪、两指缩放、滚轮、圈一块。
 *
 * - 只有选中的那一层拖得动；没选中的、原图，拖的都是画面。拖四个角是放大缩小，对面那个角钉住。
 * - iPhone 上划动画面才把四角藏起来；动的是一层东西，松手就叫回来：接着多半要撤销、换一样。
 * - 圈一块：直着拖是框，绕着走是圈，画的时候就显示会成哪种。
 * - 点两下字是改字，别处是看全部。认两下看手按下去的时刻，不看轮到这里办的时刻：机器忙时差得出一截。
 */
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import { FIELDS, type Desk } from './desk.ts';
import { cornersOf } from './outline.ts';
import { boundsOf, drawnArea, type Point } from './sight.ts';
import type { Typing } from './typing.ts';

/** 鼠标照 macOS 默认的双击；手指短一点，点一下叫回四角、接着再点一下不当成双击。 */
const TWICE_MS = { mouse: 500, touch: 400 };
const TWICE_PX = 24;
/** 圈得比这还小（屏幕上）不算。 */
const LEAST = 14;
/** 拉小了也还剩这么多，画布上的：字的字号、小图的短边。 */
const SMALLEST = { text: 12, picture: 8 };
const LARGEST = { text: 2000, picture: 8192 };
const typing = (event: Event): boolean => Boolean((event.composedPath()[0] as Element | undefined)?.matches?.(FIELDS));

export interface HandsHost {
  desk: Desk;
  chrome: Chrome;
  /** 整块内容：坐标从它的左上角算。 */
  content: HTMLElement;
  /** 接手指的那一层。 */
  stage: HTMLElement;
  typing: Typing;
  /** 写着「说一句」时点了另一样：改说它。没在写是 `false`。 */
  turn(layer: string, p: Point): boolean;
  /** 说着的那条收掉。没有可收的是 `false`。 */
  dismiss(): boolean;
  /** 看着旧版本：回到现在。没在看是 `false`。 */
  leave(): boolean;
}

export function connectHands({ desk, chrome, content, stage, typing: words, turn, dismiss, leave }: HandsHost): () => void {
  const { camera, hand, touch } = desk;
  const win = content.ownerDocument.defaultView!;
  const local = (event: { clientX: number; clientY: number }): Point => {
    const { x, y } = content.getBoundingClientRect();
    return [event.clientX - x, event.clientY - y];
  };
  const toPaper = (event: { clientX: number; clientY: number }): Point => camera.toPaper(local(event));

  const fingers = new Map<number, Point>();
  let press: { id: number; at: Point; view: { x: number; y: number }; layer: { id: string; from: Point } | null; pull: Pull | null; moved: boolean } | null = null;
  let hinted = false;
  let pinch: { apart: number; zoom: number; middle: Point } | null = null;
  /** 拉着一个角：对面那个角、从那儿到这儿有多远（画布上的），开始时多大。 */
  interface Pull { id: string; fixed: Point; reach: Point; from: Point; at: Point; size: number | [number, number] }
  let ring: { id: number; at: Point; points: Point[] } | null = null;
  let tapped: { t: number; at: Point } | null = null;

  /** 按在选中的那一层的框里（框外再容一点）。 */
  function onPicked(p: Point): boolean {
    const { picked } = hand.get();
    if (!picked || !desk.movable(picked.id)) return false;
    const box = desk.sight.box(desk.docs(), picked.id);
    const slack = (touch ? 14 : 6) / camera.get().zoom;
    return box !== null && p[0] >= box[0] - slack && p[0] <= box[2] + slack && p[1] >= box[1] - slack && p[1] <= box[3] + slack;
  }
  /** 离选中那一层的哪个角最近，又够近。东西小的时候，里面多留给挪。 */
  function gripAt([x, y]: Point): number {
    const { picked } = hand.get();
    const corners = picked && cornersOf(desk, picked.id);
    if (!corners) return -1;
    const [[l, t], , [r, b]] = corners;
    const most = touch ? 24 : 10;
    const near = x > l && x < r && y > t && y < b ? Math.min(most, Math.min(r - l, b - t) / 4) : most;
    const far = corners.map((corner) => Math.hypot(x - corner[0], y - corner[1]));
    const least = Math.min(...far);
    return least <= near ? far.indexOf(least) : -1;
  }
  function pullFrom(grip: number, p: Point): Pull {
    const { id } = hand.get().picked!;
    const layer = desk.layer(id)!;
    const [l, t, r, b] = desk.sight.box(desk.docs(), id)!;
    const corners: Point[] = [[l, t], [r, t], [r, b], [l, b]];
    const [here, fixed] = [corners[grip]!, corners[(grip + 2) % 4]!];
    return { id, fixed, reach: [here[0] - fixed[0], here[1] - fixed[1]], from: p, at: layer.at!, size: layer.kind === 'text' ? layer.text!.size : layer.size! };
  }
  function pullTo({ id, fixed, reach, from, at, size }: Pull, p: Point): void {
    let k = Math.max(0.02, 1 + ((p[0] - from[0]) * reach[0] + (p[1] - from[1]) * reach[1]) / Math.max(1, reach[0] ** 2 + reach[1] ** 2));
    if (typeof size === 'number') {
      const next = Math.round(Math.min(LARGEST.text, Math.max(Math.min(SMALLEST.text, size), size * k)));
      k = next / size;
      desk.attempt(id, { 'text.size': next, at: at.map((one, i) => Math.round(fixed[i]! + (one - fixed[i]!) * k)) }, true);
      return;
    }
    k = Math.min(LARGEST.picture / Math.max(...size), Math.max(SMALLEST.picture / Math.min(...size), k));
    const next = size.map((one) => Math.max(1, Math.round(one * k)));
    desk.attempt(id, { size: next, at: next.map((one, i) => Math.round(reach[i]! < 0 ? fixed[i]! - one : fixed[i]!)) }, true);
  }
  const middleOf = ([a, b]: Point[]): Point => [(a![0] + b![0]) / 2, (a![1] + b![1]) / 2];
  const apartOf = ([a, b]: Point[]): number => Math.max(1, Math.hypot(a![0] - b![0], a![1] - b![1]));

  function tap(event: PointerEvent): void {
    const at = local(event);
    if (hand.get().tool === 'text') {
      tapped = null;
      chrome.hint(''); // 怎么放的那句
      return words.add(toPaper(event));
    }
    if (tapped && event.timeStamp - tapped.t < TWICE_MS[touch ? 'touch' : 'mouse'] && Math.hypot(at[0] - tapped.at[0], at[1] - tapped.at[1]) < TWICE_PX) {
      tapped = null;
      const p = toPaper(event);
      const [top] = desk.mayEdit() ? desk.under(p) : [];
      if (top !== undefined && desk.layer(top)!.kind === 'text') {
        chrome.hint(''); // 双击就能改字的那句
        return words.begin(top, p);
      }
      camera.fit();
      chrome.motion.tapped();
      return;
    }
    tapped = { t: event.timeStamp, at };
    const p = toPaper(event);
    const [top] = desk.under(p);
    const { away } = chrome.state.get();
    if (top !== undefined && !away && turn(top, p)) return;
    dismiss();
    // 控件藏着时点到原图也算点空处：这一下只叫控件回来，要选再点一次。
    if (top === undefined || (away && desk.layer(top)?.kind === 'photo')) {
      if (!away) desk.hold({});
      chrome.motion.tapped();
      return;
    }
    if (desk.viewing()) return;
    desk.hold({ picked: { id: top, p } });
    if (hinted || !desk.mayEdit() || desk.layer(top)?.kind !== 'text') return;
    hinted = true;
    chrome.hint(touch ? '点两下就能改字' : '双击就能改字');
  }

  function down(event: PointerEvent): void {
    if (event.button !== 0) return;
    const typed = words.on();
    if (fingers.size > 0) desk.land(false); // 第二根手指下来：正拖着的不算
    else desk.settle();
    content.focus({ preventScroll: true });
    fingers.set(event.pointerId, local(event));
    desk.touching(true);
    try {
      stage.setPointerCapture(event.pointerId);
    } catch {
      // 测试台造的事件没有可抓的指针。
    }
    if (typed) { // 点别处只是打完字，不顺手选别的
      press = null;
      tapped = null;
      return;
    }
    if (fingers.size > 1) {
      ring = null;
      press = null;
      if (hand.get().path) desk.hold({ tool: hand.get().tool, picked: hand.get().picked });
      const two = [...fingers.values()].slice(0, 2);
      pinch = { apart: apartOf(two), zoom: camera.get().zoom, middle: middleOf(two) };
      return;
    }
    if (hand.get().tool === 'area') {
      desk.hold({ tool: 'area' });
      ring = { id: event.pointerId, at: local(event), points: [toPaper(event)] };
      return;
    }
    const { picked } = hand.get();
    const { x, y } = camera.get();
    const grip = hand.get().tool ? -1 : gripAt(local(event));
    const layer = grip < 0 && picked && onPicked(toPaper(event)) ? { id: picked.id, from: desk.layer(picked.id)!.at! } : null;
    press = { id: event.pointerId, at: local(event), view: { x, y }, layer, pull: grip < 0 ? null : pullFrom(grip, toPaper(event)), moved: false };
  }

  function move(event: PointerEvent): void {
    if (!fingers.has(event.pointerId)) {
      const grip = event.pointerType !== 'mouse' || hand.get().tool ? -1 : gripAt(local(event));
      if (grip >= 0) stage.dataset.can = grip % 2 ? 'nesw' : 'nwse';
      else if (event.pointerType === 'mouse') stage.dataset.can = hand.get().tool ? '' : onPicked(toPaper(event)) ? 'move' : camera.loose() ? 'pan' : '';
      return;
    }
    const at = local(event);
    fingers.set(event.pointerId, at);
    if (pinch) {
      const two = [...fingers.values()].slice(0, 2);
      if (two.length < 2) return;
      const middle = middleOf(two);
      camera.pan(camera.get(), middle[0] - pinch.middle[0], middle[1] - pinch.middle[1]);
      camera.zoomTo((pinch.zoom * apartOf(two)) / pinch.apart, middle);
      pinch.middle = middle;
      return;
    }
    if (ring?.id === event.pointerId) {
      if (ring.points.length === 1 && Math.hypot(at[0] - ring.at[0], at[1] - ring.at[1]) <= 4) return;
      const passed = event.getCoalescedEvents?.() ?? [];
      ring.points.push(...(passed.length > 0 ? passed : [event]).map(toPaper));
      desk.hold({ tool: 'area', path: [...ring.points] });
      return;
    }
    if (press?.id !== event.pointerId) return;
    const [dx, dy] = [at[0] - press.at[0], at[1] - press.at[1]];
    if (!press.moved && Math.hypot(dx, dy) < (touch ? 8 : 4)) return;
    press.moved = true;
    // 拖到一半别处把它删了：`attempt` 不收，这一下就空着走完。
    if (press.pull) pullTo(press.pull, toPaper(event));
    else if (press.layer) {
      const { zoom } = camera.get();
      const { id, from } = press.layer;
      desk.attempt(id, { at: [Math.round(from[0] + dx / zoom), Math.round(from[1] + dy / zoom)] }, true);
    } else if (camera.loose()) {
      stage.dataset.now = 'pan';
      camera.pan(press.view, dx, dy);
    }
  }

  function up(event: PointerEvent): void {
    if (!fingers.delete(event.pointerId)) return;
    desk.touching(fingers.size > 0);
    const done = event.type === 'pointerup';
    stage.dataset.now = '';
    if (pinch) {
      if (fingers.size < 2) pinch = null;
      press = null;
      return;
    }
    if (ring?.id === event.pointerId) return circled(done);
    const was = press;
    if (was?.id !== event.pointerId) return;
    press = null;
    if (!was.moved) {
      if (done) tap(event);
      return;
    }
    const { picked } = hand.get();
    const trial = desk.trial();
    if (!trial || !picked) return;
    const to = trial.set['at'] as Point;
    desk.land(done);
    showCorners();
    if (was.pull) {
      desk.hold({ picked: { id: picked.id, p: null } });
    } else if (done && picked.p) {
      const { from } = was.layer!;
      desk.hold({ picked: { id: picked.id, p: [picked.p[0] + to[0] - from[0], picked.p[1] + to[1] - from[1]] } });
    }
  }
  function circled(done: boolean): void {
    const { points } = ring!;
    ring = null;
    const { w, h } = desk.paper()!;
    const { zoom } = camera.get();
    const area = drawnArea(points, w, h, 3 / zoom);
    const [left, top, right, bottom] = boundsOf(area);
    if (!done) return desk.hold({ tool: 'area' });
    if (area.length < 3 || (right - left) * zoom < LEAST || (bottom - top) * zoom < LEAST) {
      desk.hold({ tool: 'area' });
      chrome.hint('圈大一点');
      return;
    }
    desk.hold({ area });
    chrome.hint(''); // 怎么圈的那句
    showCorners();
  }
  /** 挪一层、拉角、画圈那一下外框当成了滑动，把四角藏了：等它听完这一下松手，再叫回来。 */
  function showCorners(): void {
    if (touch) setTimeout(() => chrome.motion.tapped(), 40);
  }

  function wheel(event: WheelEvent): void {
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      camera.zoomTo(camera.get().zoom * Math.exp(-event.deltaY * (Math.abs(event.deltaY) > 40 ? 0.003 : 0.012)), local(event));
    } else if (camera.loose()) {
      event.preventDefault();
      camera.pan(camera.get(), -event.deltaX, -event.deltaY);
    }
  }
  /** 只有 WebKit 有：Mac 上是触控板捏合；手指的那一份由上面的两指管，这里只拦住整页缩放。 */
  let began = 1;
  function gesture(event: Event): void {
    event.preventDefault();
    if (touch) return;
    if (event.type === 'gesturestart') began = camera.get().zoom;
    else camera.zoomTo(began * (event as Event & { scale: number }).scale, local(event as MouseEvent));
  }

  function key(event: KeyboardEvent): void {
    if (event.defaultPrevented || typing(event)) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      if (event.shiftKey) desk.redo();
      else desk.undo();
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && hand.get().picked && desk.mayEdit() && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      desk.remove(hand.get().picked!.id);
    } else if (event.key === 'Escape') {
      const { tool, picked, area } = hand.get();
      if (tool || picked || area) desk.hold({});
      else if (!leave() && !dismiss()) return;
      event.preventDefault();
    }
  }

  const off: (() => void)[] = [];
  const listen = <E extends Event>(target: EventTarget, types: string[], listener: (event: E) => void, options?: AddEventListenerOptions): void => {
    for (const type of types) {
      target.addEventListener(type, listener as EventListener, options);
      off.push(() => target.removeEventListener(type, listener as EventListener, options));
    }
  };
  listen(stage, ['pointerdown'], down);
  listen(stage, ['pointermove'], move);
  listen(stage, ['pointerup', 'pointercancel'], up);
  // 手指点完，浏览器还补一套鼠标事件：别让它把光标从刚开的输入框里抢走。
  listen(stage, ['mousedown'], (event: MouseEvent) => void (words.on() && event.preventDefault()));
  listen(content, ['wheel'], wheel, { passive: false });
  listen(content, ['gesturestart', 'gesturechange', 'gestureend'], gesture, { passive: false });
  listen(win, ['keydown'], key);
  off.push(hand.subscribe(({ tool }) => void (stage.dataset.tool = tool ?? '')));
  return () => {
    for (const stop of off) stop();
  };
}
