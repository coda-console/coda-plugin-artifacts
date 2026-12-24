// 采纳面板套进来的一步和撤销：真的撤销历史接着同步核心（markdown-editor 的 changes.ts、placing.ts，lib/text/sync.mjs）。
// 采纳写进来的字和人打的一样算：撤销打字、撤销采纳时，都不切开、不退掉紧挨着的别处写的字。
import assert from 'node:assert/strict';
import test from 'node:test';
import { wordwise } from '../plugin/lib/text/diff.mjs';
import { changesBetween, fromEditor, toEditor, turnsOf } from '../plugin/lib/text/sync.mjs';
import { textTools as tools } from '../plugin/view/host/capabilities/text-comments.mjs';
import { headlessEditor, intact } from './support/headless-markdown.mjs';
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

// 采纳还没查清时，别处的字可能是重读现状拿到的（不带身份）：不能当成人自己采纳的，照样冻住。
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

/* ---------- 一条规则：没碰过的按位置退；碰过、处处还是采纳的样子，按字整次退；不然退没冻住的几处 ---------- */

/** 撤销（重做）一下，等静下来；回答正文。按之前按钮亮不亮，正好是正文变没变。 */
async function press(w, key) {
  const [before, can] = [w.editor.text(), w.editor.steps()[key]];
  w[key]();
  await w.settle();
  assert.equal(w.server(), w.editor.text());
  assert.equal(w.editor.text() !== before, can, `${key} 的按钮${can ? '亮着，正文没变' : '没亮，正文变了'}：${JSON.stringify(before)} → ${JSON.stringify(w.editor.text())}`);
  assert.deepEqual(w.editor.told(), w.editor.steps());
  return w.editor.text();
}

test('占位等查清时撤了两步、其中一步的重做让别处冻没了：重做剩下那步再撤，采纳退得掉', async () => {
  const w = start('宽度是 40。\n尾巴。\n');
  w.editor.type(0, 0, 'abcd\n');
  await w.settle();
  const hold = w.world.sync.hold();
  const late = hold.keep(() => true);
  hold.release();
  for (const [after, words] of [['ab', 'X'], ['40', 'Y']]) {
    await w.world.clock.run(w.world.clock.now() + 1000);
    w.type(after, words);
    await w.settle();
  }
  w.undo();
  w.undo();
  await w.settle();
  const accepted = w.server().replace('40', '96');
  w.world.server.commit(accepted, 'person');
  await w.settle();
  w.other((text) => text.replace('b', 'B'));
  await w.settle();
  late.fill(accepted);
  await w.settle();
  assert.equal(await press(w, 'redo'), 'aBcd\n宽度是 96Y。\n尾巴。\n');
  assert.equal(await press(w, 'undo'), 'aBcd\n宽度是 96。\n尾巴。\n');
  assert.equal(await press(w, 'undo'), 'aBcd\n宽度是 40。\n尾巴。\n');
});

test('采纳旁边打的字被别处改、连带冻住了：采纳那个数还是它写的，撤销整次退回', async () => {
  const w = start('40。\n');
  w.type('40', ' abc');
  await w.adopt((text) => text.replace('40', '96'));
  w.other((text) => text.replace('b', 'B'));
  await w.settle();
  assert.equal(await press(w, 'undo'), '40 aBc。\n');
  assert.equal(await press(w, 'redo'), '96 aBc。\n');
});

test('采纳改两处，接着打的单位被别处改了：两处都退，不只退一半', async () => {
  const w = start('宽度是 40。\n高度是 30。\n');
  await w.adopt((text) => text.replace('40', '96').replace('30', '60'));
  w.type('96', ' px');
  await w.settle();
  w.other((text) => text.replace('px', 'pt'));
  await w.settle();
  assert.equal(await press(w, 'undo'), '宽度是 40 pt。\n高度是 30。\n');
  assert.equal(await press(w, 'redo'), '宽度是 96 pt。\n高度是 60。\n');
  await press(w, 'undo');
  // 撤掉之后别处又改了冻住过的那处：重做只放回另一处，不拼字。
  w.other((text) => text.replace('40', '50'));
  await w.settle();
  assert.equal(await press(w, 'redo'), '宽度是 50 pt。\n高度是 60。\n');
});

test('接连采纳两次都撤掉、前一次是按字退的，别处又删了那处几个字：重做不把两次的字拼在一起', async () => {
  const w = start('宽度是 40。\n高度是 30。\n');
  await w.adopt((text) => text.replace('40', '甲乙丙').replace('30', '60'));
  w.other((text) => text.replace('甲乙丙', '一二三'));
  await w.settle();
  w.other((text) => text.replace('一二三', '甲乙丙'));
  await w.settle();
  await w.adopt((text) => text.replace('甲乙丙', '丁戊己').replace('60', '90'));
  await press(w, 'undo');
  assert.equal(await press(w, 'undo'), '宽度是 40。\n高度是 30。\n');
  w.other((text) => text.replace('40', '4'));
  await w.settle();
  assert.equal(await press(w, 'redo'), '宽度是 4。\n高度是 60。\n');
  assert.equal(await press(w, 'redo'), '宽度是 4。\n高度是 90。\n');
});

