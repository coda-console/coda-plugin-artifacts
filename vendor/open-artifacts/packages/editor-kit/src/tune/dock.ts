// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 调整面板接到界面外框上，和格式无关的那一半：右上的数、临时的一块里开哪一块、面板什么时候开什么时候关。
 *
 * 面板跟着「那一块开没开」走：开着且停在哪一块，就开着哪一块（画面上是它的效果）；块收起、换别的块、换一块，
 * 就把原来的关掉（效果收起，取值留着）。来新的只改数和点，不叫 `chrome.open`。
 *
 * 不碰页面，里头画什么在 `collab/TuneDock.tsx`。
 */
import type { CommentDelivery, CommentThread, PanelShelf, Proposal, ProposalInputs } from '@openartifactsai/runtime';
import type { Block, Chrome, Mount, Rect } from '../chrome/index.ts';
import type { DraftStore } from '../collab/comments.ts';
import { newCommentOperation } from '../collab/operation.ts';
import { movedSince, type Asides, type PanelState } from '../proposals.ts';
import { panelBody, wishOf, type Redo, type TuneBody } from './body.ts';
import { firstPanel, keptPanel, pickedOf, tabsOf, tuneCount, type Picked } from './pick.ts';

/** 开着的那一块面板。 */
export interface DockPanel {
  /** 这一块停了，再拨、采纳都不起作用：说给人的那一句。没这回事的格式不给。 */
  ended?(): string | null;
  state(): PanelState;
  enabled(control: string, inputs: ProposalInputs): boolean;
  /** 上一次采纳改的地方现在还是那样。 */
  stands(): boolean;
  /** 停着的取值在现在的内容上有没有改动（只算不画）；`null`：这会儿算不出来。 */
  restChanges(): Promise<boolean | null>;
  set(control: string, value: unknown): void;
  preset(inputs: ProposalInputs): void;
  hold(on: boolean): void;
  /** 指针停在一个选项上：换成它会怎样，先画出来（`null`：离开了）。画不了先看的格式不给。 */
  peek?(inputs: ProposalInputs | null): void;
  /** 指针停在一个控件的名字上：描出它管着哪几样（`null`：离开了）。`tap`：手指点的，亮一下。 */
  name?(control: string | null, tap?: boolean): void;
  /** 接着的那次 `set`、`preset` 是手指点出来的：画出来以后亮一下差在哪。 */
  tapped?(): void;
  /** 去看这样拨出的毛病在哪。 */
  seek?(): void;
  /** 眼前这一会儿要说的几句。 */
  asides?(): Asides | undefined;
  adopt(): void;
  reset(): void;
  /** 收起效果，取值留着。 */
  close(): void;
}

/** 格式交给接线的东西。 */
export interface DockSource {
  /** 面板清单、面板的取值、批注、选中、能不能改，任何一样变了就叫。 */
  subscribe(changed: () => void): () => void;
  /** `undefined`：这个宿主没有面板（不摆「调整」）；`null`：还没读到。 */
  shelf(): PanelShelf | null | undefined;
  /** 说的是选中那样东西的批注。 */
  selected(): ReadonlySet<string>;
  proposal(id: string): Proposal | undefined;
  threads(): readonly CommentThread[];
  /** 每条批注最近一次交出的下场（没有就不分是没送到还是没听到回音）。 */
  delivery?(): Readonly<Record<string, CommentDelivery>>;
  canEdit(): boolean;
  canComment(): boolean;
  /** 内容现在是第几版。 */
  version(): number | undefined;
  /** 内容：变了就换一个值。 */
  content(): unknown;
  open(id: string): DockPanel | null;
  /** 人看过这一块了（所有设备上的蓝点都灭）。 */
  see(id: string): void;
  /** 请助手照现在的重做；回有没有送到。 */
  redo(id: string): Promise<boolean>;
  recipient?(): string | undefined;
  /** 批注处理掉的面板：停着的取值不要了。 */
  forget(ids: readonly string[]): void;
  /** 还没有面板时说的一句话（记成一条要面板的批注并发给助手）；没记成回 `false`。`operation`：这句话的编号，没记成再交还是它。 */
  wish(text: string, operation: string): Promise<boolean>;
  /** 还没发的那句话存在哪。 */
  wishDraft?: DraftStore;
  /** 交过一次、还没成的那句话的编号存在哪。 */
  wishNumber?: DraftStore;
  resend(thread: string): void;
  /** 去那条批注。 */
  goThread(thread: string): void;
  /** 弹成小窗时别盖住的地方（页面坐标）。 */
  avoid?(id: string): Rect | null;
  /** 不知道采纳写进去没有时说什么。 */
  unsure: string;
}

