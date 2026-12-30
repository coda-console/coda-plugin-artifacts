// PNG 的读和写（plugin/lib/image/png.mjs）：那张升格的表每一格，8 位和 16 位；没动的点、没动的通道一位不差。
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import test from 'node:test';
import { deflateSync, inflateSync } from 'node:zlib';
import { make, read, write } from '../plugin/lib/image/png.mjs';
import { chunk, chunksOf, COUNT, exifOf, fixture, look, pngOf, samplesOf } from './support/image-files.mjs';
import { another, reddens } from './support/image-world.mjs';
import { random } from './support/random.mjs';

const KINDS = [
  { name: '灰度', type: 0, bits: [1, 2, 4, 8, 16] }, { name: '灰度，用 tRNS 记透明', type: 0, bits: [1, 2, 4, 8, 16], clear: true },
  { name: '灰度带透明', type: 4, bits: [8, 16] },
  { name: '查色表', type: 3, bits: [1, 2, 4, 8] }, { name: '查色表，有透明', type: 3, bits: [1, 2, 4, 8], clear: true },
  { name: 'RGB', type: 2, bits: [8, 16] }, { name: 'RGB，用 tRNS 记透明', type: 2, bits: [8, 16], clear: true },
  { name: 'RGBA', type: 6, bits: [8, 16] },
];
const EDITS = ['什么颜色都没加', '加了彩色', '露出透明', '两样都有'];

function sample(kind, bits, r) {
  const { type, clear } = kind, w = 1 + r.int(23), h = 1 + r.int(13), top = 2 ** bits - 1, count = COUNT[type];
  const samples = Array.from({ length: w * h * count }, () => r.int(top + 1)), extra = [['gAMA', [0, 0, 0xb1, 0x8f]]];
  if (type === 3) extra.push(['PLTE', Array.from({ length: (top + 1) * 3 }, () => r.int(256))]);
  if (clear) extra.push(['tRNS', type === 3 ? Array.from({ length: 1 + r.int(top + 1) }, () => r.int(256)) : samples.slice(0, count).flatMap((v) => [v >> 8, v & 255])]);
  extra.push(['tEXt', Buffer.from('Comment\0留着')]);
  return { bytes: pngOf({ w, h, bits, type, samples, extra }, r), w, h, samples, palette: type === 3 ? extra[1][1] : null };
}

/** 随便挑几个点改。 */
function edit(data, what, r) {
  const now = new Uint8ClampedArray(data), touched = new Set();
  for (let k = 0; k < 6; k++) {
    const i = r.int(data.length / 4) * 4;
    touched.add(i / 4);
    if (what === '露出透明') now.set([0, 0, 0, 0], i); // 藏了底图，render 就是这样给的
    else if (what === '什么颜色都没加') now.set([k * 40, k * 40, k * 40, 255], i);
    else now.set([250, k * 20, 3, what === '两样都有' && k % 2 ? 100 : 255], i);
  }
  return { now, touched };
}

