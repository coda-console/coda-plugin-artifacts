// 走带：声音时钟是假的，放在内存里收声，和照谱混出来的逐点比。一秒一千帧，数起来快。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { soundDesk } from './support/sound-desk.mjs';
import { createTransport, silentAudio } from '../vendor/open-artifacts/packages/music-editor/src/transport.ts';

const RATE = 1000;
/** 第几段录音的第几帧是多少：哪两处都不一样，差一帧也看得出来。0 留给没声。 */
const sample = (media, frame) => Math.fround(1 + Number(media.slice(1)) * 100_000 + frame);

/** 一台走带。`fault(media, 第几块)` 说这一块怎么样：等多少毫秒、不给。 */
function rig({ lengths = {}, fault = () => null } = {}) {
  const d = soundDesk(RATE), events = [], asked = [], hush = { on: 0 };
  const t = createTransport({
    rate: RATE, timing: d.timing, context: () => d.context, changed: (event) => events.push(event),
    hush: () => ({ start() { hush.on = 1; }, rest() { hush.on = 0; hush.rested = true; }, stop() { hush.on = 0; hush.rested = false; } }),
    async load(media, from, frames, signal) {
      asked.push({ media, from, at: d.timing.now() });
      const said = fault(media, from / 2000, d.timing.now());
      await new Promise((done) => { const stop = d.timing.after(said?.wait ?? 20, done); signal.addEventListener('abort', () => { stop(); done(); }); });
      if (signal.aborted) throw new Error('aborted');
      if (said?.lost) throw new Error('lost');
      return [Float32Array.from({ length: Math.max(0, Math.min(frames, (lengths[media] ?? Infinity) - from)) }, (_, n) => sample(media, from + n))];
    },
  });
  /** 这一刻声音时钟的第 0 帧对着谱上的哪一帧。 */
  const zero = () => t.state().at - d.frame();
  return { ...d, t, events, asked, hush, zero };
}
const lane = (key, ...pieces) => ({ key, track: key, pieces: pieces.map(([start, end, media, from]) => ({ start, end, media, from })) });
const sheet = (length, ...lanes) => ({ length, lanes });
/** 照谱，这一行第 p 帧该是多少。 */
const due = (row, p) => { const piece = row.pieces.find(({ start, end }) => start <= p && p < end); return piece ? sample(piece.media, piece.from + p - piece.start) : 0; };
/** 声音时钟 [a, b) 里，第 n 条增益收到的是不是照 `row`、按 `where(c)` 对过去的。 */
function same(r, n, row, a, b, where) {
  const heard = [...r.out.values()][n];
  for (let c = a; c < b; c += 1) if ((heard[c] ?? 0) !== due(row, where(c))) assert.fail(`第 ${n} 行、声音时钟 ${c}、谱上 ${where(c)}：收到 ${heard[c] ?? 0}，该是 ${due(row, where(c))}`);
}
const random = (seed) => () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };

test('放一遍：剪口两边、块口两边逐采样对得上，几条轨对得齐', async () => {
  const s = sheet(9000, lane('a', [0, 1234, 'm1', 5], [1234, 5001, 'm1', 1239], [5001, 7000, 'm2', 3333]), lane('b', [777, 9000, 'm3', 0]));
  const r = rig();
  r.t.set(s);
  r.t.play();
  await r.pass(500);
  const k = r.zero();
  await r.pass(9500);
  s.lanes.forEach((row, n) => same(r, n, row, 0, 9300, (c) => c + k));
  assert.deepEqual(r.t.state(), { at: 9000, playing: false, waiting: false, gaps: [] });
  assert.ok(r.events.some(({ ended }) => ended), '放到头自己停');
  assert.equal(r.hush.on, 0);
  r.t.play();
  await r.pass(300);
  assert.ok(r.t.state().at < 400, '再点从头来');
});

