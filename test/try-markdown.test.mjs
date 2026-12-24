// Markdown 面板的说明书（skills/markdown/references/tweak-panel.md）和试跑脚本：
// 说明书要短、和白板那份共用的控件声明不走样、照抄的写法真的能跑；脚本对每种毛病都要报得出来、好方案不冤枉。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { markdownKit } from '../plugin/lib/proposal/kits/markdown.mjs';
import { createRunner } from '../plugin/lib/proposal/sandbox.mjs';
import { checkProposal, CONTROL_KINDS, defaultInputs } from '../plugin/lib/proposal/schema.mjs';
import { nodeSpawn } from '../plugin/lib/node-spawn.mjs';
import { ADVICE, BRIEF, LEAD, PLAN, STYLE, TONE, WEEKLY } from './support/markdown-examples.mjs';
import { PLUGIN, tempDir } from './support/mock-coda.mjs';

const SKILL_DIR = join(PLUGIN, 'skills', 'markdown');
const guideOf = (skill) => readFile(join(PLUGIN, 'skills', skill, 'references', 'tweak-panel.md'), 'utf8');
const guide = await guideOf('markdown');
const snippets = [...guide.matchAll(/```js\n([\s\S]*?)\n```/g)].map(([, code]) => code);

// ---- 说明书 ----

