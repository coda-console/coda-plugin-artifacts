// 读取位置：每个文件、每个「读的一方」上次被告知到哪个版本。存在状态目录的 files/<编号>/seen.json，说明见 docs/module-api.md 第 13 节。
//
// { v: 1, agents: { <会话>: { version, at, seq? } }, views: { <会话>: { version, at, seq? } } }
// - agents：助手会话的位置（读、写白板的结果里附改动告知，之后前移）；views：视图的位置（视图自己报看到哪了，会话编号是视图自报的）。
//   两边分开存：同一个会话里的助手和视图是两个不同的读者；
// - version：非负整数，是版本记录里的版本号（history.mjs）；at：ISO 时间串，这条位置最后一次前移的时间；
//   seq：非负整数，写出的先后（每次前移取整份文件里最大的加一，没有按 0）：每边最多 MAX_SEEN 项，写出时丢最早的（at 相同按 seq）。
// 读到的文件结构不对（读不成 JSON、字段不合法、v 不认识）就当没有读取位置（所有读者都像第一次碰这个文件），不挡读写，下一次写出时整份换掉。
//
// 写盘：先写临时文件再改名（files.mjs 的 writeAtomic），同一个文件的读改写排成一队（串行，并发的两个读者不会互相盖掉）。
// 不漏告知（核心规则）：落盘的位置不能领先于助手确实收到的告知。算出告知、交给助手之间进程可能退出，所以
// - 告知别人的改动的那一步（step 的 told）只前移内存里的位置，落盘的仍是前移之前的（hold）；
// - 助手的下一次读或写到达（说明上一个结果收到了）时才把 hold 放掉，并在后台写盘（不在这次调用的等待路径上）；
// - 缓冲层释放这个文件、关闭时写的也是 hold 之前的位置。
// 所以中断后重开只会重复告知，不会漏。位置只在这几种时候写盘：读者第一次出现（没有告知）、上一次告知被确认、视图明确前移。
// 只越过读者自己的改动的前移（每次读、写都有）只记在内存里：丢了也不要紧——重载之后从旧位置重算，那一段全是自己的改动，
// 照样不告知、位置照样前移到同一处。所以读不会因为这个写盘；缓冲层释放这个文件时顺带写一次（尽力而为，写不进不报错）。
// 内存里只留还没写盘的（和磁盘一样的随用随丢）和还没被确认的告知，所以长期运行不会越积越多。
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileDir, isAbsent, writeAtomic } from './files.mjs';
import { isReplaced, turnOf, writeIn } from './turns.mjs';

export const SEEN_FILE = 'seen.json';
export const MAX_SEEN = 200;
const MAX_KEY = 200;
export const ROLES = Object.freeze(['agents', 'views']);

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const entryOk = (one) => isObject(one) && Number.isSafeInteger(one.version) && one.version >= 0 && typeof one.at === 'string' && Number.isFinite(Date.parse(one.at))
  && (one.seq === undefined || (Number.isSafeInteger(one.seq) && one.seq >= 0));
const roleOk = (map) => isObject(map) && Object.keys(map).length <= MAX_SEEN
  && Object.entries(map).every(([session, one]) => session !== '' && session.length <= MAX_KEY && entryOk(one));

/** 校验位置文件的结构，不合法抛 Error。回答原对象。 */
export function checkSeen(stored) {
  const bad = (what) => {
    throw new Error(`${SEEN_FILE} 的结构不对：${what}`);
  };
  if (!isObject(stored)) bad('不是对象');
  if (stored.v !== 1) bad('v 不是 1');
  for (const role of ROLES) if (!roleOk(stored[role])) bad(`${role} 不是「会话 → { version, at, seq? }」（会话 1～${MAX_KEY} 个字符，至多 ${MAX_SEEN} 项）`);
  return stored;
}

