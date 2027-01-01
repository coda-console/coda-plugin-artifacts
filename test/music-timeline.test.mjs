// 两头接起来：`read` → `index` → 公共时间线的 `project`。每条轨现在放着什么照文件里写的手算；没改过的工程，时间来回不变。
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { index, read } from '../plugin/lib/music/read.mjs';
import { materialOf, project as replayed } from '../plugin/lib/timeline/plan.mjs';
import { cached } from './fixtures/music/fetch.mjs';
import { still } from './fixtures/music/plays.mjs';
import { audio, clip, daw, lane, project, room, sha, track, warps, wav, zip } from './fixtures/music/make.mjs';

const here = room();
after(() => here.done());

const LOOP = wav({ frames: 44100 * 2, hz: 220 }); // 2 秒
const HASH = sha(LOOP);
const loop = audio('audio/loop.wav', 2);
/** 120 bpm：2 秒的录音正好 4 拍。 */
const straight = warps(loop, [[0, 0], [4, 2]]);
const NOTES = '<Notes><Note time="0" duration="1" key="60" channel="0"/></Notes>';

const opened = async (source, ext = 'dawproject') => {
  const out = await read(source, ext);
  assert.equal(out.problem, undefined);
  return index(out.documents);
};

const near = (x) => Math.round(x * 1e6) / 1e6 + 0;
/** 每条轨现在放着什么：[录音, 现在从哪到哪, 素材从哪放到哪]。没有录音的（音符）录音那一项是 null，素材照轴上的单位。 */
const playing = (t) => {
  still(t);
  const clips = new Map(t.clips.map((one) => [one.key, one]));
  return Object.fromEntries([...replayed(t, []).lanes].map(([key, pieces]) => [key, pieces.map(({ clip: which, pass, now }) => {
    const one = clips.get(which);
    const { media } = materialOf(t, one);
    return [one.media ?? null, ...now, near(media(now[0], pass)), near(media(now[1], pass))];
  })]));
};
const made = async (options, files = { 'audio/loop.wav': LOOP }) => opened(here.put(daw(project(options), files)));
const tracks = (...ids) => ids.map((id) => track({ id })).join('');

test('canon：钢琴的音符、吉他的整条录音，别的轨空着', { skip: !cached('canon') && '没取样本' }, async () => {
  const t = await opened(here.source(cached('canon')));
  const [guitar] = t.clips.filter((one) => one.media !== undefined);
  assert.deepEqual(playing(t), { id2: [[null, 4, 40, 0, 36]], id9: [[guitar.media, 0, 48, 0, 19.2]], id14: [], id19: [] });
});

test('lens：一个片段都没有，长度是 0，照样过得去', { skip: !cached('lens') && '没取样本' }, async () => {
  const t = await opened(here.source(cached('lens')));
  assert.equal(t.length, 0);
  assert.deepEqual(playing(t), { id2: [], id12: [] });
});

test('单条录音：一条轨从头放到尾', async () => {
  const t = await opened(here.put(LOOP, 'one.wav'), 'wav');
  assert.equal(t.unit, 's');
  assert.deepEqual(Object.values(playing(t)), [[[HASH, 0, 2, 0, 2]]]);
});

