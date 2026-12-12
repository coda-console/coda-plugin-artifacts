// 已修改（Coda Artifacts）：去掉光标聊天的空白板提示（光标聊天随多人协作裁掉）。将白板编辑器文案改为中文。见 vendor/open-artifacts/CHANGES.md。
/**
 * What the empty board says: one tip about asking the agent, picked at
 * random, and the hints that rotate while the agent fills the board.
 *
 * A tip with a scene (`tip-scenes.ts`) shows for the scene's length plus
 * {@link EMPTY_TIP_AFTER_SCENE_MS}; one without a scene, or with motion
 * reduced, for {@link EMPTY_TIP_SHOWN_MS}. The person's first click or key
 * hides it, except keys that only move focus or are modifiers
 * ({@link dismissesTip}).
 *
 * On a touch screen the keyboard tips give way to "Tap Ask …", and while
 * the agent works only the sharing hint rotates (the others are about a
 * mouse and keyboard).
 *
 * Pure: unit-tested. `EmptyBoard.tsx` draws it.
 */

/** How long a tip stays after its scene ends, ms. */
export const EMPTY_TIP_AFTER_SCENE_MS = 2000;
/** How long a tip without a scene (or with motion reduced) shows, ms. */
export const EMPTY_TIP_SHOWN_MS = 6000;

/** Delay before the first hint while the agent works, ms. */
export const WORKING_HINT_FIRST_DELAY_MS = 3000;
/** Time between hints while the agent works, ms. */
export const WORKING_HINT_INTERVAL_MS = 5000;
/** How long a hint takes to fade out, ms. */
export const WORKING_HINT_OUT_MS = 80;
/** How long a hint takes to fade in, ms. */
export const WORKING_HINT_IN_MS = 120;

/** Hints about using the board with a mouse and keyboard. */
export const WORKING_HINTS_BOARD_BASICS: readonly string[] = [
  '双击白板添加文字。',
  '双击文字即可编辑。',
  '拖动框选多个元素。',
  '按住空格键拖动画布。',
  '从电脑拖入图片。',
];
/** Hints about sharing (true on every device). */
export const WORKING_HINTS_SHARING: readonly string[] = ['改动会实时显示在打开的白板中。'];

/** Keys that leave the tip up: focus moves and modifiers. */
export const NON_DISMISSING_KEY_PATTERN =
  /^(Tab|F6|Shift|Control|Alt|AltGraph|Meta|OS|Hyper|Super|Fn|FnLock|Symbol|SymbolLock|CapsLock|NumLock|ScrollLock|Dead|Process|Unidentified)$/;

/** True when pressing `key` (a `KeyboardEvent.key`) hides the tip. */
export function dismissesTip(key: string): boolean {
  return !NON_DISMISSING_KEY_PATTERN.test(key);
}

/** The animated scenes, one per tip that has one. */
export type TipSceneKey = 'cmdk' | 'drag' | 'prototype' | 'sketch' | 'flowchart' | 'brainstorm' | 'explain' | 'timeline' | 'retro';

/** How long each scene plays, ms. */
export const TIP_SCENE_MS: Readonly<Record<TipSceneKey, number>> = {
  cmdk: 3000,
  drag: 3000,
  prototype: 2800,
  sketch: 2900,
  flowchart: 2800,
  brainstorm: 2700,
  explain: 2900,
  timeline: 2700,
  retro: 3000,
};

/** A tip: `{}` in its words marks where its keys go. */
export interface EmptyTip {
  words: string;
  /** Key caps shown at `{}` (e.g. `['⌘', 'K']`). */
  keys?: readonly string[];
  scene?: TipSceneKey;
}

/** What decides the tips. */
export interface EmptyTipOptions {
  /** A touch screen: tap tips, no keyboard ones. */
  touch: boolean;
  /** The agent's display name. */
  name: string;
  /** An Apple platform (⌘ rather than Ctrl). */
  mac: boolean;
  /** The agent can make embeds (clickable prototypes). */
  embeds: boolean;
}

/** How tips name the agent: its name, or "the agent" for the generic one. */
export function agentWho(name: string): string {
  const trimmed = name.trim();
  return trimmed === '' || /^agent$/i.test(trimmed) ? '助手' : trimmed;
}

/** The name of the tool bar's Ask button. */
export function askButtonName(name: string): string {
  return `Ask ${name.trim() || '助手'}`;
}

/** The ⌘K (Ctrl+K) key caps. */
export function askKeys(mac: boolean): readonly string[] {
  return mac ? ['⌘', 'K'] : ['Ctrl', 'K'];
}

/** The tips that apply now, in a fixed order. */
export function emptyBoardTips(options: EmptyTipOptions): EmptyTip[] {
  const who = agentWho(options.name);
  return [
    ...(options.touch
      ? [{ words: `点按「提问」` }]
      : [
          { words: `按 {} 向${who}提问`, keys: askKeys(options.mac), scene: 'cmdk' as const },
          { words: `在空白处拖动框选后向${who}提问`, scene: 'drag' as const },
        ]),
    ...(options.embeds ? [{ words: `请${who}画一个可点击的原型`, scene: 'prototype' as const }] : []),
    { words: `请${who}画张草图`, scene: 'sketch' },
    { words: `请${who}梳理系统结构`, scene: 'flowchart' },
    { words: `请${who}一起想点子`, scene: 'brainstorm' },
    { words: `请${who}解释一个话题`, scene: 'explain' },
    { words: `请${who}画一条项目时间线`, scene: 'timeline' },
    { words: `请${who}准备一次复盘`, scene: 'retro' },
  ];
}

/** The tip `chance` (0 ≤ chance < 1) picks. */
export function pickTip(tips: readonly EmptyTip[], chance: number): EmptyTip | undefined {
  return tips[Math.min(tips.length - 1, Math.max(0, Math.floor(chance * tips.length)))];
}

/** How long `tip` shows, ms (0 for none: it is over at once). */
export function tipShownMs(tip: EmptyTip | undefined, reducedMotion: boolean): number {
  if (tip === undefined) return 0;
  return tip.scene === undefined || reducedMotion ? EMPTY_TIP_SHOWN_MS : TIP_SCENE_MS[tip.scene] + EMPTY_TIP_AFTER_SCENE_MS;
}

/** The line screen readers hear about getting started. */
export function startedLine(options: Pick<EmptyTipOptions, 'touch' | 'name' | 'mac'>): string {
  return options.touch ? `点按「提问」开始。` : `按 ${options.mac ? '⌘K' : 'Ctrl+K'} 向${agentWho(options.name)}提问。`;
}

/** The hints that rotate while the agent works. */
export function workingHintLines(touch: boolean): readonly string[] {
  return touch ? WORKING_HINTS_SHARING : [...WORKING_HINTS_BOARD_BASICS, ...WORKING_HINTS_SHARING];
}

/** The working line: "The agent is working…" (or the agent's name). */
export function workingLabel(name: string): string {
  const who = agentWho(name);
  return `${who} 正在处理…`;
}
