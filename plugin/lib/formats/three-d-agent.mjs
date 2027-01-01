// 助手读、写、看模型（tools.mjs 的 read、write、look 问格式的 agent 成员，见 formats/index.mjs）。
// 写和人走同一条路：补丁换成 /act 的那种动作交给 three-d/acts.mjs，收不收、写文件、记版本、说成一句都是现成的；
// 这里自己只有两样：写错了怎么说（点名是哪一件、哪一项、该写什么）和交给助手什么样子。
import { isDeepStrictEqual } from 'node:util';
import { BufferError } from '../errors.mjs';
import { writeAt } from '../place.mjs';
import { act } from '../three-d/acts.mjs';
import { inTree } from '../three-d/compare.mjs';
import { EDITS, editsOf, nowOf, refusedPaint, sizeOf } from '../three-d/edit.mjs';
import { extentsIn } from '../three-d/extent.mjs';
import { labelsOf, MOST_PARTS, rounded } from '../three-d/parts.mjs';
import { readArea } from '../three-d/view.mjs';
import { MODEL, PART } from './three-d-places.mjs';

export const OVER_ONLY = `超过 ${MOST_PARTS.toLocaleString('en-US')} 件，只能看和说`;
const PAINT = Object.freeze(['color', 'rough', 'metal', 'plain']);
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const dataIn = (documents) => new Map([...documents].map(([path, doc]) => [path, doc.data]));

export const modelOf = ({ by, name, clips, tris, box, parts, count, bone, lacks, over, moreClips }) => ({
  ...(name ? { name } : {}), ...(by ? { by } : {}), tris, box, parts, ...(count > 1 ? { count } : {}), ...(bone ? { bone } : {}),
  ...(clips.length > 0 ? { clips: clips.map(({ name, long }) => ({ name, long })) } : {}), ...(moreClips ? { moreClips } : {}), ...(lacks?.length ? { lacks } : {}),
  ...(over ? { over: `超过 ${MOST_PARTS} 件，只能指整个模型` } : {}),
});
const briefOf = ({ tris, bone, count, lacks }) => ({ tris, ...(bone ? { bone } : {}), ...(count > 1 ? { count } : {}), ...(lacks?.length ? { lacks } : {}) });
/** 认的那半里给改动用的几样、认法号（edit.mjs）不交给助手。 */
export const shown = ({ own, stand, looks, spread, skinned, carrier, shared, rules, bareShape, ...data }) => data;
/** 几种料现在什么色。花纹图是哪一份只在认件里用得着，给助手说有没有就行。 */
const looksOf = (looks) => looks.map(({ pic, ...look }) => ({ ...look, ...(pic ? { pic: true } : {}) }));
/** 改过的件另带 `edits`。 */
export const editsAt = (raw, path) => {
  const edits = editsOf(raw.get(path));
  return Object.keys(edits).length > 0 ? { edits } : {};
};

const three = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const WRITTEN = Object.freeze({ move: 'move 写三个数 [x, y, z]', rotate: 'rotate 写三个角度（度）[x, y, z]' });

/** 一件的补丁 → 按项的动作（{@link act} 那种）。这里只挡写法，数对不对由动作那头核对。 */
function itemsFrom(named, data, patch) {
  const bad = (what) => { throw new BufferError('invalid', `${named}：${what}`); };
  const set = {};
  for (const key of ['move', 'rotate']) {
    if (patch[key] === undefined) continue;
    if (patch[key] !== null && !three(patch[key])) bad(WRITTEN[key]);
    if (key === 'rotate') set.rotate = patch.rotate;
    else for (const k of [0, 1, 2]) set[`move.${k}`] = patch.move?.[k] ?? null;
  }
  if (patch.scale !== undefined) set.scale = patch.scale;
  if (patch.paint === undefined) return set;
  const { paint } = patch;
  if (paint !== null && !isObject(paint)) bad('paint 照第几种料写：{ "0": { color, rough, metal, plain } }');
  for (const [k, entry] of Object.entries(paint ?? data.paint ?? {})) {
    if (paint !== null && entry !== null && (!isObject(entry) || Object.keys(entry).some((field) => !PAINT.includes(field)))) bad(`paint.${k} 写 { color, rough, metal, plain } 里的几样`);
    for (const field of paint === null || entry === null ? PAINT : Object.keys(entry)) set[`paint.${k}.${field}`] = paint === null || entry === null ? null : entry[field];
  }
  return set;
}

