// 已修改（Coda Artifacts）：去掉多人协作：不再把自己的请求经 room 共享给别人；请求发出时现取视图上下文（不再先发布到 room）；去掉从光标聊天发出的请求（cursor-chat）；切换白板后不再处理旧请求结果。加 sendThreadsToAgent（批注总览「全部发给助手」一次交出多条，请求列表里只占一行，跟着实际交出的那几个条目走，LocalAsk 多 items）。将白板编辑器文案改为中文。见 vendor/open-artifacts/CHANGES.md。
/**
 * Requests to the agent made on this board, and where each one stands.
 *
 * Every way of asking ends in {@link askAgent} (the Ask panel and ⌘K, a drag
 * over open ground, a comment sent to the agent). A request
 * gets a claim key; the agent claims ground with that key (`board/claim-
 * <key>`) while it works and deletes the claim when it is done, so the page
 * can show the request as queued, working, done, stopped or failed.
 */

import { create } from 'zustand';
import { ASK_TOO_LONG, agentResultMessage, askTooLong } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import type { AgentSendResult, CommentHandedItem, CommentThread, JsonRecord, JsonValue } from '@openartifactsai/runtime';
import { boardPointTarget, createClaimKey, elementsWithinBox, type Box } from '@openartifactsai/whiteboard-core';
import type { Point, Rect } from '../lib/camera.ts';
import { sendToAgent, useAgent } from '../services/agent.ts';
import { maybeSession } from '../services/session.ts';
import { useBoard } from '../state/board.ts';
import { currentMeasures } from '../state/measures.ts';
import {
  ASK_FADE_MS,
  ASK_LINGER_MS,
  askStatusAfterClaims,
  askStatusAfterSend,
  asksAfterIdle,
  asksAfterRequests,
  isAskPending,
  isAskSettled,
  type AskStatus,
} from './ask-status.ts';
import { askActivity } from './activity-labels.ts';
import { outcomeLabel } from './ask-group.ts';
import { createCoalescedReader } from '@openartifactsai/editor-kit';
import { currentViewContext } from './current-view-context.ts';
import { viewContextItem } from './view-context.ts';
import { askScopeSnapshot } from './ask-snapshot.ts';

/** What a request is about. */
export type AskTarget =
  /** The whole board (what the viewer sees is in the view context). */
  | { kind: 'board' }
  /** Selected elements. */
  | { kind: 'selection'; ids: string[] }
  /** An area dragged on the board (board units). */
  | { kind: 'area'; rect: Rect }
  /** A point on the board (a comment there). */
  | { kind: 'point'; point: Point };

/** Where a request was made. */
export type AskVia = 'panel' | 'area' | 'comment';

/** A request made from this page. */
export interface LocalAsk {
  /** The claim key. */
  key: string;
  /** The person's words. */
  text: string;
  target: AskTarget;
  via: AskVia;
  status: AskStatus;
  /** When it was made (epoch ms). */
  at: number;
  /** When it settled (done, stopped or failed). */
  settledAt?: number;
  /** Fading out, about to be forgotten. */
  fading?: boolean;
  /** What the agent is doing for it ("Adding"), from the request's words. */
  activity?: string;
  /** The comment thread it was sent from. */
  thread?: string;
  /** The items the host recorded for it ("send all"): it ends when they have, whatever else happens to their threads. */
  items?: readonly string[];
  /** What the row says in place of its status once it has ended (several items: how many could not be done). */
  outcome?: string;
  /** Put in the agent's conversation for the person to send there (a `delivered` that waits on them). */
  drafted?: boolean;
  /** The id the host follows it by (the send's answer): the agent status says where it stands under this id. */
  requestId?: string;
}

interface AsksState {
  asks: ReadonlyMap<string, LocalAsk>;
  /**
   * The claim key the view context offers when no board request is pending
   * (a request typed in the conversation still gets a frame in this
   * viewer's color).
   */
  tabKey: string;
}

/** This page's requests, by claim key. */
export const useAsks = create<AsksState>()(() => ({ asks: new Map(), tabKey: createClaimKey() }));

/** The claim key the agent should use now: the latest pending request's, else this tab's. */
export function currentClaimKey(state: AsksState = useAsks.getState()): string {
  let latest: LocalAsk | undefined;
  for (const ask of state.asks.values()) if (isAskPending(ask.status) && (latest === undefined || ask.at >= latest.at)) latest = ask;
  return latest?.key ?? state.tabKey;
}

function patchAsk(key: string, patch: Partial<LocalAsk>): void {
  useAsks.setState((state) => {
    const ask = state.asks.get(key);
    if (!ask) return state;
    const next = { ...ask, ...patch };
    if (patch.status !== undefined && isAskSettled(patch.status) && !isAskSettled(ask.status)) next.settledAt = Date.now();
    const asks = new Map(state.asks);
    asks.set(key, next);
    return { asks };
  });
}

