// 网页里的一处：读出来（readPlace）、跟着改动走一步（follow）、叫什么（tell）。三件的意思见 formats/index.mjs，地址的写法见 lib/place.mjs；元素怎么认、怎么跟见 html/anchor.mjs。
//
// 一处的路径：dom/n<第几个开始标签>，从 0 数，只在写明的那一版里作数；后面许接 [起:止]，从它的开始标签算起，照源码原文数。
// 网页里的一处要么落在某个标签里，要么是整个网页：外面没有标签的几个字指不到，当场退回。路径空着是整个网页；
// 照整份文字写的 text/body[起:止]，落在标签里的读成那个元素。
// 批注线程上的 location：{ text, element, view? }；锚着整份的是 { whole, view?, seen? }。账上还有只记着字的 { text }：照样说得出原话，不再照它新记。
import { BufferError } from '../errors.mjs';
import { anchorAround, anchorOf, followPlace, isElementAnchor, rawAt, standing } from '../html/anchor.mjs';
import { flat, innermost, lineOf, pageOf } from '../html/page.mjs';
import { labelOf, quoted, wasElement } from '../html/say.mjs';
import { inVersion, quoteOf, sameWords, spanBlock, spanIn } from '../place.mjs';
import { together } from '../places.mjs';
import { saidBefore } from '../text/anchor.mjs';
import { oneLine } from '../text.mjs';
import { TEXT_PATH, body, textOf } from './text-file.mjs';
import * as words from './text-places.mjs';

const PAGE = '整个网页';
const plain = words.textPlaces(PAGE);
const invalid = (message) => new BufferError('invalid', message);
const absent = (message) => new BufferError('not_found', message);

/** 地址里带的原话：元素自己的字，没有字的写标签名。 */
const wordsIn = (one) => one.words || `<${one.tag}>`;
const pair = (value) => Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);
/** 源码里没有标签装着的（没写 <body> 的网页）：锚着整份，`view` 记着在画面上怎么指的。 */
const isFramed = (location) => location?.whole === true && pair(location.view?.at) && pair(location.view?.of);
/** 锚着整份、说得出是里头哪一处的：空白处的一点、脚本画出来的一样。 */
const isSpot = (location) => isFramed(location) && Boolean(location.view.empty || location.seen?.trail);
const WHOLE = { anchor: '', label: PAGE, location: { whole: true } };

// ---- 读出 ----

const nowhere = (said) => invalid(`「${oneLine(said, 60)}」外面没有标签，网页里指不到。先给它套一层标签，或者指整个网页（at 写「文件名#」）。什么都没记`);

/** 源码 `text`（原文）里的一段：锚在包住它的最里面那个元素上。 */
function pieceSpot(text, { start, end }) {
  const location = anchorAround(text, start, end);
  if (!location) throw nowhere(text.slice(start, end));
  return { anchor: '', label: labelOf(text, location), location };
}

function written(asked, documents) {
  const { path: [kind, id = '', ...rest], blocks, words: said, v } = asked;
  if (kind === undefined) return plain.readPlace([asked], documents);
  const text = body(documents) ?? '';
  if (words.isBody(asked.path)) {
    const spot = plain.readPlace([asked], documents);
    if (spot.location.whole) return spot;
    const { start, quote, length = quote.length } = spot.location.text;
    const raw = rawAt(text);
    return pieceSpot(text, { start: raw(start), end: raw(start + length) });
  }
  const [, n] = (kind === 'dom' && rest.length === 0 && /^n(\d{1,9})$/.exec(id)) || [];
  if (n !== undefined && v === undefined) throw invalid('网页的编号只在写明的那一版里作数。带上版本，或者写原文');
  const one = n === undefined ? undefined : pageOf(text).elements[Number(n)];
  if (!one) throw absent(`${inVersion(v)}里没有 ${asked.path.join('/')}`);
  const span = blocks.length > 0 && spanIn(text.slice(one.start, one.end), { blocks, words: said, v });
  if (span) return pieceSpot(text, { start: one.start + span.start, end: one.start + span.end });
  if (said !== undefined && !sameWords(wordsIn(one), said)) throw invalid(`对不上：写的是「${said}」，${inVersion(v)}那里是「${quoteOf(wordsIn(one))}」。照原样抄，或者只写原文`);
  const location = anchorOf(text, one.n);
  return { anchor: '', label: labelOf(text, location), location };
}

function known(location, documents) {
  if (location.whole === true) return isSpot(location) ? { anchor: '', label: labelOf('', location), location } : WHOLE;
  if (!isElementAnchor(location)) {
    const spot = plain.readPlace([{ location }], documents); // 没了的在这里抛
    if (spot.location.whole) return spot;
    // 账上只记着字的：照它现在在正文里的范围，和手写 text/body[起:止] 走同一条路。
    const { path, blocks, words: said } = words.tell(location, documents);
    return written({ path, blocks, words: said }, documents);
  }
  const text = body(documents) ?? '';
  if (standing(text, location).gone) throw absent(`${labelOf(text, location)}已经没了`);
  return { anchor: '', label: labelOf(text, location), location };
}

