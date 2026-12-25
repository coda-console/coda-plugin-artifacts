// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * Mac 上的收起（左上、右上、底边整套一起收、一起回来），不碰界面：现在收没收、哪几块让开、细条出不出、收着时来了什么新的。
 * 外框只照这里的结果画。
 */

export interface TuckState {
  /** 人自己收的：记着，下次打开照旧。 */
  chosen: boolean;
  /** 开始用内容了自己让开的（网页滚下去、点进输入框）：不记。 */
  yielded: boolean;
  /** 在指的时候：左上、右上让开，底边留着。 */
  aside: boolean;
  /**
   * 看旧版本时（`null`：没在看）。收着进来的，左上、右上自己放出来（`out`）：人要看得见在看哪一版、怎么回去；
   * `⌘\` 能再放回去（`in`），记着的不动，退出以后照旧收着。放着进来的是 `plain`，一切照平时。
   */
  old: 'plain' | 'out' | 'in' | null;
}

export const tuckState = (chosen: boolean): TuckState => ({ chosen, yielded: false, aside: false, old: null });

export const isTucked = (s: TuckState): boolean => s.chosen || s.yielded;

/** 左上、右上是不是因为收着而不在：看旧版本时放出来了就不算。 */
export const topTucked = (s: TuckState): boolean => isTucked(s) && s.old !== 'out';

export type TuckEvent =
  /** 人按了收起、展开、⌘\。 */
  | { type: 'collapse' | 'restore' | 'toggle' }
  /** 开始用内容了。`held`：正开着名字那一层、鼠标停在外框的东西上，这时不收。 */
  | { type: 'yield'; held: boolean }
  | { type: 'aside'; on: boolean }
  /** 进了、出了看旧版本。 */
  | { type: 'old'; on: boolean };

export function tuckStep(s: TuckState, e: TuckEvent): TuckState {
  /** 收着进的旧版本：收、放只动左上、右上。 */
  const peeking = s.old === 'out' || s.old === 'in';
  switch (e.type) {
    // 收起就是回去用内容：正在指的一起放下（放下是编辑器的事，它看着收没收）。
    case 'collapse':
      if (peeking) return s.old === 'out' ? { ...s, old: 'in' } : s;
      return { ...s, chosen: true, yielded: false, aside: false };
    case 'restore':
      return isTucked(s) ? { ...s, chosen: false, yielded: false, old: s.old && 'plain' } : s;
    case 'toggle':
      if (peeking) return { ...s, old: s.old === 'out' ? 'in' : 'out' };
      return tuckStep(s, { type: isTucked(s) ? 'restore' : 'collapse' });
    // 看旧版本时不自己让开。
    case 'yield':
      return isTucked(s) || s.aside || s.old !== null || e.held ? s : { ...s, yielded: true };
    case 'aside':
      return s.aside === e.on ? s : { ...s, aside: e.on };
    case 'old':
      return (s.old !== null) === e.on ? s : { ...s, old: e.on ? (isTucked(s) ? 'out' : 'plain') : null };
  }
}

export interface TuckFacts {
  /** 名字旁有要人办的话：那一块自己出来。 */
  urgent: boolean;
  /** 底下是平时那一条（不是看旧版本、拿着笔那些用完自己走的）。 */
  plain: boolean;
  /** 底边里有正用着的工具。 */
  busy: boolean;
}

export interface TuckView {
  /** 左上、右上、底边各让开没有。 */
  file: boolean;
  assistant: boolean;
  bar: boolean;
  /** 底边正中那条细条：整套收着、底下又没有东西占着。 */
  strip: boolean;
}

export function tuckView(s: TuckState, f: TuckFacts): TuckView {
  const top = topTucked(s) || s.aside;
  const bar = isTucked(s) && f.plain && !f.busy;
  return { file: top && !f.urgent, assistant: top, bar, strip: bar };
}

/* ---- 收着时来了什么新的 ---- */

/** 助手回了几句、几块调整、里面有没有没看过的。 */
export interface Counts { replies: number; tune: number; fresh: boolean }

export interface News { replies: number; tune: number }

/** 清单真的到手以后（没取到的不算）再等这么久才开始记数，批注、调整各等各的：打开文件时数是从 0 一步步长到现在的，那不算新事。 */
export const SETTLE_MS = 1500;
/** 收着时那一句亮这么久。 */
export const SAY_MS = 5000;

/** 回复、调整各自作准了没有。 */
export interface Settled { replies: boolean; tune: boolean }

/** 记着的数：放着的时候一直跟着现在的走；收着以后停住。还没作准的那一样也跟着走，不耽误另一样。 */
export function baseline(had: Counts | null, now: Counts, away: boolean, settled: Settled): Counts {
  if (!had || !away) return now;
  const { replies } = settled.replies ? had : now;
  const { tune, fresh } = settled.tune ? had : now;
  return { replies, tune, fresh };
}

/** 收起来以后新来的。换了一块新的调整（数没变、没看过）也算一块。 */
export const newsOf = (base: Counts | null, now: Counts): News => (base === null
  ? { replies: 0, tune: 0 }
  : { replies: Math.max(0, now.replies - base.replies), tune: Math.max(0, now.tune - base.tune, now.fresh && !base.fresh ? 1 : 0) });

/** 收着时说的那一句；没有新的回 null。 */
export function newsWords({ replies, tune }: News): string | null {
  if (replies && tune) return `助手回了 ${replies} 句、给了 ${tune} 块调整`;
  if (replies) return replies === 1 ? '助手回了一句' : `助手回了 ${replies} 句`;
  if (tune) return tune === 1 ? '助手给了一块新的调整' : `助手给了 ${tune} 块新的调整`;
  return null;
}
