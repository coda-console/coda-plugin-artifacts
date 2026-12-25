// 已修改（Coda Artifacts）：新增文件。框里的网页按进去才拿得到键盘；从白板的 embed.ts、HtmlView.tsx 搬来，键盘还给谁由外面给。见 vendor/open-artifacts/CHANGES.md。
/**
 * 键盘给不给框里的网页，是可选的一项（不给 {@link KeyboardHost} 就不管，网页随时能打字）。
 *
 * 按进去、或外面把键盘交给它（`use()`）以后它才拿得着，这时打字、粘贴、拖放才到得了网页；Escape 出来。
 * 它自己抢走的拿回来，第三次就停掉。
 */

/** 键盘还给谁、什么时候算进去了，外面定。 */
export interface KeyboardHost {
  /** 现在按下去算不算进去（这张网页正被用着）。 */
  live(): boolean;
  /** 键盘回到它该在的地方。 */
  home(): void;
  /** Escape 出来了；`byKey`：是外面用键盘交进去的，不是按进去的。 */
  left(byKey: boolean): void;
  /** 交出一个把键盘交进来的办法；回答收掉它的函数。 */
  register(use: () => void): () => void;
}

/** How often a frame looks whether it holds the keyboard, ms. */
const POLL_MS = 100;

/** Oldest a press inside a page may be and still hand it the keyboard, ms. */
export const PRESS_MAX_AGE_MS = 1000;
/** How long a press the outside did not accept excuses a page for taking focus, ms. */
export const EXCUSE_MS = 500;
/** How long after being handed the keyboard focus elsewhere does not end a page's hold, ms. */
export const JUST_ALLOWED_MS = 250;
/** How long the outside waits before judging a page that took focus, ms. */
export const FOCUS_SETTLE_MS = 50;
/** Take-backs that stop a page (the last one stops it). */
export const TAKE_BACKS_TO_STOP = 3;

/**
 * What to do about a page holding the keyboard: leave it (it may), take
 * focus back without counting it (a press excuses it), take it back, or
 * stop the page.
 */
export type KeyboardVerdict = 'keep' | 'excused' | 'take-back' | 'stop';

/** Whether a page may hold the keyboard, and what to do when it takes it anyway. */
export interface KeyboardGuard {
  /** Whether the page may hold the keyboard now. */
  readonly owner: boolean;
  /**
   * A press inside the page, `age` ms old, was heard at `now`; `accepted`
   * when the outside lets the press reach it (the page is live). Returns
   * whether the page now may hold the keyboard.
   */
  pressed(age: number, accepted: boolean, now: number): boolean;
  /** The outside hands the page the keyboard at `now` (Enter on it): it may hold it, and is forgiven. */
  allow(now: number): void;
  /** The page may no longer hold the keyboard (Escape, a press outside it). */
  release(): void;
  /** Focus is elsewhere in the view at `now`: the hold ends, unless the page was just handed the keyboard. */
  left(now: number): void;
  /** The page was seen taking the keyboard a moment before `now`: what to do. */
  settle(now: number): KeyboardVerdict;
}

/**
 * A {@link KeyboardGuard}: a page
 * may hold the keyboard after a fresh press inside it or after Enter hands
 * it over; taking it otherwise is taken back, and the
 * {@link TAKE_BACKS_TO_STOP}th time stops the page. A press resets
 * the count.
 */
export function createKeyboardGuard(): KeyboardGuard {
  let owner = false;
  let allowedAt = -Infinity;
  let excusedUntil = -Infinity;
  let takeBacks = 0;
  const allow = (now: number): void => {
    owner = true;
    allowedAt = now;
    excusedUntil = -Infinity;
    takeBacks = 0;
  };
  return {
    get owner() {
      return owner;
    },
    pressed(age, accepted, now) {
      if (accepted && age <= PRESS_MAX_AGE_MS) {
        allow(now);
        return true;
      }
      excusedUntil = now + EXCUSE_MS;
      return false;
    },
    allow,
    release() {
      owner = false;
    },
    left(now) {
      if (now - allowedAt > JUST_ALLOWED_MS) owner = false;
    },
    settle(now) {
      if (owner) return 'keep';
      if (now <= excusedUntil) {
        excusedUntil = -Infinity;
        return 'excused';
      }
      takeBacks += 1;
      if (takeBacks < TAKE_BACKS_TO_STOP) return 'take-back';
      takeBacks = 0;
      return 'stop';
    },
  };
}

