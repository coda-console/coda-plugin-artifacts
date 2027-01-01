// 三维的「藏和只看它」：纯函数那一层（lib/three-d/shown.mjs）。表是随机造的，种子印出来。
import assert from 'node:assert/strict';
import test from 'node:test';
import { threeDFormat } from '../plugin/lib/formats/three-d.mjs';
import { threeDPlaces } from '../plugin/lib/formats/three-d-places.mjs';
import { readGlb } from '../plugin/lib/three-d/glb.mjs';
import { matchParts, tableOf } from '../plugin/lib/three-d/parts.mjs';
import * as rules from '../plugin/lib/three-d/shown.mjs';
import { threeD } from '../plugin/view/host/formats/three-d.mjs';
import { builder } from './fixtures/three-d/make.mjs';

const { ALL, carryShown, hide, MOST, only, readShown, seenIn, show, shownAt, stateOf, writeShown } = rules;
const ROUNDS = Number(process.env.THREE_D_SHOWN_ROUNDS ?? 400);
const SEED = Number(process.env.THREE_D_SHOWN_SEED ?? 20270101);

/** rows: [节点号, 上一层节点号或 null, 自己网格的三角形数]。上层的 tris 含下层的。 */
function tableOfRows(rows, src = 'abcdef0123456789ff') {
  const tris = new Map(rows.map(([id, , own]) => [id, own]));
  for (const [id, up] of [...rows].reverse()) if (up !== null) tris.set(up, tris.get(up) + tris.get(id));
  const at = new Map();
  const table = new Map([['model', { src }]]);
  for (const [id, up] of rows) {
    at.set(up, (at.get(up) ?? -1) + 1);
    table.set(`parts/${id}`, { name: `n${id}`, up, at: at.get(up), tris: tris.get(id) });
  }
  return table;
}

// 椅子（自己没有网格）：靠背、座面；地板。
const ROOM = tableOfRows([[1, null, 0], [4, null, 2], [2, 1, 12], [3, 1, 12]]);
const CHAIR = 'parts/1', BACK = 'parts/2', SEAT = 'parts/3', FLOOR = 'parts/4';

function randomOf(seed) {
  let s = seed >>> 0 || 1;
  return (n) => {
    s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    return s % n;
  };
}
function randomRows(next) {
  const size = 1 + next(30), rows = [];
  for (let i = 0; i < size; i += 1) {
    const id = 10 + i;
    const up = i > 0 && next(3) > 0 ? 10 + next(i) : null;
    rows.push([id, up, next(4) === 0 ? 0 : 1 + next(5)]);
  }
  // 没有下层的得有自己的网格，不然不成一件。
  for (const row of rows) if (row[2] === 0 && !rows.some(([, up]) => up === row[0])) row[2] = 1;
  return rows;
}
const idsOf = (table) => [...table.keys()].filter((path) => path !== 'model');
const chainOf = (table, part) => {
  const out = [];
  for (let at = part; table.has(at) && at !== 'model'; at = `parts/${table.get(at).up}`) out.push(at);
  return out;
};
const under = (table, part) => idsOf(table).filter((one) => chainOf(table, one).includes(part));
const meshed = new WeakMap();
const hasMesh = (table, part) => {
  let known = meshed.get(table);
  if (!known) meshed.set(table, known = new Map());
  if (!known.has(part)) known.set(part, table.get(part).tris > idsOf(table).filter((one) => `parts/${table.get(one).up}` === part).reduce((sum, one) => sum + table.get(one).tris, 0));
  return known.get(part);
};

/** 笨办法：每件记两个真假（没被藏、在只看的里头）。 */
function naive(table) {
  const on = new Map(), looked = new Map();
  let soloing = false;
  const reset = () => {
    for (const part of idsOf(table)) { on.set(part, true); looked.set(part, true); }
    soloing = false;
  };
  reset();
  return {
    hide(parts) {
      for (const part of parts) for (const one of under(table, part)) on.set(one, false);
    },
    show(parts) {
      for (const part of parts) {
        for (const one of [...under(table, part), ...chainOf(table, part)]) on.set(one, true);
        if (soloing && !looked.get(part)) for (const one of under(table, part)) looked.set(one, true);
      }
    },
    only(parts) {
      reset();
      soloing = parts.length > 0;
      for (const part of idsOf(table)) looked.set(part, !soloing || chainOf(table, part).some((one) => parts.includes(one)));
    },
    seen: (part) => (part === 'model' ? !soloing : on.get(part) && looked.get(part)),
  };
}

