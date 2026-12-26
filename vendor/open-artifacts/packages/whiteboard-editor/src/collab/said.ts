// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * Which words and cells are tinted: those a comment is on, and find hits.
 * The elements' views read their own share ({@link usePartMarks}).
 */

import { useMemo } from 'react';
import { create } from 'zustand';
import { MAYBE, saidNote, type SaidNote } from '@openartifactsai/editor-kit';
import type { CommentThread, JsonRecord, TextRange, TextTools } from '@openartifactsai/runtime';
import { partCell, partText, type BoardElement } from '@openartifactsai/whiteboard-core';
import { wholeGraphemes, type SaidRange } from '../elements/said-pieces.ts';
import { maybeSession } from '../services/session.ts';
import { useLookingBack } from '../state/looking-back.ts';
import { usePreferences } from '../state/preferences.ts';
import { useShownBoard } from '../state/shown-board.ts';
import { partLabel, quotedWords } from './part-label.ts';
import { useProposals } from './proposal-panel.ts';

/** A section's title, for find (comments are not on titles). */
export const TITLE_PART = 'title';

/** One part of an element: its tinted words, and its cell tinted whole. */
export interface PartMarks {
  ranges: readonly SaidRange[];
  cell?: 'said' | 'open' | undefined;
}

/** An element's parts that have something to tint. */
export type ElementMarks = ReadonlyMap<string, PartMarks>;

export const useSaid = create<{ said: ReadonlyMap<string, ElementMarks>; found: ReadonlyMap<string, ElementMarks> }>()(() => ({
  said: new Map(),
  found: new Map(),
}));

/** What a comment's location says it is about, when that is a part of an element. */
export function saidPlace(location: JsonRecord | undefined): { id: string; part: string; anchor: string | null } | null {
  const ids = location?.['ids'];
  const part = location?.['part'];
  if (typeof part !== 'string' || !Array.isArray(ids) || typeof ids[0] !== 'string') return null;
  const text = location?.['text'];
  return { id: ids[0], part, anchor: typeof text === 'object' && text !== null ? JSON.stringify(text) : null };
}

/**
 * Where each anchor's words were last found, by element, part and anchor, and the text that was in. The anchor says where
 * they are in the module's text: it is taken at its word once; as the text here changes, the stretch slides along.
 */
const placed = new Map<string, { text: string; at: TextRange | null }>();
const MOST_PLACED = 2000;
/** The text here is the one the anchors were told for: each is taken at its word once more. */
export const placeAgain = (): void => placed.clear();

/**
 * Where an anchored stretch is in the part as it stands, on whole graphemes; `null` when its words are gone. The module
 * works that out from what each version changed; until it has said so for what was just typed, the stretch slides along.
 */
export function saidRange(element: BoardElement | undefined, part: string, anchor: string, words: TextTools): { from: number; to: number; text: string } | null {
  const text = partText(element, part);
  if (!element || text === null) return null;
  const key = `${element.id}|${part}|${anchor}`;
  const last = placed.get(key);
  let at = last?.at ?? null;
  if (!last) at = words.here(text, anchor) ?? words.near(text, anchor) ?? words.locate(text, anchor);
  else if (last.text !== text) {
    const slid = at && words.slide(last.text, text, at);
    at = words.near(text, anchor, (slid ?? at)?.from) ?? slid;
  }
  if (last?.text !== text) {
    if (placed.size >= MOST_PLACED) placed.clear();
    placed.set(key, { text, at });
  }
  return at && { ...wholeGraphemes(text, at.from, at.to), text };
}

/**
 * A comment's title as it is drawn: on a part of an element, written from what stands there now. The stored one when
 * the words, the cell or the element are gone, and for every other comment. The stored label is never rewritten.
 */
export function boardTitle(thread: Pick<CommentThread, 'label' | 'location'>, elements: readonly BoardElement[], words: TextTools | null): string {
  const place = saidPlace(thread.location);
  const element = place && elements.find((one) => one.id === place.id);
  if (!place || !element || partText(element, place.part) === null) return thread.label;
  if (place.anchor === null) return partCell(place.part) ? partLabel(element, place.part, null) : thread.label;
  const range = words && saidRange(element, place.part, place.anchor, words);
  return range ? partLabel(element, place.part, range.text.slice(range.from, range.to)) : thread.label;
}

/** {@link boardTitle} for whoever draws titles: follows the board as it is shown. */
export function useBoardTitles(): (thread: CommentThread) => string {
  const elements = useShownBoard((state) => state.board.content.elements);
  return (thread) => boardTitle(thread, elements, maybeSession()?.words ?? null);
}

/** The line a card adds when the words or the cell it was made on are not what stands there now. */
export function useBoardSaidNote(thread: CommentThread): SaidNote | null {
  const elements = useShownBoard((state) => state.board.content.elements);
  const words = maybeSession()?.words;
  const place = saidPlace(thread.location);
  if (!place || !words) return null;
  const element = elements.find((one) => one.id === place.id);
  const text = partText(element, place.part);
  // Its row or column went: the comment is on the table now.
  if (element && text === null && partCell(place.part)) return { before: '原来说的那一格已经删掉了', said: '', after: '' };
  if (place.anchor === null) return null;
  const range = saidRange(element, place.part, place.anchor, words);
  return saidNote(words, place.anchor, range && range.text.slice(range.from, range.to), { title: thread.label, quoted: quotedWords });
}

/** Where the words went was worked out from what changed, not certain: the card says so, as in a document. */
export function useBoardNotes(thread: CommentThread): readonly string[] {
  const elements = useShownBoard((state) => state.board.content.elements);
  const words = maybeSession()?.words;
  const place = saidPlace(thread.location);
  if (!place?.anchor || !words || words.standing(place.anchor) !== 'maybe') return [];
  return saidRange(elements.find((one) => one.id === place.id), place.part, place.anchor, words) ? [MAYBE] : [];
}

