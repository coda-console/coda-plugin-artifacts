// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 「加一块」「减一块」点一下以后怎么合：只动连着点的那一处的一片，合完把两条边之间错开的几格补平。只有数，后台线程里跑。
 *
 * 1. 要变的格子 `D`：加是新的有、手上没有的，减是两边都有的（变得过 127 的才算）。
 * 2. 从 `D` 里取连着那一点的一片 `K`；比 `2t` 格还细的脖子不算连着。整片本来就细的（项圈），照直接连着的算。
 * 3. `K` 和它外头两格软边照直合。两张蒙版的边总差几格，这样合完常顺着边留一条细边（减）、一条细缝（加）。
 * 4. 所以再补一步灰度的：减「开」一次，加「闭」一次，半径 `t`。只换离 `K` 不到 `3t` 格的，加的还要离手上原来的也不到 `3t` 格。
 *
 * 别的格子一个字节不变。`t` 按格子的长边定，见 {@link thinOf}。能圈到的地方以外不算数：贴着照片的边不会被当成细的收掉。
 */
import type { PictureRoom as Room } from '@openartifactsai/runtime';
import { boxOf, holds, lay, sizeOf, spanOf, trim, type Mask } from './area-mask.ts';
import type { Point } from './sight.ts';

/** 多细算细：长边每 400 格一格。 */
export const thinOf = (long: number): number => Math.ceil(long / 400);
/** 减的时候，和手上的重叠到这么多就不是「其中一块」了。 */
const MOST = 0.45;
/** 软边几格。 */
const SOFT = 2;

const clip = ([l, t, r, b]: Room, by: number, room: Room): Room => [Math.max(room[0], l - by), Math.max(room[1], t - by), Math.min(room[2], r + by), Math.min(room[3], b + by)];
const wideOf = (box: Room): boolean => box[2] > box[0] && box[3] > box[1];

/* ---- 一格一位的图：三十二格一起办 ---- */

interface Bits { w: number; h: number; row: number; data: Uint32Array }
const blank = (w: number, h: number): Bits => {
  const row = (w + 31) >> 5;
  return { w, h, row, data: new Uint32Array(row * h) };
};
const has = ({ row, data }: Bits, x: number, y: number): boolean => ((data[y * row + (x >> 5)]! >>> (x & 31)) & 1) === 1;
function each(a: Bits, b: Bits, how: (one: number, two: number) => number): Bits {
  const out = blank(a.w, a.h);
  for (let i = 0; i < out.data.length; i++) out.data[i] = how(a.data[i]!, b.data[i]!);
  return out;
}
/** 往四周扩 `by` 格，方的。图外头不算数。扩过几格的，最多再错开那么多加一格叠上去：再多，贴着图边的会空出来。 */
function wider(from: Bits, by: number): Bits {
  const { w, h, row } = from;
  const last = w & 31 ? 2 ** (w & 31) - 1 : -1;
  let now = from.data;
  let next: Uint32Array = new Uint32Array(now.length);
  let spare: Uint32Array | null = null;
  const turn = (): void => {
    const free = now === from.data ? spare ?? new Uint32Array(now.length) : now;
    [now, next, spare] = [next, free, null];
  };
  for (let had = 0; had < by;) {
    const step = Math.min(had + 1, by - had, 31);
    const rest = 32 - step;
    for (let y = 0, i = 0; y < h; y++) {
      let before = 0;
      let word = now[i]!;
      for (const end = i + row; i < end; i++) {
        const after = i + 1 < end ? now[i + 1]! : 0;
        next[i] = word | (word << step) | (before >>> rest) | (word >>> step) | (after << rest);
        before = word;
        word = after;
      }
      next[i - 1]! &= last;
    }
    turn();
    had += step;
  }
  for (let had = 0; had < by;) {
    const step = Math.min(had + 1, by - had);
    const skip = step * row;
    for (let i = 0; i < next.length; i++) next[i] = now[i]! | (i >= skip ? now[i - skip]! : 0) | (i + skip < next.length ? now[i + skip]! : 0);
    turn();
    had += step;
  }
  return { w, h, row, data: now };
}
function not(from: Bits): Bits {
  const { w, h, row } = from;
  const out = blank(w, h);
  for (let i = 0; i < out.data.length; i++) out.data[i] = ~from.data[i]!;
  if (w & 31) for (let i = row - 1; i < out.data.length; i += row) out.data[i]! &= 2 ** (w & 31) - 1;
  return out;
}

