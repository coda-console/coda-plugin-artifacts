// 批注标记摆在点的哪一边（editor-kit/src/collab/pins.ts）：不压字的优先，占住了就不来回换。
import assert from 'node:assert/strict';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';
import { random } from './support/random.mjs';

const { choosePinSide, PIN_SIDES } = await editorSource({})('editor-kit/src/collab/pins');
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
