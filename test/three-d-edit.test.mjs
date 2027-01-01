// 三维改动的两头：读零件表（factsOf）、把改动放回文件（put），和两者之间的「现在什么样」（nowOf）。这是插件写用户 .glb 的唯一一处。
// 「对不对」不只看读和写对不对得上（两边一套算式，会一起错）：另用 three-d-ruler.mjs 那把尺子量顶点。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { dragged, factsOf, itemsOf, nowOf, placeIn, put, putItem, shiftOf, tidy } from '../plugin/lib/three-d/edit.mjs';
import { formOf, tableOf } from '../plugin/lib/three-d/parts.mjs';
import { builder, random } from './fixtures/three-d/make.mjs';
import { aboveEdits, built, editable, editsIn, hash, mergedIn, mismatched, opened, PNG, putting, rack, rewritten, rulerEdits, scramble, unsound, withEdit } from './support/three-d-edit.mjs';
import { apart, diagonal, load, measure, mul, vertices } from './support/three-d-ruler.mjs';

const ROUNDS = Number(process.env.THREE_D_ROUNDS ?? 400);
const POINTS = Number(process.env.THREE_D_POINTS ?? 60);
const fixture = (name) => readFileSync(new URL(`./fixtures/three-d/${name}.glb`, import.meta.url));
const FIXTURES = ['robot', 'cube-visibility', 'instancing'];
const clone = (value) => JSON.parse(JSON.stringify(value));
/** 放回去的描述 → 那一份字节打开。 */
const reopened = (bytes, json) => opened(rewritten(bytes, json));
const pathOf = (table, name) => [...table].find(([path, data]) => path !== 'model' && data.name === name)[0];
const idOf = (path) => Number(path.slice(6));

/** 读(放回) 和 nowOf(表) 说的是一回事。 */
function agrees(bytes, json, table, label) {
  const out = put(json, table);
  assert.deepEqual(unsound(json, out), [], label);
  const back = reopened(bytes, out);
  assert.deepEqual(mismatched(nowOf(table), nowOf(back.table), { loose: aboveEdits(table), merged: mergedIn(json) }), [], label);
  return { out, back };
}

// ---- 没改过的 ----

test('认的那半：今天零件表的每一项原样在，另记自己的几样', () => {
  for (const name of FIXTURES) {
    const { json, bin, table } = opened(fixture(name));
    const old = tableOf(json, { src: table.get('model').src, form: table.get('model').form, bin, hash });
    assert.deepEqual([...table.keys()], [...old.keys()]);
    for (const [path, data] of old) {
      const { finish, ...same } = data;
      for (const [key, value] of Object.entries(same)) assert.deepEqual(table.get(path)[key], value, `${name} ${path} ${key}`);
      assert.ok(table.get(path).own, `${name} ${path} 没有 own`);
      assert.ok(table.get(path).looks, `${name} ${path} 没有 looks`);
      if (path !== 'model') assert.equal(table.get(path).stand.length, 16);
    }
  }
});

test('没改过：现在什么样就是认出来的那张，只有样子指纹另算；放回去一个字不差', () => {
  for (let seed = 1; seed <= ROUNDS; seed += 1) {
    const { json, table } = built(editable(seed));
    for (const [path, data] of nowOf(table)) {
      const { finish, ...now } = data;
      const { finish: _, ...was } = table.get(path);
      assert.deepEqual(now, was, `种子 ${seed} ${path}`);
    }
    assert.deepEqual(put(json, table), json, `种子 ${seed}`);
  }
});

test('第一、二段留下的表（没有 own、stand、looks）原样就是现在什么样', () => {
  const { json } = opened(fixture('cube-visibility'));
  const old = tableOf(json, { src: 'a' });
  assert.deepEqual([...nowOf(old)], [...old]);
});

// ---- 放回去再读，和「现在什么样」是一张 ----

test('仓库夹具和造的树随机改：读(放回) 和 nowOf 一张，件号不变', () => {
  const seen = { refused: {}, put: 0, changed: 0 };
  const run = (bytes, json, table, r, label) => {
    const made = putting(json, scramble(table, r));
    for (const { why } of made.refused) seen.refused[why] = (seen.refused[why] ?? 0) + 1;
    seen.put += 1;
    honest(json, made.table, label);
    if (editsIn(made.table).some(([, data]) => data.move?.some(Boolean))) seen.changed += 1;
    assert.deepEqual(unsound(json, made.json), [], label);
    const back = reopened(bytes, made.json);
    assert.deepEqual(mismatched(nowOf(made.table), nowOf(back.table), { loose: aboveEdits(made.table) }), [], label);
  };
  for (const name of FIXTURES) {
    const { json, table } = opened(fixture(name));
    const r = random(7);
    for (let n = 0; n < 25; n += 1) run(fixture(name), json, table, r, `${name} 第 ${n} 次`);
  }
  for (let seed = 1; seed <= ROUNDS; seed += 1) {
    const { bytes, json, table } = built(editable(seed));
    run(bytes, json, table, random(seed * 7), `种子 ${seed}`);
  }
  assert.ok(seen.changed > ROUNDS / 4, `只有 ${seen.changed} 次真挪了`);
  // 拒的只该是这三样，而且是少数。
  assert.deepEqual(Object.keys(seen.refused).filter((why) => !['carrier', 'sheared', 'flat'].includes(why)), []);
});

test('合过片的件：框是估的，现在什么样的框包得住重新认出来的', () => {
  const { bytes, json, table } = built(rack());
  for (const edits of [{ rotate: [0, 45, 0] }, { rotate: [30, 20, 70], scale: 1.5, move: [1, 0, 2] }]) agrees(bytes, json, withEdit(table, 'model', edits), JSON.stringify(edits));
});

test('顶点：放回去的每个点在 D上·D下 处，没改的一点不动（有动画的三个时刻各量一遍）', async () => {
  let most = 0;
  const run = async (bytes, json, table, r, label) => {
    const made = putting(json, scramble(table, r));
    assert.deepEqual(unsound(json, made.json), [], label);
    const off = await measure(bytes, rewritten(bytes, made.json), rulerEdits(json, made.table));
    assert.ok(off <= 1e-6, `${label}：差 ${off}`);
    most = Math.max(most, off);
  };
  for (const name of FIXTURES) {
    const { json, table } = opened(fixture(name));
    const r = random(11);
    for (let n = 0; n < 2; n += 1) await run(fixture(name), json, table, r, `${name} 第 ${n} 次`);
  }
  for (let seed = 1; seed <= POINTS; seed += 1) {
    const { bytes, json, table } = built(editable(seed));
    await run(bytes, json, table, random(seed * 13), `种子 ${seed}`);
  }
});

// ---- 颜色 ----

