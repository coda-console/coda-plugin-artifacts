// 三维面板的现成算法（plugin/lib/proposal/kits/three-d.mjs）和它送进那条线程的几何。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { threeDFormat } from '../plugin/lib/formats/three-d.mjs';
import { nodeSpawn } from '../plugin/lib/node-spawn.mjs';
import { applyWrites } from '../plugin/lib/proposal/apply.mjs';
import { threeDKit } from '../plugin/lib/proposal/kits/three-d.mjs';
import { createRunner } from '../plugin/lib/proposal/sandbox.mjs';
import { checkProposal } from '../plugin/lib/proposal/schema.mjs';
import { act } from '../plugin/lib/three-d/acts.mjs';
import { dragged, factsOf, KIT as EDIT, middleOf, shiftIn, sizeOf, tidy } from '../plugin/lib/three-d/edit.mjs';
import { extentsIn, KIT as EXTENT, outliner } from '../plugin/lib/three-d/extent.mjs';
import { readGlb } from '../plugin/lib/three-d/glb.mjs';
import { random, randomScene } from './fixtures/three-d/make.mjs';
import { bench, outlinesIn, partNamed, tableIn } from './support/three-d-bench.mjs';
import { skip } from './support/three-d-draw.mjs';

const BYTES = bench(), TABLE = tableIn(BYTES), BOXES = skip ? {} : await outlinesIn(BYTES, TABLE);

const robot = () => factsOf(readGlb(readFileSync(new URL('./fixtures/three-d/robot.glb', import.meta.url))).json, { src: 'a'.repeat(64) });
/** 每件给一个随手的外形（这里只比两边算得一不一样，不比准不准）。 */
const shapesFor = (table, r) => Object.fromEntries([...table.keys()].map((path) => {
  const one = outliner();
  one.add(Array.from({ length: 30 }, () => r.next() * 4 - 2));
  return [path, one.points()];
}));
/** 随手挪、转、缩几件。 */
function stirred(facts, r) {
  let table = facts;
  for (let n = 0; n < 4; n += 1) {
    const path = r.pick([...facts.keys()]);
    if (facts.get(path).carrier !== undefined) continue;
    table = new Map([...table, ...act({ do: 'put', set: { [path]: { 'move.0': r.next(), rotate: [r.next() * 90, r.next() * 90, 0], scale: 0.5 + r.next() } } }, table)]);
  }
  return table;
}

test('几何带得进那条线程：挪、转、缩、归整、量外框，和直接调用逐字一样', async (t) => {
  // 一个只把它们摆出来的 kit：uses 带进去的名字少一个、走样一点都看得出来。
  function bare(artifact) {
    const table = new Map(Object.entries(artifact.docs));
    return { ask: ({ paths, drags }) => ({
      drags: drags.map((drag) => dragged(table, paths, drag)),
      shifts: paths.map((path) => shiftIn(table, path)),
      tidied: [...table.values()].map((data) => tidy(data, sizeOf(table.get('model')))),
      boxes: [...extentsIn(table, artifact.boxes, paths)],
    }) };
  }
  bare.uses = { ...EDIT, ...EXTENT };
  const r = random(11), tables = [robot(), ...Array.from({ length: 5 }, (_, n) => factsOf(randomScene(n + 1).json, { src: 'b'.repeat(64) }))];
  for (const facts of tables) {
    const table = stirred(facts, r), boxes = shapesFor(table, r), paths = [...table.keys()];
    const pivot = [0.3, -0.2, 1], drags = [{ move: [0.1, 0.2, 0.3] }, { rotate: [10, 20, 30], pivot }, { rotate: [0, 45, 0], pivot, inside: true }, { scale: 1.3, pivot }];
    const want = [];
    for (const one of paths) {
      const asked = { paths: [one], drags };
      want.push([asked, { drags: drags.map((drag) => dragged(table, [one], drag)), shifts: [shiftIn(table, one)], tidied: [...table.values()].map((data) => tidy(data, sizeOf(table.get('model')))), boxes: [...extentsIn(table, boxes, [one])] }]);
    }
    const compute = `(inputs, artifact, kit) => [{ op: 'set', path: 'out', data: { said: JSON.stringify(${JSON.stringify(want.map(([asked]) => asked))}.map(kit.ask)) } }]`;
    const runner = createRunner({ spawn: nodeSpawn, kit: bare, timeoutMs: 20_000 });
    t.after(() => runner.close());
    runner.load({ proposal: checkProposal({ title: 't', controls: [{ id: 'n', kind: 'slider', label: '数', min: 0, max: 1, value: 0 }], compute }), artifact: { docs: table, boxes } });
    const got = await runner.run({});
    assert.equal(got.ok, true, got.message);
    assert.ok(got.writes[0].data.said === JSON.stringify(want.map(([, one]) => one)), '线程里算的和直接算的不一样');
  }
});

