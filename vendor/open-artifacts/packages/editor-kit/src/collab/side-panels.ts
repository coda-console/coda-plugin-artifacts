// 已修改（Coda Artifacts）：新增文件（原在 whiteboard-editor 的 collab/comments.ts，两个编辑器共用）。见 vendor/open-artifacts/CHANGES.md。
/** How the comment list, the version panel and hidden comment marks get along, for any editor. */

import type { CommentsController } from './comments.ts';

interface Watched<S> {
  getState(): S;
  subscribe(listener: (state: S, previous: S) => void): () => void;
}

/** The comment list and the version panel share the right edge: opening one closes the other. Returns a stop function. */
export function shareRightEdge<A>(comments: CommentsController<A>['store'], versions: Watched<{ open: boolean }>, closeVersions: () => void): () => void {
  const stops = [
    comments.subscribe((state, previous) => {
      if (state.listOpen && !previous.listOpen && versions.getState().open) closeVersions();
    }),
    versions.subscribe((state, previous) => {
      if (state.open && !previous.open && comments.getState().listOpen) comments.getState().setListOpen(false);
    }),
  ];
  return () => stops.forEach((stop) => stop());
}

/**
 * Hidden marks come back when comment mode starts, a comment is begun or a thread is opened: otherwise the person could
 * not find what they just wrote or asked for. Returns a stop function.
 */
export function showMarksForComments<A>(comments: CommentsController<A>['store'], hidden: () => boolean, show: () => void): () => void {
  return comments.subscribe((state, previous) => {
    const opened = state.active !== null && state.active !== previous.active;
    const started = (state.on && !previous.on) || (state.draft !== null && previous.draft === null) || opened;
    if (started && hidden()) show();
  });
}
