// 锚在网页一处上的批注，和编辑器之间的换算（做法同 text-comments.mjs）：编辑器手里的锚是整个 location 的 JSON，空串是整份网页。
// - 线程的 location 有四种（lib/formats/html.mjs）：{ text, element, view? }、只有 { text }、指着整页里一点的 { whole, view, seen? }、整份的 { whole: true }。
//   前三种都说得出在哪，原样给；只有最后一种是空串。
// - 换锚时别的键（将来别处记上去的）留着，说位置的那几个整套换掉。
// 建锚、认锚的算法在 lib/html/，编辑器的源码在 vendor/、引不到，也从这里一并交出去（pageTools）。
import { anchorFrom, anchorOf, findAnchor, followAnchor, keepAnchor, relationOf, samePlace, targetOf, wholePage } from '../../../lib/html/anchor.mjs';
import { nearest } from '../../../lib/text/anchor.mjs';
import { compare, partAt } from '../../../lib/html/compare.mjs';
import { idOf, linesOf, pageOf } from '../../../lib/html/page.mjs';
import { putBack } from '../../../lib/html/put-back.mjs';
import { labelOf } from '../../../lib/html/say.mjs';
import { wordsIn } from '../../../lib/html/words.mjs';
import { placedComments } from './text-comments.mjs';

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const placed = (location) => isObject(location) && (isObject(location.text) || isObject(location.view));
const PLACE = ['text', 'element', 'whole', 'view', 'seen'];

/** 编辑器手里的锚 → location；空串、认不出的是 null。 */
export function readPlace(anchor) {
  try {
    const value = JSON.parse(anchor);
    return placed(value) ? value : null;
  } catch {
    return null;
  }
}

/** 包一层 comments 能力（comments.mjs 的 capability）。 */
export const pageComments = (comments) => placedComments(comments, {
  shown: (location) => (placed(location) ? JSON.stringify(Object.fromEntries(PLACE.filter((key) => location[key] !== undefined).map((key) => [key, location[key]]))) : ''),
  stored: (anchor, location = {}) => ({ ...Object.fromEntries(Object.entries(location).filter(([key]) => !PLACE.includes(key))), ...(readPlace(anchor) ?? { whole: true }) }),
});

/** 编辑器用的算法（runtime/src/capabilities.ts 的 PageTools）。锚在这里都是上面说的那个字符串。 */
export const pageTools = Object.freeze({
  /** 框里的手指中的一处 → 锚；画面上的是旧的一份、对不上了是 null。 */
  anchor(text, at) {
    const location = anchorFrom(text, at);
    return location && JSON.stringify(location);
  },
  /** 在 `at` 里选中的几个字 → 锚；对不上了、源码里说不清是哪几个字是 null。 */
  words(text, at, picked) {
    const part = wordsIn(text, at, picked);
    const location = part && anchorFrom(text, at, part);
    return location && JSON.stringify(location);
  },
  /** 两个锚说的是不是同一处。 */
  same(text, a, b) {
    const [one, two] = [a, b].map(readPlace);
    return a === b || Boolean(one && two && samePlace(text, one, two));
  },
  /** `a` 指的和 `b` 指的在源码里是什么关系（anchor.mjs 的 relationOf）；说不出来是 null。 */
  relation(text, a, b) {
    const [one, two] = [a, b].map(readPlace);
    return one && two ? relationOf(text, one, two) : null;
  },
  /** `anchor` 说的是不是整个网页（anchor.mjs 的 wholePage）；整份的、认不出的锚也是。 */
  wholePage(text, anchor) {
    const location = readPlace(anchor);
    return !location || wholePage(text, location);
  },
  /** 锚 → 画面上的哪一处：{ sure, at }；at 是 null 的说不出来。整份的没有哪一处。 */
  target(text, anchor) {
    const location = readPlace(anchor);
    return location ? targetOf(text, location) : { sure: 'exact', at: null };
  },
  /** 叫这个 id 的（几个都叫时第一个，和浏览器一样）在画面上的哪一处；没有回答 null。 */
  named(text, id) {
    const one = id === '' ? undefined : pageOf(text).elements.find((each) => idOf(each) === id);
    return one ? { n: one.n } : null;
  },
  /** 第 `n` 个元素的锚（停在哪记的是它）；没有这个元素是 null。 */
  mark: (text, n) => (pageOf(text).elements[n] ? JSON.stringify(anchorOf(text, n)) : null),
  /** 画面上的这几样写在源码第几行到第几行：{ from, to }，说不出来是 null。 */
  lines: linesOf,
  /** 看旧版本用的三样，见 lib/html/compare.mjs、put-back.mjs。编号都是旧的那一份里的。 */
  compare,
  partAt,
  putBack,
  /** 叫什么，短的那种。 */
  label: (text, anchor) => {
    const location = readPlace(anchor);
    return location ? labelOf(text, location) : '整页';
  },
  /** 网页从 `before` 改成 `after`，锚跟到哪；没了的记一笔（撤销了还认得回来）。只说得出「可能是这一处」的也跟上，和存下的批注一样（keepAnchor）。 */
  follow(anchor, before, after) {
    const location = readPlace(anchor);
    if (!location?.element) return anchor;
    const { sure, location: next } = followAnchor(location, before, after);
    return JSON.stringify(/exact|likely/.test(sure) ? next : keepAnchor(location, before, after) ?? location);
  },
  /** 存下的批注在网页改了以后，模块那边会把锚换成什么样（lib/formats/html.mjs 的 followAnchor，同一套）；不换的照旧。新的锚到之前先照它画。指着整个元素、说得准的不会换，不用算。
   * `stored`：模块交来的那个。它记的几个字连同前后文还一字不差地在，就是它：不止一份时用离它说的位置最近的，哪一份模块会说。 */
  kept(anchor, before, after, stored = anchor) {
    const told = readPlace(stored);
    const at = told?.element?.part && !told.text.lost ? nearest(after, told.text) : null;
    if (at) return at.start === told.text.start ? stored : JSON.stringify({ ...told, text: { ...told.text, start: at.start } });
    const location = readPlace(anchor);
    const still = !location?.element || (!location.element.part && findAnchor(after, location).sure === 'exact');
    const next = still ? null : keepAnchor(location, before, after);
    return next ? JSON.stringify(next) : anchor;
  },
});
