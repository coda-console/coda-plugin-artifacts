// 裁过的图写回的几样单说：JPG 重压差多少、黑白的、长条图、颜色、放大缩小的边、拍摄信息、真的样本、写坏的朝向。随机的在 image-cut-out.test.mjs。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import test from 'node:test';
import { EMPTY, carried, facing, facingTo, turned, turnOf } from '../plugin/lib/image/exif.mjs';
import { saving } from '../plugin/lib/image/file.mjs';
import { frameOf } from '../plugin/lib/image/frame.mjs';
import { headOf } from '../plugin/lib/image/head.mjs';
import { read as readJpg } from '../plugin/lib/image/jpg.mjs';
import { isExif, jpegParts } from '../plugin/lib/image/parts.mjs';
import { make } from '../plugin/lib/image/png.mjs';
import { POSES } from './support/frame-rounds.mjs';
import { chunksOf, exifOf, fixture, iccOf, look, samplesOf, withParts } from './support/image-files.mjs';
import { fileOf, inside, opened } from './support/image-inside.mjs';
import { another, reddens } from './support/image-world.mjs';
import { facingUp } from './support/kept-rounds.mjs';
import { random } from './support/random.mjs';

const sha = (data) => createHash('sha256').update(data).digest('hex');
const psnr = (a, b) => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2;
  return 10 * Math.log10((255 * 255 * a.length) / Math.max(sum, 1e-9));
};
const dot = ({ w, data }, x, y) => [...data.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)];
const apart = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
/** 像照片的一张：大片的明暗、一条硬边、一点颗粒。 */
function scenery(r, w, h, grain = 6) {
  const data = new Uint8ClampedArray(w * h * 4), waves = Array.from({ length: 6 }, () => [r.next() * 8, r.next() * 8, r.next() * 6, r.next() * 20]);
  for (let y = 0, o = 0; y < h; y++) {
    for (let x = 0; x < w; x++, o += 4) {
      const disc = Math.hypot(x - w * 0.6, y - h * 0.4) < h * 0.22 ? 50 : 0;
      for (let c = 0; c < 3; c++) data[o + c] = waves.reduce((v, [a, b, d, e]) => v + e * Math.sin((x / w) * a + (y / h) * b + d + c * 0.5), 110 + disc * (c === 0 ? 1 : -0.4)) + (r.next() - 0.5) * grain;
      data[o + 3] = 255;
    }
  }
  return { w, h, data };
}
/** 裁过以后写出来的那份字节。 */
async function cutTo(tasks, file, frame, layers = {}) {
  const it = opened(file);
  it.documents.set('frame', frame);
  Object.entries(layers).forEach(([id, data], i) => it.documents.set(`layers/${id}`, { name: id, by: 'person', place: { in: null, ord: `${i + 2}` }, ...data }));
  return { ...it, ...await tasks.out(it) };
}

test('JPG 整张重压一次：画质 90 以上的不低于 40 dB（更低的不设线）；量化表、采样照原来的', async () => {
  const tasks = await inside(), files = [90, 93, 95, 98].map(async (quality) => [`画质 ${quality}`, await fileOf('jpeg', scenery(random(quality), 320, 240), 0, quality)]);
  const kept = ['plain-444.jpg', 'plain-422.jpg', 'plain-420.jpg', 'plain-440.jpg', 'progressive-gray.jpg'].map((name) => [name, fixture(name)]);
  for (const [name, file] of [...await Promise.all(files), ...kept]) {
    const { w, h } = headOf(file), size = w > 100 ? [200, 120] : [11, 20];
    for (const [at, tilt] of [[[0, 0], 0], [[5, 9], 0], [[5, 9], 7]]) {
      const it = await cutTo(tasks, file, { box: { at, size, tilt } }), [was, now] = [readJpg(file), readJpg(it.bytes)], far = psnr((await look(it.bytes)).data, (await look((await tasks.look(it)).bytes)).data);
      assert.ok(w < 100 || far >= 40, `${name}，${at}，歪 ${tilt}：${far.toFixed(1)} dB`);
      assert.deepEqual(now.channels.map(({ h, v, q }) => [h, v, [...q]]), was.channels.map(({ h, v, q }) => [h, v, [...q]]), `${name}：原图 ${w}×${h}`);
    }
  }
});

