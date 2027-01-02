// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 交出去的一条现在写着什么：全照账上的事实，不照「应该」。纯函数，不碰页面。 */
import type { CommentRound, CommentThread } from '@openartifactsai/runtime';
import { unlinked } from '../collab/cds/comment-links.ts';

/** `waits` 它还没读到，`doing` 在做，`done`、`failed` 结束了。 */
export type StripState = 'waits' | 'doing' | 'done' | 'failed';
export type StripAct = 'withdraw' | 'see' | 'pick' | 'dials' | 'open' | 'back';

export interface StripFacts {
  thread: Pick<CommentThread, 'status' | 'messages' | 'agent'>;
  /** 最近一次没交成（没听到回音也算）：由气泡说，不再说上一轮的「在做」。 */
  missed: boolean;
  /** 最近一轮；清单里还没有它就是 `null`。 */
  round: CommentRound | null;
  /** 交到了、那个会话还没开始：宿主说的那一句（{@link CommentDelivery.asleep}）。 */
  asleep?: string;
  /** 挂在这条上、还没采纳的面板：给几个样子挑，还是几颗旋钮。 */
  panel: 'pick' | 'dials' | null;
  /** 它为这一条指出来的，还有几处没处理。 */
  left: number;
}

/** 没结束的一个写法：`lead` 是状态，`text` 是那句话的开头，只占一行；会话还没开始的没有 `lead`，整句写出来。`busy`：它正做着，或马上就动手，前面有个紫点。 */
export interface StripSays { state: StripState; lead: string; text: string; acts: readonly StripAct[]; busy?: true }

/** 状态后面放多少个字。 */
const HEAD = 30;
const firstLine = (text: string): string => text.split('\n').map((one) => one.trim()).find(Boolean) ?? '';
const short = (text: string): string => {
  const letters = [...firstLine(text)];
  return letters.length > HEAD ? `${letters.slice(0, HEAD).join('')}…` : letters.join('');
};

/** 人的最后一句是不是从「请助手做」交的，是哪一句。 */
export function askedIn({ messages }: Pick<CommentThread, 'messages'>): CommentThread['messages'][number] | null {
  const said = messages.findLast(({ author }) => author.kind === 'person');
  return said?.asks ? said : null;
}

/** 它答 `round` 这一轮的最后一句：上一轮迟到的那句不算。以前的版本留下的话没记是哪一轮，照位置猜：人最后一句之后的才算。 */
export function answerIn({ messages }: Pick<CommentThread, 'messages'>, round: Pick<CommentRound, 'item'> | null): CommentThread['messages'][number] | undefined {
  const asked = messages.findLastIndex(({ author }) => author.kind === 'person');
  return messages.findLast(({ author, item }, at) => author.kind === 'agent' && (item === undefined ? at > asked : item === round?.item));
}

/** 这一条的小条；没有就是 `null`。 */
export function stripOf({ thread, missed, round, asleep, panel, left }: StripFacts): StripSays | null {
  const said = askedIn(thread);
  if (!said || missed || thread.status !== 'open') return null;
  // 账上没写怎么交的（`how` 没有），是以前的版本留的话。
  const waits = (how: 'start' | 'tell' | undefined, acts: readonly StripAct[]): StripSays => {
    if (asleep) return { state: 'waits', lead: '', text: asleep, acts };
    const starts = how === 'start';
    return { state: 'waits', lead: starts ? '交给它了：' : '它下一轮会读到：', text: short(said.text), acts, ...(starts ? { busy: true } : {}) };
  };
  const given = thread.agent?.status === 'delivered';
  // 刚交出去，账还没到手；到手的是上一轮的，也算还没到。
  if (!round || (given && round.endedAt !== null)) return given ? waits(thread.agent?.how, []) : null;
  const last = answerIn(thread, round);
  const made = (last?.files?.length ?? 0) > 0;
  // 新的那份有「打开」这一颗了，话里的链接只写字。
  const answer = firstLine(made ? unlinked(last!.text) : last?.text ?? '');
  switch (round.state) {
    case 'delivered':
    case 'processing':
      if (round.state === 'delivered' && !round.readAt) return waits(round.how, ['withdraw']);
      return { state: 'doing', lead: '在做：', text: short(said.text), acts: [], busy: true };
    case 'done':
      return { state: 'done', lead: '', text: answer || '做完了', acts: [...(left > 0 ? ['see' as const] : []), ...(panel ? [panel] : []), ...(made ? ['open' as const] : []), ...(round.before !== null ? ['back' as const] : [])] };
    case 'failed':
      return { state: 'failed', lead: '', text: firstLine(round.reason ?? '') || answer || '没做成', acts: [] };
    default:
      return null;
  }
}

/** 摆一条：贴着说的那样东西（下面、上面），占着了或者太大就停在底边上面，一条条往上摞。都是同一个坐标。 */
export interface Spot { x: number; y: number; w: number; h: number }
const over = (a: Spot, b: Spot, gap: number): boolean => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
export function placeStrip({ w, h, about, room, busy }: { w: number; h: number; about: Spot | null; room: Spot; busy: readonly Spot[] }): Spot {
  const clear = (one: Spot): boolean => !busy.some((other) => over(one, other, 4));
  const x = (middle: number): number => Math.min(Math.max(room.x, middle - w / 2), room.x + room.w - w);
  if (about && about.w * about.h <= room.w * room.h * 0.5) {
    for (const y of [about.y + about.h + 8, about.y - h - 8]) {
      const at = { x: x(about.x + about.w / 2), y, w, h };
      if (y >= room.y && y + h <= room.y + room.h && clear(at)) return at;
    }
  }
  const at = { x: x(room.x + room.w / 2), y: room.y + room.h - h, w, h };
  for (let i = 0; i < 12; i += 1) {
    const other = busy.find((one) => over(at, one, 4));
    if (!other) break;
    at.y = other.y - h - 6;
  }
  return at;
}
