// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 一层里的各行：颜色、文字、线条、行列、换形状。选中条的层和右键那一层用的是同一份。
 * 几样一起选时只摆每一样都用得上的（箭头跟着别的东西一起选时不算它）。
 */

import {
  ARROW_HEAD_KINDS, ARROW_LINE_STYLES, COLOR_LABELS, DEFAULT_TEXT_STYLE, INK_COLOR_NAMES, NOTE_COLORS, SHAPE_KIND_LABELS, TEXT_SIZES, TEXT_SIZE_PIXEL_RANGE, TEXT_SIZE_STYLES,
  arrowHeads, arrowLineStyle, blockColorHex, normalizeBoardTextSize, tableCellFill, textStyleForSize, themedInkColor,
  type ArrowElement, type ArrowHeadKind, type ArrowLineStyle, type BoardElement, type BoardTextSize, type FillColor, type InkColor, type TableAxis, type TableElement, type TextAlign,
} from '@openartifactsai/whiteboard-core';
import type { Act, Choice, Field, Icon, Item, Rows, Swatches, Switch } from '@openartifactsai/editor-kit/chrome';
import { isRichTextItem, markCoverage, profileOf, richTextTargets } from '../elements/mark-across.ts';
import { heatRefusal, takesRowHeat } from '../lib/table-heat.ts';
import { ALIGN_SHORTCUT_LETTERS, BASIC_SHAPE_KINDS, MORE_SHAPE_KINDS, type AlignEdge } from '../lib/tools.ts';
import { blockKindOf, isKindChangeable, type BlockKind } from '../selection/kind-change.ts';
import type { LineKind, TableCellCommand } from '../services/actions.ts';
import { same, tableAt, type Cell, type Facts, type Hands, type Look } from './facts.ts';
import { EDGE, HEAD, LINE, MIXED, NONE_SWATCH, NO_PAINT, TEXT_ALIGN, TIDY, shapeIcon } from './icons.ts';

/** 一排颜色里「无」的值。 */
export const NONE = 'none';

/** ⌘⇧L 这样的快捷键，写成这台机器的样子。 */
export function keysLabel(facts: Pick<Facts, 'apple'>, key: string, held: { mod?: boolean; shift?: boolean; alt?: boolean } = {}): string {
  if (facts.apple) return (held.alt ? '⌥' : '') + (held.shift ? '⇧' : '') + (held.mod ? '⌘' : '') + key;
  return (held.mod ? 'Ctrl+' : '') + (held.alt ? 'Alt+' : '') + (held.shift ? 'Shift+' : '') + key;
}

/** 去掉空的行和不该有的条目。 */
export function rowsOf(...rows: readonly (readonly (Item | undefined | false)[])[]): Rows {
  return rows.map((row) => row.filter((item): item is Item => item !== undefined && item !== false)).filter((row) => row.length > 0);
}

/* ---- 颜色 ---- */

type Shaped = Extract<BoardElement, { type: 'shape' }>;
type Filled = Extract<BoardElement, { type: 'note' | 'shape' | 'container' | 'table' }>;
const isFilled = (element: BoardElement): element is Filled => element.type === 'note' || element.type === 'shape' || element.type === 'container' || element.type === 'table';
const isLined = (element: BoardElement): boolean => element.type === 'shape' || element.type === 'arrow' || element.type === 'stroke';

/** 箭头跟着别的东西一起选时不算它；全是箭头才算。 */
function withoutArrows(items: readonly BoardElement[]): readonly BoardElement[] {
  const rest = items.filter((element) => element.type !== 'arrow');
  return rest.length > 0 ? rest : items;
}

const fillOptions = (): Swatches['options'] => NOTE_COLORS.map((name) => ({ value: name, label: COLOR_LABELS[name], css: blockColorHex(name) }));
const noneOption = { value: NONE, label: '无', css: NONE_SWATCH };

