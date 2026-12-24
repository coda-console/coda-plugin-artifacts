// 别处往人打的字里写过字之后，撤销、重做怎么办：写到的那几行里人打的部分从此冻住，人的一步里碰到它的那几处作废，别的照常。
// 真的撤销历史接着同步核心（markdown-editor/src/changes.ts、history.ts，lib/text/sync.mjs）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { textTools as tools } from '../plugin/view/host/capabilities/text-comments.mjs';
import { headlessEditor } from './support/headless-markdown.mjs';
import { serverEdit, world } from './support/sync-world.mjs';

function start(raw) {
  let editor;
  const heard = [];
  const w = world({ raw, makeEditor: (doc, clock) => (editor = headlessEditor(doc, { now: () => clock.now(), tools, onChange: (one) => void heard.push(one) })).port });
  const caret = (after) => editor.text().indexOf(after) + after.length;
  const page = {
    editor,
    /** 听改动的听到过什么。 */
    heard,
    text: () => editor.text(),
    saved: () => w.server.now().text,
    settle: () => w.clock.run(),
    /** 直接调 `editor` 打完字以后告诉同步核心。 */
    edited: () => w.sync.edited(),
    /** 在 `after` 后面插一截（打字，或 `how: 'input.paste'` 粘贴）。和上一步隔得够开，另起一步。 */
    async type(after, insert, how) {
      await w.clock.run(w.clock.now() + 1000);
      const at = caret(after);
      editor.type(at, at, insert, how);
      w.sync.edited();
    },
    /** 把 `from` 这几个字换成 `insert`（选中重打，或删掉）。 */
    async replace(from, insert, after = '') {
      await w.clock.run(w.clock.now() + 1000);
      const at = editor.text().indexOf(after + from) + after.length;
      assert.ok(at >= after.length, `找不到 ${from}`);
      editor.type(at, at + from.length, insert);
      w.sync.edited();
    },
    /** 别处改一下，等它套进来。 */
    async other(change) {
      await w.clock.run();
      serverEdit(w.server, 'agent', change);
      await w.clock.run();
    },
    async undo(times = 1) {
      for (let n = 0; n < times; n += 1) editor.undo();
      w.sync.edited();
      await w.clock.run();
    },
    async redo(times = 1) {
      for (let n = 0; n < times; n += 1) editor.redo();
      w.sync.edited();
      await w.clock.run();
    },
    /** 撤到底、重做到头，正文和文件都回到撤之前。手上没有撤掉还没重做的步子时才叫。 */
    async roundTrip() {
      const before = editor.text();
      let done = 0;
      while (editor.steps().undo) {
        editor.undo();
        assert.ok((done += 1) < 100, '撤不完');
      }
      while (editor.steps().redo) {
        editor.redo();
        assert.ok((done += 1) < 200, '重做不完');
      }
      w.sync.edited();
      await w.clock.run();
      assert.equal(editor.text(), before, '撤到底再重做到头和撤之前不一样');
      assert.equal(w.server.now().text, before);
    },
  };
  return page;
}

const SAID = '今天完成初稿。';
const revise = (text) => text.replace('初', '终');

test('空白文档里打一句，别处改一个字：撤销不把整句抽成残字，存下来的也是整句', async () => {
  const page = start('');
  await page.type('', SAID);
  await page.other(revise);
  await page.roundTrip();
  await page.undo();
  assert.equal(page.text(), '今天完成终稿。');
  assert.equal(page.saved(), '今天完成终稿。');
});

test('别处在人打的那句中间插一个字', async () => {
  const page = start('');
  await page.type('', SAID);
  await page.other((text) => text.replace('今天', '今天已'));
  await page.roundTrip();
  await page.undo();
  assert.equal(page.text(), '今天已完成初稿。');
  assert.equal(page.saved(), '今天已完成初稿。');
});

test('行里先有别的字，人接着打的那句被改了一个字：原有的和那句都在', async () => {
  const page = start('计划：\n');
  await page.type('计划：', SAID);
  await page.other(revise);
  await page.roundTrip();
  await page.undo();
  assert.equal(page.text(), '计划：今天完成终稿。\n');
});

test('一句分三步打成，别处改了第二步里的字：连撤三次整句不动，按钮也不亮', async () => {
  const page = start('');
  await page.type('', '今天');
  await page.type('今天', '完成初');
  await page.type('完成初', '稿。');
  await page.other(revise);
  await page.roundTrip();
  assert.equal(page.editor.steps().undo, false);
  await page.undo(3);
  assert.equal(page.text(), '今天完成终稿。');
});

