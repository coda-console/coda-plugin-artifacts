// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 左上那一块的数据来自宿主的 `file` 能力（{ get, subscribe }）。能力是异步要来的，要到之前是空的（外框不画左上）。 */
import type { FileFacts, Watched } from './index.ts';

export function fileFacts(mayEdit?: Watched<boolean>): Watched<FileFacts> & { stop(): void } {
  let host: FileFacts = { name: '', path: '', recent: [], open: () => {}, browse: () => {} };
  // 只能看是编辑器知道的事，宿主不知道；写在出事那一句的位置。宿主有话要说时听宿主的。
  const facts = (): FileFacts => (mayEdit?.get() === false && !host.problem ? { ...host, problem: { text: '只能看' } } : host);
  let value = facts();
  const watchers = new Set<(next: FileFacts) => void>();
  const tell = (): void => {
    value = facts();
    for (const watcher of [...watchers]) watcher(value);
  };
  let stopped = false;
  let off: (() => void) | undefined;
  const offEdit = mayEdit?.subscribe(tell);
  const runtime = (window as unknown as { openartifacts?: { use(name: string): Promise<unknown> } }).openartifacts;
  void runtime?.use('file').then((found) => {
    const capability = found as Watched<FileFacts> | null;
    if (!capability || stopped) return;
    const follow = (next: FileFacts): void => {
      host = next;
      tell();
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
      offEdit?.();
    },
  };
}

/** 是不是 iPhone 的摆法：看宿主说的平台，不看宽度；没有宿主说（单独打开页面）时看是不是手指。 */
export function touchLayout(): boolean {
  const platform = (window as unknown as { coda?: { platform?: string } }).coda?.platform;
  return platform ? platform === 'ios' : window.matchMedia('(hover: none) and (pointer: coarse)').matches;
}
