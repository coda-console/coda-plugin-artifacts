// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 手上圈着的一块：现在是哪一圈、一步步怎么退、加减、大一圈小一圈、反过来。放下以前只在这一页里，不进文档。
 *
 * - 现在的那一圈在 `desk.hand` 的 `ring` 里，是不改的一份；这里另记着每一步怎么退回去，只记变过的那几格。放下、选别的、换了照片，`ring` 没了，这里跟着清空。
 * - 要算的都交给后台线程（area-back.ts）。算着的时候线照原样，后面来的按下、按钮、撤销排着队（{@link Draft.turn}），一件一件来。
 * - 也能把一层现成的圈拿到手上改（{@link Draft.open}）：格子照它原来的，跟着谁走也照旧；那期间账上做的事记个空位（{@link Draft.note}），退的时候照先后来。
 * - 点一下给出哪一圈由 `pick` 说（pick.ts）：可以等，等着的时候又点了、又动了别的，前一次的作废。
 */
import type { LayersCode, PictureCanvas, PictureRoom as Room } from '@openartifactsai/runtime';
import type { Backstage } from './area-back.ts';
import { boxOf, EMPTY, holds, trim, type Mask } from './area-mask.ts';
import { cornersOf, groundOf, type Ground } from './area-place.ts';
import { thinOf } from './area-touch.ts';
import { levelOf, type Back, type Done, type Drawn, type Job } from './area-work.ts';
import type { Desk } from './desk.ts';
import { LOST } from './pick-ask.ts';
import { boundsOf, type Bounds, type Point } from './sight.ts';

/** 一步的事实，不带那张蒙版。 */
interface Facts {
  size: number;
  /** 反着：选中的是它外面。 */
  invert: boolean;
  /** 还是一个框：平面上的，拖它的四边四角。`on` 是哪一张平面，换了裁法就不算了。 */
  live: { box: Bounds; on: string } | null;
  /** 没改过形状的框和圆：原图上的一圈，照旧存多边形，反没反不管。改过的是 `null`。 */
  area: Point[] | null;
  /** 大了几圈（负的是小），和从哪一步的那一张起；`solid` 是那一张先反成实在的。 */
  off: number;
  base: { at: number; solid: boolean };
}
/** 手上的一圈，不改的。 */
export interface Ring extends Facts {
  mask: Mask;
  cell: number;
  /** 存的时候的框，格子上的：四边留两格空，贴着能圈到的头的不留。 */
  box: Room;
  drawn: Drawn;
}

/** 加进来、减出去；`null` 是换成新的。 */
export type Mode = 'add' | 'sub' | null;
/** 认出来的一张：没裁的原图上哪一块（`[x, y, 宽, 高]`）、几格，和用得着才取的那张灰度 PNG。 */
export interface Found { box: readonly [number, number, number, number]; of: readonly [number, number]; png(): Promise<Uint8Array> }
/**
 * 点一下问到的：平面上凸的一圈；或者认出来的几张，照先后一张张试，头一张合得上的算。没认出来是 `null`；没做成的带着怎么说；
 * `left` 是不问了，什么都不动、什么都不说。
 */
export type Picked = { points: Point[] } | { sheets: Found[] } | { why: string } | 'left' | null;
export interface Asked {
  /** 平面上的那一点；在没裁的原图上是哪一处，那儿没有露着的照片是 `null`。 */
  p: Point;
  photo: Point | null;
  mode: Mode;
  /** 已经在手上这一圈里。 */
  within: boolean;
  ground: Ground;
  signal: AbortSignal;
}
/** 当场就有的只有一圈点；要等的都回 Promise。 */
export type Picker = (asked: Asked) => { points: Point[] } | Promise<Picked>;