/** 两把椅子共用一份木料和一份网格；桌子独用一份布。 */
function chairs({ shared = true, extra = {} } = {}) {
  const b = builder();
  const wood = b.material('wood'), cloth = b.material('cloth');
  b.json.materials[wood] = { name: 'wood', pbrMetallicRoughness: { baseColorFactor: [0.5, 0.25, 0.1, 1], roughnessFactor: 0.8 }, extras: { mine: 1 }, ...extra };
  const seat = b.mesh([{ ...b.shape([1, 0.2, 1], 12), material: wood }], 'seat');
  const other = shared ? seat : b.mesh([{ ...b.shape([1, 0.2, 1], 12), material: wood }], 'seat');
  const left = b.node({ name: 'left', mesh: seat, translation: [-2, 0, 0] });
  const right = b.node({ name: 'right', mesh: other, translation: [2, 0, 0] });
  const table = b.node({ name: 'table', mesh: b.mesh([{ ...b.shape([2, 1, 2], 12), material: cloth }], 'top') });
  b.roots(left, right, table);
  return { ...built(b.finish()), left: `parts/${left}` };
}
test('共用一份木料和网格，改一把：另一把的描述一字不差，抄出来的名字不变、顶点数据照旧共用', () => {
  const { json, bytes, table, left } = chairs();
  const right = pathOf(table, 'right');
  const now = withEdit(table, left, { paint: { 0: { color: '#3355aa' } } });
  const { out, back } = agrees(bytes, json, now, '改色');
  const [a, b] = [out.nodes[idOf(left)], out.nodes[idOf(right)]];
  assert.deepEqual(b, json.nodes[idOf(right)]);
  assert.deepEqual(out.meshes[b.mesh], json.meshes[b.mesh]);
  assert.deepEqual(out.materials[out.meshes[b.mesh].primitives[0].material], json.materials[0]);
  assert.notEqual(a.mesh, b.mesh);
  const copy = out.materials[out.meshes[a.mesh].primitives[0].material];
  assert.equal(copy.name, 'wood');
  assert.deepEqual(copy.extras, { mine: 1 });
  assert.equal(out.meshes[a.mesh].name, 'seat');
  assert.deepEqual(out.meshes[a.mesh].primitives[0].attributes, json.meshes[b.mesh].primitives[0].attributes);
  assert.deepEqual([out.accessors, out.bufferViews], [json.accessors, json.bufferViews]);
  assert.deepEqual([...back.table.keys()], [...table.keys()]);
});

test('两把一起换成同一个色：只抄一次；只有它一件用着的就地改，不多一份', () => {
  const both = chairs();
  const blue = { paint: { 0: { color: '#3355aa' } } };
  const out = put(both.json, withEdit(withEdit(both.table, both.left, blue), pathOf(both.table, 'right'), blue));
  assert.equal(out.materials.length, both.json.materials.length, '用这份木料的都改成一样的，就地改');
  assert.equal(out.meshes.length, both.json.meshes.length);
  const one = put(both.json, withEdit(both.table, pathOf(both.table, 'table'), blue));
  assert.equal(one.materials.length, both.json.materials.length);
  assert.equal(one.meshes.length, both.json.meshes.length);
  assert.notDeepEqual(one.materials, both.json.materials);
  const b = builder();
  const wood = b.material('wood');
  const meshes = [0, 1, 2].map((n) => b.mesh([{ ...b.shape([1, 1, n + 1], 4), material: wood }]));
  const nodes = meshes.map((mesh, n) => b.node({ name: `n${n}`, mesh, translation: [n * 3, 0, 0] }));
  b.roots(...nodes);
  const three = built(b.finish());
  const two = put(three.json, withEdit(withEdit(three.table, `parts/${nodes[0]}`, blue), `parts/${nodes[1]}`, blue));
  assert.equal(two.materials.length, 2, '同样的改法只抄一次');
});

test('改一百次色再换回原色：那一项没了，放回来和原件一个样；透明度不动', () => {
  const b = builder();
  const glass = b.material('glass');
  b.json.materials[glass] = { pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 0.4] }, alphaMode: 'BLEND' };
  const node = b.node({ name: 'cup', mesh: b.mesh([{ ...b.shape([1, 1, 1], 4), material: glass }]) });
  b.roots(node, b.node({ name: 'x', mesh: b.mesh([b.shape([1, 2, 1], 4)]), translation: [3, 0, 0] }));
  const { json, table } = built(b.finish());
  const path = `parts/${node}`;
  const first = itemsOf(table.get(path));
  let data = table.get(path);
  const r = random(3);
  for (let n = 0; n < 100; n += 1) {
    data = putItem(data, 'paint.0.color', `#${r.int(2 ** 24).toString(16).padStart(6, '0')}`);
    const out = put(json, new Map(table).set(path, data));
    assert.equal(out.materials[0].pbrMetallicRoughness.baseColorFactor[3], 0.4);
    assert.ok(out.materials.length <= json.materials.length + 1, '改多少次都只有一份');
  }
  data = putItem(data, 'paint.0.color', first.get('paint.0.color'));
  assert.equal(data.paint, undefined);
  assert.deepEqual(put(json, new Map(table).set(path, data)), json);
});

test('花纹：默认染色；plain 把这一种料的花纹图和顶点颜色拿掉，只给这一件', () => {
  const b = builder();
  b.json.images = [{ bufferView: b.view(PNG), mimeType: 'image/png' }];
  b.json.textures = [{ source: 0 }];
  const cloth = b.material('cloth');
  b.json.materials[cloth] = { name: 'cloth', pbrMetallicRoughness: { baseColorTexture: { index: 0 } } };
  const shape = b.shape([1, 1, 1], 4);
  const colors = b.accessor(new Float32Array(24).fill(0.5), 5126, 'VEC3');
  const mesh = b.mesh([{ ...shape, material: cloth, attributes: { ...shape.attributes, COLOR_0: colors } }], 'cushion');
  const a = b.node({ name: 'a', mesh }), c = b.node({ name: 'c', mesh, translation: [3, 0, 0] });
  b.roots(a, c);
  const { json, bytes, table } = built(b.finish());
  assert.ok(table.get(`parts/${a}`).looks[0].pic);
  const tint = put(json, withEdit(table, `parts/${a}`, { paint: { 0: { color: '#0000ff' } } }));
  assert.deepEqual(tint.materials.at(-1).pbrMetallicRoughness.baseColorTexture, { index: 0 }, '染色留着花纹');
  const now = withEdit(table, `parts/${a}`, { paint: { 0: { color: '#0000ff', plain: true } } });
  const { out, back } = agrees(bytes, json, now, 'plain');
  const own = out.meshes[out.nodes[a].mesh].primitives[0];
  assert.equal(own.attributes.COLOR_0, undefined);
  assert.equal(out.materials[own.material].pbrMetallicRoughness.baseColorTexture, undefined);
  assert.deepEqual(out.meshes[out.nodes[c].mesh], json.meshes[mesh], '另一件原样');
  assert.deepEqual(out.materials[cloth], json.materials[cloth]);
  assert.equal(nowOf(now).get(`parts/${a}`).looks[0].pic, undefined);
  assert.equal(back.table.get(`parts/${a}`).looks[0].pic, undefined);
  assert.ok(back.table.get(`parts/${c}`).looks[0].pic);
});

