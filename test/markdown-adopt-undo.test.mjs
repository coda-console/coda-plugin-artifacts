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
    editor, type, settle: () => w.clock.run(), world: w,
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

test('采纳的字被别处改走：撤销接着退更早的，采纳这一步不丢；改回来之后撤销退得掉、重做放得回', async () => {
  const w = start(BASE);
  w.type('乙段。', '先打的。');
  await w.adopt(ADD);
  w.other(REWRITE);
  await w.settle();
  const rewritten = w.editor.text();
  assert.equal(w.undo(), true);
  assert.equal(w.editor.text(), rewritten.replace('先打的。', ''));
  assert.equal(w.editor.steps().undo, false);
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

test('采纳把 40 换成 96，别处又改成 98：撤销、重做都还是 98，按钮不亮', async () => {
  const w = start('宽度是 40。\n');
  await w.adopt((text) => text.replace('40', '96'));
  w.other((text) => text.replace('96', '98'));
  await w.settle();
  assert.equal(w.editor.steps().undo, false);
  w.undo();
  await w.settle();
  assert.equal(w.editor.text(), '宽度是 98。\n');
  w.redo();
  await w.settle();
  assert.equal(w.editor.text(), '宽度是 98。\n');
  assert.equal(w.server(), '宽度是 98。\n');
});

test('采纳后接着打单位，别处改了单位：撤两次回到原来的数、留着别处的单位', async () => {
  const w = start('宽度是 40。\n');
  await w.adopt((text) => text.replace('40', '96'));
  await w.settle();
  w.type('96', ' px');
  await w.settle();
  w.other((text) => text.replace('px', 'pt'));
  await w.settle();
  w.undo();
  w.undo();
  await w.settle();
  assert.equal(w.editor.text(), '宽度是 40 pt。\n');
});

// 回执丢了的那次采纳，写进去的字当别处的改动套进来：是人自己点的采纳，不把人在那几行打的字也冻住。
for (const [name, written, left] of [
  // 插在人打的字中间：两步都退得干净。
  ['插几个字', '宽度是 40（含边框），高度是 30。', ''],
  // 换掉人打的字：换掉的那两个字撤不掉（占位之前这些字就当别处的套进来了），别的照常退。
  ['换掉人打的字', '宽度是 96，高度是 30。', '40'],
]) {
  test(`迟到的采纳在人刚打的行里${name}：撤销先退采纳、再退打的字`, async () => {
    const typed = '宽度是 40，高度是 30。';
    const w = start('');
    w.type('', typed);
    await w.settle();
    const hold = w.world.sync.hold();
    const late = hold.keep(() => true);
    hold.release();
    w.world.server.commit(written, 'person');
    await w.settle();
    late.fill(written);
    await w.settle();
    w.undo();
    await w.settle();
    assert.equal(w.editor.text(), typed);
    w.undo();
    await w.settle();
    assert.equal(w.editor.text(), left);
  });
}

// 采纳还没查清时，别处的字可能是重读现状拿到的（不带身份）：不能当成人自己采纳的，照样作废。
test('采纳还没查清时，不带身份到的别处写字：人那一行照样不抽字', async () => {
  const typed = '宽度是 40，高度是 30。';
  const written = '宽度是 40（含边框），高度是 30。';
  const w = start('');
  w.type('', typed);
  await w.settle();
  const hold = w.world.sync.hold();
  const late = hold.keep(() => true);
  hold.release();
  w.world.server.commit(written, null);
  await w.settle();
  late.drop();
  await w.settle();
  w.undo();
  await w.settle();
  assert.equal(w.editor.text(), written);
});

test('已知限制：丢了回执的那次采纳不带身份到（重读现状拿到的），采纳退得掉，它写到的行里人打的字撤不掉了', async () => {
  const typed = '宽度是 40，高度是 30。';
  const written = '宽度是 40（含边框），高度是 30。';
  const w = start('');
  w.type('', typed);
  await w.settle();
  const hold = w.world.sync.hold();
  const late = hold.keep(() => true);
  hold.release();
  w.world.server.commit(written, null);
  await w.settle();
  late.fill(written);
  await w.settle();
  w.undo();
  await w.settle();
  assert.equal(w.editor.text(), typed);
  assert.equal(w.editor.steps().undo, false);
});

test('采纳插进来的一段被别处写过字：撤销键不为它亮，按一下退的是更早的', async () => {
  const w = start('甲段。\n');
  await w.adopt((text) => text.replace('甲段。', '甲段。\n\n采纳的一段话。'));
  w.other((text) => text.replace('采纳的', '采纳过的'));
  await w.settle();
  assert.equal(w.editor.steps().undo, false);
  w.undo();
  await w.settle();
  assert.equal(w.editor.text(), '甲段。\n\n采纳过的一段话。\n');

  const v = start('甲段。\n');
  v.type('甲段。', '先打的。');
  await v.adopt((text) => text.replace('先打的。', '先打的。\n\n采纳的一段话。'));
  v.other((text) => text.replace('采纳的', '采纳过的'));
  await v.settle();
  assert.equal(v.editor.steps().undo, true);
  v.undo();
  await v.settle();
  assert.equal(v.editor.text(), '甲段。\n\n采纳过的一段话。\n');
  assert.deepEqual(v.editor.steps(), { undo: false, redo: true });
  v.redo();
  await v.settle();
  assert.equal(v.editor.text(), '甲段。先打的。\n\n采纳过的一段话。\n');
  assert.deepEqual(v.editor.steps(), { undo: true, redo: false });
});

test('等着重做的几步让别处冻没了：按一下重做还是只走一步，占位那一步顺带回来', async () => {
  const w = start('尾。\n');
  const { editor } = w;
  const later = async (after, words) => {
    await w.world.clock.run(w.world.clock.now() + 1000);
    w.type(after, words);
    await w.settle();
  };
  editor.type(0, 0, '今天完成初稿。\n');
  await w.settle();
  await later('今天', '甲');
  await later('完成', '乙');
  const hold = w.world.sync.hold();
  const late = hold.keep(() => false);
  hold.release();
  await later('尾。', '丙');
  await later('丙', '丁');
  for (let n = 0; n < 4; n += 1) w.undo();
  await w.settle();
  assert.equal(editor.text(), '今天完成初稿。\n尾。\n');
  // 甲、乙要放回的地方在别处写过的那句中间：重做不放回。
  w.other((text) => text.replace('初', '终'));
  await w.settle();
  w.redo();
  await w.settle();
  assert.equal(editor.text(), '今天完成终稿。\n尾。丙\n');
  w.redo();
  await w.settle();
  assert.equal(editor.text(), '今天完成终稿。\n尾。丙丁\n');
  assert.equal(editor.steps().redo, false);
  late.drop();
});

test('等着重做的都让别处冻没了：查到写成了的采纳照样换成平常的一步', async () => {
  const w = start('宽度是 40。\n');
  const { editor } = w;
  const hold = w.world.sync.hold();
  const late = hold.keep(() => true);
  hold.release();
  editor.type(0, 0, '今天完成初稿。\n');
  await w.world.clock.run(w.world.clock.now() + 1000);
  w.type('今天', '甲');
  await w.settle();
  w.undo();
  await w.settle();
  w.world.server.commit(w.server().replace('40', '96'), 'person');
  await w.settle();
  w.other((text) => text.replace('初', '终'));
  await w.settle();
  assert.equal(editor.steps().redo, false);
  late.fill('宽度是 96。\n');
  await w.settle();
  assert.equal(editor.text(), '今天完成终稿。\n宽度是 96。\n');
  w.undo();
  await w.settle();
  assert.equal(editor.text(), '今天完成终稿。\n宽度是 40。\n');
});