// ---- kit ----

const [LEFT, MIDDLE, RIGHT, CUP, DESK] = ['left', 'middle', 'right', 'cup', 'table'].map((name) => partNamed(TABLE, name));
const kitOn = (table = TABLE) => threeDKit({ docs: table, boxes: BOXES });
/** 位置记到一万分之一（这间屋子的步长）：差不过它。 */
const near = (a, b, slack = 1e-4) => {
  assert.equal(a.length, b.length);
  a.forEach((v, k) => assert.ok(Math.abs(v - b[k]) <= slack, `${a} 该是 ${b}`));
};
/** 套上改动：每一条都要套得上、面板写得了、格式收得下。 */
function applied(writes, table = TABLE) {
  const { changed, problems } = applyWrites(table, writes, { isPath: threeDFormat.isPath });
  assert.deepEqual(problems, []);
  for (const [path, data] of changed) assert.equal(threeDFormat.refusesProposal(path, table.get(path), data) ?? threeDFormat.validate(path, data), undefined);
  return new Map([...table, ...changed]);
}
const settled = (writes, table = TABLE) => applied(kitOn(table).settle(writes), table);
const editsOf = (table, path) => Object.fromEntries(['move', 'rotate', 'scale', 'paint'].flatMap((key) => (table.get(path)[key] === undefined ? [] : [[key, table.get(path)[key]]])));

test('读：编号怎么写都认，没改过的是原来的数，认不得的说是哪一件', { skip }, () => {
  const kit = kitOn(), id = LEFT.slice(6);
  assert.deepEqual(kit.ids(DESK), [CUP.slice(6)]);
  assert.equal(kit.ids().length, TABLE.size - 1);
  for (const one of [LEFT, id, Number(id)]) assert.equal(kit.get(one, 'name'), 'left');
  assert.deepEqual([kit.get(id, 'scale'), kit.get(id, 'move'), kit.get(id, 'looks.0.rough'), kit.get(id).looks.length], [1, [0, 0, 0], 0.9, 2]);
  const on = kitOn(settled(kit.set(id, { 'paint.0.color': '#336699', 'move.1': 0.5 })));
  assert.deepEqual([on.get(id, 'looks.0.color'), on.get(id, 'move.1')], ['#336699', 0.5]);
  for (const run of [() => kit.get(999), () => kit.move([LEFT, 'x9'], [0, 0, 0]), () => kit.box('nope')]) assert.throws(run, /没有这一件/);
  assert.throws(() => kit.set(id, { 'paint.0.light': 1 }), /没有 paint\.0\.light 这一项/);
  assert.throws(() => kit.set(id, { scale: 900 }), /「left」.*scale 在/);
  assert.throws(() => threeDKit({ docs: TABLE }).box(id), /没有量好的外形/);
});

test('停在现在的样子上就不算改：倍数 1、转 0 度、挪 0、原来的颜色、退回没改过的', { skip }, () => {
  const kit = kitOn();
  assert.deepEqual(kit.settle([
    ...kit.scale(LEFT, 1), ...kit.turn(LEFT, 'y', 0), ...kit.move(CUP, [0, 0, 0]), ...kit.paint(LEFT, 0, { color: kit.get(LEFT, 'looks.0.color'), rough: 0.9 }), ...kit.set(RIGHT, { rotate: null, move: null }),
  ]), []);
});

test('颜色和质感：只写要改的，一件上换得了的几种一起，没有料的说清楚', { skip }, () => {
  const kit = kitOn();
  assert.deepEqual(kit.merge(kit.paint(LEFT, 0, { color: kit.shift('#336699', { l: 0.1 }) }), kit.paint(LEFT, 0, { rough: 0.2 })), [{ op: 'update', path: LEFT, patch: { paint: { 0: { color: kit.shift('#336699', { l: 0.1 }), rough: 0.2 } } } }]);
  assert.deepEqual(Object.keys(editsOf(settled(kit.paint(LEFT, 'all', { metal: 1 })), LEFT).paint), ['0', '1']);
  assert.throws(() => kit.paint(partNamed(TABLE, 'room'), 'all', { metal: 1 }), /自己没有料/);
});

