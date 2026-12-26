// 批注在哪是凭相近的字猜的：文档和网页说同一句话、画同样的标记；只标出来；原话回来了、锚换成了认得准的，就去掉。
// 画在页面上的样子在测试台里看（harness-markdown.mjs 的 remark-maybe、harness-html.mjs 的 unsure）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { textTools as tools } from '../plugin/view/host/capabilities/text-comments.mjs';
import { editorSource } from './support/editor.mjs';
import { createTracker } from '../vendor/open-artifacts/packages/markdown-editor/src/tracker.ts';

const file = (name) => new URL(`../vendor/open-artifacts/packages/editor-kit/src/collab/${name}.ts`, import.meta.url).href;
const load = editorSource({ 'editor-kit/src/index': `export { MAYBE, MAYBE_MARK } from '${file('maybe')}';` });
const { listRows } = await load('editor-kit/src/collab/talk');
const { remarkNote, remarkQuoted, remarkTitle } = await load('markdown-editor/src/titles');
const { SKIN } = await load('html-editor/src/skin');

const SAID = '内容改过，可能是这一处';
const [FRIDAY, MONDAY] = ['每周五交一次周报', '每周一交一次周报'];
const doc = (...lines) => `# 安排\n\n${lines.map((line) => `- ${line}\n`).join('')}`;
const BOTH = doc(FRIDAY, MONDAY, '月底对账');
const LEFT = doc(MONDAY, '月底对账');

/** 对 `quote` 说过一句，之后在 `text` 上打开页面。`row()`：「全部批注」里那一行。 */
function open(text, quote = FRIDAY, written = BOTH) {
  const from = written.indexOf(quote);
  const thread = { id: 't1', status: 'open', label: remarkQuoted(quote), location: {}, anchor: tools.anchor(written, { from, to: from + quote.length }), messages: [{ at: '2026-01-01', author: { kind: 'person' }, text: '只留一次' }] };
  const w = { text, thread };
  const tracker = createTracker(tools);
  w.hold = () => tracker.hold([w.thread], w.text);
  w.hold();
  w.become = (next, byPerson = false) => {
    const before = w.text;
    w.text = next;
    tracker.moved(tools.hunks(before, next), byPerson, () => next, () => before);
  };
  w.now = () => { const at = tracker.at('t1'); return at && w.text.slice(at.from, at.to); };
  w.row = () => listRows([w.thread], { unsent: [], whole: '整份文档', isWhole: () => false, note: (one) => remarkNote(tracker, one), title: (one) => remarkTitle(one, w.now()) }).open[0].where;
  return w;
}

test('那一行删了，重新打开后标到长得像的隔壁：列表里写明可能是；原话写回来就去掉', () => {
  const w = open(LEFT);
  assert.equal(w.row(), `「${MONDAY}」 · ${SAID}`);
  w.become(LEFT.replace('月底对账', '月底把账对一遍'));
  assert.equal(w.row(), `「${MONDAY}」 · ${SAID}`, '别人改了别处');
  w.become(w.text.replace(MONDAY, '每周一交两次周报'), true);
  assert.equal(w.row(), `「每周一交两次周报」 · ${SAID}`, '人在猜的那几个字里打了字，也不当成准的');
  w.become(BOTH);
  assert.equal(w.row(), `「${FRIDAY}」`);
});

test('模块照改动推的也写明可能是；它说没了，这里不自己认回来', () => {
  const w = open(BOTH);
  const value = JSON.parse(w.thread.anchor);
  w.thread = { ...w.thread, anchor: JSON.stringify({ ...value, at: { soft: true } }) };
  w.hold();
  assert.equal(w.row(), `「${FRIDAY}」 · ${SAID}`);
  w.thread = { ...w.thread, anchor: JSON.stringify({ ...value, lost: true }) };
  w.hold();
  assert.equal(w.row(), `「${FRIDAY}」 · 原文已改动`);
});

test('锚换成了认得准的一处：不再说可能是', () => {
  const w = open(LEFT);
  const from = LEFT.indexOf('月底对账');
  w.thread = { ...w.thread, anchor: tools.anchor(LEFT, { from, to: from + 4 }) };
  w.hold();
  assert.equal(w.row(), '「月底对账」');
});

test('说得准的不标：没动过的、跟着改写走的；没了的照旧说原文已改动', () => {
  const w = open(BOTH);
  assert.equal(w.row(), `「${FRIDAY}」`);
  w.become(BOTH.replace(FRIDAY, '每周五下午交一次周报'), true);
  assert.equal(w.row(), '「每周五下午交一次周报」');
  assert.equal(open(doc('月底对账')).row(), `「${FRIDAY}」 · 原文已改动`);
});

test('网页的那句话、空心的标记，一个字没变', async () => {
  const { MAYBE } = await load('editor-kit/src/collab/maybe');
  assert.equal(MAYBE, SAID);
  assert.ok(SKIN.includes('\n.mark[data-tone~=unsure]>.dot,.mark.taken>.dot{background:rgba(255,255,255,.55);color:transparent;box-shadow:inset 0 0 0 2px #7c7c83}\n'));
});
