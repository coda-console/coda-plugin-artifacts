// 已修改（Coda Artifacts）：去掉多人协作：不再把自己的请求经 room 共享给别人；请求发出时现取视图上下文（不再先发布到 room）；去掉从光标聊天发出的请求（cursor-chat）；切换白板后不再处理旧请求结果。加 sendThreadsToAgent（批注总览「全部发给助手」一次交出多条，请求列表里只占一行，LocalAsk 多 group）。将白板编辑器文案改为中文。见 vendor/open-artifacts/CHANGES.md。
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
import type { AgentSendResult, CommentThread, JsonRecord, JsonValue } from '@openartifactsai/runtime';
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
import { groupEnded, groupStatus, memberStatusOf, outcomeLabel, type MemberStatus } from './ask-group.ts';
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
  /** Several threads handed over together (one row): where each stands. */
  group?: Readonly<Record<string, MemberStatus>>;
  /** What the row says in place of its status once it has ended (a group row: how many could not be done). */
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

function replaceAsk(ask: LocalAsk): void {
  useAsks.setState((state) => {
    const asks = new Map(state.asks);
    asks.set(ask.key, ask);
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

/** Settles a group row whose members have all ended: asks the host how many answers could not be done, then ends it. */
function endGroup(key: string, members: Readonly<Record<string, MemberStatus>>): void {
  const comments = maybeSession()?.comments;
  if (settlingGroups.has(key)) return;
  settlingGroups.add(key);
  const finish = (failed: number | null): void => {
    settlingGroups.delete(key);
    if (comments !== maybeSession()?.comments) return;
    patchAsk(key, { group: members, status: 'done', outcome: outcomeLabel(failed) });
  };
  const outcomes = comments?.itemOutcomes?.(Object.keys(members));
  if (!outcomes) return finish(null);
  void outcomes.then((answer) => finish(answer?.failed ?? null), () => finish(null));
}
const settlingGroups = new Set<string>();

/** A group row takes new member states: it follows the least advanced member and ends when all have. */
function updateGroup(ask: LocalAsk, members: Record<string, MemberStatus>): void {
  if (ask.group === undefined) return;
  const changed = Object.keys(members).some((id) => members[id] !== ask.group![id]);
  if (!changed) return;
  // While the hand-over is unanswered the row only records the members; it moves on when the answer comes.
  if (ask.status === 'sending') return void patchAsk(ask.key, { group: members });
  if (groupEnded(members)) {
    patchAsk(ask.key, { group: members });
    endGroup(ask.key, members);
    return;
  }
  const next = groupStatus(members);
  patchAsk(ask.key, { group: members, ...(next !== ask.status ? { status: next as AskStatus } : {}) });
}

/**
 * Hands several threads to the agent as one message (the host's `handout`). Tracked as one request, one row in the
 * request list ("3 条批注 · 已发送"), however many threads go: the row follows the threads that were actually handed
 * over (the host's answer says which; the threads clicked on are only its first guess) and ends when all of them have
 * (answered, deleted, taken back), saying how many answers could not be done. One thread is tracked as
 * {@link sendThreadToAgent} does. Resolves what `send` resolved; rejects with what it rejected (the request ends as failed).
 */
export async function sendThreadsToAgent<T extends { threads: CommentThread[]; sent: number; handed?: string[] }>(
  threads: readonly CommentThread[],
  targetOf: (thread: CommentThread) => AskTarget,
  send: () => Promise<T>,
): Promise<T> {
  const comments = maybeSession()?.comments;
  const key = createClaimKey();
  const single = threads.length === 1 ? threads[0] : undefined;
  const sending: Record<string, MemberStatus> = Object.fromEntries(threads.map((thread) => [thread.id, 'sending' as MemberStatus]));
  const activity = single ? askActivity(single.messages[0]?.text ?? '') : undefined;
  addAsk({
    key,
    text: single ? single.messages.map((message) => message.text).join('\n') : `${threads.length} 条批注`,
    target: single ? targetOf(single) : { kind: 'board' },
    via: 'comment',
    status: 'sending',
    at: Date.now(),
    ...(single ? { thread: single.id } : { group: sending }),
    ...(activity ? { activity } : {}),
  });
  try {
    const result = await send();
    if (comments !== maybeSession()?.comments) return result;
    const after = new Map(result.threads.map((thread) => [thread.id, thread]));
    // What was actually handed over decides the row, whatever was clicked on: none, one (a plain request row) or several (one group row).
    const handed = result.handed ?? threads.map((thread) => thread.id);
    const current = useAsks.getState().asks.get(key);
    if (handed.length === 0) removeAsk(key);
    else if (current !== undefined && handed.length === 1) {
      const id = handed[0]!;
      const thread = after.get(id) ?? threads.find((one) => one.id === id);
      if (thread !== undefined) {
        const status = threadAskStatus(thread) ?? 'queued';
        const now = Date.now();
        const text = thread.messages.map((message) => message.text).join('\n');
        const activity = askActivity(thread.messages[0]?.text ?? '');
        const drafted = thread.agent?.status === 'delivered' && thread.agent.drafted === true;
        replaceAsk({ key, text, target: targetOf(thread), via: 'comment', status, at: current.at, thread: id, ...(isAskSettled(status) ? { settledAt: now } : {}), ...(activity ? { activity } : {}), ...(drafted ? { drafted: true } : {}) });
      }
    } else if (current !== undefined) {
      const members: Record<string, MemberStatus> = {};
      for (const id of handed) {
        const now = memberStatusOf(after.get(id), 'sending');
        members[id] = now === 'sending' ? 'queued' : now;
      }
      // Several (a single row that turned out to be several is reshaped into the group row).
      replaceAsk({ key, text: `${handed.length} 条批注`, target: { kind: 'board' }, via: 'comment', status: 'queued', at: current.at, group: members });
      if (groupEnded(members)) endGroup(key, members);
      else patchAsk(key, { status: groupStatus(members) as AskStatus });
    }
    const handedIds = result.handed ?? threads.map((one) => one.id);
    if (handedIds.length === 0) return result;
    const first = result.threads.find((thread) => handedIds.includes(thread.id));
    const drafted = first?.agent?.status === 'delivered' && first.agent.drafted === true;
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
  for (const ask of useAsks.getState().asks.values()) {
    if (isAskSettled(ask.status)) continue;
    // One row for several threads: it follows all of them.
    if (ask.group !== undefined) {
      if (!(thread.id in ask.group)) continue;
      updateGroup(ask, { ...ask.group, [thread.id]: memberStatusOf(thread, ask.group[thread.id]!) });
      continue;
    }
    if (status === undefined || ask.thread !== thread.id) continue;
    // A claim is the better signal once the agent works on the board.
    if (ask.status === 'working' && status !== 'done') continue;
    if (ask.status !== status) patchAsk(ask.key, { status });
  }
}

/** The threads the page now has: a member of a group row that is no longer among them was deleted. */
export function noteThreadsPresent(present: ReadonlySet<string>): void {
  for (const ask of useAsks.getState().asks.values()) {
    if (ask.group === undefined || isAskSettled(ask.status)) continue;
    const gone = Object.keys(ask.group).filter((id) => !present.has(id) && !(ask.group![id] === 'done' || ask.group![id] === 'stopped'));
    if (gone.length === 0) continue;
    updateGroup(ask, { ...ask.group, ...Object.fromEntries(gone.map((id) => [id, memberStatusOf(undefined, ask.group![id]!)])) });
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