function readPlace(list, documents) {
  const text = body(documents) ?? '';
  const spots = list.map((one) => (one.location ? known(one.location, documents) : one.short === undefined ? written(one, documents) : pieceSpot(text, words.snippetIn(text, one.short))));
  return together(spots, ({ location }) => location.whole === true && !isSpot(location));
}

// ---- 跟一步 ----

function follow(location, change) {
  const { path, before, after } = change;
  if (path !== TEXT_PATH) return { location, touched: false };
  if (isElementAnchor(location)) {
    const { gone, sure, ...rest } = followPlace(location, before === undefined ? undefined : textOf(before), textOf(after), change); // 这两样外面问 tell
    return rest;
  }
  const walked = words.follow(location, change);
  return isSpot(location) && walked.touched ? { ...walked, rough: true } : walked;
}

// ---- 叫什么 ----

const FAR = 200; // 一样东西横竖都不到这么大，点在它的哪里就不用说
const at = ({ at: [x, y] }) => `从左 ${Math.round(x * 100)}%、从上 ${Math.round(y * 100)}%`;
const sayAll = (...parts) => parts.filter(Boolean).join('；');
/** 画面上的哪一样，源码里写不出来的：脚本画的、空着的一处、抄出来好几份里的一份。都不是回答空串。 */
function beyond({ seen, view }) {
  const blank = view?.empty === true;
  const what = seen?.trail ? `是脚本画的${quoted(seen.words) || '一块'}${blank ? '里空着的一处' : ''}` : blank ? '点的是里面空着的一处' : '';
  return sayAll(what && `${what}${blank && pair(view.at) ? `，${at(view)}` : ''}`, seen?.copy ? `它在画面上有 ${seen.copy[1]} 份，指的是第 ${seen.copy[0] + 1} 份${quoted(seen.words)}` : '');
}

function tell(location, documents) {
  if (isSpot(location)) {
    const note = beyond(location);
    return { docs: [TEXT_PATH], moves: false, near: { path: [] }, note };
  }
  if (!isElementAnchor(location)) return words.tell(location, documents);
  const base = { docs: [TEXT_PATH], moves: true };
  const { element: was, text: anchor, view } = location;
  if (!documents) { // 第几个标签没有记准：不给文档就写不出地址，只留原话
    const words = flat(was.seen?.trail ? was.seen.words : was.part ? anchor.said ?? `${anchor.quote}${anchor.tail ?? ''}` : was.words);
    return { ...base, ...(words ? { words } : {}), note: `上次记的是${words ? `「${quoteOf(words)}」` : ` <${oneLine(was.tag, 20)}>`}` };
  }
  const text = body(documents) ?? '';
  const page = pageOf(text);
  const { element, part, twins, gone, sure } = standing(text, location);
  const one = part ? innermost(page, part.start, part.end) : element; // 几个字的，照最里面那个元素写
  const tag = one && `<${one.tag}>`;
  if (gone) {
    const said = was.seen?.trail ? '' : was.part ? words.saidWas(anchor) : wasElement(was);
    return { ...base, gone, note: sayAll(beyond({ seen: was.seen, view }), said, one && `装着它的 ${tag} 还在，第 ${lineOf(page, one.start)} 行`) };
  }
  // 几个字正好是整个元素的，就写这个元素。
  const span = part && !(part.start === one.start && part.end === one.end) ? part : null;
  const place = { path: ['dom', `n${one.n}`], ...(span ? { blocks: [spanBlock({ start: span.start - one.start, end: span.end - one.start })], words: text.slice(span.start, span.end) } : { words: wordsIn(one) }) };
  const outside = beyond({ seen: was.seen, view });
  if (outside) return { ...base, near: place, note: sayAll(outside, `${was.seen?.trail ? `装着它的 ${tag} 在` : ''}第 ${lineOf(page, one.start)} 行${was.seen?.trail ? '' : ` ${tag}`}`), ...(sure ? { sure } : {}) };
  const [first, last] = [lineOf(page, (span ?? one).start), lineOf(page, (span ?? one).end - 1)];
  const note = sayAll(
    `第 ${first === last ? first : `${first}–${last}`} 行${span ? `，在 ${tag} 里` : ` ${tag}`}`,
    span && saidBefore(anchor, place.words) !== null && words.saidWas(anchor),
    twins && `一模一样的有 ${twins.count} 个，这是第 ${twins.index} 个`,
    view?.at && Math.max(...view.of) > FAR && `点在${at(view)} 处`,
  );
  return { ...base, ...place, note, ...(sure ? { sure } : {}) };
}

export const htmlPlaces = { readPlace, follow, tell };
