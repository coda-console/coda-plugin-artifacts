// 一处在哪：读一行地址、跟一步、叫什么（formats/index.mjs 的三问），和页面上圈到的、亮出来的。
// 位置（L）记在原件上，样子见 README.md。只剪只挪的，位置一个字不动；现在在哪、地址怎么写，都是用的时候照那一版重放出来的。
import { BufferError } from '../errors.mjs';
import { inVersion } from '../place.mjs';
import { together } from '../places.mjs';
import { across, cellsOf, pair } from './pair.mjs';
import { materialOf, project } from './plan.mjs';
import { clockOf, gather, isSpan, minus, narrow, q, spanFrom, spanOf, sub, TICK, total } from './q.mjs';
import { isAll, partOf, within } from './record.mjs';

export const TIMELINE = 'timeline';
const EDIT = 'edits/';
const WHOLE = Object.freeze({ whole: true });

const invalid = (message) => new BufferError('invalid', message);
const absent = (message) => new BufferError('not_found', message);
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
/** 说得出是哪一处的；别的（整份、认不得的）不跟。 */
const isLocal = (location) => isObject(location) && typeof location.src === 'string' && (Array.isArray(location.tracks) || Array.isArray(location.parts) || typeof location.clip === 'string');

// ---- 位置 ----

/** 一处只有一种写法：照是谁的、照时间排好，同一样东西接得上的并起来，键的次序也定死。比是不是同一处就比它。 */
function tidy(parts) {
  const who = ({ track, clip, pass }) => JSON.stringify([track ?? null, clip ?? null, pass ?? null]);
  const list = parts.map(({ time, ...part }) => ({ who: who(part), moment: 'at' in time, span: spanOf(time), part }));
  list.sort((a, b) => (a.who < b.who ? -1 : a.who > b.who ? 1 : a.span[0] - b.span[0]));
  const out = [];
  for (const one of list) {
    const last = out.at(-1);
    if (last && last.who === one.who && !one.moment && !last.moment && last.span[1] >= one.span[0]) last.span = [last.span[0], Math.max(last.span[1], one.span[1])];
    else out.push(one);
  }
  return out.map(({ moment, span: [start, end], part: { track, clip, pass } }) => ({
    time: moment ? { at: start } : { start, end },
    ...(track === undefined ? {} : { track }),
    ...(clip === undefined ? {} : { clip }),
    ...(pass === undefined ? {} : { pass }),
  }));
}
/** 现在 `span` 这一段写成位置：全部的轨记时间，几条轨的记内容，空着的地方记那条轨的时间。 */
function placeAt(plan, span, tracks) {
  const times = (spans, track) => spans.map(([start, end]) => ({ time: { start, end }, ...(track === undefined ? {} : { track }) }));
  if (isAll(plan, tracks)) return { src: plan.src, parts: tidy(times(plan.toThen(span))) };
  return { src: plan.src, parts: tidy(tracks.flatMap((track) => {
    const pieces = within(plan, [track], span);
    return [...pieces.map(partOf), ...minus([span], pieces.map(({ now }) => now)).flatMap((gap) => times(plan.toThen(gap), track))];
  })) };
}
const momentOf = (plan, at) => ({ src: plan.src, parts: [{ time: { at: plan.toThen(spanFrom(at, TICK))[0][0] } }] });
/** 几条轨，整条。 */
export const tracksOf = (src, tracks) => ({ src, tracks: [...new Set(tracks)].sort() });
/** 照原件 `src` 说，这一处是什么：当初就是照它说的，或者换原件时照凭据换算过（记在 `as` 里）；都不是就说不准，null。这条规矩只在这里：页面（MusicCode 的 under）、听法也照它。 */
export const under = (location, src) => (location.src === src ? location : location.as?.src === src ? location.as : null);
/** 比是不是同一处的一串：照原件 `src` 算数的那份说法比，推的和准的一样算；说不准的、整份的比它自己的原文。页面和模块都比它，不另写。 */
export function keyOf(location, src) {
  const here = isLocal(location) ? under(location, src) : null;
  return JSON.stringify(here ? [here.tracks ?? null, here.clip ?? null, here.parts ?? null, here.box ?? null] : location);
}

