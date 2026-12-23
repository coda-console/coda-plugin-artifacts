// Markdown 的现成算法（proposal/kits/markdown.mjs）：读、改、渐变、拼接，压在一起时的规矩，和放进 Worker 里跑。
import assert from 'node:assert/strict';
import test from 'node:test';
import { headings } from '../plugin/lib/formats/markdown.mjs';
import { applyWrites } from '../plugin/lib/proposal/apply.mjs';
import { markdownKit } from '../plugin/lib/proposal/kits/markdown.mjs';
import { createRunner } from '../plugin/lib/proposal/sandbox.mjs';
import { checkWrites } from '../plugin/lib/proposal/schema.mjs';
import { nodeSpawn } from '../plugin/skills/board/scripts/node-spawn.mjs';

const PATH = 'text/body';
const kitOf = (text) => markdownKit({ docs: { [PATH]: { text } } });
/** 改动套上去之后的全文；同时核对它是能收的写法，并且没变时一条都不交。 */
function result(text, writes) {
  checkWrites(writes);
  const { changed, problems } = applyWrites({ [PATH]: { text } }, writes, { isPath: (path) => path === PATH });
  assert.deepEqual(problems, []);
  if (writes.length === 0) return text;
  assert.equal(writes.length, 1);
  const next = changed.get(PATH).text;
  assert.notEqual(next, text, '和原文一样时应当一条改动都不交');
  return next;
}
const run = (text, change) => result(text, change(kitOf(text)));

const DOC = `---
title: 周报
---

# 发布周报

## 本周结论

可以按计划发布。

## 背景

上周压测没过。
这周修了两处。

- 连接池上限调高。
- 慢查询加了索引。

## 风险

回滚脚本还没演练。

### 依赖

支付接口周四升级。

## 下周

继续观察。
`;

// ---- 读 ----

test('读：段落树、按标题取一节、按原文找位置', () => {
  const kit = kitOf(DOC);
  assert.equal(kit.text(), DOC);
  const tree = kit.outline();
  assert.deepEqual([tree.title, tree.level, tree.paragraphs, tree.children.map((one) => one.title)], [null, 0, [], ['发布周报']]);
  const [top] = tree.children;
  assert.deepEqual(top.children.map((one) => [one.title, one.level, one.line]), [['本周结论', 2, 7], ['背景', 2, 11], ['风险', 2, 19], ['下周', 2, 27]]);
  assert.deepEqual(top.children[1].paragraphs, ['上周压测没过。\n这周修了两处。', '- 连接池上限调高。\n- 慢查询加了索引。']);
  assert.deepEqual(top.children[2].children.map((one) => one.title), ['依赖']);
  assert.deepEqual(top.children[2].paragraphs, ['回滚脚本还没演练。']);
  assert.equal(kit.section('风险').text, '## 风险\n\n回滚脚本还没演练。\n\n### 依赖\n\n支付接口周四升级。\n\n');
  assert.equal(kit.section(['风险', '依赖']).line, 23);
  assert.deepEqual(kit.find('加了索引'), { line: 17, section: '背景', text: '加了索引' });
  assert.equal(kit.count('。'), 8);
  assert.equal(kit.count('没有这句'), 0);
  assert.throws(() => kit.section('预算'), /没有「预算」这个标题（现有：发布周报、本周结论/);
  assert.throws(() => kit.find('没有这句'), /文里找不到「没有这句」/);
});

test('认标题和适配器认得一样：代码块、元数据块、下划线标题', () => {
  const pieces = ['# 甲', '## 乙 ##', '#不是', '    # 缩进四格', '```', '~~~~', '```js', '---', '...', '===', '文字', '- 项', '> 引', '| 表 |', '', '1. 一', '###### 六', '####### 七', '  ## 丙'];
  let seed = 7;
  const random = (limit) => {
    seed = (seed * 48271) % 2147483647;
    return seed % limit;
  };
  for (let round = 0; round < 600; round += 1) {
    const eol = round % 3 === 0 ? '\r\n' : '\n';
    const text = Array.from({ length: random(14) }, () => pieces[random(pieces.length)]).join(eol) + (random(2) ? eol : '');
    const mine = [];
    const walk = (node) => {
      if (node.title !== null) mine.push({ line: node.line, level: node.level, text: node.title });
      node.children.forEach(walk);
    };
    walk(kitOf(text).outline());
    assert.deepEqual(mine, headings(text).titles, JSON.stringify(text));
  }
});

