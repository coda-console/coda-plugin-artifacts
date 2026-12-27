// 成品的格式（formats/index.mjs 的 derived）在缓冲层里的那一份：工作目录里的文件是照文档算出来的，从文件读不回文档。见 docs/module-api.md 第 22 节。
// 队列、版本、事件、监听都用 Board 的；这里换掉的是「认文件、外面动了文件、写回」三件。别的格式不经过这里。
// - 认：读到一份字节，先拿哈希问版本记录是照哪一版写的（history.mjs 的 prints）。问得到用那一版的文档，问不到当一张平图。
//   那一版读不出来（记录缺了、原料没了）：当平图给人看，只看不改。
// - 外面动了文件：整份换，不合并。先存原图、记进版本记录，记上了才换内存；记不上就先不换，隔一会儿再来。
// - 名字和 Board 撞上的都是有意盖掉的（test/derived.test.mjs 有一张单子）。
import { randomBytes } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { compact } from './blobs.mjs';
import { changedPaths } from './changed-paths.mjs';
import { BufferError } from './errors.mjs';
import { sha256, writeMeta } from './files.mjs';
import { WRITTEN, compactStateAt, readHistory, stateAt } from './history.mjs';

/** 没做成的隔多久再试，一次比一次久。 */
export const RETRY_MS = [5000, 30_000, 120_000];

/**
 * `matter`：大块内容（matter.mjs）。`identityOf`、`sameFile`、`documentHash`：buffer.mjs 的。`retryMs`、`clock` 测试可以换。
 */
