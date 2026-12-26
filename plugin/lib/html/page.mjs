// 一份网页的源码里有哪些元素：每个写了开始标签的元素在哪、叫什么、里面有哪些字。纯函数，不引 node: 模块，视图里也能用。
//
// - 元素按开始标签在源码里的先后编号，从 0 起：这就是「第几个开始标签」。画面给开始标签做记号时用同一份编号（elements[n].start），点到哪个就报哪个号。
// - 解析器自己补出来的元素（没写的 tbody、body）没有编号，归到最近的有编号的祖先。没配好的格式标签（<b><p>…</b>…</p>）会让一个开始标签变出几个元素，只算第一个。
// - `<template>` 里的也有编号：脚本把它抄出来时记号跟着走。脚本里拼的标签、注释里的、`<noscript>` 里的（页面跑脚本时它是一段文字）不是元素。
// - 解析一次要几十到一百多毫秒，一次改动要问很多条批注：按文字内容记住最近几份。
import { parse } from '../parse5/parse5.mjs';

const KEPT = 4; // 记住最近几份的解析结果：改之前、改之后，再留两份给别的文件
const WORDS = 200; // 一个元素的字最多记这么长，只用来认
const RAW = new Set(['script', 'style', 'textarea', 'pre']); // 里面的空白有意思，不折
const HIDDEN = new Set(['script', 'style', 'template', 'noscript']); // 人看不见的字：不算进外层的字里

// 53 位的字符串哈希（cyrb53）：只用来认「一模一样的一段」，不防人故意撞。
export function hashOf(text) {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
export const flat = (text) => text.replace(/\s+/g, ' ').trim();

/** 解析器给的那棵树。比 page 大得多，谁也不记着。 */
export const treeOf = (text) => parse(text, { sourceCodeLocationInfo: true });

function read(text, grow) {
  const elements = [];
  const starts = new Map(); // 开始标签的位置 → 元素
  const open = (node, parent) => {
    const at = node.sourceCodeLocation;
    const tag = at?.startTag ?? at; // 自己就是整个元素的（<br>）没有 startTag
    if (!tag || starts.has(tag.startOffset)) return null;
    const one = {
      // 放错了地方的（表格里直接写 <form>）和没写完的，解析器会把结尾算在开头：至少到开始标签为止。
      n: 0, k: elements.length, tag: node.tagName, start: tag.startOffset, tagEnd: tag.endOffset, end: Math.max(at.endOffset, tag.endOffset),
      endTag: at.endTag ? { start: at.endTag.startOffset, end: at.endTag.endOffset } : null,
      parent, attrs: node.attrs.map(({ prefix, name, value }) => [prefix ? `${prefix}:${name}` : name, value]), words: '', hash: '', core: '', kids: [],
    };
    parent?.kids.push(one);
    starts.set(one.start, one);
    elements.push(one);
    return one;
  };
  // 没写结束标签的 body、html，解析器只给到开始标签为止：到里面最后一样东西为止才是它。
  const stretch = (one, end) => {
    if (one && !one.endTag && one.end < end && (one.tag === 'body' || one.tag === 'html')) one.end = end;
  };
  // 一层一层走，不用递归：几万层的嵌套也读得完。每个节点做完之后把自己的指纹和字交给外层。
  const frame = (node, parent) => {
    const one = node.tagName ? open(node, parent) : null;
    return { node, one, owner: one ?? parent, kids: (node.content ?? node).childNodes ?? [], at: 0, parts: [], cores: [], words: '', raw: RAW.has(node.tagName) };
  };
  const stack = [frame(grow(text), null)];
  while (stack.length > 0) {
    const top = stack.at(-1);
    if (top.at < top.kids.length) {
      const kid = top.kids[top.at];
      top.at += 1;
      if (kid.nodeName === '#text') {
        stretch(top.owner, kid.sourceCodeLocation?.endOffset ?? 0);
        const said = top.raw ? kid.value : flat(kid.value);
        if (said) (top.parts.push(`"${said}`), top.cores.push(`"${said}`));
        if (top.words.length < WORDS) top.words += kid.value.length > 4 * WORDS ? flat(kid.value.slice(0, 16 * WORDS)) : kid.value;
      } else if (kid.nodeName === '#comment') (top.parts.push(`!${flat(kid.data)}`), top.cores.push(`!${flat(kid.data)}`));
      else if (kid.tagName) stack.push(frame(kid, top.owner));
      continue;
    }
    stack.pop();
    const { node, one, parts, cores } = top;
    const outer = stack.at(-1);
    if (!outer) break;
    const attrs = node.attrs.map(({ prefix, name, value }) => `${prefix ?? ''}:${name}=${value}`).sort();
    const hash = hashOf([node.tagName, ...attrs, '', ...parts].join('\0'));
    const bare = attrs.filter((one) => !one.startsWith(':id='));
    const core = bare.length === attrs.length && parts.every((part, i) => part === cores[i]) ? hash : hashOf([node.tagName, ...bare, '', ...cores].join('\0'));
    if (one) {
      [one.hash, one.core] = [hash, core];
      one.words = flat(top.words).slice(0, WORDS);
      stretch(one.parent, one.end);
    }
    outer.parts.push(`<${hash}`);
    outer.cores.push(`<${core}`);
    if (!HIDDEN.has(node.tagName) && outer.words.length < WORDS) outer.words += top.words.slice(0, 4 * WORDS);
  }
  const tree = [...elements]; // 树上的先后：表格里放不下的标签会被挪到表格外面，和源码的先后不一样
  elements.sort((a, b) => a.start - b.start).forEach((one, n) => { one.n = n; });
  const byCore = new Map();
  const byTag = new Map();
  const ids = new Map(); // id → 有几个元素叫它
  for (const one of elements) {
    (byCore.get(one.core) ?? byCore.set(one.core, []).get(one.core)).push(one);
    (byTag.get(one.tag) ?? byTag.set(one.tag, []).get(one.tag)).push(one);
    const id = idOf(one);
    if (id) ids.set(id, (ids.get(id) ?? 0) + 1);
  }
  // 字的开头、结尾各一小截 → 哪些元素：找长得像的不用一个个比。
  const edges = new Map();
  for (const one of elements) for (const key of edgesOf(one)) (edges.get(key) ?? edges.set(key, []).get(key)).push(one);
  const rows = [0];
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) rows.push(at + 1);
  return { text, elements, tree, starts, byCore, byTag, ids, edges, rows };
}

