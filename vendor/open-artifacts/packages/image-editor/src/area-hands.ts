// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 圈一块的手。按下那一刻就定了是哪一种，中途不变：
 *
 * - 还没圈、或者按在圈外：点一下圈住那样东西，拖是拖出一个框（圈着的换成新的；亮着「加一块」「减一块」的是加进来、减出去）。
 * - 按在边线上：拖着调，只动手底下那一段。
 * - 按在圈里：整个挪。还是一个框的，四边四角另有把手。
 *
 * 只认按下的那一根手指；第二根下来、系统收走，这一下不算。松手以后线不许自己动：还在算的时候画的就是松手那一刻的样子。
 * 手机上一帧来好几下移动，只在画那一帧（{@link AreaHands.tick}）里算最后那一下。
 */
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import { SMALLEST, slid, type Draft, type Mode } from './area-draft.ts';
import { begin, eased, grab, near, outline, pull, REACH, shade, type Hit, type Pulled, type Tug } from './area-edge.ts';
import { boxOf, holds } from './area-mask.ts';
import type { PictureRoom as Room } from '@openartifactsai/runtime';
import { gripAt } from './crop-math.ts';
import { FIELDS, type Desk } from './desk.ts';
import type { Bounds, Point } from './sight.ts';

/** 鼠标准，边线让得少：线外、线里各几点。 */
const CLOSE = { out: 10, inn: 8 };
/** 框比这还小（屏幕上）不算。 */
const LEAST = 14;
/** 拖到边上画面自己挪：从离边多远开始，多快。 */
const CREEP = { from: 40, least: 6, speed: 0.32 };
/** 描线、压暗多算屏幕外面这么宽。 */
const SPARE = 60;

/** 抓着框的哪一边、哪一角。 */
type Grip = readonly [number, number];
interface Press {
  id: number;
  /** 按下、现在在屏幕的哪。 */
  at: Point;
  now: Point;
  /** 按下时在平面的哪。 */
  from: Point;
  moved: boolean;
  /** 松手了：`true` 是算数，`false` 是系统收走的。 */
  ended: boolean | null;
  dropped: boolean;
  /** 上一回照着算的：手在哪、画面在哪。都没变就不再算。 */
  last: string;
  /** 按下时 ⇧、⌥、亮着的灯。 */
  mode: Mode;
  what: What | null;
}
export type What =
  | { do: 'edge'; hit: Hit; z: number; tug: Tug | null; got: Pulled | null; art: Art | null }
  | { do: 'shift'; by: Point }
  | { do: 'slide'; grip: Grip; was: Bounds; box: Bounds }
  | { do: 'pull'; grip: Grip; was: Bounds; box: Bounds }
  | { do: 'new'; from: Point; off: boolean; grip: Grip; box: Bounds };
/** 拖着边时画的三样，都是格子上的。 */
export interface Art { still: Point[][]; live: Point[][]; dark: Point[][] }

export interface AreaHands {
  down(event: PointerEvent, at: Point): void;
  /** 这一根手指归不归它。 */
  owns(id: number): boolean;
  move(event: PointerEvent, at: Point): void;
  up(event: PointerEvent, at: Point, done: boolean): void;
  /** 手上的一下不要了。没有是 `false`。 */
  cancel(): boolean;
  /** 鼠标没按着，停在这儿；`null` 是移开了。 */
  hover(at: Point | null): void;
  key(event: KeyboardEvent): boolean;
  /** 每一帧一回，在画之前。 */
  tick(now: number): void;
  /** 正拖着的、松了手还在算的那一下；还没动起来的是 `null`。 */
  tugging(): { what: What; mode: Mode; now: Point } | null;
  /** 鼠标停在边线上：会跟着走的那一段，格子上的。 */
  close(): readonly Point[] | null;
  stop(): void;
}
export interface AreaHandsHost {
  draft: Draft;
  desk: Desk;
  chrome: Chrome;
  content: HTMLElement;
  stage: HTMLElement;
  /** 开始拖了：开着的批注收掉。 */
  began(): void;
  /** 下一帧再画。 */
  later(): void;
  /** 点选那张小卡开着，Esc 先收它：用掉了回答 `true`。 */
  card(): boolean;
  /** Esc 退到手上的圈了：改着一层的圈就不改了，回答 `true`。 */
  escape(): boolean;
}

