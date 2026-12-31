// 圈的一块按像素存时的那张蒙版（area.px）收不收：解开来核，8 位灰度、不隔行、不带透明，一边最多 8192 格，画面是完整的。只在模块里跑。
import { readFile } from 'node:fs/promises';
import { createInflate } from 'node:zlib';
import { BufferError } from '../errors.mjs';
import { LIMITS } from './doc.mjs';
import { cut, formatOf, pngParts } from './parts.mjs';

const invalid = (say) => new BufferError('invalid', `蒙版${say}`);
const FILTERS = 5; // 每行开头那个字节只有 0～4
const KEY = /^[0-9a-f]{64}$/;

/**
 * `path` 是交上来的那个文件。对就回 { of: [宽, 高] }，格子数；不对的抛 invalid（写法不对）或 bad_file（半截的、坏的）。
 * 边解边数，不留下解开的：最大的一张解开有 64 MB。
 */
export async function maskOf(path) {
  const bytes = await readFile(path);
  if (formatOf(bytes) !== 'png') throw invalid('要是一张 PNG');
  const parts = pngParts(bytes), head = parts[0].data, [w, h] = [head.readUInt32BE(0), head.readUInt32BE(4)];
  if (head[9] !== 0 || head[8] !== 8 || head[12] !== 0 || parts.some(({ kind }) => kind === 'tRNS')) throw invalid('要是 8 位灰度的 PNG，不隔行、不带透明');
  if (w < 1 || h < 1 || w > LIMITS.side || h > LIMITS.side) throw invalid(`太大：${w} × ${h} 格，一边最多 ${LIMITS.side} 格`);
  const row = w + 1, whole = row * h, unzip = createInflate();
  let at = 0;
  for (const { kind, data } of parts) if (kind === 'IDAT') unzip.write(data);
  unzip.end();
  try {
    for await (const some of unzip) {
      for (let i = at % row === 0 ? 0 : row - (at % row); i < some.length && at + i < whole; i += row) if (some[i] >= FILTERS) throw cut();
      at += some.length;
      if (at > whole) throw cut(); // 比说的大：不往下解了
    }
  } catch (error) {
    throw error instanceof BufferError ? error : cut();
  }
  if (at < whole) throw cut();
  return { of: [w, h] };
}

/** 一圈里写的 `px` 换过没有：没换的回 undefined（多大照原来的）；换了的核过，回它多大。没交上来的抛 missing_pieces。`held`：hands.mjs 的。 */
export async function sizeOfMask(area, old, held) {
  const { px } = area;
  if (typeof px !== 'string' || (old?.type === 'pixels' && old.px === px)) return undefined;
  const path = KEY.test(px) ? await held(px) : null;
  if (path === null) throw new BufferError('missing_pieces', '圈的那张蒙版还没交上来，或者坏了，这一次没写');
  return (await maskOf(path)).of;
}
