// 带骨骼的件在哪、多大：照骨头算（世界(骨头) × 绑定矩阵(骨头)），不照网格自己坐标里的 min、max。
// 对照是后台画图那套逐顶点摆出来的（draw/scene.mjs）：整片跟着同一根骨头的，两边一样。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { itemsOf, load, pose } from '../plugin/lib/three-d/draw/scene.mjs';
import { readGlb } from '../plugin/lib/three-d/glb.mjs';
import { tableOf } from '../plugin/lib/three-d/parts.mjs';
import { builder, glb } from './fixtures/three-d/make.mjs';

const H = Math.SQRT1_2;
/** 平移的矩阵（列优先）。 */
const moved = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const close = (got, want, said) => assert.ok(got.length === want.length && got.every((v, k) => Math.abs(v - want[k]) < 1e-4 * Math.max(1, Math.abs(want[k]))), `${said}：记的 ${got}，该是 ${want}`);

/**
 * 一把不动的凳子、一片带骨骼的盒子 `skin`。`joints`：几根骨头 { …节点上的摆法, bound: 绑定矩阵 }；盒子整个跟着第 `held` 根。
 * 盒子节点自己挪开了老远：带骨骼的不作数。骨头挂在一个转过、挪过的壳底下，算的得是它的世界矩阵。
 */
function rigged({ size = [1, 2, 0.2], joints, held = 0, binds = true, skinned = {}, armature = {} }) {
  const b = builder();
  const stool = b.node({ name: 'stool', mesh: b.mesh([b.shape([1, 1, 1])]) });
  const mesh = b.mesh([b.weights(b.shape(size), held)]);
  const bones = joints.map(({ bound, ...at }, k) => b.node({ name: `bone${k}`, ...at }));
  const body = b.node({ name: 'body', mesh, skin: 0, translation: [70, 80, 90], ...skinned });
  b.json.skins = [{ joints: bones, ...(binds ? { inverseBindMatrices: b.accessor(Float32Array.from(joints.flatMap((j) => j.bound)), 5126, 'MAT4') } : {}) }];
  b.roots(stool, body, b.node({ name: 'armature', ...armature }, bones));
  return { b, body };
}
const tableFrom = (b, { bin = true } = {}) => {
  const read = readGlb(b.bytes());
  assert.equal(read.problem, undefined);
  return tableOf(read.json, bin ? { bin: read.bin } : {});
};
/** 逐顶点：节点 `node` 的那一片摆好以后的外框。 */
async function real(b, node) {
  const bytes = b.bytes(), scene = await load(bytes, readGlb(bytes).json);
  const items = (await itemsOf(scene, pose(scene, 0))).filter((it) => it.node === node);
  assert.equal(items.length, 1);
  const { position } = items[0];
  const axis = (k) => Array.from({ length: position.length / 3 }, (_, n) => position[n * 3 + k]);
  const low = [0, 1, 2].map((k) => Math.min(...axis(k))), high = [0, 1, 2].map((k) => Math.max(...axis(k)));
  return { center: low.map((v, k) => (v + high[k]) / 2), size: low.map((v, k) => high[k] - v) };
}
async function same(made, said) {
  const got = tableFrom(made.b).get(`parts/${made.body}`).box, want = await real(made.b, made.body);
  close(got.center, want.center, `${said}的中心`);
  close(got.size, want.size, `${said}的大小`);
  return got;
}

// 排在前头的那根离得老远（绑定时在 x = 50）：认的是离这片中心最近的那根，不是头一根。
const far = { translation: [500, 0, 0], bound: moved(-50, 0, 0) };

test('骨头带 100 倍缩放又转 90°', async () => {
  const made = rigged({ size: [0.01, 0.02, 0.002], joints: [far, { rotation: [H, 0, 0, H], scale: [100, 100, 100], bound: moved(0, 0, 0) }], held: 1, armature: { translation: [0, 3, 0] } });
  const got = await same(made, '放大又转过的');
  close(got.center, [0, 3, 0], '中心');
  close(got.size, [1, 0.2, 2], '大小'); // 高和厚换了过来
  // 整个模型的外框也跟着对。
  close(tableFrom(made.b).get('model').box.size, [1, 3.6, 2], '整个模型的大小');
});

test('摆的姿势和绑定时不一样', async () => {
  // 绑定时骨头在 (0, 1, 0)，现在挪到 (3, 1, 0) 又绕 y 转了 90°。
  const made = rigged({ joints: [far, { translation: [3, 1, 0], rotation: [0, H, 0, H], bound: moved(0, -1, 0) }], held: 1 });
  const got = await same(made, '换了姿势的');
  close(got.center, [3, 0, 0], '中心');
  close(got.size, [0.2, 2, 1], '大小');
});

