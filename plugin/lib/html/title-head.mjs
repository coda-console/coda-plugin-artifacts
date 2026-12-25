// 列表里网页叫什么：只看文件开头，不解析整份网页（一个工作目录里可能有几百份）。规则和 title.mjs 一样：先 <title>，没有就第一个大标题。
// 开头里没有的回答空串，列表用文件名；打开以后左上角的名字以 title.mjs 解析出来的为准。
import { tidyTitle } from '../names.mjs';
import { oneLine } from '../text.mjs';
import { tagsIn } from './scan.mjs';

/** 读多少字节。 */
export const HEAD_BYTES = 16 * 1024;
const LONG = 80;

const AWAY = new Set(['svg', 'template']); // 里面的不在网页上（图标也有 <title>），整段跳过
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', trade: '™', middot: '·', bull: '•', ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', times: '×', rarr: '→', larr: '←' };
const point = (code) => (code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '\ufffd');
const plain = (text) => text.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|([a-z]+));/gi, (all, hex, ten, name) => (hex ? point(parseInt(hex, 16)) : ten ? point(Number(ten)) : NAMED[name] ?? all));

/** `text`：文件开头这一截，末尾可能断在半截；没写完的标题不算。没有回答 null。 */
export function titleOfHead(text) {
  let big = null; // 第一个有字的大标题
  let words = null; // 正在读的大标题：读到哪、读到了什么
  const said = (value) => {
    const tidy = tidyTitle(plain(value));
    return tidy && oneLine(tidy, LONG);
  };
  for (const { kind, tag, start, end, inner, open } of tagsIn(text, (name) => AWAY.has(name))) {
    if (kind === 'open' && tag === 'title') {
      const found = open ? null : said(text.slice(...inner));
      if (found) return found;
    }
    if (words) {
      words.said += text.slice(words.at, start);
      words.at = end;
      if (kind === 'close' && tag === 'h1') {
        big ??= said(words.said);
        words = null;
      }
    } else if (kind === 'open' && tag === 'h1' && big === null) words = { at: end, said: '' };
  }
  return big;
}
