// 文字片段的锚：引文 + 前后文 + 位置提示。纯函数，视图里也能用。
//
// 锚：{ quote, prefix, suffix, start }；引文很长时不整段存：quote 是开头一截，另带 tail（结尾一截）和 length。
// 建的时候别处还有同样的字，另带 twins（别处有几份）：以后才知道该多要几分把握，不把批注挂到长得一样的另一句上。
// 存进批注线程的 location.text（location 整个的 JSON 不超过 4096 字，见 comments.mjs）。
// 另记几样，都说的是这几个字本身，跟着锚走：
// - said（超过 SAID 字只记开头，另有 saidMore 认全文）：当初说的原话。没记过的，引文就是原话（超长的是开头加末尾）。
//   现在的字和原话不一样，卡片上和给助手的话里写得出原来说的是什么。
// - lost：跟着改动时认定这几个字改掉了。记下来，免得以后别处出现同样的字被认过去。
// - at：跟着改动时要用的，见 drift.mjs。
//
// 重新定位（locate）：先精确，再看前后文，再模糊；拿不准就回答 null（脱锚），原引文留着，不猜。
// 平时不用重新定位：账上的位置一版一版跟着走（drift.mjs），一直是准的。
import { unix, unixAt } from './diff.mjs';
import { distance, fuzzyFind, wholeSpan } from './fuzzy.mjs';

export const CONTEXT = 32;
const QUOTE = 1200; // 引文超过它只存两头
const HALF = 500;
export const MAX_JSON = 3600; // 给 location 里别的东西留余地
const DISTINCT = 12; // 引文不短于它、且只出现一次时，前后文全变了也认（整段被挪走）
const CLEAR = 8; // 建的时候就不止一处的，另一边的前后文也要对得上这么多字
const SIDE = 16; // 只有一边的前后文对得上时，至少这么长才算数
const SPANS = 500; // 一样的话从头数这么多处；记下的位置排在更后面的，另加它附近的
export const SAID = 120; // 原话在卡片上只写一行

/** 锚旁边还要记 `notes` 时，锚自己最多多长。 */
export const roomFor = (notes, room = MAX_JSON) => room - JSON.stringify(notes).length;

const slice = (text, start, end) => {
  const from = Math.max(0, start);
  const to = Math.min(text.length, end);
  // 前后文宁可少一个字，也不能带半个代理对。
  const head = text.charCodeAt(from);
  const tail = text.charCodeAt(to);
  return text.slice(head >= 0xdc00 && head <= 0xdfff ? from + 1 : from, tail >= 0xdc00 && tail <= 0xdfff ? to - 1 : to);
};

/** `room`：锚的 JSON 最多多长（location 里还要放别的东西时给小一点）。 */
export function makeAnchor(text, start, end, room = MAX_JSON) {
  if (!(start >= 0 && end > start && end <= text.length)) throw new RangeError(`锚的范围不对：${start}–${end}`);
  ({ start, end } = wholeSpan(text, start, end));
  const around = { prefix: slice(text, start - CONTEXT, start), suffix: slice(text, end, end + CONTEXT), start };
  const length = end - start;
  for (let half = HALF; ; half = Math.floor(half / 2)) {
    const anchor = length <= QUOTE && half === HALF
      ? { quote: text.slice(start, end), ...around }
      : { quote: slice(text, start, start + Math.min(half, length)), tail: slice(text, end - Math.min(half, length), end), length, ...around };
    if (JSON.stringify(anchor).length > room && half > 16) continue;
    const twins = Math.min(exactSpans(text, anchor).length, SPANS) - 1;
    return twins > 0 ? { ...anchor, twins } : anchor;
  }
}

// FNV-1a：原话太长只记开头时，认后面改没改过。
export const digest = (text) => {
  let hash = 0x811c9dc5;
  for (let at = 0; at < text.length; at += 1) hash = Math.imul(hash ^ text.charCodeAt(at), 0x01000193);
  return `${text.length}:${(hash >>> 0).toString(16)}`;
};
const heard = (words) => (words.length <= SAID ? { said: words } : { said: slice(words, 0, SAID), saidMore: digest(words) });

/** 记下当初说的是哪几个字。已经记过的不改。 */
export const saying = (anchor, words) => (anchor.said === undefined && words ? { ...anchor, ...heard(words) } : anchor);
/** 当初说的原话，给人看的那份：记过的是 said（超长的只有开头），没记过的是引文（超长的是开头加末尾）。 */
export const originalOf = (anchor) => anchor.said ?? (anchor.tail === undefined ? anchor.quote : `${anchor.quote}…${anchor.tail}`);

