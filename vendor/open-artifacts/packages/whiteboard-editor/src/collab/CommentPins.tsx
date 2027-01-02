// 已修改（Coda Artifacts）：适配窄屏批注布局，统一中文提示；预览旧版本时不画标记，「隐藏批注标记」时只让标记让开、开着的卡片留着；看方案的效果时标记跟着画出来的元素走，批注的标记都先让开；看方案的效果时按画面上的位置认元素；批注标记躲开白板上的字（pin-room.ts）；指着几个字、一格的批注，标记站在元素边上、和那一行齐（row-spots.ts）。说着几样的标记钉在还在的头一样上，别的几样各有一颗小点。多选开着时标记、小点、页边的都让开，点得到底下的东西。焦点在标记上时 Esc 和在画布上一样。「说一句」换成小号的「请助手做」，底边那张卡片和小条也摆在这里。见 vendor/open-artifacts/CHANGES.md。
/**
 * Comment pins on the board (screen units), their cards and the composer of
 * a new comment: the editor kit's (`CommentPins`, CommentViews.tsx), the same
 * as every other editor's, placed with the board's anchors. A pin can be
 * dragged to re-anchor its thread.
 *
 * The kit's views stop React's events; the board listens natively, so they
 * sit in a `data-wb-chrome` wrapper, which the board's gestures skip.
 *
 * Comment text, labels and author names are untrusted: rendered as text.
 */

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { CommentThread } from '@openartifactsai/runtime';
import { elementBounds } from '@openartifactsai/whiteboard-core';
import { ASK_TALL, AskCard, AskCorner, StripsView } from '@openartifactsai/editor-kit/ask/react';
import { CommentPins as SharedPins, type AgentBadge } from '@openartifactsai/editor-kit/react';
import { toWorldPoint, type Box, type Camera, type PinPlace } from '@openartifactsai/editor-kit';
import { useAsking, type Asked } from '../chrome/ask.ts';
import { panBy } from '../lib/camera.ts';
import { setCamera } from '../services/viewport.ts';
import { escapeOnBoard } from '../services/keyboard.ts';
import { focusBoardHome } from '../elements/embed-control.ts';
import { useAgent } from '../services/agent.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { usePreferences } from '../state/preferences.ts';
import { useShownBoard } from '../state/shown-board.ts';
import { useLookingBack } from '../state/looking-back.ts';
import { useMeasures } from '../state/measures.ts';
import { useTuning } from './proposal-panel.ts';
import { textOnBoard } from './pin-room.ts';
import { headBox, wholeIds } from './board-places.ts';
import { anchorAtBoard, anchorPlace, boardComments, isCommentDraft, moveThread, useComments, type BoardAnchor } from './comments.ts';
import { spotKey, useRowSpots } from './row-spots.ts';

/** A card brought up from the foot covers what it is about: the board moves up by that much. */
function liftCards(by: number): void {
  setCamera(panBy(useCamera.getState().camera, 0, -by));
}

/** What the pins keep off, as drawn now. */
function pinObstacles(): (box: Box) => boolean {
  const surface = document.querySelector('.wb-surface');
  return surface ? textOnBoard(surface) : () => false;
}

/** What the agent has done with a thread, in words. */
export function agentStateLabel(thread: CommentThread): string | undefined {
  switch (thread.agent?.status) {
    case 'pending':
    case 'delivered':
      return '已发给助手';
    case 'replied':
      return '助手已回复';
    default:
      return undefined;
  }
}

/** The agent as the comment cards show it. */
export function useAgentBadge(): AgentBadge {
  const available = useAgent((state) => state.available);
  const name = useAgent((state) => state.name);
  const wakesIdle = useAgent((state) => state.wakesIdle);
  return useMemo(() => ({ available, name, wakesIdle }), [available, name, wakesIdle]);
}

/** 批注层里没人要的 Esc：先退多选，再是画布上的那几层。光标回画布；退回写着的卡片时归卡片。 */
function escapeLeft(): boolean {
  if (!boardComments.picks?.escape() && !escapeOnBoard()) return false;
  if (useComments.getState().open === null) focusBoardHome();
  return true;
}

/** 「请助手做」从底边开的那张，和交出去的几条留的小条。外框挪了、收了，小条跟着重摆。 */
function AskLayer({ asked: { ask, strips, chrome, touch, rectOf, avoid }, agent, trying, hidden }: { asked: Asked; agent: AgentBadge; trying: boolean; hidden: boolean }) {
  // 外框开着什么变了要跟着重画。每问一次给的是新对象，所以比内容。
  useSyncExternalStore(chrome.state.subscribe, () => JSON.stringify(chrome.state.get()));
  useSyncExternalStore(chrome.layout.subscribe, chrome.layout.get);
  return (
    <>
      <StripsView ask={ask} strips={strips} chrome={chrome} touch={touch} rectOf={rectOf} away={trying} hidden={hidden} />
      <AskCorner ask={ask} chrome={chrome} agent={agent} touch={touch} avoid={avoid} />
    </>
  );
}

