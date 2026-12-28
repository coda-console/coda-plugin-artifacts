// 已修改（Coda Artifacts）：新增文件，代替上游的 auto-fit.ts。只管打开那一下；之后内容变了、窗口变了，画面都不动。见 vendor/open-artifacts/CHANGES.md。
/**
 * The view a board opens with (`lib/opening.ts` says where that is).
 *
 * It is set while the page is still under its veil, again whenever the
 * board, the sizes measured of it or the surface change, so that the page is
 * revealed on what has settled. From then on nothing here moves the view.
 *
 * A view the viewer left is restored instead. The camera is remembered on
 * every change, the opening view included, so what the board opened with is
 * remembered beside it: a camera that is still that one is nobody's.
 */

import { recallCamera, rememberCamera, sameCamera } from '../lib/camera.ts';
import { openingCamera, READABLE_ZOOM } from '../lib/opening.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { currentMeasures, useMeasures } from '../state/measures.ts';
import { contentBounds } from './navigation.ts';
import { restoreCamera, setCamera } from './viewport.ts';

/** Where the camera the board opened with is remembered. */
export const openedKey = (key: string): string => `opened:${key}`;

/**
 * Restores the view the viewer left this board with; `false` when there is
 * none. Without a record of what the board opened with (one kept by an older
 * version), a camera too far out to read is taken for a fit the page made.
 */
export function restoreOwnView(key: string): boolean {
  const camera = recallCamera(key);
  if (camera === undefined) return false;
  const opened = recallCamera(openedKey(key));
  if (opened === undefined ? camera.zoom < READABLE_ZOOM : sameCamera(camera, opened)) return false;
  return restoreCamera(key);
}

/** Moves to the view the board opens with. `false` while the surface has no size yet. */
export function showOpeningView(key: string): boolean {
  const { width, height, insets } = useCamera.getState();
  if (width <= 1 || height <= 1) return false;
  const { elements } = useBoard.getState().board.content;
  const measures = currentMeasures();
  const items = elements.flatMap((element) => (element.type === 'arrow' ? [] : (contentBounds([element], measures) ?? [])));
  setCamera(openingCamera(contentBounds(elements, measures), items, { width, height, insets }));
  rememberCamera(openedKey(key), useCamera.getState().camera);
  return true;
}

/** Opens the board until it is revealed (and the surface has a size). Returns a function that stops. */
export function startOpeningView(key: string): () => void {
  const stops: Array<() => void> = [];
  const stop = (): void => {
    for (const off of stops.splice(0)) off();
  };
  const place = (): void => {
    if (showOpeningView(key) && useBoard.getState().revealed) stop();
  };
  stops.push(
    useCamera.subscribe((state, previous) => {
      if (state.width !== previous.width || state.height !== previous.height || state.insets !== previous.insets) place();
    }),
    useMeasures.subscribe((state, previous) => {
      if (state.real !== previous.real) place();
    }),
    useBoard.subscribe((state, previous) => {
      if (state.board.content !== previous.board.content || state.revealed !== previous.revealed) place();
    }),
  );
  place();
  return stop;
}
