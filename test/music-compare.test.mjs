// 两版怎么对：只有 pair 一种答法。时间线上标的（spots）、助手读到的（comparedSaid）、切过去停在哪（carry）都从它来。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compared, comparedSaid, versionOf } from '../plugin/lib/music/compare.mjs';
import { sheetOf } from '../plugin/lib/music/sheet.mjs';
import { musicFormat } from '../plugin/lib/formats/music.mjs';
import { record } from '../plugin/lib/timeline/record.mjs';
import { piece } from './support/music-desk.mjs';
import { random } from './support/random.mjs';

const TRACKS = { 鼓: [[0, 40]], 琴: [[0, 40]], 弦: [[8, 32]] };
/** 一步接一步做出来的一版。 */
function song(...actions) {
  const edits = [];
  for (const [n, action] of actions.entries()) edits.push(record(piece({ length: 40, tracks: TRACKS, edits }).plan, action, `s${n}`, edits));
  return piece({ length: 40, tracks: TRACKS, edits }).documents;
}
const levelled = (docs, key, set) => new Map([...docs, [`tracks/${key}`, { ...docs.get(`tracks/${key}`), ...set }]]);
const between = (a, b) => compared(versionOf(a), versionOf(b));
const said = (a, b) => comparedSaid(versionOf(a), versionOf(b));
const bare = ({ spots }) => spots.map(({ kind, tracks, was, now }) => [kind, tracks ?? null, was, now]);

test('只挪了一段：说挪了，不说没了又多了；时间、几条轨两种挪都是', () => {
  const lane = song({ do: 'move', time: [8, 12], tracks: ['鼓'], to: 20 });
  // 鼓原来在 [20,24) 的被盖掉了，那是真没了。
  assert.deepEqual(bare(between(song(), lane)), [['moved', ['鼓'], [8, 12], [20, 24]], ['gone', ['鼓'], [20, 24], null]]);
  const time = song({ do: 'move', time: [4, 8], to: 20 });
  assert.deepEqual(bare(between(song(), time)), [['moved', null, [4, 8], [16, 20]]]);
  assert.deepEqual(bare(between(time, song())), [['moved', null, [16, 20], [4, 8]]]);
  assert.deepEqual(said(song(), time).changes.map(({ say }) => say), ['全部轨第 2 小节挪到第 5 小节']);
});

test('前面剪两拍：说没了两拍，后面跟着往前的不算挪；倒过来比是多了', () => {
  const cut = song({ do: 'cut', time: [0, 2] });
  assert.deepEqual(bare(between(song(), cut)), [['gone', null, [0, 2], null]]);
  assert.deepEqual(bare(between(cut, song())), [['more', null, null, [0, 2]]]);
  assert.equal(said(song(), cut).changes[0].say, '全部轨第 1 小节第 1–2 拍没了');
});

test('几条轨同一段剪掉合成一处；一条轨上剪的说出是哪条', () => {
  const cut = song({ do: 'cut', time: [12, 16], tracks: ['鼓', '琴'] });
  assert.deepEqual(bare(between(song(), cut)), [['gone', ['鼓', '琴'], [12, 16], null]]);
  assert.equal(said(song(), cut).changes[0].say, '「鼓」「琴」第 4 小节没了');
});

test('只改音量、静音：时间线上一段都不标，助手听得出哪条轨、变成原来的几成', () => {
  const quiet = levelled(levelled(song(), '鼓', { gain: 0.6 }), '琴', { mute: true }), one = between(song(), quiet);
  assert.deepEqual(one.spots, []);
  assert.deepEqual(said(song(), quiet), { changes: [], levels: [{ track: '鼓', say: '「鼓」音量从原来的 100% 变成 60%' }, { track: '琴', say: '「琴」静音了' }] });
  const { changes, levels } = musicFormat.compareForAgent(song(), quiet);
  assert.deepEqual([changes, levels.length], [[], 2]);
});

test('哪一样变了只在比的时候答一次：倍率舍过以后一样、增益不一样的也算音量', () => {
  const drum = (set) => levelled(song(), '鼓', { level: 4, gain: 4, ...set }), what = (a, b) => between(a, b).levels.map((one) => one.what);
  assert.deepEqual(what(drum({ gain: 4.000001 }), drum({})), [['gain']]);
  assert.deepEqual(what(drum({}), drum({ mute: true })), [['mute']]);
  assert.deepEqual(what(drum({}), drum({ gain: 2, mute: true })), [['gain', 'mute']]);
});

