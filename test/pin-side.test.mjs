// 批注标记摆在点的哪一边（editor-kit/src/collab/pins.ts）：不压字的优先，占住了就不来回换。标记排好以后，小点各坐到哪。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';
import { random } from './support/random.mjs';

const { choosePinSide, PIN_REACH, PIN_SIDES, pinReach, seatSpares, SPARE, SPARE_GAP, stickSpot } = await editorSource({})('editor-kit/src/collab/pins');
const only = (...sides) => (side) => sides.includes(side);

test('先右下，不行右上，再左下、左上', () => {
  assert.deepEqual(PIN_SIDES, ['below', 'above', 'below-left', 'above-left']);
  assert.equal(choosePinSide(only(...PIN_SIDES), undefined, 'above'), 'below');
  assert.equal(choosePinSide(only('above', 'below-left'), undefined, 'below'), 'above');
  assert.equal(choosePinSide(only('above-left', 'below-left'), undefined, 'below'), 'below-left');
  assert.equal(choosePinSide(only('above-left'), undefined, 'below'), 'above-left');
});

test('现在的那一边还空着就不换；都占着也不换；还没摆过、都占着的放默认那边', () => {
  assert.equal(choosePinSide(only(...PIN_SIDES), 'above-left', 'below'), 'above-left');
  assert.equal(choosePinSide(only('below'), 'above', 'below'), 'below');
  assert.equal(choosePinSide(only(), 'above', 'below'), 'above');
  assert.equal(choosePinSide(only(), undefined, 'above'), 'above');
});

test('随机：一连串的画面下来，和一步步笨着算的一样', () => {
  const { next, pick } = random(4_117);
  for (let round = 0; round < 500; round += 1) {
    let had;
    let expected;
    for (let step = 0; step < 30; step += 1) {
      const free = PIN_SIDES.filter(() => next() < 0.3);
      const preferred = pick(['below', 'above']);
      had = choosePinSide(only(...free), had, preferred);
      if (!free.includes(expected)) expected = free.includes('below') ? 'below' : free.includes('above') ? 'above' : free.includes('below-left') ? 'below-left' : free.includes('above-left') ? 'above-left' : (expected ?? preferred);
      assert.equal(had, expected, `第 ${round} 轮第 ${step} 步：${free}`);
    }
  }
});

const at = (...points) => points.map(([x, y]) => ({ x, y }));
const box = (x, y, w = 36, h = 36) => ({ x, y, w, h });
const WIDE = box(0, 0, 800, 600);

test('小点坐到哪：自己那一点空着就不动，后来的往右、左、上、下，再往外；挨不着的都不动', () => {
  assert.deepEqual(seatSpares(at(...Array(10).fill([100, 50])), 20, [], WIDE), at([100, 50], [120, 50], [80, 50], [100, 30], [100, 70], [120, 30], [120, 70], [80, 30], [80, 70], [140, 50]));
  assert.deepEqual(seatSpares(at([100, 50], [92, 44]), 20, [], WIDE), at([100, 50], [72, 44]), '两样的角挨得很近');
  assert.deepEqual(seatSpares(at([100, 50], [120, 50], [100, 70]), 20, [], WIDE), at([100, 50], [120, 50], [100, 70]));
  assert.deepEqual(seatSpares(at(...Array(5).fill([790, 50])), 20, [], WIDE), at([790, 50], [770, 50], [790, 30], [790, 70], [770, 30]), '右边放不下');
});

test('错开以后不落到别人的标记底下', () => {
  assert.deepEqual(seatSpares(at([200, 200], [218, 200]), 20, [box(226, 182)], WIDE), at([200, 200], [218, 180]), '右边是第三条的标记');
});

test('只有一颗，别人的标记正好摆在它上面：也让开', () => {
  assert.deepEqual(seatSpares(at([126, 100]), 20, [box(108, 82)], WIDE), at([146, 100]));
});

test('窄屏上同一样东西有十三颗：都在画面里，都离它不远', () => {
  const crowd = seatSpares(at(...Array(13).fill([292, 200])), SPARE_GAP.touch, [], box(0, 0, 320, 600));
  assert.equal(new Set(crowd.map(({ x, y }) => `${x},${y}`)).size, 13);
  assert.ok(crowd.every((one) => one.x >= 6 && one.x <= 314 && Math.hypot(one.x - 292, one.y - 200) <= 3 * SPARE_GAP.touch), JSON.stringify(crowd));
});

test('正中落在标记那一圈的边上也让开：按边上的那一下，开的是标记', () => {
  assert.deepEqual(seatSpares(at([100, 200]), 26, [box(100, 180, 44, 44)], WIDE), at([74, 200]), '左边正好过正中');
  assert.deepEqual(seatSpares(at([100, 200]), 26, [box(80, 200, 44, 44)], WIDE), at([126, 200]), '上边正好过正中');
});

