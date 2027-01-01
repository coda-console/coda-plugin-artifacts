// 量放回文件对不对的尺子：顶点在哪。照 glTF-Transform 载入、用它的世界矩阵，算式（改动的矩阵、谁乘谁）在这里照接口稿另写一份，
// 一个字不引 plugin/lib/three-d/edit.mjs，免得算式错了两边一起错。
import { createRequire } from 'node:module';

const require = createRequire(new URL('../../plugin/lib/three-d/', import.meta.url));
let ready = null;
function reader() {
  return (ready ??= (async () => {
    const { NodeIO, Logger } = require('@gltf-transform/core');
    const { ALL_EXTENSIONS } = require('@gltf-transform/extensions');
    const { MeshoptDecoder } = require('meshoptimizer');
    await MeshoptDecoder.ready;
    const draco = require('draco3dgltf');
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'draco3d.decoder': await draco.createDecoderModule(), 'meshopt.decoder': MeshoptDecoder });
    io.setLogger(new Logger(Logger.Verbosity.SILENT));
    return io;
  })());
}

// ---- 4×4，列优先 ----
export const I = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
export const mul = (a, b) => {
  const out = new Array(16);
  for (let c = 0; c < 4; c += 1) for (let r = 0; r < 4; r += 1) out[c * 4 + r] = a[r] * b[c * 4] + a[r + 4] * b[c * 4 + 1] + a[r + 8] * b[c * 4 + 2] + a[r + 12] * b[c * 4 + 3];
  return out;
};
export function inv(m) {
  const a = [0, 1, 2, 3].map((r) => [0, 1, 2, 3].map((c) => m[c * 4 + r]).concat([0, 1, 2, 3].map((c) => Number(c === r))));
  for (let col = 0; col < 4; col += 1) {
    let best = col;
    for (let r = col + 1; r < 4; r += 1) if (Math.abs(a[r][col]) > Math.abs(a[best][col])) best = r;
    [a[col], a[best]] = [a[best], a[col]];
    const pivot = a[col][col];
    a[col] = a[col].map((v) => v / pivot);
    for (let r = 0; r < 4; r += 1) {
      if (r === col) continue;
      const k = a[r][col];
      a[r] = a[r].map((v, n) => v - k * a[col][n]);
    }
  }
  return Array.from({ length: 16 }, (_, n) => a[n % 4][4 + Math.floor(n / 4)]);
}
const translate = ([x, y, z]) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const turn = (axis, degrees) => {
  const c = Math.cos((degrees * Math.PI) / 180), s = Math.sin((degrees * Math.PI) / 180);
  if (axis === 'x') return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1];
  if (axis === 'y') return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
  return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
};
/** 接口稿第五节那一行：D = T(c + move) · R · S · T(−c)，R = Ry·Rx·Rz。 */
export function D({ move = [0, 0, 0], rotate = [0, 0, 0], scale = 1 }, c) {
  const R = mul(mul(turn('y', rotate[1]), turn('x', rotate[0])), turn('z', rotate[2]));
  const S = [scale, 0, 0, 0, 0, scale, 0, 0, 0, 0, scale, 0, 0, 0, 0, 1];
  return [translate([c[0] + move[0], c[1] + move[1], c[2] + move[2]]), R, S, translate([-c[0], -c[1], -c[2]])].reduce(mul);
}

// ---- 载入、摆姿势、量点 ----

export async function load(bytes) {
  const io = await reader();
  const doc = await io.readBinary(new Uint8Array(bytes));
  const nodes = doc.getRoot().listNodes();
  const index = new Map(nodes.map((node, i) => [node, i]));
  const parents = nodes.map(() => -1);
  nodes.forEach((node, i) => { for (const child of node.listChildren()) parents[index.get(child)] = i; });
  return { doc, nodes, index, parents };
}

