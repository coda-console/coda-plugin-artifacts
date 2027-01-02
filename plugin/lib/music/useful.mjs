// 「请助手做」的一个词眼下有没有用，和它要问的「哪里没声」。只看编排、谱（sheet.mjs）和波形（sound.mjs 的 PEAKS）：助手读到的 `quiet` 也从这里来，两边说得才一样。不引 node:。
// 词的编号在 editor-kit 的 ask/music.ts；每个词怎么做在技能 music 的 references/asks.md，那里做到多少和这里的线是一起定的。
import { lights, tracksOf, under } from '../timeline/places.mjs';
import { clockOf, gather, TICK } from '../timeline/q.mjs';
import { index } from './documents.mjs';
import { adjustable, isSingle } from './edit.mjs';
import { newGrid } from './grid.mjs';
import { levelsOf, rateOf, sheetOf } from './sheet.mjs';

/** 一格多长：十分之一秒。平均多响（loud.mjs）也照这个格子分。 */
export const CELLS = 10;
/** 波形一秒几个数（sound.mjs 的 PEAKS，测试核对）。 */
const TOPS = 100;
/** 比满幅低 50 分贝以下的当没声。 */
export const FLOOR = 10 ** (-50 / 20);
/** 第 `n` 格从第几帧起。 */
export const cellAt = (n, rate) => Math.ceil((n * rate) / CELLS);
/** `length` 帧一共几格。 */
export const cellsIn = (length, rate) => Math.ceil((length * CELLS) / rate);

/** 波形（一对一对的 [最低, 最高]，16 位）→ 每 10 毫秒最响多少，0 到 1。 */
export function topsOf(pairs) {
  const out = new Float32Array(pairs.length >> 1);
  for (let n = 0; n < out.length; n += 1) out[n] = Math.min(1, Math.max(-pairs[n * 2], pairs[n * 2 + 1]) / 32_767);
  return out;
}

/** 一片谱里第 from 到 to 帧最响多少。录音比这一片短的那一截没有声音。 */
function topIn(tops, rate, from, to) {
  let top = 0;
  for (let n = Math.max(0, Math.floor((from * TOPS) / rate)), end = Math.min(tops.length, Math.ceil((to * TOPS) / rate)); n < end; n += 1) if (tops[n] > top) top = tops[n];
  return top;
}

/** 低于 FLOOR 的格子连着够 `least` 秒的几段，[第几帧, 第几帧]。 */
function runs(cells, { rate, length }, least) {
  const out = [];
  for (let n = 0, from = -1; n <= cells.length; n += 1) {
    const still = n < cells.length && cells[n] < FLOOR;
    if (still && from < 0) from = n;
    if (still || from < 0) continue;
    const span = [cellAt(from, rate), Math.min(length, cellAt(n, rate))];
    if (span[1] - span[0] >= least * rate) out.push(span);
    from = -1;
  }
  return out;
}

/**
 * `sheet`：sheetOf 给的谱；`levels`：levelsOf 给的每条轨多响；`topsFor(录音)`：那一段的 {@link topsOf}，还没取到是 null。`least`：连着几秒才算。
 * 回 { tracks: Map(轨 → 没声的几段), all: 全部轨都没声的几段 }，都是现在的第几帧；有一段录音的波形还没到就是 null：说不准的时候不说有空白。
 * 放不出来的（音符、拉伸过的、录音丢了的）当有声，不据它说那里空着；静音的轨当没声。几条轨叠起来照各自最响的相加，只会少认，不会认错。
 */
export function quietOf(sheet, levels, topsFor, { least = 1 } = {}) {
  const { rate, length, lanes, lacks, frameAt } = sheet, count = cellsIn(length, rate);
  const tracks = new Map([...levels.keys()].map((track) => [track, new Float32Array(count)]));
  for (const { track, pieces } of lanes) {
    const level = levels.get(track) ?? 0, sum = tracks.get(track), row = new Float32Array(count);
    if (level === 0) continue;
    for (const { start, end, media, from } of pieces) {
      const tops = topsFor(media);
      if (!tops) return null;
      for (let n = Math.floor((start * CELLS) / rate); n < count && cellAt(n, rate) < end; n += 1) {
        const [a, b] = [Math.max(start, cellAt(n, rate)), Math.min(end, cellAt(n + 1, rate))];
        if (a < b) row[n] = Math.max(row[n], topIn(tops, rate, from + a - start, from + b - start));
      }
    }
    for (let n = 0; n < count; n += 1) sum[n] += row[n] * level;
  }
  for (const { track, span } of lacks) {
    if (!levels.get(track)) continue;
    tracks.get(track).fill(Infinity, Math.floor((frameAt(span[0]) * CELLS) / rate), Math.ceil((frameAt(span[1]) * CELLS) / rate));
  }
  const all = new Float32Array(count);
  for (const cells of tracks.values()) for (let n = 0; n < count; n += 1) all[n] += cells[n];
  return { tracks: new Map([...tracks].map(([track, cells]) => [track, runs(cells, sheet, least)])), all: runs(all, sheet, least) };
}

