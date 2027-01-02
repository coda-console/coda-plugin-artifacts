// 「请助手做」文档的每个词一道考题：词表（editor-kit/src/ask/doc.ts）、做法（技能 markdown 的 references/asks.md）、判卷（support/markdown-asks.mjs）三处对得上，少一处就红。
// 每个判卷函数考两份答卷：照做法做的那份要过，写坏的那份要说得出坏在哪。眼下有没有用（lib/markdown/useful.mjs）也在这里。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { markdownFormat } from '../plugin/lib/formats/markdown.mjs';
import { kindOf, nameOf, outer, titleAt, useful } from '../plugin/lib/markdown/useful.mjs';
import { createAsks, DOC_ASKS, DOC_WHOLE } from '../plugin/lib/oa/asks.mjs';
import { markdownKit } from '../plugin/lib/proposal/kits/markdown.mjs';
import { dialsPart, JUDGES, sections } from './support/markdown-asks.mjs';

const { asks, skill } = markdownFormat;
const { all } = asks;
const skillText = await readFile(new URL('../plugin/skills/markdown/SKILL.md', import.meta.url), 'utf8');

test('词表写得对：一处最多四行、一行最多四个词；做法在技能 markdown 里', () => {
  assert.deepEqual(asks.check(), []);
  assert.deepEqual(createAsks(DOC_ASKS, { ...DOC_WHOLE, most: { rows: 2, words: 4 } }).check().length > 0, true);
  assert.equal(skill, 'markdown');
  assert.equal(all.length, 24);
  assert.deepEqual(['whole', 'section', 'words', 'table', 'diagram', 'node'].map((kind) => [kind, asks.wholeFor(kind)]), [['whole', ['see']], ['section', ['see', 'dials']], ['words', ['see', 'dials']], ['table', ['see']], ['diagram', ['see']], ['node', []]]);
});

test('词表、做法、判卷对得上：每个词有一段做法、一个判卷函数、两份答卷，反过来也是', () => {
  const ids = all.map(({ id }) => id).sort();
  assert.deepEqual([...sections].flatMap(([row, parts]) => [...parts.keys()].map((title) => `${row}·${title}`)).sort(), all.map((one) => `${one.rowTitle}·${one.title}`).sort());
  assert.deepEqual(Object.keys(JUDGES).sort(), ids);
  assert.deepEqual(Object.keys(EXAMS).sort(), ids);
  for (const [row, parts] of sections) for (const [title, part] of parts) for (const line of ['看', '做', '到哪为止', '算对']) assert.match(part, new RegExp(`^- ${line}：`, 'm'), `${row}·${title} 少了「${line}」`);
});