/** 墨色，加上大家往这块白板里加过的。 */
export function inkOptions(facts: Facts): Swatches['options'] {
  return [
    ...INK_COLOR_NAMES.map((name) => ({ value: name, label: COLOR_LABELS[name], css: themedInkColor(name, facts.scheme) })),
    ...facts.inks.map(({ color }) => ({ value: color, label: color.toUpperCase(), css: themedInkColor(color, facts.scheme) })),
  ];
}

/** 一样东西的线是什么颜色；没有边框的形状是「无」，没有线的是 undefined。 */
function lineColor(element: BoardElement): string | undefined {
  if (element.type === 'shape') return element.stroke ?? NONE;
  return element.type === 'arrow' || element.type === 'stroke' ? element.color : undefined;
}

export interface Colors {
  rows: Rows;
  icon: Icon | { swatch: string };
}

/** 选中的能换哪些颜色；一样也换不了是 undefined。图标是第一排现在的颜色，不一样就是虚线圆。 */
export function colors(facts: Facts, look: Look, { send }: Hands): Colors | undefined {
  const items = withoutArrows(look.items);
  const texts = items.filter((element) => element.type === 'text');
  const filled = items.filter(isFilled);
  const lined = look.items.filter(isLined);
  const shapes = look.items.filter((element): element is Shaped => element.type === 'shape');
  const tables = items.filter((element): element is TableElement => element.type === 'table');
  const rows: Swatches[] = [];
  let chip: Icon | { swatch: string } | undefined;
  const chipOf = (row: Swatches): Icon | { swatch: string } => {
    const css = row.options.find((option) => option.value === row.value)?.css ?? (row.value?.startsWith('#') ? row.value : undefined);
    return row.value === NONE ? { swatch: NO_PAINT } : css !== undefined ? { swatch: css } : MIXED;
  };
  const add = (row: Swatches): void => {
    rows.push(row);
    chip ??= chipOf(row);
  };

  // 填充：便签、形状、分区、表头；一起选的文字不受影响。
  if (filled.length > 0 && items.every((element) => isFilled(element) || element.type === 'text')) {
    const allShapes = shapes.length === filled.length;
    const allTables = tables.length === filled.length;
    const value = same(filled.map((element) => ((element.type === 'shape' && element.hollow === true) || (element.type === 'table' && !element.head) ? NONE : element.color)));
    add({
      kind: 'swatches', id: 'fill', label: allTables ? '表头颜色' : '填充', value: value ?? null, options: allShapes || allTables ? [noneOption, ...fillOptions()] : fillOptions(),
      pick: (color) => (color !== NONE ? send({ do: 'fill', color: color as FillColor }) : send({ do: allTables ? 'header' : 'fill', color: null })),
    });
  }
  // 线：形状的边框（箭头一起变）、箭头的线、笔迹。
  const arrows = lined.filter((element) => element.type === 'arrow');
  const of: LineKind = shapes.length > 0 && shapes.length + arrows.length === lined.length ? 'border' : arrows.length > 0 && arrows.length === lined.length ? 'line' : 'ink';
  if (lined.length > 0 && items.every((element) => isLined(element) || (of !== 'ink' && element.type === 'text'))) {
    const value = same((of === 'border' ? shapes : lined.filter((element) => lineColor(element) !== NONE)).map(lineColor));
    add({
      kind: 'swatches', id: 'line', label: { border: '边框', line: '线条颜色', ink: '笔迹颜色' }[of], value: value ?? null, options: of === 'border' ? [noneOption, ...inkOptions(facts)] : inkOptions(facts),
      pick: (color) => (color === NONE ? send({ do: 'no-border' }) : send({ do: 'line', of, color: color as InkColor })),
    });
  }
  if (texts.length > 0 && texts.length === items.length)
    add({
      kind: 'swatches', id: 'text-color', label: '文字颜色', value: same(texts.map((element) => (element.type === 'text' ? element.color : undefined))) ?? null, options: inkOptions(facts),
      pick: (color) => send({ do: 'text-color', color: color as InkColor }),
    });
  if (chip === undefined) return undefined;
  return { rows: [...rows.map((row): Item[] => [row]), ...(look.mode === 'cell' ? cellColorRows(facts, look.cell!, { send }) : [])], icon: chip };
}

