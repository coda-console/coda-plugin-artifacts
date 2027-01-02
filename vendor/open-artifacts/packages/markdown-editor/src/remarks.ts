// 已修改（Coda Artifacts）：新增文件。卡片上带「原来说的是」那一行。见 vendor/open-artifacts/CHANGES.md。
/**
 * 文档上的批注：线程、卡片、草稿、列表都是 editor-kit 的（和白板同一套），这里管的是正文这一侧：每条指着哪段字（tracker.ts）、
 * 标记在哪一行、开着的气泡贴着哪段、选中的字能不能新开一条。画出来在 RemarksView.tsx。
 *
 * 锚在编辑器里就是宿主给的一个字符串，空串是整份文档；里面有什么只有宿主的算法知道。
 * 一条能说着几处（`再指一处`）：每处在 tracker 里各有名字（槽），卡片贴着哪一处由 `choose` 定，定了就到卡片收起为止。
 */
import { toast } from '@openartifactsai/ui';
import { createComments, createRestorePoints, localDrafts, MAYBE, saidNote, watchAgentStatus, type CommentsController, type Draft, type Place, type RestorePoints } from '@openartifactsai/editor-kit';
import { touchLayout } from '@openartifactsai/editor-kit/chrome/facts';
import type { AgentCapability, CommentAsks, CommentsCapability, CommentThread, HistoryCapability, TextHunk, TextRange, TextTools } from '@openartifactsai/runtime';
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import { MARK, WORDS } from './choices.ts';
import type { Said } from './ask.ts';
import type { Borrow } from './borrow.ts';
import type { Box, Sheet } from './sheet.ts';
import { post } from './posting.ts';
import { createTracker, draftSlot, sameRange, threadSlots } from './tracker.ts';
import { remarkNote, remarkQuoted, remarkTitle } from './titles.ts';
import type { Panels } from './tuning.ts';

/** 窄于它，气泡贴底。 */
const NARROW = 600;
/** 气泡、正文边缘之间留的白（像素）。 */
const EDGE = 8;
/** 一句话最多指几处。 */
const MOST = 12;
/** 说着几处的，一处露出一半（太高的，露出这么高）就算在眼前（像素）。 */
const ENOUGH = 14;
/** 键盘一格一格选字，停住这么久才算选好（毫秒）。手指选的不等：底下那一颗拖着时也不收。 */
const REST_MS = 350;
/** 几处的小点往下让开多少：鼠标、手指。 */
const DOT = { fine: 16, coarse: 28 };
/** 「请助手做」说着的那一处，四成在眼前就不挪它；放得下的要整个露出来。 */
const SEEN = 0.4;
const HIDDEN_KEY = 'coda-artifacts-markdown-hide-marks';

/** 正文边上的一个标记。`id`：那一处的槽名。`of`：哪一条批注，或 `draft:` 加哪一份草稿的编号。`maybe`：在哪是猜的，画成空心的。`spare`：说着几处的，多出来的那几处，只画一个小点。 */
export interface Pin { id: string; of: string; top: number; maybe: boolean; spare: boolean }

/** 蓝勾（`.md-picked-check`）的中心离量到的那一点多少，连白边半径多大；`near`：手指在空处点偏了一点，多近还算点着它。 */
const CHECK = { x: 9, y: -5, r: 9, near: 22 };

/** 要画的都在这里。位置是像素，从编辑器左上角算；标记的从正文左上角算（跟着滚）。 */
export interface RemarksLayout {
  width: number;
  /** 没被键盘挡住的高度。 */
  height: number;
  /** 编辑器离窗口顶上多远。 */
  top: number;
  /** 标记挂在哪一层。 */
  rail: HTMLElement | null;
  pins: readonly Pin[];
  /** 正在一处一处加减时，每处右上角的勾（从正文左上角算）。 */
  checks: readonly { id: string; left: number; top: number }[];
  /** 「请助手做」说着的一节、一张表，各画一个框（从正文左上角算）。 */
  frames: readonly { left: number; top: number; width: number; height: number }[];
  /** 气泡贴着的那段字；`null`：没有这样一段（整份的、原文没了的）。 */
  quote: Box | null;
  /** `quote` 是列里的哪一处（{@link Place.id}）。 */
  place: string | null;
  /** 人不想看到标记。 */
  hidden: boolean;
  /** 面板那一半说正在看效果。 */
  aside: boolean;
  agent: { available: boolean; name: string; wakesIdle?: boolean };
}

