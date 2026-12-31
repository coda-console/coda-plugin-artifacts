// 图片内核的随机测试共用的：随机的图层和像素、故意改坏的版本。不引三个图片库，干净的检出就能跑。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BLENDS } from '../../plugin/lib/image/core.mjs';
import { layersOf, matrixOf, placesOver, sawOf } from '../../plugin/lib/image/doc.mjs';
import { randomBox, randomMask } from './image-cells.mjs';
import { random } from './random.mjs';

const HOME = new URL('../../plugin/lib/image/', import.meta.url);
let copies = 0;

/**
 * 载入 `file` 的另一份：`changes` 是 [[原句, 换成]…]，每句要正好有一处；不给就是照原样，只是缓存从头开始。
 * `using`：它引的别的文件换成哪一份（{ './core.mjs': 地址 }）。`until`：只要这一句（正好一处）之前的；`more`：后面再接几句。回 { 模块…, url }。
 */
export async function another(file, changes = [], using = {}, { until, more = '' } = {}) {
  const home = new URL(file, HOME);
  let code = readFileSync(home, 'utf8');
  if (until !== undefined) {
    if (code.split(until).length !== 2) throw new Error(`${file} 里这一句不是正好一处：${until}`);
    code = `${code.split(until)[0]}\n${more}`;
  }
  for (const [from, to] of changes) {
    if (code.split(from).length !== 2) throw new Error(`${file} 里这一句不是正好一处：${from}`);
    code = code.replace(from, () => to);
  }
  code = code.replaceAll('import.meta.url', JSON.stringify(home.href))
    .replace(/(\bfrom |\bimport )'([^']+)'/g, (_, word, name) => `${word}'${using[name] ?? (/^\.|^node:/.test(name) ? new URL(name, home).href : import.meta.resolve(name))}'`);
  const url = `data:text/javascript;base64,${Buffer.from(`${code}\n// 第 ${++copies} 份`).toString('base64')}`;
  return { ...await import(url), url };
}

/** 故意写坏的一份跑 `run`，得是核对出来不对（AssertionError）才算红；载入不了、抛别的错都不算。 */
export const reddens = (run, name) => assert.rejects(run, (error) => {
  assert.equal(error.name, 'AssertionError', `${name}：不是核对出来的，是 ${error.stack}`);
  return true;
}, name);

/** 照原样的 core、scene 和 base 各一份新的，缓存都是空的。 */
export async function fresh(core = [], scene = [], base = []) {
  const one = await another('core.mjs', core), two = await another('scene.mjs', scene, { './core.mjs': one.url });
  return { ...one, ...two, ...await another('base.mjs', base, { './core.mjs': one.url, './scene.mjs': two.url }) };
}

const hex = (r, n) => Array.from({ length: n }, () => r.int(16).toString(16)).join('');

/** 一块随便的像素：几块不一样透明的方块，边上空着一点。 */
export function blob(r, w, h, solid = false) {
  const data = new Uint8ClampedArray(w * h * 4);
  const [a, b, c, shift] = [r.int(256), r.int(256), r.int(256), r.int(5)];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, cell = ((x >> 3) * 7 + (y >> 3) * 13 + shift) % 5;
      data[i] = (a + x * 3 + cell * 40) & 255;
      data[i + 1] = (b + y * 5) & 255;
      data[i + 2] = (c + (x ^ y)) & 255;
      data[i + 3] = solid ? 255 : [255, 0, 128, 255, 37][cell];
    }
  }
  return data;
}

const curve = (r) => {
  const xs = [...new Set(Array.from({ length: 2 + r.int(5) }, () => r.int(256)))].sort((x, y) => x - y);
  return xs.length < 2 ? [[0, 0], [255, 255]] : xs.map((x) => [x, r.int(256)]);
};
const percent = (r) => r.int(201) - 100;
export const randomAdjust = (r) => r.pick([
  () => ({ type: 'tone', light: percent(r), contrast: r.pick([0, percent(r)]), warm: r.pick([0, percent(r)]), saturation: r.pick([0, percent(r)]) }),
  () => ({ type: 'curves', rgb: curve(r), ...(r.int(2) ? { blue: curve(r) } : {}) }),
  () => ({ type: 'levels', black: r.int(100), white: 101 + r.int(155), outBlack: r.int(256), outWhite: r.int(256) }),
  () => ({ type: 'brightness/contrast', brightness: percent(r), contrast: percent(r) }),
  () => ({ type: 'white balance', warm: percent(r), tint: percent(r) }),
  () => ({ type: 'hue/saturation', hue: r.int(361) - 180, saturation: percent(r), lightness: percent(r) }),
  () => ({ type: 'black & white' }),
  () => ({ type: 'invert' }),
])();

