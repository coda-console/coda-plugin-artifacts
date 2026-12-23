// 文档底边那几颗点了做什么（markdown-editor/src/chrome/format.ts）：标题、粗体、列表、链接。写法：`‹`、`›` 括着选中的字，`¦` 是光标。
// 随机那一半不看它自己怎么说：把改之前、改之后看得见的每个字是什么样各数一遍（support/markdown-tools.mjs 的 visible），对照着看。
// MARKDOWN_BAR_SEEDS=起-止 可以换一段。
import assert from 'node:assert/strict';
import test from 'node:test';
import { applied, clicked, format, shown, spotOf, stateOf, visible } from './support/markdown-tools.mjs';
import { random } from './support/random.mjs';

const cases = (act, rows, ...rest) => {
  for (const [source, wanted] of rows) assert.equal(clicked(source, act, ...rest), wanted, `${act} ${rest.join()} ${JSON.stringify(source)}`);
};

test('标题：写上、换级、去掉结尾的 #；引用和列表的记号留着；底下画线的写法也认', () => {
  cases('setHeading', [
    ['标¦题', '## 标¦题'], ['甲\n标¦题\n乙', '甲\n## 标¦题\n乙'], ['# 标¦题', '## 标¦题'], ['### 标¦题 ##', '## 标¦题'], ['## 标¦题', null],
    ['> 引¦用', '> ## 引¦用'], ['- 项¦', '- ## 项¦'], ['¦', '## ¦'], ['‹甲\n\n乙\n›丙', '## ‹甲\n\n## 乙\n›丙'],
    ['题¦\n===\n文', '## 题¦\n文'], ['题\n二‹行›\n===\n文', '## 题 二‹行›\n文'],
  ], 2);
});

test('标题改回正文：不和上下行连成一段，也不变成列表、引用、横线', () => {
  cases('setHeading', [
    ['# 标¦题', '标¦题'], ['甲\n# 标¦题\n乙', '甲\n\n标¦题\n\n乙'], ['甲\n\n## 标题¦ ##\n\n乙', '甲\n\n标题¦\n\n乙'], ['> 甲\n> # 标¦题\n> 乙', '> 甲\n>\n> 标¦题\n>\n> 乙'],
    ['- # a¦\n- b', '- a¦\n- b'], ['# a¦\n---', 'a¦\n\n---'], ['‹# 甲\n# 乙›\n丙', '‹甲\n\n乙›\n\n丙'], ['题¦\n===\n文', '题¦\n\n文'], ['| a |\n| - |\n# b¦', '| a |\n| - |\n\nb¦'],
    ['# - a¦', '\\- a¦'], ['# > a¦', '\\> a¦'], ['## 1. 概¦述', '1. 概¦述'], ['正¦文', null],
  ], 0);
});

test('列表：加上、去掉；底下几层跟着挪；旁边的字不会并进来', () => {
  cases('toggleList', [
    ['甲¦', '- 甲¦'], ['¦', '- ¦'], ['‹甲\n乙›\n丙', '- ‹甲\n- 乙›\n\n丙'], ['甲\n乙¦\n丙', '甲\n- 乙¦\n\n丙'], ['> 甲¦', '> - 甲¦'], ['‹- 甲\n\n乙›', '‹- 甲\n\n- 乙›'],
    ['* 甲\n\n乙¦', '* 甲\n\n* 乙¦'], ['甲\n¦', '甲\n\n- ¦'], ['题¦\n===', '- 题¦\n  ==='],
    ['- 甲¦', '甲¦'], ['- ¦', '¦'], ['- [ ] 办¦', '办¦'], ['- 甲\n- 乙¦\n- 丙', '- 甲\n\n乙¦\n- 丙'], ['1. 甲\n2. 乙¦\n3. 丙', '1. 甲\n\n乙¦\n\n3. 丙'],
    ['- 甲¦\n  - 乙\n    - 丙', '甲¦\n- 乙\n  - 丙'], ['- 甲\n  接¦着', '甲\n接¦着'], ['1. a¦\n   ```\n   code\n   ```\n2. b', 'a¦\n```\ncode\n```\n\n2. b'], ['> - a¦\n> - b', '> a¦\n> - b'],
  ]);
});

