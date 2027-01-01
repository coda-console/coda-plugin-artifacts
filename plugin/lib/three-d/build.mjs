// 原件 ＋ 零件表 → 写进用户文件的那份字节，和收一张表之前的对账。写 .glb 出字节只有 build 这一处，放回只有 put 这一个口。
// 对账比的是源头：每个节点该在哪、每个图元该是什么样，照表算出来，和放回去的那份逐个对。不拿两边估出来的外框比。
import { factsIn, factsOf, put, shiftOf, sizeOf, slotsOf, tidy, toHex, uncolored, unitsIn } from './edit.mjs';
import { readGlb, writeGlb } from './glb.mjs';
import { IDENTITY, formOf, parentsIn, rounded, times, worlds } from './parts.mjs';

const MODEL = 'model';

/** 照原件放一遍。什么都没改的，回来就是原件那一份字节。 */
export function build(original, table, placing = put) {
  const { json } = readGlb(original);
  const out = placing(json, table);
  return JSON.stringify(out) === JSON.stringify(json) ? original : writeGlb(original, out);
}

/** 键排好序的文字：记录里存过一遍的（-0 成 0、没有的项没了）和刚认出来的算一样。 */
const canon = (value) => JSON.stringify(value, (key, one) => (one && typeof one === 'object' && !Array.isArray(one) ? Object.fromEntries(Object.keys(one).sort().map((k) => [k, one[k]])) : one));

// ---- 照原件认 ----

// 最近认过的那一份：打开时认的，收每一笔都用得着。只留一份，不留字节和数据块（最大 100 MB）。
let last = null;
/**
 * 一份原件 → { problem } 或 { src, json, documents（认的那半） }。`hash`：整段字节的哈希，src 照手上这份字节现算，不信表里写的。
 * 手上还留着，交出去的冻住，不许改。
 */
export function recognise(original, hash) {
  const src = hash(original);
  if (last?.src === src) return last;
  const { json, bin, problem } = readGlb(original);
  if (problem) return { problem };
  const documents = factsOf(json, { src, form: hash(formOf(json)), bin, hash });
  for (const data of documents.values()) Object.freeze(data);
  last = { src, json, documents };
  return last;
}

/** 放回只动节点的摆法和用哪份网格、网格、材质、场景最上面那几个：别的一个字都不许变。→ 变了的是什么，没有为 null。 */
export function strayed(before, after) {
  const MAY = new Set(['nodes', 'meshes', 'materials', 'scenes']);
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (!MAY.has(key) && canon(before[key]) !== canon(after[key])) return `${key} 动了`;
  }
  for (const key of MAY) if ((after[key]?.length ?? 0) < (before[key]?.length ?? 0)) return `${key} 短了`;
  const bare = ({ translation, rotation, scale, matrix, mesh, children, ...rest }) => rest;
  for (const [i, node] of (before.nodes ?? []).entries()) if (canon(bare(node)) !== canon(bare(after.nodes[i]))) return `节点 ${i} 动了`;
  const below = (after.nodes ?? []).flatMap((node) => node.children ?? []);
  if (below.length !== new Set(below).size) return '有节点挂了两处';
  const roots = new Set((after.scenes ?? []).flatMap((scene) => scene.nodes ?? []));
  if (below.some((i) => roots.has(i))) return '有节点又是根又有上一层';
  const reached = (json) => {
    const out = new Set((json.scenes ?? []).flatMap((scene) => scene.nodes ?? []));
    for (const i of out) for (const child of json.nodes[i].children ?? []) out.add(child);
    return out;
  };
  const now = reached(after);
  for (const i of reached(before)) if (!now.has(i)) return `节点 ${i} 从场景走不到了`;
  for (let i = (before.nodes ?? []).length; i < (after.nodes ?? []).length; i += 1) if (!now.has(i)) return `新节点 ${i} 没挂上`;
  return null;
}

// ---- 收一张表之前的对账 ----

