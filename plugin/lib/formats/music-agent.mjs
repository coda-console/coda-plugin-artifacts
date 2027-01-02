// 助手读、改音乐（tools.mjs 的 read、write 问格式的 agent 成员）。写和人走同一条路：地址换成一步交给 music/edit.mjs 的 act，收不收、写文件、记版本都是现成的。
// 回的是「现在的样子」：原件照记着的几步重放（timeline/plan.mjs），每条轨、每个片段带整行地址，照抄就指得回去。
import { BufferError } from '../errors.mjs';
import { stepFrom } from '../music/asked.mjs';
import { index } from '../music/documents.mjs';
import { act, isSingle, LISTEN_ONLY } from '../music/edit.mjs';
import { blocked, editsIn, joined, LISTED, stepsSaid } from '../music/say.mjs';
import { levelsOf } from '../music/sheet.mjs';
import { readAt, writeAt } from '../place.mjs';
import { reveal } from '../timeline/places.mjs';
import { project } from '../timeline/plan.mjs';
import { gather, TICK } from '../timeline/q.mjs';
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

/** 一条轨和它外面那几层编组。 */
function chainOf({ data }, track) {
  const out = [];
  for (let at = track; data.has(`tracks/${at}`) && !out.includes(at); at = data.get(`tracks/${at}`).up) out.push(at);
  return out;
}
/** 这几条轨的这一段里，有什么没照着算进去：轨和片段认的时候说过的，和这一次放不出来的。 */
function partialIn({ data, plan, heard }, [start, end], tracks) {
  const inside = ([from, to]) => from < end && start < to;
  return unique(tracks.flatMap((track) => {
    const { lacks = [], clips } = data.get(`tracks/${track}`), here = new Set((plan.lanes.get(track) ?? []).filter(({ now }) => inside(now)).map(({ clip }) => clip));
    return [...lacks, ...clips.filter(({ key }) => here.has(key)).flatMap((clip) => clip.lacks ?? []), ...(heard.sheet?.lacks ?? []).filter((one) => one.track === track && inside(one.span)).map(({ say }) => say)];
  }));
}
/** 给一行添上 `loud`：一条轨这一段多响，里头的 `partial` 是哪些没算进去。静音着的、没有一段放得出的录音的是 null，为什么放不出写在旁边。 */
function withLoud(view, span, track, row) {
  const { heard, said, data, plan, alone } = view;
  if (!heard) return row;
  const muted = !levelsOf(data).get(track), one = heard.tracks?.get(track);
  const partial = muted || !plan.lanes.get(track)?.length ? [] : [...(heard.say ? [heard.say] : []), ...partialIn(view, span, chainOf(view, track))];
  const more = partial.length > 0 ? { partial } : {}, loud = one ? { ...heard.loudIn(one, heard.sheet, span, { alone }), ...more } : null;
  Object.assign(row, { loud }, loud ? {} : more);
  if (partial.length > 0) said.partial.push({ line: loud ?? row, who: track });
  return row;
}
/** 全部的轨合起来，这一段多响；没算进去的是各轨的都在内。 */
function mixLine(view, span) {
  const { heard, said, data, t, line } = view, levels = levelsOf(data);
  const partial = [...(heard.say ? [heard.say] : []), ...partialIn(view, span, t.tracks.map(({ key }) => key).filter((key) => levels.get(key)))];
  const more = partial.length > 0 ? { partial } : {}, loud = heard.mix ? { ...heard.loudIn(heard.mix, heard.sheet, span), ...more } : null, out = { ...line(['time'], [spanSaid(span, t)]), loud, ...(loud ? {} : more) };
  if (partial.length > 0) said.partial.push({ line: loud ?? out });
  return out;
}
/** 没算进去的那几句也只说一遍：`shared` 里说过的、几条轨都有的，从各行里拿掉。回要添进 `shared` 的。 */
function onceMore(rows, shared) {
  const by = new Map();
  for (const { line, who } of rows) for (const lack of who === undefined ? [] : line.partial) by.set(lack, (by.get(lack) ?? new Set()).add(who));
  const told = (lack) => shared.some((one) => one.endsWith(`）：${lack}`)), common = [...by].filter(([lack, { size }]) => size > 1 && !told(lack));
  for (const { line } of rows) {
    line.partial = line.partial.filter((lack) => !told(lack) && !common.some(([one]) => one === lack));
    if (line.partial.length === 0) delete line.partial;
  }
  return common.map(([lack, who]) => `几条轨都有（${[...who].join('、')}）：${lack}`);
}
const spanSaid = ([start, end], { unit }) => `${start}${unit}:${end}${unit}`;
const isMoment = ([start, end]) => end - start < TICK * 2;

