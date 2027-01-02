// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 版面：只有这里会算坐标。时间 ↔ x、轨 ↔ y、眼前露着哪些片段、一点是谁、圈到哪一格、一处亮在哪几块、露出来要滚到哪、尺子上画哪几条线。
 * 画、点、圈、气泡的位置都问它。
 *
 * 是一份纯函数：给它编排（`Score`）、屏幕多大（`Screen`）、看着哪（`View`），就是那一刻的版面；没有状态，不碰 DOM，每一帧造一份也不贵。
 * 坐标都从内容那一块的左上角数，不取整：取整是画的人在落笔那一下的事。
 */
import type { MusicAsk, MusicTarget, MusicSpan as Span } from '@openartifactsai/runtime';
import type { Step } from './grid.ts';
import type { Block, Row, Score } from './score.ts';

/** 内容那一块多大；`touch`：手指用的那一套尺寸；`low`：底下是抽屉，底边那条不在，只留时间条的地方；
 * `lift`：底边那几条比平时高出多少；`covered`：底下那张卡片盖住多高。 */
export interface Screen { w: number; h: number; touch: boolean; low?: boolean; lift?: number; covered?: number }
/** 看着哪：轴上一个单位几个像素、左边沿是哪一刻、往下滚了多少像素。 */
export interface View { scale: number; from: number; down: number }
export type At = readonly [x: number, y: number];
export interface Box { x: number; y: number; w: number; h: number }
/** 一点是谁。`head`：轨名列；`bare`：什么都没有的地方。 */
export interface Hit { zone: 'head' | 'ruler' | 'lanes' | 'bare'; at: number; /** 第几条轨，不在轨上是 -1。 */ lane: number; block: Block | null }
/** 按下去的那一点说的是内容上的哪里：滚了、缩了它不变。`lane` 是 -1：标尺上起手，圈的是全部轨。`lanes`：拖圈好的边线，哪几条轨不跟着手变。 */
export interface Grab { at: number; lane: number; lanes?: readonly number[] }
/** 轨那一块切成的一格：在哪、管哪几条轨（含起不含止）、哪一段时间。只滚不缩时同一个 `name` 里的东西一个像素不变，画好了可以留着。 */
export interface Tile extends Box { name: string; lanes: readonly [number, number]; now: Span }
export interface Line { x: number; /** 小节线，别的是拍线。 */ big: boolean; /** 第几小节，或者第几秒。没写的不标。 */ say?: number }

/** 各处多大，照样子定的。 */
const RULER = { touch: 30, mouse: 26 };
const TOP = { touch: 56, mouse: 44 };
const FOOT = { touch: 156, mouse: 166, low: 70 };
const RIGHT = { touch: 8, mouse: 12 };
const LANE = { least: 18, most: 76 };
/** 打开时一拍多宽。 */
const OPEN = 10.4;
/** 一拍最宽放到多少。单条录音是一秒。 */
const MOST = { beat: 136, second: 340 };
/** 一拍宽到这么多，拍线才画得出。 */
const BEATS = 9;
/** 尺子上两个数最少隔多远。 */
const APART = { bar: 34, second: 44 };
/** 露出来的那一处，两边各留这么多。 */
const AROUND = 24;
/** 圈到离边这么近，自己往那边走；每帧最多这么多。 */
const NUDGE = { near: 24, most: 14 };
/** 一格大约多高：轨矮的几条并成一格。 */
const TILE = 300;
/** 拖圈好的边线：边线外头、里头多远以内抓得住。 */
const EDGE = { touch: [30, 22], mouse: [6, 5] } as const;
/** 播着时播放头走到这一页的几成就翻页，翻过来落在几成。 */
const PAGE = { far: 0.94, near: 0.06 };

const SECONDS = [0.1, 0.2, 0.5, 1, 5, 10, 30, 60];
const MARKS = [1, 5, 10, 30, 60, 300, 600, 1800, 3600];
const clamp = (value: number, least: number, most: number): number => Math.max(least, Math.min(most, value));

