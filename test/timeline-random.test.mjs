// 公共时间线（lib/timeline/）随机跑：三个人轮着做、撤、重做，每走一步都拿两个裁判核。
// 裁判是另写的，不引 lib/timeline/，数全用整数（百万分之一），和产品代码没有一行相同的算法：
// - 「直接动手」：手上是现在的一列一列，剪就抽掉，挪就搬走，不知道原件也不知道改动怎么记；
// - 「一点一点问」：拿原件上的一点，照记着的几步从头走一遍，问它现在听不听得到、在哪、谁弄没的。
// 设计稿「可随机检验的规矩」1～7 各在哪条，写在测试名里。
// TIMELINE_ROUNDS 每条跑几轮，TIMELINE_SEED 从哪个种子起；红了的报出是哪个种子。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { cellsOf, pair } from '../plugin/lib/timeline/pair.mjs';
import { placesFor, reveal } from '../plugin/lib/timeline/places.mjs';
import { materialOf, project } from '../plugin/lib/timeline/plan.mjs';
import { clockOf } from '../plugin/lib/timeline/q.mjs';
import { held, record } from '../plugin/lib/timeline/record.mjs';
import { readAt, writeAt } from '../plugin/lib/place.mjs';
import { random } from './support/random.mjs';

const ROUNDS = Number(process.env.TIMELINE_ROUNDS ?? 200);
const SEED = Number(process.env.TIMELINE_SEED ?? 1);

/** 每个种子跑一遍 `round`，红了带上种子。 */
function rounds(t, round) {
  const count = {};
  for (let seed = SEED; seed < SEED + ROUNDS; seed += 1) {
    try {
      round(random(seed), (what, n = 1) => { count[what] = (count[what] ?? 0) + n; });
    } catch (error) {
      throw new Error(`种子 ${seed}：${error.message}`, { cause: error });
    }
  }
  t.diagnostic(`种子 ${SEED}～${SEED + ROUNDS - 1}，${JSON.stringify(count)}`);
  return count;
}
/** 大的表不直接交给 deepEqual：不一样时逐行找差别很慢。 */
const check = (ok, what) => { if (!ok) assert.fail(typeof what === 'function' ? what() : what); };
const same = (a, b, what) => check(isDeepStrictEqual(a, b), () => `${what}\n  ${JSON.stringify(a)?.slice(0, 1500)}\n  ${JSON.stringify(b)?.slice(0, 1500)}`);

// ---- 造 ----

const M = 1e6;
const u = (x) => Math.round(x * M); // 小数 → 整数格
const d = (n) => n / M;
/** 端点落在哪些地方：整拍、几分之几拍（三分、七分的每格长短不一）、随便六位小数。 */
const GRIDS = [1, 4, 8, 3, 7, 0];
const pointOn = (r, grid, length) => (grid === 0 ? r.int(u(length) + 1) : Math.min(u(length), Math.round((r.int(Math.floor(length * grid) + 1) * M) / grid)));
function spanOn(r, grid, length, most = length) {
  for (;;) {
    const a = pointOn(r, grid, length), b = r.int(2) ? pointOn(r, grid, length) : Math.min(u(length), a + Math.round(((1 + r.int(4 * Math.max(1, grid))) * M) / Math.max(1, grid)));
    const [start, end] = [Math.min(a, b), Math.max(a, b)];
    if (start < end && end - start <= u(most)) return [d(start), d(end)];
  }
}
/** 一份原件：两三条轨，片段有叠着的、有循环的、有拉伸过的、没有录音的，中间有空；速度有跳的，有匀着变的。 */
function song(r, grid, src = '甲') {
  const length = 40, unit = r.int(3) ? 'b' : 's', tracks = ['鼓', '琴/+%', '人声'].slice(0, 2 + r.int(2)).map((key) => ({ key, name: key }));
  const clips = tracks.flatMap(({ key: track }) => Array.from({ length: 1 + r.int(4) }, (_, n) => {
    const from = r.int(4) * 0.25;
    return { key: `${track}-${n}`, track, at: spanOn(r, grid, length), in: from, out: 100, ...(r.int(4) ? { media: `录音${r.int(2)}` } : {}), ...(r.int(3) ? {} : { loop: [0.5, 1.5 + r.int(5)] }), ...(r.int(3) ? {} : { stretch: [0.5, 0.731, 1.37][r.int(3)] }) };
  }));
  const tempo = unit === 's' ? [] : [[0, [120, 45, 173][r.int(3)], r.int(2) ? 'hold' : 'line'], ...(r.int(2) ? [[spanOn(r, grid, length)[1], [90, 211.7][r.int(2)], r.int(2) ? 'hold' : 'line']] : [])];
  return { src, unit, length, tempo, tracks, clips };
}
/** 随手一步：{ do, time, tracks?, to? }；太短了没法动是 null。 */
function wish(r, grid, plan, t) {
  if (plan.length < 2) return null;
  const time = spanOn(r, grid, plan.length, Math.max(1, plan.length / 3)), keys = t.tracks.map(({ key }) => key);
  const tracks = [undefined, [r.pick(keys)], [r.pick(keys)], r.int(2) ? keys.slice(0, 2) : keys][r.int(4)];
  if (r.int(2)) return { do: 'cut', time, ...(tracks ? { tracks } : {}) };
  const all = tracks === undefined || tracks.length === keys.length, room = all ? plan.length : d(u(plan.length) - u(time[1]) + u(time[0]));
  return { do: 'move', time, to: r.int(6) ? d(pointOn(r, grid, room)) : r.pick([0, room]), ...(tracks ? { tracks } : {}) };
}

