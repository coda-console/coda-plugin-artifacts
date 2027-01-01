// 认 .dawproject：轨、片段、拍和秒、套着的片段、循环、时间对照、速度、编组、音量静音、包里和外链的录音；认不了的说出来。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { open as take } from '../plugin/lib/music/media.mjs';
import { index, read } from '../plugin/lib/music/read.mjs';
import { besideIn } from './support/music-beside.mjs';
import { clockOf } from '../plugin/lib/timeline/q.mjs';
import { turns } from './fixtures/music/plays.mjs';
import { audio, clip, daw, lane, project, room, sha, track, transport, warps, wav, xml, zip } from './fixtures/music/make.mjs';

const here = room();
after(() => here.done());

const LOOP = wav({ frames: 44100 * 2, hz: 220 }); // 2 秒
const HASH = sha(LOOP);
const PACK = { 'audio/loop.wav': LOOP };
const loopAudio = audio('audio/loop.wav', 2);
/** 120 bpm：2 秒的录音正好 4 拍，不拉伸。 */
const straight = warps(loopAudio, [[0, 0], [4, 2]]);

const open = async (text, files = PACK, options) => {
  const out = await read(here.put(daw(text, files)), 'dawproject', options);
  assert.equal(out.problem, undefined);
  const timeline = out.documents.get('timeline');
  const tracks = Object.fromEntries(timeline.order.map((key) => [key, out.documents.get(`tracks/${key}`)]));
  return { ...out, timeline, tracks, t: index(out.documents) };
};
/** 一条轨 a 上放这些片段。 */
const one = async (clips, options = {}) => {
  const out = await open(project({ tracks: track({ id: 'a' }), lanes: lane('a', clips), ...options }));
  return { ...out, clips: out.tracks.a.clips, lacks: out.tracks.a.lacks ?? [] };
};
const bare = ({ key, lacks, name, ...rest }) => rest;

test('一条轨一个片段：三种文档，位置按拍，素材按秒', async () => {
  const { documents, timeline, tracks, t } = await one(clip({ time: 4, duration: 4, name: '鼓' }, straight));
  assert.deepEqual([...documents.keys()], ['timeline', 'tracks/a']);
  assert.deepEqual(timeline, {
    src: t.src, by: 1, unit: 'b', length: 8, tempo: [[0, 120, 'hold']], meter: [[0, 4, 4]], marks: [],
    media: { [HASH]: { in: 'pack', path: 'audio/loop.wav', size: LOOP.length, seconds: 2, rate: 44100, channels: 1, frames: 88200 } },
    order: ['a'],
  });
  assert.deepEqual(tracks.a, { name: 'a', kind: 'audio', up: null, level: 1, clips: [{ key: 'a-1', at: [4, 8], media: HASH, in: 0, out: 2, name: '鼓' }] });
  assert.deepEqual(t, { src: timeline.src, unit: 'b', length: 8, tempo: [[0, 120, 'hold']], tracks: [{ key: 'a', name: 'a' }], clips: [{ key: 'a-1', track: 'a', at: [4, 8], media: HASH, in: 0, out: 2 }] });
});

test('认两遍字节一样', async () => {
  const text = project({ tracks: track({ id: 'a' }) + track({ id: 'b' }), lanes: lane('b', clip({ time: 0, duration: 4 }, straight)) + lane('a', clip({ time: 2, duration: 4 }, straight)) });
  const source = here.put(daw(text, PACK));
  const twice = [await read(source, 'dawproject'), await read(source, '.DAWproject')].map((out) => JSON.stringify([...out.documents]));
  assert.equal(twice[0], twice[1]);
});

test('两条轨同一个 id 各有各的键，片段按先后认', async () => {
  const out = await open(project({
    tracks: track({ id: 'x', name: '甲' }) + track({ id: 'x', name: '乙' }) + track({ id: 't1', name: '丙' }),
    lanes: lane('x', clip({ time: 0, duration: 4 }, straight)) + lane('x', clip({ time: 4, duration: 4 }, straight)),
  }));
  const { order } = out.timeline;
  assert.equal(new Set(order).size, 3);
  assert.equal(order[2], 't1'); // 别人在用的编号不占
  assert.deepEqual(order.map((key) => out.tracks[key].name), ['甲', '乙', '丙']);
  assert.deepEqual(order.map((key) => out.tracks[key].clips.map((c) => c.at[0])), [[0], [4], []]);
  assert.match(out.tracks[order[0]].lacks.join(), /编号重了/);
  assert.match(out.tracks[order[1]].lacks.join(), /编号重了/);
});

test('没编号的、写不进地址的，按次序编', async () => {
  const out = await open(project({ tracks: track({ name: '甲' }) + track({ id: 'a+b/c', name: '乙' }) + track({ id: '__proto__', name: '丙' }) + track({ id: 'constructor', name: '丁' }) }));
  assert.deepEqual(out.timeline.order, ['t1', 't2', '__proto__', 'constructor']);
  assert.equal(out.t.tracks[2].name, '丙');
});

test('循环三遍认成一个片段三遍', async () => {
  const { clips, lacks } = await one(clip({ time: 0, duration: 12, playStart: 0, loopStart: 0, loopEnd: 4 }, straight));
  assert.deepEqual(clips.map(bare), [{ at: [0, 12], media: HASH, in: 0, out: 2, loop: [0, 2] }]);
  assert.deepEqual(lacks, []);
});

test('循环：从中间起、停在半截、用秒记的内容', async () => {
  const middle = await one(clip({ time: 0, duration: 9, playStart: 1, loopStart: 0, loopEnd: 4 }, straight));
  assert.deepEqual(middle.clips.map(bare), [{ at: [0, 9], media: HASH, in: 0.5, out: 1, loop: [0, 2] }]);
  const seconds = await one(clip({ time: 0, duration: 12, contentTimeUnit: 'seconds', playStart: 0, loopStart: 0.5, loopEnd: 1.5 }, loopAudio));
  // 12 拍是 6 秒：先放 0–1.5，再从 0.5 起绕四遍半。
  assert.deepEqual(seconds.clips.map(bare), [{ at: [0, 12], media: HASH, in: 0, out: 1, loop: [0.5, 1.5] }]);
  // 没绕回去就不算循环。
  const none = await one(clip({ time: 0, duration: 4, loopStart: 0, loopEnd: 4 }, straight));
  assert.deepEqual(none.clips.map(bare), [{ at: [0, 4], media: HASH, in: 0, out: 2 }]);
});

test('同一录音放两次是两个片段', async () => {
  const { clips, timeline } = await one(clip({ time: 0, duration: 4 }, straight) + clip({ time: 4, duration: 4 }, straight));
  assert.deepEqual(clips.map((c) => [c.key, c.at, c.in, c.out]), [['a-1', [0, 4], 0, 2], ['a-2', [4, 8], 0, 2]]);
  assert.equal(Object.keys(timeline.media).length, 1);
});

test('片段按开始的时刻编号，不按原文先后', async () => {
  const { clips } = await one(clip({ time: 8, duration: 4, name: '后' }, straight) + clip({ time: 0, duration: 4, name: '先' }, straight));
  assert.deepEqual(clips.map((c) => [c.key, c.name]), [['a-1', '先'], ['a-2', '后']]);
});

