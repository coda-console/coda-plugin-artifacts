// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 看旧版本：在看哪一版、上一版下一版、和现在比、回到这一版、恢复一部分。白板和文档共用一份，不带界面。
 *
 * 版本列这份文件的全部，不分哪个会话；最新那一版就是现在，看它等于看现在的。
 * 界面只读 `store`、叫这里的方法；某一版怎么读、怎么摆上画面、和现在差在哪、一部分怎么恢复，由编辑器交（`VersionEditor`）。
 *
 * 接法：
 *   const viewer = createVersionViewer<Board, ElementId, readonly ElementId[]>({ load, show, hide, differences, restorePart, settle, onNow, notify, noun: '白板' });
 *   viewer.start(session.history);      // 打开文件；换文件、卸载时 viewer.stop()，画面由它收掉
 *   viewer.show(n) / older() / newer() / compare() / restore() / restorePart(ids) / now()
 *   connectVersionViewer(chrome, viewer);   // 列表和底边那一条，见 version-chrome.ts
 */
import { isArtifactError, type HistoryCapability, type HistoryRestoreResult, type HistoryVersion } from '@openartifactsai/runtime';
import { create, type StoreApi, type UseBoundStore } from 'zustand';

/** 列表上的一版。 */
export interface VersionEntry {
  /** 第几版：读它就是这一条改完之后的样子。 */
  n: number;
  /** 这一条最早、最晚一次改动的时间（ISO 8601）。 */
  first: string;
  at: string;
  /** 谁：「你」「助手」「助手（别的会话）」「别处」…… */
  who: string;
  /** 改了什么，一句话；说不出来是空的。 */
  what: string;
}

/** 恢复一部分时，编辑器手里有的。 */
export interface VersionPart<P> {
  n: number;
  content: P;
  /** 让宿主只恢复这几个路径：没存的先存完，对不上就不写（抛出，说明由控制器转告）。自己往编辑器里写的不用它。 */
  restore(paths: string[]): Promise<HistoryRestoreResult>;
}

/** 编辑器交的。`P`：某一版的内容；`D`：和现在不一样的一处；`Part`：恢复哪一部分。 */
export interface VersionEditor<P, D, Part> {
  load(history: HistoryCapability, n: number): Promise<P>;
  /** 画面换成这一版，不能改。`null`：读不出来，不能让人以为眼前的就是那一版。连着看几版时直接换，中间不叫 `hide`。 */
  show(content: P | null, n: number): void;
  /** 收掉，回到现在的。`show` 过才会叫，一次。 */
  hide(): void;
  /** 这一版和现在不一样的是哪些。 */
  differences(content: P): readonly D[];
  /** 这些不一样里画面上亮不出来的，说成一小句（图片：「裁剪不一样」）；开着「和现在比」时写在哪一版的后面。没有的回答 `null`。 */
  unlit?(differences: readonly D[]): string | null;
  /** 现在的内容变了叫一声（只在看着旧版本时听）；回答怎么不听。 */
  onNow?(listener: () => void): () => void;
  /** 恢复一部分。回答给人看的一句话；抛出是没做成。 */
  restorePart?(part: Part, at: VersionPart<P>): Promise<string | null> | string | null;
  /** 把还没存的存完；存不完就抛出，后面什么也不写。 */
  settle?(): Promise<void>;
  /** 改了什么的一句话；不给或回答空的，恢复出来的版本会写「回到……那一版」。 */
  describe?(version: HistoryVersion): string;
  /** 整版恢复之后的话，有自己要说的时候（白板：跳过了锁着的）；回答 null 用平常那句。 */
  restored?(result: HistoryRestoreResult): { title: string; description?: string } | null;
  notify?(message: { title: string; description?: string }): void;
  /** 话里怎么叫它，默认「内容」。 */
  noun?: string;
  /** 文件交到这里时本来的样子（第一版）叫什么，写在「谁」的位置；不给就照谁改的写。 */
  origin?: string;
}