// ---- 裁判一：直接在现在的样子上动手 ----

/** 一列：多长、原件的哪一刻起、每条轨上叠着哪几截（片段、原件哪一刻起）。 */
const split = (columns, at) => {
  let past = 0;
  return columns.flatMap((column) => {
    const cut = at - past;
    past += column.size;
    if (cut <= 0 || cut >= column.size) return [column];
    return [{ ...column, size: cut }, { size: column.size - cut, home: column.home + cut, lanes: column.lanes.map((lane) => lane.map(([clip, x]) => [clip, x + cut])) }];
  });
};
const columnsOf = (t) => t.clips.reduce((columns, { at }) => split(split(columns, u(at[0])), u(at[1])), [{ size: u(t.length), home: 0, lanes: t.tracks.map(() => []) }]).map((column) => ({
  ...column, lanes: t.tracks.map(({ key }) => t.clips.filter(({ track, at }) => track === key && u(at[0]) <= column.home && column.home < u(at[1])).map((clip) => [clip.key, column.home])),
}));
const take = (columns, a, b) => {
  let past = 0;
  const inside = [], outside = [];
  for (const column of columns) {
    (past >= a && past < b ? inside : outside).push(column);
    past += column.size;
  }
  return { inside, outside };
};
function byHand(columns, { do: what, time, tracks, to }, t) {
  const [a, b] = time.map(u), chosen = t.tracks.map(({ key }) => tracks === undefined || tracks.includes(key)), all = chosen.every(Boolean);
  let now = split(split(columns, a), b);
  if (all && what === 'cut') return take(now, a, b).outside;
  if (all) {
    now = split(now, u(to));
    const { inside, outside } = take(now, a, b), p = u(to) >= b ? u(to) - (b - a) : u(to);
    const { inside: head, outside: tail } = take(outside, 0, p);
    return [...head, ...inside, ...tail];
  }
  const emptied = (column) => ({ ...column, lanes: column.lanes.map((lane, n) => (chosen[n] ? [] : lane)) });
  if (what === 'cut') {
    const { inside } = take(now, a, b);
    return now.map((column) => (inside.includes(column) ? emptied(column) : column));
  }
  // 先把要搬的抄出来，原处清空；再把抄出来的和落处切成一样的几截，一截对一截放下去。
  const size = b - a, p = u(to), picked = take(now, a, b).inside;
  now = split(split(now.map((column) => (picked.includes(column) ? emptied(column) : column)), p), p + size);
  const edges = (list) => list.reduce((out, column) => [...out, (out.at(-1) ?? 0) + column.size], []);
  const source = edges(take(now, p, p + size).inside).reduce(split, picked);
  now = edges(source).reduce((columns, x) => split(columns, p + x), now);
  const target = take(now, p, p + size).inside;
  return now.map((column) => {
    const n = target.indexOf(column);
    return n < 0 ? column : { ...column, lanes: column.lanes.map((lane, k) => (chosen[k] ? source[n].lanes[k] : lane)) };
  });
}
/** 两边都写成同一种样子再比：每条轨上一截一截 [片段, 原件哪一刻起, 现在哪一刻起, 多长]，接得上的并起来；另有现在的时间。 */
const packed = (pieces) => {
  const open = new Map(), out = [];
  for (const [clip, home, now, size] of pieces) {
    const key = `${clip} ${home - now}`, last = open.get(key);
    if (last && last[2] + last[3] === now) last[3] += size;
    else {
      const piece = [clip, home, now, size];
      open.set(key, piece);
      out.push(piece);
    }
  }
  return out.sort((a, b) => a[2] - b[2] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1]));
};
const lookOfColumns = (columns, t) => {
  let past = 0;
  const lanes = t.tracks.map(() => []), time = [];
  for (const { size, home, lanes: here } of columns) {
    time.push(['', home, past, size]);
    here.forEach((lane, n) => lane.forEach(([clip, x]) => lanes[n].push([clip, x, past, size])));
    past += size;
  }
  return { time: packed(time), lanes: lanes.map(packed) };
};
const lookOfPlan = (plan, t) => {
  let past = 0;
  const time = (plan.length > 0 ? plan.toThen([0, plan.length]) : []).map(([a, b]) => {
    const one = ['', u(a), past, u(b) - u(a)];
    past += one[3];
    return one;
  });
  return { time: packed(time), lanes: t.tracks.map(({ key }) => packed(plan.lanes.get(key).map(({ clip, was, now }) => [clip, u(was[0]), u(now[0]), u(was[1]) - u(was[0])]))) };
};

// ---- 裁判二：一点一点问 ----

