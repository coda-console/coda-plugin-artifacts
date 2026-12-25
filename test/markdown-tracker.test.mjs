// 文档编辑器里批注跟着正文走（markdown-editor/src/tracker.ts）：人打字、助手改、撤销、挪动、重复的句子，和什么时候该存新锚。
import test from 'node:test';
import assert from 'node:assert/strict';
import { textTools as tools } from '../plugin/view/host/capabilities/text-comments.mjs';
import { follow } from '../plugin/lib/text/anchor.mjs';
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
    become(next, byPerson, hunks = tools.hunks(text, next)) {
      const before = text;
      text = next;
      tracker.moved(hunks, byPerson, () => text, () => before);
    },
  };
}

test('前面加了字，引文还在原来那段话上，不用存新锚', () => {
  const one = start('备份大约要十分钟');
  one.change('# 发布说明', '# 六月发布说明\n\n先看这里。');
  assert.equal(one.says(), '备份大约要十分钟');
  assert.deepEqual(one.tracker.settle(one.text), []);
});

test('人改引文里的字：跟到新的字上，停下来给出新锚', () => {
  const one = start('备份大约要十分钟');
  one.change('十分钟', '二十分钟左右');
  assert.equal(one.says(), '备份大约要二十分钟左右');
  const [move, ...more] = one.tracker.settle(one.text);
  assert.equal(more.length, 0);
  assert.equal(move.from, one.anchor);
  assert.equal(tools.quote(move.to), '备份大约要二十分钟左右');
  one.tracker.hold([{ id: 'a', anchor: move.to }], one.text);
  assert.deepEqual(one.tracker.settle(one.text), []);
});

test('选中引文整个改写：批注留在改写后的话上', () => {
  const one = start('导出按钮');
  one.change('导出按钮', '导');
  one.change('导', '导入和导出');
  assert.equal(one.says(), '导入和导出');
});

test('引文删掉就脱锚，撤销后回到原处', () => {
  const one = start('请先备份再升级，备份大约要十分钟。');
  const before = one.text;
  one.change('请先备份再升级，备份大约要十分钟。\n\n', '');
  assert.equal(one.says(), null);
  assert.deepEqual(one.tracker.settle(one.text), []);
  one.become(before, true);
  one.tracker.settle(one.text);
  assert.equal(one.says(), '请先备份再升级，备份大约要十分钟。');
});

test('剪切到别处：跟过去', () => {
  const one = start('请先备份再升级，备份大约要十分钟。');
  one.change('请先备份再升级，备份大约要十分钟。\n\n', '');
  one.tracker.settle(one.text);
  one.change('同事。\n', '同事。\n\n请先备份再升级，备份大约要十分钟。\n');
  one.tracker.settle(one.text);
  assert.equal(one.says(), '请先备份再升级，备份大约要十分钟。');
});

test('同样的话有两处，删掉批注的那处：脱锚，不挂到另一处', () => {
  const line = '改完记得通知所有值班的同事。';
  const doc = `第一章\n\n${line}\n\n中间隔着别的内容，说的是另一件事。\n\n第二章\n\n${line}\n\n结尾。\n`;
  const one = start(line, doc);
  one.become(doc.replace(`${line}\n\n`, ''), true, [{ oldStart: doc.indexOf(line), oldEnd: doc.indexOf(line) + line.length + 2, newStart: doc.indexOf(line), newEnd: doc.indexOf(line) }]);
  assert.equal(one.says(), null);
  one.tracker.settle(one.text);
  assert.equal(one.says(), null);
  one.change('第一章', '第一章（旧）');
  one.tracker.settle(one.text);
  assert.equal(one.says(), null);
});

test('删掉那一段，挨着的又补了半句（助手整份重写；人选中两段换成一段）：当场就脱开，什么都不存，回来了再认上', () => {
  const quote = '请先备份再升级，备份大约要十分钟。';
  const near = '这次更新修好了登录页的错位，还加了导出按钮。';
  for (const byPerson of [false, true]) {
    const one = start(quote);
    if (byPerson) one.change(`${near}\n\n${quote}`, near.replace('。', '，记得先看一遍。'));
    else one.become(DOC.replace(`${near}\n\n${quote}`, near.replace('。', '，记得先看一遍。')), false);
    assert.equal(one.says(), null);
    assert.deepEqual(one.tracker.settle(one.text), []);
    one.become(DOC, false);
    assert.deepEqual(one.tracker.settle(one.text), []);
    assert.equal(one.says(), quote);
  }
});

