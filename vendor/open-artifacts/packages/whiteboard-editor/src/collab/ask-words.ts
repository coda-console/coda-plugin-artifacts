// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 「请助手做」在白板上有哪些词、眼下用不用得上。说的是哪一类、外面一圈、有没有用都问宿主给的那三句（插件的 `lib/board/useful.mjs`，模块用的是同一份），这里不另判一遍。
 * 「说着的是哪儿」交的是批注存下的 `location` 的样子。
 */
import { BOARD_ASKS, BOARD_WHOLE, createAsks } from '@openartifactsai/editor-kit/ask';
import type { JsonRecord } from '@openartifactsai/runtime';
import type { BoardElement } from '@openartifactsai/whiteboard-core';
import { maybeSession } from '../services/session.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { currentMeasures } from '../state/measures.ts';
import { wholeIds } from './board-places.ts';
import { anchorPlace, type BoardAnchor } from './comment-places.ts';

export type BoardDocuments = ReadonlyMap<string, BoardElement>;

/** 宿主的 `asking`：插件的 `lib/board/useful.mjs` 原样。 */
export interface Asking {
  kindOf(spot: JsonRecord, documents: BoardDocuments): string;
  outer(spot: JsonRecord, documents: BoardDocuments): JsonRecord | null;
  useful(word: string, spot: JsonRecord, documents: BoardDocuments): boolean;
}

export const ASKS = createAsks(BOARD_ASKS, { ...BOARD_WHOLE, most: { rows: 4, words: 4 } });

/** 白板没变就是同一份，问过的也留着：卡片每重画一次都要问一遍。 */
let known: { of: readonly BoardElement[]; documents: BoardDocuments; answers: Map<string, unknown> } | null = null;
function asked<T>(what: string, spot: JsonRecord, work: (asking: Asking, documents: BoardDocuments) => T, none: T): T {
  const asking = maybeSession()?.asking;
  if (!asking) return none;
  const { elements } = useBoard.getState().board.content;
  if (known?.of !== elements) known = { of: elements, documents: new Map(elements.map((one) => [`elements/${one.id}`, one])), answers: new Map() };
  const { ids, part, w, x } = spot;
  const key = JSON.stringify([what, ids, part === undefined, w === undefined, x === undefined]);
  if (!known.answers.has(key)) known.answers.set(key, work(asking, known.documents));
  return known.answers.get(key) as T;
}

/** 一个锚说的是哪儿。读回来的锚不带 `location`，照它现在落在哪认。 */
export function spotOf(anchor: BoardAnchor): JsonRecord {
  if (anchor.anchor === '') return {};
  const ids = wholeIds(anchor);
  if (ids) return { ids };
  if (anchor.location && Object.keys(anchor.location).length > 0) return anchor.location;
  const place = anchorPlace(anchor.anchor, useBoard.getState().board.content.elements, currentMeasures(), useCamera.getState().camera.zoom);
  if (place?.ids) return { ids: place.ids };
  if (place?.rect) return { ...place.rect };
  return place?.id === undefined ? { x: place?.point.x ?? 0, y: place?.point.y ?? 0 } : { ids: [place.id] };
}

export const kindOf = (spot: JsonRecord): string => asked('kind', spot, (asking, documents) => asking.kindOf(spot, documents), 'none');
export const outerOf = (spot: JsonRecord): JsonRecord | null => asked<JsonRecord | null>('outer', spot, (asking, documents) => asking.outer(spot, documents), null);
export const usefulAt = (word: string, spot: JsonRecord): boolean => asked(word, spot, (asking, documents) => asking.useful(word, spot, documents), false);