function removeAsk(key: string): void {
  useAsks.setState((state) => {
    const asks = new Map(state.asks);
    asks.delete(key);
    return { asks };
  });
}

function addAsk(ask: LocalAsk): void {
  useAsks.setState((state) => {
    const asks = new Map(state.asks);
    asks.set(ask.key, ask);
    return { asks };
  });
}

const sentListeners = new Set<(ask: LocalAsk) => void>();

/** Calls `listener` after each request is handed to the host; returns an unsubscribe function. */
export function onAskSent(listener: (ask: LocalAsk) => void): () => void {
  sentListeners.add(listener);
  return () => void sentListeners.delete(listener);
}

function roundRect(rect: Box): JsonRecord {
  return { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.w), h: Math.round(rect.h) };
}

/** The `scope` the agent reads with a request. */
export function askScopeContext(target: AskTarget): JsonRecord {
  const { board, byId } = useBoard.getState();
  const elements = board.content.elements;
  const measures = currentMeasures();
  const labels = (ids: readonly string[]): JsonValue[] =>
    ids
      .slice(0, 5)
      .flatMap((id) => {
        const element = byId.get(id);
        return element ? [viewContextItem(element)] : [];
      })
      .map((item) => ({ ...item }));
  switch (target.kind) {
    case 'board':
      return { kind: 'board' };
    case 'selection': {
      const ids = target.ids.filter((id) => byId.has(id)).slice(0, 50);
      return { kind: 'selection', ids, items: labels(ids) };
    }
    case 'area': {
      const ids = elementsWithinBox(target.rect, elements, measures).slice(0, 50);
      return { kind: 'area', rect: roundRect(target.rect), ids, items: labels(ids) };
    }
    case 'point': {
      const hit = boardPointTarget(target.point.x, target.point.y, elements, measures).selected;
      return { kind: 'point', point: { x: Math.round(target.point.x), y: Math.round(target.point.y) }, ids: hit, items: labels(hit) };
    }
  }
}

/** Tells the person how the host took a request. */
function reportResult(result: AgentSendResult): void {
  toast.add(agentResultMessage(result, '这块白板', useAgent.getState()));
}

/** Short titles of requests, by where they were made. */
const ASK_TITLES: Readonly<Record<AskVia, string>> = {
  panel: '白板提问',
  area: '区域提问',
  comment: '批注已发给助手',
};

/** A request to make. */
export interface AskInput {
  /** The person's words. */
  text: string;
  target: AskTarget;
  via: AskVia;
  /** Text files attached to this request only (`attached-files.ts`). */
  files?: ReadonlyArray<{ name: string; text: string }>;
}

/**
 * Sends a request to the agent: the person's words, what it is about, any
 * attached files and the view context (with the request's claim key).
 * Resolves with the host's answer, or `undefined` when there was nothing
 * to send. Words over the Ask limit are refused (a `failed` result, with
 * {@link ASK_TOO_LONG} said), never cut.
 */
export async function askAgent(input: AskInput): Promise<AgentSendResult | undefined> {
  const text = input.text.trim();
  if (text === '') return undefined;
  if (askTooLong(text)) {
    toast.add({ title: ASK_TOO_LONG });
    return { status: 'failed', reason: ASK_TOO_LONG };
  }
  const key = createClaimKey();
  const activity = askActivity(text);
  const ask: LocalAsk = { key, text, target: input.target, via: input.via, status: 'sending', at: Date.now(), ...(activity ? { activity } : {}) };
  addAsk(ask);
  const view = currentViewContext();
  // Taken now, when Send is pressed: the app showing the request lists what the ask was about then.
  const scope = askScopeContext(input.target);
  const snapshot = askScopeSnapshot(scope);
  const result = await sendToAgent({
    text,
    title: ASK_TITLES[input.via],
    userText: text,
    ...(snapshot ? { selectionSnapshot: snapshot } : {}),
    context: {
      action: 'ask',
      scope,
      claim: key,
      via: input.via,
      ...(input.files && input.files.length > 0 ? { files: input.files.map((file) => ({ name: file.name, text: file.text })) } : {}),
      ...(view ? { view: view as unknown as JsonRecord } : {}),
    },
  });
  const current = useAsks.getState().asks.get(key);
  if (!current) return;
  // A claim may already have arrived while the send was in flight.
  if (current.status === 'sending') {
    const status = askStatusAfterSend(result);
    patchAsk(key, { status, ...(result.status === 'delivered' && result.drafted ? { drafted: true } : {}), ...(result.id ? { requestId: result.id } : {}) });
    // The host may have said where it stands (a session took it already) before it answered the send.
    followRequests();
  }
  reportResult(result);
  for (const listener of [...sentListeners]) listener(useAsks.getState().asks.get(key) ?? ask);
  return result;
}