/** 换行写成 \n；两个字中间切开、末尾只剩半个 \r 的也去掉。 */
const bareEnds = (text) => text.replace(/\r(?=\n|$)/g, '');
/** `words` 是不是原话那几个字。超长又没记过的只有两头和长度可比。 */
function original(anchor, words) {
  if (anchor.said !== undefined) {
    const now = heard(words);
    return bareEnds(now.said) === bareEnds(anchor.said) && now.saidMore === anchor.saidMore;
  }
  if (anchor.tail === undefined) return bareEnds(words) === bareEnds(anchor.quote);
  return words.length === anchor.length && bareEnds(words).startsWith(bareEnds(anchor.quote)) && bareEnds(words).endsWith(bareEnds(anchor.tail));
}
/** 现在指着的是 `words`：和当初说的不一样时回答原话（{@link originalOf}），一样回答 null。从前长原话的长度、指纹是照 \r\n 算的，把 `words` 也写成那样再比。 */
export function saidBefore(anchor, words) {
  if (!anchor) return null;
  return original(anchor, words) || original(anchor, unix(words).replaceAll('\n', '\r\n')) ? null : originalOf(anchor);
}

/**
 * 换锚时原话带过去。没记过的，挪之前先把旧锚的引文记成原话，免得挪过去以后的字被当成原话。超长的引文只有两头：
 * 全文 `words` 由手上有旧文字的调用方给，和两头、长度对得上才记；给不了的不记。
 */
export function carry(from, to, words) {
  if (!from) return to;
  const full = from.tail === undefined ? from.quote : words !== undefined && original(from, words) ? words : undefined;
  const { said, saidMore } = saying(from, full);
  return said === undefined ? to : { ...to, said, ...(saidMore === undefined ? {} : { saidMore }) };
}

export const isAnchor = (value) => typeof value === 'object' && value !== null && typeof value.quote === 'string' && value.quote !== ''
  && typeof value.prefix === 'string' && typeof value.suffix === 'string' && Number.isInteger(value.start);

const sameEnd = (a, b) => {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n += 1;
  return n;
};
const sameStart = (a, b) => {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n += 1;
  return n;
};
/** 一段前后的文字和锚记的前后文各对得上多少个字。 */
const sides = (text, anchor, { start, end }) => [
  sameEnd(text.slice(Math.max(0, start - CONTEXT), start), anchor.prefix),
  sameStart(text.slice(end, end + CONTEXT), anchor.suffix),
];
/** 两边合起来有几分像。锚的前文不满 CONTEXT（它挨着开头），这一处也正好从开头对起，就是整段对上，不因为短就输给别处；后文一样。 */
function around(text, anchor, span) {
  const [before, after] = sides(text, anchor, span);
  return (before === anchor.prefix.length && before === span.start ? CONTEXT : before)
    + (after === anchor.suffix.length && span.end + after === text.length ? CONTEXT : after);
}

// 超过 `limit` 处时，`near` 里各个位置前后的那些也在里面：记下的那一处排在很后面时，不能因为没数到它就认到别的句子上。
function allOf(text, needle, limit = SPANS, near = []) {
  const found = [];
  let at = text.indexOf(needle);
  for (; at >= 0 && found.length < limit; at = text.indexOf(needle, at + 1)) found.push(at);
  if (at < 0 || near.length === 0) return found;
  const more = new Set();
  for (const from of near) {
    for (let one = text.indexOf(needle, Math.max(from, at)), n = 0; one >= 0 && n < limit / 2; one = text.indexOf(needle, one + 1), n += 1) more.add(one);
    for (let one = text.lastIndexOf(needle, from), n = 0; one >= at && n < limit / 2; one = text.lastIndexOf(needle, one - 1), n += 1) more.add(one);
  }
  return [...found, ...[...more].sort((a, b) => a - b)];
}

// 引文原样还在的地方。长引文：开头找到之后，结尾要在差不多 length 处。
function exactSpans(text, anchor, from = anchor.start) {
  const found = allOf(text, anchor.quote, SPANS, [anchor.start, from]);
  if (anchor.tail === undefined) return found.map((start) => ({ start, end: start + anchor.quote.length }));
  return found.flatMap((start) => {
    const end = start + anchor.length;
    return text.slice(end - anchor.tail.length, end) === anchor.tail ? [{ start, end }] : [];
  });
}

// 这一处前后两边都还认得（各对上至少两个字），或有一边对上很长一截。只有一边碰巧对上不算：
// 引文删掉之后，隔壁那一行往往有同样的字、同样的后文。
function agrees(text, anchor, span) {
  const [before, after] = sides(text, anchor, span);
  return (before >= Math.min(2, anchor.prefix.length) && after >= Math.min(2, anchor.suffix.length)) || before >= SIDE || after >= SIDE;
}

