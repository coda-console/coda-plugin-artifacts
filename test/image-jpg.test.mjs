// JPG 的改写（plugin/lib/image/jpg.mjs、file.mjs）：没动的小格系数原样，渐进式存回普通式像素不变，方向、黑白、直接存红绿蓝的都算对。
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import test from 'node:test';
import { facing, turnOf, upright, withoutThumb } from '../plugin/lib/image/exif.mjs';
import { open, save } from '../plugin/lib/image/file.mjs';
import * as jpg from '../plugin/lib/image/jpg.mjs';
import { jpegParts } from '../plugin/lib/image/parts.mjs';
import { exifOf, fixture, look, withParts } from './support/image-files.mjs';
import { another, reddens } from './support/image-world.mjs';
import { random } from './support/random.mjs';

const NAMES = readdirSync(new URL('./fixtures/image/', import.meta.url)).filter((name) => name.endsWith('.jpg'));
/** 一个分量、写着 2×2 采样的：标准说这时采样不算数。 */
const odd = () => {
  const bytes = Buffer.from(fixture('progressive-gray.jpg')), at = bytes.indexOf(Buffer.from([0xff, 0xc2]));
  bytes[at + 11] = 0x22;
  return bytes;
};
const samples = () => [...NAMES.map((name) => [name, fixture(name)]), ['一个分量写着 2×2', odd()]];

test('渐进式、普通式、几种采样、几种扫描、重启、黑白：读出来原样存回去，像素一个不差，都成了普通式', async () => {
  for (const [name, bytes] of samples()) {
    const out = jpg.write(jpg.read(bytes));
    assert.deepEqual((await look(out)).data, (await look(bytes)).data, name);
    assert.equal(jpegParts(out).frame.mark, 0xc0, name);
  }
});

/** 改几块，存回去：没碰到的小格系数一个不差，改的地方是要的颜色；一张随便什么方向的图都一样。 */
async function round(jpg, seed) {
  const r = random(seed), [name, plain] = r.pick(samples()), turn = 1 + r.int(8), bytes = withParts(plain, [[0xe1, exifOf({ turn, little: !!r.int(2) })]]);
  const why = `种子 ${seed}，${name}，方向 ${turn}`, before = jpg.read(bytes), { w, h } = before, stored = (await look(plain)).data;
  const was = upright(new Uint8ClampedArray(stored), w, h, turn), now = new Uint8ClampedArray(was), size = facing(turn, w, h);
  const color = r.pick([[220, 30, 40], [40, 200, 90], [128, 128, 128]]), box = [r.int(size.w), r.int(size.h), 1 + r.int(size.w), 1 + r.int(size.h)];
  const touched = new Set(), mw = before.maxH * 8, mh = before.maxV * 8;
  // 笨办法：存着的每一点，照试出来的八种摆法找它在看的样子里的哪儿。
  const where = [null, (u, v) => [u, v], (u, v) => [w - 1 - u, v], (u, v) => [w - 1 - u, h - 1 - v], (u, v) => [u, h - 1 - v], (u, v) => [v, u], (u, v) => [h - 1 - v, u], (u, v) => [h - 1 - v, w - 1 - u], (u, v) => [v, w - 1 - u]][turn];
  const inside = (x, y) => x >= box[0] && y >= box[1] && x < box[0] + box[2] && y < box[1] + box[3];
  for (let v = 0; v < h; v++) {
    for (let u = 0; u < w; u++) {
      const [x, y] = where(u, v), i = (y * size.w + x) * 4;
      if (!inside(x, y)) continue;
      if (color.some((c, q) => c !== now[i + q])) touched.add(`${Math.floor(u / mw)},${Math.floor(v / mh)}`);
      now.set(color, i);
    }
  }
  const edited = jpg.read(bytes), count = jpg.restamp(edited, was, now, turn), out = jpg.write(edited), after = jpg.read(out);
  assert.equal(count, touched.size, `${why}：重编了几格`);
  for (const [c, one] of before.channels.entries()) {
    for (let my = 0; my < before.my; my++) {
      for (let mx = 0; mx < before.mx; mx++) {
        if (touched.has(`${mx},${my}`)) continue;
        for (let v = 0; v < one.v; v++) {
          for (let u = 0; u < one.h; u++) {
            const [a, b] = [one, after.channels[c]].map(({ across, blocks }) => { const at = ((my * one.v + v) * across + mx * one.h + u) * 64; return blocks.subarray(at, at + 64); });
            assert.deepEqual(a, b, `${why}：第 ${c} 个分量，格 ${mx},${my} 没动过`);
          }
        }
      }
    }
  }
  // 整格都涂满的，中间那点就是那个颜色。
  const seen = await look(jpg.write({ ...after, keep: after.keep.filter(({ mark }) => mark !== 0xe1) }));
  for (const cell of touched) {
    const [mx, my] = cell.split(',').map(Number), all = [];
    for (let v = my * mh - 2; v < (my + 1) * mh + 2; v++) for (let u = mx * mw - 2; u < (mx + 1) * mw + 2; u++) if (u >= 0 && v >= 0 && u < w && v < h) all.push(inside(...where(u, v)));
    if (!all.every(Boolean)) continue;
    const at = ((my * mh + (Math.min(h, (my + 1) * mh) - my * mh >> 1)) * w + mx * mw + (Math.min(w, (mx + 1) * mw) - mx * mw >> 1)) * 4;
    for (let q = 0; q < 3; q++) assert.ok(Math.abs(seen.data[at + q] - color[q]) <= 12, `${why}：格 ${cell} 要 ${color}，是 ${seen.data.subarray(at, at + 3)}`);
  }
}

