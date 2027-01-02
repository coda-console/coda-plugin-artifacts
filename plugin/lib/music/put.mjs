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

/** 改完的 project.xml，和它在包里的那一条。没有什么要换的 `bytes` 是 null。 */
function changed(source, documents) {
  try {
    const entry = entriesOf(source).get(NAME);
    if (!entry) throw new BufferError('bad_file', '这份文件不是 .dawproject 工程，写不了');
    const old = bytesOf(source, entry, XML_LIMITS.bytes), bytes = rewrite(old, documents);
    return { entry, bytes: bytes === old ? null : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length) };
  } catch (error) {
    if (error instanceof PackError) throw new BufferError('bad_file', error.message);
    throw error;
  }
}

/** 这几份文档写不写得进这份原件：写得进回 undefined，不然是那句话。什么都不写；和 {@link put} 走的是同一段。 */
export function refusal(source, documents) {
  try {
    changed(source, documents);
    return undefined;
  } catch (error) {
    if (error instanceof BufferError) return error.message;
    throw error;
  }
}

/** 原件 ＋ 三种文档 → 写到 `to`，回写出来那份的 sha256。没有改动的就是原件那份字节。整份不进内存。 */
export async function put(source, documents, to, { signal } = {}) {
  const { entry, bytes } = changed(source, documents);
  signal?.throwIfAborted();
  if (bytes === null) {
    await copyOriginal(source.path, to);
    return checked(to, source.hash);
  }
  const hash = createHash('sha256');
  await pipeline(async function* parts() {
    for (const part of swapped(source, entry, bytes)) {
      for await (const chunk of part.length === undefined ? createReadStream(source.path, { start: part.from, end: part.to - 1 }) : [part]) {
        hash.update(chunk);
        yield chunk;
      }
    }
  }, createWriteStream(to), { signal });
  return checked(to, hash.digest('hex'), { source, bytes });
}

/** 从盘上读回来：字节是写出去的那些，目录读得通，project.xml 是要写的那份，别的条目一条不少、一样大、校验一样。 */
async function checked(to, hash, wrote) {
  const bad = () => new BufferError('bad_file', '写出来的工程读回来对不上，没有换上去');
  if (await hashOf(to) !== hash) throw bad();
  if (!wrote) return hash;
  const made = sourceOf(to, hash, (await stat(to)).size), [before, after] = [wrote.source, made].map((one) => [...entriesOf(one).values()]);
  const same = before.length === after.length && before.every((one, n) => {
    const other = after[n];
    if (one.name === NAME) return other.name === NAME && bytesOf(made, other, XML_LIMITS.bytes).equals(wrote.bytes);
    return ['name', 'method', 'flags', 'crc', 'size', 'packed'].every((key) => one[key] === other[key]) && other.data - other.header === one.data - one.header;
  });
  if (!same) throw bad();
  return hash;
}
