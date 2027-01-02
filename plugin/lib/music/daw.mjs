// 认一份 DAWproject 的 project.xml：轨、片段、速度、拍号、标记、用到哪些录音。不引 node:。
// 认不了的进 `lacks`，一样不丢：坏到哪说到哪，没认的一律说一声。
// 编排和结构底下的每个元素名、属性名，要么在下面的 KNOWN 里、待在 INSIDE 说的地方，要么进整份的 `lacks`。

import { clockOf, q } from '../timeline/q.mjs';

export const DAW_LIMITS = Object.freeze({
  tracks: 2000,
  clips: 20_000, // 认出来的片段
  work: 3_000_000, // 展开片段套片段、循环时走过的元素和对照点
  passes: 20_000, // 整份工程带循环的各片段遍数加起来；加上它就超了的那一段不给 `loop`（公共时间线一遍遍数，数不动）
  depth: 200, // 片段套片段的层数
  points: 10_000, // 速度、拍号、标记各自
  time: 1e7,
});

const TOO_MANY = `片段超过 ${DAW_LIMITS.clips} 个`;

export class DawError extends Error {}
const need = (ok, why) => {
  if (!ok) throw new DawError(why);
};

const words = (text) => new Set(text.split(' '));
const NAMED = 'id name color comment';
const LANE = `${NAMED} track timeUnit`;
const PARAM = `${NAMED} parameterID value unit min max`;
const POINT = 'time value interpolation';
/** 元素名 → 它认得的属性。「认得」是说读过、或者确实和认轨认片段无关。 */
const KNOWN = new Map(Object.entries({
  Project: 'version',
  Application: 'name version',
  Transport: '',
  Tempo: PARAM,
  TimeSignature: `${NAMED} parameterID numerator denominator`,
  Structure: '',
  Track: `${NAMED} contentType loaded`,
  Channel: `${NAMED} role audioChannels destination solo`,
  Devices: '',
  Mute: PARAM,
  Pan: PARAM,
  Volume: PARAM,
  Sends: '',
  Send: `${NAMED} destination type`,
  Enable: PARAM,
  Arrangement: NAMED,
  Lanes: LANE,
  Clips: LANE,
  Clip: 'name color comment time duration contentTimeUnit playStart playStop loopStart loopEnd fadeTimeUnit fadeInTime fadeOutTime enable reference',
  Notes: LANE,
  Warps: `${LANE} contentTimeUnit`,
  Warp: 'time contentTime',
  Audio: `${LANE} algorithm channels sampleRate duration`,
  Video: `${LANE} algorithm channels sampleRate duration`,
  File: 'path external',
  Points: `${LANE} unit`,
  Target: 'parameter expression channel key controller',
  Point: POINT,
  RealPoint: POINT,
  BoolPoint: POINT,
  EnumPoint: POINT,
  IntegerPoint: POINT,
  TimeSignaturePoint: 'time numerator denominator',
  TempoAutomation: `${LANE} unit`,
  TimeSignatureAutomation: `${LANE} unit`,
  Markers: LANE,
  markers: LANE,
  Marker: 'name color comment time',
  ClipSlot: `${LANE} hasStop`,
  Scenes: '',
}).map(([name, attrs]) => [name, words(attrs)]));
/** 元素 → 里面会读的儿子，带 `+` 的不止一个。不在这儿的、多出来的读不到。 */
const LANES = 'Lanes+ Notes+ Clips+ ClipSlot+ markers+ Markers+ Warps+ Audio+ Video+ Points+';
const INSIDE = new Map(Object.entries({
  Project: 'Application Transport Structure Arrangement Scenes',
  Transport: 'Tempo TimeSignature',
  Structure: 'Track+ Channel+',
  Track: 'Channel Track+',
  Channel: 'Devices Mute Pan Sends Volume',
  Sends: 'Send+',
  Send: 'Enable Pan Volume',
  Arrangement: 'Lanes Markers TempoAutomation TimeSignatureAutomation',
  Lanes: `${LANES} Clip+`,
  Clips: 'Clip+',
  ClipSlot: 'Clip',
  // 里面只该有一份内容，多出来的在片段上说（onlyOne）。
  Clip: LANES,
  Warps: `${LANES} Warp+`,
  Audio: 'File',
  Video: 'File',
  Points: 'Target Point+ RealPoint+ BoolPoint+ EnumPoint+ IntegerPoint+ TimeSignaturePoint+',
  TempoAutomation: 'Target RealPoint+',
  TimeSignatureAutomation: 'Target TimeSignaturePoint+',
  Markers: 'Marker+',
  markers: 'Marker+',
}).map(([name, inside]) => [name, words(inside)]));
/** 里面不逐个核的：插件和效果、音符、场景，各有各的一句话。 */
const SEALED = new Set(['Devices', 'Notes', 'Scenes']);
/**
 * 里头不留的，交给扫描器（xml.mjs 的 `closed`）：一条轨几万个音符、一个插件上千个参数都常见，这里一样都不读。
 * `Devices`、`Scenes` 不在里面：插件停没停用、场景里有没有片段要往里看一层才说得对，里头多的也就是这两样。
 */
export const CLOSED = new Set(['Notes', 'Parameters']);

const TIMELINES = words('Timeline Lanes Notes Clips ClipSlot markers Markers Warps Audio Video Points');
const UNITS = words('beats seconds');
const YESNO = words('true false 1 0');
/** 只有这几种写法的属性；写成别的会当没写，要说。 */
const VALUES = new Map(Object.entries({ timeUnit: UNITS, contentTimeUnit: UNITS, fadeTimeUnit: UNITS, interpolation: words('hold linear'), enable: YESNO, external: YESNO, loaded: YESNO, solo: YESNO }));
const SWITCHES = words('Mute Enable');

export const kid = (element, name) => element?.children.find((one) => one.name === name);
const kids = (element, name) => element?.children.filter((one) => one.name === name) ?? [];
export const text = (element, name) => element?.attrs.get(name)?.value;
/** 有限、不离谱的数；没写回 undefined，写得不对回 null。 */
export function number(element, name) {
  const raw = text(element, name);
  if (raw === undefined) return undefined;
  const value = raw.trim() === '' ? NaN : Number(raw);
  return Number.isFinite(value) && Math.abs(value) <= DAW_LIMITS.time ? value : null;
}
const unitOf = (element, name = 'timeUnit') => {
  const value = text(element, name);
  return UNITS.has(value) ? value : undefined;
};
const title = (element) => (text(element, 'name') ?? '').slice(0, 200);
const off = (element, name = 'value') => ['false', '0'].includes(text(element, name));
const on = (element, name = 'value') => ['true', '1'].includes(text(element, name));