/** 摆的地方差多少算一样：平移照模型对角线（另加坐标大小的零头），三根轴照轴长。比表里的一步小，比乘出来的零头大。 */
const SLIP = 2e-6, FAR = 1e-12;
/** 两个矩阵差得出来吗；有一个不是数的也算差。 */
function apart(wanted, got, size) {
  for (let c = 0; c < 4; c += 1) {
    const [x, y, z] = [0, 1, 2].map((r) => wanted[c * 4 + r]), long = Math.hypot(x, y, z);
    const off = Math.hypot(got[c * 4] - x, got[c * 4 + 1] - y, got[c * 4 + 2] - z);
    if (!(off <= (c < 3 ? SLIP * long : SLIP * size + FAR * long))) return true;
  }
  return false;
}

/** 每个节点归哪一件：自己没归件的（骨头、垫的那层、相机）算最近的上一层那一件，再往上没有的算整个模型。 */
function ownersIn(json, documents) {
  const own = new Map([...documents].flatMap(([path, data]) => (path === MODEL ? [] : data.nodes.map((i) => [i, path]))));
  const out = new Map();
  for (const [i, up] of parentsIn(json)) out.set(i, own.get(i) ?? out.get(up) ?? MODEL);
  return out;
}

/** 每个节点摆在该在的地方：它那一件的改动连上面各层的，乘在原来的世界矩阵前面。→ 不对的是哪一件，都对为 null。 */
function misplaced({ json, owners }, edits, table, after) {
  const size = sizeOf(table.get(MODEL)) || 1;
  const shifts = new Map(); // 一件连它上面的改动
  const shift = (path) => {
    if (!shifts.has(path)) {
      const data = edits.get(path), own = shiftOf(data, data.box.center);
      const above = path === MODEL ? null : shift(data.up === null ? MODEL : `parts/${data.up}`);
      shifts.set(path, above && own ? times(above, own) : above ?? own);
    }
    return shifts.get(path);
  };
  const was = worlds(json), now = worlds(after);
  for (const [i, node] of (json.nodes ?? []).entries()) {
    const path = owners.get(i);
    // 默认场景里走不到的，谁也不动它。
    if (path === undefined) {
      if (canon(node) !== canon(after.nodes[i])) return MODEL;
    } else if (apart(times(shift(path) ?? IDENTITY, was.get(i)), now.get(i) ?? [], size)) return path;
  }
  return null;
}

const without = (object, keys) => Object.fromEntries(Object.entries(object ?? {}).filter(([key]) => !keys.includes(key)));
const PBR = Object.freeze({ color: 'baseColorFactor', rough: 'roughnessFactor', metal: 'metallicFactor', plain: 'baseColorTexture' });
/** 一份材质照 `look` 换过以后对不对：说到的几样是要的数，别的（连透明度）一字不差。 */
function worn(before = {}, after = {}, look) {
  const [a, b] = [before, after].map((one) => one.pbrMetallicRoughness ?? {});
  const said = Object.keys(look);
  const rest = (one, pbr) => canon([without(one, ['pbrMetallicRoughness']), without(pbr, said.map((key) => PBR[key]))]);
  return rest(before, a) === rest(after, b)
    && (look.color === undefined || (toHex(b.baseColorFactor ?? [1, 1, 1]) === look.color && (a.baseColorFactor?.[3] ?? 1) === (b.baseColorFactor?.[3] ?? 1)))
    && ['rough', 'metal'].every((key) => look[key] === undefined || rounded(b[PBR[key]] ?? 1) === look[key])
    && !(look.plain && b.baseColorTexture);
}

