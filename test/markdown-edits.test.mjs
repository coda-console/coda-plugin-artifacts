// 局部替换和整份重写（plugin/lib/text/edits.mjs）：唯一性、不重叠、全成或全不成、失败时说清楚，换行符和 BOM 原样。
import assert from 'node:assert/strict';
import test from 'node:test';
import { applyEdits, rewrite } from '../plugin/lib/text/edits.mjs';
import { toEditor } from '../plugin/lib/text/sync.mjs';
import { random } from './support/random.mjs';

const TEXT = '# 标题\n\n第一段说明现状。\n第二段说明做法。\n\n- 列表项 😀\n';
const apply = (text, changes) => {
  const result = applyEdits(text, changes);
  assert.equal(result.ok, true, JSON.stringify(result.failures));
  return result;
};

test('几条一起换：都对着同一份旧文字；改到的段只算真正变了的部分，带进来的上下文不算', () => {
  const { text, hunks } = apply(TEXT, [{ old: '第一段说明现状。', new: '第一段讲现状。' }, { old: '- 列表项 😀', new: '- 列表项 😄\n- 新的一项' }]);
  assert.equal(text, '# 标题\n\n第一段讲现状。\n第二段说明做法。\n\n- 列表项 😄\n- 新的一项\n');
  assert.equal(hunks.length >= 2, true);
  for (const hunk of hunks) assert.ok(hunk.oldEnd - hunk.oldStart < 6, `改到的段很小：${JSON.stringify(hunk)}`);
  // 前一条的新文里出现后一条的原文，不影响后一条（都在旧文字里找）。
  assert.equal(apply('甲乙', [{ old: '甲', new: '乙' }, { old: '乙', new: '丙' }]).text, '乙丙');
});

test('对不上：说清是哪一条、没找到还是出现几次、在哪几行、附近最像的是哪一段；有一条不行整批不做', () => {
  const result = applyEdits(TEXT, [
    { old: '第一段说明现状。', new: 'x' },
    { old: '说明', new: 'x' },
    { old: '第二段介绍做法。', new: 'x' },
    { old: '', new: 'x' },
    { old: '标题', new: '标题' },
  ]);
  assert.equal(result.ok, false);
  assert.equal('text' in result, false);
  assert.deepEqual(result.failures, [
    { index: 2, reason: 'ambiguous', count: 2, lines: [3, 4] },
    { index: 3, reason: 'not_found', nearest: { line: 4, text: '第二段说明做法。' } },
    { index: 4, reason: 'empty' },
    { index: 5, reason: 'same' },
  ]);
  assert.deepEqual(applyEdits('aaa', [{ old: 'aa', new: 'b' }]).failures, [{ index: 1, reason: 'ambiguous', count: 2, lines: [1, 1] }], '重叠着出现两次也算两次');
  assert.deepEqual(applyEdits(TEXT, [{ old: '第一段说明', new: 'a' }, { old: '说明现状', new: 'b' }]).failures, [{ index: 2, reason: 'overlap', with: 1 }]);
  assert.deepEqual(applyEdits('', [{ old: 'x', new: 'y' }]).failures, [{ index: 1, reason: 'not_found' }]);
});

test('换行符：原文写 \\n 也能对上 CRLF、混用的文件；没改到的行一个字节不动，改了的沿用原来的换行符', () => {
  const mixed = '甲\r\n乙\n丙\r\n丁';
  assert.equal(apply(mixed, [{ old: '甲\n乙\n丙', new: '甲\n乙二\n丙' }]).text, '甲\r\n乙二\n丙\r\n丁');
  assert.equal(apply(mixed, [{ old: '丙\n丁', new: '丙\n戊\n丁' }]).text, '甲\r\n乙\n丙\r\n戊\r\n丁');
  assert.equal(apply('a\r\nb\r\n', [{ old: 'b', new: 'b\nc' }]).text, 'a\r\nb\r\nc\r\n', '单行里插换行也用这一行的换行符');
  assert.equal(apply('a\r\nb\n', [{ old: 'a\r\nb', new: 'A\r\nb' }]).text, 'A\r\nb\n', '原文自己写了 \\r\\n 也行');
  assert.equal(apply('\uFEFF# 题  \n\t缩进  \n', [{ old: '# 题', new: '# 新题' }]).text, '\uFEFF# 新题  \n\t缩进  \n', 'BOM、行尾空格、制表符原样');
});

test('整份重写：没改的行（连换行符、BOM）不动；末尾换行照原样补；空内容就是空文件', () => {
  const before = '\uFEFF甲\r\n乙\n丙\r\n';
  assert.equal(rewrite(before, '甲\n乙二\n丙').text, '\uFEFF甲\r\n乙二\n丙\r\n');
  assert.equal(rewrite(before, '甲\n乙\n丙\n').text, before);
  assert.deepEqual(rewrite(before, '甲\n乙\n丙\n').hunks, []);
  assert.equal(rewrite('a\r\nb\r\n', 'x\ny\nz\n').text, 'x\r\ny\r\nz\r\n');
  assert.equal(rewrite('a', 'b\nc').text, 'b\nc', '原来末尾没有换行就不添');
  assert.equal(rewrite('a\n', '').text, '');
  assert.equal(rewrite('', '新\n').text, '新\n');
});

