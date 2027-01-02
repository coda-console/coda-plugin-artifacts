// 时间线上的数：六位小数、区间、一段对一段、拍和秒。别处要加减、要比大小，都用这里的；六位小数只在这里舍入。
// 不引 node:，页面也用它。
//
// Q：一刻，原件那根轴上的单位（拍或秒），最多六位小数。加减完就归到六位，所以两个 Q 直接拿 === 和 < 比。
// Span：[起, 止)，含起不含止，不空。一刻当成从它起最小的一格（TICK），所以处处只有区间一种算法，切点自然归右边。

export const TICK = 0.000001;
/** 归到六位。加 0 是去掉 -0。 */
export const q = (x) => Math.round(x * 1e6) / 1e6 + 0;
export const add = (a, b) => q(a + b);
export const sub = (a, b) => q(a - b);
export const long = ([start, end]) => sub(end, start);
export const total = (spans) => spans.reduce((sum, span) => add(sum, long(span)), 0);
/** 从 `at` 起这么长的一段。 */
export const spanFrom = (at, length) => [at, add(at, length)];
/** 记着的时间（When）写成区间；一刻是从它起最小的一格。 */
export const spanOf = (time) => ('at' in time ? spanFrom(time.at, TICK) : [time.start, time.end]);
export const isSpan = (span) => Array.isArray(span) && span.length === 2 && span.every((x) => Number.isFinite(x) && q(x) === x) && span[0] < span[1];

// ---- 几段 ----

/** 照原来的次序，头尾接得上的并成一段。改动记着的几段用它：次序是动手时看到的，不排。 */
export function join(spans) {
  const out = [];
  for (const [start, end] of spans) {
    const last = out.at(-1);
    if (last && last[1] === start) last[1] = end;
    else out.push([start, end]);
  }
  return out;
}
/** 当成一堆时刻：排好，叠着的、挨着的并起来。 */
export function gather(spans) {
  const out = [];
  for (const [start, end] of spans.toSorted((a, b) => a[0] - b[0])) {
    const last = out.at(-1);
    if (last && last[1] >= start) last[1] = Math.max(last[1], end);
    else out.push([start, end]);
  }
  return out;
}

// ---- 一段对一段 ----
//
// 「对应」是一个对象，上面有两项是 Span，说的是同一样东西在两根轴上各在哪；中间均匀对过去，别的键跟着走。
// 两根轴叫什么由用的人定，都写成函数的参数。重放、反查、比两版、换原件，都是把对应接起来。

/** 对应 `link` 上，`a` 轴的一点落在 `b` 轴的哪一点。 */
export function image(link, a, b, x) {
  const [near, far] = [link[a], link[b]];
  if (x === near[1]) return far[1];
  return q(far[0] + ((x - near[0]) * long(far)) / long(near));
}
/** 收窄到 `a` 轴落在 `span` 里的那一截，碰不着是 null。对应做出来就不改，整截都在里头的原样还回去。 */
export function narrow(link, a, b, span) {
  const start = Math.max(link[a][0], span[0]), end = Math.min(link[a][1], span[1]);
  if (start >= end) return null;
  if (start === link[a][0] && end === link[a][1]) return link;
  return { ...link, [a]: [start, end], [b]: [image(link, a, b, start), image(link, a, b, end)] };
}
/** 去掉 `a` 轴落在这几段里的，剩下的几截。 */
export const without = (links, a, b, spans) => spans.reduce((left, [start, end]) => left.flatMap((link) => [narrow(link, a, b, [-Infinity, start]), narrow(link, a, b, [end, Infinity])].filter(Boolean)), links);
/** 同上，只有时刻、不对着别的：次序照旧。 */
export const minus = (spans, holes) => without(spans.map((at) => ({ at, same: at })), 'at', 'same', holes).map(({ at }) => at);
/** `a` 对 `b`、`b` 又对 `c`：接成带着三根轴的几截，照 `next` 的次序。 */
export const through = (link, a, b, next, c) => next.flatMap((one) => {
  const there = narrow(one, b, c, link[b]);
  return there ? [{ ...narrow(link, b, a, there[b]), [c]: there[c] }] : [];
});
/** 几段一个接一个摆开，从 `at` 起：每一段在 `a` 轴上是它自己，在 `b` 轴上是摆到的地方。 */
export function lay(spans, a, b, at = 0) {
  let next = at;
  return spans.map((span) => {
    const there = spanFrom(next, long(span));
    next = there[1];
    return { [a]: span, [b]: there };
  });
}
/** 同一样东西（`same`）两根轴上都接得上的并成一截。 */
export function seal(links, a, b, same) {
  const out = [];
  for (const link of links) {
    const last = out.at(-1);
    if (last && same(last, link) && last[a][1] === link[a][0] && last[b][1] === link[b][0]) out[out.length - 1] = { ...last, [a]: [last[a][0], link[a][1]], [b]: [last[b][0], link[b][1]] };
    else out.push(link);
  }
  return out;
}