// 内存里一个读者的位置：{ version, at, seq, hold }。hold：告知了别人的改动、还没被确认时，落盘用的位置（前移之前的）；没有为 null。
const recOf = ([session, one]) => [session, { version: one.version, at: one.at, seq: one.seq ?? 0, hold: null }];
const emptyEntry = () => ({ agents: new Map(), views: new Map(), dirty: false, damaged: false });
const fromStored = (stored) => ({ ...Object.fromEntries(ROLES.map((role) => [role, new Map(Object.entries(stored[role]).map(recOf))])), dirty: false, damaged: false });
const holding = (entry) => ROLES.some((role) => [...entry[role].values()].some((rec) => rec.hold !== null));
const nextSeq = (entry) => 1 + Math.max(0, ...ROLES.flatMap((role) => [...entry[role].values()].map((rec) => rec.seq)));

/** 落盘的样子：每个读者落盘的是 hold ?? version；每边最多 MAX_SEEN 项（丢最早的：at 早的，at 相同 seq 小的）。 */
export function buildSeen(entry) {
  const trimmed = (map) => Object.fromEntries([...map]
    .sort((a, b) => Date.parse(b[1].at) - Date.parse(a[1].at) || (b[1].seq ?? 0) - (a[1].seq ?? 0))
    .slice(0, MAX_SEEN)
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([session, rec]) => [session, { version: rec.hold ?? rec.version, at: rec.at, seq: rec.seq ?? 0 }]));
  return { v: 1, ...Object.fromEntries(ROLES.map((role) => [role, trimmed(entry[role])])) };
}

/** 读一个文件的位置文件：{ ok: true, agents, views（Map: 会话 → { version, at, seq, hold: null }） }，没有文件或读不了、结构不对时 ok: false（damaged：文件在但不能用；unreadable：这一次读失败了，再读也许读得到）。 */
export async function readSeen(state, id) {
  let text;
  try {
    text = await readFile(join(fileDir(state, id), SEEN_FILE), 'utf8');
  } catch (error) {
    return isAbsent(error) ? { ok: false, damaged: false } : { ok: false, damaged: true, unreadable: true };
  }
  try {
    const entry = fromStored(checkSeen(JSON.parse(text)));
    return { ok: true, agents: entry.agents, views: entry.views };
  } catch {
    return { ok: false, damaged: true };
  }
}

/**
 * 一个状态目录的读取位置存储。`buffer`：缓冲层，释放文件时顺带写盘、丢掉缓存。
 * `step(id, role, session, fn, { strict })`：在这个文件的队列里做一步：fn(现在的位置，没有为 null) 回答
 * { to（新位置，不给就不动）, told（这一步告知了别人的改动：落盘的位置先不前移，见文件头）, force（允许往回退，默认只往前）, persist（要不要写盘）, value（step 的回答）}。
 * 一步开始时，这个读者还没被确认的告知算确认了（它又来调用了），放掉 hold 并在后台写盘。
 * 写盘失败：strict 为真时这一步对位置的改动撤销并抛出，否则只留一条警告（位置留在内存里，下次写盘一并写出）。
 */
