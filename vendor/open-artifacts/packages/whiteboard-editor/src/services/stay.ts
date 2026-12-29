// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * Where this pane left the board: the board point in the middle of the
 * surface, the zoom, and the old version looked at. The host keeps it, so the
 * page comes back there after it was thrown away and opened again. The camera
 * this tab remembers is for hosts that keep no place: it would bring back a
 * view the host has let go of. A view that is still the one the board opened with is not a place:
 * such a board opens as it always does.
 */

import type { JsonRecord } from '@openartifactsai/runtime';
import { centerOn, clampZoom, recallCamera, sameCamera } from '../lib/camera.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { lookingBack } from '../state/looking-back.ts';
import { shownVersion, useShownBoard } from '../state/shown-board.ts';
import { openedAtElement } from './deep-links.ts';
import { openedKey, startOpeningView } from './opening-view.ts';
import { maybeSession } from './session.ts';
import { boardScope } from './storage-scope.ts';
import { boardVersions } from './version-history.ts';
import { setCamera } from './viewport.ts';

export interface BoardPlace { x: number; y: number; zoom: number }

/** Fine enough that coming back draws the very same transform. */
const round = (value: number): number => Math.round(value * 1e8) / 1e8;

/** Where the board stands now; `null` while that cannot be told: under its veil, an old version still being read, a panel's effect drawn over it. */
export function stayNow(): JsonRecord | null {
  const { camera, width, height } = useCamera.getState();
  if (!useBoard.getState().revealed || width <= 1 || height <= 1) return null;
  const { viewing } = boardVersions.store.getState();
  if (viewing ? shownVersion() !== viewing.n : lookingBack() || useShownBoard.getState().board !== useBoard.getState().board) return null;
  const opened = recallCamera(openedKey(boardScope()));
  const still = opened !== undefined && sameCamera(camera, opened);
  const { x, y, zoom } = camera;
  return { ...(viewing ? { old: viewing.n } : {}), ...(still ? {} : { x: round(x + width / 2 / zoom), y: round(y + height / 2 / zoom), zoom: round(zoom) }) };
}

/** The place in what the host kept, if it holds one. */
export function placeIn(stayed: JsonRecord | undefined): BoardPlace | undefined {
  const { x, y, zoom } = stayed ?? {};
  return [x, y, zoom].every((one) => typeof one === 'number' && Number.isFinite(one)) ? { x: x as number, y: y as number, zoom: clampZoom(zoom as number) } : undefined;
}

/** Shows `place` until the board is revealed and its surface has a size. Returns a function that stops. */
export function startPlace({ x, y, zoom }: BoardPlace): () => void {
  let stop = (): void => {};
  const put = (): void => {
    const { width, height } = useCamera.getState();
    if (width <= 1 || height <= 1) return;
    setCamera(centerOn({ x, y }, zoom, width, height));
    if (useBoard.getState().revealed) stop();
  };
  const offs = [
    useCamera.subscribe((state, previous) => {
      if (state.width !== previous.width || state.height !== previous.height) put();
    }),
    useBoard.subscribe((state, previous) => {
      if (state.revealed !== previous.revealed) put();
    }),
  ];
  stop = () => {
    for (const off of offs.splice(0)) off();
  };
  put();
  return stop;
}

/**
 * Shows the view the board opens with. A host that keeps where this pane left it is the only one asked: there, or as
 * every board opens when it says nothing. With any other host, and on a page opened at an element, `ownView` (the
 * camera this tab remembers is back, or that element) stands. Answers how to stop, and the old version that was
 * looked at.
 */
export function startFirstView(key: string, ownView: boolean): { stop: () => void; old?: number } {
  const focus = openedAtElement() === undefined ? maybeSession()?.focus : undefined;
  const stayed = focus?.stayed?.();
  const place = placeIn(stayed);
  const old = stayed?.['old'];
  const stop = place ? startPlace(place) : focus?.stayed || !ownView ? startOpeningView(key) : (): void => {};
  return { stop, ...(typeof old === 'number' ? { old } : {}) };
}

/** Looks at version `n` again; one that is gone or cannot be read leaves the board as it is now. */
export async function lookAgain(n: number): Promise<void> {
  await boardVersions.show(n);
  const { viewing, error } = boardVersions.store.getState();
  if (viewing?.n === n && error !== null) boardVersions.now();
}
