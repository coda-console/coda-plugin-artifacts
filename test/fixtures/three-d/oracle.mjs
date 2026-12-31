// 对照用的另一份：照 three 的对象树归件（样子页那份规则的原样，多一条改过的）。
// 对象树有两个来源：装了 three 就用它的载入器读真的；没装就照载入器的做法搭一棵假的。两边交出同一种结果。
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';

const SHELL = /^(RootNode.*|Scene|Sketchfab.*|.*\.fbx|.*_rootJoint|)$/i;
const nameOf = (o) => {
  const n = o.userData.name ?? o.name ?? '';
  const tail = o.isMesh ? `_${o.material.name}_0` : '\0';
  return n.endsWith(tail) ? n.slice(0, -tail.length) : n;
};
const still = (o) => {
  o.updateMatrix();
  return o.matrix.elements.every((v, i) => Math.abs(v - (i % 5 ? 0 : 1)) < 1e-5);
};

/**
 * `root`：对象树（场景）。`node(o)`：这个对象本身是第几个节点，不是节点回 undefined。
 * → 一件件的 `{ id, up, at, meshes: 归它的网格在哪几个节点上 }`，整个模型是 id 'model'。
 */
export function referenceParts(root, node) {
  const owner = (o) => {
    for (let x = o; x; x = x.parent) if (node(x) !== undefined) return node(x);
    return null;
  };
  const build = (o, bone) => {
    const inBone = bone || Boolean(o.isBone);
    const kids = o.children.flatMap((c) => build(c, inBone));
    if (o.isBone || (o.children.length && !o.isMesh && o.children.every((c) => c.isBone))) return kids;
    if (!o.isMesh && !kids.length) return [];
    const u = { obj: o, name: nameOf(o), meshes: o.isMesh ? [o] : [], kids, bone: inBone || Boolean(o.isSkinnedMesh) };
    if (u.meshes.length) return [u];
    const loose = (k) => !k.kids.length && k.meshes.length === 1 && k.meshes[0].parent === o && still(k.meshes[0]);
    // 改过的那一条：一个节点自己的几片网格归它自己，不单独成件。
    const own = node(o) === undefined ? [] : kids.filter((k) => !k.kids.length && node(k.obj) === undefined && k.obj.parent === o);
    if (own.length && kids.length > own.length) {
      const rest = kids.filter((k) => !own.includes(k));
      if (rest.every(loose)) return [{ ...u, bone: kids.some((k) => k.bone), meshes: kids.map((k) => k.meshes[0]), kids: [] }];
      return [{ ...u, bone: u.bone || own.some((k) => k.bone), meshes: own.flatMap((k) => k.meshes), kids: rest }];
    }
    if (kids.length === 1) {
      const k = kids[0];
      return [{ ...k, obj: k.bone && !inBone ? k.obj : o, name: SHELL.test(u.name) ? k.name : u.name }];
    }
    if (kids.every(loose)) return [{ ...u, bone: kids.some((k) => k.bone), meshes: kids.map((k) => k.meshes[0]), kids: [] }];
    const mine = kids.filter((k) => !k.kids.length && (SHELL.test(k.name) || k.name === u.name));
    if (mine.length === 1 && !mine[0].bone) return [{ ...u, meshes: mine[0].meshes, kids: kids.filter((k) => k !== mine[0]) }];
    return [u];
  };
  const built = build(root, false);
  const top = built.length === 1 ? built[0] : { kids: built, meshes: [] };
  const rows = [];
  const owners = (u) => [...new Set(u.meshes.map(owner))].sort((a, b) => a - b);
  rows.push({ id: 'model', meshes: owners(top) });
  const visit = (u, up) => u.kids.forEach((k, at) => {
    const id = owner(k.obj);
    rows.push({ id, up, at, meshes: owners(k) });
    visit(k, id);
  });
  visit(top, null);
  return rows;
}

/** parts.mjs 的表换成同一种样子。 */
export function tableRows(table, json) {
  const solid = (i) => json.meshes?.[json.nodes[i].mesh]?.primitives.some((p) => p.mode === undefined || p.mode >= 4);
  const rows = [];
  const inParts = new Set();
  for (const [path, data] of table) {
    if (path === 'model') continue;
    for (const i of data.nodes) inParts.add(i);
    rows.push({ id: Number(path.slice(6)), up: data.up, at: data.at, meshes: data.nodes.filter(solid) });
  }
  const reached = [];
  const stack = [...(json.scenes?.[json.scene ?? 0]?.nodes ?? [])];
  while (stack.length) {
    const i = stack.pop();
    reached.push(i);
    stack.push(...(json.nodes[i].children ?? []));
  }
  rows.unshift({ id: 'model', meshes: reached.filter((i) => solid(i) && !inParts.has(i)).sort((a, b) => a - b) });
  return rows;
}

export const sortRows = (rows) => [...rows].sort((a, b) => String(a.id).localeCompare(String(b.id)));

// ---- 假的对象树：照 GLTFLoader 的做法 ----

const object = (fields) => {
  const o = { name: '', userData: {}, children: [], parent: null, moved: false, ...fields };
  o.matrix = { elements: [] };
  o.updateMatrix = () => {
    o.matrix.elements = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, o.moved ? 1 : 0, 0, 0, 1];
  };
  return o;
};
const adopt = (parent, child) => {
  child.parent = parent;
  parent.children.push(child);
};

