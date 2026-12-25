// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * What the agent has just changed, outlined for a moment (`flash-who.ts`
 * says which elements). Nothing here takes a press, and it lies under the
 * selection, the comment pins and what the agent points at.
 *
 * Elements changed together are one SVG path in one fading layer, drawn in
 * screen units and only where they show, so a change of hundreds costs one
 * path per frame of a moving camera.
 */

import { collectMovingSet, type Box, type ElementId, type ElementMeasures } from '@openartifactsai/whiteboard-core';
import { surfaceRef } from '../canvas/surface.ts';
import { boardToScreen } from '../lib/camera.ts';
import { useInteraction } from '../selection/store.ts';
import { maybeSession } from '../services/session.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { lookingBack, useLookingBack } from '../state/looking-back.ts';
import { currentMeasures, useMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';
import { useShownBoard } from '../state/shown-board.ts';
import { FLASH_MS, Rounds, justWritten, marksPath, type Round } from './flash-who.ts';
import { boundsOf, trying } from './focus.ts';

const SVG = 'http://www.w3.org/2000/svg';

/** What this person has in hand: being dragged, with all that goes along, or typed in. */
function inHand(): Iterable<ElementId> {
  const { ids, editing, cropping } = useSelection.getState();
  const held = new Set(useInteraction.getState().transform === null ? [] : collectMovingSet(useBoard.getState().board.content.elements, new Set(ids), currentMeasures()).ids);
  if (editing) held.add(editing.id);
  if (cropping) held.add(cropping);
  return held;
}

/** Starts outlining what the agent changes; returns a function that stops it. */
export function startFlash(): () => void {
  const session = maybeSession();
  const surface = surfaceRef.current;
  if (!session || !surface) return () => {};
  const { db, focus } = session;

  const layer = document.createElement('div');
  layer.className = 'wb-flash';
  layer.setAttribute('aria-hidden', 'true');
  surface.append(layer);

  const rounds = new Rounds();
  const drawn = new Map<Round, SVGPathElement>();
  let frame = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  // Where things lie on the board: worked out once until the board or a size changes.
  let boxes = new Map<ElementId, Box | undefined>();
  let boxesOf: { board: unknown; measures: ElementMeasures } | null = null;
  const boxOf = (id: ElementId): Box | undefined => {
    if (!boxes.has(id)) boxes.set(id, boundsOf(id));
    return boxes.get(id);
  };

  const hidden = (): boolean => !useBoard.getState().revealed || lookingBack() || trying();

  const paint = (): void => {
    cancelAnimationFrame(frame);
    frame = 0;
    clearTimeout(timer);
    if (hidden()) rounds.clear();
    const now = performance.now();
    const showing = rounds.at(now);
    for (const [round, path] of drawn) {
      if (showing.includes(round)) continue;
      path.ownerSVGElement?.remove();
      drawn.delete(round);
    }
    if (showing.length === 0) return;
    const { board } = useBoard.getState();
    const measures = currentMeasures();
    if (boxesOf?.board !== board || boxesOf.measures !== measures) {
      boxes = new Map();
      boxesOf = { board, measures };
    }
    const { camera, width, height } = useCamera.getState();
    const pointed = new Set(focus?.point()?.spots.flatMap((spot) => (spot.location['ids'] as ElementId[] | undefined) ?? []));
    for (const round of showing) {
      let path = drawn.get(round);
      if (!path) {
        round.from = now; // it fades from when it is first drawn
        const svg = document.createElementNS(SVG, 'svg');
        path = document.createElementNS(SVG, 'path');
        svg.append(path);
        layer.append(svg);
        drawn.set(round, path);
      }
      const places: Box[] = [];
      for (const id of round.ids) {
        const box = pointed.has(id) ? undefined : boxOf(id);
        if (box) places.push({ ...boardToScreen(camera, box), w: box.w * camera.zoom, h: box.h * camera.zoom });
      }
      path.setAttribute('d', marksPath(places, width, height));
    }
    timer = setTimeout(paint, Math.max(0, showing[0]!.from + FLASH_MS - now) + 1);
  };
  const later = (): void => {
    if (drawn.size > 0 || rounds.at(performance.now()).length > 0) frame ||= requestAnimationFrame(paint);
  };
  /** Picked up, or typed in: its mark goes, and stays away. */
  const letGo = (): void => {
    if (rounds.at(performance.now()).length === 0) return;
    rounds.drop(inHand());
    later();
  };

  const stops = [
    db.onChange((event) => {
      const ids = justWritten(event);
      if (ids.length === 0 || hidden()) return;
      rounds.add(ids, performance.now());
      letGo();
    }),
    useCamera.subscribe(() => {
      if (drawn.size > 0) paint(); // along with the board, not a frame behind it
    }),
    useBoard.subscribe(later),
    useMeasures.subscribe(later),
    useShownBoard.subscribe(later),
    useLookingBack.subscribe(later),
    useSelection.subscribe(letGo),
    useInteraction.subscribe((state, before) => {
      if (state.transform !== before.transform) letGo();
    }),
    focus?.onChange(later) ?? (() => {}),
  ];
  return () => {
    for (const stop of stops) stop();
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    layer.remove();
  };
}
