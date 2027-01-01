// 助手用 `artifact_write` 改模型里的几样：换色、挪、转、改大小。和人走同一条路（acts.mjs → 对账 → 写文件 → 记版本），
// 这里只考助手这一头：读到什么、写得进去、写错了怎么说、回执说什么。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { act } from '../plugin/lib/three-d/acts.mjs';
import { factsOf } from '../plugin/lib/three-d/edit.mjs';
import { formOf } from '../plugin/lib/three-d/parts.mjs';
import { readGlb } from '../plugin/lib/three-d/glb.mjs';
import { builder, glb } from './fixtures/three-d/make.mjs';
import { hash, PNG } from './support/three-d-edit.mjs';
import { env } from './support/three-d-env.mjs';

/** 两把椅子（座面、靠背，共用木料和布）、一张桌子上放着碗。 */
function dining() {
  const b = builder();
  const paint = (name, color) => {
    const i = b.material(name);
    b.json.materials[i] = { name, pbrMetallicRoughness: { baseColorFactor: color, roughnessFactor: 0.8 } };
    return i;
  };
  const wood = paint('wood', [0.5, 0.25, 0.1, 1]), cloth = paint('cloth', [0.1, 0.2, 0.7, 1]);
  const seat = b.mesh([{ ...b.shape([0.6, 0.2, 0.6], 8), material: wood }, { ...b.shape([0.5, 0.1, 0.5], 4), material: cloth }], 'seat');
  const back = b.mesh([{ ...b.shape([0.6, 0.8, 0.1], 4), material: wood }], 'back');
  const chair = (x) => b.node({ name: 'chair', translation: [x, 0, 0] }, [b.node({ name: 'seat', mesh: seat, translation: [0, 0.5, 0] }), b.node({ name: 'back', mesh: back, translation: [0, 1.1, -0.25] })]);
  const chairs = [chair(-2), chair(2)];
  const bowl = b.node({ name: 'bowl', mesh: b.mesh([b.shape([0.3, 0.2, 0.3], 6)], 'bowl'), translation: [0, 0.2, 0] });
  const table = b.node({ name: 'table', mesh: b.mesh([{ ...b.shape([2, 0.1, 1], 4), material: wood }], 'top'), translation: [0, 0.8, 0] }, [bowl]);
  b.roots(b.node({ name: 'set' }, [...chairs, table]));
  const made = b.finish();
  return glb(made.json, made.bin);
}

const tableIn = (bytes) => {
  const { json, bin } = readGlb(bytes);
  return factsOf(json, { src: hash(bytes), form: hash(formOf(json)), bin, hash });
};
const binOf = (bytes) => Buffer.from(readGlb(bytes).bin);

async function open(t, bytes = dining(), name = 'a.glb') {
  const e = await env(t, { [name]: bytes });
  await e.open(name);
  return Object.assign(e, {
    /** 读一遍，照叫法找一件：→ { path, hash, line, edits?, data? }。`ids` 给了就带全部的数。 */
    async part(words, { session = 's1' } = {}) {
      const read = await e.call('read', { file: name }, session);
      const one = read.parts.find((part) => part.at.endsWith(`「${words}」`));
      assert.ok(one, `${words}：${read.parts.map((part) => part.at).join(' ')}`);
      const path = /#(parts\/\d+)/.exec(one.at)[1];
      return { ...one, path };
    },
    async patch(writes, { session = 's1' } = {}) {
      return e.call('write', { file: name, writes: writes.map(([path, patch, ifMatch]) => ({ op: 'update', path, patch, ifMatch })) }, session);
    },
    async written() {
      await e.buffer.flush(e.id(name));
      return e.disk(name);
    },
    async version() {
      return (await e.buffer.snapshot(e.id(name))).version;
    },
  });
}

test('read 能改的带 hash；给 ids 另回几种料现在什么色', async (t) => {
  const e = await open(t);
  const read = await e.call('read', { file: 'a.glb' });
  assert.match(read.model.hash, /^[0-9a-f]{64}$/);
  for (const one of read.parts) assert.match(one.hash, /^[0-9a-f]{64}$/, one.at);
  assert.equal(read.note, undefined);
  assert.equal(read.problem, undefined);
  const seat = await e.part('chair 1 › seat');
  const [full] = (await e.call('read', { file: 'a.glb', ids: [seat.path] })).parts;
  assert.deepEqual(full.data.looks.map((look) => [look.color, look.rough]), [['#bc8959', 0.8], ['#597cda', 0.8]]);
  assert.equal(full.hash, seat.hash);
});

