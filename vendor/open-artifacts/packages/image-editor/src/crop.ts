// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 裁剪那一屏：现在在做什么（锁着什么比例、拿着哪样工具），和每一颗按下去文档变成什么样。不碰页面，画在 crop-frame.ts，手在 crop-hands.ts。
 *
 * - 松一次手就是一步，「完成」只管离开。每一步只写动到的那几项，走 `desk.attempt(FRAME, …)`：先画出来，松手、停半秒才算。
 * - 眼前是「台面」（crop-math.ts）：照现在的角度、朝向摆着整张照片，只画照片和层；框、变暗、垫底、圆角画在它上面。拉四个角时是没拉正的那张。
 * - 换比例、拨尺子都从「人想要的那个框」算，不从上一次收过的接着收：来回拨不会越收越小，拨回 0 度还是原来那么大。
 *   人自己又拖过、撤过、别人改过，就换成新的。
 * - 镜头：换了台面，框的正中在屏幕上不动，再平滑地摆好；人自己放大、挪开过的不动它。
 */
import type { PictureCanvas, PictureFrame, PictureLevel, PicturePlane } from '@openartifactsai/runtime';
import type { Desk } from './desk.ts';
import { same } from './desk.ts';
import type { Take } from './drag.ts';
import type { Pieces } from './pieces.ts';
import { FRAME, type Bounds, type Point } from './sight.ts';
import type { Stage } from './stage.ts';
import { watched, type Watched } from './watch.ts';
import * as at from './crop-math.ts';
import type { Box, Sides, Table } from './crop-math.ts';

export const RATIOS: readonly (readonly [id: string, ratio: number])[] = [['1:1', 1], ['5:4', 5 / 4], ['4:3', 4 / 3], ['3:2', 3 / 2], ['16:9', 16 / 9]];
/** 用在哪儿。`out`：成品正好这么大，没有的只定比例；`lay`：横竖跟着照片。 */
export interface Use { id: string; label: string; tip: string; ratio: number; out?: Point; lay?: true }
export const USES: readonly Use[] = [
  { id: 'face', label: '头像', tip: '1:1，多大照框里的', ratio: 1 },
  ...([
    ['cover', '公众号头图', '2.35:1，900 × 383', 900, 383], ['post', '竖版图文', '3:4，1080 × 1440', 1080, 1440], ['reel', '竖屏视频', '9:16，1080 × 1920', 1080, 1920], ['video', '横屏视频', '16:9，1920 × 1080', 1920, 1080],
  ] as const).map(([id, label, tip, w, h]) => ({ id, label, tip, ratio: w / h, out: [w, h] as Point })),
  { id: 'a4', label: '打印 A4', tip: '210 × 297 毫米，每英寸 300 点；横竖跟着照片', ratio: 3508 / 2480, out: [3508, 2480], lay: true },
  { id: 'print6', label: '6 寸照片', tip: '102 × 152 毫米，每英寸 300 点；横竖跟着照片', ratio: 1800 / 1200, out: [1800, 1200], lay: true },
];
export const GUIDES = [['third', '三分'], ['gold', '黄金'], ['diag', '对角'], ['grid', '方格'], ['none', '不要']] as const;
export type Guide = typeof GUIDES[number][0];
/** 成品没照要的大小来，是哪一条收住的。被一边最多收住的，成品长的那一边就是那个数。 */
const HELD: Record<string, (out: { w: number; h: number }) => string> = {
  times: () => '最多放大到 4 倍', pixels: () => '最多 5000 万像素，缩到这么大', side: ({ w, h }) => `这种格式一边最多 ${Math.max(w, h).toLocaleString('en-US')}`, room: () => '小图太多，缩到这么大才存得回去',
};
const heldBy = (out: { w: number; h: number; held: string | null }): string | null => (out.held && HELD[out.held]?.(out)) ?? null;

/** 框在屏幕上至少这么宽，手才捏得住。 */
const NARROW = { touch: 150, mouse: 120 };
/** 画的线短于这个（屏幕上）不算。 */
const SHORT = 24;
/** 挑了一种参考线，亮这么久给人看看。 */
const GUIDE_MS = 1400;
/** 找四周的空白时，照片取到长边这么多个点。 */
const SCAN = 4096;
/** 自己填的比例最扁、最瘦到哪。 */
const [THIN, FLAT] = [0.05, 20];
const STEEP = '这么歪收不下，先把框放大一点';

/** 手按着哪一样。`spot`：手在屏幕的哪儿；`hand`：抓的是左右、上下哪一边。 */
export interface Holding { what: 'box' | 'corner' | 'line'; spot: Point; hand: readonly [number, number] | null }
export interface CropState {
  on: boolean;
  /** 锁着的比例：`orig`、{@link RATIOS} 里的一个、`own`（自己填的、用途的）；`null` 随便拖。 */
  lock: string | null;
  /** 锁的是竖着的那一种。 */
  up: boolean;
  /** `own` 的宽比高，眼前的。 */
  num: number;
  /** 自己填的两个数。 */
  own: [number | null, number | null];
  /** 照着哪种用途裁的。 */
  use: { id: string; out: Point | null } | null;
  tool: 'line' | 'quad' | null;
  /** 正拖着的四个角，照片的坐标，左上起顺时针。 */
  quad: Point[] | null;
  /** 正画着的线，台面上的。 */
  line: [Point, Point] | null;
  holding: Holding | null;
  /** 照着哪条横线摆平的，照片上的两点。 */
  along: Point[] | null;
  /** 正按住看原来的。 */
  peek: boolean;
  /** 四边一起变；宽高一起变。 */
  sides: boolean;
  sizes: boolean;
  guide: Guide;
  /** 参考线亮一会儿。 */
  lit: boolean;
  /** 正在找能照着摆平的线：有没有问着的那一份，只跟着它换。 */
  leveling: boolean;
  /** 右边的面板被人关了。 */
  shut: boolean;
}
const START: Omit<CropState, 'on' | 'guide' | 'shut' | 'leveling'> = {
  lock: null, up: false, num: 1, own: [null, null], use: null, tool: null, quad: null, line: null, holding: null, along: null, peek: false, sides: true, sizes: true, lit: false,
};
/** 照别的办法定了框以后，锁着什么。 */
const LOOSE: Partial<CropState> = { lock: null, own: [null, null], use: null };
export type Turn = 'left' | 'right' | 'mirror' | 'flip';

