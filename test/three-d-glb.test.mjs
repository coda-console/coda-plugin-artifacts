// 坏文件：回一句话，不抛到外面，读得出来的认表也不抛。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LIMITS, readGlb, writeGlb } from '../plugin/lib/three-d/glb.mjs';
import { tableOf } from '../plugin/lib/three-d/parts.mjs';
import { builder, glb, random, randomScene } from './fixtures/three-d/make.mjs';

const ROUNDS = Number(process.env.THREE_D_ROUNDS ?? 4000);
const good = () => {
  const b = builder();
  b.roots(b.node({ name: 'a', mesh: b.mesh([b.shape()]) }, [b.node({ name: 'b', mesh: b.mesh([b.shape([2, 1, 1])]) })]));
  return b.finish();
};
const problemOf = (json, bin) => readGlb(glb(json, bin)).problem;
const broken = (change) => {
  const made = good();
  change(made.json);
  return problemOf(made.json, made.bin);
};

test('好的读得出来', () => {
  const made = good();
  const read = readGlb(glb(made.json, made.bin));
  assert.equal(read.problem, undefined);
  assert.equal(read.json.nodes.length, 2);
  assert.equal(read.bin.length, made.bin.length);
});

test('换掉描述那一段写回去：长度按字节算、补空格到 4 的倍数，后面的块一个字节不动', () => {
  const made = good();
  // 不从 0 起的那种缓冲（读文件给的 Buffer 就可能是这样）。
  const whole = Buffer.concat([Buffer.alloc(3), glb(made.json, made.bin)]);
  const names = ['椅子', 'a'.repeat(1), 'abcd', '🪑 x'];
  for (const bytes of [whole.subarray(3), glb({ asset: { version: '2.0' } })]) {
    const tail = (file) => file.subarray(20 + new DataView(file.buffer, file.byteOffset).getUint32(12, true));
    for (const name of names) {
      const json = { ...readGlb(bytes).json, extras: { name } };
      const out = Buffer.from(writeGlb(bytes, json));
      const length = out.readUInt32LE(12);
      assert.equal(out.toString('ascii', 0, 4), 'glTF');
      assert.deepEqual([out.readUInt32LE(4), out.readUInt32LE(8), out.readUInt32LE(16)], [2, out.length, 0x4e4f534a]);
      assert.equal(length % 4, 0);
      const text = out.toString('utf8', 20, 20 + length);
      assert.equal(text, JSON.stringify(json).padEnd(text.length, ' '));
      assert.ok(length - Buffer.byteLength(JSON.stringify(json)) < 4);
      assert.equal(Buffer.compare(Buffer.from(tail(out)), Buffer.from(tail(bytes))), 0);
      assert.equal(readGlb(out).problem, undefined);
    }
  }
});

test('每一种坏法回一句说得出哪里坏的话', () => {
  const made = good();
  const bytes = glb(made.json, made.bin);
  const patched = (at, value) => {
    const copy = Buffer.from(bytes);
    copy.writeUInt32LE(value, at);
    return readGlb(copy).problem;
  };
  const says = (problem, what) => assert.match(problem ?? '（没说）', what);
  says(readGlb(Buffer.alloc(0)).problem, /\.glb/);
  says(readGlb(Buffer.from('{"asset":{"version":"2.0"}}        ')).problem, /不是 \.glb/);
  says(readGlb(bytes.subarray(0, bytes.length - 5)).problem, /没写完/);
  says(patched(4, 1), /2\.0/);
  says(patched(8, bytes.length + 4), /对不上/);
  says(patched(12, bytes.length * 2), /超出/);
  says(patched(16, 0x004e4942), /开头不是/);
  says(readGlb(glb(Buffer.from('{"asset":'))).problem, /读不出来/);
  says(readGlb(glb(Buffer.from('[1,2]'))).problem, /glTF 2\.0/);
  says(broken((j) => { j.nodes[1].mesh = 9; }), /网格编号越界/);
  says(broken((j) => { j.nodes[0].children = [5]; }), /子节点编号越界/);
  says(broken((j) => { j.scenes[0].nodes = [2]; }), /场景里的节点编号越界/);
  says(broken((j) => { j.scene = 1; }), /场景编号越界/);
  says(broken((j) => { j.meshes[0].primitives[0].attributes.POSITION = 99; }), /越界/);
  says(broken((j) => { j.accessors[0].bufferView = -1; }), /越界/);
  says(broken((j) => { j.meshes[0].primitives[0].material = 3; }), /材质编号越界/);
  says(broken((j) => { j.bufferViews[0].byteLength = 1e9; }), /超出了数据块/);
  says(broken((j) => { j.buffers[0].byteLength += 100; }), /比写的短/);
  // 造出来的样子：第 1 个节点（a）底下是第 0 个（b）。
  says(broken((j) => { j.nodes[0].children = [1]; }), /绕成了圈/);
  says(broken((j) => { j.scenes[0].nodes = []; j.nodes[0].children = [1]; }), /绕成了圈/);
  says(broken((j) => { j.nodes[0].children = [0]; j.nodes[1].children = []; j.scenes[0].nodes = [1]; }), /绕成了圈/);
  says(broken((j) => { j.scenes[0].nodes = [1, 0]; }), /挂在两处/);
  says(broken((j) => { j.nodes[1].children = [0, 0]; }), /挂在两处/);
  says(broken((j) => { j.nodes[0].translation = [1, 2]; }), /位置/);
  says(broken((j) => { j.nodes[0].matrix = 'x'; }), /位置/);
  says(broken((j) => { j.nodes = {}; }), /nodes/);
  says(broken((j) => { j.nodes[0] = null; }), /nodes/);
  says(broken((j) => { j.meshes[0].primitives = []; }), /网格/);
  says(broken((j) => { j.skins = [{ joints: [7] }]; }), /骨骼编号越界/);
  says(broken((j) => { j.animations = [{ channels: [{ sampler: 0, target: {} }], samplers: [] }]; }), /动画/);
});

