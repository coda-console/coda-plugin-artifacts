// 协作层的动作（docs/runtime.md 第 2 节）：snapshot、commit、receipt，和它们用到的依据、操作编号、采纳告知。和文件格式无关。
// - 依据（第 3 节）按文件和会话记：最近一次完整读到的版本，或自己最近一次写成的版本，取较新的。存在状态目录的 files/<编号>/runtime.json：
//   { v: 1, sessions: { <会话>: { basis?, tag?, whole?, heard?, at } } }（tag：那一版那一批的编号，版本记录换过、版本号又对上时靠它认出不是同一版；
//   没有 tag 的旧记录只比版本号。whole：最近一次把整份看全时的版本，见 hasSeenWhole。heard：这个会话已确认听过的最后一次采纳的操作编号）。
//   写不进只留一条警告。没有这个文件、内容坏了、读不出来、这个会话被挤掉了，全都当没有记录：没有记录的会话只能新建，改、删已有内容要先读
//   （带着 ifMatch 却没有记录，说明读过而记录没了，或哈希不是整份读来的），所以丢记录最多多读一遍。
// - 依据只由读和核对过依据的写入往前走：没读过就新建成了的、同一编号重交的，不算读过。
// - 核对依据不在这里做：缓冲层在写入的同一个串行任务里（磁盘上的外部改动并进来之后）调这里给的判断（unchangedSince、exactly）。
// - 操作编号：同一编号、同样的内容回答原来的结果（缓冲层按版本记录认，进程重启后也认得）；同一编号内容不同报 operation_reused。
// - 查回执：视图的提交从一进来到有了结果都记着（只在内存里），同一编号的先等它们做完再读版本记录。所以「没有」是确定的：到过模块的都算完了，
//   没有这次提交；请求还在路上的不算。进程重启后没有正在做的，版本记录就是全部。
import { parseJson } from './json.mjs';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isMine } from './changes.mjs';
import { BufferError, reusedOperation, reasonOf, toPerson } from './errors.mjs';
import { fileDir, isAbsent, readMeta, sha256, writeAtomic } from './files.mjs';
import { formatOf } from './formats/index.mjs';
import { inputsOf, readHistory, receiptsOf } from './history.mjs';
import { stable } from './stable.mjs';
import { standingOf } from './steps.mjs';
import { isReplaced, turnOf, writeIn } from './turns.mjs';

export const RUNTIME_FILE = 'runtime.json';

const MAX_SESSIONS = 200;
/** 操作编号：要能直接放进地址里。 */
const OPERATION = /^[A-Za-z0-9._:-]{1,128}$/;

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isVersion = (value) => Number.isSafeInteger(value) && value >= 0;

/** 连着几次因为 stale 没写成，就要求停下来告诉人。 */
export const STALE_LIMIT = 3;
/** 助手写入的依据不成立时给它的话。`basis` 为 null：没有它读过这份文件的记录。 */
export const staleMessage = ({ basis, current, streak }) => {
  const why = () => (basis < current
    ? `整批没写：从你依据的版本 ${basis}（最近一次读到或写成的）到现在的版本 ${current}，这份文件别人改过，改了什么见 changeNotice（没有这个键是改了又改回）。`
    : `整批没写：这个文件的版本记录换过了，现在的版本 ${current} 和你依据的版本 ${basis} 对不上是哪一份。`);
  return [
    ...(basis === null
      ? ['整批没写：没有你读过这份文件的记录，改、删已有内容要先有它。先重新读取再写（分段读的要读全）。']
      : [why(), '重新读取，按现在的内容算好再写；只看告知不算读过。']),
    ...(streak >= STALE_LIMIT ? [`已经连着 ${streak} 次${basis === null ? '' : '因为别人在改'}没写成：停下来把情况告诉人，不要再试。`] : []),
  ].join('');
};

export const newOperation = () => `o-${randomBytes(6).toString('hex')}`;
export function checkOperation(value) {
  if (typeof value !== 'string' || !OPERATION.test(value) || value === '.' || value === '..') throw new BufferError('invalid', 'operation 应为 1～128 个字母、数字或 . _ : - 组成的编号');
  return value;
}

/** 一次提交的内容指纹：同一操作编号再来时比它。依据不算在内（重交的一方带的还是旧依据）。 */
export const requestOf = (parts) => sha256(JSON.stringify(stable(parts)));

const stale = (basis, current) => new BufferError('stale', basis === null
  ? '没有读过这份文件的记录，什么都没写'
  : basis === current
    ? `依据的版本 ${basis} 和现在的版本号一样，但版本记录换过了，不是同一份；什么都没写`
    : `依据的是版本 ${basis}，现在是版本 ${current}，什么都没写`, { basis, current });