const PASTE = '\n\n第一段说得很细。\n\n第二段也很细。\n\n第三段收尾。';

test('一次粘三段，别处改第二段一个字：撤销退掉另两段，第二段和两头的空行留着', async () => {
  const page = start('原来那段。\n');
  await page.type('原来那段。', PASTE, 'input.paste');
  await page.other((text) => text.replace('也很细', '很细'.replace('很', '太')));
  await page.roundTrip();
  await page.undo();
  assert.equal(page.text(), '原来那段。\n\n第二段太细。\n\n\n');
});

test('别处在二、三段之间插一整段：三段照常撤，插的那段上下不粘', async () => {
  const page = start('原来那段。\n');
  await page.type('原来那段。', PASTE, 'input.paste');
  await page.other((text) => text.replace('第三段', '别处插的一段。\n\n第三段'));
  await page.roundTrip();
  await page.undo();
  assert.equal(page.text(), '原来那段。\n\n别处插的一段。\n\n\n');
});

test('冻住以后人在同一行接着打，撤销、重做只动后打的字', async () => {
  const page = start('');
  await page.type('', SAID);
  await page.other(revise);
  await page.type('终稿。', '明天发。');
  await page.roundTrip();
  await page.undo();
  assert.equal(page.text(), '今天完成终稿。');
  await page.undo();
  assert.equal(page.text(), '今天完成终稿。');
  await page.redo();
  assert.equal(page.text(), '今天完成终稿。明天发。');
});

/* ---------- 不冻住的 ---------- */

test('别处只删了人那句里的字：撤销照常退掉剩下的', async () => {
  const page = start('甲段。\n');
  await page.type('甲段。\n', SAID);
  await page.other((text) => text.replace('完成', ''));
  await page.roundTrip();
  await page.undo();
  assert.equal(page.text(), '甲段。\n');
});

test('别处改的是同一行、不在人打的那段里：撤销照常退掉人打的', async () => {
  const page = start('旧话在前，旧话在后。\n');
  await page.type('旧话在前，', '人加的话，');
  await page.other((text) => text.replace('旧话在后', '新话在后'));
  await page.roundTrip();
  await page.undo();
  assert.equal(page.text(), '旧话在前，新话在后。\n');
});

test('别处紧挨着人打的那段头尾插字：撤销照常退掉人打的', async () => {
  for (const [change, left] of [[(text) => text.replace('今天', '注意今天'), '前文：注意\n'], [(text) => text.replace('稿。', '稿。（已阅）'), '前文：（已阅）\n']]) {
    const page = start('前文：\n');
    await page.type('前文：', SAID);
    await page.other(change);
    await page.roundTrip();
    await page.undo();
    assert.equal(page.text(), left);
  }
});

/* ---------- 冻住之后，没被写过的部分 ---------- */

test('人打完又删过几个字，别处再改这一行：删掉的不放回那句中间', async () => {
  const page = start('');
  await page.type('', '今天先完成初稿。');
  await page.replace('先', '');
  await page.other(revise);
  await page.roundTrip();
  await page.undo(2);
  assert.equal(page.text(), '今天完成终稿。');
  assert.equal(page.editor.steps().undo, false);
});

test('撤掉过后打的几个字，别处再改这一行：重做也不往那句中间放', async () => {
  const page = start('');
  await page.type('', SAID);
  await page.type('今天', '下午');
  await page.undo();
  await page.other(revise);
  assert.equal(page.editor.steps().redo, false);
  await page.redo();
  assert.equal(page.text(), '今天完成终稿。');
});

test('整步都动不了了：撤销退更早的一步，按钮跟着对', async () => {
  const page = start('甲段。\n');
  await page.type('甲段。', '早先打的。');
  await page.type('早先打的。\n', SAID);
  await page.other(revise);
  assert.equal(page.editor.steps().undo, true);
  await page.undo();
  assert.equal(page.text(), '甲段。\n今天完成终稿。');
  assert.equal(page.editor.steps().undo, false);
  await page.redo();
  assert.equal(page.text(), '甲段。早先打的。\n今天完成终稿。');
});

/* ---------- 输入法上屏、打错改正 ---------- */

/** 输入法：先进拼音，再换成字。 */
function compose(page, pinyin, word) {
  const at = page.text().length;
  page.editor.type(at, at, pinyin, 'input.type.compose');
  page.editor.type(at, at + pinyin.length, word, 'input.type.compose');
}

