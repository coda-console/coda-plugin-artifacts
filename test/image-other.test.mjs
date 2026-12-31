// 看得了、存不回去的图（HEIC、四色 JPG）另存成 PNG：拍摄信息跟着走，带不过去的先说；能改的三种写回去，拍摄信息都在。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { Worker } from 'node:worker_threads';
import { gunzipSync } from 'node:zlib';
import { carried, dated, timed, turnOf } from '../plugin/lib/image/exif.mjs';
import { open, save, shotOf } from '../plugin/lib/image/file.mjs';
import { headOf } from '../plugin/lib/image/head.mjs';
import { shotIn } from '../plugin/lib/image/heic.mjs';
import { webpParts } from '../plugin/lib/image/parts.mjs';
import { make } from '../plugin/lib/image/png.mjs';
import { imageEnv } from './support/image-env.mjs';
import { chunksOf, fixture, flatWebp, look, pngOf, riff, webpOf, withParts } from './support/image-files.mjs';
import { another, blob, reddens } from './support/image-world.mjs';
import { tempDir } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

const run = promisify(execFile), MAC = process.platform === 'darwin', PLAIN = '这种图看得了，存不回去。要改就另存一份 PNG';
const say = (bytes) => headOf(bytes, { platform: 'darwin' }).viewOnly?.message;

// ---- 拍摄信息：另写一份造和读，免得和产品一起错 ----
const SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1 };
/** 照 { 目录: [[编号, 种类, 值…]] } 造一段：first 里的 0x8769、0x8825 自己接到 exif、gps 上；thumb 是小缩略图。 */
function shotWith({ little = true, first = [], exif, gps, thumb }) {
  const u16 = (v) => { const b = Buffer.alloc(2); little ? b.writeUInt16LE(v) : b.writeUInt16BE(v); return b; }, u32 = (v) => { const b = Buffer.alloc(4); little ? b.writeUInt32LE(v) : b.writeUInt32BE(v); return b; };
  const bodyOf = (type, values) => (typeof values[0] === 'string' ? Buffer.from(`${values[0]}\0`) : Buffer.concat(values.map((v) => (type === 3 ? u16(v) : type === 5 ? Buffer.concat(v.map(u32)) : type === 4 ? u32(v) : Buffer.from([v])))));
  const out = [Buffer.concat([Buffer.from(little ? 'II' : 'MM'), u16(42), u32(8)])];
  let at = 8;
  const add = (list, next = false) => {
    let far = at + 2 + list.length * 12 + 4;
    const rows = [], tail = [];
    for (const [id, type, ...values] of list) {
      const data = bodyOf(type, values), near = data.length <= 4;
      rows.push(u16(id), u16(type), u32(data.length / SIZE[type]), near ? Buffer.concat([data, Buffer.alloc(4 - data.length)]) : u32(far));
      if (!near) { const even = Buffer.concat([data, Buffer.alloc(data.length & 1)]); tail.push(even); far += even.length; }
    }
    const block = Buffer.concat([u16(list.length), ...rows, u32(next ? far : 0), ...tail]);
    at += block.length;
    out.push(block);
  };
  const long = (list) => { const from = at, n = out.length; add(list); const size = at - from; at = from; out.length = n; return size; };
  const links = [...(exif ? [[0x8769, 4, 0]] : []), ...(gps ? [[0x8825, 4, 0]] : [])], start = at + long([...first, ...links]);
  // 次序：头一张目录、小缩略图那张、Exif、GPS。
  const small = thumb ? 2 + 24 + 4 + thumb.length : 0, exifAt = start + small, gpsAt = exif ? exifAt + ((at = exifAt), long(exif)) : exifAt;
  at = 8;
  add([...first, ...(exif ? [[0x8769, 4, exifAt]] : []), ...(gps ? [[0x8825, 4, gpsAt]] : [])], Boolean(thumb));
  if (thumb) { add([[0x201, 4, at + 30], [0x202, 4, thumb.length]]); out.push(thumb); at += thumb.length; }
  if (exif) add(exif);
  if (gps) add(gps);
  return Buffer.concat(out);
}
/** 读成 { 编号: 值 }，Exif、GPS 两张目录里的也摊在一起；`more` 是后面还有没有一张目录。 */
function said(t) {
  const little = t.toString('latin1', 0, 2) === 'II', r16 = (o) => (little ? t.readUInt16LE(o) : t.readUInt16BE(o)), r32 = (o) => (little ? t.readUInt32LE(o) : t.readUInt32BE(o)), all = {};
  const read = (at) => {
    const n = r16(at);
    for (let i = 0; i < n; i++) {
      const row = at + 2 + i * 12, id = r16(row), type = r16(row + 2), count = r32(row + 4), from = count * SIZE[type] <= 4 ? row + 8 : r32(row + 8);
      if (id === 0x8769 || id === 0x8825) read(r32(row + 8));
      else all[id.toString(16)] = type === 2 ? t.toString('utf8', from, from + count - 1) : type === 3 ? r16(from) : type === 4 ? r32(from) : t.subarray(from, from + count * SIZE[type]).toString('hex');
    }
    return r32(at + 2 + n * 12);
  };
  all.more = read(r32(4)) !== 0;
  return all;
}
const FULL = {
  first: [[0x10f, 2, '某某相机厂'], [0x110, 2, '某某 8'], [0x112, 3, 6], [0x132, 2, '2018:07:31 14:52:07']],
  exif: [[0x829a, 5, [1, 33]], [0x9003, 2, '2018:07:31 14:52:07'], [0xa002, 4, 4032], [0xa003, 4, 3024], [0xa434, 2, '某某镜头 3.99mm']],
  gps: [[1, 2, 'N'], [2, 5, [31, 1], [12, 1], [3000, 100]], [3, 2, 'E'], [4, 5, [121, 1], [29, 1], [0, 1]]],
};

