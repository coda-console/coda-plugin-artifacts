// 批注说着的每一处写给助手什么样：一处只有一个样子 { at?, note?, gone?, sure?, firstAt? }（at 是一行地址，lib/place.mjs）。
// 读批注、回复、写完以后（{@link anchorsAfter}）、给助手的信、`t-…:第几处` 都从这里拿，照同一份规矩。地址现写，不存进账里。只读，不动账、不动文件。
import { isDeepStrictEqual } from 'node:util';
import { BufferError, reasonOf } from './errors.mjs';
import { nameOf } from './files.mjs';
import { newerProblem, readHistory } from './history.mjs';
import { placeHistory } from './place-history.mjs';
import { bring, everyPlace, isAdrift, isWhole, linesOf, lostAt, quoteOf, readAt, walk, writeAt } from './place.mjs';
import { allPlaces, firstOf, owes } from './places.mjs';

const MAX_SELECTED = 40; // 选着的最多写这么多处
const UNKNOWN = '后来的改动没跟上，不知道现在在哪';

/** 要用才读的版本记录（一次调用起一份，`now` 是手上的一版 { v, documents }）：() → placeHistory；读不了、更新的版本写的回答 null。 */
export function historyOf(state, id, now) {
  let made;
  return () => (made ??= readHistory(state, id).then((log) => (newerProblem(log) ? null : placeHistory(state, id, log, now))).catch((error) => {
    console.warn(`版本记录读不了，批注的位置跟不了（${id}）：${reasonOf(error, '读不了')}`);
    return null;
  }));
}

/** 快照手上这份是第几版：有改动没记进版本记录时说不出，是 null。`version`：别人照这份快照记下的号，是手上这个号的一样说不准。 */
export const versionOf = (snapshot, version = snapshot.version) => (snapshot.unrecorded && version === snapshot.version ? null : version);
/** 画面说它照的是第 `version` 版，照不照着认。不为问这一句载入文件：没载入的不欠没记的改动。 */
export const seenVersion = async (buffer, id, version) => (buffer.loaded().includes(id) ? versionOf(await buffer.snapshot(id), version) : version);

/** 照哪一版说：{ file（对外的名字）, v, documents, history }。`snapshot`：缓冲层给的，读不出文件现在什么样的给 null；版本记录读不了、手上的内容没记进去时 v 是 null，地址不带第几版（照内容跟的不写地址，见 linesOf）。 */
export function nowOf({ state, id, file, snapshot }) {
  const now = snapshot ? { v: versionOf(snapshot), documents: new Map(snapshot.documents.map(({ path, data }) => [path, data])) } : null;
  return { file, v: null, ...now, history: historyOf(state, id, now) };
}

/**
 * 账里的一条（comments.mjs 的 placed）说着的每一处，走到 `now` 那一版：[{ location, touched, unknown? }]，头一处在前。
 * 账平时已经跟着，一步也不用走；落在后面的（后几处欠着、刚又改了一版）照记录补上。补不了的 `unknown` 是怎么说（缺第几版）：location 是上次记的，不能当成现在的，也不能说没了。
 */
export async function brought(format, placed, now) {
  const from = (n) => (n > 0 && owes(placed) ? placed.placedAt : placed.followed ?? now.v);
  return Promise.all(allPlaces(placed).map(async (location, n) => {
    const same = { location, touched: [] };
    if (!format.tell(location).moves || from(n) === now.v) return same;
    // 版本记录读不了：账和现在的内容一起往前走，头一处照样是准的。
    if (now.v === null && !(n > 0 && owes(placed))) return same;
    const history = now.v !== null && Number.isInteger(from(n)) ? await now.history() : null;
    const went = history && from(n) <= history.head ? await walk(format, location, { from: from(n), to: now.v, history }) : null;
    return went && went.missing === undefined ? went : { ...same, unknown: went ? lostAt(went.missing, history) : UNKNOWN };
  }));
}

