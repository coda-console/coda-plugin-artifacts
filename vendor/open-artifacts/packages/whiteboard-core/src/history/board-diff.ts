// 已修改（Coda Artifacts）：撤销、重做一步涉及多个元素时也按字段合并，不再整个值覆盖；新增 withoutLaterChanges：只退这一步改过、之后没再被改过的字段（采纳方案的那一步用）；它的先后只算最少的那几个真挪过的，撤销时放回没被别人挪过的邻居旁边，和字段分开判断；页面自己撑开的大小不算改动（asLeft），跟着宿主走的贴纸退回宿主上原来的地方；先后已经回去了的不再退一次（movedBack）；在别人换过的先后上只挪自己动过的那几个（rebaseOrder）。链接卡的 w、h 是一对，有一个后来被改过，撤销、重做都不碰这两个（linkSizeChanged）。见 vendor/open-artifacts/CHANGES.md。
/**
 * Board diffs for undo: what one edit changed (elements before and after,
 * and their drawing order), and how to apply that change forward or back to
 * a board that others may have changed since.
 *
 * Applying merges by field groups: only the fields the step changed (and the
 * fields that go with them) are written, so undoing a move does not revert
 * someone else's text edit of the same note. This holds for a step that
 * changed one element and for a step that changed several (each element is
 * merged on its own). Tables and SVG drawings that the step redraws are applied
 * as whole values; a redrawn drawing still keeps where someone else put it
 * ({@link rebaseRedrawnDrawing}). Elements the step added or removed are added
 * or removed whole.
 */

import { canonicalValuesEqual } from '../json.ts';
import { checkSvgSource, decodeSvgDataUrl, isSvgBase64DataUrl } from '../image-source.ts';
import { tryNormalizeElement } from '../normalize.ts';
import {
  MAX_BOARD_ELEMENTS,
  arrowHeads,
  elementTurn,
  isElementLocked,
  isRotatableElement,
  withElementTurn,
  type BoardContent,
  type BoardElement,
  type ElementId,
} from '../schema.ts';
import { followStickerHosts, nearlySameOffset } from '../sticker-hosts.ts';
import { mergeTableEdit } from '../table.ts';
import { overflowFitSize, widenTextWrapToFit } from '../text/fit.ts';
import { everyArrowEndId, keepEmbedStatesFrom, normalizeBoardContent, sameGroupList, setArrowHeads, withElementGroups } from './content.ts';

/** One element's change: absent `before` means added, absent `after` removed. */
export interface ElementChange {
  before?: BoardElement;
  after?: BoardElement;
}

/** The drawing order around a step, and the ids whose place it changed. */
export interface OrderChange {
  before: ElementId[];
  after: ElementId[];
  ids: Set<ElementId>;
  /** Moved again by others since: `ids` go back next to a neighbour that was not ({@link withoutLaterChanges}). */
  shifted?: ReadonlySet<ElementId>;
}

/** What one step changed. */
export interface BoardDiff {
  touched: Map<ElementId, ElementChange>;
  order?: OrderChange;
}

/** Which way a diff is applied. */
export type DiffDirection = 'forward' | 'back';

/** Fields that change together. */
export const FIELD_GROUPS = {
  place: ['x', 'y', 'tilt'],
  box: ['w', 'h'],
  paint: ['color', 'ink'],
  from: ['from', 'fromSide'],
  to: ['to', 'toSide'],
  heads: ['head', 'heads'],
} as const;

/** When one field of a group changed, every field of the group is written. */
export const LINKED_FIELD_GROUPS: readonly (readonly string[])[] = [
  // A stroke's pen widths belong to its points, one per point.
  ['points', 'widths'],
  ...Object.values(FIELD_GROUPS),
  ['text', 'words', 'author'],
  ['label', 'words'],
  ['color', 'hollow', 'stroke', 'ink'],
  ['size', 'wrap'],
  ['durationMs', 'endsAt', 'remainingMs'],
  ['from', 'fromSide', 'to', 'toSide', 'jog', 'bends'],
];

