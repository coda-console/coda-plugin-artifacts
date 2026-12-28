// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 把一段 Markdown 排成可以放进页面的样子：markdown-it 出 HTML，DOMPurify 按白名单留标签和属性。文档编辑器的预览、白板上的文档卡都用它。
 * 样子在同一个文件夹：content.css 是各样东西怎么排，颜色由外面给 `--md-*`；paper.css 自己带全，放进影子树里用。两份都认外面那一层的 class="md-preview"。
 *
 * 文档可能是别人写的，也可能是助手从网上抄来的，所以不靠平台的沙箱兜底：脚本、样式、表单、嵌套框、事件属性一概不留；
 * 图片只留内嵌的（data:），别的换成它的说明文字，不发请求；不留 class、id，免得冒充界面或顶掉页面里的名字。
 * 链接只留认得的几类（`protocol/link-target`），别的只剩字；只有网页的地址写进 `href`，别的写 `#`、原文记在 `data-link`，页面自己怎么也跳不走。
 *
 * 画出来的每一块记着它是源码的哪几行（markdown-it 知道）。行号经一个属性带过净化，前面有每次随机的口令：文档里自己写的同名属性没有口令，
 * 照样去掉；用完就从页面上拿掉。
 */
import DOMPurify, { type Config } from 'dompurify';
import MarkdownIt from 'markdown-it';
import { describeLink, followLink, parseLink } from '@openartifactsai/protocol/link-target';
import type { TextRange } from '@openartifactsai/runtime';
import type { Drawer } from './drawers.ts';
import { frontMatterEnd } from './front-matter.ts';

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
/** 这一次的围栏：从第几行起 → 写的是什么。 */
let fences = new Map<number, { lang: string; code: string }>();
renderer.core.ruler.push('source-lines', ({ tokens }) => {
  fences = new Map(tokens.flatMap(({ type, map, info, content }) => (type === 'fence' && map ? [[map[0], { lang: info.trim().split(/\s+/)[0]!.toLowerCase(), code: content }]] : [])));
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

/** 会画成图的围栏：语言 → 画它的。用到才载入。放在这里，没有图的文档和卡片一个文件都不多取。 */
export const DRAWERS: Record<string, () => Promise<Drawer>> = {
  mermaid: async () => (await import('./mermaid/index.ts')).drawer,
};

/** 画出来的一块，和它在源码里的那一段。 */
export interface Block extends TextRange {
  element: Element;
  /** 围栏里写的。`range`：代码里的一段在文档的哪里；围栏缩进着、在引用里而跨了行的，两边字对不上，是 null。 */
  fence?: { lang: string; code: string; range(from: number, to: number): TextRange | null };
}

/** `code` 是文档从第 `first` 行起的一段：每一行都是那一行的结尾。 */
function rangeIn(text: string, starts: readonly number[], first: number, code: string): (from: number, to: number) => TextRange | null {
  const rows = code.split('\n');
  let at = 0;
  const lines = rows.map((row, n) => {
    const start = starts[first + n] ?? text.length;
    const end = (starts[first + n + 1] ?? text.length + 1) - 1;
    const line = { at, from: Math.max(start, end - row.length) };
    at += row.length + 1;
    return line;
  });
  const place = (n: number): number => {
    const line = lines.findLast((one) => one.at <= n)!;
    return line.from + n - line.at;
  };
  return (from, to) => {
    const range = { from: place(from), to: place(to) };
    return to > from && text.slice(range.from, range.to) === code.slice(from, to) ? range : null;
  };
}

/** Markdown → 可以放进页面的片段，和里面每一块的出处（按文档里的先后）。`dir`：文件所在的文件夹；不给时链接只看写法。`from`：正文从哪起；只给了一截正文时是 0。 */
export function drawPaper(text: string, dir?: string, from = frontMatterEnd(text)): { fragment: DocumentFragment; blocks: Block[] } {
  const body = text.slice(from);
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
    const block: Block = { element, from, to: from + slice.trimEnd().length };
    const fence = element.nodeName === 'CODE' ? fences.get(first!) : undefined;
    if (fence) {
      block.fence = { ...fence, range: rangeIn(text, starts, first! + 1, fence.code) };
      // 会换成图的（figures.ts）外面多一层：源码藏起来以后，这一块还在，量得出来。
      if (Object.hasOwn(DRAWERS, fence.lang)) {
        block.element = document.createElement('div');
        block.element.className = 'md-figure';
        element.parentElement!.replaceWith(block.element);
        block.element.append(element.parentElement!);
      }
    }
    blocks.push(block);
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
