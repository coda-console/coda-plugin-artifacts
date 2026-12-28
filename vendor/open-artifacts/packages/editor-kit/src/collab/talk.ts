// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * What the comment views show, worked out from the controller's state: the count at the top right, the line under a
 * message saying when the agent will see it, the rows of "all comments", and whom a comment goes to. Pure.
 */

import type { CommentDelivery, CommentThread, Recipients } from '@openartifactsai/runtime';

const shown = (thread: CommentThread): boolean => thread.messages.length > 0;

/** What a hand-over came to, as the person reads it: it was set to work at once, or word was left. */
export const HANDED = '交给它了';
export const LEFT = '它下一轮会读到';
/** While the hand-over is on its way, on the page that asked for it. */
export const HANDING = '正在交给它…';
export const handedWords = (started: boolean): string => (started ? HANDED : LEFT);

/** The number beside 批注: threads still open. */
export function commentCount(threads: readonly CommentThread[]): number {
  return threads.filter((thread) => shown(thread) && thread.status === 'open').length;
}

/**
 * The threads "全部发给助手" would take: what the host says is still to hand over when it says (`ready`), else the
 * controller's own rule (`canSend`).
 */
export function unsentThreads(threads: readonly CommentThread[], ready: readonly string[] | null, canSend: (thread: CommentThread) => boolean): CommentThread[] {
  return threads.filter((thread) => shown(thread) && thread.status === 'open' && (ready === null ? canSend(thread) : ready.includes(thread.id)));
}

/** The line under a thread's last message from a person, and what can be done about it. */
export interface ThreadLine {
  text: string;
  /** `send`: written down, not handed over yet; `retry`: handed over and did not arrive. */
  action?: 'send' | 'retry';
}

export interface LineFacts {
  /** This page is handing it over right now. */
  handing?: boolean;
  /** The thread is among {@link unsentThreads}. */
  unsent: boolean;
  /** The host's word on the last hand-over. */
  delivery?: CommentDelivery;
  /** There is an agent to hand it to. */
  sendable: boolean;
  /** Said while it waits, when the host gives no word of its own. */
  queued: string;
  /** Said when the agent wrote a reply that is still a draft. */
  drafted: string;
}

/**
 * Where a thread stands, from the person's side; `null` when there is nothing to say (resolved, or the agent had the
 * last word).
 */
export function threadLine(thread: CommentThread, { handing, unsent, delivery, sendable, queued, drafted }: LineFacts): ThreadLine | null {
  if (thread.status !== 'open' || thread.messages.at(-1)?.author.kind !== 'person') return null;
  if (handing || delivery?.handing) return { text: HANDING };
  if (delivery && !delivery.ok) return { text: delivery.text, ...(sendable ? { action: 'retry' as const } : {}) };
  if (unsent) return sendable ? { text: '先记下了，还没发给助手', action: 'send' } : null;
  const status = thread.agent?.status;
  if (status !== 'pending' && status !== 'delivered') return null;
  if (thread.agent?.drafted) return { text: drafted };
  const how = thread.agent?.how;
  return { text: delivery?.text ?? (how ? handedWords(how === 'start') : queued) };
}

/** Which row of "all comments" shows the thread's last message. */
export interface ListRow {
  thread: CommentThread;
  /** What it is about. */
  where: string;
  /** The last thing said. */
  text: string;
  /** Written down and not handed over yet. */
  unsent: boolean;
  /** The agent said something last. */
  answered: boolean;
  /** Coda Artifacts: where it is ends in the words it is about, so it takes its own line (`wrapsTitle`). */
  wrap?: boolean;
  /** Coda Artifacts: the sentence that ends `where` (原文已改动): the row takes two lines and shows it whole. */
  remark?: string;
}

export interface ListFacts {
  unsent: readonly CommentThread[];
  /** What a thread on the whole artifact is about. */
  whole: string;
  isWhole(thread: CommentThread): boolean;
  /** A short remark after what it is about (原文已改动). */
  note?(thread: CommentThread): string | null;
  /** Coda Artifacts: whether a thread's row gives where it is a line of its own. */
  wraps?(thread: CommentThread): boolean;
  /** Coda Artifacts: a thread's title as it is drawn, in place of its stored label. */
  title?(thread: CommentThread): string;
}

const flat = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** The list: open threads newest first, and the resolved ones (newest first too) to be shown under them. */
export function listRows(threads: readonly CommentThread[], { unsent, whole, isWhole, note, wraps, title }: ListFacts): { open: ListRow[]; resolved: ListRow[] } {
  const waiting = new Set(unsent.map((thread) => thread.id));
  const rows = threads
    .filter(shown)
    .sort((a, b) => b.messages[0]!.at.localeCompare(a.messages[0]!.at))
    .map((thread): ListRow => {
      const last = thread.messages.at(-1)!;
      const remark = note?.(thread);
      return {
        thread,
        where: `${isWhole(thread) ? whole : (title?.(thread) ?? thread.label)}${remark ? ` · ${remark}` : ''}`,
        text: flat(last.text),
        unsent: waiting.has(thread.id),
        answered: last.author.kind === 'agent',
        ...(wraps?.(thread) ? { wrap: true } : {}),
        ...(remark ? { remark } : {}),
      };
    });
  return { open: rows.filter((row) => row.thread.status === 'open'), resolved: rows.filter((row) => row.thread.status !== 'open') };
}

/** "发给 …" under the composer: whom the next hand-over goes to. */
export function sendingTo(recipients: Recipients | null): string {
  const chosen = recipients?.options.find((one) => one.id === recipients.chosen);
  return `发给 ${chosen?.label ?? '本会话'}`;
}

/** The radio row of "发给", and why it offers only this session when the list could not be had. */
export function recipientRows(recipients: Recipients | null): { options: { id: string; label: string; chosen: boolean }[]; reason: string | null } {
  if (!recipients) return { options: [], reason: null };
  return {
    options: recipients.options.map((one) => ({ id: one.id, label: one.label, chosen: one.id === recipients.chosen })),
    reason: recipients.listed === false ? `别的会话没列出来：${recipients.reason ?? '原因不明'}` : null,
  };
}