test('片段套片段：外层裁内层，空处不算；一个里套两段分开认', async () => {
  const inner = (time, attrs = {}) => clip({ time, duration: 4, contentTimeUnit: 'beats', ...attrs }, straight);
  const cropped = await one(clip({ time: 10, duration: 3, playStart: 1 }, `<Clips>${inner(0)}</Clips>`));
  assert.deepEqual(cropped.clips.map(bare), [{ at: [10, 13], media: HASH, in: 0.5, out: 2 }]);
  const two = await one(clip({ time: 0, duration: 16, name: '组' }, `<Clips>${inner(0)}${inner(8, { playStart: 2, duration: 2 })}</Clips>`));
  assert.deepEqual(two.clips.map((c) => [c.at, c.in, c.out, c.name]), [[[0, 4], 0, 2, '组'], [[8, 10], 1, 2, '组']]);
  assert.match(two.clips[0].lacks.join(), /套着好几段/);
  // 外层绕着两段转：摊开。
  const looped = await one(clip({ time: 0, duration: 16, loopStart: 0, loopEnd: 8 }, `<Clips>${inner(0, { duration: 2 })}${inner(4, { duration: 2 })}</Clips>`));
  assert.deepEqual(looped.clips.map((c) => c.at), [[0, 2], [4, 6], [8, 10], [12, 14]]);
  assert.match(looped.clips[0].lacks.join(), /摊开/);
});

test('里层在循环、外层只裁：还是一个带循环的片段', async () => {
  const looping = clip({ time: 0, duration: 16, contentTimeUnit: 'beats', loopStart: 0, loopEnd: 4 }, straight);
  const { clips } = await one(clip({ time: 2, duration: 8, playStart: 2 }, `<Clips>${looping}</Clips>`));
  assert.deepEqual(clips.map(bare), [{ at: [2, 10], media: HASH, in: 1, out: 1, loop: [0, 2] }]);
});

test('时间对照：拉伸过的记下每拍走几秒素材，拉得不匀的另说', async () => {
  const slow = await one(clip({ time: 0, duration: 8 }, warps(loopAudio, [[0, 0], [8, 2]])));
  assert.deepEqual(slow.clips.map(bare), [{ at: [0, 8], media: HASH, in: 0, out: 2, stretch: 0.25 }]); // 原速是每拍 0.5 秒
  assert.match(slow.clips[0].lacks.join(), /拉伸过/);
  assert.doesNotMatch(slow.clips[0].lacks.join(), /不均匀/);
  const uneven = await one(clip({ time: 0, duration: 4 }, warps(loopAudio, [[0, 0], [1, 0.3], [4, 2]])));
  assert.match(uneven.clips[0].lacks.join(), /不均匀/);
  const bad = await one(clip({ time: 0, duration: 4 }, warps(loopAudio, [[4, 2], [0, 0]])));
  assert.match(bad.clips[0].lacks.join(), /时间对照写得不对/);
  assert.deepEqual(bad.clips.map((c) => [c.at, c.in, c.out]), [[[0, 4], 0, 2]]);
});

test('录音直接放着（按秒）：拍上的长度照速度换', async () => {
  const { clips } = await one(clip({ time: 4, duration: 2, contentTimeUnit: 'seconds', playStart: 0.5 }, loopAudio));
  assert.deepEqual(clips.map(bare), [{ at: [4, 6], media: HASH, in: 0.5, out: 1.5 }]);
  // 没写 duration：照 playStop，或录音多长。
  const stop = await one(clip({ time: 0, playStart: 0.5, playStop: 1.5 }, loopAudio));
  assert.deepEqual(stop.clips.map((c) => [c.at, c.in, c.out]), [[[0, 2], 0.5, 1.5]]);
  const whole = await one(clip({ time: 0 }, loopAudio));
  assert.deepEqual(whole.clips.map((c) => [c.at, c.in, c.out]), [[[0, 4], 0, 2]]);
});

test('编排按秒记', async () => {
  const out = await one(clip({ time: 1.5, duration: 2 }, loopAudio), { unit: 'seconds' });
  assert.equal(out.timeline.unit, 's');
  assert.deepEqual(out.clips.map(bare), [{ at: [1.5, 3.5], media: HASH, in: 0, out: 2 }]);
  // 秒的编排里放按拍记的内容。
  const beats = await one(clip({ time: 1, duration: 2, contentTimeUnit: 'beats' }, straight), { unit: 'seconds' });
  assert.deepEqual(beats.clips.map(bare), [{ at: [1, 3], media: HASH, in: 0, out: 2 }]);
});

test('变速、拍号、标记；变速处同一段秒数占的拍不一样', async () => {
  const after = '<Markers><Marker time="8" name="副歌"/></Markers>'
    + '<TempoAutomation unit="bpm"><Target parameter="tempo"/><RealPoint time="0" value="120"/><RealPoint time="4" value="60" interpolation="hold"/></TempoAutomation>'
    + '<TimeSignatureAutomation><Target parameter="meter"/><TimeSignaturePoint time="0" numerator="3" denominator="4"/><TimeSignaturePoint time="6" numerator="4" denominator="4"/></TimeSignatureAutomation>';
  const out = await one(clip({ time: 2, duration: 3, contentTimeUnit: 'seconds' }, loopAudio) + clip({ time: 8, duration: 2, contentTimeUnit: 'seconds' }, loopAudio), { after });
  assert.deepEqual(out.timeline.tempo, [[0, 120, 'hold'], [4, 60, 'hold']]);
  assert.deepEqual(out.timeline.meter, [[0, 3, 4], [6, 4, 4]]);
  assert.deepEqual(out.timeline.marks, [[8, '副歌']]);
  // 2–4 拍是 1 秒，4–5 拍又是 1 秒。
  assert.deepEqual(out.clips.map((c) => [c.at, c.in, c.out, c.stretch]), [[[2, 5], 0, 2, undefined], [[8, 10], 0, 2, undefined]]);
  // 按拍对着录音的片段跨过变速：一直是每拍半秒，后两拍对 60 来说是快放。
  const across = await one(clip({ time: 2, duration: 4 }, straight), { after });
  assert.equal(across.clips[0].stretch, 0.5);
  assert.match(across.clips[0].lacks.join(), /拉伸过/);
  assert.doesNotMatch(across.clips[0].lacks.join(), /不均匀/);
});

test('速度直着变：拍换秒按对数算', async () => {
  const after = '<TempoAutomation unit="bpm"><Target parameter="tempo"/><RealPoint time="0" value="60" interpolation="linear"/><RealPoint time="4" value="120"/></TempoAutomation>';
  const out = await one(clip({ time: 0, duration: 4, contentTimeUnit: 'seconds' }, audio('audio/loop.wav', 9)), { after });
  assert.deepEqual(out.timeline.tempo, [[0, 60, 'line'], [4, 120, 'hold']]);
  assert.ok(Math.abs(out.clips[0].out - (60 / 15) * Math.log(2)) < 1e-12);
});

test('编组轨、音量、静音、母线；原来的独听不读成我们的', async () => {
  const child = track({ id: 'b', volume: -6.0206, unit: 'decibel', channelAttrs: 'destination="g-ch" solo="true"' });
  const out = await open(project({ tracks: track({ id: 'g', type: 'tracks', volume: 0.5, mute: true, channelAttrs: 'destination="m-ch"', inside: child }) + track({ id: 'm', type: 'audio notes', role: 'master' }) + track({ id: 'f', role: 'effect' }) }));
  assert.deepEqual(out.timeline.order, ['g', 'b', 'm', 'f']);
  assert.deepEqual(out.tracks.g, { name: 'g', kind: 'group', up: null, level: 0.5, muted: true, clips: [] });
  assert.deepEqual(out.tracks.b, { name: 'b', kind: 'audio', up: 'g', level: 0.5, lacks: ['工程里标着独听，没有照着放'], clips: [] });
  assert.equal(out.tracks.m.kind, 'master');
  assert.equal(out.tracks.f.kind, 'effect');
  assert.deepEqual(out.t.tracks[1], { key: 'b', name: 'b', up: 'g' });
});

