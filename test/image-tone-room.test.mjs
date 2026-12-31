// 底图占多少内存：收新层、裁剪往回推放得下多大、写回开工以前，问的都是 doc.mjs 的 layersIn，一个数。量到的数在 README.md「算图的进程」。
import assert from 'node:assert/strict';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { imageFormatOn } from '../plugin/lib/formats/image.mjs';
import { basesOf, needing } from '../plugin/lib/image/base.mjs';
import { layersIn, lighter, MEGABYTES, megabytesOf, pointsFor } from '../plugin/lib/image/doc.mjs';
import { frameOf } from '../plugin/lib/image/frame.mjs';
import { chunk } from './support/image-files.mjs';
import { inside, opened } from './support/image-inside.mjs';
import { another, reddens } from './support/image-world.mjs';

const ZERO = { type: 'tone', light: 0, contrast: 0, warm: 0, saturation: 0 }, WHOLE = [1, 0, 0, 1, 0, 0], SRC = 'a'.repeat(64);
const tone = (more = { shadows: 30 }, looks = {}, ord = '5') => ({ kind: 'adjust', name: '调', by: 'agent', place: { in: null, ord }, adjust: { ...ZERO, ...more }, ...looks });
/** 只有头是真的一张图：估内存在解码以前，够用了。 */
function hollow(w, h) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head[8] = 8;
  head[9] = 6;
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.alloc(9))), chunk('IEND', [])]);
}
const logo = (w, h) => ({ kind: 'picture', name: 'p', by: 'agent', place: { in: null, ord: '3' }, px: SRC, of: [w, h], at: [0, 0], size: [w, h] });
const PER = 8 / 64; // 一张底图，原图一个点合多少个字节：两个 Float32，缩 8 倍

function counts(layers) {
  const it = opened(hollow(800, 640)), { documents } = it, ring = { area: { type: 'polygon', points: [[0, 0], [9, 0], [9, 9]], feather: 0, about: [{ layer: 'photo', was: WHOLE, saw: { px: it.canvas.src } }] } };
  const put = (id, layer) => documents.set(`layers/${id}`, layer);
  put('a', tone()); put('b', tone({ highlights: -5 }, ring)); put('c', tone({ vibrance: 9 })); put('d', tone({}, { hidden: true })); put('e', tone({ shadows: 9 }, { opacity: 0 })); put('g', tone({ shadows: 9 }, { hidden: true }));
  assert.equal(layers.layersIn(documents) * 800 * 640 * 4, 2 * 800 * 640 * PER);
  // 算的就是真留着的：两个平面一共多少字节。
  const photo = { w: 100, h: 80, at: [0, 0], data: new Uint8ClampedArray(100 * 80 * 4).fill(200) }, held = [...basesOf(documents, { pieceOf: () => photo }).values()].reduce((sum, { a, b }) => sum + a.byteLength + b.byteLength, 0);
  assert.equal(layers.layersIn(documents) * 800 * 640 * 4, held);
  assert.equal(needing(documents).length, 2);
  documents.set('layers/photo', { ...documents.get('layers/photo'), hidden: true });
  assert.equal(needing(documents).length, 1);
  assert.equal(layers.layersIn(documents) * 800 * 640 * 4, 2 * 800 * 640 * PER, '圈着的那张藏了，那一层停着也算：它自己会好');
  documents.set('layers/b', { ...documents.get('layers/b'), area: { type: 'later' } });
  assert.equal(layers.layersIn(documents) * 800 * 640 * 4, 2 * 800 * 640 * PER, '以后的版本写的圈，这儿认不得也不出错');
}
test('底图占多少：照真留着的那两个平面算；藏着的、全透明的、不拨阴影高光的不算，圈停用了的照算', async () => {
  counts({ layersIn });
  for (const [name, change] of Object.entries({
    '没算底图': ['based(layer) ? whole / BASE_SHARE : 0', '0'], '照一整层算': ['whole / BASE_SHARE', 'whole'], '哪层调色都算': ['usesBase(adjust) && opacity !== 0', 'opacity !== 0'], '停用了的不算': ['!layer.hidden) area', 'shown(documents, layer)) area'],
  })) { const bad = await another('doc.mjs', [change]); await reddens(async () => counts(bad), name); }
});