test('剪、挪：没变的轨一个源都不碰，变了的从不一样的地方起换过去', async () => {
  const a = lane('a', [0, 30_000, 'm1', 0]), b = lane('b', [0, 30_000, 'm2', 0]);
  const r = rig();
  r.t.set(sheet(30_000, a, b));
  r.t.play();
  await r.pass(3000);
  const k = r.zero(), mark = r.log.length;
  const b2 = lane('b', [0, 8000, 'm2', 0], [9000, 30_000, 'm2', 5000]); // 离播放头还远的地方剪一刀
  r.t.set(sheet(30_000, a, b2));
  await r.pass(8000);
  const gainA = [...r.out.keys()][0];
  assert.ok(r.log.slice(mark).every(([what, to]) => to !== gainA || what === 'start'), '没变的轨没有叫停过');
  same(r, 0, a, 0, 10_000, (c) => c + k);
  same(r, 1, b2, 0, 10_000, (c) => c + k);
  // 就在播放头这儿换：切口以前是原来的，以后是新的，中间不空、不叠。
  const b3 = lane('b', [0, 30_000, 'm3', 100]), at = r.frame();
  r.t.set(sheet(30_000, a, b3));
  await r.pass(2000);
  const heard = [...r.out.values()][1];
  let cut = at;
  while ((heard[cut] ?? 0) === due(b2, cut + k)) cut += 1;
  assert.ok(cut - at >= 50 && cut - at < 400, `切口在 ${cut - at} 帧以后`);
  same(r, 1, b3, cut, at + 1900, (c) => c + k);
  same(r, 0, a, 0, at + 1900, (c) => c + k);
  assert.deepEqual(r.t.state().gaps, []);
});

test('切版本：播放头落在对应处接着放；没有对应的停在最近的地方', async () => {
  const one = lane('a', [0, 60_000, 'm1', 0]), two = lane('a', [0, 1000, 'm9', 0], [1000, 61_000, 'm1', 0]);
  const r = rig();
  r.t.set(sheet(60_000, one));
  r.t.play();
  await r.pass(3000);
  const before = r.t.state().at, made = r.context.made;
  r.t.set(sheet(61_000, two), (frame) => ({ at: frame + 1000 }));
  assert.equal(r.t.state().at, before + 1000);
  await r.pass(25_000);
  const k = r.zero();
  same(r, 0, two, 100, r.frame(), (c) => c + k);
  assert.ok(r.context.made - made <= 14 && !r.log.some(([what]) => what === 'stop'), '后面一模一样的，不重排');
  assert.equal(r.t.state().playing, true);
  r.t.set(sheet(4000, one), () => ({ at: 2500, lost: true }));
  assert.deepEqual([r.t.state().at, r.t.state().playing], [2500, false]);
});

test('新加的轨、拿掉的轨：等块到手才一起换，不报缺', async () => {
  const a = lane('a', [0, 20_000, 'm1', 0]), b = lane('b', [0, 20_000, 'm2', 0]);
  const r = rig({ fault: () => ({ wait: 300 }) });
  r.t.set(sheet(20_000, a));
  r.t.play();
  await r.pass(3000);
  const k = r.zero(), at = r.frame();
  r.t.set(sheet(20_000, a, b));
  await r.pass(3000);
  const heard = [...r.out.values()][1], first = heard.findIndex((value) => value);
  assert.ok(first > at && first < at + 800);
  same(r, 1, b, first, r.frame(), (c) => c + k);
  r.t.set(sheet(20_000, b));
  const gone = r.frame();
  await r.pass(1000);
  same(r, 0, lane('a'), gone + 200, r.frame(), (c) => c + k);
  same(r, 1, b, first, r.frame(), (c) => c + k);
  assert.deepEqual(r.t.state().gaps, []);
});

test('一块要不到：只有那条轨缺那两秒，报出来，别的照放', async () => {
  const a = lane('a', [0, 10_000, 'm1', 0]), b = lane('b', [0, 10_000, 'm2', 0]);
  const r = rig({ fault: (media, block) => (media === 'm1' && block === 2 ? { lost: true } : null) });
  r.t.set(sheet(10_000, a, b));
  r.t.play();
  await r.pass(500);
  const k = r.zero();
  await r.pass(8500);
  same(r, 0, lane('a', [0, 4000, 'm1', 0], [6000, 10_000, 'm1', 6000]), 0, 8500, (c) => c + k);
  same(r, 1, b, 0, 8500, (c) => c + k);
  assert.deepEqual(r.t.state().gaps, [{ track: 'a', start: 4000, end: 6000, why: 'failed' }]);
  const tries = r.asked.filter(({ media, from }) => media === 'm1' && from === 4000);
  assert.ok(tries.length > 3 && tries.length < 9, `重要了 ${tries.length} 次，越隔越久`);
});

