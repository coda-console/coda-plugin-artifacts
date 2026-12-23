// 方案（docs/runtime.md 第 4、5 节）的存储：每个文件一份 files/<编号>/proposals.json，{ v, rev, proposals }。
// 一块方案就是助手交出的一块可调面板 { id, thread, item, session, at, title, controls, compute?, presets, adopted }，挂在一条批注上：
// - 一条批注只有一块当前的面板，同一条里再给一块，旧的去掉（采纳过的记录在版本记录里还查得到）；批注删了跟着没，关闭又打开还在；
// - 面板和那句话分在两个文件里，不是一起写的。交面板时先放新的（记 pending）、原来那块留着，批注账写成了才收掉原来的，写不成撤掉新的（add 的 hold）。
//   这期间记录里同一条批注有两块，读的一方只认后放的那块。进程死在中间以批注账为准：账在那条线程上记着它现在带哪块（panelId，和那句话同一次写盘），
//   载入时还带 pending 的只有账里记着的那块算数，别的当没放过。挂在不存在的批注上的，载入时也去掉；
// - 面板在人那边算不出来时视图报上来（trouble），只留最近一次，之后采纳成功过就清掉；给面板的会话下一次读写时告知一次。
//   报错原文出自那块面板的代码，可能带着文件里的文字：当数据存、当数据交出去。
// - 每个文件最多 MAX_PROPOSALS 块，超了去掉最旧的；一块最多记最近 MAX_ADOPTIONS 次采纳（取值可能很大；全部的在版本记录里，runtime.mjs 的 adoptionsOf）。
// 这里只存不认：面板的内容由调用方先用 proposal/schema.mjs 核对过，compute 从不在模块里执行。
// 有增减、被采纳时在事件流里推 { type: 'proposals', rev }。这一层不调批注的函数（批注在自己的队列任务里调这里的 add，反过来调会互相等住）。
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BufferError } from './errors.mjs';
import { fileDir, readMeta, writeAtomic } from './files.mjs';
import { coerceInputs } from './proposal/schema.mjs';
import { oneLine } from './text.mjs';

