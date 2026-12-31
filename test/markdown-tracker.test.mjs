// 文档编辑器里批注跟着正文走（markdown-editor/src/tracker.ts）：字还没存下、模块还没说到的那一小会儿，指着哪里。
import test from 'node:test';
import assert from 'node:assert/strict';
import { textTools as tools } from '../plugin/view/host/capabilities/text-comments.mjs';
import { changeOf, drift } from '../plugin/lib/text/drift.mjs';
import { makeAnchor, saying } from '../plugin/lib/text/anchor.mjs';
import { createTracker } from '../vendor/open-artifacts/packages/markdown-editor/src/tracker.ts';

const DOC = '# 发布说明\n\n这次更新修好了登录页的错位，还加了导出按钮。\n\n请先备份再升级，备份大约要十分钟。\n\n遇到问题请联系值班的同事。\n';
const range = (text, quote) => ({ from: text.indexOf(quote), to: text.indexOf(quote) + quote.length });

function start(quote, doc = DOC, id = 'a') {
  const tracker = createTracker(tools);
  const anchor = tools.anchor(doc, range(doc, quote));
  tracker.hold([{ id, anchor }], doc);
  let text = doc;
  return {
    tracker,
    anchor,
    get text() { return text; },
    says: () => { const at = tracker.at(id); return at && text.slice(at.from, at.to); },
    change(from, to, byPerson = true) {
      const at = text.indexOf(from);
      assert.ok(at >= 0, from);
      this.become(text.slice(0, at) + to + text.slice(at + from.length), byPerson, [{ oldStart: at, oldEnd: at + from.length, newStart: at, newEnd: at + to.length }]);
    },
    /** 模块照版本记录推到这一步，换来的新锚。 */
    told(before, after = text) {
      const { anchor: moved } = drift(JSON.parse(anchor), changeOf(before, after));
      tracker.hold([{ id, anchor: JSON.stringify(moved) }], text);
    },
    become(next, byPerson, hunks = tools.hunks(text, next)) {
      const before = text;
      text = next;
      tracker.moved(hunks, byPerson, () => text, () => before);
    },
  };
}

test('前面加了字：还是原来那几个字', () => {
  const one = start('备份大约要十分钟');
  one.change('# 发布说明', '# 六月发布说明\n\n先看这里。');
  assert.equal(one.says(), '备份大约要十分钟');
});

test('一样的话有几句：别人在前面又插了一句，照平移的走，不照旧锚的前后文认到隔壁', () => {
  const [say, bag, water, own] = ['报名要早。', '带上睡袋。', '有热水。', '自己带水。'];
  const textOf = (lines) => lines.map((one) => `${one}\n`).join('\n');
  const head = [say, bag, say, say, water, bag];
  const one = start(`${say}\n`, textOf([...head, ...Array(6).fill(say)]));
  const last = (text) => text.lastIndexOf(say);
  const anchor = tools.anchor(one.text, { from: last(one.text), to: last(one.text) + say.length });
  one.tracker.hold([{ id: 'a', anchor, fixed: true }], one.text);
  for (const lines of [
    [...head, ...Array(5).fill(say), own, say],
    [...head, own, ...Array(5).fill(say), own, say],
    [...head, own, ...Array(6).fill(say), own, say],
  ]) {
    one.become(textOf(lines), false);
    assert.equal(one.tracker.at('a').from, last(one.text));
  }
});

test('人打字没碰到批注：只换算坐标，不去拼整篇正文（大文档上每键拼一遍，打字就慢了）', () => {
  const one = start('备份大约要十分钟');
  const [before, at] = [one.text, one.tracker.at('a')];
  const never = () => assert.fail('取了整篇正文');
  // 前面插两个字、后面删三个字，一笔里的。
  const cut = before.indexOf('值班的');
  const hunks = [{ oldStart: 0, oldEnd: 0, newStart: 0, newEnd: 2 }, { oldStart: cut, oldEnd: cut + 3, newStart: cut + 2, newEnd: cut + 2 }];
  one.tracker.moved(hunks, true, never, never);
  assert.deepEqual(one.tracker.at('a'), { from: at.from + 2, to: at.to + 2 });
  assert.equal(tools.quote(one.tracker.anchorOf('a', `甲乙${before.slice(0, cut)}${before.slice(cut + 3)}`)), '备份大约要十分钟');
});

test('人改里面的字、选中整个重打：跟到新的字上，这时交出去的锚照新的字建', () => {
  const one = start('备份大约要十分钟');
  one.change('十分钟', '二十分钟左右');
  assert.equal(one.says(), '备份大约要二十分钟左右');
  assert.equal(tools.quote(one.tracker.anchorOf('a', one.text)), '备份大约要二十分钟左右');
  const two = start('导出按钮');
  two.change('导出按钮', '导');
  two.change('导', '导入和导出');
  assert.equal(two.says(), '导入和导出');
});

