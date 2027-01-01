// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 加一处、去一处的唯一入口：现在管的是正在写的那句话，还是还没说话时选着的几处，由这里认。
 * 底下那一条的字和按钮在 {@link pickingBar}。
 */
import type { StoreApi } from 'zustand';
import type { Opens } from '../chrome/index.ts';
import type { CommentsState, Draft } from './comments.ts';
import { placeOf, type ManyPlaces, type Place, type Spot } from './places.ts';

/**
 * 加、去、换的结果。`least`：写着的那句话至少留一处；`full`：加不下，整片都没加；`refused`：格式说这一处加不了。
 * `least`、`full` 已经跟人说过了，`refused` 没有。
 */
export type Picked = 'added' | 'dropped' | 'same' | 'least' | 'full' | 'refused';

export const LEAST_WORDS = '至少留一处';
export const goneWords = (count: number): string => `有 ${count} 处已经没了`;

export interface Picks<A> {
  readonly many: ManyPlaces<A>;
  /** 管着的那一列：给写着的那句话加减时是它的，不然是还没说话时选着的几处。 */
  places(): readonly Place<A>[];
  /** 是从写着的那句话进来加减的。 */
  fromCard(): boolean;
  /** 选着的换成这几处（点一下、拖一下框的）。写着的那句话不受影响。 */
  pick(anchors: readonly A[]): Picked;
  /** 点一下：不在列里就加上，在就去掉。 */
  toggle(anchor: A): Picked;
  /** 把一片加上，已经在的不动；加不下就整片都不加。 */
  add(anchors: readonly A[]): Picked;
  /** 去掉一处。卡片上没在加减时也能去。 */
  drop(id: string): Picked;
  /** 把一处换成别的（网页的大一圈），编号不变。 */
  swap(id: string, anchor: A): Picked;
  /** 开始加减：写着的那句话还能再指就给它加，没有在写的就给选着的几处加。回答进去了没有。 */
  begin(): boolean;
  /** `说一句`：拿选着的几处开一张卡片。从卡片进来的等于 `完成`。回答开了没有。 */
  say(): boolean;
  /** `完成`：不再加减，几处都留着；从卡片进来的回到卡片。 */
  done(): void;
  /** `取消`：不再加减，选着的几处全放掉；从卡片进来的等于 `完成`。 */
  cancel(): void;
  /** Esc 的一层：正在加减就退出来，回答用掉了没有。 */
  escape(): boolean;
  /** 文件改了：没了的几处从选着的、写着的、没写完的里去掉，跟人说一声。 */
  check(): void;
}

/** `comments.ts` 借给这里用的几样。 */
export interface PicksDesk<A> {
  store: StoreApi<CommentsState<A>>;
  same(a: A, b: A): boolean;
  /** 一列写成要存的；写不成就是 `undefined`。 */
  written(places: readonly A[]): Spot<A> | undefined;
  open(spot: Spot<A>): void;
  /** 改过的一份草稿放回原处。 */
  put(draft: Draft<A>): void;
  notify(message: { title: string; description?: string }): void;
}

