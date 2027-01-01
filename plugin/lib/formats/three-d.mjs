// 三维（.glb）：成品的格式。`model` 和 `parts/<节点号>` 两种文档照原件认出来（three-d/parts.mjs），人的改动记在上面（three-d/edit.mjs）；
// 工作目录里的文件＝原件照这几份文档放一遍（three-d/build.mjs）。页面能改，助手现在只能看和说。
// 这里只读文字、不起进程、不载入那几个三维库：没有三维文件的人，模块起来的时间和内存不变。
import { createHash } from 'node:crypto';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { BufferError } from '../errors.mjs';
import { quoteOf, writeAt } from '../place.mjs';
import { MANY_PLACES } from '../places.mjs';
import { ARTIFACT_KIND } from '../protocols.mjs';
import { LIMITS, overSize, readGlb } from '../three-d/glb.mjs';
import { compare, inTree } from '../three-d/compare.mjs';
import { act, baseOf } from '../three-d/acts.mjs';
import { build, misfit } from '../three-d/build.mjs';
import { checkEdits, editsByPath, editsOf, factsOf, itemsOf, nowOf, put, putItem, shiftOf, stale, tidy } from '../three-d/edit.mjs';
import { formOf, labelsOf, MOST_PARTS, tableOf } from '../three-d/parts.mjs';
import { changeOf, sentence } from '../three-d/say.mjs';
import { readShown } from '../three-d/shown.mjs';
import { overPage, unpackedSize } from '../three-d/size.mjs';
import { fromWhere, readArea, roundTime, writeArea } from '../three-d/view.mjs';
import { MODEL, namesIn, PART, threeDPlaces } from './three-d-places.mjs';

export const VIEW_ONLY = '三维现在只能看和说。要改就用脚本改文件，存回原处';
const OVER_ONLY = `超过 ${MOST_PARTS.toLocaleString('en-US')} 件，只能看和说`;
const EXTENSIONS = Object.freeze(['.glb']);
/** 一份文件的旧原件合计留多少；最近几版一定留。更早的先清。 */
export const ORIGINALS = Object.freeze({ path: 'model', keep: 3, bytes: 500 * 1024 * 1024, gone: '那一版的模型没留着' });
/** 首页那张小图的边长。 */
const HOME_CARD = 480;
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

