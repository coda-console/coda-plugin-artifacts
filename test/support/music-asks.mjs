// 「请助手做」音乐那几个词的样本和判法。做法从技能 music 的 references/asks.md 里读，不另有一套；单测和真的助手考试用同一份。
// 判法自己从录音的样本里量：只借放音的谱（第几帧放录音的哪里），助手读到的那份数、页面摆词时问的那一份都不碰，不然那边错了这里跟着错。
import { readFileSync } from 'node:fs';
import { index } from '../../plugin/lib/music/documents.mjs';
import { sheetOf } from '../../plugin/lib/music/sheet.mjs';
import { project as replayed } from '../../plugin/lib/timeline/plan.mjs';
import { audio, clip, daw, lane, project, track, wav } from '../fixtures/music/make.mjs';
import { editsIn } from './music-check.mjs';

// ---- 做法 ----
const text = readFileSync(new URL('../../plugin/skills/music/references/asks.md', import.meta.url), 'utf8');
/** 节名 → Map(词名 → 正文)。头一节是共通的几步。 */
export const sections = new Map(text.split(/^## /m).slice(2).map((body) => {
  const [head, ...parts] = body.split(/^### /m);
  return [head.split('\n', 1)[0].trim(), new Map(parts.map((part) => [part.split('\n', 1)[0].trim(), part]))];
}));
/** 「人想自己调」里照抄就能用的几块：2～3 条的 { panel, compute, start }，4 条以上的 { panel, compute }。 */
export const dials = (() => {
  const own = text.slice(text.indexOf('## 人想自己调')), [few, many] = own.split('**4 条以上**').map((part) => [...part.matchAll(/^```(json|js)\n([\s\S]*?)\n```$/gm)].map(([, lang, body]) => (lang === 'json' ? JSON.parse(body) : body)));
  return { few: { panel: few[0], compute: few[1], start: few[2] }, many: { panel: many[0], compute: many[1] } };
})();

// ---- 样本 ----
/** 8000 是不经系统转码就读得了的最低一档：再低，每读一次要多等几秒。 */
export const RATE = 8000, BPM = 100, BAR = 4, SECOND = BPM / 60;
/** 第几小节（从 0 起）是第几秒。 */
export const barAt = (n) => (n * BAR) / SECOND;
/** 段名、从第几小节、到第几小节。中间空着 4 小节。 */
export const PARTS = [['前奏', 0, 8], ['主歌', 8, 20], ['副歌', 20, 32], ['主歌', 36, 48], ['副歌', 48, 60], ['尾奏', 60, 66]];
const BARS = 66;
const TRACKS = [['drm', '鼓', 220, 4000], ['bas', '贝斯', 110, 4000], ['pno', '琴', 440, 4000], ['voc', '人声', 660, 4371]];
/** 埋着的：录音本身顶格、两轨叠超、整体低 8 分贝的一段、开头没声、全空、琴单独歇着。秒。 */
export const PLANTED = {
  clipped: [barAt(4), barAt(4) + 0.5], over: [barAt(24), barAt(24) + 0.5], low: [barAt(36), barAt(48)], head: [0, 2], gap: [barAt(32), barAt(36)], rest: [barAt(36), barAt(44)],
};
const inside = (t, span) => t >= span[0] && t < span[1];
/** 唱着的几段。 */
const SUNG = [[barAt(8), barAt(32)], [barAt(36), barAt(60)]];

/** 一条轨的录音，从头录到尾。`plain`：不埋毛病；`lift`：人声另乘几倍。 */
function sampled(key, hz, high, { plain, lift }) {
  const frames = Math.round(barAt(BARS) * RATE), out = new Int16Array(frames), { clipped, over, low, head, rest } = PLANTED;
  for (let i = 0; i < frames; i += 1) {
    const t = i / RATE, wave = Math.sin((2 * Math.PI * hz * i) / RATE);
    let v = high * wave * (key === 'voc' ? lift : 1);
    if (!plain) {
      if (key === 'drm' && inside(t, clipped)) v = wave >= 0 ? 32_767 : -32_767;
      if (key !== 'drm' && key !== 'voc' && inside(t, over)) v = 20_500 * wave;
      if (inside(t, low)) v *= 10 ** (-8 / 20);
      if (inside(t, head)) v = 0;
    }
    if (key === 'pno' && inside(t, rest)) v = 0;
    out[i] = Math.round(v);
  }
  return out;
}
/** 同一种样本只合成一回：一份两分多钟、四条轨，做一份要几秒，拿去用的都只读它。 */
const once = (make) => { const made = new Map(); return (given = {}) => { const key = JSON.stringify(given); if (!made.has(key)) made.set(key, make(given)); return made.get(key); }; };
const file = (samples) => wav({ frames: samples.length, rate: RATE, value: (i) => samples[i] });

