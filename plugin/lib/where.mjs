// 批注说着的每一处写给助手什么样：一处只有一个样子 { at?, note?, gone?, sure?, firstAt? }（at 是一行地址，lib/place.mjs）。
// 读批注、回复、写完以后、给助手的信、`t-…:第几处` 都从这里拿，照同一份规矩。地址现写，不存进账里。只读，不动账、不动文件。
import { isDeepStrictEqual } from 'node:util';
import { BufferError, reasonOf } from './errors.mjs';
import { newerProblem, readHistory } from './history.mjs';
import { placeHistory } from './place-history.mjs';
import { bring, everyPlace, isWhole, linesOf, quoteOf, readAt, walk, writeAt } from './place.mjs';
import { allPlaces, firstOf, owes } from './places.mjs';

const MAX_SELECTED = 40; // 选着的最多写这么多处
const UNKNOWN = '后来的改动没跟上，不知道现在在哪';

/** 要用才读的版本记录（一次调用起一份）：() → placeHistory；读不了、更新的版本写的回答 null。 */
export function historyOf(state, id) {
  let made;
  return () => (made ??= readHistory(state, id).then((log) => (newerProblem(log) ? null : placeHistory(state, id, log))).catch((error) => {
    console.warn(`版本记录读不了，批注的位置跟不了（${id}）：${reasonOf(error, '读不了')}`);
    return null;
  }));
}

/** 照哪一版说：{ file（对外的名字）, v, documents, history }。`snapshot`：缓冲层给的，读不出文件现在什么样的给 null；版本记录读不了时 v 是 null，地址不带第几版。 */
export const nowOf = ({ state, id, file, snapshot }) => ({
  file,
  v: snapshot?.version ?? null,
  documents: snapshot ? new Map(snapshot.documents.map(({ path, data }) => [path, data])) : undefined,
  history: historyOf(state, id),
});

/**
 * 账里的一条（comments.mjs 的 placed）说着的每一处，走到 `now` 那一版：[{ location, touched, unknown? }]，头一处在前。
 * 账平时已经跟着，一步也不用走；落在后面的（后几处欠着、刚又改了一版）照记录补上。补不了的 `unknown`：location 是上次记的，不能当成现在的，也不能说没了。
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
    return went && went.missing === undefined ? went : { ...same, unknown: true };
  }));
}

/** 当初说的几处的地址，次序同「第几处」；没记的、写不成一行的那一项是 undefined。位置自己记得全就不读那一版。 */
async function firstsOf(format, placed, { file, history }) {
  const first = firstOf(placed);
  if (!first) return [];
  const { base } = first;
  const list = everyPlace(format, first);
  const line = ({ path, blocks, words }) => (path ? writeAt({ file, v: base, path, blocks, words }) : undefined);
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
  let lines = linesOf(format, thread, now);
  const first = firsts || lines.some(({ gone }) => gone) ? await firstsOf(format, placed, now) : [];
  if (first.length > 0) lines = linesOf(format, thread, { ...now, first });
  const lack = all.some(({ location: one }) => format.tell(one).moves) ? await lackSince(placed, now) : null;
  const each = all.flatMap(({ location: whole, unknown }) => everyPlace(format, { location: whole }).map((one) => ({ one, why: unknown ? UNKNOWN : null })));
  return lines.map((line, n) => {
    const { one, why } = each[n];
    // 照编号认的，不在就是不在；照内容跟的，中间缺了记录：找得到的是重新认的，找不到的说不准是删了还是改了。
    const lacks = lack !== null && format.tell(one).moves ? `第 ${lack} 版的记录没有了` : null;
    const unsure = why ?? (lacks && line.gone ? `${lacks}，现在找不到它，不知道是删了还是改了` : null);
    const words = unsure === null ? undefined : format.tell(one).words;
    const found = lacks ? { ...line, sure: line.sure ?? 'likely', note: [`${lacks}，位置是照内容重新认的`, line.note].filter(Boolean).join('；') } : line;
    return {
      ...(unsure === null ? found : { note: `${unsure}${words ? `；上次记的是「${quoteOf(words)}」` : ''}` }),
      ...(firsts && first[n] ? { firstAt: first[n] } : {}),
    };
  });
}
/** 从留话到现在，记录里头一个缺了的是第几版；都在的回答 null。和拿当初的地址走过来（place.mjs 的 walk）遇到的是同一个缺口。没记是哪一版留的（旧批注），照留下它的时间算。 */
async function lackSince(placed, { v, history }) {
  const log = v === null ? null : await history();
  const base = firstOf(placed)?.base ?? (placed.since === undefined ? null : log?.asOf(placed.since)) ?? null;
  return base === null || base >= v ? null : log?.lacks(base + 1, v) ?? null;
}