test('助手挪一件、换色：文件变了，顶点数据一字不动，另一把椅子原样；写 null 全退回去就是原件', async (t) => {
  const original = dining();
  const e = await open(t, original);
  const seat = await e.part('chair 1 › seat');
  const done = await e.patch([[seat.path, { move: [0, 0.3, 0], paint: { 1: { color: '#3355AA' } } }, seat.hash]]);
  assert.equal(done.written, true, JSON.stringify(done));
  const disk = await e.written();
  assert.ok(!disk.equals(original));
  assert.ok(binOf(disk).equals(binOf(original)), '数据块');
  const [was, now] = [tableIn(original), tableIn(disk)];
  assert.ok(Math.abs(now.get(seat.path).box.center[1] - was.get(seat.path).box.center[1] - 0.3) < 1e-6);
  const other = (await e.part('chair 2 › seat')).path;
  assert.deepEqual([now.get(other).box, now.get(other).looks], [was.get(other).box, was.get(other).looks]);
  const after = await e.part('chair 1 › seat');
  assert.deepEqual(after.edits, { move: [0, 0.3, 0], paint: { 1: { color: '#3355aa' } } });
  assert.equal(after.hash, done.hashes[seat.path]);

  const back = await e.patch([[seat.path, { move: null, paint: { 1: { color: null } } }, after.hash]]);
  assert.equal(back.written, true, JSON.stringify(back));
  assert.ok((await e.written()).equals(original), '退回去是原件那一份字节');
  assert.equal((await e.part('chair 1 › seat')).edits, undefined);
});

test('转、改大小、整个模型，同一批里几件', async (t) => {
  const e = await open(t);
  const table = await e.part('table'), bowl = await e.part('table › bowl');
  const model = (await e.call('read', { file: 'a.glb' })).model;
  const done = await e.patch([[table.path, { rotate: [0, 90, 0] }, table.hash], [bowl.path, { scale: 2 }, bowl.hash], ['model', { scale: 0.5 }, model.hash]]);
  assert.equal(done.written, true, JSON.stringify(done));
  const documents = await e.documents('a.glb');
  assert.deepEqual([documents.get(table.path).rotate, documents.get(bowl.path).scale, documents.get('model').scale], [[0, 90, 0], 2, 0.5]);
});

test('改过以后别人又改了这一件：拿老的 hash 写，一个字都不写', async (t) => {
  const e = await open(t);
  const seat = await e.part('chair 1 › seat');
  assert.equal((await e.patch([[seat.path, { move: [0, 1, 0] }, seat.hash]])).written, true);
  const version = await e.version();
  const again = await e.patch([[seat.path, { scale: 2 }, seat.hash]]);
  assert.equal(again.written, false, JSON.stringify(again));
  assert.equal(await e.version(), version);
});

test('两个会话改同一件的不同项：后到的重读再写，两样都在', async (t) => {
  const e = await open(t);
  const mine = await e.part('chair 1 › seat', { session: 's1' }), theirs = await e.part('chair 1 › seat', { session: 's2' });
  assert.equal((await e.patch([[mine.path, { move: [0, 1, 0] }, mine.hash]], { session: 's1' })).written, true);
  assert.equal((await e.patch([[theirs.path, { paint: { 0: { color: '#112233' } } }, theirs.hash]], { session: 's2' })).written, false);
  const again = await e.part('chair 1 › seat', { session: 's2' });
  assert.equal((await e.patch([[again.path, { paint: { 0: { color: '#112233' } } }, again.hash]], { session: 's2' })).written, true);
  const data = (await e.documents('a.glb')).get(mine.path);
  assert.deepEqual([data.move, data.paint], [[0, 1, 0], { 0: { color: '#112233' } }]);
});

test('认出来的那半写不了，点名是哪一样；删、整份换也不收；文件和版本不动', async (t) => {
  const original = dining();
  const e = await open(t, original);
  const seat = await e.part('chair 1 › seat');
  const say = (write, message) => assert.rejects(e.call('write', { file: 'a.glb', writes: [write] }), { message });
  await say({ op: 'update', path: seat.path, patch: { name: 'x', move: [1, 0, 0] }, ifMatch: seat.hash }, /parts\/\d+「chair 1 › seat」.*name.*写不了.*move、rotate、scale、paint/);
  await say({ op: 'delete', path: seat.path, ifMatch: seat.hash }, /删不了.*藏起来/);
  await say({ op: 'set', path: seat.path, data: { move: [1, 0, 0] }, ifMatch: seat.hash }, /update.*patch/);
  await say({ op: 'update', path: 'parts/999', patch: { scale: 2 }, ifMatch: null }, /没有 parts\/999 这一件/);
  assert.equal(await e.version(), 1);
  assert.ok((await e.written()).equals(original));
});

