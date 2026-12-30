// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 裁剪那一屏的几何：拖角、拖边、挪照片、换比例、加边以后框该是多少。只有数，不碰页面。
 *
 * 「台面」是裁的时候眼前的那一张：照现在的角度、朝向摆着整张照片，框在里面永远是正的。它就是文档里的 `frame` 换了个框
 * （{@link tableOf}），所以换算、露没露空、往里收都问 `lib/image/frame.mjs`，这里不另算。
 * 框有两种写法：台面上的四条边（{@link Bounds}），和文档里记的 `box`；在 {@link rectOf}、{@link boxOf} 换。
 */
import type { LayersCode, PictureCanvas, PictureFrame, PicturePlane } from '@openartifactsai/runtime';
import type { Bounds, Point } from './sight.ts';

export type Box = NonNullable<PictureFrame['box']>;
export type Pose = PictureFrame['pose'];
type Paper = Pick<PictureCanvas, 'w' | 'h'>;
type Code = LayersCode['frame'];

/** 文档里的数最远到哪、框最小多小。 */
export const FAR = 200_000;
export const LEAST = 16;
const HALVES = 24;

export interface Table {
  canvas: Paper;
  /** 换给画面的那一份（{@link Desk.through}）。整张、没转没翻的是 `null`。 */
  frame: PictureFrame | null;
  plane: PicturePlane;
  /** 照片在台面上的那一圈，凸的。 */
  photo: Point[];
  tilt: number;
  pose: Pose;
  quad: Box['quad'];
  /** 没有框时当它是这个：整张照片；拉正过的是四个角围着的那一块。 */
  all: Box;
  /** 只管歪、翻、转的六个数：box 说的那张图 → 台面，和反过来。 */
  on: readonly number[];
  off: readonly number[];
}

export const wide = (r: Bounds): number => r[2] - r[0];
export const tall = (r: Bounds): number => r[3] - r[1];
export const middle = (r: Bounds): Point => [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2];
export const around = ([x, y]: Point, w: number, h: number): Bounds => [x - w / 2, y - h / 2, x + w / 2, y + h / 2];
export const both = (a: Bounds, b: Bounds): Bounds => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
const go = (m: readonly number[], [x, y]: Point): Point => [m[0]! * x + m[1]! * y + m[2]!, m[3]! * x + m[4]! * y + m[5]!];
const boundsOf = (points: readonly Point[]): Bounds => [0, 1, 2, 3].map((i) => (i < 2 ? Math.min : Math.max)(...points.map((p) => p[i % 2]!))) as Bounds;

/** 眼前横竖和记着的反着：转过 90 度、270 度。 */
export const odd = (pose: Pose): boolean => (pose?.turn ?? 0) % 2 === 1;
/** 尺子上的度数说的是眼前的画面顺时针转了几度；框歪的方向和它相反，翻过的又反回来。 */
export const shownTilt = (tilt: number, pose: Pose): number => (tilt === 0 ? 0 : pose?.mirror ? tilt : -tilt);
export const keptTilt = shownTilt; // 一样的一步，来回都是它

/** 装得下整张照片的台面。拉正过的，四个角外面的照片也露出来，每边最多再露那一块的一半：斜得厉害时远处没有边。 */
export function tableOf(code: Code, canvas: Paper, frame: PictureFrame | null | undefined): Table {
  const { tilt = 0, quad } = frame?.box ?? {};
  const pose = frame?.pose;
  const flat = quad ? code.flatOf(canvas, quad) : canvas;
  const all: Box = { at: [0, 0], size: [flat.w, flat.h], tilt: 0, ...(quad ? { quad } : {}) };
  const start: Box = { ...all, tilt };
  const ring = code.outlineOf(canvas, code.planeOf(canvas, { box: start }));
  const seen = boundsOf(ring.length > 0 ? ring : [[0, 0], [flat.w, flat.h]]);
  const more = [0, 1].map((i) => Math.ceil(Math.max(-seen[i]!, seen[i + 2]! - all.size[i]!) - 1e-6)).map((v, i) => (quad ? Math.min(v, all.size[i]! >> 1) : v));
  const size = all.size.map((v, i) => Math.min(FAR, Math.max(LEAST, v + 2 * more[i]!))) as Point;
  const box: Box = { ...start, at: all.size.map((v, i) => Math.round((v - size[i]!) / 2)) as Point, size };
  const plain = tilt === 0 && !quad && size[0] === canvas.w && size[1] === canvas.h;
  const view: PictureFrame = { ...(plain ? {} : { box }), ...(pose ? { pose } : {}) };
  const plane = code.planeOf(canvas, view);
  const { map, back } = quad ? code.planeOf(canvas, { ...view, box: { at: box.at, size: box.size, tilt } }) : plane;
  return { canvas, frame: Object.keys(view).length > 0 ? view : null, plane, photo: code.outlineOf(canvas, plane), tilt, pose, quad, all, on: map, off: back };
}

