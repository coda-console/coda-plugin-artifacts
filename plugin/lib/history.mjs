// 版本：按文件从 ops.jsonl 读出版本，重放出任何一版的内容，把连续的版本合成列表上的一条。见 docs/module-api.md 第 5、12 节。
// - 一个版本是缓冲层的一批改动（人、agent 的一次写，一次外部改动的合并，或载入时文件和记录不一样）之后文件的样子。
//   只看进文件的文档（格式适配器的 isPersisted，白板是 board/meta、elements/<id>）；只动只在内存里的文档（白板的 board/inks、计时器等）的批不是版本。
// - 格式相关的事都问这个文件的格式适配器（放在 history.format：调用方手里有就传给 readHistory，没有的按文件登记的路径找）：哪些路径合法、进文件，列表上一条的摘要，两版的比较。
// - 版本只以 ops.jsonl 为准：一批的每一行都带 v（版本号）、b（批编号）、i（行序号）、n（行数），n 行都在才算这一版（提交边界）。
//   写了一半的批（磁盘满、进程中断）看不到；它的版本号会被之后的批重用，靠批编号分开。
// - snapshots/<v>.json 只是缓存：只为写完整的版本存，读不了、坏了（结构不对、内容哈希对不上）、跑在日志前面的都跳过，
//   从更早的快照或从头重放。
// - 只有以换行结尾的行才算写完：最后一段没有换行的（追加时中断）即使是完整的 JSON 也不算。
// - 列出时同一会话、同一身份、前后相隔不超过 MERGE_MS 的连续版本合成一条；agent 的每批、恢复各自单独一条。
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { BufferError } from './errors.mjs';
import { fileDir, readMeta, sha256, writeAtomic } from './files.mjs';
import { formatOf } from './formats/index.mjs';
import { readLines } from './jsonl.mjs';
import { blobStore, compact, decode } from './blobs.mjs';

export const MERGE_MS = 120_000;
export const CHECKPOINT_EVERY = 50;
const SNAPSHOT = /^(\d+)\.json$/;
const KEEP_LOGS = 8; // 缓存最近几个文件解析过的 ops.jsonl
const snapshotsDir = (state, id) => join(fileDir(state, id), 'snapshots');

/** 存一份快照（缓存）：版本 v 之后的文件内容。大字段先存进 blob（blobs.mjs），sha256 是落盘的 documents 的 JSON 的哈希。 */
export async function writeSnapshot(state, id, { v, documents }) {
  const data = await blobStore(state, id).encode(Object.fromEntries(documents));
  await writeAtomic(join(snapshotsDir(state, id), `${v}.json`), JSON.stringify({ v, blobs: 1, sha256: sha256(JSON.stringify(data)), documents: data }) + '\n');
}

// ops.jsonl 按大小和修改时间缓存（最近 KEEP_LOGS 个文件）。
const logs = new Map();

/** 写回标记的 type：缓冲层每次写回（改名）成功后记一行 { type, hash（写出的字节的 sha256）, v（那时的版本号） }。 */
export const WRITTEN = 'written';

// 归属的条目（agent 的写带 item，推断的另带 inferred）：没有归属的什么都不带，输出和以前一样。
const itemOf = ({ item, inferred }) => (typeof item === 'string' && item ? { item, ...(inferred ? { inferred: true } : {}) } : {});

