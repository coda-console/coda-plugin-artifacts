// 音乐看旧版时和现在比（vendor/…/music-editor/src/old-version.ts）：公用的版本控制器是真的，两版差在哪是真的（宿主的 code.compared）；外框、历史、走带是替身。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { project } from '../plugin/lib/timeline/plan.mjs';
import { record } from '../plugin/lib/timeline/record.mjs';
import { editorSource } from './support/editor.mjs';
import { code, piece } from './support/music-desk.mjs';

const load = editorSource();
const { connectVersions } = await load('music-editor/src/old-version');
const { placed } = await load('music-editor/src/marks');
const { newLayout, NOWHERE } = await load('music-editor/src/layout');

const TRACKS = { 鼓: [[0, 40]], 琴: [[0, 40]], 弦: [[8, 32]] };
/** 一步接一步做出来的一版。 */
function song(...actions) {
  const edits = [];
  for (const [n, action] of actions.entries()) edits.push(record(piece({ length: 40, tracks: TRACKS, edits }).plan, action, `s${n}`, edits));
  return piece({ length: 40, tracks: TRACKS, edits }).documents;
}
const quieter = (docs) => new Map([...docs, ['tracks/鼓', { ...docs.get('tracks/鼓'), gain: 0.5 }]]);
const hushed = (docs) => new Map([...docs, ['tracks/鼓', { ...docs.get('tracks/鼓'), mute: true }]]);
const planOf = (docs) => project(code.index(docs), [...docs].flatMap(([path, one]) => (path.startsWith('edits/') ? [one] : [])));
const settle = () => new Promise((done) => setImmediate(done));

/** 几版，最后一版是现在的。 */
async function opened(t, ...all) {
  const heard = [], said = [], listeners = new Set(), state = { review: null, seen: 0 };
  let now = all.at(-1);
  const docs = (n) => (n === undefined ? now : all[n - 1]);
  const versions = connectVersions({
    chrome: { review: (bar) => { state.review = bar; }, versions() {}, state: { get: () => ({ layer: null }), subscribe: () => () => {} } },
    history: { list: async () => ({ versions: all.map((_, i) => ({ n: i + 1, first: '2027-01-02T10:00:00Z', at: '2027-01-02T10:00:00Z', author: { kind: 'agent', id: 'agent:s', name: '助手' } })).reverse(), canRestore: true }), onChange: () => () => {} },
    tracks: { code, documents: docs, plan: (n) => planOf(docs(n)), hear: (n) => heard.push(n), onChange: (run) => { listeners.add(run); return () => listeners.delete(run); } },
    changed() {}, all: () => { state.seen += 1; }, entered() {}, notify: (text) => said.push(text),
  });
  t.after(() => versions.stop());
  await settle();
  return { versions, heard, said, state, change(next) { now = next; for (const run of [...listeners]) run({}); } };
}
const marks = (versions) => versions.marks().map(({ look, targets }) => [look, ...targets.map(({ track, now }) => `${track ?? '全部'} ${now.join('–')}`)]);

const CUT = { do: 'cut', time: [32, 36] };
const LATER = [{ do: 'cut', time: [4, 8] }, { do: 'cut', time: [16, 20], tracks: ['琴'] }, { do: 'move', time: [8, 12], tracks: ['鼓'], to: 24 }];

test('和现在比：旧的一边标没了的、挪走的，现在的一边标多了的、挪来的和没了的那道缝；画和声音一起换', async (t) => {
  const { versions, heard, state } = await opened(t, song(CUT), song(...LATER));
  await versions.again(1);
  assert.equal(state.review.compare.on, false);
  assert.equal(state.review.compare.disabled, false);
  assert.equal(typeof state.review.restore, 'function');
  assert.deepEqual([versions.comparing(), versions.marks()], [null, []], '没开时什么都不标');
  state.review.compare.toggle();
  assert.equal(state.seen, 1, '看整首');
  assert.deepEqual(versions.comparing(), { text: '没了 3 段　挪了 1 段　多了 1 段', label: '听现在的' });
  assert.deepEqual(marks(versions), [['gone', '全部 4–8'], ['gone', '琴 20–24'], ['gone', '鼓 28–32'], ['moved', '鼓 12–16']]);
  assert.deepEqual([versions.n(), heard.at(-1)], [1, 1]);
  versions.flip();
  assert.deepEqual([versions.past(), versions.n(), versions.viewing(), heard.at(-1)], [null, null, true, null]);
  assert.deepEqual(versions.comparing(), { text: '没了 3 段　挪了 1 段　多了 1 段', label: '听旧的' });
  assert.deepEqual(marks(versions), [['gone', '全部 4–4'], ['gone', '琴 16–20'], ['gone', '鼓 24–28'], ['more', '全部 28–32'], ['moved', '鼓 24–28']]);
  versions.flip();
  assert.deepEqual([versions.past().n, heard], [1, [1, null, 1]]);
});

