// 随手造一份合规格（Project.xsd）的工程，和一份裁判：拿 project.xml 问「某条轨、某一刻放着什么」。
// 裁判不引 lib/ 里认工程、重放、写回的任何一行，拍秒换算也自己算；只认这里造得出来的写法。
import { audio, clip, daw, track, transport, warps, wav, xml } from './make.mjs';

const SECOND = wav({ frames: 800, rate: 8000 });
const PACK = { 'metadata.xml': '<MetaData/>', 'audio/a.wav': SECOND, 'audio/b.wav': wav({ frames: 400, rate: 8000, hz: 660 }) };
const LONG = 400; // 录音写得够长，不让「录音不够长」掺进来

/** 开头不在整格上的数：六位以后还有零头，真导出来的就有。 */
const ODD = [0, 0, 0, 0, 0.00003433227539, 1 / 3, 0.1234565, 0.9999997];

/** `r`：random.mjs 的。回 { bytes, text, pack }。`plain`：不放写回会拒绝的东西。 */
export function song(r) {
  const beats = r.int(4) > 0, unit = beats ? 'beats' : 'seconds', bpm = r.pick([60, 120, 90, 173]);
  let ids = 0;
  const id = () => `n${(ids += 1)}`;
  const sample = () => audio(r.pick(['audio/a.wav', 'audio/b.wav']), LONG, { rate: 8000 }).replace('<Audio ', `<Audio id="${id()}" `);
  const notes = () => `<Notes id="${id()}">${Array.from({ length: 1 + r.int(3) }, () => `<Note time="${r.int(8)}" duration="1" channel="0" key="${60 + r.int(12)}"/>`).join('')}</Notes>`;
  const stretched = () => {
    const speed = r.pick([0.5, 0.352941, 1]);
    const points = r.int(2) ? [[0, 0], [64, 64 * speed]] : [[0, 0], [3, 3 * speed * 1.3], [7.5, 7.5 * speed * 0.9], [64, 64 * speed]];
    return warps(sample(), points).replace('<Warps ', `<Warps id="${id()}" `);
  };
  /** 一块内容 → [内容, 内容的单位]；没写单位的照规格：录音按秒，别的跟着外面。 */
  const content = () => r.pick([
    () => [sample(), 'seconds'],
    () => [stretched(), 'beats'],
    () => [stretched(), 'beats'],
    () => [notes(), 'beats'],
    () => [`<Clips id="${id()}">${[0, 3, 7].map((time) => clip({ time: time + r.pick(ODD), duration: 2 + r.int(2), contentTimeUnit: 'beats', playStart: r.int(3) }, r.int(2) ? stretched() : notes())).join('')}</Clips>`, 'beats'],
  ])();
  const long = (length) => length + r.pick(ODD);
  const clipsOn = () => {
    const out = [];
    for (let at = r.int(4); at < 40;) {
      const length = 2 + r.int(12), [inside, own] = content(), attrs = { time: at + r.pick(ODD), duration: long(length) };
      if (own !== unit || r.int(2)) attrs.contentTimeUnit = own;
      if (r.int(2)) attrs.playStart = r.int(3) + r.pick(ODD);
      if (r.int(3) === 0) Object.assign(attrs, { loopStart: r.pick([0, 0, 1]), loopEnd: r.pick([3, 4, 4.00003433227539, 5.5]) });
      else if (r.int(4) === 0) attrs.playStop = (attrs.playStart ?? 0) + 2 * length;
      if (r.int(3) === 0) Object.assign(attrs, { fadeTimeUnit: r.pick(['beats', 'seconds']), fadeInTime: r.pick([0, 0.5, 3]), fadeOutTime: r.pick([0, 0.25, 4]) });
      if (r.int(8) === 0) attrs.enable = false;
      if (r.int(3) === 0) attrs.name = r.pick(['副歌', 'a &amp; b', 'x']);
      out.push(`\n  ${clip(attrs, inside)}`);
      at += length + (r.int(5) === 0 ? -1 : 1 + r.int(5)); // 偶尔叠着一点
    }
    return out.join('');
  };
  const keys = ['鼓', '琴', '人声', '贝斯'].slice(0, 2 + r.int(3)).map((name, n) => [`t${n}x`, name]);
  const moves = (key) => {
    const points = Array.from({ length: 2 + r.int(3) }, (_, n) => `<RealPoint time="${n === 0 ? 0 : n * 9 + r.pick(ODD)}" value="${r.pick([0, 0.25, 0.8, 1])}" interpolation="${r.pick(['linear', 'hold'])}"/>`);
    return `<Points id="${id()}" unit="linear"><Target parameter="${key}-vol"/>${points.join('')}</Points>${r.int(2) ? `<Points id="${id()}"><Target parameter="${key}-mute"/><BoolPoint time="0" value="false"/><BoolPoint time="${7 + r.int(20)}" value="true"/></Points>` : ''}`;
  };
  const lanes = keys.map(([key]) => `<Lanes track="${key}" id="${id()}"${r.int(8) === 0 ? ` timeUnit="${beats ? 'seconds' : 'beats'}"` : ''}><Clips id="${id()}">${clipsOn()}\n</Clips>${r.int(3) === 0 ? moves(key) : ''}</Lanes>`).join('\n');
  const after = [
    r.int(2) ? `<Markers id="${id()}">${Array.from({ length: 1 + r.int(4) }, (_, n) => `<Marker time="${n * 11 + r.pick(ODD)}" name="第${n}段"/>`).join('')}</Markers>` : '',
    r.int(2) ? `<TempoAutomation id="${id()}" unit="bpm"><Target parameter="tempo"/>${[0, 8 + r.int(8), 24 + r.int(40)].slice(0, 1 + r.int(3)).map((time) => `<RealPoint time="${time}" value="${r.pick([60, 90, 120, 200])}" interpolation="${r.pick(['hold', 'hold', 'linear'])}"/>`).join('')}</TempoAutomation>` : '',
    r.int(3) === 0 ? `<TimeSignatureAutomation id="${id()}"><Target parameter="meter"/>${r.int(2) ? `<TimeSignaturePoint time="${8 + r.int(20)}" numerator="3" denominator="4"/>` : ''}</TimeSignatureAutomation>` : '',
  ].join('');
  const text = xml(`${transport(bpm)}<Structure>${keys.map(([key, name]) => track({ id: key, name, unit: r.int(4) ? 'linear' : 'decibel', volume: r.pick([1, 0.5, 0.316228]) })).join('')}</Structure><Arrangement id="arr"><Lanes timeUnit="${unit}" id="${id()}">\n${lanes}\n</Lanes>${after}</Arrangement><Scenes/>`);
  const entries = { ...PACK };
  return { text, bytes: daw(text, entries, { zip64: r.int(6) === 0, comment: r.int(4) ? '' : '备注' }) };
}