// `lines`：见 locate。
function exact(text, anchor, { lines = false } = {}) {
  const spans = exactSpans(text, anchor).map((span) => ({ ...span, score: around(text, anchor, span) }));
  if (spans.length === 0) return null;
  let candidates = spans.filter((span) => agrees(text, anchor, span));
  // 长引文只出现一次：整段挪到了别处，前后文全变了也是它。
  if (candidates.length === 0 && spans.length === 1 && !anchor.twins && (anchor.length ?? anchor.quote.length) >= DISTINCT) candidates = spans;
  // 本来就不止一处：没了的、旁边改过几个字的可能正是这一处，要有一边对得上一长截、或两边都整段对上才认。
  if (anchor.twins > 0) {
    candidates = candidates.filter((span) => {
      const [before, after] = sides(text, anchor, span);
      const whole = before === anchor.prefix.length && after === anchor.suffix.length;
      // 又多出来几处的：新插的一行可能正接着老的下文，只有一边对得上还不够，另一边也要对上半截。
      const enough = Math.min(spans.length, SPANS) > anchor.twins + 1 ? Math.min(before, after) >= CLEAR : true;
      // 比建的时候少了：没了的可能正是这一处。剩下的那几行后文往往一样（表格里同一格、后面几格都同字），
      // 它自己那一行里、紧挨着的字得都还在（或者另一边也对上半截），才不是隔壁那一行。
      const itself = !lines || spans.length > anchor.twins || Math.min(before, after) >= CLEAR
        || (before >= anchor.prefix.length - (anchor.prefix.lastIndexOf('\n') + 1) && after >= (anchor.suffix.includes('\n') ? anchor.suffix.indexOf('\n') : anchor.suffix.length));
      return whole || (enough && itself && Math.max(before, after) >= SIDE);
    });
  }
  if (candidates.length === 0) return null;
  const best = Math.max(...candidates.map((span) => span.score));
  // 前后文一样好（重复的段落）：取离原来位置最近的。
  const pick = candidates.filter((span) => span.score === best).reduce((a, b) => (Math.abs(b.start - anchor.start) < Math.abs(a.start - anchor.start) ? b : a));
  return { start: pick.start, end: pick.end, how: spans.length === 1 ? 'exact' : 'context' };
}

const similarity = (a, b) => 1 - distance(a, b) / Math.max(a.length, b.length, 1);

// 引文本身被改过，但前后文还原样夹着一段和它像的。
function between(text, anchor) {
  if (anchor.tail !== undefined || anchor.quote.length > 400 || anchor.prefix.length < 8 || anchor.suffix.length < 8) return null;
  const limit = anchor.quote.length * 2 + 32;
  const found = [];
  for (const head of allOf(text, anchor.prefix, 20)) {
    const start = head + anchor.prefix.length;
    const end = text.indexOf(anchor.suffix, start);
    if (end > start && end - start <= limit && similarity(text.slice(start, end), anchor.quote) >= 0.4) found.push({ start, end });
  }
  return found.length === 1 ? { ...found[0], how: 'context' } : null;
}

// 改过几个字、又挪了地方。没有前后文佐证的话只认长引文的小改动：「第一项」删了、「第二项」还在时不能认过去。
function fuzzy(text, anchor) {
  if (anchor.tail !== undefined) return null;
  const { quote } = anchor;
  if (quote.length < 8) return null;
  const spans = fuzzyFind(text, quote, { maxRatio: 0.3, hints: [anchor.start] })
    .map((span) => ({ ...span, score: around(text, anchor, span) }))
    .filter((span) => span.score >= 8 || (quote.length >= 24 && span.distance <= quote.length * 0.15))
    .sort((a, b) => b.score - a.score || a.distance - b.distance);
  const [best, second] = spans;
  if (!best || (second && second.score === best.score && second.distance - best.distance < 2)) return null;
  // 建的时候别处就有一模一样的话，精确找时说不准是哪句：最像的还是这样一句，那就是说不准，也不退而挑一个更不像的。
  if (anchor.twins > 0 && best.distance === 0) return null;
  return { start: best.start, end: best.end, how: 'fuzzy' };
}

// 长引文被改过：两头各自找，中间的长度差不多就认。
function ends(text, anchor) {
  if (anchor.tail === undefined) return null;
  const heads = fuzzyFind(text, anchor.quote, { maxRatio: 0.2, hints: [anchor.start] });
  const tails = fuzzyFind(text, anchor.tail, { maxRatio: 0.2, hints: [anchor.start + anchor.length - anchor.tail.length] });
  const found = heads.flatMap((head) => tails
    .filter((tail) => tail.end > head.start && Math.abs(tail.end - head.start - anchor.length) <= anchor.length * 0.3)
    .map((tail) => ({ start: head.start, end: tail.end, how: 'fuzzy' })));
  return found.length === 1 ? found[0] : null;
}

