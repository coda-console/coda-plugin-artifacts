// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 文档上的批注：线程、卡片、草稿、列表都是 editor-kit 的（和白板同一套），这里管的是正文这一侧：每条指着哪段字（keeper.ts）、
 * 标记在哪一行、开着的气泡贴着哪段、选中的字能不能新开一条。画出来在 RemarksView.tsx。
 *
 * 锚在编辑器里就是宿主给的一个字符串，空串是整份文档；里面有什么只有宿主的算法知道。
 */
import { toast } from '@openartifactsai/ui';
import { createComments, createRestorePoints, localDrafts, watchAgentStatus, type CommentsController, type RestorePoints } from '@openartifactsai/editor-kit';
import type { AgentCapability, CommentsCapability, CommentThread, HistoryCapability, TextHunk, TextRange, TextTools } from '@openartifactsai/runtime';
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import { MARK, WORDS } from './choices.ts';
import type { Box, Sheet } from './sheet.ts';
import { createKeeper, draftSlot } from './keeper.ts';
import { post } from './posting.ts';
import type { Panels } from './tuning.ts';

/** 窄于它，气泡贴底（editor-kit 的 `panelDocked` 用的是同一个数）。 */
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
  pins: readonly { id: string; top: number }[];
  /** 气泡贴着的那段字；`null`：没有这样一段（整份的、原文没了的）。 */
  quote: Box | null;
  /** 开着的那条已经试过把引文带到眼前（带没带成都算）：带面板的气泡只摆一次，要等这之后。 */
  brought: string | null;
  /** 选中了字、可以新开一条：选区在哪。 */
  picked: Box | null;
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
  /** 画面动了（重排、滚动、改大小）：下一帧重新量。 */
  measure(): void;
  /** 文件里已经是编辑器里这份。 */
  saved(): void;
  /** 选区变了；`busy`：还在拖、在组字，先不露按钮。 */
  selected(busy: boolean): void;
  /** 对选中的字说一句（那处写过一半的接着写）。没选字回答 `false`。 */
  begin(): boolean;
  /** 收起开着的气泡；写着的字留着，下次在同一处接着写。回答收了没有。 */
  dismiss(): boolean;
  /** 卡片画出来多高（贴底时正文要让出这么多）。 */
  sized(height: number): void;
  /** 带面板的气泡在宽屏上也贴底了（正文没地方让）：按手机那样在底下留出它的高度、把引着的字带到它上面。 */
  dock(on: boolean): void;
  /** 人在气泡里打字：键盘上来了。 */
  typing(on: boolean): void;
  hide(on: boolean): void;
  setAside(on: boolean): void;
  /**
   * 带面板的气泡在宽屏上开着：正文往左让开那一列（样式表认页面上的属性），读着的那几行高度不变；`null` 放回来。
   * `list`：气泡右边还开着批注列表，它占多宽。
   */
  makeWay(list: number | null): void;
  /** 这条批注的原文没了。 */
  detached(thread: CommentThread): boolean;
  /** 写了一半的那处在正文里找不着了（正文上没有它的标记，要从列表里接着写）。 */
  lost(anchor: string): boolean;
  stop(): void;
}

export interface RemarksHost {
  /** 哪一份文档：写了一半的话按它记着。 */
  scope: string;
  page: HTMLElement;
  tools: TextTools;
  text(): string;
  /** 模块收下了编辑器里这份字（不等写回磁盘）；等不到回答 `false`。 */
  settled(): Promise<boolean>;
  comments: CommentsCapability;
  agent: AgentCapability | null;
  history(): HistoryCapability | null;
  useHistoryAvailable(): boolean;
  /** 打开版本面板，停在这一版。 */
  preview(n: number): Promise<void> | void;
  panels(): Panels;
}

const oneLine = (text: string, size: number): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > size ? `${flat.slice(0, size)}…` : flat;
};
const stored = (): boolean => {
  try {
    return localStorage.getItem(HIDDEN_KEY) === '1';
  } catch {
    return false;
  }
};
const same = (a: Box | null, b: Box | null): boolean => a === b || Boolean(a && b && a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom);

