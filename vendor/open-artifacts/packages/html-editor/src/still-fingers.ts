// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
import type { InsideSays } from '@openartifactsai/editor-kit/frame/inside';
import { HANDY, USES } from '@openartifactsai/editor-kit/frame/uses';

const MOVE = 8;

/** 静态样子上的手指，说和框里的手一样的话。画在开着的影子树里，不跑脚本：没有画布，也没有谁拦。 */
export function stillFingers(place: HTMLElement, still: () => boolean, say: (message: InsideSays) => void): () => void {
  let finger: { x: number; y: number; at: number; empty: boolean; swept: boolean } | null = null;
  let scroller: Element | null = null;
  let scrolledAt = -Infinity;
  const now = (): number => performance.now();
  const scrolled = (): void => { scrolledAt = now(); };
  /** 影子树里滚动传不到外面，挂在滚的那一层上；重画了就换一层。 */
  const attend = (next: Element | null): void => {
    if (next === scroller) return;
    scroller?.removeEventListener('scroll', scrolled);
    scroller = next;
    next?.addEventListener('scroll', scrolled, { passive: true });
  };
  const hear = (event: Event): void => {
    if (!still()) return void (finger = null);
    const path = event.composedPath().filter((one): one is Element => one instanceof Element);
    attend(path.find(({ localName }) => localName === 'ca-scroll') ?? scroller);
    const { type, touches, changedTouches } = event as TouchEvent;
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
  const types = ['touchstart', 'touchmove', 'touchend'];
  for (const type of types) place.addEventListener(type, hear, { capture: true, passive: true });
  return () => {
    attend(null);
    for (const type of types) place.removeEventListener(type, hear, { capture: true });
  };
}