/** 一处现在亮在哪：[{ track?, clip?, now: Span }]，没写轨的是所有轨。一刻的长一格。一截都没有就是没了。 */
export function lights(here, plan) {
  const whole = plan.length > 0 ? [[0, plan.length]] : [];
  if (here.tracks) return here.tracks.filter((track) => plan.lanes.has(track)).flatMap((track) => whole.map((now) => ({ track, now })));
  const found = here.clip !== undefined
    ? [...plan.lanes].flatMap(([track, pieces]) => pieces.filter(({ clip }) => clip === here.clip).map(({ now }) => ({ track, clip: here.clip, now })))
    : here.parts.flatMap(({ time, track, clip }) => (clip === undefined
      ? plan.toNow([spanOf(time)]).map((now) => ({ ...(track === undefined ? {} : { track }), now }))
      : (plan.lanes.get(track) ?? []).flatMap((piece) => (piece.clip === clip ? narrow(piece, 'was', 'now', spanOf(time)) ?? [] : [])).map(({ now }) => ({ track, clip, now }))));
  return [...Map.groupBy(found, ({ track, clip }) => JSON.stringify([track, clip])).values()].flatMap((list) => gather(list.map(({ now }) => now)).map((now) => ({ ...list[0], now })));
}

// ---- 地址 ----
//
// 整份什么都不写；time[8b]、time[8b:16b] 是所有轨；tracks/A+C、tracks/A+C[8b:12b] 是几条轨；clips/K、clips/K/2、clips/K/2[1s:3s] 是一个片段、它的第几遍、那一遍里素材的哪一段。
// 方括号里的时刻是写明的那一版的现在，b 是拍，s 是秒；片段里的是素材时间。画面里的一块另写一个方括号 [横,纵,宽,高]，只跟在一刻后面。

const NUMBER = '\\s*(\\d+(?:\\.\\d+)?)([bs])\\s*';
const TIME = new RegExp(`^${NUMBER}(?::${NUMBER})?$`);
const FRACTION = '\\s*(\\d+(?:\\.\\d+)?)\\s*';
const BOX = new RegExp(`^${[FRACTION, FRACTION, FRACTION, FRACTION].join(',')}$`);
const UNIT = { b: '拍', s: '秒' };

// 轨的键拿 + 连着写，键里自己有 + 的先转义；place.mjs 写成一行时还会再转义一层。
const joined = (tracks) => tracks.map((key) => key.replace(/[%+]/g, (char) => (char === '+' ? '%2B' : '%25'))).join('+');
const parted = (step) => step.split('+').map((key) => key.replace(/%2B|%25/g, (code) => (code === '%2B' ? '+' : '%')));

/** 最短的、读回来还是 `want` 的写法。素材时间换成编排时间要乘快慢，六位不一定够，就多写几位；写不出是 null。 */
function shortest(value, back, want) {
  for (let digits = 0; digits <= 12; digits += 1) {
    const text = value.toFixed(digits).replace(/^-(?=0(\.0*)?$)/, '');
    if (!text.startsWith('-') && back(Number(text)) === want) return text;
  }
  return null;
}

/** 方括号里的时刻：{ from, to?, unit }。 */
function timeIn(block) {
  const [, start, unit, end, other] = TIME.exec(block) ?? [];
  if (start === undefined) throw invalid('时刻写 [8b]，一段写 [8b:16b]，含起不含止；b 是拍，s 是秒');
  if (end === undefined) return { from: Number(start), unit };
  if (other !== unit) throw invalid('一段的两头用同一个单位');
  if (Number(end) <= Number(start)) throw invalid(`[${block}] 是空的：止要在起的后面`);
  return { from: Number(start), to: Number(end), unit };
}
function boxIn(block) {
  const [x, y, w, h] = (BOX.exec(block) ?? []).slice(1).map((text) => q(Number(text)));
  if (x === undefined || !(w > 0 && h > 0) || q(x + w) > 1 || q(y + h) > 1) throw invalid('画面里的一块写 [横,纵,宽,高]，都是占整幅的几成，不出画面，宽高大于 0');
  return { x, y, w, h };
}

