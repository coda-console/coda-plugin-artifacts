// 「请助手做」音乐的一个词眼下出不出（lib/music/useful.mjs 的 asksOn）：拼一份编排，波形是写好的，一条线一条线地量。
// 出了以后助手做得成不成，在 music-asks.test.mjs。
import assert from 'node:assert/strict';
import test from 'node:test';
import { SAY } from '../plugin/lib/music/daw.mjs';
import { record } from '../plugin/lib/timeline/record.mjs';
import { ASKED } from './support/music-asked.mjs';
import { code, piece } from './support/music-desk.mjs';

const SRC = 'a'.repeat(64);
/** 每分钟 120 拍、四拍一小节：一小节两秒。从第几小节到第几小节放着，录音从头录到尾、对着放。 */
const bars = (...spans) => spans.map(([from, to, more = {}]) => [from * 4, to * 4, { in: from * 2, out: to * 2, ...more }]);
const seconds = (...spans) => spans.map(([from, to, more = {}]) => [from, to, { in: from, out: to, ...more }]);
/** 一段波形：到处都响，`still` 的几截（秒）没声。 */
const wave = (...still) => { const tops = new Float32Array(20_000).fill(0.5); for (const [from, to] of still) tops.fill(0, Math.round(from * 100), Math.round(to * 100)); return tops; };
const LOUD = wave();
/** `shape`：piece 的那几样；`levels`：轨上另写的；`waves`：录音 → 波形，没写的都响，写 null 是没到。 */
function on(shape, { more = {}, waves = {}, dead = [] } = {}) {
  const made = piece(shape);
  for (const [key, given] of Object.entries(more)) Object.assign(made.documents.get(`tracks/${key}`), given);
  return Object.assign(made, { asks: code.asksOn({ documents: made.documents, plan: made.plan, tops: (media) => (Object.hasOwn(waves, media) ? waves[media] : LOUD), dead: (media) => dead.includes(media) }) });
}
const track = (...tracks) => ({ src: SRC, tracks });
const span = (start, end, key, clip) => ({ src: SRC, parts: [{ time: { start, end }, ...(key ? { track: key, clip } : {}) }] });
const shown = ({ asks }, ...places) => ASKED.filter((id) => asks.useful(id, places));
const has = (made, id, ...places) => made.asks.useful(id, places);
const pair = (length, a, b = a) => ({ length: length * 4, tracks: { a: bars(...a), b: bars(...b) } });
const HALF = pair(30, [[0, 10], [10, 20], [20, 30]]);

test('几条都响、长过四十秒、认得出两处段界：除了「去掉空白」都出；认不得的词不出', () => {
  const made = on(HALF);
  assert.deepEqual(shown(made), ['dials', 'length.half', 'length.pick', 'level.voice', 'check.clip', 'check.jump']);
  assert.equal(has(made, '没有这个词'), false);
  assert.equal(has(made, 'constructor'), false);
});

test('剪到半分钟：不到四十秒、段界不到两处的不出；段界认标记，也认一起换片段的小节线', () => {
  const half = (shape, more) => has(on(shape, more), 'length.half');
  assert.equal(half(pair(20, [[0, 7], [7, 14], [14, 20]])), false, '正好四十秒');
  assert.equal(half(pair(21, [[0, 7], [7, 14], [14, 21]])), true);
  assert.equal(half(pair(30, [[0, 30]])), false, '一个长片段、没有标记');
  assert.equal(half({ ...pair(30, [[0, 30]]), marks: [[40, '主歌']] }), false, '只有一处');
  assert.equal(half({ ...pair(30, [[0, 30]]), marks: [[40, '主歌'], [80, '副歌']] }), true);
  assert.equal(half({ ...pair(30, [[0, 30]]), marks: [[0, '开头'], [40, '主歌'], [120, '结尾']] }), false, '开头结尾的不算');
  assert.equal(half({ ...pair(30, [[0, 10], [10, 30]]), marks: [[40, '主歌']] }), false, '标记和换片段在同一处，只算一处');
  assert.equal(half(pair(30, [[0, 10], [10, 20], [20, 30]], [[0, 30]])), false, '两条里只有一条在换，没有过半');
  assert.equal(half({ length: 120, tracks: { a: bars([0, 10], [10, 20], [20, 30]), b: bars([0, 10], [10, 20], [20, 30]), c: bars([0, 30]) } }), true, '三条里两条在换');
  assert.equal(half(pair(30, [[0, 10.25], [10.25, 20.25], [20.25, 30]])), false, '不在小节线上');
  assert.equal(half(HALF, { more: { a: { level: 0 }, b: { level: 0 } } }), false, '全静音着');
  const long = pair(30, [[0, 30]]), { plan } = piece(long), cuts = [[40, 44], [84, 88]].reduce((done, time, n) => [...done, record(piece({ ...long, edits: done }).plan, { do: 'cut', time }, `c${n}`, done)], []);
  assert.equal(plan.length, 120);
  assert.equal(half({ ...long, edits: cuts }), false, '同一个片段剪过又接上的，不算换了一段');
  const loop = { loop: [0, 20], in: 0, out: 20 };
  assert.equal(half(pair(30, [[0, 30, loop]])), false, '循环一遍一遍的也不算');
});