/** 一个带骨头的小人（蒙皮挂在两根骨头上，收在「figure」这一组里），旁边一把老材质的凳子。 */
function figure() {
  const b = builder();
  const old = b.material('old');
  b.json.materials[old] = { name: 'old', extensions: { KHR_materials_pbrSpecularGlossiness: { diffuseFactor: [1, 0, 0, 1] } } };
  const tip = b.node({ name: 'tip', translation: [0, 1, 0] });
  const hip = b.node({ name: 'hip', translation: [0, 1, 0] }, [tip]);
  const body = b.shape([0.5, 2, 0.5], 12);
  body.attributes.JOINTS_0 = b.accessor(new Uint8Array(32), 5121, 'VEC4');
  body.attributes.WEIGHTS_0 = b.accessor(new Float32Array(32).map((_, n) => (n % 4 === 0 ? 1 : 0)), 5126, 'VEC4');
  b.json.skins = [{ joints: [hip, tip] }];
  const mesh = b.node({ name: 'body', mesh: b.mesh([body]), skin: 0 });
  const hat = b.node({ name: 'hat', translation: [0, 2.4, 0], mesh: b.mesh([b.shape([0.4, 0.2, 0.4], 2)], 'hat') });
  const person = b.node({ name: 'figure' }, [b.node({ name: 'armature' }, [hip]), mesh, hat]);
  const stool = b.node({ name: 'stool', translation: [3, 0, 0], mesh: b.mesh([{ ...b.shape([0.4, 0.4, 0.4], 4), material: old }], 'stool') });
  b.roots(b.node({ name: 'room' }, [person, stool]));
  b.json.extensionsUsed = ['KHR_materials_pbrSpecularGlossiness'];
  const made = b.finish();
  return glb(made.json, made.bin);
}

const literal = (text) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

/** 这一写该被拒，报错原话对得上，文件和版本都不动。 */
async function refused(e, original, path, patch, message) {
  const read = await e.call('read', { file: 'a.glb' });
  const hashOf = path === 'model' ? read.model.hash : read.parts.find((one) => one.at.includes(`#${path}「`))?.hash;
  await assert.rejects(e.call('write', { file: 'a.glb', writes: [{ op: 'update', path, patch, ifMatch: hashOf ?? null }] }), (error) => {
    assert.match(error.message, message);
    return true;
  }, JSON.stringify(patch));
  assert.equal(await e.version(), 1);
  assert.ok((await e.written()).equals(original));
}

/** 一只两款颜色的鞋、一片镂空的叶子。 */
function fittings() {
  const b = builder();
  const red = b.material('red'), green = b.material('green'), foliage = b.material('foliage');
  b.json.images = [{ bufferView: b.view(PNG), mimeType: 'image/png' }];
  b.json.textures = [{ source: 0 }];
  b.json.materials[foliage] = { name: 'foliage', alphaMode: 'MASK', pbrMetallicRoughness: { baseColorTexture: { index: 0 } } };
  b.json.extensions = { KHR_materials_variants: { variants: [{ name: 'g' }] } };
  b.json.extensionsUsed = ['KHR_materials_variants'];
  const shoe = b.node({ name: 'shoe', mesh: b.mesh([{ ...b.shape([1, 1, 1], 4), material: red, extensions: { KHR_materials_variants: { mappings: [{ material: green, variants: [0] }] } } }]) });
  const leaf = b.node({ name: 'leaf', mesh: b.mesh([{ ...b.shape([1, 2, 0.1], 4), material: foliage }]), translation: [3, 0, 0] });
  b.roots(shoe, leaf);
  const made = b.finish();
  return glb(made.json, made.bin);
}