/** 两份说明书共用的那一段：控件种类的表，连同它下面关于分档和 when 的两条。 */
const shared = (text) => /\n\| `kind` \|[\s\S]*?\n- `"when"[^\n]*\n/.exec(text)[0];

test('说明书不超过 170 行，kit 的每个方法、每种控件都讲到了', () => {
  assert.ok(guide.trimEnd().split('\n').length <= 170);
  // settle 是隔离运行自己调的收尾，不给写面板的人用。
  for (const name of Object.keys(markdownKit({ docs: {} })).filter((one) => one !== 'settle')) assert.match(guide, new RegExp(`\\b${name}\\(`), `没讲到 kit.${name}`);
});

test('控件声明那一段和白板那份一字不差，列全了现有的控件种类', async () => {
  const mine = shared(guide);
  assert.equal(mine, shared(await guideOf('board')));
  assert.deepEqual([...mine.matchAll(/^\| `(\w+)` \|/gm)].map(([, kind]) => kind).filter((kind) => kind !== 'kind'), CONTROL_KINDS);
});

test('说明书里的两个例子和测试用的逐字一致', () => {
  const sections = guide.split(/^## 例子/m).slice(1);
  assert.equal(sections.length, 2);
  for (const [index, example] of [STYLE, ADVICE].entries()) {
    const shown = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(sections[index])[1]);
    const compute = /```js\n([\s\S]*?)\n```/.exec(sections[index])[1];
    assert.deepEqual({ ...shown, compute }, example);
  }
});

test('说明书里的每段代码在 Worker 里都能跑，默认取值什么都不写', async (t) => {
  assert.equal(snippets.length, 3);
  // 合在一起的那段接着例子二的文档写；`ROWS` 照例子一给这篇写。
  const rows = `[
    { official: '现在整张图片一次传给服务端，网络一断就得从头再传。', casual: '现在一张图一口气传完，断网就得重来。' },
    { official: ['原接口保留三个月，旧版客户端照常可用。', ''], casual: ['老接口留三个月，旧客户端照样用。', ''] },
  ]`;
  const combined = `function (inputs, artifact, kit) {\nconst ROWS = ${rows};\n${snippets[2]}\n}`;
  const controls = [...STYLE.controls, ...ADVICE.controls, { id: 'appendix', kind: 'toggle', label: '附录', value: true }];
  const proposal = checkProposal({ title: 't', controls, compute: combined });
  const runner = createRunner({ spawn: nodeSpawn, kit: markdownKit, timeoutMs: 5000, firstTimeoutMs: 10_000 });
  t.after(() => runner.close());
  runner.load({ proposal, artifact: { docs: { 'text/body': { text: PLAN } } } });
  assert.deepEqual((await runner.run(defaultInputs(proposal))).writes, []);
  const all = await runner.run({ tone: 'casual', brief: 1, lead: 'advice', appendix: false });
  assert.equal(all.ok, true, all.message);
  assert.equal(all.writes.length, 1);
  assert.equal(all.writes[0].patch.text, `# 图片上传改造方案

## 建议

建议采用方案三：客户端把图片分片直传到对象存储。

## 背景

现在一张图一口气传完，断网就得重来。
9 月，10 MB 以上的图片首次上传失败率为 17%。

## 可选的方案

- 方案一：只调大超时时间，半天能做完。
- 方案二：自己做分片上传，预计两周。
- 方案三：客户端把图片分片直传到对象存储，预计一周。
`);
});

// ---- 试跑脚本 ----

const script = (path, ...args) => promisify(execFile)(process.execPath, [path, ...args]).then(
  (out) => ({ code: 0, ...out }),
  (error) => ({ code: error.code, stdout: error.stdout, stderr: error.stderr }),
);
const TRY = join(SKILL_DIR, 'scripts', 'try-proposal.mjs');

const DOC = [
  '# 周报', '', '## 结论', '', '可以按计划发布。', '', '## 清单', '', '- 连接池调到 200。', '- 订单查询补索引。', '- 清理旧接口。', '',
  '1. 周一演练', '2. 周二冻结', '3. 周四发布', '', '## 指标', '', '| 项 | 数 |', '| --- | --- |', '| 超时率 | 0.2% |', '| 并发 | 2000 |', '',
  '```bash', 'deploy --dry-run', '```', '', '## 附录', '', '脚本在网盘里。', '',
].join('\n');

const toggle = { id: 'on', kind: 'toggle', label: '开', value: false };
const panel = (body, more = {}) => ({ title: 't', controls: [toggle], compute: `function (inputs, artifact, kit) { ${body} }`, ...more });
const when = (expression, more) => panel(`return inputs.on ? ${expression} : [];`, more);

async function tried(proposal, { text = DOC, args = [] } = {}) {
  const dir = await tempDir();
  await writeFile(join(dir, 'p.json'), JSON.stringify(proposal));
  await writeFile(join(dir, 'doc.md'), text);
  return script(TRY, join(dir, 'p.json'), join(dir, 'doc.md'), ...args);
}
/** 要改：退出码非 0，且说到了这几样。 */
async function wrong(proposal, ...messages) {
  const result = await tried(proposal);
  assert.notEqual(result.code, 0, result.stdout);
  for (const message of messages) assert.match(result.stdout, message);
  return result.stdout;
}

test('试跑脚本：例子没有要改的地方（LF、CRLF、带表情）', async () => {
  for (const [example, doc] of [[TONE, WEEKLY], [BRIEF, WEEKLY], [LEAD, WEEKLY], [STYLE, WEEKLY], [ADVICE, PLAN]]) {
    for (const text of [doc, doc.replaceAll('\n', '\r\n'), doc.replace('## 附录', '## 附录\n\n发布顺利 🎉')]) {
      const result = await tried(example, { text });
      assert.equal(result.code, 0, `${example.title}\n${result.stdout}${result.stderr}`);
      assert.match(result.stdout, /没发现要改的地方/);
      assert.doesNotMatch(result.stdout, /注意/, example.title);
    }
  }
});

test('试跑脚本：默认取值就有改动、控件怎么调都没效果、预设写错', async () => {
  await wrong(panel("return kit.cut('清理旧接口。');"), /默认取值下就改了字[^\n]*第 11 行起删掉「- 清理旧接口。」/, /控件「开」（on）怎么调都没有效果/);
  await wrong(when("kit.drop('附录')", { presets: [{ label: '短', inputs: { on: 'yes', size: 1 } }] }), /预设「短」：on 的 "yes" 不在能取的范围里/, /预设「短」：没有叫 size 的控件/);
});

test('试跑脚本：cut、drop、带 skip 的 wording 指的东西没有，一条条说出来并给最像的那一行', async () => {
  await wrong(when("kit.cut('清理了旧接口。')"), /cut 的原文「清理了旧接口。」文里没有，这一步什么都没删。最像的是第 11 行「- 清理旧接口。」/);
  await wrong(when("kit.drop('附件')"), /drop 的标题「附件」没有，这一节什么都没删。现有标题：周报、结论、清单、指标、附录/);
  await wrong(when("kit.wording([{ a: '可以按时发布。', b: '能发。' }], 'b', { skip: true })"), /wording 里「可以按时发布。」[^\n]*最像的是第 5 行/);
  await wrong(when("kit.merge(kit.cut('没有甲'), kit.cut('没有乙'))"), /「没有甲」/, /「没有乙」/);
  await wrong(when("kit.replace('可以按时发布。', '能发。')"), /算出错：文里找不到「可以按时发布。」[^\n]*最像的是第 5 行「可以按计划发布。」/);
  // 改完之后再找不到是正常的，不算。
  const fine = await tried(when("kit.after(kit.cut('清理旧接口。')).cut('清理旧接口。')"));
  assert.doesNotMatch(fine.stdout, /文里没有/);
});

test('试跑脚本：人改过的字会被写回旧的', async () => {
  // 整份手写：别处加的字会没。
  await wrong(when(`[{ op: 'update', path: 'text/body', patch: { text: ${JSON.stringify(DOC.replace('脚本在网盘里。', '见网盘。'))} } }]`), /人在「可以按计划发布。」后面加了几个字/);
  // 停在打开时的值还往回写：采纳过口语版之后一打开就改回官方。
  const unguarded = { ...TONE, compute: TONE.compute.replace("  if (inputs.tone === 'official') return []; // 停在打开时的值：什么都不写\n", '') };
  const reverted = await tried(unguarded, { text: WEEKLY });
  assert.notEqual(reverted.code, 0, reverted.stdout);
  assert.match(reverted.stdout, /「语气」调成 "casual" 的样子[^\n]*默认取值又改了回去：第 5 行/);
  // 没守住的 replace：采纳过之后重新打开就算不出来。
  await wrong(panel("return kit.replace('可以按计划发布。', inputs.on ? '能发。' : '可以按计划发布。');"), /采纳过「开」调成 true 之后重新打开，默认取值就算不出来/);
  // 只在原句后面接新话不算盖掉。
  const appended = await tried(when("kit.replace('脚本在网盘里。', '脚本在网盘里。\\n\\n完。')"));
  assert.doesNotMatch(appended.stdout, /写回/);
});

test('试跑脚本：带 start 的面板，照取值写不算「写回旧的」；start 或照它算出的毛病照报', async () => {
  const straight = {
    title: '发布口径',
    controls: [{ id: 'on', kind: 'choice', label: '口径', value: 'long', options: [{ value: 'long', label: '长' }, { value: 'short', label: '短' }] }],
    compute: "function (inputs, artifact, kit) { return kit.wording([{ long: '可以按计划发布。', short: '能发。' }], inputs.on); }",
  };
  // 不带 start：采纳过「短」之后重开，默认取值又改回长的，要报。
  await wrong(straight, /默认取值又改了回去/);
  const start = "function (artifact, kit) { return { on: kit.which({ long: '可以按计划发布。', short: '能发。' }) }; }";
  const fine = await tried({ ...straight, start });
  assert.equal(fine.code, 0, fine.stdout);
  assert.match(fine.stdout, /start 照现在的内容答：\{"on":"long"\}/);
  assert.doesNotMatch(fine.stdout, /写回|改了回去|改回去/);
  // compute 把整份原文写死：控件全拨过时界面不过滤，照样盖掉人改的字，带 start 也要报。
  const fixed = `function () { return [{ op: 'update', path: 'text/body', patch: { text: ${JSON.stringify(DOC.replace('脚本在网盘里。', '见网盘。'))} } }]; }`;
  const frozen = await tried({ ...straight, compute: fixed, start });
  assert.notEqual(frozen.code, 0, frozen.stdout);
  assert.match(frozen.stdout, /人在「可以按计划发布。」后面加了几个字/);
  // 只在某个取值下整份写的，不算写死。
  const some = await tried({ ...straight, compute: `function (inputs) { return inputs.on === 'short' ? [] : (${fixed})(); }`, start });
  assert.doesNotMatch(some.stdout, /后面加了几个字/);
  const broken = await tried({ ...straight, start: "function () { throw new Error('量不了'); }" });
  assert.notEqual(broken.code, 0, broken.stdout);
  assert.match(broken.stdout, /start 出错：[^\n]*量不了/);
});

test('试跑脚本：版面改坏了', async () => {
  await wrong(when("kit.cut('可以按计划发布。')"), /标题「周报／结论」下面空了/);
  await wrong(when("kit.replace('- 订单查询补索引。', '订单查询补索引。')"), /「订单查询补索引。」原来是列表项，现在开头的记号没了/);
  await wrong(when("kit.replace('- 订单查询补索引。', '另外说一句。\\n\\n又一句。\\n\\n- 订单查询补索引。')"), /列表断开了：「连接池调到 200。」和「订单查询补索引。」之间/);
  await wrong(when("kit.cut('| 项 | 数 |')"), /表格坏了[^\n]*缺表头下面那一行分隔/);
  await wrong(when("kit.replace('| 超时率 | 0.2% |', '| 超时率 |')"), /表格坏了[^\n]*第 3 行有 1 格，表头是 2 格/);
  await wrong(when("kit.cut('deploy --dry-run\\n```')"), /代码块的 ``` 没合上/);
  // 只提醒的：退出码 0。
  const mild = await tried(when("kit.merge(kit.cut('2. 周二冻结'), kit.replace('脚本在网盘里。', '脚本在网盘里。\\n\\n\\n\\n完。'), kit.cut('| 超时率 | 0.2% |', '| 并发 | 2000 |'))"));
  assert.equal(mild.code, 0, mild.stdout);
  for (const message of [/注意：有序列表跳号了：1、3/, /注意：「脚本在网盘里。」后面连着 3 个空行/, /注意：表格只剩表头了/]) assert.match(mild.stdout, message);
});

