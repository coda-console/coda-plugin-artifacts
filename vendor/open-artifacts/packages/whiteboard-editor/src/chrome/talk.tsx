// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 批注：右上的数和眼睛（藏、显批注标记）、全部批注，和贴着出的线程、留话框。
 */
import { agentReplies, latestReplied } from '@openartifactsai/editor-kit';
import type { Block, Chrome } from '@openartifactsai/editor-kit/chrome';
import { hostCommentList, hostNear, hostPicking } from '@openartifactsai/editor-kit/react';
import { boardComments, setCommentMarksHidden, useComments } from '../collab/comments.ts';
import { usePreferences } from '../state/preferences.ts';
import { useSelection } from '../state/selection.ts';
import { connectMany } from '../collab/many.ts';

export function connectTalk(chrome: Chrome): () => void {
  hostCommentList({ hosted: true, host: null });
  hostNear(chrome);
  // 不能批注的板上也能多选，只是没有 `说一句`。
  const hosted = hostPicking({ ...chrome, picking: (bar) => chrome.picking(bar && { ...bar, acts: bar.acts.filter((one) => one.id !== 'pick-say' || boardComments.canComment()) }) }, boardComments);
  const block: Block = {
    tabs: [{ id: 'all', label: '全部批注' }],
    content: (host) => {
      hostCommentList({ hosted: true, host });
      return () => hostCommentList({ hosted: true, host: null });
    },
  };
  let offered = false;
  const latest = (): boolean => {
    const thread = latestReplied(useComments.getState().threads);
    if (!thread || boardComments.isWhole(thread)) return false;
    boardComments.show(thread);
    return true;
  };
  const draw = (): void => {
    const { available, listed, listOpen, threads, showResolved, drafts, draft, open } = useComments.getState();
    const count = threads.filter((thread) => thread.status === 'open' && thread.messages.length > 0).length;
    chrome.assistant({ tune: null, comments: { count, ready: listed, replies: agentReplies(threads), latest } });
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
    // 画布上画着标记（图钉、搁着的草稿；正在写的那一条不算）或者正藏着，才摆眼睛。整块的批注没有标记。
    const marked = threads.some((thread) => thread.messages.length > 0 && (thread.status === 'open' || showResolved) && !boardComments.isWhole(thread))
      || drafts.some((one) => !boardComments.isWholeAnchor(one.anchor) && one.id !== open?.id
        && (boardComments.picks !== null || !(draft !== null && boardComments.draftIndex([one], draft) === 0)));
    chrome.marks(available && (marked || hidden) ? { on: !hidden, toggle: () => setCommentMarksHidden(!usePreferences.getState().hideCommentMarks) } : null);
  };
  draw();
  let last = chrome.state.get().block;
  const stops = [
    hosted.stop,
    connectMany(),
    useSelection.subscribe((state, before) => { if (state.ids !== before.ids) hosted.draw(); }),
    useComments.subscribe((state, before) => {
      if (state.available !== before.available || state.listed !== before.listed || state.listOpen !== before.listOpen || state.threads !== before.threads
        || state.showResolved !== before.showResolved || state.drafts !== before.drafts || state.draft !== before.draft) draw();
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