/** 当初说的几处的地址，次序同「第几处」；没记的、写不成一行的、说不出第几版又照内容跟的那一项是 undefined。位置自己记得全就不读那一版。 */
async function firstsOf(format, placed, { file, history }) {
  const first = firstOf(placed);
  if (!first) return [];
  const { base } = first;
  const list = everyPlace(format, first);
  const line = (told) => (told.path && !isAdrift(base, told) ? writeAt({ file, v: base, path: told.path, blocks: told.blocks, words: told.words }) : undefined);
  const told = list.map((one) => format.tell(one));
  if (base === null || told.every((one) => one.path || one.near)) return told.map(line);
  const documents = await (await history())?.at(base).catch(() => undefined);
  return documents ? list.map((one) => line(format.tell(one, documents))) : told.map(line);
}

/** 一条批注说着的每一处写给助手，次序就是「第几处」，没了的占着位。`list`：已经走到 `now` 的（{@link brought}）；`firsts`：每处另带当初的地址。 */
export async function placesOf(format, placed, now, { list, firsts = false } = {}) {
  const all = list ?? await brought(format, placed, now);
  const [location, ...places] = all.map((one) => one.location);
  const thread = { id: placed.id, location, ...(places.length > 0 ? { places } : {}) };
  const each = all.flatMap(({ location: whole, unknown, sure }) => everyPlace(format, { location: whole }).map((one) => ({ one, why: unknown ?? null, sure })));
  const walked = { ...now, sures: each.map(({ sure }) => sure) };
  let lines = linesOf(format, thread, walked);
  const first = firsts || lines.some(({ gone }) => gone) ? await firstsOf(format, placed, now) : [];
  if (first.length > 0) lines = linesOf(format, thread, { ...walked, first });
  const lack = all.some(({ location: one }) => format.tell(one).moves) ? await lackSince(placed, now) : null;
  return lines.map((line, n) => {
    const { one, why } = each[n];
    // 照编号认的，在不在都是准的；照内容跟的，中间缺了记录就是不知道。
    const unsure = format.tell(one).moves ? lack ?? why : why;
    const words = unsure === null ? undefined : format.tell(one).words;
    return {
      ...(unsure === null ? line : { note: `${unsure}${words ? `；上次记的是「${quoteOf(words)}」` : ''}` }),
      ...(firsts && first[n] ? { firstAt: first[n] } : {}),
    };
  });
}

/**
 * 从留话到现在，版本记录里缺着的话怎么说；都在的回答 null。和拿当初的地址走过来（place.mjs 的 bring）问的是同一份记录，遇到的是同一个缺口。
 * 账跨过缺口认出来的（comments.mjs 的 catchUp）只给页面画，不当准的交给助手。没记是哪一版留的（旧批注），照留下它的时间算。
 */
async function lackSince(placed, { v, history }) {
  const log = v === null ? null : await history();
  const base = firstOf(placed)?.base ?? (placed.since === undefined ? null : log?.asOf(placed.since)) ?? null;
  const lack = base === null ? null : log?.lacks(base, v) ?? null;
  return lack === null ? null : lostAt(lack, log);
}

/** 写之前记下账里的批注，写成以后交给 {@link anchorsAfter}。账读不了时照常写，只是没有锚可说。 */
export const bookBefore = async (comments, id) => ({
  threads: await comments.list(id).then((all) => all.threads, () => []),
  before: await comments.placed(id).catch(() => new Map()),
});

/** 这条批注（账里的一条）说着的是不是整份文件：每一处都是。这样的一直在，写到哪都碰着、哪都绕不开。 */
export const aboutWhole = (format, placed) => allPlaces(placed).every((location) => isWhole(format.tell(location)));

/**
 * 写成以后说清各条批注，哪种文件都是这一套：自己这条（`own`，线程编号）每一处现在在哪，别的开着的哪几条被第 `version` 版碰到了；几处的 `touched` 是碰到的第几处。
 * `before`、`threads`：{@link bookBefore} 在写之前记下的，照版本记录走到现在；`version`：这次写成的第几版，没改出新版本的给 null。
 * 回答 { anchor?, touchedAnchors?, anchorFailures? }。内容这时已经写进去了：一条算不出来不能让写成的看着像没写，别的照常说，出错的列在 anchorFailures 里并记日志。
 */
