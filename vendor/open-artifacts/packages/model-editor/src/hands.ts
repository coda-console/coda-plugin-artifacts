// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 手指、鼠标、触控板、键盘。拖永远是转着看，从哪起手都一样；两指拖、右键拖、中键拖、空格拖是平移；捏、滚轮是放大缩小。
 * 动作只有这几样，一样都不写进文件。
 */
import type { Stage, At } from './stage.ts';
import type { Hit } from './three.ts';
import type { Boxing } from './box.ts';

/** 动到这么多点才算拖。 */
const SLOP = { touch: 8, mouse: 4 };
/** 两下隔多久、多远以内算双击。 */
const TWICE = { ms: 420, far: 26 };
/** 滚轮停下多久算这一下完了；隔了多久重新认是鼠标还是触控板。 */
const WHEEL = { rest: 160, again: 260 };
/** 手指按住多久再拖是框。 */
const HOLD_MS = 350;
/** 空格按得比这短的是播停，长的是拿着平移。 */
const SPACE_MS = 300;

export interface HandsHost {
  content: HTMLElement;
  stage: Stage;
  touch: boolean;
  /** 手在内容上拖着：浮着的几条让开。 */
  tug(on: boolean): void;
  /** 点了一下。`hit` 是点中了谁，空处是 `null`；`time`：正播着时按下的那一刻；`shift`：按着 ⇧。 */
  tap(hit: Hit | null, time: number | null, shift: boolean): void;
  /** 「多选」开着：连点两下也是两下点选，不凑近。 */
  picking(): boolean;
  /** 框选：Mac 按着 ⇧ 拖，手指按住一会儿再拖。 */
  box: Boxing;
  /** 双击：点中了谁。 */
  twice(hit: Hit | null): void;
  /** 手柄：从它上面起手的才是挪，别处都是转着看。 */
  grips: { grab(at: At): boolean; pull(at: At): void; release(keep: boolean): void; near(at: At | null): boolean };
  /** ⌘Z、⇧⌘Z。 */
  undo(): void;
  redo(): void;
  /** 空格。 */
  play(): void;
  /** Esc：用上了回答真。 */
  escape(): boolean;
}
export interface Hands {
  tugging(): boolean;
  /** 整个收掉：记着的手指、按着的、捏着的、正框着的全忘掉，抓着的指针放掉。标签切走、换了画面时叫。 */
  drop(): void;
  stop(): void;
}

const typing = (event: Event): boolean => Boolean((event.composedPath()[0] as Partial<Element> | undefined)?.closest?.('input, textarea, select, [contenteditable]'));
/** 空格落在这些上面是按它。 */
const pressing = (event: Event): boolean => Boolean((event.composedPath()[0] as Partial<Element> | undefined)?.closest?.('button, a, [role=slider], [role=radio], [role=checkbox], [role=menuitem]'));

interface GestureEvent extends UIEvent { scale: number; clientX: number; clientY: number }
interface Press { id: number; from: At; last: At; moved: boolean; pan: boolean; shift: boolean; button: number; at: number; time: number | null; hit: Hit | null; box: boolean; armed: boolean; grip: boolean; timer: number }

