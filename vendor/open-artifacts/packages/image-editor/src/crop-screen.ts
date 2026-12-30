// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 把裁剪那一屏接到页面上：进出时别的几样怎么让、右边那一栏、底边换成哪一条、「看原来的」按住才算。怎么裁在 crop.ts。 */
import type { Chrome, PhoneMode } from '@openartifactsai/editor-kit/chrome';
import type { LayersCode } from '@openartifactsai/runtime';
import type { PictureAsk } from './ask.ts';
import { createCrop, type Crop } from './crop.ts';
import { createCropBar } from './crop-bar.ts';
import { createCropFrame } from './crop-frame.ts';
import { createCropHands, type CropHands } from './crop-hands.ts';
import { cropPanel } from './CropPanel.tsx';
import type { Desk } from './desk.ts';
import type { LayersBlock } from './layers.ts';
import type { Pieces } from './pieces.ts';
import { ASKS } from './remarks.ts';
import { mountRuler } from './ruler.ts';
import type { Stage } from './stage.ts';
import type { Watched } from './watch.ts';

/** 右边那一栏多宽。 */
const PANEL = 280;
/** 框外面留多少：抓手、放大镜、尺子要地方。 */
const ROOM = { touch: { side: 30, top: 26, bottom: 160 }, beside: { side: 30, top: 20, bottom: 62 }, alone: { side: 44, top: 20, bottom: 136 } };
/** 键盘按「看原来的」亮多久；松了手以后跟着来的那一下点击不算。 */
const GLANCE_MS = 1200;
const AFTER_MS = 400;

export interface CropScreen {
  crop: Crop;
  hands: CropHands;
  enter(): void;
  /** 底边换成的那一条；没在裁是 `null`。 */
  bar(roomy: boolean): PhoneMode | null;
  /** 每一帧。 */
  draw(): void;
  /** 图层、手上的变了：不能裁了就出去。出去了回答真。 */
  check(): boolean;
  /** 四边留多少；没在裁是 `null`。 */
  room(): { side: number; top: number; bottom: number } | null;
  stop(): void;
}
export interface CropScreenHost {
  chrome: Chrome;
  desk: Desk;
  content: HTMLElement;
  stage: HTMLElement;
  over: HTMLElement;
  canvas(): HTMLCanvasElement;
  small: Stage['small'];
  pieces: Pieces;
  core: LayersCode['core'];
  frames: Watched<{ n: number }>;
  block: LayersBlock;
  asking: PictureAsk;
  /** 开着的批注、说着的收起来。 */
  putAway(): void;
  /** 焦点不在画面上时按的键。 */
  key(event: KeyboardEvent): void;
}

export function connectCrop({ chrome, desk, content, stage, over, canvas, small, pieces, core, frames, block, asking, putAway, key }: CropScreenHost): CropScreen {
  const { touch } = desk;
  const crop = createCrop({ desk, pieces, small });
  const hands = createCropHands(crop, desk);
  const frame = createCropFrame({ crop, desk, stage, over, canvas, small, pieces, core });
  const back = (): void => content.focus({ preventScroll: true });
  const ruler = (head: boolean) => mountRuler({ touch, head, get: () => crop.look().tilt, to: crop.tilt, done: crop.done, grab: desk.grab, held: chrome.motion.hold, subscribe: frames.subscribe });
  /** 该停着右边那一栏。 */
  const beside = (): boolean => crop.on() && !touch && chrome.layout.get().wide && !crop.state.get().shut;
  // 和「请助手做」里那一颗写进去的是同一句。
  const choice = ASKS.all.find(({ id }) => id === 'crop.pick')!;
  const helper = {
    label: `请助手${choice.say}`,
    run(): void {
      crop.leave();
      asking.want(choice);
    },
  };
  const bar = createCropBar({ crop, desk, chrome, tone: frame.tone, panelled: beside, ruler: ruler(true), subscribe: frames.subscribe, glance, helper });

  const panel = cropPanel({
    crop, desk, frames, tone: frame.tone, ruler: ruler(false), typed: key, back, pressing: chrome.motion.hold,
    helper,
    shut() {
      crop.set({ shut: true });
      back();
    },
  });
  let docked = false;
  function dock(): void {
    const now = beside();
    if (now === docked) return;
    docked = now;
    chrome.side(now ? { width: PANEL, content: panel } : null);
  }

  /* ---- 按住看原来的 ---- */

  /** 按着它的那根指针。 */
  let pressed: number | null = null;
  let after = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const win = content.ownerDocument.defaultView!;
  const down = (event: PointerEvent): void => {
    if (!crop.on() || (pressed !== null && pressed !== event.pointerId) || event.button !== 0 || !event.composedPath().some((node) => (node as HTMLElement).dataset?.['id'] === 'before')) return;
    clearTimeout(timer);
    pressed = event.pointerId;
    crop.peek(true);
  };
  const up = (event: PointerEvent): void => {
    if (pressed !== event.pointerId) return;
    pressed = null;
    after = performance.now();
    crop.peek(false);
  };
  function glance(): void {
    if (pressed !== null || (after && performance.now() - after < AFTER_MS)) return;
    clearTimeout(timer);
    crop.peek(true);
    timer = setTimeout(() => crop.peek(false), GLANCE_MS);
  }
  win.addEventListener('pointerdown', down, true);
  win.addEventListener('pointerup', up, true);
  win.addEventListener('pointercancel', up, true);

  let was = false;
  let src: string | undefined;
  const stops = [
    crop.state.subscribe(({ on, tool }) => {
      if (on) stage.dataset.tool = tool ?? '';
      if (on !== was) {
        was = on;
        clearTimeout(timer);
        pressed = null;
        if (!on) stage.dataset.tool = '';
        if (on) block.aside(true);
        dock();
        if (!on) block.aside(false);
        back();
      } else dock();
    }),
    chrome.state.subscribe(({ block: open }) => {
      if (crop.on() && open !== null && (touch || open !== 'layers')) crop.leave();
    }),
  ];
  return {
    crop, hands,
    enter() {
      if (crop.on() || !desk.mayEdit()) return;
      desk.settle();
      putAway();
      asking.close();
      // 先收盖着的一层，再收停着的一块；图层那一块由它自己让。
      for (let i = 0; i < 3 && chrome.state.get().block !== null && (touch || chrome.state.get().block !== 'layers'); i++) chrome.close();
      src = desk.paper()?.src;
      crop.enter();
    },
    bar,
    draw() {
      dock();
      frame.draw();
    },
    check() {
      if (!crop.on() || (desk.mayEdit() && desk.paper()?.src === src)) return false;
      crop.leave();
      return true;
    },
    room() {
      if (!crop.on()) return null;
      const { side, top, bottom } = ROOM[touch ? 'touch' : beside() ? 'beside' : 'alone'];
      const { covered } = chrome.layout.get();
      return { side, top: covered.top + top, bottom: Math.max(bottom, covered.bottom + 18) };
    },
    stop() {
      for (const stop of stops) stop();
      clearTimeout(timer);
      win.removeEventListener('pointerdown', down, true);
      win.removeEventListener('pointerup', up, true);
      win.removeEventListener('pointercancel', up, true);
      crop.stop();
      frame.stop();
      if (docked) chrome.side(null);
    },
  };
}
