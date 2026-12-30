// 已修改（Coda Artifacts）：粘贴的文字是图片文件的路径（Finder 复制图片时剪贴板里只有路径）时，经宿主的 localFiles 按路径读图片插入；菜单的复制、剪切改用 editor-kit 的 copyWithCommand（同一套复制命令），删掉没人用的「复制为文字」；卸载后丢弃旧剪贴板及在途粘贴。多选里不剪切、不粘贴，复制照旧。将白板编辑器文案改为中文。见 vendor/open-artifacts/CHANGES.md。
/**
 * The board clipboard. {@link installClipboard} handles the page's copy,
 * cut and paste events:
 *
 * - Copy and cut write the selection (with what moves along) as plain text
 *   and as HTML carrying the elements, so another board can paste them.
 * - Paste of board elements lands them at the pointer (or the middle of the
 *   view), stepped off anything already there.
 * - Pasted text becomes a block, tab-separated text a table, an artifact
 *   address a link card, and a web address on a selected picture its link.
 * - Pasted picture and video files go to the file importer.
 * - (Coda Artifacts) Pasted text that is only paths of picture files (what
 *   a Mac clipboard holds after copying pictures in Finder, when the page
 *   cannot read the files) is read through the host (`localFiles`, which
 *   reads only inside the conversation's folder) and inserted as pictures.
 *
 * Nothing happens while text is being typed or page text is selected; the
 * browser's own clipboard behavior applies there. Menu commands use
 * {@link copySelectionCommand} and {@link pasteFromMenu}, since a menu
 * cannot read the system clipboard.
 */

import {
  BOARD_CLIPBOARD_KIND,
  MAX_ELEMENT_SIZE,
  TABLE_LIMITS,
  TEXT_CUT_NOTICE,
  artifactClipboardHtml,
  arrowNeedsEndsMessage,
  boardClipboardCopy,
  boardClipboardPayload,
  clampElementText,
  clipboardTextIsFileNames,
  createElementId,
  elementLayoutBox,
  elementsMovingTogether,
  findFreePasteOffset,
  fittedBoxPatch,
  isElementLocked,
  isPastingCutItems,
  isUploadedBlobSource,
  anchorTitle,
  elementAnchorId,
  linkCardFromPaste,
  normalizeHttpUrl,
  normalizeArtifactAddress,
  normalizeElementAnchor,
  normalizeImageHref,
  parseArtifactClipboardHtml,
  pasteElements,
  pastePlacementOffset,
  readBoardClipboardElements,
  stickersForPaste,
  tableFromPaste,
  topLevelSelectedIds,
  wouldExceedElementLimit,
  type BoardClipboardCopy,
  type BoardElement,
  type ElementId,
  type ShapeElement,
} from '@openartifactsai/whiteboard-core';
import { copyWithCommand } from '@openartifactsai/editor-kit';
import { screenToBoard, visibleRect, type Point } from '../lib/camera.ts';
import { isBoardMediaFile } from '../lib/media.ts';
import { pastedPicturePaths } from '../lib/pasted-paths.ts';
import { modKey } from '../lib/tools.ts';
import { resolveAssetUrl, storedLinkOf, thisBoardId } from '../elements/links.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { currentMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';
import { addElements, boardElements, deleteIds, editContent, ensureEditable, selectedElements, selectedIds, setImageLink, viewerAuthor } from './actions.ts';
import { BOARD_FULL_MESSAGE, CUT_MESSAGE, LOCK_MESSAGES, NOTHING_SELECTED_MESSAGE, addedMessage, announce, notify, pastedMessage, refuse } from './announce.ts';
import { canChangeBoard } from './may-change.ts';
import { revealElements, viewCenter } from './navigation.ts';
import { maybeSession } from './session.ts';
import { isChromePopupTarget, isTypingTarget } from './keyboard.ts';
import { manyIds, pickingMany } from '../tools/many.ts';

