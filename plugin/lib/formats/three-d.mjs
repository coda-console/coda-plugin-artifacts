// 三维（.glb）：成品的格式，只能看和说。文件是原件，`model` 和 `parts/<节点号>` 两种文档照文件里的文字认出来（three-d/parts.mjs）。
// 这里只读文字、不起进程、不载入那几个三维库：没有三维文件的人，模块起来的时间和内存不变。
import { createHash } from 'node:crypto';
import { BufferError } from '../errors.mjs';
import { writeAt } from '../place.mjs';
import { ARTIFACT_KIND } from '../protocols.mjs';
import { LIMITS, overSize, readGlb } from '../three-d/glb.mjs';
import { formOf, labelsOf, matchParts, MOST_PARTS, tableOf } from '../three-d/parts.mjs';
import { equal } from '../proposal/values.mjs';
import { clipKey, fromWhere, matchClips, readArea, roundTime, writeArea } from '../three-d/view.mjs';
import { MODEL, PART, threeDPlaces } from './three-d-places.mjs';

export const VIEW_ONLY = '三维现在只能看和说。要改就用脚本改文件，存回原处';
const EXTENSIONS = Object.freeze(['.glb']);
/** 一份文件的旧原件合计留多少；最近几版一定留。更早的先清。 */
export const ORIGINALS = Object.freeze({ path: 'model', keep: 3, bytes: 500 * 1024 * 1024, gone: '那一版的模型没留着' });
/** 版本摘要里点名列几件。 */
const NAMED = 20;

const hashOf = (data) => createHash('sha256').update(data).digest('hex');
const plain = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isPath = (path) => path === MODEL || PART.test(path);
const partPaths = (documents) => [...documents.keys()].filter((path) => PART.test(path));
const dataIn = (documents) => new Map([...documents].map(([path, doc]) => [path, doc.data]));

/** 读记录拼回来的那几份：叫法、对零件要用到的几项得是那个样子。 */
function problemOf(path, data) {
  if (!isPath(path)) return '认不得的文档';
  const ok = plain(data) && plain(data.box) && Array.isArray(data.box.size) && Array.isArray(data.box.center)
    && (path === MODEL ? typeof data.src === 'string' && Array.isArray(data.clips) : typeof data.name === 'string' && Array.isArray(data.nodes));
  return ok ? undefined : '不是一张零件表';
}

/** 按树的次序排好的几件（表里就是这个次序；记录拼回来的不一定）。 */
function inTree(documents) {
  const under = new Map();
  for (const path of partPaths(documents)) {
    const { up } = documents.get(path);
    if (!under.has(up)) under.set(up, []);
    under.get(up).push(path);
  }
  const out = [];
  const walk = (up) => {
    for (const path of (under.get(up) ?? []).sort((a, b) => documents.get(a).at - documents.get(b).at)) {
      out.push(path);
      walk(Number(path.slice(path.indexOf('/') + 1)));
    }
  };
  walk(null);
  return out;
}

const modelOf = ({ by, name, clips, tris, box, parts, count, bone, lacks, over, moreClips }) => ({
  ...(name ? { name } : {}), ...(by ? { by } : {}), tris, box, parts, ...(count > 1 ? { count } : {}), ...(bone ? { bone } : {}),
  ...(clips.length > 0 ? { clips: clips.map(({ name, long }) => ({ name, long })) } : {}), ...(moreClips ? { moreClips } : {}), ...(lacks?.length ? { lacks } : {}),
  ...(over ? { over: `超过 ${MOST_PARTS} 件，只能指整个模型` } : {}),
});
const briefOf = ({ tris, bone, count, lacks }) => ({ tris, ...(bone ? { bone } : {}), ...(count > 1 ? { count } : {}), ...(lacks?.length ? { lacks } : {}) });

/** 两版的动画段对一遍（照 view.mjs 的 matchClips 配对）：哪一段变了什么、多了哪段、哪段说不准。 */
function clipChanges(before = [], after = []) {
  const out = [], matched = matchClips(before, after);
  before.forEach((was, i) => {
    const key = clipKey(before, i);
    const at = matched.get(i);
    if (at === undefined) {
      out.push({ was: key, unsure: true });
      return;
    }
    const now = clipKey(after, at);
    const fields = ['name', 'long', 'motion'].filter((field) => !equal(was[field], after[at][field]));
    if (now !== key || fields.length > 0) out.push({ clip: now, ...(now === key ? {} : { was: key }), ...(fields.length > 0 ? { fields } : {}) });
  });
  const paired = new Set(matched.values());
  after.forEach((_, i) => { if (!paired.has(i)) out.push({ clip: clipKey(after, i), added: true }); });
  return out;
}

