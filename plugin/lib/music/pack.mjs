// zip：只读末尾的目录，别的条目按段取。大小和偏移只信目录，本地头只用来找数据从哪开始。
// 原件是 Source（{ path, size, read(at, length) }）：`read` 只拿来读目录这些小块，条目的内容从 path 流着读，整份不进内存。
// 整个包信不过的（目录读不出、条目叠着、名字往外跑、链接、重名、解开离谱）抛 PackError；
// 只跟一个条目有关的记在它的 `fault` 上，读它的时候才抛，带 `kind`。别的条目照读。

import { createReadStream } from 'node:fs';
import { crc32, createInflateRaw, deflateRawSync, inflateRawSync } from 'node:zlib';

export const PACK_LIMITS = Object.freeze({
  entries: 10_000,
  directory: 16 * 1024 * 1024, // 末尾那份目录
  unpacked: 4 * 1024 * 1024 * 1024, // 全部解开
  swell: 100, // 全部解开超过 grace 时，最多是整个文件的几倍
  grace: 512 * 1024 * 1024,
});

/** `kind` 只在怪得到某一个条目时有：'locked' | 'method' | 'size' | 'crc' | 'stream' | 'header'。 */
export class PackError extends Error {
  constructor(why, kind) {
    super(why);
    this.kind = kind;
  }
}
const need = (ok, why, kind) => {
  if (!ok) throw new PackError(why, kind);
};

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const END64 = 0x06064b50;
const LOCATOR64 = 0x07064b50;
const MAX16 = 0xffff;
const MAX32 = 0xffffffff;

function take(source, at, length) {
  need(at >= 0 && length >= 0 && at + length <= source.size, '压缩包里指到了文件外面（可能还没写完）');
  const bytes = source.read(at, length);
  need(bytes.length === length, '压缩包读到一半没了');
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
}
const u64 = (bytes, at) => {
  const value = Number(bytes.readBigUInt64LE(at));
  need(Number.isSafeInteger(value), '压缩包里的大小写得离谱');
  return value;
};

/** 末尾那条记录：目录从哪开始、多长、几条。 */
function ending(source) {
  need(source.size >= 22, '不是 zip，或只写了一点点');
  const length = Math.min(source.size, 22 + MAX16);
  const tail = take(source, source.size - length, length);
  let at = tail.length - 22;
  while (at >= 0 && !(tail.readUInt32LE(at) === END && at + 22 + tail.readUInt16LE(at + 20) === tail.length)) at -= 1;
  need(at >= 0, '不是 zip，或在半截断了');
  const here = source.size - length + at;
  let disk = tail.readUInt16LE(at + 4);
  let first = tail.readUInt16LE(at + 6);
  let mine = tail.readUInt16LE(at + 8);
  let count = tail.readUInt16LE(at + 10);
  let size = tail.readUInt32LE(at + 12);
  let from = tail.readUInt32LE(at + 16);
  let stop = here;
  if (count === MAX16 || mine === MAX16 || size === MAX32 || from === MAX32 || disk === MAX16) {
    const locator = take(source, here - 20, 20);
    need(locator.readUInt32LE(0) === LOCATOR64, '压缩包的大文件记录不见了');
    stop = u64(locator, 8);
    const record = take(source, stop, 56);
    need(record.readUInt32LE(0) === END64, '压缩包的大文件记录不对');
    disk = record.readUInt32LE(16);
    first = record.readUInt32LE(20);
    mine = u64(record, 24);
    count = u64(record, 32);
    size = u64(record, 40);
    from = u64(record, 48);
  }
  need(disk === 0 && first === 0 && mine === count, '分卷的 zip 不收');
  need(from + size === stop, '压缩包的目录位置对不上（前后可能接了别的东西）');
  return { from, size, count, comment: tail.length - at - 22 };
}

function nameOf(bytes, flags) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    need((flags & 0x800) === 0, '条目名不是 UTF-8');
    return bytes.toString('latin1');
  }
}

/** 名字往外跑的整个包不收。 */
function checkName(name) {
  need(name.length > 0 && !name.includes('\0'), '条目名是空的或带控制字符');
  need(!name.includes('\\'), `条目名里有反斜杠：${name.slice(0, 80)}`);
  need(!name.startsWith('/') && !/^[A-Za-z]:/.test(name), `条目名是绝对路径：${name.slice(0, 80)}`);
  need(!name.split('/').some((part) => part === '..' || part === '.'), `条目名往外跑：${name.slice(0, 80)}`);
}

/**
 * 目录 → Map<名字, { name, method, flags, crc, size, packed, header, data, listed, wide?, fault? }>。
 * `header` 是本地头的位置，`data`、`packed` 是压着的那一段：照原样抄一个条目就抄这几段。
 * `listed` 是它在目录里从第几个字节起；大小、位置记在附加段里的（zip64）另有 `wide`：那几个数各在目录的哪儿。
 * `fault` 是 [kind, 一句话]：这一条读不出来。本地头对不上的没有 `data`。
 */
