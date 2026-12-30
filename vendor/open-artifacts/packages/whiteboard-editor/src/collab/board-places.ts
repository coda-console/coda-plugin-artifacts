// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 白板上一句话说着几样：几处怎么装进一个锚、读回来是哪几样、没了的和太多的怎么算（`ManyPlaces`）。还没说话时选着的几处就是白板的选中。 */
import { commentAnchorMembers, commentAreaCover, encodeItemsAnchor, itemsTarget, MAX_ANCHOR_ITEMS, type BoardElement, type Box, type ElementId, type ElementMeasures } from '@openartifactsai/whiteboard-core';
import type { ManyPlaces } from '@openartifactsai/editor-kit';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { shownMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';
import { seenBoard } from '../state/shown-board.ts';
import { elementsCommentDraft, isCommentDraft, type BoardAnchor, type CommentDraft } from './comment-places.ts';

/** 说的是整样整样的东西：哪几样。几个字、一格、一片地方、空处是 `null`。 */
export function wholeIds(anchor: BoardAnchor): ElementId[] | null {
  const members = commentAnchorMembers(anchor.anchor, anchor.location);
  if (members) return members;
  const { ids, part, w } = (anchor.location ?? {}) as { ids?: unknown; part?: unknown; w?: unknown };
  return part === undefined && w === undefined && Array.isArray(ids) && ids.length === 1 && !(anchor.at && 'w' in anchor.at) ? [String(ids[0])] : null;
}

/** 说着几样的，标记站在哪一样上：头一样还在的。给出那一样占的一块；一样也不在了是 `undefined`。 */
export function headBox(ids: readonly ElementId[], elements: readonly BoardElement[], measures: ElementMeasures): Box | undefined {
  for (const id of ids) {
    const box = itemsTarget([id], elements, measures)?.rect;
    if (box) return box;
  }
  return undefined;
}

/** 列里的一样：只记是哪一样，在哪、叫什么用到再算。 */
export const placeOn = (id: ElementId): BoardAnchor => ({ anchor: encodeItemsAnchor([id]), location: { ids: [id], picked: true } });

const draftOf = (ids: readonly string[]): CommentDraft | undefined => elementsCommentDraft(ids, seenBoard().elements, shownMeasures(), useCamera.getState().camera.zoom);

let seen: readonly unknown[] = [];
let known = new Map<ElementId, CommentDraft | undefined>();
/** 每一样最后还在时的写法：没了以后那一行还叫得出是谁。 */
const last = new Map<ElementId, CommentDraft>();
/** 一样东西现在的写法。打一个字就要逐处问一遍，白板没变就不重算。 */
function draftOn(id: ElementId): CommentDraft | undefined {
  const now = [seenBoard().elements, shownMeasures(), useCamera.getState().camera.zoom];
  if (now.some((one, n) => one !== seen[n])) {
    seen = now;
    known = new Map();
  }
  if (!known.has(id)) {
    const draft = draftOf([id]);
    if (draft) last.set(id, draft);
    known.set(id, draft);
  }
  return known.get(id) ?? last.get(id);
}

/** 太多，点不了名：这一片里的都在，就说这一片；夹着没选的不行。 */
function stretch(ids: readonly ElementId[]): BoardAnchor | undefined {
  const { elements } = seenBoard();
  const rect = itemsTarget(ids, elements, shownMeasures())?.rect;
  const chosen = new Set(ids);
  if (!rect || commentAreaCover(rect, elements, shownMeasures(), useCamera.getState().camera.zoom).items.some((one) => !chosen.has(one.id))) return undefined;
  return draftOf(ids);
}

export const TOO_MANY = `一次最多点名 ${MAX_ANCHOR_ITEMS} 样，去掉几样再说`;

/** 对这几样说一句的锚；太多又不是一整片的回答 `full`，一样也不在了回答 `undefined`。 */
export function anchorOn(ids: readonly ElementId[]): BoardAnchor | 'full' | undefined {
  const there = ids.filter((id) => seenBoard().byId.has(id));
  return there.length > MAX_ANCHOR_ITEMS ? stretch(there) ?? 'full' : draftOf(there);
}

export const boardPlaces: ManyPlaces<BoardAnchor> = {
  most: MAX_ANCHOR_ITEMS,
  other: true,
  more: (places) => places.every((one) => wholeIds(one) !== null),
  takes: (place) => wholeIds(place) !== null,
  join(places) {
    const one = draftOf(places.flatMap((each) => wholeIds(each) ?? []));
    return one && [one];
  },
  split(stored) {
    const ids = wholeIds(stored);
    return ids && ids.length > 1 ? ids.map(placeOn) : [stored];
  },
  now: (place) => (isCommentDraft(place) ? place : draftOn(wholeIds(place)?.[0] ?? '') ?? place),
  gone: (place) => wholeIds(place)?.every((id) => !useBoard.getState().byId.has(id)) ?? false,
  whole: (places) => stretch(places.flatMap((one) => wholeIds(one) ?? [])),
  full: () => TOO_MANY,
  hand: {
    read: () => useSelection.getState().ids.map((id) => ({ id, anchor: placeOn(id) })),
    write: (places) => useSelection.getState().select(places.flatMap((one) => wholeIds(one.anchor) ?? [])),
  },
};