test('放不出、放不准的写进 lacks', async () => {
  const devices = '<Devices><Vst3Plugin deviceName="x" deviceRole="audioFX" id="d"/></Devices><Pan unit="normalized" value="0.2" id="a-pan"/><Sends><Send destination="z" id="s"><Volume unit="linear" value="0.5"/></Send></Sends>';
  const moves = '<Points><Target parameter="a-vol"/><RealPoint time="0" value="0.1"/></Points><Points><Target parameter="a-mute"/><BoolPoint time="0" value="true"/></Points><Points><Target parameter="elsewhere"/><RealPoint time="0" value="1"/></Points>';
  const out = await open(project({
    tracks: track({ id: 'a', channel: devices, channelAttrs: 'destination="nowhere"' }) + track({ id: 'n', type: 'notes' }),
    lanes: lane('a', '', moves) + lane('n', clip({ time: 0, duration: 4 }, '<Notes><Note time="0" duration="1" key="60" channel="0"/></Notes>')),
  }));
  const a = out.tracks.a.lacks.join('｜');
  for (const what of [/插件和效果/, /声像/, /效果轨/, /输出接到了别处/, /音量自动化/, /静音自动化/, /有一项自动化/]) assert.match(a, what);
  assert.match(out.tracks.n.lacks.join(), /音符轨/);
  assert.deepEqual(out.tracks.n.clips.map(bare), [{ at: [0, 4], in: 0, out: 4 }]);
  // 关着的插件不算。
  const disabled = await open(project({ tracks: track({ id: 'a', channel: '<Devices><Vst3Plugin deviceName="x" deviceRole="audioFX"><Enabled value="false"/></Vst3Plugin></Devices>' }) }));
  assert.equal(disabled.tracks.a.lacks, undefined);
});

test('片段级：停用、淡入淡出、视频、里面是空的、引用', async () => {
  const { clips } = await one(
    clip({ time: 0, duration: 4, enable: 'false' }, straight)
    + clip({ time: 4, duration: 4, fadeInTime: 0.5 }, straight)
    + clip({ time: 8, duration: 4 }, '<Video channels="1" sampleRate="1" duration="1"><File path="v.mp4"/></Video>')
    + clip({ time: 12, duration: 4 })
    + clip({ time: 16, duration: 4 }, '<Clips id="shared">' + clip({ time: 0, duration: 4, contentTimeUnit: 'beats' }, straight) + '</Clips>')
    + clip({ time: 20, duration: 4, reference: 'shared' })
    + clip({ time: 24, duration: 4, reference: 'nope' }),
  );
  assert.equal(clips[0].level, 0);
  assert.match(clips[1].lacks.join(), /淡入淡出/);
  assert.match(clips[2].lacks.join(), /视频/);
  assert.match(clips[3].lacks.join(), /没有认得出的内容/);
  assert.deepEqual(bare(clips[5]), { at: [20, 24], media: HASH, in: 0, out: 2 });
  assert.match(clips[6].lacks.join(), /找不到/);
});

test('放出来的短得不到一格：片段还在，和里面是空的一样认；自己就不到一格的，说出来', async () => {
  const inner = (time) => `<Clips>${clip({ time: 0, duration: 2, contentTimeUnit: 'beats' }, straight)}${clip({ time, duration: 2, contentTimeUnit: 'beats' }, straight)}</Clips>`;
  const at = (time, more) => ({ time, duration: 2, contentTimeUnit: 'beats', ...more });
  // 放里面的 [2, 4)：里层后一个正好从 4 起；早千万分之三；前一个多出千万分之三；后一个早得够一格了。
  const { clips, lacks } = await one(clip(at(0, { playStart: 2 }), inner(4)) + clip(at(4, { playStart: 2 }), inner(3.9999997)) + clip(at(8, { playStart: 1.9999997 }), inner(4)) + clip(at(12, { playStart: 2 }), inner(3.5)));
  assert.deepEqual(clips.map((c) => c.at), [[0, 2], [4, 6], [8, 10], [13.5, 14]]);
  const [empty, late, early] = clips.map(({ at: _, key, ...rest }) => rest);
  assert.deepEqual(late, empty);
  assert.deepEqual(early, empty);
  assert.match(empty.lacks.join(), /没有认得出的内容/);
  assert.equal(lacks.some((what) => /片段/.test(what)), false);
  const tiny = await one(clip(at(0), straight) + clip({ time: 4, duration: 3e-7, contentTimeUnit: 'beats' }, straight));
  assert.deepEqual(tiny.clips.map((c) => c.at), [[0, 2]]);
  assert.match(tiny.lacks.join(), /短得几乎没有长度/);
});

