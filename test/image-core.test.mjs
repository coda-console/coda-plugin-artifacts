// 图片的合成（plugin/lib/image/core.mjs，经 scene.mjs）：一格格补的等于整张重算。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { adjuster, BLENDS, BLOCK, blur, boundsOf, CELL, polygon, render, shelf } from '../plugin/lib/image/core.mjs';
import { blob, fresh, randomAdjust, reddens, world } from './support/image-world.mjs';
import { random } from './support/random.mjs';

const px = (...rgba) => new Uint8ClampedArray(rgba);

test('要进页面的九个文件：不引 node: 和三个图片库，不用各家引擎算得不一样的函数', () => {
  for (const file of ['tone.mjs', 'core.mjs', 'doc.mjs', 'scene.mjs', 'frame.mjs', 'warp.mjs', 'base.mjs', 'items.mjs', 'area.mjs']) {
    const code = readFileSync(new URL(`../plugin/lib/image/${file}`, import.meta.url), 'utf8').replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '');
    const imports = [...code.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*'([^']+)'/g)].map((m) => m[1]);
    assert.deepEqual(imports, {
      'tone.mjs': [], 'core.mjs': ['./tone.mjs'], 'doc.mjs': ['./core.mjs', './tone.mjs'], 'scene.mjs': ['./area.mjs', './core.mjs', './doc.mjs', './frame.mjs', './tone.mjs', './warp.mjs'], 'frame.mjs': ['./doc.mjs'], 'warp.mjs': ['./frame.mjs'],
      'base.mjs': ['./core.mjs', './doc.mjs', './scene.mjs', './tone.mjs'], 'items.mjs': ['./doc.mjs'], 'area.mjs': ['./core.mjs', './doc.mjs', './frame.mjs'],
    }[file]);
    assert.doesNotMatch(code, /\b(?:Buffer|process|require|document|window)\b|\*\*|\bMath\.(?!(?:abs|ceil|floor|max|min|round|sqrt|imul)\b)/, file);
  }
});

/** 同一份 `made`（留着缓存）一路动、一格格补；每一步都和缓存空着的另一份整张算的比。 */
async function rounds(made, seed, { steps = 6, ...kinds } = {}) {
  const { r, documents, pieceOf, maskOf, add, step } = world(seed, kinds), done = [];
  let n = 1;
  for (let i = 0; i < 3; i++) add();
  for (let i = 0; i < steps; i++) {
    done.push(step());
    if (!r.int(4)) n = r.pick([1, 2, 4, 8]);
    const clean = await fresh();
    const [doc, get] = made.scene(documents, { n, pieceOf: pieceOf(n), maskOf }), [doc2, get2] = clean.scene(documents, { n, pieceOf: pieceOf(n), maskOf });
    const want = clean.render(doc2, get2, 0, 0, doc2.w, doc2.h), got = new Uint8ClampedArray(want.length);
    const cells = [], size = r.pick([CELL, 64, 97]);
    for (let y = 0; y < doc.h; y += size) for (let x = 0; x < doc.w; x += size) cells.splice(r.int(cells.length + 1), 0, [x, y]);
    for (const [x, y] of cells) {
      const w = Math.min(size, doc.w - x), h = Math.min(size, doc.h - y), one = made.render(doc, get, x, y, w, h);
      for (let j = 0; j < h; j++) got.set(one.subarray(j * w * 4, (j + 1) * w * 4), ((y + j) * doc.w + x) * 4);
    }
    const why = `种子 ${seed}，第 ${i + 1} 步，n ${n}：${done.join('、')}`;
    assert.ok(Buffer.from(got.buffer).equals(Buffer.from(want.buffer)), why);
    // 隔着取的，就是整张里隔着的那几点。
    const skip = 2 + r.int(3), x = r.int(doc.w), y = r.int(doc.h), w = Math.ceil((doc.w - x) / skip), h = Math.ceil((doc.h - y) / skip);
    const thin = made.render(doc, get, x, y, w, h, skip);
    for (let k = 0; k < 40; k++) {
      const [a, b] = [r.int(w), r.int(h)], i = ((y + b * skip) * doc.w + x + a * skip) * 4, j = (b * w + a) * 4;
      assert.deepEqual([...thin.subarray(j, j + 4)], [...want.subarray(i, i + 4)], `${why}，隔 ${skip} 取一个`);
    }
  }
}

