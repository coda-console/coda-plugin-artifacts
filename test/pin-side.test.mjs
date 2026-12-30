// 批注标记摆在点的哪一边（editor-kit/src/collab/pins.ts）：不压字的优先，占住了就不来回换。挨在一起的小点怎么错开。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';
import { random } from './support/random.mjs';

const { choosePinSide, PIN_SIDES, SPARE, SPARE_GAP, spreadPins } = await editorSource({})('editor-kit/src/collab/pins');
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

test('小点错开：头一颗不动，后来的往右排，右边放不下往左；挨不着的都不动', () => {
  const at = (...points) => points.map(([x, y]) => ({ x, y }));
  assert.deepEqual(spreadPins(at([100, 50], [100, 50], [100, 50]), 20, 800), at([100, 50], [120, 50], [140, 50]));
  assert.deepEqual(spreadPins(at([100, 50], [92, 44]), 20, 800), at([100, 50], [132, 44]), '两样的角挨得很近');
  assert.deepEqual(spreadPins(at([100, 50], [120, 50], [100, 70]), 20, 800), at([100, 50], [120, 50], [100, 70]));
  assert.deepEqual(spreadPins(at([770, 50], [770, 50], [770, 50]), 20, 794), at([770, 50], [790, 50], [750, 50]));
  assert.deepEqual(spreadPins(at([790, 50], [790, 50], [790, 50]), 20, 794), at([790, 50], [770, 50], [750, 50]));
  assert.deepEqual(spreadPins(at([800, 50], [800, 50]), 20, 794), at([800, 50], [780, 50]), '角刚出画面，排在它左边的还在');
});

test('随机：错开以后哪两颗都隔得开；再来一颗不动前面的；整片挪着走时一起走', () => {
  const { next, pick } = random(8_209);
  const whole = (most) => Math.floor(next() * most);
  for (let round = 0; round < 2000; round += 1) {
    const gap = round % 2 ? SPARE_GAP.mouse : SPARE_GAP.touch;
    const right = whole(4) === 0 ? 300 : 5000;
    // 缩放过的坐标带小数；几颗常常正好在同一个角上。
    const corners = Array.from({ length: 1 + whole(3) }, () => ({ x: 200 + (next() * 90) / 1.3, y: (next() * 60) / 1.3 }));
    const points = Array.from({ length: 1 + whole(9) }, () => ({ ...pick(corners) }));
    const out = spreadPins(points, gap, right);
    const said = `第 ${round} 轮：${JSON.stringify([gap, right, points, out])}`;
    assert.deepEqual(out[0], points[0], said);
    for (const [n, a] of out.entries()) {
      assert.equal(a.y, points[n].y, said);
      assert.ok(a.x === points[n].x || a.x < points[n].x || a.x <= right, said);
      for (const b of out.slice(0, n)) assert.ok(Math.abs(a.x - b.x) > gap - 0.1 || Math.abs(a.y - b.y) > gap - 0.1, said);
      assert.deepEqual(spreadPins(points.slice(0, n), gap, right), out.slice(0, n), said);
    }
    const by = [next() * 400, next() * 400];
    const shift = (list) => list.map(({ x, y }) => ({ x: x + by[0], y: y + by[1] }));
    for (const [n, a] of spreadPins(shift(points), gap, right + by[0]).entries()) assert.ok(Math.abs(a.x - shift(out)[n].x) < 0.1 && Math.abs(a.y - shift(out)[n].y) < 0.1, said);
    if (corners.length === 1 && right === 5000) assert.ok(out.every((a, n) => Math.abs(a.x - points[0].x - n * gap) < 0.1), `一个角上的一颗挨一颗，${said}`);
  }
});

test('隔多远和样式里小点、接点按的那一圈对得上', async () => {
  const css = await readFile(new URL('../vendor/open-artifacts/packages/editor-kit/src/collab/cds/comments.css', import.meta.url), 'utf8');
  assert.deepEqual(/\.cds-spare-pin \{[^}]*?width: (\d+)px; height: (\d+)px/.exec(css).slice(1).map(Number), [SPARE, SPARE]);
  assert.deepEqual([...css.matchAll(/\.cds-spare-pin::after \{[^}]*?inset: -(\d+)px/g)].map(([, out]) => SPARE + Number(out)), [SPARE_GAP.mouse, SPARE_GAP.touch]);
});
