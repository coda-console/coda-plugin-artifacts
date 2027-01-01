// 认出来的东西 ↔ 三种文档（`timeline`、`tracks/<键>`、`edits/<编号>`），和公共时间线要的 `T`。不引 node:。

import { BufferError } from '../errors.mjs';
import { SAY } from './daw.mjs';
import { q } from '../timeline/q.mjs';

/** 认法号：认法一改就加一。 */
export const RULES = 1;

/**
 * project（daw.mjs、single.mjs 认出来的）＋ 读过的录音 → Map<文档路径, 数据>。
 * `media` 是 Map<引用名, { hash, ... } | { lack: 一句话 }>：读到的记进 `timeline.media`，片段指着它的摘要；
 * 读不到的片段指着 `unread:<引用名>`，记着原来的路径（`file`）和原因。
 */
export function documentsOf(project, src, media) {
  const held = new Map();
  for (const one of media.values()) {
    if (one.hash === undefined) continue;
    const { hash, lacks, ...entry } = one;
    if (!held.has(hash)) held.set(hash, entry);
  }
  let length = 0;
  const documents = new Map();
  for (const track of project.tracks) {
    const clips = track.clips.map((from, i) => {
      const found = from.ref === undefined ? undefined : media.get(from.ref);
      const lacks = new Set(from.lacks);
      for (const lack of found?.lacks ?? []) lacks.add(lack);
      const clip = { key: `${track.key}-${i + 1}`, at: from.at };
      if (from.ref !== undefined) {
        // 录音够不够长：量到了照量的，量不到照工程里写的。
        const has = found?.seconds ?? from.length;
        if (typeof has === 'number' && (from.in < -0.01 || (from.loop ? from.loop[1] : from.out) > has + 0.01)) lacks.add(SAY.short);
      }
      if (found?.hash !== undefined) {
        clip.media = found.hash;
      } else if (from.ref !== undefined) {
        // 没读到也是录音，入点、循环按秒：顶一个认得出的键，不然公共时间线当它是音符。
        const { path } = project.refs.get(from.ref);
        clip.media = `unread:${from.ref}`;
        held.set(clip.media, { in: 'unread', path });
        clip.file = path;
        lacks.add(found.lack);
      }
      clip.in = from.in;
      clip.out = from.out;
      for (const name of ['loop', 'stretch', 'level', 'name']) if (from[name] !== undefined) clip[name] = from[name];
      if (lacks.size > 0) clip.lacks = [...lacks];
      length = Math.max(length, clip.at[1]);
      return clip;
    });
    const data = { name: track.name, kind: track.kind, up: track.up, level: track.level };
    if (track.muted) data.muted = true;
    if (track.lacks.length > 0) data.lacks = track.lacks;
    data.clips = clips;
    documents.set(`tracks/${track.key}`, data);
  }
  const timeline = {
    src,
    by: RULES,
    unit: project.unit,
    length: q(length),
    tempo: project.tempo,
    meter: project.meter,
    marks: project.marks,
    media: Object.fromEntries([...held].sort(([a], [b]) => (a < b ? -1 : 1))),
    order: project.tracks.map((track) => track.key),
  };
  if (project.lacks.length > 0) timeline.lacks = project.lacks;
  return new Map([['timeline', timeline], ...documents]);
}

/** 改的那两项，别的都是认出来的。 */
const mine = ({ gain, mute }) => ({ ...(gain === undefined ? {} : { gain }), ...(mute === undefined ? {} : { mute }) });

/**
 * 认的那半是照原件和它旁边的录音认出来的：载入时拿眼前再认的（`parsed`）换上，不算一版。认法变了的整份换；认法没变的，
 * 只换那时没读到、现在读得到的那几段录音。原来读到的现在没了，仍指着原来那一段：版本之间照它比，转好的那份也还在。
 * 不是同一份原件、有轨对不上的，原样。
 */
export function refreshed(documents, parsed) {
  const was = documents.get('timeline'), now = parsed.get('timeline');
  const tracks = [...documents.keys()].filter((path) => path.startsWith('tracks/'));
  if (!was || was.src !== now?.src || tracks.some((path) => !parsed.has(path))) return documents;
  if (was.by !== now.by) return new Map([...documents, ...[...parsed].map(([path, data]) => [path, { ...data, ...mine(documents.get(path) ?? {}) }])]);
  const read = ({ media }, { media: key }) => key !== undefined && media[key].in !== 'unread';
  const next = new Map(documents), media = new Map();
  let found = false;
  for (const path of tracks) {
    const data = documents.get(path), fresh = parsed.get(path).clips;
    const clips = data.clips.map((clip, n) => {
      if (read(was, clip) || !read(now, fresh[n])) return clip;
      found = true;
      return fresh[n];
    });
    next.set(path, { ...data, clips });
    for (const { media: key } of clips) if (key !== undefined) media.set(key, was.media[key] ?? now.media[key]);
  }
  if (!found) return documents;
  return next.set('timeline', { ...was, media: Object.fromEntries([...media].sort(([a], [b]) => (a < b ? -1 : 1))) });
}

/** 三种文档 → `T`：原件里的编排。改的那两项（`gain`、`mute`）和 `edits/` 不进来。 */
export function index(documents) {
  const timeline = documents.get('timeline');
  if (!timeline || !Array.isArray(timeline.order)) throw new BufferError('bad_file', '这份音乐没有认出时间线');
  const tracks = [];
  const clips = [];
  for (const key of timeline.order) {
    const track = documents.get(`tracks/${key}`);
    if (!track) throw new BufferError('bad_file', `这份音乐少了一条轨（${key}）`);
    tracks.push({ key, name: track.name, ...(track.up ? { up: track.up } : {}) });
    for (const one of track.clips) {
      const clip = { key: one.key, track: key, at: one.at };
      if (one.media !== undefined) clip.media = one.media;
      clip.in = one.in;
      clip.out = one.out;
      for (const name of ['loop', 'stretch', 'level']) if (one[name] !== undefined) clip[name] = one[name];
      clips.push(clip);
    }
  }
  return { src: timeline.src, unit: timeline.unit, length: timeline.length, tempo: timeline.tempo, tracks, clips };
}