export const SAY = Object.freeze({
  plugin: '插件和效果不会执行',
  notes: '音符轨：软件里的乐器我们放不出声',
  volumeMoves: '音量自动化没有照着放',
  muteMoves: '静音自动化没有照着放',
  otherMoves: '有一项自动化没有照着放',
  pan: '声像没有照着放',
  send: '发到效果轨的那部分听不到',
  route: '输出接到了别处，没有照着走',
  volumeUnit: '音量的写法认不得，按原样的大小放',
  twice: '轨的编号重了，片段和自动化是按先后认的，可能认错',
  loose: '有内容直接放在轨上、不在片段里，没有认',
  badClip: '有片段的时间写得不对，没有认',
  tiny: '有片段短得几乎没有长度，没有认',
  before: '有片段整个在开头以前，没有认',
  early: '开头以前的那一截没有认',
  noLength: '有片段没写多长，没有认',
  stretched: '拉伸过，放不准',
  uneven: '拉伸不均匀，时间对不准',
  warps: '时间对照写得不对，按没拉伸认',
  short: '录音比这一段短',
  fade: '淡入淡出没有照着放',
  video: '视频放不出',
  empty: '里面没有认得出的内容',
  hollow: '里面有一段是空的',
  onlyOne: '里面不止一份内容，只认了头一份',
  clipMarks: '片段里的标记没有认',
  cycle: '引用绕成了圈',
  lostRef: '引用的内容找不到',
  noFile: '没写录音在哪',
  clipMoves: '片段里的自动化没有照着放',
  unroll: '循环里不是整整一段，摊开成了几个片段',
  unrollUneven: '循环的各遍快慢不一样，摊开成了几个片段',
  loopMany: '循环认不了',
  tempoRamp: '速度渐变是按秒记的，位置可能对不准',
  more: '认不得的东西太多，后面的没有再查',
  nested: '一个片段里套着好几段，分开认了',
  odd: '编排里有认不得的东西',
  orphan: '有片段不属于任何轨，没有认',
  ghost: '有一组片段指着不存在的轨，没有认',
  scene: '场景（Clip Launcher）里的片段没有认',
  strayChannel: '有不属于任何轨的混音通道',
  marks: '有的标记时间写得不对，跳过了',
  unloaded: '这条轨在工程里停用着，这里照样放',
  solo: '工程里标着独听，没有照着放',
  tempo: '有的速度写得不对，跳过了',
  meter: '有的拍号写得不对，跳过了',
});

/** 把认不得的元素和属性记进 `lacks`。 */
function sweep(element, lacks) {
  const stack = [element];
  while (stack.length > 0 && lacks.size < 60) {
    const one = stack.pop();
    const known = KNOWN.get(one.name);
    if (known === undefined) {
      lacks.add(`认不得的东西：${one.name.slice(0, 60)}`);
      continue;
    }
    for (const [attr, { value }] of one.attrs) {
      const values = attr === 'value' && SWITCHES.has(one.name) ? YESNO : VALUES.get(attr);
      if (known.has(attr) ? values && !values.has(value) : !attr.startsWith('xmlns') && !attr.includes(':')) lacks.add(`认不得的写法：${one.name} 的 ${attr.slice(0, 60)}`);
    }
    if (SEALED.has(one.name)) continue;
    const inside = INSIDE.get(one.name), seen = new Set();
    const next = one.children.filter(({ name }) => {
      if (!KNOWN.has(name) || inside?.has(`${name}+`)) return true;
      const again = seen.has(name);
      seen.add(name);
      if (inside?.has(name) && !again) return true;
      lacks.add(`认不得的东西：${one.name} 里${again && inside?.has(name) ? '不止一个' : '的'} ${name}`);
      return false;
    });
    for (let i = next.length - 1; i >= 0; i -= 1) stack.push(next[i]);
  }
  if (stack.length > 0) lacks.add(SAY.more);
}

// ---- 轨 ----

const KEY = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/;

function levelOf(channel, lacks) {
  const volume = kid(channel, 'Volume');
  const value = number(volume, 'value');
  if (value === undefined) return 1;
  const unit = text(volume, 'unit');
  const linear = unit === 'linear' ? value : unit === 'decibel' ? 10 ** (value / 20) : null;
  if (value === null || linear === null || !(linear >= 0 && linear <= 1000)) {
    lacks.add(SAY.volumeUnit);
    return 1;
  }
  return q(linear);
}

function channelLacks(channel, lacks) {
  if (kid(channel, 'Devices')?.children.some((device) => !off(kid(device, 'Enabled')))) lacks.add(SAY.plugin);
  const pan = kid(channel, 'Pan');
  const at = number(pan, 'value');
  if (at !== undefined && at !== (text(pan, 'unit') === 'linear' ? 0 : 0.5)) lacks.add(SAY.pan);
  if (on(channel, 'solo')) lacks.add(SAY.solo);
  for (const send of kids(kid(channel, 'Sends'), 'Send')) {
    if (!off(kid(send, 'Enable')) && number(kid(send, 'Volume'), 'value') !== 0) lacks.add(SAY.send);
  }
}

