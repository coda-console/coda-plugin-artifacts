// 已修改（Coda Artifacts）：每次打开独立的批注控制器和草稿；批注列表的开关（toggleCommentList）、隐藏批注标记（setCommentMarksHidden，标记在开始批注时自动回来）、批注列表和版本面板同在右侧、开一个关另一个；「全部发给助手」一次交出（sendAll）；卡片上的「回到这条之前」（useThreadItems）；有面板的批注，图钉和气泡里的小卡片直接打开面板（usePinPanel、openPanel）。将白板编辑器文案改为中文；看方案的效果时按画面上的位置认元素。认几样一起说的锚点；发给助手时带上正看着哪里。看旧版本时不能点着批注，打开一条批注就回到现在的。接上指着几个字的底色和「原来说的是」那一行。批注模式点在一格上、图钉拖到一格上是对那一格说；照改动推的位置卡片上写明可能是（useNotes）；对几个字的批注等模块收下正文再建。离开批注时经 setDraft 收掉没写字的那句。一句话能说几样（boardPlaces）。正给一句话加减时离开批注模式，不收那句话。改一句交过的话时重新认里头的词。见 vendor/open-artifacts/CHANGES.md。
/**
 * Comments on the board. The host stores the threads (the `comments`
 * capability); the board works out where each one sits.
 *
 * A thread's anchor is a core comment anchor (`comment-anchors.ts`): a point
 * on an element (as fractions of its box, so the pin follows the element),
 * a point on the board, or an area (on the board, or relative to the section
 * it is about). Clicking in comment mode drops a pin; dragging comments on
 * an area.
 *
 * The threads, the open card, the draft and the thread actions are the
 * editor kit's (`createComments`); the board adds its anchors, its limits
 * ({@link MAX_COMMENT_BYTES}, {@link MAX_THREADS}), who may delete, and
 * handing threads to the agent.
 *
 * The comment state is reported to the Shell (its Comments button and
 * count) through `services/shell.ts`, which also brings the Shell's
 * `comments_mode` and `comments_list` commands here.
 */

import { create } from 'zustand';
import { toast } from '@openartifactsai/ui';
import type { CommentThread } from '@openartifactsai/runtime';
import { COMMENT_TEXT_BYTES, createComments, localDrafts, openMessageCount, showMarksForComments } from '@openartifactsai/editor-kit';
import { boardPointTarget, elementBounds, type Box } from '@openartifactsai/whiteboard-core';
import { surfaceRef } from '../canvas/BoardSurface.tsx';
import { boardToScreen, screenToBoard, type Point } from '../lib/camera.ts';
import { revealBox } from '../services/navigation.ts';
import { maybeSession } from '../services/session.ts';
import { isPinching, panToPoint } from '../services/viewport.ts';
import { onShellCommand, setShellReport } from '../services/shell.ts';
import { boardScope } from '../services/storage-scope.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { currentMeasures, shownMeasures } from '../state/measures.ts';
import { seenBoard, useShownBoard } from '../state/shown-board.ts';
import { useTool } from '../state/tool.ts';
import { ASKS, spotOf, usefulAt } from './ask-words.ts';
import { boardPlaces, headBox, wholeIds } from './board-places.ts';
import { anchorPlace, areaCommentDraft, isCommentDraft, pointCommentDraft, threadAnchor, type BoardAnchor, type CommentDraft } from './comment-places.ts';
import { droppedPart } from './layer-spot.ts';
import { cellAtClient, partDraft, postingWords } from './say-words.ts';
import { cellPart } from '@openartifactsai/whiteboard-core';
import { noteHanded } from '../services/agent.ts';
import { boardVersion } from '../services/sync.ts';
import { openPanel, usePinPanel } from './proposal-panel.ts';
import { startSaid, useBoardNotes, useBoardSaidNote, useBoardTitles } from './said.ts';
import { resetRestorePoints, useRestoreItems } from './restore-points.ts';
import { backToNow, lookingBack } from '../state/looking-back.ts';
import { usePreferences } from '../state/preferences.ts';
import { followFromComment } from '../services/link-card.ts';

export {
  anchorPlace,
  areaCommentDraft,
  elementCommentLabel,
  elementsCommentDraft,
  isCommentDraft,
  pointCommentDraft,
  threadAnchor,
  type BoardAnchor,
  type CommentDraft,
  type ThreadPlace,
} from './comment-places.ts';