test('删掉就没了，撤销就指着回来的那句；隔壁有一样的话、长得像的也不挂过去', () => {
  const quote = '请先备份再升级，备份大约要十分钟。';
  const one = start(quote);
  const before = one.text;
  one.change(`${quote}\n\n`, '');
  assert.equal(one.says(), null);
  one.become(before, true);
  assert.equal(one.says(), quote);
  one.change(`${quote}\n\n`, '');
  one.change('同事。\n', `同事。\n\n${quote}\n`);
  one.told(DOC);
  assert.equal(one.says(), quote, '贴到别处的，存下以后模块说在哪');

  const line = '改完记得通知所有值班的同事。';
  for (const other of [line, '改完记得通知所有值班的同学。']) {
    const doc = `第一章\n\n${line}\n\n中间隔着别的内容，说的是另一件事。\n\n第二章\n\n${other}\n\n结尾。\n`;
    const two = start(line, doc);
    two.change(`${line}\n\n`, '');
    assert.equal(two.says(), null);
    two.change('第一章', '第一章（旧）', false);
    assert.equal(two.says(), null);
  }
});

test('别处删掉那一段、挨着的又补了半句：当场就没了；恢复那一版就指回来', () => {
  const quote = '请先备份再升级，备份大约要十分钟。';
  const near = '这次更新修好了登录页的错位，还加了导出按钮。';
  const one = start(quote);
  one.become(DOC.replace(`${near}\n\n${quote}`, near.replace('。', '，记得先看一遍。')), false);
  assert.equal(one.says(), null);
  one.become(DOC, false);
  assert.equal(one.says(), quote);
});

test('别处把那一句原样挪了地方：指着挪过去的那句', () => {
  const [one, other] = ['会议纪要当天发出来。', '服务器每周重启一次。'];
  const [doc, after] = [`- 图片放好\n- ${one}\n- ${other}\n- 先看首页\n`, `- 图片放好\n- ${other}\n- ${one}\n`];
  for (const quote of ['会议纪要当天发出来', '服务器每周重启一次']) {
    const page = start(quote, doc);
    page.become(after, false);
    page.told(doc, after);
    assert.equal(page.says(), quote);
  }
});

test('别处刚换掉的字：先跟着，这时写好的草稿按原来的锚交（模块照记录推），不引人没选过的字；人自己接着打的照样按新的字', () => {
  const one = start('备份大约要十分钟');
  one.become(one.text.replace('十分钟', '二十分钟'), false);
  assert.equal(one.says(), '备份大约要二十分钟');
  assert.equal(one.tracker.anchorOf('a', one.text), null);
  const two = start('备份大约要十分钟');
  two.become(two.text.replace('导出按钮', '导入按钮'), false);
  assert.equal(tools.quote(two.tracker.anchorOf('a', two.text)), '备份大约要十分钟', '换的是别处，不影响');
});

test('锚比字先到：先留在原处；字到了就指过去', () => {
  const one = start('还加了导出按钮');
  const next = one.text.replace('还加了导出按钮', '另外可以整批导出');
  one.tracker.hold([{ id: 'a', anchor: tools.anchor(next, range(next, '另外可以整批导出')) }], one.text);
  assert.equal(one.says(), '还加了导出按钮');
  one.become(next, false);
  assert.equal(one.says(), '另外可以整批导出');
});

test('锚比字先到、这里又正打着字：留在自己跟到的地方', () => {
  const one = start('还加了导出按钮');
  one.change('导出按钮', '导出的按钮');
  one.tracker.hold([{ id: 'a', anchor: tools.anchor(DOC, range(DOC, '加了导出按钮')) }], one.text);
  assert.equal(one.says(), '还加了导出的按钮');
});

test('模块说没了的：字又回到正文里也等它说，不自己认', () => {
  const one = start('导出按钮');
  const gone = DOC.replace('，还加了导出按钮', '');
  one.become(gone, false);
  one.told(DOC, gone);
  one.become(DOC, true);
  assert.equal(one.says(), null);
  one.tracker.hold([{ id: 'a', anchor: one.anchor }], one.text);
  assert.equal(one.says(), '导出按钮');
});

test('列表里没有了的忘掉；草稿和线程各记各的', () => {
  const one = start('导出按钮');
  one.tracker.hold([], one.text);
  assert.equal(one.says(), null);
});

