// 条目：批注线程的「一轮交办」。纯函数，不读写盘，也不认文件格式；存储和事件在 comments.mjs，写入时的归属记录在 buffer.mjs。
// 说明见 docs/module-api.md 第 10 节「条目」。
//
// - 编号：`<线程编号>#<轮次>`，轮次从 1 起。同一线程被人追问后再次交给 agent 是新的一轮。
// - 一封信：一次交出的若干条目，信有自己的编号（`l-` 加 12 位十六进制），记在条目上。现在一封信只有一条，拼装的函数按 N 条写。
// - 状态只由 agent 带编号的工具调用推动（模块在交出之后看不见人有没有发送、agent 是否在运行）：
//     delivered（已交出）→ processing（处理中：第一笔归属到它的写入落地）→ done（已处理）或 failed（没做成）。
//   取值留给后面的需求：draft（草稿）、queued（待交）、withdrawn（已撤回）；这次不产生它们，所以不是布尔。
import { BufferError } from './errors.mjs';

export const STATES = Object.freeze({ delivered: 'delivered', processing: 'processing', done: 'done', failed: 'failed' });
export const RESULTS = Object.freeze(['done', 'failed']);

export const itemId = (thread, round) => `${thread}#${round}`;
export const isEnded = (round) => round.state === STATES.done || round.state === STATES.failed;

/** 一轮的记录（存在 comments.json 的 rounds[线程]，按轮次排）；时间是 ISO 8601，没发生的为 null。 */
export function newRound({ round, letter, from, to, base, at }) {
  return {
    round,
    letter,
    from,
    to,
    base,
    state: STATES.delivered,
    inferred: false,
    sentAt: at,
    startedAt: null,
    endedAt: null,
    versionPoint: null,
    reason: null,
  };
}

/** 写入的 `item` 入参：`<线程>#<轮次>` 或只有线程编号（round 为 null）。 */
export function parseItem(value) {
  if (typeof value !== 'string' || !value.trim()) throw new BufferError('invalid', 'item 应为条目编号（<线程>#<轮次>）或线程编号');
  const match = /^(.+)#(\d+)$/.exec(value.trim());
  return match ? { thread: match[1], round: Number(match[2]) } : { thread: value.trim(), round: null };
}

/** 线程「当前的一轮」：最近一个还没结束（已交出或处理中）的；都结束了是最近一轮；没有轮次为 undefined。线程至多只有最后一轮没结束（openRound 保证），所以就是最后一轮。 */
export function currentRound(rounds = []) {
  return rounds.findLast((one) => !isEnded(one)) ?? rounds.at(-1);
}

/**
 * 再次交出时的安排：回答 { round, reuse }。
 * 没有轮次、或最近一轮已结束：新开一轮；最近一轮还是已交出（agent 还没动）：重发，沿用原来的一轮；
 * 最近一轮是处理中：新开一轮（追问是新的一轮，有自己的基准版本）；落账时（comments.mjs 的 openRound）上一轮顺手被结束，
 * 所以每个线程任何时候最多只有一轮没结束，而且就是最后一轮，「当前的一轮」永远是它。
 */
export function planRound(rounds = []) {
  const last = rounds.at(-1);
  if (last?.state === STATES.delivered) return { round: last.round, reuse: true };
  return { round: (last?.round ?? 0) + 1, reuse: false };
}

/**
 * 一批 agent 写入属于哪个条目（先于写入判断，什么都没写时就能拒绝）。`rounds`：线程 → 轮次的数组；`threadIds`：这个文件现有的线程；
 * `item`：写入工具给的 item（可以没有）；`session`：调用者的会话。回答：
 * - { id, inferred }：归属到条目 id；inferred 为真是按「交给这个会话、处理中」推断的；
 * - { id: null, notice }：同时有 2 条以上处理中、没法推断，不归属，notice 是给 agent 看的提醒；
 * - null：不归属，什么都不说。
 * 给了 item 但线程或轮次不存在抛 not_found（整批不写）。
 */
export function attribute({ rounds, threadIds, item, session }) {
  if (item !== undefined) {
    const { thread, round } = parseItem(item);
    if (!threadIds.includes(thread)) throw new BufferError('not_found', `没有这个批注线程：${thread}`);
    const list = rounds[thread] ?? [];
    if (round === null) {
      const current = currentRound(list);
      if (!current) throw new BufferError('not_found', `批注线程 ${thread} 还没有交给助手的条目，item 要写条目编号（${thread}#<轮次>）`);
      return { id: itemId(thread, current.round), inferred: false };
    }
    if (!list.some((one) => one.round === round)) throw new BufferError('not_found', `没有这个条目：${itemId(thread, round)}`);
    return { id: itemId(thread, round), inferred: false };
  }
  // 没给 item：只看交给这个会话、处理中的条目。已交出但还没开始处理的不算（信可能根本没发出去，agent 这时在做别的事）。
  const processing = [];
  for (const [thread, list] of Object.entries(rounds)) {
    if (!threadIds.includes(thread)) continue;
    for (const one of list) if (one.state === STATES.processing && one.to === session) processing.push(itemId(thread, one.round));
  }
  if (processing.length === 0) return null;
  if (processing.length === 1) return { id: processing[0], inferred: true };
  return { id: null, notice: `本次写入没带 item，交给你的处理中条目有 ${processing.length} 条（${processing.join('、')}），没法判断属于哪一条，已照常写入，但不会计入按条撤回。` };
}

/**
 * 一笔归属到这一轮的写入落地了：已交出 → 处理中；已结束的状态不变，版本点更新为这笔写入之后的版本；处理中的不动（版本点在报结果时定）。回答有没有改。
 * 推断归属只会落在已经处理中的条目上（attribute），所以「开始处理」一定是 agent 带着编号写的，处理中的状态不是推断来的。
 */
export function markWritten(round, { at, version }) {
  if (round.state === STATES.delivered) {
    Object.assign(round, { state: STATES.processing, startedAt: at, inferred: false });
    return true;
  }
  if (isEnded(round) && version !== null && round.versionPoint !== version) {
    round.versionPoint = version;
    return true;
  }
  return false;
}

/**
 * 这一轮结束：state 为 done 或 failed。versionPoint 是那时文件的版本号（没做成、又没动过文件的一轮没有版本点）。
 * failed 的 reason 是 agent 回复的文字（原因）。inferred：状态是模块替 agent 补记的（关闭线程时兜底）。已结束的再报一次，以最后一次为准。
 */
export function markEnded(round, state, { at, version, reason = null, inferred = false }) {
  Object.assign(round, {
    state,
    inferred,
    endedAt: at,
    versionPoint: state === STATES.done || round.startedAt !== null ? version : null,
    reason: state === STATES.failed ? reason : null,
  });
}

/** 一个文件的全部条目，一轮一条：{ item, thread, ...轮次记录 }，按线程出现的先后、轮次排。 */
export function listItems(rounds, threadIds) {
  return threadIds.flatMap((thread) => (rounds[thread] ?? []).map((one) => ({ item: itemId(thread, one.round), thread, ...one })));
}
