// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 还没定的界面取舍，都放在这里，改一处就行（docs/plan-markdown.md 第 2 节「样子和还没定的事」）。
 */
import type { TextActor } from '@openartifactsai/runtime';

/** 冲突的两份各叫什么、按钮叫什么。 */
export const CONFLICT = {
  mine: '我改的',
  theirs: (by: TextActor): string => (by === 'agent' ? '助手改的' : '别处改的'),
  mineGone: '我删掉了下面这段',
  theirsGone: (by: TextActor): string => (by === 'agent' ? '助手删掉了下面这段' : '别处删掉了下面这段'),
  /** 两份都在时，每份各带一个「只留这份」，中间再给一个「都留」：两份本来就都在文件里，只是不再标出来。 */
  keepOne: '只留这份',
  keepBoth: '都留',
  /** 一边是删掉的：删掉，或者留下。 */
  drop: '删掉',
  keep: '留下',
};

/** 批注里怎么称呼这份东西。 */
export const WORDS = {
  whole: '整份文档',
  empty: '可批注整份文档，也可以选中一段字后点「批注」。',
  /** 原文没了的批注：列表里那一句，气泡里后面跟着原来的话。 */
  detached: '原文已改动',
  comment: '批注',
  /** 模块还没收下刚写的正文：批注不建、版本不恢复。 */
  untaken: '刚写的正文还没存上，批注先留在这里。稍后再点一次。',
  unrestored: '刚写的正文还没存上，先不恢复。稍后再点一次。',
  /** 等的时候人取消了：不提示。 */
  dropped: '已取消',
};

/** 正文边上的标记：多大、手指点得到的范围（像素）；手机上打字时气泡最低到屏幕的哪里（比例），下面留给键盘。 */
export const MARK = { size: 26, touch: 44, aboveKeyboard: 0.54 };

/** 助手刚改过的行上底色多久（毫秒），和样式表里 md-fresh 的时长一致。 */
export const FRESH_MS = 3200;

/** 正文右边给批注气泡留的白（像素）：窄屏、宽屏（样式表里用作变量）。 */
export const GUTTER = { narrow: 34, wide: 56 };

/**
 * 带面板的气泡在宽屏上放右边一列，正文让开它：`lane` 是那一列（样式表里是 --md-card-lane），让开后正文不足 `text` 像素就改为贴底、正文不挪。
 * `left`：这种宽度下正文左边的留白（样式表里 620 像素起是 40）。
 */
export const BESIDE = { lane: 346, left: 40, text: 280 };

/** 看效果时删掉的内容怎么画：'gap' 在接缝上画一小截短线，'struck' 把原文划掉留在原处。 */
export const DELETED: 'gap' | 'struck' = 'gap';

/** 改过的地方都不在眼前时，指路的小标签。 */
export const EFFECT = {
  above: '↑ 改动在上面',
  below: '↓ 改动在下面',
  /** 整行、整节删掉的地方留的一行占位。 */
  gone: (title: string, lines: number): string => (title === '' ? `去掉了 ${lines} 行` : `去掉了：${title}（${lines} 行）`),
};

/** 看旧版本时的话。 */
export const OLD = {
  /** 「和现在比」：这里现在多出来的几行，占一行。 */
  added: (title: string, lines: number): string => (title === '' ? `现在这里多了 ${lines} 行` : `现在多了：${title}（${lines} 行）`),
  empty: '这一版是空的',
  same: '和现在一样',
  moved: '这一段还在，只是挪了地方，没有写',
  unsure: '这一段附近已经改过，没有写',
  done: '恢复了这一段',
};
