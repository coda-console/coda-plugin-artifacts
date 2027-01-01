// 一个动作收不收、怎么记（music/edit.mjs）：记在原件的拍上，次序号和当场盖掉的自己写；写得不对的整步不收。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, MOST_EDIT } from '../plugin/lib/music/edit.mjs';
import { index, read } from '../plugin/lib/music/read.mjs';
import { project as replayed } from '../plugin/lib/timeline/plan.mjs';
import { held, record } from '../plugin/lib/timeline/record.mjs';
import { audio, clip, daw, lane, project, room, track, warps, wav } from './fixtures/music/make.mjs';
import { song } from './fixtures/music/songs.mjs';
import { random } from './support/random.mjs';

const here = room();
test.after(() => here.done());
const PACK = { 'audio/a.wav': wav({ frames: 800, rate: 8000 }) };
const loop = warps(audio('audio/a.wav', 40, { rate: 8000 }), [[0, 0], [64, 32]]);
const at = (time, duration, more = {}) => clip({ time, duration, contentTimeUnit: 'beats', ...more }, loop);
const open = async (xml) => (await read(here.put(daw(xml, PACK)), 'dawproject')).documents;
/** 鼓 [0,8) [12,20)，琴 [4,16)，空着一条。 */
const band = () => open(project({ tracks: ['鼓', '琴', '空'].map((name, n) => track({ id: `t${n}`, name })).join(''), lanes: lane('t0', at(0, 8) + at(12, 8)) + lane('t1', at(4, 12)) }));

const editsIn = (documents) => [...documents].flatMap(([path, one]) => (path.startsWith('edits/') ? [one] : []));
const planOf = (documents) => replayed(index(documents), editsIn(documents));
const wish = (documents, now, id) => record(planOf(documents), now, id, editsIn(documents));
const given = ({ src, id, op }) => ({ do: 'edit', edit: { src, id, op } });
const after = (documents, action) => new Map([...documents, ...act(action, documents)]);
const lanes = (documents) => Object.fromEntries([...planOf(documents).lanes].map(([key, list]) => [key, list.map(({ was, now }) => [was, now])]));
const refuses = (work, what, code = 'invalid') => assert.throws(work, (error) => {
  assert.equal(error.code, code, error.message);
  assert.match(error.message, what);
  return true;
});

test('剪、挪记成一份 edits/<编号>：次序号、hid 自己写，外面给的不要', async () => {
  const documents = await band(), edit = wish(documents, { do: 'move', time: [0, 4], to: 12, tracks: ['t0'] }, 'a');
  const [[path, made]] = act({ do: 'edit', edit: { ...edit, order: [99, 3], hid: [{ 假: 1 }], 别的: 1 } }, documents);
  assert.equal(path, 'edits/a');
  assert.deepEqual(made, edit);
  assert.deepEqual(made.order, [1, 0]);
  assert.deepEqual(made.hid, [{ part: { time: { start: 12, end: 16 }, track: 't0', clip: 't0-2' }, at: 12 }]);
});

test('没人插队时，自己算的 hid 和照着样子记的是同一批内容', async () => {
  const merged = (hid) => {
    const list = hid.map(({ part: { clip: key, time }, at: on }) => [key, time.start, time.end, Math.round((on - time.start) * 1e6)]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[3] - b[3] || a[1] - b[1]));
    return list.reduce((out, one) => {
      const last = out.at(-1);
      if (last && last[0] === one[0] && last[3] === one[3] && last[2] === one[1]) last[2] = one[2];
      else out.push([...one]);
      return out;
    }, []);
  };
  let n = 0;
  for (let seed = 1; seed <= 40; seed += 1) {
    const r = random(seed);
    let documents = (await read(here.put(song(r).bytes, 'song'), 'dawproject')).documents;
    for (let k = 0; k < 6; k += 1) {
      const { length, lanes: rows } = planOf(documents), a = r.int(Math.max(1, Math.floor(length) - 4)), time = [a, a + 1 + r.int(4)];
      if (length < 8) break;
      const now = { do: r.pick(['cut', 'move']), time, to: r.int(Math.floor(length) - 4), ...(r.int(2) ? { tracks: [r.pick([...rows.keys()])] } : {}) };
      const edit = wish(documents, now, `e${k}`);
      if (!edit) continue;
      const made = act(given(edit), documents).get(`edits/e${k}`);
      assert.deepEqual(merged(made.hid), merged(edit.hid), `种子 ${seed} 第 ${k} 步`);
      assert.deepEqual({ ...made, hid: null }, { ...edit, hid: null });
      n += made.hid.length;
      documents = new Map([...documents, [`edits/e${k}`, made]]);
    }
  }
  assert.ok(n > 100, `真的盖掉过东西：${n}`);
});