test('一块晚到：少前面那一截，后面的还对着时间', async () => {
  const a = lane('a', [0, 10_000, 'm1', 0]);
  const r = rig({ fault: (media, block) => (block === 1 ? { wait: 3000 } : null) });
  r.t.set(sheet(10_000, a));
  r.t.play();
  await r.pass(500);
  const k = r.zero();
  await r.pass(5000);
  const [gap] = r.t.state().gaps;
  assert.deepEqual([gap.start, gap.why, gap.end > 2500 && gap.end < 3300], [2000, 'late', true]);
  same(r, 0, lane('a', [0, 2000, 'm1', 0], [gap.end, 10_000, 'm1', gap.end]), 0, 5400, (c) => c + k);
});

test('起步等齐，谁也不抢跑；最多等三秒', async () => {
  const s = sheet(10_000, lane('a', [0, 10_000, 'm1', 0]), lane('b', [0, 10_000, 'm2', 0]));
  const slow = rig({ fault: (media) => (media === 'm2' ? { wait: 1500 } : null) });
  slow.t.set(s);
  slow.t.play();
  await slow.pass(1000);
  assert.deepEqual([slow.t.state().at, slow.t.state().waiting, slow.context.made], [0, true, 0]);
  await slow.pass(1000);
  const k = slow.zero();
  s.lanes.forEach((row, n) => same(slow, n, row, 0, slow.frame(), (c) => c + k));
  const never = rig({ fault: (media) => (media === 'm2' ? { lost: true } : null) });
  never.t.set(s);
  never.t.play();
  await never.pass(2900);
  assert.equal(never.context.made, 0);
  await never.pass(600);
  assert.equal(never.t.state().waiting, false);
  assert.ok(never.t.state().at > 100);
});

test('拖五十次，没放完的源不涨；每次都从拖到的地方起', async () => {
  const s = sheet(60_000, ...Array.from({ length: 4 }, (_, n) => lane(`t${n}`, [0, 60_000, `m${n + 1}`, 0])));
  const r = rig();
  r.t.set(s);
  r.t.play();
  await r.pass(2000);
  const usual = r.sources.size, next = random(7);
  for (let n = 0; n < 50; n += 1) {
    r.t.seek(Math.floor(next() * 50_000));
    await r.pass(60 + Math.floor(next() * 200));
    assert.ok(r.sources.size <= usual + 4, `第 ${n} 次：${r.sources.size} 个源，平常 ${usual}`);
  }
  const from = r.frame();
  await r.pass(1000);
  const k = r.zero();
  s.lanes.forEach((row, n) => same(r, n, row, from + 100, r.frame(), (c) => c + k));
  r.t.pause();
  await r.pass(100);
  assert.equal(r.sources.size, 0);
});

test('循环：接口两边逐采样对得上；放着时改循环，声音不断', async () => {
  const row = lane('a', [0, 20_000, 'm1', 0]), r = rig();
  r.t.set(sheet(20_000, row));
  r.t.loop([2000, 3100]);
  r.t.play(1500);
  await r.pass(300);
  const k = r.zero();
  await r.pass(7000);
  const around = (from, [a, b]) => (c) => { const p = c + from; return p < b ? p : a + ((p - a) % (b - a)); };
  const heard = [...r.out.values()][0], first = heard.findIndex((value) => value);
  assert.equal(first + k, 1500);
  same(r, 0, row, first, r.frame(), around(k, [2000, 3100]));
  const at = r.t.state().at, c0 = r.frame();
  r.t.loop(null);
  await r.pass(2000);
  same(r, 0, row, c0, r.frame(), (c) => at + c - c0);
  assert.deepEqual(r.t.state().gaps, []);
});

test('钟在同一段代码里也往前走（WebKit）：换谱、改循环以后，没动的轨和重排的轨还是对齐的', async () => {
  const [a, b] = [lane('a', [0, 30_000, 'm1', 0]), lane('b', [0, 30_000, 'm2', 0])], r = rig();
  r.context.creep = 1;
  r.t.set(sheet(30_000, a, b));
  r.t.play();
  await r.pass(2000);
  const first = [...r.out.values()][0].findIndex((value) => value);
  for (let n = 0; n < 5; n += 1) {
    r.t.set(sheet(30_000, a, lane('b', [0, 30_000, 'm3', n * 7])));
    await r.pass(700);
  }
  r.t.loop([9000, 20_000]);
  await r.pass(1000);
  same(r, 0, a, first, r.frame(), (c) => c - first);
  same(r, 1, lane('b', [0, 30_000, 'm3', 28]), r.frame() - 800, r.frame(), (c) => c - first);
});

