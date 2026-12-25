// 已修改（Coda Artifacts）：量到的尺寸用真的白板的（state/measures.ts）。看旧版本时照样收拾过期的。这一页不再单独发请求，「这一页的认领」去掉。见 vendor/open-artifacts/CHANGES.md。
/**
 * The agent's claims on the board: where it is working right now.
 *
 * The agent writes `content.claimed` (one entry per request) while it works
 * and removes it when done. The board frames each claim in the agent's color
 * with what the agent is doing, so everyone sees where not to edit.
 *
 * This module keeps the track (`claim-frames.ts` holds the rules): it
 * hears the board after every change (telling remote changes after load
 * apart, as only those frame claims and grow them) and settles idle and
 * expired claims on a timer.
 */

import { create } from 'zustand';
import { withClaimed } from '@openartifactsai/whiteboard-core';
import { maybeSession } from '../services/session.ts';
import { changeBoard, onRemoteChange, useBoard } from '../state/board.ts';
import { currentMeasures } from '../state/measures.ts';
import { EMPTY_CLAIM_TRACK, hearClaims, nextClaimDue, settleClaims, type ClaimTrack } from './claim-frames.ts';

export { AGENT_COLOR, claimFrame, isClaimIdle, trackedClaimFrame, type ClaimTrack, type TrackedClaim } from './claim-frames.ts';

interface ClaimsState {
  /** The shared claims as this page tracks them. */
  track: ClaimTrack;
}

/** The tracked claims (which are framed, what joined them). */
export const useClaims = create<ClaimsState>()(() => ({ track: EMPTY_CLAIM_TRACK }));

/** Drops expired claims from the board (editors only). */
function dropClaims(keys: readonly string[]): void {
  if (keys.length === 0) return;
  const gone = new Set(keys);
  changeBoard(
    (board) => {
      const claimed = board.content.claimed ?? [];
      const kept = claimed.filter((claim) => !gone.has(claim.key));
      return kept.length === claimed.length ? board : { ...board, content: withClaimed(board.content, kept) };
    },
    { history: false, regardless: true },
  );
}

/** Starts tracking claims; returns a function that stops. */
export function startClaims(): () => void {
  const canEdit = maybeSession()?.canEdit ?? false;
  let stopped = false;
  let lastElements = useBoard.getState().board.content.elements;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;

  const settle = (): void => {
    settleTimer = undefined;
    const { elements } = useBoard.getState().board.content;
    const { track, expired } = settleClaims(useClaims.getState().track, Date.now(), canEdit, elements, currentMeasures());
    update(track);
    if (canEdit) dropClaims(expired);
  };

  /** Stores the track, then re-times the settle. */
  function update(track: ClaimTrack): void {
    if (stopped) return;
    if (track !== useClaims.getState().track) useClaims.setState({ track });
    if (settleTimer !== undefined) clearTimeout(settleTimer);
    const due = nextClaimDue(track, canEdit);
    settleTimer = due === undefined ? undefined : setTimeout(settle, Math.max(0, due - Date.now()) + 1);
  }

  const hear = (changed: boolean): void => {
    const { elements, claimed } = useBoard.getState().board.content;
    const previous = lastElements;
    lastElements = elements;
    update(hearClaims(useClaims.getState().track, { claimed, elements, previous, changed, now: Date.now(), measures: currentMeasures() }));
  };

  // Hear once per change, after the sync engine said whether it was remote.
  let pending = false;
  let remote = false;
  let wasReady = false;
  const flush = (): void => {
    pending = false;
    // Only a loaded board counts: claims in a stale snapshot are neither framed nor swept.
    if (!stopped && useBoard.getState().status === 'ready') hear(remote && wasReady);
  };
  const offBoard = useBoard.subscribe((state, previous) => {
    if (state.board.content === previous.board.content && state.status === previous.status) return;
    if (pending) return;
    [pending, remote, wasReady] = [true, false, previous.status === 'ready'];
    queueMicrotask(flush);
  });
  const offRemote = onRemoteChange(() => {
    remote = true;
  });
  if (useBoard.getState().status === 'ready') hear(false);

  return () => {
    stopped = true;
    offBoard();
    offRemote();
    if (settleTimer !== undefined) clearTimeout(settleTimer);
    useClaims.setState({ track: EMPTY_CLAIM_TRACK });
  };
}
