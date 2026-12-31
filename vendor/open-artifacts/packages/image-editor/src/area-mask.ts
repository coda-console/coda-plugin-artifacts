// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 手上圈着的一块：一张灰度蒙版。加、减、反过来、大一圈小一圈、清碎点都在它上面做，做完还是它。只有数，不认页面：页面、后台线程跑的是同一份。
 * 算法和数照定下的样子；大一圈小一圈的写法换过，结果逐字节一样。
 */
import type { PictureRoom as Room } from '@openartifactsai/runtime';
import type { Point } from './sight.ts';

/** 0～255，外面是 0。`at`、`w`、`h` 都是格子（lib/image/area.mjs）。 */
export interface Mask { at: readonly [number, number]; w: number; h: number; data: Uint8Array }

export const EMPTY: Mask = { at: [0, 0], w: 0, h: 0, data: new Uint8Array(0) };
export const boxOf = ({ at: [x, y], w, h }: Mask): Room => [x, y, x + w, y + h];
export const valueAt = ({ at, w, h, data }: Mask, x: number, y: number): number => {
  const u = x - at[0];
  const v = y - at[1];
  return u < 0 || v < 0 || u >= w || v >= h ? 0 : data[v * w + u];
};
export const holds = (mask: Mask, [x, y]: readonly [number, number]): boolean => valueAt(mask, Math.floor(x), Math.floor(y)) > 127;

/** 收紧到有东西的那一圈。 */
export function trim(mask: Mask): Mask {
  const { at, w, h, data } = mask;
  const empty = (y: number): boolean => {
    for (let i = y * w, end = i + w; i < end; i++) if (data[i]) return false;
    return true;
  };
  let top = 0;
  while (top < h && empty(top)) top++;
  if (top === h) return EMPTY;
  let bottom = h;
  while (empty(bottom - 1)) bottom--;
  let left = w;
  let right = 0;
  for (let y = top; y < bottom; y++) {
    const row = y * w;
    let x = 0;
    while (x < left && !data[row + x]) x++;
    left = x;
    x = w;
    while (x > right && !data[row + x - 1]) x--;
    right = x;
  }
  if (!left && !top && right === w && bottom === h) return mask;
  const wide = right - left;
  const kept = new Uint8Array(wide * (bottom - top));
  for (let y = top; y < bottom; y++) kept.set(data.subarray(y * w + left, y * w + right), (y - top) * wide);
  return { at: [at[0] + left, at[1] + top], w: wide, h: bottom - top, data: kept };
}

export type Polygon = (points: [number, number][], feather: number, w: number, h: number, part?: [number, number, number, number]) => { at: [number, number]; w: number; h: number; px: Uint8Array };
const TILE = 128;
/**
 * 凸的一圈（框、圆，切到照片里也还是凸的）涂实。`polygon` 是合成用的那一个（lib/image/core.mjs），它的画布从 0 数起，所以先挪过去、算完再挪回来。
 * 分块要：四个角都在圈里（压在边上也算）的那块整个是满的，不用算；只有边经过的才问它。和整个算一个字节不差。
 */