test('两个倍数舍成同一个百分数：说差不到 1%，不说「从 100% 变成 100%」', () => {
  const drum = (set) => levelled(song(), '鼓', { level: 4, gain: 4, ...set }), says = (a, b) => said(a, b).levels.map(({ say }) => say);
  assert.deepEqual(says(drum({ gain: 4.000001 }), drum({})), ['「鼓」音量差不到 1%']);
  assert.deepEqual(says(drum({ gain: 2.4 }), drum({ gain: 2.401, mute: true })), ['「鼓」音量差不到 1%，静音了']);
  assert.deepEqual(says(drum({}), drum({ gain: 2.4 })), ['「鼓」音量从原来的 100% 变成 60%']);
});

test('切过去停在哪：有对应的和照帧搬的逐帧一样，剪掉了的是没有，不给邻近的', () => {
  const next = random(5);
  for (let round = 0; round < 60; round += 1) {
    const actions = Array.from({ length: 1 + next.int(3) }, () => {
      const from = next.int(20), long = 1 + next.int(8);
      return next.int(2) ? { do: 'cut', time: [from, from + long], ...(next.int(3) ? {} : { tracks: ['鼓'] }) } : { do: 'move', time: [from, from + long], to: 0 };
    }).filter(({ do: what, time }) => what === 'cut' || time[0] > 0);
    const docs = (() => { try { return song(...actions); } catch { return song({ do: 'cut', time: [3, 5] }); } })();
    for (const [a, b] of [[versionOf(song()), versionOf(docs)], [versionOf(docs), versionOf(song())]]) {
      const { carry } = compared(a, b), [from, to] = [a, b].map(({ t, plan }) => sheetOf(t, plan, 8000));
      for (let k = 0; k < 40; k += 1) {
        const frame = next.int(from.length), there = carry(from.timeAt(frame)), known = to.now(from.then(frame));
        assert.equal(there === null ? 'lost' : to.frameAt(there), known.lost ? 'lost' : known.at, `第 ${round} 串第 ${frame} 帧`);
      }
    }
  }
});

test('没了的在新版里留在哪：时间还在的是空出来的那一段，时间也没了的是合上的那一处，照旧版往后头一处还在的', () => {
  const left = (a, b) => between(a, b).spots.filter(({ kind }) => kind === 'gone').map((spot) => spot.left);
  assert.deepEqual(left(song(), song({ do: 'cut', time: [12, 16], tracks: ['鼓'] })), [[[12, 16]]]);
  assert.deepEqual(left(song(), song({ do: 'cut', time: [12, 16] })), [[[12, 12]]]);
  assert.deepEqual(left(song(), song({ do: 'cut', time: [36, 40] })), [[[36, 36]]]);
  // 先在鼓上剪 12–16，再把大家的 14–20 剪掉：鼓的那一段只剩两拍的空，后头合上。
  const both = song({ do: 'cut', time: [12, 16], tracks: ['鼓'] }, { do: 'cut', time: [14, 20] });
  assert.deepEqual(between(song(), both).spots.map(({ tracks, left: at }) => [tracks ?? null, at]), [[['鼓'], [[12, 14]]], [null, [[14, 14]]]]);
  const moved = song({ do: 'move', time: [4, 8], to: 20 });
  assert.deepEqual(left(moved, song({ do: 'move', time: [4, 8], to: 20 }, { do: 'cut', time: [2, 4] })), [[[2, 2]]]);
  for (const spot of between(song(), moved).spots) assert.equal('left' in spot, false);
});

test('换过原件的工程：对不上的不说没了、多了，照实说有对不上的', () => {
  const other = new Map(song()); other.set('timeline', { ...other.get('timeline'), src: 'b'.repeat(64) });
  const one = between(song(), other);
  assert.deepEqual([one.spots, one.levels, one.unsure, one.carry(3)], [[], [], true, null]);
  assert.match(said(song(), other).unsure, /对不上/);
});
