// 只读文件头（plugin/lib/image/head.mjs）：多大、能不能改、坏的怎么说；版本记录里有没有不认识的；色彩配置。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { setImmediate as breathe } from 'node:timers/promises';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { deflateSync } from 'node:zlib';
import { known, problemOfAll, sideOf } from '../plugin/lib/image/doc.mjs';
import { open, save, saving } from '../plugin/lib/image/file.mjs';
import { headOf, megabytesOf, MOST, newer, parse } from '../plugin/lib/image/head.mjs';
import { colored, colorIn, convert, MOST_PROFILE, P3, profileOf, SRGB, unpackProfile } from '../plugin/lib/image/icc.mjs';
import { webpParts } from '../plugin/lib/image/parts.mjs';
import { chunk, chunksOf, exifOf, fixture, flatWebp, look, pngOf, riff, webpOf, withParts } from './support/image-files.mjs';
import { another, reddens } from './support/image-world.mjs';
import { random } from './support/random.mjs';

const YET = { message: '这种图还改不了，只能看', saveAs: false }, OTHER = { message: '这种图看得了，存不回去。要改就另存一份 PNG', saveAs: true }, BIG = { message: '超过 5000 万像素，只能看；缩小以后能改', saveAs: false };
const bad = (message) => ({ code: 'bad_file', message });
const s15 = (v) => { const b = Buffer.alloc(4); b.writeInt32BE(Math.round(v * 65536)); return b; };
/** 一份只有要紧几项的色彩配置。 */
function iccOf({ space = 'RGB ', m, gamma = 2.2, more = [] }) {
  const xyz = (c) => Buffer.concat([Buffer.from('XYZ \0\0\0\0'), ...[0, 1, 2].map((row) => s15(m[row * 3 + c]))]);
  const curve = Buffer.concat([Buffer.from('curv\0\0\0\0'), Buffer.from([0, 0, 0, 1]), Buffer.from([Math.floor(gamma), Math.round((gamma % 1) * 256), 0, 0])]);
  const tags = [...(space === 'GRAY' ? [['kTRC', curve]] : [['rXYZ', xyz(0)], ['gXYZ', xyz(1)], ['bXYZ', xyz(2)], ['rTRC', curve], ['gTRC', curve], ['bTRC', curve]]), ...more];
  const head = Buffer.alloc(132);
  head.write(`${space}XYZ `, 16);
  head.writeUInt32BE(tags.length, 128);
  let at = 132 + tags.length * 12;
  const table = tags.map(([name, data]) => { const row = Buffer.alloc(12); row.write(name); row.writeUInt32BE(at, 4); row.writeUInt32BE(data.length, 8); at += data.length; return row; });
  return Buffer.concat([head, ...table, ...tags.map(([, data]) => data)]);
}
const ADOBE = [0.60974, 0.20528, 0.14919, 0.31111, 0.62567, 0.06322, 0.01947, 0.06087, 0.74457];

test('刚打开：两份文档都收得下，写的是转正以后的宽高', () => {
  const bytes = withParts(fixture('progressive-420.jpg'), [[0xe1, exifOf({ turn: 6 })]]), { documents, viewOnly, note } = parse(bytes);
  assert.deepEqual(documents.get('canvas'), { v: 1, w: 33, h: 17, src: createHash('sha256').update(bytes).digest('hex'), kind: 'jpeg', space: 'srgb' });
  for (const [path, data] of documents) assert.ok(known(path, data), path);
  assert.equal(problemOfAll(documents), undefined);
  assert.deepEqual([viewOnly, note], [undefined, undefined]);
});

const box = (kind, ...data) => { const body = Buffer.concat(data.map((one) => Buffer.from(one))), head = Buffer.alloc(8); head.writeUInt32BE(body.length + 8); head.write(kind, 4); return Buffer.concat([head, body]); };
const heic = (turn, { own = [2, 3, 4], tile = [1] } = {}) => Buffer.concat([
  box('ftyp', 'heic\0\0\0\0mif1heic'),
  box('meta', [0, 0, 0, 0], box('pitm', [0, 0, 0, 0, 0, 7]), box('iprp', box('ipco', box('ispe', [0, 0, 0, 0, 0, 0, 0, 9, 0, 0, 0, 9]), box('ispe', [0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 200]), box('irot', [turn]), box('colr', 'nclx', [0, 12, 0, 13, 0, 6, 128])), box('ipma', [0, 0, 0, 0, 0, 0, 0, 2, 0, 1, tile.length, ...tile, 0, 7, own.length, ...own]))),
  box('mdat', 'xxxx'),
]);
const wide = (w, h, flags = 0) => { const b = Buffer.alloc(10); b[0] = flags; b.writeUIntLE(w - 1, 4, 3); b.writeUIntLE(h - 1, 7, 3); return b; };

