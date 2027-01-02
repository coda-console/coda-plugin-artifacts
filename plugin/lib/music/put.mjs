// 写用户的 .dawproject 只有 `put` 这一个口：每次从原件重放，project.xml 换那几段（rewrite.mjs），别的条目照原样抄。只在 Node 里用。
// 写完从盘上读回来核过才算数。写到 `to`，不碰用户那一份；换上去是叫它的人的事。
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { BufferError } from '../errors.mjs';
import { copyOriginal, hashOf, sourceOf } from '../matter.mjs';
import { bytesOf, entriesOf, PackError, swapped } from './pack.mjs';
import { rewrite } from './rewrite.mjs';
import { XML_LIMITS } from './xml.mjs';

const NAME = 'project.xml';

/** 几截接起来的那一份，还没写到盘上：要哪一段给哪一段，和读一份文件一样。 */
function joined(source, parts) {
  let size = 0;
  const laid = parts.map((part) => {
    const from = size;
    size += part.length ?? part.to - part.from;
    return { part, from, to: size };
  });
  return {
    size,
    read: (at, length) => Buffer.concat(laid.filter(({ from, to }) => from < at + length && at < to).map(({ part, from, to }) => {
      const [start, end] = [Math.max(at, from) - from, Math.min(at + length, to) - from];
      return part.length === undefined ? source.read(part.from + start, end - start) : part.subarray(start, end);
    })),
  };
}

/** 本地头到数据多远。头本来就对不上的没有 `data`，照原样抄过去也还是没有。 */
const lead = ({ header, data }) => (data === undefined ? undefined : data - header);

/** `made` 是不是原件只换了 project.xml：别的条目一条不少，一样大、校验一样，本来就坏着的照样坏着。 */
function faithful(source, made, content) {
  try {
    const [before, after] = [source, made].map((one) => [...entriesOf(one).values()]);
    return before.length === after.length && before.every((one, n) => {
      const other = after[n];
      if (one.name === NAME) return other.name === NAME && bytesOf(made, other, XML_LIMITS.bytes).equals(content);
      return ['name', 'method', 'flags', 'crc', 'size', 'packed'].every((key) => one[key] === other[key]) && lead(one) === lead(other);
    });
  } catch (error) {
    if (error instanceof PackError) return false;
    throw error;
  }
}

/**
 * 改完的那一份：`content` 是新的 project.xml，`parts` 是整份由哪几截接成。没有什么要换的是 null。
 * 接起来先核一遍，写完从盘上读回来核的也是这一个 {@link faithful}：这里说写得进的，写完不会因为原件里别的条目核不过。
 */
function planned(source, documents) {
  try {
    const entry = entriesOf(source).get(NAME);
    if (!entry) throw new BufferError('bad_file', '这份文件不是 .dawproject 工程，写不了');
    const old = bytesOf(source, entry, XML_LIMITS.bytes), bytes = rewrite(old, documents);
    if (bytes === old) return null;
    const content = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length), parts = swapped(source, entry, content);
    if (!faithful(source, joined(source, parts), content)) throw new BufferError('bad_file', '这份工程的压缩包里有坏掉的条目，改了写不回去');
    return { content, parts };
  } catch (error) {
    if (error instanceof PackError) throw new BufferError('bad_file', error.message);
    throw error;
  }
}

/** 这几份文档写不写得进这份原件：写得进回 undefined，不然是那句话。什么都不写；和 {@link put} 走的是同一段。 */
export function refusal(source, documents) {
  try {
    planned(source, documents);
    return undefined;
  } catch (error) {
    if (error instanceof BufferError) return error.message;
    throw error;
  }
}

/** 原件 ＋ 三种文档 → 写到 `to`，回写出来那份的 sha256。没有改动的就是原件那份字节。整份不进内存。 */
export async function put(source, documents, to, { signal } = {}) {
  const plan = planned(source, documents);
  signal?.throwIfAborted();
  if (!plan) {
    await copyOriginal(source.path, to);
    return checked(to, source.hash);
  }
  const hash = createHash('sha256');
  await pipeline(async function* bytes() {
    for (const part of plan.parts) {
      for await (const chunk of part.length === undefined ? createReadStream(source.path, { start: part.from, end: part.to - 1 }) : [part]) {
        hash.update(chunk);
        yield chunk;
      }
    }
  }, createWriteStream(to), { signal });
  return checked(to, hash.digest('hex'), (made) => faithful(source, made, plan.content));
}

/** 从盘上读回来：字节是写出去的那些，`fits` 也说对得上。 */
async function checked(to, hash, fits = () => true) {
  if (await hashOf(to) !== hash || !fits(sourceOf(to, hash, (await stat(to)).size))) throw new BufferError('bad_file', '写出来的工程读回来对不上，没有换上去');
  return hash;
}
