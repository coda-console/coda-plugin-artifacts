// 已修改（Coda Artifacts）：新增文件。把改动规整成会写进文件的样子，结果和模块写入时的规整一致：一批的（看方案的效果之前用），一处的（没确认的改动留底用）。见 vendor/open-artifacts/CHANGES.md。
/**
 * What the board file would hold after some documents are written: the
 * module reads every written element back the way the file does and tidies
 * what that leaves loose (`plugin/lib/formats/board.mjs`, `validate` and
 * `normalize`; `test/view-settle.test.mjs` keeps the two alike). A
 * proposal's effect goes through this first, so what is seen is what goes in.
 */

import { ANCHOR_KIND_LABELS, anchorTitle } from './anchors.ts';
import { BOARD_FILE_FORMAT, BOARD_FILE_VERSION, buildBoardFile, parseBoardFile } from './board-file.ts';
import { BOARD_META_PATH, composeBoard, decomposeBoard, elementIdOfPath, elementPath, toStoredElement, type DocumentMap, type DocumentValue } from './codec.ts';
import { applyJsonMergePatch, canonicalValuesEqual, createJsonMergePatch } from './json.ts';
import { normalizeElement, parseBoardContent } from './normalize.ts';
import { isBoxElement, MAX_SYNC_RECORD_BYTES, type BoardElement } from './schema.ts';
import { followedStickers } from './sticker-follow.ts';
import { stickerPlacedWhole } from './sticker-hosts.ts';
import type { SyncWrite } from './sync/transport.ts';

/** Changes as they would be stored, and those no board can hold (`what`: the element in words a person knows it by). */
export interface SettledChanges {
  changes: Map<string, DocumentValue | null>;
  unreadable: Array<{ path: string; what: string; reason?: string }>;
}

const arrowEnds = (data: DocumentValue): string[] => [data.from, data.to].filter((end): end is string => typeof end === 'string');

/** Whether a board can hold `data` at all (the module turns the write down otherwise). */
function readable(id: string, data: DocumentValue): boolean {
  const element = normalizeElement({ ...data, id });
  if (element === undefined) return false;
  return element.type !== 'image' || new TextEncoder().encode(JSON.stringify(toStoredElement(element))).length <= MAX_SYNC_RECORD_BYTES;
}

/** The element in words: what it says when it is on the board already, else that it is a new one of its kind. */
function nameOf(id: string, data: DocumentValue, now: DocumentValue | undefined): string {
  const element = now && normalizeElement({ ...now, id });
  if (!element) return `新加的${(ANCHOR_KIND_LABELS as Readonly<Record<string, string>>)[String(data.type)] ?? '内容'}`;
  const [kind, words] = [ANCHOR_KIND_LABELS[element.type], anchorTitle(element)];
  return words === kind ? kind : `${kind}「${[...words].slice(0, 12).join('')}」`;
}

const titleOf = (data: DocumentValue | null | undefined): string => (typeof data?.title === 'string' ? data.title : '');

/** `documents` written to a file and read back. */
function stored(documents: DocumentMap, whole: boolean): DocumentMap {
  const composed = composeBoard(documents);
  const content = parseBoardContent({ elements: composed.content.elements });
  const title = whole ? buildBoardFile({ title: composed.title, content }).title : '';
  const file = parseBoardFile(JSON.stringify({ format: BOARD_FILE_FORMAT, version: BOARD_FILE_VERSION, title, items: content.elements }));
  return file ? decomposeBoard({ title: file.title, content: { elements: file.elements } }) : new Map();
}

