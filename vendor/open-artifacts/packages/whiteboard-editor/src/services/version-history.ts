// 已修改（Coda Artifacts）：「恢复选中元素」改走 history.restore(n, paths)（模块的局部恢复，版本里记上 restoredFrom），不再是本页的一步改动；停止后丢弃在途版本预览并重置面板。恢复时宿主跳过了锁着的元素（skippedLocked）就用一行说明；加「之后还有谁的改动」的摘要（laterChanges）。将白板编辑器文案改为中文。见 vendor/open-artifacts/CHANGES.md。
/**
 * Version history of the board: the host's `history` capability, the
 * panel's open state, a read-only preview of a past version, and restores.
 *
 * The history keeps the board's documents (`db/elements/<id>`,
 * `db/board/meta`, `db/board/inks`); a preview reads a version's documents
 * and decodes them with the board codec, then paints them like an export.
 * Restoring the whole version goes through the host, which writes the
 * documents like any other write (sync merges them in). Restoring the picked
 * elements does too, with only their documents (`restore(n, paths)`), so the
 * host records it as a restore of that version (`restoredFrom`). It is not an
 * undo step of this page; the history keeps the board before it.
 *
 * In a Shell, the Shell draws the history button (the page reports
 * `history: true` and answers `{cmd:'history'}`); outside one, the zoom
 * menu has the entry.
 */

import { toast } from '@openartifactsai/ui';
import { HISTORY_DOC_PREFIX, boardFromHistoryFiles, boardHistoryPaths, elementPath, type Board, type ElementId } from '@openartifactsai/whiteboard-core';
import type { HistoryCapability, HistoryRestoreResult, HistoryVersion } from '@openartifactsai/runtime';
import { create } from 'zustand';
import { maybeSession } from './session.ts';
import { liveBoard } from './sync.ts';
import { readVersionFiles, wireVersionHistory } from '@openartifactsai/editor-kit';
import { onShellCommand, setShellReport } from './shell.ts';

/** A version loaded for preview. */
export interface VersionPreview {
  n: number;
  board: Board;
}

interface VersionHistoryState {
  /** The host keeps a history of this board. */
  available: boolean;
  /** The panel is open. */
  open: boolean;
  /** The version previewed (`null`: the current board). */
  previewing: number | null;
  preview: VersionPreview | null;
  loading: boolean;
  error: string | null;
  /** This viewer may restore (owner or editor). */
  canRestore: boolean;
  /** Elements picked in the preview, to restore on their own. */
  picked: readonly ElementId[];
}

export const useVersionHistory = create<VersionHistoryState>()(() => ({
  available: false,
  open: false,
  previewing: null,
  preview: null,
  loading: false,
  error: null,
  canRestore: false,
  picked: [],
}));

/** How many documents a preview reads at once. */
const READ_WORKERS = 12;

/** Bumped per preview request, so a slow answer never replaces a newer one. */
let request = 0;

/** The history capability, when the host keeps one. */
export function historyCapability(): HistoryCapability | null {
  return maybeSession()?.history ?? null;
}

/** Opens or closes the panel (closing ends a preview). */
export function toggleVersionHistory(open?: boolean): void {
  const state = useVersionHistory.getState();
  if (!state.available) return;
  const next = open ?? !state.open;
  if (next === state.open) return;
  if (next) useVersionHistory.setState({ open: true });
  else {
    request++;
    useVersionHistory.setState({ open: false, previewing: null, preview: null, loading: false, error: null, picked: [] });
  }
}

/** Reads every board document of version `n` and decodes the board. */
export async function readVersionBoard(history: Pick<HistoryCapability, 'files' | 'read'>, n: number): Promise<Board> {
  return boardFromHistoryFiles(await readVersionFiles(history, n, boardHistoryPaths, READ_WORKERS));
}

/** Shows version `n` read-only (`null`: back to the current board). */
export async function previewVersion(n: number | null): Promise<void> {
  const id = ++request;
  const history = historyCapability();
  if (n === null || !history) {
    useVersionHistory.setState({ previewing: null, preview: null, loading: false, error: null, picked: [] });
    return;
  }
  useVersionHistory.setState({ previewing: n, loading: true, error: null, picked: [] });
  try {
    const board = await readVersionBoard(history, n);
    if (id !== request) return;
    useVersionHistory.setState({ preview: { n, board }, loading: false });
  } catch (error) {
    if (id !== request) return;
    useVersionHistory.setState({ preview: null, loading: false, error: error instanceof Error ? error.message : String(error) });
  }
}

/** Picks or unpicks an element of the preview. */
export function togglePicked(id: ElementId): void {
  const { picked } = useVersionHistory.getState();
  useVersionHistory.setState({ picked: picked.includes(id) ? picked.filter((item) => item !== id) : [...picked, id] });
}