export interface Layout {
  readonly view: View;
  /** 轨名列多宽、轨从哪儿画起、一条轨多高、尺子在哪。 */
  readonly head: number;
  readonly top: number;
  readonly ruler: Box;
  readonly lane: number;
  /** 画轨的那一块。 */
  readonly body: Box;
  x(at: number): number;
  at(x: number): number;
  y(lane: number): number;
  /** 眼前露着的几条轨，和每条轨露着的片段（下面的在前）。 */
  seen(): { lane: number; y: number; blocks: Block[] }[];
  /** 眼前的几格，每格 `wide` 像素宽。 */
  tiles(wide: number): Tile[];
  /** 一条轨在这一段里的片段（下面的在前）。 */
  blocks(lane: number, now: Span): Block[];
  /** 格线；不给 `now` 就是眼前的。 */
  lines(now?: Span): Line[];
  hit(at: At): Hit;
  /** 圈的时候吸到多大的格；画得出哪一格就吸到哪一格。 */
  readonly step: Step;

  /* ---- 问 `resolve` ---- */

  grab(at: At): Grab;
  /** 点在这一处：先是片段（上面的在前），再是那一刻。一刻吸到格线。 */
  point(at: At): { clips: MusicAsk; moment: MusicAsk } | null;
  /** 从 `grab` 圈到这一点：两头落在哪一格就整格算。 */
  stretch(grab: Grab, at: At): { ask: MusicAsk; now: Span; lanes: readonly number[] };
  /** 这几条轨的这一段；一条都不给是全部轨。 */
  range(now: Span, lanes: readonly number[]): MusicAsk;
  /** 这几条轨，整条。 */
  whole(lanes: readonly number[]): MusicAsk;
  /** 按在圈好的这一段的边线上：接着拖是改长短，另一头不动。 */
  edge(at: At, now: Span, lanes: readonly number[]): Grab | null;
  /** 按在圈好的这一段里头。 */
  inside(at: At, now: Span, lanes: readonly number[]): boolean;
  /** 一段挪到从 `start` 起：哪一头离格线近就照哪一头吸，不出头尾。回它的新起点。 */
  land(now: Span, start: number): number;

  /* ---- 露出来 ---- */

  /** 几截亮在哪几块：同一条轨接得上的并成一块，几条轨一样长的也并。 */
  boxes(targets: readonly MusicTarget[]): Box[];
  /** 这一块在画轨的那一块里露着的那一截；一点都不露是 `null`。 */
  clip(box: Box): Box | null;
  /** 看着哪儿才露得出这几截。已经整个露着就是现在这样；放不下才缩小。 */
  show(targets: readonly MusicTarget[]): View;
  /** 凑近到这几截占满。 */
  close(targets: readonly MusicTarget[]): View;
  /** 播放头快走出右边、或者不在眼前：翻到哪一页。还看得见是 `null`。 */
  turn(at: number): View | null;
  /** 圈的时候手到了左右边上：这一帧往那边走几个像素；不在边上是 0。 */
  nudge(at: At): number;
  /** 轨比放得下的多，能上下滚。 */
  readonly tall: boolean;

  /* ---- 换个地方看 ---- */

  fit(view: View): View;
  pan(dx: number, dy: number): View;
  zoom(by: number, x: number): View;
  /** 整首。 */
  all(): View;
  /** 刚打开时。 */
  open(): View;
}

/** 起点不晚于 `at` 的有几块。 */
function startedBy({ blocks }: Row, at: number): number {
  let [low, high] = [0, blocks.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (blocks[middle]!.from <= at) low = middle + 1;
    else high = middle;
  }
  return low;
}
/** 盖着这一刻、在最上面的那一块。叠着的从上往下找，前面没有一块够得到这儿了就停。 */
export function blockAt(row: Row, at: number): Block | null {
  for (let n = startedBy(row, at) - 1; n >= 0 && row.reach[n]! > at; n -= 1) if (row.blocks[n]!.to > at) return row.blocks[n]!;
  return null;
}
/** 碰着 [from, to) 的几块。 */
export function blocksIn(row: Row, [from, to]: Span): Block[] {
  let [low, high] = [0, row.reach.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (row.reach[middle]! > from) high = middle;
    else low = middle + 1;
  }
  const out: Block[] = [];
  for (let n = low; n < row.blocks.length && row.blocks[n]!.from < to; n += 1) if (row.blocks[n]!.to > from) out.push(row.blocks[n]!);
  return out;
}

