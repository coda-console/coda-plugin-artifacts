// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 参数文件的面板那一半交给界面外框的「调整」那一块（chrome/tune.tsx）：面板的状态和采纳在 panels.ts，这里把它们配成外框要的样子。
 * 外框先挂，文件后开：这里记着现在开着的那一份，换了就告诉等着的人（和文档的 tune-desk.ts 一样）。
 */
import { localDrafts, WHOLE_ARTIFACT, type CommentsController } from '@openartifactsai/editor-kit';
import type { TuneDockSource } from '@openartifactsai/editor-kit/react';
import type { DockPanel, DockSource } from '@openartifactsai/editor-kit/tune';
import type { CommentThread, CommentsCapability, PanelShelf, ProposalsCapability } from '@openartifactsai/runtime';
import { keysOf } from './anchors.ts';
import type { TunePanels } from './panels.ts';

export interface OfferedPanels {
  /** 打开「调整」，停在这一块（不给就停在它自己挑的那一块）。 */
  show(id?: string): void;
  stop(): void;
}

export interface TuneDesk {
  source: TuneDockSource;
  /** 打开某一块的办法，外框接上时给。 */
  opener(open: (id?: string) => void): void;
}

export interface PanelsHost {
  /** 这一页存草稿用的键。 */
  scope: string;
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
  /** 焦点在面板里时按的键：批注层不往外放，这里转给这一页。 */
  key(event: KeyboardEvent): void;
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

/** 打开一块面板，配成外框要的样子；已经不在了是 `null`。`changed`：它的取值、说的话变了。浮窗也用这一份。 */
export function dockPanel(host: ProposalsCapability, panels: TunePanels, id: string, changed: () => void): DockPanel | null {
  const panel = panels.open(id);
  if (!panel) return null;
  const stop = panel.subscribe(changed);
  return {
    state: panel.state,
    enabled: (control, inputs) => host.isEnabled(id, control, inputs),
    stands: panel.stands,
    restChanges: panel.restChanges,
    asides: panel.asides,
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
}

export function offerPanels({ scope, host, panels, capability, comments, shelf, picked, content, watch, leaveVersion, rectOf, unsure, key }: PanelsHost): OfferedPanels {
  const changed = new Set<() => void>();
  const tell = (): void => {
    for (const listener of [...changed]) listener();
  };
  const threads = (): readonly CommentThread[] => comments.store.getState().threads;
  /** 以前交在行上的面板归哪几个参数；挂整份的是空的。 */
  const keysAt = (thread: string | undefined): readonly string[] => keysOf(threads().find((one) => one.id === thread));
  const proposalOf: DockSource['proposal'] = (id) => host.list().find((one) => one.id === id);

  const open = (id: string): DockPanel | null => {
    // 看着旧版本时效果画不出来：先回到现在。
    leaveVersion();
    return dockPanel(host, panels, id, tell);
  };

  const mine: TuneDesk = {
    source: {
      subscribe(listener) {
        changed.add(listener);
        const stops = [
          host.onChange(listener),
          watch(listener),
          comments.store.subscribe((state, before) => {
            if (state.threads !== before.threads || state.delivery !== before.delivery || state.available !== before.available || state.recipients?.chosen !== before.recipients?.chosen) listener();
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
      delivery: () => comments.store.getState().delivery,
      canEdit: () => true,
      canComment: () => comments.canComment(),
      version: () => host.version(),
      content,
      open,
      see: (id) => void host.see(id),
      redo: (id) => host.askRedo(id),
      recipient: () => comments.store.getState().recipients?.chosen,
      forget: panels.forget,
      wishDraft: localDrafts(`tune:${scope}`),
      async wish(words) {
        // 发给按下去那时选着的会话。
        const send = comments.prepareSend();
        let thread: CommentThread;
        try {
          thread = await capability.create({ anchor: WHOLE_ARTIFACT, label: comments.labelOf(''), location: {}, text: words, wants: 'panel' });
        } catch {
          return false;
        }
        // 没送到的批注上看得出来，那一行给「再发一次」。
        await send?.(thread.id);
        return true;
      },
      resend: (thread) => void comments.sendToAgent(thread),
      goThread(id) {
        const thread = threads().find((one) => one.id === id);
        if (thread) comments.show(thread);
      },
      avoid(id) {
        const box = keysAt(proposalOf(id)?.thread).map(rectOf).find((one) => one !== null);
        return box ? { x: box.x, y: box.y, w: box.width, h: box.height } : null;
      },
      unsure,
      onKeyDown: (event) => void (event.key !== 'Escape' && key(event.nativeEvent)),
    },
    opener: (next) => void (show = next),
  };
  let show: (id?: string) => void = () => {};
  put(mine);
  return {
    show: (id) => show(id),
    stop() {
      if (desk === mine) put(null);
      changed.clear();
    },
  };
}
