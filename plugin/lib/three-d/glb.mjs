// `.glb` 拆包：读出描述场景的那段文字和后面的数据块。不引 node:、不引 three。
// 坏文件不抛：回 { problem: 一句给人看的话 }。读得出来的，parts.mjs 用到的下标、树形、数的样子都查过了，它不用再防。

export const LIMITS = Object.freeze({
  bytes: 100 * 1024 * 1024, // 整个文件
  json: 16 * 1024 * 1024, // 描述场景的那段
  nodes: 100_000,
  depth: 512, // 节点套节点的层数
  primitives: 200_000, // 每个节点用到的图元，加起来
});

/** 整个文件超了限时说的那一句。 */
export const overSize = (limits = LIMITS) => `文件超过 ${Math.round(limits.bytes / 1024 / 1024)} MB`;

const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;
const MAGIC = 0x46546c67;

class Bad extends Error {}
const need = (ok, why) => {
  if (!ok) throw new Bad(why);
};

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const index = (value, list) => Number.isInteger(value) && value >= 0 && value < list.length;
const maybeIndex = (value, list, what) => need(value === undefined || index(value, list), `${what}编号越界`);
const numbers = (value, length) => Array.isArray(value) && (length === undefined || value.length === length) && value.every(Number.isFinite);
function listOf(owner, key) {
  const value = owner[key] ?? [];
  need(Array.isArray(value) && value.every(isObject), `${key} 写得不对`);
  return value;
}
const indexes = (value, list, what) => {
  need(Array.isArray(value), `${what}写得不对`);
  for (const one of value) need(index(one, list), `${what}编号越界`);
  return value;
};

function chunksOf(bytes, limits) {
  need(bytes.length <= limits.bytes, overSize(limits));
  need(bytes.length >= 20, '不是 .glb 文件，或只写了一点点');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  need(view.getUint32(0, true) === MAGIC, '不是 .glb 文件');
  need(view.getUint32(4, true) === 2, '只认 glTF 2.0 的 .glb');
  need(view.getUint32(8, true) === bytes.length, '文件长度和里面写的对不上（可能还没写完）');
  let json = null;
  let bin = null;
  for (let at = 12, n = 0; at < bytes.length; n += 1) {
    need(at + 8 <= bytes.length, '文件在半截断了');
    const length = view.getUint32(at, true);
    const type = view.getUint32(at + 4, true);
    need(length <= bytes.length - at - 8, '有一块的长度超出了文件');
    const data = bytes.subarray(at + 8, at + 8 + length);
    if (n === 0) {
      need(type === JSON_CHUNK, '开头不是描述场景的那段');
      need(length <= limits.json, '描述场景的那段太大');
      json = data;
    } else if (type === BIN_CHUNK && bin === null) bin = data;
    at += 8 + length;
  }
  need(json !== null, '没有描述场景的那段');
  return { json, bin };
}

/** 一棵树：每个节点最多一个上一层，不绕圈，不太深。 */
function checkTree(json, nodes, limits) {
  const parent = new Array(nodes.length).fill(-1);
  nodes.forEach((node, i) => {
    for (const child of indexes(node.children ?? [], nodes, '子节点')) {
      need(parent[child] === -1, '有个节点挂在两处');
      parent[child] = i;
    }
  });
  const depth = new Array(nodes.length).fill(0);
  const queue = [];
  parent.forEach((up, i) => {
    if (up === -1) queue.push(i);
  });
  for (let at = 0; at < queue.length; at += 1) {
    const i = queue[at];
    for (const child of nodes[i].children ?? []) {
      depth[child] = depth[i] + 1;
      need(depth[child] < limits.depth, '节点套得太深');
      queue.push(child);
    }
  }
  need(queue.length === nodes.length, '节点的上一层绕成了圈');
  const scenes = listOf(json, 'scenes');
  maybeIndex(json.scene, scenes, '场景');
  for (const scene of scenes) {
    const roots = indexes(scene.nodes ?? [], nodes, '场景里的节点');
    need(new Set(roots).size === roots.length && roots.every((i) => parent[i] === -1), '场景里有个节点挂在两处');
  }
}

function checkData(json, bin) {
  const buffers = listOf(json, 'buffers');
  const views = listOf(json, 'bufferViews');
  const accessors = listOf(json, 'accessors');
  buffers.forEach((buffer, i) => {
    need(Number.isInteger(buffer.byteLength) && buffer.byteLength >= 0, '数据块长度写得不对');
    if (i === 0 && buffer.uri === undefined) need(buffer.byteLength <= (bin?.length ?? 0), '数据块比写的短（长度写错或没写完）');
  });
  for (const view of views) {
    need(index(view.buffer, buffers), '数据块编号越界');
    const from = view.byteOffset ?? 0;
    need(Number.isInteger(from) && from >= 0 && Number.isInteger(view.byteLength) && view.byteLength >= 0 && from + view.byteLength <= buffers[view.buffer].byteLength, '有一段超出了数据块');
  }
  for (const accessor of accessors) {
    maybeIndex(accessor.bufferView, views, '数据段');
    need(Number.isInteger(accessor.count) && accessor.count >= 0, '个数写得不对');
    need(accessor.min === undefined || numbers(accessor.min), '范围写得不对');
    need(accessor.max === undefined || numbers(accessor.max), '范围写得不对');
  }
  return accessors;
}

