// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 「全部批注」画在哪：界面外框接手以后，列表画进它给的临时的一块里（让位由外框管，图钉和气泡不用再给列表留地方）；
 * 没接手时还是右边那个浮着的面板。
 */
import { useSyncExternalStore } from 'react';
import { setCommentListHosted } from './comment-layout.ts';

export interface CommentListHost { hosted: boolean; host: HTMLElement | null }

let current: CommentListHost = { hosted: false, host: null };
const watchers = new Set<() => void>();

export function hostCommentList(next: CommentListHost): void {
  current = next;
  setCommentListHosted(next.hosted);
  for (const watcher of [...watchers]) watcher();
}

const subscribe = (watcher: () => void): (() => void) => {
  watchers.add(watcher);
  return () => watchers.delete(watcher);
};

export const useCommentListHost = (): CommentListHost => useSyncExternalStore(subscribe, () => current);
