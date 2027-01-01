// 大块内容另存的一格：文档里放不下的整块字节，文档里只写编号。只有成品的格式（formats/index.mjs 的 derived）用。见 docs/module-api.md 第 21 节。
// - 原料 files/<编号>/matter/<sha256>：编号就是内容的哈希。丢了找不回，存的时候等真的落盘。
// - 算出来的 files/<编号>/made/<madeKey>：编号由「做法、照着哪几块、算法版本」定，同样的算法算出来一样，随时能清、能重算。
// 都是先写临时文件再改名：看得到的一定是完整的。名字后面带 .part 的是还没交完的。
import { execFile } from 'node:child_process';
import { closeSync, constants, createReadStream, openSync, readSync, statSync, unlinkSync, utimesSync } from 'node:fs';
import { appendFile, chmod, copyFile, mkdir, readdir, readFile, rename, rm, stat, statfs, utimes, writeFile } from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { BufferError } from './errors.mjs';
import { fileDir, sha256 } from './files.mjs';
import { settle } from './jsonl.mjs';

/** 页面一次最多交多少字节。 */
export const MAX_PIECE = 1_048_576;
/** 一块最大多少字节。 */
export const MAX_MATTER = 268_435_456;
/** 没用到的原料、没交完的，放多久才清。 */
export const KEEP_MS = 86_400_000;
/** 所有文件共用的那一格最多占多少；超了从最久没用的删起，刚用过一分钟内的不删。 */
export const SHARED_MOST = 200 * 1024 ** 2;
const FRESH_MS = 60_000;
/** 每存进这么多份清一次。 */
const SWEEP_EVERY = 20;

const KEY = /^[0-9a-f]{64}$/;
const KEYS = /[0-9a-f]{64}/g;
const UPLOAD = /^[0-9A-Za-z-]{8,64}$/;
const PART = '.part';
const absent = (error) => (error.code === 'ENOENT' ? null : Promise.reject(error));

/** 算出来的那一块的编号：`how` 做法、`from` 照着哪几块（按先后）、`by` 算法版本。 */
export const madeKey = ({ how, from, by }) => sha256(JSON.stringify([how, from, by]));

const APFS = 26; // statfs 的类型号

/**
 * 写时复制：不占地方、不真的抄。做不到（系统、磁盘不支持，不在一块盘上）回答 false。
 * macOS 上 Node 的 copyFile 不做这件事（FICLONE_FORCE 回 ENOSYS，FICLONE 是真抄一份），用系统的 cp -c；它做不到时会悄悄改成真抄，所以先看是不是同一块 APFS。
 */
async function clone(from, to) {
  if (process.platform === 'darwin') {
    const dir = dirname(to);
    const [one, other, { type }] = await Promise.all([stat(from), stat(dir), statfs(dir)]);
    if (one.dev !== other.dev || type !== APFS) return false;
    await promisify(execFile)('/bin/cp', ['-c', from, to]);
  } else {
    const done = await copyFile(from, to, constants.COPYFILE_FICLONE_FORCE).then(() => true, (error) => (error.code === 'ENOENT' ? Promise.reject(error) : false));
    if (!done) return false;
  }
  return true;
}

/** 先试写时复制。只许廉价留底时，复制不了就回答 false。 */
export async function copyOriginal(from, to, { cheap = false } = {}) {
  if (await clone(from, to)) return true;
  if (cheap) return false;
  await copyFile(from, to);
  return true;
}

// 文件的身份：动过内容、换过文件的一定不一样（改完把修改时间改回去的，状态改变时间也变了）。没有为 null。
export async function stampOf(path) {
  const info = await stat(path, { bigint: true }).catch(absent);
  return info ? stampOfStats(info) : null;
}
export const stampOfStats = (info) => [info.size, info.dev, info.ino, info.mtimeNs, info.ctimeNs].join(' ');
const sizeIn = (stamp) => Number(stamp.split(' ')[0]);

