// 已修改（Coda Artifacts）：将白板编辑器文案改为中文。见 vendor/open-artifacts/CHANGES.md。
/**
 * Words for what the agent is doing on the board: the label on a claimed
 * area ("Adding…"), the line a screen reader hears ("The agent is adding on
 * the board"), the whimsical word shown while nothing more specific is
 * known, and the stagger with which new elements from the agent appear.
 *
 * Pure: unit-tested without a DOM.
 */

import type { ElementType } from '@openartifactsai/whiteboard-core';

/** What the agent is doing when it writes an element of a type. */
export function elementActivity(type: ElementType): string | undefined {
  switch (type) {
    case 'text':
    case 'note':
    case 'shape':
      return '书写';
    case 'stroke':
    case 'image':
      return '画草图';
    case 'arrow':
      return '连接';
    case 'container':
      return '分组';
    case 'table':
      return '制作图表';
    case 'html':
      return '搭建';
    default:
      return undefined;
  }
}

/** The line a screen reader hears for an activity: "The agent is adding on the board." */
export function activityAnnouncement(activity: string): string {
  return `助手正在白板上${activity}。`;
}

/** Words shown on a claim while nothing more specific is known. */
export const WORKING_WORDS: readonly string[] = [
  '思考',
  '琢磨',
  '斟酌',
  '尝试',
  '推敲',
  '涂画',
  '构思',
  '酝酿',
  '筹划',
  '思索',
  '创作',
  '整理思路',
  '精简内容',
  '梳理脉络',
];

/** Least time a working word stays before a more specific label replaces it (ms). */
export const WORKING_WORD_MIN_HOLD_MS = 1300;

/** How often the working word changes (ms). */
export const WORKING_WORD_TURN_MS = 8000;

/** A working word other than `previous`, picked with `random` (0 ≤ r < 1). */
export function nextWorkingWord(previous: string | undefined, random: () => number = Math.random): string {
  const choices = WORKING_WORDS.filter((word) => word !== previous);
  return choices[Math.min(choices.length - 1, Math.floor(random() * choices.length))] ?? WORKING_WORDS[0]!;
}

/** Longest delay between two elements appearing (ms). */
export const APPEAR_MAX_STEP_MS = 280;

/** Total time over which a batch of new elements appears (ms). */
export const APPEAR_SPAN_MS = 700;

/** How long one element takes to appear (ms). */
export const APPEAR_DURATION_MS = 500;

/** Most elements of one batch that animate (the rest appear at once). */
export const APPEAR_MAX_ITEMS = 85;

/**
 * Start delays of a batch of `count` new elements, in the order they were
 * written: evenly spread over {@link APPEAR_SPAN_MS}, never more than
 * {@link APPEAR_MAX_STEP_MS} apart. Elements past {@link APPEAR_MAX_ITEMS}
 * get `undefined` (no animation).
 */
export function appearDelays(count: number): Array<number | undefined> {
  const animated = Math.min(count, APPEAR_MAX_ITEMS);
  const step = animated <= 1 ? 0 : Math.min(APPEAR_MAX_STEP_MS, APPEAR_SPAN_MS / (animated - 1));
  return Array.from({ length: Math.max(0, count) }, (_, index) => (index < animated ? Math.round(index * step) : undefined));
}
