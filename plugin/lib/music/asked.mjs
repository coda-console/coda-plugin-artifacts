// 写着地址的一步、一张单子 → 文档变成什么样。助手直接写的（formats/music-agent.mjs）和方案算出来的走同一段：
// 地址照写它的那一版的「现在」认，用 timeline/record.mjs 的 record 换成原件上的拍，再交给 edit.mjs 的 act 落到现在的文档上。不引 node:，页面也用。
// 单子就是 proposal/kits/music.mjs 交出来的那几条，和助手 write 的写法一样：
//   { op: 'set', path: 'edits/<占位名>', data: { cut: '<地址>' } 或 { move: '<地址>', before: '<一刻的地址>' | 'end' } }
//   { op: 'update', path: 'tracks/<键>', patch: { gain?, mute? } }
// 只答「变成什么样」和「哪几步收不了」。写不写得进工程文件由模块答（put.mjs 的 refusal）。
import { BufferError } from '../errors.mjs';
import { timelinePlaces } from '../formats/music-places.mjs';
import { readAt } from '../place.mjs';
import { equal } from '../proposal/values.mjs';
import { reveal } from '../timeline/places.mjs';
import { project } from '../timeline/plan.mjs';
import { gather, TICK } from '../timeline/q.mjs';
import { record } from '../timeline/record.mjs';
import { index } from './documents.mjs';
import { act, isSingle, LISTEN_ONLY } from './edit.mjs';
import { blocked, editSaid, editsIn } from './say.mjs';

