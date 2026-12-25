// 网页里哪几段给助手看时折起来（lib/folds.mjs）：读了也看不懂、改也不会去改里面的。
// - `data:` 地址里的内容（图片、字体），1000 字起；没带 `data:` 的一长串 base64（脚本里存着的），4000 字起；
// - 一整块脚本或样式，20 万字起：贴进来的脚本库。自己写的脚本到不了这么长；到了的，用 from、to 读里面的行照样给原文。
import { pageOf } from './page.mjs';

// 正则只找开头，后面按下标走到头：让正则一口气吃几 MB 的一串会把栈压爆。没带 data: 的那种先认 64 个字，后视保证一串只从头认一次。
const STARTS = /data:[\w.+/-]{1,80}(?:;[\w=.-]{1,40})*,|(?<![A-Za-z0-9+/=])[A-Za-z0-9+/=]{64}/g;
const OUTSIDE = /[\s"'()<>\\`]/; // data: 地址到这些字为止
const BASE64 = /[A-Za-z0-9+/=]/;
const LIBRARY = 200_000;

export function heavy(text) {
  const { byTag } = pageOf(text);
  const blocks = ['script', 'style'].flatMap((tag) => byTag.get(tag) ?? [])
    .map(({ tagEnd, end, endTag }) => ({ start: tagEnd, end: endTag?.start ?? end }))
    .filter(({ start, end }) => end - start >= LIBRARY).sort((a, b) => a.start - b.start);
  const out = [];
  let next = 0; // 排到第几块
  STARTS.lastIndex = 0;
  for (let match; (match = STARTS.exec(text));) {
    const data = match[0].startsWith('data:') && match[0].endsWith(',');
    const start = data ? STARTS.lastIndex : match.index;
    let end = STARTS.lastIndex;
    while (end < text.length && (data ? !OUTSIDE.test(text[end]) : BASE64.test(text[end]))) end += 1;
    // 不够长的不跳过去：它后半截可能正是一个 data: 地址的开头。
    if (end - start < (data ? 1000 : 4000)) continue;
    STARTS.lastIndex = end;
    while (next < blocks.length && blocks[next].start <= start) out.push(blocks[next++]);
    if (start >= (out.at(-1)?.end ?? 0)) out.push({ start, end: Math.min(end, blocks[next]?.start ?? end) });
  }
  return [...out, ...blocks.slice(next)];
}