/** Most UTF-8 bytes of one comment: the editor kit's limit, which its default check enforces. */
export const MAX_COMMENT_BYTES = COMMENT_TEXT_BYTES;

/** Most threads on one board. */
export const MAX_THREADS = 500;

/** What a comment on the whole board is on. */
const WHOLE_BOARD = '整块白板';

/** Screen pixels a press must move in comment mode to comment on an area. */
const AREA_DRAG_PX = 6;

/** Where an anchor sits on the board now (see {@link anchorPlace}). */
function placeNow(anchor: string) {
  return anchorPlace(anchor, useBoard.getState().board.content.elements, currentMeasures(), useCamera.getState().camera.zoom);
}

/** What the words begun there were about is gone from the board: the list is where they are taken up again. */
export function lostPlace(anchor: BoardAnchor): boolean {
  return anchor.anchor !== '' && placeNow(anchor.anchor) === undefined;
}

/**
 * The same things picked again, wherever on them the pin was put (a click on one element counts as that element):
 * words begun on them are there. An empty spot and a dragged area are only themselves.
 */
function samePlace(a: BoardAnchor, b: BoardAnchor): boolean {
  const things = (anchor: BoardAnchor): string | null => {
    const ids = isCommentDraft(anchor) && !('w' in anchor.at && !anchor.location?.['picked']) ? anchor.location?.['ids'] : undefined;
    return Array.isArray(ids) && ids.length > 0 ? [...ids].map(String).sort().join(' ') : null;
  };
  // Words of a part, or one cell, are their own place.
  const part = (anchor: BoardAnchor): string => {
    const { part: path, text } = (anchor.location ?? {}) as { part?: string; text?: { quote?: string } };
    return path === undefined ? '' : JSON.stringify([path, text?.quote ?? null]);
  };
  const one = things(a);
  return one !== null && one === things(b) && part(a) === part(b);
}

/**
 * The board's comments: the editor kit's controller, with the board's
 * anchors (the encoded core anchor, plus what a new comment's draft worked
 * out about it), limits, permissions and agent requests. Its store is
 * {@link useComments}.
 */
const createBoardComments = () => createComments<BoardAnchor>({
  notify: (message) => toast.add(message),
  openLink: followFromComment,
  parse: (anchor) => ({ anchor }),
  marked: (spot, framed) => {
    // 回一句也是开始批注：藏着的标记回来。
    usePreferences.getState().setHideCommentMarks(false);
    // 记下这会儿在哪：写着的时候那样东西删了，框子还在原处。
    return { ...spot, at: placeNow(spot.anchor)?.point, framed };
  },
  read: threadAnchor,
  serialize: (anchor) => anchor.anchor,
  label: (anchor) => anchor.label ?? boardPlaces.now!(anchor).label ?? (wholeIds(anchor) ? '一样东西' : '白板'),
  detail: (anchor) => anchor.detail,
  asks: (text, on, { anchor }) => ASKS.asksIn(text, on, (word) => usefulAt(word, spotOf(anchor))),
  location: (anchor) => anchor.location ?? {},
  canComment: () => maybeSession()?.canComment ?? false,
  canSendToAgent: () => maybeSession()?.canAsk ?? false,
  canRemove: () => maybeSession()?.canRemoveComments ?? false,
  // Each hand-over to the agent: its answer on the board is one step to take back (`services/sync.ts`).
  handing: (send) => noteHanded(send),
  // The card's ⋯ menu: "回到这条之前" once the agent has written for the thread.
  useThreadItems: (thread) => useRestoreItems(thread, () => boardComments.store.getState().setActive(null)),
  // A thread with a panel to adopt: its pin opens the panel, and so does the small card in the thread.
  usePinPanel: (threadId) => usePinPanel(threadId),
  useSaidNote: (thread) => useBoardSaidNote(thread),
  useNotes: (thread) => useBoardNotes(thread),
  useTitles: () => useBoardTitles(),
  // A comment on a part of an element ends its title with what it is about: two lines rather than cut off.
  wrapsTitle: (thread) => typeof thread.location?.part === 'string',
  openPanel: (id) => openPanel(id),
  noun: 'board',
  maxThreads: MAX_THREADS,
  // The whole board: no pin; written from the "All comments" panel.
  wholeArtifact: () => ({ anchor: '', label: WHOLE_BOARD, location: {} }),
  same: (a, b) => samePlace(a, b) || (wholeIds(a)?.length === 1 && String(wholeIds(a)) === String(wholeIds(b))),
  many: boardPlaces,
  draftStore: () => localDrafts(boardScope()),
  // A row of the "All comments" panel: the thread's place comes into view.
  reveal: (anchor) => {
    const place = anchorPlace(anchor.anchor, useBoard.getState().board.content.elements, currentMeasures(), useCamera.getState().camera.zoom);
    // 说着几样、一屏放不下的：去标记站着的那一样，卡片贴着它；对准几样当中，常常一样也看不见。
    const several = wholeIds(anchor);
    const head = several && several.length > 1 ? headBox(several, useShownBoard.getState().board.content.elements, currentMeasures()) : undefined;
    if (place?.rect) revealBox(place.rect, head);
    else if (place) panToPoint(place.point);
  },
});

