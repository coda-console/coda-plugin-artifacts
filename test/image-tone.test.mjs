// 调颜色新的几样（tone.mjs、base.mjs，和 scene、core 接上它们的地方）：底图取的是哪一处，页面和后台一个字节不差，料没到怎么办，只混一次。
// 每一条「一样」都另配一条「真的变了」。随机种子从 1040001 起。文档那一半（补零、去零）在 image-tone-doc.test.mjs。
import assert from 'node:assert/strict';
import test from 'node:test';
import { layersOf, placesOver } from '../plugin/lib/image/doc.mjs';
import { frameOf, planeOf } from '../plugin/lib/image/frame.mjs';
import { resize } from '../plugin/lib/image/pixels.mjs';
import { shotAt } from '../plugin/lib/image/scene.mjs';
import { around, baseAt, byColour, curve, familiesOf, gains, lumOf, shadowsHighlights, vibrance } from '../plugin/lib/image/tone.mjs';
import { photoOn } from '../plugin/lib/image/warp.mjs';
import { counter, randomFrame } from './support/frame-rounds.mjs';
import { cellsOf } from './support/framed-rounds.mjs';
import { blob, fresh, randomTone, reddens, world } from './support/image-world.mjs';
import { random } from './support/random.mjs';

const SEED = 1_040_001, SRC = 'a'.repeat(64);
const ZERO = { type: 'tone', light: 0, contrast: 0, warm: 0, saturation: 0 };
const toned = (more, looks = {}, ord = '5') => ({ kind: 'adjust', name: '调', by: 'agent', place: { in: null, ord }, adjust: { ...ZERO, ...more }, ...looks });
const docs = (w, h, layers = {}, { frame, kind = 'png' } = {}) => new Map([
  ['canvas', { v: 1, w, h, src: SRC, kind, space: 'srgb' }], ['layers/photo', { kind: 'photo', name: '照片', by: 'file', place: { in: null, ord: '1' }, px: SRC }],
  ...Object.entries(layers).map(([id, layer]) => [`layers/${id}`, layer]), ...(frame ? [['frame', frame]] : []),
]);
const same = (a, b, why) => {
  assert.equal(a.length, b.length, why);
  const at = a.findIndex((v, i) => v !== b[i]);
  if (at >= 0) assert.fail(`${why}：第 ${at >> 2} 个点起不一样，${[...a.subarray(at & ~3, (at & ~3) + 4)]} 和 ${[...b.subarray(at & ~3, (at & ~3) + 4)]}`);
};
const differs = (a, b) => a.some((v, i) => v !== b[i]);
/** 照片缩到 n 分之一，整块；`side`：切成这么大的几块，像页面那样，每块都是另一份。 */
function photoAt(photo, n, side) {
  const it = resize(photo, Math.ceil(photo.w / n), Math.ceil(photo.h / n));
  if (!side) return { ...it, at: [0, 0] };
  return cellsOf(random(side), it.w, it.h, side).map(([x, y, w, h]) => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let j = 0; j < h; j++) data.set(it.data.subarray(((y + j) * it.w + x) * 4, ((y + j) * it.w + x + w) * 4), j * w * 4);
    return { w, h, at: [x, y], data };
  });
}
/** 裁过的，照片取成那一块。 */
const framedPhoto = (documents, photo, n, size) => {
  const plane = frameOf(documents);
  if (plane.way === 'same') return photoAt(photo, n);
  const [, , w, h] = shotAt(plane, n, size);
  return { ...photoOn(documents.get('canvas'), documents.get('frame'), n > 2 ? resize(photo, Math.ceil(photo.w / n), Math.ceil(photo.h / n)) : photo, [w, h]), at: [0, 0] };
};
/** 只有照片和调色的图：一张画完。回 { doc, get, px, bases }。 */
function drawn(code, documents, photo, { n = 1, size } = {}) {
  const bases = code.basesOf(documents, { pieceOf: () => photoAt(photo, 8) }), piece = framedPhoto(documents, photo, n, size);
  const [doc, get] = code.scene(documents, { n, size, framed: true, pieceOf: () => piece, bases });
  return { doc, get, bases, px: code.render(doc, get, 0, 0, doc.w, doc.h) };
}
const CODE = await fresh();

