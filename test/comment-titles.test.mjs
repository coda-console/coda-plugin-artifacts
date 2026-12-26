// 指着字的批注，标题按现在找得到的字写；下面那一行才写原来说的是什么。当初那几个字在两行里只出现一次。
// 白板（collab/said.ts 的 boardTitle）、文档（markdown-editor 的 titles.ts）和「全部批注」的列表行。
import assert from 'node:assert/strict';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';
import { changeOf, drift } from '../plugin/lib/text/drift.mjs';
import { textTools } from '../plugin/view/host/capabilities/words.mjs';

const SAID_NOTE = new URL('../vendor/open-artifacts/packages/editor-kit/src/collab/said-note.ts', import.meta.url).href;
const load = editorSource({
  'editor-kit/src/index': `export { saidNote } from '${SAID_NOTE}'; export { MAYBE } from '${SAID_NOTE.replace('said-note', 'maybe')}';`,
  'whiteboard-editor/src/services/session': 'export const maybeSession = () => null;',
  'whiteboard-editor/src/state/looking-back': 'export const useLookingBack = {};',
  'whiteboard-editor/src/state/preferences': 'export const usePreferences = {};',
  'whiteboard-editor/src/state/shown-board': 'export const useShownBoard = () => [];',
  'whiteboard-editor/src/collab/proposal-panel': 'export const useProposals = {};',
});
const { saidNote } = await load('editor-kit/src/collab/said-note');
const { boardTitle, placeAgain, saidRange } = await load('whiteboard-editor/src/collab/said');
const { partLabel, quotedWords } = await load('whiteboard-editor/src/collab/part-label');
const { remarkQuoted, remarkTitle } = await load('markdown-editor/src/titles');
const { listRows } = await load('editor-kit/src/collab/talk');

const note = (text) => ({ id: 'n1', type: 'note', x: 0, y: 0, w: 200, h: 160, color: 'yellow', text });
const table = (rows) => ({ id: 'b1', type: 'table', x: 0, y: 0, w: 320, h: 150, color: 'blue', head: true, cols: { c1: { at: 1 }, c2: { at: 2 } }, rows });
const ROWS = { r1: { at: 1, c1: '月份', c2: '收入' }, r2: { at: 2, c1: '三月', c2: '12 万' } };

/** 模块跟着改动把锚挪到新字上。 */
const moved = (one, before, after) => ({ ...one, location: { ...one.location, text: drift(one.location.text, changeOf(before, after)).anchor } });
/** 在 `element` 的 `part` 里对 `words` 说的一句（`words` 为 null：整格），存下的标题照编辑器起的。 */
function thread(element, part, whole, words) {
  const location = { ids: [element.id], part };
  if (words !== null) {
    const from = whole.indexOf(words);
    location.text = JSON.parse(textTools.anchor(whole, { from, to: from + words.length }));
    location.text.said = words;
  }
  return { id: 't', label: partLabel(element, part, words), location };
}
const lineOf = (one, now, quoted = quotedWords) => {
  const line = saidNote(textTools, JSON.stringify(one.location.text), now, { title: one.label, quoted });
  return line && line.before + line.said + line.after;
};

test('白板：字改了，标题写现在的字，下一行写原话', () => {
  const before = note('发版计划\n我们下周三发版');
  const one = thread(before, 'text', before.text, '下周三');
  assert.equal(boardTitle(one, [before], textTools), one.label, '字没动时和存下的一样');
  const after = note('发版计划\n我们尽快发版');
  const then = moved(one, before.text, after.text);
  assert.equal(boardTitle(then, [after], textTools), '便签「发版计划…」里的「尽快」');
  assert.equal(lineOf(one, '尽快'), '原来说的是「下周三」');
  assert.equal(one.label.endsWith('「下周三」'), true, '存下的标题不改写');
});

test('白板：那几个字没了，标题照旧是存下的那句，下一行不再引一遍', () => {
  const before = note('发版计划\n我们下周三发版');
  const one = thread(before, 'text', before.text, '下周三');
  assert.equal(boardTitle(one, [note('发版计划')], textTools), one.label);
  assert.equal(boardTitle(one, [], textTools), one.label, '整张便签删了也一样');
  assert.equal(lineOf(one, null), '这几个字已经改掉了');
  // 标题里没有当初那几个字（别处起的标题、发出前字就变了）：还得引全，不然哪儿都看不到了。
  assert.equal(lineOf({ ...one, label: '便签「发版计划…」' }, null), '原来说的是「下周三」，这几个字已经改掉了');
  assert.equal(lineOf({ ...one, label: '便签里的「下周四」' }, null), '原来说的是「下周三」，这几个字已经改掉了');
});

