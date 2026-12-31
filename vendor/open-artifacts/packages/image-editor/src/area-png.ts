// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 圈着的一块编成一张 8 位灰度 PNG，存进文件的就是它（lib/image/mask.mjs 只收这一种）。画布只吐得出彩色的，所以自己拼：
 * 文件头、一段压过的数据、结尾。一行一行地喂，不先摊开一整份：最大的一张有 24 MB。
 * 浏览器没有 `CompressionStream` 的（老的 WebKit）照原样装进去，文件大一点，照样存得下。
 */
import type { PictureRoom as Room } from '@openartifactsai/runtime';
import type { Mask } from './area-mask.ts';

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  return c;
});
function chunk(name: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = name.charCodeAt(i);
  out.set(data, 8);
  let c = ~0;
  for (let i = 4; i < data.length + 8; i++) c = CRC[(c ^ out[i]!) & 255]! ^ (c >>> 8);
  view.setUint32(data.length + 8, ~c);
  return out;
}

/** 一次喂这么多字节左右。也是不压时一段的长短，一段最多 65535。 */
const BITE = 65_000;
/** 框里那几行：每行开头一个 0（没有滤波），框比蒙版大的地方是 0。 */
function* rowsOf({ at, w, h, data }: Mask, [left, top, right, bottom]: Room): Generator<Uint8Array<ArrayBuffer>> {
  const line = right - left + 1;
  const many = Math.max(1, Math.floor(BITE / line));
  const from = Math.max(left, at[0]);
  const to = Math.min(right, at[0] + w);
  for (let y = top; y < bottom; y += many) {
    const rows = Math.min(many, bottom - y);
    const out = new Uint8Array(line * rows);
    for (let j = 0; j < rows; j++) {
      const row = y + j - at[1];
      if (row >= 0 && row < h && to > from) out.set(data.subarray(row * w + from - at[0], row * w + to - at[0]), j * line + 1 + from - left);
    }
    yield out;
  }
}
/** 不压的 zlib：一段一段原样装，末尾一个校验数。 */
function* stored(rows: Iterable<Uint8Array>): Generator<Uint8Array> {
  yield Uint8Array.of(0x78, 0x01);
  let [a, b] = [1, 0];
  for (const some of rows) {
    yield Uint8Array.of(0, some.length & 255, some.length >> 8, ~some.length & 255, (~some.length >> 8) & 255);
    yield some;
    for (const v of some) {
      a = (a + v) % 65521;
      b = (b + a) % 65521;
    }
  }
  yield Uint8Array.of(1, 0, 0, 255, 255, b >> 8, b & 255, a >> 8, a & 255);
}
function joined(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((sum, one) => sum + one.length, 0));
  let at = 0;
  for (const one of parts) {
    out.set(one, at);
    at += one.length;
  }
  return out;
}

/** `box`：存哪一块格子。 */
export async function greyPng(mask: Mask, box: Room): Promise<Uint8Array<ArrayBuffer>> {
  const packed: Uint8Array[] = [];
  if (typeof CompressionStream === 'function') {
    const press = new CompressionStream('deflate');
    const to = press.writable.getWriter();
    const fed = (async () => {
      for (const some of rowsOf(mask, box)) await to.write(some);
      await to.close();
    })();
    fed.catch(() => {}); // 读的那一头会抛
    const from = press.readable.getReader();
    for (let one = await from.read(); !one.done; one = await from.read()) packed.push(one.value);
    await fed;
  } else packed.push(...stored(rowsOf(mask, box)));
  const head = new Uint8Array(13);
  const view = new DataView(head.buffer);
  view.setUint32(0, box[2] - box[0]);
  view.setUint32(4, box[3] - box[1]);
  head[8] = 8; // 一格八位，灰度，别的都是 0
  return joined([Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10), chunk('IHDR', head), chunk('IDAT', joined(packed)), chunk('IEND', new Uint8Array(0))]);
}