// ---- 底图取的是哪一处 ----
const QUAD = [[10, 8], [90, 12], [85, 70], [14, 75]], FLAT = planeOf({ w: 101, h: 81 }, { box: { at: [0, 0], size: [40, 40], tilt: 0, quad: QUAD } });
const flatSize = (() => { // 拉正以后整张多大：和 frame.mjs 一个数，只为写出那份裁法
  const corner = (p) => { const [a, b, c, d, e, f, g, h, i] = FLAT.map, k = g * p[0] + h * p[1] + i; return [(a * p[0] + b * p[1] + c) / k, (d * p[0] + e * p[1] + f) / k]; };
  return corner(QUAD[2]).map(Math.round);
})();
/** 101 × 81 的图，底图 13 × 11。[裁法, 怎么画, [画布上的格子 → 底图上的格子，手算的]…]。 */
const KNOWN = {
  '宽 101，不缩': [undefined, {}, [[0, 0], [-0.43564356, -0.43209877]], [[100, 80], [12.43564356, 10.43209877]]],
  '宽 101，缩两倍': [undefined, { n: 2 }, [[50, 40], [12.37254902, 10.36585366]]],
  '宽 101，缩八倍': [undefined, { n: 8 }, [[0, 0], [0, 0]], [[12, 10], [12, 10]]],
  '只设成品宽': [{ size: { w: 50 } }, { n: 101 / 50, size: [50, 40] }, [[0, 0], [-0.37, -0.3625]], [[49, 39], [12.37, 10.3625]]],
  '左边加 20': [{ pad: [0, 0, 0, 20] }, {}, [[20, 0], [-0.43564356, -0.43209877]], [[120, 80], [12.43564356, 10.43209877]]],
  '右转': [{ pose: { turn: 1 } }, {}, [[0, 0], [-0.43564356, 10.43209877]], [[80, 100], [12.43564356, -0.43209877]]],
  '左右翻': [{ pose: { turn: 0, mirror: true } }, {}, [[0, 0], [12.43564356, -0.43209877]], [[100, 80], [-0.43564356, 10.43209877]]],
  // 画布的角（格子正中往外半格）正好是那四个点。
  '拉正': [{ box: { at: [0, 0], size: flatSize, tilt: 0, quad: QUAD } }, {}, [[-0.5, -0.5], [0.78712871, 0.58641975]], [flatSize.map((v) => v - 0.5), [10.44059406, 9.00617284]]],
};
const through = ([a, b, c, d, e, f, g, h, i], [x, y]) => { const k = g * x + h * y + i; return [(a * x + b * y + c) / k, (d * x + e * y + f) / k]; };
const smooth = (w, h, make) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) data.set([...make(x, y), 255], i);
  return { w, h, data };
};
/** 横竖都是一片明一片暗的一张，明暗差得不多（差多了滤波照旧分得开，底图就等于自己）：取偏了小半格就看得出。 */
const HILLS = smooth(101, 81, (x, y) => { const v = ((x >> 4) + (y >> 4)) & 1 ? 64 : 98; return [v + ((x * 7) % 9), v + ((x * 5 + y * 3) % 11), v + ((x ^ y) & 7)]; });

function coordinates(code) {
  for (const [name, [frame, how, ...pairs]] of Object.entries(KNOWN)) {
    const documents = docs(101, 81, { t: toned({ shadows: 60 }) }, { frame }), { doc, bases } = drawn(code, documents, HILLS, how), { map } = doc.layers.at(-1).base;
    assert.deepEqual([bases.get('t').w, bases.get('t').h], [13, 11]);
    for (const [at, want] of pairs) through(map, at).forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 1e-6, `${name} ${at}：到了 ${through(map, at)}，该是 ${want}`));
  }
}
/** 画出来的每个点，等于拿那一处的底图算的；那一处另走一遍几何算，不问 scene。 */
function follows(code) {
  let moved = 0, off = 0, most = 0;
  for (const [name, [frame, how]] of Object.entries(KNOWN)) {
    const make = (more) => docs(101, 81, { t: toned(more) }, { frame }), { doc, px, bases } = drawn(code, make({ shadows: 100, highlights: -40 }), HILLS, how), plain = drawn(code, make({}), HILLS, how).px;
    const plane = frameOf(make({})), grid = bases.get('t'), tune = shadowsHighlights({ shadows: 100, highlights: -40 }), out = [0, 0, 0];
    for (let y = 0, i = 0; y < doc.h; y++) for (let x = 0; x < doc.w; x++, i += 4) {
      if (plain[i + 3] < 255) { assert.equal(px[i + 3], plain[i + 3], name); continue; }
      const [r, g, b] = plain.subarray(i, i + 3), at = through(plane.back, [((x + 0.5) * plane.w) / doc.w, ((y + 0.5) * plane.h) / doc.h]);
      tune(r, g, b, out, baseAt(grid, (at[0] * 13) / 101 - 0.5, (at[1] * 11) / 81 - 0.5, lumOf(r, g, b)));
      const far = Math.max(...out.map((v, c) => Math.abs(px[i + c] - v)));
      if (far) off++;
      most = Math.max(most, far);
      if (Math.abs(out[1] - g) > 3) moved++;
    }
  }
  assert.ok(most <= 1 && off < 5, `有 ${off} 个点不是照那一处算的，最多差 ${most}`); // 换算的先后不一样，末几位差一点，正好压在进位上的会差 1
  assert.ok(moved > 10_000, `只有 ${moved} 个点真的变了`);
}