test('跟着新图走的拍摄信息：方向写成 1，宽高写新的，小缩略图去掉，别的一字不差', () => {
  for (const little of [true, false]) {
    for (let turn = 1; turn <= 8; turn++) {
      const at = FULL.first.map((row) => (row[0] === 0x112 ? [0x112, 3, turn] : row)), first = [[0x100, 3, 4032], [0x101, 3, 3024], ...at];
      const block = shotWith({ ...FULL, first, little, thumb: Buffer.from('旧样子的小图') }), before = said(block), copy = Buffer.from(block);
      assert.deepEqual([before.more, before['112'], before['9003'], before.a434], [true, turn, '2018:07:31 14:52:07', '某某镜头 3.99mm']);
      const now = carried(turn % 2 ? block : Buffer.concat([Buffer.from('Exif\0\0'), block]), { w: 70000, h: 1512 });
      assert.deepEqual(said(now), { ...before, more: false, 112: 1, 100: 70000, 101: 1512, a002: 70000, a003: 1512 });
      assert.ok(!now.includes('旧样子的小图'));
      assert.deepEqual(block, copy, '原来那一段不动');
    }
  }
  assert.deepEqual(said(carried(shotWith({ first: [[0x10f, 2, '某某']] }), { w: 5, h: 6 })), { '10f': '某某', more: false }); // 没写宽高、方向的不添
});

const RANDOM = 4000;
/** 随便改坏、切断：要么不带（null），要么带着的方向是正的、没有小缩略图；不许抛。 */
function shotRound(carry) {
  const r = random(11), base = [true, false].map((little) => shotWith({ ...FULL, little, thumb: Buffer.from('旧样子的小图') }));
  let kept = 0;
  for (let i = 0; i < RANDOM; i++) {
    let block = Buffer.from(r.pick(base));
    for (let k = r.int(4); k > 0; k--) block[r.int(r.pick([12, 90, block.length]))] = r.int(256);
    if (r.int(4) === 0) block = block.subarray(0, r.int(block.length));
    const before = Buffer.from(block);
    let now;
    try { now = carry(block, { w: 40, h: 30 }); } catch (error) { assert.fail(`抛了：${error.stack}`); }
    assert.deepEqual(block, before);
    if (now === null) continue;
    kept++;
    assert.equal(turnOf(now), 1);
    const little = now[0] === 0x49, first = little ? now.readUInt32LE(4) : now.readUInt32BE(4), next = first + 2 + (little ? now.readUInt16LE(first) : now.readUInt16BE(first)) * 12;
    assert.equal(now.readUInt32BE(next), 0);
  }
  assert.ok(kept > RANDOM / 4 && kept < RANDOM);
}
test('拍摄信息写坏了：不抛；带过去的方向一定是正的', async () => {
  shotRound(carried);
  const broken = { '方向没改': [['put(first, 0x112, 1, 3);', ''], ['&& turnOf(it.t) === 1 ', '']], '读不出就抛': [['  } catch {\n    return null;\n  }', '  } catch (error) {\n    throw error;\n  }']], '后面那张目录没断开': [['it.w32(0, first.next);', '']] };
  for (const [name, changes] of Object.entries(broken)) {
    const it = await another('exif.mjs', changes);
    await reddens(async () => shotRound(it.carried), name);
  }
});

// ---- HEIC 的盒子 ----
const u16 = (v) => { const b = Buffer.alloc(2); b.writeUInt16BE(v); return b; }, u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32BE(v); return b; };
const box = (kind, ...data) => { const body = Buffer.concat(data.map((one) => Buffer.from(one))); return Buffer.concat([u32(body.length + 8), Buffer.from(kind, 'latin1'), body]); };
const auxOf = (name) => box('auxC', [0, 0, 0, 0], `${name}\0`);
/**
 * 一份只有盒子的 HEIC，主图是 1 号。`items`：{ 编号: 种类 }；`links`：[[关系, 从, [到…]]]；`aux`：{ 编号: 副图的名字 }；`ster`：一对编号；
 * `stereo`：自己写的几组；`shot`：拍摄信息，放在 10 号；`how`：0 放在 mdat，1 放在 idat；`split`：分成几段放；`wide`：编号用四个字节；`loc`：把写好的位置表再改一下。
 */
