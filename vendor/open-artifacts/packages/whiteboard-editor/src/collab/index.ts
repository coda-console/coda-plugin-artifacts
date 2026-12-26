// 已修改（Coda Artifacts）：去掉多人协作（在线成员、光标、选中、光标聊天、跟随、实时手势、上传占位的共享）和视图上下文的发布；启动时接上助手的可调方案（proposal-panel.ts）和焦点（focus.ts：人看着哪、助手指着哪），助手刚改过的闪一下（flash.ts）。见 vendor/open-artifacts/CHANGES.md。
/**
 * The agent on the board: comments (the one way to say something to it),
 * its claims and activity, ideas and the empty board's guidance.
 *
 * {@link startCollab} starts every service once the session (and the
 * Shell bridge) has started; the three components draw it:
 * {@link CollabBoardLayer} in board units inside the camera layer,
 * {@link CollabOverlay} in screen units inside the board's overlay, and
 * {@link CollabChrome} for the panels.
 */

import { startActivity } from './activity.ts';
import { startClaims } from './claims.ts';
import { startComments } from './comments.ts';
import { startFlash } from './flash.ts';
import { startFocus } from './focus.ts';
import { startIdeas } from './ideas.ts';
import { startProposals } from './proposal-panel.ts';
import { startSayKeys } from './say.ts';

export { CollabBoardLayer } from './CollabBoardLayer.tsx';
export { CollabChrome } from './CollabChrome.tsx';
export { CollabOverlay } from './CollabOverlay.tsx';
export { UploadPlaceholders } from './UploadPlaceholders.tsx';
export { useAgentActivity } from './activity.ts';
export { useClaims } from './claims.ts';
export { useComments } from './comments.ts';
export { useIdea } from './ideas.ts';

/**
 * Starts collaboration: call after the session (and `startShell()`) has
 * started. Every part is a no-op where its capability is missing (no
 * comments, no agent). Returns a function that stops everything.
 */
export function startCollab(): () => void {
  const stops = [
    startClaims(),
    startComments(),
    startProposals(),
    startSayKeys(),
    startIdeas(),
    startActivity(),
    startFocus(),
    startFlash(),
  ];
  return () => {
    for (const stop of stops.reverse()) stop();
  };
}
