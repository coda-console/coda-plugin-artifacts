// 助手读音乐（tools.mjs 的 read 问格式的 agent 成员）。这一版只看不改：什么写都答同一句。
// 回的是「现在的样子」：原件照记着的几步重放（timeline/plan.mjs），每条轨、每个片段带整行地址，照抄就指得回去。
import { BufferError } from '../errors.mjs';
import { index } from '../music/documents.mjs';
import { readAt, writeAt } from '../place.mjs';
import { reveal } from '../timeline/places.mjs';
import { project } from '../timeline/plan.mjs';
import { gather, TICK } from '../timeline/q.mjs';
import { timelinePlaces } from './music-places.mjs';

export const NOT_YET = '这一版还不能改';

const unique = (list) => [...new Set(list)];

/** 一版的文档 → 重放出来的样子，和写地址、认地址要用的。`docs`：路径 → { data, sha256 }。 */
function viewOf(docs, { file, v }) {
  const data = new Map([...docs].map(([path, doc]) => [path, doc.data]));
  const t = index(data);
  const edits = [...data].flatMap(([path, one]) => (path.startsWith('edits/') ? [one] : []));
  const addressed = Number.isInteger(v);
  const line = (path, blocks) => (addressed ? { at: writeAt({ file, v, path, blocks }) } : {});
  /** 能写成一行的一处：照 tell 说的写。 */
  const told = (location) => line(timelinePlaces.tell(location, data).path);
  return { data, docs, t, plan: project(t, edits), file, v, line, told };
}

/** 现在听得到的一截，说给助手的样子。话挂在哪个片段上记进 `said`，回答拼好了再由 `once` 填。 */
function clipLine({ data, t, file, line, told, said }, track, piece) {
  const clip = data.get(`tracks/${track}`).clips.find(({ key }) => key === piece.clip);
  const media = clip.media === undefined ? undefined : data.get('timeline').media[clip.media];
  const name = media?.path?.split('/').pop() ?? (media?.in === 'self' ? file.split('/').pop() : undefined);
  const out = {
    ...(piece.pass === undefined ? told({ src: t.src, clip: piece.clip }) : line(['clips', piece.clip, String(piece.pass)])),
    now: piece.now,
    ...(name ? { media: name } : {}),
    ...(piece.pass === undefined ? {} : { pass: piece.pass }),
  };
  for (const lack of clip.lacks ?? []) said.clips.push({ line: out, who: piece.clip, lack });
  return out;
}

/** 一条轨一行。轨上的话和片段里的话分开记；一条轨里几个片段同一句只记一次，带个数。 */
function trackLine({ data, docs, t, plan, told, said }, key) {
  const one = data.get(`tracks/${key}`);
  const heard = new Set(plan.lanes.get(key).map(({ clip }) => clip));
  const within = new Map();
  for (const clip of one.clips) {
    if (heard.has(clip.key)) for (const lack of unique(clip.lacks ?? [])) within.set(lack, (within.get(lack) ?? 0) + 1);
  }
  const out = {
    ...told({ src: t.src, tracks: [key] }),
    name: one.name,
    level: one.gain ?? one.level,
    ...(one.mute ?? one.muted ? { mute: true } : {}),
    clips: heard.size,
    hash: docs.get(`tracks/${key}`).sha256,
  };
  for (const lack of one.lacks ?? []) said.tracks.push({ line: out, who: key, lack });
  for (const [lack, n] of within) said.inside.push({ line: out, who: key, lack, n });
  return out;
}

/**
 * 同一句落在几处的只说一遍，带上是哪几处；只落在一处的留在那一行的 `lacks` 里。
 * 回那些说一遍的句子；`said` 里是 { line, who, lack, n? }，同一处可以来好几行。
 */
function once(said) {
  const kinds = [
    [said.tracks, '几条轨都有', (rows) => rows.keys(), (lack) => lack],
    [said.inside, '几条轨的片段里都有', (rows) => [...rows].map(([who, { n }]) => `${who} ${n} 个`), (lack, { n }) => `片段里（${n} 个）：${lack}`],
    [said.clips, '几个片段都有', (rows) => rows.keys(), (lack) => lack],
  ];
  return kinds.flatMap(([list, head, names, alone]) => {
    const by = new Map();
    for (const row of list) by.set(row.lack, (by.get(row.lack) ?? new Map()).set(row.who, row));
    for (const { line, who, lack, n } of list) {
      if (by.get(lack).size > 1) continue;
      const text = alone(lack, by.get(lack).get(who));
      if (!line.lacks?.includes(text)) (line.lacks ??= []).push(text);
    }
    return [...by].filter(([, rows]) => rows.size > 1).map(([lack, rows]) => `${head}（${[...names(rows)].join('、')}）：${lack}`);
  });
}

