// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 参数文件的面板那一半交给界面外框的「调整」那一块（chrome/tune.tsx）：面板的状态和采纳在 panels.ts，这里把它们配成外框要的样子。
 * 外框先挂，文件后开：这里记着现在开着的那一份，换了就告诉等着的人（和文档的 tune-desk.ts 一样）。
 */
import { WHOLE_ARTIFACT, type CommentsController } from '@openartifactsai/editor-kit';
import type { DockPanel, DockSource } from '@openartifactsai/editor-kit/tune';
import type { CommentThread, CommentsCapability, PanelShelf, ProposalsCapability } from '@openartifactsai/runtime';
import { keysOf } from './anchors.ts';
import type { TunePanels } from './panels.ts';

export interface OfferedPanels {
  /** 打开「调整」，停在这一块。 */
  show(id: string): void;
  stop(): void;
}

export interface TuneDesk {
  source: DockSource;
  /** 打开某一块的办法，外框接上时给。 */
  opener(open: (id: string) => void): void;
}

export interface PanelsHost {
  host: ProposalsCapability;
  panels: TunePanels;
  capability: CommentsCapability;
  comments: CommentsController<string>;
  shelf(): PanelShelf | null;
  /** 选中的参数。 */
  picked(): readonly string[];
  content(): unknown;
  watch(listener: () => void): () => void;
  leaveVersion(): void;
  rectOf(name: string): DOMRect | null;
  /** 不知道采纳写进去没有时说什么。 */
  unsure: string;
}

let desk: TuneDesk | null = null;
const watchers = new Set<(desk: TuneDesk | null) => void>();
const put = (next: TuneDesk | null): void => {
  desk = next;
  for (const watcher of [...watchers]) watcher(next);
};

/** 现在那一份，和以后每次换的。 */
export function watchDesk(watcher: (desk: TuneDesk | null) => void): () => void {
  watchers.add(watcher);
  watcher(desk);
  return () => watchers.delete(watcher);
}

export function offerPanels({ host, panels, capability, comments, shelf, picked, content, watch, leaveVersion, rectOf, unsure }: PanelsHost): OfferedPanels {
  const changed = new Set<() => void>();
  const tell = (): void => {
    for (const listener of [...changed]) listener();
  };
  const threads = (): readonly CommentThread[] => comments.store.getState().threads;
  const keysAt = (thread: string): readonly string[] => keysOf(threads().find((one) => one.id === thread)?.anchor ?? shelf()?.panels.find((one) => one.thread === thread)?.anchor ?? '');
  const proposalOf: DockSource['proposal'] = (id) => host.list().find((one) => one.id === id);

  const open = (id: string): DockPanel | null => {
    // 看着旧版本时效果画不出来：先回到现在。
    leaveVersion();
    const panel = panels.open(id);
    if (!panel) return null;
    const stop = panel.subscribe(tell);
    return {
      state: panel.state,
      enabled: (control, inputs) => host.isEnabled(id, control, inputs),
      stands: panel.stands,
      restChanges: panel.restChanges,
      set: (control, value) => panel.set({ [control]: value }),
      preset: panel.set,
      hold: () => {},
      adopt: () => void panel.adopt(),
      reset: panel.reset,
      close() {
        stop();
        panel.close();
      },
    };
  };

  const mine: TuneDesk = {
    source: {
      subscribe(listener) {
        changed.add(listener);
        const stops = [
          host.onChange(listener),
          watch(listener),
          comments.store.subscribe((state, before) => {
            if (state.threads !== before.threads || state.available !== before.available) listener();
          }),
        ];
        return () => {
          changed.delete(listener);
          for (const stop of stops) stop();
        };
      },
      shelf,
      selected() {
        const names = new Set(picked());
        return new Set((shelf()?.panels ?? []).filter((panel) => keysAt(panel.thread).some((name) => names.has(name))).map((panel) => panel.thread));
      },
      proposal: proposalOf,
      threads,
      canEdit: () => true,
      canComment: () => comments.canComment(),
      version: () => host.version(),
      content,
      open,
      see: (id) => void host.see(id),
      redo: (id) => host.askRedo(id),
      forget: panels.forget,
      async wish(words) {
        let thread: CommentThread;
        try {
          thread = await capability.create({ anchor: WHOLE_ARTIFACT, label: comments.labelOf(''), location: {}, text: words, wants: 'panel' });
        } catch {
          return false;
        }
        // 没送到的批注上看得出来，那一行给「再发一次」。
        if (comments.canSendToAgent()) await comments.sendToAgent(thread.id);
        return true;
      },
      resend: (thread) => void comments.sendToAgent(thread),
      goThread(id) {
        const thread = threads().find((one) => one.id === id);
        if (thread) comments.show(thread);
      },
      avoid(id) {
        const box = keysAt(proposalOf(id)?.thread ?? '').map(rectOf).find((one) => one !== null);
        return box ? { x: box.x, y: box.y, w: box.width, h: box.height } : null;
      },
      unsure,
    },
    opener: (next) => void (show = next),
  };
  let show: (id: string) => void = () => {};
  put(mine);
  return {
    show: (id) => show(id),
    stop() {
      if (desk === mine) put(null);
      changed.clear();
    },
  };
}
