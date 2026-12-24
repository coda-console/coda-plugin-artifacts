// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 接线要读、要调的那几项（入口 main.ts 挂外框时交来）。 */
import type { Mode } from '../document.tsx';

export interface Watched<S> { state(): S; subscribe(watcher: (state: S) => void): () => void }

export interface DocEditor {
  modes: Watched<{ mode: Mode; modes: readonly { id: Mode; label: string }[] }> & { set(mode: Mode): void };
  history: Watched<{ available: boolean; open: boolean }> & { toggle(open?: boolean): void };
  comments: Watched<{ available: boolean; open: boolean; count: number; hidden: boolean }> & { toggle(open?: boolean): void; hide(hidden: boolean): void };
  steps: Watched<{ undo: boolean; redo: boolean }> & { undo(): void; redo(): void };
}