function tracksOf(structure, lacks) {
  const found = [];
  const walk = (element, up, depth) => {
    need(depth < DAW_LIMITS.depth, '轨套得太深');
    for (const child of element?.children ?? []) {
      if (child.name !== 'Track') continue;
      need(found.length < DAW_LIMITS.tracks, `轨超过 ${DAW_LIMITS.tracks} 条`);
      const track = { element: child, channel: kid(child, 'Channel'), up, clips: [], places: [], lacks: new Set() };
      found.push(track);
      walk(child, track, depth + 1);
    }
  };
  walk(structure, null, 0);
  if (kid(structure, 'Channel') !== undefined) lacks.add(SAY.strayChannel);

  const byId = new Map();
  for (const track of found) {
    const id = text(track.element, 'id');
    if (id !== undefined) byId.set(id, [...(byId.get(id) ?? []), track]);
  }
  // 原来的编号能用就用；重了的、没有的、写不进地址的按次序编，躲开别人在用的。
  const taken = new Set(byId.keys());
  found.forEach((track, i) => {
    const id = text(track.element, 'id');
    if (id !== undefined && KEY.test(id) && byId.get(id).length === 1) track.key = id;
    else {
      let n = i + 1;
      while (taken.has(`t${n}`)) n += 1;
      track.key = `t${n}`;
      taken.add(track.key);
    }
    if (id !== undefined && byId.get(id).length > 1) track.lacks.add(SAY.twice);
  });

  const master = found.find((track) => text(track.channel, 'role') === 'master');
  const masterId = text(master?.channel, 'id');
  for (const track of found) {
    const { element, channel } = track;
    const role = text(channel, 'role');
    const holds = words(text(element, 'contentType') ?? '');
    track.name = title(element);
    track.kind = holds.has('tracks') || kid(element, 'Track') !== undefined ? 'group'
      : role === 'master' || role === 'effect' ? role
        : holds.has('audio') && holds.has('notes') ? 'mixed'
          : holds.has('audio') ? 'audio' : holds.has('notes') ? 'notes' : 'other';
    track.level = levelOf(channel, track.lacks);
    track.muted = on(kid(channel, 'Mute'));
    channelLacks(channel, track.lacks);
    if (off(element, 'loaded')) track.lacks.add(SAY.unloaded);
    const to = text(channel, 'destination');
    if (to !== undefined && to !== masterId && to !== text(track.up?.channel, 'id')) track.lacks.add(SAY.route);
  }
  return { tracks: found, byId };
}

// ---- 速度、拍号、标记 ----

/** 一组自动化的点：[{ element, p }]，p 按这组点自己的单位。 */
function pointsOf(element, names) {
  const list = [];
  for (const child of element?.children ?? []) {
    if (!names.has(child.name)) continue;
    need(list.length < DAW_LIMITS.points, `自动化的点超过 ${DAW_LIMITS.points} 个`);
    list.push({ element: child, p: number(child, 'time') });
  }
  return list;
}

/** 读出速度表，换到编排那根轴上（就是写进 `timeline.tempo` 的那张）。回换算用的钟。`unit`：'beats' | 'seconds'。 */
function tempoOf(transport, arrangement, unit, ctx) {
  const { lacks } = ctx;
  const usable = (bpm) => typeof bpm === 'number' && bpm >= 1 && bpm <= 2000;
  const automation = kid(arrangement, 'TempoAutomation');
  const own = unitOf(automation) ?? unit;
  ctx.timed.push(...(automation ? [{ what: 'tempo', element: automation, unit: own, track: null }] : []));
  const points = [];
  for (const { element, p } of pointsOf(automation, words('RealPoint'))) {
    const bpm = number(element, 'value');
    if (typeof p === 'number' && p >= 0 && usable(bpm)) points.push([p, bpm, text(element, 'interpolation') === 'linear' ? 'line' : 'hold']);
    else lacks.add(SAY.tempo);
  }
  points.sort((a, b) => a[0] - b[0]);
  if (points.length === 0) {
    const bpm = number(kid(transport, 'Tempo'), 'value');
    if (bpm !== undefined && !usable(bpm)) lacks.add(SAY.tempo);
    points.push([0, usable(bpm) ? bpm : 120, 'hold']);
  }
  if (points[0][0] > 0) points.unshift([0, points[0][1], 'hold']);
  const ramps = (i) => points[i][2] === 'line' && i + 1 < points.length && points[i + 1][1] !== points[i][1];
  // 公共时间线按拍的表照拍数匀，按秒记的渐变换过去只是近似。
  if (unit === 'beats' && own === 'seconds' && points.some((one, i) => ramps(i))) lacks.add(SAY.tempoRamp);
  const axis = unit === 'beats' ? 'b' : 's';
  // 点记在另一种单位上的，照文件自己那根轴匀着算出它落在编排的哪儿。
  const written = own === unit ? null : clockOf(own === 'beats' ? 'b' : 's', points);
  const tempo = points.map(([p, bpm, shape]) => [q(written ? written[unit](p) : p), bpm, shape]);
  /** 编排里 a 到 b 速度变不变。 */
  const steady = (a, b) => tempo.every(([at, bpm], i) => {
    if (!(at < b - 1e-9 && (tempo[i + 1]?.[0] ?? Infinity) > a + 1e-9)) return true;
    const jumps = i > 0 && at > a + 1e-9 && tempo[i - 1][2] !== 'line' && tempo[i - 1][1] !== bpm;
    return !ramps(i) && !jumps;
  });
  // 按拍编排的，换算照写出去的表：放的时候用的就是它。按秒编排的，放的时候用不着速度表，按拍写的内容照文件自己的匀法换才准。
  const clock = written && unit === 'seconds'
    ? { seconds: (a) => a, beats: written.from.seconds, from: { seconds: (s) => s, beats: written.seconds } }
    : clockOf(axis, tempo);
  return { ...clock, unit, tempo, knots: tempo.map(([at]) => at), steady };
}

function meterOf(transport, arrangement, ctx) {
  const { clock, lacks } = ctx;
  const usable = (n) => Number.isInteger(n) && n >= 1 && n <= 256;
  const read = (element) => {
    const top = number(element, 'numerator');
    const bottom = number(element, 'denominator');
    if (usable(top) && usable(bottom)) return [top, bottom];
    if (element !== undefined) lacks.add(SAY.meter);
    return null;
  };
  const automation = kid(arrangement, 'TimeSignatureAutomation');
  const own = unitOf(automation) ?? clock.unit;
  ctx.timed.push(...(automation ? [{ what: 'meter', element: automation, unit: own, track: null }] : []));
  const meter = [];
  for (const { element, p } of pointsOf(automation, words('TimeSignaturePoint'))) {
    const pair = read(element);
    if (pair && typeof p === 'number' && p >= 0) meter.push([q(clock.from[own](p)), ...pair]);
    else lacks.add(SAY.meter);
  }
  meter.sort((a, b) => a[0] - b[0]);
  if (meter.length === 0 || meter[0][0] > 0) {
    const first = read(kid(transport, 'TimeSignature'));
    if (first) meter.unshift([0, ...first]);
  }
  return meter;
}

// ---- 片段 ----

