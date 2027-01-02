// 改一份 .glb：读零件表、把改动放回文件，和两者之间的「现在什么样」。插件写用户 .glb 只有 put 这一个口。
// 文件 ＝ 原件 ＋ 改的：每次都从原件重新放一遍；只追加、只改值，不删、不重排。模块、页面、后台画图同一份：纯函数，不引 node:。
//
// 零件表的两半：认的（factsOf 照原件认，别人一律不写）和改的（move rotate scale paint）。读的人一律过 nowOf。
import { contentsOf } from './shape.mjs';
import {
  HOLDER, IDENTITY, MOST_BYTES, drivenIn, inverse, join, localOf, measured, moved, parentsIn, placing, relative, rounded, tableOf, throughHolders, times, trimClips, unitsOf, worlds,
} from './parts.mjs';

export const MODEL = 'model';
/** 认法的号，记在 `model` 那一份上：认的那半的算法变了就加一。没写的是 1（第一、二段认的）。 */
export const RULES = 3;
/** 认法不同的两版比不了的几项：样子指纹、外框、摆法是跟着认法算出来的（最早的没记摆法）。 */
export const UNCHECKED = Object.freeze(['finish', 'box', 'moved']);
/** 改的那四样，别的都是照文件认出来的。 */
export const EDITS = Object.freeze(['move', 'rotate', 'scale', 'paint']);
const SCALE = Object.freeze([0.01, 100]);
/** 一件里自己的网格记几片；再多的合成一片（装得进一份文档）。 */
const MOST_PIECES = 24;
export const REFUSALS = Object.freeze({
  carrier: '它连着骨骼，单挪不了',
  sheared: '它的上一层是歪着缩的，这样转写不回文件',
  flat: '它的上一层缩成了零，挪不了',
  scenes: '这个模型有几个场景共用着最上面那几件，整个挪不了',
  over: '件数太多的模型改不了',
  missing: '这张零件表和文件对不上',
  bad: '改动的数不对',
});

function refuse(why, path, detail) {
  const error = new Error(detail ? `${REFUSALS[why]}：${detail}` : REFUSALS[why]);
  error.why = why;
  error.path = path;
  return error;
}

const idOf = (path) => Number(path.slice('parts/'.length));
const exact = (v) => (Number.isFinite(v) ? Number(v.toPrecision(9)) + 0 : 0);
const isIdentity = (m, slack) => m.every((v, k) => Math.abs(v - IDENTITY[k]) < slack);
const both = (a, b) => (a && b ? times(a, b) : (a ?? b));

/** 短指纹：只在表里自己比自己用，不为防人。 */
function digest(value) {
  const text = JSON.stringify(value);
  let a = 0x811c9dc5, b = 0x01000193;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ (c + i), 0x85ebca6b);
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

// ---- 颜色 ----

export const toHex = (linear) => `#${linear.slice(0, 3).map((v) => {
  const s = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
  return Math.round(Math.min(1, Math.max(0, s)) * 255).toString(16).padStart(2, '0');
}).join('')}`;
const toLinear = (hex) => [1, 3, 5].map((i) => {
  const s = parseInt(hex.slice(i, i + 2), 16) / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
});
const oldMaterial = (material) => Boolean(material?.extensions?.KHR_materials_pbrSpecularGlossiness);

// ---- 换不了的料 ----

// 放回去做不到忠实的，认的时候就说不行（looks[k].fixed），不在放回时想办法圆。几样同时中的取靠前的。
const FIXED = Object.freeze({
  old: '这种老材质改不了颜色，换个软件重新导出就行',
  variants: '这种料有好几款颜色，换了色切款就失灵，改不了',
  driven: '这种料的颜色、质感由动画管着，改不了',
});
const KEEP = '花纹去不掉：透明是花纹带来的，去掉就成实心的一片';
/** 这一种料换不了色的那句话；换得了的 null。 */
export const fixedOf = (look) => (look?.fixed ? FIXED[look.fixed] : null);
/** 在这种料上写这一样收不收：不收的回那句话。人、助手、放回同一句判断。 */
export const refusedPaint = (look, field, value) => fixedOf(look) ?? (field === 'plain' && value === true && look?.keep ? KEEP : null);

/** 指针动画管着颜色、质感的几份材质。 */
const drivenMaterials = (json) => new Set((json.animations ?? []).flatMap((animation) => (animation.channels ?? []).flatMap(({ target }) => {
  const found = /^\/materials\/(\d+)\//.exec(target.extensions?.KHR_animation_pointer?.pointer ?? '');
  return found ? [Number(found[1])] : [];
})));
const variantsOf = (primitive) => primitive.extensions?.KHR_materials_variants?.mappings ?? [];

/** 花纹图一定不透明吗：贴图的几个来源（正主和垫着的）都写着是 JPEG 才算。 */
function opaquePicture(json, info) {
  const texture = json.textures?.[info.index];
  const sources = [texture?.source, ...Object.values(texture?.extensions ?? {}).map((one) => one?.source)].filter((i) => i !== undefined);
  return sources.length > 0 && sources.every((i) => {
    const image = json.images?.[i];
    return image?.mimeType === 'image/jpeg' || String(image?.uri ?? '').startsWith('data:image/jpeg');
  });
}

/** 去掉表里另记着的几样（颜色、粗糙、金属、花纹图、顶点颜色）的那份描述：样子指纹照它认。透明度留着。 */
function undressed(json) {
  const material = (one) => {
    if (oldMaterial(one)) return one;
    const { pbrMetallicRoughness, ...rest } = one;
    const { baseColorFactor, roughnessFactor, metallicFactor, baseColorTexture, ...pbr } = pbrMetallicRoughness ?? {};
    if (baseColorFactor && baseColorFactor[3] !== 1) pbr.alpha = baseColorFactor[3];
    return Object.keys(pbr).length ? { ...rest, pbrMetallicRoughness: pbr } : rest;
  };
  return {
    ...json,
    materials: (json.materials ?? []).map(material),
    meshes: (json.meshes ?? []).map((mesh) => ({ ...mesh, primitives: mesh.primitives.map(uncolored) })),
  };
}
/** 一个图元去掉顶点颜色（只动引用，数据照旧在）。没有的原样回。 */
export function uncolored(primitive) {
  if (primitive.attributes.COLOR_0 === undefined) return primitive;
  const without = ({ COLOR_0, ...rest }) => rest;
  const out = { ...primitive, attributes: without(primitive.attributes) };
  if (primitive.targets) out.targets = primitive.targets.map(without);
  const draco = primitive.extensions?.KHR_draco_mesh_compression;
  if (draco) out.extensions = { ...primitive.extensions, KHR_draco_mesh_compression: { ...draco, attributes: without(draco.attributes) } };
  return out;
}

// ---- 件和节点 ----

/** → Map：路径 → { unit, upper（上一层那件的路径，整个模型是 null） }，上一层在前。 */
export function unitsIn(json) {
  const out = new Map([[MODEL, { unit: unitsOf(json), upper: null }]]);
  const queue = [MODEL];
  for (let n = 0; n < queue.length; n += 1) {
    for (const kid of out.get(queue[n]).unit.kids) {
      const path = `parts/${kid.obj}`;
      out.set(path, { unit: kid, upper: queue[n] });
      queue.push(path);
    }
  }
  return out;
}

/** 一件用着的几种料，照出现的先后；没写材质的算一种（-1）。 */
export const slotsOf = (unit) => [...new Set(unit.meshes.flatMap((mesh) => mesh.primitives.map((p) => p.material ?? -1)))];