// 撤销、重做采纳，每一处要么整处换掉，要么原样不动：位置上现在的字不正好是采纳写进去的那几个，就不照位置换。
for (const [name, steps, undone] of [
  ['删剩后半截又补齐', [['96', '6'], ['6', '96']], '40'],
  ['删剩前半截又补齐', [['96', '9'], ['9', '96']], '40'],
  ['只剩半截', [['96', '6']], '6'],
  ['删光了再写上别的', [['96', ''], ['宽度是 ', '宽度是 98']], '98'],
]) {
  test(`采纳把 40 换成 96，别处${name}：撤一次是 ${undone}，不拼字`, async () => {
    const w = start('宽度是 40。\n');
    await w.adopt((text) => text.replace('40', '96'));
    for (const [from, to] of steps) {
      w.other((text) => text.replace(from, to));
      await w.settle();
    }
    const before = w.editor.text();
    assert.equal(w.editor.steps().undo, undone === '40');
    assert.equal(await press(w, 'undo'), `宽度是 ${undone}。\n`);
    assert.equal(await press(w, 'redo'), before);
  });
}

// 新旧两个数有相同的字，也按整个数算。
for (const [name, to, undone] of [['改了旁边那个字', '65', '65'], ['删了旁边那个字', '6', '6'], ['改走又改回', '60', '30']]) {
  test(`采纳把 30 换成 60，别处${name}：撤一次是 ${undone}`, async () => {
    const w = start('高度是 30。\n');
    await w.adopt((text) => text.replace('30', '60'));
    for (const next of undone === '30' ? ['6', to] : [to]) {
      w.other(() => `高度是 ${next}。\n`);
      await w.settle();
    }
    assert.equal(await press(w, 'undo'), `高度是 ${undone}。\n`);
    assert.equal(await press(w, 'redo'), `高度是 ${to}。\n`);
  });
}

test('采纳只删掉一个数，别处在那儿写了另一个：撤销把删掉的放回原处，别处写的不动', async () => {
  const w = start('宽度是 40 左右。\n');
  await w.adopt((text) => text.replace('40', ''));
  w.other((text) => text.replace('宽度是 ', '宽度是 98 或 '));
  await w.settle();
  assert.equal(await press(w, 'undo'), '宽度是 98 或 40 左右。\n');
  assert.equal(await press(w, 'redo'), '宽度是 98 或  左右。\n');
});

test('一次采纳只退掉了一处：重做只放回那一处，位置没了就不动', async () => {
  const w = start('宽度是 40。\n高度是 30。\n');
  await w.adopt((text) => text.replace('40', '96').replace('30', '60'));
  // 别处自己把高度改回了 30：不是这次撤销退掉的，重做不去动它。
  w.other((text) => text.replace('60', '30'));
  await w.settle();
  assert.equal(await press(w, 'undo'), '宽度是 40。\n高度是 30。\n');
  assert.equal(await press(w, 'redo'), '宽度是 96。\n高度是 30。\n');
  assert.equal(await press(w, 'undo'), '宽度是 40。\n高度是 30。\n');
  for (const [from, to] of [['40', '50'], ['50', '40']]) {
    w.other((text) => text.replace(from, to));
    await w.settle();
  }
  assert.equal(w.editor.steps().redo, false);
  assert.equal(await press(w, 'redo'), '宽度是 40。\n高度是 30。\n');
});

test('一次采纳只退掉了一处，它下面那次按字整次来回过：重做还是不多放回别的', async () => {
  const w = start('宽度是 40。\n高度是 30。\n尾。\n');
  await w.adopt((text) => text.replace('40', '50').replace('尾', '末'));
  await w.adopt((text) => text.replace('50', '96').replace('30', '71'));
  w.other((text) => text.replace('71', '30'));
  await w.settle();
  assert.equal(await press(w, 'undo'), '宽度是 50。\n高度是 30。\n末。\n');
  // 前一次采纳的另一处改走又改回来：位置没了，按字整次退。
  for (const [from, to] of [['末', '底'], ['底', '末']]) {
    w.other((text) => text.replace(from, to));
    await w.settle();
  }
  assert.equal(await press(w, 'undo'), '宽度是 40。\n高度是 30。\n尾。\n');
  assert.equal(await press(w, 'redo'), '宽度是 50。\n高度是 30。\n末。\n');
  w.other((text) => `${text}\n另一段。\n`);
  await w.settle();
  assert.equal(await press(w, 'redo'), '宽度是 96。\n高度是 30。\n末。\n\n另一段。\n');
});

