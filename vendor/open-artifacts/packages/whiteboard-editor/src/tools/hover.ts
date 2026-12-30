// 已修改（Coda Artifacts）：看旧版本时不描现在的元素。多选时标出指着的那一样会加上还是去掉。见 vendor/open-artifacts/CHANGES.md。
/**
 * Hover: which element the pointer is over while nothing is pressed, for
 * the hover outline and the hovered item's side dots (Select tool only).
 * Hit tests run at most once a frame.
 *
 * The hovered item stays hovered while the pointer crosses the gap to its
 * side dots and while it is over one of them, so the dots can be reached.
 *
 * The camera moving drops the hover until the pointer moves again.
 *
 * Apart from that, the untitled section the pointer is over (inside it on
 * empty board, or on its title band) asks for a title: “Add a title”.
 */

import { create } from 'zustand';
import { elementBounds, hitSlop, isElementLocked, type Box, type ElementId } from '@openartifactsai/whiteboard-core';
import { canEditBoard } from '../services/actions.ts';
import { screenToBoard } from '../lib/camera.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { currentMeasures } from '../state/measures.ts';
import { lookingBack } from '../state/looking-back.ts';
import { useSelection } from '../state/selection.ts';
import { effectiveTool, useTool } from '../state/tool.ts';
import { useInteraction } from '../selection/store.ts';
import { manyIds, pickingMany, useMany } from './many.ts';
import { containerAtPoint, hitContext, manyTargetAt, pressTargetAt } from './hit.ts';
import { HOVER_KEEP_SLOP_PX, SIDE_DOT_OFFSET_PX } from './place.ts';

/** True when `x, y` is within `band` of the box's edge (inside or out). */
export function isNearBoxEdge(box: Box, x: number, y: number, band: number): boolean {
  const edgeDistance = Math.min(x - box.x, box.x + box.w - x, y - box.y, box.y + box.h - y);
  return edgeDistance <= band && edgeDistance >= -band;
}

/** The unlocked section the pointer is over (on empty board inside it, its frame or its title band), if any: it glows, and an untitled one asks for a title. */
export const useSectionHover = create<{ id: ElementId | null }>()(() => ({ id: null }));

function setSectionHover(id: ElementId | null): void {
  if (useSectionHover.getState().id !== id) useSectionHover.setState({ id });
}

/** Starts tracking hover over the surface; returns a function that stops. */
export function installHover(surface: HTMLElement): () => void {
  let frame = 0;
  let last: { x: number; y: number; type: string } | null = null;
  /** 多选时指针旁边：停在没选的上面是加号，停在选了的上面是减号。 */
  const point = (sign: 'plus' | 'minus' | 'none' | null): void => {
    if (sign === null) delete surface.dataset.wbMany;
    else if (surface.dataset.wbMany !== sign) surface.dataset.wbMany = sign;
  };
  const update = (): void => {
    frame = 0;
    const at = last;
    const selection = useSelection.getState();
    const picking = pickingMany();
    if (!picking || !at) point(picking ? 'none' : null);
    if (!at || lookingBack() || effectiveTool() !== 'select' || useTool.getState().commentMode || useInteraction.getState().transform !== null) {
      selection.setHover(null);
      setSectionHover(null);
      return;
    }
    const camera = useCamera.getState().camera;
    const board = screenToBoard(camera, at);
    const context = hitContext();
    if (picking) {
      const pick = manyTargetAt(context, board, at.type, manyIds());
      selection.setHover(pick?.id ?? null);
      setSectionHover(null);
      return point(!pick ? 'none' : pick.on ? 'minus' : 'plus');
    }
    const target = pressTargetAt(context, board, at.type, false);
    const hit = target?.id ?? null;
    if (target === undefined && canEditBoard()) {
      const sections = context.elements.filter((element) => element.type === 'container' && !isElementLocked(element));
      setSectionHover(containerAtPoint(sections, board, hitSlop(at.type, context.zoom), context.measures, context.zoom)?.id ?? null);
    } else setSectionHover(target?.type === 'container' && !isElementLocked(target) && canEditBoard() ? target.id : null);
    // Keep the hovered item near its edge (on the way to its side dots).
    const kept = selection.hover !== null && hit !== selection.hover ? useBoard.getState().byId.get(selection.hover) : undefined;
    const keptBox = kept ? elementBounds(kept, currentMeasures()) : undefined;
    const band = ((hit !== null ? HOVER_KEEP_SLOP_PX : SIDE_DOT_OFFSET_PX) + 0.5) / camera.zoom;
    selection.setHover(keptBox && isNearBoxEdge(keptBox, board.x, board.y, band) ? selection.hover : hit);
  };
  const onMove = (event: PointerEvent): void => {
    if (event.buttons !== 0 || event.pointerType === 'touch') return;
    // Over a side dot: the item it belongs to stays hovered.
    if (event.target instanceof Element && event.target.closest('.wb-side-dot')) return;
    const bounds = surface.getBoundingClientRect();
    last = { x: event.clientX - bounds.left, y: event.clientY - bounds.top, type: event.pointerType };
    if (event.target instanceof Element && event.target.closest('[data-wb-chrome]')) last = null;
    if (frame === 0) frame = requestAnimationFrame(update);
  };
  const onLeave = (): void => {
    last = null;
    if (frame !== 0) cancelAnimationFrame(frame);
    frame = 0;
    useSelection.getState().setHover(null);
    setSectionHover(null);
  };
  // The camera moving under a resting pointer drops the hover; the next move picks again.
  const stopCamera = useCamera.subscribe((state, previous) => {
    if (state.camera === previous.camera) return;
    last = null;
    if (useSelection.getState().hover !== null) useSelection.getState().setHover(null);
  });
  // 进、退多选，加了、去掉了一样：不等指针再动就换。
  const again = (): void => {
    if (frame === 0) frame = requestAnimationFrame(update);
  };
  const stopSaid = useMany.subscribe((state, before) => { if (state.on !== before.on || (state.on && state.said !== before.said)) again(); });
  const stopPicked = useSelection.subscribe((state, before) => { if (state.ids !== before.ids && pickingMany()) again(); });
  surface.addEventListener('pointermove', onMove, { passive: true });
  surface.addEventListener('pointerleave', onLeave);
  return () => {
    stopSaid();
    stopPicked();
    point(null);
    stopCamera();
    onLeave();
    surface.removeEventListener('pointermove', onMove);
    surface.removeEventListener('pointerleave', onLeave);
  };
}
