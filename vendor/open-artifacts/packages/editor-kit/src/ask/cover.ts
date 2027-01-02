// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 从底边开的那张卡片盖住了内容多高：画面在它上面重新摆。怎么摆是各编辑器自己的事。 */
import type { Chrome } from '../chrome/index.ts';
import type { AskDesk, AskSubject } from './ask.ts';

export interface Cover {
  /** 从内容的底边往上盖住多少。没有卡片是 0。 */
  height(): number;
  /** 卡片可能开了、换了：认准现在这一张。 */
  look(): void;
  stop(): void;
}

/** `changed`：卡片换了高矮、键盘上来下去，等外框摆好以后叫一声：外框不另说，这里自己看着。 */
export function watchCover(content: HTMLElement, changed: () => void): Cover {
  const card = (): HTMLElement | null => content.ownerDocument.querySelector('.ca-chrome .cc-near:not([hidden])');
  const later = (): void => void requestAnimationFrame(() => requestAnimationFrame(changed));
  const sizes = new ResizeObserver(later);
  const vv = window.visualViewport;
  let eyed: HTMLElement | null = null;
  vv?.addEventListener('resize', later);
  return {
    height() {
      const now = card();
      return now ? Math.max(0, content.getBoundingClientRect().bottom - now.getBoundingClientRect().top) : 0;
    },
    look() {
      const now = card();
      if (!now || now === eyed) return;
      if (eyed) sizes.unobserve(eyed);
      sizes.observe((eyed = now));
    },
    stop() {
      vv?.removeEventListener('resize', later);
      sizes.disconnect();
    },
  };
}

/** 盖住的、内容的高矮变了这么多才重新摆一次：写字时卡片一行一行地长，画面别跟着抖。 */
const SHIFT = 20;

export interface Room {
  /** 底下那张卡片盖住内容多高，算进画面底下留的地方。宽窗里卡片在边上，是 0。 */
  covers(): number;
  look(): void;
  stop(): void;
}
export interface RoomHost<A> {
  ask: Pick<AskDesk<A>, 'store'>;
  chrome: Pick<Chrome, 'layout'>;
  content: HTMLElement;
  touch: boolean;
  /** 说着的是哪几样，认得出换没换；整份的是空串，没有哪儿要露。 */
  who(said: AskSubject<A>): string;
  /** 照新的 `covers()` 把画面摆一次。 */
  again(): void;
  /** 说着的那几处露到卡片上面来。只在说的换了、高矮变了的时候叫，人自己挪走的不拉回来。 */
  expose(said: AskSubject<A>): void;
}
/** 画面在卡片上面那一块里重新摆：三维、音乐、白板都一样。键盘上来时卡片盖住的没变，画面矮了，照样再露一次。 */
export function makeRoom<A>({ ask, chrome, content, touch, who, again, expose }: RoomHost<A>): Room {
  let covered = 0;
  let about = '';
  let tall = 0;
  function look(): void {
    const { full } = ask.store.getState();
    const now = full && (touch || !chrome.layout.get().wide) ? cover.height() : 0;
    const on = full ? who(full) : '';
    const high = content.getBoundingClientRect().height;
    const same = now === covered || (now !== 0 && covered !== 0 && Math.abs(now - covered) < SHIFT);
    if (same && on === about && Math.abs(high - tall) < SHIFT) return;
    about = on;
    tall = high;
    if (!same) {
      covered = now;
      again();
    }
    if (full && covered > 0 && on !== '') expose(full);
  }
  const cover = watchCover(content, look);
  return {
    covers: () => covered,
    look() {
      cover.look();
      look();
    },
    stop: cover.stop,
  };
}