test('挪照画面的方向：桌子转过 90 度，杯子左右挪还是左右挪；记着的数照桌子的', { skip }, () => {
  const kit = kitOn(), was = kit.box(CUP), turned = settled(kit.turn(DESK, 'y', 90)), now = kitOn(turned);
  const done = settled(now.move(CUP, [0.05, 0, 0]), turned);
  near(kitOn(done).box(CUP).center, now.box(CUP).center.map((v, k) => v + (k === 0 ? 0.05 : 0)));
  near(editsOf(done, CUP).move, [0, 0, 0.05]);
  near(kit.box(CUP, kit.move(CUP, [0, 0.1, 0])).min, was.min.map((v, k) => v + (k === 1 ? 0.1 : 0)));
});

test('转绕着手柄的那个中心：单转一件位置不记；几件一起绕正中间', { skip }, () => {
  const kit = kitOn();
  assert.deepEqual(editsOf(settled(kit.turn(LEFT, 'y', 30)), LEFT), { rotate: [0, 30, 0] });
  const both = settled(kit.turn([LEFT, RIGHT], 'y', 180)), on = kitOn(both);
  near(on.box(LEFT).center, kit.box(RIGHT).center);
  near(on.box([LEFT, RIGHT]).center, kit.box([LEFT, RIGHT]).center);
});

test('摆正：手柄转歪的摆回来，和转之前一个数不差；挪过、缩过、上一层转过缩过的都是，不陷下去也不挪窝', { skip }, () => {
  /** 页面上的手柄转一下：绕它自己的正中，记成动作收下。 */
  const tilted = (table, path, rotate) => {
    const { move, ...rest } = dragged(table, [path], { rotate, pivot: middleOf(table, [path]) })[path];
    return new Map([...table, ...act({ do: 'put', set: { [path]: { ...rest, ...(move ? Object.fromEntries(move.map((v, k) => [`move.${k}`, v])) : {}) } } }, table)]);
  };
  const before = {
    没改过: () => TABLE,
    挪过: () => settled(kitOn().move([LEFT, CUP], [0.3, 0.2, -0.1])),
    缩过: () => settled([...kitOn().scale([LEFT], 1.7), ...kitOn().scale([CUP], 0.6)]),
    上一层转过缩过: () => settled([...kitOn().scale(DESK, 1.3), ...kitOn().turn(DESK, 'z', 20), ...kitOn().turn(DESK, 'y', 35), ...kitOn().move(CUP, [0.05, 0.1, 0.02]), ...kitOn().scale(LEFT, 0.8), ...kitOn().move(LEFT, [0, 0.4, 0])]),
  };
  for (const [what, make] of Object.entries(before)) {
    for (const path of [LEFT, CUP]) {
      for (const turns of [[[18, 0, 0]], [[0, 25, 0]], [[0, 0, -30]], [[15, 0, 0], [0, 40, 0], [0, 0, 12]]]) {
        const was = make(), now = turns.reduce((table, by) => tilted(table, path, by), was), done = settled(kitOn(now).upright([path]), now);
        assert.ok(editsOf(now, path).rotate, '前提不成立：没转歪');
        assert.deepEqual(editsOf(done, path), editsOf(was, path), `${what}，转 ${JSON.stringify(turns)}`);
      }
    }
  }
  // 几件一起、`kit.turn` 转的也一样；没转过的不写。
  const both = settled([...kitOn().turn(LEFT, 'x', 25), ...kitOn().turn(CUP, 'z', 50)]);
  assert.deepEqual([...settled(kitOn(both).upright([LEFT, CUP, RIGHT]), both)], [...TABLE]);
  assert.deepEqual(kitOn().settle(kitOn().upright([LEFT, CUP])), []);
});

test('放大：底不动，歪着的、在转过的桌上的、几件一起的都是', { skip }, () => {
  const tilted = settled([...kitOn().turn(LEFT, 'x', 25), ...kitOn().turn(DESK, 'y', 40)]);
  for (const list of [[LEFT], [CUP], [LEFT, RIGHT], [DESK]]) {
    const was = kitOn(tilted).box(list), now = kitOn(settled(kitOn(tilted).scale(list, 1.5), tilted)).box(list);
    near([now.min[1]], [was.min[1]]);
    near(now.size, was.size.map((v) => v * 1.5));
    near([now.center[0], now.center[2]], [was.center[0], was.center[2]]);
  }
});

