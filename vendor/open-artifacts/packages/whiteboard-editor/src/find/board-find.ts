// 已修改（Coda Artifacts）：命中交给元素视图拆段上底色，不再用 CSS 高亮。见 vendor/open-artifacts/CHANGES.md。
/**
 * Find in page over the words on the board: the text of notes, shapes,
 * free text, section titles and table cells, item by item in reading
 * order. Labels and chrome are left out (screen-reader text, the agent
 * chip, a note's "last edited by", an empty title's hint), and so is an
 * item whose text is being edited.
 *
 * Revealing a match first brings its item into view and marks it as the
 * current match (a shape whose text is cut opens for it), then, two frames
 * later, moves the view by the least amount that shows the match itself
 * clear of the chrome and of the find bar.
 */

import { cellPart, orderElementsForReading, TEXT_PART, type ElementId } from '@openartifactsai/whiteboard-core';
import { screenToBoard } from '../lib/camera.ts';
import { drawnOffset } from '../elements/drawn-words.ts';
import { elementDomId } from '../elements/item.tsx';
import { revealBox, revealElements } from '../services/navigation.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { currentMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';
import type { FindAdapter, FindMatch } from './find-controller.ts';
import { marksBuilder, TITLE_PART, useSaid } from '../collab/said.ts';
import { findTextRanges, nextFrame, rangeRect, rectsOverlap } from './find-dom.ts';

/** The parts of an item that hold its words. */
export const FIND_WORDS_SELECTOR = '.wb-note-paper, .wb-shape-text, .wb-el.wb-text, .wb-container-title-text, .wb-table td, .wb-table th';
/** Parts inside them that are not its words. */
export const FIND_SKIP_SELECTOR = '.wb-sr, .sr-only, [aria-hidden="true"], [contenteditable]:not([contenteditable="false"]), .wb-note-author, .wb-container-hint, [data-wb-chrome]';
/** The attribute that marks the find bar. */
export const FIND_BAR_ATTR = 'data-wb-find';
/** Room kept between the find bar and a match revealed under it, px. */
const BAR_GAP_PX = 8;
/** The attribute on the item that holds the current match (a cut shape opens for it while the find bar has focus). */
export const FIND_HIT_ATTR = 'data-wb-found';

/** Moves the current-match mark to `node` (or takes it away). */
function markFound(node: Element | null): void {
  for (const marked of document.querySelectorAll(`[${FIND_HIT_ATTR}]`)) if (marked !== node) marked.removeAttribute(FIND_HIT_ATTR);
  node?.setAttribute(FIND_HIT_ATTR, '');
}

const skipNonWords = (element: Element): boolean => element.matches(FIND_SKIP_SELECTOR);

/** A query's matches in one item's words, each with the holder it is in. */
function findMatches(item: Element, query: string): { holder: Element; range: AbstractRange }[] {
  const holders = item.matches(FIND_WORDS_SELECTOR) ? [item] : [...item.querySelectorAll(FIND_WORDS_SELECTOR)];
  return holders.flatMap((holder) => findTextRanges(holder, query, { skip: skipNonWords }).map((range) => ({ holder, range })));
}

/** The ranges of a query in one item's words. */
export function findWordRanges(item: Element, query: string): AbstractRange[] {
  return findMatches(item, query).map((match) => match.range);
}

/** The part of its item a holder of words is. */
function holderPart(holder: Element): string {
  const { wbRow, wbCol } = (holder as HTMLElement).dataset;
  if (wbRow !== undefined && wbCol !== undefined) return cellPart(wbRow, wbCol);
  return holder.matches('.wb-container-title-text') ? TITLE_PART : TEXT_PART;
}

/**
 * Tints the matches, the current one brighter. In spans, as commented words are:
 * the page's text is not selectable, and there a CSS highlight may not paint.
 */
