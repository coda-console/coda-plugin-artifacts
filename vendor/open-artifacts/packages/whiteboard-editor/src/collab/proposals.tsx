// 已修改（Coda Artifacts）：新增文件。助手给的可调方案在批注卡片里的面板：那一行小字、控件接到 proposal-panel.ts。见 vendor/open-artifacts/CHANGES.md。
/**
 * The panel of an adjustable proposal, in the card of the comment thread it
 * hangs on. What it does to the board is in `proposal-panel.ts`.
 */

import { useEffect } from 'react';
import type { CommentThread, Proposal, ProposalControl } from '@openartifactsai/runtime';
import { TunePanel } from '@openartifactsai/editor-kit/react';
import { blockColorHex, inkColorHex, NOTE_COLORS, type Box } from '@openartifactsai/whiteboard-core';
import { measureUnseen } from '../elements/measure-unseen.tsx';
import { redo, undo } from '../services/commands.ts';
import { undoKeyCommand } from '../services/keyboard.ts';
import { maybeSession } from '../services/session.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { defaultsOf, enabled, giveRoomBack, NOTES, open, panelOf, sameJson, setMeasureUnseen, setOpen, setPanelNode, shownOf, TYPING_MS, useProposals, type PanelState } from './proposal-panel.ts';

setMeasureUnseen(measureUnseen);

/* ------------------------------------------------------------------------ */
/* Words                                                                    */
/* ------------------------------------------------------------------------ */

const leaning = (ends: readonly [string, string], part: number): string => (part < 0.45 ? `偏${ends[0]}` : part > 0.55 ? `偏${ends[1]}` : '居中');

/** What a control stands at, in a few words. */
function wordsOf(control: ProposalControl, value: unknown): string {
  switch (control.kind) {
    case 'slider':
      return `${control.label} ${control.ends ? leaning(control.ends, (Number(value) - control.min) / (control.max - control.min)) : Math.round(Number(value) * 1000) / 1000}`;
    case 'pad': {
      const { x, y } = value as { x: number; y: number };
      return `${control.label} ${leaning(control.x.ends, x)}、${leaning(control.y.ends, y)}`;
    }
    case 'choice':
      return control.options.find((option) => option.value === value)?.label ?? '';
    case 'toggle':
      return `${control.label}${value ? '开' : '关'}`;
    case 'color':
      return control.swatches.find((swatch) => swatch.value === value)?.label ?? '';
    case 'seed':
      return '';
    default:
      return `${control.label} ${String(value)}`;
  }
}

function noteOf(proposal: Proposal, panel: PanelState, version: number | undefined, content: unknown): { text: string; tone?: 'plain' | 'problem' } | null {
  if (panel.problem) return { text: panel.problem, tone: 'problem' };
  if (panel.unsure > 0) return { text: NOTES.unsure };
  const locked = panel.skipped > 0 ? `有 ${panel.skipped} 个锁着的没动` : '';
  if (panel.news) return { text: [panel.news, locked].filter(Boolean).join('；') };
  if (locked) return { text: locked };
  if (!panel.last || panel.dirty) return null;
  const { inputs } = panel.last;
  // Nothing in it: it was adopted, but at what is not on record any more.
  const words = Object.keys(inputs).length === 0 ? '' : proposal.controls.filter((control) => enabled(proposal, control.id, { ...defaultsOf(proposal), ...inputs })).map((control) => wordsOf(control, inputs[control.id] ?? control.value)).filter(Boolean).slice(0, 3).join('，');
  const stands = panel.standsOn === undefined ? version === panel.last.version : panel.standsOn === content;
  return { text: [stands ? '已采纳' : '上次采纳', words].filter(Boolean).join(' · ') };
}

const isColor = (value: string): boolean => /^#[0-9a-f]{3,8}$/i.test(value);

/** A swatch's color: the board's own names, or a hex color. */
function paint(value: string): string {
  if (isColor(value)) return value;
  return (NOTE_COLORS as readonly string[]).includes(value) ? blockColorHex(value) : inkColorHex(value);
}

