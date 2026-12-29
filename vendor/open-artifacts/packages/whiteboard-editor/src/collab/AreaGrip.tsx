// 已修改（Coda Artifacts）：将白板编辑器文案改为中文；看方案的效果时按画面上的位置认元素。说着几样时不出拖动那一片的把手。见 vendor/open-artifacts/CHANGES.md。
/**
 * The corner grip of an area drawn to comment about, in screen units: a
 * small dot marks the area's origin (its top-left corner), and the grip on
 * the corner across from it resizes the area from that origin. Shown on the
 * area of a comment being written.
 */

import { useRef, type PointerEvent as ReactPointerEvent } from 'react';
import type { Box } from '@openartifactsai/whiteboard-core';
import { boardToScreen, screenToBoard, type Point } from '../lib/camera.ts';
import { useCamera } from '../state/camera.ts';
import { seenBoard } from '../state/shown-board.ts';
import { shownMeasures } from '../state/measures.ts';
import { AREA_MIN_PX, areaCornerPoint, areaFromCorners, oppositeCorner, type AreaCorner } from './area-corners.ts';
import { wholeIds } from './board-places.ts';
import { areaCommentDraft, isCommentDraft, useComments } from './comments.ts';

/** The corner the dot marks; the grip sits across from it. */
const ORIGIN: AreaCorner = 'top-left';

/** One area's dot and grip. */
function Grip({ box, label, resize }: { box: Box; label: string; resize: (rect: Box) => void }) {
  const camera = useCamera((state) => state.camera);
  const drag = useRef<{ pointerId: number; origin: Point; overlay: Element } | null>(null);
  const origin = boardToScreen(camera, areaCornerPoint(box, ORIGIN));
  const corner = boardToScreen(camera, areaCornerPoint(box, oppositeCorner(ORIGIN)));

  const boardPoint = (event: ReactPointerEvent, overlay: Element): Point => {
    const rect = overlay.getBoundingClientRect();
    return screenToBoard(useCamera.getState().camera, { x: event.clientX - rect.left, y: event.clientY - rect.top });
  };
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const overlay = event.currentTarget.closest('.wb-collab-overlay');
    if (event.button !== 0 || overlay === null) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointerId: event.pointerId, origin: areaCornerPoint(box, ORIGIN), overlay };
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const current = drag.current;
    if (current === null || event.pointerId !== current.pointerId) return;
    const min = AREA_MIN_PX / useCamera.getState().camera.zoom;
    resize(areaFromCorners(current.origin, boardPoint(event, current.overlay), min));
  };
  const onPointerEnd = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (drag.current?.pointerId === event.pointerId) drag.current = null;
  };

  return (
    <>
      <div className="wb-area-origin" aria-hidden="true" style={{ transform: `translate(${origin.x}px, ${origin.y}px)` }} />
      <div
        className="wb-area-grip"
        data-wb-chrome=""
        data-ca-keep=""
        aria-hidden="true"
        title={label}
        style={{ transform: `translate(${corner.x}px, ${corner.y}px)` }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
      />
    </>
  );
}

/** The grip of the area of a comment being written. */
export function AreaGrips() {
  const draft = useComments((state) => state.draft);
  const commentArea = draft && isCommentDraft(draft) && 'w' in draft.at ? draft.at : undefined;
  // 说的是几样（一样描一圈），没有一片可拉的框。
  if (!commentArea || wholeIds(draft!)) return null;
  return (
    <Grip
      box={commentArea}
      label="拖动调整区域大小"
      resize={(rect) => {
        const { elements } = seenBoard();
        const zoom = useCamera.getState().camera.zoom;
        useComments.getState().resizeDraft(areaCommentDraft(rect, areaCornerPoint(rect, 'top-right'), elements, shownMeasures(), zoom));
      }}
    />
  );
}
