// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 各路互相看见的那一面：每路的 `connect…(chrome, desk)` 只拿它和外框，不去碰别路的文件。说明见 README.md。 */
import type { CommentsController } from '@openartifactsai/editor-kit';
import type { AgentCapability, CommentsCapability, HistoryCapability, LinksCapability, ProposalsCapability, TextCapability } from '@openartifactsai/runtime';
import type { Page, Rect } from './page.ts';

export interface Watched<S> { get(): S; subscribe(watcher: (state: S) => void): () => void }

/** 一次框到、⇧ 点到的。 */
export interface Swept {
  anchors: string[];
  /** 离松手的地方最近的那一处。 */
  last: string;
  /** `new` 换掉手上的；`add` 加上；`toggle` 加上或去掉。 */
  how: 'new' | 'add' | 'toggle';
}

/** 选中的一处。`anchor` 就是说一句时存下来的那个字符串。 */
export interface Picked {
  /** 最初指的那一处是第几次选中的：走圈走出来的还是同一个。 */
  root: number;
  /** 第几次选中：文件变了锚会换，还是这一样的不变。 */
  id: number;
  anchor: string;
  /** 从最初指的那一处往外几圈。 */
  up: number;
  /** 外面还有没有。 */
  more: boolean;
  /** 选中的是几个字。 */
  words?: string;
  /** 那几个字选中的时候在哪，页面坐标。 */
  box?: Rect;
  /** 系统正选着字：这一处是照那几个字来的，走到外面一圈也还是。 */
  system?: true;
}

/** 指的状态：点按归我们还是归网页，选中了哪一处。看旧版本、开着面板都不是另一种状态。 */
export interface Pointing extends Watched<{ on: boolean; /** 现在能不能指：看旧版本、网页没在跑时不能。 */ able: boolean; picked: Picked | null; /** 刚框到的一片、⇧ 点的一样：每次换一份。 */ area?: Swept | null }> {
  point(on: boolean): void;
  /** 放下选中的那一处，还在指。 */
  drop(): void;
  /** 正在多选：框里的指针旁边画加号、减号，拖一律是框选。 */
  many(on: boolean): void;
  /** 点在画着的一圈里时先问 `held`：那一处还在手上就由它去掉，回答 `true`；已经不在了是 `false`，就当点了这一处。 */
  onto(held: (id: string) => boolean): void;
  /** 手上只剩这一处了：和刚点了它一样。 */
  hold(anchor: string): void;
  /** 大一圈（1）、小一圈（-1）。 */
  step(by: 1 | -1): void;
  /** Esc 一下放一样：先放下选中的，再不指了。回答放了没有。 */
  escape(): boolean;
}

/** 看旧版本。看着的时候不能指、不留新话；`n` 是第几版，`null` 是在看现在的。 */
export interface Old extends Watched<{ n: number | null }> {
  show(n: number): Promise<void>;
  /** 回到现在的；本来就在看现在的就什么都不做。 */
  now(): void;
  /** Esc 一下放一样：点中的，在和现在比，最后回到现在的。回答放了没有。 */
  escape(): boolean;
}

/** 「调整」那一路交的：哪一处归哪块面板管，打开它。没交以前贴着选中的条上没有滑杆那一颗，批注里也没有面板的小卡片。 */
export interface PanelSource {
  of(anchor: string): string | null;
  open(id: string): void;
  /** 开着的那块叫什么。 */
  title?(): string | null;
}
export interface Panels extends Watched<{ source: PanelSource | null }> {
  /** 变了再交一次（换一个对象），贴身条照新的画。 */
  offer(source: PanelSource | null): void;
}

export interface Desk {
  /** 哪一份文件：记在这台设备上的东西按它分。 */
  scope: string;
  page: Page;
  pointing: Pointing;
  old: Old;
  comments: CommentsController<string>;
  panels: Panels;
  /** 助手指着的几处（`focus.ts`）。Esc 没有别的可放的了才轮到它：收掉，回答有没有。 */
  pointed: { dismiss(): boolean };
  /** 右上眼睛的开关：`hidden` 是人不想看到标记。只读：开关归批注那一路。 */
  eye: Watched<{ hidden: boolean }>;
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

export function createPanels(): Panels {
  const state = watched<{ source: PanelSource | null }>({ source: null });
  return { get: state.get, subscribe: state.subscribe, offer: (source) => state.set({ source }) };
}