function heic({ items = {}, links = [], aux = {}, ster, stereo = [], movie, shot, how = 0, split = 1, wide = false, pad = 6, about = [[1]], loc = (b) => b } = {}) {
  const id = wide ? u32 : u16, all = { 1: 'hvc1', ...items, ...(shot ? { 10: 'Exif' } : {}) }, names = Object.keys(aux);
  const refs = [...links, ...(shot ? about.map((to) => ['cdsc', 10, to]) : [])];
  const body = shot ? Buffer.concat([u32(pad), Buffer.from('Exif\0\0').subarray(0, pad), shot]) : Buffer.alloc(4), each = Math.ceil(body.length / split);
  const build = (from) => {
    const spots = Array.from({ length: split }, (_, i) => [u32(from + i * each), u32(Math.min(each, body.length - i * each))]).flat();
    const table = box('iloc', loc(Buffer.concat([Buffer.from([wide ? 2 : 1, 0, 0, 0, 0x44, 0]), id(shot ? 1 : 0), ...(shot ? [id(10), u16(how), u16(0), u16(split), ...spots] : [])])));
    const kinds = box('iinf', [0, 0, 0, 0], u16(Object.keys(all).length), ...Object.entries(all).map(([n, kind]) => box('infe', [wide ? 3 : 2, 0, 0, 0], id(Number(n)), u16(0), kind, '\0')));
    const shelf = box('iprp', box('ipco', box('ispe', [0, 0, 0, 0], u32(256), u32(200)), ...names.map((n) => auxOf(aux[n]))), box('ipma', [0, 0, 0, 0], u32(1 + names.length), u16(1), [1, 1], ...names.flatMap((n, i) => [u16(Number(n)), [1, 2 + i]])));
    return Buffer.concat([
      box('ftyp', 'heic\0\0\0\0mif1heic'),
      box('meta', [0, 0, 0, 0], box('pitm', [0, 0, 0, 0, 0, 1]), kinds, table, shelf,
        ...(refs.length ? [box('iref', [wide ? 1 : 0, 0, 0, 0], ...refs.map(([kind, one, to]) => box(kind, id(one), u16(to.length), ...to.map(id))))] : []),
        ...(ster || stereo.length ? [box('grpl', ...(ster ? [box('ster', [0, 0, 0, 0], u32(99), u32(ster.length), ...ster.map(u32))] : []), ...stereo)] : []), ...(how === 1 ? [box('idat', body)] : [])),
      ...(movie ? [box('moov', 'xxxx')] : []), box('mdat', body),
    ]);
  };
  return build(how === 1 ? 0 : build(0).length - body.length);
}
const HDR = 'urn:com:apple:photo:2020:aux:hdrgainmap', DEPTH = 'urn:mpeg:hevc:2015:auxid:2', CLEAR = 'urn:mpeg:hevc:2015:auxid:1';

test('另存带不过去的，打开时就说；没有的，那句话一个字不多', () => {
  const words = [
    ['只有一张', {}, ''],
    ['拼主图的小块、缩略图、拍摄信息', { items: { 2: 'hvc1', 3: 'hvc1', 4: 'hvc1', 5: 'mime' }, links: [['dimg', 1, [2, 3]], ['thmb', 4, [1]]], shot: shotWith(FULL) }, ''],
    ['透明', { items: { 2: 'hvc1' }, links: [['auxl', 2, [1]]], aux: { 2: CLEAR } }, ''],
    ['HDR', { items: { 2: 'hvc1' }, links: [['auxl', 2, [1]]], aux: { 2: HDR } }, '（里面还有 HDR 的增益图，带不过去）'],
    ['照标准写的 HDR', { items: { 2: 'hvc1', 3: 'tmap' }, links: [['dimg', 3, [1, 2]]] }, '（里面还有 HDR 的增益图，带不过去）'],
    ['HDR 和景深', { items: { 2: 'hvc1', 3: 'hvc1' }, links: [['auxl', 2, [1]], ['auxl', 3, [1]]], aux: { 2: HDR, 3: DEPTH } }, '（里面还有 HDR 的增益图和景深图，带不过去）'],
    ['立体照片', { items: { 2: 'hvc1' }, ster: [1, 2] }, '（里面还有立体照片的另一张，带不过去）'],
    ['立体照片，HDR、景深、一张不认得的', { items: { 2: 'hvc1', 3: 'hvc1', 4: 'hvc1', 5: 'hvc1' }, ster: [2, 1], links: [['auxl', 5, [1]], ['auxl', 3, [1]], ['auxl', 4, [1]]], aux: { 3: HDR, 4: DEPTH, 5: 'urn:x:没见过' } }, '（里面还有立体照片的另一张、HDR 的增益图、景深图和别的图，带不过去）'],
    ['立体照片和 HDR', { items: { 2: 'hvc1', 3: 'hvc1' }, ster: [1, 2], links: [['auxl', 3, [1]]], aux: { 3: HDR } }, '（里面还有立体照片的另一张和 HDR 的增益图，带不过去）'],
    ['两张', { items: { 2: 'hvc1' } }, '（里面还有第二张图，带不过去）'],
    ['连拍', { items: { 2: 'hvc1', 3: 'hvc1', 4: 'grid', 5: 'hvc1' }, links: [['dimg', 4, [5]]] }, '（里面还有另外 3 张图，带不过去）'],
    ['另一张的缩略图、增益图不另算', { items: { 2: 'hvc1', 3: 'hvc1', 4: 'hvc1' }, links: [['thmb', 3, [2]], ['auxl', 4, [2]]], aux: { 4: HDR } }, '（里面还有第二张图，带不过去）'],
    ['说不清的', { items: { 2: 'hvc1' }, links: [['auxl', 2, [1]]], aux: { 2: 'urn:x:没见过' } }, '（里面还带着别的图，带不过去）'],
    ['说不清的，连名字都没有', { items: { 2: 'hvc1' }, links: [['auxl', 2, [1]]] }, '（里面还带着别的图，带不过去）'],
    ['一串会动的', { movie: true }, '（里面还带着别的图，带不过去）'],
  ];
  for (const wide of [false, true]) for (const [name, what, more] of words) assert.equal(say(heic({ ...what, wide })), PLAIN + more, name);
  // 四色 JPG：说得清的没有，带着副图就说一句。
  const four = fourOf(fixture('plain-444.jpg'));
  assert.equal(say(four), PLAIN);
  assert.equal(say(Buffer.concat([withParts(four, [[0xe2, Buffer.from('MPF\0在后面')]]), Buffer.from('副图')])), `${PLAIN}（里面还带着别的图，带不过去）`);
});
/** 只有头是四色的 JPG，解不开；看头够用。 */
function fourOf(jpg) {
  const at = jpg.indexOf(Buffer.from([0xff, 0xc0]));
  return Buffer.concat([jpg.subarray(0, at + 2), Buffer.from([0, 20]), jpg.subarray(at + 4, at + 9), Buffer.from([4]), jpg.subarray(at + 10, at + 19), Buffer.from([4, 0x11, 0]), jpg.subarray(at + 19)]);
}