test('靠拢、匀开、对齐：框和框隔的就是那么多，正中不动', { skip }, () => {
  const kit = kitOn(), three = [RIGHT, LEFT, MIDDLE], was = kit.box(three);
  const gaps = (on) => [[LEFT, MIDDLE], [MIDDLE, RIGHT]].map(([a, b]) => on.box(b).min[0] - on.box(a).max[0]);
  const close = kitOn(settled(kit.gather(three, 0.02)));
  near(gaps(close), [0.02, 0.02]);
  near([close.box(three).center[0]], [was.center[0]]);
  const even = kitOn(settled(kit.gather(three)));
  near([gaps(even)[0], even.box(three).min[0], even.box(three).max[0]], [gaps(even)[1], was.min[0], was.max[0]]);
  const line = kitOn(settled([...kit.align(three, 'z'), ...kit.gather(three)]));
  near(three.map((one) => line.box(one).center[2]), [2, 2, 2]);
  near([gaps(line)[0]], [gaps(line)[1]]);
  const big = settled(kit.scale(LEFT, 2)), feet = kitOn(settled(kitOn(big).align([LEFT, CUP], 'y', 'min'), big));
  near([feet.box(CUP).min[1]], [feet.box(LEFT).min[1]]);
  assert.throws(() => kit.gather([DESK, CUP], 0.1), /「cup」.*在「table」.*底下/);
  assert.throws(() => kit.align(three, 'w'), /轴是 x、y 或 z/);
  // 不写轴：左右排的对齐前后，前后排的对齐左右；沿着这一排不动。
  assert.deepEqual(kit.settle(kit.align(three)), kit.settle(kit.align(three, 'z')));
  const deep = settled([...kit.move(LEFT, [1.05, 0, -1]), ...kit.move(MIDDLE, [0.4, 0, 0]), ...kit.move(RIGHT, [-0.9, 0, 1.3])]), now = kitOn(deep), done = kitOn(settled(now.align(three), deep));
  near(three.map((one) => done.box(one).center[0]), [0.05, 0.05, 0.05]);
  near(three.map((one) => done.box(one).center[2]), three.map((one) => now.box(one).center[2]));
});

test('分开时说了哪件不动，它就一个数不动，别的从它往两边让；对齐时有没挪过的照它，它也不动', { skip }, () => {
  const kit = kitOn(), three = [LEFT, MIDDLE, RIGHT], gaps = (on) => [[LEFT, MIDDLE], [MIDDLE, RIGHT]].map(([a, b]) => on.box(b).min[0] - on.box(a).max[0]);
  for (const keep of three) {
    const done = settled(kit.gather(three, 1.5, { keep }));
    assert.deepEqual(editsOf(done, keep), {});
    near(gaps(kitOn(done)), [1.5, 1.5]);
  }
  assert.throws(() => kit.gather(three, 1.5, { keep: CUP }), /「cup」.*不在这几件里/);
  assert.throws(() => kit.gather(three, undefined, { keep: LEFT }), /keep.*间距/);
  const straight = settled(kit.align(three)), messy = settled([...kitOn(straight).move(LEFT, [0, 0, 0.3]), ...kitOn(straight).move(MIDDLE, [0, 0, -0.1])], straight);
  // 三件里只有「right」没挪过（摆齐时它也挪了的话，先退回原件）。
  const from = settled([...kitOn(messy).set(RIGHT, { move: null })], messy), line = settled(kitOn(from).align(three), from);
  assert.deepEqual(editsOf(line, RIGHT), {});
  near(three.map((one) => kitOn(line).box(one).center[2]), three.map(() => kitOn(from).box(RIGHT).center[2]));
  // 接在别的几样后面，认的还是文件里挪没挪过。
  assert.deepEqual(editsOf(settled([...kitOn(from).gather(three, 0.3), ...kitOn(from).align(three)], from), RIGHT).move?.[2] ?? 0, 0);
});

