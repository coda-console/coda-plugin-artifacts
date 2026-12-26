// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * Which elements to mark as just changed by the agent, and for how long.
 * Pure: no DOM, no stores (`flash.ts` wires and draws it).
 */

import type { DbChangeEvent } from '@openartifactsai/runtime';
import type { Box, ElementId } from '@openartifactsai/whiteboard-core';

/** How long a mark shows, ms (the same in `styles.css`, and as the document's lines). */
export const FLASH_MS = 3200;

/** Changes this close together (ms) show and fade as one. */
export const JOIN_MS = 250;

/** The elements an event says the agent has just written: none when a person or the file did, or when it tells what this page missed. */
export function justWritten({ author, missed, resync, changes }: DbChangeEvent): ElementId[] {
  if (author !== 'agent' || missed || resync) return [];
  return Object.entries(changes).flatMap(([path, data]) => {
    const id = data === null ? undefined : /^elements\/([^/]+)$/.exec(path)?.[1];
    return id === undefined ? [] : [id];
  });
}

/** Elements marked together. */
export interface Round {
  /** When it began to show, ms; it ends {@link FLASH_MS} later. */
  from: number;
  readonly ids: Set<ElementId>;
}

/** The marks showing now. */
export class Rounds {
  private rounds: Round[] = [];

  /** Marks `ids`; one that is marked already starts over. */
  add(ids: Iterable<ElementId>, now: number): void {
    const fresh = [...ids];
    if (fresh.length === 0) return;
    const last = this.rounds.at(-1);
    this.drop(fresh);
    const round: Round = last && now - last.from < JOIN_MS ? last : { from: now, ids: new Set() };
    if (round !== last) this.rounds.push(round);
    for (const id of fresh) round.ids.add(id);
  }

  /** Takes the marks off `ids` for good. */
  drop(ids: Iterable<ElementId>): void {
    for (const id of ids) for (const round of this.rounds) round.ids.delete(id);
  }

  clear(): void {
    this.rounds = [];
  }

  /** What still shows at `now`, oldest first. */
  at(now: number): readonly Round[] {
    this.rounds = this.rounds.filter((round) => round.ids.size > 0 && now - round.from < FLASH_MS);
    return this.rounds;
  }
}

/** How far outside an element its mark runs, and how round its corners are (screen px). */
const OUT = 4;
const ROUND = 8;

const px = (value: number): number => Math.round(value * 10) / 10;

/** One SVG path around the `boxes` (screen px) that show in a view of `width` × `height`. */
export function marksPath(boxes: Iterable<Box>, width: number, height: number): string {
  let path = '';
  for (const box of boxes) {
    const [x, y, w, h] = [box.x - OUT, box.y - OUT, box.w + OUT * 2, box.h + OUT * 2];
    if (x > width || y > height || x + w < 0 || y + h < 0) continue;
    const r = Math.min(ROUND, w / 2, h / 2);
    const [across, down] = [px(w - r * 2), px(h - r * 2)];
    path += `M${px(x + r)} ${px(y)}h${across}a${r} ${r} 0 0 1 ${r} ${r}v${down}a${r} ${r} 0 0 1 ${-r} ${r}h${-across}a${r} ${r} 0 0 1 ${-r} ${-r}v${-down}a${r} ${r} 0 0 1 ${r} ${-r}z`;
  }
  return path;
}
