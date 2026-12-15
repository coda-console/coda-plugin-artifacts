// 条目：批注线程的「一轮交办」。纯函数，不读写盘，也不认文件格式；存储和事件在 comments.mjs，写入时的归属记录在 buffer.mjs。
// 说明见 docs/module-api.md 第 10 节「条目」。
//
// - 编号：`<线程编号>#<轮次>`，轮次从 1 起。同一线程被人追问后再次交给 agent 是新的一轮。
// - 一封信：一次交出的若干条目，信有自己的编号（`l-` 加 12 位十六进制）。现在一封信只有一条，拼装的函数按 N 条写。
// - 账（存在 comments.json 的 rounds）只记「交出」和「结束」这两类事实：每轮的基准版本、送达过的每一封信（编号、交给谁、谁交的、什么时候）、
//   结束的标记（已处理 / 没做成、时间、原因、是不是模块替 agent 补记的）。
// - 「有没有开始」「最后一笔写入的版本」不另存：agent 带编号的写入落成版本时，操作记录和版本记录里已经带了条目编号（buffer.mjs 的 itemVersions 从中读出），
//   所以开始时间是第一个归属到它的版本的时间，版本点是最后一个归属到它的版本的版本号，空写入（不产生版本）不算。账和写入不会各说各话。
// - 状态：delivered（已交出）→ processing（处理中：有版本归属到它）→ done（已处理）或 failed（没做成）。
//   取值留给后面的需求：draft（草稿）、queued（待交）、withdrawn（已撤回）；这次不产生它们，所以不是布尔。
import { BufferError } from './errors.mjs';

export const STATES = Object.freeze({ delivered: 'delivered', processing: 'processing', done: 'done', failed: 'failed' });
export const RESULTS = Object.freeze(['done', 'failed']);

export const itemId = (thread, round) => `${thread}#${round}`;
/** 一轮（账上存的，或带上版本记录里的事实之后的）结束了没有。 */
export const isEnded = (round) => (round.end !== undefined ? round.end !== null : round.state === STATES.done || round.state === STATES.failed);

/** 账上一轮的样子：{ round, base, letters: [{ letter, from, to, at }], end: null | { state, at, reason, inferred } }。 */
export function newRound({ round, base, letter }) {
  return { round, base, letters: [letter], end: null };
}

/** 读账时把旧形状（每轮自带 letter、from、to、sentAt、state 等）读成现在的形状；现在的形状原样。 */
export function normalizeRound(stored) {
  if (Array.isArray(stored.letters)) return { round: stored.round, base: stored.base ?? null, letters: stored.letters, end: stored.end ?? null };
  const ended = stored.state === STATES.done || stored.state === STATES.failed;
  return {
    round: stored.round,
    base: stored.base ?? null,
    letters: [{ letter: stored.letter, from: stored.from, to: stored.to, at: stored.sentAt }],
    end: ended ? { state: stored.state, at: stored.endedAt ?? stored.sentAt, reason: stored.reason ?? null, inferred: stored.inferred === true } : null,
  };
}

/**
 * 一轮带上版本记录里的事实之后的完整记录（给 `/items` 和各判定用）。`fact`：{ startedAt, lastVersion }，没有归属到它的版本为 undefined。
 * letter、from、to、sentAt 是最近送达的一封信；letters 是送达过的每一封。
 */
export function materialize(thread, stored, fact) {
  const last = stored.letters.at(-1);
  const state = stored.end ? stored.end.state : fact ? STATES.processing : STATES.delivered;
  return {
    item: itemId(thread, stored.round),
    thread,
    round: stored.round,
    letter: last.letter,
    from: last.from,
    to: last.to,
    letters: stored.letters,
    base: stored.base,
    state,
    inferred: stored.end?.inferred === true,
    sentAt: last.at,
    startedAt: fact?.startedAt ?? null,
    endedAt: stored.end?.at ?? null,
    versionPoint: fact?.lastVersion ?? null,
    reason: stored.end?.reason ?? null,
  };
}

/** 一个线程的全部轮次（带事实）。`rounds`：账（线程 → 存的轮次）；`facts`：buffer.itemVersions 的回答，读不到时为 null（都当没有开始）。 */
export function recordsOf(rounds, thread, facts) {
  return (rounds[thread] ?? []).map((stored) => materialize(thread, stored, facts?.get(itemId(thread, stored.round))));
}

/** 一个文件的全部条目，一轮一条，按线程出现的先后、轮次排。 */
export function listItems(rounds, threadIds, facts) {
  return threadIds.flatMap((thread) => recordsOf(rounds, thread, facts));
}

/** 写入的 `item` 入参，或 reply、resolve、thread 的 `thread` 入参：`<线程>#<轮次>` 或只有线程编号（round 为 null）。 */
export function parseItem(value) {
  if (typeof value !== 'string' || !value.trim()) throw new BufferError('invalid', 'item 应为条目编号（<线程>#<轮次>）或线程编号');
  const match = /^(.+)#(\d+)$/.exec(value.trim());
  return match ? { thread: match[1], round: Number(match[2]) } : { thread: value.trim(), round: null };
}

