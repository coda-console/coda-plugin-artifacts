// 版本：按文件从 ops.jsonl 读出版本，重放出任何一版的内容，把连续的版本合成列表上的一条。见 docs/module-api.md 第 5、12 节。
// - 一个版本是缓冲层的一批改动（人、agent 的一次写，一次外部改动的合并，或载入时文件和记录不一样）之后文件的样子。
//   只看进文件的文档（格式适配器的 isPersisted，白板是 board/meta、elements/<id>）；只动只在内存里的文档（白板的 board/inks、计时器等）的批不是版本。
// - 格式相关的事都问这个文件的格式适配器（放在 history.format：调用方手里有就传给 readHistory，没有的按文件登记的路径找）：哪些路径合法、进文件，列表上一条的摘要，两版的比较。
// - 版本只以 ops.jsonl 为准：一批的每一行都带 v（版本号）、b（批编号）、i（行序号）、n（行数），n 行都在才算这一版（提交边界）。
//   写了一半的批（磁盘满、进程中断）看不到；它的版本号会被之后的批重用，靠批编号分开。
// - snapshots/<v>.json 只是缓存：只为写完整的版本存，读不了、坏了（结构不对、内容哈希对不上）、跑在日志前面的都跳过，
//   从更早的快照或从头重放。
// - 只有以换行结尾的行才算写完：最后一段没有换行的（追加时中断）即使是完整的 JSON 也不算。
// - 一次追加要么整次算、要么整次不算：追加了不止一行时每行带 a（这次追加的编号）和 an（行数），读到的不够 an 行就全当没有。
//   一次追加里的几样（外部那一版和它的 disk 行、冲突行，一批和补记的写回标记）缺一样就会误导恢复；整次不算，
//   等于停在那次追加之前，外部的改动重启后再认一次、重新合。旧记录没有这两个字段，照旧逐行看。
// - 形状不对的行（缺必需的字段、类型不对）和读不成 JSON 的行一样当它不存在：少了一行的批整批不算版本。
// - 列出时同一会话、同一身份、前后相隔不超过 MERGE_MS 的连续版本合成一条；agent 的每批、恢复、带操作编号的提交各自单独一条。
// - 提交（docs/runtime.md 第 5 节）：带操作编号的批在第一行记 operation、内容指纹和回执要用的几样（采纳方案的另记 proposal、thread、inputs）；
//   没产生版本的提交单记一行 type: operation。凭编号查回执（receiptsOf）只看这些。
// - 写入编号（视图的 writeId）：记在这一批第一行，重启后靠它认出同一批重发。这一批还没写回就被别的顶掉的（之后它点名写的文档记了冲突，
//   或恢复放弃了它），版本上不带编号：当没写进去，让视图重新合并。写回标记只结清版本号不超过它的批。
//   内容没变的批不成版本（行上没有 v），第一行另带 unversioned（那时的版本号）和 named（这一批点名写的路径）；
//   它说的内容在那个版本里，「不认」的规矩按那个版本号算。
// - 按步撤销（steps.mjs）：人的一步在第一行记 stack（哪条栈），撤销、重做的那一批另记 undoes（倒过来的是哪一批的 b）、redo；
//   一项都没退成的单记一行 type: undo_passed，不是版本。没有这几样的旧记录照旧，栈是空的。
import { parseJson } from './json.mjs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { BufferError } from './errors.mjs';
import { fileDir, readMeta, sha256, writeAtomic } from './files.mjs';
import { formatOf } from './formats/index.mjs';
import { readLines } from './jsonl.mjs';
import { BlobRef, blobStore, compact, decode } from './blobs.mjs';
import { PASSED, markOf, sayOfBatch } from './steps.mjs';

export const MERGE_MS = 120_000;
export const CHECKPOINT_EVERY = 50;
/** 版本记录一版都没有时，当它比什么时刻都晚记起（拿来和 ISO 时间比先后）。 */
export const EMPTY_LOG_SINCE = '9999';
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

/** 没产生版本的提交单记一行的 type。 */
export const OPERATION = 'operation';

const isWriteId = (value) => typeof value === 'string' && value !== '' && value.length <= 128;

