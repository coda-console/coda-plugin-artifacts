// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 预览里记着的一块。画着的还是原来那个元素就认它；那一处跟过正文改动、原来那个被重画掉了，按正文位置认新画的。
 * 没跟过改动的（改宽时留位置用的那些）照旧只认原来那一个。
 */
import type { ChangeDesc } from '@codemirror/state';

export interface Marked {
  element: Element;
  /** 这一块打头的字在正文的哪儿。 */
  from: number;
}

export interface BlockMark {
  element(): Element | undefined;
  from(): number;
  map(changes: ChangeDesc): void;
}

/** `found` 是记的时候眼前那一块；`blockAt` 回答现在画着的里头哪一块管第几个字。 */
export function blockMark(found: Marked | undefined, blockAt: (at: number) => Marked | undefined): BlockMark {
  let from = found?.from ?? 0;
  let followed = false;
  return {
    element: () => (found?.element.isConnected ? found.element : found && followed ? blockAt(from)?.element : undefined),
    from: () => from,
    map(changes) {
      from = changes.mapPos(Math.min(from, changes.length), 1);
      followed = true;
    },
  };
}