test('底图取的是哪一处：宽 101、只设成品宽、加边、右转、翻、拉正，对着手算的数', () => {
  coordinates(CODE);
  follows(CODE);
});

const RATIOS = { // 拿 n、8 当比例；忘了退半格；不照裁法换
  '底图照 8 算': [['grid.w / canvas.w', '1 / 8']], '画布照整的几倍算': [['on.w / doc.w', 'Math.round(on.w / doc.w)']], '忘了格子的正中': [['(m[at] + m[at + 1]) / 2 + ', '']], '不照裁法换回原图': [['plane ? plane.back : STILL', 'STILL']],
};
test('照 n、照 8 当比例的几份写坏的，坐标和像素都得红', async () => {
  for (const [name, changes] of Object.entries(RATIOS)) {
    const bad = await fresh([], changes);
    await reddens(async () => coordinates(bad), `${name}，坐标`);
    await reddens(async () => follows(bad), `${name}，像素`);
  }
});

/** 两小块一样的灰，周围一块暗一块亮：调出来要不同，暗的那边亮得多。`own`：拿那一块自己当底图，写坏的。 */
function surroundings(code, own) {
  const picture = smooth(320, 160, (x, y) => { const v = Math.abs(x - 80) < 8 && Math.abs(y - 80) < 8 ? 100 : Math.abs(x - 240) < 8 && Math.abs(y - 80) < 8 ? 100 : x < 160 ? 84 : 116; return [v, v, v]; });
  const documents = docs(320, 160, { t: toned({ shadows: 100 }) }), { doc, get } = drawn(code, documents, picture);
  const at = (x) => {
    if (!own) return code.render(doc, get, x, 80, 1, 1)[0];
    const it = { w: 1, h: 1, data: picture.data.subarray((80 * 320 + x) * 4, (80 * 320 + x) * 4 + 4) }, grid = around(it), layer = doc.layers.at(-1);
    return code.render({ ...doc, layers: [doc.layers[0], { ...layer, base: { px: '自己', map: [0, 0, 0, 0, 0, 0, 0, 0, 1] } }] }, (px) => (px === '自己' ? grid : get(px)), x, 80, 1, 1)[0];
  };
  const [dark, light] = [at(80), at(240)];
  assert.ok(dark > light + 12 && light > 112, `暗的那边 ${dark}，亮的那边 ${light}`);
}
test('颜色一样、周围一明一暗：调出来不同；只看自己的、拿那一块自己当底图的得红', async () => {
  surroundings(CODE);
  await reddens(async () => surroundings(CODE, true), '拿那一块自己当底图');
  const bad = await fresh([['tune(R, G, B, out, near)', 'tune(R, G, B, out, lumOf(R, G, B))']]);
  await reddens(async () => surroundings(bad), '只看自己');
});

/** 消失线那一头、照片外面的点：除出来哪怕落在底图里，也只看自己。 */
function outside(code) {
  const grid = { w: 4, h: 4, a: new Float32Array(16), b: new Float32Array(16).fill(20) }, px = new Uint8ClampedArray([120, 120, 120, 255]);
  const run = (map) => code.render({ w: 1, h: 1, layers: [{ id: 'p', kind: 'pixel', at: [0, 0], w: 1, h: 1, px: 'p', opacity: 1 }, { id: 't', kind: 'adjust', opacity: 1, adjust: { ...ZERO, shadows: 100 }, base: { px: 'b', map } }] }, (one) => (one === 'p' ? px : grid), 0, 0, 1, 1)[0];
  const alone = [0, 0, 0];
  shadowsHighlights({ shadows: 100 })(120, 120, 120, alone, 120);
  assert.notEqual(run([0, 0, 1, 0, 0, 1, 0, 0, 1]), alone[0], '照片里的点该看周围');
  assert.equal(run([0, 0, 9, 0, 0, 1, 0, 0, 1]), alone[0], '照片外面');
  assert.equal(run([0, 0, -1, 0, 0, -1, 0, 0, -1]), alone[0], '消失线那一头，除出来是 (1, 1)');
}
test('落在照片外面的、消失线背后的：只看自己这个点', async () => {
  outside(CODE);
  const bad = await fresh([['d > 0 ? ', 'd !== 0 ? ']]);
  await reddens(async () => outside(bad), '不看正负');
});

