// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * A part of an element that words can be pointed at: the text of a note,
 * shape or free text (`text`), or one table cell (`rows/<row>/<column>`, the
 * same path the stored document has).
 *
 * Offsets into a part count the words as they are drawn — no Markdown, no
 * list markers, lines joined by `\n` — and come from the same tree the editor
 * renders, so a position means the same thing on screen and in the module.
 */

import type { BoardElement, TableElement } from '../schema.ts';
import { tableCellValue, tableColumnIds, tableRowIds } from '../table.ts';
import type { InlineToken } from './inline-markdown.ts';
import { parseRichText, TEXT_PROFILES, type NestedTextList, type RichTextTree, type TextProfile } from './markup.ts';
import { dropArrowJoiners } from './text-arrows.ts';

export const TEXT_PART = 'text';

export const cellPart = (row: string, column: string): string => `rows/${row}/${column}`;

export function partCell(part: string): { row: string; column: string } | null {
  const match = /^rows\/([^/]+)\/([^/]+)$/.exec(part);
  return match ? { row: match[1]!, column: match[2]! } : null;
}

/** The lines a tree draws, top to bottom; list items in reading order. */
export function richTextLines(tree: RichTextTree): (readonly InlineToken[])[] {
  if (tree.kind === 'inline') return [tree.spans];
  if (tree.kind === 'lines') return tree.lines;
  const lines: (readonly InlineToken[])[] = [];
  const walk = (list: NestedTextList<InlineToken[]>): void => {
    for (const item of list.items) {
      lines.push(item.text);
      item.lists.forEach(walk);
    }
  };
  for (const block of tree.blocks) {
    if (block.kind === 'p') lines.push(block.text);
    else walk(block);
  }
  return lines;
}

/** One token's words as a part counts them. */
export const tokenWords = (token: InlineToken): string => dropArrowJoiners(token.text);

/** The words a stored text is drawn as. Empty lines at the end hold no words and are left out. */
export function drawnText(stored: string, profile: TextProfile): string {
  return richTextLines(parseRichText(stored, profile))
    .map((line) => line.map(tokenWords).join(''))
    .join('\n')
    .replace(/\n+$/, '');
}

const PROFILE_OF: Readonly<Partial<Record<BoardElement['type'], TextProfile>>> = {
  note: TEXT_PROFILES.note,
  shape: TEXT_PROFILES.block,
  text: TEXT_PROFILES.text,
};

/** The stored text of a part and how it is read; `null` when the element has no such part (any more). */
export function partSource(element: BoardElement | undefined, part: string): { stored: string; profile: TextProfile } | null {
  if (!element) return null;
  if (element.type === 'table') {
    const cell = partCell(part);
    if (!cell || !Object.hasOwn(element.rows, cell.row) || !Object.hasOwn(element.cols, cell.column)) return null;
    return { stored: tableCellValue(element, cell.row, cell.column), profile: TEXT_PROFILES.cell };
  }
  const profile = PROFILE_OF[element.type];
  if (!profile || part !== TEXT_PART) return null;
  return { stored: (element as { text?: string }).text ?? '', profile };
}

export function partText(element: BoardElement | undefined, part: string): string | null {
  const source = partSource(element, part);
  return source && drawnText(source.stored, source.profile);
}

/** Every part of an element that has words. */
export function textParts(element: BoardElement): string[] {
  if (element.type !== 'table') return PROFILE_OF[element.type] ? [TEXT_PART] : [];
  const columns = tableColumnIds(element);
  return tableRowIds(element).flatMap((row) => columns.map((column) => cellPart(row, column)));
}

/**
 * A cell as a person would call it: its row's first cell and its column's
 * header, `三月 · 收入`. Without a header, or when the cell is itself that
 * header, the position.
 */
export function cellName(table: TableElement, row: string, column: string): string {
  const rows = tableRowIds(table);
  const columns = tableColumnIds(table);
  const words = (r: string, c: string): string => drawnText(tableCellValue(table, r, c), TEXT_PROFILES.cell).replace(/\s+/g, ' ').trim();
  const rowName = columns[0] !== undefined && column !== columns[0] ? words(row, columns[0]) : '';
  const columnName = table.head && rows[0] !== undefined && row !== rows[0] ? words(rows[0], column) : '';
  const short = (name: string): string => (name.length > 16 ? `${[...name].slice(0, 15).join('')}…` : name);
  return `${rowName ? short(rowName) : `第 ${rows.indexOf(row) + 1} 行`} · ${columnName ? short(columnName) : `第 ${columns.indexOf(column) + 1} 列`}`;
}