export async function anchorsAfter(format, { state, buffer, meta, threads, before, own, version }) {
  let now;
  const page = () => (now ??= buffer.snapshot(meta.id).then((snapshot) => nowOf({ state, id: meta.id, file: nameOf(meta), snapshot })));
  const found = {};
  const put = (key, one) => (found[key] ??= []).push(one);
  for (const { id, status } of threads) {
    const placed = before.get(id);
    // 已经关掉的批注不说：打开时照锚看。说着整份的一直在。
    if (!placed || (id !== own && status !== 'open') || aboutWhole(format, placed)) continue;
    try {
      const at = await page();
      const list = await brought(format, placed, at);
      const hit = (await Promise.all(list.map((one) => hitBy(format, one, version, at)))).flat();
      const touched = hit.flatMap((yes, n) => (yes ? [n + 1] : []));
      if (id !== own && touched.length === 0) continue;
      const places = await placesOf(format, placed, at, { list });
      const said = { places, ...(places.length > 1 && touched.length > 0 ? { touched } : {}) };
      if (id === own) found.anchor = said;
      else put('touchedAnchors', { thread: id, ...said });
    } catch (error) {
      console.warn(`写成了，批注 ${id} 现在在哪没算出来：${error.stack ?? error.message}`);
      put('anchorFailures', { thread: id, message: error.message });
    }
  }
  return found;
}

/** 第 `version` 版碰没碰到 {@link brought} 走出来的这一处；几样合成的一样答一项，和「第几处」对得上。 */
async function hitBy(format, { location, touched }, version, now) {
  const { moves } = format.tell(location);
  return Promise.all(everyPlace(format, { location }).map(async (one) => {
    if (version === null) return false;
    if (moves) return touched.some(({ v }) => v === version);
    // 不跟着内容走的，账上不用挪，这一版碰没碰到另走一步问。只知道那份文件变了（rough）说明不了碰到了它：网页空着的地方改哪里都是这样。
    const history = await now.history();
    const went = history ? await walk(format, one, { from: version - 1, to: version, history }) : null;
    return went !== null && went.touched.some(({ rough }) => !rough);
  }));
}

/**
 * 助手在 at 里写的几处（地址、`t-…:第几处`、短写，可以混着给），各自走到 `now`：[{ line（回答里的那一项）, location（没了的没有） }]，和给的一一对应。
 * 有一个写错了、不知道现在在哪就抛，整批不算；没了的不抛。`names`：这份文件的几种叫法；`placed(线程编号)`：账里记着的位置，没有就抛。
 */
export async function askedOf(format, asked, now, { names, placed }) {
  // 说不出手上是第几版的，记录读得了也走不到它：和读不了一样办。
  const history = (now.v === null ? null : await now.history()) ?? nowOnly(now);
  const read = asked.map((at) => readAt(at, names));
  const out = [];
  for (const [n, one] of read.entries()) {
    if (one.thread) {
      out.push(await nthOf(format, one, now, placed));
      continue;
    }
    if (one.v !== undefined && history.head === null) throw new BufferError('log_failed', `版本记录读不了，写明第几版的地址现在认不了。写${format.labels.at}`);
    const { location, told } = await bring(format, one, { ...now, history });
    const [line] = linesOf(format, { location }, { ...now, first: [asked[n]], sures: [told.sure] });
    out.push({ line, ...(told.gone ? {} : { location }) });
  }
  return out;
}
/** 版本记录读不了：只有现在这一版，写了版本的认不了，别的照认。 */
const nowOnly = ({ documents }) => ({ head: null, lacks: () => null, * steps() {}, read: (value) => value, at: async () => documents });
/** 批注里的第几处。 */
async function nthOf(format, { thread, nth }, now, placed) {
  const one = await placed(thread);
  const list = await brought(format, one, now);
  const all = list.flatMap(({ location, unknown }) => everyPlace(format, { location }).map((each) => ({ location: each, unknown })));
  const at = `${thread}:${nth}`;
  if (nth > all.length) throw new BufferError('not_found', `批注 ${thread} 只说着 ${all.length} 处，没有第 ${nth} 处`);
  const line = (await placesOf(format, one, now, { list }))[nth - 1];
  if (!line.gone && line.at === undefined) throw new BufferError('not_found', `${at}：${line.note}。读一遍文件再指`);
  return { line, ...(line.gone ? {} : { location: all[nth - 1].location }) };
}

