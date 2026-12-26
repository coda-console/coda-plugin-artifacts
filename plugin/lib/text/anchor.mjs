// 文字片段的锚：引文 + 前后文 + 位置提示。纯函数，视图里也能用。
//
// 锚：{ quote, prefix, suffix, start }；引文很长时不整段存：quote 是开头一截，另带 tail（结尾一截）和 length。
// 建的时候别处还有同样的字，另带 twins（别处有几份）：以后才知道该多要几分把握，不把批注挂到长得一样的另一句上。
// 存进批注线程的 location.text（location 整个的 JSON 不超过 4096 字，见 comments.mjs）。
// 另记几样，都说的是这几个字本身，跟着锚走：
// - said（超过 SAID 字只记开头，另有 saidMore 认全文）：当初说的原话。现在的字和它不一样，卡片上写得出原来说的是什么。
// - home（只有文档的有）：当初说的时候紧挨着的字。改写过几回、又恢复了那一版时，凭它认回原处；null 是别处也有同样的话，不凭它认。
// - lost：跟着改动时认定这几个字改掉了。记下来，免得以后别处出现同样的字被认过去；前后文和记的一字不差才认回来。
//
// 重新定位（locate）：先精确，再看前后文，再模糊；拿不准就回答 null（脱锚），原引文留着，不猜。
// 跟着改动移动（follow）：知道改了哪些段（diff.mjs 的 hunks）时直接换算位置，改写掉的引文跟到新文字上。
import { mapEnd, mapStart, textHunks, unix, unixAt } from './diff.mjs';
import { fate, rowName } from './fate.mjs';
import { distance, fuzzyFind, wholeSpan } from './fuzzy.mjs';

export const CONTEXT = 32;
const QUOTE = 1200; // 引文超过它只存两头
const HALF = 500;
const MAX_JSON = 3600; // 给 location 里别的东西留余地
const DISTINCT = 12; // 引文不短于它、且只出现一次时，前后文全变了也认（整段被挪走）
const CLEAR = 8; // 别处的比换算过来的位置多对上这么多字，才信别处的
const SIDE = 16; // 只有一边的前后文对得上时，至少这么长才算数
const SPANS = 500; // 一样的话从头数这么多处；记下的位置排在更后面的，另加它附近的
export const SAID = 120; // 原话在卡片上只写一行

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
const digest = (text) => {
  let hash = 0x811c9dc5;
  for (let at = 0; at < text.length; at += 1) hash = Math.imul(hash ^ text.charCodeAt(at), 0x01000193);
  return `${text.length}:${(hash >>> 0).toString(16)}`;
};
const heard = (words) => (words.length <= SAID ? { said: words } : { said: slice(words, 0, SAID), saidMore: digest(words) });

/** 记下当初说的是哪几个字。已经记过的不改。 */
export const saying = (anchor, words) => (anchor.said === undefined && words ? { ...anchor, ...heard(words) } : anchor);
/** 换锚时原话带过去。 */
export const carry = (from, to) => (from?.said === undefined ? to : { ...to, said: from.said, ...(from.saidMore === undefined ? {} : { saidMore: from.saidMore }) });
/**
 * 文档的锚换锚：原话之外，另把当初说的时候紧挨着的字带过去（home，两边各 SIDE 个），改写过几回再恢复那一版，才认得回原处（returned）。
 * `text` 是 `to` 说的那份文字。别处有同样的话的不带（home: null）：这一处删掉以后，剩下的那句前后也可能一字不差。白板的不用这一份。
 */