test('删掉那一段，隔壁有长得像的一句、照着抄出来的一行：都不挂过去，恢复以后也不把隔壁那处存进账', () => {
  const like = ['十个人以内，共用一份账单，随时能退。', '五个人以内，共用一份账单，随时能退。'];
  const row = (name) => `| ${name} | 每人每月 30 元 | 按年付款，随时能退，开正式发票 |`;
  for (const [quote, mine, other, doc] of [
    [like[0], like[0], like[1], `# 价钱\n\n${like[0]}\n\n${like[1]}\n`],
    // 批注写下时只有这一行，另一行是后来抄的。
    ['每人每月 30 元', row('团队版'), row('企业版'), `| 名字 | 价钱 | 说明 |\n| --- | --- | --- |\n${row('团队版')}\n`],
  ]) for (const byPerson of [false, true]) {
    const one = start(quote, doc);
    if (!doc.includes(other)) one.become(`${doc}${other}\n`, true);
    one.tracker.settle(one.text);
    const whole = one.text;
    one.change(`${mine}\n`, '', byPerson);
    one.tracker.settle(one.text);
    assert.equal(one.says(), null);
    one.change(other, `${other}\n\n又一段。`, true);
    assert.deepEqual(one.tracker.settle(one.text), []);
    assert.equal(one.says(), null);
    one.become(whole, false);
    assert.deepEqual(one.tracker.settle(one.text), []);
    assert.equal(one.tracker.at('a').from, whole.indexOf(quote));
  }
});

test('表格两行同一格的字一样，删了批注那一行以后重新打开这一页：不指着另一行', () => {
  const row = (name) => `| ${name} | 每人每月 30 元 | 按年付款，随时能退，开正式发票 |\n`;
  const head = '| 名字 | 价钱 | 说明 |\n| --- | --- | --- |\n';
  const { anchor } = start('每人每月 30 元', head + row('团队版') + row('企业版'));
  const text = head + row('企业版');
  const tracker = createTracker(tools);
  tracker.hold([{ id: 'a', anchor }], text);
  assert.equal(tracker.at('a'), null);
  assert.deepEqual(tracker.settle(text), []);
});

test('别人删掉那一句，挨着的一句开头是同样的字：不指着隔壁那几个字，也不存；人自己打字照旧', () => {
  const doc = '# 发布\n\n可以发布了。可以发布了吗。\n';
  for (const after of ['# 发布\n\n可以发布了吗。\n', '# 发布\n\n可以发布了吗。再等等。\n']) {
    const one = start('可以发布了', doc);
    one.become(after, false);
    assert.equal(one.says(), null);
    assert.deepEqual(one.tracker.settle(one.text), []);
    assert.equal(one.says(), null);
    one.become(doc, false);
    assert.deepEqual(one.tracker.settle(one.text), []);
    assert.equal(one.tracker.at('a').from, doc.indexOf('可以发布了'), '恢复后回到原处');
  }
  // 批注写下以后才添的隔壁那句（账上不知道有两处）、前面一长段没变：一样说没了。
  const long = '# 发布\n\n先把改动过一遍，再跑一遍检查，确认日志里没有报错，然后告诉值班的同事。';
  const early = start('可以发布了', `${long}可以发布了。\n`);
  early.become(`${long}可以发布了。可以发布了吗。\n`, false, [{ oldStart: early.text.length - 1, oldEnd: early.text.length - 1, newStart: early.text.length - 1, newEnd: early.text.length + 6 }]);
  early.tracker.settle(early.text);
  early.become(`${long}可以发布了吗。\n`, false);
  assert.equal(early.says(), null);
  assert.deepEqual(early.tracker.settle(early.text), []);
  assert.equal(early.says(), null);
  // 紧挨着引文添字、改字：不是删掉，照旧指着原来那几个字。
  for (const byPerson of [true, false]) {
    const one = start('可以发布了', doc);
    one.become(doc.replace('可以发布了。', '现在可以发布了！'), byPerson);
    assert.equal(one.says(), '可以发布了');
    one.tracker.settle(one.text);
    assert.equal(one.says(), '可以发布了');
  }
});

test('别人把那一句原样挪了地方：指着挪过去的那句，停下来也不丢，旧锚认不出了就存一次', () => {
  const [one, other] = ['会议纪要当天发出来。', '服务器每周重启一次。'];
  for (const [doc, after] of [[`${one}${other}\n`, `${other}${one}\n`], [`- 图片放好\n- ${one}\n- ${other}\n- 先看首页\n`, `- 图片放好\n- ${other}\n- ${one}\n`]]) {
    for (const quote of ['会议纪要当天发出来', '服务器每周重启一次']) {
      const page = start(quote, doc);
      page.become(after, false);
      assert.equal(page.says(), quote);
      for (const { to } of page.tracker.settle(page.text)) assert.equal(tools.locate(after, to)?.from, after.indexOf(quote));
      assert.equal(page.says(), quote);
      assert.deepEqual(page.tracker.certain('a', page.text), range(after, quote));
    }
  }
});

test('开着页时说的那句被改写过，再恢复那一版（别处也一起变了）：指回原句，不用重新打开', () => {
  const [quote, head] = ['会议纪要当天发出来', '# 说明\n\n'];
  const doc = `${head}先看首页。\n\n${quote}。\n\n有人请假要提前两天说。\n\n检查完再发。\n`;
  const page = start(quote, doc);
  page.change(quote, '出差的票由行政统一订');
  const [{ to }] = page.tracker.settle(page.text);
  page.tracker.hold([{ id: 'a', anchor: to }], page.text);
  page.become(`${head}先看首页。\n\n库存低于五十件时要提醒采购。\n\n出差的票由行政统一订。\n\n检查完再发。\n`, false);
  page.tracker.settle(page.text);
  assert.equal(page.says(), '出差的票由行政统一订');
  page.become(doc, false);
  assert.equal(page.says(), quote);
  page.tracker.settle(page.text);
  assert.equal(page.says(), quote);
});