const EDIT = 'edits/', TRACK = 'tracks/';
const unique = (list) => [...new Set(list)];
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const invalid = (message) => new BufferError('invalid', message);
const HOW = '一步写 { cut: "<整行地址>" } 或 { move: "<整行地址>", before: "<一刻的地址>" 或 "end" }';
const BARE = /^(time|tracks|clips)(?![^/[])[^#]*$/;
/** 方案里的地址没写版本：交面板时和落成文档时说同一句。 */
const unversionedSaid = (lines, file = '歌.dawproject') => `${lines.map((line) => `「${line}」`).join('、')}没写是第几版：照 read 给的整行抄，如 ${file}@6#time[8b:16b]`;

// ---- 一行地址 → 一步 ----

/** 一行地址拆开，`time[8b:16b]` 这样不带文件名的也认。 */
function linePartsOf(line, file, what) {
  if (typeof line !== 'string') throw invalid(`${what}写整行地址，照 read 给的抄`);
  const inside = line.trim().replace(/^#/, ''), bare = BARE.test(inside);
  return readAt(bare ? `f#${inside}` : line, bare ? ['f'] : unique([file, file.split('/').pop()]));
}

/** 拆好的地址 → 照 `view` 那一版指着哪：{ moment, now（现在的一段）, tracks }。`view` 是 { v, data, t, plan }。 */
function spotOf(view, one, line, what) {
  const { location } = timelinePlaces.readPlace([{ ...one, v: view.v }], view.data);
  if (location.whole || location.box) throw invalid(`${what}写一段，如 #time[8b:16b]、#tracks/drums[8b:16b]`);
  const spans = gather(reveal(location, view.plan).targets.map(({ now }) => now)), [kind, key] = one.path;
  if (spans.length !== 1) throw invalid(`「${line}」现在分在 ${spans.length} 处，一步只动连着的一段：写 #tracks/<轨>[起:止]`);
  // 圈满了全部轨的一段和 time 是同一处，位置里不写轨。
  const named = kind === 'clips' ? [view.t.clips.find((clip) => clip.key === key).track] : location.tracks ?? unique(location.parts.map(({ track }) => track));
  return { now: spans[0], moment: spans[0][1] - spans[0][0] < TICK * 2, tracks: named.includes(undefined) ? undefined : named };
}

/**
 * `{ cut }`、`{ move, before }` → 照原件上的拍记的一步 { src, op }；那里本来就是空的、原地没动的回 null。写错了抛 BufferError。
 * `viewFor(拆好的地址, 原文, 同一步里的 move 照的那一版)` 答照哪一版认：{ v, data, t, plan }，答不了就抛。
 */
export function stepFrom(data, { file, viewFor }) {
  const keys = isObject(data) ? Object.keys(data).sort().join(' ') : '';
  if (keys !== 'cut' && keys !== 'before move') throw invalid(HOW);
  const what = keys === 'cut' ? 'cut' : 'move', one = linePartsOf(data[what], file, what), view = viewFor(one, data[what]);
  const from = spotOf(view, one, data[what], what);
  if (from.moment) throw invalid(`${what} 写一段，不是一刻：如 #time[8b:16b]`);
  let to;
  if (what === 'move') {
    to = view.plan.length;
    if (data.before !== 'end') {
      const spot = linePartsOf(data.before, file, 'before'), other = viewFor(spot, data.before, view);
      if (other !== view) throw invalid('move 和 before 要照同一版写');
      const { now, moment } = spotOf(view, spot, data.before, 'before');
      if (!moment) throw invalid('before 写一刻，如 #time[24b]；放到最后写 "end"');
      [to] = now;
    }
  }
  const edit = record(view.plan, { do: what, time: from.now, ...(from.tracks ? { tracks: from.tracks } : {}), ...(what === 'move' ? { to } : {}) }, 'new', []);
  return edit && { src: edit.src, op: edit.op };
}

// ---- 一张单子 → 文档 ----

const views = new WeakMap(); // 一版的文档 → { v, data, t, plan }：拖一下就要认一遍
function viewOf(data, v) {
  if (!views.has(data)) {
    const t = index(data);
    views.set(data, { v, data, t, plan: project(t, editsIn(data)) });
  }
  return views.get(data);
}

/** 53 位的字符串哈希（cyrb53）：只用来起编号，不防人故意撞。 */
function hashOf(text) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    a = Math.imul(a ^ text.charCodeAt(i), 2654435761);
    b = Math.imul(b ^ text.charCodeAt(i), 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
const named = (...facts) => `p-${hashOf(JSON.stringify(facts))}`;

/** 一步落到 `now` 上：编号从内容（连次序号、盖掉的）算出来，所以内容不一样就不会撞上从前采纳过的那一步。 */
function landed({ src, op }, now) {
  const [[, made]] = act({ do: 'edit', edit: { src, id: named(src, op, now.size), op } }, now);
  const edit = { ...made, id: named(src, made.order, made.hid, op) };
  return [`${EDIT}${edit.id}`, edit];
}

/** 单子上的一条怎么称呼：地址原样写。 */
function calledOf({ path, data, patch }, now) {
  if (isObject(data) && typeof data.cut === 'string') return `剪 ${data.cut}`;
  if (isObject(data) && typeof data.move === 'string') return `挪 ${data.move} 到 ${data.before}`;
  const name = now.get(path)?.name || String(path).slice(TRACK.length);
  return isObject(patch) && String(path).startsWith(TRACK) ? `「${name}」${[...('gain' in patch ? ['音量'] : []), ...('mute' in patch ? ['静音'] : [])].join('、')}` : String(path);
}

/** 单子上的一条落到 `now` 上：[路径, 文档]；没有什么可做的回 null。`said` 记着认出来的是哪一步，落不下去时拿来说。 */
function written({ op, path, data, patch }, given, now, said) {
  if (op === 'update' && String(path).startsWith(TRACK)) {
    if (!isObject(patch) || Object.keys(patch).length === 0 || !Object.keys(patch).every((name) => name === 'gain' || name === 'mute')) throw invalid('一条轨只能改 gain（音量）、mute（静音）');
    const track = path.slice(TRACK.length);
    if (!now.has(path)) throw new BufferError('missing_document', `没有轨 ${track}`);
    const [done] = act({ do: 'level', track, set: patch }, now);
    return equal(done[1], now.get(path)) ? null : done;
  }
  if (op !== 'set' || !String(path).startsWith(EDIT)) throw invalid('方案只能剪、挪、改音量、静音');
  if (isObject(data) && isObject(data.op)) return landed(data, now); // 已经换算过的，再来一遍还是它
  let seen; // 照哪一版认的
  const step = stepFrom(data, {
    file: given.file,
    viewFor(one, line, beside) {
      if (one.short !== undefined || one.thread) throw invalid(one.other ? `「${line}」是另一份文件的地址` : `「${line}」认不得：写整行地址，照 read 给的抄`);
      // 一步里只写了一头的版本，另一头照它。
      if (one.v === undefined && beside) return beside;
      const { v } = one; // 不猜：给面板以后、甚至之前，内容就可能又变过
      if (v === undefined) throw invalid(unversionedSaid([line], given.file));
      const documents = given.at(v);
      if (!documents) throw new BufferError('unavailable', `第 ${v} 版的内容没有了，「${line}」认不出是哪几拍`);
      return (seen = viewOf(documents, v));
    },
  });
  if (!step) return null;
  said.what = editSaid(step, seen.data);
  return landed(step, now);
}

/**
 * 一张单子落到现在的文档上。页面看效果、采纳，试跑脚本都用它。
 * - `list`：几条改动，写法见文件头；一条一步，都照地址里写的那一版认（没写版本的收不了），不照前一条做完的样子；
 * - `given`：{ file（文件名，认整行地址用）, at(第几版) → 那一版的全部文档，没有回 undefined }。同一版每次给同一个 Map，拖起来才快；
 * - `now`：现在的全部文档（路径 → 文档）。采纳过又来调的，先经 {@link takenBack} 去掉上次那几步。
 * 回 { changes: Map（路径 → 新的样子，只含变了的）, stuck: [{ n（第几步，从 1 起）, path, what（说的是什么）, why }], idle: [第几步，本来就是那样、没什么可做的] }。
 * 有一步收不了，`changes` 就是空的：整个不成。单条录音没有方案，抛 read_only。
 */
export function carryOut(list, given, now) {
  if (isSingle(now)) throw new BufferError('read_only', LISTEN_ONLY);
  const next = new Map(now), changes = new Map(), stuck = [], idle = [];
  list.forEach((write, i) => {
    const said = { what: calledOf(write, now) };
    try {
      const done = written(write, given, next, said);
      if (!done) return void idle.push(i + 1);
      next.set(...done);
      changes.set(...done);
    } catch (error) {
      if (!(error instanceof BufferError)) throw error;
      stuck.push({ n: i + 1, path: write.path, what: said.what, why: error.message });
    }
  });
  return { changes: stuck.length > 0 ? new Map() : changes, stuck, idle };
}

/** 一段文字（算法的源码、一条改动）里写着第几版的：[版本号]。页面据此先把那几版取来。 */
export const versionsNamed = (value) => unique([...(typeof value === 'string' ? value : JSON.stringify(value) ?? '').matchAll(/@(\d+)/g)].map(([, v]) => Number(v)));

// ---- 接公共的方案（view/host/capabilities/proposals.mjs 的 compute、try-cli.mjs） ----

/** applyWrites 的选项：什么都不悄悄丢，连没有的轨也留给 {@link settleOn} 说是哪一步。 */
export const PANEL_APPLY = Object.freeze({ isPath: () => true, blankOf: (path) => (path.startsWith(TRACK) ? {} : undefined) });

/**
 * compute 的 `settle`：(现在的全部文档, 单子套上去的) → { changes, unreadable: [{ path, reason, n, what, why }], idle }。`given` 同 {@link carryOut}。
 * 换算过的再来一遍还是一样。
 */
export const settleOn = (given) => (documents, changed) => {
  const list = [...changed].map(([path, data]) => {
    if (!path.startsWith(TRACK)) return data === null ? { op: 'delete', path } : { op: 'set', path, data };
    const was = documents.get(path) ?? {}, now = data ?? {};
    const patch = Object.fromEntries(unique([...Object.keys(was), ...Object.keys(now)]).filter((name) => !equal(was[name], now[name])).map((name) => [name, now[name] ?? null]));
    return { op: data === null ? 'delete' : 'update', path, patch };
  });
  const { changes, stuck, idle } = carryOut(list, given, documents);
  return { changes, unreadable: stuck.map((one) => ({ ...one, reason: `第 ${one.n} 步（${one.what}）：${one.why}` })), idle };
};

/**
 * 采纳过的面板再调一次，从「去掉上次那几步」起。`adopted`：这块面板接连采纳的几次，按先后，各是那次前后的整份文档 { before, after }；从后往前一次次退。
 * 回 { documents }；去掉会有一段听不到的（和撤销同一个判断）回 { why, held }，那就照现在的样子起。
 * 音量、静音后来又有人改过的不退。
 */
export function takenBack(now, adopted) {
  const next = new Map(now);
  for (const { before, after } of adopted.toReversed()) {
    for (const path of new Set([...before.keys(), ...after.keys()])) {
      const [was, made] = [before.get(path), after.get(path)];
      if (path.startsWith(EDIT)) {
        if (!was) next.delete(path);
        else if (!made && !next.has(path)) next.set(path, was);
      } else if (path.startsWith(TRACK) && was && made && next.has(path)) {
        const track = { ...next.get(path) };
        for (const name of ['gain', 'mute']) {
          if (equal(was[name], made[name]) || !equal(track[name], made[name])) continue;
          if (was[name] === undefined) delete track[name];
          else track[name] = was[name];
        }
        next.set(path, track);
      }
    }
  }
  return blocked(now, next) ?? { documents: next };
}

/**
 * 采纳和助手写进来的新的几步：次序号、盖掉的由模块照动之前的样子重算，外面给的不算（和 /act 一样）。回要换掉的那几份。
 * `documents` 是写完的全部文档，`touched` 是这一批写到的路径，`before` 是动之前的。
 */
export function recounted(documents, touched, before) {
  const fresh = touched.filter((path) => path.startsWith(EDIT) && !before.has(path) && path === `${EDIT}${documents.get(path)?.id}`).map((path) => documents.get(path));
  const now = new Map(documents), out = new Map();
  for (const { id } of fresh) now.delete(`${EDIT}${id}`);
  for (const given of fresh.sort((a, b) => (a.order?.[0] ?? 0) - (b.order?.[0] ?? 0))) {
    const [[path, made]] = act({ do: 'edit', edit: { src: given.src, id: given.id, op: given.op } }, now);
    now.set(path, made);
    if (!equal(made, given)) out.set(path, made);
  }
  return out;
}

/**
 * 算一块面板之前要先取好哪几版：字面上写着的，加上给它的那一版。版本号可能是算出来的，多半就是给它的那一版；这里只管取，
 * 没写版本的地址照样收不了。
 */
export const versionsOf = ({ compute = '', controls = [], givenVersion }) => unique([...versionsNamed(compute), ...versionsNamed(controls), ...(Number.isInteger(givenVersion) ? [givenVersion] : [])]);

/** 一次算出来的说成「做了什么」：按先后的几步，去掉的几步，哪条轨的音量静音换成多少。编号和次序号跟着别人的改动变，不在里面。 */
function told({ docs, changes }) {
  const all = Object.entries(changes), edits = all.filter(([path]) => path.startsWith(EDIT));
  const made = edits.filter(([, edit]) => edit).sort(([, a], [, b]) => a.order[0] - b.order[0]);
  const level = (track) => ({ gain: track?.gain ?? null, mute: track?.mute ?? null });
  return {
    ops: made.map(([, { op }]) => op), off: edits.filter(([, edit]) => !edit).map(([path]) => path).sort(),
    to: Object.fromEntries(all.filter(([path]) => path.startsWith(TRACK)).map(([path, track]) => [path, level(track)])),
    over: made.map(([, { hid }]) => hid), from: Object.fromEntries(all.filter(([path]) => path.startsWith(TRACK)).map(([path]) => [path, level(docs[path])])),
  };
}
/**
 * 人点「采纳」时看到的 `seen`，和真要交时重算的 `next`（都是 { docs, changes }），做的是不是同一回事。
 * 比编排（做哪几步、各盖掉剪掉了什么）和音量静音。`others` 为假（这中间只有人自己的改动）时，原来是什么样、盖掉了什么不看。
 */
export function sameEffect(seen, next, others = true) {
  const [{ over, from, ...one }, { over: overNow, from: fromNow, ...two }] = [told(seen), told(next)];
  return equal(one, two) && (!others || (equal(over, overNow) && equal(from, fromNow)));
}

// 注释整段吃掉（里头的引号不算数），引号里的一个个拿出来；前面接着 `+` 的另记。
const LITERALS = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|(\+\s*)?(?:'((?:\\.|[^'\\\n])*)'|"((?:\\.|[^"\\\n])*)"|`((?:\\.|[^`\\])*)`)/g;
// 指着一段时间的地址：[1] 是 `#` 前面那一截。不带方括号的 `tracks/<键>` 是整条轨，不算。
const SPOT = /^(?:(.*)#)?(?:(?:time|tracks\/(?:[\w+-]|\$\{[^}]*\})+)\[(.*)\]|clips\/(?:[\w+-]|\$\{[^}]*\})+(?:\/\d+)?(?:\[(.*)\])?)$/;

/** 引号里写着、看得出没带版本的时间地址，收不了的那一句；没有是 undefined。拼出来的留给落成文档时认。 */
export function panelUnversioned(panel, file) {
  const found = new Set();
  for (const [, plus, ...quoted] of codeOf(panel).matchAll(LITERALS)) {
    const text = quoted.find((one) => one !== undefined)?.trim(), spot = SPOT.exec(text ?? '');
    if (!spot) continue;
    const [, before, inTrack, inClip] = spot, inside = inTrack ?? inClip;
    // 一刻只能是挪到哪，照挪的那一头；版本是 `@${…}` 或整个前半截是拼的，要算了才知道。
    if ((inside !== undefined && !inside.includes(':')) || /(@\d+|\})$/.test(before ?? '')) continue;
    if (plus && (before ?? '') === '') continue; // 接在别的字串后面的半截
    found.add(text);
  }
  return found.size > 0 ? unversionedSaid([...found], file) : undefined;
}

/** 面板算法、起点函数、选项的 writes 连成一段，照字面查用。 */
const codeOf = ({ compute = '', start = '', controls = [] }) => `${compute}\n${start}\n${JSON.stringify(controls.map(({ options }) => options?.map(({ writes }) => writes)))}`;

/** 交面板时就看得出收不了的：要动的轨、片段现在没有，时间地址没写版本。回答给助手看的一句；没有是 undefined。算法只照字面看，拼出来的不管。 */
export function panelLacks(panel, documents) {
  if (isSingle(documents)) return `${LISTEN_ONLY}，没有可调的面板`;
  const code = codeOf(panel);
  const clips = new Set(), lacking = new Set();
  for (const [path, { clips: list }] of documents) if (path.startsWith(TRACK)) for (const { key } of list) clips.add(key);
  for (const [, , text] of code.matchAll(/(['"`])((?:(?!\1)[^\\\n$])*)\1(?!\s*\+)/g)) {
    const [, kind, step] = /(?:^|#)(tracks|clips)\/([\w+-]+)(?:\/\d+)?(?:\[[^\]]*\])?$/.exec(text) ?? [];
    for (const key of step?.split('+') ?? []) if (kind === 'tracks' ? !documents.has(`${TRACK}${key}`) : !clips.has(key)) lacking.add(`${kind}/${key}`);
  }
  if (lacking.size > 0) return `面板要动的不在：${[...lacking].join('、')}。现在有的轨：${[...documents.keys()].filter((path) => path.startsWith(TRACK)).join('、')}`;
  return panelUnversioned(panel);
}
