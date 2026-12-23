// 三方合并和差异（plugin/lib/text/merge.mjs、diff.mjs）：例子和固定种子的随机性质测试。
// 随机的「改动不重叠」用例里每一行、每个词都独一无二，差异的对齐没有歧义，才能事先算出应该得到什么；重复的行另用例子和不变式覆盖。
import assert from 'node:assert/strict';
import test from 'node:test';
import { diff, lines, mapEnd, mapStart, textHunks, tokens } from '../plugin/lib/text/diff.mjs';
import { merge3 } from '../plugin/lib/text/merge.mjs';
import { random } from './support/random.mjs';

const both = (base, mine, theirs, expected, message) => {
  for (const [a, b] of [[mine, theirs], [theirs, mine]]) assert.deepEqual(merge3(base, a, b), { text: expected, conflicts: [] }, message);
};

test('切分：行带着换行符，拼回去一字不差；词不拆代理对和组合表情，汉字一字一个', () => {
  for (const text of ['', '\n', '\n\n', 'a', 'a\n', 'a\r\nb\nc', '\uFEFF# 题\r\n\t尾空格  \r\n', '一行\r单独的回车\n']) {
    assert.equal(lines(text).join(''), text);
    assert.equal(tokens(text).join(''), text);
  }
  assert.deepEqual(tokens('看 the_cat 2 次👨‍👩‍👧é。\r\n'), ['看', ' ', 'the_cat', ' ', '2', ' ', '次', '👨‍👩‍👧', 'é', '。', '\r\n']);
});

test('不重叠的改动两边都在：不同的行、挨着的行、同一行的不同词、中文同一行的两处、一边插一边删', () => {
  both('一\n二\n三\n', '壹\n二\n三\n', '一\n二\n叁\n', '壹\n二\n叁\n');
  both('a\nb\n', 'A\nb\n', 'a\nB\n', 'A\nB\n');
  both('the quick brown fox\n', 'the slow brown fox\n', 'the quick brown cat\n', 'the slow brown cat\n');
  both('我喜欢猫，也喜欢在家看书。\n', '我讨厌猫，也喜欢在家看书。\n', '我喜欢猫，也喜欢在家看剧。\n', '我讨厌猫，也喜欢在家看剧。\n');
  both('我喜欢猫和狗\n', '我喜欢鸟和狗\n', '我喜欢猫和鱼\n', '我喜欢鸟和鱼\n');
  both('a\nb\nc\n', 'a\nc\n', 'a\nb\nc\nd\n', 'a\nc\nd\n');
  both('a\nb\nc\n', 'x\na\nb\nc\n', 'a\nb\nC\n', 'x\na\nb\nC\n');
  both('表情 😀 和 👍\n', '表情 😄 和 👍\n', '表情 😀 和 👎\n', '表情 😄 和 👎\n');
});

test('换行符和末尾换行：CRLF、混用原样；一边删掉末尾换行、另一边在后面追加时两行不粘在一起', () => {
  both('a\r\nb\nc\r\n', 'A\r\nb\nc\r\n', 'a\r\nb\nC\r\n', 'A\r\nb\nC\r\n');
  both('a\nb\nc', 'a\nb\nc\nd', 'A\nb\nc', 'A\nb\nc\nd');
  both('a\r\nb\r\nc\r\n', 'a\r\nx', 'a\r\nb\r\nc\r\nd\r\n', 'a\r\nx\r\nd\r\n');
  both('', 'x\n', 'x\n', 'x\n', '两边打了一样的字，只要一份');
  both('\n\n\n', '\n\n\n尾', '头\n\n\n', '头\n\n\n尾');
});

test('真重叠才是冲突：两边的整段都在结果里（交换 mine、theirs 结果一样），conflicts 里各是哪边、在哪', () => {
  const base = '题\n今天天气很好。\n尾\n';
  const mine = '题\n今天天气不错。\n尾\n';
  const theirs = '题\n今天天气糟糕。\n尾\n';
  const merged = merge3(base, mine, theirs);
  assert.equal(merged.conflicts.length, 1);
  const [one] = merged.conflicts;
  assert.deepEqual([one.base, one.mine, one.theirs], ['今天天气很好。\n', '今天天气不错。\n', '今天天气糟糕。\n']);
  assert.equal(merged.text.slice(one.start, one.end), [one.mine, one.theirs].sort().join(''));
  assert.equal(merge3(base, theirs, mine).text, merged.text);
  assert.equal(merge3(base, mine, theirs, { conflict: 'theirs' }).text, theirs);
  assert.equal(merge3(base, mine, theirs, { conflict: 'mine' }).text, mine);
});

