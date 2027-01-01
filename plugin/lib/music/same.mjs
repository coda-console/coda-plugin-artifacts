// 写出来的工程和要的是不是一回事：拿读工程的那套读法把写出来的再认一遍，和原件的重放逐段对。不引 node:。
// 对不上回一句话（说得出是哪条轨、哪几拍），对得上回 null。写的那一头（rewrite.mjs）怎么写的，这里一概不问。
import { between, curveOf, valueOf } from './curve.mjs';
import { number, text } from './daw.mjs';
import { everyone, mentions, opened, REFERENCES } from './xml.mjs';
import { project } from '../timeline/plan.mjs';
import { clockOf, TICK } from '../timeline/q.mjs';

const NEAR = TICK * 1.5;
/** 素材时间差多少还算同一处：一帧的一半（48,000 一秒）。 */
const HALF_FRAME = 1e-5;
const near = (a, b, slack = NEAR) => Math.abs(a - b) <= slack;

/** 听不出来的一丝（拍或秒）：比它短的一截只对在哪、是谁，不问放着什么。 */
const BLINK = 1e-3;

/** 不到这么长的一截是舍入剩下的碎屑，不算有东西。 */
const SPECK = TICK * 10;

/** 一扇窗自己的几个属性：收窄、搬动时本来就要改的。 */
const WINDOW = new Set(['time', 'duration', 'playStart', 'playStop', 'fadeInTime', 'fadeOutTime']);
const sameBytes = (a, b) => a.length === b.length && a.every((one, n) => one === b[n]);
/** 两个元素除了编号一样不一样。抄出来的第二份编号另起，是「原号-几」。`texts` 是两边的原文：里头不留的按字节比，字节不一样才打开来比。 */
function alike(a, b, texts, loose = WINDOW) {
  const names = [...new Set([...a.attrs.keys(), ...b.attrs.keys()])].filter((name) => !loose.has(name));
  const same = names.every((name) => {
    const [x, y] = [a, b].map(({ attrs }) => attrs.get(name)?.value);
    return x === y || ((name === 'id' || REFERENCES.includes(name)) && y?.startsWith(`${x}-`));
  });
  if (!same || a.name !== b.name || a.filled !== b.filled) return false;
  if (a.filled) {
    if (sameBytes(...[a, b].map(({ openEnd, closeStart }, n) => texts[n].subarray(openEnd, closeStart)))) return true;
    if (![a, b].every((one, n) => mentions(texts[n], one))) return false;
    [a, b] = [a, b].map((one, n) => opened(texts[n], one));
  }
  return a.children.length === b.children.length && a.children.every((child, n) => alike(child, b.children[n], texts, new Set()));
}

/**
 * 每条轨现在有东西的几截 [{ place（哪个放置来的）, was, now }]，照先后。同一个放置里搬了一样远、挨着的接成一截，不分是里面哪一段、循环第几遍：
 * 循环认成一个片段还是一遍遍摊开、各遍的界差几格，换个入点就可能换个认法。里面放得对不对由 `sounds` 照原文一刻刻问。
 */
function lanesOf({ daw, t }, plan) {
  const places = new Map(daw.tracks.flatMap((track) => track.clips.map((clip, n) => [`${track.key}-${n + 1}`, clip.place])));
  const runs = (place, pieces) => {
    const out = [];
    for (const { was, now } of pieces.toSorted((a, b) => a.was[0] - b.was[0])) {
      const last = out.findLast((one) => near(one.now[0] - one.was[0], now[0] - was[0]));
      if (last && was[0] <= last.was[1] + NEAR) {
        if (was[1] > last.was[1]) Object.assign(last, { was: [last.was[0], was[1]], now: [last.now[0], now[1]] });
      } else out.push({ place, was, now });
    }
    return out.filter(({ now: [from, to] }) => to - from > SPECK);
  };
  return new Map([...plan.lanes].map(([key, pieces]) => [key, [...Map.groupBy(pieces, ({ clip }) => places.get(clip))].flatMap(([place, list]) => runs(place, list)).sort((a, b) => a.now[0] - b.now[0])]));
}

/** 一截里要对的几刻，从它开头数：两头、中间几处，和速度拐弯的地方。 */
function momentsOf(length, knots) {
  const edge = Math.min(1e-3, length / 8);
  return [edge, length / 4, length / 2, (length * 3) / 4, length - edge, ...knots.filter((x) => x > edge && x < length - edge)];
}

const UNIT = { b: 'beats', s: 'seconds' };
/** 一个放置里有没有按另一种时间走的内容（按拍编排里的秒，或反过来）：有才和速度有关。`axis` 是编排的单位。 */
export const drifts = ({ unit, element }, axis) => unit !== UNIT[axis] || [...everyone(element)].some((one) => one !== element && one.name === 'Clip'
  && (text(one, 'contentTimeUnit') ?? (one.children.some(({ name }) => name === 'Audio' || name === 'Video') ? 'seconds' : UNIT[axis])) !== UNIT[axis]);

