// 音乐（.dawproject 和单条录音）：成品的格式。三种文档照原件认出来（music/read.mjs），一处和改动记在公共时间线上（timeline/）。
// 工程能剪、挪、调音量和静音：收不收只在 music/edit.mjs 的 act 答，写不写得进只在 music/put.mjs 的 refusal 答（factsFit），人、助手、恢复、采纳都过这两处。
// 单条录音只听只说：标 viewOnly、永远不算 untouched，缓冲层于是一批写都不收（derived.mjs 的 admit）。
// 模块起来时不载 zip、XML：认文件、写文件的那几个到头一次打开音乐才载。
import { BufferError, spoken } from '../errors.mjs';
import { createAsks, MUSIC_ASKS, MUSIC_WHOLE } from '../oa/asks.mjs';
import { MANY_PLACES } from '../places.mjs';
import { comparedSaid, versionOf } from '../music/compare.mjs';
import { panelLacks, recounted } from '../music/asked.mjs';
import { index, refreshed } from '../music/documents.mjs';
import { act, isSingle, LISTEN_ONLY, MOST_GAIN } from '../music/edit.mjs';
import { annotate, blocked, editsIn, joined, stepsSaid } from '../music/say.mjs';
import { musicKit } from '../proposal/kits/music.mjs';
import { equal } from '../proposal/values.mjs';
import { project } from '../timeline/plan.mjs';
import { ARTIFACT_KIND } from '../protocols.mjs';
import { musicAgentOn } from './music-agent.mjs';
import { musicPlaces, WHOLE } from './music-places.mjs';

const EXTENSIONS = Object.freeze(['.dawproject', '.mp3', '.wav', '.m4a']);
/** 一份文件的上限；同 music/read.mjs 的 LIMITS.bytes（测试核对）。不从那边引：一引就把 zip、XML 带进来了。 */
const MOST_BYTES = 500 * 1024 * 1024;
/** 旧版的原件清掉了。 */
const GONE = '那一版的文件没留着';
const TRACK = /^tracks\/[^/]+$/;
const isPath = (path) => path === 'timeline' || TRACK.test(path) || /^edits\/[^/]+$/.test(path);
const plain = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const EDIT = /^edits\/[^/]+$/;
const trackPaths = (documents) => [...documents.keys()].filter((path) => TRACK.test(path));

/** 写文件的那一份（music/put.mjs）：和认文件的一起载，所以问得到它的时候一定已经在了。 */
let writer;
/** 认一份原件。按段读的 parse 手上只有内容，没有文件名，所以认哪一种看开头，不看扩展名。`beside`：工程旁边的录音凭它找。 */
const parseWith = (options) => async function parse(source, { signal, beside } = {}) {
  const [{ read }, { sniff }, put] = await Promise.all([import('../music/read.mjs'), import('../music/media.mjs'), import('../music/put.mjs')]);
  writer = put;
  const head = source.read(0, 2);
  const kind = head[0] === 0x50 && head[1] === 0x4b ? 'dawproject' : sniff(source);
  if (kind === null) throw new BufferError('bad_file', '认不出内容：不是 .dawproject 工程，也不是 .mp3、.wav、.m4a 录音');
  const { documents, problem } = await read(source, kind, { ...options, signal, beside });
  if (problem) throw new BufferError('bad_file', problem);
  return { documents, ...(isSingle(documents) ? { viewOnly: { message: LISTEN_ONLY, saveAs: false, usual: true } } : {}) };
};

/** 一份文档自己写得对不对；和原件、和别的几份对不对得上由 factsFit 问。 */
function problemOf(path, data, before) {
  if (!isPath(path) || !plain(data)) return '认不得的文档';
  if (EDIT.test(path)) return before && !equal(before, data) ? '一步只加、只整份去掉，不改' : undefined;
  if (path === 'timeline') return typeof data.src === 'string' && Array.isArray(data.order) && plain(data.media) ? undefined : '不是一条时间线';
  const { gain, mute } = data;
  if (typeof data.name !== 'string' || !Array.isArray(data.clips) || !data.clips.every(plain)) return '不是一条轨';
  if (gain !== undefined && !(Number.isFinite(gain) && gain >= 0 && gain <= MOST_GAIN)) return `音量是 0 到 ${MOST_GAIN} 的数`;
  return mute === undefined || typeof mute === 'boolean' ? undefined : '静音写 true 或 false';
}