/** 离 `at` 最近的一格，方圆 `near` 格里找；没有是 `null`。 */
function nearest(bits: Bits, [x, y]: Point, near: number): Point | null {
  let best = Infinity;
  let found: Point | null = null;
  for (let v = Math.max(0, y - near); v <= Math.min(bits.h - 1, y + near); v++) {
    for (let u = Math.max(0, x - near); u <= Math.min(bits.w - 1, x + near); u++) {
      const far = (u - x) ** 2 + (v - y) ** 2;
      if (far < best && has(bits, u, v)) [best, found] = [far, [u, v]];
    }
  }
  return found;
}
/** 连着 `from` 的一片，斜着碰也算：一段一段地找。 */
function pieceOf(bits: Bits, from: Point): Bits {
  const { w, h, row, data } = bits;
  const out = blank(w, h);
  /** 从 `x` 起头一格是（不是）的在哪。 */
  const seek = (y: number, x: number, on: boolean): number => {
    for (let k = x >> 5, skip = -1 << (x & 31); k < row; k++, skip = -1) {
      const word = (on ? data[y * row + k]! : ~data[y * row + k]!) & skip;
      if (word) return Math.min(w, k * 32 + 31 - Math.clz32(word & -word));
    }
    return w;
  };
  const startOf = (y: number, x: number): number => {
    let k = x >> 5;
    for (let keep = -1 >>> (31 - (x & 31)); k >= 0; k--, keep = -1) {
      const word = ~data[y * row + k]! & keep;
      if (word) return k * 32 + 32 - Math.clz32(word);
    }
    return 0;
  };
  const line: number[] = [];
  /** 这一行里碰着 `[left, right)` 的几段都收进来。 */
  const take = (y: number, left: number, right: number): void => {
    if (y < 0 || y >= h) return;
    for (let x = seek(y, Math.max(0, left), true); x < Math.min(w, right);) {
      const end = seek(y, x, false);
      if (!has(out, x, y)) {
        const start = startOf(y, x);
        for (let k = start >> 5; k <= (end - 1) >> 5; k++) {
          const low = k === start >> 5 ? -1 << (start & 31) : -1;
          const high = k === (end - 1) >> 5 ? -1 >>> (31 - ((end - 1) & 31)) : -1;
          out.data[y * row + k]! |= low & high;
        }
        line.push(y, start, end);
      }
      if (end >= w) break;
      x = seek(y, end, true);
    }
  };
  take(from[1], from[0], from[0] + 1);
  while (line.length > 0) {
    const [y, start, end] = line.splice(-3) as [number, number, number];
    take(y - 1, start - 1, end + 1);
    take(y + 1, start - 1, end + 1);
  }
  return out;
}

/* ---- 灰度的开、闭 ---- */

/** 一行（列）里每一格换成左右各 `r` 格里最大（小）的，图外头不算数：切成一截截，每截从两头各攒一遍，再拼。 */
function sweep(from: Uint8Array, to: Uint8Array, start: number, step: number, n: number, r: number, max: boolean, fore: Uint8Array, aft: Uint8Array): void {
  const wide = 2 * r + 1;
  const all = n + 2 * r;
  const flip = max ? 0 : 255; // 找最小的：反过来找最大的
  fore.fill(0, 0, r);
  fore.fill(0, n + r, all);
  for (let i = r, at = start; i < n + r; i++, at += step) fore[i] = from[at]! ^ flip;
  for (let a = 0; a < all; a += wide) {
    const b = Math.min(all, a + wide);
    let most = 0;
    for (let i = b - 1; i >= a; i--) aft[i] = most = fore[i]! > most ? fore[i]! : most;
    most = 0;
    for (let i = a; i < b; i++) fore[i] = most = fore[i]! > most ? fore[i]! : most;
  }
  for (let i = 0, at = start; i < n; i++, at += step) to[at] = (aft[i]! > fore[i + 2 * r]! ? aft[i]! : fore[i + 2 * r]!) ^ flip;
}
/** 就地：`shut` 先最大再最小（闭），不然先最小再最大（开）。 */
function smooth({ w, h, data }: Mask, r: number, shut: boolean): void {
  const other = new Uint8Array(data.length);
  const [fore, aft] = [new Uint8Array(Math.max(w, h) + 2 * r), new Uint8Array(Math.max(w, h) + 2 * r)];
  for (const max of [shut, !shut]) {
    for (let y = 0; y < h; y++) sweep(data, other, y * w, 1, w, r, max, fore, aft);
    for (let x = 0; x < w; x++) sweep(other, data, x, w, h, r, max, fore, aft);
  }
}

/* ---- 合 ---- */

/** 整块一个数：开、闭都还是它。 */
function plain(data: Uint8Array): boolean {
  const first = data[0];
  for (let i = 1; i < data.length; i++) if (data[i] !== first) return false;
  return true;
}
/** 一起补的一块多大。 */
const TILE = 96;

/** 减的时候这一张行不行：盖住点的那一处，又只是手上的其中一块。 */
export function partOf(now: Mask, one: Mask, at: Point): boolean {
  if (!holds(one, at)) return false;
  let sum = 0;
  const [left, right] = [Math.max(now.at[0], one.at[0]), Math.min(now.at[0] + now.w, one.at[0] + one.w)];
  for (let y = Math.max(now.at[1], one.at[1]), end = Math.min(now.at[1] + now.h, one.at[1] + one.h); y < end; y++) {
    let a = (y - now.at[1]) * now.w + left - now.at[0];
    let b = (y - one.at[1]) * one.w + left - one.at[0];
    for (let x = left; x < right; x++, a++, b++) sum += now.data[a]! < one.data[b]! ? now.data[a]! : one.data[b]!;
  }
  return sum / 255 < MOST * sizeOf(now);
}