test('哪些能改、哪些只能看、哪些打不开', async () => {
  const r = random(1), say = (bytes, platform = 'darwin') => headOf(bytes, { platform }).viewOnly;
  for (const name of ['plain-444.jpg', 'progressive-gray.jpg', 'basn0g01.png', 'basn3p04.png', 'ibasn6a16.png']) assert.equal(say(fixture(name)), undefined, name);
  const png = (extra, more = {}) => pngOf({ w: 2, h: 2, bits: 8, type: 0, samples: [1, 2, 3, 4], extra, ...more }, r);
  assert.deepEqual(say(png([['acTL', [0, 0, 0, 2, 0, 0, 0, 0]]])), YET);
  assert.deepEqual(say(png([['cICP', [9, 16, 0, 1]]])), YET);
  assert.equal(headOf(png([['cICP', [12, 13, 0, 1]]])).space, 'p3');
  assert.equal(headOf(png([['gAMA', [0, 1, 0x86, 0xa0]]])).space, 'other');
  const lossy = await webpOf({ w: 4, h: 3, data: new Uint8ClampedArray(48).fill(200) }, 60), clean = await webpOf({ w: 4, h: 3, data: new Uint8ClampedArray(48).fill(200) }, 100);
  assert.match(headOf(lossy).note, /无损/);
  assert.equal(headOf(clean).note, undefined);
  assert.deepEqual([headOf(lossy), headOf(clean)].map(({ w, h }) => [w, h]), [[4, 3], [4, 3]]);
  assert.deepEqual(say(riff([['VP8X', wide(30, 20, 2)], ['ANIM', Buffer.alloc(6)], ['ANMF', Buffer.alloc(16)]])), YET);

  const framed = (mark, bits) => { const b = Buffer.from(fixture('plain-444.jpg')), at = b.indexOf(Buffer.from([0xff, 0xc0])); b[at + 1] = mark; b[at + 4] = bits; return b; };
  for (const mark of [0xc3, 0xc9, 0xca]) assert.deepEqual(say(framed(mark, 8)), YET);
  for (const [mark, bits] of [[0xc1, 12], [0xc5, 8], [0xcb, 8]]) assert.throws(() => say(framed(mark, bits)), bad('这种 JPG 打不开'));
  const cmyk = Buffer.from(fixture('plain-444.jpg')), at = cmyk.indexOf(Buffer.from([0xff, 0xc0]));
  const four = Buffer.concat([cmyk.subarray(0, at + 2), Buffer.from([0, 20]), cmyk.subarray(at + 4, at + 9), Buffer.from([4]), cmyk.subarray(at + 10, at + 19), Buffer.from([4, 0x11, 0]), cmyk.subarray(at + 19)]);
  assert.deepEqual(say(four), OTHER);
  assert.throws(() => say(four, 'linux'), bad('这台机器打不开这种图'));
  assert.deepEqual([headOf(heic(0), { platform: 'darwin' }), headOf(heic(1), { platform: 'darwin' })].map(({ w, h, space, kind }) => [w, h, space, kind]), [[256, 200, 'p3', 'heic'], [200, 256, 'p3', 'heic']]);
  const tiled = heic(0, { own: [2], tile: [1, 4] }); // 手机拍的常这样：主图自己不写色彩，写在小块上
  assert.equal(headOf(tiled, { platform: 'darwin' }).space, 'p3');
  assert.equal(headOf(heic(0, { own: [2], tile: [1] }), { platform: 'darwin' }).space, 'srgb');
  assert.deepEqual(say(heic(1)), OTHER);
  assert.throws(() => say(heic(1), 'win32'), bad('这台机器打不开这种图'));

  const sized = (w, h, bits, type) => { const b = Buffer.from(png([])), body = b.subarray(8, 33); body.writeUInt32BE(w, 8); body.writeUInt32BE(h, 12); body[16] = bits; body[17] = type; return b; };
  assert.equal(say(sized(8000, 6000, 8, 2)), undefined);
  assert.deepEqual(say(sized(8000, 6300, 8, 2)), BIG);
  assert.equal(say(sized(8000, 6250, 16, 6)), undefined);
  assert.throws(() => say(sized(20000, 8000, 8, 2)), bad('这张图太大，打不开'));
  // 16 位带透明的线低一些：1.35 亿像素。别的都照 1.5 亿
  assert.deepEqual(say(sized(13500, 10000, 16, 6)), BIG);
  assert.throws(() => say(sized(13501, 10000, 16, 6)), bad('这张图太大，打不开'));
  for (const [bits, type] of [[8, 6], [16, 2], [16, 4]]) assert.deepEqual(say(sized(15000, 10000, bits, type)), BIG, `${bits} 位、第 ${type} 种`);

  // 有一边长过编码器编得出的，存不回去；动图、认不得颜色的照旧先说改不了。
  for (const [w, h, want] of [[16_383, 5, undefined], [16_384, 5, OTHER], [5, 16_384, OTHER]]) assert.deepEqual(say(flatWebp(w, h)), want, `${w} × ${h}`);
  assert.deepEqual(say(riff([['VP8X', wide(16_384, 20, 2)], ['ANIM', Buffer.alloc(6)], ['ANMF', Buffer.alloc(16)]])), YET);
});

