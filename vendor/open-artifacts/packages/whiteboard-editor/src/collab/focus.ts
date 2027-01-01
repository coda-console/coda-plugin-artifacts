// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * The two halves of the `focus` capability on the board: what this person
 * looks at and has selected, told to the module for the agent to ask; and
 * the elements the agent points at, ringed until someone puts them away
 * (the drawing is `@openartifactsai/editor-kit/focus`, shared by every editor).
 */

import { createPointed, createWorking, type Pointed } from '@openartifactsai/editor-kit/focus';
import type { JsonRecord, PointedSpot, Sight, WorkMark } from '@openartifactsai/runtime';
import { TEXT_PART, arrowBoundsBox, cellPart, elementBounds, followViewArea, partCell, partText, textParts, type Box, type ElementId } from '@openartifactsai/whiteboard-core';
import { surfaceRef } from '../canvas/surface.ts';
import { partHolder, wordRects } from '../elements/drawn-words.ts';
import { boardToScreen, screenToBoard } from '../lib/camera.ts';
import { claimFrame } from './claim-frames.ts';
import { contentBounds, glideToReveal } from '../services/navigation.ts';
import { maybeSession } from '../services/session.ts';
import { stayNow } from '../services/stay.ts';
import { boardVersion } from '../services/sync.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { lookingBack, useLookingBack } from '../state/looking-back.ts';
import { currentMeasures, shownMeasures, useMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';
import { seenBoard, shownVersion, useShownBoard } from '../state/shown-board.ts';
import { useComments } from './comments.ts';
import { layerBounds, pickedLayerPart } from './layer-spot.ts';
import { useProposals } from './proposal-panel.ts';
import { createPointedTint, saidPlace } from './said.ts';
import { wordRange } from './word-range.ts';
import { typedPick } from './say-words.ts';

/** Whether a panel's effect is drawn over the board (an old version is not one). */
export const trying = (): boolean => !lookingBack() && useShownBoard.getState().board !== useBoard.getState().board;

/** What is selected, shaped as a comment's `location`: elements, a table cell, a drawing's layer, or the words picked while typing. */
function selectedNow(): JsonRecord | null {
  if (lookingBack()) {
    const { picked } = useLookingBack.getState();
    return picked.length > 0 ? { ids: [...picked] } : null;
  }
  const { byId } = useBoard.getState();
  const { editing, ids } = useSelection.getState();
  const element = editing && byId.get(editing.id);
  if (editing && element) {
    const part = editing.kind === 'cell' ? cellPart(editing.row, editing.col) : editing.kind === 'element' && textParts(element).includes(TEXT_PART) ? TEXT_PART : null;
    const picked = part === null ? null : typedPick(editing.id, part);
    const words = maybeSession()?.words;
    if (part !== null && picked && words) return { ids: [editing.id], part, text: JSON.parse(words.anchor(picked.seen, picked)) as JsonRecord };
    return { ids: [editing.id], ...(editing.kind === 'cell' ? { part: part! } : {}) };
  }
  const layer = pickedLayerPart();
  if (layer) return { ids: [layer.id], part: layer.part };
  const here = ids.filter((id) => byId.has(id));
  return here.length > 0 ? { ids: here } : null;
}

/** What this person has in front of them; `null` until the board is shown. */
export function sightNow(): Sight | null {
  if (!useBoard.getState().revealed) return null;
  const { camera, width, height, insets } = useCamera.getState();
  const area = followViewArea(camera, { w: width, h: height, top: insets.top, bottom: insets.bottom });
  const measures = shownMeasures();
  const inView = seenBoard().elements.flatMap((element) => {
    const box = elementBounds(element, measures);
    const seen = box && box.x < area.x + area.w && box.x + box.w > area.x && box.y < area.y + area.h && box.y + box.h > area.y;
    return seen ? [{ id: element.id, box }] : [];
  });
  inView.sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
  const { open, proposals } = useProposals.getState();
  const title = trying() ? proposals.find((one) => one.id === open)?.title : undefined;
  return {
    // With a panel's effect drawn over it, what is on screen is no version of the board.
    at: trying() ? null : lookingBack() ? shownVersion() ?? null : boardVersion(),
    seeing: {
      x: Math.round(area.x),
      y: Math.round(area.y),
      w: Math.round(area.w),
      h: Math.round(area.h),
      zoom: Math.round(camera.zoom * 100) / 100,
      ids: inView.map(({ id }) => id),
    },
    selected: selectedNow(),
    ...(lookingBack() ? { old: true as const } : {}),
    ...(title === undefined ? {} : { trying: title }),
  };
}

const idOf = (spot: PointedSpot): ElementId | undefined => (spot.location['ids'] as ElementId[] | undefined)?.[0];

/** Where an element lies on the board, a section with its title; an arrow by its line, also when it joins two elements. */
export const boundsOf = (id: ElementId | undefined): Box | undefined => {
  const { byId } = useBoard.getState();
  const element = id === undefined ? undefined : byId.get(id);
  return element?.type === 'arrow' ? arrowBoundsBox(element, byId, currentMeasures()) : element && contentBounds([element]);
};

/** Where a board box lies on the page. */
function onPage(box: Box | undefined): Box | null {
  const surface = surfaceRef.current;
  if (!box || !surface) return null;
  const { camera } = useCamera.getState();
  const { left, top } = surface.getBoundingClientRect();
  const at = boardToScreen(camera, { x: box.x, y: box.y });
  return { x: left + at.x, y: top + at.y, w: box.w * camera.zoom, h: box.h * camera.zoom };
}

/** A point on the empty board is ringed as a point on a picture is: this far round it, on screen. */
const AROUND = 22;

/**
 * The words or the cell a spot is about, where they are drawn (page coordinates). `bare`: words, tinted rather than
 * ringed. `null`: not about those, or none are drawn here. `gone`: they are not on the board any more.
 */
function drawnPart(spot: PointedSpot): (Box & { bare?: boolean }) | 'gone' | null {
  const place = saidPlace(spot.location);
  const element = place && useBoard.getState().byId.get(place.id as ElementId);
  const words = maybeSession()?.words;
  if (!place || !element || (place.anchor === null && !cellOnly(place.part))) return null;
  if (partText(element, place.part) === null) return cellOnly(place.part) || place.part === TEXT_PART ? 'gone' : null;
  const node = surfaceRef.current?.querySelector(`[data-wb-id="${CSS.escape(element.id)}"]`);
  const holder = node && partHolder(node, place.part);
  if (!holder) return null;
  if (place.anchor === null) {
    const { left, top, width, height } = holder.getBoundingClientRect();
    return { x: left, y: top, w: width, h: height };
  }
  if (!words) return null;
  const range = wordRange(holder, element, place.part, place.anchor, words);
  if (!range) return 'gone';
  const rects = wordRects(range);
  if (rects.length === 0) return null;
  const x = Math.min(...rects.map((rect) => rect.left));
  const y = Math.min(...rects.map((rect) => rect.top));
  return { x, y, w: Math.max(...rects.map((rect) => rect.right)) - x, h: Math.max(...rects.map((rect) => rect.bottom)) - y, bare: true };
}
const cellOnly = (part: string): boolean => partCell(part) !== null;

/** Where what the agent points at lies on the board, for everything but words and cells: an area, a layer, an element, a point. */
function spotBounds(spot: PointedSpot): Box | undefined {
  const { x, y, w, h, part } = spot.location as { x?: number; y?: number; w?: number; h?: number; part?: unknown };
  // An area names what it covers as well: the area is what is meant.
  if (w !== undefined && h !== undefined && w > 0 && h > 0) return { x: x!, y: y!, w, h };
  const id = idOf(spot);
  if (id !== undefined) {
    const layer = typeof part === 'string' ? layerBounds(useBoard.getState().byId.get(id), part) : undefined;
    return layer ?? boundsOf(id);
  }
  if (x === undefined || y === undefined) return undefined;
  const around = AROUND / useCamera.getState().camera.zoom;
  return { x: x - around, y: y - around, w: 2 * around, h: 2 * around };
}

/** Where a spot is on the page. */
function spotOnPage(spot: PointedSpot): (Box & { bare?: boolean }) | null {
  const drawn = drawnPart(spot);
  return drawn === 'gone' ? null : drawn ?? onPage(spotBounds(spot));
}

/** The same on the board, to glide to. */
function spotOnBoard(spot: PointedSpot): Box | undefined {
  const drawn = drawnPart(spot);
  const surface = surfaceRef.current;
  if (drawn === 'gone') return undefined;
  if (!drawn || !surface) return spotBounds(spot);
  const { camera } = useCamera.getState();
  const { left, top } = surface.getBoundingClientRect();
  const at = screenToBoard(camera, { x: drawn.x - left, y: drawn.y - top });
  return { x: at.x, y: at.y, w: drawn.w / camera.zoom, h: drawn.h / camera.zoom };
}

/** 助手正弄着的一片在白板上占哪：圈的空地和归它的元素（按量到的尺寸），和认领框同一个算法。 */
function workBounds({ id, ids, area }: WorkMark): Box | undefined {
  return claimFrame({ key: id, ...(ids ? { ids: [...ids] as ElementId[] } : {}), ...area }, useBoard.getState().board.content.elements, currentMeasures());
}

let pointed: Pointed | null = null;

/** Escape with nothing left to step out of: puts away what the agent points at. */
export const dismissPointed = (): boolean => pointed?.dismiss() ?? false;

/** Starts both halves; returns a function that stops them. */
export function startFocus(): () => void {
  const focus = maybeSession()?.focus;
  const surface = surfaceRef.current;
  if (!focus || !surface) return () => {};

  const watching = focus.watch(sightNow, stayNow);
  const layer = document.createElement('div');
  layer.className = 'wb-pointed';
  // A press on what is drawn here is not a press on the board.
  layer.dataset['noPan'] = '';
  surface.append(layer);
  const tint = createPointedTint();
  const drawing = createPointed(focus, {
    frame: () => surface,
    layer: () => ({ near: layer, edge: layer }),
    box: spotOnPage,
    paint: (spots) => tint.show(spots && spots.map((spot) => spot.location)),
    typing: () => onPage(boundsOf(useSelection.getState().editing?.id)),
    go(spot) {
      const box = spotOnBoard(spot);
      if (box) glideToReveal(box);
    },
    hidden: () => !useBoard.getState().revealed || lookingBack() || trying(),
  });
  pointed = drawing;
  const working = createWorking(focus, {
    frame: () => surface,
    layer: () => ({ near: layer, edge: layer }),
    box: (work) => onPage(workBounds(work)),
    go(work) {
      const box = workBounds(work);
      if (box) glideToReveal(box);
    },
    hidden: () => !useBoard.getState().revealed || lookingBack() || trying(),
  });
  const marks = (): void => {
    drawing.moved();
    working.moved();
  };

  const both = (): void => {
    watching.moved();
    marks();
  };
  const selection = (): void => watching.moved();
  document.addEventListener('selectionchange', selection);
  const stops = [
    useCamera.subscribe((state, before) => {
      if (state.camera !== before.camera || state.width !== before.width || state.height !== before.height || state.insets !== before.insets) both();
    }),
    useShownBoard.subscribe(both),
    useBoard.subscribe((state, before) => {
      if (state.revealed !== before.revealed || state.board !== before.board) both();
      else if (state.pending !== before.pending || state.status !== before.status) watching.moved(); // which version it is
    }),
    useMeasures.subscribe(marks),
    useSelection.subscribe(both),
    useLookingBack.subscribe(both),
    useComments.subscribe(marks),
    () => document.removeEventListener('selectionchange', selection),
    () => drawing.stop(),
    () => tint.stop(),
    () => working.stop(),
    () => watching.stop(),
    () => layer.remove(),
  ];
  return () => {
    pointed = null;
    for (const stop of stops) stop();
  };
}