/* ---- 表格的一格 ---- */

const CELL_COMMANDS: readonly (readonly [TableCellCommand, string])[] = [
  ['row-above', '在上方插入行'], ['row-below', '在下方插入行'], ['row-delete', '删除行'], ['col-left', '在左侧插入列'], ['col-right', '在右侧插入列'], ['col-delete', '删除列'],
];

/** 行列六条。做不了的（到上限、只剩一行）照样能按，按了说为什么。 */
export function cellRows(cell: Cell, { send }: Pick<Hands, 'send'>): Rows {
  const acts = CELL_COMMANDS.map(([command, label]): Act => ({ kind: 'act', id: command, label, run: () => send({ do: 'cells', cell, command }) }));
  return [acts.slice(0, 3), acts.slice(3)];
}

function heats(table: TableElement, cell: Cell): { axis: TableAxis; line: string; on: boolean }[] {
  const axes: readonly TableAxis[] = takesRowHeat(table, cell.row) ? ['cols', 'rows'] : ['cols'];
  return axes.map((axis) => {
    const line = axis === 'cols' ? cell.col : cell.row;
    return { axis, line, on: table.heat?.[axis]?.[line] !== undefined };
  });
}

const HEAT_NAMES: Readonly<Record<TableAxis, string>> = { cols: '列热力图', rows: '行热力图' };

/** 这一格所在的列、行开不开热力图。数字不够两个的照样能按，按了说为什么。 */
export function heatSwitches(facts: Facts, cell: Cell, { send }: Pick<Hands, 'send'>): Switch[] {
  const table = tableAt(facts, cell);
  if (table === undefined) return [];
  return heats(table, cell).map(({ axis, line, on }) => ({ kind: 'switch', id: `heat-${axis}`, label: HEAT_NAMES[axis], on, disabled: heatRefusal(table, axis, line) ?? false, toggle: () => send({ do: 'heat', table: cell.table, axis, line }) }));
}

/** 这一格的颜色（表头那一行没有）、两个热力图、开着的那个的颜色。 */
export function cellColorRows(facts: Facts, cell: Cell, { send }: Pick<Hands, 'send'>): Rows {
  const table = tableAt(facts, cell);
  if (table === undefined) return [];
  const heat = heats(table, cell).find((entry) => entry.on);
  const fill: Swatches | undefined = takesRowHeat(table, cell.row)
    ? { kind: 'swatches', id: 'cell-fill', label: '单元格颜色', value: tableCellFill(table, cell.row, cell.col) || NONE, options: [noneOption, ...fillOptions()], pick: (color) => send({ do: 'cell-fill', cell, color: color === NONE ? null : (color as FillColor) }) }
    : undefined;
  const heatColor: Swatches | undefined = heat && {
    kind: 'swatches', id: 'heat-color', label: '热力图颜色', value: table.heat?.[heat.axis]?.[heat.line] ?? null, options: fillOptions(),
    pick: (color) => send({ do: 'heat-color', table: cell.table, axis: heat.axis, line: heat.line, color: color as FillColor }),
  };
  return rowsOf([fill], heatSwitches(facts, cell, { send }), [heatColor]);
}

/* ---- 文字 ---- */

type Worded = Extract<BoardElement, { type: 'note' | 'shape' | 'text' | 'table' }>;
const isWorded = (element: BoardElement): element is Worded => isRichTextItem(element) || element.type === 'table';

/** 选中的（箭头不算）每一样都能写字时的那几样，否则空。 */
export function worded(look: Look): Worded[] {
  const items = withoutArrows(look.items);
  return items.every(isWorded) ? (items as Worded[]) : [];
}

const sizeOf = (element: Worded): BoardTextSize | undefined => element.size ?? (element.type === 'table' ? 'body' : undefined);
const alignOf = (element: Worded): TextAlign => element.textAlign ?? (element.type === 'shape' ? 'center' : 'left');