// ---- 页面和后台 ----
/** 随便一张图：几层，里面一到三层新的调色，一半裁过。 */
function tonedWorld(seed) {
  const it = world(seed, { cells: seed % 3 === 0 }), { r, documents } = it, canvas = documents.get('canvas');
  for (let i = 0; i < 3; i++) it.add();
  for (let i = 0; i < 4; i++) it.step();
  for (let i = 1 + r.int(3); i > 0; i--) {
    const areas = [...documents.values()].filter((data) => data.area).map((data) => data.area), path = `layers/tone${i}`;
    const [[, place], ...aside] = placesOver(documents, path.slice(7), r.pick(layersOf(documents)).id);
    for (const [one, where] of aside) documents.set(one, { ...documents.get(one), place: where });
    documents.set(path, toned(randomTone(r), { place, ...(r.int(3) ? {} : { opacity: r.int(101) / 100 }), ...(r.int(4) ? {} : { blend: r.pick(['multiply', 'screen', 'luminosity']) }), ...(areas.length > 0 && r.int(2) ? { area: r.pick(areas) } : {}) }));
  }
  for (let i = 0; i < 200 && seed % 2; i++) {
    const frame = randomFrame(r, canvas, { calm: true }), plane = planeOf(canvas, frame);
    if (plane.w * plane.h > 160_000) continue;
    if (r.int(3) === 0) frame.size = { w: Math.max(1, Math.round(plane.w / (1.2 + r.int(30) / 10))) };
    documents.set('frame', frame);
    break;
  }
  const photo = { w: canvas.w, h: canvas.h, data: blob(random(seed + 5), canvas.w, canvas.h, canvas.kind === 'jpeg') }, own = it.pieceOf(1);
  return { ...it, canvas, photo, sizeOf: (layer) => { const { w, h, at } = own(layer); return { w, h, at }; } };
}
/** 页面：料切成小块，缓存一直留着，一格格拼，还隔着取；后台：整块取、整张画、缓存从头开始。 */
async function bothAgree(page, seeds) {
  const { seen, hit } = counter();
  for (const seed of seeds) {
    const { r, documents, pieceOf, maskOf, photo, sizeOf } = tonedWorld(seed), { out, n: own, way } = frameOf(documents), back = await fresh(), why = `种子 ${seed}`;
    const n = way !== 'same' && own > 1 && own < 40 && r.int(2) ? own : r.pick([1, 1, 2, 4, 8]), size = n === own && own > 1 ? [out.w, out.h] : undefined;
    const others = (level) => pieceOf([8, 4, 2, 1].find((v) => level >= v)), piece = framedPhoto(documents, photo, n, size), made = {};
    for (const [name, code, side] of [['page', page, 5], ['back', back, 0]]) {
      const bases = code.basesOf(documents, { maskOf, pieceOf: (layer) => (layer.kind === 'photo' ? photoAt(photo, 8, side) : others(8)(layer)) });
      const [doc, get] = code.scene(documents, { n, size, framed: true, sizeOf, bases, maskOf, pieceOf: (layer) => (layer.kind === 'photo' ? piece : others(n)(layer)) });
      assert.ok(!('lacks' in doc), `${why}：料齐了，底图却不全`);
      made[name] = { doc, get, bases };
    }
    const { doc, get } = made.page, whole = back.render(made.back.doc, made.back.get, 0, 0, doc.w, doc.h), got = new Uint8ClampedArray(whole.length);
    for (const [x, y, w, h] of cellsOf(r, doc.w, doc.h, r.pick([256, 97, 64]))) {
      const one = page.render(doc, get, x, y, w, h);
      for (let j = 0; j < h; j++) got.set(one.subarray(j * w * 4, (j + 1) * w * 4), ((y + j) * doc.w + x) * 4);
    }
    same(got, whole, why);
    const skip = 2 + r.int(3), x = r.int(doc.w), y = r.int(doc.h), w = Math.ceil((doc.w - x) / skip), h = Math.ceil((doc.h - y) / skip), thin = page.render(doc, get, x, y, w, h, skip);
    for (let k = 0; k < 30; k++) {
      const [a, b] = [r.int(w), r.int(h)], i = ((y + b * skip) * doc.w + x + a * skip) * 4, j = (b * w + a) * 4;
      assert.deepEqual([...thin.subarray(j, j + 4)], [...whole.subarray(i, i + 4)], `${why}，隔 ${skip} 取一个`);
    }
    // 真的变了：不给底图画一遍，要不一样。
    const [bare, bareGet] = back.scene(documents, { n, size, framed: true, sizeOf, maskOf, pieceOf: (layer) => (layer.kind === 'photo' ? piece : others(n)(layer)) });
    const based = doc.layers.filter((one) => one.base);
    hit('阴影高光真的改了画面', differs(whole, back.render(bare, bareGet, 0, 0, doc.w, doc.h))), hit('叠着两层', based.length > 1), hit('带圈的', based.some((one) => one.mask)), hit('有混合的', based.some((one) => one.blend !== 'normal'));
    hit('裁过的', way !== 'same' && based.length > 0), hit('照成品的大小合', !!size && based.length > 0), hit('缩小着看', n > 1 && !size && based.length > 0), hit('藏了照片', !!documents.get('layers/photo').hidden && based.length > 0), hit('圈是按像素存的', layersOf(documents).some(({ id, area }) => area?.type === 'pixels' && based.some((one) => one.id === id)));
  }
  return seen;
}
const run = (from, many) => Array.from({ length: many }, (_, i) => from + i);
const [FROM, TO] = (process.env.IMAGE_TONE_SEEDS ?? `${SEED}-${SEED + 119}`).split('-').map(Number);