// 版本带的提交信息：没有操作编号的什么都不带，输出和以前一样。
// 方案信息不全的（记录被改过）当没有：这一版照常算，只是不当采纳方案看。
const isProposal = (value) => typeof value?.id === 'string' && typeof value.title === 'string';
const submissionOf = ({ operation, proposal, thread, inputs }) => (typeof operation === 'string' && operation
  ? { operation, ...(isProposal(proposal) ? { proposal, ...(typeof thread === 'string' && thread ? { thread } : {}) } : {}), ...(inputs !== undefined ? { inputs } : {}) }
  : {});

/** 一次带操作编号的提交记下的回执：`first` 是这一批的第一行（或那一行说明），`entries` 是这一批的行。 */
export function receiptOf(first, entries, format) {
  // 改了哪些按整批前后看（和缓冲层算不算一个版本同一个看法）：同一个文档在一批里可能写了几次，取第一次的 before 和最后一次的 after。
  const net = new Map();
  for (const { path, before, after } of entries) {
    if (format.isPersisted(path)) net.set(path, { before: net.has(path) ? net.get(path).before : before, after });
  }
  const changed = [...net].filter(([, { before, after }]) => !isDeepStrictEqual(before, after)).map(([path]) => path);
  return {
    ...submissionOf(first),
    ...itemOf(first),
    ...(first.proposalSession && isProposal(first.proposal) ? { proposalSession: first.proposalSession } : {}),
    ...(first.notice ? { notice: first.notice } : {}),
    ...(format.intake && isRecord(first.shrunk) ? { shrunk: first.shrunk } : {}),
    ...(format.intake && isRecord(first.picked) ? { picked: first.picked } : {}),
    request: first.request,
    hashes: first.hashes ?? {},
    version: first.v ?? first.version,
    at: first.at,
    actor: first.actor,
    session: first.session ?? null,
    changed: changed.sort(),
  };
}

/** 版本记录里的全部回执，按先后（没产生版本的排在它当时的版本之后）。 */
export function receiptsOf({ versions, notes, format }) {
  return [
    ...versions.filter((version) => version.operation).map((version) => receiptOf(version.entries[0], version.entries, format)),
    ...notes.map((note) => receiptOf(note, [], format)),
  ].sort((a, b) => a.version - b.version || (a.changed.length === 0) - (b.changed.length === 0));
}

/** 写回改名之前记的一行的 type：{ type, v, hash, from?: { v, hash }, temp?: { ino }, was?: { ino, mtime } }。v、hash 是要写出去的那一版和字节，from.v 是最后一次整版一致时的版本，from.hash 是写之前磁盘的字节；temp 是临时文件的身份，was 是写之前正式文件的身份和修改时间。成品的格式（formats/index.mjs 的 derived）另带 pixels：画出来的像素的哈希，只记不比。 */
export const WRITING = 'writing';

/** 外部改动并进来时记的一行的 type：{ type, changes: { 路径: 文件里的样子（删了为 null） } }，恢复时靠它算出磁盘上应该是什么。 */
export const DISK = 'disk';

/** 整本记录是从别处抄来的，抄完记的一行的 type：{ type, at, book, v, print, from: { file, book, rev, print } }（docs/module-api.md 第 17 节）。 */
export const CARRIED = 'carried';

const ACTORS = new Set(['person', 'agent', 'external']);
// 写回标记说缺着的版本：一个数是一版（早几版一个一个数着记），[从, 到] 是一段。归成按先后、不挨着也不叠着的几段；别的东西丢掉。
function spansOf(lacking) {
  const spans = lacking.map((one) => (Array.isArray(one) ? one : [one, one])).filter((one) => one.length === 2 && one.every(isCount) && one[0] <= one[1]).sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [from, to] of spans) {
    const last = merged.at(-1);
    if (last && from <= last[1] + 1) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }
  return merged;
}
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof BlobRef);
const isDocument = (value) => value === null || isRecord(value);
const isName = (value) => typeof value === 'string' && value !== '';
const isSession = (value) => value === undefined || value === null || typeof value === 'string';
const isCount = (value) => Number.isSafeInteger(value) && value >= 0;

// 一行版本记录必需的字段都在、类型对。
const isEntry = (entry) => isCount(entry.v) && entry.v > 0 && isName(entry.b) && isCount(entry.i) && isCount(entry.n)
  && isName(entry.path) && ACTORS.has(entry.actor) && typeof entry.at === 'string' && isSession(entry.session)
  && isDocument(entry.before) && isDocument(entry.after) && (entry.proposal === undefined || isRecord(entry.proposal));