// { versions：写完整的批，按 v 排序（同一个 v 有几批写完整的，极少：报了失败其实写进去了，取文件里靠后的）,
//   written：最后一个写回标记 { hash, v }，没有为 null }。
async function readBatches(state, id) {
  const path = join(fileDir(state, id), 'ops.jsonl');
  const info = await stat(path).catch((error) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
  if (info === null) return { versions: [], written: null };
  const cached = logs.get(path);
  if (cached?.size === info.size && cached.mtimeMs === info.mtimeMs) return cached.result;
  const batches = new Map(); // 批编号 → { n, lines: Map<i, entry> }
  let written = null;
  // jsonl.mjs 只交回以换行结尾、读得成 JSON 的行（追加时中断留下的半行、残行、「#」分隔都不算）。
  // 带 blobs: 1 的行解开引用，旧格式的行把大字符串换成带原文的 BlobRef：之后都在内存里的样子上比较（blobs.mjs）。
  for (const line of (await readLines(path)).values) {
    const entry = line?.blobs === 1 ? decode(line) : compact(line);
    if (entry?.type === WRITTEN && typeof entry.hash === 'string' && Number.isInteger(entry.v)) written = { hash: entry.hash, v: entry.v };
    // 冲突、恢复等说明行（带 type）和没有提交边界的行不是版本。
    if (entry?.type !== undefined || !Number.isInteger(entry?.v) || typeof entry.b !== 'string' || !Number.isInteger(entry.i) || !Number.isInteger(entry.n)) continue;
    if (!batches.has(entry.b)) batches.set(entry.b, { n: entry.n, lines: new Map() });
    const batch = batches.get(entry.b);
    if (!batch.lines.has(entry.i)) batch.lines.set(entry.i, entry); // 补记时同一行可能写了两次
  }
  const versions = new Map();
  for (const { n, lines } of batches.values()) {
    if (lines.size !== n || ![...lines.keys()].every((i) => i >= 0 && i < n)) continue; // 只写了一半
    const entries = [...lines.values()].sort((a, b) => a.i - b.i);
    const [first] = entries;
    versions.delete(first.v);
    versions.set(first.v, { v: first.v, at: first.at, actor: first.actor, session: first.session ?? null, ...(first.restoredFrom ? { restoredFrom: first.restoredFrom } : {}), ...itemOf(first), entries });
  }
  const result = { versions: [...versions.values()].sort((a, b) => a.v - b.v), written };
  logs.delete(path);
  logs.set(path, { size: info.size, mtimeMs: info.mtimeMs, result });
  if (logs.size > KEEP_LOGS) logs.delete(logs.keys().next().value);
  return result;
}

// 快照目录读不了就当没有快照（只是缓存）。
const listSnapshots = async (state, id) => (await readdir(snapshotsDir(state, id)).catch(() => []))
  .flatMap((name) => (SNAPSHOT.test(name) ? [Number(SNAPSHOT.exec(name)[1])] : []))
  .sort((a, b) => a - b);

/**
 * 一个文件的全部版本：{ versions（写完整的批，按 v 排序：{ v, at, actor, session, restoredFrom?, entries }）, snapshots（可用的快照版本号）,
 * head（最新的 v，没有为 0）, written（最后一个写回标记 { hash, v }，没有为 null）, format（这个文件的格式适配器） }。
 * `format` 是调用方已经持有的格式适配器（缓冲层）；不给时按文件登记的路径找，读不到 meta.json 抛 not_found。ops.jsonl 读不了抛出。
 */
export async function readHistory(state, id, format) {
  const [{ versions, written }, snapshots, adapter] = await Promise.all([
    readBatches(state, id), listSnapshots(state, id), format ?? readMeta(state, id).then(({ path }) => formatOf(path)),
  ]);
  const known = new Set(versions.map((version) => version.v));
  return { versions, snapshots: snapshots.filter((v) => known.has(v)), head: versions.at(-1)?.v ?? 0, written, format: adapter };
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

// 快照的内容；读不了、对不上版本号、内容哈希对不上，或 documents 不是「进文件的文档路径 → 对象」的映射，回答 null。
async function readSnapshot(state, id, v, format) {
  let snapshot;
  try {
    snapshot = JSON.parse(await readFile(join(snapshotsDir(state, id), `${v}.json`), 'utf8'));
  } catch {
    return null;
  }
  const { documents } = snapshot ?? {};
  if (snapshot?.v !== v || !isObject(documents) || snapshot.sha256 !== sha256(JSON.stringify(documents))) return null;
  if (!Object.entries(documents).every(([path, data]) => format.isPath(path) && format.isPersisted(path) && isObject(data))) return null;
  return snapshot.blobs === 1 ? decode(documents) : compact(documents);
}

/**
 * 版本 v 之后的白板，内存里的样子（大字段是 BlobRef，见 blobs.mjs）：比较、算差异用，不读 blob。
 * 路径 → 文档，只有进文件的文档；v 为 0 是第一个版本之前（空）。文档是共用的，不要改。
 */
export async function compactStateAt(state, id, v, history) {
  history ??= await readHistory(state, id);
  let base = 0;
  let documents = new Map();
  for (const candidate of history.snapshots.filter((snapshot) => snapshot <= v).reverse()) {
    const saved = await readSnapshot(state, id, candidate, history.format);
    if (saved === null) continue; // 用更早的
    base = candidate;
    documents = new Map(Object.entries(saved));
    break;
  }
  for (const version of history.versions) {
    if (version.v <= base || version.v > v) continue;
    for (const entry of version.entries) {
      if (!history.format.isPersisted(entry.path)) continue;
      if (entry.after === null) documents.delete(entry.path);
      else documents.set(entry.path, entry.after);
    }
  }
  return Object.defineProperty(documents, 'base', { value: base }); // 从哪一份快照起（0：从头）
}

// 重放到版本 v，再用 pick(内存里的样子, blob 仓库) 解开要用的部分；用到的 blob 不在或内容对不上时抛 bad_file（写明是哪个 blob）。
async function resolvedAt(state, id, v, history, pick) {
  history ??= await readHistory(state, id);
  const store = blobStore(state, id);
  for (;;) {
    const documents = await compactStateAt(state, id, v, history);
    try {
      return await pick(documents, store);
    } catch (error) {
      // 用了快照而它引用的 blob 坏了：和坏快照一样跳过它，从更早的快照或从头重放；没用快照就是这一版读不了。
      const used = documents.base;
      if (!used) throw error;
      history = { ...history, snapshots: history.snapshots.filter((snapshot) => snapshot < used) };
    }
  }
}

/**
 * 版本 v 之后的白板，原样的内容（路径 → 文档，只有进文件的文档）。用到的 blob 不在或内容对不上时抛 bad_file（写明是哪个 blob）：
 * 只有这一版读不了，列表和别的版本照常。
 */
export const stateAt = (state, id, v, history) => resolvedAt(state, id, v, history,
  async (documents, store) => new Map(await Promise.all([...documents].map(async ([path, data]) => [path, await store.resolve(data)]))));

/** 版本 v 之后 `path` 这一个文档（没有为 null），原样的内容：只解它自己用到的 blob，别的文档的 blob 不读（比较一个元素不必读整版的图）。 */
export const documentAt = (state, id, v, path, history) => resolvedAt(state, id, v, history,
  (documents, store) => store.resolve(documents.get(path) ?? null));

/** 列出的版本 v 在不在；不在抛 not_found。 */
export function checkVersion(history, v) {
  if (!Number.isInteger(v) || !history.versions.some((version) => version.v === v)) throw new BufferError('not_found', `没有版本 ${v}`);
}

/**
 * 合成列表上的条目（新的在前）：同一会话、同一身份、前后相隔不超过 MERGE_MS 的连续版本合成一条，agent 的每批、恢复各自一条。
 * 每条：{ version（最后一批的 v，读它就是这条之后的内容）, from（第一批的 v）, first, at, actor, session, restoredFrom?, item?（agent 的这一批归属的条目）, inferred?（归属是推断的）,
 * changes: [{ path, op: added | edited | deleted }], ...格式适配器的 summarize(changes)（白板：elements: { count, ids }, meta） }。
 */
export function groupVersions(history) {
  const groups = [];
  for (const version of history.versions) {
    const last = groups.at(-1);
    const joins = last && version.actor !== 'agent' && version.actor === last.actor && version.session === last.session
      && !version.restoredFrom && !last.restoredFrom && Date.parse(version.at) - Date.parse(last.members.at(-1).at) <= MERGE_MS;
    if (joins) last.members.push(version);
    else groups.push({ actor: version.actor, session: version.session, restoredFrom: version.restoredFrom, ...itemOf(version), members: [version] });
  }
  return groups.map((group) => describe(group, history.format)).reverse();
}

/**
 * 一组版本（`members`，按版本号排）合起来对进文件的文档的净改动：[{ path, op: added | edited | deleted }]（按路径排）。
 * 每个路径取这一组之前的（第一次出现时的 before）和之后的（最后一次的 after）文档比；改了又改回的不算。
 */
export function netChanges(members, format) {
  const paths = new Map();
  for (const entry of members.flatMap((version) => version.entries)) {
    if (!format.isPersisted(entry.path)) continue;
    const seen = paths.get(entry.path);
    paths.set(entry.path, { before: seen ? seen.before : entry.before, after: entry.after });
  }
  return [...paths]
    .filter(([, { before, after }]) => !isDeepStrictEqual(before, after))
    .map(([path, { before, after }]) => ({ path, op: before === null ? 'added' : after === null ? 'deleted' : 'edited' }))
    .sort((a, b) => (a.path < b.path ? -1 : 1));
}

function describe({ actor, session, restoredFrom, item, inferred, members }, format) {
  const changes = netChanges(members, format);
  return {
    version: members.at(-1).v,
    from: members[0].v,
    first: members[0].at,
    at: members.at(-1).at,
    actor,
    session,
    ...(restoredFrom ? { restoredFrom } : {}),
    ...itemOf({ item, inferred }),
    changes,
    ...format.summarize(changes),
  };
}

/**
 * 版本记录里归属到每个条目的版本：Map(条目编号 → { firstVersion, startedAt, lastVersion })。只有真正产生了版本的 agent 写入带条目编号，所以空写入不算。
 * 缓冲层的内存索引（buffer.mjs）和批注存储读条目列表（不载入文件）都用它。
 */
export function itemFacts(history) {
  const facts = new Map();
  for (const { v, at, item } of history.versions) {
    if (!item) continue;
    const seen = facts.get(item);
    facts.set(item, seen ? { ...seen, lastVersion: v } : { firstVersion: v, startedAt: at, lastVersion: v });
  }
  return facts;
}

/** 列表上包含版本 v 的那一条（按当前的合并）。 */
export const groupOf = (history, v) => groupVersions(history).find((group) => group.from <= v && v <= group.version);