/** 一条轨切成三项：音量、静音各退各的，认的那半整个算一项，平时谁也不改它。一步、时间线都是整份。 */
function itemsOf(path, data) {
  if (!TRACK.test(path)) return new Map([['', data]]);
  const { gain, mute, ...facts } = data;
  return new Map([['', facts], ...Object.entries({ gain, mute }).filter(([, value]) => value !== undefined)]);
}
function putItem(path, data, item, value) {
  const { [item]: _, ...rest } = data;
  return value === undefined ? rest : { ...rest, [item]: value };
}

const titled = (documents, path) => {
  const { name, gain, level, mute, muted } = documents.get(path);
  return { track: path.slice('tracks/'.length), name, level: gain ?? level, ...(mute ?? muted ? { mute: true } : {}) };
};

/** 放音：一段录音转成页面放得了的（music/sound.mjs）。头一次要声音才载，没载过就没有在做的。 */
let sound = null;
const soundModule = async () => (sound ??= await import('../music/sound.mjs'));

/** 助手读一段时间时量多响。录音找不到、转不成、磁盘满了都不算错：说一句，别的照读。 */
const hearing = (options) => async (documents, hand) => {
  await soundModule();
  const { loudIn, loudOf } = await import('../music/loud.mjs');
  try {
    return { ...await loudOf(documents, hand, options), loudIn };
  } catch (error) {
    if (hand.signal?.aborted || !error.code) throw error;
    return { say: error instanceof BufferError ? error.message : '这一次没量出来有多响' };
  }
};

