// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 底边、选中条、右键里点了一颗以后真正办的事：`facts.ts` 的每一条 `Do` 各对着白板现成的一个动作。
 * 改内容的每一条都是撤销一步，做不了的由动作自己说原因。
 */

import {
  DEFAULT_ARROW_LENGTH, LINK_CARD_SIZE, createElementId, defaultShapeSize, tableRowHeights, tableWidth, cellPart, TEXT_PART, textParts, type ArrowElement, type BoardElement, type Box, type ElementId, type LinkElement,
} from '@openartifactsai/whiteboard-core';
import { linkFolder, setWheelZooms } from '@openartifactsai/editor-kit';
import type { Chrome, FileRow } from '@openartifactsai/editor-kit/chrome';
import { sayAbout, type SayTarget } from '../collab/say.ts';
import { pickedLayerPart } from '../collab/layer-spot.ts';
import { typedPick } from '../collab/say-words.ts';
import { screenToBoard } from '../lib/camera.ts';
import { waitForFileChoice } from '../lib/file-choice.ts';
import { freeSpot, takenBoxes } from '../lib/free-spot.ts';
import type { ToolPick } from '../lib/tools.ts';
import {
  alignSelectionTo, arrangeSelection, boardElements, deleteSelection, duplicateSelectionNow, groupSelection, runTableCellCommand, selectedIds, setArrowHead, setArrowLineStyle, setBlockKind,
  setFillColor, setLineColor, setShapeBorder, setShapeFill, setTableHeader, setTextAlign, setTextColor, setTextSize, tidySelection, toggleLockSelection, ungroupSelection,
} from '../services/actions.ts';
import { copySelectionCommand, pasteFromMenu } from '../services/clipboard.ts';
import { addBoardInk, redo, removeBoardInk, undo } from '../services/commands.ts';
import { runLayerAction } from '../services/drawing-layers.ts';
import { insertFiles } from '../services/files.ts';
import { selectEverything } from '../services/keyboard.ts';
import { copyElementLink, openLink } from '../services/link-card.ts';
import { LOOK_SIZE, lookInside, shrinkCard } from '../services/link-size.ts';
import { canLookInside } from '../services/file-card.ts';
import { maybeSession } from '../services/session.ts';
import { relativeHref } from '../lib/file-href.ts';
import { fitBoard, fitSelection, goToSection, revealBox, showPut } from '../services/navigation.ts';
import { pickTableHeatColor, setTableCellFill, toggleTableLineHeat } from '../services/table-edits.ts';
import { toggleTypedList, toggleTypedMark } from '../services/text-format.ts';
import { toggleSelectionBullets, toggleSelectionMark } from '../services/text-marks.ts';
import { zoomStep } from '../services/viewport.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { currentMeasures } from '../state/measures.ts';
import { usePreferences } from '../state/preferences.ts';
import { useSelection } from '../state/selection.ts';
import { useTool, type StickerChoice } from '../state/tool.ts';
import { DEFAULT_PLACE_SIZE, NOTE_TEMPLATE_SIZE, createContainer, createNoteAt, createShapeAt, createTableAt, createTextAt, placeElement } from '../tools/place.ts';
import { placeSticker } from '../tools/sticker.ts';
import { startMany } from '../tools/many.ts';
import type { Do } from './facts.ts';
import { panelOf } from './panel-of.ts';
import { kindLabel } from './rows.ts';

/** 能传进白板的图片和视频。 */
export const PICTURE_ACCEPT = 'image/png,image/jpeg,image/gif,image/webp,image/svg+xml,image/avif,image/bmp';

/** 放下一样时和别的东西隔开多少。 */
const PUT_GAP = 24;
/** 还没有字的文字大概占多大，只用来找空处。 */
const TEXT_SPOT = { w: 200, h: 28 };
const ARROW_SPOT = { w: DEFAULT_ARROW_LENGTH, h: 24 };
const STICKER_SPOT = { w: 64, h: 64 };

const picked = (): ElementId[] => [...useSelection.getState().ids];

/** 「说一句」说的是什么：打着字时是选中的那几个字（只放着光标的一格是这一格），别的照选中的、点的地方。 */
/** 「说一句」说的是哪儿：点着的格子、画面上的一点，不然就是手上选着的。 */
export function sayTarget({ at, cell }: Pick<Extract<Do, { do: 'say' }>, 'at' | 'cell'>): SayTarget {
  if (cell) return { kind: 'part', id: cell.table, part: cellPart(cell.row, cell.col), words: null };
  if (at !== null) return { kind: 'point', point: at };
  const layer = pickedLayerPart();
  if (layer) return { kind: 'part', ...layer, words: null };
  const { editing } = useSelection.getState();
  if (editing?.kind === 'cell') {
    const part = cellPart(editing.row, editing.col);
    return { kind: 'part', id: editing.id, part, words: typedPick(editing.id, part) };
  }
  const element = editing?.kind === 'element' ? useBoard.getState().byId.get(editing.id) : undefined;
  const words = element && textParts(element).includes(TEXT_PART) ? typedPick(element.id, TEXT_PART) : null;
  if (element && words) return { kind: 'part', id: element.id, part: TEXT_PART, words };
  const ids = [...selectedIds()];
  return ids.length > 0 ? { kind: 'elements', ids } : { kind: 'board' };
}

