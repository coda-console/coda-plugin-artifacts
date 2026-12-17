// 已修改（Coda Artifacts）：新增文件。一次交出多条批注在请求列表里合成一行时，这一行怎么跟着各条走、什么时候收尾。见 vendor/open-artifacts/CHANGES.md。
/**
 * One row of the request list for several comment threads handed to the agent together ("3 条批注 · 已发送").
 *
 * The row follows the threads that were actually handed over (the host says which). Each member is `sending` until the
 * hand-over is answered, then `queued` or `delivered`; it ends as `done` when the agent has replied, or as `stopped`
 * when it can no longer be answered (deleted, closed without an answer, taken back). The row ends when every member has;
 * a person only sees two states, so it ends as "已处理", and says how many of the answers were "could not do it" when
 * the host can tell (the thread itself only says `replied` either way).
 *
 * Pure: no stores, no DOM (and no imports), so the rules are unit-tested.
 */

/** Where one member of the row stands. */
export type MemberStatus = 'sending' | 'queued' | 'delivered' | 'done' | 'stopped';

/** The parts of a comment thread this reads. */
export interface ThreadFacts {
  status: string;
  agent?: { status: string };
}

const ORDER: readonly MemberStatus[] = ['sending', 'queued', 'delivered', 'done', 'stopped'];

/** A member that will not change any more. */
export const memberEnded = (status: MemberStatus): boolean => status === 'done' || status === 'stopped';

/**
 * Where a member stands now, given its thread (`undefined`: the thread is gone) and where it stood before. A member
 * stays `sending` while the hand-over is unanswered (the thread has not been marked yet); one that has ended stays ended.
 */
export function memberStatus(thread: ThreadFacts | undefined, before: MemberStatus): MemberStatus {
  if (memberEnded(before)) return before;
  if (thread === undefined) return 'stopped';
  switch (thread.agent?.status) {
    case 'replied':
      return 'done';
    case 'delivered':
      return 'delivered';
    case 'pending':
      return 'queued';
    default:
      // Not marked: the hand-over has not been answered yet, or the person took the thread back.
      if (before === 'sending') return before;
      return 'stopped';
  }
}

/** Closing a thread nobody answered ends it too. */
export function memberStatusOf(thread: ThreadFacts | undefined, before: MemberStatus): MemberStatus {
  const next = memberStatus(thread, before);
  return thread?.status === 'resolved' && next !== 'done' && !memberEnded(before) && before !== 'sending' ? 'stopped' : next;
}

/** The row's own status: ended once every member has, else the least advanced member. */
export function groupStatus(members: Readonly<Record<string, MemberStatus>>): MemberStatus {
  const all = Object.values(members);
  if (all.length === 0 || all.every(memberEnded)) return 'done';
  return all.filter((status) => !memberEnded(status)).sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b))[0]!;
}

/** The row has nothing left to wait for. */
export const groupEnded = (members: Readonly<Record<string, MemberStatus>>): boolean => Object.values(members).every(memberEnded);

/** What the row says when it ends: the host's count of answers that could not be done, when it knows. */
export function outcomeLabel(failed: number | null): string {
  return failed !== null && failed > 0 ? `已处理，其中 ${failed} 条没处理成` : '已处理';
}