/*
 * 一个「框」是一层内容自己的时间：{ unit, at(x) 到编排里的位置, of(a) 反过来, knots 外面那几层时间对照点在编排里的位置 }。
 * resolve 回一串「段」：{ from, to（这一框里的位置）, in, out（素材时间）, loop?, media?, leaf, breaks: [[位置, 素材]], lacks, level? }。
 * 素材时间：录音是秒，别的是它内容自己的时间。
 */

/** 从编排里的 `a0` 起、按 `unit`（'beats' | 'seconds'）数的框，起点记作 `ps`。 */
function counted(clock, a0, unit, ps, knots) {
  const from = clock[unit](a0);
  return { unit, at: (x) => clock.from[unit](from + x - ps), of: (a) => ps + clock[unit](a) - from, knots };
}
const within = (frame, unit, ctx) => counted(ctx.clock, frame.at(0), unit, 0, frame.knots);
/** 这一层写着另一个单位的，换个框；没写、写的一样，还是原来的。 */
const framed = (frame, unit, ctx) => (unit !== undefined && unit !== frame.unit ? within(frame, unit, ctx) : frame);

/** 段从 `inner` 框搬回 `outer` 框。 */
const rebase = (pieces, inner, outer) => pieces.map((piece) => {
  const up = (x) => outer.of(inner.at(x));
  return { ...piece, from: up(piece.from), to: up(piece.to), breaks: piece.breaks.map(([x, m]) => [up(x), m]) };
});

/** 循环的后一遍：内容里的位置加上 `offset` 才是放到哪了，速度、拐点都照这一遍实在的地方量。 */
const shifted = (frame, offset) => ({ unit: frame.unit, at: (x) => frame.at(x + offset), of: (a) => frame.of(a) - offset, knots: frame.knots });

const step = (ctx, n = 1) => need((ctx.work += n) <= DAW_LIMITS.work, '片段套片段、循环多得离谱');

/** 走到底的一段。素材时间就是这一框里的时间（录音的框一定是秒）。`breaks` 记着速度和时间对照拐弯的地方，量拉伸用。 */
function leaf(element, frame, x0, x1, ctx, { media, lacks } = {}) {
  const low = frame.at(x0);
  const high = frame.at(x1);
  const inside = [];
  const { knots } = ctx.clock;
  let first = 0;
  for (let last = knots.length; first < last;) {
    const mid = (first + last) >> 1;
    if (knots[mid] > low) last = mid;
    else first = mid + 1;
  }
  for (let i = first; i < knots.length && knots[i] < high; i += 1) inside.push(knots[i]);
  for (const a of frame.knots) if (a > low && a < high) inside.push(a);
  step(ctx, inside.length);
  const breaks = [x0, ...inside.map((a) => frame.of(a)).sort((a, b) => a - b), x1].map((x) => [x, x]);
  return { from: x0, to: x1, in: x0, out: x1, leaf: element, media, breaks, lacks: new Set(lacks) };
}

function resolve(element, frame, x0, x1, ctx, depth) {
  // 儿子也数：同一块内容在循环里会走很多遍。
  step(ctx, 1 + element.children.length);
  need(depth < DAW_LIMITS.depth, '片段套得太深');
  if (!(x1 - x0 > 1e-9)) return [];
  // 录音的时间只能是秒。
  const own = element.name === 'Audio' ? 'seconds' : unitOf(element);
  if (own !== undefined && own !== frame.unit) {
    const inner = within(frame, own, ctx);
    return rebase(resolveIn(element, inner, inner.of(frame.at(x0)), inner.of(frame.at(x1)), ctx, depth), inner, frame);
  }
  return resolveIn(element, frame, x0, x1, ctx, depth);
}

function resolveIn(element, frame, x0, x1, ctx, depth) {
  switch (element.name) {
    case 'Lanes':
    case 'Clips': {
      const pieces = [];
      for (const child of element.children) {
        for (const piece of child.name === 'Clip' ? nested(child) : element.name === 'Lanes' ? resolve(child, frame, x0, x1, ctx, depth + 1) : []) pieces.push(piece);
        need(pieces.length <= DAW_LIMITS.clips, TOO_MANY);
      }
      return pieces;
    }
    case 'Warps':
      return warped(element, frame, x0, x1, ctx, depth);
    case 'Audio': {
      const file = kid(element, 'File');
      const path = text(file, 'path');
      if (path === undefined || path === '') return [leaf(element, frame, x0, x1, ctx, { lacks: [SAY.noFile] })];
      const external = on(file, 'external');
      const media = `${external ? 'x' : 'p'}:${path}`;
      const seconds = number(element, 'duration') ?? undefined;
      if (!ctx.refs.has(media)) {
        need(ctx.refs.size < DAW_LIMITS.points, '录音太多');
        ctx.refs.set(media, { path, external, seconds, rate: number(element, 'sampleRate') ?? undefined, channels: number(element, 'channels') ?? undefined });
      }
      return [{ ...leaf(element, frame, x0, x1, ctx, { media }), length: seconds }];
    }
    case 'Notes':
      return [{ ...leaf(element, frame, x0, x1, ctx), notes: true }];
    case 'Video':
      return [leaf(element, frame, x0, x1, ctx, { lacks: [SAY.video] })];
    case 'Points':
      ctx.aside.add(SAY.clipMoves);
      return [];
    case 'Markers':
    case 'markers':
      if (kid(element, 'Marker') !== undefined) ctx.aside.add(SAY.clipMarks);
      return [];
    case 'ClipSlot':
      if (kid(element, 'Clip') !== undefined) ctx.aside.add(SAY.scene);
      return [];
    default:
      return [];
  }

  /** 套在里面的一个片段。认不了的没有一段可以挂话，记在最外层那个片段上。 */
  function nested(clip) {
    const { pieces, bad, hollow } = placed(clip, frame, x0, x1, ctx, depth + 1);
    if (bad ?? hollow) ctx.aside.add(bad ?? hollow);
    return pieces;
  }
}

/** 放在片段、时间对照里的那一份内容。多出来的说一声。 */
function contentOf(element, ctx) {
  const [first, ...more] = element.children.filter((child) => TIMELINES.has(child.name));
  if (more.length > 0 || (first !== undefined && text(element, 'reference') !== undefined)) ctx.aside.add(SAY.onlyOne);
  return first;
}