test('一百万个节点、套得太深、描述段太大：回一句话', () => {
  const asset = { version: '2.0' };
  assert.match(problemOf({ asset, nodes: Array.from({ length: 1_000_000 }, () => ({})) }), /节点超过/);
  const chain = Array.from({ length: LIMITS.nodes }, (_, i) => (i + 1 < LIMITS.nodes ? { children: [i + 1] } : {}));
  assert.match(problemOf({ asset, nodes: chain, scenes: [{ nodes: [0] }] }), /太深/);
  assert.match(readGlb(glb({ asset, extras: 'x'.repeat(100) }), { ...LIMITS, json: 64 }).problem, /太大/);
  assert.match(readGlb(glb({ asset }), { ...LIMITS, bytes: 16 }).problem, /超过/);
  const shared = { asset, meshes: [{ primitives: Array.from({ length: 1000 }, () => ({ attributes: {} })) }], nodes: Array.from({ length: 1000 }, () => ({ mesh: 0 })) };
  assert.match(problemOf(shared), /图元太多/);
});

test('套到头一层不差的深度，认表不爆栈', () => {
  const asset = { version: '2.0' };
  const nodes = Array.from({ length: LIMITS.depth }, (_, i) => (i + 1 < LIMITS.depth ? { name: `n${i}`, children: [i + 1] } : { name: 'end' }));
  const read = readGlb(glb({ asset, nodes, scenes: [{ nodes: [0] }] }));
  assert.equal(read.problem, undefined);
  assert.equal(tableOf(read.json).size, 1);
});

/** 把描述段里随便哪一处换成随便什么。 */
function spoil(json, r) {
  const spots = [];
  const visit = (owner) => {
    for (const key of Object.keys(owner)) {
      spots.push([owner, key]);
      if (typeof owner[key] === 'object' && owner[key] !== null) visit(owner[key]);
    }
  };
  visit(json);
  const [owner, key] = r.pick(spots);
  const values = [null, true, -1, 0, 1, 2, 999999, 0.5, 1e308, '', 'x', '__proto__', [], [0], [null], {}, { length: 3 }, [1e308, 1e308, 1e308]];
  if (r.chance(0.15)) delete owner[key];
  else owner[key] = structuredClone(r.pick(values));
}

test('随机弄坏：不抛；读得出来的认表也不抛、写得成文档', () => {
  const r = random(11);
  let opened = 0;
  for (let round = 0; round < ROUNDS; round += 1) {
    const made = randomScene(1 + r.int(500));
    let bytes;
    if (r.chance(0.3)) {
      bytes = Buffer.from(glb(made.json, made.bin));
      if (r.chance(0.4)) bytes = bytes.subarray(0, r.int(bytes.length));
      else for (let n = 1 + r.int(4); n > 0; n -= 1) bytes[r.int(r.chance(0.6) ? Math.min(40, bytes.length) : bytes.length)] = r.int(256);
    } else {
      for (let n = 1 + r.int(3); n > 0; n -= 1) spoil(made.json, r);
      bytes = glb(made.json, made.bin);
    }
    const read = readGlb(bytes);
    if (read.problem !== undefined) {
      assert.ok(typeof read.problem === 'string' && read.problem.length > 0 && !read.problem.includes('读不了'), `第 ${round} 轮掉进了兜底：${read.problem}`);
      continue;
    }
    opened += 1;
    let table;
    assert.doesNotThrow(() => { table = tableOf(read.json); }, `第 ${round} 轮`);
    for (const [path, data] of table) assert.equal(typeof JSON.stringify(data), 'string', path);
  }
  assert.ok(opened > ROUNDS / 20, `弄坏以后还读得出来的太少（${opened}），没考到认表`);
});