/** 一份套进了一次采纳的编辑器。 */
const adopted = (before, after) => {
  let now = 0;
  const editor = headlessEditor(before, { now: () => (now += 1000), tools, onChange() {} });
  editor.port.step(wordwise(before, changesBetween(before, after)), undefined, undefined, turnsOf(before, after));
  return editor;
};
/** 别处在 `at` 写 `insert`。 */
const written = (editor, at, insert) => editor.port.apply([{ from: at, to: at, insert }], { actor: 'agent' });
const pressed = (editor, key) => {
  assert.equal(editor.steps()[key], true, `${key} 该亮着：${JSON.stringify(editor.text())}`);
  editor[key]();
  return editor.text();
};
test('采纳改了一处、又加了一行，别处在加的那行前面写了字：撤销整次退，重做整次放回，来回几次都对', () => {
  for (const [before, after, line] of [
    ['甲句。\n乙句。\n', '甲句改。\n新行。\n乙句。\n', '新行'],
    ['宽 40。\n\n乙句。\n', '宽 96。\n\n高 30。\n\n乙句。\n', '高 30'],
    ['# 题\n\n甲句。\n\n乙句。\n', '# 题\n\n甲句改。\n\n新行。\n\n乙句。\n', '新行'],
  ]) {
    for (const [where, insert] of [[0, '助手写'], [0, '助手写。\n'], [-1, '助手写。'], [-2, '助']]) {
      const editor = adopted(before, after);
      written(editor, after.indexOf(line) + where, insert);
      const full = editor.text();
      const back = pressed(editor, 'undo');
      assert.equal(back.replace(insert, ''), before, JSON.stringify(full));
      for (let n = 0; n < 3; n += 1) {
        assert.equal(pressed(editor, 'redo'), full);
        assert.equal(pressed(editor, 'undo'), back);
      }
      // 撤掉以后别处又写：放回的还是那几处，后写的留着。
      written(editor, 0, '开头。\n');
      assert.equal(pressed(editor, 'redo'), `开头。\n${full}`);
      assert.equal(pressed(editor, 'undo'), `开头。\n${back}`);
    }
  }
});
test('采纳改了一处、又加了一行，撤掉以后别处把改的那处写成了别的：重做只放回还认得出的，不拼字', () => {
  const editor = adopted('宽 40。\n乙句。\n', '宽 96。\n高 30。\n乙句。\n');
  written(editor, '宽 96。\n'.length, '助手写。\n');
  assert.equal(pressed(editor, 'undo'), '宽 40。\n助手写。\n乙句。\n');
  editor.port.apply([{ from: 2, to: 4, insert: '55' }], { actor: 'agent' });
  assert.equal(pressed(editor, 'redo'), '宽 55。\n助手写。\n高 30。\n乙句。\n');
  assert.equal(pressed(editor, 'undo'), '宽 55。\n助手写。\n乙句。\n');
});
test('随机：采纳改几处、又加几行，别处四处写字：撤销退掉了哪些，重做就原样放回哪些', () => {
  const TOKEN = /助\d+写|另起\d+。/g;
  /** 不看别处的字落在换行的哪一边（加的那行删掉以后分不清）：别的字按先后、别处写的各一份、换行几个。 */
  const gist = (text) => [text.replace(TOKEN, '').replaceAll('\n', ''), (text.match(TOKEN) ?? []).sort(), text.split('\n').length];
  const total = { whole: 0, part: 0, again: 0 };
  const [from, to] = (process.env.MARKDOWN_LINE_SEEDS ?? '1-1500').split('-').map(Number);
  for (let seed = from; seed <= to; seed += 1) {
    let state = Math.imul(seed, 0x9e3779b1) >>> 0;
    const int = (n) => {
      state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
      return ((state ^ (state >>> 13)) >>> 0) % n;
    };
    const gap = int(2) ? '\n' : '\n\n';
    let [before, after] = ['', ''];
    for (const name of '甲乙丙丁戊己'.slice(0, 2 + int(5))) {
      const n = before.length;
      before += `${name}项是 ${40 + n}。${gap}`;
      after += `${name}项是 ${(int(2) ? 40 : 500) + n}。${gap}${int(3) ? '' : `${name}后新添。${gap}`}`;
    }
    if (before === after) continue;
    const editor = adopted(before, after);
    const log = [before, after];
    let count = 0;
    /** 别处写一截或几行，不紧挨着数。 */
    const write = () => {
      const text = editor.text();
      let at = int(text.length);
      while (at < text.length && !/[。\n]$/.test(text.slice(0, at))) at += 1;
      count += 1;
      const insert = int(2) ? `助${count}写` : `另起${count}。${gap}`;
      written(editor, at, insert);
      log.push(`别处在 ${at} 写 ${insert}`);
      return insert;
    };
    const press = (key) => {
      const [was, lit] = [editor.text(), editor.steps()[key]];
      editor[key]();
      log.push(`${key} → ${editor.text()}`);
      assert.equal(editor.text() !== was, lit, `种子 ${seed}：按钮和按了变不变对不上\n${JSON.stringify(log, null, 1)}`);
      return lit;
    };
    for (let round = 0; round < 3; round += 1) {
      for (let n = int(3); n > 0; n -= 1) write();
      const full = editor.text();
      if (!press('undo')) break;
      if (gist(editor.text())[0] === before.replaceAll('\n', '')) total.whole += 1;
      else total.part += 1;
      const more = Array.from({ length: int(3) }, write);
      press('redo');
      const [words, tokens, lines] = gist(full);
      const want = [words, [...tokens, ...more.map((one) => one.trimEnd())].sort(), lines + more.join('').split('\n').length - 1];
      assert.deepEqual(gist(editor.text()), want, `种子 ${seed}：重做没有原样放回\n${JSON.stringify(log, null, 1)}`);
      if (round > 0) total.again += 1;
    }
  }
  assert.ok(to - from < 1000 || (total.whole > 1500 && total.part > 20 && total.again > 1000), JSON.stringify(total));
});

test('撤销时跳过的那一处，不带坏别的采纳在那儿的重做；重做顺带带回来的一步也不拼字', async () => {
  const w = start('宽度是 40。\n高度是 30。\n尾。\n');
  await w.adopt((text) => text.replace('40', '96').replace('30', '60'));
  w.other((text) => text.replace('60', '6'));
  await w.settle();
  await w.adopt((text) => text.replace('6。\n尾', '80。\n尾').replace('尾', '末'));
  assert.equal(await press(w, 'undo'), '宽度是 96。\n高度是 6。\n尾。\n');
  assert.equal(await press(w, 'undo'), '宽度是 40。\n高度是 6。\n尾。\n');
  // 让整次按字认不出：剩下的只能照位置。
  w.other((text) => text.replace('尾', '底'));
  await w.settle();
  assert.equal(await press(w, 'redo'), '宽度是 96。\n高度是 6。\n底。\n');
  assert.equal(await press(w, 'redo'), '宽度是 96。\n高度是 80。\n底。\n');
});

