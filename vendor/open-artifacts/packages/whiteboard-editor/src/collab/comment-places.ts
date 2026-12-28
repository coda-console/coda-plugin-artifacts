// 已修改（Coda Artifacts）：将白板编辑器文案改为中文。几样一起说的落点和草稿。标签引的字按画出来的算。见 vendor/open-artifacts/CHANGES.md。
/**
 * Where comments sit, without side effects (unit-tested): the place of a
 * thread's anchor on the board now, and the draft of a new comment at a
 * clicked point or a dragged area (its anchor, label, and what the agent
 * reads about it).
 */

import {
  anchorDrawnRect,
  ANCHOR_KIND_LABELS,
  areaAnchorFor,
  arrowBoundsBox,
  areaCommentLabel,
  boardPointTarget,
  commentAnchorMembers,
  commentAreaCover,
  commentBoxCornerPoint,
  createAnchorIdLookup,
  decodeCommentAnchor,
  describeAnchorForAgent,
  effectiveCommentAnchor,
  elementBounds,
  elementPlainText,
  encodeCommentAnchor,
  encodeItemsAnchor,
  itemsTarget,
  MAX_ANCHOR_ITEMS,
  nearestCommentBoxCorner,
  normalizeCommentLabelText,
  partText,
  TEXT_PART,
  type BoardElement,
  type Box,
  type CommentAnchor,
  type ElementMeasures,
} from '@openartifactsai/whiteboard-core';
import type { CommentThread, JsonRecord } from '@openartifactsai/runtime';
import type { Point } from '../lib/camera.ts';

/**
 * A comment anchor as the comments controller holds it: the encoded core
 * anchor, and for a comment being written, what its draft worked out about
 * it (a {@link CommentDraft}). Stored threads' anchors carry the encoded
 * anchor alone: the host keeps their label and location.
 */
export interface BoardAnchor {
  /** The encoded anchor. */
  anchor: string;
  label?: string;
  detail?: string;
  location?: JsonRecord;
  at?: Point | Box;
  /** Coda Artifacts: a dashed frame is drawn round it already. */
  framed?: boolean;
}

/** A comment being written: where it goes, before its first message. */
export interface CommentDraft extends BoardAnchor {
  /** The encoded anchor. */
  anchor: string;
  /** Short human label (`Note "Q3 goals"`). */
  label: string;
  /** What the agent reads about the anchor. */
  detail: string;
  /** Structured location for the agent. */
  location: JsonRecord;
  /** Where the pin sits (board units); a box for an area. */
  at: Point | Box;
}

/** True for the anchor of a comment being written (one made by {@link pointCommentDraft} or {@link areaCommentDraft}). */
export function isCommentDraft(anchor: BoardAnchor): anchor is CommentDraft {
  return anchor.label !== undefined && anchor.detail !== undefined && anchor.location !== undefined && anchor.at !== undefined;
}

/** Where a thread's pin sits now. */
export interface ThreadPlace {
  /** The pin, board units. */
  point: Point;
  /** The area, for an area comment. */
  rect?: Box;
  /** The element it is on, for a comment on an element. */
  id?: string;
  /** Those of the picked elements that are left, for a comment on several of them. */
  ids?: string[];
}

/** The anchor to read a stored thread by: of a comment on several elements, its `location` says which. */
export function threadAnchor(thread: Pick<CommentThread, 'anchor'> & Partial<Pick<CommentThread, 'location'>>): string {
  return effectiveCommentAnchor(thread.anchor, thread.location);
}

/**
 * Where an anchor sits on the board now; `undefined` when what it was on is
 * gone (or the anchor is unreadable, or it is about the whole board).
 */
export function anchorPlace(anchor: string, elements: readonly BoardElement[], measures?: ElementMeasures, zoom?: number): ThreadPlace | undefined {
  if (anchor === '') return undefined;
  // Several picked elements: around those left, the pin on the top-right corner.
  const members = commentAnchorMembers(anchor);
  if (members) {
    const target = itemsTarget(members, elements, measures);
    return target && { point: commentBoxCornerPoint(target.rect, 1), rect: target.rect, ids: target.ids };
  }
  const decoded = decodeCommentAnchor(anchor, createAnchorIdLookup(elements.map((element) => element.id)));
  if (decoded === null) return undefined;
  switch (decoded.kind) {
    case 'board':
      return { point: { x: decoded.x, y: decoded.y } };
    case 'item': {
      const element = elements.find((other) => other.id === decoded.id);
      const box = element ? elementBounds(element, measures) : undefined;
      return box ? { point: { x: box.x + decoded.fx * box.w, y: box.y + decoded.fy * box.h }, id: decoded.id } : undefined;
    }
    case 'area':
    case 'item-area': {
      const rect = anchorDrawnRect(anchor, elements, measures, zoom);
      return rect ? { point: commentBoxCornerPoint(rect, decoded.corner), rect, ...(decoded.kind === 'item-area' ? { id: decoded.id } : {}) } : undefined;
    }
  }
}