export function fromRing(points: readonly Point[], [left, top, right, bottom]: Room, polygon: Polygon): Mask {
  const ring = points.map(([x, y]): [number, number] => [x - left, y - top]);
  const [w, h] = [right - left, bottom - top];
  const low = (i: 0 | 1): number => Math.max(0, Math.floor(Math.min(...ring.map((point) => point[i]))));
  const high = (i: 0 | 1, most: number): number => Math.min(most, Math.ceil(Math.max(...ring.map((point) => point[i]))));
  const [x0, y0, x1, y1] = [low(0), low(1), high(0, w), high(1, h)];
  if (x1 <= x0 || y1 <= y0) return EMPTY;
  const side = ([px, py]: Point, i: number): number => {
    const [ax, ay] = ring[i];
    const [bx, by] = ring[(i + 1) % ring.length];
    return (bx - ax) * (py - ay) - (by - ay) * (px - ax);
  };
  const within = (point: Point): boolean => {
    let turn = 0;
    for (let i = 0; i < ring.length; i++) {
      const now = side(point, i);
      if (now * turn < 0) return false;
      if (now !== 0) turn = now;
    }
    return true;
  };
  const wide = x1 - x0;
  const data = new Uint8Array(wide * (y1 - y0));
  for (let y = y0; y < y1; y += TILE) {
    const b = Math.min(y1, y + TILE);
    let edge = x0; // 从这儿起还没算的：挨着的几块一起问
    const ask = (to: number): void => {
      if (to <= edge) return;
      const part = polygon(ring, 0, w, h, [edge, y, to, b]);
      for (let row = 0; row < part.h; row++) data.set(part.px.subarray(row * part.w, (row + 1) * part.w), (part.at[1] + row - y0) * wide + part.at[0] - x0);
    };
    for (let x = x0; x < x1; x += TILE) {
      const r = Math.min(x1, x + TILE);
      if (!([[x, y], [r, y], [r, b], [x, b]] as Point[]).every(within)) continue;
      ask(x);
      for (let row = y; row < b; row++) data.fill(255, (row - y0) * wide + x - x0, (row - y0) * wide + r - x0);
      edge = r;
    }
    ask(x1);
  }
  return trim({ at: [x0 + left, y0 + top], w: wide, h: y1 - y0, data });
}

/** 一共多大：盖住几格。 */
export function sizeOf({ data }: Mask): number {
  let sum = 0;
  let i = 0;
  if (data.byteOffset % 4 === 0) {
    // 四格一起加，两两分在一个数的上下半截里；一截最多加 128 次不会溢出
    const fours = new Uint32Array(data.buffer, data.byteOffset, data.length >> 2);
    for (let k = 0; k < fours.length;) {
      let part = 0;
      for (const end = Math.min(fours.length, k + 128); k < end; k++) part += (fours[k] & 0x00ff00ff) + ((fours[k] >>> 8) & 0x00ff00ff);
      sum += (part & 0xffff) + (part >>> 16);
    }
    i = fours.length * 4;
  }
  for (; i < data.length; i++) sum += data[i];
  return sum / 255;
}

/** 同一张，换一个框：框里没有的是 0。 */
export function lay({ at, w: from, h: tall, data }: Mask, [left, top, right, bottom]: Room): Mask {
  const w = right - left;
  const h = bottom - top;
  const out = new Uint8Array(w * h);
  const start = Math.max(0, left - at[0]);
  const end = Math.min(from, right - at[0]);
  if (end > start) {
    for (let y = Math.max(0, top - at[1]), last = Math.min(tall, bottom - at[1]); y < last; y++) {
      out.set(data.subarray(y * from + start, y * from + end), (y + at[1] - top) * w + start + at[0] - left);
    }
  }
  return { at: [left, top], w, h, data: out };
}

/** 两张合起来的框。 */
export function spanOf(a: Mask, b: Mask): Room {
  if (!a.w) return boxOf(b);
  if (!b.w) return boxOf(a);
  const one = boxOf(a);
  const two = boxOf(b);
  return [Math.min(one[0], two[0]), Math.min(one[1], two[1]), Math.max(one[2], two[2]), Math.max(one[3], two[3])];
}

