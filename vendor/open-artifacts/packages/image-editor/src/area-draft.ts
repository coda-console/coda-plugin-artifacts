// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 手上圈着的一块：现在是哪一圈、一步步怎么退、加减、大一圈小一圈、反过来。放下以前只在这一页里，不进文档。
 *
 * - 现在的那一圈在 `desk.hand` 的 `ring` 里，是不改的一份；这里另记着每一步怎么退回去，只记变过的那几格。放下、选别的、换了照片，`ring` 没了，这里跟着清空。
 * - 要算的都交给后台线程（area-back.ts）。算着的时候线照原样，后面来的按下、按钮、撤销排着队（{@link Draft.turn}），一件一件来。
 * - 点一下给出哪一圈由 `pick` 说（现在当场给一个圆）：可以等，等着的时候又点了、又动了别的，前一次的作废。
 */
import type { LayersCode, PictureCanvas } from '@openartifactsai/runtime';
import type { Backstage } from './area-back.ts';
import { EMPTY, type Mask } from './area-mask.ts';
import { cornersOf, groundOf, type Ground } from './area-place.ts';
import { levelOf, type Back, type Done, type Drawn, type Job } from './area-work.ts';
import type { Desk } from './desk.ts';
import type { Bounds, Point } from './sight.ts';

/** 一步的事实，不带那张蒙版。 */
interface Facts {
  size: number;
  /** 反着：选中的是它外面。 */
  invert: boolean;
  /** 还是一个框：平面上的，拖它的四边四角。`on` 是哪一张平面，换了裁法就不算了。 */
  live: { box: Bounds; on: string } | null;
  /** 没改过形状的框和圆：原图上的一圈，照旧存多边形。改过、反着的是 `null`。 */
  area: Point[] | null;
  /** 大了几圈（负的是小），和从哪一步的那一张起；`solid` 是那一张先反成实在的。 */
  off: number;
  base: { at: number; solid: boolean };
}
/** 手上的一圈，不改的。 */
export interface Ring extends Facts {
  mask: Mask;
  cell: number;
  drawn: Drawn;
}

/** 加进来、减出去；`null` 是换成新的。 */
export type Mode = 'add' | 'sub' | null;
/** 点一下问到的：平面上凸的一圈，或者现成的一张（格子上的；刚给出来，碎点在这时候清）。没认出来是 `null`。 */
export type Picked = { points: Point[] } | { mask: Mask } | null;
export interface Asked { /** 平面上、格子上的那一点。 */ p: Point; at: Point; mode: Mode; ground: Ground; signal: AbortSignal }
export type Picker = (asked: Asked) => Picked | Promise<Picked>;

interface Step { /** 退回去、或者重做要的；没动蒙版（反过来）的没有。 */ back: Back | null; before: Facts | null; after: Facts }

export interface DraftHost {
  desk: Desk;
  backstage: Backstage;
  pick: Picker;
  /** 圈好就该接着往下走（从「请助手做」来圈的）：手上换成圈好的那一块。回答 `true` 是接走了。 */
  passed(area: Point[]): boolean;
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
/** 现在的 `pick`：当场给一个圆。 */
export const disc: Picker = ({ p, ground }) => ({ points: discAt(p, ground.bounds) });

export function createDraft({ desk, backstage, pick, passed, changed }: DraftHost): Draft {
  const { camera, sight, hand, say } = desk;
  const code = desk.layers.code as Pick<LayersCode, 'frame' | 'core' | 'area'>;
  let steps: Step[] = [];
  /** 前几步是做过的，后面的是退掉、还能重做的。 */
  let at = 0;
  /** 换一次就是另一回：算着的、等着的、排着的都不要了。 */
  let round = 0;
  /** 点到第几次。 */
  let count = 0;
  let asking: { p: Point; mode: Mode; stop: AbortController } | null = null;
  const line: (() => void | Promise<void>)[] = [];
  let working = false;
  let pumping = false;
  /** 「大一圈」从它起的那一张，留着省得每次一步步退回去。 */
  let kept: { at: number; mask: Mask } | null = null;
  let mine = false;
  let on: { canvas: object; plane: object; cell: number; ground: Ground } | null = null;
  let told = false;
  let near: { ring: Ring; drawn: Drawn; want: number } | null = null;
  let lit: Mode = null;
  let pressed: Mode = null;

  const ring = (): Ring | null => hand.get().ring;
  function ground(): Ground | null {
    const [canvas, plane] = [desk.paper() as PictureCanvas | null, desk.plane()];
    if (!canvas || !plane) return null;
    const cell = ring()?.cell;
    if (on?.canvas === canvas && on.plane === plane && (cell === undefined || on.cell === cell)) return on.ground;
    const made = groundOf(code, canvas, plane, cell);
    on = { canvas, plane, cell: made.cell, ground: made };
    return made;
  }
  const keyOf = ({ plane: { w, h, map } }: Ground): string => [w, h, ...map].join();
  function live(): Bounds | null {
    const [now, here] = [ring()?.live ?? null, ground()];
    return now && here && now.on === keyOf(here) ? now.box : null;
  }
  /** 这一圈在屏幕上一格几点：照它的正中算。 */
  function zoomOf({ at: [x, y], w, h }: Mask, here: Ground): number {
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
    forget();
  }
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
    show({ ...after, mask: done.mask, cell: here.cell, drawn: done.drawn });
    if (after.area && passed(after.area)) return;
    changed();
  }
  const factsOf = ({ size, invert, live, area, off, base }: Ring): Facts => ({ size, invert, live, area, off, base });
  /** 框、圆照旧存成多边形的那一圈。 */
  const polygonOf = (points: readonly Point[]): Point[] | null => sight.loopOnPaper(desk.docs(), points);