/** 一条轨 'a'，里面这几个片段；整整两拍的一个好片段，从第 t 拍起。 */
const alone = (clips, { extra = '', track: more = {}, ...rest } = {}) => project({ tracks: track({ id: 'a', ...more }), lanes: lane('a', clips, extra), ...rest });
const good = (t = 0) => clip({ time: t, duration: 2, contentTimeUnit: 'beats' }, straight);
const around = (inside, attrs) => clip({ time: 0, duration: 8, contentTimeUnit: 'beats', ...attrs }, inside);
/** 没认的一样 → [工程, 认出来的片段各在哪, 在哪儿说（整份 | 轨 | 片段）, 说的话]。 */
const SAID = {
  '片段整个在开头以前': [alone(clip({ time: -4, duration: 2 }, straight) + clip({ time: -2, duration: 2.0000003 }, straight) + good()), [[0, 2]], '轨', /整个在开头以前/],
  '片段一半在开头以前：从开头起认，素材跟着往里走': [alone(good(-1)), [[0, 1]], '片段', /开头以前的那一截没有认/],
  '里层的时间写错': [alone(around(`<Clips>${good()}${clip({ time: 'x', duration: 2 }, straight)}</Clips>`)), [[0, 2]], '片段', /时间写得不对/],
  '里层没写多长': [alone(around(`<Clips>${good()}${clip({ time: 4 }, straight)}</Clips>`)), [[0, 2]], '片段', /没写多长/],
  '里层引用找不到': [alone(around(`<Clips>${good()}${clip({ time: 4, duration: 2, reference: 'no' })}</Clips>`)), [[0, 2]], '片段', /引用的内容找不到/],
  '里层是空的': [alone(around(`<Clips>${good()}${clip({ time: 4, duration: 2 })}</Clips>`)), [[0, 2]], '片段', /里面有一段是空的/],
  '里层的时间对照没有内容': [alone(around(`<Clips>${good()}${clip({ time: 4, duration: 2 }, warps('', [[0, 0], [1, 1]]))}</Clips>`)), [[0, 2]], '片段', /里面有一段是空的/],
  '片段里的标记': [alone(around(`<Lanes>${straight}<Markers><Marker time="1" name="m"/></Markers></Lanes>`)), [[0, 8]], '片段', /片段里的标记没有认/],
  '片段里的场景格子': [alone(around(`<Lanes>${straight}<ClipSlot>${good()}</ClipSlot></Lanes>`)), [[0, 8]], '片段', /场景.*没有认/],
  '一个片段两份内容': [alone(around(straight + '<Notes/>')), [[0, 8]], '片段', /不止一份内容，只认了头一份/],
  '又有内容又有引用': [alone(around(straight, { reference: 'x' })), [[0, 8]], '片段', /不止一份内容/],
  '一张时间对照两份内容': [alone(around(warps(loopAudio + loopAudio, [[0, 0], [4, 2]]))), [[0, 8]], '片段', /不止一份内容/],
  '循环只写了一头': [alone(around(straight, { loopEnd: 2 })), [[0, 8]], '片段', /循环认不了/],
  '循环两头写反了': [alone(around(straight, { loopStart: 4, loopEnd: 2 })), [[0, 8]], '片段', /循环认不了/],
  '淡入写错': [alone(around(straight, { fadeInTime: 'x' })), [[0, 8]], '片段', /淡入淡出/],
  '一组片段里放着别的': [alone(good() + straight), [[0, 2]], '整份', /Clips 里的 Warps/],
  '第二组轨道': [alone(good()).replace('</Arrangement>', `<Lanes>${lane('a', good(8))}</Lanes></Arrangement>`), [[0, 2]], '整份', /Arrangement 里不止一个 Lanes/],
  '第二份编排': [alone(good()).replace('</Arrangement>', `</Arrangement><Arrangement><Lanes>${lane('a', good(8))}</Lanes></Arrangement>`), [[0, 2]], '整份', /Project 里不止一个 Arrangement/],
  '片段直接放在编排下': [alone(good()).replace('</Arrangement>', `<Clips track="a">${good(8)}</Clips></Arrangement>`), [[0, 2]], '整份', /Arrangement 里的 Clips/],
  '标记的时间写错': [alone(good(), { after: '<Markers><Marker time="x" name="m"/></Markers>' }), [[0, 2]], '整份', /有的标记时间写得不对，跳过了/],
  '时间单位写错': [alone(good()).replace('timeUnit="beats"', 'timeUnit="bars"'), [[0, 2]], '整份', /Lanes 的 timeUnit/],
  '拍号在开头以前': [alone(good(), { after: '<TimeSignatureAutomation><TimeSignaturePoint time="-4" numerator="3" denominator="4"/></TimeSignatureAutomation>' }), [[0, 2]], '整份', /有的拍号写得不对，跳过了/],
  '标记在开头以前': [alone(good(), { after: '<Markers><Marker time="-4" name="m"/></Markers>' }), [[0, 2]], '整份', /有的标记时间写得不对，跳过了/],
  '指着不存在的轨的音符': [alone(good()).replace('</Clips></Lanes></Lanes>', '</Clips></Lanes><Notes track="没有"><Note time="0" duration="1" key="60"/></Notes></Lanes>'), [[0, 2]], '整份', /指着不存在的轨/],
  '静音写错': [alone(good()).replace('<Mute value="false"', '<Mute value="否"'), [[0, 2]], '整份', /Mute 的 value/],
  '发送的音量写错': [alone(good(), { track: { channel: '<Sends><Send destination="b"><Volume unit="linear" value="x"/></Send></Sends>' } }), [[0, 2]], '轨', /发到效果轨/],
  '轨停用着': [alone(good(), { track: { attrs: 'loaded="false"' } }), [[0, 2]], '轨', /停用着/],
  '工程里标着独听': [alone(good(), { track: { channelAttrs: 'solo="true"' } }), [[0, 2]], '轨', /独听/],
};
for (const [name, [text, at, where, what]] of Object.entries(SAID)) {
  test(`没认的说一声，不悄悄少一样：${name}`, async () => {
    const { timeline, tracks } = await open(text), said = { 整份: timeline.lacks, 轨: tracks.a.lacks, 片段: tracks.a.clips[0].lacks };
    assert.deepEqual(tracks.a.clips.map((c) => c.at), at);
    assert.match((said[where] ?? []).join('｜'), what);
    assert.ok([...timeline.meter, ...timeline.marks].every(([p]) => p >= 0));
  });
}

test('音符多到几十万、插件的参数再多，也照开：里头不留，不数进元素个数', async () => {
  const notes = '<Note time="1" duration="0.5" key="60"/>'.repeat(300_000), knobs = '<RealParameter id="p" value="1"/>'.repeat(300_000);
  const { timeline, tracks } = await open(project({
    tracks: track({ id: 'a', type: 'notes', channel: `<Devices><Vst3Plugin deviceName="x" deviceRole="instrument"><Parameters>${knobs}</Parameters></Vst3Plugin></Devices>` }) + track({ id: 'b' }),
    lanes: lane('a', clip({ time: 0, duration: 8 }, `<Notes>${notes}</Notes>`)) + lane('b', good()),
  }));
  assert.deepEqual([timeline.lacks, tracks.a.clips.map((c) => c.at), tracks.b.clips.map((c) => c.at)], [undefined, [[0, 8]], [[0, 2]]]);
  assert.deepEqual(tracks.a.lacks, ['插件和效果不会执行', '音符轨：软件里的乐器我们放不出声']);
});

test('一半在开头以前的：留下的那一半放的是它自己的后一半', async () => {
  const { clips } = await one(good(-1));
  assert.deepEqual(clips.map(bare), [{ at: [0, 1], media: HASH, in: 0.5, out: 1 }]);
  const looped = await one(clip({ time: -2, duration: 8, contentTimeUnit: 'beats', loopStart: 0, loopEnd: 4 }, straight));
  assert.deepEqual(looped.clips.map(bare), [{ at: [0, 6], media: HASH, in: 1, out: 2, loop: [0, 2] }]);
});

test('里层的一组轨道直接放着片段：认，和最外层一样', async () => {
  const { clips } = await one(around(`<Lanes>${good()}${good(4)}</Lanes>`));
  assert.deepEqual(clips.map((c) => c.at), [[0, 2], [4, 6]]);
});

test('认不了的逐样说出来，不丢', async () => {
  const out = await open(xml(`${transport()}<Structure>${track({ id: 'a', attrs: 'frozen="1"' })}<Channel role="regular"/><Folder/></Structure>`
    + `<Arrangement><Lanes timeUnit="beats">${lane('a', clip({ time: 'x', duration: 4 }, straight) + clip({ time: 0, duration: -1 }, straight) + clip({ time: 0, reverse: 'true' }) + clip({ time: 4, duration: 4, reverse: 'true' }, straight), audio('audio/loop.wav', 2))}`
    + `${lane('ghost', clip({ time: 0, duration: 4 }, straight))}<Clips>${clip({ time: 0, duration: 4 }, straight)}</Clips></Lanes></Arrangement>`
    + `<Scenes><Scene><Lanes><ClipSlot track="a">${clip({ time: 0, duration: 4 }, straight)}</ClipSlot></Lanes></Scene></Scenes>`));
  const whole = out.timeline.lacks.join('｜');
  for (const what of [/认不得的东西：Folder/, /认不得的写法：Track 的 frozen/, /认不得的写法：Clip 的 reverse/, /不属于任何轨的混音通道/, /指着不存在的轨/, /不属于任何轨，没有认/, /场景/]) assert.match(whole, what);
  const a = out.tracks.a.lacks.join('｜');
  for (const what of [/时间写得不对/, /没写多长/, /直接放在轨上/]) assert.match(a, what);
  assert.deepEqual(out.tracks.a.clips.map((c) => c.at), [[4, 8]]);
});