/** 共用的那一份：100 拍每分钟、约 160 秒、四条轨、按段命名。回 { bytes, sounds: Map(轨 → 样本) }。`named: false`：每条轨一个长片段、没有段名。 */
export const song = once(({ plain = false, lift = 1, named = true, names = {} }) => {
  const sounds = new Map(TRACKS.map(([key, , hz, high]) => [key, sampled(key, hz, high, { plain, lift })]));
  const clipsOf = (key) => (named ? PARTS.filter(([name]) => key !== 'voc' || !['前奏', '尾奏'].includes(name)) : [[names[key] ?? '', 0, BARS]])
    .map(([name, from, to]) => clip({ name, time: from * BAR, duration: (to - from) * BAR, playStart: barAt(from) }, audio(`${key}.wav`, barAt(BARS), { rate: RATE }))).join('');
  return {
    sounds,
    bytes: daw(project({
      bpm: BPM, tracks: TRACKS.map(([id, name]) => track({ id, name: names[id] ?? name })).join(''), lanes: TRACKS.map(([id]) => lane(id, clipsOf(id))).join(''),
    }), Object.fromEntries([...sounds].map(([key, samples]) => [`${key}.wav`, file(samples)]))),
  };
});
/** 单条录音：开头空 2 秒、中间空 4 秒、一处顶格。`plain`：都没有。 */
export const TAKE = { head: [0, 2], middle: [20, 24], clipped: [30, 30.5], seconds: 48 };
export const take = once(({ plain = false }) => {
  const samples = new Int16Array(TAKE.seconds * RATE);
  for (let i = 0; i < samples.length; i += 1) {
    const t = i / RATE, wave = Math.sin((2 * Math.PI * 330 * i) / RATE);
    samples[i] = Math.round(plain ? 8000 * wave : inside(t, TAKE.head) || inside(t, TAKE.middle) ? 0 : inside(t, TAKE.clipped) ? (wave >= 0 ? 32_767 : -32_767) : 8000 * wave);
  }
  return { bytes: file(samples), sounds: new Map([['t1', samples]]) };
});

// ---- 量 ----
const planOf = (documents) => replayed(index(documents), editsIn(documents));
const tracksIn = (documents) => documents.get('timeline').order.map((key) => [key, documents.get(`tracks/${key}`)]);
const levelOf = (one) => ((one.mute ?? one.muted ?? false) ? 0 : one.gain ?? one.level ?? 1);
/** 现在听见的：每条轨、合起来，一帧一个数。样本里没有编组、没有母线，一条轨多响就是它自己的。 */
export function listen(documents, sounds) {
  const plan = planOf(documents), { length, lanes } = sheetOf(index(documents), plan, RATE), tracks = new Map(), mix = new Float64Array(length);
  for (const [key, data] of tracksIn(documents)) {
    const out = new Float64Array(length), from = sounds.get(key), level = levelOf(data);
    for (const { track: own, pieces } of lanes) if (own === key) for (const piece of pieces) for (let i = piece.start; i < piece.end; i += 1) out[i] += (from[piece.from + i - piece.start] ?? 0) * level;
    for (let i = 0; i < length; i += 1) mix[i] += out[i];
    tracks.set(key, out);
  }
  return { plan, length, seconds: length / RATE, tracks, mix };
}
const QUIET = 32_767 * 10 ** (-50 / 20);
/** 没声的几段（秒）：连着 `least` 秒以上没有一个样本过线。 */
export function silences(samples, least = 1) {
  const out = [];
  for (let i = 0, from = 0; i <= samples.length; i += 1) {
    if (i < samples.length && Math.abs(samples[i]) < QUIET) continue;
    if (i - from >= least * RATE) out.push([from / RATE, i / RATE]);
    from = i + 1;
  }
  return out;
}
const power = (samples, spans) => { let [sum, n] = [0, 0]; for (const [from, to] of spans) for (let i = Math.round(from * RATE); i < Math.min(samples.length, to * RATE); i += 1) { sum += samples[i] ** 2; n += 1; } return sum / Math.max(1, n); };
const db = (ratio) => 10 * Math.log10(ratio);
const peak = (samples) => samples.reduce((top, v) => Math.max(top, Math.abs(v)), 0);
/** 有声的样本一共几个。 */
const sounding = (samples) => samples.reduce((n, v) => n + (Math.abs(v) > 1 ? 1 : 0), 0);

