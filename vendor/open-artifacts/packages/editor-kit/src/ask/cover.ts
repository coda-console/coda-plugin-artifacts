// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 从底边开的那张卡片盖住了内容多高：画面在它上面重新摆。怎么摆是各编辑器自己的事。 */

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
