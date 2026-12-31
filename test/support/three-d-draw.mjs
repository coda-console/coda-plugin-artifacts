// 画图测试共用的：现造几种小场景、看画图要的包装了没有。
import { existsSync } from 'node:fs';
import { make as png } from '../../plugin/lib/image/png.mjs';
import { builder } from '../fixtures/three-d/make.mjs';

const NEEDED = ['@gltf-transform/core', '@gltf-transform/extensions', 'ktx-parse', 'draco3dgltf', 'meshoptimizer', 'three', '@napi-rs/canvas'];
const missing = NEEDED.filter((name) => !existsSync(new URL(`../../plugin/node_modules/${name}/package.json`, import.meta.url)));
/** 画图要的包没装齐时，整份跳过并说出缺哪个。 */
export const skip = missing.length > 0 && `没装 ${missing.join('、')}`;

/** 中心在 (x, y, z)、半边长 `s` 的正方形，正面朝 +Z。 */
export const square = (x = 0, y = 0, z = 0, s = 1) => [x - s, y - s, z, x + s, y - s, z, x + s, y + s, z, x - s, y + s, z];
const TWO = [0, 1, 2, 0, 2, 3];

/**
 * 现造一份 .glb。`build(add, b)`：add(名字, 顶点, { indices, color, material, mesh... }) 加一个挂在场景上的节点，回节点号。
 * 不给材质的是不受光的白（颜色好核对）。
 */
export function model(build) {
  const b = builder(), tops = [], used = new Set();
  const material = (fields) => {
    for (const name of Object.keys(fields.extensions ?? {})) used.add(name);
    b.json.materials.push(fields);
    return b.json.materials.length - 1;
  };
  let plain = null;
  const add = (name, points, { indices = TWO, color, surface, fields = {} } = {}) => {
    const min = [0, 1, 2].map((k) => Math.min(...points.filter((_, i) => i % 3 === k)));
    const max = [0, 1, 2].map((k) => Math.max(...points.filter((_, i) => i % 3 === k)));
    const primitive = {
      attributes: { POSITION: b.accessor(new Float32Array(points), 5126, 'VEC3', { min, max }) },
      indices: b.accessor(new Uint16Array(indices), 5123, 'SCALAR'),
      material: surface ? material(surface) : (plain ??= material({ extensions: { KHR_materials_unlit: {} } })),
    };
    if (color) primitive.attributes.COLOR_0 = b.accessor(new Uint8Array(points.flatMap((_, i) => (i % 3 ? [] : [...color, 255]))), 5121, 'VEC4', { normalized: true });
    const i = b.node({ name, mesh: b.mesh([primitive]), ...fields });
    tops.push(i);
    return i;
  };
  build(add, b, { material, tops });
  b.roots(...tops);
  if (used.size > 0) b.json.extensionsUsed = [...used];
  return b.bytes();
}

/** 一张带花的 PNG 贴图，边长 `side`，存进文件里。回材质。 */
export function textured(b, side) {
  const data = new Uint8ClampedArray(side * side * 4).map((_, i) => (i % 4 === 3 ? 255 : (i >> 6) & 255));
  const bytes = png({ w: side, h: side, data });
  const at = b.accessor(new Uint8Array(bytes), 5121, 'SCALAR');
  (b.json.images ??= []).push({ mimeType: 'image/png', bufferView: b.json.accessors[at].bufferView });
  (b.json.textures ??= []).push({ source: b.json.images.length - 1 });
  return { pbrMetallicRoughness: { baseColorTexture: { index: b.json.textures.length - 1 } } };
}