const sorted = (edits) => [...edits].sort((a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1] || (a.id < b.id ? -1 : 1));
const has = ([a, b], x) => u(a) <= x && x < u(b);
/** 内容上的一点：{ on（摆在原件哪一刻，没了是 null）, by（谁摆的）, lost（谁弄没的、那时在哪）, cuts（被哪几步剪着） }。 */
function ask(edits, { clip, track }, x) {
  let on = x, by = null, lost = null;
  const drop = (id) => { lost = { by: id, on }; on = null; };
  for (const { id, op } of edits) {
    if (on !== null && op.clear?.some(({ clip: one, time }) => one === clip && has([time.start, time.end], x))) drop(id);
    const row = op.paste?.find((one) => one.track === track);
    if (!row) continue;
    const laid = row.parts.find(({ part }) => part.clip === clip && has([part.time.start, part.time.end], x));
    if (laid) {
      let left = u(laid.at) + x - u(laid.part.time.start);
      for (const [a, b] of op.onto) {
        if (left >= 0 && left < u(b) - u(a)) [on, by, lost] = [u(a) + left, id, null];
        left -= u(b) - u(a);
      }
    } else if (on !== null && op.onto.some((span) => has(span, on))) drop(id);
  }
  const cuts = on === null ? [] : edits.filter(({ op }) => op.cut?.some((span) => has(span, on))).map(({ id }) => id);
  return { on, by, lost, cuts, heard: on !== null && cuts.length === 0 };
}
/** 拿哪几点去问：片段里每半拍一点，加上两边记着的、算出来的每一段的头尾。 */
function samples(t, groups, plans) {
  const out = new Map(t.clips.map(({ key, at }) => [key, new Set([u(at[0]), u(at[1]) - 1])]));
  const put = (clip, [a, b]) => { for (const x of [u(a) - 1, u(a), u(b) - 1, u(b)]) out.get(clip).add(x); };
  for (const { key, at } of t.clips) for (let x = u(at[0]); x < u(at[1]); x += M / 2) out.get(key).add(x);
  for (const plan of plans) for (const pieces of plan.lanes.values()) for (const { clip, was } of pieces) put(clip, was);
  for (const { hid, op } of groups.flat()) for (const { clip, time } of [...hid.map(({ part }) => part), ...(op.clear ?? []), ...(op.paste ?? []).flatMap(({ parts }) => parts.map(({ part }) => part))]) put(clip, [time.start, time.end]);
  return t.clips.flatMap((clip) => [...out.get(clip.key)].filter((x) => has(clip.at, x)).map((x) => ({ clip: { clip: clip.key, track: clip.track }, x })));
}
const inHid = (edits, { clip }, x, on) => edits.some(({ hid }) => hid.some(({ part, at }) => part.clip === clip && has([part.time.start, part.time.end], x) && on === u(at) + x - u(part.time.start)));

// ---- 人和助手混着来 ----

/** 走一串：每做一步、每撤每重做都叫一次 `see`。拦下的不做，一步留在栈上，下回再来。 */
function walk(r, t, grid, steps, see) {
  const people = ['人', '助手', '另一人'].map((name) => ({ name, undo: [], redo: [] }));
  let edits = [], n = 0;
  for (let s = 0; s < steps; s += 1) {
    const who = r.pick(people), dice = r.int(10), plan = project(t, edits);
    if (dice < 5 || who.undo.length + who.redo.length === 0) {
      const action = wish(r, grid, plan, t);
      const edit = action && record(plan, action, `${'zyxab'[r.int(5)]}${n += 1}`, edits);
      if (!edit) continue;
      see({ kind: '做', action, edit, was: edits, next: [...edits, edit], plan });
      edits = [...edits, edit];
      who.undo.push(edit);
      who.redo = [];
      continue;
    }
    const redo = (dice > 7 && who.redo.length > 0) || who.undo.length === 0;
    const list = redo ? who.redo : who.undo, at = who.name === '助手' ? r.int(list.length) : list.length - 1, edit = list[at];
    const next = redo ? [...edits, edit] : edits.filter((one) => one !== edit);
    const answer = held(t, edits, next);
    see({ kind: redo ? '重做' : '撤', edit, was: edits, next, plan, answer });
    if (answer) continue;
    edits = next;
    list.splice(at, 1);
    (redo ? who.undo : who.redo).push(edit);
  }
}

test('「直接在现在的样子上动手」和「记成原件上的再重放」一样；局部的不动时间和别的轨，全轨挪不改总长（规矩 5）', (t) => {
  const count = rounds(t, (r, tally) => {
    const grid = r.pick(GRIDS), one = song(r, grid);
    walk(r, one, grid, 12, ({ kind, action, edit, was, next, plan }) => {
      if (kind !== '做') return;
      tally(Object.keys(edit.op)[0]);
      const start = was.length === 0 ? columnsOf(one) : null, after = project(one, next);
      // 手上的样子从重放来，只这一步直接做：撤过、重做过以后的样子也就一起考了。
      const hand = start ?? columnsFromPlan(plan, one);
      same(lookOfPlan(after, one), lookOfColumns(byHand(hand, action, one), one), `${JSON.stringify(action)} 之后不一样`);
      if (edit.op.paste || edit.op.clear) {
        same([after.length, after.toThen([0, after.length]), after.tempo], [plan.length, plan.toThen([0, plan.length]), plan.tempo], '局部的动了时间');
        for (const { key } of one.tracks) if (!action.tracks.includes(key)) same(after.lanes.get(key), plan.lanes.get(key), `动了别的轨 ${key}`);
      }
      if (edit.op.move) same(after.length, plan.length, '全轨挪改了总长');
    });
  });
  for (const op of ['cut', 'move', 'clear', 'paste']) assert.ok(count[op] > ROUNDS / 4, `${op} 只考了 ${count[op]} 次`);
});
/** 现在的样子摆成一列一列，好接着直接动手。 */
function columnsFromPlan(plan, t) {
  let past = 0;
  const time = plan.toThen([0, plan.length]).map(([a, b]) => {
    const column = { size: u(b) - u(a), home: u(a), lanes: [] };
    past += column.size;
    return column;
  });
  const pieces = t.tracks.map(({ key }) => plan.lanes.get(key));
  const cut = pieces.flat().reduce((columns, { now }) => split(split(columns, u(now[0])), u(now[1])), time);
  past = 0;
  return cut.map((column) => {
    const at = past;
    past += column.size;
    return { ...column, lanes: pieces.map((lane) => lane.filter(({ now }) => has(now, at)).map(({ clip, was, now }) => [clip, u(was[0]) + at - u(now[0])])) };
  });
}

