// 隔离框里的网页（白板的网页卡片、整页打开的网页）的起跑记录；内容对不对、地址在 pages.mjs。网页的脚本死循环时整个视图跟着不动，页面自己救不了，重开同一份又会卡死。
// 所以真的要跑之前先在这里记一笔，写进盘了才跑；稳定几秒后划掉。下次打开看到没划掉的，先不跑，等人点「仍要运行」。
//
// 存在状态目录的 cards.json（只有卡片时起的名字，留着：升级以后，从前记下卡死的那张照样先不跑。不在客户端替视图存的那一格里：那一格在 App 的内存里，强行退掉就没了，而且每次存都整份盖过去）：
// { v: 1, runs: { <页面编号>: { at, turn, starting, each?, watching } }, stuck: { <指纹>: <时间> } }
// - 指纹页面算好交来，这里只当一个名字：内容改过就算新的一张。卡片的只看内容，放到别的白板上也认得；整页的连文件编号一起算（pages.mjs）。不记内容、标题、文件。
// - 每一页有自己的编号，只改自己那一行：几块板、几台设备同时开着互不相盖。
// - 一页一张一张地起跑：starting 是正在起跑的那张，watching 是起来了、还在观察的几张。页面卡死时怪正在起跑的，没有才怪在观察的几张。
// - 一次起跑的不止一样时（一段文档里的几张图一起画），each 是它们各自的指纹，starting 只是这一笔的名字：卡死了几样都算，下次碰到其中哪一样都先不跑。
//   白板的卡片只画得出文档的一截，整页打开画的是全部：各认各的指纹，两边才对得上。
// - 页面等一句话最多等十秒（frame/start.ts 的 ASK_MS），不等了就接着说下一句，前一句可能还在路上、晚到。turn 是这一行记的是它说的第几句：
//   晚到的早话不算，不然会盖掉正在起跑的那张，卡死了怪到没跑过的头上，真卡死的又放行一次。那一行划掉以后，说到第几句记在内存里。
// - 页面关掉时来不及自己划：它的最后一句话到不了这里（客户端当场拆掉页面）。所以观察期间它隔一会儿报一声到（pulse，只记在内存里），
//   另挂着一条连接（hold）；连接断开时刚报过到的，是好好关掉的，划掉；早就没声了的，是卡死以后被关掉的，当场转成 stuck。
// - 连接没断、也没挂上的，一行超过 GRACE_MS 没动静就是那一页卡死了（或整个没了，没来得及划掉），转成 stuck。没到时间的不下结论。
//   这一页自己又来说话了就不算：还说得出话就没卡死，只是慢（机器忙，画图的脚本十几秒才到）。
// - 几页一起开同一张：别的页真在起跑，后来的隔 AGAIN_MS 问一次；它载入完了、只是还在观察，刚报过到的，后来的当场就跑。
//   代价是起来以后才卡的那种，几页会一起卡死；每页各记各的，重开时照样都拦得住。
// - 观察期间连接自己断了（模块重启、网络断了），页面随后又没来得及说一声就关掉，也会当成卡死：多拦一次，人点一下就过。
// 文件坏了就当没有记录：宁可多跑一次，不挡着网页。写不进盘照实报错，页面拿到错误就先不跑。
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BufferError, reasonOf } from './errors.mjs';
import { writeAtomic } from './files.mjs';

export const FRAMES_FILE = 'cards.json';
/** 比页面的观察时间（frame/start.ts 的 WATCH_MS，5 秒）长一倍：没卡死的一页总会先来划掉。 */
export const GRACE_MS = 10_000;
/** 连接断开时，这么久以内报过到就算没卡死。页面每 0.7 秒报一次（frame/start.ts 的 PULSE_MS）。 */
export const ALIVE_MS = 2000;
/** 别的页正在起跑同一张：隔这么久再问一次。 */
export const AGAIN_MS = 500;
const MOST = 200;
const KEY = /^[0-9a-z]{8,32}$/;

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isKey = (value) => typeof value === 'string' && KEY.test(value);
const isTurn = (value) => Number.isSafeInteger(value) && value > 0;
const runOk = (one) => isObject(one) && Number.isFinite(one.at) && isTurn(one.turn) && (one.starting === null || isKey(one.starting)) && (one.each === undefined || (Array.isArray(one.each) && one.each.every(isKey))) && Array.isArray(one.watching) && one.watching.every(isKey);
const kept = (value, ok) => new Map(Object.entries(isObject(value) ? value : {}).filter(([key, one]) => isKey(key) && ok(one)));