export interface Remarks {
  readonly comments: CommentsController<string>;
  readonly layout: UseBoundStore<StoreApi<RemarksLayout>>;
  /** 画面量过几回（滚动、重排都算）：照屏幕上的位置画的跟着重摆。 */
  readonly measured: UseBoundStore<StoreApi<{ n: number }>>;
  /** 换了一种画法（编辑、预览）。 */
  show(sheet: Sheet): void;
  /** 正文改了这几处。 */
  moved(hunks: readonly TextHunk[], byPerson: boolean, before: () => string): void;
  /** 存下了、合进来了：正文可能正好是批注照的那一版了；自己跟丢了、模块却没说没了的也再认一次。 */
  saved(): void;
  /** 画面动了（重排、滚动、改大小）：下一帧重新量。 */
  measure(): void;
  /** 预览重画完了：标着的字跟着旧的那几块没了，重新标、重新量。 */
  redrawn(): void;
  /** 选区变了。 */
  selected(range: TextRange | null): void;
  /** 「请助手做」说着的换成这一处（`null`：卡片收了）：登记它、标出来、带到眼前。`framed`：画一个框，不给字垫底色。 */
  hold(said: Said | null, framed?: boolean): void;
  /** 底边那张卡片盖住正文多高（从正文底边往上，像素）；没盖着是 0。 */
  cover(height: number): void;
  /** 一处现在指着哪一段；没了是 `null`。 */
  rangeOf(anchor: string): TextRange | null;
  /** 有气泡开着，或正在写一条。 */
  busy(): boolean;
  /** 对选中的字说一句（那处写过一半的接着写）。没选字回答 `false`。 */
  begin(): boolean;
  /** 正在一处一处加减。 */
  adding(): boolean;
  /** 带着选中的字开始一处一处加减。 */
  gather(range: TextRange): void;
  /** 拖着选好了一段：没有的加上，一模一样的已经在了就去掉。 */
  pickMore(range: TextRange): void;
  /** 点了一下：在选着的上面就去掉，不然加上这一整样（一段、一格、一张图）。 */
  pointAt(x: number, y: number, touch: boolean): void;
  /** 点下去会怎样；不在正文上是 `null`。 */
  sign(x: number, y: number): 'plus' | 'minus' | null;
  /** 选着这几个字，不是鼠标拖的（没有是 `null`）：底下那一条多一颗 `加上`，已经在了的是 `去掉`。 */
  offer(range: TextRange | null): void;
  /** 按在正文上了，回答这一刻手上选着字没有：选着的，这一下只是放下它。蓝的已经没了的，按下就算不要了。 */
  putDown(): boolean;
  /** 底下那一条中间的几颗变了就叫一声。回答不再听的函数。 */
  onActs(draw: () => void): () => void;
  /** 点了标记：卡片就开在这一处。 */
  press(pin: Pick<Pin, 'id' | 'of'>): void;
  /** 收起开着的气泡；写着的字留着，下次在同一处接着写。回答收了没有。 */
  dismiss(): boolean;
  /** 卡片画出来多高（贴底时正文要让出这么多）。 */
  sized(height: number): void;
  /** 人在气泡里打字：键盘上来了。 */
  typing(on: boolean): void;
  hide(on: boolean): void;
  setAside(on: boolean): void;
  /** 这条批注的原文没了。 */
  detached(thread: CommentThread): boolean;
  /** 列表里标题后面加的那一句：原文没了，或者在哪是猜的。 */
  note(thread: CommentThread): string | null;
  /** 写着的有一处是猜的。 */
  maybe(draft: Draft<string>): boolean;
  /** 写了一半的那处在正文里找不着了（正文上没有它的标记，要从列表里接着写）。 */
  lost(anchor: string): boolean;
  stop(): void;
}

export interface RemarksHost {
  /** 人点了批注里的链接。 */
  openLink(href: string): void;
  /** 哪一份文档：写了一半的话按它记着。 */
  scope: string;
  page: HTMLElement;
  tools: TextTools;
  text(): string;
  /** 正文里的一段。要这几个字时用它：`text()` 是把整篇拼成一个字符串，大文档上每个标记各拼一遍，打字就卡了。 */
  slice(from: number, to: number): string;
  /** 字已经改了，预览还没重画：照旧画面量新位置会量到别处去，等画完。 */
  behind(): boolean;
  /** 模块收下了编辑器里这份字（不等写回磁盘）；等不到回答 `false`。 */
  settled(): Promise<boolean>;
  /** 正文是文件的第几版；有没存的、没合进来的，或不知道，是 `null`。 */
  version(): number | null;
  comments: CommentsCapability;
  agent: AgentCapability | null;
  history(): HistoryCapability | null;
  useHistoryAvailable(): boolean;
  /** 去看这一版。 */
  preview(n: number): Promise<void> | void;
  panels(): Panels;
  /** 把正文带到眼前、收起时回去的那笔账（和「调整」共用）。 */
  borrow: Borrow;
  /** 放下选蓝的字：进了选着的那一列，颜色由那一列画。 */
  letGo(): void;
  /** 改一句交过的话，重新认一遍词。没有「请助手做」的不给。 */
  asks?(text: string, on: string, said: Said): CommentAsks;
}

const stored = (): boolean => {
  try {
    return localStorage.getItem(HIDDEN_KEY) === '1';
  } catch {
    return false;
  }
};
const same = (a: Box | null, b: Box | null): boolean => a === b || Boolean(a && b && a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom);