function check({ read, write }, seed) {
  const r = random(seed);
  for (const kind of KINDS) {
    for (const bits of kind.bits) {
      for (const what of EDITS) {
        const why = `种子 ${seed}，${bits} 位${kind.name}，${what}`, { bytes, w, h, samples } = sample(kind, bits, r), it = read(bytes);
        assert.deepEqual([...it.samples], samples, `${why}：读`);
        const { now } = edit(it.data, what, r), out = write(it, now), back = samplesOf(out);
        // 存成了哪一种：照那张表。
        const color = kind.type === 2 || kind.type === 3 || kind.type === 6 || what === '加了彩色' || what === '两样都有';
        const faded = now.some((v, i) => i % 4 === 3 && v < 255);
        const alpha = kind.type === 4 || kind.type === 6 || !!kind.clear || faded;
        assert.deepEqual([back.type, back.bits], [(color ? 2 : 0) + (alpha ? 4 : 0), bits === 16 ? 16 : 8], `${why}：存法`);
        // 说不通的段不带，别的照抄。
        const kinds = chunksOf(out).map(([name]) => name), changed = back.type !== kind.type || bits < 8;
        assert.ok(kinds.includes('tEXt') && kinds.includes('gAMA'), why);
        if (changed) assert.ok(!kinds.includes('PLTE') && !kinds.includes('tRNS'), `${why}：${kinds}`);
        const again = read(out);
        // 看见的样子就是要的样子；原来全透明、现在也全透明的点，底下的颜色留着。
        for (let i = 0; i < now.length; i += 4) {
          const want = now[i + 3] === 0 && it.data[i + 3] === 0 ? it.data : now;
          assert.deepEqual([...again.data.subarray(i, i + 4)], [...want.subarray(i, i + 4)], `${why}：第 ${i / 4} 点`);
        }
        // 没动的通道，存着的数一位不差（16 位的低位也算）。
        const count = COUNT[back.type], had = COUNT[kind.type];
        if (kind.type !== 3 && bits >= 8) {
          for (let i = 0; i < w * h; i++) {
            const gone = now[i * 4 + 3] === 0 && it.data[i * 4 + 3] === 0;
            for (let c = 0; c < (color ? 3 : 1); c++) {
              if (gone || now[i * 4 + c] === it.data[i * 4 + c]) assert.equal(back.samples[i * count + c], samples[i * had + (had > 2 ? c : 0)], `${why}：第 ${i} 点第 ${c} 个通道`);
            }
            if ((had === 2 || had === 4) && now[i * 4 + 3] === it.data[i * 4 + 3]) assert.equal(back.samples[i * count + count - 1], samples[i * had + had - 1], `${why}：第 ${i} 点的透明`);
          }
        }
      }
    }
  }
}

test('升格的表：每种存法、每种位数、改成什么样，随机的图', () => {
  for (let seed = 1; seed <= 12; seed++) check({ read, write }, seed);
});

test('故意写坏的几种，上面这条都得红', async () => {
  const broken = {
    '一个通道变了就整点重写，16 位的低位丢了': [['(!hidden && value !== data[o + q])', '(!hidden && [0, 1, 2, 3].some((k) => now[p + k] !== data[o + k]))']],
    '全透明的点也照新的写，底下的颜色没了': [['hidden = !none && now[p + 3] === 0 && data[o + 3] === 0;', 'hidden = false;']],
    '升了格还带着原来的 tRNS': [['(same || !DROPPED.has(kind))', '(same || kind === \'tRNS\' || !DROPPED.has(kind))']],
    '16 位的当 8 位存': [["deep ? value * 257 : value;", 'deep ? value << 8 : value;']],
  };
  for (const [name, changes] of Object.entries(broken)) {
    const it = await another('png.mjs', changes);
    await reddens(async () => { for (let seed = 1; seed <= 12; seed++) check(it, seed); }, name);
  }
});

test('真的样本：读出来和画布解的一样；隔行的和不隔行的是同一张；存回去再读，一样', async () => {
  for (const name of readdirSync(new URL('./fixtures/image/', import.meta.url)).filter((one) => one.endsWith('.png'))) {
    const bytes = fixture(name), it = read(bytes), strip = (all) => Buffer.concat([all.subarray(0, 8), ...chunksOf(all).filter(([kind]) => kind !== 'gAMA').map(([kind, data]) => chunk(kind, data))]), seen = await look(strip(bytes)); // 不让画布照 gAMA 换颜色
    for (let i = 0; i < seen.data.length; i += 4) {
      if (seen.data[i + 3] < 255) assert.ok(Math.abs(seen.data[i + 3] - it.data[i + 3]) <= 1, name);
      else for (let q = 0; q < 4; q++) assert.ok(Math.abs(seen.data[i + q] - it.data[i + q]) <= (it.bits === 16 ? 1 : 0), `${name} 第 ${i / 4} 点`);
    }
    if (name.startsWith('i')) assert.deepEqual(it.data, read(fixture(name.slice(1))).data, name);
    const now = new Uint8ClampedArray(it.data);
    now.set([255, 0, 0, 255], 40);
    const back = read(write(it, now));
    assert.deepEqual(back.data, now, name);
    assert.equal(chunksOf(write(it, now))[0][1][12], 0, `${name}：存回去不隔行`);
  }
});