/** Elements applied whole (their fields do not merge meaningfully). */
export function isWholeValueElement(element: BoardElement): boolean {
  return element.type === 'table' || (element.type === 'image' && isSvgBase64DataUrl(element.src));
}

/** True when a step from `source` to `wanted` keeps the same drawing, so its fields merge one by one. */
function keepsDrawing(source: BoardElement | undefined, wanted: BoardElement): boolean {
  return wanted.type === 'image' && source?.type === 'image' && source.src === wanted.src;
}

/** The viewBox of a base64 drawing, as text (`undefined` when unreadable). */
function drawingViewBoxKey(src: string): string | undefined {
  const svg = decodeSvgDataUrl(src);
  const check = svg === undefined ? undefined : checkSvgSource(svg);
  return check === undefined || typeof check === 'string' ? undefined : `${check.x} ${check.y} ${check.w} ${check.h}`;
}

/**
 * A step that swaps a drawing's picture (`next.src` differs from what the
 * step left) keeps where the drawing is now when someone moved it since:
 * position and turn always, size and crop only when both pictures share a
 * viewBox (otherwise the old size would stretch the new picture).
 */
export function rebaseRedrawnDrawing(next: BoardElement, current: BoardElement, source: BoardElement | undefined): BoardElement {
  if (next.type !== 'image' || current.type !== 'image' || source?.type !== 'image' || next.src === source.src || !isSvgBase64DataUrl(next.src)) return next;
  const sameFrame = drawingViewBoxKey(next.src) !== undefined && drawingViewBoxKey(next.src) === drawingViewBoxKey(current.src);
  const fields = ['x', 'y', 'turn', ...(sameFrame ? ['w', 'h', 'crop'] : [])];
  const kept = new Map(Object.entries(next));
  const now = new Map(Object.entries(current));
  const before = new Map(Object.entries(source));
  for (const field of fields) {
    if (canonicalValuesEqual(now.get(field), before.get(field))) continue;
    const value = now.get(field);
    if (value === undefined) kept.delete(field);
    else kept.set(field, value);
  }
  return tryNormalizeElement(Object.fromEntries(kept)) ?? next;
}

/** True when the step modified more than one existing element. */
export function diffChangesSeveral(diff: BoardDiff): boolean {
  let count = 0;
  for (const change of diff.touched.values()) if (change.before !== undefined && change.after !== undefined && ++count > 1) return true;
  return false;
}

/**
 * What changed between two contents. With a `scope`, only those ids count
 * (plus arrows that lost an end removed in scope). `null` when nothing did.
 */
export function diffBoardContents(before: BoardContent, after: BoardContent, scope?: Iterable<ElementId>): BoardDiff | null {
  const beforeById = new Map(before.elements.map((element) => [element.id, element]));
  const afterById = new Map(after.elements.map((element) => [element.id, element]));
  const scopeIds = scope === undefined ? undefined : new Set(scope);
  if (scopeIds !== undefined) {
    const removedInScope = (id: ElementId): boolean => scopeIds.has(id) && !afterById.has(id);
    for (const [id, element] of beforeById) {
      if (!afterById.has(id) && element.type === 'arrow' && !everyArrowEndId(element, (end) => !removedInScope(end))) scopeIds.add(id);
    }
  }
  const inScope = (id: ElementId): boolean => scopeIds === undefined || scopeIds.has(id);
  const touched = new Map<ElementId, ElementChange>();
  for (const [id, element] of beforeById) {
    if (!inScope(id)) continue;
    const next = afterById.get(id);
    if (next === undefined) touched.set(id, { before: element });
    else if (next !== element && JSON.stringify(next) !== JSON.stringify(element)) touched.set(id, { before: element, after: next });
  }
  for (const [id, element] of afterById) if (!beforeById.has(id) && inScope(id)) touched.set(id, { after: element });
  const beforeOrder = before.elements.map((element) => element.id).filter((id) => afterById.has(id));
  const afterOrder = after.elements.map((element) => element.id).filter((id) => beforeById.has(id));
  const orderIds = new Set<ElementId>();
  beforeOrder.forEach((id, index) => {
    if (afterOrder[index] !== id && inScope(id)) orderIds.add(id);
  });
  for (const [id, change] of touched) if (change.before === undefined || change.after === undefined) orderIds.add(id);
  if (touched.size === 0 && orderIds.size === 0) return null;
  return {
    touched,
    ...(orderIds.size > 0
      ? { order: { before: before.elements.map((element) => element.id), after: after.elements.map((element) => element.id), ids: orderIds } }
      : {}),
  };
}

