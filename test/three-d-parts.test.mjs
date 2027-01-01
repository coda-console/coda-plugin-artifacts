// 哪些算一件：parts.mjs 只读文字认出来的，要和照 three 对象树归出来的一样（件数、上一层、每件的网格在哪几个节点上）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readGlb } from '../plugin/lib/three-d/glb.mjs';
import { labelsOf, partOfNode, tableOf } from '../plugin/lib/three-d/parts.mjs';
import { builder, glb, randomScene } from './fixtures/three-d/make.mjs';
import { fakeTree, realLoader, referenceParts, sortRows, tableRows } from './fixtures/three-d/oracle.mjs';

const ROUNDS = Number(process.env.THREE_D_ROUNDS ?? 1500);
const tableFrom = (made) => {
  const read = readGlb(glb(made.json, made.bin));
  assert.equal(read.problem, undefined);
  return { json: read.json, table: tableOf(read.json, { src: 'h' }) };
};
const rowsOf = (tree) => JSON.stringify(sortRows(referenceParts(tree.root, tree.node)));
const mine = ({ json, table }) => JSON.stringify(sortRows(tableRows(table, json)));

/** 一把桌子两把同名的椅子：椅子的靠背有两种材质。 */
function room() {
  const b = builder();
  const wood = b.material('wood');
  const cloth = b.material('cloth');
  const back = b.mesh([{ ...b.shape([1, 2, 0.2], 6), material: wood }, { ...b.shape([0.8, 0.5, 0.1], 4), material: cloth }]);
  const seat = b.mesh([{ ...b.shape([1, 0.1, 1], 12), material: cloth }], 'seat');
  const chair = (x) => b.node({ name: 'chair', translation: [x, 0, 0] }, [
    b.node({ name: 'back', mesh: back, translation: [0, 1, -0.5] }),
    b.node({ mesh: seat, translation: [0, 0.5, 0] }),
  ]);
  const table = b.node({ name: 'table', mesh: b.mesh([b.shape([3, 0.2, 2], 20)]) }); // 节点 0
  b.roots(b.node({ name: 'RootNode' }, [chair(-2), chair(2), table])); // 椅子是 3 和 6，最外面是 7
  return b.finish();
}

test('认出几件、上一层、名字和数', () => {
  const made = tableFrom(room());
  const { table } = made;
  assert.deepEqual([...table.keys()], ['model', 'parts/3', 'parts/6', 'parts/0', 'parts/1', 'parts/2', 'parts/4', 'parts/5']);
  assert.deepEqual(table.get('parts/1'), { name: 'back', up: 3, at: 0, nodes: [1], box: { center: [-2, 1, -0.5], size: [1, 2, 0.2] }, tris: 10, bone: false, count: 0, lacks: [] });
  assert.deepEqual(table.get('parts/3').box.size, [1, 2, 1.1]);
  assert.equal(table.get('parts/3').tris, 22);
  assert.equal(table.get('model').parts, 7);
  assert.equal(table.get('model').tris, 64);
  const labels = labelsOf(table);
  assert.deepEqual(['parts/3', 'parts/1', 'parts/5', 'parts/0'].map((id) => labels.get(id).path), ['chair 1', 'chair 1 › back', 'chair 2 › seat', 'table']);
  assert.equal(partOfNode(table, 4), 'parts/4');
  assert.equal(partOfNode(table, 7), null); // 跳过的最外面那层归整个模型
});

test('整个模型只有一片网格：没有件', () => {
  const b = builder();
  b.roots(b.node({ name: 'chair', mesh: b.mesh([b.shape()]) }));
  const { table } = tableFrom(b.finish());
  assert.deepEqual([...table.keys()], ['model']);
});

test('什么都没有的场景', () => {
  const { table } = tableFrom({ json: { asset: { version: '2.0' } }, bin: Buffer.alloc(0) });
  assert.deepEqual([...table.keys()], ['model']);
  assert.deepEqual(table.get('model').box, { center: [0, 0, 0], size: [0, 0, 0] });
});