// ---- 改 ----

test('按原文替换：恰好一次；没有、不止一次都说清楚', () => {
  assert.equal(run(DOC, (kit) => kit.replace('没过', '没通过')), DOC.replace('没过', '没通过'));
  assert.equal(run(DOC, (kit) => kit.replace('没过', '没过')), DOC);
  assert.throws(() => run(DOC, (kit) => kit.replace('没这话', 'x')), /文里找不到「没这话」/);
  assert.throws(() => run(DOC, (kit) => kit.replace('。', '！')), /「。」在文里出现 8 次（第 9、13、14、16、17 行），多带几个字/);
  assert.throws(() => run(DOC, (kit) => kit.replace('没过', 3)), /第二个参数要是字符串/);
});

test('换说法：现在是哪种认哪种，长的说法里面套着短的也认得准', () => {
  const sets = [{ formal: '已经完成发布。', casual: '发布。' }, { formal: '敬请关注。', casual: '回头见。' }];
  const formal = '本周已经完成发布。\n敬请关注。\n';
  const casual = run(formal, (kit) => kit.wording(sets, 'casual'));
  assert.equal(casual, '本周发布。\n回头见。\n');
  assert.equal(run(formal, (kit) => kit.wording(sets, 'formal')), formal);
  assert.equal(run(casual, (kit) => kit.wording(sets, 'casual')), casual);
  assert.equal(run(casual, (kit) => kit.wording(sets, 'formal')), formal);
  assert.equal(run('甲一。', (kit) => kit.wording([['甲一。', '甲二。']], 1)), '甲二。');
  assert.throws(() => run(formal, (kit) => kit.wording(sets, 'other')), /没有 "other" 这一种/);
  assert.throws(() => run('敬请关注。', (kit) => kit.wording(sets, 'casual')), /文里找不到「已经完成发布。」/);
  assert.equal(run('敬请关注。', (kit) => kit.wording(sets, 'casual', { skip: true })), '回头见。');
});

test('删：整行、整段、空行收拾干净，别的字一个不少', () => {
  const cut = (text, ...places) => run(text, (kit) => kit.cut(...places));
  assert.equal(cut('甲。乙。\n\n丙。\n\n丁。\n', '丙。'), '甲。乙。\n\n丁。\n');
  assert.equal(cut('甲。\n\n丙。\n', '丙。'), '甲。\n');
  assert.equal(cut('甲。\n\n丙。', '丙。'), '甲。');
  assert.equal(cut('丙。\n\n丁。\n', '丙。'), '丁。\n');
  assert.equal(cut('A\n\nP1\n\nP2\n\nB\n', 'P1', 'P2'), 'A\n\nB\n');
  assert.equal(cut('- 甲\n- 乙\n- 丙\n', '乙'), '- 甲\n- 丙\n');
  assert.equal(cut('- [ ] 甲。乙。\n', '甲。', '乙。'), '');
  assert.equal(cut('- x\n- A\n\npara\n', '- A\n'), '- x\n\npara\n');
  assert.equal(cut('abc DEF\nGHI\njkl\n', 'DEF\nGHI'), 'abc \njkl\n');
  assert.equal(cut('- DEF\nGHI tail\n', 'DEF\nGHI '), '- tail\n');
  assert.equal(cut('One. Two. Three.\n', 'Two.'), 'One. Three.\n');
  assert.equal(cut('One. Two. Three.\n', 'Three.'), 'One. Two.\n');
  assert.equal(cut('One. Two.\n', 'One.'), 'Two.\n');
  assert.equal(cut('甲\r\n\r\n乙\r\n\r\n丙\r\n', '乙'), '甲\r\n\r\n丙\r\n');
  assert.equal(cut('甲\r\n乙\r\n丙\r\n', '甲\n乙'), '丙\r\n');
  assert.equal(cut('前😀后，再一句。', '😀'), '前后，再一句。');
  const long = `${'长'.repeat(20_000)}尾。`;
  assert.equal(cut(long, '尾。'), '长'.repeat(20_000));
  // 已经不在的当作删过了；空文件、只有换行的文件原样。
  for (const text of ['', '\n\n', '甲。\n']) assert.equal(cut(text, '没有这句'), text);
  assert.throws(() => cut('好。好。', '好。'), /出现 2 次/);
});