/**
 * The fewest ids whose moving takes the order `from` to `to`: those outside a longest run both list in the same order
 * (of the ids in both). Where several runs are as long, the one with the most of `keep`.
 */
export function movedIds(from: readonly ElementId[], to: readonly ElementId[], keep: ReadonlySet<ElementId> = new Set()): Set<ElementId> {
  const places = new Map(to.map((id, index) => [id, index]));
  const ids = from.filter((id) => places.has(id));
  const moved = new Set(ids);
  // The best run ending at each id: its length, then how many of `keep` it holds.
  const runs: Array<{ length: number; kept: number; back: number }> = [];
  let best = -1;
  ids.forEach((id, index) => {
    const run = { length: 0, kept: 0, back: -1 };
    for (let back = 0; back < index; back += 1) {
      const other = runs[back]!;
      if (places.get(ids[back]!)! < places.get(id)! && (other.length > run.length || (other.length === run.length && other.kept > run.kept))) Object.assign(run, other, { back });
    }
    run.length += 1;
    if (keep.has(id)) run.kept += 1;
    runs.push(run);
    const longest = runs[best];
    if (longest === undefined || run.length > longest.length || (run.length === longest.length && run.kept > longest.kept)) best = index;
  });
  for (let at = best; at >= 0; at = runs[at]!.back) moved.delete(ids[at]!);
  return moved;
}

/**
 * How many moves nearer the order `now` is to how it was `before` a step than to how the step left it (`after`); negative
 * while it is nearer to the latter, or both come to the same for what is there. Which of two that changed places was moved
 * cannot be told, so what looks like others having moved about a step may be the step taken back.
 */
export function movedBack(before: readonly ElementId[], after: readonly ElementId[], now: readonly ElementId[]): number {
  const there = new Set(now);
  if (movedIds(before.filter((id) => there.has(id)), after).size === 0) return -1;
  return movedIds(after, now).size - movedIds(before, now).size;
}

/**
 * The diff of one adopted proposal, scoped to the ids it wrote. A change of
 * drawing order names none (it is one field of the board's own document), so
 * the ids that changed place count too: only the fewest that did, not those
 * that merely stand elsewhere because of them.
 */
export function diffAdoption(before: BoardContent, after: BoardContent, ids?: Iterable<ElementId>): BoardDiff | null {
  const moved = movedIds(before.elements.map((element) => element.id), after.elements.map((element) => element.id));
  const diff = diffBoardContents(before, after, ids && [...ids, ...moved]);
  if (diff === null) return null;
  const { touched, order } = diff;
  if (order === undefined) return diff;
  const made = [...touched].flatMap(([id, change]) => (change.before === undefined || change.after === undefined ? [id] : []));
  const placed = new Set([...moved, ...made]);
  return { touched, ...(placed.size > 0 ? { order: { ...order, ids: placed } } : {}) };
}

/**
 * Moves the `ids` back to where `order` had them, relative to their neighbours. With `shifted` (those others moved
 * since), next to the nearest neighbour that is not one of them, before it or after it.
 */
