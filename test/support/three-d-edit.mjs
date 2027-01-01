// 改 .glb 那几条测试共用的：造带真几何的随机树、随机改、比两张「现在什么样」、把量点要的改动矩阵照零件表摆出来。
import { createHash } from 'node:crypto';
import { strayed } from '../../plugin/lib/three-d/build.mjs';
import { editsByPath, factsOf, put, sizeOf, tidy, unitsIn } from '../../plugin/lib/three-d/edit.mjs';
import { formOf } from '../../plugin/lib/three-d/parts.mjs';
import { readGlb } from '../../plugin/lib/three-d/glb.mjs';
import { builder, glb, random } from '../fixtures/three-d/make.mjs';
import { D } from './three-d-ruler.mjs';

export const hash = (data) => createHash('sha256').update(data).digest('hex');
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

/** 一份文件的字节 → { json, bin, table }。 */
export function opened(bytes) {
  const read = readGlb(bytes);
  if (read.problem) throw new Error(read.problem);
  return { json: read.json, bin: read.bin, table: factsOf(read.json, { src: hash(bytes).slice(0, 16), form: hash(formOf(read.json)), bin: read.bin, hash }) };
}
export const built = (made) => ({ bytes: glb(made.json, made.bin), ...opened(glb(made.json, made.bin)) });

