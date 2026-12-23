// 文字片段的锚（plugin/lib/text/anchor.mjs）：建、重新定位（精确 → 前后文 → 模糊）、拿不准就脱锚、跟着改动移动。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { follow, isAnchor, locate, makeAnchor, touches } from '../plugin/lib/text/anchor.mjs';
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
  for (const name of ['diff', 'merge', 'edits', 'anchor', 'fuzzy']) {
    const source = await readFile(new URL(`../plugin/lib/text/${name}.mjs`, import.meta.url), 'utf8');
    for (const [, from] of source.matchAll(/from '([^']+)'/g)) assert.match(from, /^\.\/[a-z]+\.mjs$/, name);
  }
});
