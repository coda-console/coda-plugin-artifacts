// 写进文件的那份字节（build）和收一张表之前的对账（misfit）：认的和原件一字不差、每个节点在该在的地方、每个图元是该有的样子、没动的东西没动。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { build, misfit } from '../plugin/lib/three-d/build.mjs';
import { put, sizeOf, tidy } from '../plugin/lib/three-d/edit.mjs';
import { builder, glb, random } from './fixtures/three-d/make.mjs';
import { built, editable, hash, opened, putting, rack, rulerEdits, scramble, withEdit } from './support/three-d-edit.mjs';
import { measure } from './support/three-d-ruler.mjs';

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

test('超过 24 片的整件斜着转：外框是估的，照样收得下，文件里也转对了', async () => {
  const made = built(rack()), table = full(made.bytes);
  assert.deepEqual([table.size, table.get('model').own.length], [1, 1]);
  const edited = withEdit(table, 'model', { rotate: [0, 45, 0] });
  assert.equal(wrong(made.bytes, edited), null);
  const off = await measure(made.bytes, Buffer.from(build(made.bytes, edited)), rulerEdits(made.json, edited));
  assert.ok(off <= 1e-6, `差 ${off}`);
});

// 坏的放回各坏一处，第 4、5 道要抓得住，说得出是哪一件。对角线约 9，挪的是最小的一步（0.0001 米）。
function tilted() {
  const b = builder();
  const wood = b.material('wood'), cloth = b.material('cloth');
  b.json.materials[wood].pbrMetallicRoughness = { baseColorFactor: [0.5, 0.25, 0.1, 1], roughnessFactor: 0.8 };
  const box = (material) => b.mesh([{ ...b.shape([1, 1, 1], 4), material }]);
  const cup = b.node({ name: 'cup', mesh: box(cloth), translation: [0, 1, 0] });
  const table = b.node({ name: 'table', mesh: box(wood), translation: [2, 0, 0], rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2], scale: [2, 2, 2] }, [cup]);
  const chair = b.node({ name: 'chair', mesh: box(wood), translation: [-4, 0, 3] });
  b.roots(b.node({ name: 'room', rotation: [0, 0.6, 0, 0.8] }, [table, chair]));
  const made = b.finish();
  // 另一个场景里单挂着的一件：默认场景走不到它，谁也不该动它。
  made.json.nodes.push({ name: 'spare', mesh: 0 });
  made.json.scenes.push({ nodes: [made.json.nodes.length - 1] });
  const bytes = glb(made.json, made.bin), parts = full(bytes);
  const at = (name) => named(parts, (data) => data.name === name);
  return { bytes, table: parts, cup: at('cup'), desk: at('table'), chair: at('chair'), node: (name) => made.json.nodes.findIndex((one) => one.name === name) };
}

test('放回时坏一处的假货：摆错的、换错料的都收不下，说得出是哪一件、错在哪样', () => {
  const w = tilted(), { bytes, table, cup, desk, chair, node } = w;
  const moved = withEdit(table, cup, { move: [0.5, 0, 0.25] }), turned = withEdit(moved, desk, { rotate: [0, 30, 0] });
  const painted = withEdit(table, chair, { paint: { 0: { color: '#3355aa' } } });
  const step = withEdit(table, chair, { move: [5.1e-5, 0, 0] });
  const size = sizeOf(table.get('model'));
  assert.ok(size > 6 && size < 10, `对角线 ${size}`);
  for (const good of [moved, turned, painted, step]) assert.equal(wrong(bytes, good), null);
  const spoil = (change) => (json, one) => { const out = put(json, one); change(out, json); return out; };
  const cases = [
    ['少乘上一层', turned, (json) => put(json, moved), '摆的地方'],
    ['没换到上一层的坐标里', moved, spoil((out, json) => { const at = node('cup'); out.nodes[at].translation = json.nodes[at].translation.map((v, k) => v + [0.5, 0, 0.25][k]); }), '摆的地方'],
    ['少挪一步', step, (json) => structuredClone(json), '摆的地方'],
    ['多动了一个节点', moved, spoil((out) => { out.nodes[node('chair')].translation = [-4, 0.01, 3]; }), '摆的地方'],
    ['动了别的场景里的', moved, spoil((out) => { out.nodes[node('spare')].translation = [0, 1, 0]; }), '摆的地方'],
    ['摆成了不是数的', moved, spoil((out) => { out.nodes[node('cup')].translation[1] = NaN; }), null],
    ['共用的材质就地改了', painted, (json) => { const out = structuredClone(json); out.materials[0].pbrMetallicRoughness.baseColorFactor = put(json, painted).materials.at(-1).pbrMetallicRoughness.baseColorFactor; return out; }, '样子'],
    ['抄错了一份材质', painted, spoil((out) => { out.materials[out.materials.length - 1] = { ...out.materials[1], pbrMetallicRoughness: { baseColorFactor: out.materials.at(-1).pbrMetallicRoughness.baseColorFactor } }; }), '样子'],
    ['换到了别的颜色', painted, spoil((out) => { out.materials.at(-1).pbrMetallicRoughness.baseColorFactor[0] += 0.05; }), '样子'],
    ['没换色', painted, (json) => structuredClone(json), '样子'],
    ['顺手丢了粗糙度', painted, spoil((out) => { delete out.materials.at(-1).pbrMetallicRoughness.roughnessFactor; }), '样子'],
    ['没用到的材质也改了', moved, spoil((out) => { out.materials[1].name = 'x'; }), '样子'],
  ];
  for (const [label, edited, placing, what] of cases) {
    const got = wrong(bytes, edited, placing);
    assert.ok(got, `${label}：没抓住`);
    if (what) assert.ok(got.what.includes(what), `${label}：${got.what}`);
  }
  assert.equal(wrong(bytes, step, (json) => structuredClone(json)).path, chair);
  assert.equal(wrong(bytes, moved, spoil((out) => { out.nodes[node('cup')].translation[0] += 0.01; })).path, cup);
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