test('录音：丢了的、比片段短的、没写完的，片段还在', async () => {
  const cut = LOOP.subarray(0, LOOP.length - 1000);
  const out = await open(project({
    tracks: track({ id: 'a' }),
    lanes: lane('a', clip({ time: 0, duration: 4 }, warps(audio('audio/gone.wav', 2), [[0, 0], [4, 2]]))
      + clip({ time: 4, duration: 8 }, warps(loopAudio, [[0, 0], [8, 4]]))
      + clip({ time: 12, duration: 4 }, warps(audio('audio/cut.wav', 2), [[0, 0], [4, 2]]))
      + clip({ time: 16, duration: 4 }, warps(audio('audio/lies.wav', 60), [[0, 0], [4, 2]]) )
      + clip({ time: 20, duration: 10, contentTimeUnit: 'seconds' }, audio('audio/lies.wav', 60))),
  }), { 'audio/loop.wav': LOOP, 'audio/cut.wav': cut, 'audio/lies.wav': wav({ frames: 44100 }) });
  const [gone, short, truncated, fine, lies] = out.tracks.a.clips;
  assert.equal(gone.media, 'unread:p:audio/gone.wav');
  assert.equal(gone.file, 'audio/gone.wav');
  assert.match(gone.lacks.join(), /录音不见了/);
  assert.match(short.lacks.join(), /比这一段短/);
  assert.match(truncated.lacks.join(), /没写完/);
  // 工程里写着 60 秒，录音自己只有 1 秒：认录音的。
  assert.match(fine.lacks.join(), /比这一段短/);
  assert.match(lies.lacks.join(), /比这一段短/);
  assert.equal(Object.values(out.timeline.media).some((m) => m.seconds === 1), true);
  // 工程里写着 1 秒，录音自己有 2 秒：够长，不说短。
  const longer = await one(clip({ time: 0, duration: 4 }, warps(audio('audio/loop.wav', 1), [[0, 0], [4, 2]])));
  assert.equal(longer.clips[0].lacks, undefined);
});

test('外链：照工程目录找，解开链接以后还在工作区里才读', async () => {
  const root = join(here.dir, 'work');
  const dir = join(root, 'song');
  mkdirSync(join(dir, 'takes'), { recursive: true });
  writeFileSync(join(dir, 'takes/in.wav'), LOOP);
  writeFileSync(join(here.dir, 'secret.wav'), LOOP);
  symlinkSync(join(here.dir, 'secret.wav'), join(dir, 'takes/link.wav'));
  const paths = ['takes/in.wav', '../../secret.wav', 'takes/link.wav', join(here.dir, 'secret.wav'), 'takes/none.wav', 'takes'];
  const text = project({ tracks: track({ id: 'a' }), lanes: lane('a', paths.map((path, i) => clip({ time: i * 4, duration: 4 }, warps(audio(path, 2, { external: true }), [[0, 0], [4, 2]]))).join('')) });
  const out = await open(text, {}, { beside: besideIn(dir, root) });
  const clips = out.tracks.a.clips;
  assert.equal(clips[0].media, HASH);
  assert.deepEqual(out.timeline.media[HASH], { in: 'outside', path: 'takes/in.wav', size: LOOP.length, seconds: 2, rate: 44100, channels: 1, frames: 88200 });
  for (const i of [1, 2, 3]) {
    assert.deepEqual(out.timeline.media[clips[i].media], { in: 'unread', path: paths[i] }, paths[i]);
    assert.match(clips[i].lacks.join(), /工作目录外面/, paths[i]);
  }
  for (const i of [4, 5]) assert.match(clips[i].lacks.join(), /录音不见了/, paths[i]);
  // 缓冲层没给 beside 的，一个都不读。
  const closed = await open(text, {});
  assert.match(closed.tracks.a.clips[0].media, /^unread:/);
  for (const one of Object.values(closed.timeline.media)) assert.equal(one.in, 'unread');
  // 包里的路径往外指，包里没有这一条。
  const inside = await open(project({ tracks: track({ id: 'a' }), lanes: lane('a', clip({ time: 0, duration: 4 }, warps(audio('../secret.wav', 2), [[0, 0], [4, 2]]))) }), {}, { beside: besideIn(dir, root) });
  assert.equal(inside.tracks.a.clips[0].media, 'unread:p:../secret.wav');
});

test('读不了的整份说出来，不抛', async () => {
  const problem = async (bytes, what, ext = 'dawproject') => {
    const out = await read(here.put(bytes), ext);
    assert.match(out.problem ?? '（没说）', what);
    assert.equal(out.documents.size, 0);
  };
  await problem(Buffer.from('<Project/>'), /不是 \.dawproject/);
  await problem(zip([{ name: 'a.txt', data: 'x' }]), /没有 project\.xml/);
  await problem(zip([{ name: '../project.xml', data: '<Project/>' }]), /往外跑/);
  await problem(daw('<Other/>'), /不是 DAWproject/);
  await problem(daw('<!DOCTYPE Project [<!ENTITY x SYSTEM "file:///etc/passwd">]><Project>&x;</Project>'), /DOCTYPE/);
  await problem(daw(`<Project>${'<Track>'.repeat(1000)}${'</Track>'.repeat(1000)}</Project>`), /太深/);
  await problem(daw(project({ tracks: track({ id: 'a' }) })), /认不得/, 'zip');
  // 一万遍以内、每遍三段，摊开超过两万个片段的。
  const three = [0, 1, 2].map((time) => clip({ time, duration: 1, contentTimeUnit: 'beats' }, straight)).join('');
  await problem(daw(project({ tracks: track({ id: 'a' }), lanes: lane('a', clip({ time: 0, duration: 30_000, loopStart: 0, loopEnd: 3 }, `<Clips>${three}</Clips>`)) })), /片段超过/);
  // 套娃炸开的。
  let fan = clip({ time: 0, duration: 1 }, '<Clips id="c0"/>');
  for (let i = 1; i < 12; i += 1) fan += clip({ time: 0, duration: 1 }, `<Clips id="c${i}">${clip({ time: 0, duration: 1, reference: `c${i - 1}` }).repeat(10)}</Clips>`);
  await problem(daw(project({ tracks: track({ id: 'a' }), lanes: lane('a', fan) })), /离谱/);
});

test('引用绕成圈的不转圈', async () => {
  const { clips } = await one(clip({ time: 0, duration: 4 }, `<Clips id="me">${clip({ time: 0, duration: 4, reference: 'me' })}</Clips>`));
  assert.equal(clips.length, 1);
  assert.match(clips[0].lacks.join(), /绕成了圈|没有认得出的内容/);
});

test('坏的文档认 T 时报 bad_file', () => {
  assert.throws(() => index(new Map()), { code: 'bad_file' });
  assert.throws(() => index(new Map([['timeline', { order: ['a'] }]])), { code: 'bad_file' });
});

test('包里的录音：data 前面垫着很大一块的不崩；内容认不出的说出来；同一条换着写法只解一遍', async () => {
  const far = wav({ frames: 44100, junk: 100_000 });
  const path = (i) => `${'./'.repeat(i)}audio/far.wav`;
  const out = await open(project({
    tracks: track({ id: 'a' }),
    lanes: lane('a', [0, 1, 2].map((i) => clip({ time: i * 2, duration: 2 }, warps(audio(path(i), 1), [[0, 0], [2, 1]]))).join('')
      + clip({ time: 8, duration: 2 }, warps(audio('audio/not.wav', 1), [[0, 0], [2, 1]]))),
  }), { 'audio/far.wav': far, 'audio/not.wav': Buffer.from('这不是录音'.repeat(20)) });
  const clips = out.tracks.a.clips;
  assert.deepEqual(clips.slice(0, 3).map((c) => c.media), [sha(far), sha(far), sha(far)]);
  assert.equal(clips[0].lacks, undefined);
  assert.match(clips[3].lacks.join(), /认不出是什么录音/);
  // 五十种写法指着同一条大录音。
  const big = Buffer.concat([wav({ frames: 10 }), Buffer.alloc(8 << 20)]);
  const many = Array.from({ length: 50 }, (_, i) => clip({ time: i, duration: 1 }, audio(`${'./'.repeat(i)}audio/big.wav`, 1))).join('');
  // 解一条包里的录音，要打开一次原件的路径：数它。
  const source = here.put(daw(project({ tracks: track({ id: 'a' }), lanes: lane('a', many) }), { 'audio/big.wav': big }));
  let opened = 0;
  const counted = { ...source, read: source.read, get path() { opened += 1; return source.path; } };
  const again = await read(counted, 'dawproject');
  assert.equal(new Set(again.documents.get('tracks/a').clips.map((c) => c.media)).size, 1);
  assert.equal(opened, 1, '同一条录音被解了不止一遍');
});