test('HEIC 里的拍摄信息：放在哪、分几段都取得到；没有、写坏了就不带，图照样打得开', () => {
  const shot = shotWith(FULL), size = { w: 200, h: 256 };
  for (const how of [0, 1]) for (const split of [1, 3]) for (const wide of [false, true]) for (const pad of [0, 6]) assert.deepEqual(shotIn(heic({ shot, how, split, wide, pad })), shot, JSON.stringify({ how, split, wide, pad }));
  assert.equal(said(shotOf(heic({ shot }), size))['9003'], '2018:07:31 14:52:07');
  assert.deepEqual(shotIn(heic({ shot, about: [] })), shot, '没写说的是谁的');
  assert.equal(shotOf(heic({ shot, about: [[7]], items: { 7: 'hvc1' } }), size), null, '说的是另一张');
  const far = (b) => { b.writeUInt32BE(1e8, b.length - 4); return b; }, away = (b) => { b.writeUInt16BE(1, 12); return b; };
  for (const [name, bytes] of Object.entries({ 没有: heic(), 长度越界: heic({ shot, loc: far }), 放在别的文件里: heic({ shot, loc: away }), 正文是乱的: heic({ shot: Buffer.from('这不是拍摄信息这不是拍摄信息') }) })) {
    assert.equal(shotOf(bytes, size), null, name);
    assert.equal(say(bytes), PLAIN, name);
  }
});

/** 只给 64 MB，做一遍：{ message } 是只能看的那句，{ code } 是没做成。照文件里写的数开内存的会撑爆，和机器快慢无关。 */
const LITTLE = `const { parentPort, workerData: { bytes, lib } } = require('node:worker_threads');
import(lib).then(({ headOf }) => parentPort.postMessage({ message: headOf(Buffer.from(bytes), { platform: 'darwin' }).viewOnly.message })).catch(({ code }) => parentPort.postMessage({ code }));`;
const tight = (bytes) => new Promise((resolve) => {
  const lib = new URL('../plugin/lib/image/head.mjs', import.meta.url).href, worker = new Worker(LITTLE, { eval: true, workerData: { bytes, lib }, resourceLimits: { maxOldGenerationSizeMb: 64 } });
  worker.once('message', resolve);
  worker.once('error', ({ code }) => resolve({ code }));
});
/** 属性表换成几十万行，每行一个不同的编号，主图照旧是 1 号。 */
function rowsOf(rows) {
  const table = Buffer.alloc(8 + rows * 6);
  table[0] = 1;
  table.writeUInt32BE(rows, 4);
  for (let i = 0, at = 8; i < rows; i++, at += 6) {
    table.writeUInt32BE(i + 1, at);
    table[at + 4] = table[at + 5] = 1;
  }
  return Buffer.concat([box('ftyp', 'heic\0\0\0\0mif1heic'), box('meta', [0, 0, 0, 0], box('pitm', [0, 0, 0, 0, 0, 1]), box('iprp', box('ipco', box('ispe', [0, 0, 0, 0], u32(4), u32(4))), box('ipma', table))), box('mdat', 'xxxx')]);
}
test('HEIC 的盒子写得再多，也只留主图和问到的几件：属性表几百万行撑不爆，关系、立体那几组有上限，副图的名字只看开头', async () => {
  assert.deepEqual(await tight(rowsOf(2_000_000)), { message: PLAIN });
  // 关系一共提到的编号：二十万个以内照看，多了就当别的几件写坏了，主图照样看得了。
  const lots = (n) => Array.from({ length: Math.ceil(n / 50_000) }, (_, i) => ['dimg', 9, Array(Math.min(50_000, n - i * 50_000)).fill(3)]);
  assert.equal(say(heic({ items: { 2: 'hvc1' }, links: lots(200_000) })), `${PLAIN}（里面还有第二张图，带不过去）`);
  assert.equal(say(heic({ items: { 2: 'hvc1' }, links: lots(200_001) })), PLAIN);
  const group = (count, ...ids) => box('ster', [0, 0, 0, 0], u32(99), u32(count), ...ids);
  assert.equal(say(heic({ items: { 2: 'hvc1' }, stereo: [group(200_000, u32(1), u32(2), Buffer.alloc(799_992))] })), `${PLAIN}（里面还有立体照片的另一张，带不过去）`);
  assert.equal(say(heic({ items: { 2: 'hvc1' }, stereo: [group(200_001, u32(1), u32(2), Buffer.alloc(799_996))] })), PLAIN);
  const claims = heic({ items: { 2: 'hvc1' }, stereo: [group(30_000_000, u32(1), u32(2))] }); // 只写着有三千万张
  const from = Array.from, asked = [];
  Array.from = (list, ...rest) => (asked.push(list?.length ?? 0), from.call(Array, list, ...rest));
  try { assert.equal(say(claims), PLAIN); } finally { Array.from = from; }
  assert.ok(Math.max(0, ...asked) < 1000, '放不下的，不先开那么大的数组');
  assert.equal(say(heic({ items: { 2: 'hvc1' }, links: [['auxl', 2, [1]]], aux: { 2: 'x'.repeat(300) + DEPTH } })), `${PLAIN}（里面还带着别的图，带不过去）`);
});
test('一份 HEIC 所有的表合着算，最多五万个盒子：只是别的几件太多，主图照样看得了；目录自己就超了的打不开', () => {
  const items = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [i + 2, 'hvc1'])), links = (n) => Array.from({ length: n }, () => ['thmb', 2, [1]]);
  assert.equal(say(heic({ items: items(30_000) })), `${PLAIN}（里面还有另外 30000 张图，带不过去）`);
  assert.equal(say(heic({ items: items(2), links: links(30_000) })), `${PLAIN}（里面还有第二张图，带不过去）`);
  assert.equal(say(heic({ items: items(30_000), links: links(30_000) })), PLAIN);
  const whole = heic();
  assert.equal(say(Buffer.concat([whole, Buffer.alloc(8 * 40_000, box('free'))])), PLAIN);
  assert.throws(() => say(Buffer.concat([whole, Buffer.alloc(8 * 50_000, box('free'))])), { code: 'bad_file', message: '这个文件里的小段太多，打不开' });
});
test('HEIC 的拍摄信息分几段，有一段起点写到文件外面：不算数，不拿它抵别的段的大小', () => {
  const far = (b) => { b.writeUInt32BE(0xffffffff, b.length - 16); b.writeUInt32BE(0, b.length - 12); return b; };
  assert.equal(shotIn(heic({ shot: shotWith(FULL), split: 2, loc: far })), null);
});