export function fakeTree(json) {
  const used = new Map();
  const unique = (name) => {
    const clean = name.replace(/\s/g, '_').replace(/[[\].:/]/g, '');
    if (used.has(clean)) {
      used.set(clean, used.get(clean) + 1);
      return `${clean}_${used.get(clean)}`;
    }
    used.set(clean, 0);
    return clean;
  };
  const joints = new Set((json.skins ?? []).flatMap((s) => s.joints));
  const skinnedMeshes = new Set(json.nodes.filter((n) => n.skin !== undefined && n.mesh !== undefined).map((n) => n.mesh));
  const scene = json.scenes[json.scene ?? 0];
  const root = object({});
  if (scene.name) root.name = unique(scene.name);
  const pending = [];
  const nodeIds = new Map();
  // 头一遍按载入器要节点的次序把节点名字占上。
  const names = new Map();
  const reserve = (i) => {
    names.set(i, json.nodes[i].name ? unique(json.nodes[i].name) : '');
    pending.push(i);
    for (const c of json.nodes[i].children ?? []) reserve(c);
  };
  for (const i of scene.nodes) reserve(i);
  const meshNames = new Map();
  const users = new Map();
  for (const n of json.nodes) if (n.mesh !== undefined) users.set(n.mesh, (users.get(n.mesh) ?? 0) + 1);
  const copies = new Map();
  /** 几个节点共用的网格，每份的名字后面加 `_instance_0`。 */
  const instance = (o, m) => {
    if (users.get(m) > 1) {
      const copy = copies.get(m) ?? 0;
      copies.set(m, copy + 1);
      o.name += `_instance_${copy}`;
    }
    return o;
  };
  const loadMesh = (m) => {
    const def = json.meshes[m];
    if (!meshNames.has(m)) meshNames.set(m, def.primitives.map(() => unique(def.name || `mesh_${m}`)));
    const list = def.primitives.map((p, k) => {
      const solid = p.mode === undefined || p.mode >= 4;
      const skinned = solid && skinnedMeshes.has(m) && p.attributes.JOINTS_0 !== undefined && p.attributes.WEIGHTS_0 !== undefined;
      const material = { name: json.materials?.[p.material]?.name ?? '' };
      return object({ name: meshNames.get(m)[k], isMesh: solid, isSkinnedMesh: skinned, material });
    });
    if (list.length === 1) return list[0];
    const group = object({});
    for (const one of list) adopt(group, one);
    return group;
  };
  const made = new Map();
  for (const i of pending) {
    const def = json.nodes[i];
    const objects = [];
    if (def.mesh !== undefined) {
      const mesh = instance(loadMesh(def.mesh), def.mesh);
      // 摆多处的换成另一种对象：名字照旧，蒙皮丢了。
      if (def.extensions?.EXT_mesh_gpu_instancing && json.meshes[def.mesh].primitives.every((p) => p.mode === undefined || p.mode >= 4)) {
        for (const one of mesh.children.length ? mesh.children : [mesh]) one.isSkinnedMesh = false;
      }
      objects.push(mesh);
    }
    if (def.camera !== undefined) objects.push(object({}));
    const lit = def.extensions?.KHR_lights_punctual !== undefined;
    if (lit) objects.push(object({ isLight: true }));
    let node;
    if (joints.has(i)) node = object({ isBone: true });
    else if (objects.length > 1) node = object({});
    else node = objects[0] ?? object({});
    if (node !== objects[0]) for (const one of objects) adopt(node, one);
    if (lit) node.children = node.children.filter((c) => !c.isLight); // 灯摘掉，套着的那层留下
    if (def.name) {
      node.userData = { name: def.name };
      node.name = names.get(i);
    }
    node.moved = Boolean(def.translation?.some((v) => v !== 0) || def.scale?.some((v) => v !== 1));
    made.set(i, node);
    nodeIds.set(node, i);
  }
  for (const i of pending) for (const c of json.nodes[i].children ?? []) adopt(made.get(i), made.get(c));
  for (const i of scene.nodes) adopt(root, made.get(i));
  return { root, node: (o) => nodeIds.get(o) };
}

// ---- 真的 ----

/** 装了 three 的话回它的载入器，没装回 null。`THREE_DIR` 可以指到别处装的那一份。 */
export async function realLoader() {
  const dir = process.env.THREE_DIR ?? fileURLToPath(new URL('../../../plugin/node_modules/three', import.meta.url));
  if (!existsSync(dir)) return null;
  const { GLTFLoader } = await import(pathToFileURL(join(dir, 'examples/jsm/loaders/GLTFLoader.js')).href);
  return async (bytes, extend) => {
    const loader = new GLTFLoader();
    extend?.(loader);
    const gltf = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
    const lights = [];
    gltf.scene.traverse((o) => { if (o.isLight) lights.push(o); });
    for (const light of lights) light.removeFromParent();
    return { root: gltf.scene, node: (o) => gltf.parser.associations.get(o)?.nodes };
  };
}

/** 去掉贴图和几何解压再交给载入器（Node 里没有画布和解码线程）：只比结构，节点和网格原样。 */
export function stripped({ json, bin }, pack) {
  const out = structuredClone(json);
  delete out.textures;
  delete out.images;
  delete out.samplers;
  const scrub = (owner) => {
    for (const key of Object.keys(owner ?? {})) {
      if (/Texture$/.test(key)) delete owner[key];
      else if (typeof owner[key] === 'object') scrub(owner[key]);
    }
  };
  scrub(out.materials);
  for (const mesh of out.meshes ?? []) for (const primitive of mesh.primitives) delete primitive.extensions?.KHR_draco_mesh_compression;
  for (const key of ['extensionsUsed', 'extensionsRequired']) {
    const left = (out[key] ?? []).filter((name) => !/draco|basisu|meshopt/.test(name));
    if (left.length) out[key] = left;
    else delete out[key];
  }
  return pack(out, bin ? Buffer.from(bin) : undefined);
}
