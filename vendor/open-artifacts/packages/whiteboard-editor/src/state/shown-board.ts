// 已修改（Coda Artifacts）：新增文件。「画出来的白板」：平时就是真的白板；看方案的效果时，在真的白板上盖几个文档再画；看旧版本时，整块换成那一版。见 vendor/open-artifacts/CHANGES.md。
/**
 * The board as drawn. It is the board store's board (the same objects)
 * unless a preview lays documents over it: then it is what the board would
 * look like once those documents were written.
 *
 * What draws the board (element views, arrows, padlocks, the selection's
 * frame) reads this store. Edits are written onto the board store. A press
 * goes by what is on screen ({@link seenBoard}), and an edit that starts
 * from there lays only its own elements where they were drawn
 * ({@link seenPlaces}), so nothing else of a preview gets into a write.
 *
 * The board under a preview stays live: when it changes, the preview is laid
 * over the new one at once. An element that changed since the preview was
 * worked out (or whose text is being edited, or picture cropped) shows as it
 * really is, until the preview is worked out again.
 *
 * An old version ({@link showVersion}) is drawn instead of the board, not
 * over it: it stays as it is whatever happens to the board meanwhile, and
 * what is seen ({@link seenBoard}) is its own elements, also those the board
 * no longer has. Nothing is written from it (`state/looking-back.ts`).
 */

import { create } from 'zustand';
import { canonicalValuesEqual, shareUnchangedBoard, type Board, type BoardContent, type BoardElement, type DocumentValue, type ElementId, type ElementsById } from '@openartifactsai/whiteboard-core';
import { sameSize } from '../lib/origin.ts';
import { useBoard, type BoardState } from './board.ts';
import { setPreviewed, settlePreview } from './measures.ts';
import { useSelection } from './selection.ts';

/** Documents laid over the board, by path; `null` takes the document away. */
export type PreviewChanges = ReadonlyMap<string, DocumentValue | null>;

/** The part of the board store that drawing needs. */
export type ShownBoard = Pick<BoardState, 'board' | 'byId' | 'order'>;

/** What the board would be with some documents written (wired by `services/sync.ts`). */
export type PreviewComposer = (changes: PreviewChanges) => Board;

const ELEMENT_PATH = /^elements\/([^/]+)$/;

function pick({ board, byId, order }: ShownBoard): ShownBoard {
  return { board, byId, order };
}

/** The board as drawn. */
export const useShownBoard = create<ShownBoard>()(() => pick(useBoard.getState()));

interface Preview {
  owner: object;
  changes: PreviewChanges;
  /** The real elements when the preview was worked out. */
  from: ReadonlyMap<ElementId, BoardElement>;
}

let composer: PreviewComposer | null = null;
let preview: Preview | null = null;

/** Brings an old version into the shape the board is drawn in (wired by `services/sync.ts`). */
export type VersionComposer = (board: Board) => Board;

let versionComposer: VersionComposer | null = null;
/** The old version drawn instead of the board: as it was kept, and as drawn. */
let version: { n: number | undefined; kept: Board; drawn: ShownBoard } | null = null;

// What is measured of an element drawn otherwise than it is, is not its size.
setPreviewed((id) => {
  const [real, shown] = [useBoard.getState().byId, useShownBoard.getState().byId];
  return real !== shown && real.get(id) !== shown.get(id);
});

/** The preview's changes that still apply: not to elements that changed since, nor to the one being edited. */
function standing({ changes, from }: Preview): PreviewChanges {
  const now = useBoard.getState().byId;
  const { editing, cropping } = useSelection.getState();
  let left: Map<string, DocumentValue | null> | null = null;
  for (const path of changes.keys()) {
    const id = ELEMENT_PATH.exec(path)?.[1];
    if (id === undefined || (id !== editing?.id && id !== cropping && now.get(id) === from.get(id))) continue;
    left ??= new Map(changes);
    left.delete(path);
  }
  return left ?? changes;
}

function indexed(board: Board): ShownBoard {
  const byId = new Map<ElementId, BoardElement>();
  const order = new Map<ElementId, number>();
  board.content.elements.forEach((element, index) => {
    byId.set(element.id, element);
    order.set(element.id, index);
  });
  return { board, byId, order };
}

function redraw(): void {
  const real = useBoard.getState();
  let next: ShownBoard = pick(real);
  const changes = !version && preview && composer ? standing(preview) : null;
  if (changes && changes.size > 0) {
    const board = composer!(changes);
    if (board.content !== real.board.content) next = indexed(board);
  }
  if (version) next = version.drawn;
  const shown = useShownBoard.getState();
  if (next.board === shown.board && next.byId === shown.byId && next.order === shown.order) return;
  useShownBoard.setState(next);
  // Sizes measured of a preview go with it; an element that now is as it was drawn (adopted) keeps its size.
  const takes = (id: ElementId): boolean => {
    const [was, is] = [shown.byId.get(id), real.byId.get(id)];
    return was !== undefined && is !== undefined && is.type !== 'container' && sameSize(was, is);
  };
  const whole = next.board === real.board && shown.board.content.elements.length === real.board.content.elements.length && real.board.content.elements.every((element) => {
    const was = shown.byId.get(element.id);
    return was === element || (was !== undefined && canonicalValuesEqual(was, element));
  });
  settlePreview((id) => (preview !== null || version !== null) && (real.byId.get(id) !== next.byId.get(id) || real.byId.get(id)?.type === 'container'), whole ? () => true : takes);
}

// Registered as the module loads, so it runs before any view's own subscription to the board store.
useBoard.subscribe((state, previous) => {
  if (state.board !== previous.board) redraw();
});
useSelection.subscribe((state, previous) => {
  if (preview && (state.editing?.id !== previous.editing?.id || state.cropping !== previous.cropping)) redraw();
});