/** 真的 HEIC 只留盒子，画面抹成了 0：打不开，看头够用。 */
const REAL = [
  ['phone.heic.gz', 3024, 4032, ''],
  ['phone-hdr-depth.heic.gz', 4032, 3024, '（里面还有 HDR 的增益图和景深图，带不过去）'],
  ['stereo.heic.gz', 2560, 2560, '（里面还有立体照片的另一张，带不过去）'],
];
const real = (name) => gunzipSync(fixture(name));
test('手机和眼镜拍的真文件（只留盒子）：话说得对，拍摄信息取得到', () => {
  for (const [name, w, h, more] of REAL) {
    const head = headOf(real(name), { platform: 'darwin' });
    assert.deepEqual([head.w, head.h, head.space, head.viewOnly], [w, h, 'p3', { message: PLAIN + more, saveAs: true }], name);
  }
  const all = said(shotOf(real('phone.heic.gz'), { w: 3024, h: 4032 }));
  assert.deepEqual([all['10f'], all['110'], all['9003'], all['112'], all.a002, all.a003], ['Apple', 'iPhone 8 Plus', '2018:07:31 14:52:07', 1, 3024, 4032]);
});

/** 立体照片那份，主图的说明（XMP）、拍摄信息换成别的，长短不变。 */
function stereo({ xmp, shot } = {}) {
  const bytes = real('stereo.heic.gz'), at = bytes.indexOf('<x:xmpmeta'), end = bytes.indexOf('</x:xmpmeta>') + 12, from = bytes.indexOf('Exif\0\0MM') + 6;
  if (xmp !== undefined) bytes.fill(' ', at, end).write(xmp, at);
  if (shot) shot.copy(bytes.fill(0, from, from + 596), from);
  return bytes;
}
const SIZED = { w: 2560, h: 2560 }, BOTH = '（里面还有立体照片的另一张和拍摄时间，带不过去）', EYE = '（里面还有立体照片的另一张，带不过去）';
test('拍摄时间只写在说明（XMP）里的 HEIC：另存补进拍摄信息，别的不动；写法认不准的不补，打开时就说', () => {
  const raw = stereo(), block = shotIn(raw), now = shotOf(raw, SIZED), was = carried(block, SIZED);
  assert.deepEqual([said(block)['9003'], said(block)['110']], [undefined, 'Apple Vision Pro']);
  assert.deepEqual(said(now), { ...said(was), 9003: '2024:04:22 14:38:09', 9011: '+02:00' });
  const moved = [...was].flatMap((byte, i) => (byte === now[i] ? [] : [i]));
  assert.ok(moved.length > 0 && moved.at(-1) - moved[0] < 4, '原来的只有指过去的那一下变了');
  const at = (was.length + 1) & ~1, ids = Array.from({ length: now.readUInt16BE(at) }, (_, i) => now.readUInt16BE(at + 2 + i * 12));
  assert.deepEqual(ids, [...ids].sort((one, two) => one - two), '照编号排着，有的软件只认排好的');
  assert.equal(say(raw), PLAIN + EYE);

  const tag = (text) => `<xmp:CreateDate>${text}</xmp:CreateDate>`;
  for (const [xmp, day, zone] of [
    [tag('2024-04-22T14:38:09Z'), '2024:04:22 14:38:09', '+00:00'],
    [tag(' 2024-02-29T00:00:00.5-07:30\n'), '2024:02:29 00:00:00', '-07:30'],
    [tag('2024-04-22T14:38:09'), '2024:04:22 14:38:09', undefined],
    [`<a xmp:CreateDate="2024-04-22T14:38:09" exif:DateTimeOriginal = '2023-01-02T03:04:05+08:00'/>`, '2023:01:02 03:04:05', '+08:00'], // 拍的时间算数，不是做成文件的时间
    [`${tag('2024-04-22T14:38:09')}<photoshop:DateCreated>2023-01-02</photoshop:DateCreated>`, '2024:04:22 14:38:09', undefined],
  ]) {
    const all = said(shotOf(stereo({ xmp }), SIZED));
    assert.deepEqual([all['9003'], all['9011'], all['110'], say(stereo({ xmp }))], [day, zone, 'Apple Vision Pro', PLAIN + EYE], xmp);
  }
  for (const text of ['2023-02-29T14:38:09', '2024-04-22T24:38:09', '2024-04-22', '2024-04-22T14:38', '22/04/2024 14:38:09', '2024-04-22T14:38:09GMT+2', '2024-04-22T14:38:09+99:00']) {
    const bytes = stereo({ xmp: tag(text) });
    assert.deepEqual([said(shotOf(bytes, SIZED)), say(bytes)], [said(was), PLAIN + BOTH], text);
  }
  for (const xmp of ['', tag(''), '<x/>']) assert.deepEqual([said(shotOf(stereo({ xmp }), SIZED)), say(stereo({ xmp }))], [said(was), PLAIN + EYE]);
});
test('补拍摄时间：拍摄信息自己有时间的一个字节不动；没有那张目录、整段没有的也补得上', () => {
  for (const little of [true, false]) {
    for (const exif of [FULL.exif, [[0x9004, 2, '2018:07:31 14:52:07']]]) {
      const shot = shotWith({ ...FULL, exif, little });
      for (const xmp of [undefined, '<xmp:CreateDate>乱的</xmp:CreateDate>']) assert.deepEqual([shotOf(stereo({ shot, xmp }), SIZED).subarray(0, shot.length), say(stereo({ shot, xmp }))], [carried(shot, SIZED), PLAIN + EYE]);
    }
    const bare = shotWith({ first: FULL.first, gps: FULL.gps, little }), all = said(shotOf(stereo({ shot: bare }), SIZED));
    assert.deepEqual(all, { ...said(carried(bare, SIZED)), 9003: '2024:04:22 14:38:09', 9011: '+02:00' });
  }
  assert.deepEqual(said(shotOf(stereo({ shot: Buffer.from('读不出') }), SIZED)), { 9003: '2024:04:22 14:38:09', 9011: '+02:00', more: false });
  // 随便改坏的：带得过去的就补得上，方向还是正的。
  const r = random(31), base = [true, false].map((little) => shotWith({ ...FULL, exif: FULL.exif.filter(([id]) => id !== 0x9003), little }));
  let added = 0;
  for (let i = 0; i < RANDOM; i++) {
    const block = Buffer.from(r.pick(base));
    for (let k = r.int(4); k > 0; k--) block[r.int(r.pick([12, 90, block.length]))] = r.int(256);
    const it = carried(block, SIZED);
    if (!it || dated(it)) continue;
    const now = timed(it, [[0x9003, '2024:04:22 14:38:09'], [0x9011, '+02:00']]);
    assert.ok(dated(now) && turnOf(now) === 1);
    added++;
  }
  assert.ok(added > RANDOM / 4);
});