/* ------------------------------------------------------------------------ */
/* Messages                                                                 */
/* ------------------------------------------------------------------------ */

/** Refusals of a pasted table over a limit. */
export const TABLE_PASTE_MESSAGES = {
  cells:
    '表格最多容纳 ' + TABLE_LIMITS.cells.toLocaleString('zh-CN') + ' 个单元格，无法粘贴。请拆分为多张表逐次粘贴。',
  bytes: '超出单个表格容量，未粘贴。请分成多个表格粘贴。',
} as const;

/** Why the menu's Paste cannot run: it only has what was copied here. */
export const INTERNAL_PASTE_ONLY_MESSAGE = '请先在这里复制或剪切，再从此菜单粘贴。';

/** Said when the menu's Copy or Cut could not reach the clipboard. */
export function clipboardCommandFailedMessage(kind: 'copy' | 'cut'): string {
  return kind === 'cut' ? '无法剪切，请按 ' + modKey() + 'X。' : '无法复制，请按 ' + modKey() + 'C。';
}

/** The notice for pictures left out of a paste because they live in another board's store. */
export function leftOutMessage(count: number, videos: number): string {
  const noun = videos === 0 ? '张图片' : videos === count ? '个视频' : '个元素';
  return `${count} ${noun}存放在其他白板中，未能粘贴。`;
}

/* ------------------------------------------------------------------------ */
/* Pure helpers                                                             */
/* ------------------------------------------------------------------------ */

/** The step pasted items move by to stay clear of each other: 24 screen pixels, at least 24 board units. */
export function pasteStep(zoom: number): number {
  return Math.max(24, Math.round(24 / zoom));
}

/** Width of the block pasted text becomes. */
export const PASTED_TEXT_WIDTH = 280;

/**
 * The block pasted text becomes: a white rounded shape 280 wide, tall
 * enough for about 30 characters a line, centered on `center`, its text
 * capped like any element's (compare with the input to see whether it was cut).
 */
export function pastedTextShape(text: string, center: Point, id: ElementId = createElementId()): ShapeElement {
  const clamped = clampElementText(text);
  const lines = clamped.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 30)), 0);
  const w = PASTED_TEXT_WIDTH;
  const h = Math.min(MAX_ELEMENT_SIZE, Math.max(96, lines * 24 + 40));
  const shape: ShapeElement = { type: 'shape', id, kind: 'rounded', x: center.x - w / 2, y: center.y - h / 2, w, h, color: 'white', size: 'body', text: clamped };
  return { ...shape, ...fittedBoxPatch(shape) };
}

/** True when pasted text is a single web address (the kind a picture can link to). */
export function isWebAddress(text: string): boolean {
  return /^https?:\/\/\S+$/i.test(text.trim());
}

/** What a paste event holds, as the board reads it. */
export type PasteKind = 'board' | 'files' | 'text' | 'none';

/**
 * Decides what a paste is: board elements (a payload in the HTML), files
 * (media files whose names are all the text says), text, or nothing.
 */
export function classifyPaste(input: { html: string; text: string; files: readonly { name: string; type: string }[] }): PasteKind {
  const payload = input.html === '' ? undefined : parseArtifactClipboardHtml(input.html);
  if (payload?.kind === BOARD_CLIPBOARD_KIND) return 'board';
  const media = input.files.filter(isBoardMediaFile);
  if (media.length > 0 && clipboardTextIsFileNames(input.files, input.text)) return 'files';
  if (input.text !== '') return 'text';
  return media.length > 0 ? 'files' : 'none';
}

/* ------------------------------------------------------------------------ */
/* State                                                                    */
/* ------------------------------------------------------------------------ */

/** The last copy made here, for the menu's Paste and for clipboards that drop the HTML. */
let lastCopy: BoardClipboardCopy | undefined;

