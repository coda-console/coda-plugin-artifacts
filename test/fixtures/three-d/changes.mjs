// 「外面换了文件」现造：一个模型改几下再导出，每个节点带一个暗记当标准答案（暗记不写进文件）。
import { builder, glb, random } from './make.mjs';
import { readGlb } from '../../../plugin/lib/three-d/glb.mjs';
import { formOf, tableOf } from '../../../plugin/lib/three-d/parts.mjs';

const SHAPES = [[1, 1, 1], [1, 2, 1], [2, 0.2, 2], [0.2, 2, 0.2], [3, 1, 0.5]];
const NAMES = ['', 'chair', 'leg', 'seat', 'back', 'lamp', 'cup', 'pot', 'top'];

/** 造一个模型：几层的树，有重名的、没名字的、一模一样的、摞在一处的。 */
export function model(r) {
  let tags = 0;
  const unique = r.chance(0.4); // 有一半的模型每件名字都不一样（建模软件导出的常这样）
  const fresh = () => {
    tags += 1;
    return tags;
  };
  const place = () => [r.int(8) * 2, r.int(3) * 2, r.int(8) * 2];
  const name = () => (unique && r.chance(0.8) ? `${r.pick(NAMES) || 'part'}.${fresh()}` : r.pick(NAMES));
  const varied = r.chance(0.3) ? 60 : 3; // 有的模型里几乎件件形状都不一样
  const leaf = () => ({ tag: fresh(), name: name(), shape: r.int(SHAPES.length), tris: 4 + r.int(varied), at: place(), kids: [] });
  const group = (depth) => ({ tag: fresh(), name: name(), at: place(), kids: several(depth + 1) });
  const several = (depth) => {
    const list = [];
    for (let n = 2 + r.int(depth ? 3 : 6); n > 0; n -= 1) {
      if (list.length && r.chance(0.3)) { // 照着前面一件复制
        const copy = clone(r.pick(list), fresh);
        if (!r.chance(0.12)) copy.at = place();
        if (unique) copy.name = `${copy.name}.copy${copy.tag}`;
        list.push(copy);
      } else list.push(depth < 2 && r.chance(0.2) ? group(depth) : leaf());
    }
    return list;
  };
  const top = { tag: fresh(), name: 'root', at: [0, 0, 0], kids: several(0) };
  if (r.chance(0.3)) for (let n = 8 + r.int(30); n > 0; n -= 1) top.kids.push(leaf()); // 件数多的：动一两件不算乱
  const all = flat(top);
  return { top, order: all.map((x) => x.tag), fresh, place };
}

const clone = (node, fresh) => ({ ...node, tag: fresh(), at: [...node.at], kids: node.kids.map((k) => clone(k, fresh)) });
export function flat(top) {
  const list = [top];
  for (let at = 0; at < list.length; at += 1) for (const k of list[at].kids) list.push(k);
  return list;
}

/** 写成文件、认成表。`order`：节点按这个暗记次序编号。 */
/** `own`：每件的数据各存各的，只换数据块时描述那段一字不动；`hash`：给了表里带形状指纹。
 * `look`：连颜色（节点的 `paint`）和动画（`clips`，关键帧照 `keys`）一起写进文件。 */
export function exported({ top, order, clips = [] }, { own = false, hash = null, look = false } = {}) {
  const b = builder();
  const nodes = new Map(flat(top).map((x) => [x.tag, x]));
  const list = order.filter((tag) => nodes.has(tag));
  const at = new Map(list.map((tag, i) => [tag, i]));
  for (const tag of list) {
    const x = nodes.get(tag);
    const fields = { translation: x.at.map((v, k) => v + (k === 0 ? 0.001 : 0)) };
    if (x.name) fields.name = x.name;
    if (x.shape !== undefined) {
      const primitive = b.shape(SHAPES[x.shape], x.tris, { skew: x.skew ?? 0, ...(own ? { own: tag } : {}) });
      if (look && x.paint) primitive.material = b.json.materials.push({ pbrMetallicRoughness: { baseColorFactor: [x.paint / 64, 0, 0, 1] } }) - 1;
      fields.mesh = b.mesh([primitive]);
    }
    // `copies`：一份摆多处，数据都是同一份，只看挂在哪个属性上。
    if (x.copies) {
      fields.extensions = { EXT_mesh_gpu_instancing: { attributes: { [x.copies]: b.accessor(new Float32Array([2, 2, 2]), 5126, 'VEC3') } } };
      b.json.extensionsUsed = ['EXT_mesh_gpu_instancing'];
    }
    b.node(fields, x.kids.map((k) => at.get(k.tag)));
  }
  b.roots(at.get(top.tag));
  if (look && clips.length > 0) {
    b.json.animations = clips.map(({ name, long, keys = 0, tag }) => ({
      name,
      samplers: [{ input: b.accessor(new Float32Array([0, long]), 5126, 'SCALAR', { min: [0], max: [long] }), output: b.accessor(new Float32Array([tag, 0, 0, keys, 0, 0]), 5126, 'VEC3') }],
      channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }],
    }));
  }
  const made = b.finish();
  const bytes = glb(made.json, made.bin);
  const { json, bin: data } = readGlb(bytes);
  // 带着动画的照产品记哈希：原文太长，`model` 装不下，段名会被裁掉。
  const form = look ? hash(formOf(json)) : formOf(json);
  const table = tableOf(json, { form, ...(hash ? { bin: data, hash } : {}) });
  return { table, tagOf: list, bytes };
}