/** 一件最上面的那个节点（改动乘在它上面）。 */
function topOf(unit, parents, nodes) {
  const mine = new Set(unit.nodes);
  const above = (i) => {
    let at = parents.get(i);
    while (at !== -1 && at !== undefined && throughHolders(nodes, [at])[0] !== at) at = parents.get(at);
    return at;
  };
  return unit.nodes.find((i) => !mine.has(above(i)));
}

/**
 * 单挪哪几件会把骨架扯开：→ `movable(最上面那个节点)`。挪一个节点，挂在它底下的关节跟着走；带蒙皮的网格只跟关节走，
 * 所以一片蒙皮网格和它用的关节要么全在它底下、要么全不在。关节自己不能当被挪的那个。
 */
function movers(json, parents) {
  const joints = new Set((json.skins ?? []).flatMap((skin) => skin.joints));
  const skinned = (json.nodes ?? []).flatMap((node, i) => (node.skin !== undefined && node.mesh !== undefined && parents.has(i) ? [[i, json.skins[node.skin].joints]] : []));
  return (top) => {
    if (joints.has(top)) return false;
    if (!skinned.length) return true;
    const under = new Set([top]);
    for (const i of under) for (const child of json.nodes[i].children ?? []) under.add(child);
    return skinned.every(([i, used]) => (under.has(i) ? used.every((joint) => under.has(joint)) : !used.some((joint) => under.has(joint))));
  };
}

// ---- 读 ----

function lookOf(json, slot, unit, contents, driven) {
  const material = json.materials?.[slot] ?? {};
  const pbr = material.pbrMetallicRoughness ?? {};
  const worn = unit.meshes.flatMap((mesh) => mesh.primitives.filter((p) => (p.material ?? -1) === slot));
  const colors = worn.flatMap((p) => (p.attributes.COLOR_0 !== undefined ? [p.attributes.COLOR_0] : []));
  const fixed = oldMaterial(material) ? 'old' : worn.some((p) => variantsOf(p).length) ? 'variants' : driven.has(slot) ? 'driven' : null;
  // 镂空、半透明的料，透明要是花纹带来的，去掉花纹就成了实心的一片。
  const keep = ['MASK', 'BLEND'].includes(material.alphaMode) && (colors.some((i) => json.accessors[i].type === 'VEC4')
    || Boolean(pbr.baseColorTexture && !opaquePicture(json, pbr.baseColorTexture)));
  let pic;
  if (pbr.baseColorTexture || colors.length) {
    const picture = contents && (pbr.baseColorTexture ? contents.plain({ baseColorTexture: pbr.baseColorTexture }) : '');
    const painted = contents && colors.map((i) => contents.accessor(i));
    pic = contents && picture !== null && painted.every((one) => one !== null) ? digest([picture, painted]) : true;
  }
  return {
    color: toHex(pbr.baseColorFactor ?? [1, 1, 1, 1]), rough: rounded(pbr.roughnessFactor ?? 1), metal: rounded(pbr.metallicFactor ?? 1),
    ...(pic ? { pic } : {}), ...(fixed ? { fixed } : {}), ...(keep ? { keep } : {}),
  };
}

const MOVES = new Set(['TRANSLATION', 'ROTATION', 'SCALE']);
/** 一件自己的网格：相对这一件的摆法（0 是没有；带骨骼的照骨头摆，认不出的当 0）、自己坐标里的外框、形状指纹。 */
function piecesOf(json, unit, parents, contents, { placed, world }) {
  // 带骨骼的一片：parts.mjs 说它在模型坐标里摆在哪，换成相对这一件的。
  const bound = (mesh, box) => {
    const matrix = placed(mesh, box);
    if (!matrix || unit.obj === null) return matrix;
    const back = inverse(world.get(unit.obj));
    return back && times(back, matrix);
  };
  const pieces = unit.meshes.map((mesh) => {
    const node = json.nodes[mesh.node];
    const box = mesh.primitives.reduce((sum, p) => join(sum, measured(json, p).box), null);
    let shape;
    if (contents) {
      const copies = Object.entries(node.extensions?.EXT_mesh_gpu_instancing?.attributes ?? {}).filter(([key]) => MOVES.has(key)).sort();
      const got = [contents.mesh(node.mesh), ...copies.map(([key, i]) => { const data = contents.accessor(i); return data && `${key}:${data}`; })];
      if (got.every((one) => one !== null)) shape = digest([node.weights ?? null, ...got]);
    }
    const r = mesh.skinned ? bound(mesh, box) : relative(json, parents, unit.obj, mesh.node);
    return { r: !r || isIdentity(r, 1e-9) ? 0 : r.map(exact), box, ...(shape ? { shape } : {}) };
  });
  if (pieces.length <= MOST_PIECES) return pieces;
  const box = pieces.reduce((sum, one) => join(sum, one.r ? moved(one.box, one.r) : one.box), null);
  const whole = pieces.every((one) => one.shape) ? digest(pieces.map((one) => [one.r, one.shape])) : undefined;
  return [{ r: 0, box, ...(whole ? { shape: whole } : {}) }];
}

const bytesOf = (data) => new TextEncoder().encode(JSON.stringify(data)).length;

/**
 * 每种料占着自己的哪几片，记成一个数：第几片各算一个散列值，加起来。两种料改成一样时直接相加，
 * 和「本来就是一种料」算出同一个数。
 */
function spreadOf(unit, slots) {
  const out = slots.map(() => 0);
  let at = 0;
  for (const mesh of unit.meshes) {
    for (const p of mesh.primitives) out[slots.indexOf(p.material ?? -1)] += Math.imul((at += 1), 0x9e3779b1) >>> 0;
  }
  return out;
}

/**
 * 读一份原件：今天的零件表（parts.mjs 的 tableOf），每件另记 `own`（自己的网格）、`stand`（相对上一层那件的摆法）、
 * `looks`（几种料现在什么色）、`spread`（哪一片用哪一种）、`skinned`、`carrier`（单挪不了时动哪一件，null 是整个模型）、`shared`。
 * `finish` 记的是去掉 `looks` 那几样的；完整的由 nowOf 合上现在的 looks。`bareShape`：不算自己和底下几件摆在哪的形状指纹，比两版用。超限的只有 model，什么都不另记。
 */
export function factsOf(json, { src = '', form = '', bin = null, hash = null } = {}) {
  const table = tableOf(json, { src, form, bin, hash, worn: hash ? undressed(json) : null });
  table.get(MODEL).rules = RULES;
  // 超限的什么都不另记（没有 looks 可合），样子指纹得认全：换了颜色照样比得出来。
  const over = (model) => {
    const whole = tableOf(json, { src, form, bin, hash }).get(MODEL);
    return new Map([[MODEL, { ...model, ...(whole.finish ? { finish: whole.finish } : {}), over: true }]]);
  };
  if (table.get(MODEL).over) return over(table.get(MODEL));
  const units = unitsIn(json);
  const parents = parentsIn(json);
  const contents = hash ? contentsOf(json, bin, hash) : null;
  const world = worlds(json);
  const about = { world, placed: placing(json, bin, world) };
  const movable = movers(json, parents);
  const users = new Map(); // 材质 → 用着它的几件
  for (const [path, { unit }] of units) {
    for (const slot of slotsOf(unit)) if (slot >= 0) users.set(slot, (users.get(slot) ?? new Set()).add(path));
  }
  const can = new Map([...units].map(([path, { unit }]) => [path, path === MODEL || movable(topOf(unit, parents, json.nodes))]));
  const driven = drivenMaterials(json);
  const unread = new Set(); // 花纹图的内容取不到的几件和它们上面的：变没变不知道，不记样子指纹
  for (const [path, { unit }] of [...units].reverse()) {
    const blind = slotsOf(unit).some((slot) => lookOf(json, slot, unit, contents, driven).pic === true);
    if (blind || unit.kids.some((kid) => unread.has(`parts/${kid.obj}`))) unread.add(path);
  }
  for (const [path, { unit, upper }] of units) {
    const data = table.get(path);
    const slots = slotsOf(unit);
    const own = piecesOf(json, unit, parents, contents, about);
    const others = new Set(slots.flatMap((slot) => [...(users.get(slot) ?? [])]));
    others.delete(path);
    const more = { own, looks: slots.map((slot) => lookOf(json, slot, unit, contents, driven)), spread: spreadOf(unit, slots) };
    if (unit.obj !== null) more.stand = relative(json, parents, path === MODEL ? null : units.get(upper).unit.obj, unit.obj).map(exact);
    if (unit.meshes.some((mesh) => mesh.skinned)) more.skinned = true;
    if (others.size) more.shared = others.size;
    if (!can.get(path)) {
      let at = upper;
      while (!can.get(at)) at = units.get(at).upper;
      more.carrier = at === MODEL ? null : idOf(at);
    }
    const whole = { ...data, ...more };
    if (unread.has(path)) delete whole.finish;
    table.set(path, whole);
  }
  const model = table.get(MODEL);
  trimClips(model);
  if ([...table.values()].some((data) => bytesOf(data) > MOST_BYTES)) {
    const { own, looks, spread, stand, skinned, shared, ...bare } = model;
    return over(bare);
  }
  return table;
}