test('试跑脚本：--inputs 按行打印改前改后；经符号链接铺开也能跑；出错时退出码非 0', async () => {
  const shown = await tried(TONE, { text: WEEKLY, args: ['--inputs', '{"tone":"casual"}'] });
  assert.equal(shown.code, 0, shown.stdout);
  assert.match(shown.stdout, /改了 5 行/);
  assert.match(shown.stdout, /第 5 行\n {2}- 离线模式可以按原计划在下周四发布。\n {2}- 剩下两个风险[^\n]*\n {2}\+ 离线模式下周四照常发。\n/);

  const dir = await tempDir();
  await symlink(SKILL_DIR, join(dir, 'markdown'));
  const linked = join(dir, 'markdown', 'scripts', 'try-proposal.mjs');
  await writeFile(join(dir, 'p.json'), JSON.stringify({ ...LEAD, file: 'a.md', at: '背景' }));
  await writeFile(join(dir, 'doc.md'), WEEKLY);
  assert.equal((await script(linked, join(dir, 'p.json'), join(dir, 'doc.md'))).code, 0);
  assert.notEqual((await script(linked)).code, 0);
  const broken = await tried(panel('return kit.nope();'));
  assert.notEqual(broken.code, 0);
  assert.match(broken.stderr, /默认取值就出错了/);
});