export function restoreRecordedOrder<T extends { id: ElementId }>(elements: readonly T[], order: readonly ElementId[], ids: ReadonlySet<ElementId>, shifted?: ReadonlySet<ElementId>): T[] {
  const byId = new Map(elements.map((element) => [element.id, element]));
  const kept = elements.filter((element) => !ids.has(element.id));
  order.forEach((id, index) => {
    const element = byId.get(id);
    if (!ids.has(id) || element === undefined) return;
    const positions = new Map(kept.map((item, at) => [item.id, at]));
    let insertAt = 0;
    if (shifted !== undefined) {
      const stays = (other: ElementId): boolean => positions.has(other) && !shifted.has(other);
      const previous = order.slice(0, index).findLast(stays);
      const next = order.slice(index + 1).find(stays);
      if (previous !== undefined || next !== undefined) {
        kept.splice(previous !== undefined ? positions.get(previous)! + 1 : positions.get(next!)!, 0, element);
        return;
      }
    }
    for (let back = index - 1; back >= 0; back--) {
      const position = positions.get(order[back]!);
      if (position !== undefined) {
        insertAt = position + 1;
        break;
      }
    }
    kept.splice(insertAt, 0, element);
  });
  return kept;
}

/** Keeps a link or drawing style someone else set on an image when the step did not change it. */
export function rebaseImageHref(next: BoardElement, current: BoardElement, base: BoardElement | undefined): BoardElement {
  if (next.type !== 'image' || current.type !== 'image' || base?.type !== 'image') return next;
  let result = next;
  if (next.href === base.href && next.href !== current.href) {
    const { href: _href, ...rest } = result;
    result = current.href === undefined ? rest : { ...rest, href: current.href };
  }
  if (next.style === base.style && next.style !== current.style) {
    const { style: _style, ...rest } = result;
    result = current.style === undefined ? rest : { ...rest, style: current.style };
  }
  return result;
}

/** Keeps a rotation someone else set when the step did not rotate. */
export function rebaseTurn(next: BoardElement, current: BoardElement, base: BoardElement | undefined): BoardElement {
  if (!isRotatableElement(next) || base === undefined || elementTurn(next) !== elementTurn(base) || elementTurn(next) === elementTurn(current)) return next;
  return withElementTurn(next, elementTurn(current));
}

/** Keeps a lock someone else set when the step did not lock or unlock. */
export function rebaseLock(next: BoardElement, current: BoardElement, base: BoardElement | undefined): BoardElement {
  if (base === undefined || isElementLocked(next) !== isElementLocked(base) || isElementLocked(next) === isElementLocked(current)) return next;
  const { locked: _locked, ...rest } = next;
  const relocked = isElementLocked(current) ? { ...rest, locked: true as const } : rest;
  return tryNormalizeElement(relocked) ?? next;
}

/** Keeps a sticker's current host when the step moved the sticker. */
export function rebaseStickerHost(next: BoardElement, current: BoardElement, base: BoardElement): BoardElement {
  if (next.type !== 'sticker' || current.type !== 'sticker' || base.type !== 'sticker' || (next.x === base.x && next.y === base.y) || canonicalValuesEqual(next.on, current.on)) return next;
  const { on: _on, ...rest } = next;
  return tryNormalizeElement(current.on === undefined ? rest : { ...rest, on: current.on }) ?? next;
}

/** Keeps the groups the element has now (group changes are separate steps). */
export function rebaseGroups(next: BoardElement, current: BoardElement): BoardElement {
  return next === current || sameGroupList(next.groups, current.groups) ? next : withElementGroups(next, current.groups);
}

/**
 * A link card's width and height are one thing: one of them alone is no big card. True when either is not what the step
 * left there (`left`): then neither is the step's to undo or redo, and both stay as they are.
 */
function linkSizeChanged(now: object, left: object): boolean {
  const [is, was] = [now, left] as [BoardElement, BoardElement];
  return is.type === 'link' && was.type === 'link' && (is.w !== was.w || is.h !== was.h);
}

/**
 * `current` with the fields that changed from `from` to `to` (and their
 * linked groups) set as in `to`, except a link card's size that is no longer
 * as in `from`. Returns a plain record; normalize it.
 */
