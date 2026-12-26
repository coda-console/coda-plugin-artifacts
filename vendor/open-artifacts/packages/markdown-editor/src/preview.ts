// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 预览：markdown-it 出 HTML，DOMPurify 按白名单留标签和属性，再放进页面。
 *
 * 文档可能是别人写的，也可能是助手从网上抄来的，所以不靠平台的沙箱兜底：脚本、样式、表单、嵌套框、事件属性一概不留；
 * 图片只留内嵌的（data:），别的换成它的说明文字，不发请求；不留 class、id，免得冒充界面或顶掉页面里的名字。
 * 链接只留认得的几类（`protocol/link-target`），别的只剩字；只有网页的地址写进 `href`，别的写 `#`、原文记在 `data-link`，页面自己怎么也跳不走。
 *
 * 画出来的每一块记着它是源码的哪几行（markdown-it 知道），块里面再按差异对到字：批注的标记、选字新开、来回切换时停在原处都靠它。
 * 行号经一个属性带过净化，前面有每次随机的口令：文档里自己写的同名属性没有口令，照样去掉；用完就从页面上拿掉。
 */
import DOMPurify, { type Config } from 'dompurify';
import MarkdownIt from 'markdown-it';
import { describeLink, followLink, fragmentLine, fragmentSlug, headingIds, parseLink } from '@openartifactsai/protocol/link-target';
import type { TextHunk, TextRange, TextTools } from '@openartifactsai/runtime';
import type { ChangeDesc } from '@codemirror/state';
import { blockMark, type BlockMark } from './block-mark.ts';
import { placesOf } from './find.ts';
import { FRONT_MATTER } from './opening.ts';
import { FOUND_AT, railIn, type Box, type Sheet, type Where } from './sheet.ts';

const TAGS = [
  'a', 'abbr', 'b', 'blockquote', 'br', 'code', 'dd', 'del', 'details', 'div', 'dl', 'dt', 'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'ins', 'kbd', 'li', 'mark', 'ol', 'p', 'pre',
  'q', 's', 'samp', 'small', 'span', 'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'u', 'ul', 'var',
];
const ATTRIBUTES = ['href', 'src', 'alt', 'title', 'align', 'colspan', 'rowspan', 'start', 'reversed', 'open', 'width', 'height'];
const CONFIG: Config = { ALLOWED_TAGS: TAGS, ALLOWED_ATTR: ATTRIBUTES, ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false, RETURN_DOM_FRAGMENT: true };

const INLINE_IMAGE = /^data:image\/(?:png|jpeg|gif|webp|avif|svg\+xml)[;,]/i;

const renderer = new MarkdownIt({ html: true, linkify: false });
// markdown-it 自己也挡一道地址；这里放宽到内嵌图片，留不留由下面统一定。
renderer.validateLink = (url) => !/^\s*(?:javascript|vbscript|file):/i.test(url);

const LINES = 'data-md-lines';
const word = (): string => Array.from(crypto.getRandomValues(new Uint32Array(3)), (n) => n.toString(36)).join('');
let password = '';
renderer.core.ruler.push('source-lines', ({ tokens }) => {
  for (const token of tokens) if (token.map && token.nesting >= 0 && token.type !== 'inline' && !token.hidden) token.attrSet(LINES, `${password}:${token.map[0]}:${token.map[1]}`);
});

const purifier = DOMPurify(window);
purifier.addHook('uponSanitizeAttribute', (node, data) => {
  if (data.attrName === LINES && data.attrValue.startsWith(`${password}:`)) data.forceKeepAttr = true;
  // `coda:` 不在净化器认得的协议里；地址留不留由这里定，画出来怎么写见 `links`。
  if (data.attrName === 'href') {
    if (node.nodeName === 'A' && parseLink(data.attrValue)) data.forceKeepAttr = true;
    else data.keepAttr = false;
  }
});
purifier.addHook('afterSanitizeAttributes', (node) => {
  if (node.nodeName !== 'IMG' || !INLINE_IMAGE.test(node.getAttribute('src') ?? '')) node.removeAttribute('src');
});