interface Step {
  /** 退回去、或者重做要的；没动蒙版（反过来）的没有。 */
  back: Back | null;
  before: Facts | null;
  after: Facts | null;
  /** 不是圈的一步，是账上的（见 {@link Draft.note}）。`void`：没做成，当没有。 */
  outer?: { void: boolean };
}
/** 改着的是哪一层的圈：格子和它圈到的那一块。 */
interface Target { layer: string; cell: number; box: Room }
/** 手上的一圈连它的每一步：放下以后还能原样放回来。改着一层的圈时带着是哪一层。 */
export interface Snap { ring: Ring; steps: readonly Step[]; target: Target | null }
/** 拿到手上改的一层的圈。 */
export interface Opened {
  layer: string;
  /** 一格几个原图点，照它原来的。 */
  cell: number;
  invert: boolean;
  /** 格子上的；还是一圈点的，涂好以后才是。 */
  shape: Mask | readonly Point[];
}

export interface DraftHost {
  desk: Desk;
  backstage: Backstage;
  pick: Picker;
  /** 圈好就该接着往下走（从「请助手做」来圈的）：手上换成圈好的那一块。回答 `true` 是接走了；要先交上去的，交好了自己接。 */
  passed(ring: Ring): boolean;
  /** 退、重做账上的那一步（{@link Draft.note} 记下的）。没交成是 `false`。 */
  outer(way: 'undo' | 'redo'): Promise<boolean>;
  /** 线、按钮要跟着重画。 */
  changed(): void;
}

export interface Draft {
  ring(): Ring | null;
  ground(): Ground | null;
  /** 正等着点的那一处认出来。 */
  asking(): { p: Point; mode: Mode } | null;
  /** 排队办一件；手上正算着就等它算完。放下了的、排着没轮到的都不办。 */
  turn(job: () => void | Promise<void>): void;
  /** 正算着，或还有排着的。 */
  busy(): boolean;
  /** 要是还认得出是一个框：平面上的。 */
  live(): Bounds | null;
  /** 眼前这个倍数该照哪一档画。 */
  drawn(ring: Ring): Drawn;
  /** 点一下。 */
  tap(p: Point, mode: Mode): Promise<void>;
  /** 不等点的那一处了。 */
  forget(): void;
  /** 换成这个框（平面上的）；`invert` 接着反着。 */
  box(box: Bounds, invert: boolean): Promise<void>;
  /** 把一个框加进来、减出去。 */
  took(box: Bounds, mode: Exclude<Mode, null>): Promise<void>;
  /** 拖好的那一片换进去。 */
  pull(patch: Mask): Promise<void>;
  shift(by: Point): Promise<void>;
  resize(way: 1 | -1): Promise<void>;
  invert(): void;
  /** 退一步、重做一步。手上没有可退的是 `false`。 */
  back(way: 'undo' | 'redo'): boolean;
  steps(): { undo: boolean; redo: boolean };
  /** 不要这一圈了，还拿着「圈一块」。 */
  clear(): void;
  /** 一层现成的圈拿到手上，从零步起；先拿着「圈一块」。 */
  open(what: Opened): void;
  /** 正改着哪一层的圈。 */
  opened(): string | null;
  /** 手上的一圈连它的每一步；没有是 `null`。 */
  snap(): Snap | null;
  /** 原样放回手上；先拿着「圈一块」。 */
  put(snap: Snap): void;
  /** 放回来以后还没动过。 */
  untouched(): boolean;
  /** 账上刚做了一步，在这里占个位。回答的函数：没做成，位子不算了。 */
  note(): () => void;
  /** 点下去、拖出来的框算加还是减：按钮点亮的，⇧、⌥ 按着的先算。手上没圈时是 `null`。 */
  mode(): Mode;
  /** 点一下「加一块」「减一块」：亮着的再点是灭。 */
  light(mode: Exclude<Mode, null>): void;
  /** ⇧、⌥ 按着没有。 */
  press(mode: Mode): void;
  /** 灯亮着没有；灭掉回答 `true`。 */
  dark(): boolean;
  stop(): void;
}

/** 点中的圆多大：短边的几成；几个点画出来。 */
const DISC = { part: 0.4, points: 120 };
/** 剩不到这么多格就不再小了。 */
const LEAST = 30;
/** 加减以后差不到这么多格，算没变。 */
const SAME = 4;
/** 框最小，屏幕上的点。 */
export const SMALLEST = 32;