/** 拆好的地址 → 位置。写错了抛 invalid，没有这一样抛 not_found。`framed`：这种格式有画面，收画面里的一块。 */
function placeOf({ path, blocks, v }, { t, plan }, framed) {
  const [kind, key, nth, ...rest] = path, [block, ...more] = blocks;
  const shape = { time: 1, tracks: 2, clips: nth === undefined ? 2 : 3 }[kind];
  if (path.length !== shape || rest.length > 0) throw invalid(`时间线的地址写 time、tracks/<轨>、clips/<片段>，整份什么都不写；认不得「${path.join('/')}」`);
  if (v === undefined) throw invalid('拍数和编号只在写明的那一版里作数：地址要带 @版本，照 read 给的整行抄');
  if (more.length > (framed && kind === 'time' ? 1 : 0)) throw invalid('一处只写一段时间');
  const inside = (span) => {
    if (span[1] > plan.length) throw absent(`${inVersion(v)}一共 ${plan.length} ${UNIT[t.unit]}，没有 [${block}]`);
    return span;
  };
  /** 现在的时刻归到这份原件的轴上：按拍的可以写秒，照现在的速度表换。 */
  const moment = (x, unit) => {
    if (unit === t.unit) return q(x);
    if (unit === 'b') throw invalid('这一份按秒算，时刻写 s');
    return clockOf(t.unit, plan.tempo).axis(x);
  };
  const spanIn = ({ from: start, to: end, unit }) => {
    const span = [moment(start, unit), moment(end, unit)];
    if (!isSpan(span)) throw invalid(`[${block}] 太短了，归到六位小数是空的`);
    return inside(span);
  };
  if (kind === 'time') {
    if (block === undefined) throw invalid('time 后面要写时刻，如 time[8b:16b]；说整份就什么都不写');
    const time = timeIn(block);
    if (time.to !== undefined) {
      if (more.length > 0) throw invalid('画面里的一块只跟在一刻后面');
      return placeAt(plan, spanIn(time));
    }
    const at = moment(time.from, time.unit);
    inside(spanFrom(at, TICK));
    return { ...momentOf(plan, at), ...(more.length > 0 ? { box: boxIn(more[0]) } : {}) };
  }
  if (kind === 'tracks') {
    const tracks = parted(key), missing = tracks.find((one) => !plan.lanes.has(one));
    if (missing !== undefined) throw absent(`${inVersion(v)}里没有轨 ${missing}`);
    if (block === undefined) return tracksOf(t.src, tracks);
    const time = timeIn(block);
    if (time.to === undefined) throw invalid('几条轨上要写一段，如 [8b:12b]；一刻写 time[8b]');
    return placeAt(plan, spanIn(time), tracksOf(t.src, tracks).tracks);
  }
  const clip = t.clips.find((one) => one.key === key), here = clip && lights({ clip: key }, plan);
  if (!clip) throw absent(`${inVersion(v)}里没有片段 ${key}`);
  if (here.length === 0) throw absent(`${inVersion(v)}里片段 ${key} 已经剪掉了`);
  if (nth === undefined && block === undefined) return { src: t.src, clip: key };
  return insideClip({ t, plan, clip, nth, block, v });
}

