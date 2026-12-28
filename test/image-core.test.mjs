// 图片的合成（plugin/lib/image/core.mjs，经 doc.mjs 的 scene）：一格格补的等于整张重算。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { adjuster, BLENDS, blur, CELL, polygon, render, shelf } from '../plugin/lib/image/core.mjs';
import { fresh, reddens, world } from './support/image-world.mjs';

const px = (...rgba) => new Uint8ClampedArray(rgba);

test('要进页面的两个文件：不引 node: 和三个图片库，不用各家引擎算得不一样的函数', () => {
  for (const file of ['core.mjs', 'doc.mjs']) {
    const code = readFileSync(new URL(`../plugin/lib/image/${file}`, import.meta.url), 'utf8').replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '');
    const imports = [...code.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*'([^']+)'/g)].map((m) => m[1]);
    assert.deepEqual(imports, file === 'doc.mjs' ? ['./core.mjs'] : []);
    assert.doesNotMatch(code, /\b(?:Buffer|process|require|document|window)\b|\*\*|\bMath\.(?!(?:abs|ceil|floor|max|min|round|sqrt|imul)\b)/, file);
  }
});

/** 同一份 `made`（留着缓存）一路动、一格格补；每一步都和缓存空着的另一份整张算的比。 */
async function rounds(made, seed, steps = 6) {
  const { r, documents, pieceOf, add, step } = world(seed), done = [];
  let n = 1;
  for (let i = 0; i < 3; i++) add();
  for (let i = 0; i < steps; i++) {
    done.push(step());
    if (!r.int(4)) n = r.pick([1, 2, 4, 8]);
    const clean = await fresh();
    const [doc, get] = made.scene(documents, { n, pieceOf: pieceOf(n) }), [doc2, get2] = clean.scene(documents, { n, pieceOf: pieceOf(n) });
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

test('随机的层、混合、圈、缩几分之一：边改边一格格补，等于从头整张算', async () => {
  const made = await fresh();
  for (let seed = 1; seed <= 40; seed++) await rounds(made, seed);
});

test('故意写坏的几种，上面这条都得红', async () => {
  const broken = {
    '光晕按层认，改了字还是旧的': [[['`${serialOf(px)}|${layer.w}|${r}`', '`${layer.id}|${layer.w}|${r}`']], []],
    '格子的边少算一点': [[['Math.max(0, Math.ceil((start - origin) / step))', 'Math.max(0, Math.floor((start - origin) / step) + 1)']], []],
    '圈的那块不看羽化': [[], [['JSON.stringify([points, feather, doc.w, doc.h])', 'JSON.stringify([points, doc.w, doc.h])']]],
    '圈的那块不看缩了几倍': [[], [['JSON.stringify([points, feather, doc.w, doc.h])', 'JSON.stringify([layer.area.points, layer.area.feather])']]],
  };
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