test('随机改几块再存：八种方向、每种样本', async () => {
  for (let seed = 1; seed <= 200; seed++) await round(jpg, seed);
});

test('故意写坏的几种，上面这条都得红', async () => {
  const broken = {
    '不管方向': [['facing(turn, w, h)', 'facing(1, w, h)']],
    '整张都重编': [['if (!some(x0, y0, x1, y1)) continue;', '']],
    '黑白的图上加不了颜色': [['if (it.channels.length === 1 &&', 'if (false &&']],
    '色差的格子放错了行': [['((my * one.v + v) * one.across + mx * one.h + u) * 64);', '((my * one.v + v) * it.channels[0].across + mx * one.h + u) * 64);']],
  };
  for (const [name, changes] of Object.entries(broken)) {
    const it = await another('jpg.mjs', changes);
    await reddens(async () => { for (let seed = 1; seed <= 200; seed++) await round(it, seed); }, name);
  }
});

test('直接存红绿蓝的（Adobe 段说没换过）：照红绿蓝重编', async () => {
  const adobe = Buffer.from([...Buffer.from('Adobe'), 0, 100, 0, 0, 0, 0, 0]), plain = fixture('plain-444.jpg'), { parts } = jpegParts(plain), jfif = parts.find(({ mark }) => mark === 0xe0);
  const bytes = withParts(Buffer.concat([plain.subarray(0, 2), plain.subarray(2 + jfif.data.length + 4)]), [[0xee, adobe]]);
  const it = await open(bytes), now = new Uint8ClampedArray(it.data);
  assert.equal(it.head.rgb, true);
  for (let i = 0; i < now.length; i += 4) now.set([200, 40, 60], i);
  const { data } = await look(await save(it, now));
  for (let i = 0; i < data.length; i += 4) for (let q = 0; q < 3; q++) assert.ok(Math.abs(data[i + q] - now[i + q]) <= 3);
});

test('拍摄信息照抄，方向还在；自带的小缩略图、指向副图的那段去掉', async () => {
  const thumb = Buffer.from('旧样子的小图'), exif = exifOf({ turn: 8, thumb });
  const psd = Buffer.concat([Buffer.from('Photoshop 3.0\0'), Buffer.from('8BIM\x04\x0c\0\0', 'latin1'), Buffer.from([0, 0, 0, 5]), Buffer.from('旧图'.slice(0, 1)), Buffer.from([1, 2, 0]), Buffer.from('8BIM\x04\x04\0\0', 'latin1'), Buffer.from([0, 0, 0, 2, 7, 7])]);
  const bytes = Buffer.concat([withParts(fixture('progressive-420.jpg'), [[0xe1, exif], [0xe2, Buffer.from('MPF\0副图在后面')], [0xed, psd], [0xfe, Buffer.from('说明')], [0xe1, Buffer.from('http://ns.adobe.com/xap/1.0/\0<x/>')]]), Buffer.from('副图')]);
  const it = await open(bytes), now = new Uint8ClampedArray(it.data);
  assert.match(it.head.note, /副图/);
  assert.deepEqual([it.w, it.h], [33, 17]);
  now.set([255, 0, 0], 0);
  const out = await save(it, now), { parts, tail } = jpegParts(out), of = (mark) => parts.filter((part) => part.mark === mark).map(({ data }) => data);
  assert.equal(tail, 0);
  assert.equal(turnOf(of(0xe1)[0]), 8);
  assert.equal(of(0xe1)[0].length, exif.length);
  assert.ok(of(0xe1)[0].includes('made for tests') && !out.includes(thumb) && !out.includes('副图'));
  assert.deepEqual(of(0xe1)[1], Buffer.from('http://ns.adobe.com/xap/1.0/\0<x/>'));
  assert.deepEqual(of(0xfe), [Buffer.from('说明')]);
  assert.ok(of(0xed)[0].includes(Buffer.from([4, 4])) && !of(0xed)[0].includes(Buffer.from([4, 12])));
  assert.equal(of(0xe2).length, 0);
  assert.deepEqual(withoutThumb(exifOf({ turn: 3 })), exifOf({ turn: 3 }));
  assert.deepEqual(withoutThumb(Buffer.from('乱的')), Buffer.from('乱的'));
});

test('一个点都没变：回的就是原来那份字节', async () => {
  const bytes = fixture('progressive-420.jpg'), it = await open(bytes);
  assert.equal(await save(it, new Uint8ClampedArray(it.data)), bytes);
});

test('半截的、坏的：说文件不完整；库的版本不对、源码对不上，当场报错', async () => {
  const bytes = fixture('progressive-420.jpg');
  for (const cut of [bytes.subarray(0, 400), bytes.subarray(0, bytes.length - 2), bytes.subarray(0, 3)]) await assert.rejects(open(cut), { code: 'bad_file', message: '文件不完整' });
  await assert.rejects(another('jpg.mjs', [["const VERSION = '0.4.4',", "const VERSION = '0.4.5',"]]).then((it) => it.read(bytes)), /jpeg-js 应为 0\.4\.5/);
  await assert.rejects(another('jpg.mjs', [["['this.components = [];", "['this.parts = [];"]]).then((it) => it.read(bytes)), /源码和想的不一样/);
});