/** 记着的框在台面的哪儿。没有框是整张。 */
export function rectOf(table: Table, box: Box | undefined): Bounds {
  const { at, size: [w, h] } = box ?? table.all;
  return around(go(table.on, [at[0] + w / 2, at[1] + h / 2]), ...(odd(table.pose) ? [h, w] : [w, h]) as Point);
}
/** 反过来，不取整。 */
export function boxOf(table: Table, rect: Bounds): Box {
  const [x, y] = go(table.off, middle(rect));
  const [w, h] = odd(table.pose) ? [tall(rect), wide(rect)] : [wide(rect), tall(rect)];
  return { at: [x - w / 2, y - h / 2], size: [w, h], tilt: table.tilt, ...(table.quad ? { quad: table.quad } : {}) };
}
/** 平面上的一点是照片的哪一点，照几何的那九个数反着换。画线、摆镜头用：不取整，也不管文档里记不记得下（那是 `toPaper` 管的，拉正过的照片上远处的点它不收）。 */
export const under = (code: Code, plane: PicturePlane, p: Point): Point | null => code.toPlane({ ...plane, map: plane.back }, p) as Point | null;
/** 框里没有露空的。 */
export const inside = (code: Code, table: Table, rect: Bounds): boolean => code.bareOf(table.canvas, boxOf(table, rect)) === 0;

/** 取整记下的那一份；和整张一样的不用记，是 `null`，只有这一个意思。`full`：原来没露空，取整以后也不许露。收不成是 `undefined`。 */
export function kept(code: Code, table: Table, rect: Bounds, full = inside(code, table, rect)): Box | null | undefined {
  const exact = boxOf(table, rect);
  const size = exact.size.map((v) => Math.min(FAR, Math.max(LEAST, Math.round(v)))) as Point;
  const at = exact.at.map((v, i) => Math.round(v + (exact.size[i]! - size[i]!) / 2)) as Point;
  // 本来就在照片里的，别被四舍五入推出去半个点。
  if (table.tilt === 0 && !table.quad) for (const i of [0, 1] as const) {
    const long = table.all.size[i];
    if (exact.at[i]! > -0.01 && exact.at[i]! + exact.size[i]! < long + 0.01) at[i] = Math.max(0, Math.min(long - size[i], at[i]));
  }
  const box: Box = { ...exact, size, at: at.map((v) => Math.max(-FAR, Math.min(FAR, v)) + 0) as Point };
  const fits = full ? code.insideOf(table.canvas, box) as Box | null : box;
  return fits ? plainer(table, fits) : undefined;
}
/** 框和整张一样、没歪没拉正的，等于没有框。 */
export function plainer({ canvas }: Pick<Table, 'canvas'>, box: Box): Box | null {
  const { at, size, tilt, quad } = box;
  return !quad && tilt === 0 && at[0] === 0 && at[1] === 0 && size[0] === canvas.w && size[1] === canvas.h ? null : box;
}

/* ---- 手 ---- */

/** 把手抓得住多远：线往外、往里。手指按着看不准，两边都让一截；框小了里面让得少，多留给挪。 */
const REACH = { touch: { out: 48, near: 30, in: 22 }, mouse: { out: 14, near: 14, in: 10 } };
/** 按在 `at` 抓的是哪一个：左右、上下各是哪一边（-1、0、1），没抓着是 `null`。角比边先认；框小得两边都够得着，抓近的那边。都是屏幕上的点。 */
export function gripAt([x, y]: Point, [l, t, r, b]: Bounds, touch: boolean): readonly [number, number] | null {
  const reach = REACH[touch ? 'touch' : 'mouse'];
  const inner = Math.min(reach.in, Math.max(8, Math.min(r - l, b - t) / 4));
  const outer = Math.max(reach.near, reach.out - inner);
  const side = (v: number, from: number, to: number): number | null => {
    const [low, high] = [v >= from - outer && v <= from + inner, v >= to - inner && v <= to + outer];
    if (low && high) return v - from < to - v ? -1 : 1;
    return low ? -1 : high ? 1 : v > from && v < to ? 0 : null;
  };
  const [across, down] = [side(x, l, r), side(y, t, b)];
  return across === null || down === null || (across === 0 && down === 0) ? null : [across, down];
}

/** 拖着时停在哪：不比起手时更露。`inside` 容得下一条边那么多的零头，照它停会停过头一两个点。 */
function closed(code: Code, table: Table, from: Bounds): (rect: Bounds) => boolean {
  const open = (rect: Bounds): number => 1 - code.overlapOf(table.canvas, boxOf(table, rect)) / (wide(rect) * tall(rect));
  const least = open(from) + 1e-6;
  return (rect) => open(rect) <= least;
}
/** 往 1 找，最多能走到几成还成立（0 成立）。 */
function most(holds: (part: number) => boolean): number {
  let [low, high] = [0, 1];
  for (let i = 0; i < HALVES; i++) {
    const part = (low + high) / 2;
    if (holds(part)) low = part;
    else high = part;
  }
  return low;
}