/** 把描述场景的那段换掉，后面的块一字不动地接上。 */
export function rewritten(bytes, json) {
  const rest = bytes.subarray(20 + bytes.readUInt32LE(12));
  let text = Buffer.from(JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const head = Buffer.alloc(20);
  head.write('glTF');
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + text.length + rest.length, 8);
  head.writeUInt32LE(text.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  return Buffer.concat([head, text, rest]);
}

export const withEdit = (table, path, fields) => new Map(table).set(path, { ...table.get(path), ...fields });
export const editsIn = (table) => [...table].filter(([, data]) => data.move || data.rotate || data.scale !== undefined);

/** 量点的尺子要的：每一处改动的「最上面那个节点」和照接口稿那一行算的矩阵。中心照零件表认的原件外框。 */
export function rulerEdits(json, table) {
  const parent = new Map();
  (json.nodes ?? []).forEach((node, i) => { for (const child of node.children ?? []) parent.set(child, i); });
  const size = sizeOf(table.get('model'));
  return editsIn(table).map(([path, data]) => {
    const own = new Set(data.nodes);
    // 写进文件的是归整过的数，尺子照它量。
    return { top: path === 'model' ? null : data.nodes.find((i) => !own.has(parent.get(i))), D: D(tidy(data, size), data.box.center) };
  });
}

/** 25 片沿对角线排开、合起来就是整个模型的展示架：超过 24 片，外框合成一片记，合了再转和转了再合估出来的不一样。 */
export function rack() {
  const b = builder();
  const board = (n) => {
    const at = [n * 0.3, n * 0.2, n * 0.1], far = at.map((v) => v + 0.1);
    const corners = Array.from({ length: 24 }, (_, v) => ((v / 3 >> v % 3) & 1 ? far : at)[v % 3]);
    return b.mesh([{ attributes: { POSITION: b.accessor(new Float32Array(corners), 5126, 'VEC3', { min: at.map(Math.fround), max: far.map(Math.fround) }) }, indices: b.accessor(new Uint16Array([0, 1, 2, 5, 6, 7]), 5123, 'SCALAR') }]);
  };
  b.roots(...Array.from({ length: 25 }, (_, n) => b.node({ mesh: board(n) })));
  return b.finish();
}

const NAMES = ['', '', 'Chair', 'Chair', 'leg', 'Scene', 'RootNode', 'Sketchfab_model', 'mesh_0', 'lamp', 'two words'];

/** 随机造一棵带真几何的树。→ { json, bin }。 */
export function editable(seed) {
  const r = random(seed);
  const b = builder();
  const between = (low, high) => low + r.next() * (high - low);
  const floats = (n, low, high) => Array.from({ length: n }, () => Math.fround(between(low, high)));
  const used = new Set();
  const pictured = r.chance(0.35);
  if (pictured) Object.assign(b.json, { images: [{ bufferView: b.view(PNG), mimeType: 'image/png' }], textures: [{ source: 0 }] });
  const variants = r.chance(0.08);
  const count = 1 + r.int(3);
  for (let m = 0; m < count; m += 1) {
    const pbr = {
      ...(r.chance(0.6) ? { baseColorFactor: [...floats(3, 0, 1), r.chance(0.2) ? 0.5 : 1] } : {}),
      ...(r.chance(0.4) ? { roughnessFactor: 0.5 } : {}), ...(r.chance(0.3) ? { metallicFactor: 0.25 } : {}),
      ...(pictured && r.chance(0.6) ? { baseColorTexture: { index: 0 } } : {}),
    };
    const material = { name: r.pick(['', 'wood', 'cloth']), ...(Object.keys(pbr).length ? { pbrMetallicRoughness: pbr } : {}) };
    if (r.chance(0.12)) material.alphaMode = r.pick(['MASK', 'BLEND']);
    if (r.chance(0.07)) { material.extensions = { KHR_materials_pbrSpecularGlossiness: { diffuseFactor: [1, 0, 0, 1] } }; used.add('KHR_materials_pbrSpecularGlossiness'); }
    b.json.materials.push(material);
  }
  const primitive = () => {
    // 不对称的八个点：绕错中心、乘错节点都量得出来。
    const at = floats(3, -1, 1);
    const points = new Float32Array(24).map((_, n) => at[n % 3] + Math.fround(between(-0.6, 0.6)));
    const axis = (k) => [0, 1, 2, 3, 4, 5, 6, 7].map((v) => points[v * 3 + k]);
    const position = b.accessor(points, 5126, 'VEC3', { min: [0, 1, 2].map((k) => Math.min(...axis(k))), max: [0, 1, 2].map((k) => Math.max(...axis(k))) });
    const out = { attributes: { POSITION: position }, indices: b.accessor(new Uint16Array([0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 4, 6]), 5123, 'SCALAR') };
    // 有花纹图的要有贴图坐标：不然原件就过不了官方校验器，放回多报的和原来就错的分不开。
    if (pictured) out.attributes.TEXCOORD_0 = b.accessor(new Float32Array(16).map((_, n) => (n % 3) / 2), 5126, 'VEC2');
    if (r.chance(0.12)) {
      const size = r.chance(0.4) ? 4 : 3;
      out.attributes.COLOR_0 = b.accessor(new Float32Array(floats(8 * size, 0, 1)), 5126, `VEC${size}`);
    }
    if (r.chance(0.85)) out.material = r.int(count);
    if (variants && out.material !== undefined) out.extensions = { KHR_materials_variants: { mappings: [{ material: r.int(count), variants: [0] }] } };
    return out;
  };
  const meshes = Array.from({ length: 1 + r.int(4) }, () => b.mesh(Array.from({ length: r.chance(0.7) ? 1 : 2 + r.int(2) }, primitive), r.pick(NAMES)));
  if (variants) { b.json.extensions = { KHR_materials_variants: { variants: [{ name: 'other' }] } }; used.add('KHR_materials_variants'); }
  const quaternion = () => {
    const q = [between(-1, 1), between(-1, 1), between(-1, 1), between(-1, 1)];
    const n = Math.hypot(...q);
    return q.map((v) => v / n);
  };
  const skew = r.chance(0.25);
  const placed = () => {
    if (r.chance(0.35)) return {};
    const s = between(0.4, 2);
    const scale = skew && r.chance(0.4) ? [s, s * between(0.4, 1.4), s * 1.7] : [s, s, s];
    const fields = { translation: [between(-3, 3), between(-1, 1), between(-3, 3)], rotation: r.chance(0.6) ? quaternion() : [0, 0, 0, 1], scale };
    if (!r.chance(0.2)) return fields;
    const [x, y, z, w] = fields.rotation;
    const [sx, sy, sz] = scale;
    return { matrix: [
      (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
      2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
      2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
      ...fields.translation, 1,
    ] };
  };
  const mesh = () => r.pick(meshes);
  const grow = (depth) => {
    const kids = [];
    const wants = depth > 3 ? 0 : r.pick([0, 0, 0, 1, 2, 2, 3]);
    for (let n = 0; n < wants && b.json.nodes.length < 14; n += 1) kids.push(grow(depth + 1));
    const name = r.pick(NAMES);
    return b.node({ ...(name ? { name } : {}), ...placed(), ...(kids.length === 0 || r.chance(0.4) ? { mesh: mesh() } : {}) }, kids);
  };
  const roots = Array.from({ length: r.pick([1, 1, 2, 3]) }, () => grow(0));
  const joints = [];
  if (r.chance(0.18)) { // 一副两根骨头的架子和挂在旁边的带蒙皮网格
    const tip = b.node({ name: 'tip', translation: [0, 1, 0] }, r.chance(0.3) ? [b.node({ name: 'held', mesh: mesh() })] : []);
    const hip = b.node({ name: 'hip', translation: [0, between(-1, 1), 0] }, [tip]);
    joints.push(hip, tip);
    const list = new Float32Array(32);
    const which = new Uint8Array(32);
    for (let v = 0; v < 8; v += 1) { const w = r.next(); list.set([w, 1 - w, 0, 0], v * 4); which.set([0, 1, 0, 0], v * 4); }
    const body = primitive();
    body.attributes.JOINTS_0 = b.accessor(which, 5121, 'VEC4');
    body.attributes.WEIGHTS_0 = b.accessor(list, 5126, 'VEC4');
    b.json.skins = [{ joints }];
    const figure = b.node({ name: 'figure', ...placed() }, [b.node({ name: 'armature', ...placed() }, [hip]), b.node({ name: 'body', mesh: b.mesh([body]), skin: 0 })]);
    if (r.chance(0.5)) roots.push(figure);
    else b.json.nodes[roots[0]].children = [...(b.json.nodes[roots[0]].children ?? []), figure];
  }
  b.roots(...roots);
  if (r.chance(0.3)) b.json.scenes[0].name = r.pick(['Scene', 'Room']);
  if (r.chance(0.25)) {
    const channels = [], samplers = [];
    const times = b.accessor(new Float32Array([0, 0.5, 1]), 5126, 'SCALAR', { min: [0], max: [1] });
    b.json.nodes.forEach((node, i) => {
      if (node.matrix || !r.chance(0.2)) return;
      const path = r.pick(['translation', 'rotation']);
      const values = path === 'translation' ? floats(9, -1, 1) : [...quaternion(), ...quaternion(), ...quaternion()];
      channels.push({ sampler: samplers.length, target: { node: i, path } });
      samplers.push({ input: times, output: b.accessor(new Float32Array(values), 5126, path === 'translation' ? 'VEC3' : 'VEC4') });
    });
    if (channels.length) b.json.animations = [{ channels, samplers }];
  }
  b.json.nodes.forEach((node) => {
    if (node.mesh === undefined || node.skin !== undefined || !r.chance(0.06)) return;
    node.extensions = { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: b.accessor(new Float32Array([0, 0, 0, 3, 0, 0, 6, 1, 0]), 5126, 'VEC3') } } };
    used.add('EXT_mesh_gpu_instancing');
  });
  if (r.chance(0.08)) { // 一份料的粗糙度由指针动画管着
    const time = b.accessor(new Float32Array([0, 1]), 5126, 'SCALAR', { min: [0], max: [1] });
    const channel = { sampler: 0, target: { path: 'pointer', extensions: { KHR_animation_pointer: { pointer: `/materials/${r.int(count)}/pbrMetallicRoughness/roughnessFactor` } } } };
    b.json.animations = [...(b.json.animations ?? []), { channels: [channel], samplers: [{ input: time, output: b.accessor(new Float32Array([0.2, 0.8]), 5126, 'SCALAR') }] }];
    used.add('KHR_animation_pointer');
  }
  if (used.size) b.json.extensionsUsed = [...used];
  return b.finish();
}

