// 已修改（Coda Artifacts）：新增文件。放进框里的网页什么时候能跑：一张一张地起跑，跑之前先记一笔，记到了才拿得到地址。见 vendor/open-artifacts/CHANGES.md。
/**
 * 一张坏网页不能让整个视图打不开。框和视图在同一条线上，网页死循环时整个视图一起停，心跳也停，页面救不了自己；重开同一份又会卡死。
 * 所以真的跑之前，先经宿主的 `cards` 能力在模块里记一笔（{@link FrameHost.start}）：
 *
 * - 记到了才给地址，载入后稳定 WATCH_MS 再划掉。看到上次没划掉的，先不跑，等人点「仍要运行」。
 * - 模块同时核对内容：页面手里的这一份和文件里的一样才给跑（跑的是文件里的那一份）。还没存上、刚好又改了，过一会儿再问，不算卡住。
 * - 一张载入完了才起跑下一张：卡死时知道该怪谁，不连累别的。
 * - 观察期间隔一会儿报一声到，另挂一条连接：页面关掉时连接断开，模块看最近报没报到，分得出是好好关掉的还是卡死了。
 *
 * - 每句话最多等 ASK_MS，到时间就不等了，后面的接着说。问能不能跑的那一次作废，照「后台没回应」办；晚来的「可以跑」不用，模块为它记的那一笔划掉。
 * - 不等了的那句可能还在路上，比后面的晚到。所以每句都带着自己是第几句（`turn`），模块不拿早说的盖掉后说的。
 *
 * 起跑按「哪一处」排（{@link Starter.want} 的 `id`，两处内容一样也各要各的地址），卡没卡住过认内容的指纹：内容改过就算新的，抄到别处也认得。
 * 每次出现在页面上都从头来一遍：离开再回来是新的框、新的地址。不碰页面，所以能单测。
 */
import { create } from 'zustand';

/** 框建出来以后等它说话等多久，毫秒；过了就说一声还没跑起来，晚来了照样算。 */
export const SPEAK_MS = 1500;
/** 载入以后观察多久没事就划掉，毫秒。模块按它的两倍认「没动静」（plugin/lib/cards.mjs 的 GRACE_MS）。 */
export const WATCH_MS = 5000;
/** 起跑了一直没载入完，等这么久就重新要一个地址再走一次；还是没有就不再占着位置，框留着，晚来了照样算。毫秒。 */
export const LOAD_MS = 4000;
/** 对模块说一句（问能不能跑的那一句连同向客户端要地址）最多等这么久，毫秒。 */
export const ASK_MS = 10_000;
/** 页面要走的那一下之后这么久不再记新的：真走了的话，晚到的一笔没人来划。毫秒。 */
const QUIET_MS = 2000;
/** 观察期间隔多久报一声到，毫秒。 */
export const PULSE_MS = 700;
/** 后台没回应，隔多久再试。 */
const RETRY_MS = [1000, 3000, 10_000, 30_000];
/** 和文件里的对不上，隔多久再问：多半是刚打的字还在路上。 */
const CHANGED_MS = [250, 500, 1000, 2000, 5000];
/** 对不上几次以后说一声还没存上。 */
const CHANGED_SAY = 4;
/** 给了地址却什么都没来（刚好又改了，读不了），隔多久再走一次起跑；用完了就不再试。 */
const EMPTY_MS = [300, 2000];

const nth = (list: readonly number[], n: number): number => list[Math.min(n, list.length - 1)]!;

/** 宿主的 `cards` 能力（plugin/view/host/capabilities/index.mjs，后面是模块的 plugin/lib/cards.mjs）。`At` 是外面给的「哪一处」，原样交过去。 */
export interface FrameHost<At extends object = object> {
  /** 这里放不放得了隔离框：能；要更新客户端才能；这里就是不能。 */
  readonly frames: 'yes' | 'update' | 'no';
  /** 要跑。`url`：框的地址，只管这一次。`changed`：和文件里的不一样，先别跑；`wait`：别的页正在起跑同一份，过这么多毫秒再问；`late`：后面的话先到了，这一句不算；都没有就是上次没跑完。`over()`：已经不等了，不用再向客户端要地址，模块答了什么仍要照说。 */
  start(request: { run: string; turn: number; key: string; watching: string[]; force?: boolean } & At, over: () => boolean): Promise<{ go: true; url: string } | { go: false; wait?: number; changed?: boolean; late?: true }>;
  watch(request: { run: string; turn: number; watching: string[] }): Promise<unknown>;
  pulse(request: { run: string }): Promise<unknown>;
  /** 挂上连接；回答松开它的函数。 */
  hold(run: string): () => void;
}

