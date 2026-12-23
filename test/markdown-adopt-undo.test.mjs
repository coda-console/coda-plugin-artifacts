// 采纳面板套进来的一步和撤销：真的撤销历史接着同步核心（markdown-editor 的 changes.ts、placing.ts，lib/text/sync.mjs）。
// 采纳写进来的字和人打的一样算：撤销打字、撤销采纳时，都不切开、不退掉紧挨着的别处写的字。
import assert from 'node:assert/strict';
import test from 'node:test';
import { fromEditor, toEditor } from '../plugin/lib/text/sync.mjs';
import { textTools as tools } from '../plugin/view/host/capabilities/text-comments.mjs';
import { headlessEditor } from './support/headless-markdown.mjs';
import { serverEdit, world } from './support/sync-world.mjs';

function start(raw) {
  let editor;
  const w = world({ raw, makeEditor: (doc, clock) => (editor = headlessEditor(doc, { now: () => clock.now(), tools, onChange() {} })).port });
  const type = (after, insert) => {
    const at = editor.text().indexOf(after) + after.length;
    editor.type(at, at, insert);
    w.sync.edited();
  };
  return {
    editor, type, settle: () => w.clock.run(),
    other: (change) => serverEdit(w.server, 'agent', change),
    /** 一次采纳：按住、模块写成、事件到了、套进来。`during`：提交还没回来时做的事。 */
    async adopt(change, during = () => {}) {
      await w.clock.run();
      const hold = w.sync.hold();
      assert.ok(hold, '没同步完');
      const { text } = w.server.now();
      const written = fromEditor(text, change(toEditor(text)));
      w.server.commit(written, 'person');
      during();
      await w.clock.run();
      assert.equal(hold.adopt(written), true);
      await w.clock.run();
    },
    /** 提交被拒。 */
    async refused(during) {
      await w.clock.run();
      const hold = w.sync.hold();
      during();
      await w.clock.run();
      hold.release();
      await w.clock.run();
    },
    undo() {
      const done = editor.undo();
      w.sync.edited();
      return done;
    },
    redo() {
      editor.redo();
      w.sync.edited();
    },
    server: () => toEditor(w.server.now().text),
  };
}

const BASE = '甲段。\n\n乙段。\n';
const ADD = (text) => text.replace('甲段。', '甲段。\n\n采纳的一段。');
/** 助手另起一段：撤掉之后那段还是单独一段。 */
const BESIDE = [
  ['前面插一段', (text) => text.replace('采纳的一段。', '助手一段。\n\n采纳的一段。'), '助手一段。'],
  ['后面插一段', (text) => text.replace('采纳的一段。', '采纳的一段。\n\n助手一段。'), '助手一段。'],
];
/** 助手接在同一行上：撤掉的正是那一段字，助手的一字不少；那半行接到哪一行上和直接打字一样（不在这里规定）。 */
const SAME_LINE = [
  ['同一行前头接着写', (text) => text.replace('采纳的一段。', '助手说：采纳的一段。'), '助手说：'],
  ['同一行末尾接着写', (text) => text.replace('采纳的一段。', '采纳的一段。助手补一句。'), '助手补一句。'],
];
const onlyAdded = (text, words, base, beside) => {
  if (beside) return assert.equal(text, base.replace('甲段。', `甲段。\n\n${words}`));
  assert.ok(text.includes(words), text);
  assert.equal(text.replace(words, '').replace(/\n+/g, ''), base.replace(/\n+/g, ''));
};

for (const [list, beside] of [[BESIDE, true], [SAME_LINE, false]]) {
  for (const [name, change, words] of list) {
    test(`助手紧挨着采纳写进来的字${name}：撤销采纳只退采纳的，重做回得来`, async () => {
      const w = start(BASE);
      await w.adopt(ADD);
      w.other(change);
      await w.settle();
      const both = change(ADD(BASE));
      assert.equal(w.editor.text(), both);
      w.undo();
      await w.settle();
      onlyAdded(w.editor.text(), words, BASE, beside);
      assert.equal(w.server(), w.editor.text());
      assert.equal(w.editor.steps().undo, false);
      w.redo();
      await w.settle();
      assert.equal(w.editor.text(), both);
    });

    test(`助手紧挨着提交途中打的字${name}：撤销打字不动助手的，再撤一步退掉采纳`, async () => {
      const TAIL = (text) => `${text}\n尾段。\n`;
      const w = start(BASE);
      await w.adopt(TAIL, () => w.type('甲段。', '\n\n采纳的一段。'));
      w.other(change);
      await w.settle();
      assert.equal(w.editor.text(), change(TAIL(ADD(BASE))));
      w.undo();
      await w.settle();
      onlyAdded(w.editor.text(), words, TAIL(BASE), beside);
      w.undo();
      await w.settle();
      onlyAdded(w.editor.text(), words, BASE, beside);
      assert.equal(w.server(), w.editor.text());
    });
  }
}