export function createSeen({ state, buffer }) {
  const cache = new Map(); // 文件编号 → 内存里的位置（还没写盘的、还没被确认的才留着）
  const queues = new Map();
  const pending = new Set(); // 后台写盘（settled 等它们）
  const pathOf = (id) => join(fileDir(state, id), SEEN_FILE);

  const enqueue = (id, task) => {
    const run = (queues.get(id) ?? Promise.resolve()).then(task);
    const tail = run.catch(() => {});
    queues.set(id, tail);
    tail.then(() => queues.get(id) === tail && queues.delete(id));
    return run;
  };
  const background = (id, task) => {
    const run = enqueue(id, task).catch(() => {});
    pending.add(run);
    run.then(() => pending.delete(run));
  };

  async function load(id) {
    if (cache.has(id)) return cache.get(id);
    const turn = turnOf(fileDir(state, id));
    const read = await readSeen(state, id);
    if (read.ok) return { turn, agents: read.agents, views: read.views, dirty: false, damaged: false };
    return { ...emptyEntry(), turn, damaged: read.damaged };
  }
  // 内存里的位置不用留了（和磁盘一样、也没有等确认的告知）就丢掉。
  const settle = (id, entry) => {
    if (entry.turn !== turnOf(fileDir(state, id))) return; // 说的是换掉的那本记录
    if (entry.dirty || holding(entry)) cache.set(id, entry);
    else if (cache.get(id) === entry) cache.delete(id);
  };

  async function save(id, entry, { strict }) {
    try {
      const text = JSON.stringify(checkSeen(buildSeen(entry)), null, 2) + '\n';
      await writeIn(fileDir(state, id), entry.turn, () => writeAtomic(pathOf(id), text)); // 写出前自检：写不出不合法的文件
      entry.dirty = holding(entry); // 有等确认的告知时，磁盘落后内存是对的
      entry.damaged = false;
    } catch (error) {
      if (strict) throw error;
      if (error.code !== 'ENOENT' && !isReplaced(error)) console.warn(`读取位置没写进 ${pathOf(id)}：${error.message}`);
    }
  }

  const step = (id, role, session, fn, { strict = false } = {}) => enqueue(id, async () => {
    const entry = await load(id);
    const map = entry[role];
    const before = map.get(session);
    const saved = before ? { ...before } : null; // 撤销用
    const wasDirty = entry.dirty;
    if (before?.hold != null) { // 上一次告知的结果收到了（又来调用了）：落盘的位置可以前移到它，后台写
      before.hold = null;
      entry.dirty = true;
      background(id, () => save(id, entry, { strict: false }).then(() => settle(id, entry)));
    }
    const current = before?.version ?? null;
    const { to = null, told = false, force = false, persist = false, value = null } = await fn(current);
    if (to !== null && !(Number.isSafeInteger(to) && to >= 0)) throw new TypeError(`位置应为非负整数：${to}`);
    if (to !== null && (current === null || to > current || (force && to !== current))) {
      map.delete(session);
      map.set(session, { version: to, at: new Date().toISOString(), seq: nextSeq(entry), hold: told && current !== null ? current : null });
      entry.dirty = true;
    }
    try {
      if (persist || (entry.damaged && entry.dirty)) await save(id, entry, { strict });
    } catch (error) {
      if (saved) map.set(session, saved);
      else map.delete(session);
      entry.dirty = wasDirty;
      settle(id, entry);
      throw error;
    }
    settle(id, entry);
    return value;
  });

  // 缓冲层释放这个文件：还在内存里没写盘的位置顺带写一次（排在已有的步骤之后；告知了还没确认的写的是前移之前的位置）。
  // 没有等确认的告知就丢掉缓存；有的留着，等它的下一次调用确认。
  buffer.onRelease?.((id) => {
    background(id, async () => {
      const entry = cache.get(id);
      if (entry?.dirty) await save(id, entry, { strict: false });
      if (entry) settle(id, entry);
    });
  });

  buffer.onReplace?.((id) => cache.delete(id)); // 记录整本换掉了（carry.mjs）：位置说的是旧那本的版本

  return {
    step,
    /** 后台写盘（确认之后的、释放时顺带的）都做完了才兑现（缓冲层的 close 不等它们；测试关掉重开之前等一下）。 */
    settled: async () => {
      while (pending.size > 0) await Promise.all([...pending]);
    },
    /** 现在的位置（没有为 null）。排在这个文件已有的步骤之后读；不算确认。 */
    get: async (id, role, session) => {
      const run = enqueue(id, async () => {
        const entry = await load(id);
        return entry[role].get(session)?.version ?? null;
      });
      return run;
    },
  };
}

const stores = new WeakMap(); // 缓冲层 → 它的位置存储：工具和服务用同一份（同一个文件的读改写只有一个队列）
/** 这个缓冲层配的位置存储（没有就建一个）。 */
export function seenFor(buffer, state) {
  if (!stores.has(buffer)) stores.set(buffer, createSeen({ state, buffer }));
  return stores.get(buffer);
}