test('粗体：选了字的、没选的、已经粗的一部分、几行、表格、代码、中文标点挨着', () => {
  cases('toggleBold', [
    ['你‹好›吗', '你**‹好›**吗'], ['‹**你好吗**›', '‹你好吗›'], ['**‹你好吗›**', '‹你好吗›'], ['**你‹好›吗**', '**你**‹好›**吗**'], ['‹甲\n乙 ›', '**‹甲**\n**乙** ›'],
    ['a¦b', 'a**¦**b'], ['a**¦**b', 'a¦b'], ['**a¦b**', 'a¦b'], ['- ‹项›', '- **‹项›**'], ['# ‹题› #', '# **‹题›** #'],
    ['看‹“你好”›世界', '看‹“**你好**”›世界'], ['说：‹你好。›再见', '说：**‹你好**。›再见'], ['**甲，‹乙›丙**', '**甲**，‹乙›**丙**'], ['‹看**“甲”**›乙', '**‹看“甲**”›乙'], ['x‹😀好›y', 'x‹😀**好›**y'],
    ['**a**‹b›', '**a‹b›**'], ['‹a **b** c›', '**‹a b c›**'], ['*‹abc›*', '***‹abc›***'], ['*a ‹b› c*', '*a **‹b›** c*'], ['~~‹ab›~~c', '~~**‹ab›**~~c'],
    ['| ‹a | b› |\n| - | - |', '| **‹a** | **b›** |\n| - | - |'], ['看‹[甲](u)›吧', '看‹[**甲**](u)›吧'], ['用 ‹`x`› 吧', '用 **‹`x`›** 吧'], ['‹a\\›\nb', '**‹a**\\›\nb'],
    // 括号里的字不是链接：只加选中的；写着网址的名字才整个算。
    ['[‹待›定]', '[**‹待›**定]'], ['甲‹乙[丙›丁][r]\n\n[R]: x', '甲**‹乙[丙›丁][r]**\n\n[R]: x'],
    ['用‹`x`›吧', format.WHY.bold], ['甲‹，›乙', format.WHY.bold], ['`a¦b`', format.WHY.inline],
    // 会把链接、表格拆散的地方不放。
    ['[甲]¦(u)', format.WHY.inline], ['¦| a |\n| - |', format.WHY.inline], ['| a |¦\n| - |', format.WHY.inline], ['| ¦ |\n| - |', '| **¦** |\n| - |'],
  ]);
});

test('链接：选了字、没选、换网址、去掉；方括号和怪网址不会弄断', () => {
  const url = 'https://example.com/a%20%28b';
  cases('setLink', [
    ['看‹这里›吧', `看[‹这里›](${url})吧`], ['看¦吧', `看[‹${url}›](${url})吧`], ['[甲¦](u)', `[甲¦](${url})`], ['[甲¦](u "名")', `[甲¦](${url} "名")`], ['[甲¦][r]\n\n[r]: x', `[甲¦](${url})\n\n[r]: x`],
    ['https://a.c¦om 啊', `${url}¦ 啊`], ['‹a]b›', `[‹a\\]b›](${url})`], ['看‹[甲](u)乙›', `看[‹甲乙›](${url})`], ['| ‹a› |\n| - |', `| [‹a›](${url}) |\n| - |`],
    // 紧挨着的另一个链接不动。
    ['[甲](u)‹乙›[丙](v)', `[甲](u)[‹乙›](${url})[丙](v)`],
    ['‹a\nb›', format.WHY.lines], ['`a¦`', format.WHY.inline],
  ], ' example.com/a (b ');
  cases('setLink', [['[甲¦](u)', '甲¦'], ['<https://a.¦com>', 'https://a.¦com'], ['https://a.c¦om', null], ['¦', format.WHY.url]], '');
  for (const [typed, wanted] of [['a.com', 'https://a.com'], ['http://a.com/(b)', 'http://a.com/(b)'], ['me@a.com', 'mailto:me@a.com'], ['./b.md', './b.md'], ['b.md', 'b.md'], ['#节', '#节'], ['中文.中国/路', 'https://中文.中国/路'], ['localhost:80', 'localhost:80']]) {
    assert.equal(format.urlOf(typed), wanted);
  }
});