test('助手改到引文上：先跟着，核对时认得出就留、认不出就脱锚，都不由这边存', () => {
  const near = start('备份大约要十分钟');
  near.become(near.text.replace('十分钟', '二十分钟'), false);
  near.tracker.settle(near.text);
  assert.equal(near.says(), '备份大约要二十分钟');

  const far = start('导出按钮');
  far.become(far.text.replace('这次更新修好了登录页的错位，还加了导出按钮。', '本版只修问题，没有新功能。'), false);
  assert.deepEqual(far.tracker.settle(far.text), []);
  assert.equal(far.says(), null);
});

test('助手把锚也挪好了：以新锚为准；锚比字先到时不闪', () => {
  const one = start('还加了导出按钮');
  const next = one.text.replace('还加了导出按钮', '另外可以整批导出');
  const anchor = tools.anchor(next, range(next, '另外可以整批导出'));
  one.tracker.hold([{ id: 'a', anchor }], one.text);
  assert.equal(one.says(), '还加了导出按钮');
  one.become(next, false);
  one.tracker.settle(one.text);
  assert.equal(one.says(), '另外可以整批导出');
});

test('人和助手都改了同一句：跟着人的字走，存下新锚', () => {
  const one = start('请先备份再升级');
  one.change('请先备份', '升级前务必完整备份一次');
  one.become(one.text.replace('再升级', '，然后再升级'), false);
  const moves = one.tracker.settle(one.text);
  assert.equal(moves.length, 1);
  assert.match(tools.quote(moves[0].to), /^升级前务必完整备份一次/);
});

test('打开时就认不准的，猜到的位置不存', () => {
  const doc = DOC;
  const anchor = tools.anchor(doc, range(doc, '这次更新修好了登录页的错位，还加了导出按钮。\n\n请先备份再升级，备份大约要十分钟。'));
  const now = `# 完全换过的开头\n\n别的话。\n\n这次更新修好了登陆页的错位，还加上了导出按钮。\n\n请先备份再升级，备份大约要十分钟。\n\n新的结尾，和以前不同。\n`;
  const tracker = createTracker(tools);
  tracker.hold([{ id: 'a', anchor }], now);
  const at = tracker.at('a');
  assert.ok(at);
  tracker.moved([{ oldStart: 0, oldEnd: 0, newStart: 0, newEnd: 1 }], true, () => `x${now}`);
  assert.deepEqual(tracker.settle(`x${now}`), []);
});

test('引的本来就是空白：旁边改了字不算没了，和模块那边判得一样', () => {
  const one = start('\n\n这次');
  one.change('这次', '');
  assert.equal(one.says(), null, '字没了只剩空行，脱锚');
  const doc = '第一行\n\n\n第二行\n';
  const two = start('\n\n\n', doc);
  two.change('\n\n\n', '\n\n');
  assert.equal(two.says(), '\n\n');
  const moved = follow(JSON.parse(two.anchor), doc, two.text);
  assert.equal(moved?.anchor.quote, '\n\n');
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

test('引文那一行变了，新写出来的几行里都有同样的话：说不准就脱开，不指到别的句子上', () => {
  const before = '1 遇到问题找值班（八）的人。\n1 遇到问题找值班（一）的人。\n\n2 遇到问题找值班 （十一） 的人。\n\n-（二）到问题\n找值班的人。\n\n> -（七）再看（六）一遍（三）说明。 ab\n\n5 备份大约（九）要十分钟。再看一遍说明。\n';
  const after = '1 遇到问题找值班的人。\n\n2 遇到问题找值班的人。\n\n- 3 遇到问题找值班的人。\n\n> - 4 再看一遍说明。\n\n5 备份大约要十分钟。再看一遍说明。\n';
  const said = rewritten(before, '2 遇到问题找值班 （十一） 的人。', '的人。', after);
  assert.ok(said === null || said === '2 遇到问题找值班的人。', `指到了「${said}」`);
});

test('引文那一行夹着的几个字一起没了：它还是最像的那一行，不因为截的那一段错开了就脱开', () => {
  const row = '§2 备份大约要十分钟😀。Check⟨p6⟩the l⟨p5⟩og first.';
  const whole = '§2 备份大约要十分钟😀。Check the log first.';
  const after = `- §1 Check the log first.备份大约要十分钟😀。\n\n${whole}\n\n§3 再看一遍说明。\n\n1. §4 Check the log first.\n`;
  const before = after.replace(whole, `新的一行。\n${row}\n`).replace('§4 Check the', '§4 Check⟨p4⟩ the');
  assert.equal(rewritten(before, row, 't.', after), whole);
});