export const PROPOSALS_FILE = 'proposals.json';
export const MAX_PROPOSALS = 40;
export const MAX_ADOPTIONS = 20;
export const TROUBLE_REASONS = Object.freeze(['error', 'invalid', 'timeout']);
/** 报错原文最多留这么多字。 */
export const MAX_TROUBLE_MESSAGE = 500;

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isStored = (one) => isObject(one) && typeof one.id === 'string' && typeof one.thread === 'string' && typeof one.title === 'string' && Array.isArray(one.controls) && Array.isArray(one.adopted);
// 每条批注上现在的那一块：同一条里后放的算数。
const current = (all) => {
  const last = new Map(all.map((one) => [one.thread, one]));
  return all.filter((one) => last.get(one.thread) === one);
};
// 只留现在的，超过上限去掉最旧的。
const settled = (all) => current(all).slice(-MAX_PROPOSALS);
// 两次采纳的先后：版本号和时间都不比对方大。取值没变的采纳不产生版本，版本号会一样，所以两样都看。
const notAfter = (a, b) => a.version <= b.version && a.at <= b.at;
// heard 只是这里记「告知过没有」的、pending 只是记「批注账写成了没有」的，都不交出去。
const shown = ({ trouble, pending: _pending, ...panel }) => {
  if (!trouble) return panel;
  const { heard: _heard, ...said } = trouble;
  return { ...panel, trouble: said };
};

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
      const { threads } = JSON.parse(await readFile(join(fileDir(state, id), 'comments.json'), 'utf8'));
      return Array.isArray(threads) ? new Map(threads.map((one) => [one?.id, one?.panelId])) : null;
    } catch (error) {
      return error.code === 'ENOENT' ? new Map() : null;
    }
  };

  const read = async (id) => {
    let text;
    try {
      text = await readFile(pathOf(id), 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return { rev: 0, proposals: [] };
      throw new BufferError('unavailable', `方案记录（${PROPOSALS_FILE}）读不了：${error.message}`);
    }
    let stored = null;
    try {
      stored = JSON.parse(text);
    } catch {
      // 和结构不对一样处理。
    }
    if (stored?.v !== 1 || !Number.isSafeInteger(stored.rev) || !Array.isArray(stored.proposals)) {
      console.warn(`方案记录 ${pathOf(id)} 坏了，当作没有方案，下次改动时重写`);
      // 版本号不能变小：视图按它认新旧。用现在的秒数，比改坏之前数出来的大。
      return { rev: Math.floor(Date.now() / 1000), proposals: [] };
    }
    // 两个文件不是一起写的：批注删了而这里没来得及删、批注还没建成或那句话还没写进去而面板先记下了（进程中途退出）的，载入时去掉。
    const threads = await threadsOf(id);
    const stands = (one) => threads === null || holding.has(one.id) || (threads.has(one.thread) && (!one.pending || threads.get(one.thread) === one.id));
    return { rev: stored.rev, proposals: stored.proposals.filter((one) => isStored(one) && stands(one)) };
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

  // 写盘成功了才换掉内存里的。`quiet`：读方案的人看不出变化的改动（只记告知过没有），版本号不动、不推事件。
  const save = async (id, data, proposals, { quiet = false } = {}) => {
    const rev = quiet ? data.rev : data.rev + 1;
    await writeAtomic(pathOf(id), JSON.stringify({ v: 1, rev, proposals }, null, 2) + '\n');
    data.rev = rev;
    data.proposals = proposals;
    if (!quiet) buffer.publish(id, { type: 'proposals', rev });
  };
  // 拿掉面板（批注删了、批注账没写成）：写不进盘也要从内存里拿掉，留着的话它还能被采纳。盘上那份下次改动时重写，或载入时按批注账清。
  const discard = async (id, data, proposals) => {
    try {
      await save(id, data, proposals);
    } catch (error) {
      console.warn(`面板没能从 ${pathOf(id)} 里删掉：${error.message}`);
      data.rev += 1;
      data.proposals = proposals;
      buffer.publish(id, { type: 'proposals', rev: data.rev });
    }
  };

  return {
    /** 这个文件的全部方案（先给的在前）：{ rev, proposals }。文件没登记过抛 not_found。 */
    async list(id) {
      await readMeta(state, id);
      return enqueue(id, async () => {
        const { rev, proposals } = await load(id);
        return structuredClone({ rev, proposals: current(proposals).map(shown) });
      });
    },
    /** 提交要的几样：{ id, title, session, item }；没有这块（没给过、换掉了、批注删了）为 null。 */
    get: (id, proposalId) => enqueue(id, async () => {
      const found = current((await load(id)).proposals).find((one) => one.id === proposalId);
      return found ? { id: found.id, title: found.title, session: found.session, item: found.item } : null;
    }),
    /**
     * 在批注 `thread` 上放一块面板 `panel`（checkProposal 的结果），换掉这条上原来的。`item`：这次登记了结果的条目，没有为 null；
     * `latest`：没登记是因为这条最近一轮已经结束时给它的编号，原来那块正是归到它的就接着归到它（改了面板重给，采纳仍记在同一条上）。
     * 回答 { id, item }。
     * `hold`：调用方还要写批注账（两份记录不是一起写的）。原来那块先留着，回答里多两个函数：账写成了调 keep() 收掉原来的，没写成调 drop() 撤掉新的。
     * 两次调用要在同一个批注队列任务里做完；账里那条线程要记下回答的 id（panelId），进程死在两次写之间时靠它认。
     */
    add: (id, { thread, item, latest = null, session, panel, hold = false }) => enqueue(id, async () => {
      const data = await load(id);
      const old = data.proposals.findLast((one) => one.thread === thread);
      const record = {
        id: `p-${randomBytes(6).toString('hex')}`,
        thread,
        item: item ?? (latest !== null && old?.item === latest ? latest : null),
        session,
        at: new Date().toISOString(),
        ...panel,
        adopted: [],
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
          await discard(id, now, now.proposals.filter((one) => one.id !== record.id));
        }),
      };
    }),
    /**
     * 记一次采纳 { operation, version, at, inputs }：同一个 operation 只记一次（重交会再报）；这块已经没了什么都不做。
     * 只留最近的几次，留满之后比留着的每一次都早的，是记过又滚掉了的那种重交，当作记过了。
     * 按先后放（当时没记上、重交时才补的排回原处）；上报问题之后的采纳才清掉那个问题。
     */
    adopted: (id, proposalId, { operation, version, at, inputs }) => enqueue(id, async () => {
      const data = await load(id);
      const found = data.proposals.find((one) => one.id === proposalId);
      if (!found || found.adopted.some((one) => one.operation === operation)) return;
      const entry = { operation, version, at, inputs };
      if (found.adopted.length >= MAX_ADOPTIONS && found.adopted.every((one) => notAfter(entry, one))) return;
      const later = found.adopted.findIndex((one) => notAfter(entry, one) && !notAfter(one, entry));
      const place = later < 0 ? found.adopted.length : later;
      const { trouble, ...rest } = found;
      const next = {
        ...rest,
        adopted: [...found.adopted.slice(0, place), entry, ...found.adopted.slice(place)].slice(-MAX_ADOPTIONS),
        ...(trouble && at < trouble.at ? { trouble } : {}),
      };
      await save(id, data, data.proposals.map((one) => (one === found ? next : one)));
    }),
    /**
     * 视图报「这块算不出来」：{ reason（error、invalid、timeout）, message?, inputs? }，记在面板上、只留最近一次。
     * reason 和截短后的 message 都和记着的一样就是同一个问题（拖动时取值一直在变，不算新问题）：什么都不动。回答 { rev }。
     */
    async trouble(id, proposalId, { reason, message = '', inputs } = {}) {
      if (!TROUBLE_REASONS.includes(reason)) throw new BufferError('invalid', `reason 应为 ${TROUBLE_REASONS.join('、')} 之一`);
      if (typeof message !== 'string') throw new BufferError('invalid', 'message 应为字符串');
      if (inputs !== undefined && !isObject(inputs)) throw new BufferError('invalid', 'inputs 应为对象');
      await readMeta(state, id);
      return enqueue(id, async () => {
        const data = await load(id);
        const found = current(data.proposals).find((one) => one.id === proposalId);
        if (!found) throw new BufferError('not_found', `没有这个方案：${proposalId}`);
        const said = oneLine(message, MAX_TROUBLE_MESSAGE);
        if (found.trouble?.reason === reason && found.trouble.message === said) return { rev: data.rev };
        // 取值按这块面板的控件收拢：不认识的键丢掉，越界的收回来，大小有上限。
        const trouble = { reason, message: said, ...(inputs ? { inputs: coerceInputs(found, inputs) } : {}), at: new Date().toISOString() };
        await save(id, data, data.proposals.map((one) => (one === found ? { ...found, trouble } : one)));
        return { rev: data.rev };
      });
    },
    /**
     * 会话 `session` 给的面板里，还没听过的上报：[{ proposal, thread, title, reason, message, inputs?, at }]。和采纳告知一个规则：
     * 这一次说的要等它的下一次调用到达才记为听过，中途退出只会重复告知，不会漏。
     */
    troubles: (id, session) => enqueue(id, async () => {
      const data = await load(id);
      const key = `${id}\0${session}`;
      const told = telling.get(key);
      if (told) {
        telling.delete(key);
        // 面板换掉了、或又报了别的问题的，对不上，不记。
        const heard = (one) => told.get(one.id) === JSON.stringify(one.trouble);
        if (data.proposals.some(heard)) await save(id, data, data.proposals.map((one) => (heard(one) ? { ...one, trouble: { ...one.trouble, heard: true } } : one)), { quiet: true });
      }
      const pending = current(data.proposals).filter((one) => one.session === session && one.trouble && !one.trouble.heard);
      if (pending.length > 0) telling.set(key, new Map(pending.map((one) => [one.id, JSON.stringify(one.trouble)])));
      return structuredClone(pending.map((one) => {
        const { heard: _heard, ...said } = one.trouble;
        return { proposal: one.id, thread: one.thread, title: one.title, ...said };
      }));
    }),
    /**
     * 一条批注上的面板，给读这条批注的助手接着改用：{ proposal, title, controls, compute?, presets, adopted?（最近一次 { version, at, inputs }）, trouble? }；没有为 null。
     */
    panelOf: (id, thread) => enqueue(id, async () => {
      const found = (await load(id)).proposals.findLast((one) => one.thread === thread);
      if (!found) return null;
      const { id: proposal, title, controls, compute, presets, adopted, trouble } = shown(found);
      const last = adopted.at(-1);
      return structuredClone({
        proposal, title, controls, ...(compute === undefined ? {} : { compute }), presets,
        ...(last ? { adopted: { version: last.version, at: last.at, inputs: last.inputs } } : {}),
        ...(trouble ? { trouble } : {}),
      });
    }),
    /** 批注线程删了：它上面的面板跟着删。 */
    dropThread: (id, thread) => enqueue(id, async () => {
      const data = await load(id);
      if (data.proposals.some((one) => one.thread === thread)) await discard(id, data, data.proposals.filter((one) => one.thread !== thread));
    }),
  };
}

const stores = new WeakMap(); // 缓冲层 → 它的方案存储：工具、批注和服务用同一份
export function proposalsFor(buffer, state) {
  if (!stores.has(buffer)) stores.set(buffer, createProposals({ state, buffer }));
  return stores.get(buffer);
}
