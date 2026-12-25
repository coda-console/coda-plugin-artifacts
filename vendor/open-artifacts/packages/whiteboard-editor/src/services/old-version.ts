// 已修改（Coda Artifacts）：新增文件。看旧版本时白板交给公用控制器（editor-kit 的 collab/version-viewer.ts）的那几样。见 vendor/open-artifacts/CHANGES.md。
/**
 * Looking at an old version of the board, on the board itself: what the
 * shared controller (`createVersionViewer`) needs of a whiteboard.
 *
 * - A version is read from its documents. One that cannot be read whole is
 *   not shown at all: a gap would look like something that was not there.
 * - It is drawn instead of the board (`state/shown-board.ts`); the view
 *   stays where it is. From the click until the board is back, nothing
 *   changes the board (`state/looking-back.ts`): what was being typed,
 *   dragged or cropped is finished first.
 * - What differs is told by the documents as stored: sizes fitted to the
 *   fonts and stickers that follow their hosts are no change. Nor is one
 *   that has since been stored with such a size: it is drawn the same. Nor
 *   a sticker stored where following took it (the page stores that a moment
 *   after the host moved): it is where the version's lies on the host now.
 * - Everything is brought back by the host (`history.restore`).
 *
 * The board itself is passed in, so this runs (and is tested) without a page.
 */

import {
  HISTORY_DOC_PREFIX,
  boardFromHistoryFiles,
  boardHistoryPaths,
  canonicalValuesEqual,
  decomposeBoard,
  elementIdOfPath,
  elementPath,
  followStickerHosts,
  nearlySameOffset,
  type Board,
  type BoardElement,
  type DocumentValue,
  type ElementId,
} from '@openartifactsai/whiteboard-core';
import type { HistoryCapability, HistoryRestoreResult, HistoryVersion } from '@openartifactsai/runtime';
import { createVersionViewer, type VersionViewer } from '@openartifactsai/editor-kit';
import { pickOld, setBackToNow, setLookingBack, useLookingBack } from '../state/looking-back.ts';
import { useBoard } from '../state/board.ts';
import { clearVersion, seenBoard, showVersion } from '../state/shown-board.ts';

type Documents = ReadonlyMap<string, DocumentValue>;

/** A version of the board: as a board, and as the documents it is stored in. */
export interface OldBoard {
  /** Which version. */
  n: number;
  board: Board;
  documents: Documents;
}

/** An element that is not now what it was: changed, gone since, or added since. */
export interface BoardDifference {
  id: ElementId;
  how: 'changed' | 'gone' | 'added';
}

/** What this needs of the running board. */
export interface OldVersionHost {
  /** The board's documents now, unsaved edits included; `null` before it has loaded. */
  documents(): Documents | null;
  /** Calls `listener` when they may have changed; returns a function that stops. */
  onChange(listener: () => void): () => void;
  /** Ends what is under way on the board: typing, a gesture, a crop. */
  leaveEditing(): Promise<void> | void;
  /** Saves everything not saved yet; `false` when it could not. */
  settle(): Promise<boolean>;
  notify(message: { title: string; description?: string }): void;
}

export type BoardVersions = VersionViewer<OldBoard, BoardDifference, readonly ElementId[]>;

const NOTHING: Board = { title: '', content: { elements: [] } };

/** How many documents are read at once. */
const READ_WORKERS = 12;

/** Reads version `n`; rejects when any of its documents cannot be read. */
export async function readOldBoard(history: Pick<HistoryCapability, 'files' | 'read'>, n: number): Promise<OldBoard> {
  const paths = boardHistoryPaths(Object.keys(await history.files(n)));
  const files: Array<readonly [string, string]> = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < paths.length) {
      const path = paths[next++]!;
      files.push([path, await history.read(n, path)]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(READ_WORKERS, paths.length) }, worker));
  const board = boardFromHistoryFiles(files);
  return { n, board, documents: decomposeBoard(board) };
}

/** The elements that are not the same in `old` and `now`: the old version's in their order, then the ones added since. */
export function boardDifferences(old: Documents, now: Documents): BoardDifference[] {
  const differences: BoardDifference[] = [];
  const added: BoardDifference[] = [];
  for (const [path, value] of old) {
    const id = elementIdOfPath(path);
    if (id === undefined) continue;
    const is = now.get(path);
    if (is === undefined) differences.push({ id, how: 'gone' });
    else if (!canonicalValuesEqual(is, value)) differences.push({ id, how: 'changed' });
  }
  for (const path of now.keys()) {
    const id = elementIdOfPath(path);
    if (id !== undefined && !old.has(path)) added.push({ id, how: 'added' });
  }
  return [...differences, ...added];
}