test('照动手时看见的记：中间别人剪了一刀，这一步仍落在原来那几拍上', async () => {
  const documents = await band(), mine = wish(documents, { do: 'cut', time: [12, 14] }, 'mine'), theirs = wish(documents, { do: 'cut', time: [0, 2] }, 'theirs');
  const both = after(after(documents, given(theirs)), given(mine));
  assert.deepEqual(both.get('edits/mine').op, { cut: [[12, 14]] });
  assert.deepEqual(both.get('edits/mine').order, [2, 0]);
  assert.deepEqual(lanes(both).t0, [[[2, 8], [0, 6]], [[14, 20], [10, 16]]]);
});

test('挪到的那几拍刚被剪掉了：铺下去谁也听不到，整步不做', async () => {
  const documents = await band(), mine = wish(documents, { do: 'move', time: [0, 2], to: 8, tracks: ['t0'] }, 'mine');
  for (const time of [[8, 10], [9, 20]]) refuses(() => act(given(mine), after(documents, given(wish(documents, { do: 'cut', time }, 'theirs')))), /那几拍刚被剪掉了/, 'stale');
  act(given(mine), after(documents, given(wish(documents, { do: 'cut', time: [10, 12] }, 'theirs'))));
});

test('写得不对的一步都不收：换过的原件、越界、空的、叠着的、别的轨的、插到自己里面', async () => {
  const documents = await band(), { src } = documents.get('timeline');
  const part = (start, end, more = {}) => ({ time: { start, end }, track: 't0', clip: 't0-1', ...more });
  const bad = [
    [{ cut: [] }, /写成/], [{ cut: [[4, 4]] }, /写成/], [{ cut: [[5, 4]] }, /写成/], [{ cut: [[0, 21]] }, /0 到 20/], [{ cut: [[-1, 2]] }, /写成/],
    [{ cut: [[0, 1.0000001]] }, /写成/], [{ cut: [[0, 4], [2, 6]] }, /叠/], [{ cut: '全部' }, /写成/],
    [{ cut: [[0, 1]], clear: [] }, /一步只能/], [{}, /一步只能/], [null, /一步只能/], [{ paint: 1 }, /一步只能/],
    [{ move: [[2, 6]], before: 4 }, /自己里面/], [{ move: [[2, 6]], before: 2 }, /自己里面/], [{ move: [[2, 6]], before: 20 }, /插到哪/], [{ move: [[2, 6]], before: '末尾' }, /插到哪/], [{ move: [[2, 6]] }, /一步只能/],
    [{ clear: [] }, /空/], [{ clear: [part(0, 9)] }, /不在片段/], [{ clear: [part(0, 4, { clip: 't0-9' })] }, /没有/], [{ clear: [part(4, 6, { track: 't1' })] }, /不在那条轨/],
    [{ clear: [part(0, 4), part(2, 5)] }, /叠/], [{ clear: [part(0, 4, { pass: 2 })] }, /遍/], [{ clear: [{ time: { start: 0, end: 4 } }] }, /片段/],
    [{ paste: [{ track: 't0', parts: [{ part: part(0, 4), at: 1 }] }], onto: [[8, 12]] }, /放不下/],
    [{ paste: [{ track: 't0', parts: [{ part: part(0, 4), at: 0 }, { part: part(2, 6), at: 4 }] }], onto: [[8, 16]] }, /叠/],
    [{ paste: [{ track: 't1', parts: [{ part: part(0, 4), at: 0 }] }], onto: [[8, 12]] }, /别的轨/],
    [{ paste: [{ track: 't0', parts: [] }, { track: 't0', parts: [] }], onto: [[8, 12]] }, /两回/],
    [{ paste: [{ track: '没有', parts: [] }], onto: [[8, 12]] }, /没有/], [{ paste: [], onto: [[8, 12]] }, /没有/],
    [{ paste: [{ track: 't0', parts: [{ part: part(0, 4), at: 0 }] }], onto: [[8, 10], [9, 11]] }, /叠/],
  ];
  for (const [op, what] of bad) refuses(() => act({ do: 'edit', edit: { src, id: 'x', op } }, documents), what);
  refuses(() => act({ do: 'edit', edit: { src: '别的', id: 'x', op: { cut: [[0, 1]] } } }, documents), /换过/, 'stale');
  for (const id of [undefined, '', 'a/b', 'x'.repeat(65), 7]) refuses(() => act({ do: 'edit', edit: { src, id, op: { cut: [[0, 1]] } } }, documents), /编号/);
  const once = after(documents, { do: 'edit', edit: { src, id: 'x', op: { cut: [[0, 1]] } } });
  refuses(() => act({ do: 'edit', edit: { src, id: 'x', op: { cut: [[2, 3]] } } }, once), /用过/);
  for (const action of [undefined, null, {}, { do: '画' }]) refuses(() => act(action, documents), /不会做/);
});