/**
 * 助手在 at 里写的几处（地址、`t-…:第几处`、短写，可以混着给），各自走到 `now`：[{ line（回答里的那一项）, location（没了的没有） }]，和给的一一对应。
 * 有一个写错了、不知道现在在哪就抛，整批不算；没了的不抛。`names`：这份文件的几种叫法；`placed(线程编号)`：账里记着的位置，没有就抛。
 */
export async function askedOf(format, asked, now, { names, placed }) {
  const history = await now.history() ?? nowOnly(now);
  const read = asked.map((at) => readAt(at, names));
  const out = [];
  for (const [n, one] of read.entries()) {
    if (one.thread) {
      out.push(await nthOf(format, one, now, placed));
      continue;
    }
    if (one.v !== undefined && history.head === null) throw new BufferError('log_failed', '版本记录读不了，写明第几版的地址现在认不了。写元素 id 或原文');
    const { location, told } = await bring(format, one, { file: now.file, history });
    const [line] = linesOf(format, { location }, { ...now, first: [asked[n]] });
    out.push({ line: { ...line, ...(told.sure ? { sure: told.sure } : {}) }, ...(told.gone ? {} : { location }) });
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

/** 两处（两条）说的是不是同一处：比在 `documents` 里的哪里，不比写法。回答 (一条, 另一条) → 是不是，一条是 { location, places? }。 */
export function samePlaces(format, documents) {
  const key = (location) => {
    const told = format.tell(location, documents);
    const { path, blocks = [], gone } = told;
    return path && !gone && !isWhole(told) ? { path, blocks } : location;
  };
  const keys = (one) => everyPlace(format, one).map(key);
  return (one, other) => isDeepStrictEqual(keys(one), keys(other));
}

/**
 * 人这会儿选着的（画面报的，和批注的位置一个样子，选着几处的另带 `places`；截短过的带 `total`）写给助手：{ selected: { places, total? } }，没选着、说的就是整份是 {}。
 * `v`、`documents`：画面照的那一版。说不出是哪一版的（null）只给原话，不给地址：照现在的内容认，可能就不是它了。
 */
export function selectedOf(format, selected, { file, v, documents }) {
  if (!selected) return {};
  const { places = [], total, ...head } = selected;
  const [location, ...more] = [head, ...(Array.isArray(places) ? places : [])].filter((one) => !isWhole(format.tell(one)));
  if (location === undefined) return {};
  const thread = { location, ...(more.length > 0 ? { places: more } : {}) };
  // 那一版里没有的（画面报错了）也说得出是哪个。
  const named = everyPlace(format, thread).map((one) => format.tell(one).path?.join('/'));
  const lines = v !== null ? linesOf(format, thread, { file, v, documents }).map((one, n) => (one.gone && !one.note && named[n] ? { note: named[n], ...one } : one)) : everyPlace(format, thread).map((one) => {
    const { words, path } = format.tell(one);
    return { note: `${(words && format.wholeText ? null : path?.join('/')) ?? ''}${words ? `「${quoteOf(words)}」` : ''}` || '说不出是哪一处' };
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