test('整节删掉', () => {
  const text = '## A\n\na\n\n## B\n\nb\n\n### B1\n\nb1\n\n## C\n\nc';
  assert.equal(run(text, (kit) => kit.drop('B')), '## A\n\na\n\n## C\n\nc');
  assert.equal(run(text, (kit) => kit.drop('C')), '## A\n\na\n\n## B\n\nb\n\n### B1\n\nb1');
  assert.equal(run(text, (kit) => kit.drop('没有')), text);
  assert.throws(() => run('## A\n## A\n', (kit) => kit.drop('A')), /有 2 个（第 1、2 行）/);
});

test('调顺序：同级的节、几个段落；本来就是这个顺序时不改', () => {
  const swapped = run(DOC, (kit) => kit.reorder(['背景', '本周结论']));
  assert.ok(swapped.indexOf('## 背景') < swapped.indexOf('## 本周结论'));
  assert.equal(run(swapped, (kit) => kit.reorder(['本周结论', '背景'])), DOC);
  assert.equal(run(DOC, (kit) => kit.reorder(['本周结论', '背景'])), DOC);
  assert.equal(run('## A\r\n\r\na\r\n\r\n## B\r\n\r\nb', (kit) => kit.reorder(['B', 'A'])), '## B\r\n\r\nb\r\n\r\n## A\r\n\r\na');
  assert.equal(run('一。\n\n二。\n\n三。\n', (kit) => kit.reorderParagraphs(['三。', '一。'])), '三。\n\n二。\n\n一。\n');
  assert.equal(run('```\n甲\n\n乙\n```\n\n丙\n', (kit) => kit.reorderParagraphs(['丙', '乙'])), '丙\n\n```\n甲\n\n乙\n```\n');
  assert.throws(() => run(DOC, (kit) => kit.reorder(['背景', '依赖'])), /同一个上级、同一级/);
  assert.throws(() => run(DOC, (kit) => kit.reorder(['背景', '背景'])), /同一处/);
  assert.throws(() => run(DOC, (kit) => kit.reorderParagraphs(['## 风险', '继续观察。'])), /不在段落里/);
  assert.throws(() => run('甲。乙。\n\n丙。', (kit) => kit.reorderParagraphs(['甲。', '乙。'])), /同一处/);
});

test('升降标题：子标题一起动，超出 1 到 6 级报错', () => {
  assert.equal(run('## A\n\n### B\n\n## C\n', (kit) => kit.demote('A')), '### A\n\n#### B\n\n## C\n');
  assert.equal(run('## A\n\n### B\n', (kit) => kit.promote('A')), '# A\n\n## B\n');
  assert.equal(run('t\n===\n\n## s\n', (kit) => kit.demote('t')), '## t\n\n### s\n');
  assert.equal(run('## A\n', (kit) => kit.demote('A', 0)), '## A\n');
  assert.throws(() => run('# A\n', (kit) => kit.promote('A')), /标题只有 1 到 6 级/);
});

// ---- 渐变 ----

test('渐变：0 一点不变，越往后删得越多，从不把删掉的又放回来', () => {
  const sentences = ['这周修了两处。', '- 慢查询加了索引。', '支付接口周四升级。', '继续观察。'];
  const at = (t) => run(DOC, (kit) => kit.ladder(sentences.map((one) => kit.cut(one)), t));
  assert.equal(at(0), DOC);
  assert.equal(at(-1), DOC);
  let previous = sentences.length;
  for (let step = 0; step <= 100; step += 1) {
    const now = at(step / 100);
    const left = sentences.filter((one) => now.includes(one));
    assert.deepEqual(left, sentences.slice(sentences.length - left.length), `t=${step / 100} 删的不是最前面几项`);
    assert.ok(left.length <= previous);
    previous = left.length;
  }
  assert.equal(previous, 0);
  assert.equal(at(2), at(1));
});