/** 清单项开头的 [ ]、[x] 换成方框。 */
function checkboxes(root: DocumentFragment): void {
  for (const item of root.querySelectorAll('li')) {
    const holder = item.firstElementChild?.nodeName === 'P' ? item.firstElementChild : item;
    const first = holder.firstChild;
    if (first?.nodeType !== Node.TEXT_NODE) continue;
    const found = /^\s*\[([ xX])\]\s/.exec(first.nodeValue ?? '');
    if (!found) continue;
    first.nodeValue = first.nodeValue!.slice(found[0].length);
    const box = document.createElement('span');
    box.className = 'md-check';
    // 手机上点它不算点空白（外框的规矩）。
    box.setAttribute('data-ca-own', '');
    box.setAttribute('role', 'img');
    box.setAttribute('aria-label', found[1] === ' ' ? '未完成' : '已完成');
    box.textContent = found[1] === ' ' ? '☐' : '☑';
    holder.prepend(box);
    item.classList.add('md-task');
  }
}

// <base> 在净化用的那份隔离文档里也会生效一下，触发页面策略的违规报告（进不了页面）；先改成不认识的标签，由白名单去掉。代码块里的 < 已经转义，碰不到。
const BASE = /<base\b/gi;

/** 给人看的网址：编过码的汉字写回原样。 */
const readable = (url: string): string => {
  try {
    return decodeURI(url);
  } catch {
    return url;
  }
};

/** 点得开的链接记下原文、写上去哪；打不开的（走出工作目录的也算）只留里面的字。没给 `dir` 时只看写法。 */
function links(root: DocumentFragment, dir: string | undefined): void {
  for (const link of root.querySelectorAll('a')) {
    const written = link.getAttribute('href');
    const target = written === null ? undefined : dir === undefined ? parseLink(written) : followLink(written, dir);
    if (written === null || !target) {
      link.replaceWith(...link.childNodes);
      continue;
    }
    link.setAttribute('data-link', written);
    link.setAttribute('href', target.kind === 'web' ? written : '#');
    link.setAttribute('title', target.kind === 'web' ? readable(describeLink(target)) : describeLink(target));
  }
}

/** 画出来的一块，和它在源码里的那一段。 */
export interface Block extends TextRange {
  element: Element;
}

/** Markdown → 可以放进页面的片段，和里面每一块的出处（按文档里的先后）。`dir`：文件所在的文件夹。 */
export function renderMarkdown(text: string, dir?: string): { fragment: DocumentFragment; blocks: Block[] } {
  const body = text.replace(FRONT_MATTER, '');
  password = word();
  const fragment = purifier.sanitize(renderer.render(body).replace(BASE, '<x-base'), CONFIG) as unknown as DocumentFragment;
  const starts = [text.length - body.length];
  for (let at = text.indexOf('\n', starts[0]); at >= 0; at = text.indexOf('\n', at + 1)) starts.push(at + 1);
  const blocks: Block[] = [];
  for (const element of fragment.querySelectorAll(`[${LINES}]`)) {
    const [, first, last] = element.getAttribute(LINES)!.split(':').map(Number);
    element.removeAttribute(LINES);
    const from = starts[first!];
    if (from === undefined) continue;
    const slice = text.slice(from, starts[last!] ?? text.length);
    blocks.push({ element, from, to: from + slice.trimEnd().length });
  }
  // 地址在净化时（还没进页面）就去掉了，这里只是换成说明文字。
  for (const image of fragment.querySelectorAll('img:not([src])')) {
    const words = document.createElement('span');
    words.className = 'md-image';
    words.textContent = image.getAttribute('alt') || '图片';
    image.replaceWith(words);
  }
  links(fragment, dir);
  checkboxes(fragment);
  // 宽表格自己横向滚，不撑开整页。
  for (const table of fragment.querySelectorAll('table')) {
    const frame = document.createElement('div');
    frame.className = 'md-table';
    table.replaceWith(frame);
    frame.append(table);
  }
  return { fragment, blocks };
}

/** `#…` 指的那一处在正文第几行（从 1 起）：`#L12` 是第 12 行，别的按标题找；没有回答 undefined。 */
export function lineOfPlace(text: string, place: string): number | undefined {
  const line = fragmentLine(place);
  if (line !== undefined) return line <= text.split('\n').length ? line : undefined;
  const slug = fragmentSlug(place);
  if (slug === '') return undefined;
  const { fragment, blocks } = renderMarkdown(text);
  const headings = [...fragment.querySelectorAll('h1, h2, h3, h4, h5, h6')];
  const at = headingIds(headings.map((heading) => heading.textContent ?? '')).indexOf(slug);
  const block = at < 0 ? undefined : blocks.findLast((one) => one.element.contains(headings[at]!));
  return block && text.slice(0, block.from).split('\n').length;
}

