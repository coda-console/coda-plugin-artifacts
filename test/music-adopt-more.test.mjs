// 采纳以后人又动过，再拨（editor-kit 的 dials/）：和图片、三维是同一条规矩，拨的是「从停处到拨到处」这一段，落在现在的样子上。
// 真的模块、真的工程文件、真的面板；图片、三维的几行在 image-adopt-more、three-d-adopt-more，打乱了来的在 music-adopt-random。
// 音乐里能接的：音量按分贝加，挪到第几拍按拍数加。剪多少拍、静音、几个方案里换一个，接不上，用拨到处的；人后来动的别处都留着。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SONG } from './support/music-env.mjs';
import { LONG, open, THREE } from './support/music-page.mjs';

const slider = (id, value, min, max, step = 1) => ({ id, kind: 'slider', label: id, min, max, step, value });
const quiet = { id: 'mute', kind: 'toggle', label: '鼓静音', value: false };
const at = (rest) => `\`${SONG}@1#${rest}\``;
/** 鼓的音量（几倍、分贝）；挪到第几拍；剪几拍：各是一块面板。 */
const TIMES = { title: '鼓多响', controls: [slider('times', 1, 0, 2, 0.01), quiet], compute: '({ times, mute }, a, { 音量, 静音 }) => [音量("tracks/t0", times), 静音("tracks/t0", mute)]' };
const LOUD = { title: '鼓多响', controls: [slider('db', 0, -24, 12)], compute: '({ db }, a, { 音量 }) => 音量("tracks/t0", 10 ** (db / 20))' };
const PLACE = { title: '挪到哪', controls: [slider('to', 8, 0, 64)], compute: `({ to }, a, { 挪 }) => (to === 8 ? [] : 挪(${at('tracks/t0[8b:16b]')}, ${at('time[${to}b]')}))` };
const WHOLE = { title: '挪到哪', controls: [slider('to', 16, 16, 64)], compute: `({ to }, a, { 挪 }) => (to === 16 ? [] : 挪(${at('time[8b:16b]')}, ${at('time[${to}b]')}))` };
const CUTS = { title: '剪几拍', controls: [slider('beats', 0, 0, 16)], compute: `({ beats }, a, { 剪 }) => (beats ? 剪(${at('time[8b:${8 + beats}b]')}) : [])` };
/** 换一个方案，音量也跟着：剪的不动鼓，轻的鼓小一半。 */
const BOTH = { ...THREE, compute: `({ pick }, a, { 剪, 挪, 音量 }) => ({ now: [], cut: [剪('${SONG}@1#time[8b:16b]'), 音量('tracks/t1', 0.5)], move: [挪('${SONG}@1#time[8b:16b]', 'end'), 音量('tracks/t1', 0.5)], soft: 音量('tracks/t0', 0.5) })[pick]` };

const near = (a, b) => Math.abs(a - b) < 2e-6;
const gain = (r, key = 't0', docs = r.tracks.documents()) => docs.get(`tracks/${key}`).gain ?? 1;
const seen = (r, key = 't0') => gain(r, key, r.tracks.laid().documents);
/** 鼓原来第 `beat` 拍现在第几拍响；剪掉了是 null。 */
const heard = (r, beat = 8, lane = 0) => r.lanes()[lane].flatMap(([[from, to], [now]]) => (from <= beat && beat < to ? [now + beat - from] : []))[0] ?? null;
const edits = (r) => [...r.tracks.documents().keys()].filter((path) => path.startsWith('edits/')).length;
const all = (docs) => JSON.stringify([...docs].sort(([a], [b]) => (a < b ? -1 : 1)));
const hand = async (r, ask) => {
  const got = await r.tracks.act(ask);
  assert.equal(got?.why, undefined, JSON.stringify(got));
  await r.wait(() => r.tracks.caughtUp());
};
const level = (r, set, track = 't0') => hand(r, { do: 'level', track, set });
const turn = async (r, which) => {
  assert.equal((await r.tracks[which]()).turned, true);
  await r.wait(() => !r.state().busy);
};
async function opened(t, given) {
  const r = await open(t, { given });
  return Object.assign(r, {
    async dial(inputs) {
      for (const [control, value] of Object.entries(inputs)) await r.pick(value, control);
      assert.equal(r.state().problem, null);
    },
    async take() {
      assert.equal(r.state().ready, true, '采纳点得着');
      await r.adopt();
      assert.deepEqual([r.state().problem, r.state().news], [null, null]);
    },
  });
}
/** 拨开再拨回停着的地方：和现在一模一样，采纳点不着。 */
async function awayAndBack(r, away) {
  const was = all(r.tracks.documents()), rest = r.state().inputs;
  await r.dial(away);
  assert.notEqual(all(r.tracks.laid().documents), was, '拨开了');
  await r.dial(Object.fromEntries(Object.keys(away).map((id) => [id, rest[id]])));
  assert.equal(all(r.tracks.laid().documents), was, '拨回停处，和现在一模一样');
  assert.equal(r.state().ready, false, '采纳点不着');
}