export function connectHands({ content, stage, touch, tug, tap, picking, box: boxing, grips, undo, redo, twice, play, escape }: HandsHost): Hands {
  const { eye } = stage;
  const box = content.querySelector<HTMLElement>('.td-stage')!;
  const fingers = new Map<number, At>();
  let press: Press | null = null;
  let pinch: { apart: number; middle: At } | null = null;
  let last: { at: number; where: At } | null = null;
  let space: number | null = null;
  let tugging = false;
  const local = ({ clientX, clientY }: { clientX: number; clientY: number }): At => {
    const { x, y } = content.getBoundingClientRect();
    return [clientX - x, clientY - y];
  };
  const pull = (on: boolean): void => {
    if (tugging === on) return;
    tugging = on;
    content.toggleAttribute('data-tug', on);
    tug(on);
    stage.soon();
  };
  const spread = (): { apart: number; middle: At } => {
    const [a, b] = [...fingers.values()] as [At, At];
    return { apart: Math.max(20, Math.hypot(a[0] - b[0], a[1] - b[1])), middle: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
  };

  /** 正框着：框里记的是开始那一刻的位置，镜头不能动。 */
  const framing = (): boolean => Boolean(press?.box && (press.armed || press.moved));
  /** 按着的这一下作废，框着的一起收。 */
  function cancel(): void {
    const was = press;
    if (!was) return;
    if (was.grip) grips.release(false);
    press = null;
    clearTimeout(was.timer);
    if (!was.box) return;
    boxing.arm(null);
    boxing.end(false);
  }
  /** 整个收掉：只有这一处。放掉指针以后还会来几个 `lostpointercapture`，那时这几根已经不记着了。 */
  function drop(): void {
    for (const id of fingers.keys()) {
      try {
        box.releasePointerCapture(id);
      } catch {
        // 已经没有这根指针了。
      }
    }
    fingers.clear();
    pinch = null;
    cancel();
    clearTimeout(resting);
    pull(false);
  }

  function down(event: PointerEvent): void {
    if (event.button === 1) event.preventDefault();
    content.focus({ preventScroll: true });
    if (stage.gliding()) stage.hold();
    const at = local(event);
    fingers.set(event.pointerId, at);
    try {
      box.setPointerCapture(event.pointerId);
    } catch {
      // 合成的事件没有指针可抓。
    }
    if (fingers.size === 2) {
      cancel();
      pinch = spread();
      return;
    }
    if (fingers.size > 2 || pinch) return;
    const pan = event.button === 1 || event.button === 2 || space !== null;
    const grip = !pan && event.button === 0 && !event.shiftKey && grips.grab(at);
    const playing = stage.playing() && !pan;
    // 正播着：点没点中照按下那一刻算，松手时它已经走开了。
    press = { id: event.pointerId, from: at, last: at, moved: false, pan, shift: event.shiftKey, button: event.button, at: event.timeStamp, time: playing ? stage.time() : null, box: false, armed: false, grip, timer: 0, hit: playing ? stage.hitNear(at) : null };
    if (pan || grip || event.button !== 0 || !boxing.may()) {
      if (grip) stage.soon();
      return;
    }
    if (event.pointerType !== 'touch' && !touch) press.box = event.shiftKey;
    else {
      const held = press;
      held.timer = window.setTimeout(() => {
        if (press !== held || held.moved) return;
        held.box = held.armed = true;
        boxing.arm(held.from);
      }, HOLD_MS);
    }
  }
  function move(event: PointerEvent): void {
    if (!fingers.has(event.pointerId)) {
      if (!touch && event.buttons === 0) box.toggleAttribute('data-grab', grips.near(local(event)));
      return;
    }
    const at = local(event);
    fingers.set(event.pointerId, at);
    if (pinch && fingers.size >= 2) {
      const now = spread();
      pull(true);
      stage.hold();
      eye.pan(now.middle[0] - pinch.middle[0], now.middle[1] - pinch.middle[1]);
      eye.zoom(pinch.apart / now.apart, ...now.middle);
      pinch = now;
      return stage.soon();
    }
    if (press?.id !== event.pointerId) return;
    if (!press.moved) {
      if (Math.hypot(at[0] - press.from[0], at[1] - press.from[1]) < (touch ? SLOP.touch : SLOP.mouse)) return;
      // 机器一顿，到点的钟会比手指动的那一下先响：照手指的时刻算。
      if (press.armed && event.timeStamp - press.at < HOLD_MS) {
        press.box = press.armed = false;
        boxing.arm(null);
      }
      press.moved = true;
      clearTimeout(press.timer);
      if (press.box) boxing.start(press.from, press.shift || picking());
    }
    pull(true);
    if (press.grip) {
      grips.pull(at);
      return stage.soon();
    }
    stage.hold();
    const [dx, dy] = [at[0] - press.last[0], at[1] - press.last[1]];
    if (press.box) boxing.move(at);
    else if (press.pan) eye.pan(dx, dy);
    else eye.turn(dx, dy);
    press.last = at;
    stage.soon();
  }
  /** 一根手指没了（抬起、被取消、丢了指针捕获）：只放这一根。抬手之后还会跟着来一个丢捕获，那时已经不记着它了。 */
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
    const { moved, button, pan, shift, from, at, hit: had, time, box, armed, grip, timer } = press;
    press = null;
    clearTimeout(timer);
    pull(false);
    // 落在手柄上没拖就松手：照点算，箭头底下的那件也点得到。
    if (grip) grips.release(moved && event.type === 'pointerup');
    if (box) {
      boxing.arm(null);
      boxing.end(event.type === 'pointerup');
      // 手指按住没拖就松手：什么都不发生。⇧ 点没拖动的照点算。
      if (moved || armed) return;
    }
    if (moved || pan || button !== 0 || event.type !== 'pointerup') return;
    const hit = had ?? stage.hitAt(from);
    if (!shift && !picking() && last && at - last.at < TWICE.ms && Math.hypot(from[0] - last.where[0], from[1] - last.where[1]) < TWICE.far) {
      last = null;
      return twice(hit);
    }
    last = { at, where: from };
    tap(hit, had ? time : null, shift);
  }

  // 鼠标滚轮是放大，触控板两指滑是平移、捏是放大；认不准的按平移；⌘ 滚轮一定是放大。
  let [wheeled, mouse, resting] = [0, false, 0];
  function wheel(event: WheelEvent): void {
    if ((event.target as Element).closest('.td-time')) return;
    event.preventDefault();
    if (framing()) return;
    const at = local(event);
    const now = performance.now();
    const lines = event.deltaMode === 1;
    if (now - wheeled > WHEEL.again) mouse = event.deltaX === 0 && (lines || (Math.abs(event.deltaY) >= 100 && Number.isInteger(event.deltaY)));
    wheeled = now;
    stage.hold();
    if (event.ctrlKey || event.metaKey) eye.zoom(Math.exp(event.deltaY * (Math.abs(event.deltaY) > 40 ? 0.003 : 0.012)), ...at);
    else if (mouse) eye.zoom(Math.exp((lines ? event.deltaY * 33 : event.deltaY) * 0.0014), ...at);
    else eye.pan(-event.deltaX, -event.deltaY);
    pull(true);
    clearTimeout(resting);
    resting = window.setTimeout(() => {
      if (!press && !pinch) pull(false);
    }, WHEEL.rest);
    stage.soon();
  }
  // Safari 的触控板捏合。手指的设备上由上面两根手指管，这里只拦住整页跟着放大。
  let scale = 1;
  function gesture(event: Event): void {
    event.preventDefault();
    if (touch) return;
    const now = event as GestureEvent;
    if (event.type === 'gesturestart') scale = 1;
    else {
      // 框着时不理，放大的倍数照记：框完接着捏不跳一下。
      if (!framing()) stage.zoom(scale / now.scale, local(now));
      scale = now.scale;
    }
  }

  function keyDown(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.isComposing || typing(event)) return;
    if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
    } else if (event.key === ' ' && !pressing(event)) {
      event.preventDefault();
      if (!event.repeat) space = performance.now();
    } else if (event.key === 'Escape') {
      // 正框着、正拖着手柄的这一下 Esc 就用在收掉它上。
      const busy = framing() || press?.grip;
      drop();
      if (busy || escape()) event.preventDefault();
    }
  }
  function keyUp(event: KeyboardEvent): void {
    if (event.key !== ' ' || space === null) return;
    const quick = performance.now() - space < SPACE_MS && !tugging;
    space = null;
    if (quick && !typing(event)) play();
  }
  /** 窗口丢了焦点，松开的那一下就听不见了。 */
  const blur = (): void => {
    space = null;
    drop();
  };
  const menu = (event: Event): void => event.preventDefault();

  const offs: (() => void)[] = [];
  const on = (node: EventTarget, name: string, run: (event: never) => void, options?: AddEventListenerOptions): void => {
    node.addEventListener(name, run as EventListener, options);
    offs.push(() => node.removeEventListener(name, run as EventListener, options));
  };
  on(box, 'pointerdown', down);
  on(box, 'pointermove', move);
  on(box, 'pointerup', up);
  on(box, 'pointercancel', up);
  // 只认自己抓着的：手指落在里头的元素上时，改由这一层抓会让那个元素先丢一次。
  on(box, 'lostpointercapture', (event: PointerEvent) => {
    if (event.target === box) up(event);
  });
  on(box, 'contextmenu', menu);
  on(content, 'wheel', wheel, { passive: false });
  for (const name of ['gesturestart', 'gesturechange', 'gestureend']) on(content, name, gesture, { passive: false });
  on(window, 'keydown', keyDown);
  on(window, 'keyup', keyUp);
  on(window, 'blur', blur);
  return {
    tugging: () => tugging,
    drop,
    stop() {
      clearTimeout(resting);
      clearTimeout(press?.timer);
      for (const off of offs) off();
    },
  };
}