test('循环、套着的片段、叠着的、音符、没读到的录音、拉伸着绕的', async () => {
  const nested = `<Clips>${clip({ time: 0, duration: 2 }, straight)}${clip({ time: 2, duration: 2, playStart: 2 }, straight)}</Clips>`;
  const gone = warps(audio('takes/gone.wav', 2, { external: true }), [[0, 0], [4, 2]]);
  const t = await made({
    tracks: tracks('a', 'b', 'c', 'd', 'e', 'f'),
    lanes: lane('a', clip({ time: 0, duration: 10, playStart: 1, loopStart: 0, loopEnd: 4 }, straight))
      + lane('b', clip({ time: 8, duration: 4 }, nested))
      + lane('c', clip({ time: 0, duration: 4 }, straight) + clip({ time: 2, duration: 4 }, straight))
      + lane('d', clip({ time: 1, duration: 6, loopStart: 0, loopEnd: 2 }, NOTES))
      + lane('e', clip({ time: 0, duration: 4 }, gone))
      // 2 秒拉成 2 拍（原速是 4 拍）。
      + lane('f', clip({ time: 0, duration: 5, loopStart: 0, loopEnd: 2 }, warps(loop, [[0, 0], [2, 2]]))),
  });
  const unread = t.clips.find((one) => one.track === 'e').media;
  assert.match(unread, /^unread:/);
  assert.deepEqual(playing(t), {
    a: [[HASH, 0, 3, 0.5, 2], [HASH, 3, 7, 0, 2], [HASH, 7, 10, 0, 1.5]],
    b: [[HASH, 8, 10, 0, 1], [HASH, 10, 12, 1, 2]],
    c: [[HASH, 0, 4, 0, 2], [HASH, 2, 6, 0, 2]],
    d: [[null, 1, 3, 0, 2], [null, 3, 5, 0, 2], [null, 5, 7, 0, 2]],
    e: [[unread, 0, 4, 0, 2]],
    f: [[HASH, 0, 2, 0, 2], [HASH, 2, 4, 0, 2], [HASH, 4, 5, 0, 1]],
  });
});

test('整份按秒编排', async () => {
  const t = await made({
    unit: 'seconds', tracks: tracks('a', 'b'),
    lanes: lane('a', clip({ time: 1, duration: 5, loopStart: 0, loopEnd: 2 }, loop)) + lane('b', clip({ time: 0.5, duration: 3 }, NOTES)),
  });
  assert.equal(t.unit, 's');
  assert.deepEqual(playing(t), { a: [[HASH, 1, 3, 0, 2], [HASH, 3, 5, 0, 2], [HASH, 5, 6, 0, 1]], b: [[null, 0.5, 3.5, 0, 3]] });
});

test('中途变速：照原速放的录音，每一遍还是 2 秒，占的拍数跟着变', async () => {
  const after = '<TempoAutomation unit="bpm"><Target parameter="tempo"/><RealPoint time="0" value="120" interpolation="hold"/><RealPoint time="4" value="60"/></TempoAutomation>';
  const t = await made({ after, tracks: tracks('a'), lanes: lane('a', clip({ time: 0, duration: 8, contentTimeUnit: 'seconds', loopStart: 0, loopEnd: 2 }, loop)) });
  assert.deepEqual(playing(t), { a: [[HASH, 0, 4, 0, 2], [HASH, 4, 6, 0, 2], [HASH, 6, 8, 0, 2]] });
});

test('速度按秒记、编排按拍：渐变之后的录音照 90 放', async () => {
  const after = '<TempoAutomation unit="bpm" timeUnit="seconds"><Target parameter="tempo"/><RealPoint time="0" value="120" interpolation="linear"/><RealPoint time="4" value="90"/></TempoAutomation>';
  const t = await made({ after, tracks: tracks('a'), lanes: lane('a', clip({ time: 8, duration: 6, contentTimeUnit: 'seconds', loopStart: 0, loopEnd: 2 }, loop)) });
  assert.deepEqual(playing(t), { a: [[HASH, 8, 11, 0, 2], [HASH, 11, 14, 0, 2]] });
});

test('包里坏了一条录音：那一段照样在轨上', async () => {
  const text = project({ tracks: tracks('a'), lanes: lane('a', clip({ time: 0, duration: 4 }, straight)) });
  const t = await opened(here.put(zip([{ name: 'project.xml', data: text }, { name: 'audio/loop.wav', data: LOOP, crc: 1 }])));
  assert.deepEqual(playing(t), { a: [['unread:p:audio/loop.wav', 0, 4, 0, 2]] });
});