test('藏了椅子，再露出靠背：座面还藏着', () => {
  const hidden = hide(ROOM, ALL, [CHAIR]);
  assert.deepEqual(hidden, { hidden: [CHAIR], solo: [] });
  assert.equal(seenIn(ROOM, hidden)(BACK), false);
  const shown = show(ROOM, hidden, [BACK]);
  const seen = seenIn(ROOM, shown);
  assert.deepEqual([seen(BACK), seen(SEAT), seen(FLOOR)], [true, false, true]);
  assert.deepEqual(shown, { hidden: [SEAT], solo: [] });
  assert.deepEqual([stateOf(ROOM, shown, CHAIR), stateOf(ROOM, shown, BACK), stateOf(ROOM, shown, SEAT)], ['some', 'on', 'off']);
});

test('只看着靠背时藏它：还是只看着它，不会变成全露着', () => {
  const shown = hide(ROOM, only([BACK]), [BACK]);
  assert.deepEqual(shown, { hidden: [BACK], solo: [BACK] });
  const seen = seenIn(ROOM, shown);
  assert.deepEqual([seen(BACK), seen(SEAT), seen(FLOOR), seen('model')], [false, false, false, false]);
  // 只看着的时候露一件不在里头的：加进去，原来看着的还在。
  const more = show(ROOM, only([BACK]), [FLOOR]);
  assert.deepEqual(more, { hidden: [], solo: [BACK, FLOOR] });
  // 没在只看时 show 不动 solo。
  assert.deepEqual(show(ROOM, ALL, [FLOOR]), { hidden: [], solo: [] });
});

test('藏上层时底下记着的去掉；不归任何一件的网格只在没有只看着时看得见', () => {
  assert.deepEqual(hide(ROOM, hide(ROOM, ALL, [BACK]), [CHAIR]), { hidden: [CHAIR], solo: [] });
  assert.equal(seenIn(ROOM, hide(ROOM, ALL, [CHAIR]))('model'), true);
  assert.equal(seenIn(ROOM, only([BACK]))('model'), false);
  assert.equal(seenIn(ROOM, show(ROOM, only([BACK]), ['model']))('model'), true);
});

test('读：缺的当空，表里没有的号、不是这一份原件说的号丢掉', () => {
  assert.deepEqual(readShown(undefined, ROOM), { hidden: [], solo: [] });
  assert.deepEqual(readShown({ hidden: [BACK, 'parts/99', 'model', 7, BACK], solo: 'x' }, ROOM), { hidden: [BACK], solo: [] });
  assert.deepEqual(readShown({ hidden: [BACK, CHAIR] }, ROOM), { hidden: [CHAIR], solo: [] });
  assert.deepEqual(readShown({ src: 'abcdef0123456789', hidden: [BACK] }, ROOM), { hidden: [BACK], solo: [] });
  assert.deepEqual(readShown({ src: '0000000000000000', hidden: [BACK] }, ROOM), { hidden: [], solo: [] });
  assert.deepEqual(writeShown(ALL), {});
  assert.deepEqual(writeShown({ hidden: [BACK], solo: [] }), { hidden: [BACK] });
});

test('照一处看：带了 turn 用它的，没带用眼前的，说着的那一件总露出来', () => {
  const now = { hidden: [FLOOR], solo: [] };
  const turn = { yaw: 0, pitch: 0, dist: 1, target: [0, 0, 0] };
  assert.deepEqual(shownAt(ROOM, { part: BACK }, now), { hidden: [FLOOR], solo: [] });
  assert.deepEqual(shownAt(ROOM, { part: BACK, turn }, now), { hidden: [], solo: [] });
  assert.deepEqual(shownAt(ROOM, { part: BACK, turn, hidden: [CHAIR] }, now), { hidden: [SEAT], solo: [] });
  assert.deepEqual(shownAt(ROOM, { part: FLOOR }, now), { hidden: [], solo: [] });
  // 说的那一件本来看得见：它底下当时藏着的照旧藏着。
  assert.deepEqual(shownAt(ROOM, { part: CHAIR, turn, hidden: [SEAT] }, ALL), { hidden: [SEAT], solo: [] });
  // 整个模型上的一点落在不归任何一件的网格上：只看着的放开。整个模型（没带点）照当时的。
  assert.deepEqual(shownAt(ROOM, { part: 'model', turn, solo: [BACK], point: [0, 0, 0] }, ALL), { hidden: [], solo: [] });
  assert.deepEqual(shownAt(ROOM, { part: 'model', turn, solo: [BACK] }, ALL), { hidden: [], solo: [BACK] });
});

