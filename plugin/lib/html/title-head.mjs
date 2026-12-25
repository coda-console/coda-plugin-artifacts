// 列表里网页叫什么：只看文件开头，不解析整份网页（一个工作目录里可能有几百份）。规则和 title.mjs 一样：先 <title>，没有就第一个大标题。
// 开头里没有的回答空串，列表用文件名；打开以后左上角的名字以 title.mjs 解析出来的为准。
import { tidyTitle } from '../names.mjs';
import { oneLine } from '../text.mjs';

/** 读多少字节。 */
export const HEAD_BYTES = 16 * 1024;
const LONG = 80;

// 不在网页上的整段跳过：注释、脚本、样式、图、模板。没写完的（断在开头这一截里）跳到末尾。
const SKIP = /<!--[\s\S]*?(?:-->|$)|<(script|style|svg|template|noscript|textarea)\b(?:"[^"]*"|'[^']*'|[^'">])*>[\s\S]*?(?:<\/\1\s*>|$)/gi;
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', trade: '™', middot: '·', bull: '•', ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', times: '×', rarr: '→', larr: '←' };
const point = (code) => (code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '\ufffd');
const plain = (text) => text.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|([a-z]+));/gi, (all, hex, ten, name) => (hex ? point(parseInt(hex, 16)) : ten ? point(Number(ten)) : NAMED[name] ?? all));

/** `text`：文件开头这一截，末尾可能断在半截。没有回答 null。 */
export function titleOfHead(text) {
  const seen = text.replace(SKIP, ' ');
  const first = (tag, strip) => {
    for (const [, words] of seen.matchAll(new RegExp(String.raw`<${tag}(?:\s(?:"[^"]*"|'[^']*'|[^'">])*)?>([\s\S]*?)<\/${tag}\s*>`, 'gi'))) {
      const said = tidyTitle(plain(strip ? words.replace(/<(?:"[^"]*"|'[^']*'|[^'">])*>/g, '') : words));
      if (said) return oneLine(said, LONG);
    }
    return null;
  };
  return first('title', false) ?? first('h1', true);
}