test('画不准的、摆多处的、带骨骼的说得出来', () => {
  const b = builder();
  const glass = b.material('glass');
  b.json.materials[glass].extensions = { KHR_materials_transmission: { transmissionFactor: 1 } };
  const pane = b.node({ name: 'pane', mesh: b.mesh([{ ...b.shape(), material: glass }]) });
  const at = b.accessor(new Float32Array(9), 5126, 'VEC3');
  const many = b.node({ name: 'many', mesh: b.mesh([b.shape([2, 2, 2])]), extensions: { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: at } } } });
  const held = b.node({ name: 'held', mesh: b.mesh([b.shape([3, 3, 3])]) });
  const joint = b.node({ name: 'arm' }, [held]);
  b.json.skins = [{ joints: [joint] }];
  b.roots(pane, many, joint);
  const { table } = tableFrom(b.finish());
  assert.deepEqual(table.get(`parts/${pane}`).lacks, ['玻璃']);
  assert.deepEqual(table.get('model').lacks, ['玻璃']);
  assert.equal(table.get(`parts/${many}`).count, 3);
  assert.equal(table.get(`parts/${held}`).bone, true);
  assert.equal(table.get(`parts/${pane}`).bone, false);
});

test('超过两千件、一件装不进一份：只剩整个模型', () => {
  const many = builder();
  const mesh = many.mesh([many.shape()]);
  many.roots(...Array.from({ length: 2001 }, (_, i) => many.node({ name: `n${i}`, mesh, translation: [i, 0, 0] })));
  const over = tableFrom(many.finish()).table;
  assert.deepEqual([...over.keys()], ['model']);
  assert.deepEqual([over.get('model').over, over.get('model').parts], [true, 2001]);

  const merged = builder();
  const one = merged.mesh([merged.shape()]);
  const pile = merged.node({ name: 'pile' }, Array.from({ length: 4000 }, () => merged.node({ mesh: one })));
  merged.roots(pile, merged.node({ name: 'other', mesh: one, translation: [5, 0, 0] }));
  assert.equal(tableFrom(merged.finish()).table.get('model').over, true);
});

test('段名多到装不下：少记几段，说少了几段', () => {
  const b = builder();
  b.roots(b.node({ mesh: b.mesh([b.shape()]) }));
  const input = b.accessor(new Float32Array([0, 2]), 5126, 'SCALAR', { min: [0], max: [2] });
  b.json.animations = Array.from({ length: 600 }, (_, i) => ({ name: `动画 ${i}`, samplers: [{ input, output: input }], channels: [{ sampler: 0, target: { node: 0, path: 'weights' } }] }));
  const model = tableFrom(b.finish()).table.get('model');
  assert.ok(Buffer.byteLength(JSON.stringify(model)) <= 16 * 1024);
  assert.equal(model.clips.length + model.moreClips, 600);
  assert.deepEqual(model.clips[0], { name: '动画 0', long: 2 });
});

function invariants({ json, table }) {
  const ids = [...table.keys()].filter((k) => k !== 'model');
  const claimed = ids.flatMap((id) => table.get(id).nodes);
  assert.equal(new Set(claimed).size, claimed.length, '一个节点归了两件');
  for (const id of ids) {
    const data = table.get(id);
    assert.ok(data.nodes.includes(Number(id.slice(6))), `${id} 的节点里没有它自己`);
    assert.ok(data.up === null || table.has(`parts/${data.up}`), `${id} 的上一层不在表里`);
  }
  assert.equal(labelsOf(table).size, table.size);
  for (const i of claimed) assert.ok(json.nodes[i], `没有第 ${i} 个节点`);
}

test('随机的树：和照假对象树归的一样', () => {
  for (let seed = 1; seed <= ROUNDS; seed += 1) {
    const made = randomScene(seed);
    const got = tableFrom(made);
    assert.equal(mine(got), rowsOf(fakeTree(made.json)), `种子 ${seed}`);
    invariants(got);
  }
});

