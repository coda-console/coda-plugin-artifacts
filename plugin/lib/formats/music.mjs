// 音乐（.dawproject 和单条录音）：成品的格式。三种文档照原件认出来（music/read.mjs），一处和改动记在公共时间线上（timeline/）。
// 这一版只看不改：认出来的每一份都标 viewOnly、不给 untouched，缓冲层于是一批写都不收（derived.mjs 的 admit），页面、助手、恢复走的都是那一处。
// 模块起来时不载 zip、XML：认文件的那几个到头一次打开音乐才载。
import { BufferError } from '../errors.mjs';
import { MANY_PLACES } from '../places.mjs';
import { refreshed } from '../music/documents.mjs';
import { ARTIFACT_KIND } from '../protocols.mjs';
import { musicAgent, NOT_YET } from './music-agent.mjs';
import { musicPlaces, WHOLE } from './music-places.mjs';

const EXTENSIONS = Object.freeze(['.dawproject', '.mp3', '.wav', '.m4a']);
/** 一份文件的上限；同 music/read.mjs 的 LIMITS.bytes（测试核对）。不从那边引：一引就把 zip、XML 带进来了。 */
const MOST_BYTES = 500 * 1024 * 1024;
/** 旧版的原件清掉了。 */
const GONE = '那一版的文件没留着';
const TRACK = /^tracks\/[^/]+$/;
const isPath = (path) => path === 'timeline' || TRACK.test(path) || /^edits\/[^/]+$/.test(path);
const plain = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const trackPaths = (documents) => [...documents.keys()].filter((path) => TRACK.test(path));

/** 认一份原件。按段读的 parse 手上只有内容，没有文件名，所以认哪一种看开头，不看扩展名。`beside`：工程旁边的录音凭它找。 */
const parseWith = (options) => async function parse(source, { signal, beside } = {}) {
  const [{ read }, { sniff }] = await Promise.all([import('../music/read.mjs'), import('../music/media.mjs')]);
  const head = source.read(0, 2);
  const kind = head[0] === 0x50 && head[1] === 0x4b ? 'dawproject' : sniff(source);
  if (kind === null) throw new BufferError('bad_file', '认不出内容：不是 .dawproject 工程，也不是 .mp3、.wav、.m4a 录音');
  const { documents, problem } = await read(source, kind, { ...options, signal, beside });
  if (problem) throw new BufferError('bad_file', problem);
  return { documents, viewOnly: { message: NOT_YET, saveAs: false } };
};

const titled = (documents, path) => ({ track: path.slice('tracks/'.length), name: documents.get(path).name });

/** 放音：一段录音转成页面放得了的（music/sound.mjs）。头一次要声音才载，没载过就没有在做的。 */
let sound = null;
const soundModule = async () => (sound ??= await import('../music/sound.mjs'));

/** `options`：交给 music/read.mjs、sound.mjs 的 { afconvert, tmp }，测试换成别的。 */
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
  instead: NOT_YET,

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
  async render() {
    throw new BufferError('read_only', NOT_YET);
  },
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
  validate: (path, data) => (isPath(path) && plain(data) ? undefined : `${path}：认不得的文档`),
  normalize: () => new Map(),
  merge: () => null,
  mergeIncoming: (path, current, incoming) => incoming,

  // ---- 版本 ----
  summarize(changes) {
    const ids = changes.filter(({ path }) => TRACK.test(path)).map(({ path }) => path.slice('tracks/'.length));
    return ids.length > 0 ? { tracks: { count: ids.length, ids: ids.slice(0, 20) } } : {};
  },
  versionForAgent(documents, { full }) {
    const timeline = documents.get('timeline');
    return {
      music: timeline ? (full ? timeline : { length: timeline.length, unit: timeline.unit }) : null,
      tracks: (timeline?.order ?? []).map((key) => `tracks/${key}`).filter((path) => documents.has(path))
        .map((path) => (full ? { ...titled(documents, path), data: documents.get(path) } : { ...titled(documents, path), clips: documents.get(path).clips.length })),
    };
  },
  compareForAgent(before, after) {
    const [old, now] = [trackPaths(before), trackPaths(after)];
    return {
      added: now.filter((path) => !before.has(path)).map((path) => titled(after, path)),
      removed: old.filter((path) => !after.has(path)).map((path) => titled(before, path)),
      changed: now.filter((path) => before.has(path) && JSON.stringify(before.get(path)) !== JSON.stringify(after.get(path))).map((path) => titled(after, path)),
      ...(before.get('timeline')?.src === after.get('timeline')?.src ? {} : { replaced: true }),
    };
  },

  // ---- 位置、助手 ----
  manyPlaces: MANY_PLACES,
  ...musicPlaces,
  editHint: (toolName) => `哪条轨、哪一段放着什么：${toolName(ARTIFACT_KIND, 'read')}（ids 给整行地址或 time[8b:16b]）。${NOT_YET}，写法见技能 music。`,
  agent: musicAgent,
});

export const musicFormat = musicFormatOn();
