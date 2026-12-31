// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 圈着的一块换一次样子要算的全部：新的蒙版、退回去的那一步、线、短条。只有数：后台线程里跑，线程没起来就在页面里跑，是同一份。 */
import type { PictureRoom as Room } from '@openartifactsai/runtime';
import { boxOf, EMPTY, flip, grow, join, lay, minus, sizeOf, trim, type Mask } from './area-mask.ts';
import { bake, barsOf, linesOf, thinned, type Bar } from './area-edge.ts';
import { greyPng } from './area-png.ts';
import { partOf, touched } from './area-touch.ts';
import { decodeGrey } from './png.ts';
import type { Point } from './sight.ts';

/** 退回去的一步：原来的框，和和现在不一样的那几格原来是多少。成片一样的只记一个数，所以整张大一圈也只有几百 KB。 */
export interface Back {
  at: readonly [number, number];
  w: number;
  h: number;
  /** 三个一组：从第几格起、几格、都是几；−1 是各不相同，照次序在 `bytes` 里。 */
  runs: Int32Array;
  bytes: Uint8Array;
}
/** 从 `now` 退回 `was` 要的一步。 */
export function backTo(was: Mask, now: Mask): Back {
  const { at, w, h, data } = was;
  const other = lay(now, boxOf(was)).data;
  const runs: number[] = [];
  const bytes: number[] = [];
  const same = was.data.byteOffset % 4 === 0;
  const fours = same ? new Uint32Array(data.buffer, data.byteOffset, data.length >> 2) : null;
  const others = new Uint32Array(other.buffer, 0, other.length >> 2);
  /** 不到这么长的一样的，和旁边的一起原样记。 */
  const LONG = 12;
  for (let i = 0; i < data.length;) {
    if (fours && (i & 3) === 0) while (i + 4 <= data.length && fours[i >> 2] === others[i >> 2]) i += 4;
    if (i >= data.length) break;
    if (data[i] === other[i]) {
      i++;
      continue;
    }
    let end = i;
    while (end < data.length && data[end] !== other[end]) end++;
    let loose = i; // 从这儿起还没记的
    const mixed = (to: number): void => {
      if (to === loose) return;
      runs.push(loose, to - loose, -1);
      for (let k = loose; k < to; k++) bytes.push(data[k]);
    };
    for (let k = i; k < end;) {
      let to = k + 1;
      while (to < end && data[to] === data[k]) to++;
      if (to - k >= LONG) {
        mixed(k);
        runs.push(k, to - k, data[k]);
        loose = to;
      }
      k = to;
    }
    mixed(end);
    i = end;
  }
  return { at, w, h, runs: Int32Array.from(runs), bytes: Uint8Array.from(bytes) };
}
/** 退那一步。 */
export function goBack(now: Mask, { at, w, h, runs, bytes }: Back): Mask {
  const out = lay(now, [at[0], at[1], at[0] + w, at[1] + h]);
  for (let i = 0, from = 0; i < runs.length; i += 3) {
    const [start, long, value] = [runs[i], runs[i + 1], runs[i + 2]];
    if (value >= 0) out.data.fill(value, start, start + long);
    else out.data.set(bytes.subarray(from, (from += long)), start);
  }
  return out;
}

/** 放大到第几档：半倍一档。同一档里线、短条都不重做。 */
export const levelOf = (z: number): number => Math.round(Math.log2(z) * 2);
/** 画的时候用的，照那一档抽稀：屏幕上差不出三分之一点。 */
export interface Drawn { level: number; rings: Point[][]; bars: Bar[] }
export function drawnAt(mask: Mask, level: number, room: Room): Drawn {
  const z = 2 ** (level / 2);
  return { level, rings: linesOf(mask).filter((line) => line.length > 6).map((line) => thinned(line, Math.min(0.7, 0.3 / z))), bars: barsOf(mask, z, room) };
}

export interface Job {
  /** 手上现在的。 */
  now: Mask;
  /** 从哪一张算起，不给就是手上的；给的是几步，就从手上的一步步退到那一张。`solid`：先反成实在的（手上是「反过来」的）。 */
  from?: Mask | readonly Back[];
  solid?: boolean;
  room: Room;
  level: number;
  what:
    | { do: 'set' | 'join' | 'minus'; with: Mask }
    /** 0 就是从它算起的那一张自己。 */
    | { do: 'grow'; by: number }
    /** 拖好的那一片换进去。 */
    | { do: 'bake'; patch: Mask }
    /** 几步连着退；最后那一步的反面在 `Done.back`。 */
    | { do: 'back'; steps: Back[] };
}
export interface Done {
  mask: Mask;
  size: number;
  /** 从它算起的那一张有多大。 */
  before: number;
  back: Back;
  lines: readonly Float32Array[];
  drawn: Drawn;
}
const finished = (now: Mask, start: Mask, mask: Mask, level: number, room: Room): Done =>
  ({ mask, size: sizeOf(mask), before: sizeOf(start), back: backTo(now, mask), lines: linesOf(mask), drawn: drawnAt(mask, level, room) });