// ---- 裁判 ----

/** 极小的一个 XML 读法，只够读这里和 Bitwig 写的：{ name, attrs, children, text（原文那一截） }。 */
export function tree(text) {
  const root = { name: '', attrs: {}, children: [] }, stack = [root];
  for (const found of text.matchAll(/<(\/?)([A-Za-z]+)((?:\s+[\w:]+\s*=\s*"[^"]*")*)\s*(\/?)>/g)) {
    const [tag, close, name, attrs, self] = found;
    if (close) {
      const one = stack.pop();
      if (one.name !== name) throw new Error(`裁判读不成对：${name}`);
      one.text = text.slice(one.start, found.index + tag.length);
      continue;
    }
    const one = { name, attrs: Object.fromEntries([...attrs.matchAll(/([\w:]+)\s*=\s*"([^"]*)"/g)].map(([, key, value]) => [key, value])), children: [], start: found.index, text: tag };
    stack.at(-1).children.push(one);
    if (!self) stack.push(one);
  }
  if (stack.length !== 1) throw new Error('裁判读到一半没了');
  return root.children[0];
}
export const all = (one, name) => one.children.flatMap((child) => [...(child.name === name ? [child] : []), ...all(child, name)]);
const first = (one, name) => one?.children.find((child) => child.name === name);
const num = (one, name, other) => (one.attrs[name] === undefined ? other : Number(one.attrs[name]));
const TIMELINES = ['Clips', 'Lanes', 'Warps', 'Audio', 'Notes'];

/** 一条跳着、直着走的线在 x 处的值：[[x, 值, 直着到下一点]]；头一点以前是 `early`。正在一点上算右边。 */
const lineAt = (points, x, early) => {
  let n = -1;
  while (n + 1 < points.length && points[n + 1][0] <= x) n += 1;
  if (n < 0) return early;
  const [at, value, straight] = points[n], next = points[n + 1];
  return straight && next ? value + ((next[1] - value) * (x - at)) / (next[0] - at) : value;
};
const pointsIn = (element, value) => (element?.children ?? []).filter(({ name }) => name !== 'Target').map((one) => [num(one, 'time'), value(one), one.attrs.interpolation === 'linear']);

/** 一份 project.xml → { unit, tracks, at(轨, 一刻) → [{ 什么, 素材时间, 开没开 }], tempo(x), meter(x), moves(第几组, x), marks }，x 是编排的单位。 */
export function judge(text) {
  const project = tree(text), arrangement = first(project, 'Arrangement'), lanes = first(arrangement, 'Lanes');
  const unit = lanes.attrs.timeUnit, still = num(first(first(project, 'Transport'), 'Tempo'), 'value');
  const beatsPerMinute = pointsIn(first(arrangement, 'TempoAutomation'), (one) => num(one, 'value'));
  const tempo = (x) => lineAt(beatsPerMinute, x, beatsPerMinute[0]?.[1] ?? still);
  // 从 0 到 x，另一种单位走了多少：一程一程，照定义积分（按拍的表是 ∫60/bpm，按秒的表是 ∫bpm/60）。
  const other = (x) => {
    const edges = [0, ...beatsPerMinute.map(([at]) => at).filter((at) => at > 0 && at < x), x];
    let sum = 0;
    for (let n = 1; n < edges.length; n += 1) {
      const [a, b] = [edges[n - 1], edges[n]], from = tempo(a), to = a === b ? from : 2 * tempo((a + b) / 2) - from;
      if (unit === 'seconds') sum += ((b - a) * (from + to)) / 120;
      else sum += Math.abs(to - from) < 1e-12 ? (60 * (b - a)) / from : (60 * (b - a) * Math.log(to / from)) / (to - from);
    }
    return sum;
  };
  const back = (value) => {
    if (value < 0) return (value * 1e-3) / other(1e-3); // 第 0 刻以前照开头的速度走
    let [low, high] = [0, 1];
    while (other(high) < value) high *= 2;
    for (let n = 0; n < 60; n += 1) {
      const mid = (low + high) / 2;
      if (other(mid) <= value) low = mid;
      else high = mid;
    }
    return low;
  };
  const inUnit = (x, which) => (which === unit ? x : other(x)), onAxis = (value, which) => (which === unit ? value : back(value));
  /** 一块内容在它自己的第 p 刻（单位是 `own`，那时编排走到 `x`）放着什么。 */
  const sounding = (one, p, own, x) => {
    if (one.name === 'Audio') return [{ what: first(one, 'File').attrs.path, at: p }];
    if (one.name === 'Notes') return [{ what: one.children.map((note) => note.text).join(''), at: p }];
    if (one.name === 'Warps') {
      const points = one.children.filter(({ name }) => name === 'Warp').map((warp) => [num(warp, 'time'), num(warp, 'contentTime')]);
      let n = 0;
      while (n + 2 < points.length && points[n + 1][0] <= p) n += 1;
      const [[x0, y0], [x1, y1]] = points.slice(n);
      return sounding(one.children.find(({ name }) => TIMELINES.includes(name)), y0 + ((p - x0) * (y1 - y0)) / (x1 - x0), 'seconds', x);
    }
    return one.children.flatMap((child) => (child.name === 'Clip' ? inClip(child, p, own, x) : TIMELINES.includes(child.name) ? sounding(child, p, own, x) : []));
  };
  /** 外面的单位是 `outer`，走到第 p 刻；里外单位不一样的，拿编排的那一刻 `x` 换：先找它开头落在编排的哪儿。 */
  function inClip(one, p, outer, x) {
    const time = num(one, 'time'), inside = one.children.find(({ name }) => TIMELINES.includes(name));
    if (p < time || p >= time + num(one, 'duration', Infinity) || !inside) return [];
    const own = one.attrs.contentTimeUnit ?? inside.attrs.timeUnit ?? (inside.name === 'Audio' ? 'seconds' : outer);
    let c = num(one, 'playStart', 0) + (own === outer ? p - time : inUnit(x, own) - inUnit(onAxis(inUnit(x, outer) - (p - time), outer), own));
    const [low, high] = [num(one, 'loopStart'), num(one, 'loopEnd')];
    if (high !== undefined) while (c >= high) c -= high - low;
    else if (c >= num(one, 'playStop', Infinity)) return [];
    return sounding(inside, c, own, x).map((piece) => ({ ...piece, on: piece.on !== false && one.attrs.enable !== 'false' }));
  }
  const rows = new Map(all(lanes, 'Lanes').map((row) => [row.attrs.track, row]));
  const moving = all(lanes, 'Points').map((one) => ({ unit: [...rows.values()].find((row) => all(row, 'Points').includes(one)).attrs.timeUnit ?? unit, points: pointsIn(one, (point) => (point.name === 'BoolPoint' ? Number(point.attrs.value === 'true') : num(point, 'value'))) }));
  const meters = pointsIn(first(arrangement, 'TimeSignatureAutomation'), (one) => `${one.attrs.numerator}/${one.attrs.denominator}`);
  const plain = first(first(project, 'Transport'), 'TimeSignature').attrs;
  return {
    project, unit, tempo, rows,
    at: (key, x) => {
      const own = rows.get(key)?.attrs.timeUnit ?? unit;
      return all(rows.get(key) ?? { children: [] }, 'Clips').slice(0, 1).flatMap((row) => row.children).flatMap((one) => inClip(one, inUnit(x, own), own, x));
    },
    moves: moving.length,
    move: (n, x) => lineAt(moving[n].points, inUnit(x, moving[n].unit), null),
    meter: (x) => lineAt(meters, x, `${plain.numerator}/${plain.denominator}`),
    marks: all(arrangement, 'Marker').map((one) => [num(one, 'time'), one.attrs.name]),
    channel: (key) => first(all(first(project, 'Structure'), 'Track').find((one) => one.attrs.id === key), 'Channel'),
  };
}