test('每边最多多少个点，和编码器真编得出的对得上：顶到头的改了存得回去，再多一个点就编不出', async () => {
  const most = sideOf('webp'), line = (w) => ({ w, h: 1, data: new Uint8ClampedArray(w * 4).fill(255) });
  await assert.rejects(webpOf(line(most + 1), 100));
  const it = await open(flatWebp(most, 1)), now = new Uint8ClampedArray(it.data);
  now.set([255, 0, 0, 255], (most - 1) * 4);
  const back = await look(await save(it, now));
  assert.deepEqual([back.w, back.h, [...back.data.slice(0, 4)], [...back.data.slice(-4)]], [most, 1, [51, 102, 153, 255], [255, 0, 0, 255]]);
});

test('写回要多少内存：层只在合成时占着，看两步里高的那个；能改的最大那一档，哪种不放层都存得回去、放四张整的也行', () => {
  const at = (kind, layers, more) => Math.round(megabytesOf({ kind, w: 4000, h: 3000, ...more }, layers));
  assert.deepEqual([0, 1, 2, 3].map((n) => at('jpeg', n)), [506, 506, 506, 530]);
  assert.deepEqual([at('webp', 0), at('webp', 5), at('webp', 6)], [638, 638, 650]); // 编码最费
  for (const [kind, bits] of [['jpeg'], ['png', 8], ['png', 16], ['webp']]) assert.ok(at(kind, 4, { bits, w: 8000, h: 6250 }) <= MOST.megabytes, `${kind} ${bits}`);
});

test('写回的接力：上一步没交出来的，下一步开始时已经收掉了，谁都没攥着', async () => {
  setFlagsFromString('--expose-gc');
  const gc = runInNewContext('gc'), names = ['原图', '改过的'];
  /** 每一步开始时原图、改过的还在不在。 */
  const watch = async (bytes, save) => {
    const seen = [], hand = await (async () => {
      const it = await open(bytes), now = new Uint8ClampedArray(it.data);
      now.set([9, 200, 40, 255], 0);
      return { it, now: { w: it.w, h: it.h, data: now } };
    })(), refs = [new WeakRef(hand.it.data.buffer), new WeakRef(hand.now.data.buffer)];
    const made = await save(hand, async () => {
      for (let i = 0; i < 3; i++) {
        await breathe();
        gc();
      }
      seen.push(names.filter((_, i) => refs[i].deref()).join('、'));
    });
    assert.deepEqual((await open(made)).data.slice(0, 4).map((v, i) => Math.abs(v - [9, 200, 40, 255][i]) < 80), Uint8ClampedArray.of(1, 1, 1, 1));
    return seen;
  };
  const r = random(4), side = 64, samples = Array.from({ length: side * side * 3 }, () => r.int(256));
  const shot = pngOf({ w: side, h: side, bits: 8, type: 2, samples }, r), photo = { w: side, h: side, data: new Uint8ClampedArray((await open(shot)).data) };
  const want = [
    [fixture('plain-444.jpg'), ['', '']],
    [shot, ['原图、改过的', '', '']],
    [await webpOf(photo, 100), ['改过的', '', '', '']],
  ];
  for (const [bytes, seen] of want) assert.deepEqual(await watch(bytes, saving), seen);
  const { saving: greedy } = await another('file.mjs', [['    for (const name of Object.keys(hand)) delete hand[name];\n', '']]);
  await reddens(async () => { for (const [bytes, seen] of want) assert.deepEqual(await watch(bytes, greedy), seen); }, '交出来的还攥着');
});

