// 读 .glb 里的几何、材质、贴图、动画；停在某一秒，摊成一批「要画的东西」（世界坐标里的顶点）。
// 节点号就是文件里的第几个（和 ../parts.mjs 认件用的同一个号）。文件先过 ../glb.mjs 的查，这里再挡它不查的那几样。
import { readGlb } from '../glb.mjs';
import { lacking } from '../parts.mjs';
import { DRAW_MOST, unpackedSize } from '../size.mjs';
import { compose, det3, IDENTITY, multiply, normalMatrix } from './math.mjs';
import { decode, sizeWithin } from './texture.mjs';

/** 贴图长边最多多少点：画面只有一千来点宽，再大也看不出。 */
export const TEXTURE_SIDE = 1024;
/** 全部贴图（含缩小层）合计最多占多少字节。超了整批再砍一半边长。内存看贴图张数，不看文件大小。 */
export const TEXTURE_BYTES = 400e6;
const SMALLEST_SIDE = 256;
/** 要摆的顶点最多多少个（一份摆多处的按处数算）。400 万个画得出，常驻峰值约 1,390 MB；500 万个超过进程的内存上限。 */
const MOST_VERTICES = 4_000_000;
/** 文件里声明的数最多多少个。没指着数据块的访问器是一片零，写多大读库就开多大，文件本身可以很小。 */
const MOST_VALUES = 150_000_000;
const WIDTH = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };

export class Unfit extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
const bad = (message) => new Unfit('bad_file', message);
const large = () => new Unfit('too_large', '这个模型太大');

async function reader(extensions) {
  const [{ NodeIO }, { ALL_EXTENSIONS }] = await Promise.all([import('@gltf-transform/core'), import('@gltf-transform/extensions')]);
  const needs = {};
  // 解压几何的两个解码器各有几百 KB，文件用到才建。
  if (extensions.has('KHR_draco_mesh_compression')) needs['draco3d.decoder'] = await (await import('draco3dgltf')).default.createDecoderModule();
  if (extensions.has('EXT_meshopt_compression')) needs['meshopt.decoder'] = (await import('meshoptimizer')).MeshoptDecoder;
  return new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies(needs).setLogger({ debug() {}, info() {}, warn() {}, error() {} });
}

/** 访问器 → 浮点数组（归一化整数按规范换算；稀疏的读进来时已经摊开）。 */
function floats(accessor) {
  if (!accessor) return null;
  const array = accessor.getArray();
  if (array instanceof Float32Array) return array;
  const out = Float32Array.from(array);
  if (accessor.getNormalized()) {
    const k = array instanceof Int8Array ? 127 : array instanceof Uint8Array ? 255 : array instanceof Int16Array ? 32767 : 65535;
    for (let i = 0; i < out.length; i++) out[i] = Math.max(out[i] / k, -1);
  }
  return out;
}

/** 三种三角形画法都摊成一个三个一组的编号表；点和线不画。 */
function trianglesOf(prim, count) {
  const source = prim.getIndices()?.getArray() ?? Uint32Array.from({ length: count }, (_, i) => i);
  for (let i = 0; i < source.length; i++) if (!(source[i] < count)) throw bad('网格里指着不存在的顶点');
  const mode = prim.getMode();
  if (mode === 4) return source.length % 3 ? source.subarray(0, source.length - (source.length % 3)) : source;
  if (mode !== 5 && mode !== 6) return new Uint32Array(0);
  const out = new Uint32Array(Math.max(0, source.length - 2) * 3);
  for (let i = 0; i + 2 < source.length; i++) {
    out.set(mode === 6 ? [source[0], source[i + 1], source[i + 2]] : i % 2 ? [source[i + 1], source[i], source[i + 2]] : [source[i], source[i + 1], source[i + 2]], i * 3);
  }
  return out;
}