test('页面和后台：料切成块、一格格拼、隔点取，和整张算的一个字节不差；阴影高光真的在起作用', async () => {
  const seen = await bothAgree(await fresh(), run(FROM, TO - FROM + 1));
  for (const name of ['阴影高光真的改了画面', '叠着两层', '带圈的', '有混合的', '裁过的', '照成品的大小合', '缩小着看', '藏了照片', '圈是按像素存的']) assert.ok(seen[name] > 2, `${name}：${JSON.stringify(seen)}`);
});

test('写坏的几份，上面这条得红', async () => {
  const bad = {
    '照格子的边上起算': [[['const X = x + k * step, Y = y + j * step', 'const X = k * step, Y = j * step']], [], []],
    '叠着的，下面那层的底图没给上面': [[], [], [['maskOf, bases: made', 'maskOf, bases: new Map()']]],
    '底图照整档的画布算': [[], [['on.w / doc.w', 'Math.max(1, Math.round(on.w / doc.w))']], []],
  };
  for (const [name, changes] of Object.entries(bad)) {
    const page = await fresh(...changes);
    await reddens(() => bothAgree(page, run(SEED, 60)), name);
  }
});

// ---- 要不要底图、料没到、钥匙 ----
const COLOURS = { w: 100, h: 80, data: blob(random(7), 100, 80, true) };
const SMALL = { kind: 'picture', name: '小图', by: 'agent', place: { in: null, ord: '3' }, px: 'b'.repeat(64), of: [40, 40], at: [30, 20], size: [40, 40] };

test('谁要底图：阴影、高光不是 0，没藏着，这回真要画；下面那几层要的先算', () => {
  const made = docs(80, 80, {
    a: toned({ shadows: 10 }, {}, '2'), b: toned({ light: 30, vibrance: 40, greens: { hue: 0, saturation: 20, lightness: 0 } }, {}, '3'), c: toned({ highlights: -10 }, {}, '4'),
    d: toned({ shadows: 10 }, { hidden: true }, '6'), e: toned({ shadows: 10 }, { opacity: 0 }, '7'), f: { ...toned({}, {}, '8'), adjust: { type: 'curves', rgb: [[0, 0], [255, 200]] } },
  });
  const ids = (documents, only) => CODE.needing(documents, only).map(({ id }) => id);
  assert.deepEqual(ids(made), ['a', 'c']);
  assert.deepEqual(ids(made, ({ id }) => id === 'c'), ['a', 'c'], '只画上面那层，它的底图里照样有下面那层');
  assert.deepEqual(ids(made, ({ id }) => id === 'a'), ['a']);
  assert.deepEqual(ids(made, ({ kind }) => kind === 'photo'), [], '单看照片的不要');
  const area = { type: 'polygon', points: [[0, 0], [9, 0], [9, 9]], feather: 0, about: [{ layer: 'photo', was: [1, 0, 0, 1, 0, 0], saw: { px: SRC } }] };
  const ringed = docs(80, 80, { a: toned({ shadows: 10 }, { area }) });
  assert.deepEqual(ids(ringed), ['a']);
  ringed.set('layers/photo', { ...ringed.get('layers/photo'), hidden: true });
  assert.deepEqual(ids(ringed), [], '圈着的那层藏了，调色停着');
});

