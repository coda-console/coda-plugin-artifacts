// 已修改（Coda Artifacts）：新增文件。从 embed.ts 拆出来的：网页卡片存的状态怎么写进白板。框和口子搬进了 editor-kit 的 frame/。见 vendor/open-artifacts/CHANGES.md。
/**
 * Writing the states embeds save (`boardEmbed.save`) onto the board: one
 * {@link createStateSaver} for all of them, batched, and remembering its own
 * writes so their echoes are not sent back.
 */

import { MAX_HTML_STATE_CHARS, type HtmlElement } from '@openartifactsai/whiteboard-core';
import type { PageState } from '@openartifactsai/editor-kit/frame';
import { canEditBoard } from '../services/actions.ts';
import { updateElements } from '../state/board.ts';

/** How long saves wait for more before writing, in milliseconds. */
export const EMBED_SAVE_DELAY_MS = 400;

/** How many embeds' states one write takes while saves are waiting. */
export const EMBED_SAVES_PER_WRITE = 16;

/** How many of its own writes the saver remembers per embed. */
export const EMBED_OWN_WRITES = 8;

/** Timer functions a saver uses (injectable for tests). */
export interface SaverClock {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** The page's timers as a {@link SaverClock}. */
function systemClock(): SaverClock {
  const timers = new Map<number, ReturnType<typeof setTimeout>>();
  let last = 0;
  return {
    setTimeout(callback, ms) {
      const key = ++last;
      timers.set(
        key,
        setTimeout(() => {
          timers.delete(key);
          callback();
        }, ms),
      );
      return key;
    },
    clearTimeout(handle) {
      if (typeof handle !== 'number') return;
      const timer = timers.get(handle);
      if (timer !== undefined) clearTimeout(timer);
      timers.delete(handle);
    },
  };
}

/** One embed's state to write. */
export type EmbedStateWrite = readonly [id: string, state: string];

/** The board's writes of its embeds' states. */
export interface StateSaver {
  /**
   * Queues an embed's state. When nothing has been written for a while it
   * writes at once; otherwise it waits, and each pause then writes up to
   * {@link EMBED_SAVES_PER_WRITE} embeds' latest states in one board change.
   * A state that is not JSON, or is too long, is dropped.
   */
  save(id: string, state: string): void;
  /** Writes the queued state of one embed now, or of all of them. */
  flush(id?: string): void;
  /** Whether a state is one this saver wrote for the embed (an echo, not someone else's change). */
  isOwnWrite(id: string, state: string | undefined): boolean;
  /** Drops everything queued. */
  cancel(): void;
}

/** Whether a state is JSON the board can keep. */
function isKeepableState(state: string): boolean {
  if (state.length > MAX_HTML_STATE_CHARS) return false;
  try {
    JSON.parse(state);
    return true;
  } catch {
    return false;
  }
}

/** A {@link StateSaver} that writes through `write` (one call per board change). */
export function createStateSaver(write: (writes: readonly EmbedStateWrite[]) => void, delay = EMBED_SAVE_DELAY_MS, clock: SaverClock = systemClock()): StateSaver {
  const queued = new Map<string, string>();
  const own = new Map<string, string[]>();
  let timer: unknown;
  const commit = (writes: readonly EmbedStateWrite[]): void => {
    if (writes.length === 0) return;
    for (const [id, state] of writes) own.set(id, [...(own.get(id) ?? []), state].slice(-EMBED_OWN_WRITES));
    write(writes);
  };
  const take = (count: number): EmbedStateWrite[] => {
    const writes = [...queued].slice(0, count);
    for (const [id] of writes) queued.delete(id);
    return writes;
  };
  // While saves come in, a write every `delay`; quiet once a pause finds nothing queued.
  const pause = (): void => {
    timer = clock.setTimeout(() => {
      timer = undefined;
      if (queued.size === 0) return;
      commit(take(EMBED_SAVES_PER_WRITE));
      pause();
    }, delay);
  };
  return {
    save(id, state) {
      if (!isKeepableState(state)) return;
      if (timer !== undefined) {
        queued.set(id, state);
        return;
      }
      commit([[id, state]]);
      pause();
    },
    flush(id) {
      if (id === undefined) return commit(take(queued.size));
      const state = queued.get(id);
      if (state === undefined) return;
      queued.delete(id);
      commit([[id, state]]);
    },
    isOwnWrite: (id, state) => state !== undefined && (own.get(id)?.includes(state) ?? false),
    cancel() {
      if (timer !== undefined) clock.clearTimeout(timer);
      timer = undefined;
      queued.clear();
    },
  };
}

/** Writes embeds' states for everyone, in one change (not an undo step). */
function writeEmbedStates(writes: readonly EmbedStateWrite[]): void {
  const states = new Map(writes);
  updateElements(states.keys(), (element) => {
    const state = states.get(element.id);
    return element.type === 'html' && state !== undefined && element.state !== state ? { ...element, state } : element;
  }, { history: false });
}

/** The board's one saver of embed states. */
const embedStates = createStateSaver(writeEmbedStates);

/** Writes the states embeds have saved and that still wait. */
export const flushEmbedStates = (): void => embedStates.flush();

/** The state of one embed, as its page is given it. */
export function embedState({ id, state }: HtmlElement): PageState {
  return {
    value: state,
    max: MAX_HTML_STATE_CHARS,
    save(next) {
      if (!canEditBoard()) return false;
      embedStates.save(id, next);
      return true;
    },
    isOwn: (one) => embedStates.isOwnWrite(id, one),
    flush: () => embedStates.flush(id),
  };
}
