// 「有哪几件」：只照 .glb 里描述场景的那段文字认，记成一张表；换了文件以后认得出谁是谁。
// 模块认表、页面把画面对回零件、后台画图都用它：纯函数，不引 node:、不引 three。表的样子和规则见 README.md。
// 收的 `json` 是 glb.mjs 的 readGlb 查过的那种（下标不越界、节点成树）。
//
// 归件的规则是照 three 载入器建出来的对象树写的（骨头不算；只有一个孩子的空壳跳过；只因材质拆开的合成一件；
// 壳里没名字的那一件就是它自己），下面「对象」指的就是那棵树上的一个，文字里数得出来。
// 和照对象树写的那份差三条：一个节点自己的网格永远归这个节点自己的那一件，不单独成件（单独成件就没有节点号）；
// 合件只看文件里写的名字，不看载入器编的 `_1`、`_instance_0`（不然给共用网格另抄一份，归件就变了）；
// 外面那层没名字、里面那层归动画管的，号用里面的（挪会动的件要在它上面垫一层，edit.mjs，号不能跟着换）。
// edit.mjs 垫的那一层（holderOf）归件时当没有。

import { contentsOf } from './shape.mjs';

export const MOST_PARTS = 2000;
export const MOST_BYTES = 16 * 1024; // 一份内部文档
/** 放回文件时垫的那层节点记在 extras 里的记号（edit.mjs）。 */
export const HOLDER = 'holder';
const MOST_NAME = 200;
const PRINT = 16; // 指纹（形状、样子、动画）留几位

const SHELL = /^(RootNode.*|Scene|Sketchfab.*|.*\.fbx|.*_rootJoint|)$/i;
const SOLID = new Set([undefined, 4, 5, 6]); // 三角形的三种画法；点和线不算件
const named = (value) => (typeof value === 'string' ? value : '');

// ---- 矩阵（列优先，和 glTF 一样） ----

export const IDENTITY = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
export function localOf(node) {
  if (node.matrix) return node.matrix;
  const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = node.scale ?? [1, 1, 1];
  const [tx, ty, tz] = node.translation ?? [0, 0, 0];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}
export function times(a, b) {
  const out = new Array(16);
  for (let c = 0; c < 4; c += 1) for (let r = 0; r < 4; r += 1) out[c * 4 + r] = a[r] * b[c * 4] + a[r + 4] * b[c * 4 + 1] + a[r + 8] * b[c * 4 + 2] + a[r + 12] * b[c * 4 + 3];
  return out;
}
/** 仿射矩阵的逆；压扁了（某一向缩成零）回 null。 */
export function inverse(m) {
  const [a, b, c, , d, e, f, , g, h, i, , x, y, z] = m;
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!(Math.abs(det) > 1e-30)) return null;
  const n = [A, c * h - b * i, b * f - c * e, 0, B, a * i - c * g, c * d - a * f, 0, C, b * g - a * h, a * e - b * d, 0].map((v) => v / det);
  return [...n, -(n[0] * x + n[4] * y + n[8] * z), -(n[1] * x + n[5] * y + n[9] * z), -(n[2] * x + n[6] * y + n[10] * z), 1];
}

// ---- 外框：[最小 x,y,z, 最大 x,y,z]，没有为 null ----

export function join(a, b) {
  if (a === null) return b;
  if (b === null) return a;
  return a.map((v, k) => (k < 3 ? Math.min(v, b[k]) : Math.max(v, b[k])));
}
/** 搬到别的坐标里再摆正：轮到的每一向取两头小的、大的。 */
export function moved(box, m) {
  if (box === null || m === null) return box;
  const out = [m[12], m[13], m[14], m[12], m[13], m[14]];
  for (let r = 0; r < 3; r += 1) {
    for (let c = 0; c < 3; c += 1) {
      const low = m[c * 4 + r] * box[c];
      const high = m[c * 4 + r] * box[c + 3];
      out[r] += Math.min(low, high);
      out[r + 3] += Math.max(low, high);
    }
  }
  return out;
}

// 归一化存的整数，min、max 写的还是整数。
const NORMALIZED = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };
/** 一个图元的三角形数和外框（只用访问器上写着的数，不解开几何）。 */
export function measured(json, primitive) {
  const position = json.accessors?.[primitive.attributes.POSITION];
  const count = json.accessors?.[primitive.indices]?.count ?? position?.count ?? 0;
  const tris = primitive.mode === 5 || primitive.mode === 6 ? Math.max(0, count - 2) : Math.floor(count / 3);
  if (!(position?.min?.length >= 3 && position.max?.length >= 3)) return { tris, box: null };
  const unit = position.normalized ? (NORMALIZED[position.componentType] ?? 1) : 1;
  return { tris, box: [...position.min.slice(0, 3), ...position.max.slice(0, 3)].map((v) => v / unit) };
}

/** 画不准的原因：后台画图和页面都只有一盏主光加天地光。后台画图照它定哪几片打斜线。 */
export function lacking(json, primitive) {
  const ext = json.materials?.[primitive.material]?.extensions;
  return [
    ext?.KHR_materials_transmission?.transmissionFactor > 0 && '玻璃',
    ext?.KHR_materials_clearcoat?.clearcoatFactor > 0 && '清漆',
    ext?.KHR_materials_iridescence?.iridescenceFactor > 0 && '反光',
  ].filter(Boolean);
}

// ---- 文字 → 对象树 ----

/** 一片网格的名字尾上的 `_材质名_0` 去掉（FBX 转出来的常这样）。 */
function stripped(json, primitive, name) {
  const tail = `_${named(json.materials?.[primitive.material]?.name)}_0`;
  return name.endsWith(tail) ? name.slice(0, -tail.length) : name;
}

/** 场景里的节点，上一层在前、兄弟照写的顺序。 */
export function walk(nodes, roots) {
  const order = [];
  const stack = roots.map((i) => [i, -1]).reverse();
  while (stack.length > 0) {
    const [i, parent] = stack.pop();
    order.push([i, parent]);
    const kids = nodes[i].children ?? [];
    for (let k = kids.length - 1; k >= 0; k -= 1) stack.push([kids[k], i]);
  }
  return order;
}

