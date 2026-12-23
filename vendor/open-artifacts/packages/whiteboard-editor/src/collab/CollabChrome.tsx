// 已修改（Coda Artifacts）：去掉多人协作：跟随别人、「Follow me」的横幅。将白板编辑器文案改为中文。见 vendor/open-artifacts/CHANGES.md。
/**
 * Collaboration panels over the board: the Ask panel, the status of
 * requests sent from this page, the comment list and
 * the empty board's guidance.
 *
 * Thread labels, comment text and names are untrusted: rendered as text.
 */

import { LoaderCircle } from 'lucide-react';
import { cn } from '@openartifactsai/ui';
import { useAgent } from '../services/agent.ts';
import { Card, ChromeButton, Tip } from '../ui/chrome.tsx';
import { AskPanel } from './AskPanel.tsx';
import { askStatusLabel, isAskPending } from './ask-status.ts';
import { useAsks, type LocalAsk } from './asks.ts';
import { AllComments } from '@openartifactsai/editor-kit/react';
import { useAgentBadge } from './CommentPins.tsx';
import { boardComments, lostPlace } from './comments.ts';
import { useBoard } from '../state/board.ts';
import { EmptyBoard } from './EmptyBoard.tsx';

/** Most characters of a request shown in its status row. */
const ASK_ROW_CHARS = 60;

function clip(text: string, max: number): string {
  const chars = [...text.replace(/\s+/g, ' ').trim()];
  return chars.length <= max ? chars.join('') : `${chars.slice(0, max - 1).join('')}…`;
}

/** One request's status row. */
function AskRow({ ask }: { ask: LocalAsk }) {
  const pending = isAskPending(ask.status);
  const wakesIdle = useAgent((state) => state.wakesIdle);
  return (
    <li className={cn('wb-ask-row', ask.fading && 'wb-ask-row-leaving')} data-status={ask.status}>
      {pending ? <LoaderCircle aria-hidden="true" className="size-3.5 shrink-0 animate-spin" /> : <span className="wb-ask-dot" aria-hidden="true" />}
      <span className="min-w-0 flex-1 truncate">{clip(ask.text, ASK_ROW_CHARS)}</span>
      <span className="shrink-0 text-chrome-muted">{ask.outcome ?? askStatusLabel(ask.status, wakesIdle, ask.drafted)}</span>
    </li>
  );
}

/** The status of requests sent from this page. */
function AskStatusList() {
  const asks = useAsks((state) => state.asks);
  const list = [...asks.values()].sort((a, b) => a.at - b.at).slice(-4);
  if (list.length === 0) return null;
  return (
    <Card className="wb-ask-status" data-wb-region="ask-status" tabIndex={-1}>
      <ul aria-label="给助手的请求" aria-live="polite" className="flex w-full flex-col gap-0.5">
        {list.map((ask) => (
          <AskRow key={ask.key} ask={ask} />
        ))}
      </ul>
    </Card>
  );
}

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
      <div className="wb-collab-foot">
        <AskStatusList />
        <AskPanel />
      </div>
    </>
  );
}