test('随机：原样重写不改一个字节；换掉唯一的一行，别的行逐字节不变', () => {
  const r = random(5);
  for (let round = 0; round < 500; round += 1) {
    const rows = Array.from({ length: 1 + r.int(8) }, (_, i) => `行${i}${r.pick(['', ' ', '\t', '😀', '  尾  '])}${r.pick(['\n', '\r\n'])}`);
    if (r.int(3) === 0) rows[rows.length - 1] = rows.at(-1).replace(/\r?\n$/, '');
    const text = (r.int(4) === 0 ? '\uFEFF' : '') + rows.join('');
    const shown = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    assert.equal(rewrite(text, shown).text, text, JSON.stringify(text));
    const at = r.int(rows.length);
    const old = rows[at].replace(/\r?\n$/, '');
    const changed = apply(text, [{ old, new: `改过${at}` }]);
    assert.equal(changed.text, text.replace(old, `改过${at}`), JSON.stringify({ text, at }));
  }
});

// 文件里有单独的 \r（人看到的也是一行）时，换过的地方和前后拼起来不能凑出一个 \r\n，把两行并成一行。
test('把单独的 \\r 后面那一行的字删光、插空行：不和它并成一个 \\r\\n', () => {
  const edit = (text, old, next) => applyEdits(text, [{ old, new: next }]).text;
  assert.equal(edit('a\rb\nc\n', 'b', ''), 'a\r\rc\n');
  assert.equal(edit('a\rb\n\nc\n', 'b', ''), 'a\r\r\rc\n');
  assert.equal(edit('a\rb\nc\n', 'b', '\nb'), 'a\r\rb\nc\n');
  assert.equal(edit('a\rb\r\nc\r\n', 'b', ''), 'a\r\r\nc\r\n');
  assert.equal(edit('ab\nc\n', 'b', '\r'), 'a\r\rc\n');
});

/** 照改动段把旧文字换成新文字：段里取新的，段外取旧的。段漏记了什么，就和新文字对不上。 */
const replayed = (before, { text, hunks }) => {
  let [out, at] = ['', 0];
  for (const { oldStart, oldEnd, newStart, newEnd } of hunks) {
    assert.ok(oldStart >= at, `改动段按先后、不重叠：${JSON.stringify(hunks)}`);
    out += before.slice(at, oldStart);
    assert.equal(out.length, newStart, JSON.stringify(hunks));
    out += text.slice(newStart, newEnd);
    at = oldEnd;
  }
  return out + before.slice(at);
};
test('改动段记全了：拼接处把 \\n 写成 \\r 的也算改到', () => {
  // [原文, 几处替换, 改动段]
  for (const [text, changes, hunks] of [
    ['a\rb\nc\n', [{ old: 'b', new: '' }], [{ oldStart: 2, oldEnd: 4, newStart: 2, newEnd: 3 }]],
    ['a\rb\n\nc\n', [{ old: 'b', new: '' }], [{ oldStart: 2, oldEnd: 5, newStart: 2, newEnd: 4 }]],
    ['a\rb\nc\nd\n', [{ old: 'b', new: '' }, { old: 'd', new: 'dd' }], [{ oldStart: 2, oldEnd: 4, newStart: 2, newEnd: 3 }, { oldStart: 7, oldEnd: 7, newStart: 6, newEnd: 7 }]],
    ['ab\nc\n', [{ old: 'b', new: '\r' }], [{ oldStart: 1, oldEnd: 3, newStart: 1, newEnd: 3 }]],
  ]) {
    const result = apply(text, changes);
    assert.deepEqual(result.hunks, hunks, JSON.stringify(text));
    assert.equal(replayed(text, result), result.text);
  }
});

test('随机：三种换行混着，局部替换、整份重写之后，人看到的正好是改了的样子', () => {
  const r = random(41);
  const pieces = ['甲', '乙', '丙丁', '\r', '\n', '\r\n', '\r', '\n'];
  // 一项一个换行：不让 \r、\n 两项挨着凑成一个。
  const some = (n) => {
    const parts = [];
    while (parts.length < n) {
      const part = r.pick(pieces);
      if (part !== '\n' || parts.at(-1) !== '\r') parts.push(part);
    }
    return parts;
  };
  let seen = 0;
  for (let round = 0; round < 4000; round += 1) {
    const parts = some(2 + r.int(10));
    const text = parts.join('');
    const at = r.int(parts.length);
    const to = at + 1 + r.int(parts.length - at);
    const [before, old, after] = [parts.slice(0, at), parts.slice(at, to), parts.slice(to)].map((one) => one.join(''));
    const next = some(r.int(4)).join('');
    const context = JSON.stringify({ round, text, old, next });
    const result = applyEdits(text, [{ old, new: next }]);
    if (result.ok) {
      seen += 1;
      assert.equal(toEditor(result.text), toEditor(before) + toEditor(next) + toEditor(after), context);
      assert.equal(replayed(text, result), result.text, context);
    }
    const content = some(r.int(8)).join('');
    const closed = /[\r\n]$/.test(content) || content === '' || !text.endsWith('\n') ? content : `${content}\n`;
    assert.equal(toEditor(rewrite(text, content).text), toEditor(closed), context + JSON.stringify(content));
    const written = rewrite(text, content);
    assert.equal(replayed(text, written), written.text, context + JSON.stringify(content));
  }
  assert.ok(seen > 500, `${seen}`);
});
