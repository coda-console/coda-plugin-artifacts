// 音乐那几个词照技能 music 的 references/asks.md 做一遍：经真的工具读、写、指，交给 music-asks.mjs 判。两份测试共用：做对了的（music-asks）、做坏了的（music-asks-wrong）。
import assert from 'node:assert/strict';
import { revealed } from '../../plugin/lib/formats/music-places.mjs';
import { clockOf } from '../../plugin/lib/timeline/q.mjs';
import { BAR, judge, PARTS, SECOND, song, TAKE, take } from './music-asks.mjs';
import { desk, planOf, SONG } from './music-env.mjs';

export const all = (bars) => `#time[0b:${bars * BAR}b]`;
/** 一份样本的头一版，量过的：做法都先量后写，同样几处量出来的一样。整首量一遍要几秒，考题里几十遍都是它。 */
const heard = new WeakMap();
async function measured(made, ids, ask) {
  if (!heard.has(made)) heard.set(made, new Map());
  const known = heard.get(made), key = ids.join(' ');
  if (!known.has(key)) known.set(key, await ask());
  return structuredClone(known.get(key));
}
/** 打开一份，照做法读、写、指的那几样。 */
export async function open(t, made, name = SONG) {
  const e = await desk(t, made.bytes, name), from = await e.documents(name), version = await e.version(), points = [];
  const seconds = (at) => { const { unit, tempo } = from.get('timeline'); return clockOf(unit, tempo).seconds(at); };
  return {
    e, from, sounds: made.sounds, points, seconds,
    async hear(...ids) {
      assert.equal(await e.version(), version, '先量后写');
      return measured(made, ids, () => e.call('read', { file: name, ids: ids.map((id) => `${name}@${version}${id}`) }));
    },
    write: async (...writes) => { const done = await e.agent(writes); assert.equal(done.written, true, JSON.stringify(done)); },
    /** 指一处，再从记下来的那条批注里读回它是第几秒到第几秒：判的是真的落了地的。 */
    async point(at, say, choices) {
      const { thread } = await e.call('point', { file: name, at: [at].flat().map((one) => `${name}@${version}${one}`), say, choices });
      const { location, places = [], mark } = (await e.comments.list(e.id(name))).threads.find(({ id }) => id === thread), plan = planOf(from);
      points.push({ spans: [location, ...places.map((one) => one.location)].flatMap((one) => revealed(one, plan).targets.map(({ now }) => now.map(seconds))), say, choices: mark.choices });
    },
    to: () => e.documents(name),
  };
}
export const CHOICES = ['剪掉这一下', '这条轨小一点', '就这样'];
/** 量出来的一段写成地址：按秒的写 s，按拍的写 b。 */
const spanOf = ([from, to], unit = 'b') => `[${from}${unit}:${to}${unit}]`;
const gain = (times) => (key) => ({ op: 'update', path: `tracks/${key}`, patch: { gain: times }, ifMatch: undefined });

/** 每个词照做法怎么做。回交给判卷的那些；`bad` 是故意做坏的几种，每一种都要判得出来。 */
export const DOES = {
  async 'length.half'({ hear, write }, { from = 48, to = 60, more = [] } = {}) {
    const { mix } = await hear(...PARTS.map(([, a, b]) => `#time[${a * BAR}b:${b * BAR}b]`));
    assert.equal(mix.length, PARTS.length);
    const at = (a, b) => ({ op: 'set', path: `edits/c${a}`, data: { cut: `#time[${a * BAR}b:${b * BAR}b]` } });
    await write(...(from > 0 ? [at(0, from)] : []), ...(to < 66 ? [at(to, 66)] : []), ...more);
  },
  async 'length.gaps'({ hear, write }, { skip = [], tracks = 'time' } = {}) {
    const { mix: [{ loud }] } = await hear(all(66)), gaps = loud.quiet.filter(([from, to], n) => !skip.includes(n) && to - from >= (from === 0 ? SECOND : BAR));
    await write(...gaps.map((span, n) => ({ op: 'set', path: `edits/g${n}`, data: { cut: `#${tracks}${spanOf(span)}` } })));
  },
  async 'level.voice'({ e, write }, { back = 0.7, voice, more = [], uneven = back } = {}) {
    const ifMatch = async (one) => ({ ...one, ifMatch: await e.hash(one.path) });
    await write(...await Promise.all([gain(back)('drm'), gain(uneven)('bas'), gain(back)('pno'), ...(voice ? [gain(voice)('voc')] : [])].map(ifMatch)), ...await Promise.all(more.map(ifMatch)));
  },
  async 'check.clip'({ hear, point }, { mix = false, most = 9 } = {}) {
    const { within, mix: [whole] } = await hear(all(66));
    for (const { at, loud } of within.slice(0, most)) for (const span of loud.clipped) await point(at.slice(at.indexOf('#')).replace(/\[.*\]$/, spanOf(span)), mix ? '几条叠起来超了' : '录音本身顶了 0.5 秒', CHOICES);
    for (const span of whole.loud.over.filter((one) => !within.some(({ loud }) => loud.clipped.some(([a, b]) => a < one[1] && one[0] < b)))) await point(`#time${spanOf(span)}`, '贝斯和琴叠起来超了', CHOICES);
  },
  async 'check.jump'({ hear, point }, { by = 6 } = {}) {
    const ids = PARTS.map(([, a, b]) => `#time[${a * BAR}b:${b * BAR}b]`), { mix } = await hear(...ids), mean = mix.map(({ loud }) => loud.mean);
    for (let n = 1; n < mean.length - 1; n += 1) if (mean[n - 1] - mean[n] >= by) await point([ids[n - 1], ids[n]], `后一段轻了 ${Math.round(mean[n - 1] - mean[n])} 分贝`, CHOICES);
  },
  async 'check.empty'({ hear, point, e }, { shift = 0, choices = ['记下了', '就这样'] } = {}) {
    const { within: [{ loud }], music } = await hear(`#time[0s:${TAKE.seconds}s]`);
    assert.equal(e.mock !== undefined && music.length, TAKE.seconds);
    for (const [from, to] of loud.quiet) if (to - from >= (from === 0 ? 1 : to === TAKE.seconds ? 3 : 2)) await point(`#time[${from + shift}s:${to + shift}s]`, `空了 ${(to - from).toFixed(1)} 秒`, choices);
  },
};
export const sample = (id, more) => (id === 'check.empty' ? [take(more), '歌.wav'] : [song(more), SONG]);
export async function exam(t, id, how, more) {
  const [made, name] = sample(id, more), stage = await open(t, made, name);
  await DOES[id](stage, how);
  return judge(id, { from: stage.from, to: await stage.to(), sounds: made.sounds, points: stage.points, take: name !== SONG, ...(more?.plain ? { planted: {} } : {}) });
}
