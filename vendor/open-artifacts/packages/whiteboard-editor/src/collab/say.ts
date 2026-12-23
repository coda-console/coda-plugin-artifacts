// 已修改（Coda Artifacts）：新增文件。“对这些东西说一句”的一个入口，给选中条、右键、批注列表顶上用。见 vendor/open-artifacts/CHANGES.md。
/**
 * "Say something about these": one way in for one element, several, an area,
 * an empty spot or the whole board. It opens the composer there, or, with
 * the words already in hand, writes the comment (and hands it to the agent).
 */

import type { Box } from '@openartifactsai/whiteboard-core';
import type { Point } from '../lib/camera.ts';
import { useVersionHistory } from '../services/version-history.ts';
import { useCamera } from '../state/camera.ts';
import { shownMeasures } from '../state/measures.ts';
import { seenBoard } from '../state/shown-board.ts';
import { areaCommentDraft, elementsCommentDraft, pointCommentDraft, type CommentDraft } from './comment-places.ts';
import { boardComments, toggleCommentList, useComments } from './comments.ts';

/** What the words are about. */
export type SayTarget =
  /** One element or several (ids the board does not have are left out). */
  | { kind: 'elements'; ids: readonly string[] }
  /** A stretch of the board (board units). */
  | { kind: 'area'; rect: Box }
  /** A spot on it. */
  | { kind: 'point'; point: Point }
  | { kind: 'board' };

/** Words already typed elsewhere: written as a comment at once, `send` (the default) also handing it to the agent. */
export interface SayMessage {
  text: string;
  send?: boolean;
}

/**
 * What came of it. `open`: the composer is up. `saved`: the comment is
 * written (and handed over when asked; a failed hand-over says so itself and
 * leaves the comment). The rest: nothing happened. `posting`: a write is on
 * its way; `editing`: an edited message has unsaved changes; `writing`:
 * another composer holds words; `parked`: a comment set aside elsewhere
 * waits to be taken up; `nothing`: none of the elements is there;
 * `unavailable`: no comments here now; `failed`: it was not saved (the
 * reason is on screen).
 */
export type SayOutcome = 'open' | 'saved' | 'posting' | 'editing' | 'writing' | 'parked' | 'nothing' | 'unavailable' | 'failed';

function draftFor(target: Exclude<SayTarget, { kind: 'board' }>): CommentDraft | undefined {
  const { elements } = seenBoard();
  const measures = shownMeasures();
  const { zoom } = useCamera.getState().camera;
  switch (target.kind) {
    case 'elements':
      return elementsCommentDraft(target.ids, elements, measures, zoom);
    case 'area':
      return areaCommentDraft(target.rect, { x: target.rect.x + target.rect.w, y: target.rect.y }, elements, measures, zoom);
    case 'point':
      return pointCommentDraft(target.point, elements, measures, zoom);
  }
}

export async function sayAbout(target: SayTarget, message?: SayMessage): Promise<SayOutcome> {
  // An old version on screen is looked at, not commented on.
  if (!boardComments.canComment() || useVersionHistory.getState().previewing !== null) return 'unavailable';
  const anchor = target.kind === 'board' ? boardComments.wholeArtifact() : draftFor(target);
  if (!anchor) return 'nothing';
  const state = useComments.getState();
  if (message) {
    // Writing it would clear the composer: not over words that are still there.
    if (state.draft !== null && state.draftText.trim() !== '') return 'writing';
    const saved = await boardComments.create(anchor, message.text, { send: message.send ?? true });
    return saved ? 'saved' : 'failed';
  }
  // The whole board's composer lives in the list of comments.
  if (target.kind === 'board') {
    toggleCommentList(true);
    return boardComments.composeWhole() ?? 'open';
  }
  const refusal = boardComments.composeRefusal();
  if (refusal) return refusal;
  state.setDraft(anchor);
  if (useComments.getState().draft?.anchor === anchor.anchor) return 'open';
  return state.parked ? 'parked' : 'writing';
}
