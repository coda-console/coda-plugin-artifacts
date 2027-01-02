// 拍和小节：现在的一刻在哪一格、第几小节第几拍、几分几秒，一段怎么说。页面（music-editor 的 grid.ts 写着各项的意思）和说给助手的是同一份。不引 node:。
// 格子画在原件的时间上，再搬到现在：剪过、挪过的接口自己算一格的边。拍号会变、按秒记的工程，格子在轴上就不一样宽。
import { clockOf, q, TICK } from '../timeline/q.mjs';

/** `unit`、`tempo`、`meter` 是原件的；`plan` 是现在的编排。 */
export function newGrid(timeline, plan) {
  const { unit, tempo } = timeline;
  const clock = clockOf(unit, tempo);
  const now = clockOf(unit, plan.tempo);
  const beaten = unit === 'b' || tempo.length > 0;
  const { length } = plan;

  /* ---- 原件的一段对着现在的哪一段 ---- */

  const seams = [];
  const meters = [];
  for (const [at, top, bottom] of timeline.meter.length > 0 ? timeline.meter : [[0, 4, 4]]) {
    const last = meters.at(-1);
    const from = last ? clock.beats(at) : 0;
    if (last) last.to = from;
    meters.push({ from, to: Infinity, size: (top * 4) / bottom, before: last ? last.before + Math.ceil((from - last.from) / last.size - 1e-6) : 0 });
  }
  const meterAt = (beat) => meters.findLast(({ from }) => from <= beat + 1e-9) ?? meters[0];

  const axis = (beat) => q(clock.from.beats(beat));
  /** 原件的时间上，盖着 `at` 的那一格；`n` 是第几小节（从 0 起）。 */
  function then(at, step) {
    if (!beaten) {
      const size = step;
      let k = Math.floor(at / size);
      if (q(k * size) > at) k -= 1;
      else if (q((k + 1) * size) <= at) k += 1;
      return { span: [q(k * size), q((k + 1) * size)], n: k };
    }
    const beat = clock.beats(at);
    const inside = (from, to, size) => {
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
  const starts = (from, to) => {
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
  const inside = (at) => q(Math.min(length - TICK, Math.max(0, at)));
  const seamAt = (at) => {
    let [low, high] = [0, seams.length - 1];
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (seams[middle].now[0] <= at) low = middle;
      else high = middle - 1;
    }
    return seams[low];
  };
  const origin = (at, seam) => q(seam.on[0] + at - seam.now[0]);

  function cell(at, step) {
    if (length === 0) return [0, 0];
    const spot = inside(at);
    const seam = seamAt(spot);
    const { span: [from, to] } = then(origin(spot, seam), step);
    const back = (x) => q(seam.now[0] + Math.min(seam.on[1], Math.max(seam.on[0], x)) - seam.on[0]);
    return [back(from), back(to)];
  }
  function bar(at) {
    if (length === 0 || !beaten) return 1;
    const spot = inside(at);
    const seam = seamAt(spot);
    return Math.max(1, seam.bars + starts(seam.on[0], origin(spot, seam)));
  }
  const beatIn = (at) => {
    if (length === 0 || !beaten) return 1;
    const spot = inside(at), on = origin(spot, seamAt(spot)), { span: [from] } = then(on, 'bar');
    return Math.floor(clock.beats(on) - clock.beats(from) + 1e-5) + 1;
  };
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
    beatIn,
    seconds: now.seconds,
    at: (seconds) => Math.min(length, Math.max(0, now.axis(seconds))),
    clock: (at) => clockWords(now.seconds(at)),
    span([from, to]) {
      if (!beaten) {
        const [start, end] = [now.seconds(from), now.seconds(to)], tenth = (value) => String(Math.round(value * 10) / 10);
        return end < 60 ? `${tenth(start)}–${tenth(end)} 秒` : `${clockWords(start)} 到 ${clockWords(end)}`;
      }
      const last = Math.max(from, to - TICK), [a, b] = [bar(from), bar(last)];
      const edge = (at) => at >= length || cell(at, 'bar')[0] === at;
      if (edge(from) && edge(to)) return a === b ? `第 ${a} 小节` : `第 ${a}–${b} 小节`;
      const [c, d] = [beatIn(from), beatIn(cell(last, 1)[0])]; // 末尾正好在拍上的，说它前面那一拍
      if (a === b) return `第 ${a} 小节第 ${c === d ? c : `${c}–${d}`} 拍`;
      return `第 ${a} 小节第 ${c} 拍到第 ${b} 小节第 ${d} 拍`;
    },
  };
}

/** 几分几秒，到十分之一秒；不到一分只写秒。 */
export function clockWords(seconds) {
  const tenths = Math.round(seconds * 10);
  const minutes = Math.floor(tenths / 600);
  const rest = ((tenths - minutes * 600) / 10).toFixed(1);
  return minutes > 0 ? `${minutes} 分 ${rest} 秒` : `${rest} 秒`;
}