export interface VersionViewerState<P, D> {
  /** 宿主留着这份文件的版本。 */
  available: boolean;
  /** 全部版本，新的在前；第一条就是现在。 */
  versions: readonly VersionEntry[];
  /** 在看哪一版；`null`：在看现在的。点了就变，内容可能还在读（`loading`）。 */
  viewing: VersionEntry | null;
  /** 有没有上一版、下一版。下一版是最新那一版时，去的就是现在。 */
  hasOlder: boolean;
  hasNewer: boolean;
  /** 画面上那一版的内容。换着看时，新的读到之前还是前一版的。 */
  content: P | null;
  loading: boolean;
  /** 读不出来：一句人话。 */
  error: string | null;
  /** 现在按「回到这一版」「恢复一部分」有没有用。 */
  canRestore: boolean;
  /** 正在写。 */
  restoring: boolean;
  /** 和现在比开着没有；换一版看还开着，回到现在就关。 */
  comparing: boolean;
  /** 画面上这一版和现在不一样的，开没开着「和现在比」都有。空的就是一样。 */
  differences: readonly D[];
}

export interface VersionViewer<P, D, Part> {
  readonly store: UseBoundStore<StoreApi<VersionViewerState<P, D>>>;
  start(history: HistoryCapability | null): void;
  stop(): void;
  /** 重新读一遍列表。改动到了会自己读；点开名字那一层时可以叫一下。读不到就留着原来的。 */
  refresh(): Promise<void>;
  /** 看第 n 版。列表第一条就是现在，点它用 `now`（叫这个也行，要多读一遍列表）。 */
  show(n: number): Promise<void>;
  older(): Promise<void>;
  newer(): Promise<void>;
  /** 看现在的。 */
  now(): void;
  /** 开关「和现在比」。 */
  compare(on?: boolean): void;
  /** 画面上这一版的 {@link VersionEditor.unlit} 那一小句；还在读、没在看、都亮得出来是 `null`。 */
  unlit(): string | null;
  /** 回到这一版。成了回答 true。 */
  restore(): Promise<boolean>;
  restorePart(part: Part): Promise<boolean>;
}

/** 写之前发现别处又改了：不写。 */
const MOVED = '刚才又有新的改动，所以没有写。再看一眼，还要恢复就再点一次。';

/** 正在做的事所在的文件已经关掉了：后面的都不做，也不说。 */
class Closed extends Error {}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const unreadable = (error: unknown): string => (isArtifactError(error, 'not_found') ? '这一版已经没有了' : `这一版现在读不出来：${message(error)}`);

/** 是不是这个会话里的人。 */
const mine = ({ author }: HistoryVersion): boolean => author.id === 'owner';
const whoOf = (version: HistoryVersion): string => (mine(version) ? '你' : version.author.kind === 'person' ? version.author.name.replace(/^我/, '你') : version.author.name);

/** 几点；不是今天的带上日期，不是今年的带上年。 */
export function versionTime(at: string, today: Date = new Date()): string {
  const date = new Date(at);
  const time = `${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`;
  if (date.toDateString() === today.toDateString()) return time;
  const day = `${date.getMonth() + 1}月${date.getDate()}日 ${time}`;
  return date.getFullYear() === today.getFullYear() ? day : `${date.getFullYear()}年${day}`;
}

/** 「10:31 你改的」；还不知道是什么时候的，写第几版。 */
export function versionTitle({ n, at, who }: Pick<VersionEntry, 'n' | 'at' | 'who'>, today?: Date): string {
  return at === '' ? `第 ${n} 版` : `${versionTime(at, today)} ${who}${/改动$|版本$|^原图$/.test(who) ? '' : '改的'}`;
}

const NOTHING = {
  viewing: null, hasOlder: false, hasNewer: false, content: null, loading: false, error: null, canRestore: false, comparing: false, differences: [],
} as const;

