// 已修改（Coda Artifacts）：新增文件（原在 whiteboard-editor，文档也要用）。批注卡片上的「回到这条之前」：助手为这条批注写过东西时，打开版本面板、预览助手开始写之前的版本。见 vendor/open-artifacts/CHANGES.md。
/**
 * "Back to before this comment" on a thread card, for any editor.
 *
 * The host knows, for each thread the agent has written for, the version just before its latest round of work began
 * (`comments.restorePoints()`). The link shows only for such threads, and only once the card now open has read them:
 * what was read for an earlier round would take the person back to the wrong version. Choosing it opens the version panel on that
 * version, read-only; restoring it is the panel's own, unchanged flow, and the preview says who made the changes after
 * it. A version the host no longer keeps, or cannot read just now, is told in one line.
 */

import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { isArtifactError, type CommentThread, type CommentsCapability, type HistoryCapability } from '@openartifactsai/runtime';
import { createCoalescedReader } from './coalesce.ts';

/** What an editor tells its restore points. */
export interface RestorePointsHost {
  /** The comments of the artifact open now. */
  comments(): CommentsCapability | null;
  /** Its history. */
  history(): HistoryCapability | null;
  /** Whether the version panel can be opened (a hook: read while rendering). */
  useHistoryAvailable(): boolean;
  /** Opens the version panel on version `n`, read-only. */
  preview(n: number): Promise<void> | void;
  notify(message: { title: string; description?: string }): void;
}

export interface RestorePoints {
  /** The extra links of a thread card: "回到这条之前" when the agent has written for the thread. A hook. */
  useItems(thread: CommentThread, closeCard: () => void): readonly { label: string; onSelect(): void }[];
  /** Coda Artifacts: goes to look at version `n`, the one before some work of the agent's. */
  go(n: number): Promise<void>;
  /** Forgets what was read (the artifact was closed). */
  reset(): void;
}

interface RestorePointsState {
  /** The comments capability the points were read from (points of another artifact's session are not shown). */
  owner: CommentsCapability | null;
  /** Thread id → the version before the agent began its latest round of work on it. */
  before: Readonly<Record<string, number>>;
}

const NONE: readonly never[] = [];

export function createRestorePoints(host: RestorePointsHost): RestorePoints {
  const store = create<RestorePointsState>()(() => ({ owner: null, before: {} }));
  const reader = createCoalescedReader();

  /**
   * Reads the restore points from the host, one read at a time per artifact (asked again while one is on its way, it
   * reads once more when that one is done); an unreadable record leaves the rows out.
   */
  const refresh = (): Promise<void> => {
    const comments = host.comments();
    if (!comments?.restorePoints) return Promise.resolve();
    return reader(
      comments,
      () => comments.restorePoints!(),
      (before) => store.setState({ owner: comments, before }),
      () => comments === host.comments(),
    );
  };

  /** The version panel on the version before the agent's work on a comment; when it cannot be opened, one line says why. */
  const goBefore = async (n: number): Promise<void> => {
    const history = host.history();
    if (!history) return;
    try {
      await history.files(n);
    } catch (error) {
      if (history !== host.history()) return;
      // Only "not found" means the version is gone: with the host out of reach it may well still be there.
      host.notify(
        isArtifactError(error, 'not_found')
          ? { title: '找不到这条批注之前的版本', description: '版本里已经找不到它了。' }
          : { title: '暂时读不到这条批注之前的版本', description: '请稍后再试一次。' },
      );
      return;
    }
    if (history === host.history()) await host.preview(n);
  };

  return {
    useItems(thread, closeCard) {
      const before = store((state) => (state.owner !== null && state.owner === host.comments() ? state.before[thread.id] : undefined));
      const available = host.useHistoryAvailable();
      // The card opened, or the thread changed (the agent answered): read again. While the agent has the thread but no
      // restore point is known yet (it may not have written anything yet), the host says when the artifact changed: read then.
      const waiting = before === undefined && thread.agent !== undefined;
      // What this card has read for (the thread as it stood: a new message or round is read again): what the store
      // still holds from before is not shown until then.
      const stands = `${thread.id}:${thread.messages.length}:${thread.agent?.status}`;
      const [read, setRead] = useState<string | null>(null);
      useEffect(() => {
        let alive = true;
        const load = (): void => void refresh().then(() => { if (alive) setRead(stands); });
        load();
        const off = waiting ? host.comments()?.onRestorePointsChange?.(load) : undefined;
        return () => {
          alive = false;
          off?.();
        };
      }, [stands, waiting]);
      if (before === undefined || !available || read !== stands) return NONE;
      return [
        {
          label: '回到这条之前',
          onSelect: () => {
            closeCard();
            void goBefore(before);
          },
        },
      ];
    },
    go: goBefore,
    reset: () => store.setState({ owner: null, before: {} }),
  };
}