// ---- 改动的矩阵 ----

const translation = ([x, y, z]) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
/** 度 → 矩阵：R = Ry·Rx·Rz。 */
function spin([x, y, z]) {
  const [cx, sx, cy, sy, cz, sz] = [x, y, z].flatMap((d) => [Math.cos((d * Math.PI) / 180), Math.sin((d * Math.PI) / 180)]);
  const Y = [cy, 0, -sy, 0, 0, 1, 0, 0, sy, 0, cy, 0, 0, 0, 0, 1];
  const X = [1, 0, 0, 0, 0, cx, sx, 0, 0, -sx, cx, 0, 0, 0, 0, 1];
  const Z = [cz, sz, 0, 0, -sz, cz, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  return times(times(Y, X), Z);
}

/** 一件的改动 → 模型坐标里的一个矩阵 T(c + move)·R·S·T(−c)；没有挪、转、缩的 null。`center`：原件里这一件连底下的外框中心。 */
export function shiftOf({ move, rotate, scale }, center) {
  if (!move && !rotate && scale === undefined) return null;
  const m = spin(rotate ?? [0, 0, 0]).map((v, k) => (k < 12 && k % 4 < 3 ? v * (scale ?? 1) : v));
  for (let k = 0; k < 3; k += 1) m[12 + k] = center[k] + (move?.[k] ?? 0) - (m[k] * center[0] + m[4 + k] * center[1] + m[8 + k] * center[2]);
  return m;
}

// ---- 改的那半 ----

export const factsIn = (data) => {
  const { move, rotate, scale, paint, ...facts } = data;
  return facts;
};
export const editsOf = (data) => Object.fromEntries(EDITS.filter((key) => data?.[key] !== undefined).map((key) => [key, data[key]]));
/** 一张表里改过的几件：路径 → 改的那几样。 */
export const editsByPath = (table) => new Map([...table].flatMap(([path, data]) => {
  const edits = editsOf(data);
  return Object.keys(edits).length ? [[path, edits]] : [];
}));

/** 整个模型的对角线：挪多少算零头照它定。`data`：model 那一份。 */
export const sizeOf = (data) => Math.hypot(...(data?.box?.size ?? []));
// 数归到文件存得下的步长上：都大过 put 写节点时当「没变」的门槛（下面的 SLACK、TURNED、SHIFTED），留下的改动一定写得出字节。
const PLACES = Object.freeze({ rotate: 3, scale: 5 });
/** 小数位归整（不留一串零头）；`-0` 记成 0。 */
const snap = (v, places) => Number(v.toFixed(places)) + 0;
/** 位置归到离模型对角线十万分之一最近的那一档（10 的整数次方），最细是百万分之 3.2：大过对账的容差（build.mjs），少挪一步也看得出来。大小不知道的不归。 */
const moveStep = (v, size) => (size > 0 ? snap(v, Math.min(100, Math.max(0, 5 - Math.round(Math.log10(size))))) : v + 0);
/** 三个角度合起来等于没转（整圈的、三个 180 抵掉的）。 */
const unturned = (rotate) => isIdentity(spin(rotate), 1e-9);
/** 两组角度是不是同一个朝向：同一个朝向有好几种写法（[90, 30, 0] 就是 [90, 0, -30]）。没有的当没转。 */
export const sameTurn = (a = [0, 0, 0], b = [0, 0, 0]) => {
  const other = spin(b);
  return spin(a).every((v, k) => Math.abs(v - other[k]) < 1e-9);
};

/** 数归整，和原件一样的项去掉；换不了的料记不下来。`size`：{@link sizeOf} 模型的，不知道就不归位置。 */
export function tidy(data, size = 0) {
  const { paint } = data;
  const move = data.move?.map((v) => moveStep(v, size));
  const rotate = data.rotate?.map((v) => snap(v, PLACES.rotate));
  const scale = data.scale === undefined ? undefined : snap(data.scale, PLACES.scale);
  const out = factsIn(data);
  if (move?.some((v) => v !== 0)) out.move = move;
  if (rotate && !unturned(rotate)) out.rotate = rotate;
  if (scale !== undefined && scale !== 1) out.scale = scale;
  const kept = {};
  for (const [k, entry] of Object.entries(paint ?? {})) {
    const look = out.looks?.[k];
    if (!look || look.fixed) continue;
    const one = {};
    if (entry.color !== undefined && entry.color.toLowerCase() !== look.color) one.color = entry.color.toLowerCase();
    for (const key of ['rough', 'metal']) if (entry[key] !== undefined && rounded(entry[key]) !== look[key]) one[key] = rounded(entry[key]);
    if (entry.plain && look.pic && !look.keep) one.plain = true;
    if (Object.keys(one).length) kept[k] = one;
  }
  if (Object.keys(kept).length) out.paint = kept;
  return out;
}

/** 改的那几样像不像样 → 不像的说是哪儿，像样的没有。 */
export function checkEdits(path, data) {
  try {
    check(path, data);
  } catch (error) {
    if (!error.why) throw error;
    return error.message;
  }
  return undefined;
}

function check(path, data) {
  const bad = (what) => { throw refuse('bad', path, what); };
  const three = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
  const { move, rotate, scale, paint } = data;
  if (move !== undefined && !three(move)) bad('move 要三个数');
  if (rotate !== undefined && !three(rotate)) bad('rotate 要三个数');
  if (scale !== undefined && !(Number.isFinite(scale) && scale >= SCALE[0] && scale <= SCALE[1])) bad(`scale 在 ${SCALE[0]} 到 ${SCALE[1]} 之间`);
  if (paint === undefined) return;
  if (typeof paint !== 'object' || paint === null || Array.isArray(paint)) bad('paint 照第几种料写');
  for (const [k, entry] of Object.entries(paint)) {
    if (!/^(0|[1-9]\d*)$/.test(k) || Number(k) >= (data.looks?.length ?? 0)) bad(`没有第 ${k} 种料`);
    if (typeof entry !== 'object' || entry === null) bad('一种料要写成几项');
    for (const [key, value] of Object.entries(entry)) {
      const refused = refusedPaint(data.looks[k], key, value);
      if (refused) bad(`第 ${k} 种料${data.looks[k].fixed ? '换不了色：' : ''}${refused}`);
      if (key === 'color') { if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) bad('color 写 #rrggbb'); }
      else if (key === 'rough' || key === 'metal') { if (!(Number.isFinite(value) && value >= 0 && value <= 1)) bad(`${key} 在 0 到 1 之间`); }
      else if (key === 'plain') { if (typeof value !== 'boolean') bad('plain 写 true 或 false'); }
      else bad(`认不得的一项 ${key}`);
    }
  }
}