/** Settles `changes` (`null`: taken away) over `documents`. */
export function settleDocuments(documents: DocumentMap, changes: ReadonlyMap<string, DocumentValue | null>): SettledChanges {
  const unreadable: SettledChanges['unreadable'] = [];
  const result = new Map<string, DocumentValue | null>();
  for (const [path, data] of changes) {
    const id = elementIdOfPath(path);
    if (id !== undefined && data !== null && !readable(id, data)) unreadable.push({ path, what: nameOf(id, data, documents.get(path)) });
    else result.set(path, data);
  }
  const at = (path: string): DocumentValue | null => (result.has(path) ? result.get(path)! : (documents.get(path) ?? null));

  // Each element written, as it comes back; an arrow needs its ends beside it.
  const part = new Map<string, DocumentValue>();
  for (const [path, data] of result) {
    if (data === null || elementIdOfPath(path) === undefined) continue;
    part.set(path, data);
    if (data.type !== 'arrow') continue;
    for (const end of arrowEnds(data).map(elementPath)) {
      const box = at(end);
      if (box) part.set(end, box);
    }
  }
  if (part.size > 0) {
    const back = stored(part, false);
    for (const path of result.keys()) if (part.has(path) && back.has(path)) result.set(path, back.get(path)!);
  }

  // An arrow ends on two boxes. One the changes write that would not is not held by the board (the module turns the
  // whole write down); one they leave alone goes with the end they take away, or turn into something else.
  const holds = (id: string): boolean => {
    const data = at(elementPath(id));
    return data !== null && isBoxElement({ ...data, id } as unknown as BoardElement);
  };
  for (const path of new Set([...documents.keys(), ...result.keys()])) {
    const data = elementIdOfPath(path) === undefined ? null : at(path);
    if (data?.type !== 'arrow' || arrowEnds(data).every(holds)) continue;
    const now = documents.get(path);
    if (result.get(path) && !canonicalValuesEqual(data, now ?? null)) {
      unreadable.push({ path, what: nameOf(elementIdOfPath(path)!, data, now) });
      result.delete(path);
      if (!now || arrowEnds(now).every(holds)) continue;
    }
    result.set(path, null);
  }

  // Stickers go along with what is written, as the module's tidying has it. A locked one is not written with it: the
  // module moves it itself, and would take a write of it for a change to a locked element.
  const after = new Map(documents);
  for (const [path, data] of result) data === null ? after.delete(path) : after.set(path, data);
  for (const [path, data] of followedStickers(after, documents, result.keys(), { place: true, leaveLocked: true })) result.set(path, storedAlone(path, data));

  // A proposal cannot rename the board: undo steps hold elements and their order, so it could not be taken back.
  if (result.has(BOARD_META_PATH) && titleOf(result.get(BOARD_META_PATH)) !== titleOf(documents.get(BOARD_META_PATH))) {
    unreadable.push({ path: BOARD_META_PATH, what: '新的白板标题', reason: '面板改不了白板标题：采纳后撤销退不回来' });
    result.delete(BOARD_META_PATH);
  }

  if (result.get(BOARD_META_PATH)) {
    const board = new Map(documents);
    for (const [path, data] of result) data === null ? board.delete(path) : board.set(path, data);
    const meta = stored(board, true).get(BOARD_META_PATH);
    if (meta) result.set(BOARD_META_PATH, meta);
  }
  for (const [path, data] of result) if (canonicalValuesEqual(data, documents.get(path) ?? null)) result.delete(path);
  return { changes: result, unreadable };
}

/** Stands in for an arrow's end: all that matters is that it is a box. */
const SOME_BOX: DocumentValue = { type: 'note', x: 0, y: 0, w: 100, h: 100, text: '' };

/** One document as the file would hold it (the order takes the whole board and stays as it is); as it is when no board can hold it: the module turns it down. */
function storedAlone(path: string, data: DocumentValue): DocumentValue {
  if (path === BOARD_META_PATH) return { ...data, title: buildBoardFile({ title: titleOf(data), content: { elements: [] } }).title };
  const id = elementIdOfPath(path);
  if (id === undefined || !readable(id, data)) return data;
  const ends = data.type === 'arrow' ? arrowEnds(data).map((end): [string, DocumentValue] => [elementPath(end), SOME_BOX]) : [];
  return stored(new Map([...ends, [path, data]]), false).get(path) ?? data;
}

/**
 * A change and the document it was made on, both as the file would hold
 * them: what the module holds before and after it took the change (a label
 * without its trailing space, no fills of a row that is gone). A change kept
 * for later is compared with the module's documents, so it is kept this way.
 */
export function settleWrite(write: SyncWrite, base: DocumentValue | undefined): { write: SyncWrite; base: DocumentValue | undefined } {
  const { path } = write;
  const before = base && storedAlone(path, base);
  if (write.op === 'delete') return { write, base: before };
  if (write.op === 'set') return { write: { ...write, data: storedAlone(path, write.data) }, base: before };
  const after = storedAlone(path, applyJsonMergePatch(base, write.patch));
  const patch = createJsonMergePatch(before, after) ?? {};
  return { write: { ...write, patch: before ? stickerPlacedWhole(before, after, patch) : patch }, base: before };
}
