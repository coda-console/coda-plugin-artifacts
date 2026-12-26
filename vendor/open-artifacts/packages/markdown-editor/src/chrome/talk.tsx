// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 批注：右上的数和眼睛（藏、显批注标记）、全部批注，和贴着出的线程、留话框。
 */
import type { Block, Chrome } from '@openartifactsai/editor-kit/chrome';
import { hostCommentList, hostNear } from '@openartifactsai/editor-kit/react';
import type { DocEditor } from './editor.ts';

export function connectTalk(chrome: Chrome, { comments }: DocEditor): () => void {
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
  const draw = (): void => {
    const { available, ready, open, count, replies, hidden, marked } = comments.state();
    chrome.assistant({ tune: null, comments: { count, ready, replies, latest: comments.latest } });
    if (available !== offered) {
      offered = available;
      chrome.block('comments', available ? block : null);
    }
    // 列表开没开记在批注这边（版本面板、图钉都会改它），那一块跟着。
    const shown = chrome.state.get().block === 'comments';
    if (open && !shown) chrome.open('comments');
    else if (!open && shown) {
      chrome.block('comments', null);
      chrome.block('comments', block);
    }
    chrome.marks(available && (marked || hidden) ? { on: !hidden, toggle: () => comments.hide(!comments.state().hidden) } : null);
  };
  draw();
  let last = chrome.state.get().block;
  const stops = [
    comments.subscribe(draw),
    // 反过来：那一块开了、关了，记回批注这边。
    chrome.state.subscribe((state) => {
      if (state.block === last) return;
      last = state.block;
      const open = state.block === 'comments';
      if (comments.state().open !== open) comments.toggle(open);
    }),
  ];
  return () => {
    for (const stop of stops) stop();
    hostCommentList({ hosted: false, host: null });
    hostNear(null);
  };
}