/** 材质上要用的几张贴图各是哪一张：[槽名, 贴图, 取样信息, 是不是颜色]。 */
function slotsOf(material) {
  const velvet = material.getExtension('KHR_materials_sheen');
  return [
    ['map', material.getBaseColorTexture(), material.getBaseColorTextureInfo(), true],
    ['mr', material.getMetallicRoughnessTexture(), material.getMetallicRoughnessTextureInfo(), false],
    ['normal', material.getNormalTexture(), material.getNormalTextureInfo(), false],
    ['ao', material.getOcclusionTexture(), material.getOcclusionTextureInfo(), false],
    ['glow', material.getEmissiveTexture(), material.getEmissiveTextureInfo(), true],
    ['sheenMap', velvet?.getSheenColorTexture(), velvet?.getSheenColorTextureInfo(), true],
    ['sheenRoughMap', velvet?.getSheenRoughnessTexture(), velvet?.getSheenRoughnessTextureInfo(), false],
  ].filter(([, texture]) => texture);
}

/** 后台画图画哪几样贴图（和 slotsOf 同一批，名字是文件里写的）。 */
const DRAWN = new Set(['baseColorTexture', 'metallicRoughnessTexture', 'normalTexture', 'occlusionTexture', 'emissiveTexture', 'sheenColorTexture', 'sheenRoughnessTexture']);

/** 这批贴图（../size.mjs 给的）收到多长的边，解成原色以后合计才不超。 */
function sideFor(used, most) {
  if (used.some((one) => !one.w)) throw bad('有一张贴图读不出来');
  for (let side = TEXTURE_SIDE; side >= SMALLEST_SIDE; side >>= 1) {
    let total = 0;
    for (const one of used) {
      const [w, h] = sizeWithin([one.w, one.h], side);
      total += (w * h * 4 * 4) / 3; // 缩小层加起来是原图的三分之一
    }
    if (total <= most) return side;
  }
  throw large();
}

function surface(material, textures, side, order) {
  if (!material) return { base: [1, 1, 1, 1], metal: 1, rough: 1, emissive: [0, 0, 0], f0: [0.04, 0.04, 0.04], f90: 1, mode: 'OPAQUE', cutoff: 0.5, double: false, transmission: 0, pending: [] };
  const extension = (name) => material.getExtension(name);
  const ior = extension('KHR_materials_ior')?.getIOR() ?? 1.5, specular = extension('KHR_materials_specular'), k = ((ior - 1) / (ior + 1)) ** 2;
  const strength = extension('KHR_materials_emissive_strength')?.getEmissiveStrength() ?? 1, velvet = extension('KHR_materials_sheen');
  const out = {
    base: material.getBaseColorFactor(), metal: material.getMetallicFactor(), rough: material.getRoughnessFactor(),
    normalScale: material.getNormalScale(), aoStrength: material.getOcclusionStrength(),
    emissive: material.getEmissiveFactor().map((v) => v * strength),
    f0: (specular?.getSpecularColorFactor() ?? [1, 1, 1]).map((v) => Math.min(k * v, 1) * (specular?.getSpecularFactor() ?? 1)), f90: specular?.getSpecularFactor() ?? 1,
    unlit: Boolean(extension('KHR_materials_unlit')), mode: material.getAlphaMode(), cutoff: material.getAlphaCutoff(), double: material.getDoubleSided(),
    transmission: extension('KHR_materials_transmission')?.getTransmissionFactor() ?? 0,
    sheen: velvet ? { color: velvet.getSheenColorFactor(), rough: velvet.getSheenRoughnessFactor() } : null,
    pending: [],
  };
  for (const [name, texture, info, color] of slotsOf(material)) {
    const key = `${order.get(texture)}:${color}`;
    if (!textures.has(key)) textures.set(key, { texture, color, side });
    const move = info.getExtension('KHR_texture_transform');
    const [ox, oy] = move?.getOffset() ?? [0, 0], [sx, sy] = move?.getScale() ?? [1, 1], r = move?.getRotation() ?? 0, c = Math.cos(r), s = Math.sin(r);
    const min = info.getMinFilter();
    out.pending.push([name, key, {
      uv: move?.getTexCoord() ?? info.getTexCoord(), wrapS: info.getWrapS(), wrapT: info.getWrapT(),
      nearest: info.getMagFilter() === 9728, noMips: min === 9728 || min === 9729,
      m: [c * sx, s * sx, ox, -s * sy, c * sy, oy], // u' = m0·u + m1·v + m2，和 three 的算法一样
    }]);
  }
  return out;
}

/**
 * `bytes`：整个文件；`json`、`bin`：readGlb 读出来的描述段、数据块（没给 `bin` 就自己拆一遍）。`tick()`：每解完一张贴图叫一次（让一下、看有没有喊停）。
 * `bare`：只要几何，材质、贴图一概不解。
 * → { nodes, index, parent, inScene, prims, clips }。
 */