/** 提交的依据（整份，docs/runtime.md 第 4.5 节）：要和现在的版本完全相等；`log` 给了（快照里的版本记录编号）也要对得上。 */
export const exactly = (basis, log) => ({ version, log: current }) => {
  if (version !== basis || (log !== undefined && log !== current)) throw stale(basis, version);
};

/** 版本 v 那一批的编号；没有这一版为 undefined。 */
const tagOf = (history, v) => history.versions.find((one) => one.v === v)?.entries[0].b;

/**
 * 助手写入的依据（版本号，或 runtime.basisOf 给的 { version, tag }；null 是没有记录，一律不成立）：依据的那一版之后有别人（人、别的会话、外部程序）产生的版本就不成立，
 * 自己会话的不算。依据之后的每一版都要在记录里、都是自己的，缺一版就没法确认，按不成立算；记下的 tag 和记录里那一版的对不上
 * （记录换过、版本号又对上了）也不成立。
 */
export const unchangedSince = (given, session) => async ({ version, history }) => {
  if (given === null) throw stale(null, version);
  const { version: basis, tag } = typeof given === 'number' ? { version: given } : given;
  if (version >= basis) {
    const log = await history();
    if (tag === undefined || tagOf(log, basis) === tag) {
      const versions = new Map(log.versions.map((one) => [one.v, one]));
      const who = { actor: 'agent', session };
      let next = basis + 1;
      while (next <= version && versions.has(next) && isMine(versions.get(next), who)) next += 1;
      if (next > version) return;
    }
  }
  throw stale(basis, version);
};