export interface Pulling {
  /** 锁着的宽比高；`null` 随便拖。 */
  ratio: number | null;
  /** 离照片边这么近就停在边上，再往外才是扩边。 */
  stick: number;
  /** 最小多大。 */
  least: number;
  /** 正中不动，两边一起。 */
  middle?: boolean;
}
/** 拖角、拖边。`hand`：抓的是左右、上下哪一边（-1、0、1）。`by`：手走了多少。 */
export function pull(code: Code, table: Table, from: Bounds, hand: readonly [number, number], by: Point, { ratio, stick, least, middle: twice = false }: Pulling): Bounds {
  const [hx, hy] = hand;
  const [d0, d1] = twice ? [by[0] * 2, by[1] * 2] : by;
  const [w0, h0] = [wide(from), tall(from)];
  const full = inside(code, table, from);
  const ok = closed(code, table, from);
  /** 抓着的那一头动，对面钉住；没抓的那一向、`twice` 的照正中。 */
  const sized = (w: number, h: number): Bounds => {
    const [x, y] = middle(from);
    const left = twice || hx === 0 ? x - w / 2 : hx < 0 ? from[2] - w : from[0];
    const top = twice || hy === 0 ? y - h / 2 : hy < 0 ? from[3] - h : from[1];
    return [left, top, left + w, top + h];
  };
  if (ratio) {
    const w1 = hx || !hy ? w0 : h0 * ratio;
    const [short, long] = [Math.min(w1, w1 / ratio), Math.max(w1, w1 / ratio)];
    const wanted = hx && hy ? 1 + (d0 * hx * w0 + d1 * hy * h0) / (w0 * w0 + h0 * h0) : hx ? 1 + (d0 * hx) / w0 : 1 + (d1 * hy) / h0;
    const k = Math.max(least / short, Math.min(wanted, FAR / long));
    const at = (one: number): Bounds => sized(w1 * one, (w1 * one) / ratio);
    if (!full || k <= 1 || !ok(at(1)) || ok(at(k))) return at(k);
    const stop = 1 + (k - 1) * most((part) => ok(at(1 + (k - 1) * part)));
    return at((k - stop) * long < stick ? stop : k);
  }
  const photo = boundsOf(table.photo);
  const straight = table.tilt === 0 && !table.quad;
  let rect: Bounds = [...from];
  for (const [side, axis, move] of [[hx, 0, d0], [hy, 1, d1]] as const) {
    if (!side) continue;
    const along = axis ? h0 : w0;
    const next = Math.min(FAR, Math.max(least, along + side * move));
    const now = rect;
    const put = (long: number): Bounds => {
      const made = axis ? sized(wide(now), long) : sized(long, tall(now));
      const out: Bounds = [...now];
      out[axis] = made[axis];
      out[axis + 2] = made[axis + 2]!;
      return out;
    };
    rect = put(next);
    // 正着的：靠近照片的边就停在边上，从里往外、从外往里都是。歪着的边对不齐，只管别露空。
    const edge = side < 0 ? axis : axis + 2;
    if (straight && !twice && Math.abs(rect[edge]! - photo[edge]!) < stick) {
      const long = Math.abs(photo[edge]! - from[side < 0 ? axis + 2 : axis]!);
      if (long >= least) rect = put(long);
    } else if (full && ok(now) && !ok(rect)) {
      const stop = along + (next - along) * most((part) => ok(put(along + (next - along) * part)));
      if (Math.abs(next - stop) < stick * (twice ? 2 : 1)) rect = put(stop);
    }
  }
  return rect;
}

/** 按住框里拖：照片跟着手走，框不动。原来没露空的，挪到头就停。回答框挪到了台面的哪儿。 */
export function slide(code: Code, table: Table, from: Bounds, by: Point): Bounds {
  const at = (x: number, y: number): Bounds => [from[0] + x, from[1] + y, from[2] + x, from[3] + y];
  const all = at(-by[0], -by[1]);
  const ok = closed(code, table, from);
  if (!inside(code, table, from) || ok(all)) return all;
  // 照着照片自己的两个方向各走各的：贴着一条边还能沿着它滑。
  const [a, b, , d, e] = table.on as number[];
  const u = a! * -by[0] + d! * -by[1];
  const v = b! * -by[0] + e! * -by[1];
  const go = (p: number, q: number): Bounds => at(a! * p + b! * q, d! * p + e! * q);
  const first = u * most((part) => ok(go(u * part, 0)));
  return go(first, v * most((part) => ok(go(first, v * part))));
}

