// 两份网页差在哪几处，能不能在画面上就地换：拖「调整」、采纳、撤销采纳、助手只改了样式时用，滚动和点开的状态不丢。纯函数，不引 node: 模块。
//
// 只差样式块、属性、正文的字时给出要换的几处；标签的先后、嵌套变了，脚本、模板、注释变了，或换了也和重新打开不一样的，回答 null，画面整页重来。
// 一处是 { n, tag, gap, from, to }（字）或 { n, tag, name, from, to }（属性，没有是 null）：
// - n 是 pageOf(before).elements 的编号，和 stampPage 加在画面上的同一套；两份结构一样，编号也一样，换过以后接着算还对得上。
// - gap：这个元素里的字按带编号的下一层和注释隔成几段，第几段，从 0 起。
// 框里照着换的是 vendor/open-artifacts/packages/editor-kit/src/frame/inside-patch.ts，对不上 from 就一处都不换。
import { pageOf, treeOf } from './page.mjs';
import { STAMP, stampPage } from './stamp.mjs';

/** 里面的字变了，换了不算数的：脚本不会重跑，输入框里人可能写了字。 */
const FIXED_WORDS = new Set(['script', 'noscript', 'textarea', 'iframe', 'noembed', 'noframes', 'xmp', 'plaintext', 'select']);
/** 属性变了，浏览器不会照着重来一遍的。 */
const FIXED_TAGS = new Set(['script', 'meta', 'link', 'base', 'iframe', 'object', 'embed', 'param', 'source', 'track', 'audio', 'video', 'canvas', 'template']);
const FIXED_NAMES = /^(?:on.*|is|type|nonce|autofocus|selected|shadowroot.*|http-equiv)$/;
/** 解析器会往后补的格式标签：属性变了，哪些加得了编号也可能跟着变。 */
const FORMATS = new Set(['b', 'big', 'code', 'em', 'font', 'i', 'nobr', 's', 'small', 'strike', 'strong', 'tt', 'u']);
/** 样式块在这几样里面时，按普通的字解析、或不在画面上。 */
const APART = new Set(['svg', 'math', 'template', 'noscript', 'select']);

/** 只在一个样式块里不一样的：不用解析第二份。拖滑杆时一秒好多次，都走这里。不是这样的回答 undefined。 */
function inStyle(page, after) {
  const before = page.text;
  let start = 0;
  const most = Math.min(before.length, after.length);
  while (start < most && before.charCodeAt(start) === after.charCodeAt(start)) start += 1;
  let tail = 0;
  while (tail < most - start && before.charCodeAt(before.length - 1 - tail) === after.charCodeAt(after.length - 1 - tail)) tail += 1;
  const end = before.length - tail;
  const one = page.elements.find((each) => each.tag === 'style' && each.endTag && each.tagEnd <= start && end <= each.endTag.start);
  if (!one) return undefined;
  for (let up = one.parent; up; up = up.parent) if (APART.has(up.tag)) return undefined;
  const text = after.slice(one.tagEnd, one.endTag.start + after.length - before.length);
  if (/<\/style/i.test(text)) return undefined;
  const [from, to] = [before.slice(one.tagEnd, one.endTag.start), text].map((each) => each.replace(/\r\n?/g, '\n').replace(/\0/g, '\ufffd'));
  return from === to ? [] : [{ n: one.n, tag: 'style', gap: 0, from, to }];
}

/** 浏览器建树最多套 512 层，再深的画面上和这里解析出来的不是一个形状。 */
const DEEPEST = 512;
function tooDeep(page) {
  const depth = new Array(page.tree.length);
  return page.tree.some((one) => (depth[one.k] = one.parent ? depth[one.parent.k] + 1 : 1) > DEEPEST);
}

/** 加得了编号的那些。 */
function stamped(page) {
  const out = stampPage(page);
  const found = new Set();
  let moved = 0;
  for (const { n, start } of page.elements) {
    let at = start + moved;
    while (!/[\t\n\f\r />]/.test(out[at])) at += 1;
    const mark = ` ${STAMP}="${n}"`;
    if (out.startsWith(mark, at)) {
      found.add(n);
      moved += mark.length;
    } else {
      const odd = new RegExp(`^ ${STAMP}="~[^"]*"`).exec(out.slice(at, at + 60));
      moved += odd ? odd[0].length : 0;
    }
  }
  return found;
}