test('写回的样子和原图不一样大：当场抛，不按原来的大小写坏；点数正好一样的横竖对换也认得出', async () => {
  const [w, h] = [32, 24], r = random(3), photo = { w, h, data: new Uint8ClampedArray(w * h * 4).map((_, i) => (i % 4 === 3 ? 255 : r.int(256))) }, side = (n) => new Uint8ClampedArray(n * 4).fill(9);
  const files = { png: pngOf({ w, h, bits: 8, type: 6, samples: [...photo.data] }, r), webp: await webpOf(photo, 100), jpeg: fixture('plain-444.jpg'), '转过的 png': pngOf({ w, h, bits: 8, type: 6, samples: [...photo.data], extra: [['eXIf', exifOf({ turn: 6 }).subarray(6)]] }, r) };
  for (const [name, bytes] of Object.entries(files)) {
    const it = await open(bytes);
    for (const [W, H] of [[it.h, it.w], [it.w - 1, it.h], [it.w, it.h + 1], [it.w * 2, it.h / 2]].filter(([W, H]) => W !== it.w || H !== it.h)) {
      await assert.rejects(saving({ it, now: { w: W, h: H, data: side(W * H) } }), (error) => error.code === undefined && /要写回的是/.test(error.message), `${name} ${W}×${H}`);
    }
    // 照抄原图的数、只是横竖说反了：不能当成「一个点都没变」。
    if (it.w !== it.h) await assert.rejects(saving({ it, now: { w: it.h, h: it.w, data: it.data } }), /要写回的是/, name);
    assert.equal(await saving({ it, now: { w: it.w, h: it.h, data: new Uint8ClampedArray(it.data) } }), bytes, name);
  }
});

test('宽或高超过一百万的打不开；以前记进去过的不算新写法', () => {
  const strip = (w, h) => pngOf({ w, h, bits: 1, type: 0, samples: new Uint8Array(w * h) }, random(1));
  for (const [w, h] of [[1_000_001, 1], [1, 1_000_001]]) assert.throws(() => headOf(strip(w, h)), bad('这张图太大，打不开'));
  const { documents } = parse(strip(1_000_000, 1)), canvas = documents.get('canvas');
  assert.equal(known('canvas', canvas), true);
  const line = (more) => [{ path: 'canvas', before: null, after: { ...canvas, ...more } }];
  assert.equal(newer(line({ w: 2_000_000 })), false);
  assert.equal(newer([{ path: 'canvas', before: { ...canvas, h: 2_000_000 }, after: canvas }]), false);
  for (const more of [{ w: 2_000_000, v: 2 }, { w: -1 }, { w: '2000000' }, { w: 1_000_000.5 }, { w: 2_000_000, more: 1 }]) assert.equal(newer(line(more)), true, JSON.stringify(more));
});

/** 期间一次开过的最长的数组。 */
function longestArray(run) {
  const real = Array.from;
  let most = 0;
  Array.from = function from(items, ...rest) {
    most = Math.max(most, items?.length ?? 0);
    return real.call(Array, items, ...rest);
  };
  try {
    run();
  } finally {
    Array.from = real;
  }
  return most;
}