/** The ids last cut, so pasting them back is a move (locks and groups kept). */
let cutIds: Set<ElementId> | undefined;

/** 右键的粘贴现在为什么用不了；用得了是 null。 */
export function menuPasteRefusal(): string | null {
  return lastCopy !== undefined && lastCopy.data.length > 0 ? null : INTERNAL_PASTE_ONLY_MESSAGE;
}

/* ------------------------------------------------------------------------ */
/* Copy and cut                                                             */
/* ------------------------------------------------------------------------ */

/** What copying the selection puts on the clipboard; `undefined` (with a reason when there is one) when nothing can be copied. */
function copyOfSelection(): BoardClipboardCopy | undefined {
  // 多选里拷画面上打着勾的那几样：给写着的一句话加减时，它们不在选中里。
  const ids = pickingMany() ? new Set(manyIds()) : selectedIds();
  if (ids.size === 0) return undefined;
  const elements = boardElements();
  const copied = elementsMovingTogether(elements, ids, currentMeasures());
  if (copied.length === 0) {
    refuse(arrowNeedsEndsMessage('copy'));
    return undefined;
  }
  return boardClipboardCopy(copied, elements);
}

/** What a copy puts on the clipboard: its words, and HTML carrying the elements for another board. */
function copyFormats(copy: BoardClipboardCopy): Record<string, string> {
  return { 'text/plain': copy.text, 'text/html': artifactClipboardHtml(boardClipboardPayload(copy, thisBoardId()), copy.text) };
}

/** Writes a copy into a clipboard event; `false` when the event carries no clipboard. */
function writeCopy(event: ClipboardEvent, copy: BoardClipboardCopy): boolean {
  const data = event.clipboardData;
  if (!data) return false;
  try {
    for (const [type, value] of Object.entries(copyFormats(copy))) data.setData(type, value);
  } catch {
    return false;
  }
  lastCopy = copy;
  return true;
}

/** Whether the selection may be cut: refuses on a read-only board and when all of it is locked. */
function mayCut(): boolean {
  if (!ensureEditable() || !canChangeBoard()) return false;
  const selected = selectedElements();
  if (selected.length === 0) return refuse(NOTHING_SELECTED_MESSAGE);
  if (selected.every(isElementLocked)) return refuse(LOCK_MESSAGES.why);
  return true;
}

/** Removes what was just cut and remembers it, so pasting it back is a move. */
function finishCut(copy: BoardClipboardCopy): void {
  deleteIds(selectedIds(), CUT_MESSAGE);
  cutIds = new Set(copy.data.map((element) => element.id));
}

/** The menu's Copy or Cut: puts the selection on the clipboard (and removes it for Cut). */
export function copySelectionCommand(kind: 'copy' | 'cut'): boolean {
  cutIds = undefined;
  if (kind === 'cut' && !mayCut()) return false;
  const copy = copyOfSelection();
  if (!copy) return false;
  // Menus cannot write the clipboard directly: the browser's copy command does (editor-kit's copyWithCommand).
  if (!copyWithCommand(copyFormats(copy))) return refuse(clipboardCommandFailedMessage(kind));
  lastCopy = copy;
  if (kind === 'cut') finishCut(copy);
  else announce('已复制');
  return true;
}

/* ------------------------------------------------------------------------ */
/* Paste                                                                    */
/* ------------------------------------------------------------------------ */

/**
 * Hands pasted files to the file importer, loaded on first use (it pulls in
 * the toast kit, which the clipboard's pure helpers do not need).
 */
async function insertMediaFiles(files: readonly File[], at?: Point): Promise<void> {
  const session = maybeSession();
  const { insertFiles } = await import('./files.ts');
  if (session !== maybeSession()) return;
  await insertFiles(files, at);
}

/** The board point under the pointer, else the middle of the view. */
function pointerOrCenter(): Point {
  const { camera, pointer } = useCamera.getState();
  return pointer ? screenToBoard(camera, pointer) : viewCenter();
}

