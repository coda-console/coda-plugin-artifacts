// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 网页上的批注：线程、草稿、列表都是 editor-kit 的（和白板、文档同一套），这里管网页这一侧：每条指着哪一处、标记画在哪、
 * 说不说得准、带人过去。画出来在 RemarksView.tsx，标记画在框里。
 *
 * 线程的锚由模块跟着文件换；没发出去的草稿没人替它换，这里跟。草稿一直按起笔时的锚认（换了锚，留话框就
 * 当成另一处，光标会丢），现在指到哪另记，交的时候、存到这台设备上的时候才用。
 */
import { createComments, createRestorePoints, followHref, localDrafts, MAYBE, watchAgentStatus, type CommentsController, type Draft, type DraftStore } from '@openartifactsai/editor-kit';
import type { PageShown } from '@openartifactsai/runtime';
import { watched, type Desk, type Old, type Panels, type Pointing, type Watched } from './desk.ts';
import { createLooks } from './looks.ts';
import { arrivedAt, wholeOf, type Mark, type Page, type Rect, type Target } from './page.ts';
import { pageWide } from './panel.ts';
import { SKIN } from './skin.ts';
import { createSpot, type Spot } from './spot.ts';
import { useWatched } from './watch.ts';

export const NOTES = {
  drawn: '这是脚本画出来的，助手会照这几个字去找',
  unsure: MAYBE,
  gone: '原来那一处没了',
};
export const WHOLE = { whole: '整个网页', say: '对整个网页说一句' };

export interface RemarksState {
  /** 人不想看到标记。网页默认藏着：标记压在别人的画面上。 */
  hidden: boolean;
  /** 有标记可画。 */
  marked: boolean;
  /** 文件变过几回：标题、说不说得准要重算。 */
  written: number;
  agent: { available: boolean; name: string; wakesIdle?: boolean };
}

export interface Remarks {
  readonly comments: CommentsController<string>;
  readonly state: Watched<RemarksState>;
  readonly spot: Spot;
  hide(on: boolean): void;
  /** 对选中的那一处说一句；在那里写过一半的接着写。 */
  begin(): void;
  /** 收起开着的气泡、留话框；写着的字留着。没有可收的是 `false`。 */
  dismiss(): boolean;
  /** 另起一行说的话（{@link NOTES}）。 */
  notes(anchor: string): string[];
  lost(anchor: string): boolean;
  goto(anchor: string): Promise<boolean>;
  /** 说着的那一处滚到页面上 `y` 以上；滚不过去是 `false`。 */
  clear(y: number): Promise<boolean>;
  /** 网页滚到头了还差 `by`：整块往上挪这么多（负的往回挪）。放下、换了一处、没了，自己挪回去。 */
  raise(by: number): void;
  /** 挪回去。 */
  lower(): void;
  start(): void;
  stop(): void;
}

export interface RemarksHost {
  /** 哪一份文件：写了一半的话按它记着。 */
  scope: string;
  page: Page;
  old: Old;
  pointing: Pointing;
  panels: Panels;
  caps: Desk['caps'];
  notify: Desk['notify'];
  /** 上、下被浮着的东西盖住多少。 */
  covered(): { top: number; bottom: number };
}

const SHOWN_KEY = 'coda-artifacts-html-show-marks';
const DRAFT = 'draft:'; // 草稿的标记叫什么：后面是起笔时的锚
/** 带人过去：等画面换到现在的最多这么久；到了亮多久。毫秒。 */
const ARRIVE_MS = 8000;
const FLASH_MS = 1400;

const isShown = (): boolean => {
  try {
    return localStorage.getItem(SHOWN_KEY) === '1';
  } catch {
    return false;
  }
};