export function createVersionViewer<P, D = unknown, Part = unknown>(editor: VersionEditor<P, D, Part>): VersionViewer<P, D, Part> {
  const store = create<VersionViewerState<P, D>>()(() => ({ available: false, versions: [], restoring: false, ...NOTHING }));
  const get = store.getState;
  const noun = editor.noun ?? '内容';

  /** 这一次打开的文件；关掉、换文件就换一个，旧的回答都不认。 */
  let open: { readonly history: HistoryCapability; mayRestore: boolean; unlisten(): void } | null = null;
  /** 每点一次加一：慢到的回答不盖新的。 */
  let turn = 0;
  /** `show` 过、还没 `hide`。 */
  let onScreen = false;
  let unwatch: (() => void) | undefined;

  /* ---- 列表 ---- */

  /** 列表读到第几次、用上了第几次的：晚到的旧答案不用。 */
  let asked = 0;
  let used = 0;
  const read = async (from: NonNullable<typeof open>) => {
    const { history } = from;
    const order = ++asked;
    let listing = await history.list();
    let versions = listing.versions;
    if (history.scope?.() === 'session') {
      // 版本和它的头从同一次全量读取拿，刷新列表不能替换这次恢复的依据。
      if (listing.current !== undefined) {
        listing = await history.list({ scope: 'all' });
        versions = listing.versions;
      } else if (history.versionsAfter) {
        versions = await history.versionsAfter(0);
      }
    }
    if (from !== open) throw new Closed();
    if (order > used) {
      used = order;
      from.mayRestore = listing.canRestore;
      listed(versions);
    }
    return { versions, current: listing.current };
  };

  const listed = (found: readonly HistoryVersion[]): void => {
    const versions = found.map((version): VersionEntry => {
      const { n, first, at, restoredFrom } = version;
      // 夹在一条中间的，时间用那一条的，和看它时写着的一样。比最老的一条还早的，可能已经不在历史里了，不说几点。
      const old = restoredFrom === undefined ? undefined : found.findLast((other) => other.n >= restoredFrom);
      const back = !old ? '' : old === found.at(-1) && old.n !== restoredFrom ? '回到以前的一版' : `回到 ${versionTime(old.at)} 那一版`;
      return { n, first, at, who: editor.origin !== undefined && n === 1 && version.author.id === 'external' ? editor.origin : whoOf(version), what: editor.describe?.(version) || back };
    });
    store.setState({ versions });
    const { viewing } = get();
    // 看着的这一版原来就是最新的：那就是现在。
    if (viewing && viewing.n === versions[0]?.n) return now();
    settleState(viewing && entryOf(viewing.n));
  };

  /** 第 n 版在列表上是哪一条。夹在一条中间的（批注那里来的），时间和人用那一条的。 */
  const entryOf = (n: number): VersionEntry => {
    const at = get().versions.findLast((one) => one.n >= n);
    const { viewing } = get();
    return at ? { ...at, n } : viewing?.n === n ? viewing : { n, first: '', at: '', who: '', what: '' };
  };
  const olderThan = (viewing: VersionEntry | null): VersionEntry | undefined => (viewing ? get().versions.find((one) => one.n < viewing.n) : get().versions[1]);
  const newerThan = (viewing: VersionEntry | null): VersionEntry | undefined => (viewing ? get().versions.findLast((one) => one.n > viewing.n) : undefined);

  /** 连着看的那几项一起算，不会有对不上的一刻。 */
  const settleState = (viewing: VersionEntry | null, more: Partial<VersionViewerState<P, D>> = {}): void => {
    const next = { ...get(), ...more };
    store.setState({
      ...more,
      viewing,
      hasOlder: olderThan(viewing) !== undefined,
      hasNewer: newerThan(viewing) !== undefined,
      canRestore: viewing !== null && next.content !== null && !next.loading && !next.restoring && (open?.mayRestore ?? false),
    });
  };

  let reading: Promise<void> | null = null;
  let again = false;
  /** 同时只读一次；读的当中又来，读完再读一次。 */
  const refresh = (): Promise<void> => {
    const from = open;
    if (!from) return Promise.resolve();
    again = true;
    reading ??= (async () => {
      while (again && from === open) {
        again = false;
        await read(from).catch(() => undefined);
      }
      if (from === open) reading = null;
    })();
    return reading;
  };

  /* ---- 看 ---- */

  const compute = (): void => {
    const { content, viewing } = get();
    if (content === null || !viewing) return;
    store.setState({ differences: differing(content) });
  };
  const differing = (content: P): readonly D[] => {
    try {
      return editor.differences(content);
    } catch {
      return [];
    }
  };

  const now = (): void => {
    turn += 1;
    unwatch?.();
    unwatch = undefined;
    settleState(null, NOTHING);
    if (!onScreen) return;
    onScreen = false;
    editor.hide();
  };

  const show = async (n: number): Promise<void> => {
    const from = open;
    if (!from) return;
    const id = ++turn;
    const here = (): boolean => id === turn && from === open;
    // 点了就算：接着点上一版、下一版从这里走。
    settleState(entryOf(n), { loading: true, error: null });
    // 手里的列表说它就是最新的，或者没听说过它：列表可能旧了，再读一遍才知道是不是现在（是就由 listed 收掉）。
    if (get().versions[0]?.n === n || !get().versions.some((one) => one.n === n)) {
      await refresh();
      if (!here()) return;
      if (get().versions[0]?.n === n) return now();
    }
    let content: P | null = null;
    let error: string | null = null;
    try {
      content = await editor.load(from.history, n);
    } catch (reason) {
      error = unreadable(reason);
    }
    if (!here()) return;
    onScreen = true;
    try {
      editor.show(content, n);
    } catch (reason) {
      content = null;
      error = unreadable(reason);
    }
    // 画的时候又点了别的（或关掉了）：以那次为准。
    if (!here()) return;
    unwatch ??= editor.onNow?.(compute);
    settleState(entryOf(n), { content, error, loading: false, differences: content === null ? [] : differing(content) });
  };

  const step = async (to: (from: VersionEntry | null) => VersionEntry | undefined): Promise<void> => {
    if (get().versions.length === 0) {
      const id = turn;
      await refresh();
      if (id !== turn) return;
    }
    const next = to(get().viewing);
    if (!next) return;
    // 往新的走到头，就是现在。往旧的走不会到头：碰上手里列表的第一条，是列表旧了，交给 show 再读一遍。
    if (to === newerThan && next.n === get().versions[0]?.n) now();
    else await show(next.n);
  };

  /* ---- 写 ---- */

  /** 没存的先存完，再核对：人看到的列表之后，除了他自己的，没有别的改动，才写。 */
  const write = async (from: NonNullable<typeof open>, n: number, paths?: string[]): Promise<HistoryRestoreResult> => {
    const seen = get().versions[0]?.n ?? 0;
    await editor.settle?.();
    if (from !== open) throw new Closed();
    const { versions, current } = await read(from);
    if (versions.some((version) => version.n > seen && !mine(version))) throw new Error(MOVED);
    try {
      return await from.history.restore(n, paths, current);
    } catch (error) {
      if (!isArtifactError(error, 'conflict')) throw error;
      void refresh();
      throw new Error(MOVED);
    }
  };

  /** 一次只写一件；`failed` 是没做成时的话。 */
  const writing = async (failed: string, run: (from: NonNullable<typeof open>, at: VersionEntry, content: P) => Promise<void>): Promise<boolean> => {
    const from = open;
    const { viewing, content, canRestore, loading, error, restoring } = get();
    if (!from || !viewing) return false;
    if (content === null || !canRestore) {
      // 按钮不会灰的地方也点得到：说为什么。正在写的不用说。
      const why = loading ? '这一版还在读，读到了再点一次。' : error ?? (restoring ? null : '这份文件现在不能恢复。');
      if (why) editor.notify?.({ title: failed, description: why });
      return false;
    }
    settleState(viewing, { restoring: true });
    let done = false;
    try {
      await run(from, viewing, content);
      done = from === open;
    } catch (error) {
      if (from === open && !(error instanceof Closed)) editor.notify?.({ title: failed, description: message(error) });
    }
    if (from === open) settleState(get().viewing, { restoring: false });
    return done;
  };

  const stop = (): void => {
    open?.unlisten();
    open = null;
    reading = null;
    again = false;
    now();
    store.setState({ available: false, versions: [], hasOlder: false, restoring: false });
  };

  return {
    store,
    start(history) {
      stop();
      if (!history) return;
      open = { history, mayRestore: false, unlisten: history.onChange(() => void refresh()) };
      store.setState({ available: true });
      void refresh();
    },
    stop,
    refresh,
    show,
    older: () => step(olderThan),
    newer: () => step(newerThan),
    now,
    unlit() {
      // 在读的那一会儿，手上的不一样还是前一版的。
      const { loading, differences } = store.getState();
      return loading ? null : editor.unlit?.(differences) ?? null;
    },
    compare(on) {
      if (get().viewing) store.setState({ comparing: on ?? !get().comparing });
    },
    restore: () => writing('没能回到这一版', async (from, { n, at }) => {
      const id = turn;
      const result = await write(from, n);
      if (from !== open) return;
      editor.notify?.(editor.restored?.(result) ?? { title: result.version !== null && result.changed.length > 0 ? `已回到 ${versionTime(at)} 那一版` : `${noun}已经和这一版一样` });
      // 等的时候又去看别的了：留在那里。
      if (id === turn) now();
    }),
    async restorePart(part) {
      if (!editor.restorePart) return false;
      return writing('没能恢复', async (from, { n }, content) => {
        const said = await editor.restorePart!(part, { n, content, restore: (paths) => write(from, n, paths) });
        if (from !== open) return;
        compute();
        if (said) editor.notify?.({ title: said });
      });
    },
  };
}
