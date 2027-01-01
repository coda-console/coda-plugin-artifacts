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
const ALL = documents(['n1', NOTE], ['tb', TABLE]);
/** 现在叫什么：[原话, 说明, 说不说得准, 没了]。 */
const told = (location, docs = ALL) => {
  const { words, note, sure, gone } = boardFormat.tell(location, docs);
  return [words, note, sure, gone];
};
const went = (location, id, before, after) => boardFormat.follow(location, { path: `elements/${id}`, before, after });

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
  assert.deepEqual(told(words.location), ['下周三', undefined, undefined, undefined]);
  const changed = { ...NOTE, text: NOTE.text.replace('下周三', '尽快') };
  const followed = went(words.location, 'n1', NOTE, changed);
  assert.equal(followed.touched, true);
  assert.deepEqual(told(followed.location, documents(['n1', changed])), ['尽快', '原来说的是「下周三」', 'likely', undefined]);
  const gone = { ...NOTE, text: NOTE.text.replace('- **下周三**发版\n', '') };
  const lost = went(words.location, 'n1', NOTE, gone);
  assert.deepEqual(told(lost.location, documents(['n1', gone])), [undefined, '原来说的是「下周三」', undefined, true]);

  const cell = thread(table, 'rows/r2/c2');
  const named = '表格「月份, 收入」的「三月 · 收入」这一格';
  assert.deepEqual(told(cell.location), [undefined, `${named}，现在是「120 万」`, undefined, undefined]);
  const { r2: _, ...rows } = TABLE.rows;
  assert.deepEqual(told(cell.location, documents(['tb', { ...TABLE, rows }])), [undefined, '原来是表格里的一格', undefined, true]);
  assert.deepEqual(told(thread(table, 'rows/r2/c2', about(table, 'rows/r2/c2', '120')).location), ['120', named, undefined, undefined]);
});

test('只有那几个字、那一格变了才算碰到；说整样元素的照旧按文档判断', () => {
  const words = thread(note, 'text', about(note, 'text', '下周三'));
  const elsewhere = { ...NOTE, color: 'blue', text: NOTE.text.replace('还差两项', '还差一项') };
  assert.equal(went(words.location, 'n1', NOTE, elsewhere).touched, false);
  const cell = thread(table, 'rows/r2/c2');
  assert.equal(went(cell.location, 'tb', TABLE, { ...TABLE, rows: { ...TABLE.rows, r2: { ...TABLE.rows.r2, c1: '四月' } } }).touched, false);
  assert.equal(went(cell.location, 'tb', TABLE, { ...TABLE, rows: { ...TABLE.rows, r2: { ...TABLE.rows.r2, c2: '130 万' } } }).touched, true);
  assert.equal(went({ ids: ['n1'], x: 0, y: 0 }, 'n1', NOTE, elsewhere).touched, true);
});

test('指着几个字的说得出在哪份文档；指着整样的叫得出名', () => {
  const words = thread(note, 'text', about(note, 'text', '下周三'));
  assert.deepEqual(boardFormat.tell(words.location).docs, ['elements/n1']);
  const whole = boardFormat.tell({ ids: ['n1'] }, ALL);
  assert.deepEqual(whole.path, ['elements', 'n1']);
  assert.match(whole.note, /^便签「周会结论/);
});

test('文档的批注改过、删掉了，助手也看得到原来说的是什么', () => {
  const docs = (text) => new Map([['text/body', { text }]]);
  const { location } = markdownFormat.readPlace([{ short: '下周三' }], docs('我们打算下周三发版\n'));
  assert.equal(location.text.said, '下周三');
  assert.equal(markdownFormat.tell(location, docs('我们打算下周三发版\n')).note, '第 1 行');
  const lost = markdownFormat.tell(location, docs('另起的第一行\n'));
  assert.deepEqual([lost.note, lost.gone], ['原来说的是「下周三」', true]);
});
