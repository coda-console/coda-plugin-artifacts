// 已修改（Coda Artifacts）：将白板编辑器文案改为中文。见 vendor/open-artifacts/CHANGES.md。
/**
 * Table cell colors and heat maps as the page offers them: the color a new
 * heat map takes, what is said after each change, and the small ramp a heat
 * map toggle shows.
 */

import { defaultTableHeatColor, tableHeatPaint, tableLineHasHeat, tableRowIds, type ColorScheme, type FillColor, type TableAxis, type TableElement, type TableHeat } from '@openartifactsai/whiteboard-core';

/** What is said after a cell color or heat map change. */
export const TABLE_TINT_MESSAGES = {
  heatAdded: '已添加热力图',
  heatRemoved: '已移除热力图',
  heatColor: '已更新热力图颜色',
  fill: '已更新单元格颜色',
  fillRemoved: '已移除单元格颜色',
  switched: (axis: TableAxis): string => (axis === 'rows' ? '已切换为行热力图。' : '已切换为列热力图。'),
} as const;

/** Names of the heat map toggles and removals. */
export const TABLE_HEAT_LABELS = {
  toggle: (axis: TableAxis): string => (axis === 'rows' ? '创建行热力图' : '创建列热力图'),
  remove: (axis: TableAxis): string => (axis === 'rows' ? '移除行热力图' : '移除列热力图'),
} as const;

/** Why a heat map cannot be turned on for a line. */
export const HEAT_NEEDS_NUMBERS = '热力图需要两个同类型的数字';

/** Why the heat map of one line cannot be turned on (absent when it can, or when it is on and may be turned off). */
export function heatRefusal(table: Pick<TableElement, 'cols' | 'rows' | 'head' | 'heat'>, axis: TableAxis, line: string): string | undefined {
  return table.heat?.[axis]?.[line] === undefined && !tableLineHasHeat(table, axis, line) ? HEAT_NEEDS_NUMBERS : undefined;
}

const OTHER_AXIS: Readonly<Record<TableAxis, TableAxis>> = { rows: 'cols', cols: 'rows' };

/** What is said after setting the heat map of one column or row to `color` (`""` takes it off), given the heat maps before. */
export function heatChangeMessage(before: TableHeat | undefined, axis: TableAxis, line: string, color: FillColor | ''): string {
  if (color === '') return TABLE_TINT_MESSAGES.heatRemoved;
  if (Object.keys(before?.[OTHER_AXIS[axis]] ?? {}).length > 0) return TABLE_TINT_MESSAGES.switched(axis);
  return before?.[axis]?.[line] !== undefined ? TABLE_TINT_MESSAGES.heatColor : TABLE_TINT_MESSAGES.heatAdded;
}

/** The color a heat map turned on for a line takes: the one it has, else the last one picked, else the table's default. */
export function heatColorFor(table: Pick<TableElement, 'color' | 'heat'>, axis: TableAxis, line: string, lastPicked: FillColor | undefined): FillColor {
  return table.heat?.[axis]?.[line] ?? lastPicked ?? defaultTableHeatColor(table);
}

/** A CSS gradient from a heat map's lowest shade to its highest. */
export function heatRampGradient(color: FillColor, scheme: ColorScheme): string {
  return `linear-gradient(90deg, ${tableHeatPaint(color, 0, scheme).fill}, ${tableHeatPaint(color, 1, scheme).fill})`;
}

/** Whether a row may take a heat map: any row of the table but its header row. */
export function takesRowHeat(table: Pick<TableElement, 'head' | 'rows'>, row: string): boolean {
  return table.rows[row] !== undefined && !(table.head && tableRowIds(table)[0] === row);
}