/**
 * 归件时看的网格名字：照载入器的洗法（空格换下划线，去掉它不认的几个字），只取文件里写的：没名字的一律 `mesh_`，
 * 不跟它编 `_1`、`_instance_0`（抄一份网格就换一个编法）。表里写的名字不用它。
 * → { sceneName, meshes：网格编号 → 它叫什么，whole：节点号 → 它那份网格整个叫什么（几个图元的是一组，组没名字） }。
 */
function threeNames(json, scene, order) {
  const clean = (name) => name.replace(/\s/g, '_').replace(/[[\].:/]/g, '');
  const meshes = new Map();
  const whole = new Map();
  for (const [i] of order) {
    const m = json.nodes[i].mesh;
    if (m === undefined) continue;
    if (!meshes.has(m)) meshes.set(m, clean(named(json.meshes[m].name) || 'mesh_'));
    whole.set(i, json.meshes[m].primitives.length === 1 ? meshes.get(m) : '');
  }
  return { sceneName: clean(named(scene.name)), meshes, whole };
}

/**
 * 一个节点在对象树上是什么。`own`：它自己的网格（三角形的那些），没有为 null。
 * `own.direct`：节点对象本身就是这一片网格（不是套在一组里）。
 */
function objectOf(json, i, parent, { meshes: names, whole }, joints, skinned) {
  const node = json.nodes[i];
  const mesh = node.mesh === undefined ? null : json.meshes[node.mesh];
  const primitives = mesh?.primitives ?? [];
  const solid = primitives.flatMap((p, k) => (SOLID.has(p.mode) ? [k] : []));
  const extra = node.camera !== undefined || node.extensions?.KHR_lights_punctual !== undefined;
  const single = primitives.length === 1 && !(mesh && extra);
  const direct = single && solid.length === 1;
  const strip = (name, k) => stripped(json, primitives[k], name);
  const instanced = node.extensions?.EXT_mesh_gpu_instancing !== undefined && solid.length === primitives.length;
  const own = solid.length === 0 ? null : {
    node: i, parent, direct, still: localOf(node).every((v, k) => Math.abs(v - IDENTITY[k]) < 1e-5),
    primitives: solid.map((k) => primitives[k]),
    // 摆多处的那种，载入器换成另一种对象，蒙皮不作数。
    skinned: !instanced && skinned.has(node.mesh) && solid.some((k) => primitives[k].attributes.JOINTS_0 !== undefined && primitives[k].attributes.WEIGHTS_0 !== undefined),
    instances: instanced ? (json.accessors?.[Object.values(node.extensions.EXT_mesh_gpu_instancing.attributes)[0]]?.count ?? 0) : 0,
  };
  const nodeName = named(node.name);
  const meshName = named(mesh?.name);
  const prim = (k) => strip(names.get(node.mesh), k);
  // 网格那个对象叫什么：一个图元的是那一片；几个图元的是一组，里面只有一片三角形、组又是空壳名时用那一片的。
  const object = !mesh ? '' : primitives.length === 1 ? strip(whole.get(i), 0) : solid.length === 1 && SHELL.test(whole.get(i)) ? prim(solid[0]) : whole.get(i);
  let name = nodeName || (mesh && !extra ? whole.get(i) : '');
  let label = nodeName || meshName;
  if (direct) [name, label] = [nodeName ? strip(nodeName, 0) : object, strip(label, 0)];
  // 套着一层又没有下一层时，这层壳没名字就用里面那个的。
  const lone = !direct && solid.length > 0 && (extra || solid.length === 1) ? { name: object, label: solid.length === 1 ? strip(meshName, solid[0]) : meshName } : null;
  return {
    node: i, own, name, label, lone, joint: joints.has(i),
    // 除了下一层节点，对象树上它底下还挂着别的（几个图元、相机）：这时「底下全是骨头」不成立。
    other: primitives.length > 1 || (extra && (mesh !== null || (node.camera !== undefined && node.extensions?.KHR_lights_punctual !== undefined))),
  };
}

// ---- 归件 ----

/** 一件：{ obj 代表它的节点号（整个模型可能为 null）, name（归件时看的）, label（写进表里的）, meshes, kids, bone, nodes }。 */
const unit = (obj, name, label, meshes, kids, bone, nodes) => ({ obj, name, label, meshes, kids, bone, nodes });

/** 只因拆开才分成几个的那种：没有下一层、就是一片网格、直接挂在 `parent` 上、没挪没转没缩。 */
const loose = (k, parent) => k.kids.length === 0 && k.meshes.length === 1 && k.meshes[0].direct && k.meshes[0].parent === parent && k.meshes[0].still;

/** 一个对象和它底下归好的几件 → 交给上一层的几件。`inBone`：它或它上面有骨头。 */
function combine(object, kids, inBone, childCount, allBones) {
  const { node: i, own, name, label } = object;
  if (childCount > 0 && own === null && allBones && !object.other) return kids; // 底下全是骨头的壳，和骨头一样不算件
  if (own === null && kids.length === 0) return [];
  const self = i === null ? [] : [i];
  const all = (meshes) => unit(i, name, label, meshes, [], meshes.some((m) => m.skinned) || kids.some((k) => k.bone), [...self, ...kids.flatMap((k) => k.nodes)]);

  if (own !== null) {
    const whole = unit(i, name, label, [own], kids, inBone || own.skinned, self);
    if (own.direct) return [whole];
    if (kids.length === 0) {
      if (object.lone && SHELL.test(name)) [whole.name, whole.label] = [object.lone.name, object.lone.label];
      return [whole];
    }
    return [kids.every((k) => loose(k, i)) ? all([own, ...kids.map((k) => k.meshes[0])]) : whole];
  }

  if (kids.length === 1) { // 只有一个孩子的空壳跳过
    const k = kids[0];
    const shell = SHELL.test(name) ? k : object;
    const inside = (k.bone && !inBone) || (i !== null && name === '' && object.driven.has(k.obj));
    return [unit(inside ? k.obj : i, shell.name, shell.label, k.meshes, k.kids, k.bone, [...self, ...k.nodes])];
  }
  if (kids.every((k) => loose(k, i ?? -1))) return [all(kids.map((k) => k.meshes[0]))]; // 只因材质拆开的合成一件
  const mine = kids.filter((k) => k.kids.length === 0 && (SHELL.test(k.name) || k.name === name)); // 壳里没名字的那一件就是它自己
  if (mine.length === 1 && !mine[0].bone) return [unit(i, name, label, mine[0].meshes, kids.filter((k) => k !== mine[0]), inBone, [...self, ...mine[0].nodes])];
  return [unit(i, name, label, [], kids, inBone, self)];
}