/** 一片带花纹或顶点颜色的料，看认出来带不带 `keep`。 */
function leaf({ alphaMode, colors, mimeType, webp } = {}) {
  const b = builder();
  const cloth = b.material('leaf');
  b.json.materials[cloth] = { name: 'leaf', ...(alphaMode ? { alphaMode } : {}) };
  if (mimeType !== undefined) {
    b.json.images = [{ bufferView: b.view(PNG), ...(mimeType ? { mimeType } : {}) }];
    b.json.textures = [{ source: 0, ...(webp ? { extensions: { EXT_texture_webp: { source: 1 } } } : {}) }];
    if (webp) b.json.images.push({ bufferView: b.view(PNG), mimeType: 'image/webp' });
    b.json.materials[cloth].pbrMetallicRoughness = { baseColorTexture: { index: 0 } };
  }
  const shape = b.shape([1, 1, 1], 4);
  const attributes = { ...shape.attributes };
  if (colors) attributes.COLOR_0 = b.accessor(new Float32Array(8 * colors).fill(0.25), 5126, `VEC${colors}`);
  const node = b.node({ name: 'leaf', mesh: b.mesh([{ ...shape, attributes, material: cloth }]) });
  b.roots(node, b.node({ name: 'x', mesh: b.mesh([b.shape([1, 2, 1], 4)]), translation: [3, 0, 0] }));
  const made = built(b.finish());
  return { ...made, path: `parts/${node}`, look: made.table.get(`parts/${node}`).looks[0] };
}

test('花纹去不掉的认的时候就标 keep：不收 plain、不列那一项，颜色照改', () => {
  for (const [label, how] of [
    ['半透明玩具车，顶点颜色四个分量', { alphaMode: 'BLEND', colors: 4 }],
    ['镂空叶子，花纹图是 PNG', { alphaMode: 'MASK', mimeType: 'image/png' }],
    ['认不出是什么图的', { alphaMode: 'MASK', mimeType: '' }],
    ['垫着 JPEG、正主是 WebP', { alphaMode: 'BLEND', mimeType: 'image/jpeg', webp: true }],
    ['JPEG 花纹叠着四个分量的顶点颜色', { alphaMode: 'MASK', mimeType: 'image/jpeg', colors: 4 }],
  ]) {
    const { json, table, path, look } = leaf(how);
    const data = table.get(path);
    assert.equal(look.keep, true, label);
    assert.ok(![...itemsOf(data).keys()].includes('paint.0.plain'), label);
    assert.ok(itemsOf(data).has('paint.0.color'), label);
    assert.deepEqual(tidy({ ...data, paint: { 0: { plain: true, color: '#000000' } } }).paint, { 0: { color: '#000000' } }, label);
    assert.throws(() => put(json, withEdit(table, path, { paint: { 0: { plain: true } } })), { why: 'bad', message: /第 0 种料花纹去不掉/ }, label);
    assert.ok(nowOf(withEdit(table, path, { paint: { 0: { plain: true } } })).get(path).looks[0].pic, label);
    assert.notDeepEqual(put(json, withEdit(table, path, { paint: { 0: { color: '#000000' } } })), json, label);
  }
  for (const [label, how] of [
    ['不透明的', { colors: 4 }],
    ['镂空但花纹是 JPEG、顶点颜色三个分量', { alphaMode: 'MASK', mimeType: 'image/jpeg', colors: 3 }],
    ['半透明的纯色，没有花纹', { alphaMode: 'BLEND' }],
  ]) assert.equal(leaf(how).look.keep, undefined, label);
});

const pointer = (material) => ({ channels: [{ sampler: 0, target: { path: 'pointer', extensions: { KHR_animation_pointer: { pointer: `/materials/${material}/pbrMetallicRoughness/roughnessFactor` } } } }], samplers: [{ input: 0, output: 0 }] });

/** 鞋的料带两款颜色；旁边一件的料 `plain` 不带款式，鞋的款式指着它。 */
function variants({ old = false } = {}) {
  const b = builder();
  const red = b.material('red'), green = b.material('green'), grey = b.material('grey');
  if (old) b.json.materials[red].extensions = { KHR_materials_pbrSpecularGlossiness: { diffuseFactor: [1, 0, 0, 1] } };
  b.json.extensions = { KHR_materials_variants: { variants: [{ name: 'g' }] } };
  b.json.extensionsUsed = ['KHR_materials_variants'];
  const mappings = [{ material: green, variants: [0] }];
  const shoe = b.node({ name: 'shoe', mesh: b.mesh([{ ...b.shape([1, 1, 1], 4), material: red, extensions: { KHR_materials_variants: { mappings } } }]) });
  const plain = b.node({ name: 'plain', mesh: b.mesh([{ ...b.shape([1, 2, 1], 4), material: green }]), translation: [3, 0, 0] });
  const other = b.node({ name: 'other', mesh: b.mesh([{ ...b.shape([1, 3, 1], 4), material: grey }]), translation: [6, 0, 0] });
  b.roots(shoe, plain, other);
  return { ...built(b.finish()), shoe: `parts/${shoe}`, plain: `parts/${plain}`, other: `parts/${other}`, red, green, grey };
}

test('带好几款颜色的料、指针动画管着的料：认的时候就标 fixed，颜色和质感都换不了', () => {
  const v = variants();
  const driven = (() => {
    const made = chairs({ shared: false });
    const moving = clone(made.json);
    Object.assign(moving, { extensionsUsed: ['KHR_animation_pointer'], animations: [pointer(0)] });
    const table = factsOf(moving, { src: 's', hash });
    return { json: moving, table, path: made.left };
  })();
  for (const [{ json, table }, path, why, say] of [
    [v, v.shoe, 'variants', /好几款颜色/],
    [driven, driven.path, 'driven', /由动画管着/],
  ]) {
    const data = table.get(path);
    assert.equal(data.looks[0].fixed, why);
    assert.ok(![...itemsOf(data).keys()].some((item) => item.startsWith('paint')), why);
    for (const entry of [{ color: '#000000' }, { rough: 0.1 }]) {
      assert.equal(tidy({ ...data, paint: { 0: entry } }).paint, undefined, why);
      assert.deepEqual(nowOf(withEdit(table, path, { paint: { 0: entry } })).get(path).looks, data.looks, why);
      assert.throws(() => put(json, withEdit(table, path, { paint: { 0: entry } })), { why: 'bad', message: say }, why);
    }
  }
  const both = variants({ old: true });
  assert.equal(both.table.get(both.shoe).looks[0].fixed, 'old', '几样同时中的取老材质');
  assert.equal(v.table.get(v.plain).looks[0].fixed, undefined, '同一个文件里不带款式的那一件照改');
});