test('渐变里压在一起的改动，默认取值时就报出来', () => {
  assert.throws(() => run('甲乙丙丁', (kit) => kit.ladder([kit.replace('甲乙', 'x'), kit.replace('乙丙', 'y')], 0)), /两处改动压在一起：「甲乙」和「乙丙」/);
});

// ---- 拼 ----

test('拼：一样的算一次，删的并在一起，删掉的话不用再改口气', () => {
  const text = '甲一。乙二。丙三。';
  const merged = (...changes) => run(text, (kit) => kit.merge(...changes.map((change) => change(kit))));
  const replace = (kit) => kit.replace('乙二', 'B');
  const cut = (kit) => kit.cut('乙二。');
  assert.equal(merged(replace, replace), '甲一。B。丙三。');
  assert.equal(merged(replace, cut), '甲一。丙三。');
  assert.equal(merged(cut, replace), '甲一。丙三。');
  assert.equal(merged((kit) => kit.cut('甲一。乙'), (kit) => kit.cut('乙二。')), '丙三。');
  // 落在两段删掉范围合起来的里面，也算包住了。
  assert.equal(merged((kit) => kit.cut('甲一。乙'), (kit) => kit.cut('二。丙'), replace), '三。');
  assert.equal(merged(), text);
});

test('拼：没有确定答案的重叠报错，不悄悄丢字', () => {
  const text = '甲一。乙二。丙三。';
  const clash = (...changes) => () => run(text, (kit) => kit.merge(...changes.map((change) => change(kit))));
  assert.throws(clash((kit) => kit.replace('甲一', 'x'), (kit) => kit.replace('一。乙', 'y')), /两处改动压在一起/);
  assert.throws(clash((kit) => kit.replace('甲一。乙二', 'x'), (kit) => kit.replace('一', 'y')), /两处改动压在一起/);
  assert.throws(clash((kit) => kit.replace('乙二。', 'x'), (kit) => kit.cut('二')), /两处改动压在一起/);
  assert.throws(clash((kit) => kit.cut('甲一。乙'), (kit) => kit.replace('乙二', 'y')), /两处改动压在一起/);
  // 把两条结果直接摊开再拼，照样按处合并，不是后一条盖掉前一条。
  assert.equal(run(text, (kit) => kit.merge([...kit.replace('甲一', 'x'), ...kit.replace('丙三', 'z')])), 'x。乙二。z。');
});

test('调顺序和别的改动：直接拼会报错，接着改过的样子算就对', () => {
  const text = '## A\n\n甲。\n\n## B\n\n乙。\n';
  assert.throws(() => run(text, (kit) => kit.merge(kit.replace('甲。', '甲甲。'), kit.reorder(['B', 'A']))), /调顺序要放在最后/);
  assert.throws(() => run(text, (kit) => kit.merge(kit.cut('甲。'), kit.reorder(['B', 'A']))), /调顺序要放在最后/);
  const wanted = '## B\n\n乙。\n\n## A\n\n甲甲。\n';
  assert.equal(run(text, (kit) => kit.after(kit.replace('甲。', '甲甲。')).reorder(['B', 'A'])), wanted);
  assert.equal(run(text, (kit) => {
    const edited = kit.replace('甲。', '甲甲。');
    return kit.merge(edited, kit.after(edited).reorder(['B', 'A']));
  }), wanted);
  // 顺序本来就对、后面那步什么都不用改时，前面的改动不能丢。
  for (const merge of [true, false]) {
    assert.equal(run(text, (kit) => {
      const edited = kit.replace('甲。', '甲甲。');
      const ordered = kit.after(edited).reorder(['A', 'B']);
      return merge ? kit.merge(edited, ordered) : kit.merge(ordered, edited);
    }), text.replace('甲。', '甲甲。'));
  }
});