/** Opens or closes the "All comments" panel (opening closes the version panel: both sit at the right edge). */
export function toggleCommentList(open?: boolean): void {
  const state = useComments.getState();
  state.setListOpen(open ?? !state.listOpen);
}

/**
 * Hides or shows the comment pins on the board, for this viewer only. Hiding also leaves comment mode (its pins would
 * be hidden under the person's hands); showing them again, or starting a comment, is {@link startComments}'s business.
 */
export function setCommentMarksHidden(hidden: boolean): void {
  if (hidden && useTool.getState().commentMode) useTool.getState().setCommentMode(false);
  usePreferences.getState().setHideCommentMarks(hidden);
}

/** The comments store (threads, the open card, the draft, the list). */
export let boardComments = createBoardComments();
export let useComments = boardComments.store;

/**
 * Comment mode under the pointer (board units): the area being dragged, and
 * the box of the element a click would comment on (outlined, as in every
 * editor).
 */
export const useCommentDrag = create<{ dragging: Box | null; hover: Box | null }>()(() => ({ dragging: null, hover: null }));

/** The box of the element under a board point, or null (the board itself). */
function elementBoxAt(point: Point): Box | null {
  const { elements } = seenBoard();
  const measures = shownMeasures();
  const id = boardPointTarget(point.x, point.y, elements, measures).selected[0];
  const element = id === undefined ? undefined : elements.find((other) => other.id === id);
  const box = element ? elementBounds(element, measures) : undefined;
  return box && box.w > 0 && box.h > 0 ? box : null;
}

const sameBox = (a: Box | null, b: Box | null): boolean => a === b || Boolean(a && b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h);

/** A new comment at a press: on the table cell there, else on what is at the board point. */
function draftAt(client: Point, point: Point): CommentDraft {
  const cell = cellAtClient(client.x, client.y);
  return (cell && partDraft(cell.id, cellPart(cell.row, cell.column), null))
    ?? pointCommentDraft(point, seenBoard().elements, shownMeasures(), useCamera.getState().camera.zoom);
}

/** What a pin dropped at a board point is then on: the table cell there, else what is at the point. */
export function anchorAtBoard(point: Point): CommentDraft {
  const bounds = surfaceRef.current?.getBoundingClientRect();
  const at = boardToScreen(useCamera.getState().camera, point);
  return draftAt({ x: at.x + (bounds?.left ?? 0), y: at.y + (bounds?.top ?? 0) }, point);
}

/**
 * What a thread dropped at a board point is then on. One on a drawing's layer, dropped on the same drawing, is on
 * the layer there (else on the whole drawing); any other goes where a new pin would.
 */
function droppedAnchor(id: string, point: Point): CommentDraft {
  const { elements } = seenBoard();
  const measures = shownMeasures();
  const target = boardPointTarget(point.x, point.y, elements, measures).selected[0];
  const part = droppedPart(useComments.getState().threads.find((thread) => thread.id === id)?.location, target, point);
  if (part === undefined) return anchorAtBoard(point);
  return (part !== null && target !== undefined ? partDraft(target, part, null) : undefined) ?? pointCommentDraft(point, elements, measures, useCamera.getState().camera.zoom);
}

/** Moves a thread's pin to a board point (re-anchoring it to what is there). */
export function moveThread(id: string, point: Point): Promise<void> {
  return boardComments.move(id, droppedAnchor(id, point));
}