const nameOf = ({ prefix, name }) => (prefix ? `${prefix}:${name}` : name);

/** 两份网页之间要换的几处；换不了是 null，一样是空的。 */
export function patchOf(before, after) {
  if (before === after) return [];
  const trees = new Map(); // 这一次解析过的，下面接着用
  const grow = (text) => trees.get(text) ?? trees.set(text, treeOf(text)).get(text);
  const old = pageOf(before, grow);
  const quick = inStyle(old, after);
  if (quick) return quick;
  if (tooDeep(old)) return null;
  const next = pageOf(after, grow);
  if (old.elements.length !== next.elements.length) return null;
  const changes = [];
  const seen = new Set(); // 一个开始标签变出几个元素的，画面上编号也有几份
  const twice = new Set();
  const scripted = old.elements.some(({ tag }) => tag === 'script');
  let formats = false; // 格式标签的属性变了
  let marked; // 用到才算
  const idOf = (page, node) => {
    const at = node.sourceCodeLocation;
    return at ? page.starts.get((at.startTag ?? at).startOffset) : undefined;
  };

  const stack = [[grow(before), grow(after), null, false]];
  while (stack.length > 0) {
    const [a, b, one, still] = stack.pop(); // still：在模板里，画面上的是抄出来的
    if (a.content || b.content) {
      if (!a.content || !b.content) return null;
      stack.push([a.content, b.content, null, true]);
    }
    const [kids, others] = [a.childNodes ?? [], b.childNodes ?? []];
    let [i, j, gap] = [0, 0, 0];
    for (;;) {
      const [had, has] = [kids[i]?.nodeName === '#text' ? kids[i++].value : '', others[j]?.nodeName === '#text' ? others[j++].value : ''];
      if (had !== has) {
        if (!one || still || FIXED_WORDS.has(one.tag)) return null;
        changes.push({ n: one.n, tag: one.tag, gap, from: had, to: has });
      }
      const [x, y] = [kids[i++], others[j++]];
      if (!x && !y) break;
      if (!x || !y || x.nodeName !== y.nodeName || x.namespaceURI !== y.namespaceURI) return null;
      if (!x.tagName) {
        if (x.data !== y.data || x.name !== y.name || x.publicId !== y.publicId || x.systemId !== y.systemId) return null;
        gap += 1;
        continue;
      }
      const [mine, its] = [idOf(old, x), idOf(next, y)];
      if (mine?.n !== its?.n) return null;
      const copy = mine !== undefined && seen.has(mine);
      if (copy) twice.add(mine.n);
      else if (mine) seen.add(mine);
      const [was, is] = [x, y].map((node) => new Map(node.attrs.map((each) => [nameOf(each), each])));
      for (const name of new Set([...was.keys(), ...is.keys()])) {
        const [from, to] = [was.get(name)?.value ?? null, is.get(name)?.value ?? null];
        if (from === to) continue;
        const known = mine && !still && !FIXED_TAGS.has(mine.tag) && name !== STAMP && !FIXED_NAMES.test(name) && !(scripted && name.startsWith('data-')); // data- 多半是写给脚本读的
        const plain = /^[a-z_][\w.-]*$/i.test(name) || (/^[a-z]+:[\w.-]+$/i.test(name) && from !== null && to !== null); // 带前缀的只能改，加不上
        if (!known || !plain) return null;
        if (FORMATS.has(mine.tag)) formats = true;
        if (!copy) changes.push({ n: mine.n, tag: mine.tag, name, from, to });
      }
      if (!mine || (marked ??= stamped(old)).has(mine.n)) gap += mine ? 1 : 0;
      stack.push([x, y, copy ? null : mine, still]);
    }
  }
  if (changes.length === 0) return changes;
  marked ??= stamped(old);
  if (formats) {
    const then = stamped(next);
    if (then.size !== marked.size || [...then].some((n) => !marked.has(n))) return null;
  }
  return changes.every(({ n }) => marked.has(n) && !twice.has(n)) ? changes : null;
}