export function carryLine(from, to, text) {
  const next = carry(from, to);
  if (next.said === undefined || next.saidMore !== undefined) return next;
  const { said, start } = next;
  const end = start + (next.length ?? next.quote.length);
  const elsewhere = allOf(text, said, 2, [start]).some((at) => at + said.length <= start || at >= end);
  // 没记过、锚又已经不是原话的（从前改写过的批注）：当初挨着什么不知道了。
  const first = from.home === undefined && from.quote === said && !from.twins ? { prefix: slice(from.prefix, from.prefix.length - SIDE, from.prefix.length), suffix: slice(from.suffix, 0, SIDE) } : null;
  return { ...next, home: elsewhere ? null : (from.home ?? first) };
}
/** 换行写成 \n；两个字中间切开、末尾只剩半个 \r 的也去掉。 */
const bareEnds = (text) => text.replace(/\r(?=\n|$)/g, '');
/** 现在指着的是 `words`：和当初说的不一样时回答原话（超长的只有开头），一样、或没记过原话回答 null。从前长原话的指纹是照 \r\n 算的，把 `words` 也写成那样再比。 */
export function saidBefore(anchor, words) {
  if (anchor?.said === undefined) return null;
  const same = (text) => {
    const now = heard(text);
    return bareEnds(now.said) === bareEnds(anchor.said) && now.saidMore === anchor.saidMore;
  };
  return same(words) || (anchor.saidMore !== undefined && same(unix(words).replaceAll('\n', '\r\n'))) ? null : anchor.said;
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
/** 两边各有几分像。锚的前文不满 CONTEXT（它挨着开头），这一处也正好从开头对起，就是整段对上，不因为短就输给别处；后文一样。 */
function likeness(text, anchor, span) {
  const [before, after] = sides(text, anchor, span);
  return [
    before === anchor.prefix.length && before === span.start ? CONTEXT : before,
    after === anchor.suffix.length && span.end + after === text.length ? CONTEXT : after,
  ];
}
const around = (text, anchor, span) => {
  const [before, after] = likeness(text, anchor, span);
  return before + after;
};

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
function exactSpans(text, anchor, hint = null) {
  const found = allOf(text, anchor.quote, SPANS, hint ? [anchor.start, hint.start] : [anchor.start]);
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

// `hint`：照改动换算过来的位置（引文原样还在那里时才有用）。一大片改动里重复的句子容易对错行，所以也看看别处；
// 别处的要两边都对得上几个字、加起来又明显比它更像（多 CLEAR 个字），才算对错了行。
// `lines`：见 locateLine。
function exact(text, anchor, hint = null, { lines = false } = {}) {
  const kept = hint && text.startsWith(anchor.quote, hint.start) && hint.end - hint.start === (anchor.length ?? anchor.quote.length) ? hint : null;
  const sure = kept && likeness(text, anchor, kept);
  if (sure && Math.min(...sure) >= SIDE) return { ...kept, how: 'exact' };
  const clearer = (span) => Math.min(...likeness(text, anchor, span)) >= 4 && around(text, anchor, span) >= sure[0] + sure[1] + CLEAR;
  const spans = exactSpans(text, anchor, hint).map((span) => ({ ...span, score: around(text, anchor, span) }));
  if (spans.length === 0) return null;
  const isKept = (span) => kept !== null && span.start === kept.start;
  let candidates = spans.filter((span) => isKept(span) || (kept ? clearer(span) : agrees(text, anchor, span)));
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
      return isKept(span) || whole || (enough && itself && Math.max(before, after) >= SIDE);
    });
  }
  if (candidates.length === 0) return null;
  const best = Math.max(...candidates.map((span) => span.score));
  // 前后文一样好（重复的段落）：取离原来位置最近的。
  const from = kept?.start ?? anchor.start;
  const pick = candidates.filter((span) => span.score === best).reduce((a, b) => (Math.abs(b.start - from) < Math.abs(a.start - from) ? b : a));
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

// 认回「改掉了」的那几个字：原样在，而且紧挨着的字和记的前后文一字不差（前后文是空的就得顶着开头、末尾）。
// 记的引文可能已经跟过一次改写，撤销回到最初时认原话。
function back(text, anchor) {
  const fits = ({ start, end }) => {
    const [before, after] = [text.slice(0, start), text.slice(end)];
    return (anchor.prefix === '' ? before === '' : before.endsWith(anchor.prefix)) && (anchor.suffix === '' ? after === '' : after.startsWith(anchor.suffix));
  };
  const nearest = (spans) => spans.filter(fits).reduce((best, span) => (best === null || Math.abs(span.start - anchor.start) < Math.abs(best.start - anchor.start) ? span : best), null);
  const found = nearest(exactSpans(text, anchor)) ?? (anchor.said !== undefined && anchor.saidMore === undefined ? nearest(exactSpans(text, { quote: anchor.said, start: anchor.start })) : null);
  return found && { start: found.start, end: found.end, how: 'exact' };
}