test('音量一半采纳，人推到 0.8 倍：旋钮停在 0.8，拨到 0.81 就是 0.81 倍，不叠', async (t) => {
  const r = await opened(t, TIMES);
  await r.dial({ times: 0.5 });
  await r.take();
  await level(r, { gain: 0.8 });
  assert.equal(r.state().inputs.times, 0.8);
  await awayAndBack(r, { times: 1.2 });
  await r.dial({ times: 0.81 });
  await r.take();
  assert.ok(near(gain(r), 0.81), String(gain(r)));
});

test('压 6 分贝采纳，人又推小一半：旋钮停在 −6，拨到 −5 是在人推的上面响 1 分贝', async (t) => {
  const r = await opened(t, LOUD);
  await r.dial({ db: -6 });
  await r.take();
  await level(r, { gain: 0.25 });
  assert.equal(r.state().inputs.db, -6, '旋钮停在原处');
  await awayAndBack(r, { db: 3 });
  await r.dial({ db: -5 });
  assert.ok(near(seen(r), 0.25 * 10 ** (1 / 20)), String(seen(r)));
  await r.take();
  assert.ok(near(gain(r), 0.25 * 10 ** (1 / 20)), String(gain(r)));
});

test('压音量带静音采纳，人取消静音：再拨音量，还是有声', async (t) => {
  const r = await opened(t, TIMES);
  await r.dial({ times: 0.5, mute: true });
  await r.take();
  await level(r, { mute: false });
  await r.dial({ times: 0.6 });
  await r.take();
  const { gain: loud, mute } = r.tracks.documents().get('tracks/t0');
  assert.deepEqual([loud, mute ?? false], [0.6, false]);
});

test('压音量采纳，人剪掉后面两拍：再拨音量，剪的还在，又拨回来也在', async (t) => {
  const r = await opened(t, TIMES);
  await r.dial({ times: 0.5 });
  await r.take();
  await hand(r, { do: 'cut', time: [20, 22] });
  await awayAndBack(r, { times: 1.5 });
  await r.dial({ times: 0.7 });
  await r.take();
  assert.deepEqual([gain(r), heard(r, 20), heard(r, 22), edits(r)], [0.7, null, 20, 1]);
});

test('剪 4 拍采纳，人剪了别处、调了琴：拨到剪 6 拍，人的两样都在，只多剪 2 拍', async (t) => {
  const r = await opened(t, CUTS);
  await r.dial({ beats: 4 });
  await r.take();
  await hand(r, { do: 'cut', time: [26, 28] }); // 原来的第 30～32 拍
  await level(r, { gain: 0.3 }, 't1');
  await awayAndBack(r, { beats: 9 });
  await r.dial({ beats: 6 });
  await r.take();
  assert.deepEqual([heard(r, 13), heard(r, 14), heard(r, 30), heard(r, 32), gain(r, 't1'), edits(r)], [null, 8, null, 24, 0.3, 2]);
  await r.dial({ beats: 0 });
  await r.take();
  assert.deepEqual([heard(r, 8), heard(r, 30), edits(r)], [8, null, 1], '拨到不剪，只剩人剪的');
});

test('把鼓的 8 拍挪到第 30 拍采纳，人再往后挪 4 拍：拨到 31，从人放的地方再走 1 拍', async (t) => {
  const r = await opened(t, PLACE);
  await r.dial({ to: 30 });
  await r.take();
  assert.equal(heard(r), 30);
  await hand(r, { do: 'move', time: [30, 38], tracks: ['t0'], to: 34 });
  assert.equal(heard(r), 34);
  await awayAndBack(r, { to: 40 });
  await r.dial({ to: 31 });
  assert.equal(heard(r), 35);
  await r.take();
  assert.equal(heard(r), 35);
  await r.e.written();
});

test('整段挪到第 40 拍前采纳，人又拖到更后面：往回拨 4 拍，从现在的地方往回走 4 拍', async (t) => {
  const r = await opened(t, WHOLE);
  await r.dial({ to: 40 });
  await r.take();
  assert.equal(heard(r), 32);
  await hand(r, { do: 'move', time: [32, 40], to: 60 });
  assert.equal(heard(r), 52);
  await awayAndBack(r, { to: 24 });
  await r.dial({ to: 36 });
  assert.equal(heard(r), 48);
  await r.take();
  assert.equal(heard(r), 48);
});