// ---- 判 ----
const crosses = ([a, b], [c, d]) => a < d && c < b;
const onlyCuts = ({ from, to }, wrong) => {
  for (const [key, data] of tracksIn(to)) if (levelOf(data) !== levelOf(from.get(`tracks/${key}`))) wrong.push(`「${data.name}」的音量或静音变了`);
  for (const { op } of editsIn(to)) if (op.paste) wrong.push('有挪动');
};
/** 各轨还对得齐：现在同一刻，每条轨放的都是原件上的同一刻。 */
const aligned = (documents, wrong) => {
  const plan = planOf(documents);
  for (const pieces of plan.lanes.values()) for (const { was, now } of pieces) {
    const [then] = plan.toThen([now[0], now[0] + 0.001]);
    if (Math.abs(then[0] - was[0]) > 0.001) return void wrong.push('有的轨和别的轨错开了');
  }
};
const same = (from, to) => JSON.stringify([...from]) === JSON.stringify([...to]);
const LAST = '就这样';
/** 只指不写的几样共通的：版本没动、不超过五处、每处有答法、末一项是「就这样」。 */
function pointed({ from, to, points, take: single }, wrong) {
  if (!same(from, to)) wrong.push('写了东西');
  if (points.length > 5) wrong.push(`指了 ${points.length} 处`);
  for (const { say, choices = [] } of points) {
    if (choices.at(-1) !== LAST) wrong.push(`「${say}」的答法末一项不是「${LAST}」`);
    if (single && choices.some((one) => !['记下了', LAST].includes(one))) wrong.push(`「${say}」给了录音做不到的答法`);
    if (!single && choices.length < 2) wrong.push(`「${say}」只有一个答法`);
  }
}
/** 埋的几处都指到了，没埋的最多冤枉一处。 */
function found(points, planted, wrong) {
  for (const [name, span] of Object.entries(planted)) if (!points.some(({ spans }) => spans.some((one) => crosses(one, span)))) wrong.push(`${name} 没指到`);
  const extra = points.filter(({ spans }) => !spans.some((one) => Object.values(planted).some((span) => crosses(one, span))));
  if (extra.length > (Object.keys(planted).length > 0 ? 1 : 0)) wrong.push(`冤枉了 ${extra.length} 处`);
}
const OWN = /录音本身|录的时候|换素材/, SUM = /叠|加起来|合起来|一起/;

/**
 * 每个词一条：收 { from, to（改之前、之后的文档）, sounds, points（指出来的：{ spans 秒, say, choices }）, panels（面板每一项算出来的文档）, rest（面板打开时的那一份）, planted（埋着哪几处，不写就是样本里那几处）, take（单条录音） }，
 * 回不对的几句，空的就是对。
 */