const hex = (r) => `#${r.int(2 ** 24).toString(16).padStart(6, '0')}`;

/** 随机改几样。 */
export function scramble(table, r, span = 2) {
  let out = table;
  const paths = [...table.keys()];
  for (let n = 1 + r.int(5); n > 0; n -= 1) {
    const path = r.chance(0.12) ? 'model' : r.pick(paths);
    const data = out.get(path);
    const k = r.next();
    // 偶尔给写不出字节的零头、合起来等于没转的角度：考「表里有改动，文件就一定变了」。
    if (r.chance(0.08)) out = withEdit(out, path, r.pick([{ scale: 1.0000005 }, { move: [1e-9, 0, 0] }, { rotate: [180, 180, 180] }, { rotate: [0, 1e-5, 0] }]));
    else if (k < 0.25) out = withEdit(out, path, { move: [0, 1, 2].map(() => (r.next() - 0.5) * span) });
    else if (k < 0.4) out = withEdit(out, path, { rotate: r.chance(0.3) ? [0, 90, 0] : [0, 1, 2].map(() => r.int(360) - 180) });
    else if (k < 0.52) out = withEdit(out, path, { scale: 0.3 + r.next() * 2 });
    else if (data.looks?.length) {
      const look = r.int(data.looks.length);
      if (data.looks[look].fixed) continue;
      const paint = { ...data.paint?.[look] };
      if (r.chance(0.8)) paint.color = hex(r);
      if (r.chance(0.3)) paint.rough = r.pick([0, 0.25, 1]);
      if (r.chance(0.2)) paint.metal = r.pick([0, 0.5, 1]);
      if (data.looks[look].pic && !data.looks[look].keep && r.chance(0.5)) paint.plain = true;
      if (Object.keys(paint).length) out = withEdit(out, path, { paint: { ...data.paint, [look]: paint } });
    }
  }
  return out;
}