/** Whether `is` is the sticker `was` after nothing but following its host to where that is now. */
function onlyFollowed(was: BoardElement, is: BoardElement): boolean {
  if (was.type !== 'sticker' || is.type !== 'sticker' || was.on === undefined || is.on?.[0] !== was.on[0]) return false;
  const host = useBoard.getState().byId.get(was.on[0]);
  if (host === undefined) return false;
  const there = followStickerHosts([host, was])[1]!;
  // Followed in one go or a move at a time, the sum may differ in its last digits.
  return (
    there.type === 'sticker' &&
    nearlySameOffset(there.x, is.x) &&
    nearlySameOffset(there.y, is.y) &&
    canonicalValuesEqual({ ...there, x: is.x, y: is.y, on: is.on }, is)
  );
}

/** Whether an element of the version on screen is drawn as the board draws it now, or as it would have followed it here. */
function drawnTheSame(id: ElementId): boolean {
  const [was, is] = [seenBoard().byId.get(id), useBoard.getState().byId.get(id)];
  return was !== undefined && is !== undefined && (was === is || canonicalValuesEqual(was, is) || onlyFollowed(was, is));
}

/** Which of `picked` there is something to bring back of. */
export function restorable(picked: readonly ElementId[], differences: readonly BoardDifference[]): ElementId[] {
  const differing = new Set(differences.flatMap(({ id, how }) => (how === 'added' ? [] : [id])));
  return picked.filter((id) => differing.has(id));
}

/** What changed in a version, in a few words. */
export function describeBoardVersion({ files, restoredFrom }: Pick<HistoryVersion, 'files' | 'restoredFrom'>): string {
  if (restoredFrom !== undefined) return '';
  const count = boardHistoryPaths(files.map(({ path }) => path)).filter((path) => elementIdOfPath(path.slice(HISTORY_DOC_PREFIX.length)) !== undefined).length;
  return count > 0 ? `改了 ${count} 样` : '';
}

/** What is said when the host left locked elements alone; `null` when it did not. */
export function lockedSkipNote({ version, skippedLocked }: Pick<HistoryRestoreResult, 'version' | 'skippedLocked'>): { title: string; description: string } | null {
  const skipped = skippedLocked?.length ?? 0;
  if (skipped === 0) return null;
  if (version === null) return { title: '没有恢复', description: `和现在的差别只剩 ${skipped} 样锁着的，它们没有恢复。` };
  return { title: '已回到这一版', description: `有 ${skipped} 样锁着，没有恢复。` };
}

/** The controller of looking at old versions of a whiteboard. */
export function createBoardVersions(host: OldVersionHost): BoardVersions {
  const viewer: BoardVersions = createVersionViewer<OldBoard, BoardDifference, readonly ElementId[]>({
    noun: '白板',
    async load(history, n) {
      if (!useLookingBack.getState().on) {
        await host.leaveEditing();
        // Gone back to the board in the meantime: it stays editable.
        if (viewer.store.getState().viewing !== null) setLookingBack(true);
      }
      return readOldBoard(history, n);
    },
    show(old) {
      setLookingBack(true);
      showVersion(old?.board ?? NOTHING, old?.n);
      // What was picked on the version before stays picked where this one has it.
      const { byId } = seenBoard();
      pickOld(useLookingBack.getState().picked.filter((id) => byId.has(id)));
    },
    hide: clearVersion,
    differences: ({ documents }) => {
      const now = host.documents();
      return now ? boardDifferences(documents, now).filter(({ id, how }) => how !== 'changed' || !drawnTheSame(id)) : [];
    },
    onNow: (listener) => host.onChange(listener),
    async settle() {
      if (!(await host.settle())) throw new Error('刚才的改动还没存上，先不恢复。');
    },
    async restorePart(ids, at) {
      const paths = ids.map(elementPath).filter((path) => at.content.documents.has(path));
      // Never an empty list: a host may take that for the whole version.
      if (paths.length === 0) return '这一版里没有选中的';
      const result = await at.restore(paths.map((path) => HISTORY_DOC_PREFIX + path));
      const count = result.changed.length;
      const locked = result.skippedLocked?.length ?? 0;
      pickOld([]);
      if (count === 0) return locked > 0 ? '锁着的不能恢复，先解锁' : '和现在的已经一样';
      return `恢复了 ${count} 样${locked > 0 ? `，有 ${locked} 样锁着没有恢复` : ''}`;
    },
    describe: describeBoardVersion,
    restored: lockedSkipNote,
    notify: host.notify,
  });
  // On from the click on (set in `load`, once editing has ended) until the board is back.
  viewer.store.subscribe((state) => {
    if (state.viewing === null) setLookingBack(false);
  });
  setBackToNow(viewer.now);
  return viewer;
}

/** The history as this viewer may use it: one who may not edit restores nothing, whatever the host's listing says. */
export function historyFor(history: HistoryCapability, mayRestore: boolean): HistoryCapability {
  return mayRestore ? history : { ...history, list: async (options) => ({ ...(await history.list(options)), canRestore: false }) };
}
