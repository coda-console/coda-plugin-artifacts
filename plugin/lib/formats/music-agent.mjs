// 助手读、改音乐（tools.mjs 的 read、write 问格式的 agent 成员）。写和人走同一条路：地址换成一步交给 music/edit.mjs 的 act，收不收、写文件、记版本都是现成的。
// 回的是「现在的样子」：原件照记着的几步重放（timeline/plan.mjs），每条轨、每个片段带整行地址，照抄就指得回去。
import { BufferError } from '../errors.mjs';
import { index } from '../music/documents.mjs';
import { act, isSingle, LISTEN_ONLY } from '../music/edit.mjs';
import { blocked, editSaid, editsIn, joined } from '../music/say.mjs';
import { readAt, writeAt } from '../place.mjs';
import { reveal } from '../timeline/places.mjs';
import { project } from '../timeline/plan.mjs';
import { gather, TICK } from '../timeline/q.mjs';
import { record } from '../timeline/record.mjs';
import { timelinePlaces } from './music-places.mjs';

const unique = (list) => [...new Set(list)];

/** 一版的文档 → 重放出来的样子，和写地址、认地址要用的。`docs`：路径 → { data, sha256 }。 */
function viewOf(docs, { file, v }) {
  const data = new Map([...docs].map(([path, doc]) => [path, doc.data]));
  const t = index(data);
  const edits = editsIn(data);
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

// ---- 改 ----

const invalid = (message) => new BufferError('invalid', message);
const HOW = '一步写 { cut: "<整行地址>" } 或 { move: "<整行地址>", before: "<一刻的地址>" 或 "end" }';
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/** 一行地址 → 照 `view` 那一版指着哪：{ kind（time、tracks、clips）, moment, now（现在的一段）, tracks }。 */
function spotOf(view, line, what) {
  const { data, plan, file, v } = view;
  if (typeof line !== 'string') throw invalid(`${what}写整行地址，照 read 给的抄`);
  const one = readAt(line, unique([file, file.split('/').pop()]));
  // 拍数只在写明的那一版里作数：照旧版的剪，会剪在别的拍上。
  if (one.v !== v) throw invalid(`「${line}」${one.v === undefined ? '没写是第几版' : `是第 ${one.v} 版的地址`}，现在是第 ${v} 版：重新 read，照这一版的整行抄`);
  const { location } = timelinePlaces.readPlace([one], data);
  if (location.whole || location.box) throw invalid(`${what}写一段，如 #time[8b:16b]、#tracks/drums[8b:16b]`);
  const spans = gather(reveal(location, plan).targets.map(({ now }) => now)), [kind, key] = one.path;
  if (spans.length !== 1) throw invalid(`「${line}」现在分在 ${spans.length} 处，一步只动连着的一段：写 #tracks/<轨>[起:止]`);
  // 圈满了全部轨的一段和 time 是同一处，位置里不写轨。
  const named = kind === 'clips' ? [view.t.clips.find((clip) => clip.key === key).track] : location.tracks ?? unique(location.parts.map(({ track }) => track));
  return { now: spans[0], moment: spans[0][1] - spans[0][0] < TICK * 2, tracks: named.includes(undefined) ? undefined : named };
}

/** `set edits/<名字>` 的 data → 页面交的那种动作。选全部的轨还是几条，只看地址。 */
function actionFrom(view, id, data) {
  const keys = isObject(data) ? Object.keys(data).sort().join(' ') : '';
  if (keys !== 'cut' && keys !== 'before move') throw invalid(`edits/${id}：${HOW}`);
  const what = data.cut === undefined ? 'move' : 'cut', from = spotOf(view, data[what], what), { length } = view.plan;
  if (from.moment) throw invalid(`${what} 写一段，不是一刻：如 #time[8b:16b]`);
  let to;
  if (what === 'move') {
    const spot = data.before === 'end' ? { now: [length], moment: true } : spotOf(view, data.before, 'before');
    if (!spot.moment) throw invalid('before 写一刻，如 #time[24b]；放到最后写 "end"');
    [to] = spot.now;
  }
  const edit = record(view.plan, { do: what, time: from.now, ...(from.tracks ? { tracks: from.tracks } : {}), ...(what === 'move' ? { to } : {}) }, id, editsIn(view.data));
  if (!edit) throw invalid(`edits/${id}：那里本来就是空的，或者原地没动，没有什么可做`);
  return { do: 'edit', edit: { src: edit.src, id, op: edit.op } };
}

/** 一条写入换成收得下的那条，`now` 跟着改。 */
function checked(view, now, write) {
  const path = String(write.path), [kind, key] = path.split('/');
  if (kind === 'tracks') {
    const { patch } = write;
    if (write.op !== 'update' || !isObject(patch) || Object.keys(patch).length === 0 || Object.keys(patch).some((name) => name !== 'gain' && name !== 'mute')) throw invalid(`${path}：用 update 写 patch { gain, mute }，别的是照文件认出来的`);
    const done = act({ do: 'level', track: key, set: patch }, now).get(path);
    now.set(path, done);
    return { ...write, patch: Object.fromEntries(Object.keys(patch).map((name) => [name, done[name] ?? null])) };
  }
  if (write.op === 'delete') {
    if (!now.has(path)) throw invalid(`没有 ${path} 这一步，read 的 edits 里列着有哪几步`);
    const next = new Map(now);
    next.delete(path);
    const stuck = blocked(now, next);
    if (stuck) throw invalid(`${path} 去不掉。${stuck.why}（${unique(stuck.held.map(({ by }) => by ?? '退回原位的内容')).join('、')}占着）`);
    now.delete(path);
    return write;
  }
  if (write.op !== 'set') throw invalid(`${path}：一步只加（set）、只整份去掉（delete），不改`);
  if (now.has(path)) throw invalid(`${path} 这个名字用过了，换一个`);
  const [[, edit]] = act(actionFrom(view, key, write.data), now);
  now.set(path, edit);
  return { ...write, data: edit };
}

/** 列在 read 里的最近几步。 */
const LISTED = 50;
function editLines({ data, docs }) {
  const edits = editsIn(data).sort((a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1] || (a.id < b.id ? -1 : 1));
  const before = new Map([...data].filter(([path]) => !path.startsWith('edits/')));
  const list = edits.map((edit, n) => {
    const say = n < edits.length - LISTED ? '' : editSaid(edit, before), path = `edits/${edit.id}`;
    before.set(path, edit);
    return { path, say, hash: docs.get(path).sha256 };
  });
  return list.length === 0 ? {} : { edits: list.slice(-LISTED), ...(list.length > LISTED ? { moreEdits: list.length - LISTED } : {}) };
}

export const musicAgent = Object.freeze({
  writable: 'edits/<名字> 和 tracks/<轨> 的 gain、mute',
  allows: (path) => /^(tracks|edits)\/[^/]+$/.test(path),
  /** 地址照哪一版换的，落的时候就得还是那一版（tools.mjs、comments.mjs 的 agentWrite）：中间别人动过，拍数就不作数了。 */
  pinned: true,
  check(writes, documents, { file, v } = {}) {
    if (isSingle(documents)) throw new BufferError('read_only', LISTEN_ONLY);
    if (!documents.has('timeline') || !Number.isInteger(v)) throw new BufferError('unavailable', '说不准现在是第几版，什么都没写：重新 read');
    const view = viewOf(new Map([...documents].map(([path, data]) => [path, { data }])), { file, v }), now = new Map(documents);
    return writes.map((write) => checked(view, now, write));
  },
  /** 写成以后回执里多的：这几步各是什么（`say`），和要多说的几句（`also`）。都是记版本时写下的那份。 */
  wrote({ history, version }) {
    const made = version === null ? undefined : history.versions.find((one) => one.v === version);
    return joined((made?.entries ?? []).flatMap(({ note }) => note ?? []));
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
    if (!ids?.length) return answer({ tracks: t.tracks.map(({ key }) => trackLine(view, key)), ...editLines(view) });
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