test('只看着靠背：说椅子的那一处算露着，点它看法不换；说在坐面上那一点照旧算看不见', () => {
  const back = only([BACK]), point = [0, 0, 0];
  assert.deepEqual(shownAt(ROOM, { part: CHAIR }, back), back);
  assert.deepEqual(shownAt(ROOM, { part: CHAIR }, hide(ROOM, ALL, [BACK])), { hidden: [BACK], solo: [] });
  // 带着点的照那一点落在哪一件上：坐面没画就把坐面露出来，靠背画着就不动。
  assert.deepEqual(shownAt(ROOM, { part: CHAIR, point }, back, SEAT), { hidden: [], solo: [BACK, SEAT] });
  assert.deepEqual(shownAt(ROOM, { part: CHAIR, point }, back, BACK), back);
  // 说不出落在哪一件的（后台画图、助手指的）照这一件自己画不画，宁可多露。
  assert.deepEqual(shownAt(ROOM, { part: CHAIR, point }, back), { hidden: [], solo: [CHAIR] });
  // 一片都没露着的整件露出来。
  assert.deepEqual(shownAt(ROOM, { part: CHAIR, point }, only([FLOOR]), SEAT), { hidden: [], solo: [FLOOR, CHAIR] });
  const shows = rules.showsIn(ROOM, back);
  assert.deepEqual(
    [shows({ part: CHAIR }), shows({ part: CHAIR, point }, SEAT), shows({ part: CHAIR, point }, BACK), shows({ part: FLOOR }), shows({ part: 'model' }), shows({ part: 'model', point })],
    [true, false, true, false, true, false],
  );
});

test('换过号以后藏着的成了上下层：只记上面那件，和读进来的同一个样子', () => {
  const found = new Map([[BACK, { to: CHAIR, sure: false }], [FLOOR, { to: SEAT, sure: false }]]);
  assert.deepEqual(carryShown({ hidden: [BACK, FLOOR], solo: [] }, found, ROOM), { shown: { hidden: [CHAIR], solo: [] }, lost: 0 });
});

/** 数走了几步：读表一次、过一项各算一步。 */
class Counting extends Map {
  steps = 0;
  get(key) { this.steps += 1; return super.get(key); }
  has(key) { this.steps += 1; return super.has(key); }
  *[Symbol.iterator]() { for (const entry of super.entries()) { this.steps += 1; yield entry; } }
}
/** 两千件、四百层深：一条四百节的链，每节另挂四件。 */
function deepRows() {
  const rows = [];
  for (let i = 0; i < 400; i += 1) {
    rows.push([i, i === 0 ? null : i - 1, 1]);
    for (let k = 0; k < 4; k += 1) rows.push([1000 + i * 4 + k, i, 1]);
  }
  return rows;
}

test('两千件、四百层深：全清单的勾加画面挂一遍只走几倍表那么多步，再问一遍不走', () => {
  const table = new Counting(tableOfRows(deepRows()));
  const parts = [...table.keys()].filter((path) => path !== 'model');
  const ask = () => {
    const shown = { hidden: ['parts/200'], solo: [] };
    const states = parts.map((part) => stateOf(table, shown, part));
    return [states, parts.filter(seenIn(table, shown)).length];
  };
  const [states, seen] = ask();
  const first = table.steps;
  ask();
  console.log(`# 走了几步：头一遍 ${first}，再一遍 ${table.steps - first}（表 ${table.size} 项）`);
  assert.equal(parts.length, 2000);
  assert.deepEqual([states[0], seen], ['some', 1000]);
  assert.ok(first <= 6 * table.size, `头一遍走了 ${first} 步`);
  assert.equal(table.steps, first, '同一份藏法同一张表，再问又走了');
});

