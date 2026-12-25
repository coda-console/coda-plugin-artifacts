// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 哪样东西有面板可调、怎么打开它的。知道的是「调整」那一路（`tune.tsx`）：接上时 `setPanels`，有没有变了就叫 `panelsChanged()`；
 * 没人接就都没有，选中条最前面那一颗不出。
 */

import type { ElementId } from '@openartifactsai/whiteboard-core';

type Find = (id: ElementId) => (() => void) | null;

let find: Find = () => null;
const watchers = new Set<() => void>();

/** 这样东西有面板就回答怎么打开它。 */
export const panelOf: Find = (id) => find(id);

export function setPanels(next: Find): () => void {
  find = next;
  panelsChanged();
  return () => {
    if (find !== next) return;
    find = () => null;
    panelsChanged();
  };
}

export function panelsChanged(): void {
  for (const watcher of [...watchers]) watcher();
}

export function onPanelsChanged(watcher: () => void): () => void {
  watchers.add(watcher);
  return () => watchers.delete(watcher);
}