test('没加彩色的灰度图，色彩配置照抄；拍摄信息照抄，里面的小缩略图去掉', () => {
  const r = random(5), icc = Buffer.from('g\0\0xx'), exif = exifOf({ turn: 6, thumb: Buffer.from('旧的样子') }).subarray(6);
  const it = read(pngOf({ w: 3, h: 1, bits: 8, type: 0, samples: [1, 2, 3], extra: [['iCCP', icc], ['eXIf', exif]] }, r));
  const kinds = (now) => Object.fromEntries(chunksOf(write(it, new Uint8ClampedArray(now))));
  const gray = kinds([9, 9, 9, 255, 2, 2, 2, 255, 3, 3, 3, 255]);
  assert.deepEqual(gray.iCCP, icc);
  assert.equal(gray.eXIf.length, exif.length);
  assert.ok(!gray.eXIf.includes('旧的样子') && gray.eXIf.includes('made for tests'));
});

test('半截的、断了的说文件不完整', () => {
  const bytes = fixture('basn6a08.png');
  for (const cut of [bytes.subarray(0, 60), bytes.subarray(0, bytes.length - 5)]) assert.throws(() => read(cut), { code: 'bad_file', message: '文件不完整' });
  const parts = chunksOf(bytes), idat = parts.find(([kind]) => kind === 'IDAT')[1];
  const rebuilt = (data) => Buffer.concat([bytes.subarray(0, 8), ...parts.map(([kind, old]) => chunk(kind, kind === 'IDAT' ? data : old))]);
  assert.throws(() => read(rebuilt(idat.subarray(0, 20))), { code: 'bad_file' });
});

const TAILED = ['basn6a08.png', 'basn2c16.png', 'basn0g01.png', 'ibasn6a16.png'];
/** 一份样本，像素解开后面多接一段（`more(原来的)`）；`cut`：反过来少几个字节。 */
function tailed(name, more, cut = 0) {
  const bytes = fixture(name), z = inflateSync(Buffer.concat(chunksOf(bytes).filter(([kind]) => kind === 'IDAT').map(([, data]) => data)));
  const data = Buffer.concat([z.subarray(0, z.length - cut), more(z)]);
  return { plain: read(bytes), made: Buffer.concat([bytes.subarray(0, 33), chunk('IDAT', deflateSync(data)), chunk('IEND', [])]) };
}
/** 照开、点一个不差；改过一处写回去的不带尾巴。 */
function opens(name, more) {
  const { plain, made } = tailed(name, more), got = read(made);
  assert.deepEqual(got.samples, plain.samples, name);
  const data = Uint8ClampedArray.from(got.data);
  data[0] ^= 255;
  const out = write(got, data), back = read(out), row = (back.samples.length / back.h) * (back.bits / 8);
  const pixels = inflateSync(Buffer.concat(chunksOf(out).filter(([kind]) => kind === 'IDAT').map(([, part]) => part)));
  assert.equal(pixels.length, back.h * (row + 1), `${name}：写回去的不带尾巴`);
}
test('像素解开后面多几个字节的照开，多的不看，写回去不带', () => {
  for (const name of TAILED) for (const n of [0, 1, 7]) opens(name, () => Buffer.alloc(n, 0xff));
});
test('像素解开后面多一整行的照开；最多多 1 MiB，再多的、少了的是坏图', () => {
  for (const name of TAILED) {
    opens(name, (z) => z.subarray(0, Math.ceil(z.length / read(fixture(name)).h)));
    opens(name, () => Buffer.alloc(1 << 20));
    const bad = { code: 'bad_file', message: '文件不完整' };
    assert.throws(() => read(tailed(name, () => Buffer.alloc((1 << 20) + 1)).made), bad, name);
    assert.throws(() => read(tailed(name, () => Buffer.alloc(0), 1).made), bad, name);
  }
});

test('新做一张：RGBA 一位不差，不透明的不带透明，色彩配置给了才带', () => {
  const data = Uint8ClampedArray.of(1, 2, 3, 4, 250, 1, 7, 255, 9, 9, 9, 0, 1, 1, 1, 128), out = make({ w: 2, h: 2, data });
  assert.deepEqual(read(out).data, data);
  assert.deepEqual(chunksOf(out).map(([kind]) => kind), ['IHDR', 'IDAT', 'IEND']);
  assert.equal(samplesOf(make({ w: 1, h: 1, data: Uint8ClampedArray.of(1, 2, 3, 255) }, { icc: Buffer.from('x'), level: 1 })).type, 2);
});
