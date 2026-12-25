// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 画布上点了一下没有元素的地方。只有画布的按下处理知道点到的是什么，它在这里报；外框的接线听着（iPhone 上藏着的四角靠它出来）。
 */

const listeners = new Set<() => void>();

export function blankTapped(): void {
  for (const listener of listeners) listener();
}

export function onBlankTap(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