test('提交途中撤销、重做不响应；回执到了，打的字排在采纳之后', async () => {
  const w = start(BASE);
  w.type('乙段。', '先打的。');
  await w.adopt(ADD, () => {
    w.type('先打的。', '途中打的。');
    w.undo();
    w.redo();
    assert.ok(w.editor.text().endsWith('乙段。先打的。途中打的。\n'));
  });
  assert.equal(w.editor.text(), '甲段。\n\n采纳的一段。\n\n乙段。先打的。途中打的。\n');
  w.undo();
  assert.equal(w.editor.text(), '甲段。\n\n采纳的一段。\n\n乙段。先打的。\n');
  w.undo();
  assert.equal(w.editor.text(), '甲段。\n\n乙段。先打的。\n');
  w.undo();
  assert.equal(w.editor.text(), BASE);
});

test('提交被拒：途中打的字照样能撤', async () => {
  const w = start(BASE);
  await w.refused(() => w.type('乙段。', '途中打的。'));
  assert.equal(w.server(), '甲段。\n\n乙段。途中打的。\n');
  w.undo();
  await w.settle();
  assert.equal(w.editor.text(), BASE);
  assert.equal(w.server(), BASE);
});

// 别处把采纳的字改走又改回来：按位置早对不上了，照 docs/runtime.md 4.5 节，撤销照样退得回采纳前。
const REWRITE = (text) => text.replace('采纳的一段。', '助手改写过了。');
const RESTORE = (text) => text.replace('助手改写过了。', '采纳的一段。');

test('采纳的字被别处改走：撤销、重做什么也不动，这一步不丢；改回来之后撤销退得掉、重做放得回', async () => {
  const w = start(BASE);
  w.type('乙段。', '先打的。');
  await w.adopt(ADD);
  w.other(REWRITE);
  await w.settle();
  const rewritten = w.editor.text();
  assert.equal(w.undo(), true);
  assert.equal(w.editor.text(), rewritten);
  w.redo();
  assert.equal(w.editor.text(), rewritten);
  w.other(RESTORE);
  await w.settle();
  w.undo();
  await w.settle();
  assert.equal(w.editor.text(), '甲段。\n\n乙段。先打的。\n');
  assert.equal(w.server(), w.editor.text());
  w.redo();
  await w.settle();
  assert.equal(w.editor.text(), '甲段。\n\n采纳的一段。\n\n乙段。先打的。\n');
  assert.equal(w.server(), w.editor.text());
  // 再退两步：采纳、之前打的字。
  w.undo();
  w.undo();
  await w.settle();
  assert.equal(w.editor.text(), BASE);
});

test('改走又改回来，中间没撤过：撤销照样退回采纳前', async () => {
  const w = start(BASE);
  await w.adopt((text) => text.replace('乙段。', '乙段改过。'));
  w.other((text) => text.replace('乙段改过。', '别处的话。'));
  await w.settle();
  w.other((text) => text.replace('别处的话。', '乙段改过。'));
  await w.settle();
  w.undo();
  await w.settle();
  assert.equal(w.editor.text(), BASE);
  assert.equal(w.server(), BASE);
  w.redo();
  await w.settle();
  assert.equal(w.editor.text(), '甲段。\n\n乙段改过。\n');
});

test('别处改回来的是采纳前的样子：撤销不再动，重做也不放回', async () => {
  const w = start(BASE);
  await w.adopt((text) => text.replace('乙段。', '乙段改过。'));
  w.other((text) => text.replace('乙段改过。', '乙段。'));
  await w.settle();
  w.undo();
  w.redo();
  await w.settle();
  assert.equal(w.editor.text(), BASE);
});

test('提交途中打过字的那次采纳，改走又改回来一样退得掉，打的字留着', async () => {
  const w = start(BASE);
  await w.adopt(ADD, () => w.type('乙段。', '途中打的。'));
  w.other(REWRITE);
  await w.settle();
  w.other(RESTORE);
  await w.settle();
  w.undo();
  await w.settle();
  assert.equal(w.editor.text(), '甲段。\n\n采纳的一段。\n\n乙段。\n');
  w.undo();
  await w.settle();
  assert.equal(w.editor.text(), '甲段。\n\n乙段。途中打的。\n'.replace('途中打的。', ''));
});

// 别处在人（或采纳）刚写进去的一大段里插一截：按字比出来的插法可能把成对的括号劈开（结果一样），撤销照位置删就剩半截。
for (const [open, close] of [['⟦', '⟧'], ['（', '）']]) {
  test(`别处在采纳写进来的那段里紧挨着同样的括号插一截${open}${close}：撤销采纳，别处那一截是整的`, async () => {
    const w = start(BASE);
    await w.adopt((text) => text.replace('甲段。', `甲段。\n\n采纳的一段。${open}a1${close}`));
    w.other((text) => text.replace(`${open}a1`, `${open}a5${close}${open}a1`));
    await w.settle();
    w.undo();
    await w.settle();
    assert.ok(w.editor.text().includes(`${open}a5${close}`), w.editor.text());
    assert.equal(w.server(), w.editor.text());
  });
}
