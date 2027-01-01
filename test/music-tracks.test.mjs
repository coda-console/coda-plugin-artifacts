// 页面的 tracks 能力：真的读工程、真的转录音、真的走带，只有声音设备和钟是假的。一秒 8000 帧，一拍半秒（4000 帧）。
import assert from 'node:assert/strict';
import { closeSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { shelfAt } from '../plugin/lib/matter.mjs';
import { read } from '../plugin/lib/music/read.mjs';
import { levelsOf } from '../plugin/lib/music/sheet.mjs';
import { soundOf } from '../plugin/lib/music/sound.mjs';
import { record } from '../plugin/lib/timeline/record.mjs';
import { connectTracks } from '../plugin/view/host/capabilities/tracks.mjs';
import { createLink } from '../plugin/view/host/link.mjs';
import { ServiceError } from '../plugin/view/host/service.mjs';
import { createUnsent } from '../plugin/view/host/unsent.mjs';
import { createTransport } from '../vendor/open-artifacts/packages/music-editor/src/transport.ts';
import { audio, clip, daw, lane, project, room, sha, track, wav } from './fixtures/music/make.mjs';
import { random } from './support/random.mjs';
import { soundDesk } from './support/sound-desk.mjs';

const RATE = 8000, BEAT = RATE / 2, SECONDS = 40;
const here = room();
after(() => here.done());

/** 一段杂音：差一帧也看得出来。 */
function noise(seed, rate = RATE, seconds = SECONDS) {
  const bytes = wav({ frames: rate * seconds, rate }), next = random(seed), at = bytes.length - rate * seconds * 2;
  for (let n = 0; n < rate * seconds; n += 1) bytes.writeInt16LE(next.int(20_000) - 10_000 || 1, at + n * 2);
  return bytes;
}
const A = noise(1), B = noise(2);
const sampleOf = (bytes, n) => bytes.readInt16LE(bytes.length - RATE * SECONDS * 2 + n * 2) / 32_768;
/** 两条录音、一条音符，头两条在一个编组里。 */
const SONG = daw(project({
  tracks: track({ id: 'all', type: 'tracks', volume: 0.5, inside: track({ id: 'a' }) + track({ id: 'b', volume: 0.8 }) }) + track({ id: 'n', type: 'notes' }) + track({ id: 'out', role: 'master', volume: 0.9 }),
  lanes: lane('a', clip({ time: 0, duration: SECONDS * 2 }, audio('a.wav', SECONDS, { rate: RATE }))) + lane('b', clip({ time: 0, duration: SECONDS * 2 }, audio('b.wav', SECONDS, { rate: RATE }))) + lane('n', clip({ time: 4, duration: 8 }, '<Notes><Note time="0" duration="1" key="60"/></Notes>')),
}), { 'a.wav': A, 'b.wav': B });

let count = 0;
/** 开一页。`spoil(路径)` 回答要给的错，或 null。 */
async function open(t, { bytes = SONG, ext = 'dawproject', spoil = () => null } = {}) {
  const source = here.put(bytes, `song-${count += 1}.${ext}`), { documents, problem } = await read(source, ext, {});
  assert.equal(problem, undefined);
  const store = shelfAt(join(here.dir, `made-${count}`)), ready = new Map();
  for (const media of Object.keys(documents.get('timeline').media)) ready.set(media, await soundOf(documents, media, { store, from: (_, run) => run(() => source.path) }));
  const d = soundDesk(RATE), asked = [], said = [], away = { now: true, run: () => {} }, versions = new Map();
  const unsent = createUnsent({ coda: () => null });
  unsent.opened('f', 's1');
  let seq = 0, version = 1, docs = documents;
  const answer = (path, give) => {
    asked.push(path);
    const wrong = spoil(path, asked);
    if (wrong?.code) throw new ServiceError(wrong.code, wrong.code);
    return wrong ?? give();
  };
  const tracks = connectTracks({
    id: 'f', session: 's1', link: createLink(), report: () => {}, unsent, timing: { retryMs: [] }, shown: { now: () => away.now, onChange: (run) => { away.run = run; return () => {}; } },
    call: async (path, body) => answer(body ? `${path} ${body.media}` : path, () => {
      if (path.endsWith('/made')) return ready.get(body.media) ?? { problem: 'missing', say: '录音不见了' };
      const [, which] = /\/history\/(\d+)$/.exec(path) ?? [];
      if (which) return { documents: Object.fromEntries(versions.get(Number(which))) };
      return { undo: null, redo: null };
    }),
    bytes: async (path) => answer(path, () => {
      const [, key, at, size] = /\/matter\/(\w+)\?at=(\d+)&size=(\d+)$/.exec(path), out = Buffer.alloc(Number(size)), file = openSync(store.path(key), 'r');
      const got = readSync(file, out, 0, out.length, Number(at));
      closeSync(file);
      return new Uint8Array(out.subarray(0, got));
    }),
  });
  t.after(() => tracks.close());
  const page = tracks.capability;
  page.onChange((event) => event.said && said.push(event.said));
  const made = [];
  const player = () => page.player((options) => { const one = createTransport({ ...options, timing: d.timing, context: (rate) => { made.push(rate); return d.context; }, hush: () => ({ start() {}, rest() {}, stop() {} }) }); return one; });
  const snapshot = (next = docs, more = {}) => {
    docs = next;
    versions.set(version, docs);
    tracks.take({ type: 'snapshot', epoch: 'e', seq: seq += 1, version, documents: [...docs].map(([path, data]) => ({ path, data })), problem: null, ...more });
  };
  /** 别人做了一步：剪、挪，或者改一条轨的音量。 */
  const change = (changes) => {
    docs = new Map(docs);
    for (const [path, data] of Object.entries(changes)) data === null ? docs.delete(path) : docs.set(path, data);
    versions.set(version += 1, docs);
    tracks.take({ type: 'change', epoch: 'e', seq: seq += 1, version, actor: 'agent', origin: 'x', changes });
  };
  const edit = (id, now) => change({ [`edits/${id}`]: record(page.plan(), now, id, [...docs].filter(([path]) => path.startsWith('edits/')).map(([, one]) => one)) });
  const set = (key, more) => change({ [`tracks/${key}`]: { ...docs.get(`tracks/${key}`), ...more } });
  /** 声音时钟 [from, to) 里两条轨收到的，是不是录音的第 `at(c)` 帧。回答头一个对不上的。 */
  const off = (from, to, at, rows = [0, 1]) => {
    for (const [n, bytes] of [[rows[0], A], [rows[1], B]]) {
      const heard = [...d.out.values()][n];
      for (let c = from; c < to; c += 1) { const want = at(c); if ((heard[c] ?? 0) !== (want === null ? 0 : sampleOf(bytes, want))) return `轨 ${n}，第 ${c} 帧，该是录音的第 ${want} 帧`; }
    }
    return null;
  };
  snapshot();
  return { ...d, page, tracks, asked, said, away, player, snapshot, change, edit, set, off, ready, versions, made, documents, source, version: () => version };
}

test('放：逐采样就是录音；音符轨一直报着放不出；放着的时候剪一刀，两条轨还齐着', async (t) => {
  const r = await open(t);
  assert.equal(r.page.ready(), true);
  r.player();
  const hollow = [{ track: 'n', span: [4, 12], say: '这一段没有录音（音符、乐器要在音乐软件里先转成录音）' }];
  assert.deepEqual(r.page.state().gaps, hollow);
  r.page.play();
  await r.pass(2000);
  const zero = Math.round(r.page.state().at * BEAT) - r.frame();
  r.edit('e1', { do: 'cut', time: [8, 12] }); // 播放头在第 4 拍上下
  await r.pass(5000);
  assert.equal(r.off(0, r.frame(), (c) => { const p = c + zero; return p < 0 ? null : p < 8 * BEAT ? p : p + 4 * BEAT; }), null);
  assert.deepEqual(r.page.state().gaps.map(({ track, span }) => [track, span]), [['n', [4, 8]]]);
  assert.deepEqual(r.page.plan().length, SECONDS * 2 - 4);
  assert.equal(r.made.length, 1);
});

test('正放着的那一截剪掉：从合上的地方接着放，不停；停着的时候剪，播放头落在合上的地方', async (t) => {
  const r = await open(t);
  r.player();
  r.page.play(4);
  await r.pass(1000);
  const { at } = r.page.state();
  assert.ok(at > 5 && at < 7, `${at}`);
  r.edit('e1', { do: 'cut', time: [5, 9] });
  const now = r.page.state();
  assert.deepEqual([now.at, now.playing], [5, true]);
  const k = Math.round(now.at * BEAT) - r.frame();
  await r.pass(2000);
  assert.equal(r.off(r.frame() - RATE, r.frame(), (c) => c + k + 4 * BEAT), null, '后面的就是新编排');
  r.page.pause();
  r.page.seek(20);
  r.edit('e2', { do: 'cut', time: [19, 22] });
  assert.deepEqual([r.page.state().at, r.page.state().playing], [19, false]);
});

test('听旧版：编排先去取，播放头落在同一处内容上接着放；那处没有了就停', async (t) => {
  const r = await open(t);
  r.player();
  r.edit('e1', { do: 'cut', time: [2, 6] });
  r.page.play(10);
  await r.pass(1000);
  assert.equal(r.page.plan(1), null);
  const told = new Promise((done) => r.page.onChange(done));
  await told;
  assert.equal(r.page.plan(1).length, SECONDS * 2);
  const before = r.page.state().at;
  r.page.hear(1);
  assert.deepEqual([r.page.state().version, r.page.state().at, r.page.state().playing], [1, before + 4, true]);
  const k = Math.round(r.page.state().at * BEAT) - r.frame();
  await r.pass(2000);
  assert.equal(r.off(r.frame() - RATE, r.frame(), (c) => c + k), null);
  r.page.seek(3); // 现在的里没有这一拍
  await r.pass(500);
  r.page.hear(null);
  assert.deepEqual([r.page.state().version, r.page.state().at, r.page.state().playing], [null, 2, false]);
});

test('录音丢了：那条轨空着、说得出原因，别的照放；回来了，再点播放就补上', async (t) => {
  let lost = true;
  const r = await open(t, { spoil: (path) => (lost && path.endsWith(`made ${sha(B)}`) ? { problem: 'missing', say: '录音不见了' } : null) });
  r.player();
  r.page.play();
  await r.pass(3000);
  assert.deepEqual(r.page.state().gaps.filter(({ track }) => track === 'b'), [{ track: 'b', span: [0, SECONDS * 2], say: '录音不见了' }]);
  const heard = [...r.out.values()];
  assert.ok(heard[0].some(Boolean) && !(heard[1] ?? []).some(Boolean));
  assert.deepEqual(await r.page.peaks(sha(B)), { problem: 'missing', say: '录音不见了' });
  r.page.pause();
  lost = false;
  r.page.play(0);
  await r.pass(3000);
  assert.deepEqual(r.page.state().gaps.filter(({ track }) => track === 'b'), []);
  const k = Math.round(r.page.state().at * BEAT) - r.frame();
  assert.equal(r.off(r.frame() - RATE, r.frame(), (c) => c + k, [0, r.out.size - 1]), null); // 那条轨新接的一条增益
});

test('做好的那份被清掉了：重要一次接着取，人听不出来；同一段录音只请模块转一次', async (t) => {
  let gone = 1;
  const r = await open(t, { spoil: (path) => (path.includes('/matter/') && gone-- > 0 ? { code: 'not_found' } : null) });
  r.player();
  r.page.play();
  await r.pass(2000);
  const k = Math.round(r.page.state().at * BEAT) - r.frame();
  assert.equal(r.off(0, r.frame(), (c) => (c + k < 0 ? null : c + k)), null);
  assert.deepEqual(r.asked.filter((path) => path.includes('/made')).length, 3);
  const { pairs, perSecond, seconds } = await r.page.peaks(sha(A));
  assert.deepEqual([pairs.length, perSecond, seconds], [SECONDS * 200, 100, SECONDS]);
  const first = Array.from({ length: 80 }, (_, n) => sampleOf(A, n) * 32_768);
  assert.deepEqual([...pairs.slice(0, 2)], [Math.min(...first), Math.max(...first)]);
});

test('音量连编组、母线一起算；静音、独听不重排', async (t) => {
  const r = await open(t), near = (levels, want) => assert.deepEqual([...levels].map(([key, x]) => [key, Math.round(x * 1e6) / 1e6]), want);
  near(levelsOf(r.documents), [['all', 0.45], ['a', 0.45], ['b', 0.36], ['n', 0.9], ['out', 0.9]]);
  near(levelsOf(r.documents, ['b']), [['all', 0], ['a', 0], ['b', 0.36], ['n', 0], ['out', 0.9]]);
  near(levelsOf(r.documents, ['all']), [['all', 0.45], ['a', 0.45], ['b', 0.36], ['n', 0], ['out', 0.9]]);
  r.player();
  r.page.play();
  await r.pass(1000);
  const gains = [...r.out.keys()], { length } = r.log;
  r.page.solo(['a']);
  assert.deepEqual(gains.map(({ gain }) => gain.value), [0.45, 0]);
  r.page.solo([]);
  r.set('a', { mute: true });
  r.set('b', { gain: 1 });
  assert.deepEqual(gains.map(({ gain }) => gain.value), [0, 0.45]);
  r.set('all', { mute: true });
  assert.deepEqual(gains.map(({ gain }) => gain.value), [0, 0]);
  assert.equal(r.log.length, length, '一个源都没动');
});

test('循环的那一段跟着内容走；剪没了就不循环', async (t) => {
  const r = await open(t);
  r.player();
  r.page.loop([10, 14]);
  r.edit('e1', { do: 'cut', time: [2, 4] });
  assert.deepEqual(r.page.state().loop, [8, 12]);
  r.page.play(8);
  await r.pass(5000);
  assert.ok(r.page.state().at >= 8 && r.page.state().at < 12);
  r.edit('e2', { do: 'cut', time: [7, 13] });
  assert.equal(r.page.state().loop, null);
});

test('走开、回来；没交走带以前点播放不出事；文件在外面换了、采样率也换了，停在原来那一刻', async (t) => {
  const r = await open(t);
  r.page.play();
  r.page.seek(6);
  assert.deepEqual([r.page.state().at, r.page.state().playing], [6, false]);
  r.player();
  assert.equal(r.page.state().at, 6);
  r.page.play();
  await r.pass(1000);
  r.away.run(false);
  await r.pass(50);
  const { at } = r.page.state();
  await r.pass(5000);
  assert.deepEqual([r.page.state().at, r.page.state().playing], [at, true]);
  r.away.run(true);
  await r.pass(1000);
  assert.ok(r.page.state().at > at + 1);
  const was = r.page.state().at, timeline = r.documents.get('timeline');
  const next = new Map(r.documents).set('timeline', { ...timeline, src: 'f'.repeat(64), media: Object.fromEntries(Object.entries(timeline.media).map(([key, one]) => [key, { ...one, rate: 48_000 }])) });
  r.snapshot(next);
  assert.deepEqual([r.page.state().playing, Math.abs(r.page.state().at - was) < 0.001], [false, true]);
  r.page.play();
  assert.deepEqual(r.made, [RATE, 48_000]);
});

test('单条录音在外面换了一份、一样长：放着的接着放，循环的那几秒还循环着；换成不一样长的，停下、不循环', async (t) => {
  const r = await open(t, { bytes: A, ext: 'wav' });
  const like = (bytes, name) => read(here.put(bytes, `like-${name}.wav`), 'wav', {}).then(({ documents }) => documents);
  r.player();
  r.page.loop([10, 12]);
  r.page.play(11);
  await r.pass(500);
  const { at } = r.page.state();
  r.snapshot(await like(noise(3, RATE, SECONDS + 0.05), 'same'));
  assert.deepEqual([r.page.state().playing, r.page.state().loop, Math.abs(r.page.state().at - at) < 0.001], [true, [10, 12], true]);
  r.snapshot(await like(noise(4, RATE, SECONDS + 5), 'other'));
  assert.deepEqual([r.page.state().playing, r.page.state().loop, Math.abs(r.page.state().at - at) < 0.001], [false, null, true]);
});

test('拨着还没松手的音量只有这个窗口听见，一笔都不交；独听照算；放下就回到原来的', async (t) => {
  const r = await open(t);
  r.player();
  r.page.play();
  await r.pass(300);
  const gains = () => [...r.out.keys()].slice(0, 2).map(({ gain }) => Math.round(gain.value * 1000) / 1000), was = gains();
  r.page.trying({ tracks: ['a'], times: 0.2 });
  assert.deepEqual(gains(), [0.09, was[1]]); // 编组 0.5、母线 0.9
  r.page.solo(['b']);
  assert.deepEqual(gains(), [0, was[1]]);
  r.page.solo([]);
  r.page.trying(null);
  assert.deepEqual(gains(), was);
  assert.equal(r.asked.some((path) => path.includes('/act')), false);
});