const FAMILIES = ['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas'];
/** 随便一栏调色，新的几样照正写法：是 0 的不写，一种颜色三个数写齐。阴影、高光至少有一样。 */
export function randomTone(r) {
  const out = { type: 'tone', light: r.pick([0, percent(r)]), contrast: r.pick([0, percent(r)]), warm: r.pick([0, percent(r)]), saturation: r.pick([0, percent(r)]) };
  const put = (key, value) => { if (value) out[key] = value; };
  put(r.pick(['shadows', 'highlights']), percent(r) || 40);
  put('shadows', out.shadows ?? r.pick([0, percent(r)]));
  put('highlights', out.highlights ?? r.pick([0, percent(r)]));
  put('vibrance', r.pick([0, percent(r)]));
  for (const name of FAMILIES) if (!r.int(4)) out[name] = { hue: r.int(361) - 180, saturation: percent(r), lightness: percent(r) || 1 };
  return out;
}

/** 一张随机的图：文档，和一份不变的像素。`pieceOf` 照现在的文档给像素，内容没变就还是同一份 data。`cells`：圈也有按像素存的、反过来的，照片也有只露一块的，蒙版问 `maskOf`。`holes`：小图也有只露一块的，圈着照片或者圈着自己。 */
export function world(seed, { cells = false, holes = false } = {}) {
  const r = random(seed), w = 40 + r.int(360), h = 40 + r.int(260), src = hex(r, 64);
  const documents = new Map([
    ['canvas', { v: 1, w, h, src, kind: r.pick(['jpeg', 'png', 'webp']), space: 'srgb' }],
    ['layers/photo', { kind: 'photo', name: '照片', by: 'file', place: { in: null, ord: '1' }, px: src }],
  ]);
  const pixels = new Map();
  const made = (key, make) => {
    if (!pixels.has(key)) pixels.set(key, make());
    return pixels.get(key);
  };
  const pieceOf = (n) => (layer) => {
    if (layer.kind === 'photo') { // 切成几块并排的
      const W = Math.ceil(w / n), H = Math.ceil(h / n), size = 150, tiles = [];
      for (let y = 0; y < H; y += size) {
        for (let x = 0; x < W; x += size) {
          const [tw, th] = [Math.min(size, W - x), Math.min(size, H - y)];
          tiles.push(made(`${n} ${x} ${y}`, () => ({ w: tw, h: th, at: [x, y], data: blob(random(seed + x * 7 + y + n), tw, th, documents.get('canvas').kind === 'jpeg') })));
        }
      }
      return tiles;
    }
    if (layer.kind === 'picture') {
      const [pw, ph] = layer.size.map((v) => Math.max(1, Math.round(v / n)));
      return made(`${n} ${layer.px} ${pw} ${ph}`, () => ({ w: pw, h: ph, at: [0, 0], data: blob(random(parseInt(layer.px.slice(0, 6), 16)), pw, ph) }));
    }
    const { t, size } = layer.text, tw = Math.max(1, Math.round((t.length * size) / n)), th = Math.max(1, Math.round((size * 1.2) / n));
    return made(`${n} ${JSON.stringify(layer.text)}`, () => ({ w: tw, h: th, at: [-(tw >> 1), -th], data: blob(random(t.codePointAt(0) * 31 + size), tw, th) }));
  };
  const others = () => [...documents.keys()].filter((path) => /^layers\/(?!photo)/.test(path));
  /** 放到随便哪一层上面：算法是模块的，让开的几层也换。 */
  const over = (path) => {
    const others = layersOf(documents).filter(({ id }) => `layers/${id}` !== path);
    const [[, place], ...aside] = placesOver(documents, path.slice(7), r.pick(others).id);
    for (const [one, where] of aside) documents.set(one, { ...documents.get(one), place: where });
    return place;
  };
  const at = () => [r.int(w + 80) - 40, r.int(h + 80) - 40];
  const glow = () => ({ color: `#${hex(r, 6)}`, blur: r.int(20), opacity: r.int(101) / 100, dx: r.int(9) - 4, dy: r.int(9) - 4 });
  const looks = () => ({ ...(r.int(2) ? { opacity: r.int(101) / 100 } : {}), ...(r.int(3) ? {} : { blend: r.pick(BLENDS) }) });
  const masks = new Map(), maskOf = (layer) => masks.get(layer.area.px) ?? null;
  const shape = (x, y) => {
    if (!cells || r.int(2)) return { type: 'polygon', points: Array.from({ length: 3 + r.int(6) }, () => [x + r.int(200) - 100, y + r.int(200) - 100]) };
    const px = hex(r, 64), { of, box } = randomBox(r, { w, h });
    masks.set(px, randomMask(r, ...of));
    return { type: 'pixels', px, of, box };
  };
  const area = () => {
    const about = [{ layer: 'photo' }, ...others().filter((path) => documents.get(path).kind !== 'adjust').slice(0, r.int(3)).map((path) => ({ layer: path.slice(7) }))].slice(-1 - r.int(2));
    const [x, y] = at();
    const feather = r.pick([0, 0, r.int(40)]);
    return {
      ...shape(x, y), feather, ...(cells && r.int(3) === 0 ? { invert: true } : {}),
      about: about.map(({ layer }) => ({ layer, was: matrixOf(documents.get(`layers/${layer}`)), saw: structuredClone(sawOf(documents.get(`layers/${layer}`))) })),
    };
  };
  let count = 0;
  const add = () => {
    const common = { name: `第 ${++count} 层`, by: 'agent', place: over(`layers/l${count}`), ...looks() };
    documents.set(`layers/l${count}`, r.pick([
      () => ({ kind: 'text', ...common, at: at(), text: { t: '一二三四五'.slice(0, 1 + r.int(5)), size: 8 + r.int(40), weight: 500, color: '#112233', align: 'left', line: 1.2 }, ...(r.int(3) ? { glow: glow() } : {}) }),
      () => ({ kind: 'picture', ...common, px: hex(r, 64), of: [1 + r.int(300), 1 + r.int(300)], at: at(), size: [1 + r.int(150), 1 + r.int(150)] }),
      () => ({ kind: 'adjust', ...common, adjust: randomAdjust(r), ...(r.int(3) ? { area: area() } : {}) }),
    ])());
  };
  /** 照片只露一块，或者回到整张。 */
  const cut = () => {
    const { area: old, ...photo } = documents.get('layers/photo');
    documents.set('layers/photo', old && r.int(2) ? photo : { ...photo, area: { ...area(), about: [{ layer: 'photo', was: [1, 0, 0, 1, 0, 0], saw: { px: src } }] } });
    return '照片露哪一块';
  };
  /** 小图只露一块，或者回到整张：圈多半落在它身上。 */
  const hole = (path) => {
    const { area: old, ...data } = documents.get(path), own = r.int(2) === 0;
    if (old && r.int(3) === 0) return documents.set(path, data), '小图回到整张';
    const ring = area(), by = [data.at[0] + (data.size[0] >> 1) - (w >> 1), data.at[1] + (data.size[1] >> 1) - (h >> 1)];
    if (ring.type === 'polygon') ring.points = ring.points.map((point) => point.map((v, i) => v + (r.int(4) ? by[i] : 0)));
    documents.set(path, { ...data, area: { ...ring, about: [own ? { layer: path.slice(7), was: [data.size[0], 0, 0, data.size[1], ...data.at], saw: { px: data.px } } : { layer: 'photo', was: [1, 0, 0, 1, 0, 0], saw: { px: src } }] } });
    return `小图只露一块，圈着${own ? '自己' : '照片'}`;
  };
  /** 随便动一下，回说得清的名字。 */
  const step = () => {
    const pictures = holes ? others().filter((path) => documents.get(path).kind === 'picture') : [];
    if (pictures.length > 0 && r.int(3) === 0) return hole(r.pick(pictures));
    if (cells && r.int(6) === 0) return cut();
    const path = r.int(5) && others().length ? r.pick(others()) : null;
    if (!path) return add(), '加一层';
    const data = documents.get(path), put = (more) => documents.set(path, { ...data, ...more });
    const move = [r.int(60) - 30, r.int(60) - 30];
    if (data.text && r.int(2)) return put({ text: { ...data.text, t: r.pick(['甲', '乙', '丙']) + data.text.t.slice(r.pick([1, 1, 2])) } }), '改字'; // 多来几次：字数一样、样子不一样，最容易拿到旧的光晕
    if (data.area && r.int(2)) return put({ area: { ...data.area, feather: r.int(40) } }), '改羽化';
    return r.pick([
      () => (data.at ? (put({ at: data.at.map((v, i) => v + move[i]) }), '挪') : '没动'),
      () => (data.text ? (put({ glow: glow() }), '改光晕') : '没动'),
      () => (data.size ? (put({ size: [1 + r.int(150), 1 + r.int(150)] }), '改大小') : '没动'),
      () => (data.adjust ? (put({ adjust: randomAdjust(r) }), '改调色') : '没动'),
      () => (put({ place: over(path) }), '换先后'),
      () => { const { hidden, ...rest } = data; documents.set(path, hidden ? rest : { ...data, hidden: true }); return '藏或显示'; },
      () => (documents.delete(path), '删'),
      () => { const { hidden, ...rest } = documents.get('layers/photo'); documents.set('layers/photo', hidden || r.int(3) ? rest : { ...rest, hidden: true }); return '藏或显示原图'; },
    ])();
  };
  return { r, documents, pieceOf, maskOf, add, step };
}
