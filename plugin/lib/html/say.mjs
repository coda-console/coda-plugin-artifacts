// 网页里的一处叫什么，写给人看的短的那种（批注列表、气泡），和 formats/html-places.mjs 写给助手的那种共用的几块。纯函数，不引 node: 模块，画面里直接用。
import { oneLine } from '../text.mjs';
import { findAnchor } from './anchor.mjs';
import { flat, lineOf, pageOf } from './page.mjs';
import { plainOf } from './words.mjs';

const KINDS = {
  button: '按钮', a: '链接', p: '段落', li: '列表项', td: '格子', th: '格子', tr: '表格的一行', table: '表格', form: '表单', video: '视频', iframe: '嵌着的网页',
  ul: '列表', ol: '列表', dl: '列表', nav: '导航', header: '页头', footer: '页脚',
  ...Object.fromEntries(['img', 'svg', 'canvas', 'picture'].map((tag) => [tag, '图片'])),
  ...Object.fromEntries(['input', 'textarea', 'select'].map((tag) => [tag, '输入框'])),
  ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((level) => [`h${level}`, '标题'])),
};
export const quoted = (words, most = 60) => (words ? `「${oneLine(words, most)}」` : '');
/** 标签名是网页说的：不像标签名的（带着换行、引号）不照抄。 */
const tagged = (tag) => (/^[a-z0-9-]+$/.test(tag) ? `<${tag}>` : '一块');
/** 一样东西怎么叫：`按钮「立即报名」`；没有叫法的标签只说字，字也没有就是 `<div>`。 */
export const kindOf = (tag, words) => `${Object.hasOwn(KINDS, tag) ? KINDS[tag] : ''}${quoted(words, 30)}` || tagged(tag);
/** 指着整个元素的批注，那个元素没了：它原来是什么。写给助手的和卡片上的是同一句。 */
export const wasElement = ({ tag, words }) => `原来是 <${oneLine(tag, 20)}>${quoted(flat(words))}`;

const levelOf = (one) => (/^h[1-6]$/.test(one.tag) ? Number(one.tag[1]) : 0);
const LAID = new Set(['template', 'svg']); // 里面的标题不在页面上
/** 一块里面级别最高的标题；最高的那一级有好几个（一排卡片，每张一个标题）就不是这一块的名字。 */
function titleIn(one) {
  let best = null;
  let same = 0;
  const look = [...one.kids];
  while (look.length > 0) {
    const kid = look.pop();
    const level = kid.words ? levelOf(kid) : 0;
    if (level > 0 && (!best || level <= levelOf(best))) {
      same = best && level === levelOf(best) ? same + 1 : 1;
      best = kid;
    }
    if (!LAID.has(kid.tag)) look.push(...kid.kids);
  }
  return same === 1 ? best : null;
}
/**
 * 一块在哪一节里：{ words, own }，`own` 是这一节就是它自己；说不出来是 null。
 * 先看它里面的标题，再看同一层排在它前面的标题，都没有就往外一层，到 `<body>` 为止：整页的大标题不是哪一节的名字。
 */
export function sectionOf(one) {
  for (let at = one; at && at.tag !== 'body' && at.tag !== 'html'; at = at.parent) {
    const title = titleIn(at) ?? at.parent?.kids.filter((kid) => kid.start < at.start && levelOf(kid) > 0 && kid.words).at(-1);
    if (title) return { words: title.words, own: at === one && title.start > one.start };
  }
  return null;
}
export const isPageTag = (tag) => tag === 'body' || tag === 'html';

/** 一条批注指着什么，短的那种：`「报名」这一节的空白处`、`按钮「立即购买」`。照现在的源文字说，认不出了照记下的说。 */
export function labelOf(text, location) {
  const { element: was, view } = location;
  const seen = was?.seen ?? location.seen;
  const blank = view?.empty === true;
  if (seen?.trail) {
    if (blank) return `${quoted(seen.words, 30) || '脚本画出来的一块'}的空白处`;
    return seen.trail.length > 0 || seen.words ? kindOf(seen.trail.at(-1)?.[0] ?? '', seen.words) : '脚本画出来的一块';
  }
  if (!was) return blank ? '整页的空白处' : '整页';
  if (was.part) return quoted(flat(plainOf(location.text.quote) + (location.text.tail === undefined ? '' : `…${plainOf(location.text.tail)}`)), 30);
  const one = findAnchor(text, location).element ?? was;
  if (isPageTag(one.tag)) return blank ? '整页的空白处' : '整页';
  if (!blank) return kindOf(one.tag, one.words);
  const section = one === was ? null : sectionOf(one);
  if (section) return `「${oneLine(section.words, 30)}」这一节的空白处`;
  return `第 ${one === was ? was.line : lineOf(pageOf(text), one.start)} 行 ${tagged(one.tag)} 的空白处`;
}
