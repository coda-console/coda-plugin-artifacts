// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 挂在批注上的面板：画面上的小条、批注的标记都问这里，答的是宿主清单里现在的。 */
import type { ProposalsCapability } from '@openartifactsai/runtime';
import { create } from 'zustand';

export interface Shelf {
  /** 挂在这条批注上、还没采纳的面板。给了 `item`（哪一轮）的，记着是别的轮的不算。 */
  panelOf(thread: string, item?: string): { id: string; kind: 'pick' | 'dials' } | null;
  /** 挂在这条批注上的面板都采纳了。清单还没到手不算。 */
  taken(thread: string): boolean;
  /** 批注的标记上那块面板的名字，没看过的亮着；点了打开它。画的时候调。 */
  usePinPanel(thread: string): { title: string; fresh: boolean; open(): void } | null;
  stop(): void;
}

export function createShelf(proposals: ProposalsCapability | null, openPanel: (id: string) => void): Shelf {
  const read = () => proposals?.shelf() ?? null;
  // 宿主每次都给新的一份，没变的话照旧用原来那份。
  const store = create<{ now: ReturnType<typeof read> }>()(() => ({ now: read() }));
  const stop = proposals?.onChange(() => {
    const now = read();
    if (JSON.stringify(now) !== JSON.stringify(store.getState().now)) store.setState({ now });
  });
  return {
    panelOf(thread, item) {
      const found = read()?.panels.find((one) => one.thread === thread && !one.adopted);
      const given = proposals?.list().find(({ id }) => id === found?.id);
      const [first] = given?.controls ?? [];
      const other = item !== undefined && typeof given?.item === 'string' && given.item !== item;
      return found && !other ? { id: found.id, kind: first?.kind === 'choice' ? 'pick' : 'dials' } : null;
    },
    taken(thread) {
      const mine = read()?.panels.filter((one) => one.thread === thread) ?? [];
      return mine.length > 0 && mine.every((one) => one.adopted);
    },
    usePinPanel(thread) {
      const panel = store((state) => state.now)?.panels.find((one) => one.thread === thread && !one.adopted);
      return panel ? { title: panel.title, fresh: !panel.seen, open: () => openPanel(panel.id) } : null;
    },
    stop: () => stop?.(),
  };
}
