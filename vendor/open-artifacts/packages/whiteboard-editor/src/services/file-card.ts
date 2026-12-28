// 已修改（Coda Artifacts）：新增文件。文件大卡在这块板上的那一套：取样子的、看谁快进画面的、发名额的，各一个；和卡片对外的动作。见 vendor/open-artifacts/CHANGES.md。
/**
 * What is in the files big link cards point at: one desk that asks for it, one observer that tells which cards are near
 * the view, and the slots of the pages that run, for the whole board. The card itself is `elements/FileCard.tsx`; how a
 * file is drawn is editor-kit's `face/`.
 *
 * Nothing here touches the page until a card is shown.
 */
import { followLink } from '@openartifactsai/protocol';
import { linkFolder } from '@openartifactsai/editor-kit';
import { createDesk, createNear, createPace, drawsOf, lateFigures, RUNS, type Desk, type Draw, type Near, type Place } from '@openartifactsai/editor-kit/face';
import { canRunAgain, type NotRunning } from '@openartifactsai/editor-kit/frame';
import { pageClock } from '@openartifactsai/editor-kit/frame/start';
import type { BoardElement, ElementId } from '@openartifactsai/whiteboard-core';
import { boardPressed, surfaceRef } from '../canvas/surface.ts';
import { boardHasKeyboard, embedIsLive, embedStopFor, enterEmbed, runEmbedAgain, useEmbedStops } from '../elements/embed-control.ts';
import { useCamera } from '../state/camera.ts';
import { useSelection } from '../state/selection.ts';
import { useShownBoard } from '../state/shown-board.ts';
import { createSlots, useSlots, type Slots } from './live-slots.ts';
import { maybeSession } from './session.ts';

/** How far outside the view cards are drawn, screen pixels; how many pages run at once. A phone has less room for both. */
const ROOMY = { margin: 200, pages: 4 } as const;
const TIGHT = { margin: 100, pages: 2 } as const;
const room = (): typeof ROOMY | typeof TIGHT => (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? TIGHT : ROOMY);

/** The place in the workspace a link card points at; `undefined` when it does not point at a file there. */
export function placeOf(href: string): Place | undefined {
  const target = followLink(href, linkFolder(maybeSession()?.links));
  if (target?.kind !== 'file') return undefined;
  return { path: target.path, ...(target.fragment === undefined ? {} : { at: target.fragment }) };
}

/** The icon of the format of the workspace file a link points at; `undefined` for any other link, or a kind nobody knows. */
export function iconOf(href: string): string | undefined {
  const place = placeOf(href);
  return place && maybeSession()?.faces?.icon?.(place.path);
}

/** Whether what is in the card's file can be shown on the board. */
export function canLookInside(element: BoardElement): boolean {
  if (element.type !== 'link') return false;
  const place = placeOf(element.href);
  return place !== undefined && maybeSession()?.faces?.sees(place.path) === true;
}

/** Whether the file there is one that runs on the board (a page), by its name. */
export function runsHere({ path }: Place): boolean {
  const format = maybeSession()?.faces?.formatOf(path);
  return format !== undefined && RUNS.has(format);
}

interface Board {
  desk: Desk;
  near: Near;
  draws: ReturnType<typeof drawsOf>;
  pace: ReturnType<typeof createPace>;
  slots: Slots;
  figures: ReturnType<typeof lateFigures>;
}
let board: Board | null = null;

/** How far the middle of an item is from the middle of the view, screen pixels. */
function farOf(id: ElementId): number {
  const element = useShownBoard.getState().byId.get(id);
  if (element?.type !== 'link') return Infinity;
  const { camera, width, height } = useCamera.getState();
  return Math.hypot((element.x + (element.w ?? 0) / 2 - camera.x) * camera.zoom - width / 2, (element.y + (element.h ?? 0) / 2 - camera.y) * camera.zoom - height / 2);
}

/** Diagrams in documents wait this long after the board stopped moving and the cards themselves are drawn, milliseconds. */
const CALM_MS = 200;

/** Whether a diagram must wait: one drawn while the board is dragged or zoomed would be felt. Asked again and again while one waits. */
function createBusy(calm: () => number): () => boolean {
  let { camera } = useCamera.getState();
  let moved = -Infinity;
  return () => {
    const now = useCamera.getState().camera;
    if (now !== camera) moved = performance.now();
    camera = now;
    return performance.now() - moved < CALM_MS || calm() < CALM_MS || boardPressed.current?.() === true;
  };
}

/** What the board cards' painter needs of this page. */
const paintHost = (pace: (job: () => void) => void) => ({
  iconOf,
  zoom: () => useCamera.getState().camera.zoom,
  onZoom: (heard: () => void) => useCamera.subscribe((state, before) => {
    if (state.camera.zoom !== before.camera.zoom) heard();
  }),
  pace,
  faceName: (personId: string) => {
    const viewer = maybeSession()?.viewer;
    return viewer && viewer.id === personId ? viewer.name : '其他人';
  },
});

