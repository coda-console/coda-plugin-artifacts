// 已修改（Coda Artifacts）：新增文件。画一块板之前先量尺寸：编辑器里这些是页面量出来的（state/measures.ts），这里用画的同一套排版量。见 vendor/open-artifacts/CHANGES.md。
/**
 * The sizes a board's drawing depends on, for a picture made without a page:
 * what `state/measures.ts` holds in the editor (note and table heights, text
 * boxes, arrow label words, section growth and title room), worked out with
 * the painter's own text layout so that what is measured is what is drawn.
 */

import {
  DEFAULT_TEXT_STYLE,
  MAX_ELEMENT_SIZE,
  NOTE_MIN_WIDTH,
  TABLE_CELL_PADDING,
  TEXT_LINE_HEIGHT,
  chipColorOn,
  containerTitleFontPx,
  defaultChipColor,
  measureLabelWords,
  nestedSectionTitleRoom,
  noteAuthorBottomPadding,
  sectionGrowthForContents,
  showsTextPlaceholder,
  singleLineTitleText,
  tableCellPaints,
  tableColumnIds,
  tableRowIds,
  textStyleForSize,
  textWithListPrefixes,
  TEXT_PROFILES,
  withoutSectionHeights,
  type BoardElement,
  type ColorScheme,
  type ElementId,
  type ElementMeasure,
  type ElementMeasures,
  type ShapeElement,
  type TableElement,
} from '@openartifactsai/whiteboard-core';
import { paperTextColor, tableCellShape, tableHeadColors, tableHeadWeight, tableTintDividers, textAlignOf, type TableCellDividers } from './look.ts';
import { layoutRasterTextLines, type MeasureContext, type RasterLine, type TextLook } from './raster-text.ts';
import { canvasFontFor, type Faces } from './text-layout.ts';

/** A laid-out table cell. */
export interface TableCellLayout {
  shape: ShapeElement;
  head: boolean;
  /** The background of a tinted cell. */
  tint?: string;
  dividers?: TableCellDividers;
  look: TextLook;
  lines: RasterLine[];
}

/** How wide a cell's text is: its column less the padding and the pixel of grid line between cells. */
export const cellWidth = (shape: ShapeElement): number => shape.w - 2 * TABLE_CELL_PADDING.padX - 1;

/** Lays out every cell of a table, and each row's height. */
export function tableCellsOf(ctx: MeasureContext, table: TableElement, scheme: ColorScheme, faces?: Faces): { laid: TableCellLayout[][]; heights: number[] } {
  const headColors = tableHeadColors(table, scheme);
  const paints = tableCellPaints(table, scheme);
  const dividers = tableTintDividers(table, paints);
  const laid = tableRowIds(table).map((rowId) =>
    tableColumnIds(table).map((columnId): TableCellLayout => {
      const shape = tableCellShape(table, rowId, columnId);
      const head = shape.hollow !== true;
      const paint = paints[rowId]?.[columnId];
      const style = textStyleForSize(shape.size ?? 'body');
      const look: TextLook = {
        px: style.px,
        weight: head ? tableHeadWeight(table) : style.weight,
        bold: style.bold,
        ink: head ? headColors.ink : (paint?.ink ?? paperTextColor(shape, scheme)),
        chip: head ? headColors.chip : paint !== undefined ? chipColorOn(paint.fill) : defaultChipColor(scheme),
        faces,
      };
      const cellDividers = dividers[rowId]?.[columnId];
      return {
        shape,
        head,
        ...(paint !== undefined ? { tint: paint.fill } : {}),
        ...(cellDividers !== undefined ? { dividers: cellDividers } : {}),
        look,
        lines: layoutRasterTextLines(ctx, shape.text, look, cellWidth(shape), textAlignOf(shape)),
      };
    }),
  );
  const heights = laid.map(
    (row) => Math.max(1, ...row.map((cell) => cell.lines.length)) * (row[0]?.look.px ?? 16) * TABLE_CELL_PADDING.line + 2 * TABLE_CELL_PADDING.padY + 1,
  );
  return { laid, heights };
}

/** One element's own size, as the page would measure it; `undefined` when its stored size is its size. */
function ownMeasure(ctx: MeasureContext, el: BoardElement, scheme: ColorScheme, faces?: Faces): ElementMeasure | undefined {
  const plain = { ink: '', chip: '', faces };
  switch (el.type) {
    case 'note': {
      const look: TextLook = { ...(el.size !== undefined ? textStyleForSize(el.size) : DEFAULT_TEXT_STYLE), ...plain };
      const lineHeight = look.px * TEXT_LINE_HEIGHT;
      const lines = layoutRasterTextLines(ctx, el.text, look, Math.max(el.w, NOTE_MIN_WIDTH) - 32, textAlignOf(el), Math.ceil(MAX_ELEMENT_SIZE / lineHeight));
      return { h: Math.max(el.h, 16 + lines.length * lineHeight + (el.author !== undefined ? noteAuthorBottomPadding : 12)) };
    }
    case 'text': {
      const look: TextLook = { ...textStyleForSize(el.size), ...plain };
      const text = showsTextPlaceholder(el) ? (el.placeholder ?? '') : el.text;
      const lines = layoutRasterTextLines(ctx, text, look, el.wrap ?? Infinity, textAlignOf(el));
      return { w: el.wrap ?? Math.max(1, ...lines.map((line) => line.w)), h: Math.max(1, lines.length) * look.px * TEXT_LINE_HEIGHT };
    }
    case 'table':
      return { h: tableCellsOf(ctx, el, scheme, faces).heights.reduce((sum, height) => sum + height, 0) };
    case 'arrow': {
      if (!el.label) return undefined;
      ctx.font = canvasFontFor(14, 400, faces);
      return { label: measureLabelWords(el.label, (word) => ctx.measureText(word).width) };
    }
    case 'container': {
      if (el.text.trim() === '') return undefined;
      ctx.font = canvasFontFor(containerTitleFontPx, 400, faces);
      return { w: ctx.measureText(singleLineTitleText(textWithListPrefixes(el.text, TEXT_PROFILES.title))).width };
    }
    default:
      return undefined;
  }
}

/** Everything's size, sections grown around their contents and nested titles given room, as the editor's layer does it. */
export function measureBoard(ctx: MeasureContext, elements: readonly BoardElement[], scheme: ColorScheme, faces?: Faces): ElementMeasures {
  const measures = new Map<ElementId, ElementMeasure>();
  for (const element of elements) {
    const own = ownMeasure(ctx, element, scheme, faces);
    if (own) measures.set(element.id, own);
  }
  const growth = sectionGrowthForContents(elements, withoutSectionHeights(measures));
  for (const [id, sectionH] of growth) measures.set(id, { ...measures.get(id), sectionH });
  for (const [id, titleMost] of nestedSectionTitleRoom(elements, measures)) measures.set(id, { ...measures.get(id), titleMost });
  return measures;
}