test('对齐只动挪过的：几件没挪过的前后错开，它们一个数不动；挪过的都对到同一条线，是加起来走得最少的那一件的', { skip }, () => {
  // 左右看：left 在 -1、right 在 1，都没挪过；挪过的是 middle 和杯子。
  const at = (table, edge, paths) => paths.map((one) => kitOn(table).box(one)[edge][0]);
  for (const edge of ['center', 'min', 'max']) {
    for (const [moved, to] of [[{ [MIDDLE]: -0.3 }, LEFT], [{ [MIDDLE]: 0.9 }, RIGHT], [{ [MIDDLE]: 0.1, [CUP]: 0.9 }, RIGHT], [{ [MIDDLE]: 0.2, [CUP]: -0.9 }, LEFT]]) {
      const list = [LEFT, RIGHT, ...Object.keys(moved)], from = settled(Object.entries(moved).flatMap(([path, x]) => kitOn().move(path, [x - kitOn().box(path).center[0], 0, 0])));
      const done = settled(kitOn(from).align(list, 'x', edge), from), what = `${edge} ${JSON.stringify(moved)}`;
      assert.deepEqual([editsOf(done, LEFT), editsOf(done, RIGHT)], [{}, {}], what);
      near(at(done, edge, Object.keys(moved)), Object.keys(moved).map(() => kitOn().box(to)[edge][0]));
    }
    // 全都没挪过、全都挪过的：照原来的，都动。
    const all = settled(kitOn().align([LEFT, RIGHT, MIDDLE], 'x', edge)), [left, right] = at(TABLE, edge, [LEFT, RIGHT]), want = { center: (left + right) / 2, min: left, max: right }[edge];
    near(at(all, edge, [LEFT, RIGHT, MIDDLE]), [want, want, want]);
    const shifted = settled(kitOn().move([LEFT, RIGHT, MIDDLE], [0.5, 0, 0])), again = settled(kitOn(shifted).align([LEFT, RIGHT, MIDDLE], 'x', edge), shifted);
    near(at(again, edge, [LEFT, RIGHT, MIDDLE]), [want + 0.5, want + 0.5, want + 0.5]);
  }
});

test('放大、缩小到头了：真能变几倍就照几倍挪，底不动；几件一起停在先到头的那一件', { skip }, () => {
  for (const [start, by] of [[100, 2], [60, 2], [0.01, 0.5], [0.015, 0.5], [100, 1.15], [0.01, 0.87]]) {
    const limit = by > 1 ? 100 : 0.01, from = settled([...kitOn().set(LEFT, { scale: start }), ...kitOn().turn(LEFT, 'x', 25), ...kitOn().move(LEFT, [0.3, 0.2, 0])]), writes = kitOn(from).settle(kitOn(from).scale(LEFT, by));
    if (start === limit) assert.deepEqual(writes, [], `${start} 倍再 ${by} 倍：什么都没变`);
    const done = applied(writes, from), [was, now] = [kitOn(from).box(LEFT), kitOn(done).box(LEFT)], slack = was.size[1] * 1e-3 + 1e-4;
    assert.equal(done.get(LEFT).scale, limit);
    near([now.min[1], now.center[0], now.center[2]], [was.min[1], was.center[0], was.center[2]], slack);
    near(now.size, was.size.map((v) => (v * limit) / start), slack);
  }
  // 60 倍的和 40 倍的一起放大到 2 倍：都停在 100 / 60 倍，仍是一整块。
  const from = settled([...kitOn().set(LEFT, { scale: 60 }), ...kitOn().set(RIGHT, { scale: 40 })]), done = settled(kitOn(from).scale([LEFT, RIGHT], 2), from), [was, now] = [from, done].map((table) => kitOn(table).box([LEFT, RIGHT]));
  near([done.get(LEFT).scale, done.get(RIGHT).scale], [100, 66.66667]);
  near([now.min[1], now.center[0], now.center[2]], [was.min[1], was.center[0], was.center[2]], 1e-3);
  near(now.size, was.size.map((v) => (v * 100) / 60), 1e-2);
});

test('叠得太深、摆完先后会乱的：说清楚，不摆；中心一样的不算乱；这几件离原点多远都一样', { skip }, () => {
  const three = [LEFT, MIDDLE, RIGHT];
  // 离得很远时坐标本身就有舍入，中心一样的算出来也会差一点。
  for (const far of [0, 2e9 + 0.1]) {
    const on = (...spans) => threeDKit({ docs: TABLE, boxes: Object.fromEntries(three.map((path, n) => [path, [spans[n][0] + far, 0, 0, spans[n][1] + far, 1, 1]])) });
    const deep = on([-5, 5], [-2, 6], [1.5, 3.5]);
    for (const run of [() => deep.gather(three, undefined, { axis: 'x' }), () => deep.gather(three, -6, { axis: 'x' })]) assert.throws(run, /叠得太深.*先分开.*间距/);
    assert.ok(deep.gather(three, 0.5, { axis: 'x' }).length > 0);
    // 头两件中心一样，摆完小的那件跑到大的左边去了，不算乱。
    for (const last of [[8, 10], [-8, 9]]) assert.doesNotThrow(() => on([-5, 5], [-1, 1], last).gather(three, undefined, { axis: 'x' }));
  }
});