test('贴着线的旧图：再加一层阴影，收层的、写回的都说放不下，裁剪往回推的跟着小；去掉、藏了随时都行', async () => {
  const bytes = hollow(8000, 6000), it = opened(bytes), { documents, canvas } = it, format = imageFormatOn({}), ask = { held: () => assert.fail('8 位的位数打开时就记下了') };
  format.parse(bytes);
  const size = (count) => { const all = new Map(documents); for (let i = 0; i < count; i++) all.set(`layers/s${i}`, tone({ shadows: 30 }, {}, `6${String(i).padStart(2, '0')}5`)); return all; };
  // 小图加到只差一点点就满：再加一层底图就过线。
  const room = ((MEGABYTES - 230) / 48 - 18) / 4, area = Math.floor((room - 1 / 64) * 48e6), rows = [];
  for (let left = area; left > 0; left -= 24e6) rows.push(Math.min(24e6, left));
  rows.forEach((points, i) => documents.set(`layers/p${i}`, { ...logo(6000, Math.floor(points / 6000)), place: { in: null, ord: `3${i}` } }));
  const mb = (all) => megabytesOf({ kind: 'png', bits: 8, w: canvas.w, h: canvas.h }, layersIn(all));
  assert.ok(mb(documents) <= MEGABYTES && mb(size(1)) > MEGABYTES, `${mb(documents)} ${mb(size(1))}`);
  assert.equal(await format.roomFor(documents, ask), undefined);
  assert.match(await format.roomFor(size(1), ask), /存不回去/);
  const tasks = await inside();
  await assert.rejects(tasks.out({ documents: size(1), pieces: it.pieces }), { code: 'too_large' });
  await assert.rejects(tasks.out({ documents, pieces: it.pieces }), (error) => error.code !== 'too_large', '线以内的往下做，做到解码才知道是空的');
  // 去掉、藏起来、拨回 0、调成全透明：都算变轻，不问；反过来的要问。
  const on = tone(), off = tone({});
  for (const after of [null, off, { ...on, hidden: true }, { ...on, opacity: 0 }]) assert.equal(lighter(on, after, 'layers/s0'), true, JSON.stringify(after));
  for (const [before, after] of [[off, on], [null, on], [{ ...on, hidden: true }, on], [{ ...on, opacity: 0 }, on], [on, { ...on, adjust: { ...on.adjust, shadows: 90 } }]]) assert.equal(lighter(before, after, 'layers/s0'), false, JSON.stringify([before, after]));
  // 裁剪往回推的是同一笔账：照它合成，估出来不过线。
  const crop = new Map([...size(20), ['frame', { pad: [0, 9000, 0, 0] }]]);
  for (const key of rows.keys()) if (key > 0) crop.delete(`layers/p${key}`);
  const bare = new Map([...crop].filter(([path]) => !path.startsWith('layers/s'))), [with_, without] = [pointsFor(crop), pointsFor(bare)];
  assert.ok(Math.abs((without - with_) * 25 - 20 * 48e6 * PER) < 50, `${without} ${with_}`);
  assert.ok(frameOf(crop).out.w * frameOf(crop).out.h <= with_);
});

test('二十层、一百层：能改的最大那一档也收得下，不会因为多了底图存不回去', () => {
  for (const [kind, bits] of [['jpeg', 8], ['png', 8], ['png', 16], ['webp', 8]]) for (const count of [1, 20, 100]) {
    const documents = new Map([['canvas', { w: 8000, h: 6250, kind }], ['layers/photo', { kind: 'photo' }], ...Array.from({ length: count }, (_, i) => [`layers/s${i}`, tone()])]);
    assert.ok(megabytesOf({ kind, bits, w: 8000, h: 6250 }, layersIn(documents)) <= MEGABYTES, `${kind} ${bits} ${count}`);
  }
});
