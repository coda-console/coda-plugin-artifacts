// 文字片段的锚（plugin/lib/text/anchor.mjs）：建、重新定位（精确 → 前后文 → 模糊）、拿不准就脱锚、跟着改动移动。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { follow, isAnchor, locate, makeAnchor, realign, touches } from '../plugin/lib/text/anchor.mjs';
import { textHunks } from '../plugin/lib/text/diff.mjs';
import { random } from './support/random.mjs';

const DOC = [
  '# 方案',
  '',
  '## 现状',
  '我们现在用整份覆盖的办法保存文档，两个人一起改时会互相盖掉。',
  '',
  '- 第一项：梳理接口',
  '- 第二项：补齐测试',
  '',
  '## 做法',
  '保存之前先核对读到的版本，对不上就合并之后再交一次。',
  '',
].join('\n');
const anchorOn = (text, quote, from = 0) => {
  const start = text.indexOf(quote, from);
  assert.ok(start >= 0, `文本里有「${quote}」`);
  return makeAnchor(text, start, start + quote.length);
};
const quoteAt = (text, found) => (found ? text.slice(found.start, found.end) : null);

test('精确：没动、前面插了很多行、整段挪到别处', () => {
  const anchor = anchorOn(DOC, '两个人一起改时会互相盖掉');
  assert.deepEqual(locate(DOC, anchor), { start: DOC.indexOf('两个人'), end: DOC.indexOf('两个人') + 12, how: 'exact' });
  for (const text of [`开头新加一段。\n\n${DOC}`, `${DOC.replace('两个人一起改时会互相盖掉', '')}两个人一起改时会互相盖掉\n`]) {
    assert.equal(quoteAt(text, locate(text, anchor)), '两个人一起改时会互相盖掉');
  }
});

test('前后文：同样的字出现多次时认前后文；完全相同的重复段落取离原位置最近的', () => {
  const text = '甲方负责交付。\n乙方负责交付。\n丙方负责交付。\n';
  const second = anchorOn(text, '负责交付', 8);
  assert.deepEqual([locate(text, second).start, locate(text, second).how], [text.indexOf('负责交付', 8), 'context']);
  const moved = `前言\n${text}`;
  assert.equal(locate(moved, second).start, moved.indexOf('乙方') + 2);
  const block = '模板段落：请在此填写。\n'.repeat(3);
  const third = anchorOn(block, '请在此填写', 24);
  assert.equal(locate(block, third).start, third.start);
});

test('引文被改过：前后文还在就认；挪了地方又改了几个字走模糊匹配', () => {
  const anchor = anchorOn(DOC, '整份覆盖的办法保存文档');
  const edited = DOC.replace('整份覆盖的办法保存文档', '整份写回的方式保存文件');
  assert.equal(quoteAt(edited, locate(edited, anchor)), '整份写回的方式保存文件');
  const long = anchorOn(DOC, '保存之前先核对读到的版本，对不上就合并之后再交一次');
  const gone = DOC.replace('保存之前先核对读到的版本，对不上就合并之后再交一次。\n', '');
  const elsewhere = `${gone}\n附：保存之前要核对读到的版本，对不上就合并以后再交一次。\n`;
  const found = locate(elsewhere, long);
  assert.equal(found.how, 'fuzzy');
  assert.equal(quoteAt(elsewhere, found), '保存之前要核对读到的版本，对不上就合并以后再交一次');
});

test('脱锚：引文删掉了、改得面目全非、只剩长得像的兄弟项、短引文换了地方——都不猜', () => {
  const sentence = anchorOn(DOC, '两个人一起改时会互相盖掉');
  assert.equal(locate(DOC.replace('两个人一起改时会互相盖掉', ''), sentence), null);
  assert.equal(locate('完全不相干的一份文字。\n', sentence), null);
  const item = anchorOn(DOC, '第一项：梳理接口');
  assert.equal(locate(DOC.replace('- 第一项：梳理接口\n', ''), item), null, '「第二项」还在，不能认过去');
  // 引文那一行删了，隔壁行有同样的字和同样的后文：删完它还正好落在原来的位置上。
  const parties = '甲方负责交付。\n乙方负责交付。\n丙方负责交付。\n';
  const second = anchorOn(parties, '负责交付', 8);
  assert.equal(locate(parties.replace('乙方负责交付。\n', ''), second), null);
  const word = anchorOn(DOC, '版本');
  assert.equal(locate('这里说的是另一个版本。\n', word), null, '短引文前后文全对不上');
  assert.equal(locate('', sentence), null);
});