/** 两张都有的那一片，一格一格过：`one`、`two` 是各自 `data` 里的位置。 */
function both(a: Mask, b: Mask, see: (one: number, two: number) => void): void {
  const left = Math.max(a.at[0], b.at[0]);
  const right = Math.min(a.at[0] + a.w, b.at[0] + b.w);
  for (let y = Math.max(a.at[1], b.at[1]), bottom = Math.min(a.at[1] + a.h, b.at[1] + b.h); y < bottom; y++) {
    let one = (y - a.at[1]) * a.w + left - a.at[0];
    let two = (y - b.at[1]) * b.w + left - b.at[0];
    for (let x = left; x < right; x++) see(one++, two++);
  }
}
export function join(a: Mask, b: Mask): Mask {
  const out = lay(a, spanOf(a, b));
  both(out, b, (one, two) => { if (b.data[two] > out.data[one]) out.data[one] = b.data[two]; });
  return out;
}
export function minus(a: Mask, b: Mask): Mask {
  const data = a.data.slice();
  both(a, b, (one, two) => { if (255 - b.data[two] < data[one]) data[one] = 255 - b.data[two]; });
  return trim({ ...a, data });
}
/** 在 `room` 里反过来。 */
export function flip(mask: Mask, room: Room): Mask {
  const out = lay(mask, room);
  for (let i = 0; i < out.data.length; i++) out.data[i] = 255 - out.data[i];
  return trim(out);
}

/**
 * 边往外推 `by` 格；负的往里收。贴着地界的那一侧往里收时不动。
 *
 * 每一格的新数只看它离选中的（往里收时是没选中的）最近那一格有多远：不到 |by| − 0.5 是满的，过了 |by| + 0.5 是没有，中间照远近过渡。
 * 所以一行一行地办：上下各 |by| 行里，选中的一段一段各往两头伸多远，满的那些叠成几段直接填；只有过渡的那一格宽才去比谁最近。
 */
export function grow(mask: Mask, by: number, room: Room): Mask {
  if (!by || !mask.w) return mask;
  const reach = Math.abs(by);
  const more = by > 0 ? Math.ceil(reach) + 1 : 1;
  const [left, top, right, bottom] = boxOf(mask);
  const out = lay(mask, [Math.max(room[0], left - more), Math.max(room[1], top - more), Math.min(room[2], right + more), Math.min(room[3], bottom + more)]);
  const { w, h, data } = out;
  const wanted = by > 0 ? 1 : 0;

  // 要量远近的那些格子，一行一行切成段：第 y 行是 runs 的 [first[y], first[y + 1])，一段两个数，从哪到哪
  let runs = new Int32Array(4096);
  let count = 0;
  const push = (x: number): void => {
    if (count === runs.length) {
      const wider = new Int32Array(count * 2);
      wider.set(runs);
      runs = wider;
    }
    runs[count++] = x;
  };
  const first = new Int32Array(h + 1);
  const fours = new Uint32Array(data.buffer, 0, data.length >> 2); // 四格一起看：都一样的跳过去
  for (let y = 0; y < h; y++) {
    first[y] = count;
    const line = y * w;
    const end = line + w;
    let want = wanted;
    for (let i = line; i < end;) {
      if ((i & 3) === 0) {
        const all = want ? 0 : 0x80808080;
        while (i + 4 <= end && ((fours[i >> 2] & 0x80808080) >>> 0) === all) i += 4;
        if (i >= end) break;
      }
      if (data[i] >> 7 === want) {
        push(i - line);
        want = 1 - want;
      }
      i++;
    }
    if (want !== wanted) push(w);
  }
  first[h] = count;

  // 隔着几行，段的两头往外伸几格还是满的（full），再伸几格还有一点（some）
  const full = (reach - 0.5) ** 2;
  const some = (reach + 0.5) ** 2;
  const rows = Math.floor(Math.sqrt(some));
  const fullOut = new Int32Array(rows + 1).fill(-1);
  const someOut = new Int32Array(rows + 1).fill(-1);
  for (let dy = 0; dy <= rows; dy++) {
    for (let dx = 0; dx * dx + dy * dy < some; dx++) {
      if (reach >= 0.5 && dx * dx + dy * dy <= full) fullOut[dy] = dx;
      someOut[dy] = dx;
    }
  }
  const valueOf = (far: number): number => {
    const v = Math.max(0, Math.min(1, reach + 0.5 - Math.sqrt(far)));
    return Math.round((by > 0 ? v : 1 - v) * 255);
  };
  const values = new Uint8Array(Math.ceil(some) + 1);
  for (let far = 0; far < values.length; far++) values[far] = valueOf(far);
  const inside = by > 0 ? 255 : 0;
  const outside = 255 - inside;

  const NONE = 1 << 30;
  const nearest = new Int32Array(w).fill(NONE); // 过渡的那几格：离最近的有多远，平方
  const edge = new Int32Array(w + 1); // 满的那些段：进去加一，出来减一
  const brim = new Int32Array(w + 1); // 正隔着 `apart` 行的段，底下整段都只是过渡：同样进去加一，出来减一
  const apart = fullOut.findIndex((solid, dy) => solid < 0 && someOut[dy] >= 0);
  const block = new Uint8Array((w >> 6) + 2); // 64 格一块，这一行里动过上面三样的
  const mark = (list: Int32Array, x: number, by: number): void => {
    list[x] += by;
    block[x >> 6] = 1;
  };
  const closer = (x: number, square: number): void => {
    if (square >= nearest[x]) return;
    nearest[x] = square;
    block[x >> 6] = 1;
  };
  for (let y = 0; y < h; y++) {
    for (let row = Math.max(0, y - rows), last = Math.min(h - 1, y + rows); row <= last; row++) {
      const dy = Math.abs(row - y);
      const solid = fullOut[dy];
      const far = someOut[dy];
      if (far < 0) continue;
      for (let k = first[row]; k < first[row + 1]; k += 2) {
        const a = runs[k];
        const b = runs[k + 1];
        if (solid >= 0) {
          mark(edge, Math.max(0, a - solid), 1);
          mark(edge, Math.min(w, b + solid), -1);
        } else {
          mark(brim, a, 1);
          mark(brim, b, -1);
        }
        for (let dx = Math.max(1, solid + 1); dx <= far; dx++) {
          const square = dx * dx + dy * dy;
          if (a - dx >= 0) closer(a - dx, square);
          if (b - 1 + dx < w) closer(b - 1 + dx, square);
        }
      }
    }
    const line = y * w;
    let deep = 0;
    let thin = 0;
    for (let from = 0, n = 0; from < w; from += 64, n++) {
      const to = Math.min(w, from + 64);
      if (!block[n]) {
        data.fill(deep > 0 ? inside : thin > 0 ? values[apart * apart] : outside, line + from, line + to);
        continue;
      }
      block[n] = 0;
      for (let x = from; x < to; x++) {
        deep += edge[x];
        thin += brim[x];
        const square = thin > 0 ? Math.min(nearest[x], apart * apart) : nearest[x];
        data[line + x] = deep > 0 ? inside : square === NONE ? outside : values[square];
        edge[x] = brim[x] = 0;
        nearest[x] = NONE;
      }
    }
    edge[w] = brim[w] = 0;
    block[w >> 6] = 0;
  }
  return trim(out);
}

