// 现造 .glb：几何是真的（载入器读得开），描述那段由调用的人摆。

export function builder() {
  const json = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [] }],
    nodes: [], meshes: [], materials: [], accessors: [], bufferViews: [], buffers: [{ byteLength: 0 }],
  };
  const chunks = [];
  let length = 0;
  function accessor(array, componentType, type, extra = {}) {
    const bytes = Buffer.from(array.buffer);
    const padded = Buffer.alloc(Math.ceil(bytes.length / 4) * 4);
    bytes.copy(padded);
    json.bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length });
    chunks.push(padded);
    length += padded.length;
    const width = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type];
    json.accessors.push({ bufferView: json.bufferViews.length - 1, componentType, type, count: array.length / width, ...extra });
    return json.accessors.length - 1;
  }
  /** 一段原样的字节（贴图）收进数据块，回它的段号。 */
  function view(bytes) {
    const padded = Buffer.alloc(Math.ceil(bytes.length / 4) * 4);
    bytes.copy(padded);
    json.bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length });
    chunks.push(padded);
    length += padded.length;
    return json.bufferViews.length - 1;
  }
  const shapes = new Map();
  /** 一个图元：以原点为中心、三边 `size` 的盒子角，`tris` 个三角形。同样的数只存一份。 */
  function shape(size = [1, 1, 1], tris = 4, { skew = 0, own } = {}) {
    // `skew`：编号从第几个角数起（外框、面数一样，面不一样）。`own`：不和别处共用这一份数据。
    const key = `${size}/${tris}/${skew}/${own ?? ''}`;
    if (!shapes.has(key)) {
      const half = size.map((v) => v / 2);
      const corners = [];
      for (let n = 0; n < 8; n += 1) corners.push(...half.map((v, k) => ((n >> k) & 1 ? v : -v)));
      const position = accessor(new Float32Array(corners), 5126, 'VEC3', { min: half.map((v) => -Math.fround(v)), max: half.map((v) => Math.fround(v)) });
      const list = [];
      for (let n = 0; n < tris * 3; n += 1) list.push((n + skew) % 8);
      shapes.set(key, { position, indices: accessor(new Uint16Array(list), 5123, 'SCALAR') });
    }
    const { position, indices } = shapes.get(key);
    return { attributes: { POSITION: position }, indices };
  }
  /** 让一个图元带上骨骼权重：八个角全跟着第 `joint` 号关节。 */
  function weights(primitive, joint = 0) {
    const joints = accessor(Uint8Array.from({ length: 32 }, (_, n) => (n % 4 ? 0 : joint)), 5121, 'VEC4');
    const list = new Float32Array(32);
    for (let n = 0; n < 8; n += 1) list[n * 4] = 1;
    return { ...primitive, attributes: { ...primitive.attributes, JOINTS_0: joints, WEIGHTS_0: accessor(list, 5126, 'VEC4') } };
  }
  const material = (name) => {
    json.materials.push(name ? { name } : {});
    return json.materials.length - 1;
  };
  const mesh = (primitives, name) => {
    json.meshes.push({ ...(name ? { name } : {}), primitives });
    return json.meshes.length - 1;
  };
  /** 一个节点；`kids` 是节点号。回它的号。 */
  const node = (fields = {}, kids = []) => {
    json.nodes.push({ ...fields, ...(kids.length ? { children: kids } : {}) });
    return json.nodes.length - 1;
  };
  const roots = (...list) => {
    json.scenes[0].nodes = list;
  };
  const finish = () => {
    const bin = Buffer.concat(chunks);
    const out = { ...json, buffers: [{ byteLength: bin.length }] };
    for (const key of ['materials', 'meshes', 'accessors', 'bufferViews']) if (out[key].length === 0) delete out[key];
    if (bin.length === 0) delete out.buffers;
    return { json: structuredClone(out), bin };
  };
  return { json, accessor, view, shape, weights, material, mesh, node, roots, finish, bytes: () => { const made = finish(); return glb(made.json, made.bin); } };
}

/** 两块拼成一份 .glb。`json` 可以是对象，也可以是已经写好的字节。 */
export function glb(json, bin = Buffer.alloc(0)) {
  const text = Buffer.isBuffer(json) ? json : Buffer.from(JSON.stringify(json));
  const block = (data, type, fill) => {
    const padded = Buffer.alloc(Math.ceil(data.length / 4) * 4, fill);
    data.copy(padded);
    const head = Buffer.alloc(8);
    head.writeUInt32LE(padded.length, 0);
    head.writeUInt32LE(type, 4);
    return [head, padded];
  };
  const blocks = [...block(text, 0x4e4f534a, 0x20), ...(bin.length ? block(bin, 0x004e4942, 0) : [])];
  const head = Buffer.alloc(12);
  head.write('glTF');
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + blocks.reduce((n, part) => n + part.length, 0), 8);
  return Buffer.concat([head, ...blocks]);
}