/* ------------------------------------------------------------------------ */
/* In the card                                                              */
/* ------------------------------------------------------------------------ */

/** Opens its proposal's effect while it is on screen. */
function ProposalPanel({ proposal }: { proposal: Proposal }) {
  const panel = useProposals((state) => state.panels[proposal.id]) ?? panelOf(proposal);
  const version = useProposals((state) => state.version);
  const content = useBoard((state) => state.board.content);
  const canEdit = maybeSession()?.canEdit ?? false;
  /** How long the view waits before it follows a control: dragged ones say when they are let go, the rest come in ones or in a row. */
  const pauseOf = (id: string): number => (['choice', 'toggle', 'color', 'seed'].includes(proposal.controls.find((control) => control.id === id)?.kind ?? '') ? 0 : TYPING_MS);
  useEffect(() => {
    setOpen(proposal);
    return () => {
      if (open?.proposal.id !== proposal.id) return;
      setOpen(null);
      // Another panel may be coming in its place: only then is the card really gone.
      setTimeout(() => {
        if (!open) giveRoomBack();
      });
    };
  }, [proposal.id]);
  const standing = panel.adopted ?? {};
  const atRest = proposal.controls.every((control) => sameJson(panel.inputs[control.id], standing[control.id] ?? control.value));
  return (
    <TunePanel
      title={proposal.title}
      controls={proposal.controls}
      inputs={panel.inputs}
      presets={proposal.presets}
      note={noteOf(proposal, panel, version, content)}
      readOnly={!canEdit}
      busy={panel.busy}
      isEnabled={(id) => enabled(proposal, id, panel.inputs)}
      canAdopt={panel.ready && !panel.busy}
      canReset={panel.dirty || !atRest}
      paint={paint}
      onInput={(id, value) => open?.set({ ...panelOf(proposal).inputs, [id]: value }, pauseOf(id))}
      onHold={(on) => open?.hold(on)}
      rootRef={(node) => {
        if (node) setPanelNode(node);
      }}
      onPreset={(inputs) => open?.set({ ...panelOf(proposal).inputs, ...inputs })}
      onAdopt={() => void open?.adopt()}
      onReset={() => open?.reset()}
      onKeyDown={(event) => {
        // The board's own undo, as anywhere else on the board: an adoption is one step of it.
        const command = undoKeyCommand(event);
        if (!command) return;
        event.preventDefault();
        (command === 'undo' ? undo : redo)();
      }}
    />
  );
}

/** The panel of a thread's card, under the agent's message it came with. */
export function useProposalPanels(thread: CommentThread) {
  const proposal = useProposals((state) => shownOf(state, thread.id));
  if (!proposal) return [];
  // The message written closest in time: the proposal and what the agent said about it are saved together.
  const at = Date.parse(proposal.at);
  const near = thread.messages
    .filter((message) => message.author.kind === 'agent')
    .reduce<CommentThread['messages'][number] | null>((best, message) => (best && Math.abs(Date.parse(best.at) - at) <= Math.abs(Date.parse(message.at) - at) ? best : message), null);
  return [{ key: proposal.id, after: near?.id ?? null, node: <ProposalPanel proposal={proposal} /> }];
}

/** Screen pixels a card beside things takes, with the room around it. */
const CARD_ROOM = 380;

/** What the open thread's panel changes (see `CommentsAdapter.usePanelArea`): as far as it reaches where that fits beside the card. */
export function useProposalArea(threadId: string | null): Box | null | 'pending' | undefined {
  return useProposals((state) => {
    const proposal = shownOf(state, threadId);
    if (!proposal) return undefined;
    if (!(proposal.id in state.areas)) return 'pending';
    const areas = state.areas[proposal.id]!;
    const { camera, width } = useCamera.getState();
    return areas && (areas.reach.w * camera.zoom + CARD_ROOM <= width ? areas.reach : areas.now);
  });
}