test('跟着改动移动：改写整句时锚跟到新文字上；前后插字不算进来；删光了回答 null；挪走的找回来', () => {
  const anchor = anchorOn(DOC, '两个人一起改时会互相盖掉');
  const rewritten = DOC.replace('两个人一起改时会互相盖掉', '多人同时编辑容易丢字');
  const moved = follow(anchor, DOC, rewritten);
  assert.equal(quoteAt(rewritten, moved), '多人同时编辑容易丢字');
  assert.equal(moved.anchor.quote, '多人同时编辑容易丢字');
  assert.equal(quoteAt(rewritten, locate(rewritten, moved.anchor)), '多人同时编辑容易丢字');
  const padded = DOC.replace('两个人一起改时会互相盖掉', '有时两个人一起改时会互相盖掉字');
  assert.equal(quoteAt(padded, follow(anchor, DOC, padded)), '两个人一起改时会互相盖掉');
  assert.equal(follow(anchor, DOC, DOC.replace('两个人一起改时会互相盖掉', '')), null);
  const carried = `${DOC.replace('两个人一起改时会互相盖掉', '')}两个人一起改时会互相盖掉\n`;
  assert.equal(quoteAt(carried, follow(anchor, DOC, carried)), '两个人一起改时会互相盖掉');
  assert.equal(follow(anchor, '别的文字', DOC), null, '改之前就定不了位');
  // 引文连着换行一起选的，字删光只剩那个换行，也是没了。
  const whole = anchorOn(DOC, '- 第一项：梳理接口\n');
  assert.equal(follow(whole, DOC, DOC.replace('- 第一项：梳理接口', '')), null, '不挂在空行上');
  // 引文本来就只是换行的（人那样选的），删掉了也是回答 null，不出错。
  const blank = makeAnchor('甲\n\n乙\n', 1, 3);
  assert.equal(follow(blank, '甲\n\n乙\n', '甲乙\n'), null);
});

test('碰没碰到：改在引文里、跨过它的算，紧挨着它前后插字不算', () => {
  const span = { start: DOC.indexOf('梳理接口'), end: DOC.indexOf('梳理接口') + 4 };
  const hit = (from, to) => touches(textHunks(DOC, DOC.replace(from, to)), span);
  assert.equal(hit('梳理接口', '整理接口'), true);
  assert.equal(hit('- 第一项：梳理接口\n- 第二项', '- 第二项'), true);
  assert.equal(hit('梳理接口', '梳理接口和字段'), false);
  assert.equal(hit('第一项', '第 1 项'), false);
  assert.equal(hit('补齐测试', '补齐用例'), false);
});

test('很长的引文只存两头，仍然定得到；存下来的锚放得进批注的 location（4096 字）', () => {
  const body = Array.from({ length: 200 }, (_, i) => `第 ${i} 句话的内容各不相同。`).join('');
  const text = `前面。\n${body}\n后面。\n`;
  const anchor = makeAnchor(text, 4, 4 + body.length);
  assert.equal(isAnchor(anchor), true);
  assert.deepEqual([anchor.length, anchor.quote.length < 600, typeof anchor.tail], [body.length, true, 'string']);
  assert.deepEqual(locate(`更前面。\n${text}`, anchor), { start: 9, end: 9 + body.length, how: 'exact' });
  const edited = text.replace('第 3 句话的内容各不相同。', '第 3 句改短了。');
  assert.equal(quoteAt(edited, locate(edited, anchor)), body.replace('第 3 句话的内容各不相同。', '第 3 句改短了。'));
  const controls = '\u0001\n"\\'.repeat(2000);
  assert.ok(JSON.stringify({ text: makeAnchor(controls, 0, controls.length) }).length <= 4096);
  const emoji = '😀'.repeat(100);
  const half = makeAnchor(emoji, 81, 83);
  assert.ok([half.quote, half.prefix, half.suffix].every((part) => part.isWellFormed()), '不带半个代理对');
});

test('随机：引文没被碰到时，跟着改动移动后引文一字不变', () => {
  const r = random(6);
  const words = ['甲', '乙', '丙', '丁', ' ', '，', '\n', 'word', '😀'];
  const some = (n) => Array.from({ length: n }, () => r.pick(words)).join('');
  for (let round = 0; round < 800; round += 1) {
    const head = some(r.int(30));
    const quote = `引${round}${some(1 + r.int(8))}末`;
    const tail = some(r.int(30));
    const before = head + quote + tail;
    const anchor = makeAnchor(before, head.length, head.length + quote.length);
    const after = head.slice(0, head.length - Math.min(head.length, r.int(4))) + some(r.int(4)) + quote + some(r.int(4)) + tail.slice(r.int(4));
    const moved = follow(anchor, before, after);
    assert.ok(moved && after.slice(moved.start, moved.end).includes(quote), JSON.stringify({ round, before, after, quote, moved }));
  }
});