/** True when an uploaded source can be fetched from this board's store. */
async function reachable(src: string): Promise<boolean> {
  try {
    const response = await fetch(resolveAssetUrl(src), { credentials: 'same-origin' });
    response.body?.cancel().catch(() => {});
    return response.ok;
  } catch {
    return false;
  }
}

/** Splits pasted items into those this board can show and the pictures whose uploads live elsewhere. */
async function withoutForeignUploads(items: readonly BoardElement[]): Promise<{ kept: BoardElement[]; left: BoardElement[] }> {
  const uploads = items.filter((item) => item.type === 'image' && (isUploadedBlobSource(item.src) || item.video !== undefined));
  if (uploads.length === 0 || typeof fetch === 'undefined') return { kept: [...items], left: [] };
  const checks = await Promise.all(
    uploads.map(async (item) => {
      if (item.type !== 'image') return true;
      const sources = [item.src, item.video].filter((src): src is string => src !== undefined && isUploadedBlobSource(src));
      return (await Promise.all(sources.map(reachable))).every(Boolean);
    }),
  );
  const leftIds = new Set(uploads.filter((_, index) => !checks[index]).map((item) => item.id));
  return { kept: items.filter((item) => !leftIds.has(item.id)), left: items.filter((item) => leftIds.has(item.id)) };
}

/**
 * Pastes board elements centered on `at` (default: the pointer or the
 * middle of the view). `imageFile` is a picture that came along on the
 * clipboard: it is pasted instead when the elements are just that picture
 * from another board. `from` is the board they were copied from (its
 * artifact id), so links to elements left there keep pointing at them.
 */
export async function pasteBoardElements(items: readonly BoardElement[], at?: Point | null, imageFile?: File, from: string | undefined = thisBoardId()): Promise<boolean> {
  const cut = cutIds;
  cutIds = undefined;
  if (items.length === 0 || !ensureEditable()) return false;
  const center = at ?? pointerOrCenter();
  const session = maybeSession();
  const { kept, left } = await withoutForeignUploads(items);
  if (session !== maybeSession()) return false;
  const leftVideos = left.filter((item) => item.type === 'image' && item.video !== undefined).length;
  if (left.length === 1 && leftVideos === 0 && imageFile !== undefined && kept.every((item) => item.type === 'sticker')) {
    await insertMediaFiles([imageFile], center);
    return true;
  }
  if (left.length > 0) notify(leftOutMessage(left.length, leftVideos));
  if (kept.length === 0) return false;

  const measures = currentMeasures();
  const step = pasteStep(useCamera.getState().camera.zoom);
  const existing = boardElements();
  const placed = pastePlacementOffset(kept, existing, center, step, measures);
  const free = findFreePasteOffset(kept, existing, placed, step, measures);
  let newIds: ElementId[] = [];
  const here = thisBoardId();
  editContent(
    (content) => {
      const asMove = isPastingCutItems(kept, cut, content.elements);
      const boards = { ...(from !== undefined ? { from } : {}), ...(here !== undefined ? { here } : {}) };
      const result = pasteElements(content, stickersForPaste(kept, cut, content.elements, viewerAuthor().id, measures), free.dx, free.dy, asMove, boards);
      newIds = result.newIds;
      return result.content;
    },
    { label: '粘贴' },
  );
  if (newIds.length === 0) return refuse(BOARD_FULL_MESSAGE);
  const elements = boardElements();
  const top = topLevelSelectedIds(elements, new Set(newIds), measures);
  useSelection.getState().select([...top]);
  announce(pastedMessage(top.size));
  const added = new Set(newIds);
  revealElements(elements.filter((element) => added.has(element.id)));
  return true;
}

