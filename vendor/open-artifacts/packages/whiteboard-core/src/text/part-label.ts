// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * The title of a comment on a part of an element: what it is, and which words of it. Written when the comment is made,
 * and again, from what stands there now, each time it is drawn (`boardTitle`).
 */

import { ANCHOR_KIND_LABELS } from '../anchors.ts';
import { normalizeCommentLabelText } from '../comment-anchors.ts';
import { elementPlainText, type BoardElement } from '../schema.ts';
import { cellName, partCell, partText } from './part-text.ts';

/** The quoted words as a title ends with them (a long quote is cut short). */
export const quotedWords = (words: string): string => `「${normalizeCommentLabelText(words, 24)}」`;

export function partLabel(element: BoardElement, part: string, quote: string | null): string {
  const kind = ANCHOR_KIND_LABELS[element.type];
  const cell = partCell(part);
  // 引着几个字时元素自己的摘要只留开头一点：标题只有一行，要紧的是后面引的那几个。
  const name = normalizeCommentLabelText(cell ? elementPlainText(element) : partText(element, part) ?? '', quote === null ? 16 : 6);
  const head = name ? `${kind}「${name}」` : kind;
  const words = quote === null ? '' : `里的${quotedWords(quote)}`;
  if (cell && element.type === 'table') return `${head}的「${cellName(element, cell.row, cell.column)}」${words}`;
  return `${head}${words}`;
}