/** 为什么没在跑：上次没跑完；后台没回应，记不上（自己会再试）；还没存上（自己会再问）；给了地址起不来；客户端太旧；这里不能。 */
export type NotRunning = 'held' | 'offline' | 'unsaved' | 'empty' | 'update' | 'no';
/** 一处等到了什么：`go` 是第 `n` 次、地址是 `url`，`late` 是上一个地址等了半天没动静；没有就是还在等。`key`：说的是哪一份内容。 */
export type Said = { key: string } & ({ how: 'go'; url: string; n: number; late?: true } | { how: NotRunning });

/** 起跑用的钟（测试换掉）。 */
export interface StartClock {
  now(): number;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(timer: unknown): void;
}

export interface Starter {
  /** `id` 这一处要跑指纹是 `key` 的一份。`at()`：交给模块的「哪一处」，每次问的时候现取。 */
  want(id: string, key: string, at: () => object): void;
  /** 人点了「仍要运行」。同一份内容别处也被拦着的，跟着再问一次。 */
  force(id: string): void;
  /** 这一处载入完了。 */
  loaded(id: string): void;
  /** 框载入完了却没有话：地址那里没有给内容。收掉框，再走一次起跑。 */
  empty(id: string): void;
  /** 这一处不要了（撤下来、换了内容、停掉了）。 */
  drop(id: string): void;
  /** 页面要走，或被收起来。 */
  leave(): void;
  /** 这一份文件卸下了：记着的划掉，之后什么也不再做、不再说。 */
  end(): void;
}

interface Want {
  key: string;
  at: () => object;
  force: boolean;
  held: boolean;
  tries: number;
  changed: number;
  empty: number;
  late: boolean;
}