test('别的件的款式指着的材质算「还有谁在用」，另抄；谁都不指着的就地改', () => {
  const { json, table, plain, other, green, grey } = variants();
  const black = { paint: { 0: { color: '#000000' } } };
  const copied = put(json, withEdit(table, plain, black));
  assert.equal(copied.materials.length, json.materials.length + 1);
  assert.deepEqual(copied.materials[green], json.materials[green], '鞋切款要用的那一份不动');
  const alone = put(json, withEdit(table, other, black));
  assert.equal(alone.materials.length, json.materials.length);
  assert.notDeepEqual(alone.materials[grey], json.materials[grey]);
});

test('老式材质改不了颜色：那一项记不下来，文件不动', () => {
  const { json, table, left } = chairs({ extra: { extensions: { KHR_materials_pbrSpecularGlossiness: { diffuseFactor: [1, 0, 0, 1] } } } });
  const data = table.get(left);
  assert.equal(data.looks[0].fixed, 'old');
  assert.equal(tidy({ ...data, paint: { 0: { color: '#000000' } } }).paint, undefined);
  assert.ok(![...itemsOf(data).keys()].some((item) => item.startsWith('paint')));
  assert.throws(() => put(json, withEdit(table, left, { paint: { 0: { color: '#000000' } } })), { why: 'bad', message: /老材质改不了颜色/ });
});

/** 表里归整过还有改动，写出来的就一定不是原件；没有，就一定是。 */
function honest(json, table, label) {
  const size = Math.hypot(...table.get('model').box.size);
  const edited = [...table.values()].some((data) => ['move', 'rotate', 'scale', 'paint'].some((key) => tidy(data, size)[key] !== undefined));
  assert.equal(JSON.stringify(put(json, table)) !== JSON.stringify(json), edited, `${label}：表里${edited ? '有改动、文件没变' : '没改动、文件变了'}`);
}

test('写不出字节的零头不记进表：归到步长上，和原件一样的去掉', () => {
  const { json, table, chair: path } = room();
  for (const fields of [
    { scale: 1.0000005 }, { scale: 0.999998 }, { move: [1e-9, 0, -2e-7] }, { rotate: [0, 4e-4, 0] }, { rotate: [360, 0, -720] }, { rotate: [180, 180, 180] },
  ]) {
    const size = Math.hypot(...table.get('model').box.size);
    assert.deepEqual(tidy({ ...table.get(path), ...fields }, size), table.get(path), JSON.stringify(fields));
    assert.deepEqual(put(json, withEdit(table, path, fields)), json, JSON.stringify(fields));
  }
  const kept = tidy({ ...table.get(path), move: [0.1234567891, 0, 0], rotate: [0, 12.345678, 0], scale: 1.23456789 }, 4);
  assert.deepEqual([kept.move, kept.rotate, kept.scale], [[0.1235, 0, 0], [0, 12.346, 0], 1.23457]);
});

test('最小的一步也写得进文件：很小的模型、离原点很远的根、缩过一千倍的上一层', () => {
  for (const [label, { unit = 1, offset = 0, parent = 1 }] of Object.entries({
    很小的模型: { unit: 1e-6 }, 离原点一亿倍远: { offset: 4e8 }, 上一层放大一千倍: { parent: 1e3 }, 上一层缩到千分之一: { parent: 1e-3 },
  })) {
    const b = builder();
    const local = unit / parent;
    const one = (name, x) => b.node({ name, mesh: b.mesh([b.shape([local, local, local], 4)]), translation: [x * local, 0, 0] });
    b.roots(b.node({ name: 'root', scale: [parent, parent, parent], translation: [offset, offset, 0] }, [one('a', 0), one('b', 3)]));
    const { json, table } = built(b.finish());
    const size = Math.hypot(...table.get('model').box.size);
    const step = 10 ** (Math.round(Math.log10(size)) - 5);
    // 一百万分之一米那么小的，认件时不分件：只有整个模型。
    const a = [...table].find(([path, data]) => path !== 'model' && data.name === 'a')?.[0];
    for (const path of ['model', ...(a ? [a] : [])]) {
      for (const fields of [{ move: [step, 0, 0] }, { rotate: [0, 0.001, 0] }, { scale: 1.00001 }]) honest(json, withEdit(table, path, fields), `${label} ${path} ${JSON.stringify(fields)}`);
      assert.notDeepEqual(put(json, withEdit(table, path, { move: [step, 0, 0] })), json, `${label} ${path}`);
    }
  }
});

test('样子指纹：只换色、只换成纯色、两片对调颜色都算变了；旁边那件不算', () => {
  const b = builder();
  const red = b.material('red'), blue = b.material('blue');
  b.json.materials[red] = { pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } };
  b.json.materials[blue] = { pbrMetallicRoughness: { baseColorFactor: [0, 0, 1, 1] } };
  const two = b.node({ name: 'two', mesh: b.mesh([{ ...b.shape([1, 1, 1], 4), material: red }, { ...b.shape([1, 2, 1], 4), material: blue }]) });
  const one = b.node({ name: 'one', mesh: b.mesh([{ ...b.shape([2, 1, 1], 4), material: red }]) });
  b.roots(two, one);
  const { table } = built(b.finish());
  const [before, after] = [nowOf(table), nowOf(withEdit(table, `parts/${two}`, { paint: { 0: { color: '#0000ff' }, 1: { color: '#ff0000' } } }))];
  assert.notEqual(after.get(`parts/${two}`).finish, before.get(`parts/${two}`).finish);
  assert.equal(after.get(`parts/${one}`).finish, before.get(`parts/${one}`).finish);
  assert.notEqual(after.get('model').finish, before.get('model').finish);
  assert.equal(after.get(`parts/${two}`).shape, before.get(`parts/${two}`).shape);
});

test('样子指纹认得哪一片用哪一种：用着的几种一样、分法不一样的两份不是一个样', () => {
  const dressed = (order) => {
    const b = builder();
    const made = ['red', 'blue'].map((name, k) => {
      const i = b.material(name);
      b.json.materials[i] = { pbrMetallicRoughness: { baseColorFactor: [1 - k, 0, k, 1] } };
      return i;
    });
    const mesh = b.mesh(order.map((k, n) => ({ ...b.shape([1, n + 1, 1], 4), material: made[k] })));
    const node = b.node({ name: 'cup', mesh });
    b.roots(node, b.node({ name: 'x', mesh: b.mesh([b.shape([2, 1, 1], 4)]), translation: [3, 0, 0] }));
    return nowOf(built(b.finish()).table).get(`parts/${node}`);
  };
  const [a, b] = [dressed([0, 1, 1]), dressed([0, 1, 0])];
  assert.deepEqual(a.looks, b.looks);
  assert.notEqual(a.finish, b.finish);
});