export async function load(bytes, json, { tick = async () => {}, textureBytes = TEXTURE_BYTES, bin = readGlb(bytes).bin, bare = false } = {}) {
  if ((json.accessors ?? []).reduce((sum, { count, type }) => sum + count * (WIDTH[type] ?? 16), 0) > MOST_VALUES) throw large();
  // 开之前算账：要摆的顶点、贴图的宽高都照描述和图开头几个字节算。
  const unpacked = unpackedSize(json, bin);
  if (unpacked.vertices > MOST_VERTICES) throw large();
  const used = bare ? [] : unpacked.textures.filter((one) => one.placed && one.slots.some((slot) => DRAWN.has(slot)));
  if (used.some((one) => one.w * one.h * 4 > DRAW_MOST.image)) throw large();
  const io = await reader(new Set([...(json.extensionsUsed ?? []), ...(json.extensionsRequired ?? [])]));
  let doc;
  try {
    doc = await io.readBinary(bytes);
  } catch (error) {
    if (error instanceof RangeError) throw bad('数据对不上，读不出来');
    throw bad(/uri|resource|external/i.test(error.message) ? '引用了别的文件，只能画自己带齐的 .glb' : '这份 .glb 读不了');
  }
  await tick();
  const root = doc.getRoot(), nodes = root.listNodes(), index = new Map(nodes.map((node, i) => [node, i]));
  const parent = new Array(nodes.length).fill(-1);
  nodes.forEach((node, i) => node.listChildren().forEach((child) => (parent[index.get(child)] = i)));
  const inScene = [], walk = [...((root.getDefaultScene() ?? root.listScenes()[0])?.listChildren() ?? [])].reverse();
  while (walk.length > 0) {
    const node = walk.pop();
    inScene.push(index.get(node));
    walk.push(...[...node.listChildren()].reverse());
  }

  const order = new Map(root.listTextures().map((texture, i) => [texture, i]));
  const side = sideFor(used, textureBytes);

  const textures = new Map(), surfaces = new Map(), prims = new Map();
  for (const i of inScene) {
    for (const prim of nodes[i].getMesh()?.listPrimitives() ?? []) {
      const count = prim.getAttribute('POSITION')?.getCount();
      if (prims.has(prim) || !count) continue;
      const material = bare ? null : prim.getMaterial();
      if (!surfaces.has(material)) surfaces.set(material, surface(material, textures, side, order));
      const get = (name) => {
        const accessor = prim.getAttribute(name);
        if (accessor && accessor.getCount() !== count) throw bad('网格各项数据的个数对不上');
        return floats(accessor);
      };
      const color = get('COLOR_0'), joints = prim.getAttribute('JOINTS_0'), weights = get('WEIGHTS_0');
      prims.set(prim, {
        position: get('POSITION'), normal: get('NORMAL'), uv: [get('TEXCOORD_0'), get('TEXCOORD_1')],
        color, colorSize: color ? prim.getAttribute('COLOR_0').getElementSize() : 0,
        joints: joints && weights ? joints.getArray() : null, weights,
        indices: trianglesOf(prim, count), material: surfaces.get(material),
        targets: prim.listTargets().map((target) => ({ position: floats(target.getAttribute('POSITION')), normal: floats(target.getAttribute('NORMAL')) })),
      });
    }
  }

  const decoded = new Map();
  for (const [key, { texture, color }] of textures) {
    try {
      decoded.set(key, await decode(texture.getImage(), texture.getMimeType(), color, side));
    } catch {
      throw bad('有一张贴图读不出来');
    }
    await tick();
  }
  for (const material of surfaces.values()) {
    for (const [name, key, how] of material.pending) {
      const slot = { ...how, tex: decoded.get(key) };
      if (name === 'sheenMap') material.sheen.map = slot;
      else if (name === 'sheenRoughMap') material.sheen.roughMap = slot;
      else material[name] = slot;
    }
    delete material.pending;
  }

  /** 节点号 → 它那个网格每个图元画不画得准。 */
  const inexact = (i, k) => lacking(json, json.meshes[json.nodes[i].mesh].primitives[k]).length > 0;
  return { nodes, index, parent, inScene, prims, clips: root.listAnimations(), inexact, side };
}