function warped(element, frame, x0, x1, ctx, depth) {
  const content = contentOf(element, ctx);
  if (content === undefined) {
    ctx.aside.add(SAY.hollow);
    return [];
  }
  const points = [];
  for (const child of element.children) {
    if (child.name !== 'Warp') continue;
    need(points.length < DAW_LIMITS.points, '时间对照的点太多');
    points.push([number(child, 'time'), number(child, 'contentTime')]);
  }
  const unit = unitOf(element, 'contentTimeUnit');
  const fine = unit !== undefined && points.length >= 2 && points.every(([w, y], i) => typeof w === 'number' && typeof y === 'number' && (i === 0 || (w > points[i - 1][0] && y > points[i - 1][1])));
  if (!fine) {
    ctx.aside.add(SAY.warps);
    return resolve(content, frame, x0, x1, ctx, depth + 1);
  }
  step(ctx, points.length + frame.knots.length);
  /** 沿对照点一段段直着换，两头照最边上那一段延出去。 */
  const through = (from, to) => (value) => {
    let low = 0;
    let high = points.length - 2;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (points[mid][from] <= value) low = mid;
      else high = mid - 1;
    }
    const [a, b] = [points[low], points[low + 1]];
    return a[to] + ((value - a[from]) * (b[to] - a[to])) / (b[from] - a[from]);
  };
  const toContent = through(0, 1);
  const toOuter = through(1, 0);
  const inner = { unit, at: (y) => frame.at(toOuter(y)), of: (a) => toContent(frame.of(a)), knots: [...frame.knots, ...points.map(([w]) => frame.at(w))] };
  const pieces = resolve(content, inner, toContent(x0), toContent(x1), ctx, depth + 1);
  return pieces.map((piece) => ({ ...piece, from: toOuter(piece.from), to: toOuter(piece.to), breaks: piece.breaks.map(([y, m]) => [toOuter(y), m]) }));
}

const faded = (clip) => ['fadeInTime', 'fadeOutTime'].some((name) => (number(clip, name) ?? NaN) !== 0 && text(clip, name) !== undefined);

/**
 * 一个 <Clip> 在它父框 [x0, x1] 里放出来的那些段。回 { pieces, span: 它自己占的 [t, t + d], inside }，写得不对回 { pieces: [], bad }。
 * `hollow`：里面没有内容时的那句话。`inside` 是它的内容怎么摆：{ unit, down(父框里的位置) → 内容里的位置（循环不折回）, loop?: 绕的那一段, stop?: 放到内容哪儿为止 }。
 */
