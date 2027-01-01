// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 手指、鼠标、触控板、键盘认成动作。这里只有像素：哪一刻、哪条轨、点中谁都由别人问版面。
 * iPhone 一指横着划是走，捏是缩放，按住一会儿再拖是圈；Mac 滚轮、两指是走，⌘ 滚轮、捏是缩放，中键拖也是走，直接拖就是圈。
 * 圈着的里头拖就是挪（iPhone 也要先按住）；按过「挪」的，按在哪儿拖都是挪。点尺子、拖播放头换到那儿听；尺子上拖、拖圈好的边线都不用等。
 */
import type { At } from './layout.ts';

/** 动到这么多点才算拖。 */
const SLOP = { touch: 8, mouse: 4 };
/** 手指在轨上按住这么久再拖，是圈。 */
const HOLD_MS = 350;
/** 两下隔多久、多远以内算双击。 */
const TWICE = { ms: 420, far: 26 };
/** 松手前最后这么多毫秒走了多远，算松手的快慢；最后一挪到松手隔了这么久，就是停住了才松的。 */
const LATE_MS = 80;
/** 滚轮、触控板一格缩放多少。 */
const WHEEL = { pinch: 0.01, key: 0.002 };

export interface HandsHost {
  content: HTMLElement;
  stage: HTMLElement;
  touch: boolean;
  /** 轨多得要上下滚。 */
  tall(): boolean;
  /** 这一点按着的是什么：播放头、尺子、圈好的边线、轨，还是别处（轨名、空处）。 */
  over(at: At, shift: boolean): Under;
  /** 圈：从按下的那一点起，手到哪圈到哪；`end(false)` 是作废。 */
  mark: { begin(at: At): void; to(at: At): void; end(keep: boolean): void };
  /** 挪：`end(false)` 是没动、作废，放回原处。 */
  move: { begin(at: At): void; to(at: At): void; end(keep: boolean): void };
  cut(): void;
  undo(): void;
  redo(): void;
  hold(): void;
  pan(dx: number, dy: number): void;
  zoom(by: number, x: number): void;
  fling(speed: number): void;
  seek(at: At): void;
  tap(at: At, shift: boolean): void;
  /** Esc：收掉最上面那一样，回答有没有。 */
  escape(): boolean;
  twice(at: At): void;
  play(): void;
  /** 手在内容上拖着：iPhone 上浮着的几条让开。 */
  tug(on: boolean): void;
}
/** `inside`：圈着的里头；`lift`：按过「挪」了，按在哪儿都是。 */
export type Under = 'needle' | 'ruler' | 'edge' | 'inside' | 'lift' | 'lanes' | 'rest';
export interface Hands { busy(): boolean; stop(): void }

const typing = (event: Event): boolean => Boolean((event.composedPath()[0] as Partial<Element> | undefined)?.closest?.('input, textarea, select, button, a, [contenteditable], [role=slider], [role=menuitem]'));

interface GestureEvent extends UIEvent { scale: number; clientX: number }
interface Press { id: number; from: At; last: At; moved: boolean; what: Under; pan: boolean; doing: 'mark' | 'move' | null; hold: number; way: 'x' | 'y' | null; trail: [time: number, x: number][] }

/** 松手时的快慢，每毫秒几个像素。页面一卡，挪的那几下隔得很开：最后一段里只剩一个点时，连着它前面那个一起算。 */
export function speedOf(trail: readonly (readonly [time: number, x: number])[], time: number): number {
  const end = trail.at(-1);
  if (!end || time - end[0] > LATE_MS) return 0;
  const near = trail.findIndex(([at]) => end[0] - at <= LATE_MS);
  const from = trail[Math.min(near, Math.max(0, trail.length - 2))]!;
  return end[0] > from[0] ? (end[1] - from[1]) / (end[0] - from[0]) : 0;
}

