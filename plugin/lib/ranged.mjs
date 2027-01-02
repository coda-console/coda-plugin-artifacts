// 按段读原件的成品格式（formats/index.mjs 的 ranged）在缓冲层里的那一份：原件几百兆，哪一处都不整份读进内存。见 docs/module-api.md 第 22 节「按段读原件」。
// 记版本、换内存、出图、写回都是 Derived 的（derived.mjs），队列、监听是 Board 的（buffer.mjs）；这里只换四件事：
// - 怎么读：抄出不会变的一份、照它算摘要；和自己最后读到、写出的是同一份就不抄。给格式的是 Source（matter.mjs 的 sourceOf），不是字节。
// - 怎么认：可以慢、可以叫停；认完再看一眼，文件换了就作废重来。格式要读旁边的文件，经这里递的 beside（files.mjs）。
// - 怎么等：外面动过就等静下来，不管手上有没有欠着的；没有「到点硬读」；等够了还在写，写和恢复照实说没写。
// - 谁来收拾：抄出来的那几份，收下的改名成原料，别的办完一件就删，关的时候全删。
// 盖掉 Derived、Board 的都是有意的（test/derived-ranged.test.mjs 有一张单子）。
import { unlinkSync } from 'node:fs';
import { rm, stat } from 'node:fs/promises';
import { BufferError } from './errors.mjs';
import { besideOf, confine, isAbsent } from './files.mjs';
import { hashOf, sourceOf, stampOfStats } from './matter.mjs';

/** 外面动过的，文件指纹静满这么久才去抄、去取摘要。 */
export const RANGED_QUIET_MS = 1000;
const OPEN_TRIES = 4; // 载入时读几回还在变就不读了

// 带 halted：认到一半被叫停了，不是内容有毛病（derived.mjs 看它往外抛，什么都不记）。
const shuttingDown = () => Object.assign(new BufferError('unavailable', '插件正在关闭'), { halted: true });

/**
 * `halt`：模块在关的 signal。`statKey`、`LATER`、`MISSING`：buffer.mjs 的。`quietMs`、`clock` 测试可以换。
 */