  async function put(mask: Mask, mode: Mode, here: Ground, facts: Partial<Facts>, clean = false): Promise<void> {
    const now = ring();
    if (mode === null || !now) {
      if (!mask.w) return say('圈大一点'); // 拖在照片外面的空角上
      const done = await ask({ clean, what: { do: 'set', with: mask } }, here);
      if (done?.size) commit(done, here, facts);
      return;
    }
    const done = await ask({ clean, solid: now.invert, what: { do: mode === 'add' ? 'join' : 'minus', with: mask } }, here);
    if (!done) return;
    if (Math.abs(done.size - done.before) < SAME) return say(mode === 'add' ? '这儿已经在里面了' : '这儿本来就不在里面');
    if (!done.mask.w) return say('这样就一点不剩了');
    say('');
    lit = null;
    commit(done, here);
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
      const how: Mode = ring() ? mode : null;
      const n = count;
      const stop = new AbortController();
      const settle = async (picked: Picked): Promise<void> => {
        if (n !== count) return; // 排着队的时候又点了别处、又动了
        if (!picked) return say(ring() ? '没认出来，还是原来这一块' : '没认出来，拖个框圈上');
        const ready = 'mask' in picked;
        await put(ready ? picked.mask : here.mask(picked.points, false), how, here, ready ? {} : { area: polygonOf(picked.points) }, ready);
        tell();
      };
      const found = pick({ p, at: spot, mode: how, ground: here, signal: stop.signal });
      if (!(found instanceof Promise)) return settle(found);
      // 等着的时候不占着队：人还能拖、能按别的，一动这一次就作废。
      asking = { p, mode: how, stop };
      changed();
      void found.catch(() => null).then((picked) => {
        if (n !== count) return;
        asking = null;
        draft.turn(() => settle(picked));
        changed();
      });
    },
    async box(box, invert) {
      const here = ground();
      if (!here) return;
      forget();
      const points = cornersOf(box);
      await put(here.mask(points, true), null, here, { live: { box, on: keyOf(here) }, invert, area: invert ? null : polygonOf(points) });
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
      const { mask, cell, drawn, ...was } = now;
      const invert = !was.invert;
      // 按两次原样回来：没改过形状的框还存得成多边形。
      const before = steps[at - 1];
      const area = invert ? null : before?.back === null && before.before && !before.before.invert ? before.before.area : null;
      const after: Facts = { ...was, invert, area };
      steps = [...steps.slice(0, at), { back: null, before: factsOf(now), after }];
      at += 1;
      show({ ...after, mask, cell, drawn });
      changed();
    },
    back(way) {
      if (hand.get().tool !== 'area') return false;
      const can = way === 'undo' ? at > 0 : at < steps.length;
      if (!can && !working && line.length === 0) return false;
      draft.turn(async () => {
        const here = ground();
        const step = way === 'undo' ? steps[at - 1] : steps[at];
        if (!here || !step) return;
        forget();
        lit = null;
        const now = ring();
        const facts = way === 'undo' ? step.before : step.after;
        if (step.back === null) {
          at += way === 'undo' ? -1 : 1;
          show({ ...facts!, mask: now!.mask, cell: now!.cell, drawn: now!.drawn });
          return;
        }
        const done = await ask({ what: { do: 'back', steps: [step.back] } }, here);
        if (!done) return;
        step.back = done.back;
        at += way === 'undo' ? -1 : 1;
        if (kept && kept.at > at) kept = null;
        show(facts && { ...facts, mask: done.mask, cell: here.cell, drawn: done.drawn });
      });
      return true;
    },
    steps: () => ({ undo: at > 0, redo: at < steps.length }),
    clear() {
      reset();
      show(null);
      changed();
    },
    mode: () => (ring() ? pressed ?? lit : null),
    light(mode) {
      if (!ring()) return;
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
      reset();
    },
  };
  return draft;
}