/** 补丁里提到的几样，照动作做完的样子写回去：没了的写 null。别的一样不带，写进去时并在现在的那一份上。 */
function patchOf(patch, done) {
  const out = {};
  for (const key of ['move', 'rotate', 'scale']) if (patch[key] !== undefined) out[key] = done[key] ?? null;
  if (patch.paint === undefined) return out;
  if (!done.paint || patch.paint === null) return { ...out, paint: done.paint ?? null };
  out.paint = Object.fromEntries(Object.entries(patch.paint).map(([k, entry]) => [
    k, !done.paint[k] ? null : Object.fromEntries((entry === null ? PAINT : Object.keys(entry)).map((field) => [field, done.paint[k][field] ?? null])),
  ]));
  return out;
}

/** 一组底下自己有料的几件，最多点名这么几个。 */
const NAMED = 8;

/** 动作那头会说、可是说不出该改写哪里的几样：没有料、没这种料、老材质、连着骨骼单挪不了。 */
function blocked(named, path, data, patch, documents, names) {
  const no = (what) => { throw new BufferError('invalid', `${named}${what}`); };
  const at = (one) => (one === MODEL ? 'model（整个模型一起）' : `${one}「${names.get(one)?.path}」`);
  if (data.carrier !== undefined && ['move', 'rotate', 'scale'].some((key) => patch[key] !== undefined && patch[key] !== null)) {
    no(`：连着骨骼，单挪不了。要挪就写 ${at(data.carrier === null ? MODEL : `parts/${data.carrier}`)}`);
  }
  if (!isObject(patch.paint)) return;
  const looks = data.looks ?? [];
  if (looks.length === 0) {
    const under = new Set([path === MODEL ? null : Number(path.slice(path.indexOf('/') + 1))]);
    const painted = inTree(documents).filter((one) => {
      const { up } = documents.get(one);
      if (!under.has(up)) return false;
      under.add(Number(one.slice(one.indexOf('/') + 1)));
      return documents.get(one).looks?.length > 0;
    });
    no(`自己没有料${painted.length ? `，颜色写在底下这几件上：${painted.slice(0, NAMED).map(at).join('、')}${painted.length > NAMED ? `等 ${painted.length} 件` : ''}` : '，改不了颜色'}`);
  }
  for (const [k, entry] of Object.entries(patch.paint)) {
    if (entry === null) continue;
    if (!/^(0|[1-9]\d*)$/.test(k) || Number(k) >= looks.length) no(`：没有第 ${k.slice(0, 8)} 种料，这一件有 ${looks.length} 种（0～${looks.length - 1}）`);
    for (const [field, value] of Object.entries(isObject(entry) ? entry : {})) {
      const refused = value !== null && refusedPaint(looks[k], field, value);
      if (refused) no(`：第 ${k} 种料${looks[k].fixed ? '换不了色：' : ''}${refused}`);
    }
  }
}

/** 一条写入换成收得下的那条。`documents`：现在的几份（同一批里前面写过的照写过的算）。 */
function checked(write, documents, names) {
  const path = String(write.path), data = documents.get(path);
  const named = path === MODEL ? MODEL : data ? `${path}「${names.get(path)?.path}」` : path;
  const no = (what) => { throw new BufferError('invalid', what); };
  if (write.op === 'delete') no(`${named}：零件删不了，可以让人在页面上藏起来看`);
  if (!data) no(`没有 ${path} 这一件，先 read 看有哪几件`);
  if (write.op !== 'update') no(`${named}：用 update 写 patch { move, rotate, scale, paint }，不整份换`);
  const { patch } = write;
  if (!isObject(patch) || Object.keys(patch).length === 0) no(`${named}：patch 写 { move, rotate, scale, paint } 里的几样`);
  const foreign = Object.keys(patch).find((key) => !EDITS.includes(key));
  if (foreign !== undefined) no(`${named}：${foreign.slice(0, 20)} 是照文件认出来的，写不了；能写 ${EDITS.join('、')}`);

  blocked(named, path, data, patch, documents, names);
  const set = itemsFrom(named, data, patch);
  let done = data;
  if (Object.keys(set).length > 0) {
    try {
      done = act({ do: 'put', set: { [path]: set } }, documents).get(path);
    } catch (error) {
      if (!(error instanceof BufferError)) throw error;
      no(`${named}：${error.message}`);
    }
  }
  documents.set(path, done);
  return { ...write, patch: patchOf(patch, done) };
}

