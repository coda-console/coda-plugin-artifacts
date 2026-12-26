// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
import type { InsideSays } from '@openartifactsai/editor-kit/frame/inside';
import { HANDY, USES } from '@openartifactsai/editor-kit/frame/uses';

const MOVE = 8;
/** 和框里的手一样：滚轮往下一共滚过这么多，算开始用网页了。 */
const YIELD = 48;
const TYPED = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

/** 静态样子上的手指、滚轮、鼠标，说和框里的手一样的话。画在开着的影子树里，不跑脚本：没有画布，也没有谁拦；没有焦点，键盘到不了。 */
export function stillFingers(place: HTMLElement, still: () => boolean, say: (message: InsideSays) => void): () => void {
  let finger: { x: number; y: number; at: number; empty: boolean; swept: boolean } | null = null;
  let scroller: Element | null = null;
  let scrolledAt = -Infinity;
  /** 滚轮滚的还在滚，到这时为止。 */
  let wheelUntil = -Infinity;
  let [top, down] = [0, 0];
  const now = (): number => performance.now();
  const scrolled = (): void => {
    const was = top;
    top = scroller!.scrollTop;
    scrolledAt = now();
    if (now() >= wheelUntil) return;
    wheelUntil = now() + 150;
    down = Math.max(0, down + top - was);
    if (down <= YIELD) return;
    down = 0;
    say({ kind: 'swiped' });
  };
  /** 影子树里滚动传不到外面，挂在滚的那一层上；重画了就换一层。 */
  const attend = (next: Element | null): void => {
    if (next === scroller) return;
    scroller?.removeEventListener('scroll', scrolled);
    scroller = next;
    top = next?.scrollTop ?? 0;
    next?.addEventListener('scroll', scrolled, { passive: true });
  };
  const hear = (event: Event): void => {
    if (!still()) return void (finger = null);
    const path = event.composedPath().filter((one): one is Element => one instanceof Element);
    attend(path.find(({ localName }) => localName === 'ca-scroll') ?? scroller);
    const { type } = event;
    if (type === 'wheel') return void (wheelUntil = now() + 150);
    if (type === 'pointerdown') return void ((event as PointerEvent).pointerType !== 'touch' && path[0]?.matches(TYPED) && say({ kind: 'swiped' }));
    const { touches, changedTouches } = event as TouchEvent;
    const { clientX: x, clientY: y } = changedTouches[0]!;
    if (type === 'touchstart') {
      if (touches.length > 1) return void (finger && (finger.empty = false));
      const inside = path.slice(0, path.indexOf(place));
      const own = inside.some((one) => one.matches(USES)) || HANDY.test(getComputedStyle(path[0]!).cursor);
      finger = { x, y, at: now(), empty: !own && now() - scrolledAt > 150, swept: false }; // 惯性还没停时按一下是刹车
      say({ kind: 'down' });
    } else if (type === 'touchmove' && finger && !finger.swept && (touches.length > 1 || Math.hypot(x - finger.x, y - finger.y) > MOVE)) {
      finger.swept = true;
      say({ kind: 'swiped' });
    } else if (type === 'touchend' && finger && !finger.swept && touches.length === 0) {
      say({ kind: 'pressed', ...(finger.empty && now() - finger.at <= 500 && getSelection()?.isCollapsed !== false ? { on: 'empty' } : {}) });
    }
  };
  const types = ['touchstart', 'touchmove', 'touchend', 'wheel', 'pointerdown'];
  for (const type of types) place.addEventListener(type, hear, { capture: true, passive: true });
  return () => {
    attend(null);
    for (const type of types) place.removeEventListener(type, hear, { capture: true });
  };
}
