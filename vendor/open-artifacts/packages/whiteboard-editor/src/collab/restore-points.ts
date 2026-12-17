// 已修改（Coda Artifacts）：新增文件。批注卡片「⋯」菜单里的「回到这条之前」：助手为这条批注写过东西时，打开版本面板、预览助手开始写之前的版本。见 vendor/open-artifacts/CHANGES.md。
/**
 * "Back to before this comment" on a thread card's ⋯ menu.
 *
 * The host knows, for each thread the agent has written for, the version just before its latest round of work began
 * (`comments.restorePoints()`). The menu row shows only for such threads. Choosing it opens the version panel on that
 * version, read-only; restoring it (the whole version, or picked elements) is the panel's own, unchanged flow, and the
 * preview says who made the changes after it. A version the host no longer keeps is told in one line.
 */

import { useEffect } from 'react';
import { create } from 'zustand';
import { toast } from '@openartifactsai/ui';
import type { CommentThread, CommentsCapability } from '@openartifactsai/runtime';
import { maybeSession } from '../services/session.ts';
import { historyCapability, previewVersion, toggleVersionHistory, useVersionHistory } from '../services/version-history.ts';

interface RestorePointsState {
  /** The comments capability the points were read from (points of another board's session are not shown). */
  owner: CommentsCapability | null;
  /** Thread id → the version before the agent began its latest round of work on it. */
  before: Readonly<Record<string, number>>;
}

const useRestorePoints = create<RestorePointsState>()(() => ({ owner: null, before: {} }));

/** How often a card open on a thread the agent has, but has not written for yet, looks again, ms. */
const POLL_MS = 2000;

let loading: Promise<void> | null = null;
let again = false;

/**
 * Reads the restore points from the host, one read at a time (asked again while one is on its way, it reads once more
 * when that one is done); an unreadable record leaves the rows out.
 */
export function refreshRestorePoints(): Promise<void> {
  const comments = maybeSession()?.comments;
  if (!comments?.restorePoints) return Promise.resolve();
  if (loading) {
    again = true;
    return loading;
  }
  loading = (async () => {
    do {
      again = false;
      try {
        const before = await comments.restorePoints!();
        if (comments === maybeSession()?.comments) useRestorePoints.setState({ owner: comments, before });
      } catch {
        // Never rejects in the host; anything else leaves what was read.
      }
    } while (again && comments === maybeSession()?.comments);
    loading = null;
  })();
  return loading;
}

/** Forgets what was read (the board was closed). */
export function resetRestorePoints(): void {
  loading = null;
  again = false;
  useRestorePoints.setState({ owner: null, before: {} });
}

/** The version panel on the version before the agent's work on a comment; a version no longer kept is said in one line. */
export async function goBeforeComment(n: number): Promise<void> {
  const history = historyCapability();
  if (!history) return;
  try {
    await history.files(n);
  } catch {
    if (history === historyCapability()) toast.add({ title: '找不到这条批注之前的版本', description: '它已经不在历史记录里了。' });
    return;
  }
  if (history !== historyCapability()) return;
  toggleVersionHistory(true);
  await previewVersion(n);
}

/** The extra rows of a thread card's ⋯ menu: "回到这条之前" when the agent has written for the thread. */
export function useRestoreItems(thread: CommentThread, closeCard: () => void): readonly { label: string; onSelect(): void }[] {
  const before = useRestorePoints((state) => (state.owner !== null && state.owner === maybeSession()?.comments ? state.before[thread.id] : undefined));
  const available = useVersionHistory((state) => state.available);
  // The card opened, or the thread changed (the agent answered): read again. While the agent has the thread but no
  // restore point is known yet (it may not have written anything yet), read again every few seconds the card stays open.
  const waiting = before === undefined && thread.agent !== undefined;
  useEffect(() => {
    void refreshRestorePoints();
    if (!waiting) return;
    const timer = setInterval(() => void refreshRestorePoints(), POLL_MS);
    return () => clearInterval(timer);
  }, [thread.id, thread.agent?.status, thread.messages.length, waiting]);
  if (before === undefined || !available) return [];
  return [
    {
      label: '回到这条之前',
      onSelect: () => {
        closeCard();
        void goBeforeComment(before);
      },
    },
  ];
}
