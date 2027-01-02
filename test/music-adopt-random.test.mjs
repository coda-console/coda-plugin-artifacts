// 音乐：采纳、人改、撤、重做、再拨、再采纳打乱了来，和照四条直写的笨办法一步一步对（怎么对见 support/adopt-more-rounds.mjs）。
// 笨办法里的挪，是替人拖一下：停处到拨到处差几拍，就把那一段从现在的地方拖几拍，记成什么样照人拖的那一手。
import assert from 'node:assert/strict';
import test from 'node:test';
import { index } from '../plugin/lib/music/documents.mjs';
import { q } from '../plugin/lib/timeline/q.mjs';
import { project } from '../plugin/lib/timeline/plan.mjs';
import { record } from '../plugin/lib/timeline/record.mjs';
import { randomly, vmSpawn } from './support/adopt-more-rounds.mjs';
import { band, SONG } from './support/music-env.mjs';
import { open as opened } from './support/music-page.mjs';

const LENGTH = 80, ROOM = 8; // 一首 80 拍，挪的是原来的第 8～16 拍
const slider = (id, value, min, max, step = 1) => ({ id, kind: 'slider', label: id, min, max, step, value });
const mute = { id: 'mute', kind: 'toggle', label: '静音', value: false };
const pick = { id: 'pick', kind: 'choice', label: '怎么改', value: 'now', options: ['now', 'cut', 'move', 'soft'].map((value) => ({ value, label: value })) };
const at = (rest) => `\`${SONG}@1#${rest}\``;
const part = { part: { time: { start: 8, end: 16 }, track: 't0', clip: 't0-1' }, at: 0 };
const cut = (beats) => ({ cut: [[8, 8 + beats]] }), lay = (to) => ({ paste: [{ track: 't0', parts: [part] }], onto: [[to, to + ROOM]] }), whole = (to) => ({ move: [[8, 16]], before: to });
/** 几块面板：算法，和它该写成什么；`wide` 的一次改两份，`single` 的只改一项（第 1 版就是原件，地址上的拍就是原件上的拍）。 */
const PANELS = [
  { controls: [slider('db', 0, -6, 6), mute], compute: `({ db, mute }, a, { 音量, 静音 }) => [音量('tracks/t0', 10 ** (db / 20)), 静音('tracks/t0', mute)]`, writes: ({ db, mute: off }) => ({ t0: { gain: q(10 ** (db / 20)), mute: off } }) },
  { wide: true, controls: [slider('beats', 0, 0, 16), slider('times', 1, 0.5, 2, 0.25)], compute: `({ beats, times }, a, { 剪, 音量 }) => [beats ? 剪(${at('time[8b:${8 + beats}b]')}) : [], 音量('tracks/t1', times)]`, writes: ({ beats, times }) => ({ t1: { gain: times }, step: beats ? cut(beats) : null }) },
  { wide: true, controls: [slider('to', 8, 8, 48), mute], compute: `({ to, mute }, a, { 挪, 静音 }) => [to === 8 ? [] : 挪(${at('tracks/t0[8b:16b]')}, ${at('time[${to}b]')}), 静音('tracks/t1', mute)]`, writes: ({ to, mute: off }) => ({ t1: { mute: off }, step: to === 8 ? null : lay(to) }) },
  { single: true, controls: [slider('to', 16, 16, 60)], compute: `({ to }, a, { 挪 }) => (to === 16 ? [] : 挪(${at('time[8b:16b]')}, ${at('time[${to}b]')}))`, writes: ({ to }) => ({ step: to === 16 ? null : whole(to) }) },
  { wide: true, controls: [pick, slider('times', 1, 0.5, 2, 0.25)], compute: `({ pick, times }, a, { 剪, 挪, 音量 }) => [{ now: [], cut: 剪(${at('time[8b:16b]')}), move: 挪(${at('time[8b:16b]')}, 'end'), soft: 音量('tracks/t0', 0.5) }[pick], 音量('tracks/t1', times)]`, writes: ({ pick: which, times }) => ({ ...(which === 'soft' ? { t0: { gain: 0.5 } } : {}), t1: { gain: times }, step: { now: null, cut: cut(8), move: whole('end'), soft: null }[which] }) },
];
/** 挪的那两块多来几回：人又挪了同一段再拨，要先采纳、再挪、再拨，凑齐不容易。 */
const DEALT = [...PANELS, ...PANELS.slice(2, 4), ...PANELS.slice(2, 4)];
const EDIT = 'edits/', isEdit = (path) => path.startsWith(EDIT);
const aboutOf = ({ cut: gone, move, paste }) => JSON.stringify(gone ?? move ?? paste);
/** 面板添的那一步编号会变，照它说的是哪一段叫；人自己的编号不变。 */
const nameOf = (path, data) => (path.startsWith(`${EDIT}p-`) ? `${EDIT}面板 ${aboutOf(data.op)}` : path);
const viewOf = (docs) => {
  const all = new Map(Object.entries(docs).filter(([, data]) => data)), edits = [...all].filter(([path]) => isEdit(path)).map(([, data]) => data);
  return { edits, plan: project(index(all), edits) };
};
/** 鼓原来的第 8～16 拍（`time`：大家的那一段时间）现在从第几拍起；不连着、听不全的说不准。 */
const spotOf = ({ plan }, time = false) => {
  if (time) {
    const spans = plan.toNow([[8, 16]]);
    return spans.length === 1 && q(spans[0][1] - spans[0][0]) === ROOM ? spans[0][0] : null;
  }
  const list = plan.lanes.get('t0').flatMap(({ was, now }) => (was[0] < 16 && was[1] > 8 ? [[Math.max(was[0], 8), Math.min(was[1], 16), now[0] - was[0]]] : []));
  const shifts = new Set(list.map(([, , shift]) => q(shift)));
  return shifts.size === 1 && list.reduce((sum, [from, to]) => sum + to - from, 0) === ROOM ? q([...shifts][0] + 8) : null;
};