/** This board's set; `null` when the host has nothing to show of files. Made when the first card asks. */
export function fileCards(): Board | null {
  if (board) return board;
  const faces = maybeSession()?.faces;
  if (!faces) return null;
  const { margin, pages } = room();
  const pace = createPace({ frame: (run) => requestAnimationFrame(run), now: () => performance.now() });
  const figures = lateFigures(createBusy(pace.calm));
  let painted: Promise<Draw> | undefined; // one painter for the board's cards: they share a budget of pixels
  board = {
    desk: createDesk({ host: faces, clock: pageClock }),
    near: createNear({ observer: (hear) => new IntersectionObserver(hear, { root: surfaceRef.current, rootMargin: `${margin}px` }), clock: pageClock }),
    draws: drawsOf(figures.get, { board: () => painted ??= import('../export/board-face.ts').then(({ boardFace }) => boardFace(paintHost(pace))) }),
    pace,
    figures,
    slots: createSlots({ most: pages, far: farOf, clock: pageClock, tell: (slots) => useSlots.setState({ slots }) }),
  };
  return board;
}

/** The board is left: the next one starts over. */
export function resetFileCards(): void {
  board?.desk.close();
  board?.near.close();
  board?.slots.close();
  board?.figures.end();
  board = null;
  insides.clear();
  giveUp();
  useSlots.setState({ slots: new Set() });
}

/** Runs the page of a card, in the place of the one longest left alone when no more may run. */
export function runCard(id: ElementId): void {
  if (wanted?.id !== id) giveUp();
  board?.slots.run(id);
}

/* ------------------------------------------------------------------------ */
/* Going into a page                                                        */
/* ------------------------------------------------------------------------ */

/** What is in a page's card now. `key`: its contents, `undefined` while its look is on its way; `how`: how running it went. */
export interface Inside {
  key?: string;
  how?: 'up' | NotRunning;
}
/** The cards there is something to go into, as they tell it themselves ({@link cardInside}). */
const insides = new Map<ElementId, Inside>();

/** The one card a person asked to go into before its page was up. One at a time: this is where every such ask is kept. */
let wanted: { id: ElementId; stop: () => void } | null = null;

function giveUp(): void {
  wanted?.stop();
  wanted = null;
}

/** Keeps that `id` is to be gone into once it is up, until the person turns to something else. */
function want(id: ElementId): void {
  giveUp();
  const stop = useSelection.subscribe(({ ids, editing }) => {
    if (editing !== null || ids.length !== 1 || ids[0] !== id) giveUp();
  });
  wanted = { id, stop };
}

/** Whether the page may still come up by itself. The rest wait for the person (`held`), or never run here. */
const mayComeUp = ({ how }: Inside): boolean => how !== 'held' && how !== 'update' && how !== 'no';

/**
 * A card tells what is in it now; `null`: nothing to go into. The card wanted goes on from here: set running when it can
 * be, handed the keyboard when it is up. Only if the person is still there, though: the card selected alone and the
 * keyboard on the board; they may have begun to write elsewhere. What cannot be gone into is let go, and its link does
 * not open now either: that would come long after the press.
 */
export function cardInside(id: ElementId, now: Inside | null): void {
  if (now === null) insides.delete(id);
  else insides.set(id, now);
  if (wanted?.id !== id) return;
  if (now?.how === 'up') {
    giveUp();
    if (embedIsLive(id) && boardHasKeyboard()) enterEmbed(id);
  } else if (now === null || !mayComeUp(now) || board?.slots.refused(id)) giveUp();
  else if (now.key !== undefined) board?.slots.run(id);
}

/**
 * A double click or Enter on a big card. A page is gone into to use it: at once when it is up, else once it is (its look
 * may still be on its way). One stopped for taking the keyboard runs again. `false` when there is nothing here to go into
 * (not a page, one that hung last time, one that cannot run here): then its link opens.
 */
export function enterCard(id: ElementId): boolean {
  giveUp();
  const now = insides.get(id);
  if (!now) return false;
  if (now.how === 'up') return enterEmbed(id);
  if (now.key !== undefined && board?.slots.refused(id)) {
    const stopped = embedStopFor(useEmbedStops.getState().stops, id, now.key);
    if (stopped === undefined || !canRunAgain(stopped)) return false;
    runEmbedAgain(id);
    runCard(id);
    return true;
  }
  if (!mayComeUp(now)) return false;
  useSelection.getState().select([id]);
  want(id);
  if (now.key !== undefined) board?.slots.run(id);
  return true;
}
