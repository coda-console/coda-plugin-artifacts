// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 「调整」：右上的数和点、面板那一块。开哪一块、什么时候开关在 tune/dock.ts，面板的状态和采纳在 panels.ts，这里把内容这一侧交给它。 */
import type { CommentThread, CommentsCapability, ProposalsCapability } from '@openartifactsai/runtime';
import type { Chrome, Rect } from '../chrome/index.ts';
import { connectTuneDock } from '../collab/TuneDock.tsx';
import { localDrafts, type CommentsController } from '../collab/comments.ts';
import { createArrival } from '../tune/arrive.ts';
import type { PanelSource, Panels } from './panels.ts';
import { same } from './same.ts';

/** 手上的事。 */
export interface DialsDesk {
  /** 放下手上的：拨着没交的先落好。 */
  release(): void;
  undo(): void;
  redo(): void;
  /** 看着旧版本。 */
  viewing(): boolean;
  /** 画面换了。 */
  onChange(listener: () => void): () => void;
  /** 选着的换了，叫一声现在选着哪几样。 */
  picked(changed: (ids: readonly string[]) => void): () => void;
}
export interface DialsHost {
  scope: string;
  chrome: Chrome;
  desk: DialsDesk;
  source: PanelSource;
  host: ProposalsCapability;
  capability: CommentsCapability;
  comments: CommentsController<string>;
  /** 开着的那一块怎么算、怎么画：`redraw` 描的换了，`learned` 见 {@link createPanels}。 */
  panels(redraw: () => void, learned: () => void): Panels;
  /** 那条批注说的是哪几样；说整份的是空的。 */
  saidOf(thread: CommentThread): readonly string[];
  /** 两个号说的是不是同一样：同一样有几种写法的才给。不给就是写得一样才算。 */
  sameId?(a: string, b: string): boolean;
  rectOf(id: string): Rect | null;
  /** 内容占的那一块：人在上面动过，就不替人挪了。 */
  content: HTMLElement;
  /** 这几样有在外面的，就挪到眼前。 */
  reveal(ids: readonly string[]): void;
  /** `all`：不只描边，外框里的也再看一遍。 */
  redraw(all: boolean): void;
  /** 回到现在的（看着旧版本时）。 */
  leave(): void;
}
export interface Dials {
  panels: Panels;
  /** 说着这一样的面板，挑还没采纳的那块。 */
  about(id: string): string | null;
  open(id?: string): void;
  stop(): void;
}

export function connectDials({ scope, chrome, desk, source, host, capability, comments, panels: panelsWith, saidOf, sameId = (a, b) => a === b, rectOf, content, reveal, redraw, leave }: DialsHost): Dials {
  const panels = panelsWith(() => redraw(false), () => {
    tell();
    redraw(true);
  });
  const threads = (): readonly CommentThread[] => comments.store.getState().threads;
  const targets = (id: string | undefined): string[] => {
    const thread = threads().find((one) => one.id === id);
    const panel = host.shelf()?.panels.find((one) => one.thread === id);
    return [...new Set([...(thread ? saidOf(thread) : []), ...(panel ? panels.about(panel.id) : [])])];
  };
  const about = (id: string): string | null => {
    const mine = (host.shelf()?.panels ?? []).filter((panel) => targets(panel.thread).some((one) => sameId(one, id)));
    return (mine.find((one) => !one.adopted) ?? mine[0])?.id ?? null;
  };
  let picked: readonly string[] = [];
  const changed = new Set<() => void>();
  const tell = (): void => {
    for (const listener of [...changed]) listener();
  };
  const arrival = createArrival({
    room: () => [content.clientWidth, content.clientHeight, chrome.layout.get().covered.bottom].join(),
    frame: (run) => void requestAnimationFrame(run),
    there: () => !desk.viewing(),
  });
  let shown = '';
  const look = (): void => {
    const id = dock.current();
    arrival.open(id);
    const next = id ? `${id} ${chrome.layout.get().dock}` : '';
    if (next === shown) return;
    shown = next;
    if (id) arrival.bring(() => reveal(targets(host.list().find((one) => one.id === id)?.thread)));
  };
  const dock = connectTuneDock(chrome, {
    subscribe(listener) {
      const stops = [
        host.onChange(listener),
        source.onChange(listener),
        desk.picked((now) => {
          if (same(now, picked)) return;
          picked = now;
          listener();
        }),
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
    selected: () => new Set(picked.length === 0 ? [] : (host.shelf()?.panels ?? []).filter((panel) => targets(panel.thread).some((one) => picked.some((mine) => sameId(one, mine)))).map((panel) => panel.thread)),
    proposal: (id) => host.list().find((one) => one.id === id),
    threads,
    delivery: () => comments.store.getState().delivery,
    canEdit: () => source.ready() && source.readOnly() === null,
    canComment: () => comments.canComment(),
    version: () => host.version(),
    content: () => source.docs(),
    open(id) {
      leave();
      desk.release();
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
    avoid: (id) => targets(host.list().find((one) => one.id === id)?.thread).map(rectOf).find((one) => one !== null) ?? null,
    drawn: (id) => arrival.drawn(id),
    unsure: source.words['unsure'] ?? '',
    onKeyDown(event) {
      if (event.defaultPrevented || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z') return;
      event.preventDefault();
      if (event.shiftKey) desk.redo();
      else desk.undo();
    },
  });
  const stops = [chrome.state.subscribe(look), chrome.layout.subscribe(look), dock.watch(look), desk.onChange(arrival.changed)];
  for (const type of ['pointerdown', 'wheel']) content.addEventListener(type, arrival.act, { passive: true });
  return {
    panels, about,
    open: (id) => dock.open(id),
    stop() {
      for (const stop of stops) stop();
      for (const type of ['pointerdown', 'wheel']) content.removeEventListener(type, arrival.act);
      dock.destroy();
      panels.stop();
    },
  };
}