test('撤、重做：该拦的全拦、不该拦的一个不拦，点得出谁占着哪几拍；去掉谁就和从没做过它一样，重做复原（规矩 4）', (t) => {
  const count = rounds(t, (r, tally) => {
    const grid = r.pick(GRIDS), one = song(r, grid);
    walk(r, one, grid, 14, ({ kind, edit, was, next, answer }) => {
      tally(kind);
      const [before, after] = [project(one, was), project(one, next)], [old, now] = [sorted(was), sorted(next)];
      const points = samples(one, [was, next], [before, after]).map((point) => ({ ...point, a: ask(old, point.clip, point.x), b: ask(now, point.clip, point.x) }));
      for (const { clip, x, b } of points) check(b.heard === after.lanes.get(clip.track).some((piece) => piece.clip === clip.clip && has(piece.was, x)), () => `重放和一点一点问的不一样：${clip.clip} 的 ${d(x)}`);
      const gone = points.filter(({ a, b }) => a.heard && !b.heard);
      if (kind === '做') {
        // 当场盖掉、剪掉的：`hid` 里正好是这些，位置也对。
        for (const { clip, x, a, b } of points) check(inHid([edit], clip, x, a.on) === (a.heard && !b.heard), () => `hid 记得不对：${clip.clip} 的 ${d(x)}`);
        return;
      }
      const redo = kind === '重做', lost = gone.filter(({ clip, x, a }) => !(redo && inHid([edit], clip, x, a.on)));
      check((answer !== null) === (lost.length > 0), () => (answer ? `误拦：${JSON.stringify(answer)}` : `漏拦：${lost[0].clip.clip} 的 ${d(lost[0].x)}`));
      // 点名：弄没它的那一步、它那时在哪；弄没它的就是放回来的这一步，那占着的是它自己。
      const named = new Set();
      for (const { clip, a, b } of lost) {
        const holders = (b.on === null ? [{ by: b.lost.by, on: b.lost.on }] : b.cuts.map((by) => ({ by, on: b.on })));
        const others = holders.filter(({ by }) => !redo || by !== edit.id);
        for (const { by, on } of others.length > 0 ? others : [{ by: a.by, on: a.on }]) {
          named.add(by);
          check(answer.some((each) => each.by === by && each.track === clip.track && has(each.at, on)), () => `没点到 ${by} 占着 ${clip.track} 的 ${d(on)}：${JSON.stringify(answer)}`);
        }
      }
      if (answer) {
        tally(`${kind}拦`);
        check(answer.every(({ by }) => named.has(by)), () => `点错了：${JSON.stringify(answer)}，该是 ${[...named]}`);
        if (redo) return;
        // 照着点名的一个个去掉，最后一定撤得了。
        let [rest, by] = [was, answer];
        for (let n = 0; by && n < 20; n += 1) {
          const out = new Set(by.map((each) => each.by));
          rest = rest.filter(({ id }) => !out.has(id));
          by = held(one, rest, rest.filter((each) => each !== edit));
        }
        check(by === null, '点名的都去掉了还撤不了');
        return;
      }
      const mixed = [...next].sort(() => r.int(3) - 1).map((each) => JSON.parse(JSON.stringify(each)));
      same(lookOfPlan(project(one, mixed), one), lookOfPlan(after, one), '同一组步，换个摆法、存下来再读就变了样');
      const again = redo ? next.filter((each) => each !== edit) : [...next, edit];
      same(lookOfPlan(project(one, again), one), lookOfPlan(before, one), '再倒回来不复原');
    });
  });
  for (const kind of ['撤', '重做', '撤拦', '重做拦']) assert.ok(count[kind] > 0, `${kind}一次都没考到`);
});