/** 一块里的字：画出来的每个文本节点从第几个字起，和源码那一段怎么对。 */
export interface Words {
  nodes: { node: Text; at: number }[];
  shown: string;
  /** 源码 → 画出来的；反过来的。 */
  out: readonly TextHunk[];
  back: readonly TextHunk[];
}

/** 链接的地址画不出来，却常和链接的字一样：比之前盖掉，免得对到地址上去。 */
const HIDDEN = /(?<=\]\()[^()\n]*(?=\))|(?<=\]:\s?)\S+/g;

const textsIn = (root: Node): Text[] => {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const found: Text[] = [];
  // 清单的方框、「和现在比」插进去的占位，都不是源码里的字。
  while (walker.nextNode()) if (!walker.currentNode.parentElement?.closest('.md-check, .md-gone')) found.push(walker.currentNode as Text);
  return found;
};

const QUOTED = 'md-quoted';
const POINTED = 'md-pointed';
const FOUND = 'md-found';
const FOUND_NOW = 'md-found-now';
/** 这几样各是一段：找字不跨过去。 */
const PIECE = 'p, li, h1, h2, h3, h4, h5, h6, td, th, pre, dt, dd, summary, blockquote, div';

/** 画出来的这一块和它在源码里的那一段（`source`）按字对起来。预览里的批注和看效果共用。 */
export function wordsIn(element: Element, source: string, hunks: TextTools['hunks'] | undefined): Words {
  const nodes: Words['nodes'] = [];
  let shown = '';
  for (const node of textsIn(element)) {
    nodes.push({ node, at: shown.length });
    shown += node.data;
  }
  const masked = source.replace(HIDDEN, (url) => '\0'.repeat(url.length));
  const out = apart(hunks?.(masked, shown) ?? [], masked, shown);
  return { nodes, shown, out, back: out.map(({ oldStart, oldEnd, newStart, newEnd }) => ({ oldStart: newStart, oldEnd: newEnd, newStart: oldStart, newEnd: oldEnd })) };
}

export interface Preview extends Sheet {
  readonly element: HTMLElement;
  /** 画这份文字；和画着的一样就不动。`mark`：放进页面以前在上面画记号，每次都重画。 */
  draw(text: string, mark?: (drawn: { fragment: DocumentFragment; blocks: readonly Block[] }) => void): void;
}

/** 两处记号之间只夹着一两个字时，比出来是连着一整处（`**和*` 换成了「和」）。画出来的字在源码那一段里只有一处的，拆成前后两处删掉的记号，中间那几个字就对得上。 */
function apart(hunks: readonly TextHunk[], source: string, shown: string): TextHunk[] {
  return hunks.flatMap((hunk) => {
    const [old, next] = [source.slice(hunk.oldStart, hunk.oldEnd), shown.slice(hunk.newStart, hunk.newEnd)];
    const at = next === '' ? -1 : old.indexOf(next);
    if (at < 0 || old.lastIndexOf(next) !== at) return [hunk];
    const [from, to] = [hunk.oldStart + at, hunk.oldStart + at + next.length];
    return [
      { oldStart: hunk.oldStart, oldEnd: from, newStart: hunk.newStart, newEnd: hunk.newStart },
      { oldStart: to, oldEnd: hunk.oldEnd, newStart: hunk.newEnd, newEnd: hunk.newEnd },
    ].filter((one) => one.oldEnd > one.oldStart);
  });
}