/** 面板、底边那一条、画框的都从这里读，每次现问。 */
export interface CropLook {
  /** 亮着哪一颗比例；照着用途裁的一颗都不亮。 */
  ratio: string | null;
  ratios: { id: string; label: string; ratio: number; tip: string }[];
  own: [number | null, number | null];
  /** 横竖换得了：不是正方的。 */
  swappable: boolean;
  /** 框离照片左边、上边多远，多宽多高。 */
  rect: [left: number, top: number, w: number, h: number];
  /** 框和整张一样。 */
  full: boolean;
  /** 尺子上几度。 */
  tilt: number;
  squared: boolean;
  /** 四个角围得成、拉得正。 */
  ready: boolean;
  pad: Sides;
  square: boolean;
  /** `none`、`blur` 或颜色。 */
  fill: string;
  round: number;
  /** 边上垫的看得见：加了边，或框伸到照片外面。 */
  edged: boolean;
  /** 成品多大；框里（连边）有多大；没照要的来是为什么；比框里的大。 */
  out: { w: number; h: number; from: Point; held: string | null; soft: boolean };
  sized: boolean;
  /** 一样都没动过。 */
  plain: boolean;
}

export interface Crop {
  state: Watched<CropState>;
  on(): boolean;
  enter(): void;
  /** 完成。手上的先算完。 */
  leave(): void;
  /** 眼前的台面：看原来的时是没裁的那一张。 */
  table(): Table;
  /** 框、框连着四边，在算用的台面上：不管是不是正看着原来的。不看原来的时两张是同一张。 */
  rect(): Bounds;
  whole(): Bounds;
  look(): CropLook;
  /** 拉四个角时那四点围着的一圈，左上起顺时针；`box` 是拉正以后的整块，拉不正是 `null`。画的、能不能按、存的都是它；{@link CropState.quad} 是手上的编号。 */
  ring(): { points: Point[]; box: Box | null } | null;
  /** 眼前要看全的那一块：台面，连伸出去的框。没在裁是 `null`。 */
  extent(): Bounds | null;
  near(): { box: Bounds; least: number } | null;
  /** 眼前的变了：框留在屏幕原处，该摆好的摆好。镜头它管了回答真。 */
  follow(): boolean;
  /** 手按着的、拨着的正换着样子。 */
  live(): boolean;
  /** 框、尺子、数字框、圆角都从这里抓：抓的是裁剪这一份。 */
  grab: Take;

  /* ---- 手 ---- */
  /** 从 `from` 起抓着一头走了 `by`（台面上的）。 */
  pull(from: Bounds, hand: readonly [number, number], by: Point, how: { shift: boolean; middle: boolean; stick: number; least: number }): void;
  /** 从 `from` 起按着框里走了 `by`：照片跟着手，框不动。挪动了没有。 */
  slide(from: Bounds, by: Point): boolean;
  /** 拖框、拖角的完了，算一步；`false` 是不要了，什么都退回去。被别的事收掉的也走这里：账只在这一处记。 */
  drop(keep: boolean): void;
  hold(next: Holding | null): void;
  corner(i: number, spot: Point): void;
  draw(line: [Point, Point] | null): void;
  /** 照着画好的那条线摆平。 */
  along(): void;
  /** 方向键：框挪几点。 */
  nudge(x: number, y: number): void;

  /* ---- 面板、底边那一条 ---- */
  done(): void;
  ratio(id: string): void;
  way(up: boolean): void;
  swap(): void;
  own(i: 0 | 1, value: number): void;
  use(id: string): void;
  number(what: 'left' | 'top' | 'width' | 'height', value: number, held: boolean): void;
  all(): void;
  tilt(degrees: number, held: boolean): void;
  zero(): void;
  level(): Promise<void>;
  line(): void;
  turn(way: Turn): void;
  quad(): void;
  square(): void;
  unsquare(): void;
  /** 不画线、不拉角了。 */
  put(): void;
  /** `all`：这一下是不是四边一起；不给照面板上那颗钉子（`sides`）。 */
  pad(i: number, value: number, held: boolean, all?: boolean): void;
  even(): void;
  fill(value: string, held?: boolean): void;
  round(value: number, held: boolean): void;
  size(i: 0 | 1, value: number, held: boolean): void;
  real(): void;
  blank(): void;
  reset(): void;
  peek(on: boolean): void;
  guide(which: Guide): void;
  set(next: Partial<Pick<CropState, 'sides' | 'sizes' | 'shut'>>): void;
  stop(): void;
}

export interface CropHost {
  desk: Desk;
  pieces: Pick<Pieces, 'cropping'>;
  small: Stage['small'];
}

type Set = Record<string, unknown>;
const tenth = (v: number): number => Math.round(Math.min(45, Math.max(-45, v)) * 10) / 10 + 0;
const keyOf = (box: Box | undefined | null): string => JSON.stringify(box ?? null);
/** 人想要的一个框。`other`：换横竖换出来的，换之前的那个；再换一次就还是它。 */
interface Wanted { box: Box; other?: Wanted }

