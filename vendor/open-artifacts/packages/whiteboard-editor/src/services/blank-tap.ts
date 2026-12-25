// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 画布上点了一下没有元素的地方。只有画布的按下处理知道点到的是什么，它在这里报；外框的接线听着（iPhone 上藏着的四角靠它出来）。
 */

const listeners = new Set<() => void>();
let away = (): boolean => false;

export function blankTapped(): void {
  for (const listener of listeners) listener();
}

/** iPhone 上四角现在是不是藏着。藏着的时候，分区里面的空白也当空处：这一下只叫回四角。 */
export const cornersAway = (): boolean => away();

export function onBlankTap(listener: () => void, hidden: () => boolean): () => void {
  listeners.add(listener);
  away = hidden;
  return () => {
    listeners.delete(listener);
    // 换文件时新的一页先挂上、旧的后收：只清自己登记的那一个。
    if (away === hidden) away = () => false;
  };
}
