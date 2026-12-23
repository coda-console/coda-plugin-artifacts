// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 左上那一块的数据来自宿主的 `file` 能力（{ get, subscribe }）。能力是异步要来的，要到之前是空的（外框不画左上）。 */
import type { FileFacts, Watched } from './index.ts';

export function fileFacts(): Watched<FileFacts> & { stop(): void } {
  let value: FileFacts = { name: '', path: '', recent: [], open: () => {}, browse: () => {} };
  const watchers = new Set<(next: FileFacts) => void>();
  let stopped = false;
  let off: (() => void) | undefined;
  const runtime = (window as unknown as { openartifacts?: { use(name: string): Promise<unknown> } }).openartifacts;
  void runtime?.use('file').then((found) => {
    const capability = found as Watched<FileFacts> | null;
    if (!capability || stopped) return;
    const follow = (next: FileFacts): void => {
      value = next;
      for (const watcher of [...watchers]) watcher(next);
    };
    off = capability.subscribe(follow);
    follow(capability.get());
  });
  return {
    get: () => value,
    subscribe(watcher) {
      watchers.add(watcher);
      return () => watchers.delete(watcher);
    },
    stop() {
      stopped = true;
      off?.();
    },
  };
}

/** 是不是 iPhone 的摆法：看宿主说的平台，不看宽度；没有宿主说（单独打开页面）时看是不是手指。 */
export function touchLayout(): boolean {
  const platform = (window as unknown as { coda?: { platform?: string } }).coda?.platform;
  return platform ? platform === 'ios' : window.matchMedia('(hover: none) and (pointer: coarse)').matches;
}