/** 从一处滑到另一处的半路上看着哪：大小按倍数匀着变，眼前的东西不会先甩出去再回来。 */
export function between(a: View, b: View, k: number): View {
  const scale = a.scale * (b.scale / a.scale) ** k;
  const from = Math.abs(b.scale - a.scale) < 1e-6 ? a.from + (b.from - a.from) * k : (a.from * a.scale + (b.from * b.scale - a.from * a.scale) * k) / scale;
  return { scale, from, down: a.down + (b.down - a.down) * k };
}

export const NOWHERE: View = Object.freeze({ scale: 0, from: 0, down: 0 });

export function newLayout(score: Score, { w, h, touch, low = false, lift = 0, covered = 0 }: Screen, given: View): Layout {
  const { grid, rows, lanes, length, alone } = score;
  const kind = touch ? 'touch' : 'mouse';
  const count = rows.length;
  const head = alone ? RIGHT[kind] : touch ? (w < 351 ? 48 : 56) : w < 1000 ? 104 : 132;
  const top = TOP[kind] + RULER[kind];
  const room = Math.max(LANE.least, h - top - Math.max(low ? FOOT.low : FOOT[kind] + lift, covered));
  const lane = Math.floor(alone ? clamp(room * 0.62, 70, 320) : clamp(room / Math.max(1, count), LANE.least, LANE.most));
  const wide = Math.max(1, w - head - RIGHT[kind]);
  const body: Box = { x: head, y: top, w: w - head, h: Math.min(room, lane * count) };
  /** 轴上一个单位最少、最多几个像素。 */
  const most = (grid.beaten ? MOST.beat : MOST.second) / grid.beat;
  const least = Math.min(most, wide / Math.max(length, 1e-6));

  const fit = ({ scale, from, down }: View): View => {
    const size = clamp(scale, least, most);
    return { scale: size, from: clamp(from, 0, Math.max(0, length - wide / size)), down: clamp(down, 0, Math.max(0, lane * count - room)) };
  };
  const view = fit(given);
  const { scale, from, down } = view;
  const x = (at: number): number => head + (at - from) * scale;
  const at = (px: number): number => from + (px - head) / scale;
  const y = (n: number): number => top - down + n * lane;
  const laneAt = (py: number): number => clamp(Math.floor((py - top + down) / lane), 0, count - 1);
  const beat = scale * grid.beat;
  const step: Step = grid.beaten ? (beat < 7 ? 'bar' : beat < 28 ? 1 : beat < 56 ? 0.5 : 0.25) : SECONDS.find((one) => one * scale >= 7) ?? 60;
  const sight = (): Span => [Math.max(0, at(head)), Math.min(length, at(w))];

  function zoneOf([px, py]: At): Hit['zone'] {
    if (py < TOP[kind] || py >= body.y + body.h) return 'bare';
    if (px < head) return py >= top && !alone ? 'head' : 'bare';
    return py < top ? 'ruler' : 'lanes';
  }
  const hit = (point: At): Hit => {
    const zone = zoneOf(point);
    const moment = at(point[0]);
    const n = zone === 'head' || zone === 'lanes' ? laneAt(point[1]) : -1;
    return { zone, at: moment, lane: n, block: zone === 'lanes' && moment >= 0 && moment < length ? blockAt(rows[n]!, moment) : null };
  };

  /* ---- 问 `resolve` ---- */

  // 交给它的已经是时间和第几条轨，不是像素：一个单位一「像素」，一条轨一「像素」高。
  const even: MusicAsk['view'] = { from: 0, scale: 1, rows: lanes.map(({ key }, n) => ({ track: key, top: n, bottom: n + 1 })) };
  /** 只列说着的那几条：中间隔着别的轨，也还是一处。 */
  const only = (which: readonly number[]): { view: MusicAsk['view']; y: NonNullable<MusicAsk['hit']['y']> } => ({
    view: { ...even, rows: which.map((n, i) => ({ track: lanes[n]!.key, top: i, bottom: i + 1 })) },
    y: which.length === 1 ? 0.5 : [0.5, which.length - 0.5],
  });
  const range = (now: Span, which: readonly number[]): MusicAsk => {
    if (which.length === 0) return { view: even, hit: { x: [now[0], now[1]] } };
    const { view, y } = only(which);
    return { view, hit: { x: [now[0], now[1]], y } };
  };

  /* ---- 尺子 ---- */

  function lines([left, right]: Span = sight()): Line[] {
    const out: Line[] = [];
    if (length === 0) return out;
    const until = Math.min(length, right);
    if (!grid.beaten) {
      const every = MARKS.find((one) => one * scale >= APART.second) ?? 7200;
      for (let second = Math.ceil(left / every) * every; second < until; second += every) out.push({ x: x(second), big: true, say: second });
      return out;
    }
    const [first] = grid.cell(left, 'bar');
    const bar = (grid.cell(left, 'bar')[1] - first) * scale;
    let every = 1;
    while (every * bar < APART.bar && every < 4096) every *= 2;
    for (let spot = first; spot < until;) {
      const [start, end] = grid.cell(spot, 'bar');
      const n = grid.bar(start) - 1;
      const told = n % every === 0;
      // 小节挤得只剩几个像素时，只画标着数的那几条，中间的整个跳过去。
      if (told || bar >= 4) out.push({ x: x(start), big: true, ...(told ? { say: n + 1 } : {}) });
      if (beat >= BEATS) for (let one = grid.cell(start, 1)[1]; one < end; one = grid.cell(one, 1)[1]) out.push({ x: x(one), big: false });
      spot = bar >= 4 ? end : end + (end - start) * (every - 1 - (n % every));
    }
    return out;
  }

  /* ---- 露出来 ---- */

  const which = new Map(lanes.map(({ key }, n) => [key, n]));
  /** 第几条到第几条（不含），现在的哪一段。 */
  function spread(targets: readonly MusicTarget[]): { from: number; to: number; now: Span }[] {
    const each = new Map<number, [number, number][]>();
    for (const { track, now } of targets) {
      const n = track === undefined ? -1 : which.get(track) ?? null;
      if (n !== null) each.set(n, [...(each.get(n) ?? []), [now[0], now[1]]]);
    }
    const out: { from: number; to: number; now: [number, number] }[] = [];
    for (const [n, spans] of [...each].sort(([a], [b]) => a - b)) {
      const joined: [number, number][] = [];
      for (const span of spans.sort((a, b) => a[0] - b[0])) {
        const last = joined.at(-1);
        if (last && last[1] >= span[0]) last[1] = Math.max(last[1], span[1]);
        else joined.push(span);
      }
      for (const now of joined) {
        const above = n < 0 ? undefined : out.find((one) => one.to === n && one.now[0] === now[0] && one.now[1] === now[1]);
        if (above) above.to = n + 1;
        else out.push(n < 0 ? { from: 0, to: count, now } : { from: n, to: n + 1, now });
      }
    }
    return out;
  }
  function show(targets: readonly MusicTarget[], close = false): View {
    const all = spread(targets);
    if (all.length === 0) return view;
    const [start, end] = [Math.min(...all.map(({ now }) => now[0])), Math.max(...all.map(({ now }) => now[1]))];
    const [upper, lower] = [Math.min(...all.map((one) => one.from)) * lane, Math.max(...all.map((one) => one.to)) * lane];
    const sink = upper >= down && lower <= down + room ? down : lower - upper > room || upper < down ? upper : lower - room;
    if (!close && x(start) >= head - 0.5 && x(end) <= head + wide + 0.5) return fit({ scale, from, down: sink });
    const whole = clamp((wide - AROUND * 2) / Math.max(end - start, 1e-6), least, most);
    const size = close ? whole : Math.min(scale, whole);
    return fit({ scale: size, from: (start + end) / 2 - wide / size / 2, down: sink });
  }

  return {
    view, head, top, lane, body, step, x, at, y, hit, lines, fit,
    tall: lane * count > room,
    nudge([px]) {
      const by = px > w - NUDGE.near ? px - w + NUDGE.near : px < head + NUDGE.near ? px - head - NUDGE.near : 0;
      return clamp(by * 0.6, -NUDGE.most, NUDGE.most);
    },
    show: (targets) => show(targets),
    close: (targets) => show(targets, true),
    turn: (at) => (at >= from && at - from <= (wide * PAGE.far) / scale ? null : fit({ scale, from: at - (wide * PAGE.near) / scale, down })),
    ruler: { x: head, y: TOP[kind], w: w - head, h: RULER[kind] },
    seen() {
      const now = sight();
      const out: { lane: number; y: number; blocks: Block[] }[] = [];
      for (let n = Math.max(0, Math.floor(down / lane)); n < count && y(n) < body.y + body.h; n += 1) out.push({ lane: n, y: y(n), blocks: blocksIn(rows[n]!, now) });
      return out;
    },
    blocks: (n, now) => blocksIn(rows[n]!, now),
    tiles(wide) {
      const many = Math.max(1, Math.floor(TILE / lane));
      const out: Tile[] = [];
      for (let row = Math.floor(down / lane / many); row * many < count && y(row * many) < body.y + body.h; row += 1) {
        const band: readonly [number, number] = [row * many, Math.min(count, (row + 1) * many)];
        for (let column = Math.floor((from * scale) / wide); column * wide < Math.min(length, at(w)) * scale; column += 1) {
          const now: Span = [(column * wide) / scale, ((column + 1) * wide) / scale];
          out.push({ name: `${row} ${column}`, lanes: band, now, x: x(now[0]), y: y(band[0]), w: wide, h: (band[1] - band[0]) * lane });
        }
      }
      return out;
    },
    grab: (point) => ({ at: at(clamp(point[0], head, w)), lane: hit(point).zone === 'ruler' ? -1 : laneAt(point[1]) }),
    point(spot) {
      const { zone, at: moment, lane: n } = hit(spot);
      if ((zone !== 'lanes' && zone !== 'ruler') || moment < 0 || moment >= length) return null;
      const near = grid.near(moment, step);
      const at = near < length ? near : grid.cell(moment, step)[0];
      const y = zone === 'lanes' ? { y: n + 0.5 } : {};
      return { clips: { view: even, hit: { x: moment, ...y } }, moment: { view: even, hit: { x: at, ...y } } };
    },
    stretch(grab, point) {
      const here = at(clamp(point[0], head, w));
      const [first, last] = [grid.cell(Math.min(grab.at, here), step), grid.cell(Math.max(grab.at, here), step)];
      const now: Span = [first[0], last[1]];
      const other = laneAt(point[1]);
      const top = Math.min(grab.lane, other);
      const which = grab.lanes ?? (grab.lane < 0 ? [] : Array.from({ length: Math.abs(grab.lane - other) + 1 }, (_, n) => top + n));
      return { now, lanes: which, ask: range(now, which) };
    },
    range,
    whole(which) {
      const { view, y } = only(which);
      return { view, hit: { y } };
    },
    edge([px, py], now, which) {
      if (zoneOf([px, py]) !== 'lanes' || (which.length > 0 && !which.includes(laneAt(py)))) return null;
      const [out, into] = EDGE[kind];
      const [left, right] = [x(now[0]), x(now[1])];
      // 圈得很窄时两头的里侧各让一半，中间还按得到。
      const inside = Math.min(into, (right - left) / 3);
      const near = (gap: number): boolean => gap >= -out && gap <= inside;
      const [start, end] = [near(px - left), near(right - px)];
      if (!start && !end) return null;
      const last = Math.max(now[0], now[1] - 1e-6);
      return { at: end && (!start || right - px < px - left) ? now[0] : last, lane: which[0] ?? -1, lanes: which };
    },
    inside: ([px, py], now, which) => zoneOf([px, py]) === 'lanes' && (which.length === 0 || which.includes(laneAt(py))) && px >= x(now[0]) && px <= x(now[1]),
    land(now, start) {
      const [long, last] = [now[1] - now[0], length - (now[1] - now[0])];
      const free = clamp(start, 0, last);
      const [front, back] = [grid.near(free, step), grid.near(free + long, step) - long];
      return clamp(Math.abs(front - free) <= Math.abs(back - free) ? front : back, 0, last);
    },
    clip(box) {
      const [left, over] = [Math.max(head, box.x), Math.max(top, box.y)];
      const [right, under] = [Math.min(w, box.x + box.w), Math.min(top + body.h, box.y + box.h)];
      return right > left && under > over ? { x: left, y: over, w: right - left, h: under - over } : null;
    },
    boxes: (targets) => spread(targets).map(({ from: one, to, now }) => ({ x: x(now[0]), y: y(one), w: (now[1] - now[0]) * scale, h: (to - one) * lane })),
    pan: (dx, dy) => fit({ scale, from: from - dx / scale, down: down - dy }),
    zoom(by, px) {
      const size = clamp(scale * by, least, most);
      return fit({ scale: size, from: at(px) - (px - head) / size, down });
    },
    all: () => fit({ scale: 0, from: 0, down }),
    open: () => fit({ scale: grid.beaten ? OPEN / grid.beat : 0, from: 0, down: 0 }),
  };
}
