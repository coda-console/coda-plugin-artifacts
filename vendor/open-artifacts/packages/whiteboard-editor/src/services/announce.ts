// 已修改（Coda Artifacts）：将白板编辑器文案改为中文。见 vendor/open-artifacts/CHANGES.md。
/**
 * Spoken feedback and refusals.
 *
 * {@link announce} speaks a short message to screen readers through a
 * polite live region (moved, deleted, grouped, the active tool…).
 * {@link refuse} also shows the message as a toast, for edits the board
 * turned down ("Locked: unlock first"). The message builders keep the
 * wording of every announcement in one place.
 *
 * The toast kit is loaded on first use, so this module (and everything that
 * reports through it) also runs where there is no DOM, such as tests.
 */

import { ANCHOR_KIND_LABELS, TEXT_SIZE_STYLES, type BoardElement, type BoardTextSize, type ElementType, type TextAlign } from '@openartifactsai/whiteboard-core';

/** Receives every announcement (tests and debugging). */
export type AnnouncementListener = (message: string) => void;

const listeners = new Set<AnnouncementListener>();
let region: HTMLElement | null = null;
let pendingTimer: ReturnType<typeof setTimeout> | undefined;

/** The visually hidden live region, created on first use. */
function liveRegion(): HTMLElement | null {
  if (typeof document === 'undefined' || !document.body) return null;
  if (region?.isConnected) return region;
  region = document.createElement('div');
  region.setAttribute('role', 'status');
  region.setAttribute('aria-live', 'polite');
  region.setAttribute('aria-atomic', 'true');
  region.className = 'wb-announcer';
  Object.assign(region.style, {
    position: 'absolute',
    width: '1px',
    height: '1px',
    margin: '-1px',
    padding: '0',
    overflow: 'hidden',
    clip: 'rect(0 0 0 0)',
    whiteSpace: 'nowrap',
    border: '0',
  });
  document.body.append(region);
  return region;
}

/** Longest announcement read out, in characters (longer ones are cut at a word). */
export const MAX_ANNOUNCEMENT_CHARS = 200;

/** A message as read out: whitespace collapsed, and cut before {@link MAX_ANNOUNCEMENT_CHARS} at a word boundary with "…". */
export function clipAnnouncement(message: string, max = MAX_ANNOUNCEMENT_CHARS): string {
  const text = message.split(/\s+/).filter(Boolean).join(' ');
  const points = Array.from(text);
  if (points.length <= max) return text;
  const room = points.slice(0, max - 1).join('');
  const wholeWords = room.replace(/\s+\S*$/, '');
  return (wholeWords === '' ? room : wholeWords) + '…';
}

let announcedAt: number | undefined;

/** When the last announcement was made (epoch ms), if ever. */
export function lastAnnouncedAt(): number | undefined {
  return announcedAt;
}

/**
 * Speaks a message to screen readers. The region is cleared first so the
 * same message said twice is read twice.
 */
export function announce(text: string | null | undefined): void {
  if (!text) return;
  const message = clipAnnouncement(text);
  if (message === '') return;
  announcedAt = Date.now();
  for (const listener of listeners) listener(message);
  const element = liveRegion();
  if (!element) return;
  element.textContent = '';
  if (pendingTimer !== undefined) clearTimeout(pendingTimer);
  pendingTimer = setTimeout(() => {
    pendingTimer = undefined;
    element.textContent = message;
  }, 40);
}