test('挪到第 30 拍采纳，人动的是别处：拨到 31 就在第 31 拍', async (t) => {
  const r = await opened(t, PLACE);
  await r.dial({ to: 30 });
  await r.take();
  await level(r, { gain: 0.3 });
  await hand(r, { do: 'move', time: [60, 64], tracks: ['t0'], to: 70 });
  await awayAndBack(r, { to: 20 });
  await r.dial({ to: 31 });
  await r.take();
  assert.deepEqual([heard(r), heard(r, 60), gain(r)], [31, 70, 0.3]);
});

test('挑了「剪掉」采纳，人又压了琴、剪了别处：换成「挪到最后」，人动的都在', async (t) => {
  const r = await opened(t, BOTH);
  await r.dial({ pick: 'cut' });
  await r.take();
  await level(r, { gain: 0.2 }, 't1');
  await level(r, { gain: 0.9 });
  await hand(r, { do: 'cut', time: [0, 2] });
  await awayAndBack(r, { pick: 'move' });
  await r.dial({ pick: 'move' });
  await r.take();
  assert.deepEqual([heard(r, 0), heard(r, 2), heard(r, 8), gain(r), gain(r, 't1')], [null, 0, LONG - 10, 0.9, 0.2]);
});

test('挑了「鼓小一半」采纳，人再推小一半：换成「剪掉」，换方案没有一段可接，用新方案的', async (t) => {
  const r = await opened(t, BOTH);
  await r.dial({ pick: 'soft' });
  await r.take();
  await level(r, { gain: 0.25 });
  await r.dial({ pick: 'cut' });
  await r.take();
  assert.deepEqual([gain(r), gain(r, 't1'), heard(r, 8)], [1, 0.5, null], '鼓照「剪掉」那个方案，原样；没变的照旧留着人的');
});

test('采纳了又撤掉：当没采纳过；人后来自己推的不退，旋钮从头拨', async (t) => {
  const r = await opened(t, TIMES);
  await r.dial({ times: 0.5 });
  await r.take();
  await turn(r, 'undo');
  await r.wait(() => r.state().adopted === null);
  assert.equal(r.state().inputs.times, 1);
  await level(r, { gain: 0.3 });
  assert.deepEqual([r.state().adopted, r.state().inputs.times], [null, 1], '不认成采纳还在');
  await r.dial({ times: 0.6 });
  assert.equal(seen(r), 0.6, '从现在算，方案写的就是 0.6 倍');
});

test('采纳了又撤掉，人自己正好推到一样响：看账，不算采纳还在', async (t) => {
  const r = await opened(t, TIMES);
  await r.dial({ times: 0.5 });
  await r.take();
  await turn(r, 'undo');
  await level(r, { gain: 0.5 });
  await r.wait(() => r.state().adopted === null, () => JSON.stringify(r.state()));
  await r.pass(500);
  assert.deepEqual([r.state().adopted, r.state().inputs.times], [null, 1]);
});

test('采纳以后人自己推回了原来那么响：看账，采纳还在，接着拨', async (t) => {
  const r = await opened(t, LOUD);
  await r.dial({ db: -6 });
  await r.take();
  await level(r, { gain: null });
  assert.deepEqual([r.state().adopted, r.state().inputs.db], [{ db: -6 }, -6]);
  await r.dial({ db: -5 });
  assert.ok(near(seen(r), 10 ** (1 / 20)), String(seen(r)));
});

test('采纳、撤、重做，人再推小：和没撤过一样接着拨', async (t) => {
  const r = await opened(t, LOUD);
  await r.dial({ db: -6 });
  await r.take();
  await turn(r, 'undo');
  await turn(r, 'redo');
  await r.wait(() => r.state().adopted !== null);
  await level(r, { gain: 0.25 });
  await awayAndBack(r, { db: 0 });
  await r.dial({ db: -7 });
  await r.take();
  assert.ok(near(gain(r), 0.25 * 10 ** (-1 / 20)), String(gain(r)));
});

test('采纳两次，撤掉后一次：照没撤的那一次接着拨', async (t) => {
  const r = await opened(t, LOUD);
  await r.dial({ db: -6 });
  await r.take();
  await level(r, { gain: 0.25 });
  await r.dial({ db: -4 });
  await r.take();
  await turn(r, 'undo');
  await r.wait(() => r.state().inputs.db === -6);
  assert.ok(near(gain(r), 0.25));
  await r.dial({ db: -5 });
  await r.take();
  assert.ok(near(gain(r), 0.25 * 10 ** (1 / 20)), String(gain(r)));
});