const idIn = (path) => Number(path.slice(path.indexOf('/') + 1));
const upOf = (data) => (data.up === null ? MODEL : `parts/${data.up}`);

/** 在它底下的几件（整个模型是全部），照树的次序。 */
function under(documents, path) {
  const tops = new Set([path === MODEL ? null : idIn(path)]);
  return inTree(documents).filter((one) => {
    if (!tops.has(documents.get(one).up)) return false;
    tops.add(idIn(one));
    return true;
  });
}

/** 上面有一层转过、缩过：存的 move 照它原来的轴，画面上跟着它转、跟着它缩。照最近的那一层说。没有回 undefined。 */
function axesOf(raw, names, path) {
  if (path === MODEL) return undefined;
  for (let at = upOf(raw.get(path)); ; at = upOf(raw.get(at))) {
    const { rotate, scale } = raw.get(at);
    if (rotate || scale !== undefined) {
      const turns = (rotate ?? []).filter((degrees) => degrees !== 0);
      const how = rotate && scale !== undefined ? '转过、缩过' : rotate ? (turns.length === 1 ? `转过 ${Number(Math.abs(turns[0]).toFixed(1))} 度` : '转过个角度') : `缩放到 ${Number(scale.toFixed(2))} 倍`;
      const follow = rotate && scale !== undefined ? '跟着它转、跟着它缩' : rotate ? '跟着它转了' : '跟着它缩了';
      return `${at === MODEL ? '整个模型' : `上一层「${names.get(at)?.path}」`}${how}，move 的三个轴${follow}`;
    }
    if (at === MODEL) return undefined;
  }
}
const axed = (raw, names, path) => {
  const axes = axesOf(raw, names, path);
  return axes ? { axes } : {};
};

/** 一件前后两份 → 改之前那几项，写成补丁的样子：照抄就写得回去（本来没有的写 null）。没变的不带。 */
function wasOf(before, after) {
  const was = {};
  for (const key of ['move', 'rotate', 'scale']) if (!isDeepStrictEqual(before[key], after[key])) was[key] = before[key] ?? null;
  const paint = {};
  for (const k of new Set([...Object.keys(before.paint ?? {}), ...Object.keys(after.paint ?? {})])) {
    const changed = PAINT.filter((field) => before.paint?.[k]?.[field] !== after.paint?.[k]?.[field]);
    if (changed.length) paint[k] = Object.fromEntries(changed.map((field) => [field, before.paint?.[k]?.[field] ?? null]));
  }
  return Object.keys(paint).length ? { ...was, paint } : was;
}

/** 这一写（记成第 `version` 版）之前各件是什么样 → Map：路径 → was。没改出新版本的（`version` 是 null）没有。 */
function before(history, version, paths) {
  const mine = version === null ? undefined : history.versions.find((one) => one.v === version);
  return new Map(paths.flatMap((path) => {
    const entries = (mine?.entries ?? []).filter((entry) => entry.path === path && entry.before && entry.after);
    return entries.length ? [[path, wasOf(entries[0].before, entries.at(-1).after)]] : [];
  }));
}

