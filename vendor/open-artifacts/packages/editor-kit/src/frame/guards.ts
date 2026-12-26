// 已修改（Coda Artifacts）：新增文件。框里的网页说得太多、不回话、跳走了、要开网址怎么办；从白板的 embed.ts 搬来。见 vendor/open-artifacts/CHANGES.md。

/** Most messages a page may send per second before it is stopped. */
export const FLOOD_LIMIT = 2000;

/** Counts a page's messages; `hit()` returns `true` once it sent too many within a second. */
export function createFloodGuard(limit = FLOOD_LIMIT, windowMs = 1000): { hit(now?: number): boolean } {
  let start = -Infinity;
  let count = 0;
  return {
    hit(now = Date.now()) {
      if (now - start >= windowMs) {
        start = now;
        count = 0;
      }
      count += 1;
      return count > limit;
    },
  };
}

/** 两次打开链接至少隔这么久，毫秒。 */
export const OPEN_GAP_MS = 1000;

/**
 * 框里说「人点了链接」，外面认不认。那句话是框里来的，不能只听它的：浏览器也说人刚动过手（在框里动手，父页面也算），离上一次打开又够久，才认。
 * 替身里的链接是外面自己听到的点按，不经这里。
 */
export function createOpenGate(acted = (): boolean => navigator.userActivation?.isActive === true, gap = OPEN_GAP_MS): { pass(now?: number): boolean } {
  let last = -Infinity;
  return {
    pass(now = performance.now()) {
      if (!acted() || now - last < gap) return false;
      last = now;
      return true;
    },
  };
}

/** 为什么停掉的。 */
export type StopReason = 'navigated' | 'flooded' | 'silent' | 'keyboard';

/** 停掉以后能不能就地重新运行（别的要重新打开才再跑）。 */
export const canRunAgain = (reason: StopReason): boolean => reason === 'keyboard';

/* ------------------------------------------------------------------------ */
/* Heartbeat                                                                */
/* ------------------------------------------------------------------------ */

/** How often the outside pings a page, ms. */
export const HEARTBEAT_MS = 1000;
/** Pings in a row a page may miss before it is hidden (silent). */
export const MISSES_TO_SILENCE = 5;
/** Pings in a row a page may miss before it is stopped. */
export const MISSES_TO_STOP = 60;

/** What a heartbeat beat found: all well, the page just went silent (hide it), or it must stop. */
export type HeartbeatVerdict = 'ok' | 'silent' | 'stop';

/** A page's heartbeat: a ping every beat, answered by an echo. */
export interface Heartbeat {
  /** One beat: what the last ping's answer (or its absence) means, and the number of the ping to send now. */
  beat(): { verdict: HeartbeatVerdict; ping: number };
  /** The echo of ping `n` arrived; `true` when it ends a silence (show the page again). */
  echo(n: number): boolean;
  /** Skips a beat without counting a miss (the view is hidden, so the page may be paused). */
  rest(): void;
  /** Whether the page is silent now. */
  readonly silent: boolean;
}

/**
 * A {@link Heartbeat}: a ping answered before
 * the next beat resets the misses; {@link MISSES_TO_SILENCE} misses in
 * a row make the page silent until an echo arrives;
 * {@link MISSES_TO_STOP} stop it.
 */
export function createHeartbeat(missesToSilence = MISSES_TO_SILENCE, missesToStop = MISSES_TO_STOP): Heartbeat {
  let sent = 0;
  let answered = true;
  let misses = 0;
  let silent = false;
  return {
    beat() {
      let verdict: HeartbeatVerdict = 'ok';
      if (answered) misses = 0;
      else {
        misses += 1;
        if (misses >= missesToStop) verdict = 'stop';
        else if (misses >= missesToSilence && !silent) {
          silent = true;
          verdict = 'silent';
        }
      }
      answered = false;
      sent += 1;
      return { verdict, ping: sent };
    },
    echo(n) {
      if (n !== sent) return false;
      answered = true;
      misses = 0;
      if (!silent) return false;
      silent = false;
      return true;
    },
    rest() {
      answered = true;
    },
    get silent() {
      return silent;
    },
  };
}

/**
 * 框又响了一次 `load`，里面还是不是原来那一页。光看响没响不算数：WebKit 里滚到 `#…`、跳走被客户端拦下都会响，网页都还在。
 * 所以问一声（经口子；换了页没人答，引导脚本的监听没了它也不答），`ms` 里没答的才算跳走了。
 */
export const LEFT_MS = HEARTBEAT_MS * MISSES_TO_SILENCE;
export function createLeaving({ ask, left, ms = LEFT_MS }: { ask: (n: number) => void; left: () => void; ms?: number }): { loaded(): void; echo(n: number): void; close(): void } {
  let asked = 0; // 往负里数，和心跳的号错开
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = (): void => {
    clearTimeout(timer);
    // 看不见页面时浏览器会让框歇着，答不了不算。
    timer = setTimeout(() => (typeof document !== 'undefined' && document.visibilityState === 'hidden' ? wait() : left()), ms);
  };
  return {
    loaded() {
      ask(--asked);
      if (timer === undefined) wait();
    },
    echo(n) {
      if (n !== asked) return;
      clearTimeout(timer);
      timer = undefined;
    },
    close: () => clearTimeout(timer),
  };
}