export function mergeChangedFields(current: object, from: object | undefined, to: object): Record<string, unknown> {
  const result = new Map(Object.entries(current));
  const fromFields = new Map(Object.entries(from ?? {}));
  const toFields = new Map(Object.entries(to));
  const changed = new Set([...fromFields.keys(), ...toFields.keys()].filter((key) => !canonicalValuesEqual(fromFields.get(key), toFields.get(key))));
  const keys = new Set([...changed, ...LINKED_FIELD_GROUPS.filter((group) => group.some((key) => changed.has(key))).flat()]);
  if (from !== undefined && linkSizeChanged(current, from)) for (const key of FIELD_GROUPS.box) keys.delete(key);
  for (const key of keys) {
    const value = toFields.get(key);
    if (value === undefined) result.delete(key);
    else result.set(key, value);
  }
  return Object.fromEntries(result);
}

/** Groups whose fields only mean something together: when one of them changed since, none is put back. */
const BOUND_FIELD_GROUPS: readonly (readonly string[])[] = [
  ['points', 'widths'],
  ['text', 'words', 'author'],
  ['label', 'words'],
  ['durationMs', 'endsAt', 'remainingMs'],
  ['head', 'heads'],
  ['from', 'fromSide', 'to', 'toSide', 'jog', 'bends'],
];

/**
 * `now` with what the page itself makes of an element taken back to how it was `left`: nobody edited it when only that
 * differs. The page grows a shape until its text fits and widens a wrap to its longest word (fitting `text/fit.ts`), and
 * keeps a sticker on its host (`sticker-hosts.ts`); it stores those with the next edit. A sticker on another host than the
 * one it was left on was put there by someone. `hostOf`: the element with an id, now. `seen`: what it was before that: a
 * page yet to hear of the change may have grown it to the words it had then.
 */
export function asLeft(now: BoardElement, left: BoardElement, hostOf: (id: ElementId) => BoardElement | undefined, seen: readonly BoardElement[] = []): BoardElement {
  if (now.type === 'shape' && left.type === 'shape') {
    if (now.w === left.w && now.h === left.h) return now;
    // Grown to the words it has now, to those it was left with, or to those from before.
    const [size, words] = [{ w: left.w, h: left.h }, seen.filter((one) => one.type === 'shape')];
    const grown = [{ ...now, ...size }, left, ...words.map((one) => ({ ...one, ...size })), ...words].some((shape) => {
      const fit = overflowFitSize(shape);
      const fitted = fit && tryNormalizeElement({ ...shape, ...fit });
      return fitted?.type === 'shape' && fitted.w === now.w && fitted.h === now.h;
    });
    return grown ? { ...now, ...size } : now;
  }
  if (now.type === 'text' && left.type === 'text') {
    if (left.wrap === undefined || now.wrap === left.wrap) return now;
    return [{ ...now, wrap: left.wrap }, left].some((text) => widenTextWrapToFit(text).wrap === now.wrap) ? { ...now, wrap: left.wrap } : now;
  }
  if (now.type === 'sticker' && left.type === 'sticker') {
    if (now.on?.[0] !== left.on?.[0]) return now;
    const host = left.on && hostOf(left.on[0]);
    const [dx, dy] = left.on && host && 'x' in host && left.x === left.on[3] && left.y === left.on[4] ? [host.x - left.on[1], host.y - left.on[2]] : [0, 0];
    if ((now.x !== left.x || now.y !== left.y) && !(nearlySameOffset(now.x - left.x, dx) && nearlySameOffset(now.y - left.y, dy))) return now;
    const { on: _on, ...rest } = now;
    return { ...rest, x: left.x, y: left.y, ...(left.on ? { on: left.on } : {}) };
  }
  return now;
}

