// 条目：批注线程的「一轮交办」。纯函数，不读写盘，也不认文件格式；存储和事件在 comments.mjs，写入时的归属记录在 buffer.mjs。
// 说明见 docs/module-api.md 第 10 节「条目」。
//
// - 编号：`<线程编号>#<轮次>`，轮次从 1 起。同一线程被人追问后再次交给 agent 是新的一轮。
// - 一封信：一次交出的若干条目，信有自己的编号（`l-` 加 12 位十六进制）。现在一封信只有一条，拼装的函数按 N 条写。
// - 账（存在 comments.json 的 rounds）只记「交出」和「结束」这两类事实：每轮的基准版本、送达过的每一封信（编号、交给谁、谁交的、什么时候）、
//   结束的标记（已处理 / 没做成、时间、原因、是不是模块替 agent 补记的），另有收信的会话头一次读到它的时刻（read，markRead）：它不改状态。
// - 「有没有开始」「最后一笔写入的版本」不另存：agent 带编号的写入落成版本时，操作记录和版本记录里已经带了条目编号（buffer.mjs 的 itemVersions 从中读出），
//   所以开始时间是第一个归属到它的版本的时间，版本点是最后一个归属到它的版本的版本号，空写入（不产生版本）不算。账和写入不会各说各话。
// - 状态：delivered（已交出）→ processing（处理中：有版本归属到它）→ done（已处理）或 failed（没做成）。
//   另有 withdrawn（已撤回）：人在助手动手之前把这一轮收回，它也是结束，线程回到待交队列。
// - 草稿（draft）、待交（queued）、空闲（idle）是线程的位置，不是一轮的状态：线程在待交队列里（comments.json 的 queue）就是待交；开着、不在队列里、没有没结束的一轮的，
//   最后一句是人说的是草稿（有话等着发），否则是空闲（助手回过了、或助手自己开的，没有要发的）（threadStage）。
// - 谁可以放进队列、交出、撤回，判断集中在 mayDo 一个函数里。
import { BufferError } from './errors.mjs';

export const STATES = Object.freeze({ delivered: 'delivered', processing: 'processing', done: 'done', failed: 'failed', withdrawn: 'withdrawn' });
/** agent 回报的结果（reply 的 result）。已撤回只由人触发，不在其中。 */
export const RESULTS = Object.freeze(['done', 'failed']);

export const itemId = (thread, round) => `${thread}#${round}`;
/** 一轮（账上存的，或带上版本记录里的事实之后的）结束了没有。 */
export const isEnded = (round) => (round.end !== undefined ? round.end !== null : round.state === STATES.done || round.state === STATES.failed || round.state === STATES.withdrawn);
export const isWithdrawn = (round) => round.state === STATES.withdrawn;

/** 账上一轮的样子：{ round, base, letters: [{ letter, from, to, at, how? }], end: null | { state, at, reason, inferred }, read?, location?, places? }；最后两样是交出时指着哪几处（places.mjs 的 placesThen）。 */
export function newRound({ round, base, letter, location, places }) {
  return { round, base, letters: [letter], end: null, ...(location === undefined ? {} : { location }), ...(places === undefined ? {} : { places }) };
}

/**
 * 一轮带上版本记录里的事实之后的完整记录（给 `/items` 和各判定用）。`fact`：{ startedAt, lastVersion, before }，没有归属到它的版本为 undefined。
 * `withBefore`：记录里带 before（开始之前的版本）。只有 `GET /items`（listItems）要，别的用到条目记录的地方（撤回的回答、交出、队列、判定）都不带，回答和以前逐字节相同。
 * letter、from、to、sentAt、how 是最近送达的一封信；letters 是送达过的每一封。how：'start' 当场叫的，'tell' 留的话、它下一轮读到，旧账没记是 null。
 */
export function materialize(thread, stored, fact, { withBefore = false } = {}) {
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
    how: last.how ?? null,
    readAt: stored.read ?? null,
    startedAt: fact?.startedAt ?? null,
    endedAt: stored.end?.at ?? null,
    versionPoint: fact?.lastVersion ?? null,
    ...(withBefore ? { before: fact?.before ?? null } : {}),
    reason: stored.end?.reason ?? null,
    ...(stored.end?.state === STATES.withdrawn ? { withdrawnBy: stored.end.by } : {}),
  };
}

