// 大字段：ops.jsonl 和快照里不小于 BLOB_BYTES 的合法 UTF-16 字符串（主要是图片的 data URL）按内容哈希存进 files/<编号>/blobs/<sha256>，
// 行里只放引用。见 docs/module-api.md 第 5 节。
//
// - 落盘的样子（encode）：大字符串 → { "$blob": "<sha256>" }。用户数据里恰好只有一个键 $blob 或 $literal 的对象
//   包成 { "$literal": <它> }，读时原样解开，不会被当成引用。用了这种写法的行、快照带 blobs: 1；没带的是旧格式，原样读。
// - 先落盘再引用：encode 把行里要引用的 blob 都写完（先写临时文件再改名）才回答，调用方之后才追加那一行；写不了就抛出。
//   同样的内容只存一份：blob 已经在、哈希对得上就不再写。
// - 内存里的样子（compact）：版本记录读出来后，大字符串换成 BlobRef（只认哈希；旧格式的行另带原文，不进比较）。
//   列表、比较、算差异都在这种样子上做，不用读 blob；同样的内容哈希相同，比较结果和比原文一样。
// - 要真正的内容时（读一版、恢复）用 resolve 解开：读 blob、核对哈希。blob 不在或内容对不上就抛 bad_file，写明是哪个 blob；
//   只有用到它的那一版读不了，别的版本和列表照常。解开过的内容留在内存里，条数和总字节都有上限（单个就超过字节上限的不留）。
// - 不回收：不再被任何行、快照引用的 blob 留在盘上。
// - 差异：文本格式给了 diffText 时，改过的大字符串不存全文，存它和改之前那一份的差异 blobs/<sha256>.delta
//   （{ base: <改之前的 sha256>, depth, weight, splices }）。名字里的哈希永远是还原出来的全文的哈希，引用（$blob）和全文存的一样，
//   所以行、快照、比较、恢复都不知道也不用知道它是怎么存的。还原：顺着 base 找到一份全文，依次套上差异，最后核对哈希；
//   链上任何一环不在、读不懂、成了环，或对不上哈希，都按「内容读不了」（bad_file）处理。套差异的做法在这里，不在格式里：
//   以后格式换了算差异的办法，已经存下的照样读得出来。
//   隔一段存一份全文：链长超过 MAX_CHAIN，或链上的差异加起来超过了全文的大小，或这一次的差异超过全文的一半，就存全文。
import { parseJson } from './json.mjs';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { BufferError } from './errors.mjs';
import { fileDir, sha256, writeAtomic } from './files.mjs';

/** 存进 blob 的字符串至少多少字节（UTF-8）。 */
export const BLOB_BYTES = 4096;
const HASH = /^[0-9a-f]{64}$/;
const KEEP_RESOLVED = 32; // 解开过的 blob 留在内存里几个（同一张图常在好几版里）
const KEEP_RESOLVED_BYTES = 8 * 1024 * 1024; // 留在内存里的总字节（UTF-8）：图片一张可能几 MB，只按条数留会占掉几十 MB
const resolved = new Map(); // sha256 → { content, bytes }（内容按哈希定，各文件共用），按最近用到的先后排，最久没用的在最前
let resolvedBytes = 0;
/** 一份全文之后最多接多少份差异：读一版最多读这么多个小文件；一个环节坏了最多连累这么多个版本。 */
export const MAX_CHAIN = 200;
const DELTA = '.delta';
const KEEP_LINKS = 4096;
const links = new Map(); // blob 的路径 → { delta, depth, weight }：本进程写过或核对过的，接着它写差异、再次引用它时不用重读整条链

function remember(path, link) {
  links.delete(path);
  links.set(path, link);
  if (links.size > KEEP_LINKS) links.delete(links.keys().next().value);
}

/** 丢掉进程里缓存的内容和链的信息（测试用：下一次读、写都从盘上来）。 */
export function forgetBlobs() {
  resolved.clear();
  resolvedBytes = 0;
  links.clear();
}

