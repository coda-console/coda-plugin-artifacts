// 已修改（Coda Artifacts）：新增文件。把同步状态（含搁置的改动）交给宿主页面；卸载时清空保存状态。见 vendor/open-artifacts/CHANGES.md。
/**
 * The board's sync state for the page hosting the editor (Coda Artifacts'
 * shell bar): the status, how many documents wait, and which changes are
 * parked (refused and not retried). It goes out as a window event,
 * {@link HOST_SYNC_EVENT}, whenever it changes; the latest is also kept on
 * `window.__openArtifactsSync` for a host that looks later.
 *
 * Parked follows the engine: undoing a refused change (nothing left to
 * write) takes it off the list, so the host's notice goes away with it.
 */

import type { LiveSnapshot } from '@openartifactsai/whiteboard-core';

/** The window event carrying a {@link HostSyncState} as `detail`. */
export const HOST_SYNC_EVENT = 'openartifacts:sync';

/** What the host is told. */
export interface HostSyncState {
  status: LiveSnapshot<unknown>['status'];
  pending: number;
  parked: { path: string; message: string; refused: boolean }[];
}

let last = '';

export function resetHostSync(): void {
  last = '';
  delete (window as { __openArtifactsSync?: HostSyncState }).__openArtifactsSync;
}

/** Tells the host the sync state, when it changed since the last time. */
export function reportHostSync(snapshot: Pick<LiveSnapshot<unknown>, 'status' | 'pending' | 'parked'>): void {
  if (typeof window === 'undefined') return;
  const state: HostSyncState = {
    status: snapshot.status,
    pending: snapshot.pending,
    parked: snapshot.parked.map(({ path, message, refused }) => ({ path, message, refused })),
  };
  const key = JSON.stringify(state);
  if (key === last) return;
  last = key;
  (window as unknown as { __openArtifactsSync?: HostSyncState }).__openArtifactsSync = state;
  window.dispatchEvent(new CustomEvent(HOST_SYNC_EVENT, { detail: state }));
}
