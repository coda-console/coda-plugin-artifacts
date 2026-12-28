// 色彩配置：认「三个基色加三条曲线」这一种（sRGB、Display P3、Adobe RGB 都是），和只有明暗的灰度那种。查表式的、四色的不认。
import { deflateSync, inflateSync } from 'node:zlib';

/** 一份色彩配置最大多少字节。显示器、相机的几 KB 到几百 KB，印刷用的查表式的也就两三 MB；再大的当认不得。 */
export const MOST_PROFILE = 4 * 1024 * 1024;

const S = [0.4360747, 0.3850649, 0.1430804, 0.2225045, 0.7168786, 0.0606169, 0.0139322, 0.0971045, 0.7141733]; // sRGB 的基色，D50
const WIDE = [0.5151, 0.292, 0.1571, 0.2412, 0.6922, 0.0666, -0.001, 0.0419, 0.7841];
const srgbCurve = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/** { m: 到 XYZ 的九个数, curves: 三条「文件里的数 → 光」, name } */
export const SRGB = Object.freeze({ m: S, curves: [srgbCurve, srgbCurve, srgbCurve], name: 'srgb' });
export const P3 = Object.freeze({ m: WIDE, curves: SRGB.curves, name: 'p3' });

function invert([a, b, c, d, e, f, g, h, i]) {
  const A = e * i - f * h, D = f * g - d * i, G = d * h - e * g, det = a * A + b * D + c * G;
  return [A, c * h - b * i, b * f - c * e, D, a * i - c * g, c * d - a * f, G, b * g - a * h, a * e - b * d].map((v) => v / det);
}
const times = (p, q) => [0, 3, 6].flatMap((r) => [0, 1, 2].map((c) => p[r] * q[c] + p[r + 1] * q[3 + c] + p[r + 2] * q[6 + c]));
const close = (a, b, off) => a.every((v, i) => Math.abs(v - b[i]) < off);

/** 一条曲线。写法不认得就抛错，由 profileOf 接住。 */
function curveOf(tag) {
  const kind = tag.toString('latin1', 0, 4), fixed = (at) => tag.readInt32BE(at) / 65536;
  if (kind === 'curv') {
    const n = tag.readUInt32BE(8);
    if (n === 0) return (v) => v;
    if (n === 1) {
      const power = tag.readUInt16BE(12) / 256;
      return (v) => v ** power;
    }
    if (12 + n * 2 > tag.length) throw new Error('曲线不完整'); // 先核对再开数组：几百个字节也能写着有几千万个点
    const points = Array.from({ length: n }, (_, i) => tag.readUInt16BE(12 + i * 2) / 65535);
    return (v) => {
      const x = v * (n - 1), i = Math.min(n - 2, Math.floor(x));
      return points[i] + (points[i + 1] - points[i]) * (x - i);
    };
  }
  const form = kind === 'para' ? tag.readUInt16BE(8) : -1, count = [1, 3, 4, 5, 7][form];
  if (!count) throw new Error('不认得的曲线');
  const [g, a = 1, b = 0, c = 0, d = 0, e = 0, f = 0] = Array.from({ length: count }, (_, i) => fixed(12 + i * 4));
  if (form === 0) return (v) => v ** g;
  const from = form < 3 ? -b / a : d, up = form === 2 ? c : e, low = form < 3 ? () => up : (v) => c * v + f;
  return (v) => (v >= from ? Math.max(0, a * v + b) ** g + up : low(v));
}

function tagsOf(bytes) {
  const tags = new Map();
  for (let i = 0, n = bytes.readUInt32BE(128); i < n && i < 200; i++) {
    const o = 132 + i * 12, at = bytes.readUInt32BE(o + 4);
    tags.set(bytes.toString('latin1', o, o + 4), bytes.subarray(at, at + bytes.readUInt32BE(o + 8)));
  }
  return tags;
}

/**
 * 灰度的色彩配置套不到彩色上：换成一份彩色的，明暗曲线照抄、基色用 sRGB 的，图里原来的灰看着不变。
 * 灰度图带的本来就是彩色配置的，原样还回去。只收 profileOf 认得的。
 */
export function colored(gray) {
  if (gray.toString('latin1', 16, 20) !== 'GRAY') return gray;
  const from = tagsOf(gray), xyz = (...values) => {
    const out = Buffer.alloc(20);
    out.write('XYZ ', 'latin1');
    values.forEach((v, i) => out.writeInt32BE(Math.round(v * 65536), 8 + i * 4));
    return out;
  };
  const curve = from.get('kTRC'), tags = [
    ...['desc', 'cprt'].filter((k) => from.has(k)).map((k) => [k, from.get(k)]),
    ['wtpt', xyz(0.9642, 1, 0.8249)], ...['rXYZ', 'gXYZ', 'bXYZ'].map((k, i) => [k, xyz(S[i], S[i + 3], S[i + 6])]),
    ...['rTRC', 'gTRC', 'bTRC'].map((k) => [k, curve]),
  ];
  const head = Buffer.alloc(132 + tags.length * 12), bodies = [], placed = new Map();
  gray.copy(head, 0, 0, 84); // 后面那 16 个字节是整份的摘要，留零
  head.write('RGB ', 16, 'latin1');
  head.writeUInt32BE(tags.length, 128);
  let at = head.length;
  tags.forEach(([kind, body], i) => {
    if (!placed.has(body)) {
      placed.set(body, at);
      bodies.push(body, Buffer.alloc(-body.length & 3));
      at += (body.length + 3) & ~3;
    }
    head.write(kind, 132 + i * 12, 'latin1');
    head.writeUInt32BE(placed.get(body), 136 + i * 12);
    head.writeUInt32BE(body.length, 140 + i * 12);
  });
  head.writeUInt32BE(at, 0);
  return Buffer.concat([head, ...bodies]);
}

