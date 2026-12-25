// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 收起的规矩（左上、右上、底边各收各的），不碰界面：谁收着、谁被话叫出来、收起那颗给不给、小条什么颜色、有没有点，
 * 收起那颗什么时候露面。外框只照这里的结果画。
 */
import type { Part, Tucked } from './index.ts';

export const PARTS: readonly Part[] = ['file', 'assistant', 'bar'];

/** 收起或放出一块。没有变化时原样回答。 */
export function tuck(now: Tucked, part: Part, on: boolean): Tucked {
  if (Boolean(now[part]) === on) return now;
  const next: Tucked = { ...now };
  if (on) next[part] = true;
  else delete next[part];
  return next;
}

export interface TuckFacts {
  /** 这一块现在有没有：没有名字、没有那两颗、底下换成了别的条（看旧版本、打字、拿着笔），就没它的事。 */
  present: Record<Part, boolean>;
  tucked: Tucked;
  /** 名字旁有要人办的话。 */
  urgent: boolean;
  /** 名字旁有一直在的话。 */
  standing: boolean;
  /** 底边里有正用着的工具。 */
  busy: boolean;
  /** 右上有人还没看到的新事。 */
  news: boolean;
}

export interface PartView {
  /** 那一块在面上。 */
  shown: boolean;
  /** 给不给「收起」那一格。 */
  handle: boolean;
  /** 边上那一小条：没有，或什么颜色。 */
  strip: 'none' | 'plain' | 'accent' | 'warn';
  dot: boolean;
}

export function tuckView(f: TuckFacts): Record<Part, PartView> {
  const one = (part: Part): PartView => {
    if (!f.present[part]) return { shown: false, handle: false, strip: 'none', dot: false };
    // 要人办的话：收着也自己出来，这时不给「收起」（点了也会立刻又出来）。
    const forced = part === 'file' && f.urgent;
    if (!f.tucked[part] || forced) return { shown: true, handle: !forced, strip: 'none', dot: false };
    const strip = part === 'bar' && f.busy ? 'accent' : part === 'file' && f.standing ? 'warn' : 'plain';
    return { shown: false, handle: false, strip, dot: part === 'assistant' && f.news };
  };
  return { file: one('file'), assistant: one('assistant'), bar: one('bar') };
}

/* ---- 右上收着时有没有新事 ---- */

export interface Counts { comments: number; tune: number }

/** 批注到手以后再等这么久才开始记数：打开文件时数是从 0 一步步长到现在的，那不算新事。 */
export const SETTLE_MS = 1500;

/**
 * 记着的数：放着的时候一直跟着现在的走；收着以后停住。还没到手（`settled` 假）时也跟着走。
 */
export const baseline = (had: Counts | null, now: Counts, tucked: boolean, settled: boolean): Counts => (had && tucked && settled ? had : now);

/** 收着的右上要不要点一个点：有没看过的调整，或数和收起来的时候不一样了。 */
export const newsOf = (base: Counts | null, now: Counts, fresh: boolean): boolean => fresh || (base !== null && (base.comments !== now.comments || base.tune !== now.tune));

/* ---- 「收起」那一格什么时候长出来 ---- */

/** 鼠标在那一块上停这么久才长：只是路过的不动。 */
export const SHOW_AFTER = 200;
/** 离开以后留这么久才收回去。 */
export const HIDE_AFTER = 300;

export interface Reveal {
  /** 鼠标在那一块上。 */
  over: boolean;
  /** 键盘焦点在那一块里。 */
  focus: boolean;
  /** 现在长着。 */
  shown: boolean;
  /** 上一次鼠标进出的时刻。 */
  since: number;
}

export const initialReveal: Reveal = { over: false, focus: false, shown: false, since: 0 };

export type RevealEvent =
  | { type: 'over'; on: boolean; t: number }
  | { type: 'focus'; on: boolean; t: number }
  | { type: 'tick'; t: number };

export function reveal(s: Reveal, e: RevealEvent): Reveal {
  // 先把到这一刻为止该长、该收的结掉，再记这一下。
  const shown = s.focus || (s.over ? s.shown || e.t - s.since >= SHOW_AFTER : s.shown && e.t - s.since < HIDE_AFTER);
  if (e.type === 'tick') return shown === s.shown ? s : { ...s, shown };
  // 焦点走了、鼠标也不在：当场收（键盘走过去就是走了，不用留）。
  if (e.type === 'focus') return { ...s, focus: e.on, shown: e.on || (shown && s.over), since: e.t };
  return e.on === s.over ? { ...s, shown } : { ...s, shown, over: e.on, since: e.t };
}

/** 到什么时候该再看一眼（毫秒时刻）；不用回 null。 */
export function wakeAt(s: Reveal): number | null {
  if (s.focus) return null;
  if (s.over) return s.shown ? null : s.since + SHOW_AFTER;
  return s.shown ? s.since + HIDE_AFTER : null;
}