const EDGE = 12;
/** 一个元素的字的开头、结尾各 12 个（不算空白），带着是哪一头；不到 12 个的没有。 */
export function edgesOf(one) {
  const bare = one.words.replace(/\s+/g, '');
  return bare.length < EDGE ? [] : [`<${bare.slice(0, EDGE)}`, `>${bare.slice(-EDGE)}`];
}
export const idOf = (one) => one.attrs.find(([name]) => name === 'id')?.[1] || null;

const kept = new Map(); // 文字 → 解析结果，最近用过的在后面
/** 这份文字的解析结果：{ text, elements: [{ n, k（在 tree 里的下标）, tag, start, tagEnd, end, endTag, parent, kids, attrs, words, hash（整个的指纹）, core（不算 id 的指纹，里面各层的也不算） }], tree（同一批元素，按树上的先后）, starts, byCore, byTag, ids, edges }。没记着才解析；树自己也要用的给 `grow`，免得再解析一遍。 */
export function pageOf(text, grow = treeOf) {
  const page = kept.get(text) ?? read(text, grow);
  kept.delete(text);
  kept.set(text, page);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value);
  return page;
}

/**
 * 这几样（第几个开始标签）写在第几行到第几行；一样都没有回答 null。装着另一样的不算（几段之间的空白处点到的是外面那一层，它从很前面写起）；
 * 里面还装着别的，只算它的开始标签：露着的多半只是它的一角。
 */
export function linesOf(text, numbers) {
  const page = pageOf(text);
  const asked = new Set(numbers);
  const ones = page.elements.filter((one) => asked.has(one.n)).filter((one, i, all) => !(all[i + 1]?.start < one.end));
  if (ones.length === 0) return null;
  return { from: lineOf(page, Math.min(...ones.map((one) => one.start))), to: lineOf(page, Math.max(...ones.map((one) => (one.kids.length > 0 ? one.tagEnd : one.end))) - 1) };
}

/** 位置在第几行（从 1 起）。 */
export function lineOf(page, position) {
  let low = 0;
  let high = page.rows.length;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (page.rows[mid] <= position) low = mid;
    else high = mid;
  }
  return low + 1;
}

/** 包住 [start, end) 的最里面那个元素；没有（在 doctype、最外层的注释里）回答 null。 */
export function innermost(page, start, end) {
  let found = null;
  for (const one of page.elements) {
    if (one.start > start) break;
    if (one.end >= end && (found === null || one.start >= found.start)) found = one;
  }
  return found;
}

/** 哪些元素在图或模板里（不在网页上）：按树上的先后一遍标完。一个个往上找，套着几万层时是平方的。回答 (元素) → 是不是。 */
export function offPage(page) {
  const off = new Array(page.tree.length);
  for (const one of page.tree) off[one.k] = Boolean(one.parent) && (off[one.parent.k] || one.parent.tag === 'template' || one.parent.tag === 'svg');
  return (one) => off[one.k];
}

/** 每一行属于哪个标题下，和 Markdown 的 headings 一个样子（text/title.mjs）：认 <title>（算第 0 级）和 <h1>～<h6>。 */
export function headings(text) {
  const page = pageOf(text);
  const hidden = offPage(page);
  let named = false;
  const titles = [];
  for (const one of page.elements) {
    const level = one.tag === 'title' ? 0 : /^h[1-6]$/.test(one.tag) ? Number(one.tag[1]) : -1;
    if (level < 0 || (level === 0 && named) || hidden(one)) continue;
    if (level === 0) named = true;
    if (one.words) titles.push({ line: lineOf(page, one.start), level, text: one.words });
  }
  const at = [];
  const count = text.endsWith('\n') || text === '' ? page.rows.length - 1 : page.rows.length;
  for (let row = 0, k = -1; row < count; row += 1) {
    while (k + 1 < titles.length && titles[k + 1].line <= row + 1) k += 1;
    at.push(k);
  }
  return { at, titles };
}
