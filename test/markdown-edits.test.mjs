// 局部替换和整份重写（plugin/lib/text/edits.mjs）：唯一性、不重叠、全成或全不成、失败时说清楚，换行符和 BOM 原样。
import assert from 'node:assert/strict';
import test from 'node:test';
import { applyEdits, rewrite } from '../plugin/lib/text/edits.mjs';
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
