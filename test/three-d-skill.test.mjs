// 技能 three-d（plugin/skills/three-d）：大小、指过去的东西，和它教助手的那几样是不是照现在能做的说的；说明书里的面板照抄就能用。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { threeDFormatOn } from '../plugin/lib/formats/three-d.mjs';
import { threeDKit } from '../plugin/lib/proposal/kits/three-d.mjs';
import { deskFor } from '../plugin/lib/three-d/desk.mjs';
import { mockCoda, tempDir } from './support/mock-coda.mjs';
import { bench, outlinesIn, partNamed, tableIn } from './support/three-d-bench.mjs';
import { skip } from './support/three-d-draw.mjs';
import { env } from './support/three-d-env.mjs';

const DIR = fileURLToPath(new URL('../plugin/skills/three-d', import.meta.url));
const [skill, panel, byHand] = await Promise.all(['SKILL.md', 'references/tweak-panel.md', 'references/by-hand.md'].map((name) => readFile(join(DIR, name), 'utf8')));

test('SKILL 不超过 9 KB；不再带改文件的脚本；提到的工具都是会话的工具；两节和别的技能一个说法', async () => {
  assert.ok(Buffer.byteLength(skill) <= 9216, `${Buffer.byteLength(skill)}`);
  assert.deepEqual((await readdir(DIR)).sort(), ['SKILL.md', 'references', 'scripts']);
  for (const [, path] of skill.matchAll(/\]\(([^)]+)\)/g)) await readFile(join(DIR, path));
  assert.ok(skill.includes('](references/tweak-panel.md)'));
  assert.doesNotMatch(skill, /edit\.mjs|只能看和说/);
  const { contributes } = JSON.parse(await readFile(join(DIR, '../../package.json'), 'utf8'));
  assert.ok(contributes.skills.includes('skills/three-d'));
  const artifact = contributes.protocols.find(({ name }) => name.endsWith('/artifact@1'));
  const known = new Set([...Object.keys(artifact.operations), ...Object.keys(artifact.streams)]);
  for (const [, name] of `${skill}${panel}`.matchAll(/`artifact_(\w+)`/g)) assert.ok(known.has(name), `没有 artifact_${name}`);
  const shared = '要再指它，**照抄，别自己数**：改过几版，插件自己跟到现在。';
  for (const other of ['board', 'html', 'markdown']) assert.ok((await readFile(join(DIR, '..', other, 'SKILL.md'), 'utf8')).includes(shared), other);
  assert.ok(skill.includes(shared) && skill.includes('**它就是人说的「这个」**'));
});

test('教 artifact_write 改四样：带 hash、用 update、null 去掉、照 was 退回、缩放绕中心怎么让底面不动', () => {
  assert.match(skill, /`artifact_write`/);
  for (const word of ['move', 'rotate', 'scale', 'paint', 'hash', 'ifMatch', 'update', 'patch', 'was', 'below', 'axes', 'null']) assert.ok(skill.includes(word), word);
  assert.match(skill, /高 ×（倍数 − 1）÷ 2/);
  assert.match(skill, /看一眼|`look`/);
});

test('做不了的几样照接口稿那几句回', () => {
  for (const said of ['改不了形状，只能挪、转、改大小、换颜色', '只能整个放大缩小', '删不了，可以藏起来看', '还不能多摆一份', '还不能换它归谁', '花纹和透明还改不了', '灯光和动画还改不了']) assert.ok(skill.includes(said), said);
});

test('非得自己写脚本时要守的规矩还在；左面右面看到的是模型哪一边', () => {
  for (const said of ['只改描述场景的那段 JSON', '数据块一个字节不动', '节点不删不插、不换次序', '整份写好再改名换上', '按骨骼矩阵算']) assert.ok(byHand.includes(said), said);
  assert.ok(skill.includes('](references/by-hand.md)'));
  assert.match(byHand, /别人的改动/);
  assert.match(skill, /`左面`.{0,8}`右面`.*站在画面的哪一边看/);
  assert.match(skill, /要看它的右手用 `左面`/);
});

// ---- 说明书里的面板 ----
const blocks = (lang) => [...panel.matchAll(new RegExp(`^ *\`\`\`${lang}\\n([\\s\\S]*?)\\n *\`\`\`$`, 'gm'))].map(([, body]) => body);
const run = (script, ...args) => promisify(execFile)(process.execPath, [script, ...args]).catch((error) => error);
const TRY = join(DIR, 'scripts', 'try-proposal.mjs');
/** 例子里的 12 是一件有两种料的锥，15 是桌上的杯子。 */
const pot = bench({ first: 12 }), table = tableIn(pot);

/** 写成三个文件跑一遍试跑脚本 → { said, code }。`trial`：那份在哪。 */
async function tryout(trial, [given, compute, start], ...more) {
  const dir = await tempDir(), at = (name) => join(dir, name);
  await Promise.all([writeFile(at('p.json'), typeof given === 'string' ? given : JSON.stringify(given)), writeFile(at('c.js'), compute), ...(start ? [writeFile(at('s.js'), start)] : [])]);
  const { stdout, stderr, code = 0 } = await run(TRY, at('p.json'), trial, '--compute', at('c.js'), ...(start ? ['--start', at('s.js')] : []), ...more);
  return { said: `${stdout}${stderr}`, code };
}
async function trialAt(bytes) {
  const dir = await tempDir(), path = join(dir, 'trial.json'), boxes = join(dir, 'boxes.json'), docs = tableIn(bytes);
  await Promise.all([writeFile(boxes, JSON.stringify(await outlinesIn(bytes, docs))), writeFile(path, JSON.stringify({ documents: [...docs], boxes }))]);
  return path;
}