test('采纳没退的那一处，更早的步子也不拿自己的旧字去拼', async () => {
  const w = start('宽度是 40。\n');
  w.editor.type(4, 6, '96');
  w.world.sync.edited();
  await w.settle();
  await w.adopt((text) => text.replace('96', '50'));
  w.other((text) => text.replace('50', '5'));
  await w.settle();
  assert.equal(w.editor.steps().undo, false);
  assert.equal(await press(w, 'undo'), '宽度是 5。\n');
});

test('采纳那一步什么也退不掉：重做它下面那步时一起带回来，不多出字', async () => {
  const w = start('宽度是 40。\n尾。\n');
  w.type('尾', '一');
  await w.adopt((text) => text.replace('40', '96'));
  w.other((text) => text.replace('96', '6'));
  await w.settle();
  assert.equal(await press(w, 'undo'), '宽度是 6。\n尾。\n');
  assert.equal(await press(w, 'redo'), '宽度是 6。\n尾一。\n');
  assert.deepEqual(w.editor.steps(), { undo: true, redo: false });
});

test('采纳改两处，别处写过其中一处：撤销退另一处（一个空行也退），写过的那处不动', async () => {
  const w = start('宽度是 40。\n甲。\n乙。\n');
  await w.adopt((text) => text.replace('40', '96').replace('甲。\n乙。', '甲。\n\n乙。'));
  w.other((text) => text.replace('96', '98'));
  await w.settle();
  assert.equal(await press(w, 'undo'), '宽度是 98。\n甲。\n乙。\n');
  assert.equal(await press(w, 'undo'), '宽度是 98。\n甲。\n乙。\n');
});

test('采纳两次改同一处，第二次的回答丢了、后来查到写成了：撤两次回到最初，来回都对', async () => {
  const w = start('宽度是 40。\n尾巴。\n');
  await w.adopt((text) => text.replace('40', '96'));
  const hold = w.world.sync.hold();
  const late = hold.keep(() => true);
  hold.release();
  const accepted = w.server().replace('96', '120');
  w.world.server.commit(accepted, 'person');
  await w.settle();
  late.fill(accepted);
  await w.settle();
  for (let round = 0; round < 2; round += 1) {
    for (const [key, size] of [['undo', 96], ['undo', 40], ['redo', 96], ['redo', 120]]) assert.equal(await press(w, key), `宽度是 ${size}。\n尾巴。\n`);
  }
});

test('回答丢了、后来查到写成了的采纳，换成平常的一步之后照同一条规则：一处改写了、一处旁边冻住了，两处都不动', async () => {
  const w = start('宽度是 40。\n高度是 30。\n');
  const hold = w.world.sync.hold();
  const late = hold.keep(() => true);
  hold.release();
  const accepted = w.server().replace('40', '96').replace('30', '60');
  w.world.server.commit(accepted, 'person');
  await w.settle();
  late.fill(accepted);
  await w.settle();
  w.type('96', ' px');
  await w.settle();
  w.other((text) => text.replace('px', 'pt'));
  await w.settle();
  w.other((text) => text.replace('60', '70'));
  await w.settle();
  assert.equal(await press(w, 'undo'), '宽度是 96 pt。\n高度是 70。\n');
});

// 查清之前别处把宽度改成了 98：这次采纳只管得着高度。高度让别处来回写过，位置就没了，重做放不回去；没碰过的放得回。
for (const [name, writes, height] of [['高度没再碰过', [['98', '40']], 60], ['高度也让别处改走又改回', [['98', '40'], ['30', '31'], ['31', '30']], 30]]) {
  test(`迟到的回执只补记得了一处，${name}：重做不当成整次，助手写的 40 不动`, async () => {
    const w = start('宽度是 40。\n高度是 30。\n');
    const hold = w.world.sync.hold();
    const late = hold.keep(() => true);
    hold.release();
    const accepted = w.server().replace('40', '96').replace('30', '60');
    w.world.server.commit(accepted, 'person');
    await w.settle();
    w.other((text) => text.replace('96', '98'));
    await w.settle();
    late.fill(accepted);
    await w.settle();
    assert.equal(await press(w, 'undo'), '宽度是 98。\n高度是 30。\n');
    for (const [from, to] of writes) {
      w.other((text) => text.replace(from, to));
      await w.settle();
    }
    assert.equal(await press(w, 'redo'), `宽度是 40。\n高度是 ${height}。\n`);
  });
}

test('重做只放回了一处：再撤销只退这一处，别处后来写出一样的字也不算采纳写的', async () => {
  const w = start('宽度是 40。\n高度是 30。\n');
  await w.adopt((text) => text.replace('40', '96').replace('30', '60'));
  assert.equal(await press(w, 'undo'), '宽度是 40。\n高度是 30。\n');
  w.other((text) => text.replace('40', '50'));
  await w.settle();
  assert.equal(await press(w, 'redo'), '宽度是 50。\n高度是 60。\n');
  w.other((text) => text.replace('50', '96'));
  await w.settle();
  assert.equal(await press(w, 'undo'), '宽度是 96。\n高度是 30。\n');
  assert.equal(await press(w, 'redo'), '宽度是 96。\n高度是 60。\n');
});

