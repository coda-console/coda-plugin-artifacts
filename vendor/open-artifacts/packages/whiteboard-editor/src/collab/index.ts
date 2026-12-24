// 已修改（Coda Artifacts）：去掉多人协作（在线成员、光标、选中、光标聊天、跟随、实时手势、上传占位的共享）和视图上下文的发布；启动时接上助手的可调方案（proposal-panel.ts）。见 vendor/open-artifacts/CHANGES.md。
/**
 * The agent on the board: the view context the agent reads, requests to
 * the agent and their status, the agent's claims and activity, comments,
 * ideas and the empty board's guidance.
 *
 * {@link startCollab} starts every service once the session (and the
 * Shell bridge) has started; the three components draw it:
 * {@link CollabBoardLayer} in board units inside the camera layer,
 * {@link CollabOverlay} in screen units inside the board's overlay, and
 * {@link CollabChrome} for the panels.
 */

import { startActivity } from './activity.ts';
import { startAreaPick } from './area-pick.ts';
import { startAskKeys } from './AskPanel.tsx';
import { startAsks } from './asks.ts';
import { startClaims } from './claims.ts';
import { startComments } from './comments.ts';
import { startIdeas } from './ideas.ts';
import { startMovingWatch } from './moving.ts';
import { startProposals } from './proposal-panel.ts';

export { CollabBoardLayer } from './CollabBoardLayer.tsx';
export { CollabChrome } from './CollabChrome.tsx';
export { CollabOverlay } from './CollabOverlay.tsx';
export { UploadPlaceholders } from './UploadPlaceholders.tsx';
export { useAgentActivity } from './activity.ts';
export { useAreaPick } from './area-pick.ts';
export { askAgent, useAsks, type AskTarget, type AskVia, type LocalAsk } from './asks.ts';
export { useClaims } from './claims.ts';
export { useComments } from './comments.ts';
export { useIdea } from './ideas.ts';
export { useMoving } from './moving.ts';
export { currentViewContext } from './current-view-context.ts';
export type { BoardViewContext } from './view-context.ts';

/**
 * Starts collaboration: call after the session (and `startShell()`) has
 * started. Every part is a no-op where its capability is missing (no
 * comments, no agent). Returns a function that stops everything.
 */
export function startCollab(): () => void {
  const stops = [
    startMovingWatch(),
    startAsks(),
    startClaims(),
    startComments(),
    startProposals(),
    startAreaPick(),
    startAskKeys(),
    startIdeas(),
    startActivity(),
  ];
  return () => {
    for (const stop of stops.reverse()) stop();
  };
}