/** 点 `at` 那一处，把 `one` 里连着的一片加进来（`add`）、减出去。`room` 是能圈到哪，两张都在里头。没有这样的一片是 `null`。 */
export function touched(now: Mask, one: Mask, add: boolean, at: Point, t: number, room: Room): Mask | null {
  // D 出不了这个框，要补的离它不到 3t 格，离要补的又不到 3t 格的都得看得见
  const near = add ? boxOf(one) : [Math.max(now.at[0], one.at[0]), Math.max(now.at[1], one.at[1]), Math.min(now.at[0] + now.w, one.at[0] + one.w), Math.min(now.at[1] + now.h, one.at[1] + one.h)] as const;
  if (!wideOf(near)) return null;
  const frame = clip(near, 6 * t, room);
  if (!wideOf(frame)) return null;
  const [L, T] = frame;
  const [w, h] = [frame[2] - L, frame[3] - T];
  const all = spanOf(now, one);
  const out = lay(now, add ? clip(all, t, room) : boxOf(now));
  const fresh = lay(one, frame);
  const been = lay(now, frame);
  const want = (v: number, one: number): number => (add ? (v > one ? v : one) : (v < 255 - one ? v : 255 - one));
  const D = blank(w, h);
  const had = blank(w, h); // 手上原来有的
  for (let y = 0, i = 0, k = 0; y < h; y++) {
    for (let x = 0; x < w; k++) {
      let [on, turns] = [0, 0];
      for (const end = Math.min(w, x + 32); x < end; x++, i++) {
        const v = been.data[i]!;
        const one = fresh.data[i]!;
        if (v > 127) on |= 1 << (x & 31);
        if (one && Math.abs(want(v, one) - v) > 127) turns |= 1 << (x & 31);
      }
      had.data[k] = on;
      D.data[k] = turns;
    }
  }

  const spot: Point = [Math.floor(at[0]) - L, Math.floor(at[1]) - T];
  const thick = wider(not(wider(not(D), t)), t);
  const core = nearest(thick, spot, t + 2);
  const start = core ?? nearest(D, spot, SOFT);
  if (!start) return null;
  const K = core ? each(wider(pieceOf(thick, core), t), D, (a, b) => a & b) : pieceOf(D, start);

  /** 这些格子换成 `value` 说的；`i` 是 `frame` 里第几格。在 `out` 外头的本来就是空的，换了也是。 */
  const put = (bits: Bits, [l, u, r, b]: Room, value: (i: number) => number): void => {
    const [left, right] = [Math.max(l, out.at[0]) - L, Math.min(r, out.at[0] + out.w) - L];
    for (let y = Math.max(u, out.at[1]) - T, end = Math.min(b, out.at[1] + out.h) - T; y < end; y++) {
      const line = (y + T - out.at[1]) * out.w + L - out.at[0];
      for (let x = left; x < right; x++) {
        const word = bits.data[y * bits.row + (x >> 5)]!;
        if (word === 0) x |= 31;
        else if ((word >>> (x & 31)) & 1) out.data[line + x] = value(y * w + x);
      }
    }
  };
  const rim = each(wider(K, SOFT), each(D, K, (d, k) => d & ~k), (a, others) => a & ~others);
  put(rim, frame, (i) => want(been.data[i]!, fresh.data[i]!));

  let band = wider(K, 3 * t - 1);
  if (add) band = each(band, wider(had, 3 * t - 1), (a, b) => a & b);
  const done: { tile: Room; data: Uint8Array }[] = []; // 都照补之前的算，算完一起换
  for (let y = 0; y < h; y += TILE) {
    for (let x = 0; x < w; x += TILE) {
      const tile: Room = [x + L, y + T, Math.min(w, x + TILE) + L, Math.min(h, y + TILE) + T];
      let any = 0;
      for (let v = y; v < tile[3] - T && !any; v++) for (let k = x >> 5; k <= (tile[2] - L - 1) >> 5; k++) any |= band.data[v * band.row + k]!;
      if (!any) continue;
      const patch = lay(out, clip(tile, 2 * t, room));
      if (plain(patch.data)) continue;
      smooth(patch, t, add);
      done.push({ tile, data: lay(patch, tile).data });
    }
  }
  for (const { tile, data } of done) {
    const [wide, from] = [tile[2] - tile[0], (tile[1] - T) * w + tile[0] - L];
    put(band, tile, (i) => data[Math.floor((i - from) / w) * wide + ((i - from) % w)]!);
  }
  return trim(out);
}
