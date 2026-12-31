// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * From a drawn element back to the words of its parts: which DOM holds a
 * part, and a place in that DOM as a count of drawn words (`RichText` says
 * where each line starts, `data-wb-at`).
 */

import { dropArrowJoiners, partCell, TEXT_PART } from '@openartifactsai/whiteboard-core';
import { rawOffset } from './said-pieces.ts';

/** Inside a holder, what is not the part's words. */
const NOT_WORDS = '.wb-sr, .sr-only, [aria-hidden="true"], .wb-note-author, .wb-container-hint, [data-wb-chrome]';

/** The DOM that holds a part's words in an element's view. */
export function partHolder(element: Element, part: string): HTMLElement | null {
  const cell = partCell(part);
  if (cell) return element.querySelector<HTMLElement>(`[data-wb-row="${CSS.escape(cell.row)}"][data-wb-col="${CSS.escape(cell.column)}"]`);
  if (part !== TEXT_PART) return null;
  return element.matches('.wb-el.wb-text') ? (element as HTMLElement) : element.querySelector<HTMLElement>('.wb-note-paper, .wb-shape-text');
}

/** The text nodes of a line (or a holder of one line), in order. */
function textNodes(from: Element): Text[] {
  const walker = from.ownerDocument.createTreeWalker(from, NodeFilter.SHOW_TEXT);
  const out: Text[] = [];
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) if (!node.parentElement?.closest(NOT_WORDS)) out.push(node);
  return out;
}

/** Where a DOM position is among a holder's drawn words. */
export function drawnOffset(holder: Element, node: Node, offset: number): number {
  const near = node.parentElement?.closest<HTMLElement>('[data-wb-at]');
  const line = near && holder.contains(near) ? near : null;
  let before = '';
  for (const text of textNodes(line ?? holder)) {
    if (text === node) break;
    before += text.data;
  }
  before += (node as Text).data.slice(0, offset);
  return Number(line?.dataset['wbAt'] ?? 0) + dropArrowJoiners(before).length;
}

/** The DOM range of a stretch of a holder's drawn words. */
export function drawnSpan(holder: Element, from: number, to: number): Range | null {
  let range: Range | null = null;
  for (const node of textNodes(holder)) {
    const words = dropArrowJoiners(node.data);
    const at = drawnOffset(holder, node, 0);
    if (at + words.length <= from || at >= to) continue;
    if (!range) {
      range = holder.ownerDocument.createRange();
      range.setStart(node, rawOffset(node.data, words, Math.max(0, from - at)));
    }
    range.setEnd(node, rawOffset(node.data, words, Math.min(words.length, to - at)));
  }
  return range;
}

/** Where the words of a range are on screen, a box for each row of each text node: the range's own list takes in whole lines. */
export function wordRects(range: Range): DOMRect[] {
  const root = range.commonAncestorContainer;
  return (root.nodeType === Node.TEXT_NODE ? [root as Text] : textNodes(root as Element)).flatMap((node) => {
    if (!range.intersectsNode(node)) return [];
    const part = node.ownerDocument.createRange();
    part.selectNodeContents(node);
    if (node === range.startContainer) part.setStart(node, range.startOffset);
    if (node === range.endContainer) part.setEnd(node, range.endOffset);
    return part.collapsed ? [] : [...part.getClientRects()].filter((rect) => rect.width > 0);
  });
}
