// 已修改（Coda Artifacts）：去掉多人协作：跟随别人、「Follow me」的横幅。将白板编辑器文案改为中文。见 vendor/open-artifacts/CHANGES.md。
/**
 * Collaboration panels over the board: the comment list and the empty
 * board's guidance.
 *
 * Thread labels, comment text and names are untrusted: rendered as text.
 */

import { AllComments } from '@openartifactsai/editor-kit/react';
import { useAgentBadge } from './CommentPins.tsx';
import { boardComments, lostPlace } from './comments.ts';
import { useBoard } from '../state/board.ts';
import { EmptyBoard } from './EmptyBoard.tsx';

/** The "All comments" panel: the shared one (`@openartifactsai/editor-kit`), under the board's top bar. */
function CommentsPanel() {
  const agent = useAgentBadge();
  // Drawn again when the board changes: a thing words were begun on may be gone.
  useBoard((state) => state.board.content.elements);
  // The tool bar at the foot (and the safe area under it) stays reachable under a long list: the panel ends above it.
  return <AllComments comments={boardComments} agent={agent} top={60} bottom="calc(76px + env(safe-area-inset-bottom, 0px))" lost={lostPlace} />;
}

/** Collaboration panels (place above the board, inside the editor root). */
export function CollabChrome() {
  return (
    <>
      <CommentsPanel />
      <EmptyBoard />
    </>
  );
}