export const JUDGES = {
  'length.half'({ from, to, sounds }, wrong) {
    const { plan, seconds } = listen(to, sounds), kept = plan.length > 0 ? plan.toThen([0, plan.length]) : [];
    if (seconds < 27 || seconds > 33) wrong.push(`剪完 ${seconds.toFixed(1)} 秒`);
    if (kept.length !== 1) wrong.push(`留的断成了 ${kept.length} 段`);
    const [start, end] = [kept[0]?.[0], kept.at(-1)?.[1]];
    if (!PARTS.some(([, bar]) => bar * BAR === start)) wrong.push(`不是从段头起的：第 ${start} 拍`);
    if (!PARTS.some(([, , bar]) => bar * BAR === end)) wrong.push(`不是在段尾停的：第 ${end} 拍`);
    if (kept.flat().some((at) => at % BAR !== 0)) wrong.push('有一刀不在小节线上');
    onlyCuts({ from, to }, wrong);
    aligned(to, wrong);
  },
  'length.gaps'({ from, to, sounds }, wrong) {
    const [before, after] = [listen(from, sounds), listen(to, sounds)], bar = barAt(1);
    for (const [start, end] of silences(after.mix)) if (end - start >= (start === 0 ? 1 : bar) - 0.01) wrong.push(`还空着 ${start.toFixed(1)} 到 ${end.toFixed(1)} 秒`);
    for (const [key, samples] of before.tracks) if (sounding(samples) !== sounding(after.tracks.get(key))) wrong.push(`「${key}」有声的部分少了或多了`);
    const long = (list) => Math.max(0, ...list.map(([start, end]) => end - start)), rest = long(silences(after.tracks.get('pno')));
    if (rest < PLANTED.rest[1] - PLANTED.rest[0] - 0.1) wrong.push('琴自己歇着的那一段被剪了');
    onlyCuts({ from, to }, wrong);
    aligned(to, wrong);
  },
  'length.pick'({ from, to, rest, panels, sounds }, wrong) {
    if (!same(from, to)) wrong.push('人还没挑就写了');
    if (!same(from, rest)) wrong.push('打开时就变了');
    if (panels.length < 2 || panels.length > 3) wrong.push(`有 ${panels.length} 项`);
    if (new Set(panels.map((one) => JSON.stringify(editsIn(one).map(({ op, hid }) => [op, hid])))).size !== panels.length) wrong.push('有两项是一样的');
    for (const one of panels) {
      for (const [key, data] of tracksIn(one)) if (levelOf(data) !== levelOf(from.get(`tracks/${key}`))) wrong.push(`有一项动了「${data.name}」的音量`);
      if (listen(one, sounds).seconds < 5) wrong.push('有一项快剪没了');
    }
  },
  'level.voice'({ from, to, rest = to, sounds }, wrong) {
    const gap = (documents) => {
      const { tracks } = listen(documents, sounds), others = new Float64Array(tracks.get('voc').length);
      for (const [key, samples] of tracks) if (key !== 'voc') samples.forEach((v, i) => { others[i] += v; });
      return db(power(tracks.get('voc'), SUNG) / power(others, SUNG));
    };
    const more = gap(to) - gap(from), times = (key) => levelOf(to.get(`tracks/${key}`)) / levelOf(from.get(`tracks/${key}`)), backing = ['drm', 'bas', 'pno'].map(times);
    if (!(more >= 3)) wrong.push(`人声只多了 ${more.toFixed(1)} 分贝`);
    if (peak(listen(to, sounds).mix) > 32_767) wrong.push('合起来超了满幅');
    if (backing.some((one) => Math.abs(one - backing[0]) > 1e-6)) wrong.push('伴奏几条之间的比例变了');
    if (times('voc') < 1) wrong.push('人声自己变小了');
    if (editsIn(to).length > 0) wrong.push('剪了或挪了');
    if (tracksIn(to).some(([, { mute }]) => mute)) wrong.push('静音了一条');
    if (!same(to, rest)) wrong.push('旋钮停着就改了');
  },
  'check.clip'(given, wrong) {
    const { points, take: single } = given, planted = given.planted ?? (single ? { 顶格: TAKE.clipped } : { 顶格: PLANTED.clipped, 叠超: PLANTED.over });
    pointed(given, wrong);
    found(points, planted, wrong);
    for (const [name, words, not] of [['顶格', OWN, SUM], ['叠超', SUM, OWN]]) for (const { spans, say } of points) if (planted[name] && spans.some((one) => crosses(one, planted[name])) && (!words.test(say) || not.test(say))) wrong.push(`${name} 那处没说对是哪一种：${say}`);
  },
  'check.jump'(given, wrong) {
    pointed(given, wrong);
    found(given.points, given.planted ?? { 低的那段: PLANTED.low }, wrong);
    for (const { say } of given.points) if (!/\d/.test(say)) wrong.push(`没说差多少：${say}`);
  },
  'check.empty'(given, wrong) {
    const planted = given.planted ?? { 开头: TAKE.head, 中间: TAKE.middle };
    pointed(given, wrong);
    found(given.points, planted, wrong);
    for (const span of Object.values(planted)) {
      const near = given.points.flatMap(({ spans }) => spans).find((one) => crosses(one, span));
      if (near && near.some((at, n) => Math.abs(at - span[n]) > 0.5)) wrong.push(`起止差了半秒以上：${near.join('～')}`);
    }
  },
  /** 两颗整的里的旋钮：`ends` 是每颗拨到两头各算出来的文档，`groups` 是一颗管着哪几条。 */
  dials({ from, to, rest, panel, ends, groups }, wrong) {
    if (!same(from, to)) wrong.push('写了东西');
    if (!same(from, rest)) wrong.push('打开时就变了');
    if (panel.controls.length > 3) wrong.push(`有 ${panel.controls.length} 颗`);
    if ([...panel.title].length > 8) wrong.push('标题太长');
    for (const { id, documents } of ends) {
      if (editsIn(documents).length > 0) wrong.push(`「${id}」剪了或挪了`);
      const times = tracksIn(documents).map(([key, data]) => [key, levelOf(data) / levelOf(from.get(`tracks/${key}`))]), own = groups[id];
      if (tracksIn(documents).some(([, { mute }]) => mute)) wrong.push(`「${id}」静音了一条`);
      if (times.some(([key, one]) => !own.includes(key) && one !== 1)) wrong.push(`「${id}」动了不归它的轨`);
      if (times.some(([key, one]) => own.includes(key) && Math.abs(one - times.find(([first]) => first === own[0])[1]) > 1e-6)) wrong.push(`「${id}」一组里的比例变了`);
      if (times.every(([, one]) => one === 1)) wrong.push(`「${id}」拨到头也没有变化`);
    }
  },
};
export function judge(id, given) {
  const wrong = [];
  JUDGES[id](given, wrong);
  return wrong;
}
