// kit.rewrite（语气 × 长短）、认「现在是哪一种」、标题序号，和试跑脚本对应的几项检查。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { applyWrites } from '../plugin/lib/proposal/apply.mjs';
import { markdownKit } from '../plugin/lib/proposal/kits/markdown.mjs';
import { createRunner } from '../plugin/lib/proposal/sandbox.mjs';
import { checkProposal, defaultInputs, LIMITS } from '../plugin/lib/proposal/schema.mjs';
import { nodeSpawn } from '../plugin/lib/node-spawn.mjs';
import { ALL, STYLE, WEEKLY } from './support/markdown-examples.mjs';
import { GOLDEN, NOTICE, ORIGINAL, PANEL, REWRITTEN } from './support/notice-panel.mjs';
import { PLUGIN, tempDir } from './support/mock-coda.mjs';

const PATH = 'text/body';
const kitOf = (text) => markdownKit({ docs: { [PATH]: { text } } });
const applied = (text, writes) => applyWrites({ [PATH]: { text } }, writes, { isPath: (path) => path === PATH }).changed.get(PATH)?.text ?? text;
/** 和隔离运行里一样：算完过一遍 settle，回答改完的全文。 */
const run = (text, compute) => {
  const kit = kitOf(text);
  return applied(text, kit.settle(compute(kit)));
};
const rewrite = (text, rows, want) => run(text, (kit) => kit.rewrite(rows, want));

// ---- rewrite ----

const DOC = '# 通知\n\n请各部门按时提交。\n材料交到前台。\n顺手带上工牌。\n';
const ROWS = [
  { official: ['请各部门按时提交。', '请按时提交。'], casual: ['大家记得按时交啊。', '记得按时交。'], at: 0.3 },
  { official: ['材料交到前台。', '交前台。', ''], casual: '东西放前台就行。', at: [0.4, 0.8] },
  { official: ['顺手带上工牌。', ''], at: 0.6 },
];

test('rewrite：语气换过去，长短按各行的 at 走，空串是删掉', () => {
  assert.equal(rewrite(DOC, ROWS, { tone: 'casual' }), '# 通知\n\n大家记得按时交啊。\n东西放前台就行。\n顺手带上工牌。\n');
  assert.equal(rewrite(DOC, ROWS, { brief: 0.3 }), DOC.replace('请各部门按时提交。', '请按时提交。'));
  assert.equal(rewrite(DOC, ROWS, { brief: 0.5 }), '# 通知\n\n请按时提交。\n交前台。\n顺手带上工牌。\n');
  assert.equal(rewrite(DOC, ROWS, { brief: 1 }), '# 通知\n\n请按时提交。\n');
  // 某种语气没写的行沿用它现在那种：只跟着变短。
  assert.equal(rewrite(DOC, ROWS, { tone: 'casual', brief: 1 }), '# 通知\n\n记得按时交。\n东西放前台就行。\n');
  // 都停在打开时的值：什么都不写。
  assert.deepEqual(kitOf(DOC).rewrite(ROWS, { tone: null, brief: 0 }), []);
  assert.deepEqual(kitOf(DOC).rewrite(ROWS), []);
});

test('rewrite：at 不写就平分，只写第一个时剩下的在它和 1 之间平分', () => {
  const at = (threshold, brief) => rewrite('甲甲甲甲。\n', { one: ['甲甲甲甲。', '甲甲。', '甲。'], ...(threshold === undefined ? {} : { at: threshold }) }, { brief });
  assert.deepEqual([0.3, 0.34, 0.66, 0.67].map((brief) => at(undefined, brief)), ['甲甲甲甲。\n', '甲甲。\n', '甲甲。\n', '甲。\n']);
  assert.deepEqual([0.19, 0.2, 0.59, 0.6].map((brief) => at(0.2, brief)), ['甲甲甲甲。\n', '甲甲。\n', '甲甲。\n', '甲。\n']);
});

test('rewrite：没动的那个控件保持文里现在的样子——采纳过、面板重开之后也是', () => {
  // 两种语气长的写法相同、短的不同：单看那一行分不出是哪种，跟别的行走。
  const rows = [
    { official: '请各部门按时提交。', plain: '请大家按时交。' },
    { official: ['分机 8012。', '电话 8012。'], plain: ['分机 8012。', '打 8012。'] },
  ];
  const adopted = rewrite('请各部门按时提交。\n分机 8012。\n', rows, { tone: 'plain' });
  assert.equal(adopted, '请大家按时交。\n分机 8012。\n');
  assert.equal(rewrite(adopted, rows, { brief: 1 }), '请大家按时交。\n打 8012。\n');
  // 长短只往短里走：采纳过短的，滑块停在低处不会变回长的；换语气时保持短。
  const short = rewrite(adopted, rows, { brief: 1 });
  assert.deepEqual(kitOf(short).rewrite(rows, { brief: 0.1 }), []);
  assert.equal(rewrite(short, rows, { tone: 'official' }), '请各部门按时提交。\n电话 8012。\n');
});

