// 没有裁剪的几份固定文档和像素：拿它们合成，和 0.3.4（还没有裁剪的代码）一个字节不差。见 image-old-composite.test.mjs。
// 这里不引产品代码（生成老底子时用的是老的那一份），不用随机、不带字（不跟着机器的字体走）。
import { createHash } from 'node:crypto';

const SRC = '3c'.repeat(32), WHOLE = [1, 0, 0, 1, 0, 0];
const BLENDS = ['normal', 'multiply', 'screen', 'overlay', 'hard light', 'darken', 'lighten', 'color dodge', 'color burn', 'linear dodge', 'linear burn', 'difference', 'exclusion', 'subtract', 'divide', 'soft light', 'hue', 'saturation', 'color', 'luminosity'];

/** 颜色哪一档都有的一块：红跟着横、绿跟着竖、蓝交错着走；`see` 的带几档透明。 */
function pixels(w, h, see, shift = 0) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) data.set([(x * 3 + shift) % 256, (y * 5 + shift * 2) % 256, ((x ^ y) * 7 + shift * 3) % 256, see ? [255, 255, 128, 37, 0][((x >> 3) + (y >> 2)) % 5] : 255], o);
  return { w, h, data };
}

/** 一份：画布多大、哪种；`layers` 从下到上（照片另给，总在最下面）；`n`：缩到几分之一合。 */
const one = (layers, { kind = 'png', w = 160, h = 120, n = 1, photo = {} } = {}) => ({ kind, w, h, n, layers, photo });
const tone = (more) => ({ kind: 'adjust', adjust: { type: 'tone', light: 0, contrast: 0, warm: 0, saturation: 0, ...more } });
const adjust = (it, more = {}) => ({ kind: 'adjust', adjust: it, ...more });
const small = (more = {}) => ({ kind: 'picture', px: '7d'.repeat(32), of: [60, 40], at: [31, 22], size: [60, 40], ...more });
const ring = (points, feather, it = { type: 'invert' }) => adjust(it, { area: { type: 'polygon', points, feather, about: [{ layer: 'photo', was: WHOLE, saw: { px: SRC } }] } });

export const CASES = {
  ...Object.fromEntries(['light', 'contrast', 'warm', 'saturation'].flatMap((key) => [-63, 41].map((v) => [`四根杆 ${key} ${v}`, one([tone({ [key]: v })])]))),
  '四根杆一起': one([tone({ light: 23, contrast: -17, warm: 31, saturation: -48 })]),
  '曲线': one([adjust({ type: 'curves', rgb: [[0, 12], [64, 40], [190, 221], [255, 250]], blue: [[0, 0], [128, 90], [255, 255]] })]),
  '色阶': one([adjust({ type: 'levels', black: 31, white: 219, outBlack: 9, outWhite: 241 })]),
  '亮度对比': one([adjust({ type: 'brightness/contrast', brightness: 27, contrast: -39 })]),
  '白平衡': one([adjust({ type: 'white balance', warm: -44, tint: 29 })]),
  '色相饱和': one([adjust({ type: 'hue/saturation', hue: 73, saturation: -22, lightness: 14 })]),
  '黑白': one([adjust({ type: 'black & white' })]),
  '反相': one([adjust({ type: 'invert' })]),
  // 每种混合：一张带透明的小图，加一层同样混合的调色。
  ...Object.fromEntries(BLENDS.map((blend) => [`混合 ${blend}`, one([small({ blend }), adjust({ type: 'brightness/contrast', brightness: 20, contrast: 30 }, { blend, opacity: 0.6 })])])),
  '透明度': one([small({ opacity: 0.37 }), adjust({ type: 'invert' }, { opacity: 0.21 }), tone({ light: 30 })]),
  '小图出画、缩一半合': one([small({ at: [-20, 97] }), small({ at: [130, -15], size: [90, 60], of: [90, 60] })], { n: 2 }),
  ...Object.fromEntries([0, 3, 40, 500].map((feather) => [`圈，羽化 ${feather}`, one([ring([[-20, 40], [1300, -80], [1440, 1150], [620, 700], [150, 1180]], feather), ring([[900, 80], [1100, 1050], [200, 500]], feather, { type: 'black & white' })], { w: 1400, h: 1100 })])),
  '圈缩到四分之一合': one([ring([[100, 90], [1300, 300], [500, 1000]], 40)], { w: 1400, h: 1100, n: 4 }),
  '藏了照片的 JPG': one([small({ opacity: 0.8 }), ring([[20, 10], [150, 30], [80, 110]], 5)], { kind: 'jpeg', photo: { hidden: true } }),
  '透明的 webp 上叠着': one([small(), tone({ warm: -50 })], { kind: 'webp' }),
};

/** 每一份合出来的像素的哈希。`scene`、`render`：哪一份代码的。 */
export function hashes(scene, render) {
  return Object.fromEntries(Object.entries(CASES).map(([name, { kind, w, h, n, layers, photo }]) => {
    const documents = new Map([
      ['canvas', { v: 1, w, h, src: SRC, kind, space: 'srgb' }], ['layers/photo', { kind: 'photo', name: '照片', by: 'file', place: { in: null, ord: '1' }, px: SRC, ...photo }],
      ...layers.map((layer, i) => [`layers/l${i}`, { name: `第 ${i} 层`, by: 'person', place: { in: null, ord: `${i + 2}` }, ...layer }]),
    ]);
    const pieceOf = (layer) => {
      if (layer.kind === 'photo') return { ...pixels(Math.ceil(w / n), Math.ceil(h / n), kind !== 'jpeg'), at: [0, 0] };
      return { ...pixels(Math.max(1, Math.round(layer.size[0] / n)), Math.max(1, Math.round(layer.size[1] / n)), true, 91), at: [0, 0] };
    };
    const [doc, get] = scene(documents, { n, pieceOf }), made = render(doc, get, 0, 0, doc.w, doc.h);
    return [name, createHash('sha256').update(`${doc.w}×${doc.h}`).update(made).digest('hex')];
  }));
}
