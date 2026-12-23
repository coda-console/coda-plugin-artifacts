// 已修改（Coda Artifacts）：新增文件。锁着的元素在右上角画一个很小、低对比度的锁形标记（平时就在，不用选中），跟着画出来的白板走（看方案的效果时也对得上）。见 vendor/open-artifacts/CHANGES.md。
/**
 * A small padlock at the top-right corner of every locked element, drawn in
 * board units inside the element layer. Only the DOM carries it: pictures
 * of the board (the version preview) are painted from the elements, so they
 * never show it. It takes no pointer events and is hidden from assistive
 * technology (the element's own description already says it is locked).
 *
 * The padlock keeps its screen size (12 px) at any zoom through
 * `--wb-zoom`, never grows past a third of the element's shorter side
 * (so a small element is not covered), and is left out when the element is
 * too small on screen to carry it. Sections show their own padlock in the
 * title, so they get none here.
 */

import { memo, type CSSProperties } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Lock } from 'lucide-react';
import { elementBounds, type BoardElement, type ElementId } from '@openartifactsai/whiteboard-core';
import { useMeasures } from '../state/measures.ts';
import { useShownBoard, useShownElement } from '../state/shown-board.ts';

/** Locked elements that get a padlock, in board order. */
function useLockedIds(): ElementId[] {
  return useShownBoard(useShallow((state) => state.board.content.elements.filter((element: BoardElement) => element.locked && element.type !== 'container').map((element) => element.id)));
}

const LockMark = memo(function LockMark({ id }: { id: ElementId }) {
  const element = useShownElement(id);
  const measures = useMeasures((state) => state.measures);
  const box = element ? elementBounds(element, measures) : undefined;
  if (!box || box.w <= 0 || box.h <= 0) return null;
  return (
    <span
      className="wb-lock-mark"
      aria-hidden="true"
      data-wb-lock-mark={id}
      style={{ left: box.x, top: box.y, width: box.w, height: box.h, '--wb-lock-cap': `${Math.min(box.w, box.h) / 3}px` } as CSSProperties}
    >
      <Lock strokeWidth={2.25} />
    </span>
  );
});

/** The padlocks of the board's locked elements. */
export function LockMarks() {
  const ids = useLockedIds();
  if (ids.length === 0) return null;
  return (
    <>
      {ids.map((id) => (
        <LockMark key={id} id={id} />
      ))}
    </>
  );
}