/** 从 `start`（不给就是记的位置）起正是锚记的那段引文，紧挨着的字和记的前后文也一字不差。 */
export function fits(text, anchor, start = anchor.start) {
  const end = start + (anchor.length ?? anchor.quote.length);
  return text.startsWith(anchor.quote, start) && (anchor.tail === undefined || text.slice(end - anchor.tail.length, end) === anchor.tail)
    && text.slice(0, start).endsWith(anchor.prefix) && text.startsWith(anchor.suffix, end);
}

/** 这样的地方（{@link fits}）不止一处：光看字分不清是哪一处。 */
export function repeated(text, anchor) {
  const head = `${anchor.prefix}${anchor.quote}`;
  let more = false;
  for (let at = text.indexOf(head); at >= 0; at = text.indexOf(head, at + 1)) {
    if (!fits(text, anchor, at + anchor.prefix.length)) continue;
    if (more) return true;
    more = true;
  }
  return false;
}

/** 前文、后文记的是空的，就得还顶着开头、末尾。 */
export const edged = (text, anchor, { start, end }) => (anchor.prefix !== '' || start === 0) && (anchor.suffix !== '' || end === text.length);

/** 引文原样在、紧挨着的字和记的前后文也一字不差的那一处（前后文是空的就得顶着开头、末尾）；不止一处取离 `from` 最近的，没有回答 null。 */
export function nearest(text, anchor, from = anchor.start) {
  const here = { start: from, end: from + (anchor.length ?? anchor.quote.length) };
  if (fits(text, anchor, from) && edged(text, anchor, here)) return here; // 多半就在这儿，不用找遍整份
  const spans = exactSpans(text, anchor, from).filter((span) => fits(text, anchor, span.start) && edged(text, anchor, span));
  return spans.length === 0 ? null : spans.reduce((best, span) => (Math.abs(span.start - from) < Math.abs(best.start - from) ? span : best));
}

/**
 * 回答 { start, end, how: exact | context | fuzzy }；定不了、已经没了的回答 null。
 * `lines`：一行一行的文字。建的时候别处就有同样的话、现在少了一处时，剩下的还要它自己那一行认得出才认：没了的可能正是这一处。
 */
export function locate(text, anchor, how = {}) {
  if (!isAnchor(anchor) || anchor.lost) return null;
  return exact(text, anchor, how) ?? between(text, anchor) ?? fuzzy(text, anchor) ?? ends(text, anchor);
}

/** 文档的锚照 \n 记。从前模块在 Windows 换行的文件里记下的带着 \r（前后文切在两个字中间的只剩半个），去掉再认。 */
export function plain(anchor) {
  if (!`${anchor.prefix}${anchor.quote}${anchor.tail ?? ''}${anchor.suffix}${anchor.said ?? ''}`.includes('\r')) return anchor;
  return { ...anchor, ...Object.fromEntries(['quote', 'tail', 'prefix', 'suffix', 'said'].filter((key) => anchor[key] !== undefined).map((key) => [key, bareEnds(anchor[key])])) };
}

/**
 * 账上的锚换成照 \n 记的，交给 drift.mjs 用。`source` 是文件的原文。
 * 长引文只存两头和长度，从前的长度是照带 \r\n 的原文算的，光看两头不知道中间有几个换行：拿原文和原来的锚对一次，
 * 两头、长度都一字不差，才把那一段换算过来重建；对不上的只去掉 \r。
 * 长原话的指纹、一样的话不止一份时靠它分清是哪一份的位置，也是照原文算的，一样换过来。
 */
export function modern(source, record) {
  const anchor = plain(record);
  if ((anchor.tail === undefined && anchor.saidMore === undefined && !anchor.twins) || !source.includes('\r\n')) return anchor;
  const text = unix(source);
  // 看不出 \r 的多半本来就是照 \n 记的；除非记的位置只在原文里对得上。
  const older = anchor !== record || (fits(source, record) && !fits(text, record));
  if (!older && (locate(text, anchor, { lines: true })?.how ?? 'fuzzy') !== 'fuzzy') return anchor;
  const found = exact(source, record, { lines: true });
  if (!found) return anchor;
  const at = unixAt(source);
  const [start, end] = [at(found.start), at(found.end)];
  const made = makeAnchor(text, start, end);
  if (record.said === undefined) return made;
  return saidBefore(record, source.slice(found.start, found.end)) === null ? saying(made, text.slice(start, end)) : carry(anchor, made);
}

/** 只认引文原样还在、或前后文夹着的那一处，不做模糊匹配（长引文找一遍要几十毫秒）。别的同 locate。 */
export const locateKept = (text, anchor) => (isAnchor(anchor) ? exact(text, anchor) ?? between(text, anchor) : null);