test('切点归右，留下的和剪掉的正好拼成原件；反查再投回来是原来那一段（规矩 2、3）', (t) => {
  rounds(t, (r, tally) => {
    const grid = r.pick(GRIDS), one = song(r, grid);
    let last = null;
    walk(r, one, grid, 8, ({ next }) => { last = next; });
    if (!last) return;
    const plan = project(one, last);
    if (plan.length === 0) return;
    const kept = plan.toThen([0, plan.length]), cut = last.flatMap(({ op }) => op.cut ?? []);
    const edges = [...new Set([0, u(one.length), ...[...kept, ...cut].flat().map(u)])].sort((a, b) => a - b);
    for (const [n, x] of edges.slice(0, -1).entries()) {
      const mid = Math.floor((x + edges[n + 1]) / 2);
      for (const at of [x, mid, edges[n + 1] - 1]) check(kept.filter((span) => has(span, at)).length === (cut.some((span) => has(span, at)) ? 0 : 1), () => `原件第 ${d(at)} 不是正好一处`);
    }
    // 接得上的都并好了：同一截东西不会切成两截交出去。
    const loose = (list, a, b) => list.some((one) => list.some((next) => one !== next && one.clip === next.clip && one.pass === next.pass && one[a][1] === next[a][0] && one[b][1] === next[b][0]));
    for (const [track, pieces] of plan.lanes) check(!loose(pieces, 'was', 'now'), () => `${track} 上有该并没并的：${JSON.stringify(pieces)}`);
    for (const list of [kept, plan.toNow([[0, one.length / 2], [one.length / 2, one.length]])]) check(list.every(([start], n) => n === 0 || start !== list[n - 1][1]), () => `该并没并：${JSON.stringify(list)}`);
    let past = 0;
    for (const [start, end] of kept) {
      same(plan.toThen([d(past), d(past + 1)])[0][0], start, '切点没归右边');
      past += u(end) - u(start);
      tally('切点');
    }
    for (let n = 0; n < 5; n += 1) {
      const span = spanOn(r, grid, plan.length);
      same(plan.toNow(plan.toThen(span)), [span], '反查再投回来变了');
    }
  });
});

test('变速处拍换秒再换回来，一格不差；秒数和按小段累加的一样', (t) => {
  rounds(t, (r) => {
    const one = { ...song(r, 0), unit: 'b' }, tempo = [[0, 40 + r.int(200), r.pick(['hold', 'line'])], ...[1, 2, 3].map(() => [d(r.int(u(40))), 40 + r.next() * 200, r.pick(['hold', 'line'])]).sort((a, b) => a[0] - b[0])];
    const edit = record(project({ ...one, tempo }, []), { do: 'move', time: spanOn(r, 0, 20), to: 30 }, 'a', []);
    const plan = project({ ...one, tempo }, [edit]);
    for (const table of [tempo, plan.tempo]) {
      const clock = clockOf('b', table);
      for (let n = 0; n < 8; n += 1) {
        const x = d(r.int(u(40)));
        same(clock.axis(clock.seconds(x)), x, '换回来差了');
      }
    }
    // 秒数照定义另算一遍：切成很多小段，每段当成匀速的加起来。
    const end = d(r.int(u(40))), cells = 4000, bpm = (x) => {
      const n = tempo.findLastIndex(([at]) => at <= x), [at, from, shape] = tempo[n], after = tempo[n + 1];
      return shape === 'line' && after ? from + ((after[1] - from) * (x - at)) / (after[0] - at) : from;
    };
    const summed = [0, ...tempo.map(([at]) => at), 40].filter((x) => x <= end).concat(end).reduce(([sum, last], x) => {
      for (let n = 0; n < cells && x > last; n += 1) sum += (60 * (x - last)) / cells / bpm(last + ((x - last) * (n + 0.5)) / cells);
      return [sum, x];
    }, [0, 0])[0];
    check(Math.abs(clockOf('b', tempo).seconds(end) - summed) < 1e-4, () => `到第 ${end} 拍该是 ${summed} 秒`);
    // 搬走的每一段带着自己的速度：现在这一段用的秒，和它在原件里用的一样。
    const [then, now] = [clockOf('b', tempo), clockOf('b', plan.tempo)];
    let past = 0;
    for (const [a, b] of plan.toThen([0, 40])) {
      const size = d(u(b) - u(a)), took = now.seconds(d(past + u(size))) - now.seconds(d(past));
      check(Math.abs(took - (then.seconds(b) - then.seconds(a))) < 1e-6, () => `第 ${a}–${b} 拍搬走以后快慢变了：${took}`);
      past += u(size);
    }
  });
});

// ---- 位置 ----

const docsOf = (t, edits, more = []) => new Map([['timeline', { src: t.src, t }], ...t.tracks.map(({ key }) => [`tracks/${key}`, {}]), ...edits.map((edit) => [`edits/${edit.id}`, edit]), ...more]);
const placesWith = (evidence = () => []) => placesFor({ index: (documents) => documents.get('timeline').t, evidence, names: { whole: '整首', clip: (key) => key } });
const FILE = '歌.dawproject';
const lineOf = (told, v) => writeAt({ file: FILE, v, path: told.path, blocks: told.blocks });
const readLine = (places, line, documents) => places.readPlace([readAt(line, [FILE])], documents).location;
/** 随手一处，写成地址交进去。 */
function somewhere(r, grid, t, plan) {
  const span = spanOn(r, grid, plan.length, plan.length).map((x) => `${x}${t.unit}`).join(':'), clip = r.pick(t.clips);
  const tracks = [...t.tracks].sort(() => r.int(3) - 1).slice(0, 1 + r.int(2)).map(({ key }) => key.replaceAll('%', '%25').replaceAll('+', '%2B')).join('+');
  const passes = materialOf(t, clip).passes, { pass } = r.pick(passes);
  return writeAt({ file: FILE, v: 1, ...[
    { path: ['time'], blocks: [span] }, { path: ['tracks', tracks], blocks: [span] }, { path: ['tracks', tracks], blocks: [span] },
    { path: ['clips', clip.key, ...(pass === undefined ? [] : [String(pass)])] }, { path: ['time'], blocks: [span.split(':')[0]] }, { path: ['tracks', tracks] }, { path: ['clips', clip.key] },
  ][r.int(7)] });
}
/** 读得出来就回位置；那一版里没有的回 null，别的错照抛。 */
const tryRead = (places, line, documents) => {
  try {
    return readLine(places, line, documents);
  } catch (error) {
    if (error.code !== 'not_found') throw error;
    return null;
  }
};

