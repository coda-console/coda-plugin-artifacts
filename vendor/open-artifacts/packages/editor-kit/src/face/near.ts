// 已修改（Coda Artifacts）：新增文件。哪些东西快进画面了、哪些离开了：一块板一个观察者。见 vendor/open-artifacts/CHANGES.md。
/** 屏幕外还留一截，进了这一截就算近；离开满 LEAVE_MS 才算走，来回平移不重来。 */
import type { StartClock } from '../frame/start.ts';

export const LEAVE_MS = 1000;

export interface Near {
  /** 近了、远了各说一声；一开始当远的。回答不看了的函数。 */
  watch(node: Element, tell: (near: boolean) => void): () => void;
  close(): void;
}

/** 浏览器的 IntersectionObserver 里用到的。 */
export interface Observer {
  observe(node: Element): void;
  unobserve(node: Element): void;
  disconnect(): void;
}

/** `observer(hear)`：建观察者，进出时叫 `hear`；`clock`：时钟。都由外面给，测试换掉。 */
export function createNear({ observer, clock }: { observer: (hear: (changes: readonly { target: Element; isIntersecting: boolean }[]) => void) => Observer; clock: StartClock }): Near {
  const watched = new Map<Element, { tell: (near: boolean) => void; near: boolean; timer: unknown }>();
  const seen = observer((changes) => {
    for (const { target, isIntersecting } of changes) {
      const one = watched.get(target);
      if (!one) continue;
      if (isIntersecting) {
        if (one.timer !== null) clock.clearTimeout(one.timer);
        one.timer = null;
        if (one.near) continue;
        one.near = true;
        one.tell(true);
      } else if (one.near && one.timer === null) {
        one.timer = clock.setTimeout(() => {
          one.timer = null;
          one.near = false;
          one.tell(false);
        }, LEAVE_MS);
      }
    }
  });
  const forget = (node: Element): void => {
    const one = watched.get(node);
    if (!one) return;
    if (one.timer !== null) clock.clearTimeout(one.timer);
    watched.delete(node);
    seen.unobserve(node);
  };
  return {
    watch(node, tell) {
      watched.set(node, { tell, near: false, timer: null });
      seen.observe(node);
      return () => forget(node);
    },
    close() {
      for (const node of [...watched.keys()]) forget(node);
      seen.disconnect();
    },
  };
}
