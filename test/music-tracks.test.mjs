// 页面的 tracks 能力：真的读工程、真的转录音、真的走带，只有声音设备和钟是假的。一秒 8000 帧，一拍半秒（4000 帧）。
import assert from 'node:assert/strict';
import { closeSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { shelfAt } from '../plugin/lib/matter.mjs';
import { read } from '../plugin/lib/music/read.mjs';
import { versionOf } from '../plugin/lib/music/compare.mjs';
import { levelsOf } from '../plugin/lib/music/sheet.mjs';
import { soundOf } from '../plugin/lib/music/sound.mjs';
import { q } from '../plugin/lib/timeline/q.mjs';
import { record } from '../plugin/lib/timeline/record.mjs';
import { connectTracks } from '../plugin/view/host/capabilities/tracks.mjs';
import { createLink } from '../plugin/view/host/link.mjs';
import { ServiceError } from '../plugin/view/host/service.mjs';
import { createUnsent } from '../plugin/view/host/unsent.mjs';
import { createTransport } from '../vendor/open-artifacts/packages/music-editor/src/transport.ts';
import { newWaves } from '../vendor/open-artifacts/packages/music-editor/src/waves.ts';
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
  const store = shelfAt(join(here.dir, `made-${count}`)), ready = new Map(); // 一版的 timeline → 它里头每段录音，模块怎么答
  const prepare = async (docs, from) => {
    const timeline = docs.get('timeline'), answers = new Map();
    for (const media of Object.keys(timeline.media)) answers.set(media, await soundOf(docs, media, { store, from: (_, run) => run(() => from.path) }));
    ready.set(timeline, answers);
  };
  await prepare(documents, source);
  const d = soundDesk(RATE), desks = new Map([[RATE, d]]), asked = [], said = [], away = { now: true, run: () => {} }, idle = { run: null }, versions = new Map();
  const unsent = createUnsent({ coda: () => null });
  unsent.opened('f', 's1');
  let seq = 0, version = 1, docs = documents;
  /** 走带开在哪个采样率，就用那个采样率的声音设备。 */
  const desk = (rate) => desks.get(rate) ?? desks.set(rate, soundDesk(rate)).get(rate);
  const answer = (path, give) => {
    asked.push(path);
    const wrong = spoil(path, asked);
    if (wrong?.code) throw new ServiceError(wrong.code, wrong.code);
    return wrong ?? give();
  };
  const tracks = connectTracks({
    id: 'f', session: 's1', link: createLink(), report: () => {}, unsent, timing: { retryMs: [] }, shown: { now: () => away.now, onChange: (run) => { away.run = run; return () => {}; } }, rest: (_, run) => { idle.run = run; return () => { if (idle.run === run) idle.run = null; }; },
    call: async (path, body) => answer(body ? `${path} ${body.media}${body.version === undefined ? '' : ` @${body.version}`}` : path, () => {
      if (path.endsWith('/made')) return ready.get((body.version === undefined ? docs : versions.get(body.version)).get('timeline'))?.get(body.media) ?? { problem: 'missing', say: '录音不见了' };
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
  const player = () => page.player((options) => { const one = createTransport({ ...options, timing: desk(options.rate).timing, context: (rate) => { made.push(rate); return desk(rate).context; }, hush: () => ({ start() {}, rest() {}, stop() {} }) }); return one; });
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
  /** 在外面换成另一份：多一版。 */
  const swap = async (bytes, ext) => {
    const from = here.put(bytes, `song-${count += 1}.${ext}`), next = (await read(from, ext, {})).documents;
    await prepare(next, from);
    version += 1;
    snapshot(next);
  };
  /** 取来第 `v` 版，听它。 */
  const hear = async (v) => {
    if (page.plan(v) === null) await new Promise((done) => page.onChange(done));
    page.hear(v);
  };
  /** 请模块转过哪几段：「录音」或「录音 @版本」。 */
  const turned = () => asked.filter((path) => path.includes('/made ')).map((path) => path.split('/made ')[1]);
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
  return { ...d, desk, swap, hear, turned, page, tracks, asked, said, away, idle, player, snapshot, change, edit, set, off, ready, versions, made, documents, source, version: () => version };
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
  const before = r.page.state().at, turned = r.turned();
  r.page.hear(1);
  assert.deepEqual([r.page.state().version, r.page.state().at, r.page.state().playing], [1, before + 4, true]);
  const k = Math.round(r.page.state().at * BEAT) - r.frame();
  await r.pass(2000);
  assert.equal(r.off(r.frame() - RATE, r.frame(), (c) => c + k), null);
  assert.deepEqual(r.turned(), turned, '还是那两段录音，不重要');
  r.page.seek(3); // 现在的里没有这一拍
  await r.pass(500);
  r.page.hear(null);
  assert.deepEqual([r.page.state().version, r.page.state().at, r.page.state().playing], [null, 2, false]);
});

test('来回切着听：切的那一下前后是同一截声音，逐点一样，一个源都不重起', async (t) => {
  const r = await open(t);
  r.player();
  r.edit('e1', { do: 'cut', time: [2, 6] });
  r.page.plan(1); // 先取到，切的时候手上就有
  r.page.play(10);
  await r.pass(1000);
  const zero = Math.round(r.page.state().at * BEAT) - r.frame(), { length } = r.log;
  for (const version of [1, null, 1]) {
    const { at } = r.page.state();
    r.page.hear(version);
    assert.deepEqual([r.page.state().at, r.page.state().playing], [q(at + (version === null ? -4 : 4)), true]);
    await r.pass(700);
  }
  // 从放起来到现在一整截，三次切都在里头：听见的一直是录音里挨着的那些帧。
  assert.equal(r.off(Math.max(0, 10 * BEAT - zero), r.frame(), (c) => c + zero + 4 * BEAT), null);
  assert.deepEqual(r.log.slice(length).filter(([what]) => what === 'stop'), [], '没有一个源被叫停');
  assert.deepEqual(r.said, []);
});

test('切过去没有对应的那一刻：停住，说哪几拍没有了、停在哪；停在切走那一版里它后面头一处还在的，不是原件里的下一处', async (t) => {
  const r = await open(t);
  r.player();
  r.edit('e1', { do: 'move', time: [4, 8], to: 20 }); // 第 2 版：0–4、8–20、4–8、20 往后
  r.edit('e2', { do: 'cut', time: [2, 4] }); // 第 3 版
  r.page.hear(2);
  await r.pass(10);
  r.page.play(2.5);
  await r.pass(500);
  const { at } = r.page.state();
  assert.ok(at > 2.5 && at < 4, `${at}`);
  r.page.hear(null);
  assert.deepEqual([r.page.state().at, r.page.state().playing, r.page.state().version], [2, false, null]);
  assert.deepEqual(r.said, ['第 1 小节第 3–4 拍现在剪掉了，停在第 2 小节']);
  // 撤回来以后，现在有的那两拍第 3 版里没有：那一版还没取到，取到了换过去时照样说。
  r.change({ 'edits/e2': null });
  r.page.play(2.5);
  await r.pass(500);
  r.page.hear(3);
  assert.equal(r.page.state().playing, true, '还没取到，接着放现在的');
  await r.pass(10);
  assert.deepEqual([r.page.state().at, r.page.state().playing, r.page.state().version], [2, false, 3]);
  assert.deepEqual(r.said.slice(1), ['第 1 小节第 3–4 拍这一版里没有，停在第 2 小节']);
});

test('没在放着切：没有对应的也说一句；本来就在合上的那一处、没动地方的不说', async (t) => {
  const r = await open(t);
  r.player();
  r.edit('e1', { do: 'cut', time: [0, 2] });
  r.edit('e2', { do: 'cut', time: [6, 10] });
  r.page.plan(1);
  await r.pass(10);
  r.page.hear(1);
  assert.deepEqual([r.page.state().at, r.said], [2, []], '现在的开头，在第 1 版里是第 3 拍');
  r.page.seek(0);
  r.page.hear(null);
  assert.deepEqual([r.page.state().at, r.said], [0, []]);
  r.page.hear(1);
  r.page.seek(9);
  r.page.hear(null);
  assert.deepEqual([r.page.state().at, r.said], [6, ['第 3 小节现在剪掉了，停在第 2 小节']]);
});

test('换过原件的两版切着听：说不准的停在原处照实说，不借邻近的', async (t) => {
  const r = await open(t);
  r.player();
  r.change({ timeline: { ...r.documents.get('timeline'), src: 'f'.repeat(64) } });
  r.page.plan(1);
  r.page.play(10);
  await r.pass(500);
  const { at } = r.page.state();
  r.page.hear(1);
  assert.deepEqual([r.page.state().at, r.page.state().playing], [at, false]);
  assert.deepEqual(r.said, ['音乐换过，说不准这一处在哪了，停在第 3 小节第 3 拍']);
});

test('单条录音的两版、一样长：切着听停在同一秒接着放；采样率不一样的先停住，落在同一秒，说再点一次', async (t) => {
  const r = await open(t, { bytes: A, ext: 'wav' });
  const swap = async (bytes, name) => { const { documents } = await read(here.put(bytes, `swap-${name}.wav`), 'wav', {}); r.change(Object.fromEntries(documents)); };
  r.player();
  await swap(noise(3), 'same');
  r.page.plan(1);
  r.page.play(10);
  await r.pass(500);
  const { at } = r.page.state();
  r.page.hear(1);
  assert.deepEqual([r.page.state().at, r.page.state().playing, r.said], [at, true, []]);
  r.page.hear(null);
  await swap(noise(4, 16_000), 'rate');
  r.page.play(10);
  const there = r.page.state().at;
  r.page.hear(1);
  assert.ok(Math.abs(r.page.state().at - there) < 0.001);
  assert.deepEqual([r.page.state().playing, r.said], [false, ['这一版的采样率不一样，先停住了，再点一次接着放']]);
  assert.deepEqual(r.made, [RATE, 16_000]);
});

test('录音在外面换过、采样率也换了：翻回旧版放的是旧的，要的时候说是哪一版；切回来放新的，来回切不重要', async (t) => {
  const fast = RATE * 2, next = noise(5, fast), r = await open(t, { bytes: A, ext: 'wav' });
  await r.swap(next, 'wav');
  r.player();
  /** 点播放，放一会儿：出来的是不是 `bytes` 的那一截。 */
  const plays = async (bytes, rate) => {
    const { pass, out, frame } = r.desk(rate);
    r.page.play();
    await pass(1500);
    const heard = [...out.values()].at(-1) ?? [], zero = bytes.length - rate * SECONDS * 2, k = Math.round(r.page.state().at * rate) - frame();
    assert.deepEqual([r.page.state().playing, r.page.state().gaps], [true, []]);
    for (let c = frame() - rate / 2; c < frame(); c += 1) if (heard[c] !== bytes.readInt16LE(zero + (c + k) * 2) / 32_768) assert.fail(`第 ${c} 帧不是这一份的`);
    r.page.pause();
  };
  await plays(next, fast);
  await r.hear(1);
  await plays(A, RATE);
  assert.deepEqual([r.page.state().version, r.turned()], [1, [sha(next), `${sha(A)} @1`]]);
  assert.equal((await r.page.peaks(sha(A), 1)).seconds, SECONDS);
  await r.hear(null);
  await plays(next, fast);
  await r.hear(1);
  await plays(A, RATE);
  assert.deepEqual([r.turned().length, r.made], [2, [fast, RATE, fast, RATE]]);
});

test('旧版的原件清掉了：说没留着，放着也不反复要；同一段录音现在这份里还有，切回来照放、照画', async (t) => {
  const gone = { problem: 'missing', say: '那一版的文件没留着' };
  const r = await open(t, { spoil: (path) => (path.endsWith(' @1') ? gone : null) });
  await r.swap(daw(project({ tracks: track({ id: 'a' }), lanes: lane('a', clip({ time: 0, duration: SECONDS * 2 }, audio('a.wav', SECONDS, { rate: RATE }))) }), { 'a.wav': A }), 'dawproject');
  r.player();
  await r.hear(1);
  const waves = newWaves(r.page, () => {}, () => r.page.state().version);
  assert.equal(waves.of(sha(A)), null);
  await r.settle();
  assert.equal(waves.dead(sha(A)), true);
  r.page.play();
  await r.pass(500);
  const asked = r.turned().length;
  await r.pass(8000);
  assert.deepEqual([r.turned().length, r.page.state().gaps.filter(({ track }) => track !== 'n').map(({ track, say }) => [track, say])], [asked, [['a', gone.say], ['b', gone.say]]]);
  r.page.pause();
  await r.hear(null);
  assert.deepEqual([r.page.state().gaps, waves.dead(sha(A))], [[], false]);
  waves.of(sha(A));
  await r.settle();
  assert.equal(waves.of(sha(A)).per, 100);
  r.page.play(0);
  await r.pass(1500);
  assert.ok([...r.out.values()].at(-1).some(Boolean));
  assert.deepEqual([r.page.state().gaps, r.turned().at(-1)], [[], sha(A)]);
  waves.stop();
});

test('外面刚换、页面还没听说时要的：模块照新的采样率答的那一份不拿来放，过一会儿再要', async (t) => {
  let early = 1;
  const r = await open(t, { bytes: A, ext: 'wav', spoil: (path) => (path.includes('/made ') && early-- > 0 ? { key: 'f'.repeat(64), size: 44, from: 44, rate: RATE * 2, channels: 1, frames: 0, peaks: 'f'.repeat(64) } : null) });
  r.player();
  r.page.play();
  await r.pass(3000);
  const k = Math.round(r.page.state().at * RATE) - r.frame(), [heard] = r.out.values();
  assert.deepEqual([r.turned().length, r.page.state().gaps, heard[r.frame() - 1]], [2, [], sampleOf(A, r.frame() - 1 + k)]);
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

// ---- 盖在现在上的一层（方案看效果） ----

/** 从第 `from` 条起叫停过几个源。 */
const stops = (r, from) => r.log.slice(from).filter(([what]) => what === 'stop').length;
/** 在现在的样子上做几步会成什么样，只是不交：盖上去的那一份改动。 */
function plan(r, which, ...steps) {
  const docs = new Map(r.page.documents()), changes = {};
  for (const [n, step] of steps.entries()) {
    const edits = [...docs].filter(([path]) => path.startsWith('edits/')).map(([, one]) => one), edit = record(versionOf(docs).plan, step, `${which}-${n}`, edits);
    docs.set(`edits/${edit.id}`, changes[`edits/${edit.id}`] = edit);
  }
  return { changes, which, gone: '这个方案里剪掉了' };
}

test('三个方案放着放着换：停在原处接着放，接着放的和那一份编排逐点一样，一个源都不重起；文件、版本号不动', async (t) => {
  const r = await open(t);
  r.player();
  const docs = r.page.documents(), all = { short: plan(r, 'short', { do: 'cut', time: [2, 6] }), late: plan(r, 'late', { do: 'move', time: [4, 8], to: 78 }), both: plan(r, 'both', { do: 'cut', time: [0, 2] }, { do: 'cut', time: [2, 4] }) };
  r.page.play(20);
  await r.pass(1000);
  const zero = Math.round(r.page.state().at * BEAT) - r.frame(), { length } = r.log, asked = r.asked.length;
  let off = 0; // 播放头比原来的早几拍
  for (const [name, less] of [['short', 4], ['late', 4], ['both', 4], ['short', 4], [null, 0]]) {
    const { at } = r.page.state();
    r.page.lay(name && all[name]);
    assert.deepEqual([r.page.state().at, r.page.state().playing], [q(at + off - less), true], `${name}`);
    assert.equal(r.page.laid().plan.length, SECONDS * 2 - (name === null || name === 'late' ? 0 : 4));
    off = less;
    await r.pass(700);
  }
  // 从放起来到现在一整截，五次换都在里头：听见的一直是录音里挨着的那些帧。
  assert.equal(r.off(Math.max(0, 20 * BEAT - zero), r.frame(), (c) => c + zero), null);
  assert.equal(stops(r, length), 0, '没有一个源被叫停');
  // 换过去以后走到剪口，接的是那一份编排的下一截。
  r.page.seek(1);
  r.page.lay(all.short);
  await r.pass(1500);
  const k = Math.round(r.page.state().at * BEAT) - r.frame(), from = r.frame() - RATE / 2;
  assert.ok(r.page.state().at > 2.5);
  assert.equal(r.off(from, r.frame(), (c) => (c + k < 2 * BEAT ? c + k : c + k + 4 * BEAT)), null);
  assert.deepEqual([r.page.documents() === docs, r.page.plan().length, r.page.version(), r.said, r.asked.slice(asked).filter((path) => /act|write|commit/.test(path))], [true, SECONDS * 2, 1, [], []]);
});

test('换过去的方案里没有这一刻：停住，说这个方案里剪掉了；换回原来的落在它后面那一处', async (t) => {
  const r = await open(t);
  r.player();
  r.page.play(8);
  await r.pass(700);
  r.page.lay(plan(r, 'a', { do: 'cut', time: [8, 12] }));
  assert.deepEqual([r.page.state().at, r.page.state().playing, r.page.state().version], [8, false, null]);
  assert.deepEqual(r.said, ['第 3 小节这个方案里剪掉了，停在第 3 小节']);
  r.page.lay(null);
  assert.deepEqual([r.page.state().at, r.said.length], [12, 1]);
});

test('拖滑杆：画的当场跟，走带一下都不动；停一停才换，换之前点了别处就先换过去再走', async (t) => {
  const r = await open(t);
  r.player();
  r.page.lay(plan(r, 'p', { do: 'cut', time: [2, 3] }));
  r.page.play(20);
  await r.pass(1000);
  const { length } = r.log, zero = Math.round(r.page.state().at * BEAT) - r.frame(), { at } = r.page.state();
  for (let to = 4; to <= 9; to += 1) {
    r.page.lay(plan(r, 'p', { do: 'cut', time: [2, to] }), true);
    assert.deepEqual([r.page.laid().plan.length, r.page.state().at, r.page.state().playing], [SECONDS * 2 - (to - 2), q(at - (to - 3)), true], '播放头照画着的说');
  }
  assert.equal(r.log.length, length, '走带一下都没动');
  await r.pass(500);
  assert.equal(r.off(r.frame() - 2000, r.frame(), (c) => c + zero + BEAT), null);
  assert.ok(r.idle.run, '等着停一停');
  const before = r.page.state().at;
  r.idle.run();
  assert.equal(r.page.state().at, before);
  await r.pass(500);
  assert.equal(stops(r, length), 0);
  assert.equal(r.off(r.frame() - 2000, r.frame(), (c) => c + zero + BEAT), null, '换过去还是同一截');
  r.page.lay(plan(r, 'p', { do: 'cut', time: [2, 10] }), true);
  r.page.seek(2);
  assert.equal(r.page.state().at, 2);
  await r.pass(700);
  const k = Math.round(r.page.state().at * BEAT) - r.frame();
  assert.equal(r.off(r.frame() - 1000, r.frame(), (c) => c + k + 8 * BEAT), null);
});

test('盖着的时候看旧版：画的、听的都是那一版，比着的现在也是真的现在；回来还盖着', async (t) => {
  const r = await open(t);
  r.player();
  r.edit('e1', { do: 'cut', time: [2, 6] });
  r.page.plan(1);
  await r.pass(10);
  r.page.lay(plan(r, 'p', { do: 'cut', time: [20, 30] }));
  r.page.seek(40);
  r.page.hear(1, true);
  assert.deepEqual([r.page.state().version, r.page.state().at, r.page.laid().plan.length], [1, 54, SECONDS * 2 - 4]);
  r.page.hear(null, true);
  assert.deepEqual([r.page.state().version, r.page.state().at], [null, 50]);
  r.page.hear(null);
  assert.deepEqual([r.page.state().at, r.page.laid().plan.length, r.page.plan().length], [40, SECONDS * 2 - 14, SECONDS * 2 - 4]);
});

test('盖着的时候人自己剪一刀：剪的是看见的那几拍，盖着的照新的重排', async (t) => {
  const r = await open(t, { spoil: (path) => (path.endsWith('/act') || path.includes('/act ') ? { code: 'invalid' } : null) });
  r.player();
  r.page.lay(plan(r, 'p', { do: 'cut', time: [2, 6] }));
  assert.deepEqual(r.page.can({ do: 'cut', time: [10, 12] }), {});
  void r.page.act({ do: 'cut', time: [10, 12] });
  const [edit] = [...r.page.documents()].filter(([path]) => path.startsWith('edits/')).map(([, one]) => one);
  assert.deepEqual(edit.op, { cut: [[14, 16]] });
  assert.deepEqual([r.page.plan().length, r.page.laid().plan.length], [SECONDS * 2 - 2, SECONDS * 2 - 6]);
});

test('方案认地址的那一版：同一版始终同一份；确实没有了是 undefined，这会儿没取到的抛，下次再要', async (t) => {
  let down = true;
  const r = await open(t, { spoil: (path) => (path.endsWith('/history/1') && down ? { code: 'unavailable' } : path.endsWith('/history/9') ? { code: 'not_found' } : null) });
  await assert.rejects(r.page.past(1), { code: 'unavailable' });
  down = false;
  const one = await r.page.past(1);
  assert.equal(one.get('timeline').src, r.documents.get('timeline').src);
  assert.ok(await r.page.past(1) === one);
  assert.equal(await r.page.past(9), undefined);
  assert.deepEqual(r.said, []);
});