/** 一条曲线在第 `t` 秒的值。 */
function valueAt(sampler, t, size, rotation) {
  const times = sampler.getInput().getArray(), values = floats(sampler.getOutput()), how = sampler.getInterpolation();
  const n = times.length, stride = how === 'CUBICSPLINE' ? size * 3 : size, skip = how === 'CUBICSPLINE' ? size : 0;
  const key = (i) => Array.from({ length: size }, (_, k) => values[i * stride + skip + k]);
  if (t <= times[0]) return key(0);
  if (t >= times[n - 1]) return key(n - 1);
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid;
    else hi = mid;
  }
  if (how === 'STEP') return key(lo);
  const d = times[hi] - times[lo], u = (t - times[lo]) / d;
  let out;
  if (how === 'CUBICSPLINE') {
    const u2 = u * u, u3 = u2 * u;
    out = Array.from({ length: size }, (_, k) => (2 * u3 - 3 * u2 + 1) * values[lo * stride + size + k] + d * (u3 - 2 * u2 + u) * values[lo * stride + 2 * size + k] + (-2 * u3 + 3 * u2) * values[hi * stride + size + k] + d * (u3 - u2) * values[hi * stride + k]);
  } else {
    const a = key(lo), b = key(hi);
    if (rotation) {
      let cos = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
      const sign = cos < 0 ? -1 : 1;
      cos *= sign;
      const angle = Math.acos(Math.min(1, cos)), s = Math.sin(angle);
      const wa = s < 1e-6 ? 1 - u : Math.sin((1 - u) * angle) / s, wb = sign * (s < 1e-6 ? u : Math.sin(u * angle) / s);
      out = a.map((v, k) => v * wa + b[k] * wb);
    } else out = a.map((v, k) => v + (b[k] - v) * u);
  }
  if (rotation) {
    const length = Math.hypot(...out) || 1;
    out = out.map((v) => v / length);
  }
  return out;
}

/** 这段动画多长（秒）。 */
const lengthOf = (animation) => Math.max(0, ...animation.listSamplers().map((sampler) => sampler.getInput().getArray().at(-1) ?? 0));

/** 第 `clip` 段停在第 `time` 秒（`time` 为 null：文件里的静止姿势）。→ { world: 每个节点的世界矩阵, weights: 变形权重 }。 */
export function pose(scene, time = 0, clip = 0) {
  const { nodes, index, parent, inScene } = scene;
  const trs = nodes.map((node) => ({ t: node.getTranslation(), r: node.getRotation(), s: node.getScale(), w: node.getWeights()?.length ? node.getWeights() : node.getMesh()?.getWeights() ?? [] }));
  const animation = time == null ? null : scene.clips[clip];
  if (animation) {
    // 零件表的段长留六位有效数字，照它停在末尾时取轨道的最后一刻。
    const long = lengthOf(animation);
    const t = time === Number(long.toPrecision(6)) ? long : Math.max(0, Math.min(long, time));
    for (const channel of animation.listChannels()) {
      const node = channel.getTargetNode(), sampler = channel.getSampler();
      if (!node || !sampler?.getInput()?.getArray()?.length || !sampler.getOutput()) continue;
      const o = trs[index.get(node)], path = channel.getTargetPath();
      if (path === 'translation') o.t = valueAt(sampler, t, 3);
      else if (path === 'scale') o.s = valueAt(sampler, t, 3);
      else if (path === 'rotation') o.r = valueAt(sampler, t, 4, true);
      else if (path === 'weights') o.w = valueAt(sampler, t, node.getMesh()?.listPrimitives()[0]?.listTargets().length ?? 0);
    }
  }
  // 照上一层在前的次序算，层数再深也不递归。
  const world = new Array(nodes.length);
  const local = (i) => compose(trs[i].t, trs[i].r, trs[i].s);
  for (const i of inScene) world[i] = multiply(parent[i] < 0 ? IDENTITY : world[parent[i]], local(i));
  for (let i = 0; i < nodes.length; i++) world[i] ??= local(i); // 场景外的节点只可能被当骨头指着
  return { world, weights: trs.map((o) => o.w) };
}