function placed(clip, frame, x0, x1, ctx, depth) {
  step(ctx, 1 + clip.children.length);
  need(depth < DAW_LIMITS.depth, '片段套得太深');
  const values = ['time', 'duration', 'playStart', 'playStop', 'loopStart', 'loopEnd'].map((name) => number(clip, name));
  const [t, long, start, stop, loopStart, loopEnd] = values;
  if (typeof t !== 'number' || values.includes(null)) return { pieces: [], bad: SAY.badClip };

  let content = contentOf(clip, ctx);
  const marks = [];
  if (content === undefined && text(clip, 'reference') !== undefined) {
    content = ctx.ids.get(text(clip, 'reference'));
    if (content === undefined || !TIMELINES.has(content.name)) {
      content = undefined;
      marks.push(SAY.lostRef);
    } else if (ctx.open.has(content)) {
      content = undefined;
      marks.push(SAY.cycle);
    }
  }
  const unit = unitOf(clip, 'contentTimeUnit') ?? unitOf(content) ?? (content?.name === 'Audio' || content?.name === 'Video' ? 'seconds' : frame.unit);
  const ps = start ?? 0;
  const same = unit === frame.unit;
  const a0 = same ? 0 : frame.at(t);
  const own = same ? null : counted(ctx.clock, a0, unit, ps, frame.knots);
  const up = same ? (u) => t + (u - ps) : (u) => frame.of(own.at(u));
  const down = same ? (p) => ps + (p - t) : (p) => own.of(frame.at(p));

  let d = long;
  if (d === undefined) {
    const last = stop ?? (content?.name === 'Audio' || content?.name === 'Video' ? number(content, 'duration') : undefined);
    if (typeof last !== 'number') return { pieces: [], bad: SAY.noLength };
    d = up(last) - t;
  }
  if (!(d > 0)) return { pieces: [], bad: SAY.badClip };
  const span = [t, t + d];
  const loops = typeof loopStart === 'number' && typeof loopEnd === 'number' && loopEnd - loopStart > 1e-6 && loopEnd > ps;
  const inside = { unit, down, ...(loops ? { loop: [loopStart, loopEnd] } : stop === undefined ? {} : { stop }) };
  const low = Math.max(t, x0);
  const high = Math.min(t + d, x1);
  if (!(high - low > 1e-9)) return { pieces: [], span, inside };
  // 从这里起按「放到哪了」算（不折回），内容位置是它折回循环以后的。
  const wa = down(low);
  const wb = down(high);
  if (faded(clip)) marks.push(SAY.fade);

  const inner = own ?? { unit, at: (x) => frame.at(up(x)), of: (a) => down(frame.of(a)), knots: frame.knots };
  const play = (from, to, own = inner) => (content === undefined ? [] : resolve(content, own, from, to, ctx, depth + 1));
  if (content !== undefined) ctx.open.add(content);

  let pieces;
  // 不绕循环的，放到 playStop 为止。
  if (!loops) {
    pieces = play(wa, Math.min(wb, stop ?? wb));
    // 短得连一格都不到的循环，绕起来同样数不完。
    const brief = loopEnd - loopStart > 0 && loopEnd - loopStart <= 1e-6 && loopEnd > ps && wb > loopEnd;
    // 只写了一头的、两头写反了的，没有照着绕。
    if (brief || (loopStart === undefined) !== (loopEnd === undefined) || loopEnd < loopStart) marks.push(SAY.loopMany);
  }
  else if (wb <= loopEnd + 2e-6) pieces = play(wa, wb);
  else if (wb - loopStart > (DAW_LIMITS.passes + 0.001) * (loopEnd - loopStart)) pieces = tooMany();
  else {
    const length = loopEnd - loopStart;
    const rest = (wb - loopStart) % length;
    // 正好停在一遍的末尾。原件里的数只写到六位的，每一遍能差出一格，差出来的不算零头。
    const slack = Math.min(1e-6 * (Math.round((wb - loopStart) / length) + 1), length / 1000);
    const flush = rest < slack || length - rest < slack;
    const passes = flush ? Math.round((wb - loopStart) / length) : Math.ceil((wb - loopStart) / length);
    const end = flush ? loopEnd : loopStart + rest;
    /** 第 k 遍（从 0 数）里放内容的 [from, to]，位置摆到第 k 遍上。 */
    const turn = (k, from, to) => {
      const offset = k * length;
      return play(from, to, k === 0 ? inner : shifted(inner, offset))
        .map((piece) => ({ ...piece, from: piece.from + offset, to: piece.to + offset, breaks: piece.breaks.map(([x, m]) => [x + offset, m]) }));
    };
    const whole = (list, from, to) => list.length === 1 && !list[0].loop && Math.abs(list[0].from - from) < 1e-6 && Math.abs(list[0].to - to) < 1e-6;
    const head = wa < loopEnd ? turn(0, wa, loopEnd) : [];
    const body = turn(1, loopStart, loopEnd);
    const one = whole(head, wa, loopEnd) && whole(body, loopEnd, loopEnd + length) && head[0].leaf === body[0].leaf && Math.abs(head[0].out - body[0].out) < 1e-6;
    // 余下的遍数不够它的，连量都不用量。
    const merged = one && passes <= ctx.left ? looped(head[0], body[0]) : null;
    if (one && passes > ctx.left) pieces = tooMany();
    else if (merged !== null) pieces = [merged];
    else {
      pieces = [];
      for (let k = 0; k < passes; k += 1) {
        const from = Math.max(wa - k * length, k === 0 ? wa : loopStart);
        const to = Math.min(wb - k * length, loopEnd);
        if (!(to - from > 1e-9)) continue;
        for (const piece of turn(k, from, to)) {
          need(pieces.length < DAW_LIMITS.clips, TOO_MANY);
          step(ctx);
          pieces.push({ ...piece, lacks: new Set([...piece.lacks, one ? SAY.unrollUneven : SAY.unroll]) });
        }
      }
    }

    /**
     * 整个循环区是同一段录音时，能不能还是一个带循环的片段：公共时间线只凭入点、循环、一个快慢推出各遍，
     * 推出来的每一遍末尾要和实在放到的地方对得上。对不上回 null。
     */
    function looped(first, second) {
      const at = (x) => frame.at(up(x));
      const [a, b] = [at(wa), at(wb)];
      // 速度不变、外面也没有拐点时，后面各遍和第二遍一样，量两遍就够。
      const alike = ctx.clock.steady(a, b) && !frame.knots.some((p) => p > a && p < b);
      const breaks = [...first.breaks];
      let out = second.out;
      for (let k = 1; k < passes; k += 1) {
        const last = k === passes - 1;
        if (alike && k > 1 && !last) continue;
        const list = k === 1 && (!last || flush) ? [second] : turn(k, loopStart, last ? end : loopEnd);
        if (list.length !== 1) return null;
        if (last) out = list[0].out;
        if (!alike || k === 1) for (const point of list[0].breaks) breaks.push(point);
        step(ctx, 1 + list[0].breaks.length);
      }
      const speed = speedOf(breaks, (x) => frame.at(up(x)), ctx.clock);
      const recorded = first.media !== undefined;
      if (!recorded && speed.uneven) return null;
      const seconds = recorded && speed.original;
      const measure = seconds ? ctx.clock.seconds : (p) => p;
      const each = second.out - second.in;
      let used = second.out - first.in; // 到这一遍末尾，素材走了多少
      for (let k = 0; k < passes - 1; k += 1, used += each) {
        const walked = measure(at(loopEnd + k * length)) - measure(a);
        if (Math.abs(walked * (seconds ? 1 : speed.rate) - used) > 1e-3) return null;
      }
      return { ...first, to: wb, out, loop: [second.in, second.out], breaks, rounds: passes, ...(flush ? { turns: passes } : {}) };
    }
  }
  /** 不给循环：第一遍认出来的那一段拉到头，里层自己带的循环也不能跟着拉长。 */
  function tooMany() {
    marks.push(SAY.loopMany);
    // 第一遍放不出东西的垫一段空的：套在里层时，话要挂在一段上才带得出去。
    const [first = { in: 0, out: wb - wa, breaks: [], lacks: new Set([SAY.empty]) }] = wa < loopEnd ? play(wa, loopEnd) : [];
    const { loop, turns, rounds, ...piece } = first;
    return [{ ...piece, from: wa, to: wb }];
  }
  if (content !== undefined) ctx.open.delete(content);

  const disabled = off(clip, 'enable');
  const label = title(clip);
  // 拐点一层层搬出去也是活。
  step(ctx, pieces.reduce((sum, piece) => sum + piece.breaks.length, 0));
  return {
    span,
    inside,
    marks,
    hollow: content === undefined ? marks.find((why) => why === SAY.lostRef || why === SAY.cycle) ?? SAY.hollow : undefined,
    pieces: pieces.map((piece) => ({
      ...piece,
      from: up(piece.from),
      to: up(piece.to),
      breaks: piece.breaks.map(([x, m]) => [up(x), m]),
      lacks: new Set([...piece.lacks, ...marks]),
      ...(disabled ? { level: 0 } : {}),
      // 外层起了名字用外层的。
      name: label || piece.name || '',
    })),
  };
}

const apart = (a, b) => Math.abs(a - b) > Math.max(1e-3, 1e-4 * b);

/**
 * 照拐点 [[位置, 素材]] 量快慢：编排走一个单位素材走多少（`rate`）、是不是一直原速（`original`）、匀不匀（`uneven`）。
 * `at` 把位置换到编排里。
 */
function speedOf(breaks, at, clock) {
  // 一小段一小段：[编排里走多少, 按原速是几秒, 素材走多少]。
  const parts = [];
  for (let i = 1; i < breaks.length; i += 1) {
    const [[x0, m0], [x1, m1]] = [breaks[i - 1], breaks[i]];
    if (!(m1 - m0 > 1e-9)) continue; // 循环绕回去的那一下
    const [a, b] = [at(x0), at(x1)];
    parts.push([b - a, clock.seconds(b) - clock.seconds(a), m1 - m0]);
  }
  const [axis, heard, used] = [0, 1, 2].map((n) => parts.reduce((sum, part) => sum + part[n], 0));
  const rate = axis > 0 && used > 0 ? used / axis : 1;
  return {
    rate,
    // 一段段看，也合起来看：拐点密的时候每段都差得少。
    original: !(apart(used, heard) || parts.some(([, h, u]) => apart(u, h))),
    uneven: parts.some(([a, , u]) => apart(u, a * rate)),
  };
}

