// 已修改（Coda Artifacts）：新增文件。采纳之后再调从哪里算起：现在的白板，只把这块面板采纳时改到的那几处换回采纳前的样子。见 vendor/open-artifacts/CHANGES.md。
/**
 * Where adjusting an adopted proposal again starts from: the board as it is
 * now, with only the places the adoption changed put back to what they were
 * before. Whatever else changed since stays as it is, whether the receipt
 * came late, the page was loaded again or the proposal was adopted several
 * times over.
 *
 * An adoption stands while every place it changed is as it left it. When one
 * of them changed since (someone edited it, or it was undone), there is
 * nothing to go back to: the proposal works from the board as it is.
 */

import {
  BOARD_META_PATH,
  asLeft,
  canonicalValuesEqual,
  composeBoard,
  decomposeBoard,
  elementBounds,
  movedBack,
  movedIds,
  parseBoardContent,
  restoreRecordedOrder,
  sectionGrowthForContents,
  withoutSectionHeights,
  type BoardContent,
  type BoardElement,
  type DocumentMap,
  type DocumentValue,
  type ElementId,
  type ElementMeasure,
  type ElementMeasures,
} from '@openartifactsai/whiteboard-core';

export type Docs = Readonly<Record<string, DocumentValue>>;
export type Changes = Readonly<Record<string, DocumentValue | null>>;
export type Boxes = Record<string, { x: number; y: number; w: number; h: number }>;
type Inputs = Readonly<Record<string, unknown>>;

/** One place an adoption changed (`null`: not on the board). */
interface Spot {
  /** Before this proposal first changed it. */
  before: DocumentValue | null;
  /** As the adoption left it. */
  after: DocumentValue | null;
  /** How large it was drawn before. */
  measure?: ElementMeasure;
  /** A shape between the first adoption and the last, so sizes its text then took are known for what they are. */
  seen?: readonly DocumentValue[];
}

/** An adoption of a proposal: the version it made and every place it, and those it stood on, changed. */
export interface Adoption {
  version: number;
  inputs: Inputs;
  spots: ReadonlyMap<string, Spot>;
}

/** Most of {@link Spot.seen}. */
const SEEN = 4;

const idOf = (path: string): ElementId => path.slice('elements/'.length);
const read = (docs: Docs, path: string): DocumentValue | null => (Object.hasOwn(docs, path) ? docs[path]! : null);
/** The board `docs` make up. */
export const contentOf = (docs: Docs): BoardContent => parseBoardContent(composeBoard(new Map(Object.entries(docs)) as DocumentMap).content);
const elementsOf = (docs: Docs): BoardElement[] => contentOf(docs).elements;

/** Documents as this page holds them: stored ones come back with every field in its place. */
export function tidy(docs: Docs): Docs {
  const { title, content } = composeBoard(new Map(Object.entries(docs)) as DocumentMap);
  return Object.fromEntries(decomposeBoard({ title, content: parseBoardContent(content) }));
}

/** `docs` with `changes` written. */
export function written(docs: Docs, changes: Changes): Docs {
  const result: Record<string, DocumentValue> = { ...docs };
  for (const [path, data] of Object.entries(changes)) {
    if (data === null) delete result[path];
    else result[path] = data;
  }
  return tidy(result);
}

/* ------------------------------------------------------------------------ */
/* The drawing order, which every element made or taken away touches        */
/* ------------------------------------------------------------------------ */

const orderIn = (meta: DocumentValue | null): string[] => (Array.isArray(meta?.order) ? meta.order.filter((id): id is string => typeof id === 'string') : []);
const among = (order: readonly string[], ids: ReadonlySet<string>): string[] => order.filter((id) => ids.has(id));
/** Whether what both orders list comes in the same order. */
const sameOrder = (a: readonly string[], b: readonly string[]): boolean => canonicalValuesEqual(among(a, new Set(b)), among(b, new Set(a)));
/** Which elements an adoption moved within the order, and which of all were moved again since (`now`). */
function movesOf({ before, after }: Spot, now: DocumentValue | null): { moved: Set<string>; shifted: Set<string> } {
  const moved = movedIds(orderIn(before), orderIn(after));
  return { moved, shifted: movedIds(orderIn(after), orderIn(now), moved) };
}
/** The board record `now` with what an adoption changed of it taken back, for a board that holds the elements `there`. */
function metaBefore(spot: Spot, now: DocumentValue, there: (id: string) => boolean): DocumentValue {
  const { moved, shifted } = movesOf(spot, now);
  const is = orderIn(now).filter(there);
  const was = orderIn(spot.before);
  // Those it took away come back where they were, those it moved (and nobody since) go back next to who stayed.
  const back = was.filter((id) => there(id) && !is.includes(id));
  const order = restoreRecordedOrder([...is, ...back].map((id) => ({ id })), was, new Set([...[...moved].filter((id) => !shifted.has(id)), ...back].filter(there)), shifted).map(({ id }) => id);
  return { ...now, ...Object.fromEntries(metaFields(spot).map((key) => [key, spot.before?.[key]])), order } as DocumentValue;
}
/** The fields of the board record, its order aside, that differ. */
const metaFields = ({ before, after }: Spot): string[] =>
  [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])].filter((key) => key !== 'order' && !canonicalValuesEqual(before?.[key] ?? null, after?.[key] ?? null));

