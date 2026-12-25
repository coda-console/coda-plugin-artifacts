// 给出去的那一份网页：每个开始标签的标签名后面多一个 ` data-coda-n="<n>"`，n 就是 pageOf(text).elements[n] 的编号。点到画面上一样东西，凭它找回源文字里是哪一处。
// 文件一个字不动，别的字也一个不动。纯函数，不引 node: 模块。
//
// - 脚本、样式、注释、标题、输入框里长得像标签的字不是元素，不碰；`<template>`、SVG、MathML 里的照加。解析器丢掉不用的标签（表格外面的 <td>、第二个 <body>）没有编号，也不加。
// - 网页自己写了同名属性的：一个标签里重名的属性只算第一个，我们的在前。
// - 有一种开始标签不加：一模一样的 <b>、<font> 这类格式标签，没好好闭合、同时开着四个以上。解析器往后补格式时一样的最多留三个，
//   加了号就不一样了，会多补出几层来，画面跟着变。不加，点到它时按最近的带记号的祖先算（和点到脚本画出来的东西一样）。
// - 选择框（<select>）里除了选项的标签没有编号，点到时同样按最近的带记号的祖先算：解析器照旧标准把它们丢掉，新的浏览器会留下。
//   留下的会牵连别的标签（inSelects），这里按浏览器的来。
import { hashOf, pageOf } from './page.mjs';

export const STAMP = 'data-coda-n';

/** 解析器会记着、往后补的格式标签。<a> 不在里面：开第二个时先收掉前一个，凑不到四个。 */
const FORMATS = new Set(['b', 'big', 'code', 'em', 'font', 'i', 'nobr', 's', 'small', 'strike', 'strong', 'tt', 'u']);
/** 这几样结束时，里面记着的格式标签都不再往后补。 */
const CELLS = new Set(['td', 'th', 'caption']);
const BOXES = new Set(['object', 'applet', 'marquee']);