/**
 * 整遍放完的循环，素材那一侧要正好是那么多遍：照 `at`（六位小数）倒过来对，最后一遍停在 `at[1]` 上。
 * 写了 `stretch` 的对 `stretch`；没写的（原速，或没有录音、素材就按编排的单位）对循环的末尾。
 */
function wholeTurns(clip, turns, clock) {
  const [start, end] = clip.at;
  const [from, to] = clip.loop;
  if (clip.stretch !== undefined) {
    clip.stretch = (to - clip.in + (turns - 1) * (to - from)) / (end - start);
    return;
  }
  const used = clip.ref === undefined ? end - start : clock.seconds(end) - clock.seconds(start);
  clip.loop[1] = (used + clip.in + (turns - 1) * from) / turns;
  clip.out = clip.loop[1];
}

/** 带循环的一段记进整份的账；加上它就超了的不给循环，素材停在第一遍的末尾。 */
function afforded(piece, ctx) {
  if (!piece.loop) return piece;
  if (piece.rounds <= ctx.left) {
    ctx.left -= piece.rounds;
    return piece;
  }
  const { loop, turns, rounds, ...rest } = piece;
  return { ...rest, out: loop[1], lacks: new Set([...piece.lacks, SAY.loopMany]) };
}

/** 一个放置的段 → 片段。位置换到编排里，量拉伸。 */
function clipOf(piece, frame, clock) {
  const clip = { at: [q(frame.at(piece.from)), q(frame.at(piece.to))] };
  if (piece.media !== undefined) clip.ref = piece.media;
  // 素材那一侧不舍到六位：公共时间线拿它一遍遍推，舍过的数会推出多一遍的零头。
  clip.in = piece.in;
  clip.out = piece.out;
  if (piece.loop) clip.loop = [...piece.loop];
  const lacks = new Set(piece.lacks);
  const { rate, original, uneven } = speedOf(piece.breaks, frame.at, clock);
  if (piece.media !== undefined) {
    // 原速放的不写 `stretch`。
    if (!original) {
      clip.stretch = rate;
      lacks.add(SAY.stretched);
      if (uneven) lacks.add(SAY.uneven);
    }
    // 工程里写的录音长度。够不够长等量过录音再判（documents.mjs）。
    if (piece.length !== undefined) clip.length = piece.length;
  } else {
    // 没有录音的素材按编排的单位记：内容的时间和它不是一个单位、或整段拉伸过的，照比例换过来。
    if (Math.abs(rate - 1) > 1e-6) {
      clip.in = piece.in / rate;
      if (clip.loop) clip.loop = clip.loop.map((m) => m / rate);
    }
    clip.out = clip.loop ? piece.out / rate : clip.in + clip.at[1] - clip.at[0];
  }
  if (piece.turns !== undefined) wholeTurns(clip, piece.turns, clock);
  if (piece.level !== undefined) clip.level = piece.level;
  if (piece.name) clip.name = piece.name;
  if (lacks.size > 0) clip.lacks = [...lacks];
  return clip;
}

// ---- 编排 ----

function arrange(arrangement, ctx, tracks, byId, marksFound) {
  const { clock, lacks, stuck } = ctx;
  const params = new Map();
  for (const track of tracks) {
    for (const [name, say] of [['Volume', SAY.volumeMoves], ['Mute', SAY.muteMoves], ['Pan', SAY.pan]]) {
      const id = text(kid(track.channel, name), 'id');
      if (id !== undefined) params.set(id, { track, say });
    }
  }
  const markers = (element, frame) => {
    const local = framed(frame, unitOf(element), ctx);
    if (element) ctx.timed.push({ what: 'marks', element, unit: local.unit, track: null });
    for (const marker of kids(element, 'Marker')) {
      const time = number(marker, 'time');
      if (typeof time !== 'number' || q(local.at(time)) < 0) {
        lacks.add(SAY.marks);
        continue;
      }
      need(marksFound.length < DAW_LIMITS.points, '标记太多');
      marksFound.push([q(local.at(time)), title(marker)]);
    }
  };
  /** 编号重了的轨：第几组指着它的认给第几条。 */
  const used = new Map();
  const trackFor = (element) => {
    const id = text(element, 'track');
    const list = byId.get(id);
    if (list === undefined) {
      if (element.children.length > 0 || element.filled) lacks.add(SAY.ghost);
      return null;
    }
    const n = used.get(id) ?? 0;
    used.set(id, n + 1);
    return list[Math.min(n, list.length - 1)];
  };
  const walk = (element, outer, inherited, depth, parent) => {
    need(depth < DAW_LIMITS.depth, '编排套得太深');
    const track = element.attrs.has('track') ? trackFor(element) : inherited;
    const frame = framed(outer, unitOf(element), ctx);
    switch (element.name) {
      case 'Lanes':
        for (const child of element.children) walk(child, frame, track, depth + 1);
        break;
      case 'Clips':
        for (const child of element.children) {
          if (child.name === 'Clip') walk(child, frame, track, depth + 1, element);
          else stuck.push({ track, why: SAY.odd });
        }
        break;
      case 'Clip': {
        if (!track) {
          lacks.add(SAY.orphan);
          stuck.push({ track, why: SAY.orphan });
          break;
        }
        ctx.aside = new Set();
        const from = frame.of(0);
        let { pieces, span, inside, marks = [], bad } = placed(element, frame, from, DAW_LIMITS.time, ctx, depth);
        if (bad) {
          track.lacks.add(bad);
          stuck.push({ track, why: bad });
          break;
        }
        const [start, stop] = span.map((x) => q(frame.at(x)));
        if (stop <= 0 || stop === start) {
          const why = stop === start ? SAY.tiny : SAY.before;
          track.lacks.add(why);
          stuck.push({ track, why });
          break;
        }
        if (start < 0) ctx.aside.add(SAY.early);
        const place = { element, parent, frame, span: span.map(frame.at), ...inside };
        // 归到六位就没了长度的不算一段：里面只剩这种的，和里面是空的一样认，片段不能跟着没了。
        pieces = pieces.filter((piece) => q(frame.at(piece.to)) > q(frame.at(piece.from)));
        if (pieces.length === 0) {
          const low = Math.max(span[0], from);
          pieces = [{ from: low, to: span[1], in: 0, out: span[1] - low, breaks: [], lacks: new Set([SAY.empty, ...marks]), name: title(element) }];
        }
        const several = new Set(pieces.map((piece) => piece.leaf)).size > 1;
        for (const piece of pieces) {
          if (piece.notes) track.lacks.add(SAY.notes);
          const clip = clipOf(afforded(piece, ctx), frame, clock);
          const extra = [...ctx.aside, ...(several ? [SAY.nested] : [])];
          if (extra.length > 0) clip.lacks = [...new Set([...(clip.lacks ?? []), ...extra])];
          need((ctx.count += 1) <= DAW_LIMITS.clips, TOO_MANY);
          track.clips.push(Object.assign(clip, { place }));
        }
        track.places.push(place);
        break;
      }
      case 'Points': {
        const target = params.get(text(kid(element, 'Target'), 'parameter'));
        if (element.children.length <= kids(element, 'Target').length) break;
        ctx.timed.push({ what: 'points', element, unit: frame.unit, track: target?.track ?? track });
        if (target) target.track.lacks.add(target.say);
        else if (track) track.lacks.add(SAY.otherMoves);
        else lacks.add(SAY.otherMoves);
        break;
      }
      case 'Markers':
      case 'markers':
        markers(element, frame);
        break;
      case 'ClipSlot':
        if (kid(element, 'Clip') !== undefined) lacks.add(SAY.scene);
        break;
      default:
        stuck.push({ track, why: TIMELINES.has(element.name) ? SAY.loose : SAY.odd });
        if (TIMELINES.has(element.name)) (track ? track.lacks : lacks).add(SAY.loose);
    }
  };
  const root = { unit: clock.unit, at: (x) => x, of: (a) => a, knots: [] };
  const lanes = kid(arrangement, 'Lanes');
  if (lanes !== undefined) walk(lanes, root, null, 0);
  markers(kid(arrangement, 'Markers'), root);
  const read = [lanes, ...['Markers', 'TempoAutomation', 'TimeSignatureAutomation'].map((name) => kid(arrangement, name))];
  if (arrangement?.children.some((child) => !read.includes(child))) stuck.push({ track: null, why: SAY.odd });
}

