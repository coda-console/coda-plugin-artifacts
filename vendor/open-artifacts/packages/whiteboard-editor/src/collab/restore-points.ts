// 已修改（Coda Artifacts）：新增文件。批注卡片「⋯」菜单里的「回到这条之前」：助手为这条批注写过东西时，打开版本面板、预览助手开始写之前的版本。见 vendor/open-artifacts/CHANGES.md。
/**
 * "Back to before this comment" on a thread card's ⋯ menu.
 *
 * The host knows, for each thread the agent has written for, the version just before its latest round of work began
 * (`comments.restorePoints()`). The menu row shows only for such threads. Choosing it opens the version panel on that
 * version, read-only; restoring it (the whole version, or picked elements) is the panel's own, unchanged flow, and the
 * preview says who made the changes after it. A version the host no longer keeps, or cannot read just now, is told in
 * one line.
 */

import { useEffect } from 'react';
import { create } from 'zustand';
import { toast } from '@openartifactsai/ui';
import { isArtifactError, type CommentThread, type CommentsCapability } from '@openartifactsai/runtime';
import { maybeSession } from '../services/session.ts';
import { createCoalescedReader } from './coalesce.ts';
import { historyCapability, previewVersion, toggleVersionHistory, useVersionHistory } from '../services/version-history.ts';

interface RestorePointsState {
  /** The comments capability the points were read from (points of another board's session are not shown). */
  owner: CommentsCapability | null;
  /** Thread id → the version before the agent began its latest round of work on it. */
  before: Readonly<Record<string, number>>;
}

const useRestorePoints = create<RestorePointsState>()(() => ({ owner: null, before: {} }));

const reader = createCoalescedReader();

/**
 * Reads the restore points from the host, one read at a time per board (asked again while one is on its way, it reads
 * once more when that one is done); an unreadable record leaves the rows out.
 */
export function refreshRestorePoints(): Promise<void> {
  const comments = maybeSession()?.comments;
  if (!comments?.restorePoints) return Promise.resolve();
  return reader(
    comments,
    () => comments.restorePoints!(),
    (before) => useRestorePoints.setState({ owner: comments, before }),
    () => comments === maybeSession()?.comments,
  );
}

/** Forgets what was read (the board was closed). */
export function resetRestorePoints(): void {
  useRestorePoints.setState({ owner: null, before: {} });
}

/** The version panel on the version before the agent's work on a comment; when it cannot be opened, one line says why. */
export async function goBeforeComment(n: number): Promise<void> {
  const history = historyCapability();
  if (!history) return;
  try {
    await history.files(n);
  } catch (error) {
    if (history !== historyCapability()) return;
    // Only "not found" means the version is gone: with the host out of reach it may well still be there.
    toast.add(
      isArtifactError(error, 'not_found')
        ? { title: '找不到这条批注之前的版本', description: '它已经不在历史记录里了。' }
        : { title: '暂时读不到这条批注之前的版本', description: '请稍后再试一次。' },
    );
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
  // restore point is known yet (it may not have written anything yet), the host says when the board changed: read then.
  const waiting = before === undefined && thread.agent !== undefined;
  useEffect(() => {
    void refreshRestorePoints();
    if (!waiting) return;
    return maybeSession()?.comments?.onRestorePointsChange?.(() => void refreshRestorePoints());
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