const parentOf = (top, node) => flat(top).find((x) => x.kids.includes(node));
const shuffle = (r, list) => {
  for (let i = list.length - 1; i > 0; i -= 1) {
    const k = r.int(i + 1);
    [list[i], list[k]] = [list[k], list[i]];
  }
};
const lookOf = (x) => JSON.stringify([x.shape, x.tris, x.kids.map(lookOf).sort()]);
/** 两件长得一样、互相不套着的。 */
function twins(r, top) {
  const rest = flat(top).slice(1);
  const pairs = [];
  for (const a of rest) for (const b of rest) if (a !== b && lookOf(a) === lookOf(b) && !flat(a).includes(b) && !flat(b).includes(a)) pairs.push([a, b]);
  return pairs.length ? r.pick(pairs) : null;
}

export const CHANGES = {
  renumber: (r, m) => shuffle(r, m.order),
  reorder: (r, m) => flat(m.top).forEach((x) => shuffle(r, x.kids)),
  rename: (r, m) => {
    const x = r.pick(flat(m.top).slice(1));
    if (x) x.name = r.pick([...NAMES, `new.${m.fresh()}`]);
  },
  move: (r, m) => {
    const x = r.pick(flat(m.top).slice(1));
    if (x) x.at = m.place();
  },
  remove: (r, m) => {
    const x = r.pick(flat(m.top).slice(1));
    if (!x) return;
    const up = parentOf(m.top, x);
    up.kids.splice(up.kids.indexOf(x), 1);
  },
  copy: (r, m) => {
    const x = r.pick(flat(m.top).slice(1));
    if (!x) return;
    const copy = clone(x, m.fresh);
    if (r.chance(0.6)) copy.at = m.place();
    if (r.chance(0.4)) copy.name = `${x.name}.001`;
    const up = parentOf(m.top, x);
    up.kids.splice(r.int(up.kids.length + 1), 0, copy);
    const where = r.chance(0.5) ? m.order.length : r.int(m.order.length);
    m.order.splice(where, 0, ...flat(copy).map((y) => y.tag));
  },
  reshape: (r, m) => {
    const x = r.pick(flat(m.top).filter((y) => y.shape !== undefined));
    if (x) x.tris += 3 + r.int(3);
  },
  /** 两件一模一样的，节点号对调。 */
  swapNumbers: (r, m) => {
    const pair = twins(r, m.top);
    if (!pair) return;
    const [a, b] = [m.order.indexOf(pair[0].tag), m.order.indexOf(pair[1].tag)];
    [m.order[a], m.order[b]] = [m.order[b], m.order[a]];
  },
  /** 一件删了，另一件一模一样的挪到它的老位置上。 */
  takePlace: (r, m) => {
    const pair = twins(r, m.top);
    if (!pair) return;
    const [gone, moved] = pair;
    if (parentOf(m.top, gone) !== parentOf(m.top, moved)) return;
    const up = parentOf(m.top, gone);
    up.kids.splice(up.kids.indexOf(gone), 1);
    moved.at = [...gone.at];
  },
};

/** 改 `kinds` 里那几下，回改前改后的两份。 */
export function changed(seed, kinds) {
  const r = random(seed);
  const m = model(r);
  const before = exported(m);
  const applied = kinds ?? Array.from({ length: 1 + r.pick([0, 0, 0, 1, 2]) }, () => r.pick(Object.keys(CHANGES)));
  for (const kind of applied) CHANGES[kind](r, m);
  return { before, after: exported(m), applied };
}

/** 一件是「谁」：合成它的那些节点的暗记。 */
export const tagsOf = ({ table, tagOf }, id) => table.get(id).nodes.map((i) => tagOf[i]);