test('试跑脚本：靠着别的控件才有用的给能抄的 when；手机上放不下的说能省哪里', async () => {
  const size = { id: 'brief', kind: 'slider', label: '详略', min: 0, max: 1, step: 0.01, value: 0 };
  const compute = 'function (inputs, artifact, kit) { return inputs.on ? kit.merge(kit.drop("附录"), kit.ladder([kit.cut("清理旧接口。")], inputs.brief)) : []; }';
  const gated = await tried({ title: 't', controls: [toggle, size], compute });
  assert.match(gated.stdout, /注意：只动「详略」没有效果，要「开」先动过：给它写上 "when": \{ "id": "on", "is": \[true\] \}/);
  const written = await tried({ title: 't', controls: [toggle, { ...size, when: { id: 'on', is: [true] } }], compute });
  assert.doesNotMatch(written.stdout, /注意/);

  const cards = { id: 'how', kind: 'choice', label: '开头', look: 'cards', value: '甲', options: ['甲', '乙', '丙', '丁'].map((value) => ({ value, label: value, note: '说明' })) };
  const tall = await tried({ title: 't', controls: [cards, size], compute: 'function (inputs, artifact, kit) { return inputs.how === "甲" ? [] : kit.merge(kit.drop("附录"), kit.ladder([kit.cut("清理旧接口。")], inputs.brief)); }' });
  assert.match(tall.stdout, /注意：手机上面板约高 \d+pt，超过一屏能放的 300，要滚。能省的：选项说明（省约 \d+）/);
});