const modelOf = ({ by, name, clips, tris, box, parts, count, bone, lacks, over, moreClips }) => ({
  ...(name ? { name } : {}), ...(by ? { by } : {}), tris, box, parts, ...(count > 1 ? { count } : {}), ...(bone ? { bone } : {}),
  ...(clips.length > 0 ? { clips: clips.map(({ name, long }) => ({ name, long })) } : {}), ...(moreClips ? { moreClips } : {}), ...(lacks?.length ? { lacks } : {}),
  ...(over ? { over: `超过 ${MOST_PARTS} 件，只能指整个模型` } : {}),
});
const briefOf = ({ tris, bone, count, lacks }) => ({ tris, ...(bone ? { bone } : {}), ...(count > 1 ? { count } : {}), ...(lacks?.length ? { lacks } : {}) });
/** 认的那半里给改动用的几样、认法号（edit.mjs）不交给助手。 */
const shown = ({ own, stand, looks, spread, skinned, carrier, shared, rules, ...data }) => data;
/** 改过的件另带 `edits`。 */
const editsAt = (raw, path) => {
  const edits = editsOf(raw.get(path));
  return Object.keys(edits).length > 0 ? { edits } : {};
};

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
    const raw = dataIn(docs);
    if (!raw.get(MODEL)) return { model: null, parts: [] };
    const documents = nowOf(raw), model = documents.get(MODEL);
    const names = labelsOf(documents);
    const wanted = ids && new Set(ids.map((id) => (PART.test(id) ? id : `parts/${id}`)));
    const addressed = file !== undefined && Number.isInteger(v);
    const line = (path) => (addressed ? writeAt({ file, v, path: path.split('/'), words: names.get(path)?.path }) : undefined);
    const parts = inTree(documents).filter((path) => !wanted || wanted.has(path)).map((path) => {
      const data = documents.get(path);
      return { ...(addressed ? { at: line(path) } : { part: path, name: names.get(path)?.path }), ...(wanted ? { data: shown(data) } : briefOf(data)), ...editsAt(raw, path) };
    });
    const missing = wanted && [...wanted].filter((path) => !documents.has(path));
    return {
      model: { ...modelOf(model), ...editsAt(raw, MODEL) },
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

/** 藏着什么、只看着什么，说成一句，最多点名三件。`seeing.src` 和手上这一版对不上的不说：号认不得。 */
function shownWords(seeing, documents) {
  if (!documents?.get(MODEL) || typeof seeing?.src !== 'string') return '';
  const { hidden, solo } = readShown(seeing, documents);
  const named = (list) => list.slice(0, 3).map((part) => `「${quoteOf(namesIn(documents).get(part).path)}」`).join('');
  return [
    solo.length === 1 ? `只看着${named(solo)}` : solo.length > 1 && `只看着 ${solo.length} 件：${named(solo)}`,
    hidden.length > 0 && `藏着 ${hidden.length} 件：${named(hidden)}`,
  ].filter(Boolean).join('，');
}

/** 人正看着哪：从哪个方向、动画停在哪一刻、藏着和只看着什么。`area` 原样抄给 look 就是这个角度、这一刻（藏着的它不带，look 照旧全画）。 */
function focusForAgent({ seeing } = {}, documents) {
  const from = fromWhere(seeing?.turn);
  const moment = typeof seeing?.clip === 'string' && Number.isFinite(seeing.time) && seeing.time >= 0 && seeing.time < 1e7 ? { clip: seeing.clip.slice(0, 200), time: roundTime(seeing.time) } : null;
  const shown = shownWords(seeing, documents);
  if (!from && !moment && !shown) return {};
  const angle = from ? { yaw: seeing.turn.yaw, pitch: Math.max(-Math.PI / 2, Math.min(Math.PI / 2, seeing.turn.pitch)) } : null;
  return { seeing: { ...(from ? { from } : {}), ...moment, ...(shown ? { shown } : {}), ...(from || moment ? { area: writeArea({ ...angle, ...moment }) } : {}) } };
}
function sightForAgent({ seeing } = {}, stage = '') {
  if (!seeing) return undefined;
  const moment = seeing.clip === undefined ? '' : `动画停在「${seeing.clip}」${seeing.time} 秒`;
  return `${[seeing.from && `从${seeing.from}看着模型`, seeing.shown, moment].filter(Boolean).join('，')}${stage}`;
}

const TOO_LARGE = '这个模型太大，画不出小样';
/** 卡上出事只写文件名和一句话：再试也一样的说成画不出来，还能再试的照原样抛。 */
function unpaintable(error) {
  if (error?.code === 'too_large') return new BufferError('too_large', TOO_LARGE);
  if (error?.code === 'bad_file') return new BufferError('bad_file', error.message);
  return error?.final ? new BufferError('bad_file', '这个模型画不出小样') : error;
}
/** 画到一半文件换没换过：换过的话，刚才出的事不算数。 */
const stampOf = (path) => stat(path, { bigint: true }).then((info) => `${info.ino} ${info.mtimeNs} ${info.size}`, () => null);

/** 原件的零件表；坏的、要摆的超过电脑页面那条线的，不起进程就说画不了。 */
function tableIn(bytes) {
  let read, heavy, documents;
  const src = hashOf(bytes);
  try {
    read = readGlb(bytes);
    if (!read.problem) {
      heavy = overPage(unpackedSize(read.json, read.bin), 'desktop');
      documents = tableOf(read.json, { src });
    }
  } catch {
    throw new BufferError('bad_file', '这份 .glb 读不了');
  }
  if (read.problem) throw new BufferError('bad_file', read.problem);
  if (heavy) throw new BufferError('too_large', TOO_LARGE);
  return { documents, src };
}

/**
 * 小图（首页、白板卡面）：照磁盘上那个文件整个画一张，开没开着一样，藏着什么不管。只看不登记；排在助手的看一眼后面。
 * → { made 图在 `made` 里的编号, content 文件内容的哈希, width, height }。不分深浅。
 */
const faceOn = (desk, made) => async function face({ real, width, height, signal }) {
  const before = await stampOf(real);
  try {
    if ((await stat(real)).size > LIMITS.bytes) throw new BufferError('too_large', TOO_LARGE);
    const { documents, src } = tableIn(await readFile(real));
    // 原料就是那个文件本身：算图的进程按内容核对，半路换过的做不成，不会记错。
    const shown = await desk.look({ documents, source: () => real, store: made, width, height, as: 'webp', bare: true, last: true, signal });
    return { made: shown.key, content: src, width: shown.w, height: shown.h };
  } catch (error) {
    if (!signal?.aborted && await stampOf(real) !== before) throw new BufferError('unavailable', '文件刚换过，重取');
    throw unpaintable(error);
  }
};

/** `path` 上面改过的几层各自的矩阵，从上一层到整个模型。 */
function above(documents, path) {
  const out = [];
  for (let at = path; at !== MODEL;) {
    const up = documents.get(at)?.up;
    at = up === null || up === undefined ? MODEL : `parts/${up}`;
    const data = documents.get(at), shift = data && shiftOf(data, data.box.center);
    if (shift) out.push(shift);
  }
  return out;
}

/** `desk`：见 agentOn；`close()` 停掉算图进程。`made`：matter.mjs 的 sharedMade，给了才画得出小图。登记在模块起来时（main.mjs）。 */
export const threeDFormatOn = (desk, { made, placing = put } = {}) => Object.freeze({
  name: 'three-d',
  ...(desk && made ? { face: faceOn(desk, made) } : {}),
  extensions: EXTENSIONS,
  typed: EXTENSIONS,
  labels: Object.freeze({ file: '模型', base: '模型', entity: '零件', persistedPaths: 'model、parts/<节点号>', at: '零件地址', whole: '整个模型' }),
  limits: Object.freeze({ entities: MOST_PARTS, documentBytes: 32 * 1024 }),
  derived: true,
  /** 列在「全部文件」里，按名找、最近改过的跟着收；找回不列，和别的成品格式一样（lost.mjs）。不能新建；小图是 face 画的，这么大。 */
  home: Object.freeze({ face: HOME_CARD }),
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
      documents = factsOf(read.json, { src: hashOf(bytes), form: hashOf(formOf(read.json)), bin: read.bin, hash: hashOf });
    } catch {
      throw new BufferError('bad_file', '这份 .glb 读不了');
    }
    return { documents, ...(documents.get(MODEL).over ? { viewOnly: { message: OVER_ONLY, saveAs: false } } : {}) };
  },
  serialize() {
    throw new Error('三维的文件不从文档写');
  },
  /** 一项改动都没有：写回就是原件那份字节。 */
  untouched: (documents) => editsByPath(new Map([...documents].map(([path, data]) => [path, tidy(data)]))).size === 0,
  async render(documents, { to, source }) {
    const original = await readFile(await source(baseOf(documents)));
    let bytes;
    try {
      bytes = build(original, documents, placing);
    } catch (error) {
      if (error.why) error.final = true; // 放不回的再试也一样
      throw error;
    }
    await writeFile(to, bytes);
    // 换上去之前把写下的读回来：读得了，描述场景那段后面的一字没动。
    const written = await readFile(to);
    const rest = (one) => one.subarray(20 + one.readUInt32LE(12));
    if (readGlb(written).problem || !rest(written).equals(rest(original))) throw new BufferError('bad_file', '写出来的和原件的数据对不上');
    return { hash: hashOf(written) };
  },
  /**
   * 收之前对账：认的那半和照原件认出来的一字不差，放回去再认一遍和要写的一样（three-d/build.mjs 的 misfit）。
   * 对得上没有；不然是不收的那句话，说得出是哪一件。
   */
  factsFit(documents, original) {
    const named = (path) => (path === MODEL ? '整个模型' : `「${quoteOf(labelsOf(documents).get(path)?.path ?? path)}」`);
    let wrong;
    try {
      wrong = misfit(original, documents, { hash: hashOf, placing });
    } catch (error) {
      if (!error.why) throw error;
      return `${named(error.path)}：${error.message}`;
    }
    return wrong ? `这一步放不回文件，没做：${named(wrong.path)}对不上` : undefined;
  },
  pieces: (data) => (typeof data?.src === 'string' ? [data.src] : []),

  /**
   * 认的那半是照原件认出来的，认法变了就照原件重认，不算一版。`documents`：记录拼回来的；`parsed`：手上这份文件认出来的。
   * 是同一份原件、认法号是从前的、从前的件号都还在，才换上新认的（改的那几样照旧）；不然原样。
   */
  refresh(documents, parsed) {
    const model = documents.get(MODEL), now = parsed.get(MODEL);
    if (!model || !now || model.src !== now.src || !stale(documents)) return documents;
    if ([...documents.keys()].some((path) => !parsed.has(path))) return documents;
    return new Map([...parsed].map(([path, data]) => [path, { ...data, ...editsOf(documents.get(path)) }]));
  },

  // ---- 收不收 ----
  validate: (path, data) => {
    const wrong = problemOf(path, data) ?? checkEdits(path, data);
    return wrong && `${path}：${wrong}`;
  },
  act,
  baseOf,
  normalize: () => new Map(),
  merge: () => null,
  mergeIncoming: (path, current, incoming) => incoming,

  // ---- 版本、撤销 ----
  /** 一件里的一项一项（steps.mjs 各退各的）：认的那半整个算一项，平时谁也不改它。没有谁圈着谁。 */
  itemsOf: (path, data) => itemsOf(data),
  putItem: (path, data, item, value) => putItem(data, item, value),
  heldBy: () => [],
  sayOf(before, after, notes = []) {
    const known = new Map(notes.map((note) => [note.path, note]));
    return sentence([...after].map(([path, data]) => known.get(path) ?? changeOf(path, before.get(path), data)));
  },
  annotate: (path, before, after, documents) => changeOf(path, before, after, documents && (() => ({ name: labelsOf(documents).get(path)?.label, above: above(documents, path) }))) ?? undefined,
  summarize(changes, notes = []) {
    const paths = new Set(changes.map(({ path }) => path));
    const ids = changes.filter(({ path }) => PART.test(path)).map(({ path }) => path.slice(path.indexOf('/') + 1));
    const say = sentence(notes.filter((note) => paths.has(note?.path)));
    return { ...(ids.length > 0 ? { parts: { count: ids.length, ids: ids.slice(0, NAMED) } } : {}), ...(say ? { say } : {}) };
  },
  versionForAgent(raw, { full }) {
    const documents = nowOf(raw), model = documents.get(MODEL), names = labelsOf(documents);
    return {
      model: model ? { ...(full ? shown(model) : modelOf(model)), ...editsAt(raw, MODEL) } : null,
      parts: inTree(documents).map((path) => ({ part: path, ...(full ? { data: shown(documents.get(path)) } : { name: names.get(path)?.path }), ...editsAt(raw, path) })),
    };
  },
  compareForAgent: compare,

  // ---- 位置、助手 ----
  manyPlaces: MANY_PLACES,
  ...threeDPlaces,
  focusForAgent,
  sightForAgent,
  pointNote: '转到背面、或被人藏起来的那一件，人点一下标记画面才转过去',
  editHint: (toolName) => `${VIEW_ONLY}。有哪几件用 ${toolName(ARTIFACT_KIND, 'read')} 看，指哪一件照抄它给的整行地址。`,
  /** 这种文件助手和页面都写不了：说现在能怎么办（tools.mjs 的 propose）。 */
  instead: VIEW_ONLY,
  agent: agentOn(desk),
  close: () => desk?.close(),
});

export const threeDFormat = threeDFormatOn();