/** 接在一个框上的那一套。 */
export interface KeyboardWire {
  /** 框里按下了，`age` 毫秒以前。 */
  pressed(age: number): void;
  /** 框里按了 Escape。 */
  escaped(): void;
  /** 不回话了，或停掉了：收回键盘。 */
  release(): void;
  close(): void;
}

/** `enter(yes)`：告诉引导脚本进去了、出来了；`stop()`：抢了三次，停掉。 */
export function wireKeyboard(node: HTMLIFrameElement, host: KeyboardHost, { enter, stop }: { enter: (yes: boolean) => void; stop: () => void }): KeyboardWire {
  const guard = createKeyboardGuard();
  /** Whether the outside (not a press) handed the frame the keyboard. */
  let byKey = false;
  let looking: ReturnType<typeof setTimeout> | undefined;
  /** Whether this view had focus the last time the frame did not hold it. */
  let inView = document.hasFocus();
  /** What last lost focus in this view (not a frame), since the last look. */
  let lastFocusOut: HTMLElement | SVGElement | null = null;
  let closed = false;

  const holds = (): boolean => document.activeElement === node;
  const isOurs = (target: EventTarget | null): target is HTMLElement | SVGElement => (target instanceof HTMLElement || target instanceof SVGElement) && target.tagName !== 'IFRAME';

  /** Takes the keyboard back: to what had it, else home, or the host page when this view did not have it. */
  const takeBack = (previous: HTMLElement | SVGElement | null, wasInView: boolean): void => {
    if (!holds()) return;
    if (!wasInView && window.top !== window) {
      try {
        window.top?.focus();
      } catch {
        /* The host page may refuse. */
      }
      if (holds()) node.blur();
      return;
    }
    if (previous?.isConnected) previous.focus({ preventScroll: true });
    if (holds()) host.home();
    if (holds()) node.blur();
  };

  /** The frame took the keyboard without leave: judge it in a moment (a press may still be on its way). */
  const look = (): void => {
    if (looking !== undefined) return;
    const previous = lastFocusOut;
    const wasInView = inView;
    looking = setTimeout(() => {
      looking = undefined;
      const verdict = guard.settle(performance.now());
      if (verdict === 'keep') return;
      takeBack(previous, wasInView);
      if (verdict === 'stop') stop();
    }, FOCUS_SETTLE_MS);
  };

  const check = (): void => {
    if (closed) return;
    if (holds()) {
      if (!guard.owner) look();
    } else {
      if (document.hasFocus()) guard.left(performance.now());
      inView = document.hasFocus();
    }
    lastFocusOut = null;
  };

  const out = (): void => {
    guard.release();
    enter(false);
  };
  const onWindowBlur = (): void => void setTimeout(check, 0);
  // A press outside ends the frame's hold on the keyboard.
  const onPress = (): void => {
    out();
    byKey = false;
    if (holds()) host.home();
  };
  const onFocusIn = ({ target }: FocusEvent): void => {
    if (!isOurs(target)) return;
    out();
    byKey = false;
  };
  const onFocusOut = ({ target }: FocusEvent): void => {
    lastFocusOut = isOurs(target) ? target : null;
  };

  const poll = setInterval(check, POLL_MS);
  const unregister = host.register(() => {
    if (closed) return;
    guard.allow(performance.now());
    enter(true);
    byKey = true;
    if (isOurs(document.activeElement)) document.activeElement.blur();
    node.contentWindow?.focus();
    if (!holds()) node.focus();
  });
  window.addEventListener('blur', onWindowBlur);
  window.addEventListener('pointerdown', onPress, true);
  document.addEventListener('focusin', onFocusIn, true);
  document.addEventListener('focusout', onFocusOut, true);
  return {
    pressed(age) {
      if (guard.pressed(age, host.live(), performance.now())) byKey = false;
    },
    escaped() {
      out();
      host.left(byKey);
      byKey = false;
      host.home();
    },
    release() {
      out();
      if (holds()) host.home();
    },
    close() {
      closed = true;
      unregister();
      clearInterval(poll);
      clearTimeout(looking);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('pointerdown', onPress, true);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('focusout', onFocusOut, true);
    },
  };
}
