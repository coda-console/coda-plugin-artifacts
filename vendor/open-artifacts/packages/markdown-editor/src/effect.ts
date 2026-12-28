// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 可调面板看效果时的画法。算什么、改过哪几处都是宿主给的（`ProposalEffectView`），这里只画和收起：
 *
 * - 编辑里：另一份只读的正文盖在真的那份上面。真的那份一个字不动，撤销、同步、光标都不受影响。
 * - 预览里：同样盖一份在真的预览上面：把效果渲染出来，和现在的样子逐块比，改过的块做记号（`preview-marks.ts`）。
 *   真的预览不动，批注量位置、记行号照旧。
 * - 换上、收起时滚动停在同一处内容上。改动都不在眼前时给一个小标签，点了才过去。
 */
import { EditorState, StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { PRESSABLE } from '@openartifactsai/editor-kit/chrome/facts';
import type { FrameHost } from '@openartifactsai/editor-kit/frame';
import { drawPaper, type Block } from '@openartifactsai/editor-kit/paper';
import { createFigures } from '@openartifactsai/editor-kit/paper/figures';
import type { EffectMarks, ProposalEffectView, TextRange, TextTools } from '@openartifactsai/runtime';
import { DELETED, EFFECT } from './choices.ts';
import { look } from './editor.ts';
import { apart, createOutlines, governed, onto, type TextSpot } from './outlines.ts';
import type { TextOutlined } from './panel.ts';
import { cellsOf } from './paragraphs.ts';
import { markPreview, type Say } from './preview-marks.ts';
import { following } from './preview.ts';
import type { Box } from './sheet.ts';

export const setMarks = StateEffect.define<DecorationSet>();
export const markField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    let next = value.map(tr.changes);
    for (const effect of tr.effects) if (effect.is(setMarks)) next = effect.value;
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** 划掉的原文：`block` 时自己占几行，否则夹在行里。只画，不进那一份的文字。 */
class Struck extends WidgetType {
  constructor(
    readonly text: string,
    readonly block: boolean,
  ) {
    super();
  }
  override eq(other: Struck): boolean {
    return other.text === this.text && other.block === this.block;
  }
  override get estimatedHeight(): number {
    return this.block ? this.text.split('\n').length * 28 : -1;
  }
  toDOM(): HTMLElement {
    const node = document.createElement(this.block ? 'div' : 'del');
    node.className = this.block ? 'md-struck' : 'md-struck-in';
    if (!this.block) node.textContent = this.text;
    else
      for (const line of this.text.split('\n')) {
        const row = node.appendChild(document.createElement('div'));
        row.className = 'cm-line';
        row.appendChild(document.createElement('del')).textContent = line;
      }
    return node;
  }
}

/** 整行、整节删掉的地方：一行占位。只画，不进那一份的文字，选不中。 */
class Gone extends WidgetType {
  constructor(readonly words: string) {
    super();
  }
  override eq(other: Gone): boolean {
    return other.words === this.words;
  }
  override get estimatedHeight(): number {
    return 28;
  }
  toDOM(): HTMLElement {
    const node = document.createElement('div');
    node.className = 'md-gone';
    node.textContent = this.words;
    return node;
  }
}

const graphemes = new Intl.Segmenter();
/** 按下到抬起挪了不到这么多像素算点一下。 */
export const TAP = 4;

/** 把记号画成编辑器里的装饰。`say`：占位上写什么。 */
export function decorate(state: EditorState, { added, gaps, cuts, gone, struck }: EffectMarks, say: Say = EFFECT.gone): DecorationSet {
  const { doc } = state;
  const out = [];
  for (const [from, to] of added) out.push(Decoration.mark({ class: 'md-new' }).range(from, to));
  // 删字的记号借旁边那个字画（不占宽度，折行和没有记号时一样）：后面有字借后面的，在行尾借前面的。
  for (const at of cuts) {
    const line = doc.lineAt(Math.min(at, doc.length));
    const [before, after] = [line.text.slice(0, at - line.from), line.text.slice(at - line.from)];
    if (after !== '') out.push(Decoration.mark({ class: 'md-cut' }).range(at, at + [...graphemes.segment(after)][0]!.segment.length));
    else if (before !== '') out.push(Decoration.mark({ class: 'md-cut-after' }).range(at - [...graphemes.segment(before)].at(-1)!.segment.length, at));
  }
  for (const { at, title, lines } of gone) {
    const below = at < doc.length || doc.length === 0;
    out.push(Decoration.widget({ widget: new Gone(say(title, lines)), block: true, side: below ? -1 : 1 }).range(Math.min(at, doc.length)));
  }
  for (const at of gaps) {
    const below = at < doc.length || doc.length === 0;
    out.push(Decoration.line({ class: below ? 'md-gap' : 'md-gap-end' }).range(doc.lineAt(Math.min(at, doc.length)).from));
  }
  for (const { at, text, block } of struck) {
    const side = !block || at < doc.length || doc.length === 0 ? -1 : 1;
    out.push(Decoration.widget({ widget: new Struck(text, block), block, side }).range(Math.min(at, doc.length)));
  }
  return Decoration.set(out, true);
}

type Hunks = EffectMarks['hunks'];
/** 第 `line` 行（从 0 数）在另一份里是第几行；落在改动块里的取那一块的开头一带。 */
function across(line: number, hunks: Hunks, back: boolean): number {
  let shift = 0;
  for (const hunk of hunks) {
    const [from, fromEnd, to, toEnd] = back ? [hunk.bs, hunk.be, hunk.as, hunk.ae] : [hunk.as, hunk.ae, hunk.bs, hunk.be];
    if (line < from) break;
    if (line < fromEnd) return to + Math.min(line - from, Math.max(0, toEnd - to - 1));
    shift = toEnd - fromEnd;
  }
  return line + shift;
}

/** 最上面那一行（从 0 数）和它已经滚上去多少。 */
function topOf(view: EditorView): { line: number; offset: number } {
  const top = view.scrollDOM.scrollTop - view.documentPadding.top;
  const block = view.lineBlockAtHeight(Math.max(0, top));
  return { line: view.state.doc.lineAt(block.from).number - 1, offset: Math.max(0, top - block.top) };
}

/**
 * 问一声位置，编辑器就当场量好行高、滚到位。不问要等下一帧：机器慢时那一帧可能隔上一两百毫秒，这中间人滚过的会被拉回来。
 */
const settle = (view: EditorView): void => void view.coordsAtPos(0);

function scrollTo(view: EditorView, { line, offset }: { line: number; offset: number }): void {
  const { doc } = view.state;
  if (line <= 0 && offset === 0) view.scrollDOM.scrollTop = 0;
  else view.dispatch({ effects: EditorView.scrollIntoView(doc.line(Math.max(1, Math.min(doc.lines, line + 1))).from, { y: 'start', yMargin: -offset }) });
  settle(view);
}

/** 第 `line` 行（原文里的，从 0 数）在另一份里是不是整个没了。 */
const goneIn = (line: number, hunks: Hunks): boolean => hunks.some((hunk) => line >= hunk.as && line < hunk.ae && line - hunk.as >= hunk.be - hunk.bs);

/** 换内容时按它对齐的那一行：原文第几行，和它在屏幕上多高（相对滚动框顶）。 */
interface Anchor {
  line: number;
  y: number;
}

/**
 * 从最上面起，第一个换完还在的行。`old`、`next` 是原文到现在画着的、到要画的改动。在开头、或眼前的全要没了回答 `null`。
 * 按最上面那一行记不行：它要是被删了，别的字就跟着挪。
 */
function anchorIn(view: EditorView, old: Hunks, next: Hunks): Anchor | null {
  const scroller = view.scrollDOM;
  if (scroller.scrollTop <= 0) return null;
  const box = scroller.getBoundingClientRect();
  const { doc } = view.state;
  for (let n = topOf(view).line; n < doc.lines; n += 1) {
    const line = doc.line(n + 1);
    const at = view.coordsAtPos(line.from, 1);
    if (!at || at.top > box.bottom) break;
    const real = across(n, old, true);
    if (line.text.trim() !== '' && !goneIn(real, next)) return { line: real, y: at.top - box.top };
  }
  return null;
}

const lineAt = (view: EditorView, line: number): number => view.state.doc.line(Math.max(1, Math.min(view.state.doc.lines, line + 1))).from;

/** 上一次按的那一行还停在原处（人没滚过），接着按它：一节收起又拉回来时，回到原来的样子。 */
function stillThere(view: EditorView, { line, y }: Anchor, old: Hunks, next: Hunks): boolean {
  if (goneIn(line, old) || goneIn(line, next)) return false;
  const at = view.coordsAtPos(lineAt(view, across(line, old, false)), 1);
  return Boolean(at) && Math.abs(at!.top - view.scrollDOM.getBoundingClientRect().top - y) <= 2;
}

/** 把原文那一行放回那个高度；`next` 是原文到现在画着的改动。 */
function holdAt(view: EditorView, { line, y }: Anchor, next: Hunks): void {
  view.dispatch({ effects: EditorView.scrollIntoView(lineAt(view, across(line, next, false)), { y: 'start', yMargin: y }) });
  settle(view);
}

export interface EffectView {
  show(effect: ProposalEffectView | null): void;
  /** 换了编辑、预览：按现在的样子画。 */
  redraw(): void;
  /** 在画着的这一份上描几处（`null`：收起），回答有几处。 */
  outline(what: TextOutlined | null): number;
  showing(): boolean;
  /** 面板盖住了哪一块（屏幕坐标），找「改动在不在眼前」时扣掉。 */
  setCover(cover: (() => DOMRect | null) | null): void;
  destroy(): void;
}

export interface EffectViewOptions {
  page: HTMLElement;
  source: HTMLElement;
  preview: HTMLElement;
  view: EditorView;
  /** 预览里按源码位置找画出来的字用。 */
  tools: TextTools | null;
  /** 画图之前记一笔的那几句。 */
  starts(): Promise<FrameHost | null>;
  reading(): boolean;
  /** 真的正文里一段字的四边（视口坐标）：没盖着效果时描名字管着哪几样用。 */
  box(range: TextRange): Box | null;
  /** 人点了效果：回到真的文档（`at`：那个字在真文档里大概的位置）。 */
  onLeave(at: number | null): void;
}

/** 预览滚到哪：从最上面露着的那一块起，每块的字和它露出来的位置（空的：在开头）。上面几块可能换完就没了，往下认。 */
type Spot = { tag: string; key: string; offset: number };
const blocksOf = (scroller: HTMLElement): Element[] => [...(scroller.querySelector(':scope > .md-body')?.children ?? [])].filter((node) => !node.classList.contains('md-gone'));
/** 画成图的认它的源码：两份不一定都画好了。 */
const lettersOf = (node: Element): string => (node.matches('.md-figure') ? node.querySelector('pre') : node)?.textContent ?? '';
function spotsIn(scroller: HTMLElement): Spot[] {
  if (scroller.scrollTop < 4) return [];
  const { top, bottom } = scroller.getBoundingClientRect();
  return blocksOf(scroller).flatMap((node) => {
    const box = node.getBoundingClientRect();
    return box.bottom > top + 1 && box.top < bottom ? [{ tag: node.tagName, key: lettersOf(node), offset: box.top - top }] : [];
  });
}
/** 开头这么多个字一样，算改过几处的同一块。 */
const ALIKE = 6;
/** 另一份滚到同一处；哪一块都认不出就停在原来的滚动量 `else_` 上。 */
function goTo(scroller: HTMLElement, spots: readonly Spot[], else_: number): void {
  scroller.scrollTop = else_;
  const blocks = blocksOf(scroller);
  for (const spot of spots) {
    const same = blocks.find((one) => lettersOf(one) === spot.key) ?? blocks.find((one) => one.tagName === spot.tag && lettersOf(one).slice(0, ALIKE) === spot.key.slice(0, ALIKE));
    if (!same) continue;
    scroller.scrollTop += same.getBoundingClientRect().top - scroller.getBoundingClientRect().top - spot.offset;
    return;
  }
}

export function createEffectView({ page, source, preview, view, tools, starts, reading, box, onLeave }: EffectViewOptions): EffectView {
  const overlay = document.createElement('div');
  overlay.className = 'md-effect';
  overlay.hidden = true;
  source.append(overlay);
  const read = document.createElement('div');
  read.className = 'md-preview md-effect';
  read.hidden = true;
  const body = read.appendChild(document.createElement('div'));
  body.className = 'md-body';
  preview.after(read);
  /** 盖上预览那一份时停在哪：收起时挪过了，才把真的预览带过去。 */
  let placed = 0;
  /** 预览那一份上次按哪几块对齐的，对完停在哪：人没滚过就接着按它们，一节收起又拉回来时回到原样。 */
  let held: { spots: readonly Spot[]; at: number } | null = null;
  const chip = document.createElement('button');
  chip.type = 'button';
  chip.className = 'md-elsewhere';
  chip.hidden = true;
  page.append(chip);

  let ghost: EditorView | null = null;
  let effect: ProposalEffectView | null = null;
  let marks: EffectMarks | null = null;
  /** 盖着的那一份上次按哪一行对齐的。 */
  let home: Anchor | null = null;
  let scrolled = false;
  let cover: (() => DOMRect | null) | null = null;
  let looking = 0;
  /** 盖着的那份预览里每一块在原文的哪一段。 */
  let blocks: readonly Block[] = [];
  const outlines = createOutlines(page);
  const follow = following(tools);
  const figures = createFigures({
    scroller: read,
    body,
    lead: () => 0,
    busy: () => read.hidden,
    follows: follow.same,
    // 图画好了换上，停的地方跟着挪：不是人滚的。
    reflow(change) {
      const was = read.scrollTop;
      change();
      const by = read.scrollTop - was;
      placed += by;
      if (held) held = { ...held, at: held.at + by };
    },
    starts,
  });

  /** 眼前没盖住的那一段（屏幕坐标）：浮着的左上右上、底边（界面外框写的 `--ca-covered-*`）和小窗盖着的都不算。 */
  const sight = (box: DOMRect): { top: number; bottom: number } => {
    const style = getComputedStyle(page);
    const covered = (side: 'top' | 'bottom'): number => parseFloat(style.getPropertyValue(`--ca-covered-${side}`)) || 0;
    const [from, to] = [box.top + covered('top'), box.bottom - covered('bottom')];
    const over = cover?.();
    const bottom = over && over.left < box.right && over.right > box.left && over.top > from + 60 ? Math.min(to, over.top) : to;
    return { top: from, bottom };
  };
  const hint = (where: 'above' | 'below' | null, box: DOMRect, go: () => void): void => {
    chip.hidden = where === null;
    if (where === null) return;
    const { top, bottom } = sight(box);
    const host = page.getBoundingClientRect();
    chip.textContent = where === 'above' ? EFFECT.above : EFFECT.below;
    chip.style.top = `${(where === 'above' ? top + 8 : bottom - 40) - host.top}px`;
    chip.onclick = go;
  };
  /** 改过的地方在眼前就不说；都不在就指一下在哪边。 */
  const lookAround = (): void => {
    cancelAnimationFrame(looking);
    looking = requestAnimationFrame(() => {
      if (!effect || !marks) return hint(null, page.getBoundingClientRect(), () => {});
      if (reading()) {
        const nodes = [...read.querySelectorAll<HTMLElement>('.md-new, .md-gap, .md-gap-end, .md-cut, .md-gone, .md-struck, .md-struck-in')];
        const box = read.getBoundingClientRect();
        const { top, bottom } = sight(box);
        const seen = nodes.some((node) => node.getBoundingClientRect().bottom > top && node.getBoundingClientRect().top < bottom);
        const first = nodes.find((node) => node.getBoundingClientRect().top >= bottom) ?? nodes.at(-1);
        return hint(seen || !first ? null : first.getBoundingClientRect().top >= bottom ? 'below' : 'above', box, () => first?.scrollIntoView({ block: 'center' }));
      }
      if (!ghost) return;
      const box = ghost.scrollDOM.getBoundingClientRect();
      const { top, bottom } = sight(box);
      const places = [...marks.added.map(([from]) => from), ...marks.gaps, ...marks.cuts, ...marks.gone.map((one) => one.at), ...marks.struck.map((one) => one.at)].sort((a, b) => a - b);
      const ghostView = ghost;
      const yOf = (at: number): number => ghostView.documentTop + ghostView.lineBlockAt(Math.min(at, ghostView.state.doc.length)).top;
      const seen = places.some((at) => yOf(at) + 8 > top && yOf(at) < bottom - 8);
      const below = places.find((at) => yOf(at) >= bottom - 8);
      const at = below ?? places.at(-1);
      hint(seen || at === undefined ? null : below !== undefined ? 'below' : 'above', box, () => ghostView.dispatch({ effects: EditorView.scrollIntoView(Math.min(at!, ghostView.state.doc.length), { y: 'center' }) }));
    });
  };

  const drawSource = (): void => {
    if (!effect || !marks) return;
    const text = effect.text;
    if (!ghost) {
      const kept = anchorIn(view, [], marks.hunks);
      const from = topOf(view);
      ghost = new EditorView({ parent: overlay, state: EditorState.create({ doc: text, extensions: [look, markField, EditorState.readOnly.of(true), EditorView.editable.of(false)] }) });
      overlay.hidden = false;
      scrolled = false;
      const ghostView = ghost;
      for (const type of ['wheel', 'touchmove'] as const) ghost.scrollDOM.addEventListener(type, () => (scrolled = true), { passive: true });
      ghost.scrollDOM.addEventListener('scroll', lookAround, { passive: true });
      ghost.contentDOM.addEventListener('click', (event) => {
        if (!tapped(event)) return;
        const at = ghostView.posAtCoords({ x: event.clientX, y: event.clientY });
        const hunks = marks?.hunks ?? [];
        if (at === null) return onLeave(null);
        const line = ghostView.state.doc.lineAt(at);
        const real = view.state.doc.line(Math.max(1, Math.min(view.state.doc.lines, across(line.number - 1, hunks, true) + 1)));
        onLeave(Math.min(real.to, real.from + at - line.from));
      });
      ghost.dispatch({ effects: setMarks.of(decorate(ghost.state, marks)) });
      home = kept;
      if (kept) holdAt(ghost, kept, marks.hunks);
      else scrollTo(ghost, { line: across(from.line, marks.hunks, false), offset: from.offset });
    }
  };

  const update = (next: ProposalEffectView, nextMarks: EffectMarks): void => {
    const before = ghost && marks ? topOf(ghost) : null;
    const old = marks;
    const kept = ghost && old ? (home && stillThere(ghost, home, old.hunks, nextMarks.hunks) ? home : anchorIn(ghost, old.hunks, nextMarks.hunks)) : null;
    effect = next;
    marks = nextMarks;
    if (!ghost) return drawSource();
    // 按现在的正文认行：上一份效果的最上一行 → 现在正文的哪一行 → 这一份效果的哪一行，屏幕上的字不动。
    const line = before && old ? across(across(before.line, old.hunks, true), nextMarks.hunks, false) : 0;
    const was = ghost.state.doc.toString();
    let head = 0;
    while (head < was.length && was[head] === next.text[head]) head += 1;
    let tail = 0;
    while (tail < was.length - head && tail < next.text.length - head && was[was.length - 1 - tail] === next.text[next.text.length - 1 - tail]) tail += 1;
    ghost.dispatch({ changes: { from: head, to: was.length - tail, insert: next.text.slice(head, next.text.length - tail) } });
    ghost.dispatch({ effects: setMarks.of(decorate(ghost.state, nextMarks)) });
    home = kept;
    if (kept) holdAt(ghost, kept, nextMarks.hunks);
    else if (before) scrollTo(ghost, { line, offset: before.offset });
  };

  const drawReading = (): void => {
    if (!effect || !marks) return;
    const from = read.hidden ? preview : read;
    const top = from.scrollTop;
    const spots = !read.hidden && held && Math.abs(top - held.at) <= 2 ? held.spots : spotsIn(from);
    const now = drawPaper(effect.text);
    blocks = now.blocks;
    markPreview(body, drawPaper(view.state.doc.toString()).fragment, now, effect.text, marks, tools, DELETED);
    follow.next(effect.text);
    figures.show(blocks);
    const moved = !read.hidden && Math.abs(read.scrollTop - placed) > 2;
    read.hidden = false;
    figures.laid();
    goTo(read, spots, top);
    held = { spots, at: read.scrollTop };
    placed = moved ? placed : read.scrollTop;
  };

  const dropReading = (): void => {
    if (read.hidden) return;
    // 看效果时人滚过，回来时停在同一处内容上；没滚过就不碰真的预览。
    if (!preview.hidden && Math.abs(read.scrollTop - placed) > 2) goTo(preview, spotsIn(read), read.scrollTop);
    read.hidden = true;
    held = null;
    figures.show([]);
    body.replaceChildren();
  };
  const dropSource = (): void => {
    if (!ghost) return;
    const at = scrolled && marks ? topOf(ghost) : null;
    const hunks = marks?.hunks ?? [];
    ghost.destroy();
    ghost = null;
    home = null;
    overlay.hidden = true;
    if (at) scrollTo(view, { line: across(at.line, hunks, true), offset: at.offset });
  };

  /** 预览里 `at` 往后头一块；清单的一条、整张表各算一块。 */
  const blockFrom = (at: number): Element | undefined => {
    const element = blocks.find((one) => one.from >= at)?.element;
    return element && (element.closest('.md-table') ?? element.closest('li') ?? element);
  };
  /** 真的那份预览里每一块在原文的哪一段：没盖着效果、要描表格里的一格时才算。 */
  let own: { text: string; blocks: readonly Block[]; tables: Element[] } | null = null;
  /** 预览里的一格：在那张表里数到第几行第几格。 */
  const cellAt = (spot: TextSpot): Element | undefined => {
    const text = effect?.text ?? view.state.doc.toString();
    if (!effect && own?.text !== text) {
      const { fragment, blocks } = drawPaper(text);
      own = { text, blocks, tables: [...fragment.querySelectorAll('table')] };
    }
    const its = (effect ? blocks : own!.blocks).find((one) => one.element.localName === 'table' && one.from <= spot.from && spot.from < one.to);
    const drawn = its?.element as HTMLTableElement | undefined;
    const table = effect ? drawn : preview.querySelectorAll('table')[drawn ? own!.tables.indexOf(drawn) : -1];
    if (!its || !table) return undefined;
    const rows = cellsOf(text.slice(its.from, its.to)) ?? [];
    const row = rows.findIndex((cells) => cells.some((one) => its.from + one.from === spot.from));
    return row < 0 ? undefined : table.rows[row]?.cells[rows[row]!.findIndex((one) => its.from + one.from === spot.from)];
  };
  /** 一处画在哪。编辑里的一段占整栏宽，一格就是那一格的字。 */
  const placeOf = (spot: TextSpot): Box | null => {
    const wide = (sides: { left: number; right: number }, { top, bottom }: { top: number; bottom: number }): Box => ({ left: sides.left, right: sides.right, top, bottom });
    const gone = spot.kind === 'removed';
    if (reading()) {
      const cell = spot.cell && cellAt(spot);
      if (cell) return cell.getBoundingClientRect();
      if (!effect) return gone ? null : box(spot);
      const column = body.getBoundingClientRect();
      if (gone) {
        const next = blockFrom(spot.from);
        const before = next ? next.previousElementSibling : body.lastElementChild;
        if (before?.matches('.md-gone')) return wide(column, before.getBoundingClientRect());
        const y = next ? next.getBoundingClientRect().top : column.bottom;
        return wide(column, { top: y, bottom: y });
      }
      const inside = blocks.filter((one) => one.from < Math.max(spot.to, spot.from + 1) && one.to > spot.from).map((one) => one.element);
      const rects = inside.filter((one) => !inside.some((other) => other !== one && one.contains(other))).map((one) => (one.closest('.md-table') ?? one).getBoundingClientRect());
      return rects.length === 0 ? null : wide({ left: Math.min(...rects.map((one) => one.left)), right: Math.max(...rects.map((one) => one.right)) }, { top: Math.min(...rects.map((one) => one.top)), bottom: Math.max(...rects.map((one) => one.bottom)) });
    }
    const drawn = ghost ?? view;
    const { length } = drawn.state.doc;
    if (spot.to > length) return null;
    const line = drawn.contentDOM.querySelector('.cm-line');
    const around = drawn.contentDOM.getBoundingClientRect();
    const style = line && getComputedStyle(line);
    const column = { left: around.left + (parseFloat(style?.paddingLeft ?? '') || 0) - 4, right: around.right - (parseFloat(style?.paddingRight ?? '') || 0) + 4 };
    const [from, to] = [drawn.lineBlockAt(spot.from), drawn.lineBlockAt(spot.to)];
    const [start, end] = [drawn.coordsAtPos(spot.from, 1), drawn.coordsAtPos(spot.to, -1)];
    if (gone) {
      // 「删掉了几行」那一行占位就在这儿：描在它上面。
      const top = drawn.documentTop + from.top;
      if (spot.from >= length && length > 0) return wide(column, { top: end?.bottom ?? drawn.documentTop + from.bottom, bottom: drawn.documentTop + from.bottom });
      return wide(column, { top, bottom: start?.top ?? top });
    }
    if (spot.cell && start && end && end.top < start.bottom) return { left: start.left - 3, right: end.right + 3, top: start.top, bottom: end.bottom };
    return wide(column, { top: start?.top ?? drawn.documentTop + from.top, bottom: end?.bottom ?? drawn.documentTop + to.bottom });
  };
  const outline = (what: TextOutlined | null): number => {
    const shown = effect?.text ?? view.state.doc.toString();
    const found = !what ? [] : what.what === 'differs' ? apart(what.from, what.to[0]!) : onto(governed(what.from, what.to), what.from, shown);
    outlines.draw(found, placeOf, what?.ms);
    return found.length;
  };

  const redraw = (): void => {
    outlines.draw([], placeOf);
    if (!effect) return;
    if (reading()) {
      // 编辑里那一份这时看不见，切回去再画。
      ghost?.destroy();
      ghost = null;
      overlay.hidden = true;
      drawReading();
    } else {
      read.hidden = true;
      drawSource();
    }
    lookAround();
  };

  const hide = (): void => {
    chip.hidden = true;
    cancelAnimationFrame(looking);
    outlines.draw([], placeOf);
    dropSource();
    dropReading();
    effect = null;
    marks = null;
  };

  // 只有没拖动、也没选中文字的点击才算回到正文：拖着选字是在读效果。
  let pressed = { x: 0, y: 0 };
  for (const layer of [overlay, read]) layer.addEventListener('pointerdown', (event) => (pressed = { x: event.clientX, y: event.clientY }), true);
  const tapped = (event: MouseEvent): boolean => Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) <= TAP && (document.getSelection()?.isCollapsed ?? true);

  // 效果里的链接点了不动（视图跳走就回不来了）；自己有事做的（折叠、没画完的图那颗钮）由它做；点别处回到真的预览。
  const still = (event: Event): void => {
    const target = event.target as Element;
    if (target.closest('a')) return event.preventDefault();
    if (!target.closest(PRESSABLE) && tapped(event as MouseEvent)) onLeave(null);
  };
  read.addEventListener('click', still);
  read.addEventListener('auxclick', (event) => event.preventDefault());
  read.addEventListener('scroll', lookAround, { passive: true });

  return {
    show(next) {
      if (!next) return hide();
      const nextMarks = next.marks(DELETED);
      if (reading()) {
        effect = next;
        marks = nextMarks;
        // 编辑里那一份这时看不见，切回去再画。
        ghost?.destroy();
        ghost = null;
        overlay.hidden = true;
        drawReading();
      } else {
        read.hidden = true;
        update(next, nextMarks);
      }
      lookAround();
    },
    redraw,
    outline,
    showing: () => effect !== null,
    setCover(next) {
      cover = next;
      lookAround();
    },
    destroy() {
      hide();
      outlines.destroy();
      figures.stop();
      read.remove();
      overlay.remove();
      chip.remove();
    },
  };
}
