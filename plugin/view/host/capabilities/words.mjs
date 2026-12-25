// 指着一段字的算法，编辑器用的那一层（runtime/src/capabilities.ts 的 TextTools）：比两份文字、锚的建立、跟着走、定位。
// 编辑器的源码在 vendor/，引不到 lib/，从这里交给它。文档经 text-comments.mjs 拿，白板只引这一份（不带文档批注那一层）。
import { carry, fits, isAnchor, locate, makeAnchor, realign, saidBefore, saying, step, trace } from '../../../lib/text/anchor.mjs';
import { compareLines } from '../../../lib/text/compare.mjs';
import { mapEnd, mapStart, textHunks } from '../../../lib/text/diff.mjs';

/** 交给编辑器的锚字符串拆回对象；认不出的是 null。 */
export const read = (anchor) => {
  try {
    const value = JSON.parse(anchor);
    return isAnchor(value) ? value : null;
  } catch {
    return null;
  }
};

/** 锚在这份文字的哪里；`by` 是 anchor.mjs 的 locate 或 locateLine。 */
export function found(text, anchor, hint, by) {
  const value = read(anchor);
  const at = value && by(text, value, hint && { start: hint.from, end: hint.to });
  return at ? { from: at.start, to: at.end, sure: at.how !== 'fuzzy' } : null;
}

/** 编辑器用的算法（runtime/src/capabilities.ts 的 TextTools）。锚在这里都是上面说的那个字符串。 */
export const textTools = Object.freeze({
  hunks: textHunks,
  compare: compareLines,
  /** 旧文字里的一段到了新文字的哪里；整段没了回答 null。 */
  follow({ from, to }, hunks) {
    const [start, end] = [mapStart(hunks, from), mapEnd(hunks, to)];
    return end > start ? { from: start, to: end } : null;
  },
  /** 给一段字建锚。`prior`：同一条换锚时原来的那个，当初说的原话带过去（从前没记的不补）；不给就是新说的，记下这几个字。 */
  anchor(text, { from, to }, prior) {
    const made = makeAnchor(text, from, to);
    return JSON.stringify(prior === undefined ? saying(made, text.slice(from, to)) : carry(read(prior), made));
  },
  /** 锚在这份文字的哪里：{ from, to, sure }；`sure` 为 false 是凭相近的字猜的。定不了回答 null。`hint` 是照改动换算过来的位置。 */
  locate(text, anchor, hint = null) {
    return found(text, anchor, hint, locate);
  },
  /** 旧文字里的一段在改动之后是哪一段；删掉了回答 null，不跟到旁边那一行添的字、隔壁一样的话上。`byHand`：`hunks` 就是人动手换的那几处。 */
  trace(before, after, { from, to }, hunks, byHand) {
    const at = trace(before, after, { start: from, end: to }, hunks, byHand ? hunks : undefined);
    return at && { from: at.start, to: at.end };
  },
  /** 比两份文字换算出来的位置有没有对错行：回答对的位置，说不准回答 null。 */
  realign(before, after, was, now) {
    const found = realign(before, after, { start: was.from, end: was.to }, { start: now.from, end: now.to });
    return found && { from: found.start, to: found.end };
  },
  /** 指着的那段文字从 `before` 改成了 `after`：这个锚往后该记成什么样（挪了、记下改掉了）；照原样就回答 null。和模块落版时同一步。 */
  step(anchor, before, after) {
    const next = step(read(anchor), before, after);
    return next && JSON.stringify(next);
  },
  /** 从 `from` 起正是锚记的那段，两边紧挨着的字也一字不差。 */
  fits(text, anchor, from) {
    const value = read(anchor);
    return value !== null && fits(text, value, from);
  },
  /** 锚记着的原话；太长的只有开头一截。 */
  quote: (anchor) => read(anchor)?.quote ?? '',
  /** 现在指着的字是 `words`（认不出给 null）：卡片上要写「原来说的是」时回答原话，不用写回答 null。 */
  said(anchor, words) {
    const value = read(anchor);
    if (words === null) return value?.said ?? null;
    return saidBefore(value, words);
  },
});