/** 片段里的一段：第几遍、素材的从哪到哪，反求它在原件编排里的哪一段。那一版里已经剪掉的不算进来。 */
function insideClip({ t, plan, clip, nth, block, v }) {
  const { unit, passes, when } = materialOf(t, clip);
  const some = nth === undefined ? passes : passes.filter(({ pass }) => String(pass) === nth);
  if (some.length === 0) throw absent(`片段 ${clip.key} ${clip.loop ? `没有第 ${nth} 遍，一共 ${passes.length} 遍` : '不循环，不写第几遍'}`);
  const time = block === undefined ? null : timeIn(block);
  if (time && (time.to === undefined || time.unit !== unit)) throw invalid(`片段里写素材的一段，这一段按${UNIT[unit]}，如 [1${unit}:3${unit}]`);
  const hits = time === null ? some : some.flatMap(({ pass, was }) => {
    const span = [when(time.from, pass), when(time.to, pass)];
    return span[0] >= was[0] && span[1] <= was[1] && span[0] < span[1] ? [{ pass, was: span }] : [];
  });
  if (hits.length > 1) throw invalid(`片段 ${clip.key} 是循环的，[${block}] 放了 ${hits.length} 遍，片段后面写明是第几遍（${hits.map(({ pass }) => pass).join('、')}）`);
  const parts = hits.flatMap(({ pass, was }) => plan.lanes.get(clip.track).flatMap((piece) => (piece.clip === clip.key && piece.pass === pass ? narrow(piece, 'was', 'now', was) ?? [] : []))).map((piece) => partOf({ track: clip.track, ...piece }));
  if (parts.length === 0) throw absent(`${inVersion(v)}里片段 ${clip.key} 没有这一段`);
  return { src: t.src, parts: tidy(parts) };
}

/** 位置 → 一行地址要的 { path, blocks }。写出来的照这一版读回去得是同一处，一样都不行的是 null：断成几段、中间插了别的、有一截剪掉了的都写不成一行。 */
function addressOf(here, view) {
  const { t, plan } = view, own = (text) => `${text}${t.unit}`;
  if (here.tracks) return here.tracks.length > 0 && here.tracks.every((track) => plan.lanes.has(track)) ? { path: ['tracks', joined(here.tracks)] } : null;
  if (here.clip !== undefined) return { path: ['clips', here.clip] };
  const spots = lights(here, plan).map(({ now }) => now), span = [Math.min(...spots.map(([start]) => start)), Math.max(...spots.map(([, end]) => end))];
  const [first] = here.parts, tries = [];
  if ('at' in first.time) {
    const { box } = here;
    tries.push({ path: ['time'], blocks: [own(span[0]), ...(box ? [[box.x, box.y, box.w, box.h].join(',')] : [])] });
  } else {
    const block = `${own(span[0])}:${own(span[1])}`;
    tries.push(first.track === undefined ? { path: ['time'], blocks: [block] } : { path: ['tracks', joined(tracksOf(t.src, here.parts.map(({ track }) => track)).tracks)], blocks: [block] });
    // 叠着别的片段、片段搬散了的，照时间圈不出它，照素材写。
    if (here.parts.length === 1 && first.clip !== undefined) {
      const { unit, when, media } = materialOf(t, t.clips.find(({ key }) => key === first.clip)), { pass } = first;
      const ends = spanOf(first.time).map((x) => shortest(media(x, pass), (value) => when(value, pass), x));
      if (!ends.includes(null)) tries.push({ path: ['clips', first.clip, ...(pass === undefined ? [] : [String(pass)])], blocks: [`${ends[0]}${unit}:${ends[1]}${unit}`] });
    }
  }
  const want = JSON.stringify([tidy(here.parts), here.box ?? null]);
  return tries.find((one) => {
    try {
      const back = placeOf({ ...one, v: 0 }, view, Boolean(here.box));
      return JSON.stringify([back.parts, back.box ?? null]) === want;
    } catch (error) {
      if (error instanceof BufferError) return false;
      throw error;
    }
  }) ?? null;
}

// ---- 说给人看 ----