export function createCrop({ desk, pieces, small }: CropHost): Crop {
  const { layers, camera, touch } = desk;
  const { doc, frame: code } = layers.code;
  const state = watched<CropState>({ ...START, on: false, guide: 'third', shut: false, leveling: false });
  const now = (): PictureFrame => (desk.kept().get('frame') as PictureFrame | undefined) ?? {};
  /** 不算手上正试着的。 */
  const still = (): PictureFrame => (layers.docs().get('frame') as PictureFrame | undefined) ?? {};
  /** 不问 `desk.paper()`：那是照这里换过台面的，正换着时问它就转圈了。 */
  const canvas = (): PictureCanvas => desk.kept().get('canvas') as PictureCanvas;
  const on = (): boolean => state.get().on;
  const jpg = (): boolean => ['jpeg', 'cmyk'].includes(canvas().kind);

  /* ---- 眼前的台面 ---- */

  /** 最近两种：按住看原来的、拉四个角时，框和数还照裁着的那一种算。 */
  let last: { key: string; table: Table }[] = [];
  function tableFor(frame: PictureFrame | null): Table {
    const { src, w, h } = canvas();
    const { tilt = 0, quad } = frame?.box ?? {};
    const key = JSON.stringify([src, w, h, tilt, quad, frame?.pose]);
    const found = last.find((one) => one.key === key) ?? { key, table: at.tableOf(code, canvas(), frame) };
    if (last[0] !== found) last = [found, ...last.filter((one) => one !== found)].slice(0, 2);
    return found.table;
  }
  const posed = (frame: PictureFrame | undefined): PictureFrame | null => (frame?.pose ? { pose: frame.pose } : null);
  /** 算用的：框、数、手都照它。「看原来的」只管画面上摆哪一张（{@link eye}）。 */
  const table = (): Table => tableFor(state.get().tool === 'quad' ? posed(now()) : now());
  const eye = (): Table => (state.get().peek ? tableFor(null) : table());
  // 三种各是一个函数：桌面照它认「台面换了没有」。
  const working = (docs: ReadonlyMap<string, unknown>): PictureFrame | null => tableFor((docs.get('frame') as PictureFrame | undefined) ?? null).frame;
  const unsquared = (docs: ReadonlyMap<string, unknown>): PictureFrame | null => tableFor(posed(docs.get('frame') as PictureFrame | undefined)).frame;
  const original = (): null => null;
  const show = (): void => {
    const { peek, tool } = state.get();
    desk.through(!on() ? null : peek ? original : tool === 'quad' ? unsquared : working);
  };

  const rect = (one = table()): Bounds => at.rectOf(one, now().box);
  const pads = (): Sides => at.padSeen(code, now().pad, now().pose);
  const whole = (one = table()): Bounds => at.padded(rect(one), pads());
  /** 数从哪儿量起：照片在台面上的左上右下；拉正过的是四个角围着的那一块。 */
  const photo = (one = table()): Bounds => {
    if (one.quad) return at.rectOf(one, one.all);
    const [xs, ys] = [one.photo.map(([x]) => x), one.photo.map(([, y]) => y)];
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };
  /** 框伸到照片外面的四边各多少。歪着的、拉正过的不算。 */
  const spilt = (one = table()): Sides => {
    if (one.tilt !== 0 || one.quad) return [0, 0, 0, 0];
    const [f, p] = [rect(one), photo(one)];
    return [p[1] - f[1], f[2] - p[2], f[3] - p[3], p[0] - f[0]].map((v) => Math.max(0, Math.round(v))) as Sides;
  };
  const sidesNow = (one = table()): Sides => {
    const more = spilt(one);
    return pads().map((v, i) => v + more[i]!) as Sides;
  };

  /* ---- 一步 ---- */

  /** 正拨着的是哪一样、从哪儿起。 */
  let begun: { kind: string; rect: Bounds } | null = null;
  /** 同一样接着拨是同一步；换了一样，上一样先算掉。 */
  function begin(kind: string): Bounds {
    if (begun?.kind !== kind || desk.trial()?.id !== FRAME) {
      desk.land(); // 不是 `settle`：手上那一下的第一次移动就走到这里
      begun = { kind, rect: rect() };
    }
    return begun.rect;
  }
  /** 要动手了，不看原来的了：台面跟着换回来。不走 `peek(false)`：那里会收手上的一下。 */
  function unpeek(): void {
    if (!state.get().peek) return;
    state.set({ peek: false });
    neatly = true;
    show();
  }
  /** 要动框了，先不看原来的。没收下的回答 `false`，框、锁着的、亮着的线都不动。 */
  const attempt = (set: Set, held: boolean): boolean => {
    unpeek();
    if (!desk.attempt(FRAME, set, held)) return false;
    state.set({ along: null });
    return true;
  };
  /** 一下就算一步的。 */
  function once(set: Set): boolean {
    desk.settle();
    begun = null;
    if (!attempt(set, true)) {
      desk.say('这样裁不了');
      return false;
    }
    neatly = true;
    desk.land();
    return true;
  }
  /** 锁着什么、拿着什么跟着框一起换：`change` 没收下，就换回来。先换这边：{@link check} 拿锁着的比例和框对，先换框的话就对不上了。 */
  function together(next: Partial<CropState>, change: () => boolean): boolean {
    const before = state.get();
    state.set(next);
    if (change()) return true;
    state.set(Object.fromEntries(Object.keys(next).map((key) => [key, before[key as keyof CropState]])) as Partial<CropState>);
    return false;
  }

  /* ---- 人想要的那个框 ---- */

  /** 摆平收过的、换过比例的框，各是从哪个想要的框算出来的。照文档里现在的框去认，撤销、重做到哪一步都对得上；认不出的，想要的就是它自己。 */
  const wants = new Map<string, Wanted>();
  const wanted = (): Wanted => wants.get(keyOf(still().box)) ?? { box: still().box ?? table().all };
  /** 眼前的宽比高 ↔ 框记着的宽比高。 */
  const across = (ratio: number): number => (at.odd(now().pose) ? 1 / ratio : ratio);
  /** 想要的那个框，换成这个比例、这个角度。收不成是 `undefined`。 */
  function made(ratio: number | null, tilt: number, from = wanted()): Box | null | undefined {
    let box: Box | null = ratio === null ? from.box : at.shaped(code, canvas(), from.box, across(ratio));
    if (box && box.tilt !== tilt) box = code.tilted(canvas(), { box }, tilt) as Box | null;
    if (!box) return undefined;
    const out = state.get().use?.out;
    if (out) box = fitted(box, out);
    const plain = at.plainer({ canvas: canvas() }, box);
    wants.set(keyOf(plain), from);
    return plain;
  }
  /** 挪一两个点，成品的宽和高都正好。 */
  function fitted(box: Box, out: Point): Box {
    const odd = at.odd(now().pose);
    const [w, h] = box.size;
    const [a, b] = at.exact(odd ? [h, w] : [w, h], out);
    const size: Point = odd ? [b, a] : [a, b];
    return { ...box, size, at: box.at.map((v, i) => v + ((box.size[i]! - size[i]!) >> 1)) as Point };
  }

  /* ---- 比例 ---- */

  const listed = (id: string | null): number | undefined => RATIOS.find(([one]) => one === id)?.[1];
  function ratioNow({ lock, up, num } = state.get()): number | null {
    if (lock === null) return null;
    if (lock === 'own') return num;
    if (lock === 'orig') {
      const { size: [w, h] } = table().all;
      return at.odd(now().pose) ? h / w : w / h;
    }
    const ratio = listed(lock)!;
    return up ? 1 / ratio : ratio;
  }
  /** 想要的那个框，眼前看着是竖的。 */
  const upright = (): boolean => {
    const [w, h] = wanted().box.size;
    return at.odd(now().pose) ? w > h : h > w;
  };
  /** 照锁着的比例重裁。放不下的，锁也不换。 */
  function reshape(next: Partial<CropState>, more: (box: Box | null) => Set = () => ({})): void {
    desk.settle();
    together(next, () => {
      const box = made(ratioNow(), now().box?.tilt ?? 0);
      if (box !== undefined) return once({ box, ...more(box) });
      desk.say('这个比例在这儿裁不出来');
      return false;
    });
  }

  /* ---- 镜头 ---- */

  /** 上一回：眼前的那一张、框的正中在照片的哪儿。 */
  let was: { plane: PicturePlane } | null = null;
  /** 按了一颗：人自己挪开过的，也摆好。 */
  let neatly = false;
  const flatten = (plane: PicturePlane, p: Point): Point | null => code.toPlane(plane, p) as Point | null;
  /** 框的正中，照片的坐标。 */
  function middle(): Point | null {
    const one = tableFor(now());
    return at.under(code, one.plane, at.middle(at.rectOf(one, now().box)));
  }
  function follow(): boolean {
    const mine = on() || was !== null;
    if (!mine) return false;
    const plane = desk.plane()!;
    if (was && was.plane !== plane) {
      const p = middle();
      const [from, to] = [p && flatten(was.plane, p), p && flatten(plane, p)];
      const { zoom } = camera.get();
      if (from && to) camera.shift((from[0] - to[0]) * zoom, (from[1] - to[1]) * zoom);
    }
    was = on() ? { plane } : null;
    if (on()) {
      check();
      if (live()) return true;
    }
    if (neatly || !on() || camera.get().fitted) camera.glide();
    neatly = false;
    return true;
  }
  /** 撤销、别人改过以后：锁着的比例和框对不上了就松开。 */
  function check(): void {
    const { lock, use, along, tool } = state.get();
    if (desk.trial() || tool === 'quad') return;
    const next: Partial<CropState> = {};
    const [l, t, r, b] = rect();
    const [w, h] = [r - l, b - t];
    const ratio = ratioNow();
    if (use?.out) {
      const { out } = code.frameOf(desk.kept());
      if (!out.held && (out.w !== use.out[0] || out.h !== use.out[1])) next.use = null; // 收住了的，要的还是它
    }
    if (ratio !== null && Math.abs(w / h / ratio - 1) > Math.max(0.02, 1.5 / Math.min(w, h))) Object.assign(next, { lock: null, use: null });
    if (lock === null && use) next.use = null;
    if (along && keyOf(still().box) !== leveled) next.along = null;
    if (next.lock === null) wants.clear(); // 同「自由」：往后从眼前这个框算，不跳回锁比例以前的
    if (Object.keys(next).length > 0) state.set(next);
  }
  const live = (): boolean => desk.trial()?.id === FRAME || state.get().holding !== null;

  /* ---- 摆平 ---- */

  let leveled = '';
  /** 框歪成 `tilt`。四边加过边的就在眼前这个框上换角度；没加过的从想要的那个框重新收，拨回来还是原来那么大。收不下是 `undefined`。 */
  function leaned(tilt: number): Box | null | undefined {
    if (!still().pad) return made(ratioNow(), tilt);
    const box = code.tilted(canvas(), still(), tilt) as Box | null;
    return box ? at.plainer({ canvas: canvas() }, box) : undefined;
  }
  const tiltTo = (degrees: number, held: boolean): boolean => {
    const box = leaned(at.keptTilt(tenth(degrees), now().pose));
    return box !== undefined && attempt({ box }, held);
  };
  /** 框记着的角度定成 `tilt`，一步。收不下的说一声，不动。 */
  function turned(tilt: number): boolean {
    desk.settle();
    const box = leaned(tilt);
    if (box !== undefined) return once({ box });
    desk.say(STEEP);
    return false;
  }
  const straighten = (degrees: number): void => void turned(at.keptTilt(tenth(degrees), now().pose));

  /** 问着的一次自动摆平：照哪张图、哪种裁法问的，怎么取消，答了什么。 */
  interface Asked { src: string; box: PictureFrame['box']; pose: PictureFrame['pose']; abort: AbortController; answer: { found: PictureLevel | null; failed: string | null } | null }
  let asked: Asked | null = null;
  function ask(next: Asked | null): void {
    asked = next;
    state.set({ leveling: next !== null });
  }
  /** 问着的那一份怎么办，只在这里定。作废的当场取消；现在用得上的回给叫的人；还没答、手上正有一下、正看着原来的，留着，变了再来问。 */
  function usable(): Asked | null {
    if (!asked) return null;
    const { box, pose } = now();
    const steady = (desk.kept().get('canvas') as PictureCanvas | undefined)?.src === asked.src && same([box, pose], [asked.box, asked.pose]);
    if (!on() || state.get().tool !== null || !steady) {
      const { abort } = asked;
      ask(null);
      abort.abort();
      return null;
    }
    return asked.answer && !state.get().peek && !desk.holding() ? asked : null;
  }
  function apply(): void {
    const answer = usable()?.answer;
    if (!answer) return;
    ask(null); // 先拿出来：下面要改框，不然改完一问，自己把自己作废了
    const { found, failed } = answer;
    if (failed !== null) return desk.say(failed);
    if (!found) {
      if (touch) return desk.say('量不准，拉尺子转');
      crop.line();
      return desk.say('量不准，照着地平线画一条线');
    }
    const flat = found.tilt === (still().box?.tilt ?? 0);
    if (!flat && !turned(found.tilt)) return;
    leveled = keyOf(still().box);
    const { along } = found;
    const vertical = along === 'vertical';
    state.set({ along: vertical ? null : along });
    desk.say(flat ? '已经是平的了' : vertical ? '照着画面里的竖边摆平了' : '照着这条线摆平了');
  }
  /** 桌面、裁剪的状态变了。用得上了也等这一轮说完再用：别在人家告诉大家的半路上改框。 */
  const heed = (): void => {
    if (usable()) queueMicrotask(apply);
  };
  const stops = [desk.onChange(heed), state.subscribe(heed)];

  /* ---- 四边、大小 ---- */

  /** 看着四边各是这么多：框伸到照片外面的那一截收回来，都算成加的边。 */
  function edges(list: readonly number[]): Set {
    const more = spilt();
    const pad = (some: readonly number[]): Set => ({ pad: at.padKept(code, some as unknown as Sides, now().pose) });
    if (!more.some((v) => v > 0)) return pad(list);
    const [f, p, one] = [rect(), photo(), table()];
    const inner: Bounds = [Math.max(f[0], p[0]), Math.max(f[1], p[1]), Math.min(f[2], p[2]), Math.min(f[3], p[3])];
    const box = Math.min(at.wide(inner), at.tall(inner)) < at.LEAST ? undefined : at.kept(code, one, inner);
    // 收不回来的框不动，伸出去的那一截不算进要写的四边。
    return box === undefined ? pad(list.map((v, i) => v - more[i]!)) : { ...pad(list), box };
  }
  /** 人填的成品多宽、多高，眼前的，连着一起改的几项：几何收住了的，存收住以后的数，说一声是哪一条。不然以后改了别的，成品还去追那个超限的数。 */
  function sized(i: 0 | 1, value: number, more: Set = {}): Set {
    const side = (i === 0) === !at.odd(now().pose) ? 'w' : 'h';
    const asking = (long: number): Set => ({ ...more, size: { [side]: long } });
    const want = Math.min(1_000_000, Math.max(1, Math.round(value)));
    const { out } = code.frameOf(new Map(desk.kept()).set('frame', doc.framed(now(), asking(want)) ?? {}));
    if (!out.held) return asking(want);
    desk.say(heldBy(out)!);
    return asking(i === 0 ? out.w : out.h);
  }
  /** 照别的办法定了框，一步：锁着的比例、以前想要的都不算了。 */
  function loose(set: Set, more: Partial<CropState> = {}): boolean {
    desk.settle();
    if (!together({ ...LOOSE, ...more }, () => once(set))) return false;
    wants.clear();
    return true;
  }

  let looked: { docs: unknown; state: CropState; out: CropLook } | null = null;
  function look(): CropLook {
    const [docs, at0] = [desk.kept(), state.get()];
    if (looked?.docs !== docs || looked.state !== at0) looked = { docs, state: at0, out: read() };
    return looked.out;
  }
  function read(): CropLook {
    const [frame, { lock, up, own, use }] = [now(), state.get()];
    const one = tableFor(frame);
    const [f, p, seen] = [rect(one), photo(one), sidesNow(one)];
    const [w, h] = [at.wide(f), at.tall(f)];
    const ratio = ratioNow();
    const standing = listed(lock) ? up : w < h;
    const all = whole(one);
    const { out } = code.frameOf(desk.kept());
    const from: Point = [Math.round(at.wide(all)), Math.round(at.tall(all))];
    const { size: [W, H] } = one.all;
    const name = (id: string): string => (standing ? id.split(':').reverse().join(':') : id);
    const box = frame.box;
    return {
      ratio: use ? null : lock ?? 'free',
      ratios: [
        { id: 'free', label: '自由', ratio: 1.2, tip: '想拖成什么样都行' }, { id: 'orig', label: '原图', ratio: at.odd(frame.pose) ? H / W : W / H, tip: '和原图一样的比例' },
        ...RATIOS.map(([id, by]) => ({ id, label: name(id), ratio: standing ? 1 / by : by, tip: name(id) })),
      ],
      own: own[0] !== null || own[1] !== null ? own : listed(lock) && !use ? name(lock!).split(':').map(Number) as [number, number] : [null, null],
      swappable: Math.abs((ratio ?? w / h) - 1) > 0.004,
      rect: [f[0] - p[0], f[1] - p[1], w, h].map((v) => Math.round(v) + 0) as CropLook['rect'],
      full: !box || (box.tilt === 0 && box.at.every((v) => v === 0) && box.size[0] === W && box.size[1] === H),
      tilt: at.shownTilt(box?.tilt ?? 0, frame.pose), squared: box?.quad !== undefined, ready: !!ring()?.box,
      pad: seen, square: from[0] === from[1], fill: frame.fill ?? (jpg() ? '#ffffff' : 'none'), round: frame.round ?? 0,
      edged: seen.some((v) => v > 0) || code.bareOf(canvas(), box ?? one.all) > 0,
      out: { w: out.w, h: out.h, from, held: heldBy(out), soft: out.w > from[0] || out.h > from[1] },
      sized: frame.size !== undefined, plain: Object.keys(frame).length === 0,
    };
  }

  /* ---- 四角拉正 ---- */

  let ringed: { of: Point[]; out: { points: Point[]; box: Box | null } } | null = null;
  function ring(): { points: Point[]; box: Box | null } | null {
    const { quad: of } = state.get();
    if (of && ringed?.of !== of) ringed = { of, out: squaring(of) };
    return of && ringed!.out;
  }
  /** 顺序只在这里理。 */
  function squaring(points: readonly Point[]): { points: Point[]; box: Box | null } {
    const middle = [0, 1].map((i) => points.reduce((sum, p) => sum + p[i]!, 0) / 4);
    const turn = (p: Point): number => Math.atan2(p[1] - middle[1]!, p[0] - middle[0]!);
    const round = [...points].sort((a, b) => turn(a) - turn(b));
    const first = round.reduce((a, b) => (b[0] + b[1] < a[0] + a[1] ? b : a));
    const quad = [...round.slice(round.indexOf(first)), ...round.slice(0, round.indexOf(first))];
    const box = code.spelled(canvas(), { quad }) as Box;
    return { points: quad, box: doc.problemOf('frame', { box }) ? null : box };
  }

  let guideTimer: ReturnType<typeof setTimeout> | undefined;
  const crop: Crop = {
    state: { get: state.get, subscribe: state.subscribe },
    on, table: eye, look, ring, follow, live,
    grab: (ended) => desk.grab(FRAME, ended),
    rect: () => rect(),
    whole: () => whole(),
    enter() {
      if (on() || !desk.mayEdit() || !desk.paper()) return;
      desk.hold({});
      pieces.cropping(true);
      wants.clear();
      begun = null;
      was = { plane: desk.plane()! };
      state.set({ ...START, on: true });
      neatly = true;
      show();
    },
    leave() {
      if (!on()) return;
      clearTimeout(guideTimer);
      desk.settle();
      pieces.cropping(false);
      state.set({ ...START, on: false });
      show();
    },
    extent() {
      if (!on()) return null;
      const { w, h } = eye().plane;
      const all: Bounds = [0, 0, w, h];
      return state.get().peek || state.get().tool === 'quad' ? all : at.both(all, whole());
    },
    near: () => (!on() || state.get().peek || state.get().tool === 'quad' ? null : { box: whole(), least: NARROW[touch ? 'touch' : 'mouse'] }),

    pull(from, hand, by, { shift, middle: both, stick, least }) {
      const ratio = ratioNow() ?? (shift ? at.wide(from) / at.tall(from) : null);
      const one = table();
      const full = at.inside(code, one, from);
      const next = at.pull(code, one, from, hand, by, { ratio, stick, least, middle: both });
      // 停在边上的那一点点零头不算露空。
      let box = at.kept(code, one, next, full && at.inside(code, one, next));
      const out = state.get().use?.out;
      if (box && out) box = at.plainer(one, fitted(box, out));
      if (box !== undefined) attempt({ box }, true);
    },
    slide(from, by) {
      const one = table();
      const next = at.slide(code, one, from, by);
      const box = at.kept(code, one, next, false); // 大小没动，不用再往里收：歪着的一收，越拖越小
      const before = rect();
      if (box === undefined || !attempt({ box }, true)) return false;
      const { zoom } = camera.get();
      const after = rect();
      camera.shift((before[0] - after[0]) * zoom, (before[1] - after[1]) * zoom);
      return Math.hypot(after[0] - from[0], after[1] - from[1]) * zoom >= 1;
    },
    drop(keep) {
      state.set({ holding: null });
      if (!desk.trial()) return;
      if (keep) {
        const { size } = still().box ?? table().all;
        const resized = !same(now().box?.size ?? table().all.size, size);
        wants.clear();
        if (resized && state.get().lock !== 'own') state.set({ own: [null, null] });
      }
      desk.land(keep);
    },
    hold: (holding) => state.set({ holding }),
    corner(i, spot) {
      const { quad } = state.get();
      const p = quad && (code.toPaper(table().plane, spot) as Point | null);
      if (!p) return;
      const { w, h } = canvas();
      const inside: Point = [Math.round(Math.min(w, Math.max(0, p[0]))), Math.round(Math.min(h, Math.max(0, p[1])))]; // 文档里记的就是整数：眼前的点和存的是同一处
      state.set({ quad: quad.map((one, k) => (k === i ? inside : one)) });
    },
    draw: (line) => state.set({ line }),
    along() {
      const { line } = state.get();
      if (!line) return;
      const [[a, b], [c, d]] = line;
      state.set({ line: null });
      if (Math.hypot(c - a, d - b) * camera.get().zoom < SHORT) return desk.say('画长一点');
      let off = ((((Math.atan2(d - b, c - a) * 180) / Math.PI) % 90) + 90) % 90;
      if (off > 45) off -= 90; // 离竖着更近的，照竖的摆
      state.set({ tool: null });
      desk.say('');
      straighten(at.shownTilt(now().box?.tilt ?? 0, now().pose) - off);
    },
    nudge(x, y) {
      begin('rect');
      const [from, one] = [rect(), table()];
      const next = at.inside(code, one, from) ? at.slide(code, one, from, [-x, -y]) : from.map((v, i) => v + (i % 2 ? y : x)) as Bounds;
      const box = Math.hypot(next[0] - from[0], next[1] - from[1]) < 0.01 ? undefined : at.kept(code, one, next, false);
      if (box !== undefined && attempt({ box }, false)) wants.clear();
      else if (!desk.trial()) desk.say(look().full ? '框和照片一样大，先把框拖小' : '到边上了');
    },

    done: () => {
      begun = null;
      desk.land();
    },
    ratio(id) {
      desk.settle();
      if (id === 'free') {
        wants.clear(); // 往后从眼前这个框算，不跳回锁比例以前的
        return state.set({ lock: null, use: null, own: [null, null] });
      }
      const { lock, up } = state.get();
      reshape({ lock: id, use: null, own: [null, null], up: listed(lock) ? up : upright() });
    },
    way(up) {
      if (state.get().up !== up) reshape({ up, use: null });
    },
    swap() {
      desk.settle();
      const { lock, up, own } = state.get();
      const [l, t, r, b] = rect();
      const ratio = ratioNow() ?? (r - l) / (b - t);
      if (listed(lock)) return reshape({ up: !up, use: null });
      if (lock) return reshape({ lock: 'own', num: 1 / ratio, own: [own[1], own[0]], use: null });
      // 没锁着：横的框照样大小竖过来，放不下再收。
      const from = wanted();
      const [{ at: [x, y], size: [w, h] }, [W, H]] = [from.box, from.box.size.map((_, i, both) => Math.min(at.FAR, both[1 - i]!)) as unknown as Point];
      const upended: Box = { ...from.box, size: [W, H], at: [x + ((w - W) >> 1), y + ((h - H) >> 1)] };
      const fits = code.bareOf(canvas(), from.box) === 0 ? code.insideOf(canvas(), upended) as Box | null : upended;
      const next = from.other ?? (fits && { box: fits, other: from });
      const box = next ? made(null, still().box?.tilt ?? 0, next) : undefined;
      if (box === undefined) return desk.say('这儿换不了横竖');
      once({ box });
    },
    own(i, value) {
      desk.settle();
      const pair = [...look().own] as [number | null, number | null];
      pair[i] = Math.min(9999, Math.max(0.01, Math.abs(value) || 1));
      if (pair[0] === null || pair[1] === null) return state.set({ own: pair });
      reshape({ own: pair, use: null, lock: 'own', num: Math.min(FLAT, Math.max(THIN, pair[0] / pair[1])) });
    },
    use(id) {
      const one = USES.find((use) => use.id === id)!;
      desk.settle();
      const tall = one.lay && upright();
      const out = one.out ? (tall ? [one.out[1], one.out[0]] : one.out) as Point : null;
      const ratio = tall ? 1 / one.ratio : one.ratio;
      const odd = at.odd(now().pose);
      reshape({ lock: 'own', num: ratio, own: [null, null], use: { id, out } }, (box) => {
        const { size: [w, h] } = box ?? table().all;
        // 框正好就是要的大小：不用另记。
        return { pad: null, size: !out || (odd ? h : w) === out[0] ? null : { [odd ? 'h' : 'w']: out[0] } };
      });
    },
    number(what, value, held) {
      const from = begin(`rect ${what}`);
      const [one, p] = [table(), photo()];
      const ratio = ratioNow();
      let next: Bounds;
      if (what === 'left' || what === 'top') {
        const by = what === 'left' ? [Math.round(value) - (from[0] - p[0]), 0] : [0, Math.round(value) - (from[1] - p[1])];
        next = at.inside(code, one, from) ? at.slide(code, one, from, by.map((v) => -v) as Point) : from.map((v, i) => v + by[i % 2]!) as Bounds;
      } else {
        const long = Math.min(at.FAR, Math.max(at.LEAST, Math.round(value)));
        const [w, h] = what === 'width' ? [long, ratio ? long / ratio : at.tall(from)] : [ratio ? long * ratio : at.wide(from), long];
        next = at.grown(code, one, from, w, h);
      }
      const box = at.kept(code, one, next);
      if (box === undefined || !attempt({ box }, held)) return desk.say('这样裁不了');
      wants.clear();
      state.set({ use: null });
    },
    all() {
      desk.settle();
      const quad = still().box?.quad;
      loose({ box: quad ? code.spelled(canvas(), { quad }) : null });
    },
    tilt(degrees, held) {
      begin('tilt');
      if (!tiltTo(degrees, held)) desk.say(STEEP);
    },
    zero: () => straighten(0),
    async level() {
      desk.settle();
      if (asked) return;
      const { src } = canvas();
      const { box, pose } = still();
      const mine: Asked = { src, box, pose, abort: new AbortController(), answer: null };
      state.set({ along: null });
      ask(mine);
      try {
        const answer = await layers.made({ do: 'level', src, ...(box ? { box } : {}), ...(pose ? { pose } : {}) }, { signal: mine.abort.signal });
        mine.answer = { found: 'level' in answer ? answer.level : null, failed: null };
      } catch (error) {
        mine.answer = { found: null, failed: (error as Error).message };
      }
      if (asked === mine) apply(); // 作废了的，答什么都不算
    },
    line() {
      desk.settle();
      if (state.get().tool === 'line') return crop.put();
      unpeek();
      state.set({ tool: 'line', line: null, along: null });
      desk.say('照着该平或该直的地方画一条线');
    },
    turn(way) {
      desk.settle();
      const { lock, up, own, num } = state.get();
      const side = way === 'left' || way === 'right';
      const pose = code.posed(still().pose, way);
      together({ ...(side && lock !== null ? { up: listed(lock) ? !up : up, num: 1 / num, own: [own[1], own[0]] } : {}), ...(side ? { use: null } : {}) }, () => once({ pose }));
    },
    quad() {
      desk.settle();
      unpeek();
      const { w, h } = canvas();
      const quad = (still().box?.quad?.map((p) => [...p]) ?? [[0.14, 0.12], [0.86, 0.12], [0.86, 0.88], [0.14, 0.88]].map(([x, y]) => [Math.round(w * x!), Math.round(h * y!)])) as Point[];
      state.set({ tool: 'quad', quad, line: null, along: null });
      neatly = true;
      show();
    },
    square() {
      const box = ring()?.box;
      if (box && loose({ box }, { tool: null, quad: null })) show(); // 拉正的已经用上了才换台面：中间不闪回没拉正的框
    },
    unsquare: () => void loose({ box: null }),
    put() {
      if (state.get().tool === null) return;
      state.set({ tool: null, quad: null, line: null, holding: null });
      neatly = true;
      desk.say('');
      show();
    },
    pad(i, value, held, all = state.get().sides) {
      begin(`pad ${i}`);
      const one = Math.min(at.FAR, Math.max(0, Math.round(value)));
      const list = all ? [one, one, one, one] : sidesNow().map((v, k) => (k === i ? one : v));
      if (attempt(edges(list), held)) state.set({ use: null });
    },
    even() {
      desk.settle();
      const [l, t, r, b] = whole();
      const [w, h] = [Math.round(r - l), Math.round(b - t)];
      const [short, long] = [Math.abs(w - h) >> 1, Math.abs(w - h) - (Math.abs(w - h) >> 1)];
      const [top, right, bottom, left] = sidesNow();
      const set = edges(w < h ? [top, right + long, bottom, left + short] : [top + short, right, bottom + long, left]);
      together({ sides: false, use: null }, () => once(set));
    },
    fill(value, held) {
      const next = value === 'none' || (jpg() && value === '#ffffff') ? null : value;
      if (held === undefined) once({ fill: next });
      else {
        begin('fill');
        attempt({ fill: next }, held);
      }
      if (!held && !look().edged) desk.say('先扩一点边，才看得见');
    },
    round(value, held) {
      begin('round');
      attempt({ round: value > 0 ? Math.min(100, Math.round(value)) : null }, held);
    },
    size(i, value, held) {
      const from = begin(`size ${i}`);
      if (state.get().sizes) {
        const { size } = sized(i, value) as { size: Record<string, number> };
        if (attempt({ size: Object.values(size)[0] === look().out.from[i] ? null : size }, held)) state.set({ use: null });
        return;
      }
      // 宽和高各改各的：换的是框的比例，照片不压扁。
      const { out } = look();
      const to: Point = i === 0 ? [Math.max(at.LEAST, Math.round(value)), out.h] : [out.w, Math.max(at.LEAST, Math.round(value))];
      const ratio = to[0] / to[1];
      const [top, right, bottom, left] = pads();
      const [more, high] = [right + left, top + bottom];
      let [w, h] = [at.wide(from), (at.wide(from) + more) / ratio - high];
      if (h > at.tall(from) || h < at.LEAST) [w, h] = [ratio * (at.tall(from) + high) - more, at.tall(from)];
      const box = ratio < THIN || ratio > FLAT || w < at.LEAST ? undefined : at.kept(code, table(), at.around(at.middle(from), w, h));
      if (box === undefined || !attempt(sized(0, to[0], { box }), held)) return desk.say('这样裁不了');
      state.set(LOOSE);
      wants.clear();
    },
    real: () => void together({ use: null }, () => once({ size: null })),
    blank() {
      desk.settle();
      unpeek(); // 找的是裁着的那一张
      const seen = small(SCAN);
      if (!seen) return desk.say('照片还没到齐，等一下再点');
      const { k, block } = seen;
      const [l, t, r, b] = rect();
      const ground = still().fill;
      // 透出底来的地方当底色看：白边的 JPG 外面再扩一截，也是一整片白。
      const under = ground?.startsWith('#') ? [1, 3, 5].map((i) => Number.parseInt(ground.slice(i, i + 2), 16)) : jpg() ? [255, 255, 255] : null;
      const cut = at.blank((x, y) => {
        const [u, v] = [Math.floor(l / k + x + 0.5), Math.floor(t / k + y + 0.5)];
        const i = (v * block.w + u) * 4;
        const out = u < 0 || v < 0 || u >= block.w || v >= block.h || block.data[i + 3]! < 8;
        return out ? (under ? [...under, 255] : [0, 0, 0, 0]) : [block.data[i]!, block.data[i + 1]!, block.data[i + 2]!, block.data[i + 3]!];
      }, Math.max(1, Math.floor((r - l) / k)), Math.max(1, Math.floor((b - t) / k)));
      const [left, top, right, bottom] = cut ?? [0, 0, 0, 0];
      if (!cut?.some((v) => v > 0) && !still().pad) return desk.say('四周没有空白');
      const box = at.kept(code, table(), [l + left * k, t + top * k, r - right * k, b - bottom * k]);
      if (box === undefined) return desk.say('这样裁不了');
      loose({ box, pad: null });
    },
    reset() {
      desk.settle();
      loose(Object.fromEntries(Object.keys(still()).map((item) => [item, null])));
    },
    peek(next) {
      if (!on() || state.get().peek === next) return;
      desk.settle();
      state.set({ peek: next });
      neatly = true;
      show();
    },
    guide(guide) {
      clearTimeout(guideTimer);
      state.set({ guide, lit: guide !== 'none' });
      guideTimer = setTimeout(() => state.set({ lit: false }), GUIDE_MS);
    },
    set: (next) => state.set(next),
    stop() {
      clearTimeout(guideTimer);
      for (const stop of stops) stop();
      asked?.abort.abort();
      ask(null);
      if (on()) pieces.cropping(false);
    },
  };
  return crop;
}