/* ------------------------------------------------------------------------ */
/* Adoptions                                                                */
/* ------------------------------------------------------------------------ */

/** Whether the document at `path` of `docs` is as it was `left`, but for what the page makes of it by itself (a shape grown to its text). */
function asWas(path: string, left: DocumentValue | null, docs: Docs, seen: ReadonlyArray<DocumentValue | null> = []): boolean {
  const now = read(docs, path);
  if (left === null || now === null || canonicalValuesEqual(left, now)) return left === now || (left !== null && now !== null);
  const element = (doc: DocumentValue, id: string): BoardElement => ({ ...doc, id }) as unknown as BoardElement;
  const hostOf = (id: string): BoardElement | undefined => {
    const host = read(docs, `elements/${id}`);
    return host ? element(host, id) : undefined;
  };
  const was = element(left, idOf(path));
  return canonicalValuesEqual(asLeft(element(now, idOf(path)), was, hostOf, seen.flatMap((doc) => (doc ? [element(doc, idOf(path))] : []))), was);
}

function holds(path: string, spot: Spot, docs: Docs): boolean {
  if (path !== BOARD_META_PATH) return asWas(path, spot.after, docs, [spot.before, ...(spot.seen ?? [])]);
  const now = read(docs, path);
  if (!metaFields(spot).every((key) => canonicalValuesEqual(spot.after?.[key] ?? null, now?.[key] ?? null))) return false;
  // Others may have been moved about: only those the adoption moved count.
  const { moved, shifted } = movesOf(spot, now);
  // Halfway between the two it is taken for moved since: nothing of others is lost by working from the board as it is.
  return [...moved].every((id) => !shifted.has(id)) && movedBack(orderIn(spot.before), orderIn(spot.after), orderIn(now)) < 0;
}

/**
 * The last of `adoptions` (oldest first) the board `docs` still stands at. Moved again within the drawing order, an
 * element it changed otherwise too is still as it left it: its place alone then is not taken back.
 */
export const standing = (adoptions: readonly Adoption[], docs: Docs): Adoption | undefined =>
  adoptions.findLast(({ spots }) => {
    const elements = [...spots].filter(([path]) => path !== BOARD_META_PATH);
    return spots.size > 0 && (elements.length > 0 ? elements : [...spots]).every(([path, spot]) => holds(path, spot, docs));
  });

/** Whether the board `docs` stands at `own`, an adoption told without those it stood on. It only moved things about: that is for the places of those before it to say. */
export const mayStand = (own: Adoption, docs: Docs): boolean => (own.spots.size === 1 && own.spots.has(BOARD_META_PATH)) || standing([own], docs) !== undefined;

/** What changes nothing about how large an element is drawn. */
const PLACED = new Set(['x', 'y', 'turn', 'tilt', 'color', 'locked', 'groups', 'author', 'on']);
/** Whether two states of an element are drawn at the same size. */
export const sameSize = (a: object, b: object): boolean => {
  const sized = (element: object): object => Object.fromEntries(Object.entries(element).filter(([field]) => !PLACED.has(field)));
  return canonicalValuesEqual(sized(a), sized(b));
};

/**
 * An adoption that took the board from `before` to `after`, standing on `earlier`. `wrote`: places it is known to have
 * changed, be they back to what they were `before`. `measureOf`: how large an element was
 * drawn before, when that is known (else it is estimated).
 */