test('按文件里写的数开内存的都有上限：色彩配置解开多大、曲线说有几个点、一共多少段', () => {
  const r = random(1), png = (extra) => pngOf({ w: 2, h: 2, bits: 8, type: 0, samples: [1, 2, 3, 4], extra }, r), packed = (icc) => Buffer.concat([Buffer.from('icc\0\0'), deflateSync(icc)]);
  const good = iccOf({ m: ADOBE }), padded = (size) => Buffer.concat([good, Buffer.alloc(size - good.length)]);
  assert.equal(unpackProfile(packed(padded(MOST_PROFILE))).length, MOST_PROFILE);
  assert.equal(headOf(png([['iCCP', packed(padded(MOST_PROFILE))]])).viewOnly, undefined);
  assert.equal(unpackProfile(packed(padded(MOST_PROFILE + 1))).length, 0);
  // 太大的当认不得，另外写着认得的色彩也一样：存回去时抄不了它。
  for (const extra of [[], [['cICP', [1, 13, 0, 1]]]]) assert.deepEqual(headOf(png([...extra, ['iCCP', packed(padded(MOST_PROFILE + 1))]])).viewOnly, YET);
  assert.equal(profileOf(padded(MOST_PROFILE + 1)), null);

  const lying = Buffer.from(good), at = lying.indexOf('curv');
  lying.writeUInt32BE(20_000_000, at + 8);
  assert.ok(longestArray(() => assert.equal(profileOf(lying), null)) < 1000);

  const many = 200_001, times = (unit) => Buffer.alloc(unit.length * many, unit), say = bad('这个文件里的小段太多，打不开');
  const jpg = fixture('plain-444.jpg'), plain = png([]), web = riff([['ABCD', Buffer.alloc(0)]]).subarray(12), whole = Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBP'), times(web)]);
  whole.writeUInt32LE(whole.length - 8, 4);
  for (const bytes of [
    Buffer.concat([plain.subarray(0, 33), times(chunk('tEXt', Buffer.alloc(0))), plain.subarray(33)]),
    Buffer.concat([jpg.subarray(0, 2), times(Buffer.from([0xff, 0xfe, 0, 2])), jpg.subarray(2)]), whole,
    Buffer.concat([heic(0), times(box('free'))]),
  ]) assert.throws(() => headOf(bytes, { platform: 'darwin' }), say);
});

test('坏的：半截的说文件不完整，不认得的说打不开，从哪儿切断都不会抛别的错', async () => {
  const webp = await webpOf({ w: 9, h: 9, data: new Uint8ClampedArray(324).fill(90) }, 60);
  for (const bytes of [fixture('progressive-420.jpg'), fixture('basn3p04.png'), webp, heic(1)]) {
    headOf(bytes, { platform: 'darwin' });
    for (let n = 0; n < bytes.length; n++) assert.throws(() => headOf(bytes.subarray(0, n), { platform: 'darwin' }), (error) => error.code === 'bad_file', `前 ${n} 个字节`);
  }
  assert.throws(() => headOf(fixture('basn3p04.png').subarray(0, 90)), bad('文件不完整'));
  assert.throws(() => headOf(Buffer.from('GIF89a 这不是我们认得的图')), bad('这种图打不开'));
  // 中间随便改坏几个字节，也只会是 bad_file，或者还看得懂。
  const r = random(3);
  for (let i = 0; i < 3000; i++) {
    const bytes = Buffer.from(r.pick([fixture('plain-422.jpg'), fixture('basn6a08.png'), webp, heic(1)]));
    for (let k = 0; k < 4; k++) bytes[r.int(Math.min(bytes.length, 200))] = r.int(256);
    try {
      headOf(bytes, { platform: 'darwin' });
    } catch (error) {
      assert.equal(error.code, 'bad_file', error.stack);
    }
  }
});

test('版本记录里有没有这一版不认识的：哪一行、改之前还是改之后，有一样就算', () => {
  const { documents } = parse(fixture('plain-444.jpg')), photo = documents.get('layers/photo'), ok = { path: 'layers/photo', before: null, after: photo };
  assert.equal(newer([ok, { path: 'canvas', before: documents.get('canvas'), after: documents.get('canvas') }]), false);
  assert.equal(newer([{ path: 'layers/x', before: null, after: null }]), false);
  assert.equal(newer([ok, { path: 'crop', before: null, after: null }]), true);
  assert.equal(newer([ok, { path: 'layers/photo', before: { ...photo, turn: 90 }, after: photo }]), true);
  assert.equal(newer([{ path: 'canvas', before: null, after: { ...documents.get('canvas'), v: 2 } }]), true);
});