/** 眼前那一片，白板上的长度；浮着的东西压住的地方不算。 */
function viewBox(): Box {
  const { camera, width, height, insets } = useCamera.getState();
  const from = screenToBoard(camera, { x: insets.left, y: insets.top });
  const to = screenToBoard(camera, { x: Math.max(insets.left + 1, width - insets.right), y: Math.max(insets.top + 1, height - insets.bottom) });
  return { x: from.x, y: from.y, w: to.x - from.x, h: to.y - from.y };
}

function spotFor(size: { w: number; h: number }): Box & { seen: boolean } {
  const view = viewBox();
  return { ...freeSpot(size, view, takenBoxes(boardElements(), view, currentMeasures(), useCamera.getState().camera.zoom), PUT_GAP), ...size };
}

const center = (box: Box): { x: number; y: number } => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });

function arrowAt(box: Box): ArrowElement {
  const y = box.y + box.h / 2;
  return { type: 'arrow', id: createElementId(), from: [box.x, y], to: [box.x + box.w, y], head: 'end', dash: false, color: useTool.getState().ink };
}

/** 手指点一下要放的那一样：占多大，放在那块空处上是什么样。 */
function newElement(pick: ToolPick): { size: { w: number; h: number }; at(box: Box): BoardElement } | undefined {
  switch (pick.tool) {
    case 'note': return { size: { w: NOTE_TEMPLATE_SIZE, h: NOTE_TEMPLATE_SIZE }, at: (box) => createNoteAt(center(box)) };
    case 'text': return { size: TEXT_SPOT, at: (box) => ({ ...createTextAt(box), x: box.x, y: box.y }) };
    case 'shape': return { size: defaultShapeSize(pick.kind ?? 'rounded'), at: (box) => createShapeAt(pick.kind ?? 'rounded', center(box)) };
    case 'container': return { size: DEFAULT_PLACE_SIZE, at: (box) => createContainer(box) };
    case 'arrow': return { size: ARROW_SPOT, at: arrowAt };
    case 'table': {
      const table = createTableAt({ x: 0, y: 0 });
      const size = { w: tableWidth(table), h: tableRowHeights(table).reduce((sum, height) => sum + height, 0) };
      return { size, at: (box) => ({ ...table, x: Math.round(box.x), y: Math.round(box.y) }) };
    }
    default: return undefined;
  }
}

/** 放在眼前离中间最近的一块空处；一块也没有就放在下面，把画面挪过去。 */
export function putOnBoard(pick: ToolPick): void {
  const what = newElement(pick);
  if (what === undefined) return;
  const box = spotFor(what.size);
  const element = what.at(box);
  if (!placeElement(element, { label: element.type === 'arrow' ? '绘制箭头' : '添加' })) return;
  if (!box.seen) revealBox(box);
}

/** 把工作目录里的一份文件放到眼前的空处：照片直接是看得见画面的大卡，别的是小卡（拉大看得到里面）。 */
export function putFile(file: FileRow): void {
  const little: LinkElement = { type: 'link', id: createElementId(), x: 0, y: 0, href: relativeHref(linkFolder(maybeSession()?.links), file.path), title: file.name };
  const size = file.big && canLookInside(little) ? LOOK_SIZE : undefined;
  const box = spotFor(size ?? LINK_CARD_SIZE);
  if (!placeElement({ ...little, ...size, x: Math.round(box.x), y: Math.round(box.y) }, { label: '放文件' })) return;
  if (!box.seen) showPut(box);
}

export function putSticker(choice: StickerChoice): void {
  const box = spotFor(STICKER_SPOT);
  const id = placeSticker(choice, center(box));
  const sticker = id === undefined ? undefined : useBoard.getState().byId.get(id);
  if (sticker?.type !== 'sticker') return;
  useSelection.getState().select([sticker.id]);
  if (!box.seen) revealBox({ x: sticker.x, y: sticker.y, w: sticker.w, h: sticker.h });
}

/** 拿起画笔，已经拿着就不再拿一次（再拿一次会把橡皮放下）。 */
function holdPen(): void {
  if (useTool.getState().tool !== 'pen') useTool.getState().pick({ tool: 'pen' });
}

/**
 * 选图片上传。iPhone 上点选择器外面收掉它的那一下会落到页面上，由 `waitForFileChoice` 吞掉。
 * 回答打开它的函数和拆掉的函数。
 */