test('随机的树：和照真的 three 对象树归的一样', async (t) => {
  const load = await realLoader();
  if (!load) return t.skip('没装 three（装了 0.188.0 或用 THREE_DIR 指过去才跑）');
  const { warn } = console;
  console.warn = () => {};
  try {
    for (let seed = 1; seed <= ROUNDS; seed += 1) {
      const made = randomScene(seed);
      const bytes = glb(made.json, made.bin);
      assert.equal(mine(tableFrom(made)), rowsOf(await load(bytes)), `种子 ${seed}`);
    }
  } finally {
    console.warn = warn;
  }
});

const idsOf = (json, bin) => {
  const { table } = tableFrom({ json, bin });
  return JSON.stringify([...table].filter(([path]) => path !== 'model').map(([path, data]) => [path, data.name, data.up, data.at, data.nodes]));
};

test('给共用的网格另抄一份以后，归件和件号不变', () => {
  const b = builder();
  const shared = b.mesh([b.shape([1, 1, 1], 4)], 'Scene'); // 撞上空壳的名字：带着 `_instance_0` 时不算壳，抄过以后就算了
  const leg = b.mesh([b.shape([0.2, 1, 0.2], 4)], 'leg');
  const group = b.node({ name: 'Chair' }, [b.node({ mesh: shared }), b.node({ name: 'leg', mesh: leg, translation: [0, -1, 0] })]);
  b.roots(group, b.node({ name: 'spare', mesh: shared, translation: [3, 0, 0] }));
  const made = b.finish();
  const before = idsOf(made.json, made.bin);
  const copied = structuredClone(made.json);
  copied.meshes.push(structuredClone(copied.meshes[shared]));
  copied.nodes[3].mesh = copied.meshes.length - 1; // 另一处用的换成抄的那份
  assert.equal(idsOf(copied, made.bin), before);
});

/** 一个归动画管的节点，外面套一层没名字的。 */
function driven({ shell }) {
  const b = builder();
  const lid = b.node({ mesh: b.mesh([b.shape([1, 0.2, 1], 4)], 'lid') });
  const body = b.node({ name: 'body', mesh: b.mesh([b.shape([1, 1, 1], 4)]), translation: [0, -1, 0] });
  b.roots(b.node({ name: 'box' }, [shell ? b.node({}, [lid]) : lid, body]));
  const made = b.finish();
  made.json.animations = [{ samplers: [{ input: 0, output: 0 }], channels: [{ sampler: 0, target: { node: lid, path: 'translation' } }] }];
  return { ...made, lid };
}

test('外面那层没名字、里面那层归动画管的：号用里面的', () => {
  const bare = driven({ shell: false }), wrapped = driven({ shell: true });
  const ids = (made) => [...tableFrom(made).table.keys()];
  assert.ok(ids(bare).includes(`parts/${bare.lid}`));
  assert.ok(ids(wrapped).includes(`parts/${wrapped.lid}`), '套一层没名字的，号变了');
});

test('零件的大小照相对上一层那件的缩放算：夹在中间的节点缩了多少都算上', () => {
  const b = builder();
  const held = b.node({ name: 'hat', mesh: b.mesh([b.shape([0.01, 0.02, 0.03], 4)]) });
  const bone = b.node({ name: 'bone' }, [held]);
  const armature = b.node({ name: 'armature', scale: [100, 100, 100] }, [bone]);
  const other = b.node({ name: 'floor', mesh: b.mesh([b.shape([5, 0.1, 5], 4)]) });
  b.roots(b.node({ name: 'room' }, [armature, other]));
  b.json.skins = [{ joints: [bone] }];
  const { table } = tableFrom(b.finish());
  assert.deepEqual(table.get(`parts/${held}`).box.size, [1, 2, 3]);
});