const isPrint = (value) => value === null || isName(value);
const isCarried = (entry) => typeof entry.at === 'string' && isName(entry.book) && isCount(entry.v) && isPrint(entry.print)
  && isRecord(entry.from) && isName(entry.from.file) && isName(entry.from.book) && isCount(entry.from.rev) && isPrint(entry.from.print);
const isPassed = (entry) => isName(entry.stack) && (entry.of === null || isName(entry.of)) && isWriteId(entry.writeId) && isCount(entry.version);
const isNote = (entry) => isName(entry.operation) && isCount(entry.version) && ACTORS.has(entry.actor) && isSession(entry.session)
  && (entry.proposal === undefined || isRecord(entry.proposal));

// { versions：写完整的批，按 v 排序（同一个 v 有几批写完整的，极少：报了失败其实写进去了，取文件里靠后的）,
//   written：最后一个写回标记 { hash, v }，没有为 null；disk：那个标记之后记的外部改动的文件样子；
//   intent：还说不准写成了没有的那次写回 { v, hash, from, temp?, was? }（from 是写之前磁盘的字节哈希或 null），没有为 null；
//   prints：字节哈希 → 版本：写回标记和「打算写」说过的，几版写出来一样的取最新的。只答「这份字节是照哪一版写的」，
//   写没写成过、那一版还读不读得出来都不管；
//   vouched：成品的格式整份换上一版时，记录已经缺着几版的（写回标记带 lacking）：{ v, lacking }，按先后，见 gapsOf；
//   passed：撤销、重做一项都没退成的那几行，按先后 }。
async function readBatches(state, id, withRaw) {
  const path = join(fileDir(state, id), 'ops.jsonl');
  const info = await stat(path).catch((error) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
  if (info === null) return { versions: [], written: null, notes: [], disk: [], intent: null, idle: [], carried: [], prints: new Map(), vouched: [], passed: [], raw: [] };
  const cached = logs.get(path);
  if (cached?.size === info.size && cached.mtimeMs === info.mtimeMs && (!withRaw || cached.result.raw)) return cached.result;
  const batches = new Map(); // 批编号 → { n, lines: Map<i, entry> }
  let written = null;
  const said = []; // 写回标记和「打算写」说过的 [哈希, 版本]
  const vouched = [];
  const notes = [];
  const carried = [];
  const passed = [];
  let disk = [];
  const unsettled = new Map(); // 批编号 → 批：还没有写回标记结清的、带写入编号的批
  const idle = []; // 内容没变的批记的写入编号：{ writeId, v, named, superseded? }
  let intent = null;
  // jsonl.mjs 只交回以换行结尾、读得成 JSON 的行（追加时中断留下的半行、残行、「#」分隔都不算）。
  // 带 blobs: 1 的行解开引用，旧格式的行把大字符串换成带原文的 BlobRef：之后都在内存里的样子上比较（blobs.mjs）。
  const lines = (await readLines(path)).values;
  // 适配器先看原始行。在批完整性、合法路径和快照筛选之前留下文档，不让这些步骤把新写法藏起来。
  const raw = withRaw ? lines.filter((line) => line && typeof line.path === 'string'
    && (Object.hasOwn(line, 'before') || Object.hasOwn(line, 'after'))) : undefined;
  const appended = new Map(); // 追加编号 → 读到了几行
  for (const line of lines) if (typeof line?.a === 'string') appended.set(line.a, (appended.get(line.a) ?? 0) + 1);
  for (const line of lines) {
    if (typeof line?.a === 'string' && !(appended.get(line.a) >= line.an)) continue; // 只写进了一部分的追加
    const entry = line?.blobs === 1 ? decode(line) : compact(line);
    if (!isRecord(entry)) continue;
    if (entry.type === WRITTEN && typeof entry.hash === 'string' && Number.isInteger(entry.v)) {
      written = { hash: entry.hash, v: entry.v };
      said.push([entry.hash, entry.v]);
      if (Array.isArray(entry.lacking)) vouched.push({ v: entry.v, lacking: spansOf(entry.lacking) });
      disk = [];
      // 标记只结清它那一版和之前的批：补记的标记（buffer.mjs 的 record）排得再靠后，也不说明比它新的批写进去了。
      for (const [id, batch] of unsettled) if (batch.lines.get(0).v <= entry.v) unsettled.delete(id);
      intent = null;
    }
    if (entry.type === 'conflict') {
      // 只看写的人点名的文档：规整顺带改的那些（normalized，如加删元素带出来的顺序）记了冲突，点名的内容照样写进去了。
      for (const batch of unsettled.values()) if ([...batch.lines.values()].some((one) => !one.normalized && one.path === entry.path)) (batch.one ?? batch).superseded = true;
    }
    if (entry.type === 'recovery_skipped') {
      for (const batch of unsettled.values()) if ([...batch.lines.values()].some((one) => one.v > entry.written && one.v <= entry.head)) (batch.one ?? batch).superseded = true;
    }
    if (entry.type === WRITING && typeof entry.hash === 'string' && isCount(entry.v)) {
      said.push([entry.hash, entry.v]);
      // temp、was 是文件身份（旧记录、平台给不出可靠 inode 时没有）：要写出去的临时文件，和那时的正式文件。
      intent = {
        v: entry.v, hash: entry.hash, from: typeof entry.from?.hash === 'string' ? entry.from.hash : null,
        ...(isName(entry.temp?.ino) && isName(entry.was?.ino) && isName(entry.was?.mtime) ? { temp: entry.temp.ino, was: { ino: entry.was.ino, mtime: entry.was.mtime, ...(isName(entry.was.birth) ? { birth: entry.was.birth } : {}) } } : {}),
      };
    }
    // disk 行排在「打算写」之后：那次没写成（改名没做成时记一行空的；写成了的话，它的标记会排在前面，见 buffer.mjs 的 record）。
    if (entry.type === DISK && isRecord(entry.changes) && Object.values(entry.changes).every(isDocument)) {
      disk.push(entry.changes);
      intent = null;
    }
    if (entry.type === OPERATION && isNote(entry)) notes.push(entry);
    if (entry.type === CARRIED && isCarried(entry)) carried.push(entry);
    if (entry.type === PASSED && isPassed(entry)) passed.push(entry);
    if (entry.type === undefined && isWriteId(entry.writeId) && isCount(entry.unversioned) && Array.isArray(entry.named) && entry.named.length > 0 && entry.named.every((path) => typeof path === 'string')) {
      // 和成版本的批一样看有没有进文件：它的内容在版本 unversioned 里，那一版还没写回的，记下等着。
      const one = { writeId: entry.writeId, v: entry.unversioned, named: entry.named };
      idle.push(one);
      if (one.v > (written?.v ?? 0)) unsettled.set(one, { lines: new Map(one.named.map((path, i) => [i, { v: one.v, path }])), one });
    }
    // 冲突、恢复等说明行（带 type）和缺字段、类型不对的行不是版本。
    if (entry.type !== undefined || !isEntry(entry)) continue;
    if (!batches.has(entry.b)) batches.set(entry.b, { n: entry.n, lines: new Map() });
    const batch = batches.get(entry.b);
    if (!batch.lines.has(entry.i)) batch.lines.set(entry.i, entry); // 补记时同一行可能写了两次
    if (entry.i === 0 && isWriteId(entry.writeId)) unsettled.set(entry.b, batch);
  }
  const versions = new Map();
  for (const { n, lines, superseded } of batches.values()) {
    if (lines.size !== n || ![...lines.keys()].every((i) => i >= 0 && i < n)) continue; // 只写了一半
    const entries = [...lines.values()].sort((a, b) => a.i - b.i);
    const [first] = entries;
    versions.delete(first.v);
    versions.set(first.v, { v: first.v, at: first.at, actor: first.actor, session: first.session ?? null, ...(first.restoredFrom ? { restoredFrom: first.restoredFrom } : {}), ...itemOf(first), ...submissionOf(first), ...(isWriteId(first.writeId) && !superseded ? { writeId: first.writeId } : {}), ...markOf(first), entries });
  }
  const prints = new Map();
  for (const [hash, v] of said) if (hash !== '' && v > (prints.get(hash) ?? 0)) prints.set(hash, v);
  const result = { versions: [...versions.values()].sort((a, b) => a.v - b.v), written, notes, disk, intent, idle: idle.filter((one) => !one.superseded), carried, prints, vouched, passed, raw };
  logs.delete(path);
  logs.set(path, { size: info.size, mtimeMs: info.mtimeMs, result });
  if (logs.size > KEEP_LOGS) logs.delete(logs.keys().next().value);
  return result;
}

/** 这个文件的记录整本换掉了：读过的不算数。 */
export const forgetHistory = (state, id) => logs.delete(join(fileDir(state, id), 'ops.jsonl'));

// 快照目录读不了就当没有快照（只是缓存）。
const listSnapshots = async (state, id) => (await readdir(snapshotsDir(state, id)).catch(() => []))
  .flatMap((name) => (SNAPSHOT.test(name) ? [Number(SNAPSHOT.exec(name)[1])] : []))
  .sort((a, b) => a - b);

/**
 * 一个文件的全部版本：{ versions（写完整的批，按 v 排序：{ v, at, actor, session, restoredFrom?, entries }）, snapshots（可用的快照版本号）,
 * head（最新的 v，没有为 0）, written（最后一个写回标记 { hash, v }，没有为 null）, notes（没产生版本的提交记的行）,
 * disk（最后一个写回标记之后记的外部改动：按先后的 { 路径: 文件里的样子 }）, intent（说不准写成了没有的写回，见 readBatches）,
 * idle（内容没变的批记的写入编号 { writeId, v, named }，不认的已去掉）, carried（来历，一次一行，按先后）, prints（字节哈希 → 版本，见 readBatches）, vouched、passed（同上）, format（这个文件的格式适配器） }。
 * `format` 是调用方已经持有的格式适配器（缓冲层）；不给时按文件登记的路径找，读不到 meta.json 抛 not_found。ops.jsonl 读不了抛出。
 */
export async function readHistory(state, id, format) {
  const adapter = format ?? formatOf((await readMeta(state, id)).path);
  const [{ versions, written, notes, disk, intent, idle, carried, prints, vouched, passed, raw }, snapshots] = await Promise.all([
    readBatches(state, id, typeof adapter.newer === 'function'), listSnapshots(state, id),
  ]);
  const known = new Set(versions.map((version) => version.v));
  // 缺着几版时换上的那一版，差别是和逐行重放比的：它和更早的快照接不上，不用（同号的可能是没缺时存的）。
  const since = vouched.at(-1)?.v ?? 0;
  return { versions, snapshots: snapshots.filter((v) => known.has(v) && v > since), head: versions.at(-1)?.v ?? 0, written, notes, disk, intent, idle, carried, prints, vouched, passed, ...(raw ? { raw } : {}), format: adapter };
}

export const NEWER_PROBLEM = Object.freeze({
  code: 'read_only',
  message: '这张图是更新的版本改过的，更新插件以后才能接着改',
  saveAs: false,
});

const newerByRaw = new WeakMap();

/** 浏览旧版本时只检查那一版用到的文档，同样从记录原文找。 */
export function newerProblem(history, v) {
  const { format, raw } = history;
  if (!format.newer) return null;
  if (v === undefined) {
    const cached = newerByRaw.get(raw);
    if (cached?.format === format) return cached.problem;
    const problem = format.newer(raw) ? NEWER_PROBLEM : null;
    newerByRaw.set(raw, { format, problem });
    return problem;
  }
  const docs = new Map();
  const here = [];
  for (const entry of raw) {
    if (entry.v === v && entry.after !== null) here.push({ path: entry.path, after: entry.after });
    if (entry.v === v + 1 && entry.before != null) here.push({ path: entry.path, after: entry.before });
    if (entry.v > v || !Number.isSafeInteger(entry.v) || !Object.hasOwn(entry, 'after')) continue;
    if ((docs.get(entry.path)?.v ?? -1) <= entry.v) docs.set(entry.path, entry);
  }
  for (const { path, after } of docs.values()) if (after !== null) here.push({ path, after });
  return format.newer(here) ? NEWER_PROBLEM : null;
}

/**
 * 成品的格式：要拼出第 `v` 版，记录里缺着哪几段 [从, 到]（没缺为 []）。版本号是从磁盘上读来的，可能大得没边，所以只记两头，不一个一个数。外面整份换上一版时已经缺着的不算：那一版照缺着的样子把整份说全了。
 * 只免当时就缺着的那几版：换上以后更早的又坏了一行，那一版说的就不全了，照算缺。
 */
export function gapsOf({ versions, vouched }, v) {
  const lacking = [];
  let next = 1;
  for (const one of [...versions.map((version) => version.v).filter((known) => known <= v), v + 1]) {
    if (one > next) lacking.push([next, one - 1]);
    next = one + 1;
  }
  return vouched.some((vouch) => vouch.v <= v && lacking.every(([from, to]) => vouch.lacking.some((span) => span[0] <= from && to <= span[1]))) ? [] : lacking;
}

/** 这是哪一本：最近一次接来时起的编号（docs/module-api.md 第 17 节），没接过就是第一版那一批的编号，一版都没有为 null。 */
export const bookOf = ({ carried, versions }) => carried.at(-1)?.book ?? versions[0]?.entries[0].b ?? null;

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

// 快照的内容；读不了、对不上版本号、内容哈希对不上，或 documents 不是「进文件的文档路径 → 对象」的映射，回答 null。
async function readSnapshot(state, id, v, format) {
  let snapshot;
  try {
    snapshot = parseJson(await readFile(join(snapshotsDir(state, id), `${v}.json`), 'utf8'));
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
  const unknown = newerProblem(history, v);
  if (unknown) throw new BufferError(unknown.code, unknown.message);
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

/** 画面说的那一版的全部文档：位置是在它上面量的，只能配它。没说是哪一版（null）、没有这一版、读不出都是 null。 */
export async function shownAt(state, id, version) {
  if (version === null) return null;
  try {
    const history = await readHistory(state, id);
    checkVersion(history, version);
    return await stateAt(state, id, version, history);
  } catch {
    return null;
  }
}

/** 版本 v 之后 `path` 这一个文档（没有为 null），原样的内容：只解它自己用到的 blob，别的文档的 blob 不读（比较一个元素不必读整版的图）。 */
export const documentAt = (state, id, v, path, history) => resolvedAt(state, id, v, history,
  (documents, store) => store.resolve(documents.get(path) ?? null));

/** 列出的版本 v 在不在；不在抛 not_found。 */
export function checkVersion(history, v) {
  if (!Number.isInteger(v) || !history.versions.some((version) => version.v === v)) throw new BufferError('not_found', `没有版本 ${v}`);
}

/**
 * 合成列表上的条目（新的在前）：同一会话、同一身份、前后相隔不超过 MERGE_MS 的连续版本合成一条，agent 的每批、恢复、带操作编号的提交各自一条。
 * 每条：{ version（最后一批的 v，读它就是这条之后的内容）, from（第一批的 v）, first, at, actor, session, restoredFrom?, item?（agent 的这一批归属的条目）, inferred?（归属是推断的）,
 * operation?（这一批的操作编号）, proposal?、thread?、inputs?（采纳的方案、批注和取值）, changes: [{ path, op: added | edited | deleted }], ...格式适配器的 summarize(changes)（白板：elements: { count, ids }, meta） }。
 * 撤销紧挨着它退的那一步时，两步合成一条；中间隔了别的就单独一条，重做也单独一条。它们的 say 是「撤了：…」「重做了：…」，不带那一步的操作编号和方案。
 */
export function groupVersions(history) {
  const groups = [];
  const batches = new Map(); // 批编号 → 版本：找退的是哪一步
  for (const version of history.versions) {
    batches.set(version.entries[0].b, version);
    const last = groups.at(-1);
    if (version.undoes) {
      const undone = last?.members.at(-1);
      const beside = !version.redo && undone?.entries[0].b === version.undoes;
      if (beside && last.members.pop() && last.members.length === 0) groups.pop();
      // 往回找最早倒过来的是哪一步。记录在磁盘上，可能坏成指着自己、互相指着：只往更早的版本走，走不下去就停在那一步。
      let step = version;
      for (let from = batches.get(step.undoes); from && from.v < step.v; from = batches.get(step.undoes)) step = from;
      groups.push({ actor: version.actor, session: version.session, turned: `${version.redo ? '重做' : '撤'}了：${sayOfBatch(history.format, step.entries)}`, members: beside ? [undone, version] : [version] });
      continue;
    }
    const joins = last && !last.turned && version.actor !== 'agent' && version.actor === last.actor && version.session === last.session
      && !version.restoredFrom && !last.restoredFrom && !version.operation && !last.operation && Date.parse(version.at) - Date.parse(last.members.at(-1).at) <= MERGE_MS;
    if (joins) last.members.push(version);
    else groups.push({ actor: version.actor, session: version.session, restoredFrom: version.restoredFrom, ...itemOf(version), ...submissionOf(version), members: [version] });
  }
  return groups.map((group) => describe(group, history.format)).reverse();
}

function describe({ actor, session, restoredFrom, item, inferred, operation, proposal, thread, inputs, turned, members }, format) {
  // 每个路径：这一条之前的和之后的文档；改了又改回的不算。
  const paths = new Map();
  for (const entry of members.flatMap((version) => version.entries)) {
    if (!format.isPersisted(entry.path)) continue;
    const seen = paths.get(entry.path);
    paths.set(entry.path, { before: seen ? seen.before : entry.before, after: entry.after });
  }
  const changes = [...paths]
    .filter(([, { before, after }]) => !isDeepStrictEqual(before, after))
    .map(([path, { before, after }]) => ({ path, op: before === null ? 'added' : after === null ? 'deleted' : 'edited' }))
    .sort((a, b) => (a.path < b.path ? -1 : 1));
  return {
    version: members.at(-1).v,
    from: members[0].v,
    first: members[0].at,
    at: members.at(-1).at,
    actor,
    session,
    ...(restoredFrom ? { restoredFrom } : {}),
    ...itemOf({ item, inferred }),
    ...submissionOf({ operation, proposal, thread, inputs }),
    changes,
    ...summaryOf(format, changes, members),
    ...(turned ? { say: turned } : {}),
  };
}

// 第二个参数是各版本记下的格式附注（buffer.mjs 的 record，按先后），没有附注的格式是空数组。附注坏了（记录被改过）就不带它，列表照常。
function summaryOf(format, changes, members) {
  try {
    return format.summarize(changes, members.flatMap((version) => version.entries).flatMap((entry) => (entry.note ? [entry.note] : [])));
  } catch (error) {
    console.warn(`版本附注读不了，这一条只说改没改：${error.message}`);
    return format.summarize(changes);
  }
}

/**
 * 版本记录里归属到每个条目的版本：Map(条目编号 → { firstVersion, startedAt, lastVersion, before })。只有真正产生了版本的 agent 写入带条目编号，所以空写入不算。
 * 缓冲层的内存索引（buffer.mjs）和批注存储读条目列表（不载入文件）都用它。
 */
export function itemFacts(history) {
  const facts = new Map();
  let previous = null; // 前一个版本（版本记录里按 v 排序）
  for (const { v, at, item } of history.versions) {
    if (item) {
      const seen = facts.get(item);
      // before：归属到这个条目的第一个版本之前的那个版本（恢复到它，助手为这一条做的改动就都没有了）；它是文件的第一个版本时没有更早的，为 null。
      facts.set(item, seen ? { ...seen, lastVersion: v } : { firstVersion: v, startedAt: at, lastVersion: v, before: previous });
    }
    previous = v;
  }
  return facts;
}

/** 版本 v 这一批带的提交信息（操作编号、方案、取值），没有是 {}。 */
export const submissionAt = (history, v) => submissionOf(history.versions.find((version) => version.v === v) ?? {});

/**
 * 采纳的取值交给调用方的样子：大字段在版本记录里是引用（blobs.mjs），这里解开。读不了的（引用的内容丢了、坏了）给
 * { inputs: null, inputsUnreadable: true }：只有这一条读不出取值，别的照常。
 */
export async function inputsOf(state, id, inputs) {
  try {
    return { inputs: await blobStore(state, id).resolve(inputs) };
  } catch (error) {
    console.warn(`采纳的取值读不出来：${error.message}`);
    return { inputs: null, inputsUnreadable: true };
  }
}

/** 列出的条目里带取值的解开（见 inputsOf）。 */
export const withInputs = (state, id, groups) => Promise.all(groups.map(async (group) => (group.inputs === undefined
  ? group
  : { ...group, ...await inputsOf(state, id, group.inputs) })));

/** 列表上包含版本 v 的那一条（按当前的合并）。 */
export const groupOf = (history, v) => groupVersions(history).find((group) => group.from <= v && v <= group.version);
