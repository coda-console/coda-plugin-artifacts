// 已修改（Coda Artifacts）：将白板编辑器文案改为中文。见 vendor/open-artifacts/CHANGES.md。
/**
 * The links a selected item offers to follow, shared by the selection
 * bar's Open link (or Go to) button and the More actions menu: a link
 * card's address, a linked picture's, or the links written in a note,
 * shape or text, as stored. Either control offers one link only; with
 * several, a click on the one wanted follows it.
 */

import { describeLink } from '@openartifactsai/protocol';
import { anchorTitle, markdownLinkUrls, NOT_ON_THIS_BOARD, otherLink, type BoardElement } from '@openartifactsai/whiteboard-core';
import { boardLinkElement, boardLinkTarget, linkDisplayUrl } from '../elements/links.ts';
import { useBoard } from '../state/board.ts';

/** The links of one item, as stored, in reading order, without repeats. */
export function elementLinks(element: BoardElement | undefined): string[] {
  switch (element?.type) {
    case 'link':
      return boardLinkTarget(element.href) !== undefined ? [element.href] : [];
    case 'image':
      return element.href !== undefined ? [element.href] : [];
    case 'note':
    case 'shape':
    case 'text':
      return [...markdownLinkUrls(element.text)];
    default:
      return [];
  }
}

/** The links a selection offers: those of its only item (none for several items). */
export function selectionLinks(selected: readonly BoardElement[]): string[] {
  return selected.length === 1 ? elementLinks(selected[0]) : [];
}

/** How the control that follows `link` reads: Go to (an element of this board, by its title) or Open link (its address). */
export function linkAction(link: string): { label: string; description: string; inBoard: boolean } {
  const id = boardLinkElement(link);
  if (id === undefined) {
    const other = otherLink(link);
    return { label: '打开链接', description: other === undefined ? linkDisplayUrl(boardLinkTarget(link) ?? link) : describeLink(other), inBoard: false };
  }
  const target = useBoard.getState().byId.get(id);
  return { label: '前往', description: target === undefined ? NOT_ON_THIS_BOARD : anchorTitle(target), inBoard: true };
}