// ---- 挪 ----

/** 房间里一张桌子（带一只碗）和一把椅子。 */
function room({ table: tableAt = { translation: [1, 0, 0] }, bowl = {}, chair = {}, animate = null, roots = 1 } = {}) {
  const b = builder();
  const bowlNode = b.node({ name: 'bowl', mesh: b.mesh([b.shape([0.3, 0.2, 0.3], 4)]), translation: [0.2, 1, 0], ...bowl });
  const desk = b.node({ name: 'desk', mesh: b.mesh([b.shape([2, 0.1, 1], 12)]), ...tableAt }, [bowlNode]);
  const seat = b.node({ name: 'chair', mesh: b.mesh([b.shape([0.5, 1, 0.5], 12)]), translation: [-2, 0, 0], ...chair });
  if (roots === 1) b.roots(b.node({ name: 'room' }, [desk, seat]));
  else b.roots(desk, seat);
  if (animate !== null) {
    const times = b.accessor(new Float32Array([0, 1]), 5126, 'SCALAR', { min: [0], max: [1] });
    const moves = b.accessor(new Float32Array([1, 0, 0, 1, 0.5, 0]), 5126, 'VEC3');
    b.json.animations = [{ samplers: [{ input: times, output: moves }], channels: [{ sampler: 0, target: { node: animate === 'desk' ? desk : bowlNode, path: 'translation' } }] }];
  }
  return { ...built(b.finish()), desk: `parts/${desk}`, bowl: `parts/${bowlNode}`, chair: `parts/${seat}` };
}
const pointsMatch = async ({ bytes, json }, table, label = '') => {
  const out = put(json, table);
  assert.deepEqual(unsound(json, out), [], label);
  const off = await measure(bytes, rewritten(bytes, out), rulerEdits(json, table));
  assert.ok(off <= 1e-6, `${label} 点差 ${off}`);
  return out;
};

test('写位置、转动、大小三样的只改变了的那样；写矩阵的写矩阵；没改的节点原样', async () => {
  const made = room({ chair: { translation: [-2, 0, 0] } });
  const moved = await pointsMatch(made, withEdit(made.table, made.chair, { move: [0, 0.5, 0] }));
  assert.deepEqual(Object.keys(moved.nodes[idOf(made.chair)]).sort(), Object.keys(made.json.nodes[idOf(made.chair)]).sort());
  assert.deepEqual(moved.nodes[idOf(made.chair)].translation, [-2, 0.5, 0]);
  const turned = await pointsMatch(made, withEdit(made.table, made.chair, { rotate: [0, 90, 0] }));
  assert.ok(turned.nodes[idOf(made.chair)].rotation);
  assert.equal(turned.nodes[idOf(made.chair)].scale, undefined);
  for (const [i, node] of made.json.nodes.entries()) if (i !== idOf(made.chair)) assert.deepEqual(turned.nodes[i], node);
  const matrix = room({ chair: { translation: undefined, matrix: [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, -2, 0, 0, 1] } });
  const out = await pointsMatch(matrix, withEdit(matrix.table, matrix.chair, { move: [0, 0.5, 0], scale: 2 }));
  const node = out.nodes[idOf(matrix.chair)];
  assert.ok(node.matrix);
  assert.deepEqual([node.translation, node.rotation, node.scale], [undefined, undefined, undefined]);
  assert.deepEqual([node.matrix[3], node.matrix[7], node.matrix[11], node.matrix[15]], [0, 0, 0, 1]);
  agrees(matrix.bytes, matrix.json, withEdit(matrix.table, matrix.chair, { rotate: [10, 20, 30] }), '矩阵');
});

test('上一层改了，底下跟着走：D上 · D下', async () => {
  const made = room({ table: { translation: [1, 0, 0], rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2], scale: [2, 2, 2] } });
  const now = withEdit(withEdit(made.table, made.desk, { rotate: [0, 45, 0], move: [0, 0, 1] }), made.bowl, { move: [0.5, 0, 0], scale: 1.5 });
  await pointsMatch(made, now);
  agrees(made.bytes, made.json, now, '两层');
});

test('被动画直接管着的：上面垫一层没名字的节点带矩阵，动画原样，件号不变', async () => {
  const made = room({ animate: 'desk' });
  const now = withEdit(made.table, made.desk, { rotate: [0, 30, 0], move: [0, 0.2, 0] });
  const out = await pointsMatch(made, now, '动画');
  const holder = out.nodes.at(-1);
  assert.equal(out.nodes.length, made.json.nodes.length + 1);
  assert.equal(holder.name, undefined);
  assert.deepEqual(holder.children, [idOf(made.desk)]);
  assert.ok(holder.matrix);
  assert.deepEqual(out.nodes[idOf(made.desk)], made.json.nodes[idOf(made.desk)]);
  assert.deepEqual(out.animations, made.json.animations);
  const { back } = agrees(made.bytes, made.json, now, '动画');
  assert.deepEqual([...back.table.keys()], [...made.table.keys()]);
  // 再从写出来的文件上改一次（别的软件另存过就是这样）：垫着的那层照旧不算件。
  const again = withEdit(back.table, made.desk, { move: [1, 0, 0] });
  assert.deepEqual([...reopened(made.bytes, put(back.json, again)).table.keys()], [...made.table.keys()]);
  // 底下那只碗被动画管着，挪它：垫在它上面。
  const small = room({ animate: 'bowl' });
  await pointsMatch(small, withEdit(withEdit(small.table, small.bowl, { move: [0, 0, 0.3] }), small.desk, { scale: 2 }), '底下的');
});

test('整个模型：一个根就改它；几个根在上面垫一层，件号和名字不变', async () => {
  const one = room();
  const now = withEdit(one.table, 'model', { rotate: [0, 90, 0], move: [0, 1, 0], scale: 0.5 });
  const out = await pointsMatch(one, now, '单根');
  assert.equal(out.nodes.length, one.json.nodes.length);
  agrees(one.bytes, one.json, now, '单根');
  for (const name of [undefined, 'Scene', 'Room', 'chair']) {
    const many = room({ roots: 2 });
    const json = clone(many.json);
    if (name) json.scenes[0].name = name;
    const bytes = rewritten(many.bytes, json);
    const opened_ = opened(bytes);
    let table = withEdit(opened_.table, 'model', { rotate: [0, 90, 0] });
    // 场景和椅子同名时，归件把椅子认成整个模型自己的网格（没有单独的件号）。
    assert.equal(table.has(many.chair), name !== 'chair');
    if (table.has(many.chair)) table = withEdit(table, many.chair, { move: [1, 0, 0] });
    const { out: written, back } = agrees(bytes, opened_.json, table, `几个根 ${name}`);
    assert.equal(written.nodes.length, json.nodes.length + 1);
    assert.deepEqual(written.scenes[0].nodes, [json.nodes.length]);
    assert.equal(back.table.get('model').name, opened_.table.get('model').name);
    await pointsMatch({ bytes, json: opened_.json }, table, `几个根 ${name}`);
  }
});