/** `options`：交给 music/read.mjs、sound.mjs、loud.mjs 的 { afconvert, tmp }，测试换成别的。 */
export const musicFormatOn = (options = {}) => Object.freeze({
  name: 'music',
  extensions: EXTENSIONS,
  typed: EXTENSIONS,
  /** 列在首页；名字就是文件名，没有缩略图。 */
  home: Object.freeze({}),
  labels: Object.freeze({ file: '音乐', base: '文件', entity: '轨', persistedPaths: 'timeline、tracks/<轨>、edits/<编号>', at: '整行地址或轨名', whole: WHOLE }),
  limits: Object.freeze({ entities: 2000, documentBytes: 8 * 1024 * 1024 }),
  derived: true,
  ranged: true,
  wholeChanges: true,
  direct: true,
  /** 页面要用原件：头一次打开就真抄一份；换过的只留最近两份。 */
  originals: Object.freeze({ path: 'timeline', keep: 2, bytes: 0, gone: GONE }),

  isPath,
  isPersisted: () => true,
  entityId: (path) => (TRACK.test(path) ? path.slice('tracks/'.length) : null),
  countEntities: (documents) => trackPaths(documents).length,

  // ---- 文件 ----
  decode: (bytes) => bytes,
  ceiling: Object.freeze({ bytes: MOST_BYTES, problem: '文件超过 500 MB' }),
  parse: parseWith(options),
  serialize() {
    throw new Error('音乐的文件不从文档写');
  },
  /** 一项改动都没有的工程：写回就是原件那份字节。 */
  untouched: (documents) => !isSingle(documents) && [...documents].every(([path, { gain, mute }]) => !EDIT.test(path) && gain === undefined && mute === undefined),
  async render(documents, { to, source, signal }) {
    const original = await source(documents.get('timeline').src);
    try {
      return { hash: await writer.put(original, documents, to, { signal }) };
    } catch (error) {
      if (error.code === 'invalid') error.final = true; // 写不进的再试也一样；读回来对不上的还试
      throw error;
    }
  },
  /** 收之前问写不写得进：和写的时候走的是同一段。 */
  factsFit: (documents, original) => writer.refusal(original, documents),
  async made(body, documents, hand) {
    if (body?.do !== 'sound') throw new BufferError('invalid', `认不得的做法：${String(body?.do).slice(0, 40)}`);
    return (await soundModule()).soundOf(documents, body.media, hand, options).catch(async (error) => {
      // 从前那一版的原件清掉了：是没留着，不是这一次没取到。
      if (hand.past && error.code === 'bad_file' && await hand.held(documents.get('timeline').src) === null) return { problem: 'missing', say: GONE };
      throw error;
    });
  },
  async copy() {
    throw new BufferError('invalid', '音乐不支持另存');
  },
  busy: (store) => sound?.soundBusy(store) ?? false,
  pieces: (data) => (typeof data?.src === 'string' ? [data.src] : []),
  refresh: refreshed,

  // ---- 收不收 ----
  validate(path, data, before) {
    const wrong = problemOf(path, data, before);
    return wrong && `${path}：${wrong}`;
  },
  act,
  /** 面板只剪、只挪、只改音量和静音；再调一次时去掉的是自己上次那几步。 */
  refusesProposal(path, before, after) {
    if (EDIT.test(path)) return undefined;
    if (!before || !after || !TRACK.test(path)) return `${path}：面板只能剪、挪、改音量、静音`;
    return equal(itemsOf(path, before).get(''), itemsOf(path, after).get('')) ? undefined : `${path}：面板只能改音量、静音`;
  },
  baseOf: (documents) => documents.get('timeline')?.src ?? null,
  /** 采纳和助手的写（`place`）：新的几步次序号、盖掉的由这里重算，和 /act 一样不信外面给的。恢复、撤销放回来的是从前收过的，不动。 */
  normalize: (documents, touched = [], before = new Map(), { place = false } = {}) => (place ? spoken(() => recounted(documents, touched, before)) : new Map()),
  merge: () => null,
  mergeIncoming: (path, current, incoming) => incoming,

  // ---- 版本、撤销 ----
  itemsOf,
  putItem,
  /** 去掉、放回一步以前问：会让别的内容从听得到变成听不到的，整步不做（timeline/record.mjs 的 held）。助手去掉一步问的是同一个。 */
  heldBy(result, path, was) {
    const stuck = EDIT.test(path) ? blocked(was, result) : null;
    return stuck ? [{ stay: true, why: stuck.why, by: stuck.held.find(({ by }) => by)?.by, held: stuck.held }] : [];
  },
  sayOf: (before, after, notes = []) => joined(notes).say,
  alsoOf: (notes) => joined(notes).also ?? [],
  annotate,
  /** `say` 是这一步做了什么，`also` 是做完以后要多说的几句（自动化留在原处，原来连着的分开了）。 */
  summarize(changes, notes = []) {
    const ids = changes.filter(({ path }) => TRACK.test(path)).map(({ path }) => path.slice('tracks/'.length)), paths = new Set(changes.map(({ path }) => path));
    return { ...(ids.length > 0 ? { tracks: { count: ids.length, ids: ids.slice(0, 20) } } : {}), ...joined(notes.filter((note) => paths.has(note?.path))) };
  },
  versionForAgent(documents, { full }) {
    const timeline = documents.get('timeline'), edits = editsIn(documents);
    return {
      music: timeline ? (full ? timeline : { length: project(index(documents), edits).length, unit: timeline.unit }) : null,
      ...(edits.length > 0 ? { edits: full ? edits : stepsSaid(documents) } : {}),
      tracks: (timeline?.order ?? []).map((key) => `tracks/${key}`).filter((path) => documents.has(path))
        .map((path) => (full ? { ...titled(documents, path), data: documents.get(path) } : { ...titled(documents, path), clips: documents.get(path).clips.length })),
    };
  },
  /** 说得出内容：哪条轨的第几小节没了、多了、挪了，哪条轨的音量、静音变了（music/compare.mjs）；`edits` 是差在哪几步。 */
  compareForAgent(before, after) {
    const [had, has] = [before, after].map((documents) => stepsSaid(documents));
    const [added, removed] = [has.filter(({ path }) => !before.has(path)), had.filter(({ path }) => !after.has(path))];
    return {
      ...comparedSaid(versionOf(before), versionOf(after)),
      ...(added.length + removed.length > 0 ? { edits: { added, removed } } : {}),
      ...(before.get('timeline').src === after.get('timeline').src ? {} : { replaced: true }),
    };
  },

  // ---- 位置、助手 ----
  manyPlaces: MANY_PLACES,
  ...musicPlaces,
  editHint: (toolName) => `哪条轨、哪一段放着什么：${toolName(ARTIFACT_KIND, 'read')}（ids 给整行地址或 time[8b:16b]）。工程要剪、挪、调音量：${toolName(ARTIFACT_KIND, 'write')}，写法见技能 music；单条录音不改。`,
  agent: musicAgentOn(hearing(options)),

  // ---- 方案 ----
  kit: musicKit,
  asks: createAsks(MUSIC_ASKS, { ...MUSIC_WHOLE, most: { rows: 4, words: 4 } }),
  skill: 'music',
  panelProblem: panelLacks,
  panelGuide: '写法见技能 music 的 references/tweak-panel.md',
  proposalHint: (toolName) => `工程里剪哪、挪哪、多大声，人说不准、想自己听着挑时，可以用 ${toolName(ARTIFACT_KIND, 'propose')} 给一块能调的面板（写法见技能 music 的 references/tweak-panel.md）；单条录音不给。`,
});

export const musicFormat = musicFormatOn();
