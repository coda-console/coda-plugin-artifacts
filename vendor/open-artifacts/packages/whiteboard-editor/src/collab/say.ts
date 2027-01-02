// 已修改（Coda Artifacts）：新增文件。“对这些东西说一句”的一个入口，给选中条、右键、批注列表顶上用。超过 50 样又不是一整片的不开卡片，说一声。多选里按 ⌘K 等于底下那颗「说一句」「完成」。见 vendor/open-artifacts/CHANGES.md。
/**
 * "Say something about these": one way in for one element, several, an area,
 * an empty spot or the whole board. It opens the composer there, or, with
 * the words already in hand, writes the comment (and hands it to the agent).
 */

import { flushSync } from 'react-dom';
import type { Box } from '@openartifactsai/whiteboard-core';
import { focusComposer } from '@openartifactsai/editor-kit';
import { pressPick } from '@openartifactsai/editor-kit/react';
import { cancelBoardGesture } from '../canvas/surface.ts';
import type { Point } from '../lib/camera.ts';
import { isComposingKey } from '@openartifactsai/ui/keys';
import { isTypingTarget } from '../services/keyboard.ts';
import { useCamera } from '../state/camera.ts';
import { pickedLayerPart } from './layer-spot.ts';
import { partDraft, type PickedWords } from './say-words.ts';
import { lookingBack } from '../state/looking-back.ts';
import { shownMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';
import { seenBoard } from '../state/shown-board.ts';
import { toast } from '@openartifactsai/ui';
import { anchorOn, TOO_MANY } from './board-places.ts';
import { areaCommentDraft, pointCommentDraft, type BoardAnchor } from './comment-places.ts';
import { boardComments, toggleCommentList, useComments } from './comments.ts';

/** What the words are about. */
export type SayTarget =
  /** One element or several (ids the board does not have are left out). */
  | { kind: 'elements'; ids: readonly string[] }
  /** A few words of an element's text or a table cell, or (`words` null) that whole cell or a drawing's layer. */
  | { kind: 'part'; id: string; part: string; words: PickedWords | null }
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
 * What came of it. `open`: the composer is up (with the words begun there
 * before, if any). `saved`: the comment is written (and handed over when
 * asked; a failed hand-over says so itself and leaves the comment). The rest:
 * nothing happened. `nothing`: none of the elements is there, or there are too many to name (said on screen); `unavailable`:
 * no comments here now; `failed`: it was not saved (the reason is on screen).
 */
export type SayOutcome = 'open' | 'saved' | 'nothing' | 'unavailable' | 'failed';

export function draftFor(target: Exclude<SayTarget, { kind: 'board' }>): BoardAnchor | 'full' | undefined {
  const { elements } = seenBoard();
  const measures = shownMeasures();
  const { zoom } = useCamera.getState().camera;
  switch (target.kind) {
    case 'elements':
      return anchorOn(target.ids);
    case 'part':
      return partDraft(target.id, target.part, target.words);
    case 'area':
      return areaCommentDraft(target.rect, { x: target.rect.x + target.rect.w, y: target.rect.y }, elements, measures, zoom);
    case 'point':
      return pointCommentDraft(target.point, elements, measures, zoom);
  }
}

export async function sayAbout(target: SayTarget, message?: SayMessage): Promise<SayOutcome> {
  // An old version on screen is looked at, not commented on.
  if (!boardComments.canComment() || lookingBack()) return 'unavailable';
  const anchor = target.kind === 'board' ? boardComments.wholeArtifact() : draftFor(target);
  if (!anchor) return 'nothing';
  if (anchor === 'full') {
    toast.add({ title: TOO_MANY });
    return 'nothing';
  }
  if (message) {
    const saved = await boardComments.create(anchor, message.text, { send: message.send ?? true });
    return saved ? 'saved' : 'failed';
  }
  // The whole board's box lives on top of the list of comments.
  if (target.kind === 'board') {
    toggleCommentList(true);
    boardComments.composeWhole();
  } else {
    // The box is drawn and takes the focus inside the press that asked for it: an iPhone keeps its keyboard only so.
    flushSync(() => useComments.getState().setDraft(anchor));
    focusComposer();
    // The typing ends once the focus has left it: left open, it would write its old words over any change made
    // while the comment is written.
    if (useSelection.getState().editing !== null) useSelection.getState().edit(null);
  }
  return 'open';
}

/** ⌘K / Ctrl+K: says something about what is selected, or about the whole board. Returns a function that stops. */
export function startSayKeys(): () => void {
  const onKey = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || isComposingKey(event) || event.altKey || event.shiftKey || !(event.metaKey || event.ctrlKey)) return;
    if (event.key.toLowerCase() !== 'k') return;
    // Text being edited on the board keeps ⌘K for itself (links).
    const { editing, ids: picked } = useSelection.getState();
    if (editing !== null || isTypingTarget(event.target)) return;
    if (!boardComments.canComment() || lookingBack()) return;
    event.preventDefault();
    // 正在多选里，它就是底下那颗「说一句」「完成」。拖着的框还没定，不算。
    if (useComments.getState().adding) {
      cancelBoardGesture();
      return pressPick(() => void boardComments.picks?.say());
    }
    const ids = [...picked];
    const layer = pickedLayerPart();
    void sayAbout(layer ? { kind: 'part', ...layer, words: null } : ids.length > 0 ? { kind: 'elements', ids } : { kind: 'board' });
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}