/** 动画直接管着摆放的节点（通道、指针两种写法）。 */
export function drivenIn(json) {
  const out = new Set();
  for (const animation of json.animations ?? []) {
    for (const { target } of animation.channels ?? []) {
      if (target.node !== undefined && target.path !== 'weights') out.add(target.node);
      const hit = /^\/nodes\/(\d+)\/(translation|rotation|scale|matrix)/.exec(target.extensions?.KHR_animation_pointer?.pointer ?? '');
      if (hit) out.add(Number(hit[1]));
    }
  }
  return out;
}

/** 是不是放回文件时垫的那层（只带一个摆法和下一层）。 */
export const isHolder = (node) => node.extras?.codaArtifacts === HOLDER && node.mesh === undefined && node.skin === undefined && node.camera === undefined && node.extensions === undefined;
/** 一串下一层节点，垫的那层换成它底下的。 */
export const throughHolders = (nodes, list) => list.flatMap((i) => (isHolder(nodes[i]) ? throughHolders(nodes, nodes[i].children ?? []) : [i]));

/** 整棵树归件 → 最上面那一件（整个模型）。不递归：层数深也不怕。 */
export function unitsOf(json) {
  const scene = json.scenes?.[json.scene ?? 0] ?? {};
  const roots = scene.nodes ?? [];
  const order = walk(json.nodes, roots);
  const names = threeNames(json, scene, order);
  const joints = new Set((json.skins ?? []).flatMap((skin) => skin.joints));
  const skinned = new Set((json.nodes ?? []).filter((n) => n.skin !== undefined && n.mesh !== undefined).map((n) => n.mesh));
  const driven = drivenIn(json);
  const inBone = new Map([[-1, false]]);
  const above = new Map([[-1, -1]]); // 归件时的上一层：跳过垫的那层
  const objects = new Map();
  for (const [i, parent] of order) {
    inBone.set(i, inBone.get(parent) || joints.has(i));
    above.set(i, isHolder(json.nodes[i]) ? above.get(parent) : i);
    if (!isHolder(json.nodes[i])) objects.set(i, { ...objectOf(json, i, above.get(parent), names, joints, skinned), driven });
  }
  const built = new Map();
  for (let at = order.length - 1; at >= 0; at -= 1) { // 倒着走：下一层都归好了才轮到上一层
    const [i, parent] = order[at];
    const object = objects.get(i);
    if (object === undefined) continue; // 垫的那层
    const children = throughHolders(json.nodes, json.nodes[i].children ?? []);
    const kids = children.flatMap((c) => built.get(c));
    const allBones = children.every((c) => joints.has(c));
    if (!object.joint) {
      built.set(i, combine(object, kids, inBone.get(i), children.length, allBones));
      continue;
    }
    // 骨头自己不算件，它带着的网格是挂在它底下的一个对象。
    let hung = [];
    if (object.own) {
      const m = json.nodes[i].mesh;
      const mesh = json.meshes[m];
      const alone = mesh.primitives.length === 1;
      const picked = alone
        ? { name: stripped(json, mesh.primitives[0], names.whole.get(i)), label: stripped(json, mesh.primitives[0], named(mesh.name)) }
        : object.lone ?? { name: names.whole.get(i), label: named(mesh.name) };
      hung = [unit(i, picked.name, picked.label, [{ ...object.own, parent: i, direct: alone, still: true }], [], true, [i])];
    }
    built.set(i, [...hung, ...kids]);
  }
  const tops = throughHolders(json.nodes, roots);
  const top = combine(
    { node: null, own: null, name: names.sceneName, label: named(scene.name), lone: null, joint: false, other: false, driven },
    tops.flatMap((i) => built.get(i)), false, tops.length, tops.every((i) => joints.has(i)),
  );
  return top.length === 1 ? top[0] : unit(null, names.sceneName, named(scene.name), [], top, false, []);
}
// ---- 记成表 ----

export const rounded = (v) => (Number.isFinite(v) ? Number(v.toPrecision(6)) + 0 : 0);
const boxData = (world, size) => ({
  center: world === null ? [0, 0, 0] : [0, 1, 2].map((k) => rounded((world[k] + world[k + 3]) / 2)),
  size: size.map(rounded),
});
const short = (text) => (text.length > MOST_NAME ? Array.from(text.slice(0, MOST_NAME + 1)).slice(0, -1).join('') : text);
const bytesOf = (data) => new TextEncoder().encode(JSON.stringify(data)).length;

/** 每个节点到模型坐标的矩阵。 */
export function worlds(json) {
  const scene = json.scenes?.[json.scene ?? 0] ?? {};
  const world = new Map();
  for (const [i, parent] of walk(json.nodes, scene.nodes ?? [])) {
    world.set(i, parent === -1 ? localOf(json.nodes[i]) : times(world.get(parent), localOf(json.nodes[i])));
  }
  return world;
}