test('这些纯函数不引 node: 模块（视图里也要能用）', async () => {
  for (const name of ['diff', 'merge', 'edits', 'anchor', 'fate', 'fuzzy']) {
    const source = await readFile(new URL(`../plugin/lib/text/${name}.mjs`, import.meta.url), 'utf8');
    for (const [, from] of source.matchAll(/from '([^']+)'/g)) assert.match(from, /^\.\/[a-z]+\.mjs$/, name);
  }
});

test('紧挨着文首、文末的引文：前后文虽短也算对得上，不输给别处同样的一句', () => {
  const doc = '再看一遍说明。\n第二行说别的事情。\n前面有一段长长的话，然后再看一遍说明。\n第二行说别的事情。\n';
  const anchor = makeAnchor(doc, 2, 4);
  assert.equal(locate(doc, anchor).start, 2);
});

test('引文别处还有一样的：原处的没了就脱锚，不挂到另一句上；搬走的、两边都还认得的照样认', () => {
  const doc = '- 甲组：发布前先备份。\n- 乙组：发布前先备份。\n';
  const second = doc.lastIndexOf('先备份');
  const anchor = makeAnchor(doc, second, second + 3);
  assert.equal(anchor.twins, 1);
  assert.equal(makeAnchor(doc, 2, 4).twins, undefined, '只有一处的不带');
  assert.equal(locate(doc, anchor).start, second);
  assert.equal(locate('- 甲组：发布前先备份。\n', anchor), null);
  // 甲组那句删了，乙组的还在原处。
  const [one, two] = ['- 甲组负责登录页，发布前先备份。\n', '- 乙组负责导出和打印这两块，发布前先备份。\n'];
  const long = makeAnchor(one + two, (one + two).lastIndexOf('先备份'), (one + two).lastIndexOf('先备份') + 3);
  assert.equal(locate(two, long)?.start, two.indexOf('先备份'));
  assert.equal(locate(one, long), null);
});

test('整份换过、重复的句子对错了行：照前后文认回来；说不清时信改动换算出来的', () => {
  const doc = '- 一：请看说明书。\n- 二：请看说明书。\n- 三：请看说明书。\n';
  const at = (text, n) => text.indexOf('说明书', text.indexOf(n));
  const anchor = makeAnchor(doc, at(doc, '三'), at(doc, '三') + 3);
  // 换算到了第一行上，第三行还原样在。
  assert.equal(locate(doc, anchor, { start: at(doc, '一'), end: at(doc, '一') + 3 }).start, at(doc, '三'));
  // 第三行前面插了字：别处只多像一点，仍信换算出来的。
  const next = doc.replace('三：请看', '三：请«新»看');
  assert.equal(locate(next, anchor, { start: at(next, '三'), end: at(next, '三') + 3 }).start, at(next, '三'));
});

test('原处换了别的字、引文那一行整个挪走：跟着那一行走', () => {
  const before = '第一行。\n- 五：备份要十分钟。\n第三行。\n';
  const after = '- 五：备份要十分钟。\n第一行。\n- 新写的一行话。\n第三行。\n';
  const quote = '备份要十分钟';
  const moved = follow(makeAnchor(before, before.indexOf(quote), before.indexOf(quote) + quote.length), before, after);
  assert.equal(quoteAt(after, moved), quote);
});

test('建锚时别处就有同样的话，原处紧挨着的字被改了：另一句两边只碰巧对上几个字，不认过去', () => {
  const before = '1. 再看一遍说明。\n2. 遇到问题找值班的人。Check the log first.\n- 3 再看一遍说明。Check the log first.\n';
  const from = before.indexOf('he log ');
  const anchor = makeAnchor(before, from, from + 'he log '.length);
  assert.equal(anchor.twins, 1);
  const after = before.replace('Check the log first.', 'Check （新）he log first.\n新加的一行 Check the log first.（加）').replace('说明。Check', '说明。（改）Check');
  assert.equal(locate(after, anchor), null);
  // 新插的那一行后面原样接着老的下文：只有一边对得上，也不认。
  assert.equal(locate(after.replace('（加）', ''), anchor), null);
  // 只改了前面、后面还是一长截原样的，照样认得出原处。
  const near = before.replace('Check the log first.\n- 3', 'Check （新）he log first.\n- 3');
  assert.equal(locate(near, anchor)?.start, near.indexOf('he log '));
});