/** 按 [[start, end, insert], ...]（下标是 base 的，从前到后、互不重叠）改 base；写法不对抛错。 */
export function applySplices(base, splices) {
  let out = '';
  let at = 0;
  for (const [start, end, insert] of splices) {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < at || end < start || end > base.length || typeof insert !== 'string') throw new Error('差异的写法不对');
    out += base.slice(at, start) + insert;
    at = end;
  }
  return out + base.slice(at);
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof BlobRef);
// 不是合法 UTF-16 的（含孤立代理码元）不进 blob：存成 UTF-8 文件会变样，留在行里由 JSON 转义原样保存。
const isBig = (value) => typeof value === 'string' && value.length * 3 >= BLOB_BYTES && Buffer.byteLength(value) >= BLOB_BYTES && value.isWellFormed();
const blobsDir = (state, id) => join(fileDir(state, id), 'blobs');
const special = (value) => {
  const keys = Object.keys(value);
  return keys.length === 1 && (keys[0] === '$blob' || keys[0] === '$literal');
};

/** 内存里代替大字符串的引用。只有 hash 参与比较（isDeepStrictEqual）；旧格式的行读出来时另带原文（不可枚举）。 */
export class BlobRef {
  constructor(hash, text) {
    this.hash = hash;
    if (text !== undefined) Object.defineProperty(this, 'text', { value: text, enumerable: false });
  }

  // 误被转成 JSON 时（如比较结果里列字段值）只写一句说明，不冒充引用。
  toJSON() {
    return `（大段内容，sha256 ${this.hash.slice(0, 12)}…）`;
  }
}

// 对 value 里的每个大字符串调用 big(text, hash, like)、每个 BlobRef 调用 ref(ref)，回答换好的值；escape 为真时包起特殊形状的对象。
// `like`：和 value 结构对应的另一个值，同一位置上的东西交给 big（改之前的那一份，存差异用）。
function transform(value, { big, ref, escape }, like) {
  if (value instanceof BlobRef) return ref(value);
  if (isBig(value)) return big(value, sha256(value), like);
  if (Array.isArray(value)) return value.map((item, index) => transform(item, { big, ref, escape }, like?.[index]));
  if (!isObject(value)) return value;
  const out = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, transform(item, { big, ref, escape }, isObject(like) && Object.hasOwn(like, key) ? like[key] : undefined)]));
  return escape && special(value) ? { $literal: out } : out;
}

/** 原样的值 → 内存里的样子：大字符串换成带原文的 BlobRef（不写盘）。 */
export const compact = (value) => transform(value, { big: (text, hash) => new BlobRef(hash, text), ref: (one) => one, escape: false });

/** 落盘的值（带 blobs: 1 的行、快照）→ 内存里的样子：引用换成 BlobRef，包起来的对象解开。 */
export function decode(value) {
  if (Array.isArray(value)) return value.map(decode);
  if (!isObject(value)) return value;
  const keys = Object.keys(value);
  if (keys.length === 1 && keys[0] === '$blob' && HASH.test(value.$blob)) return new BlobRef(value.$blob);
  if (keys.length === 1 && keys[0] === '$literal' && isObject(value.$literal)) {
    return Object.fromEntries(Object.entries(value.$literal).map(([key, item]) => [key, decode(item)]));
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, decode(item)]));
}

// 留下刚解开的 blob；超过条数或总字节上限就从最久没用的开始丢。单个就超过字节上限的不留。
function keep(hash, content) {
  const bytes = Buffer.byteLength(content);
  if (bytes > KEEP_RESOLVED_BYTES) return;
  const same = resolved.get(hash); // 同一个 blob 并发读了两次：只算一份
  if (same) resolvedBytes -= same.bytes;
  resolved.delete(hash);
  resolved.set(hash, { content, bytes });
  resolvedBytes += bytes;
  while (resolved.size > KEEP_RESOLVED || resolvedBytes > KEEP_RESOLVED_BYTES) {
    const [oldest, dropped] = resolved.entries().next().value;
    resolved.delete(oldest);
    resolvedBytes -= dropped.bytes;
  }
}

