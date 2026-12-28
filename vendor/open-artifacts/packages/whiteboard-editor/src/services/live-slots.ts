// 已修改（Coda Artifacts）：新增文件。同时真的在跑的文件大卡有几张：发名额。见 vendor/open-artifacts/CHANGES.md。
/**
 * 网页卡片真的跑起来要占内存，一块板上同时只跑几张，别的先是静的样子。
 *
 * - 看得见的卡片来排（{@link Slots.offer}），满 READY_MS 才算数：扫过去的不起跑。有空位就发，离屏幕中间近的先；没空位等着，不抢正在跑的。
 * - 人点了「换它跑」（{@link Slots.run}）：先收回最久没点过的那一张，马上给它。
 * - 上次跑死过的、跑着被停掉的不再自动发，等人点；内容换了就又算新的。
 * - 只管文件大卡，板上原来的网页卡片（`html` 元素）不算。
 *
 * 和格式、和页面都无关，所以能单测。
 */
import { create } from 'zustand';
import type { ElementId } from '@openartifactsai/whiteboard-core';
import type { StartClock } from '@openartifactsai/editor-kit/frame/start';

/** 进来满这么久才起跑，毫秒。 */
export const READY_MS = 150;

/** `run`：给了名额；`force`：给了，而且是人点了「仍要运行」；没有就是还没轮到。 */
export type Slot = 'run' | 'force';

export interface Slots {
  /** 这张卡有东西可跑，`key` 认是哪一份内容。换了内容再叫一次，名额还在。 */
  offer(id: ElementId, key: string): void;
  /** 走了，或没东西可跑了。 */
  withdraw(id: ElementId): void;
  /** 人点到了它。 */
  touch(id: ElementId): void;
  /** 这一份别再自动跑；让出名额。 */
  refuse(id: ElementId, key: string): void;
  /** 人要它跑。没在排的回答 false。 */
  run(id: ElementId): boolean;
  /** 在排的里，这一份是不是要等人点。 */
  refused(id: ElementId): boolean;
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
  slot: Slot | null;
  /** 第几次点到、发到的，越小越久。没点过的排在点过的前面。 */
  touched: number;
  given: number;
}

/** `most`：最多几张；`far(id)`：离屏幕中间多远；`tell`：谁有名额变了。 */
export function createSlots({ most, far, clock, tell }: { most: number; far: (id: ElementId) => number; clock: StartClock; tell: (slots: ReadonlyMap<ElementId, Slot>) => void }): Slots {
  const cards = new Map<ElementId, Card>();
  let limit = most;
  let count = 0;
  const running = (): [ElementId, Card][] => [...cards].filter(([, card]) => card.slot !== null);
  const say = (): void => tell(new Map(running().map(([id, card]) => [id, card.slot!])));
  const give = (card: Card, slot: Slot): void => {
    Object.assign(card, { slot, refused: false, given: (count += 1) });
  };
  /** 有空位就发。回答变没变。 */
  const fill = (): boolean => {
    const free = limit - running().length;
    if (free <= 0) return false;
    const next = [...cards].filter(([, card]) => card.ready && !card.refused && card.slot === null).map(([id, card]) => ({ card, at: far(id) })).sort((a, b) => a.at - b.at).slice(0, free);
    for (const { card } of next) give(card, 'run');
    return next.length > 0;
  };
  return {
    offer(id, key) {
      const old = cards.get(id);
      if (old) {
        if (old.key === key) return;
        Object.assign(old, { key, refused: false });
        if (fill()) say();
        return;
      }
      const card: Card = { key, ready: false, timer: null, refused: false, slot: null, touched: 0, given: 0 };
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
      if (card.slot === null) return;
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
      if (card.slot === null) return;
      card.slot = null;
      fill();
      say();
    },
    run(id) {
      const card = cards.get(id);
      if (!card) return false;
      card.touched = count += 1;
      if (card.slot !== null) return true;
      const slot = card.refused ? 'force' : 'run';
      const others = running().sort(([, a], [, b]) => a.touched - b.touched || a.given - b.given);
      for (const [, one] of others.slice(0, Math.max(0, others.length + 1 - limit))) one.slot = null;
      give(card, slot);
      say();
      return true;
    },
    refused: (id) => cards.get(id)?.refused === true,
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
export const useSlots = create<{ slots: ReadonlyMap<ElementId, Slot> }>()(() => ({ slots: new Map() }));
