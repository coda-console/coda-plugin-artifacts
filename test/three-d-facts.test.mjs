// 零件表里「认的那半」钉住：和 0.5.0 认出来的一字不差。
// 零件表进版本记录，旧版收改动前要求记录和它自己认的一样。这里红了，说明新版碰过的模型退回旧版就改不动了：
// 先想清楚这一项是不是非进记录不可（只为显示、只为判断用的，用的时候现认），再动下面的数，同时把认法号（edit.mjs 的 RULES）加一。
// 数是拿 0.5.0 的那份 edit.mjs 跑同样几份样本得出来的。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { recognise } from '../plugin/lib/three-d/build.mjs';
import { RULES } from '../plugin/lib/three-d/edit.mjs';
import { readGlb } from '../plugin/lib/three-d/glb.mjs';
import { builder, glb, randomScene } from './fixtures/three-d/make.mjs';

/** 一个盒子，两种料：一种带花纹图、另有一张糙不糙、像不像金属的图，一种什么图都没有。 */
function textured() {
  const b = builder();
  Object.assign(b.json, { images: [{ uri: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' }], textures: [{ source: 0 }] });
  const index = 0;
  const [worn, plain] = [
    { name: '铁皮', pbrMetallicRoughness: { baseColorTexture: { index }, metallicRoughnessTexture: { index }, roughnessFactor: 0.8 } },
    { name: '漆', pbrMetallicRoughness: { baseColorFactor: [0.2, 0.3, 0.4, 1], roughnessFactor: 0.5, metallicFactor: 0 } },
  ].map((one) => b.json.materials.push(one) - 1);
  b.roots(b.node({ name: '盒子', mesh: b.mesh([{ ...b.shape([1, 1, 1], 8), material: worn }, { ...b.shape([0.5, 0.2, 0.5], 8), material: plain }]) }));
  return b.bytes();
}
const SAMPLES = {
  '带质感图的盒子': textured,
  '机器人': () => readFileSync(new URL('./fixtures/three-d/robot.glb', import.meta.url)),
  '摆了许多份的': () => readFileSync(new URL('./fixtures/three-d/instancing.glb', import.meta.url)),
  '随手搭的 7 号': () => glb(randomScene(7).json, randomScene(7).bin),
  '随手搭的 31 号': () => glb(randomScene(31).json, randomScene(31).bin),
};
const WANTED = {
  '带质感图的盒子': 'bbdd83929262172b',
  '机器人': '7902c10e36d88715',
  '摆了许多份的': '81452ca9867f07aa',
  '随手搭的 7 号': 'a60fc5b9ef9dbe36',
  '随手搭的 31 号': '6bbd655f8f5e276a',
};
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
/** 记进版本记录的就是 `recognise` 交出来的这一份。 */
const hashOf = (bytes) => sha(JSON.stringify([...recognise(bytes, sha).documents])).slice(0, 16);

for (const [name, make] of Object.entries(SAMPLES)) test(`认出来的零件表和 0.5.0 的一样：${name}`, () => {
  const bytes = make(), { json } = readGlb(bytes);
  if (name.startsWith('带质感图')) assert.ok(json.materials.some((one) => one.pbrMetallicRoughness?.metallicRoughnessTexture), '样本里得有这张图，不然多记了它也看不出');
  assert.equal(hashOf(bytes), WANTED[name]);
});
test('认法号也是 0.5.0 的那个', () => assert.equal(RULES, 3));