/** Every comment pin in view, the open card and the composer. */
export function CommentPins() {
  const elements = useBoard((state) => state.board.content.elements);
  // Pins go with what is drawn: a proposal's effect may have moved their elements (or taken them away: then where they are).
  const drawn = useShownBoard((state) => state.board.content.elements);
  const measures = useMeasures((state) => state.measures);
  const board = useCamera((state) => state.camera);
  const width = useCamera((state) => state.width);
  const height = useCamera((state) => state.height);
  const insets = useCamera((state) => state.insets);
  const agent = useAgentBadge();
  // Hidden by the person's choice (a new comment or comment mode brings them back, see startComments), and out of the way of a version preview.
  const hidden = usePreferences((state) => state.hideCommentMarks);
  const tuning = useTuning();
  // 正在一处一处加减：标记正盖在东西上，点它是要加上底下那样，不是开卡。
  const adding = useComments((state) => state.adding);
  const previewing = useLookingBack((state) => state.on);
  const revealed = useBoard((state) => state.revealed);
  // The board's camera names the board point at the top-left (screen = (board - camera) × zoom); the kit's is an offset.
  const camera = useMemo((): Camera => ({ x: -board.x * board.zoom, y: -board.y * board.zoom, zoom: board.zoom }), [board]);
  // A comment on words or a cell stands beside its element, level with the row.
  const threads = useComments((state) => state.threads);
  const draft = useComments((state) => state.draft);
  const drafts = useComments((state) => state.drafts);
  const spots = useRowSpots(threads, draft, drafts, drawn, measures);
  const viewport = useMemo(() => ({ width, height }), [width, height]);
  const asked = useAsking((state) => state.now);
  const full = useAsking((state) => state.full);
  useAsking((state) => state.strips); // 小条说着的批注不画标记

  /** 标记、小点站在哪一样的右上角：整样整样说的里头，头一样板上还有的（箭头是它占的那一块）。 */
  const markedBox = useCallback((anchor: BoardAnchor): Box | null => headBox(wholeIds(anchor) ?? [], drawn, measures) ?? null, [drawn, measures]);

  const place = useCallback(
    (anchor: BoardAnchor, thread: CommentThread | null): PinPlace | null => {
      if (thread === null && full && boardComments.sameSpot({ anchor }, full)) return null; // 写在底边那张卡片里，不另画一颗
      const key = spotKey(thread ? thread.location : anchor.location);
      const row = key === null ? undefined : spots.get(key);
      // Picked, its right edge has the connecting dots: the pin keeps outside them.
      if (row) return { world: row.right, state: 'ok', beside: { other: row.left, gap: row.picked ? 22 : 4 } };
      // 说着几样的，标记在头一样还在的角上，别的几样各一个小点。
      const on = (wholeIds(anchor)?.length ?? 0) > 1 ? markedBox(anchor) : null;
      if (on) return { world: { x: on.x + on.w, y: on.y }, state: 'ok' };
      // A comment being written sits where it was clicked (an area's top-right corner).
      if (isCommentDraft(anchor)) return { world: 'w' in anchor.at ? { x: anchor.at.x + anchor.at.w, y: anchor.at.y } : anchor.at, state: 'ok' };
      const at = anchorPlace(anchor.anchor, drawn, measures, board.zoom) ?? anchorPlace(anchor.anchor, elements, measures, board.zoom);
      return at ? { world: at.point, state: 'ok' } : anchor.at && !('w' in anchor.at) ? { world: anchor.at, state: 'ok' } : null;
    },
    [drawn, elements, measures, board.zoom, spots, markedBox, full],
  );
  // The open comment's element is outlined (an area's box is drawn on the board: CollabBoardLayer.tsx).
  const highlight = useCallback(
    (anchor: BoardAnchor): Box | null => {
      if (anchor.framed || (isCommentDraft(anchor) && 'w' in anchor.at)) return null;
      const at = anchorPlace(anchor.anchor, drawn, measures, board.zoom);
      if (!at || at.rect) return null;
      const element = at.id ? drawn.find((other) => other.id === at.id) : undefined;
      return (element && elementBounds(element, measures)) ?? null;
    },
    [drawn, measures, board.zoom],
  );
  const drawnArea = useCallback(
    (anchor: BoardAnchor): Box | null => {
      if (anchor.framed) return null;
      if (isCommentDraft(anchor)) return 'w' in anchor.at ? anchor.at : null;
      const at = anchorPlace(anchor.anchor, drawn, measures, board.zoom);
      return at?.rect && !at.ids ? at.rect : null;
    },
    [drawn, measures, board.zoom],
  );
  // A dragged pin lands on the element under its tip, at that point.
  const drop = useCallback((id: string, screen: { x: number; y: number }) => void moveThread(id, toWorldPoint(camera, screen)), [camera]);

  if (previewing) return null;
  return (
    <div data-wb-chrome="" className="contents">
      <SharedPins<BoardAnchor> comments={boardComments} camera={camera} viewport={viewport} insets={insets} place={place} markedBox={markedBox} highlight={highlight} drawnArea={drawnArea} anchorAt={anchorAtBoard} onMove={drop} agent={agent} aside={tuning || hidden || adding} onEscapeLeft={escapeLeft} lift={liftCards} obstacles={pinObstacles} settled={revealed}
        {...(asked ? {
          bare: asked.strips.bare,
          composer: {
            tall: ASK_TALL, avoid: asked.pins,
            draw: (anchor: BoardAnchor, { others, ...more }: { others?: readonly BoardAnchor[] }) => (asked.may() && useComments.getState().draftMark === null
              ? <AskCard ask={asked.ask} size="small" subject={asked.ask.host.of(anchor, others)} agent={agent} touch={asked.touch} onClose={() => useComments.getState().setDraft(null)} {...more} /> : null),
          },
        } : {})}
      />
      {asked ? <AskLayer asked={asked} agent={agent} trying={tuning} hidden={hidden} /> : null}
    </div>
  );
}