/** 一条通道在时刻 t 的值。 */
function sampled(sampler, t, size, quaternion) {
  const times = sampler.getInput().getArray();
  const output = sampler.getOutput();
  const mode = sampler.getInterpolation();
  const cubic = mode === 'CUBICSPLINE';
  const per = output.getCount() / times.length / (cubic ? 3 : 1); // 权重：一帧几个
  const frame = (k, part = 1) => {
    const out = [];
    for (let n = 0; n < per; n += 1) out.push(...output.getElement((cubic ? (k * 3 + part) : k) * per + n, []));
    return out.slice(0, size ?? out.length);
  };
  let k = 0;
  while (k < times.length - 1 && times[k + 1] <= t) k += 1;
  if (k === times.length - 1 || t <= times[0] || mode === 'STEP') return frame(k);
  const span = times[k + 1] - times[k], u = (t - times[k]) / span;
  const a = frame(k), b = frame(k + 1);
  let out;
  if (cubic) {
    const [m, n] = [frame(k, 2), frame(k + 1, 0)];
    out = a.map((v, j) => (2 * u ** 3 - 3 * u ** 2 + 1) * v + span * (u ** 3 - 2 * u ** 2 + u) * m[j] + (-2 * u ** 3 + 3 * u ** 2) * b[j] + span * (u ** 3 - u ** 2) * n[j]);
  } else if (quaternion) {
    let dot = a.reduce((sum, v, j) => sum + v * b[j], 0);
    const to = dot < 0 ? b.map((v) => -v) : b;
    dot = Math.min(1, Math.abs(dot));
    const angle = Math.acos(dot), s = Math.sin(angle);
    out = s < 1e-6 ? a.map((v, j) => v + (to[j] - v) * u) : a.map((v, j) => (v * Math.sin((1 - u) * angle) + to[j] * Math.sin(u * angle)) / s);
  } else out = a.map((v, j) => v + (b[j] - v) * u);
  if (quaternion) { const n = Math.hypot(...out); out = out.map((v) => v / n); }
  return out;
}

/** 几段动画各取哪几个时刻：头、中间偏一点、尾。没有动画就只有静止的一个。 */
export function moments({ doc }) {
  const out = [{ clip: -1, t: 0 }];
  doc.getRoot().listAnimations().forEach((animation, clip) => {
    const long = Math.max(0, ...animation.listSamplers().map((sampler) => sampler.getInput().getArray().at(-1)));
    for (const t of [0, long * 0.43, long]) out.push({ clip, t });
  });
  return out;
}

/** 摆到那一刻 → 每个节点的世界矩阵和权重；完了摆回去。 */
function posed(model, { clip, t }, read) {
  const back = [];
  if (clip >= 0) {
    for (const channel of model.doc.getRoot().listAnimations()[clip].listChannels()) {
      const node = channel.getTargetNode(), path = channel.getTargetPath(), sampler = channel.getSampler();
      if (!node || !sampler) continue;
      if (path === 'translation') { back.push([node, 'setTranslation', node.getTranslation()]); node.setTranslation(sampled(sampler, t, 3)); }
      if (path === 'rotation') { back.push([node, 'setRotation', node.getRotation()]); node.setRotation(sampled(sampler, t, 4, true)); }
      if (path === 'scale') { back.push([node, 'setScale', node.getScale()]); node.setScale(sampled(sampler, t, 3)); }
      if (path === 'weights') { back.push([node, 'setWeights', node.getWeights()]); node.setWeights(sampled(sampler, t)); }
    }
  }
  const out = read();
  for (const [node, set, value] of back.reverse()) node[set](value);
  return out;
}

/** 每个节点这一刻的世界矩阵。 */
export const worldsAt = (model, moment) => posed(model, moment, () => model.nodes.map((node) => node.getWorldMatrix()));