test('换不了色、去不掉花纹的料：read 标着 fixed、keep；写了报哪一件、第几种料、为什么', async (t) => {
  const original = fittings();
  const e = await open(t, original);
  const shoe = await e.part('shoe'), leaf = await e.part('leaf');
  const read = await e.call('read', { file: 'a.glb', ids: [shoe.path, leaf.path] });
  assert.deepEqual(read.parts.map((one) => [one.data.looks[0].fixed, one.data.looks[0].keep]), [['variants', undefined], [undefined, true]]);
  await refused(e, original, shoe.path, { paint: { 0: { rough: 0.2 } } }, literal(`${shoe.path}「shoe」：第 0 种料换不了色：这种料有好几款颜色`));
  await refused(e, original, leaf.path, { paint: { 0: { plain: true } } }, literal(`${leaf.path}「leaf」：第 0 种料花纹去不掉：透明是花纹带来的`));
  const documents = await e.documents('a.glb');
  assert.throws(() => act({ do: 'put', set: { [shoe.path]: { 'paint.0.color': '#000000' } } }, documents), /好几款颜色/);
  assert.throws(() => act({ do: 'put', set: { [leaf.path]: { 'paint.0.plain': true } } }, documents), /花纹去不掉/);
  const done = await e.patch([[leaf.path, { paint: { 0: { color: '#224422' } } }, leaf.hash]]);
  assert.equal(done.written, true, JSON.stringify(done));
});

test('给没有自己网格的一组写颜色：报错列出底下有料的几件', async (t) => {
  const original = dining();
  const e = await open(t, original);
  const group = await e.part('chair 1');
  const seat = await e.part('chair 1 › seat'), back = await e.part('chair 1 › back');
  await refused(e, original, group.path, { paint: { 0: { color: '#000000' } } },
    new RegExp(`${group.path}「chair 1」自己没有料，颜色写在底下这几件上：${seat.path}「chair 1 › seat」、${back.path}「chair 1 › back」`));
});

test('给连着骨骼的件写挪、转、大小：报错给该挪哪一件，不悄悄换；换色照收', async (t) => {
  const original = figure();
  const e = await open(t, original);
  const body = await e.part('figure › body'), person = await e.part('figure');
  for (const patch of [{ move: [0, 1, 0] }, { rotate: [0, 90, 0] }, { scale: 2 }]) {
    await refused(e, original, body.path, patch, new RegExp(`${body.path}「figure › body」：连着骨骼，单挪不了。要挪就写 ${person.path}「figure」`));
  }
  // 只去掉一项（本来就没有）、换色：不算挪。
  const painted = await e.patch([[body.path, { move: null, paint: { 0: { color: '#224466' } } }, body.hash]]);
  assert.equal(painted.written, true, JSON.stringify(painted));
});

test('单挪不了又没有可一起挪的那一件：报错说写整个模型', async (t) => {
  const original = await readFile(new URL('./fixtures/three-d/robot.glb', import.meta.url));
  const e = await open(t, original);
  const hand = await e.part('Hand.L');
  await refused(e, original, hand.path, { move: [0, 1, 0] }, new RegExp(`${hand.path}「Hand\\.L」：连着骨骼，单挪不了。要挪就写 model（整个模型一起）`));
});

test('最上面那几件在别的场景里也挂着：整个模型挪不了，说得出为什么，文件和版本不动；单件照收', async (t) => {
  const { json, bin } = readGlb(dining());
  json.scenes.push({ nodes: [...json.scenes[0].nodes] });
  const original = glb(json, bin), e = await open(t, original);
  const model = (await e.call('read', { file: 'a.glb' })).model, seat = await e.part('chair 1 › seat'), version = await e.version();
  for (const patch of [{ move: [0, 2, 0] }, { rotate: [0, 30, 0] }, { scale: 2 }]) {
    await assert.rejects(e.patch([['model', patch, model.hash]]), literal('整个模型：这个模型有几个场景共用着最上面那几件，整个挪不了'));
  }
  assert.equal(await e.version(), version);
  assert.ok((await e.disk('a.glb')).equals(original));
  assert.equal((await e.patch([[seat.path, { move: [0, 2, 0] }, seat.hash]])).written, true);
});

