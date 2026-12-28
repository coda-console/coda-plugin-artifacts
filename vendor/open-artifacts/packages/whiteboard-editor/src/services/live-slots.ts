// 已修改（Coda Artifacts）：新增文件。同时真的在跑的文件大卡有几张：发名额。见 vendor/open-artifacts/CHANGES.md。
/**
 * 网页卡片真的跑起来要占内存，一块板上同时只跑几张，别的先是静的样子。
 *
 * - 看得见的卡片来排（{@link Slots.offer}），满 READY_MS 才算数：扫过去的不起跑。有空位就发，离屏幕中间近的先；没空位等着，不抢正在跑的。
 * - 人点了「换它跑」（{@link Slots.run}）：先收回最久没点过的那一张，马上给它。
 * - 上次跑死过的、跑着被停掉的不再自动发，等人点；内容换了就又算新的。停没停着记在 `embed-control.ts`，
 *   这里不另存：卡片离开画面再回来重新来排时，由它带着来。
 * - 人点「仍要运行」给的许可只管那一份内容的一次起跑：起跑时用掉（{@link Slots.spend}），换了内容、名额没了就作废。
 * - 只管文件大卡，板上原来的网页卡片（`html` 元素）不算。
 *
 * 和格式、和页面都无关，所以能单测。
 */
import { create } from 'zustand';
import type { ElementId } from '@openartifactsai/whiteboard-core';
import type { StartClock } from '@openartifactsai/editor-kit/frame/start';

/** 进来满这么久才起跑，毫秒。 */
export const READY_MS = 150;

export interface Slots {
  /** 这张卡有东西可跑，`key` 认是哪一份内容。换了内容再叫一次，名额还在。`refused`：这一份现在停着，来排也只等人点，不发、已有的收回。 */
  offer(id: ElementId, key: string, refused?: boolean): void;
  /** 走了，或没东西可跑了。 */
  withdraw(id: ElementId): void;
  /** 人点到了它。 */
  touch(id: ElementId): void;
  /** 这一份别再自动跑；让出名额。 */
  refuse(id: ElementId, key: string): void;
  /** 人要它跑。没在排的回答 false。 */
  run(id: ElementId): boolean;
  /** 这一份要起跑了：人点过「仍要运行」吗。问过就用掉。 */
  spend(id: ElementId, key: string): boolean;
  /** 在排的里，这一份（不给 `key` 是它现在的那一份）是不是要等人点。 */
  refused(id: ElementId, key?: string): boolean;
  has(id: ElementId): boolean;
  /** 这里根本跑不了：不用再省着发，让每张卡自己说。 */
  unlimited(): void;
  close(): void;
}

interface Card {
  key: string;
  ready: boolean;
  timer: unknown;
  refused: boolean;
  runs: boolean;
  /** 人对现在这一份点了「仍要运行」，还没起跑。 */
  forced: boolean;
  /** 第几次点到、发到的，越小越久。没点过的排在点过的前面。 */
  touched: number;
  given: number;
}

/** `most`：最多几张；`far(id)`：离屏幕中间多远；`tell`：谁有名额变了。 */
export function createSlots({ most, far, clock, tell }: { most: number; far: (id: ElementId) => number; clock: StartClock; tell: (slots: ReadonlySet<ElementId>) => void }): Slots {
  const cards = new Map<ElementId, Card>();
  let limit = most;
  let count = 0;
  const running = (): [ElementId, Card][] => [...cards].filter(([, card]) => card.runs);
  const say = (): void => tell(new Set(running().map(([id]) => id)));
  const give = (card: Card, forced: boolean): void => {
    Object.assign(card, { runs: true, forced, refused: false, given: (count += 1) });
  };
  const take = (card: Card): void => {
    Object.assign(card, { runs: false, forced: false });
  };
  /** 有空位就发。回答变没变。 */
  const fill = (): boolean => {
    const free = limit - running().length;
    if (free <= 0) return false;
    const next = [...cards].filter(([, card]) => card.ready && !card.refused && !card.runs).map(([id, card]) => ({ card, at: far(id) })).sort((a, b) => a.at - b.at).slice(0, free);
    for (const { card } of next) give(card, false);
    return next.length > 0;
  };
  return {
    offer(id, key, refused = false) {
      const old = cards.get(id);
      if (old) {
        if (old.key === key) return;
        const loses = refused && old.runs;
        if (loses) take(old);
        Object.assign(old, { key, refused, forced: false });
        if (fill() || loses) say();
        return;
      }
      const card: Card = { key, ready: false, timer: null, refused, runs: false, forced: false, touched: 0, given: 0 };
      card.timer = clock.setTimeout(() => {
        card.timer = null;
        card.ready = true;
        if (fill()) say();
      }, READY_MS);
      cards.set(id, card);
    },
    withdraw(id) {
      const card = cards.get(id);
      if (!card) return;
      if (card.timer !== null) clock.clearTimeout(card.timer);
      cards.delete(id);
      if (!card.runs) return;
      fill();
      say();
    },
    touch(id) {
      const card = cards.get(id);
      if (card) card.touched = count += 1;
    },
    refuse(id, key) {
      const card = cards.get(id);
      if (!card || card.key !== key || card.refused) return;
      card.refused = true;
      if (!card.runs) return;
      take(card);
      fill();
      say();
    },
    run(id) {
      const card = cards.get(id);
      if (!card) return false;
      card.touched = count += 1;
      if (card.runs) return true;
      const others = running().sort(([, a], [, b]) => a.touched - b.touched || a.given - b.given);
      for (const [, one] of others.slice(0, Math.max(0, others.length + 1 - limit))) take(one);
      give(card, card.refused);
      say();
      return true;
    },
    spend(id, key) {
      const card = cards.get(id);
      if (card?.key !== key || !card.forced) return false;
      card.forced = false;
      return true;
    },
    refused(id, key) {
      const card = cards.get(id);
      return card !== undefined && card.refused && (key ?? card.key) === card.key;
    },
    has: (id) => cards.has(id),
    unlimited() {
      if (limit === Infinity) return;
      limit = Infinity;
      if (fill()) say();
    },
    close() {
      for (const { timer } of cards.values()) if (timer !== null) clock.clearTimeout(timer);
      cards.clear();
    },
  };
}

/** 现在谁有名额。 */
export const useSlots = create<{ slots: ReadonlySet<ElementId> }>()(() => ({ slots: new Set() }));
