// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 一块「什么时候开着」：图片的图层、三维的零件清单。宽的时候打开文件自己停着；人关掉了就不再自己回来；
 * 别的块（调整、批注）占一下，收了它再回来。块里放什么、分几页归各自。
 */
import type { BlockId, Chrome } from './index.ts';

export interface Standing {
  /** 文件画好了、东西变了时叫：头一回够格的时候自己打开。 */
  draw(): void;
  /** 人按了那颗钮：开着就收，收着就开。 */
  toggle(): void;
  /** 和一打开时不一样的开关：人关掉了、或打开了。没动过、和一打开时一样是 `null`。 */
  turned(): boolean | null;
  /** 一时让开（裁剪、看旧版本）；回来照人原来的开关。 */
  aside(on: boolean): void;
  stop(): void;
}
export interface StandingOptions {
  block: BlockId;
  touch: boolean;
  /** 上次停在这里时 `turned()` 回答的。 */
  was: boolean | null;
  /** 这一份一打开该不该停着：图片是叠了几层，三维是多于一件。 */
  wants(): boolean;
  /** 东西载好了没有：没载好的时候问 `wants` 不作数。 */
  ready(): boolean;
}

export function standing(chrome: Pick<Chrome, 'open' | 'close' | 'state' | 'layout'>, { block: id, touch, was, wants, ready }: StandingOptions): Standing {
  /** 人想让它开着。 */
  let wanted = was ?? false;
  let opened = false;
  /** 开过没有：没开过的，`wanted` 说明不了人关掉过。 */
  let ever = was !== null;
  let parted = false;
  const wide = (): boolean => !touch && chrome.layout.get().wide;
  let before = chrome.state.get().block;
  const off = chrome.state.subscribe(({ block, reviewing }) => {
    if (block === before) return;
    const had = before;
    before = block;
    if (block === id) wanted = ever = true;
    else if (parted) return;
    else if (block === null && had === id && !reviewing) wanted = false;
    else if (block === null && wanted && wide()) queueMicrotask(() => {
      if (chrome.state.get().block === null && !parted) chrome.open(id);
    });
  });
  return {
    draw() {
      // 上次人关掉了、打开了的，照上次。
      if (opened || parted || !ready()) return;
      opened = true;
      if (wide() && (was ?? wants())) chrome.open(id);
    },
    toggle() {
      if (chrome.state.get().block === id) chrome.close();
      else chrome.open(id);
    },
    turned: () => (!touch && ever && wanted !== wants() ? wanted : null),
    aside(on) {
      if (parted === on) return;
      parted = on;
      if (on && chrome.state.get().block === id) chrome.close();
      if (!on && wanted && wide() && chrome.state.get().block === null) chrome.open(id);
    },
    stop: off,
  };
}
