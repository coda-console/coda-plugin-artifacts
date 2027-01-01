/**
 * 不看改了哪里，只看两份字就定得下来的几种：`quote` 原来在 `old` 的第 `start` 个字起。
 * 改前改后都只出现一次，打它前一个字起一字没动、或者打头到它后一个字一字没动：还是那几个字 { start }；新文里一个都没有了：{ lost: true }；别的答不出。
 */
export function settledAt(old, now, start, quote) {
  if (old.slice(start, start + quote.length) !== quote) return null;
  if (!now.includes(quote)) return { lost: true };
  const once = [old, now].every((text) => text.indexOf(quote) === text.lastIndexOf(quote));
  if (once && now.endsWith(old.slice(Math.max(0, start - 1)))) return { start: start + now.length - old.length };
  if (once && now.startsWith(old.slice(0, start + quote.length + 1))) return { start };
  return null;
}