test('色彩配置：认得 sRGB、P3、Adobe RGB 和灰度的；查表式的、坏的认不得，那张图只能看', () => {
  assert.equal(profileOf(null), SRGB);
  assert.equal(profileOf(iccOf({ m: ADOBE })).name, 'other');
  assert.equal(profileOf(iccOf({ space: 'GRAY', gamma: 1.5 })).name, 'other');
  const light = iccOf({ space: 'GRAY' });
  light.write('Lab ', 20);
  assert.equal(profileOf(light), null);
  assert.equal(profileOf(iccOf({ m: ADOBE, more: [['A2B0', Buffer.from('mft2')]] })), null);
  assert.equal(profileOf(iccOf({ space: 'CMYK', m: ADOBE })), null);
  assert.equal(profileOf(Buffer.from('乱的')), null);
  const lut = Buffer.concat([Buffer.from('ICC_PROFILE\0\x01\x01', 'latin1'), iccOf({ m: ADOBE, more: [['A2B0', Buffer.from('mft2')]] })]);
  assert.deepEqual(headOf(withParts(fixture('plain-444.jpg'), [[0xe2, lut]])).viewOnly, YET);
  const cut = iccOf({ m: ADOBE }), two = [2, 1].map((n) => [0xe2, Buffer.concat([Buffer.from('ICC_PROFILE\0'), Buffer.from([n, 2]), n === 1 ? cut.subarray(0, 100) : cut.subarray(100)])]);
  assert.deepEqual(headOf(withParts(fixture('plain-444.jpg'), two)).icc, cut); // 分两段、次序反着放的
});

test('灰度的图加了彩色：灰度那份色彩配置换成彩色的，明暗曲线照旧，原来的灰看着不变，加的颜色也对', async () => {
  const wide = iccOf({ m: ADOBE });
  assert.equal(colored(wide), wide); // 灰度图带着彩色配置的，很常见
  const icc = iccOf({ space: 'GRAY', gamma: 1.5, more: [['cprt', Buffer.from('text\0\0\0\0abcde')]] }), gray = profileOf(icc), red = colorIn('#e04030', gray), same = profileOf(colored(icc));
  assert.equal(colored(icc).readUInt32BE(0), colored(icc).length);
  for (let v = 0; v <= 1; v += 0.05) for (const curve of same.curves) assert.equal(curve(v), gray.curves[0](v));
  same.m.forEach((v, i) => assert.ok(Math.abs(v - gray.m[i]) < 1e-4));
  const w = 48, h = 32, z = Buffer.concat([Buffer.from('g\0\0', 'latin1'), deflateSync(icc)]), app = Buffer.concat([Buffer.from('ICC_PROFILE\0\x01\x01', 'latin1'), icc]);
  for (const bytes of [pngOf({ w, h, bits: 16, type: 0, samples: Array.from({ length: w * h }, (_, i) => i * 40), extra: [['iCCP', z]] }, random(2)), withParts(fixture('progressive-gray.jpg'), [[0xe2, app]])]) {
    const it = await open(bytes), now = new Uint8ClampedArray(it.data);
    assert.deepEqual([it.head.space, it.head.viewOnly], ['other', undefined]);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) now.set(red, (y * it.w + x) * 4);
    const out = await save(it, now), then = await open(out);
    assert.deepEqual(then.head.icc, colored(icc));
    const seen = convert(then.data, then.head.profile, SRGB), before = convert(it.data, gray, SRGB);
    [224, 64, 48].forEach((v, q) => assert.ok(Math.abs(seen[(5 * it.w + 5) * 4 + q] - v) <= 3));
    for (let y = 16; y < it.h; y++) for (let x = 16; x < it.w; x++) for (let q = 0; q < 4; q++) assert.ok(Math.abs(seen[(y * it.w + x) * 4 + q] - before[(y * it.w + x) * 4 + q]) <= 1);
    if (it.head.kind === 'png') assert.equal(chunksOf(out)[1][0], 'iCCP');
  }
  const both = Buffer.concat([Buffer.from('ICC_PROFILE\0\x01\x01', 'latin1'), wide]), zip = Buffer.concat([Buffer.from('w\0\0', 'latin1'), deflateSync(wide)]);
  for (const bytes of [pngOf({ w: 2, h: 1, bits: 8, type: 0, samples: [9, 200], extra: [['iCCP', zip]] }, random(2)), withParts(fixture('progressive-gray.jpg'), [[0xe2, both]])]) {
    const it = await open(bytes), now = new Uint8ClampedArray(it.data);
    now.set([200, 40, 60], 0);
    assert.deepEqual((await open(await save(it, now))).head.icc, wide);
  }
});

