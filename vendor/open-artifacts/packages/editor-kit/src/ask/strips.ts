// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 交出去的几条在画面上留的小条：哪几条、什么时候收、点了做什么。写什么在 strip.ts，画在 StripsView.tsx；都照账重算，自己什么也不存。
 *
 * 没结束的一直在；结束了的只有这一页看着它做完的才留，人动了别的、点开看过、它留的面板采纳了、又来了两条新的就收。最多三条。
 * 手机上只留最近交的一条：几条叠着会盖住内容。让了位的收成批注的标记，新的那条收了也不回来，不然手指底下忽然换成另一条。
 */
import type { CommentRound, CommentThread } from '@openartifactsai/runtime';
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import type { AskDesk } from './ask.ts';
import { answerIn, askedIn, stripOf, type StripAct, type StripSays } from './strip.ts';

const MOST = 3;
const MOST_ENDED = 2;

export interface Strip {
  thread: CommentThread;
  round: CommentRound | null;
  says: StripSays;
}

export interface StripsHost {
  /** 挂在这条上、还没采纳的面板。给了 `item` 的，别的轮留下的不算。 */
  panel(thread: string, item?: string): { id: string; kind: 'pick' | 'dials' } | null;
  /** 挂在这条上的面板都采纳了。清单还没到手不算。 */
  taken(thread: string): boolean;
  openPanel(id: string): void;
  /** 手机：只留最近交的一条。 */
  touch: boolean;
  /** 去看第 `n` 版。 */
  back(n: number): void;
}

export interface Strips {
  /** 变一次加一：画的人照它重画。 */
  readonly store: UseBoundStore<StoreApi<{ n: number; withdrawing: string | null }>>;
  shown(): readonly Strip[];
  /** 助手为交出去的那几条指出来、还没处理的。 */
  sees(): readonly CommentThread[];
  /** 这条批注不画标记：小条、紫框已经说着它。小条收了、重开以后，人还没关的照画，和别的批注一样；点开着的也照画。 */
  bare(thread: CommentThread): boolean;
  /** 点那一小条：打开那条批注。 */
  open(strip: Strip): void;
  act(strip: Strip, act: StripAct): void;
  /** 人动了内容：做完的几条收掉。 */
  touched(): void;
  start(): void;
  stop(): void;
}