const spoken = (spans, unit) => `第 ${spans.map(([start, end]) => (sub(end, start) === TICK ? String(start) : `${start}–${end}`)).join('、')} ${UNIT[unit]}`;
const timesOf = (found) => gather(found.map(({ now }) => now));

/** 三问。`index`、`evidence` 由格式交；`names`：{ whole（整份怎么叫）, clip(键, documents)（一个片段怎么叫） }；`framed`：有画面，收画面里的一块。 */
export function placesFor({ index, evidence, names, framed = false }) {
  // 一版的文档 → { t, plan }。同一版要问很多遍（一条批注问一次），认的是每一份数据本身，文档表换没换都对。
  const seen = new WeakMap();
  function viewOf(documents) {
    const root = documents?.get(TIMELINE);
    if (!root) return null;
    if (!seen.has(root)) seen.set(root, []);
    const kept = seen.get(root);
    let view = kept.find((one) => one.docs.size === documents.size && [...documents].every(([path, data]) => one.docs.get(path) === data));
    if (!view) {
      const t = index(documents), edits = [...documents].flatMap(([path, data]) => (path.startsWith(EDIT) && data ? [data] : []));
      kept.unshift(view = { docs: new Map(documents), t, plan: project(t, edits) });
      kept.length = Math.min(kept.length, 4); // 一步的前后两版，再宽一点
    }
    return view;
  }
  const deltas = new WeakMap(); // 前一版 → 后一版 → 两版的差别和凭据
  function between(was, now) {
    if (!deltas.has(was)) deltas.set(was, new WeakMap());
    const known = deltas.get(was);
    if (!known.has(now)) {
      const proof = was.t.src === now.t.src ? [] : evidence(was.t, now.t);
      known.set(now, { cells: cellsOf(proof), delta: pair(was.plan, now.plan, proof) });
    }
    return known.get(now);
  }

  function labelOf(here, { t, plan }, documents) {
    const named = (keys) => keys.map((key) => t.tracks.find((one) => one.key === key)?.name || key).join('、');
    if (here.tracks) return named(here.tracks);
    if (here.clip !== undefined) return names.clip(here.clip, documents);
    const tracks = [...new Set(here.parts.flatMap(({ track }) => track ?? []))];
    return `${tracks.length > 0 ? `${named(tracks)} ` : ''}${spoken(timesOf(lights(here, plan)), t.unit)}`;
  }

  function placeFor({ location, short, ...one }, documents) {
    const view = viewOf(documents);
    if (location !== undefined ? !isLocal(location) : short === undefined ? one.path.length === 0 && one.blocks.length === 0 : short === names.whole) {
      if (one.words !== undefined) throw invalid('整份不带原话');
      return { anchor: '', label: names.whole, location: location ?? WHOLE };
    }
    if (!view) throw absent('这一版的时间线读不出来');
    if (short !== undefined) {
      const found = view.t.tracks.filter(({ name }) => name === short);
      if (found.length !== 1) throw invalid(found.length > 1 ? `叫「${short}」的轨有 ${found.length} 条，照 read 给的整行地址抄` : '时间线的 at 写 read 给的整行地址，或一条轨的名字');
      return { anchor: '', label: short, location: tracksOf(view.t.src, [found[0].key]) };
    }
    if (one.words !== undefined) throw invalid('时间线上的一处不带原话，只写到方括号为止');
    const here = location === undefined ? placeOf(one, view, framed) : under(location, view.t.src);
    if (!here || lights(here, view.plan).length === 0) throw absent(here ? '这一处已经剪掉了' : '说不准是哪一处了：read 一遍，照现在的地址指');
    return { anchor: '', label: labelOf(here, view, documents), location: location ?? here };
  }

  /** 混音的两样：轨上改的音量、静音；上面几层的也算，编组静音了里面就没声。 */
  function mixed(found, { t }, documents) {
    const up = new Map(t.tracks.map((one) => [one.key, one.up]));
    const keys = new Set(found.some(({ track }) => track === undefined) ? up.keys() : found.map(({ track }) => track));
    for (const key of keys) if (up.get(key)) keys.add(up.get(key));
    return [...keys].some((key) => ['gain', 'mute'].some((item) => documents.before.get(`tracks/${key}`)?.[item] !== documents.after.get(`tracks/${key}`)?.[item]));
  }

  /**
   * 跟一步。原件没换，位置原样；换了，照凭据换算过的那一处记在 `as` 里，当初的留着：换回来就还是它，不拿推过的再推。
   * 碰没碰到照两版的差别（pair.mjs）：说着内容的，它少了、回来了、变了才算；说着时间的，有东西挪进挪出也算。跟着大家平移的都不算。
   */
  function follow(location, { before, after, documents }) {
    if (!isLocal(location)) return { location, touched: false };
    if (before === undefined) return { location, touched: false, ...(after && under(location, after.src) ? {} : { missed: true }) };
    const unsure = { location, touched: true, rough: true };
    const was = viewOf(documents?.before), now = viewOf(documents?.after);
    const start = was && under(location, was.t.src);
    if (!start || !now) return unsure;
    const { cells, delta } = between(was, now);
    let next = location, end = under(location, now.t.src);
    if (!end) {
      const moved = across(start, cells, (clip, span) => (clip === undefined ? [{ was: span }] : materialOf(now.t, now.t.clips.find(({ key }) => key === clip)).passes.flatMap((one) => narrow({ ...one, same: one.was }, 'was', 'same', span) ?? []).map(({ pass, was: part }) => ({ was: part, ...(pass === undefined ? {} : { pass }) }))));
      if (!moved) return unsure;
      end = { src: now.t.src, ...moved, ...(moved.parts ? { parts: tidy(moved.parts) } : {}), ...(start.sure ? { sure: start.sure } : {}) };
      next = { ...location, as: end };
    }
    const sides = [['was', lights(start, was.plan)], ['now', lights(end, now.plan)]];
    const hits = delta.filter((one) => (!one.was || !one.now || one.changed || one.moved) && sides.some(([side, found]) => one[side] && found.some(({ track, clip, now: span }) => {
      const spot = one[side];
      if (clip !== undefined ? spot.clip !== clip || (one.moved && !one.changed) : track !== undefined && spot.track !== undefined && spot.track !== track) return false;
      return spot.at[0] < span[1] && span[0] < spot.at[1];
    })));
    const touched = hits.length > 0 || mixed([...sides[0][1], ...sides[1][1]], was, documents);
    return { location: next, touched, ...(hits.some(({ sure }) => sure === 'guess') ? { rough: true } : {}) };
  }

  /** 叫什么。写不成一行的不给 path，在哪几段、缺了多少写在 note 里：不拿近似的冒充。推的、说不准的也不给。 */
  function tell(location, documents) {
    if (!isLocal(location)) return { docs: [], moves: false, path: [] };
    const base = { docs: [TIMELINE], moves: true, wide: true };
    if (!documents) return base;
    const view = viewOf(documents), here = view && under(location, view.t.src);
    if (!here) return { ...base, sure: 'guess' };
    const found = lights(here, view.plan), sure = here.sure ? { sure: here.sure } : {};
    if (found.length === 0) return here.sure ? { ...base, sure: 'guess' } : { ...base, gone: true };
    const address = here.sure ? null : addressOf(here, view);
    if (address) return { ...base, ...address };
    const { unit } = view.t, left = here.parts ? sub(total(here.parts.map(({ time }) => spanOf(time))), total(found.map(({ now }) => now))) : 0;
    const note = [`现在是${spoken(timesOf(found), unit)}`, left > 0 && `原来选中的有 ${left} ${UNIT[unit]}不在了`].filter(Boolean).join('，');
    return { ...base, note, ...sure };
  }

  return Object.freeze({
    readPlace: (list, documents) => together(list.map((one) => placeFor(one, documents)), ({ location }) => !isLocal(location)),
    follow,
    tell,
  });
}