test('换空间：同一个颜色在 P3、Adobe RGB 里是另外三个数，换回来差不多；灰的还是灰的', () => {
  const adobe = profileOf(iccOf({ m: ADOBE, gamma: 2.19921875 }));
  assert.deepEqual(colorIn('#e04030', SRGB), [224, 64, 48]);
  assert.deepEqual(colorIn('#ff0000', P3), [234, 51, 35]);
  colorIn('#ff0000', adobe).forEach((v, i) => assert.ok(Math.abs(v - [219, 0, 0][i]) <= 1));
  for (const to of [P3, adobe]) {
    for (let v = 0; v < 256; v += 5) {
      const got = colorIn(`#${v.toString(16).padStart(2, '0').repeat(3)}`, to);
      assert.ok(Math.max(...got) - Math.min(...got) <= 1, `${v} → ${got}`);
    }
    const data = new Uint8ClampedArray(4000).map((_, i) => (i % 4 === 3 ? 255 : (i * 37) % 256)), back = convert(convert(data, SRGB, to), to, SRGB);
    data.forEach((v, i) => assert.ok(Math.abs(v - back[i]) <= 6, `${v} → ${back[i]}`));
  }
});

test('WebP 写回：无损，色彩配置、拍摄信息、别的段都在，小缩略图去掉；没动的点不变', async () => {
  const r = random(9), w = 21, h = 13, data = new Uint8ClampedArray(w * h * 4).map((_, i) => (i % 4 === 3 ? 255 : r.int(256)));
  const { kind, data: image } = webpParts(await webpOf({ w, h, data }, 80)).find((part) => part.kind === 'VP8 ');
  const icc = iccOf({ m: ADOBE }), exif = exifOf({ turn: 6, thumb: Buffer.from('旧图') });
  const bytes = riff([['VP8X', wide(w, h, 0x2c)], ['ICCP', icc], [kind, image], ['EXIF', exif], ['XMP ', Buffer.from('<x/>')], ['odd ', Buffer.from('abc')]]);
  const it = await open(bytes), now = new Uint8ClampedArray(it.data);
  assert.deepEqual([it.w, it.h, it.head.space], [h, w, 'other']);
  now.set([255, 0, 0, 255], 40);
  const out = await save(it, now), again = await open(out);
  assert.deepEqual(again.data, now);
  assert.equal(again.head.turn, 6);
  assert.deepEqual(again.head.icc, icc);
  assert.ok(out.includes('<x/>') && out.includes('abc') && out.includes('made for tests') && !out.includes('旧图'));
  assert.equal(again.head.note, undefined);
  // 露出透明：标记也跟着改，别处读得出来。
  now.set([0, 0, 0, 0], 80);
  assert.equal((await look(await save(it, now))).data.filter((v, i) => i % 4 === 3 && v === 0).length, 1);
});

test('PNG、WebP 也照拍摄信息里的方向转正，存回去还是那个方向', async () => {
  const r = random(2), png = pngOf({ w: 3, h: 2, bits: 8, type: 2, samples: Array.from({ length: 18 }, () => r.int(256)), extra: [['eXIf', exifOf({ turn: 6 }).subarray(6)]] }, r);
  const it = await open(png), now = new Uint8ClampedArray(it.data);
  assert.deepEqual([it.w, it.h], [2, 3]);
  now.set([1, 2, 3, 255], 0);
  const again = await open(await save(it, now));
  assert.deepEqual(again.data, now);
  assert.equal(again.head.turn, 6);
});

test('只能看的不存；要先转成 PNG 的说清楚', async () => {
  const still = pngOf({ w: 1, h: 1, bits: 8, type: 0, samples: [7], extra: [['acTL', [0, 0, 0, 2, 0, 0, 0, 0]]] }, random(1)), it = await open(still);
  await assert.rejects(save(it, Uint8ClampedArray.of(1, 1, 1, 255)), { code: 'read_only', message: YET.message });
  if (process.platform === 'darwin') await assert.rejects(open(heic(0)), { code: 'bad_file', message: '这种图要先转成 PNG' });
});