/** 里面全是文字的标签。<noscript> 也是（页面跑脚本时）。 */
const TEXTS = new Set(['title', 'style', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript', 'plaintext']);
const DRAWN = new Set(['svg', 'math']);
const VOIDS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

const BLANKS = new Set([' ', '\t', '\n', '\f', '\r']);

/**
 * `at` 处的 `<` 起是什么，照解析器的分词走一遍：标签回答 { name, closing, selfClosing, end }，注释和声明、不成标签的 `<` 回答 { end }；
 * 没写完的（到末尾也没收）回答 null。一个字只看一回：不用正则，没写完的不会从每个起点重扫一遍。
 */
function markAt(text, at) {
  if (text.startsWith('<!--', at)) {
    if (text[at + 4] === '>') return { end: at + 5 };
    if (text.startsWith('->', at + 4)) return { end: at + 6 };
    const close = /--!?>/g;
    close.lastIndex = at + 4;
    return close.exec(text) ? { end: close.lastIndex } : null;
  }
  const closing = text[at + 1] === '/';
  let i = at + (closing ? 2 : 1);
  if (!/[a-z]/i.test(text[i] ?? '')) {
    if (!closing && text[at + 1] !== '!' && text[at + 1] !== '?') return { end: at + 1 };
    const close = text.indexOf('>', at + 1);
    return close < 0 ? null : { end: close + 1 };
  }
  const blank = () => {
    while (BLANKS.has(text[i])) i += 1;
  };
  const until = (stops) => {
    while (i < text.length && !BLANKS.has(text[i]) && !stops.includes(text[i])) i += 1;
  };
  const from = i;
  until('/>');
  const name = text.slice(from, i).toLowerCase();
  let selfClosing = false;
  for (;;) {
    blank();
    if (i >= text.length) return null;
    if (text[i] === '>') return { name, closing, selfClosing, end: i + 1 };
    if (text[i] === '/') {
      selfClosing = text[i + 1] === '>';
      i += 1;
      continue;
    }
    i += 1; // 属性名的头一个字随便是什么
    until('/>=');
    blank();
    if (text[i] !== '=') continue;
    i += 1;
    blank();
    const quote = text[i];
    if (quote !== '"' && quote !== "'") {
      until('>');
      continue;
    }
    const close = text.indexOf(quote, i + 1);
    if (close < 0) return null;
    i = close + 1;
  }
}

/**
 * 选择框里解析器丢掉、浏览器会留下的标签，怎么牵连别的：
 * - `formats`：配得整齐的格式标签 { tag, start, end }，和外面开着的算在一起；
 * - `messy`：有的配不上，格式会漏到外面，漏几层说不准；
 * - `cut`：从哪往后，哪些是标签、哪些是文字都说不准了：里面写着 <title> 这类的，从它起；配不上的，从它里面或后面第一个 SVG、MathML 起
 *   （那里面的 <title>、<textarea> 不是文字，漏出来的格式会让浏览器早一步出来）。没有这样的是 Infinity。
 */
function inSelects({ text, elements, starts }) {
  const found = { formats: [], messy: false, cut: Infinity };
  for (const select of elements) {
    if (select.tag !== 'select') continue;
    const open = [];
    let [astray, drawn, words, images] = [false, false, false, 0]; // images：开着的 SVG、MathML 有几层
    const end = select.endTag?.start ?? select.end;
    for (let at = text.indexOf('<', select.tagEnd); at >= 0 && at < end;) {
      const one = markAt(text, at);
      if (!one) break; // 没写完：后面全是它的
      const known = starts.get(at);
      const next = known && (one.name === 'script' || one.name === 'template') ? Math.max(one.end, known.end) : one.end; // 这两样里面，解析器和浏览器一样
      const { name: tag, closing, selfClosing } = one;
      const start = at;
      at = text.indexOf('<', next);
      if (!tag || known || tag === 'option' || tag === 'optgroup') continue;
      if (closing) {
        if (open.at(-1)?.tag !== tag) astray = true;
        else {
          const closed = { ...open.pop(), end: start };
          if (DRAWN.has(tag)) images -= 1;
          if (FORMATS.has(tag)) found.formats.push(closed);
        }
        continue;
      }
      const inside = images > 0;
      if (DRAWN.has(tag)) drawn = true;
      else if (TEXTS.has(tag) && !inside) words = true;
      if (!VOIDS.has(tag) && !(inside && selfClosing)) {
        open.push({ tag, start });
        if (DRAWN.has(tag)) images += 1;
      }
    }
    if (open.length > 0) astray = true;
    if (words || (astray && drawn)) found.cut = Math.min(found.cut, select.start);
    if (astray && !found.messy) {
      found.messy = true;
      found.cut = Math.min(found.cut, elements.find(({ tag, start }) => start > select.start && DRAWN.has(tag))?.start ?? Infinity);
    }
  }
  return found;
}

/**
 * 不能加号的那些：一样的格式标签同时开着四个以上。什么时候不再开着说不准的，按一直开着算：宁可少加，不许改了画面。
 */
function crowded({ elements, tree }, selects) {
  const all = () => new Set(elements.filter((one) => FORMATS.has(one.tag)));
  if (selects.messy) return all();
  const groups = new Map();
  for (const one of elements) {
    if (!FORMATS.has(one.tag)) continue;
    const key = one.attrs.length === 0 ? one.tag : JSON.stringify([one.tag, ...one.attrs.filter(([name]) => name !== STAMP).sort(([a], [b]) => (a < b ? -1 : 1))]);
    (groups.get(key) ?? groups.set(key, []).get(key)).push(one);
  }
  const found = new Set();
  // 选择框里的不知道属性，当它和谁都一样：每一组都要拿它们过一遍。组多、它们也多时看不过来，按说不准算。
  if (selects.formats.length * groups.size > 20 * elements.length) return all();
  const many = [...groups.values()].map((group) => [...group, ...selects.formats.filter(({ tag }) => tag === group[0].tag)]).filter((group) => group.length > 3);
  if (many.length === 0) return found;

  // 每个元素里开的格式标签最晚到哪为止不再往后补：最近的格子、盒子、模板的末尾。
  const fence = []; // 下标是 k（树上的先后，外层在前）
  let loose = false; // 有格子、盒子没有自己收尾，它的界线会留下来，后面都说不准
  for (const { tag, parent, end, endTag } of tree) {
    const outer = parent ? fence[parent.k] : { end: Infinity, template: false };
    const template = outer.template || tag === 'template';
    const [cell, box] = [CELLS.has(tag), BOXES.has(tag)];
    if (!endTag && (box || (template && (cell || tag === 'template')))) loose = true;
    fence.push({ end: cell || box || tag === 'template' ? end : outer.end, template });
  }
  // 自己写了结束标签、里面的东西也都在它之前结束的，到结束标签为止。交叉着写的（<b><p></b></p>）可能还会往后补。
  let steps = 20 * elements.length; // 层层套着的要看很多遍：看够了就不看了，按说不准算
  const closed = ({ n, endTag }) => {
    if (!endTag) return false;
    for (let next = n + 1; next < elements.length && elements[next].start < endTag.start; next += 1) {
      steps -= 1;
      if (steps < 0 || elements[next].end > endTag.start) return false;
    }
    return true;
  };
  const until = (one) => {
    if (one.k === undefined) return one.end; // 选择框里的
    return loose ? Infinity : Math.min(closed(one) ? one.endTag.start : Infinity, fence[one.k].end);
  };
  for (const group of many) {
    let open = []; // 还开着的里面收得最晚的三个：够判断有没有四个，也不会漏标（一个被挤出去之前，早已和三个更晚的一起标过）
    for (const one of group.sort((a, b) => a.start - b.start)) {
      const end = until(one);
      open = open.filter((other) => other.end > one.start);
      if (open.length === 3) for (const { one: each } of [...open, { one }]) found.add(each);
      open = [...open, { one, end }].sort((a, b) => b.end - a.end).slice(0, 3);
    }
  }
  return found;
}

const NAME_ENDS = new Set([...'\t\n\f\r />'].map((char) => char.charCodeAt(0)));

/** 加好记号的那一份。`source` 是网页的文字，或它的 pageOf 结果（已经有了就给它，不重复解析）。 */
export function stampPage(source) {
  const page = typeof source === 'string' ? pageOf(source) : source;
  const { text, elements } = page;
  const selects = inSelects(page);
  const skip = crowded(page, selects);
  const parts = [];
  let from = 0;
  for (const one of elements) {
    if (one.start >= selects.cut) break;
    let value = String(one.n);
    if (skip.has(one)) {
      const own = one.attrs.find(([name]) => name === STAMP);
      if (!own) continue;
      value = `~${hashOf(own[1])}`; // 网页自己写了同名属性的，不能让它冒充编号；一样的仍旧一样
    }
    let to = one.start + 1 + one.tag.length; // <image> 解析出来叫 img，写着的名字可能更长
    while (!NAME_ENDS.has(text.charCodeAt(to))) to += 1;
    parts.push(text.slice(from, to), ` ${STAMP}="${value}"`);
    from = to;
  }
  parts.push(text.slice(from));
  return parts.join('');
}
