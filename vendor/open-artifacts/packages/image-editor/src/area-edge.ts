// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 圈着的一块，按住边线拖。只有数，不认页面：页面、后台线程跑的是同一份。算法和手感的数照定下的样子。
 *
 * 坐标都是格子（lib/image/area.mjs），`z`＝一格是屏幕上几点。真的东西一直是蒙版；线从蒙版描出来，有向：选中的一侧在左手边，外圈和洞同一套规矩。
 *
 * 拖一下：
 * 1. A＝线上离手指最近的那一点。手走多少 A 走多少（起步的 5 点在后面 15 点里补回来，见 eased）。
 * 2. 沿线离 A 有 d 远的点跟着走 w＝3t² − 2t³，t＝1 − d/R；R＝max(30, 1.7 × 拖了多远) × 宽窄，最多到这一圈的三分之一。
 *    远近沿着匀过的线量（毛边来回拐的不算进去）。每一下都从按下时的线重新算。
 * 3. 「新的那段走过去、老的那段走回来」合成一条闭合线，它在每一处绕了几圈＝要加几层（往里推是负的）。
 *    原来在里面是 1、外面是 0，加起来到 1 才是里面。推过对面去的是 −1，还是外面，翻不出一块；拉过别处的是 2，还是里面，不会挖出洞。
 * 4. 只重算扫过的那一片和老线压着的那几格，别处原样。
 */
import type { PictureRoom as Room } from '@openartifactsai/runtime';
import { valueAt, type Mask } from './area-mask.ts';
import type { Point } from './sight.ts';

const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));

/** 手指离线多远算抓住（屏幕上的点）：线外 `out`、线内 `inn`，圈小时里面少让；影响多宽：最少 `least`、拖多远的 `times` 倍、最多一圈的 `most`。 */
export const REACH = { out: 30, inn: 22, slop: 5, catchUp: 15, least: 30, times: 1.7, most: 1 / 3 };
const ease = (t: number): number => t * t * (3 - 2 * t);

// ---- 描线 ----

/** 会长的一列整数。 */
class Growing {
  list = new Int32Array(1024);
  count = 0;
  push(value: number): void {
    if (this.count === this.list.length) {
      const wider = new Int32Array(this.count * 2);
      wider.set(this.list);
      this.list = wider;
    }
    this.list[this.count++] = value;
  }
}

/** 四个角（左上 1、右上 2、右下 4、左下 8）里哪几个选中 → 从哪条边进、哪条边出：0 上、1 右、2 下、3 左。 */
const LINKS: readonly (readonly (readonly [number, number])[])[] = [
  [], [[0, 3]], [[1, 0]], [[1, 3]], [[2, 1]], [[0, 3], [2, 1]], [[2, 0]], [[2, 3]],
  [[3, 2]], [[0, 2]], [[1, 0], [3, 2]], [[1, 2]], [[3, 1]], [[0, 1]], [[3, 0]], [],
];

/**
 * 沿着一半一半的地方一圈圈走。`grid` 四边都垫了一圈 0，`w` 是 4 的倍数；回答一圈圈的点，格子坐标，x、y 挨着放。
 * 只记线经过的边：一条边正好一进一出，另一半不是在左边、上边那一格里就是还没扫到，所以留着上一行和左边那一格的就接得上，不用整张的表。
 */
