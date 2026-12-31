// 图片文件的测试共用的：照样造各种 PNG（不用产品里那份写法）、拼段、改几块、笨办法数颜色。
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { createCanvas, loadImage } = createRequire(new URL('../../plugin/lib/image/', import.meta.url))('@napi-rs/canvas');
export const fixture = (name) => readFileSync(new URL(`../fixtures/image/${name}`, import.meta.url));

/** 不经我们自己的读法，借画布解开。 */
export async function look(bytes) {
  const image = await loadImage(bytes), paper = createCanvas(image.width, image.height), pen = paper.getContext('2d');
  pen.drawImage(image, 0, 0);
  return { w: image.width, h: image.height, data: pen.getImageData(0, 0, image.width, image.height).data };
}
/** 随便一张图存成 WebP（100 是无损）或 JPG。 */
export async function webpOf({ w, h, data }, quality, kind = 'webp') {
  const paper = createCanvas(w, h), pen = paper.getContext('2d'), sheet = pen.createImageData(w, h);
  sheet.data.set(data);
  pen.putImageData(sheet, 0, 0);
  return paper.encode(kind, quality);
}

/** 自己拼的一份色彩配置：三个基色、一条幂次的曲线。不给就是 Adobe RGB（1998）：基色照它的规格换到 D50，幂次 563/256。 */
export function iccOf({ red = [0.60974, 0.31111, 0.01947], green = [0.20528, 0.62567, 0.06087], blue = [0.14919, 0.06322, 0.74457], power = 563 / 256, space = 'RGB ', more = [] } = {}) {
  const xyz = (values) => {
    const out = Buffer.alloc(20);
    out.write('XYZ ', 'latin1');
    values.forEach((v, i) => out.writeInt32BE(Math.round(v * 65536), 8 + i * 4));
    return out;
  };
  const curve = Buffer.alloc(16);
  curve.write('curv', 'latin1');
  curve.writeUInt32BE(1, 8);
  curve.writeUInt16BE(Math.round(power * 256), 12);
  const tags = [['wtpt', xyz([0.9642, 1, 0.8249])], ['rXYZ', xyz(red)], ['gXYZ', xyz(green)], ['bXYZ', xyz(blue)], ['rTRC', curve], ['gTRC', curve], ['bTRC', curve], ...more];
  const head = Buffer.alloc(132 + tags.length * 12);
  head.write('mntr', 12, 'latin1');
  head.write(space, 16, 'latin1');
  head.write('XYZ ', 20, 'latin1');
  head.write('acsp', 36, 'latin1');
  head.writeUInt32BE(0x02100000, 8);
  head.writeUInt32BE(tags.length, 128);
  let at = head.length;
  tags.forEach(([name, body], i) => {
    head.write(name, 132 + i * 12, 'latin1');
    head.writeUInt32BE(at, 136 + i * 12);
    head.writeUInt32BE(body.length, 140 + i * 12);
    at += body.length;
  });
  head.writeUInt32BE(at, 0);
  return Buffer.concat([head, ...tags.map(([, body]) => body)]);
}

export const chunk = (kind, data) => {
  const body = Buffer.concat([Buffer.from(kind, 'latin1'), Buffer.from(data)]), out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
};
export const COUNT = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
/** 照样造一张 PNG。`samples` 一个通道一个数；每行随便挑一种过滤，读的一方五种都得会。 */
export function pngOf({ w, h, bits, type, samples, extra = [] }, r) {
  const count = COUNT[type], row = Math.ceil((w * count * bits) / 8), step = Math.max(1, (count * bits) >> 3), raw = Buffer.alloc(row * h), z = Buffer.alloc((row + 1) * h);
  samples.forEach((v, i) => {
    const y = Math.floor(i / (w * count)), k = i % (w * count);
    if (bits === 16) raw.writeUInt16BE(v, y * row + k * 2);
    else raw[y * row + ((k * bits) >> 3)] |= v << (8 - bits - ((k * bits) & 7));
  });
  for (let y = 0; y < h; y++) {
    const kind = r.int(5);
    z[y * (row + 1)] = kind;
    for (let x = 0; x < row; x++) {
      const a = x >= step ? raw[y * row + x - step] : 0, b = y ? raw[(y - 1) * row + x] : 0, c = x >= step && y ? raw[(y - 1) * row + x - step] : 0, p = a + b - c;
      const near = [a, b, c].reduce((best, v) => (Math.abs(p - v) < Math.abs(p - best) ? v : best));
      z[y * (row + 1) + 1 + x] = raw[y * row + x] - [0, a, b, (a + b) >> 1, near][kind];
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head[8] = bits;
  head[9] = type;
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), ...extra.map(([kind, data]) => chunk(kind, data)), chunk('IDAT', deflateSync(z)), chunk('IEND', [])]);
}
/** 拆成段：[[种类, 内容]…]。 */
export function chunksOf(bytes) {
  const found = [];
  for (let at = 8; at < bytes.length;) {
    const n = bytes.readUInt32BE(at), kind = bytes.toString('latin1', at + 4, at + 8), data = bytes.subarray(at + 8, at + 8 + n);
    if (bytes.readUInt32BE(at + 8 + n) !== crc32(bytes.subarray(at + 4, at + 8 + n))) throw new Error(`${kind} 的校验码不对`);
    found.push([kind, data]);
    at += 12 + n;
  }
  return found;
}
/** 直着读一张不隔行的 8 位或 16 位 PNG：{ bits, type, samples }。另写一份，免得和产品一起错。 */
export function samplesOf(bytes) {
  const parts = chunksOf(bytes), head = parts[0][1], w = head.readUInt32BE(0), h = head.readUInt32BE(4), bits = head[8], type = head[9], step = (COUNT[type] * bits) / 8, row = w * step;
  if (head[12] || bits < 8) throw new Error('只读不隔行的、8 位以上的');
  const z = inflateSync(Buffer.concat(parts.filter(([kind]) => kind === 'IDAT').map(([, data]) => data))), raw = Buffer.alloc(row * h), get = (y, x) => (y < 0 || x < 0 ? 0 : raw[y * row + x]);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < row; x++) {
      const a = get(y, x - step), b = get(y - 1, x), c = y && x >= step ? get(y - 1, x - step) : 0, p = a + b - c;
      const near = [a, b, c].reduce((best, v) => (Math.abs(p - v) < Math.abs(p - best) ? v : best));
      raw[y * row + x] = z[y * (row + 1) + 1 + x] + [0, a, b, (a + b) >> 1, near][z[y * (row + 1)]];
    }
  }
  return { w, h, bits, type, samples: Array.from({ length: w * h * COUNT[type] }, (_, i) => (bits === 16 ? raw.readUInt16BE(i * 2) : raw[i])) };
}