export function createStrips<A>(desk: AskDesk<A>, { panel, taken, openPanel, touch, back }: StripsHost): Strips {
  const { comments } = desk.host;
  const talk = comments.store;
  const store = create<{ n: number; withdrawing: string | null }>()(() => ({ n: 0, withdrawing: null }));
  /** 这一页看着它做的；收掉了的几轮。 */
  const watched = new Set<string>();
  const put = new Set<string>();
  /** 留过面板的几轮：采纳了，这一条就到头了。以前那一轮采纳过的不算。 */
  const offered = new Set<string>();
  /** 手机上让了位的几句。记哪一句，不记哪一轮：刚交的账还没到手，到了还得认得是它。 */
  const folded = new Set<string>();
  let strips: readonly Strip[] = [];
  const book = () => comments.capability()?.rounds;
  const roundOf = (thread: string): CommentRound | null => book()?.get()?.[thread] ?? null;
  const waiting = ({ status, mark, messages }: CommentThread): boolean => status === 'open' && mark?.choices !== undefined && !messages.some(({ author }) => author.kind === 'person');
  const seesOf = (item: string | undefined): CommentThread[] => (item === undefined ? [] : talk.getState().threads.filter((one) => one.mark?.item === item));

  /** 最近一次没交成。 */
  const missed = (thread: string): boolean => talk.getState().delivery[thread]?.ok === false;

  const turnOf = ({ thread }: Strip): string => askedIn(thread)!.id;
  /** 什么时候交的；刚交、账还没到手的（到手的还是上一轮的也是）排最后。 */
  const sentAt = ({ round, says }: Strip): string => (!round || (says.state === 'waits' && round.endedAt !== null) ? '~' : round.sentAt ?? '');
  /** 手机上留的那一条。 */
  function latestOf(all: readonly Strip[]): readonly Strip[] {
    const left = all.filter((one) => !folded.has(turnOf(one)));
    const last = left.reduce<Strip | null>((best, one) => (best && sentAt(best) > sentAt(one) ? best : one), null);
    for (const one of left) if (one !== last) folded.add(turnOf(one));
    return last ? [last] : [];
  }

  function work(): readonly Strip[] {
    const { threads, active, delivery } = talk.getState();
    const all: Strip[] = [];
    for (const thread of threads) {
      if (!askedIn(thread)) continue;
      const round = roundOf(thread.id);
      const spots = seesOf(round?.item);
      const left = spots.filter(waiting).length;
      const offer = panel(thread.id, round?.item)?.kind ?? null;
      const told = delivery[thread.id];
      const says = stripOf({ thread, missed: missed(thread.id), round, ...(told?.asleep ? { asleep: told.text } : {}), panel: offer, left });
      if (!says) continue;
      if (says.state === 'waits' || says.state === 'doing') {
        watched.add(thread.id);
        all.push({ thread, round, says });
        continue;
      }
      if (offer) offered.add(round!.item);
      if (active === thread.id || (spots.length > 0 && left === 0) || (offered.has(round!.item) && taken(thread.id))) put.add(round!.item);
      // 指出来的一处开着：它带路的活干完了，先收着；关掉以后还有没处理的再出来。
      if (watched.has(thread.id) && !put.has(round!.item) && !spots.some(({ id }) => id === active)) all.push({ thread, round, says });
    }
    const ended = all.filter(({ round, says }) => round && (says.state === 'done' || says.state === 'failed')).sort((a, b) => a.round!.endedAt!.localeCompare(b.round!.endedAt!));
    for (const { round } of ended.slice(0, -MOST_ENDED)) put.add(round!.item);
    return touch ? latestOf(all) : all.filter((one) => !ended.includes(one) || ended.slice(-MOST_ENDED).includes(one)).slice(-MOST);
  }
  const again = (): void => {
    strips = work();
    store.setState(({ n }) => ({ n: n + 1 }));
  };

  async function withdraw({ thread, round }: Strip): Promise<void> {
    if (!round || store.getState().withdrawing !== null) return;
    store.setState({ withdrawing: thread.id });
    try {
      await book()!.withdraw(round.item);
    } catch (error) {
      comments.adapter.notify?.({ title: error instanceof Error ? error.message : String(error) });
      return;
    } finally {
      store.setState({ withdrawing: null });
    }
    // 只有这一句的，整条收回，话回到卡片里；又聊过别的（别处刚补上的也算，删之前由模块再核一遍），留着，打开它。
    const now = (): CommentThread | undefined => talk.getState().threads.find(({ id }) => id === thread.id);
    if (now()?.messages.length === 1) await comments.remove(thread.id, undefined, { only: thread.messages[0]!.id });
    const kept = now();
    if (kept) return desk.host.calm?.() === false ? undefined : comments.show(kept);
    const { text, asks } = askedIn(thread)!;
    const { anchor, others } = comments.spotOf(thread);
    desk.restore(anchor, text, asks!.words, others);
  }

  const stops: (() => void)[] = [];
  return {
    store,
    shown: () => strips,
    sees: () => talk.getState().threads.filter((one) => one.mark?.item !== undefined && waiting(one)),
    bare(thread) {
      if (thread.mark?.item !== undefined && waiting(thread)) return true;
      if (desk.store.getState().going === thread.id) return true;
      if (missed(thread.id)) return false;
      if (thread.status !== 'open' || talk.getState().active === thread.id || !askedIn(thread)) return false;
      return strips.some((one) => one.thread.id === thread.id);
    },
    open({ thread }) {
      desk.close();
      if (comments.isWhole(thread)) talk.getState().setListOpen(true);
      comments.show(thread);
    },
    act(strip, act) {
      const { thread, round } = strip;
      if (act === 'withdraw') return void withdraw(strip);
      if (act === 'back') return back(round!.before!);
      if (act === 'see') {
        const first = seesOf(round?.item).find(waiting);
        return first && comments.show(first);
      }
      if (act === 'open') return comments.adapter.openLink?.(answerIn(thread, round)!.files![0]!.path.split('/').map(encodeURIComponent).join('/'));
      const found = panel(thread.id, round?.item);
      if (found) openPanel(found.id);
    },
    touched() {
      const ended = strips.filter(({ says }) => says.state === 'done' || says.state === 'failed');
      if (ended.length === 0) return;
      for (const { round } of ended) put.add(round!.item);
      again();
    },
    start() {
      const rounds = book();
      if (rounds) stops.push(rounds.onChange(again));
      stops.push(talk.subscribe((now, before) => {
        if (now.threads !== before.threads || now.active !== before.active || now.panels !== before.panels || now.delivery !== before.delivery) again();
      }));
      again();
    },
    stop() {
      for (const stop of stops.splice(0)) stop();
    },
  };
}