test('整个挪和某个根上垫一层叠在一起：每个节点还是只有一个上一层', async () => {
  const made = room({ roots: 2, animate: 'desk' });
  const table = withEdit(withEdit(made.table, 'model', { move: [0, 2, 0] }), made.desk, { move: [1, 0, 0] });
  const out = put(made.json, table);
  const above = out.nodes.flatMap((node) => node.children ?? []);
  assert.deepEqual(above, [...new Set(above)], '有节点挂了两处');
  const reached = new Set(out.scenes[0].nodes);
  for (const i of reached) for (const child of out.nodes[i].children ?? []) reached.add(child);
  assert.equal(reached.size, out.nodes.length, '有节点从场景走不到');
  await pointsMatch(made, table, '叠着垫');
});

test('挪成正好归零的位置：归件不跟着变（垫一层，原节点不动）', () => {
  const b = builder();
  const still = b.node({ name: 'a', mesh: b.mesh([b.shape([1, 1, 1], 4)]) });
  const off = b.node({ name: 'b', mesh: b.mesh([b.shape([1, 2, 1], 4)]), translation: [3, 0, 0] });
  b.roots(b.node({ name: 'pair' }, [still, off]), b.node({ name: 'z', mesh: b.mesh([b.shape([1, 1, 3], 4)]) }));
  const { json, bytes, table } = built(b.finish());
  assert.ok(table.has(`parts/${off}`));
  const { back } = agrees(bytes, json, withEdit(table, `parts/${off}`, { move: [-3, 0, 0] }), '归零');
  assert.deepEqual([...back.table.keys()], [...table.keys()]);
  assert.deepEqual(back.table.get(`parts/${off}`).box.center, [0, 0, 0]);
});

test('连着骨骼的单挪拒，写明该挪哪一件；整个挪，蒙皮的点跟着骨头走', async () => {
  const { json, table } = opened(fixture('robot'));
  const [path, data] = [...table].find(([, d]) => d.carrier !== undefined);
  assert.throws(() => put(json, withEdit(table, path, { move: [0, 1, 0] })), { why: 'carrier', path });
  assert.ok(data.carrier === null || table.has(`parts/${data.carrier}`));
  const now = withEdit(table, 'model', { move: [0, 1, 0], rotate: [0, 45, 0], scale: 2 });
  const out = await pointsMatch({ bytes: fixture('robot'), json }, now, '整个机器人');
  agrees(fixture('robot'), json, now, '整个机器人');
  assert.deepEqual(out.skins, json.skins);
  // 只换色不挪：骨骼件照样能改。
  const look = data.looks.length ? path : [...table].find(([p, d]) => p !== 'model' && d.looks.length)[0];
  put(json, withEdit(table, look, { paint: { 0: { color: '#112233' } } }));
});

test('一件自己装着整副骨架的能单挪', async () => {
  const b = builder();
  const joint = b.node({ name: 'hip' });
  const armature = b.node({ name: 'armature' }, [joint]);
  const body = b.node({ name: 'body', mesh: b.mesh([b.weights(b.shape([1, 2, 1], 4))]), skin: 0 });
  const hat = b.node({ name: 'hat', mesh: b.mesh([b.shape([0.5, 0.5, 0.5], 4)]), translation: [0, 2, 0] });
  const figure = b.node({ name: 'figure' }, [armature, body, hat]);
  b.roots(b.node({ name: 'room' }, [figure, b.node({ name: 'x', mesh: b.mesh([b.shape([1, 1, 3], 4)]), translation: [4, 0, 0] })]));
  b.json.skins = [{ joints: [joint] }];
  const made = built(b.finish());
  assert.equal(made.table.get(`parts/${figure}`).carrier, undefined);
  assert.equal(made.table.get(`parts/${body}`)?.carrier, figure);
  await pointsMatch(made, withEdit(made.table, `parts/${figure}`, { move: [2, 0, 0], rotate: [0, 30, 0] }), '整个人');
  agrees(made.bytes, made.json, withEdit(made.table, `parts/${figure}`, { move: [2, 0, 0], rotate: [0, 30, 0] }), '整个人');
});

test('上一层歪着缩时转会歪，写不成合法的矩阵：拒；挪和缩照做', async () => {
  const made = room({ table: { translation: [1, 0, 0], scale: [1, 3, 1] } });
  assert.throws(() => put(made.json, withEdit(made.table, made.bowl, { rotate: [0, 0, 30] })), { why: 'sheared', path: made.bowl });
  const before = JSON.stringify(made.json);
  assert.throws(() => placeIn(made.json, withEdit(made.table, made.bowl, { rotate: [0, 0, 30] }), made.bowl), { why: 'sheared', path: made.bowl }, '页面照着摆的同一句');
  assert.ok(placeIn(made.json, withEdit(made.table, made.bowl, { rotate: [0, 90, 0] }), made.bowl));
  assert.equal(JSON.stringify(made.json), before, '只是查一查，原件的描述不动');
  await pointsMatch(made, withEdit(made.table, made.bowl, { move: [0, 1, 0], scale: 2 }), '歪缩下面');
  await pointsMatch(made, withEdit(made.table, made.bowl, { rotate: [0, 90, 0] }), '绕着歪缩的那根轴转是不歪的');
});

test('上一层的缩放只差在单精度的末位上（导出软件常见）：照转，不多写缩放', async () => {
  const made = room({ table: { translation: [1, 0, 0], scale: [1, 0.9999995231628418, 1.000000476837158] } });
  const table = withEdit(made.table, made.bowl, { rotate: [20, 30, 40] });
  const out = await pointsMatch(made, table, '末位不齐');
  assert.equal(out.nodes[idOf(made.bowl)].scale, undefined);
  assert.ok(out.nodes[idOf(made.bowl)].rotation);
});

test('写出来不是个数的（大到单精度装不下、转角算不出）：拒，不写', () => {
  const made = room({ table: { translation: [1, 0, 0], scale: [0.001, 0.001, 0.001] } });
  for (const edit of [{ move: [1e308, 0, 0] }, { move: [1e39, 0, 0] }, { rotate: [1e308, 0, 0] }]) {
    for (const part of [made.bowl, made.chair, 'model']) {
      assert.throws(() => put(made.json, withEdit(made.table, part, edit)), { why: 'bad' }, `${part} ${JSON.stringify(edit)}`);
    }
  }
});