/** 照一段段的写法拼拍摄信息：方向，和一张小缩略图（可不带）。 */
export function exifOf({ turn = 1, thumb = null, little = true, said = 'made for tests' }) {
  const u16 = (v) => { const b = Buffer.alloc(2); little ? b.writeUInt16LE(v) : b.writeUInt16BE(v); return b; }, u32 = (v) => { const b = Buffer.alloc(4); little ? b.writeUInt32LE(v) : b.writeUInt32BE(v); return b; };
  const words = Buffer.from(`${said}\0`), entry = (id, type, n, value) => Buffer.concat([u16(id), u16(type), u32(n), value]);
  const first = 8, second = first + 2 + 24 + 4, wordsAt = second + (thumb ? 2 + 24 + 4 : 0), thumbAt = wordsAt + words.length;
  return Buffer.concat([
    Buffer.from('Exif\0\0'), Buffer.from(little ? 'II' : 'MM'), u16(42), u32(first),
    u16(2), entry(0x10e, 2, words.length, u32(wordsAt)), entry(0x112, 3, 1, Buffer.concat([u16(turn), u16(0)])), u32(thumb ? second : 0),
    ...(thumb ? [u16(2), entry(0x201, 4, 1, u32(thumbAt)), entry(0x202, 4, 1, u32(thumb.length)), u32(0)] : []),
    words, ...(thumb ? [thumb] : []),
  ]);
}
/** 在 JPG 开头插几段 [[标记, 内容]…]。 */
export const withParts = (bytes, parts) => Buffer.concat([bytes.subarray(0, 2), ...parts.map(([mark, data]) => {
  const head = Buffer.from([255, mark, 0, 0]);
  head.writeUInt16BE(data.length + 2, 2);
  return Buffer.concat([head, data]);
}), bytes.subarray(2)]);
export const riff = (parts) => {
  const body = Buffer.concat([Buffer.from('WEBP'), ...parts.map(([kind, data]) => {
    const head = Buffer.alloc(8);
    head.write(kind, 'latin1');
    head.writeUInt32LE(data.length, 4);
    return Buffer.concat([head, data, Buffer.alloc(data.length & 1)]);
  })]), head = Buffer.alloc(8);
  head.write('RIFF');
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
};
/** 一个颜色铺满的无损 WebP，一位一位写的：格式里每边写得到 16384，编码器只编到 16383。 */
export function flatWebp(w, h, [r, g, b, a] = [51, 102, 153, 255]) {
  const bits = [], put = (v, n) => { for (let i = 0; i < n; i++) bits.push((v >> i) & 1); };
  for (const [v, n] of [[0x2f, 8], [w - 1, 14], [h - 1, 14], [0, 4], [0, 3]]) put(v, n); // 开头；透明、版本；不变换、不留颜色、不分组
  for (const v of [g, r, b, a]) for (const [bit, n] of [[1, 1], [0, 1], [1, 1], [v, 8]]) put(bit, n); // 每张码表只有一个数，所以每个点不占一位
  for (const bit of [1, 0, 0, 0]) put(bit, 1);
  const data = Buffer.alloc(Math.ceil(bits.length / 8));
  bits.forEach((bit, i) => { data[i >> 3] |= bit << (i & 7); });
  return riff([['VP8L', data]]);
}
