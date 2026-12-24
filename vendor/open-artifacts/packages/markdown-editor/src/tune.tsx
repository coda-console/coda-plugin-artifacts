// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 批注气泡里的可调面板：接缝（`tuning.ts`）的这一半。面板的状态在 `panel.ts`，效果的画法在 `effect.ts`，这里把它们接到气泡和正文上。
 * 取值、算、采纳、再调都不在这里。
 */
import { StateEffect } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { CommentThread, Proposal, ProposalEffectView, ProposalsCapability, TextProposals } from '@openartifactsai/runtime';
import { adoptedWords, TunePanel } from '@openartifactsai/editor-kit/react';
import type { PanelState } from '@openartifactsai/editor-kit/proposals';
import { Adopted, Remote, steps } from './changes.ts';
import { createEffectView } from './effect.ts';
import { textPanels, type TextPanel } from './panel.ts';
import type { CreatePanels } from './tuning.ts';

function noteOf(proposal: Proposal, state: PanelState, stands: boolean, enabled: (id: string) => boolean, unsure: string): { text: string; tone?: 'plain' | 'problem' } | null {
  if (state.problem) return { text: state.problem, tone: 'problem' };
  if (state.unsure > 0) return { text: unsure };
  if (state.news) return { text: state.news };
  if (!state.last || state.dirty) return null;
  const { inputs } = state.last;
  // Nothing in it: it was adopted, but at what is not on record any more.
  const words = Object.keys(inputs).length === 0 ? '' : adoptedWords(proposal.controls.filter((control) => enabled(control.id)), inputs);
  return { text: [stands ? '已采纳' : '上次采纳', words].filter(Boolean).join(' · ') };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

type Key = { key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; preventDefault(): void };

function Panel({ panel, onKey }: { panel: TextPanel; onKey(event: Key): void }) {
  const state = useSyncExternalStore(panel.subscribe, panel.state);
  const proposal = panel.proposal();
  const atRest = proposal.controls.every((control) => same(state.inputs[control.id], (state.adopted ?? {})[control.id] ?? control.value));
  return (
    <TunePanel
      title={proposal.title}
      controls={proposal.controls}
      inputs={state.inputs}
      presets={proposal.presets}
      note={noteOf(proposal, state, panel.stands(), panel.isEnabled, panel.unsure)}
      busy={state.busy}
      isEnabled={panel.isEnabled}
      canAdopt={state.ready && !state.busy}
      canReset={state.dirty || !atRest}
      onInput={(id, value) => panel.set({ [id]: value })}
      onPreset={panel.set}
      onAdopt={() => void panel.adopt()}
      onReset={panel.reset}
      onKeyDown={onKey}
    />
  );
}

interface OpenProps {
  id: string;
  open(id: string): { panel: TextPanel | null; close(): void };
  onKey(event: Key): void;
  /** 面板所在的气泡换了位置或大小。 */
  covering(card: Element | null): void;
}

/** 画在屏幕上的时候开着它那一块；离开屏幕就关掉、收起效果。 */
function Open({ id, open, onKey, covering }: OpenProps) {
  const [panel, setPanel] = useState<TextPanel | null>(null);
  const node = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const opened = open(id);
    setPanel(opened.panel);
    return opened.close;
  }, [id, open]);
  // 气泡装进面板以后还会长高（手机上是往上长）：跟着它量，不只认第一次摆好的位置。
  useEffect(() => {
    const card = node.current?.closest('[data-comment-card]');
    if (!card) return;
    const observer = new ResizeObserver(() => covering(card));
    observer.observe(card);
    return () => {
      observer.disconnect();
      covering(null);
    };
  }, [panel, covering]);
  return <div ref={node}>{panel ? <Panel panel={panel} onKey={onKey} /> : null}</div>;
}

const NONE: readonly never[] = [];

export function createTunePanels(host: ProposalsCapability & { text: TextProposals }): CreatePanels {
  const subscribe = (listener: () => void): (() => void) => host.onChange(listener);
  const useList = (): readonly Proposal[] => useSyncExternalStore(subscribe, host.list);

  return ({ page, view, preview, text, tools, setAside }) => {
    const composing = (): boolean => view.composing || view.compositionStarted;
    const panels = textPanels({ host, binding: text, composing });
    /** 开着的那一块。 */
    let current: TextPanel | null = null;
    const effect = createEffectView({
      page,
      source: view.dom.parentElement!,
      preview,
      view,
      tools,
      reading: () => !preview.hidden,
      onLeave(at) {
        current?.dismiss();
        if (at === null) return;
        view.dispatch({ selection: { anchor: at } });
        view.focus();
      },
    });
    const covering = (card: Element | null): void => effect.setCover(card && (() => card.getBoundingClientRect()));
    /** 画上效果的同一刻让批注的标记让开，收起的同一刻放回来。 */
    const draw = (next: ProposalEffectView | null): void => {
      effect.show(next);
      setAside(next !== null);
    };
    const open = (id: string): { panel: TextPanel | null; close(): void } => {
      const panel = panels.open(id, { show: draw });
      current = panel;
      return {
        panel,
        close() {
          if (current !== panel) return;
          current = null;
          panel?.close();
          draw(null);
        },
      };
    };

    // 人打字、别人的改动进来：从正文的更新里认。套别人改动的那一下里同步核心还没记完账，排到它后面。
    view.dispatch({
      effects: StateEffect.appendConfig.of(
        EditorView.updateListener.of((update) => {
          const changes = update.transactions.filter((tr) => tr.docChanged);
          if (changes.some((tr) => tr.annotation(Remote))) queueMicrotask(() => panels.remote());
          if (changes.some((tr) => !tr.annotation(Remote) && !tr.annotation(Adopted))) panels.typed();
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
    /** 焦点在面板上时撤销键也退正文的。 */
    const onKey = (event: Key): void => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z') return;
      event.preventDefault();
      if (!composing()) steps[event.shiftKey ? 'redo' : 'undo'](view);
    };

    return {
      useThreadPanels(thread: CommentThread) {
        const proposal = useList().findLast((one) => one.thread === thread.id);
        if (!proposal) return NONE;
        // 跟在时间上最近的那条助手消息下面：方案和它说的话是一起存的。
        const at = Date.parse(proposal.at);
        const near = thread.messages
          .filter((message) => message.author.kind === 'agent')
          .reduce<CommentThread['messages'][number] | null>((best, message) => (best && Math.abs(Date.parse(best.at) - at) <= Math.abs(Date.parse(message.at) - at) ? best : message), null);
        return [{ key: proposal.id, after: near?.id ?? null, node: <Open id={proposal.id} open={open} onKey={onKey} covering={covering} /> }];
      },
      usePanelArea(thread) {
        const list = useList();
        return thread !== null && list.some((one) => one.thread === thread) ? null : undefined;
      },
      collapse() {
        current?.dismiss();
      },
      stop() {
        modes.disconnect();
        view.contentDOM.removeEventListener('compositionend', composed);
        clearTimeout(composedSoon);
        current = null;
        panels.close();
        effect.destroy();
      },
    };
  };
}
