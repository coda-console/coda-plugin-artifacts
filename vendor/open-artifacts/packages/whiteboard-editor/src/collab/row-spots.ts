// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * Where the row each comment on words or a cell is about lies, read off the
 * page after it is drawn: its pin stands outside the element, level with it.
 */

import { useLayoutEffect, useState } from 'react';
import type { CommentThread, JsonRecord, TextTools } from '@openartifactsai/runtime';
import { drawnText, elementLayoutBox, partText, shownTurn, TEXT_PROFILES, type BoardElement, type ElementMeasures } from '@openartifactsai/whiteboard-core';
import { drawnStart, partHolder } from '../elements/drawn-words.ts';
import { elementDomId } from '../elements/item.tsx';
import { serializeEditorText } from '../elements/rich-text.ts';
import { surfaceWords } from '../elements/surface-words.ts';
import { screenToBoard, type Point } from '../lib/camera.ts';
import { surfaceRef } from '../canvas/surface.ts';
import { maybeSession } from '../services/session.ts';
import { useCamera } from '../state/camera.ts';
import { useSelection } from '../state/selection.ts';
import { saidPlace, saidRange, useSaid } from './said.ts';

/** The ends of a row on an element's right and left edges (board units). */
export interface RowSpot {
  right: Point;
  left: Point;
  /** The element is picked: its connecting dots are on the right edge, and the pin keeps outside them. */
  picked: boolean;
}

/** What tells one pointed-at place from another. */
export function spotKey(location: JsonRecord | undefined): string | null {
  const place = saidPlace(location);
  return place && `${place.id}|${place.part}|${place.anchor ?? ''}`;
}

/** The screen box of where the words (or the cell) start, as drawn now. */
function drawnBox(node: Element, element: BoardElement, part: string, anchor: string | null, words: TextTools): DOMRect | null {
  const holder = partHolder(node, part);
  if (!holder) return null;
  if (anchor === null) return holder.getBoundingClientRect();
  const range = saidRange(element, part, anchor, words);
  if (!range) return null;
  const surface = holder.querySelector<HTMLElement>('[contenteditable]');
  let drawn: Range | null;
  if (surface) {
    // Being typed in: the surface's own DOM, whose words may differ (typed arrows).
    const typed = surfaceWords(surface);
    const profile = element.type === 'table' ? TEXT_PROFILES.cell : element.type === 'note' ? TEXT_PROFILES.note : element.type === 'text' ? TEXT_PROFILES.text : TEXT_PROFILES.block;
    const spot = words.follow(range, words.hunks(drawnText(serializeEditorText(surface, profile), profile), typed.text));
    drawn = spot && typed.range(spot.from, spot.to);
  } else drawn = drawnStart(holder, range.from, range.to);
  return drawn?.getClientRects()[0] ?? null;
}

const turned = (point: Point, about: Point, degrees: number): Point => {
  const radians = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
  const [x, y] = [point.x - about.x, point.y - about.y];
  return { x: about.x + x * cos - y * sin, y: about.y + x * sin + y * cos };
};

function measure(locations: readonly (JsonRecord | undefined)[], elements: readonly BoardElement[], measures: ElementMeasures): Map<string, RowSpot> {
  const spots = new Map<string, RowSpot>();
  const words = maybeSession()?.words;
  // Read nothing off the page (it forces a layout, on every frame of a drag) when no comment points into an element.
  const surface = locations.some(saidPlace) ? surfaceRef.current?.getBoundingClientRect() : undefined;
  if (!words || !surface) return spots;
  const byId = new Map(elements.map((element) => [element.id as string, element]));
  const picked = useSelection.getState();
  const { camera } = useCamera.getState();
  for (const location of locations) {
    const place = saidPlace(location);
    const key = spotKey(location);
    if (!place || key === null || spots.has(key)) continue;
    const element = byId.get(place.id);
    const node = element && document.getElementById(elementDomId(element.id));
    const box = element && elementLayoutBox(element, measures);
    if (!element || !node || !box || partText(element, place.part) === null) continue;
    const rect = drawnBox(node, element, place.part, place.anchor, words);
    if (!rect) continue;
    const middle = screenToBoard(camera, { x: rect.left + rect.width / 2 - surface.left, y: rect.top + rect.height / 2 - surface.top });
    const centre = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
    const turn = shownTurn(element);
    // The row's height in the element as it lies before turning.
    const { y } = turned(middle, centre, -turn);
    const tenth = (point: Point): Point => ({ x: Math.round(point.x * 10) / 10, y: Math.round(point.y * 10) / 10 });
    spots.set(key, {
      right: tenth(turned({ x: box.x + box.w, y }, centre, turn)),
      left: tenth(turned({ x: box.x, y }, centre, turn)),
      picked: picked.ids.includes(element.id) && picked.editing === null,
    });
  }
  return spots;
}

/** The rows of the threads and the words being written, measured again whenever what is drawn may have moved. */
export function useRowSpots(
  threads: readonly CommentThread[],
  draft: { location?: JsonRecord | undefined } | null,
  drafts: readonly { anchor: { location?: JsonRecord | undefined } }[],
  elements: readonly BoardElement[],
  measures: ElementMeasures,
): ReadonlyMap<string, RowSpot> {
  const said = useSaid((state) => state.said);
  const zoom = useCamera((state) => state.camera.zoom);
  const ids = useSelection((state) => state.ids);
  const editing = useSelection((state) => state.editing);
  const [spots, setSpots] = useState<ReadonlyMap<string, RowSpot>>(new Map());
  useLayoutEffect(() => {
    const next = measure([...threads.map((thread) => thread.location), draft?.location, ...drafts.map((one) => one.anchor.location)], elements, measures);
    setSpots((was) => (JSON.stringify([...was]) === JSON.stringify([...next]) ? was : next));
  }, [threads, draft, drafts, elements, measures, said, zoom, ids, editing]);
  return spots;
}
