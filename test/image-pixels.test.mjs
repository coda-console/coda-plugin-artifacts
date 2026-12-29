// 一块像素上的几件事（plugin/lib/image/pixels.mjs）和写字（type.mjs）：数字等于笨办法数一遍，框正好包住有颜色的像素。
import assert from 'node:assert/strict';
import test from 'node:test';
import { boxOf, outOf } from '../plugin/lib/image/doc.mjs';
import { crop, inkOf, numbersOf, resize } from '../plugin/lib/image/pixels.mjs';
import { make } from '../plugin/lib/image/png.mjs';
import { P3 } from '../plugin/lib/image/icc.mjs';
import { draw } from '../plugin/lib/image/type.mjs';
import { samplesOf } from './support/image-files.mjs';
import { another, blob, reddens } from './support/image-world.mjs';
import { random } from './support/random.mjs';

/** 笨办法：对着写出来的 PNG，一个点一个点收进数组再排。 */
function count(piece) {
  const { type, samples } = samplesOf(make(piece)), step = type === 6 ? 4 : 3, points = [];
  for (let i = 0; i < samples.length; i += step) if (step === 3 || samples[i + 3] > 0) points.push(samples.slice(i, i + 3));
  if (!points.length) return null;
  const lights = points.map(([r, g, b]) => Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)).sort((a, b) => a - b), share = (test) => Number(((points.filter(test).length / points.length) * 100).toFixed(1));
  return {
    mean: `#${[0, 1, 2].map((q) => Math.round(points.reduce((sum, p) => sum + p[q], 0) / points.length).toString(16).padStart(2, '0')).join('')}`,
    light: [0.01, 0.5, 0.99].map((v) => lights[Math.max(0, Math.ceil(v * points.length) - 1)]),
    black: share((p) => p.every((v) => v === 0)), white: share((p) => p.every((v) => v === 255)),
  };
}
function numbers({ numbersOf }, seed) {
  const r = random(seed), w = 1 + r.int(90), h = 1 + r.int(60), data = blob(r, w, h, !!r.int(2));
  for (let k = r.int(400); k > 0; k--) data.set(r.pick([[0, 0, 0, 255], [255, 255, 255, 255], [255, 255, 255, 0], [0, 0, 1, 9]]), r.int(w * h) * 4);
  const area = [r.int(w), r.int(h), 1 + r.int(w), 1 + r.int(h)], piece = crop({ w, h, data }, area);
  assert.deepEqual(numbersOf(piece), count(piece), `种子 ${seed}，${area}`);
}

test('数字：随机的图、随机的一块，等于对着写出来的 PNG 数一遍', () => {
  for (let seed = 1; seed <= 200; seed++) numbers({ numbersOf }, seed);
  assert.equal(numbersOf({ w: 2, h: 1, data: new Uint8ClampedArray(8) }), null);
  assert.deepEqual(numbersOf({ w: 1, h: 1, data: Uint8ClampedArray.of(164, 139, 124, 255) }), { mean: '#a48b7c', light: [143, 143, 143], black: 0, white: 0 });
});

test('故意写坏的几种，上面这条都得红', async () => {
  const broken = {
    '透明的也算进去': [['if (data[i + 3] === 0) continue;\n      n++;', 'n++;']],
    '分位差一个': [['Math.ceil(share * n)', 'Math.floor(share * n) + 1']],
    '亮度的三个数记反了': [['0.2126 * r + 0.7152 * g + 0.0722 * b', '0.0722 * r + 0.7152 * g + 0.2126 * b']],
  };
  for (const [name, changes] of Object.entries(broken)) {
    const it = await another('pixels.mjs', changes);
    await reddens(async () => { for (let seed = 1; seed <= 200; seed++) numbers(it, seed); }, name);
  }
});

test('很大的一块隔着取，差得不多', () => {
  const w = 2000, h = 1500, data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([i % 251, (i >> 3) % 256, 90, 255], i * 4);
  const got = numbersOf({ w, h, data }), part = Number.parseInt(got.mean.slice(1, 3), 16);
  assert.ok(Math.abs(part - 125) <= 1, got.mean);
});