/** id → 元素，给 `reference` 用。 */
function idsOf(root) {
  const ids = new Map();
  const stack = [root];
  while (stack.length > 0) {
    const one = stack.pop();
    const id = one.attrs.get('id')?.value;
    if (id !== undefined && TIMELINES.has(one.name) && !ids.has(id)) ids.set(id, one);
    for (const child of one.children) stack.push(child);
  }
  return ids;
}

/** 一个放置在编排里的一刻放着什么：[{ leaf, media, level, in }]，`in` 是那一刻的素材时间。循环、套着的都照放的样子算。 */
function soundingIn(place, at, ctx) {
  const [from, to] = [at, at + 1e-6].map(place.frame.of);
  return placed(place.element, place.frame, from, to, { ...ctx, open: new Set(), aside: new Set(), work: 0 }, 0)
    .pieces.map(({ leaf: one, media, level, in: first }) => ({ leaf: one, media, level, in: first }));
}

/**
 * project.xml 的根元素 → 认出来的工程：
 * { unit: 'b' | 's', tempo, meter, marks, tracks: [{ key, name, kind, up, level, muted, lacks, clips }], lacks, refs: Map<引用名, { path, external, seconds, rate, channels }> }。
 * 片段里的录音记的是引用名（`ref`）和工程里写的长度（`length`），摘要要读过录音才知道。
 *
 * 写回（rewrite.mjs）另要知道这些是从原文哪儿认来的，不进文档：
 * - 轨上的 `channel`、`places`：编排里最外层的 <Clip>，一个一项 { element, parent, frame, span（编排里占哪一段，不舍入）, unit, down, loop?, stop? }；片段的 `place` 指着它；
 * - `clock`；`timed`：摆在时间上、不是片段的 [{ what: 'tempo' | 'meter' | 'marks' | 'points', element, unit, track }]；
 * - `stuck`：摆在编排里、没认成片段的 [{ track, why }]，动不了它；`sounding(place, 一刻)`。
 */
export function readProject(root) {
  need(root.name === 'Project', '里面不是 DAWproject 工程');
  const transport = kid(root, 'Transport');
  const structure = kid(root, 'Structure');
  const arrangement = kid(root, 'Arrangement');
  const lacks = new Set();
  sweep(root, lacks);
  for (const scene of kids(kid(root, 'Scenes'), 'Scene')) {
    const stack = [scene];
    while (stack.length > 0) {
      const one = stack.pop();
      if (one.name === 'Clip') lacks.add(SAY.scene);
      else for (const child of one.children) stack.push(child);
    }
  }
  const unit = unitOf(kid(arrangement, 'Lanes')) ?? unitOf(arrangement) ?? 'beats';
  const ctx = { lacks, refs: new Map(), ids: idsOf(root), open: new Set(), aside: new Set(), work: 0, count: 0, left: DAW_LIMITS.passes, timed: [], stuck: [] };
  const clock = ctx.clock = tempoOf(transport, arrangement, unit, ctx);
  const meter = meterOf(transport, arrangement, ctx);
  const { tracks, byId } = tracksOf(structure, lacks);
  const marks = [];
  arrange(arrangement, ctx, tracks, byId, marks);
  marks.sort((a, b) => a[0] - b[0]);
  for (const track of tracks) {
    // 按开始的时刻排，同时开始的照原文先后。
    track.clips.sort((a, b) => a.at[0] - b.at[0]);
  }
  return {
    unit: unit === 'beats' ? 'b' : 's',
    tempo: clock.tempo,
    meter,
    marks,
    lacks: [...lacks],
    refs: ctx.refs,
    clock,
    timed: ctx.timed,
    stuck: ctx.stuck.map(({ track, why }) => ({ track: track?.key ?? null, why })),
    sounding: (place, at) => soundingIn(place, at, ctx),
    tracks: tracks.map((track) => ({ channel: track.channel, places: track.places, key: track.key, name: track.name, kind: track.kind, up: track.up?.key ?? null, level: track.level, muted: track.muted, lacks: [...track.lacks], clips: track.clips })),
  };
}
