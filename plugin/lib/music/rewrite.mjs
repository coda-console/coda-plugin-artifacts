// 把记着的改动写进 project.xml：每次都从原件重放，在原文上只换那几段字节，别的一个字节不动。不引 node:。
//
// 写法只有一种：编排里最外层的 <Clip> 当成一扇窗，要哪一截就抄一份，收窄两头（time、duration、playStart）；里面套着什么、绕着什么都不拆。
// 全轨的剪、挪搬的是时间，速度、拍号、标记、轨上的自动化跟着走，接缝上补点；只动几条轨的，这些都留在原处。
// 写完照读工程的那套读法再认一遍，和重放的逐段对（same.mjs）：对不上就整步不写。拿不准的在动手之前就说不行，说是哪条轨。
import { BufferError } from '../errors.mjs';
import { between, curveOf, valueOf } from './curve.mjs';
import { CLOSED, DAW_LIMITS, DawError, kid, number, readProject, SAY, text } from './daw.mjs';
import { documentsOf, index } from './documents.mjs';
import { unsound } from './edit.mjs';
import { differs, drifts, steady } from './same.mjs';
import { everyone, everyoneIn, idsWithin, mentions, opened, parseXml, REFERENCES, XML_LIMITS, XmlError } from './xml.mjs';
import { equal } from '../proposal/values.mjs';
import { project } from '../timeline/plan.mjs';
import { clockOf, gather, lay, q, sub, tempoAlong, TICK } from '../timeline/q.mjs';

/** 差不到一格半的当同一刻：原文里的数比六位长。 */
const NEAR = TICK * 1.5;
/** 正好是六位小数、只差浮点零头的，写成六位。 */
const neat = (x) => (Math.abs(x - q(x)) < 1e-9 ? q(x) : x);
const cannot = (why) => new BufferError('invalid', `这一步写不进工程文件，没做：${why}`);

