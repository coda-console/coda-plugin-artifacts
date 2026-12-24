// 三方合并和差异（plugin/lib/text/merge.mjs、diff.mjs）：例子和固定种子的随机性质测试。
// 随机的「改动不重叠」用例里每一行、每个词都独一无二，差异的对齐没有歧义，才能事先算出应该得到什么；重复的行另用例子和不变式覆盖。
import assert from 'node:assert/strict';
import test from 'node:test';
import { diff, lineDiff, lines, mapEnd, mapStart, textHunks, tokens } from '../plugin/lib/text/diff.mjs';
import { merge3, mergeInto } from '../plugin/lib/text/merge.mjs';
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

test('切词：整段都是常用字时不问 Intl.Segmenter，切出来的和问了的一样', () => {
  // 后面带一个表情就得问；切出来的除了它，应当一样。
  const same = (text) => assert.deepEqual([...tokens(text), '😀'], tokens(`${text}😀`), JSON.stringify(text));
  const marks = ['\n', '\r', '\t', '〆', '〇', '々', '〡', '０', 'Ａ', '｡', '\u0301', '\u200d', 'é', 'か', '한'];
  const chars = [...Array.from({ length: 0x5f }, (_, n) => String.fromCharCode(0x20 + n)), ...'、。《》「」『』【】〜！，：；？（）～甲一鿿', ...marks];
  for (const one of chars) for (const two of chars) same(`${one}${two}${one}`);
  same('宽度 40px，a_b1  c。\n\n第二行 -5%\n');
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

const applied = (text, changes) => [...changes].reverse().reduce((now, { from, to, insert }) => now.slice(0, from) + insert + now.slice(to), text);

test('照着我的那份要做的改动是确切的：我刚打的字和别人写进来的一样时，只加别人的，不动我的', () => {
  // 我在末尾打了「。」，别人在前面插进一句也带「。」的话。
  const base = '甲乙\n';
  const { text, changes } = mergeInto(base, '甲乙。\n', '别人的话。\n甲乙\n');
  assert.equal(text, '别人的话。\n甲乙。\n');
  assert.deepEqual(changes, [{ from: 0, to: 0, insert: '别人的话。\n' }]);
  // 冲突处两份都在：我的那份原地不动，只插进对方那份。
  const clash = mergeInto('周五发布。\n', '周六发布。\n', '下周二发布。\n');
  assert.equal(clash.conflicts.length, 1);
  assert.ok(clash.changes.every((one) => one.from === one.to), JSON.stringify(clash.changes));
  assert.equal(applied('周六发布。\n', clash.changes), clash.text);
});

test('随机：照着做完正好是合并的结果，改动从前到后、不重叠', () => {
  const r = random(11);
  for (let round = 0; round < 600; round += 1) {
    const base = noisy(r);
    const [mine, theirs] = [scramble(r, base), scramble(r, base)];
    for (const conflict of ['both', 'mine', 'theirs']) {
      const { text, changes } = mergeInto(base, mine, theirs, { conflict });
      assert.equal(applied(mine, changes), text, JSON.stringify({ round, base, mine, theirs, conflict }));
      for (let i = 1; i < changes.length; i += 1) assert.ok(changes[i - 1].to <= changes[i].from);
    }
  }
});

test('空行不当对齐的地方：删掉一个空行、又改了后面几段，各段仍对着原来那一段', () => {
  const base = lines('第一段的话。\n\n\n第二段说的事。\n\n第三段讲别的。\n');
  const next = lines('第一段的话。\n\n第二段说的事，改了。\n\n第三段讲别的，我改的。\n');
  const pairs = lineDiff(base, next).map((hunk) => [base.slice(hunk.as, hunk.ae).join('').trim(), next.slice(hunk.bs, hunk.be).join('').trim()]);
  assert.deepEqual(pairs, [['第二段说的事。', '第二段说的事，改了。'], ['第三段讲别的。', '第三段讲别的，我改的。']]);
  // 两边都改了第三段：标成冲突，不是悄悄留下两份。
  const { conflicts } = merge3(base.join(''), next.join(''), base.join('').replace('第三段讲别的。', '第三段讲别的，别人改的。'));
  assert.equal(conflicts.length, 1);
});

test('换掉的一段两头一样的字不算改；不停在表情中间', () => {
  assert.deepEqual(textHunks('Check the log first\n', 'Check the long first\n'), [{ oldStart: 12, oldEnd: 12, newStart: 12, newEnd: 13 }]);
  const [before, after] = ['甲😀乙', '甲😁乙'];
  for (const hunk of textHunks(before, after)) assert.ok(before.slice(hunk.oldStart, hunk.oldEnd).isWellFormed() && after.slice(hunk.newStart, hunk.newEnd).isWellFormed());
});

test('列表里删掉一条、又改了下一条：删的是那一整行，不跨到下一行的「- 」上', () => {
  const [before, after] = ['- 甲条。\n- 乙条。\n- 丙条。\n', '- 乙条，改。\n- 丙条。\n'];
  assert.deepEqual(textHunks(before, after)[0], { oldStart: 0, oldEnd: 6, newStart: 0, newEnd: 0 });
  assert.deepEqual(textHunks(after, before)[0], { oldStart: 0, oldEnd: 0, newStart: 0, newEnd: 6 });
});

test('一边删一节、前面插一段，另一边在中间那段末尾打字：字留在那一段，不并到新插的段上', async () => {
  const { merge3 } = await import('../plugin/lib/text/merge.mjs');
  const base = '段1：甲。\n\n段2：乙。\n\n段3：丙。\n\n段4：丁。\n';
  const theirs = '段1：甲。\n\n新段：插进来的。\n\n段2：乙。\n\n段4：丁。\n';
  const mine = base.replace('段2：乙。', '段2：乙。打的字。');
  const wanted = '段1：甲。\n\n新段：插进来的。\n\n段2：乙。打的字。\n\n段4：丁。\n';
  for (const [a, b] of [[mine, theirs], [theirs, mine]]) assert.deepEqual(merge3(base, a, b), { text: wanted, conflicts: [] });
});

// 文件里有单独的 \r（编辑器里也是一行）时，拼起来的地方不能凑出一个 \r\n，把两行并成一行。
test('两边各删掉一半，剩下单独的 \\r 和 \\n 挨到一起：不并成一个换行', () => {
  assert.deepEqual(merge3('a\rb。X\nc\n', 'a\rX\nc\n', 'a\rb。\nc\n'), { text: 'a\r\rc\n', conflicts: [] });
  assert.deepEqual(merge3('a\rb。X\n\nc\n', 'a\rX\n\nc\n', 'a\rb。\n\nc\n'), { text: 'a\r\r\rc\n', conflicts: [] });
});

test('随机：三种换行混着，合出来的 \\r\\n 不比两边原有的多，改动记录套得回去', () => {
  const r = random(9);
  const pieces = ['a', '。', 'b', '\r', '\n', '\r\n', '\r', '\n'];
  const edited = (parts) => {
    const next = [...parts];
    for (let n = r.int(3); n >= 0; n -= 1) next.splice(r.int(next.length + 1), r.int(3), ...(r.int(3) === 0 ? [r.pick(['x', '。'])] : []));
    return next;
  };
  const sound = (parts) => parts.every((part, i) => part !== '\n' || parts[i - 1] !== '\r');
  // 编号的 CRLF：每个都换成认得出的写法比不了，数个数就够：合并只会留下底稿、两边有的。
  const crlf = (text) => text.split('\r\n').length - 1;
  let seen = 0;
  for (let round = 0; round < 6000; round += 1) {
    const base = Array.from({ length: 3 + r.int(9) }, () => r.pick(pieces));
    const [mine, theirs] = [edited(base), edited(base)];
    if (![base, mine, theirs].every(sound)) continue;
    const [b, m, t] = [base, mine, theirs].map((parts) => parts.join(''));
    if (crlf(b) + crlf(m) + crlf(t) > 0) continue;
    seen += 1;
    const { text, changes } = mergeInto(b, m, t);
    const context = JSON.stringify({ round, b, m, t, text });
    assert.equal(crlf(text), 0, context);
    assert.equal(changes.toReversed().reduce((now, { from, to, insert }) => now.slice(0, from) + insert + now.slice(to), m), text, context);
  }
  assert.ok(seen > 300, `${seen}`);
});