/** Wires previews to the live document; `null` ends any preview. */
export function setPreviewComposer(next: PreviewComposer | null): void {
  composer = next;
  if (next === null) {
    preview = null;
    redraw();
  }
}

/** Shows the board as it would be with `changes` written, in this window only. Replaces the preview shown before. */
export function showPreview(owner: object, changes: PreviewChanges): void {
  preview = { owner, changes, from: useBoard.getState().byId };
  redraw();
}

/** Shows the board as it is again (only `owner` can end its own preview). */
export function clearPreview(owner: object): void {
  if (preview?.owner !== owner) return;
  preview = null;
  redraw();
}

/** Whether a preview covers the board. */
export function isPreviewing(): boolean {
  return preview !== null;
}

/** Wires old versions to how the board is drawn; `null` ends looking at one. */
export function setVersionComposer(next: VersionComposer | null): void {
  versionComposer = next;
  if (next === null) clearVersion();
}

function drawn(kept: Board): ShownBoard {
  // Elements that are as they are drawn already stay the same objects, so they are not drawn or measured again; the board's own come first.
  const like = shareUnchangedBoard(useShownBoard.getState().board, kept);
  return indexed(versionComposer ? versionComposer(like) : like);
}

/** Which old version is drawn instead of the board, if one is. */
export const shownVersion = (): number | undefined => version?.n;

/** Draws `board`, kept as version `n`, instead of the board, until {@link clearVersion}. */
export function showVersion(board: Board, n?: number): void {
  version = { n, kept: board, drawn: drawn(board) };
  redraw();
}

/** Draws the old version anew (the fonts have loaded). */
export function redrawVersion(): void {
  if (version) showVersion(version.kept, version.n);
}

/** Draws the board (or the preview over it) again. */
export function clearVersion(): void {
  if (!version) return;
  version = null;
  redraw();
}

/* ------------------------------------------------------------------------ */
/* Where things are seen to lie                                             */
/* ------------------------------------------------------------------------ */

type Field = 'x' | 'y' | 'w' | 'h' | 'turn' | 'wrap' | 'from' | 'to' | 'fromSide' | 'toSide' | 'bends' | 'jog';

/** What a move writes, what a turn writes, what a resize writes. */
export const MOVED_FIELDS: readonly Field[] = ['x', 'y', 'from', 'to'];
export const TURNED_FIELDS: readonly Field[] = [...MOVED_FIELDS, 'turn'];
export const RESIZED_FIELDS: readonly Field[] = [...TURNED_FIELDS, 'w', 'h', 'wrap'];
const ALL_FIELDS: readonly Field[] = [...RESIZED_FIELDS, 'fromSide', 'toSide', 'bends', 'jog'];

/** `element` with `fields` as `like` has them; itself when they already are. */
function placedAs(element: BoardElement, like: BoardElement, fields: readonly Field[]): BoardElement {
  let next: Record<string, unknown> | null = null;
  for (const field of fields) {
    const [is, wanted] = [(element as unknown as Record<string, unknown>)[field], (like as unknown as Record<string, unknown>)[field]];
    if (is === wanted || (is !== undefined && wanted !== undefined && canonicalValuesEqual(is as DocumentValue, wanted as DocumentValue))) continue;
    next ??= { ...element };
    if (wanted === undefined) delete next[field];
    else next[field] = wanted;
  }
  return (next as BoardElement | null) ?? element;
}

let lastSeen: { real: Board; shown: Board; elements: readonly BoardElement[]; byId: ElementsById } | null = null;

/**
 * The board's elements as they lie on screen, back to front: each is the real
 * element, placed where the preview draws it. What only the preview has is
 * left out. With no preview these are the board's own. Of an old version
 * they are the version's.
 */
export function seenBoard(): { elements: readonly BoardElement[]; byId: ElementsById } {
  if (version) return { elements: version.drawn.board.content.elements, byId: version.drawn.byId };
  const real = useBoard.getState();
  const { board } = useShownBoard.getState();
  if (board === real.board) return { elements: real.board.content.elements, byId: real.byId };
  if (lastSeen?.real !== real.board || lastSeen.shown !== board) {
    const elements = board.content.elements.flatMap((drawn) => {
      const element = real.byId.get(drawn.id);
      return element ? [placedAs(element, drawn, ALL_FIELDS)] : [];
    });
    lastSeen = { real: real.board, shown: board, elements, byId: new Map(elements.map((element) => [element.id, element])) };
  }
  return lastSeen;
}

/**
 * For an edit that starts from what is on screen: `place` lays `ids` where
 * they are drawn now, in the content about to be written; `back` lays them
 * where they really are now, to call the edit off.
 */
export function seenPlaces(ids: Iterable<ElementId>, fields: readonly Field[]) {
  const seen = seenBoard().byId;
  const { byId } = useBoard.getState();
  const moved = new Map<ElementId, { drawn: BoardElement; real: BoardElement }>();
  for (const id of ids) {
    const [drawn, real] = [seen.get(id), byId.get(id)];
    if (drawn && real && placedAs(real, drawn, fields) !== real) moved.set(id, { drawn, real });
  }
  const lay = <T extends BoardContent>(content: T, at: 'drawn' | 'real'): T =>
    moved.size === 0 ? content : { ...content, elements: content.elements.map((element) => {
      const places = moved.get(element.id);
      return places ? placedAs(element, places[at], fields) : element;
    }) };
  return { place: <T extends BoardContent>(content: T): T => lay(content, 'drawn'), back: <T extends BoardContent>(content: T): T => lay(content, 'real') };
}

/** One drawn element by id, re-rendering only when it changes. */
export function useShownElement(id: ElementId): BoardElement | undefined {
  return useShownBoard((state) => state.byId.get(id));
}
