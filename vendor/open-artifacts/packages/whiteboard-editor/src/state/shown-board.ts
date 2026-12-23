// 已修改（Coda Artifacts）：新增文件。「画出来的白板」：平时就是真的白板；看方案的效果时，在真的白板上盖几个文档再画。见 vendor/open-artifacts/CHANGES.md。
/**
 * The board as drawn. It is the board store's board (the same objects)
 * unless a preview lays documents over it: then it is what the board would
 * look like once those documents were written.
 *
 * What draws the board (element views, arrows, padlocks, the selection's
 * frame) reads this store. Whatever computes an edit reads the board store,
 * so a preview can never leak into a write, the undo history or the sync
 * engine.
 *
 * The board under a preview stays live: when it changes, the preview is laid
 * over the new one at once. An element that changed since the preview was
 * worked out (or whose text is being edited) shows as it really is, until
 * the preview is worked out again.
 */

import { create } from 'zustand';
import { canonicalValuesEqual, type Board, type BoardElement, type DocumentValue, type ElementId } from '@openartifactsai/whiteboard-core';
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

// What is measured of an element drawn otherwise than it is, is not its size.
setPreviewed((id) => {
  const [real, shown] = [useBoard.getState().byId, useShownBoard.getState().byId];
  return real !== shown && real.get(id) !== shown.get(id);
});

/** The preview's changes that still apply: not to elements that changed since, nor to the one being edited. */
function standing({ changes, from }: Preview): PreviewChanges {
  const now = useBoard.getState().byId;
  const editing = useSelection.getState().editing?.id;
  let left: Map<string, DocumentValue | null> | null = null;
  for (const path of changes.keys()) {
    const id = ELEMENT_PATH.exec(path)?.[1];
    if (id === undefined || (id !== editing && now.get(id) === from.get(id))) continue;
    left ??= new Map(changes);
    left.delete(path);
  }
  return left ?? changes;
}

function redraw(): void {
  const real = useBoard.getState();
  let next: ShownBoard = pick(real);
  const changes = preview && composer ? standing(preview) : null;
  if (changes && changes.size > 0) {
    const board = composer!(changes);
    if (board.content !== real.board.content) {
      const byId = new Map<ElementId, BoardElement>();
      const order = new Map<ElementId, number>();
      board.content.elements.forEach((element, index) => {
        byId.set(element.id, element);
        order.set(element.id, index);
      });
      next = { board, byId, order };
    }
  }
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
  settlePreview((id) => preview !== null && (real.byId.get(id) !== next.byId.get(id) || real.byId.get(id)?.type === 'container'), whole ? () => true : takes);
}

// Registered as the module loads, so it runs before any view's own subscription to the board store.
useBoard.subscribe((state, previous) => {
  if (state.board !== previous.board) redraw();
});
useSelection.subscribe((state, previous) => {
  if (preview && state.editing?.id !== previous.editing?.id) redraw();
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

/** One drawn element by id, re-rendering only when it changes. */
export function useShownElement(id: ElementId): BoardElement | undefined {
  return useShownBoard((state) => state.byId.get(id));
}
