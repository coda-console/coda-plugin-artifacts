// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 网页编辑器的入口：网页占满，在客户端的隔离框里真的跑；指一处、批注、版本、调整叠在上面。
 *
 * 只认宿主给的能力（`window.openartifacts`），不认模块的路由。对宿主的约定和文档编辑器一样：`mount(容器, 作用域)` 回答同步卸载的函数。
 * 文件里的整份文字是唯一的真相，这里不改它；会改的只有采纳和恢复，都经宿主的能力写。
 */
import { touchLayout } from '@openartifactsai/editor-kit/chrome/facts';
import { watchPress } from '@openartifactsai/editor-kit/chrome/words';
import { createStrips } from '@openartifactsai/editor-kit/ask/react';
import { connectHost } from '@openartifactsai/editor-kit/session';
import { toast } from '@openartifactsai/ui';
import { createElement } from 'react';
import { createPageAsk, makeRoom, stripPlaces } from './ask.ts';
import { mountPageChrome } from './chrome/mount.ts';
import { createPanels, type Desk } from './desk.ts';
import { createFocus } from './focus.ts';
import { mountOver } from './over.tsx';
import { openPage } from './page.ts';
import { createPointing } from './pointing.ts';
import { createRemarks } from './remarks.ts';
import { createStay } from './stay.ts';
import { RemarksView } from './RemarksView.tsx';
import { createVersions } from './versions.ts';
import './styles.css';

function mount(container: HTMLElement, scope: string): () => void {
  let stops: (() => void)[] = [];
  let mounted = true;
  const chrome = mountPageChrome(container);
  const place = container.ownerDocument.createElement('div');
  place.className = 'hp-page';
  const over = container.ownerDocument.createElement('div');
  over.className = 'hp-over';
  const spots = container.ownerDocument.createElement('div');
  spots.className = 'hp-over';
  container.append(place, spots, over);
  void connectHost(['page', 'text', 'comments', 'history', 'links', 'agent', 'proposals', 'focus'], null).then(({ caps }) => {
    if (!mounted) return;
    if (!caps.page) throw new Error('宿主没有给这份网页。');
    const notify: Desk['notify'] = (message) => void toast.add(message);
    const page = openPage(caps.page, place, chrome.title());
    const versions = createVersions({ page, notify });
    const pointing = createPointing({ page, old: versions, notify, ...(touchLayout() ? { press: (free) => watchPress(container.ownerDocument, { free }) } : {}) });
    const panels = createPanels();
    const remarks = createRemarks({ page, old: versions, pointing, panels, caps, scope, notify, covered: chrome.covered });
    const stay = createStay({ page, viewer: versions.viewer, stayed: caps.focus?.stayed?.() });
    const focus = createFocus({ focus: caps.focus, page, pointing, chosen: { get: remarks.chosen, subscribe: remarks.comments.store.subscribe }, old: versions, panels, layer: spots, covered: chrome.covered, stay: stay.now });
    const touch = touchLayout();
    const ask = createPageAsk({ remarks, page, pointing, old: versions, panels });
    const strips = createStrips(ask, { panel: remarks.shelf.panelOf, taken: remarks.shelf.taken, openPanel: (id) => panels.get().source?.open(id), touch, back: remarks.back });
    remarks.skips(strips.bare, (redraw) => strips.store.subscribe(redraw));
    remarks.holds(() => ask.store.getState().full?.anchor ?? null, (redraw) => ask.store.subscribe(redraw));
    const places = stripPlaces({ page, remarks, strips });
    chrome.connect({ scope, page, pointing, old: versions, comments: remarks.comments, panels, pointed: focus, eye: remarks.state, caps, notify, goto: remarks.goto }, { versions, remarks, ask });
    const room = makeRoom({ ask, remarks, page, chrome: chrome.frame, content: container, touch });
    remarks.start();
    strips.start();
    stay.start();
    // 手指点了别的一样：做完的那几条小条收掉。
    let last: number | undefined;
    const moved = pointing.subscribe(({ on, picked }) => {
      if (on && picked && picked.root !== last) strips.touched();
      last = picked?.root;
    });
    const view = createElement(RemarksView, { remarks, page, old: versions, ask, strips, places, chrome: chrome.frame, touch });
    // 「请助手做」要在批注停下以前停：正交着的那句，卡片里不再留一份。
    stops = [mountOver(over, view), moved, room.stop, strips.stop, places.stop, ask.stop, remarks.stop, stay.stop, focus.stop, pointing.stop, page.close];
  });
  return () => {
    mounted = false;
    chrome.destroy();
    for (const stop of stops) stop();
    place.remove();
    spots.remove();
    over.remove();
  };
}

declare global {
  interface Window {
    codaHtml: { mount: typeof mount };
  }
}

window.codaHtml = { mount };