/** 定得下种子的随机数。 */
export function random(seed) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n) => Math.floor(next() * n);
  return { next, int, pick: (list) => list[int(list.length)], chance: (p) => next() < p };
}

const NAMES = ['', '', '', 'Chair', 'Chair', 'leg', 'Scene', 'RootNode', 'Sketchfab_model', 'a.fbx', 'x_rootJoint', 'mesh_0', 'mesh_1', 'two words', 'two_words', 'a.b[1]', 'Red', 'Chair_1'];
const MESH_NAMES = ['', '', 'Chair', 'leg', 'Scene', 'Chair_Red_0', 'leg_Red_0', 'Chair__0', 'two words', 'mesh_0'];

/** 随机造一棵树：名字专挑归件规则在意的那些，带骨头、蒙皮、相机、点线、共用的网格。 */
export function randomScene(seed) {
  const r = random(seed);
  const b = builder();
  const materials = [b.material('Red'), b.material(''), b.material('two words')];
  const meshes = [];
  const make = () => {
    const count = r.chance(0.65) ? 1 : 2 + r.int(2);
    const list = Array.from({ length: count }, () => {
      let primitive = b.shape([1 + r.int(3), 1 + r.int(3), 1 + r.int(2)], 2 + r.int(4));
      if (r.chance(0.8)) primitive.material = r.pick(materials);
      if (r.chance(0.08)) primitive.mode = r.pick([0, 1]);
      if (r.chance(0.12)) primitive = b.weights(primitive);
      return primitive;
    });
    meshes.push(b.mesh(list, r.pick(MESH_NAMES)));
    return meshes.at(-1);
  };
  const joints = [];
  let total = 1 + r.int(14);
  const grow = (depth) => {
    total -= 1;
    const kids = [];
    const wants = depth > 4 ? 0 : r.pick([0, 0, 0, 1, 1, 2, 3, 4]);
    for (let n = 0; n < wants && total > 0; n += 1) kids.push(grow(depth + 1));
    const fields = {};
    const name = r.pick(NAMES);
    if (name) fields.name = name;
    if (r.chance(kids.length ? 0.45 : 0.75)) fields.mesh = meshes.length && r.chance(0.15) ? r.pick(meshes) : make();
    if (r.chance(0.2)) fields.translation = [r.int(9) - 4, r.int(9) - 4, 1 + r.int(4)];
    if (r.chance(0.05)) fields.scale = [2, 2, 2];
    const i = b.node(fields, kids);
    if (r.chance(0.12)) joints.push(i);
    return i;
  };
  const top = [];
  const tops = r.pick([1, 1, 1, 2, 3]);
  for (let n = 0; n < tops && total > 0; n += 1) top.push(grow(0));
  b.roots(...top);
  const sceneName = r.pick(['', '', 'Scene', 'Room', 'Chair']);
  if (sceneName) b.json.scenes[0].name = sceneName;
  if (r.chance(0.1)) {
    b.json.cameras = [{ type: 'perspective', perspective: { yfov: 1, znear: 0.1 } }];
    b.json.nodes[r.int(b.json.nodes.length)].camera = 0;
  }
  b.json.nodes.forEach((node) => {
    if (node.mesh === undefined) return;
    if (r.chance(0.08)) { // 一份摆多处
      const at = b.accessor(new Float32Array([0, 0, 0, 3, 0, 0, 6, 0, 0]), 5126, 'VEC3');
      node.extensions = { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: at } } };
      b.json.extensionsUsed = ['EXT_mesh_gpu_instancing'];
    } else if (r.chance(0.05)) { // 带网格的节点上挂一盏灯
      b.json.extensions = { KHR_lights_punctual: { lights: [{ type: 'point' }] } };
      node.extensions = { KHR_lights_punctual: { light: 0 } };
      b.json.extensionsUsed = [...new Set([...(b.json.extensionsUsed ?? []), 'KHR_lights_punctual'])];
    }
  });
  if (joints.length) {
    b.json.skins = [{ joints }];
    for (const node of b.json.nodes) if (node.mesh !== undefined && r.chance(0.2)) node.skin = 0;
  }
  return b.finish();
}
