#!/usr/bin/env node
// 改一份 .glb 里某几件的颜色、位置、大小：只改描述场景的那段文字，数据块原样搬过去，节点一个不增不减、次序不动，存回原处。
// 不装任何东西，要改别的可以照这份接着写。
//
//   node edit.mjs <文件.glb> color <零件> <#rrggbb>
//   node edit.mjs <文件.glb> move  <零件> <x> <y> <z>        按模型的坐标挪多少（y 朝上）
//   node edit.mjs <文件.glb> scale <零件> <倍数> [bottom]     绕那件的中心放大缩小；bottom 是底面不动
//
// <零件>：read 给的整行地址（一次一行）、parts/12 或 12；几件写编号、用逗号隔开。整个模型写 model。
// 给整行地址的，里面写的文件名、那一件的名字都要对得上手上这份，对不上不改。换上之前新的整份先读一遍，读不回来的不换。
import { accessSync, chmodSync, constants, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, resolve, sep } from 'node:path';
// 读地址、比名字、打印时叫它什么都和插件同一份。照着这份另写脚本、挪到别处的，把这几行改成插件里的绝对路径。
import { threeDPlaces } from '../../../lib/formats/three-d-places.mjs';
import { readAt } from '../../../lib/place.mjs';
import { readGlb } from '../../../lib/three-d/glb.mjs';
import { labelsOf, partOfNode, tableOf } from '../../../lib/three-d/parts.mjs';

const USAGE = `node edit.mjs <文件.glb> color <零件> <#rrggbb>
node edit.mjs <文件.glb> move  <零件> <x> <y> <z>        按模型的坐标挪多少（y 朝上）
node edit.mjs <文件.glb> scale <零件> <倍数> [bottom]     绕那件的中心放大缩小；bottom 是底面不动
<零件>：read 给的整行地址（一次一行）、parts/12 或 12；几件写编号、用逗号隔开。整个模型写 model。`;

const fail = (message) => {
  console.error(message);
  process.exit(1);
};
const [file, what, which, ...values] = process.argv.slice(2);
if (!file || !['color', 'move', 'scale'].includes(what) || !which) fail(USAGE);

// ---- 拆开 ----

const bytes = readFileSync(file);
if (bytes.length < 20 || bytes.toString('latin1', 0, 4) !== 'glTF' || bytes.readUInt32LE(16) !== 0x4e4f534a) fail('不是 .glb');
const length = bytes.readUInt32LE(12);
const json = JSON.parse(bytes.toString('utf8', 20, 20 + length));
/** 描述后面的全部字节（数据块），一个不动。 */
const rest = bytes.subarray(20 + length);
const nodes = json.nodes ?? [];
// 改之前认好：同名的几件叫法里带着第几个。零件多到不列表的，退回节点自己的名字。
const table = tableOf(json, { src: '' }), labels = labelsOf(table);
/** 树的样子：节点一个不增不减、次序不动。改之前记一份，换上之前拿新读出来的比。 */
const treeOf = (one) => JSON.stringify([one.scene, (one.scenes ?? []).map((scene) => scene.nodes), (one.nodes ?? []).map((node) => [node.name, node.children ?? [], node.skin])]);
const tree = treeOf(json);

/** 整行地址 → 'model' 或 'parts/<节点号>'；文件名、名字对不上的停。 */
function addressed(line) {
  // 地址里的文件名可能带着几层目录：手上这份路径的哪一截尾巴都算。
  const names = [resolve(file), realpathSync(file)].flatMap((path) => path.split(sep).map((_, n, steps) => steps.slice(n).join('/')));
  const read = readAt(line, [...new Set(names)]);
  if (read.thread) fail('批注编号这里认不得：先用 artifact_threads 读出那一行地址');
  if (read.short !== undefined) fail(read.other ? `地址说的是「${read.other}」，手上这份是「${basename(file)}」：对不上，没改` : `认不得这一处：${line}`);
  try {
    return threeDPlaces.readPlace([read], table).location.part;
  } catch (error) {
    return fail(`${error.message}：没改`);
  }
}