test('黑白的 JPG：裁了还是黑白的；加了彩色的边、彩色的字才多出两个分量，原来的灰看着不变', async () => {
  const tasks = await inside(), file = fixture('progressive-gray.jpg'), box = { at: [0, 0], size: [17, 20], tilt: 0 };
  assert.equal(readJpg((await cutTo(tasks, file, { box })).bytes).channels.length, 1);
  assert.equal(readJpg((await cutTo(tasks, file, { box, pad: [4, 4, 4, 4] })).bytes).channels.length, 1, '白的边也是灰');
  const seen = await look((await cutTo(tasks, file, { box, pad: [24, 0, 0, 0], fill: '#ff0000' })).bytes), plain = await look(file);
  assert.ok(apart(dot(seen, 8, 3), [255, 0, 0, 255]) < 12, String(dot(seen, 8, 3)));
  for (const [x, y] of [[2, 10], [12, 15]]) assert.ok(apart(dot(seen, x, y + 24), dot(plain, x, y)) < 12);
  const word = { kind: 'text', at: [8, 2], text: { t: '█', size: 12, weight: 700, color: '#ff0000', align: 'center', line: 1.2 } };
  for (const frame of [{ box }, { pose: { turn: 1 } }]) assert.equal(readJpg((await cutTo(tasks, file, frame, { word })).bytes).channels.length, 3);
});

for (const kind of ['png', 'jpeg']) {
  test(`长条图 1179×24000 的 ${kind} 裁掉 100 点：宽不变、不缩，字一个不糊`, async () => {
    const [w, h] = [1179, 24_000], data = new Uint8ClampedArray(w * h * 4).fill(255), rows = new Uint32Array(data.buffer);
    for (let y = 0; y < h; y++) rows.fill(0xff000000 | ((y * 2654435761) >>> 8), y * w, y * w + ((y * 37) % w)); // 每一行都认得出是第几行
    const { bytes, documents } = await cutTo(await inside(), await fileOf(kind, { w, h, data }, 0), { box: { at: [0, 100], size: [w, h - 100], tilt: 0 } }), { out } = frameOf(documents), seen = await look(bytes);
    assert.deepEqual([out, seen.w, seen.h], [{ w, h: h - 100, held: null }, w, h - 100]);
    if (kind === 'png') assert.equal(sha(seen.data), sha(data.subarray(100 * w * 4)));
    else for (let y = 5; y < seen.h; y += 997) assert.deepEqual([dot(seen, w - 1, y)[3], dot(seen, 1170, y)[0] > 100], [255, true]);
  });
}

test('Display P3 的图：同一个色号的字和底，存出来是同一个颜色，不是照抄色号', async () => {
  const icc = iccOf({ red: [0.51512, 0.2412, -0.00105], green: [0.29198, 0.69225, 0.04189], blue: [0.1571, 0.06657, 0.78407], power: 2.2 }), tasks = await inside();
  const file = make({ w: 200, h: 120, data: new Uint8ClampedArray(200 * 120 * 4).fill(255) }, { icc }), word = { kind: 'text', at: [100, 20], text: { t: '█', size: 60, weight: 700, color: '#d02468', align: 'center', line: 1.2 } };
  const it = await cutTo(tasks, file, { pad: [0, 40, 0, 0], fill: '#d02468' }, { word }), { w, samples } = samplesOf(it.bytes), at = (x, y) => samples.slice((y * w + x) * 3, (y * w + x) * 3 + 3);
  const inked = Array.from({ length: 120 }, (_, y) => at(100, y)).filter((color) => color[1] < 200);
  assert.ok(inked.length > 20);
  assert.deepEqual(inked[inked.length >> 1], at(230, 60));
  assert.ok(apart(at(230, 60), [0xd0, 0x24, 0x68]) > 5, String(at(230, 60)));
  assert.ok(chunksOf(it.bytes).some(([name]) => name === 'iCCP'));
});

test('没加边、没歪，缩小、放大到除不尽的大小：最外面一圈没有半透明；加了边放大的，边和照片交界那儿颜色不脏', async () => {
  const tasks = await inside(), solid = (w, h) => make({ w, h, data: new Uint8ClampedArray(w * h * 4).map((_, i) => [200, 40, 90, 255][i % 4]) });
  for (const [w, h, size] of [[1001, 1000, { w: 500 }], [1001, 1000, { w: 1777 }], [333, 97, { h: 41 }], [333, 97, { w: 1000 }]]) {
    for (const pose of [undefined, { turn: 1 }]) {
      const { bytes } = await cutTo(tasks, solid(w, h), { size, ...(pose ? { pose } : {}) }), seen = await look(bytes), why = `${w}×${h} → ${seen.w}×${seen.h}`;
      assert.equal(seen[(size.w === undefined) === !pose ? 'h' : 'w'], size.w ?? size.h, why);
      for (let x = 0; x < seen.w; x++) for (const y of [0, seen.h - 1]) assert.deepEqual(dot(seen, x, y), [200, 40, 90, 255], `${why}：${x},${y}`);
      for (let y = 0; y < seen.h; y++) for (const x of [0, seen.w - 1]) assert.deepEqual(dot(seen, x, y), [200, 40, 90, 255], `${why}：${x},${y}`);
    }
  }
  const wide = await look((await cutTo(tasks, solid(100, 80), { pad: [0, 50, 0, 0], size: { w: 450 } })).bytes);
  assert.deepEqual([dot(wide, 290, 100), dot(wide, 320, 100)[3]], [[200, 40, 90, 255], 0]);
  for (let x = 295; x < 306; x++) if (dot(wide, x, 100)[3]) assert.ok(apart(dot(wide, x, 100).slice(0, 3), [200, 40, 90]) <= 3, `第 ${x} 列：${dot(wide, x, 100)}`);
});

