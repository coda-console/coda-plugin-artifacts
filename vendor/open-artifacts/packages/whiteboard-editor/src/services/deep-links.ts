// 已修改（Coda Artifacts）：打开时指着的元素不在了，照平时打开的样子摆，不把整块缩到看不清。正在看旧版本时先回到现在的。点链接换过来时带的那一处（links 能力的 arrival）也在这里跳过去。见 vendor/open-artifacts/CHANGES.md。
/**
 * Links that open the board at an element: a page opened at
 * `#element=<id>` shows that element once the board is shown (instead of
 * the remembered view or the one a board opens with), and a later change of
 * the fragment, or the Shell's `goto_element` command (its own address
 * changed), goes there as a link on the board does (Back returns).
 *
 * An element that is not on the board says so; a page opened at it shows what a board opens with.
 *
 * A link from another file may name a place on this board (the host's
 * `links.arrival()`, told once): the view goes there once the board is shown,
 * from wherever it would have opened; a place the board lacks leaves it there.
 * Pointed at a place again while the board is open (`links.onArrival`), it goes
 * there the same way a link on the board does: Back returns.
 */

import { elementAnchorId, type ElementId } from '@openartifactsai/whiteboard-core';
import type { ChromeCommand } from '@openartifactsai/runtime';
import { useBoard } from '../state/board.ts';
import { backToNow } from '../state/looking-back.ts';
import { announce, notify } from './announce.ts';
import { LINK_PLACE_MISSING_MESSAGE } from '@openartifactsai/editor-kit';
import { goToElement, MISSING_LINK_TARGET_MESSAGE } from './navigation.ts';
import { maybeSession } from './session.ts';
import { showOpeningView } from './opening-view.ts';
import { onShellCommand } from './shell.ts';
import { boardScope } from './storage-scope.ts';

/** The element the page was opened at (`#element=<id>`), if any. */
export function openedAtElement(): ElementId | undefined {
  return typeof location === 'undefined' ? undefined : elementAnchorId(location.hash);
}

/** Says the element a link points at is not on the board. */
function sayMissing(): void {
  announce(MISSING_LINK_TARGET_MESSAGE);
  notify(MISSING_LINK_TARGET_MESSAGE);
}

/** Starts following links to elements (see the module comment); returns a function that stops. */
export function startElementDeepLinks(): () => void {
  /** An element to show once the board is shown, and whether it is the first view (no glide, nothing to go back to). */
  let pending: { id: ElementId; first: boolean } | undefined;
  const opened = openedAtElement();
  if (opened !== undefined) pending = { id: opened, first: true };

  const links = maybeSession()?.links;
  let arrival = links?.arrival();
  const arrive = (): void => {
    if (arrival === undefined || !useBoard.getState().revealed) return;
    const id = elementAnchorId(`#${arrival}`);
    arrival = undefined;
    if (id !== undefined && goToElement(id, { glide: false, back: false })) return;
    announce(LINK_PLACE_MISSING_MESSAGE);
    notify(LINK_PLACE_MISSING_MESSAGE);
  };

  const show = (): void => {
    arrive();
    if (pending === undefined || !useBoard.getState().revealed) return;
    const { id, first } = pending;
    pending = undefined;
    if (goToElement(id, first ? { glide: false, back: false } : {})) return;
    if (first) showOpeningView(boardScope());
    sayMissing();
  };
  const go = (id: ElementId): void => {
    backToNow(); // The element is one of the board as it is now.
    pending = { id, first: pending?.first ?? false };
    show();
  };

  const stopArrivals = links?.onArrival?.((place) => {
    const id = elementAnchorId(`#${place}`);
    if (id !== undefined) return go(id);
    announce(LINK_PLACE_MISSING_MESSAGE);
    notify(LINK_PLACE_MISSING_MESSAGE);
  });
  const stopBoard = useBoard.subscribe((state, previous) => {
    if (state.revealed !== previous.revealed) show();
  });
  const onHashChange = (): void => {
    const id = openedAtElement();
    if (id !== undefined) go(id);
  };
  window.addEventListener('hashchange', onHashChange);
  const stopShell = onShellCommand((command: ChromeCommand) => {
    if (command.cmd === 'goto_element' && elementAnchorId(`#element=${command.id}`) !== undefined) go(command.id);
  });
  show();
  return () => {
    stopBoard();
    stopShell();
    stopArrivals?.();
    window.removeEventListener('hashchange', onHashChange);
  };
}
