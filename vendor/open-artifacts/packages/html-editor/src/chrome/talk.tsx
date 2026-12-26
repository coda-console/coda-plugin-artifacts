// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 批注：右上的数、眼睛、全部批注，和贴着出的线程、留话框。 */
import { agentReplies, latestReplied } from '@openartifactsai/editor-kit';
import type { Block, Chrome } from '@openartifactsai/editor-kit/chrome';
import { hostCommentList, hostNear } from '@openartifactsai/editor-kit/react';
import type { Remarks } from '../remarks.ts';

/** `chrome` 是批注那一半（halves.ts）。 */
export function connectTalk(chrome: Chrome, remarks: Remarks): () => void {
  const { store } = remarks.comments;
  hostCommentList({ hosted: true, host: null });
  hostNear(chrome);
  const block: Block = {
    tabs: [{ id: 'all', label: '全部批注' }],
    content: (host) => {
      hostCommentList({ hosted: true, host });
      return () => hostCommentList({ hosted: true, host: null });
    },
  };
  let offered = false;
  /** 收着时助手回了话，点「看看」开它那一条。整页的没有气泡可开。 */
  const latest = (): boolean => {
    const thread = latestReplied(store.getState().threads);
    if (!thread || remarks.comments.isWhole(thread)) return false;
    remarks.comments.show(thread);
    return true;
  };
  const draw = (): void => {
    const { available, listed, listOpen, threads } = store.getState();
    const { hidden, marked } = remarks.state.get();
    chrome.assistant({ tune: null, comments: { count: threads.filter((one) => one.status === 'open' && one.messages.length > 0).length, ready: listed, replies: agentReplies(threads), latest } });
    if (available !== offered) {
      offered = available;
      chrome.block('comments', available ? block : null);
    }
    // 列表开没开记在批注这边，那一块跟着。
    const shown = chrome.state.get().block === 'comments';
    if (listOpen && !shown) chrome.open('comments');
    else if (!listOpen && shown) {
      chrome.block('comments', null);
      chrome.block('comments', block);
    }
    chrome.marks(available && marked ? { on: !hidden, toggle: () => remarks.hide(!remarks.state.get().hidden) } : null);
  };
  draw();
  let last = chrome.state.get().block;
  const stops = [
    store.subscribe(draw),
    remarks.state.subscribe(draw),
    remarks.spot.subscribe(() => chrome.moved()),
    // 反过来：那一块开了、关了，记回批注这边。
    chrome.state.subscribe(({ block: now }) => {
      if (now === last) return;
      last = now;
      if (store.getState().listOpen !== (now === 'comments')) store.getState().setListOpen(now === 'comments');
    }),
  ];
  return () => {
    for (const stop of stops) stop();
    hostCommentList({ hosted: false, host: null });
    hostNear(null);
  };
}
