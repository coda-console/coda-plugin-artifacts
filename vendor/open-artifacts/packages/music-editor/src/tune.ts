// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 「调整」：右上的数和点、面板那一块。开哪一块、什么时候开关在 editor-kit 的 tune/dock.ts，面板的状态和采纳在 panels.ts，这里把音乐这一侧交给它。 */
import { localDrafts, type CommentsController } from '@openartifactsai/editor-kit';
import type { Chrome, Rect } from '@openartifactsai/editor-kit/chrome';
import { createArrival } from '@openartifactsai/editor-kit/tune/arrive';
import { connectTuneDock } from '@openartifactsai/editor-kit/react';
import type { CommentThread, CommentsCapability, ProposalsCapability, TracksCapability } from '@openartifactsai/runtime';
import { createPanels } from './panels.ts';

export interface TuneHost {
  scope: string;
  chrome: Chrome;
  tracks: TracksCapability;
  host: ProposalsCapability;
  capability: CommentsCapability;
  comments: CommentsController<string>;
  /** 内容占的那一块：人在上面动过，就不替人挪了。 */
  content: HTMLElement;
  /** 圈着的几处里有没有 `anchor` 说的那一处。 */
  selected(anchor: string): boolean;
  rectOf(anchor: string): Rect | null;
  /** 把 `anchor` 那一处带到眼前。 */
  reveal(anchor: string): void;
  /** 从 `anchor` 那一处前面放起；它就在开头，没有前面可放的，回 `false`。 */
  start(anchor: string): boolean;
  viewing(): boolean;
  /** 回到现在的（看着旧版本时）。 */
  leave(): void;
  undo(): void;
  redo(): void;
}
export interface Tune {
  /** 圈着的变了。 */
  look(): void;
  open(id?: string): void;
  /** 盖着哪一块面板的效果，它叫什么；没有是 `null`。 */
  trying(): string | null;
  stop(): void;
}

export function connectTune({ scope, chrome, tracks, host, capability, comments, content, selected, rectOf, reveal, start, viewing, leave, undo, redo }: TuneHost): Tune {
  const threads = (): readonly CommentThread[] => comments.store.getState().threads;
  const anchorOf = (thread: string | undefined): string => threads().find((one) => one.id === thread)?.anchor ?? '';
  const aboutOf = (id: string): string => anchorOf(host.list().find((one) => one.id === id)?.thread);
  const panels = createPanels({ host, tracks, start: (thread) => viewing() || start(anchorOf(thread)) });
  const changed = new Set<() => void>();
  const tell = (): void => {
    for (const listener of [...changed]) listener();
  };
  const arrival = createArrival({
    room: () => [content.clientWidth, content.clientHeight, chrome.layout.get().covered.bottom].join(),
    frame: (run) => void requestAnimationFrame(run),
    there: () => !viewing(),
  });
  let shown = '';
  const look = (): void => {
    const id = dock.current();
    arrival.open(id);
    const next = id ? `${id} ${chrome.layout.get().dock}` : '';
    if (next === shown) return;
    shown = next;
    if (id) arrival.bring(() => reveal(aboutOf(id)));
  };
  const dock = connectTuneDock(chrome, {
    subscribe(listener) {
      const stops = [
        host.onChange(listener),
        tracks.onChange(listener),
        comments.store.subscribe((state, before) => {
          if (state.threads !== before.threads || state.delivery !== before.delivery || state.available !== before.available || state.recipients?.chosen !== before.recipients?.chosen) listener();
        }),
      ];
      changed.add(listener);
      return () => {
        changed.delete(listener);
        for (const stop of stops) stop();
      };
    },
    shelf: () => host.shelf(),
    selected: () => new Set((host.shelf()?.panels ?? []).filter(({ thread }) => selected(anchorOf(thread))).map(({ thread }) => thread)),
    proposal: (id) => host.list().find((one) => one.id === id),
    threads,
    delivery: () => comments.store.getState().delivery,
    canEdit: () => tracks.ready() && tracks.readOnly() === null,
    canComment: () => comments.canComment(),
    version: () => host.version(),
    content: () => tracks.documents(),
    open(id) {
      leave();
      return panels.open(id, tell);
    },
    see: (id) => void host.see(id),
    redo: (id) => host.askRedo(id),
    recipient: () => comments.store.getState().recipients?.chosen,
    forget: panels.forget,
    wishDraft: localDrafts(`tune:${scope}`),
    async wish(words, operation) {
      const send = comments.prepareSend(); // 发给按下去那时选着的会话
      let thread: CommentThread;
      try {
        thread = await capability.create({ anchor: '', label: comments.labelOf(''), location: {}, text: words, wants: 'panel', operation });
      } catch {
        return false;
      }
      await send?.(thread.id); // 没送到的批注上看得出来，那一行给「再发一次」
      return true;
    },
    resend: (thread) => void comments.sendToAgent(thread),
    goThread(id) {
      const thread = threads().find((one) => one.id === id);
      if (!thread) return;
      arrival.act();
      comments.show(thread);
    },
    avoid: (id) => rectOf(aboutOf(id)),
    drawn: (id) => arrival.drawn(id),
    unsure: String(tracks.words['unsure'] ?? ''),
    onKeyDown(event) {
      if (event.defaultPrevented || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z') return;
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
    },
  });
  const stops = [chrome.state.subscribe(look), chrome.layout.subscribe(look), dock.watch(look), tracks.onChange(arrival.changed)];
  for (const type of ['pointerdown', 'wheel']) content.addEventListener(type, arrival.act, { passive: true });
  return {
    look: tell,
    open: (id) => dock.open(id),
    trying: panels.trying,
    stop() {
      for (const stop of stops) stop();
      for (const type of ['pointerdown', 'wheel']) content.removeEventListener(type, arrival.act);
      dock.destroy();
      panels.stop();
    },
  };
}