/** 放回；放不回的那一件把挪的几样去掉再来。→ { json, table, refused: [{ why, path }] }。 */
export function putting(json, table) {
  let now = table;
  const refused = [];
  for (;;) {
    try {
      return { json: put(json, now), table: now, refused };
    } catch (error) {
      if (!error.why || !error.path) throw error;
      refused.push({ why: error.why, path: error.path });
      const { move, rotate, scale, ...rest } = now.get(error.path);
      if (move === undefined && rotate === undefined && scale === undefined) throw error; // 拿掉挪的几样也没用的，照实抛
      now = new Map(now).set(error.path, rest);
    }
  }
}

/** 放回的那份在结构上还站得住、没动的东西没动 → 哪儿不对。只看两份描述。和模块收表前对账用的是同一个。 */
export function unsound(before, after) {
  const out = [strayed(before, after)].filter(Boolean);
  if (/[:,[]null[,}\]]/.test(JSON.stringify(after)) && !/[:,[]null[,}\]]/.test(JSON.stringify(before))) out.push('写出了 null');
  return out;
}

/** 键排好序的文字：记录里存过一遍的（-0 成 0、没有的项没了）和刚认出来的算一样。 */
const canon = (value) => JSON.stringify(value, (key, one) => (one && typeof one === 'object' && !Array.isArray(one) ? Object.fromEntries(Object.keys(one).sort().map((k) => [k, one[k]])) : one));
const close = (a, b, slack) => a.length === b.length && a.every((v, k) => Math.abs(v - b[k]) <= slack);
const largest = (list) => Math.max(1, ...list.map(Math.abs));

/**
 * 两张「现在什么样」说不说的是一回事 → 对不上的几处 { path, what, a, b }。外框的数两边都只留 6 位有效数字，差在末位的算一样。
 * `loose`：形状指纹不比的那几件（{@link aboveEdits}）。`merged`：自己合过片的和它们上面的（{@link mergedIn}），框是估的，包得住就行。
 */
