// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 批注跟着正文走，停手并且存下之后把该换的锚存回去。不碰页面，随机测试直接用；指着哪一段由 {@link createTracker} 算。 */
import type { CommentThread, TextHunk, TextRange, TextTools } from '@openartifactsai/runtime';
import { createTracker, type Entry } from './tracker.ts';

/** 停手这么久、又已经存下了，才核对锚（毫秒）。 */
export const SETTLE_MS = 600;
/** 没连上模块、锚没存上，过这么久再试（毫秒），连着没连上就越等越久：重新连上时批注和正文都可能没有新的变化，不能等它们来提醒。 */
const RETRY_MS = [1_000, 2_000, 5_000, 15_000];
/** 没发出去的草稿在标记和锚跟踪里的名字（按它起笔时的锚）；线程用自己的编号。 */
export const draftSlot = (anchor: string): string => `draft:${anchor}`;
/** 名字是草稿的：它的锚；是线程的回答 `null`。 */
export const draftOf = (id: string): string | null => (id.startsWith('draft:') ? id.slice('draft:'.length) : null);

export interface KeeperHost {
  tools: TextTools;
  text(): string;
  threads(): readonly CommentThread[];
  /** 换掉一条线程的锚；`from` 是原来的，已经不是它了就不换。 */
  move(thread: CommentThread, to: string, from: string): Promise<unknown>;
  /** 核对过一遍。 */
  onSettled(): void;
  clock?: { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(handle: never): void };
}

export interface Keeper {
  /** 现在有哪几条：线程，和还没发出去的草稿（它们起笔时的锚）。 */
  hold(drafts: readonly string[]): void;
  /** 正文改了这几处；`before` 取改之前的正文。 */
  moved(hunks: readonly TextHunk[], byPerson: boolean, before: () => string): void;
  /** 文件里已经是编辑器里这份。 */
  saved(): void;
  at(id: string): TextRange | null;
  /** {@link at} 是凭相近的字猜的。 */
  guessed(id: string): boolean;
  /** 按现在的字给它建锚；没有指着的字、说不准是哪几个字回答 `null`（用原来的锚）。 */
  anchorOf(id: string): string | null;
  /** 照 `anchor` 发出去的那份草稿成了这条线程。 */
  became(id: string, anchor: string): void;
  stop(): void;
}

export function createKeeper({ tools, text, threads, move, onSettled, clock = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (handle) => clearTimeout(handle) } }: KeeperHost): Keeper {
  const tracker = createTracker(tools);
  let held: Record<string, string> = {}; // 现在的草稿
  const sent = new Map<string, { id: string; from: string | null }>(); // 按草稿现在的位置建的锚 → 哪份草稿
  const born = new Map<string, { id: string; from: string | null }>(); // 线程编号 → 它原来是哪份草稿
  let settling: unknown = null;
  let clean = true; // 这一页的字都在文件里
  let again = false; // 有锚没存上、刚从草稿接过来、或送来的锚指到了别处：批注下次有变化时再核对一遍
  let missed = 0; // 连着几次没连上模块
  let stopped = false;
  const wait = (): void => {
    if (settling !== null) clock.clearTimeout(settling as never);
    settling = null;
  };
  const settle = (ms = SETTLE_MS): void => {
    wait();
    settling = clock.setTimeout(() => {
      settling = null;
      for (const { id, from, to } of tracker.settle(text())) {
        const thread = threads().find((one) => one.id === id);
        // 草稿的锚交的时候再建。存不上不打扰人：这一页照样跟得上。别处先挪了的，批注再有变化时、下次停手时再试；没连上的过一会儿自己再试。
        if (thread?.status !== 'open') continue;
        move(thread, to, from).then(() => (missed = 0), (error: unknown) => {
          tracker.unsaved(id);
          again = true;
          if ((error as { code?: string } | null)?.code !== 'unavailable' || stopped || settling !== null) return;
          settle(RETRY_MS[Math.min(missed, RETRY_MS.length - 1)]);
          missed += 1;
        });
      }
      onSettled();
    }, ms);
  };
  return {
    hold(drafts) {
      const entries = threads().filter((one) => one.anchor !== '').map(({ id, anchor }): Entry => {
        const one = tracker.has(id) ? undefined : sent.get(anchor) ?? born.get(id);
        // 草稿的位子可能已经换成了下一条。
        return { id, anchor, was: one && held[one.id] === one.from ? one.id : null };
      });
      if (entries.some((one) => one.was)) again = true;
      // 整份的草稿（空串）不指着哪段字。
      const begun = drafts.filter((anchor) => anchor !== '');
      for (const anchor of begun) entries.push({ id: draftSlot(anchor), anchor, slot: true });
      if (tracker.hold(entries, text())) again = true;
      held = Object.fromEntries(begun.map((anchor) => [draftSlot(anchor), anchor]));
      if (again && clean) {
        again = false;
        settle();
      }
    },
    moved(hunks, byPerson, before) {
      // 又打字了：等这几个字也存下再核对，锚不能走到文件前面去。
      if (byPerson) {
        clean = false;
        wait();
      }
      tracker.moved(hunks, byPerson, text, before);
      // 别处的改动模块自己会跟着换锚；这一页照改之前的字刚写下的批注，它换的时候还没有。
      if (!byPerson && clean) settle();
    },
    saved() {
      clean = true;
      settle();
    },
    at: (id) => tracker.at(id),
    guessed: (id) => tracker.guessed(id),
    anchorOf(id) {
      const range = tracker.certain(id, text());
      if (!range) return null;
      const anchor = tools.anchor(text(), range, held[id]);
      sent.set(anchor, { id, from: held[id] ?? null });
      return anchor;
    },
    became(id, anchor) {
      const one = sent.get(anchor);
      if (!one || held[one.id] !== one.from) return;
      born.set(id, one);
      // 列表先到了，而模块跟着别处的改动换过它的锚：没认出它就是这份草稿。
      if (tracker.adopt(id, one.id)) again = true;
    },
    stop() {
      stopped = true;
      wait();
    },
  };
}