/** 小到整张的万分之三、又不到最大那一块的百分之一，才算碎点。大的洞、分开的几块都留着。 */
const SPECK = { photo: 0.0003, main: 0.01 };
interface Part { on: boolean; first: number; outer: boolean; size: number; box: [number, number, number, number] }
/** 清小碎点：刚认出来的蒙版，零星的小岛去掉、小洞填上。人动过以后不许再过这一遍。 */
export function tidy(mask: Mask, room: Room): Mask {
  if (!mask.w) return mask;
  // 四周垫一圈空的
  const w = mask.w + 2;
  const h = mask.h + 2;
  const all = w * h;
  const data = new Uint8Array(all);
  for (let y = 0; y < mask.h; y++) data.set(mask.data.subarray(y * mask.w, (y + 1) * mask.w), (y + 1) * w + 1);

  // 一行一行切成段：每行从「没选中」起，选中、没选中轮着来
  let from = new Int32Array(1 << 14);
  let top = new Int32Array(1 << 14);
  let count = 0;
  const row = new Int32Array(h + 1);
  for (let y = 0, i = 0; y < h; y++) {
    row[y] = count;
    let was = 2;
    for (const end = i + w; i < end; i++) {
      const on = data[i] >> 7;
      if (on === was) continue;
      if (count === from.length) {
        const wider = [new Int32Array(count * 2), new Int32Array(count * 2)];
        wider[0].set(from);
        wider[1].set(top);
        [from, top] = wider;
      }
      from[count] = i;
      top[count] = count;
      count++;
      was = on;
    }
  }
  row[h] = count;
  const rootOf = (run: number): number => {
    while (top[run] !== run) run = top[run] = top[top[run]];
    return run;
  };
  const isOn = (run: number): number => data[from[run]] >> 7;
  const lastOf = (run: number): number => (run + 1 < count ? from[run + 1] : all) - 1;

  // 上下两行碰着的同类段并成一块；选中的斜着碰也算，没选中的不算
  for (let y = 1; y < h; y++) {
    for (let run = row[y], above = row[y - 1]; run < row[y + 1]; run++) {
      const start = from[run] - w;
      const end = lastOf(run) - w;
      const on = isOn(run);
      while (above > row[y - 1] && lastOf(above - 1) >= start - 1) above--;
      while (above < row[y] && lastOf(above) < start - on) above++;
      for (let other = above; other < row[y] && from[other] <= end + on; other++) {
        if (isOn(other) !== on) continue;
        const a = rootOf(other);
        const b = rootOf(run);
        if (a < b) top[b] = a;
        else top[a] = b;
      }
    }
  }

  const parts = new Map<number, Part>();
  const outer = rootOf(0);
  for (let run = 0; run < count; run++) {
    const root = rootOf(run);
    let part = parts.get(root);
    if (!part) parts.set(root, (part = { on: isOn(root) === 1, first: root, outer: root === outer, size: 0, box: [w, h, 0, 0] }));
    const y = (from[run] / w) | 0;
    const x0 = from[run] - y * w;
    const x1 = lastOf(run) - y * w;
    part.size += x1 - x0 + 1;
    part.box = [Math.min(part.box[0], x0), Math.min(part.box[1], y), Math.max(part.box[2], x1), Math.max(part.box[3], y)];
  }
  let main = 0;
  for (const part of parts.values()) if (part.on && part.size > main) main = part.size;
  const least = Math.min((room[2] - room[0]) * (room[3] - room[1]) * SPECK.photo, main * SPECK.main);
  const small = new Set([...parts.values()].filter((part) => !part.outer && part.size < least));
  if (small.size === 0) return mask;

  // 小洞里还套着小岛：跟着外头那一块走，不然填完又剩一个更小的。外头那一块＝它最上一行最左那一段左边挨着的
  const endsOn = (part: Part): boolean => (small.has(part) ? endsOn(parts.get(rootOf(part.first - 1))!) : part.on);
  const turned = new Set([...small].filter((part) => endsOn(part) !== part.on));
  for (let run = 0; run < count; run++) {
    const part = parts.get(rootOf(run))!;
    if (turned.has(part)) data.fill(part.on ? 0 : 255, from[run], lastOf(run) + 1);
  }
  // 连它外头那一点过渡一起抹平；挨着留下那些的过渡不碰
  for (const { on, box } of turned) {
    for (let y = Math.max(1, box[1] - 2); y <= Math.min(h - 2, box[3] + 2); y++) {
      for (let x = Math.max(1, box[0] - 2); x <= Math.min(w - 2, box[2] + 2); x++) {
        const i = y * w + x;
        if (on ? data[i] > 127 || !data[i] : data[i] <= 127 || data[i] === 255) continue;
        let by = false;
        for (let v = -w; v <= w && !by; v += w) for (let u = -1; u <= 1 && !by; u++) by = data[i + v + u] > 127 === on;
        if (!by) data[i] = on ? 0 : 255;
      }
    }
  }
  const out = new Uint8Array(mask.w * mask.h);
  for (let y = 0; y < mask.h; y++) out.set(data.subarray((y + 1) * w + 1, (y + 1) * w + 1 + mask.w), y * mask.w);
  return trim({ ...mask, data: out });
}