test('冲突：同一处插入不同的字、一边删一边改、两边在文件末尾各追加一段、改写整句时另一边改其中一个词', () => {
  const inserted = merge3('你好\n', '你们好\n', '你也好\n');
  assert.equal(inserted.conflicts.length, 1);
  assert.ok(inserted.text.includes('你们好') && inserted.text.includes('你也好'));
  const removed = merge3('a\nb\nc\n', 'a\nc\n', 'a\nB\nc\n');
  assert.deepEqual([removed.text, removed.conflicts.length], ['a\nB\nc\n', 1], '删和改冲突时改过的留着');
  const appended = merge3('a', 'a\n甲', 'a\n乙');
  assert.equal(appended.conflicts.length, 1);
  assert.ok(appended.text.includes('甲') && appended.text.includes('乙') && !appended.text.includes('甲乙') && !appended.text.includes('乙甲'));
  // 改写整句和改其中一个字不能掺在一起。
  const rewritten = merge3('这个方案的成本比较高\n', '整体开销偏大的问题需要解决\n', '这个方案的成本非常高\n');
  assert.equal(rewritten.conflicts.length, 1);
  assert.ok(rewritten.text.includes('整体开销偏大的问题需要解决') && rewritten.text.includes('这个方案的成本非常高'));
});

// ---- 随机性质（固定种子） ----

const WORDS = ['alpha', 'β', '中', '文', '😀', '👨‍👩‍👧', ' ', '  ', '\t', ',', '。', '-', '#'];
const EOLS = ['\n', '\n', '\r\n'];
// 重复很多的文本：空行、相同的行、长行。
function noisy(r) {
  const count = r.int(8);
  let text = '';
  for (let i = 0; i < count; i += 1) {
    const length = r.int(10) === 0 ? 300 : r.int(6);
    for (let j = 0; j < length; j += 1) text += r.pick(WORDS);
    text += r.pick(EOLS);
  }
  return r.int(3) === 0 ? text.replace(/\r?\n$/, '') : text;
}
function scramble(r, text) {
  const parts = tokens(text);
  for (let i = r.int(4); i >= 0; i -= 1) {
    const at = r.int(parts.length + 1);
    parts.splice(at, r.int(3), ...Array.from({ length: r.int(3) }, () => r.pick([...WORDS, ...EOLS])));
  }
  return parts.join('');
}

test('随机：只有一边改时结果就是那一边；交换两边结果一致；两边一样时就是它；从不抛错', () => {
  const r = random(1);
  for (let round = 0; round < 1500; round += 1) {
    const base = noisy(r);
    const mine = scramble(r, base);
    const theirs = r.int(5) === 0 ? noisy(r) : scramble(r, base);
    const context = JSON.stringify({ round, base, mine, theirs });
    assert.deepEqual(merge3(base, mine, base), { text: mine, conflicts: [] }, context);
    assert.deepEqual(merge3(base, base, theirs), { text: theirs, conflicts: [] }, context);
    assert.deepEqual(merge3(base, mine, mine), { text: mine, conflicts: [] }, context);
    const one = merge3(base, mine, theirs);
    const other = merge3(base, theirs, mine);
    assert.equal(one.text, other.text, context);
    assert.equal(one.conflicts.length, other.conflicts.length, context);
    for (const conflict of one.conflicts) {
      assert.ok(one.text.slice(conflict.start, conflict.end).includes(conflict.mine.replace(/\r?\n$/, '')), context);
      assert.ok(one.text.slice(conflict.start, conflict.end).includes(conflict.theirs.replace(/\r?\n$/, '')), context);
    }
  }
});

// 每一行、每个词都独一无二的文档：rows[i] 是一行的词。
function document(r) {
  let serial = 0;
  const word = () => `w${serial++}${r.pick(['', '中', '😀'])}`;
  const rows = Array.from({ length: 2 + r.int(10) }, () => Array.from({ length: 1 + r.int(6) }, word));
  return { rows, eol: r.pick(['\n', '\r\n']), final: r.int(2) === 0 };
}
const render = (rows, { eol, final }) => rows.map((row) => row.join(' ')).join(eol) + (final && rows.length > 0 ? eol : '');

