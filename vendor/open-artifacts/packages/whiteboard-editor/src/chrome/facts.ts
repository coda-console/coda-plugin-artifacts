// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 底边、选中条、右键各有什么，只看这里的一份快照（`Facts`），不碰页面和状态库；点了什么只交一条命令（`Do`），由接线的那层去办。
 * 所以每一种情形都能直接写成单测。
 */

import {
  arrowBoundsBox, elementBoundsWithTitle, isElementLocked, selectionChromeFor, showsTextPlaceholder, unionBounds, withoutLockedIdsUnlessAll,
  type ArrowHeadKind, type ArrowLineStyle, type BoardElement, type BoardInk, type BoardTextSize, type Box, type ColorScheme, type ElementId, type ElementMeasures,
  type FillColor, type HexColor, type InkColor, type TableAxis, type TableElement, type TextAlign,
} from '@openartifactsai/whiteboard-core';
import type { Mount } from '@openartifactsai/editor-kit/chrome';
import type { AlignEdge, ToolPick } from '../lib/tools.ts';
import type { BlockKind } from '../selection/kind-change.ts';
import type { LineKind, TableCellCommand } from '../services/actions.ts';
import type { LayerAction } from '../services/drawing-layers.ts';
import type { TextEditTarget } from '../state/selection.ts';

export interface Cell { table: ElementId; row: string; col: string }
export interface Point { x: number; y: number }

/** 选中的那一样能打开的链接。`inBoard`：是这块白板上的另一样，点了是带人过去。 */
export interface LinkFact { href: string; label: string; inBoard: boolean }

/** 正在打的那一格文字现在是什么样；选区还没落进去时整个是 null。 */
export interface Typed { bold: boolean; italic: boolean; list: boolean; link: boolean; canBold: boolean; canMark: boolean; canList: boolean }

export interface Facts {
  elements: readonly BoardElement[];
  inks: readonly BoardInk[];
  measures: ElementMeasures;
  /** 选中的，照选中的先后。 */
  ids: readonly ElementId[];
  editing: TextEditTarget | null;
  typed: Typed | null;
  /** 正在拖、转、拉大小、框选或裁剪：条先收着。 */
  busy: boolean;
  /** 有图层的图：选中的就是它（`layered`），或在里面选中了一层（`layer`，值是这一层现在不能做的几件）。 */
  layered: boolean;
  layer: Partial<Record<LayerAction, string>> | null;
  /** 选中的那张插图换得动画风，也没锁着。 */
  styled: boolean;
  /** 手里拿着的工具；笔的颜色、粗细，拿的是不是橡皮。 */
  tool: ToolPick & { ink: InkColor; width: number; erasing: boolean };
  links: readonly LinkFact[];
  /** 有标题的分区，按读的先后。 */
  sections: readonly { id: ElementId; title: string }[];
  /** 能不能进 `多选`：看旧版本时不能。 */
  many: boolean;
  undo: boolean;
  redo: boolean;
  editable: boolean;
  /** 手指（iPhone、iPad）。 */
  touch: boolean;
  apple: boolean;
  scheme: ColorScheme;
  letterKeys: boolean;
  wheelZooms: boolean;
  animateLines: boolean;
  /** 选中的这一样有面板可调。 */
  panel: boolean;
  /** 能不能跟助手说。 */
  say: boolean;
  /** 右键的粘贴为什么用不了；用得了是 null。 */
  noPaste: string | null;
  /** 选中的那张链接卡能换成什么样：拉大看里面，或收成小卡；别的是 null。 */
  card: 'look-inside' | 'shrink-card' | null;
}

/** 点了要办的一件事。 */
export type Do =
  // 底边
  | { do: 'take'; pick: ToolPick }
  | { do: 'put'; pick: ToolPick }
  | { do: 'ink'; color: InkColor }
  | { do: 'forget-ink'; color: HexColor }
  | { do: 'pen-width'; width: number }
  | { do: 'erase'; on: boolean }
  | { do: 'upload' }
  | { do: 'many' }
  | { do: 'undo' | 'redo' | 'fit' | 'zoom-in' | 'zoom-out' }
  // 颜色、线、文字
  | { do: 'fill'; color: FillColor | null }
  | { do: 'header'; color: FillColor | null }
  | { do: 'line'; of: LineKind; color: InkColor }
  | { do: 'no-border' }
  | { do: 'text-color'; color: InkColor }
  | { do: 'size'; size: BoardTextSize }
  | { do: 'text-align'; align: TextAlign }
  | { do: 'mark'; mark: 'bold' | 'italic' }
  | { do: 'list' }
  | { do: 'arrow-line'; style: ArrowLineStyle }
  | { do: 'arrow-end'; end: 'start' | 'end'; head: ArrowHeadKind }
  // 表格
  | { do: 'cell-fill'; cell: Cell; color: FillColor | null }
  | { do: 'cells'; cell: Cell; command: TableCellCommand }
  | { do: 'heat'; table: ElementId; axis: TableAxis; line: string }
  | { do: 'heat-color'; table: ElementId; axis: TableAxis; line: string; color: FillColor }
  // 整样东西
  | { do: 'kind'; kind: BlockKind }
  | { do: 'edge'; edge: AlignEdge }
  | { do: 'arrange'; to: 'front' | 'back' }
  | { do: 'layer'; action: LayerAction }
  | { do: 'edit'; id: ElementId }
  | { do: 'crop'; id: ElementId }
  | { do: 'open-link'; href: string }
  | { do: 'copy-link'; id: ElementId }
  | { do: 'look-inside' | 'shrink-card'; id: ElementId }
  | { do: 'tidy' | 'group' | 'ungroup' | 'duplicate' | 'delete' | 'lock' | 'cut' | 'copy' | 'zoom-selection' | 'panel' }
  // 整块
  | { do: 'paste'; at: Point | null }
  | { do: 'select-all' }
  | { do: 'go'; id: ElementId }
  /** `cell`: that table cell; otherwise what is at `at`, what is typed in or picked, or the board. */
  | { do: 'say'; at: Point | null; cell?: Cell }
  | { do: 'set'; what: 'letterKeys' | 'wheelZooms' | 'animateLines'; on: boolean };