/** Listens to announcements; returns a function that stops listening. */
export function onAnnouncement(listener: AnnouncementListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Shows a short notice as a toast (loaded lazily; silently skipped without a page). */
export function notify(title: string, description?: string): void {
  if (typeof document === 'undefined') return;
  void import('@openartifactsai/ui')
    .then(({ toast }) => {
      toast.add({ title, ...(description !== undefined ? { description } : {}) });
    })
    .catch(() => {
      /* No toast kit: the announcement is enough. */
    });
}

/** Turns an edit down: speaks the reason and shows it as a toast. Returns `false` for chaining. */
export function refuse(message: string): false {
  announce(message);
  notify(message);
  return false;
}

/* ------------------------------------------------------------------------ */
/* Messages                                                                 */
/* ------------------------------------------------------------------------ */

/** What each kind of element is called when spoken. */
export const ELEMENT_TYPE_LABELS = ANCHOR_KIND_LABELS;

/** Refusal shown when locked items would change. */
export const LOCKED_MESSAGE = '请先解锁';
/** Refusal shown to viewers who may only look. */
export const READ_ONLY_MESSAGE = '你只能查看白板';
/** Refusal shown when the board holds as many items as it can. */
export const BOARD_FULL_MESSAGE = '白板已满。';
/** Said when a command needs a selection. */
export const NOTHING_SELECTED_MESSAGE = '未选中内容';
/** Said when an empty board has nothing to fit or select. */
export const EMPTY_BOARD_MESSAGE = '白板还是空的';
/** Said when aligning moved nothing. */
export const ALREADY_ALIGNED_MESSAGE = '已经对齐';
/** Said after a cut. */
export const CUT_MESSAGE = '剪切';
/** Said when an arrow's route handle moved. */
export const ARROW_ROUTE_MOVED_MESSAGE = '已调整箭头路径';
/** Said when a typed key pauses comment mode. */
export const COMMENT_MODE_PAUSED_MESSAGE = '批注模式已暂停';

/** Layer moves and what is said after each. */
export const ARRANGE_MESSAGES = {
  front: '已置顶',
  back: '已置底',
  forward: '已上移一层',
  backward: '已下移一层',
} as const;

/** Grouping results. */
export const GROUPING_MESSAGES = { group: '已组合。', ungroup: '已取消组合。' } as const;

/** Lock results. */
export const LOCK_MESSAGES = { on: '已锁定', off: '已解锁', why: LOCKED_MESSAGE } as const;

/** Link edit results. */
export const LINK_EDIT_MESSAGES = {
  added: '已添加链接',
  changed: '已修改链接',
  removed: '已移除链接',
  kept: '链接未修改',
} as const;

/** Names of the alignment commands and what is said after each. */
export const ALIGN_ACTION_LABELS = {
  left: { name: '左对齐', said: '已左对齐' },
  hcenter: { name: '水平居中', said: '已水平居中' },
  right: { name: '右对齐', said: '已右对齐' },
  top: { name: '顶部对齐', said: '已顶部对齐' },
  vcenter: { name: '垂直居中', said: '已垂直居中' },
  bottom: { name: '底部对齐', said: '已底部对齐' },
} as const;

/** What a color change applies to, as spoken. */
export const COLOR_TARGET_LABELS = { fill: '填充', ink: '笔迹', line: '线条', outline: '边框', text: '文字' } as const;

/** A color change target. */
export type ColorTarget = keyof typeof COLOR_TARGET_LABELS;

/** Text alignments as spoken. */
export const TEXT_ALIGN_LABELS: Readonly<Record<TextAlign, string>> = { left: '左对齐', center: '居中', right: '右对齐' };

/** `1 item`, `3 items`. */
export function itemCountPhrase(count: number): string {
  return `${count} 个元素`;
}

/** Said after a keyboard nudge. */
export function movedMessage(dx: number, dy: number): string {
  if (dx !== 0 && dy === 0) return dx < 0 ? '已向左移动' : '已向右移动';
  if (dy !== 0 && dx === 0) return dy < 0 ? '已向上移动' : '已向下移动';
  return '已移动';
}

/** Said after turning: by `delta`, or to an `absolute` turn. */
export function turnedMessage(delta: number, absolute?: number): string {
  const degrees = absolute ?? delta;
  if (degrees === 0) return '已摆正';
  const direction = Math.abs(degrees) === 180 ? '' : degrees < 0 ? '向左' : '向右';
  return `已${direction}旋转${absolute === undefined ? '' : '到'} ${Math.abs(degrees)} 度`;
}

/** Refusal for a selection with kinds that cannot be turned. */
export function cannotTurnMessage(types: readonly ElementType[]): string {
  return types.map((type) => ELEMENT_TYPE_LABELS[type]).join('、') + '无法旋转。';
}

/** Said after adding one element. */
export function addedMessage(type: ElementType | 'video'): string {
  return '已添加' + (type === 'video' ? '视频' : ELEMENT_TYPE_LABELS[type]);
}

/**
 * Said when an item is offered at an arrow's free end: how to add it
 * (`shortcut` names the key; without one, a tap).
 */
export function freeEndAddHint(type: 'note' | 'shape', shortcut?: string): string {
  return `${shortcut ? `按 ${shortcut}` : '点按'}在箭头自由端添加${type === 'note' ? '便签' : '形状'}`;
}

/** Said after deleting elements (and the arrows that went with them); `null` when nothing went. */
export function deletedMessage(deleted: readonly BoardElement[], arrowCount = 0): string | null {
  if (deleted.length === 0) return null;
  const first = deleted[0]!;
  const what =
    deleted.length > 1 ? itemCountPhrase(deleted.length) : first.type === 'image' && first.video !== undefined ? '视频' : ELEMENT_TYPE_LABELS[first.type];
  const arrows = arrowCount > 0 ? `和 ${arrowCount} 个箭头` : '';
  return `已删除${what}${arrows}`;
}

/** Said when the selection changes by keyboard. */
export function selectionCountMessage(count: number): string {
  return count === 0 ? NOTHING_SELECTED_MESSAGE : '已选中 ' + itemCountPhrase(count);
}

/** Said after pasting. */
export function pastedMessage(count: number): string {
  return count === 1 ? '已粘贴' : '已粘贴 ' + itemCountPhrase(count);
}

/** Said after duplicating. */
export function duplicatedMessage(count: number): string {
  return count === 1 ? '已创建副本' : '已复制 ' + itemCountPhrase(count);
}

/** Said when an empty new block or text is dropped after editing. */
export function emptyBlockRemovedMessage(type: ElementType): string {
  return type === 'shape' ? '已移除空白块' : '已移除空文本';
}

/** Said when a tool is picked. */
export function toolNameMessage(label: string): string {
  return label + '工具';
}

/** Said when a group is selected by keyboard. */
export function groupSelectedMessage(count: number): string {
  return '已选中组合内的 ' + itemCountPhrase(count);
}

/** Said after a color change. */
export function colorUpdatedMessage(target: ColorTarget): string {
  return COLOR_TARGET_LABELS[target] + '颜色已更新';
}

/** Said after a text size change. */
export function textSizeMessage(size: BoardTextSize): string {
  if (typeof size === 'number') return `字号 ${size.toLocaleString()} 像素`;
  return '字号 ' + TEXT_SIZE_STYLES[size].label;
}

/** Said after a text alignment change. */
export function textAlignedMessage(align: TextAlign): string {
  return '文字已' + TEXT_ALIGN_LABELS[align];
}

/** Said after a shape kind change. */
export function shapeKindMessage(label: string): string {
  return '类型 · ' + label;
}
