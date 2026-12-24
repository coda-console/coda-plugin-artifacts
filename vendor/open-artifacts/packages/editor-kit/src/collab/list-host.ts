// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 「全部批注」画在哪：界面外框接手以后，列表画进它给的临时的一块里（让位由外框管，图钉和气泡不用再给列表留地方）；
 * 没接手时还是右边那个浮着的面板。
 *
 * 线程和留话框贴在哪也记在这里：外框接手以后交给它摆（`NearCard`），没接手时是画在内容上的气泡。
 */
import { useSyncExternalStore } from 'react';
import type { Chrome } from '../chrome/index.ts';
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

let cards: Chrome | null = null;

/** 线程和留话框交给哪一个外框摆。 */
export function hostNear(chrome: Chrome | null): void {
  cards = chrome;
  for (const watcher of [...watchers]) watcher();
}

export const useNearChrome = (): Chrome | null => useSyncExternalStore(subscribe, () => cards);

/** 外框右边停没停着一块。外框重排了跟着重画。 */
export const useDockedBeside = (chrome: Chrome | null): boolean =>
  useSyncExternalStore(
    (told) => chrome?.layout.subscribe(told) ?? (() => {}),
    () => chrome?.layout.get().dock === 'right',
  );