/** 一件里一项一项（撤销照它归人）：`''` 是认的那半整个，别的是现在算数的值（没改的是默认值）。 */
export function itemsOf(data) {
  const items = new Map([['', factsIn(data)]]);
  for (const k of [0, 1, 2]) items.set(`move.${k}`, data.move?.[k] ?? 0);
  items.set('rotate', data.rotate ?? [0, 0, 0]);
  items.set('scale', data.scale ?? 1);
  (data.looks ?? []).forEach((look, k) => {
    if (look.fixed) return;
    for (const key of ['color', 'rough', 'metal']) items.set(`paint.${k}.${key}`, data.paint?.[k]?.[key] ?? look[key]);
    if (look.pic && !look.keep) items.set(`paint.${k}.plain`, data.paint?.[k]?.plain ?? false);
  });
  return items;
}

/** 一项写上去，别的不动，还没去掉和原件一样的；`value` 是 undefined 就是退回默认。 */
export function setItem(data, item, value) {
  const next = { ...data };
  const [head, k, field] = item.split('.');
  if (head === 'move') {
    next.move = [...(data.move ?? [0, 0, 0])];
    next.move[k] = value ?? 0;
  } else if (head === 'paint') {
    const entry = { ...data.paint?.[k] };
    if (value === undefined) delete entry[field];
    else entry[field] = value;
    next.paint = { ...data.paint, [k]: entry };
  } else if (value === undefined) delete next[head];
  else next[head] = value;
  return next;
}

/** 放回一项（{@link itemsOf} 的那一项）。位置不归步长，不是错：放回的都是记录里的值，收的时候（acts.mjs）已经归过。 */
export const putItem = (data, item, value) => tidy(item === '' ? { ...value, ...editsOf(data) } : setItem(data, item, value));

/**
 * 一项从 `from` 变到 `to` 的这一段，接在 `now` 上 → 新值；接不上的（颜色、糙不糙这些）`undefined`。三个值都照 {@link itemsOf} 的写法。
 * 换原件以后接着退（carry.mjs）、采纳以后接着拨（{@link dialItems}）都是它。`grown`：挪的差要跟着放大几倍；`size`：照模型归整。
 */
export function onto(item, { from, to, now }, { grown = 1, size = 0 } = {}) {
  const [head, k] = item.split('.');
  if (head === 'move') return tidy({ move: [0, 1, 2].map((n) => (n === Number(k) ? now + grown * (to - from) : 0)) }, size).move?.[k] ?? 0;
  if (head === 'scale') return tidy({ scale: (now * to) / from }).scale ?? 1;
  if (head !== 'rotate') return undefined;
  // 同一个朝向有好几种写法：没转的、原本就停在 `from` 的，照原来那三个数写。
  if (sameTurn(from, to)) return now;
  return sameTurn(from, now) ? to : tidy({ rotate: turnFrom(to, from, now) }).rotate ?? [0, 0, 0];
}

/** 面板按哪几项归、比：上面那几项里能改的（左右、高低各算一项）；认的那半不是谁改的，不算。`onto`：一段变化接在现在的上面。模块、页面、编辑器都用这一份。 */
export const dialItems = Object.freeze({
  itemsOf: (path, data) => new Map([...itemsOf(data)].filter(([item]) => item !== '')),
  putItem: (path, data, item, value) => putItem(data, item, value),
  onto: (path, item, step) => onto(item, step),
});

// ---- 现在什么样 ----

const dressedAs = (look, paint) => {
  if (!paint || look.fixed) return look;
  const { plain, ...rest } = paint;
  const out = { ...look, ...rest };
  if (plain && !look.keep) delete out.pic;
  return out;
};
const ends = (box) => [0, 1, 2].map((k) => (box ? rounded((box[k] + box[k + 3]) / 2) : 0));

// nowOf 交出来的表（认它 model 那一份）→ { edited: 里头有没有改过的, all: 整个模型那一下的矩阵 }。
const NOW = new WeakMap();
const UNMOVED = Object.freeze({ edited: false, all: null });

/**
 * 表（认的 ＋ 改的）→ 现在什么样：和认的那半同形，没有改的那四样，`box`、`shape`、`finish` 连着底下的。
 * 改动没碰到的件，外框和形状就是认出来的那几个数，一位不差。老样子的表（没有 own）、已经过过的表，原样。
 */