/** The claim keys the board holds. */
function claimedKeys(): Set<string> {
  return new Set((useBoard.getState().board.content.claimed ?? []).map((claim) => claim.key));
}

/** Gives each request the status the host says it has, by its id ({@link asksAfterRequests}). */
function followRequests(): void {
  const requests = useAgent.getState().requests;
  if (!requests) return;
  for (const [key, patch] of asksAfterRequests(useAsks.getState().asks.values(), requests, claimedKeys())) patchAsk(key, patch);
}

/** The status a comment thread's agent state gives its request. */
function threadAskStatus(thread: CommentThread): AskStatus | undefined {
  switch (thread.agent?.status) {
    case 'pending':
      return 'queued';
    case 'delivered':
      return 'delivered';
    case 'replied':
      return 'done';
    default:
      return undefined;
  }
}

/**
 * Hands a comment thread to the agent through the comments capability (so
 * its answer lands in the thread), tracked like any other request: the
 * thread's claim key is published in the view context before the hand-off.
 */
export async function sendThreadToAgent(thread: CommentThread, target: AskTarget): Promise<boolean> {
  const comments = maybeSession()?.comments;
  if (!comments) return false;
  const text = thread.messages.map((message) => message.text).join('\n');
  const key = createClaimKey();
  const activity = askActivity(thread.messages[0]?.text ?? '');
  addAsk({ key, text, target, via: 'comment', status: 'sending', at: Date.now(), thread: thread.id, ...(activity ? { activity } : {}) });
  try {
    const sent = await comments.sendToAgent(thread.id);
    if (comments !== maybeSession()?.comments) return false;
    noteThreadChanged(sent);
    const drafted = sent.agent?.status === 'delivered' && sent.agent.drafted === true;
    if (useAsks.getState().asks.get(key)?.status === 'sending') patchAsk(key, { status: threadAskStatus(sent) ?? 'queued', ...(drafted ? { drafted: true } : {}) });
    toast.add(agentResultMessage({ status: sent.agent?.status === 'delivered' ? 'delivered' : 'queued', ...(drafted ? { drafted: true as const } : {}) }, '这块白板', useAgent.getState()));
    const ask = useAsks.getState().asks.get(key);
    if (ask) for (const listener of [...sentListeners]) listener(ask);
    return true;
  } catch (error) {
    if (comments !== maybeSession()?.comments) return false;
    patchAsk(key, { status: 'failed' });
    toast.add({ title: '无法连接助手', description: error instanceof Error ? error.message : String(error) });
    return false;
  }
}

const itemReader = createCoalescedReader();

/**
 * Ends the rows of "send all" ({@link LocalAsk.items}) whose items the agent owes no more answers on, as the host has
 * them on record. Asked whenever the comments changed; one read at a time per row.
 */
export function followHandedItems(): void {
  const comments = maybeSession()?.comments;
  if (!comments?.itemOutcomes) return;
  for (const { key, items, status } of useAsks.getState().asks.values()) {
    if (items === undefined || isAskSettled(status)) continue;
    void itemReader(
      items,
      () => comments.itemOutcomes!(items),
      (answer) => {
        if (answer === null || answer.open > 0) return;
        patchAsk(key, { status: 'done', ...(items.length > 1 ? { outcome: outcomeLabel(answer.failed) } : {}) });
      },
      () => {
        const ask = useAsks.getState().asks.get(key);
        return comments === maybeSession()?.comments && ask !== undefined && !isAskSettled(ask.status);
      },
    );
  }
}

/**
 * Hands several threads to the agent as one message (the host's `handout`), tracked as one request: one row in the
 * request list, however many threads go. What the host actually handed over shapes the row, whatever was clicked on:
 * nothing (no row), one thread (a row like {@link sendThreadToAgent}'s) or several ("3 条批注 · 已发送"). The row follows
 * those very items ({@link followHandedItems}), not their threads: a late answer to an earlier round says nothing about
 * this one. Resolves what `send` resolved; rejects with what it rejected (the request ends as failed).
 */