export function entriesOf(source, limits = PACK_LIMITS) {
  const end = ending(source);
  need(end.count <= limits.entries, `压缩包里超过 ${limits.entries} 个条目`);
  need(end.size <= limits.directory, '压缩包的目录太大');
  const directory = take(source, end.from, end.size);
  const entries = new Map();
  let at = 0;
  let unpacked = 0;
  for (let n = 0; n < end.count; n += 1) {
    need(at + 46 <= directory.length && directory.readUInt32LE(at) === CENTRAL, '压缩包的目录写得不对');
    const made = directory.readUInt16LE(at + 4);
    const flags = directory.readUInt16LE(at + 8);
    const method = directory.readUInt16LE(at + 10);
    const crc = directory.readUInt32LE(at + 16);
    let packed = directory.readUInt32LE(at + 20);
    let size = directory.readUInt32LE(at + 24);
    const named = directory.readUInt16LE(at + 28);
    const extra = directory.readUInt16LE(at + 30);
    const comment = directory.readUInt16LE(at + 32);
    const attributes = directory.readUInt32LE(at + 38);
    let header = directory.readUInt32LE(at + 42);
    need(at + 46 + named + extra + comment <= directory.length, '压缩包的目录写得不对');
    const rawName = directory.subarray(at + 46, at + 46 + named);
    const name = nameOf(rawName, flags);
    checkName(name);
    const listed = at;
    let wide;
    if (size === MAX32 || packed === MAX32 || header === MAX32) {
      let found = false;
      for (let x = at + 46 + named; x + 4 <= at + 46 + named + extra;) {
        const id = directory.readUInt16LE(x);
        const length = directory.readUInt16LE(x + 2);
        need(x + 4 + length <= at + 46 + named + extra, '压缩包的附加记录写得不对');
        if (id === 1) {
          let y = x + 4;
          wide = {};
          const next = (what) => {
            need(y + 8 <= x + 4 + length, '压缩包的大文件记录不够长');
            wide[what] = y;
            y += 8;
            return u64(directory, y - 8);
          };
          if (size === MAX32) size = next('size');
          if (packed === MAX32) packed = next('packed');
          if (header === MAX32) header = next('header');
          found = true;
        }
        x += 4 + length;
      }
      need(found, '压缩包的大文件记录不见了');
    }
    at += 46 + named + extra + comment;
    need(made >>> 8 !== 3 || ((attributes >>> 16) & 0o170000) !== 0o120000, `压缩包里有链接：${name.slice(0, 80)}`);
    need(!entries.has(name), `压缩包里有两个同名条目：${name.slice(0, 80)}`);
    unpacked += size;
    need(header + 30 + packed <= end.from, '压缩包的条目超出了范围');
    const local = take(source, header, 30);
    let data;
    if (local.readUInt32LE(0) === LOCAL && local.readUInt16LE(26) === named && take(source, header + 30, named).equals(rawName)) {
      data = header + 30 + named + local.readUInt16LE(28);
      if (data + packed > end.from) data = undefined; // 附加段写得太长：只是这一条的头坏了
    }
    const short = name.slice(0, 80);
    let fault;
    if ((flags & 1) !== 0) fault = ['locked', `${short} 加了密，打不开`];
    else if (method !== 0 && method !== 8) fault = ['method', `${short} 用了认不得的压法（${method}），打不开`];
    else if (method === 0 && size !== packed) fault = ['size', `${short} 存着不压，大小却对不上`];
    else if (data === undefined) fault = ['header', `${short} 的条目头和目录对不上`];
    entries.set(name, { name, method, flags, crc, size, packed, header, data, listed, ...(wide && { wide }), ...(fault && { fault }) });
  }
  need(at === directory.length, '压缩包的目录长度对不上');
  need(unpacked <= limits.unpacked && (unpacked <= limits.grace || unpacked <= source.size * limits.swell), '压缩包解开以后大得离谱');
  let reached = 0;
  for (const entry of [...entries.values()].sort((a, b) => a.header - b.header)) {
    need(entry.header >= reached, '压缩包里有两个条目叠在一起');
    // 本地头对不上的，名字和附加段多长说不准，只算它至少占的那么多。
    reached = (entry.data ?? entry.header + 30) + entry.packed;
  }
  return entries;
}

const readable = (entry) => {
  if (entry.fault) need(false, entry.fault[1], entry.fault[0]);
};

/** 一个小条目整个解出来（XML）。超过 `max` 的不解。 */
export function bytesOf(source, entry, max) {
  readable(entry);
  // 压着的那段也限住：解开很小、压着的几百兆也会被整段读进内存。
  need(entry.size <= max && entry.packed <= max, `${entry.name} 太大`);
  const raw = take(source, entry.data, entry.packed);
  let out = raw;
  if (entry.method === 8) {
    try {
      out = inflateRawSync(raw, { maxOutputLength: entry.size + 1 });
    } catch (error) {
      throw new PackError(`${entry.name} 解不开`, error.code === 'ERR_BUFFER_TOO_LARGE' ? 'size' : 'stream');
    }
  }
  need(out.length === entry.size, `${entry.name} 解开的大小和写的对不上`, 'size');
  need(crc32(out) === entry.crc, `${entry.name} 的内容坏了（校验不对）`, 'crc');
  return out;
}