/** 从 `node` 往上乘到 `from`（不含；null、不在它上面的：乘到头）。不拿两个世界矩阵相除：挪了上面的，数一位不差。 */
export function relative(json, parents, from, node) {
  let matrix = IDENTITY;
  for (let at = node; at !== from && at !== -1 && at !== undefined; at = parents.get(at)) matrix = times(localOf(json.nodes[at]), matrix);
  return matrix;
}
/** 场景里每个节点的上一层（最上面的是 -1）。 */
export const parentsIn = (json) => new Map(walk(json.nodes, json.scenes?.[json.scene ?? 0]?.nodes ?? []));

/** 一副骨架的绑定矩阵：→ 第几号关节 → 它那 16 个数。没写的按规范是单位阵；读不出来（压缩过、稀疏、不是浮点矩阵、不够数）回 null。 */
function bindsOf(json, bin, { joints, inverseBindMatrices }) {
  if (inverseBindMatrices === undefined) return () => IDENTITY;
  const one = json.accessors?.[inverseBindMatrices];
  const view = json.bufferViews?.[one?.bufferView];
  if (!bin || !view || one.componentType !== 5126 || one.type !== 'MAT4' || one.sparse !== undefined || joints.length === 0 || one.count < joints.length) return null;
  if (view.buffer !== 0 || json.buffers[0].uri !== undefined || view.extensions?.EXT_meshopt_compression) return null;
  const from = one.byteOffset ?? 0;
  const stride = view.byteStride ?? 64;
  const length = stride * (joints.length - 1) + 64;
  const start = (view.byteOffset ?? 0) + from;
  if (!(Number.isInteger(from) && from >= 0 && stride >= 64 && from + length <= view.byteLength && start + length <= bin.length)) return null;
  const data = new DataView(bin.buffer, bin.byteOffset + start, length);
  return (k) => Array.from({ length: 16 }, (_, n) => data.getFloat32(k * stride + n * 4, true));
}

/**
 * 一片网格摆在哪：→ `(mesh, box)` → 把它的坐标搬到模型坐标的矩阵。平常的是它那个节点的世界矩阵。带骨骼的按规定不理节点的位置，
 * 照骨头摆：世界(骨头) × 绑定矩阵(骨头)，骨头取绑定时离这片外框中心最近的那根（没写绑定矩阵的几根一样近，取头一根）。
 * 认不出的（绑定矩阵读不出来、全是压扁的、骨头不在场景里、算出来不是有限数）回 null：外框照网格自己坐标里的记。
 */
export function placing(json, bin, world) {
  const skins = new Map(); // 骨架编号 → [{ joint, bind, at: 绑定时骨头在哪 }]
  function bones(i) {
    if (!skins.has(i)) {
      const skin = json.skins[i];
      const bind = bindsOf(json, bin, skin);
      skins.set(i, bind === null ? [] : skin.joints.flatMap((joint, k) => {
        const matrix = bind(k);
        const back = inverse(matrix);
        return back === null ? [] : [{ joint, bind: matrix, at: back.slice(12, 15) }];
      }));
    }
    return skins.get(i);
  }
  return (mesh, box) => {
    const { skin } = json.nodes[mesh.node];
    // 网格和带骨骼的节点共用、自己没挂骨架的，就是平常的一片。
    if (!mesh.skinned || skin === undefined) return world.get(mesh.node);
    if (box === null) return null;
    let nearest = null;
    let least = Infinity;
    for (const bone of bones(skin)) {
      const away = Math.hypot(...bone.at.map((v, k) => v - (box[k] + box[k + 3]) / 2));
      if (away < least) [nearest, least] = [bone, away];
    }
    const held = nearest && world.get(nearest.joint);
    const matrix = held ? times(held, nearest.bind) : null;
    return matrix?.every(Number.isFinite) ? matrix : null;
  };
}

/**
 * 从下往上给每一件量数：{ tris, box（模型坐标）, size（那一件自己坐标系里的三边，带上它自己的缩放）, count, lacks }。
 * 上一层的数包着下一层的。
 */
function measure(json, top, bin) {
  const world = worlds(json);
  const parents = parentsIn(json);
  const placed = placing(json, bin, world);
  const list = [top];
  const upper = new Map([[top, null]]);
  for (let at = 0; at < list.length; at += 1) {
    for (const kid of list[at].kids) {
      list.push(kid);
      upper.set(kid, list[at].obj);
    }
  }
  const measures = new Map();
  for (let at = list.length - 1; at >= 0; at -= 1) {
    const one = list[at];
    // 整个模型照模型坐标量（带骨骼时它也记着里面的节点号，见 combine）。
    const framed = one === top ? null : one.obj;
    const back = framed === null ? IDENTITY : inverse(world.get(framed));
    const within = (matrix) => (back === null || matrix === null ? null : times(back, matrix)); // 模型坐标 → 这一件自己的
    const from = (i) => within(world.get(i));
    let tris = 0;
    let count = 0;
    let own = null; // 这一件自己坐标里的外框
    let whole = null; // 模型坐标里的
    const lacks = new Set();
    for (const mesh of one.meshes) {
      let box = null;
      for (const primitive of mesh.primitives) {
        const got = measured(json, primitive);
        tris += got.tris;
        box = join(box, got.box);
        for (const why of lacking(json, primitive)) lacks.add(why);
      }
      count ||= mesh.instances;
      const matrix = placed(mesh, box);
      own = join(own, moved(box, within(matrix)));
      whole = join(whole, moved(box, matrix));
    }
    for (const kid of one.kids) {
      const below = measures.get(kid);
      tris += below.tris;
      own = join(own, moved(below.own, from(kid.obj)));
      whole = join(whole, below.whole);
    }
    // 大小带上它到上一层那件之间的缩放（夹着跳过的节点、骨头的也算）。
    const m = framed === null ? IDENTITY : relative(json, parents, upper.get(one), framed);
    const scale = [0, 1, 2].map((c) => Math.hypot(m[c * 4], m[c * 4 + 1], m[c * 4 + 2]));
    const size = own === null ? [0, 0, 0] : scale.map((s, k) => (own[k + 3] - own[k]) * s);
    measures.set(one, { tris, own, whole, box: boxData(whole, size), count, lacks: [...lacks] });
  }
  return measures;
}