export function nowOf(table) {
  const model = table.get(MODEL);
  if (NOW.has(model)) return table;
  if (!model?.own) return new Map([...table].map(([path, data]) => [path, factsIn(data)]));
  const kids = new Map([...table.keys()].map((path) => [path, []]));
  const upOf = (data) => (data.up === null ? MODEL : `parts/${data.up}`);
  for (const [path, data] of table) if (path !== MODEL) kids.get(upOf(data)).push(path);
  for (const list of kids.values()) list.sort((a, b) => table.get(a).at - table.get(b).at);
  const order = [MODEL];
  for (let n = 0; n < order.length; n += 1) order.push(...kids.get(order[n]));

  const D = new Map(); // 这一件自己的改动
  const moveOf = new Map(); // 它和它上面的改动连起来
  const still = new Map(); // 原件里它到模型坐标
  const stand = new Map(); // 现在相对上一层那件
  const size = sizeOf(model);
  const edits = tidy(model, size);
  const all = shiftOf(edits, model.box.center);
  // 整个模型没有自己的节点时，它的改动折进最上面那几件和它自己的网格里（写进文件也是垫在所有东西上面）。
  const folded = model.stand ? null : all;
  for (const path of order) {
    const data = table.get(path);
    const up = path === MODEL ? null : upOf(data);
    still.set(path, path === MODEL ? (data.stand ?? IDENTITY) : times(still.get(up), data.stand));
    const back = up === null ? IDENTITY : inverse(still.get(up));
    const own = path === MODEL ? all : data.carrier === undefined && back ? shiftOf(tidy(data, size), data.box.center) : null;
    D.set(path, own);
    moveOf.set(path, path === MODEL ? own : both(moveOf.get(up), own));
    let now = data.stand;
    if (path === MODEL) now = data.stand && both(all, data.stand);
    else {
      if (own) now = times(times(times(back, own), still.get(up)), data.stand);
      if (up === MODEL) now = both(folded, now);
    }
    stand.set(path, now);
  }

  const below = new Set(); // 底下有件挪过的
  for (const path of [...order].reverse()) {
    if (path !== MODEL && (D.get(path) || below.has(path))) below.add(upOf(table.get(path)));
  }
  const inner = new Map(); // 自己坐标里的框
  const outer = new Map(); // 模型坐标里的框
  const shapes = new Map();
  const finishes = new Map();
  const out = new Map();
  for (const path of [...order].reverse()) {
    const data = table.get(path);
    const now = factsIn(data);
    now.looks = data.looks.map((look, k) => dressedAs(look, data.paint?.[k]));
    const mine = data.own;
    const here = path === MODEL && folded ? mine.map((piece) => ({ ...piece, r: times(folded, piece.r || IDENTITY).map(exact) })) : mine;
    const world = path === MODEL && !data.stand ? IDENTITY : both(moveOf.get(path), still.get(path));
    let own = null;
    let whole = null;
    // 整个模型的大小照模型坐标量（和认的时候一样）：它自己的框先乘到模型坐标再包。
    const frame = path === MODEL ? (stand.get(path) ?? IDENTITY) : IDENTITY;
    const framed = (r) => (path === MODEL ? times(frame, r || IDENTITY) : r);
    for (const piece of here) {
      const r = framed(piece.r);
      own = join(own, r ? moved(piece.box, r) : piece.box);
      whole = join(whole, moved(piece.box, piece.r ? times(world, piece.r) : world));
    }
    for (const kid of kids.get(path)) {
      own = join(own, moved(inner.get(kid), framed(stand.get(kid))));
      whole = join(whole, outer.get(kid));
    }
    inner.set(path, own);
    outer.set(path, whole);
    if (moveOf.get(path) || below.has(path)) {
      // 别的件照自己的轴量、带上到上一层的缩放；整个模型已经在模型坐标里了。
      const m = path === MODEL ? IDENTITY : (stand.get(path) ?? IDENTITY);
      const size = [0, 1, 2].map((c) => (own ? rounded((own[c + 3] - own[c]) * Math.hypot(m[c * 4], m[c * 4 + 1], m[c * 4 + 2])) : 0));
      now.box = { center: ends(whole), size };
    }
    let shape = data.shape;
    if (shape && below.has(path)) {
      const snap = (matrix) => matrix.map((v) => (Math.abs(v) < 1e-9 ? 0 : rounded(v)));
      const pieces = mine.map((piece) => piece.shape && [snap(piece.r || IDENTITY), piece.shape]);
      const under = kids.get(path).map((kid) => {
        const one = table.get(kid);
        const placed = D.get(kid) ? times(times(times(inverse(still.get(path)), D.get(kid)), still.get(path)), one.stand) : one.stand;
        return shapes.get(kid) && [snap(placed), shapes.get(kid)];
      });
      shape = [...pieces, ...under].every(Boolean) ? digest([pieces, under]) : undefined;
      if (shape) now.shape = shape;
      else delete now.shape;
    }
    shapes.set(path, shape);
    if (data.finish) {
      const worn = new Map(); // 长什么样 → 占着哪几片
      now.looks.forEach((look, k) => {
        const key = JSON.stringify(look);
        worn.set(key, (worn.get(key) ?? 0) + data.spread[k]);
      });
      const finish = digest([data.finish, [...worn].sort(), kids.get(path).map((kid) => finishes.get(kid))]);
      finishes.set(path, finish);
      now.finish = finish;
    }
    if (data.stand && (D.get(path) || (folded && path !== MODEL && data.up === null) || (path === MODEL && all))) now.stand = stand.get(path).map(exact);
    if (here !== mine) now.own = here;
    out.set(path, now);
  }
  NOW.set(out.get(MODEL), { edited: editsByPath(table).size > 0, all });
  return new Map([...table.keys()].map((path) => [path, out.get(path)]));
}

// ---- 两版比 ----

const rulesOf = (table) => table.get(MODEL)?.rules ?? 1;
/** 这张表是从前的认法认的：要用现在的话，照原件重认。 */
export const stale = (table) => rulesOf(table) < RULES;
/**
 * 两张表要比（比两版、批注跟一步）→ { before, after（都过了 nowOf）, unchecked }。
 * 同一份原件而一边认法老的，认的照新认的那边取，改的还是自己的。`unchecked`：借不着、两边认法号还是不同时，
 * 不能拿来比的几项（{@link UNCHECKED}）；号一样是空的。
 */
export function aligned(before, after) {
  let [a, b] = [before, after];
  if (before.get(MODEL)?.src === after.get(MODEL)?.src) {
    const borrowed = (table, from) => (NOW.has(from.get(MODEL)) || rulesOf(table) >= rulesOf(from) ? table : new Map([...table].map(([path, data]) => [
      path, from.has(path) ? { ...factsIn(from.get(path)), ...editsOf(data) } : data,
    ])));
    [a, b] = [borrowed(before, after), borrowed(after, before)];
  }
  return { before: nowOf(a), after: nowOf(b), unchecked: rulesOf(a) === rulesOf(b) ? [] : UNCHECKED };
}

/** `nowOf` 交出来的表里有没有改过的（`edited`）、整个模型挪了多少（`all`）。 */
export const editedIn = (now) => NOW.get(now.get(MODEL)) ?? UNMOVED;

/** 摆的地方差多少算一样：平移照模型对角线（另加坐标大小的零头），三根轴照轴长。比表里的一步小，比乘出来的零头大。对账和比两版同一个口径。 */
const SLIP = 2e-6, FAR = 1e-12;
/** 两个矩阵差得出来吗；有一个不是数的也算差。 */
export function apart(wanted, got, size) {
  for (let c = 0; c < 4; c += 1) {
    const [x, y, z] = [0, 1, 2].map((r) => wanted[c * 4 + r]), long = Math.hypot(x, y, z);
    const off = Math.hypot(got[c * 4] - x, got[c * 4 + 1] - y, got[c * 4 + 2] - z);
    if (!(off <= (c < 3 ? SLIP * long : SLIP * size + FAR * long))) return true;
  }
  return false;
}

/** 两个外框一不一样：差在上面那个口径以内的是六位有效数进位的零头。有一边没有的，都没有才算一样。 */
export function sameBox(a, b, size) {
  if (!a || !b) return !a && !b;
  return ['center', 'size'].every((key) => a[key].every((v, k) => Math.abs(v - b[key][k]) <= SLIP * size));
}

/** 一件相对上一层摆在哪，不算整个模型那一下（`all`）：整个挪了，不能说每件都挪了。 */
function standIn(now, path) {
  const data = now.get(path), { all } = editedIn(now);
  return all && !now.get(MODEL).stand && data.up === null ? times(inverse(all), data.stand) : data.stand;
}
const rotationOf = (m) => {
  const size = lengths(m);
  return m.map((v, k) => (k < 12 && k % 4 < 3 ? v / (size[k >> 2] || 1) : v));
};
const grown = (m) => Math.cbrt(Math.abs(determinant(m)));
/** 一件的上一层到模型坐标（`now`：过过 nowOf 的；`top`：最上面那几件的上一层）。 */
export function above(now, path, top) {
  let out = IDENTITY, { up } = now.get(path);
  if (path === MODEL) return out;
  if (up === null) return top;
  for (; up !== null; up = now.get(`parts/${up}`).up) out = times(now.get(`parts/${up}`).stand, out);
  return both(now.get(MODEL).stand, out);
}

/**
 * 两张 nowOf 的表里同一件（`from` → `to`）摆法变没变 → null 或 { moved: true, by: 中心挪了多少, times?: 大了几倍, turned?: 转了几度 }。
 * 照相对上一层的摆法认：跟着上一层走的不算挪。没有 stand 的（老表；换过原件的整个模型）回 undefined。
 * 同一份原件的，整个模型那一下只记在整个模型上；换过原件的，那一下已经写进各件的摆法里了，照看到的比。
 */