test('去掉空白：全部轨都没声、够一小节才出；差一条还在响、波形没到、放不出来、全静音着的都不出', () => {
  const gaps = (shape, more) => has(on(shape, more), 'length.gaps');
  assert.equal(gaps(pair(16, [[0, 8], [9, 16]])), true, '正好一小节');
  assert.equal(gaps(pair(16, [[0, 8], [8.5, 16]])), false, '半小节');
  assert.equal(gaps(pair(16, [[0, 8], [9, 16]], [[0, 16]])), false, '另一条在响');
  assert.equal(gaps(pair(16, [[0, 16]]), { waves: { m1: wave([8, 10.1]) } }), true, '录音里自己空着的');
  assert.equal(gaps(pair(16, [[0, 16]]), { waves: { m1: wave([8, 9]) } }), false);
  assert.equal(gaps({ length: 64, tracks: { a: bars([0, 8], [12, 16]), b: bars([0, 8, { media: 'late' }]) } }, { waves: { late: null } }), false, '还有一段波形没到');
  assert.equal(gaps({ length: 64, tracks: { a: bars([0, 8], [12, 16]), b: bars([0, 16, { media: 'lost' }]) } }, { dead: ['lost'], waves: { lost: wave([0, 200]) } }), false, '放不出来的那条当有声');
  assert.equal(gaps({ length: 64, tracks: { a: bars([0, 8], [12, 16]), b: bars([0, 16]) } }, { more: { b: { level: 0 } } }), true, '响着的那条静音了');
  assert.equal(gaps(pair(16, [[0, 8]]), { more: { a: { level: 0 }, b: { level: 0 } } }), false);
  const second = (to) => ({ unit: 's', length: 30, meter: [], tracks: { a: seconds([0, 10], [to, 30]), b: seconds([0, 10], [to, 30]) } });
  assert.deepEqual([gaps(second(12)), gaps(second(11.5))], [true, false], '没有拍子的，两秒算一小节');
});

test('剪法给几个我挑：前两个词有一个用得上就出', () => {
  assert.deepEqual([HALF, pair(16, [[0, 8], [12, 16]]), pair(16, [[0, 16]])].map((one) => has(on(one), 'length.pick')), [true, true, false]);
});

test('人声突出来、给我几颗旋钮：看放得出声的有几条、音量调不调得了', () => {
  const both = (tracks, more) => { const made = on({ length: 64, tracks }, { more }); return [has(made, 'level.voice'), has(made, 'dials')]; }, full = bars([0, 16]);
  assert.deepEqual(both({ a: full, b: full }), [true, true]);
  assert.deepEqual(both({ a: full, b: full }, { b: { level: 0 } }), [false, false], '静音着的不算');
  assert.deepEqual(both({ a: full, b: [] }), [false, false], '空着的不算');
  // 改不了音量的那条只少一颗旋钮，别的照样压得下去；都改不了就都不出。
  const fixed = { lacks: [SAY.volumeMoves] };
  assert.deepEqual(both({ a: full, b: full }, { b: fixed }), [true, false]);
  assert.deepEqual(both({ a: full, b: full }, { a: fixed, b: fixed }), [false, false]);
  const notes = full.map(([from, to, { in: _, out: __, ...more }]) => [from, to, { ...more, media: undefined, notes: 4 }]);
  assert.deepEqual(both({ a: full, b: notes }), [false, false], '音符轨放不出声');
});