test('`kit` 表里写的每个方法都真有，有的也都写了（除了交回时自己过的那一个）', async () => {
  const kit = threeDKit({ docs: table, boxes: {} }), rows = panel.slice(panel.indexOf('## `kit`'), panel.indexOf('## 例子')).split('\n').filter((line) => line.startsWith('| `'));
  const told = rows.flatMap((line) => [...line.split('|')[1].matchAll(/`(\w+)/g)].map(([, name]) => name));
  assert.deepEqual([...told].sort(), Object.keys(kit).filter((name) => name !== 'settle').sort());
});

test('「挑哪几颗」每一行的写法都算得出，真的改了那一件', async () => {
  assert.equal(partNamed(table, 'left'), 'parts/12');
  const kit = threeDKit({ docs: table, boxes: await outlinesIn(pot, table) });
  const inputs = { light: -10, rich: 10, color: '#336699', rough: 0.2, metal: 0.5, size: 1.4, turn: 30, x: 0.1, gap: 0.05 };
  const rows = panel.split('\n').filter((line) => line.startsWith('| ') && line.includes('`kit.') && !line.includes('…')).map((line) => line.match(/`(kit\.[^`]+)`/)[1]);
  assert.equal(rows.length, 8);
  for (const code of rows) {
    const writes = kit.settle(new Function('inputs', 'kit', `return ${code};`)(inputs, kit));
    assert.ok(writes.some(({ path }) => path === 'parts/12'), code);
  }
});

test('例子照抄：助手读一遍拿到 trial，过得了试跑，默认不动，每颗都有用；照样交得进去', { skip }, async (t) => {
  const desk = deskFor(mockCoda({ state: await tempDir() }).host);
  after(() => desk.close());
  const e = await env(t, { 'a.glb': pot }, { format: threeDFormatOn(desk) });
  await e.open('a.glb');
  const { trial, parts } = await e.call('read', { file: 'a.glb', ids: ['12'] }), three = [...blocks('json'), ...blocks('js')];
  assert.equal(three.length, 3);
  const { said, code } = await tryout(trial, three);
  assert.equal(code, 0, said);
  assert.match(said, /没发现要改的地方。/);
  assert.deepEqual(said.match(/^注意：.*$/gm), ['注意：start 没有答 light、size（编号、类型或选项对不上的也算没答），照 value'], '再动多少的不答，别的没话说');
  for (const { label } of JSON.parse(three[0]).controls) assert.match(said, new RegExp(`单独动「${label}」：.*改 1 件`));
  const one = await tryout(trial, three, '--inputs', '{"light":0,"rough":0.9,"size":1.5}');
  assert.match(one.said, /改了 1 件/);
  assert.match(one.said, /「left」（12）：.*scale: 1 → 1\.5/);
  assert.match(one.said, /宽高深 0\.2 × 0\.4 × 0\.2，最低 0 → 宽高深 0\.3 × 0\.6 × 0\.3，最低 0/);
  assert.ok((await e.call('propose', { file: 'a.glb', at: parts[0].at, ...JSON.parse(three[0]), compute: three[1], start: three[2] })).proposal);
});

test('试跑脚本报得出来：默认就改、算出错、改了不许改的；给错文件说清楚；经符号链接也能用', async () => {
  const trial = await trialAt(pot), size = { title: '大小', controls: [{ id: 'n', kind: 'slider', label: '大小', min: 1, max: 2, step: 0.1, value: 1.5 }] };
  const moved = await tryout(trial, [size, '(inputs, artifact, kit) => kit.scale(12, inputs.n)']);
  assert.equal(moved.code, 1);
  assert.match(moved.said, /默认取值下就改了模型.*「left」（12） 的 .*scale: 1 → 1\.5/);
  assert.match((await tryout(trial, [size, '(inputs, artifact, kit) => kit.scale(99, inputs.n)'])).said, /没有这一件：99/);
  assert.match((await tryout(trial, [size, "(inputs) => [{ op: 'update', path: 'parts/12', patch: { name: `n${inputs.n}` } }]"])).said, /面板只能挪、转、改大小、换颜色和质感/);
  const dir = await tempDir();
  await writeFile(join(dir, 'answer.json'), '{"parts":[]}');
  assert.match((await tryout(join(dir, 'answer.json'), [size, '() => []'])).said, /回答里 `trial` 写的那个路径/);
  await symlink(join(DIR, '..'), join(dir, 'skills'));
  await writeFile(join(dir, 'p.json'), JSON.stringify({ ...size, compute: '(inputs, artifact, kit) => kit.scale(12, inputs.n)' }));
  const linked = await run(join(dir, 'skills/three-d/scripts/try-proposal.mjs'), join(dir, 'p.json'), trial, '--inputs', '{"n":2}');
  assert.match(linked.stdout, /改了 1 件/);
});
