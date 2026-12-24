// 已修改（Coda Artifacts）：提示改为中文、写明叫什么；加 stop、「之后还有谁的改动」（原在 whiteboard-editor）；恢复前的 settle 失败就不恢复。见 vendor/open-artifacts/CHANGES.md。
/**
 * Version history for any editor: the `history` capability, the panel's
 * open state, a read-only preview of a past version, and restores (whole,
 * or some files of it).
 *
 * Editor-agnostic: what a preview
 * holds (`P`) and how it is read from a version is the editor's
 * {@link HistoryAdapter}. Restores go through the host, which writes the
 * files the way a page would; the editor's sync merges them in like any
 * other change.
 */

import type { HistoryCapability, HistoryVersion } from '@openartifactsai/runtime';
import { create, type StoreApi, type UseBoundStore } from 'zustand';

/** What an editor tells history. `P` is its loaded preview of one version. */
export interface HistoryAdapter<P> {
  /** Shows a short message (a toast); default: nothing. */
  notify?(message: { title: string; description?: string }): void;
  /** Reads what the editor draws of version `n` (its files through `history.files`/`read`). */
  loadPreview(history: HistoryCapability, n: number): Promise<P>;
  /** What the artifact is called in messages (default 「内容」). */
  noun?: string;
  /**
   * Called before a restore and awaited: hands over edits still on their way,
   * so they don't land on top of the restored version afterwards. When it
   * rejects, nothing is restored and its message says why.
   */
  settle?(): Promise<void>;
}

/** The history store. */
export interface HistoryState<P> {
  available: boolean;
  open: boolean;
  /** The version previewed (`null`: the current files). */
  previewing: number | null;
  preview: P | null;
  loading: boolean;
  error: string | null;
  canRestore: boolean;
  setOpen(open: boolean): void;
}

/** One editor's history. */
export interface HistoryController<P> {
  readonly store: UseBoundStore<StoreApi<HistoryState<P>>>;
  start(capability: HistoryCapability | null): void;
  /** Lets go of the capability and forgets what was shown (the artifact was closed). */
  stop(): void;
  capability(): HistoryCapability | null;
  /** Opens or closes the panel. */
  toggle(open?: boolean): void;
  /** Shows version `n` read-only (`null`: back to the current files). */
  preview(n: number | null): Promise<void>;
  /** The capability's own restore, after the edits still on their way are written ({@link HistoryAdapter.settle}): for the panel, which says how it went itself. */
  restoreAs: HistoryCapability['restore'];
  /** Restores the whole of version `n`. */
  restore(n: number): Promise<void>;
  /** Restores some artifact paths of version `n`; resolves to the paths that changed, or `null` when it failed. */
  restorePaths(n: number, paths: string[], what: string): Promise<string[] | null>;
}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Creates an editor's history. */
export function createHistory<P>(adapter: HistoryAdapter<P>): HistoryController<P> {
  const noun = adapter.noun ?? '内容';
  const notify = (message: { title: string; description?: string }): void => adapter.notify?.(message);
  let capability: HistoryCapability | null = null;
  let request = 0;
  let unfollow: (() => void) | undefined;

  const store = create<HistoryState<P>>()((set) => ({
    available: false,
    open: false,
    previewing: null,
    preview: null,
    loading: false,
    error: null,
    canRestore: false,
    setOpen(open) {
      if (!open) request += 1;
      set(open ? { open } : { open, previewing: null, preview: null, error: null, loading: false });
    },
  }));

  const controller: HistoryController<P> = {
    store,
    start(found) {
      capability = found;
      if (!found) return;
      store.setState({ available: true });
      const refresh = (): void => {
        found.list().then(
          (listing) => {
            if (capability === found) store.setState({ canRestore: listing.canRestore });
          },
          () => undefined,
        );
      };
      refresh();
      unfollow = found.onChange(refresh);
    },
    stop() {
      request += 1;
      unfollow?.();
      unfollow = undefined;
      capability = null;
      store.setState({ available: false, open: false, previewing: null, preview: null, loading: false, error: null, canRestore: false });
    },
    capability: () => capability,
    toggle(open) {
      const state = store.getState();
      if (!state.available) return;
      state.setOpen(open ?? !state.open);
    },
    async preview(n) {
      const id = ++request;
      if (n === null || !capability) {
        store.setState({ previewing: null, preview: null, loading: false, error: null });
        return;
      }
      store.setState({ previewing: n, loading: true, error: null });
      try {
        const preview = await adapter.loadPreview(capability, n);
        if (id === request) store.setState({ preview, loading: false });
      } catch (error) {
        if (id === request) store.setState({ preview: null, loading: false, error: message(error) });
      }
    },
    async restoreAs(n, paths) {
      const cap = capability;
      if (!cap) throw new Error('历史记录已经关掉了');
      await adapter.settle?.();
      return cap.restore(n, paths);
    },
    async restore(n) {
      if (!capability) return;
      try {
        const result = await controller.restoreAs(n);
        notify({ title: result.version !== null && result.changed.length > 0 ? `已恢复版本 ${n}` : `${noun}已与版本 ${n} 一致` });
        await controller.preview(null);
      } catch (error) {
        notify({ title: '无法恢复此版本', description: message(error) });
      }
    },
    async restorePaths(n, paths, what) {
      if (!capability) return null;
      try {
        await adapter.settle?.();
        return (await capability.restore(n, paths)).changed;
      } catch (error) {
        notify({ title: `无法恢复${what}`, description: message(error) });
        return null;
      }
    },
  };
  return controller;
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

/** Reads who made the changes after version `n` and says it (see {@link laterChangesText}); `null` when the host does not tell or cannot now. */
export async function laterChanges(history: HistoryCapability | null, n: number): Promise<string | null> {
  if (!history?.versionsAfter) return null;
  try {
    return laterChangesText(await history.versionsAfter(n));
  } catch {
    return null;
  }
}