/** 原来的 [from, to] 搬了 `by` 以后，是不是每一程都还一样快。两张速度表的拐弯处都量一遍。 */
export function steady(was, now, [from, to], by) {
  const at = [from, to, ...was.tempo.map(([x]) => x), ...now.tempo.map(([x]) => x - by)].filter((x) => x >= from && x <= to).sort((a, b) => a - b);
  const walked = ({ unit, tempo }, shift) => { const other = clockOf(unit, tempo)[unit === 'b' ? 'seconds' : 'beats']; return at.map((x) => other(x + shift) - other(from + shift)); };
  const [a, b] = [walked(was, 0), walked(now, by)];
  return a.every((x, n) => near(x, b[n], HALF_FRAME));
}

function lanesDiffer(was, now, plan) {
  const wanted = lanesOf(was, plan), got = lanesOf(now, project(now.t, []));
  const pairs = new Map(), says = was.t.unit === 'b' ? '拍' : '秒';
  const same = (a, b) => {
    if (!pairs.has(b)) pairs.set(b, new Map());
    const known = pairs.get(b);
    if (!known.has(a)) known.set(a, alike(a.element, b.element, [was.bytes, now.bytes]));
    return known.get(a);
  };
  const sounds = (one, two) => {
    const knots = [...was.t.tempo.map(([at]) => at - one.was[0]), ...now.t.tempo.map(([at]) => at - two.was[0])];
    const length = one.now[1] - one.now[0];
    const agree = (x) => {
      const [a, b] = [was.daw.sounding(one.place, one.was[0] + x), now.daw.sounding(two.place, two.was[0] + x)];
      return a.length === b.length && a.every((piece, n) => piece.media === b[n].media && piece.level === b[n].level && piece.leaf.name === b[n].leaf.name && near(piece.in, b[n].in, HALF_FRAME));
    };
    // 对不上的可能正踩在循环一遍和下一遍的接缝上，两边的零头差一丝就分在两侧：往中间挪一点再问一回，还对不上就是不一样。
    return length <= BLINK || momentsOf(length, knots).every((x) => agree(x) || agree(x + Math.sign(length / 2 - x || 1) * Math.min(BLINK, length / 4)));
  };
  /** 原来那里和现在这里的快慢不一样。从内容的第 0 刻数起：藏在开头以前的那截里是多快，里面按另一种时间走的也跟着它。 */
  const faster = ({ place, was: on, now: to }) => {
    const { clock } = was.daw, start = clock.from[place.unit](clock[place.unit](on[0]) - place.down(place.frame.of(on[0])));
    return !steady(was.t, now.t, [Math.min(start, on[0]), on[1]], to[0] - on[0]);
  };
  const why = was.t.unit === 'b' ? '里面的录音没跟着拍子拉伸' : '里面的内容跟着拍子走，编排却是按秒记的';
  for (const { key, name } of was.daw.tracks) {
    const left = [...got.get(key)], where = ([from, to]) => `「${name || key}」改完以后的第 ${from}～${to} ${says}`;
    for (const one of wanted.get(key)) {
      const two = left.find((spot) => near(spot.now[0], one.now[0]) && near(spot.now[1], one.now[1]) && same(one.place, spot.place) && sounds(one, spot));
      if (!two) return where(one.now) + (drifts(one.place, was.t.unit) && faster(one) ? `和它原来待的地方速度不一样，${why}，搬过去放的就不是原来那一截` : '写出来的样子和要的对不上');
      left.splice(left.indexOf(two), 1);
    }
    if (left.length > 0) return `${where(left[0].now)}多出来一截`;
  }
  return null;
}