const SHELF = [...REAL.map(([name]) => {
  const bytes = real(name).subarray(0, 60_000), at = bytes.indexOf('mdat') - 4; // 后面全是 0，切短了好跑
  bytes.writeUInt32BE(bytes.length - at, at);
  return bytes;
}), heic({ shot: shotWith(FULL), items: { 2: 'hvc1' }, ster: [1, 2], links: [['thmb', 2, [1]]] })];
/** 随便改坏盒子：头只抛 bad_file，拍摄信息不抛；只坏在「别的件」那几个盒子里的，主图照样看得了。 */
function boxRound(head, shot) {
  const r = random(21);
  for (let i = 0; i < 6000; i++) {
    const bytes = Buffer.from(r.pick(SHELF)), side = i % 2 === 0, most = bytes.indexOf('mdat');
    const kind = r.pick(['iinf', 'iref', 'iloc']), from = side ? bytes.indexOf(kind) + 4 : 0, size = side ? bytes.readUInt32BE(from - 8) - 8 : most;
    for (let k = 1 + r.int(4); k > 0; k--) bytes[from + r.int(size)] = r.pick([0, 1, 255, r.int(256)]);
    try {
      head(bytes, { platform: 'darwin' });
    } catch (error) {
      assert.equal(error.code, 'bad_file', error.stack);
      assert.ok(!side, `只坏了 ${kind}，主图该照样看得了`);
    }
    try { shot(bytes, { w: 1, h: 1 }); } catch (error) { assert.fail(`拍摄信息抛了：${error.stack}`); }
  }
}
test('盒子随便改坏：头只会抛 bad_file，拍摄信息不抛；只坏了别的件，主图照样看得了', async () => {
  boxRound(headOf, shotOf);
  const file = await another('file.mjs', [['size), when) : now;\n  } catch {\n    return null;', 'size), when) : now;\n  } catch (error) {\n    throw error;']]);
  await reddens(async () => boxRound(headOf, file.shotOf), '取不到就抛');
  const head = await another('head.mjs', [['    // 别的几件写坏了：主图照样看', '    throw strange();']]);
  await reddens(async () => boxRound(head.headOf, shotOf), '别的几件写坏了就打不开');
});

