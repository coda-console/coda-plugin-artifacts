// 已修改（Coda Artifacts）：新增文件。批注标记躲开白板上的字。见 vendor/open-artifacts/CHANGES.md。
/**
 * What a comment pin must not lie on: the text of the board as it is drawn now, and the two blocks over its top
 * corners (a pin under one could not be pressed). Read from the page, so it is what one sees, wrapped and scaled.
 */

import type { Box } from '@openartifactsai/editor-kit';

type Edges = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>;

const meet = (a: Edges, b: Edges): boolean => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/** The boxes of the lines of text under `node`, on screen. */
function linesOf(node: Element): DOMRect[] {
  const lines: DOMRect[] = [];
  const walker = node.ownerDocument.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  const range = node.ownerDocument.createRange();
  for (let text; (text = walker.nextNode());) {
    if (!text.nodeValue?.trim()) continue;
    range.selectNodeContents(text);
    for (const line of range.getClientRects()) if (line.width > 1 && line.height > 1) lines.push(line);
  }
  return lines;
}

/**
 * Says whether a box, px from the surface's top left, lies on any of that. It reads the page once per element asked
 * about: ask within one pass, and make a new one after anything moved.
 */
export function textOnBoard(surface: Element): (box: Box) => boolean {
  const origin = surface.getBoundingClientRect();
  const elements = [...surface.querySelectorAll('[data-wb-id]')].map((node) => ({
    node,
    box: node.getBoundingClientRect(),
    // A section's title stands outside its frame.
    outside: node.getAttribute('data-wb-type') === 'container',
    lines: undefined as DOMRect[] | undefined,
  }));
  const blocks = [...surface.ownerDocument.querySelectorAll('.ca-chrome :is(.cc-tl, .cc-tr)')].map((node) => node.getBoundingClientRect()).filter((one) => one.width > 0);
  return ({ x, y, w, h }) => {
    // A pin is round but for one corner: a pixel at its edges covers nothing.
    const pin = { left: origin.left + x + 1, top: origin.top + y + 1, right: origin.left + x + w - 1, bottom: origin.top + y + h - 1 };
    if (blocks.some((block) => meet(pin, block))) return true;
    return elements.some((element) => (element.outside || meet(pin, element.box)) && (element.lines ??= linesOf(element.node)).some((line) => meet(pin, line)));
  };
}