export async function sendThreadsToAgent<T extends { threads: CommentThread[]; handed: readonly CommentHandedItem[] }>(
  threads: readonly CommentThread[],
  targetOf: (thread: CommentThread) => AskTarget,
  send: () => Promise<T>,
): Promise<T> {
  const comments = maybeSession()?.comments;
  const key = createClaimKey();
  const at = Date.now();
  /** The row for `count` threads: one is described by its own words and place. */
  const row = (count: number, thread: CommentThread | undefined, status: AskStatus): LocalAsk => {
    if (count !== 1 || thread === undefined) return { key, text: `${count} 条批注`, target: { kind: 'board' }, via: 'comment', status, at };
    const activity = askActivity(thread.messages[0]?.text ?? '');
    return { key, text: thread.messages.map((message) => message.text).join('\n'), target: targetOf(thread), via: 'comment', status, at, ...(activity ? { activity } : {}) };
  };
  addAsk(row(threads.length, threads[0], 'sending'));
  try {
    const result = await send();
    if (comments !== maybeSession()?.comments) return result;
    const { handed } = result;
    if (handed.length === 0) {
      removeAsk(key);
      return result;
    }
    const first = [...result.threads, ...threads].find((thread) => thread.id === handed[0]!.thread);
    const drafted = first?.agent?.status === 'delivered' && first.agent.drafted === true;
    addAsk({ ...row(handed.length, first, 'delivered'), items: handed.map(({ item }) => item), ...(drafted ? { drafted: true } : {}) });
    // The agent may have answered before the hand-over did.
    followHandedItems();
    toast.add(agentResultMessage({ status: first?.agent?.status === 'delivered' ? 'delivered' : 'queued', ...(drafted ? { drafted: true as const } : {}) }, '这块白板', useAgent.getState()));
    return result;
  } catch (error) {
    if (comments === maybeSession()?.comments) patchAsk(key, { status: 'failed' });
    throw error;
  }
}

/** Follows a thread's agent state into the request sent from it. */
export function noteThreadChanged(thread: CommentThread): void {
  const status = threadAskStatus(thread);
  if (status === undefined) return;
  for (const ask of useAsks.getState().asks.values()) {
    if (ask.thread !== thread.id || isAskSettled(ask.status)) continue;
    // A claim is the better signal once the agent works on the board.
    if (ask.status === 'working' && status !== 'done') continue;
    if (ask.status !== status) patchAsk(ask.key, { status });
  }
}

const expiredKeys = new Set<string>();

/** Notes claims dropped because they expired (their requests end as stopped). */
export function noteExpiredClaims(keys: readonly string[]): void {
  for (const key of keys) expiredKeys.add(key);
}

/**
 * Starts tracking requests: their status from the board's claims and the
 * agent's state, forgetting settled ones, and sharing pending ones.
 */
export function startAsks(): () => void {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const schedule = (key: string, ms: number, run: () => void): void => {
    const existing = timers.get(key);
    if (existing) clearTimeout(existing);
    timers.set(
      key,
      setTimeout(() => {
        timers.delete(key);
        run();
      }, ms),
    );
  };

  // Claims move requests along.
  const syncClaims = (): void => {
    const claimed = new Set((useBoard.getState().board.content.claimed ?? []).map((claim) => claim.key));
    for (const ask of useAsks.getState().asks.values()) {
      const next = askStatusAfterClaims(ask.status, claimed.has(ask.key), expiredKeys.has(ask.key));
      if (next !== ask.status) patchAsk(ask.key, { status: next });
    }
    for (const key of [...expiredKeys]) if (!claimed.has(key)) expiredKeys.delete(key);
  };
  const offBoard = useBoard.subscribe((state, previous) => {
    if (state.board.content.claimed !== previous.board.content.claimed) syncClaims();
  });

  // The host says where each request stands (a comment's follows its thread instead). A host that does not: the
  // agent going idle settles what it had in hand before its turn started.
  let busySince = useAgent.getState().busy ? Date.now() : 0;
  const offAgent = useAgent.subscribe((state, previous) => {
    if (state.busy && !previous.busy) busySince = Date.now();
    if (state.requests !== undefined) {
      if (state.requests !== previous.requests) followRequests();
      return;
    }
    if (state.busy || !previous.busy) return;
    for (const [key, patch] of asksAfterIdle(useAsks.getState().asks.values(), busySince, claimedKeys())) patchAsk(key, patch);
  });

  // Settled requests linger, fade, then go.
  const offAsks = useAsks.subscribe((state, previous) => {
    if (state.asks === previous.asks) return;
    for (const ask of state.asks.values()) {
      if (!isAskSettled(ask.status) || ask.settledAt === undefined || timers.has(ask.key)) continue;
      const fadeIn = Math.max(0, ask.settledAt + ASK_LINGER_MS - Date.now());
      schedule(ask.key, fadeIn, () => {
        patchAsk(ask.key, { fading: true });
        schedule(ask.key, ASK_FADE_MS, () => {
          useAsks.setState((current) => {
            const asks = new Map(current.asks);
            asks.delete(ask.key);
            return { asks };
          });
        });
      });
    }
  });

  syncClaims();
  return () => {
    offBoard();
    offAgent();
    offAsks();
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
    expiredKeys.clear();
  };
}
