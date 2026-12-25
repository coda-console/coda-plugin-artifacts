// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 各路互相看见的那一面：每路的 `connect…(chrome, desk)` 只拿它和外框，不去碰别路的文件。说明见 README.md。 */
import type { CommentsController } from '@openartifactsai/editor-kit';
import type { AgentCapability, CommentsCapability, HistoryCapability, LinksCapability, ProposalsCapability, TextCapability } from '@openartifactsai/runtime';
import type { Page } from './page.ts';

export interface Watched<S> { get(): S; subscribe(watcher: (state: S) => void): () => void }

/** 选中的一处。`anchor` 就是说一句时存下来的那个字符串。 */
export interface Picked {
  anchor: string;
  /** 从最初指的那一处往外几圈。 */
  up: number;
  /** 外面还有没有。 */
  more: boolean;
  /** 选中的是几个字。 */
  words?: string;
}

/** 指的状态：点按归我们还是归网页，选中了哪一处。看旧版本、开着面板都不是另一种状态。 */
export interface Pointing extends Watched<{ on: boolean; picked: Picked | null }> {
  point(on: boolean): void;
  /** 放下选中的那一处，还在指。 */
  drop(): void;
}

/** 看旧版本。看着的时候不能指、不留新话；`n` 是第几版，`null` 是在看现在的。 */
export interface Old extends Watched<{ n: number | null }> {
  show(n: number): Promise<void>;
  /** 回到现在的；本来就在看现在的就什么都不做。 */
  now(): void;
}

export interface Desk {
  /** 哪一份文件：记在这台设备上的东西按它分。 */
  scope: string;
  page: Page;
  pointing: Pointing;
  old: Old;
  comments: CommentsController<string>;
  caps: { comments: CommentsCapability | null; history: HistoryCapability | null; proposals: ProposalsCapability | null; text: TextCapability | null; agent: AgentCapability | null; links: LinksCapability | null };
  /** 带人去某一处：在看旧版本就先回到现在的，框里滚过去，亮一下。说不出在哪、滚不过去是 `false`。 */
  goto(anchor: string): Promise<boolean>;
  /** 底边一闪的一句。 */
  notify(message: { title: string; description?: string }): void;
}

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
