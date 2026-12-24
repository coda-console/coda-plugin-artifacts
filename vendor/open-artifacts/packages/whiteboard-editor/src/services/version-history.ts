// 已修改（Coda Artifacts）：看旧版本改用公用控制器（editor-kit 的 version-viewer），画在画布上，不再另出一张图；怎么读、怎么比、怎么恢复在 services/old-version.ts。这里只留把它接到这个页面，和旧的版本面板开没开着。见 vendor/open-artifacts/CHANGES.md。
/**
 * Version history of the board on this page: the controller of looking at
 * old versions ({@link boardVersions}), connected to the running board and
 * the host's `history` capability, and the panel's open state.
 *
 * In a Shell, the Shell draws the history button (the page reports
 * `history: true` and answers `{cmd:'history'}`).
 */

import { toast } from '@openartifactsai/ui';
import type { HistoryCapability } from '@openartifactsai/runtime';
import { create } from 'zustand';
import { cancelBoardGesture } from '../canvas/surface.ts';
import { flushEmbedStates } from '../elements/HtmlView.tsx';
import { useBoard } from '../state/board.ts';
import { useSelection } from '../state/selection.ts';
import { useTool } from '../state/tool.ts';
import { createBoardVersions, historyFor } from './old-version.ts';
import { maybeSession } from './session.ts';
import { onShellCommand, setShellReport } from './shell.ts';
import { syncForProposals } from './sync.ts';
import { flushTableCell } from './table-edits.ts';

/** Ends typing, a gesture or a crop, and puts what it leaves on the board. */
async function leaveEditing(): Promise<void> {
  cancelBoardGesture();
  const selection = useSelection.getState();
  selection.edit(null);
  selection.setCropping(null);
  selection.clear();
  // Not through `pick`: that would end comment mode, and with it a comment being written.
  if (!['select', 'hand'].includes(useTool.getState().tool)) useTool.setState({ tool: 'select', sticky: false });
  // The views write what they still hold as they close.
  await new Promise((resolve) => setTimeout(resolve, 0));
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

interface VersionHistoryState {
  /** The host keeps a history of this board. */
  available: boolean;
  /** The panel is open. */
  open: boolean;
}

export const useVersionHistory = create<VersionHistoryState>()(() => ({ available: false, open: false }));

/** The history capability, when the host keeps one. */
export function historyCapability(): HistoryCapability | null {
  return maybeSession()?.history ?? null;
}

/** Opens or closes the panel (closing it goes back to the board as it is now). */
export function toggleVersionHistory(open?: boolean): void {
  const state = useVersionHistory.getState();
  if (!state.available) return;
  const next = open ?? !state.open;
  if (next === state.open) return;
  useVersionHistory.setState({ open: next });
  if (!next) boardVersions.now();
}

/** Finds the history, reports it to the Shell and answers its `history` command. Returns a stop function. */
export function startVersionHistory(): () => void {
  const history = historyCapability();
  if (!history) return () => {};
  useVersionHistory.setState({ available: true });
  const session = maybeSession();
  boardVersions.start(historyFor(history, Boolean(session?.canRestore && session.canEdit)));
  setShellReport({ history: true });
  const stop = onShellCommand((command) => {
    if (command.cmd === 'history') toggleVersionHistory();
  });
  return () => {
    stop();
    boardVersions.stop();
    setShellReport({ history: undefined });
    useVersionHistory.setState(useVersionHistory.getInitialState(), true);
  };
}