export interface TuneDock {
  body(): TuneBody;
  /** 现在开着哪一块面板（块没开、还没有面板时 `null`）。 */
  current(): string | null;
  /** `body()` 可能变了就叫。 */
  watch(changed: () => void): () => void;
  input(control: string, value: unknown): void;
  preset(inputs: ProposalInputs): void;
  hold(on: boolean): void;
  peek(inputs: ProposalInputs | null): void;
  name(control: string | null, tap?: boolean): void;
  tapped(): void;
  seek(): void;
  adopt(): void;
  reset(): void;
  redo(): void;
  thread(thread: string): void;
  wish(text: string): Promise<boolean>;
  writeWish(text: string): void;
  resend(thread: string): void;
  /** 打开「调整」这一块，停在 `id` 上。 */
  open(id?: string): void;
  destroy(): void;
}

/** 存下的编号和它那句话，读不出来当没有。 */
function readNumber(kept: string | null): { text: string; operation: string } | null {
  try {
    const { text, operation } = JSON.parse(kept ?? '{}') as { text?: unknown; operation?: unknown };
    return typeof text === 'string' && typeof operation === 'string' ? { text, operation } : null;
  } catch {
    return null;
  }
}

export function tuneDock(chrome: Pick<Chrome, 'assistant' | 'block' | 'open' | 'went' | 'motion' | 'state'>, source: DockSource, content: Mount): TuneDock {
  const watchers = new Set<() => void>();
  let current: Picked | null = null;
  /** 上次开着的那一块。 */
  let last: Picked | null = null;
  let opened: { id: string; panel: DockPanel } | null = null;
  /** 交给外框的那一块长什么样：没变不重交。 */
  let face: string | null = null;
  let listed: readonly string[] = [];
  /** 这一页已经告诉过宿主看过了的。 */
  const seen = new Set<string>();
  const redos = new Map<string, Redo>();
  const redoKey = (id: string): string => JSON.stringify([id, source.recipient?.()]);
  /** 「内容变过没有」照哪份内容、算出来是什么。 */
  let rest: { id: string; content: unknown; value: boolean | null } | null = null;
  let sending = false;
  let wishText = source.wishDraft?.read() ?? '';
  /** 交过一次、还没成的那句话和它的编号：字一样才接着用（别的页可能改过字）。 */
  let numbered = readNumber(source.wishNumber?.read() ?? null);
  const number = (next: typeof numbered): void => {
    if (next === numbered) return;
    numbered = next;
    source.wishNumber?.write(next && JSON.stringify(next));
  };
  let wishFailed = false;
  let held = false;
  let updating = false;
  let again = false;
  let gone = false;

  const notify = (): void => {
    for (const watcher of [...watchers]) watcher();
  };
  const threadOf = (id: string): CommentThread | undefined => source.threads().find((one) => one.id === id);

  const block: Omit<Block, 'tabs' | 'current'> = {
    content,
    pick(id) {
      const found = source.shelf()?.panels.find((panel) => panel.id === id);
      if (!found) return;
      current = pickedOf(found);
      update();
    },
    avoid: () => (current ? (source.avoid?.(current.id) ?? null) : null),
  };

  const offer = (shelf: PanelShelf | null): void => {
    const tabs = tabsOf(shelf?.panels ?? []);
    const next = JSON.stringify([tabs, current?.id]);
    if (next === face) return;
    face = next;
    chrome.block('tune', { ...block, tabs, ...(current ? { current: current.id } : {}) });
  };

  const close = (): void => {
    const was = opened;
    opened = null;
    if (held) {
      held = false;
      chrome.motion.hold(false);
    }
    was?.panel.close();
  };

  /** 「内容变过」要不要重算：面板给了以后内容动过、人没按着滑杆、也不是停在立着的采纳上时才算。 */
  const lookAtRest = (): void => {
    if (!opened) return;
    const { id, panel } = opened;
    const proposal = source.proposal(id);
    if (!proposal) return;
    const state = panel.state();
    // 拨过控件的照样看（停着的取值算的是没拨时会改什么，只算不画）；正按着滑杆的等松手。
    if (state.busy || held) return;
    if (!movedSince(proposal, source.version()) || (state.adopted !== null && panel.stands())) {
      rest = { id, content: source.content(), value: false };
      return;
    }
    const of = source.content();
    if (rest?.id === id && rest.content === of) return;
    const mine = (rest = { id, content: of, value: rest?.id === id ? rest.value : null });
    void panel.restChanges().then((value) => {
      if (rest !== mine) return;
      // 这会儿算不出来：下回有动静再算。
      if (value === null) rest = { ...mine, content: Symbol('again') };
      else if (mine.value !== value) {
        mine.value = value;
        notify();
      }
    });
  };

  const once = (): void => {
    const shelf = source.shelf();
    if (shelf === undefined) {
      close();
      current = null;
      chrome.assistant({ tune: null, comments: { count: 0 } });
      if (face !== null) chrome.block('tune', null);
      face = null;
      return;
    }
    const panels = shelf?.panels ?? [];
    if (shelf) {
      const now = panels.map((panel) => panel.id);
      const resolved = listed.filter((id) => !now.includes(id) && threadOf(source.proposal(id)?.thread ?? '')?.status === 'resolved');
      if (resolved.length > 0) source.forget(resolved);
      listed = now;
    }
    const open = chrome.state.get().block === 'tune';
    current = (open ? keptPanel(current, panels) : null) ?? firstPanel(panels, { selected: source.selected(), last });
    // 先收起上一块，再开这一块：同时最多一块画着效果。
    if (opened && (!open || opened.id !== current?.id)) close();
    if (open && current && !opened) {
      const panel = source.open(current.id);
      if (panel) opened = { id: current.id, panel };
      last = current;
    }
    chrome.assistant({ tune: tuneCount(shelf), comments: { count: 0 } });
    offer(shelf);
    if (opened) {
      const found = panels.find((panel) => panel.id === opened!.id);
      if (found && !found.seen && !seen.has(found.id)) {
        seen.add(found.id);
        source.see(found.id);
      }
    }
    lookAtRest();
  };

  /** 办事途中又有变化（开面板本身就会改状态）：办完再看一遍，不叠着办。 */
  function update(): void {
    if (gone) return;
    if (updating) {
      again = true;
      return;
    }
    updating = true;
    try {
      let rounds = 0;
      do {
        again = false;
        once();
      } while (again && (rounds += 1) < 8);
    } finally {
      updating = false;
    }
    notify();
  }

  const stops = [source.subscribe(update), chrome.state.subscribe(update)];
  update();

  return {
    body() {
      const shelf = source.shelf();
      if (!shelf) return { kind: 'loading' };
      if (shelf.panels.length === 0) {
        return { kind: 'empty', wish: sending ? { thread: null, state: 'sending' } : wishOf(source.threads(), shelf, source.delivery?.()), readOnly: !source.canComment(), text: wishText, failed: wishFailed };
      }
      const proposal = opened && source.proposal(opened.id);
      if (!opened || !proposal) return { kind: 'loading' };
      const { id, panel } = opened;
      return panelBody({
        proposal,
        thread: threadOf(proposal.thread),
        state: panel.state(),
        asides: panel.asides?.(),
        stands: panel.stands(),
        restChanges: rest?.id === id ? rest.value : null,
        version: source.version(),
        redo: redos.get(redoKey(id)) ?? 'idle',
        canEdit: source.canEdit(),
        ended: panel.ended?.() ?? null,
        unsure: source.unsure,
        enabled: (control, inputs) => panel.enabled(control, inputs),
      });
    },
    current: () => opened?.id ?? null,
    watch(changed) {
      watchers.add(changed);
      return () => watchers.delete(changed);
    },
    input: (control, value) => opened?.panel.set(control, value),
    preset: (inputs) => opened?.panel.preset(inputs),
    peek: (inputs) => opened?.panel.peek?.(inputs),
    name: (control, tap) => opened?.panel.name?.(control, tap),
    tapped: () => opened?.panel.tapped?.(),
    seek: () => opened?.panel.seek?.(),
    hold(on) {
      if (!opened || held === on) return;
      held = on;
      chrome.motion.hold(on);
      opened?.panel.hold(on);
      if (!on) update();
    },
    adopt: () => opened?.panel.adopt(),
    reset: () => opened?.panel.reset(),
    redo() {
      const id = opened?.id;
      if (!id) return;
      const key = redoKey(id);
      if (redos.get(key) === 'sending') return;
      redos.set(key, 'sending');
      notify();
      void source.redo(id).then((sent): Redo => (sent ? 'sent' : 'failed'), (error: { noEcho?: boolean } | null): Redo => (error?.noEcho ? 'unheard' : 'failed')).then((how) => {
        redos.set(key, how);
        notify();
      });
    },
    thread(thread) {
      // 先让位（窄的时候收掉这一块），再去那条批注。
      chrome.went();
      source.goThread(thread);
    },
    writeWish(text) {
      wishText = text;
      if (numbered && numbered.text !== text.trim()) number(null);
      source.wishDraft?.write(text || null);
      notify();
    },
    async wish(text) {
      const message = text.trim();
      if (!message || sending || !source.canComment()) return false;
      sending = true;
      wishFailed = false;
      notify();
      const mine = numbered?.text === message ? numbered : { text: message, operation: newCommentOperation() };
      number(mine);
      try {
        const sent = await source.wish(message, mine.operation).catch(() => false);
        if (sent && numbered === mine && (!gone || source.wishNumber?.read() === JSON.stringify(mine))) number(null);
        if (sent && wishText.startsWith(text)) {
          const previous = wishText;
          wishText = previous.slice(text.length);
          // Another editor may have reopened the file while this request was in flight.
          if (!gone || source.wishDraft?.read() === previous) source.wishDraft?.write(wishText || null);
        }
        wishFailed = !sent;
        return sent;
      } finally {
        sending = false;
        update();
      }
    },
    resend: (thread) => source.resend(thread),
    open(id) {
      chrome.open('tune', id);
    },
    destroy() {
      for (const stop of stops) stop();
      close();
      gone = true;
      watchers.clear();
      chrome.block('tune', null);
    },
  };
}