/**
 * What a restore says when the host left locked elements alone (`skippedLocked`): one line. Nothing restored because only
 * locked elements differ is said as such, not as "restored". Without `skippedLocked` the caller's own message stands.
 */
export function lockedSkipNote(result: Pick<HistoryRestoreResult, 'version' | 'skippedLocked'>, n: number): { title: string; description?: string } | null {
  const skipped = result.skippedLocked?.length ?? 0;
  if (skipped === 0) return null;
  if (result.version === null) return { title: '没有恢复', description: `版本 ${n} 和现在的差别只剩 ${skipped} 个锁着的元素，它们没有恢复。` };
  return { title: `已恢复版本 ${n}`, description: `有 ${skipped} 个锁着的元素没有恢复。` };
}

/** Restores the whole version through the host. */
export async function restoreVersion(n: number): Promise<void> {
  const history = historyCapability();
  if (!history || !useVersionHistory.getState().canRestore) return;
  try {
    const result = await history.restore(n);
    if (history !== historyCapability()) return;
    toast.add(lockedSkipNote(result, n) ?? { title: result.changed.length ? `已恢复版本 ${n}` : `白板已与版本 ${n} 一致` });
    await previewVersion(null);
  } catch (error) {
    if (history !== historyCapability()) return;
    toast.add({ title: '无法恢复此版本', description: error instanceof Error ? error.message : String(error) });
  }
}

/** The history paths of some elements (`db/elements/<id>`). */
export function elementHistoryPaths(ids: readonly ElementId[]): string[] {
  return ids.map((id) => HISTORY_DOC_PREFIX + elementPath(id));
}

/**
 * Brings the picked elements back as the previewed version had them, through
 * the host (`history.restore(n, paths)`): only their documents are written,
 * and the history records the change as restored from that version. Edits of
 * this page not yet written go out first, so the restore lands after them.
 * Resolves to how many documents changed.
 */
export async function restorePickedElements(): Promise<number> {
  const { preview, picked, canRestore } = useVersionHistory.getState();
  const history = historyCapability();
  if (!history || !preview || picked.length === 0 || !canRestore || !(maybeSession()?.canEdit ?? false)) return 0;
  const n = preview.n;
  try {
    await liveBoard()?.flush();
    if (history !== historyCapability()) return 0;
    const result = await history.restore(n, elementHistoryPaths(picked));
    if (history !== historyCapability()) return 0;
    const count = result.version === null ? 0 : result.changed.length;
    const locked = lockedSkipNote(result, n);
    toast.add(locked && count > 0 ? { title: `已从版本 ${n} 恢复 ${count} 个元素`, description: locked.description } : (locked ?? { title: count > 0 ? `已从版本 ${n} 恢复 ${count} 个元素` : `已与版本 ${n} 一致` }));
    useVersionHistory.setState({ picked: [] });
    return count;
  } catch (error) {
    if (history !== historyCapability()) return 0;
    toast.add({ title: '无法恢复所选元素', description: error instanceof Error ? error.message : String(error) });
    return 0;
  }
}

/**
 * Finds the history, reports it to the Shell and answers its `history`
 * command. Returns a stop function.
 */
export function startVersionHistory(): () => void {
  const history = historyCapability();
  if (!history) return () => {};
  useVersionHistory.setState({ available: true });
  const stop = wireVersionHistory({
    history,
    roleMayRestore: maybeSession()?.canRestore ?? false,
    report: setShellReport,
    onCommand: onShellCommand,
    toggle: () => toggleVersionHistory(),
    setCanRestore: (canRestore) => useVersionHistory.setState({ canRestore }),
  });
  return () => {
    request++;
    stop();
    useVersionHistory.setState(useVersionHistory.getInitialState(), true);
  };
}

/** Who made the changes after the version being previewed, in words: "助手 3 次改动、你 2 次改动"; `null` when there are none. */
export function laterChangesText(versions: readonly Pick<HistoryVersion, 'author'>[]): string | null {
  const counts = new Map<string, number>();
  for (const { author } of versions) {
    // This session's person is "你"; the rest keep the names the host gave them (the agent, other sessions, changes on disk).
    const name = author.id === 'owner' ? '你' : author.name;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  if (counts.size === 0) return null;
  const rank = (name: string): number => (name === '助手' ? 0 : name === '你' ? 1 : 2);
  const parts = [...counts].sort(([a], [b]) => rank(a) - rank(b)).map(([name, count]) => `${name} ${count} 次改动`);
  return `之后还有：${parts.join('、')}`;
}

/**
 * Reads who made the changes after version `n` (everyone's, whatever the panel lists) and sets the preview's line;
 * a later preview or an unreadable list leaves it empty.
 */
export async function loadLaterChanges(n: number): Promise<string | null> {
  const history = historyCapability();
  if (!history?.versionsAfter) return null;
  try {
    return laterChangesText(await history.versionsAfter(n));
  } catch {
    return null;
  }
}