/**
 * 每一件的指纹（shape.mjs）：→ Map：件 → { shape, finish, bareShape }（哪一种数据取不到的是 null）。`bareShape` 是不算摆在哪的 `shape`：自己或底下有件只是挪了，它不变。
 * `shape` 里整个模型照模型坐标量：
 * 它自己摆在哪就是场景里摆在哪。节点相对这一件的摆法是一层层乘下来的（不拿两个世界矩阵相除：挪了这一件，数会差在末几位上）。
 */
function printsOf(json, top, contents, hash, wear) {
  const parent = parentsIn(json);
  const digest = (got) => (got.every(Boolean) ? hash(JSON.stringify(got)).slice(0, PRINT) : null);
  /** `node` 相对 `from`（null：模型坐标）：一样的回 0。 */
  function placed(from, node) {
    const matrix = relative(json, parent, from, node);
    return matrix.every((v, k) => Math.abs(v - IDENTITY[k]) < 1e-9) ? 0 : matrix.map(rounded);
  }
  const copied = (mesh) => Object.entries(json.nodes[mesh.node].extensions?.EXT_mesh_gpu_instancing?.attributes ?? {}).sort();
  const moves = (key) => ['TRANSLATION', 'ROTATION', 'SCALE'].includes(key);
  const data = ([key, i]) => { const got = contents.accessor(i); return got && `${key}:${got}`; };
  /** 一片网格的形状，连同它在这个节点上的几样。 */
  function own(from, mesh) {
    const node = json.nodes[mesh.node];
    const got = [contents.mesh(node.mesh), ...copied(mesh).filter(([key]) => moves(key)).map(data)];
    // 带骨骼的网格，节点自己的位置不作数，点记的是网格自己的坐标。
    return got.every((each) => each !== null) ? [mesh.skinned ? 'skin' : placed(from, mesh.node), node.weights ?? null, ...got] : null;
  }
  const skeletons = new Map(); // 骨架编号 → 它的指纹（几片网格常共用一副，只算一次）
  /** 骨架整个的上一层：所有关节都在它底下的那个最近的不是关节的节点；没有就是 null。整副骨架挪了不算样子变了。 */
  function base(joints) {
    const isJoint = new Set(joints);
    let shared = null;
    for (const joint of joints) {
      const path = [];
      for (let at = parent.get(joint); at !== -1 && at !== undefined; at = parent.get(at)) if (!isJoint.has(at)) path.unshift(at);
      if (shared === null) shared = path;
      else {
        let n = 0;
        while (n < shared.length && shared[n] === path[n]) n += 1;
        shared = shared.slice(0, n);
      }
    }
    return shared?.at(-1) ?? null;
  }
  /** 带骨骼的网格画在哪：绑定矩阵的内容、每个关节相对骨架上一层的摆法（照关节次序）。 */
  function skeleton(i) {
    if (!skeletons.has(i)) {
      const { joints, inverseBindMatrices } = json.skins[i];
      const from = base(joints);
      const bound = contents.accessor(inverseBindMatrices);
      skeletons.set(i, bound === null ? null : hash(JSON.stringify([bound, joints.map((joint) => relative(json, parent, from, joint).map(rounded))])));
    }
    return skeletons.get(i);
  }
  /** 一片网格的样子。 */
  function worn(mesh) {
    const { mesh: index, skin } = json.nodes[mesh.node];
    const got = [wear.finish(index), ...copied(mesh).filter(([key]) => !moves(key)).map(data), ...(mesh.skinned && skin !== undefined ? [skeleton(skin)] : [])];
    return got.every((each) => each !== null) ? got : null;
  }
  /** 整个模型的 `bareShape` 从哪量起：从场景往下只有一条路就往下走，走到第一个不是垫的那层的节点，或者有岔口为止。一开头就有岔口的是 null。 */
  function trunk() {
    let at = null;
    for (let next = json.scenes?.[json.scene ?? 0]?.nodes ?? []; next.length === 1 && (at === null || isHolder(json.nodes[at])); next = json.nodes[at].children ?? []) [at] = next;
    return at;
  }
  const start = trunk();
  const list = [top];
  for (let at = 0; at < list.length; at += 1) for (const kid of list[at].kids) list.push(kid);
  const prints = new Map();
  for (let at = list.length - 1; at >= 0; at -= 1) {
    const one = list[at];
    const from = one === top ? null : one.obj;
    const mine = one.meshes.map((mesh) => own(from, mesh));
    const below = one.kids.map((kid) => prints.get(kid).shape && [placed(from, kid.obj), prints.get(kid).shape]);
    const looks = [...one.meshes.map(worn), ...one.kids.map((kid) => prints.get(kid).finish)];
    const shape = [...mine, ...below].every(Boolean) ? digest([mine, below]) : null;
    prints.set(one, { shape, finish: digest(looks), bareShape: shape && digest([one === top ? one.meshes.map((mesh) => own(start, mesh)) : mine, one.kids.map((kid) => prints.get(kid).bareShape)]) });
  }
  return prints;
}

/**
 * 场景里的节点从根数下来的一路名字：→ Map：节点号 → 折成的哈希。这一路有没名字的、和兄弟重名的，说不清是谁，没有它。
 * 放回文件时垫的那层不算一层，不然挪过一件就像动画换了人。不递归：层数深也不怕。
 */
function routesOf(json, hash) {
  const roots = json.scenes?.[json.scene ?? 0]?.nodes ?? [];
  const routes = new Map();
  const call = (kids, above) => {
    const names = kids.map((i) => named(json.nodes[i].name)), many = new Map();
    for (const name of names) many.set(name, (many.get(name) ?? 0) + 1);
    names.forEach((name, n) => { if (name !== '' && many.get(name) === 1) routes.set(kids[n], hash(JSON.stringify([above, name]))); });
  };
  call(throughHolders(json.nodes, roots), '');
  for (const [i] of walk(json.nodes, roots)) if (routes.has(i)) call(throughHolders(json.nodes, json.nodes[i].children ?? []), routes.get(i));
  return routes;
}