// ---- 页面 ----

/**
 * 页面上点到、圈到的换成一处，从上到下几个；什么都没碰着是空的，不猜。
 * `view`：{ from（左边沿是哪一刻）, scale（一个单位几个像素）, rows: [{ track, top, bottom }], snap?（吸到多大的格） }；
 * `hit`：{ x?, y? }，各是一个数或 [从, 到]，像素。不给 y 是标尺上的（所有轨），不给 x 是轨头上的（整条轨）。
 */
export function resolve(view, { x, y }, plan) {
  const range = (value) => (Array.isArray(value) ? [Math.min(...value), Math.max(...value)] : [value, value]);
  const rows = y === undefined ? undefined : view.rows.filter(({ top, bottom }) => range(y)[0] < bottom && range(y)[1] >= top).map(({ track }) => track);
  if (rows?.length === 0 || plan.length === 0) return [];
  if (x === undefined) return rows ? [tracksOf(plan.src, rows)] : [];
  const near = (px, snap = view.snap) => {
    const at = view.from + px / view.scale;
    return q(Math.min(plan.length, Math.max(0, snap ? Math.round(at / snap) * snap : at)));
  };
  const [start, end] = range(x).map((px) => near(px));
  if (Array.isArray(x)) return start < end ? [placeAt(plan, [start, end], rows)] : [];
  const exact = q(view.from + x / view.scale);
  if (exact < 0 || exact >= plan.length) return [];
  const under = rows ? within(plan, rows, spanFrom(exact, TICK)).reverse() : []; // 后放的在上面
  return [...under.map(({ clip }) => ({ src: plan.src, clip })), ...(start < plan.length ? [momentOf(plan, start)] : [])];
}

