// 已修改（Coda Artifacts）：从原来的菜单组件里拆出来，只留「在哪里、对着什么」打开；菜单里有什么在 chrome/menus.ts，由界面外框画。看旧版本时不出菜单；右键点在选中的边上也算点中它；长按打开以后，浏览器补来的那一下点击不算。多选时不出菜单。见 vendor/open-artifacts/CHANGES.md。
/**
 * When the board's context menu opens and what it is about: a right-click,
 * a finger's or stylus's long press, the Menu key and ⇧F10. What it holds
 * and how it is drawn is up to who listens ({@link onContextMenu}).
 */

import { expandSelectionToGroups, hitSlop, type ElementId } from '@openartifactsai/whiteboard-core';
import { surfaceRef } from '../canvas/surface.ts';
import { screenToBoard, type Point } from '../lib/camera.ts';
import { useInteraction } from '../selection/store.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { lookingBack } from '../state/looking-back.ts';
import { useSelection } from '../state/selection.ts';
import { useTool } from '../state/tool.ts';
import { elementIdAt } from '../tools/gesture.ts';
import { isTouchScreenPen } from '../tools/pen-input.ts';
import { pickingMany } from '../tools/many.ts';
import { isTypingTarget } from '../tools/select.ts';
import { TOUCH_LONG_PRESS_MS, movedPastTouchSlop } from '../tools/touch.ts';
import { boardElements } from './actions.ts';
import { rightClickWhilePicked } from './drawing-layers.ts';
import { contentBounds } from './navigation.ts';

/** A table cell the menu was opened on. */
export interface MenuCell {
  table: ElementId;
  row: string;
  col: string;
}

/** Where the menu opens and what it is about. */
export interface MenuRequest {
  /** Viewport (client) pixels. */
  at: Point;
  kind: 'board' | 'items';
  /** Board point under the press (paste lands there). */
  board: Point | null;
  /** The table cell under the press, if any. */
  cell: MenuCell | null;
  /** Opened from the keyboard: its first item takes focus. */
  keyboard?: boolean;
}

let open: ((request: MenuRequest) => void) | null = null;

/** Who shows the menu; returns a function that stops. */
export function onContextMenu(show: (request: MenuRequest) => void): () => void {
  open = show;
  return () => {
    if (open === show) open = null;
  };
}

export function openContextMenu(request: MenuRequest): void {
  open?.(request);
}

/** The table cell under a DOM node (table views mark cells with `data-wb-row` and `data-wb-col`). */
function cellAt(node: Element | null): { row: string; col: string } | undefined {
  const cell = node?.closest<HTMLElement>('[data-wb-row][data-wb-col]');
  const row = cell?.dataset.wbRow;
  const col = cell?.dataset.wbCol;
  return row !== undefined && col !== undefined ? { row, col } : undefined;
}

/** True when a board point lies within the selection's bounds, or a few pixels off: a straight arrow has no height, and what covers a selected one is not the arrow itself. */
function insideSelection(point: Point): boolean {
  const ids = new Set(useSelection.getState().ids);
  const bounds = contentBounds(boardElements().filter((element) => ids.has(element.id)));
  const slop = hitSlop('mouse', useCamera.getState().camera.zoom);
  return bounds !== undefined && point.x >= bounds.x - slop && point.x <= bounds.x + bounds.w + slop && point.y >= bounds.y - slop && point.y <= bounds.y + bounds.h + slop;
}

/**
 * Opens the menu for a press at client coordinates on `target`: an item
 * there is selected first (with its group), a press on empty board outside
 * the selection clears it.
 */
export function openContextMenuAt(client: Point, target: Element | null): void {
  const rect = surfaceRef.current?.getBoundingClientRect();
  const board = rect ? screenToBoard(useCamera.getState().camera, { x: client.x - rect.left, y: client.y - rect.top }) : null;
  const selection = useSelection.getState();
  const byId = useBoard.getState().byId;
  const id = elementIdAt(target);
  let kind: MenuRequest['kind'] = 'board';
  let cell: MenuCell | null = null;
  if (board !== null && id !== null && id === selection.layer?.el) rightClickWhilePicked(board);
  if (id !== null && byId.has(id)) {
    if (!selection.ids.includes(id)) selection.select([...expandSelectionToGroups(boardElements(), new Set([id]), selection.ids)]);
    kind = 'items';
    const found = byId.get(id)?.type === 'table' ? cellAt(target) : undefined;
    if (found) cell = { table: id, ...found };
  } else if (selection.ids.length > 0 && board !== null && insideSelection(board)) {
    kind = 'items';
  } else if (selection.ids.length > 0) {
    selection.clear();
  }
  openContextMenu({ at: client, kind, board, cell });
}