/** 蒙版的块切小：随机的图只有几百点大，照原样一块就装下了，跨不了块。整张算的那一份照旧，一块就是整张。 */
const small = (side) => ['export const BLOCK = 1024;', `export const BLOCK = ${side};`];

test('随机的层、混合、圈、缩几分之一：边改边一格格补，等于从头整张算；蒙版切多小都一样', async () => {
  const made = [await fresh(), await fresh([small(64)])];
  for (let seed = 1; seed <= 40; seed++) for (const one of made) await rounds(one, seed);
});

test('圈按像素存的、反过来的、照片只露一块的混在里面，也一个字节不差', async () => {
  const made = [await fresh(), await fresh([small(64)])];
  for (let seed = 1_059_301; seed <= 1_059_325; seed++) for (const one of made) await rounds(one, seed, { cells: true });
});

test('小图只露一块的混在里面，圈着照片、圈着自己、挪过缩过的，也一个字节不差', async () => {
  const made = [await fresh(), await fresh([small(64)])];
  for (let seed = 1_070_001; seed <= 1_070_012; seed++) for (const one of made) await rounds(one, seed, { cells: true, holes: true });
});

test('故意写坏的几种，上面这条都得红', async () => {
  const broken = {
    '光晕按层认，改了字还是旧的': [[['`${serialOf(px)}|${layer.w}|${r}`', '`${layer.id}|${layer.w}|${r}`']], []],
    '格子的边少算一点': [[['Math.max(0, Math.ceil((start - origin) / step))', 'Math.max(0, Math.floor((start - origin) / step) + 1)']], []],
    '圈的那块不看羽化': [[], [['JSON.stringify([points, feather, doc.w, doc.h])', 'JSON.stringify([points, doc.w, doc.h])']]],
    '圈的那块不看缩了几倍': [[], [['JSON.stringify([points, feather, doc.w, doc.h])', 'JSON.stringify([layer.area.points, layer.area.feather])']]],
  };
  const cut = {
    '蒙版四边少算一点': [['3 * Math.max(1, Math.round(r / 1.5))', '2 * Math.max(1, Math.round(r / 1.5))']],
    '蒙版的块往右错一点': [['Math.max(left, i * BLOCK), Math.max(top', 'Math.max(left, i * BLOCK + 1), Math.max(top']],
    '跨块时只画头一块': [['j <= first(y + (j1 - 1) * step)', 'j <= first(y + j0 * step)']],
    '隔点取时跨到的块数错': [['i <= first(x + (k1 - 1) * step)', 'i <= first(x + k1 - 1)']],
  };
  for (const [name, changes] of Object.entries(cut)) broken[name] = [[small(64), ...changes], []];
  broken['缓存不分第几块'] = [[small(64)], [['`${code} ${i},${j}`', 'code']]];
  for (const [name, changes] of Object.entries(broken)) {
    const made = await fresh(...changes);
    await reddens(async () => { for (let seed = 1; seed <= 40; seed++) await rounds(made, seed); }, name);
  }
});

test('缓存有数：最多 100 份、64 MB，刚放的总留着；拖着改大小不会越积越多', () => {
  const one = shelf(3, 100), make = (n) => () => ({ px: new Uint8Array(n) });
  one.take('a', make(10));
  one.take('b', make(10));
  one.take('c', make(10));
  one.take('a', () => assert.fail('还在，不该重做'));
  one.take('d', make(10));
  assert.deepEqual([one.size, one.bytes], [3, 30]);
  one.take('a', () => assert.fail('刚用过，不该先扔'));
  one.take('大', make(500));
  assert.deepEqual([one.size, one.bytes], [1, 500]);
});

test('每种混合叠在不透明的底上，都在 0～255 里；普通的盖住就是上面那个颜色', () => {
  for (const blend of BLENDS) {
    const layers = [{ id: 'a', kind: 'fill', color: [200, 100, 20] }, { id: 'b', kind: 'pixel', at: [0, 0], w: 1, h: 1, px: 'p', opacity: 1, blend }];
    const out = render({ w: 1, h: 1, layers }, () => px(30, 160, 250, 255), 0, 0, 1, 1);
    assert.equal(out[3], 255, blend);
    if (blend === 'normal') assert.deepEqual([...out], [30, 160, 250, 255]);
    if (blend === 'multiply') assert.deepEqual([...out], [24, 63, 20, 255]);
  }
  assert.throws(() => render({ w: 1, h: 1, layers: [{ kind: 'pixel', at: [0, 0], w: 1, h: 1, px: 'p', blend: '没有的' }] }, () => px(1, 1, 1, 255), 0, 0, 1, 1), /不认识的混合/);
});