/** `now`：测试用的钟。 */
export function createFrames({ state, now = () => Date.now() }) {
  const fileOf = () => join(state, FRAMES_FILE);
  let queue = Promise.resolve();
  const pulses = new Map(); // 页面编号 → 最近一次报到
  const heard = (run, { at }) => Math.max(at, pulses.get(run) ?? 0);
  const ended = new Map(); // 页面编号 → 它那一行划掉时说到第几句
  /** 划掉 `run` 那一行。回答原来有没有。 */
  const strike = ({ runs }, run, turn = runs.get(run).turn) => {
    ended.delete(run);
    ended.set(run, turn);
    if (ended.size > MOST) ended.delete(ended.keys().next().value);
    return runs.delete(run);
  };
  /** 这一行要是卡死了，怪哪几样。 */
  const suspects = ({ starting, each, watching }) => (starting ? each ?? [starting] : watching);
  const blame = (book, run) => {
    const one = book.runs.get(run);
    for (const key of suspects(one)) book.stuck.set(key, one.at);
    strike(book, run);
  };

  async function read() {
    let stored = null;
    try {
      stored = JSON.parse(await readFile(fileOf(), 'utf8'));
    } catch {
      // 没有文件，或读不成：当没有记录
    }
    return { runs: kept(stored?.runs, runOk), stuck: kept(stored?.stuck, Number.isFinite) };
  }
  const write = ({ runs, stuck }) => {
    const newest = [...stuck].sort((a, b) => b[1] - a[1]).slice(0, MOST);
    return writeAtomic(fileOf(), `${JSON.stringify({ v: 1, runs: Object.fromEntries(runs), stuck: Object.fromEntries(newest) })}\n`);
  };
  /** 排队做一步：先把没动静的几行转成 stuck，再交给 `step(记录)`；它回答 { value, changed }。`speaker`：这一步是哪一页说的话，它那一行不算没动静。 */
  const inTurn = (step, speaker = null) => {
    const done = queue.then(async () => {
      const book = await read();
      let changed = false;
      for (const [run, one] of [...book.runs]) {
        if (run === speaker || now() - heard(run, one) < GRACE_MS) continue;
        blame(book, run);
        changed = true;
      }
      const answer = step(book);
      for (const run of pulses.keys()) if (!book.runs.has(run)) pulses.delete(run);
      if (changed || answer.changed) {
        await write(book).catch((error) => {
          throw new BufferError('unavailable', `起跑记录没写进去：${reasonOf(error, '起跑记录没写进去')}`);
        });
      }
      return answer.value;
    });
    queue = done.catch(() => {});
    return done;
  };
  const check = (run, keys) => {
    if (!isKey(run) || !keys.every(isKey)) throw new BufferError('invalid', '页面编号、网页的指纹应为 8～32 个小写字母或数字');
  };
  /** `run` 说的第 `turn` 句是不是晚到了：记下的已经是后面的话。 */
  const late = ({ runs }, run, turn) => turn <= (runs.get(run)?.turn ?? ended.get(run) ?? 0);
  const checkTurn = (turn) => {
    if (!isTurn(turn)) throw new BufferError('invalid', 'turn 应为从 1 往上加的序号');
  };
  const listOf = (watching) => {
    if (!Array.isArray(watching) || watching.length > MOST) throw new BufferError('invalid', `each、watching 应为最多 ${MOST} 个指纹`);
    return watching;
  };

  return {
    /**
     * 页面 `run` 要跑指纹为 `key` 的网页，这是它说的第 `turn` 句，`watching` 是它还在观察的几张。`force`：人点了「仍要运行」。
     * `each`：这一次起跑的不止一样，它们各自的指纹（不给就是 `key` 自己）；有一样上次没跑完，就都先别跑。
     * 回答 { go: true }（已经写进盘，可以跑）、{ go: false }（上次没跑完，先别跑）、{ go: false, wait }（别的页正在起跑它，或在观察它却早没声了，过这么多毫秒再问），
     * 或 { go: false, late: true }（晚到了，什么也没动）。
     */
    async start({ run, turn, key, each, watching = [], force = false }) {
      const mine = each === undefined ? [key] : listOf(each);
      if (mine.length === 0) throw new BufferError('invalid', 'each 不能是空的');
      check(run, [key, ...mine, ...listOf(watching)]);
      checkTurn(turn);
      return inTurn((book) => {
        const { runs, stuck } = book;
        if (late(book, run, turn)) return { value: { go: false, late: true } };
        if (!force) {
          if (mine.some((one) => stuck.has(one))) return { value: { go: false } };
          const unsure = ([id, one]) => one.starting !== null || now() - heard(id, one) >= ALIVE_MS;
          const others = [...runs].filter(([id, one]) => id !== run && suspects(one).some((other) => mine.includes(other)) && unsure([id, one]));
          if (others.length > 0) return { value: { go: false, wait: Math.min(AGAIN_MS, ...others.map(([id, one]) => heard(id, one) + GRACE_MS - now())) } };
        }
        for (const one of mine) stuck.delete(one);
        runs.set(run, { at: now(), turn, starting: key, ...(each === undefined ? {} : { each }), watching });
        return { value: { go: true }, changed: true };
      }, run);
    },
    /** 页面 `run` 现在在观察哪几张；一张都没有就把它那一行划掉。第 `turn` 句，晚到了就不算。 */
    async watch({ run, turn, watching = [] }) {
      check(run, listOf(watching));
      checkTurn(turn);
      return inTurn((book) => {
        if (late(book, run, turn)) return { value: {} };
        if (watching.length > 0) book.runs.set(run, { at: now(), turn, starting: null, watching });
        else if (!strike(book, run, turn)) return { value: {} };
        return { value: {}, changed: true };
      }, run);
    },
    /** 页面 `run` 报一声到。 */
    async pulse({ run }) {
      check(run, []);
      pulses.set(run, now());
      return {};
    },
    /** 页面 `run` 挂着的那条连接断开了。 */
    async gone(run) {
      check(run, []);
      return inTurn((book) => {
        const one = book.runs.get(run);
        if (!one) return { value: {} };
        if (now() - heard(run, one) < ALIVE_MS) strike(book, run);
        else blame(book, run);
        return { value: {}, changed: true };
      });
    },
  };
}