function walk(grid: Uint8Array, w: number, h: number): Float64Array[] {
  const starts = new Growing(); // 每一段从哪条边起：上下的边是 2 × 格子号，左右的加一
  const follow = new Growing(); // 接着是哪一段
  const above = new Int32Array(w); // 上一行每一格底边上的那一头：段号加一；出去的是正的，进来的是负的
  let left = 0;
  const meet = (one: number, other: number): void => {
    if (one > 0) follow.list[-other - 1] = one - 1;
    else follow.list[-one - 1] = other - 1;
  };
  const fours = new Uint32Array(grid.buffer, 0, grid.length >> 2); // 四格一起看：上下两行、连着后面那一格都一样的，没有线
  for (let y = 0; y < h - 1; y++) {
    let i = y * w;
    left = 0;
    let was = (grid[i] >> 7) | ((grid[i + w] >> 7) << 1);
    for (let x = 0; x < w - 1; x++, i++) {
      if ((x & 3) === 0 && (was === 0 || was === 3)) {
        const all = was ? 0x80808080 : 0;
        while (x < w - 4 && ((fours[i >> 2] & 0x80808080) >>> 0) === all && ((fours[(i + w) >> 2] & 0x80808080) >>> 0) === all && ((grid[i + 4] >> 7) | ((grid[i + w + 4] >> 7) << 1)) === was) {
          x += 4;
          i += 4;
        }
      }
      const now = (grid[i + 1] >> 7) | ((grid[i + w + 1] >> 7) << 1);
      const key = (was & 1) | ((now & 1) << 1) | ((now & 2) << 1) | ((was & 2) << 2);
      was = now;
      if (key === 0 || key === 15) continue;
      let right = 0;
      let below = 0;
      for (const [from, to] of LINKS[key]) {
        const n = starts.count;
        starts.push(from === 0 ? 2 * i : from === 1 ? 2 * (i + 1) + 1 : from === 2 ? 2 * (i + w) : 2 * i + 1);
        follow.push(-1);
        for (const [side, end] of [[from, n + 1], [to, -n - 1]]) {
          if (side === 0) meet(end, above[x]);
          else if (side === 3) meet(end, left);
          else if (side === 1) right = end;
          else below = end;
        }
      }
      left = right;
      above[x] = below;
    }
  }
  const all: Float64Array[] = [];
  for (let first = 0; first < starts.count; first++) {
    if (follow.list[first] < 0) continue;
    let count = 0;
    for (let k = first; ;) {
      count++;
      k = follow.list[k];
      if (k === first) break;
    }
    const points = new Float64Array(count * 2);
    for (let k = first, n = 0; n < count; n++) {
      const edge = starts.list[k];
      const i = edge >> 1;
      const down = edge & 1;
      const part = (127.5 - grid[i]) / (grid[down ? i + w : i + 1] - grid[i]);
      const x = i % w;
      const y = (i / w) | 0;
      points[n * 2] = down ? x : x + part;
      points[n * 2 + 1] = down ? y + part : y;
      const next = follow.list[k];
      follow.list[k] = -1;
      k = next;
    }
    all.push(points);
  }
  return all;
}

const wholeFours = (n: number): number => (n + 3) & ~3;
const known = new WeakMap<Mask, readonly Float32Array[]>();
/** 一张蒙版的每一圈，x、y 挨着放，一个点都不抽，从长到短。同一张只描一次。 */
export function linesOf(mask: Mask): readonly Float32Array[] {
  if (!mask.w) return [];
  const had = known.get(mask);
  if (had) return had;
  const w = wholeFours(mask.w + 2);
  const grid = new Uint8Array(w * (mask.h + 2));
  for (let y = 0; y < mask.h; y++) grid.set(mask.data.subarray(y * mask.w, (y + 1) * mask.w), (y + 1) * w + 1);
  const all = walk(grid, w, mask.h + 2).map((points) => {
    const line = new Float32Array(points.length);
    for (let i = 0; i < points.length; i += 2) {
      line[i] = points[i] + mask.at[0] - 0.5;
      line[i + 1] = points[i + 1] + mask.at[1] - 0.5;
    }
    return line;
  }).sort((a, b) => b.length - a.length);
  known.set(mask, all);
  return all;
}
/** 后台线程已经描好的，放进来，不再描一遍。 */
export const keepLines = (mask: Mask, lines: readonly Float32Array[]): void => void known.set(mask, lines);

/** 画的时候用的：抽稀到差不出 `eps` 格。 */
export function thinned(line: Float32Array, eps: number): Point[] {
  const n = line.length >> 1;
  const out: Point[] = [];
  const keep = new Uint8Array(n);
  if (n < 6) keep.fill(1);
  else {
    const half = n >> 1;
    const left = [0, half, half, n - 1];
    keep[0] = keep[half] = keep[n - 1] = 1;
    while (left.length > 0) {
      const b = left.pop()!;
      const a = left.pop()!;
      const x = line[a * 2];
      const y = line[a * 2 + 1];
      const dx = line[b * 2] - x;
      const dy = line[b * 2 + 1] - y;
      const long = Math.hypot(dx, dy);
      let most = eps;
      let at = -1;
      for (let i = a + 1; i < b; i++) {
        const u = line[i * 2] - x;
        const v = line[i * 2 + 1] - y;
        const off = long < 1e-6 ? Math.hypot(u, v) : Math.abs(u * dy - v * dx) / long;
        if (off > most) {
          most = off;
          at = i;
        }
      }
      if (at > 0) {
        keep[at] = 1;
        left.push(a, at, at, b);
      }
    }
  }
  for (let i = 0; i < n; i++) if (keep[i]) out.push([line[i * 2], line[i * 2 + 1]]);
  return out;
}