/** 一段一段给出解开的内容（录音）。比写的大马上停；读完核大小和校验。 */
export async function* chunksOf(source, entry) {
  readable(entry);
  let length = 0;
  let crc = 0;
  if (entry.packed > 0) {
    const file = createReadStream(source.path, { start: entry.data, end: entry.data + entry.packed - 1 });
    let out = file;
    if (entry.method === 8) {
      out = createInflateRaw();
      file.on('error', (error) => out.destroy(error));
      file.pipe(out);
    }
    try {
      for await (const chunk of out) {
        length += chunk.length;
        need(length <= entry.size, `${entry.name} 解开比写的大`, 'size');
        crc = crc32(chunk, crc);
        yield chunk;
      }
    } catch (error) {
      if (error instanceof PackError) throw error;
      if (String(error.code ?? '').startsWith('Z_')) throw new PackError(`${entry.name} 解不开`, 'stream');
      throw error;
    } finally {
      file.destroy();
    }
  }
  need(length === entry.size, `${entry.name} 解开的大小和写的对不上`, 'size');
  need(crc === entry.crc, `${entry.name} 的内容坏了（校验不对）`, 'crc');
}

/**
 * 只换一个条目的内容，别的照原样抄：回新的一份由哪几截接成，[字节 | { from, to }（原件里的一截）]。
 * 条目的先后、名字、日期、备注都不动；目录里只改这一条的大小、校验，和排在它后面的那几条的位置。
 */
export function swapped(source, entry, content) {
  readable(entry);
  const entries = [...entriesOf(source).values()], end = ending(source);
  const packed = entry.method === 8 ? deflateRawSync(content) : content, crc = crc32(content);

  // 本地头照原来的改三个数。大小写在数据后面的改成写在头里，数据后面那一小截就不要了。
  const head = take(source, entry.header, entry.data - entry.header), flags = entry.flags & ~8;
  const named = head.readUInt16LE(26);
  head.writeUInt16LE(flags, 6);
  head.writeUInt32LE(crc, 14);
  head.writeUInt32LE(packed.length, 18);
  head.writeUInt32LE(content.length, 22);
  const local = Buffer.concat([head.subarray(0, 30 + named), narrowed(head.subarray(30 + named))]);
  local.writeUInt16LE(local.length - 30 - named, 28);

  const next = Math.min(end.from, ...entries.filter(({ header }) => header > entry.header).map(({ header }) => header));
  const after = (entry.flags & 8) !== 0 ? next : entry.data + entry.packed;
  const shift = entry.header + local.length + packed.length - after;

  const directory = take(source, end.from, end.size);
  for (const { header, listed, wide } of entries) {
    if (header <= entry.header) continue;
    if (wide?.header !== undefined) directory.writeBigUInt64LE(BigInt(header + shift), wide.header);
    else directory.writeUInt32LE(header + shift, listed + 42);
  }
  const { listed, wide } = entry;
  directory.writeUInt16LE(flags, listed + 8);
  directory.writeUInt32LE(crc, listed + 16);
  for (const [what, at, value] of [['packed', 20, packed.length], ['size', 24, content.length]]) {
    if (wide?.[what] !== undefined) directory.writeBigUInt64LE(BigInt(value), wide[what]);
    else directory.writeUInt32LE(value, listed + at);
  }

  // 末尾那一截（目录后面的全部）：目录从哪开始变了，长短没变。
  const tail = take(source, end.from + end.size, source.size - end.from - end.size), from = end.from + shift;
  const last = tail.length - 22 - end.comment;
  if (tail.readUInt32LE(last + 16) !== MAX32) tail.writeUInt32LE(from, last + 16);
  if (last > 0) {
    tail.writeBigUInt64LE(BigInt(from), 48);
    tail.writeBigUInt64LE(BigInt(from + end.size), last - 20 + 8);
  }
  return [{ from: 0, to: entry.header }, local, packed, { from: after, to: end.from }, directory, tail].filter((part) => (part.length ?? part.to - part.from) > 0);
}

/** 本地头的附加段去掉大文件那一项：换上的内容用不着，留着就和头里的大小各说各的。 */
function narrowed(extra) {
  const keep = [];
  let at = 0;
  while (at + 4 <= extra.length) {
    const end = at + 4 + extra.readUInt16LE(at + 2);
    if (extra.readUInt16LE(at) !== 1) keep.push(extra.subarray(at, end));
    at = end;
  }
  return Buffer.concat([...keep, extra.subarray(at)]);
}
