// 已修改（Coda Artifacts）：新增文件（`canEditBoard` 从 actions.ts 搬来）。见 vendor/open-artifacts/CHANGES.md。
/** 现在能不能改白板。单独一份，要问这一句的不用带上改白板的那一大块（`actions.ts`）。 */
import { lookingBack, useLookingBack } from '../state/looking-back.ts';
import { pickingMany, useMany } from '../tools/many.ts';
import { maybeSession } from './session.ts';

/**
 * Whether the viewer may change the board. Without a session (tests, a
 * local preview) the board is editable; the session's role decides
 * otherwise. Not while an old version is looked at.
 */
export function canEditBoard(): boolean {
  return !lookingBack() && (maybeSession()?.canEdit ?? true);
}

/** {@link canEditBoard} for a view: renders again when it changes. */
export function useCanEditBoard(): boolean {
  useLookingBack((state) => state.on);
  return canEditBoard();
}

/**
 * 人的手和键盘现在能不能改白板：能改，而且不在多选里。多选里只改选着的是哪几样。
 * 每个入口动手之前问这一句；已经在路上的（正打着的字落下、传完的图、助手的改动）不问，照旧看 `canEditBoard()`。
 */
export const canChangeBoard = (): boolean => canEditBoard() && !pickingMany();

/** {@link canChangeBoard}，画界面用：变了就重画。 */
export function useCanChangeBoard(): boolean {
  useLookingBack((state) => state.on);
  useMany((state) => state.on);
  return canChangeBoard();
}
