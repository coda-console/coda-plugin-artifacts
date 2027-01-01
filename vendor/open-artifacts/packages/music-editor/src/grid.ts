// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 拍和小节：现在的一刻在哪一格、第几小节第几拍、几分几秒。没有像素，也不知道有几条轨。
 * 格子画在原件的时间上，再搬到现在：剪过、挪过的接口自己算一格的边。拍号会变、按秒记的工程，格子在轴上就不一样宽。
 */
import type { MusicCode, MusicPlan, MusicSpan as Span } from '@openartifactsai/runtime';

/** 多大的一格：一小节，或者几拍；单条录音是几秒。 */
export type Step = 'bar' | number;

export interface Grid {
  /** 有拍子（工程）还是只有秒（单条录音）。 */
  readonly beaten: boolean;
  /** 一拍平均在轴上多长；单条录音是一秒。 */
  readonly beat: number;
  /** 盖着这一刻的那一格，现在的时间。 */
  cell(at: number, step: Step): Span;
  /** 离这一刻最近的一条格线。 */
  near(at: number, step: Step): number;
  /** 第几小节，从 1 起。 */
  bar(at: number): number;
  /** 这一刻在小节里的第几拍，从 1 起。 */
  beatIn(at: number): number;
  /** 从头放到这一刻要几秒，和反过来。 */
  seconds(at: number): number;
  at(seconds: number): number;
  /** 一拍多少（四分音符），现在第几小节开头。 */
  readonly bars: number;
}

/** 一种拍号管的一段：从第几拍起、一小节几拍、前面有过几小节。 */
interface Meter { from: number; to: number; size: number; before: number }

/** `unit`、`tempo`、`meter` 是原件的；`plan` 是现在的编排。 */
export function newGrid(code: MusicCode, timeline: { unit: 'b' | 's'; tempo: MusicPlan['tempo']; meter: readonly (readonly [number, number, number])[] }, plan: MusicPlan): Grid {
  const { q, TICK } = code;
  const { unit, tempo } = timeline;
  const clock = code.clockOf(unit, tempo);
  const now = code.clockOf(unit, plan.tempo);
  const beaten = unit === 'b' || tempo.length > 0;
  const { length } = plan;

  /* ---- 原件的一段对着现在的哪一段 ---- */

  const seams: { on: Span; now: Span; bars: number }[] = [];
  const meters: Meter[] = [];
  for (const [at, top, bottom] of timeline.meter.length > 0 ? timeline.meter : [[0, 4, 4] as const]) {
    const last = meters.at(-1);
    const from = last ? clock.beats(at) : 0;
    if (last) last.to = from;
    meters.push({ from, to: Infinity, size: (top * 4) / bottom, before: last ? last.before + Math.ceil((from - last.from) / last.size - 1e-6) : 0 });
  }
  const meterAt = (beat: number): Meter => meters.findLast(({ from }) => from <= beat + 1e-9) ?? meters[0]!;

  const axis = (beat: number): number => q(clock.from.beats(beat));
  /** 原件的时间上，盖着 `at` 的那一格；`n` 是第几小节（从 0 起）。 */
  function then(at: number, step: Step): { span: Span; n: number } {
    if (!beaten) {
      const size = step as number;
      let k = Math.floor(at / size);
      if (q(k * size) > at) k -= 1;
      else if (q((k + 1) * size) <= at) k += 1;
      return { span: [q(k * size), q((k + 1) * size)], n: k };
    }
    const beat = clock.beats(at);
    const inside = (from: number, to: number, size: number): { from: number; to: number; k: number } => {
      // 归到六位以后才比大小：不然正好在格线上的一刻，差一点点浮点就落到前一格。
      let k = Math.max(0, Math.floor((beat - from) / size));
      if (k > 0 && axis(from + k * size) > at) k -= 1;
      else if (from + (k + 1) * size < to && axis(from + (k + 1) * size) <= at) k += 1;
      return { from: from + k * size, to: Math.min(to, from + (k + 1) * size), k };
    };
    const meter = meterAt(beat + 1e-7);
    const bar = inside(meter.from, meter.to, meter.size);
    const cell = step === 'bar' ? bar : inside(bar.from, bar.to, step);
    return { span: [axis(cell.from), axis(cell.to)], n: meter.before + bar.k };
  }
  const starts = (from: number, to: number): number => {
    const first = then(from, 'bar');
    return then(to, 'bar').n - first.n + (first.span[0] === from ? 1 : 0);
  };
  let [laid, count] = [0, 0];
  for (const on of length > 0 ? plan.toThen([0, length]) : []) {
    const end = q(laid + on[1] - on[0]);
    seams.push({ on, now: [laid, end], bars: count });
    if (beaten) count += starts(on[0], q(on[1] - TICK));
    laid = end;
  }
  const inside = (at: number): number => q(Math.min(length - TICK, Math.max(0, at)));
  const seamAt = (at: number): (typeof seams)[number] => {
    let [low, high] = [0, seams.length - 1];
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (seams[middle]!.now[0] <= at) low = middle;
      else high = middle - 1;
    }
    return seams[low]!;
  };
  const origin = (at: number, seam: { on: Span; now: Span }): number => q(seam.on[0] + at - seam.now[0]);

  function cell(at: number, step: Step): Span {
    if (length === 0) return [0, 0];
    const spot = inside(at);
    const seam = seamAt(spot);
    const { span: [from, to] } = then(origin(spot, seam), step);
    const back = (x: number): number => q(seam.now[0] + Math.min(seam.on[1], Math.max(seam.on[0], x)) - seam.on[0]);
    return [back(from), back(to)];
  }
  function bar(at: number): number {
    if (length === 0 || !beaten) return 1;
    const spot = inside(at);
    const seam = seamAt(spot);
    return Math.max(1, seam.bars + starts(seam.on[0], origin(spot, seam)));
  }
  return {
    beaten,
    beat: beaten && length > 0 ? length / now.beats(length) : 1,
    bars: count || 1,
    cell,
    near(at, step) {
      const [from, to] = cell(at, step);
      return at - from <= to - at ? from : to;
    },
    bar,
    beatIn(at) {
      if (length === 0 || !beaten) return 1;
      const spot = inside(at);
      const on = origin(spot, seamAt(spot));
      const { span: [from] } = then(on, 'bar');
      return Math.floor(clock.beats(on) - clock.beats(from) + 1e-5) + 1;
    },
    seconds: now.seconds,
    at: (seconds) => Math.min(length, Math.max(0, now.axis(seconds))),
  };
}

/** 几分几秒，到十分之一秒；不到一分只写秒。 */
export function clockWords(seconds: number): string {
  const tenths = Math.round(seconds * 10);
  const minutes = Math.floor(tenths / 600);
  const rest = ((tenths - minutes * 600) / 10).toFixed(1);
  return minutes > 0 ? `${minutes} 分 ${rest} 秒` : `${rest} 秒`;
}
/** 尺子上的：整秒，正好几分就只写几分。 */
export function markWords(seconds: number): string {
  const [minutes, rest] = [Math.floor(seconds / 60), seconds % 60];
  return minutes === 0 ? `${rest} 秒` : rest === 0 ? `${minutes} 分` : `${minutes} 分 ${rest} 秒`;
}