test('料没到：照阴影、高光是 0 画，别的几样照算、混合照旧，说得出缺哪几层；半张料不算到了', () => {
  const more = { light: 20, vibrance: 60 }, looks = { blend: 'multiply', opacity: 0.7 };
  const make = (top) => docs(100, 80, { small: SMALL, low: toned({ highlights: -60 }, {}, '4'), t: toned({ ...more, ...top }, looks, '5') }), piece = { ...COLOURS, at: [0, 0] };
  const smallAt = (n) => ({ w: 40 / n, h: 40 / n, at: [0, 0], data: blob(random(3), 40 / n, 40 / n) }), here = smallAt(1), eight = smallAt(8);
  const draw = (documents, bases) => { const [doc, get] = CODE.scene(documents, { pieceOf: ({ kind }) => (kind === 'photo' ? piece : here), bases }); return { doc, px: CODE.render(doc, get, 0, 0, 100, 80) }; };
  const full = photoAt(COLOURS, 8, 4), pieces = (photo, small) => ({ pieceOf: ({ kind }) => (kind === 'photo' ? photo : small) });
  const without = draw(docs(100, 80, { small: SMALL, low: toned({}, {}, '4'), t: toned(more, looks, '5') })), whole = draw(make({ shadows: 80 }), CODE.basesOf(make({ shadows: 80 }), pieces(full, eight)));
  assert.ok(!('lacks' in whole.doc) && !('lacks' in without.doc));
  assert.ok(differs(whole.px, without.px), '到齐了的要不一样');
  for (const [name, photo, small] of [['照片没到', null, eight], ['照片只到了几块', full.slice(1), eight], ['拿别的档顶着', photoAt(COLOURS, 4), eight], ['小图没到', full, null], ['小图是空的几块', full, []]]) {
    const bases = CODE.basesOf(make({ shadows: 80 }), pieces(photo, small)), { doc, px } = draw(make({ shadows: 80 }), bases);
    assert.equal(bases.size, 0, name);
    assert.deepEqual(doc.lacks, ['low', 't'], name);
    same(px, without.px, name);
  }
  // 下面那层没有、上面那层手上有：只缺下面那层。
  const bases = CODE.basesOf(make({ shadows: 80 }), pieces(full, eight));
  bases.delete('low');
  assert.deepEqual(draw(make({ shadows: 80 }), bases).doc.lacks, ['low']);
});

test('底图认的是它底下画了什么：拨自己的杆还是原来那一份，单子一个字不变；底下变了、料换了就另算', () => {
  const eight = photoAt(COLOURS, 8, 4), at = ({ kind }) => (kind === 'photo' ? eight : { w: 5, h: 5, at: [0, 0], data: small }), small = blob(random(3), 5, 5);
  const make = (t = {}, low = {}, more = {}, photo = {}) => { const it = docs(100, 80, { small: { ...SMALL, ...more }, low: toned({ highlights: -60, ...low }, {}, '4'), t: toned({ shadows: 80, ...t.adjust }, t.looks, '5'), top: { ...SMALL, place: { in: null, ord: '9' } } }); it.set('layers/photo', { ...it.get('layers/photo'), ...photo }); return it; };
  const was = CODE.basesOf(make(), { pieceOf: at }), next = (documents, pieceOf = at) => CODE.basesOf(documents, { pieceOf, was });
  const kept = (made) => ['low', 't'].filter((id) => made.get(id) === was.get(id));
  const area = { type: 'polygon', points: [[0, 0], [90, 0], [90, 70]], feather: 3, about: [{ layer: 'photo', was: [1, 0, 0, 1, 0, 0], saw: { px: SRC } }] };
  assert.deepEqual(kept(next(make({ adjust: { shadows: -30, light: 40 }, looks: { opacity: 0.4, blend: 'screen', area } }))), ['low', 't']);
  assert.deepEqual(kept(next(make({}, {}, {}, {}).set('layers/top', { ...SMALL, place: { in: null, ord: '9' }, at: [0, 0] }))), ['low', 't'], '上面的层动了，与它无关');
  assert.deepEqual(kept(next(make({}, { light: 5 }))), ['low'], '下面那层的杆，只影响上面那层');
  assert.deepEqual(kept(next(make({}, {}, { at: [0, 0] }))), [], '小图挪了');
  assert.deepEqual(kept(next(make({}, {}, {}, { hidden: true }))), [], '照片藏了');
  assert.deepEqual(kept(next(make(), (layer) => (layer.kind === 'photo' ? eight.map((one) => ({ ...one, data: one.data.slice() })) : at(layer)))), [], '照片换了一份');
  // 换掉的和没换的，算出来的是真的不同、真的一样。
  const again = next(make({}, { light: 5 })), scratch = CODE.basesOf(make({}, { light: 5 }), { pieceOf: at });
  assert.deepEqual([again.get('t').a, again.get('t').b], [scratch.get('t').a, scratch.get('t').b]);
  assert.notDeepEqual(again.get('t').b, was.get('t').b);
  // 页面照单子认哪几格要重画：底图没换，单子就一样；换了就不一样。
  const list = (documents, bases) => JSON.stringify(CODE.scene(documents, { pieceOf: () => ({ ...COLOURS, at: [0, 0] }), bases })[0].layers.find(({ id }) => id === 't'));
  assert.equal(list(make(), was), list(make(), next(make())));
  assert.notEqual(list(make(), was), list(make(), again));
});

