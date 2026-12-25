// 网页里选中的几个字，在源码的哪一段。纯函数，不引 node: 模块，画面里直接用。
//
// 框里只说得出：在哪一样东西里、选了哪几个字、前后各几十个字（inside-talk.ts 的 words）。源码里这几个字中间可能隔着标签、写成实体（&amp;）、
// 空白也不一样，所以两边都去掉空白、不分大小写（样式会把字变成大写），一个字对一个字地找；有几处一样的，靠前后的字分。
// 分不清、源码里没有（脚本画的）就回答 null：指它们所在的那一样东西，不猜。
import { parse } from '../parse5/parse5.mjs';
import { pageOf } from './page.mjs';

const HIDDEN = new Set(['script', 'style', 'template', 'noscript']);
const ENTITY = /&(?:#\d+|#x[\da-f]+|[a-z][\da-z]*);?/iy;
const decoded = new Map();
function decode(entity) {
  if (!decoded.has(entity)) {
    const body = parse(`<body><p>${entity}</p>`).childNodes[0].childNodes.at(-1);
    if (decoded.size > 500) decoded.clear();
    decoded.set(entity, body.childNodes[0].childNodes[0]?.value ?? '');
  }
  return decoded.get(entity);
}
const plain = (char) => {
  const small = char.toLowerCase();
  return small.length === char.length ? small : char;
};
const bareOf = (text) => [...text.replace(/\s+/g, '')].map(plain).join('');

/** 一段源码里看得见的字：`chars` 每个不是空白的字，`at[i]` 是它在源码里的 [从, 到)。 */
function charsIn(page, from, to, fold = plain) {
  const { text } = page;
  const skips = []; // 标签、藏着的几种
  let hidden = 0;
  for (const one of page.elements) {
    if (one.end <= from || one.start >= to || one.start < hidden) continue;
    if (HIDDEN.has(one.tag)) {
      skips.push([one.start, one.end]);
      hidden = one.end;
      continue;
    }
    skips.push([one.start, one.tagEnd]);
    if (one.endTag) skips.push([one.endTag.start, one.endTag.end]);
  }
  skips.sort((a, b) => a[0] - b[0]);
  const at = [];
  let chars = '';
  const add = (value, start, end) => {
    for (const char of value) if (!/\s/.test(char)) for (const unit of fold(char)) {
      chars += unit;
      for (let i = 0; i < unit.length; i += 1) at.push([start, end]);
    }
  };
  for (let i = from, k = 0; i < to;) {
    while (k < skips.length && skips[k][1] <= i) k += 1;
    if (k < skips.length && skips[k][0] <= i) {
      i = skips[k][1];
      continue;
    }
    if (text.startsWith('<!--', i)) {
      const end = text.indexOf('-->', i + 4);
      i = end < 0 ? to : end + 3;
      continue;
    }
    if (text[i] === '<' && /[/!?]/.test(text[i + 1] ?? '')) { // 没有配对的结束标签、doctype
      const end = text.indexOf('>', i);
      i = end < 0 ? to : end + 1;
      continue;
    }
    ENTITY.lastIndex = i;
    const entity = text[i] === '&' ? ENTITY.exec(text)?.[0] : undefined;
    const size = entity?.length ?? (text.codePointAt(i) > 0xffff ? 2 : 1);
    add(entity ? decode(entity) : text.slice(i, i + size), i, i + size);
    i += size;
  }
  return { chars, at };
}

/** 在 `at`（框里的手说的一样东西）里选中的几个字 → 源码里的 { start, end }，说不清是 null。 */
export function wordsIn(text, { n, tag, trail }, { text: words, before, after }) {
  const page = pageOf(text);
  const one = page.elements[n];
  const written = !trail || trail.every(([name]) => name === 'body' || name === 'tbody'); // 只隔着解析器自己补的一层
  if (!written || (n >= 0 && one?.tag !== tag)) return null;
  const { chars, at } = charsIn(page, one?.tagEnd ?? 0, one ? (one.endTag?.start ?? one.end) : text.length);
  const [want, left, right] = [words, before, after].map(bareOf);
  if (want === '') return null;
  const places = [];
  for (let i = chars.indexOf(want); i >= 0; i = chars.indexOf(want, i + 1)) places.push(i);
  const fits = places.filter((i) => chars.slice(0, i).endsWith(left) && chars.startsWith(right, i + want.length));
  const [found, ...more] = fits.length > 0 ? fits : places;
  if (found === undefined || more.length > 0) return null;
  return { start: at[found][0], end: at[found + want.length - 1][1] };
}

/** 上面的反过来：一个元素里的一段源码 → 框里描它要的 [不算空白的第几个字起, 是哪几个字]（inside-talk.ts 的 Target.few）；一个字也没有是 null。 */
export function fewIn(page, one, { start, end }) {
  const { chars, at } = charsIn(page, one.tagEnd, one.endTag?.start ?? one.end, (char) => char);
  const from = at.findIndex(([a]) => a >= start);
  const to = at.findLastIndex(([, b]) => b <= end) + 1;
  return from >= 0 && to > from ? [from, chars.slice(from, to)] : null;
}

/** 一段源码念出来是什么字：标签、注释去掉，实体换成字。从标签中间切开的，那半个也去掉。 */
export const plainOf = (source) => source.replace(/<!--[^]*?(?:-->|$)|<[/!a-z][^>]*(?:>|$)/gi, '').replace(/&(?:#\d+|#x[\da-f]+|[a-z][\da-z]*);?/gi, decode);
