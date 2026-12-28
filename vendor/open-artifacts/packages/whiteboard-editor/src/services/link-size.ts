// 已修改（Coda Artifacts）：新增文件。把指着文件的链接卡放大看里面、收回小卡。见 vendor/open-artifacts/CHANGES.md。
/** Making a link card to a file big enough to show what is in it, and small again. Each is one undo step. */
import { isBigLink, isElementLocked, otherLink, type BoardElement, type ElementId, type LinkElement } from '@openartifactsai/whiteboard-core';
import { patchElements } from './actions.ts';

/** How big a card is when it is first made big; its top left corner stays. */
export const LOOK_SIZE = { w: 480, h: 360 } as const;

const resize = (id: ElementId, label: string, turn: (card: LinkElement) => LinkElement): void => {
  patchElements([id], (element: BoardElement) => (element.type === 'link' && !isElementLocked(element) ? turn(element) : element), { label });
};

/** Makes the card big (nothing for a card that is big already, or does not point at a file). */
export function lookInside(id: ElementId): void {
  resize(id, '看里面', (card) => {
    if (isBigLink(card) || otherLink(card.href)?.kind !== 'file') return card;
    // A big card does not turn: the angle goes in the same step, so undo brings it back.
    const { turn: _turn, ...upright } = card;
    return { ...upright, ...LOOK_SIZE };
  });
}

/** Makes a big card small again. */
export function shrinkCard(id: ElementId): void {
  resize(id, '收成小卡', (card) => {
    if (!isBigLink(card)) return card;
    const { w: _w, h: _h, ...little } = card;
    return little;
  });
}