export function createRuntime({ state, buffer }) {
  const files = new Map(); // 文件编号 → Promise<Map(会话 → { basis?, tag?, whole?, heard?, at })>
  const queues = new Map();
  const streaks = new Map(); // 文件编号 + 会话 → 连着几次 stale（只在内存里）
  const telling = new Map(); // 文件编号 + 会话 → 已经告知、还没确认的最后一次采纳的操作编号
  const doing = new Map(); // 文件编号 → Map(操作编号 → Set(正在做的提交 { done, leave }))
  const pathOf = (id) => join(fileDir(state, id), RUNTIME_FILE);
  const keyOf = (id, session) => `${id}\0${session}`;

  /** 包住提交：一进来就记下，有了结果（成或败）再去掉。 */
  const tracked = (submit) => (id, body, options) => {
    const result = submit(id, body, options);
    const { promise: done, resolve, reject } = Promise.withResolvers();
    done.catch(() => {}); // 可能没有人在等
    const one = { done, leave: () => reject(new BufferError('unavailable', '插件刚关掉这份文件，还不知道这次改动写进去没有')) };
    const { operation } = body;
    if (!doing.has(id)) doing.set(id, new Map());
    const ofFile = doing.get(id);
    if (!ofFile.has(operation)) ofFile.set(operation, new Set());
    const same = ofFile.get(operation).add(one);
    const end = () => {
      same.delete(one);
      if (same.size === 0) ofFile.delete(operation);
      if (ofFile.size === 0) doing.delete(id);
      resolve();
    };
    result.then(end, end);
    return result;
  };
  /** 等到没有这个编号的提交正在做。文件释放了（模块关闭）还没有结果的，以 unavailable 失败，不一直等。 */
  const finished = async (id, operation) => {
    for (let same; (same = doing.get(id)?.get(operation)); ) await Promise.all([...same].map(({ done }) => done));
  };
  buffer.onRelease?.((id) => {
    for (const same of doing.get(id)?.values() ?? []) for (const { leave } of same) leave();
  });

  const enqueue = (id, task) => {
    const run = (queues.get(id) ?? Promise.resolve()).then(task);
    const tail = run.catch(() => {});
    queues.set(id, tail);
    tail.then(() => queues.get(id) === tail && queues.delete(id));
    return run;
  };
  // 盘上记着的：会话 → 记下的字段。没有这个文件、内容坏了、读不出来，都是空的（当没有记录是安全的，见文件头）。
  const read = async (id) => {
    const turn = turnOf(fileDir(state, id));
    const own = (sessions) => Object.assign(sessions, { turn }); // 照的是第几回的记录（turns.mjs）
    try {
      const stored = parseJson(await readFile(pathOf(id), 'utf8'));
      if (stored?.v === 1 && isObject(stored.sessions)) return own(new Map(Object.entries(stored.sessions).filter(([, one]) => isObject(one))));
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn(`${pathOf(id)} 读不了，当没有记录：${error.message}`);
    }
    return own(new Map());
  };
  const load = (id) => {
    if (!files.has(id)) files.set(id, read(id));
    return files.get(id);
  };
  buffer.onRelease?.((id) => enqueue(id, () => files.delete(id)));
  // 记录整本换掉了（carry.mjs）：依据、连着没写成的次数、告知过的采纳，说的都是旧那本的版本。
  buffer.onReplace?.((id) => {
    files.delete(id);
    for (const map of [streaks, telling]) for (const key of map.keys()) if (key.startsWith(`${id}\0`)) map.delete(key);
  });

  const entryOf = (id, session) => enqueue(id, async () => (await load(id)).get(session) ?? {});
  /** 改一个会话记下的东西：`change(现在的)` 回答要换成的字段，什么都不换回答 null。 */
  const update = (id, session, change) => enqueue(id, async () => {
    const sessions = await load(id);
    const before = sessions.get(session) ?? {};
    const changed = change(before);
    if (!changed) return;
    sessions.delete(session);
    sessions.set(session, { ...before, ...changed, at: new Date().toISOString() });
    while (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value); // 按最近一次改动排，丢最久没动的
    try {
      await writeIn(fileDir(state, id), sessions.turn, () => writeAtomic(pathOf(id), JSON.stringify({ v: 1, sessions: Object.fromEntries(sessions) }, null, 2) + '\n'));
    } catch (error) {
      if (error.code !== 'ENOENT' && !isReplaced(error)) console.warn(`依据没写进 ${pathOf(id)}：${error.message}`); // ENOENT：这个文件的状态目录没了
    }
  });
  // 依据只往新的走；记下的比现在的版本还新（换过状态目录）就以这次的为准。
  // `full`：这次是读，看全了（true）还是读到末尾但有读不出来的部分（false）；写成之后和只管依据的读不给。
  // 依据和看全在一笔里写下：盘上不会出现依据前进了、旧的「看全过」还留着。
  const advance = async (id, session, version, full) => {
    if (!isVersion(version)) return;
    const head = await buffer.version(id);
    const log = await readHistory(state, id).catch(() => null);
    const tagAt = (v) => (log ? tagOf(log, v) : undefined);
    await update(id, session, ({ basis, tag, whole }) => {
      // 记下的依据还算数：不比现在的版本新，记录里那一版还是当时那一批。
      const valid = isVersion(basis) && basis <= head && (tag === undefined || tagAt(basis) === tag);
      const next = valid ? Math.max(basis, version) : version;
      // 读到的比记下的依据旧（并发的读）：看全没有以新的那次为准。
      const kept = valid ? whole : undefined;
      const seen = full === undefined || next !== version ? kept : full ? version : undefined;
      return next === basis && tagAt(next) === tag && seen === whole ? null : { basis: next, tag: tagAt(next), whole: seen };
    });
  };

  // 回执给调用方看的样子。取值里的大字段在版本记录里是引用，这里解开（读不了的见 history.mjs 的 inputsOf）。
  const receiptFor = async (id, { operation, version, at, actor, session, changed, proposal, thread, inputs, item }) => ({
    operation, version, at, actor, session, changed,
    ...(proposal ? { proposal, ...(thread ? { thread } : {}) } : {}),
    ...(inputs !== undefined ? await inputsOf(state, id, inputs) : {}),
    ...(item ? { item } : {}),
  });

  // 版本记录里的全部回执。只读版本记录，不载入文件；读不了报 log_failed。
  const recorded = async (id) => {
    await readMeta(state, id);
    try {
      return receiptsOf(await readHistory(state, id));
    } catch (error) {
      throw new BufferError('log_failed', `版本记录读不了：${reasonOf(error, '版本记录读不了')}`);
    }
  };

  return {
    /** 这个会话完整读到了版本 `version`（读取的一方自己取了快照时用）。`whole`：有整份覆盖写法的格式给，看全了没有。 */
    read: (id, session, version, { whole } = {}) => advance(id, session, version, whole),
    /** 读一份（先核对磁盘），这个会话的依据记到读到的这一版。回答缓冲层的快照。 */
    async snapshot(id, { session }) {
      const snapshot = await buffer.snapshot(id, { checkDisk: true });
      await advance(id, session, snapshot.version, !snapshot.problem);
      return snapshot;
    },
    /** 这个会话现在的依据 { version, tag? }（交给 unchangedSince）；没有记录为 null。 */
    basisOf: async (id, session) => {
      const { basis, tag } = await entryOf(id, session);
      return isVersion(basis) ? { version: basis, ...(tag === undefined ? {} : { tag }) } : null;
    },
    /** 最近一次完整读到的版本；自己的写入只前移写入依据。 */
    async wholeVersionOf(id, session) {
      const { whole } = await entryOf(id, session);
      return isVersion(whole) ? whole : null;
    },
    /**
     * 看全过：这个会话把这份东西完整读到过（没有读不出来的部分）。整份覆盖的写法只给看全过的会话用（docs/runtime.md 第 3 节「没看过的内容不能覆盖」）。
     * 记的是看全那一次的版本（`whole`，和依据在读的同一笔里写下）。之后别人改过由依据拦；自己的写入让依据往前走，但不算看过。
     * 自己恢复出来的内容没看过：那一版之后版本记录里有恢复就不算数（取自版本记录，不靠另写一笔）。
     */
    async hasSeenWhole(id, session) {
      const { whole } = await entryOf(id, session);
      if (!isVersion(whole)) return false;
      const log = await readHistory(state, id).catch(() => null);
      return log !== null && !log.versions.some((one) => one.v > whole && one.restoredFrom);
    },
    /** 写成了：连着 stale 的次数清零。`version` 不为 null 就记为依据——只给核对过依据、产生了版本的写入传，没核对过的不算读过。 */
    async wrote(id, session, version) {
      streaks.delete(keyOf(id, session));
      await advance(id, session, version);
    },
    /** 这个会话又有一次因为 stale 没写成：回答连着第几次。 */
    staleAgain(id, session) {
      const count = (streaks.get(keyOf(id, session)) ?? 0) + 1;
      streaks.set(keyOf(id, session), count);
      return count;
    },

    /**
     * 这个会话给的方案里，人采纳了而它还没听过的那些（版本记录里的回执，按先后）。这一次告知的要等它的下一次调用到达才算听过
     * （和读取位置一个规则，中途退出只会重复告知，不会漏）。
     */
    async adoptions(id, session) {
      const key = keyOf(id, session);
      const last = telling.get(key);
      if (last !== undefined) {
        telling.delete(key);
        await update(id, session, () => ({ heard: last }));
      }
      if ((await buffer.version(id)) === null) return []; // 版本记录读不了：这次不说
      const all = await buffer.adoptions(id, session);
      if (all.length === 0) return [];
      const { heard } = await entryOf(id, session);
      const pending = all.slice(all.findIndex((record) => record.operation === heard) + 1);
      if (pending.length === 0) return [];
      const told = await Promise.all(pending.map(async (record) => ({ ...await receiptFor(id, record), changed: record.changed })));
      telling.set(key, pending.at(-1).operation); // 内容拿到手了才算要说
      return told;
    },

    /**
     * 人（视图）的提交（docs/module-api.md 第 14 节）：{ session, stack?, basis, operation, proposal?, inputs?, writes }。记为 person；
     * 依据要和现在的版本完全相等。`comments`：批注（方案归到某条交办时，写入和它的队列排在一起）；
     * `proposals`：方案的存储 { get(文件编号, 方案编号), adopted(文件编号, 方案编号)（写成了，通知它） }，没有注入时带方案的提交报 not_found。
     * 回答回执。
     */
    commit: tracked(async (id, body, { comments, proposals = null }) => {
      const { session = null, stack = null, basis, operation, proposal = null, inputs = null, writes } = body;
      if (session !== null && (typeof session !== 'string' || !session || session.length > 200)) throw new BufferError('invalid', 'session 应为视图所在的会话编号');
      checkOperation(operation);
      if (!isObject(basis) || basis.kind !== 'artifact' || !isVersion(basis.version) || (basis.log !== undefined && basis.log !== null && typeof basis.log !== 'string')) {
        throw new BufferError('invalid', 'basis 应为 { kind: "artifact", version, log? }');
      }
      if (!Array.isArray(writes)) throw new BufferError('invalid', 'writes 应为数组');
      if (proposal !== null && (typeof proposal !== 'string' || !proposal)) throw new BufferError('invalid', 'proposal 应为方案编号');
      if (inputs !== null && (!isObject(inputs) || proposal === null)) throw new BufferError('invalid', 'inputs 应为对象，而且只和 proposal 一起给');
      const format = formatOf((await readMeta(state, id)).path);
      const other = writes.find((write) => typeof write?.path === 'string' && format.isPath(write.path) && !format.isPersisted(write.path));
      if (other) throw new BufferError('invalid', `提交只能写 ${format.labels.persistedPaths}：${other.path}`);
      const request = requestOf({ actor: 'person', session, writes, proposal, inputs });

      const finish = (record) => receiptFor(id, record);
      // 先认重交：受理过的提交带的是旧依据，方案也可能已经删了，文件也可能已经不在了（那就只看版本记录）。
      const prior = await buffer.operation(id, operation).catch(async (error) => {
        if (error.code === 'read_only') throw error;
        const recorded = await readHistory(state, id).then((history) => receiptsOf(history).find((one) => one.operation === operation), () => undefined);
        if (!recorded) throw error;
        return recorded;
      });
      if (prior) {
        if (prior.request !== request) throw reusedOperation(prior);
        return finish(prior);
      }
      let info = null;
      if (proposal !== null) {
        info = (await proposals?.get(id, proposal)) ?? null;
        if (!info) throw new BufferError('not_found', `没有这个方案：${proposal}`);
      }
      const item = typeof info?.item === 'string' && info.item ? info.item : null;
      const onBasis = exactly(basis.version, basis.log ?? undefined);
      // 排队期间批注可能整条删了、面板换了一块：写之前和依据一起再认一次。每块面板编号不同，拿得到就还是这一块。
      const check = info === null ? onBasis : async (now) => {
        if (!(await proposals.get(id, proposal))) throw new BufferError('not_found', `方案 ${proposal} 已经不在了（批注删了，或换了一块新的），什么都没写`);
        // 先于依据：页面听到了新的版本、依据对得上，编号也可能已经指着别的东西。
        if (format.panelReplaced && info.base !== undefined && format.baseOf(now.documents) !== info.base) throw toPerson('replaced', format.panelReplaced);
        onBasis(now);
      };
      const write = () => buffer.write(id, writes, {
        actor: 'person',
        session,
        stack,
        checkDisk: true,
        check,
        // 方案是助手写的：按助手写入的规则核对软锁和规整。
        guard: info !== null,
        ...(item ? { item } : {}),
        operation: {
          id: operation,
          request,
          ...(info ? { proposal: { id: proposal, title: String(info.title ?? '') }, proposalSession: info.session ?? null, ...(info.thread ? { thread: info.thread } : {}), inputs: inputs ?? {} } : {}),
        },
      });
      // 带方案的提交和批注的改动（删批注、换面板）排同一个队列：核对过面板到写进去之间插不进它们。
      // 互相等的顺序只有 批注 → 缓冲层 → 方案，没有反过来的。
      const { record } = info ? await comments.exclusive(id, write) : await write();
      // 采纳已经记进版本记录，这里只是让开着的页面重取面板：出错不让提交失败。
      if (info) {
        try {
          await proposals.adopted(id, proposal);
        } catch (error) {
          console.warn(`方案 ${proposal} 被采纳了（提交 ${operation}），页面没得到通知：${error.message}`);
        }
      }
      return finish(record);
    }),

    /** 凭操作编号查回执，同一编号正在做的先等它有结果；没有这次提交（没提交过，或被拒绝）报 not_found。只读版本记录，不载入文件。 */
    async receipt(id, operation) {
      checkOperation(operation);
      await finished(id, operation);
      const record = (await recorded(id)).find((one) => one.operation === operation);
      if (!record) throw new BufferError('not_found', `没有这次提交：${operation}`);
      return receiptFor(id, record);
    },

    /**
     * 方案 `proposal` 的全部采纳 [{ operation, version, stands? }]，按先后：视图据此一路追到第一次采纳之前。取自版本记录，面板列表上只带最近几次。
     * 没产生版本的（取值没变）不算。`stands`：那一步还在（没撤，或者撤了又重做）；步骤账上说不准的（没有账的格式、外面动过）没有这一格。
     * 只读版本记录，不载入文件。
     */
    async adoptionsOf(id, proposal) {
      const made = (await recorded(id)).filter((one) => one.proposal?.id === proposal && one.changed.length > 0);
      if (made.length === 0) return [];
      const stood = standingOf((await readHistory(state, id)).versions);
      return made.map(({ operation, version }) => ({ operation, version, ...(stood.has(operation) ? { stands: stood.get(operation) } : {}) }));
    },
  };
}

const runtimes = new WeakMap(); // 缓冲层 → 它的协作层：工具、批注和服务用同一份
export function runtimeFor(buffer, state) {
  if (!runtimes.has(buffer)) runtimes.set(buffer, createRuntime({ state, buffer }));
  return runtimes.get(buffer);
}