/**
 * The part of a diff that nobody touched since: applying it changes only
 * fields that still hold what the step left there (going back) or found
 * there (going forward). Later edits stay: a changed field, a created
 * element someone edited, a removed one someone brought back. Tables and
 * drawings merge as {@link applyBoardDiff} merges them. What the page tidied
 * by itself is no edit ({@link asLeft}). The drawing order stands apart from
 * the fields: only an element made or taken away brings its place along.
 */
export function withoutLaterChanges(diff: BoardDiff, content: BoardContent, direction: DiffDirection): BoardDiff {
  const now = new Map(content.elements.map((element) => [element.id, element]));
  const touched = new Map<ElementId, ElementChange>();
  for (const [id, change] of diff.touched) {
    const [target, source] = direction === 'forward' ? [change.after, change.before] : [change.before, change.after];
    const current = now.get(id);
    if (source === undefined ? current !== undefined : current === undefined && target === undefined) continue;
    const left = current && source ? asLeft(current, source, (host) => now.get(host), target && [target]) : current;
    if (current && source && left !== current && canonicalValuesEqual(left, source)) {
      // Put back whole, from what the page made of it.
      touched.set(id, direction === 'forward' ? { before: current, ...(target ? { after: target } : {}) } : { ...(target ? { before: target } : {}), after: current });
      continue;
    }
    if (current === undefined || source === undefined || canonicalValuesEqual(current, source)) {
      // An element the step changed but someone deleted since stays deleted.
      if (current !== undefined || source === undefined) touched.set(id, change);
      continue;
    }
    if (target === undefined) continue;
    if (target.type !== source.type || current.type !== source.type) continue;
    if (isWholeValueElement(current) || isWholeValueElement(target)) {
      touched.set(id, change);
      continue;
    }
    const from = new Map(Object.entries(source));
    const to = new Map(Object.entries(target));
    const held = new Map(Object.entries(left!));
    const later = new Set([...from.keys(), ...held.keys()].filter((key) => !canonicalValuesEqual(from.get(key), held.get(key))));
    for (const group of BOUND_FIELD_GROUPS) if (group.some((key) => later.has(key))) for (const key of group) later.add(key);
    // Where a sticker is and what it sits on go together.
    if (later.has('on')) later.add('x').add('y');
    if (linkSizeChanged(left!, source)) for (const key of FIELD_GROUPS.box) later.add(key);
    // A field that changed since is the same on both sides of the step, so no group it belongs to writes it back.
    for (const key of later) {
      for (const side of [from, to]) {
        if (held.has(key)) side.set(key, held.get(key));
        else side.delete(key);
      }
    }
    const kept = Object.fromEntries(from) as unknown as BoardElement;
    const wanted = Object.fromEntries(to) as unknown as BoardElement;
    if (canonicalValuesEqual(kept, wanted)) continue;
    // The size the page made of it goes with the rest.
    for (const [key, value] of Object.entries(current)) if (!canonicalValuesEqual(held.get(key), value)) Object.assign(kept, { [key]: value });
    touched.set(id, direction === 'forward' ? { before: kept, after: wanted } : { before: wanted, after: kept });
  }
  // A sticker goes back to its place on its host, wherever that is by then.
  const [from, to] = direction === 'forward' ? (['before', 'after'] as const) : (['after', 'before'] as const);
  for (const [id, change] of touched) {
    const sticker = change[to];
    if (sticker?.type !== 'sticker' || sticker.on === undefined || sticker.x !== sticker.on[3] || sticker.y !== sticker.on[4]) continue;
    const step = touched.get(sticker.on[0]);
    const host = step && (step[to] === undefined || step[from] === undefined) ? step[to] : now.get(sticker.on[0]);
    if (host === undefined || !('x' in host)) continue;
    const [was, will] = [step?.[from], step?.[to]];
    const place = was && will && 'x' in was && 'x' in will ? { x: was.x === will.x ? host.x : will.x, y: was.y === will.y ? host.y : will.y } : {};
    const [, followed] = followStickerHosts([{ ...host, ...place } as BoardElement, sticker]);
    // (A copy: it is to be stored.)
    if (followed !== sticker) touched.set(id, { ...change, [to]: { ...followed! } });
  }
  if (diff.order === undefined) return { touched };
  // What others moved since keeps its place, and is no neighbour to go by.
  const [left, wanted] = direction === 'forward' ? [diff.order.before, diff.order.after] : [diff.order.after, diff.order.before];
  const is = content.elements.map((element) => element.id);
  const shifted = movedIds(left, is, diff.order.ids);
  // Nearer to how it was before the step by now: some of what it moved is back in place already, and stays there.
  const settled = new Set(is.filter((id) => !diff.order!.ids.has(id) || shifted.has(id)));
  const astray = movedBack(wanted, left, is) > 0 ? movedIds(is, wanted, settled) : diff.order.ids;
  const whole = (id: ElementId): boolean => {
    const change = diff.touched.get(id);
    return change !== undefined && (change.before === undefined || change.after === undefined);
  };
  const ids = new Set([...diff.order.ids].filter((id) => !shifted.has(id) && (whole(id) ? touched.has(id) : astray.has(id))));
  return { touched, ...(ids.size > 0 ? { order: { ...diff.order, ids, shifted } } : {}) };
}

