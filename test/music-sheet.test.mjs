// 编排 → 放音的谱（lib/music/sheet.mjs）：剪口不多一帧不少一帧，几条轨一起剪、挪以后仍逐帧对齐。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rateOf, sheetOf } from '../plugin/lib/music/sheet.mjs';
import { project } from '../plugin/lib/timeline/plan.mjs';
import { record } from '../plugin/lib/timeline/record.mjs';
import { random } from './support/random.mjs';

const RATE = 44100;
const clip = (key, track, at, more = {}) => ({ key, track, at, media: `录${key}`, in: 0, out: at[1] - at[0], ...more });
const song = (clips, more = {}) => ({ src: '甲', unit: 's', length: 10, tempo: [], tracks: [...new Set(clips.map(({ track }) => track))].map((key) => ({ key, name: key })), clips, ...more });
const after = (t, ...acts) => acts.reduce((edits, now, n) => [...edits, record(project(t, edits), now, `e${n}`, edits)], []);
/** 谱上第 f 帧，这一行放的是录音的第几帧。 */
const reads = (sheet, key, f) => sheet.lanes.filter((one) => one.key === key).flatMap(({ pieces }) => pieces).filter((one) => one.start <= f && f < one.end).map((one) => one.from + f - one.start)[0] ?? null;

test('没改过的单条录音：从头到尾一截，第几帧就是录音的第几帧', () => {
  const t = song([clip('a', '轨', [0, 10])]), sheet = sheetOf(t, project(t, []), RATE);
  assert.deepEqual(sheet.lanes, [{ key: '轨', track: '轨', pieces: [{ start: 0, end: 441000, media: '录a', from: 0 }] }]);
  assert.deepEqual([sheet.length, sheet.lacks], [441000, []]);
});

test('全轨剪 [2, 3)：右边接在左边后面，正好从录音的第 3 秒起；总长少一秒', () => {
  const t = song([clip('a', '轨', [0, 10])]), sheet = sheetOf(t, project(t, after(t, { do: 'cut', time: [2, 3] })), RATE);
  assert.deepEqual(sheet.lanes[0].pieces, [{ start: 0, end: 88200, media: '录a', from: 0 }, { start: 88200, end: 396900, media: '录a', from: 132300 }]);
  assert.equal(sheet.length, 396900);
});

test('剪在半帧上、几条轨的片段各从零碎的地方起：剪完以后，每条轨每一帧放的还是原来那一刻的那一帧', () => {
  const t = song([clip('a', '甲', [0, 10]), clip('b', '乙', [1.234567, 9.87654]), clip('c', '丙', [3.333333, 10], { in: 0.777777 })]);
  const plain = sheetOf(t, project(t, []), RATE), cut = sheetOf(t, project(t, after(t, { do: 'cut', time: [1.00001, 2.299993] }, { do: 'move', time: [3.1, 4.20001], to: 6.000017 })), RATE);
  for (let f = 0; f < cut.length; f += 97) for (const key of ['甲', '乙', '丙']) assert.equal(reads(cut, key, f), reads(plain, key, cut.then(f)), `${key} 第 ${f} 帧`);
});

test('变速处按拍剪：一样逐帧对齐；拍和帧来回换得回来', () => {
  const t = song([clip('a', '甲', [0, 32]), clip('b', '乙', [3.3, 30.1])], { unit: 'b', length: 32, tempo: [[0, 97, 'line'], [8, 141.3, 'hold'], [20, 60, 'hold']] });
  const plain = sheetOf(t, project(t, []), 48000), cut = sheetOf(t, project(t, after(t, { do: 'cut', time: [6.1, 9.77] })), 48000);
  for (let f = 0; f < cut.length; f += 1009) for (const key of ['甲', '乙']) assert.equal(reads(cut, key, f), reads(plain, key, cut.then(f)));
  for (const x of [0, 1.5, 6.09, 6.1, 12.345678, 28]) assert.equal(cut.frameAt(cut.timeAt(cut.frameAt(x))), cut.frameAt(x));
  assert.deepEqual([cut.timeAt(cut.length), cut.frameAt(1e9)], [28.33, cut.length]);
});