/** `tell(id, said)`：这一处等到了什么，`null` 是又在等了；`run`：这一页的编号。 */
export function createStarter({ host: hostOf, tell, clock, run }: { host: () => Promise<FrameHost | null>; tell: (id: string, said: Said | null) => void; clock: StartClock; run: string }): Starter {
  const wants = new Map<string, Want>();
  const watching = new Map<string, { key: string; timer: unknown }>(); // 载入完了还在观察的
  let line: string[] = [];
  type Run = { id: string; key: string; went: boolean; timer?: unknown };
  let starting: Run | null = null;
  let count = 0;
  let turn = 0; // 对模块说到第几句
  let unsaid = false; // 在观察的变了，还没告诉模块（等着随下一次起跑带去）
  let quietUntil = -Infinity;
  let last: Promise<unknown> = Promise.resolve();
  let beating = false;
  let release: (() => void) | null = null;
  let ended = false;

  const keys = (): string[] => [...new Set([...watching.values()].map(({ key }) => key))];
  const watch = (host: FrameHost, list: string[]): Promise<unknown> => host.watch({ run, turn: ++turn, watching: list });
  /** 报给模块的几句话一句接一句，先说的先到；一句最多等 ASK_MS，到时间叫 `lost`，后面的不再等它。 */
  const say = <T>(what: (host: FrameHost) => Promise<T>, lost: () => void = () => {}): Promise<T | null> => {
    const said = last.then(hostOf).then((host) => (host ? what(host) : null));
    last = new Promise<void>((done) => {
      const timer = clock.setTimeout(() => {
        done();
        lost();
      }, ASK_MS);
      const heard = (): void => {
        clock.clearTimeout(timer);
        done();
      };
      said.then(heard, heard);
    });
    return said;
  };
  const letGo = (): void => {
    release?.();
    release = null;
  };
  /** 有起跑的、在观察的就挂着连接、隔一会儿报一声到；都稳定了就松开。 */
  const beat = async (): Promise<void> => {
    if (beating) return;
    beating = true;
    const host = await hostOf().catch(() => null);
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
    unsaid = starting !== null || clock.now() < quietUntil; // 起跑的那一句会带上现在在观察的几张，没跑成再另说
    if (unsaid) return;
    void say((host) => watch(host, keys())).catch(() => {});
  };
  /** 腾出起跑的位置：后面还有就起跑下一张，没有就报一声现在在观察哪几张。 */
  const settle = (): void => {
    starting = null;
    unsaid = true;
    if (line.length === 0) report();
    next();
  };
  /** 问了没跑成：没记上，刚才指望它带去的那句得另说。 */
  const failed = (): void => {
    if (unsaid) report();
    next();
  };
  /** 不等了以后才答可以跑：模块记着一笔没人跑的，划掉。正有别的在起跑，这时报会连它一起划掉：随它完了的那一次。 */
  const strike = (): void => {
    if (ended) return void say((host) => watch(host, [])).catch(() => {});
    unsaid = true;
    const quiet = quietUntil - clock.now();
    if (quiet > 0) clock.setTimeout(strike, quiet);
    else report();
  };
  const later = (id: string, want: Want, ms: number): void => void clock.setTimeout(() => {
    if (wants.get(id) !== want || line.includes(id) || starting?.id === id) return;
    line.push(id);
    next();
  }, ms);

  function next(): void {
    if (starting || ended) return;
    const quiet = quietUntil - clock.now();
    if (quiet > 0) {
      if (line.length > 0) clock.setTimeout(next, quiet);
      return;
    }
    const id = line.shift();
    if (id === undefined) return;
    const want = wants.get(id)!;
    const { key } = want;
    const mine: Run = { id, key, went: false };
    starting = mine;
    const asked = clock.now();
    void beat();
    let over = false;
    const offline = (): void => {
      if (starting !== mine) return;
      starting = null;
      tell(id, { key, how: 'offline' });
      later(id, want, nth(RETRY_MS, want.tries++));
      failed();
    };
    const ask = async (host: FrameHost) => (over ? null : host.start({ ...want.at(), run, turn: ++turn, key, watching: keys(), ...(want.force ? { force: true } : {}) }, () => over));
    say(ask, () => {
      over = true;
      if (starting === mine) unsaid = true; // 模块可能已经记下了，只是地址没来
      offline();
    }).then((answer) => {
      if (over) {
        if (answer?.go) strike();
        return;
      }
      if (starting !== mine || answer === null) return;
      if (quietUntil > asked) { // 问的时候页面要走了，那一笔已经划掉：没走成就重新问
        starting = null;
        later(id, want, quietUntil - clock.now());
      } else if (answer.go) {
        mine.went = true;
        unsaid = false;
        Object.assign(want, { force: false, held: false, tries: 0, changed: 0 });
        waitFor(mine, clock.now() + LOAD_MS);
        tell(id, { key, how: 'go', url: answer.url, n: ++count, ...(want.late ? { late: true as const } : {}) });
      } else {
        starting = null;
        if (answer.changed) {
          later(id, want, nth(CHANGED_MS, want.changed++));
          if (want.changed === CHANGED_SAY) tell(id, { key, how: 'unsaved' });
        } else if (answer.wait !== undefined) later(id, want, answer.wait + 50);
        else {
          want.held = true;
          tell(id, { key, how: 'held' });
        }
        failed();
      }
    }, offline);
  }
  /** 等到 `until` 还没载入完：客户端不认这个地址时（页面换到了别的机器上）框一声不响，只能这样看出来。 */
  function waitFor(mine: Run, until: number): void {
    mine.timer = clock.setTimeout(() => {
      // 晚了很多才轮到这里：整个页面刚才停着（多半是框里的脚本在忙），它的话还在路上。
      if (clock.now() - until > LOAD_MS / 4) return waitFor(mine, clock.now() + LOAD_MS / 4);
      const { id, key } = mine, want = wants.get(id)!;
      if (want.late) return loaded(id);
      want.late = true;
      gone(id);
      tell(id, { key, how: 'empty' });
      later(id, want, EMPTY_MS[0]!);
    }, until - clock.now());
  }
  function loaded(id: string): void {
    if (starting?.id !== id || !starting.went) return;
    const { key, timer } = starting;
    clock.clearTimeout(timer);
    if (clock.now() >= quietUntil) {
      watching.set(id, {
        key,
        timer: clock.setTimeout(() => {
          watching.delete(id);
          report();
        }, WATCH_MS),
      });
    }
    settle();
  }
  /** `id` 的框没了：在起跑的让出位置，在观察的不用再看。已经问出去还没回答的，排在它后面划掉。 */
  const gone = (id: string): void => {
    line = line.filter((one) => one !== id);
    const seen = watching.get(id);
    if (seen) {
      clock.clearTimeout(seen.timer);
      watching.delete(id);
    }
    if (starting?.id === id) {
      clock.clearTimeout(starting.timer);
      settle();
    } else if (seen) report();
  };
  function empty(id: string): void {
    const want = wants.get(id);
    if (!want || ended) return;
    gone(id);
    const wait = EMPTY_MS[want.empty++];
    tell(id, wait === undefined ? { key: want.key, how: 'empty' } : null);
    if (wait !== undefined) later(id, want, wait);
  }

  return {
    want(id, key, at) {
      if (ended) return;
      gone(id);
      const want: Want = { key, at, force: false, held: false, tries: 0, changed: 0, empty: 0, late: false };
      wants.set(id, want);
      hostOf().catch(() => null).then((host) => {
        if (ended || wants.get(id) !== want) return;
        if (host?.frames !== 'yes') return tell(id, { key, how: host?.frames ?? 'no' });
        line.push(id);
        next();
      });
    },
    force(id) {
      const want = wants.get(id);
      if (!want || ended || starting?.id === id) return;
      want.force = true;
      const same = [...wants].filter(([other, one]) => other !== id && one.held && one.key === want.key).map(([other]) => other);
      line = [id, ...line.filter((one) => one !== id && !same.includes(one)), ...same];
      next();
    },
    loaded,
    empty,
    drop(id) {
      if (ended || !wants.delete(id)) return;
      gone(id);
      tell(id, null);
    },
    leave() {
      quietUntil = clock.now() + QUIET_MS;
      for (const { timer } of watching.values()) clock.clearTimeout(timer);
      const nothing = watching.size === 0 && !starting;
      watching.clear();
      if (nothing) return;
      // 不排队：页面马上就没了。
      void hostOf().then((host) => host && watch(host, [])).catch(() => {});
    },
    end() {
      ended = true;
      clock.clearTimeout(starting?.timer);
      for (const { timer } of watching.values()) clock.clearTimeout(timer);
      const nothing = watching.size === 0 && !starting;
      watching.clear();
      wants.clear();
      starting = null;
      line = [];
      if (!nothing) void say((host) => watch(host, [])).catch(() => {}); // 排在还没回答的那一笔后面，不会被它盖回去
      void last.finally(letGo);
    },
  };
}

