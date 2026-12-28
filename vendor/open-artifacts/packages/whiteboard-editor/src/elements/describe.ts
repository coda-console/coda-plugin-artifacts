// 已修改（Coda Artifacts）：将白板编辑器文案改为中文。大链接卡读作看得到里面的文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * What screen readers hear about board elements: a short description of
 * each element ("Yellow sticky note, “Ship it”", "Arrow from “A” to “B”,
 * “depends on”", "Section, “Q3”, 4 items"), the attributes of a board item
 * in the list of board items, and the labels of edit actions.
 */

import {
  COLOR_LABELS,
  NOTE_COLORS,
  SHAPE_KIND_LABELS,
  TEXT_SIZE_STYLES,
  arrowDirectedEnds,
  arrowEndIds,
  arrowHeads,
  arrowLineStyle,
  capitalizeFirstLetter,
  describeTimer,
  elementLayoutBox,
  elementPlainText,
  elementsWithinBox,
  htmlDocumentTitle,
  isTimerRunning,
  linkKindLabel,
  otherLink,
  linkCardFace,
  showsTextPlaceholder,
  stickerLabel,
  tableColumnIds,
  tableRowIds,
  textProfileForElement,
  textWithListPrefixes,
  timerRemainingMs,
  type ArrowEnd,
  type BoardElement,
  type ElementId,
  type ElementMeasures,
  type ElementsById,
  isBigLink,
} from '@openartifactsai/whiteboard-core';

/** Name of the list of board items. */
export const BOARD_ITEMS_LIST_LABEL = '白板元素';

/** Prefix of the action that comments on an element. */
export const COMMENT_ON_PREFIX = '批注 · ';

/** Most characters of an element's text quoted in a description. */
export const SPOKEN_QUOTE_MAX = 40;

/** "N item(s)". */
export function formatItemCount(count: number): string {
  return `${count} 个元素`;
}

/** Name of the whole board region: "Whiteboard, N items". */
export function whiteboardRegionLabel(count: number): string {
  return `白板，${formatItemCount(count)}`;
}

/** Text as one spoken line: list markers kept, marks dropped, whitespace collapsed. */
export function flattenSpokenText(text: string, element?: BoardElement): string {
  const profile = element ? textProfileForElement(element) : undefined;
  return textWithListPrefixes(text, profile).replace(/\s+/g, ' ').trim();
}

/** Text quoted for speech (“…”, at most {@link SPOKEN_QUOTE_MAX} characters); `undefined` when empty. */
export function quoteSpokenText(text: string, element?: BoardElement): string | undefined {
  const flat = flattenSpokenText(text, element);
  if (flat === '') return undefined;
  const chars = [...flat];
  const shown = chars.length > SPOKEN_QUOTE_MAX ? `${chars.slice(0, SPOKEN_QUOTE_MAX - 3).join('')}…` : flat;
  return `“${shown}”`;
}

/** Whether a fill is one of the named palette colors (spoken by name). */
export function isNamedPaletteColor(color: string): color is (typeof NOTE_COLORS)[number] {
  return (NOTE_COLORS as readonly string[]).includes(color);
}

/** The spoken kind of an element ("yellow sticky note", "large text", "video"…), lowercase. */
export function describeElementKind(element: BoardElement): string {
  const color = 'color' in element && typeof element.color === 'string' && isNamedPaletteColor(element.color) ? COLOR_LABELS[element.color] : '';
  switch (element.type) {
    case 'note':
      return `${color}便签`;
    case 'shape':
      return `${color}${SHAPE_KIND_LABELS[element.kind].toLowerCase()}`;
    case 'container':
      return '分区';
    case 'text':
      return element.size === 'body' || typeof element.size === 'number' ? '文字' : `${TEXT_SIZE_STYLES[element.size].label.toLowerCase()}文字`;
    case 'sticker':
      return element.art === 'face' ? '头像贴纸' : `贴纸 ${stickerLabel(element)}`;
    case 'image':
      return element.video !== undefined ? '视频' : element.href !== undefined ? '带链接的图片' : '图片';
    case 'stroke':
      return '草图';
    case 'html':
      return '网页卡片';
    case 'timer':
      return '共享计时器';
    case 'link':
      if (isBigLink(element)) return '看得到里面的文件';
      return otherLink(element.href)?.kind === 'file' ? '文件链接' : otherLink(element.href)?.kind === 'mail' ? '邮箱链接' : otherLink(element.href) ? 'Coda 链接' : `${linkKindLabel(element).toLowerCase()}链接`;
    case 'table':
      return '表格';
    case 'arrow':
      return '箭头';
  }
}

/** One end of an arrow, spoken: the quoted text or kind of what it points at. */
export function describeArrowEnd(end: ArrowEnd, byId: ElementsById): string {
  if (typeof end !== 'string') return '白板位置';
  const target = byId.get(end);
  if (!target || target.type === 'arrow') return '未知元素';
  const text = 'text' in target && typeof target.text === 'string' ? quoteSpokenText(target.text, target) : undefined;
  return text ?? describeElementKind(target);
}

/** What an arrow is called from its end styles ("two-way arrow", "line with a circle at its end"…). */
function arrowKind(heads: readonly [string, string]): string {
  const arrows = heads.filter((head) => head === 'arrow').length;
  const circles = heads.filter((head) => head === 'circle').length;
  if (arrows === 2) return '双向箭头';
  if (arrows === 1) return circles > 0 ? '尾部圆点箭头' : '箭头';
  if (circles === 2) return '两端圆点的线条';
  if (circles === 1) return `${heads[0] === 'circle' ? '起点' : '终点'}带圆点的线条`;
  return '线条';
}

/** The spoken description of an element. */
export function describeElement(element: BoardElement, byId: ElementsById, measures?: ElementMeasures): string {
  const kind = capitalizeFirstLetter(describeElementKind(element));
  switch (element.type) {
    case 'note':
    case 'shape':
    case 'text': {
      if (showsTextPlaceholder(element)) return `${kind}，空白，提示 ${quoteSpokenText(element.placeholder) ?? ''}`;
      const quote = quoteSpokenText(element.text, element);
      return quote ? `${kind}, ${quote}` : kind;
    }
    case 'container': {
      const box = elementLayoutBox(element, measures);
      const count = box ? elementsWithinBox(box, [...byId.values()], measures, element.id).length : 0;
      const title = quoteSpokenText(element.text, element);
      return `分区${title ? `，${title}` : ''}，${formatItemCount(count)}`;
    }
    case 'arrow': {
      const style = arrowLineStyle(element);
      const name = `${style === 'solid' ? '' : style === 'dashed' ? '虚线' : '流动虚线'}${arrowKind(arrowHeads(element))}`;
      const ends = arrowEndIds(element).length === 0 ? '，未连接' : (() => {
        const { from, to } = arrowDirectedEnds(element);
        return `，从${describeArrowEnd(from, byId)}到${describeArrowEnd(to, byId)}`;
      })();
      const label = element.label ? quoteSpokenText(element.label) : undefined;
      return `${capitalizeFirstLetter(name)}${ends}${label ? `, ${label}` : ''}`;
    }
    case 'timer': {
      const now = Date.now();
      return describeTimer(timerRemainingMs(element, now), isTimerRunning(element, now));
    }
    case 'html': {
      const title = htmlDocumentTitle(element.html);
      return title ? `${kind}, ${quoteSpokenText(title) ?? ''}` : kind;
    }
    case 'link':
      return `${kind}, ${quoteSpokenText(linkCardFace(element, byId).title) ?? ''}`.replace(/, $/, '');
    case 'table': {
      const rows = tableRowIds(element).length;
      const cols = tableColumnIds(element).length;
      const text = quoteSpokenText(elementPlainText(element));
      return `表格，${rows} 行 ${cols} 列${text ? `，${text}` : ''}`;
    }
    case 'sticker':
    case 'image':
    case 'stroke':
      return kind;
  }
}

/** Whether a placeholder is longer than its spoken quote (so the whole hint is given as a description). */
export function placeholderNeedsDescription(placeholder: string): boolean {
  return [...placeholder.replace(/\s+/g, ' ').trim()].length > SPOKEN_QUOTE_MAX;
}

/** The DOM id of the node holding a text's whole placeholder. */
export function placeholderHintId(id: ElementId): string {
  return `wb-${id}-hint`;
}

/** The label of the action that edits an element's text. */
export function editTextActionLabel(element: Pick<BoardElement, 'type'>): string {
  switch (element.type) {
    case 'note':
      return '编辑便签文字';
    case 'shape':
      return '编辑形状文字';
    case 'container':
      return '编辑分区标题';
    case 'arrow':
      return '编辑箭头标签';
    case 'html':
      return '编辑网页卡片的代码';
    default:
      return '编辑文字';
  }
}

/** Attributes of one item in the list of board items. */
export interface BoardListItemProps {
  role: 'listitem';
  'aria-label': string;
  'aria-posinset'?: number;
  'aria-setsize'?: number;
  'aria-describedby'?: string;
}

/** The list-item attributes of an element: its label, with "pos of size" when known. */
export function boardListItemProps(label: string, pos?: number, size?: number, describedBy?: string): BoardListItemProps {
  const placed = pos !== undefined && size !== undefined && size > 0;
  return {
    role: 'listitem',
    'aria-label': placed ? `${label}，第 ${pos} 项，共 ${size} 项` : label,
    ...(placed ? { 'aria-posinset': pos, 'aria-setsize': size } : {}),
    ...(describedBy !== undefined ? { 'aria-describedby': describedBy } : {}),
  };
}