/** The menu's Paste: pastes what was last copied or cut here, at `at` (default: the pointer or the view). */
export function pasteFromMenu(at?: Point | null): boolean {
  if (!ensureEditable()) return false;
  if (!lastCopy || lastCopy.data.length === 0) return refuse(INTERNAL_PASTE_ONLY_MESSAGE);
  void pasteBoardElements(lastCopy.data, at);
  return true;
}

/** True when the selected picture is on screen and may take a pasted web link. */
function linkablePicture(): (BoardElement & { type: 'image' }) | undefined {
  const selected = selectedElements();
  const [only] = selected;
  if (selected.length !== 1 || only?.type !== 'image' || only.video !== undefined || only.href !== undefined) return undefined;
  const box = elementLayoutBox(only, currentMeasures());
  const { camera, width, height } = useCamera.getState();
  const view = visibleRect(camera, width, height);
  const onScreen = box !== undefined && box.x < view.x + view.w && box.x + box.w > view.x && box.y < view.y + view.h && box.y + box.h > view.y;
  return onScreen ? only : undefined;
}

/**
 * Pastes text: a link on a selected picture becomes its link; otherwise a
 * link to an element of this board or to an artifact (an address, or a
 * page URL of the Shell) becomes a link card, tab-separated rows a table,
 * and anything else a block of text in the middle of the view.
 */
export function pasteText(text: string): boolean {
  if (!ensureEditable()) return false;
  const picture = linkablePicture();
  const stored = storedLinkOf(text.trim());
  // Addresses that are links on their own; a pasted path or word stays text.
  const ours = normalizeElementAnchor(stored) !== undefined || normalizeArtifactAddress(stored) !== undefined || (/^(?:coda|mailto):/i.test(stored) && normalizeImageHref(stored) !== undefined);
  if (picture && (ours || isWebAddress(text))) {
    const href = ours ? stored : normalizeHttpUrl(text.trim());
    if (href !== undefined) return setImageLink(picture.id, href);
  }
  const content = useBoard.getState().board.content;
  if (wouldExceedElementLimit(content)) return refuse(BOARD_FULL_MESSAGE);
  const center = viewCenter();
  const step = pasteStep(useCamera.getState().camera.zoom);
  const measures = currentMeasures();
  const table = tableFromPaste(text, content.elements, center, step, measures);
  if (typeof table === 'string') return refuse(TABLE_PASTE_MESSAGES[table]);
  const anchored = elementAnchorId(stored);
  const target = anchored === undefined ? undefined : useBoard.getState().byId.get(anchored);
  const card = linkCardFromPaste(stored, content.elements, center, step, measures, target === undefined ? undefined : anchorTitle(target));
  const element: BoardElement = card ?? table?.el ?? pastedTextShape(text, center);
  const label = element.type === 'link' ? '粘贴链接' : element.type === 'table' ? '粘贴表格' : '粘贴文本';
  if (!addElements([element], label)) return false;
  announce(addedMessage(element.type));
  const cut = element.type === 'shape' ? element.text !== text : element.type === 'table' && table !== undefined && table.cut;
  if (cut) notify(TEXT_CUT_NOTICE);
  return true;
}

/* ------------------------------------------------------------------------ */
/* Install                                                                  */
/* ------------------------------------------------------------------------ */

/** True when the page has selected text of its own (the browser copies it). */
function hasPageTextSelection(): boolean {
  const selection = typeof document === 'undefined' ? null : document.getSelection();
  return selection !== null && !selection.isCollapsed;
}

/** True when a clipboard event belongs to text, not to the board. */
function belongsToText(event: ClipboardEvent): boolean {
  return isTypingTarget(event.target) || isChromePopupTarget(event.target) || useSelection.getState().editing !== null;
}

/** The host's local file reader (Coda Artifacts), when there is one. */
interface LocalFiles {
  readImage(path: string): Promise<File>;
}

/**
 * Reads the pictures through the host and inserts them. When none could be
 * read (no reader, or words that only looked like a file name) the text is
 * pasted as words, as before; a path that clearly names a file says why it
 * was not read (outside the conversation's folder, say).
 */
