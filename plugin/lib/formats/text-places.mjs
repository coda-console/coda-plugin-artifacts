// 整份文字的格式里的一处（文档；网页里不在任何元素里的几个字）：读出来（readPlace）、跟着改动走一步（follow）、叫什么（tell）。
// 三件的意思见 formats/index.mjs，地址的写法见 lib/place.mjs。
//
// 一处的路径只有 text/body，后面接 [起:止]；什么都没有是整份。数照换行统一成 \n 的那份字算。
// 批注线程上的 location：{ text: 锚 }；整份是 { whole: true }。
import { BufferError } from '../errors.mjs';
import { inVersion, spanBlock, spanIn } from '../place.mjs';
import { fits, isAnchor, makeAnchor, modern, plain, saidBefore, saying } from '../text/anchor.mjs';
import { unix } from '../text/diff.mjs';
import { changeOf, standing, stepWords } from '../text/drift.mjs';
import { findOnce, lineAt } from '../text/edits.mjs';
import { oneLine } from '../text.mjs';
import { MANY_PLACES, TEXT_PATH, body, textOf } from './text-file.mjs';

const invalid = (message) => new BufferError('invalid', message);
const absent = (message) => new BufferError('not_found', message);
const PATH = TEXT_PATH.split('/');
export const isBody = (path) => path.join('/') === TEXT_PATH;

// ---- 读出 ----

const labelOf = (words) => `「${oneLine(words, 32)}」`;
/** 这份字（\n 的）里的一段，像人选中的那样记着原话。 */
export function wordsSpot(text, { start, end }) {
  const anchor = makeAnchor(text, start, end); // 半个表情的，它补全了
  const words = text.slice(anchor.start, anchor.start + (anchor.length ?? anchor.quote.length));
  return { anchor: '', label: labelOf(words), location: { text: saying(anchor, words) } };
}
/** 已经认得的几个字，照 `documents` 配上标题。 */
export function knownWords(location, documents) {
  const source = body(documents) ?? '';
  const text = unix(source);
  const { at } = standing(text, modern(source, location.text));
  if (!at) throw absent(`「${oneLine(location.text.said ?? location.text.quote, 60)}」已经没了`);
  return { anchor: '', label: labelOf(text.slice(at.start, at.end)), location };
}
/** 手写的一小段原文在 `text` 的哪里：要恰好出现一次。找不到、出现多次直接抛错（写明哪一处、在哪几行）。 */
export function snippetIn(text, short) {
  if (typeof short !== 'string') throw invalid('这种文件里没有空地可圈，at 写地址，或写一小段原文');
  const found = findOnce(text, short);
  const said = `「${oneLine(short, 60)}」`;
  if (found.reason === 'ambiguous') throw invalid(`at 里的${said}在文里出现 ${found.count} 次（第 ${found.lines.join('、')} 行），多带几个字，要恰好一次。什么都没记`);
  if (found.reason) {
    const near = found.nearest ? `最像的是第 ${found.nearest.line} 行「${oneLine(found.nearest.text, 60)}」。` : '';
    throw absent(`at 里的原文找不到：${said}。${near}先读一下现在的全文，什么都没记`);
  }
  return found;
}

/** 几处合成一条：头一处在 location，其余在 places，最多标前 {@link MANY_PLACES} 处。 */
export function together(spots, whole) {
  if (spots.length === 1) return spots[0];
  if (spots.some(whole)) throw invalid('整份的要单独说，不能和别的一起给');
  const [first, ...more] = spots;
  return { ...first, label: `${first.label} 等 ${spots.length} 处`, places: more.slice(0, MANY_PLACES - 1).map(({ location }) => location) };
}

/** 整份文字的格式的三件。`whole`：整份怎么叫。 */
export function textPlaces(whole) {
  const WHOLE = { anchor: '', label: whole, location: { whole: true } };
  function written({ path, blocks, words, v }, documents) {
    const bare = blocks.length === 0 && words === undefined;
    if (path.length === 0) {
      if (!bare) throw invalid(`${whole}不带方括号和原话。指里面的字写 ${TEXT_PATH}[起:止]「原话」`);
      return WHOLE;
    }
    if (!isBody(path)) throw absent(`${inVersion(v)}里没有 ${path.join('/')}`);
    const text = unix(body(documents) ?? '');
    const span = spanIn(text, { blocks, words, v });
    return span ? wordsSpot(text, span) : WHOLE;
  }
  function one(asked, documents) {
    if (asked.location) return isAnchor(asked.location.text) ? knownWords(asked.location, documents) : WHOLE;
    if (asked.short === undefined) return written(asked, documents);
    const text = unix(body(documents) ?? '');
    return wordsSpot(text, snippetIn(text, asked.short));
  }
  return {
    readPlace: (list, documents) => together(list.map((asked) => one(asked, documents)), ({ location }) => location.whole === true),
    follow, tell,
  };
}

// ---- 跟一步 ----

const compared = new WeakMap(); // 一次改动只比一遍，很多处共用
const wordsOf = (change, before, after) => compared.get(change) ?? compared.set(change, changeOf(before, after, change)).get(change);

export function follow(location, change) {
  const [old, now] = [change.before === undefined ? undefined : textOf(change.before), textOf(change.after)];
  const record = location?.text;
  if (change.path !== TEXT_PATH || !(isAnchor(record) || location?.whole === true)) return { location, touched: false };
  if (now === null) return old === undefined ? { location, touched: false, missed: true } : { location, touched: old !== null };
  if (!isAnchor(record)) return { location, touched: old !== undefined && old !== now };
  // 从前照 \r\n 记的，对着它照的那份原文换过来。
  const [before, after] = [typeof old === 'string' ? unix(old) : old, unix(now)];
  const own = fits(before ?? after, record) ? record : modern(old ?? now, record);
  const { anchor, ...rest } = stepWords(own, before, after, () => wordsOf(change, before ?? '', after));
  return { location: anchor === record || rest.missed ? location : { ...location, text: anchor }, ...rest };
}

// ---- 叫什么 ----

/** 第几行，写给人看。`last` 是末一个字。 */
const rowsOf = (text, first, last) => {
  const [from, to] = [lineAt(text, first), lineAt(text, last)];
  return `第 ${from === to ? from : `${from}–${to}`} 行`;
};
export const saidWas = (anchor) => `原来说的是「${oneLine(anchor.said ?? `${anchor.quote}${anchor.tail === undefined ? '' : `…${anchor.tail}`}`, 60)}」`;

export function tell(location, documents) {
  const record = location?.text;
  if (!isAnchor(record)) return { docs: location?.whole === true ? [TEXT_PATH] : [], moves: false, path: [] };
  const where = { docs: [TEXT_PATH], moves: true };
  if (!documents) {
    if (plain(record) !== record) return where; // 照 \r\n 记的，数不是这一套
    const { start, quote, tail = '', length = quote.length } = record;
    return { ...where, path: PATH, blocks: [spanBlock({ start, end: start + length })], words: `${quote}${tail}` };
  }
  const source = body(documents) ?? '';
  const [text, anchor] = [unix(source), modern(source, record)];
  const { at, gone, sure } = standing(text, anchor);
  if (gone) return { ...where, gone, note: saidWas(anchor) };
  const words = text.slice(at.start, at.end);
  const note = [rowsOf(text, at.start, at.end - 1), ...(saidBefore(anchor, words) === null ? [] : [saidWas(anchor)])].join('；');
  return { ...where, path: PATH, blocks: [spanBlock(at)], words, note, ...(sure ? { sure } : {}) };
}