test('写出来的地址读回去是同一处，写不成一行的不给地址；轨换先后不影响（规矩 1）；插进来的不算，撤剪只还当初选中的（规矩 6）', (t) => {
  const places = placesWith();
  const count = rounds(t, (r, tally) => {
    const grid = r.pick(GRIDS), one = song(r, grid), spots = [];
    walk(r, one, grid, 10, ({ next, answer }) => {
      if (answer) return;
      const documents = docsOf(one, next), flipped = docsOf({ ...one, tracks: [...one.tracks].reverse() }, next), plan = project(one, next);
      if (plan.length === 0) return;
      const line = somewhere(r, grid, one, plan), location = tryRead(places, line, documents);
      if (location) spots.push(location);
      // 刚圈的那一段，亮的正好是那一段。
      const [, a, b] = /^[^#]+#(?:time|tracks)[^[]*\[([\d.]+)[bs]:([\d.]+)[bs]\]$/.exec(line) ?? [];
      if (a !== undefined) same(reveal(location, plan).targets.map(({ now }) => now).reduce(([x, y], [from, to]) => [Math.min(x, from), Math.max(y, to)]), [Number(a), Number(b)], `${line} 圈的和亮的不一样`);
      for (const spot of spots) {
        const told = places.tell(spot, documents);
        if (told.gone) tally('没了');
        else if (!told.path) {
          tally('写不成一行');
          check(told.note, '写不成一行，也没说在哪');
        } else {
          tally('写得出');
          const text = lineOf(told, 1);
          same(readLine(places, text, documents), spot, `${text} 读回来不是同一处`);
          same(readLine(places, text, flipped), spot, '轨换了先后就不是同一处');
        }
        if (!spot.parts || 'at' in spot.parts[0].time) continue;
        // 亮着的每一截，都是当初选中的那些还在的，一点不多、一点不少。
        onlyChosen(spot.parts, plan, reveal(spot, plan).targets);
      }
    });
  });
  for (const what of ['写得出', '写不成一行', '没了']) assert.ok(count[what] > ROUNDS / 10, `${what} 只考了 ${count[what]} 次`);
});
/** 现在的每一截头、尾、每半拍各问一点：那里的时刻、那里的内容亮不亮，和当初选没选中它一样。 */
function onlyChosen(parts, plan, targets) {
  const lit = (x, who) => targets.some(({ now, track, clip }) => track === who.track && clip === who.clip && has(now, x));
  const chosen = (x, who) => parts.some(({ time, track, clip }) => track === who.track && clip === who.clip && has([time.start, time.end], x));
  const points = new Set([...Array(Math.ceil(plan.length * 2)).keys()].map((n) => (n * M) / 2));
  for (const { now } of [...[...plan.lanes.values()].flat(), ...targets]) for (const x of [u(now[0]) - 1, u(now[0]), u(now[1]) - 1, u(now[1])]) if (x >= 0 && x < u(plan.length)) points.add(x);
  for (const x of points) {
    const home = u(plan.toThen([d(x), d(x + 1)])[0][0]);
    for (const who of [{}, ...[...plan.lanes.keys()].map((track) => ({ track }))]) check(lit(x, who) === chosen(home, who), () => `现在第 ${d(x)}（原 ${d(home)}）${JSON.stringify(who)} 亮得不对：${JSON.stringify(parts)}`);
    for (const [track, pieces] of plan.lanes) for (const { clip, was, now } of pieces) if (has(now, x)) check(lit(x, { track, clip }) === chosen(u(was[0]) + x - u(now[0]), { track, clip }), () => `${clip} 在现在第 ${d(x)} 亮得不对`);
  }
}

test('片段里的素材秒，写出来再读回来是逐位相等的同一段：拉伸过的、循环的、正变着速的都算', (t) => {
  const places = placesWith();
  rounds(t, (r, tally) => {
    const some = song(r, 0), clip = r.pick(some.clips), { passes } = materialOf(some, clip);
    // 一遍接一遍，不重不漏，头尾就是片段的头尾。
    same([passes[0].was[0], passes.at(-1).was[1]], clip.at, '几遍加起来不是整个片段');
    for (const [n, { was }] of passes.entries()) if (n > 0) same(was[0], passes[n - 1].was[1], '两遍之间有缝');
    // 整条轨上再叠一个，照时间就圈不出它，只能照素材写。
    const one = { ...some, clips: [...some.clips, { key: '叠着的', track: clip.track, at: [0, some.length], in: 0, out: 100 }] }, documents = docsOf(one, []);
    const { pass, was } = r.pick(passes), from = u(was[0]) + (r.int(4) ? r.int(u(was[1]) - u(was[0])) : 0), to = r.int(4) ? from + 1 + r.int(u(was[1]) - from) : u(was[1]);
    const spot = { src: one.src, parts: [{ time: { start: d(from), end: d(to) }, track: clip.track, clip: clip.key, ...(pass === undefined ? {} : { pass }) }] };
    const told = places.tell(spot, documents);
    check(told.path?.[0] === 'clips', () => `该照素材写：${JSON.stringify([spot, told])}`);
    same(readLine(places, lineOf(told, 1), documents), spot, `${lineOf(told, 1)} 读回来差了`);
    tally(`${clip.loop ? '循环' : '不循环'}${clip.stretch && clip.media ? '、拉伸过' : ''}`);
  });
});

// ---- 比两版、跟着走 ----

test('两版的差别：少的、多的、挪的和一点一点问的一样；跟批注说的碰没碰到和它一致，重启以后再算也一样（规矩 3）', (t) => {
  const places = placesWith();
  const count = rounds(t, (r, tally) => {
    const grid = r.pick(GRIDS), one = song(r, grid);
    let spot = null;
    walk(r, one, grid, 8, ({ was, next, plan, answer }) => {
      const after = project(one, next), delta = pair(plan, after), [old, now] = [sorted(was), sorted(next)];
      const back = pair(after, plan).map(({ was: a, now: b, ...more }) => ({ was: b, now: a, ...more })), key = (each) => JSON.stringify([each.was ?? null, each.now ?? null, each.moved ?? false]);
      same(new Set(delta.map(key)), new Set(back.map(key)), '倒过来比不一样');
      for (const { clip, x } of samples(one, [was, next], [plan, after])) {
        const [a, b] = [ask(old, clip, x), ask(now, clip, x)];
        const at = (list, side) => list.filter((each) => each[side]?.clip === clip.clip);
        const here = (p, from) => p.lanes.get(clip.track).filter((piece) => piece.clip === clip.clip && has(piece.was, from)).map(({ was: w, now: n }) => u(n[0]) + from - u(w[0]))[0];
        const [pa, pb] = [here(plan, x), here(after, x)];
        const link = at(delta, pa === undefined ? 'now' : 'was').find((each) => (pa === undefined ? pb !== undefined && !each.was && has(each.now.at, pb) : has(each.was.at, pa) && (!each.now || pb !== undefined)));
        if (a.heard && !b.heard) check(at(delta, 'was').some((each) => !each.now && has(each.was.at, pa)), '少了的没说');
        if (!a.heard && b.heard) check(link && !link.was, '多出来的没说');
        if (a.heard && b.heard) check(at(delta, 'was').some((each) => each.now && has(each.was.at, pa) && u(each.now.at[0]) + pa - u(each.was.at[0]) === pb && Boolean(each.moved) === (a.on !== b.on)), () => `${clip.clip} 的 ${d(x)} 对错了`);
      }
      check(delta.every(({ sure }) => sure === undefined), '同一份原件里没有说不准的');
      if (answer) return;
      const documents = { before: docsOf(one, was), after: docsOf(one, next) };
      if (spot) {
        const step = { path: 'timeline', before: documents.before.get('timeline'), after: documents.after.get('timeline'), documents };
        const went = places.follow(spot, step);
        check(went.location === spot, '只剪只挪，位置不该动');
        const reread = (map) => new Map(JSON.parse(JSON.stringify([...map])));
        const fresh = placesWith().follow(JSON.parse(JSON.stringify(spot)), { ...step, documents: { before: reread(documents.before), after: reread(documents.after) } });
        same([fresh.touched, fresh.rough, fresh.location], [went.touched, went.rough, spot], '重启以后算的不一样');
        const want = changed(spot, one, [old, now], [plan, after]);
        same(went.touched, want, `${JSON.stringify(spot)} 碰没碰到`);
        tally(want ? '碰到了' : '没碰到');
      }
      if (after.length > 0 && (!spot || r.int(3) === 0)) spot = tryRead(places, somewhere(r, grid, one, after), documents.after) ?? spot;
    });
  });
  assert.ok(count.碰到了 > ROUNDS / 20 && count.没碰到 > ROUNDS / 20, JSON.stringify(count));
});

/** 一处的内容变没变，另算一遍：说着内容的，看听不听得到变没变；说着时间的，看那里的时刻在不在、上面放着什么变没变。 */
function changed(spot, t, steps, plans) {
  const parts = spot.parts ?? (spot.tracks ? spot.tracks.map((track) => ({ track, time: { start: 0, end: t.length } })) : t.clips.filter(({ key }) => key === spot.clip).map(({ track, at }) => ({ track, clip: spot.clip, time: { start: at[0], end: at[1] } })));
  const edges = plans.flatMap((plan) => [...plan.lanes.values()].flat().flatMap(({ now }) => now.flatMap((x) => [u(x) - 1, u(x)])).filter((x) => x >= 0 && x < u(plan.length)).map((x) => u(plan.toThen([d(x), d(x + 1)])[0][0])));
  const sounds = (plan, home, track) => {
    const [at] = plan.toNow([[d(home), d(home + 1)]]);
    return at && [...plan.lanes].filter(([key]) => track === undefined || key === track).flatMap(([, pieces]) => pieces.filter(({ now }) => has(now, u(at[0]))).map(({ clip, was, now }) => `${clip} ${u(was[0]) + u(at[0]) - u(now[0])}`)).sort();
  };
  return parts.some(({ time, track, clip }) => {
    const span = 'at' in time ? [time.at, d(u(time.at) + 1)] : [time.start, time.end];
    if (clip !== undefined) {
      // 这一处自己的头尾也要问：它比半拍还短、整个落在删掉的一段里时，别的点一个都不在它里头（种子 14068、16388）。
      const own = [u(span[0]), u(span[1]) - 1].map((x) => ({ clip: { clip, track }, x }));
      return [...own, ...samples(t, steps, plans).filter((one) => one.clip.clip === clip && has(span, one.x))].some((one) => ask(steps[0], one.clip, one.x).heard !== ask(steps[1], one.clip, one.x).heard);
    }
    const points = [u(span[0]), u(span[1]) - 1, ...edges, ...steps.flat().flatMap(({ op }) => (op.cut ?? []).flatMap(([a, b]) => [u(a), u(b) - 1])), ...Array.from({ length: t.length * 2 }, (_, n) => (n * M) / 2)];
    return [...new Set(points)].some((x) => has(span, x) && !isDeepStrictEqual(sounds(plans[0], x, track), sounds(plans[1], x, track)));
  });
}

/** 换一份原件：开头加几拍，轨和片段都换了键，有的片段真删了。另回一份写明凭什么的对应。 */
function another(r, t) {
  const shift = 1 + r.int(5), name = (key) => `新${key}`, gone = t.clips.filter(() => r.int(4) === 0).map(({ key }) => key);
  const move = (span) => span.map((x) => d(u(x) + u(shift)));
  const next = { ...t, src: '丙', length: t.length + shift, tempo: [], tracks: t.tracks.map(({ key }) => ({ key: name(key), name: key })), clips: t.clips.filter(({ key }) => !gone.includes(key)).map((clip) => ({ ...clip, key: name(clip.key), track: name(clip.track), at: move(clip.at) })) };
  const edge = (from, to, span) => ({ from: { ...from, time: { start: span[0], end: span[1] } }, to: to && { ...to, time: { start: move(span)[0], end: move(span)[1] } }, points: [[span[0], move(span)[0]], [span[1], move(span)[1]]], why: '造的' });
  const edges = [
    edge({}, {}, [0, t.length]), ...t.tracks.map(({ key }) => edge({ track: key }, { track: name(key) }, [0, t.length])),
    ...t.clips.map(({ key, track, at }) => edge({ track, clip: key }, gone.includes(key) ? null : { track: name(track), clip: name(key) }, at)),
  ];
  return { next, edges, gone };
}

test('换了原件：有凭据的照凭据走，确证没了的才说没了；抽掉凭据只会说不准，不会变成没了（规矩 7）；换回来还是原来那一处', (t) => {
  const count = rounds(t, (r, tally) => {
    const grid = r.pick(GRIDS), one = { ...song(r, grid), unit: 's', tempo: [] }, { next, edges, gone } = another(r, one);
    const dropped = edges.filter(() => r.int(3) === 0), proof = edges.filter((edge) => !dropped.includes(edge)).map((edge) => (r.int(4) === 0 ? { ...edge, sure: 'likely' } : edge));
    const places = placesWith(() => proof), documents = { before: docsOf(one, []), after: docsOf(next, []) };
    const plan = project(one, []), location = tryRead(places, somewhere(r, grid, one, plan), documents.before);
    if (!location) return;
    const step = (before, after) => ({ path: 'timeline', before: before.get('timeline'), after: after.get('timeline'), documents: { before, after } });
    const went = places.follow(location, step(documents.before, documents.after)), told = places.tell(went.location, documents.after);
    const keys = location.tracks?.map((track) => ({ track })) ?? (location.clip === undefined ? location.parts : [{ clip: location.clip }]);
    const edgeOf = ({ track, clip }, list) => list.find(({ from }) => from.clip === clip && (clip !== undefined || from.track === track));
    const unknown = keys.some((key) => !edgeOf(key, proof)), dead = keys.every(({ clip }) => clip !== undefined && gone.includes(clip)), guessed = keys.some((key) => edgeOf(key, proof)?.sure);
    if (unknown) {
      tally('说不准');
      same([went.location === location, went.touched, went.rough, told.sure, told.gone], [true, true, true, 'guess', undefined], '没凭据的该说不准');
    } else if (dead) {
      tally(guessed ? '推着没了' : '没了');
      same([told.gone, told.sure], guessed ? [undefined, 'guess'] : [true, undefined], '确证没了的');
    } else {
      tally(guessed ? '推的' : '准的');
      same([told.sure, told.gone], [guessed ? 'likely' : undefined, undefined], '认到了的');
      if (told.path) same(readLine(places, lineOf(told, 2), documents.after), { src: went.location.as.src, ...JSON.parse(JSON.stringify(went.location.as)) }, '新地址读回来不是同一处');
    }
    for (const { was, sure } of pair(plan, project(next, []), proof).filter((each) => each.was && !each.now)) check(sure === 'guess' || gone.includes(was.clip), () => `没凭据说没了：${JSON.stringify(was)}`);
    // 换回原件：当初那一处一个字没动，照旧是准的。
    const home = places.follow(went.location, step(documents.after, documents.before)), again = places.tell(home.location, documents.before), first = places.tell(location, documents.before);
    same([again.path, again.blocks, again.sure], [first.path, first.blocks, undefined], '换回来不是原来那一处');
    check(cellsOf(proof).length === proof.length, '不争的凭据不该少');
  });
  for (const what of ['说不准', '没了', '准的', '推的']) assert.ok(count[what] > 0, `${what} 一次都没考到`);
});