/** 预览那一块。`open(写法)`：人点了一个链接。`dir`：文件所在的文件夹。 */
export function createPreview(parent: HTMLElement, tools: TextTools | null, open: (href: string) => void, dir: string): Preview {
  const scroller = document.createElement('article');
  scroller.className = 'md-preview';
  scroller.tabIndex = 0;
  scroller.setAttribute('aria-label', '预览');
  const body = document.createElement('div');
  body.className = 'md-body';
  scroller.append(body);
  const rail = railIn(scroller);
  parent.append(scroller);

  let drawn: string | null = null;
  let marked = false;
  let blocks: Block[] = [];
  let lines: number[] = [];
  let words = new Map<Block, Words>();

  const wordsOf = (block: Block): Words => {
    let known = words.get(block);
    if (!known) {
      known = wordsIn(block.element, drawn!.slice(block.from, block.to), tools?.hunks.bind(tools));
      words.set(block, known);
    }
    return known;
  };
  /** 源码里这一处画在哪一块：最里面的那块；正好在两块之间（空行、整段 HTML）算前一块。 */
  const blockAt = (at: number): Block | undefined => {
    let best: Block | undefined;
    for (const block of blocks) {
      if (block.from > at) break;
      if (!best || at <= block.to || best.to < at) best = block;
    }
    return best ?? blocks[0];
  };
  const spotAt = ({ nodes, shown }: Words, at: number, end: boolean): [Text, number] | null => {
    const found = nodes.findLast((one) => (end ? one.at < at : one.at <= at)) ?? nodes[0];
    return found && shown !== '' ? [found.node, Math.min(found.node.length, Math.max(0, at - found.at))] : null;
  };
  /** 源码里的一段画在哪（浏览器的 Range）。 */
  const toPage = ({ from, to }: TextRange): Range | null => {
    if (!tools) return null;
    const [first, last] = [blockAt(from), blockAt(to)];
    if (!first || !last) return null;
    const [a, b] = [wordsOf(first), wordsOf(last)];
    const size = (block: Block): number => block.to - block.from;
    const start = tools.follow({ from: Math.min(size(first), from - first.from), to: size(first) }, a.out)?.from ?? a.shown.length;
    const end = tools.follow({ from: 0, to: Math.min(size(last), Math.max(0, to - last.from)) }, b.out)?.to ?? 0;
    const [head, tail] = [spotAt(a, start, false), spotAt(b, end, true)];
    if (!head || !tail) return null;
    const range = document.createRange();
    range.setStart(...head);
    range.setEnd(...tail);
    return range.collapsed ? null : range;
  };
  /** 选中的字是源码里的哪一段。每一头都要能对过去再对回来；对不上就退到那一整块。 */
  const toSource = (range: Range): TextRange | null => {
    if (!tools) return null;
    const picked = textsIn(body).flatMap((node) => {
      if (!range.intersectsNode(node)) return [];
      const start = node === range.startContainer ? range.startOffset : 0;
      const text = node.data.slice(start, node === range.endContainer ? range.endOffset : node.length);
      return text.trim() === '' ? [] : [{ node, start: start + text.length - text.trimStart().length, end: start + text.trimEnd().length }];
    });
    const side = (node: Text, offset: number, end: boolean): { exact: number | null; block: Block } | null => {
      const block = blocks.findLast((one) => one.element.contains(node));
      if (!block) return null;
      const { nodes, shown, out, back } = wordsOf(block);
      const at = (nodes.find((one) => one.node === node)?.at ?? 0) + offset;
      const here = end ? { from: at - 1, to: at } : { from: at, to: at + 1 };
      const there = tools.follow(here, back);
      const again = there && tools.follow(there, out);
      const kept = there && again?.from === here.from && again.to === here.to && drawn!.slice(block.from + there.from, block.from + there.to) === shown.slice(here.from, here.to);
      return { exact: kept ? block.from + (end ? there.to : there.from) : null, block };
    };
    const [head, tail] = [picked[0], picked.at(-1)];
    const start = head && side(head.node, head.start, false);
    const end = tail && side(tail.node, tail.end, true);
    if (!start || !end) return null;
    const exact = start.exact !== null && end.exact !== null && end.exact > start.exact;
    return exact ? { from: start.exact!, to: end.exact! } : { from: start.block.from, to: end.block.to };
  };

  /** 顶上留的白：左上、右上浮着的那两块占着它，看得见的从它下面算起。 */
  const lead = (): number => parseFloat(getComputedStyle(scroller).paddingTop) || 0;
  const edge = (): number => scroller.getBoundingClientRect().top + lead();
  const lineOf = (at: number): number => {
    let [low, high] = [0, lines.length];
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (lines[middle]! <= at) low = middle;
      else high = middle;
    }
    return low + 1;
  };

  /** 画出来的字接成一串，找字用：每个文本节点从第几个字起。段和段之间隔一个换不到的字。 */
  const spelled = (): { text: string; nodes: { node: Text; at: number }[] } => {
    let text = '';
    let last: Element | null = null;
    const nodes = textsIn(body).map((node) => {
      const piece = node.parentElement!.closest(PIECE);
      if (piece !== last) text += '\0';
      last = piece;
      const at = text.length;
      text += node.data;
      return { node, at };
    });
    return { text, nodes };
  };
  let places: Range[] = [];

  const click = (event: Event): void => {
    const link = (event.target as Element).closest('a');
    if (!link) return;
    // 视图的框里跳走就回不来了：一律拦下，去哪交给 `open`。
    event.preventDefault();
    const written = link.getAttribute('data-link');
    if (event.type === 'click' && written !== null) open(written);
  };
  scroller.addEventListener('click', click);
  scroller.addEventListener('auxclick', click);

  return {
    element: scroller,
    scroller,
    rail,
    draw(text, mark) {
      if (text === drawn && !mark && !marked) return;
      const { fragment, blocks: next } = renderMarkdown(text, dir);
      mark?.({ fragment, blocks: next });
      marked = Boolean(mark);
      drawn = text;
      blocks = next;
      words = new Map();
      lines = [0];
      for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) lines.push(at + 1);
      body.replaceChildren(fragment);
    },
    box(range) {
      const page = toPage(range);
      const rects = page && [...page.getClientRects()].filter((rect) => rect.width > 0);
      const all: readonly Box[] = rects && rects.length > 0 ? rects : [blockAt(range.from)?.element.getBoundingClientRect()].filter((rect) => rect !== undefined);
      if (all.length === 0) return null;
      return { left: Math.min(...all.map((rect) => rect.left)), top: Math.min(...all.map((rect) => rect.top)), right: Math.max(...all.map((rect) => rect.right)), bottom: Math.max(...all.map((rect) => rect.bottom)) };
    },
    reading() {
      if (scroller.scrollTop <= 1) return 1;
      const top = edge();
      let best: { block: Block; rect: DOMRect } | undefined;
      for (const block of blocks) {
        const rect = block.element.getBoundingClientRect();
        if (rect.top > top + 1) break;
        best = { block, rect };
      }
      if (!best) return 1;
      const { block, rect } = best;
      const [first, last] = [lineOf(block.from), lineOf(block.to) + 1];
      return first + (last - first) * Math.min(0.999, Math.max(0, (top - rect.top) / Math.max(1, rect.height)));
    },
    read(line) {
      const block = line <= 1 ? undefined : blockAt(lines[Math.min(lines.length, Math.floor(line)) - 1]!);
      if (!block) {
        scroller.scrollTop = 0;
        return;
      }
      const rect = block.element.getBoundingClientRect();
      const [first, last] = [lineOf(block.from), lineOf(block.to) + 1];
      scroller.scrollTop += rect.top + rect.height * Math.min(1, Math.max(0, (line - first) / (last - first))) - edge();
    },
    put(at, y) {
      const box = this.box({ from: at, to: at + 1 });
      if (box) scroller.scrollTop += box.top - y;
    },
    under(x, y) {
      const node = document.elementFromPoint(x, y);
      const block = node && body.contains(node) ? blocks.findLast((one) => one.element.contains(node)) : undefined;
      return block ? { from: block.from, to: Math.min(block.to, block.from + 1) } : null;
    },
    hold(range) {
      const { top, bottom } = scroller.getBoundingClientRect();
      let height = (): number | undefined => (range ? this.box(range)?.top : undefined);
      let was = height();
      /** 认的是哪一块；认的是一段字的时候没有。 */
      let mark: BlockMark | undefined;
      if (was === undefined || was < top || was > bottom) {
        mark = blockMark(blocks.find((block) => block.element.getBoundingClientRect().bottom > top + lead()), blockAt);
        height = () => mark?.element()?.getBoundingClientRect().top;
        was = height();
      }
      const go = (): void => {
        const now = height();
        if (was !== undefined && now !== undefined) scroller.scrollTop += now - was;
      };
      // 预览按画出来的元素认：正文改了重画，跟过改动的那一处按正文位置再认（`block-mark.ts`）。
      return Object.assign(go, {
        still: () => {
          const now = height();
          return was !== undefined && now !== undefined && Math.abs(now - was) <= 8;
        },
        map: (changes: ChangeDesc) => mark?.map(changes),
        where: (): Where | null => {
          const own = height();
          if (!mark || was === undefined || own === undefined) return null;
          return {
            at: mark.from(),
            height: (p) => {
              const there = blockAt(p)?.element.getBoundingClientRect().top;
              return there === undefined ? undefined : was - top + there - own;
            },
          };
        },
      });
    },
    light(range) {
      const marks = window.CSS?.highlights;
      const page = range && toPage(range);
      if (page) marks?.set(QUOTED, new Highlight(page));
      else marks?.delete(QUOTED);
    },
    point(ranges) {
      const marks = window.CSS?.highlights;
      const pages = ranges.map(toPage).filter((page) => page !== null);
      if (pages.length > 0) marks?.set(POINTED, new Highlight(...pages));
      else marks?.delete(POINTED);
    },
    tail({ to }) {
      const element = blockAt(Math.max(0, to - 1))?.element;
      if (!element) return null;
      const range = document.createRange();
      range.selectNodeContents(element);
      const last = [...range.getClientRects()].findLast((rect) => rect.width > 0);
      // 正文右边留的白也能用；表格、代码块里右边是别的格子。
      const right = element.closest('.md-table, pre') ? element.getBoundingClientRect().right : scroller.getBoundingClientRect().left + scroller.clientWidth - 8;
      return last && last.right < right ? { left: last.right, top: last.top, right, bottom: last.bottom } : null;
    },
    lines(top, bottom) {
      let [from, to]: [Block | undefined, Block | undefined] = [undefined, undefined];
      for (const block of blocks) {
        const rect = block.element.getBoundingClientRect();
        if (rect.top >= bottom) break;
        if (rect.bottom > top) [from, to] = [from ?? block, to && to.to > block.to ? to : block];
      }
      return from && to ? { from: lineOf(from.from), to: lineOf(Math.max(from.from, to.to - 1)) } : { from: 1, to: 1 };
    },
    seek(words) {
      const { text, nodes } = words.trim() === '' ? { text: '', nodes: [] } : spelled();
      const found = placesOf(text, words);
      let k = 0;
      /** 第 `at` 个字在哪个节点；从前往后问。 */
      const nodeAt = (at: number, end: boolean): [Text, number] => {
        while (k + 1 < nodes.length && (end ? nodes[k + 1]!.at < at : nodes[k + 1]!.at <= at)) k += 1;
        return [nodes[k]!.node, at - nodes[k]!.at];
      };
      places = found.map(([from, to]) => {
        const range = document.createRange();
        range.setStart(...nodeAt(from, false));
        range.setEnd(...nodeAt(to, true));
        return range;
      });
      const marks = window.CSS?.highlights;
      if (places.length > 0) marks?.set(FOUND, new Highlight(...places));
      else marks?.delete(FOUND);
      marks?.delete(FOUND_NOW);
      return found.map(([from]) => from);
    },
    go(n, sight) {
      const place = places[n];
      const marks = window.CSS?.highlights;
      if (!place) return void marks?.delete(FOUND_NOW);
      const now = new Highlight(place);
      now.priority = 1;
      marks?.set(FOUND_NOW, now);
      if (!sight) return;
      const holder = place.startContainer.parentElement!;
      for (let fold = holder.closest('details:not([open])'); fold; fold = fold.parentElement!.closest('details:not([open])')) (fold as HTMLDetailsElement).open = true;
      // 横着滚的表格、代码块：先让它左右露出来。
      const frame = holder.closest('.md-table, pre');
      const inside = frame?.getBoundingClientRect();
      const { left, right } = place.getBoundingClientRect();
      if (frame && inside && (left < inside.left || right > inside.right)) frame.scrollLeft += left - inside.left - inside.width * FOUND_AT;
      const { top, bottom } = place.getBoundingClientRect();
      if (top < sight.top || bottom > sight.bottom) scroller.scrollTop += top - (sight.top + (sight.bottom - sight.top) * FOUND_AT);
    },
    sight(y) {
      const { text, nodes } = spelled();
      const range = document.createRange();
      const first = nodes.find(({ node }) => {
        range.selectNodeContents(node);
        return range.getBoundingClientRect().bottom > y;
      });
      return first?.at ?? text.length;
    },
    selected() {
      const selection = document.getSelection();
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
      const range = selection.getRangeAt(0);
      return body.contains(range.commonAncestorContainer) ? toSource(range) : null;
    },
  };
}
