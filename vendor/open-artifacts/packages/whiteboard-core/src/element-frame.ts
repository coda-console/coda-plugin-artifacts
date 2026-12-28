// 已修改（Coda Artifacts）：新增文件。元素的位置、大小、角度存下来是什么样：规整和方案里的现成算法用同一份。见 vendor/open-artifacts/CHANGES.md。
/**
 * What is kept of an element's place, size and angle, and how big it is when nothing has to be measured.
 *
 * `normalize.ts` keeps elements by these. They stand apart from it because the proposals' kit asks them too, in a worker
 * with nothing of the browser left: this file is packed by itself (`plugin/lib/oa/board-rules.mjs`), so it needs no page
 * and reaches no further than `schema.ts`, `table.ts` and `protocol`'s link-target.
 */
import { parseLink } from '@openartifactsai/protocol/link-target';
import {
  BIG_LINK_LIMITS,
  COORDINATE_LIMIT,
  DEFAULT_STICKER_SIZE,
  LINK_CARD_SIZE,
  MAX_ELEMENT_SIZE,
  MAX_NOTE_TILT,
  MIN_ELEMENT_SIZE,
  TIMER_HEIGHT,
  TIMER_WIDTH,
  isRotatableElement,
  normalizeBoardTextSize,
  normalizeTurnDegrees,
  type BoardElement,
} from './schema.ts';
import type { Size } from './image-crop.ts';
import { clampColumnWidth, toFiniteNumber } from './table.ts';

/** Anything read from JSON. */
type Loose = Record<string, unknown>;

/** `value` clamped to `[min, max]`, or `undefined` when it is not a finite number. */
export function clampFiniteNumber(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  return Math.min(max, Math.max(min, value));
}

/** The size an element is given when it comes without one. Types not here store none (a link card may: {@link keptSize}). */
const FRESH_SIZES: Readonly<Record<string, Size>> = {
  note: { w: 180, h: 180 },
  shape: { w: 240, h: 160 },
  container: { w: 480, h: 320 },
  image: { w: 240, h: 180 },
  sticker: { w: DEFAULT_STICKER_SIZE, h: DEFAULT_STICKER_SIZE },
  html: { w: 480, h: 320 },
};

/** Types whose words have a size of their own. */
const SIZED_WORDS: ReadonlySet<unknown> = new Set(['note', 'shape', 'text', 'table']);

export const keptCoordinate = (value: unknown): number | undefined => clampFiniteNumber(value, -COORDINATE_LIMIT, COORDINATE_LIMIT);
export const keptTilt = (value: unknown): number => clampFiniteNumber(value, -MAX_NOTE_TILT, MAX_NOTE_TILT) ?? 0;
export const keptWrap = (value: unknown): number | undefined => clampFiniteNumber(value, MIN_ELEMENT_SIZE, MAX_ELEMENT_SIZE);
export const keptStrokeWidth = (value: unknown): number => clampFiniteNumber(value, 1, 40) ?? 4;

/**
 * The width and height an element of `input.type` stores; none for a type that stores none. A link card's: both or
 * neither, whole numbers, and only for a file in the working folder.
 */
export function keptSize(input: Loose): Size | Record<string, never> {
  if (input.type === 'link') {
    const w = clampFiniteNumber(input.w, BIG_LINK_LIMITS.minW, BIG_LINK_LIMITS.maxW);
    const h = clampFiniteNumber(input.h, BIG_LINK_LIMITS.minH, BIG_LINK_LIMITS.maxH);
    return w === undefined || h === undefined || parseLink(input.href)?.kind !== 'file' ? {} : { w: Math.round(w), h: Math.round(h) };
  }
  const fresh = Object.hasOwn(FRESH_SIZES, input.type as string) ? FRESH_SIZES[input.type as string]! : undefined;
  if (fresh === undefined) return {};
  return { w: clampFiniteNumber(input.w, MIN_ELEMENT_SIZE, MAX_ELEMENT_SIZE) ?? fresh.w, h: clampFiniteNumber(input.h, MIN_ELEMENT_SIZE, MAX_ELEMENT_SIZE) ?? fresh.h };
}

/** How big an element is when that takes no measuring: as stored, or as its type is drawn. `undefined` for the others. */
export function frameSize(input: Loose): Size | undefined {
  if (input.type === 'timer') return { w: TIMER_WIDTH, h: TIMER_HEIGHT };
  const { w, h } = keptSize(input);
  return w === undefined ? (input.type === 'link' ? { ...LINK_CARD_SIZE } : undefined) : { w, h };
}

/** The turn an element stores (0: none). Ask once its size is as kept: a big link card does not turn. */
export const keptTurn = (element: Loose): number => (isRotatableElement(element as unknown as BoardElement) ? normalizeTurnDegrees(element.turn) : 0);

/**
 * `raw` with the fields that say where it is, how big and at what angle as they come out of saving. The rest (words,
 * colours, addresses) is left as it is.
 */
export function keptFrame(raw: Loose): Loose {
  const next: Loose = { ...raw };
  const put = (key: string, value: unknown): void => {
    if (value === undefined) delete next[key];
    else next[key] = value;
  };
  // An arrow is where its ends are.
  put('x', raw.type === 'arrow' ? undefined : (keptCoordinate(raw.x) ?? raw.x));
  put('y', raw.type === 'arrow' ? undefined : (keptCoordinate(raw.y) ?? raw.y));
  const { w, h } = keptSize(raw);
  put('w', w);
  put('h', h);
  put('turn', keptTurn(next) || undefined);
  put('tilt', raw.type === 'note' ? keptTilt(raw.tilt) : undefined);
  put('width', raw.type === 'stroke' ? keptStrokeWidth(raw.width) : undefined);
  put('wrap', raw.type === 'text' ? keptWrap(raw.wrap) : undefined);
  put('size', SIZED_WORDS.has(raw.type) ? (normalizeBoardTextSize(raw.size) ?? (raw.type === 'text' ? 'body' : undefined)) : undefined);
  if (raw.type === 'table' && typeof raw.cols === 'object' && raw.cols !== null) {
    put('cols', Object.fromEntries(Object.entries(raw.cols as Record<string, Loose>).map(([key, column]) => {
      const { w: _w, ...rest } = column ?? {};
      const width = toFiniteNumber(column?.w);
      return [key, width === undefined ? rest : { ...rest, w: clampColumnWidth(width) }];
    })));
  }
  return next;
}