/** 读一遍最多等量的多久。到了先答别的，那一份接着量，下一次读就有。 */
const PATIENCE_MS = 5000;
const SLOW = '量得太久，这次没等，过一会儿再读', HEAVY = '面太多，两秒没算完，没算';
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms).unref(); });
/** 量一样。量不成、等不及都不算错：回 { got } 或 { why }。 */
async function gauged(wait, run) {
  try {
    return await Promise.race([run().then((got) => ({ got })), wait(PATIENCE_MS).then(() => ({ why: SLOW }))]);
  } catch (error) {
    if (!(error instanceof BufferError)) throw error;
    return { why: error.message };
  }
}
/** 量出来的数：比模型小一千万倍的是算出来的零头，当 0。 */
const plainIn = (model) => (v) => (Math.abs(v) < 1e-7 * sizeOf(model) ? 0 : rounded(v));
const cornersOf = (box, plain) => ({ min: box.slice(0, 3).map(plain), max: box.slice(3).map(plain) });
const pathOf = (id) => (id === MODEL || PART.test(id) ? id : `parts/${id}`);
/** 照现在这一版派一件活：`run(要带的几样)`。 */
const asking = (documents, hand, run) => () => hand.from(documents.get(MODEL).src, (source) => run({ documents, source, store: hand.store, signal: hand.signal }));

