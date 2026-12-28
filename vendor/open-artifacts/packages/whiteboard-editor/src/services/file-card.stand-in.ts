// 已修改（Coda Artifacts）：新增文件。`file-card.ts` 写好以前顶着它的两样。见 vendor/open-artifacts/CHANGES.md。
/**
 * Stand-in until `file-card.ts` is written, under its names: delete this file and point the two imports of it there.
 * Whether a card can show its file goes by the extension; no card takes a double click itself.
 */
import { otherLink, type BoardElement, type ElementId } from '@openartifactsai/whiteboard-core';

const SHOWN = /\.(md|html?|board\.json)$/i;

export function canLookInside(element: BoardElement): boolean {
  if (element.type !== 'link') return false;
  const link = otherLink(element.href);
  return link?.kind === 'file' && SHOWN.test(link.path);
}

export function enterCard(_id: ElementId): boolean {
  return false;
}