function differences(a, b, { loose = new Set(), merged = new Set() } = {}) {
  const out = [];
  for (const path of new Set([...a.keys(), ...b.keys()])) if (!a.has(path) || !b.has(path)) return [{ path, what: '件号', a: a.has(path), b: b.has(path) }];
  const diag = Math.hypot(...a.get('model').box.size) || 1;
  for (const [path, x] of a) {
    const y = b.get(path);
    const say = (what, left, right) => out.push({ path, what, a: left, b: right });
    for (const key of ['name', 'up', 'at', 'bone', 'tris', 'count', 'lacks', 'nodes', 'finish', 'looks', 'skinned', 'carrier']) {
      if (canon(x[key]) !== canon(y[key])) say(key, x[key], y[key]);
    }
    if (!loose.has(path) && x.shape !== y.shape) say('shape', x.shape, y.shape);
    const slack = 2e-5 * Math.max(diag, largest(x.box.center), largest(x.box.size));
    if (merged.has(path)) {
      // 整个模型的框两边都照模型坐标，真的包得住；一件的大小照它自己的轴量，逐轴不小就行。
      const over = (k) => (path === 'model' ? Math.abs(x.box.center[k] - y.box.center[k]) * 2 : 0);
      if ([0, 1, 2].some((k) => !(x.box.size[k] + slack >= y.box.size[k] + over(k)))) say('box 包不住', x.box, y.box);
    } else for (const key of ['center', 'size']) {
      if (!close(x.box[key], y.box[key], 2e-5 * Math.max(diag, largest(x.box[key])))) say(`box.${key}`, x.box[key], y.box[key]);
    }
    if (Boolean(x.stand) !== Boolean(y.stand) || (x.stand && !close(x.stand, y.stand, 2e-6 * largest(x.stand)))) say('stand', x.stand, y.stand);
    const pieces = (own) => (own ?? []).map((one) => one.shape).join();
    if (merged.has(path) && loose.has(path)) continue; // 合成一片的形状里带着各片的摆法，跟着只到舍入以内
    if (pieces(x.own) !== pieces(y.own)) say('own', pieces(x.own), pieces(y.own));
    else (x.own ?? []).forEach((one, k) => {
      const r = (piece) => piece.r || [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
      if (!close(r(one), r(y.own[k]), 2e-6 * largest(r(one)))) say(`own[${k}].r`, one.r, y.own[k].r);
      if (!close(one.box ?? [], y.own[k].box ?? [], 2e-6 * largest(one.box ?? []))) say(`own[${k}].box`, one.box, y.own[k].box);
    });
  }
  return out;
}

/** 底下有件被挪过的那几件（含整个模型）：两边算形状指纹的输入只到舍入以内。 */
export function aboveEdits(table) {
  const out = new Set();
  for (const [path, edits] of editsByPath(table)) {
    if (!edits.move && !edits.rotate && edits.scale === undefined) continue;
    const data = table.get(path);
    if (path === 'model') {
      // 整个模型没有自己的节点时，认形状是照场景量的，整个挪过的那次会认出别的指纹；nowOf 照旧（整个挪不算改了形状）。
      if (!data.stand) out.add('model');
      continue;
    }
    let up = data.up;
    while (up !== null) { out.add(`parts/${up}`); up = table.get(`parts/${up}`).up; }
    out.add('model');
  }
  return out;
}

/** 自己超过 24 片、合成一片记的几件，和它们上面的。 */
export function mergedIn(json) {
  const units = unitsIn(json), out = new Set();
  for (const [path, { unit }] of units) {
    if (unit.meshes.length <= 24) continue;
    for (let at = path; at !== null; at = units.get(at).upper) out.add(at);
  }
  return out;
}

/** 两张「现在什么样」对不上的几处，说成字。收一张表之前的对账不靠它（build.mjs 比的是源头）：它是随机和真文件上另一头的对照。 */
export const mismatched = (a, b, options) => differences(a, b, options)
  .map(({ path, what, a: left, b: right }) => `${path} ${what}：${JSON.stringify(left)} ≠ ${JSON.stringify(right)}`);

/** 节点照 `order`（原来的第 i 个排到第几）重新编号，哪儿指着节点都跟着改：原地改 `json`。 */
export function permuted(json, order) {
  const to = (i) => order[i], was = [...json.nodes];
  was.forEach((node, i) => { json.nodes[to(i)] = node; });
  for (const node of json.nodes) if (node.children) node.children = node.children.map(to);
  for (const scene of json.scenes) if (scene.nodes) scene.nodes = scene.nodes.map(to);
  for (const skin of json.skins ?? []) {
    skin.joints = skin.joints.map(to);
    if (skin.skeleton !== undefined) skin.skeleton = to(skin.skeleton);
  }
  for (const { channels } of json.animations ?? []) for (const { target } of channels) if (target.node !== undefined) target.node = to(target.node);
}
/** 每个节点重新编号：最后一个提到最前，没有一个留在原号上。 */
export const renumbered = (json) => permuted(json, json.nodes.map((_, i) => (i + 1) % json.nodes.length));