async function pastePicturePaths(paths: readonly string[], text: string): Promise<void> {
  const session = maybeSession();
  const runtime = (globalThis as { openartifacts?: { use(name: string): Promise<unknown> } }).openartifacts;
  const files = (await runtime?.use('localFiles').catch(() => null)) as LocalFiles | null | undefined;
  const read = files?.readImage ? await Promise.allSettled(paths.map((path) => files.readImage(path))) : [];
  if (session !== maybeSession()) return;
  const pictures = read.flatMap((one) => (one.status === 'fulfilled' ? [one.value] : [])).filter(isBoardMediaFile);
  const failed = read.find((one): one is PromiseRejectedResult => one.status === 'rejected');
  if (pictures.length > 0) await insertMediaFiles(pictures);
  else pasteText(text);
  if (failed && paths.some((path) => path.startsWith('/') || path.startsWith('file://'))) {
    notify('无法粘贴图片', failed.reason instanceof Error ? failed.reason.message : String(failed.reason));
  }
}

/** Installs the board's copy, cut and paste handling; returns a function that removes it. */
export function installClipboard(): () => void {
  if (typeof document === 'undefined') return () => {};

  const onCopy = (event: ClipboardEvent): void => {
    if (event.defaultPrevented || belongsToText(event) || hasPageTextSelection()) return;
    cutIds = undefined;
    const copy = copyOfSelection();
    if (!copy) return;
    event.preventDefault();
    writeCopy(event, copy);
  };

  const onCut = (event: ClipboardEvent): void => {
    if (event.defaultPrevented || belongsToText(event) || hasPageTextSelection()) return;
    if (selectedIds().size === 0) return;
    event.preventDefault();
    if (!mayCut()) return;
    cutIds = undefined;
    const copy = copyOfSelection();
    if (copy && writeCopy(event, copy)) finishCut(copy);
  };

  const onPaste = (event: ClipboardEvent): void => {
    if (event.defaultPrevented || belongsToText(event) || !canChangeBoard()) return;
    const data = event.clipboardData;
    if (!data) return;
    const html = data.getData('text/html');
    const text = data.getData('text/plain');
    const files = [...data.files];
    const payload = html === '' ? undefined : parseArtifactClipboardHtml(html);
    if (payload !== undefined) {
      if (payload.kind !== BOARD_CLIPBOARD_KIND) return;
      event.preventDefault();
      const picture = files.find((file) => file.type.startsWith('image/'));
      void pasteBoardElements(readBoardClipboardElements(payload.data), null, picture, payload.from);
      return;
    }
    // Some clipboards keep only the text: a copy made here pastes as elements still.
    if (lastCopy !== undefined && lastCopy.text !== '' && text === lastCopy.text && files.length === 0) {
      event.preventDefault();
      void pasteBoardElements(lastCopy.data);
      return;
    }
    const kind = classifyPaste({ html, text, files });
    if (kind === 'files') {
      event.preventDefault();
      void insertMediaFiles(files.filter(isBoardMediaFile));
      return;
    }
    if (kind === 'text') {
      event.preventDefault();
      const paths = pastedPicturePaths(text);
      const media = files.filter(isBoardMediaFile);
      // The clipboard holds both: pictures (named apart from the paths, as a WebView may convert them) and their paths.
      if (paths && media.length > 0) void insertMediaFiles(media);
      else if (paths) void pastePicturePaths(paths, text);
      else pasteText(text);
    }
  };

  document.addEventListener('copy', onCopy);
  document.addEventListener('cut', onCut);
  document.addEventListener('paste', onPaste);
  return () => {
    lastCopy = undefined;
    cutIds = undefined;
    document.removeEventListener('copy', onCopy);
    document.removeEventListener('cut', onCut);
    document.removeEventListener('paste', onPaste);
  };
}
