// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 预览：排版和净化在 editor-kit 的 paper（白板上的文档卡也用它），这里管放进页面以后的事。
 * 每一块在源码里是哪一段由 paper 给，块里面再按差异对到字：批注的标记、选字新开、来回切换时停在原处都靠它。
 * 写成源码的图（```mermaid）由 paper 的 figures 画：位置按格子认，点一格等于选中它在源码里的那几个字。
 */
import { touchLayout } from '@openartifactsai/editor-kit/chrome/facts';
import type { FrameHost } from '@openartifactsai/editor-kit/frame';
import { drawPaper, type Block } from '@openartifactsai/editor-kit/paper';
import { createFigures } from '@openartifactsai/editor-kit/paper/figures';
import { placeOf } from '@openartifactsai/editor-kit/paper/headings';
import type { TextHunk, TextRange, TextTools } from '@openartifactsai/runtime';
import type { ChangeDesc } from '@codemirror/state';
import { blockMark, type BlockMark } from './block-mark.ts';
import { placesOf } from './find.ts';
import { FOUND_AT, railIn, type Box, type Sheet, type Where } from './sheet.ts';
import { rangesOf, sameRange } from './tracker.ts';

/** `#…` 指的那一处在正文第几行（从 1 起）；没有回答 undefined。白板上的文档卡问的是同一个函数。 */
export const lineOfPlace = (text: string, place: string): number | undefined => placeOf(text, place)?.line;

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
  // 清单的方框、「和现在比」插进去的占位、画出来的图，都不是源码里的字。
  while (walker.nextNode()) if (!walker.currentNode.parentElement?.closest('.md-check, .md-gone, .md-figure-view, .md-figure-say')) found.push(walker.currentNode as Text);
  return found;
};

const QUOTED = 'md-quoted';
const QUOTED_MAIN = 'md-quoted-main';
const POINTED = 'md-pointed';
const FOUND = 'md-found';
const FOUND_NOW = 'md-found-now';
/** 这几样各是一段：找字不跨过去。 */
/** 点一下说的是哪一整样，从里往外找。 */
const WHOLE = 'p, li, h1, h2, h3, h4, h5, h6, td, th, pre, dt, dd, summary';
const IMAGE = 'img, .md-image';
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
  /** 点中的那一格不算选着了。 */
  unpick(): void;
  stop(): void;
}

export interface PreviewOptions {
  /** 人点了一个链接。 */
  open(href: string): void;
  /** 文件所在的文件夹。 */
  dir: string;
  /** 起跑记录那几句（宿主的 `starts` 能力）。 */
  starts(): Promise<FrameHost | null>;
  /** 画好了图、换了高矮：`change` 里动正文，不是人动的。 */
  reflow?(change: () => void): void;
  /** 点了图上的一格（或整张图），或者点中的不算了：`selected()` 的回答变了。不给就不认点。 */
  onPick?(): void;
  /** 正在一处一处加减：点图说的是整张（归 {@link Sheet.piece}），链接不打开。 */
  adding?(): boolean;
}

/** 滚动停下来这么久才算停，毫秒。 */
const ROLLING_MS = 150;
/** 按下到松开挪了不到这么多像素算点。 */
const TAP = 6;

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

/** 重画前后认同一块：上一次那一块的开头，跟着改过的地方走到了这一块的开头。写成源码的图还要看源码留下了一半没有，不然是换成了另一张。要问了才去比。 */
export function following(tools: TextTools | null): { next(text: string): void; same(old: Block, next: Block): boolean } {
  let [was, now]: (string | null)[] = [null, null];
  let hunks: readonly TextHunk[] | null = null;
  return {
    next(text) {
      [was, now, hunks] = [now, text, null];
    },
    same(old, next) {
      if (!tools || was === null || now === null) return false;
      hunks ??= tools.hunks(was, now);
      if (tools.follow({ from: old.from, to: old.from + 1 }, hunks)?.from !== next.from) return false;
      if (!old.fence || !next.fence) return true;
      const [before, after] = [old.fence.code, next.fence.code];
      const gone = tools.hunks(before, after).reduce((sum, { oldStart, oldEnd }) => sum + oldEnd - oldStart, 0);
      return (before.length - gone) * 2 >= Math.min(before.length, after.length);
    },
  };
}