test('真的 PNG 样本，隔行的、查色表的、16 位的都在：裁一刀，解开和原来那块一样；存回去不隔行', async () => {
  const tasks = await inside();
  for (const name of readdirSync(new URL('./fixtures/image/', import.meta.url)).filter((one) => one.endsWith('.png'))) {
    const file = fixture(name), was = await look(file), { bytes } = await cutTo(tasks, file, { box: { at: [3, 5], size: [20, 21], tilt: 0 } }), now = await look(bytes);
    assert.deepEqual([now.w, now.h, chunksOf(bytes)[0][1][12]], [20, 21, 0], name);
    for (let y = 0; y < 21; y++) for (let x = 0; x < 20; x++) assert.ok(apart(dot(now, x, y), dot(was, x + 3, y + 5)) <= 1, `${name} ${x},${y}：${dot(now, x, y)} 和 ${dot(was, x + 3, y + 5)}`);
  }
});

test('隔行存的 8 位、16 位 PNG：裁一刀，存着的数和不隔行的那同一张一个不差', async () => {
  const tasks = await inside();
  for (const name of ['0g08', '0g16', '2c08', '2c16', '4a08', '6a08', '6a16']) {
    const was = samplesOf(fixture(`basn${name}.png`)), count = was.samples.length / (was.w * was.h);
    const now = samplesOf((await cutTo(tasks, fixture(`ibasn${name}.png`), { box: { at: [3, 5], size: [20, 21], tilt: 0 } })).bytes);
    assert.deepEqual([now.w, now.h, now.bits, now.type], [20, 21, was.bits, was.type], name);
    const want = Array.from({ length: 20 * 21 }, (_, i) => ((Math.floor(i / 20) + 5) * was.w + (i % 20) + 3) * count).flatMap((from) => was.samples.slice(from, from + count));
    assert.deepEqual(now.samples, want, name);
    // 16 位的低 8 位得是有东西的，不然丢了也看不出。
    if (was.bits === 16) assert.ok(want.some((v) => v % 257 !== 0), `${name} 的样本考不出低 8 位`);
  }
});

/** 方向怎么合：存着的点先照文件转正、再照 pose 摆，和照合起来的那个方向直接转正，是同一张。 */
function turnsAgree(turned) {
  const stored = [[1, 2, 3], [4, 5, 6]];
  for (let turn = 1; turn <= 8; turn++) for (const pose of POSES) {
    let now = facingUp(stored, turn);
    if (pose?.mirror) now = facingUp(now, 2);
    now = facingUp(now, [1, 6, 3, 8][pose?.turn ?? 0]);
    assert.deepEqual(facingUp(stored, turned(turn, pose)), now, `方向 ${turn}，${JSON.stringify(pose)}`);
  }
}
test('八种方向 × 八种摆法，合起来写几都对；存着的点在哪也对得上', async () => {
  turnsAgree(turned);
  for (let turn = 1; turn <= 8; turn++) {
    const { w, h, at, du, dv } = facing(turn, 3, 2), up = facingUp([[0, 1, 2], [3, 4, 5]], turn).flat();
    assert.deepEqual([up.length, w * h], [6, 6]);
    for (let v = 0; v < 2; v++) for (let u = 0; u < 3; u++) assert.equal(up[at + u * du + v * dv], v * 3 + u);
  }
  await reddens(async () => turnsAgree((await another('exif.mjs', [['(mirror ? 4 - times : times)', 'times']])).turned), '翻过以后转的方向没反过来');
});