test('用输入法打的一句（拼音换成字），别处改一个字：撤销不抽字', async () => {
  const page = start('');
  compose(page, 'jintian', '今天');
  compose(page, 'wancheng', '完成');
  compose(page, 'chugao', '初稿。');
  page.edited();
  await page.other(revise);
  assert.equal(page.saved(), '今天完成终稿。');
  await page.undo(3);
  assert.equal(page.text(), '今天完成终稿。');
});

test('打错了当场退格重打，别处改一个字：撤销不抽字', async () => {
  const page = start('');
  page.editor.type(0, 0, '今天完成初高');
  page.editor.type(5, 6, '');
  page.editor.type(5, 5, '稿。');
  page.edited();
  await page.other(revise);
  assert.equal(page.saved(), '今天完成终稿。');
  await page.undo(3);
  assert.equal(page.text(), '今天完成终稿。');
});

/* ---------- 换掉过原字的：别处写过换进去的字，整处不动，旧字也不放回 ---------- */

const PRICE = '宽度是 40。\n';
const again = (text) => text.replace('96', '98');

test('选中重打以后别处改了其中几个字：撤销一个字不抽，存下来的也是', async () => {
  const page = start('旧');
  await page.replace('旧', '甲乙丙丁戊己庚辛');
  await page.other((text) => text.replace('甲乙丙丁戊', '壹贰叁肆伍'));
  await page.roundTrip();
  await page.undo();
  assert.equal(page.saved(), '壹贰叁肆伍己庚辛');
  assert.equal(page.text(), '壹贰叁肆伍己庚辛');
  assert.equal(page.editor.steps().undo, false);
});

test('选中重打之前还打过别的：撤销退的是更早的那一步', async () => {
  const page = start('旧\n尾。\n');
  await page.type('尾。', '早先打的。');
  await page.replace('旧', '甲乙丙丁戊己庚辛');
  await page.other((text) => text.replace('甲乙丙丁戊', '壹贰叁肆伍'));
  await page.roundTrip();
  await page.undo();
  assert.equal(page.saved(), '壹贰叁肆伍己庚辛\n尾。\n');
  await page.redo();
  assert.equal(page.saved(), '壹贰叁肆伍己庚辛\n尾。早先打的。\n');
});

test('人把 40 换成 96，别处改成 98：撤销、重做都还是 98', async () => {
  const page = start(PRICE);
  await page.replace('40', '96');
  await page.other(again);
  await page.undo();
  assert.equal(page.saved(), '宽度是 98。\n');
  await page.redo();
  assert.equal(page.saved(), '宽度是 98。\n');
});

test('选中旧句重打新句，别处改一个字：撤销后整句还在', async () => {
  const page = start('前文。旧话说得很长。后文。\n');
  await page.replace('旧话说得很长。', SAID);
  await page.other(revise);
  await page.roundTrip();
  await page.undo();
  assert.equal(page.saved(), '前文。今天完成终稿。后文。\n');
});

test('先删掉旧句，隔一会儿在原处打新句（两步），别处改一个字：旧句不放回来', async () => {
  const page = start('前文。旧话说得很长。后文。\n');
  await page.replace('旧话说得很长。', '');
  await page.type('前文。', SAID);
  await page.other(revise);
  await page.roundTrip();
  await page.undo(2);
  assert.equal(page.saved(), '前文。今天完成终稿。后文。\n');
  assert.equal(page.editor.steps().undo, false);
});

test('打完以后另起一步改过两个字，别处再改这一行：撤两次，整句都在', async () => {
  const page = start('');
  await page.type('', SAID);
  await page.replace('今天', '昨天');
  await page.other(revise);
  await page.roundTrip();
  await page.undo(2);
  assert.equal(page.saved(), '昨天完成终稿。');
});

test('换字那一处和接在它后面打的字是连着的一段：别处改了后打的，两处都不动', async () => {
  const page = start(PRICE);
  await page.replace('40', '96');
  await page.type('96', ' px');
  await page.other((text) => text.replace('px', 'pt'));
  await page.undo(2);
  assert.equal(page.text(), '宽度是 96 pt。\n');
});

test('别处换掉的一截跨出人打的字：边上的旧字不放进它中间', async () => {
  const page = start('甲乙丙丁\n');
  await page.replace('乙', '');
  await page.type('丙', '新打的');
  await page.other((text) => text.replace('甲丙新打', '壹贰叁'));
  await page.roundTrip();
  await page.undo(2);
  assert.equal(page.saved(), '壹贰叁的丁\n');
});

