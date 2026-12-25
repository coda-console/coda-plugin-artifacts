// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 指一处：外框上那一颗、页面四周的边、贴着选中的那一条，和 Esc、上下键。 */
import type { Act, Chrome } from '@openartifactsai/editor-kit/chrome';
import { touchLayout } from '@openartifactsai/editor-kit/chrome/facts';
import { isComposingKey } from '@openartifactsai/ui';
import type { Desk } from '../desk.ts';
import { inView } from '../page.ts';
import type { Remarks } from '../remarks.ts';
import type { BottomBar } from './bottom.ts';

/** 在里面打字、拨滑杆：上下键归它们。 */
const TYPING = 'input, textarea, select, [contenteditable="true"], [role="slider"], [role="menu"], [role="listbox"]';

export function connectPoint(chrome: Chrome, bar: BottomBar, { page, pointing, old, panels }: Desk, remarks: Remarks): () => void {
  const view = page.place.ownerDocument.defaultView!;
  let shown = '';
  /** 条上现在是我们放的：看旧版本时那个位置归 `versions.ts`，不去清它的。 */
  let ours = false;
  function draw(): void {
    const { on, able, picked } = pointing.get();
    page.place.toggleAttribute('data-pointing', on);
    const now = JSON.stringify([on, able]);
    if (now !== shown) bar.point(able ? { on, toggle: () => pointing.point(!pointing.get().on) } : null);
    shown = now;
    if (!picked) {
      if (ours) chrome.selection(null);
      ours = false;
      return;
    }
    ours = true;
    const step = (id: string, label: string, by: 1 | -1): Act => ({ kind: 'act', id, label, run: () => pointing.step(by) });
    const steps = [...(picked.more ? [step('bigger', '大一圈', 1)] : []), ...(picked.up > 0 ? [step('smaller', '小一圈', -1)] : [])];
    const { source } = panels.get();
    const panel = source?.of(picked.anchor) ?? null;
    const marked = remarks.marks(picked.anchor);
    chrome.selection({
      rect: seen,
      tools: steps.length > 0 ? [steps] : [],
      ...(source && panel !== null ? { panel: () => source.open(panel) } : {}),
      say: remarks.begin,
      marks() {
        const box = marked && seen();
        return box ? [{ x: box.x + box.w - 12, y: box.y - 12, w: 24, h: 24 }] : [];
      },
    });
  }
  /** 看得见的那一截；全滚出去了、看不见了，条就收着。 */
  const seen = () => inView(page.place, remarks.spot.get().at);

  /** Esc 一下放一样：外框开着的层、气泡，选中的，不指了；看着旧版本就接着放它的，最后回到现在。三个来处都到这里：网页里按的、外面按的、批注的卡片转告的。 */
  const escape = (): boolean => (chrome.state.get().layer !== null ? chrome.close() : remarks.dismiss() || pointing.escape() || old.escape());
  const onEscape = (event: Event): void => {
    if (!event.defaultPrevented && escape()) event.preventDefault();
  };
  const onKey = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || isComposingKey(event)) return;
    if (event.key === 'Escape') return onEscape(event);
    const by = event.key === 'ArrowUp' ? 1 : event.key === 'ArrowDown' ? -1 : null;
    if (by === null || !pointing.get().picked || (event.composedPath()[0] as Element | undefined)?.closest?.(TYPING)) return;
    event.preventDefault();
    pointing.step(by);
  };
  view.addEventListener('keydown', onKey);
  view.addEventListener('ca-escape', onEscape);

  let last = pointing.get().picked?.id;
  const { store } = remarks.comments;
  const stops = [
    pointing.subscribe(({ picked }) => {
      draw();
      if (picked && picked.id !== last && !touchLayout()) grab();
      last = picked?.id;
    }),
    store.subscribe(({ active }, before) => { if (active !== null && active !== before.active && !touchLayout()) grab(); }), // 点的是网页里的标记
    panels.subscribe(draw),
    remarks.spot.subscribe(() => chrome.moved()),
    page.on('heard', ({ message }) => { if (message.kind === 'point-end' || message.kind === 'escape') escape(); }),
  ];
  /** 点在网页里，键盘就归了网页，上下键、Esc 到不了这里：收回来。 */
  function grab(): void {
    const { activeElement } = view.document;
    if (activeElement instanceof view.HTMLIFrameElement) activeElement.blur();
    view.focus();
  }
  draw();
  return () => {
    view.removeEventListener('keydown', onKey);
    view.removeEventListener('ca-escape', onEscape);
    for (const stop of stops) stop();
    if (ours) chrome.selection(null);
    bar.point(null);
  };
}
