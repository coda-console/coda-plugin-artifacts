// 已修改（Coda Artifacts）：选中条换成界面外框的那一条。没有框在跑的卡片（替身、上次没跑完的）回车不当成在用它。停下的说法、按进去的规矩在 editor-kit 的 frame/。见 vendor/open-artifacts/CHANGES.md。
/**
 * Embeds from outside their view: which embeds are stopped, and what the
 * keyboard can do with one.
 *
 * - Enter on a selected embed that runs *uses* it: its frame gets the
 *   keyboard until Escape inside it comes back to the board
 *   ({@link enterEmbed}).
 * - Enter on an embed stopped for taking the keyboard runs it again
 *   ({@link runEmbedAgain}); so does its view's "Run it again" button.
 * - F2 still edits the HTML.
 *
 * A stop is kept here, by element and HTML, so it outlasts the view (an
 * embed scrolled away and back stays stopped) and ends when the HTML is
 * edited. Each mounted frame registers how to hand it the keyboard
 * ({@link registerEmbedFrame}).
 *
 * No React and no DOM beyond moving focus, so it is unit-tested.
 */

import { create } from 'zustand';
import { type ElementId, type HtmlElement } from '@openartifactsai/whiteboard-core';
import { canRunAgain, type StopReason } from '@openartifactsai/editor-kit/frame';
import { announce } from '../services/announce.ts';
import { useSelection } from '../state/selection.ts';

/** Longest embed title an announcement names before cutting it. */
const ANNOUNCED_TITLE_CHARS = 30;

/** Said when an embed is stopped for taking the keyboard (`title`: its page title, if any). */
export function embedKeyboardStopMessage(title: string | undefined): string {
  const name = title === undefined || title.trim() === '' ? undefined : title.length > ANNOUNCED_TITLE_CHARS ? title.slice(0, ANNOUNCED_TITLE_CHARS) + '…' : title;
  return (name === undefined ? '嵌入内容' : name) + '持续占用键盘，已停止运行。选中后按回车键即可重新运行。';
}

/** Said when a stopped embed runs again. */
export const EMBED_RUNS_AGAIN_MESSAGE = '已重新运行嵌入内容。';

/** A stopped embed: why, and the HTML it was stopped running. */
export interface EmbedStop {
  html: string;
  reason: StopReason;
}

interface EmbedStopsState {
  /** Stopped embeds by element. */
  stops: ReadonlyMap<ElementId, EmbedStop>;
}

/** The stopped embeds. */
export const useEmbedStops = create<EmbedStopsState>()(() => ({ stops: new Map() }));

/** Why the embed `id` running `html` is stopped, if it is (a stop of other HTML no longer counts). */
export function embedStopFor(stops: ReadonlyMap<ElementId, EmbedStop>, id: ElementId, html: string): StopReason | undefined {
  const stop = stops.get(id);
  return stop !== undefined && stop.html === html ? stop.reason : undefined;
}

/** Stops the embed `id` running `html`. */
export function stopEmbed(id: ElementId, html: string, reason: StopReason): void {
  const stops = new Map(useEmbedStops.getState().stops);
  stops.set(id, { html, reason });
  useEmbedStops.setState({ stops });
}

/** Forgets the stop of embed `id`, so it runs again. */
export function clearEmbedStop(id: ElementId): void {
  const current = useEmbedStops.getState().stops;
  if (!current.has(id)) return;
  const stops = new Map(current);
  stops.delete(id);
  useEmbedStops.setState({ stops });
}

/**
 * What an embed is to the keyboard: `'runs'` (Enter uses it), `'off'`
 * (stopped for taking the keyboard; Enter runs it again), or `undefined`
 * (empty, not running here, or stopped for good: Enter edits it like any item).
 */
export function embedKeyState(element: HtmlElement, stops: ReadonlyMap<ElementId, EmbedStop> = useEmbedStops.getState().stops): 'runs' | 'off' | undefined {
  if (element.html.trim() === '') return undefined;
  const reason = embedStopFor(stops, element.id, element.html);
  if (reason === undefined) return frames.has(element.id) ? 'runs' : undefined;
  return canRunAgain(reason) ? 'off' : undefined;
}

/** What Enter does to a selected embed: use it, run it again, or nothing special. */
export function embedEnterAction(element: HtmlElement): 'use' | 'run-again' | undefined {
  const state = embedKeyState(element);
  return state === 'runs' ? 'use' : state === 'off' ? 'run-again' : undefined;
}

/* ------------------------------------------------------------------------ */
/* Frames                                                                   */
/* ------------------------------------------------------------------------ */

/** Hands a mounted embed frame the keyboard (it is selected alone first). */
type UseFrame = () => void;

const frames = new Map<ElementId, UseFrame>();

/** Registers the mounted frame of embed `id`; returns a function that unregisters it. */
export function registerEmbedFrame(id: ElementId, use: UseFrame): () => void {
  frames.set(id, use);
  return () => {
    if (frames.get(id) === use) frames.delete(id);
  };
}

/** Uses embed `id` (Enter on it): selects it alone and hands its frame the keyboard. `false` when it has no frame. */
export function enterEmbed(id: ElementId): boolean {
  const use = frames.get(id);
  if (use === undefined) return false;
  useSelection.getState().select([id]);
  use();
  return true;
}

/** The board's own focus home (its surface). */
export function focusBoardHome(): void {
  if (typeof document === 'undefined') return;
  document.querySelector<HTMLElement>('.wb-surface')?.focus({ preventScroll: true });
}

/** Whether a DOM node is in the selection's bar. */
export function isInSelectionBar(node: EventTarget | null | undefined): boolean {
  if (typeof Element === 'undefined' || !(node instanceof Element)) return false;
  return node.closest('.ca-chrome .cc-pop') !== null;
}

/** Runs a stopped embed again: selects it alone, keeps the keyboard on the board, and says so. */
export function runEmbedAgain(id: ElementId): void {
  useSelection.getState().select([id]);
  clearEmbedStop(id);
  focusBoardHome();
  announce(EMBED_RUNS_AGAIN_MESSAGE);
}