/**
 * 节点归哪一件、是它里面的第几个（照树的次序，连同一共几个）：→ Map：节点号 → [件号, 第几个]。
 * 几片拼成一件的，单独一片不算归它：片的先后会换，说不清是哪一片。
 */
function homesOf(units) {
  const homes = new Map();
  for (const { obj, nodes, meshes } of units) {
    const loose = new Set(meshes.length > 1 ? meshes.map((mesh) => mesh.node) : []);
    nodes.forEach((node, n) => { if (node === obj || !loose.has(node)) homes.set(node, [obj, n && `${n}/${nodes.length}`]); });
  }
  return homes;
}

/**
 * 一段动画：`curves` 怎么动，`moves`、`rest` 动的是谁（见 README.md）。有哪条通道取不到内容、或用扩展指东西
 * （KHR_animation_pointer 那种，路径里写着下标，认不出指的是谁）的，一样都没有。
 */
function motionOf(animation, { homes, routes, contents, hash }) {
  const rows = (animation.channels ?? []).map(({ sampler, target: { node, extensions, ...rest } }) => {
    const { input, output, interpolation = 'LINEAR' } = animation.samplers[sampler];
    const [part, nth] = homes.get(node) ?? [null, null];
    const each = [contents.plain(rest), interpolation, contents.accessor(input), contents.accessor(output)];
    return extensions === undefined && each.every((one) => one !== null) ? { curve: JSON.stringify([...each, nth]), part, node } : null;
  });
  if (rows.includes(null)) return {};
  const print = (value) => hash(JSON.stringify(value)).slice(0, PRINT);
  const groups = [...Map.groupBy(rows, (row) => row.curve)].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, list]) => list);
  const [mine, others] = [true, false].map((held) => groups.filter(([{ part }]) => (part !== null) === held));
  const listed = (of) => others.map((list) => list.map(of).sort());
  const names = listed(({ node }) => routes.get(node) ?? null);
  return {
    curves: print(groups.map((list) => [list[0].curve, list.length])),
    moves: mine.map((list) => list.map(({ part }) => part).sort((a, b) => a - b)),
    ...(others.length > 0 ? { rest: [print(listed(({ node }) => node ?? null)), ...(names.flat().includes(null) ? [] : [print(names)])] } : {}),
  };
}

/** 几段动画：{ name（文件原名）, long（秒）, curves、moves、rest（给了哈希函数、内容取得到才有，见 {@link motionOf}）}。 */
const clipsOf = (json, units, contents, hash) => {
  const animations = json.animations ?? [];
  const read = contents && animations.length > 0 ? { homes: homesOf(units), routes: routesOf(json, hash), contents, hash } : null;
  return animations.map((animation) => ({
    name: short(named(animation.name)),
    long: rounded((animation.channels ?? []).reduce((long, channel) => Math.max(long, json.accessors?.[animation.samplers?.[channel.sampler]?.input]?.max?.[0] ?? 0), 0)),
    ...(read ? motionOf(animation, read) : {}),
  }));
};

/**
 * 认「改文件动没动谁是谁」用的那段文字：场景的根、每个节点的下一层和蒙皮、它的网格是哪几个图元（照内容记，不照网格号：
 * 给一件换颜色要复制一份网格），访问器、数据块表、骨架的关节。摆放、材质、名字、动画不在里面。写回时垫的那层也不在：
 * 原来的号没动，不然挪过一件再换文件，没名字的骨头就说不清是谁。哈希由调的人算（这里不引 node:）。
 */
export function formOf(json) {
  const bare = ({ name, extras, ...rest }) => rest;
  // 只取认件用得上的那几样。
  const primitive = (p) => [
    p.attributes.POSITION ?? null, p.indices ?? null, p.mode ?? 4, p.attributes.JOINTS_0 !== undefined && p.attributes.WEIGHTS_0 !== undefined,
    p.extensions?.KHR_draco_mesh_compression?.bufferView ?? null,
  ];
  // 每份网格只认一次，照内容编号（一样的同号），节点只记号：几个节点共用一份大网格不成倍地长。
  const numbers = new Map(); // 网格的内容 → 号
  const known = new Map(); // 网格编号 → 号
  const numbered = (mesh) => {
    if (!known.has(mesh)) {
      const text = JSON.stringify(json.meshes[mesh].primitives.map(primitive));
      if (!numbers.has(text)) numbers.set(text, numbers.size);
      known.set(mesh, numbers.get(text));
    }
    return known.get(mesh);
  };
  // 写回时垫的那层都接在末尾：去掉它们，原来的号一个不动。夹在中间的是别人重排过的，照算。
  const all = json.nodes ?? [];
  let most = all.length;
  while (most > 0 && isHolder(all[most - 1])) most -= 1;
  const through = (list) => list.flatMap((i) => (i >= most ? through(all[i].children ?? []) : [i]));
  const nodes = all.slice(0, most).map((node) => [through(node.children ?? []), node.skin ?? null, node.mesh === undefined ? null : numbered(node.mesh)]);
  return JSON.stringify([
    through(json.scenes?.[json.scene ?? 0]?.nodes ?? []), nodes, [...numbers.keys()],
    (json.accessors ?? []).map(bare), (json.bufferViews ?? []).map(bare), (json.skins ?? []).map((skin) => skin.joints),
  ]);
}

/** `model` 那一份装不下时原地让出动画记的：先不记动的是谁，还装不下再少记几段。 */
export function trimClips(model) {
  if (bytesOf(model) > MOST_BYTES) model.clips = model.clips.map(({ moves, rest, ...clip }) => clip);
  while (bytesOf(model) > MOST_BYTES && model.clips.length > 0) {
    const cut = Math.ceil(model.clips.length / 4);
    model.moreClips = (model.moreClips ?? 0) + cut;
    model.clips = model.clips.slice(0, -cut);
  }
}