test('歪缩的上一层差在末位上，动画管着的、写矩阵的也照转', async () => {
  const noisy = { translation: [1, 0, 0], scale: [1, 0.9999995231628418, 1.000000476837158] };
  for (const [label, made] of [
    ['动画管着', room({ table: noisy, animate: 'bowl' })],
    ['写矩阵', room({ table: noisy, bowl: { translation: undefined, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.2, 1, 0, 1] } })],
  ]) await pointsMatch(made, withEdit(made.table, made.bowl, { rotate: [20, 30, 40] }), label);
});

test('只有一个根、两个场景都挂着它：整个模型挪拒（写和页面照着摆同一句），单件照挪', () => {
  const made = room();
  const json = clone(made.json);
  json.scenes.push({ nodes: [...json.scenes[0].nodes] });
  const both = opened(rewritten(made.bytes, json));
  for (const fields of [{ move: [0, 2, 0] }, { rotate: [0, 90, 0] }, { scale: 2 }]) {
    const table = withEdit(both.table, 'model', fields);
    assert.throws(() => put(both.json, table), { why: 'scenes', path: 'model' }, JSON.stringify(fields));
    assert.throws(() => placeIn(both.json, table, 'model'), { why: 'scenes' }, JSON.stringify(fields));
  }
  assert.notDeepEqual(put(both.json, withEdit(both.table, made.chair, { move: [1, 0, 0] })), both.json);
});

test('几个场景共用着根：整个挪拒；根上垫一层时每个场景都换过去', async () => {
  const made = room({ roots: 2, animate: 'desk' });
  const json = clone(made.json);
  json.scenes.push({ nodes: [...json.scenes[0].nodes] });
  const bytes = rewritten(made.bytes, json);
  const both = opened(bytes);
  assert.throws(() => put(both.json, withEdit(both.table, 'model', { move: [0, 1, 0] })), { why: 'scenes', path: 'model' });
  const out = await pointsMatch({ bytes, json: both.json }, withEdit(both.table, made.desk, { move: [1, 0, 0] }), '共用根');
  assert.deepEqual(out.scenes[1].nodes, out.scenes[0].nodes);
  assert.notDeepEqual(out.scenes[0].nodes, both.json.scenes[0].nodes);
});

test('形状指纹：底下有件挪了，上一层和整个模型的变（同样的改法同一串）；只换色、整个挪，谁的都不变', () => {
  const made = room();
  const shapes = (table) => Object.fromEntries([...nowOf(table)].map(([path, data]) => [path, data.shape]));
  const was = shapes(made.table);
  assert.ok(Object.values(was).every(Boolean));
  const moved = withEdit(made.table, made.bowl, { move: [0, 0.5, 0] });
  const now = shapes(moved);
  assert.notEqual(now[made.desk], was[made.desk]);
  assert.notEqual(now.model, was.model);
  assert.deepEqual([now[made.bowl], now[made.chair]], [was[made.bowl], was[made.chair]]);
  assert.deepEqual(shapes(withEdit(made.table, made.bowl, { move: [0, 0.5, 0] })), now);
  assert.deepEqual(shapes(withEdit(made.table, made.bowl, { paint: { 0: { color: '#112233' } } })), was);
  assert.deepEqual(shapes(withEdit(made.table, 'model', { move: [1, 0, 0], rotate: [0, 30, 0], scale: 2 })), was);
});

test('上一层缩成了零：挪不了', () => {
  const made = room({ table: { translation: [1, 0, 0], scale: [0, 0, 0] } });
  assert.throws(() => put(made.json, withEdit(made.table, made.bowl, { move: [0, 1, 0] })), { why: 'flat', path: made.bowl });
});

test('不像样的改动、对不上的件号、超限的表：拒，不写', () => {
  const made = room();
  const bad = [
    { move: [0, Number.NaN, 0] }, { move: [1, 2] }, { rotate: ['90', 0, 0] }, { scale: 0 }, { scale: 101 }, { scale: Infinity },
    { paint: { 9: { color: '#000000' } } }, { paint: { 0: { color: 'red' } } }, { paint: { 0: { rough: 2 } } }, { paint: { 0: { shiny: 1 } } }, { paint: { 0: { plain: 'yes' } } },
  ];
  for (const edit of bad) assert.throws(() => put(made.json, withEdit(made.table, made.chair, edit)), { why: 'bad' }, JSON.stringify(edit));
  const other = room({ chair: { name: 'stool' } });
  const ghost = new Map(made.table).set('parts/99', { ...made.table.get(made.chair), move: [1, 0, 0] });
  assert.throws(() => put(made.json, ghost), { why: 'missing' });
  assert.ok(other);
  const over = new Map([['model', { ...made.table.get('model'), over: true, move: [1, 0, 0] }]]);
  assert.throws(() => put(made.json, over), { why: 'over' });
});

test('二十五片的件合成一片记，挪了照样对得上', async () => {
  const b = builder();
  const slots = Array.from({ length: 30 }, (_, n) => b.node({ mesh: b.mesh([b.shape([1, 1, 1], 4)]), translation: [n, n % 3, 0] }));
  // 网格不直接挂在件上：一层层空壳套着，归成一件里的很多片。
  const many = b.node({ name: 'row' }, slots);
  b.roots(many, b.node({ name: 'x', mesh: b.mesh([b.shape([1, 1, 3], 4)]) }));
  const made = built(b.finish());
  const data = made.table.get(`parts/${many}`);
  assert.ok(data, '没归成一件');
  assert.ok(data.own.length <= 24, `记了 ${data.own.length} 片`);
  const now = withEdit(made.table, `parts/${many}`, { rotate: [0, 0, 30], move: [0, 2, 0] });
  await pointsMatch(made, now, '很多片');
  agrees(made.bytes, made.json, now, '很多片');
});

// ---- 一项一项、矩阵、页面照着摆、手上的动作 ----

test('一件里一项一项：取得出、放得回，和原样一样的项去掉', () => {
  const { table, left } = chairs();
  const data = table.get(left);
  const items = itemsOf(data);
  assert.deepEqual([...items.keys()], ['', 'move.0', 'move.1', 'move.2', 'rotate', 'scale', 'paint.0.color', 'paint.0.rough', 'paint.0.metal']);
  assert.deepEqual([items.get('move.1'), items.get('rotate'), items.get('scale'), items.get('paint.0.rough')], [0, [0, 0, 0], 1, 0.8]);
  assert.deepEqual(items.get(''), data);
  let now = putItem(data, 'move.1', 0.03);
  assert.deepEqual(now.move, [0, 0.03, 0]);
  now = putItem(putItem(now, 'rotate', [0, 90, 0]), 'paint.0.color', '#3355AA');
  assert.equal(now.paint[0].color, '#3355aa');
  assert.deepEqual(itemsOf(now).get(''), data, '认的那半不带改的');
  now = putItem(putItem(putItem(now, 'move.1', 0), 'rotate', [0, 360, 0]), 'paint.0.color', undefined);
  assert.deepEqual(now, data);
  assert.deepEqual(putItem(putItem(data, 'scale', 2), '', { ...data, name: 'x' }), { ...data, name: 'x', scale: 2 });
  assert.deepEqual(tidy({ ...data, move: [0, 0, 0], rotate: [0, 0, 0], scale: 1, paint: {} }), data);
});