test('缩放：大小没变原样；纯色还是纯色；透明的边不带出底下藏着的颜色；整格缩小就是那一格的平均', () => {
  const r = random(4), data = blob(r, 40, 30);
  assert.deepEqual(resize({ w: 40, h: 30, data }, 40, 30).data, data);
  const flat = new Uint8ClampedArray(40 * 30 * 4).map((_, i) => [10, 200, 90, 255][i % 4]);
  for (const [w, h] of [[7, 5], [80, 91], [1, 1], [40, 3]]) assert.ok(resize({ w: 40, h: 30, data: flat }, w, h).data.every((v, i) => v === [10, 200, 90, 255][i % 4]), `${w}×${h}`);
  const edge = Uint8ClampedArray.of(200, 10, 10, 255, 0, 255, 0, 0), wide = resize({ w: 2, h: 1, data: edge }, 9, 1).data;
  for (let i = 0; i < wide.length; i += 4) if (wide[i + 3]) assert.deepEqual([...wide.subarray(i, i + 3)], [200, 10, 10]);
  assert.deepEqual([...resize({ w: 2, h: 2, data: Uint8ClampedArray.of(0, 0, 0, 255, 100, 0, 0, 255, 0, 100, 0, 255, 100, 100, 0, 255) }, 1, 1).data], [50, 50, 0, 255]);
});

test('写字：框正好包住有颜色的像素，照对齐点摆；boxOf、出没出画跟着对', () => {
  const r = random(6), canvas = { v: 1, w: 600, h: 400 };
  for (let i = 0; i < 60; i++) {
    const text = { t: r.pick(['周末领养日', 'Hello, 2026', '来，喝茶\n一二三四五六\nyg', ' 前面空着', '一']), size: 8 + r.int(90), weight: 100 + r.int(9) * 100, color: '#4a2410', align: r.pick(['left', 'center', 'right']), line: r.pick([1, 1.2, 2.55]) };
    const piece = draw(text), why = JSON.stringify(text), { w, h, data } = piece;
    assert.deepEqual(inkOf(piece), [0, 0, w, h], why); // 四边都贴着字
    const layer = { kind: 'text', at: [r.int(600), r.int(400)], text }, documents = new Map([['canvas', canvas], ['layers/t', layer]]), box = boxOf(documents, 't', () => piece);
    // 笨办法：把字放到画布上，看有颜色的点有没有落在外面。
    let inside = 0, outside = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!data[(y * w + x) * 4 + 3]) continue;
        const [X, Y] = [layer.at[0] + piece.at[0] + x, layer.at[1] + piece.at[1] + y];
        if (X >= 0 && Y >= 0 && X < 600 && Y < 400) inside++;
        else outside++;
      }
    }
    const out = outOf(canvas, box);
    if (inside === 0) assert.ok(out, why);
    else assert.equal(out, outside ? 'part' : undefined, why);
    if (text.t === '周末领养日') {
      const middle = piece.at[0] + w / 2, half = (text.size * 5) / 2, want = { left: half, center: 0, right: -half }[text.align];
      assert.ok(Math.abs(middle - want) <= text.size * 0.1 + 1, `${why} 中间在 ${middle}`);
      assert.ok(piece.at[1] < -text.size * 0.6 && piece.at[1] + h < text.size * 0.3, why);
    }
  }
});

test('写字：缩几分之一，框也缩几分之一；粗细真的不一样；字体里没有的说出来；颜色照文件的空间', () => {
  const text = { t: '周末领养日\n喝茶', size: 240, weight: 700, color: '#ff0000', align: 'center', line: 1.2 }, one = draw(text);
  for (const n of [2, 4, 8]) {
    const small = draw(text, { n });
    for (const [a, b] of [[small.w, one.w], [small.h, one.h], [small.at[0], one.at[0]], [small.at[1], one.at[1]]]) assert.ok(Math.abs(a - b / n) <= 2.5, `n ${n}：${a} 和 ${b / n}`);
  }
  const ink = (weight) => { const { data } = draw({ ...text, weight }); let sum = 0; for (let i = 3; i < data.length; i += 4) sum += data[i]; return sum; };
  assert.ok(ink(100) < ink(400) * 0.7 && ink(400) < ink(900) * 0.8);
  assert.deepEqual(draw({ ...text, t: '来 a𠮷😀𠮷' }).missing, ['𠮷', '😀']);
  assert.deepEqual(one.missing, []);
  assert.deepEqual(draw({ ...text, t: ' \n ' }), { w: 1, h: 1, at: [0, 0], data: new Uint8ClampedArray(4), missing: [] });
  const p3 = draw({ ...text }, { to: P3, glow: { color: '#ffffff' } }), solid = p3.data.findIndex((v, i) => i % 4 === 3 && v === 255) - 3;
  assert.deepEqual([...p3.data.subarray(solid, solid + 3)], [234, 51, 35]);
  assert.deepEqual(p3.glow, [255, 255, 255]);
});
