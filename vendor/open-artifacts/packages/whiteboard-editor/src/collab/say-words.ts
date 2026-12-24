// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * Starting a comment on a few words or one table cell: which words are picked
 * while typing, which cell is under the pointer, the draft, and posting it.
 *
 * A draft is anchored on the words as the person saw them (`location.seen`,
 * which is not sent). Posting works as a document's does: the module takes the
 * text first, the anchor follows whatever changed meanwhile, then it is created.
 */

import {
  ANCHOR_KIND_LABELS,
  cellName,
  describeAnchorForAgent,
  elementBounds,
  elementPlainText,
  encodeCommentAnchor,
  normalizeCommentLabelText,
  partCell,
  partText,
  type BoardElement,
} from '@openartifactsai/whiteboard-core';
import type { CommentsCapability, JsonRecord, TextTools } from '@openartifactsai/runtime';
import { wholeGraphemes } from '../elements/said-pieces.ts';
import { surfaceWords } from '../elements/surface-words.ts';
import { maybeSession } from '../services/session.ts';
import { syncForProposals } from '../services/sync.ts';
import { flushTableCell } from '../services/table-edits.ts';
import { typingRoot } from '../services/text-format.ts';
import { elementIdAt } from '../tools/gesture.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { shownMeasures } from '../state/measures.ts';
import { seenBoard } from '../state/shown-board.ts';
import type { CommentDraft } from './comment-places.ts';

/** A stretch of a part's drawn words, and the words of that part when it was picked. */
export interface PickedWords {
  from: number;
  to: number;
  seen: string;
}

const elementNow = (id: string): BoardElement | undefined => useBoard.getState().byId.get(id as BoardElement['id']);

/**
 * The words picked in the text being typed in part `part` of element `id`, or
 * `null` when there is nothing to single out: a bare caret, or all of it.
 */
export function typedPick(id: string, part: string): PickedWords | null {
  const words = maybeSession()?.words;
  const root = typingRoot();
  const selection = root?.ownerDocument.getSelection();
  if (!words || !root || !selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const surface = surfaceWords(root);
  let from = surface.at(range.startContainer, range.startOffset);
  let to = surface.at(range.endContainer, range.endOffset);
  while (from < to && /\s/.test(surface.text[from]!)) from += 1;
  while (to > from && /\s/.test(surface.text[to - 1]!)) to -= 1;
  if (from >= to || surface.text.slice(from, to) === surface.text.trim()) return null;
  // A cell's typing is written a moment later than it is made.
  flushTableCell();
  const seen = partText(elementNow(id), part);
  if (seen === null) return null;
  // The surface still shows `->` where the part has `→`.
  const mapped = words.follow({ from, to }, words.hunks(surface.text, seen));
  return mapped && { ...wholeGraphemes(seen, mapped.from, mapped.to), seen };
}

/** The table cell in front at a screen position, if that is what is there. */
export function cellAtClient(x: number, y: number): { id: string; row: string; column: string } | null {
  for (const node of document.elementsFromPoint(x, y)) {
    const id = elementIdAt(node);
    if (id === null) continue;
    const cell = node.closest<HTMLElement>('[data-wb-row][data-wb-col]');
    const { wbRow: row, wbCol: column } = cell?.dataset ?? {};
    return row !== undefined && column !== undefined ? { id, row, column } : null;
  }
  return null;
}

/** 便签「……」里的「下周三」; 表格「……」的「三月 · 收入」. */
function partLabel(element: BoardElement, part: string, quote: string | null): string {
  const kind = ANCHOR_KIND_LABELS[element.type];
  const cell = partCell(part);
  // 引着几个字时元素自己的摘要只留开头一点：标题只有一行，要紧的是后面引的那几个。
  const name = normalizeCommentLabelText(cell ? elementPlainText(element) : partText(element, part) ?? '', quote === null ? 16 : 6);
  const head = name ? `${kind}「${name}」` : kind;
  const words = quote === null ? '' : `里的「${normalizeCommentLabelText(quote, 24)}」`;
  if (cell && element.type === 'table') return `${head}的「${cellName(element, cell.row, cell.column)}」${words}`;
  return `${head}${words}`;
}

/** The draft of a comment on a part: `picked` words of it, or (a table cell) all of it. */
export function partDraft(id: string, part: string, picked: PickedWords | null): CommentDraft | undefined {
  const { elements } = seenBoard();
  const element = elementNow(id);
  const words = maybeSession()?.words;
  const measures = shownMeasures();
  const box = element && elementBounds(element, measures);
  if (!element || !box || partText(element, part) === null || (picked && !words)) return undefined;
  const at = { x: box.x + box.w, y: box.y };
  const encoded = encodeCommentAnchor({ kind: 'item', id: element.id, fx: 1, fy: 0 });
  const location: JsonRecord = { x: Math.round(at.x), y: Math.round(at.y), ids: [id], part };
  if (picked) {
    location['text'] = JSON.parse(words!.anchor(picked.seen, picked)) as JsonRecord;
    location['seen'] = picked.seen;
  }
  return {
    anchor: encoded,
    label: partLabel(element, part, picked && picked.seen.slice(picked.from, picked.to)),
    detail: describeAnchorForAgent(encoded, elements, measures, useCamera.getState().camera.zoom),
    location,
    at,
  };
}

/** Where a part comment's words stand by the time it is posted, given what was seen when it was started. */
function followed(location: JsonRecord, seen: unknown, words: TextTools): JsonRecord {
  const { text, part, ids } = location as { text?: JsonRecord; part?: string; ids?: string[] };
  if (!text || typeof seen !== 'string' || part === undefined) return location;
  const now = partText(elementNow(ids![0]!), part);
  const next = now === null ? null : words.step(JSON.stringify(text), seen, now);
  return next === null ? location : { ...location, text: JSON.parse(next) as JsonRecord };
}

/**
 * `create` for the board: a comment on a part waits for the module to take the
 * text, so the agent reads what the comment is about. `drafted` is the location
 * of the comment being written, to see whether it was dropped meanwhile.
 */
export function postingWords(create: CommentsCapability['create'], drafted: () => JsonRecord | undefined): CommentsCapability['create'] {
  return async (input) => {
    const { seen, ...location } = input.location ?? {};
    if (typeof location['part'] !== 'string') return create(input);
    const writing = drafted() === input.location;
    flushTableCell();
    const taken = (await syncForProposals()?.settle()) ?? true;
    if (writing && drafted() !== input.location) throw new Error('这一句收起来了，没有发出去。');
    if (!taken) throw new Error('字还没存上，这一句先没发出去。稍后再点一次。');
    const words = maybeSession()?.words;
    return create({ ...input, location: words ? followed(location, seen, words) : location });
  };
}