const clamp = (v: number, low: number, high: number): number => Math.max(low, Math.min(high, v));
const heldBy = ([x, y]: Point, [l, t, r, b]: Bounds): Point => [clamp(x, l, r), clamp(y, t, b)];
const within = ([x, y]: Point, [l, t, r, b]: Bounds): boolean => x >= l && y >= t && x <= r && y <= b;
/** 拖角、拖边：手走多少那条边就走多少；到照片的边就停，不翻面，不小于 `least`（本来就更小的，不许再小）。 */
function pulled(was: Bounds, [across, down]: Grip, [dx, dy]: Point, [l, t, r, b]: Bounds, least: number): Bounds {
  const next: Bounds = [...was];
  const spare = [Math.min(least, was[2] - was[0]), Math.min(least, was[3] - was[1])] as const;
  if (across < 0) next[0] = clamp(was[0] + dx, l, was[2] - spare[0]);
  if (across > 0) next[2] = clamp(was[2] + dx, was[0] + spare[0], r);
  if (down < 0) next[1] = clamp(was[1] + dy, t, was[3] - spare[1]);
  if (down > 0) next[3] = clamp(was[3] + dy, was[1] + spare[1], b);
  return next;
}

export function connectAreaHands({ draft, desk, chrome, content, stage, began, later, card, escape }: AreaHandsHost): AreaHands {
  const { camera, hand, touch, say } = desk;
  const win = content.ownerDocument.defaultView!;
  let press: Press | null = null;
  /** 松了手还没算完的：照松手那一刻画着。 */
  let settling: Press | null = null;
  let hovered: Point | null = null;
  let looked = true;
  let close: readonly Point[] | null = null;
  let crept = 0;
  const on = (): boolean => hand.get().tool === 'area';

  const can = (what: string): void => {
    if (stage.dataset.can !== what) stage.dataset.can = what;
  };
  /** 一格在屏幕上几点，那一处的。 */
  const zoomAt = (at: Point): number => draft.ground()!.scale(at) * camera.get().zoom;
  const modeOf = (event: PointerEvent): Mode => (!draft.ring() ? null : touch ? draft.mode() : event.altKey ? 'sub' : event.shiftKey ? 'add' : draft.mode());

  /** 按在 `at` 是哪一种。 */
  function whatAt(at: Point, p: Point, mode: Mode): What {
    const here = draft.ground()!;
    const now = draft.ring();
    const frame = mode === null ? draft.live() : null;
    if (frame) {
      const seen = camera.boxToScreen(frame);
      const grip = gripAt(at, seen, touch);
      if (grip) return { do: 'pull', grip, was: frame, box: frame };
      if (within(at, seen)) return { do: 'slide', grip: [0, 0], was: frame, box: frame };
    } else if (mode === null && now) {
      const spot = here.toCells(p);
      if (spot) {
        const z = zoomAt(spot);
        const hit = grab(now.mask, spot, z, touch ? REACH : CLOSE);
        if (hit) return { do: 'edge', hit, z, tug: null, got: null, art: null };
        if (holds(now.mask, spot)) return { do: 'shift', by: [0, 0] };
      }
    }
    const from = heldBy(p, here.bounds);
    return { do: 'new', from, off: !here.on(p), grip: [1, 1], box: [...from, ...from] };
  }

  /** 手现在在哪、画面现在在哪 → 拖成什么样。都照平面上的点算：画面自己挪的时候，手没动也接着变。 */
  function follow(one: Press): void {
    const here = draft.ground();
    const { what } = one;
    if (!here || !what) return;
    const { x: left, y: top, zoom } = camera.get();
    const key = [...one.now, left, top, zoom].join();
    if (one.last === key) return;
    one.last = key;
    const p = camera.fromScreen(one.now);
    const by = eased([(p[0] - one.from[0]) * zoom, (p[1] - one.from[1]) * zoom]).map((v) => v / zoom) as Point;
    if (what.do === 'pull') what.box = pulled(what.was, what.grip, by, here.bounds, SMALLEST / zoom);
    else if (what.do === 'slide') what.box = slid(what.was, by, here.bounds);
    else if (what.do === 'new') {
      const [x, y] = heldBy(p, here.bounds);
      const [a, b] = what.from;
      what.box = [Math.min(a, x), Math.min(b, y), Math.max(a, x), Math.max(b, y)];
      what.grip = [x < a ? -1 : 1, y < b ? -1 : 1];
    } else if (what.do === 'shift') {
      const { mask } = draft.ring()!;
      const [a, b] = [here.toCells(one.from), here.toCells([one.from[0] + by[0], one.from[1] + by[1]])];
      if (!a || !b) return; // 换不过去：停在上一处
      const box = boxOf(mask);
      const to = slid([...box], [b[0] - a[0], b[1] - a[1]], [...here.room(mask)]);
      what.by = [Math.round(to[0] - box[0]), Math.round(to[1] - box[1])];
    } else {
      const { mask } = draft.ring()!;
      const room = here.room(mask);
      what.tug ??= begin(mask, what.hit, what.z, room);
      const start = here.toPlane(what.hit.at);
      const to = start && here.toCells([start[0] + by[0], start[1] + by[1]]);
      if (!to) return;
      const [x, y] = heldBy(to, [room[0] - 2, room[1] - 2, room[2] + 2, room[3] + 2]);
      what.got = pull(what.tug, [x - what.hit.at[0], y - what.hit.at[1]]);
      what.art = null;
    }
  }
  /** 眼前这一屏在格子上占哪一块。 */
  function view(room: Room): Room {
    const here = draft.ground()!;
    const { clientWidth: w, clientHeight: h } = content;
    const ends = ([[-SPARE, -SPARE], [w + SPARE, -SPARE], [w + SPARE, h + SPARE], [-SPARE, h + SPARE]] as Point[]).map((at) => here.toCells(camera.fromScreen(at)));
    const [left, top, right, bottom] = [room[0] - 2, room[1] - 2, room[2] + 2, room[3] + 2];
    if (ends.some((one) => one === null)) return [left, top, right, bottom]; // 有个角在消失线那一头
    const [xs, ys] = [0, 1].map((i) => ends.map((one) => one![i]!));
    return [Math.max(left, Math.min(...xs!)), Math.max(top, Math.min(...ys!)), Math.min(right, Math.max(...xs!)), Math.min(bottom, Math.max(...ys!))];
  }
  function drawEdge(what: Extract<What, { do: 'edge' }>): void {
    if (what.art || !what.tug) return;
    const { mask } = draft.ring()!;
    const { tug, got } = what;
    const now = got ?? { patch: { at: [0, 0], w: 0, h: 0, data: new Uint8Array(0) }, x: Float64Array.of(tug.x[0]!), y: Float64Array.of(tug.y[0]!), a: 0, b: 0, tip: what.hit.at };
    what.art = { ...outline(tug, now), dark: shade(mask, got?.patch ?? null, view(draft.ground()!.room(mask)), what.z) };
  }

  function start(one: Press): void {
    one.moved = true;
    crept = 0;
    draft.forget();
    chrome.motion.grab(true);
    began();
    later(); // 一下就到了屏幕边上、手停死了：画面也得接着挪
  }
  /** 手上的这一下要不要动起来了，动了就跟上。 */
  function moving(one: Press): void {
    if (!one.what) return;
    if (!one.moved) {
      if (Math.hypot(one.now[0] - one.at[0], one.now[1] - one.at[1]) < REACH.slop) return;
      start(one);
    }
    follow(one);
  }
  /** 拖到屏幕边上，画面自己跟着挪，越靠边越快。按下时就在边上的，得再往边上走才算。 */
  function creep(one: Press, now: number): void {
    const past = crept ? Math.min(50, now - crept) : 0;
    crept = now;
    if (!camera.loose()) return;
    const { top, bottom } = chrome.layout.get().covered;
    const low = [0, top];
    const high = [content.clientWidth, content.clientHeight - Math.max(64, bottom)];
    const speed = [0, 1].map((i) => {
      const side = (here: number, began: number): number => {
        const reach = Math.max(CREEP.least, Math.min(CREEP.from, began - 8));
        return clamp((reach - here) / reach, 0, 1);
      };
      return side(one.now[i]! - low[i]!, one.at[i]! - low[i]!) - side(high[i]! - one.now[i]!, high[i]! - one.at[i]!);
    });
    const [dx, dy] = speed.map((v) => v * Math.sqrt(Math.abs(v)) * past * CREEP.speed) as Point;
    if (speed[0] !== 0 || speed[1] !== 0) later();
    if (dx === 0 && dy === 0) return;
    const was = camera.get();
    camera.pan(was, dx, dy);
    // 收进边界的时候可能一下收过头：那一头就不挪。
    const next = camera.get();
    const over = (to: number, from: number, by: number): number => ((to - from - by) * by > 1e-6 ? from - to : 0);
    const [bx, by] = [over(next.x, was.x, dx), over(next.y, was.y, dy)];
    if (bx || by) camera.shift(bx, by);
  }

  /** 松手：照手上的办。回答办没办完。 */
  function finish(one: Press): void | Promise<void> {
    const { what } = one;
    if (!what || !one.ended) return;
    if (!one.moved) return what.do === 'new' && !what.off ? draft.tap(one.from, one.mode) : undefined;
    if (what.do === 'edge') return what.got ? draft.pull(what.got.patch) : undefined;
    if (what.do === 'shift') return draft.shift(what.by);
    const { zoom } = camera.get();
    const [l, t, r, b] = what.box;
    if (what.do === 'new' && ((r - l) * zoom < LEAST || (b - t) * zoom < LEAST)) return void say('圈大一点');
    if (what.do === 'new' && one.mode !== null) return draft.took(what.box, one.mode);
    return draft.box(what.box, what.do !== 'new' && (draft.ring()?.invert ?? false));
  }
  function ended(one: Press): void | Promise<void> {
    if (press === one) press = null;
    if (one.ended && !one.dropped) moving(one); // 最后停在哪；一帧还没画就松了手的，也在这儿动起来
    if (one.moved) chrome.motion.grab(false);
    const { what } = one;
    if (what?.do === 'edge') stage.dataset.now = '';
    if (touch && one.ended && (one.moved || what?.do !== 'new')) setTimeout(() => chrome.motion.tapped(), 40);
    const going = one.dropped ? undefined : finish(one);
    if (touch && one.ended && !one.moved && what?.do === 'new') chrome.motion.tapped();
    later();
    if (!going) return;
    if (one.moved) settling = one;
    return going.finally(() => {
      if (settling === one) settling = null;
      looked = false;
      later();
    });
  }
  /** 轮到这一下了：前面的都算完了，看按在哪。已经松手的，连着办完。 */
  function open(one: Press): void | Promise<void> {
    if (one.dropped || !on() || !draft.ground()) return;
    one.what = whatAt(one.at, one.from, one.mode);
    close = null;
    if (one.what.do === 'edge') {
      if (one.ended === null) stage.dataset.now = 'pull';
      // 先备好：头一下移动就不用等。
      one.what.tug = begin(draft.ring()!.mask, one.what.hit, one.what.z, draft.ground()!.room(draft.ring()!.mask));
    }
    moving(one);
    later();
    if (one.ended !== null) return ended(one);
  }

  /** 鼠标停在边线上：会跟着走的那一段描粗；换指针。一帧只看一次。 */
  function look(): void {
    looked = true;
    let shape = '';
    let next: readonly Point[] | null = null;
    const now = draft.ring();
    if (hovered && now && !press && !settling && draft.mode() === null) {
      const what = whatAt(hovered, camera.fromScreen(hovered), null);
      if (what.do === 'pull') {
        const [across, down] = what.grip;
        shape = across && down ? (across === down ? 'nwse' : 'nesw') : across ? 'ew' : 'ns';
      } else if (what.do === 'edge') {
        shape = 'edge';
        next = near(begin(now.mask, what.hit, what.z, draft.ground()!.room(now.mask)));
      } else if (what.do !== 'new') shape = 'move';
    }
    can(shape);
    if (close || next) later();
    close = next;
  }

  const typing = (event: Event): boolean => Boolean((event.composedPath()[0] as Element | undefined)?.matches?.(FIELDS));
  /** 按着 ⇧ 是加、⌥ 是减，松开就灭。 */
  const pressing = (event: KeyboardEvent | FocusEvent): void => {
    if (touch || !on()) return;
    const key = 'altKey' in event && !typing(event) && !event.metaKey && !event.ctrlKey ? event : null;
    draft.press(key?.altKey ? 'sub' : key?.shiftKey ? 'add' : null);
  };
  const marked = (): void => {
    const now = on() ? draft.mode() ?? '' : '';
    if ((stage.dataset.fix ?? '') === now) return;
    if (now) stage.dataset.fix = now;
    else delete stage.dataset.fix;
    looked = false;
  };
  win.addEventListener('keydown', pressing);
  win.addEventListener('keyup', pressing);
  win.addEventListener('blur', pressing);

  const drop = (): boolean => {
    const one = press;
    if (!one) return false;
    one.dropped = true;
    ended(one);
    return true;
  };
  const off = hand.subscribe(({ tool }) => {
    looked = false;
    if (tool === 'area') return;
    drop();
    settling = null;
    close = null;
    hovered = null;
    looked = true;
    can('');
    delete stage.dataset.fix;
  });

  return {
    owns: (id) => press?.id === id,
    down(event, at) {
      const one: Press = { id: event.pointerId, at, now: at, from: camera.fromScreen(at), moved: false, ended: null, dropped: false, last: '', mode: modeOf(event), what: null };
      press = one;
      draft.turn(() => open(one));
    },
    move(event, at) {
      if (press?.id !== event.pointerId) return;
      press.now = at;
      later();
    },
    up(event, at, done) {
      const one = press;
      if (one?.id !== event.pointerId) return;
      if (done) one.now = at;
      one.ended = done;
      if (!done) one.dropped = true;
      press = null;
      if (one.what) draft.turn(() => ended(one)); // 没轮到的，轮到时连着办完
    },
    cancel: drop,
    hover(at) {
      hovered = at;
      looked = false;
      later();
    },
    key(event) {
      if (event.key !== 'Escape' || !on()) return false;
      if (drop()) return true;
      if (card()) return true;
      if (draft.dark()) return true;
      settling = null;
      if (escape()) return true;
      if (draft.ring() || draft.busy() || draft.asking()) draft.clear();
      else desk.hold({});
      return true;
    },
    tick(now) {
      marked();
      if (press) {
        if (press.moved && press.what) creep(press, now);
        moving(press);
      }
      const one = press ?? settling;
      if (one?.moved && one.what?.do === 'edge') drawEdge(one.what);
      if (!looked) look();
    },
    tugging() {
      const one = press?.moved ? press : settling;
      return one?.what && one.moved ? { what: one.what, mode: one.mode, now: one.now } : null;
    },
    close: () => close,
    stop() {
      off();
      win.removeEventListener('keydown', pressing);
      win.removeEventListener('keyup', pressing);
      win.removeEventListener('blur', pressing);
      chrome.motion.grab(false);
    },
  };
}