/** Keeps the previous map of an element that did not change, so its view is not drawn again. */
function settle(was: ReadonlyMap<string, ElementMarks>, next: Map<string, Map<string, PartMarks>>): ReadonlyMap<string, ElementMarks> {
  let same = was.size === next.size;
  const out = new Map<string, ElementMarks>();
  for (const [id, parts] of next) {
    const old = was.get(id);
    const kept = old !== undefined && JSON.stringify([...old]) === JSON.stringify([...parts]) ? old : parts;
    same &&= kept === old;
    out.set(id, kept);
  }
  return same ? was : out;
}

/** Collects ranges and cells by element and part. */
export function marksBuilder(): {
  range(id: string, part: string, range: SaidRange): void;
  cell(id: string, part: string, kind: 'said' | 'open'): void;
  done(was: ReadonlyMap<string, ElementMarks>): ReadonlyMap<string, ElementMarks>;
} {
  const all = new Map<string, Map<string, { ranges: SaidRange[]; cell?: 'said' | 'open' }>>();
  const at = (id: string, part: string) => {
    let parts = all.get(id);
    if (!parts) all.set(id, (parts = new Map()));
    let marks = parts.get(part);
    if (!marks) parts.set(part, (marks = { ranges: [] }));
    return marks;
  };
  return {
    range: (id, part, range) => void at(id, part).ranges.push(range),
    cell(id, part, kind) {
      const marks = at(id, part);
      if (marks.cell !== 'open') marks.cell = kind;
    },
    done: (was) => settle(was, all),
  };
}

/** The comments state the tint is worked out from. */
export interface SaidComments {
  threads: readonly CommentThread[];
  active: string | null;
  draft: { location?: JsonRecord } | null;
  showResolved: boolean;
}

/** Tints what the comments are about; `false` shows none (marks hidden, an old version, a proposal's effect). */
function paintSaid(comments: SaidComments | false, words: TextTools): void {
  const marks = marksBuilder();
  if (comments) {
    const elements = useShownBoard.getState().board.content.elements;
    const byId = new Map(elements.map((element) => [element.id as string, element]));
    const add = (location: JsonRecord | undefined, open: boolean): void => {
      const place = saidPlace(location);
      if (!place) return;
      const element = byId.get(place.id);
      const kind = open ? 'open' : 'said';
      if (place.anchor === null) {
        if (partCell(place.part) && partText(element, place.part) !== null) marks.cell(place.id, place.part, kind);
        return;
      }
      const range = saidRange(element, place.part, place.anchor, words);
      if (range) marks.range(place.id, place.part, { from: range.from, to: range.to, kind });
    };
    for (const thread of comments.threads) {
      if (thread.messages.length === 0) continue;
      const open = thread.id === comments.active;
      if (thread.status !== 'open' && !comments.showResolved && !open) continue;
      add(thread.location, open);
    }
    if (comments.draft) add(comments.draft.location, true);
  }
  useSaid.setState((state) => {
    const said = marks.done(state.said);
    return said === state.said ? state : { said };
  });
}

/** Whether a proposal's effect is being looked at (as `useTuning`). */
function tuningNow(): boolean {
  const { open, panels } = useProposals.getState();
  return open !== null && (panels[open]?.dirty ?? false);
}

/**
 * Follows everything the tint depends on; returns a function that stops and clears it. `board`: whether the board here
 * is the version the places in the comments are in, and who tells when that may have changed.
 */
export function startSaid(comments: { getState(): SaidComments; subscribe(listener: () => void): () => void }, board: { same(): boolean; subscribe(listener: () => void): () => void }): () => void {
  let stopped = false;
  let words: TextTools | null = null;
  let waiting = false;
  let told: SaidComments['threads'] | null = null; // the threads whose places were last taken from the module
  const paint = (): void => {
    waiting = false;
    if (stopped || !words) return;
    const { threads } = comments.getState();
    // An old version or a proposal's effect is shown: not the text the anchors are about.
    if (useLookingBack.getState().on || tuningNow()) told = null;
    else if (threads !== told && board.same()) {
      told = threads;
      placeAgain();
    }
    const hidden = usePreferences.getState().hideCommentMarks || useLookingBack.getState().on || tuningNow();
    paintSaid(!hidden && comments.getState(), words);
  };
  // Several stores change in one task (the board and the threads that follow it): paint once, after them.
  const soon = (): void => {
    if (waiting) return;
    waiting = true;
    queueMicrotask(paint);
  };
  const stops = [comments.subscribe(soon), useShownBoard.subscribe(soon), usePreferences.subscribe(soon), useLookingBack.subscribe(soon), useProposals.subscribe(soon), board.subscribe(soon)];
  words = maybeSession()?.words ?? null;
  soon();
  return () => {
    stopped = true;
    for (const stop of stops) stop();
    useSaid.setState({ said: new Map() });
  };
}

const NONE: ElementMarks = new Map();

/** What to tint in one element: comments first, find hits over them. */
export function usePartMarks(id: string): ElementMarks {
  const said = useSaid((state) => state.said.get(id));
  const found = useSaid((state) => state.found.get(id));
  return useMemo(() => {
    if (!said || !found) return said ?? found ?? NONE;
    const all = new Map(said);
    for (const [part, marks] of found) {
      const had = all.get(part);
      all.set(part, had ? { ...had, ranges: [...had.ranges, ...marks.ranges] } : marks);
    }
    return all;
  }, [said, found]);
}