test('写错了点名哪一件、哪一项、该写什么', async (t) => {
  const original = figure();
  const e = await open(t, original);
  const stool = await e.part('stool');
  const at = `${stool.path}「stool」：`;
  const cases = [
    [{ paint: { 1: { color: '#000000' } } }, `${at}没有第 1 种料，这一件有 1 种（0～0）`],
    [{ paint: { 0: { color: '#000000' } } }, `${at}第 0 种料换不了色：这种老材质改不了颜色，换个软件重新导出就行`],
    [{ paint: 'red' }, `${at}paint 照第几种料写`],
    [{ move: [1, 2] }, `${at}move 写三个数 [x, y, z]`],
    [{ move: ['1', 2, 3] }, `${at}move 写三个数 [x, y, z]`],
    [{ move: [null, 2, 3] }, `${at}move 写三个数 [x, y, z]`],
    [{ rotate: 90 }, `${at}rotate 写三个角度（度）[x, y, z]`],
    [{ scale: 0 }, `${at}改动的数不对：scale 在 0.01 到 100 之间`],
    [{ scale: '2' }, `${at}改动的数不对：scale 在 0.01 到 100 之间`],
    [{}, `${at}patch 写 { move, rotate, scale, paint } 里的几样`],
  ];
  for (const [patch, message] of cases) {
    await refused(e, original, stool.path, patch, literal(message));
  }
  const hat = await e.part('figure › hat');
  await refused(e, original, hat.path, { paint: { 0: { colour: '#000000' } } }, literal(`${hat.path}「figure › hat」：paint.0 写 { color, rough, metal, plain } 里的几样`));
  await refused(e, original, hat.path, { paint: { 0: { color: 'blue' } } }, literal(`${hat.path}「figure › hat」：改动的数不对：color 写 #rrggbb`));
});

/** 照回执的 `was` 原样写回去。 */
const takeBack = (e, done) => e.patch(done.parts.map((one) => {
  const path = /#(parts\/\d+)/.exec(one.at)?.[1] ?? 'model';
  return [path, one.was, done.hashes[path]];
}));