test('引的本来就是空白：旁边改了字不算没了，和模块那边判得一样', () => {
  const one = start('\n\n这次');
  one.change('这次', '');
  assert.equal(one.says(), null, '字没了只剩空行');
  const doc = '第一行\n\n\n第二行\n';
  const two = start('\n\n\n', doc);
  two.change('\n\n\n', '\n\n');
  assert.equal(two.says(), '\n\n');
  assert.equal(drift(JSON.parse(two.anchor), changeOf(doc, two.text)).anchor.quote, '\n\n');
});

/* ---------- 整份恢复、整份重写：好几行一起变，同样的话不止一处 ---------- */

/** 引文在 `row` 那一行里的那一处。 */
const inRow = (doc, row, quote) => {
  const from = doc.indexOf(row) + row.lastIndexOf(quote);
  return { from, to: from + quote.length };
};
function rewritten(before, row, quote, after) {
  const tracker = createTracker(tools);
  tracker.hold([{ id: 'a', anchor: tools.anchor(before, inRow(before, row, quote)) }], before);
  tracker.moved(tools.hunks(before, after), false, () => after, () => before);
  const at = tracker.at('a');
  return at && after.slice(after.lastIndexOf('\n', at.from - 1) + 1, after.indexOf('\n', at.to));
}

test('后面又插回一行同样的话：引文那一行还在，就还指着它；那一行去掉了几个字也一样', () => {
  const after = '一、再看一遍说明。\n二、先看日志。\n三、再看一遍说明。遇到问题找值班的人。\n四、遇到问题找值班的人。遇到问题找值班的人。\n五、再看一遍说明。\n六、先看日志，再看一遍说明，然后动手。\n';
  const was = after.replace('四、遇到问题找值班的人。遇到问题找值班的人。\n', '');
  const row = '三、再看一遍说明。遇到问题找值班的人。';
  assert.equal(rewritten(was.replace('看日志。', '看日志（新）。'), row, '找', after), row);
  const edited = '三、再看一（新）遍说明。遇到问题找值班的人。';
  assert.equal(rewritten(was.replace(row, edited), edited, '找', after), row);
});

test('引文那一行夹着的几个字一起没了：它还是最像的那一行，不因为截的那一段错开了就脱开', () => {
  const row = '§2 备份大约要十分钟😀。Check⟨p6⟩the l⟨p5⟩og first.';
  const whole = '§2 备份大约要十分钟😀。Check the log first.';
  const after = `- §1 Check the log first.备份大约要十分钟😀。\n\n${whole}\n\n§3 再看一遍说明。\n\n1. §4 Check the log first.\n`;
  const before = after.replace(whole, `新的一行。\n${row}\n`).replace('§4 Check the', '§4 Check⟨p4⟩ the');
  assert.equal(rewritten(before, row, 't.', after), whole);
});

test('没记原话的长引文，页面重新记锚时把原来那一段记成原话；人在中间改了同样长的几个字，记的还是原来的', () => {
  const lines = Array.from({ length: 45 }, (_, i) => `第 ${i} 行，这里写着一些说明，凑够一整行的长度。0123456789`).join('\n');
  const doc = `开头\n${lines}\n结尾\n`;
  const [from, to] = [doc.indexOf('第 0 行'), doc.indexOf('\n结尾')];
  const made = makeAnchor(doc, from, to);
  assert.ok(made.tail !== undefined && made.said === undefined, '够长、没记原话');
  const anchor = JSON.stringify(made);
  const next = doc.replace('第 20 行，这里写着', '第 20 行，那边记着');
  assert.equal(next.length, doc.length);
  /** 页面打开后对上，人在中间改字（还没存下），清单又来了一次，然后给它重新记锚。 */
  const again = (first, told) => {
    const tracker = createTracker(tools);
    tracker.hold([{ id: 'a', anchor }], first, told);
    if (first === doc) tracker.moved(tools.hunks(doc, next), true, () => next, () => doc);
    tracker.hold([{ id: 'a', anchor }], next, false);
    return JSON.parse(tracker.anchorOf('a', next));
  };
  const kept = again(doc, true);
  const { said, saidMore } = saying(made, doc.slice(from, to));
  assert.deepEqual([kept.said, kept.saidMore], [said, saidMore], '原话是改之前的那一段，和后台记的一样');
  assert.notEqual(tools.said(JSON.stringify(kept), next.slice(from, to)), null, '卡片上写原来说的是');
  assert.equal(tools.said(JSON.stringify(kept), doc.slice(from, to)), null);
  // 打开时手上的字已经不是锚照的那一版：原来那一段没见过，不拿现在的字当原话。
  assert.equal(again(next, false).said, undefined);
});