test('接着改过的样子算：几组一起拼、接两层、改回原样', () => {
  const text = '一。\n\n二。\n\n三。\n';
  assert.equal(run(text, (kit) => {
    const first = kit.cut('二。');
    const next = kit.after(first);
    return kit.merge(first, next.replace('一。', '壹。'), next.replace('三。', '叁。'));
  }), '壹。\n\n叁。\n');
  assert.equal(run(text, (kit) => {
    const first = kit.replace('一。', '壹。');
    const second = kit.after(first).replace('二。', '贰。');
    const third = kit.after(second).replace('三。', '叁。');
    return kit.merge(first, second, third);
  }), '壹。\n\n贰。\n\n叁。\n');
  assert.equal(run(text, (kit) => {
    const changed = kit.replace('一。', '壹。');
    return kit.merge(changed, kit.after(changed).replace('壹。', '一。'));
  }), text);
  assert.throws(() => run(text, (kit) => {
    const changed = kit.replace('一。', '壹。');
    return kit.merge(kit.after(changed).replace('二。', '贰。'), kit.replace('三。', '叁。'));
  }), /不是在同一份文字上算的/);
});

test('手写的改动也能拼进来', () => {
  const text = '甲。乙。丙。';
  const hand = [{ op: 'update', path: PATH, patch: { text: '甲。乙。丙。丁。' } }];
  assert.equal(run(text, (kit) => kit.merge(kit.replace('甲。', 'A。'), hand)), 'A。乙。丙。丁。');
  assert.throws(() => run(text, (kit) => kit.merge([{ op: 'delete', path: PATH }])), /只能改 text\/body 的 text/);
});

// ---- 随机 ----