test('回执：整行地址、改完的中心和尺寸、改之前那几项；换了色另带几种料现在什么色', async (t) => {
  const e = await open(t);
  const seat = await e.part('chair 1 › seat');
  const moved = await e.patch([[seat.path, { move: [0, 0.3, 0] }, seat.hash]]);
  assert.equal(moved.parts.length, 1);
  const [one] = moved.parts;
  const after = await e.part('chair 1 › seat');
  assert.equal(one.at, after.at);
  assert.match(one.at, /^a\.glb@2#parts\/\d+「chair 1 › seat」$/);
  assert.deepEqual(Object.keys(one).sort(), ['at', 'box', 'was']);
  assert.deepEqual(one.was, { move: null });
  assert.ok(Math.abs(one.box.center[1] - 0.8) < 1e-6, JSON.stringify(one.box));
  assert.deepEqual(one.box.size.map((v) => Math.round(v * 1000) / 1000), [0.6, 0.2, 0.6]);

  const painted = await e.patch([[seat.path, { paint: { 0: { color: '#112233' } }, move: [0, 0.3, 0] }, moved.hashes[seat.path]]]);
  assert.deepEqual(painted.parts[0].was, { paint: { 0: { color: null } } });
  assert.deepEqual(painted.parts[0].looks.map((look) => look.color), ['#112233', '#597cda']);
});

test('照 was 写回去：没改过的，文件就是原件；改过的，和改之前逐字节一样', async (t) => {
  const original = dining();
  const e = await open(t, original);
  const seat = await e.part('chair 1 › seat'), table = await e.part('table');
  const first = await e.patch([[seat.path, { move: [0.1, 0, 0], rotate: [0, 30, 0], scale: 1.5, paint: { 0: { color: '#aa0000', rough: 0.2 } } }, seat.hash], [table.path, { rotate: [0, 45, 0] }, table.hash]]);
  const edited = await e.written();
  assert.ok(!edited.equals(original));
  assert.equal((await takeBack(e, first)).written, true);
  assert.ok((await e.written()).equals(original), '原件原样');

  const again = await e.patch([[seat.path, { move: [0.1, 0, 0], rotate: [0, 30, 0], scale: 1.5, paint: { 0: { color: '#aa0000', rough: 0.2 } } }, (await e.part('chair 1 › seat')).hash], [table.path, { rotate: [0, 45, 0] }, (await e.part('table')).hash]]);
  assert.deepEqual(await e.written(), edited);
  const more = await e.patch([[seat.path, { move: [0, 2, 0], rotate: null, scale: null, paint: { 0: { rough: null, metal: 0.5 }, 1: { color: '#00aa00' } } }, again.hashes[seat.path]]]);
  assert.equal(more.written, true);
  assert.equal((await takeBack(e, more)).written, true);
  assert.ok((await e.written()).equals(edited), '和改之前逐字节一样');
});

test('跟着走了几件、上一层转过的说轴跟着转', async (t) => {
  const e = await open(t);
  const chair = await e.part('chair 1'), table = await e.part('table');
  const turned = await e.patch([[chair.path, { rotate: [0, 90, 0] }, chair.hash], [table.path, { scale: 2 }, table.hash]]);
  assert.deepEqual(turned.parts.map((one) => one.below), [2, 1]);
  assert.deepEqual(turned.parts.map((one) => one.axes), [undefined, undefined]);

  const seat = await e.part('chair 1 › seat'), bowl = await e.part('table › bowl');
  assert.equal(seat.axes, '上一层「chair 1」转过 90 度，move 的三个轴跟着它转了');
  assert.equal(bowl.axes, '上一层「table」缩放到 2 倍，move 的三个轴跟着它缩了');
  assert.equal((await e.part('chair 2 › seat')).axes, undefined);
  const moved = await e.patch([[seat.path, { move: [1, 0, 0] }, seat.hash]]);
  assert.equal(moved.parts[0].axes, seat.axes);
  assert.equal(moved.parts[0].below, undefined);
  const painted = await e.patch([[chair.path, { scale: 1.5 }, (await e.part('chair 1')).hash]]);
  assert.equal(painted.parts[0].below, 2);
  assert.equal((await e.part('chair 1 › seat')).axes, '上一层「chair 1」转过、缩过，move 的三个轴跟着它转、跟着它缩');
});

test('整个模型：回执的地址就是整份文件，跟着走的是全部；底下的件说整个模型转过', async (t) => {
  const e = await open(t);
  const model = (await e.call('read', { file: 'a.glb' })).model;
  const done = await e.patch([['model', { rotate: [0, 30, 45] }, model.hash]]);
  assert.equal(done.parts[0].at, 'a.glb@2');
  assert.equal(done.parts[0].below, (await e.call('read', { file: 'a.glb' })).parts.length);
  assert.equal((await e.part('chair 1')).axes, '整个模型转过个角度，move 的三个轴跟着它转了');
});

test('什么都没改的一写照收：不记版本、was 是空的，不拿上一写的充数；重交回那一写自己的 was，后来改过的照它的 hashes 写不进去', async (t) => {
  const e = await open(t);
  const seat = await e.part('chair 1 › seat');
  const person = async (set, n) => {
    const src = (await e.documents('a.glb')).get('model').src;
    assert.equal((await e.ask('POST', `/files/${e.id('a.glb')}/act`, { session: 's9', writeId: `w-${n}`, stack: 'st', src, do: 'put', set })).status, 200);
  };
  await e.patch([[seat.path, { move: [0, 1, 0] }, seat.hash]]);
  const now = (await e.part('chair 1 › seat')).hash, version = await e.version();
  for (const patch of [{ move: [0, 1, 0] }, { scale: 1 }, { rotate: null, paint: { 0: { color: null } } }]) {
    const empty = await e.patch([[seat.path, patch, now]]);
    assert.deepEqual([empty.written, empty.hashes[seat.path], empty.parts.map((one) => one.was)], [true, now, [{}]]);
  }
  assert.equal(await e.version(), version);
  // 拿老的 hash 写同样的值：还是照「对不上」回。
  assert.equal((await e.patch([[seat.path, { move: [0, 1, 0] }, seat.hash]])).written, false);
  // 一批里有一件真改了，整批照收，没改的那件 was 是空的。
  const bowl = await e.part('table › bowl');
  const mixed = await e.patch([[seat.path, { move: [0, 1, 0] }, now], [bowl.path, { scale: 2 }, bowl.hash]]);
  assert.deepEqual(mixed.parts.map((one) => one.was), [{}, { scale: null }]);

  const writes = { file: 'a.glb', operation: 'op-one', writes: [{ op: 'update', path: seat.path, patch: { scale: 3 }, ifMatch: (await e.part('chair 1 › seat')).hash }] };
  const one = await e.call('write', writes), two = await e.call('write', writes);
  assert.deepEqual([one.parts[0].was, two.parts[0].was], [{ scale: null }, { scale: null }]);
  await person({ [seat.path]: { scale: 4 } }, 2);
  const late = await e.call('write', writes);
  assert.deepEqual(late.parts[0].was, { scale: null });
  assert.equal((await takeBack(e, late)).written, false, '人后来改过的，不拿老的盖');
  assert.equal((await e.documents('a.glb')).get(seat.path).scale, 4);
});