test('循环：每一遍接着上一遍，从录音的循环头再起；叠着的分两行一起响；停用的不响', () => {
  const t = song([clip('a', '轨', [1, 9], { in: 0.5, out: 3, loop: [1, 3] }), clip('b', '轨', [2, 4]), clip('c', '轨', [5, 6], { level: 0 })]);
  const { lanes } = sheetOf(t, project(t, []), 1000);
  assert.deepEqual(lanes, [
    { key: '轨', track: '轨', pieces: [{ start: 1000, end: 3500, media: '录a', from: 500 }, { start: 3500, end: 5500, media: '录a', from: 1000 }, { start: 5500, end: 7500, media: '录a', from: 1000 }, { start: 7500, end: 9000, media: '录a', from: 1000 }] },
    { key: '轨#2', track: '轨', pieces: [{ start: 2000, end: 4000, media: '录b', from: 0 }] },
  ]);
});

test('音符、拉伸过的放不出来：说得出哪条轨、现在的哪一段、为什么', () => {
  const t = song([clip('a', '轨', [0, 4], { media: undefined }), clip('b', '轨', [4, 8], { stretch: 1.5 })]);
  const { lanes, lacks } = sheetOf(t, project(t, after(t, { do: 'cut', time: [1, 2] })), RATE);
  assert.deepEqual(lanes, []);
  assert.deepEqual(lacks.map(({ track, clip: key, span }) => [track, key, span]), [['轨', 'a', [0, 1]], ['轨', 'a', [1, 3]], ['轨', 'b', [3, 7]]]);
  for (const { say } of lacks) assert.match(say, /录音/);
});

test('播放头跟着走：剪了前面往前移，落在剪掉的里头落到后面头一处，标上没了', () => {
  const t = song([clip('a', '轨', [0, 10])]), old = sheetOf(t, project(t, []), 1000), now = sheetOf(t, project(t, after(t, { do: 'cut', time: [2, 3] })), 1000);
  assert.deepEqual([1999, 3000, 2500, 9999].map((f) => now.now(old.then(f))), [{ at: 1999 }, { at: 2000 }, { at: 2000, lost: true }, { at: 8999 }]);
  const tail = sheetOf(t, project(t, after(t, { do: 'cut', time: [8, 10] })), 1000);
  assert.deepEqual(tail.now(old.then(9000)), { at: 8000, lost: true });
});

test('采样率：用得最多的，一样多取高的；没写的、离谱的不算', () => {
  assert.equal(rateOf({ a: { rate: 48000 }, b: { rate: 44100 }, c: { rate: 44100 } }), 44100);
  assert.equal(rateOf({ a: { rate: 48000 }, b: { rate: 44100 } }), 48000);
  assert.equal(rateOf({ a: {}, b: { rate: 768000 } }), 44100);
});

test('随机：剪、挪多少步，留下来的每一帧放的都是原来那一刻的那一帧', () => {
  for (let seed = 1; seed <= 120; seed += 1) {
    const r = random(seed), unit = r.int(2) ? 's' : 'b', six = (x) => Math.round(x * 1e6) / 1e6;
    const t = song(['甲', '乙', '丙'].flatMap((track) => [0, 1].map((n) => {
      const a = six(n * 10 + r.next() * 4), b = six(a + 1 + r.next() * 5);
      return clip(`${track}${n}`, track, [a, b], { in: r.next() * 2, out: 90, ...(r.int(3) ? {} : { loop: [0.3, 2.5 + r.next()] }) });
    })), { unit, length: 20, tempo: unit === 'b' ? [[0, 60 + r.next() * 100, 'line'], [9.5, 130, 'hold']] : [] });
    const plain = sheetOf(t, project(t, []), RATE);
    let edits = [];
    for (let n = 0; n < 5; n += 1) {
      const plan = project(t, edits), a = six(r.next() * (plan.length - 1)), b = six(a + 0.01 + r.next());
      if (plan.length < 3 || b > plan.length) continue;
      const one = record(plan, r.int(2) ? { do: 'cut', time: [a, b] } : { do: 'move', time: [a, b], to: six(r.next() * plan.length) }, `e${n}`, edits);
      if (one) edits = [...edits, one];
    }
    const sheet = sheetOf(t, project(t, edits), RATE);
    for (let n = 0; n < 60; n += 1) {
      const f = r.int(sheet.length);
      for (const key of ['甲', '乙', '丙']) assert.equal(reads(sheet, key, f), reads(plain, key, sheet.then(f)), `种子 ${seed}：${key} 第 ${f} 帧`);
    }
    for (const { pieces } of sheet.lanes) for (const [n, one] of pieces.entries()) assert.ok(one.start < one.end && (n === 0 || pieces[n - 1].end <= one.start), `种子 ${seed}：叠着了`);
  }
});
