// 原件 ＋ 零件表 → 写进用户文件的那份字节，和收一张表之前的对账。写 .glb 出字节只有 build 这一处，放回只有 put 这一个口。
import { editsByPath, factsIn, factsOf, nowOf, put } from './edit.mjs';
import { readGlb, writeGlb } from './glb.mjs';
import { formOf } from './parts.mjs';

/** 照原件放一遍。什么都没改的，回来就是原件那一份字节。 */
export function build(original, table, placing = put) {
  const { json } = readGlb(original);
  const out = placing(json, table);
  return JSON.stringify(out) === JSON.stringify(json) ? original : writeGlb(original, out);
}

/** 键排好序的文字：记录里存过一遍的（-0 成 0、没有的项没了）和刚认出来的算一样。 */
const canon = (value) => JSON.stringify(value, (key, one) => (one && typeof one === 'object' && !Array.isArray(one) ? Object.fromEntries(Object.keys(one).sort().map((k) => [k, one[k]])) : one));
const close = (a, b, slack) => a.length === b.length && a.every((v, k) => Math.abs(v - b[k]) <= slack);
const largest = (list) => Math.max(1, ...list.map(Math.abs));

/**
 * 两张「现在什么样」说不说的是一回事 → 对不上的几处 { path, what, a, b }。外框的数两边都只留 6 位有效数字，差在末位的算一样。
 * `loose`：形状指纹不比的那几件（{@link aboveEdits}）。
 */
export function differences(a, b, { loose = new Set() } = {}) {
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
    for (const key of ['center', 'size']) {
      if (!close(x.box[key], y.box[key], 2e-5 * Math.max(diag, largest(x.box[key])))) say(`box.${key}`, x.box[key], y.box[key]);
    }
    if (Boolean(x.stand) !== Boolean(y.stand) || (x.stand && !close(x.stand, y.stand, 2e-6 * largest(x.stand)))) say('stand', x.stand, y.stand);
    const pieces = (own) => (own ?? []).map((one) => `${one.shape}/${one.skin ? 'skin' : ''}`).join();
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

/**
 * 这张表收不收得 → 对得上回 null，不然 { path（哪一件）, what }。三道：认的那半和照原件认出来的一字不差；
 * 放回去只动了该动的那几样；放回去的那份重新认一遍，和要写的这张说的是一回事。本来就放不回的件由 put 抛（带 why、path）。
 * `hash`：认原件时用的整段哈希。
 */
export function misfit(original, table, { hash, placing = put }) {
  const read = readGlb(original);
  const src = hash(original), form = hash(formOf(read.json));
  const recognised = (json, bin) => factsOf(json, { src, form, bin, hash });
  const facts = recognised(read.json, read.bin);
  for (const path of new Set([...facts.keys(), ...table.keys()])) {
    if (!facts.has(path) || !table.has(path) || canon(factsIn(facts.get(path))) !== canon(factsIn(table.get(path)))) return { path, what: '认的那半和原件对不上' };
  }
  const bytes = build(original, table, placing);
  if (bytes === original) return null;
  const written = readGlb(bytes);
  if (written.problem) return { path: 'model', what: written.problem };
  const moved = strayed(read.json, written.json);
  if (moved) return { path: 'model', what: moved };
  const [different] = differences(nowOf(table), nowOf(recognised(written.json, written.bin)), { loose: aboveEdits(table) });
  return different ? { path: different.path, what: `放回去以后 ${different.what} 对不上` } : null;
}