export function createRemarks({ scope, page, tools, text, settled, comments: capability, agent, history, useHistoryAvailable, preview, panels }: RemarksHost): Remarks {
  const layout = create<RemarksLayout>()(() => ({ width: 0, height: 0, top: 0, rail: null, pins: [], quote: null, brought: null, picked: null, hidden: stored(), aside: false, agent: { available: false, name: '助手' } }));
  const coarse = window.matchMedia('(pointer: coarse)');
  const stops: (() => void)[] = [];

  const restore: RestorePoints = createRestorePoints({ comments: () => capability, history, useHistoryAvailable, preview, notify: (message) => toast.add(message) });
  const comments: CommentsController<string> = createComments<string>({
    notify: (message) => message.description !== WORDS.dropped && toast.add(message),
    parse: (anchor) => anchor,
    serialize: (anchor) => anchor,
    label: (anchor) => (anchor === '' ? WORDS.whole : `「${oneLine(tools.quote(anchor), 60)}」`),
    stateNote: (state) => {
      const { threads, active } = comments.store.getState();
      const thread = threads.find((one) => one.id === active);
      return state === 'orphaned' && thread ? `${WORDS.detached}：「${oneLine(tools.quote(thread.anchor), 80)}」` : null;
    },
    canComment: () => true,
    canSendToAgent: () => layout.getState().agent.available,
    agentName: () => layout.getState().agent.name,
    agentWakesIdle: () => layout.getState().agent.wakesIdle,
    useThreadItems: (thread) => restore.useItems(thread, () => comments.store.getState().setActive(null)),
    useThreadPanels: (thread) => panels().useThreadPanels(thread),
    usePanelArea: (thread) => {
      const area = panels().usePanelArea(thread);
      return area && area !== 'pending' ? { x: area.left, y: area.top, w: area.right - area.left, h: area.bottom - area.top } : area as null | 'pending' | undefined;
    },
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
    const kept = keeper.at(draftSlot(anchor));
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
  let selecting = false;

  const idOf = ({ draft, active }: ReturnType<typeof store.getState>): string | null => (draft !== null ? draftSlot(draft) : active);
  const openId = (): string | null => idOf(store.getState());
  const isOpen = (): boolean => openId() !== null && store.getState().draft !== '';
  /** 不到手机宽度、气泡却贴底。 */
  let low = false;
  const docked = (): boolean => low || layout.getState().width < NARROW;

  const hold = (): void => keeper.hold(begun(store.getState()));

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
      const range = keeper.at(id);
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
        return { id, top: last };
      });
    const id = openId();
    const before = layout.getState();
    const next = {
      width: Math.round(area.width),
      height: Math.round(roomIn(area)),
      top: Math.round(area.top),
      rail: sheet.rail,
      quote: id ? within(boxOf(id)) : null,
      picked: choosing && !selecting && !isOpen() ? within(sheet.box(choosing)) : null,
    };
    const samePins = pins.length === before.pins.length && pins.every((pin, n) => pin.id === before.pins[n]!.id && pin.top === before.pins[n]!.top);
    if (samePins && next.width === before.width && next.height === before.height && next.top === before.top && next.rail === before.rail && same(next.quote, before.quote) && same(next.picked, before.picked)) return;
    layout.setState({ ...next, ...(samePins ? {} : { pins }) });
  };

  /* ---- 引着的那段字：标出来、带进看得见的地方，关掉时回到原处 ---- */

  let borrowed: { scroller: HTMLElement; back: () => void; at: number } | null = null;
  const giveBack = (): void => {
    const loan = borrowed;
    borrowed = null;
    // 人自己滚过就不动了。
    if (loan && Math.abs(loan.scroller.scrollTop - loan.at) < 2) loan.back();
  };
  const light = (): void => {
    const id = openId();
    sheet?.light(id && !layout.getState().aside ? keeper.at(id) : null);
  };
  let bringing = 0;
  /** 让开着的那条说的字露在气泡没盖住的地方。没画出来的行高是估的，所以滚完再量一两次。 */
  const bring = (): void => {
    const turn = ++bringing;
    let tries = 4;
    const step = (): void => {
      const id = openId();
      const range = id && keeper.at(id);
      if (turn !== bringing || stopped) return;
      const done = (): void => layout.setState({ brought: id });
      if (!sheet || !range) return done();
      place();
      const { height } = layout.getState();
      const { quote } = layout.getState();
      if (!quote) return done();
      const bottom = docked() ? height - card - 2 * EDGE : height - EDGE;
      const size = quote.bottom - quote.top;
      if (quote.top >= EDGE && quote.bottom <= bottom) return done();
      const room = bottom - EDGE;
      const wanted = size >= room ? EDGE : EDGE + (room - size) * (docked() ? 0.5 : 0.3);
      const { scroller } = sheet;
      const from = scroller.scrollTop;
      const back = borrowed?.scroller === scroller ? borrowed.back : sheet.spot();
      scroller.scrollTop = from + quote.top - wanted;
      if (scroller.scrollTop === from) return done();
      borrowed = { scroller, back, at: scroller.scrollTop };
      if ((tries -= 1) > 0) requestAnimationFrame(step);
      else done();
    };
    requestAnimationFrame(step);
  };
  const makeRoom = (): void => {
    const height = isOpen() && docked() ? card + EDGE + Math.max(0, page.clientHeight - layout.getState().height) : 0;
    page.style.setProperty('--md-card', `${height}px`);
  };

  /** 让开时读着的是哪几个字：放回来时还按它对齐。 */
  let reading: TextRange | null = null;
  let shifting = 0;

  /* ---- 锚跟着正文走，该存的存 ---- */

  const keeper = createKeeper({
    tools,
    text,
    threads: () => store.getState().threads,
    move: (thread, to, from) => capability.move(thread.id, to, thread.location, { from }),
    onSettled() {
      light();
      measure();
    },
  });

  void comments.start({
    ...capability,
    create: (input) => post(input, {
      settled,
      // 换文件时编辑器先停，草稿不算取消。
      draft() {
        const { draft, drafts } = store.getState();
        const written = drafts.some((one) => one.anchor === input.anchor);
        // 整份的那个框长在列表上，列表收不收都不算收回。
        if (stopped || draft === input.anchor || (input.anchor === '' && written)) return 'open';
        return written ? 'put away' : 'gone';
      },
      subscribe: (listener) => store.subscribe(listener),
      keeper,
      create: capability.create,
    }),
  });
  stops.push(() => comments.stop());
  stops.push(watchAgentStatus(agent, ({ available, name, wakesIdle }) => layout.setState({ agent: { available, name, ...(wakesIdle === undefined ? {} : { wakesIdle }) } })));

  stops.push(store.subscribe((state, before) => {
    // 打字只改草稿里的字，不必重新认位置。
    const moved = state.draft !== before.draft || (state.drafts !== before.drafts && begun(state).join('\n') !== begun(before).join('\n'));
    const held = state.threads !== before.threads || moved;
    if (held) hold();
    const [now, was] = [idOf(state), idOf(before)];
    if (now !== was) {
      if (now === null) giveBack();
      layout.setState({ brought: null });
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
      borrowed = null;
      choosing = null;
      sheet = next;
      sheet.scroller.addEventListener('scroll', measure, { passive: true });
      light();
      if (isOpen()) bring();
      measure();
    },
    moved(hunks, byPerson, before) {
      keeper.moved(hunks, byPerson, before);
      choosing &&= tools.follow(choosing, hunks);
      if (isOpen()) light();
      measure();
    },
    measure,
    saved: keeper.saved,
    selected(busy) {
      selecting = busy;
      const range = sheet?.selected() ?? null;
      choosing = range;
      measure();
    },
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
    dock(on) {
      if (low === on) return;
      low = on;
      makeRoom();
      if (on) bring();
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
    makeWay(list) {
      const on = list !== null;
      const turn = ++shifting;
      const id = openId();
      if (on) reading = id ? keeper.at(id) : null;
      const keep = sheet?.hold(reading);
      page.toggleAttribute('data-card-beside', on);
      page.style.setProperty('--md-list', `${list ?? 0}px`);
      keep?.();
      // 编辑器下一帧量过行高后可能自己挪一下：再对一次；引着的字这时不在眼前的照常带过来。
      requestAnimationFrame(() => {
        if (stopped || turn !== shifting) return;
        keep?.();
        if (on) bring();
        measure();
      });
    },
    detached: (thread) => thread.anchor !== '' && keeper.at(thread.id) === null,
    lost: (anchor) => anchor !== '' && keeper.at(draftSlot(anchor)) === null,
    stop() {
      stopped = true;
      cancelAnimationFrame(frame);
      keeper.stop();
      sheet?.light(null);
      sheet?.scroller.removeEventListener('scroll', measure);
      restore.reset();
      for (const stop of stops.reverse()) stop();
    },
  };
}
