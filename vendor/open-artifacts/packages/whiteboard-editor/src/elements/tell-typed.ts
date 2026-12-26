// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** Tells the host which words of a part were just replaced: the caret says which of several like characters it was. */

import { cellPart, partText, TEXT_PART } from '@openartifactsai/whiteboard-core';
import { maybeSession } from '../services/session.ts';
import { useBoard } from '../state/board.ts';
import type { TextEditTarget } from '../state/selection.ts';
import { surfaceWords } from './surface-words.ts';

/** Runs `write` (which puts what was typed into the board) and tells the host how the part's drawn words changed. */
export function tellTyped(target: TextEditTarget, surface: HTMLElement, write: () => void): void {
  const db = maybeSession()?.db;
  const part = target.kind === 'cell' ? cellPart(target.row, target.col) : TEXT_PART;
  const words = (): string | null => partText(useBoard.getState().byId.get(target.id), part);
  if (!db?.typed || target.kind === 'arrow-label') return write();
  const before = words();
  write();
  const after = words();
  if (before === null || after === null || before === after) return;
  const caret = surface.ownerDocument.getSelection();
  const drawn = surfaceWords(surface);
  const at = caret?.focusNode && surface.contains(caret.focusNode) && drawn.text === after ? drawn.at(caret.focusNode, caret.focusOffset) : -1;
  db.typed({ path: `elements/${target.id}`, part, before, after, caret: at });
}