export function createRemarks({ scope, page, tools, text, slice, behind, settled, version, comments: capability, agent, history, useHistoryAvailable, preview, panels, borrow, letGo, openLink, asks }: RemarksHost): Remarks {
  const layout = create<RemarksLayout>()(() => ({ width: 0, height: 0, top: 0, rail: null, pins: [], checks: [], frames: [], quote: null, place: null, hidden: stored(), aside: false, agent: { available: false, name: '助手' } }));
  const measured = create<{ n: number }>()(() => ({ n: 0 }));
  const coarse = window.matchMedia('(pointer: coarse)');
  const stops: (() => void)[] = [];

  /** 正文或指着的字变过几回：卡片上那一行要重算。 */
  const written = create<{ n: number }>()(() => ({ n: 0 }));
  const bump = (): void => {
    rewritten.clear();
    written.setState(({ n }) => ({ n: n + 1 }));
  };
  /** 这一处现在指着的字；没了回答 `null`。头一处的名字就是批注的编号。 */
  const wordsNow = (slot: string): string | null => {
    const range = tracker.at(slot);
    return range ? slice(range.from, range.to) : null;
  };
  /** 眼前这几条、几份草稿、选着的，各处的锚叫什么槽。 */
  let slots: ReadonlyMap<string, string> = new Map();
  const slotOf = (anchor: string): string => slots.get(anchor) ?? draftSlot(anchor);
  /** 存草稿时各处的锚按现在的字写成什么：每打一个字都要存一遍草稿，正文没变就不重算。 */
  const rewritten = new Map<string, string>();
  /** 标题里「 等 N 处」前面那一截：说的是头一处。 */
  const headLabel = ({ label }: CommentThread): string => label.replace(/ 等 \d+ 处$/, '');
  const guessed = (thread: CommentThread): boolean => threadSlots(thread).some(tracker.guessed);
  const detached = (thread: CommentThread): boolean => thread.anchor !== '' && threadSlots(thread).every((one) => tracker.at(one) === null);
  const tracker = createTracker(tools);
  const restore: RestorePoints = createRestorePoints({ comments: () => capability, history, useHistoryAvailable, preview, notify: (message) => toast.add(message) });
  const comments: CommentsController<string> = createComments<string>({
    notify: (message) => message.description !== WORDS.dropped && toast.add(message),
    openLink,
    parse: (anchor) => anchor,
    serialize: (anchor) => anchor,
    marked: (spot) => JSON.stringify(spot.location['text']),
    label(anchor) {
      if (anchor === '') return WORDS.whole;
      const slot = slotOf(anchor);
      return remarkQuoted((tracker.guessed(slot) ? null : wordsNow(slot)) ?? tools.quote(anchor));
    },
    stateNote: () => null, // 原话没了没有，卡片头下面那一行说，见 useSaidNote
    useSaidNote: (thread) => {
      written((state) => state.n);
      const now = wordsNow(thread.id);
      // 说着几处的，头一处没了、别处还在，那一行里写着；这里不说整条没了。
      if (thread.anchor === '' || (now === null && !detached(thread))) return null;
      return saidNote(tools, thread.anchor, now, { title: headLabel(thread), quoted: remarkQuoted });
    },
    useNotes: (thread) => {
      written((state) => state.n);
      return guessed(thread) ? [MAYBE] : [];
    },
    // 和网页一样：说了可能是这一处，标题多给一行，看得全现在指着的是哪几个字。
    wrapsTitle: guessed,
    useTitles: () => {
      written((state) => state.n);
      return (thread) => remarkTitle(thread, thread.anchor === '' ? null : wordsNow(thread.id));
    },
    canComment: () => true,
    canSendToAgent: () => layout.getState().agent.available,
    agentName: () => layout.getState().agent.name,
    agentWakesIdle: () => layout.getState().agent.wakesIdle,
    useThreadItems: (thread) => restore.useItems(thread, () => comments.store.getState().setActive(null)),
    // 有面板的批注：图钉直接打开面板。
    usePinPanel: (thread) => panels().usePinPanel?.(thread) ?? null,
    ...(asks ? { asks } : {}),
    openPanel: (id) => panels().openPanel?.(id),
    noun: '文档',
    wholeArtifact: () => '',
    // 同一段字又选了一次，锚可能是另一个字符串：按指着哪几个字认。
    same(a, b) {
      const [x, y] = [a, b].map(spanOf);
      return Boolean(x && y && x.from === y.from && x.to === y.to);
    },
    draftStore: () => localDrafts(scope),
    reveal(anchor, thread) {
      const on = hand();
      const place = on?.places.find((one) => one.anchor === anchor);
      // 开着的卡片里点了一行：过去。带着 `thread` 是要打开一条，等它开了再去；开着的那一条说着同一处也一样。
      if (!thread && on && place && isOpen() && on.places.length > 1) {
        near = { of: on.of, id: place.id, still: false };
        choose(); // 它在哪一段也记下：接着把话发出去，还贴着它
        light();
        return bring(true);
      }
      wanted = anchor;
      queueMicrotask(() => { wanted = null; });
    },
    many: {
      most: MOST,
      other: false,
      more: (places) => !places.includes(''),
      takes: (place) => place !== '',
      now(anchor, keeping) {
        if (anchor === '') return anchor;
        if (!keeping) return tracker.anchorOf(slotOf(anchor), text()) ?? anchor;
        let next = rewritten.get(anchor);
        if (next === undefined) rewritten.set(anchor, (next = tracker.keptOf(slotOf(anchor), text()) ?? anchor));
        return next;
      },
      gone: (anchor) => slots.has(anchor) && tracker.at(slotOf(anchor)) === null,
      acts() {
        if (!taken?.ready) return [];
        const own = ownOf();
        // 点的时候再认一次：一边拖着，那段是不是已经在列里会变。
        return [{ id: 'add-words', label: own ? '去掉' : '加上', run: () => { const id = ownOf(); settle(id === undefined ? undefined : () => picks.drop(id)); } }];
      },
      settle: () => settle(),
    },
  });
  const { store } = comments;
  const picks = comments.picks!;
  type State = ReturnType<typeof store.getState>;
  /** 写着的、写了一半搁着的，写着的在前。整份的不指着哪一处。 */
  const begun = ({ drafts, open }: State): Draft<string>[] => [...(open ? [open] : []), ...drafts.filter((one) => one.id !== open?.id)].filter((one) => one.anchor !== '');
  /** 没发出去的、选着的说着哪几处：换了没有照它比，打字不算。 */
  const spotsOf = (state: State): string => [...begun(state), { id: '', places: state.chosen }].map(({ id, places }) => [id, ...places.map((one) => one.id + one.anchor)].join()).join('\n');
  function spanOf(anchor: string): TextRange | null {
    if (anchor === '') return null;
    const kept = tracker.at(slotOf(anchor));
    if (kept) return kept;
    const found = tools.locate(text(), anchor);
    return found?.sure ? { from: found.from, to: found.to } : null;
  }

  let sheet: Sheet | null = null;
  let stopped = false;
  /** 贴底的卡片有多高；人是不是在里面打字；键盘没上来时有多高。 */
  let card = 0;
  let typing = false;
  let choosing: TextRange | null = null;
  /**
   * 正加减时选着、还没加上的那段，跟着正文挪。`ready`：底下出了那一颗。
   * `kept`：正文动了，预览整篇换掉，选区是浏览器自己收走的，不算不要。
   */
  let taken: { range: TextRange; ready: boolean; kept: boolean } | null = null;
  let drawPicking = (): void => {};
  let resting: ReturnType<typeof setTimeout> | undefined;

  const draftName = (draft: Pick<Draft<string>, 'id'>): string => `draft:${draft.id}`;
  const idOf = ({ open, active }: State): string | null => (open ? draftName(open) : active);
  const openId = (): string | null => idOf(store.getState());
  const isOpen = (): boolean => openId() !== null && store.getState().draft !== '';
  const docked = (): boolean => layout.getState().width < NARROW;

  /** 批注的位置照的就是眼前这份正文。 */
  const inStep = (): boolean => { const at = version(); return at !== null && at === capability.placedAt?.(); };
  /** 「请助手做」说着的那一处。整份的锚是空的。 */
  let held: { said: Said; framed: boolean } | null = null;
  const heldAnchors = (): string[] => (held && held.said.anchor !== '' ? [held.said.anchor, ...(held.said.others ?? [])] : []);
  const heldRanges = (): TextRange[] => heldAnchors().flatMap((one) => tracker.at(slotOf(one)) ?? []);
  const hold = (): void => {
    const state = store.getState();
    const said = state.threads.filter((one) => one.anchor !== '').flatMap((one) => {
      const names = threadSlots(one);
      return [one.anchor, ...(one.places ?? []).map((each) => each.anchor)].map((anchor, n) => ({ id: names[n]!, anchor }));
    });
    const mine = [...new Set([...begun(state).flatMap((one) => one.places), ...state.chosen].map((one) => one.anchor).concat(heldAnchors()))].map((anchor) => ({ id: draftSlot(anchor), anchor, fixed: true as const }));
    slots = new Map([...said, ...mine].map(({ id, anchor }) => [anchor, id]));
    rewritten.clear();
    tracker.hold([...said, ...mine], text(), inStep());
  };

  /* ---- 手上的是谁，卡片贴着它的哪一处 ---- */

  interface Spot extends Place<string> { slot: string }
  /** 手上的是谁，说着哪几处：写着的那句、正选着的几处、开着的那条。 */
  function hand(): { of: string; places: readonly Spot[] } | null {
    const { open, active, threads, adding, chosen } = store.getState();
    const mine = (places: readonly Place<string>[]): Spot[] => places.map((one) => ({ ...one, slot: draftSlot(one.anchor) }));
    if (open) return open.anchor === '' ? null : { of: draftName(open), places: mine(open.places) };
    if (adding) return { of: 'chosen', places: mine(chosen) };
    const thread = threads.find((one) => one.id === active && one.anchor !== '');
    if (!thread) return null;
    const names = threadSlots(thread);
    return { of: thread.id, places: comments.placesOf(thread).map((one, n) => ({ ...one, slot: names[n]! })) };
  }
  /** 卡片贴着哪一处。`still`：原来那一处没了才换过来的，不为它滚。 */
  let near: { of: string; id: string; still: boolean } | null = null;
  /** 它在哪一段：刚写的那句记下以后，换了编号还贴着原处。 */
  let nearAt: TextRange | null = null;
  /** 正从列表打开的那一条的头一处。 */
  let wanted: string | null = null;
  const nearSpot = (): Spot | null => {
    const on = hand();
    return on && near?.of === on.of ? on.places.find((one) => one.id === near!.id) ?? null : null;
  };
  /** 眼前看得见的里头最后加上的那处；都看不见，就是最后加上的那处。 */
  function nearest(all: readonly Spot[]): Spot {
    const there = all.filter((one) => tracker.at(one.slot) !== null);
    const places = there.length > 0 ? there : all;
    return places.findLast((one) => {
      const range = tracker.at(one.slot);
      const box = range && sheet?.box(range);
      return Boolean(box && inSight(box));
    }) ?? places.at(-1)!;
  }
  /** 这一块在不在眼前：外框、键盘盖住的不算。`under`：底下还盖着这么高的卡片。 */
  function inSight(box: Box, under = 0): boolean {
    const area = page.getBoundingClientRect();
    const covered = getComputedStyle(page);
    const by = (edge: string): number => parseFloat(covered.getPropertyValue(`--ca-covered-${edge}`)) || 0;
    const seen = window.visualViewport ? window.visualViewport.offsetTop + window.visualViewport.height : window.innerHeight;
    const [top, bottom] = [area.top + by('top'), Math.min(area.bottom - by('bottom'), seen, area.top + layout.getState().height - under)];
    return Math.min(box.bottom, bottom) - Math.max(box.top, top) >= Math.min((box.bottom - box.top) / 2, ENOUGH);
  }
  /** 还在的第一处：完整的标记画在它那里。 */
  const headOf = (names: readonly string[]): string | undefined => names.find((one) => tracker.at(one) !== null);
  /** 决定了就记着，到卡片收起为止：打字、去掉别的一行、换看法、话留下了都不换；它自己没了才重挑，留下了的去还在的第一处，还写着的看眼前。 */
  function choose(): void {
    const on = hand();
    if (!on || store.getState().adding || on.places.length === 0) {
      near = nearAt = null;
      return;
    }
    const was = near?.of === on.of ? on.places.find((one) => one.id === near!.id) : undefined;
    const lost = (one: Spot): boolean => tracker.at(one.slot) === null;
    if (!was || (lost(was) && !on.places.every(lost))) {
      if (behind()) return; // 挑的时候要看哪处在眼前
      const next = near && near.of !== on.of && nearAt ? on.places.find((one) => sameRange(nearAt!, tracker.at(one.slot))) : undefined;
      const asked = wanted === null ? undefined : on.places.find((one) => one.anchor === wanted && !lost(one)) ?? on.places.find((one) => !lost(one));
      const head = was && !store.getState().open ? headOf(on.places.map((one) => one.slot)) : undefined;
      near = { of: on.of, id: (asked ?? next ?? on.places.find((one) => one.slot === head) ?? (on.places.length > 1 ? nearest(on.places) : on.places[0]!)).id, still: near?.of === on.of };
    }
    const spot = nearSpot();
    nearAt = spot && tracker.at(spot.slot);
  }

  /* ---- 一处一处加减 ---- */

  /** 选着的那段已经在列里的是哪一处；不在、没选是 `undefined`。 */
  const ownOf = (): string | undefined => (taken?.ready ? picks.places().find((one) => sameRange(taken!.range, spanOf(one.anchor)))?.id : undefined);
  /** 选着的换成这段（没有是 `null`）。手指选的当场就有那一颗；键盘选的从头等它停住。 */
  function take(range: TextRange | null): void {
    if (range && sameRange(range, taken && taken.range)) return void (taken!.kept = false);
    clearTimeout(resting);
    const touch = touchLayout();
    const [shown, own] = [taken?.ready === true, ownOf()];
    taken = range && { range, ready: touch, kept: false };
    if (shown !== (taken?.ready === true) || own !== ownOf()) drawPicking();
    if (range && !touch) resting = setTimeout(() => {
      if (!taken) return;
      taken.ready = true;
      drawPicking();
    }, REST_MS);
  }
  /** 手指选着的那段办了：不说怎么办就是加上，已经在了的不动。 */
  function settle(act = (range: TextRange): unknown => picks.add([tools.anchor(text(), range)])): void {
    if (!taken || !store.getState().adding) return;
    const { range } = taken;
    take(null);
    act(range);
    letGo();
    drawPicking();
  }
  /** 离这一点最近、`within` 以内的蓝勾是哪一处的。 */
  const checkAt = (x: number, y: number, within: number): Place<string> | undefined => {
    const { rail, checks } = layout.getState();
    if (!rail || checks.length === 0) return undefined;
    const from = rail.getBoundingClientRect();
    const [near] = checks.map((one) => ({ id: one.id, far: Math.hypot(from.left + one.left + CHECK.x - x, from.top + one.top + CHECK.y - y) })).sort((a, b) => a.far - b.far);
    return near!.far <= within ? picks.places().find((one) => one.id === near!.id) : undefined;
  };
  /**
   * 屏幕上这一点在已经指着的哪一处上，点下去、指针旁边的加减号都问它。先认画着的蓝勾；再认字：几处叠着的是最里头（最短）那一处，
   * 一样长的后加上的在前；手指点在空处才把勾放宽。
   */
  const chosenAt = (x: number, y: number, touch = false): Place<string> | undefined => {
    const checked = checkAt(x, y, CHECK.r);
    if (checked) return checked;
    let inner: Place<string> | undefined;
    let least = Infinity;
    for (const one of picks.places()) {
      const range = tracker.at(slotOf(one.anchor));
      if (range && range.to - range.from <= least && sheet?.onWords(range, x, y)) [inner, least] = [one, range.to - range.from];
    }
    return inner ?? (touch && !sheet?.piece(x, y) ? checkAt(x, y, CHECK.near) : undefined);
  };

  /* ---- 量 ---- */

  let frame = 0;
  const measure = (): void => {
    if (frame || stopped) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!stopped) place();
    });
  };
  /** 没被键盘挡住的高度。手机上输入框要是得了焦点、视图却没跟着变矮，就按键盘常见的高度让出下半屏：宁可空着，不让字被挡住。 */
  const roomIn = (area: DOMRect): number => {
    const seen = window.visualViewport ? window.visualViewport.offsetTop + window.visualViewport.height : window.innerHeight;
    const height = Math.min(area.bottom, seen) - area.top;
    const tall = window.innerHeight > window.innerWidth * 1.2;
    return typing && coarse.matches && tall && area.width < NARROW ? Math.min(height, window.innerHeight * MARK.aboveKeyboard - area.top) : height;
  };
  const place = (): void => {
    if (!sheet || behind()) return;
    const area = page.getBoundingClientRect();
    if (area.width === 0) return;
    measured.setState(({ n }) => ({ n: n + 1 }));
    const [state, before] = [store.getState(), layout.getState()];
    const { threads, active, showResolved, adding, open } = state;
    const { top: origin, left: side } = sheet.rail.getBoundingClientRect();
    const boxOf = (id: string): Box | null => {
      const range = tracker.at(id);
      return range && sheet!.box(range);
    };
    const within = (box: Box | null): Box | null =>
      box && { left: Math.round(box.left - area.left), top: Math.round(box.top - area.top), right: Math.round(box.right - area.left), bottom: Math.round(box.bottom - area.top) };
    const shown: Omit<Pin, 'top' | 'maybe'>[] = [];
    /** 说着几处的：还在的第一处画完整的，别的各一个小点。 */
    const put = (of: string, names: readonly string[]): void => {
      const head = headOf(names);
      shown.push(...names.filter((one) => tracker.at(one) !== null).map((id) => ({ id, of, spare: id !== head })));
    };
    for (const one of threads) if (one.anchor !== '' && one.messages.length > 0 && (one.status === 'open' || showResolved || one.id === active)) put(one.id, threadSlots(one));
    for (const one of begun(state)) {
      if (held && comments.sameSpot({ anchor: one.places[0]!.anchor, others: one.places.slice(1).map((each) => each.anchor) }, held.said)) continue; // 写在卡片里，不另画一颗
      if (adding && one === open) continue; // 正给它加减：每处已经打着勾
      const names = one.places.map((each) => draftSlot(each.anchor));
      if (!shown.some((pin) => pin.id === names[0])) put(draftName(one), names);
    }
    // 挨着的往下错开，手指点得准。
    const full = coarse.matches ? MARK.touch : MARK.size + 4;
    const gap = ({ spare }: { spare: boolean }): number => (spare ? DOT[coarse.matches ? 'coarse' : 'fine'] : full);
    let last = { top: -Infinity, spare: false };
    const pins = shown
      .flatMap((one) => {
        const box = boxOf(one.id);
        return box ? [{ ...one, top: Math.round(box.top - origin) }] : [];
      })
      .sort((a, b) => a.top - b.top)
      .map((one): Pin => {
        last = { top: Math.max(one.top, last.top + (gap(last) + gap(one)) / 2), spare: one.spare };
        return { ...one, top: last.top, maybe: tracker.guessed(one.id) };
      });
    const checks = !adding ? [] : picks.places().flatMap(({ id, anchor }) => {
      const box = boxOf(draftSlot(anchor));
      return box ? [{ id, left: Math.round(box.right - side), top: Math.round(box.top - origin) }] : [];
    });
    const frames = !held?.framed || state.open || state.active || adding || before.aside ? [] : heldRanges().flatMap((one) => {
      const box = sheet!.box(one);
      return box ? [{ left: Math.round(box.left - side), top: Math.round(box.top - origin), width: Math.round(box.right - box.left), height: Math.round(box.bottom - box.top) }] : [];
    });
    const spot = adding ? null : nearSpot();
    const next = {
      width: Math.round(area.width),
      height: Math.round(roomIn(area)),
      top: Math.round(area.top),
      rail: sheet.rail,
      quote: spot && within(boxOf(spot.slot)),
      place: spot && spot.id,
    };
    const samePins = JSON.stringify(pins) === JSON.stringify(before.pins);
    const sameChecks = JSON.stringify(checks) === JSON.stringify(before.checks);
    const sameFrames = JSON.stringify(frames) === JSON.stringify(before.frames);
    if (samePins && sameChecks && sameFrames && next.width === before.width && next.height === before.height && next.top === before.top && next.rail === before.rail && next.place === before.place && same(next.quote, before.quote)) return;
    layout.setState({ ...next, ...(samePins ? {} : { pins }), ...(sameChecks ? {} : { checks }), ...(sameFrames ? {} : { frames }) });
  };

  /* ---- 引着的那段字：标出来、带进看得见的地方，关掉时回到原处 ---- */

  const light = (): void => {
    const on = hand();
    const { open, adding } = store.getState();
    page.toggleAttribute('data-choosing', adding);
    const asking = !on && held !== null && !layout.getState().aside;
    page.toggleAttribute('data-asking', asking);
    if (asking) return behind() ? undefined : sheet?.light(held!.framed ? null : heldRanges());
    // Coda Artifacts: 回「我在改这儿」那一句时那一片已经框着，字不再上底色。
    if (!on || open?.mark?.id.startsWith('w-') || layout.getState().aside) return sheet?.light(null);
    if (behind()) return;
    // 说着几处的，卡片贴着的那一段深一点。
    const spot = on.places.length > 1 ? nearSpot() : null;
    sheet?.light(on.places.flatMap((one) => tracker.at(one.slot) ?? []), spot && tracker.at(spot.slot));
  };
  let bringing = 0;
  /** 要露出来，可是预览还没重画：画完再去。 */
  let late: { going: boolean } | null = null;
  /**
   * 让开着的那条说的字露在气泡没盖住的地方。一次滚到位，不隔几帧再量再滚：这中间人自己滚走了，会又被拉回来。
   * 说着几处的，贴着的那一处在眼前就一点不滚。`going`：人点了要去那一处。
   */
  const bring = (going = false): void => {
    const turn = ++bringing;
    late = null;
    requestAnimationFrame(() => {
      const spot = nearSpot();
      const range = spot && tracker.at(spot.slot);
      if (turn !== bringing || stopped) return;
      if (behind()) return void (late = { going });
      if (!sheet || !range) return;
      place();
      const { height } = layout.getState();
      const { quote } = layout.getState();
      if (!quote) return;
      const bottom = docked() ? height - card - 2 * EDGE : height - EDGE;
      const size = quote.bottom - quote.top;
      if (quote.top >= EDGE && quote.bottom <= bottom) return;
      if (!going && hand()!.places.length > 1 && (near!.still || inSight(sheet.box(range)!, docked() ? card : 0))) return;
      const room = bottom - EDGE;
      const wanted = size >= room ? EDGE : EDGE + (room - size) * (docked() ? 0.5 : 0.3);
      const target = sheet;
      const y = page.getBoundingClientRect().top + wanted;
      borrow.move('bubble', () => {
        target.put(range.from, y);
        // 预览里引着的字开头可能是没画出来的记号，认的是整块的顶：按这段字自己再对一下。
        target.scroller.scrollTop += (target.box(range)?.top ?? y) - y;
      });
    });
  };
  /** 底边那张卡片盖住多高。 */
  let covered = 0;
  /** 说着的那一处露在卡片上面：放得下的整个露出来；放不下的，露着四成就不动，不然从头看起。 */
  const expose = (): void => {
    const turn = ++bringing;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const range = heldRanges()[0];
      const box = range && !behind() && sheet?.box(range);
      if (turn !== bringing || stopped || !range || !box || isOpen()) return;
      const area = page.getBoundingClientRect();
      const top = area.top + (parseFloat(getComputedStyle(page).getPropertyValue('--ca-covered-top')) || 0) + EDGE;
      const seen = window.visualViewport ? window.visualViewport.offsetTop + window.visualViewport.height : window.innerHeight;
      const bottom = Math.min(area.bottom - covered, seen) - EDGE;
      const [size, room] = [box.bottom - box.top, bottom - top];
      if (room <= 0 || (box.top >= top && box.bottom <= bottom)) return;
      if (size > room && Math.min(box.bottom, bottom) - Math.max(box.top, top) >= room * SEEN) return;
      const target = sheet!;
      const y = size > room ? top : box.top < top ? top : bottom - size;
      borrow.move('bubble', () => {
        target.put(range.from, y);
        target.scroller.scrollTop += (target.box(range)?.top ?? y) - y;
      });
    }));
  };
  const makeRoom = (): void => {
    const by = (name: string): number => parseFloat(getComputedStyle(page).getPropertyValue(name)) || 0;
    const height = held ? (covered > 0 ? Math.max(0, covered + EDGE - by('--ca-covered-bottom') - by('--md-keys')) : 0) : isOpen() && !store.getState().adding && docked() ? card + EDGE + Math.max(0, page.clientHeight - layout.getState().height) : 0;
    // 让出的地方变少时浏览器把滚动位置往回夹，那不是人滚的：照夹完的记着。
    borrow.reflow(() => page.style.setProperty('--md-card', `${height}px`));
  };

  void comments.start({
    ...capability,
    create(input) {
      // 是哪份草稿认编号：等的时候头一处可能去掉了、锚换了写法。
      const { open, drafts } = store.getState();
      const id = input.operation && [...(open ? [open] : []), ...drafts].find((one) => one.operation === input.operation)?.id;
      return post(input, {
        settled,
        // 换文件时编辑器先停，草稿不算取消。
        draft() {
          const state = store.getState();
          if (stopped || !id || state.open?.id === id) return 'open';
          if (!state.drafts.some((one) => one.id === id)) return 'gone';
          // 整份的那个框长在列表上，列表收不收都不算收回。
          return input.anchor === '' ? 'open' : 'put away';
        },
        subscribe: (listener) => store.subscribe(listener),
        anchorOf: (slot) => tracker.anchorOf(slot, text()),
        create: capability.create,
      });
    },
  });
  stops.push(() => comments.stop());
  stops.push(watchAgentStatus(agent, ({ available, name, wakesIdle }) => layout.setState({ agent: { available, name, ...(wakesIdle === undefined ? {} : { wakesIdle }) } })));

  stops.push(store.subscribe((state, before) => {
    // 打字只改草稿里的字，不必重新认位置。
    const moved = (state.open !== before.open || state.drafts !== before.drafts || state.chosen !== before.chosen) && spotsOf(state) !== spotsOf(before);
    const spots = state.threads !== before.threads || state.draftMark !== before.draftMark || moved;
    if (spots) hold();
    const [now, was] = [idOf(state), idOf(before)];
    if (state.adding !== before.adding) {
      take(null);
      // 从别处退出来的（点开了列表里的一条）：选着的几处不留着。
      if (!state.adding && state.chosen.length > 0) queueMicrotask(() => { if (!store.getState().adding) store.setState({ chosen: [] }); });
    }
    if (now !== was || state.adding !== before.adding) {
      const going = wanted !== null;
      choose();
      if (now === null) held || borrow.close('bubble');
      else if (now !== was) borrow.open('bubble');
      card = 0;
      makeRoom();
      light();
      if (now !== null && !state.adding) bring(going);
    } else if (spots) {
      choose();
      light();
    }
    if (state.draft !== null && before.draft === null) choosing = null;
    measure();
  }));
  // 上次写了一半的话可能在订阅之前就读回来了。
  hold();

  const resized = new ResizeObserver(measure);
  resized.observe(page);
  const vision = window.visualViewport;
  vision?.addEventListener('resize', measure);
  vision?.addEventListener('scroll', measure);
  stops.push(() => {
    resized.disconnect();
    vision?.removeEventListener('resize', measure);
    vision?.removeEventListener('scroll', measure);
  });
  // 能看见的高度变了（键盘上来、下去）：贴底的气泡挪了，引着的字也要跟着露出来。
  stops.push(layout.subscribe((state, before) => {
    if (state.height === before.height || !isOpen() || !docked()) return;
    makeRoom();
    bring();
  }));

  return {
    comments,
    layout,
    measured,
    show(next) {
      if (sheet === next) return;
      sheet?.light(null);
      sheet?.scroller.removeEventListener('scroll', measure);
      borrow.drop();
      choosing = null;
      sheet = next;
      sheet.scroller.addEventListener('scroll', measure, { passive: true });
      take(null);
      choose();
      light();
      if (isOpen() && !store.getState().adding) bring();
      else if (held) expose();
      measure();
    },
    moved(hunks, byPerson, before) {
      tracker.moved(hunks, byPerson, text, before);
      bump();
      choosing &&= tools.follow(choosing, hunks);
      if (taken) {
        const range = tools.follow(taken.range, hunks);
        if (range) Object.assign(taken, { range, kept: true });
        else take(null);
      }
      choose();
      if (isOpen() || held || store.getState().adding) light();
      measure();
    },
    saved() {
      if (version() === null) return;
      hold();
      bump();
      // 没了的几处到存下了才去掉：剪下来还没贴回去的那一会不算。
      picks.check();
      comments.keepDrafts();
      choose();
      light();
      measure();
    },
    measure,
    redrawn() {
      const range = taken && sheet?.selected();
      if (range || !taken?.kept) take(range ?? null);
      choose();
      light();
      if (late) bring(late.going);
      measure();
    },
    selected(range) {
      choosing = range;
    },
    hold(said, framed = false) {
      if (said === null ? held === null : held?.framed === framed && held.said.anchor === said.anchor && JSON.stringify(held.said.others ?? []) === JSON.stringify(said.others ?? [])) return;
      const [was, before] = [held, heldRanges()];
      held = said && { said, framed };
      hold();
      light();
      measure();
      if (!held) {
        covered = 0;
        makeRoom();
        if (!isOpen()) borrow.close('bubble');
        return;
      }
      if (!was) borrow.open('bubble');
      const now = heldRanges();
      if (!was || now.length !== before.length || now.some((one, n) => !sameRange(one, before[n]))) expose();
    },
    cover(height) {
      if (!held || Math.abs(height - covered) < 1) return;
      covered = height;
      makeRoom();
      expose();
    },
    rangeOf: spanOf,
    busy: isOpen,
    begin() {
      if (store.getState().adding) return picks.say();
      const range = choosing ?? sheet?.selected();
      if (!range) return false;
      store.getState().setDraft(tools.anchor(text(), range));
      return true;
    },
    adding: () => store.getState().adding,
    gather(range) {
      picks.pick([tools.anchor(text(), range)]);
      picks.begin();
    },
    pickMore: (range) => void picks.toggle(tools.anchor(text(), range)),
    pointAt(x, y, touch) {
      const own = chosenAt(x, y, touch);
      if (own) return void picks.drop(own.id);
      const range = sheet?.piece(x, y);
      if (range) picks.toggle(tools.anchor(text(), range));
    },
    sign: (x, y) => (chosenAt(x, y) ? 'minus' : sheet?.piece(x, y) ? 'plus' : null),
    offer(range) {
      // 预览还没重画，照旧画面量不准，不接。重画是整篇换掉，选区跟着没了，这一段要人再选一次。
      if (range ? !behind() : !taken?.kept) take(range);
    },
    putDown() {
      if (!store.getState().adding) return false;
      const range = behind() ? null : sheet?.selected();
      if (range) take(range); // 选区变了的那一声可能还没到
      const had = taken !== null;
      if (behind()) taken && (taken.kept = false);
      else if (!range) take(null);
      return had;
    },
    onActs(draw) {
      drawPicking = draw;
      return () => { drawPicking = () => {}; };
    },
    press({ id, of }) {
      const { active, setActive, openDraft, adding, open, threads, drafts } = store.getState();
      if (adding) return; // 正在一处一处加减，点到标记不算
      if (of.startsWith('draft:')) {
        const draft = drafts.find((one) => draftName(one) === of);
        if (!draft || draft.id === open?.id) return;
        const place = draft.places.find((one) => draftSlot(one.anchor) === id);
        if (place) near = { of, id: place.id, still: false };
        return openDraft(draft.id);
      }
      const thread = threads.find((one) => one.id === of);
      const place = thread && comments.placesOf(thread)[threadSlots(thread).indexOf(id)];
      if (active === of && !open) {
        // 开着的这一条，点了它别的一处：卡片挪过去。点贴着的那一处、只说着一处的，才是收起。
        if (!thread || !place || comments.placesOf(thread).length < 2 || near?.of !== of || near.id === place.id) return setActive(null);
        near = { of, id: place.id, still: false };
        choose(); // 它在哪一段也记下：接着把话发出去，还贴着它
        light();
        return bring();
      }
      if (place) near = { of, id: place.id, still: false };
      setActive(of);
    },
    dismiss() {
      const { draft, active, gone, setDraft, setActive, dismissGone } = store.getState();
      if (layout.getState().aside) return false;
      // 整份的那个框长在列表上，不在这里收。
      if (draft !== null && draft !== '') setDraft(null);
      else if (active !== null) setActive(null);
      else if (gone && !comments.isWhole(gone)) dismissGone();
      else return false;
      return true;
    },
    sized(height) {
      if (height === card) return;
      card = height;
      makeRoom();
      if (docked() && height > 0) bring();
    },
    typing(on) {
      if (typing === on) return;
      typing = on;
      // 马上挪，别等下一帧：系统按焦点那一刻的位置决定要不要把整页推上去。
      place();
    },
    hide(on) {
      try {
        localStorage.setItem(HIDDEN_KEY, on ? '1' : '0');
      } catch {
        // 记不下就只管这一次。
      }
      layout.setState({ hidden: on });
    },
    setAside(on) {
      if (layout.getState().aside === on) return;
      layout.setState({ aside: on });
      light();
    },
    detached,
    note: (thread) => remarkNote(tracker, thread),
    maybe: (draft) => draft.places.some((one) => tracker.guessed(draftSlot(one.anchor))),
    lost: (anchor) => anchor !== '' && tracker.at(draftSlot(anchor)) === null,
    stop() {
      stopped = true;
      cancelAnimationFrame(frame);
      clearTimeout(resting);
      page.removeAttribute('data-choosing');
      page.removeAttribute('data-asking');
      sheet?.light(null);
      sheet?.scroller.removeEventListener('scroll', measure);
      restore.reset();
      for (const stop of stops.reverse()) stop();
    },
  };
}
