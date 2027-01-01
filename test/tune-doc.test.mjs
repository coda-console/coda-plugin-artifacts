// 参数文件面板的说明书（docs/tune/references/tweak-panel.md，先不随插件发）：要短，控件的字段不走样，照抄的例子真的能交、能跑，写着的规矩和代码一致。
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { tuneFormat } from '../plugin/lib/formats/tune.mjs';
import { nodeSpawn } from '../plugin/lib/node-spawn.mjs';
import { tuneKit } from '../plugin/lib/proposal/kits/tune.mjs';
import { createRunner } from '../plugin/lib/proposal/sandbox.mjs';
import { CONTROL_KINDS, checkProposal, defaultInputs } from '../plugin/lib/proposal/schema.mjs';
import { presetProblems } from '../plugin/lib/proposal/tryout.mjs';
import { PLUGIN } from './support/mock-coda.mjs';
import { guide, panel, params, skill } from './support/tune-example.mjs';

const { file, at, say, ...proposal } = panel;
const docs = Object.fromEntries(Object.entries(params).map(([name, value]) => [`keys/${name}`, { value }]));

test('不随插件发，给助手的话里也不提它；说明书里指着面板那一份；不超过 110 行', async () => {
  const { contributes } = JSON.parse(await readFile(join(PLUGIN, 'package.json'), 'utf8'));
  assert.deepEqual(contributes.skills, ['skills/board', 'skills/image', 'skills/markdown', 'skills/html', 'skills/three-d', 'skills/music']);
  assert.equal(existsSync(join(PLUGIN, 'skills', 'tune')), false);
  assert.equal(tuneFormat.panelGuide, undefined);
  assert.doesNotMatch(tuneFormat.proposalHint((_kind, operation) => operation), /技能|at 填/);
  assert.ok(skill.includes('references/tweak-panel.md'));
  assert.ok(guide.trimEnd().split('\n').length <= 110);
});

test('每种控件都列了，字段和文档那份一样（不讲 writes）；kit 的每个方法都讲到', async () => {
  const markdown = await readFile(join(PLUGIN, 'skills', 'markdown', 'references', 'tweak-panel.md'), 'utf8');
  const rows = (text) => new Map([...text.matchAll(/^\| `(?!kind`)(\w+)` \| (.*?) \| (.*?) \|/gm)].map(([, kind, fields, value]) => [kind, [fields.replace(', writes?', ''), value]]));
  const [mine, theirs] = [rows(guide), rows(markdown)];
  assert.deepEqual([...mine.keys()].sort(), [...CONTROL_KINDS].sort());
  for (const [kind, row] of mine) assert.deepEqual(row, theirs.get(kind), kind);
  for (const name of Object.keys(tuneKit({ docs: {} }))) assert.ok(guide.includes(`kit.${name}(`), `没讲到 kit.${name}`);
});

test('例子整个就是入参：核对得过，关系到的参数都在文件里，预设每个控件都写了、没有会被悄悄收掉的', () => {
  const checked = checkProposal(proposal);
  assert.equal(file, 'feel.tune');
  assert.ok(at.every((name) => name in params));
  assert.ok(say.length <= 30);
  assert.deepEqual(presetProblems(checked, proposal.presets), []);
  for (const { inputs } of proposal.presets) assert.deepEqual(Object.keys(inputs), proposal.controls.map((one) => one.id));
});

test('例子在隔离运行里跑：停着时什么都不改，起点算得出跳高，每个预设都改得动', async (t) => {
  const checked = checkProposal(proposal);
  const runner = createRunner({ spawn: nodeSpawn, kit: tuneKit, timeoutMs: 5000, firstTimeoutMs: 10_000 });
  t.after(() => runner.close());
  runner.load({ proposal: checked, artifact: { docs } });
  assert.deepEqual((await runner.measure()).values, { height: 107 });
  const run = async (inputs) => {
    const answer = await runner.run(inputs);
    assert.equal(answer.ok, true, answer.message);
    return Object.fromEntries(answer.writes.map((one) => [one.path.slice('keys/'.length), one.data.value]));
  };
  // 取整差一点点：起跳速度从跳高倒算回来差 1，人没拨过时参数页不让它生效。
  const still = await run(defaultInputs(checked));
  assert.ok(Object.keys(still).every((name) => name === 'jumpSpeed') && Math.abs((still.jumpSpeed ?? params.jumpSpeed) - params.jumpSpeed) <= 1, JSON.stringify(still));
  for (const { label, inputs } of checked.presets) assert.ok(Object.keys(await run(inputs)).length >= 2, label);
});

test('说明里写的规矩：预设没写的控件回到 value，写错的键、超范围的不报错；名字写错会多出一个参数；toward 只认数', () => {
  const given = { ...proposal, presets: [{ label: '甲', inputs: { gravity: 99_999, jump: 1 } }] };
  assert.deepEqual(checkProposal(given).presets[0].inputs, { gravity: 3200, height: 107, crisp: 0 });
  const kit = tuneKit({ docs });
  assert.equal(kit.get('gravty'), undefined);
  const [write] = kit.set({ gravty: 5 });
  assert.equal(write.path, 'keys/gravty');
  assert.ok(tuneFormat.isPath(write.path));
  assert.deepEqual(kit.set({ gravity: params.gravity }), []);
  assert.throws(() => tuneKit({ docs: { 'keys/a': { value: '字' } } }).toward({ a: 1 }, 0.5), /只认数/);
  // 不写 say、compute 是文字：别的都不收。
  assert.throws(() => checkProposal({ ...proposal, compute: 'compute.js 里' }), /语法错误/);
  assert.throws(() => checkProposal({ ...proposal, controls: [{ ...proposal.controls[0], id: 'jump-speed' }] }), /字母、数字、下划线/);
});
