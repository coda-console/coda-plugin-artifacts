// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 文档的面板那一半（`tune.tsx`）交给界面外框那一路（`chrome/tune.tsx`）的东西。外框先挂，文件后开：
 * 这里记着现在开着的那一份，换了就告诉等着的人。
 */
import type { TuneDockSource } from '@openartifactsai/editor-kit/react';

export interface TuneDesk {
  source: TuneDockSource;
  /** 弹成小窗时它盖着正文的哪一块（页面坐标）；`null`：没盖。 */
  cover(cover: (() => DOMRect | null) | null): void;
  /** 面板说的那段字不在眼前就带到眼前（下一帧量，那一块让位以后）。 */
  reveal(id: string): void;
  /** 「调整」开着没有：收起时正文回到打开前看的地方（`visit.ts`）。 */
  visit(open: boolean): void;
  /** 打开某一块面板的办法：图钉上点的。 */
  opener(open: (id: string) => void): void;
}

let desk: TuneDesk | null = null;
const watchers = new Set<(desk: TuneDesk | null) => void>();
const tell = (): void => {
  for (const watcher of [...watchers]) watcher(desk);
};

/** 文件开了：摆上来。回答撤走它。 */
export function offerDesk(next: TuneDesk): () => void {
  desk = next;
  tell();
  return () => {
    if (desk !== next) return;
    desk = null;
    tell();
  };
}

/** 现在那一份，和以后每次换的。 */
export function watchDesk(watcher: (desk: TuneDesk | null) => void): () => void {
  watchers.add(watcher);
  watcher(desk);
  return () => watchers.delete(watcher);
}