/**
 * 零件表：Map，`model` 一份，每件一份 `parts/<节点号>`。`src`：原件的哈希；`form`：{@link formOf} 那段文字的哈希。都原样记进 model。
 * `bin`：数据块，带骨骼的件照它里面的绑定矩阵量外框（没递的照网格自己坐标里的记）；`hash(字节或字)`：算哈希的函数。两样都给了的，每一份带 `shape`、`finish`（shape.mjs），每段动画带动了什么（{@link motionOf}）。
 * 超过 {@link MOST_PARTS} 件、或哪一件装不进一份文档：只有 model，带 `over: true`。
 */
export function tableOf(json, { src = '', form = '', bin = null, hash = null, worn = null } = {}) {
  const top = unitsOf(json);
  const measures = measure(json, top, bin);
  const contents = hash ? contentsOf(json, bin, hash) : null;
  // 样子照 `worn` 那份描述认（edit.mjs：去掉颜色这几样的）。
  const prints = contents ? printsOf(json, top, contents, hash, worn ? contentsOf(worn, bin, hash) : contents) : null;
  // `bareShape` 只有能改的表（edit.mjs 的 factsOf，给了 `worn`）记。
  const printed = (one) => Object.fromEntries(Object.entries(prints?.get(one) ?? {}).filter(([key, print]) => print && (worn || key !== 'bareShape')));
  const lacks = new Set([...measures.values()].flatMap((m) => m.lacks));
  const head = measures.get(top);
  const parts = [];
  const queue = top.kids.map((k, at) => [k, null, at]);
  for (let n = 0; n < queue.length; n += 1) {
    const [one, up, at] = queue[n];
    const got = measures.get(one);
    parts.push([`parts/${one.obj}`, {
      name: short(one.label), up, at, nodes: [...one.nodes].sort((a, b) => a - b),
      box: got.box, tris: got.tris, bone: one.bone, count: got.count, lacks: got.lacks, ...printed(one),
    }]);
    one.kids.forEach((k, i) => queue.push([k, one.obj, i]));
  }
  const over = parts.length > MOST_PARTS || parts.some(([, data]) => bytesOf(data) > MOST_BYTES);
  const model = {
    src, ...(form ? { form } : {}), by: short(named(json.asset?.generator)), name: short(top.label), clips: clipsOf(json, over ? [] : queue.map(([one]) => one), contents, hash),
    box: head.box, tris: head.tris, count: head.count, bone: top.bone, lacks: [...lacks], parts: parts.length, ...printed(top), ...(over ? { over } : {}),
  };
  trimClips(model);
  return new Map([['model', model], ...(over ? [] : parts)]);
}

// ---- 查表 ----

const idOf = (path) => Number(path.slice('parts/'.length));
/** → Map：节点号 → 那一件的数据。 */
const partsIn = (table) => new Map([...table].filter(([path]) => path.startsWith('parts/')).map(([path, data]) => [idOf(path), data]));

/**
 * 节点号 `node` 归哪一件：`parts/<n>`；都不归回 null。页面从点到的网格往上找，头一个回得出来的就是；一直找到头都没有就是整个模型。
 */
export function partOfNode(table, node) {
  for (const [path, data] of table) if (path.startsWith('parts/') && data.nodes.includes(node)) return path;
  return null;
}

/** 一件的叫法（带着一路上层）最多这么多字。出口共用这一个，别处不另截：同一处在哪都是一种写法。 */
export const NAME_MOST = 200;
const STEP = ' › ', CUT = '…';
/** 太长的留末尾几层，前面写「…」；末一层自己就太长的留它的末尾。 */
function shortened(full, tail) {
  if (full.length <= NAME_MOST) return full;
  const kept = tail.join(STEP);
  if (kept.length <= NAME_MOST - CUT.length - STEP.length) return `${CUT}${STEP}${kept}`;
  return `${CUT}${kept.slice(-(NAME_MOST - CUT.length)).replace(/^[\uDC00-\uDFFF]/, '')}`;
}

/**
 * 每件叫什么 → Map：路径 → { label 这一层, path 带着上层的叫法（给人和助手看的，最多 NAME_MOST 字）, full 没截的整条（只拿来查、核对） }。
 */
export function labelsOf(table) {
  const children = new Map();
  for (const [id, data] of partsIn(table)) {
    if (!children.has(data.up)) children.set(data.up, []);
    children.get(data.up).push([id, data]);
  }
  const out = new Map([['model', { label: '整个模型', path: '整个模型', full: '整个模型' }]]);
  // 队里带着：上层整条的叫法、截短时还留得下的那末尾几层。
  const queue = [[null, '', []]];
  for (let n = 0; n < queue.length; n += 1) {
    const [up, above, over] = queue[n];
    const kids = (children.get(up) ?? []).sort((a, b) => a[1].at - b[1].at);
    const same = new Map();
    for (const [, data] of kids) same.set(data.name, (same.get(data.name) ?? 0) + 1);
    const seen = new Map();
    let blank = 0;
    for (const [id, data] of kids) {
      let label = data.name;
      if (label === '') label = `零件 ${(blank += 1)}`;
      else if (same.get(label) > 1) {
        seen.set(label, (seen.get(label) ?? 0) + 1);
        label = `${label} ${seen.get(data.name)}`;
      }
      const full = above ? `${above}${STEP}${label}` : label;
      const tail = [...over, label];
      while (tail.length > 1 && tail.join(STEP).length > NAME_MOST - CUT.length - STEP.length) tail.shift();
      out.set(`parts/${id}`, { label, full, path: shortened(full, tail) });
      queue.push([id, full, tail]);
    }
  }
  return out;
}

// ---- 换了文件，认得出谁是谁 ----

/** 指纹：三角形数、外框三边（只用文字里现成的数，不靠名字和节点号）。 */
export const fingerprint = (data) => [data.tris, ...data.box.size];
const near = (a, b) => Math.abs(a - b) <= 0.015 * Math.max(Math.abs(a), Math.abs(b), 1e-9);
const alike = (a, b) => a.tris === b.tris && a.box.size.every((v, k) => near(v, b.box.size[k]));
const apart = (a, b) => Math.hypot(...a.box.center.map((v, k) => v - b.box.center[k]));