export function adoptionOf(
  { version, inputs, spots: wrote }: { version: number; inputs: Inputs; spots?: ReadonlyMap<string, Spot> },
  before: Docs,
  after: Docs,
  earlier: Adoption | undefined,
  measureOf: (id: ElementId, doc: DocumentValue) => ElementMeasure | undefined,
): Adoption {
  const spots = new Map<string, Spot>();
  const changed = (path: string): boolean => (wrote?.has(path) ?? false) || !canonicalValuesEqual(read(before, path), read(after, path));
  const between = (path: string, spot?: Spot): Pick<Spot, 'seen'> => {
    const seen = [...(spot?.seen ?? []), read(before, path), wrote?.get(path)?.before].filter((doc) => doc?.type === 'shape').slice(-SEEN) as DocumentValue[];
    return seen.length > 0 ? { seen } : {};
  };
  for (const [path, spot] of earlier?.spots ?? []) {
    // Back to before the first of them, and not by this one: no longer a place they changed.
    if (path === BOARD_META_PATH || (wrote ? wrote.has(path) : changed(path)) || !canonicalValuesEqual(spot.before, read(after, path))) spots.set(path, { ...spot, after: read(after, path), ...between(path, spot) });
  }
  // What others moved about in between is no part of it.
  const meta = earlier?.spots.get(BOARD_META_PATH);
  const order = read(before, BOARD_META_PATH);
  if (earlier && meta && order) {
    const there = (id: string): boolean => {
      const spot = earlier.spots.get(`elements/${id}`);
      return spot ? spot.before !== null : Object.hasOwn(before, `elements/${id}`);
    };
    spots.set(BOARD_META_PATH, { before: metaBefore(meta, order, there), after: read(after, BOARD_META_PATH) });
  }
  for (const path of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const [was, is] = [read(before, path), read(after, path)];
    if (spots.has(path) || (earlier?.spots.has(path) && path !== BOARD_META_PATH) || !changed(path)) continue;
    const measure = was && path !== BOARD_META_PATH ? measureOf(idOf(path), was) : undefined;
    spots.set(path, { before: was, after: is, ...(measure ? { measure } : {}), ...between(path) });
  }
  return { version, inputs, spots };
}

/** The board `docs` with every place `adoption` changed as it was before; `measures` are those of the board now. */
export function startOf({ spots }: Adoption, docs: Docs, measures: ElementMeasures): { docs: Docs; boxes: Boxes } {
  const result: Record<string, DocumentValue> = { ...docs };
  const known = new Map(measures);
  for (const [path, { before, measure }] of spots) {
    if (path === BOARD_META_PATH) continue;
    if (before === null) delete result[path];
    else result[path] = before;
    if (measure) known.set(idOf(path), measure);
    else known.delete(idOf(path));
  }
  const meta = spots.get(BOARD_META_PATH);
  const now = read(docs, BOARD_META_PATH);
  if (meta && now) {
    result[BOARD_META_PATH] = metaBefore(meta, now, (id) => Object.hasOwn(result, `elements/${id}`));
  }
  const elements = elementsOf(result);
  // Sections are as tall as what was in them.
  const sizes = new Map(withoutSectionHeights(known));
  for (const [id, sectionH] of sectionGrowthForContents(elements, sizes)) sizes.set(id, { ...sizes.get(id), sectionH });
  return { docs: result, boxes: boxesOf(elements, sizes) };
}

/** Changes worked out over the start of `adoption`, as changes over the board `now`. */
export function rebased(changes: Changes, { spots }: Adoption, start: Docs, now: Docs): Changes {
  const result: Record<string, DocumentValue | null> = {};
  for (const path of new Set([...spots.keys(), ...Object.keys(changes)])) {
    const own = Object.hasOwn(changes, path);
    const [wanted, there] = [own ? changes[path]! : read(start, path), read(now, path)];
    if (canonicalValuesEqual(wanted, there) || (path !== BOARD_META_PATH && wanted && there && asWas(path, wanted, now))) continue;
    // What is only made or taken away moves nothing else.
    if (path === BOARD_META_PATH && !own && metaFields({ before: wanted, after: there }).length === 0) {
      const [a, b] = [orderIn(wanted), orderIn(there)];
      if (sameOrder(a, b) && a.every((id) => b.includes(id))) continue;
    }
    result[path] = wanted;
  }
  return result;
}

/** The box of every element, by its id. */
export function boxesOf(elements: readonly BoardElement[], measures: ElementMeasures): Boxes {
  const boxes: Boxes = {};
  for (const element of elements) {
    const box = elementBounds(element, measures);
    if (box) boxes[element.id] = { x: box.x, y: box.y, w: box.w, h: box.h };
  }
  return boxes;
}