/** 照定义一件一件硬算。不引产品里的函数。 */
const plain = {
  draws(table, { hidden, solo }, part) {
    if (part === 'model') return solo.length === 0;
    const chain = chainOf(table, part);
    return !chain.some((one) => hidden.includes(one)) && (solo.length === 0 || chain.some((one) => solo.includes(one)));
  },
  meshes(table, part) {
    if (part !== 'model') return under(table, part).filter((one) => hasMesh(table, one));
    const roots = idsOf(table).filter((one) => table.get(one).up === null).reduce((sum, one) => sum + table.get(one).tris, 0);
    return [...idsOf(table).filter((one) => hasMesh(table, one)), ...(table.get('model').tris > roots ? ['model'] : [])];
  },
  state(table, shown, part) {
    const meshes = this.meshes(table, part), count = meshes.filter((one) => this.draws(table, shown, one)).length;
    if (meshes.length === 0) return this.draws(table, shown, part) ? 'on' : 'off';
    return count === meshes.length ? 'on' : count === 0 ? 'off' : 'some';
  },
};

test(`随机：随便几张表、随便藏，两个问题和照定义硬算的一字不差（种子 ${SEED}，${ROUNDS} 轮）`, () => {
  for (let round = 0; round < ROUNDS; round += 1) {
    const next = randomOf(SEED + round * 15485863);
    // 每五十轮来一张深的：一条链，隔几节才有自己的网格。
    const rows = round % 50 === 0 ? Array.from({ length: 80 }, (_, i) => [10 + i, i === 0 ? null : 9 + i, i % 3 === 0 || i === 79 ? 1 : 0]) : randomRows(next);
    const made = tableOfRows(rows);
    const roots = rows.filter(([, up]) => up === null).reduce((sum, [id]) => sum + made.get(`parts/${id}`).tris, 0);
    made.set('model', { src: 'abcdef0123456789ff', tris: roots + next(2) });
    // 打乱先后：记录拼回来的表不保证上层在前。
    const entries = [...made];
    for (let i = entries.length - 1; i > 0; i -= 1) { const j = next(i + 1); [entries[i], entries[j]] = [entries[j], entries[i]]; }
    const table = new Map(entries), parts = idsOf(table);
    const few = () => [...new Set(Array.from({ length: next(5) }, () => parts[next(parts.length)]))];
    for (let turn = 0; turn < 6; turn += 1) {
      // 直接随便两列：上下层都在、只看着的在藏着的底下，都有。
      const shown = { hidden: few(), solo: next(2) === 0 ? few() : [] };
      const where = () => `种子 ${SEED}，第 ${round} 轮：${JSON.stringify(rows)} ${JSON.stringify(shown)}`;
      const seen = seenIn(table, shown), shows = rules.showsIn(table, shown);
      for (const part of [...parts, 'model']) {
        assert.equal(seen(part), plain.draws(table, shown, part), `画不画 ${part}\n${where()}`);
        const state = plain.state(table, shown, part);
        assert.equal(stateOf(table, shown, part), state, `勾 ${part}\n${where()}`);
        assert.equal(shows({ part }), state !== 'off', `露着没有 ${part}\n${where()}`);
        const on = next(2) === 0 ? under(table, part)[next(Math.max(1, under(table, part).length))] : undefined;
        assert.equal(shows({ part, point: [0, 0, 0] }, on), plain.draws(table, shown, on ?? part), `带点的 ${part} ${on}\n${where()}`);
      }
      // 照一处看完，那一处一定看得见；本来就看得见的，一样不动。
      const part = parts[next(parts.length)], point = next(2) === 0 ? [0, 0, 0] : undefined;
      const on = point && next(2) === 0 ? under(table, part)[next(under(table, part).length)] : undefined;
      const place = { part, ...(point ? { point } : {}) };
      const now = readShown(shown, table), after = shownAt(table, place, now, on);
      assert.equal(rules.showsIn(table, after)(place, on), true, `照 ${part} ${on} 看完还看不见\n${where()}`);
      if (rules.showsIn(table, now)(place, on)) assert.deepEqual(after, now, where());
    }
  }
});

