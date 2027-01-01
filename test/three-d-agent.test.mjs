// 助手用 `artifact_write` 改模型里的几样：换色、挪、转、改大小。和人走同一条路（acts.mjs → 对账 → 写文件 → 记版本），
// 这里只考助手这一头：读到什么、写得进去、写错了怎么说、回执说什么。
import assert from 'node:assert/strict';
import test from 'node:test';
import { factsOf } from '../plugin/lib/three-d/edit.mjs';
import { formOf } from '../plugin/lib/three-d/parts.mjs';
import { readGlb } from '../plugin/lib/three-d/glb.mjs';
import { builder, glb } from './fixtures/three-d/make.mjs';
import { hash } from './support/three-d-edit.mjs';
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

test('转、改大小、整个模型、同一批里两件和同一件写两次', async (t) => {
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
