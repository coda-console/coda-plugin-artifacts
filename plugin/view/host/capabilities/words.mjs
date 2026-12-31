// 指着一段字的算法，编辑器用的那一层（runtime/src/capabilities.ts 的 TextTools）：比两份文字、锚的建立、平移、定位。
// 编辑器的源码在 vendor/，引不到 lib/，从这里交给它。文档经 text-comments.mjs 拿，白板只引这一份（不带文档批注那一层）。
import { carry, fits, isAnchor, makeAnchor, nearest, originalOf, saidBefore, saying } from '../../../lib/text/anchor.mjs';
import { compareLines } from '../../../lib/text/compare.mjs';
import { mapEnd, mapStart, textHunks } from '../../../lib/text/diff.mjs';
import { changeOf, placeOf, slide } from '../../../lib/text/drift.mjs';

/** 交给编辑器的锚字符串拆回对象；认不出的是 null。 */
export const read = (anchor) => {
  try {
    const value = JSON.parse(anchor);
    return isAnchor(value) ? value : null;
  } catch {
    return null;
  }
};

/** 编辑器用的算法（runtime/src/capabilities.ts 的 TextTools）。锚在这里都是上面说的那个字符串。 */
export const textTools = Object.freeze({
  hunks: textHunks,
  compare: compareLines,
  /** 旧文字里的一段到了新文字的哪里；整段没了回答 null。 */
  follow({ from, to }, hunks) {
    const [start, end] = [mapStart(hunks, from), mapEnd(hunks, to)];
    return end > start ? { from: start, to: end } : null;
  },
  /** 批注指着的一段照改动平移，和模块同一个函数；没了（只剩标点空白也算）回答 null。`hunks` 不给就比两份文字。 */
  slide(before, after, { from, to }, hunks) {
    const at = slide(before, after, { start: from, end: to }, hunks);
    return at && { from: at.start, to: at.end };
  },
  /** 换了哪几处，和模块同一个算法；{@link slide} 用。人打字时编辑器自己知道，不用问。 */
  pieces: (before, after) => changeOf(before, after).split().segs,
  /**
   * 给一段字建锚。不给 `prior` 是新说的，记下这几个字。`prior` 是同一条换锚时原来的那个：原话带过去，它没记过就把它引的字记成原话。
   * 太长、只记了两头的引文，要 `was`（它指着的全文）才记得下来。和模块同一个函数（lib/text/anchor.mjs 的 carry）。
   */
  anchor(text, { from, to }, prior, was) {
    const made = makeAnchor(text, from, to);
    return JSON.stringify(prior === undefined ? saying(made, text.slice(from, to)) : carry(read(prior), made, was));
  },
  /** 锚在这份文字的哪里：{ from, to, sure }；`sure` 为 false 是推的、猜的。没了、定不了回答 null。 */
  locate(text, anchor) {
    const value = read(anchor);
    const at = value && placeOf(text, value);
    return at ? { from: at.start, to: at.end, sure: !at.soft && at.how !== 'fuzzy' } : null;
  },
  /** 锚记的那个位置正好就是那几个字（两边紧挨着的也一字不差）；不是回答 null。一样的话不止一份时，模块说的是哪一份就是哪一份。 */
  here(text, anchor) {
    const value = read(anchor);
    return value && !value.lost && fits(text, value) ? { from: value.start, to: value.start + (value.length ?? value.quote.length) } : null;
  },
  /** 引文和两边紧挨着的字都一字不差的那一处；不止一处取离 `from`（不给就是锚记的位置）最近的，没有、模块说没了的回答 null。 */
  near(text, anchor, from) {
    const value = read(anchor);
    const at = value && !value.lost ? nearest(text, value, from) : null;
    return at && { from: at.start, to: at.end };
  },
  /**
   * 账照的正好是这份字就听账的，不然自己平移。`at`：这几个字在这份字里照上回的位置和改动平移到了哪，没有是 null；
   * 照引文和前后文认得出的那一处（离 `from` 最近，不给照 `at`）盖过它。`told`：这份字就是账照的那一版。
   * 回答 { at, met }：`met` 是照账、照引文对上了的；false 时 `at` 就是平移到的（没有是 null）。
   */
  settle(text, anchor, { told = true, at = null, from = at?.from } = {}) {
    const found = (told ? textTools.here(text, anchor) : null) ?? textTools.near(text, anchor, from);
    return { at: found ?? at, met: found !== null };
  },
  /** 模块怎么说这几个字：在（sure）、说不准（maybe）、没了（gone）。 */
  standing(anchor) {
    const value = read(anchor);
    return value?.lost ? 'gone' : value?.at?.soft ? 'maybe' : 'sure';
  },
  /** 锚记着的原话；太长的只有开头一截。 */
  quote: (anchor) => read(anchor)?.quote ?? '',
  /** 现在指着的字是 `words`（认不出给 null）：卡片上要写「原来说的是」时回答原话，不用写回答 null。 */
  said(anchor, words) {
    const value = read(anchor);
    if (words === null) return value && originalOf(value);
    return saidBefore(value, words);
  },
});