const named = /[#@]|^\s*t-/.test(which) ? addressed(which) : which;
const whole = named === 'model';
const roots = json.scenes?.[json.scene ?? 0]?.nodes ?? [];
const numbers = whole ? roots : named.split(',').map((one) => {
  const found = /^\s*(?:parts\/)?(\d+)\s*$/.exec(one);
  if (!found || !nodes[found[1]]) fail(`没有这一件：${one}`);
  return Number(found[1]);
});

/** 一件连着它底下的全部节点。 */
const under = (n) => [n, ...(nodes[n].children ?? []).flatMap(under)];
const parent = new Map(nodes.flatMap((node, n) => (node.children ?? []).map((child) => [child, n])));
const above = (n) => (parent.has(n) ? [parent.get(n), ...above(parent.get(n))] : []);
// 同时给了一件和它里面的一件：只改外面那件，不改两遍。
const targets = [...new Set(numbers)].filter((n) => !above(n).some((up) => numbers.includes(up)));
const inside = new Set(targets.flatMap(under));
const called = (n) => labels.get(partOfNode(table, n))?.path ?? nodes[n].name ?? json.meshes?.[nodes[n].mesh]?.name ?? '（没名字）';
if (targets.length === 0) fail('场景里没有东西');

/** 放进 32 位的数；成了无穷大的（写进描述里会变成 null）在算出来这一步停。 */
function single(value) {
  const made = Math.fround(value);
  if (!Number.isFinite(made)) fail('算出来的数太大，放不进文件：没改');
  return made;
}

// ---- 换颜色 ----

function color(hex) {
  const found = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  if (!found) fail('颜色写成 #rrggbb');
  // 文件里记的是线性的数。
  const linear = [0, 2, 4].map((at) => parseInt(found[1].slice(at, at + 2), 16) / 255).map((v) => single(v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const meshes = (json.meshes ??= []), materials = (json.materials ??= []);
  const mine = [...inside].filter((n) => nodes[n].mesh !== undefined);
  if (mine.length === 0) fail('这一件里没有带面的东西');

  // 别的件也在用的网格先复制一份给这一件：两把一样的椅子常常是同一个网格。新的接在最后，原来的次序不动。
  const outside = new Set(nodes.flatMap((node, n) => (node.mesh !== undefined && !inside.has(n) ? [node.mesh] : [])));
  const copies = new Map();
  for (const n of mine) {
    const from = nodes[n].mesh;
    if (!outside.has(from)) continue;
    if (!copies.has(from)) copies.set(from, meshes.push(structuredClone(meshes[from])) - 1);
    nodes[n].mesh = copies.get(from);
  }
  // 材质同理。
  const own = new Set(mine.map((n) => nodes[n].mesh));
  const shared = new Set(meshes.flatMap((mesh, m) => (own.has(m) ? [] : mesh.primitives.map((one) => one.material))));
  const made = new Map();
  const painted = new Set();
  const notes = new Set();
  for (const m of own) {
    for (const primitive of meshes[m].primitives) {
      const from = primitive.material;
      if (from === undefined || shared.has(from)) {
        if (!made.has(from)) made.set(from, materials.push(from === undefined ? {} : structuredClone(materials[from])) - 1);
        primitive.material = made.get(from);
      }
      if (primitive.attributes.COLOR_0 !== undefined) notes.add('顶点自带颜色，会乘在新颜色上');
      painted.add(primitive.material);
    }
  }
  for (const m of painted) {
    const material = materials[m];
    const gloss = material.extensions?.KHR_materials_pbrSpecularGlossiness;
    const holder = gloss ?? (material.pbrMetallicRoughness ??= {});
    const key = gloss ? 'diffuseFactor' : 'baseColorFactor';
    holder[key] = [...linear, holder[key]?.[3] ?? 1];
    if (holder.baseColorTexture ?? holder.diffuseTexture) notes.add('带贴图，新颜色是乘在贴图上的，不会是纯色');
  }
  return [`颜色换成 #${found[1].toLowerCase()}`, ...notes];
}

// ---- 挪、放大缩小 ----

/** 节点自己的变换，列优先 4×4。 */
function local({ matrix, translation = [0, 0, 0], rotation = [0, 0, 0, 1], scale = [1, 1, 1] }) {
  if (matrix) return matrix;
  const [x, y, z, w] = rotation, [sx, sy, sz] = scale;
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    ...translation, 1,
  ];
}
const times = (a, b) => Array.from({ length: 16 }, (_, i) => [0, 1, 2, 3].reduce((sum, k) => sum + a[k * 4 + (i % 4)] * b[Math.floor(i / 4) * 4 + k], 0));
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const world = (n) => (parent.has(n) ? times(world(parent.get(n)), local(nodes[n])) : local(nodes[n]));
const outerOf = (n) => (parent.has(n) ? world(parent.get(n)) : IDENTITY);

/** 模型坐标里的一个方向 → 上一层坐标里的。 */
function inward(m, v) {
  const [a, b, c, , d, e, f, , g, h, i] = m;
  const det = a * (e * i - f * h) - d * (b * i - c * h) + g * (b * f - c * e);
  if (!(Math.abs(det) > 1e-12)) fail('上一层被压扁了（缩放是 0），挪不了');
  return [
    ((e * i - h * f) * v[0] + (g * f - d * i) * v[1] + (d * h - g * e) * v[2]) / det,
    ((h * c - b * i) * v[0] + (a * i - g * c) * v[1] + (g * b - a * h) * v[2]) / det,
    ((b * f - e * c) * v[0] + (d * c - a * f) * v[1] + (a * e - d * b) * v[2]) / det,
  ];
}

/** 这一件在模型坐标里的外框（照访问器上写的 min、max）。 */
function boxOf(n) {
  // 只有灯、相机的那一支没有外框：合整个模型时不算它。
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (const one of under(n)) {
    if (nodes[one].mesh === undefined) continue;
    const m = world(one);
    for (const { attributes } of json.meshes[nodes[one].mesh].primitives) {
      const { min, max } = json.accessors[attributes.POSITION] ?? {};
      if (!min || !max) continue;
      for (let corner = 0; corner < 8; corner += 1) {
        const p = [0, 1, 2].map((k) => ((corner >> k) & 1 ? max[k] : min[k]));
        for (let k = 0; k < 3; k += 1) {
          const at = m[k] * p[0] + m[4 + k] * p[1] + m[8 + k] * p[2] + m[12 + k];
          low[k] = Math.min(low[k], at);
          high[k] = Math.max(high[k], at);
        }
      }
    }
  }
  if (!(low[0] <= high[0]) && !whole) fail('这一件里没有带面的东西');
  return { low, high };
}

const at = (node) => (node.matrix ? node.matrix.slice(12, 15) : node.translation ?? [0, 0, 0]);
function place(node, to) {
  if (node.matrix) node.matrix.splice(12, 3, ...to.map(single));
  else node.translation = to.map(single);
}
/** 节点动了不起作用的两种：连着骨骼的跟着骨头走；动画在改的那一项以动画为准。 */
function movable(n, paths) {
  if (under(n).some((one) => nodes[one].skin !== undefined)) fail(`「${called(n)}」连着骨骼，改节点不起作用`);
  const driven = (json.animations ?? []).flatMap(({ name, channels }, i) => (channels.some((c) => c.target.node === n && paths.includes(c.target.path)) ? [name ?? `第${i + 1}段`] : []));
  if (driven.length > 0) fail(`「${called(n)}」的位置或大小被动画占着（${driven.join('、')}），改节点播起来看不出来`);
}

function move(delta) {
  if (delta.length !== 3 || !delta.every(Number.isFinite)) fail('挪多少写三个数：x y z');
  for (const n of targets) {
    movable(n, ['translation']);
    const by = inward(outerOf(n), delta);
    place(nodes[n], at(nodes[n]).map((v, k) => v + by[k]));
  }
  return [`挪了 ${delta.join(' ')}`];
}

function scale([k, how]) {
  const by = Number(k);
  if (!(by > 0) || (how !== undefined && how !== 'bottom')) fail('倍数写一个大于 0 的数，后面可以加 bottom');
  for (const n of targets) {
    movable(n, ['scale', ...(by === 1 ? [] : ['translation'])]);
  }
  // 几件各绕各的中心；整个模型是合起来一个中心，各部分之间的摆法才不变。
  const all = whole ? targets.map(boxOf) : null;
  for (const n of targets) {
    const node = nodes[n], outer = outerOf(n);
    const { low, high } = whole ? { low: [0, 1, 2].map((i) => Math.min(...all.map((one) => one.low[i]))), high: [0, 1, 2].map((i) => Math.max(...all.map((one) => one.high[i]))) } : boxOf(n);
    const still = [0, 1, 2].map((i) => (how === 'bottom' && i === 1 ? low[i] : (low[i] + high[i]) / 2));
    const pivot = inward(outer, still.map((v, i) => v - outer[12 + i]));
    // 放大以后把那一点挪回原地。
    place(node, at(node).map((v, i) => pivot[i] + by * (v - pivot[i])));
    if (node.matrix) for (const i of [0, 1, 2, 4, 5, 6, 8, 9, 10]) node.matrix[i] = single(node.matrix[i] * by);
    else node.scale = (node.scale ?? [1, 1, 1]).map((v) => single(v * by));
  }
  return [`${how === 'bottom' ? '底面不动' : '绕中心'}缩放到 ${by} 倍`];
}

const said = what === 'color' ? color(values[0]) : what === 'move' ? move(values.map(Number)) : scale(values);

// ---- 装回去 ----

const text = Buffer.from(JSON.stringify(json));
const padded = Buffer.alloc(Math.ceil(text.length / 4) * 4, 0x20);
text.copy(padded);
const head = Buffer.from(bytes.subarray(0, 20));
head.writeUInt32LE(20 + padded.length + rest.length, 8);
head.writeUInt32LE(padded.length, 12);
const next = Buffer.concat([head, padded, rest]);
// 先照插件读文件的办法读一遍这份新的：读不回来、节点变了的不换上。
const checked = readGlb(next);
if (checked.problem) fail(`改完这份读不回来（${checked.problem}）：没换，原件没动`);
try {
  tableOf(checked.json, { src: '' });
} catch (error) {
  fail(`改完这份读不回来（${error.message}）：没换，原件没动`);
}
if (treeOf(checked.json) !== tree) fail('改完节点的个数或次序变了：没换，原件没动');
// 整份写好再改名换上：看着这个文件的人不会读到写了一半的。
const temp = `${file}.${process.pid}.tmp`;
writeFileSync(temp, next);
// 从读到换上之间别处存过的，换上就把那一次盖掉了。换之前只看这一眼，不加锁。
let now;
try {
  now = readFileSync(file);
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
if (!now?.equals(bytes)) {
  unlinkSync(temp);
  fail('这份文件刚被别处改过，没换上，重跑一遍');
}
// 换上去的那份带着原文件的权限；原文件不可写的（只读、访达里锁住的）不换。和插件写回同一条规矩。
try {
  accessSync(file, constants.W_OK);
} catch (error) {
  unlinkSync(temp);
  if (!['EACCES', 'EPERM'].includes(error.code)) throw error;
  fail('这个文件是只读的');
}
chmodSync(temp, statSync(file).mode & 0o777);
renameSync(temp, file);
console.log(`${whole ? '整个模型' : targets.map((n) => `parts/${n}「${called(n)}」`).join('、')}：${said.join('；')}`);