test('建锚时别处就有同样的话，引着的那行整个删了：剩下的一字不差、只有后文碰巧像，模糊匹配也不认', () => {
  const before = '- 1 再看一遍说明。\n\n2 备份大约要十分钟😀。\n\n- 3 备份大约要十分钟😀。\n\n- 4 发布前先备份。\n';
  const quote = '备份大约要十分钟';
  const anchor = makeAnchor(before, before.indexOf(quote), before.indexOf(quote) + quote.length);
  assert.equal(anchor.twins, 1);
  assert.equal(locate(before.replace('2 备份大约要十分钟😀。\n\n', ''), anchor), null);
});

test('建锚时别处就有同样的话，引着的那句挪了地方、说不准是哪句：回答拿不准，不退而挂到改过几个字的另一句上', () => {
  const before = '1. §1 Check the log first.\n\n> - §2 Check the log first.\n\n- §3 再看一遍说明。\n';
  const anchor = makeAnchor(before, before.indexOf(' log fir'), before.indexOf(' log fir') + ' log fir'.length);
  assert.equal(anchor.twins, 1);
  const after = '> - §2 Check the log first.Check the log f.\n«e1»1. §1 Check the log first.\n\n\n- §3 再看一遍说明。\n';
  const found = locate(after, anchor);
  assert.ok(found === null || after.slice(found.start, found.end) === ' log fir', JSON.stringify(found));
});

// 同样的话很多处：第 n 处（从 0 数）的起点。
const nth = (text, needle, n) => {
  let at = -1;
  for (let i = 0; i <= n; i += 1) at = text.indexOf(needle, at + 1);
  return at;
};

test('对错行的核对：引文超过 50 处、原来那一处排在后面，首末两处所在的行相同——不抛错，也不挂到第一处上', () => {
  const same = '开头 看说明。';
  const rows = [same, ...Array.from({ length: 49 }, (_, i) => `第 ${i + 2} 条 看说明。`), same];
  const before = rows.join('\n');
  const after = [...rows.slice(0, -1), `改过的${same}`].join('\n');
  const quote = '看说明';
  const was = { start: before.lastIndexOf(quote), end: before.lastIndexOf(quote) + quote.length };
  const now = { start: after.lastIndexOf(quote), end: after.lastIndexOf(quote) + quote.length };
  assert.deepEqual(realign(before, after, was, now), now);
});

test('对错行的核对：一字不差的行超过 50 处，按第几处认；新写出来的像样的行在很后面也看得到', () => {
  const quote = '看说明';
  const before = Array.from({ length: 80 }, () => '- 请看说明。').join('\n');
  const at = (text, n) => ({ start: nth(text, quote, n), end: nth(text, quote, n) + quote.length });
  // 前面插了一行不一样的话，换算到了它上面：认回原来第 71 行。
  const after = before.split('\n').toSpliced(3, 0, '插进来的一行也请看说明。').join('\n');
  assert.deepEqual(realign(before, after, at(before, 70), at(after, 3)), at(after, 71));
  // 原来的行被改了，而第 50 处之后有一行新写出来、更像原来的：说不准。
  const rows = [...Array.from({ length: 60 }, (_, i) => `第 ${i} 条 看说明。`), '- 甲组发布前请看说明，再动手。'];
  const old = rows.join('\n');
  const rewritten = [...rows.slice(0, -1), '- 看说明。', '- 甲组发布前请看说明，然后再动手。'].join('\n');
  const was = at(old, 60);
  assert.equal(realign(old, rewritten, was, at(rewritten, 60)), null);
});

test('对错行的核对：新写出来的不一样的行多到比不完，说不准', () => {
  const quote = '看说明';
  const before = '开头\n- 甲组发布前请看说明，再动手。\n结尾';
  const after = ['开头', '- 甲组发布前请看说明，然后动手。', ...Array.from({ length: 60 }, (_, i) => `${i} 看说明 ${'x'.repeat(i + 1)}`), '结尾'].join('\n');
  const at = (text) => ({ start: text.indexOf(quote), end: text.indexOf(quote) + quote.length });
  assert.equal(realign(before, after, at(before), at(after)), null);
  // 比得完、没有一行更像：就是换算到的那里。
  const few = after.split('\n').slice(0, 30).join('\n');
  assert.deepEqual(realign(before, few, at(before), at(few)), at(few));
});

test('一样的话超过 500 处：位置提示和记下的位置上那一处也在候选里，不认到第 500 处上', () => {
  const doc = Array.from({ length: 700 }, () => '- 待办：看说明。').join('\n');
  const quote = '看说明';
  const start = nth(doc, quote, 650);
  const anchor = makeAnchor(doc, start, start + quote.length);
  assert.equal(locate(doc, anchor).start, start);
  // 前面插了一行，记下的位置对不上了：按换算过来的位置认。
  const next = `插进来的一行。\n${doc}`;
  const moved = nth(next, quote, 650);
  assert.equal(locate(next, anchor, { start: moved, end: moved + quote.length }).start, moved);
});