const utf8 = new TextEncoder();
const escaped = (value) => String(value).replace(/[&<>"'\t\r\n]/g, (one) => `&#${one.charCodeAt(0)};`);

// ---- 在原文上换几段 ----

/** 原文 [from, to) 里把 `swaps`（[{ from, to, by: 字节 | 字 }]，互不叠着）换掉。 */
function splice(bytes, from, to, swaps) {
  const parts = [];
  let at = from;
  for (const swap of swaps.toSorted((a, b) => a.from - b.from)) {
    parts.push(bytes.subarray(at, swap.from), typeof swap.by === 'string' ? utf8.encode(swap.by) : swap.by);
    at = swap.to;
  }
  return joined([...parts, bytes.subarray(at, to)]);
}
function joined(parts) {
  const out = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
  parts.reduce((at, part) => (out.set(part, at), at + part.length), 0);
  return out;
}
/** 换一个元素的几个属性；原来没有的加在标签末尾。一样的不换。 */
function attributes(element, set) {
  return Object.entries(set).flatMap(([name, value]) => {
    const old = element.attrs.get(name), by = String(value);
    if (old?.value === by) return [];
    if (old) return [{ from: old.from, to: old.to, by: escaped(by) }];
    const end = element.openEnd - (element.closeStart === null ? 2 : 1);
    return [{ from: end, to: end, by: ` ${name}="${escaped(by)}"` }];
  });
}

/**
 * 重排一个元素里从 `first` 起的儿子：`items` 是 [{ child: 原来是哪一个, by: 字节 }]，照新的先后；同一个可以来几份，也可以不来。
 * 每一份带着它前面那点空白、注释。
 */
function refilled(bytes, element, first, items) {
  const { children } = element, edge = (n) => children[n - 1]?.end ?? element.openEnd;
  const lead = new Map(children.map((child, n) => [child, bytes.subarray(edge(n), child.start)]));
  return { from: edge(first), to: children.at(-1).end, by: joined(items.flatMap(({ child, by }) => [lead.get(child), by])) };
}

// ---- 时间 ----

/** 认出来的工程 → 三种文档。录音记引用名，不用读录音。 */
const recognised = (daw, src) => documentsOf(daw, src, new Map([...daw.refs.keys()].map((name) => [name, { hash: name }])));
const shapeOf = (daw, src) => index(recognised(daw, src));

/**
 * 原件时间对现在的几段 [{ on, now }]，最后一段一直到头：末尾以后的速度点、标记也跟着走。
 * `moved` 是大家的时间动没动过；`clock` 是改完以后拍和秒怎么换；`turns` 是速度变不变，`tables` 是原来和改完以后的速度表。
 */
function timeOf(t, plan, daw) {
  const segs = lay(plan.length > 0 ? plan.toThen([0, plan.length]) : [], 'on', 'now');
  const last = segs.at(-1), far = DAW_LIMITS.time * 2;
  if (last?.on[1] === t.length) segs[segs.length - 1] = { on: [last.on[0], far], now: [last.now[0], far] };
  else segs.push({ on: [t.length, far], now: [plan.length, far] });
  const moved = segs.length > 1 || segs[0].on[0] !== segs[0].now[0];
  const tempo = moved ? tempoAlong(t.tempo, segs) : t.tempo;
  return { segs, moved, tempo, axis: t.unit, tables: [t, { unit: t.unit, tempo }], turns: t.tempo.length > 1, was: daw.clock, clock: moved ? clockOf(t.unit, tempo) : daw.clock };
}

// ---- 片段 ----

/** 这条轨上现在放着的几截，照先后；`crowded` 问一段时间里有没有搬法不一样的内容。 */
function laneOf(pieces, clips) {
  const list = pieces.map(({ clip, was, now }) => ({ place: clips.get(clip).place, was, now, by: sub(now[0], was[0]) })).sort((a, b) => a.now[0] - b.now[0]);
  const reach = [];
  for (const { now } of list) reach.push(Math.max(reach.at(-1) ?? -Infinity, now[1]));
  return {
    list,
    crowded([start, end], by) {
      let [low, high] = [0, list.length];
      while (low < high) {
        const mid = (low + high) >> 1;
        if (reach[mid] > start) high = mid;
        else low = mid + 1;
      }
      for (; low < list.length && list[low].now[0] < end; low += 1) if (list[low].by !== by && list[low].now[1] > start) return true;
      return false;
    },
  };
}

/**
 * 一个放置现在剩下哪几扇窗：[{ by: 搬了多少, from, to }]，from、to 是原件上从哪到哪，正好到它自己两头的是 null。
 * 里头没内容的地方重放不记，跟着挨着它的内容走；那里现在放着搬法不一样的，就在内容的边上收住。
 * 里面有按另一种时间走的，那里的快慢变了也收住：不然藏着的内容会冒出来。
 */
function windowsOf(place, lane, mine, contents, time) {
  const [start, end] = place.span;
  const loose = time.turns && drifts(place, time.axis);
  const silent = ([a, b], by) => !contents.some(([c, d]) => c < b && a < d) && !lane.crowded([a + by, b + by], by) && !(loose && !steady(...time.tables, [a, b], by));
  return [...Map.groupBy(mine, ({ by }) => by)].flatMap(([by, list]) => {
    const runs = gather(list.map(({ was }) => was)).reduce((out, [a, b]) => {
      const last = out.at(-1);
      if (last && silent([last[1], a], by)) last[1] = b;
      else out.push([a, b]);
      return out;
    }, []);
    return runs.map(([a, b]) => ({
      by,
      // 第 0 刻以前的那截藏着，不能跟着挪出来。
      from: a - start < NEAR || (start + by >= 0 && start >= 0 && silent([start, a], by)) || (by === 0 && a === 0) ? null : a,
      to: end - b < NEAR || silent([b, end], by) ? null : b,
    }));
  });
}

/** 内容里的位置折回第一遍，给 `playStart` 用。正好在一遍末尾的算下一遍开头。 */
function folded(at, loop) {
  if (!loop || at < loop[1] - NEAR) return at;
  const length = loop[1] - loop[0], past = (at - loop[0]) % length;
  return loop[0] + (past < NEAR || length - past < NEAR ? 0 : past);
}

/** 一扇窗写成 <Clip> 的几个属性。 */
function attrsOf(place, { by, from, to }, time) {
  const { element, frame, span } = place, { unit } = frame;
  const on = [from ?? span[0], to ?? span[1]], now = on.map((x) => x + by);
  const [start, end] = now.map(time.clock[unit]), set = {};
  const shifted = start - time.was[unit](on[0]);
  const at = neat(from === null ? number(element, 'time') + shifted : start);
  if (from !== null || Math.abs(shifted) > 1e-9) set.time = at;
  const long = neat(end - start), was = frame.of(span[1]) - frame.of(span[0]);
  if (Math.abs(long - was) > 1e-9) set.duration = long;
  if (from !== null) set.playStart = neat(folded(place.down(frame.of(from)), place.loop));
  if (to !== null && place.stop !== undefined) set.playStop = neat(Math.min(place.stop, place.down(frame.of(to))));
  // 切口那一侧的淡入淡出去掉；另一侧的比剩下的还长，就到头为止。
  if (from !== null || to !== null) {
    const fades = text(element, 'fadeTimeUnit') ?? unit;
    const room = time.clock[fades] ? time.clock[fades](now[1]) - time.clock[fades](now[0]) : Infinity;
    for (const [name, cut] of [['fadeInTime', from], ['fadeOutTime', to]]) {
      const long = number(element, name) || 0;
      if (cut !== null && long !== 0) set[name] = '0.0';
      else if (long > room) set[name] = neat(room);
    }
  }
  return { at: now[0], set };
}

/** 第二份起，里面的编号都要另起：编号在整份里不许重。里面互相指着的跟着改，指到外面的照旧。 */
function renamed(bytes, shallow, taken) {
  const element = [...everyone(shallow)].some((one) => mentions(bytes, one)) ? opened(bytes, shallow) : shallow;
  const names = new Map();
  for (const { attrs } of everyone(element)) {
    const id = attrs.get('id')?.value;
    if (id === undefined || names.has(id)) continue;
    let n = 2;
    while (taken().has(`${id}-${n}`)) n += 1;
    names.set(id, `${id}-${n}`);
    taken().add(`${id}-${n}`);
  }
  const swaps = [];
  for (const one of everyone(element)) for (const name of ['id', ...REFERENCES]) {
    const value = names.get(one.attrs.get(name)?.value);
    if (value !== undefined) swaps.push(...attributes(one, { [name]: value }));
  }
  return swaps;
}

/** 每条轨的片段 → 要换的几段。 */
function clipSwaps(bytes, root, daw, plan, time) {
  const clips = new Map(daw.tracks.flatMap((track) => track.clips.map((clip, n) => [`${track.key}-${n + 1}`, clip])));
  let ids; // 用过的编号：要另起的时候才数
  const taken = () => (ids ??= new Set(idsWithin(bytes, root)));
  const parents = new Map();
  for (const track of daw.tracks) {
    const lane = laneOf(plan.lanes.get(track.key), clips), mine = Map.groupBy(lane.list, ({ place }) => place), all = Map.groupBy(track.clips, ({ place }) => place);
    for (const place of track.places) {
      const windows = windowsOf(place, lane, mine.get(place) ?? [], gather(all.get(place).map(({ at }) => at)), time);
      const copies = windows.map((window) => attrsOf(place, window, time)).sort((a, b) => a.at - b.at).map(({ at, set }, n) => {
        const swaps = [...attributes(place.element, set), ...(n > 0 ? renamed(bytes, place.element, taken) : [])];
        return { at, child: place.element, changed: swaps.length > 0, by: splice(bytes, place.element.start, place.element.end, swaps) };
      });
      if (!parents.has(place.parent)) parents.set(place.parent, new Map());
      parents.get(place.parent).set(place.element, copies);
    }
  }
  // 抄出来的几份留在原来那一个的位置上，不照时间重排：叠着的谁在上面，看的就是写着的先后。
  // 没认成片段、又没拦下来的只有整个在第 0 刻以前的，听不到，原样留着。
  return [...parents].flatMap(([parent, places]) => {
    if ([...places.values()].every((copies) => copies.length === 1 && !copies[0].changed)) return [];
    return [refilled(bytes, parent, 0, parent.children.flatMap((child) => places.get(child) ?? { child, by: bytes.subarray(child.start, child.end) }))];
  });
}

// ---- 摆在时间上的别的 ----

/**
 * 一组点跟着时间走：每一段里的点照搬，接缝两边补点，让每一刻的值和原来一样。
 * `first`：头一点以前是多少（读工程的规矩，速度、拍号才有），回要改的几个属性。自动化没有：规格没说，要用到时整步不做。
 */
function pointSwaps(bytes, timed, time, who, first) {
  const { element, unit } = timed, points = curveOf(timed, time.was);
  if (typeof points === 'string') throw cannot(`${who}${points}`);
  if (points.length === 0) return [];
  const items = [];
  let held = null; // 现在停在多少；正在变的是 null
  let latest = 0; // 秒里的零头来回换一趟会差一丝，差反了两点就倒过来
  const put = ({ child }, on, set, line) => {
    const p = latest = Math.max(latest, on);
    const attrs = { ...set, ...(line || text(child, 'interpolation') === undefined ? {} : { interpolation: 'hold' }) };
    if (Math.abs(p - number(child, 'time')) > 1e-9) attrs.time = neat(p);
    items.push({ child, by: splice(bytes, child.start, child.end, attributes(child, attrs)) });
    held = line ? null : valueOf(child, set);
  };
  /** 第 n 点往后、自己单位的第 p 刻，是多少。 */
  const at = (n, p) => {
    if (!points[n].line || points[n + 1] === undefined) return {};
    const value = between(points[n], points[n + 1], p);
    if (value === null) throw cannot(`${who}在切口上是多少算不出来`);
    return { value };
  };
  for (const { on: [start, end], now: [now] } of time.segs) {
    const from = time.was[unit](start), shift = time.clock[unit](now) - from;
    const n = points.findLastIndex((one) => one.at <= start), one = points[n];
    if (one === undefined && items.length > 0) {
      if (!first) throw cannot(`${who}从第 ${points[0].at} ${time.says}才开始，更早的那一段挪到了后面，那里该是多少说不准`);
      put(points[0], from + shift, first(), false);
    } else if (one !== undefined && one.at !== start) {
      const set = at(n, from);
      if (one.line || held !== valueOf(one.child, set)) put(one, from + shift, set, one.line);
    }
    for (const point of points) if (point.at >= start && point.at < end) put(point, point.p + shift, {}, point.line);
    const last = points.findLastIndex((point) => point.at < end);
    if (points[last]?.line && points[last + 1]) {
      const to = time.was[unit](end);
      put(points[last], to + shift, at(last, to), false);
    }
  }
  return [refilled(bytes, element, element.children.findIndex(({ name }) => name !== 'Target'), items)];
}

/** 标记跟着它那一刻走，那一刻剪掉了就去掉。一个不剩的连外面那层去掉：规格不许空着。 */
function markSwaps(bytes, { element, unit }, time) {
  const { children } = element;
  if (children.some(({ name }) => name !== 'Marker')) throw cannot('标记里有认不得的东西');
  const items = children.flatMap((child) => {
    const p = number(child, 'time');
    if (typeof p !== 'number' || p < 0) throw cannot('有标记的时间写得不对');
    const at = q(time.was.from[unit](p)), seg = time.segs.find(({ on }) => on[0] <= at && at < on[1]);
    if (!seg) return [];
    const shift = time.clock[unit](seg.now[0]) - time.was[unit](seg.on[0]);
    return [{ child, at: seg.now[0] + at - seg.on[0], by: splice(bytes, child.start, child.end, Math.abs(shift) > 1e-9 ? attributes(child, { time: neat(p + shift) }) : []) }];
  });
  if (children.length === 0) return [];
  if (items.length === 0) return [{ from: element.start, to: element.end, by: '' }];
  return [refilled(bytes, element, 0, items.sort((a, b) => a.at - b.at))];
}

/** 大家的时间动了：速度、拍号、标记、自动化一起走。 */
function timeSwaps(bytes, root, daw, t, time) {
  const named = new Map(daw.tracks.map(({ key, name }) => [key, name || key]));
  const blocked = daw.stuck[0];
  if (blocked) throw cannot(`${blocked.track === null ? '' : `「${named.get(blocked.track)}」`}${blocked.why}，全部的轨一起剪、挪时搬不动它`);
  for (const lack of [SAY.tempo, SAY.meter]) if (daw.lacks.includes(lack)) throw cannot(lack);
  const meter = kid(kid(root, 'Transport'), 'TimeSignature');
  return daw.timed.flatMap((timed) => {
    switch (timed.what) {
      case 'marks': return markSwaps(bytes, timed, time);
      case 'tempo':
        if (timed.unit[0] !== t.unit && t.tempo.some(([, , shape]) => shape === 'line')) throw cannot('速度是渐变的，又和编排记的单位不一样，切开以后补不准');
        return pointSwaps(bytes, timed, time, '速度', () => ({}));
      case 'meter': return pointSwaps(bytes, timed, time, '拍号', meter && (() => ({ numerator: text(meter, 'numerator'), denominator: text(meter, 'denominator') })));
      default: return pointSwaps(bytes, timed, time, `${timed.track ? `「${named.get(timed.track.key)}」的` : ''}自动化`);
    }
  });
}

// ---- 音量、静音 ----

/** 有自动化管着的那几个参数的编号，片段里的也算。 */
function automated(bytes, root) {
  const arrangement = kid(root, 'Arrangement');
  return new Set((arrangement ? [...everyoneIn(bytes, arrangement, 'Notes')] : []).filter(({ name, children }) => name === 'Points' && children.length > 1).flatMap((one) => text(kid(one, 'Target'), 'parameter') ?? []));
}

function levelSwaps(track, { gain, mute }, driven) {
  const { channel } = track, who = `「${track.name || track.key}」`;
  if (gain === undefined && mute === undefined) return [];
  if (!channel) throw cannot(`${who}没有写音量、静音的地方`);
  const [volume, muted] = ['Volume', 'Mute'].map((name) => kid(channel, name)), swaps = [], fresh = [];
  const free = (element, what) => {
    if (element && driven.has(text(element, 'id'))) throw cannot(`${who}的${what}有自动化管着，改了也会被它盖过去`);
  };
  if (mute !== undefined) {
    free(muted, '静音');
    if (muted) swaps.push(...attributes(muted, { value: mute }));
    else fresh.push({ before: ['Pan', 'Sends', 'Volume'], by: `<Mute value="${mute}"/>` });
  }
  if (gain !== undefined) {
    free(volume, '音量');
    const unit = volume ? text(volume, 'unit') : 'linear';
    if (!['linear', 'decibel'].includes(unit)) throw cannot(`${who}的${SAY.volumeUnit}`);
    if (unit === 'decibel' && gain === 0) throw cannot(`${who}的音量按分贝记，写不了 0：要没声用静音`);
    const value = unit === 'linear' ? gain : 20 * Math.log10(gain), most = number(volume, 'max'), least = number(volume, 'min');
    if (typeof most === 'number' && value > most + 1e-9) throw cannot(`${who}的音量最多到 ${unit === 'linear' ? most : q(10 ** (most / 20))}`);
    if (typeof least === 'number' && value < least - 1e-9) throw cannot(`${who}的音量最少到 ${unit === 'linear' ? least : q(10 ** (least / 20))}`);
    if (volume) swaps.push(...attributes(volume, { value }));
    else fresh.push({ before: [], by: `<Volume unit="linear" value="${value}"/>` });
  }
  if (fresh.length === 0) return swaps;
  if (channel.closeStart === null) return [{ from: channel.openEnd - 2, to: channel.openEnd, by: `>${fresh.map(({ by }) => by).join('')}</Channel>` }];
  return [...swaps, ...fresh.map(({ before, by }) => {
    const at = channel.children.find(({ name }) => before.includes(name))?.start ?? channel.closeStart;
    return { from: at, to: at, by };
  })];
}

// ---- 合起来 ----


/**
 * 认的那半和照原件认出来的是不是一回事：改动记的是片段的键和原件上的拍，认得不一样就会剪错地方。
 * 录音是哪一段、认不了的那些话不比：旁边的录音换了会变，和怎么写无关。
 */
function known(documents, own) {
  const shape = (path, data) => {
    if (path === 'timeline') return ['src', 'unit', 'length', 'tempo', 'meter', 'marks', 'order'].map((name) => data[name] ?? null);
    return [...['name', 'kind', 'up', 'level', 'muted'].map((name) => data[name] ?? null), data.clips.map(({ media, file, lacks, ...clip }) => ({ ...clip, sound: media !== undefined }))];
  };
  const paths = [...documents.keys()].filter((path) => !path.startsWith('edits/'));
  const same = paths.length === own.size && paths.every((path) => own.has(path) && equal(shape(path, documents.get(path)), shape(path, own.get(path))));
  if (!same) throw new BufferError('bad_file', '这份工程现在认出来的和当初记的对不上，没有写');
}

/** 和读工程的同一种读法：音符、插件的参数里头不留，再多也写得了。 */
const scan = (bytes) => parseXml(bytes, XML_LIMITS, CLOSED);

function written(bytes, documents) {
  const root = scan(bytes), daw = readProject(root);
  const { src } = index(documents), facts = recognised(daw, src), own = index(facts);
  known(documents, facts);
  const steps = [...documents].filter(([path]) => path.startsWith('edits/')), edits = steps.map(([, edit]) => edit);
  for (const [path, edit] of steps) {
    const why = unsound(own, path, edit);
    if (why) throw cannot(why);
  }
  const plan = project(own, edits), time = { ...timeOf(own, plan, daw), says: own.unit === 'b' ? '拍' : '秒' };
  const touched = new Set(edits.flatMap(({ op }) => [...op.clear ?? [], ...op.paste ?? []].map(({ track }) => track)));
  for (const { key, name, lacks } of daw.tracks) {
    if (!touched.has(key)) continue;
    const why = lacks.includes(SAY.twice) ? SAY.twice : daw.stuck.find(({ track }) => track === key)?.why;
    if (why) throw cannot(`「${name || key}」${why}`);
  }
  const driven = automated(bytes, root);
  const swaps = [
    ...daw.tracks.flatMap((track) => levelSwaps(track, documents.get(`tracks/${track.key}`), driven)),
    ...(edits.length > 0 ? clipSwaps(bytes, root, daw, plan, time) : []),
    ...(time.moved ? timeSwaps(bytes, root, daw, own, time) : []),
  ];
  if (swaps.length === 0) return bytes;
  const out = splice(bytes, 0, bytes.length, swaps);
  const after = scan(out), again = readProject(after);
  const wrong = differs({ bytes, root, daw, t: own, plan, time, documents }, { bytes: out, root: after, daw: again, t: shapeOf(again, src) });
  if (wrong) throw cannot(wrong);
  return out;
}

/**
 * 原件的 project.xml（字节）＋ 三种文档 → 改完的 project.xml。什么都不用换时回的就是原来那份。
 * 写不了抛 BufferError，话里说得出是哪条轨、为什么；收之前、写的时候问的是同一个它。
 */
export function rewrite(bytes, documents) {
  try {
    return written(bytes, documents);
  } catch (error) {
    if (error instanceof DawError || error instanceof XmlError) throw cannot(error.message);
    throw error;
  }
}
