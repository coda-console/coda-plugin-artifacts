// 助手的耳朵：读一段时间时，每条轨和合起来的各有多响，哪里顶了格、叠超了、没声。声音都是合成的，该是多少算得出来。
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { musicFormatOn } from '../plugin/lib/formats/music.mjs';
import { shelfAt } from '../plugin/lib/matter.mjs';
import { index } from '../plugin/lib/music/documents.mjs';
import { loudIn, loudOf } from '../plugin/lib/music/loud.mjs';
import { read } from '../plugin/lib/music/read.mjs';
import { levelsOf, sheetOf } from '../plugin/lib/music/sheet.mjs';
import { PEAKS, soundBusy } from '../plugin/lib/music/sound.mjs';
import { CELLS, quietOf, topsOf } from '../plugin/lib/music/useful.mjs';
import { project as replayed } from '../plugin/lib/timeline/plan.mjs';
import { audio, clip, daw, lane, project, room, track, wav } from './fixtures/music/make.mjs';
import { desk, SONG } from './support/music-env.mjs';

const here = room();
after(() => here.done());
const tmp = join(here.dir, 'tmp');
mkdirSync(tmp);
const RATE = 8000;
const NONE = { afconvert: join(here.dir, 'no-such-afconvert'), tmp };
const sine = (high, hz = 400) => (i) => high * Math.sin((2 * Math.PI * hz * i) / RATE);
/** 照第几秒换着来：[[到第几秒, 怎么写], …]。 */
const parts = (...list) => (i, c) => list.find(([until]) => i < until * RATE)[1](i, c);
const hush = () => 0;
const square = (i) => (i % 20 < 10 ? 32_767 : -32_767);
const file = (seconds, value, more = {}) => wav({ frames: seconds * RATE, rate: RATE, value, ...more });
/** 每分钟 120 拍：一秒两拍。`lanes`：轨 → [[第几拍起, 几拍, 文件, 片段上别的], …]，`files`：名字 → [几秒, 怎么写, 别的]。 */
function song(tracks, lanes, files) {
  const packed = Object.fromEntries(Object.entries(files).map(([name, given]) => [name, file(...given)]));
  const put = ([time, duration, name, more = {}]) => clip({ time, duration, ...more }, audio(name, files[name][0], { rate: RATE }));
  return daw(project({ tracks, lanes: Object.entries(lanes).map(([id, clips]) => lane(id, clips.map((one) => (Array.isArray(one) ? put(one) : one)).join(''))).join('') }), packed);
}
let count = 0;
async function opened(bytes, ext = 'dawproject') {
  const source = here.put(bytes, `in-${count += 1}.${ext}`), { documents, problem } = await read(source, ext, {});
  assert.equal(problem, undefined);
  const shelf = shelfAt(join(here.dir, `made-${count}`)), store = { ...shelf, taken: 0, take: (...given) => { store.taken += 1; return shelf.take(...given); } };
  const hand = { store, from: async (src, run) => run(() => source.path) };
  return { documents, store, hand, hear: () => loudOf(documents, hand, NONE) };
}
const near = (got, want, by = 0.2) => assert.ok(Math.abs(got - want) <= by, `${got}，该是 ${want.toFixed(2)}`);
/** 正弦的均方根比最高低 3.01 分贝。 */
const rms = (high) => 20 * Math.log10(high / 32_767) - 3.01;
/** 一份工程，读 `#…` 这几处。 */
async function reading(t, bytes, name = SONG) {
  const e = await desk(t, bytes, name, musicFormatOn(NONE));
  const ask = async (...ids) => { const v = await e.version(); return e.call('read', { file: name, ids: ids.map((id) => `${name}@${v}${id}`) }); };
  return { e, ask };
}
const rowsOf = ({ within }) => Object.fromEntries(within.map(({ at, ...one }) => [/#tracks\/([^[]+)/.exec(at)[1], one]));

test('平均多响：正弦算得准；自己的音量、外面编组的、母线的都乘上；单声道、两声道一样', async (t) => {
  const inside = track({ id: 'a', volume: 0.5 }) + track({ id: 'b', volume: 1 });
  const { ask } = await reading(t, song(track({ id: 'g', role: 'master', type: 'tracks', volume: 0.5, inside }) + track({ id: 'c' }), { a: [[0, 8, 'x.wav']], b: [[0, 8, 'two.wav']], c: [[0, 8, 'x.wav']] }, {
    'x.wav': [4, sine(16_000)], 'two.wav': [4, sine(16_000), { channels: 2 }],
  }));
  const got = await ask('#time[0b:8b]'), { a, b, c } = rowsOf(got);
  near(c.loud.mean, rms(16_000));
  near(b.loud.mean, rms(8000));
  near(a.loud.mean, rms(4000));
  assert.deepEqual([c.loud.clipped, c.loud.over, c.loud.quiet], [[], [], []]);
  near(got.mix[0].loud.mean, rms(16_000 + 8000 + 4000)); // 同一个频率，正好对齐
});

test('没声的格子不拉低平均；没声一秒以上的列出来，不到一秒的不列', async (t) => {
  const { ask } = await reading(t, song(track({ id: 'a' }), { a: [[0, 20, 'x.wav']] }, { 'x.wav': [10, parts([2, hush], [4, sine(9000)], [4.6, hush], [6, sine(9000)], [8.5, hush], [10, sine(9000)])] }));
  const got = await ask('#time[0b:20b]', '#time[0b:3b]', '#time[4b:8b]'), [whole, head, middle] = got.within;
  near(whole.loud.mean, rms(9000));
  assert.deepEqual(whole.loud.quiet, [[0, 4], [12, 17]]);
  assert.deepEqual(got.mix.map(({ loud }) => loud.quiet), got.within.map(({ loud }) => loud.quiet), '只有一条轨，合起来的就是它');
  assert.deepEqual([head.loud.mean, head.loud.quiet], [null, [[0, 3]]]);
  assert.deepEqual(middle.loud.quiet, []);
  assert.deepEqual(got.mix.map(({ at }) => at), ['#time[0b:20b]', '#time[0b:3b]', '#time[4b:8b]'].map((one) => `${SONG}@1${one}`));
});

test('录音本身顶格的认得出，和音量无关；正好碰到一下的不算；两条轨叠起来超了的只记在 over', async (t) => {
  const once = (i) => (i === 24_000 ? 32_767 : 20_000 * Math.sin((2 * Math.PI * 400 * i) / RATE));
  const { ask } = await reading(t, song(track({ id: 'a', volume: 0.25 }) + track({ id: 'b' }) + track({ id: 'c' }), { a: [[0, 12, 'hot.wav']], b: [[0, 12, 'once.wav']], c: [[8, 2, 'x.wav']] }, {
    'hot.wav': [6, parts([1, sine(3000)], [1.5, square], [6, sine(3000)])], 'once.wav': [6, once], 'x.wav': [1, sine(20_000)],
  }));
  const got = await ask('#time[0b:12b]'), { a, b, c } = rowsOf(got), [{ loud: mix }] = got.mix;
  assert.deepEqual(a.loud.clipped, [[2, 3]]);
  assert.deepEqual([b.loud.clipped, b.loud.over, c.loud.clipped, c.loud.over, a.loud.over], [[], [], [], [], []]);
  assert.deepEqual(mix.clipped, [[2, 3]], '合起来那一行也说得出哪里录坏了');
  assert.ok(mix.over.some(([from, to]) => from >= 7.99 && from < 8.05 && to > 9.95 && to <= 10), JSON.stringify(mix.over));
  const [part] = (await ask('#tracks/a[2.5b:6b]')).within;
  assert.deepEqual(part.loud.clipped, [[2.5, 3]], '只要后半截，就只说后半截');
});

test('隔得远的几段不并成一段：先看的轨顶格在后、后看的在前也一样；同一条轨叠着的两行也是', async () => {
  const hotAt = (from, to) => [6, parts([from, sine(3000)], [to, square], [6, sine(3000)])];
  const files = { 'late.wav': hotAt(5, 6), 'early.wav': hotAt(1, 2), 'end.wav': hotAt(0.7, 0.8), 'start.wav': hotAt(0.2, 0.3), 'next.wav': hotAt(2, 3) };
  const clips = async (ids, lanes) => {
    const { hear } = await opened(song(ids.map((id) => track({ id })).join(''), Object.fromEntries(Object.entries(lanes).map(([id, names]) => [id, names.map((name) => [0, 12, name])])), files));
    const { sheet, tracks, mix } = await hear(), said = (one) => loudIn(one, sheet, [0, 12]).clipped;
    return { mix: said(mix), ...Object.fromEntries([...tracks].map(([id, one]) => [id, said(one)])) };
  };
  for (const ids of [['a', 'b'], ['b', 'a']]) {
    const got = await clips(ids, { a: ['late.wav'], b: ['early.wav'] });
    assert.deepEqual([got.a, got.b, got.mix], [[[10, 12]], [[2, 4]], [[2, 4], [10, 12]]], ids.join());
  }
  for (const names of [['end.wav', 'start.wav'], ['start.wav', 'end.wav']]) {
    const got = await clips(['a'], { a: names });
    assert.deepEqual([got.a, got.mix], [[[0.4, 0.6], [1.4, 1.6]], [[0.4, 0.6], [1.4, 1.6]]], names.join());
  }
  for (const names of [['early.wav', 'next.wav'], ['next.wav', 'early.wav']]) assert.deepEqual((await clips(['a', 'b'], { a: [names[0]], b: [names[1]] })).mix, [[2, 6]], `${names.join()}：挨着的还是一段`);
});

test('一条轨的音量推过头：记在它自己的 over', async (t) => {
  const { ask } = await reading(t, song(track({ id: 'a', volume: 2 }), { a: [[0, 8, 'x.wav']] }, { 'x.wav': [4, parts([2, sine(9000)], [3, sine(20_000)], [4, sine(9000)])] }));
  const { a } = rowsOf(await ask('#time[0b:8b]'));
  assert.deepEqual(a.loud.clipped, []);
  assert.equal(a.loud.over.length, 1);
  near(a.loud.over[0][0], 4, 0.02);
  near(a.loud.over[0][1], 6, 0.02);
});

test('静音着的、没有录音的轨没有数，是 null；它们放不出的那一截不当成空白', async (t) => {
  const notes = clip({ time: 0, duration: 8 }, '<Notes><Note time="0" duration="2" key="60" channel="0"/></Notes>');
  const { ask } = await reading(t, song(track({ id: 'a' }) + track({ id: 'm', mute: true }) + track({ id: 'n', type: 'notes' }) + track({ id: 'e' }), { a: [[0, 4, 'x.wav']], m: [[0, 16, 'x8.wav']], n: [notes], e: [] }, { 'x.wav': [2, sine(9000)], 'x8.wav': [8, sine(9000)] }));
  const got = await ask('#time[0b:16b]'), { a, m, n, e } = rowsOf(got);
  assert.deepEqual([m.loud, n.loud, e.loud], [null, null, null]);
  assert.equal(m.partial, undefined);
  assert.ok(n.partial.some((say) => say.includes('没有录音')), '音符轨说得出为什么没有');
  assert.deepEqual(a.loud.quiet, [[4, 16]]);
  assert.deepEqual(got.mix[0].loud.quiet, [[8, 16]], '音符那一截不敢说没声');
  assert.ok(got.mix[0].loud.partial.some((say) => say.includes('没有录音')));
});

test('没算进去的说得出：效果、解不开的录音；没有整份算不出的时候也照读', async (t) => {
  const bytes = daw(project({
    tracks: track({ id: 'a', channel: '<Devices><BuiltinDevice deviceName="混响" deviceRole="audioFX"/></Devices>' }) + track({ id: 'b' }),
    lanes: lane('a', clip({ time: 0, duration: 4 }, audio('x.wav', 2, { rate: RATE }))) + lane('b', clip({ time: 0, duration: 4 }, audio('没有.wav', 2, { rate: RATE }))),
  }), { 'x.wav': file(2, sine(9000)) });
  const { ask } = await reading(t, bytes), got = await ask('#time[0b:4b]'), { a, b } = rowsOf(got);
  assert.deepEqual(a.loud.partial, ['插件和效果不会执行']);
  assert.equal(b.loud, null);
  assert.ok(b.partial.length === 1 && b.partial[0].includes('录音'), JSON.stringify(b));
  assert.deepEqual(new Set(got.mix[0].loud.partial), new Set([...a.loud.partial, ...b.partial]), '合起来的是各轨的并集');
});

test('没算进去的几条轨都有，只在 sharedLacks 说一遍', async (t) => {
  const channel = '<Devices><BuiltinDevice deviceName="混响" deviceRole="audioFX"/></Devices>';
  const { ask } = await reading(t, song(track({ id: 'a', channel }) + track({ id: 'b', channel }), { a: [[0, 4, 'x.wav']], b: [[0, 4, 'x.wav']] }, { 'x.wav': [2, sine(9000)] }));
  const got = await ask('#time[0b:4b]');
  assert.deepEqual(got.sharedLacks, ['几条轨都有（a、b）：插件和效果不会执行']);
  assert.deepEqual([...got.within, ...got.mix].map(({ loud }) => loud.partial), [undefined, undefined, undefined]);
});

test('循环、剪掉、挪走以后，数跟着内容走', async (t) => {
  const { e, ask } = await reading(t, song(track({ id: 'a' }) + track({ id: 'b' }), { a: [[0, 24, 'x.wav', { playStart: 0, loopStart: 0, loopEnd: 4 }]], b: [[0, 24, 'y.wav']] }, {
    'x.wav': [4, parts([1, hush], [3.5, sine(9000)], [4, square])], 'y.wav': [12, parts([10, sine(300)], [12, square])],
  }));
  const before = rowsOf(await ask('#time[0b:24b]'));
  assert.deepEqual(before.a.loud.quiet, [[0, 2], [8, 10], [16, 18]]);
  assert.deepEqual(before.a.loud.clipped, [[7, 8], [15, 16], [23, 24]]);
  await e.agent([{ op: 'set', path: 'edits/c1', data: { cut: '#time[4b:12b]' } }]);
  const cut = rowsOf(await ask('#time[0b:16b]'));
  assert.deepEqual([cut.a.loud.quiet, cut.a.loud.clipped, cut.b.loud.clipped], [[[0, 2], [8, 10]], [[7, 8], [15, 16]], [[12, 16]]]);
  await e.agent([{ op: 'set', path: 'edits/m1', data: { move: '#tracks/b[12b:16b]', before: '#time[0b]' } }]);
  const moved = rowsOf(await ask('#time[0b:16b]'));
  assert.deepEqual([moved.b.loud.clipped, moved.b.loud.quiet, moved.a.loud.clipped], [[[0, 4]], [[12, 16]], cut.a.loud.clipped]);
});

test('单条录音：没有合起来的，也没有叠超了；按秒', async (t) => {
  const { ask } = await reading(t, file(8, parts([2, hush], [4, sine(9000)], [4.5, square], [8, sine(9000)])), '哼的.wav');
  const got = await ask('#time[0s:8s]');
  assert.equal(got.mix, undefined);
  const [{ loud }] = got.within;
  assert.deepEqual([loud.clipped, loud.quiet, 'over' in loud], [[[4, 4.5]], [[0, 2]], false]);
});

test('只点轨、片段、一刻的不量；不点的也不量', async (t) => {
  const { e, ask } = await reading(t, song(track({ id: 'a' }), { a: [[0, 8, 'x.wav']] }, { 'x.wav': [4, sine(9000)] }));
  const plain = [await e.call('read', { file: SONG }), await ask('#tracks/a'), await ask('#time[2b]')];
  for (const got of plain) assert.equal(JSON.stringify(got).includes('"loud"') || 'mix' in got, false);
});

test('一列最多二十段，别的说还有几段', async () => {
  const { hear } = await opened(song(track({ id: 'a' }), { a: [[0, 60, 'x.wav']] }, { 'x.wav': [30, (i) => (i % RATE < 80 ? square(i) : 2000)] }));
  const { sheet, tracks } = await hear(), got = loudIn(tracks.get('a'), sheet, [0, 60]);
  assert.deepEqual([got.clipped.length, got.more], [20, 10]);
  assert.equal(loudIn(tracks.get('a'), sheet, [0, 20]).more, undefined);
});

test('同样的工程第二次不重算；改了音量重算，改回去又用得上从前的；量着的时候说在忙', async () => {
  const one = await opened(song(track({ id: 'a' }), { a: [[0, 8, 'x.wav']] }, { 'x.wav': [4, sine(9000)] }));
  const first = one.hear();
  assert.equal(soundBusy(one.store), true);
  const { tracks } = await first;
  assert.deepEqual([one.store.taken, soundBusy(one.store)], [2, false], '转录音一次，数一次');
  assert.deepEqual((await one.hear()).tracks, tracks);
  assert.equal(one.store.taken, 2);
  const data = one.documents.get('tracks/a');
  one.documents.set('tracks/a', { ...data, gain: 0.5 });
  await one.hear();
  one.documents.set('tracks/a', data);
  await one.hear();
  assert.equal(one.store.taken, 3);
});

test('没声的几段：照波形认的，和照样本一格一格认的一样，差不到一格', async () => {
  const wave = (seed) => (i) => { const n = Math.floor(i / (RATE * 0.37)), x = Math.sin(seed * 91.7 + Math.floor(n / 4) * 12.9898) * 43_758.5453; return x - Math.floor(x) < 0.5 ? 40 * Math.sin(i) : 5000 * Math.sin(i / 3); };
  const { documents, hear } = await opened(song(track({ id: 'a', volume: 0.8 }) + track({ id: 'b', volume: 1.5 }), { a: [[0, 50, 'x.wav'], [20, 10, 'y.wav']], b: [[3, 30, 'y.wav'], [40, 8, 'x.wav']] }, { 'x.wav': [25, wave(1)], 'y.wav': [15, wave(2)] }));
  const t = index(documents), plan = replayed(t, []), sheet = sheetOf(t, plan, RATE), { tracks, mix } = await hear();
  // 另写一遍：整首摊开，一个样本一个样本地认。
  const values = [wave(1), wave(2)], named = Object.keys(documents.get('timeline').media), levels = levelsOf(documents);
  const which = new Map(named.map((key) => [key, values[documents.get('timeline').media[key].path.startsWith('x') ? 0 : 1]]));
  const rows = sheet.lanes.map(({ track: key, pieces }) => { const out = new Float64Array(sheet.length); for (const { start, end, media, from } of pieces) for (let i = start; i < end; i += 1) out[i] = Math.abs(Math.round(which.get(media)(from + i - start))) * levels.get(key); return { key, out }; });
  const quiet = (mine) => {
    const still = Array.from({ length: Math.ceil((sheet.length * CELLS) / RATE) }, (_, n) => mine.reduce((sum, { out }) => sum + out.subarray(n * 800, (n + 1) * 800).reduce((top, x) => Math.max(top, x), 0), 0) < 32_767 * 10 ** -2.5), out = [];
    for (let n = 0, from = 0; n <= still.length; n += 1) if (!still[n]) { if (n - from >= 10) out.push([from * 800, n * 800]); from = n + 1; }
    return out;
  };
  for (const key of ['a', 'b']) assert.deepEqual(tracks.get(key).quiet, quiet(rows.filter((row) => row.key === key)), key);
  assert.deepEqual(mix.quiet, quiet(rows));
  assert.ok(tracks.get('a').quiet.length > 1 && mix.quiet.length > 0, '样本里真有没声的');
});

test('波形还没到：不说有空白；到了再说', () => {
  const sheet = { rate: RATE, length: 4 * RATE, lacks: [], frameAt: (x) => x * RATE, lanes: [{ track: 'a', pieces: [{ start: 0, end: RATE, media: 'x', from: 0 }] }] }, levels = new Map([['a', 1]]);
  assert.equal(quietOf(sheet, levels, () => null), null);
  assert.deepEqual(quietOf(sheet, levels, () => topsOf(new Int16Array(2 * PEAKS).fill(900))).all, [[RATE, 4 * RATE]]);
  assert.deepEqual(quietOf(sheet, new Map([['a', 0.05]]), () => topsOf(new Int16Array(2 * PEAKS).fill(900))).all, [[0, 4 * RATE]], '音量调得很小的，照调过的算');
  assert.deepEqual(quietOf(sheet, new Map([['a', 0]]), () => null).all, [[0, 4 * RATE]], '静音着的用不着等');
});

test('波形里最低的那一头也算；负的满幅不溢出', () => assert.deepEqual([...topsOf(new Int16Array([-32_768, 0, -100, 200]))].map((x) => Math.round(x * 32_767)), [32_767, 200]));
