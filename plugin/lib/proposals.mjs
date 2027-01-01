// 方案（docs/runtime.md 第 4、5 节）的存储：每个文件一份 files/<编号>/proposals.json，{ v, rev, proposals }。
// 一块方案就是助手交出的一块可调面板 { id, thread, item, session, at, givenVersion?, base?, title, controls, compute?, start?, presets, seen? }，挂在一条批注上：
// - base 是它照哪一份原件出的（格式的 baseOf，只有写了 panelReplaced 的格式才记）：原件换过就不能再采纳（runtime.mjs 的 commit），页面也照它停；
// - givenVersion 是助手完整读到的版本，没记录就取交出时的版本。列表从这里跳过连续的本会话写入，给视图判断内容是否又变了；
// - seen 记人看过没有，记在这里，所以一台设备看过别的设备也算。新给的（换掉旧的那块也是新的）是 false，see 之后是 true；以前存下的没有这个键，按看过算；
// - 一条批注只有一块当前的面板，同一条里再给一块，旧的去掉（采纳过的记录在版本记录里还查得到）；批注删了跟着没，关闭又打开还在；
// - 采纳只有版本记录里那一份（带面板的提交记下的回执），这里不存：读的时候现推，面板上的 adopted 是其中最近 MAX_ADOPTIONS 次（取值可能很大；
//   全部的见 runtime.mjs 的 adoptionsOf）。「上报问题之后采纳成功过就清掉」也从这里推，盘上那条问题记录不动。版本记录读不了时不能当作没采纳过：
//   列表抛 log_failed，读批注时带的面板标 adoptedUnreadable。文件已载入就用缓冲层内存里的回执，没载入读版本记录。
// - 加锁顺序是 批注 → 缓冲层 → 方案（提交在缓冲层的队里核对面板）：方案的队列任务里不能等缓冲层的队列，回执一律在队列外面取。
// - 面板和那句话分在两个文件里，不是一起写的。交面板时先放新的（记 pending）、原来那块留着，批注账写成了才收掉原来的，写不成撤掉新的（add 的 hold）。
//   这期间记录里同一条批注有两块，读的一方只认后放的那块。进程死在中间以批注账为准：账在那条线程上记着它现在带哪块（panelId，和那句话同一次写盘），
//   载入时还带 pending 的只有账里记着的那块算数，别的当没放过。挂在不存在的批注上的，载入时也去掉；
// - 面板在人那边算不出来时视图报上来（trouble），只留最近一次，之后采纳成功过就不算了；给面板的会话下一次读写时告知一次。
//   报错原文出自那块面板的代码，可能带着文件里的文字：当数据存、当数据交出去。
// - 每个文件最多 MAX_PROPOSALS 块，超了去掉最旧的。
// 这里只存不认：面板的内容由调用方先用 proposal/schema.mjs 核对过，compute、start 从不在模块里执行。
// 有增减、被采纳时在事件流里推 { type: 'proposals', rev }。这一层不调批注的函数（批注在自己的队列任务里调这里的 add，反过来调会互相等住）。
import { parseJson } from './json.mjs';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isMine } from './changes.mjs';
import { BufferError, reasonOf } from './errors.mjs';
import { fileDir, readMeta, writeAtomic } from './files.mjs';
import { EMPTY_LOG_SINCE, inputsOf, readHistory, receiptsOf } from './history.mjs';
import { coerceInputs, troubleWords } from './proposal/schema.mjs';
import { turnOf, writeIn } from './turns.mjs';

export const PROPOSALS_FILE = 'proposals.json';
export const MAX_PROPOSALS = 40;
export const MAX_ADOPTIONS = 20;
export const TROUBLE_REASONS = Object.freeze(['error', 'invalid', 'timeout']);
export { MAX_TROUBLE_MESSAGE } from './proposal/schema.mjs';

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isStored = (one) => isObject(one) && typeof one.id === 'string' && typeof one.thread === 'string' && typeof one.title === 'string' && Array.isArray(one.controls);
// 每条批注上现在的那一块：同一条里后放的算数。
const current = (all) => {
  const last = new Map(all.map((one) => [one.thread, one]));
  return all.filter((one) => last.get(one.thread) === one);
};
// 只留现在的，超过上限去掉最旧的。
const settled = (all) => current(all).slice(-MAX_PROPOSALS);
// 上报之后采纳成功过，那个问题就过去了。先后看在版本记录里的位置，不看时间：`after` 是上报时已有的最后一次采纳（没有为 null），它后面还有就是采纳过了。
// `adoptions`：这块面板的回执，按先后。
const standing = (trouble, adoptions) => (trouble && adoptions.findLastIndex((one) => one.operation === trouble.after) === adoptions.length - 1 ? trouble : undefined);
// heard（告知过没有）、after 只是这里记的，不交出去。
const said = ({ heard: _heard, after: _after, ...trouble }) => trouble;