test('没写绑定矩阵的当单位阵；几根一样近的取头一根', async () => {
  const made = rigged({ joints: [{ translation: [0, 5, 0], rotation: [0, 0, H, H], scale: [2, 2, 2] }, { translation: [40, 0, 0] }], binds: false });
  const got = await same(made, '没写绑定矩阵的');
  close(got.center, [0, 5, 0], '中心');
  close(got.size, [4, 2, 0.4], '大小');
  // 绑定矩阵要从数据块里读，没写的不用读。
  assert.deepEqual(tableFrom(made.b, { bin: false }).get(`parts/${made.body}`).box, got);
});

test('节点自己缩过的：大小还是带上这一层缩放', async () => {
  const made = rigged({ joints: [{ translation: [0, 1, 0], bound: moved(0, 0, 0) }], skinned: { scale: [4, 4, 4] } });
  await same(made, '节点缩过的');
});

/** 认不出骨头怎么摆的：照网格自己坐标里的 min、max（节点的缩放照样算在大小里）。 */
const AS_WRITTEN = { center: [0, 0, 0], size: [1, 2, 0.2] };

test('绑定矩阵读不出来、算出来不是数的，照从前的数', () => {
  const bone = { translation: [3, 1, 0], bound: moved(0, -1, 0) };
  const ruin = {
    个数不够: (a) => { a.count = 0; },
    不是浮点: (a) => { a.componentType = 5125; },
    不是矩阵: (a) => { a.type = 'VEC4'; },
    稀疏的: (a, json) => { a.sparse = { count: 1, indices: { bufferView: a.bufferView, componentType: 5123 }, values: { bufferView: a.bufferView } }; },
    压过的: (a, json) => { json.bufferViews[a.bufferView].extensions = { EXT_meshopt_compression: { buffer: 0, byteLength: 4, byteStride: 64, count: 1, mode: 'ATTRIBUTES' } }; },
    超出那一段: (a) => { a.byteOffset = 32; },
  };
  for (const [why, change] of Object.entries(ruin)) {
    const { b, body } = rigged({ joints: [bone] });
    change(b.json.accessors[b.json.skins[0].inverseBindMatrices], b.json);
    assert.deepEqual(tableFrom(b).get(`parts/${body}`).box, AS_WRITTEN, why);
  }
  const broken = rigged({ joints: [{ ...bone, bound: moved(NaN, 0, 0) }] });
  assert.deepEqual(tableFrom(broken.b).get(`parts/${broken.body}`).box, AS_WRITTEN, '不是数');
  const flat = rigged({ joints: [{ ...bone, bound: new Array(16).fill(0) }] });
  assert.deepEqual(tableFrom(flat.b).get(`parts/${flat.body}`).box, AS_WRITTEN, '压扁了');
  const huge = rigged({ joints: [{ ...bone, scale: [1e200, 1e200, 1e200] }], armature: { scale: [1e200, 1e200, 1e200] } });
  assert.deepEqual(tableFrom(huge.b).get(`parts/${huge.body}`).box, AS_WRITTEN, '乘出来溢出');
  const unread = rigged({ joints: [bone] });
  assert.deepEqual(tableFrom(unread.b, { bin: false }).get(`parts/${unread.body}`).box, AS_WRITTEN, '没递数据块');
});

test('共用网格、自己没挂骨架的节点照它自己的摆法', () => {
  const made = rigged({ joints: [{ translation: [3, 1, 0], bound: moved(0, -1, 0) }] });
  const plain = made.b.node({ name: 'plain', mesh: made.b.json.nodes[made.body].mesh, translation: [0, 0, 9] });
  made.b.json.scenes[0].nodes.push(plain);
  assert.deepEqual(tableFrom(made.b).get(`parts/${plain}`).box, { center: [0, 0, 9], size: [1, 2, 0.2] });
});

test('整个模型的大小照模型坐标量：带骨骼的角色挂在转过的壳底下，高还是高', async () => {
  const b = builder();
  const mesh = b.mesh([b.weights(b.shape([1, 2, 3]))]);
  const bone = b.node({ name: 'hip' });
  const body = b.node({ name: 'body', mesh, skin: 0 });
  b.json.skins = [{ joints: [bone] }];
  b.roots(b.node({ name: 'Z_UP', rotation: [-H, 0, 0, H] }, [b.node({ name: 'armature' }, [body, bone])]));
  const got = tableFrom(b).get('model').box, want = await real(b, body);
  close(got.center, want.center, '中心');
  close(got.size, want.size, '大小');
  close(got.size, [1, 3, 2], '大小'); // 高 3、前后 2
});