/** 这一页各处等到了什么。 */
export const useStarts = create<{ starts: ReadonlyMap<string, Said> }>()(() => ({ starts: new Map() }));

/** 给现在这份文件用的一个。能力跟着文件走：同一页里换了一份，原来那一份的请求全被掐断，所以每份各取各的。 */
function fileStarter(): Starter {
  let host: FrameHost | null | undefined;
  let mine = true;
  const made = createStarter({
    async host() {
      if (host !== undefined) return host;
      const runtime = (globalThis as { openartifacts?: { use(name: string): Promise<unknown> } }).openartifacts;
      host = ((await runtime?.use('cards').catch(() => null)) as FrameHost | null | undefined) ?? null;
      return host;
    },
    tell(id, said) {
      if (!mine) return;
      useStarts.setState(({ starts }) => {
        const next = new Map(starts);
        if (said) next.set(id, said);
        else next.delete(id);
        return { starts: next };
      });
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
let current: Starter | undefined;
export const starter = (): Starter => (current ??= fileStarter());

/** 这份文件卸下（同一页里换一份、回首页）：下一份从头来。 */
export function resetStarts(): void {
  current?.end();
  current = undefined;
  useStarts.setState({ starts: new Map() });
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') window.addEventListener('openartifacts:leaving', () => current?.leave());