export function createProposals({ state, buffer }) {
  const files = new Map(); // 文件编号 → Promise<{ rev, proposals }>
  const queues = new Map();
  const telling = new Map(); // 文件编号 + 会话 → 已经告知、还没确认的那几次上报
  const holding = new Set(); // 本进程正放着、批注账还没写完的面板编号：这当口重新载入也要留着
  const pathOf = (id) => join(fileDir(state, id), PROPOSALS_FILE);

  const enqueue = (id, task) => {
    const run = (queues.get(id) ?? Promise.resolve()).then(task);
    const tail = run.catch(() => {});
    queues.set(id, tail);
    tail.then(() => queues.get(id) === tail && queues.delete(id));
    return run;
  };

  // 批注账里现有的线程：编号 → 它记着的面板编号（没记为 undefined）；还没有账就是一个也没有。读不了、看不懂为 null（不能当作「都删了」）。
  const threadsOf = async (id) => {
    try {
      const { threads } = parseJson(await readFile(join(fileDir(state, id), 'comments.json'), 'utf8'));
      return Array.isArray(threads) ? new Map(threads.map((one) => [one?.id, one?.panelId])) : null;
    } catch (error) {
      return error.code === 'ENOENT' ? new Map() : null;
    }
  };

  const read = async (id) => {
    const turn = turnOf(fileDir(state, id));
    let text;
    try {
      text = await readFile(pathOf(id), 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return { turn, rev: 0, proposals: [] };
      throw new BufferError('unavailable', `方案记录（${PROPOSALS_FILE}）读不了：${reasonOf(error, '记录读不了')}`);
    }
    let stored = null;
    try {
      stored = parseJson(text);
    } catch {
      // 和结构不对一样处理。
    }
    if (stored?.v !== 1 || !Number.isSafeInteger(stored.rev) || !Array.isArray(stored.proposals)) {
      console.warn(`方案记录 ${pathOf(id)} 坏了，当作没有方案，下次改动时重写`);
      // 版本号不能变小：视图按它认新旧。用现在的秒数，比改坏之前数出来的大。
      return { turn, rev: Math.floor(Date.now() / 1000), proposals: [] };
    }
    // 两个文件不是一起写的：批注删了而这里没来得及删、批注还没建成或那句话还没写进去而面板先记下了（进程中途退出）的，载入时去掉。
    const threads = await threadsOf(id);
    const stands = (one) => threads === null || holding.has(one.id) || (threads.has(one.thread) && (!one.pending || threads.get(one.thread) === one.id));
    return { turn, rev: stored.rev, proposals: stored.proposals.filter((one) => isStored(one) && stands(one)) };
  };

  // { by: 面板编号 → 它的采纳（版本记录里的回执，按先后）, since: 这本版本记录从什么时候记起（说不上为 null） }。
  // 版本记录读不了抛 log_failed。不进方案的队列，见文件头。
  const adoptionsBy = async (id, history) => {
    let records = await buffer.submissions?.(id);
    let since = records ? await buffer.logSince?.(id) : null;
    if (!records) {
      try {
        const log = history ? await history() : await readHistory(state, id);
        records = receiptsOf(log);
        since = log.versions[0]?.at ?? EMPTY_LOG_SINCE;
      } catch (error) {
        throw new BufferError('log_failed', `版本记录读不了：${reasonOf(error, '记录读不了')}`);
      }
    }
    const by = new Map();
    for (const record of records) {
      if (!record.proposal) continue;
      if (!by.has(record.proposal.id)) by.set(record.proposal.id, []);
      by.get(record.proposal.id).push(record);
    }
    return { by, since: since ?? null };
  };
  // 回执 → 面板上的一次采纳。取值读不出来的照样是一次采纳：{ inputs: null, inputsUnreadable: true }。
  const entryOf = async (id, { operation, version, at, inputs }) => ({ operation, version, at, ...await inputsOf(state, id, inputs) });
  // 交给读的人的样子。pending 只是记「批注账写成了没有」的，不交出去。版本记录清空过的话版本号从头数了，
  // 比现在这本早给的面板记的第几版比不得，不交出去（读的人照「给完以后内容变过」看）。
  const shown = async (id, { trouble, pending: _pending, givenVersion, ...panel }, adoptions, since) => {
    const left = standing(trouble, adoptions);
    return {
      ...panel,
      ...(givenVersion === undefined || since > panel.at ? {} : { givenVersion }),
      adopted: await Promise.all(adoptions.slice(-MAX_ADOPTIONS).map((one) => entryOf(id, one))),
      ...(left ? { trouble: said(left) } : {}),
    };
  };

  const load = (id) => {
    if (!files.has(id)) {
      const loading = read(id);
      files.set(id, loading);
      loading.catch(() => files.get(id) === loading && files.delete(id)); // 这次读不了不记住
    }
    return files.get(id);
  };
  buffer.onRelease?.((id) => enqueue(id, () => files.delete(id)));
  // 记录整本换掉了（carry.mjs）：读进来的、告知过还没确认的都是旧那本的。
  buffer.onReplace?.((id) => {
    files.delete(id);
    for (const key of telling.keys()) if (key.startsWith(`${id}\0`)) telling.delete(key);
  });

  // 写盘成功了才换掉内存里的。`quiet`：读方案的人看不出变化的改动（只记告知过没有），版本号不动、不推事件。
  const save = async (id, data, proposals, { quiet = false } = {}) => {
    const rev = quiet ? data.rev : data.rev + 1;
    await writeIn(fileDir(state, id), data.turn, () => writeAtomic(pathOf(id), JSON.stringify({ v: 1, rev, proposals }, null, 2) + '\n'));
    data.rev = rev;
    data.proposals = proposals;
    if (!quiet) buffer.publish(id, { type: 'proposals', rev });
  };
  // 写不进盘也要生效、让页面重取的改动：拿掉面板（批注删了、批注账没写成；留在内存里的话它还能被采纳。盘上那份下次改动时重写，
  // 或载入时按批注账清）；面板被采纳了（盘上只差版本号，页面重连拿到快照时本来就重新认版本号）。`failed`：写不进时警告的话。
  const apply = async (id, data, proposals, failed) => {
    try {
      await save(id, data, proposals);
    } catch (error) {
      console.warn(`${failed}（${pathOf(id)}）：${error.message}`);
      data.rev += 1;
      data.proposals = proposals;
      buffer.publish(id, { type: 'proposals', rev: data.rev });
    }
  };

  return {
    /** 这个文件的全部方案（先给的在前）：{ rev, proposals }。文件没登记过抛 not_found，有面板而版本记录读不了抛 log_failed。 */
    async list(id) {
      await readMeta(state, id);
      // 先取面板和版本号，再取回执：版本号是回执记下之后才加的，这个顺序下回答里的版本号不会比内容新（页面按版本号认新旧）。
      const { rev, panels } = await enqueue(id, async () => {
        const data = await load(id);
        return { rev: data.rev, panels: current(data.proposals) };
      });
      if (panels.length === 0) return { rev, proposals: [] };
      let reading;
      const history = () => (reading ??= readHistory(state, id));
      const { by, since } = await adoptionsBy(id, history);
      const versions = panels.some((one) => Number.isInteger(one.givenVersion))
        ? await history().then((log) => new Map(log.versions.map((one) => [one.v, one])), () => new Map())
        : new Map();
      const forView = (panel) => {
        if (!Number.isInteger(panel.givenVersion)) return panel;
        // 只越过连续的本会话写入；中间有别人的版本或缺一版，就停在它之前。
        const who = { actor: 'agent', session: panel.session };
        let { givenVersion } = panel;
        for (let next; (next = versions.get(givenVersion + 1)) && isMine(next, who); ) givenVersion += 1;
        return { ...panel, givenVersion };
      };
      return structuredClone({ rev, proposals: await Promise.all(panels.map((one) => shown(id, forView(one), by.get(one.id) ?? [], since))) });
    },
    /** 有面板的批注线程编号（批注列表标记用，不读版本记录）。 */
    threads: (id) => enqueue(id, async () => new Set((await load(id)).proposals.map((one) => one.thread))),
    /** 提交要的几样：{ id, title, thread, session, item, base? }；没有这块（没给过、换掉了、批注删了）为 null。 */
    get: (id, proposalId) => enqueue(id, async () => {
      const found = current((await load(id)).proposals).find((one) => one.id === proposalId);
      return found ? { id: found.id, title: found.title, thread: found.thread, session: found.session, item: found.item, ...(found.base === undefined ? {} : { base: found.base }) } : null;
    }),
    /**
     * 在批注 `thread` 上放一块面板 `panel`（checkProposal 的结果），换掉这条上原来的。`item`：这次登记了结果的条目，没有为 null；
     * `latest`：没登记是因为这条最近一轮已经结束时给它的编号，原来那块正是归到它的就接着归到它（改了面板重给，采纳仍记在同一条上）。
     * `base`：照哪一份原件出的，没有这回事的不给。回答 { id, item }。
     * `hold`：调用方还要写批注账（两份记录不是一起写的）。原来那块先留着，回答里多两个函数：账写成了调 keep() 收掉原来的，没写成调 drop() 撤掉新的。
     * 两次调用要在同一个批注队列任务里做完；账里那条线程要记下回答的 id（panelId），进程死在两次写之间时靠它认。
     */
    add: async (id, { thread, item, latest = null, session, panel, readVersion = null, base, hold = false }) => {
      // 在方案的队列外面读（加锁顺序：缓冲层在方案之前）。
      let givenVersion = readVersion;
      try {
        givenVersion ??= await buffer.version?.(id);
      } catch {
        // 内容这会儿读不了：面板照样收，只是不记是第几版。
      }
      return enqueue(id, async () => {
        const data = await load(id);
        const old = data.proposals.findLast((one) => one.thread === thread);
        const record = {
          id: `p-${randomBytes(6).toString('hex')}`,
          thread,
          item: item ?? (latest !== null && old?.item === latest ? latest : null),
          session,
          at: new Date().toISOString(),
          seen: false,
          ...panel,
          ...(Number.isInteger(givenVersion) ? { givenVersion } : {}),
          ...(base === undefined ? {} : { base }),
          ...(hold ? { pending: true } : {}),
        };
        const next = [...data.proposals, record];
        if (hold) holding.add(record.id);
        await save(id, data, hold ? next : settled(next));
        const made = { id: record.id, item: record.item };
        if (!hold) return made;
        return {
          ...made,
          keep: () => enqueue(id, async () => {
            const now = await load(id);
            holding.delete(record.id);
            const next = settled(now.proposals).map((one) => {
              if (one.id !== record.id) return one;
              const { pending: _pending, ...kept } = one;
              return kept;
            });
            // 只收掉原来那块、去掉记号，读的人看不出变化；超过上限挤掉了别的才算改动。
            await save(id, now, next, { quiet: next.length === current(now.proposals).length });
          }),
          drop: () => enqueue(id, async () => {
            const now = await load(id);
            holding.delete(record.id);
            await apply(id, now, now.proposals.filter((one) => one.id !== record.id), '面板没能删掉');
          }),
        };
      });
    },
    /**
     * 人看过这块了：记在面板上、版本号加一、推事件，别的设备上的蓝点跟着灭。已经看过的、这块已经不在了（换掉了、批注删了）什么都不做。回答 { rev }。
     */
    async see(id, proposalId) {
      await readMeta(state, id);
      return enqueue(id, async () => {
        const data = await load(id);
        const found = current(data.proposals).find((one) => one.id === proposalId);
        if (found?.seen === false) await save(id, data, data.proposals.map((one) => (one === found ? { ...found, seen: true } : one)));
        return { rev: data.rev };
      });
    },
    /** 给面板的助手写出了新版本，通知开着的视图重取比较位置。 */
    authorWrote: (id, session) => enqueue(id, async () => {
      const data = await load(id);
      if (data.proposals.some((one) => one.session === session && Number.isInteger(one.givenVersion))) {
        await apply(id, data, data.proposals, '面板的版本号没写进去');
      }
    }),
    /**
     * 这块被采纳了（提交已经记进版本记录）：版本号加一、推事件，让开着的页面重取。采纳本身不记在这里；这块已经没了什么都不做。
     */
    adopted: (id, proposalId) => enqueue(id, async () => {
      const data = await load(id);
      if (data.proposals.some((one) => one.id === proposalId)) await apply(id, data, data.proposals, '面板的版本号没写进去');
    }),
    /**
     * 视图报「这块算不出来」：{ reason（error、invalid、timeout）, message?, inputs? }，记在面板上、只留最近一次。
     * reason 和截短后的 message 都和记着的一样就是同一个问题（拖动时取值一直在变，不算新问题）：什么都不动。回答 { rev }。
     * 记着的那个在采纳之后已经不算了的，再报一样的也是新问题。版本记录读不了就排不出和采纳的先后：抛 log_failed、不记，视图下次算不出来会再报。
     */
    async trouble(id, proposalId, { reason, message = '', inputs } = {}) {
      if (!TROUBLE_REASONS.includes(reason)) throw new BufferError('invalid', `reason 应为 ${TROUBLE_REASONS.join('、')} 之一`);
      if (typeof message !== 'string') throw new BufferError('invalid', 'message 应为字符串');
      if (inputs !== undefined && !isObject(inputs)) throw new BufferError('invalid', 'inputs 应为对象');
      await readMeta(state, id);
      const adoptions = (await adoptionsBy(id)).by.get(proposalId) ?? [];
      return enqueue(id, async () => {
        const data = await load(id);
        const found = current(data.proposals).find((one) => one.id === proposalId);
        if (!found) throw new BufferError('not_found', `没有这个方案：${proposalId}`);
        const words = troubleWords(message);
        const before = standing(found.trouble, adoptions);
        if (before?.reason === reason && before.message === words) return { rev: data.rev };
        // 取值按这块面板的控件收拢：不认识的键丢掉，越界的收回来，大小有上限。
        const trouble = { reason, message: words, ...(inputs ? { inputs: coerceInputs(found, inputs) } : {}), at: new Date().toISOString(), after: adoptions.at(-1)?.operation ?? null };
        await save(id, data, data.proposals.map((one) => (one === found ? { ...found, trouble } : one)));
        return { rev: data.rev };
      });
    },
    /**
     * 会话 `session` 给的面板里，还没听过的上报：[{ proposal, thread, title, reason, message, inputs?, at }]。和采纳告知一个规则：
     * 这一次说的要等它的下一次调用到达才记为听过，中途退出只会重复告知，不会漏。
     */
    async troubles(id, session) {
      const key = `${id}\0${session}`;
      const mine = (one) => one.session === session && one.trouble && !one.trouble.heard;
      if (!(await enqueue(id, async () => (await load(id)).proposals.some(mine)))) {
        telling.delete(key);
        return [];
      }
      // 版本记录读不了就抛出：这次不说，也不记为听过。
      const { by } = await adoptionsBy(id);
      return enqueue(id, async () => {
        const data = await load(id);
        const told = telling.get(key);
        if (told) {
          telling.delete(key);
          // 面板换掉了、或又报了别的问题的，对不上，不记。
          const heard = (one) => told.get(one.id) === JSON.stringify(one.trouble);
          if (data.proposals.some(heard)) await save(id, data, data.proposals.map((one) => (heard(one) ? { ...one, trouble: { ...one.trouble, heard: true } } : one)), { quiet: true });
        }
        const pending = current(data.proposals).filter((one) => mine(one) && standing(one.trouble, by.get(one.id) ?? []));
        if (pending.length > 0) telling.set(key, new Map(pending.map((one) => [one.id, JSON.stringify(one.trouble)])));
        return structuredClone(pending.map((one) => ({ proposal: one.id, thread: one.thread, title: one.title, ...said(one.trouble) })));
      });
    },
    /**
     * 一条批注上的面板，给读这条批注的助手接着改用：{ proposal, title, controls, compute?, start?, presets, adopted?（最近一次 { version, at, inputs }）, trouble? }；没有为 null。
     * 版本记录读不了时没有 adopted，带 adoptedUnreadable: true（不知道采纳过没有）；问题照记着的给。
     */
    async panelOf(id, thread) {
      const found = await enqueue(id, async () => (await load(id)).proposals.findLast((one) => one.thread === thread));
      if (!found) return null;
      const adoptions = await adoptionsBy(id).then(({ by }) => by.get(found.id) ?? [], (error) => {
        console.warn(`面板的采纳记录读不出来：${error.message}`);
        return null;
      });
      const { id: proposal, title, controls, compute, start, presets, trouble } = found;
      const left = standing(trouble, adoptions ?? []);
      let last = null;
      if (adoptions?.length > 0) {
        const { operation: _operation, ...entry } = await entryOf(id, adoptions.at(-1));
        last = entry;
      }
      return structuredClone({
        proposal, title, controls, ...(compute === undefined ? {} : { compute }), ...(start === undefined ? {} : { start }), presets,
        ...(last ? { adopted: last } : {}),
        ...(adoptions === null ? { adoptedUnreadable: true } : {}),
        ...(left ? { trouble: said(left) } : {}),
      });
    },
    /** 批注线程删了：它上面的面板跟着删。 */
    dropThread: (id, thread) => enqueue(id, async () => {
      const data = await load(id);
      if (data.proposals.some((one) => one.thread === thread)) await apply(id, data, data.proposals.filter((one) => one.thread !== thread), '面板没能删掉');
    }),
  };
}

const stores = new WeakMap(); // 缓冲层 → 它的方案存储：工具、批注和服务用同一份
export function proposalsFor(buffer, state) {
  if (!stores.has(buffer)) stores.set(buffer, createProposals({ state, buffer }));
  return stores.get(buffer);
}
