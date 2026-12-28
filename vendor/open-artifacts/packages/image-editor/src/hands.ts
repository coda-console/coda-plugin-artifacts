// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 手和键盘：点中谁、拖着挪、两指缩放、滚轮、圈一块。
 *
 * - 只有选中的那一层拖得动；没选中的、原图，拖的都是画面。
 * - 圈一块：直着拖是框，绕着走是圈，画的时候就显示会成哪种。
 * - 点两下看全部。认两下看手按下去的时刻，不看轮到这里办的时刻：机器忙时差得出一截。
 */
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import type { Desk } from './desk.ts';
import { boundsOf, drawnArea, type Point } from './sight.ts';

const TWICE_MS = 400;
const TWICE_PX = 24;
/** 圈得比这还小（屏幕上）不算。 */
const LEAST = 14;
const typing = (event: Event): boolean => Boolean((event.composedPath()[0] as Element | undefined)?.matches?.('input:not([type=range], [type=radio], [type=checkbox]), textarea, [contenteditable]'));

export interface HandsHost {
  desk: Desk;
  chrome: Chrome;
  /** 整块内容：坐标从它的左上角算。 */
  content: HTMLElement;
  /** 接手指的那一层。 */
  stage: HTMLElement;
  undo(): void;
  redo(): void;
  /** 说着的那条收掉。没有可收的是 `false`。 */
  dismiss(): boolean;
}

export function connectHands({ desk, chrome, content, stage, undo, redo, dismiss }: HandsHost): () => void {
  const { camera, hand, touch } = desk;
  const win = content.ownerDocument.defaultView!;
  const local = (event: { clientX: number; clientY: number }): Point => {
    const { x, y } = content.getBoundingClientRect();
    return [event.clientX - x, event.clientY - y];
  };
  const toPaper = (event: { clientX: number; clientY: number }): Point => camera.toPaper(local(event));

  const fingers = new Map<number, Point>();
  let press: { id: number; at: Point; view: { x: number; y: number }; layer: { id: string; from: Point } | null; moved: boolean } | null = null;
  let pinch: { apart: number; zoom: number; middle: Point } | null = null;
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
  const middleOf = ([a, b]: Point[]): Point => [(a![0] + b![0]) / 2, (a![1] + b![1]) / 2];
  const apartOf = ([a, b]: Point[]): number => Math.max(1, Math.hypot(a![0] - b![0], a![1] - b![1]));

  function tap(event: PointerEvent): void {
    const at = local(event);
    if (tapped && event.timeStamp - tapped.t < TWICE_MS && Math.hypot(at[0] - tapped.at[0], at[1] - tapped.at[1]) < TWICE_PX) {
      tapped = null;
      camera.fit();
      chrome.motion.tapped();
      return;
    }
    tapped = { t: event.timeStamp, at };
    const p = toPaper(event);
    const [top] = desk.under(p);
    const { away } = chrome.state.get();
    dismiss();
    // 控件藏着时点到原图也算点空处：这一下只叫控件回来，要选再点一次。
    if (top === undefined || (away && desk.layer(top)?.kind === 'photo')) {
      if (!away) desk.hold({});
      chrome.motion.tapped();
    } else desk.hold({ picked: { id: top, p } });
  }

  function down(event: PointerEvent): void {
    if (event.button !== 0) return;
    content.focus({ preventScroll: true });
    fingers.set(event.pointerId, local(event));
    try {
      stage.setPointerCapture(event.pointerId);
    } catch {
      // 测试台造的事件没有可抓的指针。
    }
    if (fingers.size > 1) {
      ring = null;
      press = null;
      if (hand.get().path || hand.get().drag) desk.hold({ tool: hand.get().tool, picked: hand.get().picked });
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
    press = { id: event.pointerId, at: local(event), view: { x, y }, layer: picked && onPicked(toPaper(event)) ? { id: picked.id, from: desk.layer(picked.id)!.at! } : null, moved: false };
  }

  function move(event: PointerEvent): void {
    if (!fingers.has(event.pointerId)) {
      if (event.pointerType === 'mouse') stage.dataset.can = hand.get().tool ? '' : onPicked(toPaper(event)) ? 'move' : camera.loose() ? 'pan' : '';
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
    if (press.layer) {
      const { zoom } = camera.get();
      const { id, from } = press.layer;
      if (!desk.layer(id)) return; // 拖到一半别处把它删了
      desk.hold({ picked: hand.get().picked, drag: { id, at: [Math.round(from[0] + dx / zoom), Math.round(from[1] + dy / zoom)] } });
    } else if (camera.loose()) {
      stage.dataset.now = 'pan';
      camera.pan(press.view, dx, dy);
    }
  }

  function up(event: PointerEvent): void {
    if (!fingers.delete(event.pointerId)) return;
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
    const { drag, picked } = hand.get();
    if (!was.layer || !drag) return;
    const { from } = was.layer;
    const moved = done && (drag.at[0] !== from[0] || drag.at[1] !== from[1]);
    // 先交出去再放手：中间不闪回原处。
    if (moved) desk.act({ do: 'move', layer: drag.id, to: drag.at });
    const p = moved && picked?.p ? ([picked.p[0] + drag.at[0] - from[0], picked.p[1] + drag.at[1] - from[1]] as Point) : picked?.p ?? null;
    desk.hold({ picked: picked && { id: picked.id, p } });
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
    // 画圈那一下外框当成了滑动，把四角藏了：等它听完这一下松手，再叫回来。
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
      if (event.shiftKey) redo();
      else undo();
    } else if (event.key === 'Escape') {
      const { tool, picked, area } = hand.get();
      if (tool || picked || area) desk.hold({});
      else if (!dismiss()) return;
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
  listen(content, ['wheel'], wheel, { passive: false });
  listen(content, ['gesturestart', 'gesturechange', 'gestureend'], gesture, { passive: false });
  listen(win, ['keydown'], key);
  off.push(hand.subscribe(({ tool }) => void (stage.dataset.tool = tool ?? '')));
  return () => {
    for (const stop of off) stop();
  };
}