test('一步记得太多的不收，说得出多少、怎么办', async () => {
  const documents = await open(project({ tracks: track({ id: 't0' }) + track({ id: 't1' }), lanes: lane('t0', Array.from({ length: 1000 }, (_, n) => at(n, 1)).join('')) + lane('t1', at(0, 4)) }));
  const edit = wish(documents, { do: 'move', time: [0, 500], to: 500, tracks: ['t0'] }, 'a');
  assert.ok(JSON.stringify(edit).length > MOST_EDIT);
  refuses(() => act(given(edit), documents), /太多（\d+ KB，最多 32 KB）：圈短一点/);
});

test('音量、静音：只记和原件不一样的，null 退回去；自动化管着的、认不得单位的不收', async () => {
  const points = (id) => `<Points><Target parameter="${id}"/><RealPoint time="0" value="1"/></Points>`;
  const documents = await open(project({
    tracks: track({ id: 't0', name: '鼓', volume: 0.5 }) + track({ id: 't1', name: '琴', mute: true }) + track({ id: 't2', name: '怪', unit: 'percent', volume: 50 }),
    lanes: lane('t0', at(0, 4)) + lane('t1', at(0, 4), points('t1-vol') + points('t1-mute')),
  }));
  const level = (key, set, from = documents) => act({ do: 'level', track: key, set }, from).get(`tracks/${key}`), own = ({ gain, mute }) => ({ gain, mute });
  assert.deepEqual(own(level('t0', { gain: 0.25 })), { gain: 0.25, mute: undefined });
  assert.deepEqual(own(level('t0', { gain: 1 / 3, mute: true })), { gain: 0.333333, mute: true });
  const changed = new Map([...documents, ['tracks/t0', level('t0', { gain: 0.25, mute: true })]]);
  assert.deepEqual(own(level('t0', { gain: null }, changed)), { gain: undefined, mute: true }, '只退一样');
  assert.deepEqual(level('t0', { gain: 0.5, mute: false }, changed), documents.get('tracks/t0'), '改回原样就是没改过');
  for (const set of [{ gain: -1 }, { gain: 5 }, { gain: '1' }, { gain: NaN }, { mute: 1 }, {}, undefined, { solo: true }]) refuses(() => level('t0', set), /音量|静音/);
  refuses(() => level('t1', { gain: 0.5 }), /「琴」的音量有自动化管着/);
  refuses(() => level('t1', { mute: false }), /「琴」的静音有自动化管着/);
  refuses(() => level('t2', { gain: 0.5 }), /「怪」的音量的写法认不得/);
  refuses(() => level('没有', { gain: 0.5 }), /不在了/, 'missing_document');
});

test('单条录音一直只看不改', async () => {
  const { documents } = await read(here.put(wav({ frames: 8000, rate: 8000 }), 'a.wav'), 'wav'), { src } = documents.get('timeline');
  refuses(() => act({ do: 'edit', edit: { src, id: 'x', op: { cut: [[0, 0.5]] } } }, documents), /不改/, 'read_only');
  refuses(() => act({ do: 'level', track: [...documents.keys()][1].slice(7), set: { mute: true } }, documents), /不改/, 'read_only');
});

test('记着的 hid 够重做用：撤了再放回来，当初盖掉的不挡着', async () => {
  const documents = await band(), t = index(documents), made = act(given(wish(documents, { do: 'move', time: [0, 4], to: 12, tracks: ['t0'] }, 'a')), documents).get('edits/a');
  assert.equal(held(t, [], [made]), null);
  assert.notEqual(held(t, [], [{ ...made, hid: [] }]), null);
});
