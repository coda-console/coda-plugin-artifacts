// 写进文件的那份字节（build）和收一张表之前的对账（misfit）：认的和原件一字不差、放回去再认一遍和要写的一样、没动的东西没动。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { build, misfit } from '../plugin/lib/three-d/build.mjs';
import { put } from '../plugin/lib/three-d/edit.mjs';
import { random } from './fixtures/three-d/make.mjs';
import { built, editable, hash, opened, putting, scramble, withEdit } from './support/three-d-edit.mjs';

const ROUNDS = Number(process.env.THREE_D_ROUNDS ?? 200);
const fixture = (name) => readFileSync(new URL(`./fixtures/three-d/${name}.glb`, import.meta.url));
const FIXTURES = ['robot', 'cube-visibility', 'instancing'];
const wrong = (original, table, placing) => misfit(original, table, { hash, placing });
/** 表里认的那几样照原件认（src 用整个哈希，和模块一样）。 */
const full = (bytes) => {
  const made = opened(bytes);
  made.table.get('model').src = hash(bytes);
  return made.table;
};
const named = (table, test_) => [...table].find(([path, data]) => path !== 'model' && test_(data))?.[0];

test('没改过的、改了又改回去的：出来的就是原件那一份', () => {
  for (const name of FIXTURES) {
    const bytes = fixture(name), table = full(bytes);
    assert.ok(build(bytes, table) === bytes, name);
    const part = named(table, (data) => data.carrier === undefined && data.stand);
    if (part) assert.ok(build(bytes, withEdit(table, part, { move: [0, 0, 0], scale: 1 })) === bytes, name);
    assert.equal(wrong(bytes, table), null, name);
  }
});

test('认的那半改一个数，不收，说得出是哪一件', () => {
  const bytes = fixture('robot'), table = full(bytes);
  const part = named(table, (data) => data.stand && data.box.size[0] > 0);
  const data = table.get(part);
  for (const fields of [{ box: { ...data.box, center: data.box.center.map((v, k) => (k === 0 ? v + 0.5 : v)) } }, { tris: data.tris + 1 }, { stand: data.stand.map((v, k) => (k === 12 ? v + 1 : v)) }, { name: 'other' }]) {
    assert.equal(wrong(bytes, withEdit(table, part, fields))?.path, part, Object.keys(fields)[0]);
  }
  assert.equal(wrong(bytes, withEdit(table, 'model', { src: hash(Buffer.from('x')) }))?.path, 'model');
  const fewer = new Map(table);
  fewer.delete(part);
  assert.equal(wrong(bytes, fewer)?.path, part);
});

test('放回去改错一个数的假货，不收', () => {
  const bytes = fixture('robot'), table = full(bytes);
  const part = named(table, (data) => data.carrier === undefined && data.stand);
  const edited = withEdit(table, part, { move: [0, 0.5, 0] });
  assert.equal(wrong(bytes, edited), null);
  const fakes = {
    '挪多了一点': (json, one) => { const out = put(json, one); const node = out.nodes.find((n, i) => JSON.stringify(n) !== JSON.stringify(json.nodes[i])); node.translation = [...(node.translation ?? [0, 0, 0])]; node.translation[1] += 0.01; return out; },
    '顺手改了颜色': (json, one) => { const out = put(json, one); out.materials[0] = { ...out.materials[0], pbrMetallicRoughness: { baseColorFactor: [1, 0, 1, 1] } }; return out; },
    '动了顶点数据的描述': (json, one) => { const out = put(json, one); out.accessors[0] = { ...out.accessors[0], count: out.accessors[0].count - 1 }; return out; },
    '丢了动画': (json, one) => { const { animations, ...out } = put(json, one); return out; },
    '改了不相干节点的名字': (json, one) => { const out = put(json, one); out.nodes[out.nodes.length - 1] = { ...out.nodes[out.nodes.length - 1], extras: { a: 1 } }; return out; },
  };
  for (const [label, placing] of Object.entries(fakes)) assert.notEqual(wrong(bytes, edited, placing), null, label);
});

test('随机造的树随机改：放得回的都收得下', () => {
  let tried = 0;
  for (let seed = 1; seed <= ROUNDS; seed += 1) {
    const made = built(editable(seed));
    made.table.get('model').src = hash(made.bytes);
    const put_ = putting(made.json, scramble(made.table, random(seed * 7 + 1)));
    if (put_.table.get('model').over) continue;
    assert.equal(wrong(made.bytes, put_.table), null, `种子 ${seed}`);
    tried += 1;
  }
  assert.ok(tried > ROUNDS / 2);
});

test('同一张表怎么排着给，写出来的字节都一样：几件抄了料的，料的次序也一样', () => {
  for (let seed = 1; seed <= 40; seed += 1) {
    const r = random(seed), made = built(editable(r));
    const table = full(made.bytes);
    let changed = table;
    for (const [path, data] of table) if (data.looks?.length && !data.looks[0].fixed) changed = withEdit(changed, path, { paint: { 0: { color: r.pick(['#224466', '#886644', '#446622']) } } });
    const back = new Map([...changed].reverse());
    assert.ok(Buffer.from(build(made.bytes, back)).equals(Buffer.from(build(made.bytes, changed))), `种子 ${seed}`);
  }
});
