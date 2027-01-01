// 技能 three-d（plugin/skills/three-d）：大小、指过去的东西，和它教助手的那几样是不是照现在能做的说的。
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('../plugin/skills/three-d', import.meta.url));
const skill = await readFile(join(DIR, 'SKILL.md'), 'utf8');

test('SKILL 不超过 9 KB；不再带改文件的脚本；提到的工具都是会话的工具；两节和别的技能一个说法', async () => {
  assert.ok(Buffer.byteLength(skill) <= 9216, `${Buffer.byteLength(skill)}`);
  assert.deepEqual(await readdir(DIR), ['SKILL.md']);
  assert.doesNotMatch(skill, /edit\.mjs|只能看和说/);
  const { contributes } = JSON.parse(await readFile(join(DIR, '../../package.json'), 'utf8'));
  assert.ok(contributes.skills.includes('skills/three-d'));
  const artifact = contributes.protocols.find(({ name }) => name.endsWith('/artifact@1'));
  const known = new Set([...Object.keys(artifact.operations), ...Object.keys(artifact.streams)]);
  for (const [, name] of skill.matchAll(/`artifact_(\w+)`/g)) assert.ok(known.has(name), `没有 artifact_${name}`);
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
  for (const said of ['只改描述场景的那段 JSON', '数据块一个字节不动', '节点不删不插、不换次序', '整份写好再改名换上', '按骨骼矩阵算']) assert.ok(skill.includes(said), said);
  assert.match(skill, /别人的改动/);
  assert.match(skill, /`左面`.{0,8}`右面`.*站在画面的哪一边看/);
  assert.match(skill, /要看它的右手用 `左面`/);
});