/** 两处（两条）说的是不是同一处：比在 `documents` 里的哪里，不比写法；格式自己有 `placeKey` 的比它。回答 (一条, 另一条) → 是不是，一条是 { location, places? }。 */
export function samePlaces(format, documents) {
  const key = (location) => {
    if (format.placeKey) return format.placeKey(location, documents);
    const told = format.tell(location, documents);
    const { path, blocks = [], gone } = told;
    return path && !gone && !isWhole(told) ? { path, blocks } : location;
  };
  const keys = (one) => everyPlace(format, one).map(key);
  return (one, other) => isDeepStrictEqual(keys(one), keys(other));
}

/** 位置自己明说是整份：文字、网页、图片写 `whole`，三维写 `part: 'model'`。 */
const saysWhole = ({ whole, part }) => whole === true || part === 'model';

/**
 * 人这会儿选着的（画面报的，和批注的位置一个样子，选着几处的另带 `places`；截短过的带 `total`）写给助手：{ selected: { places, total? } }，没选着、认不出的是 {}。
 * 没选着的画面报 null，所以明说了整份的就是选着整份。认不出的位置 tell 答的也是整份（路径是空的），要照位置本身分。
 * `v`、`documents`：画面照的那一版。说不出是哪一版的（null）只给原话，不给地址：照现在的内容认，可能就不是它了。
 */
export function selectedOf(format, selected, { file, v, documents }) {
  if (!selected) return {};
  const { places = [], total, ...head } = selected;
  const [location, ...more] = [head, ...(Array.isArray(places) ? places : [])].filter((one) => saysWhole(one) || !isWhole(format.tell(one)));
  if (location === undefined) return {};
  const thread = { location, ...(more.length > 0 ? { places: more } : {}) };
  // 那一版里没有的（画面报错了）也说得出是哪个。
  const named = everyPlace(format, thread).map((one) => format.tell(one).path?.join('/'));
  const lines = v !== null ? linesOf(format, thread, { file, v, documents }).map((one, n) => (one.gone && !one.note && named[n] ? { note: named[n], ...one } : one)) : everyPlace(format, thread).map((one) => {
    const { words, path } = format.tell(one);
    const note = `${(words && format.wholeText ? null : path?.join('/')) ?? ''}${words ? `「${quoteOf(words)}」` : ''}`;
    return { note: note || (saysWhole(one) && format.labels.whole) || '说不出是哪一处' };
  });
  const all = Math.max(Number.isInteger(total) ? total : 0, lines.length);
  const shown = lines.slice(0, MAX_SELECTED);
  return { selected: { places: shown, ...(all > shown.length ? { total: all } : {}) } };
}

/** 几处合起来是一条批注的锚；这种格式合不起来是 undefined。 */
export function togetherOf(format, list, documents) {
  try {
    return format.readPlace(list, documents);
  } catch (error) {
    if (error.code !== 'invalid') throw error;
    return undefined;
  }
}

/** 一处写成一行字，给信用：地址；说明。 */
export const placeLine = ({ at, note, gone }) => [at, gone ? '已经没了' : '', note].filter(Boolean).join('；');
/** 几处写在一句话里的一处：说明放进括号。 */
export const placeWords = ({ at, ...rest }) => { const more = placeLine(rest); return !at ? more : more ? `${at}（${more}）` : at; };