test('现在是不是按下的、能不能点', () => {
  const brief = (source) => {
    const { heading, bold, list, link } = stateOf(source);
    return [heading.no ?? heading.level, bold.no ?? bold.on, list.no ?? list.on, link.no ?? link.at?.url ?? link.guess];
  };
  assert.deepEqual(brief('# 标¦题'), [1, false, false, '']);
  assert.deepEqual(brief('- **a¦b**'), [0, true, true, '']);
  assert.deepEqual(brief('‹# a\nb›'), [null, false, false, format.WHY.lines]);
  assert.deepEqual(brief('‹**“甲”**›'), [0, true, false, '']);
  assert.deepEqual(brief('‹甲**乙**›'), [0, false, false, '']);
  assert.deepEqual(brief('[甲¦](u)'), [0, false, false, 'u']);
  assert.deepEqual(brief('[待¦定] 和 [1]'), [0, false, false, '']);
  assert.equal(stateOf('[待¦定] 和 [1]').link.at, null);
  assert.deepEqual(brief('| a¦ |\n| - |'), ['表格里不能用', false, '表格里不能用', '']);
  assert.deepEqual(brief('```\na¦\n```'), Array(4).fill('代码块里不能用'));
  assert.deepEqual(brief('---\nti¦tle: x\n---\n文'), Array(4).fill('文档开头的信息里不能用'));
  assert.deepEqual(brief('- [ ] 办¦'), ['待办里不能用', false, true, '']);
  assert.deepEqual(brief('<div>\na¦\n</div>'), Array(4).fill('网页标记里不能用'));
  // 选中的里头有能改的，就能点，只改能改的。
  assert.equal(brief('‹甲\n\n```\nx\n```\n\n乙›')[0], 0);
  assert.equal(clicked('‹甲\n\n```\nx\n```\n\n乙›', 'setHeading', 1), '# ‹甲\n\n```\nx\n```\n\n# 乙›');
});

/* ---- 随机 ---- */

const [FIRST, LAST] = (process.env.MARKDOWN_BAR_SEEDS ?? '1-4000').split('-').map(Number);
const PUNCT = /[\p{P}\p{S}]/u;

/** `messy`：掺些没配上对的记号。 */
function written(rng, messy) {
  const word = () => rng.pick(['甲乙', '“丙”', '，', '丁。', 'ab', 'c d', ' ', '1.5', '😀', '（戊）', '！']);
  const inline = (depth = 0) => Array.from({ length: 1 + rng.int(4) }, () => {
    const kind = depth > 1 ? 0 : rng.int(12);
    const inner = () => inline(depth + 1).trim() || '字';
    if (kind === 1) return `**${inner()}**`;
    if (kind === 2) return `*${inner()}*`;
    if (kind === 3) return `[${inner()}](https://x.y/${rng.int(9)})`;
    if (kind === 4) return '`k v`';
    if (kind === 5) return `~~${inner()}~~`;
    if (kind === 6) return rng.pick(['\\*', '<https://q.r>', '![图](z)', ...(messy ? ['**', '*', '](', '['] : [])]);
    return word();
  }).join('');
  const block = (deep = 0) => {
    const lead = (first, rest, text) => text.split('\n').map((line, n) => (n === 0 ? first : line === '' ? rest.trimEnd() : rest) + line).join('\n');
    switch (rng.int(deep > 1 ? 4 : 10)) {
      case 0: return `${'#'.repeat(1 + rng.int(4))} ${inline().trim()}${rng.next() < 0.2 ? ' ##' : ''}`;
      case 1: return `${inline().trim()}\n${rng.pick(['===', '---'])}`;
      case 4: return `\`\`\`\n${inline()}\n\n- x\n\`\`\``;
      case 5: return `| ${inline().replace(/\|/g, '')} | b |\n| - | - |\n| ${inline().replace(/\|/g, '')} | **d** |`;
      case 6: case 7: return Array.from({ length: 1 + rng.int(3) }, (_, n) => {
        const mark = rng.pick(['- ', '- ', '* ', `${n + 1}. `, '- [ ] ']);
        return lead(mark, ' '.repeat(mark.length > 4 ? 2 : mark.length), rng.next() < 0.3 ? block(deep + 1) : inline().trim());
      }).join('\n');
      case 8: return lead('> ', '> ', `${block(deep + 1)}${rng.next() < 0.4 ? `\n\n${block(deep + 1)}` : ''}`);
      default: return Array.from({ length: 1 + rng.int(2) }, () => inline().trim()).filter(Boolean).join('\n') || '段';
    }
  };
  let text = block();
  for (let n = rng.int(4); n > 0; n -= 1) text += (rng.next() < 0.8 ? '\n\n' : '\n') + block();
  return text;
}