export function motionOf(before, after, from, to = from) {
  const same = before.get(MODEL).src === after.get(MODEL).src;
  if (from === MODEL && before.get(MODEL).own && after.get(MODEL).own && !(before.get(MODEL).stand && after.get(MODEL).stand)) {
    if (!same) return undefined;
    const [a, b] = [editedIn(before).all ?? IDENTITY, editedIn(after).all ?? IDENTITY];
    return apart(a, b, sizeOf(after.get(MODEL)) || 1) ? { moved: true } : null;
  }
  if (!before.get(from)?.stand || !after.get(to)?.stand) return undefined;
  const [a, b] = same ? [standIn(before, from), standIn(after, to)] : [before.get(from).stand, after.get(to).stand];
  const diagonal = sizeOf(after.get(MODEL)) || 1;
  // 差多少在模型坐标里看，和对账一把尺：上面几层、整个模型放大缩小了都一样算。
  const over = above(after, to, after.get(MODEL).stand ?? (same ? editedIn(after).all : null) ?? IDENTITY);
  if (!apart(times(over, a), times(over, b), diagonal)) return null;
  const by = after.get(to).box.center.map((v, k) => {
    const d = v - before.get(from).box.center[k];
    return Math.abs(d) <= 1e-6 * diagonal ? 0 : rounded(d);
  });
  const times_ = grown(b) / (grown(a) || 1);
  const [x, y] = [rotationOf(a), rotationOf(b)];
  const trace = [0, 1, 2, 4, 5, 6, 8, 9, 10].reduce((sum, k) => sum + x[k] * y[k], 0);
  const turned = (Math.acos(Math.max(-1, Math.min(1, (trace - 1) / 2))) * 180) / Math.PI;
  return { moved: true, by, ...(Math.abs(times_ - 1) > 1e-6 ? { times: rounded(times_) } : {}), ...(turned > 0.01 ? { turned: Math.round(turned * 100) / 100 } : {}) };
}

// ---- 放回 ----

/** 单精度存的缩放末位不齐（导出软件常见），换到上一层坐标里会歪出一点点：这么点当没歪。 */
const SLACK = 1e-6;
/** 三列两两垂直（转、挪、顺着自己三根轴缩）：写得成一个节点的矩阵。歪了的（切变）glTF 不许写。 */
function straight(m) {
  const dot = (a, b) => m[a] * m[b] + m[a + 1] * m[b + 1] + m[a + 2] * m[b + 2];
  return [[0, 4], [0, 8], [4, 8]].every(([a, b]) => Math.abs(dot(a, b)) <= SLACK * Math.sqrt(dot(a, a) * dot(b, b)));
}
const lengths = (m) => [0, 4, 8].map((k) => Math.hypot(m[k], m[k + 1], m[k + 2]));
const determinant = (m) => m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
/** 转、挪、同比缩。 */
function similar(m) {
  const [a, b, c] = lengths(m);
  return straight(m) && determinant(m) > 0 && Math.abs(b / a - 1) < SLACK && Math.abs(c / a - 1) < SLACK;
}
/** 三根轴的长度是 `scale` 的矩阵 → 四元数。 */
function quaternionOf(m, [sx, sy, sz]) {
  const [m00, m10, m20, m01, m11, m21, m02, m12, m22] = [m[0] / sx, m[1] / sx, m[2] / sx, m[4] / sy, m[5] / sy, m[6] / sy, m[8] / sz, m[9] / sz, m[10] / sz];
  const trace = m00 + m11 + m22;
  let q;
  if (trace > 0) {
    const k = 0.5 / Math.sqrt(trace + 1);
    q = [(m21 - m12) * k, (m02 - m20) * k, (m10 - m01) * k, 0.25 / k];
  } else if (m00 > m11 && m00 > m22) {
    const k = 2 * Math.sqrt(1 + m00 - m11 - m22);
    q = [0.25 * k, (m01 + m10) / k, (m02 + m20) / k, (m21 - m12) / k];
  } else if (m11 > m22) {
    const k = 2 * Math.sqrt(1 + m11 - m00 - m22);
    q = [(m01 + m10) / k, 0.25 * k, (m12 + m21) / k, (m02 - m20) / k];
  } else {
    const k = 2 * Math.sqrt(1 + m22 - m00 - m11);
    q = [(m02 + m20) / k, (m12 + m21) / k, 0.25 * k, (m10 - m01) / k];
  }
  const n = Math.hypot(...q);
  return q.map((v) => v / n);
}
/** 写节点时当「没变」的门槛：转角的正弦半值、位置和四元数相对自身大小。只为滤掉乘出来的零头。 */
const TURNED = 1e-9, SHIFTED = 1e-14;
const differs = (a, b) => a.some((v, k) => Math.abs(v - b[k]) > SHIFTED * Math.max(1, Math.abs(v), Math.abs(b[k])));

/** 节点写位置、转动、大小三样的：乘上 H，只改变了的那样。拆不成三样的回 false。 */
function composed(node, H) {
  const translationWas = node.translation ?? [0, 0, 0], rotationWas = node.rotation ?? [0, 0, 0, 1], scaleWas = node.scale ?? [1, 1, 1];
  let place, rotation = rotationWas, scale = scaleWas;
  if (similar(H)) {
    const s = Math.cbrt(determinant(H));
    const [x, y, z] = translationWas;
    place = [0, 1, 2].map((k) => H[k] * x + H[4 + k] * y + H[8 + k] * z + H[12 + k]);
    const q = quaternionOf(H, [s, s, s]);
    if (Math.hypot(q[0], q[1], q[2]) > TURNED) {
      const [ax, ay, az, aw] = q, [bx, by, bz, bw] = rotationWas;
      const got = [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz];
      const n = Math.hypot(...got);
      rotation = got.map((v) => v / n);
    }
    if (Math.abs(s - 1) > SLACK) scale = scaleWas.map((v) => v * s);
  } else {
    const L = times(H, localOf(node));
    const size = lengths(L);
    if (!straight(L) || size.some((v) => v === 0)) return false;
    if (determinant(L) < 0) size[0] = -size[0];
    place = L.slice(12, 15);
    rotation = quaternionOf(L, size);
    scale = size;
  }
  if (differs(place, translationWas)) node.translation = place;
  if (rotation !== rotationWas && differs(rotation, rotationWas)) node.rotation = rotation;
  if (scale !== scaleWas && differs(scale, scaleWas)) node.scale = scale;
  return true;
}

/** 在一个节点（或场景的几个根）上面垫一层带矩阵的。 */
function holder(out, children, matrix) {
  out.nodes.push({ children, matrix, extras: { codaArtifacts: HOLDER } });
  return out.nodes.length - 1;
}
const level = (m) => m.map((v, k) => (k % 4 === 3 ? (k === 15 ? 1 : 0) : v));

/** 改动乘到一个节点上。 */
function write(out, source, at, H, path, { driven, joints, parents }) {
  const node = out.nodes[at];
  const L = localOf(source.nodes[at]);
  const after = times(H, L);
  // 动画直接管着的不能改它自己的摆法；关节一样；挪得正好归零会让归件以为它没挪过（几片合成一件那一条），也垫一层。
  if (driven.has(at) || joints.has(at) || (!isIdentity(L, 1e-5) && isIdentity(after, 1e-5))) {
    if (!straight(H)) throw refuse('sheared', path);
    const above = holder(out, [at], level(H));
    const swap = (list) => list.map((i) => (i === at ? above : i));
    for (const scene of out.scenes ?? []) if (scene.nodes) scene.nodes = swap(scene.nodes);
    const parent = parents.get(at);
    if (parent !== -1) out.nodes[parent].children = swap(out.nodes[parent].children);
    return;
  }
  if (node.matrix) {
    if (!straight(after) && straight(L)) throw refuse('sheared', path);
    node.matrix = level(after);
  } else if (!composed(node, H)) throw refuse('sheared', path);
  sane(path, node.matrix ?? ['translation', 'rotation', 'scale'].flatMap((key) => node[key] ?? []));
}

/** 写进文件的数：是个数，单精度也装得下（装不下的，JSON 里成 null 或载进来成无穷大）。 */
function sane(path, values) {
  if (!values.every((v) => Math.abs(v) < 1e30)) throw refuse('bad', path, '数太大了');
  return values;
}

