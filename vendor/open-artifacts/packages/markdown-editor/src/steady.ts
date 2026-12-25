// 已修改（Coda Artifacts）：新增文件，原来在 sheet.ts 里。见 vendor/open-artifacts/CHANGES.md。
import type { Sheet, Spot, Where } from './sheet.ts';

/** 滚动停下来这么久，记一次眼前是哪（毫秒）。 */
const SETTLE_MS = 80;
/** 最顶上那一处：没有哪一行要对齐。 */
export function topSpot(scroller: HTMLElement): Spot {
  return Object.assign(() => void (scroller.scrollTop = 0), { still: () => scroller.scrollTop <= 1, map: () => {}, where: (): Where => 'top' });
}
/**
 * 正文变宽变窄（旁边停了一块、转了屏）时，眼前头一段留在原来的高度。回答怎么停；`resting` 回答停稳时看的是哪儿
 * （外框刚把正文改窄、这一处还没重记的那一下里问，答的是改之前）。
 */
export function steady(sheet: Sheet): { (): void; resting(): Spot } {
  const { scroller } = sheet;
  let back: Spot | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let { clientWidth: width, clientHeight: height } = scroller;
  const remember = (): void => {
    // 正文已经变宽变窄、重折过了，通知还没到（机器慢时要晚一帧）：这时眼前的不是人看的那一处，不记，过会儿再看；通知到了会先放回原处。
    if (scroller.clientWidth !== width || scroller.clientHeight !== height) return later();
    back = width > 0 && scroller.scrollTop > 1 ? sheet.hold(null) : null;
  };
  const later = (): void => {
    clearTimeout(timer);
    timer = setTimeout(remember, SETTLE_MS);
  };
  const observer = new ResizeObserver(() => {
    const was = width;
    if (scroller.clientWidth === width && scroller.clientHeight === height) return;
    ({ clientWidth: width, clientHeight: height } = scroller);
    if (was > 0 && width > 0 && was !== width) back?.();
    later();
  });
  observer.observe(scroller);
  scroller.addEventListener('scroll', later, { passive: true });
  const top = topSpot(scroller);
  const stop = (): void => {
    clearTimeout(timer);
    observer.disconnect();
    scroller.removeEventListener('scroll', later);
  };
  return Object.assign(stop, { resting: (): Spot => back ?? (scroller.scrollTop <= 1 ? top : sheet.hold(null)) });
}