test('方向改写：写着的改掉，没写的补一行，别的一个字节不动；大头小头都行；读不出的换成最短的一段', () => {
  for (const little of [true, false]) {
    const block = exifOf({ turn: 6, little }), now = facingTo(block, 3), changed = [...now].flatMap((v, i) => (v === block[i] ? [] : [i]));
    assert.deepEqual([now.length, turnOf(now), changed.length], [block.length, 3, 1]);
    const bare = Buffer.from(block);
    bare[little ? 28 : 29] = 0x0f; // 方向那一行改成别的编号：没写方向
    assert.equal(turnOf(bare), 1);
    const more = facingTo(bare, 8);
    assert.equal(turnOf(more), 8);
    assert.ok(more.includes('made for tests'));
    assert.deepEqual(more.subarray(14, bare.length), bare.subarray(14), '原来的都在原处');
    assert.equal(more.toString('latin1', 0, 6), 'Exif\0\0');
  }
  for (const broken of [undefined, Buffer.from('Exif\0\0'), Buffer.from('Exif\0\0II*\0\xff\xff\xff\x0f', 'latin1'), Buffer.from('随便什么')]) assert.equal(turnOf(facingTo(broken, 5)), 5);
  assert.equal(turnOf(carried(facingTo(EMPTY, 5), { w: 3, h: 4 })), 1);
});

test('只转了的 JPG：拍摄信息读不出、长到补不下一行的，都换成一段写着方向的；没有的插在 JFIF 后面', async () => {
  const tasks = await inside(), plain = await fileOf('jpeg', scenery(random(3), 40, 30), 0), full = exifOf({ turn: 1, said: 'x'.repeat(65_440) });
  full[28] = 0x0f; // 没写方向，又长得再添一行就装不下
  for (const [name, exif, longer] of [['没有', null], ['读不出', Buffer.from('Exif\0\0一段坏的')], ['快满了', full], ['没写方向', (() => { const one = exifOf({}); one[28] = 0x0f; return one; })(), true]]) {
    const { bytes } = await cutTo(tasks, exif ? withParts(plain, [[0xe1, exif]]) : plain, { pose: { turn: 1 } }), { parts } = jpegParts(bytes), said = parts.filter(isExif), seen = await look(bytes);
    assert.deepEqual([said.length, headOf(bytes).turn, seen.w, seen.h], [1, 6, 30, 40], name);
    assert.equal(said[0].data.length > 60, Boolean(longer), `${name}：${said[0].data.length}`);
    if (!exif) assert.deepEqual(parts.slice(0, 2).map(({ mark }) => mark), [0xe0, 0xe1]);
  }
});

test('拍摄信息：裁过的方向写正、宽高是新的、小缩略图没了，别的照旧', async () => {
  const tasks = await inside(), pixels = scenery(random(4), 60, 40), shot = exifOf({ turn: 6, thumb: Buffer.from('THUMBTHUMB'), said: '拍的人' });
  const said = { jpeg: (bytes) => jpegParts(bytes).parts.find(isExif).data, png: (bytes) => chunksOf(bytes).find(([kind]) => kind === 'eXIf')[1], webp: (bytes) => bytes.subarray(bytes.indexOf('EXIF') + 8) };
  for (const kind of ['jpeg', 'png', 'webp']) {
    const file = kind === 'jpeg' ? withParts(await fileOf('jpeg', pixels, 0), [[0xe1, shot]]) : kind === 'png' ? make(pixels, { shot: shot.subarray(6) }) : await fileOf('webp', pixels, 6);
    const { bytes } = await cutTo(tasks, file, { box: { at: [0, 0], size: [30, 50], tilt: 0 } }), block = said[kind](bytes);
    assert.deepEqual([headOf(bytes).w, headOf(bytes).h, headOf(bytes).turn, turnOf(block)], [30, 50, 1, 1], kind);
    assert.ok(!bytes.includes('THUMBTHUMB') && (kind === 'webp' || block.includes('拍的人')), kind);
  }
});

test('交进来的不是该有的大小：宽高对调、少一行，都当场抛，不写出错的文件', async () => {
  for (const kind of ['jpeg', 'png', 'webp']) {
    const file = await fileOf(kind, scenery(random(5), 32, 24), 0), head = headOf(file), it = { head, bytes: file, w: 32, h: 24, sw: 32, sh: 24 }, frame = { box: { at: [0, 0], size: [32, 20], tilt: 0 }, pose: { turn: 1 } }, size = { w: 20, h: 32 };
    const give = (w, h, data = new Uint8ClampedArray(w * h * 4)) => saving({ it, now: { w, h, data }, cut: { way: 'full', frame, size } });
    await assert.rejects(give(32, 20), /该是 20×32/, kind);
    await assert.rejects(give(20, 32, new Uint8ClampedArray(20 * 31 * 4)), /该是 20×32/, kind);
    assert.deepEqual([headOf(await give(20, 32)).w, headOf(await give(20, 32)).h], [20, 32]);
    await assert.rejects(saving({ it, now: { w: 32, h: 24, data: new Uint8ClampedArray(32 * 24 * 4) }, cut: { way: 'pose', frame: { pose: { turn: 1 } }, size: { w: 24, h: 32 } } }), /该是 24×32/, kind);
  }
});
