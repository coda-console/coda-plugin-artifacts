// 网页里哪几段给助手看时折起来（text/folds.mjs）：读了也看不懂、改也不会去改里面的。
// - `data:` 地址里的内容（图片、字体），1000 字起；没带 `data:` 的一长串 base64（脚本里存着的），4000 字起；
// - 一整块脚本或样式，20 万字起：贴进来的脚本库。自己写的脚本到不了这么长；到了的，用 from、to 读里面的行照样给原文。
import { pageOf } from './page.mjs';

const BLOB = /data:[\w.+/-]{1,80}(?:;[\w=.-]{1,40})*,([^\s"'()<>\\`]{1000,})|[A-Za-z0-9+/=]{4000,}/g;
const LIBRARY = 200_000;

export function heavy(text) {
  const { byTag } = pageOf(text);
  const blocks = ['script', 'style'].flatMap((tag) => byTag.get(tag) ?? [])
    .map(({ tagEnd, end, endTag }) => ({ start: tagEnd, end: endTag?.start ?? end }))
    .filter(({ start, end }) => end - start >= LIBRARY).sort((a, b) => a.start - b.start);
  const out = [];
  let next = 0; // 排到第几块
  for (const match of text.matchAll(BLOB)) {
    const end = match.index + match[0].length;
    const start = end - (match[1] ?? match[0]).length;
    while (next < blocks.length && blocks[next].start <= start) out.push(blocks[next++]);
    if (start >= (out.at(-1)?.end ?? 0)) out.push({ start, end: Math.min(end, blocks[next]?.start ?? end) });
  }
  return [...out, ...blocks.slice(next)];
}
