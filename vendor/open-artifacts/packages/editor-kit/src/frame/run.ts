// 已修改（Coda Artifacts）：新增文件。一次运行的那个框：听它说话、管它不回话和跳走，从 PageFrame.tsx 分出来，不用 React 的也能用。见 vendor/open-artifacts/CHANGES.md。
/**
 * 一个框从挂上到撤下。框由外面建（地址是 `start.ts` 要来的，`name` 写 {@link giftFor} 的结果），这里挂监听、接口子：
 * - 口子来了、载入完了才算起来（{@link FrameEvents.up}）；等了 {@link SPEAK_MS} 还没有，说一声没动静，晚来了照样算。
 * - 框里说人点了链接，外面自己也核对一遍人是不是真动过手（`guards.ts` 的 `createOpenGate`）。
 * - 说得太多、一直不回话、换了页的停掉；看不见页面时不数（浏览器会让框歇着）。
 *
 * 要在框里的引导脚本说话以前挂好：框放进页面的同一步里叫 {@link runFrame}。
 */
import type { BootGift, Spot } from './boot.ts';
import { createFloodGuard, createHeartbeat, createLeaving, createOpenGate, HEARTBEAT_MS, type StopReason } from './guards.ts';
import { wireKeyboard, type KeyboardHost } from './keyboard.ts';
import { SPEAK_MS } from './start.ts';
import { isPortOffer, isSaveMessage, readPortMessage, type FrameMessage, type StateMessage } from './talk.ts';

/** 网页自己存的状态（`boardEmbed`），存到哪由外面定。 */
export interface PageState {
  /** 现在存着的，JSON 文字。 */
  value: string | undefined;
  /** 最长几个字。 */
  max: number;
  /** 网页要存；回答收没收。 */
  save(state: string): boolean;
  /** 这一份是不是它自己存出来的（不用再告诉它）。 */
  isOwn(state: string | undefined): boolean;
  /** 还攒着没写的马上写。 */
  flush(): void;
}

/** 和框里另带的那一段说话的一头（给出去的那一份带了 `hand` 才有人听，见 `boot.ts`）。 */
export interface HandHost {
  /** 框跑起来了：`say` 对它说。回答框没了时要做的。 */
  open(say: (message: unknown) => void): () => void;
  /** 它说来的。 */
  hear(message: unknown): void;
}

export interface FrameEvents {
  /** 说话了，也载入完了。 */
  up(): void;
  /** 等了一阵没动静。 */
  quiet(): void;
  /** 载入完了，一句话也没有：地址那里没有给内容。 */
  empty(): void;
  /** 有 `n` 个文件没加载到。 */
  missing(n: number): void;
  /** 不回话了、又回话了。 */
  silent(yes: boolean): void;
  /** 停掉了：之后它说什么都不再听，外面把框撤下来。 */
  stop(reason: StopReason): void;
  /** 人点了网上的链接（外面核对过的）。 */
  open(url: string): void;
  /** 点了别的写法的链接，原样。不给就当没点。 */
  link?(href: string): void;
}

export interface FrameRun {
  /** 存着的状态变了：和网页手里的不一样就告诉它。 */
  tellState(): void;
  /** 问它滚到了哪几处；`ms` 里没答就当没有。 */
  spots(ms?: number): Promise<Spot[]>;
  /** 撤下来以前（或之后）收掉。 */
  close(): void;
}

/** 框载入完了，口子最多再等这么久，毫秒。 */
const PORT_MS = 500;
const SPOTS_MS = 200;
/** 整个视图共用一个：几个框一起要开，也按一个算。 */
const opening = createOpenGate();

/** 写在框的 `name` 上的。`n` 是这一次的编号，和 {@link runFrame} 的一样。 */
export const giftFor = ({ n, state, keyboard, spots }: { n: number; state?: PageState; keyboard?: boolean; spots?: Spot[] }): string => {
  const gift: BootGift = { n, state: state?.value ?? null, max: state?.max ?? 0, keys: keyboard === true, ...(spots ? { spots } : {}) };
  return JSON.stringify(gift);
};