/** 预览那一块。 */
export function createPreview(parent: HTMLElement, tools: TextTools | null, { open, dir, starts, reflow = (change) => change(), onPick, adding = () => false }: PreviewOptions): Preview {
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
  /** 会画成图的那几块。 */
  let drawnBlocks: Block[] = [];
  let lines: number[] = [];
  let words = new Map<Block, Words>();

  /** 点中的图上那一格，在源码里的。 */
  let tapped: TextRange | null = null;
  let held = false;
  let rolled = -Infinity;
  const follow = following(tools);
  const figures = createFigures({
    scroller,
    body,
    lead: () => lead(),
    busy: () => held || performance.now() - rolled < ROLLING_MS || scroller.clientWidth === 0,
    follows: follow.same,
    reflow,
    starts,
    spot: (range) => toPage(range)?.getBoundingClientRect() ?? null,
    swapping({ element }) {
      const selection = document.getSelection();
      const pre = element.querySelector('pre')!;
      if (!onPick || !selection || selection.isCollapsed || !pre.contains(selection.anchorNode) || !pre.contains(selection.focusNode)) return;
      const range = toSource(selection.getRangeAt(0));
      selection.removeAllRanges();
      pick(range);
    },
  });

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

  /** 一张图片在源码里的 `![…](…)`；一块里有几张按先后对，数对不上（写成 `<img>` 的）就是那一整块。 */
  const imageRange = (image: Element): TextRange | null => {
    const block = blocks.findLast((one) => one.element.contains(image));
    if (!block) return null;
    const written = [...drawn!.slice(block.from, block.to).matchAll(/!\[(?:[^\]\\]|\\.)*\]\((?:[^()\\]|\\.|\([^()]*\))*\)/g)];
    const all = [...block.element.querySelectorAll(IMAGE)];
    const mine = written.length === all.length ? written[all.indexOf(image)] : undefined;
    return mine ? { from: block.from + mine.index, to: block.from + mine.index + mine[0].length } : { from: block.from, to: block.to };
  };
  /** 说的正好是一张图片时，画着的那一张。 */
  const imageOf = (range: TextRange): Element | undefined => {
    const block = blockAt(range.from);
    return block && [...block.element.querySelectorAll(IMAGE)].find((one) => sameRange(range, imageRange(one)));
  };
  const covers = ({ left, top, right, bottom }: Box, x: number, y: number): boolean => x >= left && x <= right && y >= top && y <= bottom;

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
  /** 找到的这一处在写成图的那一段里的话，是源码的哪一段。图还没画好也算：画好了才描得上圈。 */
  const inFigure = (place: Range): TextRange | null => {
    const block = drawnBlocks.find((one) => one.element.contains(place.startContainer));
    if (!block) return null;
    const { nodes } = wordsOf(block);
    const at = (node: Node, offset: number): number => (nodes.find((one) => one.node === node)?.at ?? 0) + offset;
    return block.fence!.range(at(place.startContainer, place.startOffset), at(place.endContainer, place.endOffset)) ?? block;
  };

  const pick = (range: TextRange | null): void => {
    if (range === tapped) return;
    tapped = range;
    figures.ring('picked', range ? [range] : []);
    onPick?.();
  };
  let pressed = { x: 0, y: 0 };
  const down = (event: PointerEvent): void => {
    held = true;
    pressed = { x: event.clientX, y: event.clientY };
    if (tapped) {
      tapped = null;
      figures.ring('picked', []);
    }
  };
  const up = (): void => void (held = false);
  const tap = (event: MouseEvent): void => {
    if (!onPick || adding() || Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > TAP || !(document.getSelection()?.isCollapsed ?? true)) return;
    const range = figures.at(event.target as Element, event.clientX, event.clientY);
    if (range) pick(range);
  };
  const roll = (): void => void (rolled = performance.now());
  scroller.addEventListener('pointerdown', down);
  scroller.addEventListener('click', tap);
  scroller.addEventListener('scroll', roll, { passive: true, capture: true });
  for (const type of ['pointerup', 'pointercancel'] as const) document.addEventListener(type, up, true);

  const click = (event: Event): void => {
    const link = (event.target as Element).closest('a');
    if (!link) return;
    // 视图的框里跳走就回不来了：一律拦下，去哪交给 `open`。
    event.preventDefault();
    const written = link.getAttribute('data-link');
    if (event.type === 'click' && written !== null && !adding()) open(written);
  };
  scroller.addEventListener('click', click);
  scroller.addEventListener('auxclick', click);

  return {
    element: scroller,
    scroller,
    rail,
    draw(text, mark) {
      if (text === drawn && !mark && !marked) return;
      const { fragment, blocks: next } = drawPaper(text, dir);
      mark?.({ fragment, blocks: next });
      marked = Boolean(mark);
      follow.next(text);
      drawn = text;
      blocks = next;
      drawnBlocks = blocks.filter((one) => one.element.className === 'md-figure');
      words = new Map();
      lines = [0];
      for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) lines.push(at + 1);
      // 重画了，选着的字没了，点中的格子也一样。
      if (tapped) queueMicrotask(() => pick(null));
      figures.show(blocks);
      body.replaceChildren(fragment);
      figures.laid();
    },
    unpick: () => pick(null),
    stop() {
      figures.stop();
      for (const type of ['pointerup', 'pointercancel'] as const) document.removeEventListener(type, up, true);
    },
    box(range) {
      const drawnIn = figures.box(range) ?? imageOf(range)?.getBoundingClientRect();
      if (drawnIn) return drawnIn;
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
    piece(x, y) {
      const node = document.elementFromPoint(x, y);
      if (!node || node === body || !body.contains(node)) return null;
      const figure = drawnBlocks.find((one) => one.element.contains(node));
      if (figure) return { from: figure.from, to: figure.to };
      const image = node.closest(IMAGE);
      if (image) return imageRange(image);
      const element = node.closest(WHOLE) ?? blocks.findLast((one) => one.element.contains(node))?.element;
      if (!element || !body.contains(element)) return null;
      const range = document.createRange();
      range.selectNodeContents(element);
      // 列表的一项只到它自己的字，套在里面的几项另算。
      const inner = element.matches('li') ? element.querySelector('ul, ol') : null;
      if (inner) range.setEndBefore(inner);
      return toSource(range);
    },
    onWords(range, x, y) {
      const pictured = figures.box(range) ?? imageOf(range)?.getBoundingClientRect();
      if (pictured) return covers(pictured, x, y);
      return [...(toPage(range)?.getClientRects() ?? [])].some((one) => covers(one, x, y));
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
    light(range, main = null) {
      const marks = window.CSS?.highlights;
      const all = rangesOf(range);
      figures.ring('quoted', all);
      const shown = main ?? (all.length === 1 ? all[0]! : null);
      if (shown) figures.reveal(shown);
      for (const old of body.querySelectorAll('.md-image-lit')) old.classList.remove('md-image-lit');
      const images = all.map(imageOf);
      for (const image of images) image?.classList.add('md-image-lit');
      const pages = all.flatMap((one, n) => (images[n] ? [] : [{ page: toPage(one), deep: sameRange(one, main) }]));
      for (const [name, deep] of [[QUOTED, false], [QUOTED_MAIN, true]] as const) {
        const own = pages.flatMap((one) => (one.page && one.deep === deep ? [one.page] : []));
        if (own.length > 0) marks?.set(name, new Highlight(...own));
        else marks?.delete(name);
      }
    },
    point(ranges) {
      const marks = window.CSS?.highlights;
      figures.ring('pointed', ranges);
      const pages = ranges.map(toPage).filter((page) => page !== null);
      if (pages.length > 0) marks?.set(POINTED, new Highlight(...pages));
      else marks?.delete(POINTED);
    },
    tail({ to }) {
      const element = blockAt(Math.max(0, to - 1))?.element;
      // 图里没有「这一行右边空着的地方」。
      if (!element || figures.box({ from: Math.max(0, to - 1), to })) return null;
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
      figures.ring('found', places.flatMap((place) => inFigure(place) ?? []));
      figures.ring('found-now', []);
      if (places.length > 0) marks?.set(FOUND, new Highlight(...places));
      else marks?.delete(FOUND);
      marks?.delete(FOUND_NOW);
      return found.map(([from]) => from);
    },
    go(n, sight) {
      const place = places[n];
      const marks = window.CSS?.highlights;
      const spot = place && inFigure(place);
      figures.ring('found-now', spot ? [spot] : []);
      if (!place) return void marks?.delete(FOUND_NOW);
      const now = new Highlight(place);
      now.priority = 1;
      marks?.set(FOUND_NOW, now);
      if (!sight) return;
      const holder = place.startContainer.parentElement!;
      for (let fold = holder.closest('details:not([open])'); fold; fold = fold.parentElement!.closest('details:not([open])')) (fold as HTMLDetailsElement).open = true;
      if (spot) figures.reveal(spot);
      // 横着滚的表格、代码块：先让它左右露出来。
      const frame = holder.closest('.md-table, pre');
      const inside = frame?.getBoundingClientRect();
      const { left, right } = place.getBoundingClientRect();
      const inDrawn = spot && figures.box(spot);
      if (!inDrawn && frame && inside && (left < inside.left || right > inside.right)) frame.scrollLeft += left - inside.left - inside.width * FOUND_AT;
      const { top, bottom } = inDrawn ?? place.getBoundingClientRect();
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
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) return tapped;
      const range = selection.getRangeAt(0);
      // 手指拖两头，常常一头拖到正文外面：照落在正文里的那一截算；一个字都不在正文里的不算。鼠标的照旧，整段都在正文里才算。
      return touchLayout() || body.contains(range.commonAncestorContainer) ? toSource(range) : null;
    },
  };
}
