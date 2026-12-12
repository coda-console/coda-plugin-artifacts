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

/** The gerund of the leading verb of a request, by verb. */
export const ASK_VERB_GERUNDS: Readonly<Record<string, string>> = {
  add: '添加',
  align: '对齐',
  arrange: '排列',
  brainstorm: '构思',
  build: '搭建',
  change: '修改',
  chart: '制作图表',
  check: '检查',
  clean: '清理',
  cluster: '分类',
  color: '上色',
  colour: '上色',
  connect: '连接',
  convert: '转换',
  create: '创建',
  delete: '删除',
  design: '设计',
  diagram: '绘制图表',
  draft: '起草',
  draw: '绘制',
  expand: '展开',
  explain: '解释',
  fill: '填写',
  fix: '修复',
  format: '调整格式',
  group: '分组',
  improve: '改进',
  label: '标注',
  link: '链接',
  list: '列出',
  make: '制作',
  map: '绘制关系图',
  merge: '合并',
  move: '移动',
  number: '编号',
  organize: '整理',
  organise: '整理',
  outline: '编写提纲',
  plan: '规划',
  polish: '润色',
  put: '放置',
  rearrange: '重新排列',
  redo: '重做',
  remove: '移除',
  rename: '重命名',
  reorder: '调整顺序',
  reorganize: '重新整理',
  resize: '调整大小',
  restyle: '调整样式',
  rewrite: '重写',
  shorten: '缩短',
  simplify: '精简',
  sketch: '画草图',
  sort: '排序',
  split: '拆分',
  structure: '梳理结构',
  style: '设置样式',
  summarize: '总结',
  summarise: '总结',
  tidy: '整理',
  translate: '翻译',
  turn: '旋转',
  update: '更新',
  write: '书写',
};

/** Greetings and polite openers dropped before looking for the verb. */
const ASK_PREFIXES: readonly RegExp[] = [
  /^(hi|hey|hello|yo|ok|okay|so|um|uh|alright|great|thanks|thank you)\b[\s,.!:;-]*/i,
  /^(agent|assistant)\b[\s,.!:;-]*/i,
  /^@\S+[\s,.!:;-]*/,
  /^(please|pls|plz|kindly)\b[\s,.!:;-]*/i,
  /^(can|could|would|will) (you|u)\b[\s,.!:;-]*/i,
  /^(i'?d like (you )?to|i want (you )?to|i need (you )?to|help me|let'?s|go ahead and|try to|just)\b[\s,.!:;-]*/i,
];

/**
 * The activity a request names, from its leading verb: "please add three
 * risks" gives "Adding". `undefined` when the request does not start with
 * a verb this page knows.
 */
export function askActivity(text: string): string | undefined {
  let rest = text.trim();
  for (let pass = 0; pass < 4; pass += 1) {
    const before = rest;
    for (const prefix of ASK_PREFIXES) rest = rest.replace(prefix, '').trimStart();
    if (rest === before) break;
  }
  const verb = /^[A-Za-z]+/.exec(rest)?.[0]?.toLowerCase();
  return verb === undefined ? undefined : ASK_VERB_GERUNDS[verb];
}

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
