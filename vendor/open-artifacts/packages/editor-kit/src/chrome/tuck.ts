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
}

export const tuckState = (chosen: boolean): TuckState => ({ chosen, yielded: false, aside: false });

export const isTucked = (s: TuckState): boolean => s.chosen || s.yielded;

export type TuckEvent =
  /** 人按了收起、展开、⌘\。 */
  | { type: 'collapse' | 'restore' | 'toggle' }
  /** 开始用内容了。`held`：正开着名字那一层、鼠标停在外框的东西上，这时不收。 */
  | { type: 'yield'; held: boolean }
  | { type: 'aside'; on: boolean };

export function tuckStep(s: TuckState, e: TuckEvent): TuckState {
  switch (e.type) {
    // 收起就是回去用内容：正在指的一起放下（放下是编辑器的事，它看着收没收）。
    case 'collapse':
      return { chosen: true, yielded: false, aside: false };
    case 'restore':
      return isTucked(s) ? { ...s, chosen: false, yielded: false } : s;
    case 'toggle':
      return tuckStep(s, { type: isTucked(s) ? 'restore' : 'collapse' });
    case 'yield':
      return isTucked(s) || s.aside || e.held ? s : { ...s, yielded: true };
    case 'aside':
      return s.aside === e.on ? s : { ...s, aside: e.on };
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
  const off = isTucked(s);
  const bar = off && f.plain && !f.busy;
  return { file: (off || s.aside) && !f.urgent, assistant: off || s.aside, bar, strip: bar };
}

/* ---- 收着时来了什么新的 ---- */

/** 助手回了几句、几块调整、里面有没有没看过的。 */
export interface Counts { replies: number; tune: number; fresh: boolean }

export interface News { replies: number; tune: number }

/** 批注到手以后再等这么久才开始记数：打开文件时数是从 0 一步步长到现在的，那不算新事。 */
export const SETTLE_MS = 1500;
/** 收着时那一句亮这么久。 */
export const SAY_MS = 5000;

/** 记着的数：放着的时候一直跟着现在的走；收着以后停住。还没到手（`settled` 假）时也跟着走。 */
export const baseline = (had: Counts | null, now: Counts, away: boolean, settled: boolean): Counts => (had && away && settled ? had : now);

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
