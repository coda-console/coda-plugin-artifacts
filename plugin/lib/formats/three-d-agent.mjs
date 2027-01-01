// 助手读、写、看模型（tools.mjs 的 read、write、look 问格式的 agent 成员，见 formats/index.mjs）。
// 写和人走同一条路：补丁换成 /act 的那种动作交给 three-d/acts.mjs，收不收、写文件、记版本、说成一句都是现成的；
// 这里自己只有两样：写错了怎么说（点名是哪一件、哪一项、该写什么）和交给助手什么样子。
import { BufferError } from '../errors.mjs';
import { writeAt } from '../place.mjs';
import { act } from '../three-d/acts.mjs';
import { inTree } from '../three-d/compare.mjs';
import { editsOf, nowOf } from '../three-d/edit.mjs';
import { labelsOf, MOST_PARTS } from '../three-d/parts.mjs';
import { readArea } from '../three-d/view.mjs';
import { MODEL, PART } from './three-d-places.mjs';

export const OVER_ONLY = `超过 ${MOST_PARTS.toLocaleString('en-US')} 件，只能看和说`;
/** 助手写得了的四样，别的都是照文件认出来的。 */
const EDITS = Object.freeze(['move', 'rotate', 'scale', 'paint']);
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
export const shown = ({ own, stand, looks, spread, skinned, carrier, shared, rules, ...data }) => data;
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
    if (looks[k].old) no('：这种老材质改不了颜色，换个软件重新导出就行');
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

/** `desk`：three-d/desk.mjs 的 deskFor，画 look 的那一张；不给就画不了。 */
export const threeDAgentOn = (desk) => Object.freeze({
  writable: 'model、parts/<节点号>',
  allows: (path) => path === MODEL || PART.test(path),
  check(writes, documents) {
    if (documents.get(MODEL)?.over) throw new BufferError('read_only', OVER_ONLY);
    const now = new Map(documents), names = labelsOf(nowOf(documents));
    return writes.map((write) => checked(write, now, names));
  },
  /**
   * 给了 ids（节点号，或 parts/<节点号>）回那几件全部的数；不给是有哪几件，每件带整行地址。
   * `file`、`v`：地址要写的文件名和版本号。编号只在写明的那一版里作数。
   */
  read(docs, { ids, file, v } = {}) {
    const raw = dataIn(docs);
    if (!raw.get(MODEL)) return { model: null, parts: [] };
    const documents = nowOf(raw), model = documents.get(MODEL);
    const names = labelsOf(documents);
    const wanted = ids && new Set(ids.map((id) => (PART.test(id) ? id : `parts/${id}`)));
    const addressed = file !== undefined && Number.isInteger(v);
    const line = (path) => (addressed ? writeAt({ file, v, path: path.split('/'), words: names.get(path)?.path }) : undefined);
    const hashed = (path) => (model.over ? {} : { hash: docs.get(path).sha256 });
    const parts = inTree(documents).filter((path) => !wanted || wanted.has(path)).map((path) => {
      const data = documents.get(path);
      const more = wanted ? { data: { ...shown(data), ...(data.looks ? { looks: looksOf(data.looks) } : {}) } } : briefOf(data);
      return { ...(addressed ? { at: line(path) } : { part: path, name: names.get(path)?.path }), ...more, ...hashed(path), ...editsAt(raw, path) };
    });
    const missing = wanted && [...wanted].filter((path) => !documents.has(path));
    return {
      model: { ...modelOf(model), ...hashed(MODEL), ...editsAt(raw, MODEL) },
      ...(addressed ? { at: writeAt({ file, v }) } : {}),
      parts,
      ...(missing?.length ? { missing } : {}),
    };
  },
  shows: (data) => shown(data),
  /**
   * 看一眼，存成 PNG。`only`：一处（地址、批注编号:第几处、独一份的名字）。批注记着从哪看的就照那一眼看，框着那件、点上那一点；
   * 没记、或 `area` 另说了角度，凑近那一件。`area`：从哪看、哪一刻（three-d/view.mjs 的 readArea）。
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
    const { key } = await hand.from(src, (source) => desk.look({ documents, source, store: hand.store, area, ...how, signal: hand.signal }));
    return { path: hand.store.path(key), mime: 'image/png' };
  },
});
