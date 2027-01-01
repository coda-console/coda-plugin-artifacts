// 面板算法用的一间屋子：转过 90 度的桌子上放着杯子，桌外三只锥，一种料、两种料、没写料的都有；外加量好的外形点（和后台进程、页面喂的同一种）。
import { createHash } from 'node:crypto';
import { partOfNode } from '../../plugin/lib/three-d/parts.mjs';
import { factsOf } from '../../plugin/lib/three-d/edit.mjs';
import { outliner } from '../../plugin/lib/three-d/extent.mjs';
import { readGlb } from '../../plugin/lib/three-d/glb.mjs';
import { itemsOf, load, pose } from '../../plugin/lib/three-d/draw/scene.mjs';
import { builder } from '../fixtures/three-d/make.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** `first` 是多塞在最前面的件数：零件编号跟着全往后错，装成「换过的原件」。 */
export function bench({ first = 0, size = 0.2 } = {}) {
  const b = builder(), coat = (name, color, rough) => {
    const i = b.material(name);
    b.json.materials[i] = { name, pbrMetallicRoughness: { baseColorFactor: color, roughnessFactor: rough, metallicFactor: 0 } };
    return i;
  };
  const red = coat('red', [0.5, 0.05, 0.05, 1], 0.9), white = coat('white', [1, 1, 1, 1], 0.5), wood = coat('wood', [0.4, 0.2, 0.1, 1], 0.7);
  const extra = Array.from({ length: first }, (_, n) => b.node({ name: `extra${n}`, translation: [0, 5 + n, 0], mesh: b.mesh([{ ...b.shape([0.1, 0.1, 0.1], 8), material: white }]) }));
  const cone = (name, x, z) => b.node({ name, translation: [x, size, z], mesh: b.mesh([{ ...b.shape([size, size * 2, size], 8), material: red }, { ...b.shape([size, size, size], 8), material: white }]) });
  const cones = [cone('left', -1, 2), cone('middle', -0.4, 2.1), cone('right', 1, 1.9)];
  const cup = b.node({ name: 'cup', translation: [0.3, 0.1, 0], mesh: b.mesh([b.shape([0.1, 0.1, 0.1], 8)]) });
  const table = b.node({ name: 'table', translation: [0, 0.8, 0], rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2], mesh: b.mesh([{ ...b.shape([1.2, 0.1, 0.6], 8), material: wood }]) }, [cup]);
  b.roots(b.node({ name: 'room' }, [...extra, table, ...cones]));
  return b.bytes();
}

export const tableIn = (bytes) => factsOf(readGlb(bytes).json, { src: sha(bytes) });
export const partNamed = (table, name) => [...table].find(([, data]) => data.name === name)[0];

/** 每一件的外形点，照文件里静止的样子 → { 路径: [x, y, z, …] }。 */
export async function outlinesIn(bytes, table) {
  const { json, bin } = readGlb(bytes), scene = await load(bytes, json, { bin, bare: true }), shapes = new Map();
  for (const { node, position, prim } of await itemsOf(scene, pose(scene, null))) {
    const part = partOfNode(table, node) ?? 'model';
    if (!shapes.has(part)) shapes.set(part, outliner());
    shapes.get(part).add(position, prim.indices);
  }
  return Object.fromEntries([...shapes].map(([part, shape]) => [part, shape.points()]));
}
