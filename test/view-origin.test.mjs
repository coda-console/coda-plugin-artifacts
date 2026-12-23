// 采纳之后再调从哪里算起（whiteboard-editor/src/lib/origin.ts）：现在的白板，只把这块面板改到的那几处换回采纳前的样子。
import assert from 'node:assert/strict';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';

const { adoptionOf, boxesOf, rebased, standing, startOf, tidy, written } = await editorSource()('whiteboard-editor/src/lib/origin');

const note = (id, x, more = {}) => ({ id, type: 'note', x, y: 0, w: 160, h: 120, text: id, color: 'yellow', ...more });
const docsOf = (...elements) => tidy(Object.fromEntries([
  ['board/meta', { v: 1, title: '', order: elements.map((one) => one.id) }],
  ...elements.map(({ id, ...doc }) => [`elements/${id}`, doc]),
]));
const el = (docs, id) => docs[`elements/${id}`];
const set = (docs, id, fields) => written(docs, { [`elements/${id}`]: { ...el(docs, id), ...fields } });
const order = (docs) => docs['board/meta'].order;
const none = () => undefined;
/** 从 before 采纳 changes：回答这次采纳和采纳后的文档。 */
const adopt = (version, before, changes, earlier) => {
  const after = written(before, changes);
  return [adoptionOf({ version, inputs: { v: version } }, before, after, earlier, none), after];
};
const spread = (docs, gap) => Object.fromEntries(['a', 'b'].map((id, i) => [`elements/${id}`, { ...el(docs, id), x: i * gap }]));

test('别处改过：起点里那几处是采纳前的，别处是现在的；算出的改动不带别处', () => {
  const before = docsOf(note('a', 0), note('b', 200), note('c', 400));
  const [adoption, after] = adopt(2, before, spread(before, 300));
  const now = set(after, 'c', { text: '后来写的' });
  assert.equal(standing([adoption], now), adoption);
  const start = startOf(adoption, now, new Map());
  assert.deepEqual([el(start.docs, 'b').x, el(start.docs, 'c').text], [200, '后来写的']);
  assert.deepEqual(Object.keys(rebased(spread(start.docs, 250), adoption, start.docs, now)), ['elements/b']);
  assert.deepEqual(rebased(spread(start.docs, 300), adoption, start.docs, now), {}); // 取值没变就什么都不用写
});

test('改到的那几处有一处后来被改过：不再从采纳前算；改回来又算', () => {
  const before = docsOf(note('a', 0), note('b', 200));
  const [adoption, after] = adopt(2, before, spread(before, 300));
  const moved = set(after, 'b', { y: 9 });
  assert.equal(standing([adoption], moved), undefined);
  assert.equal(standing([adoption], set(moved, 'b', { y: 0 })), adoption);
  assert.equal(standing([adoption], before), undefined); // 撤销了
});

test('连着采纳：每一处取第一次被改到之前的样子；撤销后一次就站在前一次上', () => {
  const v1 = docsOf(note('a', 0), note('b', 200), note('c', 400));
  const [first, v2] = adopt(2, v1, { 'elements/b': { ...el(v1, 'b'), x: 300 } });
  const [second, v3] = adopt(3, v2, { 'elements/b': { ...el(v2, 'b'), x: 350 }, 'elements/c': { ...el(v2, 'c'), x: 900 } }, first);
  const start = startOf(second, v3, new Map());
  assert.deepEqual([el(start.docs, 'b').x, el(start.docs, 'c').x], [200, 400]);
  assert.equal(standing([first, second], v3), second);
  assert.equal(standing([first, second], v2), first);
  // 前一次之后别人改过，后一次是从那时的样子算的：别人的改动不能带回去。
  const other = set(v2, 'b', { x: 310 });
  const [fresh, v4] = adopt(4, other, { 'elements/b': { ...el(other, 'b'), x: 500 } }, standing([first], other));
  assert.equal(el(startOf(fresh, v4, new Map()).docs, 'b').x, 310);
});

test('新加的、删掉的：起点里没有新加的、有删掉的；别处又加了元素不算改过，层级保住', () => {
  const before = docsOf(note('a', 0), note('b', 200), note('c', 400));
  const [adoption, after] = adopt(2, before, { 'elements/n': (({ id, ...doc }) => doc)(note('n', 600)), 'elements/b': null });
  const now = written(after, { 'elements/z': (({ id, ...doc }) => doc)(note('z', 900)) });
  assert.equal(standing([adoption], now), adoption);
  const start = startOf(adoption, now, new Map()).docs;
  assert.equal(el(start, 'n'), undefined);
  assert.deepEqual(order(start), ['a', 'b', 'c', 'z']);
  const back = rebased({}, adoption, start, now);
  assert.equal(back['elements/n'], null);
  assert.equal(back['elements/b'].x, 200);
  assert.deepEqual(order(written(now, back)), ['a', 'b', 'c', 'z']);
});

test('改过先后的：别处又加了元素照样站得住，换回采纳前的先后；先后被别人改了就不算', () => {
  const before = docsOf(note('a', 0), note('b', 200), note('c', 400));
  const [adoption, after] = adopt(2, before, { 'board/meta': { ...before['board/meta'], order: ['c', 'b', 'a'] } });
  const now = written(after, { 'elements/z': (({ id, ...doc }) => doc)(note('z', 900)) });
  assert.equal(standing([adoption], now), adoption);
  assert.deepEqual(order(startOf(adoption, now, new Map()).docs).filter((id) => id !== 'z'), ['a', 'b', 'c']);
  assert.equal(standing([adoption], written(after, { 'board/meta': { ...after['board/meta'], order: ['b', 'c', 'a'] } })), undefined);
});

test('贴纸记着的底下那张在哪，页面自己会更新：不算被改过', () => {
  const sticker = { id: 's', type: 'sticker', glyph: '⭐', x: 10, y: 10, w: 48, h: 48, on: ['a', 0, 0, 10, 10] };
  const before = docsOf(note('a', 0), sticker);
  assert.ok(el(before, 's').on);
  const [adoption, after] = adopt(2, before, { 'elements/a': { ...el(before, 'a'), x: 100 }, 'elements/s': { ...el(before, 's'), x: 110 } });
  assert.equal(standing([adoption], set(after, 's', { on: ['a', 100, 0, 110, 10] })), adoption);
});

test('多大：别处用现在量到的，那几处用采纳前量到的；不知道的估', () => {
  const before = docsOf(note('a', 0), note('b', 200));
  const after = written(before, { 'elements/a': { ...el(before, 'a'), text: '长' } });
  const adoption = adoptionOf({ version: 2, inputs: {} }, before, after, undefined, () => ({ h: 180 }));
  const now = new Map([['a', { h: 500 }], ['b', { h: 140 }]]);
  const { boxes } = startOf(adoption, after, now);
  assert.deepEqual([boxes.a.h, boxes.b.h], [180, 140]);
  assert.equal(startOf(adoptionOf({ version: 2, inputs: {} }, before, after, undefined, none), after, now).boxes.a.h, boxesOf([note('a', 0)], new Map()).a.h);
});