/** The open (unresolved) threads. */
export function openThreads(threads: readonly CommentThread[]): CommentThread[] {
  return threads.filter((thread) => thread.status === 'open');
}

/** The board point under a client position. */
function boardPointAt(clientX: number, clientY: number, surface: HTMLElement): Point {
  const bounds = surface.getBoundingClientRect();
  return screenToBoard(useCamera.getState().camera, { x: clientX - bounds.left, y: clientY - bounds.top });
}

/**
 * Comment mode's presses: a click drops a draft pin, a drag drafts an area
 * comment. Listens in the capture phase so the tools never see the press.
 */
function watchCommentPresses(): () => void {
  let press: { pointerId: number; start: Point; startClient: Point } | null = null;
  let hoverFrame = 0;
  const setHover = (hover: Box | null): void => {
    if (!sameBox(useCommentDrag.getState().hover, hover)) useCommentDrag.setState({ hover });
  };
  /** Outlines the element under a resting pointer (one pick per frame). */
  const trackHover = (event: PointerEvent): void => {
    const surface = surfaceRef.current;
    const over =
      !lookingBack() &&
      useTool.getState().commentMode &&
      !useTool.getState().handOverride &&
      !event.buttons &&
      surface &&
      event.target instanceof Element &&
      surface.contains(event.target) &&
      !event.target.closest('[data-wb-chrome],[data-no-pan]') &&
      boardComments.canComment();
    cancelAnimationFrame(hoverFrame);
    if (!over) {
      setHover(null);
      return;
    }
    const { clientX, clientY } = event;
    hoverFrame = requestAnimationFrame(() => setHover(elementBoxAt(boardPointAt(clientX, clientY, surface))));
  };
  /** Drops the press in progress without drafting anything. */
  const giveUp = (): void => {
    press = null;
    if (useCommentDrag.getState().dragging !== null) useCommentDrag.setState({ dragging: null });
  };
  const onDown = (event: PointerEvent): void => {
    // A second finger (the camera takes the pair) or a stylus taking over ends the press.
    if (press && event.pointerId !== press.pointerId) {
      giveUp();
      return;
    }
    const surface = surfaceRef.current;
    // Space held: the press pans the board instead.
    if (lookingBack() || !useTool.getState().commentMode || useTool.getState().handOverride || event.button !== 0 || !surface || !(event.target instanceof Element)) return;
    if (!surface.contains(event.target) || event.target.closest('[data-wb-chrome],[data-no-pan]')) return;
    if (!boardComments.canComment()) return;
    event.preventDefault();
    // Fingers still reach the camera, so two of them can pinch.
    if (event.pointerType !== 'touch') event.stopPropagation();
    press = { pointerId: event.pointerId, start: boardPointAt(event.clientX, event.clientY, surface), startClient: { x: event.clientX, y: event.clientY } };
  };
  const onMove = (event: PointerEvent): void => {
    const surface = surfaceRef.current;
    if (!press) {
      trackHover(event);
      return;
    }
    if (event.pointerId !== press.pointerId || !surface) return;
    if (isPinching(surface)) return giveUp();
    if (Math.hypot(event.clientX - press.startClient.x, event.clientY - press.startClient.y) < AREA_DRAG_PX) return;
    const point = boardPointAt(event.clientX, event.clientY, surface);
    useCommentDrag.setState({
      dragging: { x: Math.min(press.start.x, point.x), y: Math.min(press.start.y, point.y), w: Math.abs(point.x - press.start.x), h: Math.abs(point.y - press.start.y) },
    });
  };
  const onUp = (event: PointerEvent): void => {
    const surface = surfaceRef.current;
    if (!press || event.pointerId !== press.pointerId || !surface) return;
    if (isPinching(surface)) return giveUp();
    const start = press.start;
    press = null;
    const rect = useCommentDrag.getState().dragging;
    useCommentDrag.setState({ dragging: null });
    const { elements } = seenBoard();
    const measures = shownMeasures();
    const zoom = useCamera.getState().camera.zoom;
    const release = boardPointAt(event.clientX, event.clientY, surface);
    useComments.getState().setDraft(rect && rect.w > 0 && rect.h > 0 ? areaCommentDraft(rect, release, elements, measures, zoom) : draftAt({ x: event.clientX, y: event.clientY }, start));
  };
  const onCancel = (event: PointerEvent): void => {
    if (!press || event.pointerId !== press.pointerId) return;
    giveUp();
  };
  // The camera moves under a still pointer: the next move picks again.
  const onWheel = (): void => {
    cancelAnimationFrame(hoverFrame);
    setHover(null);
  };
  window.addEventListener('pointerdown', onDown, { capture: true });
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  window.addEventListener('wheel', onWheel, { passive: true });
  return () => {
    cancelAnimationFrame(hoverFrame);
    window.removeEventListener('wheel', onWheel);
    window.removeEventListener('pointerdown', onDown, { capture: true });
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
  };
}

