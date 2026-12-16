// 读取位置：每个文件、每个「读的一方」上次被告知到哪个版本。存在状态目录的 files/<编号>/seen.json，说明见 docs/module-api.md 第 13 节。
//
// { v: 1, agents: { <会话>: { version, at } }, views: { <会话>: { version, at } } }
// - agents：助手会话的位置（读、写白板的结果里附改动告知，之后前移）；views：视图的位置（视图自己报看到哪了，会话编号是视图自报的）。
//   两边分开存：同一个会话里的助手和视图是两个不同的读者；
// - version：非负整数，是版本记录里的版本号（history.mjs）；at：ISO 时间串，这条位置最后一次前移的时间；
// - 每边最多 MAX_SEEN 项，写出时丢掉 at 最早的。
// 读到的文件结构不对（读不成 JSON、字段不合法、v 不认识）就当没有读取位置（所有读者都像第一次碰这个文件），不挡读写，下一次写出时整份换掉。
//
// 写盘：先写临时文件再改名（files.mjs 的 writeAtomic），同一个文件的读改写排成一队（串行，并发的两个读者不会互相盖掉）。
// 位置只在这几种时候写盘：读者第一次出现、告知过别人的改动（位置越过了别人的改动）、视图明确前移。
// 只越过读者自己的改动的前移（每次读、写都有）只记在内存里：丢了也不要紧——重载之后从旧位置重算，那一段全是自己的改动，
// 照样不告知、位置照样前移到同一处。所以读不会因为这个写盘；缓冲层释放这个文件时顺带写一次（尽力而为，写不进不报错）。
// 内存里只留还没写盘的（和磁盘一样的随用随丢），所以长期运行不会越积越多。
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileDir, writeAtomic } from './files.mjs';

export const SEEN_FILE = 'seen.json';
export const MAX_SEEN = 200;
const MAX_KEY = 200;
export const ROLES = Object.freeze(['agents', 'views']);

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const entryOk = (one) => isObject(one) && Number.isSafeInteger(one.version) && one.version >= 0 && typeof one.at === 'string' && Number.isFinite(Date.parse(one.at));
const roleOk = (map) => isObject(map) && Object.keys(map).length <= MAX_SEEN
  && Object.entries(map).every(([session, one]) => session !== '' && session.length <= MAX_KEY && entryOk(one));

/** 校验位置文件的结构，不合法抛 Error。回答原对象。 */
export function checkSeen(stored) {
  const bad = (what) => {
    throw new Error(`${SEEN_FILE} 的结构不对：${what}`);
  };
  if (!isObject(stored)) bad('不是对象');
  if (stored.v !== 1) bad('v 不是 1');
  for (const role of ROLES) if (!roleOk(stored[role])) bad(`${role} 不是「会话 → { version, at }」（会话 1～${MAX_KEY} 个字符，至多 ${MAX_SEEN} 项）`);
  return stored;
}

const emptyEntry = () => ({ agents: new Map(), views: new Map(), dirty: false, damaged: false });
const fromStored = (stored) => ({ ...Object.fromEntries(ROLES.map((role) => [role, new Map(Object.entries(stored[role]))])), dirty: false, damaged: false });

/** 落盘的样子：每边最多 MAX_SEEN 项（丢掉 at 最早的）。 */
export function buildSeen(entry) {
  const trimmed = (map) => Object.fromEntries([...map].sort((a, b) => Date.parse(b[1].at) - Date.parse(a[1].at)).slice(0, MAX_SEEN).sort((a, b) => (a[0] < b[0] ? -1 : 1)));
  return { v: 1, ...Object.fromEntries(ROLES.map((role) => [role, trimmed(entry[role])])) };
}

