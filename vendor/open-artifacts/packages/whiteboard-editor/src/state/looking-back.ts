// 已修改（Coda Artifacts）：新增文件。在不在看旧版本，和那时点中了哪几样。见 vendor/open-artifacts/CHANGES.md。
/**
 * Looking at an old version of the board (see `services/old-version.ts`).
 *
 * While `on`, nothing a person does changes the board: `canEditBoard()` says
 * no, undo and redo stand still, and {@link lookingBack} holds back what
 * would get past them. What is picked on the old version is kept here and
 * not in the selection: the selection names elements of the board as it is
 * now, and everything that acts on a selection would act on those.
 *
 * Imports nothing of the editor, so any module can ask.
 */

import { create } from 'zustand';
import type { ElementId } from '@openartifactsai/whiteboard-core';

export interface LookingBackState {
  on: boolean;
  /** Elements picked on the old version, to bring back on their own. */
  picked: readonly ElementId[];
}

const NONE: readonly ElementId[] = Object.freeze([]);

export const useLookingBack = create<LookingBackState>()(() => ({ on: false, picked: NONE }));

/** Whether an old version is being looked at (outside React). */
export function lookingBack(): boolean {
  return useLookingBack.getState().on;
}

export function setLookingBack(on: boolean): void {
  if (useLookingBack.getState().on !== on) useLookingBack.setState({ on, picked: NONE });
}

/** Picks elements of the old version. */
export function pickOld(ids: Iterable<ElementId>): void {
  const picked = [...new Set(ids)];
  const now = useLookingBack.getState().picked;
  if (picked.length === now.length && picked.every((id, index) => id === now[index])) return;
  useLookingBack.setState({ picked: picked.length > 0 ? picked : NONE });
}

let back: () => void = () => {};

/** Wires {@link backToNow} to what shows old versions (`services/old-version.ts`). */
export function setBackToNow(run: () => void): void {
  back = run;
}

/** Goes back to the board as it is now, if an old version is looked at. */
export function backToNow(): void {
  back();
}

/** Said when an edit is held back. */
export const OLD_VERSION_MESSAGE = '正在看旧版本，不能改。先回到现在的。';