export async function hashOf(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

/**
 * 整份不进内存的一块内容（格式声明了 ranged 的，formats/index.mjs）：大小、摘要、按段取。`path` 给要整份流着读的（起进程转码之类）。
 * `read(at, length)` 是同步的，只拿来读目录、清单这些小块；过了末尾的给剩下的。
 */
export const sourceOf = (path, hash, size) => ({
  path, hash, size,
  read(at, length) {
    const bytes = Buffer.alloc(Math.max(0, Math.min(length, size - at)));
    const handle = openSync(path, 'r');
    try {
      let filled = 0;
      for (let more = -1; more !== 0 && filled < bytes.length; filled += more) more = readSync(handle, bytes, filled, bytes.length - filled, at + filled);
      return bytes.subarray(0, filled);
    } finally {
      closeSync(handle);
    }
  },
});

/** 临时文件就位：落盘、改名。同一个编号已经有了也换上，坏了的那份跟着修好。 */
async function place(from, dir, key) {
  await settle(from);
  await rename(from, join(dir, key));
  return key;
}
const temp = () => `${randomBytes(12).toString('hex')}${PART}`;

/**
 * 放算出来的一格，给算图的进程直接往里写（image/desk.mjs）：
 * - `has(编号)`：在不在；`path(编号)`：在哪儿。
 * - `take([编号…], 写)`：给 `写` 几个临时文件的路径，写完一起就位，回 `写` 的回答；没写成一个不留。
 */
export const shelfAt = (dir) => ({
  dir,
  path: (key) => join(dir, key),
  has: (key) => stat(join(dir, key)).then(() => true, absent).then(Boolean),
  async take(keys, write) {
    await mkdir(dir, { recursive: true });
    const paths = keys.map(() => join(dir, temp()));
    try {
      const answer = await write(paths);
      await Promise.all(paths.map((path, i) => place(path, dir, keys[i])));
      return answer;
    } finally {
      await Promise.all(paths.map((path) => rm(path, { force: true }).catch(() => {})));
    }
  },
});

/**
 * 状态目录最上面共用的 `made/`：白板卡面要的图（faces.mjs、formats/image.mjs）。不属于哪一份文件，所以白板上看一眼不多出那个文件的状态目录；
 * 随时能清，清掉了卡面自己画回来。文件的修改时间就是上回用到它的时候：问到在、要它的路径都算新。
 */
export function sharedMade(state, { most = SHARED_MOST, now = Date.now } = {}) {
  const dir = join(state, 'made'), shelf = shelfAt(dir);
  let stored = 0;
  const touch = (path) => {
    const at = new Date(now());
    try {
      utimesSync(path, at, at);
    } catch {
      // 刚被清掉了：用的那头会发现不在
    }
  };
  /** 清一次：超了从最久没用的删起；半路停下留的临时文件放满一天才删。 */
  async function sweep() {
    const names = await readdir(dir).catch(absent) ?? [];
    const found = [];
    for (const name of names) {
      const path = join(dir, name);
      const info = await stat(path).catch(absent);
      if (!info?.isFile()) continue;
      if (KEY.test(name)) found.push({ path, size: info.size, used: info.mtimeMs });
      else if (name.endsWith(PART) && now() - info.mtimeMs >= KEEP_MS) await rm(path, { force: true });
    }
    let total = found.reduce((sum, one) => sum + one.size, 0);
    for (const one of found.sort((a, b) => a.used - b.used)) {
      if (total <= most) return;
      // 从看到删中间没有等待：刚被人要过的不会删掉。
      const info = statSync(one.path, { throwIfNoEntry: false });
      if (!info || now() - info.mtimeMs < FRESH_MS) continue;
      unlinkSync(one.path);
      total -= one.size;
    }
  }
  return {
    dir,
    sweep,
    path(key) {
      const path = shelf.path(key);
      touch(path);
      return path;
    },
    async has(key) {
      const there = await shelf.has(key);
      if (there) touch(shelf.path(key));
      return there;
    },
    async take(keys, write) {
      const answer = await shelf.take(keys, write);
      for (const key of keys) touch(shelf.path(key));
      if ((stored += keys.length) >= SWEEP_EVERY) {
        stored = 0;
        await sweep().catch(() => {}); // 清不成不误画卡面
      }
      return answer;
    },
  };
}

export function matterFor(state, { now = Date.now } = {}) {
  const dirOf = (id, kind) => join(fileDir(state, id), kind);
  const lines = new Map(); // 还在交的：临时文件 → 排在最后的一下
  const sound = new Map(); // 核过、字节对得上编号的原料：路径 → 那时的文件身份

  /** 把 `fill(临时文件)` 写出来的收下；`key` 不给就用内容的哈希。没收成不留临时文件。 */
  async function take(dir, fill, key) {
    await mkdir(dir, { recursive: true });
    const path = join(dir, temp());
    try {
      await fill(path);
      return await place(path, dir, key ?? await hashOf(path));
    } catch (error) {
      await rm(path, { force: true }).catch(() => {});
      throw error;
    }
  }

  /**
   * 「这块原料有」只由这里说：文件在，而且字节对得上编号。有就回答 { path, size, bytes? }，没有、坏了都是 null。
   * 核过的照文件身份记着，没动过不重算；`bytes` 要字节的每次都现读现核。
   */
  async function hold(id, key, { bytes = false } = {}) {
    if (typeof key !== 'string' || !KEY.test(key)) return null;
    const path = join(dirOf(id, 'matter'), key);
    const stamp = await stampOf(path);
    if (stamp !== null && !bytes && sound.get(path) === stamp) return { path, size: sizeIn(stamp) };
    sound.delete(path);
    if (stamp === null) return null;
    const data = bytes ? await readFile(path).catch(absent) : null;
    const hash = bytes ? data && sha256(data) : await hashOf(path).catch(absent);
    if (hash !== key) return null;
    if (await stampOf(path) === stamp) sound.set(path, stamp); // 核的时候又动过的不记
    return { path, size: sizeIn(stamp), ...(bytes ? { bytes: data } : {}) };
  }

  /** 收一块原料，回答编号。已经有的只把日子算新。 */
  async function put(id, bytes) {
    const key = sha256(bytes);
    const held = await hold(id, key).catch(() => null);
    if (held === null) return take(dirOf(id, 'matter'), (path) => writeFile(path, bytes), key);
    const at = new Date(now());
    await utimes(held.path, at, at);
    return key;
  }

  /** 把一个文件整份留一份，回答编号。`cheap`：只在磁盘能写时复制（不占地方、不真的抄）时留，不能就回答 null。 */
  async function putFile(id, path, { cheap = false } = {}) {
    const no = new Error('不能写时复制');
    return take(dirOf(id, 'matter'), async (to) => {
      if (!(await copyOriginal(path, to, { cheap }))) throw no;
      // 复制会连只读、修改时间一起带过来：要能落盘、改名换上，日子从现在算。
      await chmod(to, 0o600);
      const at = new Date(now());
      await utimes(to, at, at);
    }).catch((error) => (error === no ? null : Promise.reject(error)));
  }

  /**
   * 按段读的原件先抄出不会变的一份，回答它的路径（能写时复制就不占地方，不能的流着抄，都不进内存）。摘要、认出来的都照这一份算。
   * 它是半截名字（.part）：要留的交给 keepAs，不要的由叫的人删；进程没了留下的，clean 放满一天清。
   */
  async function pin(id, from) {
    const dir = dirOf(id, 'matter'), to = join(dir, temp());
    await mkdir(dir, { recursive: true });
    try {
      await copyOriginal(from, to);
      // 复制会连只读、修改时间一起带过来：要能落盘、改名换上，日子从现在算。
      await chmod(to, 0o600);
      const at = new Date(now());
      await utimes(to, at, at);
      return to;
    } catch (error) {
      await rm(to, { force: true }).catch(() => {});
      throw error;
    }
  }

  /** pin 出来、摘要算过的那一份收成原料：改个名。已经有一份好的只把日子算新。 */
  async function keepAs(id, { path, hash }) {
    const held = await hold(id, hash).catch(() => null);
    if (held === null) {
      const dir = dirOf(id, 'matter'), to = join(dir, hash);
      await place(path, dir, hash);
      sound.set(to, await stampOf(to)); // 摘要就是照它算的，头一回用不用再整份核
      return hash;
    }
    const at = new Date(now());
    await utimes(held.path, at, at);
    return hash;
  }

  /** 收一块算出来的。 */
  const make = (id, recipe, bytes) => take(dirOf(id, 'made'), (path) => writeFile(path, bytes), madeKey(recipe));

  /** 这份文件算出来的那一格。 */
  const made = (id) => shelfAt(dirOf(id, 'made'));

  /**
   * 页面一片一片交：`upload` 是这一块的临时名字（页面起），`at` 是这一片从第几个字节起。回答 { at }（现在到哪了）；`done` 的那一片收完回答 { key, size }。
   * `at` 和已经收到的对不上就不收，照样回答 { at }：回答丢了重发的、中途换过进程的，都从那里接着交；0 就是从头来。
   * 交完了一个字节都没有的不收（invalid）。
   */
  function piece(id, { upload, at, done = false, check }, bytes) {
    if (typeof upload !== 'string' || !UPLOAD.test(upload)) throw new BufferError('invalid', 'upload 应为 8～64 个字母、数字或横线');
    if (!Number.isSafeInteger(at) || at < 0) throw new BufferError('invalid', 'at 应为不小于 0 的整数');
    if (bytes.length > MAX_PIECE) throw new BufferError('too_large', `一次最多交 ${MAX_PIECE} 字节`);
    if (at + bytes.length > MAX_MATTER) throw new BufferError('too_large', `一块最大 ${MAX_MATTER / 1_048_576} MiB`);
    // 空的一块从来不合法：收下它只会给出一个指着空内容的编号，画面上是一张坏图。
    if (done && at + bytes.length === 0) throw new BufferError('invalid', '交上来的是空的');
    const dir = dirOf(id, 'matter');
    const path = join(dir, `up-${upload}${PART}`);
    const run = (lines.get(path) ?? Promise.resolve()).then(async () => {
      const size = await stat(path).then((info) => info.size, absent) ?? 0;
      if (at !== size) return { at: size };
      await mkdir(dir, { recursive: true });
      await appendFile(path, bytes); // 写了一半失败的，下一次照实际的长度接着
      const end = at + bytes.length;
      if (!done) return { at: end };
      // 核不过的不留：这时还只是没交完的那一份，没有编号，谁也没用上它。
      await check?.(path).catch(async (error) => {
        await rm(path, { force: true });
        throw error;
      });
      return { key: await place(path, dir, await hashOf(path)), size: end };
    });
    const tail = run.then(() => {}, () => {});
    lines.set(path, tail);
    tail.then(() => lines.get(path) === tail && lines.delete(path));
    return run;
  }

  /** 这一块在哪、多大 { path, size }；没有为 null。先找原料，再找算出来的：那一格的编号不是内容的哈希，在就算有。 */
  async function find(id, key) {
    const held = await hold(id, key);
    if (held !== null || typeof key !== 'string' || !KEY.test(key)) return held;
    const path = join(dirOf(id, 'made'), key);
    const info = await stat(path).catch(absent);
    return info && { path, size: info.size };
  }

  /** 一块原料的字节；没有、坏了为 null。 */
  const read = async (id, key) => (await hold(id, key, { bytes: true }))?.bytes ?? null;

  /** 这几块原料里没有的（坏了的也是）。算出来的不算有：随时会清，出图也不读它。 */
  async function missing(id, keys) {
    const found = await Promise.all([...new Set(keys)].map(async (key) => [key, await hold(id, key)]));
    return found.filter(([, one]) => one === null).map(([key]) => key);
  }

  /**
   * 没人开着时清理。原料放满一天，版本记录和批注的原文里都没提过，才删。末尾坏掉的行也算。
   * madeBusy() 为真时只保留算出来的那一格，原料仍照规矩清。每删一个前再核对，直到 unlink 中间没有等待。
   */
  async function clean(id, idle, { partsOnly = false, busy = () => false, madeBusy = () => false } = {}) {
    const books = ['ops.jsonl', 'comments.json'].map((name) => join(fileDir(state, id), name));
    const stamp = () => books.map((path) => {
      const info = statSync(path, { bigint: true, throwIfNoEntry: false });
      return info ? stampOfStats(info) : '';
    }).join('/');
    if (!idle()) return 0;
    const before = stamp();
    const raw = partsOnly ? null : await Promise.all(books.map((path) => readFile(path, 'utf8').catch(absent)));
    const used = raw && new Set(raw.flatMap((text) => text?.match(KEYS) ?? []));
    const spare = [];
    for (const kind of ['matter', 'made']) {
      if (kind === 'made' && madeBusy()) continue;
      for (const name of await readdir(dirOf(id, kind)).catch(absent) ?? []) {
        const path = join(dirOf(id, kind), name);
        const old = (info) => now() - info.mtimeMs >= KEEP_MS;
        if (name.endsWith(PART)) spare.push([path, old, kind]);
        else if (used && KEY.test(name)) {
          if (kind === 'made') spare.push([path, () => true, kind]);
          else if (!used.has(name)) spare.push([path, old, kind]);
        }
      }
    }
    let count = 0;
    for (const [path, ripe, kind] of spare) {
      if (!idle() || stamp() !== before) break;
      const info = statSync(path, { throwIfNoEntry: false });
      if (!info || busy(path) || (kind === 'made' && madeBusy()) || !ripe(info)) continue;
      unlinkSync(path);
      sound.delete(path);
      count += 1;
    }
    return count;
  }

  /**
   * 页面要的原件（格式的 originals）不能一直攒着：版本记录提着的，clean 从不清。`keys` 是这份文件历版原件的编号，新的在前、不重。
   * 最近 `keep` 份一定留；旧的（头一份是现在这一版的，不算）合计超过 `bytes` 的那一份起，连它带更早的都清掉。回答清了几份。
   * `busy(路径)` 和 clean 的一样：正有人用着的先不清，下一次换版再清。问完到删掉之间没有等待。
   */
  async function trim(id, keys, { keep, bytes, busy = () => false }) {
    let total = 0, count = 0;
    for (const [n, key] of keys.entries()) {
      if (!KEY.test(key)) continue;
      const path = join(dirOf(id, 'matter'), key);
      const info = await stat(path).catch(absent);
      if (!info) continue;
      if (n > 0) total += info.size;
      if (n < keep || total <= bytes || busy(path)) continue;
      try { unlinkSync(path); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      sound.delete(path);
      count += 1;
    }
    return count;
  }

  return { put, putFile, pin, keepAs, make, made, piece, find, read, missing, clean, trim, hold };
}