test('换了文件：认得到的换过去，推的也算，认不到的放回来；只看着的有一件认不到就全露着', () => {
  const found = new Map([[BACK, { to: BACK, sure: true }], [SEAT, { to: 'parts/9', sure: false }], [FLOOR, { to: null }]]);
  assert.deepEqual(carryShown({ hidden: [BACK, SEAT, FLOOR], solo: [] }, found, ROOM), { shown: { hidden: [BACK, 'parts/9'], solo: [] }, lost: 1 });
  assert.deepEqual(carryShown({ hidden: [], solo: [BACK, FLOOR] }, found, ROOM), { shown: { hidden: [], solo: [] }, lost: 1 });
  assert.deepEqual(carryShown({ hidden: [], solo: [BACK, SEAT] }, found, ROOM), { shown: { hidden: [], solo: [BACK, 'parts/9'] }, lost: 0 });
  assert.deepEqual(carryShown({ hidden: [], solo: [BACK] }, found, ROOM), { shown: { hidden: [], solo: [BACK] }, lost: 0 });
});

test('重新编过号的同一份：藏着的、只看着的还是那几件；认不到的那一件露出来，数得对', () => {
  const x = { 椅子: 0, 桌子: 4, 灯: 8, 床: 12 };
  const room = (names) => {
    const b = builder();
    b.roots(b.node({ name: 'room' }, names.map((name) => b.node({ name, translation: [x[name], 0, 0], mesh: b.mesh([b.shape([1, 1, 1], 4 + x[name])]) }))));
    return tableOf(readGlb(b.bytes()).json, { src: 'a' });
  };
  const before = room(['椅子', '桌子', '灯', '床']), after = room(['灯', '椅子', '桌子']);
  const at = (table, name) => [...table].find(([path, data]) => path !== 'model' && data.name === name)[0];
  const found = matchParts(before, after);
  // 号都换了，一件都算不得准。
  assert.deepEqual(['椅子', '桌子', '灯'].map((name) => found.get(at(before, name))), ['椅子', '桌子', '灯'].map((name) => ({ to: at(after, name), sure: false })));
  const old = (...names) => names.map((name) => at(before, name)), now = (...names) => names.map((name) => at(after, name));
  assert.deepEqual(carryShown({ hidden: old('椅子', '灯'), solo: [] }, found, after), { shown: { hidden: now('椅子', '灯'), solo: [] }, lost: 0 });
  assert.deepEqual(carryShown({ hidden: [], solo: old('桌子', '灯') }, found, after), { shown: { hidden: [], solo: now('桌子', '灯') }, lost: 0 });
  assert.deepEqual(carryShown({ hidden: old('椅子', '床'), solo: [] }, found, after), { shown: { hidden: now('椅子'), solo: [] }, lost: 1 });
  assert.deepEqual(carryShown({ hidden: [], solo: old('桌子', '床') }, found, after), { shown: { hidden: [], solo: [] }, lost: 1 });
});

test('挪一下让小件并进别的件：藏着它不会连那一整件一起藏起来', () => {
  // 靠背抬着的时候自己是一件；放回原处，两片就只是椅子拆开的网格，合成一件。
  const room = (lift) => {
    const b = builder();
    const piece = (name, translation, tris) => b.node({ name, ...(translation ? { translation } : {}), mesh: b.mesh([b.shape([1, 1, 1], tris)]) });
    b.roots(b.node({ name: 'room' }, [b.node({ name: '椅子' }, [piece('靠背', lift && [0, lift, 0], 4), piece('座面', null, 8)]), piece('桌子', [5, 0, 0], 6)]));
    return threeDFormat.parse(b.bytes()).documents;
  };
  const before = room(2), after = room(0);
  const at = (table, name) => [...table].find(([path, data]) => path !== 'model' && data.name === name)?.[0];
  const [back, seat, chair, desk] = ['靠背', '座面', '椅子', '桌子'].map((name) => at(before, name));
  assert.deepEqual([at(after, '靠背'), at(after, '椅子')], [undefined, chair], '前提：靠背、座面并进了椅子');
  const found = matchParts(before, after);
  const into = { to: chair, sure: false, into: true };
  assert.deepEqual([back, seat, chair, desk].map((path) => found.get(path)), [into, into, { to: chair, sure: true }, { to: desk, sure: true }]);
  const carried = carryShown({ hidden: [back], solo: [] }, found, after);
  assert.deepEqual(carried, { shown: { hidden: [], solo: [] }, lost: 1 });
  assert.equal(seenIn(after, carried.shown)(chair), true);
  assert.deepEqual(carryShown({ hidden: [], solo: [back, desk] }, found, after), { shown: { hidden: [], solo: [] }, lost: 1 });
  assert.deepEqual(carryShown({ hidden: [chair], solo: [] }, found, after), { shown: { hidden: [chair], solo: [] }, lost: 0 });
  // 批注照旧跟到它现在归着的那一件上，当时藏着的那一件露出来。
  const place = { part: back, src: before.get('model').src.slice(0, 16), hidden: [back] };
  const step = { path: 'model', before: before.get('model'), after: after.get('model'), documents: { before, after } };
  const went = threeDPlaces.follow(place, step).location;
  assert.deepEqual([went.part, went.sure, 'hidden' in went], [chair, 'likely', false]);
});

