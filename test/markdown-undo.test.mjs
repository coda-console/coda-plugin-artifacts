// 撤销只退人自己打的：真的撤销历史接着同步核心（markdown-editor/src/changes.ts、lib/text/sync.mjs）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { textTools as tools } from '../plugin/view/host/capabilities/text-comments.mjs';
import { headlessEditor } from './support/headless-markdown.mjs';
import { serverEdit, world } from './support/sync-world.mjs';

function start(raw) {
  let editor;
  const w = world({ raw, makeEditor: (doc, clock) => (editor = headlessEditor(doc, { now: () => clock.now(), tools, onChange() {} })).port });
  return {
    editor, settle: () => w.clock.run(),
    type(after, insert) {
      const at = editor.text().indexOf(after) + after.length;
      editor.type(at, at, insert);
      w.sync.edited();
    },
    other: (change) => serverEdit(w.server, 'agent', change),
    undoAll() { while (editor.steps().undo) editor.undo(); },
  };
}

test('人新起一段，助手紧挨着在前面、后面插一段：撤销后助手那段还是单独一段', async () => {
  for (const [from, to] of [['我的一段。', '助手一段。\n\n我的一段。'], ['我的一段。', '我的一段。\n\n助手一段。']]) {
    const w = start('甲段。\n\n乙段。\n');
    w.type('甲段。', '\n\n我的一段。');
    await w.settle();
    w.other((text) => text.replace(from, to));
    await w.settle();
    assert.equal(w.editor.text(), `甲段。\n\n${to}\n\n乙段。\n`);
    w.undoAll();
    assert.equal(w.editor.text(), '甲段。\n\n助手一段。\n\n乙段。\n');
  }
});

test('别处删掉人打的一段，旁边有相同的字：撤销不再动旁边的', async () => {
  const w = start('周五甲（一）。\n');
  w.type('（一）', '（二）');
  await w.settle();
  w.other((text) => text.replace('周五', '周六').replace('（二）', ''));
  await w.settle();
  assert.equal(w.editor.text(), '周六甲（一）。\n');
  w.undoAll();
  assert.equal(w.editor.text(), '周六甲（一）。\n');
});

test('人刚打的和别处同时删掉的是一样的字：删的是原来那个，撤销退掉的是人打的', async () => {
  const w = start('\n甲乙。\n');
  w.type('甲', '甲');
  w.other((text) => text.replace('甲', ''));
  await w.settle();
  assert.equal(w.editor.text(), '\n甲乙。\n');
  w.undoAll();
  assert.equal(w.editor.text(), '\n乙。\n');
});

test('人写的一行被别处改写了大半，只剩几个字没变：撤销留下别处那一整句，不抽走那几个字', async () => {
  const w = start('甲段。\n乙段。\n');
  w.type('甲段。\n', '- 第一项：备份大约要十分钟（一）\n');
  await w.settle();
  w.other((text) => text.replace('- 第一项：备份大约要十分钟（一）', '- 第三项：遇到问题找值班的人（六）'));
  await w.settle();
  w.undoAll();
  assert.equal(w.editor.text(), '甲段。\n- 第三项：遇到问题找值班的人（六）\n乙段。\n');
});

test('别处往人写的一行里写了几个字：那一行整个留着，不抽走剩下的', async () => {
  const w = start('甲段。\n乙段。\n');
  w.type('甲段。\n', '先备份，再升级，然后通知值班的同事。\n');
  await w.settle();
  w.other((text) => text.replace('值班的同事', '值班的人'));
  await w.settle();
  w.undoAll();
  assert.equal(w.editor.text(), '甲段。\n先备份，再升级，然后通知值班的人。\n乙段。\n');
});

test('别处一处改动从上一行删到人写的那行中间，那行里另外还改了字：套出来的字和文件里一样', async () => {
  const w = start('甲段很长。\n乙段。\n');
  w.type('甲段很长。\n', '零一二三四五六七八九十。\n');
  await w.settle();
  w.other((text) => text.replace('很长。\n零一二三四', '').replace('六七八九十', '己庚辛壬癸'));
  await w.settle();
  assert.equal(w.editor.text(), '甲段五己庚辛壬癸。\n乙段。\n');
});