test('迟到的回执还没换成平常的一步就撤了它：从此照一样的规矩，重做只放回一处，再撤销也只退这一处', async () => {
  const w = start('宽度是 40。\n高度是 30。\n尾。\n');
  const hold = w.world.sync.hold();
  const late = hold.keep(() => true);
  hold.release();
  // 占了之后打过字又撤了：有等着重做的，占的那一步先留着。
  w.type('尾', '一');
  await w.settle();
  w.undo();
  await w.settle();
  const accepted = w.server().replace('40', '96').replace('30', '60');
  w.world.server.commit(accepted, 'person');
  await w.settle();
  late.fill(accepted);
  await w.settle();
  assert.equal(await press(w, 'undo'), '宽度是 40。\n高度是 30。\n尾。\n');
  w.other((text) => text.replace('40', '50'));
  await w.settle();
  assert.equal(await press(w, 'redo'), '宽度是 50。\n高度是 60。\n尾。\n');
  w.other((text) => text.replace('50', '96'));
  await w.settle();
  assert.equal(await press(w, 'undo'), '宽度是 96。\n高度是 30。\n尾。\n');
  assert.equal(await press(w, 'redo'), '宽度是 96。\n高度是 60。\n尾。\n');
  assert.equal(await press(w, 'redo'), '宽度是 96。\n高度是 60。\n尾一。\n');
});

test('一次采纳里好几处换的是一样的字：别处改过头一处，后头几处照样都退、都放回', async () => {
  const w = start('宽度是 40。\n高度是 30。\n深度是 40。\n');
  await w.adopt((text) => text.replaceAll('40', '96').replace('30', '60'));
  w.other((text) => text.replace('96', '98'));
  await w.settle();
  assert.equal(await press(w, 'undo'), '宽度是 98。\n高度是 30。\n深度是 40。\n');
  assert.equal(await press(w, 'redo'), '宽度是 98。\n高度是 60。\n深度是 96。\n');
});

// 一个数是一个整体（含负号、小数点），一个英文词也是：别处把它接长了就算它变了，不动；在旁边添单位、标点、汉字不算。
const LONGER = [
  // [采纳前, 采纳后, 别处改成, 撤销之后]
  ['40', '9', '96', '96'], ['红', '9', '96', '96'], ['0.5', '0.7', '0.75', '0.75'], ['0.5', '0.7', '1.7', '1.7'], ['12', '9', '9.5', '9.5'], ['30', '40', '-40', '-40'],
  ['-30', '-40', '40', '40'], ['7', '40', '140', '140'], ['5', '7', '.7', '.7'], ['h1', 'h', 'h2', 'h2'], ['red', 'blue', 'blues', 'blues'], ['red', 'blue', 'darkblue', 'darkblue'],
  ['40', '9', '9px', '40px'], ['40', '9', '9%', '40%'], ['40', '9', '9。', '40。'], ['40', '9', '9. ', '40. '], ['40', '9', '约9', '约40'], ['红', '蓝', '深蓝', '深红'],
  ['col-40', 'col-60', 'col-60px', 'col-40px'], ['col-40', 'col-60', 'col60', 'col60'], ['9px', '12px', '12em', '9em'], ['40', '-40', '-40px', '40px'], ['-30', '-40', '10-40', '10-40'], ['a', 'a-5', 'a-5px', 'a-5px'], ['40', '-60', '1-60', '1-60'], ['-xx', '-60', '1-60', '1-60'], ['10-1.5', '1.7', '-5', '-5'], ['10-40', '40', '-5', '-5'], ['10-40', '40', '7', '10-7'],
  // 占两个位置的数字、字母（𝟞 是 U+1D7DE，𝐱 是 U+1D431）也是数、是词；扩展区的汉字照旧一个字一个词。
  ['40', '9', '9𝟞', '9𝟞'], ['40', '9', '𝟞9', '𝟞9'], ['40', '9𝟞', '9𝟞𝟟', '9𝟞𝟟'], ['40', '9𝟞', '9𝟟', '9𝟟'], ['0.5', '0.7', '0.7𝟞', '0.7𝟞'], ['40', '9', '9.𝟞', '9.𝟞'], ['-30', '-40', '𝟞-40', '𝟞-40'], ['red', 'blue', 'blue𝐱', 'blue𝐱'], ['red', 'blue', '𝐱blue', '𝐱blue'],
  ['𝐱9', '𝐱', '𝐱𝟞', '𝐱𝟞'], ['40', '9𝟞', '9𝟞px', '40px'], ['40', '9', '9𝐱', '40𝐱'], ['40', '9', '9𠮷', '40𠮷'], ['40', '9', '𠮷9', '𠮷40'], ['𠮷', '蓝', '深蓝', '深𠮷'], ['红', '𠮷', '𠮷9', '红9'],
];
for (const [before, after, other, back] of LONGER) {
  test(`采纳 ${before}→${after}，别处改成 ${other}：撤销得 ${back}`, async () => {
    const w = start(`数是 ${before} 吧\n尾。\n`);
    await w.adopt((text) => text.replace(before, after));
    w.other((text) => text.replace(after, other));
    await w.settle();
    assert.equal(await press(w, 'undo'), `数是 ${back} 吧\n尾。\n`);
    if (back === other) return;
    assert.equal(await press(w, 'redo'), `数是 ${other} 吧\n尾。\n`);
  });
  if (other.includes(after) && back === other) {
    test(`采纳 ${after}→${before} 撤掉了，别处改成 ${other}：重做不动`, async () => {
      const w = start(`数是 ${after} 吧\n尾。\n`);
      await w.adopt((text) => text.replace(after, before));
      await press(w, 'undo');
      w.other((text) => text.replace(after, other));
      await w.settle();
      assert.equal(await press(w, 'redo'), `数是 ${other} 吧\n尾。\n`);
    });
  }
}