// ---- 拍和秒 ----
//
// 速度表 [[从哪一刻起, 每分钟几拍, 'hold' 到下一点都这么快 | 'line' 匀着变到下一点], …]，「一刻」是轴上的单位，匀着变也照轴上的单位匀
// （按拍的表照拍数匀，按秒的表照秒匀）。同一刻可以有两点：前一段变到这儿，后一段从这儿起。第一点以前照第一点的速度走。

const STILL = 120; // 速度表空着的按它，和音乐软件新建工程一样
/** 每一点到下一点：{ at, bpm, slope（轴上每走一个单位快多少） }。 */
const legs = (tempo) => (tempo.length > 0 ? tempo : [[0, STILL, 'hold']]).map(([at, bpm, shape], n, all) => {
  const next = all[n + 1];
  return { at: n === 0 ? 0 : at, bpm, slope: shape === 'line' && next && next[0] > at ? (next[1] - bpm) / (next[0] - at) : 0 };
});
/** `leg[key]` 不超过 x 的最后一程（都超过就是第一程）。速度点上万时换算很多遍，二分着找。 */
function legAt(list, key, x) {
  let low = 0, high = list.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (list[mid][key] <= x) low = mid;
    else high = mid - 1;
  }
  return list[low];
}
const speed = ({ at, bpm, slope }, x) => bpm + slope * (x - at);
const slopeAt = (leg, d) => (d < 0 ? 0 : leg.slope);

// 一程里从段首走 `d` 个轴单位，另一种单位走了多少（`over`），和反过来（`back`）。
const ACROSS = {
  b: { // 按拍的表，另一种是秒
    over: (leg, d) => (slopeAt(leg, d) === 0 ? (60 * d) / leg.bpm : (60 / leg.slope) * Math.log1p((leg.slope * d) / leg.bpm)),
    back: (leg, e) => (slopeAt(leg, e) === 0 ? (e * leg.bpm) / 60 : (leg.bpm / leg.slope) * Math.expm1((e * leg.slope) / 60)),
  },
  s: { // 按秒的表，另一种是拍
    over: (leg, d) => (leg.bpm * d + (slopeAt(leg, d) * d * d) / 2) / 60,
    back: (leg, e) => (120 * e) / (Math.sqrt(leg.bpm * leg.bpm + 120 * slopeAt(leg, e) * e) + leg.bpm),
  },
};

/** 轴和另一种单位互换：`to(轴上一刻)`、`of(另一种的数)`，都从头数，不舍入。表头一回用到才摆。 */
function scale(unit, tempo) {
  const { over, back } = ACROSS[unit];
  let list = null;
  const table = () => list ??= legs(tempo).reduce((done, leg) => {
    const last = done.at(-1);
    done.push({ ...leg, sum: last ? last.sum + over(last, leg.at - last.at) : 0 });
    return done;
  }, []);
  return {
    to(x) {
      const leg = legAt(table(), 'at', x);
      return leg.sum + over(leg, x - leg.at);
    },
    of(value) {
      const leg = legAt(table(), 'sum', value);
      return leg.at + back(leg, value - leg.sum);
    },
  };
}

const same = (x) => x;
/**
 * 这根轴（`unit`：'b' | 's'）和拍、秒互相换算：`seconds(x)`、`beats(x)` 是轴上一刻从头数几秒、几拍，`from.seconds`、`from.beats` 反过来。
 * 这四个都不舍入：只是过一道手。`axis(秒)` 是 `from.seconds` 归到六位，当轴上的一刻用，不然快过每秒一拍的地方来回差一格。
 */
export function clockOf(unit, tempo) {
  const other = scale(unit, tempo);
  const [seconds, beats] = unit === 'b' ? [other.to, same] : [same, other.to];
  const from = unit === 'b' ? { seconds: other.of, beats: same } : { seconds: same, beats: other.of };
  return { seconds, beats, from, axis: (value) => q(from.seconds(value)) };
}

/** 时间搬动以后的速度表：每一段带着自己段首的速度和段里的变化走。`laid`：原件时间 `on` 对现在 `now` 的几段，照现在的次序。 */
export function tempoAlong(tempo, laid) {
  if (tempo.length === 0) return [];
  const list = legs(tempo), out = [];
  const point = (at, bpm, shape) => {
    const last = out.at(-1);
    if (last && last[1] === bpm && last[2] === 'hold' && shape === 'hold') return; // 没变
    out.push([at, bpm, shape]);
  };
  for (const { on: [start, end], now: [at] } of laid) {
    const first = legAt(list, 'at', start), inner = list.filter((leg) => leg.at > start && leg.at < end);
    for (const leg of [{ ...first, at: start, bpm: speed(first, start) }, ...inner]) point(add(at, sub(leg.at, start)), leg.bpm, leg.slope === 0 ? 'hold' : 'line');
    const last = legAt(list, 'at', sub(end, TICK));
    if (last.slope !== 0) point(add(at, sub(end, start)), speed(last, end), 'hold');
  }
  return out;
}