/** `desk`：three-d/desk.mjs 的 deskFor，画 look 的那一张、量现在占多大的；不给就画不了、量不了。`wait(毫秒)` 只给测试换。 */
export const threeDAgentOn = (desk, { wait = sleep } = {}) => Object.freeze({
  writable: 'model、parts/<节点号>',
  allows: (path) => path === MODEL || PART.test(path),
  check(writes, documents) {
    if (documents.get(MODEL)?.over) throw new BufferError('read_only', OVER_ONLY);
    const now = new Map(documents), names = labelsOf(nowOf(documents));
    return writes.map((write) => checked(write, now, names));
  },
  /** 还没写的也画得出来（look 的 writes）：几条照收，没有要先收文件、先算的。 */
  draft: (writes) => writes,
  /** 读之前先量的，只管 `ids` 点到的几件：现在占多大、离底下多远。没量成不算错，照实说一句，别的照给。 */
  async measure(documents, hand, ids) {
    const asked = [...new Set((ids ?? []).map(pathOf))].filter((path) => documents.has(path));
    if (!desk?.outlines || asked.length === 0 || documents.get(MODEL).over) return {};
    const [shapes, below] = await Promise.all([
      gauged(wait, asking(documents, hand, desk.outlines)),
      gauged(wait, asking(documents, hand, (given) => desk.under({ ...given, parts: asked.filter((path) => path !== MODEL) }))),
    ]);
    const why = { extent: shapes.why, under: below.why ?? (below.got?.late ? HEAVY : undefined) };
    // 试跑用的那份：等不及、写不成（磁盘满）不算错，没有就是了。
    const trial = shapes.got && (await gauged(wait, asking(documents, hand, async (given) => desk.trial?.(given))).catch((error) => (error.code ? {} : Promise.reject(error)))).got;
    return {
      ...(trial ? { trial } : {}),
      ...(shapes.got ? { extents: extentsIn(documents, shapes.got, [MODEL, ...asked]) } : {}),
      ...(below.got ? { gaps: below.got.under } : {}),
      ...(why.extent || why.under ? { unmeasured: why } : {}),
    };
  },
  /**
   * 给了 ids（节点号、parts/<节点号>，或 model）回那几件全部的数；不给是有哪几件，每件带整行地址。
   * `file`、`v`：地址要写的文件名和版本号。编号只在写明的那一版里作数。
   * `extents`、`gaps`、`unmeasured`、`trial`：{@link measure} 量的。`trial` 是试跑面板用的那份在哪。`extent` 是现在真占的框（连底下几件），`under` 是直着往下还能落多少、先碰到谁。
   */
  read(docs, { ids, file, v, extents, gaps, unmeasured, trial } = {}) {
    const raw = dataIn(docs);
    if (!raw.get(MODEL)) return { model: null, parts: [] };
    const documents = nowOf(raw), model = documents.get(MODEL);
    const names = labelsOf(documents), plain = plainIn(model);
    const wanted = ids && new Set(ids.map(pathOf));
    const addressed = file !== undefined && Number.isInteger(v);
    const line = (path) => (addressed ? writeAt({ file, v, path: path.split('/'), words: names.get(path)?.path }) : undefined);
    const measured = (path) => ({
      ...(extents?.has(path) ? { extent: cornersOf(extents.get(path), plain) } : {}),
      ...(gaps?.[path] ? { under: { gap: plain(gaps[path].gap), on: gaps[path].on === null ? '地' : line(gaps[path].on) ?? gaps[path].on } } : {}),
    });
    const hashed = (path) => (model.over ? {} : { hash: docs.get(path).sha256 });
    const parts = inTree(documents).filter((path) => !wanted || wanted.has(path)).map((path) => {
      const data = documents.get(path);
      const more = wanted ? { data: { ...shown(data), ...(data.looks ? { looks: looksOf(data.looks) } : {}) } } : briefOf(data);
      return { ...(addressed ? { at: line(path) } : { part: path, name: names.get(path)?.path }), ...more, ...measured(path), ...hashed(path), ...editsAt(raw, path), ...axed(raw, names, path) };
    });
    const missing = wanted && [...wanted].filter((path) => !documents.has(path));
    return {
      model: { ...modelOf(model), ...measured(MODEL), ...hashed(MODEL), ...editsAt(raw, MODEL) },
      ...(addressed ? { at: writeAt({ file, v }) } : {}),
      parts,
      ...(missing?.length ? { missing } : {}),
      ...(unmeasured ? { unmeasured } : {}),
      ...(trial ? { trial } : {}),
    };
  },
  shows: (data) => shown(data),
  /**
   * 写成以后回执里多的，每件一条：整行地址、改完的中心和尺寸（量得到的另有现在真占的框 `extent`）、改之前那几项（`was`，照抄就写得回去）、跟着走了几件（`below`）、
   * 换了色的另带几种料现在什么色，上一层转过缩过的带 `axes`。
   */
  async wrote({ paths, documents: raw, history, file, v, version }, hand) {
    const documents = nowOf(raw), names = labelsOf(documents), asked = [...new Set(paths)].filter((path) => documents.has(path));
    const was = before(history, version, asked);
    const moved = asked.filter((path) => ['move', 'rotate', 'scale'].some((key) => key in (was.get(path) ?? {})));
    const shapes = desk?.outlines && moved.length > 0 ? await gauged(wait, asking(raw, hand, desk.outlines)) : {}, extents = shapes.got ? extentsIn(raw, shapes.got, moved) : new Map();
    return {
      parts: asked.map((path) => {
        const data = documents.get(path), mine = was.get(path) ?? {};
        const below = moved.includes(path) ? under(documents, path).length : 0;
        return {
          at: path === MODEL ? writeAt({ file, v }) : writeAt({ file, v, path: path.split('/'), words: names.get(path)?.path }),
          box: data.box, ...(extents.has(path) ? { extent: cornersOf(extents.get(path), plainIn(documents.get(MODEL))) } : {}), ...(mine.paint && data.looks ? { looks: looksOf(data.looks) } : {}), was: mine,
          ...(below > 0 ? { below } : {}), ...axed(raw, names, path),
        };
      }),
    };
  },
  /**
   * 看一眼，存成 PNG。`only`：一处（地址、批注编号:第几处、独一份的名字）。批注记着从哪看的就照那一眼看，框着那件、点上那一点；
   * 没记、或 `area` 另说了角度，凑近那一件。`area`：从哪看、哪一刻（three-d/view.mjs 的 readArea）。
   * `hand.unwritten`：`documents` 里有几处还没写，图底写明。
   */
  async look(documents, { only, area }, hand) {
    if (!desk) throw new BufferError('unavailable', '这会儿画不出来');
    const { src, clips } = documents.get(MODEL);
    let how = {};
    if (only !== undefined) {
      const spot = await hand.place(only);
      const turned = area !== undefined && readArea(area, clips).yaw !== undefined;
      how = spot.turn && !turned ? { place: spot } : { only: spot.part, place: spot };
    }
    const { key } = await hand.from(src, (source) => desk.look({ documents, source, store: hand.store, area, ...how, unwritten: hand.unwritten, signal: hand.signal }));
    return { path: hand.store.path(key), mime: 'image/png' };
  },
});