const PLACE = { in: null, ord: '5' }, SRC = 'a'.repeat(64);
const RING = { type: 'polygon', points: [[6, 4], [34, 8], [28, 26], [3, 20]], feather: 3, about: [{ layer: 'photo', was: [1, 0, 0, 1, 0, 0], saw: { px: SRC } }] };
/** 一张底图，上面一层带混合的调色：经 scene 转、render 画。`alone`：只画底图。 */
function tuned(made, data, w, h, { blend, opacity, area, adjust }) {
  const documents = new Map([
    ['canvas', { v: 1, w, h, src: SRC, kind: 'png', space: 'srgb' }], ['layers/photo', { kind: 'photo', name: '照片', by: 'file', place: { in: null, ord: '1' }, px: SRC }],
    ['layers/tone', { kind: 'adjust', name: '调', by: 'agent', place: PLACE, adjust, ...(blend ? { blend } : {}), ...(opacity === undefined ? {} : { opacity }), ...(area ? { area: RING } : {}) }],
  ]);
  const [doc, get] = made.scene(documents, { pieceOf: () => ({ w, h, at: [0, 0], data }) }), draw = (layers, more = get) => made.render({ w, h, layers }, more, 0, 0, w, h);
  const mask = doc.layers.at(-1).mask, shape = mask && get(mask.px).block(0, 0);
  const maskAt = (x, y) => (!mask ? 255 : x < mask.at[0] || y < mask.at[1] || x >= mask.at[0] + mask.w || y >= mask.at[1] + mask.h ? 0 : shape[(y - mask.at[1]) * mask.w + x - mask.at[0]]);
  return { got: draw(doc.layers), alone: draw(doc.layers.slice(0, 1)), base: doc.layers[0], draw, get, maskAt };
}
const LOOKS = [{}, { opacity: 0.37 }, { area: true }, { area: true, opacity: 0.6 }];

test('调色层带混合：底是实的时候，等于把调好的整张做成小图、用同一种混合叠上去', async () => {
  const made = await fresh(), w = 40, h = 30, r = random(11);
  for (const blend of BLENDS) {
    for (const look of LOOKS) {
      const adjust = randomAdjust(r), data = blob(r, w, h, true), { got, alone, base, draw, get, maskAt } = tuned(made, data, w, h, { blend, adjust, ...look });
      const tune = adjuster(adjust), out = [0, 0, 0], baked = new Uint8ClampedArray(alone.length);
      for (let i = 0; i < baked.length; i += 4) {
        tune(alone[i], alone[i + 1], alone[i + 2], out);
        baked.set([...out, maskAt((i / 4) % w, Math.floor(i / 4 / w))], i);
      }
      const want = draw([base, { id: 'baked', kind: 'pixel', at: [0, 0], w, h, px: '调好的', opacity: look.opacity ?? 1, blend }], (code) => (code === '调好的' ? baked : get(code)));
      const off = Math.max(...got.map((v, i) => Math.abs(v - want[i])));
      assert.ok(off <= (look.area || look.opacity ? 1 : 0), `${blend} ${JSON.stringify(look)} ${adjust.type}：差 ${off}`);
    }
  }
});

