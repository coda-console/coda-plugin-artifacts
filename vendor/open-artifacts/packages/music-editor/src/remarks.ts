// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 音乐上的批注：线程、草稿、列表都是 editor-kit 的（和白板、三维同一套），这里管音乐这一侧：说的是哪一处（`places.ts`）、
 * 说的时候循环、独听着什么。换过的文件由模块跟；这里只跟还没写完的。
 */
import { agentReplies, createComments, createRestorePoints, followHref, latestReplied, localDrafts, watchAgentStatus, type CommentsController, type Place } from '@openartifactsai/editor-kit';
import { createShelf, type Shelf } from '@openartifactsai/editor-kit/ask/react';
import type { TalkDesk } from '@openartifactsai/editor-kit/react';
import type { AgentCapability, CommentsCapability, CommentThread, HistoryCapability, JsonRecord, LinksCapability, ProposalsCapability } from '@openartifactsai/runtime';
import { watched, type Watched } from '@openartifactsai/editor-kit/watched';
import { ASKS, MOST, type Said } from './ask.ts';
import { anchorOf, bare, peek, type Places } from './places.ts';

const MARKS_KEY = 'coda-artifacts-music-hide-marks';

export interface RemarksState { /** 人不想看到标记。 */ hidden: boolean; agent: { available: boolean; name: string; wakesIdle?: boolean }; /** 「请助手做」开着，人去掉了听法。 */ unheard: boolean }
export interface Remarks {
  readonly comments: CommentsController<string>;
  readonly state: Watched<RemarksState>;
  readonly talk: TalkDesk;
  /** 正写着、正开着的那条说着的几处。 */
  talking(): readonly string[];
  /** 「请助手做」里说着这几处，此刻交出去带着的听法怎么说；不带是空串。和交的时候补的是同一份。 */
  heardFor(at: Said): string;
  /** 正写着的这句不带听法；「请助手做」开着的就是那一句，一直管到换了说的那几处、收了卡片。 */
  unheard(): void;
  /** 写了一半的每一处都过一遍 `to`：文件换了。 */
  carry(to: (anchor: string) => string): void;
  dismiss(): boolean;
  putAway(): void;
  /** 挂在这条批注上的面板（editor-kit 的 `ask/shelf.ts`）。 */
  panelOf: Shelf['panelOf'];
  taken: Shelf['taken'];
  /** 去看第 `n` 版：助手做那件事之前。 */
  back(n: number): void;
  /** 这几处写了一半的话正在「请助手做」里开着：不算一颗草稿标记。`null` 是没有了。 */
  hold(at: Said | null): void;
  /** 这一份草稿正在「请助手做」里开着。 */
  held(anchor: string): boolean;
  stop(): void;
}
export interface RemarksHost {
  scope: string;
  places: Places;
  caps: { comments: CommentsCapability | null; agent: AgentCapability | null; links: LinksCapability | null; proposals: ProposalsCapability | null; history: HistoryCapability | null };
  /** 打开一块可调面板。 */
  openPanel(id: string): void;
  /** 去看第 `n` 版。 */
  preview(n: number): void;
  /** 一个词对说着的这几处眼下有没有用。 */
  useful(id: string, at: Said): boolean;
  /** 单条录音。 */
  alone(): boolean;
  hand: { read(): readonly Place<string>[]; write(places: readonly Place<string>[]): void };
  /** 此刻怎么听着的，照原件记。 */
  hearing(): JsonRecord;
  /** 带人回到说这句话的地方。 */
  goTo(anchor: string): void;
  /** 一条批注打开了：说这句话时怎么听的回来。点标记、点列表、看最新的回复都走这里。 */
  recall(anchor: string): void;
  opened(): void;
  notify(text: string): void;
}

const remembered = (): boolean => {
  try {
    return localStorage.getItem(MARKS_KEY) === '1';
  } catch {
    return false;
  }
};