test('标记和小点在同一个角上：小点待在角上；别的不坐到标记边上去（边上那一下归标记）', () => {
  for (const flip of [false, true]) {
    const reach = pinReach({ flip });
    const mark = { x: 100, y: flip ? 160 : 204 };
    for (const [gap, r] of [[SPARE_GAP.mouse, { top: 0, right: 0, bottom: 0, left: 0 }], [SPARE_GAP.touch, reach]]) {
      const press = box(mark.x - r.left, mark.y - r.top, 36 + r.left + r.right, 36 + r.top + r.bottom);
      const out = seatSpares(at(...Array(5).fill([100, 200])), gap, [press], WIDE);
      assert.deepEqual(out.slice(0, 4), at([100, 200], [100 + gap, 200], [100 - gap, 200], [100, flip ? 200 + gap : 200 - gap]));
      assert.ok(out.every(({ x, y }) => x < press.x || x >= press.x + press.w || y < press.y || y >= press.y + press.h), JSON.stringify([press, out]));
    }
  }
});

test('自己那一点在画面外的不往回拉；挨着边、没人挤的不动；四周都满了待在原处', () => {
  assert.deepEqual(seatSpares(at([810, 50], [810, 50]), 20, [], WIDE), at([810, 50], [810, 50]));
  assert.deepEqual(seatSpares(at([798, 50], [798, 50]), 20, [], WIDE), at([798, 50], [778, 50]), '半颗在外面：没人挤的那颗不动，被挤的坐到里面');
  const crowd = seatSpares(at(...Array(83).fill([400, 300])), 20, [], WIDE);
  assert.equal(new Set(crowd.slice(0, 81).map(({ x, y }) => `${x},${y}`)).size, 81);
  assert.deepEqual(crowd.slice(81), at([400, 300], [400, 300]));
});

test('随机：坐好的不在标记的圈里、隔得开、整颗在画面里；坐的是最近的空位；再来一颗不动前面的；整片挪着走时一起走', () => {
  const { next, pick, int } = random(8_209);
  const met = { own: 0, moved: 0, full: 0, out: 0, marked: 0, near: 0 };
  for (let round = 0; round < 2000; round += 1) {
    const touch = round % 2 === 0;
    const gap = touch ? SPARE_GAP.touch : SPARE_GAP.mouse;
    const within = pick([box(0, 0, 320, 568), box(0, 0, 1280, 800), box(0, 0, 90, 90)]);
    // 缩放过的坐标带小数；几颗常常正好在同一个角上，标记常常也指着那个角。
    const centre = [next() * within.w, next() * within.h];
    const corners = Array.from({ length: 1 + int(3) }, () => ({ x: centre[0] + ((next() - 0.5) * 120) / 1.3, y: centre[1] + ((next() - 0.5) * 80) / 1.3 }));
    const points = Array.from({ length: 1 + int(pick([4, 12, 60])) }, () => ({ ...pick(corners) }));
    const marks = Array.from({ length: int(5) }, () => {
      const { x, y } = pick(corners), flip = next() < 0.5, beside = next() < 0.2;
      const r = touch ? pinReach({ flip, beside }) : { top: 0, right: 0, bottom: 0, left: 0 };
      const [left, top] = beside ? [x + 4, y - 18 + next() * 20] : [x - (next() < 0.3 ? 36 : 0) + int(2) * 30, flip ? y - 40 : y + 4];
      return box(left - r.left, top - r.top, 36 + r.left + r.right, 36 + r.top + r.bottom);
    });
    const out = seatSpares(points, gap, marks, within);
    const said = `第 ${round} 轮：${JSON.stringify([gap, within, marks, points, out])}`;
    assert.equal(out.length, points.length, said);
    const covered = (one) => marks.some((m) => one.x > m.x - 1 && one.x < m.x + m.w + 1 && one.y > m.y - 1 && one.y < m.y + m.h + 1);
    for (const [n, a] of out.entries()) {
      const own = points[n], before = out.slice(0, n);
      const taken = (one) => covered(one) || before.some((b) => Math.max(Math.abs(one.x - b.x), Math.abs(one.y - b.y)) < gap - 0.01);
      const stayed = a.x === own.x && a.y === own.y;
      if (own.x < 0 || own.y < 0 || own.x > within.w || own.y > within.h) { met.out += 1; assert.ok(stayed, said); continue; }
      if (!taken(own)) { met.own += 1; assert.ok(stayed, said); continue; }
      if (covered(own)) met.marked += 1; else met.near += 1;
      // 笨办法：八十一格都算一遍，留下空着的，挑最近的；一样近的照先右、再左、再上、再下挑。
      let best = null;
      for (let dx = -4; dx <= 4; dx += 1) for (let dy = -4; dy <= 4; dy += 1) {
        const one = { x: own.x + dx * gap, y: own.y + dy * gap };
        if (one.x < 6 || one.y < 6 || one.x > within.w - 6 || one.y > within.h - 6 || taken(one)) continue;
        const rank = [dx ** 2 + dy ** 2, dx > 0 ? 0 : dx < 0 ? 1 : 2, -Math.abs(dx), dy];
        const first = best && rank.findIndex((value, i) => value !== best.rank[i]);
        if (!best || (first >= 0 && rank[first] < best.rank[first])) best = { one, rank };
      }
      if (!best) { met.full += 1; assert.ok(stayed, said); continue; }
      met.moved += 1;
      assert.deepEqual(a, best.one, said);
      assert.ok(!taken(a), said);
    }
    const n = int(points.length);
    assert.deepEqual(seatSpares(points.slice(0, n), gap, marks, within), out.slice(0, n), said);
    // 离四边远的时候，挪着画面一起走。
    const far = box(-5000, -5000, 10000, 10000), by = { x: next() * 400, y: next() * 400 };
    const shift = (list) => list.map((one) => ({ ...one, x: one.x + by.x, y: one.y + by.y }));
    const still = seatSpares(points, gap, marks, far);
    for (const [i, a] of seatSpares(shift(points), gap, shift(marks), far).entries()) assert.ok(Math.abs(a.x - still[i].x - by.x) < 0.1 && Math.abs(a.y - still[i].y - by.y) < 0.1, said);
  }
  assert.ok(Object.values(met).every((times) => times > 200), `每种情形都要真碰到：${JSON.stringify(met)}`);
});