test('两列合计最多 200：藏不下回 null；露总做得成，兄弟太多就把上层整个露出来', () => {
  assert.equal(MOST, 200);
  // 一个上层底下 300 件，再加 250 件平铺的。
  const rows = [[1, null, 0]];
  for (let i = 0; i < 300; i += 1) rows.push([100 + i, 1, 1]);
  for (let i = 0; i < 250; i += 1) rows.push([1000 + i, null, 1]);
  const table = tableOfRows(rows);
  const flat = Array.from({ length: 250 }, (_, i) => `parts/${1000 + i}`);
  assert.equal(hide(table, ALL, flat), null);
  assert.equal(only(flat), null);
  const full = hide(table, ALL, flat.slice(0, 200));
  assert.equal(full.hidden.length, 200);
  assert.equal(hide(table, full, [flat[200]]), null);
  const opened = show(table, hide(table, ALL, ['parts/1']), ['parts/100']);
  assert.deepEqual(opened, { hidden: [], solo: [] });
  // 只看着 200 件时再露一件：放不下了，整个放开只看着的。
  const more = show(table, only(flat.slice(0, 200)), [flat[200]]);
  assert.deepEqual(more, { hidden: [], solo: [] });
  assert.equal(seenIn(table, more)(flat[200]), true);
});

test('2,000 件、号是五位数、藏满 200 处：写出来的位置和停在哪都不超过 4,096 字', () => {
  const rows = Array.from({ length: 2000 }, (_, i) => [90000 + i, null, 1]);
  const table = tableOfRows(rows);
  const parts = rows.slice(-200).map(([id]) => `parts/${id}`);
  const shown = hide(table, ALL, parts);
  const place = {
    part: 'parts/91999', src: 'abcdef0123456789', words: '零'.repeat(100), point: [-1.234e-5, -1.234e-5, -1.234e-5], normal: [-0.5774, -0.5774, -0.5774],
    turn: { yaw: -3.14159, pitch: -1.570796, dist: 12345.678901, target: [-12345.678901, -12345.678901, -12345.678901] },
    clip: '段'.repeat(200), time: 1234567.89, ...writeShown(shown), sure: 'likely',
  };
  const length = JSON.stringify(place).length;
  assert.ok(length <= 4096, `位置 ${length} 字`);
  assert.deepEqual(readShown(JSON.parse(JSON.stringify(place)), table), shown);
});

test(`随机：藏、露、只看它随便来一串，和笨办法一直一样（种子 ${SEED}，${ROUNDS} 轮）`, () => {
  for (let round = 0; round < ROUNDS; round += 1) {
    const next = randomOf(SEED + round * 7919);
    const table = tableOfRows(randomRows(next)), parts = idsOf(table), slow = naive(table);
    let shown = ALL;
    const steps = [];
    const some = () => Array.from({ length: 1 + next(3) }, () => parts[next(parts.length)]);
    for (let step = 0; step < 20; step += 1) {
      const kind = ['hide', 'show', 'only', 'all'][next(7) % 4];
      const picked = some();
      steps.push([kind, picked]);
      if (kind === 'hide') { shown = hide(table, shown, picked); slow.hide(picked); }
      else if (kind === 'show') { shown = show(table, shown, picked); slow.show(picked); }
      else if (kind === 'only') { shown = only(picked); slow.only(picked); }
      else { shown = ALL; slow.only([]); }
      const where = () => `种子 ${SEED}，第 ${round} 轮：${JSON.stringify([...table].map(([k, v]) => [k, v.up]))} ${JSON.stringify(steps)}`;
      const seen = seenIn(table, shown);
      for (const part of [...parts, 'model']) assert.equal(seen(part), slow.seen(part), `${part}\n${where()}`);
      if (kind === 'show') for (const part of picked) assert.equal(seen(part), true, where());
      if (kind === 'hide') for (const part of picked) assert.equal(seen(part), false, where());
      for (const part of parts) {
        const meshes = under(table, part).filter((one) => hasMesh(table, one));
        const count = meshes.filter((one) => slow.seen(one)).length;
        assert.equal(stateOf(table, shown, part), count === meshes.length ? 'on' : count === 0 ? 'off' : 'some', `${part}\n${where()}`);
      }
      // 记着的两列：没有谁是谁的上层，合计不超过线，写出去再读回来还是它。
      assert.ok(shown.hidden.every((one) => chainOf(table, one).slice(1).every((up) => !shown.hidden.includes(up))), where());
      assert.ok(shown.hidden.length + shown.solo.length <= MOST, where());
      assert.deepEqual(readShown(writeShown(shown), table), { hidden: [...shown.hidden], solo: [...shown.solo] }, where());
    }
  }
});