/** 一段时间里各轨放着什么：空着的轨也列。一刻的那一行指整条轨。 */
function within(view, [start, end], tracks) {
  const { t, plan, line } = view, moment = end - start < TICK * 2;
  return tracks.map((track) => ({
    ...line(['tracks', track], moment ? [] : [`${start}${t.unit}:${end}${t.unit}`]),
    clips: plan.lanes.get(track).filter(({ now }) => now[0] < end && start < now[1]).map((piece) => clipLine(view, track, piece)),
  }));
}

/** `ids` 里的一个地址 → { tracks, clips, within } 里要添的几样。 */
function asked(view, id) {
  const { data, t, plan, file, v } = view;
  const one = readAt(id, unique([file, file.split('/').pop()]));
  if (one.thread) throw new BufferError('invalid', `ids 写地址，不写批注编号（${id}）：批注用 threads 读`);
  if (one.v !== undefined && one.v !== v) throw new BufferError('invalid', `「${id}」是第 ${one.v} 版的地址，现在是第 ${v} 版：照这次 read 给的整行抄`);
  const { location } = timelinePlaces.readPlace([one], data);
  if (location.whole) return {};
  const kind = one.path?.[0] ?? 'tracks';
  const pieces = (track) => plan.lanes.get(track).map((piece) => ({ track, piece }));
  if (kind === 'clips') {
    const [, clip, nth] = one.path, { track } = t.clips.find(({ key }) => key === clip);
    const mine = pieces(track).filter(({ piece }) => piece.clip === clip && (nth === undefined || String(piece.pass) === nth));
    return { tracks: [track], clips: mine.map(({ piece }) => clipLine(view, track, piece)) };
  }
  const named = location.tracks ?? unique(location.parts.flatMap(({ track }) => track ?? []));
  const order = t.tracks.map(({ key }) => key).filter((key) => named.length === 0 || named.includes(key));
  if (!one.blocks?.length) return { tracks: order, clips: order.flatMap((track) => pieces(track).map(({ piece }) => clipLine(view, track, piece))) };
  return { within: gather(reveal(location, plan).targets.map(({ now }) => now)).flatMap((span) => within(view, span, order)) };
}

export const musicAgent = Object.freeze({
  writable: 'timeline、tracks/<轨>、edits/<编号>',
  /** 哪个路径都放进 check：那里答的才是这一句。 */
  allows: () => true,
  check() {
    throw new BufferError('read_only', NOT_YET);
  },
  read(docs, { ids, file, v } = {}) {
    if (!docs.has('timeline')) return { music: null, tracks: [] };
    const said = { tracks: [], inside: [], clips: [] };
    const view = { ...viewOf(docs, { file, v }), said };
    const { data, t, plan, line } = view;
    const lacks = unique(data.get('timeline').lacks ?? []);
    const head = { ...line([]), music: { length: plan.length, unit: t.unit, tempo: plan.tempo, ...(lacks.length > 0 ? { lacks } : {}) } };
    /** 行都拼好了才知道哪几句要合起来说。 */
    const answer = (rest) => {
      const shared = once(said);
      return { ...head, ...(shared.length > 0 ? { sharedLacks: shared } : {}), ...rest };
    };
    if (!ids?.length) return answer({ tracks: t.tracks.map(({ key }) => trackLine(view, key)) });
    const found = ids.map((id) => asked(view, id));
    const tracks = unique(found.flatMap((one) => one.tracks ?? []));
    const [clips, spans] = ['clips', 'within'].map((name) => found.flatMap((one) => one[name] ?? []));
    return answer({
      ...(tracks.length > 0 ? { tracks: tracks.map((key) => trackLine(view, key)), clips } : {}),
      ...(spans.length > 0 ? { within: spans } : {}),
    });
  },
  shows: (data) => data,
  look() {
    throw new BufferError('invalid', '音乐还没有图可看：用 read 看轨和片段');
  },
});