// 当初说的原话又回到了原处（改写过，又恢复了那一版）：原话和当初紧挨着的字都一字不差，而且只有这一处，才认。
function returned(text, { said, home, start }) {
  if (!home || said === undefined) return null;
  const spans = allOf(text, said, SPANS, [start]).filter((at) => at >= home.prefix.length && text.startsWith(home.prefix, at - home.prefix.length) && text.startsWith(home.suffix, at + said.length));
  return spans.length === 1 ? { start: spans[0], end: spans[0] + said.length, how: 'exact' } : null;
}

/** 回答 { start, end, how: exact | context | fuzzy }；定不了回答 null。`hint`：知道改了哪几处时，照改动换算过来的 { start, end }。 */
export function locate(text, anchor, hint = null, how = {}) {
  if (!isAnchor(anchor)) return null;
  if (anchor.lost) return back(text, anchor);
  return exact(text, anchor, hint, how) ?? between(text, anchor) ?? fuzzy(text, anchor) ?? ends(text, anchor);
}

/** 文档的锚照 \n 记。从前模块在 Windows 换行的文件里记下的带着 \r（前后文切在两个字中间的只剩半个），去掉再认。 */
export function plain(anchor) {
  if (!`${anchor.prefix}${anchor.quote}${anchor.tail ?? ''}${anchor.suffix}${anchor.said ?? ''}`.includes('\r')) return anchor;
  return { ...anchor, ...Object.fromEntries(['quote', 'tail', 'prefix', 'suffix', 'said'].filter((key) => anchor[key] !== undefined).map((key) => [key, bareEnds(anchor[key])])) };
}

/**
 * 账上的锚换成照 \n 记的，交给 locateLine、follow 用。`source` 是文件的原文。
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
  if (!older && (locateLine(text, anchor)?.how ?? 'fuzzy') !== 'fuzzy') return anchor;
  const found = exact(source, record, null, { lines: true });
  if (!found) return anchor;
  const at = unixAt(source);
  const [start, end] = [at(found.start), at(found.end)];
  const made = makeAnchor(text, start, end);
  if (record.said === undefined) return made;
  return saidBefore(record, source.slice(found.start, found.end)) === null ? saying(made, text.slice(start, end)) : carryLine(anchor, made, text);
}

/**
 * 一行一行的文字（文档）用这一份，回答同 locate，另有几处不同，都是怕认到删掉的那一行的隔壁，或者认不回原处：
 * - 建的时候别处就有同样的话、现在少了一处：剩下的还要它自己那一行认得出才认；
 * - 现在的引文认不准了、当初说的那句又回到了原处：认回原句（returned）；
 * - 在表格里，那一行已经不叫原来的名字（可能是照着抄出来的另一行，也可能只是改了名）：算凭相近的字猜的（fuzzy）。
 */
export function locateLine(text, record, hint = null) {
  if (!isAnchor(record)) return null;
  const anchor = plain(record);
  const found = named(text, anchor, locate(text, anchor, hint, { lines: true }));
  const sure = found !== null && found.how !== 'fuzzy';
  const back = returned(text, anchor);
  return back && (!sure || (back.start <= found.start && back.end >= found.end)) ? back : found;
}
function named(text, anchor, found) {
  if (!found || found.how === 'fuzzy') return found;
  // 前文没够到这一行的开头，就不知道这一行叫什么。start 和前文是同一刻记的，正文后来怎么变都比得准。
  if (!anchor.prefix.includes('\n') && anchor.prefix.length < anchor.start) return found;
  const { row, at } = rowAt(text, found);
  const name = rowName(anchor.prefix.slice(anchor.prefix.lastIndexOf('\n') + 1));
  return name !== '' && name !== rowName(row.slice(0, at)) ? { ...found, how: 'fuzzy' } : found;
}

/** 只认引文原样还在、或前后文夹着的那一处，不做模糊匹配（长引文找一遍要几十毫秒）。别的同 locate。 */
export const locateKept = (text, anchor) => (isAnchor(anchor) ? exact(text, anchor) ?? between(text, anchor) : null);

