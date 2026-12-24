// 两份文字之间的差异写成「旧文字的哪一段换成什么」：[[start, end, insert], ...]，下标是旧文字的，从前到后、互不重叠。
// 版本记录按它把文本存成和上一版的差异（blobs.mjs），文本格式的 diffText 成员用它。
import { diff, lines } from './diff.mjs';

/** 去掉两头相同的部分之后还剩这么长（字符）以内，直接当一段换掉，不再按行比。 */
const ONE_PIECE = 4096;

// [start, end) 换成 next 的 [from, to)：两头相同的字符不记。
function trimmed(base, next, start, end, from, to) {
  while (start < end && from < to && base.charCodeAt(start) === next.charCodeAt(from)) {
    start += 1;
    from += 1;
  }
  while (start < end && from < to && base.charCodeAt(end - 1) === next.charCodeAt(to - 1)) {
    end -= 1;
    to -= 1;
  }
  return start === end && from === to ? null : [start, end, next.slice(from, to)];
}

export function splices(base, next) {
  const whole = trimmed(base, next, 0, base.length, 0, next.length);
  if (whole === null) return [];
  const [start, end, insert] = whole;
  // 打字、改一处：一段就是最短的。改了隔得远的几处（两头之间很长）才按行分开。
  if (Math.max(end - start, insert.length) <= ONE_PIECE) return [whole];
  const a = lines(base);
  const b = lines(next);
  const offsets = (parts) => parts.reduce((at, part) => (at.push(at[at.length - 1] + part.length), at), [0]);
  const atA = offsets(a);
  const atB = offsets(b);
  return diff(a, b).map((hunk) => trimmed(base, next, atA[hunk.as], atA[hunk.ae], atB[hunk.bs], atB[hunk.be])).filter(Boolean);
}