/** 每个图元是该有的样子：换了料的照它那一件那种料现在该有的，没换的连材质（款式里指着的也算）一字不差。→ 不对的是哪一件，都对为 null。 */
function misdressed({ json, owners, units }, edits, after) {
  const want = new Map(); // 图元 → 哪几个节点上的它要换成什么样
  for (const [path, { unit }] of units) {
    const { paint } = edits.get(path);
    if (!paint) continue;
    const slots = slotsOf(unit);
    for (const mesh of unit.meshes) for (const primitive of mesh.primitives) {
      const look = paint[slots.indexOf(primitive.material ?? -1)];
      if (look) want.set(primitive, (want.get(primitive) ?? new Map()).set(mesh.node, look));
    }
  }
  const same = (a, b) => canon(a) === canon(b);
  const changed = new Set((json.materials ?? []).flatMap((one, i) => (same(one, after.materials[i]) ? [] : [i])));
  const replaced = new Set(); // 有人要换掉的几份材质
  const used = new Set();
  const seen = new Map(); // 同一对网格比过的不再比：共用网格的件多
  for (const [i, node] of (json.nodes ?? []).entries()) {
    if (node.mesh === undefined) continue;
    used.add(node.mesh);
    const path = owners.get(i) ?? MODEL;
    const [a, b] = [json.meshes[node.mesh], after.meshes[after.nodes[i].mesh]];
    if (!b || a.primitives.length !== b.primitives.length) return path;
    const looks = a.primitives.map((primitive) => want.get(primitive)?.get(i));
    const key = `${node.mesh} ${after.nodes[i].mesh} ${JSON.stringify(looks)}`;
    if (!seen.has(key)) {
      seen.set(key, same(without(a, ['primitives']), without(b, ['primitives'])) && a.primitives.every((was, k) => {
        const now = b.primitives[k], look = looks[k];
        if (!look) return same(was, now) && ![was.material, ...(was.extensions?.KHR_materials_variants?.mappings ?? []).map((one) => one.material)].some((m) => changed.has(m));
        replaced.add(was.material);
        return same(without(look.plain ? uncolored(was) : was, ['material']), without(now, ['material'])) && worn(json.materials?.[was.material], after.materials?.[now.material], look);
      }));
    }
    if (!seen.get(key)) return path;
  }
  // 没有节点用着的网格、没有谁要换的材质，也不许变。
  return (json.meshes ?? []).every((mesh, i) => used.has(i) || same(mesh, after.meshes[i])) && [...changed].every((i) => replaced.has(i)) ? null : MODEL;
}

/**
 * 这张表收不收得 → 对得上回 null，不然 { path（哪一件）, what }。五道：
 * 1. 认的那半和照原件认出来的一字不差；2. 放回去的那份读得开；3. 只动了该动的那几样；
 * 4. 每个节点摆在该在的地方；5. 每个图元是该有的样子。本来就放不回的件由 put 抛（带 why、path）。
 * `hash`：认原件时用的整段哈希。
 */
export function misfit(original, table, { hash, placing = put }) {
  const known = recognise(original, hash);
  const { json, documents } = known;
  known.signs ??= new Map([...documents].map(([path, data]) => [path, canon(data)]));
  for (const path of new Set([...documents.keys(), ...table.keys()])) {
    if (!documents.has(path) || !table.has(path) || known.signs.get(path) !== canon(factsIn(table.get(path)))) return { path, what: '认的那半和原件对不上' };
  }
  const out = placing(json, table);
  // 写进文件再读回来的那份：存不下的数（NaN、无穷大）在这儿现形。
  const { json: after, problem } = readGlb(writeGlb(original, out));
  if (problem) return { path: MODEL, what: problem };
  const moved = strayed(json, after);
  if (moved) return { path: MODEL, what: moved };
  if (table.get(MODEL).over) return null; // 超限的没认件，改动 put 就不收
  known.owners ??= ownersIn(json, documents);
  known.units ??= unitsIn(json);
  const size = sizeOf(table.get(MODEL));
  const edits = new Map([...table].map(([path, data]) => [path, tidy(data, size)]));
  const off = misplaced(known, edits, table, after);
  if (off) return { path: off, what: '放回去以后摆的地方不对' };
  const wrong = misdressed(known, edits, after);
  return wrong ? { path: wrong, what: '放回去以后样子不对' } : null;
}
