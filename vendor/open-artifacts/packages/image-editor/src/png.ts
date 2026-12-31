// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 自己解 PNG 和压过的像素。不经画布：画布会照屏幕换颜色、半透明的还会丢精度，解出来就和写进文件的对不上了。
 * 只认后台切块时出的那一种、存着的蒙版：每样 8 位、不隔行、不用调色板。
 */
export const inflate = async (bytes: Uint8Array): Promise<Uint8Array> =>
  new Uint8Array(await new Response(streamed(bytes)).arrayBuffer());
const streamed = (bytes: Uint8Array): ReadableStream<Uint8Array> => new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
/** 解开正好是 `size` 个字节的：一段一段直接放进去，不像上面那样先攒齐再合成一份，大的一张少占一整份。 */
export async function inflated(bytes: Uint8Array, size: number): Promise<Uint8Array> {
  const out = new Uint8Array(size);
  let at = 0;
  const reader = streamed(bytes).getReader();
  for (let next = await reader.read(); !next.done; at += next.value.length, next = await reader.read()) {
    if (at + next.value.length > size) break;
    out.set(next.value, at);
  }
  if (at !== size) throw new Error('像素的多少对不上');
  return out;
}

/** 颜色类型 → 一点几个数。 */
const SAMPLES: Record<number, number> = { 0: 1, 2: 3, 4: 2, 6: 4 };

interface Raw { w: number; h: number; data: Uint8Array }
export async function decodePng(bytes: Uint8Array): Promise<Raw> {
  const { w, h, each, data } = await opened(bytes);
  return { w, h, data: spread(data, w, h, each) };
}
/** 一点一个灰度的（圈的蒙版）：不摊成四份，大的一张摊开要近百 MB。 */
export async function decodeGrey(bytes: Uint8Array): Promise<Raw> {
  const { w, h, each, data } = await opened(bytes);
  if (each !== 1) throw new Error('这张蒙版不是灰度的');
  return { w, h, data };
}
async function opened(bytes: Uint8Array): Promise<Raw & { each: number }> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0) !== 0x89504e47) throw new Error('不是 PNG');
  const parts: Uint8Array[] = [];
  let w = 0;
  let h = 0;
  let each = 0;
  for (let at = 8; at < bytes.length;) {
    const size = view.getUint32(at);
    const name = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (name === 'IHDR') {
      w = view.getUint32(at + 8);
      h = view.getUint32(at + 12);
      each = bytes[at + 16] === 8 && bytes[at + 20] === 0 ? SAMPLES[bytes[at + 17]!] ?? 0 : 0;
      if (each === 0) throw new Error('这种 PNG 解不了');
    } else if (name === 'IDAT') parts.push(bytes.subarray(at + 8, at + 8 + size));
    at += size + 12;
  }
  const packed = new Uint8Array(parts.reduce((sum, one) => sum + one.length, 0));
  let from = 0;
  for (const one of parts) {
    packed.set(one, from);
    from += one.length;
  }
  return { w, h, each, data: unfilter(await inflate(packed), w * each, h, each) };
}

/** 去掉每一行的滤波：每行头一个字节说用的哪种。就地改，回答去掉行头以后的。 */
function unfilter(raw: Uint8Array, line: number, h: number, each: number): Uint8Array {
  if (raw.length < (line + 1) * h) throw new Error('PNG 缺了一截');
  const out = new Uint8Array(line * h);
  for (let y = 0; y < h; y++) {
    const kind = raw[y * (line + 1)]!;
    const row = y * line;
    const from = y * (line + 1) + 1;
    if (kind === 0) {
      out.set(raw.subarray(from, from + line), row);
      continue;
    }
    for (let i = 0; i < line; i++) {
      const left = i >= each ? out[row + i - each]! : 0;
      const up = y > 0 ? out[row + i - line]! : 0;
      let add = 0;
      if (kind === 1) add = left;
      else if (kind === 2) add = up;
      else if (kind === 3) add = (left + up) >> 1;
      else if (kind === 4) {
        const corner = i >= each && y > 0 ? out[row + i - line - each]! : 0;
        const [a, b, c] = [Math.abs(up - corner), Math.abs(left - corner), Math.abs(left + up - 2 * corner)];
        add = a <= b && a <= c ? left : b <= c ? up : corner;
      }
      out[row + i] = raw[from + i]! + add;
    }
  }
  return out;
}

/** 一律摊成红绿蓝加透明。 */
function spread(data: Uint8Array, w: number, h: number, each: number): Uint8Array {
  if (each === 4) return data;
  const out = new Uint8Array(w * h * 4);
  for (let i = 0, p = 0; i < w * h; i++, p += each) {
    const grey = each < 3;
    out[i * 4] = data[p]!;
    out[i * 4 + 1] = data[grey ? p : p + 1]!;
    out[i * 4 + 2] = data[grey ? p : p + 2]!;
    out[i * 4 + 3] = each === 2 ? data[p + 1]! : 255;
  }
  return out;
}
