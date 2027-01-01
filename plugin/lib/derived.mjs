// 成品的格式（formats/index.mjs 的 derived）在缓冲层里的那一份：工作目录里的文件是照文档算出来的，从文件读不回文档。见 docs/module-api.md 第 22 节。
// 队列、版本、事件、监听都用 Board 的；这里换掉的是「认文件、外面动了文件、写回」三件。别的格式不经过这里。
// - 认：读到一份字节，先拿哈希问版本记录是照哪一版写的（history.mjs 的 prints）。问得到用那一版的文档，问不到当一张平图。
//   那一版读不出来（记录缺了、原料没了）：当平图给人看，只看不改。
// - 能不能改只问文档用着的那张原图（originOf），不问磁盘上是哪份字节。只能看的原图上只收做完以后没动过的样子；没动过的原图写回就是那份字节原样放回去。
// - 外面动了文件：整份换，不合并。先存原图、记进版本记录，记上了才换内存；记不上就先不换，隔一会儿再来。
// - 写回：队里起头、队外出图、回队里收尾，收尾时底变过就不写。「打算写」真的落了盘才改名。
// - 欠账：收下第一笔改动之前先在 owed/<编号> 放一个标记，写回追上了再拿掉；模块起来时照它找要补的（settleOwed）。标记只说「可能欠着」。
// - 名字和 Board 撞上的都是有意盖掉的（test/derived.test.mjs 有一张单子）。
import { randomBytes } from 'node:crypto';
import { unlinkSync } from 'node:fs';
import { copyFile, mkdir, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { blobStore, compact } from './blobs.mjs';
import { changedPaths } from './changed-paths.mjs';
import { BufferError, reasonOf } from './errors.mjs';
import { confine, digest, fileDir, keepMode, nameOf, tempPathOf, writeMeta } from './files.mjs';
import { DISK, WRITING, WRITTEN, NEWER_PROBLEM, compactStateAt, gapsOf, newerProblem, readHistory, stateAt } from './history.mjs';
import { settle } from './jsonl.mjs';
import { copyOriginal, sourceOf, stampOfStats } from './matter.mjs';
import { inLine } from './turns.mjs';

/** 没做成的隔多久再试，一次比一次久。 */
export const RETRY_MS = [5000, 30_000, 120_000];
/** 助手写完，最多等多久写进文件。 */
export const LAND_MS = 8000;
/** 关闭时最多等手上这一次写回多久（宿主只给两秒）：写不完的下次起来补。 */
export const CLOSE_MS = 1500;
export const OWED_DIR = 'owed';
export const activeTemps = new Set(); // 同一工作文件可能有两份登记，清理不能删另一份正在写的临时文件。
const activeParts = new Set();
const NOT_YET = '改动记下了，还没写进文件';
const replacedNote = (v) => `文件被外面换了，你刚才的改动在第 ${v} 版`;

const shuttingDown = () => new BufferError('unavailable', '插件正在关闭');

/** 按段读的格式认一份原件：`parse` 可以很慢、可以是异步的。模块在关（`signal`）就不等它，认出来的不算；signal 也递给它，好停掉自己起的进程。 */
export function lookAt(format, source, signal) {
  return new Promise((resolve, reject) => {
    const off = () => reject(shuttingDown());
    if (signal.aborted) return off();
    signal.addEventListener('abort', off, { once: true });
    new Promise((done) => done(format.parse(source, { signal }))).then(resolve, reject).finally(() => signal.removeEventListener('abort', off));
  });
}

const owedPath = (state, id) => join(state, OWED_DIR, id);
/** 可能欠着没写的那几份的编号。 */
export const owedIds = (state) => readdir(join(state, OWED_DIR)).catch(() => []);

// 磁盘的毛病：文件不在了、读不了。出了就不写，等它好了再说。
const DISK_TROUBLE = new Set(['missing', 'bad_file', 'read_failed', 'outside_workspace']);

/**
 * 最后知道的磁盘：照哪一版写的、什么字节 { hash, v }。平时是最后一个写回标记；后面还有一次「打算写」的，看它写成了没有。
 * `hash`、`file`：磁盘上现在这份的字节和身份（没有身份为 null）。
 */
export function lastHeld(history, hash, file, sameFile) {
  const mark = history.written ?? { hash: null, v: 0 };
  const { intent } = history;
  if (intent === null) return mark;
  const planned = { hash: intent.hash, v: intent.v };
  if (hash === intent.hash) return planned;
  // 还是那个临时文件，后来就地改过；或字节是写之前的、文件却不是原来那个：都是写成了以后又被外面动过。
  return file !== null && intent.temp !== undefined && (file.ino === intent.temp || (hash === mark.hash && !sameFile(file, intent.was))) ? planned : mark;
}

// 记录里说到过的最大的版本号。那一版自己的几行坏了，写回标记、内容没变的写入、没产生版本的提交还提着它：编号不许再给别的版用。
// 这几样只增不减，逐个比：攒到十几万条，一次摊成参数会抛错。
function lastSaid({ head, prints, idle, notes, passed }) {
  let last = head;
  for (const v of prints.values()) if (v > last) last = v;
  for (const { v } of idle) if (v > last) last = v;
  for (const { version } of notes) if (version > last) last = version;
  for (const { version } of passed) if (version > last) last = version;
  return last;
}

// 要发的下一个版本号读不回来：记录坏成说到过大得没边的号才会这样。读得回来的照常载入、补写，只是不再记新的一版。
const NO_MORE = Object.freeze({ code: 'read_only', fault: true, message: '版本记录坏了，里面有一个版本号大得没边，记不下新的一版：先只能看、不能改' });

/**
 * `matter`：大块内容（matter.mjs）。`identityOf`、`sameFile`、`statKey`、`documentHash`：buffer.mjs 的。几个时长和 `clock` 测试可以换。`isLoaded(编号)`：这份文件现在开着没有。
 * `inUse(编号)`：这份文件的原料有没有人正读着（buffer.mjs 的 original）。
 */
export function derivedBoard(Board, { state, matter, clock, halt, readRanged, LATER, isLoaded, inUse, writeDelayMs, identityOf, sameFile, statKey, documentHash, cleanTemps, retryMs = RETRY_MS, landMs = LAND_MS, closeMs = CLOSE_MS }) {
  return class Derived extends Board {
    constructor(parts) {
      super(parts);
      this.ready = false; // 头一次载入做完了：之前换内存不用推事件
      this.gen = 0; // 磁盘上那份底的代数，只增不减：换走又换回同一份字节也算变过
      this.heldKey = null; // 现在这份底对应的 stat 指纹（自己改名引起的核对不算变过）
      this.onDisk = { hash: null, v: 0 }; // 磁盘上那份字节是照哪一版写的
      this.arrivals = []; // 外面换上来、读到了、还没记进版本记录的：{ hash, bytes, documents（当平图读出来的）, first?, load? }，按先后
      this.ahead = null; // 版本记录比内存走在前面的那一段：{ v, documents, compacted?, lines, lost, was }，平时没有
      this.recast = null; // 只在内存里重认过、记录里还是老样子的那几份的路径；下一版一起记下
      this.origin = null; // 文档用着的那张原图认出来的一份（format.parse 的回答）
      this.coming = null; // 正在收的这一批做完以后的 origin，记上了才换上
      this.viewOnly = null;
      this.note = undefined;
      this.edited = false;
      this.readOnly = null; // 只看不改的原因（文件状态的 problem）
      this.diskProblem = null; // 磁盘的毛病（文件状态的 problem）。只有读到了文件、又认得出的那一步才清
      this.owesOriginal = false; // 磁盘上这份原图还没留底，第一次改之前要留
      this.retryTimer = null;
      this.tries = 0; // 连着没做成几次了
      this.trouble = null; // 没写进文件的原因（文件状态的 problem）
      this.renderAbort = null;
      this.finalVersion = null;
      this.rendering = null; // 正在算的那一次：从起头到收尾的 Promise，一份文件同时只有一次
      this.owed = null; // 欠账标记放着没有；载入时不知道，为 null
      this.unsaid = false; // 推过改动、或者欠着没写，还没说过「写回了」
      this.failures = 0; // 一共没写成几次
      this.lost = { was: 0, to: 0 }; // 最近一次被外面换掉、没写进过文件的是哪几版：(was, to]
      this.watchers = new Set(); // 等着看写没写进文件的
      // 下面三样只有按段读的格式用。
      this.pins = new Set(); // 读的时候抄出来的那几份（路径）：记上了改名成原料，没人要的删掉
      this.known = null; // 最后一次读稳的 { stamp（文件身份）, hash }：没动过的不再抄、不再算
      this.skipped = false; // 模块在关，有一份没认完：内存不是文件的样子，这之后的写不收
    }

    // 读工作目录里的那一份（format.ranged）：就是手上这一份的只看身份；别的抄出来一份、算摘要。
    async readPinned() {
      if (!this.readOnly && this.arrivals.length === 0 && this.known?.hash === this.diskHash) {
        const info = await stat(this.absolute, { bigint: true }).catch(() => null);
        if (info && stampOfStats(info) === this.known.stamp) {
          const key = statKey(info);
          return { text: { hash: this.diskHash }, key, after: key, stable: true };
        }
      }
      const read = await readRanged(this.id, this.absolute, this.format);
      if (read.stable && read.text !== null) {
        this.pins.add(read.text.path);
        this.known = { stamp: read.stamp, hash: read.text.hash };
      }
      return read;
    }

    // 还没记上的几份各指着自己那一份，别的删掉。排队的一件办完就叫一次。
    sweepPins(all = false) {
      for (const path of this.pins) {
        if (!all && this.arrivals.some((one) => one.bytes.path === path)) continue;
        this.pins.delete(path);
        try {
          unlinkSync(path);
        } catch (error) {
          if (error.code !== 'ENOENT') console.warn(`抄出来的那一份没删掉（${this.id}）：${error.message}`); // matter.clean 放满一天再清
        }
      }
    }

    // 原料整份字节，或者按段读的那种；没有、坏了为 null。
    async sourceFor(key) {
      const held = await matter.hold(this.id, key);
      return held && sourceOf(held.path, key, held.size);
    }

    // 认到一半外面又换了、删了：读出来的作废，等静下来照新的重读。
    async overtaken() {
      return this.hold(await this.statNow());
    }

    newBase() {
      this.gen += 1;
      this.renderAbort?.abort();
    }

    emit(event) {
      if (event.type === 'change') this.unsaid = true;
      else if (event.type === 'saved') this.unsaid = false;
      super.emit(event);
    }

    // ---- 认 ----

    piecesOf(documents) {
      return [...documents.values()].flatMap((data) => this.format.pieces(data));
    }

    // 版本 `v` 的文档，缺一样都抛出。`hash`：磁盘上现在这份字节，它自己就是原料的不算缺。
    async whole(history, v, hash) {
      if (gapsOf(history, v).length > 0) throw new BufferError('bad_file', `版本记录缺了一截，第 ${v} 版拼不出来`);
      const documents = await stateAt(state, this.id, v, history);
      for (const [path, data] of documents) {
        const reason = this.format.validate(path, data, data);
        if (reason !== undefined) throw new BufferError('bad_file', reason);
      }
      const lost = (await matter.missing(this.id, this.piecesOf(documents))).filter((key) => key !== hash);
      if (lost.length > 0) throw new BufferError('bad_file', `第 ${v} 版用到的 ${lost.length} 块原料不在了，或者坏了`);
      return documents;
    }

    /** 从版本记录恢复到最后知道的样子，再和磁盘上这份（`bytes`）对。只看不改的时候每次核对都重来一遍。 */
    async recover(bytes, parsed = this.format.parse(bytes), owedOnly = false) {
      const hash = digest(bytes);
      this.heldKey = this.seenKey;
      this.newBase();
      this.arrivals = [];
      this.ahead = null;
      try {
        return await this.recall(bytes, hash, parsed, owedOnly);
      } finally {
        this.ready = true;
      }
    }

    async recall(bytes, hash, parsed, owedOnly) {
      const { documents: flat } = parsed;
      this.standOn(parsed);
      let history;
      try {
        history = await readHistory(state, this.id, this.format);
      } catch (error) {
        return this.lookOnly({ hash, documents: flat }, this.unreadable(`版本记录读不了（${reasonOf(error, '版本记录读不了')}）`));
      }
      const unknown = newerProblem(history);
      if (unknown) return this.lookOnly({ hash, documents: flat }, unknown);
      const held = lastHeld(history, hash, identityOf(await stat(this.absolute, { bigint: true }).catch(() => null)), sameFile);
      if (owedOnly && (held.hash !== hash || await this.statNow() !== this.seenKey)) return false;
      this.recast = null;
      if (!this.ready) {
        await cleanTemps(this.absolute, history.intent?.temp).catch(() => {});
        await this.cleanMatter(() => !this.ready, true).catch(() => {});
      }
      this.adopt(history);
      this.edited = history.versions.some(({ actor }) => actor !== 'external');
      this.lastMark = history.written;
      const head = lastSaid(history);
      this.synced = held.v > 0 ? held : null;
      // 「打算写」的那一笔认出来写成了的：写回标记当场补上。往下这一版可能读不出来、只看不改，那样别处不会再记它，
      // 下回换了字节就认回更早的标记上去了。没记上的跟着下一次追加。
      await this.record([]).catch(() => {});
      if (held.hash !== hash) {
        // 没开着的时候外面换过（头一次打开也是）：先回到最后那一版，再照外面换了办。那一版读不出来的，拿记录里的样子算差别。
        this.onDisk = held;
        let latest = head > 0 ? await this.whole(history, head, null).catch(() => null) : new Map();
        if (latest !== null && head > 0) {
          const { documents } = await this.stood(latest, parsed).catch(() => ({ documents: latest }));
          this.recast = changedPaths(latest, documents);
          latest = documents;
        }
        this.ahead = { v: head, documents: latest ?? await compactStateAt(state, this.id, head, history), compacted: latest === null, lines: [], lost: null, was: held.v };
        if (latest !== null && head > 0) this.show(latest);
        this.standOn(await this.originOf(this.documents, parsed).catch(() => parsed)); // 换上来的那一份记不上的话，先照显示着的这几层
        if (this.format.ranged && halt.aborted) throw shuttingDown(); // 上面认原件那一下被叫停了：什么都别记
        this.base = this.persisted(this.documents);
        this.dirty = new Set();
        this.diskHash = held.hash;
        this.readOnly = null;
        this.arrivals.push({ ...parsed, hash, bytes, load: true, first: head === 0 });
        return this.takeArrivals();
      }
      const v = history.prints.get(hash) ?? held.v;
      this.onDisk = { hash, v };
      let latest;
      let base;
      let origin;
      try {
        latest = await this.whole(history, head, hash);
        base = v === head ? latest : await this.whole(history, v, hash);
        const now = await this.stood(latest, parsed);
        origin = now.origin;
        this.recast = changedPaths(latest, now.documents);
        [latest, base] = [now.documents, base === latest ? now.documents : (await this.stood(base, parsed)).documents];
      } catch (error) {
        if (this.format.ranged && halt.aborted) throw error;
        return this.lookOnly({ hash, documents: flat }, this.unreadable(reasonOf(error, `${this.format.labels.entity}读不出来`)));
      }
      this.synced = this.onDisk;
      this.diskHash = hash;
      this.readOnly = null;
      this.standOn(origin);
      this.show(latest);
      this.base = new Map(base);
      if ([base, latest].some((documents) => this.piecesOf(documents).includes(hash)) && (await matter.missing(this.id, [hash])).length > 0) this.owesOriginal = !(await this.keepOriginal(hash, !this.format.originals).catch(() => false)) || this.owesOriginal;
      this.setProblem(this.logProblem());
      this.scheduleWrite();
      await this.markIfSynced();
    }

    /**
     * 记录里拼出来的几份 → { documents, origin（它们用着的那张原图认出来的一份）}。认法变了的（格式说了算）照原图重认：
     * 只换内存里的，记下一版时一起记（recorded）。记录里的表进内存只从这里走。
     */
    async stood(documents, read) {
      const origin = await this.originOf(documents, read);
      return { documents: this.format.refresh?.(documents, origin.documents) ?? documents, origin };
    }

    /** 这一版记哪几份：改了的（`changed`）带上只在内存里重认过、记录里还是老样子的那几份（`present` 里还有的）。几条路记版本都从这里走。 */
    recorded(changed, present) {
      if (!this.recast?.length || changed.length === 0) return changed;
      return [...new Set([...changed, ...this.recast.filter(present)])].sort();
    }

    /** 这一批要多记的几行：重认过、这一批没写到的，前后都是现在这样。 */
    recastLines(next, who) {
      const changed = [...next].filter(([path, data]) => this.format.isPersisted(path) && documentHash(data) !== documentHash(this.documents.get(path))).map(([path]) => path);
      return this.recorded(changed, (path) => this.documents.has(path)).filter((path) => !next.has(path)).map((path) => (
        { ...who, op: 'set', path, id: this.format.entityId(path), before: this.documents.get(path), after: this.documents.get(path) }
      ));
    }

    async pastDocuments(history, version) {
      const documents = await super.pastDocuments(history, version);
      return (await this.stood(documents, this.origin).catch(() => ({ documents }))).documents;
    }

    // 内存换成 `documents`（只在内存里的文档不动），推 change。
    show(documents) {
      const changes = Object.fromEntries(changedPaths(this.persisted(this.documents), documents).map((path) => [path, documents.get(path) ?? null]));
      const hashes = {};
      for (const [path, data] of Object.entries(changes)) {
        data === null ? this.documents.delete(path) : this.documents.set(path, data);
        hashes[path] = documentHash(data);
      }
      if (this.ready && Object.keys(changes).length > 0) this.emit({ type: 'change', actor: 'external', session: null, origin: null, changes, hashes, version: this.version });
    }

    unreadable(reason) {
      return { code: 'read_only', fault: true, message: `${this.format.labels.file}的${this.format.labels.entity}读不出来，先只能看、不能改：${reason}` };
    }

    /** 收下的改动有没有还没写进文件的。能改的时候比内容，改了又改回去的不算；只能看的时候内存是文件里的样子，比不出来，照版本号。 */
    behind() {
      return this.readOnly ? this.version > this.onDisk.v : this.dirty.size > 0;
    }

    // 显示磁盘上的平图，保留记录里的图层。收下的还有没写进文件的，不说「写回了」：等着的页由只能看的原因答，图层又读得出来了接着补写。
    lookOnly({ hash, documents }, problem) {
      this.readOnly = problem;
      this.newBase();
      this.ahead = null;
      this.diskHash = hash;
      this.show(documents);
      this.base = new Map(documents);
      this.dirty = new Set();
      if (this.unsaid && !this.behind()) this.emit({ type: 'saved', hash });
      this.setProblem(this.logProblem());
    }

    // ---- 外面动了文件 ----

    async reconcile(bytes) {
      if (this.seenKey !== this.heldKey) this.newBase();
      // 按段读的认得慢：认完、确认还是那一份之前，heldKey 留着旧的——这当口画完要写的那一步看得出文件动过，不盖它。
      if (!this.format.ranged || bytes === null) this.heldKey = this.seenKey;
      this.diskProblem = null; // 读到了；不在、认不出的下面再记上
      // 整种格式本来就写不了（`instead`）的只说怎么了，页面另说画面怎样。
      if (bytes === null) return this.setProblem({ code: 'missing', message: `文件不在了${this.format.instead && !this.format.act ? '' : '，先不写进文件'}` });
      const hash = digest(bytes);
      if (!this.readOnly && hash === (this.arrivals.at(-1)?.hash ?? this.diskHash)) {
        if (this.format.ranged) this.heldKey = this.seenKey;
        if (this.arrivals.length > 0) return this.takeArrivals();
        this.setProblem(this.logProblem());
        return this.scheduleWrite(); // 不在了又回来的：欠着的接着写
      }
      let parsed;
      let failed = null;
      try {
        parsed = this.format.ranged ? await lookAt(this.format, bytes, halt) : this.format.parse(bytes);
      } catch (error) {
        failed = error;
      }
      if (this.format.ranged) {
        if (halt.aborted) {
          this.skipped = true;
          return;
        }
        // 认完文件已经不是这一份的，这次不算（认不出也不算数）。
        if (await this.statNow() !== this.seenKey) return this.overtaken();
        this.heldKey = this.seenKey;
      }
      if (failed) return this.setProblem({ code: failed.code ?? 'bad_file', message: failed.message, ...(failed.tooLarge ? { tooLarge: failed.tooLarge } : {}) });
      if (this.readOnly) return this.recover(bytes, parsed);
      this.arrivals.push({ ...parsed, hash, bytes });
      return this.takeArrivals();
    }

    /**
     * 外面换上来的几份依次记进版本记录，每份一版；都记上了再看一眼磁盘，又换了就接着记，最后才换内存。
     * 有一份没记上：换到记上了的那一份为止，剩下的隔一会儿再来。
     */
    async takeArrivals() {
      clock.clearTimeout(this.retryTimer);
      let last = null; // 最后一份记上的
      let seen = null; // 最后一份认过的（可能是读不出来的）
      let failed = null;
      while (this.arrivals.length > 0) {
        if (this.format.ranged && halt.aborted) break;
        const [one] = this.arrivals;
        try {
          one.unreadable = await this.keep(one);
        } catch (error) {
          failed = error;
          break;
        }
        this.arrivals.shift();
        seen = one;
        if (!one.unreadable) last = one;
        if (this.arrivals.length === 0) await this.glance(one.hash);
      }
      if (seen?.unreadable === NEWER_PROBLEM) {
        this.arrivals = [];
        return this.lookOnly(seen, NEWER_PROBLEM);
      }
      if (last) await this.swap(last);
      if (seen?.unreadable) this.lookOnly(seen, seen.unreadable);
      this.setProblem(this.logProblem());
      if (failed && !(this.format.ranged && halt.aborted)) this.again(() => this.takeArrivals());
    }

    // 隔一会儿再来一次，排在队里，一次比一次久。
    again(task) {
      clock.clearTimeout(this.retryTimer);
      const wait = retryMs[Math.min(this.tries, retryMs.length - 1)];
      this.tries += 1;
      this.retryTimer = clock.setTimeout(() => this.enqueue(task).catch(() => {}), wait);
    }

    // 换内存之前再看一眼磁盘：又是别的字节就也收下。不在了、读到一半的留给下一次核对。
    async glance(hash) {
      // 按段读的又换了不在这里认（认得慢、可能正写着）：照平常核对那条路等静下来收。
      if (this.format.ranged) {
        if (await this.statNow() !== this.seenKey) this.scheduleSync(false);
        return;
      }
      try {
        if (await this.statNow() === this.seenKey) return;
        const { text: bytes, key } = await this.readDisk();
        if (bytes === null) return this.scheduleSync(false);
        const now = digest(bytes);
        if (now !== hash) this.arrivals.push({ ...this.format.parse(bytes), hash: now, bytes });
        this.seenKey = key;
        this.diskProblem = null;
      } catch {
        this.scheduleSync(false);
      }
    }

    // 外面换上来的一份记成一版。认得但读不出来的、没有版本号可发的什么都不记，回答原因；记不上抛出。
    async keep(one) {
      const history = await readHistory(state, this.id, this.format);
      const unknown = newerProblem(history);
      if (unknown) return unknown;
      const from = history.prints.get(one.hash);
      let { documents } = one;
      let origin = one;
      if (from !== undefined) {
        try {
          ({ documents, origin } = await this.stood(await this.whole(history, from, one.hash), one));
        } catch (error) {
          if (this.format.ranged && halt.aborted) throw error;
          return this.unreadable(reasonOf(error, `${this.format.labels.entity}读不出来`));
        }
      }
      if (this.piecesOf(documents).includes(one.hash)) {
        this.owesOriginal = false;
        // 按段读的读到时就抄出来一份了，改名收下：外面之后再换，这一份也还在。
        if (this.format.ranged) await matter.keepAs(this.id, one.bytes);
        else if (!(one.first && await this.keepOriginal(one.hash, !this.format.originals))) await matter.put(this.id, one.bytes);
      }
      const head = this.ahead ?? { v: this.version, documents: this.persisted(this.documents), lines: [], lost: null, was: this.onDisk.v };
      // 记录缺着的那几版没人补得回来：照缺着的样子重放（不靠快照），接着一律记成新的一版、一份不落地把整份说全，写回标记上带着缺的是哪几版。
      // 正好和缺着的样子一样也要记：不记的话，最后一版的号就停在缺着的那几版前面，下一笔又把用过的号发出去。
      const lacking = gapsOf(history, head.v);
      if (lacking.length > 0) Object.assign(head, { compacted: true, documents: await compactStateAt(state, this.id, head.v, { ...history, snapshots: [] }) });
      const after = head.compacted ? new Map([...documents].map(([path, data]) => [path, compact(data)])) : documents;
      const at = new Date().toISOString();
      let paths = lacking.length > 0 ? [...new Set([...head.documents.keys(), ...after.keys()])].sort() : changedPaths(head.documents, after);
      paths = this.recorded(paths, (path) => after.has(path) || head.documents.has(path));
      const v = head.v + (paths.length > 0);
      if (v > Number.MAX_SAFE_INTEGER) return NO_MORE;
      const b = randomBytes(6).toString('hex');
      const lines = paths.map((path, i) => ({
        at, actor: 'external', session: null, op: documents.has(path) ? 'set' : 'delete', path, id: this.format.entityId(path),
        before: head.documents.get(path) ?? null, after: documents.get(path) ?? null,
        ...(from === undefined ? {} : { restoredFrom: from }), ...(one.load ? { load: true } : {}), v, b, i, n: paths.length,
      }));
      // 比磁盘那一版新、还没写进文件的：每一版都在记录里，写入编号不再认，只说一条冲突。
      const lost = paths.length > 0 && head.v > this.onDisk.v ? head.v : null;
      const said = lost === null ? [] : [
        { at, type: 'recovery_skipped', actor: null, session: null, head: lost, written: this.onDisk.v, message: '文件被外面换了' },
        { at, type: 'conflict', actor: 'external', session: null, version: lost },
      ];
      const mark = { hash: one.hash, v };
      await this.record([...lines, ...said, { type: WRITTEN, ...mark, ...(lacking.length > 0 ? { lacking } : {}) }], { advance: false });
      if (paths.length > 0) this.recast = null;
      this.lastMark = this.synced = this.onDisk = mark;
      this.ahead = { v, documents, origin, lines: [...head.lines, ...lines], lost: head.lost ?? lost, was: head.was };
      return undefined;
    }

    // 记上了的换进内存。改内存、版本号前进、推事件在同一段同步代码里。
    async swap(one) {
      const { hash } = one;
      const { documents, origin, lines, lost, was } = this.ahead;
      this.standOn(origin);
      this.ahead = null;
      this.tries = 0;
      this.newBase();
      this.heldKey = this.seenKey;
      this.diskHash = hash;
      this.readOnly = null;
      this.trouble = null;
      this.advance(lines);
      if (lost !== null) {
        const stale = ({ v }) => v > was && v <= lost;
        this.forgetWrites(stale);
        this.lost = { was, to: lost };
        for (const [writeId, { value }] of this.receipts) if (value && stale({ v: value.version })) this.dropReceipt(writeId);
      }
      this.show(documents);
      this.base = new Map(documents);
      this.dirty = new Set();
      const net = new Map();
      for (const { path, before, after } of lines) net.set(path, { path, before: net.has(path) ? net.get(path).before : before, after });
      this.committed([...net.values()], this.version);
      if (lost !== null) this.emit({ type: 'conflict', path: null, id: null, version: lost, message: replacedNote(lost) });
      this.emit({ type: 'saved', hash });
      await writeMeta(state, { ...this.meta, hash }).catch(() => {}); // 只省载入时的事，不当真
      await this.checkpointIfDue();
      if (this.format.originals) await this.trimOriginals().catch((error) => console.warn(`旧原件没清成（${this.id}）：${error.message}`));
      this.scheduleWrite();
    }

    // 页面要原件的格式：历版的原件照 format.originals 的数留。哪几份从版本记录里写原件编号的那一份文档（originals.path）认，新的在前。
    async trimOriginals() {
      const { path, ...most } = this.format.originals;
      const history = await readHistory(state, this.id, this.format);
      const store = blobStore(state, this.id);
      const keys = new Set();
      for (const { entries } of [...history.versions].reverse()) {
        for (const entry of [...entries].reverse()) {
          if (entry.path !== path || entry.after === null) continue;
          for (const key of this.format.pieces(await store.resolve(entry.after).catch(() => null))) keys.add(key);
        }
      }
      await matter.trim(this.id, [...keys], { ...most, busy: () => inUse(this.id) });
    }

    // 磁盘上这份原图留一份。`cheap`：只在不占地方时留，不行就记着欠，第一次改之前再留。回答留的是不是 `hash` 这一份（欠着也算办了）。
    async keepOriginal(hash, cheap) {
      const key = await matter.putFile(this.id, this.absolute, { cheap });
      this.owesOriginal = key === null;
      return key === null || key === hash;
    }

    // ---- 能不能改 ----

    /** 照 `documents` 用着的那张原图（format.baseOf）认出来的一份。`read`：手上认过的一份，用的就是这张的（或格式不说用哪张的）照它。 */
    async originOf(documents, read) {
      const base = this.format.baseOf?.(documents) ?? null;
      if (base === null || base === this.format.baseOf(read.documents)) return read;
      const bytes = this.format.ranged ? await this.sourceFor(base) : await matter.read(this.id, base);
      if (bytes === null) throw new BufferError('missing_pieces', `原${this.format.labels.base ?? '图'}不在了，或者坏了：${base}`);
      return this.format.ranged ? lookAt(this.format, bytes, halt) : this.format.parse(bytes);
    }

    standOn(origin) {
      this.origin = origin;
      this.viewOnly = origin.viewOnly ? { ...origin.viewOnly, code: 'read_only' } : null;
      this.note = origin.note;
    }

    /** `documents` 收不得、写不得的原因：站在只能看的原图上、又动过了。没有为 null。 */
    barred(documents, origin = this.origin) {
      return origin.viewOnly && !this.format.untouched?.(documents) ? origin.viewOnly : null;
    }

    snapshot() {
      const snapshot = { ...super.snapshot(), saved: !this.behind() };
      return this.note && !this.edited && !this.readOnly ? { ...snapshot, note: this.note } : snapshot;
    }

    // ---- 只看不改、外面换了还没记上：哪个入口都不收。只能看的原图收不收看做完的样子（admit） ----

    assertKnownHistory() {
      if (this.readOnly === NEWER_PROBLEM) throw new BufferError(this.readOnly.code, this.readOnly.message);
    }

    async admissible() {
      if (this.skipped) throw shuttingDown();
      if (this.arrivals.length > 0) await this.takeArrivals();
      if (this.readOnly) throw new BufferError('read_only', this.readOnly.message);
      if (this.arrivals.length > 0) throw new BufferError('log_failed', '文件被外面换了，还没记进版本记录，什么也没写');
    }

    async syncDisk() {
      this.assertKnownHistory();
      try {
        const answer = await super.syncDisk();
        await this.admissible();
        return answer;
      } finally {
        if (this.unread()) this.again(() => this.syncFromDisk());
      }
    }

    async apply(writes, options) {
      await this.admissible();
      try {
        const before = this.version;
        const receipt = await super.apply(writes, options);
        if (this.version !== before) {
          this.edited = true;
          this.recast = null; // 一起记下了
          // 记上了，换了原图的这时才跟着换。
          if (this.coming && this.coming !== this.origin) {
            this.standOn(this.coming);
            this.setProblem(this.logProblem());
          }
        }
        return receipt;
      } catch (error) {
        if (this.owed) this.scheduleWrite(); // 标记可能已经放上了、这一批却没收：到点看一眼，不欠就拿掉
        throw error;
      } finally {
        this.coming = null;
      }
    }

    /** 一批写算好了、还没记（Board 的 apply 来问）：`next` 是 路径 → 写后的值。不收就抛出。 */
    async admit(next) {
      const after = this.persisted(this.documents);
      for (const [path, data] of next) {
        if (this.format.isPersisted(path)) data === null ? after.delete(path) : after.set(path, data);
      }
      // 收不收只看做完以后的样子：站在能改的原图上，或者就是一张没动过的原图。
      const origin = await this.originOf(after, this.origin);
      const barred = this.barred(after, origin);
      if (barred) throw new BufferError('read_only', barred.message);
      const changed = [...next].filter(([path, data]) => this.format.isPersisted(path) && documentHash(data) !== documentHash(this.documents.get(path)));
      if (changed.length === 0) return;
      this.coming = origin;
      if (this.version >= Number.MAX_SAFE_INTEGER) throw new BufferError(NO_MORE.code, NO_MORE.message);
      // 只删、只变轻的不问：已经存不回去的，得让人一层层减下来。
      if (this.format.roomFor && !changed.every(([path, data]) => data === null || this.format.lighter?.(this.documents.get(path) ?? null, data, path))) {
        const reason = await this.format.roomFor(after, { held: async (key) => (await matter.hold(this.id, key))?.path ?? null });
        if (reason !== undefined) throw new BufferError('too_large', reason);
      }
      const fresh = changed.flatMap(([path, data]) => {
        const had = new Set(this.documents.has(path) ? this.format.pieces(this.documents.get(path)) : []);
        return data === null ? [] : this.format.pieces(data).filter((key) => !had.has(key));
      });
      // 磁盘上现在这张自己就是一块原料的：底没了、坏了，趁它还在先留好，再收。
      if (!this.owesOriginal && this.piecesOf(this.documents).includes(this.diskHash)) this.owesOriginal = (await matter.missing(this.id, [this.diskHash])).length > 0;
      const absent = (await matter.missing(this.id, fresh)).filter((key) => !(this.owesOriginal && key === this.diskHash));
      if (absent.length > 0) throw new BufferError('missing_pieces', `有 ${absent.length} 块内容还没交上来，或者坏了，整批没有写入：${absent.join('、')}`);
      const kept = !this.owesOriginal || await this.keepOriginal(this.diskHash, false).catch((error) => {
        this.scheduleSync(true);
        const why = reasonOf(error, `原来的${this.format.labels.base ?? '图'}留不下来`);
        throw new BufferError('log_failed', error.code === 'ENOENT' ? `${why}，整批没有写入` : `原来的${this.format.labels.base ?? '图'}留不下来，整批没有写入：${why}`);
      });
      if (!kept) {
        this.owesOriginal = true;
        this.scheduleSync(true);
        throw new BufferError('conflict', '文件刚被外面换了，整批没有写入');
      }
      // 收之前对账（format.factsFit）。原件每回从库里现读：丢了当场说，不留到写的时候。
      if (this.format.factsFit) {
        const base = this.format.baseOf(after);
        const original = this.format.ranged ? await this.sourceFor(base) : await matter.read(this.id, base);
        if (original === null) throw new BufferError('missing_pieces', `原件不在了，或者坏了，整批没有写入：${base}`);
        const wrong = this.format.factsFit(after, original);
        if (wrong) throw new BufferError('invalid', wrong);
      }
      // 先放标记再收：反过来的话，进程死在中间就没人知道要补。
      if (this.owed === true) return;
      try {
        await mkdir(join(state, OWED_DIR), { recursive: true });
        await writeFile(owedPath(state, this.id), '');
        await settle(owedPath(state, this.id));
      } catch (error) {
        throw new BufferError('log_failed', `欠账的标记放不上，整批没有写入：${reasonOf(error, '欠账的标记放不上')}`);
      }
      this.owed = true;
    }

    // ---- 写回 ----

    // 欠不欠按文档比，不按改过没有：改了又改回去就不欠。手上那一次在算就不用排，它收尾时会再看。
    scheduleWrite() {
      this.dirty = new Set(changedPaths(this.base, this.persisted(this.documents)));
      if (this.dirty.size > 0) this.unsaid = true; // 载入时就欠着的没推过改动，可快照里说的是没存上，也有页在等
      this.tries = 0;
      if (this.closed || this.rendering) return;
      this.writeTimer ??= setTimeout(() => {
        this.writeTimer = null;
        this.enqueue(() => this.writeBack()).catch(() => {});
      }, writeDelayMs);
    }

    /** 队里起头：不欠就拿掉标记；欠着、又没有在算的，记下这一次的身份，放到队外去算。不等它算完。 */
    async writeBack() {
      clearTimeout(this.writeTimer);
      this.writeTimer = null;
      if (this.rendering || this.readOnly || this.arrivals.length > 0 || this.closed || this.skipped) return;
      if (this.format.ranged && await this.unsettled()) return this.putOff(); // 外面正写着：静下来认完再画
      this.dirty = new Set(changedPaths(this.base, this.persisted(this.documents)));
      if (this.diskProblem) return;
      if (this.dirty.size === 0) return this.caughtUp();
      // 只能看的原图上动过的（以前收下的）：留着，不写。
      if (this.barred(this.persisted(this.documents)) || this.finalVersion === this.version) return;
      this.renderAbort = new AbortController();
      const job = { signal: this.renderAbort.signal, gen: this.gen, log: this.logId, v: this.version, documents: this.persisted(this.documents) };
      this.rendering = this.run(job);
    }

    // 队外出图，再回队里收尾。出的图先放在状态目录里，工作目录里不留半截。
    async run(job) {
      const dir = join(fileDir(state, this.id), 'made');
      const to = join(dir, `${randomBytes(12).toString('hex')}.part`);
      activeParts.add(to);
      let made;
      let failed = null;
      try {
        await mkdir(dir, { recursive: true });
        job.signal.throwIfAborted();
        const source = async (key) => {
          const held = await matter.hold(this.id, key);
          // 原料在出图前可能被修好，保留重试。算图进程报告的 final 仍由 finish 遵守。
          if (held === null) throw new BufferError('bad_file', `原料不在了，或者坏了：${key}`);
          return this.format.ranged ? sourceOf(held.path, key, held.size) : held.path;
        };
        // 没动过的原图，写回就是那份字节原样放回去：不解码、不画。照留底那份克隆一份；权限和日子收尾那一步另给。
        if (this.format.untouched?.(job.documents)) {
          const base = this.format.baseOf(job.documents);
          const original = await source(base);
          await copyOriginal(this.format.ranged ? original.path : original, to);
          made = { hash: base };
        } else made = await this.format.render(job.documents, { to, source, signal: job.signal });
      } catch (error) {
        failed = error;
      }
      try {
        await this.enqueue(() => this.finish(job, to, made, failed));
      } catch (error) {
        this.rendering = null;
        if (!this.closed && !job.signal.aborted) this.fail(error); // 关掉了的不用管：改动在版本记录里，标记也在，下次起来补
      } finally {
        await rm(to, { force: true }).catch(() => {});
        activeParts.delete(to);
      }
    }

    // 收尾。底变过的只让出位置，再看一遍有没有欠着的。
    async finish(job, to, made, failed) {
      this.rendering = null;
      this.renderAbort = null;
      if (job.signal.aborted || this.gen !== job.gen || this.logId !== job.log || this.readOnly || this.diskProblem || this.arrivals.length > 0) return this.writeBack();
      if (failed) {
        if (failed.final && job.v !== this.version) return this.writeBack();
        return this.fail(failed, Boolean(failed.final));
      }
      // 先看一眼磁盘：指纹和底的对不上，就算字节一样也是动过了。
      if (await this.statNow() !== this.heldKey) {
        await this.syncFromDisk();
        // 按段读的在模块关的时候不认外面的：认不成就别接着画，不然画完换不上、又画。
        if (this.format.ranged && halt.aborted) return;
        return this.writeBack();
      }
      const temp = tempPathOf(this.absolute);
      activeTemps.add(temp);
      let announced = false;
      try {
        await confine(this.meta);
        // 出好的那份和工作目录在一块盘上就改名过去，不再整份抄一遍；跨盘才抄。日子照旧从现在算（克隆带着原件的）。
        await rename(to, temp).catch((error) => (error.code === 'EXDEV' ? copyFile(to, temp) : Promise.reject(error)));
        const at = new Date();
        await utimes(temp, at, at);
        await settle(temp);
        await keepMode(this.absolute, temp);
        const staged = await stat(temp, { bigint: true });
        const was = identityOf(await stat(this.absolute, { bigint: true }));
        const mine = identityOf(staged);
        await this.record([{
          type: WRITING, v: job.v, hash: made.hash, ...(made.pixels ? { pixels: made.pixels } : {}), from: { v: this.onDisk.v, hash: this.diskHash },
          ...(mine && was ? { temp: { ino: mine.ino }, was } : {}),
        }], { durable: true });
        announced = true;
        // 记完到改名之间只有这一眼。磁盘上同一个文件可能有两份登记、两份缓冲（buffer.mjs 的 writeBack 同一处），
        // 这一眼和改名按磁盘上的路径排队：后写的看得到先写的，不拿自己的盖掉。
        await inLine(this.absolute, async () => {
          if (await this.statNow() !== this.heldKey) throw null;
          await rename(temp, this.absolute);
        });
        this.seenKey = statKey(staged); // 改名不改 inode 和修改时间
      } catch (error) {
        await rm(temp, { force: true }).catch(() => {});
        if (announced) await this.cancelIntent();
        if (error !== null) return this.fail(error);
        await this.syncFromDisk();
        return this.writeBack();
      } finally {
        activeTemps.delete(temp);
      }
      this.heldKey = this.seenKey;
      this.newBase();
      this.diskHash = made.hash;
      this.base = job.documents;
      this.owesOriginal = false;
      this.tries = 0;
      this.trouble = null;
      this.onDisk = { hash: made.hash, v: job.v };
      this.synced = this.onDisk;
      // 按段读的记下自己写的这一份是什么：监听到它的时候不用再整份抄出来算。
      if (this.format.ranged) {
        const info = await stat(this.absolute, { bigint: true }).catch(() => null);
        if (info && statKey(info) === this.seenKey) this.known = { stamp: stampOfStats(info), hash: made.hash };
      }
      await this.record([]).catch(() => {}); // 写回标记；没记上的跟着下一次追加
      this.setProblem(this.logProblem());
      await writeMeta(state, { ...this.meta, hash: this.diskHash }).catch(() => {});
      return this.writeBack(); // 算的时候又有改动就接着写；都写进去了，由它说「写回了」
    }

    // 旧文件不动，隔一会儿再试；试完几次就等下一次改动。
    fail(error, final = false) {
      if (final) this.finalVersion = this.version;
      this.failures += 1;
      this.trouble = { code: 'write_failed', message: `没写进文件：${reasonOf(error, '没写进文件')}` };
      this.setProblem(this.logProblem());
      if (!final && this.tries < retryMs.length) this.again(() => this.writeBack());
    }

    // 追上了：磁盘就是最新这一版，标记拿掉。在队里做，前面看过确实不欠。
    // 推过改动的都要说一声「写回了」，不管这一次写没写（改了又改回去的、什么都没变的一批不用写）：不然开着的页一直等着。
    async caughtUp() {
      this.onDisk = { hash: this.diskHash, v: this.version };
      if (this.trouble) {
        this.trouble = null;
        this.setProblem(this.logProblem());
      }
      if (this.unsaid) this.emit({ type: 'saved', hash: this.diskHash });
      this.rouse();
      await this.markIfSynced();
      if (this.owed === false) return;
      await rm(owedPath(state, this.id), { force: true }).then(() => { this.owed = false; }, () => {});
    }

    // 叫醒等着看写没写进文件的。
    rouse() {
      for (const wake of this.watchers) wake();
      this.watchers.clear();
    }

    /** 等到第 `v` 版为止都不欠了：文件追上这一版或更新的一版就为 true，期间又改过的以后来的为准。 */
    async landed(v) {
      const { failures } = this;
      const answer = () => {
        if (v > this.lost.was && v <= this.lost.to) return false;
        if (this.onDisk.v >= v) return true;
        if (this.readOnly) return false; // 只能看了，dirty 空着是不管了，不是都写进去了
        if (this.dirty.size === 0) return true;
        return this.closed || this.finalVersion === this.version || this.failures > failures || this.diskProblem ? false : undefined;
      };
      this.enqueue(() => this.writeBack()).catch(() => {});
      let timer;
      const expired = new Promise((resolve) => { timer = clock.setTimeout(() => resolve(false), landMs); });
      let wake;
      try {
        for (;;) {
          const now = answer();
          if (now !== undefined) return now;
          const turn = new Promise((resolve) => { wake = resolve; });
          this.watchers.add(wake);
          if (await Promise.race([turn, expired]) === false) return answer() ?? false;
        }
      } finally {
        this.watchers.delete(wake);
        clock.clearTimeout(timer);
      }
    }

    // 助手写完等写进文件再回答，回执带 landed；没等到的多一句 note：只能看了的说为什么写不进去。
    async told(receipt, v, closing = false) {
      if (!closing && !this.closed && await this.landed(v)) return { ...receipt, landed: true };
      return { ...receipt, landed: false, note: this.readOnly?.message ?? (v <= this.lost.to ? replacedNote(v) : NOT_YET) };
    }

    // ---- 盖掉 Board 的几处 ----

    // 还没记上的、读不出来的，每次核对都再试一次。
    async verifyDisk() {
      if (this.readOnly || this.unread()) return this.syncFromDisk();
      const answer = await super.verifyDisk();
      if (this.arrivals.length > 0) await this.takeArrivals();
      return answer;
    }

    // 一时读不出：指纹没变也要再读。
    unread() {
      return ['read_failed', 'outside_workspace'].includes(this.diskProblem?.code);
    }

    // 一时读不出的隔一会儿再读：不在了、坏了的等它有动静。
    async syncFromDisk() {
      const answer = await super.syncFromDisk();
      if (this.unread()) this.again(() => this.syncFromDisk());
      return answer;
    }

    // 磁盘的毛病另记一份：别的事办完了报「没毛病」（logProblem），不许把它冲掉。
    setProblem(problem) {
      if (DISK_TROUBLE.has(problem?.code)) this.diskProblem = problem;
      super.setProblem(problem);
      this.rouse();
    }

    async retryLog() {
      if (this.readOnly !== NEWER_PROBLEM) await super.retryLog();
    }

    // 版本号只有读得出记录时才有；读不出的已经是只看不改，不拿现在的样子补记一版。
    async ensureHistory() {
      if (this.version === null) throw new Error('版本记录读不了');
    }

    logProblem() {
      if (this.diskProblem) return this.diskProblem;
      if (this.readOnly) return this.readOnly;
      if (this.arrivals.length > 0) return { code: 'log_failed', message: '文件被外面换了，还没记进版本记录：先不换过来，隔一会儿再试' };
      return this.viewOnly ?? this.trouble;
    }

    async write(writes, options) {
      this.assertKnownHistory();
      const receipt = await super.write(writes, options);
      return options?.actor === 'agent' && options.waitForLanding !== false ? this.told(receipt, receipt.version) : receipt;
    }

    checkRestoreVersion(history, version) {
      super.checkRestoreVersion(history, version);
      if (gapsOf(history, version).length > 0) throw new BufferError('bad_file', `版本记录缺了一截，第 ${version} 版拼不出来，没有恢复`);
    }

    async restore(options) {
      this.assertKnownHistory();
      const answer = await super.restore(options);
      return options.actor === 'agent' && answer.version !== null ? this.told(answer, answer.version) : answer;
    }

    // 等到手上这一次、和它带出来的都办完。没写成的不等下一次重试。
    async flush() {
      await this.enqueue(() => this.writeBack());
      while (this.rendering) await this.rendering;
    }

    cleanMatter(idle, partsOnly = false) {
      return matter.clean(this.id, idle, {
        partsOnly,
        busy: (path) => activeParts.has(path),
        madeBusy: () => this.format.busy?.(matter.made(this.id)),
      });
    }

    async release(use) {
      if (this.arrivals.length > 0) await this.takeArrivals();
      await this.writeBack();
      if (this.rendering || this.arrivals.length > 0) return this.touch();
      await super.release(use);
      if (this.closed && this.readOnly !== NEWER_PROBLEM) await this.cleanMatter(() => !isLoaded(this.id)).catch((error) => console.warn(`没清成（${nameOf(this.meta)}）：${error.message}`));
    }

    close() {
      this.renderAbort?.abort();
      clock.clearTimeout(this.retryTimer);
      super.close();
      this.rouse();
    }

    /**
     * 模块要关：手上这一次最多等 closeMs，回答写完没有。关也排在队里：队里正做着的那一段（收尾、收外面换上的）做完了才关，
     * 所以回答以后工作目录、版本记录、欠账的标记都不会再动。队外还在算的那张图算完了也交不回来，临时文件它自己删。
     */
    async shut() {
      let timer;
      await Promise.race([this.flush().catch(() => {}), new Promise((resolve) => { timer = clock.setTimeout(resolve, closeMs); })]);
      clock.clearTimeout(timer);
      const written = () => this.dirty.size === 0 && this.arrivals.length === 0;
      return this.enqueue(() => {
        const done = written();
        this.close();
        return done;
      }).catch(written); // 排着的时候已经放掉了（空闲释放）
    }
  };
}
