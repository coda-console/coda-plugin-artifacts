// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 参数上的批注：线程、卡片、草稿、列表都是 editor-kit 的（和白板、文档同一套），这里管的是清单这一侧：
 * 每条挂在哪一行、行尾摆什么标记、开着的卡片贴着哪一行。画出来在 TalkView.tsx 和 list.ts。
 */
import { createComments, createRestorePoints, localDrafts, watchAgentStatus, type CommentsController } from '@openartifactsai/editor-kit';
import type { AgentCapability, CommentsCapability, CommentThread, HistoryCapability, PanelShelf } from '@openartifactsai/runtime';
import { toast } from '@openartifactsai/ui';
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import { keysOf, labelOf, sameKeys } from './anchors.ts';

const HIDDEN_KEY = 'coda-artifacts-tune-hide-marks';
const GONE = '这个参数已经不在了';

/** 行尾的标记：有还没采纳的面板是滑杆形，点它开面板；别的是气泡形，点它开线程。`draft`：写了一半还没发。 */
export interface Mark { kind: 'tune' | 'talk' | 'draft'; id: string; /** 挂在哪一条批注上；草稿没有。 */ thread: string; label: string; fresh: boolean; done: boolean }

export interface TalkLayout {
  /** 卡片贴着的那一行，从叠在清单上的那一层的左上角算；`null`：说的是整份，或参数没了。 */
  spot: { left: number; top: number; width: number; height: number } | null;
  hidden: boolean;
  agent: { available: boolean; name: string; wakesIdle?: boolean };
}

export interface TalkHost {
  scope: string;
  comments: CommentsCapability;
  agent: AgentCapability | null;
  history: HistoryCapability | null;
  useHistoryAvailable(): boolean;
  preview(n: number): Promise<void> | void;
  /** 清单上现在有没有这个参数。 */
  has(name: string): boolean;
  /** 让这一行看得见。 */
  reveal(name: string): void;
  shelf(): PanelShelf | null;
  openPanel(id: string): void;
  /** 点了批注里的链接。 */
  openLink(href: string): void;
  /** 标记、开着的卡片变了。 */
  changed(): void;
}

export interface Talk {
  readonly comments: CommentsController<string>;
  readonly layout: UseBoundStore<StoreApi<TalkLayout>>;
  /** 每一行的标记：参数名 → 标记。`all` 连藏起来的也算上，`marks` 是要画的。 */
  all(): ReadonlyMap<string, Mark>;
  marks(): ReadonlyMap<string, Mark>;
  press(mark: Mark): void;
  /** 对这几个参数说一句。 */
  say(anchor: string): void;
  /** 开着的卡片说的是哪几个参数；没开着是 `null`。 */
  about(): readonly string[] | null;
  gone(thread: CommentThread): boolean;
  hide(on: boolean): void;
  place(spot: TalkLayout['spot']): void;
  stop(): void;
}

const stored = (): boolean => {
  try {
    return localStorage.getItem(HIDDEN_KEY) === '1';
  } catch {
    return false;
  }
};