/** `state()`、`keyboard()`、`hand()` 每次用的时候现取，外面换了也跟着换（键盘只在一开始看有没有）。 */
export function runFrame(frame: HTMLIFrameElement, { n, on, state = () => undefined, keyboard: keys, hand = () => undefined }: {
  n: number;
  on: FrameEvents;
  state?: () => PageState | undefined;
  keyboard?: KeyboardHost;
  hand?: () => HandHost | undefined;
}): FrameRun {
  const flood = createFloodGuard();
  const heartbeat = createHeartbeat();
  let port: MessagePort | null = null;
  /** 框里的网页手里的状态。 */
  let given = state()?.value;
  let loads = 0;
  let ended = false;
  let closeHand: (() => void) | undefined;
  let asked = 0;
  let answer: ((spots: Spot[]) => void) | null = null;
  // 口子没来：替身留着；晚来了照样算。口子来了、载入完了才换上，免得闪一下白。
  let waiting = setTimeout(on.quiet, SPEAK_MS);
  const up = (): void => {
    clearTimeout(waiting);
    if (!ended) on.up();
  };
  const tell = (message: FrameMessage): void => {
    if (!ended) port?.postMessage(message);
  };
  const stop = (reason: StopReason): void => {
    if (ended) return;
    keyboard?.release();
    ended = true;
    on.stop(reason);
  };
  const keyboard = keys && wireKeyboard(frame, keys, { enter: (yes) => tell({ enter: yes }), stop: () => stop('keyboard') });
  const leaving = createLeaving({ ask: (ping) => tell({ ping }), left: () => stop('navigated') });
  const tellState = (): void => {
    const now = state();
    if (!now || port === null || now.value === given || now.isOwn(now.value)) return;
    given = now.value;
    const message: StateMessage = { boardEmbed: 'state', state: now.value ?? null };
    frame.contentWindow?.postMessage(message, '*');
  };

  const onPortMessage = (event: MessageEvent): void => {
    if (ended) return;
    if (flood.hit()) return stop('flooded');
    const message = readPortMessage(event.data);
    if (message === undefined) return;
    if (message.kind === 'press') keyboard?.pressed(message.age);
    else if (message.kind === 'key') keyboard?.escaped();
    else if (message.kind === 'open') void (opening.pass() && on.open(message.url));
    else if (message.kind === 'link') void (opening.pass() && on.link?.(message.href));
    else if (message.kind === 'missing') on.missing(message.n);
    else if (message.kind === 'inside') hand()?.hear(message.message);
    else if (message.kind === 'spots') {
      if (message.n === asked) answer?.(message.spots);
    } else if (message.n < 0) leaving.echo(message.n);
    else if (heartbeat.echo(message.n)) on.silent(false);
  };
  const onMessage = (event: MessageEvent): void => {
    if (ended || event.source !== frame.contentWindow) return;
    if (flood.hit()) return stop('flooded');
    if (isPortOffer(event.data, n)) {
      // Only the first offer is the bootstrap's (it runs before the page's code).
      const offered = event.ports[0];
      if (port !== null || offered === undefined) return;
      port = offered;
      offered.onmessage = onPortMessage;
      tellState();
      closeHand = hand()?.open((message) => tell({ inside: message }));
      clearTimeout(waiting);
      if (loads > 0) up();
      else waiting = setTimeout(up, SPEAK_MS);
      return;
    }
    if (isSaveMessage(event.data) && state()?.save(event.data.state)) given = event.data.state;
  };
  const onLoad = (): void => {
    loads += 1;
    if (port !== null) return loads > 1 ? leaving.loaded() : up();
    clearTimeout(waiting);
    waiting = setTimeout(on.empty, PORT_MS);
  };
  const beats = setInterval(() => {
    if (ended || port === null) return;
    if (document.visibilityState === 'hidden') return heartbeat.rest();
    const { verdict, ping } = heartbeat.beat();
    if (verdict === 'stop') return stop('silent');
    if (verdict === 'silent') {
      on.silent(true);
      keyboard?.release();
    }
    tell({ ping });
  }, HEARTBEAT_MS);
  const flush = (): void => state()?.flush();

  frame.addEventListener('load', onLoad);
  window.addEventListener('message', onMessage);
  window.addEventListener('pagehide', flush);
  let closed = false;
  return {
    tellState,
    spots(ms = SPOTS_MS) {
      if (ended || port === null) return Promise.resolve([]);
      answer?.([]);
      asked += 1;
      return new Promise((done) => {
        const timer = setTimeout(() => answer?.([]), ms);
        answer = (spots) => {
          clearTimeout(timer);
          answer = null;
          done(spots);
        };
        tell({ spots: asked });
      });
    },
    close() {
      if (closed) return;
      closed = true;
      ended = true;
      clearTimeout(waiting);
      clearInterval(beats);
      answer?.([]);
      leaving.close();
      keyboard?.close();
      closeHand?.();
      if (port !== null) {
        port.onmessage = null;
        port.close();
        port = null;
      }
      frame.removeEventListener('load', onLoad);
      window.removeEventListener('message', onMessage);
      window.removeEventListener('pagehide', flush);
      flush();
    },
  };
}