test('大的把小的包在里头也照说的来：匀开时两头那两件不动，给了间距正中不动，现在隔多远是相邻两件的', { skip }, () => {
  // left 放大到把 middle 圈进去，再往右一点：照中心排它还是头一件，左边最靠外的也还是它；middle 放大以后反过来，左边最靠外的是第二件。
  for (const [who, times] of [[LEFT, 5], [MIDDLE, 8]]) {
    const from = settled(kitOn().scale(who, times)), three = [LEFT, MIDDLE, RIGHT], kit = kitOn(from), gaps = (on) => [[LEFT, MIDDLE], [MIDDLE, RIGHT]].map(([a, b]) => on.box(b).min[0] - on.box(a).max[0]);
    near([kit.gap(three)], [(gaps(kit)[0] + gaps(kit)[1]) / 2]);
    const even = settled(kit.gather(three), from);
    assert.deepEqual([LEFT, RIGHT].map((one) => editsOf(even, one)), [LEFT, RIGHT].map((one) => editsOf(from, one)), '两头动了');
    near([gaps(kitOn(even))[0]], [gaps(kitOn(even))[1]], 2e-4);
    for (const space of [0.1, 0, -0.15]) {
      const done = kitOn(settled(kit.gather(three, space), from));
      near(gaps(done), [space, space], 2e-4);
      near([done.box(three).center[0]], [kit.box(three).center[0]], 2e-4);
    }
  }
});

test('去掉了花纹的不算带花纹：染得鲜、配得了套，和读到的样子一回事', { skip }, () => {
  const worn = new Map([...TABLE, [LEFT, { ...TABLE.get(LEFT), looks: TABLE.get(LEFT).looks.map((look) => ({ ...look, color: '#3366aa', pic: 'x' })) }]]), bare = settled(kitOn(worn).paint(LEFT, 'all', { plain: true }), worn);
  const vivid = (table) => kitOn(table).settle(kitOn(table).dress(LEFT, (look) => !look.pic && { color: '#ff0000' })).length;
  assert.deepEqual([vivid(worn), vivid(bare)], [0, 1]);
  assert.deepEqual([worn, bare].map((table) => kitOn(table).settle(kitOn(table).match(RIGHT, LEFT)).length), [0, 1]);
});

test('几样接着做：拼在一起和一样一样存了再做一样；左右、上下两颗旋钮各管各的', { skip }, () => {
  const kit = kitOn(), chain = [(on) => on.scale(LEFT, 1.4), (on) => on.turn(LEFT, 'x', 35), (on) => on.move(LEFT, [0.1, 0, 0]), (on) => on.gather([LEFT, MIDDLE, RIGHT], 0.05), (on) => on.move(LEFT, [0, 0.2, 0])];
  let table = TABLE;
  for (const one of chain) table = settled(one(kitOn(table)), table);
  const together = settled(chain.flatMap((one) => one(kit)));
  for (const path of [LEFT, MIDDLE, RIGHT]) assert.deepEqual(editsOf(together, path), editsOf(table, path));
  near(kit.after(chain.map((one) => one(kit))).box(LEFT).center, kitOn(table).box(LEFT).center);
  assert.deepEqual(editsOf(settled([...kit.move(LEFT, [0.1, 0, 0]), ...kit.move(LEFT, [0, 0.2, 0])]), LEFT).move, [0.1, 0.2, 0]);
});

test('直接写的补丁也收：并到那一件上、归整；写坏的说哪一件哪里不对，写别的交给下游说', { skip }, () => {
  const kit = kitOn();
  assert.deepEqual(kit.settle([{ op: 'update', path: LEFT, patch: { move: [0.1234567, 0, 0], scale: 1 } }, { op: 'update', path: LEFT, patch: { paint: { 0: { color: '#ABCDEF' } } } }]),
    [{ op: 'update', path: LEFT, patch: { move: [0.1235, 0, 0], paint: { 0: { color: '#abcdef' } } } }]);
  assert.throws(() => kit.settle([{ op: 'update', path: LEFT, patch: { move: 'up' } }]), /「left」.*move 要三个数/);
  assert.deepEqual(kit.settle([{ op: 'delete', path: LEFT }]), [{ op: 'delete', path: LEFT }]);
});

