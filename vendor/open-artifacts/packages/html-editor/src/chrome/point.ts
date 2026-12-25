// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 指一处：外框上那一颗、页面四周的边、贴着选中的那一条，和 Esc、上下键。 */
import type { Act, Chrome } from '@openartifactsai/editor-kit/chrome';
import { touchLayout } from '@openartifactsai/editor-kit/chrome/facts';
import { isComposingKey } from '@openartifactsai/ui';
import type { Desk } from '../desk.ts';
import { pinRects } from '../pins.ts';
import type { Remarks } from '../remarks.ts';
import type { BottomBar } from './bottom.ts';

/** 在里面打字、拨滑杆：上下键归它们。 */
const TYPING = 'input, textarea, select, [contenteditable="true"], [role="slider"], [role="menu"], [role="listbox"]';

/** 离选中的那一处这么近的标记，条才可能压到。 */
const NEAR = 120;

export function connectPoint(chrome: Chrome, bar: BottomBar, { page, pointing, panels }: Desk, remarks: Remarks): () => void {
  const view = page.place.ownerDocument.defaultView!;
  // 外框的新收起合进来以前没有这两样，合了以后去掉问号。
  const motion = chrome.motion as { aside?(on: boolean): void };
  const tucked = (): boolean => (chrome.state.get() as { tucked?: boolean }).tucked === true;
  let shown = '';
  let pins: ReturnType<typeof page.pins> | null = null;
  function draw(): void {
    const { on, able, picked } = pointing.get();
    page.place.toggleAttribute('data-pointing', on);
    const now = JSON.stringify([on, able]);
    if (now !== shown) bar.point(able ? { on, toggle: () => pointing.point(!pointing.get().on) } : null);
    shown = now;
    if (!picked) {
      pins?.stop();
      pins = null;
      return chrome.selection(null);
    }
    pins ??= page.pins(() => chrome.moved());
    const step = (id: string, label: string, by: 1 | -1): Act => ({ kind: 'act', id, label, run: () => pointing.step(by) });
    const steps = [...(picked.more ? [step('bigger', '大一圈', 1)] : []), ...(picked.up > 0 ? [step('smaller', '小一圈', -1)] : [])];
    const { source } = panels.get();
    const panel = source?.of(picked.anchor) ?? null;
    chrome.selection({
      rect: seen,
      tools: steps.length > 0 ? [steps] : [],
      ...(source && panel !== null ? { panel: () => source.open(panel) } : {}),
      say: remarks.begin,
      // 附近的标记都让开：这一样自己的、里面几个字的、调整的滑杆。
      marks() {
        const box = seen();
        return box ? pinRects(pins?.placed() ?? []).filter((one) => one.x + one.width > box.x - NEAR && one.x < box.x + box.w + NEAR && one.y + one.height > box.y - NEAR && one.y < box.y + box.h + NEAR)
          .map(({ x, y, width, height }) => ({ x, y, w: width, h: height })) : [];
      },
    });
  }
  /** 看得见的那一截；全滚出去了、看不见了，条就收着。 */
  function seen(): { x: number; y: number; w: number; h: number } | null {
    const { at } = remarks.spot.get();
    if (!at) return null;
    const around = page.place.getBoundingClientRect();
    const [left, top] = [Math.max(at.x, around.left), Math.max(at.y, around.top)];
    const [right, bottom] = [Math.min(at.x + at.width, around.right), Math.min(at.y + at.height, around.bottom)];
    return right - left > 0 && bottom - top > 0 ? { x: left, y: top, w: right - left, h: bottom - top } : null;
  }

  /** Esc 一下放一样：外框开着的层、气泡，选中的，最后才是不指了。三个来处都到这里：网页里按的、外面按的、批注的卡片转告的。 */
  const escape = (): boolean => (chrome.state.get().layer !== null ? chrome.close() : remarks.dismiss() || pointing.escape());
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
  let aside = false;
  /** 在指的时候左上、右上让开；放下回到之前的样子。 */
  const yields = (on: boolean): void => {
    if (on !== aside) motion.aside?.(aside = on);
  };
  let away = tucked();
  const { store } = remarks.comments;
  const stops = [
    pointing.subscribe(({ on, picked }) => {
      yields(on);
      draw();
      if (picked && picked.id !== last && !touchLayout()) grab();
      last = picked?.id;
    }),
    store.subscribe(({ active }, before) => { if (active !== null && active !== before.active && !touchLayout()) grab(); }), // 点的是网页里的标记
    // 指着的时候整套收起，就是回去用网页：把指的也放下。
    chrome.state.subscribe(() => {
      if (tucked() && !away && pointing.get().on) pointing.point(false);
      away = tucked();
    }),
    panels.subscribe(draw),
    remarks.spot.subscribe(() => chrome.moved()),
    page.on('heard', ({ message }) => { if (message.kind === 'point-end') escape(); }),
  ];
  /** 点在网页里，键盘就归了网页，上下键、Esc 到不了这里：收回来。 */
  function grab(): void {
    const { activeElement } = view.document;
    if (activeElement instanceof view.HTMLIFrameElement) activeElement.blur();
    view.focus();
  }
  yields(pointing.get().on);
  draw();
  return () => {
    yields(false);
    view.removeEventListener('keydown', onKey);
    view.removeEventListener('ca-escape', onEscape);
    for (const stop of stops) stop();
    pins?.stop();
    chrome.selection(null);
    bar.point(null);
  };
}