/** 要自己画的几块（`blocks.tsx`）。 */
export interface Draws {
  /** 贴链接：整段文字、正在打的选区，或一张图。 */
  link(on: 'text' | 'typed' | 'image'): Mount;
  stickers(): Mount;
  /** 「文件」那一层：最近改过的几个，点一个放到板上。 */
  files(): Mount;
  /** 拿一种新颜色，加进大家共用的。 */
  mix(): Mount;
  /** 一张图的各层；`at` 是指着哪，那里的几层排前面。 */
  layers(at: Point | null): Mount;
  /** 一张插图的几种画风。 */
  looks(): Mount;
}

/** 点了怎么办、自己画的怎么画：两样都由接线的那层给。 */
export interface Hands { send(what: Do): void; draw: Draws }

/* ---- 选中的是什么 ---- */

export type What = 'note' | 'shape' | 'text' | 'arrow' | 'table' | 'image' | 'video' | 'section' | 'drawing' | 'sticker' | 'html' | 'timer' | 'link';

export function whatIs(element: BoardElement): What {
  switch (element.type) {
    case 'container': return 'section';
    case 'stroke': return 'drawing';
    case 'image': return element.video !== undefined ? 'video' : 'image';
    default: return element.type;
  }
}

export interface Look {
  /** one 一样；many 几样；typing 在便签、形状、文字里打字；cell 在表格的一格里打字；layer 图里的一层。 */
  mode: 'one' | 'many' | 'typing' | 'cell' | 'layer';
  /** 选中的全部，照画面上的先后。 */
  all: readonly BoardElement[];
  /** 改得动的那些；全锁着时是全部。 */
  items: readonly BoardElement[];
  /** 选中的都锁着。 */
  locked: boolean;
  /** 只选中一样时的那一样。 */
  one: BoardElement | undefined;
  cell: Cell | undefined;
}

function chosen(facts: Pick<Facts, 'ids' | 'elements'>): BoardElement[] {
  const ids = new Set(facts.ids);
  return facts.elements.filter((element) => ids.has(element.id));
}

function lookOf(facts: Facts, all: readonly BoardElement[], mode: Look['mode'], cell?: Cell): Look {
  const kept = withoutLockedIdsUnlessAll(facts.elements, new Set(all.map((element) => element.id)));
  return { mode, all, items: all.filter((element) => kept.has(element.id)), locked: all.every(isElementLocked), one: all.length === 1 ? all[0] : undefined, cell };
}

/** 选中的能做什么，不管条该不该出（右键用）；什么也没选中是 null。 */
export function chosenLook(facts: Facts): Look | null {
  const all = chosen(facts);
  if (all.length === 0) return null;
  return lookOf(facts, all, all.length > 1 ? 'many' : facts.layer !== null && facts.editable ? 'layer' : 'one');
}

/** 选中条该照什么出；不该出是 null：正在拖、箭头上打字、刚开始打还只有占位的字、手里拿着别的工具。 */
export function barLook(facts: Facts): Look | null {
  const all = chosen(facts);
  if (all.length === 0 || facts.busy) return null;
  const { editing } = facts;
  const [first] = all;
  if (!facts.editable) return null;
  if (editing !== null) {
    if (editing.kind === 'arrow-label' || all.length !== 1 || first!.id !== editing.id || !selectionChromeFor(first!.type, 'typing', { tool: facts.tool.tool }).bar) return null;
    if (editing.kind === 'cell') return lookOf(facts, all, 'cell', { table: editing.id, row: editing.row, col: editing.col });
    return editing.formatted !== true && showsTextPlaceholder(first!) ? null : lookOf(facts, all, 'typing');
  }
  return all.every((element) => selectionChromeFor(element.type, 'selected', { tool: facts.tool.tool }).bar) ? chosenLook(facts) : null;
}

/** 选中的在白板上占多大：转过的外框、分区的标题、箭头走的线都算。 */
export function chosenBounds(facts: Pick<Facts, 'ids' | 'elements' | 'measures'>, zoom: number): Box | undefined {
  const byId = new Map(facts.elements.map((element) => [element.id, element]));
  return unionBounds(chosen(facts).flatMap((element) => {
    const box = element.type === 'arrow' ? arrowBoundsBox(element, byId, facts.measures) : elementBoundsWithTitle(element, facts.measures, 'editor', zoom);
    return box ? [box] : [];
  }));
}

/** 都一样的那个值，不一样是 undefined。 */
export function same<T>(values: readonly T[]): T | undefined {
  return values.every((value) => value === values[0]) ? values[0] : undefined;
}

export function tableAt(facts: Facts, cell: Cell | undefined): TableElement | undefined {
  const table = cell && facts.elements.find((element) => element.id === cell.table);
  return table?.type === 'table' && cell !== undefined && table.rows[cell.row] !== undefined && table.cols[cell.col] !== undefined ? table : undefined;
}
