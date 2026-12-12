// 已修改（Coda Artifacts）：将白板编辑器文案改为中文。见 vendor/open-artifacts/CHANGES.md。
/**
 * Pure parts of picking a drawing's layers (see `services/drawing-layers.ts`):
 * which drawings have pickable layers, where a board point falls in a
 * drawing, where a layer's frame goes, when an edit must wait, and what is
 * said and shown.
 */

import { DRAWING_STYLES, drawingPlacement, type ImageCrop, type LayerBox } from '@openartifactsai/whiteboard-core';
import type { SyncStatus } from '../state/board.ts';

/** The drawing styles whose drawings offer their layers (all but `plain`). */
const LAYERED_STYLES: ReadonlySet<string> = new Set(DRAWING_STYLES.filter((style) => style !== 'plain'));

/** True when a drawing in `style` offers its layers. */
export function isLayeredStyle(style: string | undefined): boolean {
  return style !== undefined && LAYERED_STYLES.has(style);
}

/** A press within this long after picking ended on the same drawing does not pick again. */
export const LAYER_REENTRY_GRACE_MS = 700;
/** The same refusal is shown at most once in this long. */
export const LAYER_REFUSAL_GAP_MS = 1500;
/** An edit waits when the last one is still unsaved after this long. */
export const LAYER_UNSAVED_AFTER_MS = 3000;
/** Most layers the context menu offers under the pointer. */
export const LAYERS_UNDER_POINTER = 4;

/** Why a layer edit cannot run now (a locked drawing is refused with the board's usual message). */
export type LayerRefusal = 'gone' | 'last' | 'long' | 'unread' | 'offline' | 'unsaved';

/** Where the board stands, for {@link layerEditWait}. */
export interface LayerSaveFacts {
  status: SyncStatus;
  /** Local changes the store has not acknowledged. */
  pending: number;
  online: boolean;
  /** When this page last wrote a layer edit (ms), if it is not yet known to be saved. */
  wroteAt: number | undefined;
  now: number;
}

/** Whether a layer edit must wait: the board is offline, or the last edit is still unsaved after a while. */
export function layerEditWait(facts: LayerSaveFacts): 'offline' | 'unsaved' | undefined {
  if (!facts.online || facts.status !== 'ready') return 'offline';
  return facts.wroteAt !== undefined && facts.pending > 0 && facts.now - facts.wroteAt > LAYER_UNSAVED_AFTER_MS ? 'unsaved' : undefined;
}

/** The parts of an image a drawing's placement needs. */
export interface DrawingFrame {
  x: number;
  y: number;
  w: number;
  h: number;
  turn?: number;
  crop?: ImageCrop;
}

/** A board point in a drawing's viewBox units (the drawing has viewBox `size`). */
export function drawingPointAt(frame: DrawingFrame, size: readonly [number, number], point: { x: number; y: number }): [number, number] {
  const radians = (-(frame.turn ?? 0) * Math.PI) / 180;
  const [cx, cy] = [frame.x + frame.w / 2, frame.y + frame.h / 2];
  const [dx, dy] = [point.x - cx, point.y - cy];
  const local = [cx + dx * Math.cos(radians) - dy * Math.sin(radians) - frame.x, cy + dx * Math.sin(radians) + dy * Math.cos(radians) - frame.y] as const;
  const place = drawingPlacement(frame.w, frame.h, size, frame.crop);
  return [(local[0] - place.x) / place.scale, (local[1] - place.y) / place.scale];
}

/** A press's reach (board units) in a drawing's viewBox units. */
export function drawingSlop(frame: DrawingFrame, size: readonly [number, number], slop: number): number {
  return slop / drawingPlacement(frame.w, frame.h, size, frame.crop).scale;
}

/**
 * A layer's frame on the board, before the drawing's turn (which turns it
 * about the drawing's center), cut to what the drawing shows;
 * `undefined` when none of it shows.
 */
export function layerFrameBox(frame: DrawingFrame, size: readonly [number, number], box: LayerBox): { x: number; y: number; w: number; h: number } | undefined {
  const place = drawingPlacement(frame.w, frame.h, size, frame.crop);
  const left = Math.max(0, place.x + box[0] * place.scale);
  const top = Math.max(0, place.y + box[1] * place.scale);
  const right = Math.min(frame.w, place.x + box[2] * place.scale);
  const bottom = Math.min(frame.h, place.y + box[3] * place.scale);
  return right > left && bottom > top ? { x: frame.x + left, y: frame.y + top, w: right - left, h: bottom - top } : undefined;
}

/** A layer's name as a label: starting with a capital. */
export function layerLabel(name: string): string {
  return name.charAt(0).toLocaleUpperCase() + name.slice(1);
}

/** A layer's name inside a sentence, kept apart from the text around it. */
function spokenName(name: string): string {
  return '⁨' + layerLabel(name) + '⁩';
}

/** What is said and shown about layers. */
export const LAYER_MESSAGES = {
  layers: '图层',
  menu: '图层操作',
  list: '绘图图层',
  select: '选择图层',
  all: '所有图层',
  forward: '上移一层',
  backward: '下移一层',
  hide: '隐藏',
  show: '显示',
  whole: '该操作会作用于整幅图。',
  held: '该操作需要选中整幅图，请先按 Esc。',
  ended: '已选中整幅图',
  atFront: '此图层已在最上层。',
  atBack: '此图层已在最下层。',
  nothingOver: '此图层上方没有内容。',
  nothingUnder: '此图层下方没有内容。',
  refused: {
    gone: '此图层已更改或移除，操作未执行。',
    last: '这是唯一可见的图层。',
    long: '绘图空间不足。',
    unread: '无法修改此图层。',
    offline: '离线时无法修改图层。',
    unsaved: '上次更改尚未保存，请稍后重试。',
  } satisfies Record<LayerRefusal, string>,
} as const;

/** Said when a layer is picked: "{name}, layer {n} of {of}, selected". */
export function layerSelectedMessage(name: string, n: number, of: number): string {
  return `已选择${spokenName(name)}，第 ${String(n)} 层，共 ${String(of)} 层`;
}

/** The picked layer's name on its button. */
export function layerNameLabel(name: string): string {
  return `图层 · ${spokenName(name)}`;
}

/** Said when a layer is hidden. */
export function layerHiddenMessage(name: string): string {
  return `已隐藏${spokenName(name)}`;
}

/** Said when a hidden layer is shown and picked. */
export function layerShownMessage(name: string, n: number, of: number): string {
  return `已显示并选择${spokenName(name)}，第 ${String(n)} 层，共 ${String(of)} 层`;
}

/** How a layer moved. */
export type LayerStep = 'front' | 'back' | 'forward' | 'backward';

/** Said when a layer moved. */
export function layerMovedMessage(name: string, step: LayerStep): string {
  const how = { front: '已置顶', back: '已置底', forward: '已上移一层', backward: '已下移一层' }[step];
  return `${spokenName(name)} ${how}`;
}

/** Undo labels of layer edits. */
export const LAYER_EDIT_LABELS: Readonly<Record<LayerStep | 'hide' | 'show', string>> = {
  front: '图层置顶',
  back: '图层置底',
  forward: '图层上移',
  backward: '图层下移',
  hide: '隐藏图层',
  show: '显示图层',
};