/** 左上角钉着，改宽改高；原来没露空的，大到照片边上为止。 */
export function grown(code: Code, table: Table, from: Bounds, w: number, h: number): Bounds {
  const to = (part: number): Bounds => [from[0], from[1], from[2] + (w - wide(from)) * part, from[3] + (h - tall(from)) * part];
  const ok = (rect: Bounds): boolean => closed(code, table, from)(rect) && inside(code, table, rect); // 细长的框大起来，成数没多，露的可不止一条边
  return !inside(code, table, from) || ok(to(1)) ? to(1) : to(most((part) => ok(to(part))));
}

/** 四周一样颜色的几行几列各有多少：[左, 上, 右, 下]。`at` 问一点的四个数。整张一个颜色的是 `null`。 */
export function blank(at: (x: number, y: number) => readonly number[], w: number, h: number): Bounds | null {
  const corners = [at(0, 0), at(w - 1, 0), at(0, h - 1), at(w - 1, h - 1)];
  // 四个角里去掉最大最小的再平均：有一个角上压着东西也认得出底色。
  const ground = [0, 1, 2, 3].map((i) => corners.map((one) => one[i]!).sort((a, b) => a - b).slice(1, 3).reduce((a, b) => a + b, 0) / 2);
  const off = (one: readonly number[]): boolean => (ground[3]! < 8 ? one[3]! > 8 : one.some((v, i) => Math.abs(v - ground[i]!) > 30));
  const empty = (long: number, of: (i: number) => readonly number[]): boolean => {
    const step = Math.max(1, Math.floor(long / 600));
    let [all, bad] = [0, 0];
    for (let i = 0; i < long; i += step) {
      all += 1;
      if (off(of(i))) bad += 1;
    }
    return bad <= all * 0.004;
  };
  const count = (most: number, long: number, of: (line: number, i: number) => readonly number[]): number => {
    let line = 0;
    while (line < most && empty(long, (i) => of(line, i))) line += 1;
    return line;
  };
  const top = count(h - 1, w, (line, i) => at(i, line));
  if (top >= h - 1) return null;
  const bottom = count(h - top - 1, w, (line, i) => at(i, h - 1 - line));
  const left = count(w - 1, h - top - bottom, (line, i) => at(line, top + i));
  const right = count(w - left - 1, h - top - bottom, (line, i) => at(w - 1 - line, top + i));
  return [left, top, right, bottom];
}

/** 正中不动，换成这个比例：只往小里收。原来没露空的，收完也不露。 */
export function shaped(code: Code, canvas: Paper, box: Box, ratio: number): Box | null {
  const [w, h] = box.size;
  const size = (w / h > ratio ? [Math.round(h * ratio), h] : [w, Math.round(w / ratio)]) as Point;
  if (Math.min(...size) < LEAST) return null;
  const next: Box = { ...box, size, at: box.at.map((v, i) => Math.floor(v + (box.size[i]! - size[i]!) / 2)) as Point };
  return code.bareOf(canvas, box) === 0 ? code.insideOf(canvas, next) : next;
}

/** 成品要正好 `w × h`：在不比框大的整数里找一对，照宽缩放以后高也正好。找不到就用原来的。 */
export function exact([w, h]: Point, out: Point): Point {
  for (let x = Math.floor(w); x > Math.max(LEAST, w - 80); x--) {
    const y = Math.round((x * out[1]) / out[0]);
    if (y <= h && Math.round((y * out[0]) / x) === out[1]) return [x, y];
  }
  return [w, h];
}

/* ---- 四边 ---- */

export type Sides = [top: number, right: number, bottom: number, left: number];
/** 记着的哪一边，现在看着在上、右、下、左哪一边：拿四个认得出的数去问。 */
function places(code: Code, pose: Pose): number[] {
  const { w, h, shot: [x, y, sw, sh] } = code.planeOf({ w: 100, h: 100 }, { pad: [1, 2, 3, 4], ...(pose ? { pose } : {}) });
  return [y, w - x - sw, h - y - sh, x].map((v) => Math.round(v) - 1);
}
export const padSeen = (code: Code, pad: PictureFrame['pad'], pose: Pose): Sides => places(code, pose).map((i) => pad?.[i] ?? 0) as Sides;
/** 都是 0 的不记。 */
export function padKept(code: Code, seen: Sides, pose: Pose): Sides | null {
  const out: Sides = [0, 0, 0, 0];
  places(code, pose).forEach((i, k) => { out[i] = Math.min(FAR, Math.max(0, Math.round(seen[k]!))); });
  return out.some((v) => v > 0) ? out : null;
}
/** 框连着四边。 */
export const padded = ([l, t, r, b]: Bounds, [top, right, bottom, left]: Sides): Bounds => [l - left, t - top, r + right, b + bottom];