test('切到现在的以后：关掉比较、翻到别的一版都回到旧的；看现在的是直接留在现在，不绕回旧的再来', async (t) => {
  const { versions, heard, state } = await opened(t, song(), song(CUT), song(...LATER));
  await versions.again(2);
  state.review.compare.toggle();
  versions.flip();
  state.review.compare.toggle();
  assert.deepEqual([versions.past().n, versions.marks(), heard], [2, [], [2, null, 2]]);
  state.review.compare.toggle();
  versions.flip();
  state.review.prev();
  await settle();
  assert.deepEqual([versions.past().n, versions.comparing().label, heard.at(-1)], [1, '听现在的', 1]);
  versions.flip();
  const { length } = heard;
  versions.leave();
  assert.deepEqual([versions.viewing(), heard.slice(length)], [false, [null]]);
});

test('只改了音量：比得了，说几条轨，一段都不标；和现在一样的没得比；正比着时助手改了，跟着重算', async (t) => {
  const { versions, state, change } = await opened(t, song(CUT), song(), quieter(song()));
  await versions.again(2);
  assert.equal(state.review.compare.disabled, false);
  state.review.compare.toggle();
  assert.deepEqual([versions.comparing().text, versions.marks()], ['1 条轨的音量改过', []]);
  change(song());
  assert.deepEqual([versions.comparing().text, versions.marks()], ['和现在一样', []]);
  change(quieter(song(CUT)));
  assert.deepEqual([versions.comparing().text, marks(versions)], ['没了 1 段　1 条轨的音量改过', [['gone', '全部 32–36']]]);
  change(hushed(song()));
  assert.equal(versions.comparing().text, '1 条轨的静音改过');
  change(quieter(hushed(song())));
  assert.equal(versions.comparing().text, '1 条轨的音量、静音改过');
});

test('倍率舍到六位一样、增益不一样的：照样说是音量改过', async (t) => {
  const loud = (gain) => new Map([...song(), ['tracks/鼓', { ...song().get('tracks/鼓'), level: 4, gain }]]);
  assert.equal(code.timesOf(loud(4.000001).get('tracks/鼓')), code.timesOf(loud(4).get('tracks/鼓')));
  const { versions, state } = await opened(t, loud(4.000001), loud(4));
  await versions.again(1);
  state.review.compare.toggle();
  assert.equal(versions.comparing().text, '1 条轨的音量改过');
});

test('换过原件、对不上的：不说一样，照实说有对不上的', async (t) => {
  const other = new Map(song()); other.set('timeline', { ...other.get('timeline'), src: 'b'.repeat(64) });
  const { versions, state } = await opened(t, song(), other);
  await versions.again(1);
  state.review.compare.toggle();
  assert.deepEqual([versions.comparing().text, versions.marks()], ['音乐换过，有对不上的', []]);
});

test('标记照轨分块；时间也没了的是一道看得见的缝，在开头的也整道露着', () => {
  const { score } = piece({ length: 40, tracks: TRACKS }), screen = { w: 900, h: 800, touch: false }, layout = newLayout(score, screen, newLayout(score, screen, NOWHERE).all());
  const all = placed(layout, { look: 'gone', targets: [{ now: [4, 8] }] });
  assert.deepEqual(all.map(({ y, h }) => [y, h]), [0, 1, 2].map((n) => [layout.y(n), layout.lane]));
  for (const at of [0, 20, 40]) {
    const seam = placed(layout, { look: 'gone', targets: [{ track: '琴', now: [at, at] }] });
    assert.deepEqual(seam.map((box) => layout.clip(box)?.w), [4], `第 ${at} 拍`);
  }
  assert.equal(placed(layout, { look: 'sel', targets: [{ now: [4, 8] }] }).length, 1, '圈着的照旧是一整块');
});