// ---- 一条链，最后混一次 ----
const ALL = { light: 20, contrast: 15, warm: -20, saturation: 25, shadows: 60, highlights: -50, vibrance: 40, greens: { hue: 20, saturation: 30, lightness: -10 }, reds: { hue: -10, saturation: -40, lightness: 5 } };
/** 笨写法：整张照先后一段段调完，当成一张图，用同一种混合叠上去一次。 */
function onceOnly(code) {
  const area = { type: 'polygon', points: [[6, 4], [90, 8], [80, 70], [3, 60]], feather: 6, about: [{ layer: 'photo', was: [1, 0, 0, 1, 0, 0], saw: { px: SRC } }] };
  let far = 0;
  for (const blend of ['normal', 'multiply', 'overlay', 'color']) for (const looks of [{}, { opacity: 0.5 }, { area }, { area, opacity: 0.5 }]) {
    const documents = docs(100, 80, { t: toned(ALL, { blend, ...looks }) }), { doc, get, px, bases } = drawn(code, documents, COLOURS), photo = COLOURS.data, baked = new Uint8ClampedArray(photo.length), out = [0, 0, 0];
    const steps = [{ light: 20, contrast: 15, warm: -20, saturation: 25 }, { vibrance: 40 }, { greens: ALL.greens, reds: ALL.reds }].map((more) => code.adjuster({ ...ZERO, ...more })), first = shadowsHighlights({ shadows: 60, highlights: -50 }), { mask } = doc.layers.at(-1);
    const shape = mask && get(mask.px).block(0, 0);
    for (let y = 0, i = 0; y < 80; y++) for (let x = 0; x < 100; x++, i += 4) {
      const [r, g, b] = photo.subarray(i, i + 3), inside = !mask || (x >= mask.at[0] && y >= mask.at[1] && x < mask.at[0] + mask.w && y < mask.at[1] + mask.h);
      first(r, g, b, out, baseAt(bases.get('t'), ((x + 0.5) * 13) / 100 - 0.5, ((y + 0.5) * 10) / 80 - 0.5, lumOf(r, g, b)));
      for (const step of steps) step(...out, out);
      baked.set([...out, !inside ? 0 : mask ? shape[(y - mask.at[1]) * mask.w + x - mask.at[0]] : 255], i);
    }
    const want = code.render({ ...doc, layers: [doc.layers[0], { id: 'baked', kind: 'pixel', at: [0, 0], w: 100, h: 80, px: '调好的', opacity: looks.opacity ?? 1, blend }] }, (one) => (one === '调好的' ? baked : get(one)), 0, 0, 100, 80);
    px.forEach((v, i) => assert.ok(Math.abs(v - want[i]) <= (looks.area || looks.opacity ? 1 : 0), `${blend} ${JSON.stringify(looks)} 第 ${i >> 2} 个点：${v}，该是 ${want[i]}`));
    if (Math.max(...px.map((v, i) => Math.abs(v - photo[i]))) > 40) far++;
  }
  assert.equal(far, 16, '每一种都该看得出变了');
}
test('七样全开，半透明、带羽化的圈、几种混合：等于整张调完再混一次', async () => {
  onceOnly(CODE);
  const bad = {
    '先后反了': [['if (vivid) vivid(out[0], out[1], out[2], out);\n      if (dye) dye(out[0], out[1], out[2], out);', 'if (dye) dye(out[0], out[1], out[2], out);\n      if (vivid) vivid(out[0], out[1], out[2], out);']],
    '阴影高光自己先混了一遍': [['tune(R, G, B, out, near);', 'tune(R, G, B, out, near);\n      out[0] = Math.round(out[0] * a + R * (1 - a));']],
  };
  for (const [name, changes] of Object.entries(bad)) {
    const broken = await fresh(changes);
    await reddens(async () => onceOnly(broken), name);
  }
});

test('新的几样都是 0：和只写旧的四样一个字节不差，不要底图', () => {
  for (const blend of ['normal', 'multiply', 'luminosity']) for (const old of [{}, { light: 30, contrast: -20, warm: 15, saturation: -40 }]) {
    const none = Object.fromEntries(['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas'].map((name) => [name, { hue: 0, saturation: 0, lightness: 0 }]));
    const [a, b, c] = [old, { ...old, shadows: 0, highlights: 0, vibrance: 0, ...none }, { ...old, vibrance: 30 }].map((more) => drawn(CODE, docs(100, 80, { t: toned(more, { blend }) }), COLOURS));
    same(a.px, b.px, blend);
    assert.equal(b.bases.size, 0);
    assert.ok(differs(a.px, c.px), '鲜艳度 30 要看得出');
  }
});

