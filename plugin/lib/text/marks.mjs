// 看效果时改过的地方标在哪：面板把它交给编辑器画（capabilities/tune.mjs → surface.show）。坐标都是效果那份文字的。
import { diff, lines, textHunks } from './diff.mjs';
import { alignedBlocks } from './origin.mjs';

const letters = (line) => line.match(/[\p{L}\p{N}\p{Extended_Pictographic}]/gu) ?? [];
/** 两行连一个一样的字都没有。 */
const unrelated = (old, line) => {
  const has = new Set(letters(old));
  return !letters(line).some((one) => has.has(one));
};
const filled = (list) => list.filter((line) => line.trim() !== '').length;

/** 整行删掉的原文；两头的空行不画。 */
const wholeLines = (list) => list.join('').replace(/^\n+|\n+$/g, '');

/** 占位上最多写这么多个字（按字形数，表情不会切开）。 */
const TITLE_MAX = 16;
/** 删掉的这几行说的是什么：第一行有字的，去掉标记符号。全是符号（分隔线、代码围栏）回空。 */
function titleOf(list) {
  for (const line of list) {
    const words = line
      .trim()
      .replace(/^(?:```|~~~).*$/, '')
      .replace(/^(?:(?:#{1,6}|>|[-*+]|\d{1,9}[.)])(?:\s+|$))+(?:\[[ xX]\]\s*)?/, '')
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\*\*|__|~~|[*`]/g, '')
      .replace(/^\||\|$/g, '')
      .replace(/\s*\|\s*/g, ' ')
      .trim();
    if (!/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(words)) continue;
    const letters = [...new Intl.Segmenter().segment(words)].map((one) => one.segment);
    return letters.length > TITLE_MAX ? `${letters.slice(0, TITLE_MAX).join('')}…` : words;
  }
  return '';
}

/**
 * `before`：现在的字，`after`：效果（都只有 \n）。删掉的两种画法（`deleted`）：
 * `'gap'` 画记号和占位，不写原文；`'struck'` 把原文划掉留在原处（换掉的旧说法也一样）。
 * 回答 {
 *   added: [[from, to]]  换了、多了的字
 *   gaps: [位置]          几行换成了别的几行、比原来少：短线画在这个位置所在那一行的上边；等于全文长度时画在最后一行下边
 *   cuts: [位置]          行里删了字（这一行没有别的改动）：记号画在这个位置
 *   gone: [{ at, lines, title }]  整行、整节删掉了，原处没有换上别的：占位放在 `at` 那一行的上边（等于全文长度时在最后），`lines` 删了几行，`title` 第一行的字
 *   struck: [{ at, text, block }]  划掉的原文：`block` 时自己占几行，否则夹在行里
 *   hunks: [{ as, ae, bs, be }]    按行的改动（摆滚动位置用）
 * }
 */
export function effectMarks(before, after, deleted = 'gap') {
  const added = [];
  const gaps = [];
  const struck = [];
  const cuts = [];
  /** 整行删掉的几段，`first`、`last` 是原文里的行号。 */
  const runs = [];
  const a = lines(before);
  const b = lines(after);
  const starts = [0];
  for (const line of b) starts.push(starts.at(-1) + line.length);
  const keepOld = deleted === 'struck';
  const mark = (from, to) => to > from && added.push([from, to]);
  const seam = (at) => gaps.at(-1) !== at && gaps.push(at);
  const strike = (from, to, at) => {
    const text = wholeLines(a.slice(from, to));
    if (text === '') return false;
    struck.push({ at, text, block: true });
    return true;
  };
  /** 原文第 `from` 行起到 `to` 行（不含）整个没了，新的那份里在 `at`。中间只隔着空行的接成一段。 */
  const drop = (from, to, at) => {
    while (from < to && a[from].trim() === '') from += 1;
    while (to > from && a[to - 1].trim() === '') to -= 1;
    // 占位挨着下面那一段，不夹在上一段和空行中间。
    while (after[at] === '\n') at += 1;
    const before = runs.at(-1);
    if (before && after.slice(before.at, at).trim() === '') before.last = to - 1;
    else runs.push({ at, first: from, last: to - 1 });
  };
  const inline = (at, text) => text !== '' && struck.push({ at, text, block: false });
  /** 一对改成对应关系的行：换掉的那一截从第一处到最后一处连成一段（按字比出来的零碎标记看着花）。 */
  const pair = (i, j) => {
    const [old, line] = [a[i].replace(/\n$/, ''), b[j].replace(/\n$/, '')];
    const start = starts[j];
    const changed = textHunks(old, line);
    if (!changed) {
      if (keepOld) strike(i, i + 1, start);
      mark(start, start + line.length);
    } else if (changed.every((one) => one.newStart === one.newEnd)) {
      // 行里只删了字（删一段里的几句）：新的那份上没有可上底色的地方。
      if (!keepOld) {
        if (line.trim() === '' && old.trim() !== '') drop(i, i + 1, start);
        else for (const one of changed) cuts.push(start + one.newStart);
      } else for (const one of changed) inline(start + one.newStart, old.slice(one.oldStart, one.oldEnd));
    } else {
      if (keepOld) inline(start + changed[0].newStart, old.slice(changed[0].oldStart, changed.at(-1).oldEnd));
      mark(start + changed[0].newStart, start + changed.at(-1).newEnd);
    }
  };
  for (const block of alignedBlocks(a, b)) {
    let i = block.as;
    let j = block.bs;
    // 几行换成了更少的几行时，毫无共同之处的两行不算「这一行改成了那一行」：不然会说成改了一行、删了别的几行。
    const fewer = filled(b.slice(block.bs, block.be)) < filled(a.slice(block.as, block.ae));
    const pairs = block.pairs.map(([pi, pj]) => [block.as + pi, block.bs + pj]).filter(([pi, pj]) => !fewer || !unrelated(a[pi], b[pj]));
    for (const [pi, pj] of [...pairs, [block.ae, block.be]]) {
      // 两个对上的行之间：旧的是删掉的（空行不算），新的是多出来的。
      if (wholeLines(a.slice(i, pi)).trim() !== '') {
        if (keepOld) {
          if (!strike(i, pi, starts[j])) seam(starts[j]);
        } else if (b.slice(j, pj).join('').trim() === '') drop(i, pi, starts[j]);
        else seam(starts[j]);
      }
      for (let k = j; k < pj; k += 1) mark(starts[k], starts[k] + b[k].replace(/\n$/, '').length);
      if (pi < block.ae) pair(pi, pj);
      i = pi + 1;
      j = pj + 1;
    }
  }
  const gone = runs.map(({ at, first, last }) => ({ at, lines: last - first + 1, title: titleOf(a.slice(first, last + 1)) }));
  return { added, gaps, cuts, gone, struck, hunks: diff(a, b) };
}