// ---- 哪个词用得上 ----

/** 长过这么多秒才说「剪到半分钟」。 */
const LONG = 40;
/** 长过这么多秒才比得出忽大忽小。 */
const SWAY = 8;
/** 没有拍子的工程，一小节算这么多秒。 */
const BAR = 2;
/** 单条录音里没声多久算空得太久：中间、开头、结尾，秒。 */
const EMPTY = { middle: 2, head: 1, tail: 3 };
/** 差不到这么多秒的算同一刻。 */
const SAME = 0.02;

/** 每条没静音的轨上，一个片段从哪放到哪：循环的几遍、剪过又接上的是一截。先后排好，`reach[n]` 是前 n+1 截最晚到哪。 */
function runsOf(t, plan, levels) {
  const off = new Set(t.clips.filter(({ level }) => level === 0).map(({ key }) => key)), out = [];
  for (const [track, pieces] of plan.lanes) {
    if (!levels.get(track)) continue;
    const last = new Map(), runs = [];
    for (const { clip, now } of pieces) {
      if (off.has(clip)) continue;
      const had = last.get(clip);
      if (had && now[0] - had[1] <= TICK) had[1] = Math.max(had[1], now[1]);
      else {
        last.set(clip, [now[0], now[1]]);
        runs.push(last.get(clip));
      }
    }
    runs.sort((a, b) => a[0] - b[0]);
    let far = -Infinity;
    if (runs.length > 0) out.push({ runs, reach: runs.map(([, to]) => (far = Math.max(far, to))) });
  }
  return out;
}

/** 认得出几处段界，开头结尾不算：工程的标记，和过半在响的轨同在一条小节线上换片段的地方。数到 `most` 为止。 */
function bounds(marks, { t, plan, grid, levels }, most) {
  const found = [], clock = clockOf(t.unit, plan.tempo), seconds = (at) => clock.seconds(at), near = (a, b) => Math.abs(seconds(a) - seconds(b)) <= SAME;
  const add = (at) => {
    if (!near(at, 0) && !near(at, plan.length) && !found.some((one) => near(one, at))) found.push(at);
    return found.length >= most;
  };
  for (const [at] of plan.toNow(marks.map(([at]) => [at, at + TICK]))) if (add(at)) return found.length;
  const lanes = runsOf(t, plan, levels), turns = new Map();
  lanes.forEach(({ runs }, n) => {
    for (const edge of runs.flat()) {
      const line = grid.beaten ? grid.near(edge, 'bar') : Math.round(edge / SAME) * SAME;
      if (near(edge, line)) turns.set(line, (turns.get(line) ?? new Set()).add(n));
    }
  });
  /** 这一刻前后它在响：起点不晚于它的里头，有一截到得了它。 */
  const on = ({ runs, reach }, at) => {
    let [low, high] = [0, runs.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (seconds(runs[middle][0]) <= seconds(at) + SAME) low = middle + 1;
      else high = middle;
    }
    return low > 0 && seconds(reach[low - 1]) >= seconds(at) - SAME;
  };
  for (const [at, who] of turns) if (who.size * 2 > lanes.filter((lane) => on(lane, at)).length && add(at)) break;
  return found.length;
}

