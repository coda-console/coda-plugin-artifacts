// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 批注：右上的数、全部批注、「显示批注标记」，和贴着出的线程、留话框。
 */
import type { Block, Chrome } from '@openartifactsai/editor-kit/chrome';
import { hostCommentList, hostNear } from '@openartifactsai/editor-kit/react';
import { setCommentMarksHidden, useComments } from '../collab/comments.ts';
import { usePreferences } from '../state/preferences.ts';

export function connectTalk(chrome: Chrome): () => void {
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
    const { available, listOpen, threads } = useComments.getState();
    const count = threads.filter((thread) => thread.status === 'open' && thread.messages.length > 0).length;
    chrome.assistant({ tune: null, comments: { count } });
    if (available !== offered) {
      offered = available;
      chrome.block('comments', available ? block : null);
    }
    // 列表开没开记在批注这边（旧底栏的菜单、宿主命令、版本面板都改它），那一块跟着。
    const shown = chrome.state.get().block === 'comments';
    if (listOpen && !shown) chrome.open('comments');
    else if (!listOpen && shown) {
      chrome.block('comments', null);
      chrome.block('comments', block);
    }
    const hidden = usePreferences.getState().hideCommentMarks;
    chrome.marks(available ? { on: !hidden, toggle: () => setCommentMarksHidden(!usePreferences.getState().hideCommentMarks) } : null);
  };
  draw();
  let last = chrome.state.get().block;
  const stops = [
    useComments.subscribe((state, before) => {
      if (state.available !== before.available || state.listOpen !== before.listOpen || state.threads !== before.threads) draw();
    }),
    usePreferences.subscribe((state, before) => { if (state.hideCommentMarks !== before.hideCommentMarks) draw(); }),
    // 反过来：那一块开了、关了，记回批注这边。
    chrome.state.subscribe((state) => {
      if (state.block === last) return;
      last = state.block;
      const open = state.block === 'comments';
      if (useComments.getState().listOpen !== open) useComments.getState().setListOpen(open);
    }),
  ];
  return () => {
    for (const stop of stops) stop();
    hostCommentList({ hosted: false, host: null });
    hostNear(null);
  };
}