/** 线程「当前的一轮」：最近一个还没结束（已交出或处理中）的；都结束了是最近一轮；没有轮次为 undefined。线程至多最后一轮没结束（bookLetter 保证），所以就是最后一轮。 */
export function currentRound(records = []) {
  return records.findLast((one) => !isEnded(one)) ?? records.at(-1);
}

/**
 * 交出之前决定这封信写哪个条目编号：回答 { round, reuse }。
 * 没有轮次、或最近一轮已结束：新开一轮；最近一轮还是已交出（agent 还没动，没有版本归属到它）：重发，沿用原来的一轮；
 * 最近一轮是处理中：新开一轮（追问是新的一轮，有自己的基准版本）。这只是知会里印的编号；落账时（bookLetter）按那一刻的账再处理。
 */
export function planRound(records = []) {
  const last = records.at(-1);
  if (last?.state === STATES.delivered) return { round: last.round, reuse: true };
  return { round: (last?.round ?? 0) + 1, reuse: false };
}

/**
 * 投递返回后落账：这封信（`letter`）写的是 `planned.round` 那一轮。
 * - 那一轮已经在账上（重发；或同一线程同时交给两个会话，别的交出先落了账；原收件人已经报了结果）：把这封信记在它的信里，别的都不动——
 *   信里写的就是这个编号，agent 会按它写入、回报，账上要查得到每一封送达的信；
 * - 否则新开这一轮：基准版本取这一刻的文件版本 `base`，同一步里把上一轮没结束的（只可能是处理中）结束，记为已处理、状态标为推断，结束时间是这一刻。
 *   这样每个线程任何时候最多只有一轮没结束，而且就是最后一轮。
 * 回答有没有记上（落账时账上的轮次已经对不上，比如线程被删又重建，不记）。`list`：这个线程在账上的数组（会被改）。
 */
export function bookLetter(list, planned, { letter, from, to, at, base }) {
  const existing = list.find((one) => one.round === planned.round);
  if (existing) {
    if (!existing.letters.some((one) => one.letter === letter)) existing.letters.push({ letter, from, to, at });
    return true;
  }
  if (planned.round !== list.length + 1) return false;
  for (const open of list.filter((one) => !isEnded(one))) endRound(open, STATES.done, { at, reason: null, inferred: true });
  list.push(newRound({ round: planned.round, base, letter: { letter, from, to, at } }));
  return true;
}

/** 这一轮结束：state 为 done 或 failed。failed 的 reason 是 agent 回复的文字（原因）。inferred：状态是模块替 agent 补记的。已结束的再报一次，以最后一次为准。 */
export function endRound(stored, state, { at, reason = null, inferred = false }) {
  stored.end = { state, at, reason: state === STATES.failed ? reason : null, inferred };
}

/** 这一轮收到过信的会话。 */
export const recipients = (round) => new Set(round.letters.map((one) => one.to));

/**
 * 一批 agent 写入属于哪个条目（先于写入判断，什么都没写时就能拒绝）。`rounds`：线程 → 带事实的轮次（recordsOf）；`threadIds`：这个文件现有的线程；
 * `item`：写入工具给的 item（可以没有）；`session`：调用者的会话；`inference`：要不要做推断（版本记录读不到时为 false）。回答：
 * - { id, inferred }：归属到条目 id；inferred 为真是按「交给这个会话、处理中」推断的；
 * - { id: null, notice }：同时有 2 条以上处理中、没法推断，不归属，notice 是给 agent 看的提醒；
 * - null：不归属，什么都不说。
 * 给了 item 但线程或轮次不存在抛 not_found（整批不写）。
 */
export function attribute({ rounds, threadIds, item, session, inference = true }) {
  if (item !== undefined) {
    const { thread, round } = parseItem(item);
    if (!threadIds.includes(thread)) throw new BufferError('not_found', `没有这个批注线程：${thread}`);
    const list = rounds[thread] ?? [];
    if (round === null) {
      const current = currentRound(list);
      if (!current) throw new BufferError('not_found', `批注线程 ${thread} 还没有交给助手的条目，item 要写条目编号（${thread}#<轮次>）`);
      return { id: current.item, inferred: false };
    }
    if (!list.some((one) => one.round === round)) throw new BufferError('not_found', `没有这个条目：${itemId(thread, round)}`);
    return { id: itemId(thread, round), inferred: false };
  }
  if (!inference) return null;
  // 没给 item：只看交给这个会话、处理中的条目。已交出但还没开始处理的不算（信可能根本没发出去，agent 这时在做别的事）。
  const processing = [];
  for (const thread of threadIds) {
    for (const one of rounds[thread] ?? []) if (one.state === STATES.processing && recipients(one).has(session)) processing.push(one.item);
  }
  if (processing.length === 0) return null;
  if (processing.length === 1) return { id: processing[0], inferred: true };
  return { id: null, notice: `本次写入没带 item，交给你的处理中条目有 ${processing.length} 条（${processing.join('、')}），没法判断属于哪一条，已照常写入，但不会计入按条撤回。` };
}
