// 两份文字并成一列给人看：没变的行、旧的行、新的行，旧新两边改了的词各在哪。纯函数，视图里用（版本对比）。
import { bare, diff, lines, offsets, tokenDiff, tokens } from './diff.mjs';

/** 一段换掉的话里，剩下没变的字不到这么多时，不再标是哪几个词：整段都是新写的，标出来只剩碎块。 */
const KEPT = 0.3;
/** 一段两边合起来超过这么多字，不再逐词比。 */
const WORDS = 20_000;

/** 一段连着的字里改了的几截 [from, to)，拆到各行上：回答每一行自己的 [[from, to], …]（行内的下标，不含换行符）。 */
function perLine(rows, spans) {
  const out = rows.map(() => []);
  let start = 0;
  let n = 0;
  rows.forEach((row, index) => {
    const end = start + row.length;
    const size = bare(row).length;
    while (n < spans.length && spans[n][1] <= start) n += 1;
    for (let k = n; k < spans.length && spans[k][0] < end; k += 1) {
      const from = Math.max(0, spans[k][0] - start);
      const to = Math.min(size, spans[k][1] - start);
      if (to > from) out[index].push([from, to]);
    }
    start = end;
  });
  return out;
}

function words(removed, added) {
  const [old, now] = [removed.join(''), added.join('')];
  if (removed.length === 0 || added.length === 0 || old.length + now.length > WORDS) return null;
  const [a, b] = [tokens(old), tokens(now)];
  const [starts, ends] = [offsets(a), offsets(b)];
  const hunks = tokenDiff(a, b);
  const changed = hunks.reduce((sum, hunk) => sum + starts[hunk.ae] - starts[hunk.as] + ends[hunk.be] - ends[hunk.bs], 0);
  if (1 - changed / (old.length + now.length) < KEPT) return null;
  return {
    old: perLine(removed, hunks.map((hunk) => [starts[hunk.as], starts[hunk.ae]])),
    now: perLine(added, hunks.map((hunk) => [ends[hunk.bs], ends[hunk.be]])),
  };
}

/** 回答 [{ kind: 'same' | 'old' | 'new', text（不带换行符）, marks?: [[from, to], …] }]：没有 marks 就是整行都换了。只有换行符不同的行算没变。 */
export function compareLines(before, after) {
  const [a, b] = [lines(before), lines(after)];
  const out = [];
  let at = 0;
  const same = (to) => {
    for (; at < to; at += 1) out.push({ kind: 'same', text: bare(a[at]) });
  };
  for (const hunk of diff(a.map(bare), b.map(bare))) {
    same(hunk.as);
    const removed = a.slice(hunk.as, hunk.ae);
    const added = b.slice(hunk.bs, hunk.be);
    const marks = words(removed, added);
    removed.forEach((row, n) => out.push({ kind: 'old', text: bare(row), ...(marks ? { marks: marks.old[n] } : {}) }));
    added.forEach((row, n) => out.push({ kind: 'new', text: bare(row), ...(marks ? { marks: marks.now[n] } : {}) }));
    at = hunk.ae;
  }
  same(a.length);
  return out;
}