test('采纳删掉一个数，别处在原处写了另一个、中间没有空格：撤销不把两个数拼成一个', async () => {
  const w = start('宽40高\n尾。\n');
  await w.adopt((text) => text.replace('40', ''));
  w.other((text) => text.replace('宽', '宽98'));
  await w.settle();
  assert.equal(await press(w, 'undo'), '宽98高\n尾。\n');
});

test('采纳改两处，别处把其中一处接长了：另一处照样退、照样放回；接长的又改回来，按字整次退', async () => {
  const w = start('透明度 0.5。\n高度 30。\n');
  await w.adopt((text) => text.replace('0.5', '0.7').replace('30', '60'));
  w.other((text) => text.replace('0.7', '0.75'));
  await w.settle();
  assert.equal(await press(w, 'undo'), '透明度 0.75。\n高度 30。\n');
  assert.equal(await press(w, 'redo'), '透明度 0.75。\n高度 60。\n');
  w.other((text) => text.replace('0.75', '0.7'));
  await w.settle();
  assert.equal(await press(w, 'undo'), '透明度 0.5。\n高度 30。\n');
});

/** `lines` 行各改一个数的一次采纳；别处把首尾两行的接长。`value(n)` 是第 n 行的 [采纳前, 采纳后]。回答问了几次断不断得开。 */
const many = (lines, value) => {
  const text = (side) => Array.from({ length: lines }, (_, n) => `项目${n}：${value(n)[side]}。\n`).join('');
  const [before, after] = [text(0), text(1)];
  const editor = headlessEditor(before, { now: () => 0, tools, onChange() {} });
  const turns = turnsOf(before, after);
  let asked = 0;
  editor.port.step(wordwise(before, changesBetween(before, after)), undefined, undefined, { ...turns, whole: (...args) => (asked += 1) && turns.whole(...args) });
  asked = 0;
  const [first, last] = [after.indexOf('。'), after.lastIndexOf('。')];
  editor.port.apply([{ from: first, to: first, insert: '6' }, { from: last, to: last, insert: '6' }], { actor: 'agent' });
  assert.deepEqual(editor.steps(), { undo: true, redo: false });
  const seen = asked;
  editor.undo();
  assert.equal(editor.text(), Array.from({ length: lines }, (_, n) => `项目${n}：${n === 0 || n === lines - 1 ? `${value(n)[1]}6` : value(n)[0]}。\n`).join(''));
  return seen;
};
test('一次采纳几百处，别处接长了首尾两处：只退中间的；断不断得开每处只问几次，处数翻倍、次数也只翻倍', () => {
  for (const value of [() => ['40', '9'], (n) => [`${n}40`, `${n}9`]]) {
    const [once, twice] = [many(400, value), many(800, value)];
    assert.ok(once < 400 * 12, `400 处问了 ${once} 次`);
    assert.ok(twice < once * 2.2, `400 处 ${once} 次，800 处 ${twice} 次`);
  }
});

