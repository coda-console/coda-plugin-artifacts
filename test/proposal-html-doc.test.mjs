// 网页面板的说明书（skills/html/references/tweak-panel.md）：要短、和另两份共用的控件声明不走样、照抄的写法真的能跑。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile, symlink, writeFile } from 'node:fs/promises';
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
    const start = /^起点：`(.*)`$/m.exec(sections[index])[1];
    assert.deepEqual({ ...shown, compute, start }, example);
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
  const loose = run(SPACE, { air: 30 }); // 卡片内边距 20 → 30，全页一倍半
  for (const part of ['padding: 72px 36px', 'gap: 24px', 'margin: 36px 0 12px', 'line-height: 1.765', 'style="padding: 0 36px"', 'padding: 36px 24px']) assert.ok(loose.includes(part), part);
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

const script = join(SKILL_DIR, 'scripts', 'try-proposal.mjs');
const run = (...args) => promisify(execFile)(process.execPath, [script, ...args]);

test('说明书里的两条命令都指着试跑脚本；--list 列出页面里能调的东西', async () => {
  assert.equal([...guide.matchAll(/^node <本技能目录>\/scripts\/try-proposal\.mjs /gm)].length, 2);
  const page = join(await tempDir(), '页面.html');
  await writeFile(page, LANDING);
  const found = JSON.parse((await run('--list', page)).stdout);
  assert.deepEqual(found.vars.map((one) => one.name), ['--accent', '--accent-soft', '--radius', '--ink']);
  assert.ok(found.rules.some((rule) => rule.selector === '.card'));
  await assert.rejects(run('--list'), /用法/);
});

/** 把一块方案写成几个文件，交给试跑脚本。 */
async function files({ compute, start, ...proposal }, page = LANDING) {
  const dir = await tempDir();
  const at = (name) => join(dir, name);
  await writeFile(at('页面.html'), page);
  await writeFile(at('方案.json'), JSON.stringify(proposal));
  await writeFile(at('函数.js'), compute);
  if (start !== undefined) await writeFile(at('起点.js'), start);
  return [at('方案.json'), at('页面.html'), '--compute', at('函数.js'), ...(start === undefined ? [] : ['--start', at('起点.js')])];
}

test('三个例子在试跑脚本里没有要改的地方，也没有看不清的字', async () => {
  for (const example of [SPACE, LIVELY, ACCENT]) {
    const { stdout } = await run(...(await files(example)));
    assert.match(stdout, /没发现要改的地方。/, `${example.title}\n${stdout}`);
    assert.doesNotMatch(stdout, /看不清|重新打开/, `${example.title}\n${stdout}`);
  }
});

test('采纳过以后重新打开：带 start 的停在采纳的地方，一处都不再改', async () => {
  const adopted = async (example, inputs) => {
    const compute = new Function(`return (${example.compute}\n)`)();
    const page = compute(inputs, {}, htmlKit({ docs: { 'text/body': { text: LANDING } } }))[0].patch.text;
    const kit = () => htmlKit({ docs: { 'text/body': { text: page } } });
    const measured = new Function(`return (${example.start}\n)`)()({}, kit());
    for (const [id, value] of Object.entries(measured)) assert.equal(value, inputs[id], `${example.title} 的 ${id}`);
    assert.deepEqual(compute({ ...inputs }, {}, kit()), [], example.title);
  };
  await adopted(SPACE, { air: 27 });
  await adopted(LIVELY, { mood: 0, voice: 'playful', pill: true });
  await adopted(ACCENT, { accent: '#1f9d6b', radius: 16, size: 17 });
});

test('试跑脚本报得出来：默认取值就改网页、把人采纳的写回旧的、看不清的字、画面上试不了的', async () => {
  const controls = [{ id: 'pad', kind: 'slider', label: '留白', min: 8, max: 40, step: 1, value: 20 }];
  const card = (compute) => ({ title: '留白', controls, compute });
  const eager = await run(...(await files(card(`function (inputs, artifact, kit) { return kit.set('.card', 'padding', '32px'); }`)))).catch((error) => error);
  assert.equal(eager.code, 1);
  assert.match(eager.stdout, /默认取值下就改了网页[\s\S]*padding: 32px/);

  const stuck = await run(...(await files(card(`function (inputs, artifact, kit) { return inputs.pad === 20 && kit.number('.card', 'padding') === 20 ? [] : kit.set('.card', 'padding', inputs.pad + 'px'); }`)))).catch((error) => error);
  assert.match(stuck.stdout, /人改过的会被写回旧的/);

  // 画布上的样式属性改了，浏览器不会照着重画一遍。
  const drawn = await run(...(await files({ title: '画布', controls: [{ id: 'wide', kind: 'toggle', label: '放宽', value: false }], compute: `function (inputs, artifact, kit) { return inputs.wide ? kit.scale(['width'], 2) : []; }` }, `${LANDING}<canvas style="width: 100px"></canvas>\n`)));
  assert.match(drawn.stdout, /有 \d+ 组取值在画面上试不了/);
  assert.match(drawn.stdout, /没发现要改的地方/);

  const pale = await run(...(await files({ title: '字色', controls: [{ id: 'pale', kind: 'toggle', label: '淡字', value: false }], compute: `function (inputs, artifact, kit) { return inputs.pale ? kit.set('.btn', 'color', '#8fa8ff') : []; }` })));
  assert.match(pale.stdout, /「\.btn」的字在取值 .*看不清/);
});

test('经符号链接调用试跑脚本也找得到 lib/：技能目录可能是这么铺的', async () => {
  const dir = await tempDir();
  await symlink(SKILL_DIR, join(dir, 'html'));
  const linked = (...args) => promisify(execFile)(process.execPath, [join(dir, 'html', 'scripts', 'try-proposal.mjs'), ...args]);
  await writeFile(join(dir, '页面.html'), LANDING);
  assert.ok(JSON.parse((await linked('--list', join(dir, '页面.html'))).stdout).rules.length > 0);
  assert.match((await linked(...(await files(SPACE)))).stdout, /没发现要改的地方/);
});

test('--inputs 只试这一组，列出改了哪几行', async () => {
  const { stdout } = await run(...(await files(SPACE)), '--inputs', '{"air":27}');
  assert.match(stdout, /第 10 行：padding: 20px; → padding: 27px;/);
  assert.match(stdout, /第 19 行：<h2 style="padding: 0 24px"> → <h2 style="padding: 0 32\.4px">/);
});