test('走开就停在原处，回来从那儿接上；没在等齐时走开，回来不算放不了', async () => {
  const row = lane('a', [0, 20_000, 'm1', 0]), r = rig();
  r.context.slow = 250;
  r.t.set(sheet(20_000, row));
  r.t.play();
  r.t.away(true);
  await r.pass(6000);
  assert.deepEqual([r.context.state, r.t.state().playing, r.hush.on, r.hush.rested], ['suspended', true, 0, true]);
  r.t.away(false);
  await r.pass(2000);
  const k = r.zero();
  r.t.away(true);
  await r.pass(10);
  const { at } = r.t.state();
  await r.pass(30_000);
  assert.equal(r.t.state().at, at);
  r.t.away(false);
  await r.pass(2000);
  assert.ok(r.t.state().at > at + 1600 && r.hush.on === 1);
  same(r, 0, row, 0, r.frame(), (c) => c + k);
  r.context.state = 'interrupted'; // 来电话：系统自己停的
  r.context.onstatechange();
  await r.pass(500);
  assert.equal(r.context.state, 'running', '放开就自己接上');
  same(r, 0, row, 0, r.frame(), (c) => c + k);
});

test('垫着的那条无声：走开只停住，回来还是人点过的那一个；停了就收掉', () => {
  const made = [], was = globalThis.Audio;
  globalThis.Audio = class { constructor(src) { Object.assign(this, { src, paused: true, plays: 0 }); made.push(this); } play() { this.paused = false; this.plays += 1; return Promise.reject(new Error('NotAllowedError')); } pause() { this.paused = true; } removeAttribute() { this.src = ''; } };
  try {
    const one = silentAudio();
    one.start(); one.start(); one.rest();
    assert.deepEqual([made.length, made[0].plays, made[0].paused, made[0].loop], [1, 1, true, true]);
    one.start();
    assert.deepEqual([made.length, made[0].plays], [1, 2]);
    one.stop();
    assert.deepEqual([made[0].paused, made[0].src], [true, '']);
    one.start();
    assert.equal(made.length, 2);
  } finally {
    globalThis.Audio = was;
  }
});

test('声音设备一直起不来：三秒后停下，说放不了', async () => {
  const r = rig();
  r.context.blocked = true;
  r.t.set(sheet(5000, lane('a', [0, 5000, 'm1', 0])));
  r.t.play();
  await r.pass(3500);
  assert.equal(r.t.state().playing, false);
  assert.ok(r.events.some(({ refused }) => refused));
});

test('录音比片段短：后面是静的，不算缺；音量只动那条轨的增益', async () => {
  const r = rig({ lengths: { m1: 2500 } });
  r.t.levels(new Map([['a', 0.5]]));
  r.t.set(sheet(8000, lane('a', [0, 8000, 'm1', 0]), lane('b', [0, 8000, 'm2', 0])));
  r.t.play();
  await r.pass(500);
  const k = r.zero(), made = r.log.length;
  const gains = [...r.out.keys()];
  assert.deepEqual(gains.map(({ gain }) => gain.value), [0.5, 1]);
  r.t.levels(new Map([['a', 0.5], ['b', 0]]));
  assert.deepEqual([gains.map(({ gain }) => gain.value), r.log.length], [[0.5, 0], made]);
  await r.pass(5000);
  same(r, 0, lane('a', [0, 2500, 'm1', 0]), 0, r.frame(), (c) => c + k);
  assert.deepEqual(r.t.state().gaps, []);
});