/** 照定义算的「配得最多」：整张表填满，先按先后、能配就配。对照用，又慢又直白。 */
function tabled(found, wanted, undoing, whole) {
  const until = ({ cut, put }, start) => {
    if (!undoing) [cut, put] = [put, cut];
    for (let [end, off, on] = [start, '', '']; end < found.length; ) {
      [off, on] = [off + found[end].cut, on + found[end].put];
      end += 1;
      if (off === cut && on === put) return whole(start, end) ? end : 0;
      if (!cut.startsWith(off) || !put.startsWith(on)) return 0;
    }
    return 0;
  };
  const picked = [];
  const take = (swap, start, end) => picked.push({ swap, hunks: found.slice(start, end) });
  let [n, k, last, end] = [0, 0, wanted.length, found.length];
  for (; n < last && k < end && until(wanted[n], k) === k + 1; [n, k] = [n + 1, k + 1]) take(wanted[n], k, k + 1);
  while (last > n && end > k && until(wanted[last - 1], end - 1) === end) [last, end] = [last - 1, end - 1];
  const matched = (i, j) => (until(wanted[i], j) > end ? 0 : until(wanted[i], j));
  const most = Array.from({ length: last + 1 }, () => new Uint32Array(end + 1));
  for (let i = last - 1; i >= n; i -= 1) for (let j = end - 1; j >= k; j -= 1) most[i][j] = Math.max(most[i + 1][j], most[i][j + 1], matched(i, j) ? 1 + most[i + 1][matched(i, j)] : 0);
  for (let [i, j] = [n, k]; i < last && j < end; ) {
    const to = matched(i, j);
    if (to && most[i][j] === 1 + most[i + 1][to]) {
      take(wanted[i], j, to);
      [i, j] = [i + 1, to];
    } else if (most[i][j] === most[i + 1][j]) i += 1;
    else j += 1;
  }
  for (; last < wanted.length; [last, end] = [last + 1, end + 1]) take(wanted[last], end, end + 1);
  return picked;
}
/** `torn` 这几个位置断不开：挨着的几段合起来看，每一截只看两头。 */
const tearing = (found, torn) => (start, end) => {
  for (let n = start; n < end; n += 1) {
    const { from } = found[n];
    while (n + 1 < end && found[n + 1].from === found[n].to) n += 1;
    if (torn.includes(from) || torn.includes(found[n].to)) return false;
  }
  return true;
};
/** 一组几段：`wanted` 里的大多照样在 `found` 里，有的没了、有的拆成几截、有的换成别的，有几处两头断不开。 */
function matching(seed) {
  let state = seed;
  const int = (n) => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
    return ((state ^ (state >>> 13)) >>> 0) % n;
  };
  const kinds = 1 + int(3);
  const word = () => Array.from({ length: int(4) }, () => 'ab'[int(kinds > 1 ? 2 : 1)]).join('');
  const undoing = int(2) === 0;
  const wanted = Array.from({ length: int(9) }, () => ({ cut: word(), put: word() }));
  const pieces = [];
  for (const { cut, put } of wanted) {
    const roll = int(8);
    const [off, on] = undoing ? [cut, put] : [put, cut];
    if (roll === 0) continue;
    if (roll === 1) pieces.push({ cut: word(), put: on });
    else if (roll < 4) {
      const [a, b] = [int(off.length + 1), int(on.length + 1)];
      pieces.push({ cut: off.slice(0, a), put: on.slice(0, b) }, { cut: off.slice(a), put: on.slice(b) });
    } else pieces.push({ cut: off, put: on });
    if (roll === 7) pieces.push({ cut: word(), put: word() });
  }
  let at = 0;
  const found = pieces.map((one) => {
    const from = (at += int(3) === 0 ? 0 : 1);
    at += one.cut.length;
    return { from, to: at, ...one };
  });
  return [found, wanted, undoing, tearing(found, Array.from({ length: int(5) }, () => int(at + 1)))];
}
const WAYS = ['全改掉', '一半改掉', '只剩半截', '挨着的几截', '几种混着'];
/** 一组几段，照一次采纳许多处、别处成片改掉的样子：`way` 是怎么改的，每处的字或者都一样、或者互为开头、或者各不相同。 */
function sweeping(seed, way) {
  let state = Math.imul(seed, 0x9e3779b1) >>> 0;
  const int = (n) => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
    return ((state ^ (state >>> 13)) >>> 0) % n;
  };
  const size = 1 + int(24);
  const look = int(3);
  const undoing = int(2) === 0;
  const word = (n) => (look === 0 ? '96' : look === 1 ? '968'.slice(0, 1 + int(3)) : `${n}九六`);
  const wanted = Array.from({ length: size }, (_, n) => (undoing ? { cut: '40', put: word(n) } : { cut: word(n), put: '40' }));
  const pieces = wanted.flatMap(({ cut, put }) => {
    if (!undoing) [cut, put] = [put, cut];
    const how = way === '几种混着' ? WAYS[int(4)] : way;
    const at = int(put.length + 1);
    if (how === '全改掉' || (how === '一半改掉' && int(2) === 0)) return [{ cut, put: ['', '7', '9'][int(3)] }];
    if (how === '只剩半截') return [{ cut, put: put.slice(0, at) }];
    if (how === '挨着的几截') return [{ cut, put: put.slice(0, at) }, { cut: '', put: put.slice(at) }, ...(int(3) === 0 ? [{ cut: '', put: '9' }] : [])].slice(0, 1 + int(3));
    return [{ cut, put }];
  });
  const near = int(3);
  let at = 0;
  const found = pieces.map((one) => {
    const from = (at += int(3) < near ? 0 : 1);
    at += one.cut.length;
    return { from, to: at, ...one };
  });
  return [found, wanted, undoing, tearing(found, Array.from({ length: int(4) }, () => int(at + 1)))];
}
/** 和整张表比：挑的是不是同几处、同几段。回答挑了几处、有没有几截合成一处的、有没有落下的。 */
const checked = (given, name) => {
  const [found, wanted] = given;
  const places = (list) => list.map(({ swap, hunks }) => [wanted.indexOf(swap), ...hunks.map((one) => found.indexOf(one))].join());
  const mine = intact(...given);
  assert.deepEqual(places(mine), places(tabled(...given)), name);
  return { some: mine.length > 0, joined: mine.some(({ hunks }) => hunks.length > 1), dropped: mine.length < wanted.length };
};
test('哪几处还整处在：和照定义填整张表算出来的一模一样，挑的也是同几处', () => {
  let [some, joined, dropped] = [0, 0, 0];
  for (let seed = 1; seed <= 20_000; seed += 1) {
    const one = checked(matching(seed), `种子 ${seed}`);
    if (one.some) some += 1;
    if (one.joined) joined += 1;
    if (one.some && one.dropped) dropped += 1;
  }
  assert.ok(some > 10_000 && joined > 3000 && dropped > 5000, `${some} ${joined} ${dropped}`);
});
test('哪几处还整处在：成片改掉的、改掉一半的、剩半截的、挨着几截的，也和整张表一模一样', () => {
  for (const way of WAYS) {
    let [some, joined, dropped] = [0, 0, 0];
    for (let seed = 1; seed <= 3000; seed += 1) {
      const one = checked(sweeping(seed, way), `${way} 种子 ${seed}`);
      if (one.some) some += 1;
      if (one.joined) joined += 1;
      if (one.dropped) dropped += 1;
    }
    assert.ok(some > 100 && dropped > 1000 && (joined > 500 || !['挨着的几截', '几种混着'].includes(way)), `${way}：${some} ${joined} ${dropped}`);
  }
});
test('哪几处还整处在：配不上的先放一边，看的次数跟着处数走，不跟着处数的平方走', () => {
  /** `size` 处，别处把第 n 处改成 `later(n)`；`torn(n)`：那一处两头断不开。回答两边的字一共看了几眼、断不断得开问了几次。 */
  const looks = (size, text, later, torn = () => false) => {
    let count = 0;
    const seen = (put) => ({ get cut() { count += 1; return '40'; }, get put() { count += 1; return put; } });
    const wanted = Array.from({ length: size }, (_, n) => seen(text(n)));
    const found = wanted.map((_, n) => Object.defineProperties({ from: n * 10, to: n * 10 + 2 }, Object.getOwnPropertyDescriptors(seen(later(n, text(n))))));
    const kept = wanted.filter((_, n) => later(n, text(n)) === text(n) && !torn(n)).length;
    assert.equal(intact(found, wanted, true, (start) => ((count += 1), !torn(start))).length, kept);
    return count;
  };
  const texts = { 一样: () => '96', 各不相同: (n) => `${n}九六` };
  const ways = {
    首尾断不开: [(_, was) => was, (n, size) => n === 0 || n === size - 1],
    全断不开: [(_, was) => was, () => true],
    全改成别的: [() => '7'],
    全删掉: [() => ''],
    只剩半截: [(_, was) => was.slice(0, -1)],
    一半改掉: [(n, was) => (n % 2 ? was : '7')],
    一半剩半截: [(n, was) => (n % 2 ? was : was.slice(0, -1))],
  };
  for (const [name, text] of Object.entries(texts)) for (const [way, [later, torn]] of Object.entries(ways)) {
    const [once, twice] = [400, 800].map((size) => looks(size, text, later, torn && ((n) => torn(n, size))));
    assert.ok(once < 400 * 40 && twice < once * 2.4, `${name}，${way}：400 处 ${once} 次，800 处 ${twice} 次`);
  }
});
test('一处不能换、带得挨着的一处也不能换，一路带到底：断不断得开问的次数跟着处数走', () => {
  /** 每处把 `b，` 换成 `，a`，一处接一处；别处在最前面写了个字、又删掉了它们之间的隔开。 */
  const asks = (size) => {
    const [before, after] = [`${'b，｜'.repeat(size)}\n`, `${'，a｜'.repeat(size)}\n`];
    const editor = headlessEditor(before, { now: () => 0, tools, onChange() {} });
    const turns = turnsOf(before, after);
    let asked = 0;
    editor.port.step(Array.from({ length: size }, (_, n) => ({ from: n * 3, to: n * 3 + 2, insert: '，a' })), undefined, undefined, { ...turns, whole: (...args) => (asked += 1) && turns.whole(...args) });
    asked = 0;
    editor.port.apply([{ from: 0, to: 0, insert: 'z' }, ...Array.from({ length: size }, (_, n) => ({ from: n * 3 + 2, to: n * 3 + 3, insert: '' }))], { actor: 'agent' });
    editor.steps();
    return asked;
  };
  const [once, twice] = [asks(100), asks(200)];
  assert.ok(once < 100 * 80 && twice < once * 2.4, `100 处 ${once} 次，200 处 ${twice} 次`);
});

