// 网页面板的说明书（skills/html/references/tweak-panel.md）：要短、和另两份共用的控件声明不走样、照抄的写法真的能跑。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { nodeSpawn } from '../plugin/lib/node-spawn.mjs';
import { htmlKit } from '../plugin/lib/proposal/kits/html.mjs';
import { createRunner } from '../plugin/lib/proposal/sandbox.mjs';
import { checkProposal, defaultInputs } from '../plugin/lib/proposal/schema.mjs';
import { inputSets } from '../plugin/lib/proposal/tryout.mjs';
import { ACCENT, LANDING, LIVELY, SPACE } from './support/html-examples.mjs';
import { PLUGIN, tempDir } from './support/mock-coda.mjs';

const SKILL_DIR = join(PLUGIN, 'skills', 'html');
const guideOf = (skill) => readFile(join(PLUGIN, 'skills', skill, 'references', 'tweak-panel.md'), 'utf8');
const guide = await guideOf('html');

test('说明书不超过 170 行，kit 的每个方法都讲到了', () => {
  assert.ok(guide.trimEnd().split('\n').length <= 170);
  // 不给写面板的人用的：settle 是隔离运行自己调的收尾，sources 是 lib/html/why.mjs 要的声明位置。
  for (const name of Object.keys(htmlKit({ docs: {} })).filter((one) => !['settle', 'sources'].includes(one))) assert.match(guide, new RegExp(`\\b${name}\\(`), `没讲到 kit.${name}`);
});

test('控件声明那一段和文档那份一字不差', async () => {
  const shared = (text) => /\n\| `kind` \|[\s\S]*?\n- `"when"[^\n]*\n/.exec(text)[0];
  assert.equal(shared(guide), shared(await guideOf('markdown')));
});

test('说明书里的三个例子和测试用的逐字一致', () => {
  const sections = guide.split(/^## 例子/m).slice(1);
  assert.equal(sections.length, 3);
  for (const [index, example] of [SPACE, LIVELY, ACCENT].entries()) {
    const shown = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(sections[index])[1]);
    const compute = /```js\n([\s\S]*?)\n```/.exec(sections[index])[1];
    assert.deepEqual({ ...shown, compute }, example);
  }
});

for (const example of [SPACE, LIVELY, ACCENT]) {
  test(`例子「${example.title}」在隔离运行里跑：默认取值什么都不写；各组取值都算得出，只改样式和说到的字`, async (t) => {
    const proposal = checkProposal(example);
    const runner = createRunner({ spawn: nodeSpawn, kit: htmlKit, timeoutMs: 5000, firstTimeoutMs: 10_000 });
    t.after(() => runner.close());
    runner.load({ proposal, artifact: { docs: { 'text/body': { text: LANDING } } } });
    assert.deepEqual((await runner.run(defaultInputs(proposal))).writes, []);
    // 样式和那两句话抹掉之后，和原页面一样：别处没动。
    const rest = (page) => page.replace(/<style>[\s\S]*?<\/style>/, '').replace(/style="[^"]*"/g, '').replace(/<h1>.*<\/h1>|<p>.*<\/p>/g, '');
    const effects = new Set();
    for (const inputs of inputSets(proposal).sets) {
      const result = await runner.run(inputs);
      assert.equal(result.ok, true, `${JSON.stringify(inputs)}：${result.message}`);
      const out = result.writes.length ? result.writes[0].patch.text : LANDING;
      assert.equal(rest(out), rest(LANDING), JSON.stringify(inputs));
      assert.equal(out.split('\n').length, LANDING.split('\n').length);
      effects.add(out);
    }
    assert.ok(effects.size > 2);
  });
}

test('三个例子拖到头确实改了说的那些', () => {
  const run = (example, inputs) => {
    const compute = new Function(`return (${example.compute}\n)`)();
    const writes = compute(inputs, {}, htmlKit({ docs: { 'text/body': { text: LANDING } } }));
    return writes.length ? writes[0].patch.text : LANDING;
  };
  const loose = run(SPACE, { air: 1.5 });
  for (const part of ['padding: 72px 36px', 'gap: 24px', 'margin: 36px 0 12px', 'line-height: 1.78', 'style="padding: 0 36px"', 'padding: 36px 24px']) assert.ok(loose.includes(part), part);
  const lively = run(LIVELY, { mood: 1, voice: 'playful', pill: true });
  for (const part of ['--radius: 20px', 'font-size: 48px', 'border-radius: 999px', '泡杯茶的工夫就装好啦']) assert.ok(lively.includes(part), part);
  assert.ok(!lively.includes('--accent: #3b6cf6'));
  for (const accent of ['#1f9d6b', '#f2b705']) {
    const out = run(ACCENT, { accent, radius: 16, size: 17 });
    for (const part of [`--accent: ${accent}`, '--radius: 16px', 'font-size: 17px']) assert.ok(out.includes(part), part);
    assert.ok(!out.includes('59, 108, 246') && !out.includes('#dbe4fe'), '同一色系的浅底和阴影跟着换');
    assert.ok(htmlKit({ docs: { 'text/body': { text: out } } }).contrast('.btn') >= 4.5);
  }
});

test('说明书里列页面内容的那条命令能跑', async () => {
  const code = /```bash\nnode -e '([^']*)' <本技能目录> 页面\.html\n```/.exec(guide)[1];
  const page = join(await tempDir(), '页面.html');
  await writeFile(page, LANDING);
  const { stdout } = await promisify(execFile)(process.execPath, ['-e', code, SKILL_DIR, page]);
  const found = JSON.parse(stdout);
  assert.deepEqual(found.vars.map((one) => one.name), ['--accent', '--accent-soft', '--radius', '--ink']);
  assert.ok(found.rules.some((rule) => rule.selector === '.card'));
});