test('白板：长引文在标题里截过，也算写着了', () => {
  const words = '下周三下午三点前把清单上剩下的两项补齐并且发到群里请大家再看一遍';
  const before = note(`发版计划\n${words}`);
  const one = thread(before, 'text', before.text, words);
  assert.ok(one.label.endsWith('…」'), one.label);
  assert.equal(lineOf(one, null), '这几个字已经改掉了');
});

test('白板：表格一格，行名、列名和引的字都写现在的', () => {
  const before = table(ROWS);
  const whole = thread(before, 'rows/r2/c2', '12 万', null);
  const words = thread(before, 'rows/r2/c2', '12 万', '12');
  assert.equal(whole.label, '表格的「三月 · 收入」');
  const after = table({ r1: { at: 1, c1: '月份', c2: '营收' }, r2: { at: 2, c1: '3 月', c2: '13 万' } });
  assert.equal(boardTitle(whole, [after], textTools), '表格的「3 月 · 营收」');
  assert.equal(boardTitle(moved(words, '12 万', '13 万'), [after], textTools), '表格的「3 月 · 营收」里的「13」');
  const gone = table({ r1: ROWS.r1 });
  assert.equal(boardTitle(whole, [gone], textTools), whole.label, '那一行删了：存下的那句');
  assert.equal(boardTitle(words, [gone], textTools), words.label);
});

test('白板：不指部件的批注标题不动', () => {
  const one = { id: 't', label: '便签「发版计划」', location: { ids: ['n1'] } };
  assert.equal(boardTitle(one, [note('别的字')], textTools), one.label);
});

test('文档：标题写现在指着的字；没了、整份的照旧', () => {
  const one = { id: 't', label: '「下周三」', anchor: '{}' };
  assert.equal(remarkTitle(one, '尽快'), '「尽快」');
  assert.equal(remarkTitle(one, null), '「下周三」');
  assert.equal(remarkTitle({ ...one, label: '整份文档', anchor: '' }, '尽快'), '整份文档');
  assert.equal(remarkTitle(one, '两行\n  并成一行'), '「两行 并成一行」');
  const anchor = JSON.stringify({ ...JSON.parse(textTools.anchor('我们下周三发版', { from: 2, to: 5 })), said: '下周三' });
  assert.deepEqual(saidNote(textTools, anchor, null, { title: one.label, quoted: remarkQuoted }), { before: '这几个字已经改掉了', said: '', after: '' });
});

test('列表行的位置用算出来的标题', () => {
  const made = (id) => ({ id, status: 'open', label: `存下的 ${id}`, location: {}, messages: [{ id: 'm', at: '2026-01-01T00:00:00Z', text: '看看', author: { kind: 'person', name: '我' } }] });
  const rows = listRows([made('a'), made('w')], { unsent: [], whole: '整份', isWhole: (one) => one.id === 'w', note: () => null, title: (one) => `现在的 ${one.id}` });
  assert.deepEqual(Object.fromEntries(rows.open.map((row) => [row.thread.id, row.where])), { a: '现在的 a', w: '整份' });
});

test('白板上一样的话有两份：对上过以后照改动平移，不看锚里旧的位置；清单照的就是现在这份字时才照它', () => {
  const [row, said] = ['本次变更涉及生产环境，值班同学需要提前确认版本、备份、告警和回滚流程。请核对审批结果，并将复核情况同步给发布负责人和值班同事，确认无误后按既定窗口执行。\n', '核对审批结果'];
  const text = `${row}结尾`;
  const anchor = JSON.stringify(thread(note(text), 'text', text, said).location.text);
  const at = (now) => saidRange(note(now), 'text', anchor, textTools)?.from;
  const home = text.indexOf(said);
  assert.equal(at(text), home);
  assert.equal(at(`问${text}`), home + 1);
  assert.equal(at(`${row.replace('版本', '')}${text}`), home + row.length - 2);
  assert.equal(at(row + text), home + row.length, '前面那行改成了一样的，正好落在旧的位置上');
  placeAgain();
  assert.equal(at(row + text), home);
  placeAgain();
  assert.equal(at(`问题。\n${text}`), home + 4);
  assert.equal(at(`${row}另一行。\n问题。\n${text}`), home + row.length + 9, '一次贴进来的那份离原来的位置更近，也不过去');
});