function paintMatches(matches: readonly FindMatch[], current: number, query: string): void {
  const marks = marksBuilder();
  const items = new Map<string, { holder: Element; range: AbstractRange }[]>();
  matches.forEach((match, index) => {
    let found = items.get(match.id);
    if (!found) {
      const node = itemNode(match.id as ElementId);
      items.set(match.id, (found = node ? findMatches(node, query) : []));
    }
    const hit = found[match.nth];
    if (!hit) return;
    const { holder, range } = hit;
    marks.range(match.id, holderPart(holder), {
      from: drawnOffset(holder, range.startContainer, range.startOffset),
      to: drawnOffset(holder, range.endContainer, range.endOffset),
      kind: index === current ? 'found-now' : 'found',
    });
  });
  useSaid.setState((state) => ({ found: marks.done(state.found) }));
}

/** An item's view, unless its text is being edited. */
function itemNode(id: ElementId): Element | null {
  const editing = useSelection.getState().editing;
  if (editing !== null && editing.id === id) return null;
  return document.getElementById(elementDomId(id));
}

/** The board's surface (the find bar and chrome are measured against it). */
function surfaceNode(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.wb-surface');
}

/** The part of the view not under the chrome, in client pixels. */
function clearView(): DOMRect | null {
  const surface = surfaceNode()?.getBoundingClientRect();
  if (!surface) return null;
  const { insets } = useCamera.getState();
  return new DOMRect(surface.left + insets.left, surface.top + insets.top, Math.max(0, surface.width - insets.left - insets.right), Math.max(0, surface.height - insets.top - insets.bottom));
}

/** Moves the view by the least amount that shows a client rectangle. */
function showClientRect(rect: DOMRect): void {
  const surface = surfaceNode()?.getBoundingClientRect();
  if (!surface) return;
  const { camera } = useCamera.getState();
  const corner = screenToBoard(camera, { x: rect.left - surface.left, y: rect.top - surface.top });
  revealBox({ x: corner.x, y: corner.y, w: rect.width / camera.zoom, h: rect.height / camera.zoom });
}

/** Creates the board's find adapter. `subscribe` hears when the searched words may have changed. */
export function createBoardFindAdapter(subscribe: (listener: () => void) => () => void): FindAdapter {
  let query = '';
  const rangesFor = (id: ElementId): AbstractRange[] => {
    const node = itemNode(id);
    return node ? findWordRanges(node, query) : [];
  };
  return {
    search(text) {
      query = text;
      if (text === '') return [];
      const matches: FindMatch[] = [];
      for (const element of orderElementsForReading(useBoard.getState().board.content.elements, currentMeasures())) {
        const node = itemNode(element.id);
        if (!node) continue;
        const count = findWordRanges(node, text).length;
        for (let nth = 0; nth < count; nth++) matches.push({ key: `${element.id}|${nth}`, id: element.id, nth });
      }
      return matches;
    },
    async reveal(match, signal) {
      const element = useBoard.getState().byId.get(match.id);
      if (!element) return false;
      revealElements([element]);
      await nextFrame();
      await nextFrame();
      if (signal.aborted) return undefined;
      markFound(itemNode(match.id));
      const range = rangesFor(match.id)[match.nth];
      if (range === undefined) return false;
      for (let attempt = 0; attempt < 2; attempt++) {
        const rect = rangeRect(range);
        const view = clearView();
        if (rect === null || view === null) return undefined;
        const bar = document.querySelector(`[${FIND_BAR_ATTR}]`)?.getBoundingClientRect() ?? null;
        const outside = rect.left < view.left || rect.right > view.right || rect.top < view.top || rect.bottom > view.bottom;
        if (!outside && (bar === null || !rectsOverlap(rect, bar))) return undefined;
        const underBar = bar !== null && rect.right > bar.left && rect.left < bar.right ? Math.max(0, bar.bottom + BAR_GAP_PX - view.top) : 0;
        showClientRect(new DOMRect(rect.left, rect.top - underBar, rect.width, rect.height + underBar));
        await nextFrame();
        if (signal.aborted) return undefined;
      }
      return undefined;
    },
    paint(matches, current) {
      if (matches[current] === undefined) markFound(null);
      paintMatches(matches, current, query);
    },
    clear() {
      query = '';
      markFound(null);
      useSaid.setState({ found: new Map() });
    },
    subscribe,
  };
}
