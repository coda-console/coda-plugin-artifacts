// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * From a drawn element back to the words of its parts: which DOM holds a
 * part, and a place in that DOM as a count of drawn words (`RichText` says
 * where each line starts, `data-wb-at`).
 */

import { dropArrowJoiners, partCell, TEXT_PART } from '@openartifactsai/whiteboard-core';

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

/** The DOM range of a stretch's beginning: from its first word, to the end of that text node or the stretch. */
export function drawnStart(holder: Element, from: number, to: number): Range | null {
  const lines = [...holder.querySelectorAll<HTMLElement>('[data-wb-at]')];
  const line = lines.filter((one) => Number(one.dataset['wbAt']) <= from).at(-1);
  let at = Number(line?.dataset['wbAt'] ?? 0);
  for (const node of textNodes(line ?? holder)) {
    const length = dropArrowJoiners(node.data).length;
    if (from < at + length) {
      const range = holder.ownerDocument.createRange();
      range.setStart(node, Math.min(node.data.length, from - at));
      range.setEnd(node, Math.min(node.data.length, to - at));
      return range;
    }
    at += length;
  }
  return null;
}
