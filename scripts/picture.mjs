// 比两张测试台的截图。显卡算出来的文字边缘每次会差一点点，逐字节比就偶尔红；按点比，差得看得见的才算。
import { inflateSync } from 'node:zlib';

/** PNG（8 位、不隔行，浏览器截的都是）→ { width, height, step 每个点几个字节, rows 每个点的字节 }。 */
function decode(png) {
  const [width, height, colour] = [png.readUInt32BE(16), png.readUInt32BE(20), png[25]];
  if (png[24] !== 8 || png[28] !== 0 || ![2, 6].includes(colour)) throw new Error('这种 PNG 不认识');
  const step = colour === 6 ? 4 : 3;
  const parts = [];
  for (let at = 8; at < png.length;) {
    const size = png.readUInt32BE(at);
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') parts.push(png.subarray(at + 8, at + 8 + size));
    at += size + 12;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const line = width * step;
  const rows = Buffer.alloc(line * height);
  for (let y = 0; y < height; y += 1) {
    const how = raw[y * (line + 1)];
    for (let x = 0; x < line; x += 1) {
      const left = x >= step ? rows[y * line + x - step] : 0;
      const up = y ? rows[(y - 1) * line + x] : 0;
      const corner = y && x >= step ? rows[(y - 1) * line + x - step] : 0;
      let add = 0;
      if (how === 1) add = left;
      else if (how === 2) add = up;
      else if (how === 3) add = (left + up) >> 1;
      else if (how === 4) {
        const guess = left + up - corner;
        const [a, b, c] = [Math.abs(guess - left), Math.abs(guess - up), Math.abs(guess - corner)];
        add = a <= b && a <= c ? left : b <= c ? up : corner;
      }
      rows[y * line + x] = (raw[y * (line + 1) + 1 + x] + add) & 255;
    }
  }
  return { width, height, step, rows };
}

/** 两张差在哪：一样是 null，不然 { box: [左, 上, 右, 下], count 差的点数, most 差得最多的一处差多少 }。`slack`：一个点的一种颜色差到这么多还算一样。 */
export function differ(one, two, slack = 0) {
  if (one.equals(two)) return null;
  const [a, b] = [decode(one), decode(two)];
  if (a.width !== b.width || a.height !== b.height) return { box: [0, 0, b.width, b.height], count: Infinity, most: 255 };
  let [count, most] = [0, 0];
  const box = [Infinity, Infinity, -1, -1];
  for (let at = 0, y = 0; y < a.height; y += 1) for (let x = 0; x < a.width; x += 1, at += 1) {
    let off = 0;
    for (let c = 0; c < 3; c += 1) off = Math.max(off, Math.abs(a.rows[at * a.step + c] - b.rows[at * b.step + c]));
    if (off <= slack) continue;
    count += 1;
    most = Math.max(most, off);
    box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y);
  }
  return count ? { box, count, most } : null;
}
