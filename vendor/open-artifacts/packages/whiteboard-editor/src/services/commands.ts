// 已修改（Coda Artifacts）：将白板编辑器文案改为中文。看旧版本时、多选里不撤销、不重做。见 vendor/open-artifacts/CHANGES.md。
/**
 * Editor commands shared by the toolbar, menus and keyboard: undo/redo and
 * board-level records such as the shared custom ink colors.
 *
 * Undo is installed by the sync service once history exists, so chrome can
 * import these before the board has loaded.
 */

import { addInk, type HexColor } from '@openartifactsai/whiteboard-core';
import { changeBoard } from '../state/board.ts';
import { OLD_VERSION_MESSAGE, lookingBack } from '../state/looking-back.ts';
import { canChangeBoard } from './may-change.ts';
import { refuse } from './announce.ts';

/** What undo needs from the history service. */
export interface UndoHandler {
  undo(): void;
  redo(): void;
}

let undoHandler: UndoHandler | null = null;

/** Installs the history behind {@link undo} and {@link redo}; returns an uninstall function. */
export function installUndoHandler(handler: UndoHandler): () => void {
  undoHandler = handler;
  return () => {
    if (undoHandler === handler) undoHandler = null;
  };
}

/** Undo and redo change the board as it is now, which is not what is on screen while an old version is looked at. 多选里也不撤。 */
function heldBack(): boolean {
  if (lookingBack()) refuse(OLD_VERSION_MESSAGE);
  return !canChangeBoard();
}

/** Reverts this person's last change. */
export function undo(): void {
  if (heldBack()) return;
  undoHandler?.undo();
}

/** Re-applies the last undone change. */
export function redo(): void {
  if (heldBack()) return;
  undoHandler?.redo();
}

/** Adds a custom ink color for everyone (oldest drop off past the limit). */
export function addBoardInk(color: HexColor): void {
  const value = color.toLowerCase() as HexColor;
  changeBoard(
    (board) => {
      const inks = board.content.inks ?? [];
      const next = addInk(inks, value);
      if (next === inks) return board;
      return { ...board, content: { ...board.content, inks: [...next] } };
    },
    { label: '添加颜色' },
  );
}

/** Removes a custom ink color for everyone (what was drawn with it keeps it). */
export function removeBoardInk(color: string): void {
  const value = color.toLowerCase();
  changeBoard(
    (board) => {
      const inks = board.content.inks ?? [];
      if (!inks.some((ink) => ink.color === value)) return board;
      const next = inks.filter((ink) => ink.color !== value);
      const content = { ...board.content };
      if (next.length) content.inks = next;
      else delete content.inks;
      return { ...board, content };
    },
    { label: '移除颜色' },
  );
}