test('隔多远、接点按的那一圈多出多少，和样式对得上', async () => {
  const css = await readFile(new URL('../vendor/open-artifacts/packages/editor-kit/src/collab/cds/comments.css', import.meta.url), 'utf8');
  assert.deepEqual(/\.cds-spare-pin \{[^}]*?width: (\d+)px; height: (\d+)px/.exec(css).slice(1).map(Number), [SPARE, SPARE]);
  assert.deepEqual([...css.matchAll(/\.cds-spare-pin::after \{[^}]*?inset: -(\d+)px/g)].map(([, out]) => SPARE + Number(out)), [SPARE_GAP.mouse, SPARE_GAP.touch]);
  assert.equal(Number(/\[data-comment-pin\]::before \{[^}]*?inset: var\(--cds-pin-reach, -(\d+)px\)/.exec(css)[1]), PIN_REACH);
  assert.deepEqual([{ flip: false }, { flip: true }, { flip: false, beside: true }].map((pin) => Object.values(pinReach(pin))), [[0, 4, 4, 4], [4, 4, 0, 4], [4, 4, 4, 4]], '上、右、下、左');
});

test('卡片贴着的标记或小点出了画面、那样东西还露着：贴露着的那一块上离它最近的地方', () => {
  const screen = { width: 800, height: 600 };
  /** 一颗 12 px 的小点，正中在 (x, y)。 */
  const dot = (x, y) => ({ left: x - 6, top: y - 6, width: 12, height: 12 });
  const thing = (left, top, width, height) => ({ left, top, width, height });
  const at = (left, top) => ({ left, top, width: 0, height: 0 });
  const stick = (mark, on) => stickSpot(mark, on, screen);
  assert.deepEqual(stick(dot(300, 200), thing(100, 200, 200, 90)), dot(300, 200), '在画面里的照旧贴它');
  assert.deepEqual(stick(dot(300, -4), thing(100, -4, 200, 90)), dot(300, -4), '露一截也算在画面里');
  assert.deepEqual(stick(dot(300, -40), thing(100, -40, 200, 300)), at(300, 0), '角在上面外面');
  assert.deepEqual(stick(dot(900, 200), thing(400, 200, 500, 100)), at(800, 200), '角在右面外面');
  assert.deepEqual(stick(dot(-20, 200), thing(-100, 190, 600, 100)), at(0, 200), '在左面外面');
  assert.deepEqual(stick(dot(300, 650), thing(200, 500, 300, 200)), at(300, 600), '在下面外面');
  assert.deepEqual(stick(dot(1500, -400), thing(-500, -400, 2000, 1500)), at(800, 0), '东西比画面大');
  assert.deepEqual(stick(dot(1000, 100), thing(900, 100, 100, 100)), dot(1000, 100), '整样在外面：跟着走掉');
  assert.deepEqual(stick(dot(1900, 300), thing(-100, 300, 2000, 0)), at(800, 300), '一根高度为 0 的横线');
  assert.deepEqual(stick(dot(1900, -5 - 6), thing(-100, -11, 2000, 0)), dot(1900, -11), '整根横线在外面');
  assert.deepEqual(stick(dot(300, -40), null), dot(300, -40), '没有东西可认的照旧');
});
