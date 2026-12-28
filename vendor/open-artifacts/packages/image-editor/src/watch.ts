// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 会变的一样东西：现在是什么、变了告诉谁。 */
export interface Watched<S> { get(): S; subscribe(watcher: (state: S) => void): () => void }

/** `set` 只改交来的几项；一项都没变就不告诉。 */
export function watched<S extends object>(first: S): Watched<S> & { set(next: Partial<S>): void } {
  const watchers = new Set<(state: S) => void>();
  let state = first;
  return {
    get: () => state,
    set(next) {
      const now = { ...state, ...next };
      if ((Object.keys(now) as (keyof S)[]).every((key) => Object.is(now[key], state[key]))) return;
      state = now;
      for (const watcher of [...watchers]) watcher(now);
    },
    subscribe(watcher) {
      watchers.add(watcher);
      return () => watchers.delete(watcher);
    },
  };
}