let [met, others] = [0, 0];
async function open(t, r, fits) {
  const { controls, compute, writes } = r.pick(DEALT.filter(fits)), it = await opened(t, { given: { title: '随便调', controls, compute }, bytes: band(LENGTH), spawn: vmSpawn });
  const kind = {
    itemsOf: (path, data) => new Map(!data ? [] : isEdit(path) ? [['op', data.op]] : path.startsWith('tracks/') ? [['gain', data.gain ?? 1], ['mute', data.mute ?? false]] : []),
    putItem: (path, data, item, value) => (isEdit(path) && value === undefined ? undefined : { ...data, [item]: value }),
    run(inputs, docs) {
      const { step, ...levels } = writes(inputs), out = { ...docs };
      for (const [key, set] of Object.entries(levels)) out[`tracks/${key}`] = { ...out[`tracks/${key}`], ...set };
      if (step) out[`${EDIT}面板 ${aboutOf(step)}`] = { src: docs.timeline.src, id: 'panel', order: [1 + Math.max(0, ...viewOf(docs).edits.map(({ order }) => order[0])), 0], hid: [], op: step };
      return out;
    },
    join(item, from, to, now, { path, dialled, ...docs }) {
      if (dialled.rest.pick !== dialled.to.pick) return to; // 换了一个方案，没有一段可接
      if (item === 'gain') return q((now * to) / from);
      if (item !== 'op' || !from || !to || !now || to.cut) return to;
      const mine = docs.now[path], { plan, edits } = viewOf(docs.now);
      // 人后来又拖过同一段没有：排在它后面的，有没有一步也拖着这几拍。
      if (!edits.some(({ op, order }) => order[0] > mine.order[0] && aboutOf(op) === aboutOf(to))) return to;
      const [was, will, is] = [viewOf(docs.from), viewOf(docs.to), { plan }].map((view) => spotOf(view, Boolean(to.move)));
      if (was === null || will === null || is === null) return to;
      met += 1;
      const spot = Math.min(Math.max(is + will - was, 0), plan.length - ROOM);
      if (spot === is) return null; // 走到头了，拖不动：记成什么样不管，只要还在那里
      return record(plan, { do: 'move', time: [is, is + ROOM], ...(to.paste ? { tracks: ['t0'] } : {}), to: q(to.move && spot > is ? spot + ROOM : spot) }, 'x', edits).op;
    },
    same: (item, a, b) => (item === 'gain' ? Math.abs(a - b) < 2e-5 : a === null || b === null || JSON.stringify(a) === JSON.stringify(b)),
    controls, touches: (path) => !isEdit(path),
    dial(rand, inputs, control = rand.pick(controls)) {
      const { id, min, max, step } = control;
      if (control.kind === 'toggle') return [id, !inputs[id]];
      if (control.kind === 'choice') return [id, rand.pick(control.options).value];
      return [id, min + Math.round((rand.next() * (max - min)) / step) * step];
    },
  };
  const act = async (ask) => {
    const got = await it.tracks.act(ask);
    if (got?.why) throw new Error(got.why);
    return JSON.stringify(ask);
  };
  const ids = new Map(); // 照哪一段叫的名字 → 存着时用过的编号：同一段采纳几回，编号各是各的
  const named = (docs) => new Map([...docs].map(([path, data]) => {
    const name = nameOf(path, data);
    ids.set(name, (ids.get(name) ?? new Set()).add(path));
    return [name, data];
  }));
  /** 一条轨的音量或静音改成别的。 */
  const level = (rand, track, item) => {
    const { gain = 1, mute: off = false } = it.tracks.documents().get(`tracks/${track}`);
    return { do: 'level', track, set: item === 'mute' ? { mute: !off } : { gain: rand.pick([0.2, 0.35, 0.8, 0.9].filter((value) => value !== gain)) } };
  };
  const moves = { 16: true, 8: false }[controls[0].id === 'to' ? controls[0].value : '']; // 挪的那两块：人也多半拖同一样
  Object.assign(it, {
    id: it.e.id(SONG), time: moves,
    docs: () => named(it.tracks.documents()), stored: () => it.tracks.documents(), seen: () => named(it.tracks.laid().documents),
    stack: it.page.tracks.stack, again: () => it.page.tracks.again(), pathsOf: (name) => [...ids.get(name)],
    /** 给了 `aim`：那是一条轨的哪一项就改那一项，是面板添的一步就拖。 */
    async hand(rand, aim) {
      if (aim && !isEdit(aim.path)) return act(level(rand, aim.path.slice('tracks/'.length), aim.item));
      // 盖着效果时，圈的、拖的是画着的那几拍。
      const { plan } = viewOf(Object.fromEntries(it.tracks.laid().documents)), all = it.time ?? rand.int(2) === 1, spot = spotOf({ plan }, all), track = rand.pick(['t0', 't1']), what = aim ? 'drag' : rand.pick(['gain', 'mute', 'cut', ...(controls[0].id === 'to' ? ['drag', 'drag', 'drag', 'drag', 'drag'] : ['gain', 'drag'])]);
      if (what === 'cut') return act({ do: 'cut', time: [q(plan.length - 6.5), q(plan.length - 5)] });
      if (what === 'drag' && spot !== null) {
        // 总拖到别处：大家一起挪的是插到那一刻前面，落在它自己这一段上就等于没拖。
        let to;
        do to = rand.int(Math.floor(plan.length - ROOM)); while (all ? to >= spot && to <= spot + ROOM : to === spot);
        return act({ do: 'move', time: [spot, spot + ROOM], ...(all ? {} : { tracks: ['t0'] }), to });
      }
      return act(level(rand, track, what));
    },
    /** 别的会话改一下：不在这一页的撤销栈上，撤的时候要绕开它。 */
    async other(rand, aim) {
      const ask = level(rand, aim?.path.slice('tracks/'.length) ?? rand.pick(['t0', 't1']), aim?.item ?? rand.pick(['gain', 'mute']));
      const { error } = await (await it.e.ask('POST', `/files/${it.id}/act`, { session: 's1', writeId: `o-${others += 1}`, stack: 'other', src: it.tracks.documents().get('timeline').src, ...ask })).json();
      if (error) throw new Error(error.message);
      return JSON.stringify(ask);
    },
    undo: () => it.tracks.undo(), redo: () => it.tracks.redo(),
  });
  return { it, kind };
}

randomly(open);
if (!process.env.SEEDS) test('随机：人又挪了同一段再拨，走到过好些回', () => assert.ok(met > 20, `才 ${met} 回`));
