// 已修改（Coda Artifacts）：看旧版本改用公用控制器（editor-kit 的 version-viewer），画在画布上，不再另出一张图；怎么读、怎么比、怎么恢复在 services/old-version.ts。这里只留把它接到这个页面；版本面板去掉，列表和底边那一条归界面外框（chrome/versions.ts）。见 vendor/open-artifacts/CHANGES.md。
/**
 * Version history of the board on this page: the controller of looking at
 * old versions ({@link boardVersions}), connected to the running board and
 * the host's `history` capability.
 */

import { toast } from '@openartifactsai/ui';
import type { HistoryCapability } from '@openartifactsai/runtime';
import { cancelBoardGesture } from '../canvas/surface.ts';
import { flushEmbedStates } from '../elements/embed-state.ts';
import { useBoard } from '../state/board.ts';
import { useSelection } from '../state/selection.ts';
import { useTool } from '../state/tool.ts';
import { createBoardVersions, historyFor } from './old-version.ts';
import { maybeSession } from './session.ts';
import { syncForProposals } from './sync.ts';
import { flushTableCell } from './table-edits.ts';

/** Ends typing, a gesture or a crop, and puts what it leaves on the board. */
async function leaveEditing(): Promise<void> {
  const session = maybeSession();
  cancelBoardGesture();
  const selection = useSelection.getState();
  selection.edit(null);
  selection.setCropping(null);
  selection.clear();
  // Not through `pick`: that would end comment mode, and with it a comment being written.
  if (!['select', 'hand'].includes(useTool.getState().tool)) useTool.setState({ tool: 'select', sticky: false });
  // The views write what they still hold as they close.
  await new Promise((resolve) => setTimeout(resolve, 0));
  if (session !== maybeSession()) return;
  flushTableCell();
  flushEmbedStates();
}

/** Looking at old versions of this page's board. */
export const boardVersions = createBoardVersions({
  documents: () => syncForProposals()?.documents() ?? null,
  onChange: (listener) => useBoard.subscribe((state, previous) => {
    if (state.board !== previous.board) listener();
  }),
  leaveEditing,
  settle: async () => (await syncForProposals()?.settle()) ?? false,
  notify: (message) => void toast.add(message),
});

/** The history capability, when the host keeps one. */
export function historyCapability(): HistoryCapability | null {
  return maybeSession()?.history ?? null;
}

/** Finds the history and starts reading its list. Returns a stop function. */
export function startVersionHistory(): () => void {
  const history = historyCapability();
  if (!history) return () => {};
  const session = maybeSession();
  boardVersions.start(historyFor(history, Boolean(session?.canRestore && session.canEdit)));
  return () => boardVersions.stop();
}