function checkMeshes(json, accessors) {
  const materials = listOf(json, 'materials');
  const meshes = listOf(json, 'meshes');
  for (const mesh of meshes) {
    need(Array.isArray(mesh.primitives) && mesh.primitives.length > 0 && mesh.primitives.every(isObject), '网格写得不对');
    for (const primitive of mesh.primitives) {
      need(isObject(primitive.attributes), '网格写得不对');
      for (const one of Object.values(primitive.attributes)) need(index(one, accessors), '网格的数据编号越界');
      maybeIndex(primitive.indices, accessors, '网格的数据');
      maybeIndex(primitive.material, materials, '材质');
      need(primitive.mode === undefined || (Number.isInteger(primitive.mode) && primitive.mode >= 0 && primitive.mode <= 6), '网格的画法认不得');
    }
  }
  return meshes;
}

function check(json, bin, limits) {
  need(isObject(json) && isObject(json.asset) && /^2\./.test(json.asset.version), '里面不是 glTF 2.0');
  const nodes = listOf(json, 'nodes');
  need(nodes.length <= limits.nodes, `节点超过 ${limits.nodes} 个`);
  const accessors = checkData(json, bin);
  const meshes = checkMeshes(json, accessors);
  const skins = listOf(json, 'skins');
  const cameras = listOf(json, 'cameras');
  for (const skin of skins) indexes(skin.joints, nodes, '骨骼');
  let used = 0;
  for (const node of nodes) {
    maybeIndex(node.mesh, meshes, '网格');
    maybeIndex(node.skin, skins, '骨骼');
    maybeIndex(node.camera, cameras, '相机');
    for (const [key, length] of [['matrix', 16], ['translation', 3], ['rotation', 4], ['scale', 3]]) need(node[key] === undefined || numbers(node[key], length), '节点的位置写得不对');
    const instances = node.extensions?.EXT_mesh_gpu_instancing;
    if (instances !== undefined) {
      need(isObject(instances) && isObject(instances.attributes), '一份摆多处写得不对');
      for (const one of Object.values(instances.attributes)) need(index(one, accessors), '一份摆多处的数据编号越界');
    }
    if (node.mesh !== undefined) used += meshes[node.mesh].primitives.length;
    need(used <= limits.primitives, '网格图元太多');
  }
  checkTree(json, nodes, limits);
  for (const animation of listOf(json, 'animations')) {
    const samplers = listOf(animation, 'samplers');
    for (const sampler of samplers) need(index(sampler.input, accessors) && index(sampler.output, accessors), '动画的数据编号越界');
    for (const channel of listOf(animation, 'channels')) {
      need(index(channel.sampler, samplers) && isObject(channel.target), '动画写得不对');
      maybeIndex(channel.target.node, nodes, '动画指着的节点');
    }
  }
}

/** → { json, bin（没有为 null） } 或 { problem }。 */
export function readGlb(bytes, limits = LIMITS) {
  try {
    const chunks = chunksOf(bytes, limits);
    let json;
    try {
      json = JSON.parse(new TextDecoder().decode(chunks.json));
    } catch {
      throw new Bad('描述场景的那段读不出来');
    }
    check(json, chunks.bin, limits);
    return { json, bin: chunks.bin };
  } catch (error) {
    // 别的错（内存不够、上面没想到的样子）也只回一句话，不带倒叫它的人。
    return { problem: error instanceof Bad ? error.message : '这份 .glb 读不了' };
  }
}

/** 读得了的一份 `.glb`，只换掉描述场景的那段：后面的数据块一字不动地接上。 */
export function writeGlb(bytes, json) {
  const rest = bytes.subarray(20 + new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(12, true));
  const text = new TextEncoder().encode(JSON.stringify(json));
  const length = text.length + ((4 - (text.length % 4)) % 4);
  const out = new Uint8Array(20 + length + rest.length).fill(0x20, 20, 20 + length);
  const head = new DataView(out.buffer);
  for (const [at, value] of [[0, 0x46546c67], [4, 2], [8, out.length], [12, length], [16, 0x4e4f534a]]) head.setUint32(at, value, true);
  out.set(text, 20);
  out.set(rest, 20 + length);
  return out;
}