/** 一个线程的全部轮次（带事实）。`rounds`：账（线程 → 存的轮次）；`facts`：buffer.itemVersions 的回答，读不到时为 null（都当没有开始）。 */
export function recordsOf(rounds, thread, facts, options) {
  return (rounds[thread] ?? []).map((stored) => materialize(thread, stored, facts?.get(itemId(thread, stored.round)), options));
}

/** 一个文件的全部条目，一轮一条，按线程出现的先后、轮次排。 */
export function listItems(rounds, threadIds, facts) {
  return threadIds.flatMap((thread) => recordsOf(rounds, thread, facts, { withBefore: true }));
}

const ITEM = /^([^#\s]+)#(\d+)$/;
/**
 * 写入的 `item` 入参，或 reply、resolve、thread 的 `thread` 入参：整串严格形如 `<线程编号>#<十进制数字>` 的才是条目编号；
 * 其余的整串原样当线程编号（round 为 null）——不去首尾空格、不挑拣，匹配不上线程就是找不到，和这些入参只收线程编号时一样。
 */
export function parseItem(value) {
  if (typeof value !== 'string' || value === '') throw new BufferError('invalid', 'item 应为条目编号（<线程>#<轮次>）或线程编号');
  const match = ITEM.exec(value);
  return match ? { thread: match[1], round: Number(match[2]) } : { thread: value, round: null };
}

/** 版本记录里这个线程出现过的最大轮次（`facts`：条目编号 → 事实；读不到为 null）：新开一轮的编号不能和它重复。 */
export function highestRound(facts, thread) {
  let highest = 0;
  for (const key of facts?.keys() ?? []) {
    const match = ITEM.exec(key);
    if (match?.[1] === thread) highest = Math.max(highest, Number(match[2]));
  }
  return highest;
}

/** 线程「当前的一轮」：最近一个还没结束（已交出或处理中）的；都结束了是最近一轮；没有轮次为 undefined。线程至多最后一轮没结束（bookLetter 保证），所以就是最后一轮。 */
export function currentRound(records = []) {
  return records.findLast((one) => !isEnded(one)) ?? records.at(-1);
}

/**
 * 交出之前决定这封信写哪个条目编号：回答 { round, reuse }。
 * 没有轮次、或最近一轮已结束：新开一轮；最近一轮还是已交出（agent 还没动，没有版本归属到它）：重发，沿用原来的一轮；
 * 最近一轮是处理中：新开一轮（追问是新的一轮，有自己的基准版本）。这只是知会里印的编号；落账时（bookLetter）按那一刻的账再处理。
 * 新一轮的编号是账上最大的轮次和版本记录里这个线程出现过的最大轮次（`floor`，highestRound）里较大的加一：
 * 账丢了（回退到不认识条目的旧版本又升级回来）而版本记录里还留着旧编号时，新编号不会和旧的撞上。
 */
export function planRound(records = [], floor = 0) {
  const last = records.at(-1);
  if (last?.state === STATES.delivered) return { round: last.round, reuse: true };
  return { round: Math.max(last?.round ?? 0, floor) + 1, reuse: false };
}

/**
 * 投递返回后落账：这封信（`letter`）写的是 `planned.round` 那一轮。
 * - 那一轮已经在账上（重发；或同一线程同时交给两个会话，别的交出先落了账；原收件人已经报了结果）：把这封信记在它的信里，别的都不动——
 *   信里写的就是这个编号，agent 会按它写入、回报，账上要查得到每一封送达的信；
 * - 否则新开这一轮（编号要正好是账上最大轮次和 `floor`——版本记录里出现过的最大轮次——里较大的加一，对不上就不记）：基准版本取这一刻的文件版本 `base`
 *   （`location`、`places` 给了就一起记：这一刻锚在哪几处，锚点提示从基准版本起跟着它们走），同一步里把上一轮没结束的（只可能是处理中）结束，记为已处理、状态标为推断，结束时间是这一刻。
 *   这样每个线程任何时候最多只有一轮没结束，而且就是最后一轮。
 * 回答：true（记上了）、false（落账时账上的轮次已经对不上，比如线程被删又重建，不记）、WITHDRAWN（信里写的那一轮已被撤回，不记）。`list`：这个线程在账上的数组（会被改）。
 */
export const WITHDRAWN = 'withdrawn';
export function bookLetter(list, planned, { letter, from, to, at, how, base, floor = 0, location, places }) {
  const sent = { letter, from, to, at, ...(how === undefined ? {} : { how }) };
  const existing = list.find((one) => one.round === planned.round);
  if (existing) {
    // 信里写的那一轮在投递期间被人撤回了：撤回算数，这封信不记（线程已经回到待交队列，要交就重新交出，新开一轮）。信已经送到会话，收件人带这个编号写入会被拒绝（attribute）。
    if (existing.end?.state === STATES.withdrawn) return WITHDRAWN;
    // 同一封可能先给一个会话认了，后来又改投给另一个：两个会话各记一行。
    if (!existing.letters.some((one) => one.letter === letter && one.to === to)) existing.letters.push(sent);
    return true;
  }
  if (planned.round !== Math.max(0, ...list.map((one) => one.round), floor) + 1) return false;
  for (const open of list.filter((one) => !isEnded(one))) endRound(open, STATES.done, { at, reason: null, inferred: true });
  list.push(newRound({ round: planned.round, base, location, places, letter: sent }));
  return true;
}

/** 撤回：这一轮结束，状态是已撤回。`by`：谁撤回的（视图所在的会话）。 */
export function withdrawRound(stored, { at, by }) {
  stored.end = { state: STATES.withdrawn, at, reason: null, inferred: false, by };
}

/** 这一轮结束：state 为 done 或 failed。failed 的 reason 是 agent 回复的文字（原因）。inferred：状态是模块替 agent 补记的。已结束的再报一次，以最后一次为准。 */
export function endRound(stored, state, { at, reason = null, inferred = false }) {
  stored.end = { state, at, reason: state === STATES.failed ? reason : null, inferred };
}

/** 这一轮收到过信的会话。 */
export const recipients = (round) => new Set(round.letters.map((one) => one.to));

/** 收过这一轮信的会话读到了它：记下头一次的时刻。别的会话读、已经撤回的不记。 */
export function markRead(stored, session, at) {
  if (stored.read !== undefined || stored.end?.state === STATES.withdrawn || !recipients(stored).has(session)) return false;
  stored.read = at;
  return true;
}

/** 带已撤回的条目编号写入时的拒绝：写在错误里，助手读到就知道该做什么（信收不回，这是它得知撤回的唯一时机）。 */
export const withdrawnError = (item) => new BufferError('withdrawn', `条目 ${item} 已被人撤回，这一条不要处理，这批什么都没写。信里要是还有别的条目，继续处理下一条；之后收到这个线程的新信，按新信里的条目编号。`);
/** 带已撤回的条目编号回报结果时，回复照记、结果不记，说明里写明该怎么做。 */
export const withdrawnNotice = (item) => `条目 ${item} 已被人撤回，回复已记下，结果没有记，状态不变。这一条不要处理，信里要是还有别的条目，继续处理下一条。`;

/**
 * 谁可以放进队列（enqueue）、移出队列（dequeue）、交出（handout，含「发给助手」）、撤回（withdraw）：全部的判断集中在这一个函数里，现在的答案是谁都可以——
 * 草稿和队列是这个文件的，不归某个会话。以后要按会话、按谁写的收紧，只改这里。
 * `who`：{ session }，请求自报的会话（视图所在的会话；人这一侧的请求只带这个身份，没带为 null）；`target`：这次操作的对象（线程、队列项、一轮的记录等）。
 */
export function mayDo(_action, _who, _target) {
  return true;
}

/** 这一句现在的字是什么时候写下的：改过的照改的那一刻。没回音的那封后来认了收到，带的是改之前的字，现在的字不算交过。 */
export const saidAt = (said) => said.editedAt ?? said.at;
/**
 * 人写的一句到过助手手里没有：写下以后送达过一封信（撤回的那一轮，信还在会话里，也算），或助手在它后面说过话。到过的不能再改。
 * `records`：这个线程账上存的各轮，没有给空数组。`at`：这一句在 `thread.messages` 里的下标。`earlier`：账的 reached 里记着的那几句（reachedBefore）。
 * 没有轮次账、也没记过的旧线程按整条算，已交出就都算到过。
 */
export function reachedAgent(thread, records, at, earlier) {
  const said = thread.messages[at];
  if (said.author.kind !== 'person') return false;
  if (thread.messages.slice(at + 1).some((one) => one.author.kind === 'agent')) return true;
  if (earlier?.includes(said.id)) return true;
  if (records.length === 0) return earlier === undefined && thread.agent?.status === 'delivered';
  return records.some((round) => round.letters.some((letter) => letter.at >= saidAt(said)));
}

/**
 * 人写的一句现在算不算交给了助手：带着它的信送到过，而且那一轮没被撤回。撤回了就是没交，人再点要照交一次新的。
 * 和 reachedAgent 问的不一样：那边问的是助手见没见过（撤回了也见过，不能再改字）。助手在它后面说过话也不算交过：可能是在答上一封信。
 * `whom`：只认送到这几个会话的；不给就是送到谁都算。
 */
export function handedOver(said, records, whom) {
  return records.some((round) => round.end?.state !== STATES.withdrawn
    && round.letters.some((letter) => letter.at >= saidAt(said) && (whom === undefined || whom.includes(letter.to))));
}

/**
 * 没有轮次账的旧线程（0.1.2 留下的）状态是已交出时，只能整条算到过。添进新话之前要把当时那几句记下（账的 reached），之后添的才认得出没发过。
 * `was`、`now`：改动前后的同一个线程；`records`：改动前它的轮次。要记时回答那几句（人写的）的编号，否则 undefined。
 */
export function reachedBefore(was, now, records = []) {
  if (records.length > 0 || was.agent?.status !== 'delivered') return undefined;
  const had = new Set(was.messages.map((one) => one.id));
  if (now.messages.every((one) => had.has(one.id))) return undefined;
  return was.messages.filter((one) => one.author.kind === 'person').map((one) => one.id);
}

/**
 * 线程现在在流程的哪一站（视图画队列和每条的状态用）。`records`：这个线程的轮次（recordsOf，带版本记录里的事实）；`queued`：在不在待交队列里。
 * state：closed（线程已关闭）、delivered / processing（有没结束的一轮）、queued（待交）、draft（草稿：开着、没有没结束的一轮、不在队列里、最后一句是人说的）、
 * idle（同样开着、没有没结束的一轮、不在队列里，但没有要发的：最后一句是助手的，或一句话都没有）；
 * 在队列里同时有没结束的一轮（追问、重发还没交出）时 state 取那一轮的状态，queued 另给 true：两件事都看得到。
 * round：没结束的一轮；last：最近一轮（可以是已处理、没做成、已撤回）。都是 { item, state, readAt?（收信的会话读到了才有） }。
 */
export function threadStage(thread, records, queued) {
  const open = records.findLast((one) => !isEnded(one)) ?? null;
  const last = records.at(-1) ?? null;
  const waiting = thread.messages.at(-1)?.author.kind === 'person'; // 有话等着发给助手
  const state = thread.status === 'resolved' ? 'closed' : open ? open.state : queued ? 'queued' : waiting ? 'draft' : 'idle';
  const brief = (one) => (one ? { item: one.item, state: one.state, ...(one.readAt ? { readAt: one.readAt } : {}) } : null);
  return { state, queued, round: brief(open), last: brief(last) };
}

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
      // 只给线程编号，而最近的一轮已被撤回（没有别的没结束的一轮）：同样拒绝，不退回到更早的一轮。
      if (isWithdrawn(current)) throw withdrawnError(current.item);
      return { id: current.item, inferred: false };
    }
    const found = list.find((one) => one.round === round);
    if (!found) throw new BufferError('not_found', `没有这个条目：${itemId(thread, round)}`);
    if (isWithdrawn(found)) throw withdrawnError(itemId(thread, round));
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
  return { id: null, notice: `本次写入没带 item，交给你的处理中条目有 ${processing.length} 条（${processing.join('、')}），没法判断属于哪一条，已照常写入，但没有记到任何一条名下。` };
}