/** 一件的改动放在哪个节点上、矩阵多少：{ at（null 是场景的几个根上面）, matrix }。 */
function placement(json, path, data, unit, { parents, world }) {
  const D = sane(path, shiftOf(data, data.box.center));
  if (path === MODEL) {
    const roots = json.scenes?.[json.scene ?? 0]?.nodes ?? [];
    // 整个挪改的是最上面那几件本身（或垫在它们上面）：别的场景也挂着它们的话，那个场景跟着动。不管几个根都拒。
    if (json.scenes?.some((other, n) => n !== (json.scene ?? 0) && other.nodes?.some((i) => roots.includes(i)))) throw refuse('scenes', path);
    return { at: roots.length === 1 ? roots[0] : null, matrix: D };
  }
  if (data.carrier !== undefined) throw refuse('carrier', path, data.carrier === null ? '只能整个模型一起挪' : `只能和 parts/${data.carrier} 一起挪`);
  const at = topOf(unit, parents, json.nodes);
  const parent = parents.get(at);
  const P = parent === -1 ? IDENTITY : world.get(parent);
  const back = inverse(P);
  if (!back) throw refuse('flat', path);
  return { at, matrix: sane(path, parent === -1 ? D : times(times(back, D), P)) };
}
/** 摆一件、写一件要知道的：谁的上一层是谁、原来摆在哪、哪些归动画管、哪些是关节。 */
const aboutOf = (json) => ({ parents: parentsIn(json), world: worlds(json), driven: drivenIn(json), joints: new Set((json.skins ?? []).flatMap((skin) => skin.joints)) });
const movedBy = (data) => data.move !== undefined || data.rotate !== undefined || data.scale !== undefined;

/** 页面照它摆：这一件最上面那个节点外面要乘的矩阵，和写进文件的是同一个。没改摆法的 null；写不回文件的照 put 抛。 */
export function placeIn(json, table, part) {
  const data = tidy(table.get(part), sizeOf(table.get(MODEL)));
  if (!movedBy(data)) return null;
  const about = aboutOf(json);
  const found = placement(json, part, data, unitsIn(json).get(part).unit, about);
  if (found.at === null) return found;
  // 写不写得回照真写一遍，只抄要动的那两个节点：转歪了的在这里就抛，和 put 是同一句。
  const nodes = [...json.nodes];
  for (const i of [found.at, about.parents.get(found.at)]) if (i >= 0) nodes[i] = { ...nodes[i] };
  write({ nodes, scenes: json.scenes?.map((scene) => ({ ...scene })) }, json, found.at, found.matrix, part, about);
  return found;
}

/** 换颜色：记在件上的，放回时才看要不要另抄一份材质、网格。 */
function paint(out, source, painted) {
  const want = new Map(); // `节点/第几个图元` → { from, look, key }
  for (const { unit, data } of painted) {
    const slots = slotsOf(unit);
    for (const mesh of unit.meshes) {
      const index = source.nodes[mesh.node].mesh;
      for (const primitive of mesh.primitives) {
        const from = primitive.material ?? -1;
        const look = data.paint[slots.indexOf(from)];
        if (look) want.set(`${mesh.node}/${source.meshes[index].primitives.indexOf(primitive)}`, { from, look, key: `${from} ${JSON.stringify(look)}` });
      }
    }
  }
  const onMesh = new Map();
  (source.nodes ?? []).forEach((node, i) => { if (node.mesh !== undefined) onMesh.set(node.mesh, [...(onMesh.get(node.mesh) ?? []), i]); });
  const users = new Map(); // 材质 → 谁用着它
  (source.meshes ?? []).forEach((mesh, m) => mesh.primitives.forEach((primitive, k) => {
    const from = primitive.material ?? -1;
    if (!users.has(from)) users.set(from, []);
    users.get(from).push(...(onMesh.get(m)?.map((node) => `${node}/${k}`) ?? [`mesh ${m}/${k}`]));
    // 款式里指着它的也算用着：切款要换上的那一份不能就地改掉。
    for (const { material } of variantsOf(primitive)) {
      if (!users.has(material)) users.set(material, []);
      users.get(material).push(`variant ${m}/${k}`);
    }
  }));
  const made = new Map();
  /** 这样改过的那份材质是第几号。只有这么改它的几处用着的就地改，不然另抄一份（名字不变），同样的改法只抄一次。 */
  const material = ({ from, look, key }) => {
    if (made.has(key)) return made.get(key);
    const worn = structuredClone(source.materials?.[from] ?? {});
    const pbr = { ...worn.pbrMetallicRoughness };
    if (look.color) pbr.baseColorFactor = [...toLinear(look.color), pbr.baseColorFactor?.[3] ?? 1];
    if (look.rough !== undefined) pbr.roughnessFactor = look.rough;
    if (look.metal !== undefined) pbr.metallicFactor = look.metal;
    if (look.plain) delete pbr.baseColorTexture;
    let to = from;
    if (JSON.stringify(pbr) !== JSON.stringify(worn.pbrMetallicRoughness ?? {})) {
      worn.pbrMetallicRoughness = pbr;
      const alone = from >= 0 && users.get(from).every((user) => want.get(user)?.key === key);
      if (alone) out.materials[from] = worn;
      else {
        out.materials ??= [];
        to = out.materials.push(worn) - 1;
      }
    }
    made.set(key, to);
    return to;
  };
  const wanted = new Set([...want.keys()].map((key) => source.nodes[Number(key.split('/')[0])].mesh));
  for (const m of wanted) {
    const before = source.meshes[m].primitives;
    const after = onMesh.get(m).map((node) => {
      const primitives = before.map((primitive, k) => {
        const one = want.get(`${node}/${k}`);
        if (!one) return primitive;
        const worn = one.look.plain ? uncolored(primitive) : primitive;
        const to = material(one);
        return to === (primitive.material ?? -1) ? worn : { ...worn, material: to };
      });
      return { node, primitives, sign: JSON.stringify(primitives) };
    });
    const original = JSON.stringify(before);
    // 用这份网格的节点改完都一样：就地改；不然给改了的另抄一份描述，顶点数据照旧共用。
    const together = after.every((one) => one.sign === after[0].sign);
    const copies = new Map();
    for (const { node, primitives, sign } of after) {
      if (sign === original) continue;
      if (!copies.has(sign)) copies.set(sign, together ? m : out.meshes.push(structuredClone(source.meshes[m])) - 1);
      out.meshes[copies.get(sign)].primitives = structuredClone(primitives);
      out.nodes[node].mesh = copies.get(sign);
    }
  }
}

/**
 * 原件的描述 ＋ 零件表 → 放回以后的描述。只看原件和表，走过哪些步无关；没有一件带改动的，回来和原件一样。
 * 放不回的抛，带 `why`（carrier sheared flat scenes over missing bad）和 `path`。
 */
