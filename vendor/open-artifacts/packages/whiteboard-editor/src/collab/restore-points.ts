// 已修改（Coda Artifacts）：新增文件。白板的「回到这条之前」：做法在 editor-kit 的 collab/restore-points.ts，这里只接上白板的会话和版本面板。见 vendor/open-artifacts/CHANGES.md。
import { toast } from '@openartifactsai/ui';
import type { CommentThread } from '@openartifactsai/runtime';
import { createRestorePoints } from '@openartifactsai/editor-kit';
import { maybeSession } from '../services/session.ts';
import { boardVersions, historyCapability, toggleVersionHistory, useVersionHistory } from '../services/version-history.ts';

const points = createRestorePoints({
  comments: () => maybeSession()?.comments ?? null,
  history: historyCapability,
  useHistoryAvailable: () => useVersionHistory((state) => state.available),
  preview(n) {
    toggleVersionHistory(true);
    return boardVersions.show(n);
  },
  notify: (message) => toast.add(message),
});

/** Forgets what was read (the board was closed). */
export const resetRestorePoints = points.reset;

/** The extra rows of a thread card's ⋯ menu: "回到这条之前" when the agent has written for the thread. */
export const useRestoreItems = (thread: CommentThread, closeCard: () => void) => points.useItems(thread, closeCard);