/**
 * 文件 `id` 的 blob 仓库：encode(value) 把要引用的 blob 写完再回答落盘的值；resolve(value) 解开 BlobRef。
 * 每个文件编号一份，进程里共用（解开过的留在内存里）。
 */
export function blobStore(state, id) {
  const dir = blobsDir(state, id);
  const pathOf = (hash) => join(dir, hash);

  const absent = (error) => (error.code === 'ENOENT' ? null : Promise.reject(error));
  const sizeOf = async (path) => (await stat(path).catch(absent))?.size ?? null;
  const broken = (hash, why) => new BufferError('bad_file', `版本记录引用的大字段 blobs/${hash} ${why}`);

  // 一份差异文件；不在回答 null，读不了、读不懂抛错。
  async function readDelta(hash) {
    const raw = await readFile(pathOf(hash) + DELTA, 'utf8').catch(absent);
    if (raw === null) return null;
    const delta = parseJson(raw);
    if (!HASH.test(delta?.base) || !Array.isArray(delta.splices)) throw new Error('差异的写法不对');
    return delta;
  }

  // 从盘上还原出哈希是 `hash` 的全文并核对；`cached` 时链上碰到缓存里有的就从它接着往上套。
  async function materialize(hash, cached) {
    const steps = [];
    const seen = new Set();
    let at = hash;
    let content;
    const through = () => (at === hash ? '' : `还原不出来：它依赖的 blobs/${at} `);
    for (;;) {
      const known = cached ? resolved.get(at) : undefined;
      if (known) {
        content = known.content;
        break;
      }
      let delta;
      try {
        const full = await readFile(pathOf(at), 'utf8').catch(absent);
        if (full !== null) {
          content = full;
          break;
        }
        delta = await readDelta(at);
      } catch (error) {
        throw broken(hash, `${through()}读不了：${error.message}`);
      }
      if (delta === null) throw broken(hash, `${through()}不在了`);
      if (seen.has(at)) throw broken(hash, '的差异链成了环');
      seen.add(at);
      steps.push(delta.splices);
      at = delta.base;
    }
    try {
      for (let i = steps.length - 1; i >= 0; i -= 1) content = applySplices(content, steps[i]);
    } catch (error) {
      throw broken(hash, `还原不出来：${error.message}`);
    }
    if (sha256(content) !== hash) throw broken(hash, '内容对不上它的哈希');
    return content;
  }

  // 盘上现有的 `hash`：能接着它写差异就回答 { delta, depth, weight }（全文是深度 0），不在或坏了回答 null。
  async function linkOf(hash) {
    const path = pathOf(hash);
    const known = links.get(path);
    if (known && (await sizeOf(known.delta ? path + DELTA : path)) !== null) return known;
    const full = await readFile(path).catch(absent);
    let link = null;
    if (full !== null) {
      if (sha256(full) === hash) link = { delta: false, depth: 0, weight: 0 };
    } else {
      try {
        await materialize(hash, false);
        const { depth, weight } = await readDelta(hash);
        if (Number.isInteger(depth) && Number.isInteger(weight)) link = { delta: true, depth, weight };
      } catch {
        // 坏了：当作没有
      }
    }
    if (link) remember(path, link);
    return link;
  }

  // `content` 存成接在 `base` 后面的差异。不值得、或 base 用不了、或差异套不回原样（diff 算错）回答 false：调用方存全文。
  async function putDelta(content, hash, bytes, { base, diff }) {
    let before;
    let from = base;
    if (typeof base === 'string') {
      if (!isBig(base)) return false;
      from = sha256(base);
      before = base;
    } else {
      from = base.hash;
      before = base.text;
    }
    if (from === hash) return false;
    const link = await linkOf(from);
    if (link === null || link.depth >= MAX_CHAIN) return false;
    let splices;
    try {
      before ??= await materialize(from, true);
      splices = diff(before, content);
      if (applySplices(before, splices) !== content) throw new Error('套上差异和新内容不一样');
    } catch (error) {
      console.warn(`这一版的差异没算出来，存全文：${error.message}`);
      return false;
    }
    const depth = link.depth + 1;
    const patch = Buffer.byteLength(JSON.stringify(splices)) + 128; // 128：文件里除 splices 之外的那些
    const weight = link.weight + patch;
    if (patch > bytes / 2 || weight > bytes) return false;
    await writeAtomic(pathOf(hash) + DELTA, JSON.stringify({ base: from, depth, weight, splices }));
    remember(pathOf(hash), { delta: true, depth, weight });
    return true;
  }

  // 让盘上有哈希是 `hash` 的内容。`from`：{ base（改之前的那一份）, diff }，给了就试着存差异。
  async function put(text, hash, from) {
    const path = pathOf(hash);
    const bytes = Buffer.byteLength(text);
    const size = await sizeOf(path);
    if (size !== null) {
      // 全文在：长度和哈希对得上就不再写，对不上重写一份（差异链上用到它的版本跟着修好）。
      if (size === bytes && sha256(await readFile(path)) === hash) return;
      await writeAtomic(path, text);
      keep(hash, text);
      remember(path, { delta: false, depth: 0, weight: 0 });
      return;
    }
    let repair = links.has(path); // 之前有、现在两种写法都没了或坏了：只能补全文（接差异可能接到依赖它自己的链上）
    if ((await sizeOf(path + DELTA)) !== null) {
      if (await linkOf(hash)) return;
      repair = true;
    }
    await mkdir(dir, { recursive: true });
    if (!repair && from && await putDelta(text, hash, bytes, from)) return;
    await writeAtomic(path, text);
    remember(path, { delta: false, depth: 0, weight: 0 });
  }

  async function text(ref) {
    if (ref.text !== undefined) return ref.text;
    const cached = resolved.get(ref.hash);
    if (cached) {
      resolved.delete(ref.hash); // 刚用过：挪到最后
      resolved.set(ref.hash, cached);
      return cached.content;
    }
    const content = await materialize(ref.hash, true);
    keep(ref.hash, content);
    return content;
  }

  return {
    /**
     * 原样的值或内存里的样子 → 落盘的值；里面要引用的 blob 都写完才回答，写不了就抛出。
     * `deltas`：{ like, diff }。`like` 和 value 结构对应，同一位置上是改之前的内容；`diff(before, after)` 是格式给的差异（见 applySplices）。
     * 给了就把改过的大字符串存成差异。
     */
    async encode(value, deltas) {
      const pending = [];
      const encoded = transform(value, {
        big: (content, hash, base) => {
          const usable = deltas && (typeof base === 'string' || base instanceof BlobRef);
          pending.push([content, hash, usable ? { base, diff: deltas.diff } : undefined]);
          return { $blob: hash };
        },
        ref: (one) => {
          if (one.text !== undefined) pending.push([one.text, one.hash]); // 旧格式读来的：blob 还没有
          return { $blob: one.hash };
        },
        escape: true,
      }, deltas?.like);
      // 按先后：同一个值里改之前的那一份排在改之后的前面（版本记录的行是 before 在前），写差异时它已经在盘上。
      for (const [content, hash, from] of pending) await put(content, hash, from);
      return encoded;
    },
    /** 内存里的样子 → 原样的值：读 blob、核对哈希；不在或对不上抛 bad_file（写明是哪个 blob）。 */
    async resolve(value) {
      if (value instanceof BlobRef) return text(value);
      if (Array.isArray(value)) return Promise.all(value.map((item) => this.resolve(item)));
      if (!isObject(value)) return value;
      return Object.fromEntries(await Promise.all(Object.entries(value).map(async ([key, item]) => [key, await this.resolve(item)])));
    },
  };
}