/** How long after the finger lifts the browser may still send that press's click, ms. */
const LATE_CLICK_MS = 400;

/** The menu opens under the finger that just lifted, and the click the browser makes of that press would land on a row of it: that one click is swallowed. */
function swallowClick(): void {
  const stop = (): void => {
    clearTimeout(timer);
    window.removeEventListener('click', onClick, { capture: true });
    window.removeEventListener('pointerdown', stop, { capture: true });
  };
  const onClick = (event: MouseEvent): void => {
    event.preventDefault();
    event.stopImmediatePropagation();
    stop();
  };
  const timer = setTimeout(stop, LATE_CLICK_MS);
  window.addEventListener('click', onClick, { capture: true });
  // Another finger down: from here on clicks are the person's.
  window.addEventListener('pointerdown', stop, { capture: true });
}

/** Listens for right-clicks and long-presses under `root`; returns a function that stops. */
export function listenForMenu(root: HTMLElement): () => void {
  /** A touch press that may become a long press; `held` once it lasted long enough. */
  let press: { id: number; at: Point; target: Element | null; held: boolean; pen: boolean; timer: ReturnType<typeof setTimeout> } | null = null;
  // When a long press last opened the menu; never yet (0 would swallow right-clicks in the page's first second).
  let longPressAt = Number.NEGATIVE_INFINITY;
  const cancel = (): void => {
    if (press) clearTimeout(press.timer);
    press = null;
  };
  const ownsTarget = (target: EventTarget | null): target is Element =>
    target instanceof Element && target.closest('[data-wb-chrome]') === null && !isTypingTarget(target);

  const onContextMenu = (event: MouseEvent): void => {
    if (!ownsTarget(event.target)) return;
    event.preventDefault();
    // A touch long-press opens it when the finger lifts (touch browsers also send `contextmenu`).
    if (press !== null || performance.now() - longPressAt < 1000 || lookingBack() || pickingMany()) return;
    openContextMenuAt({ x: event.clientX, y: event.clientY }, event.target);
  };
  const onDown = (event: PointerEvent): void => {
    cancel();
    // A stylus on a touch screen holds like a finger, but only on empty board (where the select tool shows the hold ring).
    const pen = isTouchScreenPen(event);
    if ((event.pointerType !== 'touch' && !pen) || !event.isPrimary || !ownsTarget(event.target) || lookingBack() || pickingMany()) return;
    if (useTool.getState().tool !== 'select' || useTool.getState().commentMode) return;
    const current = {
      id: event.pointerId,
      at: { x: event.clientX, y: event.clientY },
      target: event.target,
      held: false,
      pen,
      timer: setTimeout(() => {
        current.held = true;
      }, TOUCH_LONG_PRESS_MS),
    };
    press = current;
  };
  const onMove = (event: PointerEvent): void => {
    // Moving after the hold drags the picked-up item instead (see `tools/touch.ts`).
    if (press && event.pointerId === press.id && movedPastTouchSlop(press.at, { x: event.clientX, y: event.clientY })) cancel();
  };
  const onEnd = (event: PointerEvent): void => {
    if (!press || event.pointerId !== press.id) return;
    const { held, at, target, pen } = press;
    cancel();
    if (!held || event.type !== 'pointerup' || (pen && useInteraction.getState().holdRing === null)) return;
    longPressAt = performance.now();
    swallowClick();
    openContextMenuAt(at, target);
  };

  root.addEventListener('contextmenu', onContextMenu, { capture: true });
  root.addEventListener('pointerdown', onDown, { capture: true });
  root.addEventListener('pointermove', onMove, { capture: true });
  root.addEventListener('pointerup', onEnd, { capture: true });
  root.addEventListener('pointercancel', onEnd, { capture: true });
  return () => {
    cancel();
    root.removeEventListener('contextmenu', onContextMenu, { capture: true });
    root.removeEventListener('pointerdown', onDown, { capture: true });
    root.removeEventListener('pointermove', onMove, { capture: true });
    root.removeEventListener('pointerup', onEnd, { capture: true });
    root.removeEventListener('pointercancel', onEnd, { capture: true });
  };
}