/** 一个网格在一处的世界坐标顶点。 */
function place(p, { world, skin }, weights) {
  const n = p.position.length / 3, position = new Float64Array(n * 3), normal = p.normal ? new Float32Array(n * 3) : null;
  let src = p.position, nsrc = p.normal;
  if (p.targets.length && weights.some((w) => w)) {
    src = Float32Array.from(src);
    if (nsrc) nsrc = Float32Array.from(nsrc);
    p.targets.forEach((target, k) => {
      const w = weights[k];
      if (!w) return;
      if (target.position) for (let i = 0; i < src.length; i++) src[i] += w * target.position[i];
      if (target.normal && nsrc) for (let i = 0; i < nsrc.length; i++) nsrc[i] += w * target.normal[i];
    });
  }
  const blend = new Float64Array(16);
  let m = world, q = skin ? null : normalMatrix(world);
  for (let v = 0; v < n; v++) {
    if (skin) {
      let total = 0;
      for (let k = 0; k < 4; k++) total += p.weights[v * 4 + k];
      blend.fill(0);
      for (let k = 0; k < 4; k++) {
        const w = total ? p.weights[v * 4 + k] / total : k ? 0 : 1;
        if (!w) continue;
        const joint = skin[p.joints[v * 4 + k]];
        if (!joint) throw bad('网格指着不存在的骨头');
        for (let e = 0; e < 16; e++) blend[e] += w * joint[e];
      }
      m = blend;
    }
    const x = src[v * 3], y = src[v * 3 + 1], z = src[v * 3 + 2];
    position[v * 3] = m[0] * x + m[4] * y + m[8] * z + m[12];
    position[v * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    position[v * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
    if (normal) {
      const a = nsrc[v * 3], b = nsrc[v * 3 + 1], c = nsrc[v * 3 + 2];
      if (skin) q = [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]];
      const X = q[0] * a + q[3] * b + q[6] * c, Y = q[1] * a + q[4] * b + q[7] * c, Z = q[2] * a + q[5] * b + q[8] * c, l = Math.hypot(X, Y, Z) || 1;
      normal[v * 3] = X / l;
      normal[v * 3 + 1] = Y / l;
      normal[v * 3 + 2] = Z / l;
    }
  }
  return { position, normal, flip: skin ? false : det3(world) < 0, skinned: Boolean(skin) };
}

/**
 * 要画的东西：每个节点 × 每个图元 × 每一份摆放。`posed`：{@link pose} 给的。
 * → [{ node: 节点号, prim, origin, inexact: 画不画得准, position, normal, flip, skinned: 是不是跟着骨头摆的 }]。
 */
export async function itemsOf(scene, posed, tick = async () => {}) {
  const out = [];
  for (const i of scene.inScene) {
    const node = scene.nodes[i], mesh = node.getMesh();
    if (!mesh) continue;
    const skin = node.getSkin();
    let skins = null;
    if (skin) {
      const bind = skin.getInverseBindMatrices()?.getArray();
      skins = skin.listJoints().map((joint, k) => multiply(posed.world[scene.index.get(joint)], bind ? Array.from(bind.subarray(k * 16, k * 16 + 16)) : IDENTITY));
    }
    const instancing = node.getExtension('EXT_mesh_gpu_instancing');
    let places = [posed.world[i]];
    if (instancing) {
      const t = floats(instancing.getAttribute('TRANSLATION')), r = floats(instancing.getAttribute('ROTATION')), s = floats(instancing.getAttribute('SCALE'));
      places = Array.from({ length: instancing.listAttributes()[0]?.getCount() ?? 0 }, (_, k) => multiply(posed.world[i], compose(
        t ? t.subarray(k * 3, k * 3 + 3) : [0, 0, 0], r ? r.subarray(k * 4, k * 4 + 4) : [0, 0, 0, 1], s ? s.subarray(k * 3, k * 3 + 3) : [1, 1, 1],
      )));
    }
    const primitives = mesh.listPrimitives();
    for (let k = 0; k < primitives.length; k++) {
      const p = scene.prims.get(primitives[k]);
      if (!p || p.indices.length === 0) continue;
      const inexact = scene.inexact(i, k);
      for (const world of places) out.push({ node: i, prim: p, origin: [world[12], world[13], world[14]], inexact, ...place(p, { world, skin: p.joints ? skins : null }, posed.weights[i]) });
    }
    await tick();
  }
  return out;
}