export function createTalk(host: TalkHost): Talk {
  const layout = create<TalkLayout>()(() => ({ spot: null, hidden: stored(), agent: { available: false, name: '助手' } }));
  const restore = createRestorePoints({
    comments: () => host.comments, history: () => host.history, useHistoryAvailable: host.useHistoryAvailable, preview: host.preview, notify: (message) => toast.add(message),
  });
  /** 挂在哪一行：还在的头一个。 */
  const rowOf = (anchor: string): string | undefined => keysOf(anchor).find(host.has);
  const orphan = (anchor: string): boolean => anchor !== '' && rowOf(anchor) === undefined;

  const comments: CommentsController<string> = createComments<string>({
    notify: (message) => toast.add(message),
    parse: (anchor) => anchor,
    serialize: (anchor) => anchor,
    label: labelOf,
    state: (anchor) => (orphan(anchor) ? 'orphaned' : 'ok'),
    stateNote: (state) => (state === 'orphaned' ? GONE : null),
    reveal(anchor) {
      const row = rowOf(anchor);
      if (row !== undefined) host.reveal(row);
    },
    canComment: () => true,
    canSendToAgent: () => layout.getState().agent.available,
    agentName: () => layout.getState().agent.name,
    agentWakesIdle: () => layout.getState().agent.wakesIdle,
    useThreadItems: (thread) => restore.useItems(thread, () => comments.store.getState().setActive(null)),
    openPanel: host.openPanel,
    openLink: host.openLink,
    noun: '参数文件',
    wholeArtifact: () => '',
    same: sameKeys,
    draftStore: () => localDrafts(host.scope),
  });
  const { store } = comments;
  void comments.start(host.comments);
  const stops = [
    () => comments.stop(),
    watchAgentStatus(host.agent, ({ available, name, wakesIdle }) => layout.setState({ agent: { available, name, ...(wakesIdle === undefined ? {} : { wakesIdle }) } })),
    store.subscribe((state, before) => {
      const same = state.threads === before.threads && state.active === before.active && state.draft === before.draft && state.drafts === before.drafts && state.showResolved === before.showResolved;
      if (!same) host.changed();
    }),
  ];

  function all(): Map<string, Mark> {
    const out = new Map<string, Mark>();
    const { threads, active, draft, drafts, showResolved } = store.getState();
    const put = (anchor: string, mark: Mark): void => {
      const row = rowOf(anchor);
      if (row !== undefined && !out.has(row)) out.set(row, mark);
    };
    // 一行一颗：先是还没采纳的面板，再是写了一半的，再是批注，新的在前。
    for (const panel of host.shelf()?.panels ?? []) {
      const thread = threads.find((one) => one.id === panel.thread);
      if (!panel.adopted && thread?.status !== 'resolved') put(thread?.anchor ?? panel.anchor, { kind: 'tune', id: panel.id, thread: panel.thread, label: `调整 · ${panel.title}`, fresh: !panel.seen, done: false });
    }
    for (const one of drafts) if (one.anchor !== '' && one.anchor !== draft) put(one.anchor, { kind: 'draft', id: one.anchor, thread: '', label: '批注草稿', fresh: false, done: false });
    for (const thread of threads.toReversed()) {
      const done = thread.status === 'resolved';
      if (thread.messages.length > 0 && (!done || showResolved || thread.id === active)) put(thread.anchor, { kind: 'talk', id: thread.id, thread: thread.id, label: `批注 · ${thread.label}${done ? '（已处理）' : ''}`, fresh: false, done });
    }
    return out;
  }

  return {
    comments,
    layout,
    all,
    marks: () => (layout.getState().hidden ? new Map() : all()),
    press({ kind, id }) {
      const { active, setActive, setDraft } = store.getState();
      if (kind === 'draft') return setDraft(id);
      // 开着的卡片先收：标记带 `data-ca-keep`，外框不替它收。
      setActive(kind === 'talk' && active !== id ? id : null);
      if (kind === 'tune') host.openPanel(id);
    },
    say: (anchor) => store.getState().setDraft(anchor),
    about() {
      const { draft, active, threads } = store.getState();
      const anchor = draft ?? threads.find((one) => one.id === active)?.anchor;
      return anchor === undefined || anchor === '' ? null : keysOf(anchor);
    },
    gone: (thread) => orphan(thread.anchor),
    hide(on) {
      try {
        localStorage.setItem(HIDDEN_KEY, on ? '1' : '0');
      } catch {
        // 记不下就只管这一次。
      }
      layout.setState({ hidden: on });
      host.changed();
    },
    place(spot) {
      const was = layout.getState().spot;
      if (was === spot || (was && spot && was.left === spot.left && was.top === spot.top && was.width === spot.width && was.height === spot.height)) return;
      layout.setState({ spot });
    },
    stop() {
      restore.reset();
      for (const stop of stops) stop();
    },
  };
}