/** 一段时间里各轨放着什么、多响：空着的轨也列。一刻的那一行指整条轨，没有多响。 */
function within(view, span, tracks) {
  const { t, plan, line } = view, moment = isMoment(span), [start, end] = span;
  return tracks.map((track) => {
    const row = {
      ...line(['tracks', track], moment ? [] : [spanSaid(span, t)]),
      clips: plan.lanes.get(track).filter(({ now }) => now[0] < end && start < now[1]).map((piece) => clipLine(view, track, piece)),
    };
    return moment ? row : withLoud(view, span, track, row);
  });
}

/** `ids` 里的一个地址 → { tracks, clips, within } 里要添的几样；`spans` 是说的哪几段时间。 */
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
  const spans = gather(reveal(location, plan).targets.map(({ now }) => now));
  return { within: spans.flatMap((span) => within(view, span, order)), spans: spans.filter((span) => !isMoment(span)) };
}

// ---- 改 ----

const invalid = (message) => new BufferError('invalid', message);
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/** `set edits/<名字>` 的 data → 页面交的那种动作。地址换成原件上的拍在 music/asked.mjs，这里只管照哪一版。 */
function actionFrom(view, id, data) {
  const step = stepFrom(data, {
    file: view.file,
    // 拍数只在写明的那一版里作数：照旧版的剪，会剪在别的拍上。
    viewFor({ v }, line) {
      if (v !== view.v) throw invalid(`「${line}」${v === undefined ? '没写是第几版' : `是第 ${v} 版的地址`}，现在是第 ${view.v} 版：重新 read，照这一版的整行抄`);
      return view;
    },
  });
  if (!step) throw invalid(`edits/${id}：那里本来就是空的，或者原地没动，没有什么可做`);
  return { do: 'edit', edit: { ...step, id } };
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

function editLines({ data, docs }) {
  const list = stepsSaid(data);
  return list.length === 0 ? {} : { edits: list.slice(-LISTED).map((one) => ({ ...one, hash: docs.get(one.path).sha256 })), ...(list.length > LISTED ? { moreEdits: list.length - LISTED } : {}) };
}

const unseen = () => {
  throw invalid('音乐还没有图可看：用 read 看轨和片段');
};

/** `hear(documents, hand)`：量整首多响（music/loud.mjs），不给就没有响度这一项。回 { sheet, tracks, mix, loudIn }，量不成的 { say }。 */
export const musicAgentOn = (hear) => Object.freeze({
  /** 读之前先量的：点着一段时间才量，头一次要把录音都转好。没量成不算错，照实说一句，别的照给。 */
  async measure(documents, hand, ids) {
    return hear && documents.has('timeline') && ids?.some((id) => String(id).includes('[')) ? { heard: await hear(documents, hand) } : {};
  },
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
  /** `heard`：{@link measure} 量的。一段时间里每条轨多一项 `loud`，合起来的在 `mix`；单条录音只有一条，没有 `mix`。 */
  read(docs, { ids, file, v, heard } = {}) {
    if (!docs.has('timeline')) return { music: null, tracks: [] };
    const said = { tracks: [], inside: [], clips: [], partial: [] };
    const view = { ...viewOf(docs, { file, v }), said, heard };
    view.alone = isSingle(view.data);
    const { data, t, plan, line } = view;
    const lacks = unique(data.get('timeline').lacks ?? []);
    const head = { ...line([]), music: { length: plan.length, unit: t.unit, tempo: plan.tempo, ...(lacks.length > 0 ? { lacks } : {}) } };
    /** 行都拼好了才知道哪几句要合起来说。 */
    const answer = (rest) => {
      const first = once(said), shared = [...first, ...onceMore(said.partial, first)];
      return { ...head, ...(shared.length > 0 ? { sharedLacks: shared } : {}), ...rest };
    };
    if (!ids?.length) return answer({ tracks: t.tracks.map(({ key }) => trackLine(view, key)), ...editLines(view) });
    const found = ids.map((id) => asked(view, id));
    const tracks = unique(found.flatMap((one) => one.tracks ?? []));
    const [clips, spans, times] = ['clips', 'within', 'spans'].map((name) => found.flatMap((one) => one[name] ?? []));
    const mixed = heard && !view.alone ? [...new Map(times.map((span) => [span.join(), span])).values()] : [];
    return answer({
      ...(tracks.length > 0 ? { tracks: tracks.map((key) => trackLine(view, key)), clips } : {}),
      ...(spans.length > 0 ? { within: spans } : {}),
      ...(mixed.length > 0 ? { mix: mixed.map((span) => mixLine(view, span)) } : {}),
    });
  },
  shows: (data) => data,
  look: unseen,
  draft: unseen, // 先看后写也一样：没有图
});