/** 两版比：照零件表对（matchParts），对不上的从前那几件是「说不准」，不说没了。 */
function compare(before, after) {
  const match = matchParts(before, after);
  const [old, now] = [before, after].map(labelsOf);
  const changed = [], unsure = [], taken = new Set();
  for (const path of inTree(before)) {
    const hit = match.get(path);
    if (!hit?.to) {
      unsure.push({ part: path, name: old.get(path)?.path });
      continue;
    }
    taken.add(hit.to);
    const [a, b] = [before.get(path), after.get(hit.to)];
    const fields = ['name', 'box', 'tris', 'bone', 'count', 'lacks', 'shape', 'finish'].filter((key) => !equal(a[key], b[key]));
    if (hit.to === path && fields.length === 0) continue;
    changed.push({ part: path, ...(hit.to === path ? {} : { to: hit.to }), name: now.get(hit.to)?.path, ...(fields.length > 0 ? { fields } : {}), ...(hit.sure ? {} : { guessed: true }) });
  }
  const added = inTree(after).filter((path) => !taken.has(path)).map((path) => ({ part: path, name: now.get(path)?.path }));
  const [a, b] = [before.get(MODEL), after.get(MODEL)];
  const model = ['clips', 'box', 'tris', 'shape', 'finish'].filter((key) => !equal(a?.[key], b?.[key]));
  const clips = clipChanges(a?.clips, b?.clips);
  return { added, unsure, changed, ...(model.length > 0 ? { model } : {}), ...(clips.length > 0 ? { clips } : {}), ...(a?.src === b?.src ? {} : { original: '换过了' }) };
}