test('外链的录音没写完的说出来', async () => {
  const dir = join(here.dir, 'short');
  mkdirSync(dir);
  const cut = (name) => readFileSync(fileURLToPath(new URL(`./fixtures/music/${name}`, import.meta.url))).subarray(0, 3000);
  writeFileSync(join(dir, 'a.mp3'), cut('tone.mp3'));
  writeFileSync(join(dir, 'a.m4a'), cut('tone.m4a'));
  const text = project({ tracks: track({ id: 'a' }), lanes: lane('a', ['a.mp3', 'a.m4a'].map((name, i) => clip({ time: i * 2, duration: 1 }, audio(name, 1, { external: true }))).join('')) });
  const out = await open(text, {}, { beside: besideIn(dir) });
  for (const one of out.tracks.a.clips) assert.match(one.lacks.join(), /没写完/);
});

test('速度点很密时，每一小段差得少、合起来差得多，也认得出拉伸过', async () => {
  const points = Array.from({ length: 81 }, (_, i) => `<RealPoint time="${i / 10}" value="120"/>`).join('');
  const { clips } = await one(clip({ time: 0, duration: 8 }, warps(audio('audio/loop.wav', 4), [[0, 0], [8, 3.96]])), { after: `<TempoAutomation unit="bpm"><Target parameter="tempo"/>${points}</TempoAutomation>` });
  assert.match(clips[0].lacks.join(), /拉伸过/);
  assert.equal(clips[0].stretch, 0.495);
});

test('playStop 之后是空的；绕循环的不受它管', async () => {
  const stopped = await one(clip({ time: 0, duration: 4, playStart: 1, playStop: 3 }, straight));
  assert.deepEqual(stopped.clips.map(bare), [{ at: [0, 2], media: HASH, in: 0.5, out: 1.5 }]);
  const looped = await one(clip({ time: 0, duration: 12, playStart: 0, playStop: 4, loopStart: 0, loopEnd: 4 }, straight));
  assert.deepEqual(looped.clips.map(bare), [{ at: [0, 12], media: HASH, in: 0, out: 2, loop: [0, 2] }]);
});

/** 速度：`[[从第几拍起, bpm], …]`，到下一点都这么快。 */
const speeds = (...list) => ({ after: `<TempoAutomation unit="bpm"><Target parameter="tempo"/>${list.map(([at, bpm]) => `<RealPoint time="${at}" value="${bpm}" interpolation="hold"/>`).join('')}</TempoAutomation>` });

/** 一遍 `each` 拍、放 `n` 遍。 */
const even = (n, each) => Array.from({ length: n }, (_, i) => [i * each, (i + 1) * each].map((x) => Math.round(x * 1e6) / 1e6));
const near = (got, want) => assert.ok(Math.abs(got - want) < 1e-12, `${got} 应当是 ${want}`);

test('循环的每一遍从 `T` 里数得出来', async () => {
  const whole = await one(clip({ time: 0, duration: 12, playStart: 0, loopStart: 0, loopEnd: 4 }, straight));
  assert.deepEqual(turns(whole.t, whole.t.clips[0]), [[0, 4], [4, 8], [8, 12]]);
  const middle = await one(clip({ time: 0, duration: 9, playStart: 1, loopStart: 0, loopEnd: 4 }, straight));
  assert.deepEqual(turns(middle.t, middle.t.clips[0]), [[0, 3], [3, 7], [7, 9]]);
});

test('时间对照按拍记的，跨着变速也是一个倍数', async () => {
  const { clips } = await one(clip({ time: 0, duration: 8 }, warps(loopAudio, [[0, 0], [8, 2]])), speeds([0, 120], [4, 60]));
  assert.equal(clips[0].stretch, 0.25);
  assert.doesNotMatch(clips[0].lacks.join(), /不均匀/);
});

test('循环跨着变速：各遍在编排里一样长就还是一个片段', async () => {
  const looping = clip({ time: 0, duration: 12, loopStart: 0, loopEnd: 4 }, straight);
  for (const at of [8, 10]) {
    const beats = await one(looping, speeds([0, 120], [at, 60]));
    // 一直是每拍半秒素材；60 那一段对它来说是放慢的。
    assert.deepEqual(beats.clips.map(bare), [{ at: [0, 12], media: HASH, in: 0, out: 2, loop: [0, 2], stretch: 0.5 }]);
    assert.deepEqual(turns(beats.t, beats.t.clips[0]), [[0, 4], [4, 8], [8, 12]]);
  }
  // 速度在片段之后才变的，和它无关。
  assert.equal((await one(looping, speeds([0, 120], [12, 60]))).clips[0].stretch, undefined);
  // 按秒放的录音和速度无关。
  const seconds = await one(clip({ time: 0, duration: 12, contentTimeUnit: 'seconds', loopStart: 0, loopEnd: 2 }, loopAudio), speeds([0, 120], [8, 60]));
  assert.deepEqual(seconds.clips.map(bare), [{ at: [0, 12], media: HASH, in: 0, out: 2, loop: [0, 2] }]);
});

test('循环里对照拉得不匀：推不出各遍的就摊开，推得出的还是一个片段', async () => {
  const uneven = warps(loopAudio, [[0, 0], [1, 0.3], [4, 2]]);
  const middle = await one(clip({ time: 0, duration: 12, playStart: 2, loopStart: 0, loopEnd: 4 }, uneven));
  assert.deepEqual(middle.clips.map((c) => [c.at, c.loop]), [[[0, 2], undefined], [[2, 6], undefined], [[6, 10], undefined], [[10, 12], undefined]]);
  assert.match(middle.clips[0].lacks.join(), /快慢不一样/);
  const whole = await one(clip({ time: 0, duration: 12, loopStart: 0, loopEnd: 4 }, uneven));
  assert.deepEqual(whole.clips.map((c) => [c.at, c.loop]), [[[0, 12], [0, 2]]]);
  assert.match(whole.clips[0].lacks.join(), /不均匀/);
  assert.equal(whole.t.clips[0].stretch, 0.5);
  assert.deepEqual(turns(whole.t, whole.t.clips[0]), [[0, 4], [4, 8], [8, 12]]);
  // 没有录音的拉得不匀：公共时间线表达不了，摊开。
  const notes = warps('<Notes><Note time="0" duration="1" key="60" channel="0"/></Notes>', [[0, 0], [1, 2], [4, 4]]);
  const silent = await one(clip({ time: 0, duration: 12, loopStart: 0, loopEnd: 4 }, notes));
  assert.deepEqual(silent.clips.map((c) => [c.at, c.loop]), [[[0, 4], undefined], [[4, 8], undefined], [[8, 12], undefined]]);
});

test('整份工程最多两万遍：照先后往上加，超了的那个片段不给 loop，后面够得着的照给', async () => {
  const loops = [15_000, 10_000, 5000, 2, 3];
  let at = 0;
  const clips = loops.map((n) => {
    const one = clip({ time: at, duration: n, loopStart: 0, loopEnd: 1 }, straight);
    at += n;
    return one;
  });
  const out = await one(clips.join(''));
  // 15000 给；10000 加上去超了；5000 正好两万；往后一遍都不剩。
  assert.deepEqual(out.clips.map((c) => Boolean(c.loop)), [true, false, true, false, false]);
  assert.deepEqual(out.clips.map((c) => /循环认不了/.test(c.lacks?.join() ?? '')), [false, true, false, true, true]);
  assert.deepEqual([out.clips[1].at, out.clips[1].in, out.clips[1].out, out.clips[1].stretch], [[15_000, 25_000], 0, 0.5, undefined]);
  // 套在外层一遍遍摊开的里层循环也记进同一本账。
  const inner = clip({ time: 0, duration: 12_000, contentTimeUnit: 'beats', loopStart: 0, loopEnd: 1 }, straight);
  const pair = [0, 12_000].map((time) => clip({ time, duration: 12_000, contentTimeUnit: 'beats' }, `<Clips>${inner}</Clips>`));
  assert.deepEqual((await one(pair.join(''))).clips.map((c) => Boolean(c.loop)), [true, false]);
});