/** 读一个文件的位置文件：{ ok: true, agents, views（Map: 会话 → { version, at }） }，没有文件或读不了、结构不对时 ok: false（damaged：文件在但不能用）。测试和诊断用。 */
export async function readSeen(state, id) {
  let text;
  try {
    text = await readFile(join(fileDir(state, id), SEEN_FILE), 'utf8');
  } catch (error) {
    return { ok: false, damaged: error.code !== 'ENOENT' };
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
 * { to（新位置，不给就不动）, force（允许往回退，默认只往前）, persist（要不要写盘）, value（step 的回答）}。
 * 写盘失败：strict 为真抛出，否则只留一条警告（位置留在内存里，下次写盘一并写出）。
 */
export function createSeen({ state, buffer }) {
  const cache = new Map(); // 文件编号 → 内存里的位置（还没写盘的才留着）
  const pending = new Set(); // 释放时的顺带写盘（settled 等它们）
  const queues = new Map();
  const pathOf = (id) => join(fileDir(state, id), SEEN_FILE);

  const enqueue = (id, task) => {
    const run = (queues.get(id) ?? Promise.resolve()).then(task);
    const tail = run.catch(() => {});
    queues.set(id, tail);
    tail.then(() => queues.get(id) === tail && queues.delete(id));
    return run;
  };

  async function load(id) {
    if (cache.has(id)) return cache.get(id);
    const read = await readSeen(state, id);
    if (read.ok) return { agents: read.agents, views: read.views, dirty: false, damaged: false };
    return { ...emptyEntry(), damaged: read.damaged };
  }

  async function save(id, entry, { strict }) {
    try {
      await writeAtomic(pathOf(id), JSON.stringify(checkSeen(buildSeen(entry)), null, 2) + '\n'); // 写出前自检：写不出不合法的文件
      entry.dirty = false;
      entry.damaged = false;
    } catch (error) {
      if (strict) throw error;
      if (error.code !== 'ENOENT') console.warn(`读取位置没写进 ${pathOf(id)}：${error.message}`);
    }
  }

  const step = (id, role, session, fn, { strict = false } = {}) => enqueue(id, async () => {
    const entry = await load(id);
    const map = entry[role];
    const current = map.get(session)?.version ?? null;
    const { to = null, force = false, persist = false, value = null } = await fn(current);
    if (to !== null && !(Number.isSafeInteger(to) && to >= 0)) throw new TypeError(`位置应为非负整数：${to}`);
    if (to !== null && (current === null || to > current || (force && to !== current))) {
      map.set(session, { version: to, at: new Date().toISOString() });
      entry.dirty = true;
    }
    if (persist || (entry.damaged && entry.dirty)) await save(id, entry, { strict });
    if (entry.dirty) cache.set(id, entry);
    else cache.delete(id);
    return value;
  });

  // 缓冲层释放这个文件：还在内存里没写盘的位置顺带写一次（排在已有的步骤之后），再丢掉缓存。
  buffer.onRelease?.((id) => {
    const flush = enqueue(id, async () => {
      const entry = cache.get(id);
      if (entry?.dirty) await save(id, entry, { strict: false });
      cache.delete(id);
    }).catch(() => {});
    pending.add(flush);
    flush.then(() => pending.delete(flush));
  });

  return {
    step,
    /** 释放时顺带写盘的都做完了才兑现（缓冲层的 close 不等它们；测试关掉重开之前等一下）。 */
    settled: async () => {
      while (pending.size > 0) await Promise.all([...pending]);
    },
    /** 现在的位置（没有为 null）。排在这个文件已有的步骤之后读。 */
    get: (id, role, session) => step(id, role, session, (current) => ({ value: current })),
  };
}

const stores = new WeakMap(); // 缓冲层 → 它的位置存储：工具和服务用同一份（同一个文件的读改写只有一个队列）
/** 这个缓冲层配的位置存储（没有就建一个）。 */
export function seenFor(buffer, state) {
  if (!stores.has(buffer)) stores.set(buffer, createSeen({ state, buffer }));
  return stores.get(buffer);
}