// ---- 算式，对着手算的数 ----
const tuned = (tune, rgb, near) => { const out = [0, 0, 0]; tune(...rgb, out, near); return out; };

test('阴影、高光：两头不动、越亮的还是越亮；拉到 100，暗点亮这么多，偏色不超过两倍', () => {
  for (let a = -10; a <= 10; a++) for (let b = -10; b <= 10; b++) {
    let last = 0;
    for (let i = 0; i <= 500; i++) {
      const y = curve(i / 500, a / 10, b / 10);
      assert.ok(y >= last - 1e-12, `${a} ${b} ${i}`);
      last = y;
    }
    assert.ok(curve(0, a / 10, b / 10) === 0 && Math.abs(last - 1) < 1e-12);
  }
  assert.ok(gains(0, 0).slice(1).every((v) => Math.abs(v - 1) < 1e-12));
  const up = shadowsHighlights({ shadows: 100 });
  assert.deepEqual([[10, 10, 10], [20, 20, 20], [255, 255, 255]].map((rgb) => tuned(up, rgb, rgb[0])[0]), [26, 48, 255]);
  for (let r = 0; r < 40; r += 2) for (let g = 0; g < 40; g += 3) for (let b = 0; b < 40; b += 3) {
    if (lumOf(r, g, b) >= 16) continue;
    const out = tuned(up, [r, g, b], lumOf(r, g, b));
    assert.ok(Math.max(...out) - Math.min(...out) <= 2 * (Math.max(r, g, b) - Math.min(r, g, b)) + 1, `${[r, g, b]} → ${out}`);
  }
});

test('底图：透明的地方不算进去；什么都没有的地方只看自己；周围一圈是长边的六十分之一，最少两格', () => {
  const w = 40, h = 30, data = new Uint8ClampedArray(w * h * 4);
  for (let y = 10; y < 20; y++) for (let x = 10; x < 30; x++) data.set([120, 120, 120, 255], (y * w + x) * 4);
  const grid = around({ w, h, data });
  assert.ok(Math.abs(baseAt(grid, 10, 10, 120) - 120) < 0.01, '边上不因为旁边透明而变暗');
  assert.equal(baseAt(grid, 1, 1, 77), 77, '一片都透明');
  assert.equal(baseAt(grid, -3, 15, 77), 77, '照片外面');
  // 只有一格亮：漫到几格远，就是一圈的两倍（滤两遍）。
  const reach = (long) => { const it = smooth(long, 9, (x) => (x === long >> 1 ? [130, 130, 130] : [100, 100, 100])), { b } = around(it); return [...b.subarray(4 * long, 5 * long)].filter((v) => Math.abs(v - 100) > 0.02).length; };
  assert.deepEqual([reach(41), reach(301)], [9, 21]);
});

test('按颜色：相邻两种加起来是 1；只调绿，正中、过渡、很淡的各是多少，灰和红一点不变', () => {
  for (let i = 0; i < 6000; i += 7) {
    const [a, b, t] = familiesOf(i / 1000);
    assert.ok(t >= 0 && t <= 1 && b === (a + 1) % 6);
  }
  const green = byColour({ greens: { hue: 0, saturation: 50, lightness: 0 } });
  assert.deepEqual([[60, 180, 60], [120, 180, 60], [100, 116, 100]].map((rgb) => tuned(green, rgb)), [[30, 210, 30], [120, 195, 45], [98, 118, 98]]);
  const strong = byColour({ greens: { hue: 120, saturation: 100, lightness: 50 } });
  for (let v = 0; v < 256; v++) assert.deepEqual([tuned(strong, [v, v, v]), tuned(strong, [v, v >> 1, v >> 1])], [[v, v, v], [v, v >> 1, v >> 1]]);
});

test('鲜艳度：肤色少加一半，往下拨没有这一条；灰不动，0 是原样', () => {
  const [up, down, zero] = [100, -50, 0].map((v) => vibrance({ vibrance: v }));
  assert.deepEqual([[200, 150, 100], [200, 100, 100], [200, 200, 100]].map((rgb) => tuned(up, rgb)), [[218, 148, 77], [235, 91, 91], [205, 205, 47]]);
  assert.deepEqual([tuned(down, [200, 150, 100]), tuned(up, [80, 80, 80]), tuned(zero, [12, 200, 90])], [[187, 152, 117], [80, 80, 80], [12, 200, 90]]);
});