test('调色层带混合：底是半透明的，透明度一点不变，全透明的点不动，浓淡和普通的一样混', async () => {
  const made = await fresh(), w = 40, h = 30, r = random(12);
  for (const blend of BLENDS) {
    for (const look of LOOKS) {
      const adjust = randomAdjust(r), data = blob(r, w, h), solid = data.map((v, i) => (i % 4 === 3 ? 255 : v));
      const { got, alone, maskAt } = tuned(made, data, w, h, { blend, adjust, ...look }), { got: full } = tuned(made, solid, w, h, { blend, adjust });
      for (let i = 0; i < got.length; i += 4) {
        const share = (look.opacity ?? 1) * (data[i + 3] / 255) * (maskAt((i / 4) % w, Math.floor(i / 4 / w)) / 255), why = `${blend} ${JSON.stringify(look)} 第 ${i / 4} 点`;
        assert.equal(got[i + 3], alone[i + 3], why);
        for (let c = 0; c < 3; c++) {
          if (data[i + 3] === 0) assert.equal(got[i + c], alone[i + c], why);
          else assert.ok(Math.abs(got[i + c] - (alone[i + c] + (full[i + c] - alone[i + c]) * share)) <= 1.01, `${why}：${got[i + c]}`);
        }
      }
    }
  }
  const plain = [undefined, 'normal'].map((blend) => tuned(made, blob(random(13), w, h), w, h, { blend, adjust: { type: 'invert' }, opacity: 0.4, area: true }).got);
  assert.deepEqual(plain[0], plain[1]);
  assert.throws(() => render({ w: 1, h: 1, layers: [{ kind: 'adjust', adjust: { type: 'invert' }, blend: '没有的' }] }, () => null, 0, 0, 1, 1), /不认识的混合/);
});

test('调色：四根杆都是零等于没动；不认识的种类当场说', () => {
  const run = (adjust, rgb) => {
    const out = [0, 0, 0];
    adjuster(adjust)(...rgb, out);
    return out;
  };
  const tone = { type: 'tone', light: 0, contrast: 0, warm: 0, saturation: 0 };
  assert.deepEqual(run(tone, [12, 130, 250]), [12, 130, 250]);
  assert.deepEqual(run({ ...tone, light: 40 }, [110, 110, 110]), [140, 140, 140]);
  assert.deepEqual(run({ ...tone, saturation: -100 }, [200, 100, 50]), [125, 125, 125]);
  const [r, , b] = run({ ...tone, warm: 40 }, [100, 100, 100]);
  assert.ok(r > 100 && b < 100);
  assert.deepEqual(run({ type: 'invert' }, [0, 100, 255]), [255, 155, 0]);
  for (const type of ['没有的', 'constructor']) assert.throws(() => adjuster({ type }), /不认识的调色/);
});

test('圈的一块：里面是满的，外面是空的，画外的部分裁掉；全在画外就是空的一块', () => {
  const { at, w, h, px: mask } = polygon([[-20, 10], [30, 10], [30, 40], [-20, 40]], 0, 100, 60);
  const value = (x, y) => (x < at[0] || y < at[1] || x >= at[0] + w || y >= at[1] + h ? 0 : mask[(y - at[1]) * w + x - at[0]]);
  assert.deepEqual([value(0, 10), value(29, 39), value(30, 20), value(10, 9), value(10, 40)], [255, 255, 0, 0, 0]);
  assert.deepEqual(polygon([[200, 0], [210, 0], [205, 9]], 3, 100, 60).px.length, 0);
  const soft = polygon([[20, 20], [60, 20], [60, 50], [20, 50]], 6, 100, 60);
  assert.ok(soft.px.some((v) => v > 20 && v < 230));
  assert.equal(blur(mask, w, h, 0), mask);
});

/** 随便一圈：凹的、交叉的、一半在画外的都有。`far`：点能跑出画外多远。 */
const ring = (r, w, h, far) => Array.from({ length: 3 + r.int(12) }, () => [r.int(w + 2 * far) - far, r.int(h + 2 * far) - far]);
/** 照 `side` 见方一块一块算出来的拼到一起，和整圈一次算的逐字节比。 */
function pieced(make, points, feather, w, h, side, why) {
  const whole = polygon(points, feather, w, h), box = boundsOf(points, feather, w, h), got = new Uint8Array(whole.px.length);
  assert.deepEqual(box, { at: whole.at, w: whole.w, h: whole.h }, why);
  let blocks = 0, seen = 0;
  for (let y = Math.floor(box.at[1] / side) * side; y < box.at[1] + box.h; y += side) {
    for (let x = Math.floor(box.at[0] / side) * side; x < box.at[0] + box.w; x += side) {
      const it = make(points, feather, w, h, [x, y, x + side, y + side]);
      assert.equal(it.px.length, it.w * it.h, why);
      for (let j = 0; j < it.h; j++) got.set(it.px.subarray(j * it.w, (j + 1) * it.w), (it.at[1] - box.at[1] + j) * box.w + it.at[0] - box.at[0]);
      blocks++;
      seen += it.px.length;
    }
  }
  assert.equal(seen, got.length, `${why}：没拼满，或者叠了`);
  assert.ok(Buffer.from(got.buffer).equals(Buffer.from(whole.px.buffer, whole.px.byteOffset, whole.px.length)), why);
  return blocks;
}

