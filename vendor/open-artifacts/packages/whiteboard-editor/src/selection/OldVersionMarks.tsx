// 已修改（Coda Artifacts）：新增文件。看旧版本时画布上的框：点中的、和现在不一样的。见 vendor/open-artifacts/CHANGES.md。
/**
 * Frames on an old version of the board, in board units inside the camera
 * layer: what is picked on it, and, while it is compared with the board as
 * it is now, what has changed or gone since. What came later is not on this
 * version: where it lies now is dashed.
 */

import type { ReactNode } from 'react';
import { arrowBoundsBox, elementLayoutBox, shownTurn, type BoardElement, type ElementId, type ElementMeasures, type ElementsById } from '@openartifactsai/whiteboard-core';
import { boardVersions } from '../services/version-history.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { useLookingBack } from '../state/looking-back.ts';
import { useMeasures } from '../state/measures.ts';
import { useShownBoard } from '../state/shown-board.ts';

type Mark = 'picked' | 'changed' | 'added';

/** Room between an element and its frame, screen pixels: what is picked is framed inside, so both frames are seen. */
const PAD: Record<Mark, number> = { picked: 2, changed: 5, added: 5 };
/** The corner of a frame, screen pixels. */
const RADIUS = 6;

function Frame({ element, byId, measures, zoom, mark }: { element: BoardElement; byId: ElementsById; measures: ElementMeasures; zoom: number; mark: Mark }): ReactNode {
  const box = element.type === 'arrow' ? arrowBoundsBox(element, byId, measures) : elementLayoutBox(element, measures);
  if (!box) return null;
  const pad = PAD[mark] / zoom;
  const turn = shownTurn(element);
  return (
    <rect
      className={`wb-old-${mark}`}
      data-wb-old-mark={mark}
      data-id={element.id}
      transform={turn === 0 ? undefined : `rotate(${turn} ${box.x + box.w / 2} ${box.y + box.h / 2})`}
      x={box.x - pad}
      y={box.y - pad}
      width={box.w + 2 * pad}
      height={box.h + 2 * pad}
      rx={RADIUS / zoom}
      vectorEffect="non-scaling-stroke"
    />
  );
}

/** The frames on the old version being looked at. */
export function OldVersionMarks(): ReactNode {
  const zoom = useCamera((state) => state.camera.zoom);
  const old = useShownBoard((state) => state.byId);
  const now = useBoard((state) => state.byId);
  const { measures, real } = useMeasures();
  const picked = useLookingBack((state) => state.picked);
  const comparing = boardVersions.store((state) => state.comparing);
  const differences = boardVersions.store((state) => state.differences);
  const frame = (id: ElementId, mark: Mark): ReactNode => {
    const [byId, sizes] = mark === 'added' ? [now, real] : [old, measures];
    const element = byId.get(id);
    return element ? <Frame key={`${mark}:${id}`} element={element} byId={byId} measures={sizes} zoom={zoom} mark={mark} /> : null;
  };
  return (
    <svg className="wb-old-marks" aria-hidden="true" width="1" height="1" overflow="visible">
      {comparing ? differences.map(({ id, how }) => frame(id, how === 'added' ? 'added' : 'changed')) : null}
      {picked.map((id) => frame(id, 'picked'))}
    </svg>
  );
}