function sizeRow(items: readonly Worded[], { send }: Pick<Hands, 'send'>): Item[] {
  const sizes = items.map(sizeOf);
  const named = same(sizes.map((size) => size ?? 'small'));
  const px = same(sizes.map((size) => (size === undefined ? DEFAULT_TEXT_STYLE.px : textStyleForSize(size).px)));
  const choice: Choice = {
    kind: 'choice', id: 'size', label: '字号', value: typeof named === 'string' ? named : null, options: TEXT_SIZES.map((size) => ({ value: size, label: TEXT_SIZE_STYLES[size].label })),
    pick: (size) => send({ do: 'size', size: size as BoardTextSize }),
  };
  const field: Field = {
    kind: 'field', id: 'size-px', label: '自定义字号', value: px === undefined ? '' : String(px), placeholder: `${TEXT_SIZE_PIXEL_RANGE.min}–${TEXT_SIZE_PIXEL_RANGE.max}`,
    commit: (typed) => {
      const text = typed.trim().replace(/px$/i, '').trim();
      const size = text === '' ? undefined : normalizeBoardTextSize(Number(text));
      if (size !== undefined) send({ do: 'size', size });
    },
  };
  return [choice, field];
}

const TEXT_ALIGN_NAMES: Readonly<Record<TextAlign, string>> = { left: '左对齐', center: '居中', right: '右对齐' };

export function textAlignChoice(items: readonly Worded[], { send }: Pick<Hands, 'send'>): Choice {
  return {
    kind: 'choice', id: 'text-align', label: '文字对齐', value: same(items.map(alignOf)) ?? null,
    options: (['left', 'center', 'right'] as const).map((align) => ({ value: align, label: TEXT_ALIGN_NAMES[align], icon: TEXT_ALIGN[align] })),
    pick: (align) => send({ do: 'text-align', align: align as TextAlign }),
  };
}

/** 粗体、斜体。打字时看打字的地方；不打字时是整段，一个字也没有就是灰的。 */
export function markActs(facts: Facts, look: Look, { send }: Pick<Hands, 'send'>): Act[] {
  const typing = look.mode === 'typing' || look.mode === 'cell';
  const targets = richTextTargets(look.items);
  if (!typing && targets.length === 0) return [];
  return (['bold', 'italic'] as const).map((mark) => {
    const able = targets.filter((element) => markCoverage(element.text, profileOf(element), mark).words);
    const last = able[able.length - 1];
    const on = typing ? facts.typed?.[mark] === true : last !== undefined && markCoverage(last.text, profileOf(last), mark).all;
    const disabled = typing ? facts.typed === null || !facts.typed.canMark || (mark === 'bold' && !facts.typed.canBold) : able.length === 0;
    return { kind: 'act', id: mark, label: mark === 'bold' ? '粗体' : '斜体', icon: mark, on, disabled, keys: keysLabel(facts, mark === 'bold' ? 'B' : 'I', { mod: true }), run: () => send({ do: 'mark', mark }) };
  });
}

/** 项目符号：只给一样（整段），或正在打的那几行。 */
export function listAct(facts: Facts, look: Look, { send }: Pick<Hands, 'send'>): Act | undefined {
  const typing = look.mode === 'typing' || look.mode === 'cell';
  const one = look.one !== undefined && isRichTextItem(look.one) ? look.one : undefined;
  if (typing ? facts.typed?.canList === false : one === undefined || !profileOf(one).lists) return undefined;
  const lines = one?.text.split('\n').filter((line) => line.trim() !== '') ?? [];
  const on = typing ? facts.typed?.list === true : lines.length > 0 && lines.every((line) => /^ *- /.test(line));
  return { kind: 'act', id: 'list', label: '项目符号', icon: 'list', on, disabled: typing ? facts.typed === null : lines.length === 0, run: () => send({ do: 'list' }) };
}

