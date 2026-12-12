// 已修改（Coda Artifacts）：去掉白板计时器（TimerEndGlow）和视频压缩提示（VideoShrinkNotice）；卸载时立即停止本次启动，移除延迟停止计时器。见 vendor/open-artifacts/CHANGES.md。
/**
 * The Whiteboard editor: connects to the host, starts live sync, and lays
 * out the board surface with its floating chrome.
 *
 * ```
 * .wb-root
 *   BoardContextMenu                 right-click / long-press menus
 *     BoardSurface
 *       camera layer (board units)   ElementsLayer, UploadPlaceholders, CollabBoardLayer, NextItemOffer
 *       overlay (screen units)       SelectionOverlay, CollabOverlay
 *   BoardPill, BoardFoot, SelectionBar, LinkCard, CollabChrome,
 *   FollowAgentBanner, FindBar, GestureNotice,
 *   VersionHistory                   the history panel and a past version's preview
 * .wb-veil                           over the board until its first view settles
 * ```
 */

import { useEffect, useState } from 'react';
import { EmptyState } from '@openartifactsai/ui';
import { LoaderCircle, TriangleAlert } from 'lucide-react';
import { BoardSurface } from './canvas/BoardSurface.tsx';
import { CollabBoardLayer, CollabChrome, CollabOverlay, UploadPlaceholders } from './collab/index.ts';
import { JumpFlash } from './ui/JumpChrome.tsx';
import { ZoomSheet } from './canvas/ZoomSheet.tsx';
import { ElementsLayer } from './elements/ElementsLayer.tsx';
import { FindBar } from './find/FindBar.tsx';
import { NextItemOffer } from './selection/NextItemOffer.tsx';
import { SelectionOverlay } from './selection/SelectionOverlay.tsx';
import { useBoardRecovery, showBoardMedia } from './services/load-recovery.ts';
import { startBoard } from './services/boot.ts';
import { waitForViewportReady } from './services/reveal.ts';
import { setBoardRevealed, useBoard } from './state/board.ts';
import { BoardPill } from './ui/BoardPill.tsx';
import { FollowAgentBanner } from './ui/FollowAgentBanner.tsx';
import { GestureNotice } from './ui/GestureNotice.tsx';
import { BoardContextMenu } from './ui/ContextMenu.tsx';
import { LinkCard } from './ui/LinkCard.tsx';
import { SelectionBar } from './ui/SelectionBar.tsx';
import { BoardFoot } from './ui/Toolbar.tsx';
import { VersionHistory } from './ui/VersionHistory.tsx';
import './tools/index.ts';

type Phase = { kind: 'starting' } | { kind: 'ready' } | { kind: 'failed'; message: string };

/** The editor root. */
export function App() {
  const paused = useBoardRecovery((state) => state.paused);
  const loaded = useBoard((state) => state.status !== 'loading');
  const revealed = useBoard((state) => state.revealed);
  const [phase, setPhase] = useState<Phase>({ kind: 'starting' });

  useEffect(() => {
    const controller = new AbortController();
    startBoard(controller.signal)
      .then(() => {
        if (!controller.signal.aborted) setPhase({ kind: 'ready' });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setPhase({ kind: 'failed', message: error instanceof Error ? error.message : String(error) });
      });
    return () => controller.abort();
  }, []);

  // The board is shown once loaded and its first view has settled (see services/reveal.ts).
  useEffect(() => {
    if (phase.kind !== 'ready' || !loaded || revealed) return;
    const controller = new AbortController();
    void waitForViewportReady(controller.signal).then(() => {
      if (!controller.signal.aborted) setBoardRevealed(true);
    });
    return () => controller.abort();
  }, [phase.kind, loaded, revealed]);

  if (phase.kind === 'failed') {
    return (
      <EmptyState icon={<TriangleAlert className="size-6" />} title="This board could not open">
        {phase.message}
      </EmptyState>
    );
  }

  const ready = phase.kind === 'ready';
  return (
    <div className="wb-root">
      <div inert={!revealed} className="contents">
        <BoardContextMenu>
          <BoardSurface
            overlay={ready ? <><SelectionOverlay /><CollabOverlay /><JumpFlash /><ZoomSheet /></> : null}
            elements={<ElementsLayer />}
          >
            {ready && <UploadPlaceholders />}
            {ready && <CollabBoardLayer />}
            {ready && <NextItemOffer />}
          </BoardSurface>
        </BoardContextMenu>
        {ready && (
          <>
            {paused && <div role="status" className="wb-recovery">
              Pictures and embeds are paused because the last load was interrupted.
              <button type="button" onClick={() => void showBoardMedia()}>Show pictures and embeds</button>
            </div>}
            <BoardPill />
            <BoardFoot />
            <SelectionBar />
            <LinkCard />
            <CollabChrome />
            <FollowAgentBanner />
            <FindBar />
            <GestureNotice />
            <VersionHistory />
          </>
        )}
      </div>
      {!revealed && (
        <div className="wb-veil" data-wb-veil="" role="status">
          <LoaderCircle aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
          <span>Opening the board…</span>
        </div>
      )}
    </div>
  );
}
