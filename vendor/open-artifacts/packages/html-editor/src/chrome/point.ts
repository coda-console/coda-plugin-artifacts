// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 指一处：外框上那一颗、页面四周的边、贴着选中的那一条，和 Esc、上下键。 */
import type { Act, Chrome } from '@openartifactsai/editor-kit/chrome';
import { tellFirst } from '@openartifactsai/editor-kit';
import { touchLayout } from '@openartifactsai/editor-kit/chrome/facts';
import { isComposingKey } from '@openartifactsai/ui';
import type { PageAsk } from '../ask.ts';
import type { Desk } from '../desk.ts';
import { inView } from '../page.ts';
import { pinRects } from '../pins.ts';
import type { Remarks } from '../remarks.ts';
import type { BottomBar } from './bottom.ts';

/** 在里面打字、拨滑杆：上下键归它们。 */
const TYPING = 'input, textarea, select, [contenteditable="true"], [role="slider"], [role="menu"], [role="listbox"]';

/** 离选中的那一处这么近的标记，条才可能压到。 */
const NEAR = 120;

/** `leave`：正在一处一处加减就退出来，回答用掉了没有。 */
export function connectPoint(chrome: Chrome, bar: BottomBar, { page, pointing, old, panels, pointed }: Desk, remarks: Remarks, ask: PageAsk, leave: () => boolean): () => void {
  const view = page.place.ownerDocument.defaultView!;
  const { store } = remarks.comments;
  let shown = '';
  /** 条上现在是我们放的：看旧版本时那个位置归 `versions.ts`，不去清它的。 */
  let ours = false;
  let pins: ReturnType<typeof page.pins> | null = null;
  function draw(): void {
    const { on, able, picked } = pointing.get();
    page.place.toggleAttribute('data-pointing', on);
    const full = ask.store.getState().full !== null;
    const now = JSON.stringify([on, able, full]);
    if (now !== shown) bar.point(able ? { on, card: full, toggle: () => pointing.point(!pointing.get().on) } : null);
    shown = now;
    const { adding, chosen } = store.getState();
    const several = chosen.length > 1;
    // 「请助手做」开着时这一条收着：大一圈在卡片上，说一句就是卡片里的框。
    if (adding || (!picked && !several) || full) {
      pins?.stop();
      pins = null;
      if (ours) chrome.selection(null);
      ours = false;
      return;
    }
    ours = true;
    pins ??= page.pins(() => chrome.moved());
    const step = (id: string, label: string, by: 1 | -1): Act => ({ kind: 'act', id, label, run: () => pointing.step(by) });
    // 几处选着：`大一圈`、`调整` 都是对一处说的，收起来。
    const steps = !picked || several ? [] : [...(picked.more ? [step('bigger', '大一圈', 1)] : []), ...(picked.up > 0 ? [step('smaller', '小一圈', -1)] : [])];
    const { source } = panels.get();
    const panel = !picked || several ? null : source?.of(picked.anchor) ?? null;
    chrome.selection({
      rect: seen,
      tools: steps.length > 0 ? [steps] : [],
      ...(picked?.system && !several ? { words: true } : {}),
      ...(source && panel !== null ? { panel: () => source.open(panel) } : {}),
      say: remarks.begin,
      ...(remarks.more() ? { again: remarks.gather } : {}),
      // 附近的标记都让开：这一样自己的、里面几个字的、调整的滑杆。
      marks() {
        const box = seen();
        return box ? pinRects(pins?.placed() ?? []).filter((one) => one.x + one.width > box.x - NEAR && one.x < box.x + box.w + NEAR && one.y + one.height > box.y - NEAR && one.y < box.y + box.h + NEAR)
          .map(({ x, y, width, height }) => ({ x, y, w: width, h: height })) : [];
      },
    });
  }
  /** 看得见的那一截；全滚出去了、看不见了，条就收着。 */
  const seen = () => inView(page, remarks.spot.get().at);

  /** Esc 一下放一样：外框开着的层、气泡，选中的，不指了；看着旧版本就接着放它的，最后回到现在。三个来处都到这里：网页里按的、外面按的、批注的卡片转告的。 */
  const shut = (): boolean => {
    const open = ask.store.getState().full !== null;
    if (open) ask.close();
    return open;
  };
  const escape = (): boolean => leave() || (chrome.state.get().layer !== null ? chrome.close() : shut() || remarks.dismiss() || pointing.escape() || old.escape() || pointed.dismiss());
  const onEscape = (event: Event): void => {
    if (!event.defaultPrevented && escape()) event.preventDefault();
  };
  const onKey = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || isComposingKey(event)) return;
    if (event.key === 'Escape') return onEscape(event);
    const by = event.key === 'ArrowUp' ? 1 : event.key === 'ArrowDown' ? -1 : null;
    const { on, picked } = pointing.get();
    if (by === null || !on || !picked || (event.composedPath()[0] as Element | undefined)?.closest?.(TYPING)) return;
    event.preventDefault();
    pointing.step(by);
  };
  view.addEventListener('keydown', onKey);
  view.addEventListener('ca-escape', onEscape);

  let last = pointing.get().picked?.id;
  let wasOn = pointing.get().on;
  let aside = false;
  /** 在指的时候左上、右上让开；放下回到之前的样子。 */
  const yields = (on: boolean): void => {
    if (on !== aside) chrome.motion.aside((aside = on));
  };
  let away = chrome.state.get().tucked;
  const stops = [
    pointing.subscribe(({ on, picked }) => {
      if (on && !wasOn && !touchLayout() && !store.getState().adding) tellFirst('html-point', () => chrome.hint('点一下选一处，拖一下框选'));
      wasOn = on;
      yields(on);
      draw();
      if (picked && picked.id !== last && !touchLayout()) grab();
      last = picked?.id;
    }),
    store.subscribe((now, before) => { if (now.chosen !== before.chosen || now.adding !== before.adding) draw(); }),
    store.subscribe(({ active }, before) => { if (active !== null && active !== before.active && !touchLayout()) grab(); }), // 点的是网页里的标记
    // 指着的时候整套收起，就是回去用网页：把指的也放下。
    chrome.state.subscribe(({ tucked }) => {
      const now = tucked && !away;
      away = tucked;
      if (now && pointing.get().on) pointing.point(false);
    }),
    panels.subscribe(draw),
    ask.store.subscribe((now, before) => { if (!now.full !== !before.full) draw(); }),
    remarks.spot.subscribe(() => chrome.moved()),
    page.on('heard', ({ message }) => { if (message.kind === 'point-end' || message.kind === 'escape') escape(); }),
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
    if (ours) chrome.selection(null);
    bar.point(null);
  };
}