const MOST = 50; // 最多比这么多种不一样的行（长引文每比一种都不便宜，视图里也在算）；还有没比到的就当说不准
const ROW = 128; // 比两行像不像时，引文前后最多各看这么多字。比前后文长：只截几十个字，中间删掉几个字窗口就错开半句
/** 引文所在的那一行（引文跨几行的，从第一行开头到最后一行末尾）。 */
const rowAt = (text, { start, end }) => {
  const from = start > 0 ? text.lastIndexOf('\n', start - 1) + 1 : 0; // 起点给负数会被当成 0：引文自己开头的换行不是上一行的
  const to = text.indexOf('\n', Math.max(start, end - 1));
  return { row: text.slice(from, to < 0 ? text.length : to), at: start - from };
};
/** 和 `row` 一字不差的整行里、同一个位置上的引文起点，一处不漏：按「第几处」认，少数一处就认错。 */
function sameRows(text, { row, at }) {
  const found = [];
  for (let from = 0; from >= 0;) {
    const to = from + row.length;
    if (text.startsWith(row, from) && (to === text.length || text[to] === '\n')) found.push(from + at);
    const next = text.indexOf('\n', from);
    from = next < 0 ? -1 : next + 1;
  }
  return found;
}
const nearby = ({ row, at }, length) => row.slice(Math.max(0, at - ROW), at + length + ROW);

// 这次新写出来的另一行里有同样的话，而且那一行和原来那一行至少一样像。比不完的也算有：说不准。
function rivalled(before, after, quote, now, old, mine) {
  const known = new Set(before.split('\n'));
  const target = nearby(old, quote.length);
  const compared = new Set();
  const single = !quote.includes('\n'); // 单行引文：同一行里的几处只切一次
  let [from, to, written] = [0, -1, false];
  // 换算到的那一行里的另几处不算对手：说不准的是「哪一行」，一行里的先后照改动换算。
  const here = rowAt(after, now);
  const mineFrom = now.start - here.at;
  for (let start = after.indexOf(quote); start >= 0; start = after.indexOf(quote, start + 1)) {
    if (!single || start > to) {
      const { row, at } = rowAt(after, { start, end: start + quote.length });
      [from, to] = [start - at, start - at + row.length];
      written = !row.split('\n').every((line) => known.has(line));
    }
    if (!written || (start >= mineFrom && start < mineFrom + here.row.length)) continue;
    const near = nearby({ row: after.slice(from, to), at: start - from }, quote.length);
    if (compared.has(near)) continue;
    if (compared.size >= MOST || similarity(near, target) >= mine) return true;
    compared.add(near);
  }
  return false;
}

/**
 * 比两份文字换算出来的位置有没有对错行（整份重写、恢复旧版时，好几行一起变，重复的句子会对到别的行上）。
 * `was` 是引文在 `before` 里的位置，`now` 是换算到 `after` 里的；那一行变了才看：
 * 原来那一行一字不差还在，就是那里；这次新写出来的另一行里有同样的话，而且那一行更像（或一样像）原来的，说不准是哪处，回答 null。
 * 引文自己被改写掉了也这样看：换算到的可能是不相干的另一行。
 */
export function realign(before, after, was, now) {
  const quote = before.slice(was.start, was.end);
  const [old, here] = [rowAt(before, was), rowAt(after, now)];
  if (old.row === here.row && old.at === here.at) return now;
  const first = after.indexOf(quote);
  if (first < 0 || (first === now.start && after.indexOf(quote, first + 1) < 0)) return now;
  const kin = sameRows(before, old);
  const kept = sameRows(after, old).filter((start) => start !== now.start);
  const index = kin.indexOf(was.start);
  // 引文末尾带着换行的，那一行到了全文最后就没有这个换行了。
  if (index >= 0 && kept.length === kin.length) return { start: kept[index], end: Math.min(after.length, kept[index] + quote.length) };
  const mine = similarity(nearby(here, quote.length), nearby(old, quote.length));
  return rivalled(before, after, quote, now, old, mine) ? null : now;
}

/** 改动段有没有碰到这一段（插在里面也算，紧挨着不算）。 */
export const touches = (hunks, { start, end }) => hunks.some((hunk) => (hunk.oldStart === hunk.oldEnd ? hunk.oldStart > start && hunk.oldStart < end : hunk.oldStart < end && hunk.oldEnd > start));