const look = (list) => list.map(({ char }) => char).join('');
/** 逐字对：字、和 `same` 里说的几样都没变。 */
const unchanged = (before, after, same, fail) => {
  if (look(before) !== look(after)) fail('看得见的字变了');
  before.forEach((one, n) => {
    for (const key of same) if (one[key] !== after[n][key] && !(key === 'link' && one.link && after[n].link)) fail(`第 ${n} 个字「${one.char}」的 ${key} 变了`);
  });
};

test(`随机 ${FIRST}–${LAST}：点哪一颗都只变该变的，看得见的字一个不少，再点一下回得来`, (t) => {
  const count = {};
  const tell = (what) => void (count[what] = (count[what] ?? 0) + 1);
  const red = [];
  const each = (seed) => {
    const rng = random(seed);
    const messy = rng.next() < 0.4;
    const text = written(rng, messy);
    const from = rng.int(text.length + 1);
    const to = rng.next() < 0.35 ? from : Math.min(text.length, from + rng.int(rng.next() < 0.6 ? 12 : text.length + 1));
    const at = spotOf(text, from, to);
    const now = format.formatAt(at);
    const act = rng.pick(['bold', 'bold', 'list', 'heading', 'link', 'unlink']);
    const level = rng.int(4);
    const url = 'https://n.e/w';
    const edit = act === 'bold' ? format.toggleBold(at) : act === 'list' ? format.toggleList(at) : act === 'heading' ? format.setHeading(at, level) : act === 'link' ? format.setLink(at, url) : format.removeLink(at);
    let after = null;
    const fail = (rule) => assert.fail(`种子 ${seed} ${act}${act === 'heading' ? level : ''}：${rule}\n${JSON.stringify(shown(text, from, to))}\n${after ? JSON.stringify(shown(after.text, after.from, after.to)) : JSON.stringify(edit)}`);
    if (edit === null || typeof edit === 'string') {
      tell(`${act} 不能`);
      const no = { bold: now.bold.no, list: now.list.no, heading: now.heading.no, link: now.link.no }[act];
      if (no && edit !== no) fail(`说的是不能点（${no}），点了却是 ${edit}`);
      return;
    }
    if ({ bold: now.bold.no, list: now.list.no, heading: now.heading.no, link: now.link.no }[act]) fail('说不能点，点了却改了');
    after = applied({ text, from, to }, edit);
    const spot = spotOf(after.text, after.from, after.to);
    const want = act === 'bold' ? { bold: !now.bold.on } : act === 'list' ? { list: !now.list.on } : act === 'heading' ? { heading: level } : { link: act === 'link' ? url : null };
    // 没成的，外面看一眼就不会写进去；数一数有多少。
    if (!format.holds(at, edit, spot, want)) {
      tell(`${act} 没成${messy ? '（文档里有没配上对的）' : ''}`);
      return;
    }
    tell(act);
    const [was, is] = [visible(text), visible(after.text)];
    if (act === 'bold') {
      if (from === to && !now.bold.on) {
        if (after.text !== `${text.slice(0, from)}****${text.slice(from)}`) fail('只该放一对记号');
        return;
      }
      if (look(was).replaceAll('*', '') !== look(is).replaceAll('*', '')) fail('看得见的字变了');
      const [a, b] = [was, is].map((list) => list.filter(({ char }) => char !== '*'));
      unchanged(a, b, ['em', 'del', 'code', 'link', 'level', 'list', 'quote', 'block'].filter((key) => key !== 'block'), fail);
      if (from === to) return;
      a.forEach((one, n) => {
        const inside = one.at >= from && one.at < to;
        const { bold } = b[n];
        if (PUNCT.test(one.char) || one.code || one.whole || /[\ud800-\udfff]/.test(one.char)) return;
        if (inside && !one.link && bold === now.bold.on) fail(`选中的「${one.char}」没变`);
        // 外面的：加粗时不动；去掉时只可能连着切不开的一起去掉。
        if (!inside && !one.link && !one.em && !one.del && bold !== one.bold) fail(`没选的「${one.char}」变了`);
      });
    } else if (act === 'list' || act === 'heading') {
      unchanged(was, is, ['bold', 'em', 'del', 'code', 'link', 'quote', ...(act === 'list' ? ['level'] : ['list'])], fail);
      // 原来不在一段里的，不会并成一段（底下画线的标题几行并成一行除外）。
      was.forEach((one, n) => {
        if (n > 0 && one.block !== was[n - 1].block && is[n].block === is[n - 1].block) fail(`「${was[n - 1].char}${one.char}」并成了一段`);
      });
      const lines = [text.lastIndexOf('\n', from - 1) + 1, (text.indexOf('\n', Math.max(from, to - 1)) + 1 || text.length + 1) - 1];
      was.forEach((one, n) => {
        const picked = one.at >= lines[0] && one.at < lines[1];
        const changed = act === 'list' ? one.list !== is[n].list : one.level !== is[n].level;
        if (act === 'heading' && !picked && changed && !/Setext/.test(one.block)) fail(`没选的「${one.char}」变了`);
        if (act === 'heading' && picked && is[n].level !== level && !one.code && !/^(?:Task|TableCell|FencedCode|CodeBlock)/.test(one.block)) fail(`选中的「${one.char}」不是 ${level} 级`);
        if (act === 'list' && !now.list.on && !picked && changed && !/Setext/.test(one.block)) fail(`没选的「${one.char}」变了`);
      });
      // 再点一下，字还在、样子回到原来。
      const back = act === 'list' ? format.toggleList(spot) : format.setHeading(spot, now.heading.level ?? 0);
      if (act === 'list' && !now.list.on && back !== null && typeof back !== 'string') {
        const again = visible(applied(after, back).text);
        // 一起选中的待办，去掉列表时方框也去掉。
        if (!text.includes('[ ]') && look(again) !== look(was)) fail('再点一下，看得见的字和原来不一样');
      }
    } else {
      const [a, b] = [was, is];
      if (from !== to || act === 'unlink' || now.link.at) {
        if (!now.link.at || now.link.at.text.from !== now.link.at.at?.from) unchanged(a, b, ['bold', 'em', 'del', 'code', 'level', 'list', 'quote'], fail);
      }
    }
  };
  for (let seed = FIRST; seed <= LAST; seed += 1) {
    try {
      each(seed);
    } catch (error) {
      red.push(error.message);
    }
  }
  assert.equal(red.length, 0, `${red.length} 颗不对，前几颗：\n${red.slice(0, 6).join('\n\n')}`);
  t.diagnostic(Object.entries(count).sort().map(([key, value]) => `${key} ${value}`).join('，'));
});