// ---- 真的走一遍 ----
const shotNow = (bytes) => { const found = chunksOf(bytes).find(([kind]) => kind === 'eXIf'); return found && said(found[1]); };
const jpgOf = async (dir, w, h) => {
  await writeFile(join(dir, 'a.png'), make({ w, h, data: blob(random(5), w, h, true) }));
  await run('/usr/bin/sips', ['-s', 'format', 'jpeg', join(dir, 'a.png'), '--out', join(dir, 'a.jpg')]);
  return readFile(join(dir, 'a.jpg'));
};
/** 打开、另存，回 { png, message, w, h, env }。 */
async function copyOf(t, name, bytes) {
  const env = await imageEnv(t, { [name]: bytes });
  const { problem } = await env.open().then(() => env.buffer.snapshot(env.id)), answer = await env.ask('POST', `/files/${env.id}/save-as`, { session: 's1' }), body = await answer.json();
  assert.equal(answer.status, 200, JSON.stringify(body));
  return { png: await readFile(join(env.checkout, body.path)), message: problem.message, w: body.w, h: body.h, env };
}
const WANT = { '10f': '某某相机厂', 110: '某某 8', 132: '2018:07:31 14:52:07', 9003: '2018:07:31 14:52:07', a434: '某某镜头 3.99mm', 1: 'N', 3: 'E' };

test('横着存的 HEIC 另存：拍摄时间、机型、定位都在，方向是 1，宽高是新的', { skip: !MAC }, async (t) => {
  const dir = await tempDir();
  await writeFile(join(dir, 'b.jpg'), withParts(await jpgOf(dir, 320, 200), [[0xe1, Buffer.concat([Buffer.from('Exif\0\0'), shotWith(FULL)])]]));
  await run('/usr/bin/sips', ['-s', 'format', 'heic', join(dir, 'b.jpg'), '--out', join(dir, 'b.heic')]);
  const { png, message, w, h, env } = await copyOf(t, '猫.heic', await readFile(join(dir, 'b.heic'))), now = shotNow(png);
  assert.deepEqual([message, w, h], [PLAIN, 200, 320]);
  for (const [id, want] of Object.entries(WANT)) assert.equal(now[id], want, id);
  assert.deepEqual([now['112'], now.a002, now.a003], [1, 200, 320]);
  assert.deepEqual([(await look(png)).w, headOf(png).turn], [200, 1]); // 再打开不会又转一次

  // 转好的那张还在，留着的原图坏了、另存那份没了：从工作目录那份重新取，照样存得成、照样带着。
  const { dir: made } = env.matter.made(env.id), kept = join(made, '..', 'matter'), copies = [];
  for (const name of await readdir(made)) if ((await readFile(join(made, name))).equals(png)) copies.push(name);
  assert.equal(copies.length, 1);
  await rm(join(made, copies[0]));
  await mkdir(kept, { recursive: true });
  await writeFile(join(kept, (await env.documents()).get('canvas').src), '坏了');
  const answer = await env.ask('POST', `/files/${env.id}/save-as`, { session: 's1' });
  assert.equal(answer.status, 200);
  assert.deepEqual(await readFile(join(env.checkout, (await answer.json()).path)), png);
  assert.equal(env.mock.spawned.filter(({ command }) => command === '/usr/bin/sips').length, 1, '只转过一遍');
});

test('四色 JPG 另存：拍摄信息一样带着；写坏了的不带，照样存得成', { skip: !MAC }, async (t) => {
  const dir = await tempDir();
  await jpgOf(dir, 90, 60);
  await run('/usr/bin/sips', ['-m', '/System/Library/ColorSync/Profiles/Generic CMYK Profile.icc', join(dir, 'a.jpg'), '--out', join(dir, 'c.jpg')]);
  const four = await readFile(join(dir, 'c.jpg'));
  await t.test('好的', async (t) => {
    const { png, message, w, h } = await copyOf(t, '印.jpg', withParts(four, [[0xe1, Buffer.concat([Buffer.from('Exif\0\0'), shotWith({ ...FULL, little: false })])]])), now = shotNow(png);
    assert.deepEqual([message, w, h], [PLAIN, 60, 90]);
    for (const [id, want] of Object.entries({ ...WANT, 112: 1, a002: 60, a003: 90 })) assert.equal(now[id], want, id);
  });
  await t.test('写坏的', async (t) => {
    const { png, w, h } = await copyOf(t, '印.jpg', withParts(four, [[0xe1, Buffer.from('Exif\0\0MM乱的乱的乱的乱的')]]));
    assert.deepEqual([shotNow(png), w, h], [undefined, 90, 60]);
  });
});