/**
 * 眼前这一份上，页面要问的三样。同一份编排、波形没有新到的，留着这一个接着问：算过的不再算。
 * `tops(录音)`：那一段的 {@link topsOf}，还没取到是 null；`dead(录音)`：放不了的。
 * `places` 是说着的几处，和批注存的一样（样子见 timeline/README.md「一处」）；空的是整首、整条录音。
 * - kindOf → 词表里的哪一类：单条录音总是 `recording`；混着说的当一段时间；
 * - outer → 外面一圈的那一处，整份是 `{ whole: true }`，没有是 null：时间、片段往外是它在的那几条轨，轨往外是整首；
 * - useful(编号, places) → 出不出。音乐没有差一步就用得上的词。波形没到、说不准有没有空白的，不出。
 */
export function asksOn({ documents, plan, tops, dead = () => false }) {
  const t = index(documents), timeline = documents.get('timeline'), single = isSingle(documents), levels = levelsOf(documents);
  const once = (make) => { let got; return () => (got ??= { is: make() }).is; };
  const grid = once(() => newGrid(timeline, plan));
  const sheet = once(() => sheetOf(t, plan, rateOf(timeline.media), ({ media }) => (media.startsWith('unread:') || dead(media) ? '放不出来' : null)));
  const quiet = once(() => quietOf(sheet(), levels, tops)?.all ?? null);
  /** 放得出声的轨。 */
  const heard = once(() => [...new Set(sheet().lanes.filter(({ track, pieces }) => levels.get(track) > 0 && pieces.length > 0).map(({ track }) => track))]);
  const able = once(() => heard().filter((track) => adjustable(documents.get(`tracks/${track}`))));
  const targetsOf = (places) => (places.length === 0 ? [{ now: [0, plan.length] }] : places.flatMap((place) => { const here = under(place, plan.src); return here ? lights(here, plan) : []; }));
  const framesOf = ({ now: [from, to] }) => [sheet().frameAt(from), to >= plan.length ? sheet().length : sheet().frameAt(to)];
  /** 说着的那几处放得出声的一共几秒；几条轨一起响的只算一遍。 */
  const sounding = (places) => {
    const spans = targetsOf(places).flatMap((one) => {
      const [from, to] = framesOf(one);
      return sheet().lanes.filter(({ track }) => levels.get(track) > 0 && (one.track === undefined || one.track === track))
        .flatMap(({ pieces }) => pieces.map(({ start, end }) => [Math.max(start, from), Math.min(end, to)]).filter(([start, end]) => start < end));
    });
    return gather(spans).reduce((sum, [start, end]) => sum + end - start, 0) / sheet().rate;
  };
  const gaps = once(() => heard().length > 0 && (quiet() ?? []).some(([start, end]) => {
    const bar = grid().beaten ? grid().cell(sheet().timeAt((start + end) / 2), 'bar').map(grid().seconds) : [0, BAR];
    return (end - start) / sheet().rate >= bar[1] - bar[0] - 2 / CELLS; // 两头各差不到一格
  }));
  const half = once(() => sheet().length / sheet().rate > LONG && bounds(timeline.marks ?? [], { t, plan, grid: grid(), levels }, 2) >= 2);
  const empty = (places) => targetsOf(places).some((one) => {
    const [from, to] = framesOf(one), { length, rate } = sheet();
    return (quiet() ?? []).some(([start, end]) => (Math.min(end, to) - Math.max(start, from)) / rate >= (start === 0 ? EMPTY.head : end === length ? EMPTY.tail : EMPTY.middle));
  });
  const WORDS = {
    dials: () => able().length >= 2,
    'length.half': half,
    'length.gaps': gaps,
    'length.pick': () => half() || gaps(),
    'level.voice': () => heard().length >= 2 && able().length > 0,
    'check.clip': (places) => sounding(places) > 0,
    'check.jump': (places) => sounding(places) > SWAY,
    'check.empty': empty,
  };
  const kindOf = (places) => (single ? 'recording' : places.length === 0 ? 'whole' : places.every((place) => (under(place, plan.src) ?? place).tracks) ? 'track' : 'time');
  return {
    kindOf,
    outer(places) {
      if (places.length === 0) return null;
      const targets = targetsOf(places), all = { whole: true };
      if (single) return targets.some(({ now }) => now[0] === 0 && now[1] === plan.length) ? null : all;
      const tracks = new Set(targets.map(({ track }) => track));
      return kindOf(places) === 'track' || tracks.size === 0 || tracks.has(undefined) || tracks.size === plan.lanes.size ? all : tracksOf(plan.src, [...tracks]);
    },
    useful: (id, places) => Object.hasOwn(WORDS, id) && WORDS[id](places),
  };
}