/** A short human label of an element: `Note "Q3 goals"`. */
export function elementCommentLabel(element: BoardElement): string {
  const kind = ANCHOR_KIND_LABELS[element.type];
  // The words as drawn: no `**`, no link addresses.
  const text = normalizeCommentLabelText(partText(element, TEXT_PART) ?? elementPlainText(element), 32);
  return text ? `${kind} "${text}"` : kind;
}

/** The draft for a comment at a board point (on the element under it, if any). */
export function pointCommentDraft(point: Point, elements: readonly BoardElement[], measures?: ElementMeasures, zoom?: number): CommentDraft {
  const hitId = boardPointTarget(point.x, point.y, elements, measures).selected[0];
  const element = hitId === undefined ? undefined : elements.find((other) => other.id === hitId);
  const box = element ? elementBounds(element, measures) : undefined;
  const anchor: CommentAnchor =
    element && box && box.w > 0 && box.h > 0
      ? { kind: 'item', id: element.id, fx: Math.min(1, Math.max(0, (point.x - box.x) / box.w)), fy: Math.min(1, Math.max(0, (point.y - box.y) / box.h)) }
      : { kind: 'board', x: Math.round(point.x), y: Math.round(point.y) };
  const encoded = encodeCommentAnchor(anchor);
  return {
    anchor: encoded,
    label: element ? elementCommentLabel(element) : '白板',
    detail: describeAnchorForAgent(encoded, elements, measures, zoom),
    location: { x: Math.round(point.x), y: Math.round(point.y), ...(element ? { ids: [element.id] } : {}) },
    at: point,
  };
}

/**
 * The draft for a comment on picked elements (those of `ids` the board has):
 * one is a comment on that element, several one on the box around them that
 * names each, and past {@link MAX_ANCHOR_ITEMS} a comment on that box as an
 * area. `undefined` when the board has none of them.
 */
export function elementsCommentDraft(ids: readonly string[], elements: readonly BoardElement[], measures?: ElementMeasures, zoom?: number): CommentDraft | undefined {
  const byId = new Map(elements.map((element) => [element.id, element]));
  const picked = [...new Set(ids)].flatMap((id) => byId.get(id) ?? []);
  // Arrows last: an older reader pins to the first, and an arrow has no box to pin on.
  const ordered = [...picked.filter((element) => element.type !== 'arrow'), ...picked.filter((element) => element.type === 'arrow')];
  const first = ordered[0];
  if (!first) return undefined;
  const members = ordered.map((element) => element.id);
  const target = itemsTarget(members, elements, measures);
  if (ordered.length === 1) {
    const box = elementBounds(first, measures);
    // An arrow is commented on as a click on it does: a point, naming it.
    const line = box ? undefined : first.type === 'arrow' ? arrowBoundsBox(first, byId, measures) : undefined;
    const at = box ? { x: box.x + box.w, y: box.y } : line ? { x: line.x + line.w / 2, y: line.y + line.h / 2 } : undefined;
    if (!at) return undefined;
    const encoded = encodeCommentAnchor(box ? { kind: 'item', id: first.id, fx: 1, fy: 0 } : { kind: 'board', x: Math.round(at.x), y: Math.round(at.y) });
    return {
      anchor: encoded,
      label: elementCommentLabel(first),
      detail: describeAnchorForAgent(encoded, elements, measures, zoom),
      location: { x: Math.round(at.x), y: Math.round(at.y), ids: members },
      at,
    };
  }
  if (!target) return undefined;
  if (ordered.length > MAX_ANCHOR_ITEMS) return areaCommentDraft(target.rect, { x: target.rect.x + target.rect.w, y: target.rect.y }, elements, measures, zoom);
  const encoded = encodeItemsAnchor(members);
  return {
    anchor: encoded,
    label: `${elementCommentLabel(first)} 等 ${members.length} 个`,
    detail: describeAnchorForAgent(encoded, elements, measures, zoom),
    // No w and h: with them a reader takes whatever is in the box now.
    location: { x: Math.round(target.rect.x), y: Math.round(target.rect.y), ids: members, picked: true },
    at: target.rect,
  };
}

/** The draft for a comment on a dragged area. */
export function areaCommentDraft(rect: Box, release: Point, elements: readonly BoardElement[], measures?: ElementMeasures, zoom?: number): CommentDraft {
  const cover = commentAreaCover(rect, elements, measures, zoom);
  const corner = nearestCommentBoxCorner(rect, release);
  const encoded = encodeCommentAnchor(areaAnchorFor(rect, corner, cover));
  return {
    anchor: encoded,
    label: areaCommentLabel(cover, '区域'),
    detail: describeAnchorForAgent(encoded, elements, measures, zoom),
    location: {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      w: Math.round(rect.w),
      h: Math.round(rect.h),
      ids: cover.items.slice(0, 50).map((element) => element.id),
    },
    at: rect,
  };
}
