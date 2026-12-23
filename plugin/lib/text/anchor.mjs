// 文字片段的锚：引文 + 前后文 + 位置提示。纯函数，视图里也能用。
//
// 锚：{ quote, prefix, suffix, start }；引文很长时不整段存：quote 是开头一截，另带 tail（结尾一截）和 length。
// 存进批注线程的 location.text（location 整个的 JSON 不超过 4096 字，见 comments.mjs）。
//
// 重新定位（locate）：先精确，再看前后文，再模糊；拿不准就回答 null（脱锚），原引文留着，不猜。
// 跟着改动移动（follow）：知道改了哪些段（diff.mjs 的 hunks）时直接换算位置，改写掉的引文跟到新文字上。
import { mapEnd, mapStart, textHunks } from './diff.mjs';
import { distance, fuzzyFind, wholeSpan } from './fuzzy.mjs';

export const CONTEXT = 32;
const QUOTE = 1200; // 引文超过它只存两头
const HALF = 500;
const MAX_JSON = 3600; // 给 location 里别的东西留余地
const DISTINCT = 12; // 引文不短于它、且只出现一次时，前后文全变了也认（整段被挪走）
const SIDE = 16; // 只有一边的前后文对得上时，至少这么长才算数

const slice = (text, start, end) => {
  const from = Math.max(0, start);
  const to = Math.min(text.length, end);
  // 前后文宁可少一个字，也不能带半个代理对。
  const head = text.charCodeAt(from);
  const tail = text.charCodeAt(to);
  return text.slice(head >= 0xdc00 && head <= 0xdfff ? from + 1 : from, tail >= 0xdc00 && tail <= 0xdfff ? to - 1 : to);
};

export function makeAnchor(text, start, end) {
  if (!(start >= 0 && end > start && end <= text.length)) throw new RangeError(`锚的范围不对：${start}–${end}`);
  ({ start, end } = wholeSpan(text, start, end));
  const around = { prefix: slice(text, start - CONTEXT, start), suffix: slice(text, end, end + CONTEXT), start };
  const length = end - start;
  for (let half = HALF; ; half = Math.floor(half / 2)) {
    const anchor = length <= QUOTE && half === HALF
      ? { quote: text.slice(start, end), ...around }
      : { quote: slice(text, start, start + Math.min(half, length)), tail: slice(text, end - Math.min(half, length), end), length, ...around };
    if (JSON.stringify(anchor).length <= MAX_JSON || half <= 16) return anchor;
  }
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
/** 一段前后的文字和锚记的前后文对得上多少个字。 */
const around = (text, anchor, start, end) => sameEnd(text.slice(Math.max(0, start - CONTEXT), start), anchor.prefix) + sameStart(text.slice(end, end + CONTEXT), anchor.suffix);

function allOf(text, needle, limit = 500) {
  const found = [];
  for (let at = text.indexOf(needle); at >= 0 && found.length < limit; at = text.indexOf(needle, at + 1)) found.push(at);
  return found;
}

// 引文原样还在的地方。长引文：开头找到之后，结尾要在差不多 length 处。
function exactSpans(text, anchor) {
  if (anchor.tail === undefined) return allOf(text, anchor.quote).map((start) => ({ start, end: start + anchor.quote.length }));
  return allOf(text, anchor.quote).flatMap((start) => {
    const end = start + anchor.length;
    return text.slice(end - anchor.tail.length, end) === anchor.tail ? [{ start, end }] : [];
  });
}

// 这一处前后两边都还认得（各对上至少两个字），或有一边对上很长一截。只有一边碰巧对上不算：
// 引文删掉之后，隔壁那一行往往有同样的字、同样的后文。
function agrees(text, anchor, { start, end }) {
  const before = sameEnd(text.slice(Math.max(0, start - CONTEXT), start), anchor.prefix);
  const after = sameStart(text.slice(end, end + CONTEXT), anchor.suffix);
  return (before >= Math.min(2, anchor.prefix.length) && after >= Math.min(2, anchor.suffix.length)) || before >= SIDE || after >= SIDE;
}

function exact(text, anchor) {
  const spans = exactSpans(text, anchor).map((span) => ({ ...span, score: around(text, anchor, span.start, span.end) }));
  if (spans.length === 0) return null;
  let candidates = spans.filter((span) => agrees(text, anchor, span));
  // 长引文只出现一次：整段挪到了别处，前后文全变了也是它。
  if (candidates.length === 0 && spans.length === 1 && (anchor.length ?? anchor.quote.length) >= DISTINCT) candidates = spans;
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
    .map((span) => ({ ...span, score: around(text, anchor, span.start, span.end) }))
    .filter((span) => span.score >= 8 || (quote.length >= 24 && span.distance <= quote.length * 0.15))
    .sort((a, b) => b.score - a.score || a.distance - b.distance);
  const [best, second] = spans;
  if (!best || (second && second.score === best.score && second.distance - best.distance < 2)) return null;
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

/** 回答 { start, end, how: exact | context | fuzzy }；定不了回答 null。 */
export function locate(text, anchor) {
  if (!isAnchor(anchor)) return null;
  return exact(text, anchor) ?? between(text, anchor) ?? fuzzy(text, anchor) ?? ends(text, anchor);
}

/** 改动段有没有碰到这一段（插在里面也算，紧挨着不算）。 */
export const touches = (hunks, { start, end }) => hunks.some((hunk) => (hunk.oldStart === hunk.oldEnd ? hunk.oldStart > start && hunk.oldStart < end : hunk.oldStart < end && hunk.oldEnd > start));

/**
 * 从 `before` 改成 `after`（`hunks` 不给就现算）之后这个锚在哪：回答 { anchor（按新文字重建的）, start, end }；
 * 改之前就定不了位、或引文被删得什么都不剩（也没有原样挪到别处）回答 null。用于知道「就是这次改动」时（自己的批注、没被碰到的批注）。
 */
export function follow(anchor, before, after, hunks = textHunks(before, after)) {
  const found = locate(before, anchor);
  if (!found) return null;
  let start = mapStart(hunks, found.start);
  let end = mapEnd(hunks, found.end);
  if (end <= start) {
    const moved = exact(after, anchor);
    if (!moved) return null;
    ({ start, end } = moved);
  }
  const span = wholeSpan(after, start, end);
  return { anchor: makeAnchor(after, span.start, span.end), ...span };
}
