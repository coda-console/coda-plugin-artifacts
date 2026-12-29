// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 文档的可调面板：接缝（`tuning.ts`）的这一半。面板的状态在 `panel.ts`，效果的画法在 `effect.ts`，这里把它们接到正文上，
 * 再整个交给界面外框的「调整」那一块（`tune-desk.ts` → `chrome/tune.tsx`）。取值、算、采纳、再调都不在这里。
 */
import { StateEffect } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { useSyncExternalStore } from 'react';
import { localDrafts, WHOLE_ARTIFACT } from '@openartifactsai/editor-kit';
import type { TuneDockSource } from '@openartifactsai/editor-kit/react';
import type { DockPanel } from '@openartifactsai/editor-kit/tune';
import type { CommentThread, Proposal, ProposalEffectView, ProposalsCapability, TextProposals, TextRange } from '@openartifactsai/runtime';
import { Adopted, Remote, steps } from './changes.ts';
import { createEffectView } from './effect.ts';
import { textPanels, type TextPanel } from './panel.ts';
import { offerDesk } from './tune-desk.ts';
import type { CreatePanels } from './tuning.ts';
import { createVisit } from './visit.ts';


export function createTunePanels(host: ProposalsCapability & { text: TextProposals }, scope: string): CreatePanels {
  return ({ page, view, starts, preview, text, tools, comments, setAside, capability, sheet, resting, borrow, leaveVersion, looking, listed }) => {
    const composing = (): boolean => view.composing || view.compositionStarted;
    const panels = textPanels({ host, binding: text, composing });
    /** 开着的那一块。 */
    let current: TextPanel | null = null;
    /** 面板清单：宿主每问一次给一份新的，这里留着同一份到它变了为止（标记照它画）。 */
    let shelf = host.shelf();
    const shelved = new Set<() => void>();
    const unshelve = host.onChange(() => {
      shelf = host.shelf();
      for (const listener of [...shelved]) listener();
      listed();
    });
    const effect = createEffectView({
      page,
      source: view.dom.parentElement!,
      preview,
      view,
      tools,
      starts,
      reading: () => !preview.hidden,
      box: (range) => sheet().box(range),
      onLeave(at) {
        current?.dismiss();
        if (at === null) return;
        view.dispatch({ selection: { anchor: at } });
        view.focus();
      },
    });
    /** 画上效果的同一刻让批注的标记让开，收起的同一刻放回来。 */
    const draw = (next: ProposalEffectView | null): void => {
      effect.show(next);
      setAside(next !== null, current?.proposal().title);
    };
    const watchers = new Set<() => void>();
    const changed = (): void => {
      for (const watcher of [...watchers]) watcher();
    };
    const proposalOf = (id: string): Proposal | undefined => host.list().find((one) => one.id === id);
    const threads = (): readonly CommentThread[] => comments.store.getState().threads;
    /** 一条批注现在指着哪段字。 */
    const rangeOf = (thread: string): TextRange | null => {
      const anchor = threads().find((one) => one.id === thread)?.anchor ?? shelf?.panels.find((one) => one.thread === thread)?.anchor;
      return anchor ? (tools?.locate(view.state.doc.toString(), anchor) ?? null) : null;
    };

    const frames = (n: number, run: () => void): void => void requestAnimationFrame(() => (n > 1 ? frames(n - 1, run) : run()));
    const visit = createVisit({
      borrow,
      resting,
      size: () => `${sheet().scroller.clientWidth}×${sheet().scroller.clientHeight}`,
      looking,
      later: frames,
    });

    const open = (id: string): DockPanel | null => {
      // 看着旧版本时效果画不出来：先回到现在。
      leaveVersion();
      const panel = panels.open(id, { show: draw, outline: effect.outline });
      if (!panel) return null;
      current = panel;
      const stop = panel.subscribe(changed);
      return {
        state: panel.state,
        enabled: (control, inputs) => host.isEnabled(id, control, inputs),
        stands: panel.stands,
        restChanges: panel.restChanges,
        set: (control, value) => panel.set({ [control]: value }),
        preset: panel.set,
        hold: () => {},
        peek: (inputs) => panel.peek(looking() ? null : inputs),
        name: (control, tap) => panel.name(looking() ? null : control, tap),
        tapped: panel.tapped,
        asides: panel.asides,
        adopt: () => void panel.adopt(),
        reset: panel.reset,
        close() {
          stop();
          if (current !== panel) return;
          current = null;
          panel.close();
          draw(null);
        },
      };
    };

    const source: TuneDockSource = {
      subscribe(watcher) {
        watchers.add(watcher);
        const stops = [
          host.onChange(watcher),
          comments.store.subscribe((state, before) => {
            if (state.threads !== before.threads || state.delivery !== before.delivery || state.available !== before.available || state.recipients?.chosen !== before.recipients?.chosen) watcher();
          }),
        ];
        return () => {
          watchers.delete(watcher);
          for (const stop of stops) stop();
        };
      },
      shelf: () => shelf,
      selected() {
        // 预览里没有自己的光标：编辑框里剩下的那个说明不了什么。
        if (!preview.hidden) return new Set();
        const { from, to } = view.state.selection.main;
        return new Set((shelf?.panels ?? []).filter((panel) => {
          const range = rangeOf(panel.thread);
          return range !== null && range.from <= to && range.to >= from;
        }).map((panel) => panel.thread));
      },
      proposal: proposalOf,
      threads,
      delivery: () => comments.store.getState().delivery,
      canEdit: () => true,
      canComment: () => comments.canComment(),
      version: () => host.version(),
      content: () => text.raw(),
      open,
      see: (id) => void host.see(id),
      redo: (id) => host.askRedo(id),
      recipient: () => comments.store.getState().recipients?.chosen,
      forget: panels.forget,
      wishDraft: localDrafts(`tune:${scope}`),
      wishNumber: localDrafts(`tune-number:${scope}`),
      async wish(words, operation) {
        const whole = comments.wholeArtifact();
        const send = comments.prepareSend();
        let thread: CommentThread;
        try {
          thread = await capability.create({ anchor: WHOLE_ARTIFACT, label: comments.labelOf(whole!), location: {}, text: words, wants: 'panel', operation });
        } catch {
          return false;
        }
        // 没送到的批注上看得出来，那一行给「再发一次」。
        await send?.(thread.id, operation);
        return true;
      },
      resend: (thread) => void comments.sendToAgent(thread),
      goThread(id) {
        const thread = threads().find((one) => one.id === id);
        if (!thread) return;
        visit.drop();
        comments.show(thread);
      },
      avoid(id) {
        const panel = proposalOf(id);
        const range = panel && preview.hidden ? rangeOf(panel.thread) : null;
        if (!range) return null;
        const [from, to] = [view.coordsAtPos(range.from), view.coordsAtPos(range.to)];
        const around = view.contentDOM.getBoundingClientRect();
        return from && to ? { x: around.left, y: from.top, w: around.width, h: to.bottom - from.top } : null;
      },
      unsure: host.text.words.unsure,
      drawn: visit.drawn,
      /** 焦点在面板上时撤销键也退正文的。 */
      onKeyDown(event) {
        if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z') return;
        event.preventDefault();
        if (!composing()) steps[event.shiftKey ? 'redo' : 'undo'](view);
      },
    };

    /** 让打开某一块面板的那个办法（外框接上时给）。 */
    let openPanel: (id: string) => void = () => {};
    /** 面板说的那段字露不出来就滚过去；露着的不动。 */
    const reveal = (id: string): void => {
      visit.bring(id, () => {
        const panel = proposalOf(id);
        const range = panel && rangeOf(panel.thread);
        if (!range) return;
        const now = sheet();
        const [box, around] = [now.box(range), now.scroller.getBoundingClientRect()];
        if (!box || (box.top >= around.top && box.bottom <= around.bottom)) return;
        now.scroller.scrollTop += box.top - around.top - around.height * 0.3;
      });
    };
    const withdraw = offerDesk({
      source,
      cover: (cover) => effect.setCover(cover),
      reveal,
      visit: visit.show,
      opener: (next) => void (openPanel = next),
    });

    // 人打字、别人的改动进来：从正文的更新里认。套别人改动的那一下里同步核心还没记完账，排到它后面。
    view.dispatch({
      effects: StateEffect.appendConfig.of(
        EditorView.updateListener.of((update) => {
          const changes = update.transactions.filter((tr) => tr.docChanged);
          if (changes.some((tr) => tr.annotation(Remote))) queueMicrotask(() => panels.remote());
          if (changes.some((tr) => !tr.annotation(Remote) && !tr.annotation(Adopted))) {
            visit.drop();
            panels.typed();
          }
          if (update.docChanged || update.selectionSet) queueMicrotask(changed);
        }),
      ),
    });
    // 组字结束后编辑器还要收一轮改动，等它说不在组字了再算。
    let composedSoon: ReturnType<typeof setTimeout> | undefined;
    const composed = (): void => {
      clearTimeout(composedSoon);
      composedSoon = setTimeout(() => (composing() ? composed() : panels.composed()), 60);
    };
    view.contentDOM.addEventListener('compositionend', composed);
    // 换了编辑、预览：等滚动停到原处了按现在的样子画。
    const modes = new MutationObserver(() => requestAnimationFrame(() => effect.redraw()));
    modes.observe(preview, { attributes: true, attributeFilter: ['hidden'] });
    // 人在正文上（连同盖着效果的那一层）滚轮、滑手指：之前记的原处作废。批注卡片里头的滚动不算。
    const flicked = (event: Event): void => {
      if (!(event.target as Element).closest?.('[data-md-cards]')) visit.drop();
    };
    for (const type of ['wheel', 'touchmove'] as const) page.addEventListener(type, flicked, { capture: true, passive: true });
    // 在正文上按了一下、用键盘走（方向键、翻页）：位置没变也算人动过，不再替他带。
    const pressed = (event: Event): void => {
      if ((event.target as Element).closest?.('[data-md-cards]')) return;
      if (event.type === 'pointerdown' || /^(?:Arrow|Page|Home|End)/.test((event as KeyboardEvent).key)) visit.pressed();
    };
    for (const type of ['pointerdown', 'keydown'] as const) page.addEventListener(type, pressed, { capture: true, passive: true });

    return {
      openPanel: (id) => openPanel(id),
      usePinPanel(thread) {
        const seen = useSyncExternalStore((listener) => {
          shelved.add(listener);
          return () => shelved.delete(listener);
        }, () => shelf);
        const panel = seen?.panels.find((one) => one.thread === thread && !one.adopted);
        return panel ? { title: panel.title, fresh: !panel.seen, open: () => openPanel(panel.id) } : null;
      },
      panelAt(range) {
        // 没采纳的排在前面，先认它。
        const found = shelf?.panels.find((panel) => {
          const about = rangeOf(panel.thread);
          return about !== null && about.from <= range.to && about.to >= range.from;
        });
        return found ? () => openPanel(found.id) : null;
      },
      collapse() {
        current?.dismiss();
      },
      stop() {
        modes.disconnect();
        for (const type of ['wheel', 'touchmove'] as const) page.removeEventListener(type, flicked, { capture: true });
        for (const type of ['pointerdown', 'keydown'] as const) page.removeEventListener(type, pressed, { capture: true });
        view.contentDOM.removeEventListener('compositionend', composed);
        clearTimeout(composedSoon);
        withdraw();
        unshelve();
        current = null;
        panels.close();
        effect.destroy();
      },
    };
  };
}