export function picturePicker(host: HTMLElement): { open(): void; destroy(): void } {
  const input = host.ownerDocument.createElement('input');
  Object.assign(input, { type: 'file', accept: PICTURE_ACCEPT, multiple: true, hidden: true });
  input.setAttribute('data-wb-picture-input', '');
  host.append(input);
  let stop = (): void => undefined;
  const life = new AbortController();
  input.addEventListener('change', () => {
    stop();
    const files = [...(input.files ?? [])];
    input.value = '';
    if (files.length > 0) void insertFiles(files);
  }, { signal: life.signal });
  return {
    open() {
      stop();
      input.click();
      if (!window.matchMedia('(any-pointer: coarse)').matches) return;
      stop = waitForFileChoice({ input, host: window, inPanel: () => false, tapsDismiss: CSS.supports('-webkit-touch-callout', 'none'), close: () => undefined, over: () => undefined });
    },
    destroy() {
      life.abort();
      stop();
      input.remove();
    },
  };
}

export function createSend(chrome: Chrome, upload: () => void): (what: Do) => void {
  return (what) => {
    const typing = useSelection.getState().editing !== null;
    switch (what.do) {
      case 'take': return useTool.getState().pick(what.pick);
      case 'put':
        chrome.went();
        return putOnBoard(what.pick);
      case 'ink':
        holdPen();
        return useTool.getState().setInk(what.color);
      case 'forget-ink':
        removeBoardInk(what.color);
        return useTool.getState().setInk('ink');
      case 'pen-width':
        holdPen();
        return useTool.getState().setPenWidth(what.width);
      case 'erase':
        holdPen();
        return useTool.getState().setErasing(what.on);
      case 'upload':
        chrome.close();
        return upload();
      case 'undo': return undo();
      case 'redo': return redo();
      case 'many': return startMany();
      case 'fit': return fitBoard();
      case 'zoom-in': return zoomStep(1);
      case 'zoom-out': return zoomStep(-1);

      case 'fill': return void (what.color === null ? setShapeFill('none') : setFillColor(what.color));
      case 'header': return void setTableHeader(what.color);
      case 'line': return void setLineColor(what.color, what.of);
      case 'no-border': return void setShapeBorder(null);
      case 'text-color': return void setTextColor(what.color);
      case 'size': return void setTextSize(what.size);
      case 'text-align': return void setTextAlign(what.align);
      case 'mark': return void (typing ? toggleTypedMark(what.mark) : toggleSelectionMark(what.mark));
      case 'list': return typing ? toggleTypedList() : toggleSelectionBullets();
      case 'arrow-line': return void setArrowLineStyle(what.style);
      case 'arrow-end': return void setArrowHead(what.end, what.head);

      case 'cell-fill': return void setTableCellFill(what.cell.table, [{ row: what.cell.row, col: what.cell.col }], what.color ?? '');
      case 'cells': return void runTableCellCommand(what.cell.table, what.cell, what.command);
      case 'heat': return void toggleTableLineHeat(what.table, what.axis, what.line);
      case 'heat-color': return void pickTableHeatColor(what.table, what.axis, what.line, what.color);

      case 'kind': return void setBlockKind(what.kind, kindLabel(what.kind));
      case 'edge': return void alignSelectionTo(what.edge);
      case 'arrange': return void arrangeSelection(what.to);
      case 'layer': return void runLayerAction(what.action);
      case 'edit': return useSelection.getState().edit({ kind: 'element', id: what.id });
      case 'crop': return useSelection.getState().setCropping(what.id);
      case 'open-link': return void openLink(what.href);
      case 'copy-link': return void copyElementLink(what.id);
      case 'look-inside': return void lookInside(what.id);
      case 'shrink-card': return void shrinkCard(what.id);
      case 'tidy': return void tidySelection();
      case 'group': return void groupSelection();
      case 'ungroup': return void ungroupSelection();
      case 'duplicate': return void duplicateSelectionNow();
      case 'delete': return void deleteSelection();
      case 'lock': return void toggleLockSelection();
      case 'cut': return void copySelectionCommand('cut');
      case 'copy': return void copySelectionCommand('copy');
      case 'zoom-selection': return fitSelection();
      case 'panel': {
        const [id] = picked();
        return id === undefined ? undefined : panelOf(id)?.();
      }

      case 'paste': return void pasteFromMenu(what.at);
      case 'select-all': return selectEverything();
      case 'go': return goToSection(what.id);
      case 'say': return void sayAbout(sayTarget(what));
      case 'set':
        if (what.what === 'letterKeys') return usePreferences.getState().setLetterKeys(what.on);
        if (what.what === 'animateLines') return usePreferences.getState().setAnimateLines(what.on);
        return setWheelZooms(what.on);
    }
  };
}

/** 加一种大家共用的颜色，并换成它。 */
export function mixInk(color: Parameters<typeof addBoardInk>[0]): void {
  addBoardInk(color);
  holdPen();
  useTool.getState().setInk(color);
}