test('rewrite：认不出的行不动；写错的行和语气说得清', () => {
  assert.equal(rewrite('人改过的一句。\n材料交到前台。\n', ROWS, { tone: 'casual', brief: 0.1 }), '人改过的一句。\n东西放前台就行。\n');
  const kit = kitOf(DOC);
  assert.throws(() => kit.rewrite(ROWS, { tone: 'formal' }), /没有一行写了「formal」这种语气（写了的有：official、casual）/);
  assert.throws(() => kit.rewrite(['请按时提交。'], {}), /第 1 行要是 \{ 语气: 写法/);
  assert.throws(() => kit.rewrite([{ a: 3 }], {}), /第 1 行的 a 要是一句写法/);
  assert.throws(() => kit.rewrite([{ a: [''] }], {}), /一句写法也没有/);
  assert.throws(() => kit.rewrite([{ a: '交', at: '0.5' }], {}), /at 要是数/);
  assert.throws(() => kitOf('交前台。\n交前台。\n').rewrite([{ a: '交前台。', b: '放前台。' }], { tone: 'b' }), /出现 2 次/);
});

test('rewrite：正文和预写的写法是 CRLF 还是 LF 都一样认（语气、长短），写出去沿用正文的换行', () => {
  const HEAD = '开头。\n\n- 甲\n- 乙\n\n';
  const tail = '\n\n结尾。\n';
  const rows = [{ neutral: ['第一行\n第二行', '第一\n第二'], short: ['一行\n二行', '一\n二'] }];
  const as = (text, eol) => text.replaceAll('\n', eol);
  const written = (eol) => rows.map((row) => Object.fromEntries(Object.entries(row).map(([tone, list]) => [tone, list.map((one) => as(one, eol))])));
  for (const body of ['\r\n', '\n']) {
    for (const given of ['\r\n', '\n']) {
      const label = `正文 ${JSON.stringify(body)}，写法 ${JSON.stringify(given)}`;
      const doc = (middle) => as(`${HEAD}${middle}${tail}`, body);
      const original = doc('第一行\n第二行');
      const switched = rewrite(original, written(given), { tone: 'short' });
      assert.equal(switched, doc('一行\n二行'), label);
      assert.equal(rewrite(switched, written(given), { tone: 'neutral' }), original, label);
      // 长短档位：短的一档认得出是短的一档，换语气保持短，滑块停在低处不变回长的。
      const short = rewrite(original, written(given), { brief: 1 });
      assert.equal(short, doc('第一\n第二'), label);
      assert.deepEqual(kitOf(short).rewrite(written(given), { brief: 0.1 }), [], label);
      assert.equal(rewrite(short, written(given), { tone: 'short' }), doc('一\n二'), label);
      assert.deepEqual(kitOf(original).rewrite(written(given), { tone: 'neutral' }), [], label);
    }
  }
});

// ---- 取最长的匹配 ----

test('「其他」是「其他事项」的一段时认长的：wording、cut、replace、count、which、rewrite', () => {
  const doc = '## 四、其他事项\n\n其他事项另行通知。\n';
  const names = { short: '其他', long: '其他事项' };
  const heads = { short: '## 其他', long: '## 其他事项' };
  const kit = kitOf(doc);
  assert.equal(kit.which(heads), 'long');
  assert.equal(kit.which(['## 其他', '## 其他事项']), 1);
  assert.equal(kit.which({ a: '没有这句', b: '也没有' }), null);
  // 整行标题的引文只认整个标题。
  assert.equal(kit.count('## 其他'), 0);
  assert.equal(kit.count('## 四、其他'), 0);
  assert.equal(kit.count(heads), 1);
  assert.equal(run(doc, (one) => one.wording([heads], 'short')), doc.replace('## 四、其他事项', '## 四、其他'));
  assert.equal(run(doc, (one) => one.rewrite([{ a: '## 其他', b: '## 其他事项' }], { tone: 'a' })), doc.replace('## 四、其他事项', '## 四、其他'));
  assert.throws(() => kit.replace('## 其他', '## 别的'), /找不到/);
  // 正文里同一处话的几种写法。
  const body = '请联系行政部门。\n';
  const forms = { a: '联系行政部', b: '联系行政部门' };
  assert.equal(kitOf(body).which(forms), 'b');
  assert.equal(kitOf(body).count(forms), 1);
  assert.equal(run(body, (one) => one.wording(forms, 'a')), '请联系行政部。\n');
  assert.equal(run(body, (one) => one.cut(['联系行政部', '联系行政部门'])), '请。\n');
  assert.equal(run(body, (one) => one.replace(forms, '找前台')), '请找前台。\n');
  // 几处原文一起给时互相也认长的：短的那一处在别处。
  const both = '其他事项另行通知。\n其他照旧。\n';
  assert.equal(run(both, (one) => one.cut(names.long, names.short)), '另行通知。\n照旧。\n');
  assert.equal(run(both, (one) => one.wording([{ a: '其他事项', b: '其余事项' }, { a: '其他', b: '另外的' }], 'b')), '其余事项另行通知。\n另外的照旧。\n');
  // 单独一个字符串仍按字面数。
  assert.equal(kitOf(both).count(names.short), 2);
});

// ---- wording 只给一组 ----

test('wording 只给一组时直接给对象或数组都认；给错的说得清', () => {
  for (const sets of [{ a: '交到前台', b: '放前台' }, ['交到前台', '放前台']]) {
    assert.equal(run('材料交到前台。\n', (kit) => kit.wording(sets, Array.isArray(sets) ? 1 : 'b')), '材料放前台。\n');
  }
  assert.throws(() => kitOf(DOC).wording('交到前台', 1), /wording 的第一个参数是几组说法的数组/);
  assert.throws(() => kitOf(DOC).wording(undefined, 1), /wording 的第一个参数是几组说法的数组/);
});

// ---- 标题序号 ----

const numbered = (heads) => `# 题\n\n${heads.map((head, i) => `${head}\n\n第 ${i} 段。\n`).join('\n')}`;
const headsOf = (text) => text.split(/\r?\n/).filter((row) => /^#{2,} /.test(row));

test('删掉、挪动章节后序号接上：一二三、1.2.3.、（一）（二）、第几章，CRLF 一样', () => {
  for (const [heads, want] of [
    [['## 一、原因', '## 二、流程', '## 三、其他'], ['## 一、流程', '## 二、其他']],
    [['## 1. 原因', '## 2. 流程', '## 3. 其他'], ['## 1. 流程', '## 2. 其他']],
    [['## （一）原因', '## （二）流程', '## （三）其他'], ['## （一）流程', '## （二）其他']],
    [['## 第一章 原因', '## 第二章 流程', '## 第三章 其他'], ['## 第一章 流程', '## 第二章 其他']],
    [['## 9) 原因', '## 10) 流程', '## 11) 其他'], ['## 9) 流程', '## 10) 其他']],
  ]) {
    for (const text of [numbered(heads), numbered(heads).replaceAll('\n', '\r\n')]) {
      const out = run(text, (kit) => kit.drop('原因'));
      assert.deepEqual(headsOf(out), want);
      assert.equal(out.includes('\r\n'), text.includes('\r\n'));
    }
  }
  const text = numbered(['## 一、原因', '## 二、流程', '## 三、其他']);
  assert.deepEqual(headsOf(run(text, (kit) => kit.reorder(['流程', '原因']))), ['## 一、流程', '## 二、原因', '## 三、其他']);
  // 十位数的中文。
  const many = numbered(['十', '十一', '十二'].map((n, i) => `## ${n}、节${i}`));
  assert.deepEqual(headsOf(run(many, (kit) => kit.drop('节0'))), ['## 十、节1', '## 十一、节2']);
});

test('序号：各章各编各的分开接，连着编的整篇接；本来就不连、不是序号的不碰', () => {
  const each = '## 甲\n\n### 1. 子一\n\n### 2. 子二\n\n## 乙\n\n### 1. 子三\n\n### 2. 子四\n';
  assert.deepEqual(headsOf(run(each, (kit) => kit.drop('子一'))), ['## 甲', '### 1. 子二', '## 乙', '### 1. 子三', '### 2. 子四']);
  const through = '## 甲\n\n### 1. 子一\n\n### 2. 子二\n\n## 乙\n\n### 3. 子三\n';
  assert.deepEqual(headsOf(run(through, (kit) => kit.drop('子一'))), ['## 甲', '### 1. 子二', '## 乙', '### 2. 子三']);
  const gapped = numbered(['## 1. 甲', '## 3. 乙', '## 7. 丙']);
  assert.deepEqual(headsOf(run(gapped, (kit) => kit.drop('甲'))), ['## 3. 乙', '## 7. 丙']);
  const plain = numbered(['## 1.5 倍提速', '## 十大问题', '## 2.0 版']);
  assert.deepEqual(headsOf(run(plain, (kit) => kit.drop('1.5 倍提速'))), ['## 十大问题', '## 2.0 版']);
  // 没删没挪：一个字不动。
  assert.deepEqual(kitOf(gapped).settle([]), []);
});

test('标题写不写序号都找得到；换标题的写法不带序号就沿用文里的', () => {
  const text = numbered(['## 一、原因', '## 二、流程']);
  const kit = kitOf(text);
  assert.equal(kit.section('流程').title, '二、流程');
  assert.equal(kit.section('九、流程').title, '二、流程');
  assert.equal(kit.section({ a: '步骤', b: '流程' }).title, '二、流程');
  assert.match(run(text, (one) => one.wording([{ a: '## 流程', b: '## 怎么办' }], 'b')), /## 二、怎么办/);
  assert.match(run(text, (one) => one.rewrite({ a: '## 流程', b: '## 怎么办' }, { tone: 'b' })), /## 二、怎么办/);
  // 写法里带了序号的照写（交结果时要是因此断了号，照样接上）。
  const given = [{ a: '## 二、流程', b: '## 三、怎么办' }];
  assert.match(applied(text, kit.wording(given, 'b')), /## 三、怎么办/);
  assert.match(run(text, (one) => one.wording(given, 'b')), /## 二、怎么办/);
});

test('序号在 Worker 里交回结果时接上', async (t) => {
  const text = numbered(['## 一、原因', '## 二、流程']);
  const runner = createRunner({ spawn: nodeSpawn, kit: markdownKit, timeoutMs: 5000, firstTimeoutMs: 10_000 });
  t.after(() => runner.close());
  const proposal = checkProposal({ title: 't', controls: [{ id: 'on', kind: 'toggle', label: '删' }], compute: "function (inputs, artifact, kit) { return inputs.on ? kit.drop('原因') : []; }" });
  runner.load({ proposal, artifact: { docs: { [PATH]: { text } } } });
  const result = await runner.run({ on: true });
  assert.equal(result.ok, true, result.message);
  assert.deepEqual(headsOf(applied(text, result.writes)), ['## 一、流程']);
});

test('compute 的上限是 48 KB，整个方案仍是 64 KB', () => {
  assert.equal(LIMITS.computeBytes, 48 * 1024);
  assert.equal(LIMITS.proposalBytes, 64 * 1024);
});

// ---- 盲试的那块面板 ----

function results(compute) {
  const proposal = checkProposal({ ...PANEL, compute });
  const fn = new Function(`return (${compute}\n)`)();
  const at = (text, inputs) => run(text, (kit) => fn(inputs, { docs: { [PATH]: { text } } }, kit));
  const grid = {};
  const tones = ['official', 'plain', 'casual'];
  for (const tone of tones) {
    for (const brief of [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1, 0.4, 0.6]) {
      for (const reason of [true, false]) grid[JSON.stringify({ tone, brief, reason })] = at(NOTICE, { tone, brief, reason });
    }
  }
  // 每一组采纳下来，再什么都不动、或只动一个控件。
  const defaults = defaultInputs(proposal);
  const moves = [...tones.map((tone) => ({ tone })), ...[0.25, 0.6, 1].map((brief) => ({ brief })), { reason: false }];
  const adopted = {};
  for (const [key, text] of Object.entries(grid)) {
    adopted[`${key} 默认`] = at(text, defaults);
    for (const move of moves) adopted[`${key} ${JSON.stringify(move)}`] = at(text, { ...defaults, ...move });
  }
  return [grid, adopted];
}

test('盲试的面板原样能跑、结果和原来一字不差；用 rewrite 改写的版本也一字不差', () => {
  for (const compute of [ORIGINAL, REWRITTEN]) assert.equal(createHash('sha256').update(JSON.stringify(results(compute))).digest('hex'), GOLDEN);
  // 改写版的逻辑不超过 10 行，其余是数据。
  const logic = REWRITTEN.trim().split('\n').filter((line) => !/^ {2}const ROWS|^ {4}\{ official|^ {2}\];$/.test(line));
  assert.ok(logic.length <= 10, `${logic.length} 行`);
});

// ---- 试跑脚本 ----

const TRY = join(PLUGIN, 'skills', 'markdown', 'scripts', 'try-proposal.mjs');
async function tried(proposal, text, ...args) {
  const dir = await tempDir();
  await writeFile(join(dir, 'p.json'), JSON.stringify(proposal));
  await writeFile(join(dir, 'doc.md'), text);
  return promisify(execFile)(process.execPath, [TRY, join(dir, 'p.json'), join(dir, 'doc.md'), ...args]).then(
    (out) => ({ code: 0, ...out }),
    (error) => ({ code: error.code, stdout: error.stdout, stderr: error.stderr }),
  );
}

test('试跑脚本：好面板不冤枉——盲试的两版、语气和长短的例子、三合一那块', async () => {
  for (const [proposal, text] of [[{ ...PANEL, compute: ORIGINAL }, NOTICE], [{ ...PANEL, compute: REWRITTEN }, NOTICE], [STYLE, WEEKLY], [ALL, WEEKLY]]) {
    const result = await tried(proposal, text);
    assert.equal(result.code, 0, `${proposal.title}\n${result.stdout}${result.stderr}`);
    assert.match(result.stdout, /没发现要改的地方/);
  }
});

test('试跑脚本：--full 另印改完的全文，只和 --inputs 一起用', async () => {
  const shown = await tried(STYLE, WEEKLY, '--inputs', '{"tone":"casual","brief":1}', '--full');
  assert.equal(shown.code, 0, shown.stdout + shown.stderr);
  const full = shown.stdout.split('———— 改完之后的全文 ————\n')[1];
  assert.ok(full.startsWith('# 发布周报 · 第 12 周\n') && full.includes('离线模式下周四照常发。') && full.includes('## 附录'), full);
  const alone = await tried(STYLE, WEEKLY, '--full');
  assert.notEqual(alone.code, 0);
  assert.match(alone.stderr, /--full 要和 --inputs 一起给/);
});

test('试跑脚本：采纳之后只动别的控件，把刚采纳的字改回去的要报', async () => {
  // 盲试踩过的：认「现在是哪一种」没取最长的，「行政部」是「行政部门」的一段。
  const controls = [
    { id: 'tone', kind: 'choice', label: '语气', value: 'official', options: [{ value: 'official', label: '官方' }, { value: 'casual', label: '口语' }] },
    { id: 'short', kind: 'toggle', label: '去附录' },
  ];
  const compute = `function (inputs, artifact, kit) {
    if (inputs.tone === 'official' && !inputs.short) return [];
    const forms = ['请联系行政部', '请联系行政部门'];
    const current = forms.findIndex((one) => kit.count(one) > 0);
    const words = kit.wording([forms], inputs.tone === 'official' ? current : 1, { skip: true });
    return kit.merge(words, inputs.short ? kit.drop('附录') : []);
  }`;
  const doc = '# 通知\n\n请联系行政部。\n\n## 附录\n\n表格在网盘。\n';
  const result = await tried({ title: 't', controls, compute }, doc);
  assert.notEqual(result.code, 0, result.stdout);
  assert.match(result.stdout, /采纳过的字会被改回去：先把「语气」调成 "casual" 采纳，再只动「去附录」（调成 true），第 3 行的「请联系行政部门。」被改回了「请联系行政部。」/);
  // 写对了（用 which 取最长的）就不报。
  const right = await tried({ title: 't', controls, compute: compute.replace('forms.findIndex((one) => kit.count(one) > 0)', 'kit.which(forms)') }, doc);
  assert.equal(right.code, 0, right.stdout);
});

test('试跑脚本：语气停在打开时的值没传 null，报得出来', async () => {
  const compute = STYLE.compute.replace("inputs.tone === 'official' ? null : inputs.tone", 'inputs.tone');
  assert.notEqual(compute, STYLE.compute);
  const result = await tried({ ...STYLE, compute }, WEEKLY);
  assert.notEqual(result.code, 0, result.stdout);
  assert.match(result.stdout, /人改过的字会被写回旧的：「语气」调成 "casual" 的样子/);
});

test('试跑脚本：rewrite 里抄错的行、drop 给几种叫法都没有，说出来', async () => {
  const toggle = { id: 'on', kind: 'toggle', label: '开' };
  const wrong = async (body, message) => {
    const result = await tried({ title: 't', controls: [toggle], compute: `function (inputs, artifact, kit) { return inputs.on ? ${body} : []; }` }, WEEKLY);
    assert.notEqual(result.code, 0, result.stdout);
    assert.match(result.stdout, message);
  };
  await wrong("kit.rewrite([{ a: '离线模式可以按时发布。', b: '能发。' }], { tone: 'b' })", /rewrite 里「离线模式可以按时发布。」这一行哪种写法文里都没有[^\n]*最像的是第 5 行/);
  await wrong("kit.drop({ a: '附件', b: '补充' })", /drop 的标题「附件｜补充」没有/);
});