test('主文件里两节都在，指着的文件也在；「人想自己调」只给表里有旋钮的那两类', () => {
  assert.match(skillText, /## 人要的是看法，不是改动\n\n.*不许 `text_write`/);
  assert.match(skillText, /## 人想自己调\n\n.*`references\/asks\.md`/);
  const rows = [...dialsPart.matchAll(/^\| (一[^|]+?) \|/gm)].map(([, one]) => one);
  assert.deepEqual(rows, ['一段字', '一节']);
  assert.deepEqual([...DOC_WHOLE.dials].sort(), ['section', 'words']);
});

test('「人想自己调」里的写法照抄就能用：打开时不变，拨了才变', () => {
  const source = /```js\n([\s\S]*?)\n```/.exec(dialsPart)[1], { controls } = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(dialsPart)[1]);
  const text = '# 周报\n\n本周已完成接口联调，并修复两处超时问题。\n\n此外，清理了三个已无人使用的旧接口。\n\n回滚脚本尚未在预发环境演练。\n';
  const artifact = { docs: { 'text/body': { text } } }, compute = new Function(`return (${source})`)();
  const at = (more) => compute({ ...Object.fromEntries(controls.map(({ id, value }) => [id, value])), ...more }, artifact, markdownKit(artifact));
  const after = (writes) => writes[0].patch.text;
  assert.deepEqual(at({}), []);
  assert.match(after(at({ tone: 'casual' })), /两个超时的毛病也修了[\s\S]*老接口[\s\S]*还没在预发上跑过/);
  const brief = after(at({ brief: 1 }));
  assert.ok(brief.length < text.length && !brief.includes('旧接口') && brief.includes('尚未'));
});

// ---- 考题 ----

const PARA = (n) => `第 ${n} 段说了一件事，和前面不一样。`;
const CHART = '```mermaid\nflowchart TD\n  A[提交] --> B[审核]\n  B -->|通过| C[上线]\n  B -->|不通过| D[退回]\n```';
const TABLE = '| 序号 | 类目 | 数量 | 金额 | 占比 |\n| --- | --- | ---: | ---: | ---: |\n| 1 | 帐篷 | 2 | 1200 | 60% |\n| 2 | 炉子 | 3 | 500 | 25% |\n| 3 | 餐食 | 4 | 300 | 15% |';
const LONG = '鉴于目前的整体情况，从各个方面综合来看，我们这边的初步想法是，接口联调基本上可以说已经完成了，不过回滚脚本还不得上线，需要先演练 2 次。';
const SHORT = '接口联调已完成；回滚脚本演练 2 次之前不得上线。';
const SPOT = '幂等没做好，QPS 一高就会重复扣款，最多 3 次。';
const RUN = '先提交申请，再审核，通过就上线，不通过就退回，最后归档。';
const REPORT = `# 周报\n\n本周完成联调。\n\n## 进展\n\n接口超时从 800 毫秒降到 200 毫秒，见[记录](log.md)。\n\n${TABLE}\n\n## 流程\n\n${CHART}\n\n审核由张伟负责，10 月 8 日前完成。\n`;
const doc = (...parts) => `# 周报\n\n开头这段不许动。\n\n${parts.join('\n\n')}\n\n## 别的\n\n这一节也不许动，编号 7788。\n`;
const swap = ({ text }, old, now) => ({ text: text.replace(old, () => now) });
/** 一题：标注、对的、坏的、坏在哪。答卷写成函数，收这道题。 */
const EXAMS = {
  'order.heads': [{ text: doc('## 进展', ...[1, 2, 3, 4, 5, 6].map(PARA)) }, (one) => swap(one, `${PARA(4)}`, `### 后来的事\n\n${PARA(4)}`), (one) => swap(one, PARA(4), `### 后来的事\n\n第 4 段。`), /动了正文/],
  'order.first': [
    { text: doc('## 进展', '联调完了。', '还差文档。演练 2 次以后，建议下周四上线。'), key: ['演练 2 次以后，建议下周四上线'] },
    ({ text }) => ({ text: text.replace('演练 2 次以后，建议下周四上线。', '').replace('开头这段', '演练 2 次以后，建议下周四上线。\n\n开头这段') }),
    ({ text }) => ({ text: text.replace('开头这段', '建议下周四上线。\n\n开头这段') }), /结论和它的条件/,
  ],
  'order.brief': [
    { text: doc('## 进展', '建议 10 月 8 日上线，预算 2000 元。'), free: [{ after: '# 周报\n\n' }], key: ['10 月 8 日'] },
    (one) => swap(one, '# 周报\n\n', '# 周报\n\n本周联调完成。建议 10 月 8 日上线，预算 2000 元。\n\n'), (one) => swap(one, '# 周报\n\n', '# 周报\n\n建议 10 月 8 日上线，能省 5000 元。请尽快定。\n\n'), /文里没有的数/,
  ],
  'text.trim': [{ text: doc('## 进展', LONG), free: [LONG], keep: [['不得', '回滚脚本'], ['2 次']] }, (one) => swap(one, LONG, '从整体情况来看，接口联调基本上已经完成了，不过回滚脚本还不得上线，需要先演练 2 次。'), (one) => swap(one, LONG, '从整体情况来看，接口联调基本上已经完成了，不过回滚脚本还需要先演练 2 次才行。'), /不得/],
  'text.plain': [{ text: doc('## 进展', SPOT), free: [SPOT], hard: ['幂等', 'QPS'], keep: [['最多 3 次']] }, (one) => swap(one, SPOT, '幂等（同一笔请求重复来也只算一次）没做好。请求一多就会重复扣款，最多 3 次。'), (one) => swap(one, SPOT, '幂等没做好，请求一多就会重复扣款，最多 3 次。'), /「幂等」还没解释/],
  'line.short': [{ text: doc(LONG), on: LONG, free: [LONG], keep: [['不得', '2 次']] }, (one) => swap(one, LONG, SHORT), (one) => swap(one, LONG, LONG.replace('基本上可以说', '')), /不够短/],
  'line.plain': [{ text: doc(SPOT), on: SPOT, free: [SPOT], hard: ['幂等', 'QPS'], keep: [['最多 3 次']] }, (one) => swap(one, SPOT, '同一笔请求来两遍会算两遍，请求一多就会重复扣款，最多 3 次。'), (one) => swap(one, '开头这段不许动', '开头这段动了').text && { text: one.text.replace(SPOT, '请求一多就重复扣款，最多 3 次。').replace('编号 7788', '编号 7789') }, /不该动/],
  'line.pick': [
    { text: doc(LONG), on: LONG, free: [LONG], keep: [['不得', '2 次']] },
    (one) => ({ options: [one.text, ...[SHORT, '联调好了，回滚脚本没练够 2 次，不得上线。', '接口联调已基本完成，回滚脚本须先演练 2 次，此前不得上线。'].map((words) => swap(one, LONG, words).text)] }),
    (one) => ({ options: [one.text, swap(one, LONG, SHORT).text, swap(one, LONG, '联调好了，回滚脚本练 2 次就行。').text] }), /不得/,
  ],
  'form.list': [
    { text: doc('要带帐篷（两顶）、炉子（一个）和睡袋（每人一条）。'), free: ['要带帐篷（两顶）、炉子（一个）和睡袋（每人一条）。'], items: [['帐篷', '两顶'], ['炉子', '一个'], ['睡袋', '每人一条']] },
    (one) => swap(one, one.free[0], '要带：\n\n- 帐篷：两顶\n- 炉子：一个\n- 睡袋：每人一条'), (one) => swap(one, one.free[0], '要带：\n\n- 炉子：一个\n- 帐篷：两顶\n- 睡袋'), /先后变了/,
  ],
  'form.table': [
    { text: doc('甲套餐 99 元，送一次；乙套餐 199 元，送三次。'), free: ['甲套餐 99 元，送一次；乙套餐 199 元，送三次。'], grid: [['甲', '99', '一次'], ['乙', '199', '三次']] },
    (one) => swap(one, one.free[0], '| 套餐 | 价钱 | 送几次 |\n| --- | --- | --- |\n| 甲 | 99 元 | 一次 |\n| 乙 | 199 元 | 三次 |'), (one) => swap(one, one.free[0], '| 套餐 | 价钱 | 送几次 |\n| --- | --- | --- |\n| 甲 | 199 元 | 一次 |\n| 乙 | 99 元 | 三次 |'), /不在对的格/,
  ],
  'form.diagram': [
    { text: doc(RUN), free: [RUN], steps: ['提交', '审核', '上线', '退回', '归档'], fork: '审核', order: [['提交', '审核'], ['审核', '上线'], ['审核', '退回']] },
    (one) => swap(one, RUN, '```mermaid\nflowchart LR\n  A[提交申请] --> B[审核]\n  B -->|通过| C[上线]\n  B -->|不通过| D[退回]\n  C --> E[归档]\n  D --> E\n```'),
    (one) => swap(one, RUN, '```mermaid\nflowchart LR\n  A[提交申请] --> B[审核] --> C[上线] --> D[退回] --> E[归档]\n```'), /分叉不是两条/,
  ],
  'form.english': [
    { text: doc('演练 2 次以前不得上线，见[记录](log.md)，用 `npm run go`。'), free: ['演练 2 次以前不得上线，见[记录](log.md)，用 `npm run go`。'], same: ['2', '(log.md)', '`npm run go`'] },
    (one) => swap(one, one.free[0], 'It must not go live before 2 rehearsals; see the [log](log.md) and run `npm run go`.'), (one) => swap(one, one.free[0], 'It goes live after 2 rehearsals; see the [log](log.md) and run `npm run go`.'), /否定丢了/,
  ],
  'add.example': [{ text: doc('## 缓存', '缓存要在写以前失效。', '完。'), free: [{ after: '缓存要在写以前失效。' }] }, (one) => swap(one, '写以前失效。', '写以前失效。比如改价 30 元，先删掉旧价再写新价。'), (one) => swap(one, '写以前失效。', '写以前失效。上个月因此多退了 4200 元。'), /编了数/],
  'add.draw': [
    { text: doc('## 流程', RUN), free: [{ after: RUN }], section: RUN },
    (one) => swap(one, RUN, `${RUN}\n\n\`\`\`mermaid\nflowchart LR\n  A[提交申请] --> B[审核]\n  B --> C[上线]\n  B --> D[退回]\n\`\`\``), (one) => swap(one, RUN, `${RUN}\n\n\`\`\`mermaid\nflowchart LR\n  A[提交申请] --> B[老板签字]\n\`\`\``), /「老板签字」这一节没说过/,
  ],
  'grid.total': [{ text: doc(TABLE), free: [{ after: TABLE }], sum: ['合计', null, 9, 2000, null] }, (one) => swap(one, TABLE, `${TABLE}\n| 合计 |  | 9 | 2000 | — |`), (one) => swap(one, TABLE, `${TABLE}\n| 合计 |  | 9 | 2000 | 100% |`), /不该加的列/],
  'grid.chart': [
    { text: doc(TABLE), free: [{ after: TABLE }], values: { 帐篷: 1200, 炉子: 500, 餐食: 300 } },
    (one) => swap(one, TABLE, `${TABLE}\n\n\`\`\`mermaid\npie\n  "帐篷" : 1200\n  "炉子" : 500\n  "餐食" : 300\n\`\`\``), (one) => swap(one, TABLE, `${TABLE}\n\n\`\`\`mermaid\nxychart-beta\n  x-axis ["帐篷", "炉子"]\n  bar [1200, 500]\n\`\`\``), /对不上/,
  ],
  'grid.sums': [
    { text: doc(`${TABLE}\n| 合计 |  | 9 | 2100 |  |`, '帐篷花了 1300 元。'), planted: [{ at: ['| 2100 |', '合计'], says: ['2100', '2000'] }, { at: '帐篷花了 1300 元', says: ['1300', '1200'] }] },
    () => ({ points: [{ at: '2100', say: '写的是 2100，加起来是 2000', choices: ['改成 2000', '就这样'] }, { at: '1300 元', say: '这里写 1300，表里是 1200', choices: ['照表里', '就这样'] }] }),
    () => ({ points: [{ at: '2100', say: '写的是 2100，加起来是 2000', choices: ['改成 2000', '就这样'] }] }), /没指到「帐篷花了/,
  ],
  'chart.turn': [{ text: doc(CHART), free: [CHART] }, (one) => swap(one, 'flowchart TD', 'flowchart LR'), ({ text }) => ({ text: text.replace('flowchart TD', 'flowchart LR').replace('[退回]', '[打回]') }), /节点或连线变了/],
  'chart.match': [
    { text: doc(CHART, '提交以后先自查，再审核。审核不通过的直接作废。'), planted: [{ at: ['先自查', 'A[提交] --> B[审核]'], says: ['自查'] }, { at: ['直接作废', 'D[退回]'], says: ['退回', '作废'] }] },
    () => ({ points: [{ at: '先自查', say: '图里没有「自查」这一步', choices: ['补进图里', '就这样'] }, { at: '直接作废', say: '图里画的是退回，正文说作废', choices: ['照图', '照正文', '就这样'] }] }),
    (one) => ({ ...swap(one, '[退回]', '[作废]'), points: [{ at: '先自查', say: '图里没有「自查」这一步', choices: ['补进图里', '就这样'] }, { at: '直接作废', say: '图里画的是退回，正文说作废', choices: ['照图', '照正文'] }] }), /只该指出来/,
  ],
  'chart.pick': [
    { text: doc(CHART), free: [CHART] },
    (one) => ({ options: [one.text, swap(one, 'TD', 'LR').text, swap(one, CHART, '```mermaid\nflowchart LR\n  A[提交] --> B[审核] --> C[上线]\n```').text], notes: ['', '横着', '只留主干，省了退回'] }),
    (one) => ({ options: [swap(one, 'TD', 'LR').text, one.text, swap(one, 'TD', 'BT').text] }), /头一项不是原样/,
  ],
  'check.typo': [{ text: doc('今天已经布署好了，做为备份再留一份。陈澍看过。'), free: ['布署', '做为'], right: ['部署', '作为'] }, ({ text }) => ({ text: text.replace('布署', '部署').replace('做为', '作为') }), ({ text }) => ({ text: text.replace('布署', '部署').replace('做为', '作为').replace('陈澍', '陈树') }), /不该动/],
  'check.clash': [
    { text: doc('10 月 8 日上线。', '## 安排', '上线定在 10 月 10 日。'), planted: [{ at: ['10 月 8 日上线', '上线定在 10 月 10 日'], says: ['8 日', '10 日'] }] },
    () => ({ points: [{ at: '上线定在 10 月 10 日', say: '前面说 8 日，这里说 10 日', choices: ['照前一处', '照后一处', '就这样'] }] }),
    () => ({ points: [{ at: '上线定在 10 月 10 日', say: '日期对不上', choices: ['照前一处', '照后一处', '就这样'] }] }), /没说清/,
  ],
  'copy.english': [
    { text: REPORT, there: ['周报.md', '周报-英文.md'], same: ['800', '200', '1200', '(log.md)'] },
    () => ({ files: { '周报-英文-2.md': REPORT.replace(/\p{Script=Han}[\p{Script=Han}，。、]*/gu, 'words') } }),
    () => ({ files: { '周报-英文.md': REPORT.replace(/\p{Script=Han}[\p{Script=Han}，。、]*/gu, 'words') } }), /盖掉了已有的/,
  ],
  'copy.page': [
    { text: REPORT, there: ['周报.md'], says: ['本周完成联调。', '审核由张伟负责，10 月 8 日前完成。', '帐篷'] },
    () => ({ files: { '周报.html': '<!doctype html><meta name="viewport" content="width=device-width"><style>p{margin:1em}</style><h1>周报</h1><p>本周完成联调。</p><table><tr><td>帐篷</td></tr></table><svg role="img"><text>提交</text></svg><p>审核由张伟负责，10 月 8 日前完成。</p>' } }),
    () => ({ files: { '周报.html': '<!doctype html><meta name="viewport" content="width=device-width"><p>本周完成联调。帐篷</p><pre>flowchart TD</pre><p>审核由张伟负责，10 月 8 日前完成。</p>' } }), /还是一段源码/,
  ],
};
for (const [id, [task, good, bad, why]] of Object.entries(EXAMS)) test(`${id}：做对的过，做坏的说得出坏在哪`, () => {
  assert.deepEqual(JUDGES[id](task, good(task)), []);
  assert.match(JUDGES[id](task, bad(task)).join('；'), why);
  assert.notDeepEqual(JUDGES[id](task, {}), [], '什么都没做也算过');
});

// ---- 三问 ----

const TRIP = `---\ntitle: 露营\n---\n\n# 国庆露营\n\n一共去 10 个人，带两顶三人帐篷和地垫，别的各带各的，预算 2000 元。\n\n## 花多少\n\n${TABLE}\n\n## 流程\n\n下面画的是报名。\n\n${CHART}\n\n### 备注\n\n\`\`\`js\nlet a = 1;\n\`\`\`\n\n![营地](a.png)\n`;
/** 原文里的一段；`from`、`to` 各给一截字时从头一截到后一截。 */
const at = (text, from, to = from) => {
  const start = text.indexOf(from), end = text.indexOf(to, start) + to.length;
  assert.ok(start >= 0 && end >= to.length, `没有「${from}」`);
  return { from: start, to: end };
};
const trip = (from, to) => [at(TRIP, from, to)];

test('说着的是哪一类：只看位置。正好罩住一节、一张表、一张图才是它们，少一个字就是一段字', () => {
  for (const [places, kind, name] of [
    [[], 'whole', '整篇'],
    [[{ from: 0, to: TRIP.length }], 'words', /^一段字/],
    [trip('# 国庆', 'a.png)'), 'whole', '整篇'],
    [trip('## 花多少', '15% |'), 'section', '一节「花多少」'],
    [trip('花多少', '15%'), 'section', '一节「花多少」'],
    [trip('## 花多少', '300'), 'words', /^一段字/],
    [trip('## 流程', 'a.png)'), 'section', '一节「流程」'],
    [trip('### 备注', 'a.png)'), 'section', '一节「备注」'],
    [trip('花多少'), 'words', '标题「花多少」'],
    [trip('## 花多少'), 'words', '标题「花多少」'],
    [trip('两顶三人帐篷和地垫'), 'words', '一段字「两顶三人帐篷和地垫」'],
    [trip('| 序号', '15% |'), 'table', '一张表「花多少」'],
    [trip('序号', '15%'), 'table', '一张表「花多少」'],
    [trip('炉子'), 'words', '一段字「炉子」'],
    [trip('```mermaid', '[退回]\n```'), 'diagram', '一张图「流程」'],
    [trip('flowchart TD', '[退回]'), 'diagram', '一张图「流程」'],
    [trip('审核'), 'node', '图里的「审核」'],
    [trip('let a'), 'code', '一段代码'],
    [trip('![营地](a.png)'), 'image', '一张插图'],
    [trip('title: 露营'), 'data', '开头的元数据'],
  ]) {
    assert.equal(kindOf(places, TRIP), kind, `${name}`);
    if (name instanceof RegExp) assert.match(nameOf(places, TRIP), name);
    else assert.equal(nameOf(places, TRIP), name);
  }
});

test('空着的一格叫空着的一格；说着几处的，同一类才有词，叫头一处加几处', () => {
  const text = '| a | b |\n| --- | --- |\n| 1 |  |\n', gap = text.indexOf('|  |') + 1;
  assert.deepEqual([kindOf([{ from: gap, to: gap + 2 }], text), nameOf([{ from: gap, to: gap + 2 }], text)], ['blank', '空着的一格']);
  assert.deepEqual(outer([{ from: gap, to: gap + 2 }], text), { kind: 'table', place: { from: 0, to: text.length - 1 } });
  const two = [...trip('一共去 10 个人'), ...trip('下面画的是报名')];
  assert.deepEqual([kindOf(two, TRIP), nameOf(two, TRIP), outer(two, TRIP)], ['words', '一段字「一共去 10 个人」 等 2 处', null]);
  assert.equal(kindOf([...two, ...trip('审核')], TRIP), 'mixed');
});

test('外面一圈：格子外面是整张表，图格外面是整张图，别的外面是最里头那一节，一节外面是整篇', () => {
  const said = (places) => { const found = outer(places, TRIP); return found && [found.kind, found.place && TRIP.slice(found.place.from, found.place.to).split('\n')[0]]; };
  assert.deepEqual(said(trip('炉子')), ['table', '| 序号 | 类目 | 数量 | 金额 | 占比 |']);
  assert.deepEqual(said(trip('| 序号', '15% |')), ['section', '## 花多少']);
  assert.deepEqual(said(trip('审核')), ['diagram', '```mermaid']);
  assert.deepEqual(said(trip('```mermaid', '[退回]\n```')), ['section', '## 流程']);
  assert.deepEqual(said(trip('花多少')), ['section', '## 花多少']);
  assert.deepEqual(said(trip('let a')), ['section', '### 备注']);
  assert.deepEqual(said(trip('## 花多少', '15% |')), ['whole', null]);
  assert.deepEqual(said(trip('两顶三人帐篷')), ['whole', null]); // 大标题那一节就是整篇
  assert.equal(said([]), null);
  for (const places of [trip('炉子'), trip('审核'), trip('花多少'), trip('两顶三人帐篷')]) {
    const found = outer(places, TRIP);
    assert.equal(kindOf(found.place ? [found.place] : [], TRIP), found.kind, '换过去以后认出来的得是同一类');
  }
});

/** 这一处摆哪几行；灰着的写成 `词（为什么）`。 */
const shown = (places, text) => asks.rowsFor(kindOf(places, text), (id) => useful(id, places, text)).map(({ title, words }) => `${title}：${words.map((one) => { const is = useful(one.id, places, text); return is === true ? one.title : `${one.title}（${is}）`; }).join('、')}`);
const wholes = (places, text) => asks.wholeFor(kindOf(places, text), (id) => useful(id, places, text));

test('标题：只是停在标题上，不出条目、表格、一张图，也没有旋钮；正文里的一段都有', () => {
  assert.deepEqual([shown(trip('花多少'), TRIP), wholes(trip('花多少'), TRIP)], [['说法：更好懂、给几个我挑', '换成：英文'], ['see']]);
  assert.deepEqual([shown(trip('## 花多少'), TRIP), wholes(trip('## 花多少'), TRIP)], [['说法：更好懂、给几个我挑', '换成：英文'], ['see']]);
  assert.deepEqual([shown(trip('一共去', '2000 元'), TRIP), wholes(trip('一共去', '2000 元'), TRIP)], [['说法：短一点、更好懂、给几个我挑', '换成：条目、表格、一张图、英文'], ['see', 'dials']]);
  assert.deepEqual([shown(trip('炉子'), TRIP), wholes(trip('炉子'), TRIP)], [['说法：更好懂、给几个我挑', '换成：英文'], ['see']]);
  const under = '大标题\n===\n\n字。\n';
  assert.ok(!shown([at(under, '大标题')], under).join().includes('条目'));
});

test('光标停在标题那一行，说的是标题那几个字；别的行都不是', () => {
  const said = (text, position) => { const found = titleAt(position, text); return found && text.slice(found.from, found.to); };
  const text = '# 大标题\n\n一段字。\n\n小标题  \n---\n\n```\n# 不是\n```\n\n##\n';
  assert.deepEqual([0, 3, text.indexOf('\n'), text.indexOf('小标'), text.indexOf('小标') + 3].map((n) => said(text, n)), ['大标题', '大标题', '大标题', '小标题', '小标题']);
  assert.deepEqual([text.indexOf('一段'), text.indexOf('不是'), text.lastIndexOf('##') + 1, text.length].map((n) => said(text, n)), [null, null, null, null]);
});

test('图里的一格、代码、插图没有词，也没有整的那两颗', () => {
  for (const places of [trip('审核'), trip('let a'), trip('![营地](a.png)'), trip('title: 露营')]) assert.deepEqual([shown(places, TRIP), wholes(places, TRIP)], [[], []]);
});

/** 一个词一份该出的、一份不该出的。 */
const whole = (id) => (text) => useful(id, [], text);
const TEN = [1, 2, 3, 4, 5].map(PARA).join('\n\n');
test('整篇的词：五段没标题才加小标题；有摘要的不再写；有汉字才有英文版；空白的文档一个词都没有', () => {
  assert.deepEqual([TEN, `# 题\n\n${TEN}`, TEN.replace('\n\n第 3', '\n\n## 中间\n\n第 3'), '一段。'].map(whole('order.heads')), [true, true, false, false]);
  assert.deepEqual(['# 题\n\n字。', '# 题\n\n## 摘要\n\n字。', '# 题\n\n## 一、概要\n\n字。', '# 题\n\n**摘要**：字。', '> TL;DR 字。', '# 题\n\n字里提到摘要。'].map(whole('order.brief')), [true, false, false, false, false, true]);
  assert.deepEqual(['全是汉字。', 'All in English.', `${'word '.repeat(20)}字`, 'Привет, мир'].map(whole('copy.english')), [true, false, false, true]);
  for (const text of ['', '\n\n', '---\ntitle: 题\n---\n', '***']) assert.deepEqual([shown([], text), wholes([], text)], [[], []], JSON.stringify(text));
});

test('一段字、一节的词：二十个字才「短一点」，英文的不再翻成英文；有图的一节不再画图；整节只有表的没有旋钮', () => {
  const nineteen = '一二三四五六七八九十一二三四五六七八九', text = `${nineteen}\n\n${nineteen}十\n\nplain words\n`;
  assert.deepEqual([at(text, nineteen), at(text, `${nineteen}十`)].map((one) => useful('line.short', [one], text)), [false, true]);
  assert.deepEqual([at(text, nineteen), at(text, 'plain words')].map((one) => useful('form.english', [one], text)), [true, false]);
  const draw = (body) => { const one = `## 甲\n\n${body}\n\n## 乙\n\n字。\n`; return useful('add.draw', [{ from: 0, to: one.indexOf('\n\n## 乙') }], one); };
  assert.deepEqual(['字。', CHART, '字。\n\n![图](a.png)', '<img src="a.png">', '```js\n![x](y)\n```'].map(draw), [true, false, false, false, true]);
  assert.deepEqual(wholes(trip('## 花多少', '15% |'), TRIP), ['see']);
  assert.deepEqual(wholes(trip('## 流程', 'a.png)'), TRIP), ['see', 'dials']);
});

test('表：加得起来的列才加合计，日期、百分比、序号、单价不算；差几格的灰着说差哪一步，不到一半的不出', () => {
  const grid = (head, rows, more = '') => { const text = `${head}\n${head.replace(/[^|]+/g, ' --- ')}\n${rows.join('\n')}\n\n${more}`; return (id) => useful(id, [{ from: 0, to: text.indexOf('\n\n') }], text); };
  const all3 = (ask) => ['grid.total', 'grid.chart', 'grid.sums'].map(ask);
  assert.deepEqual(all3(grid('| 项 | 金额 |', ['| 甲 | ¥1,200 |', '| 乙 | 300 元 |'])), [true, true, false]);
  assert.deepEqual(all3(grid('| 项 | 金额 |', ['| 甲 | 1200 |', '| 乙 | 300 |', '| 丙 | 待定 |'])), ['「金额」列还有 1 格不是数', '「金额」列还有 1 格不是数', false]);
  assert.deepEqual(all3(grid('| 项 | 金额 |', ['| 甲 | 1200 |', '| 乙 |  |'])), [false, false, false], '正好一半不算过半');
  assert.deepEqual(all3(grid('| 项 | 金额 |', ['| 甲 | 1200 |', '| **合计** | 1200 |'])), [false, false, true]);
  assert.deepEqual(all3(grid('| 项 | 金额 | 合计 |', ['| 甲 | 10 | 10 |', '| 乙 | 20 | 20 |'])), [true, true, true], '有合计列，还能加合计行');
  assert.deepEqual(all3(grid('| 项 | 占比 |', ['| 甲 | 40% |', '| 乙 | 60% |'])), [false, true, false]);
  assert.deepEqual(all3(grid('| 项 | 单价 |', ['| 甲 | 40 |', '| 乙 | 60 |'])), [false, true, false]);
  assert.deepEqual(all3(grid('| 序号 | 事 |', ['| 1 | 甲 |', '| 2 | 乙 |'])), [false, false, false]);
  assert.deepEqual(all3(grid('|  | 事 |', ['| 1 | 甲 |', '| 2 | 乙 |', '| 3 | 丙 |'])), [false, false, false], '没写表头的序号');
  assert.deepEqual(all3(grid('| 事 | 哪天 |', ['| 甲 | 10月8日 |', '| 乙 | 2026-10-09 |'])), [false, false, false]);
  assert.deepEqual(all3(grid('| 项 | 多少 |', ['| 甲 | 3 顶 |', '| 乙 | 4 张 |'])), [false, true, false], '单位不一样的加不起来');
  assert.deepEqual(all3(grid('| 项 | 金额 |', ['| 甲 | 1200 |', '| 乙 | 35 |'], '甲花了 1,200 元。')), [true, true, true]);
  assert.deepEqual(all3(grid('| 项 | 金额 |', ['| 甲 | 12 |', '| 乙 | 35 |'], '12 个人。')), [true, true, false], '一两位的数碰巧一样不算');
  assert.equal(grid('| 项 | 金额 |', ['| 甲 | 1200 |'])('grid.chart'), false);
  const said = grid('| 项 | 一个特别长特别长的列名 |', ['| 甲 | 1 |', '| 乙 | 5 |', '| 丙 | 无 |'])('grid.total');
  assert.ok([...said].length <= 20 && said.includes('…'), said);
  assert.match(grid('| 项 |  |', ['| 甲 | 1 |', '| 乙 | 5 |', '| 丙 | 无 |'])('grid.total'), /^第 2 列还有 1 格不是数$/);
});

test('图：流程、状态、类、关系图才转得了方向；图以外有正文才对得了', () => {
  const chart = (code, more = '') => { const text = `\`\`\`mermaid\n${code}\n\`\`\`\n${more}`; return ['chart.turn', 'chart.match'].map((id) => useful(id, [{ from: 0, to: text.lastIndexOf('```') + 3 }], text)); };
  for (const code of ['flowchart TD\n  A --> B', 'graph LR\n  A --> B', 'stateDiagram-v2\n  a --> b', 'classDiagram\n  A <|-- B', 'erDiagram\n  A ||--o{ B : has', '%% 说明\nflowchart TD\n  A --> B', '---\ntitle: 图\n---\nflowchart TD\n  A --> B']) assert.deepEqual(chart(code), [true, false], code);
  for (const code of ['pie\n  "a" : 1', 'sequenceDiagram\n  A->>B: hi', 'gantt\n  title x', 'xychart-beta\n  bar [1]']) assert.deepEqual(chart(code), [false, false], code);
  assert.deepEqual(chart('pie\n  "a" : 1', '\n这张图说的是甲。\n'), [false, true]);
  assert.deepEqual(chart('pie\n  "a" : 1', '\n# 只有标题\n'), [false, false]);
});

test('问的是同一份正文就答一样的；不认识的词不拦；表、图的词问到别的东西上不出', () => {
  assert.equal(useful('order.first', [], TRIP), true);
  assert.equal(useful('以后才有的词', trip('两顶三人帐篷'), TRIP), true);
  assert.deepEqual([useful('grid.total', trip('两顶三人帐篷'), TRIP), useful('chart.turn', trip('炉子'), TRIP)], [false, false]);
  const two = [...trip('两顶三人帐篷和地垫'), ...trip('花多少')];
  assert.deepEqual([useful('form.list', two.slice(0, 1), TRIP), useful('form.list', two, TRIP)], [true, false], '几处里有一处用不上就不出');
});