test('随机：两边改不同的行（改词、删行、插行），结果里两边都在，一字不差', () => {
  const r = random(2);
  for (let round = 0; round < 1500; round += 1) {
    const { rows, ...shape } = document(r);
    // 每一行归一边（或谁都不改）；中间隔一行不动，改动段不会连到一起。末行不参与（它和末尾换行纠缠）。
    const owner = rows.map((_, i) => (i % 2 === 0 && i < rows.length - 1 ? r.pick(['mine', 'theirs', null]) : null));
    const actions = owner.map((side) => (side ? r.pick(['edit', 'delete', 'insert']) : null));
    const apply = (sides) => rows.flatMap((row, i) => {
      if (!sides.includes(owner[i])) return [row];
      const fresh = `${owner[i][0]}${i}`;
      if (actions[i] === 'delete') return [];
      if (actions[i] === 'insert') return [[`${fresh}新`], row];
      return [[...row.slice(0, -1), `${fresh}改`]];
    });
    const [base, mine, theirs, expected] = [apply([]), apply(['mine']), apply(['theirs']), apply(['mine', 'theirs'])].map((list) => render(list, shape));
    both(base, mine, theirs, expected, JSON.stringify({ round, base, mine, theirs }));
  }
});

test('随机：同一行里两边改不同的词（中间至少隔两个词），都在', () => {
  const r = random(3);
  for (let round = 0; round < 1500; round += 1) {
    const { rows, ...shape } = document(r);
    const row = r.int(rows.length);
    rows[row] = Array.from({ length: 8 }, (_, i) => `词${round}x${i}`);
    const change = (list, at, to) => list.map((words, i) => (i === row ? words.map((w, j) => (j === at ? to : w)) : words));
    const left = r.int(3);
    const right = 5 + r.int(3);
    const mine = render(change(rows, left, 'MINE'), shape);
    const theirs = render(change(rows, right, 'THEIRS'), shape);
    both(render(rows, shape), mine, theirs, render(change(change(rows, left, 'MINE'), right, 'THEIRS'), shape));
  }
});

test('差异：改动段能把旧文字变成新文字，位置映射单调；改动步数超上限（整份换掉几千行）也做得出', () => {
  const rebuild = (before, after, hunks) => {
    let out = '';
    let at = 0;
    for (const hunk of hunks) {
      out += before.slice(at, hunk.oldStart) + after.slice(hunk.newStart, hunk.newEnd);
      at = hunk.oldEnd;
    }
    return out + before.slice(at);
  };
  const r = random(4);
  for (let round = 0; round < 500; round += 1) {
    const before = noisy(r);
    const after = scramble(r, before);
    const hunks = textHunks(before, after);
    assert.equal(rebuild(before, after, hunks), after, JSON.stringify({ round, before, after }));
    let last = 0;
    for (let at = 0; at <= before.length; at += 1) {
      const now = mapStart(hunks, at);
      assert.ok(now >= last && mapEnd(hunks, at) <= after.length, JSON.stringify({ round, at, before, after }));
      last = now;
    }
  }
  const many = (tag) => Array.from({ length: 4000 }, (_, i) => `${tag}${i}\n`).join('') + '共同\n';
  assert.equal(rebuild(many('a'), many('b'), textHunks(many('a'), many('b'))), many('b'));
  const kept = lines(many('a')).map((line, i) => (i % 3 === 0 ? line : `改${line}`));
  assert.equal(diff(lines(many('a')), kept).length > 1000, true, '超过步数上限后按独有的行分段，不是整段换掉');
});

test('光标用 mapEnd 换算：别人正好插在光标处时光标留在前面；落在换掉的段里移到新段末尾（docs/plan-markdown.md 第 1 节）', () => {
  for (const [local, merged, caret, expected] of [
    ['第一段\n', '第一段\n助手追加的一段\n', 4, 4],
    ['第一段', '第一段\n\n助手追加的一段', 3, 3],
    ['前 甲乙 后', '前 丙丁戊 后', 3, 5],
    ['abc\ndef\n', '新行\nabc\ndef\n', 6, 9],
  ]) assert.equal(mapEnd(textHunks(local, merged), caret), expected, JSON.stringify({ local, merged }));
});
