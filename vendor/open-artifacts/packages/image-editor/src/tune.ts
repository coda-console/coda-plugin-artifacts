// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 「调整」：右上的数和点、面板那一块。开哪一块、什么时候开关在 editor-kit 的 tune/dock.ts，面板的状态和采纳在 panels.ts，这里把图片这一侧交给它。 */
import { localDrafts, type CommentsController } from '@openartifactsai/editor-kit';
import type { Chrome, Rect } from '@openartifactsai/editor-kit/chrome';
import { createArrival } from '@openartifactsai/editor-kit/tune/arrive';
import { connectTuneDock } from '@openartifactsai/editor-kit/react';
import type { CommentThread, CommentsCapability, ProposalsCapability } from '@openartifactsai/runtime';
import type { Desk } from './desk.ts';
import { createPanels, type PicturePanels } from './panels.ts';

export interface TuneHost {
  scope: string;
  chrome: Chrome;
  desk: Desk;
  host: ProposalsCapability;
  capability: CommentsCapability;
  comments: CommentsController<string>;
  /** 那条批注说的是哪一层。 */
  layerOf(anchor: string): string | null;
  rectOf(layer: string): Rect | null;
  /** 内容占的那一块：人在上面动过，就不替人挪了。 */
  content: HTMLElement;
  /** 这几层有在外面的，就挪到眼前。 */
  reveal(layers: readonly string[]): void;
  /** `all`：不只描边，外框里的也再看一遍。 */
  redraw(all: boolean): void;
  /** 回到现在的（看着旧版本时）。 */
  leave(): void;
}
export interface Tune {
  panels: PicturePanels;
  /** 说着这一层的面板，挑还没采纳的那块。 */
  about(layer: string): string | null;
  open(id?: string): void;
  stop(): void;
}

export function connectTune({ scope, chrome, desk, host, capability, comments, layerOf, rectOf, content, reveal, redraw, leave }: TuneHost): Tune {
  const { layers } = desk;
  const panels = createPanels(host, desk, () => redraw(false), () => {
    tell();
    redraw(true);
  });
  const threads = (): readonly CommentThread[] => comments.store.getState().threads;
  const targets = (id: string | undefined): string[] => {
    const said = layerOf(threads().find((one) => one.id === id)?.anchor ?? '');
    const panel = host.shelf()?.panels.find((one) => one.thread === id);
    return [...new Set([...(said && said !== 'photo' ? [said] : []), ...(panel ? panels.about(panel.id) : [])])];
  };
  const about = (layer: string): string | null => {
    const mine = (host.shelf()?.panels ?? []).filter((panel) => targets(panel.thread).includes(layer));
    return (mine.find((one) => !one.adopted) ?? mine[0])?.id ?? null;
  };
  let picked: string | null = null;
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
        layers.onChange(listener),
        desk.hand.subscribe(({ picked: now }) => {
          if ((now?.id ?? null) === picked) return;
          picked = now?.id ?? null;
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
    selected: () => new Set(picked === null ? [] : (host.shelf()?.panels ?? []).filter((panel) => targets(panel.thread).includes(picked!)).map((panel) => panel.thread)),
    proposal: (id) => host.list().find((one) => one.id === id),
    threads,
    delivery: () => comments.store.getState().delivery,
    canEdit: () => layers.ready() && layers.readOnly() === null,
    canComment: () => comments.canComment(),
    version: () => host.version(),
    content: () => layers.docs(),
    open(id) {
      leave();
      desk.hold({});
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
    unsure: layers.words['unsure'] ?? '',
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
