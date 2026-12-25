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

/** New comments on their way to the host. */
const sends = (writing: readonly string[]): number => writing.filter((one) => one === 'new').length;

/**
 * Hidden marks come back when comment mode starts, a comment is begun or sent, or a thread is opened: otherwise the person could
 * not find what they just wrote or asked for. Only what the person does counts, as they do it: a card that opens later on the
 * host's answer leaves marks hidden meanwhile alone, however long that took. Returns a stop function.
 */
export function showMarksForComments<A>(comments: CommentsController<A>['store'], hidden: () => boolean, show: () => void): () => void {
  return comments.subscribe((state, previous) => {
    const opened = state.active !== null && state.active !== previous.active && !state.activeByItself;
    const sending = state.writing !== previous.writing && sends(state.writing) > sends(previous.writing);
    const started = (state.on && !previous.on) || (state.draft !== null && previous.draft === null) || sending || opened;
    if (started && hidden()) show();
  });
}