export function rangedBoard(Derived, { matter, clock, halt, statKey, LATER, MISSING, quietMs = RANGED_QUIET_MS }) {
  const looks = new WeakMap(); // Source → 认它的那一下：同一份只认一回

  // `parse` 可以很慢、可以是异步的。模块在关就不等它，认出来的不算；signal 也递给它，好停掉自己起的进程。
  const look = (format, source, meta) => new Promise((resolve, reject) => {
    const off = () => reject(shuttingDown());
    if (halt.aborted) return off();
    halt.addEventListener('abort', off, { once: true });
    new Promise((done) => done(format.parse(source, { signal: halt, beside: besideOf(meta) }))).then(resolve, reject).finally(() => halt.removeEventListener('abort', off));
  });

  // 先抄出不会变的一份（matter.mjs 的 pin），摘要照它算，parse 也读它——读的当口外面换了、接着写，摘要和内容照样说的是同一份。
  // 抄的前后文件身份不一样是正在写（stable 为假），这次不认。
  async function pinned(id, path, { ceiling }) {
    const gone = { text: null, key: MISSING, after: MISSING, stable: true };
    let info, copy;
    try {
      info = await stat(path, { bigint: true });
      if (ceiling && info.size > ceiling.bytes) throw Object.assign(new BufferError('bad_file', ceiling.problem), { key: statKey(info) });
      copy = await matter.pin(id, path);
    } catch (error) {
      if (await stat(path).then(() => false, isAbsent)) return gone; // 抄到一半被删了的，系统报什么的都有
      throw error;
    }
    const key = statKey(info), stamp = stampOfStats(info);
    const now = await stat(path, { bigint: true }).catch(() => null);
    if (now === null || stampOfStats(now) !== stamp) {
      await rm(copy, { force: true });
      return { text: null, key, after: now ? statKey(now) : MISSING, stable: false };
    }
    return { text: sourceOf(copy, await hashOf(copy), Number(info.size)), key, after: key, stable: true, stamp };
  }

  return class Ranged extends Derived {
    constructor(parts) {
      super(parts);
      const { text, stamp } = parts.read;
      this.quietMs = quietMs;
      this.pins = new Set([text.path]); // 抄出来的那几份（路径）
      this.known = { stamp, hash: text.hash }; // 最后读稳、写出的那一份 { stamp（文件身份）, hash }：没动过的不再抄、不再算
      this.skipped = false; // 模块在关，有一份没认完：内存不是文件的样子，这之后的写不收
    }

    // ---- 怎么读 ----

    /** 载入时的头一份：读稳、认出来，认完文件还是那一份才算；中途换过、正在写的，等一下重读。 */
    static async read(id, path, format, meta) {
      for (let tries = 1; ; tries += 1) {
        const read = await pinned(id, path, format);
        if (read.stable) {
          if (read.text === null) return read;
          let parsed;
          let failed = null;
          try {
            parsed = await look(format, read.text, meta);
          } catch (error) {
            failed = error;
          }
          const same = !halt.aborted && await stat(path, { bigint: true }).then(statKey, () => MISSING) === read.key;
          if (same && failed === null) return { ...read, parsed };
          await rm(read.text.path, { force: true });
          if (same) throw failed;
        }
        if (halt.aborted) throw shuttingDown();
        if (tries >= OPEN_TRIES) throw new BufferError('bad_file', '文件正在被写，先不读');
        await new Promise((resolve) => clock.setTimeout(resolve, quietMs));
      }
    }

    // 就是手上这一份的只看身份；别的抄出来一份、算摘要。
    async readDisk() {
      await confine(this.meta);
      if (!this.readOnly && this.arrivals.length === 0 && this.known.hash === this.diskHash) {
        const info = await stat(this.absolute, { bigint: true }).catch(() => null);
        if (info && stampOfStats(info) === this.known.stamp) {
          const key = statKey(info);
          return { text: { hash: this.diskHash }, key, after: key, stable: true };
        }
      }
      const read = await pinned(this.id, this.absolute, this.format);
      if (read.stable && read.text !== null) {
        this.pins.add(read.text.path);
        this.known = { stamp: read.stamp, hash: read.text.hash };
      }
      return read;
    }

    async original(key) {
      const held = await matter.hold(this.id, key);
      return held && this.pieceFor(key, held);
    }

    pieceFor(key, { path, size }) {
      return sourceOf(path, key, size);
    }

    // 记下自己写的这一份是什么：监听到它的时候不用再整份抄出来算。
    async wrote(job, made) {
      const info = await stat(this.absolute, { bigint: true }).catch(() => null);
      if (info && statKey(info) === this.seenKey) this.known = { stamp: stampOfStats(info), hash: made.hash };
      return super.wrote(job, made);
    }

    // ---- 怎么认 ----

    recognize(source) {
      if (!looks.has(source)) looks.set(source, look(this.format, source, this.meta));
      return looks.get(source);
    }

    // 先认完、看清还是那一份，再照平常收。认的当口底已经作废（正在画的停下来），heldKey 留着旧的：认到一半作废的，
    // 之后要写的那一步看得出文件动过，不盖它。
    async reconcile(source) {
      if (source !== null && !this.already(source.hash)) {
        if (this.seenKey !== this.heldKey) this.newBase();
        await this.recognize(source).catch(() => {}); // 认不出的由下面照平常说
        if (halt.aborted) {
          this.skipped = true;
          return;
        }
        // 认完文件已经不是这一份的，这次不算（认不出也不算数），等静下来照新的重读。
        const now = await this.statNow();
        if (now !== this.seenKey) return this.hold(now);
      }
      return super.reconcile(source);
    }

    // 又换了不在这里认（认得慢、可能正写着）：照平常核对那条路等静下来收。
    async glance() {
      if (await this.statNow() !== this.seenKey) this.scheduleSync(false);
    }

    // 模块在关：外面换上的不认、不记，下次打开再说。
    async keep(one) {
      if (halt.aborted) throw shuttingDown();
      return super.keep(one);
    }

    async admissible() {
      if (this.skipped) throw shuttingDown();
      return super.admissible();
    }

    // ---- 怎么等 ----

    // 有没有要保的改动都等：边写边取摘要是白算。
    async unsettled() {
      this.notice(await this.statNow());
      return Boolean(this.stirred) && !this.due();
    }

    settled(task) {
      return this.patiently(async () => ((await this.unsettled()) ? LATER : task()));
    }

    // 没静下来就不取摘要，不设上限（等着的另有 patiently 的上限，到了记在 late 上）。
    bound() {}

    trusted(read) {
      return read.stable;
    }

    async syncFromDisk() {
      if (halt.aborted) return;
      const answer = await super.syncFromDisk();
      return answer === LATER && this.late ? undefined : answer; // 等够了还在写：这一趟算了，静下来接着办
    }

    // 等够了还在写：不拿旧内容收这一批，照实说。
    postpone(key) {
      if (this.late) throw new BufferError('unavailable', '外面正在写这份文件，什么也没写');
      return super.postpone(key);
    }

    // 先把外面的认完再写：照旧底画几百兆，画完才发现换过，白画。
    async resume() {
      if (await this.verifyDisk() === LATER) return LATER;
      return this.dirty.size > 0 ? this.writeBack() : undefined;
    }

    async startWrite() {
      if (await this.unsettled()) return this.putOff(); // 外面正写着：静下来认完再画
      if (halt.aborted && await this.statNow() !== this.heldKey) return; // 模块在关，外面换上的不认了：画完也换不上
      return super.startWrite();
    }

    // ---- 谁来收拾 ----

    // 还没记上的几份各指着自己那一份，别的删掉。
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

    // 读到时就抄出来一份了，改名收下：外面之后再换，这一份也还在。
    async collect(one) {
      await matter.keepAs(this.id, one.bytes);
    }

    // 载入不在队里，自己收拾；没载入成的一份不留。
    async recover(...given) {
      if (this.ready) return super.recover(...given);
      let opened = false;
      try {
        const answer = await super.recover(...given);
        opened = answer !== false;
        return answer;
      } finally {
        this.sweepPins(!opened);
      }
    }

    // 一件办完，没人要的当场删，下一件开始之前删完。
    enqueue(task) {
      const next = super.enqueue(task);
      this.queue = this.queue.then(() => this.sweepPins());
      return next;
    }

    close() {
      this.sweepPins(true);
      super.close();
    }
  };
}