/** `desk`：three-d/desk.mjs 的 deskFor，画 look 的那一张；不给就画不了。 */
const agentOn = (desk) => Object.freeze({
  writable: 'model、parts/<节点号>（三维现在什么都写不了）',
  allows: () => true,
  check() {
    throw new BufferError('read_only', VIEW_ONLY);
  },
  /**
   * 给了 ids（节点号，或 parts/<节点号>）回那几件全部的数；不给是有哪几件，每件带整行地址。
   * `file`、`v`：地址要写的文件名和版本号。编号只在写明的那一版里作数。
   */
  read(docs, { ids, file, v } = {}) {
    const documents = dataIn(docs), model = documents.get(MODEL);
    if (!model) return { model: null, parts: [] };
    const names = labelsOf(documents);
    const wanted = ids && new Set(ids.map((id) => (PART.test(id) ? id : `parts/${id}`)));
    const addressed = file !== undefined && Number.isInteger(v);
    const line = (path) => (addressed ? writeAt({ file, v, path: path.split('/'), words: names.get(path)?.path }) : undefined);
    const parts = inTree(documents).filter((path) => !wanted || wanted.has(path)).map((path) => {
      const data = documents.get(path);
      return { ...(addressed ? { at: line(path) } : { part: path, name: names.get(path)?.path }), ...(wanted ? { data } : briefOf(data)) };
    });
    const missing = wanted && [...wanted].filter((path) => !documents.has(path));
    return {
      model: modelOf(model),
      ...(addressed ? { at: writeAt({ file, v }) } : {}),
      parts,
      ...(missing?.length ? { missing } : {}),
    };
  },
  shows: (data) => data,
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

/** 人正看着哪：从哪个方向、动画停在哪一刻。`area` 原样抄给 look 就是这个角度、这一刻。 */
function focusForAgent({ seeing } = {}) {
  const from = fromWhere(seeing?.turn);
  const moment = typeof seeing?.clip === 'string' && Number.isFinite(seeing.time) && seeing.time >= 0 && seeing.time < 1e7 ? { clip: seeing.clip.slice(0, 200), time: roundTime(seeing.time) } : null;
  if (!from && !moment) return {};
  const angle = from ? { yaw: seeing.turn.yaw, pitch: Math.max(-Math.PI / 2, Math.min(Math.PI / 2, seeing.turn.pitch)) } : null;
  return { seeing: { ...(from ? { from } : {}), ...moment, area: writeArea({ ...angle, ...moment }) } };
}
function sightForAgent({ seeing } = {}, stage = '') {
  if (!seeing) return undefined;
  const moment = seeing.clip === undefined ? '' : `动画停在「${seeing.clip}」${seeing.time} 秒`;
  return `${[seeing.from && `从${seeing.from}看着模型`, moment].filter(Boolean).join('，')}${stage}`;
}

/** `desk`：见 agentOn；`close()` 停掉算图进程。登记在模块起来时（main.mjs）。 */
export const threeDFormatOn = (desk) => Object.freeze({
  name: 'three-d',
  extensions: EXTENSIONS,
  typed: EXTENSIONS,
  labels: Object.freeze({ file: '模型', entity: '零件', persistedPaths: 'model、parts/<节点号>', at: '零件地址', whole: '整个模型' }),
  limits: Object.freeze({ entities: MOST_PARTS, documentBytes: 32 * 1024 }),
  derived: true,
  /** 列在「全部文件」里，按名找、最近改过的跟着收；找回不列，和别的成品格式一样（lost.mjs）。没有缩略图、不能新建，页面画图标。 */
  home: Object.freeze({}),
  /** 页面要用原件：头一次打开就真抄一份，旧的照这个数留（derived.mjs、service.mjs）。 */
  originals: ORIGINALS,

  isPath,
  isPersisted: () => true,
  entityId: (path) => (PART.test(path) ? path.slice(path.indexOf('/') + 1) : null),
  countEntities: (documents) => partPaths(documents).length,

  // ---- 文件 ----
  decode: (bytes) => bytes,
  ceiling: Object.freeze({ bytes: LIMITS.bytes, problem: overSize() }),
  parse(bytes) {
    const read = readGlb(bytes);
    if (read.problem) throw new BufferError('bad_file', read.problem);
    let documents;
    try {
      documents = tableOf(read.json, { src: hashOf(bytes), form: hashOf(formOf(read.json)), bin: read.bin, hash: hashOf });
    } catch {
      throw new BufferError('bad_file', '这份 .glb 读不了');
    }
    return { documents, viewOnly: { message: VIEW_ONLY, saveAs: false } };
  },
  serialize() {
    throw new Error('三维的文件不从文档写');
  },
  async render() {
    throw new Error('三维的文件不从文档写');
  },
  pieces: (data) => (typeof data?.src === 'string' ? [data.src] : []),

  // ---- 收不收 ----
  validate: (path, data) => {
    const wrong = problemOf(path, data);
    return wrong && `${path}：${wrong}`;
  },
  normalize: () => new Map(),
  merge: () => null,
  mergeIncoming: (path, current, incoming) => incoming,

  // ---- 版本 ----
  summarize(changes) {
    const ids = changes.filter(({ path }) => PART.test(path)).map(({ path }) => path.slice(path.indexOf('/') + 1));
    return ids.length > 0 ? { parts: { count: ids.length, ids: ids.slice(0, NAMED) } } : {};
  },
  versionForAgent(documents, { full }) {
    const model = documents.get(MODEL), names = labelsOf(documents);
    return {
      model: model ? (full ? model : modelOf(model)) : null,
      parts: inTree(documents).map((path) => (full ? { part: path, data: documents.get(path) } : { part: path, name: names.get(path)?.path })),
    };
  },
  compareForAgent: compare,

  // ---- 位置、助手 ----
  ...threeDPlaces,
  focusForAgent,
  sightForAgent,
  pointNote: '转到背面去的那一件，人点一下标记画面才转过去',
  editHint: (toolName) => `${VIEW_ONLY}。有哪几件用 ${toolName(ARTIFACT_KIND, 'read')} 看，指哪一件照抄它给的整行地址。`,
  /** 这种文件助手和页面都写不了：说现在能怎么办（tools.mjs 的 propose）。 */
  instead: VIEW_ONLY,
  agent: agentOn(desk),
  close: () => desk?.close(),
});

export const threeDFormat = threeDFormatOn();