/* ---------- 没冻过头 ---------- */

test('同一步改了两处，别处只写了一处：另一处照样退', async () => {
  const page = start('头。40。\n\n中。\n\n尾。40。\n');
  const { editor } = page;
  await page.settle();
  editor.edit([{ from: 2, to: 4, insert: '96' }, { from: 13, to: 15, insert: '96' }]);
  page.edited();
  assert.equal(page.text(), '头。96。\n\n中。\n\n尾。96。\n');
  await page.other((text) => text.replace('头。96', '头。98'));
  await page.roundTrip();
  await page.undo();
  assert.equal(page.saved(), '头。98。\n\n中。\n\n尾。40。\n');
  await page.redo();
  assert.equal(page.saved(), '头。98。\n\n中。\n\n尾。96。\n');
});

test('更早的、不挨着的步子照样退；删掉的段落在别处写过的那行下面，照样放得回来', async () => {
  const page = start('首段。\n\n\n\n要删的一段。\n\n末段。\n');
  await page.replace('末段。', '改过的末段。');
  await page.replace('\n要删的一段。\n', '');
  await page.type('首段。\n\n', SAID);
  await page.other(revise);
  await page.roundTrip();
  await page.undo();
  assert.equal(page.saved(), '首段。\n\n今天完成终稿。\n\n要删的一段。\n\n改过的末段。\n');
  await page.undo();
  assert.equal(page.saved(), '首段。\n\n今天完成终稿。\n\n要删的一段。\n\n末段。\n');
  assert.equal(page.editor.steps().undo, false);
});

test('删掉的旧字紧挨着打的那句两头：别处写过那句，照样放得回来', async () => {
  const page = start('甲乙丙丁。\n');
  await page.type('甲乙', SAID);
  await page.replace('乙', '');
  await page.replace('丙', '', SAID);
  await page.other(revise);
  await page.roundTrip();
  await page.undo();
  assert.equal(page.saved(), '甲今天完成终稿。丙丁。\n');
  await page.undo();
  assert.equal(page.saved(), '甲乙今天完成终稿。丙丁。\n');
  assert.equal(page.editor.steps().undo, false);
});

test('同一步里删了接着打的紧挨着冻住的那句：撤销把旧字放回它前面，不插进那句中间', async () => {
  const page = start('旧字\n尾。\n');
  const { editor } = page;
  await page.settle();
  editor.type(0, 2, '');
  editor.type(0, 0, '新字');
  page.edited();
  await page.type('新字', `一\n${SAID}`);
  await page.other(revise);
  await page.roundTrip();
  await page.undo();
  assert.equal(page.saved(), '新字\n今天完成终稿。\n尾。\n');
  await page.undo();
  assert.equal(page.saved(), '旧字\n今天完成终稿。\n尾。\n');
});

test('别处改一次只派发一笔，改动就是那几个字，听改动的只听到一次', async () => {
  const page = start('');
  await page.type('', SAID);
  await page.settle();
  page.heard.length = 0;
  const before = page.editor.batches();
  await page.other(revise);
  assert.equal(page.editor.batches() - before, 1);
  assert.deepEqual(page.heard.map(({ mine, hunks }) => ({ mine, hunks })), [{ mine: false, hunks: [{ oldStart: 4, oldEnd: 5, newStart: 4, newEnd: 5 }] }]);
});

test('换掉的那处别处只删了字：撤销照常', async () => {
  const page = start(PRICE);
  await page.replace('40', '960');
  await page.other((text) => text.replace('960', '96'));
  await page.undo();
  assert.equal(page.text(), '宽度是 40。\n');
});

/* ---------- 光标 ---------- */

test('别处改了人正在打字的那一行：光标和选区按改到的字挪，不跳到行首行尾', async () => {
  const page = start('');
  await page.type('', SAID);
  page.editor.select(5);
  await page.other(revise);
  assert.deepEqual(page.editor.selection(), { anchor: 5, head: 5 });
  await page.other((text) => text.replace('今天', '今天已'));
  assert.deepEqual(page.editor.selection(), { anchor: 6, head: 6 });
  page.editor.select(3, 7);
  await page.other((text) => text.replace('终稿', '定稿'));
  assert.deepEqual(page.editor.selection(), { anchor: 3, head: 7 });
});