test('圈的蒙版一块一块算，拼起来和整圈一次算的一个字节不差：凹的、交叉的、一半在画外、羽化从 0 到 500', () => {
  const r = random(21), seen = { 几块: 0, 羽化比块宽: 0, 画外: 0 };
  for (let i = 0; i < 500; i++) {
    const [w, h] = [40 + r.int(400), 40 + r.int(400)], n = r.pick([1, 1, 2, 4, 8, 1.37]), far = r.pick([0, 60, 900]), feather = r.pick([0, 0.4, 3, 12, 40, 90, 170, 500]) / n, side = r.pick([64, 96, 128, 256]);
    const points = ring(r, w * 2, h * 2, far).map((point) => point.map((v) => v / n));
    seen.几块 += pieced(polygon, points, feather, w, h, side, JSON.stringify({ i, w, h, n, feather, side }));
    if (feather > side) seen.羽化比块宽++;
    if (far) seen.画外++;
  }
  assert.ok(seen.几块 > 2000 && seen.羽化比块宽 > 60 && seen.画外 > 200, JSON.stringify(seen));
  // 照真的那么大切的几块
  for (const feather of [0, 40, 500]) assert.equal(pieced(polygon, [[-50, 60], [1300, -80], [2450, 200], [1500, 900], [2500, 1300], [300, 1250]], feather, 2400, 1200, BLOCK, `羽化 ${feather}`), 6);
});

test('画到哪一块才算哪一块：排单子时一点不算；画一格只算压着的那几块；圈再多，占的也有数', async () => {
  const src = 'a'.repeat(64), [w, h] = [3000, 2200], many = 5, about = [{ layer: 'photo', was: [1, 0, 0, 1, 0, 0], saw: { px: src } }];
  const area = (i, more = {}) => ({ type: 'polygon', points: [[-20, i], [w + 20, 0], [w, h + 9], [i, h]], feather: 6, about, ...more });
  const docs = (areaOf) => new Map([['canvas', { v: 1, w, h, src, kind: 'png', space: 'srgb' }], ['layers/photo', { kind: 'photo', name: '照片', by: 'file', place: { in: null, ord: '1' }, px: src }],
    ...Array.from({ length: many }, (_, i) => [`layers/r${i}`, { kind: 'adjust', name: '圈', by: 'person', place: { in: null, ord: `2${i + 10}1` }, adjust: { type: 'invert' }, area: areaOf(i) }])]);
  const made = await fresh([], [['128 * 1048576', '20 * 1048576']]), pieceOf = () => ({ w, h, at: [0, 0], data: new Uint8ClampedArray(w * h * 4).fill(255) }), [doc, get] = made.scene(docs(area), { pieceOf });
  assert.equal(made.masks.size, 0, '排单子时就算了');
  made.ready(doc, get, 0, 0, CELL, CELL);
  assert.equal(made.masks.size, many, '一格只压着一块，一圈该只算一块');
  const was = made.masks.bytes;
  made.render(doc, get, 0, 0, CELL, CELL);
  made.render(doc, get, 700, 700, 100, 100);
  assert.equal(made.masks.bytes, was, '同一块里的又算了一遍，或者算到了别处');
  made.render(doc, get, 1000, 1000, 60, 60);
  assert.equal(made.masks.size, 4 * many, '压着四块的角');
  for (let y = 0; y < h; y += BLOCK) for (let x = 0; x < w; x += BLOCK) made.render(doc, get, x, y, 1, 1);
  assert.ok(made.masks.bytes <= 20 * 1048576, `${made.masks.bytes}`);
  // 代号跟着圈走：圈没变就是同一个，挪一个点、羽化差 1 就是另一个。
  const codeOf = (more) => made.scene(docs((i) => area(i, more)), { pieceOf })[0].layers.at(-1).mask;
  assert.deepEqual(codeOf({}), codeOf({}));
  const codes = [{}, { feather: 7 }, { points: [[-20, 11], [w + 20, 0], [w, h + 9], [12, h]] }].map((more) => codeOf(more).px);
  assert.equal(new Set(codes).size, 3);
});