// 只照改动段换算：`found` 在新文字的哪里。整段没了、可原样挪到了别处的认过去；定不了回答 null。`how`：同 exact。
// `here`：`found` 这一段在旧文字上的锚，手上已经有的给进来，省得整篇再数一遍。
function carried(anchor, before, after, hunks, found, how = {}, here = null) {
  const [start, end] = [mapStart(hunks, found.start), mapEnd(hunks, found.end)];
  // 只剩下空白也是没了：不把批注挂在一个空行上。
  if (end <= start || (after.slice(start, end).trim() === '' && before.slice(found.start, found.end).trim() !== '')) return exact(after, anchor, null, how);
  // 引文原样还在（可能对错了行）；或者原处换成了别的字，而那一行整个挪走了：看看前后文认得出的那处。
  return exact(after, here ?? makeAnchor(before, found.start, found.end), { start, end }, how) ?? { start, end };
}
const placed = (anchor, after, at) => {
  const span = wholeSpan(after, at.start, at.end);
  return { anchor: carryLine(anchor, makeAnchor(after, span.start, span.end), after), ...span };
};

/** 旧文字里的一段在改动之后是哪一段；删掉了回答 null（和 {@link follow} 是同一个判断，编辑器里跟着走时用）。 */
export function trace(before, after, was, hunks = textHunks(before, after), pieces = undefined) {
  const anchor = makeAnchor(before, was.start, was.end);
  return fate(before, after, was, carried(anchor, before, after, hunks, was, { lines: true }, anchor), pieces, hunks);
}

/**
 * 从 `before` 改成 `after`（`hunks` 不给就现算）之后这个锚在哪：回答 { anchor（按新文字重建的）, start, end }；
 * 改之前就定不了位、或引文删掉了（也没有挪到别处）回答 null。用于知道「就是这次改动」时（自己的批注、没被碰到的批注）。
 * 改写了的跟到新的字上，删掉的就是没了：不跟到旁边那一行这次添的字上，也不认到隔壁一样的话上（fate.mjs）。
 * `pieces`：改的人明确指出换的是哪几处（助手的 edits），一片里几行都变了时靠它分清哪句改成了哪句。
 */
export function follow(anchor, before, after, hunks = textHunks(before, after), pieces = undefined) {
  const found = locateLine(before, anchor);
  // 改写过的又写回了当初说的那句：就是它，不看原处这次换成了什么。
  const back = found && anchor.home && anchor.quote !== anchor.said && locateLine(after, anchor);
  if (back && back.how !== 'fuzzy' && after.slice(back.start, back.end) === anchor.said) return placed(anchor, after, back);
  const at = found && fate(before, after, found, carried(anchor, before, after, hunks, found, { lines: true }), pieces, hunks);
  return at && placed(anchor, after, at);
}

/**
 * 这一版改动之后，这个锚该记成什么样。`before`、`after` 是它指着的那段文字改前改后的样子（这段文字没有了是 null）。
 * 回答新的锚（挪了、记下改掉了、认回来了）；账上不用动回答 null。只给白板用（文档的锚不记「改掉了」，删没删看 follow）。`own`：正在处理这条批注的人自己改的，照改动跟，不过 realign。
 */
export function step(anchor, before, after, { own = false } = {}) {
  // 整段没了（行、列、元素删了）不记：撤销回来照原样认。
  if (!isAnchor(anchor) || after === null || before === after) return null;
  const at = (span) => carry(anchor, makeAnchor(after, span.start, span.end));
  if (anchor.lost) {
    const found = locate(after, anchor);
    return found && at(found);
  }
  const lost = { ...anchor, lost: true };
  if (before === null) return locate(after, anchor) ? null : lost; // 删掉的又回来了
  // 账上的锚已经是这一版的（重启补写时同一版会走两遍）：和改后的字严丝合缝、和改前的不合，不再挪一次。
  if (!fits(before, anchor) && fits(after, anchor)) return null;
  const was = locate(before, anchor);
  if (!was) return locate(after, anchor) ? null : lost;
  // 白板上一格、一张便利贴就是全部的字，不分行认：只照改动段换算。
  const to = carried(anchor, before, after, textHunks(before, after), was);
  const now = to && (own ? to : realign(before, after, was, to));
  if (!now) return lost;
  const next = at(now);
  // 只是位置提示变了（前面插了几个字）不写：引文和前后文还认得出。
  return ['quote', 'tail', 'prefix', 'suffix'].every((key) => next[key] === anchor[key]) ? null : next;
}