// ---- 抓 ----

export interface Hit {
  line: Float32Array;
  /** 第几点到下一点之间，离这一点多远（0～1）。 */
  i: number;
  u: number;
  /** 线上那一点。 */
  at: Point;
  /** 离多远，屏幕上的点。 */
  d: number;
}
/** 手指在 `p`：抓没抓住边。太碎的小圈（总长不到 24 点）让给大的。 */
export function grab(mask: Mask, p: Point, z: number, reach: { out: number; inn: number } = REACH): Hit | null {
  const all = linesOf(mask);
  let best = null as Hit | null;
  for (const small of [false, true]) {
    for (const line of all) {
      if (line.length * 0.4 * z < 24 !== small) continue;
      for (let i = 0, n = line.length; i < n; i += 2) {
        const j = i + 2 === n ? 0 : i + 2;
        const ax = line[i];
        const ay = line[i + 1];
        const dx = line[j] - ax;
        const dy = line[j + 1] - ay;
        const u = clamp(((p[0] - ax) * dx + (p[1] - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
        const x = ax + dx * u;
        const y = ay + dy * u;
        const d = (p[0] - x) ** 2 + (p[1] - y) ** 2;
        if (!best || d < best.d) best = { line, i: i >> 1, u, at: [x, y], d };
      }
    }
    if (best) break;
  }
  if (!best) return null;
  best.d = Math.sqrt(best.d) * z;
  const inside = valueAt(mask, Math.floor(p[0]), Math.floor(p[1])) > 127;
  let [left, top, right, bottom] = [1e9, 1e9, -1e9, -1e9];
  for (let i = 0; i < best.line.length; i += 2) {
    left = Math.min(left, best.line[i]);
    right = Math.max(right, best.line[i]);
    top = Math.min(top, best.line[i + 1]);
    bottom = Math.max(bottom, best.line[i + 1]);
  }
  const side = Math.min(right - left, bottom - top) * z;
  return best.d <= (inside ? Math.min(reach.inn, Math.max(8, side / 4)) : reach.out) ? best : null;
}

// ---- 拖 ----

/** 起步那 5 点不算，可是后面 15 点里补回来：不跳一下，走出 20 点以后 A 和手指差的就和按下时一样。`d` 是屏幕上的点。 */
export function eased([dx, dy]: Point): Point {
  const long = Math.hypot(dx, dy);
  const { slop, catchUp } = REACH;
  const k = long <= slop ? 0 : long < slop + catchUp ? ((long - slop) * (slop + catchUp)) / catchUp / long : 1;
  return [dx * k, dy * k];
}
const widthOf = (far: number, wide: number): number => Math.max(REACH.least, REACH.times * far) * wide;

/** 一格分几小行算盖住多少。 */
const ROWS = 4;
/** 每一小行上，线在哪儿穿过去（`x`），往上还是往下（`way`）。 */
interface Cuts { from: Int32Array; x: Float64Array; way: Int8Array }
class Crossings {
  row: number[] = [];
  x: number[] = [];
  way: number[] = [];
  private first: number;
  private last: number;
  constructor(first: number, last: number) {
    this.first = first;
    this.last = last;
  }
  add(ax: number, ay: number, bx: number, by: number): void {
    if (ay === by) return;
    const down = by > ay;
    const low = Math.max(this.first, Math.ceil((down ? ay : by) * ROWS - 0.5));
    const high = Math.min(this.last, Math.ceil((down ? by : ay) * ROWS - 0.5));
    for (let r = low; r < high; r++) {
      this.row.push(r - this.first);
      this.x.push(ax + (((r + 0.5) / ROWS - ay) / (by - ay)) * (bx - ax));
      this.way.push(down ? -1 : 1);
    }
  }
  sorted(): Cuts {
    const rows = this.last - this.first;
    const from = new Int32Array(rows + 1);
    for (const r of this.row) from[r + 1]++;
    for (let r = 0; r < rows; r++) from[r + 1] += from[r];
    const put = from.slice();
    const x = new Float64Array(this.x.length);
    const way = new Int8Array(this.x.length);
    for (let k = 0; k < this.x.length; k++) {
      const at = put[this.row[k]]++;
      x[at] = this.x[k];
      way[at] = this.way[k];
    }
    for (let r = 0; r < rows; r++) {
      for (let i = from[r] + 1; i < from[r + 1]; i++) {
        const [u, v] = [x[i], way[i]];
        let j = i - 1;
        for (; j >= from[r] && x[j] > u; j--) {
          x[j + 1] = x[j];
          way[j + 1] = way[j];
        }
        x[j + 1] = u;
        way[j + 1] = v;
      }
    }
    return { from, x, way };
  }
}

/** 按下时算好的：从 A 起头、够密的一圈，每一点离 A 沿线多远，每一小行上线穿过哪儿。 */
export interface Tug {
  mask: Mask;
  z: number;
  room: Room;
  x: number[];
  y: number[];
  n: number;
  far: Float64Array;
  /** 一圈多长。 */
  all: number;
  cuts: Cuts & { first: number };
  line: Float32Array;
  at: Point;
}
export function begin(mask: Mask, hit: Hit, z: number, room: Room): Tug {
  const { line } = hit;
  const points = line.length >> 1;
  const most = 2 / z;
  const x = [hit.at[0]];
  const y = [hit.at[1]];
  const between = (bx: number, by: number): void => {
    const ax = x[x.length - 1];
    const ay = y[y.length - 1];
    const parts = Math.ceil(Math.hypot(bx - ax, by - ay) / most);
    for (let q = 1; q < parts; q++) {
      x.push(ax + ((bx - ax) * q) / parts);
      y.push(ay + ((by - ay) * q) / parts);
    }
  };
  for (let k = 0; k < points; k++) {
    const j = (hit.i + 1 + k) % points;
    between(line[j * 2], line[j * 2 + 1]);
    x.push(line[j * 2]);
    y.push(line[j * 2 + 1]);
  }
  between(x[0], y[0]);
  const n = x.length;
  let raw = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    raw += Math.hypot(x[j] - x[i], y[j] - y[i]);
  }
  // 匀两遍（前后各 8 个屏幕点），只拿来量远近
  const half = Math.max(1, Math.min(Math.round((8 / z / raw) * n), Math.floor(n / 12)));
  const smooth = (from: ArrayLike<number>): Float64Array => {
    const out = new Float64Array(n);
    let sum = 0;
    for (let i = -half; i <= half; i++) sum += from[(i + n) % n];
    for (let i = 0; i < n; i++) {
      out[i] = sum / (2 * half + 1);
      sum += from[(i + half + 1) % n] - from[(i - half + n) % n];
    }
    return out;
  };
  const sx = smooth(smooth(x));
  const sy = smooth(smooth(y));
  const far = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    far[i + 1] = far[i] + Math.hypot(sx[j] - sx[i], sy[j] - sy[i]);
  }
  const first = mask.at[1] * ROWS;
  const crossings = new Crossings(first, (mask.at[1] + mask.h) * ROWS);
  for (const one of linesOf(mask)) {
    for (let i = 0; i < one.length; i += 2) {
      const j = i + 2 === one.length ? 0 : i + 2;
      crossings.add(one[i], one[i + 1], one[j], one[j + 1]);
    }
  }
  return { mask, z, room, x, y, n, far, all: far[n], cuts: { first, ...crossings.sorted() }, line, at: hit.at };
}

/** 还没拖：一拖会跟着走的是哪一段。鼠标到了线边上先把它描粗。 */
export function near({ x, y, n, far, all, z }: Tug, wide = 1): Point[] {
  const reach = Math.min(widthOf(0, wide) / z, all * REACH.most);
  let back = 0;
  let on = 0;
  while (on < n - 1 && far[on + 1] < reach) on++;
  while (-back < n - on - 1 && all - far[n + back - 1] < reach) back--;
  const out: Point[] = [];
  for (let k = back; k <= on; k++) out.push([x[(k + n) % n], y[(k + n) % n]]);
  return out;
}

export interface Pulled {
  /** 扫过那一片的新蒙版。 */
  patch: Mask;
  /** 跟着走的那段现在在哪，跟了几成；它是第 `a` 点（负的，倒着数）到第 `b` 点。 */
  x: Float64Array;
  y: Float64Array;
  a: number;
  b: number;
  /** A 现在在哪。 */
  tip: Point;
}
/** 手走了 `d` 格（已经 eased 过）。没动是 null。 */
export function pull({ mask, z, room, x, y, n, far, all, cuts }: Tug, d: Point, wide = 1): Pulled | null {
  const [left, top, right, bottom] = room;
  const tip: Point = [clamp(x[0] + d[0], left, right), clamp(y[0] + d[1], top, bottom)];
  const dx = tip[0] - x[0];
  const dy = tip[1] - y[0];
  const moved = Math.hypot(dx, dy);
  const reach = Math.min(widthOf(moved * z, wide) / z, all * REACH.most);
  if (moved * z < 0.25) return null;
  let b = 1;
  let a = 0;
  while (b < n && far[b] < reach) b++;
  while (-a < n - b - 1 && all - far[n + a - 1] < reach) a--;
  a = Math.max(a - 1, b - n); // 从 a 到 b，两头不动
  const len = b - a + 1;
  const mx = new Float64Array(len);
  const my = new Float64Array(len);
  const share = new Float64Array(len);
  let [x0, y0, x1, y1] = [1e9, 1e9, -1e9, -1e9];
  const see = (u: number, v: number): void => {
    if (u < x0) x0 = u;
    if (u > x1) x1 = u;
    if (v < y0) y0 = v;
    if (v > y1) y1 = v;
  };
  for (let k = 0; k < len; k++) {
    const j = (a + k + n) % n;
    const t = 1 - (a + k < 0 ? all - far[j] : far[j]) / reach;
    const w = (share[k] = t > 0 ? ease(Math.min(1, t)) : 0);
    mx[k] = w ? clamp(x[j] + dx * w, left, right) : x[j];
    my[k] = w ? clamp(y[j] + dy * w, top, bottom) : y[j];
    see(x[j], y[j]);
    see(mx[k], my[k]);
  }
  x0 = Math.max(left, Math.floor(x0) - 3);
  y0 = Math.max(top, Math.floor(y0) - 3);
  x1 = Math.min(right, Math.ceil(x1) + 3);
  y1 = Math.min(bottom, Math.ceil(y1) + 3);
  const pw = x1 - x0;
  const ph = y1 - y0;
  const first = y0 * ROWS;
  const last = y1 * ROWS;
  const crossings = new Crossings(first, last);
  for (let k = 0; k + 1 < len; k++) {
    const i = (a + k + n) % n;
    const j = (i + 1) % n;
    if (!share[k] && !share[k + 1]) continue;
    crossings.add(mx[k], my[k], mx[k + 1], my[k + 1]);
    crossings.add(x[j], y[j], x[i], y[i]);
  }
  const swept = crossings.sorted();
  const cover = new Float32Array(pw * ph);
  const hot = new Uint8Array(pw * ph); // 要重算的格子
  // 老线压着的那几格：过渡是半明半暗的，不重算会留一道缝
  for (let k = 0; k < len; k++) {
    if (share[k] * moved < 0.25) continue;
    const j = (a + k + n) % n;
    const u = Math.floor(x[j]) - x0;
    const v = Math.floor(y[j]) - y0;
    for (let q = Math.max(0, v - 1); q <= Math.min(ph - 1, v + 1); q++) {
      for (let p = Math.max(0, u - 1); p <= Math.min(pw - 1, u + 1); p++) hot[q * pw + p] = 1;
    }
  }
  const rows = cuts.from.length - 1;
  for (let r = 0; r < last - first; r++) {
    const row = ((r / ROWS) | 0) * pw;
    const old = r + first - cuts.first;
    const has = old >= 0 && old < rows;
    let i = has ? cuts.from[old] : 0;
    let j = swept.from[r];
    const oldEnd = has ? cuts.from[old + 1] : 0;
    const newEnd = swept.from[r + 1];
    let was = 0;
    let more = 0;
    let at = -1e9;
    while (i < oldEnd || j < newEnd) {
      const takeOld = j >= newEnd || (i < oldEnd && cuts.x[i] <= swept.x[j]);
      const next = takeOld ? cuts.x[i] : swept.x[j];
      if (next > at) {
        const start = Math.max(0, at - x0);
        const end = Math.min(pw, next - x0);
        if (end > start) {
          const f = Math.floor(start);
          const c = Math.ceil(end);
          if (was + more >= 1) {
            if (c - f === 1) cover[row + f] += end - start;
            else {
              cover[row + f] += f + 1 - start;
              for (let p = f + 1; p < c - 1; p++) cover[row + p] += 1;
              cover[row + c - 1] += end - c + 1;
            }
          }
          if (more) for (let p = f; p < c; p++) hot[row + p] = 1;
        }
        at = next;
      }
      if (takeOld) was += cuts.way[i++];
      else more += swept.way[j++];
    }
  }
  const data = new Uint8Array(pw * ph);
  for (let v = 0; v < ph; v++) {
    const row = v + y0 - mask.at[1];
    const inRow = row >= 0 && row < mask.h;
    const base = row * mask.w - mask.at[0];
    for (let u = 0, k = v * pw; u < pw; u++, k++) {
      data[k] = hot[k] ? Math.min(255, Math.round((cover[k] / ROWS) * 255)) : inRow && u + x0 >= mask.at[0] && u + x0 < mask.at[0] + mask.w ? mask.data[base + u + x0] : 0;
    }
  }
  return { patch: { at: [x0, y0], w: pw, h: ph, data }, x: mx, y: my, a, b, tip };
}

/** 松手：那一片换进去，别处原样。 */
export function bake(mask: Mask, patch: Mask): Mask {
  const x0 = Math.min(mask.at[0], patch.at[0]);
  const y0 = Math.min(mask.at[1], patch.at[1]);
  const w = Math.max(mask.at[0] + mask.w, patch.at[0] + patch.w) - x0;
  const h = Math.max(mask.at[1] + mask.h, patch.at[1] + patch.h) - y0;
  const data = new Uint8Array(w * h);
  for (const one of [mask, patch]) {
    for (let y = 0; y < one.h; y++) data.set(one.data.subarray(y * one.w, (y + 1) * one.w), (y + one.at[1] - y0) * w + one.at[0] - x0);
  }
  return { at: [x0, y0], w, h, data };
}

// ---- 拖着时画什么 ----

/**
 * 此刻真的边上的线，一段一段的：`still` 没动的、`live` 跟着手走的。
 * 照这一刻算出来的蒙版挑，被并进去的、推没了的不画，所以松手以后线不会变。
 */
export function outline({ mask, x, y, n, z, line }: Tug, now: Pulled): { still: Point[][]; live: Point[][] } {
  const { patch } = now;
  const [left, top, right, bottom] = [patch.at[0], patch.at[1], patch.at[0] + patch.w, patch.at[1] + patch.h];
  const value = (u: number, v: number): number => (u >= left && v >= top && u < right && v < bottom ? patch.data[(v - top) * patch.w + u - left] : valueAt(mask, u, v));
  const onEdge = (u: number, v: number): boolean => {
    if (u < left - 1 || v < top - 1 || u > right + 1 || v > bottom + 1) return true;
    const [x0, y0, more] = z > 1 ? [Math.floor(u - 0.5), Math.floor(v - 0.5), 1] : [Math.floor(u) - 1, Math.floor(v) - 1, 2];
    let on = false;
    let off = false;
    for (let j = y0; j <= y0 + more; j++) {
      for (let i = x0; i <= x0 + more; i++) {
        if (value(i, j) > 127) on = true;
        else off = true;
      }
    }
    return on && off;
  };
  const step = 1 / z;
  const still: Point[][] = [];
  const live: Point[][] = [];
  const run = (into: Point[][], count: number, get: (k: number) => Point): void => {
    let one: Point[] | null = null;
    let [lx, ly] = [1e9, 1e9];
    for (let k = 0; k < count; k++) {
      const point = get(k);
      if (k > 0 && k < count - 1 && Math.hypot(point[0] - lx, point[1] - ly) < step) continue;
      [lx, ly] = point;
      if (!onEdge(...point)) one = null;
      else if (one) one.push(point);
      else into.push((one = [point]));
    }
  };
  run(live, now.x.length, (k) => [now.x[k], now.y[k]]);
  run(still, n - (now.b - now.a) + 1, (k) => [x[(now.b + k) % n], y[(now.b + k) % n]]);
  for (const other of linesOf(mask)) {
    if (other !== line) run(still, (other.length >> 1) + 1, (k) => [other[(k * 2) % other.length], other[((k * 2) % other.length) + 1]]);
  }
  return { still, live };
}

/** 压暗用的：眼前这一屏（`view`，格子）里选中的是哪儿，粗一点描一圈。 */
export function shade(mask: Mask, patch: Mask | null, view: Room, z: number): Point[][] {
  const step = Math.max(1, Math.floor(0.8 / z));
  const half = step >> 1;
  const x0 = Math.floor(view[0]);
  const y0 = Math.floor(view[1]);
  const wide = Math.ceil((view[2] - x0) / step) + 2;
  const w = wholeFours(wide);
  const h = Math.ceil((view[3] - y0) / step) + 2;
  const grid = new Uint8Array(w * h);
  for (const one of patch ? [mask, patch] : [mask]) {
    const from = Math.max(1, Math.ceil((one.at[0] - x0 - half) / step) + 1);
    const to = Math.min(wide - 2, Math.floor((one.at[0] + one.w - 1 - x0 - half) / step) + 1);
    const last = Math.min(h - 2, Math.floor((one.at[1] + one.h - 1 - y0 - half) / step) + 1);
    for (let v = Math.max(1, Math.ceil((one.at[1] - y0 - half) / step) + 1); v <= last; v++) {
      const row = ((v - 1) * step + half + y0 - one.at[1]) * one.w - one.at[0] + x0 + half;
      for (let u = from; u <= to; u++) grid[v * w + u] = one.data[row + (u - 1) * step];
    }
  }
  return walk(grid, w, h).map((points) => {
    const out: Point[] = [];
    for (let i = 0; i < points.length; i += 2) out.push([(points[i] - 1) * step + half + x0 + 0.5, (points[i + 1] - 1) * step + half + y0 + 0.5]);
    return out;
  });
}

// ---- 告诉人「边能拖」的短条 ----

/** `dir` 顺着线，`half` 半条多长（格）。 */
export interface Bar { at: Point; dir: Point; half: number }
/** 沿线隔一段放一条（长 26 点），挪到附近最平的地方；地界边上的那段尽量不放。 */
export function barsOf(mask: Mask, z: number, room: Room): Bar[] {
  const out: Bar[] = [];
  linesOf(mask).forEach((line, k) => {
    const n = line.length >> 1;
    const along = new Float64Array(n + 1);
    let all = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      along[i + 1] = all += Math.hypot(line[j * 2] - line[i * 2], line[j * 2 + 1] - line[i * 2 + 1]);
    }
    if (all * z < (k ? 200 : 60)) return;
    const many = clamp(Math.round((all * z) / 260), k ? 2 : 4, 60);
    const half = Math.min(13, (all * z) / many / 4) / z;
    const spot = (d: number): Point => {
      const at = ((d % all) + all) % all;
      let i = 0;
      let end = n;
      while (end - i > 1) {
        const c = (i + end) >> 1;
        if (along[c] <= at) i = c;
        else end = c;
      }
      const j = (i + 1) % n;
      const t = (at - along[i]) / (along[i + 1] - along[i] || 1);
      return [line[i * 2] + (line[j * 2] - line[i * 2]) * t, line[i * 2 + 1] + (line[j * 2 + 1] - line[i * 2 + 1]) * t];
    };
    for (let c = 0; c < many; c++) {
      let best: (Bar & { bad: number }) | null = null;
      for (let e = -10; e <= 10; e++) {
        const d = ((c + 0.5 + e * 0.04) * all) / many;
        const a = spot(d - half);
        const b = spot(d + half);
        const long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const dir: Point = [(b[0] - a[0]) / long, (b[1] - a[1]) / long];
        let off = 0;
        let sum = 0;
        for (let t = -6; t <= 6; t++) {
          const p = spot(d + (half * t) / 4);
          const v = (p[0] - a[0]) * dir[1] - (p[1] - a[1]) * dir[0];
          off = Math.max(off, Math.abs(v));
          if (Math.abs(t) <= 4) sum += v / 9;
        }
        const at: Point = [(a[0] + b[0]) / 2 + sum * dir[1], (a[1] + b[1]) / 2 - sum * dir[0]];
        const rim = at[0] < room[0] + 2 || at[1] < room[1] + 2 || at[0] > room[2] - 2 || at[1] > room[3] - 2;
        const bad = off * z * 2 + Math.abs(e) * 0.2 + (rim ? 6 : 0);
        if (!best || bad < best.bad) best = { bad, at, dir, half };
      }
      if (best && best.bad < 13) out.push({ at: best.at, dir: best.dir, half: best.half });
    }
  });
  return out;
}