test('有一边 16384 的 WebP：存不回去，只能看；另存那份原来多大就多大，一点不缩，也能改了', async (t) => {
  const { png, message, w, h } = await copyOf(t, '长条.webp', flatWebp(16_384, 3)), seen = await look(png);
  assert.deepEqual([message, w, h], [PLAIN, 16_384, 3]);
  assert.deepEqual([seen.w, seen.h, headOf(png).viewOnly], [16_384, 3, undefined]);
  assert.ok(seen.data.every((v, i) => v === [51, 102, 153, 255][i % 4]));
});

test('给助手看的图不带拍摄信息；改过的 JPG 另存也带着', async (t) => {
  const block = Buffer.concat([Buffer.from('Exif\0\0'), shotWith(FULL)]), env = await imageEnv(t, { '猫.jpg': withParts(fixture('plain-420.jpg'), [[0xe1, block]]) });
  await env.open();
  await env.call('write', { writes: [{ op: 'set', path: 'layers/all', data: { kind: 'adjust', name: '反相', adjust: { type: 'invert' } } }] });
  const documents = await env.documents(), source = async (key) => (await env.matter.hold(env.id, key)).path, store = env.matter.made(env.id);
  const { key } = await env.desk.look({ documents, source, store }), seen = await readFile(store.path(key));
  assert.equal(shotNow(seen), undefined);
  const { path } = await (await env.ask('POST', `/files/${env.id}/save-as`, { session: 's1' })).json(), png = await readFile(join(env.checkout, path)), now = shotNow(png);
  assert.deepEqual([now['110'], now['112'], now.a002], ['某某 8', 1, headOf(png).w]);
  assert.deepEqual((await look(png)).data, (await look(seen)).data);
});

test('能改的三种写回去：机型、时间、镜头、定位一字不差，方向和说明那些段也在', async () => {
  const shot = shotWith({ ...FULL, thumb: Buffer.from('旧样子的小图') }), before = said(shot), r = random(8), [w, h] = [24, 16];
  const data = new Uint8ClampedArray(w * h * 4).map((_, i) => (i % 4 === 3 ? 255 : r.int(256))), xmp = Buffer.from('http://ns.adobe.com/xap/1.0/\0<x/>');
  const wide = Buffer.from([0x0c, 0, 0, 0, w - 1, 0, 0, h - 1, 0, 0]), image = webpParts(await webpOf({ w, h, data }, 80)).find(({ kind }) => kind === 'VP8 ');
  const words = [['eXIf', shot], ['tEXt', Buffer.from('Title\0a cat')], ['iTXt', Buffer.from('XML:com.adobe.xmp\0\0\0\0\0<x/>')]];
  const files = {
    jpg: [withParts(fixture('progressive-420.jpg'), [[0xe1, Buffer.concat([Buffer.from('Exif\0\0'), shot])], [0xe1, xmp]]), (out) => { const at = out.indexOf('Exif\0\0'); return [out.subarray(at + 6, at + 6 + shot.length), out.includes(xmp)]; }],
    png: [pngOf({ w, h, bits: 8, type: 6, samples: [...data], extra: words }, r), (out) => { const all = Object.fromEntries(chunksOf(out)); return [all.eXIf, all.tEXt.equals(words[1][1]) && all.iTXt.equals(words[2][1])]; }],
    webp: [riff([['VP8X', wide], ['VP8 ', image.data], ['EXIF', shot], ['XMP ', Buffer.from('<x/>')]]), (out) => { const all = Object.fromEntries(webpParts(out).map(({ kind, data }) => [kind, data])); return [all.EXIF, all['XMP '].equals(Buffer.from('<x/>'))]; }],
  };
  for (const [name, [bytes, find]] of Object.entries(files)) {
    const it = await open(bytes), now = new Uint8ClampedArray(it.data);
    now.set([255, 0, 0, 255], 40);
    const [block, others] = find(await save(it, now));
    assert.deepEqual(said(block), { ...before, more: false }, name);
    assert.ok(others, name);
  }
});

// 真的照片各有一兆上下，不放仓库。要跑：IMAGE_REAL_DIR 指到放着这三份的目录（来处见 fixtures/image/README.md）。
const HOME = process.env.IMAGE_REAL_DIR ?? '';
for (const [name, more, want] of [
  ['arrow.heic', '', { 110: 'iPhone 8 Plus', 9003: '2018:07:31 14:52:07', a002: 3024, a003: 4032 }],
  ['pug.heic', '（里面还有 HDR 的增益图和景深图，带不过去）', { a002: 4032, a003: 3024 }],
  ['spatial.heic', '（里面还有立体照片的另一张，带不过去）', { a002: 2560, a003: 2560, 9003: '2024:04:22 14:38:09', 9011: '+02:00' }],
]) {
  test(`真文件另存：${name}`, { skip: !MAC || !HOME || !existsSync(join(HOME, name)) ? '没给 IMAGE_REAL_DIR，或那里没有这一份' : false }, async (t) => {
    const bytes = await readFile(join(HOME, name)), { png, message } = await copyOf(t, name, bytes), before = said(shotIn(bytes)), now = shotNow(png);
    assert.equal(message, PLAIN + more);
    for (const [id, value] of Object.entries(want)) assert.equal(now[id], value, id);
    assert.equal(now['112'] ?? 1, 1); // 立体照片那份本来就没写方向
    if (before['9003']) assert.equal(now['9003'], before['9003']); // 没写的，照说明（XMP）补
    for (const id of ['10f', '110', '132', '829a', 'a434', '1', '2', '3', '4']) assert.equal(now[id], before[id], id);
  });
}