/** 说一句时这个窗口怎么听着的，照原处记：播放头、循环的一段、独听的轨。不进位置，不参与是不是同一处。 */
export const hearing = (plan, { at, loop, solo }) => ({
  src: plan.src,
  ...(at !== undefined && at < plan.length ? { at: plan.toThen(spanFrom(at, TICK))[0][0] } : {}),
  ...(loop ? { loop: plan.toThen(loop) } : {}),
  ...(solo?.length ? { solo: [...solo] } : {}),
});

/** 一处带回眼前：{ targets: [{ track?, clip?, now }], view?: { at?, loop?, solo? }, reason? }。当时的听法（`detail`，{@link hearing} 记的）能认回几样还几样，认不全的那样放开，在 `reason` 里说。 */
export function reveal(location, plan, detail) {
  const here = isLocal(location) ? under(location, plan.src) : null;
  const targets = here ? lights(here, plan) : isLocal(location) || plan.length === 0 ? [] : [{ now: [0, plan.length] }];
  const said = targets.length > 0 ? [] : [isLocal(location) && (!here || here.sure) ? '换过原件，说不准在哪了' : '这一处已经剪掉了'];
  const view = {};
  if (detail) {
    const same = detail.src === plan.src;
    const at = same && detail.at !== undefined ? plan.toNow([spanFrom(detail.at, TICK)])[0]?.[0] : undefined;
    const loop = same && detail.loop ? plan.toNow(detail.loop) : [], solo = same && detail.solo ? detail.solo.filter((track) => plan.lanes.has(track)) : [];
    if (at !== undefined) view.at = at;
    else if (detail.at !== undefined) said.push('当时停着的那一刻找不到了');
    if (loop.length === 1) [view.loop] = loop;
    else if (detail.loop) said.push('当时循环的那一段接不上了，没有循环');
    if (solo.length > 0 && solo.length === detail.solo.length) view.solo = solo;
    else if (detail.solo) said.push('当时独听的轨认不全了，放的是全部');
  }
  return { targets, ...(Object.keys(view).length > 0 ? { view } : {}), ...(said.length > 0 ? { reason: said.join('；') } : {}) };
}