const clamp = (v: number, low: number, high: number): number => Math.max(low, Math.min(high, v));
/** 整个挪，大小不变，不出去。 */
export function slid(box: Bounds, [dx, dy]: Point, [l, t, r, b]: Bounds): Bounds {
  const x = clamp(dx, l - box[0], r - box[2]);
  const y = clamp(dy, t - box[1], b - box[3]);
  return [box[0] + x, box[1] + y, box[2] + x, box[3] + y];
}
/** 认不出来的时候：就地放一个圆，直径是短边的四成。 */
export function discAt([x, y]: Point, bounds: Bounds): Point[] {
  const side = Math.min(bounds[2] - bounds[0], bounds[3] - bounds[1]) * DISC.part;
  const [left, top] = slid([x - side / 2, y - side / 2, x + side / 2, y + side / 2], [0, 0], bounds);
  const r = side / 2;
  return Array.from({ length: DISC.points }, (_, i): Point => {
    const turn = (i / (DISC.points / 2)) * Math.PI;
    return [left + r + Math.cos(turn) * r, top + r + Math.sin(turn) * r];
  });
}
/** 点选没下、先不下的时候：当场给一个圆。 */
export const disc: Picker = ({ p, ground }) => ({ points: discAt(p, ground.bounds) });

export function createDraft({ desk, backstage, pick, passed, outer, changed }: DraftHost): Draft {
  const { camera, sight, hand, say } = desk;
  const code = desk.layers.code as Pick<LayersCode, 'frame' | 'core' | 'area'>;
  let steps: Step[] = [];
  /** 前几步是做过的，后面的是退掉、还能重做的。 */
  let at = 0;
  /** 换一次就是另一回：算着的、等着的、排着的都不要了。 */
  let round = 0;
  /** 点到第几次。 */
  let count = 0;
  let asking: { p: Point; mode: Mode; stop: AbortController; still(): boolean } | null = null;
  const line: (() => void | Promise<void>)[] = [];
  let working = false;
  let pumping = false;
  /** 「大一圈」从它起的那一张，留着省得每次一步步退回去。 */
  let kept: { at: number; mask: Mask } | null = null;
  let mine = false;
  let on: { canvas: object; plane: object; cell: number; by: string; ground: Ground } | null = null;
  let target: Target | null = null;
  /** 放回来的那一圈停在第几步。 */
  let returned: number | null = null;
  let told = false;
  let near: { ring: Ring; drawn: Drawn; want: number } | null = null;
  let lit: Mode = null;
  let pressed: Mode = null;

  const ring = (): Ring | null => hand.get().ring;
  /** 改着的圈跟着别的走的，圈的那一刻 → 平面；圈着照片的没有，换不过去是 `null`。 */
  function follows(id: string): readonly number[] | null | undefined {
    const layer = desk.layer(id);
    if (!layer?.area || layer.kind === 'photo') return undefined;
    const found = sight.spread(desk.docs(), layer);
    if (!found) return null;
    const { map } = desk.plane()!;
    return found.rider === null && found.map.every((v, i) => v === map[i]) ? undefined : found.map;
  }
  function ground(): Ground | null {
    const [canvas, plane] = [desk.paper() as PictureCanvas | null, desk.plane()];
    if (!canvas || !plane) return null;
    const cell = target?.cell ?? ring()?.cell;
    const map = target ? follows(target.layer) : undefined;
    if (map === null) return null;
    const by = target ? [map, target.box].join() : '';
    if (on?.canvas === canvas && on.plane === plane && on.by === by && (cell === undefined || on.cell === cell)) return on.ground;
    const made = groundOf(code, canvas, plane, cell, target && { map, box: target.box });
    on = { canvas, plane, cell: made.cell, by, ground: made };
    return made;
  }
  const keyOf = ({ plane: { w, h }, map }: Ground): string => [w, h, ...map].join();
  function live(): Bounds | null {
    const [now, here] = [ring()?.live ?? null, ground()];
    return now && here && now.on === keyOf(here) ? now.box : null;
  }
  /** 这一圈在屏幕上一格几点：照它的正中算。 */
  function zoomOf({ at: [x, y], w, h }: Omit<Mask, 'data'>, here: Ground): number {
    return here.scale([x + w / 2, y + h / 2]) * camera.get().zoom;
  }

  /* ---- 排队 ---- */

  function pump(): void {
    if (pumping) return;
    pumping = true;
    try {
      while (!working && line.length > 0) {
        const began = round;
        const going = line.shift()!();
        if (!going || began !== round) continue;
        working = true;
        const over = (): void => {
          if (began !== round) return; // 那一回已经不要了，排着的是新的一回
          working = false;
          pump();
          changed();
        };
        going.then(over, (error) => {
          over();
          throw error;
        });
      }
    } finally {
      pumping = false;
    }
  }
  function forget(): void {
    count += 1;
    if (!asking) return;
    asking.stop.abort();
    asking = null;
    changed();
  }
  function reset(): void {
    round += 1;
    working = false;
    line.length = 0;
    steps = [];
    at = 0;
    kept = near = null;
    lit = pressed = null;
    target = returned = null;
    forget();
  }
  /** 等着点的那一处时别的变了：圈、照片、裁法，不是点的那一刻了。 */
  const quiet = desk.onChange(() => {
    if (asking && !asking.still()) forget();
  });
  const off = hand.subscribe(({ tool, ring: now }) => {
    if (mine) return;
    // 别处收掉的：选了别的、放下、换了照片。只是跟着别的变化重摆一次的，手上还是同一圈。
    if (tool !== 'area' || (now === null && steps.length > 0)) reset();
  });

  /** 手上换成这一圈。 */
  function show(next: Ring | null): boolean {
    mine = true;
    try {
      return desk.ringed(next);
    } finally {
      mine = false;
    }
  }
  /** 算一件。回来的时候手上还是这一回才有回答。 */
  async function ask(job: Omit<Job, 'now' | 'level' | 'room'>, here: Ground): Promise<Done | null> {
    const began = round;
    const now = ring()?.mask ?? EMPTY;
    const about = job.what.do === 'set' ? job.what.with : now;
    const done = await backstage.run({ ...job, now, room: here.room(now), level: levelOf(zoomOf(about, here)) });
    return began === round ? done : null;
  }
  /** 记成一步。 */
  function commit(done: Done, here: Ground, facts: Partial<Omit<Facts, 'size'>> = {}, from: typeof kept = null): void {
    const was = ring();
    const position = at + 1;
    const after: Facts = { size: done.size, invert: false, live: null, area: null, off: 0, base: { at: position, solid: false }, ...facts };
    steps = [...steps.slice(0, at), { back: done.back, before: was && factsOf(was), after }];
    at = position;
    kept = from;
    returned = null;
    const next = made(after, done, here);
    show(next);
    if (passed(next)) return;
    changed();
  }
  const made = (facts: Facts, { mask, drawn }: Pick<Done, 'mask' | 'drawn'>, here: Ground): Ring => ({ ...facts, mask, cell: here.cell, box: code.area.boxIn(here.room(mask), boxOf(mask)), drawn });
  const factsOf = ({ size, invert, live, area, off, base }: Ring): Facts => ({ size, invert, live, area, off, base });
  /** 框、圆照旧存成多边形的那一圈；跟着字、小图走的一律存蒙版。 */
  const polygonOf = (points: readonly Point[], here: Ground): Point[] | null => (here.map === here.plane.map ? sight.loopOnPaper(desk.docs(), points) : null);
  /** 退、重做该轮到第几步；没做成的跳过。 */
  function next(way: 'undo' | 'redo'): number {
    let i = way === 'undo' ? at - 1 : at;
    while (steps[i]?.outer?.void) i += way === 'undo' ? -1 : 1;
    return i;
  }

  /** 一圈点涂成格子，它可以是凹的。 */
  function painted(points: readonly Point[], [left, top, right, bottom]: Room): Mask {
    const { at: [x, y], w, h, px } = code.core.polygon(points.map(([u, v]) => [u - left, v - top]), 0, right - left, bottom - top);
    return trim({ at: [x + left, y + top], w, h, data: px });
  }
  async function put(mask: Mask, mode: Mode, here: Ground, facts: Partial<Facts>): Promise<void> {
    const now = ring();
    if (mode === null || !now) {
      if (!mask.w) return say('圈大一点'); // 拖在照片外面的空角上
      const done = await ask({ what: { do: 'set', with: mask } }, here);
      if (done?.size) commit(done, here, facts);
      return;
    }
    const done = await ask({ solid: now.invert, what: { do: mode === 'add' ? 'join' : 'minus', with: mask } }, here);
    if (!done) return;
    if (Math.abs(done.size - done.before) < SAME) return say(mode === 'add' ? '这儿已经在里面了' : '这儿本来就不在里面');
    if (!done.mask.w) return say('这样就一点不剩了');
    say('');
    lit = null;
    commit(done, here);
  }
  /** 认出来的几张照先后试，头一张合得上的算；都合不上、不用算了是 `null`。 */
  async function tried(sheets: readonly Found[], how: Mode, here: Ground, at: Point, still: () => boolean): Promise<Done | null> {
    const { w, h } = desk.paper()!;
    const [now, solid] = [ring()?.mask ?? EMPTY, ring()?.invert];
    for (const one of sheets) {
      const sheet = { ...here.sheet(one.box, one.of), png: await one.png() };
      if (!still()) return null;
      const [l, t, r, b] = sheet.box;
      const done = await backstage.tap({
        now, solid: how !== null && solid === true, room: here.room(now), level: levelOf(zoomOf({ at: [l, t], w: r - l, h: b - t }, here)),
        sheet, do: how === null ? 'set' : how === 'add' ? 'join' : 'minus', at, thin: thinOf(Math.max(w, h) / here.cell),
      });
      if (!still()) return null;
      if (done !== 'none' && done.size > 0 && (how === null || Math.abs(done.size - done.before) >= SAME)) return done;
    }
    return null;
  }
  /** 认出来的合好了，换上。 */
  function added(done: Done, how: Mode, here: Ground): void {
    say('');
    if (how !== null) lit = null;
    commit(done, here);
    tell();
  }
  /** 点的那一下问回来的不是一张张蒙版：放圆、没认出来、没做成。灯都不灭，手上的都不动。 */
  async function landed(picked: Exclude<Picked, { sheets: Found[] }>, { p, mode, ground: here }: Pick<Asked, 'p' | 'mode' | 'ground'>): Promise<void> {
    if (picked === 'left') return;
    if (picked && 'why' in picked) return say(picked.why);
    if (!picked && ring()) return say(mode === 'add' ? '没认出来，拖个框加进来' : mode === 'sub' ? '这儿分不出来，拖个框减掉' : '没认出来，还是原来这一块');
    const { points } = picked ?? { points: discAt(p, here.bounds) };
    await put(here.mask(points, false), mode, here, { area: polygonOf(points, here) });
    if (picked) return tell();
    if (!ring()) return;
    told = true;
    say('没认出来，先放个圆，拖边改');
  }
  function tell(): void {
    if (told || !ring() || live()) return;
    told = true;
    say('按住边线拖，能往外拉、往里推');
  }

  const draft: Draft = {
    ring, ground, live, forget,
    asking: () => asking && { p: asking.p, mode: asking.mode },
    turn(job) {
      line.push(job);
      pump();
    },
    busy: () => working || line.length > 0,
    drawn(now) {
      const here = ground();
      if (!here) return now.drawn;
      const want = levelOf(zoomOf(now.mask, here));
      if (now.drawn.level === want) return now.drawn;
      if (near?.ring === now && near.want === want) return near.drawn;
      // 换了一档：先照手边有的画，新的一档算好再换上。
      const began = near = { ring: now, want, drawn: near?.ring === now ? near.drawn : now.drawn };
      void backstage.run({ now: now.mask, room: here.room(now.mask), level: want, what: { do: 'set', with: now.mask } }).then((done) => {
        if (near !== began) return;
        near = { ...began, drawn: done.drawn };
        changed();
      });
      return began.drawn;
    },
    async tap(p, mode) {
      const here = ground();
      const spot = here?.toCells(p);
      if (!here || !spot || !here.on(p)) return;
      forget();
      const was = ring();
      const how: Mode = was ? mode : null;
      const n = count;
      const stop = new AbortController();
      const { src } = desk.paper()!;
      /** 还是点的那一刻的样子：没再点、没动过圈，照片、裁法都没换。 */
      const still = (): boolean => {
        const now = ground();
        return n === count && ring() === was && now !== null && desk.paper()!.src === src && keyOf(now) === keyOf(here);
      };
      const asked: Asked = { p, photo: here.photo(p), mode: how, within: was !== null && holds(was.mask, spot) !== was.invert, ground: here, signal: stop.signal };
      const found = pick(asked);
      if (!(found instanceof Promise)) return landed(found, asked);
      // 等着的时候不占着队：人还能拖、能按别的，一动这一次就作废。
      asking = { p, mode: how, stop, still };
      changed();
      const over = (then: () => void | Promise<void>): void => {
        if (n !== count) return;
        asking = null;
        draft.turn(() => (still() ? then() : undefined));
        changed();
      };
      void found.then(async (picked) => {
        if (!picked || picked === 'left' || !('sheets' in picked)) return over(() => landed(picked, asked));
        const done = await tried(picked.sheets, how, here, spot, still);
        over(() => (done ? added(done, how, here) : landed(null, asked)));
      }).catch(() => over(() => landed({ why: LOST }, asked)));
    },
    async box(box, invert) {
      const here = ground();
      if (!here) return;
      forget();
      const points = cornersOf(box);
      await put(here.mask(points, true), null, here, { live: { box, on: keyOf(here) }, invert, area: polygonOf(points, here) });
    },
    async took(box, mode) {
      const here = ground();
      if (!here) return;
      await put(here.mask(cornersOf(box), true), mode, here, {});
      tell();
    },
    async pull(patch) {
      const [now, here] = [ring(), ground()];
      if (!now || !here) return;
      const done = await ask({ what: { do: 'bake', patch } }, here);
      if (!done) return;
      const k = zoomOf(now.mask, here) ** 2;
      if (!done.mask.w || done.size * k < Math.min(150, now.size * k * 0.15)) return say('推没了，还是原来那样');
      commit(done, here, { invert: now.invert });
    },
    async shift([dx, dy]) {
      const [now, here] = [ring(), ground()];
      if (!now || !here || (dx === 0 && dy === 0)) return;
      const moved: Mask = { ...now.mask, at: [now.mask.at[0] + dx, now.mask.at[1] + dy] };
      const done = await ask({ what: { do: 'set', with: moved } }, here);
      if (done) commit(done, here, { invert: now.invert });
    },
    async resize(way) {
      const [now, here] = [ring(), ground()];
      if (!now || !here) return;
      forget();
      const { w, h } = desk.paper()!;
      const by = Math.max(4, Math.round((Math.max(w, h) / here.cell) * 0.008));
      const frame = now.invert ? null : live();
      if (frame) {
        const out = way * by * here.cell;
        const { bounds: [l, t, r, b] } = here;
        const next: Bounds = [Math.max(l, frame[0] - out), Math.max(t, frame[1] - out), Math.min(r, frame[2] + out), Math.min(b, frame[3] + out)];
        const least = SMALLEST / camera.get().zoom;
        if (next[2] - next[0] < least || next[3] - next[1] < least) return say('不能再小了');
        if (next.every((v, i) => v === frame[i])) return say('已经是整张了');
        return draft.box(next, false);
      }
      const from = now.invert ? { at, solid: true } : now.base;
      const off = now.invert ? way : now.off + way;
      if (from.at === at) kept = { at, mask: now.mask };
      const start: Job['from'] = from.at === at ? now.mask : kept?.at === from.at ? kept.mask : steps.slice(from.at, at).reverse().flatMap(({ back }) => back ?? []);
      const done = await ask({ from: start, solid: from.solid, what: { do: 'grow', by: off * by } }, here);
      if (!done) return;
      if (!done.mask.w || done.size < LEAST) return say('不能再小了');
      if (way > 0 && done.size - (now.invert ? done.before : now.size) < 1) return say('已经是整张了');
      commit(done, here, { off, base: from }, kept);
    },
    invert() {
      const now = ring();
      if (!now) return;
      const { mask, cell, box, drawn } = now;
      const after: Facts = { ...factsOf(now), invert: !now.invert };
      steps = [...steps.slice(0, at), { back: null, before: factsOf(now), after }];
      at += 1;
      returned = null;
      show({ ...after, mask, cell, box, drawn });
      changed();
    },
    back(way) {
      if (hand.get().tool !== 'area') return false;
      if (!steps[next(way)] && !working && line.length === 0) {
        if (target && way === 'undo') say('已经是改之前的样子了');
        return target !== null || (way === 'redo' && ring() !== null && !draft.untouched());
      }
      draft.turn(async () => {
        const here = ground();
        const i = next(way);
        const step = steps[i];
        if (!here || !step) return;
        const to = way === 'undo' ? i : i + 1;
        forget();
        lit = null;
        if (step.outer) {
          const began = round;
          if (await outer(way) && began === round) at = to;
          return;
        }
        const now = ring();
        const facts = way === 'undo' ? step.before : step.after;
        if (step.back === null) {
          at = to;
          show({ ...now!, ...facts! });
          return;
        }
        const done = await ask({ what: { do: 'back', steps: [step.back] } }, here);
        if (!done) return;
        step.back = done.back;
        at = to;
        if (kept && kept.at > at) kept = null;
        show(facts && made(facts, done, here));
      });
      return true;
    },
    steps: () => ({ undo: steps[next('undo')] !== undefined, redo: steps[next('redo')] !== undefined }),
    clear() {
      reset();
      show(null);
      changed();
    },
    open({ layer, cell, invert, shape }) {
      reset();
      const mask = 'data' in shape ? trim(shape) : null;
      const [l, t, r, b] = mask ? boxOf(mask) : boundsOf(shape as readonly Point[]);
      target = { layer, cell, box: [Math.floor(l), Math.floor(t), Math.ceil(r), Math.ceil(b)] };
      draft.turn(async () => {
        const here = ground();
        if (!here) return;
        const done = await ask({ what: { do: 'set', with: mask ?? painted(shape as readonly Point[], here.room()) } }, here);
        if (!done) return;
        show(made({ size: done.size, invert, live: null, area: null, off: 0, base: { at: 0, solid: false } }, done, here));
        tell();
      });
    },
    opened: () => target?.layer ?? null,
    snap() {
      const now = ring();
      return now && { ring: now, steps: steps.slice(0, at).map((step) => ({ ...step })), target };
    },
    put(snap) {
      reset();
      target = snap.target;
      steps = snap.steps.map((step) => ({ ...step }));
      returned = at = steps.length;
      show(snap.ring);
      changed();
    },
    untouched: () => returned !== null && returned === at && at === steps.length,
    note() {
      const outer = { void: false };
      steps = [...steps.slice(0, at), { back: null, before: null, after: null, outer }];
      at += 1;
      changed();
      return () => {
        outer.void = true;
        changed();
      };
    },
    mode: () => (ring() ? pressed ?? lit : null),
    light(mode) {
      if (!ring()) return;
      forget();
      lit = lit === mode ? null : mode;
      say(lit === 'add' ? '点一样东西，或拖个框，加进来' : lit === 'sub' ? '点不要的那块，或拖个框，减掉' : '');
      changed();
    },
    press(mode) {
      if (pressed === mode) return;
      pressed = mode;
      changed();
    },
    dark() {
      if (lit === null) return false;
      lit = null;
      say('');
      changed();
      return true;
    },
    stop() {
      off();
      quiet();
      reset();
    },
  };
  return draft;
}