/**
 * 读一份色彩配置：没带当 sRGB；认得的回 { m, curves, name: 'srgb' | 'p3' | 'other' }，灰度的当基色和 sRGB 一样；认不得回 null。
 * 坏的也是 null：图照看，只是不改。
 */
export function profileOf(bytes) {
  if (!bytes) return SRGB;
  if (bytes.length > MOST_PROFILE) return null;
  try {
    const space = bytes.toString('latin1', 16, 20), tags = tagsOf(bytes), usualIn = (curves) => curves.every((curve) => [0.02, 0.2, 0.5, 0.8].every((v) => Math.abs(curve(v) - srgbCurve(v)) < 0.004));
    if (space === 'GRAY') {
      if (bytes.toString('latin1', 20, 24) !== 'XYZ ') return null; // 曲线说的是明度，不是光
      const curve = curveOf(tags.get('kTRC')), curves = [curve, curve, curve];
      return { m: S, curves, name: usualIn(curves) ? 'srgb' : 'other' };
    }
    if (space !== 'RGB ' || tags.has('A2B0')) return null;
    const xyz = ['rXYZ', 'gXYZ', 'bXYZ'].map((k) => [8, 12, 16].map((o) => tags.get(k).readInt32BE(o) / 65536));
    const m = [0, 1, 2].flatMap((row) => xyz.map((color) => color[row])), curves = ['rTRC', 'gTRC', 'bTRC'].map((k) => curveOf(tags.get(k)));
    const usual = usualIn(curves);
    return { m, curves, name: usual && close(m, S, 0.003) ? 'srgb' : usual && close(m, WIDE, 0.003) ? 'p3' : 'other' };
  } catch {
    return null;
  }
}

/** PNG 的 cICP 段：只认 sRGB 和 Display P3，别的（HDR 那些）回 null。 */
export function profileOfCodes([primaries, transfer, matrix, full]) {
  if (transfer !== 13 || matrix !== 0 || full !== 1) return null;
  return primaries === 1 ? SRGB : primaries === 12 ? P3 : null;
}

/** PNG 的 gAMA 段：没带色彩配置、只写了明暗曲线的。常见的 1/2.2 当 sRGB。 */
export function profileOfGamma(value) {
  if (!value || Math.abs(value - 45455) < 1000) return SRGB;
  const curve = (v) => v ** (100_000 / value);
  return { m: S, curves: [curve, curve, curve], name: 'other' };
}

/** 一份色彩配置装成 PNG 的 iCCP 段里那些字节。 */
export const packProfile = (icc) => Buffer.concat([Buffer.from('icc\0\0', 'latin1'), deflateSync(icc)]);

/** PNG 的 iCCP 段：名字、一个 0、压缩方式，后面是压过的。坏的、解开超过上限的回一份空的，读出来就是「认不得」。 */
export function unpackProfile(data) {
  try {
    return inflateSync(data.subarray(data.indexOf(0) + 2), { maxOutputLength: MOST_PROFILE });
  } catch {
    return Buffer.alloc(0);
  }
}

const STEPS = 4096;
/**
 * 从一个空间换到另一个要查的几张表：{ light: 三张「数 → 光」, m: 九个数, back: 三张「光 → 数」，照开方以后的光摆 }。
 * `convert` 照它算；页面显示时也照它算（image-editor/src/color.ts），两边才对得上。
 */
export function tablesOf(from, to) {
  const m = times(invert(to.m), from.m), light = from.curves.map((curve) => Float64Array.from({ length: 256 }, (_, i) => curve(i / 255)));
  const back = to.curves.map((curve) => { // 光 → 数，倒着查；表按开方摆，暗处才够细
    const table = new Uint8Array(STEPS + 1);
    for (let k = 0, i = 0; k <= STEPS; k++) {
      while (i < 255 && (curve(i / 255) + curve((i + 1) / 255)) / 2 < (k / STEPS) ** 2) i++;
      table[k] = i;
    }
    return table;
  });
  return { light, m, back };
}
/** 把一批 RGBA 的数从一个空间换到另一个，回新的一份；装不下的颜色收到边上。 */
export function convert(data, from, to) {
  const out = new Uint8ClampedArray(data);
  if (from === to || (from.name === to.name && from.name !== 'other')) return out;
  const { light, m, back } = tablesOf(from, to);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const r = light[0][data[i]], g = light[1][data[i + 1]], b = light[2][data[i + 2]];
    for (let q = 0; q < 3; q++) out[i + q] = back[q][Math.round(Math.sqrt(Math.min(1, Math.max(0, m[q * 3] * r + m[q * 3 + 1] * g + m[q * 3 + 2] * b))) * STEPS)];
  }
  return out;
}

/** 一个 '#rrggbb'（sRGB）在那个空间里是哪三个数。 */
export function colorIn(hex, to) {
  const data = Uint8ClampedArray.of(...[1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)), 255);
  return [...convert(data, SRGB, to).subarray(0, 3)];
}