test('单挪不了的：说是哪一件、为什么，不悄悄不动', () => {
  const table = robot(), [path, data] = [...table].find(([one, { carrier }]) => one !== 'model' && carrier !== undefined);
  for (const run of [(kit) => kit.move(path, [0, 1, 0]), (kit) => kit.turn(path, 'y', 10), ...[{ 'move.1': 1 }, { move: [0, 1, 0] }, { rotate: [0, 30, 0] }, { scale: 2 }].map((items) => (kit) => kit.set(path, items))]) assert.throws(() => run(threeDKit({ docs: table })), new RegExp(`「${data.name}」.*它连着骨骼，单挪不了`));
  const kit = threeDKit({ docs: table });
  assert.deepEqual(kit.settle([...kit.set(path, { move: null, rotate: null, scale: null }), ...kit.upright(path)]), [], '退回原件的样子不算挪');
  assert.equal(kit.settle(kit.paint(path, 'all', { rough: 0.11 })).length, 1, '质感照样能调');
});

test('每个方法在真的线程里跑一遍，和直接叫的逐字一样', { skip }, async (t) => {
  const calls = {
    ids: `kit.ids('${DESK}')`, get: `kit.get('${LEFT}')`, box: `kit.box(['${LEFT}', '${CUP}'])`, set: `kit.set('${LEFT}', { 'move.1': 0.3, scale: 1.1 })`, paint: `kit.paint('${LEFT}', 'all', { rough: 0.1 })`,
    move: `kit.move('${CUP}', [0.1, 0, 0.2])`, turn: `kit.turn(['${LEFT}', '${CUP}'], 'z', 33)`, scale: `kit.scale('${DESK}', 0.7)`, gather: `kit.gather(['${LEFT}', '${RIGHT}'], 0.1, { keep: '${LEFT}' })`, align: `kit.align(['${LEFT}', '${CUP}'], 'y', 'max')`,
    merge: `kit.merge(kit.scale('${LEFT}', 2), kit.turn('${LEFT}', 'y', 5))`, after: `kit.after(kit.scale('${LEFT}', 2)).box('${LEFT}')`,
    gap: `kit.gap(['${LEFT}', '${MIDDLE}', '${RIGHT}'])`, match: `kit.match('${LEFT}', ['${RIGHT}'])`, dress: `kit.dress('${DESK}', (look) => !look.gray && { rough: look.rough * 0.4, color: kit.mix(look.color, '#000000', 0.3) })`, upright: `kit.upright(['${LEFT}'])`, settle: `kit.settle(kit.move('${LEFT}', [1, 0, 0]))`,
    shift: `kit.shift('#336699', { h: 20, s: -0.1, l: 0.2 })`, mix: `kit.mix('#000000', '#ff0000', 0.4)`, contrast: `kit.contrast('#123456', '#ffffff')`, hsl: `kit.hsl('#123456')`, hex: `kit.hex({ h: 10, s: 0.5, l: 0.5 })`, clamp: 'kit.clamp(5, 0, 1)', lerp: 'kit.lerp(0, 2, 0.25)',
  };
  const kit = kitOn();
  assert.deepEqual(Object.keys(calls).sort(), Object.keys(kit).sort(), '少考了一个方法');
  const runner = createRunner({ spawn: nodeSpawn, kit: threeDKit, timeoutMs: 20_000 });
  t.after(() => runner.close());
  for (const [name, call] of Object.entries(calls)) {
    const compute = `(inputs, artifact, kit) => [{ op: 'set', path: 'out', data: { said: JSON.stringify(${call}) } }]`;
    runner.load({ proposal: checkProposal({ title: 't', controls: [{ id: 'n', kind: 'slider', label: '数', min: 0, max: 1, value: 0 }], compute }), artifact: { docs: TABLE, boxes: BOXES } });
    const got = await runner.run({});
    assert.equal(got.ok, true, `${name}：${got.message}`);
    assert.equal(got.writes[0].data.said, JSON.stringify(new Function('kit', `return ${call}`)(kit)), name);
  }
});
