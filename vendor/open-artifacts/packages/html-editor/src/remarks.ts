// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 网页上的批注：线程、草稿、列表都是 editor-kit 的（和白板、文档同一套），这里管网页这一侧：每条指着哪一处、标记画在哪、
 * 说不说得准、带人过去。画出来在 RemarksView.tsx，标记画在框里。
 *
 * 线程的锚由模块跟着文件换；没发出去的草稿、还没说话时选着的几处没人替它们换，这里跟：文件一变就当场换成现在的。
 * 草稿认编号（`Draft.id`），一处认 `Place.id`，锚只说它现在在哪。
 */
import { createShelf, type Shelf } from '@openartifactsai/editor-kit/ask/react';
import { createComments, createRestorePoints, followHref, GONE_WORDS, localDrafts, MAYBE, saidNote, watchAgentStatus, type CommentsController, type Draft, type Place, type SaidNote } from '@openartifactsai/editor-kit';
import type { CommentThread, PageShown } from '@openartifactsai/runtime';
import { watched, type Desk, type Old, type Panels, type Picked, type Pointing, type Swept, type Watched } from './desk.ts';
import { ASKS, usefulOn } from './ask.ts';
import { createLooks } from './looks.ts';
import { arrivedAt, inView, wholeOf, type Mark, type Page, type Placed, type Rect, type Target } from './page.ts';
import { pageWide } from './panel.ts';
import { SKIN } from './skin.ts';
import { createSpot, type Spot } from './spot.ts';
import { useWatched } from './watch.ts';

export const NOTES = {
  drawn: '这是脚本画出来的，助手会照这几个字去找',
  unsure: MAYBE,
  gone: '原来那一处没了',
  goneWords: GONE_WORDS,
};
const NOT_WHOLE = '整个网页要单独说';
/** 一句话最多指几处。 */
const MOST = 12;
/** 滚过去的那一处离手机上升着的卡片至少这么远，像素。 */
const CLEAR = 8;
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
  /** 人自己关掉过眼睛：默认藏着的不算。 */
  shut(): boolean;
  /** 对选中的那一处、几处说一句；在那里写过一半的接着写。 */
  begin(): void;
  /** 带着选中的开始一处一处加减。 */
  gather(): void;
  /** 选中的还能不能再指别处。 */
  more(): boolean;
  /** 没说话时选着的几处（两处以上），正在加减时也是；没有是空的。 */
  chosen(): readonly string[];
  /** 收起开着的气泡、留话框；写着的字留着。没有可收的是 `false`。 */
  dismiss(): boolean;
  /** 另起一行说的话（{@link NOTES}）；几处的合起来说，全没了才说没了。 */
  notes(anchors: readonly string[]): string[];
  /** 开着的那一条卡片头下面「原来…」那一行，没有可说的是 `null`。说着几处的只说头一处。 */
  said(thread: CommentThread): SaidNote | null;
  /** 开着的那一条另起一行的话：{@link notes}，去掉「原来…」那一行已经说清的。 */
  cardNotes(thread: CommentThread): string[];
  /** 这条批注说着的几处。 */
  placesOf(thread: CommentThread): string[];
  lost(anchor: string): boolean;
  goto(anchor: string): Promise<boolean>;
  /** 说着的那一处滚到页面上 `y` 以上；滚不过去是 `false`。 */
  clear(y: number): Promise<boolean>;
  /** 网页滚到头了还差 `by`：整块往上挪这么多（负的往回挪）。放下、换了一处、没了，自己挪回去。`top` 是盖着的那张卡片的上沿。 */
  raise(by: number, top: number): void;
  /** 挪回去。 */
  lower(): void;
  /** 说着的那一处现在交给框里的手的是哪一处；整页的是 `null`。 */
  targetOf(text: string, thread: CommentThread): Target | null;
  /** 「请助手做」底边那张说着的是这一处：挪画面（{@link clear}、{@link raise}）照它。空串是没有了，挪过的挪回去。 */
  about(anchor: string): void;
  /** 这一处写了一半的话正在「请助手做」里开着：不算一颗草稿标记。`at` 现在开着哪一处，变了叫 `redraw`。 */
  holds(at: () => string | null, changed: (redraw: () => void) => () => void): void;
  /** 这几条不画标记：小条、紫框已经说着它。 */
  skips(bare: (thread: CommentThread) => boolean, changed: (redraw: () => void) => () => void): void;
  /** 挂在批注上的面板，小条问它。 */
  readonly shelf: Shelf;
  /** 去看第 `n` 版：助手做那件事之前。 */
  back(n: number): void;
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
const DRAFT = 'draft:'; // 草稿的标记叫什么：后面是它的编号
/** 带人过去：等画面换到现在的最多这么久；到了亮多久。毫秒。 */
const ARRIVE_MS = 8000;
const FLASH_MS = 1400;