/** 大家的时间上挂着的：每一段里取几刻，原件那一刻的和写出来的那一刻的一样。 */
function timeDiffers(was, now, { segs, tempo }) {
  const [before, after] = [was, now].map(({ daw }) => daw.timed);
  const marked = (list, at) => list.map(([x, title]) => [at(x), title]).filter(([x]) => x !== null).sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : 1));
  const moved = (x) => {
    const seg = segs.find(({ on }) => on[0] <= x && x < on[1]);
    return seg ? seg.now[0] + x - seg.on[0] : null;
  };
  const [marks, got] = [marked(was.daw.marks, moved), marked(now.daw.marks, (x) => x)];
  if (marks.length !== got.length || marks.some(([x, title], n) => title !== got[n][1] || !near(x, got[n][0]))) return '标记和要的对不上';

  /** 一刻落在速度表的哪一程，那时多快。 */
  const speed = (table, x) => {
    const n = Math.max(0, table.findLastIndex(([at]) => at <= x)), [at, bpm, shape] = table[n], next = table[n + 1];
    return shape === 'line' && next ? bpm + ((next[1] - bpm) * (x - at)) / (next[0] - at) : bpm;
  };
  const knots = [...new Set([...tempo, ...now.t.tempo].map(([at]) => at))].sort((a, b) => a - b);
  for (const [n, at] of knots.entries()) {
    const room = (knots[n + 1] ?? at + 2) - at;
    if (room > NEAR * 4 && [0.01, 0.5, 0.99].some((part) => !near(speed(tempo, at + room * part), speed(now.t.tempo, at + room * part), 1e-3))) return '速度和要的对不上';
  }

  const rest = (list) => list.filter(({ what }) => what === 'points' || what === 'meter');
  const pairs = rest(before).map((one, n) => [one, rest(after)[n]]);
  if (pairs.length !== rest(after).length) return '自动化和要的对不上';
  /** 一组点在一刻的值：直着变的是数，别的是原话；头一点以前没有。 */
  const valueAt = (list, unit, clock, x) => {
    const n = list.findLastIndex(({ at }) => at <= x), one = list[n];
    if (!one) return null;
    return one.line && list[n + 1] ? between(one, list[n + 1], clock[unit](x)) : number(one.child, 'value') ?? valueOf(one.child);
  };
  for (const [one, two] of pairs) {
    const [a, b] = [curveOf(one, was.daw.clock), curveOf(two, now.daw.clock)];
    if (typeof a === 'string' || typeof b === 'string') {
      // 读不准的只有在大家的时间没动时才写得到这里：原样就是对的。
      if (a !== b || !alike(one.element, two.element, [was.bytes, now.bytes], new Set())) return '自动化认不回来';
      continue;
    }
    for (const { on, now: there } of segs) {
      const edges = [...new Set([on[0], Math.min(on[1], Math.max(on[0], a.at(-1)?.at ?? 0) + 2), ...a.map(({ at }) => at).filter((at) => at > on[0] && at < on[1])])].sort((x, y) => x - y);
      for (const [n, from] of edges.slice(0, -1).entries()) for (const part of [0.01, 0.5, 0.99]) {
        const room = edges[n + 1] - from;
        if (room < NEAR * 200) continue;
        const at = from + room * part, [x, y] = [valueAt(a, one.unit, was.daw.clock, at), valueAt(b, two.unit, now.daw.clock, at - on[0] + there[0])];
        // 拍号头一点以前照工程开头写的，另由 meter 那张表对。
        if (x === null && (one.what === 'meter' || y === null)) continue;
        // 一刻差两格，值能差多少就容多少：陡的地方差一格也差很多。
        const reach = typeof x === 'number' ? [-2, 0, 2].map((ticks) => valueAt(a, one.unit, was.daw.clock, at + ticks * TICK)).filter((value) => typeof value === 'number') : [], loose = 1e-6 * Math.max(1, Math.abs(x));
        const held = typeof x === 'number' && typeof y === 'number' ? y >= Math.min(...reach) - loose && y <= Math.max(...reach) + loose : x === y;
        if (!held) return `${one.what === 'meter' ? '拍号' : one.track ? `「${one.track.name || one.track.key}」的自动化` : '自动化'}和要的对不上`;
      }
    }
  }
  return null;
}

/** 轨：还是那几条，音量、静音是要的那样。 */
function tracksDiffer(was, now) {
  if (was.daw.tracks.length !== now.daw.tracks.length) return '轨的条数变了';
  for (const [n, track] of was.daw.tracks.entries()) {
    const other = now.daw.tracks[n], { gain, mute } = was.documents.get(`tracks/${track.key}`);
    if (['key', 'name', 'kind', 'up'].some((name) => track[name] !== other[name])) return `「${track.name || track.key}」认不回来`;
    if (!near(other.level, gain ?? track.level, NEAR)) return `「${track.name || track.key}」的音量和要的对不上`;
    if (other.muted !== (mute ?? track.muted)) return `「${track.name || track.key}」的静音和要的对不上`;
  }
  return null;
}

/** 编号：没有新重的；原来指得着的都还指得着。 */
function idsDiffer(was, now) {
  const [before, after] = [was, now].map(({ bytes, root }) => {
    const ids = new Set(), refs = new Set();
    // 插件的参数不看里头：写的时候不碰它们，另起的编号也避开了。
    const all = [...everyone(root)].flatMap((one) => (one.name === 'Notes' && mentions(bytes, one) ? [...everyone(opened(bytes, one))] : [one]));
    let twice = 0;
    for (const { attrs } of all) {
      const id = attrs.get('id')?.value;
      if (ids.has(id)) twice += 1;
      if (id !== undefined) ids.add(id);
      for (const name of REFERENCES) if (attrs.has(name)) refs.add(attrs.get(name).value);
    }
    return { ids, refs, twice };
  });
  if ([...after.refs].some((id) => before.ids.has(id) && !after.ids.has(id))) return '要去掉的那一段里的内容，别的片段也引用着';
  return after.twice > before.twice ? '里面的编号本来就重了，抄成两段分不清' : null;
}

/** `was`：{ bytes, root, daw, t, plan, time, documents }，原件和要的；`now`：{ bytes, root, daw, t }，写出来再认的。 */
export const differs = (was, now) => tracksDiffer(was, now) ?? idsDiffer(was, now) ?? lanesDiffer(was, now, was.plan) ?? timeDiffers(was, now, was.time);