test('打了马上又删掉的字留下空的一步：按一下撤销越过它，按钮不为它亮', async () => {
  const w = start('甲段。\n');
  w.type('甲段。', '字');
  w.editor.type(3, 4, '');
  w.world.sync.edited();
  await w.settle();
  assert.deepEqual(w.editor.steps(), { undo: false, redo: false });
  assert.equal(await press(w, 'undo'), '甲段。\n');
});

test('读按钮时按字认几次：上面有打的字一次也不认，只剩采纳时同一份正文只认一次', () => {
  let now = 0;
  const editor = headlessEditor('A\n'.repeat(100), { now: () => (now += 1000), tools, onChange() {} });
  let asked = 0;
  for (let n = 0; n < 20; n += 1) {
    const change = { from: 2 * n, to: 2 * n + 1, insert: 'B' };
    editor.port.step([change], undefined, undefined, { back: () => ((asked += 1), null), forth: () => null, between: () => [] });
    editor.port.apply([{ ...change, insert: 'C' }], { actor: 'agent' });
  }
  asked = 0;
  for (let n = 0; n < 9; n += 1) assert.equal(editor.steps().undo, false);
  assert.equal(asked, 0);
  editor.port.apply([{ from: 199, to: 199, insert: 'D' }], { actor: 'agent' });
  assert.equal(asked, 20);
  for (let n = 0; n < 9; n += 1) editor.steps();
  assert.equal(asked, 20);
  asked = 0;
  for (let n = 0; n < 9; n += 1) {
    editor.type(100, 100, 'E');
    assert.equal(editor.steps().undo, true);
  }
  assert.equal(asked, 0);
});

test('几处改动按整个词算：结果一样，每处都是整个词，互不相接的不并', () => {
  const words = (before, after) => wordwise(before, changesBetween(before, after)).map(({ from, to, insert }) => `${before.slice(from, to)}→${insert}`);
  assert.deepEqual(words('高 30，宽 400。', '高 60，宽 40。'), ['30→60', '400→40']);
  assert.deepEqual(words('color 用红。', 'colour 用蓝。'), ['color→colour', '红→蓝']);
  assert.deepEqual(wordwise('a1b2 c', [{ from: 1, to: 2, insert: '3' }, { from: 3, to: 4, insert: '' }, { from: 5, to: 5, insert: '。' }]), [{ from: 0, to: 4, insert: 'a3b' }, { from: 5, to: 5, insert: '。' }]);
});