const idsIn = (order: unknown): ElementId[] => (Array.isArray(order) ? order.filter((id): id is ElementId => typeof id === 'string') : []);

/**
 * The edit that took the drawing order `base` to `mine`, made on `theirs`: only the fewest ids it moved, made or took away
 * change place. What it left at the very top or bottom goes there; the rest goes next to who stayed.
 */
export function rebaseOrder(base: unknown, mine: unknown, theirs: unknown): ElementId[] {
  const [was, wanted, now] = [idsIn(base), idsIn(mine), idsIn(theirs)];
  const shifted = movedIds(was, now);
  const [known, kept] = [new Set(was), new Set(wanted)];
  const placed = new Set([...movedIds(was, wanted, shifted), ...wanted.filter((id) => !known.has(id))]);
  const top = wanted.slice(wanted.findLastIndex((id) => !placed.has(id)) + 1);
  const stay = wanted.findIndex((id) => !placed.has(id));
  const bottom = stay < 0 ? [] : wanted.slice(0, stay);
  const ends = new Set([...top, ...bottom]);
  const between = new Set([...placed].filter((id) => !ends.has(id)));
  const list = now.filter((id) => (kept.has(id) || !known.has(id)) && !ends.has(id) && !between.has(id));
  const middle = restoreRecordedOrder([...list, ...between].map((id) => ({ id })), wanted, between, shifted).map(({ id }) => id);
  return [...bottom, ...middle, ...top];
}

/** Whether a board whose stored order is `stored` comes out in the order `mine` anyway: what it does not list comes last, by id. */
export function orderImplied(stored: unknown, mine: unknown): boolean {
  const [listed, wanted] = [idsIn(stored), idsIn(mine)];
  const [all, known] = [new Set(wanted), new Set(listed)];
  return canonicalValuesEqual([...listed.filter((id) => all.has(id)), ...wanted.filter((id) => !known.has(id)).sort()], wanted);
}

/** True when applying the diff keeps the board within {@link MAX_BOARD_ELEMENTS}. */
export function diffFitsBoardLimit(content: BoardContent, diff: BoardDiff, direction: DiffDirection): boolean {
  const ids = new Set(content.elements.map((element) => element.id));
  let count = ids.size;
  for (const [id, change] of diff.touched) {
    const target = direction === 'forward' ? change.after : change.before;
    if (target === undefined) {
      if (ids.delete(id)) count -= 1;
    } else if (!ids.has(id) && (change.before === undefined || change.after === undefined)) {
      if (count >= MAX_BOARD_ELEMENTS) return false;
      ids.add(id);
      count += 1;
    }
  }
  return true;
}