export function put(json, table) {
  const edited = [];
  for (const [path, data] of table) {
    if (!EDITS.some((key) => data[key] !== undefined)) continue;
    check(path, data);
    const kept = tidy(data, sizeOf(table.get(MODEL)));
    if (EDITS.some((key) => kept[key] !== undefined)) edited.push([path, kept]);
  }
  // 结果只看原件和表：表里怎么排着都照节点号的次序放（抄出来的料按这个次序接在后面）。
  const order = (path) => (path === MODEL ? -1 : Number(path.slice(path.indexOf('/') + 1)));
  edited.sort(([a], [b]) => order(a) - order(b));
  const out = structuredClone(json);
  if (!edited.length) return out;
  const model = table.get(MODEL);
  if (model.over || !model.own) throw refuse(model.over ? 'over' : 'missing', MODEL);
  const units = unitsIn(json);
  for (const [path, data] of edited) {
    const unit = units.get(path)?.unit;
    if (!unit || (path !== MODEL && String([...unit.nodes].sort((a, b) => a - b)) !== String(data.nodes))) throw refuse('missing', path);
  }
  const painted = edited.filter(([, data]) => data.paint).map(([path, data]) => ({ unit: units.get(path).unit, data }));
  if (painted.length) paint(out, json, painted);
  const about = aboutOf(json);
  // 整个模型排最后：它在几个根上面垫的那层，要垫在各件垫过以后的根上。
  const placed = [...edited].sort(([a], [b]) => (a === MODEL) - (b === MODEL));
  for (const [path, data] of placed) {
    if (!movedBy(data)) continue;
    const { at, matrix } = placement(json, path, data, units.get(path).unit, about);
    if (at !== null) {
      write(out, json, at, matrix, path, about);
      continue;
    }
    const scene = out.scenes[out.scene ?? 0];
    scene.nodes = [holder(out, [...scene.nodes], level(matrix))];
  }
  return out;
}

// ---- 手上的动作 ----

const dot = (m, [x, y, z]) => [0, 1, 2].map((k) => m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k]);
const about = (point, matrix) => times(times(translation(point), matrix), translation(point.map((v) => -v)));
/** R = Ry·Rx·Rz 的矩阵 → 三个度数。 */
function degreesOf(m) {
  const x = Math.asin(Math.max(-1, Math.min(1, -m[9])));
  const locked = Math.abs(m[9]) > 0.9999999;
  const y = locked ? Math.atan2(-m[2], m[0]) : Math.atan2(m[8], m[10]);
  const z = locked ? 0 : Math.atan2(m[1], m[5]);
  return [x, y, z].map((v) => Math.round(((v * 180) / Math.PI) * 1e6) / 1e6 + 0);
}
/** 从 `was` 转到 `to` 的那一下，接在 `now` 后面是几度（三个都是 rotate 那样的三个角度）。 */
export const turnFrom = (to, was, now) => degreesOf(times(times(spin(to), inverse(spin(was))), spin(now)));

/** 一件的上一层；整个模型的是 null。 */
export const upOf = (table, path) => (path === MODEL ? null : table.get(path).up === null ? MODEL : `parts/${table.get(path).up}`);
/** 这一件自己的改动，归整过的；没改、或连着骨骼单挪不了的 null。 */
function ownShift(table, path) {
  const data = tidy(table.get(path), sizeOf(table.get(MODEL)));
  return data.carrier === undefined ? shiftOf(data, data.box.center) : null;
}
/** 改动把这一件带到了哪：它和它上面几层的连起来，原件的模型坐标 → 现在的。都没改过是 null。 */
export function shiftIn(table, path) {
  let out = null;
  for (let at = path; at !== null; at = upOf(table, at)) out = both(ownShift(table, at), out);
  return out;
}

/**
 * 几件合起来的中心现在在哪，转就绕着它：每件原件里的外框中心各自带到现在，取正中间。
 * `since`（可缺）：路径 → 原件静止时到现在的矩阵；不给就照改动算，不含动画。
 */
export function middleOf(table, paths, since = (path) => shiftIn(table, path)) {
  const at = paths.map((path) => dot(since(path) ?? IDENTITY, table.get(path).box.center));
  return [0, 1, 2].map((k) => (Math.min(...at.map((c) => c[k])) + Math.max(...at.map((c) => c[k]))) / 2);
}

/**
 * 人在画面上做的动作换成各件该记的数：→ { 路径: { move?, rotate?, scale? } }。
 * `drag`：{ move: [x,y,z] } | { rotate: [x,y,z] 度, pivot } | { scale: 倍数, pivot }，都照模型的轴；`inside`：转的轴照上一层自己的。
 * `pivot`：绕着哪一点，模型坐标里。这几件此刻的中心在哪只有画面答得出，由叫的人给，这里不推；转、缩不给就抛。
 * `above`（可缺）：路径 → 这一刻它的上一层相对原件静止时多出来的矩阵（停在动画里时页面给；不给就照改动算）。
 * 缩放有头：几件一起用同一个倍数，谁先到上限、下限就都停在那儿，位移也照真用的倍数算。
 * 选着上下两层只记最上面的；连着骨骼单挪不了的不在回答里。
 */
export function dragged(table, parts, drag) {
  if (!drag.move && !drag.pivot) throw new TypeError('转、缩要给 pivot：绕着哪一点');
  const ancestors = (path) => {
    const out = [];
    for (let at = upOf(table, path); at !== null; at = upOf(table, at)) out.push(at);
    return out;
  };
  const chosen = parts.filter((path) => !ancestors(path).some((one) => parts.includes(one)));
  const above = (path) => drag.above?.[path] ?? (path === MODEL ? null : shiftIn(table, upOf(table, path))) ?? IDENTITY;
  const diagonal = Math.hypot(...table.get(MODEL).box.size) || 1;
  const snapped = (v) => (Math.abs(v) < 1e-9 * diagonal ? 0 : exact(v));
  const out = {};
  const able = chosen.flatMap((path) => {
    const A = above(path), back = inverse(A);
    return table.get(path).carrier !== undefined || !back ? [] : [{ path, A, back }];
  });
  let by = drag.scale;
  if (by !== undefined) for (const { path } of able) {
    const now = table.get(path).scale ?? 1;
    by = by > 1 ? Math.max(1, Math.min(by, SCALE[1] / now)) : Math.min(1, Math.max(by, SCALE[0] / now));
  }
  for (const { path, A, back } of able) {
    const data = table.get(path);
    const turn = drag.move ? null : drag.rotate ? spin(drag.rotate) : [by, 0, 0, 0, 0, by, 0, 0, 0, 0, by, 0, 0, 0, 0, 1];
    const delta = drag.inside ? about(dot(back, drag.pivot), turn) : times(times(back, turn ? about(drag.pivot, turn) : translation(drag.move)), A);
    const next = times(delta, ownShift(table, path) ?? IDENTITY);
    const size = Math.cbrt(Math.abs(determinant(next)));
    const move = dot(next, data.box.center).map((v, k) => snapped(v - data.box.center[k]));
    const one = {};
    if (drag.rotate) one.rotate = degreesOf(next.map((v, k) => (k < 12 && k % 4 < 3 ? v / size : v)));
    if (drag.scale !== undefined) one.scale = Math.max(SCALE[0], Math.min(SCALE[1], exact(size)));
    const was = data.move ?? [0, 0, 0];
    if (drag.move || move.some((v, k) => Math.abs(v - was[k]) > 1e-7 * diagonal)) one.move = move;
    out[path] = one;
  }
  return out;
}

/**
 * 送进面板算法那条隔开的线程的几样（proposal/sandbox.mjs 的 uses）：{@link dragged}、{@link tidy}、{@link checkEdits} 这些和它们用到的，
 * 照源码送，名字要和这份文件里的一样，少一个就跑不起来（three-d-kit.test.mjs 逐个跑一遍）。
 */
export const KIT = Object.freeze({
  MODEL, SCALE, PLACES, IDENTITY, EDITS, REFUSALS, FIXED, KEEP,
  refuse, fixedOf, refusedPaint, check, checkEdits, setItem,
  times, inverse, rounded, join,
  exact, isIdentity, both, translation, spin, shiftOf, factsIn, editsOf, sizeOf, snap, moveStep, unturned, tidy,
  determinant, dot, about, degreesOf, upOf, ownShift, shiftIn, middleOf, dragged,
});
