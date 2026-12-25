// 已修改（Coda Artifacts）：新增文件。网页卡片起跑：先探一探框起不起得来，再一张一张地跑，跑之前先记一笔。见 vendor/open-artifacts/CHANGES.md。
/**
 * 网页卡片什么时候能跑。
 *
 * 一、框起不起得来（{@link useFrames}）。不看平台版本：放一个只有一句脚本的框，它说得出话就是起得来。FRAMES_MS 里没说就当起不来，
 *    卡片先显示替身；那个框留着，什么时候说了话，卡片就变成活的。起不来的地方不碰卡片的代码，也就没有东西要记。
 *
 * 二、一张坏卡片不能让整块板打不开。框和白板在同一条线上，卡片死循环时整个视图一起停，心跳也停，页面救不了自己；重开同一块板又会卡死。
 *    所以带脚本的卡片跑之前，先经宿主的 `cards` 能力在模块里记一笔，记到了才跑，载入后稳定 WATCH_MS 再划掉。
 *    看到上次没划掉的，先不跑，等人点「仍要运行」。
 *    一张载入完了才起跑下一张：卡死时知道该怪谁，不连累同一块板上别的卡片。
 *    观察期间隔一会儿报一声到，另挂一条连接：页面关掉时连接断开，模块看最近报没报到，分得出是好好关掉的还是卡死了。
 *
 * 认的是内容的指纹，不是哪个元素：内容改过就算新的一张，抄到别的板上的也认得。
 * 除了那个探路的框，不碰页面，所以能单测。
 */
import { create } from 'zustand';

/** 等框说话等多久，毫秒。 */
export const FRAMES_MS = 1500;
/** 载入以后观察多久没事就划掉，毫秒。模块按它的两倍认「没动静」（plugin/lib/cards.mjs 的 GRACE_MS）。 */
export const WATCH_MS = 5000;
/** 起跑了一直没载入完，等这么久就不再占着位置，毫秒。 */
const LOAD_MS = 4000;
/** 页面要走的那一下之后这么久不再记新的：真走了的话，晚到的一笔没人来划。毫秒。 */
const QUIET_MS = 2000;
/** 观察期间隔多久报一声到，毫秒。 */
export const PULSE_MS = 700;
const RETRY_MS = [1000, 3000, 10_000, 30_000];

