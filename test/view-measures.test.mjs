// 看效果时量到的尺寸单独存（whiteboard-editor/src/state/measures.ts、shown-board.ts）：真的操作只读真的白板的。
import assert from 'node:assert/strict';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';

const load = editorSource();
const { currentMeasures, reportMeasure, shownMeasures, useMeasures } = await load('whiteboard-editor/src/state/measures');
const { useBoard } = await load('whiteboard-editor/src/state/board');
const { clearPreview, setPreviewComposer, showPreview, useShownBoard } = await load('whiteboard-editor/src/state/shown-board');
const { alignSelection } = await load('whiteboard-core/src/selection');

const note = (id, x, y, more = {}) => ({ id, type: 'note', x, y, w: 120, h: 100, text: id, color: 'yellow', ...more });
const show = (...elements) => useBoard.setState({ board: { title: '', content: { elements } }, byId: new Map(elements.map((one) => [one.id, one])), order: new Map(elements.map((one, index) => [one.id, index])) });
const owner = {};
const preview = (id, fields) => showPreview(owner, new Map([[`elements/${id}`, fields]]));
/** 画着的元素变了，页面就量它。 */
const measure = async (id, h) => {
  reportMeasure(id, { h });
  await null;
};
const heights = (measures) => Object.fromEntries([...measures].map(([id, one]) => [id, one.h]));

function setup(t) {
  setPreviewComposer((changes) => {
    const { board } = useBoard.getState();
    return { ...board, content: { elements: board.content.elements.map((one) => (changes.has(`elements/${one.id}`) ? { ...one, ...changes.get(`elements/${one.id}`) } : one)) } };
  });
  t.after(() => {
    setPreviewComposer(null);
    useMeasures.setState(useMeasures.getInitialState());
  });
  show(note('a', 0, 0), note('b', 300, 100), { id: 's', type: 'container', x: 900, y: 0, w: 400, h: 300, text: '' });
}

test('看效果时按真的高度对齐；画的用预览里量到的；没有效果时是同一份', async (t) => {
  setup(t);
  await measure('a', 100);
  await measure('b', 100);
  assert.equal(shownMeasures(), currentMeasures());
  preview('a', { text: '长长长' });
  await measure('a', 350);
  assert.deepEqual([heights(currentMeasures()), heights(shownMeasures())], [{ a: 100, b: 100 }, { a: 350, b: 100 }]);
  const { content } = useBoard.getState().board;
  assert.equal(alignSelection(content, new Set(['a', 'b']), 'bottom', currentMeasures()).after.elements.find((one) => one.id === 'b').y, 100);
  // 没变的元素照常归真的。
  await measure('b', 120);
  assert.equal(currentMeasures().get('b').h, 120);
  clearPreview(owner);
  assert.equal(shownMeasures(), currentMeasures());
  assert.equal(currentMeasures().get('a').h, 100);
});

test('采纳：真的元素成了刚才画着的样子，页面不会再量一次，尺寸接过来；没成的不接', async (t) => {
  setup(t);
  await measure('a', 100);
  await measure('b', 100);
  preview('a', { text: '长长长' });
  await measure('a', 350);
  show(note('a', 40, 0, { text: '长长长' }), note('b', 300, 100));
  assert.equal(currentMeasures().get('a').h, 350);
  clearPreview(owner);
  assert.equal(currentMeasures().get('a').h, 350);

  preview('b', { text: '更长' });
  await measure('b', 700);
  show(note('a', 40, 0, { text: '长长长' }), note('b', 300, 100, { text: '别人写的' }));
  assert.equal(useShownBoard.getState().byId.get('b').text, '别人写的');
  assert.equal(currentMeasures().get('b').h, 100);
});

test('预览里没有了的元素，真的尺寸还在；分区按画着的内容长高，只算预览的', async (t) => {
  setup(t);
  await measure('b', 130);
  preview('a', { x: 5 });
  reportMeasure('s', { sectionH: 500 }, 'preview');
  reportMeasure('b', null, 'preview');
  await null;
  assert.deepEqual([shownMeasures().get('s').sectionH, shownMeasures().has('b')], [500, false]);
  assert.deepEqual([currentMeasures().get('s'), currentMeasures().get('b').h], [undefined, 130]);
  preview('a', { x: 6 }); // 效果换一档，分区的还在
  assert.equal(shownMeasures().get('s').sectionH, 500);
  clearPreview(owner);
  assert.equal(shownMeasures().get('s'), undefined);
});