const eyeKept = (): string | null => {
  try {
    return localStorage.getItem(SHOWN_KEY);
  } catch {
    return null;
  }
};
const isShown = (): boolean => eyeKept() === '1';

export function createRemarks({ scope, page, old, pointing, panels, caps, notify, covered }: RemarksHost): Remarks {
  const { tools } = page;
  const state = watched<RemarksState>({ hidden: !isShown(), marked: false, written: 0, agent: { available: false, name: '助手' } });
  const stops: (() => void)[] = [];

  /* ---- 每条指着哪 ---- */

  /** `at` 是描的、标的那一处；`aim` 多带着点在它哪里：太高的一块，带人过去要露出那一点。 */
  interface Found { sure: string; at: Target | null; aim: Target | null; label: string; was: ReturnType<typeof tools.was> }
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
      mine.set(anchor, (found = { sure, at: wholeOf(at), aim: at as Target | null, label: tools.label(text, anchor), was: tools.was(text, anchor) }));
    }
    return found;
  }
  /** 存下的批注的锚 → 跟到现在的。模块换好了会交来新的；那以前旧锚认不出的先照这里的画，不闪一下「没了」。 */
  const moved = new Map<string, string>();
  const nowOf = (anchor: string): string => moved.get(anchor) ?? anchor;
  const here = (anchor: string): ReturnType<typeof look> => look(page.file().text, nowOf(anchor));
  const isLost = (anchor: string): boolean => anchor !== '' && here(anchor).sure === 'gone';
  const isUnsure = (anchor: string): boolean => /^(?:likely|guess)$/.test(here(anchor).sure);
  /** 指着的几个字没了，装着它的元素可能还在。 */
  const isReworded = (anchor: string): boolean => {
    const one = anchor === '' ? null : here(anchor).was;
    return Boolean(one?.gone && one.line === undefined);
  };
  /** 卡片、留话框、「全部批注」那一行说的都出自这里：一处在不在只判这一遍。 */
  function notes(anchors: readonly string[]): string[] {
    const there = anchors.filter((anchor) => !isLost(anchor) && !isReworded(anchor));
    if (there.length === 0) return [anchors.every(isReworded) ? NOTES.goneWords : NOTES.gone];
    const some = (is: (anchor: string) => boolean): boolean => there.some((anchor) => anchor !== '' && is(anchor));
    return [...(some((anchor) => isDrawn(nowOf(anchor))) ? [NOTES.drawn] : []), ...(some(isUnsure) ? [NOTES.unsure] : [])];
  }
  const placesOf = (thread: CommentThread): string[] => comments.placesOf(thread).map((one) => one.anchor);
  function said(thread: CommentThread): SaidNote | null {
    const { anchor } = thread;
    const one = anchor === '' ? null : here(anchor).was;
    // 头一处没了、别处还在：那几行里写着「已经没了」，这里不说整条没了。
    if (!one || (isLost(anchor) && placesOf(thread).some((each) => !isLost(each)))) return null;
    // 说着几处的，卡片头写的是「说的是几处」，原话没在上面。
    const title = placesOf(thread).length > 1 ? '' : here(anchor).label;
    if (one.line === undefined) return saidNote({ said: () => one.words! }, anchor, one.gone ? null : '', { title, quoted: () => one.quoted });
    // 标题里已经引着它的字（或它本来没有字）：那一句没有别的可添。
    if (title.includes(one.quoted)) return null;
    const open = one.line.indexOf('「') + 1;
    return { before: one.line.slice(0, open), said: one.line.slice(open, -1), after: '」' };
  }
  function cardNotes(thread: CommentThread): string[] {
    const all = notes(placesOf(thread));
    // 「原来…」那一行说过字改掉了，下面不重说。
    return said(thread) ? all.filter((note) => note !== NOTES.goneWords) : all;
  }
  /** 完整的标记、卡片跟着的那一处：头一处；它没了、别处还在，是还在的第一处。 */
  const headOf = (anchors: readonly string[]): string => anchors.find((anchor) => !isLost(anchor)) ?? anchors[0]!;
  const isDrawn = (anchor: string): boolean => look(page.file().text, anchor).at?.trail !== undefined;

  const disk = localDrafts(scope);

  const shelf = createShelf(caps.proposals, (id) => panels.get().source?.open(id));
  const useful = usefulOn(page);
  /** 「请助手做」底边那张开着的是哪一处。 */
  let held: () => string | null = () => null;
  /** 小条、紫框替哪几条说着。 */
  let bare: (thread: CommentThread) => boolean = () => false;
  const restore = createRestorePoints({ comments: () => caps.comments, history: () => caps.history, useHistoryAvailable: () => caps.history !== null, preview: (n) => old.show(n), notify });

  /** 说一句时那一处什么样。几处的只问头一处。正写着的那句，锚已经是现在的；开着的那条要换成跟到的。 */
  const looks = createLooks(page);
  const askedAt = (anchor: string): string => (store.getState().open?.anchor === anchor ? anchor : nowOf(anchor));
  const comments: CommentsController<string> = createComments<string>({
    notify,
    // 改一句交过的话，重新认一遍词：眼下没用的照样不算。
    asks: (text, on, { anchor, others = [] }) => ASKS.asksIn(text, on, (id) => useful(id, [anchor, ...others].map(nowOf))),
    look: { ahead: (anchor) => looks.ahead(askedAt(anchor)), take: (anchor) => looks.take(askedAt(anchor)) },
    parse: (anchor) => anchor,
    serialize: (anchor) => anchor,
    marked: (spot) => JSON.stringify(spot.location),
    label: (anchor) => (anchor === '' ? WHOLE.whole : here(anchor).label),
    stateNote: () => null, // 说的话各占一行，见 useNotes
    useSaidNote: (thread) => {
      useWatched(state);
      return said(thread);
    },
    useNotes: (thread) => {
      useWatched(state);
      return cardNotes(thread);
    },
    useTitles: () => {
      useWatched(state);
      return (thread) => {
        if (thread.anchor === '') return thread.label;
        const { length } = thread.places ?? [];
        if (length === 0) return here(thread.anchor).label;
        return isLost(thread.anchor) ? thread.label : `${here(thread.anchor).label} 等 ${length + 1} 处`;
      };
    },
    wrapsTitle: (thread) => notes(placesOf(thread)).some((one) => one !== NOTES.drawn),
    // 打开一条：去这一条里还在的第一处。别的批注头一处和它一样，也只看这一条。
    reveal: (anchor, thread) => void goto(thread ? headOf(placesOf(thread)) : anchor),
    canComment: () => old.get().n === null,
    canSendToAgent: () => state.get().agent.available,
    agentName: () => state.get().agent.name,
    agentWakesIdle: () => state.get().agent.wakesIdle,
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
    draftStore: () => disk,
    many: {
      most: MOST,
      other: false,
      more: (places) => pointing.get().able && !places.some(isWhole),
      takes: (place) => !isWhole(place),
      gone: isLost,
      acts() {
        const { picked } = pointing.get();
        if (!picked) return [];
        const step = (id: string, label: string, by: 1 | -1) => ({ id, label, run: () => pointing.step(by) });
        return [...(picked.more ? [step('bigger', '大一圈', 1)] : []), ...(picked.up > 0 ? [step('smaller', '小一圈', -1)] : [])];
      },
    },
  });
  const { store } = comments;
  const picks = comments.picks!;
  type State = ReturnType<typeof store.getState>;
  function isWhole(anchor: string): boolean {
    // 底色上的一个点不是整个网页（`pointing.ts` 的 `isWhole` 也这么判）。
    return tools.wholePage(page.file().text, nowOf(anchor)) && !here(anchor).at?.empty;
  }

  /** 写着的、写了一半搁着的。整份的不指着哪一处。 */
  const begun = ({ drafts, open }: State): Draft<string>[] => [...drafts.filter((one) => one.id !== open?.id), ...(open ? [open] : [])].filter((one) => one.anchor !== '');
  /** 写了一半搁着的：正开着的那一处描着边，不用再标。 */
  const parked = (now: State): Draft<string>[] => begun(now).filter((one) => one.id !== now.open?.id);
  /** 说着哪几处，换了没有：打字不算。 */
  const spotsOf = (now: State): string => begun(now).map((one) => [one.id, ...one.places.map(({ id, anchor }) => id + anchor)].join()).join('\n');

  /** 没发出去的、选着的，都换成现在的位置。存到这台设备上的跟着换：换走再回来，没有谁再跟一遍。 */
  function follow(before: string, text: string): void {
    const on = (anchor: string): string => (anchor === '' ? anchor : tools.follow(anchor, before, text));
    const all = <P extends Place<string>>(places: readonly P[]): readonly P[] => {
      const next = places.map((one) => ({ ...one, anchor: on(one.anchor) }));
      return next.some((one, n) => one.anchor !== places[n]!.anchor) ? next : places;
    };
    if (raised) raised = on(raised);
    const { drafts, open, chosen } = store.getState();
    const now = new Map([...drafts, ...(open ? [open] : [])].map((one) => {
      const places = all(one.places);
      if (places === one.places) return [one.id, one];
      const [anchor, ...others] = places.map((each) => each.anchor);
      return [one.id, { ...one, places, anchor: anchor!, ...(others.length > 0 ? { others } : {}) }];
    }));
    const next = open && now.get(open.id)!;
    if (next !== open || drafts.some((one) => now.get(one.id) !== one)) store.setState({ drafts: drafts.map((one) => now.get(one.id)!), open: next, draft: next && next.anchor });
    const still = all(chosen);
    if (still !== chosen) store.setState({ chosen: still });
  }

  stops.push(page.on('file', ({ text, before }) => {
    follow(before, text);
    for (const thread of store.getState().threads) for (const anchor of placesOf(thread)) {
      if (anchor === '') continue; // 先照模块要换成的画，不先画到隔壁
      const next = tools.kept(nowOf(anchor), before, text, anchor);
      if (next !== nowOf(anchor)) moved.set(anchor, next);
    }
    picks.check();
    if (!store.getState().adding) alone();
    state.set({ written: state.get().written + 1 });
    settle();
  }));

  /* ---- 手上的那一处 ---- */

  const spot = createSpot(page);
  const CHOSEN = 'chosen';
  /** 手上的是谁，说着哪几处：写着的那句、开着的那条、还没说话时选着的几处。只选中一处的归 `pointing`。 */
  function hand(): { of: string; places: readonly Place<string>[] } | null {
    const { open, active, threads, adding, chosen } = store.getState();
    if (open) return open.anchor === '' ? null : { of: DRAFT + open.id, places: open.places };
    if (adding || chosen.length > 1) return { of: CHOSEN, places: chosen };
    const thread = threads.find((one) => one.id === active && one.anchor !== '');
    return thread ? { of: thread.id, places: comments.placesOf(thread) } : null;
  }

  /** 各处现在在哪（几处的才量），按 `Place.id`。 */
  let seen: ReadonlyMap<string, Placed | null> = new Map();
  /** 刚加上的那一处；框了一片的，是离松手最近的。 */
  let latest: string | null = null;
  /** 卡片、选中条贴着哪一处。卡片的决定了就不换，到它收起为止；选中条的跟着看得见的换。 */
  let near: { of: string; id: string } | null = null;
  /** 正带人去的那一处：到了才开的那条，卡片贴着它。 */
  let wanted: string | null = null;
  /** 看得见的里最后加上的那一处；都看不见就是最后加上的。 */
  function nearest(all: readonly Place<string>[]): string {
    const there = all.filter((one) => !isLost(one.anchor));
    const places = there.length > 0 ? there : all;
    const last = places.find((one) => one.id === latest);
    const order = last ? [...places.filter((one) => one !== last), last] : places;
    return (order.findLast((one) => inView(page, seen.get(one.id))) ?? order.at(-1)!).id;
  }
  const answers = (): boolean => page.state().running || page.state().how === 'starting';
  function choose(): void {
    const on = hand();
    if (!on || on.places.length < 2) return void (near = on && on.places[0] ? { of: on.of, id: on.places[0].id } : null);
    const held = near?.of === on.of ? on.places.find((one) => one.id === near!.id) : undefined;
    if (held && on.of !== CHOSEN && !isLost(held.anchor)) return;
    const { open, active } = store.getState();
    // 没了的不用等；别的要等框里都答过。没有框在跑就没人答。
    const to = on.of === CHOSEN ? undefined : on.places.find((one) => one.anchor === wanted);
    if (to) return void (near = { of: on.of, id: to.id });
    // 留下了的，贴着的那处没了：去还在的第一处，和完整的标记同一处。
    const head = held && !open && on.of === active ? headOf(on.places.map((one) => one.anchor)) : null;
    if (head !== null) return void (near = { of: on.of, id: on.places.find((one) => one.anchor === head)!.id });
    const known = on.places.every((one) => seen.has(one.id) || isLost(one.anchor));
    if (known || !answers()) near = { of: on.of, id: nearest(on.places) };
    else if (!held) near = null;
  }
  const measuring = page.places('several', {
    places({ text }) {
      const on = hand();
      return !on || on.places.length < 2 || old.get().n !== null ? [] : on.places.flatMap(({ id, anchor }) => {
        const { sure, at } = look(text, nowOf(anchor));
        return at && sure !== 'gone' ? [{ id, at }] : [];
      });
    },
    moved(all) {
      seen = all;
      const was = near;
      choose();
      if (near?.id === was?.id && near?.of === was?.of) return;
      hold();
      rings.again();
    },
  });

  function hold(): void {
    if (old.get().n !== null || store.getState().adding) return spot.hold(null); // 加减时每处一圈都归 `rings` 画
    const on = hand();
    const { picked } = pointing.get();
    if (!on) return spot.hold(picked && { id: `picked:${picked.id}`, anchor: picked.anchor, ...(picked.box ? { box: picked.box } : {}) });
    const place = near?.of === on.of ? on.places.find((one) => one.id === near!.id) : undefined;
    if (!place) return spot.hold(null);
    if (starting && store.getState().open) begunOn = { of: on.of, box: starting };
    spot.hold({ id: on.of, place: place.id, anchor: nowOf(place.anchor), ...(begunOn?.of === on.of && place === on.places[0] ? { box: begunOn.box } : {}) });
  }
  /** 从选中的几个字起的笔：留话框照样贴着那几个字。`starting`：正要起笔。 */
  let begunOn: { of: string; box: Rect } | null = null;
  let starting: Rect | null = null;

  /* ---- 标记 ---- */

  /** 这一条角上有没有气泡可画：管整个网页的面板那一条没有（`pageWide`）。 */
  const bubbled = (thread: { id: string; anchor: string }, text: string): boolean => thread.anchor !== '' && !pageWide(store.getState().panels, tools, text, thread);
  const visible = (): boolean => old.get().n === null && (!state.get().hidden || pointing.get().on || store.getState().listOpen);
  /** 小点是哪一条的。 */
  let spares = new Map<string, string>();
  function draw({ text }: { text: string }): Mark[] {
    spares = new Map();
    if (!visible()) return [];
    const { threads, active, showResolved, adding } = store.getState();
    const marks: Mark[] = [];
    const put = (id: string, anchor: string, words: string, tones: (string | false)[]): void => {
      const { sure, at } = look(text, anchor);
      if (at && sure !== 'gone') marks.push({ id, at, look: 'mark', text: words, tone: [...tones, sure !== 'exact' && 'unsure', adding && 'aside'].filter(Boolean).join(' ') });
    };
    /** 说着几处的，别的几处各一个同色的小点。 */
    const rest = (id: string, places: readonly Place<string>[], tones: (string | false)[]): void => {
      const head = headOf(places.map((one) => one.anchor));
      for (const one of places) {
        if (one.anchor === head) continue;
        spares.set(one.id, id);
        put(one.id, nowOf(one.anchor), '', ['spare', ...tones]);
      }
    };
    for (const thread of threads) {
      if (!bubbled(thread, text) || thread.messages.length === 0 || (thread.status !== 'open' && !showResolved && thread.id !== active) || bare(thread)) continue;
      const agent = thread.messages[0]!.author.kind === 'agent';
      // 助手问的还没人答：和文档、白板一样画问号。
      const asking = thread.status === 'open' && thread.mark?.choices !== undefined && !thread.messages.some((one) => one.author.kind === 'person');
      const tones = [agent ? 'agent' : 'person', thread.id === active && 'open', thread.status !== 'open' && 'resolved'];
      put(thread.id, nowOf(headOf(placesOf(thread))), agent ? '' : '我', [...tones, asking && 'ask']);
      if (thread.places) rest(thread.id, comments.placesOf(thread), tones);
    }
    const holding = held();
    for (const one of parked(store.getState())) {
      if (holding !== null && tools.same(text, nowOf(one.anchor), holding)) continue;
      put(DRAFT + one.id, headOf(one.places.map((each) => each.anchor)), '', ['draft']);
      rest(DRAFT + one.id, one.places, ['draft']);
    }
    return marks;
  }
  const marking = page.marks('talk', {
    draw,
    // 点开着那一条自己的标记、小点，不能先当成点旁边收了卡片：收不收、挪不挪看 `press`。
    keeps(name) {
      const { active, adding } = store.getState();
      return !adding && (spares.get(name) ?? name) === active;
    },
    press(name) {
      const id = spares.get(name) ?? name;
      const { active, setActive, openDraft, adding } = store.getState();
      if (adding) return; // 正在一处一处加减，点到标记不算
      // 点的是哪一处，卡片就开在哪一处。
      const { threads, drafts } = store.getState();
      const thread = threads.find((one) => one.id === id);
      const places = thread ? comments.placesOf(thread) : drafts.find((one) => DRAFT + one.id === id)?.places ?? [];
      const head = headOf(places.map((one) => one.anchor));
      const place = places.find((one) => one.id === name) ?? places.find((one) => one.anchor === head);
      if (place && active !== id) near = { of: id, id: place.id };
      if (id.startsWith(DRAFT)) openDraft(id.slice(DRAFT.length));
      // 开着的这一条，点了它别的一处：卡片挪过去。点贴着的那一处、只说着一处的，才是收起。
      else if (active === id && place && places.length > 1 && near?.of === id && near.id !== place.id) {
        near = { of: id, id: place.id };
        settle();
      } else setActive(active === id ? null : id);
    },
  });
  page.skin('talk', SKIN);
  /** 只选中一处的，在框里叫什么。带着是第几次指的：换了一处，旧的那一圈就认不到新的头上。 */
  const soleId = ({ root }: Picked): string => `one-${root}`;
  /**
   * 几处的各描一圈；卡片、选中条贴着的那一处归 spot.ts 画。加减时右上角打勾，刚加上的粗一点：`大一圈` 管的是它。
   * 没在加减时，按着 ⇧ 点进选着的一处里面也是去掉：贴着条的那一处、只选中一处的也交给框里认，只是不画（`near`）。
   * 只选中一处的（`only`），从它的字上拖是选字，别的都是框选：框里不另记一份，只听这里的。
   */
  const rings = page.marks('picks', {
    draw({ text }) {
      const on = hand();
      const { adding } = store.getState();
      const { picked } = pointing.get();
      const places = on?.places ?? (picked ? [{ id: soleId(picked), anchor: picked.anchor }] : []);
      if (old.get().n !== null) return [];
      return places.flatMap(({ id, anchor }): Mark[] => {
        const held = !on || on.of === CHOSEN;
        const tucked = !on || id === near?.id; // 归 spot.ts 画
        if (!adding && !held && (tucked || places.length < 2)) return [];
        const { sure, at } = look(text, nowOf(anchor));
        const tone = adding ? `multi${id === fresh?.id ? ' fresh' : ''}` : held ? `held${tucked ? ' near' : ''}${on ? '' : ' only'}` : 'pick';
        return at && sure !== 'gone' ? [{ id, at, look: 'ring', tone }] : [];
      });
    },
  });
  // 点到了画着的一圈里面：那一处还在手上，就是去掉它。圈撤得晚一拍，在不在手上只问这里。
  pointing.onto((id) => {
    const { picked } = pointing.get();
    if (!hand() && picked && id === soleId(picked)) {
      pointing.drop();
      return true;
    }
    if (!picks.places().some((each) => each.id === id)) return false;
    const dropped = picks.drop(id) === 'dropped';
    if (!store.getState().adding) alone();
    else if (dropped && fresh?.id === id) {
      fresh = null;
      pointing.drop();
    }
    return true;
  });
  /** 加减时刚加上、还能走圈的那一处：`root` 是 `pointing` 那边的，`id` 是列里的。 */
  let fresh: { root: number; id: string } | null = null;

  /** 有什么变了：手上那一处、标记、眼睛都再看一遍。 */
  function settle(): void {
    const on = raised && talking();
    if (raised && !(on && tools.same(page.file().text, nowOf(on), nowOf(raised)))) lower(); // 刚写的那句存下了，还是这一处
    choose();
    hold();
    measuring.again();
    rings.again();
    const now = store.getState();
    const { text } = page.file();
    state.set({ marked: now.threads.some((one) => one.status === 'open' && one.messages.length > 0 && bubbled(one, text)) || parked(now).length > 0 });
    marking.again();
  }
  stops.push(store.subscribe((now, before) => {
    // 打字只改草稿里的字，不用重画。
    const drafts = now.open?.id !== before.open?.id || ((now.drafts !== before.drafts || now.open !== before.open) && spotsOf(now) !== spotsOf(before));
    if (now.threads !== before.threads) {
      const used = new Set(now.threads.flatMap(placesOf));
      for (const anchor of [...moved.keys()]) if (!used.has(anchor)) moved.delete(anchor);
    }
    const opened = now.open !== null && now.open.id !== before.open?.id;
    if (opened && before.chosen.length > 1) carry(before.chosen, now.open!);
    else if (before.open && !now.open && now.active !== null && now.active !== before.active) kept(before.open, now.threads.find((one) => one.id === now.active));
    else if (before.adding && !now.adding) near = null; // 卡片刚才收着，回来重新看贴着谁
    if (now.adding !== before.adding) lend(now.adding);
    // 开了一条、起了笔：手上选中的放下，同时只有一处。
    if ((now.active !== null && now.active !== before.active) || (opened && now.draft !== '')) {
      pointing.drop();
      if (!now.adding) release();
    }
    if (drafts || now.chosen !== before.chosen || now.adding !== before.adding || now.threads !== before.threads || now.active !== before.active || now.listOpen !== before.listOpen || now.showResolved !== before.showResolved || now.panels !== before.panels) settle();
  }));
  stops.push(old.subscribe(settle));
  /** 选着几处开了卡片：卡片贴着刚才选中条贴着的那一处。 */
  function carry(chosen: readonly Place<string>[], { id, places }: Draft<string>): void {
    const the = (one: string | undefined): string | undefined => {
      const anchor = chosen.find((each) => each.id === one)?.anchor;
      return places.find((each) => each.anchor === anchor)?.id;
    };
    const to = the(nearest(chosen));
    latest = the(latest ?? undefined) ?? null;
    if (to) near = { of: DRAFT + id, id: to };
  }
  /** 写着的那句留下了、卡片还开着：还贴着原来那一处。 */
  function kept({ id, places }: Draft<string>, thread: CommentThread | undefined): void {
    const was = near?.of === DRAFT + id && places.find((one) => one.id === near!.id);
    const to = was && thread && comments.placesOf(thread).find((one) => tools.same(page.file().text, nowOf(one.anchor), was.anchor));
    if (to) near = { of: thread!.id, id: to.id };
  }
  /** 为了加减才开的指，加减完关掉。 */
  let lent = false;
  function lend(adding: boolean): void {
    if (adding) {
      lower();
      lent = !pointing.get().on;
      if (lent) pointing.point(true);
      if (!pointing.get().on) return picks.cancel(); // 这会儿指不了
      return pointing.many(true);
    }
    fresh = null;
    pointing.many(false);
    if (lent) pointing.point(false);
    else pointing.drop();
    lent = false;
  }
  const release = (): void => {
    if (store.getState().chosen.length > 0) picks.pick([]);
  };
  /** 选着的只剩一处，就是平常选中一处的样子。 */
  function alone(): void {
    const { chosen } = store.getState();
    if (chosen.length !== 1) return;
    release();
    pointing.hold(chosen[0]!.anchor);
  }
  let was = pointing.get();
  stops.push(pointing.subscribe((now) => {
    const last = was;
    const started = now.on && !last.on;
    const picked = now.picked !== null && now.picked !== last.picked;
    const area = now.area && now.area !== last.area ? now.area : null;
    was = now;
    if (store.getState().adding) {
      if (!now.on) picks.cancel(); // 网页停了、收起了、看旧版本去了：从卡片进来的回到卡片
      else if (area) add(area);
      else if (picked && now.picked!.id !== last.picked?.id) turn(now.picked!, last.picked);
      return settle();
    }
    if (area) return sweep(area, last.picked?.anchor ?? null);
    if (!now.on || started || picked) release();
    if (started || picked) dismiss();
    settle();
  }));
  const lastPlace = (anchor: string): string | null => picks.places().find((one) => one.anchor === anchor)?.id ?? null;
  /** 加减时点了一样，或走了一圈。 */
  function turn(picked: Picked, before: Picked | null): void {
    if (fresh?.root === picked.root) {
      const place = picks.places().find((one) => one.id === fresh!.id);
      // 走到的这一圈已经在列里：再走一圈，不能按了没反应。
      if (place && picks.swap(place.id, picked.anchor) === 'same' && place.anchor !== picked.anchor && before) void pointing.step(picked.up > before.up ? 1 : -1);
      return;
    }
    const got = picks.toggle(picked.anchor);
    if (got === 'refused') notify({ title: NOT_WHOLE });
    latest = got === 'added' ? lastPlace(picked.anchor) : latest;
    fresh = got === 'added' && latest !== null ? { root: picked.root, id: latest } : null;
    if (!fresh) pointing.drop();
  }
  /** 加减时框了一片。 */
  function add({ anchors, last }: Swept): void {
    if (anchors.length === 0 || picks.add(anchors) !== 'added') return;
    latest = lastPlace(last);
    fresh = null;
    pointing.drop();
  }
  /** 平时框了一片、⇧ 点了一样：停在选中，不弹卡片。只剩一处就当是点了它。加不下的，手上照旧。 */
  function sweep({ anchors, last, how }: Swept, picked: string | null): void {
    const seeded = how !== 'new' && store.getState().chosen.length === 0 && picked !== null;
    if (seeded) picks.pick([picked]);
    const got = how === 'new' ? picks.pick(anchors) : how === 'add' ? picks.add(anchors) : picks.toggle(anchors[0]!);
    if (got === 'refused') notify({ title: NOT_WHOLE });
    if (got === 'full' || got === 'refused' || (got === 'same' && how !== 'new')) {
      if (seeded) release();
      return settle();
    }
    latest = lastPlace(last);
    dismiss(true);
    if (store.getState().chosen.length === 1) alone();
    else pointing.drop();
    settle();
  }

  /** `keeps`：选着的几处不放。 */
  function dismiss(keeps = false): boolean {
    const { draft, active, gone, chosen, setDraft, setActive, dismissGone } = store.getState();
    if (!keeps && draft === null && chosen.length > 0) release();
    else if (draft) setDraft(null); // 整份的那个框长在列表上，不在这里收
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
    wanted = anchor;
    try {
      return await go(anchor, mine);
    } finally {
      if (mine === trips) wanted = null;
    }
  }
  async function go(anchor: string, mine: number): Promise<boolean> {
    // 开着的卡片跟到要去的那一处。
    const on = hand();
    const place = on?.places.find((one) => one.anchor === anchor);
    if (place && on!.places.length > 1) {
      near = { of: on!.of, id: place.id };
      settle();
    }
    old.now();
    const shown = anchor === '' ? null : await arrived();
    if (!shown || mine !== trips) return false;
    const { aim } = look(shown.text, nowOf(anchor));
    const around = covered();
    // 手机上卡片从底下升着：露在它上面。
    if (card !== null && spot.get().about !== null) around.bottom = Math.max(around.bottom, page.box().bottom + page.lift() - card + CLEAR);
    if (!aim || !(await page.reveal(aim, around)) || mine !== trips) return false;
    flash(anchor);
    return true;
  }

  /* ---- 从底下升起的留话框盖住了它 ---- */

  /** 正在说的那一处；整份的、看旧版本的时候没有。 */
  const talking = (): string => {
    if (asked !== '') return asked;
    const on = old.get().n === null ? hand() : null;
    return (on && on.of !== CHOSEN && on.places.find((one) => near?.of === on.of && one.id === near.id)?.anchor) || '';
  };
  /** 「请助手做」说着的那一处：它不在手上那几样里（只选中着）。 */
  let asked = '';
  /** 为哪一处挪着。 */
  let raised = '';
  function clear(y: number): Promise<boolean> {
    const anchor = talking();
    const at = anchor && look(page.shown()?.text ?? page.file().text, nowOf(anchor)).aim;
    return at ? page.reveal(at, { top: covered().top, bottom: page.box().bottom + page.lift() - y }) : Promise.resolve(false);
  }
  /** 升着的卡片的上沿，页面坐标。 */
  let card: number | null = null;
  function raise(by: number, top: number): void {
    card = top;
    raised = talking();
    page.lift(raised ? page.lift() + by : 0);
  }
  function lower(): void {
    raised = '';
    page.lift(0);
  }
  stops.push(spot.subscribe(({ about, at }) => {
    if (about === null) card = null;
    if (at === null) lower();
  }));

  return {
    clear, raise, lower, comments, state, spot, notes, said, cardNotes, placesOf, dismiss, goto, shelf,
    back: (n) => void restore.go(n),
    targetOf(text, thread) {
      const anchor = headOf(placesOf(thread));
      if (anchor === '') return null;
      const { sure, at } = look(text, nowOf(anchor));
      return sure === 'gone' ? null : at;
    },
    about(anchor) {
      if (anchor === asked) return;
      asked = anchor;
      if (anchor !== '') return;
      card = null;
      lower();
    },
    holds(at, changed) {
      held = at;
      stops.push(changed(() => marking.again()));
    },
    skips(is, changed) {
      bare = is;
      stops.push(changed(() => marking.again()));
    },
    shut: () => eyeKept() === '0',
    hide(on) {
      try {
        localStorage.setItem(SHOWN_KEY, on ? '0' : '1');
      } catch {
        // 记不下就只管这一次。
      }
      state.set({ hidden: on });
      marking.again();
    },
    chosen: () => store.getState().chosen.map((one) => one.anchor),
    more() {
      const { picked } = pointing.get();
      return picks.many.more(picked ? [picked.anchor] : store.getState().chosen.map((one) => one.anchor));
    },
    gather() {
      const { picked } = pointing.get();
      if (picked) {
        if (picks.pick([picked.anchor]) !== 'added') return;
        latest = store.getState().chosen[0]!.id;
        fresh = { root: picked.root, id: latest };
      }
      picks.begin();
    },
    begin() {
      if (store.getState().chosen.length > 1) return void picks.say();
      const { picked } = pointing.get();
      if (!picked) return;
      begunOn = null;
      starting = picked.box ?? null;
      store.getState().setDraft(picked.anchor);
      starting = null;
    },
    lost: isLost,
    start() {
      const capability = caps.comments;
      void comments.start(capability && {
        ...capability,
        // 等那时的样子的时候文件可能变过：照这份草稿现在的位置交。
        create(input) {
          const { open, drafts } = store.getState();
          const own = [open, ...drafts].find((one) => one?.operation !== undefined && one.operation === input.operation);
          if (!own) return capability.create(input);
          return capability.create({ ...input, anchor: own.anchor, ...(own.others ? { places: own.others.map((anchor) => ({ anchor })) } : {}) });
        },
      });
      stops.push(watchAgentStatus(caps.agent, ({ available, name, wakesIdle }) => {
        state.set({ agent: { available, name, ...(wakesIdle === undefined ? {} : { wakesIdle }) } });
      }));
      settle(); // 上次写了一半的话
    },
    stop() {
      comments.stop();
      restore.reset();
      shelf.stop();
      flashing?.stop();
      spot.stop();
      marking.stop();
      rings.stop();
      measuring.stop();
      for (const stop of stops.splice(0)) stop();
    },
  };
}