export function work({ now, from = now, solid, room, level, what }: Job): Done {
  const at = 'data' in from ? from : from.reduce(goBack, now);
  const start = solid ? flip(at, room) : at;
  const mask = what.do === 'grow' ? grow(start, what.by, room)
    : what.do === 'bake' ? trim(bake(start, what.patch))
      : what.do === 'back' ? what.steps.reduce(goBack, start)
        : what.do === 'set' ? what.with
          : what.do === 'join' ? join(start, what.with)
            : minus(start, what.with);
  return finished(now, start, mask, level, room);
}

/** 认出来的一张，还压着：解开、摆到手上的格子里都在后台做。 */
export interface Sheet {
  png: Uint8Array;
  /** 摆在手上的格子的哪一块。 */
  box: Room;
  /** 手上的格子 → 这一张上的第几格，九个数；一格对一格的没有。 */
  map?: readonly number[] | undefined;
}
/** 点了一下：认出来的一张换上，或者只把连着 `at` 那一处的一片加进来、减出去（area-touch.ts）。别的几项同 {@link Job}。 */
export interface Tap extends Pick<Job, 'now' | 'solid' | 'room' | 'level'> {
  sheet: Sheet;
  do: 'set' | 'join' | 'minus';
  at: Point;
  /** 多细算细。 */
  thin: number;
}
/** 解开、摆好，伸到能圈的地方以外的收掉。 */
async function opened({ png, box, map }: Sheet, room: Room): Promise<Mask> {
  const { w, h, data } = await decodeGrey(png);
  const [left, top, right, bottom] = [Math.max(box[0], room[0]), Math.max(box[1], room[1]), Math.min(box[2], room[2]), Math.min(box[3], room[3])];
  if (right <= left || bottom <= top) return EMPTY;
  if (!map) return trim(lay({ at: [box[0], box[1]], w, h, data }, [left, top, right, bottom]));
  const [a, b, c, d, e, f, g, i, j] = map as [number, number, number, number, number, number, number, number, number];
  const out = new Uint8Array((right - left) * (bottom - top));
  for (let y = top, n = 0; y < bottom; y++) {
    for (let x = left; x < right; x++, n++) {
      const [u, v] = [x + 0.5, y + 0.5]; // 照一格的正中取
      const k = g * u + i * v + j;
      if (k <= 0) continue;
      const [p, q] = [Math.floor((a * u + b * v + c) / k), Math.floor((d * u + e * v + f) / k)];
      if (p >= 0 && q >= 0 && p < w && q < h) out[n] = data[q * w + p]!;
    }
  }
  return trim({ at: [left, top], w: right - left, h: bottom - top, data: out });
}
async function tapped({ now, solid, room, level, sheet, do: what, at, thin }: Tap): Promise<Done | 'none'> {
  const one = await opened(sheet, room);
  if (!one.w) return 'none';
  const start = solid ? flip(now, room) : now;
  if (what === 'minus' && !partOf(start, one, at)) return 'none';
  const mask = what === 'set' ? one : touched(start, one, what === 'join', at, thin, room);
  return mask ? finished(now, start, mask, level, room) : 'none';
}

/** 交给后台的一件：换个样子，编成要存的那一张，或者点了一下。 */
export type Asked = { job: Job } | { pack: Mask; box: Room } | { tap: Tap };
/** `none`：点的那一下，这一张不是要的，或者没有连着那一处的。 */
export type Answer = Done | Uint8Array<ArrayBuffer> | 'none';
export const doing = async (asked: Asked): Promise<Answer> => ('job' in asked ? work(asked.job) : 'tap' in asked ? tapped(asked.tap) : greyPng(asked.pack, asked.box));

/** 交出去以后这边不再用的那几块内存：不用抄一份。 */
export const moves = (done: Answer): ArrayBuffer[] => (done === 'none' ? [] : done instanceof Uint8Array ? [done.buffer] : movesOf(done));
const movesOf = ({ mask, back, lines }: Done): ArrayBuffer[] => [...new Set([mask.data.buffer, back.runs.buffer, back.bytes.buffer, ...lines.map((line) => line.buffer)])].filter((one) => one.byteLength > 0) as ArrayBuffer[];