test('三处毛病：那处放得出声才说爆音，超过八秒才说忽大忽小；几条轨一起响只算一遍', () => {
  const made = on(pair(16, [[0, 8]]));
  const words = (...places) => shown(made, ...places).filter((id) => ['check.clip', 'check.jump'].includes(id));
  assert.deepEqual(words(), ['check.clip', 'check.jump']);
  assert.deepEqual(words(span(0, 16)), ['check.clip'], '正好八秒，两条一起响也还是八秒');
  assert.deepEqual(words(span(0, 17)), ['check.clip', 'check.jump']);
  assert.deepEqual(words(span(0, 8), span(16, 24)), ['check.clip'], '几处加起来');
  assert.deepEqual(words(span(0, 9), span(16, 25)), ['check.clip', 'check.jump']);
  assert.deepEqual(words(span(40, 60)), [], '那儿什么都没有');
  assert.deepEqual(words(track('a')), ['check.clip', 'check.jump']);
});

test('单条录音「空得太久」：中间两秒、开头一秒、结尾三秒，差一点都不出；圈着的只看那一段', () => {
  const empty = (still, ...places) => has(on({ single: true, unit: 's', length: 30, meter: [], tracks: { t1: seconds([0, 30]) } }, { waves: { m1: still && wave(still) } }), 'check.empty', ...places);
  assert.deepEqual([[10, 12.1], [10, 11.8], [0, 1.1], [0, 0.8], [26.8, 30], [27.3, 30]].map((one) => empty(one)), [true, false, true, false, true, false]);
  assert.equal(empty(null), false, '波形没到');
  assert.deepEqual([empty([10, 14], span(5, 12.2, 't1', 't1-1')), empty([10, 14], span(5, 11, 't1', 't1-1')), empty([10, 14], span(20, 28, 't1', 't1-1'))], [true, false, false]);
});

test('哪一类、外面一圈：时间往外是它在的那几条轨，轨往外是整首；单条录音只有一段和整条', () => {
  const made = on({ length: 64, tracks: { a: bars([0, 16]), b: bars([0, 16]), c: bars([0, 16]) } }), { asks } = made;
  const out = (...places) => { const got = asks.outer(places); return got && ('whole' in got ? 'whole' : got.tracks); };
  assert.deepEqual([asks.kindOf([]), asks.kindOf([track('a')]), asks.kindOf([track('a'), track('b')]), asks.kindOf([span(0, 4)]), asks.kindOf([track('a'), span(0, 4)])], ['whole', 'track', 'track', 'time', 'time']);
  assert.equal(out(), null);
  assert.equal(out(track('a')), 'whole');
  assert.equal(out(span(0, 4)), 'whole', '不说是哪条轨的，就是全部轨');
  assert.deepEqual(out(span(0, 4, 'b', 'b-1')), ['b']);
  assert.deepEqual(out(span(0, 4, 'b', 'b-1'), span(8, 12, 'a', 'a-1')).toSorted(), ['a', 'b']);
  assert.equal(out(span(0, 4, 'a', 'a-1'), span(0, 4, 'b', 'b-1'), span(0, 4, 'c', 'c-1')), 'whole', '盖着全部轨');
  const one = on({ single: true, unit: 's', length: 30, meter: [], tracks: { t1: seconds([0, 30]) } }).asks;
  assert.deepEqual([one.kindOf([]), one.kindOf([span(2, 6, 't1', 't1-1')])], ['recording', 'recording']);
  assert.deepEqual([one.outer([]), one.outer([span(2, 6, 't1', 't1-1')]), one.outer([track('t1')])], [null, { whole: true }, null]);
});
