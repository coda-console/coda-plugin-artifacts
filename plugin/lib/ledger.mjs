// 批注账（files/<编号>/comments.json）的结构：校验和落盘前的拼装。纯函数，不读写盘。字段表见 docs/module-api.md 第 10 节「账的字段」。
//
// { rev, threads, rounds?, queue?, writers?, reached?, followed? }：
// - rev：非负整数，每改一次加一；
// - threads：有 id（字符串）和 messages（数组）的对象的数组（线程内部的字段由 comments.mjs 管，这里不逐个校验）；
// - rounds：线程编号 → 轮次的数组，轮次从小到大、不重复。一轮：{ round（正整数）, base（整数或 null）, letters（至少一封）, end（null 或结束的标记）, read?（字符串：收信的会话头一次读到它的时刻）}。
//   一封信：{ letter, from, to, at } 都是字符串，另有 how?（'start' 当场叫的，'tell' 留的话）；
//   结束的标记：{ state: done | failed | withdrawn, at（字符串）, reason（字符串或 null）, inferred（布尔）}，withdrawn 另有 by（非空字符串：谁撤回的），done、failed 没有 by；
// - queue：待交队列，按顺序，[{ id（非空字符串：队列项的编号，q- 加 12 位十六进制，不重复）, thread（非空字符串）, by（非空字符串：谁放进队列的）, at }]，同一个线程至多一项；
//   交出时按 id 认「出发时选中的那一项」：投递期间同一个线程被移出再放回，是另一项（另一个 id），不会被旧的交出带走；
// - writers：线程编号 → 非空字符串（谁写下这个线程的：创建它的请求带的会话）；
// - reached：线程编号 → 消息编号的数组。只给没有轮次账的旧线程记：添进新话之前到过助手手里的那几句（items.mjs 的 reachedBefore）；
// - followed：非负整数。指着几个字的批注，锚照的是文件第几版；没有这样的批注不写。比版本记录旧的，载入时照记录补（comments.mjs 的 catchUp）；有这样的批注却没有它的，从载入时的这一版起跟；
// 线程里和它有关的两个字段：first，留话那一刻说的是哪儿、照的是第几版（places.mjs 的 pointed），旧版本写的没有，不补；说着几处的（places）另记 placedAt，后几处照的是第几版。平时和 followed 一样，旧版本用过一阵才落在后面（places.mjs）。
// 写的一方是 comments.mjs 的 mutate（每次落盘前都过 checkLedger，写不出不合法的账）、items.mjs 的 newRound、endRound。
// 没有 rounds、queue、writers、reached、followed 的文件（已发布的版本写的）是合法的，读到时当作没有。写的时候，这几个键为空就不写出来。

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value) => typeof value === 'string';
const filled = (value) => typeof value === 'string' && value !== '';
/** 结束的标记里 state 的取值。 */
export const END_STATES = Object.freeze(['done', 'failed', 'withdrawn']);

/** 一封信是怎么交的。 */
const HOWS = ['start', 'tell'];

const letterOk = (one) => isObject(one) && ['letter', 'from', 'to', 'at'].every((key) => text(one[key])) && (one.how === undefined || HOWS.includes(one.how));
const endOk = (one) => isObject(one) && END_STATES.includes(one.state) && text(one.at) && (one.reason === null || text(one.reason)) && typeof one.inferred === 'boolean'
  && (one.state === 'withdrawn' ? filled(one.by) : one.by === undefined);
const roundOk = (one) => isObject(one) && Number.isInteger(one.round) && one.round > 0 && (one.base === null || Number.isInteger(one.base))
  && Array.isArray(one.letters) && one.letters.length > 0 && one.letters.every(letterOk) && (one.end === null || endOk(one.end))
  && (one.read === undefined || text(one.read));
// 轮次从小到大、不重复：「最后一轮就是当前的一轮」「新一轮的编号」都靠它。
const listOk = (rounds) => Array.isArray(rounds) && rounds.every(roundOk) && rounds.every((one, n) => n === 0 || one.round > rounds[n - 1].round);
const queueOk = (queue) => Array.isArray(queue) && queue.every((one) => isObject(one) && filled(one.id) && filled(one.thread) && filled(one.by) && text(one.at))
  && new Set(queue.map((one) => one.thread)).size === queue.length && new Set(queue.map((one) => one.id)).size === queue.length;

/** 校验账的结构，不合法抛 Error（读到时按「读不了」处理，写出前自检）。回答原对象。 */
export function checkLedger(stored) {
  const bad = (what) => {
    throw new Error(`comments.json 的结构不对：${what}`);
  };
  if (!isObject(stored)) bad('不是对象');
  if (!Number.isInteger(stored.rev) || stored.rev < 0) bad('rev 不是非负整数');
  if (!Array.isArray(stored.threads) || !stored.threads.every((one) => isObject(one) && typeof one.id === 'string' && Array.isArray(one.messages))) bad('threads 不是线程的数组');
  if (stored.rounds !== undefined && (!isObject(stored.rounds) || !Object.values(stored.rounds).every(listOk))) bad('rounds 不是「线程 → 轮次的数组（轮次从小到大、不重复）」');
  if (stored.queue !== undefined && !queueOk(stored.queue)) bad('queue 不是待交队列（[{ id, thread, by, at }]，线程和 id 都不重复）');
  if (stored.writers !== undefined && (!isObject(stored.writers) || !Object.values(stored.writers).every(filled))) bad('writers 不是「线程 → 非空会话编号」');
  if (stored.reached !== undefined && (!isObject(stored.reached) || !Object.values(stored.reached).every((ids) => Array.isArray(ids) && ids.every(filled)))) bad('reached 不是「线程 → 消息编号的数组」');
  if (stored.followed !== undefined && !(Number.isInteger(stored.followed) && stored.followed >= 0)) bad('followed 不是版本号');
  return stored;
}

/** 落盘的账：几个可选的键为空就不写。 */
export function buildLedger({ rev, threads, rounds = {}, queue = [], writers = {}, reached = {}, followed }) {
  return {
    rev,
    threads,
    ...(Object.keys(rounds).length > 0 ? { rounds } : {}),
    ...(queue.length > 0 ? { queue } : {}),
    ...(Object.keys(writers).length > 0 ? { writers } : {}),
    ...(Object.keys(reached).length > 0 ? { reached } : {}),
    ...(followed !== undefined ? { followed } : {}),
  };
}
