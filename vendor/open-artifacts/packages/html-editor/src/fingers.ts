// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 人在怎么用网页：手指、滚轮、键盘都落在网页里，外框看不见。在跑的由框里的手说（inside-talk.ts 的 `down`、`swiped`、`pressed`、`tuck`），
 * 没在跑、画着静态样子的由 still-fingers.ts 说一样的话，都在这里换成外框的几件事：iPhone 上划了四角就藏、点空处才出来；
 * Mac 上往下滚、点进输入框就整套让开，⌘\ 收和放。
 */
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import type { InsideSays } from '@openartifactsai/editor-kit/frame/inside';

/** 说不准人是不是在用网页的一下（画布上、网页拦下来的）：过这么久没再碰才算点了空处，连着点的小游戏不会一直闪。 */
export const UNSURE_MS = 1000;

/** 收网页里的动静。`pointing`：在指的时候点按归指的那一处，不拿来叫四角；iPhone 上划照样藏，Mac 上滚网页是在找要指的，不让开。 */
export function hearFingers(chrome: { motion: Pick<Chrome['motion'], 'swiped' | 'tapped'> } & Pick<Chrome, 'toggleTucked'>, pointing: () => boolean, touch: boolean): { hear(message: InsideSays): void; stop(): void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let finger = false;
  const tapped = (): void => {
    if (!pointing()) chrome.motion.tapped();
  };
  return {
    hear(message) {
      if (message.kind === 'tuck') chrome.toggleTucked();
      // iPhone 上只认手指划的：接着键盘、触控板滚的，在网页里打字带着滚的，都不拿来藏四角。
      if (message.kind === 'swiped' && touch && !finger) return;
      if (!/^(?:ready|down|swiped|pressed|pointed|mark)$/.test(message.kind)) return;
      clearTimeout(timer);
      finger = message.kind === 'down';
      if (message.kind === 'swiped' && (touch || !pointing())) chrome.motion.swiped();
      if (message.kind !== 'pressed') return;
      if (message.on === 'empty') tapped();
      if (message.on === 'unsure') timer = setTimeout(tapped, UNSURE_MS);
    },
    stop: () => clearTimeout(timer),
  };
}