test('改动的矩阵：绕那个中心转和缩；先绕竖轴、再 x、再 z', () => {
  const at = (m, p) => [0, 1, 2].map((k) => Math.round((m[k] * p[0] + m[4 + k] * p[1] + m[8 + k] * p[2] + m[12 + k]) * 1e9) / 1e9 + 0);
  assert.equal(shiftOf({}, [1, 2, 3]), null);
  assert.deepEqual(at(shiftOf({ rotate: [10, 20, 30], scale: 3 }, [1, 2, 3]), [1, 2, 3]), [1, 2, 3]);
  assert.deepEqual(at(shiftOf({ move: [1, 0, 0] }, [1, 2, 3]), [0, 0, 0]), [1, 0, 0]);
  assert.deepEqual(at(shiftOf({ rotate: [0, 90, 0] }, [0, 0, 0]), [1, 0, 0]), [0, 0, -1]);
  // Ry·Rx·Rz：点先绕 z、再绕 x、最后绕 y。
  assert.deepEqual(at(shiftOf({ rotate: [90, 90, 90] }, [0, 0, 0]), [1, 0, 0]), [1, 0, 0]);
});

test('页面照着摆的节点和矩阵，就是写进文件的那一个', () => {
  const made = room({ table: { translation: [1, 0, 0], rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2] } });
  const now = withEdit(made.table, made.bowl, { move: [0.3, 0, 0], rotate: [0, 45, 0] });
  const { at, matrix } = placeIn(made.json, now, made.bowl);
  assert.equal(at, idOf(made.bowl));
  assert.equal(placeIn(made.json, now, made.chair), null);
  const out = put(made.json, now);
  const local = (node) => {
    const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1], [sx, sy, sz] = node.scale ?? [1, 1, 1], [tx, ty, tz] = node.translation ?? [0, 0, 0];
    return [(1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0, 2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0, 2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0, tx, ty, tz, 1];
  };
  const [want, got] = [mul(matrix, local(made.json.nodes[at])), local(out.nodes[at])];
  for (let k = 0; k < 16; k += 1) assert.ok(Math.abs(want[k] - got[k]) < 1e-9, `第 ${k} 个数`);
});

test('手上的动作换成该记的数：上一层转过、缩过，画面上往右就是往右；几件绕交来的那一点转，互相的距离不变', () => {
  const made = room({ table: { translation: [1, 0, 0] } });
  const turned = withEdit(made.table, made.desk, { rotate: [0, 90, 0], scale: 2 });
  const before = nowOf(turned).get(made.bowl).box.center;
  const edits = dragged(turned, [made.bowl], { move: [1, 0, 0] });
  assert.deepEqual(Object.keys(edits), [made.bowl]);
  assert.deepEqual(Object.keys(edits[made.bowl]), ['move']);
  const after = nowOf(withEdit(turned, made.bowl, edits[made.bowl])).get(made.bowl).box.center;
  assert.ok(Math.abs(after[0] - before[0] - 1) < 1e-4 && Math.abs(after[1] - before[1]) < 1e-4 && Math.abs(after[2] - before[2]) < 1e-4, `${before} → ${after}`);

  const pair = [made.desk, made.chair];
  const centerOf = (path) => made.table.get(path).box.center;
  const pivot = centerOf(made.desk).map((v, k) => (v + centerOf(made.chair)[k]) / 2);
  const gap = (table) => Math.hypot(...nowOf(table).get(made.desk).box.center.map((v, k) => v - nowOf(table).get(made.chair).box.center[k]));
  const spun = dragged(made.table, [...pair, made.bowl], { rotate: [0, 90, 0], pivot });
  assert.deepEqual(Object.keys(spun).sort(), [...pair].sort(), '选着上下两层只记最上面的');
  const now = pair.reduce((table, path) => withEdit(table, path, spun[path]), made.table);
  // 桌子连碗的外框转 90 度还是同一个中心上的框，三件之间的距离不变。
  assert.ok(Math.abs(gap(now) - gap(made.table)) < 1e-3);
  assert.deepEqual(spun[made.desk].rotate, [0, 90, 0]);
  const bigger = dragged(made.table, pair, { scale: 2, pivot });
  for (const drag of [{ rotate: [0, 90, 0] }, { scale: 2 }]) assert.throws(() => dragged(made.table, pair, drag), /pivot/, '绕哪一点不给，不自己猜');
  assert.equal(bigger[made.chair].scale, 2);
  assert.ok(Math.abs(gap(pair.reduce((table, path) => withEdit(table, path, bigger[path]), made.table)) - 2 * gap(made.table)) < 1e-3);
  // 单独一件原地转：中心不跑，move 不动。
  assert.deepEqual(Object.keys(dragged(made.table, [made.chair], { rotate: [0, 30, 0], pivot: centerOf(made.chair) })[made.chair]).sort(), ['rotate']);
});

test('改过以后的量：顶点外框的中心和尺寸与 nowOf 说的一样（轴对齐时）', async () => {
  const made = room();
  const now = withEdit(made.table, made.chair, { move: [0, 1, 0], scale: 2 });
  const model = await load(rewritten(made.bytes, put(made.json, now)));
  const points = vertices(model, { clip: -1, t: 0 }).get(idOf(made.chair));
  const low = [0, 1, 2].map((k) => Math.min(...points.filter((_, n) => n % 3 === k)));
  const high = [0, 1, 2].map((k) => Math.max(...points.filter((_, n) => n % 3 === k)));
  const { box } = nowOf(now).get(made.chair);
  assert.deepEqual([box.center, box.size], [[-2, 1, 0], [1, 2, 1]]);
  for (let k = 0; k < 3; k += 1) {
    assert.ok(Math.abs((low[k] + high[k]) / 2 - box.center[k]) < 1e-5);
    assert.ok(Math.abs(high[k] - low[k] - box.size[k]) < 1e-5);
  }
  assert.equal(apart(new Map([[0, points]]), new Map([[0, points]])), 0);
  assert.ok(diagonal(new Map([[0, points]])) > 0);
  assert.ok(formOf(made.json) && factsOf(made.json).get('model'));
});