test(`随机：换文件，认得到的（推的也算）看得见的还是同一批；有认不到的，只会多露，不会多藏（种子 ${SEED}）`, () => {
  for (let round = 0; round < ROUNDS; round += 1) {
    const next = randomOf(SEED + round * 104729);
    const rows = randomRows(next), table = tableOfRows(rows), parts = idsOf(table);
    let shown = ALL;
    for (let step = 0; step < 4; step += 1) {
      const picked = [parts[next(parts.length)], parts[next(parts.length)]];
      shown = next(3) === 0 ? only(picked) : next(2) === 0 ? show(table, shown, picked) : hide(table, shown, picked);
    }
    // 换一份：同样的层级，有些件换了号（推的），有些认丢了（新的那份里换成别的号）。
    const shaky = next(2) === 0;
    const renamed = new Map(rows.map(([id]) => [id, shaky && next(3) === 0 ? id + 500 : id]));
    const after = tableOfRows(rows.map(([id, up, own]) => [renamed.get(id), up === null ? null : renamed.get(up), own]));
    const found = new Map(rows.map(([id]) => {
      const to = renamed.get(id);
      // 并进去了的：认到的是现在归着的那一件（这里随手挑一件），不是它自己。
      if (next(6) === 0) return [`parts/${id}`, { to: `parts/${renamed.get(rows[next(rows.length)][0])}`, sure: false, into: true }];
      return [`parts/${id}`, to === id ? { to: `parts/${to}`, sure: true } : next(2) === 0 ? { to: `parts/${to}`, sure: false } : { to: null }];
    }));
    const carried = carryShown(shown, found, after);
    assert.equal(carried.lost, [...shown.hidden, ...shown.solo].filter((path) => !found.get(path).to || found.get(path).into).length, `种子 ${SEED}，第 ${round} 轮`);
    const [was, now] = [seenIn(table, shown), seenIn(after, carried.shown)];
    for (const [id] of rows) {
      const [old, fresh] = [was(`parts/${id}`), now(`parts/${renamed.get(id)}`)];
      const where = `种子 ${SEED}，第 ${round} 轮，parts/${id}：${JSON.stringify({ rows, shown, renamed: [...renamed] })}`;
      if (carried.lost === 0) assert.equal(fresh, old, where);
      else if (old) assert.equal(fresh, true, where);
    }
  }
});

test('页面拿到的藏法和比法，和模块用的是同一份', async () => {
  const link = { on: () => () => {}, get: () => undefined };
  const got = await threeD.connect({ id: 'f1', session: 's1', link, comments: { capability: { list: () => [], onChange: () => () => {} } }, history: { capability: {} }, reportAs: () => () => {} });
  const [shown, compared, extent] = await Promise.all([import('../plugin/lib/three-d/shown.mjs'), import('../plugin/lib/three-d/compare.mjs'), import('../plugin/lib/three-d/extent.mjs')]);
  assert.equal(got.parts.capability.code.shown.carryShown, shown.carryShown);
  assert.equal(got.parts.capability.code.compare, compared.compare);
  assert.equal(got.parts.capability.code.extent.outliner, extent.outliner, '面板量外形用的也是');
  assert.equal(threeDFormat.compareForAgent, compared.compare);
  got.proposals.close();
  got.parts.close();
});
