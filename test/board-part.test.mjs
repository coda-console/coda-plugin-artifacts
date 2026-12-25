// 白板批注指着元素里的几个字、表格一格（location.part）：按画出来的字记位置，助手看到是哪几个字、哪一格、现在是什么。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boardFormat } from '../plugin/lib/formats/board.mjs';
import { markdownFormat } from '../plugin/lib/formats/markdown.mjs';
import { cellName, partText } from '../plugin/lib/oa/board-core.mjs';
import { normalizedElement } from '../plugin/lib/formats/board-elements.mjs';
import { makeAnchor, saying } from '../plugin/lib/text/anchor.mjs';

const NOTE = { type: 'note', x: 0, y: 0, w: 260, h: 220, color: 'yellow', text: '周会结论\n- **下周三**发版\n- [发布清单](https://example.com) 还差两项\n改 A -> B 后再说' };
const TABLE = { type: 'table', x: 0, y: 300, head: true, cols: { c1: { at: 1, w: 120 }, c2: { at: 2, w: 180 } }, rows: { r1: { at: 1, c1: '月份', c2: '收入' }, r2: { at: 2, c1: '三月', c2: '**120** 万' } } };
const note = normalizedElement('n1', NOTE);
const table = normalizedElement('tb', TABLE);
const about = (element, part, words) => {
  const text = partText(element, part);
  const at = text.indexOf(words);
  assert.ok(at >= 0, `${text} 里没有 ${words}`);
  return saying(makeAnchor(text, at, at + words.length), words);
};
const thread = (element, part, text) => ({ id: 't1', anchor: '', location: { ids: [element.id], part, ...(text ? { text } : {}) } });
const documents = (...elements) => new Map(elements.map(([id, data]) => [`elements/${id}`, data]));
const where = (one, docs = documents(['n1', NOTE], ['tb', TABLE])) => boardFormat.describeAnchor(one, docs);

test('部件的字是画出来的字：没有标记和列表记号，箭头照画的样子', () => {
  assert.equal(partText(note, 'text'), '周会结论\n下周三发版\n发布清单 还差两项\n改 A → B 后再说');
  assert.equal(partText(table, 'rows/r2/c2'), '120 万');
  assert.equal(partText(table, 'rows/r9/c2'), null);
  assert.equal(partText(table, 'text'), null);
  assert.equal(cellName(table, 'r2', 'c2'), '三月 · 收入');
  assert.equal(cellName(table, 'r1', 'c1'), '第 1 行 · 第 1 列');
});

test('助手看到的话：哪几个字、哪一格，改过、删掉了照实说', () => {
  const words = thread(note, 'text', about(note, 'text', '下周三'));
  assert.match(where(words), /里的「下周三」$/);
  const changed = { ...NOTE, text: NOTE.text.replace('下周三', '尽快') };
  const followed = boardFormat.anchorTouched(words.location, NOTE, changed);
  assert.equal(followed.touched, true);
  assert.match(where({ ...words, location: followed.location }, documents(['n1', changed])), /里的「尽快」（原来说的是「下周三」）/);
  const gone = { ...NOTE, text: NOTE.text.replace('- **下周三**发版\n', '') };
  const lost = boardFormat.anchorTouched(words.location, NOTE, gone);
  assert.match(where({ ...words, location: lost.location }, documents(['n1', gone])), /原来说的是「下周三」，这几个字已经改掉了，它现在是“周会结论 发布清单/);

  const cell = thread(table, 'rows/r2/c2');
  assert.match(where(cell), /「三月 · 收入」这一格（rows\/r2\/c2），这一格现在是“120 万”/);
  const { r2: _, ...rows } = TABLE.rows;
  assert.match(where(cell, documents(['tb', { ...TABLE, rows }])), /原来说的那一格（rows\/r2\/c2）已经删掉了/);
  assert.match(where(thread(table, 'rows/r2/c2', about(table, 'rows/r2/c2', '120'))), /这一格（rows\/r2\/c2）里的「120」/);
});

test('只有那几个字、那一格变了才算碰到；说整样元素的照旧按文档判断', () => {
  const words = thread(note, 'text', about(note, 'text', '下周三'));
  const elsewhere = { ...NOTE, color: 'blue', text: NOTE.text.replace('还差两项', '还差一项') };
  assert.equal(boardFormat.anchorTouched(words.location, NOTE, elsewhere).touched, false);
  const cell = thread(table, 'rows/r2/c2');
  assert.equal(boardFormat.anchorTouched(cell.location, TABLE, { ...TABLE, rows: { ...TABLE.rows, r2: { ...TABLE.rows.r2, c1: '四月' } } }).touched, false);
  assert.equal(boardFormat.anchorTouched(cell.location, TABLE, { ...TABLE, rows: { ...TABLE.rows, r2: { ...TABLE.rows.r2, c2: '130 万' } } }).touched, true);
  assert.equal(boardFormat.anchorTouched({ ids: ['n1'], x: 0, y: 0 }, NOTE, elsewhere), undefined);
});

test('批注列表的摘要；旧批注和从前一样', () => {
  const words = thread(note, 'text', about(note, 'text', '下周三'));
  assert.deepEqual(boardFormat.anchorSummary(words), { ids: ['n1'], part: 'text', quote: '下周三' });
  assert.deepEqual(boardFormat.anchorSummary({ anchor: '', location: { ids: ['n1'] } }), { ids: ['n1'] });
  assert.deepEqual(boardFormat.anchorPaths(words), ['elements/n1']);
  assert.match(where({ id: 't0', anchor: '', location: { ids: ['n1'] } }), /^元素 n1/);
});

test('文档的批注改过、删掉了，助手也看得到原来说的是什么', () => {
  const { location } = markdownFormat.anchorFor(['下周三'], new Map([['text/body', { text: '我们打算下周三发版\n' }]]));
  assert.equal(location.text.said, '下周三');
  const describe = (text) => markdownFormat.describeAnchor({ location }, new Map([['text/body', { text }]]));
  assert.doesNotMatch(describe('我们打算下周三发版\n'), /原来说的是/);
  assert.match(describe('另起的第一行\n'), /定不到位置；原来说的是「下周三」/);
});
