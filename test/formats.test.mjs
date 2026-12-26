// 格式适配器：按扩展名登记；白板适配器的规整与 OA 读文件的结果一致。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { formatOf, registerFormat } from '../plugin/lib/formats/index.mjs';
import { boardFormat, mergeOrder } from '../plugin/lib/formats/board.mjs';
import { ELEMENT_TYPES, MAX_BOARD_ELEMENTS, normalizeElement, parseBoardContent } from '../plugin/lib/oa/board-core.mjs';
import { SAMPLE } from './support/mock-coda.mjs';
import { textFormat } from './support/text-format.mjs';

test('按扩展名找格式，不认识的扩展名报 not_board', () => {
  assert.equal(formatOf('a/b.board.json'), boardFormat);
  assert.throws(() => formatOf('a/b.json'), { code: 'not_board' });
});

test('登记入口：登记后按扩展名找得到，取消后恢复原样；报错说出现在能打开的几种', () => {
  const refused = { code: 'not_board', message: '只能打开 .board.json、.md、.html、.htm、.tune 文件' };
  assert.throws(() => formatOf('a/b.fake.txt'), refused);
  assert.throws(() => formatOf(undefined), refused);
  const unregister = registerFormat(textFormat);
  assert.equal(formatOf('a/b.fake.txt'), textFormat);
  assert.equal(formatOf('a/b.board.json'), boardFormat, '白板照旧');
  assert.throws(() => formatOf('a/b.json'), { code: 'not_board', message: '只能打开 .board.json、.md、.html、.htm、.tune、.fake.txt 文件' });
  unregister();
  unregister(); // 重复取消不出错、不影响别的登记
  assert.throws(() => formatOf('a/b.fake.txt'), refused);
  assert.equal(formatOf('a/b.board.json'), boardFormat);
});

test('箭头端点：OA 认识的每种元素类型，适配器删不删箭头和 OA 写文件时删不删一致', async () => {
  const { documents } = boardFormat.parse(await readFile(SAMPLE, 'utf8'));
  const sample = (type) => [...documents.values()].find((data) => data.type === type);
  // 每种类型一个 OA 能读的元素：示例白板里有的照抄，没有的补上 OA 要求的字段。
  const extra = { sticker: { glyph: '🙂' }, link: { href: 'https://example.com/' } };
  const anchor = { ...sample('shape'), id: 'anchor' };
  const other = { ...sample('shape'), id: 'other' }; // 被测的是箭头时，它两端连 anchor 和 other
  for (const type of ELEMENT_TYPES) {
    const target = { ...(sample(type) ?? { type, x: 0, y: 0, w: 100, h: 100, ...extra[type] }), id: 'target' };
    if (type === 'arrow') Object.assign(target, { from: 'anchor', to: 'other' });
    assert.ok(normalizeElement(target), `${type}：示例元素 OA 读得了`);
    const arrow = { ...sample('arrow'), id: 'probe', from: 'anchor', to: 'target' };
    const kept = parseBoardContent({ elements: [anchor, other, target, arrow] }).elements.some((element) => element.id === 'probe');
    const board = new Map([
      ['board/meta', { v: 1, title: 't', order: ['anchor', 'other', 'target', 'probe'] }],
      ...[anchor, other, target, arrow].map(({ id, ...data }) => [`elements/${id}`, data]),
    ]);
    const removed = boardFormat.normalize(board, ['elements/probe']).get('elements/probe') === null;
    assert.equal(removed, !kept, type);
  }
});

test('规整：端点不在的箭头删掉，order 去掉不在的、补上没列的，和写出再读回的文件一致', async () => {
  const { documents, context } = boardFormat.parse(await readFile(SAMPLE, 'utf8'));
  const after = new Map(documents);
  after.delete('elements/e4'); // e6（e3→e4）、e7（e4→e5）悬空
  after.set('elements/n1', { type: 'text', x: 0, y: 0, text: '没列进顺序的' });
  after.set('board/meta', { ...after.get('board/meta'), order: [...after.get('board/meta').order, 'ghost'] });
  const changes = boardFormat.normalize(after, ['elements/e4', 'elements/n1', 'board/meta']);
  assert.deepEqual([...changes.keys()].sort(), ['board/meta', 'elements/e6', 'elements/e7', 'elements/n1']);
  assert.equal(changes.get('elements/n1').size, 'body', 'OA 补上的默认字段');
  for (const [path, data] of changes) data === null ? after.delete(path) : after.set(path, data);
  const reread = boardFormat.parse(boardFormat.serialize(after, context)).documents;
  for (const path of new Set([...reread.keys(), ...after.keys()])) {
    if (boardFormat.isPersisted(path)) assert.deepEqual(after.get(path), reread.get(path), path);
  }
  assert.equal(boardFormat.normalize(after, [...after.keys()]).size, 0, '规整过的再规整没有变化');
});

test('合并 order：视图不知道的留在原来的相对位置，删掉的去掉，双方都知道的按视图的', () => {
  const exists = (id) => id !== 'gone';
  assert.deepEqual(mergeOrder(['a', 'b', 'x', 'c', 'gone'], ['c', 'b', 'a', 'gone'], exists), ['c', 'b', 'x', 'a']);
  assert.deepEqual(mergeOrder(['x', 'a', 'b'], ['b', 'a', 'new'], exists), ['x', 'b', 'a', 'new']);
});

test('规整：超过元素上限（外部合并造成）时 board/meta 的 order 不被截短，只去掉不在的', () => {
  const documents = new Map();
  const ids = Array.from({ length: MAX_BOARD_ELEMENTS + 5 }, (_, index) => `n${String(index).padStart(4, '0')}`);
  for (const [index, id] of ids.entries()) documents.set(`elements/${id}`, { type: 'note', x: index, y: 0, w: 100, h: 100, text: '' });
  documents.set('board/meta', { v: 1, title: 't', order: [...ids, 'ghost'] });
  assert.deepEqual(boardFormat.normalize(documents, []).get('board/meta').order, ids);
});