export function createRemarks({ scope, page, old, pointing, panels, caps, notify, covered }: RemarksHost): Remarks {
  const { tools } = page;
  const state = watched<RemarksState>({ hidden: !isShown(), marked: false, written: 0, agent: { available: false, name: '助手' } });
  const stops: (() => void)[] = [];

  /* ---- 每条指着哪 ---- */

  /** `at` 是描的、标的那一处；`aim` 多带着点在它哪里：太高的一块，带人过去要露出那一点。 */
  interface Found { sure: string; at: Target | null; aim: Target | null; label: string }
  /** 按哪一份文字、哪一个锚记着答案：每画一次都要问，几十条批注各解析一遍太慢。 */
  const known = new Map<string, Map<string, Found>>();
  function look(text: string, anchor: string): Found {
    let mine = known.get(text);
    if (!mine) {
      if (known.size >= 3) known.delete(known.keys().next().value!);
      known.set(text, (mine = new Map()));
    }
    let found = mine.get(anchor);
    if (!found) {
      const { sure, at } = tools.target(text, anchor);
      mine.set(anchor, (found = { sure, at: wholeOf(at), aim: at as Target | null, label: tools.label(text, anchor) }));
    }
    return found;
  }
  /** 草稿起笔时的锚、存下的批注的锚 → 跟到现在的。存下的，模块换好了会交来新的；那以前旧锚认不出的先照这里的画，不闪一下「没了」。 */
  const moved = new Map<string, string>();
  const nowOf = (anchor: string): string => moved.get(anchor) ?? anchor;
  const here = (anchor: string): ReturnType<typeof look> => look(page.file().text, nowOf(anchor));
  const isLost = (anchor: string): boolean => anchor !== '' && here(anchor).sure === 'gone';
  const isUnsure = (anchor: string): boolean => /^(?:likely|guess)$/.test(here(anchor).sure);
  function notes(anchor: string): string[] {
    if (anchor === '') return [];
    if (isLost(anchor)) return [NOTES.gone];
    return [...(isDrawn(nowOf(anchor)) ? [NOTES.drawn] : []), ...(isUnsure(anchor) ? [NOTES.unsure] : [])];
  }
  const isDrawn = (anchor: string): boolean => look(page.file().text, anchor).at?.trail !== undefined;

  /** 存到这台设备上的那一份，锚写跟到现在的：换走再回来，跟过的那张表就没了。 */
  const disk = localDrafts(scope);
  let kept: string | null = null;
  const keep = (): void => {
    if (kept === null) return disk.write(null);
    const all = JSON.parse(kept) as { drafts: Draft<string>[] };
    disk.write(JSON.stringify({ ...all, drafts: all.drafts.map((one) => ({ ...one, anchor: nowOf(one.anchor) })) }));
  };
  const drafts: DraftStore = {
    read: () => (kept = disk.read()),
    write(text) {
      kept = text;
      keep();
    },
  };

  const restore = createRestorePoints({ comments: () => caps.comments, history: () => caps.history, useHistoryAvailable: () => caps.history !== null, preview: (n) => old.show(n), notify });

  /** 说一句时那一处什么样；写的时候文件变过，按跟到现在的那个锚问。 */
  const looks = createLooks(page);
  const comments: CommentsController<string> = createComments<string>({
    notify,
    look: { ahead: (anchor) => looks.ahead(nowOf(anchor)), take: (anchor) => looks.take(nowOf(anchor)) },
    parse: (anchor) => anchor,
    serialize: (anchor) => anchor,
    marked: (spot) => JSON.stringify(spot.location),
    label: (anchor) => (anchor === '' ? WHOLE.whole : here(anchor).label),
    stateNote: () => null, // 说的话各占一行，见 useNotes
    useNotes: (thread) => {
      useWatched(state);
      return notes(thread.anchor);
    },
    useTitles: () => {
      useWatched(state);
      return (thread) => (thread.anchor === '' ? thread.label : here(thread.anchor).label);
    },
    wrapsTitle: (thread) => notes(thread.anchor).some((one) => one !== NOTES.drawn),
    reveal: (anchor) => void goto(anchor),
    canComment: () => old.get().n === null,
    canSendToAgent: () => state.get().agent.available,
    agentName: () => state.get().agent.name,
    agentWakesIdle: () => state.get().agent.wakesIdle,
    viewerName: () => '我',
    useThreadItems: (thread) => restore.useItems(thread, () => comments.store.getState().setActive(null)),
    get openPanel() {
      return panels.get().source?.open;
    },
    // 留完一句还在指：不停在刚写的那条上。
    opensCreated: () => !pointing.get().on,
    // 批注里的相对路径从工作目录根算起；`#…` 说不清是哪份网页的哪里，不管。
    openLink: (href) => followHref(href, { links: caps.links, dir: '', here: () => {}, say: notify }),
    noun: '网页',
    wholeArtifact: () => '',
    same: (a, b) => tools.same(page.file().text, nowOf(a), nowOf(b)),
    draftStore: () => drafts,
  });
  const { store } = comments;
  type State = ReturnType<typeof store.getState>;

  /** 写着的、写了一半搁着的，起笔时的锚。整份的不指着哪一处。 */
  const begun = ({ drafts, draft }: State): string[] => [...new Set([...drafts.map((one) => one.anchor), ...(draft === null ? [] : [draft])])].filter((anchor) => anchor !== '');

  /** 写了一半搁着的：正开着的那一处描着边，不用再标。 */
  const parked = (now: State): string[] => begun(now).filter((anchor) => anchor !== now.draft);

  stops.push(page.on('file', ({ text, before }) => {
    const mine = begun(store.getState());
    for (const anchor of mine) moved.set(anchor, tools.follow(nowOf(anchor), before, text));
    if (mine.length > 0) keep();
    for (const { anchor } of store.getState().threads) {
      if (anchor === '' || mine.includes(anchor)) continue; // 先照模块要换成的画，不先画到隔壁
      const next = tools.kept(nowOf(anchor), before, text, anchor);
      if (next !== nowOf(anchor)) moved.set(anchor, next);
    }
    state.set({ written: state.get().written + 1 });
    settle();
  }));

  /* ---- 手上的那一处 ---- */

  const spot = createSpot(page);
  function hold(): void {
    const { draft, active, threads } = store.getState();
    const { picked } = pointing.get();
    if (old.get().n !== null) return spot.hold(null);
    if (draft) return spot.hold({ id: DRAFT + draft, anchor: nowOf(draft), ...(begunOn?.anchor === draft ? { box: begunOn.box } : {}) });
    const thread = draft === null && threads.find((one) => one.id === active && one.anchor !== '');
    if (thread) spot.hold({ id: thread.id, anchor: nowOf(thread.anchor) });
    else spot.hold(picked && { id: `picked:${picked.id}`, anchor: picked.anchor, ...(picked.box ? { box: picked.box } : {}) });
  }
  /** 从选中的几个字起的笔：留话框照样贴着那几个字。 */
  let begunOn: { anchor: string; box: Rect } | null = null;

  /* ---- 标记 ---- */

  /** 这一条角上有没有气泡可画：管整个网页的面板那一条没有（`pageWide`）。 */
  const bubbled = (thread: { id: string; anchor: string }, text: string): boolean => thread.anchor !== '' && !pageWide(store.getState().panels, tools, text, thread);
  const visible = (): boolean => old.get().n === null && (!state.get().hidden || pointing.get().on || store.getState().listOpen);
  function draw({ text }: { text: string }): Mark[] {
    if (!visible()) return [];
    const { threads, active, showResolved } = store.getState();
    const marks: Mark[] = [];
    const put = (id: string, anchor: string, words: string, tones: (string | false)[]): void => {
      const { sure, at } = look(text, anchor);
      if (at && sure !== 'gone') marks.push({ id, at, look: 'mark', text: words, tone: [...tones, sure !== 'exact' && 'unsure'].filter(Boolean).join(' ') });
    };
    for (const thread of threads) {
      if (!bubbled(thread, text) || thread.messages.length === 0 || (thread.status !== 'open' && !showResolved && thread.id !== active)) continue;
      const agent = thread.messages[0]!.author.kind === 'agent';
      // 助手问的还没人答：和文档、白板一样画问号。
      const asking = thread.status === 'open' && thread.mark?.choices !== undefined && !thread.messages.some((one) => one.author.kind === 'person');
      put(thread.id, nowOf(thread.anchor), agent ? '' : '我', [agent ? 'agent' : 'person', asking && 'ask', thread.id === active && 'open', thread.status !== 'open' && 'resolved']);
    }
    for (const anchor of parked(store.getState())) put(DRAFT + anchor, nowOf(anchor), '', ['draft']);
    return marks;
  }
  const marking = page.marks('talk', {
    draw,
    press(id) {
      const { active, setActive, resumeDraft } = store.getState();
      if (id.startsWith(DRAFT)) resumeDraft(id.slice(DRAFT.length));
      else setActive(active === id ? null : id);
    },
  });
  page.skin('talk', SKIN);

  /** 有什么变了：手上那一处、标记、眼睛都再看一遍。 */
  function settle(): void {
    const on = raised && talking();
    if (raised && !(on && tools.same(page.file().text, nowOf(on), nowOf(raised)))) lower(); // 刚写的那句存下了，还是这一处
    hold();
    const now = store.getState();
    const { text } = page.file();
    state.set({ marked: now.threads.some((one) => one.status === 'open' && one.messages.length > 0 && bubbled(one, text)) || parked(now).length > 0 });
    marking.again();
  }
  stops.push(store.subscribe((now, before) => {
    // 打字只改草稿里的字，不用重画。
    const drafts = now.draft !== before.draft || (now.drafts !== before.drafts && begun(now).join('\n') !== begun(before).join('\n'));
    if (drafts || now.threads !== before.threads) {
      const used = new Set([...begun(now), ...now.threads.map((one) => one.anchor)]);
      for (const anchor of [...moved.keys()]) if (!used.has(anchor)) moved.delete(anchor);
    }
    // 开了一条、起了笔：手上选中的放下，同时只有一处。
    if ((now.active !== null && now.active !== before.active) || (now.draft && now.draft !== before.draft)) pointing.drop();
    if (drafts || now.threads !== before.threads || now.active !== before.active || now.listOpen !== before.listOpen || now.showResolved !== before.showResolved || now.panels !== before.panels) settle();
  }));
  stops.push(old.subscribe(settle));
  let was = pointing.get();
  stops.push(pointing.subscribe((now) => {
    const started = now.on && !was.on;
    const picked = now.picked !== null && now.picked !== was.picked;
    was = now;
    if (started || picked) dismiss();
    settle();
  }));

  function dismiss(): boolean {
    const { draft, active, gone, setDraft, setActive, dismissGone } = store.getState();
    if (draft) setDraft(null); // 整份的那个框长在列表上，不在这里收
    else if (active !== null) setActive(null);
    else if (gone) dismissGone();
    else return false;
    return true;
  }

  /* ---- 带人过去 ---- */

  let trips = 0;
  let flashing: { stop(): void } | null = null;
  function flash(anchor: string): void {
    flashing?.stop();
    const mine = page.marks('flash', { draw: ({ text }) => {
      const { at } = look(text, nowOf(anchor));
      return at ? [{ id: 'flash', at, look: 'ring', tone: 'flash' }] : [];
    } });
    const timer = setTimeout(() => stop(), FLASH_MS);
    const stop = (): void => {
      clearTimeout(timer);
      mine.stop();
      if (flashing?.stop === stop) flashing = null;
    };
    flashing = { stop };
  }
  /** 等画面到了（见 `arrivedAt`），回那一份；等不到是 `null`。 */
  const arrived = (): Promise<PageShown | null> => new Promise((done) => {
    const there = arrivedAt(page);
    if (there) return done(there);
    const end = (shown: PageShown | null): void => {
      off.forEach((stop) => stop());
      clearTimeout(timer);
      done(shown);
    };
    const again = (): void => {
      const shown = arrivedAt(page);
      if (shown) end(shown);
    };
    const off = [page.on('shown', again), page.on('state', ({ running, how }) => !running && how !== 'starting' && end(null))];
    const timer = setTimeout(() => end(null), ARRIVE_MS);
  });
  async function goto(anchor: string): Promise<boolean> {
    const mine = ++trips;
    old.now();
    const shown = anchor === '' ? null : await arrived();
    if (!shown || mine !== trips) return false;
    const { aim } = look(shown.text, nowOf(anchor));
    if (!aim || !(await page.reveal(aim, covered())) || mine !== trips) return false;
    flash(anchor);
    return true;
  }

  /* ---- 从底下升起的留话框盖住了它 ---- */

  /** 正在说的那一处；整份的、看旧版本的时候没有。 */
  const talking = (): string => {
    const { draft, active, threads } = store.getState();
    return old.get().n !== null ? '' : draft || (draft === null && threads.find((one) => one.id === active)?.anchor) || '';
  };
  /** 为哪一处挪着。 */
  let raised = '';
  function clear(y: number): Promise<boolean> {
    const anchor = talking();
    const at = anchor && look(page.shown()?.text ?? page.file().text, nowOf(anchor)).aim;
    return at ? page.reveal(at, { top: covered().top, bottom: page.box().bottom + page.lift() - y }) : Promise.resolve(false);
  }
  function raise(by: number): void {
    raised = talking();
    page.lift(raised ? page.lift() + by : 0);
  }
  function lower(): void {
    raised = '';
    page.lift(0);
  }
  stops.push(spot.subscribe(() => void (spot.get().at === null && lower())));

  return {
    clear, raise, lower, comments, state, spot, notes, dismiss, goto,
    hide(on) {
      try {
        localStorage.setItem(SHOWN_KEY, on ? '0' : '1');
      } catch {
        // 记不下就只管这一次。
      }
      state.set({ hidden: on });
      marking.again();
    },
    begin() {
      const { picked } = pointing.get();
      if (!picked) return;
      const { anchor, box } = picked;
      begunOn = box ? { anchor, box } : null;
      store.getState().setDraft(anchor);
    },
    lost: isLost,
    start() {
      const capability = caps.comments;
      void comments.start(capability && {
        ...capability,
        create: (input) => capability.create({ ...input, anchor: nowOf(input.anchor) }),
      });
      stops.push(watchAgentStatus(caps.agent, ({ available, name, wakesIdle }) => {
        state.set({ agent: { available, name, ...(wakesIdle === undefined ? {} : { wakesIdle }) } });
      }));
      settle(); // 上次写了一半的话
    },
    stop() {
      comments.stop();
      restore.reset();
      flashing?.stop();
      spot.stop();
      marking.stop();
      for (const stop of stops.splice(0)) stop();
    },
  };
}