export function connectHands(host: HandsHost): Hands {
  const { content, stage, touch } = host;
  const fingers = new Map<number, At>();
  let press: Press | null = null;
  let pinch: { apart: number; x: number } | null = null;
  let last: { at: number; where: At } | null = null;
  let tugging = false;
  const local = ({ clientX, clientY }: { clientX: number; clientY: number }): At => {
    const { x, y } = content.getBoundingClientRect();
    return [clientX - x, clientY - y];
  };
  const pull = (on: boolean): void => {
    if (tugging === on) return;
    tugging = on;
    content.toggleAttribute('data-tug', on);
    host.tug(on);
  };
  const spread = (): { apart: number; x: number } => {
    const [a, b] = [...fingers.values()] as [At, At];
    return { apart: Math.max(20, Math.hypot(a[0] - b[0], a[1] - b[1])), x: (a[0] + b[0]) / 2 };
  };
  /** 不按着了，或者改成别的了：没圈完的作废。 */
  function release(keep = false): Press | null {
    const was = press;
    press = null;
    if (!was) return null;
    clearTimeout(was.hold);
    if (was.doing) host[was.doing].end(keep && (was.doing === 'mark' || was.moved));
    return was;
  }
  function take(now: Press): void {
    now.doing = now.what === 'inside' || now.what === 'lift' ? 'move' : 'mark';
    pull(true);
    host[now.doing].begin(now.from);
  }
  function drop(): void {
    fingers.clear();
    release();
    pinch = null;
    pull(false);
  }

  function down(event: PointerEvent): void {
    if (event.button === 1) event.preventDefault();
    if (event.button > 1) return;
    content.focus({ preventScroll: true });
    host.hold();
    const at = local(event);
    fingers.set(event.pointerId, at);
    try {
      stage.setPointerCapture(event.pointerId);
    } catch {
      // 合成的事件没有指针可抓。
    }
    if (fingers.size === 2) {
      release();
      pinch = spread();
      return;
    }
    if (fingers.size > 2 || pinch) return;
    const what = event.button === 1 ? 'rest' : host.over(at, event.shiftKey);
    const finger = event.pointerType === 'touch' || touch;
    const pan = event.button === 1 || ((what === 'rest' || what === 'lanes' || what === 'inside') && finger);
    const now: Press = { id: event.pointerId, from: at, last: at, moved: false, what, pan, doing: null, hold: 0, way: null, trail: [[event.timeStamp, at[0]]] };
    press = now;
    if ((what === 'lanes' || what === 'inside') && pan && finger) now.hold = window.setTimeout(() => press === now && !now.moved && take(now), HOLD_MS);
  }
  function move(event: PointerEvent): void {
    const at = local(event);
    if (!fingers.has(event.pointerId)) {
      if (!touch) stage.dataset.can = host.over(at, event.shiftKey);
      return;
    }
    fingers.set(event.pointerId, at);
    if (pinch && fingers.size >= 2) {
      const now = spread();
      pull(true);
      host.pan(now.x - pinch.x, 0);
      host.zoom(now.apart / pinch.apart, now.x);
      pinch = now;
      return;
    }
    if (press?.id !== event.pointerId) return;
    if (!press.moved) {
      const [dx, dy] = [at[0] - press.from[0], at[1] - press.from[1]];
      if (Math.hypot(dx, dy) < (touch ? SLOP.touch : SLOP.mouse)) return;
      press.moved = true;
      clearTimeout(press.hold);
      if (!press.doing && !press.pan && press.what !== 'needle' && press.what !== 'rest') take(press);
      // 轨放得下时划永远是横着走；要上下滚的，起手往哪边就只走哪边，不会斜着漂。
      press.way = host.tall() && Math.abs(dy) > Math.abs(dx) ? 'y' : 'x';
    }
    if (press.doing) host[press.doing].to(at);
    else if (press.what === 'needle') {
      pull(true);
      host.seek(at);
    } else if (press.pan) {
      pull(true);
      host.pan(press.way === 'x' ? at[0] - press.last[0] : 0, press.way === 'y' ? at[1] - press.last[1] : 0);
      press.trail.push([event.timeStamp, at[0]]);
      if (press.trail.length > 32) press.trail.shift();
    }
    press.last = at;
  }
  function up(event: PointerEvent): void {
    if (!fingers.delete(event.pointerId)) return;
    if (pinch) {
      if (fingers.size >= 2) pinch = spread();
      else {
        pinch = null;
        pull(false);
      }
      return;
    }
    if (press?.id !== event.pointerId) return;
    const { moved, what, pan, way, trail, last: at, doing } = release(event.type === 'pointerup')!;
    pull(false);
    if (event.type !== 'pointerup' || doing || what === 'lift') return;
    if (moved) {
      if (pan && way === 'x') host.fling(speedOf(trail, event.timeStamp));
      return;
    }
    if (what === 'ruler') return host.seek(at);
    const again = last && event.timeStamp - last.at < TWICE.ms && Math.hypot(at[0] - last.where[0], at[1] - last.where[1]) < TWICE.far;
    last = again ? null : { at: event.timeStamp, where: at };
    if (again) host.twice(at);
    else host.tap(at, event.shiftKey || event.metaKey);
  }
  function wheel(event: WheelEvent): void {
    event.preventDefault();
    host.hold();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
    const [dx, dy] = [event.deltaX * unit, event.deltaY * unit];
    if (event.ctrlKey || event.metaKey) return host.zoom(Math.exp(-dy * (event.ctrlKey ? WHEEL.pinch : WHEEL.key)), local(event)[0]);
    if (Math.abs(dx) >= Math.abs(dy)) return host.pan(-dx, 0);
    if (host.tall() && !event.shiftKey) return host.pan(0, -dy);
    host.pan(-dy, 0);
  }
  // 系统的 WebKit 里，触控板捏合是这三个事件，不是带着 ctrl 的滚轮。
  let pinched = 1;
  const gesture = (event: Event): void => {
    event.preventDefault();
    if (touch) return;
    const { scale, clientX } = event as GestureEvent;
    if (event.type === 'gesturechange') host.zoom(scale / pinched, clientX - content.getBoundingClientRect().x);
    pinched = event.type === 'gestureend' ? 1 : scale;
  };
  function key(event: KeyboardEvent): void {
    if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing && event.keyCode !== 229) {
      if (press?.doing) drop();
      else if (!host.escape()) return;
      event.preventDefault();
      return;
    }
    if (event.key.toLowerCase() === 'z' && (event.metaKey || event.ctrlKey) && !event.altKey && !typing(event)) {
      event.preventDefault();
      if (press?.doing) drop(); // 手里正拖着：放下这一下，不去撤别的
      else if (event.shiftKey) host.redo();
      else host.undo();
      return;
    }
    if ((event.key === 'Backspace' || event.key === 'Delete') && !event.metaKey && !event.ctrlKey && !event.altKey && !press && !typing(event)) {
      event.preventDefault();
      if (!event.repeat) host.cut();
      return;
    }
    if (event.key !== ' ' || event.metaKey || event.ctrlKey || event.altKey || typing(event)) return;
    event.preventDefault();
    if (!event.repeat) host.play();
  }
  const halt = new AbortController();
  const { signal } = halt;
  stage.addEventListener('pointerdown', down, { signal });
  stage.addEventListener('pointermove', move, { signal });
  for (const end of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) stage.addEventListener(end, up, { signal });
  content.addEventListener('wheel', wheel, { signal, passive: false });
  for (const name of ['gesturestart', 'gesturechange', 'gestureend']) content.addEventListener(name, gesture, { signal, passive: false });
  window.addEventListener('keydown', key, { signal });
  window.addEventListener('openartifacts:away', drop, { signal });
  return {
    busy: () => press !== null || pinch !== null,
    stop() {
      drop();
      halt.abort();
    },
  };
}
