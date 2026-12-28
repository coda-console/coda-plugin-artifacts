// 已修改（Coda Artifacts）：新增文件。卡片上带「原来说的是」那一行。见 vendor/open-artifacts/CHANGES.md。
/**
 * 文档上的批注：线程、卡片、草稿、列表都是 editor-kit 的（和白板同一套），这里管的是正文这一侧：每条指着哪段字（tracker.ts）、
 * 标记在哪一行、开着的气泡贴着哪段、选中的字能不能新开一条。画出来在 RemarksView.tsx。
 *
 * 锚在编辑器里就是宿主给的一个字符串，空串是整份文档；里面有什么只有宿主的算法知道。
 */
import { toast } from '@openartifactsai/ui';
import { createComments, createRestorePoints, localDrafts, MAYBE, saidNote, sameMark, watchAgentStatus, type CommentsController, type RestorePoints } from '@openartifactsai/editor-kit';
import type { AgentCapability, CommentsCapability, CommentThread, HistoryCapability, TextHunk, TextRange, TextTools } from '@openartifactsai/runtime';
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import { MARK, WORDS } from './choices.ts';
import type { Borrow } from './borrow.ts';
import type { Box, Sheet } from './sheet.ts';
import { post } from './posting.ts';
import { createTracker, draftSlot } from './tracker.ts';
import { oneLine, remarkNote, remarkQuoted, remarkTitle } from './titles.ts';
import type { Panels } from './tuning.ts';

/** 窄于它，气泡贴底。 */
const NARROW = 600;
/** 气泡、正文边缘之间留的白（像素）。 */
const EDGE = 8;
const HIDDEN_KEY = 'coda-artifacts-markdown-hide-marks';

/** 要画的都在这里。位置是像素，从编辑器左上角算；标记的从正文左上角算（跟着滚）。 */
export interface RemarksLayout {
  width: number;
  /** 没被键盘挡住的高度。 */
  height: number;
  /** 编辑器离窗口顶上多远。 */
  top: number;
  /** 标记挂在哪一层。 */
  rail: HTMLElement | null;
  /** `maybe`：在哪是猜的，标记画成空心的。 */
  pins: readonly { id: string; top: number; maybe: boolean }[];
  /** 气泡贴着的那段字；`null`：没有这样一段（整份的、原文没了的）。 */
  quote: Box | null;
  /** 人不想看到标记。 */
  hidden: boolean;
  /** 面板那一半说正在看效果。 */
  aside: boolean;
  agent: { available: boolean; name: string; wakesIdle?: boolean };
}

export interface Remarks {
  readonly comments: CommentsController<string>;
  readonly layout: UseBoundStore<StoreApi<RemarksLayout>>;
  /** 换了一种画法（编辑、预览）。 */
  show(sheet: Sheet): void;
  /** 正文改了这几处。 */
  moved(hunks: readonly TextHunk[], byPerson: boolean, before: () => string): void;
  /** 存下了、合进来了：正文可能正好是批注照的那一版了；自己跟丢了、模块却没说没了的也再认一次。 */
  saved(): void;
  /** 画面动了（重排、滚动、改大小）：下一帧重新量。 */
  measure(): void;
  /** 选区变了。 */
  selected(range: TextRange | null): void;
  /** 有气泡开着，或正在写一条。 */
  busy(): boolean;
  /** 对选中的字说一句（那处写过一半的接着写）。没选字回答 `false`。 */
  begin(): boolean;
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
  /** 写着的那一处是猜的。 */
  maybe(anchor: string): boolean;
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
}

const stored = (): boolean => {
  try {
    return localStorage.getItem(HIDDEN_KEY) === '1';
  } catch {
    return false;
  }
};
const same = (a: Box | null, b: Box | null): boolean => a === b || Boolean(a && b && a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom);