/** 「文字」那一层：字号；粗、斜、列表；对齐；整段贴一个链接。打字时粗斜、列表、链接已经在条上，不再摆一遍。 */
export function textRows(facts: Facts, look: Look, hands: Hands): Rows {
  const items = worded(look);
  if (items.length === 0) return [];
  const typing = look.mode === 'typing' || look.mode === 'cell';
  const linkable = !typing && look.one !== undefined && isRichTextItem(look.one);
  return rowsOf(
    sizeRow(items, hands),
    typing ? [] : [...markActs(facts, look, hands), listAct(facts, look, hands)],
    [textAlignChoice(items, hands)],
    linkable ? [{ kind: 'custom', id: 'link', mount: hands.draw.link('text') }] : [],
  );
}

/* ---- 箭头 ---- */

const LINE_NAMES: Readonly<Record<ArrowLineStyle, string>> = { solid: '实线', dashed: '虚线', flowing: '流动' };
const HEAD_NAMES: Readonly<Record<ArrowHeadKind, string>> = { none: '无', arrow: '箭头', circle: '圆点' };

/** 选中的全是箭头时：实线、虚线、流动，和两头各是什么。 */
export function arrowRows(look: Look, { send }: Pick<Hands, 'send'>): Rows {
  const arrows = look.items.filter((element): element is ArrowElement => element.type === 'arrow');
  if (arrows.length === 0 || arrows.length !== look.items.length) return [];
  const ends = (end: 'start' | 'end'): Choice => ({
    kind: 'choice', id: `head-${end}`, label: end === 'start' ? '起点' : '终点', value: same(arrows.map((arrow) => arrowHeads(arrow)[end === 'start' ? 0 : 1])) ?? null,
    options: ARROW_HEAD_KINDS.map((head) => ({ value: head, label: HEAD_NAMES[head], icon: HEAD[end][head] })), pick: (head) => send({ do: 'arrow-end', end, head: head as ArrowHeadKind }),
  });
  return [
    [{
      kind: 'choice', id: 'arrow-line', label: '线条', value: same(arrows.map(arrowLineStyle)) ?? null, options: ARROW_LINE_STYLES.map((style) => ({ value: style, label: LINE_NAMES[style], icon: LINE[style] })),
      pick: (style) => send({ do: 'arrow-line', style: style as ArrowLineStyle }),
    }],
    [ends('start'), ends('end')],
  ];
}

/* ---- 换形状、对齐几样 ---- */

export const BLOCK_KINDS: readonly BlockKind[] = [...BASIC_SHAPE_KINDS, ...MORE_SHAPE_KINDS, 'text'];
export const kindLabel = (kind: BlockKind): string => (kind === 'text' ? '文字' : SHAPE_KIND_LABELS[kind]);

/** 形状和文字能换成的样子，一排（箭头跟着一起选也行）；选了别的就没有。 */
export function kindRow(look: Look, { send }: Pick<Hands, 'send'>): Item[] {
  const items = withoutArrows(look.items);
  if (look.locked || !items.every(isKindChangeable)) return [];
  const now = same(items.filter(isKindChangeable).map(blockKindOf));
  return BLOCK_KINDS.map((kind): Act => ({ kind: 'act', id: `kind-${kind}`, label: kindLabel(kind), icon: kind === 'text' ? 'text' : shapeIcon(kind), on: kind === now, run: () => send({ do: 'kind', kind }) }));
}

const EDGE_NAMES: Readonly<Record<AlignEdge, string>> = { left: '左对齐', hcenter: '左右居中', right: '右对齐', top: '上对齐', vcenter: '上下居中', bottom: '下对齐' };

/** 几样对齐的六条边，加整理排列（`tidy`：至少两样能排）。 */
export function edgeRows(facts: Facts, tidy: boolean, { send }: Pick<Hands, 'send'>): Rows {
  const act = (edge: AlignEdge): Act => ({ kind: 'act', id: `edge-${edge}`, label: EDGE_NAMES[edge], icon: EDGE[edge], keys: keysLabel(facts, ALIGN_SHORTCUT_LETTERS[edge], { alt: true }), run: () => send({ do: 'edge', edge }) });
  return rowsOf([act('left'), act('hcenter'), act('right')], [act('top'), act('vcenter'), act('bottom')], [tidy && { kind: 'act', id: 'tidy', label: '整理排列', icon: TIDY, text: true, run: () => send({ do: 'tidy' }) }]);
}
