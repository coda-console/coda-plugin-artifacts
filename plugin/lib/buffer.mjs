// 缓冲层：白板文件在模块内存里的 db 文档、改动记录、写回、外部改动合并和实时事件。接口与事件格式见 docs/module-api.md。
//
// - 懒加载：open 或第一次按编号调用时才读文件；没有事件连接、也没有调用，过 idleMs 后先写回再释放（还有写不回的改动时不释放）。
// - 恢复：ops.jsonl 是预写日志。写回改名之前记一行「打算写」哪一版、哪些字节，改名成功后记一个写回标记（字节的 sha256、版本号）；
//   载入时标记之后还有记上的批，就可能有提交了却没写回的（插件宿主重启时模块没有关停的机会），按 recover 的规则补写。没有另外的恢复文件。
// - 改动：一批 set / update（RFC 7396 合并）/ delete，ifMatch 是文档的 sha256（null：必须不存在），整批要么全成要么全不成；
//   和写回、合并排在同一队里：先核对，再写进 ops.jsonl（写不进就整批失败），然后才改内存、推 change 事件，停手 writeDelayMs 后写回。
// - 每次读写文件前都重新核对真实路径仍在登记时的工作目录之内（files.mjs 的 confine）。
// - 写回：先写同目录的临时文件，改名前再读一次文件，哈希不是上次已知的（外部先改了）就放弃这次、先合并；
//   改名成功后记下写出内容的哈希，监听到的就是它时认出是自己写的。换上去的那份带着原文件的权限；原文件不可写的不换，
//   报 write_failed「这个文件是只读的」，改动留着，改回可写以后下一次写回写进去（files.mjs 的 keepMode，成品的收尾也用它）。
// - 外部改动：直接监听文件本身，被替换（改名、删了重建）后按 inode 认出、重新挂到新文件上；另外监听所在目录兜底（文件暂时不在时靠它重新挂上）。
//   不能只靠目录监听：macOS 上 Node（libuv）的目录监听一个进程共用一条 FSEvents 事件流，每增减一个目录监听就整条重建，
//   重建间隙里的事件会丢，新加的监听也要过一会儿才生效；文件监听走 kqueue，没有这个问题。
//   挂上监听、过一轮事件循环（确实生效）之后，用 stat（inode、大小、修改时间）和上次读文件时的比一次，变了才读，
//   补上「读文件到监听生效」之间的改动；视图打开（open）和连事件流、agent 读时也这样核对一次。不轮询。
//   内容哈希不是上次已知的就重新载入，按文档和 base（上次与磁盘一致时的文档）三方比较：只外部改了的用外部的，只内存改了的留内存的，两边都改了以文件为准并记一条冲突。
//   文件读不了（JSON 坏了、格式不对、被删了）时保留内存、暂停写回，推 status 事件，等它恢复。
// - 版本（history.mjs）：改了进文件的文档的批、外部改动的合并、载入时文件和记录不一样（载入版本，身份外部）各是一个版本，
//   都记进 ops.jsonl，每行带 v（版本号）、b（批编号）、i、n（提交边界）。版本号只在整批记上之后才前进，不会跑在日志前面；
//   记录读不了时白板照样能打开（报 log_failed，改动拒收），之后每次记录前再试着读。每 CHECKPOINT_EVERY 个版本存一份快照（缓存）。
// - 以磁盘为准的核对：恢复、agent 的写和提交（checkDisk）在同一个队列任务里先读一次文件，和上次已知的不一样就先按外部改动合并，
//   再核对 current、依据、ifMatch；文件读不了就以对应的问题码失败，什么也不写。
// - 依据和操作编号（docs/runtime.md 第 3、5 节）：带 operation 的批先按版本记录认是不是受理过（认得就回答原来的结果，不再执行）；
//   带 check 的批在同一个任务里、核对磁盘之后调它（判断在 runtime.mjs）。版本号和内存里的文档在同一步里前进。
import { realpathSync, statSync, watch } from 'node:fs';
import { open, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { BufferError, reusedOperation, reasonOf } from './errors.mjs';
import { confine, digest, fileDir, inside, isAbsent, isTempOf, keepMode, locateFile, nameOf, readMeta, registerFile, registeredFile, sha256, tempPathOf, writeMeta } from './files.mjs';
import { formatOf } from './formats/index.mjs';
import { append as appendLines } from './jsonl.mjs';
import { applied, mergePatch } from './merge-patch.mjs';
import { changedPaths } from './changed-paths.mjs';
import { NEWER_PROBLEM, CHECKPOINT_EVERY, DISK, EMPTY_LOG_SINCE, OPERATION, WRITTEN, WRITING, bookOf, checkVersion, compactStateAt, documentAt, itemFacts, newerProblem, readHistory, receiptOf, receiptsOf, stateAt, writeSnapshot } from './history.mjs';
import { blobStore, compact } from './blobs.mjs';
import { carryFrom, carryKept, findKept, findPredecessor } from './carry.mjs';
import { activeTemps, derivedBoard, lookAt, owedIds } from './derived.mjs';
import { hashOf, matterFor, sourceOf, stampOf, stampOfStats } from './matter.mjs';
import { PASSED, checkName, ledgerOf } from './steps.mjs';
import { fits } from './text/spans.mjs';
import { inLine } from './turns.mjs';

export { mergePatch };

const HASH = /^[0-9a-f]{64}$/;
const MAX_WRITES = 500;
const KEEP_RECEIPTS = 200; // 每个文件记住最近多少批写的写入编号和回执
// 版本记录里认最近多少个写入编号（重启后、或回执挤出内存后靠它认重发）。一页同时只有一批在途，重发的总是它最新的那个编号；
// 要把它挤掉，得在它重发之前别的页面往同一个文件成功写这么多批（按停手 0.8 秒交一次，一刻不停也要一个多小时）。
// 挤掉了就当没写过：合并只会偏向多出一份。一条约 0.1～0.2 KB，一个文件约 1 MB 以内。
export const KEEP_WRITE_IDS = 5000;
// 退回去的样子收不下：再按多少次也一样，整步不退（别的错是一时的）。
const NOT_FIT = new Set(['invalid', 'missing_document', 'missing_pieces', 'too_large', 'too_many_elements']);
// 事件缓存和回执里带着整份文档（文本一条就是一份全文），只按条数限不住内存，另按字节限（字符串按 UTF-8 算）。
const KEEP_EVENT_BYTES = 5 * 1024 * 1024; // 放得下最大的 Markdown 文件的一条冲突（两份全文）
const KEEP_RECEIPT_BYTES = 2 * 1024 * 1024;
const SKIP_OWED = Symbol('skip owed');
export const ORPHAN_TEMP_MS = 60_000; // 载入时清理的孤儿临时文件至少多久没动过
// 外部程序就地写（先清空再写）时读得到半截（只管 format.partialReads 的格式，见下面「就地写到一半」）：有要保的改动，或者一下子读成空的，文件静下来
// 满 QUIET_MS 才认；实测一次就地写里两次变化最多隔几十毫秒。一直在写也最多等 QUIET_LIMIT_MS，到了上限只要求隔 QUIET_PROBE_MS 没变；
// 重读 PROBES 次还是次次在变，就收最后读到的那份——不能一直等下去。
export const QUIET_MS = 250;
export const QUIET_LIMIT_MS = 5000;
export const QUIET_PROBE_MS = 20;
const PROBES = 50;
// 按段读的格式（format.ranged）文件几百兆：外面动过的，指纹静满这么久才去取摘要。
export const RANGED_QUIET_MS = 1000;
const EMPTY = sha256('');
const LATER = Symbol('later'); // 文件还没静下来，这一步推迟了
const ACTORS = new Set(['person', 'agent']);

// 一个写入编号记成的东西：版本号、这一批记了哪些文档（重发时回它们现在的样子）、其中写的人点名的那些（规整顺带改的带 normalized，
// 这些记了冲突不算顶掉这个编号，history.mjs 读记录时同样）。没成为一版的（内容没变、没退成）另带 idle。
const writtenBy = (v, entries) => ({ v, paths: entries.map((entry) => entry.path), named: entries.filter((entry) => !entry.normalized).map((entry) => entry.path) });
export const documentHash = (data) => (data === null || data === undefined ? null : sha256(JSON.stringify(data)));
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
// 文件的 stat 指纹：inode、大小、修改时间（纳秒）。替换会换 inode，就地写会改修改时间。
const statKey = (stats) => `${stats.ino}:${stats.size}:${stats.mtimeNs}`;
// 文件身份（inode、创建时间、修改时间）：认「打算写」那一次改名做成了没有用。给不出可靠 inode 的平台（0）回答 null，
// 给不出创建时间的不带 birth。
const identityOf = (stats) => (stats && stats.ino > 0n ? { ino: String(stats.ino), mtime: String(stats.mtimeNs), ...(stats.birthtimeNs > 0n ? { birth: String(stats.birthtimeNs) } : {}) } : null);
// 还是不是原来那个文件。改过名的话正式文件换成了临时文件的 inode，所以 inode 相同就说明没改名，只有一个例外：原 inode
// 释放后又分给了别人的新文件。创建时间、修改时间有一样对得上就排除它（touch、原样重写不改创建时间）；两样都对不上按换过算。
const sameFile = (file, was) => file.ino === was.ino && (file.mtime === was.mtime || (was.birth !== undefined && file.birth === was.birth));
const MISSING = 'missing';

// 一个值大约占多少字节：字符串（和键）按 UTF-8，别的每个算 8。
function weigh(value) {
  if (typeof value === 'string') return Buffer.byteLength(value);
  if (typeof value !== 'object' || value === null) return 8;
  let bytes = 8;
  for (const key of Object.keys(value)) bytes += key.length + weigh(value[key]);
  return bytes;
}

// 读文件，同时回答读之前的 stat 指纹（文件不在：text 为 null）。`format`：格式适配器；它有 decode 的照它从字节解出文字（没有按 UTF-8 读），
// 登记了 ceiling 的超过那么多字节的不读，抛 bad_file（带 `key`：这一份看过了）。指纹取在读之前，读到的内容不会比它旧，
// 所以之后 stat 还是这个指纹，就说明读过之后文件没变过。`twice`：读完再取一次（`after`），两次不一样（`stable` 为假）说明读的时候有人在写。
async function readWithKey(path, { decode, ceiling } = {}, twice = false) {
  let handle;
  try {
    handle = await open(path, 'r');
  } catch (error) {
    if (error.code === 'ENOENT') return { text: null, key: MISSING, after: MISSING, stable: true };
    throw error;
  }
  try {
    const stats = await handle.stat({ bigint: true });
    const key = statKey(stats);
    if (ceiling && stats.size > ceiling.bytes) throw Object.assign(new BufferError('bad_file', ceiling.problem), { key });
    const text = decode ? decode(await handle.readFile()) : await handle.readFile('utf8');
    const after = twice ? statKey(await handle.stat({ bigint: true })) : key;
    return { text, key, after, stable: after === key };
  } finally {
    await handle.close();
  }
}
const problemOf = (error, fallback) => ({ code: error.code === 'not_found' ? 'missing' : error instanceof BufferError ? error.code : fallback, message: reasonOf(error, '文件读写出错'), ...(error.tooLarge ? { tooLarge: error.tooLarge } : {}) });

function checkWrites(writes, format) {
  if (!Array.isArray(writes)) throw new BufferError('invalid', 'writes 应为数组');
  if (writes.length > MAX_WRITES) throw new BufferError('invalid', `一批最多 ${MAX_WRITES} 条`);
  for (const write of writes) {
    if (!isObject(write) || !['set', 'update', 'delete'].includes(write.op)) throw new BufferError('invalid', `不认识的写法：${write?.op}`);
    if (!format.isPath(write.path)) throw new BufferError('invalid', `不合法的文档路径：${write.path}`);
    if (write.op === 'set' && !isObject(write.data)) throw new BufferError('invalid', `${write.path}：set 的 data 应为对象`);
    if (write.op === 'update' && !isObject(write.patch)) throw new BufferError('invalid', `${write.path}：update 的 patch 应为对象`);
    if (write.ifMatch !== undefined && write.ifMatch !== null && !HASH.test(write.ifMatch)) throw new BufferError('invalid', `${write.path}：ifMatch 应为小写 sha256 或 null`);
  }
}

/**
 * `state`：插件状态目录。时长都可配置，测试里用短值：
 * writeDelayMs 停手多久写回，idleMs 空闲多久释放，heartbeatMs 事件流的心跳间隔，watchDelayMs 监听到变化后等多久再读，
 * keepEvents、keepEventBytes 每个文件留多少条、多少字节的事件供重连补发（哪个先到算哪个；单条超过字节上限的不留，重连收到 reset）；
 * keepReceiptBytes 每个文件的写回执里文档最多占多少字节，超了把旧回执里版本记录读得回来的文档丢掉，重交时再读。
 * quietMs、quietLimitMs、clock：等文件静下来用的两个时长和计时器（测试给手动的）。rangedQuietMs：按段读的那种格式的静默时长。
 * matter、derived：只有成品的格式用（derived.mjs）：大块内容的存取，和它的几个时长。
 * carrying：接上一份的记录时，每一步做之前叫一声（见 carry.mjs 的 step；测试在那里断开、夹别的事）。
 */
export function createBuffer({ host, state, writeDelayMs = 300, idleMs = 10 * 60_000, heartbeatMs = 10_000, watchDelayMs = 50, keepEvents = 1000, keepEventBytes = KEEP_EVENT_BYTES, keepReceiptBytes = KEEP_RECEIPT_BYTES, quietMs = QUIET_MS, quietLimitMs = QUIET_LIMIT_MS, rangedQuietMs = RANGED_QUIET_MS, carrying, matter = matterFor(state), derived = {}, clock = { setTimeout: (run, ms) => setTimeout(run, ms), clearTimeout: (timer) => clearTimeout(timer) } }) {
  const rebuildable = new WeakMap(); // 写回执 → 它的文档里版本记录读得回来的路径（这一批在版本里改了的）
  const originalUses = new Map(); // 正在读原料的编号，释放时先不清它
  const waitingForLanding = new WeakMap(); // 已收下的助手回执 → 当时的成品缓冲，不再另行载入
  const loaded = new Map(); // 文件编号 → Promise<Board>
  const releaseListeners = new Set(); // 文件释放（空闲或关闭）时调用：listener(文件编号, { closing })
  const replaceListeners = new Set(); // 文件的记录整本换掉的那一刻调用（carry.mjs）：listener(文件编号)，里面不能有等待
  const replaced = (id) => {
    for (const listener of replaceListeners) listener(id);
  };
  const commitListeners = new Set(); // 文档变了时调用：listener({ id, format, version, changes: [{ path, before, after }], actor?, session?, read })
  let closing = null; // close() 的那一次结果；有了它，所有入口一律 unavailable
  const unavailable = () => new BufferError('unavailable', '插件正在关闭');
  const halt = new AbortController(); // 模块在关：按段读的格式认得慢的那一下不等了
  // 入口：关闭后直接拒绝，不进登记、载入等任何逻辑。
  const live = (fn) => async (...args) => {
    if (closing) throw unavailable();
    return fn(...args);
  };

  function reload(id, take, owedOnly) {
    const loading = load(id, take, owedOnly);
    loaded.set(id, loading);
    loading.catch(() => loaded.get(id) === loading && loaded.delete(id));
    return loading;
  }

  // 载入中的、已载入的都复用；拿到时它刚好被释放了就重新载入。
  async function board(id) {
    for (;;) {
      if (closing) throw unavailable();
      if (!loaded.has(id)) reload(id);
      const loading = loaded.get(id);
      const one = await loading.catch((error) => {
        if (error !== SKIP_OWED) throw error;
        return null;
      });
      if (one && loaded.get(id) === loading) {
        one.touch();
        return one;
      }
    }
  }

  // 按段读的（format.ranged）不把文件读进内存：先抄出不会变的一份（matter.mjs 的 pin），摘要照它算，parse 也读它——
  // 读的当口外面换了、接着写，摘要和内容照样说的是同一份。抄的前后文件身份不一样是正在写（stable 为假），这次不认。
  async function readRanged(id, path, { ceiling }) {
    const gone = { text: null, key: MISSING, after: MISSING, stable: true };
    let info, pinned;
    try {
      info = await stat(path, { bigint: true });
      if (ceiling && info.size > ceiling.bytes) throw Object.assign(new BufferError('bad_file', ceiling.problem), { key: statKey(info) });
      pinned = await matter.pin(id, path);
    } catch (error) {
      if (await stat(path).then(() => false, isAbsent)) return gone; // 抄到一半被删了的，系统报什么的都有
      throw error;
    }
    const key = statKey(info), stamp = stampOfStats(info);
    const now = await stat(path, { bigint: true }).catch(() => null);
    if (now === null || stampOfStats(now) !== stamp) {
      await rm(pinned, { force: true });
      return { text: null, key, after: now ? statKey(now) : MISSING, stable: false };
    }
    return { text: sourceOf(pinned, await hashOf(pinned), Number(info.size)), key, after: key, stable: true, stamp };
  }

  // 载入按段读的一份：读稳、认出来，认完文件还是那一份才算；中途换过、正在写的，等一下重读。
  async function openRanged(id, path, format) {
    for (let tries = 0; ; tries += 1) {
      const read = await readRanged(id, path, format);
      if (read.stable) {
        if (read.text === null) return { read };
        let parsed;
        let failed = null;
        try {
          parsed = await lookAt(format, read.text, halt.signal);
        } catch (error) {
          failed = error;
        }
        const same = !halt.signal.aborted && await stat(path, { bigint: true }).then(statKey, () => MISSING) === read.key;
        if (same && failed === null) return { read, parsed };
        await rm(read.text.path, { force: true });
        if (same) throw failed;
      }
      if (halt.signal.aborted) throw unavailable();
      if (tries >= 3) throw new BufferError('bad_file', '文件正在被写，先不读');
      await new Promise((resolve) => clock.setTimeout(resolve, rangedQuietMs));
    }
  }

  const textOf = async (meta) => {
    await confine(meta);
    const { text } = await readWithKey(join(meta.checkout, meta.path), formatOf(meta.path));
    if (text === null) throw new BufferError('not_found', `文件不存在：${nameOf(meta)}`);
    return text;
  };

  const unwritten = (id, format) => readHistory(state, id, format).then(({ head, written }) => head > (written?.v ?? 0), () => true);

  // 隔 quietMs 看到两次一样才算静下来，读这时的内容。到了上限改成隔一小下看一次，再看 PROBES 次还等不到就用最后那份。
  async function readQuiet(path, format) {
    let expired = false;
    const limit = clock.setTimeout(() => { expired = true; }, quietLimitMs);
    try {
      let last = await readWithKey(path, format, true);
      for (let tries = 0; last.text !== null;) {
        await new Promise((resolve) => clock.setTimeout(resolve, expired ? QUIET_PROBE_MS : quietMs));
        const next = await readWithKey(path, format, true);
        const same = next.key === last.key;
        last = next;
        if (expired) tries += 1;
        if (tries > PROBES || (next.stable && same)) break;
      }
      return last;
    } finally {
      clock.clearTimeout(limit);
    }
  }

  const CHANGED = '那边或这里刚有变化，接不上了';

  /**
   * 载入之前看看有没有上一份的记录可以接着用（docs/module-api.md 第 17 节）。`take`：说定了接哪一份，findPredecessor 的回答；不给就自己找，只接不用问人的。
   * 回答接上了没有。出错不挡着打开：照现在的记录载入。
   */
  async function carryOn(meta, text, take) {
    try {
      const found = take ?? await findPredecessor(state, meta, text);
      if (!found) {
        const from = await findKept(state, meta, text);
        if (from) await inLine(fileDir(state, from), () => carryKept(state, meta.id, from));
      }
      if (!found || !(take || found.auto)) return false;
      return await inLine(fileDir(state, found.from), () => carryFrom(state, meta, found, { ...(carrying ? { step: carrying } : {}), flipped: () => replaced(meta.id) }));
    } catch (error) {
      console.warn(`上一份的批注和版本没接过来（${meta.path}）：${error.stack ?? error.message}`);
      return false;
    }
  }

  async function cleanTemps(absolute, announced) {
    const dir = dirname(absolute);
    for (const entry of await readdir(dir).catch(() => [])) {
      if (!isTempOf(entry, basename(absolute))) continue;
      const temp = join(dir, entry);
      const info = await stat(temp, { bigint: true }).catch(() => null);
      if (!info?.isFile() || activeTemps.has(temp)) continue;
      if (String(info.ino) === announced || Date.now() - Number(info.mtimeMs) > ORPHAN_TEMP_MS) await rm(temp, { force: true });
    }
  }

  // `take`：见 carryOn；接上了没有记在它的 done 上。
  async function load(id, take, owedOnly) {
    const meta = await readMeta(state, id);
    await confine(meta);
    const absolute = join(meta.checkout, meta.path);
    const dir = dirname(absolute);
    const name = basename(absolute);
    const format = formatOf(meta.path);
    if (owedOnly && !format.derived) throw SKIP_OWED;
    if (!format.derived) await cleanTemps(absolute);
    const looked = format.ranged ? await openRanged(id, absolute, format) : null;
    let { text, key } = looked ? looked.read : await readWithKey(absolute, format);
    // 文件和上次知道的不一样、版本记录里又有没写回的批：读到的可能是别人写了一半的，静下来再拿去恢复。
    if (format.partialReads && text !== null && sha256(text) !== meta.hash && await unwritten(id, format)) ({ text, key } = await readQuiet(absolute, format));
    if (text === null) throw new BufferError('not_found', `文件不存在：${nameOf(meta)}`);
    const parsed = looked ? looked.parsed : format.parse(text);
    const done = format.derived ? false : await carryOn(meta, text, take);
    if (take) take.done = done;
    const one = new (format.derived ? Derived : Board)({ meta, format, absolute, dir, name, parsed, hash: digest(text) });
    one.seenKey = key;
    if (looked) {
      one.pins.add(text.path);
      one.known = { stamp: looked.read.stamp, hash: text.hash };
    }
    let recovered = false;
    try {
      if (await one.recover(text, parsed, owedOnly) === false) throw SKIP_OWED;
      recovered = true;
    } finally {
      if (looked) one.sweepPins(!recovered);
    }
    if (meta.hash !== one.diskHash && one.readOnly !== NEWER_PROBLEM) await writeMeta(state, { ...meta, hash: one.diskHash });
    one.watch();
    return one;
  }

  class Board {
    constructor({ meta, format, absolute, dir, name, parsed, hash }) {
      Object.assign(this, { meta, format, absolute, dir, name });
      this.documents = new Map(parsed.documents);
      this.base = parsed.documents; // 上次与磁盘一致时的文档
      this.context = parsed.context; // 格式要原样带回文件的东西（白板：文件里的 url）
      this.diskHash = hash; // 上次载入或自己写出的内容哈希
      this.dirty = new Set(); // 内存里改了、还没写回的路径
      this.writing = false; // 一次写回正在进行（待写的路径已挪到它的局部变量，改名成功或放弃前不算保存）
      this.problem = null; // 文件读不了或写不了时的 { code, message, tooLarge? }
      this.epoch = randomBytes(8).toString('hex');
      this.seq = 0;
      this.events = [];
      this.eventSizes = []; // 和 events 对齐：每条占的字节
      this.eventBytes = 0;
      this.clients = new Set(); // 订阅：{ client, heartbeat }
      this.closed = false;
      this.unlogged = []; // 外部改动和冲突里还没记进 ops.jsonl 的（日志写不进时留着，下次先补记）
      this.uses = 0; // 调用、连接、断开的计数：空闲计时到点时它变了，说明期间又被用过
      this.queue = Promise.resolve(); // 改动、写回和外部改动的合并排成一队
      this.receipts = new Map(); // 写入编号 → { result: Promise, value?, bytes, stripped? }：同一编号重放时交回结果，不再执行
      this.receiptBytes = 0; // 回执里的文档合计占的字节
      this.writeIds = new Map(); // 版本记录里认得的写入编号 → { v, paths }，按先后，和 operations 一样随版本记录建、随写入更新
      this.version = null; // 记进 ops.jsonl 的最新版本号；版本记录还没读出来（读不了）时为 null
      this.logId = null; // 这是哪一本版本记录（history.mjs 的 bookOf）：清空、整本换掉后版本号可能又对上，靠它认出不是同一本
      this.logSince = null; // 这本记录第一版记下的时刻：比它早记的版本号说的是另一本
      this.itemLog = new Map(); // 条目编号 → { firstVersion, startedAt, lastVersion }：版本记录里归属到每个条目的版本（版本记录读出来时建，之后随写入更新）
      this.operations = new Map(); // 操作编号 → 记下的回执（history.mjs 的 receiptOf），按先后；和 itemLog 一样随版本记录建、随写入更新
      this.ledger = null; // 按步撤销的账（steps.mjs），和上面几样一样随版本记录建、随写入更新；格式没有 itemsOf 的没有
      this.checkpoint = 0; // 最近一份快照的版本号
      this.lastMark = null; // 最后一个记上了的写回标记 { hash, v }
      this.synced = null; // 最后一次确知磁盘正好是某一版：{ hash, v, after }（after：当时待记队列的最后一行）。和 lastMark 不一样就是标记还没记上
      this.detached = false; // 放弃过恢复：内存不是任何一版的样子，写回不记「打算写」
      this.seenKey = null; // 上次读文件（或自己写出）时的 stat 指纹
      this.fileWatcher = null; // 文件本身的监听；文件不在（或不是普通文件）时为 null，等目录监听重新挂上
      this.watchedIno = null; // 文件监听挂在哪个 inode 上
      this.armed = Promise.resolve(); // 最近一次挂上的文件监听确实生效时落定
      this.needRead = false; // 计时到点时要不要直接读（文件本身有事件），否则只用 stat 核对
      // 就地写到一半（见下面同名一节）。
      this.stirred = null; // 看到文件被别人动过、还没静下来：{ key（指纹）, timer（静默计时） }
      this.calmKey = null; // 最后一个静满了 quietMs 的指纹
      this.limitTimer = null; // 从开始推迟算起的上限
      this.overdue = false; // 到了上限：照平时办，直到静下来或写回成了
      this.late = false; // 正在办的这一件自己等超过了上限（patiently）
      this.sleepers = []; // 等着能办了的
      this.resumption = null; // 推迟了、静下来要接着办的那一次
      this.flushing = 0; // 正在等写回的 flush 数
    }

    /**
     * 载入时以 ops.jsonl 为预写日志恢复（docs/module-api.md 第 6 节「恢复」）。`text` 是刚读到的文件。
     * 最后一个写回标记 M（{ hash, v }）之后还有记上的批（head > M.v），就可能有提交了却没写回的（进程退出时没有关停的机会）。
     * 磁盘现在以哪一版为底，候选最多两个：
     * - 确知的：M.v 那一版，加上 M 之后并进来过的外部改动在文件里的样子（expectedDisk）；
     * - 打算写的：M 之后有「打算写」I（改名之前记的），而且后面没有外部改动：I.v 那一版（改名成功、标记没记上就退出的）。
     * 文件的字节对得上打算写的就是写成了。字节还是写之前的，可能是没改名，也可能改了名又被外部换回去：看文件身份。
     * 还是原来那个文件（inode 相同，创建时间或修改时间对得上），是没改名、内容没人动过；是那个临时文件（改名之后正式文件就是它），或别的文件
     * （之后有人换过），按外部改动处理（底取打算写的那一版，以文件为准，两版不一样的地方记冲突）。
     * 字节两边都对不上（外面后来又改过）：文件还是那个临时文件就是写成了；不是才看值，只看两版不一样的地方：有一个带编号的
     * 文档（白板的元素，删除不算）在文件里是打算写的值，就是写成了，否则当没写成。旧记录和给不出可靠 inode 的平台没有身份，只看字节和值。
     * - 文件的字节正是底的那一版：重放之后改过的文档，走正常的写回（超限照旧暂停，不写）。这些批本来就是版本，不再记版本。
     * - 别的情况：内存取最新版本、底取选定的那个，拿现在的文件当外部改动合并（reconcile）。文件和底一样，就是单纯没写完，直接写回；
     *   文件已经是最新版本时合不出差别，只补标记；外部又改过（含把文件还原成旧的字节）就按元素合并，外部那部分记一批，两边都改的
     *   以文件为准并记冲突。靠值选的，两版不一样、文件里又不是最新值的地方一律记冲突（选错了也不能悄悄丢）。
     * - 内存那一版超过了能写回的上限（上次停在 unwritable）：照样接回内存，不写文件，报同一个问题。
     * - 要用的版本读不了（引用的 blob 不在或对不上），或待补写的内容这个格式收不了（记录被改坏）：放弃恢复，以磁盘为准；
     *   不记载入版本（会把没写回的批撤掉），只记一行说明。那些批留在历史里，还能从版本面板恢复。
     * 没有标记（旧的记录）或标记之后没有批：照旧（catchUp，文件和记录不一样就记载入版本），内存和文件一致时补一个标记。
     * 文件不在时载入本来就失败，不重建文件。
     */
    async recover(text) {
      let history;
      try {
        history = await readHistory(state, this.id, this.format);
      } catch {
        return this.catchUp(); // 记录读不了：照旧打开，报 log_failed
      }
      const mark = history.written;
      this.lastMark = this.synced = mark;
      if (mark === null || history.head <= mark.v) {
        await this.catchUp();
        return this.markIfSynced();
      }
      // 打算写的就是标记那一版（只动了内存里的文档）、或比记录还新（记录丢了尾巴）的，不算候选。
      const intent = history.intent !== null && history.intent.v > mark.v && history.intent.v <= history.head ? history.intent : null;
      const disk = this.base; // 载入时从文件解析出来的
      const same = (one, other) => isDeepStrictEqual(one ?? null, other ?? null);
      let latest;
      let base;
      let exact; // 文件的字节正是底的那一版
      let unsure = []; // 靠值选的底：两个候选不一样的路径
      let without = null; // 底取了打算写的那一版时：没写成的那一版
      try {
        latest = await stateAt(state, this.id, history.head, history);
        const written = await stateAt(state, this.id, mark.v, history);
        const expected = await this.expectedDisk(history, written);
        base = expected ?? written;
        exact = (expected === null && this.diskHash === mark.hash) || this.diskHash === intent?.from;
        const file = intent?.temp === undefined ? null : identityOf(await stat(this.absolute, { bigint: true }).catch(() => null));
        const renamed = file !== null && file.ino === intent.temp;
        const prewrite = intent !== null && this.diskHash !== intent.hash && (this.diskHash === intent.from || (expected === null && this.diskHash === mark.hash));
        // 字节是写之前的，文件却不是没动过的原文件：改名之后被换回去了，或之后有人换过文件。
        const replaced = prewrite && file !== null && !sameFile(file, intent.was);
        if (intent !== null && (this.diskHash === intent.hash || replaced || renamed || !(exact || this.diskHash === mark.hash))) {
          const intended = await stateAt(state, this.id, intent.v, history);
          exact = this.diskHash === intent.hash;
          const differ = exact ? [] : changedPaths(base, intended);
          if (exact || replaced || renamed || differ.some((path) => this.format.entityId(path) !== null && intended.has(path) && same(disk.get(path), intended.get(path)))) {
            without = base;
            base = intended;
            this.synced = { hash: intent.hash, v: intent.v }; // 认定写成了：这个标记跟着下一次追加补上
          }
          unsure = differ;
        }
        for (const path of changedPaths(base, latest)) {
          // 只挑记录坏了的：太大的照样接回内存（拿它自己当改之前的，大小这一条不卡），写不写得出去由写回前的检查管。
          const reason = latest.has(path) ? this.format.validate(path, latest.get(path), latest.get(path)) : undefined;
          if (reason !== undefined) throw new Error(`待补写的内容收不了：${reason}`);
        }
      } catch (error) {
        this.synced = mark;
        this.detached = true;
        this.adopt(history);
        // 没补写的当没写进去。文件正是打算写出的那份字节时，那一版和之前的确实写进去了（哪怕那一版现在读不出来）。
        const landed = intent !== null && this.diskHash === intent.hash ? intent.v : mark.v;
        this.forgetWrites((one) => one.v > landed);
        this.unlogged.push({ type: 'recovery_skipped', actor: null, session: null, head: history.head, written: landed, message: reasonOf(error, '没补写') });
        await this.retryLog();
        return this.setProblem(this.logProblem());
      }
      this.adopt(history);
      const pending = changedPaths(base, latest);
      if (exact) {
        for (const path of pending) {
          if (latest.has(path)) this.documents.set(path, latest.get(path));
          else this.documents.delete(path);
          this.dirty.add(path);
        }
        return this.dirty.size > 0 ? this.writeBack() : this.markIfSynced();
      }
      for (const path of [...this.documents.keys()]) if (this.format.isPersisted(path)) this.documents.delete(path);
      for (const [path, data] of latest) this.documents.set(path, data);
      this.base = base;
      this.diskHash = null; // 文件是什么字节都要合一次
      this.dirty = new Set(pending);
      // 底和最新版本一样、文件却不是的地方，三方合并看不出两边都改过：按另一个候选那边是改过的，在这里记冲突。
      const overridden = unsure.filter((path) => !this.dirty.has(path) && !same(disk.get(path), latest.get(path)))
        .map((path) => ({ path, id: this.format.entityId(path), mine: latest.get(path) ?? null, theirs: disk.get(path) ?? null }));
      await this.reconcile(text, { load: true, overridden, unwritten: without && { paths: unsure, base: without, mine: latest } });
      if (this.dirty.size > 0) return this.writeBack();
    }

    // M.v 那一版（`written`）加上 M 之后并进来过的外部改动在文件里的样子；之后没有外部改动回答 null。
    // 外部那一版的行里是合并的结果，文件里的样子另记在 disk 行里（reconcile）；没有 disk 行的旧记录用行里的值。
    async expectedDisk(history, written) {
      const changes = [
        ...history.versions.filter((version) => version.v > history.written.v && version.actor === 'external')
          .flatMap((version) => version.entries.filter((entry) => !entry.normalized && this.format.isPersisted(entry.path)).map((entry) => [entry.path, entry.after])),
        ...history.disk.flatMap((one) => Object.entries(one).filter(([path]) => this.format.isPersisted(path))),
      ];
      if (changes.length === 0) return null;
      const store = blobStore(state, this.id);
      const expected = new Map(written);
      for (const [path, data] of new Map(changes)) {
        if (data === null) expected.delete(path);
        else expected.set(path, await store.resolve(data));
      }
      return expected;
    }

    // 恢复时直接用读出的版本记录（不再和文件比较记载入版本）。
    adopt(history) {
      this.version = history.head;
      this.logId = bookOf(history);
      this.logSince = history.versions[0]?.at ?? null;
      this.checkpoint = history.snapshots.at(-1) ?? 0;
      this.track(history);
    }

    // 版本记录里每个版本带的条目编号（带编号的写入落成版本时记的）：条目的开始时间、最后一个归属的版本都从这里读，账上不另存。
    // 受理过的操作编号也在这里建索引。
    track(history) {
      this.itemLog = itemFacts(history);
      this.operations = new Map(receiptsOf(history).map((record) => [record.operation, record]));
      // 成版本的和内容没变的按版本号排在一起，只留最近的 KEEP_WRITE_IDS 个。
      this.writeIds = new Map([
        ...history.versions.filter((version) => version.writeId !== undefined).map((version) => [version.writeId, writtenBy(version.v, version.entries)]),
        ...history.idle.map(({ writeId, v, named }) => [writeId, { v, paths: named, named, idle: true }]),
        ...history.passed.map(({ writeId, version }) => [writeId, { v: version, paths: [], named: [], idle: true }]),
      ].sort(([, a], [, b]) => a.v - b.v).slice(-KEEP_WRITE_IDS));
      this.ledger = this.format.itemsOf ? ledgerOf(history) : null;
    }

    // 没成为一版的给 `unversioned`：那时的版本号。
    noteWrite(writeId, lines, unversioned = null) {
      this.writeIds.set(writeId, unversioned === null ? writtenBy(lines[0].v, lines) : { ...writtenBy(unversioned, lines), idle: true });
      if (this.writeIds.size > KEEP_WRITE_IDS) this.writeIds.delete(this.writeIds.keys().next().value);
    }

    // 还没写回就被顶掉的写入不再认（history.mjs 读记录时按同样的规矩）。
    forgetWrites(superseded) {
      for (const [writeId, one] of this.writeIds) if (superseded(one)) this.writeIds.delete(writeId);
    }

    // 版本记录里认得的编号（重启过，或回执已经不在内存里）：不再执行，回现在的样子。原来写出的是版本 `v`；
    // 不能回当时的回执：它的纪元已经没有了，用旧内容配现在的序号会盖掉之后别人的改动。回的内容是第几版另说（current，和快照的 version 同一个）。
    replayWrite({ v, paths, named }, writes) {
      const all = [...new Set([...writes.map((write) => write.path), ...paths])];
      const documents = Object.fromEntries(all.map((path) => [path, this.documents.get(path) ?? null]));
      const hashes = Object.fromEntries(all.map((path) => [path, documentHash(documents[path])]));
      return { epoch: this.epoch, seq: this.seq, documents, hashes, named, version: v, current: this.version, recorded: true };
    }

    // before：归属到这个条目的第一个版本之前的版本（版本号接连编下去，所以是前一号；没有更早的版本为 null）。和 history.mjs 的 itemFacts 同一个值。
    noteItem(item, version, at) {
      const seen = this.itemLog.get(item);
      this.itemLog.set(item, seen ? { ...seen, lastVersion: version } : { firstVersion: version, startedAt: at, lastVersion: version, before: version > 1 ? version - 1 : null });
    }

    /** 条目 → { firstVersion, startedAt, lastVersion, before }（只有真正产生了版本的归属写入算）。要先把版本记录读出来；读不了抛 log_failed。 */
    itemVersions() {
      return this.enqueue(async () => {
        await this.requireHistory();
        return new Map(this.itemLog);
      });
    }

    // 版本记录要读得出来，读不了抛 log_failed。
    async requireHistory() {
      try {
        await this.ensureHistory();
      } catch (error) {
        throw new BufferError('log_failed', `版本记录读不了：${reasonOf(error, '版本记录读不了')}`);
      }
    }

    // 版本记录读得出来、而且没有欠着没记的外部改动（版本号才是现在文件的版本号）。先补记一次，还记不进去抛 log_failed。
    async requireCurrentLog(what) {
      await this.requireHistory();
      await this.retryLog();
      if (this.problem?.code === 'log_failed') this.setProblem(this.logProblem());
      if (this.unlogged.length > 0) throw new BufferError('log_failed', `有 ${this.unlogged.length} 条别处的改动或冲突还没记进版本记录，${what}`);
    }

    // 内存和文件一致时记下「磁盘正好是现在这一版」。记不记得上是另一回事：没记上的跟着下一次追加补上（record）。
    noteSynced() {
      if (this.version === null || this.dirty.size > 0) return;
      const v = Math.max(this.version, ...this.unlogged.map((entry) => entry.v ?? 0));
      this.synced = { hash: this.diskHash, v, after: this.unlogged.at(-1) };
    }

    // 还没记上的写回标记 { hash, v, after }，没有为 null。
    unrecordedMark() {
      const { synced, lastMark } = this;
      return synced && !(synced.hash === lastMark?.hash && synced.v === lastMark.v) ? synced : null;
    }

    // 写回标记：内存和文件一致、版本记录也跟上了（没有没写回的改动、没有没记上的记录），而最后一个标记不是现在的样子，就记一个
    // （文件的字节的 sha256、现在的版本号）。写回成功后、合并外部改动后、载入时都调。
    async markIfSynced() {
      this.noteSynced();
      if (this.unlogged.length > 0 || this.problem !== null) return;
      try {
        await this.record([]); // 只补标记
      } catch {
        // 跟着下一次追加
      }
    }

    // 改名之前记一笔「打算写」哪一版、哪些字节：改名成功、标记没记上就退出的，载入时靠它认出文件已经写成了（recover）。
    // 记不上不挡写回（文件比日志要紧），那次载入时按只有标记判断。记录里没有现在这一版（读不了、还有没记上的、放弃过恢复）时不记。
    // 回答记没记上。
    // `staged` 是写好的临时文件的 stat：连同这时正式文件的身份一起记下，载入时字节分不清就看身份。
    async recordIntent(text, staged) {
      await this.retryLog();
      if (this.version === null || this.unlogged.length > 0 || this.detached) return false;
      const from = this.synced && { v: this.synced.v, hash: this.diskHash };
      const temp = identityOf(staged);
      const was = identityOf(await stat(this.absolute, { bigint: true }).catch(() => null));
      try {
        await this.record([{ type: WRITING, v: this.version, hash: sha256(text), ...(from ? { from } : {}), ...(temp && was ? { temp: { ino: temp.ino }, was } : {}) }]);
        return true;
      } catch {
        return false; // 见上
      }
    }

    // 记了「打算写」又没改名（改名失败、外部先改了）：记一行空的 disk，载入时就知道那次没写成（旧版读到空改动什么也不做）。
    // 记不上就算了，和中途退出一个样。
    async cancelIntent() {
      try {
        await this.record([{ type: DISK, changes: {} }]);
      } catch {
        // 见上
      }
    }

    // 载入时：读出版本记录，记录重放出的白板和现在的不一样（第一次载入、没载入期间文件被改过）就记一个载入版本。
    // 读不了也照样打开：报 log_failed，之后每次记录前再试。
    async catchUp() {
      try {
        await this.ensureHistory();
      } catch {
        // 留到下次记录前
      }
      await this.retryLog();
      this.setProblem(this.logProblem());
    }

    // 版本记录还没读出来时读一次。和记录重放出的不一样的部分作为载入版本（外部的一批）排进待记队列，
    // 读不了期间排着的外部改动（没有版本号）都含在这一批里。读不了就抛出。
    async ensureHistory() {
      if (this.version !== null) return;
      const history = await readHistory(state, this.id, this.format);
      // 在内存里的样子上比（大字段只比哈希，不读 blob：blob 丢了也不妨碍打开）。
      const recorded = await compactStateAt(state, this.id, history.head, history);
      const current = this.persisted(this.documents);
      const compared = new Map([...current].map(([path, data]) => [path, compact(data)]));
      this.version = history.head;
      this.logId = bookOf(history);
      this.logSince = history.versions[0]?.at ?? null;
      this.checkpoint = history.snapshots.at(-1) ?? 0;
      this.track(history);
      const at = new Date().toISOString();
      const entries = changedPaths(recorded, compared).map((path) => ({
        at, actor: 'external', session: null, load: true, op: current.has(path) ? 'set' : 'delete', path, id: this.format.entityId(path),
        before: recorded.get(path) ?? null, after: current.get(path) ?? null,
      }));
      this.unlogged = [...this.stamp(entries), ...this.unlogged.filter((entry) => entry.type !== undefined)];
      this.committed(entries.map(({ path, before, after }) => ({ path, before, after })), this.unlogged[0]?.v ?? null);
    }

    // 给一批的行编上版本号和提交边界：v 接在已记上的和排着的之后，b 是这一批的编号，i、n 是行序号和行数。
    stamp(entries, extra = {}) {
      if (entries.length === 0) return entries;
      const v = Math.max(this.version, ...this.unlogged.map((entry) => entry.v ?? 0)) + 1;
      const b = randomBytes(6).toString('hex');
      return entries.map((entry, i) => ({ ...entry, ...extra, v, b, i, n: entries.length }));
    }

    // 每 CHECKPOINT_EVERY 个版本存一份快照，读旧版本时不用从头重放。只在内存正好是已记上的最新版本时存；存不上不要紧，下次再存。
    async checkpointIfDue() {
      if (this.version === null || this.unlogged.length > 0 || this.version - this.checkpoint < CHECKPOINT_EVERY) return;
      try {
        await writeSnapshot(state, this.id, { v: this.version, documents: this.persisted(this.documents) });
        this.checkpoint = this.version;
      } catch {
        // 下一个版本再试
      }
    }

    get id() {
      return this.meta.id;
    }

    // 只留进文件的文档。
    persisted(documents) {
      return new Map([...documents].filter(([path]) => this.format.isPersisted(path)));
    }

    // 有调用：重新计空闲；有连接时不计。
    touch() {
      const use = ++this.uses;
      clearTimeout(this.idleTimer);
      if (this.clients.size === 0) this.idleTimer = setTimeout(() => this.enqueue(() => this.release(use)), idleMs);
    }

    enqueue(task) {
      const next = this.queue.then(() => (this.closed ? Promise.reject(new BufferError('unavailable', '插件刚关掉这份文件')) : task()));
      // 按段读的：一件办完，没人要的那几份抄出来的当场删，下一件开始之前删完。
      this.queue = this.format.ranged ? next.catch(() => {}).then(() => this.sweepPins()) : next.catch(() => {});
      return next;
    }

    // 监听文件本身（主），再监听所在目录（兜底：文件暂时不在时等它回来；事件丢了也有下一个事件补核对）。
    // 挂上之后核对一次：补上载入时读文件到监听生效之间的改动。
    watch() {
      // 目录这一路只用 stat 核对：文件本身的事件已经直接读过，指纹没变就不再读；报的是别的文件、目录本身（事件合并后可能报成它）也一样。
      this.dirWatcher = watch(this.dir, () => {
        this.rearmIfReplaced();
        this.scheduleSync(false);
      });
      this.dirWatcher.on('error', () => {});
      this.armFile();
      this.scheduleSync(false);
    }

    // 挂上文件监听（先摘掉旧的）。不在或不是普通文件（比如被换成目录）就不挂，等目录监听或下一次核对。
    // kqueue 的监听在下一轮事件循环才真正生效：armed 在两轮 setImmediate 之后落定，读文件、核对前先等它。
    armFile() {
      this.fileWatcher?.close();
      this.fileWatcher = null;
      this.watchedIno = null;
      if (this.closed) return;
      let watcher;
      let ino;
      try {
        const stats = statSync(this.absolute, { bigint: true });
        // 和 confine 同一条线：被换成指到登记的那个目录外面的链接的，不去盯外面那个。
        if (!stats.isFile() || !inside(this.meta.checkout, realpathSync(this.absolute))) return;
        ino = stats.ino;
        watcher = watch(this.absolute, () => {
          if (this.fileWatcher === watcher) this.rearmIfReplaced();
          this.scheduleSync(true);
        });
      } catch {
        return; // 正好不在（先删后建的间隙）
      }
      this.watchedIno = ino;
      watcher.on('error', () => {
        if (this.fileWatcher !== watcher) return;
        watcher.close();
        this.fileWatcher = null;
        this.scheduleSync(false);
      });
      this.fileWatcher = watcher;
      this.armed = new Promise((resolve) => setImmediate(() => setImmediate(resolve)));
    }

    // 监听到变化后等 watchDelayMs 再核对（期间的事件只核对一次）：`read` 为真时直接读，否则先比 stat。
    // 已经排定时只并入 `read`，不往后推：同目录别的文件不停有事件时，这个文件的核对照样按时做。
    scheduleSync(read) {
      if (this.closed) return;
      this.needRead ||= read;
      if (this.watchTimer) return;
      this.watchTimer = setTimeout(() => {
        this.watchTimer = null;
        const direct = this.needRead;
        this.needRead = false;
        this.enqueue(() => (direct ? this.syncFromDisk() : this.verifyDisk())).catch(() => {});
      }, watchDelayMs);
    }

    // 路径上已经不是监听着的那个文件（被替换、删掉）就重新挂。按 inode 判断，不看事件类型：
    // 就地写紧跟着替换时 kqueue 把两次合成一个事件，带 extend、attrib 时报成 change 而不是 rename。
    rearmIfReplaced() {
      let ino = null;
      try {
        const stats = statSync(this.absolute, { bigint: true });
        if (stats.isFile()) ino = stats.ino;
      } catch {
        // 不在了
      }
      if (this.fileWatcher === null || ino !== this.watchedIno) this.armFile();
    }

    // 文件监听没挂上（文件之前不在）或挂在旧文件上就重新挂，并等它生效：之后的改动都有事件。
    async ensureArmed() {
      this.rearmIfReplaced();
      await this.armed;
    }

    // ---- 就地写到一半 ----
    // 外部程序先清空再写时读得到半截。白板的半截是解析不过的 JSON（bad_file，本来就不认、不写回），只管写到一半也解析得过的格式
    // （format.partialReads，Markdown）：别的格式下面一步都不走。改名换上的整份和就地写分不出来（删掉重建也换 inode），一样对待。
    // - 读的前后文件信息不一样：还在写，这次不认，稍后再读。
    // - 有没落盘的改动、文件又刚被别人动过：静下来满 quietMs 才合并、写回。没有要保的改动照旧马上合。
    // - 原来有内容、一下子读成空的：多半是先清空再写的那一眼，也等。认了它，版本记录里平白多一版空的，批注从空的那版往后就跟不上了。
    // - 最多等 quietLimitMs，到了照平时办（合并、撞上记冲突、写回）。
    // - 等静默的时候不占队列（到了上限后那几次隔一小下的重读在队里做，一轮至多一秒左右），也不读时钟：静默和上限各是一个计时器，「静下来」是计时到点时 stat 还和看到时一样。
    //   自己写回的那份指纹记在 seenKey 里，不算别人动过。

    async statNow() {
      try {
        await confine(this.meta);
        return statKey(await stat(this.absolute, { bigint: true }));
      } catch (error) {
        return error.code === 'ENOENT' ? MISSING : null;
      }
    }

    // 看到文件被别人动了（指纹 `key`）：从这一刻重新计静默。同一个指纹不重新计。
    stir(key) {
      if (this.stirred?.key === key) return;
      if (this.stirred) clock.clearTimeout(this.stirred.timer);
      this.stirred = { key, timer: clock.setTimeout(() => this.look(), this.format.ranged ? rangedQuietMs : quietMs) };
    }

    async look() {
      const { key } = this.stirred;
      const now = await this.statNow();
      if (this.closed || this.stirred?.key !== key) return;
      if (now !== key) return this.stir(now);
      this.calmKey = key;
      this.calm();
    }

    // 不用再等了（静下来了、写回成了、关闭）：停计时器，叫醒等着的。
    calm() {
      if (this.stirred) clock.clearTimeout(this.stirred.timer);
      this.stirred = null;
      this.unbound();
      this.wake();
    }

    // 没有要保的了：下一次推迟重新算上限。
    unbound() {
      clock.clearTimeout(this.limitTimer);
      this.limitTimer = null;
      this.overdue = false;
    }

    wake() {
      for (const resolve of this.sleepers.splice(0)) resolve();
    }

    // 开始推迟：上限从这里算。按段读的不设上限：没静下来就不取摘要（等着的另有 patiently 的上限）。
    bound() {
      if (this.format.ranged || this.limitTimer !== null || this.overdue) return;
      this.limitTimer = clock.setTimeout(() => {
        this.limitTimer = null;
        this.overdue = true;
        this.wake();
      }, quietLimitMs);
    }

    // 不再等了，照办：到了上限，或正在办的这一件等够了。
    due() {
      return this.overdue || this.late;
    }

    waited() {
      return new Promise((resolve) => (this.closed || !this.stirred || this.due() ? resolve() : this.sleepers.push(resolve)));
    }

    // 办一件可能要推迟的事。`task` 回答 LATER 就等一等再办（`again` 给出下一次）；从第一次推迟算起超过 quietLimitMs，
    // 不管文件什么样都照办一次——静下来又撞上在写、一轮接一轮，也不会一直等。
    async patiently(task, again = async (expired) => {
      if (!expired) await this.waited();
      return this.enqueue(task);
    }) {
      let result = await this.enqueue(task);
      if (result !== LATER) return result;
      let expired = false;
      const timer = clock.setTimeout(() => {
        expired = true;
        this.wake();
      }, quietLimitMs);
      try {
        while (result === LATER) {
          result = await again(expired);
          if (result === LATER && expired) {
            result = await this.enqueue(async () => {
              this.late = true;
              try {
                return await task();
              } finally {
                this.late = false;
              }
            });
          }
        }
        return result;
      } finally {
        clock.clearTimeout(timer);
      }
    }

    // 现在要不要先等。看到指纹和上次读的不一样就开始计静默（眼下没有要保的改动也记着：紧接着的写回要先等它）。
    async unsettled() {
      if (!this.format.partialReads && !this.format.ranged) return false;
      const key = await this.statNow();
      if (key !== null && key !== MISSING && key !== this.seenKey && key !== this.calmKey) this.stir(key);
      // 按段读的有没有要保的改动都等：边写边取摘要是白算。
      const nothing = !this.format.ranged && this.dirty.size === 0 && !this.writing;
      if (nothing || !this.stirred || this.due()) return false;
      this.bound();
      return true;
    }

    // 读到的这一份认不认（拿去合并、比对）：读的时候没在变；有要保的改动、一下子读成空的，还得是静过的或早就认过的那一份——
    // 上面那一眼和读之间文件也可能又被动过。
    trusted(read) {
      if (this.format.ranged) return read.stable;
      if (!this.format.partialReads || read.forced) return true;
      if (!read.stable) return false; // 读的中途变了的不收；只有到了上限、重读够了次数才例外（forced）
      if (this.due()) return true;
      const emptied = read.text === '' && this.diskHash !== EMPTY;
      return (this.dirty.size === 0 && !this.writing && !emptied) || read.key === MISSING || read.key === this.seenKey || read.key === this.calmKey;
    }

    // 读到或看到一个还在变的样子：从 `key` 起重新等。
    hold(key) {
      this.stir(key);
      this.bound();
      return this.putOff();
    }

    // 推迟了的合并、写回：能办了接着办。
    putOff() {
      if (this.resumption === null) {
        this.resumption = this.waited().then(() => {
          this.resumption = null;
          return this.closed ? undefined : this.enqueue(() => this.resume());
        });
        this.resumption.catch(() => {}); // 出错由等它的 flush 接；没人等时这里接住
      }
      return LATER;
    }

    // 和计时到点走同一步，一次只办一件：有该写的就写回（改名前比对，外部改过就先合并、另排一次写回），没有的只核对。
    // 等的时候人又打了字、写回已经另排了时只核对，除非有 flush 等着。文件坏了、不在了时写回什么也不做，还得靠核对发现它好了。
    async resume() {
      // 到了上限：合并和写回连着做完。只合并的话，对方一直在写，停手的 300 毫秒永远凑不齐，要保的改动落不了盘，
      // 「到了上限」也一直不撤。写成了，下一次改动重新从头等。
      if (this.overdue) {
        if (await this.syncFromDisk() === LATER) return LATER;
        return this.writeBack();
      }
      // 按段读的先把外面的认完再写：照旧底画几百兆，画完才发现换过，白画。
      if (this.format.ranged) {
        if (await this.verifyDisk() === LATER) return LATER;
        return this.dirty.size > 0 ? this.writeBack() : undefined;
      }
      const blocked = this.problem?.code === 'bad_file' || this.problem?.code === 'missing';
      return this.dirty.size > 0 && (this.writeTimer === null || this.flushing > 0) && !blocked ? this.writeBack() : this.verifyDisk();
    }

    // 要看着盘办的事（打开、助手读写、恢复）：能办了才办。等的时候不占队列，人的写照常记进版本记录。
    settled(task) {
      if (!this.format.partialReads && !this.format.ranged) return this.enqueue(task);
      return this.patiently(async () => ((await this.unsettled()) ? LATER : task()));
    }

    // 便宜的核对：stat 指纹和上次读文件时一样就什么也不做，不一样才读文件、按外部改动合并。
    async verifyDisk() {
      await this.ensureArmed();
      let key;
      try {
        await confine(this.meta);
        key = statKey(await stat(this.absolute, { bigint: true }));
      } catch (error) {
        key = error.code === 'ENOENT' ? MISSING : null;
      }
      if (key !== null && key === this.seenKey) return;
      return this.syncFromDisk();
    }

    // 读文件前先核对路径。读到的要认下（拿去合并、比对）时由调用方记 seenKey：推迟、丢掉的不记，下次核对还认得出。
    async readDisk() {
      await confine(this.meta);
      if (this.format.ranged) return this.readPinned();
      const read = () => readWithKey(this.absolute, this.format, this.format.partialReads);
      let last = await read();
      if (!this.format.partialReads || !this.due()) return last;
      // 到了上限不再等静默，但仍不拿正在写的：读的中途没变、隔一小下还是这样才算，不是就重读。
      for (let tries = 0; tries < PROBES; tries += 1) {
        await new Promise((resolve) => clock.setTimeout(resolve, QUIET_PROBE_MS));
        if (last.stable && await this.statNow() === last.key) return last;
        last = await read();
      }
      // 重读够了次数还没等到：收最后这份（forced：trusted 认它，哪怕读的中途又变了）。
      return { ...last, forced: true };
    }

    async syncFromDisk() {
      if (this.format.ranged && halt.signal.aborted) return;
      await this.ensureArmed();
      if (await this.unsettled()) return this.putOff();
      let read;
      try {
        read = await this.readDisk();
      } catch (error) {
        if (error.key) this.seenKey = error.key; // 太大没读的：同一份不必再看
        return this.setProblem(problemOf(error, 'read_failed'));
      }
      if (!this.trusted(read)) {
        const later = this.hold(read.after);
        return this.format.ranged && this.late ? undefined : later; // 等够了还在写：这一趟算了，静下来接着办
      }
      this.seenKey = read.key;
      if (!this.format.ranged) return this.reconcile(read.text);
      const answer = await this.reconcile(read.text);
      return answer === LATER && this.late ? undefined : answer;
    }

    snapshot() {
      return {
        epoch: this.epoch,
        seq: this.seq,
        documents: [...this.documents.keys()].sort().map((path) => ({ path, data: this.documents.get(path), sha256: documentHash(this.documents.get(path)) })),
        problem: this.problem,
        saved: this.dirty.size === 0 && !this.writing,
        version: this.version,
        // 有改动没记进版本记录（外面改的，记录写不进去）：version 还是记上的那个号，说的不是这份内容。
        ...(this.unlogged.some((one) => one.type === undefined) ? { unrecorded: true } : {}),
        log: this.logId,
      };
    }

    // 内存里的文档变了：告诉要跟着走的（批注的锚）。在改内存的同一段同步代码里叫，按改动的先后；对方不能让这里等，也不能让这次写入失败。
    // `changes`：[{ path, before, after, s?, actor? }]，后两样和版本记录里那一行的一样：谁写的、他说换了哪几处。
    // 经 apply 写的一批另带 `actor`、`session`（谁、哪个会话写的；外面改的、载入时补的没有）；`read(path)` 是这个文档现在的内容。
    // `version`：这次改动是第几版；没产生版本、版本记录读不了时为 null。载入时补的那一版，`before` 是从记录里来的，大字段只是引用（blobs.mjs），用到的自己解开。
    // 声明了 wholeChanges 的格式：`changes` 的头一条多一个 `documents`：{ before, after }，这一批前后进文件的全部文档（和版本记录里那两版一样的那些）。
    // 看整份的处（tell 答了 wide）靠它当场跟（places.mjs 的 along）。`before` 是照各条的改前拼回去的，载入时补的那一版里同样可能是引用。
    committed(changes, version, by = {}) {
      if (changes.length === 0) return;
      if (this.format.wholeChanges) {
        const after = this.persisted(this.documents), before = new Map(after);
        for (const change of changes.toReversed()) { // 一份写了几回的，留最早那回的改前
          if (!this.format.isPersisted(change.path)) continue;
          if (change.before === null) before.delete(change.path);
          else before.set(change.path, change.before);
        }
        changes = [{ ...changes[0], documents: { before, after } }, ...changes.slice(1)];
      }
      const read = (path) => this.documents.get(path) ?? null;
      for (const listener of commitListeners) {
        try {
          listener({ id: this.id, format: this.format, version, changes, ...by, read });
        } catch (error) {
          console.warn(`改动之后的处理出错（${this.id}）：${error.stack ?? error.message}`);
        }
      }
    }

    emit(event) {
      this.seq += 1;
      const full = { ...event, epoch: this.epoch, seq: this.seq };
      this.events.push(full);
      this.eventSizes.push(weigh(full));
      this.eventBytes += this.eventSizes.at(-1);
      // 只从旧的一头丢，留下的序号连续；一条就超过上限的也丢（在看的视图照样收到，重连的收到 reset 后取快照）。
      while (this.events.length > keepEvents || (this.eventBytes > keepEventBytes && this.events.length > 0)) {
        this.events.shift();
        this.eventBytes -= this.eventSizes.shift();
      }
      for (const { client } of this.clients) client.send(full);
    }

    // 追加到 ops.jsonl（jsonl.mjs：排队、失败截回、半行补分隔）；失败就抛出，调用方决定怎么办。版本号只在记上之后才前进。
    // 大字段先存进 blob（blobs.mjs），都落盘了才追加引用它们的行；blob 写不了同样抛出，这几行不追加。
    // `advance` 为 false 时版本号由调用方前进（和内存里的文档放在同一步，别人读快照时不会拿到新版本号配旧内容）。`durable`：等真的落盘（jsonl.mjs）。
    async record(entries, { advance = true, durable = false } = {}) {
      // 还没记上的写回标记跟着这次追加补上，排在那之后的行（尤其是外部改动的 disk 行）前面：载入时靠这个先后。
      const mark = this.unrecordedMark();
      if (mark) entries = entries.toSpliced(entries.indexOf(mark.after) + 1, 0, { type: WRITTEN, hash: mark.hash, v: mark.v });
      if (entries.length === 0) return;
      const store = blobStore(state, this.id, { durable: this.format.derived === true });
      const lines = [];
      for (const entry of entries) {
        // 格式要随版本记下的东西（可选的 annotate）：版本列表的摘要用，记录里的大段内容之后只剩哈希。算不出来不挡记录。
        let note;
        if (this.format.annotate && entry.type === undefined && this.format.isPersisted(entry.path)) {
          try {
            note = this.format.annotate(entry.path, await store.resolve(entry.before).catch(() => undefined), entry.after, this.documents);
            // 记在这一行上：撤销那本账当场记的和以后照记录重建的读到同一份。
            if (note) entry.note = note;
          } catch (error) {
            console.warn(`${entry.path} 的版本附注没算出来：${error.message}`);
          }
        }
        // 文本格式给了 diffText 的：改之后的大字符串存成和改之前的差异（blobs.mjs）。disk 行接在合并结果上（多半就是同一份）。
        // 给了 splitText 的：大段内容切成块存，同样的块只有一份。
        let like;
        if (entry.type === DISK) like = { changes: Object.fromEntries(Object.keys(entry.changes).map((path) => [path, this.documents.get(path)])) };
        else if (entry.type === undefined && this.format.isPersisted(entry.path)) like = { after: entry.before };
        const how = { ...(this.format.diffText && like ? { like, diff: this.format.diffText } : {}), ...(this.format.splitText ? { split: true } : {}) };
        lines.push({ ...(await store.encode({ at: new Date().toISOString(), file: this.id, ...entry, ...(note ? { note } : {}) }, how)), blobs: 1 });
      }
      // 不止一行的追加每行带上它的编号和行数：只写进了一部分的整次不算（history.mjs）。
      const a = lines.length > 1 ? randomBytes(6).toString('hex') : null;
      await appendLines(join(fileDir(state, this.id), 'ops.jsonl'), a === null ? lines : lines.map((line) => ({ ...line, a, an: lines.length })), { durable });
      if (mark) this.lastMark = { hash: mark.hash, v: mark.v };
      if (advance) this.advance(entries);
    }

    advance(entries) {
      for (const entry of entries) {
        if (entry.v > this.version) this.version = entry.v;
        if (entry.v !== 1) continue; // 空记录上记的第一版
        this.logId ??= entry.b;
        this.logSince ??= entry.at;
      }
      this.ledger?.follow(entries);
    }

    // 补记没记上的外部改动和冲突；还是写不进就留着。
    async retryLog() {
      if (this.unlogged.length === 0) return;
      try {
        await this.record(this.unlogged);
        this.unlogged = [];
      } catch {
        // 留到下次
      }
    }

    // 没别的问题时的状态：还有没记上的就是 log_failed。
    logProblem() {
      if (this.version === null) return { code: 'log_failed', message: '版本记录读不了，改动记不下来' };
      return this.unlogged.length > 0 ? { code: 'log_failed', message: `有 ${this.unlogged.length} 条别处的改动或冲突还没记进版本记录` } : null;
    }

    setProblem(problem) {
      if (isDeepStrictEqual(problem, this.problem)) return;
      this.problem = problem;
      this.emit({ type: 'status', problem });
    }

    write(writes, options) {
      checkWrites(writes, this.format);
      if (!ACTORS.has(options?.actor)) throw new BufferError('invalid', 'actor 应为 person 或 agent');
      if (options.fromPage && this.format.act) throw new BufferError('invalid', '这种文件不收 /write，人的改动走 /act');
      if (options.item !== undefined && options.item !== null && (typeof options.item !== 'string' || !options.item || options.item.length > 200)) throw new BufferError('invalid', 'item 应为 1～200 个字符的字符串');
      const { writeId } = options;
      const stack = this.stackOf(options);
      const apply = () => this.apply(writes, { ...options, stack });
      const queued = () => (options.checkDisk ? this.settled(apply) : this.enqueue(apply));
      if (writeId === undefined || writeId === null) return queued();
      if (typeof writeId !== 'string' || !writeId || writeId.length > 128) throw new BufferError('invalid', 'writeId 应为 1～128 个字符的字符串');
      return this.once(writeId, queued);
    }

    // 重放（回执丢了，视图把同一批再发一次）：交回原来的结果，不再执行。还在执行的也等同一个结果。
    // 只记成功的：被拒的批没有生效，重放时照常再核对一次。
    once(writeId, queued) {
      const kept = this.receipts.get(writeId);
      if (kept) return kept.stripped ? this.enqueue(() => this.rebuild(kept)) : kept.result;
      const result = queued();
      this.keepReceipt(writeId, result);
      return result;
    }

    // ---- 人的一步、撤销和重做（steps.mjs，docs/module-api.md 第 24 节） ----

    // 这一批算进哪条撤销栈：只有人的算；没有账的格式带了也不理。
    stackOf({ actor, stack = null }) {
      return stack === null || actor !== 'person' || !this.format.itemsOf ? null : checkName(stack, 'stack');
    }

    steps(stack) {
      return this.ledger && !this.problemOfSteps() ? this.ledger.top(stack) : { undo: null, redo: null };
    }

    // 现在不收人的动作的原因，没有为 null。
    problemOfSteps() {
      return this.readOnly ?? this.viewOnly ?? null;
    }

    async act({ session = null, origin = null, writeId, stack, src, action, ready }) {
      if (!this.format.act) throw new BufferError('invalid', `${this.format.labels.file}不收这样的动作`);
      this.assertKnownHistory?.();
      if (typeof session !== 'string' || session === '') throw new BufferError('invalid', 'session 应为视图所在的会话编号');
      if (typeof writeId !== 'string' || !writeId || writeId.length > 128) throw new BufferError('invalid', 'writeId 应为 1～128 个字符的字符串');
      checkName(stack, 'stack');
      if (origin !== null) checkName(origin, 'origin');
      const request = { session, origin, writeId, stack, src };
      const again = this.receipts.has(writeId);
      const receipt = await this.once(writeId, async () => {
        const seen = this.writeIds.has(writeId);
        if (!seen) this.checkBase(src);
        const { action: given = action, ...more } = (seen ? null : await ready?.(action)) ?? {};
        return this.enqueue(async () => Object.assign(await this.step(given, request), { steps: this.steps(stack) }, more));
      });
      return again ? { ...receipt, steps: this.steps(stack) } : receipt; // 重交的：回执是原来那份，栈顶说现在的
    }

    // 人照着哪张底图做的：外面换过图，这一步就不算数了。
    checkBase(src) {
      if (this.format.baseOf(this.documents) !== src) throw new BufferError('stale', `${this.format.labels.base ?? '图'}在外面换过，这一步没做`, { current: this.version });
    }

    // 在队里做一个动作。次序：先认写入编号，再比底图，再照这一刻的文档算。没成为一步的（什么都没变、一项都没退成）回执带 idle。
    async step(action, { src, ...request }) {
      const { writeId } = request;
      const known = this.writeIds.get(writeId);
      const receipt = known ? this.replayWrite(known, []) : await this.perform(action, src, request);
      return this.writeIds.get(writeId)?.idle ? Object.assign(receipt, { idle: true }) : receipt;
    }

    async perform(action, src, request) {
      await this.admissible?.();
      this.checkBase(src);
      if (action.do === 'undo' || action.do === 'redo') return this.turnBack(action.do === 'redo', request);
      return this.applyStep(this.format.act(action, this.persisted(this.documents)), request);
    }

    // 算好的几份（路径 → 新的样子，null 是去掉）照人的写入走一遍：同样的校验、规整、记录。
    applyStep(next, request) {
      return this.apply([...next].map(([path, data]) => (data === null ? { op: 'delete', path } : { op: 'set', path, data })), { actor: 'person', ...request });
    }

    // 退（重做）最上面一步。退得动的几项记成一批；一项都退不动的单记一行，栈照样往前走，不然就卡在那里了。
    async turnBack(redo, request) {
      const { stack } = request;
      const store = blobStore(state, this.id);
      const { step, next, skipped } = await this.ledger.back(stack, redo, this.persisted(this.documents), (value) => store.resolve(value));
      const undone = { ...(step ? { of: step.b } : {}), say: step?.say ?? null, skipped };
      if (next.size > 0) {
        try {
          const before = this.version;
          const receipt = await this.applyStep(next, { ...request, undoes: step.b, redo });
          if (this.version !== before) return Object.assign(receipt, { undone: { done: true, ...undone } });
        } catch (error) {
          if (!NOT_FIT.has(error.code)) throw error; // 一时记不下来的照旧报错，栈不动，再按一次还在
          undone.skipped = this.ledger.none(step, error.code === 'missing_pieces' ? `用到的${this.format.labels.base ?? '图'}不在了，或者坏了` : error.message, skipped).skipped;
        }
      }
      return Object.assign(await this.passStep(redo, step, request), { undone: { done: false, ...undone } });
    }

    // 没退成的一行。没有可退的也记：同一次按键断线重交时，认得出已经答过了，不会退掉后来的一步。
    async passStep(redo, step, { session, stack, writeId }) {
      const line = { type: PASSED, actor: 'person', session, stack, of: step?.b ?? null, redo, writeId, version: this.version };
      const lines = [...this.unlogged, line];
      try {
        await this.record(lines, { advance: false });
      } catch (error) {
        throw new BufferError('log_failed', `版本记录写不进去，没有撤销：${reasonOf(error, '版本记录写不进去')}`);
      }
      this.unlogged = [];
      this.advance(lines);
      this.noteWrite(writeId, [], this.version);
      if (this.problem?.code === 'log_failed') this.setProblem(null);
      return { epoch: this.epoch, seq: this.seq, documents: {}, hashes: {}, named: [], version: this.version };
    }

    keepReceipt(writeId, result) {
      const held = { result, bytes: 0 };
      this.receipts.set(writeId, held);
      if (this.receipts.size > KEEP_RECEIPTS) this.dropReceipt(this.receipts.keys().next().value);
      result.then((value) => {
        if (this.receipts.get(writeId) !== held) return; // 已经挤出去了
        held.value = value;
        held.bytes = weigh(value.documents);
        this.receiptBytes += held.bytes;
        this.trimReceipts();
      }, () => this.receipts.get(writeId) === held && this.dropReceipt(writeId));
    }

    dropReceipt(writeId) {
      this.receiptBytes -= this.receipts.get(writeId).bytes;
      this.receipts.delete(writeId);
    }

    // 超过字节上限时从最旧的回执起丢文档。只丢这一批在版本里改了的：它们读得回来（rebuild）；
    // 哈希、序号、版本号照留，编号照认（视图靠「同一纪元里写进去过的编号一定认得」判断有没有写进去）。
    trimReceipts() {
      for (const held of this.receipts.values()) {
        if (this.receiptBytes <= keepReceiptBytes) return;
        const paths = held.value && !held.stripped ? rebuildable.get(held.value) : undefined;
        if (!paths?.length) continue;
        const documents = { ...held.value.documents };
        for (const path of paths) documents[path] = null; // 占着位置：重交时交回的键和顺序与原来一样
        this.receiptBytes -= held.bytes;
        held.bytes = weigh(documents);
        this.receiptBytes += held.bytes;
        held.value = { ...held.value, documents }; // 换一个对象：第一次交出去的回执不动
        held.stripped = paths;
        delete held.result;
      }
    }

    // 重交一个丢过文档的回执：现在的文档还是那一份就直接用，不然从版本记录读当时的版本；哈希对不上的不交。
    async rebuild({ value, stripped }) {
      const documents = { ...value.documents };
      let history;
      for (const path of stripped) {
        let data = this.documents.get(path) ?? null;
        if (documentHash(data) !== value.hashes[path]) {
          try {
            history ??= await readHistory(state, this.id, this.format);
            data = await documentAt(state, this.id, value.version, path, history);
          } catch (error) {
            const code = error.code === 'bad_file' ? 'bad_file' : 'unavailable';
            throw new BufferError(code, `这批已经写进去了（版本 ${value.version}），但现在读不回来：${reasonOf(error, '写进去了读不回来')}`);
          }
          if (documentHash(data) !== value.hashes[path]) throw new BufferError('bad_file', `这批已经写进去了（版本 ${value.version}），但版本记录读出来的 ${path} 和当时的对不上`);
        }
        documents[path] = data;
      }
      return { ...value, documents };
    }

    // 以磁盘为准：先读一次文件，和上次已知的不一样就先按外部改动合并（监听可能还没到，或者丢了）。
    // 文件读不了（不在了、坏了、路径核对不过）就以对应的问题码失败。
    async syncDisk() {
      let read;
      try {
        read = await this.readDisk();
      } catch (error) {
        this.setProblem(problemOf(error, 'read_failed'));
      }
      if (read !== undefined) {
        // 按段读的等够了还在写：不拿旧内容收这一批，照实说。
        const stillWriting = () => new BufferError('unavailable', '外面正在写这份文件，什么也没写');
        if (!this.trusted(read)) {
          if (this.format.ranged && this.late) throw stillWriting();
          return this.hold(read.after);
        }
        this.seenKey = read.key;
        const answer = await this.reconcile(read.text);
        if (this.format.ranged && answer === LATER) {
          if (this.late) throw stillWriting();
          return LATER;
        }
      }
      const problem = this.problem;
      const failed = { missing: 'not_found', bad_file: 'bad_file', outside_workspace: 'outside_workspace', read_failed: 'unavailable' }[problem?.code];
      if (failed) throw new BufferError(failed, `文件现在读不了，什么也没写：${problem.message}`);
    }

    /**
     * `checkDisk`：先以磁盘为准合并外部改动再核对 ifMatch（agent 的写）。
     * `item`：这批写入属于哪个条目（批注存储判定，comments.mjs 的 agentWrite），`inferred`：归属是推断的。只认 agent 的写；
     * 记在这一批每一行上（版本记录据此在列表里标出条目，itemVersions 据此知道条目开始了没有、最后一个版本是哪个）。人的写没有 item，回执不变。
     */
    // 同一操作编号的重交：内容一样回答原来的结果（什么都不写），不一样报 operation_reused。
    replay(prior, request) {
      if (prior.request !== request) throw reusedOperation(prior);
      return { epoch: this.epoch, seq: this.seq, documents: {}, hashes: prior.hashes, version: prior.version, record: prior, replayed: true };
    }

    /**
     * `operation`：{ id, request（内容指纹）, notice?, proposal?, thread?, proposalSession?, inputs? }，记进这一批，凭 id 能查回；`check({ version, history })`：依据的判断，不成立时抛错；
     * `guard`：按 agent 写入的规则核对软锁和规整（采纳方案的提交：记为人，内容是助手写的）；
     * `stack`：算进人的哪条撤销栈，`undoes`、`redo`：这一批是把哪一批倒过来（steps.mjs）。没有账的格式不记。
     */
    async apply(writes, { actor, session = null, origin = null, restoredFrom = null, checkDisk = false, item = null, inferred = false, operation = null, check = null, guard = false, writeId = null, stack = null, undoes = null, redo = false }) {
      if (writeId !== null) {
        if (this.version === null) await this.ensureHistory().catch(() => {}); // 读不了就认不出，下面照常因记不下来而拒绝
        const known = this.writeIds.get(writeId);
        if (known) return this.replayWrite(known, writes);
      }
      if (operation) {
        await this.requireHistory();
        const prior = this.operations.get(operation.id);
        if (prior) return this.replay(prior, operation.request);
      }
      if (checkDisk && await this.syncDisk() === LATER) return LATER;
      if (check) {
        await this.requireCurrentLog('什么都没写');
        await check({ version: this.version, log: this.logId, history: () => readHistory(state, this.id, this.format) });
      }
      const strict = actor === 'agent' || restoredFrom !== null || guard;
      // 软锁：对一个现在锁着的元素，一批里写了不止一条（比如先解锁再改）不支持，要分两次调用。先于逐条核对 ifMatch：
      // 后一条的 ifMatch 是前一条写完之后的哈希，助手拿不到，不先说就只会撞上 conflict，看不出该分两次。
      if ((actor === 'agent' || guard) && restoredFrom === null && this.format.isLocked) {
        const tally = new Map();
        for (const write of writes) tally.set(write.path, (tally.get(write.path) ?? 0) + 1);
        const many = [...tally].filter(([path, count]) => count > 1 && this.format.isLocked(path, this.documents.get(path)));
        if (many.length > 0) {
          const ids = many.map(([path]) => this.format.entityId(path) ?? path);
          throw new BufferError('locked', `${this.format.labels.entity} ${ids.join('、')} 现在是锁着的，而这一批对它写了不止一条（比如先解锁再改）：整批没有写入。解锁和修改要分成两次调用，同一批里不行：先单独解锁（${this.format.unlockHint ?? '只改 locked'}），下一次再改。`, { ids });
        }
      }
      // 先在副本上按顺序做完整批并核对 ifMatch，有一条不符就整批拒绝，内存不动。
      const next = new Map();
      const current = (path) => (next.has(path) ? next.get(path) : (this.documents.get(path) ?? null));
      const conflicts = [];
      const missing = [];
      const entries = [];
      const spans = new Map(); // 写的一方说的确切换了哪几处（spans.mjs）
      let invalid = null; // 第一条不合法的写入（太大、OA 不收）：先不抛，让下面的锁检查排在它前面
      const refused = new Set(); // 不合法的写入的路径
      for (const write of writes) {
        const before = current(write.path), blank = this.format.blankOf?.(write.path); // 有空的那份的：没有这份时照空的合并，写完一项不剩就是去掉。记下的、比 ifMatch 的照旧是「没有」
        // 出现过不合法的写入之后不再核对 ifMatch：和以前一样，不合法先于后面的冲突报出。
        if (invalid === null && write.ifMatch !== undefined && documentHash(before) !== write.ifMatch) conflicts.push({ path: write.path, expected: write.ifMatch, actual: documentHash(before) });
        // 不带 ifMatch 的 update（人的写按字段合并）改的文档已经不在（别人删了）：整批以 missing_document 拒绝，
        // 不把补丁当成新文档写进去（OA 契约：update 不存在的文档回答 not_found，编辑器据此认作被删了）。
        else if (invalid === null && write.op === 'update' && write.ifMatch === undefined && before === null && blank === undefined) missing.push({ path: write.path });
        // 有一条不符整批就按 conflict 拒绝：之后只核对 ifMatch，不再把补丁套到可能已经不在的文档上（那样会报成 invalid）。
        if (conflicts.length > 0 || missing.length > 0) continue;
        const whole = applied(write, before ?? blank ?? null);
        const after = blank !== undefined && isDeepStrictEqual(whole, blank) ? null : whole;
        const { documentBytes } = this.format.limits;
        const unfit = after === null ? undefined : (Buffer.byteLength(JSON.stringify(after)) > documentBytes ? `${write.path}：这一处超过 ${documentBytes} 字节` : this.format.validate(write.path, after, before));
        const reason = unfit ?? (guard ? this.format.refusesProposal?.(write.path, this.documents.get(write.path) ?? null, after) : undefined);
        if (reason !== undefined) {
          invalid ??= reason;
          refused.add(write.path);
        }
        next.set(write.path, after);
        const entry = { actor, session, op: after === null ? 'delete' : write.op, path: write.path, id: this.format.entityId(write.path), before, after };
        entries.push(entry);
        if (write.s !== undefined) spans.set(entry, write.s);
      }
      if (conflicts.length > 0) throw new BufferError('conflict', `有 ${conflicts.length} 处已经变了，整批没有写入`, { paths: conflicts });
      if (missing.length > 0) throw new BufferError('missing_document', `要改的那几处已经不在了：${missing.map(({ path }) => path).join('、')}，整批没有写入`, { paths: missing });
      // 软锁：直接写到锁着的元素、又不是纯粹的加锁解锁，先于内容校验和规整的 invalid 报 locked。
      if (strict) this.checkDirectLocks(next, refused, writes);
      if (invalid !== null) throw new BufferError('invalid', invalid);
      const intended = new Map(next); // 写的一方给的（合并、规整之前）
      // 助手新建的贴纸（含采纳面板的）记上贴着谁；恢复是照旧版本摆回去，人放的页面自己记。
      const place = (actor === 'agent' || guard) && restoredFrom === null;
      this.settle(next, entries, { actor, session, merge: actor === 'person' && restoredFrom === null, strict, place });
      // 对着真正记下的前后再认一遍，对不上（规整、合并动过）就不记：没有它，用的时候现比两份文字。
      for (const [entry, s] of spans) {
        const pair = this.format.wordsChanged?.(entry.path, entry.before, entry.after);
        if (pair && fits(...pair, s)) entry.s = s;
      }
      // 软锁：助手的写入、恢复、采纳方案的提交不能改、换、删当前锁着的元素（只加锁、解锁的除外）；人的写入不受限。放在规整之后，连带被改的也算。
      if (strict) this.checkLocks(next, writes);
      if (this.format.derived) {
        await this.admit(next);
        entries.push(...this.recastLines(next, { actor, session }));
      }
      // 归属的批每一行带 item（推断的另带 inferred）和同一个 at：版本记录据此知道这个版本属于哪个条目、什么时候。
      const at = new Date().toISOString();
      const attribution = (actor === 'agent' || operation?.proposal) && item ? { item, ...(inferred ? { inferred: true } : {}) } : null;
      if (attribution) for (const entry of entries) Object.assign(entry, attribution, { at });
      if (operation) for (const entry of entries) entry.at = at;
      // 超过上限时只拒绝增加元素的批：已经超限（外部合并造成）时，只删、只改的批照收，好分批删回上限以内。
      const { file: fileLabel, entity } = this.format.labels;
      const limit = this.format.limits.entities;
      const count = this.format.countEntities(this.documents);
      let elements = count;
      for (const [path, data] of next) if (this.format.entityId(path) !== null) elements += (data !== null) - this.documents.has(path);
      if (elements > limit && elements > count) throw new BufferError('too_many_elements', `${fileLabel}最多 ${limit} 个${entity}，这批写完会有 ${elements} 个，整批没有写入`);
      // 先补记还没记上的外部改动，再记这一批；写不进（或版本记录读不了）就整批失败，没记上的继续留着。
      // 改了进文件的文档才是一个版本，版本号和提交边界记在这批每一行上。
      // 按整批的前后看：一批里改了又改回的不算版本，不让别人的依据失效。
      const versioned = [...next].some(([path, data]) => this.format.isPersisted(path) && !isDeepStrictEqual(this.documents.get(path) ?? null, data));
      let lines = entries;
      let recorded = []; // 这次追加进 ops.jsonl 的行
      let submitted = null; // 带操作编号时记下的回执
      // 内容没变的批（点名了进文件的文档）编号也要记：不记的话，重启后同一编号再来会重新执行，把别人之后改的盖回去。
      const idle = writeId !== null && !versioned && entries.some((entry) => this.format.isPersisted(entry.path));
      try {
        await this.ensureHistory();
        lines = versioned ? this.stamp(entries, restoredFrom ? { restoredFrom } : {}) : entries;
        let note = [];
        if (operation) {
          const { id: operationId, request, ...facts } = operation;
          const given = { operation: operationId, request, hashes: Object.fromEntries([...next].map(([path, data]) => [path, documentHash(data)])), ...facts };
          // 编号记在这一批的第一行上，和这一批一起算记完整；没有产生版本的单记一行。
          if (versioned) lines = [{ ...lines[0], ...given }, ...lines.slice(1)];
          else note = [{ type: OPERATION, at, actor, session, ...attribution, ...given, version: Math.max(this.version, ...this.unlogged.map((entry) => entry.v ?? 0)) }];
          submitted = receiptOf(versioned ? lines[0] : note[0], versioned ? lines : [], this.format);
        }
        if (writeId !== null && versioned) lines = [{ ...lines[0], writeId }, ...lines.slice(1)];
        // 这几行没有 v（不成版本，版本记录读的时候跳过），第一行多带编号、那时的版本号、这一批点名写的路径。
        else if (idle) lines = [{ ...lines[0], writeId, unversioned: Math.max(this.version, ...this.unlogged.map((entry) => entry.v ?? 0)), named: writtenBy(0, entries).named }, ...lines.slice(1)];
        if (stack !== null && versioned && this.ledger) lines = [{ ...lines[0], stack, ...(undoes === null ? {} : { undoes, ...(redo ? { redo } : {}) }) }, ...lines.slice(1)];
        recorded = [...this.unlogged, ...lines, ...note];
        await this.record(recorded, { advance: false });
        this.unlogged = [];
      } catch (error) {
        throw new BufferError('log_failed', `版本记录写不进去，整批没有写入：${reasonOf(error, '版本记录写不进去')}`);
      }
      this.advance(recorded);
      if (submitted) this.operations.set(submitted.operation, submitted);
      if (writeId !== null && versioned) this.noteWrite(writeId, lines);
      else if (idle) this.noteWrite(writeId, lines, lines[0].unversioned);
      if (this.problem?.code === 'log_failed') this.setProblem(null);
      // 只有真正产生了版本的归属写入才算这个条目的：没有实质改动的写入（原值 update）不产生版本，不算开始处理，也不动它的最后一个版本。
      if (attribution && versioned) this.noteItem(item, lines[0].v, lines[0].at);
      const documents = {};
      const hashes = {};
      const adjusted = {}; // 写的一方不知道的：规整一并改的、这一批没写到的文档
      const changed = [];
      for (const [path, data] of next) {
        const own = entries.filter((entry) => entry.path === path);
        changed.push({ path, before: this.documents.get(path) ?? null, after: data, ...(own.length === 1 && own[0].s ? { s: own[0].s, actor } : {}) });
        if (data === null) this.documents.delete(path);
        else this.documents.set(path, data);
        this.dirty.add(path);
        documents[path] = data;
        hashes[path] = documentHash(data);
        if (!intended.has(path)) adjusted[path] = data;
      }
      if (next.size > 0) {
        // 写的那一页按 origin 认出自己的 change、不处理，它写的文档（合并、规整后的值）靠回执跟上；这一批没写到的另推一条不带 origin 的。
        const extra = origin !== null && Object.keys(adjusted).length > 0;
        const own = extra ? Object.fromEntries([...intended.keys()].map((path) => [path, documents[path]])) : documents;
        this.emit({ type: 'change', actor, session, origin, changes: own, hashes: Object.fromEntries(Object.keys(own).map((path) => [path, hashes[path]])), version: this.version });
        if (extra) this.emit({ type: 'change', actor, session, origin: null, changes: adjusted, hashes: Object.fromEntries(Object.keys(adjusted).map((path) => [path, hashes[path]])), version: this.version });
        this.scheduleWrite();
        this.committed(changed, versioned ? this.version : null, { actor, session });
      }
      if (versioned) await this.checkpointIfDue();
      const receipt = { epoch: this.epoch, seq: this.seq, documents, hashes, named: [...intended.keys()], version: this.version, ...(submitted ? { record: submitted } : {}) };
      if (versioned) {
        rebuildable.set(receipt, [...next].filter(([path, data]) => data !== null && this.format.isPersisted(path)
          && entries.some((entry) => entry.path === path && !isDeepStrictEqual(entry.before, entry.after))).map(([path]) => path));
      }
      return receipt;
    }

    /**
     * 软锁（docs/design.md 的「锁」）：这批写完（`next`：路径 → 写后的值）会不会改到现在锁着的文档。按这一批开始时的现状（this.documents）判断：
     * 锁着的文档写后值和现在一样、或只有锁的标记不同（纯粹的加锁、解锁）可以，别的（改字段、换内容、删除）都算。算上规整连带改的（如连着被删元素的箭头）。
     * 有就整批以 locked 拒绝，说明是哪些、怎么解锁。格式适配器没有 isLocked 的没有锁。
     */
    checkLocks(next, writes) {
      const { format } = this;
      if (!format.isLocked) return;
      const hits = [];
      for (const [path, data] of next) {
        const now = this.documents.get(path) ?? null;
        if (now === null || !format.isLocked(path, now) || isDeepStrictEqual(now, data)) continue;
        if (data !== null && isDeepStrictEqual(format.withoutLock(now), format.withoutLock(data))) continue;
        // 跟着宿主走的不算。这一批写到的锁着的文档已经由 checkDirectLocks 不带跟随核过。
        if (data !== null && format.followsOnly?.(now, data)) continue;
        hits.push({ path, unlocked: data !== null && !format.isLocked(path, data) });
      }
      this.refuseLocked(hits, writes);
    }

    /**
     * 直接写到锁着的元素的检查，在内容校验（invalid）和规整之前做：`next` 是这批写完、还没规整的样子，`refused` 是内容不合法的路径（不可能是纯加锁解锁，算改动）。
     * 其余的先照格式的规整算出写后的样子再比（set 少写的默认字段、箭头端点被同批删掉而丢掉，都在规整里体现），只差 locked 才算纯粹的加锁、解锁。
     */
    checkDirectLocks(next, refused, writes) {
      const { format } = this;
      if (!format.isLocked) return;
      const direct = [...next].filter(([path]) => format.isLocked(path, this.documents.get(path) ?? null));
      if (direct.length === 0) return;
      const after = new Map(this.documents);
      for (const [path, data] of next) if (!refused.has(path)) data === null ? after.delete(path) : after.set(path, data);
      // 不带贴纸跟随：看的是这一批自己写的（解锁和挪宿主写在一批里，挪是跟着走的，不算写的）。
      const settled = format.normalize(after, [...next.keys()].filter((path) => !refused.has(path)), this.documents, { follow: false });
      const hits = [];
      for (const [path, data] of direct) {
        const now = this.documents.get(path);
        const value = data === null || refused.has(path) ? undefined : (settled.has(path) ? settled.get(path) : data);
        if (value !== undefined && value !== null && isDeepStrictEqual(format.withoutLock(now), format.withoutLock(value))) continue;
        hits.push({ path, unlocked: value !== undefined && value !== null && !format.isLocked(path, value) });
      }
      this.refuseLocked(hits, writes);
    }

    // 整批以 locked 拒绝：说明是哪些元素、怎么解锁。`hits`：[{ path, unlocked（这一批里把它解锁了）}]，没有就什么也不做。
    refuseLocked(hits, writes) {
      if (hits.length === 0) return;
      const { format } = this;
      const { entity } = format.labels;
      const id = (path) => format.entityId(path) ?? path;
      const parts = [`${entity} ${hits.map(({ path }) => id(path)).join('、')} 现在是锁着的（locked: true），这批会改动、替换或删除它，整批没有写入。要改先解锁：${format.unlockHint ?? '先单独解锁'}。`];
      const split = hits.filter(({ unlocked }) => unlocked).map(({ path }) => id(path));
      if (split.length > 0) parts.push(`${split.join('、')} 在这一批里既解锁又改了别的：解锁和修改要分成两次调用，先单独解锁（只改 locked），下一次再改，同一批里不行。`);
      const indirect = hits.filter(({ path }) => !writes.some((write) => write.path === path)).map(({ path }) => id(path));
      if (indirect.length > 0) parts.push(`${indirect.join('、')} 不是这批直接写的，是别的${entity}被改或删之后要连带改它（如连着被删${entity}的箭头）。`);
      throw new BufferError('locked', parts.join(''), { ids: hits.map(({ path }) => id(path)) });
    }

    // 恢复前预演（不改任何状态）：现在的文档套上这些写入（set / delete），按格式规整之后的样子。回答 { after（全部文档）, changes（规整一并改的）, touched }。
    simulate(writes) {
      const after = new Map(this.documents);
      const touched = writes.map((write) => write.path);
      for (const write of writes) write.op === 'set' ? after.set(write.path, write.data) : after.delete(write.path);
      const changes = this.format.normalize(after, touched, this.documents);
      for (const [path, data] of changes) data === null ? after.delete(path) : after.set(path, data);
      return { after, changes, touched };
    }

    // 预演里连带改到的、要保持现状的文档：现在锁着的，和 `kept` 里已经决定跳过的（不是这些写入写到的）。
    cascadedKept(writes, kept) {
      const { changes, touched } = this.simulate(writes);
      const followed = (path) => changes.get(path) !== null && this.format.followsOnly?.(this.documents.get(path), changes.get(path));
      return [...changes.keys()].filter((path) => !touched.includes(path) && !followed(path) && (kept.has(path) || this.format.isLocked(path, this.documents.get(path))));
    }

    // 预演里写进来的 set 在规整时被丢掉的（如箭头连着的元素不在）。
    droppedWrites(writes) {
      const { changes } = this.simulate(writes);
      return writes.filter((write) => write.op === 'set' && changes.get(write.path) === null);
    }

    /**
     * 一批写算完之后（`next`：路径 → 写后的值），人的写先和模块现在的合并（`merge`），再按格式规整：让内存和写出的文件一致（如删掉端点不在的箭头、补上 OA 的默认字段），
     * 一并改的文档并进 `next`，记录行跟着改（最后一行的 after 换成最终值；这批没写到的补一行，标 normalized），记在这一批的身份下。
     * `strict`（agent 的写、恢复）：写进来的文档会被规整删掉时整批拒绝。
     */
    settle(next, entries, { actor, session, merge = false, strict = false, place = false }) {
      const after = new Map(this.documents);
      for (const [path, data] of next) data === null ? after.delete(path) : after.set(path, data);
      // 人（视图）的写不带 ifMatch，和模块现在的合并（board/meta 的 order：别人刚加的元素留在原来的位置），见格式适配器的 mergeIncoming。
      if (merge) {
        for (const [path, data] of next) {
          if (data === null) continue;
          const merged = this.format.mergeIncoming(path, this.documents.get(path) ?? null, data, (other) => after.has(other));
          if (merged !== data) {
            next.set(path, merged);
            after.set(path, merged);
          }
        }
      }
      for (const [path, data] of this.format.normalize(after, [...next.keys()], this.documents, { place })) {
        // 写的一方明确写进来的文档会在写文件时被丢掉（如箭头连着的元素不在）：agent 的写和恢复整批拒绝，让它知道；
        // 人的写照规整删掉（编辑器本来就不显示这样的箭头），推给视图。
        if (strict && data === null && next.has(path) && next.get(path) !== null) {
          throw new BufferError('invalid', `${path}：写进文件时会被丢掉（如箭头连着的元素不在），整批没有写入`);
        }
        next.set(path, data);
        if (data === null) after.delete(path);
        else after.set(path, data);
      }
      for (const [path, data] of next) {
        const last = entries.findLast((entry) => entry.path === path);
        if (last) last.after = data;
        else {
          const before = this.documents.get(path) ?? null;
          if (isDeepStrictEqual(before, data)) next.delete(path);
          else entries.push({ actor, session, op: data === null ? 'delete' : 'set', path, id: this.format.entityId(path), before, after: data, normalized: true });
        }
      }
    }

    // 没写回的现在就写一次，等它办完。
    async flush() {
      this.flushing += 1;
      try {
        // 推迟的那一次办的就是这件事，不另做一遍。到了上限时不用等，它可能已经排进队、不在 resumption 上了：直接再写回一次。
        const write = () => this.writeBack();
        await this.patiently(write, (expired) => (expired ? LATER : this.resumption ?? this.enqueue(write)));
      } finally {
        this.flushing -= 1;
      }
    }

    scheduleWrite() {
      clearTimeout(this.writeTimer);
      this.writeTimer = setTimeout(() => {
        this.writeTimer = null;
        this.enqueue(() => this.writeBack());
      }, writeDelayMs);
    }

    async writeBack() {
      clearTimeout(this.writeTimer);
      this.writeTimer = null;
      if (this.dirty.size === 0 || this.problem?.code === 'bad_file' || this.problem?.code === 'missing') return;
      // 文件刚被别人动过、还没静下来：先不写，认下它、合并之后再写。
      if (await this.unsettled()) return this.putOff();
      // 超过 OA 的元素上限时，生成文件会截掉多出来的元素：不写，留着改动等删掉一些（外部合并可能让两边合起来超限）。
      const elements = this.format.countEntities(this.documents);
      const limit = this.format.limits.entities;
      if (elements > limit) return this.setProblem({ code: 'too_many_elements', message: `有 ${elements} 个${this.format.labels.entity}，超过上限 ${limit}，先不写进文件` });
      // 要写出去的内容自己先读得回来才写：外部改动合进来两边合起来可能超过上限，盖掉原文件之后才发现就打不开了。
      // 不写，改动留在内存里，删短之后照常写回。照样核对一眼磁盘：这期间外部的改动要认得出。
      let text;
      let readable;
      try {
        text = this.format.serialize(this.documents, this.context);
      } catch (error) {
        return this.setProblem(problemOf(error, 'write_failed'));
      }
      try {
        readable = this.format.parse(text);
      } catch (error) {
        // 这句原样给人看（外壳栏、换文件前的确认）。
        const reason = this.unwritableReason();
        this.setProblem({ code: 'unwritable', message: reason ? `${reason}，暂时没写进文件；删短就会自己写进去` : `写出去的内容读不回来，暂时没写进文件（${error.message}）` });
        return this.verifyDisk();
      }
      // 写回途中进来的改动落进新的 dirty，不会被这次写回清掉；改名成功（或放弃）之前 writing 为真，快照不报已保存。
      const pending = this.dirty;
      this.dirty = new Set();
      this.writing = true;
      const temp = tempPathOf(this.absolute);
      let written;
      let announced = false; // 这次的「打算写」记上了
      try {
        await confine(this.meta);
        await writeFile(temp, text);
        await keepMode(this.absolute, temp);
        const staged = await stat(temp, { bigint: true });
        written = statKey(staged); // 改名不改 inode 和修改时间
        announced = await this.recordIntent(text, staged); // 在下面那一眼之前记，核对到改名之间不插别的
        // 改名前再看一眼（路径照样核对）：外部先改了就不覆盖，先合并（合并完还有没写回的改动会再排一次写回）。
        // 磁盘上同一个文件可能有两份登记、两份缓冲（会话的根一个套着一个，或同一个目录的两种用法），对彼此都是外部：
        // 这一眼到改名按磁盘上的路径排队，后存的看得到先存的。
        const changed = await inLine(this.absolute, async () => {
          const read = await this.readDisk();
          const trusted = this.trusted(read);
          if (read.text === null || !trusted || sha256(read.text) !== this.diskHash) return { ...read, trusted };
          this.seenKey = read.key;
          await rename(temp, this.absolute);
          return null;
        });
        if (changed) {
          await rm(temp, { force: true }).catch(() => {}); // 清理失败不能挡住后面的恢复和合并
          for (const path of pending) this.dirty.add(path);
          if (announced) await this.cancelIntent();
          if (!changed.trusted) return this.hold(changed.after); // 刚被动过、还没静过：这时合并可能合进半截，先等
          this.seenKey = changed.key;
          return this.reconcile(changed.text);
        }
      } catch (error) {
        await rm(temp, { force: true }).catch(() => {}); // 清理失败不能盖掉原来的写回错误，也不能跳过下面的恢复和上报
        for (const path of pending) this.dirty.add(path);
        this.setProblem(problemOf(error, 'write_failed'));
        if (announced) await this.cancelIntent();
        return;
      } finally {
        this.writing = false;
      }
      this.diskHash = sha256(text);
      this.seenKey = written;
      this.calm(); // 要保的已经落盘
      this.base = readable.documents;
      this.synced = null;
      this.noteSynced(); // 先记下，下面补记时标记就跟着走
      await this.retryLog();
      this.setProblem(this.logProblem());
      await this.markIfSynced(); // 改名成功之后才记
      this.emit({ type: 'saved', hash: this.diskHash });
      await writeMeta(state, { ...this.meta, hash: this.diskHash });
    }

    // 哪个文档让内容写不出去（说给人看）。
    unwritableReason() {
      for (const [path, data] of this.documents) {
        const reason = this.format.isPersisted(path) ? this.format.validate(path, data) : undefined;
        if (reason !== undefined) return reason;
      }
      return this.format.unwritable;
    }

    /** 文件现在的内容（null：不在了）和内存合并。`load`：载入时的合并，外部的那一批行上带 load: true（载入版本）。 */
    // `overridden`：调用者已经判定按文件取的冲突（恢复时底取了最新版本，三方合并看不出它们两边都改过）。
    // `unwritten`：恢复时底取了打算写的那一版而拿不准它写没写成，{ paths: 两个候选不一样的路径, base: 没写成的那一版, mine: 内存的 }。
    async reconcile(text, { load = false, overridden = [], unwritten = null } = {}) {
      if (text === null) return this.setProblem({ code: 'missing', message: '文件不在了，先不写进文件' });
      const hash = sha256(text);
      if (hash === this.diskHash) {
        // 自己写的，或文件回到了上次已知的样子。
        if (this.problem !== null) {
          await this.retryLog();
          // unwritable 是内存里的内容的事，和文件没变无关：在这里清掉，下一次写回又报一遍。
          if (this.problem.code === 'unwritable') return;
          this.setProblem(this.logProblem());
          if (this.dirty.size > 0) this.scheduleWrite();
        }
        return;
      }
      let parsed;
      try {
        parsed = this.format.parse(text);
      } catch (error) {
        return this.setProblem({ code: error.code ?? 'bad_file', message: error.message, ...(error.tooLarge ? { tooLarge: error.tooLarge } : {}) });
      }
      const theirs = parsed.documents;
      const changes = {};
      const hashes = {};
      const entries = [];
      const conflicts = [...overridden];
      for (const path of new Set([...this.documents.keys(), ...theirs.keys(), ...this.base.keys()])) {
        const external = theirs.get(path) ?? null;
        if (isDeepStrictEqual(external, this.base.get(path) ?? null)) continue; // 外部没改：留内存的
        const mine = this.documents.get(path) ?? null;
        let next = external;
        if (this.dirty.delete(path) && !isDeepStrictEqual(mine, external)) {
          const merged = this.format.merge(path, this.base.get(path) ?? null, mine, external);
          if (merged) {
            next = merged.value;
            if (!isDeepStrictEqual(next, external)) this.dirty.add(path); // 合进了内存加的（如元素顺序），文件里还没有
          }
          if (!merged || merged.conflict) conflicts.push({ path, id: this.format.entityId(path), mine, theirs: external });
        }
        if (isDeepStrictEqual(mine, next)) continue;
        if (next === null) this.documents.delete(path);
        else this.documents.set(path, next);
        changes[path] = next;
        hashes[path] = documentHash(next);
        entries.push({ at: new Date().toISOString(), actor: 'external', session: null, op: next === null ? 'delete' : 'set', path, id: this.format.entityId(path), before: mine, after: next });
      }
      // 两边合起来也要和写出的文件一致（如内存里新加的箭头连着外部删掉的元素）：规整出来的一并算进这次合并。
      for (const [path, data] of this.format.normalize(this.documents, [])) {
        const mine = this.documents.get(path) ?? null;
        if (data === null) this.documents.delete(path);
        else this.documents.set(path, data);
        if (isDeepStrictEqual(data, theirs.get(path) ?? null)) this.dirty.delete(path);
        else this.dirty.add(path);
        changes[path] = data;
        hashes[path] = documentHash(data);
        const at = new Date().toISOString();
        const index = entries.findIndex((entry) => entry.path === path);
        if (index >= 0) entries[index].after = data;
        else entries.push({ at, actor: 'external', session: null, op: data === null ? 'delete' : 'set', path, id: this.format.entityId(path), before: mine, after: data, normalized: true });
      }
      // 底取了打算写的那一版，那次的改动在上面的合并里算「内存没改」：同一个文档之后又改过、走了合并的，被文件盖掉也看不出来。
      // 拿没写成的那一版做底，把内存的改动再套到合并结果上：套得出变化或撞上了，就是有内存的内容没进合并结果。
      for (const path of unwritten?.paths ?? []) {
        const mine = unwritten.mine.get(path) ?? null;
        const merged = this.documents.get(path) ?? null;
        if (isDeepStrictEqual(mine, merged) || conflicts.some((conflict) => conflict.path === path)) continue;
        const again = mine && merged ? this.format.merge(path, unwritten.base.get(path) ?? null, mine, merged) : null;
        if (!again || again.conflict || !isDeepStrictEqual(again.value, merged)) conflicts.push({ path, id: this.format.entityId(path), mine, theirs: theirs.get(path) ?? null });
      }
      // 文件里改了哪些、现在是什么样（和合并出来的不一定一样）：单记一行，重启恢复时靠它算出磁盘上应该是什么。
      const onDisk = Object.fromEntries([...new Set([...this.base.keys(), ...theirs.keys()])]
        .filter((path) => this.format.isPersisted(path) && !isDeepStrictEqual(this.base.get(path) ?? null, theirs.get(path) ?? null))
        .map((path) => [path, theirs.get(path) ?? null]));
      // 外部改动的合并是一个版本（只有进文件的文档会出现在这里）。版本记录读不了时不编号，读出来后含在载入版本里。
      if (this.version !== null) entries.splice(0, entries.length, ...this.stamp(entries, load ? { load: true } : {}));
      this.base = theirs;
      this.context = parsed.context;
      this.diskHash = hash;
      // 事件要在改内存的同一段同步代码里推（快照的内容和它的序号对得上），所以带的是这次合并编好的版本号，不等记完；
      // 记不下来时快照的版本号还是原来的，拿事件里的号当依据会回 stale。
      const version = this.version === null ? null : entries.reduce((latest, entry) => Math.max(latest, entry.v ?? 0), this.version);
      if (Object.keys(changes).length > 0) this.emit({ type: 'change', actor: 'external', session: null, origin: null, changes, hashes, version });
      this.committed(entries.map(({ path, before, after }) => ({ path, before, after })), version);
      for (const conflict of conflicts) this.emit({ type: 'conflict', ...conflict });
      // 已经写进过文件的（确知磁盘是哪一版，标记记没记上都算）照认。
      for (const conflict of conflicts) this.forgetWrites((one) => one.v > (this.synced?.v ?? 0) && one.named.includes(conflict.path));
      // 外部改动已经在文件里了，内存照样跟上；记不下来的留在待记队列里，用 status 报 log_failed，之后补记成功才清除。
      const at = new Date().toISOString();
      this.unlogged.push(...entries, ...conflicts.map((conflict) => ({ at, type: 'conflict', actor: 'external', session: null, ...conflict })),
        // 没有要记的版本（外部改的和内存里没写回的一样）也要记：写回标记是另一次追加，进程停在它之前就没人知道文件变过了。
        ...(Object.keys(onDisk).length > 0 ? [{ at, type: DISK, changes: onDisk }] : []));
      await this.retryLog();
      this.setProblem(this.logProblem());
      if (entries.length > 0) await this.checkpointIfDue();
      // 合并后内存与文件一致（外部改动盖过了没写回的修改也算）：和写回一样推 saved。
      if (this.dirty.size === 0) {
        this.unbound();
        this.emit({ type: 'saved', hash });
      }
      await writeMeta(state, { ...this.meta, hash });
      if (this.dirty.size > 0) this.scheduleWrite();
      else await this.markIfSynced(); // 文件已经和内存一致：之后被还原成旧的字节时，载入不会把这批当成没写回的
    }

    checkRestoreVersion(history, version) {
      checkVersion(history, version);
    }

    /** 恢复要写回去的那几份：第 `version` 版的样子。 */
    pastDocuments(history, version) {
      return stateAt(state, this.id, version, history);
    }

    /**
     * 恢复到版本 `version`：和现在不一样的文档（给了 `paths` 就只看这些）作为一批改动写进来，记为调用者，行上带 restoredFrom。
     * 现在锁着的文档跳过（回答多一个 skippedLocked：被跳过的元素编号，没有就没有这个键）。
     * 给了 `current`（调用者看到的最新版本）而文件之后又变过，就以 conflict 拒绝。核对、算差异、写入在队里一次做完；
     * 核对前先以磁盘为准合并外部改动（syncDisk）。
     */
    restore({ version, current, paths, actor, session = null, stack = null }) {
      if (!ACTORS.has(actor)) throw new BufferError('invalid', 'actor 应为 person 或 agent');
      if (paths !== undefined && (!Array.isArray(paths) || !paths.every((path) => typeof path === 'string' && this.format.isPersisted(path)))) {
        throw new BufferError('invalid', `paths 应为 ${this.format.labels.persistedPaths} 的数组`);
      }
      return this.settled(async () => {
        if (await this.syncDisk() === LATER) return LATER;
        await this.requireHistory();
        if (current !== undefined) {
          // 还有没记上的外部改动：版本号停在旧值，agent 带哪个 current 都对不上，按 conflict 让它「带新的 current 再试」只会一直冲突。
          // 先补记一次；还记不进去就报 log_failed（和写入一样）。
          await this.requireCurrentLog('没有恢复');
          if (current !== this.version) throw new BufferError('conflict', `${this.format.labels.file}在版本 ${current} 之后又变过，现在是版本 ${this.version}，没有恢复`, { current: this.version });
        }
        const history = await readHistory(state, this.id, this.format);
        this.checkRestoreVersion(history, version);
        const target = await this.pastDocuments(history, version);
        const now = this.persisted(this.documents);
        let writes = changedPaths(now, target)
          .filter((path) => paths === undefined || paths.includes(path))
          .map((path) => (target.has(path) ? { op: 'set', path, data: target.get(path) } : { op: 'delete', path }));
        // 软锁：现在锁着的文档不恢复（含目标版本里没有、现在有且锁着的：不删），其余照常。按这一刻的现状判断。
        // 因为锁而恢复不了的也跳过，而不是让严格规整把整批判成错误。跳过的都保持现状，和锁着的一样不许被别的写入连带改掉：
        // - 恢复一个文档会连带改掉锁着的、或已经跳过的别的文档（如删掉这样的箭头现在连着的元素）：引起这个连带改动的写入也跳过；
        // - 锁着的文档保持现状，使目标版本里的某个文档恢复出来站不住（如箭头连着的元素还是现在锁着的那一份，不是盒子）：它在规整时会被丢掉，跳过。
        //   只算「不锁的话就不会被丢」的：不是锁造成的（部分恢复缺了端点等）照旧交给严格规整，以 invalid 拒绝。
        const { format } = this;
        const kept = new Set(); // 跳过的文档
        if (format.isLocked) {
          const skip = (dropped) => {
            for (const { path } of dropped) kept.add(path);
            writes = writes.filter(({ path }) => !kept.has(path));
          };
          const everything = writes;
          const alwaysDropped = new Set(this.droppedWrites(everything).map((write) => write.path));
          skip(writes.filter((write) => format.isLocked(write.path, now.get(write.path))));
          for (let round = 0; round <= everything.length; round += 1) {
            const dropped = this.droppedWrites(writes).filter((write) => !alwaysDropped.has(write.path));
            if (dropped.length > 0) {
              skip(dropped);
              continue;
            }
            if (this.cascadedKept(writes, kept).length === 0) break;
            const culprits = writes.filter((write) => this.cascadedKept([write], kept).length > 0);
            if (culprits.length === 0) break;
            skip(culprits);
          }
        }
        // 锁着的贴纸自己没写，跟着宿主回到了那一版的样子：不算跳过。
        const landed = kept.size === 0 ? null : this.simulate(writes).after;
        const skippedLocked = [...kept].filter((path) => !isDeepStrictEqual(landed.get(path) ?? null, target.get(path) ?? null)).map((path) => format.entityId(path) ?? path).sort();
        const left = skippedLocked.length > 0 ? { skippedLocked } : {};
        // 要看规整之后文件会不会真的变：跳过了锁着的之后剩下的写入，或那一版里还没跟上宿主的贴纸（规整又把它挪回现在的位置），
        // 规整后可能和现在一样；不变就什么也不写。
        // 与锁无关、本来就恢复不了的写入（规整会丢掉，如缺端点的箭头）还在时不提前返回：照旧交给严格规整，以 invalid 拒绝。
        const unchanged = writes.length > 0 && this.droppedWrites(writes).length === 0 && changedPaths(now, this.persisted(this.simulate(writes).after)).length === 0;
        if (writes.length === 0 || unchanged) return { version: null, changed: [], ...left };
        await this.apply(writes, { actor, session, restoredFrom: version, stack: this.stackOf({ actor, stack }) });
        // 写了但规整后和原来一样的（同上的贴纸）不算改了的。
        const changed = writes.map((write) => write.path).filter((path) => !isDeepStrictEqual(now.get(path) ?? null, this.documents.get(path) ?? null));
        return { version: this.version, changed, ...left };
      });
    }

    // 事件流不带快照（docs/module-api.md 第 3 节）：先发一个 ping，让第一块很小，带上现在的位置（at），视图据此分得出哪些是补发的；(since, epoch) 续得上就补发 since 之后的事件，
    // 续不上（没带位置、纪元不同、超出保留的事件）就发一条 reset（不占序号），视图据此经 /snapshot 重取快照、再从那里连。
    connect({ since, epoch }, client) {
      client.send({ type: 'ping', at: this.seq });
      const replay = epoch === this.epoch && Number.isInteger(since) && since <= this.seq && since >= (this.events[0]?.seq ?? this.seq + 1) - 1;
      if (replay) for (const event of this.events) event.seq > since && client.send(event);
      else client.send({ type: 'reset', epoch: this.epoch, seq: this.seq });
      const subscription = { client, heartbeat: setInterval(() => client.send({ type: 'ping' }), heartbeatMs) };
      this.clients.add(subscription);
      clearTimeout(this.idleTimer);
      // 视图连上（重连）时核对一次：之前的通知万一丢了，这里补上（只比 stat，没变不读文件）。
      this.enqueue(() => this.verifyDisk()).catch(() => {});
      return () => {
        if (this.unsubscribe(subscription)) this.touch();
      };
    }

    // 断开和关闭走同一条清理：停心跳、移出订阅。回答它原来是否还在。
    unsubscribe(subscription) {
      clearInterval(subscription.heartbeat);
      return this.clients.delete(subscription);
    }

    // `use`：计时开始时的调用计数。
    async release(use) {
      if (this.clients.size > 0 || loaded.get(this.id) === undefined) return;
      try {
        await this.writeBack();
      } catch {
        return this.touch(); // 写回出错（如状态目录写不了）：不释放，过一阵再试
      }
      await this.retryLog();
      // 写回期间又有了调用或连接就不释放；写不回去（文件读不了等）或还有没记上的记录时留着，过一阵再试。
      if (this.clients.size > 0 || this.uses !== use) return;
      if (this.dirty.size > 0 || this.unlogged.length > 0) return this.touch();
      await this.close();
    }

    // 关闭后不再有计时器、心跳、监听和订阅；之后排进队的任务一律以 unavailable 失败。
    close() {
      this.closed = true;
      clearTimeout(this.idleTimer);
      clearTimeout(this.writeTimer);
      clearTimeout(this.watchTimer);
      this.calm(); // 停下静默和上限的计时器；等着的醒来，发现已经关了
      if (this.format.ranged) this.sweepPins(true);
      this.dirWatcher.close();
      this.fileWatcher?.close();
      this.fileWatcher = null;
      for (const subscription of [...this.clients]) {
        this.unsubscribe(subscription);
        subscription.client.end();
      }
      loaded.delete(this.id);
      for (const listener of releaseListeners) listener(this.id, { closing: closing !== null });
    }
  }

  const Derived = derivedBoard(Board, { state, matter, clock, writeDelayMs, halt: halt.signal, readRanged, statKey, LATER, isLoaded: (id) => loaded.has(id) || originalUses.has(id), inUse: (id) => originalUses.has(id), identityOf, sameFile, documentHash, cleanTemps, ...derived });

  /**
   * 校验、登记并载入一个文件（`only`：只收这个格式；`within`：要还在这个工作目录里；`expected`：要是这一份，见 locateFile），回答它的登记信息（见 files.mjs）。已经在内存里的文件先用 stat 核对一次（监听的通知万一丢了，这里补上；没变不读文件）：
   * 视图启动是 /open 再 /snapshot，这样第一份快照是核对并合并外部改动之后的内容（内存里没有冲突的改动还在）。/snapshot 本身每次请求都要，不在每次读时核对。
   */
  const open = live(async ({ session, path, only, within, expected }) => {
    const meta = await registerFile(host, state, { session, path, only, within, expected }, {
      keep: ({ id, path }) => readHistory(state, id, formatOf(path)).then(newerProblem, () => true),
    });
    const one = await board(meta.id);
    await one.settled(() => one.verifyDisk());
    const { seat: _seat, ...known } = one.meta; // 只给模块自己认目录用
    return { ...known, hash: one.diskHash };
  });

  return {
    open,
    /**
     * 只看记录的（批注、版本）用：登记过的文件，文件不在了也行；没登记过抛 not_found。不为看一眼就登记、载入它，
     * 除非别的检出里有能自动接过来的：那就打开它，接上再答。
     */
    recorded: live(async ({ session, path }) => {
      const waiting = async () => {
        const meta = await locateFile(host, state, { session, path });
        return !loaded.has(meta.id) && !formatOf(meta.path).derived && Boolean((await findPredecessor(state, meta, await textOf(meta)))?.auto);
      };
      if (await waiting().catch(() => false)) await open({ session, path });
      return registeredFile(host, state, { session, path });
    }),
    /** `checkDisk`：先用 stat 核对一次文件（agent 读时用：监听的通知万一丢了，这里补上；没变不读文件）。 */
    snapshot: live(async (id, { checkDisk = false } = {}) => {
      const one = await board(id);
      if (checkDisk) await one.settled(() => one.verifyDisk());
      return one.snapshot();
    }),
    /** 优先用已保存的原料。只看当前文件时，前后核对身份，换过就重新做。 */
    original: live(async (id, src, run) => {
      const meta = await readMeta(state, id);
      const absolute = join(meta.checkout, meta.path), thing = formatOf(meta.path).labels?.base ?? '图';
      originalUses.set(id, (originalUses.get(id) ?? 0) + 1);
      try {
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const held = await matter.hold(id, src);
          if (held) return await run(held.path);
          await confine(meta);
          const before = await stampOf(absolute);
          if (before === null) throw new BufferError('bad_file', '原料不在了，或者坏了');
          let value;
          try {
            const hash = await hashOf(absolute);
            if (await stampOf(absolute) !== before) continue;
            if (hash !== src) {
              if (attempt > 0) throw new BufferError('conflict', `外面正在换${thing}，这一次没接住`);
              throw new BufferError('bad_file', '原料和编号对不上');
            }
            value = await run(absolute);
          } catch (error) {
            if (await stampOf(absolute) !== before) continue;
            throw error;
          }
          if (await stampOf(absolute) === before) return value;
        }
        throw new BufferError('conflict', `外面正在换${thing}，这一次没接住`);
      } finally {
        const left = originalUses.get(id) - 1;
        if (left) originalUses.set(id, left);
        else originalUses.delete(id);
      }
    }),
    /** 现在的一个文档，没有为 undefined。 */
    document: live(async (id, path) => (await board(id)).documents.get(path)),
    /** `options`：{ actor: 'person' | 'agent', session?, origin?, writeId?, item?, inferred?, operation?, check?, guard?, fromPage? }（operation、check、guard 见 apply；fromPage：页面经 /write 交来的，收动作的格式不收）。writeId 重复时不再执行：交回原来的回执，重启过的回现在的样子并带 recorded（replayWrite）。 */
    write: live(async (id, writes, options) => {
      const one = await board(id);
      const receipt = await one.write(writes, options);
      if (one.format.derived && options.waitForLanding === false) waitingForLanding.set(receipt, one);
      return receipt;
    }),
    // 批注归属落账以后，调用方在批注队列外等。
    async waitForLanding(id, receipt) {
      const one = waitingForLanding.get(receipt);
      if (one?.id !== id) return receipt;
      return one.told(receipt, receipt.version, Boolean(closing));
    },
    /** 受理过的操作编号记下的回执，没有为 null。排在这个文件已有的改动之后读。读不了版本记录抛 log_failed。 */
    operation: live(async (id, operationId) => {
      const one = await board(id);
      return one.enqueue(async () => {
        one.assertKnownHistory?.();
        await one.requireHistory();
        return one.operations.get(operationId) ?? null;
      });
    }),
    /**
     * 已载入、版本记录读出来了的文件内存里的全部回执，按先后；别的为 null（调用方自己读版本记录）。不载入文件，也不进这个文件的队列：
     * 方案存储在提交排队核对面板的当口也要能回答（proposals.mjs）。
     */
    submissions: live(async (id) => {
      const one = await loaded.get(id)?.catch(() => null);
      return one && one.version !== null ? [...one.operations.values()] : null;
    }),
    /** 现在这本版本记录从什么时候记起（一版还没记上为 EMPTY_LOG_SINCE）；同样不载入、不进队列，没载入或记录还没读出来为 null。 */
    logSince: live(async (id) => {
      const one = await loaded.get(id)?.catch(() => null);
      return one && one.version !== null ? (one.logSince ?? EMPTY_LOG_SINCE) : null;
    }),
    /** 给只读卡面取已经载入的文字，不载入、不续命、不进队列。 */
    peek: live(async (id) => {
      const one = await loaded.get(id)?.catch(() => null);
      return one?.format.serialize?.(one.documents, one.context) ?? null;
    }),
    /** 会话 `session` 给的方案被采纳的回执，按先后。 */
    adoptions: live(async (id, session) => {
      const one = await board(id);
      return one.enqueue(async () => {
        await one.requireHistory();
        return [...one.operations.values()].filter((record) => record.proposalSession === session);
      });
    }),
    /**
     * 往这个文件的事件流里推一条事件（批注改了：{ type: 'comments', rev }），占一个序号，重连时照常补发。
     * 文件没载入（没有视图连着）时什么也不做。
     */
    publish(id, event) {
      loaded.get(id)?.then((one) => one.closed || one.emit(event), () => {});
    },
    /**
     * 恢复到一个版本（docs/module-api.md 第 12 节）。`options`：{ version, current?, paths?, actor, session? }。
     * 回答 { version（新版本号，什么都没变为 null）, changed（写了的路径） }；白板在 current 之后变过抛 conflict（带 current）。
     */
    restore: live(async (id, options) => (await board(id)).restore(options)),
    /**
     * 人的一个动作（docs/module-api.md 第 24 节）：{ session, origin, writeId, stack, src, action（{ do, … }）, ready? }。回答 write 那样的回执，多 `steps`；
     * 撤销、重做多 `undone`。`ready(action)`：排队之前先做的慢活（转图），回答 { action, …并进回执的 }；重交的不再做。
     */
    act: live(async (id, request) => (await board(id)).act(request)),
    /** 一条栈现在能退什么、能重做什么：{ undo: { say } | null, redo: { say } | null }。只能看的两个都是 null。 */
    steps: live(async (id, stack) => (await board(id)).steps(checkName(stack, 'stack'))),
    /** 订阅事件。`client`：{ send(event), end() }。回答取消订阅的函数。 */
    connect: live(async (id, position, client) => (await board(id)).connect(position, client)),
    /**
     * 版本记录里归属到每个条目的版本：Map(条目编号 → { firstVersion, startedAt, lastVersion })，只有真正产生了版本的 agent 写入算。
     * 读不了版本记录抛 log_failed。批注存储用它判断条目开始了没有、版本点是几（条目账里不另存这两项）。
     */
    itemVersions: live(async (id) => (await board(id)).itemVersions()),
    /**
     * 记进 ops.jsonl 的最新版本号（没有版本记录或读不了为 null）。只读内存里的数，不读盘、不核对文件：改动告知（notice.mjs）用它快速判断「有没有新版本」。
     */
    version: live(async (id) => (await board(id)).version),
    /**
     * 让还没写回的改动现在就走一次写回（等排在前面的写回、合并做完；文件还在被别人写就等它静下来，有上限），那一次办完就兑现。
     * 兑现不等于已经落盘：写回前发现文件被外部改过时只合并、另排一次写回，这时文件还是外部那一份；超过上限
     * （too_many_elements、unwritable）、文件坏了或不在、写回出错时不写，也照样兑现。存下了没有看快照的 `saved`、`problem` 或 `saved` 事件。
     * 产品代码里没有调用它的地方（测试和测试台在用）。
     */
    flush: live(async (id) => {
      const one = await loaded.get(id)?.catch((error) => {
        if (error !== SKIP_OWED) throw error;
      });
      await one?.flush();
    }),
    /**
     * 成品的格式：上次没来得及写进文件的补上（模块起来时叫，不等人打开）。只补磁盘上还是我们最后写的那一份的；
     * 换过了、没了、认不准的不动，欠账的标记留着，等人打开时照外面换了办。
     */
    settleOwed: live(async () => {
      await Promise.all((await owedIds(state)).map(async (id) => {
        try {
          if (closing || loaded.has(id)) return;
          const one = await reload(id, undefined, true);
          try {
            await one.flush();
          } finally {
            if (!one.closed) one.touch(); // 没人打开它：和平常一样，空闲了就放掉
          }
        } catch (error) {
          if (error === SKIP_OWED || error.code === 'not_found') return;
          console.warn(`欠着的一份没补上（${id}）：${error.message}`);
        }
      }));
    }),
    /**
     * 别的检出里有没有能接过来的批注和版本：{ from（哪一份的编号）, threads, versions }（各有几条），没有为 null。能自动接的在载入时已经接了，这里是等人点的
     * （docs/module-api.md 第 17 节）。
     */
    predecessor: live(async (id) => {
      const { meta, format } = await board(id);
      if (format.derived) return null;
      const found = await findPredecessor(state, meta, await textOf(meta));
      return found && { from: found.from, threads: found.threads, versions: found.versions };
    }),
    /**
     * 人点了「接过来」：重新判一遍，还是人看到的那一份（`from`）就把它的记录整本换上，文件不动。做完开着的页面自己重新连上、重取。
     * 接不上抛 conflict（话是给人看的），什么都没动。
     */
    carry: live(async (id, from) => {
      if (typeof from !== 'string') throw new BufferError('invalid', '没说接哪一份');
      const one = await board(id);
      if (one.format.derived) throw new BufferError('conflict', CHANGED);
      await one.flush();
      const done = await one.enqueue(async () => {
        await one.retryLog();
        if (one.dirty.size > 0 || one.unlogged.length > 0 || one.problem !== null) throw new BufferError('conflict', '这里还有没存上的改动，存上以后再点');
        const take = await findPredecessor(state, one.meta, await textOf(one.meta));
        if (take?.from !== from) throw new BufferError('conflict', CHANGED);
        // 先说一声续不上，再断：页面马上重取，不当成和插件断了线、把「断开了」亮一下。
        for (const { client } of one.clients) client.send({ type: 'reset', epoch: one.epoch, seq: one.seq });
        one.close();
        // 关掉和重新载入之间没有等待：这时来的都等着新的这一份。
        await reload(id, take);
        return take.done;
      });
      if (!done) throw new BufferError('conflict', CHANGED);
    }),
    /**
     * 刚放好、登记好的一份（lost.mjs 的放回来）：载入时接上 `take` 说的那一本，不按路径去找。回答接上了没有，刚好有人先打开、
     * 自动接过了的也算；没接上的关掉，不留在内存里。
     */
    receive: live(async (id, take) => {
      (await loaded.get(id)?.catch(() => null))?.close();
      reload(id, take);
      const one = await board(id);
      if (take.done || (await readHistory(state, id, one.format)).carried.some((line) => line.from.file === take.from)) return true;
      one.close();
      return false;
    }),
    /** 这份文件的记录清掉了（lost.mjs）：别的模块照它记着的当场丢掉。 */
    dropped: replaced,
    /** 文档变了时调用 `listener({ id, format, version, changes })`（见 committed）。回答取消的函数。 */
    onCommit(listener) {
      commitListeners.add(listener);
      return () => commitListeners.delete(listener);
    },
    /**
     * 文件释放（空闲释放、关闭）时调用 `listener(文件编号, { closing })`：别的模块据此丢掉这个文件的缓存。回答取消的函数。
     * `closing`：整个缓冲层在关。那时不等 listener 做完，它不该再写盘。
     */
    onRelease(listener) {
      releaseListeners.add(listener);
      return () => releaseListeners.delete(listener);
    },
    /** 文件的记录整本换掉的那一刻（carry.mjs）调用 `listener(文件编号)`：别的模块当场丢掉照旧记录记着的，不能等待。回答取消的函数。 */
    onReplace(listener) {
      replaceListeners.add(listener);
      return () => replaceListeners.delete(listener);
    },
    /** 已载入的文件编号（清理时避开它们；测试和诊断也用）。 */
    loaded: () => [...loaded.keys()],
    /**
     * 逐个文件写回、补记，然后停掉监听、计时器和心跳，结束订阅；一个文件出错不影响别的文件的清理。
     * 写回后还有没写回的改动（写回出错、文件读不了、超限等）：它们已经记在 ops.jsonl 里，下次载入时按预写日志补写（recover）。
     * 并发或重复调用拿到同一个结果。全部清理完才落定：都没出错就兑现；否则以 AggregateError 拒绝，
     * 它的 unsaved 列出没写回的文件 { id, path }。
     */
    close() {
      closing ??= (async () => {
        halt.abort();
        const unsaved = [];
        const results = await Promise.allSettled(
          [...loaded.values()].map(async (loading) => {
            const one = await loading.catch(() => null);
            // 回答 LATER：文件还在被别人写，这次没写成，等一下再来。
            const last = async () => {
              let later = false;
              try {
                try {
                  later = await one.writeBack() === LATER;
                  if (!later) await one.retryLog();
                } finally {
                  if (!later && one.dirty.size > 0) unsaved.push({ id: one.id, path: nameOf(one.meta) });
                }
                if (!later && one.dirty.size > 0) {
                  throw new BufferError(one.problem?.code ?? 'write_failed', `${nameOf(one.meta)} 有改动没写回（${one.problem?.message ?? '原因不明'}），改动记在 ops.jsonl 里，下次载入时补写`);
                }
              } finally {
                if (!later) one.close(); // 写回出错（如状态目录写不了）也照样关掉
              }
              return later ? LATER : undefined;
            };
            if (one?.format.derived) {
              if (await one.shut()) return;
              unsaved.push({ id: one.id, path: nameOf(one.meta) });
              throw new BufferError(one.problem?.code ?? 'write_failed', `${nameOf(one.meta)} 有改动没写进文件，下次起来补写`);
            }
            if (one) await one.patiently(last);
          }),
        );
        const errors = results.filter((result) => result.status === 'rejected').map((result) => result.reason);
        if (errors.length > 0) throw Object.assign(new AggregateError(errors, `${errors.length} 个文件关闭前出错，没写回的：${unsaved.map((file) => file.path).join('、') || '无'}`), { unsaved });
      })();
      return closing;
    },
  };
}