export function derivedBoard(Board, { state, matter, clock, identityOf, sameFile, documentHash, retryMs = RETRY_MS }) {
  return class Derived extends Board {
    constructor(parts) {
      super(parts);
      this.ready = false; // 头一次载入做完了：之前换内存不用推事件
      this.gen = 0; // 磁盘上那份底的代数，只增不减：换走又换回同一份字节也算变过
      this.heldKey = null; // 现在这份底对应的 stat 指纹（自己改名引起的核对不算变过）
      this.onDisk = { hash: null, v: 0 }; // 磁盘上那份字节是照哪一版写的
      this.arrivals = []; // 外面换上来、读到了、还没记进版本记录的：{ hash, bytes, documents（当平图读出来的）, first?, load? }，按先后
      this.ahead = null; // 版本记录比内存走在前面的那一段：{ v, documents, compacted?, lines, lost, was }，平时没有
      this.readOnly = null; // 只看不改的原因（文件状态的 problem）
      this.due = false; // 磁盘上这份原图还没留底，第一次改之前要留
      this.retryTimer = null;
      this.tries = 0; // 连着没做成几次了
    }

    // ---- 认 ----

    piecesOf(documents) {
      return [...documents.values()].flatMap((data) => this.format.pieces(data));
    }

    // 版本 `v` 的文档，缺一样都抛出。`hash`：磁盘上现在这份字节，它自己就是原料的不算缺。
    async whole(history, v, hash) {
      if (history.versions.filter((one) => one.v <= v).length !== v) throw new BufferError('bad_file', `版本记录缺了一截，第 ${v} 版拼不出来`);
      const documents = await stateAt(state, this.id, v, history);
      for (const [path, data] of documents) {
        const reason = this.format.validate(path, data, data);
        if (reason !== undefined) throw new BufferError('bad_file', reason);
      }
      const lost = (await matter.missing(this.id, this.piecesOf(documents))).filter((key) => key !== hash);
      if (lost.length > 0) throw new BufferError('bad_file', `第 ${v} 版用到的 ${lost.length} 块原料不在了`);
      return documents;
    }

    // 最后知道的磁盘：照哪一版写的、什么字节。平时是最后一个写回标记；后面还有一次「打算写」的，看它写成了没有。
    async lastHeld(history, hash) {
      const mark = history.written ?? { hash: null, v: 0 };
      const { intent } = history;
      if (intent === null) return mark;
      const planned = { hash: intent.hash, v: intent.v };
      if (hash === intent.hash) return planned;
      const file = intent.temp === undefined ? null : identityOf(await stat(this.absolute, { bigint: true }).catch(() => null));
      // 还是那个临时文件，后来就地改过；或字节是写之前的、文件却不是原来那个：都是写成了以后又被外面动过。
      return file !== null && (file.ino === intent.temp || (hash === mark.hash && !sameFile(file, intent.was))) ? planned : mark;
    }

    /** 从版本记录恢复到最后知道的样子，再和磁盘上这份（`bytes`）对。只看不改的时候每次核对都重来一遍。 */
    async recover(bytes) {
      const hash = sha256(bytes);
      const { documents: flat } = this.format.parse(bytes);
      this.heldKey = this.seenKey;
      this.gen += 1;
      this.arrivals = [];
      this.ahead = null;
      try {
        await this.recall(bytes, hash, flat);
      } finally {
        this.ready = true;
      }
    }

    async recall(bytes, hash, flat) {
      let history;
      try {
        history = await readHistory(state, this.id, this.format);
      } catch (error) {
        return this.lookOnly({ hash, documents: flat }, `版本记录读不了（${error.message}）`);
      }
      this.adopt(history);
      this.lastMark = history.written;
      const held = await this.lastHeld(history, hash);
      this.synced = held.v > 0 ? held : null;
      if (held.hash !== hash) {
        // 没开着的时候外面换过（头一次打开也是）：先回到最后那一版，再照外面换了办。那一版读不出来的，拿记录里的样子算差别。
        this.onDisk = held;
        const latest = history.head > 0 ? await this.whole(history, history.head, null).catch(() => null) : new Map();
        this.ahead = { v: history.head, documents: latest ?? await compactStateAt(state, this.id, history.head, history), compacted: latest === null, lines: [], lost: null, was: held.v };
        if (latest !== null && history.head > 0) this.show(latest);
        this.base = this.persisted(this.documents);
        this.dirty = new Set();
        this.diskHash = held.hash;
        this.readOnly = null;
        this.arrivals.push({ hash, bytes, documents: flat, load: true, first: history.head === 0 });
        return this.takeArrivals();
      }
      const v = history.prints.get(hash) ?? held.v;
      let latest;
      let base;
      try {
        latest = await this.whole(history, history.head, hash);
        base = v === history.head ? latest : await this.whole(history, v, hash);
      } catch (error) {
        return this.lookOnly({ hash, documents: flat }, error.message);
      }
      this.onDisk = { hash, v };
      this.synced = this.onDisk;
      this.diskHash = hash;
      this.readOnly = null;
      this.show(latest);
      this.base = new Map(base);
      if (this.piecesOf(base).includes(hash) && (await matter.missing(this.id, [hash])).length > 0) this.due = !(await this.keepOriginal(hash, true).catch(() => false)) || this.due;
      this.setProblem(this.logProblem());
      this.scheduleWrite();
      await this.markIfSynced();
    }

    // 内存换成 `documents`（只在内存里的文档不动），推 change；回答改了哪些 [{ path, before, after }]。
    show(documents, actor = 'external') {
      const now = this.persisted(this.documents);
      const moved = changedPaths(now, documents).map((path) => ({ path, before: now.get(path) ?? null, after: documents.get(path) ?? null }));
      for (const { path, after } of moved) after === null ? this.documents.delete(path) : this.documents.set(path, after);
      if (moved.length > 0 && this.ready) {
        this.emit({
          type: 'change', actor, session: null, origin: null, version: this.version,
          changes: Object.fromEntries(moved.map(({ path, after }) => [path, after])), hashes: Object.fromEntries(moved.map(({ path, after }) => [path, documentHash(after)])),
        });
      }
    }

    // 只看不改：给人看磁盘上那张平图。什么都不记：记成新的一版，以后就再也认不出它的图层了。
    lookOnly({ hash, documents }, reason) {
      this.readOnly = { code: 'read_only', message: `${this.format.labels.file}的图层读不出来，先只能看、不能改：${reason}` };
      this.gen += 1;
      this.ahead = null;
      this.diskHash = hash;
      this.show(documents);
      this.base = new Map(documents);
      this.dirty = new Set();
      this.setProblem(this.logProblem());
    }

    // ---- 外面动了文件 ----

    async reconcile(bytes) {
      if (this.seenKey !== this.heldKey) this.gen += 1;
      this.heldKey = this.seenKey;
      if (bytes === null) return this.setProblem({ code: 'missing', message: '文件不在了，先不写进文件' });
      const hash = sha256(bytes);
      if (!this.readOnly && hash === (this.arrivals.at(-1)?.hash ?? this.diskHash)) {
        if (this.arrivals.length > 0) return this.takeArrivals();
        this.setProblem(this.logProblem());
        return this.scheduleWrite(); // 不在了又回来的：欠着的接着写
      }
      let documents;
      try {
        ({ documents } = this.format.parse(bytes));
      } catch (error) {
        return this.setProblem({ code: error.code ?? 'bad_file', message: error.message, ...(error.tooLarge ? { tooLarge: error.tooLarge } : {}) });
      }
      if (this.readOnly) return this.recover(bytes);
      this.arrivals.push({ hash, bytes, documents });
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
      if (last) await this.swap(last.hash);
      if (seen?.unreadable) this.lookOnly(seen, seen.unreadable);
      this.setProblem(this.logProblem());
      if (failed) this.again(() => this.takeArrivals());
    }

    // 隔一会儿再来一次，排在队里。
    again(task) {
      clock.clearTimeout(this.retryTimer);
      const wait = retryMs[Math.min(this.tries, retryMs.length - 1)];
      this.tries += 1;
      this.retryTimer = clock.setTimeout(() => this.enqueue(task).catch(() => {}), wait);
    }

    // 换内存之前再看一眼磁盘：又是别的字节就也收下。不在了、读到一半的留给下一次核对。
    async glance(hash) {
      try {
        if (await this.statNow() === this.seenKey) return;
        const { text: bytes, key } = await this.readDisk();
        if (bytes === null) return this.scheduleSync(false);
        const now = sha256(bytes);
        if (now !== hash) this.arrivals.push({ hash: now, bytes, documents: this.format.parse(bytes).documents });
        this.seenKey = key;
      } catch {
        this.scheduleSync(false);
      }
    }

    // 外面换上来的一份记成一版。认得但读不出来的什么都不记，回答原因；记不上抛出。
    async keep(one) {
      const history = await readHistory(state, this.id, this.format);
      const from = history.prints.get(one.hash);
      let { documents } = one;
      if (from !== undefined) {
        try {
          documents = await this.whole(history, from, one.hash);
        } catch (error) {
          return error.message;
        }
      }
      if (this.piecesOf(documents).includes(one.hash)) {
        this.due = false;
        if (!(one.first && await this.keepOriginal(one.hash, true))) await matter.put(this.id, one.bytes);
      }
      const head = this.ahead ?? { v: this.version, documents: this.persisted(this.documents), lines: [], lost: null, was: this.onDisk.v };
      const after = head.compacted ? new Map([...documents].map(([path, data]) => [path, compact(data)])) : documents;
      const at = new Date().toISOString();
      const paths = changedPaths(head.documents, after);
      const v = head.v + (paths.length > 0);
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
      await this.record([...lines, ...said, { type: WRITTEN, ...mark }], { advance: false });
      this.lastMark = this.synced = this.onDisk = mark;
      this.ahead = { v, documents, lines: [...head.lines, ...lines], lost: head.lost ?? lost, was: head.was };
      return undefined;
    }

    // 记上了的换进内存。改内存、版本号前进、推事件在同一段同步代码里。
    async swap(hash) {
      const { documents, lines, lost, was } = this.ahead;
      this.ahead = null;
      this.tries = 0;
      this.gen += 1;
      this.heldKey = this.seenKey;
      this.diskHash = hash;
      this.readOnly = null;
      this.advance(lines);
      if (lost !== null) {
        const stale = ({ v }) => v > was && v <= lost;
        this.forgetWrites(stale);
        for (const [writeId, { value }] of this.receipts) if (value && stale({ v: value.version })) this.dropReceipt(writeId);
      }
      this.show(documents);
      this.base = new Map(documents);
      this.dirty = new Set();
      const net = new Map();
      for (const { path, before, after } of lines) net.set(path, { path, before: net.has(path) ? net.get(path).before : before, after });
      this.committed([...net.values()], this.version);
      if (lost !== null) this.emit({ type: 'conflict', path: null, id: null, version: lost, message: `文件被外面换了，你刚才的改动在第 ${lost} 版` });
      this.emit({ type: 'saved', hash });
      await writeMeta(state, { ...this.meta, hash });
      await this.checkpointIfDue();
      this.scheduleWrite();
    }

    // 磁盘上这份原图留一份。`cheap`：只在不占地方时留，不行就记着欠，第一次改之前再留。回答留的是不是 `hash` 这一份（欠着也算办了）。
    async keepOriginal(hash, cheap) {
      const key = await matter.putFile(this.id, this.absolute, { cheap });
      this.due = key === null;
      return key === null || key === hash;
    }

    // ---- 只看不改、外面换了还没记上：哪个入口都不收 ----

    async admissible() {
      if (this.arrivals.length > 0) await this.takeArrivals();
      if (this.readOnly) throw new BufferError('read_only', this.readOnly.message);
      if (this.arrivals.length > 0) throw new BufferError('log_failed', '文件被外面换了，还没记进版本记录，什么也没写');
    }

    async syncDisk() {
      const answer = await super.syncDisk();
      await this.admissible();
      return answer;
    }

    async apply(writes, options) {
      await this.admissible();
      return super.apply(writes, options);
    }

    /** 一批写算好了、还没记（Board 的 apply 来问）：`next` 是 路径 → 写后的值。不收就抛出。 */
    async admit(next) {
      const changed = [...next].filter(([path, data]) => this.format.isPersisted(path) && documentHash(data) !== documentHash(this.documents.get(path)));
      if (changed.length === 0) return;
      const fresh = changed.flatMap(([path, data]) => {
        const had = new Set(this.documents.has(path) ? this.format.pieces(this.documents.get(path)) : []);
        return data === null ? [] : this.format.pieces(data).filter((key) => !had.has(key));
      });
      const absent = (await matter.missing(this.id, fresh)).filter((key) => !(this.due && key === this.diskHash));
      if (absent.length > 0) throw new BufferError('missing_pieces', `有 ${absent.length} 块内容还没交上来，整批没有写入：${absent.join('、')}`);
      if (this.due && !(await this.keepOriginal(this.diskHash, false))) {
        this.due = true;
        this.scheduleSync(true);
        throw new BufferError('conflict', '文件刚被外面换了，整批没有写入');
      }
    }

    // ---- 盖掉 Board 的几处 ----

    async verifyDisk() {
      return this.readOnly ? this.syncFromDisk() : super.verifyDisk();
    }

    // 版本号只有读得出记录时才有；读不出的已经是只看不改，不拿现在的样子补记一版。
    async ensureHistory() {
      if (this.version === null) throw new Error('版本记录读不了');
    }

    logProblem() {
      if (this.readOnly) return this.readOnly;
      if (this.arrivals.length > 0) return { code: 'log_failed', message: '文件被外面换了，还没记进版本记录：先不换过来，隔一会儿再试' };
      return null;
    }

    // 欠不欠按文档比，不按改过没有：改了又改回去就不欠。
    scheduleWrite() {
      this.dirty = new Set(changedPaths(this.base, this.persisted(this.documents)));
    }

    async writeBack() {}

    close() {
      clock.clearTimeout(this.retryTimer);
      super.close();
    }
  };
}