test('随机：删换任意几处，没指着的字一个不丢、一个不多，拼的先后不影响结果', () => {
  let seed = 2024;
  const random = (limit) => {
    seed = (seed * 48271) % 2147483647;
    return seed % limit;
  };
  const words = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸', '😀', '🚀', 'ab', 'cd', '。', '，', ' '];
  const starts = ['', '', '', '- ', '> ', '## ', '1. '];
  // 标记、空白之外的字。
  const letters = (text) => text.replace(/[\s#>.\-\d]/g, '');
  let applied = 0;
  for (let round = 0; round < 1500; round += 1) {
    const eol = round % 4 === 0 ? '\r\n' : '\n';
    const line = () => (random(4) === 0 ? '' : starts[random(starts.length)] + Array.from({ length: 1 + random(6) }, () => words[random(words.length)]).join(''));
    const text = Array.from({ length: 1 + random(9) }, line).join(eol) + (random(2) ? eol : '');
    const kit = kitOf(text);
    // 挑几段互不重叠、恰好出现一次的原文。
    const picks = [];
    const chars = [...text.replace(/\r\n/g, '\n')];
    for (let tries = 0; tries < 12 && picks.length < 3; tries += 1) {
      const start = random(chars.length || 1);
      const place = chars.slice(start, start + 1 + random(8)).join('');
      if (!place || kit.count(place) !== 1) continue;
      const at = text.replace(/\r\n/g, '\n').indexOf(place);
      if (picks.some((one) => at < one.at + one.place.length && one.at < at + place.length)) continue;
      picks.push({ place, at, words: random(2) ? null : `改${picks.length}` });
    }
    if (picks.length === 0) continue;
    applied += 1;
    const changes = picks.map((pick) => (pick.words === null ? kit.cut(pick.place) : kit.replace(pick.place, pick.words)));
    const got = result(text, kit.merge(...changes));
    assert.equal(result(text, kit.merge(...[...changes].reverse())), got);
    let expected = text.replace(/\r\n/g, '\n');
    for (const pick of [...picks].sort((a, b) => b.at - a.at)) expected = expected.slice(0, pick.at) + (pick.words ?? '') + expected.slice(pick.at + pick.place.length);
    assert.equal(letters(got), letters(expected), JSON.stringify({ text, picks }));
    if (eol === '\r\n') assert.ok(!/(^|[^\r])\n/.test(got), `换行写法变了：${JSON.stringify({ text, got })}`);
  }
  assert.ok(applied > 1000);
});

test('随机：调顺序只挪地方，每一行都还在', () => {
  let seed = 99;
  const random = (limit) => {
    seed = (seed * 48271) % 2147483647;
    return seed % limit;
  };
  for (let round = 0; round < 300; round += 1) {
    const eol = round % 3 === 0 ? '\r\n' : '\n';
    const count = 2 + random(4);
    const parts = Array.from({ length: count }, (_, n) => [`## 节${n}`, '', ...Array.from({ length: random(3) }, (__, k) => `内容${n}-${k} 😀`)].join(eol));
    const text = parts.join(`${eol}${eol}`) + (random(2) ? eol : '');
    const order = Array.from({ length: count }, (_, n) => n).sort(() => random(3) - 1);
    const got = run(text, (kit) => kit.reorder(order.map((n) => `节${n}`)));
    const sorted = (value) => value.split(/\r?\n/).filter(Boolean).sort();
    assert.deepEqual(sorted(got), sorted(text));
    assert.deepEqual([...got.matchAll(/## 节(\d)/g)].map((one) => Number(one[1])), order);
    assert.equal(got.endsWith(eol), text.endsWith(eol));
  }
});

// ---- 在 Worker 里 ----

test('算法的源码原样进 Worker：读、改、接着改都能跑，取值一样结果一样', async (t) => {
  const compute = `function (inputs, artifact, kit) {
    const edited = kit.merge(
      kit.wording([{ a: '可以按计划发布。', b: '能发。' }], inputs.tone),
      kit.ladder([kit.cut('这周修了两处。'), kit.drop('下周')], inputs.brief),
    );
    return kit.merge(edited, kit.after(edited).reorder(inputs.tone === 'b' ? ['背景', '本周结论'] : ['本周结论', '背景']));
  }`;
  const proposal = {
    title: 't',
    compute,
    controls: [
      { id: 'tone', kind: 'choice', label: '语气', value: 'a', options: [{ value: 'a', label: '甲' }, { value: 'b', label: '乙' }] },
      { id: 'brief', kind: 'slider', label: '详略', min: 0, max: 1, step: 0.01, value: 0 },
    ],
    presets: [],
  };
  const runner = createRunner({ spawn: nodeSpawn, kit: markdownKit, timeoutMs: 5000, firstTimeoutMs: 10_000 });
  t.after(() => runner.close());
  runner.load({ proposal, artifact: { docs: { [PATH]: { text: DOC } } } });
  const same = await runner.run({ tone: 'a', brief: 0 });
  assert.deepEqual([same.ok, same.writes], [true, []], same.message);
  const changed = await runner.run({ tone: 'b', brief: 1 });
  assert.equal(changed.ok, true, changed.message);
  const text = result(DOC, changed.writes);
  assert.ok(text.includes('能发。') && !text.includes('这周修了两处') && !text.includes('## 下周'));
  assert.ok(text.indexOf('## 背景') < text.indexOf('## 本周结论'));
  assert.deepEqual((await runner.run({ tone: 'b', brief: 1 })).writes, changed.writes);
  // 报错的话原样带出来。
  runner.load({ proposal: { ...proposal, compute: "(inputs, artifact, kit) => kit.replace('没有这句', 'x')" }, artifact: { docs: { [PATH]: { text: DOC } } } });
  const failed = await runner.run({});
  assert.deepEqual([failed.ok, failed.reason], [false, 'error']);
  assert.match(failed.message, /文里找不到「没有这句」/);
});

test('几组改动直接拼成数组交回：在 Worker 里按处合并，后一条不盖掉前一条', async (t) => {
  const proposal = {
    title: 't',
    controls: [{ id: 'on', kind: 'toggle', label: '开', value: false }],
    presets: [],
    compute: `function (inputs, artifact, kit) {
      if (!inputs.on) return [];
      return [...kit.replace('可以按计划发布。', '能发。'), ...kit.cut('这周修了两处。')];
    }`,
  };
  const runner = createRunner({ spawn: nodeSpawn, kit: markdownKit, timeoutMs: 5000, firstTimeoutMs: 10_000 });
  t.after(() => runner.close());
  const load = (compute) => runner.load({ proposal: { ...proposal, compute }, artifact: { docs: { [PATH]: { text: DOC } } } });
  load(proposal.compute);
  const both = await runner.run({ on: true });
  assert.equal(both.ok, true, both.message);
  const text = result(DOC, both.writes);
  assert.ok(text.includes('能发。') && !text.includes('这周修了两处。'));
  // 压在一起的照样报错，不挑一条悄悄留下。
  load("(inputs, artifact, kit) => [...kit.replace('可以按计划发布。', '能发。'), ...kit.replace('按计划', '照常')]");
  const clash = await runner.run({ on: true });
  assert.deepEqual([clash.ok, clash.reason], [false, 'error']);
  assert.match(clash.message, /两处改动压在一起/);
});