export function createRemarks({ scope, places, caps, alone, hand, hearing, goTo, recall, opened, openPanel, preview, useful, notify: say }: RemarksHost): Remarks {
  const state = watched<RemarksState>({ hidden: remembered(), agent: { available: false, name: '助手' }, unheard: false });
  const notify = ({ title, description }: { title: string; description?: string }): void => say(description ? `${title}：${description}` : title);
  const ok = (anchor: string): boolean => places.lost(anchor) === null;
  /** 开卡片前补上听法、当时的叫法，放得下才带。整首的不带：它没有处可记。 */
  const filled = (anchor: string): string => {
    const said = peek(anchor);
    if (said?.words && !ok(anchor)) return anchor;
    const hear = said?.hear ?? (unheardAt(anchor) ? undefined : hearing());
    return said ? places.named(anchorOf({ ...bare(said), ...(hear ? { hear } : {}) })) : anchor;
  };
  const shelf = createShelf(caps.proposals, openPanel);
  const restore = createRestorePoints({ comments: () => caps.comments, history: () => caps.history, useHistoryAvailable: () => caps.history !== null, preview, notify });
  const comments: CommentsController<string> = createComments<string>({
    notify,
    parse: (anchor) => anchor,
    serialize: (anchor) => anchor,
    label: places.name,
    state: (anchor) => (ok(anchor) ? (places.guessed(anchor) ? 'moved' : 'ok') : 'orphaned'),
    stateNote: () => null, // 说的话各占一行，见 useNotes
    useNotes: (thread) => {
      const words = places.lost(thread.anchor) ?? (places.guessed(thread.anchor) ? `录音换过，指的还是${peek(thread.anchor)?.parts ? '原来这几秒' : '整条录音'}` : null);
      return words ? [words] : [];
    },
    useTitles: () => (thread: CommentThread) => (ok(thread.anchor) ? places.name(thread.anchor) : peek(thread.anchor)?.words ?? thread.label),
    openPanel,
    usePinPanel: shelf.usePinPanel,
    useThreadItems: (thread) => restore.useItems(thread, () => comments.store.getState().setActive(null)),
    // 改一句交过的话，重新认一遍词：眼下没用的照样不算。
    asks: (text, on, spot) => ASKS.asksIn(text, on, (id) => useful(id, spot)),
    reveal(anchor, thread) {
      hide(false);
      // 整条点开、头一处找不到了：去后面头一处找得到的。
      goTo((thread && !ok(anchor) ? comments.placesOf(thread).find((one) => ok(one.anchor))?.anchor : undefined) ?? anchor);
    },
    canComment: () => true,
    canSendToAgent: () => state.get().agent.available,
    agentName: () => state.get().agent.name,
    agentWakesIdle: () => state.get().agent.wakesIdle,
    viewerName: () => '我',
    openLink: (href) => followHref(href, { links: caps.links, dir: '', here: () => {}, say: notify }),
    noun: alone() ? '录音' : '工程',
    wholeArtifact: () => '',
    draftStore: () => localDrafts(scope),
    same: places.same,
    many: {
      most: MOST,
      other: false,
      more: (anchors) => !anchors.includes(''),
      takes: (anchor, others) => others.length === 0 || (anchor !== '' && !others.includes('')),
      gone: (anchor) => !ok(anchor),
      hand,
      settle() {
        const now = hand.read();
        const next = now.map((one) => ({ ...one, anchor: filled(one.anchor) }));
        if (next.some((one, n) => one.anchor !== now[n]!.anchor)) hand.write(next);
      },
      now: (anchor, keeping) => (keeping ? anchor : filled(anchor)),
    },
  });
  const { store } = comments;
  /** 说过「没了」的那一句。 */
  let told: string | null = null;

  function hide(hidden: boolean): void {
    try {
      localStorage.setItem(MARKS_KEY, hidden ? '1' : '0');
    } catch {
      // 记不下就只管这一次。
    }
    state.set({ hidden });
  }
  /** 没写完的、正写着的每一处换成 `to` 说的；字和卡片还是那一张。`only`：只换正写着的这一句。 */
  function reword(to: (anchor: string) => string, only = false): void {
    const { drafts, open } = store.getState();
    const each = new Map([...drafts, ...(open ? [open] : [])].map((one) => [one.id, one]));
    const now = new Map([...each.values()].map((one) => {
      const next = one.places.map((place) => ({ ...place, anchor: only && one.id !== open?.id ? place.anchor : to(place.anchor) }));
      if (next.every(({ anchor }, n) => anchor === one.places[n]!.anchor)) return [one.id, one];
      const [anchor, ...others] = next.map((place) => place.anchor);
      const { others: _, ...rest } = one;
      return [one.id, { ...rest, places: next, anchor: anchor!, ...(others.length > 0 ? { others } : {}) }];
    }));
    const next = open ? now.get(open.id)! : open;
    if (next !== open || drafts.some((one) => now.get(one.id) !== one)) store.setState({ drafts: drafts.map((one) => now.get(one.id)!), open: next, draft: next && next.anchor });
  }

  /** 正在「请助手做」里开着的那一份。 */
  let holding: Said | null = null;
  const unheardAt = (anchor: string): boolean => state.get().unheard && holding !== null && [holding.anchor, ...holding.others ?? []].some((one) => places.same(one, anchor));
  const held = (anchor: string): boolean => {
    const own = holding && store.getState().drafts[comments.wordsIndex(store.getState(), holding.anchor, holding.others)];
    return own?.anchor === anchor;
  };
  const watchers = new Set<() => void>();
  const tell = (): void => {
    for (const watcher of [...watchers]) watcher();
  };
  const marked = (): boolean => {
    const { threads, showResolved, drafts, draft } = store.getState();
    return threads.some((one) => one.messages.length > 0 && (one.status === 'open' || showResolved) && !comments.isWhole(one))
      || drafts.some((one) => !comments.isWholeAnchor(one.anchor) && !held(one.anchor) && !(draft !== null && comments.draftIndex([one], draft) === 0));
  };
  const talk: TalkDesk = {
    state() {
      const { available, listed, listOpen, threads } = store.getState();
      return { available, ready: listed, open: listOpen, count: threads.filter((one) => one.status === 'open' && one.messages.length > 0).length, replies: agentReplies(threads), hidden: state.get().hidden, marked: marked() };
    },
    subscribe(watcher) {
      watchers.add(watcher);
      return () => watchers.delete(watcher);
    },
    toggle: (on = !store.getState().listOpen) => store.getState().setListOpen(on),
    latest() {
      const thread = latestReplied(store.getState().threads);
      if (!thread || comments.isWhole(thread)) return false;
      comments.show(thread);
      return true;
    },
    hide,
  };
  const stops = [
    store.subscribe((now, before) => {
      if ((now.active !== null && now.active !== before.active) || (now.draft && now.draft !== before.draft)) {
        opened();
        if (state.get().hidden) hide(false);
      }
      // 自己刚说完的那句会自动打开，人没有要回哪儿去，正听着的不动它。
      if (now.active !== null && now.active !== before.active && !now.activeByItself) {
        const thread = now.threads.find((one) => one.id === now.active);
        const all = thread ? comments.placesOf(thread) : [];
        const there = (all.find((one) => one.id === now.activeAt && ok(one.anchor)) ?? all.find((one) => ok(one.anchor)))?.anchor;
        if (there !== undefined) recall(there);
      }
      tell();
    }),
    state.subscribe(tell),
    watchAgentStatus(caps.agent, ({ available, name, wakesIdle }) => state.set({ agent: { available, name, ...(wakesIdle === undefined ? {} : { wakesIdle }) } })),
    () => comments.stop(), shelf.stop,
  ];
  void comments.start(caps.comments);

  return {
    comments, state, talk,
    talking() {
      const { open, threads, active } = store.getState();
      const thread = open ? null : threads.find((one) => one.id === active);
      return (open?.places ?? (thread ? comments.placesOf(thread) : [])).map((one) => one.anchor);
    },
    heardFor({ anchor, others }) {
      const now = store.getState();
      const hearing = places.hearing(filled(now.drafts[comments.wordsIndex(now, anchor, others)]?.anchor ?? anchor));
      return hearing ? places.heard(hearing) : '';
    },
    unheard() {
      if (holding) return state.set({ unheard: true });
      reword((anchor) => {
        const said = peek(anchor);
        if (!said) return anchor;
        const { hear: _, ...rest } = said;
        return anchorOf(rest);
      }, true);
    },
    held,
    panelOf: shelf.panelOf, taken: shelf.taken,
    back: (n) => void restore.go(n),
    hold(at) {
      if (JSON.stringify(at) === JSON.stringify(holding)) return;
      holding = at;
      if (state.get().unheard) state.set({ unheard: false });
      tell();
    },
    carry(to) {
      reword(to);
      comments.picks!.check();
      const { open } = store.getState();
      const lost = open?.places.length === 1 ? places.lost(open.places[0]!.anchor) : null;
      if (lost && open!.id !== told) say(lost);
      told = lost ? open!.id : null;
    },
    dismiss() {
      const { draft, active, gone, setDraft, setActive, dismissGone } = store.getState();
      if (draft) setDraft(null); // 整首的那个框长在列表上，不在这里收
      else if (active !== null) setActive(null);
      else if (gone) dismissGone();
      else return false;
      return true;
    },
    putAway() {
      const { setDraft, setActive } = store.getState();
      setDraft(null);
      setActive(null);
    },
    stop() {
      for (const stop of stops) stop();
      watchers.clear();
    },
  };
}