const apply = (m, x, y, z, out, at) => {
  out[at] = m[0] * x + m[4] * y + m[8] * z + m[12];
  out[at + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
  out[at + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
};
function compose(t, q, s) {
  const [x, y, z, w] = q;
  return [
    (1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0,
    2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
    2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0,
    t[0], t[1], t[2], 1,
  ];
}

/**
 * 这一刻每个带网格的节点（只看前 `count` 个）的点，模型坐标：→ Map：节点号 → Float64Array。
 * `warp(i)`：第 i 个节点的世界矩阵外面再乘的那一个（骨骼的乘在各个关节上）。
 */
export function vertices(model, moment, { count = model.nodes.length, warp = null } = {}) {
  return posed(model, moment, () => {
    const world = (node) => {
      const m = node.getWorldMatrix();
      const extra = warp?.(model.index.get(node));
      return extra ? mul(extra, m) : m;
    };
    const out = new Map();
    for (let i = 0; i < count; i += 1) {
      const node = model.nodes[i], mesh = node.getMesh();
      if (!mesh) continue;
      const skin = node.getSkin();
      const joints = skin && skin.listJoints().map((joint, j) => {
        const bound = skin.getInverseBindMatrices();
        return mul(world(joint), bound ? bound.getElement(j, []) : I());
      });
      const instanced = node.getExtension('EXT_mesh_gpu_instancing');
      const places = [];
      if (instanced) {
        const attribute = (name) => instanced.getAttribute(name);
        const many = instanced.listAttributes()[0].getCount();
        for (let n = 0; n < many; n += 1) {
          places.push(compose(attribute('TRANSLATION')?.getElement(n, []) ?? [0, 0, 0], attribute('ROTATION')?.getElement(n, []) ?? [0, 0, 0, 1], attribute('SCALE')?.getElement(n, []) ?? [1, 1, 1]));
        }
      }
      const points = [];
      const weights = node.getWeights().length ? node.getWeights() : mesh.getWeights();
      for (const primitive of mesh.listPrimitives()) {
        const position = primitive.getAttribute('POSITION');
        const targets = primitive.listTargets().map((target) => target.getAttribute('POSITION'));
        const bones = joints && [0, 1].map((set) => [primitive.getAttribute(`JOINTS_${set}`), primitive.getAttribute(`WEIGHTS_${set}`)]).filter(([j, w]) => j && w);
        const p = [0, 0, 0], d = [0, 0, 0], j4 = [0, 0, 0, 0], w4 = [0, 0, 0, 0];
        for (let v = 0; v < position.getCount(); v += 1) {
          position.getElement(v, p);
          targets.forEach((target, k) => {
            if (!target || !weights[k]) return;
            target.getElement(v, d);
            for (let a = 0; a < 3; a += 1) p[a] += d[a] * weights[k];
          });
          let m;
          if (bones?.length) {
            m = new Array(16).fill(0);
            for (const [index, weight] of bones) {
              index.getElement(v, j4);
              weight.getElement(v, w4);
              for (let n = 0; n < 4; n += 1) if (w4[n]) for (let a = 0; a < 16; a += 1) m[a] += w4[n] * joints[j4[n]][a];
            }
            apply(m, ...p, points, points.length);
          } else if (places.length) {
            const base = world(node);
            for (const place of places) apply(mul(base, place), ...p, points, points.length);
          } else apply(world(node), ...p, points, points.length);
        }
      }
      out.set(i, Float64Array.from(points));
    }
    return out;
  });
}

/** 几份点合起来的外框对角线。 */
export function diagonal(points) {
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (const list of points.values()) for (let n = 0; n < list.length; n += 1) { low[n % 3] = Math.min(low[n % 3], list[n]); high[n % 3] = Math.max(high[n % 3], list[n]); }
  return Number.isFinite(low[0]) ? Math.hypot(...high.map((v, k) => v - low[k])) : 1;
}

/** 两份点最多差多少（一个数一个数比）；个数对不上回 Infinity。不拿大数组做断言。 */
export function apart(a, b) {
  let most = 0;
  for (const [i, list] of a) {
    const other = b.get(i);
    if (!other || other.length !== list.length) return Infinity;
    for (let n = 0; n < list.length; n += 1) {
      const off = Math.abs(list[n] - other[n]);
      if (!(off <= most)) most = off;
    }
  }
  return most;
}

/**
 * 原件照改动「应当」摆成什么样，和放回去的文件量出来的最多差几分之几（除以整个模型的对角线）。
 * `edits`：[{ top, D }]，`top` 是那一件最上面的节点号；整个模型的那一个 top 是 null（乘在所有东西外面）。
 * 上层有动画时，t 时刻应当在 A(t)·D·A(t)⁻¹ 处，A(t) = 上一层这一刻的世界矩阵 · 静止时的逆；上层不动时就是 D上·D下。
 */
export async function measure(before, after, edits, { at } = {}) {
  const from = await load(before), to = await load(after);
  const count = from.nodes.length;
  if (to.nodes.length < count || from.nodes.some((node, i) => node.getName() !== to.nodes[i].getName())) throw new Error('载进来的节点次序变了，没法按号对');
  const still = from.nodes.map((node) => node.getWorldMatrix());
  const of = new Map(edits.filter((one) => one.top !== null).map((one) => [one.top, one.D]));
  const whole = edits.find((one) => one.top === null)?.D;
  let most = 0, diag = null;
  for (const moment of at ?? moments(from)) {
    const now = worldsAt(from, moment);
    const cache = new Map();
    const warp = (i) => {
      if (cache.has(i)) return cache.get(i);
      const up = from.parents[i];
      let out = up === -1 ? (whole ?? null) : warp(up);
      const own = of.get(i);
      if (own) {
        const A = up === -1 ? I() : mul(now[up], inv(still[up]));
        const M = mul(mul(A, own), inv(A));
        out = out ? mul(out, M) : M;
      }
      cache.set(i, out);
      return out;
    };
    const wanted = vertices(from, moment, { warp });
    diag ??= diagonal(vertices(from, moment));
    const got = vertices(to, moment, { count });
    const off = apart(wanted, got) / diag;
    if (!(off <= most)) most = off;
  }
  return most;
}