/** Reports the comment state to the Shell. */
function reportToShell(): void {
  const { available, listOpen, threads } = useComments.getState();
  setShellReport({
    comments: { available, on: useTool.getState().commentMode, open: listOpen, count: openMessageCount(threads), pageButton: false },
  });
}

/**
 * Starts comments: loads the threads and follows changes, handles comment
 * mode's presses and the Shell's comment commands. Returns a stop function.
 */
export function startComments(): () => void {
  const comments = maybeSession()?.comments ?? null;
  const stops: Array<() => void> = [];
  useComments.setState({ on: useTool.getState().commentMode });
  if (comments) {
    void boardComments.start({ ...comments, create: postingWords(comments.create.bind(comments), () => boardComments.store.getState().draft?.location) });
    stops.push(() => boardComments.stop());
    // The words and cells comments are on are tinted.
    const same = (): boolean => { const at = boardVersion(); return at !== null && at === comments.placedAt?.(); };
    stops.push(startSaid(boardComments.store, { same, subscribe: useBoard.subscribe }));
    stops.push(watchCommentPresses());
  }

  // Leaving comment mode drops an unsent draft. 正在给它加减时不收：离开批注模式就是为了加减它（`many.ts`）。
  stops.push(
    useTool.subscribe((state, previous) => {
      if (state.commentMode !== previous.commentMode) {
        useComments.setState({ on: state.commentMode });
        if (!state.commentMode && useComments.getState().draft && !useComments.getState().adding) useComments.getState().setDraft(null);
        if (!state.commentMode) useCommentDrag.setState({ hover: null });
        reportToShell();
      }
      if (state.handOverride && !previous.handOverride && useCommentDrag.getState().hover !== null) useCommentDrag.setState({ hover: null });
    }),
  );
  // Comment mode turned on from the comments views (a row of the "All comments" panel) is the board's comment tool.
  stops.push(
    useComments.subscribe((state, previous) => {
      if (state.on !== previous.on && state.on !== useTool.getState().commentMode) useTool.getState().setCommentMode(state.on);
    }),
  );
  stops.push(
    useComments.subscribe((state, previous) => {
      if (state.threads !== previous.threads || state.listOpen !== previous.listOpen || state.available !== previous.available) reportToShell();
    }),
  );
  // 打开一条批注：手里拿着的画笔、贴纸先放下（正在改的字失了焦自己落下）。
  stops.push(
    useComments.subscribe((state, previous) => {
      if (state.active !== null && state.active !== previous.active && useTool.getState().tool !== 'select') useTool.getState().pick({ tool: 'select' });
    }),
  );
  stops.push(showMarksForComments(useComments, () => usePreferences.getState().hideCommentMarks, () => usePreferences.getState().setHideCommentMarks(false)));
  // A comment is about the board as it is now: opening one leaves the old version that covers it.
  stops.push(
    useComments.subscribe((state, previous) => {
      if (lookingBack() && ((state.active !== null && state.active !== previous.active) || (state.draft !== null && previous.draft === null))) backToNow();
    }),
  );
  stops.push(
    onShellCommand((command) => {
      if (command.cmd === 'comments_mode') {
        const on = command.on ?? !useTool.getState().commentMode;
        if (on && !boardComments.canComment()) return;
        useTool.getState().setCommentMode(on);
      } else if (command.cmd === 'comments_list') {
        useComments.getState().setListOpen(command.open ?? !useComments.getState().listOpen);
      }
    }),
  );
  reportToShell();
  return () => {
    for (const stop of stops.reverse()) stop();
    resetRestorePoints();
    boardComments = createBoardComments();
    useComments = boardComments.store;
  };
}