export function createRemarks({ scope, page, tools, text, slice, settled, version, comments: capability, agent, history, useHistoryAvailable, preview, panels, borrow, openLink }: RemarksHost): Remarks {
  const layout = create<RemarksLayout>()(() => ({ width: 0, height: 0, top: 0, rail: null, pins: [], quote: null, hidden: stored(), aside: false, agent: { available: false, name: '助手' } }));
  const coarse = window.matchMedia('(pointer: coarse)');
  const stops: (() => void)[] = [];

  /** 正文或指着的字变过几回：卡片上那一行要重算。 */
  const written = create<{ n: number }>()(() => ({ n: 0 }));
  const bump = (): void => written.setState(({ n }) => ({ n: n + 1 }));
  /** 这条批注现在指着的字；没了回答 `null`。 */
  const wordsNow = (id: string): string | null => {
    const range = tracker.at(id);
    return range ? slice(range.from, range.to) : null;
  };
  const tracker = createTracker(tools);
  const restore: RestorePoints = createRestorePoints({ comments: () => capability, history, useHistoryAvailable, preview, notify: (message) => toast.add(message) });
  const comments: CommentsController<string> = createComments<string>({
    notify: (message) => message.description !== WORDS.dropped && toast.add(message),
    openLink,
    parse: (anchor) => anchor,
    serialize: (anchor) => anchor,
    marked: (spot) => JSON.stringify(spot.location['text']),
    label: (anchor) => (anchor === '' ? WORDS.whole : remarkQuoted(tools.quote(anchor))),
    stateNote: (state) => {
      const { threads, active } = comments.store.getState();
      const thread = threads.find((one) => one.id === active);
      // 记着原话的那一条，卡片头下面那一行已经说了。
      if (state !== 'orphaned' || !thread || tools.said(thread.anchor, null) !== null) return null;
      // 标题结尾就是这段引文的话，不再引一遍。
      return thread.label.endsWith(remarkQuoted(tools.quote(thread.anchor))) ? WORDS.detached : `${WORDS.detached}：「${oneLine(tools.quote(thread.anchor), 80)}」`;
    },
    useSaidNote: (thread) => {
      written((state) => state.n);
      return thread.anchor === '' ? null : saidNote(tools, thread.anchor, wordsNow(thread.id), { title: thread.label, quoted: remarkQuoted });
    },
    useNotes: (thread) => {
      written((state) => state.n);
      return tracker.guessed(thread.id) ? [MAYBE] : [];
    },
    // 和网页一样：说了可能是这一处，标题多给一行，看得全现在指着的是哪几个字。
    wrapsTitle: (thread) => tracker.guessed(thread.id),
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
    openPanel: (id) => panels().openPanel?.(id),
    noun: '文档',
    wholeArtifact: () => '',
    // 同一段字又选了一次，锚可能是另一个字符串：按指着哪几个字认。
    same(a, b) {
      const [x, y] = [a, b].map(spanOf);
      return Boolean(x && y && x.from === y.from && x.to === y.to);
    },
    draftStore: () => localDrafts(scope),
  });
  const { store } = comments;
  /** 写着的、写了一半搁着的，各在哪（起笔时的锚）。 */
  const begun = ({ drafts, draft }: ReturnType<typeof store.getState>): string[] => [...new Set([...drafts.map((one) => one.anchor), ...(draft === null ? [] : [draft])])].filter((anchor) => anchor !== '');
  function spanOf(anchor: string): TextRange | null {
    if (anchor === '') return null;
    const kept = tracker.at(draftSlot(anchor));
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

  const idOf = ({ draft, active }: ReturnType<typeof store.getState>): string | null => (draft !== null ? draftSlot(draft) : active);
  const openId = (): string | null => idOf(store.getState());
  const isOpen = (): boolean => openId() !== null && store.getState().draft !== '';
  const docked = (): boolean => layout.getState().width < NARROW;

  /** 批注的位置照的就是眼前这份正文。 */
  const inStep = (): boolean => { const at = version(); return at !== null && at === capability.placedAt?.(); };
  const hold = (): void => tracker.hold([
    ...store.getState().threads.filter((one) => one.anchor !== ''),
    ...begun(store.getState()).map((anchor) => ({ id: draftSlot(anchor), anchor, fixed: true as const })),
  ], text(), inStep());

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
    if (!sheet) return;
    const area = page.getBoundingClientRect();
    if (area.width === 0) return;
    const { threads, active, showResolved } = store.getState();
    const origin = sheet.rail.getBoundingClientRect().top;
    const boxOf = (id: string): Box | null => {
      const range = tracker.at(id);
      return range && sheet!.box(range);
    };
    const within = (box: Box | null): Box | null =>
      box && { left: Math.round(box.left - area.left), top: Math.round(box.top - area.top), right: Math.round(box.right - area.left), bottom: Math.round(box.bottom - area.top) };
    const shown = threads.filter((one) => one.messages.length > 0 && (one.status === 'open' || showResolved || one.id === active)).map((one) => one.id);
    shown.push(...begun(store.getState()).map(draftSlot));
    // 挨着的往下错开，手指点得准。
    const gap = coarse.matches ? MARK.touch : MARK.size + 4;
    let last = -Infinity;
    const pins = shown
      .flatMap((id) => {
        const box = boxOf(id);
        return box ? [{ id, top: Math.round(box.top - origin) }] : [];
      })
      .sort((a, b) => a.top - b.top)
      .map(({ id, top }) => {
        last = Math.max(top, last + gap);
        return { id, top: last, maybe: tracker.guessed(id) };
      });
    const id = openId();
    const before = layout.getState();
    const next = {
      width: Math.round(area.width),
      height: Math.round(roomIn(area)),
      top: Math.round(area.top),
      rail: sheet.rail,
      quote: id ? within(boxOf(id)) : null,
    };
    const samePins = pins.length === before.pins.length && pins.every((pin, n) => pin.id === before.pins[n]!.id && pin.top === before.pins[n]!.top && pin.maybe === before.pins[n]!.maybe);
    if (samePins && next.width === before.width && next.height === before.height && next.top === before.top && next.rail === before.rail && same(next.quote, before.quote)) return;
    layout.setState({ ...next, ...(samePins ? {} : { pins }) });
  };

  /* ---- 引着的那段字：标出来、带进看得见的地方，关掉时回到原处 ---- */

  const light = (): void => {
    const id = openId();
    const { draft, draftMark } = store.getState();
    // Coda Artifacts: 回「我在改这儿」那一句时那一片已经框着，字不再上底色。
    const framed = draft !== null && draftMark?.id.startsWith('w-');
    sheet?.light(id && !framed && !layout.getState().aside ? tracker.at(id) : null);
  };
  let bringing = 0;
  /** 让开着的那条说的字露在气泡没盖住的地方。一次滚到位，不隔几帧再量再滚：这中间人自己滚走了，会又被拉回来。 */
  const bring = (): void => {
    const turn = ++bringing;
    requestAnimationFrame(() => {
      const id = openId();
      const range = id && tracker.at(id);
      if (turn !== bringing || stopped) return;
      if (!sheet || !range) return;
      place();
      const { height } = layout.getState();
      const { quote } = layout.getState();
      if (!quote) return;
      const bottom = docked() ? height - card - 2 * EDGE : height - EDGE;
      const size = quote.bottom - quote.top;
      if (quote.top >= EDGE && quote.bottom <= bottom) return;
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
  const makeRoom = (): void => {
    const height = isOpen() && docked() ? card + EDGE + Math.max(0, page.clientHeight - layout.getState().height) : 0;
    // 让出的地方变少时浏览器把滚动位置往回夹，那不是人滚的：照夹完的记着。
    borrow.reflow(() => page.style.setProperty('--md-card', `${height}px`));
  };

  void comments.start({
    ...capability,
    create: (input) => post(input, {
      settled,
      // 换文件时编辑器先停，草稿不算取消。
      draft() {
        const { draft, draftMark, drafts } = store.getState();
        const written = drafts.some((one) => one.anchor === input.anchor && sameMark(one.mark, input.mark));
        // 整份的那个框长在列表上，列表收不收都不算收回。
        if (stopped || (draft === input.anchor && sameMark(draftMark, input.mark)) || (input.anchor === '' && written)) return 'open';
        return written ? 'put away' : 'gone';
      },
      subscribe: (listener) => store.subscribe(listener),
      anchorOf: (slot) => tracker.anchorOf(slot, text()),
      create: capability.create,
    }),
  });
  stops.push(() => comments.stop());
  stops.push(watchAgentStatus(agent, ({ available, name, wakesIdle }) => layout.setState({ agent: { available, name, ...(wakesIdle === undefined ? {} : { wakesIdle }) } })));

  stops.push(store.subscribe((state, before) => {
    // 打字只改草稿里的字，不必重新认位置。
    const moved = state.draft !== before.draft || (state.drafts !== before.drafts && begun(state).join('\n') !== begun(before).join('\n'));
    const held = state.threads !== before.threads || state.draftMark !== before.draftMark || moved;
    if (held) hold();
    const [now, was] = [idOf(state), idOf(before)];
    if (now !== was) {
      if (now === null) borrow.close('bubble');
      else borrow.open('bubble');
      card = 0;
      makeRoom();
      light();
      if (now !== null) bring();
    } else if (held) light();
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
    show(next) {
      if (sheet === next) return;
      sheet?.light(null);
      sheet?.scroller.removeEventListener('scroll', measure);
      borrow.drop();
      choosing = null;
      sheet = next;
      sheet.scroller.addEventListener('scroll', measure, { passive: true });
      light();
      if (isOpen()) bring();
      measure();
    },
    moved(hunks, byPerson, before) {
      tracker.moved(hunks, byPerson, text, before);
      bump();
      choosing &&= tools.follow(choosing, hunks);
      if (isOpen()) light();
      measure();
    },
    saved() {
      if (version() === null) return;
      hold();
      bump();
      light();
      measure();
    },
    measure,
    selected(range) {
      choosing = range;
    },
    busy: isOpen,
    begin() {
      const range = choosing ?? sheet?.selected();
      if (!range) return false;
      store.getState().setDraft(tools.anchor(text(), range));
      return true;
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
    detached: (thread) => thread.anchor !== '' && tracker.at(thread.id) === null,
    note: (thread) => remarkNote(tracker, thread),
    maybe: (anchor) => tracker.guessed(draftSlot(anchor)),
    lost: (anchor) => anchor !== '' && tracker.at(draftSlot(anchor)) === null,
    stop() {
      stopped = true;
      cancelAnimationFrame(frame);
      sheet?.light(null);
      sheet?.scroller.removeEventListener('scroll', measure);
      restore.reset();
      for (const stop of stops.reverse()) stop();
    },
  };
}
