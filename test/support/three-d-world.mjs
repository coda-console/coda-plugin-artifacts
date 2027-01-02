// 三维页面那几条单测共用的：真的 three 载入一份 .glb、画面上每片的每个点和料、一间小屋（桌子上放着碗，两把一样的椅子共用一份木料，各有坐面和靠背）。
import * as edit from '../../plugin/lib/three-d/edit.mjs';
import * as extent from '../../plugin/lib/three-d/extent.mjs';
import * as parts from '../../plugin/lib/three-d/parts.mjs';
import * as view from '../../plugin/lib/three-d/view.mjs';
import { newWorld } from '../../vendor/open-artifacts/packages/model-editor/src/world.ts';
import { builder } from '../fixtures/three-d/make.mjs';
import { built, opened } from './three-d-edit.mjs';

globalThis.self ??= globalThis; // 载入器照浏览器写的，要这两样才读得了花纹图
globalThis.createImageBitmap ??= async () => ({ width: 1, height: 1, close() {} });
const T = await import('../../plugin/node_modules/three/build/three.module.js');
const { GLTFLoader } = await import('../../plugin/node_modules/three/examples/jsm/loaders/GLTFLoader.js');
const code = { edit, extent, parts, view };

export const loaded = (bytes) => new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
export async function world(bytes, read = opened(bytes)) {
  return newWorld(T, code, read.table, await loaded(bytes), read);
}
/** 没在放动画时一件的中心：原件里的中心，照表上的改动从它自己往上一层层过。拿来核画面答的（world.ts 的 `center`）。 */
export function stillCenter(raw, part) {
  const line = [part];
  while (line[0] !== 'model') { const { up } = raw.get(line[0]); line.unshift(up === null ? 'model' : `parts/${up}`); }
  return line.reverse().reduce(([x, y, z], path) => {
    const m = edit.shiftOf(raw.get(path), raw.get(path).box.center);
    return m ? [0, 1, 2].map((k) => m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k]) : [x, y, z];
  }, raw.get(part).box.center);
}
/** 一棵对象树里每片网格：每个点摆在哪、料是什么样，照走到的先后。 */
export function drawn(root) {
  root.updateMatrixWorld(true);
  const out = [];
  root.traverse((mesh) => {
    if (!mesh.isMesh) return;
    if (mesh.isSkinnedMesh) mesh.skeleton.update();
    const points = [], v = new T.Vector3(), copy = new T.Matrix4();
    for (let k = 0; k < (mesh.isInstancedMesh ? mesh.count : 1); k += 1) {
      if (mesh.isInstancedMesh) mesh.getMatrixAt(k, copy);
      for (let n = 0; n < mesh.geometry.attributes.position.count; n += 1) points.push(...mesh.getVertexPosition(n, v).applyMatrix4(copy).applyMatrix4(mesh.matrixWorld).toArray());
    }
    const { color, roughness, metalness, map, vertexColors, opacity } = mesh.material;
    out.push({ points, look: { color: color?.getHexString(), roughness, metalness, map: Boolean(map), vertexColors: Boolean(vertexColors && mesh.geometry.attributes.color), opacity } });
  });
  return out;
}
/** 两棵树画得一样：点差在 `slack` 以内，料一样。回答头一处不一样的，没有是 null。 */
export function unlike(a, b, size) {
  if (a.length !== b.length) return `片数 ${a.length} ${b.length}`;
  for (let n = 0; n < a.length; n += 1) {
    if (JSON.stringify(a[n].look) !== JSON.stringify(b[n].look)) return `第 ${n} 片的料：${JSON.stringify(a[n].look)} ${JSON.stringify(b[n].look)}`;
    const off = Math.max(...a[n].points.map((v, k) => Math.abs(v - b[n].points[k])));
    if (!(off <= 1e-4 * size)) return `第 ${n} 片差了 ${off}`;
  }
  return null;
}

/** `table`：桌子那个节点另给的摆法（转过的、歪着缩的）。 */
export function room({ table = {} } = {}) {
  const b = builder();
  const wood = b.material('木料');
  b.json.materials[wood].pbrMetallicRoughness = { baseColorFactor: [0.5, 0.25, 0.1, 1], roughnessFactor: 0.6, metallicFactor: 0 };
  const china = b.material('瓷');
  b.json.materials[china].pbrMetallicRoughness = { roughnessFactor: 0.2, metallicFactor: 0 };
  const of = (size, material) => b.mesh([{ ...b.shape(size, 12), material }]);
  const [top, bowl, seat, back] = [of([2, 0.1, 1], wood), of([0.3, 0.2, 0.3], china), of([0.6, 0.1, 0.6], wood), of([0.6, 0.8, 0.1], wood)];
  const chair = (name, x) => b.node({ name, translation: [x, 0, 0] }, [
    b.node({ name: '坐面', mesh: seat, translation: [0, 0.5, 0] }), b.node({ name: '靠背', mesh: back, translation: [0, 1, -0.3] }),
  ]);
  const made = [
    b.node({ name: '桌子', mesh: top, translation: [0, 1, 0], ...table }, [b.node({ name: '碗', mesh: bowl, translation: [0.4, 0.2, 0.1] })]),
    chair('椅子 1', -3), chair('椅子 2', 3),
  ];
  b.roots(b.node({ name: '小屋' }, made));
  return b;
}
/** 造好的一份，另能按名字找：`find('椅子 1')`、`find('椅子 2', '坐面')`。 */
export function fixture(b) {
  const made = built(b.finish());
  const find = (name, under) => {
    const all = [...made.table].filter(([path]) => path !== 'model');
    const [id] = all.find(([, data]) => data.name === name);
    return under === undefined ? id : all.find(([, data]) => data.name === under && `parts/${data.up}` === id)[0];
  };
  return { ...made, find };
}
