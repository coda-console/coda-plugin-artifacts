// 一层东西能拨哪几样、颜色那一排有哪几块（image-editor/src/knobs.ts）：不带界面，直接载入源码。画出来对不对由浏览器测试台看。
import assert from 'node:assert/strict';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';

const { knobsOf, swatches } = await editorSource()('image-editor/src/knobs');
const outline = (all) => all.map(({ value, label }) => `${label} ${value}`);

test('颜色那一排：现在的颜色和哪一块看不出差别，就由它顶那一块；看得出的另排一块在最前', () => {
  const plain = outline(swatches('#1d1d1f'));
  assert.equal(plain.length, 8);
  // 一块看着是黑、另一块还是黑，人分不出点哪个。
  assert.deepEqual(outline(swatches('#1a1a1a')), plain.map((one) => (one === '黑 #1d1d1f' ? '黑 #1a1a1a' : one)));
  assert.deepEqual(outline(swatches('#fefefe')).filter((one) => one.includes('#f')), ['白 #fefefe', '米白 #fff6e6']);
  const other = outline(swatches('#6a3a8c'));
  assert.deepEqual([other.length, other[0], other[1]], [8, '现在的 #6a3a8c', plain[0]]);
});

test('贴图那颗写「不透明度」：越往右越实', () => {
  const picture = { kind: 'picture', name: '小图', at: [0, 0], size: [40, 30], opacity: 0.6 };
  const labels = knobsOf(picture, [0, 0, 40, 30], 100).map(({ control }) => control?.label).filter(Boolean);
  assert.ok(labels.includes('不透明度'), labels.join());
});