/**
 * Applies a diff forward (redo) or back (undo) to `content`, merging with
 * what changed since. `force` applies whole values. Returns `content` when
 * nothing changes. Arrows go last and are skipped while an end is missing.
 */
export function applyBoardDiff(content: BoardContent, diff: BoardDiff, direction: DiffDirection, force = false): BoardContent {
  let elements = [...content.elements];
  let changed = false;
  const endsPresent = (element: BoardElement): boolean => everyArrowEndId(element, (id) => elements.some((item) => item.id === id));
  const arrowRank = (change: ElementChange): number => Number(change.before?.type === 'arrow' && change.after?.type === 'arrow');
  const wholeValues = force;
  const entries = [...diff.touched].sort(([, a], [, b]) => arrowRank(a) - arrowRank(b));
  for (const [id, change] of entries) {
    const [target, source] = direction === 'forward' ? [change.after, change.before] : [change.before, change.after];
    const index = elements.findIndex((element) => element.id === id);
    const current = index >= 0 ? elements[index] : undefined;
    const merged = (base: object, wanted: BoardElement): BoardElement | undefined => {
      const element = tryNormalizeElement(mergeChangedFields(base, source, wanted));
      return element === undefined || !endsPresent(element) ? undefined : element;
    };
    const mergeInto = (base: BoardElement, wanted: BoardElement): BoardElement => {
      const result =
        wholeValues ||
        ((isWholeValueElement(base) || isWholeValueElement(wanted)) && !keepsDrawing(source, wanted)) ||
        source?.type !== wanted.type ||
        base.type !== wanted.type
          ? wanted
          : (merged(base, wanted) ?? merged(mergeChangedFields(base, undefined, wanted), wanted) ?? wanted);
      return canonicalValuesEqual(result, wanted) ? wanted : result;
    };
    const next =
      target !== undefined && current !== undefined ? (canonicalValuesEqual(current, source) ? target : mergeInto(current, target)) : target;
    const rebased =
      target !== undefined && next !== undefined && current !== undefined
        ? rebaseStickerHost(
            rebaseTurn(
              rebaseImageHref(rebaseGroups(rebaseLock(mergeTableEdit(rebaseRedrawnDrawing(next, current, source), current, source), current, source), current), current, source),
              current,
              source,
            ),
            current,
            target,
          )
        : next;
    if (rebased === undefined) {
      if (current === undefined) continue;
      // Removing: remember what the element is now so the opposite step brings that back.
      const side = direction === 'forward' ? 'before' : 'after';
      const recorded = change[side];
      if (current.type === 'html' && recorded?.type === 'html' && recorded.state !== current.state) {
        const { state: _state, ...rest } = recorded;
        change[side] = current.state === undefined ? rest : { ...rest, state: current.state };
      }
      if (recorded?.type === 'table') change[side] = mergeTableEdit(recorded, current);
      elements.splice(index, 1);
      changed = true;
    } else if (current !== undefined) {
      if (!endsPresent(rebased)) continue;
      const sourceHadHeads = source?.type === 'arrow' && source.heads !== undefined;
      const withHeads =
        rebased.type === 'arrow' && rebased.heads === undefined && current.type === 'arrow' && current.heads !== undefined
          ? setArrowHeads(rebased, sourceHadHeads ? arrowHeads(rebased) : current.heads)
          : rebased;
      if (current !== withHeads) {
        elements[index] = withHeads;
        changed = true;
      }
    } else if (change.before === undefined || change.after === undefined) {
      if (elements.length >= MAX_BOARD_ELEMENTS) continue;
      elements.push(rebased);
      changed = true;
    }
  }
  if (diff.order !== undefined) {
    const ordered = restoreRecordedOrder(elements, direction === 'forward' ? diff.order.after : diff.order.before, diff.order.ids, diff.order.shifted);
    if (ordered.some((element, index) => element !== elements[index])) {
      elements = ordered;
      changed = true;
    }
  }
  return changed ? normalizeBoardContent(keepEmbedStatesFrom({ ...content, elements }, content)) : content;
}