/** 一段网页的指纹：两个 53 位的哈希接起来，只用来认是不是同一份。 */
export function embedKey(html: string): string {
  const hash = (seed: number): string => {
    let a = 0xdeadbeef ^ seed;
    let b = 0x41c6ce57 ^ seed;
    for (let i = 0; i < html.length; i += 1) {
      const code = html.charCodeAt(i);
      a = Math.imul(a ^ code, 2654435761);
      b = Math.imul(b ^ code, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36).padStart(11, '0');
  };
  return hash(1) + hash(2);
}

/** 会不会跑出东西来。宁可多认：认错了只是多记一笔。 */
export const mayRunCode = (html: string): boolean => /<\s*(?:script|iframe|object|embed)\b|[\s"'/]on[a-z]+\s*=|javascript:/i.test(html);

/* ---- 框起不起得来 ---- */

type Frames = 'asking' | 'no' | 'yes';
export const useFrames = create<{ frames: Frames }>()(() => ({ frames: 'asking' }));
let asked = false;
let stopAsking = (): void => {};

/** 问一次框起不起得来（一页只问一次）。 */
export function askFrames(): void {
  if (asked) return;
  asked = true;
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;border:0;visibility:hidden';
  frame.srcdoc = `<!doctype html><script>parent.postMessage({boardEmbed:'here'},'*')</script>`;
  const hear = (event: MessageEvent): void => {
    if (event.source !== frame.contentWindow || (event.data as { boardEmbed?: unknown } | null)?.boardEmbed !== 'here') return;
    stop();
    useFrames.setState({ frames: 'yes' });
  };
  const timer = setTimeout(() => useFrames.setState({ frames: 'no' }), FRAMES_MS);
  const stop = (): void => {
    window.removeEventListener('message', hear);
    clearTimeout(timer);
    frame.remove();
  };
  stopAsking = stop;
  window.addEventListener('message', hear);
  document.body.append(frame);
}

/* ---- 一张一张起跑 ---- */

/** 宿主的 `cards` 能力（模块的 plugin/lib/cards.mjs）。 */
export interface CardsHost {
  start(request: { run: string; key: string; watching: string[]; force?: boolean }): Promise<{ go: boolean; wait?: number }>;
  watch(request: { run: string; watching: string[] }): Promise<unknown>;
  pulse(request: { run: string }): Promise<unknown>;
  /** 挂上连接；回答松开它的函数。 */
  hold(run: string): () => void;
}

/** 一张卡片等到了什么：`go` 可以跑；`held` 上次没跑完，先不跑；`offline` 后台没回应，记不上，先不跑（自己会再试）。没有就是还在等。 */
export type StartState = 'go' | 'held' | 'offline';

/** 起跑用的钟（测试换掉）。 */
export interface StartClock {
  now(): number;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(timer: unknown): void;
}

export interface Starter {
  /** 要跑这一张；已经问过的不再问。 */
  want(key: string): void;
  /** 人点了「仍要运行」。 */
  force(key: string): void;
  /** 这一张载入完了（或者不会再载入了：框撤了）。 */
  loaded(key: string): void;
  /** 页面要走，或被收起来。 */
  leave(): void;
  /** 这一块白板卸下了：记着的划掉，之后什么也不再做、不再说。 */
  end(): void;
}

/** `tell(key, state)`：结果；`run`：这一页的编号。没有这项能力的宿主没处可记，回答的 `cards()` 是 null，照直跑。 */
export function createStarter({ cards, tell, clock, run }: { cards: () => Promise<CardsHost | null>; tell: (key: string, state: StartState) => void; clock: StartClock; run: string }): Starter {
  const wanted = new Map<string, { force: boolean; tries: number }>();
  const known = new Set<string>(); // 问过、有了结果或正在等的
  const watching = new Map<string, unknown>(); // 载入完了还在观察的 → 计时
  let line: string[] = [];
  type Run = { key: string; went: boolean; timer?: unknown };
  let starting: Run | null = null;
  let quietUntil = -Infinity;
  let last: Promise<unknown> = Promise.resolve();
  let beating = false;
  let release: (() => void) | null = null;
  let ended = false;

  /** 报给模块的几句话一句接一句，先说的先到。 */
  const say = <T>(what: (host: CardsHost) => Promise<T>): Promise<T | null> => {
    const said = last.then(cards).then((host) => (host ? what(host) : null));
    last = said.catch(() => {});
    return said;
  };
  const letGo = (): void => {
    release?.();
    release = null;
  };
  /** 有卡片在起跑、在观察就挂着连接、隔一会儿报一声到；都稳定了就松开。 */
  const beat = async (): Promise<void> => {
    if (beating) return;
    beating = true;
    const host = await cards().catch(() => null);
    if (ended) return;
    const again = (): void => {
      if (starting === null && watching.size === 0) {
        beating = false;
        void last.finally(() => {
          if (!beating) letGo();
        });
        return;
      }
      host?.pulse({ run }).catch(() => {});
      if (!ended) clock.setTimeout(again, PULSE_MS);
    };
    if (host) release ??= host.hold(run);
    again();
  };
  const report = (): void => {
    if (starting || clock.now() < quietUntil) return; // 下一次起跑会带上现在在观察的几张
    void say((host) => host.watch({ run, watching: [...watching.keys()] })).catch(() => {});
  };
  const later = (key: string, ms: number): void => void clock.setTimeout(() => {
    line.push(key);
    next();
  }, ms);

  function next(): void {
    if (starting || ended) return;
    const quiet = quietUntil - clock.now();
    if (quiet > 0) {
      if (line.length > 0) clock.setTimeout(next, quiet);
      return;
    }
    const key = line.shift();
    if (key === undefined) return;
    const want = wanted.get(key)!;
    const mine: Run = { key, went: false };
    starting = mine;
    const asked = clock.now();
    void beat();
    say((host) => host.start({ run, key, watching: [...watching.keys()], ...(want.force ? { force: true } : {}) })).then((answer) => {
      if (starting !== mine) return;
      if (quietUntil > asked) { // 问的时候页面要走了，那一笔已经划掉：没走成就重新问
        starting = null;
        later(key, quietUntil - clock.now());
      } else if (answer === null || answer.go) {
        mine.went = true;
        mine.timer = clock.setTimeout(() => loaded(key), LOAD_MS);
        tell(key, 'go');
      } else {
        starting = null;
        if (answer.wait === undefined) tell(key, 'held');
        else later(key, answer.wait + 50);
        next();
      }
    }, () => {
      if (starting !== mine) return;
      starting = null;
      tell(key, 'offline');
      later(key, RETRY_MS[Math.min(want.tries++, RETRY_MS.length - 1)]!);
      next();
    });
  }
  function loaded(key: string): void {
    if (starting?.key !== key || !starting.went) return;
    clock.clearTimeout(starting.timer);
    starting = null;
    if (clock.now() >= quietUntil) {
      watching.set(key, clock.setTimeout(() => {
        watching.delete(key);
        report();
      }, WATCH_MS));
    }
    if (line.length === 0) report();
    next();
  }
  const ask = (key: string, force: boolean): void => {
    known.add(key);
    wanted.set(key, { force, tries: 0 });
    line = [...line.filter((one) => one !== key), key];
    next();
  };

  return {
    want(key) {
      if (!known.has(key)) ask(key, false);
    },
    force: (key) => ask(key, true),
    loaded,
    leave() {
      quietUntil = clock.now() + QUIET_MS;
      for (const timer of watching.values()) clock.clearTimeout(timer);
      const nothing = watching.size === 0 && !starting;
      watching.clear();
      if (nothing) return;
      // 不排队：页面马上就没了。
      void cards().then((host) => host?.watch({ run, watching: [] })).catch(() => {});
    },
    end() {
      ended = true;
      clock.clearTimeout(starting?.timer);
      for (const timer of watching.values()) clock.clearTimeout(timer);
      const nothing = watching.size === 0 && !starting;
      watching.clear();
      starting = null;
      line = [];
      if (!nothing) void say((host) => host.watch({ run, watching: [] })).catch(() => {}); // 排在还没回答的那一笔后面，不会被它盖回去
      void last.finally(letGo);
    },
  };
}

/** 这一页各张卡片等到了什么（指纹 → 结果）。 */
export const useStarts = create<{ starts: ReadonlyMap<string, StartState> }>()(() => ({ starts: new Map() }));

/** 给现在这块白板用的一个。能力跟着白板走：换了白板，原来那一份的请求全被掐断，所以每块各取各的。 */
function boardStarter(): Starter {
  let host: CardsHost | null | undefined;
  let mine = true;
  const made = createStarter({
    async cards() {
      if (host !== undefined) return host;
      const runtime = (globalThis as { openartifacts?: { use(name: string): Promise<unknown> } }).openartifacts;
      host = ((await runtime?.use('cards').catch(() => null)) as CardsHost | null | undefined) ?? null;
      return host;
    },
    tell(key, state) {
      if (mine) useStarts.setState(({ starts }) => ({ starts: new Map(starts).set(key, state) }));
    },
    clock: { now: () => performance.now(), setTimeout: (callback, ms) => setTimeout(callback, ms), clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>) },
    run: Array.from({ length: 16 }, () => Math.floor(Math.random() * 36).toString(36)).join(''),
  });
  return {
    ...made,
    end() {
      mine = false;
      made.end();
    },
  };
}
let board: Starter | undefined;
export const starter = (): Starter => (board ??= boardStarter());

/** 白板卸下（同一页里换一块、回首页）：下一块从头来。探到过框起得来的不用再探；没探到的，那个框跟着页面一起被清掉了，下一块重新探。 */
export function resetStarts(): void {
  board?.end();
  board = undefined;
  useStarts.setState({ starts: new Map() });
  if (useFrames.getState().frames === 'yes') return;
  stopAsking();
  asked = false;
  useFrames.setState({ frames: 'asking' });
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') window.addEventListener('openartifacts:leaving', () => board?.leave());
