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

// 对 value 里的每个大字符串调用 big(text, hash)、每个 BlobRef 调用 ref(ref)，回答换好的值；escape 为真时包起特殊形状的对象。
function transform(value, { big, ref, escape }) {
  if (value instanceof BlobRef) return ref(value);
  if (isBig(value)) return big(value, sha256(value));
  if (Array.isArray(value)) return value.map((item) => transform(item, { big, ref, escape }));
  if (!isObject(value)) return value;
  const out = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, transform(item, { big, ref, escape })]));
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

  async function put(text, hash) {
    const bytes = Buffer.byteLength(text);
    const info = await stat(pathOf(hash)).catch((error) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
    if (info?.size === bytes && sha256(await readFile(pathOf(hash))) === hash) return; // 同样的内容只存一份
    await mkdir(dir, { recursive: true });
    await writeAtomic(pathOf(hash), text);
    if (info) keep(hash, text);
  }

  async function text(ref) {
    if (ref.text !== undefined) return ref.text;
    const cached = resolved.get(ref.hash);
    if (cached) {
      resolved.delete(ref.hash); // 刚用过：挪到最后
      resolved.set(ref.hash, cached);
      return cached.content;
    }
    const content = await readFile(pathOf(ref.hash), 'utf8').catch((error) => {
      throw new BufferError('bad_file', `版本记录引用的大字段 blobs/${ref.hash} ${error.code === 'ENOENT' ? '不在了' : `读不了：${error.message}`}`);
    });
    if (sha256(content) !== ref.hash) throw new BufferError('bad_file', `版本记录引用的大字段 blobs/${ref.hash} 内容对不上它的哈希`);
    keep(ref.hash, content);
    return content;
  }

  return {
    /** 原样的值或内存里的样子 → 落盘的值；里面要引用的 blob 都写完才回答，写不了就抛出。 */
    async encode(value) {
      const pending = [];
      const encoded = transform(value, {
        big: (content, hash) => {
          pending.push([content, hash]);
          return { $blob: hash };
        },
        ref: (one) => {
          if (one.text !== undefined) pending.push([one.text, one.hash]); // 旧格式读来的：blob 还没有
          return { $blob: one.hash };
        },
        escape: true,
      });
      for (const [content, hash] of pending) await put(content, hash);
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