test('随便剪、挪、拖、循环、切版本：停手以后听到的就是谱上的', async () => {
  for (let seed = 1; seed <= 40; seed += 1) {
    const next = random(seed), int = (n) => Math.floor(next() * n);
    const make = () => sheet(20_000 + int(10_000), ...['a', 'b', 'c'].filter(() => next() < 0.8).map((key) => {
      const pieces = [];
      for (let at = int(3000); at < 28_000;) { const end = at + 100 + int(6000); pieces.push([at, end, `m${1 + int(4)}`, int(9000)]); at = end + (next() < 0.5 ? 0 : int(2000)); }
      return lane(key, ...pieces);
    }));
    const trim = (s) => ({ length: s.length, lanes: s.lanes.map((row) => ({ ...row, pieces: row.pieces.filter(({ start }) => start < s.length).map((one) => ({ ...one, end: Math.min(one.end, s.length) })) })) });
    const r = rig({ fault: () => ({ wait: int(150) }) });
    let now = trim(make()), loop = null;
    r.t.set(now);
    r.t.play(int(5000));
    for (let n = 0; n < 12; n += 1) {
      await r.pass(int(900));
      const what = int(5);
      if (what === 0) r.t.seek(int(15_000));
      if (what === 1) { const a = int(12_000); loop = next() < 0.5 ? null : [a, a + 300 + int(4000)]; r.t.loop(loop); }
      if (what === 2) { now = trim(make()); const by = int(2000) - 1000; r.t.set(now, (frame) => ({ at: Math.max(0, frame + by) })); }
      if (what === 3) { now = { ...now, lanes: now.lanes.map((row) => (next() < 0.5 ? row : { ...row, pieces: row.pieces.filter(() => next() < 0.8) })) }; r.t.set(now); }
      if (what === 4) r.t.play();
    }
    r.t.play();
    await r.pass(1500);
    if (!r.t.state().playing) continue;
    const a = r.frame(), p = r.t.state().at;
    await r.pass(3000);
    const b = r.t.state().playing ? r.frame() : a;
    const where = (c) => { const q = p + c - a; return loop && p < loop[1] && q >= loop[1] ? loop[0] + ((q - loop[0]) % (loop[1] - loop[0])) : q; };
    const rows = new Map(now.lanes.map((row) => [row.key, row]));
    // 每一行各听各的：把所有增益加起来，和所有行加起来比。
    for (let c = a; c < b; c += 1) {
      const heard = [...r.out.values()].map((one) => one[c] ?? 0).filter(Boolean).sort((x, y) => x - y), want = [...rows.values()].map((row) => due(row, where(c))).filter(Boolean).sort((x, y) => x - y);
      if (heard.join() !== want.join()) assert.fail(`种子 ${seed}，${c - a} 帧以后（谱上 ${where(c)}）：收到 ${heard}，该是 ${want}`);
    }
  }
});

test('在播放头这儿换了内容：那一行先滑到零、换过去再滑回来；接得上的、谱上本来的剪口不滑；别的行不碰', async () => {
  const a = lane('a', [0, 30_000, 'm1', 0]), b = lane('b', [0, 30_000, 'm2', 0]);
  const r = rig();
  r.t.set(sheet(30_000, a, b));
  r.t.play();
  await r.pass(3000);
  const [first, second] = [...r.out.keys()], ramps = [[], []];
  [first, second].forEach(({ gain }, n) => Object.assign(gain, { setValueAtTime: (value, at) => ramps[n].push([value, Math.round(at * RATE)]), linearRampToValueAtTime: (value, at) => ramps[n].push([value, Math.round(at * RATE)]) }));
  const stops = () => r.log.filter(([what, to]) => what === 'stop' && to === second).length;
  r.t.set(sheet(30_000, a, lane('b', [0, 20_000, 'm2', 0], [20_000, 30_000, 'm2', 25_000]))); // 离得还远
  await r.pass(100);
  assert.deepEqual(ramps, [[], []], '谱上的剪口');
  r.t.loop([0, 10_000]); // 重排了，可是接得上
  await r.pass(100);
  assert.deepEqual([ramps, stops() > 0], [[[], []], true]);
  r.t.set(sheet(30_000, a, lane('b', [0, 30_000, 'm2', 700]))); // 就在播放头这儿
  await r.pass(100);
  const [[high, from], [low, at], [back, to]] = ramps[1];
  assert.deepEqual([ramps[0], ramps[1].length, high, low, back, at - from, to - at], [[], 3, 1, 0, 1, 5, 5]);
  const heard = r.out.get(second), k = r.zero();
  assert.equal(heard[at - 1], sample('m2', at - 1 + k));
  assert.equal(heard[at], sample('m2', at + k + 700), '滑到零的那一帧正好换过去');
});

test('放着放着停下（听的那一处剪没了、按了暂停）：滑到零才停，不是当中断开；再放音量是原来的', async () => {
  const r = rig();
  r.t.set(sheet(30_000, lane('a', [0, 30_000, 'm1', 0])));
  r.t.play();
  await r.pass(1000);
  const [{ gain }] = r.out.keys(), c = r.frame();
  r.t.set(sheet(20_000, lane('a', [0, 20_000, 'm1', 0])), () => ({ at: 500, lost: true }));
  const [one] = r.sources;
  assert.deepEqual([gain.value, one.end > c, one.end <= c + 10, r.t.state().playing, r.t.state().at], [0, true, true, false, 500]);
  r.t.play();
  await r.pass(200);
  assert.equal(gain.value, 1);
});