/** 指纹一样的几件：按三角形数分堆再比，不必两两全比。 */
function looked(parts) {
  const piles = new Map();
  for (const entry of parts) {
    if (!piles.has(entry[1].tris)) piles.set(entry[1].tris, []);
    piles.get(entry[1].tris).push(entry);
  }
  return (data) => (piles.get(data.tris) ?? []).filter(([, other]) => alike(data, other));
}

/**
 * 从前的每一件在新表里是哪一件。`before`、`after`：{@link tableOf} 给的两张表。
 * → Map：`model` 和从前的每个 `parts/<n>` → { to: 新表里的路径, sure } 或 { to: null }（说不准是哪件；不说没了）。
 * 那个号不再单独是一件、认到的是它现在归着的那一件时，多带 `into: true`（并进去了，不是它自己）。
 * `sure` 为假的要标「推的」。
 *
 * 两张表的 `form` 一样时几何和层级都没动，号只可能在一模一样的几件之间对调。那个号上的件还在原地，或者名字没变、
 * 老位置上也没站着另一件一模一样的同名件，号就是准的（从前叠在同一处的另一件正叫这个名字的除外）；不然走原来四条。同名按从它往上一路的原名算。
 * 那个号不再单独是一件的，认到它现在归着的那一件。
 */
export function matchParts(before, after) {
  const was = partsIn(before);
  const now = partsIn(after);
  const out = new Map([['model', { to: 'model', sure: true }]]);
  const likeNow = looked(now);
  const likeWas = looked(was);
  const reach = 0.005 * Math.hypot(...(before.get('model')?.box.size ?? [0, 0, 0]));
  const kept = [...was].filter(([id, data]) => now.has(id) && now.get(id).name === data.name && alike(data, now.get(id))).length;
  const inOrder = was.size > 0 && kept >= 0.9 * was.size;
  const names = new Map(); // 从前叫这个名字（含没名字）的有几件
  for (const [, data] of was) names.set(data.name, (names.get(data.name) ?? 0) + 1);
  const still = new Set([...now.values()].map((one) => one.name));
  /**
   * 名字上、位置上有说不通的地方：指纹对得上也不认。
   * - `one` 带着另一件从前的名字：多半就是那一件挪过来的。
   * - 从前独一份的名字现在还在，认到的却是别的名字：原来那件多半还在、只是改了样子。
   * - 原地附近（它自己一半大小以内）还站着一件同名的，认到的却在别处。
   */
  const doubtful = (data, one) => (one.name !== data.name && (names.has(one.name) || (data.name !== '' && names.get(data.name) === 1 && still.has(data.name))))
    || (apart(data, one) > reach && [...now.values()].some((other) => other !== one && other.name === data.name && apart(data, other) <= Math.max(reach, Math.hypot(...data.box.size) / 2)));
  const form = before.get('model')?.form;
  const unmoved = Boolean(form) && form === after.get('model')?.form;
  /** 从它往上一路的原名（叫法里的 1、2 是这里编的号，不算名字）。 */
  const route = (parts, data) => {
    const up = [];
    for (let at = data; at; at = parts.get(at.up)) up.push(at.name);
    return JSON.stringify(up);
  };
  const found = [];
  for (const [id, data] of was) {
    const candidates = likeNow(data);
    const same = likeWas(data); // 从前和它一样的，含它自己
    const here = candidates.filter(([, one]) => apart(data, one) <= reach);
    const twins = same.filter(([other]) => other !== id);
    const q = now.get(id);
    let to = null;
    let rule = 0;
    let into = false;
    // 从前叠在同一处、一模一样的另一件叫着这个名字：多半是删了一件，后面的顺上来了，号不算数。
    const slid = q && q.name !== data.name && twins.some(([, one]) => one.name === q.name && apart(data, one) <= reach);
    const numbered = unmoved && !slid && (!q || apart(data, q) <= reach || (q.name === data.name
      && !candidates.some(([other, one]) => other !== id && apart(data, one) <= reach && route(now, one) === route(was, data))));
    if (numbered) {
      const holder = q ? `parts/${id}` : partOfNode(after, id);
      to = holder === null ? null : idOf(holder);
      into = !q;
    } else if (here.length === 1 && same.filter(([, one]) => apart(data, one) <= reach).length === 1) [to, rule] = [here[0][0], 1];
    else if (same.length === 1 && candidates.length === 1 && (candidates[0][1].name === data.name || here.length === 1)) [to, rule] = [candidates[0][0], 2];
    else if (inOrder && q && alike(data, q) && q.name === data.name && !twins.some(([, one]) => apart(q, one) <= reach)) [to, rule] = [id, 3];
    // 占着这个号的要是和从前别的哪一件一样，多半是那一件顺过来的。
    else if (inOrder && q && !alike(data, q) && q.name === data.name && twins.length === 0 && likeWas(q).every(([other]) => other === id)) [to, rule] = [id, 4];
    if (rule > 0 && to !== null && doubtful(data, now.get(to))) to = null;
    found.push({ id, data, to, rule, into });
  }
  // 两件从前的认到同一件新的：靠前的那条规则说了算，一样靠前就都说不准。
  const claims = new Map();
  for (const one of found) if (one.to !== null) claims.set(one.to, [...(claims.get(one.to) ?? []), one.rule]);
  for (const { id, data, to, rule, into } of found) {
    const rules = claims.get(to);
    // 按号认的几件可以归到同一件里（挪动让它们合在一起了）。
    const lost = to === null || rule > Math.min(...rules) || (rule > 0 && rules.filter((r) => r === rule).length > 1);
    out.set(`parts/${id}`, lost ? { to: null } : { to: `parts/${to}`, sure: to === id && (rule === 0 || (rule === 1 && now.get(to).name === data.name)), ...(into ? { into } : {}) });
  }
  return out;
}