export function createPicks<A>(many: ManyPlaces<A>, desk: PicksDesk<A>): Picks<A> {
  const { store, same } = desk;
  const anchorsOf = (places: readonly Place<A>[]): A[] => places.map((one) => one.anchor);
  const hand = many.hand ?? {
    read: () => store.getState().chosen,
    write: (chosen: readonly Place<A>[]) => store.setState({ chosen }),
  };
  /** 正给它加减的那句话。 */
  const card = (): Draft<A> | null => {
    const { adding, open } = store.getState();
    return adding ? open : null;
  };
  /** `byHand`：人改的，交的编号跟着换；自己没了的不换。 */
  const rewrite = (draft: Draft<A>, places: readonly Place<A>[], byHand: boolean): boolean => {
    const spot = desk.written(anchorsOf(places));
    if (!spot) return false;
    const { others: _, operation, ...rest } = draft;
    desk.put({ ...rest, places, ...spot, ...(operation && !byHand ? { operation } : {}) });
    return true;
  };
  const write = (draft: Draft<A> | null, places: readonly Place<A>[]): boolean => {
    if (draft) return rewrite(draft, places, true);
    hand.write(places);
    return true;
  };
  const tooMany = (count: number, had: number): 'full' => {
    const most = many.most;
    const title = many.full?.(count) ?? (had === 0 ? `框到 ${count} 处，一次最多 ${most} 处` : count === 1 ? `一次最多 ${most} 处，去掉一处再加` : `又框到 ${count} 处，加上就超了，一次最多 ${most} 处`);
    desk.notify({ title });
    return 'full';
  };
  const isGone = (anchor: A): boolean => many.gone?.(anchor) ?? false;
  /**
   * 接在 `held` 后面的整一片。选着的几处归格式自己存的，多少由它管，到说一句时再看。
   * 已经没了的一处也不进列（框着的时候别人删了），列里原来的也一样：存的那份里本来就没有它们，留着就成了两份。
   */
  const put = (draft: Draft<A> | null, held: readonly Place<A>[], anchors: readonly A[]): Picked => {
    const had = held.filter((one) => !isGone(one.anchor));
    const fresh: A[] = [];
    for (const one of anchors) if (!isGone(one) && ![...anchorsOf(had), ...fresh].some((other) => same(other, one))) fresh.push(one);
    if (fresh.length === 0) return 'same';
    if (fresh.some((one, n) => !many.takes(one, [...anchorsOf(had), ...fresh.slice(0, n)]))) return 'refused';
    if (had.length + fresh.length > many.most && (draft || !many.hand)) return tooMany(fresh.length, had.length);
    return write(draft, [...had, ...fresh.map(placeOf)]) ? 'added' : 'refused';
  };
  /** 这一处在写着的那句话里，还是在选着的几处里。 */
  const holder = (id: string): { draft: Draft<A> | null; places: readonly Place<A>[] } | null => {
    const { open } = store.getState();
    if (open?.places.some((one) => one.id === id)) return { draft: open, places: open.places };
    const places = hand.read();
    return places.some((one) => one.id === id) ? { draft: null, places } : null;
  };
  const leave = (): void => store.setState({ adding: false });

  const picks: Picks<A> = {
    many,
    places: () => card()?.places ?? hand.read(),
    fromCard: () => card() !== null,
    pick(anchors) {
      if (anchors.length === 0) {
        hand.write([]);
        return 'dropped';
      }
      return put(null, [], anchors);
    },
    toggle(anchor) {
      const draft = card();
      const places = picks.places();
      const own = places.find((one) => same(one.anchor, anchor));
      return own ? picks.drop(own.id) : put(draft, places, [anchor]);
    },
    add: (anchors) => put(card(), picks.places(), anchors),
    drop(id) {
      const held = holder(id);
      if (!held) return 'same';
      if (held.draft && held.places.length === 1) {
        desk.notify({ title: LEAST_WORDS });
        return 'least';
      }
      return write(held.draft, held.places.filter((one) => one.id !== id)) ? 'dropped' : 'refused';
    },
    swap(id, anchor) {
      const held = holder(id);
      if (!held) return 'same';
      const others = anchorsOf(held.places.filter((one) => one.id !== id));
      if (isGone(anchor) || held.places.some((one) => same(one.anchor, anchor))) return 'same';
      if (!many.takes(anchor, others)) return 'refused';
      return write(held.draft, held.places.map((one) => (one.id === id ? { id, anchor } : one))) ? 'added' : 'refused';
    },
    begin() {
      const { open } = store.getState();
      const places = open?.places ?? hand.read();
      if (open?.mark || (places.length > 0 && !many.more(anchorsOf(places)))) return false;
      // 给选着的几处加减时，看着的那条批注先收起来，不盖着内容。
      if (!open) store.getState().setActive(null);
      store.setState({ adding: true });
      return true;
    },
    say() {
      many.settle?.();
      if (card()) {
        leave();
        return true;
      }
      const anchors = anchorsOf(hand.read());
      if (anchors.length === 0) return false;
      if (anchors.length > many.most) {
        const whole = many.whole?.(anchors);
        if (whole === undefined) {
          tooMany(anchors.length, 0);
          return false;
        }
        desk.open({ anchor: whole });
      } else {
        const spot = desk.written(anchors);
        if (!spot) return false;
        desk.open(spot);
      }
      if (!many.hand) hand.write([]);
      return true;
    },
    done() {
      if (!store.getState().adding) return;
      many.settle?.();
      leave();
    },
    cancel() {
      if (card()) return picks.done();
      leave();
      hand.write([]);
    },
    escape() {
      if (!store.getState().adding) return false;
      if (card() || many.other) picks.done();
      else picks.cancel();
      return true;
    },
    check() {
      if (!many.gone) return;
      let here = 0;
      let away = 0;
      if (!many.hand) {
        const places = hand.read();
        const left = places.filter((one) => !isGone(one.anchor));
        here += places.length - left.length;
        if (left.length < places.length) hand.write(left);
      }
      const { open, drafts } = store.getState();
      for (const draft of [...(open ? [open] : []), ...drafts.filter((one) => one.id !== open?.id)]) {
        if (draft.places.length < 2) continue;
        const there = draft.places.filter((one) => !isGone(one.anchor));
        // 全没了也留着头一处：那句话还在，那一行写着没了。
        const left = there.length > 0 ? there : draft.places.slice(0, 1);
        if (left.length === draft.places.length || !rewrite(draft, left, false)) continue;
        if (draft === open) here += draft.places.length - left.length;
        else away += draft.places.length - left.length;
      }
      const shelved = `没写完的那句话，${goneWords(away)}`;
      if (here > 0) desk.notify({ title: goneWords(here), ...(away > 0 ? { description: shelved } : {}) });
      else if (away > 0) desk.notify({ title: shelved });
    },
  };
  return picks;
}

/** 底下那一条：左边一句现在几处，中间格式自己的几颗，右边两颗，蓝的（`go`）永远在最右。 */
export interface PickingBar {
  said: string;
  /** 放不下时换成的短句；没有更短的就是 `said`。 */
  short: string;
  acts: readonly { id: string; label: string; disabled: boolean; run(): void; opens?: Opens }[];
  go: { id: string; label: string; disabled: boolean; run(): void };
}

export const PICK_NONE = '点一下加上，再点去掉';

/** 现在该是哪一条；没在加减就没有。 */
export function pickingBar<A>(picks: Picks<A>, adding: boolean): PickingBar | null {
  if (!adding) return null;
  const { many } = picks;
  const places = picks.places();
  const none = places.length === 0;
  const act = (id: string, label: string, run: () => void, disabled = false) => ({ id, label, disabled, run });
  const middle = (many.acts?.(places) ?? []).map(({ id, label, run, opens, disabled = false }) => ({ id, label, run, disabled, ...(opens ? { opens } : {}) }));
  const say = act('pick-say', '说一句', () => void picks.say(), none);
  const done = act('pick-done', '完成', picks.done);
  const short = none ? PICK_NONE : `已选 ${places.length} 处`;
  return {
    said: places.length === 1 ? `${short}，再点别处加上` : short,
    short,
    ...(picks.fromCard() ? { acts: middle, go: done }
      : many.other ? { acts: [...middle, say], go: done }
        : { acts: [...middle, act('pick-cancel', '取消', picks.cancel)], go: say }),
  };
}