test('五百个片段各一万遍：project 在 200 MB 的堆里做得完', (t) => {
  const script = `
    import { performance } from 'node:perf_hooks';
    import { index, read } from '${new URL('../plugin/lib/music/read.mjs', import.meta.url).href}';
    import { project } from '${new URL('../plugin/lib/timeline/plan.mjs', import.meta.url).href}';
    import { audio, clip, daw, lane, project as song, room, track, warps, wav } from '${new URL('./fixtures/music/make.mjs', import.meta.url).href}';
    const straight = warps(audio('audio/loop.wav', 2), [[0, 0], [4, 2]]);
    const clips = Array.from({ length: 500 }, (_, i) => clip({ time: i * 10000, duration: 10000, loopStart: 0, loopEnd: 1 }, straight)).join('');
    const here = room();
    const { documents } = await read(here.put(daw(song({ tracks: track({ id: 'a' }), lanes: lane('a', clips) }), { 'audio/loop.wav': wav({ frames: 88200 }) })), 'dawproject');
    here.done();
    const from = performance.now(), plan = project(index(documents), []);
    console.log(JSON.stringify({ ms: Math.round(performance.now() - from), pieces: plan.lanes.get('a').length, mb: Math.round(process.memoryUsage().heapUsed / 2 ** 20) }));`;
  const out = JSON.parse(execFileSync(process.execPath, ['--max-old-space-size=200', '--input-type=module', '-e', script], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
  t.diagnostic(`project ${out.ms} 毫秒，堆上 ${out.mb} MB`);
  // 两个片段给了循环（各一万遍），别的 498 个各一段。
  assert.equal(out.pieces, 20_498);
});

test('一个片段超过两万遍的循环不给 loop：标在那个片段上，位置照认', async () => {
  const looping = (time, duration, loopEnd) => clip({ time, duration, loopStart: 0, loopEnd }, straight);
  // 一格一遍、几百万遍的。
  const tiny = await one(looping(4, 8, 0.000002) + clip({ time: 12, duration: 4 }, straight));
  assert.deepEqual(tiny.clips.map((c) => [c.at, c.loop]), [[[4, 12], undefined], [[12, 16], undefined]]);
  assert.match(tiny.clips[0].lacks.join(), /循环认不了/);
  assert.equal(tiny.clips[1].lacks, undefined);
  // 短得连一格都不到的，一样说。
  assert.match((await one(looping(0, 8, 0.000001))).clips[0].lacks.join(), /循环认不了/);
  // 两万遍还认，多一遍不认。
  assert.deepEqual((await one(looping(0, 20_000, 1))).clips[0].loop, [0, 0.5]);
  const over = (await one(looping(0, 20_001, 1))).clips[0];
  assert.deepEqual([over.at, over.loop], [[0, 20_001], undefined]);
  assert.match(over.lacks.join(), /循环认不了/);
  // 外层也超了：里层带着的短循环不能跟着拉长带出去。
  const inner = clip({ time: 0, duration: 4, contentTimeUnit: 'beats', loopStart: 0, loopEnd: 0.0005 }, straight);
  const nested = await one(clip({ time: 0, duration: 1_000_000, loopStart: 0, loopEnd: 4 }, `<Clips>${inner}</Clips>`));
  assert.deepEqual(nested.clips.map((c) => [c.at, c.loop]), [[[0, 1_000_000], undefined]]);
  assert.match(nested.clips[0].lacks.join(), /循环认不了/);
  // 套在里层、外层从循环尾之后才放起的：第一遍放不出东西，话也不能丢。
  const short = clip({ time: 0, duration: 100, contentTimeUnit: 'beats', loopStart: 0, loopEnd: 0.0025 }, straight);
  const past = await one(clip({ time: 0, duration: 50, playStart: 1 }, `<Clips>${short}</Clips>`));
  assert.deepEqual(past.clips.map((c) => [c.at, c.loop]), [[[0, 50], undefined]]);
  assert.match(past.clips[0].lacks.join(), /循环认不了/);
  // 里面什么都没有的也照认位置。
  const empty = await one(clip({ time: 0, duration: 100_000, loopStart: 0, loopEnd: 0.5 }, '<Clips/>'));
  assert.deepEqual(empty.clips.map((c) => [c.at, c.loop]), [[[0, 100_000], undefined]]);
  assert.match(empty.clips[0].lacks.join(), /循环认不了/);
});

test('读不到的录音：入点、循环照旧是秒，顶一个认得出是没读到的键', async () => {
  const lost = clip({ time: 0, duration: 12, loopStart: 0, loopEnd: 4 }, warps(audio('audio/gone.wav', 2), [[0, 0], [4, 2]]));
  const { clips, timeline, t } = await one(lost);
  const key = 'unread:p:audio/gone.wav';
  assert.deepEqual(clips.map(bare), [{ at: [0, 12], media: key, file: 'audio/gone.wav', in: 0, out: 2, loop: [0, 2] }]);
  assert.deepEqual(timeline.media[key], { in: 'unread', path: 'audio/gone.wav' });
  assert.equal(t.clips[0].media, key);
});

test('循环里按秒记的内容，后面几遍照那一遍的速度换', async () => {
  const inside = `<Lanes timeUnit="seconds"><Clips>${clip({ time: 0, duration: 1 }, loopAudio)}</Clips></Lanes>`;
  const { clips } = await one(clip({ time: 0, duration: 8, contentTimeUnit: 'beats', loopStart: 0, loopEnd: 4 }, inside), speeds([0, 120], [4, 60]));
  assert.deepEqual(clips.map((c) => [c.at, c.in, c.out, c.stretch]), [[[0, 2], 0, 1, undefined], [[4, 5], 0, 1, undefined]]);
});

test('没有录音的片段：入点、循环按编排的单位记', async () => {
  const notes = '<Notes><Note time="0" duration="1" key="60" channel="0"/></Notes>';
  const looping = await one(clip({ time: 0, duration: 8, contentTimeUnit: 'seconds', playStart: 1, loopStart: 0, loopEnd: 2 }, notes));
  assert.deepEqual(looping.clips.map(bare), [{ at: [0, 8], in: 2, out: 2, loop: [0, 4] }]);
  const plain = await one(clip({ time: 4, duration: 2, contentTimeUnit: 'seconds', playStart: 1 }, notes));
  assert.deepEqual(plain.clips.map(bare), [{ at: [4, 6], in: 2, out: 4 }]);
});

test('速度渐变按秒记、编排按拍：说出来，点照按秒匀换成拍', async () => {
  const ramp = (unit, at = 0) => `<TempoAutomation unit="bpm" timeUnit="${unit}"><Target parameter="tempo"/><RealPoint time="${at}" value="120" interpolation="linear"/><RealPoint time="4" value="90"/></TempoAutomation>`;
  const clips = clip({ time: 0, duration: 4 }, straight);
  const { timeline } = await one(clips, { after: ramp('seconds') });
  assert.match(timeline.lacks.join(), /速度渐变是按秒记的/);
  assert.equal(timeline.tempo[1][0], 7); // 从 120 匀到 90 用 4 秒
  assert.equal((await one(clips, { after: ramp('beats') })).timeline.lacks, undefined);
  const early = await one(clips, { after: ramp('beats', -4) });
  assert.match(early.timeline.lacks.join(), /速度/);
  assert.deepEqual(early.timeline.tempo, [[0, 90, 'hold'], [4, 90, 'hold']]);
});

test('编排按秒、渐变按拍记：放的时候用不着速度表，按拍写的内容照原件的匀法落在秒上', async () => {
  const ramp = '<TempoAutomation unit="bpm" timeUnit="beats"><Target parameter="tempo"/><RealPoint time="0" value="120" interpolation="linear"/><RealPoint time="4" value="90"/></TempoAutomation>';
  const notes = clip({ time: 2, duration: 4 }, '<Notes><Note time="0" duration="1" key="60" channel="0"/></Notes>');
  const out = await open(project({ tracks: track({ id: 'a' }), lanes: `<Lanes track="a" timeUnit="beats"><Clips>${notes}</Clips></Lanes>`, unit: 'seconds', after: ramp }));
  // 按拍从 120 匀到 90 走 b 拍是 (60/k)·ln((120+k·b)/120) 秒，k = -7.5；第 4 拍以后一拍 2/3 秒。
  const at = (b) => -8 * Math.log((120 - 7.5 * b) / 120);
  const [from, to] = out.tracks.a.clips[0].at;
  for (const [got, want] of [[from, at(2)], [to, at(4) + (2 * 60) / 90], [out.timeline.tempo[1][0], at(4)]]) assert.ok(Math.abs(got - want) < 1e-6, `${got} 应当是 ${want}`);
  assert.equal(out.timeline.lacks, undefined);
});

test('认不得的东西太多时，说明后面的没列', async () => {
  const strange = Array.from({ length: 100 }, (_, i) => `<Odd${i}/>`).join('');
  const { timeline } = await one(strange);
  assert.match(timeline.lacks.join(), /后面的没有再查/);
});

test('素材那一侧不舍到六位', async () => {
  const third = await one(clip({ time: 0, duration: 3 }, warps(loopAudio, [[0, 0], [3, 2]])));
  assert.equal(third.clips[0].stretch, 2 / 3);
  const slow = await one(clip({ time: 0, duration: 4, playStart: 1 }, warps(loopAudio, [[0, 0], [3, 1]])));
  assert.equal(slow.clips[0].in, 1 / 3);
});

test('整遍放完的不多出一遍：除不尽的速度和对照', async () => {
  const fast = await one(clip({ time: 0, duration: 12, loopStart: 0, loopEnd: 4 }, warps(loopAudio, [[0, 0], [4, 240 / 110]])), { bpm: 110 });
  assert.equal(fast.clips[0].stretch, undefined);
  near(fast.clips[0].loop[1], 240 / 110);
  assert.deepEqual(turns(fast.t, fast.t.clips[0]), even(3, 4));
  const third = await one(clip({ time: 0, duration: 12, loopStart: 0, loopEnd: 3 }, warps(loopAudio, [[0, 0], [3, 2]])));
  assert.equal(third.clips[0].stretch, 2 / 3);
  assert.deepEqual(turns(third.t, third.t.clips[0]), even(4, 3));
});

test('整遍放完的不多出一遍：原件里只写了六位的对回整遍', async () => {
  // 110 拍下 4 拍是 2.181818… 秒，原件只写到六位。
  for (const n of [3, 10]) {
    const out = await one(clip({ time: 0, duration: 4 * n, contentTimeUnit: 'seconds', loopStart: 0, loopEnd: 2.181818 }, audio('audio/loop.wav', 3)), { bpm: 110 });
    assert.equal(out.clips.length, 1);
    assert.equal(out.clips[0].stretch, undefined);
    near(out.clips[0].loop[1], 240 / 110);
    near(out.clips[0].out, 240 / 110);
    assert.deepEqual(turns(out.t, out.t.clips[0]), even(n, 4));
  }
  // 按拍写的三分之四拍也一样。
  for (const n of [3, 30]) {
    const length = Math.round(((4 * n) / 3) * 1e6) / 1e6;
    const out = await one(clip({ time: 0, duration: length, loopStart: 0, loopEnd: 1.333333 }, straight));
    assert.deepEqual(turns(out.t, out.t.clips[0]), even(n, length / n));
    near(out.clips[0].loop[1], length / n / 2);
  }
  // 没放满一遍的零头是真的。
  const part = await one(clip({ time: 0, duration: 12.5, loopStart: 0, loopEnd: 4 }, straight));
  assert.deepEqual(turns(part.t, part.t.clips[0]), [[0, 4], [4, 8], [8, 12], [12, 12.5]]);
  assert.deepEqual(part.clips[0].loop, [0, 2]);
});

test('包里一条录音坏了只标那一段，各说各的原因，别的照开', async () => {
  const other = wav({ frames: 44100, hz: 330 });
  const text = project({ tracks: track({ id: 'a' }), lanes: lane('a', ['audio/bad.wav', 'audio/loop.wav', './audio/bad.wav'].map((name, i) => clip({ time: i * 4, duration: 4 }, warps(audio(name, 2), [[0, 0], [4, 2]]))).join('')) });
  const good = { name: 'project.xml', data: text };
  const kept = { name: 'audio/loop.wav', data: LOOP };
  const bad = (entry) => here.put(zip([good, { name: 'audio/bad.wav', data: other, ...entry }, kept]));
  const broken = [
    [{ flags: 0x801 }, '录音加了密，打不开'],
    [{ method: 12 }, '录音用了认不得的压法，打不开'],
    [{ method: 0, size: other.length + 5 }, '录音坏了（大小对不上）'],
    [{ crc: 1 }, '录音坏了（校验不对）'],
    [{ size: 100 }, '录音坏了（大小对不上）'],
    [{ size: other.length + 5 }, '录音坏了（大小对不上）'],
    [{ packed: Buffer.from([1, 2, 3, 4]) }, '录音坏了（解不开）'],
    [{ localName: 'audio/bed.wav' }, '录音坏了（条目头不对）'],
  ];
  for (const [entry, why] of broken) {
    const source = bad(entry);
    const out = await read(source, 'dawproject');
    assert.equal(out.problem, undefined, why);
    const clips = out.documents.get('tracks/a').clips;
    assert.deepEqual(clips.map((c) => c.media), ['unread:p:audio/bad.wav', HASH, 'unread:p:./audio/bad.wav'], why);
    assert.deepEqual(clips.map((c) => c.lacks?.join()), [why, undefined, why]);
    assert.deepEqual([clips[0].at, clips[0].in, clips[0].out], [[0, 4], 0, 2], why);
    assert.deepEqual(out.documents.get('timeline').media[clips[0].media], { in: 'unread', path: 'audio/bad.wav' }, why);
    // 取这条录音的时候同样只说原因，不解出东西来。
    const into = join(here.dir, 'into');
    mkdirSync(into, { recursive: true });
    const got = await take({ source, media: { in: 'pack', path: 'audio/bad.wav' }, into }, 'f'.repeat(64));
    assert.equal(got.say, why);
    assert.deepEqual(readdirSync(into), []);
  }
  // project.xml 自己有这些毛病，整份读不了。
  for (const entry of [{ flags: 0x801 }, { method: 12 }, { method: 0, size: text.length + 99 }, { crc: 1 }, { localName: 'other.xml' }]) {
    const whole = await read(here.put(zip([{ ...good, ...entry }, kept])), 'dawproject');
    assert.match(whole.problem ?? '', /project\.xml/, JSON.stringify(entry));
    assert.equal(whole.documents.size, 0);
  }
});
