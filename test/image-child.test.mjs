// 算图的进程（plugin/lib/image/child.mjs）真的起来跑：每样活算得对不对、喊停、坏的原料、超内存、自己什么时候走。
// 队列和各种先后在 image-desk.test.mjs，那边的进程是假的。
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { promisify } from 'node:util';
import { inflateSync } from 'node:zlib';
import { finish, render } from '../plugin/lib/image/core.mjs';
import { deskFor, THRIFTY } from '../plugin/lib/image/desk.mjs';
import { open } from '../plugin/lib/image/file.mjs';
import { planeOf } from '../plugin/lib/image/frame.mjs';
import { headOf, parse } from '../plugin/lib/image/head.mjs';
import { levelOf } from '../plugin/lib/image/level.mjs';
import { crop, numbersOf, resize } from '../plugin/lib/image/pixels.mjs';
import { make } from '../plugin/lib/image/png.mjs';
import { scene } from '../plugin/lib/image/scene.mjs';
import { photoOn } from '../plugin/lib/image/warp.mjs';
import { shelfAt } from '../plugin/lib/matter.mjs';
import { chunk, chunksOf, look } from './support/image-files.mjs';
import { blob } from './support/image-world.mjs';
import { CANVAS, photo as leaning, posts, wall } from './support/leaning.mjs';
import { mockCoda, PLUGIN, tempDir } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

const CHILD = join(PLUGIN, 'lib/image/child.mjs'), run = promisify(execFile);
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const desks = [];
after(() => Promise.all(desks.map((desk) => desk.close())));

/** 一个台子：原料放在 `dir`，算出来的放在 `store`。 */
async function setup(options) {
  const dir = await tempDir(), { host, spawned } = mockCoda({ state: dir }), store = shelfAt(join(dir, 'made')), children = [];
  const desk = deskFor({ spawn: async (...args) => children[children.push(await host.spawn(...args)) - 1] }, options);
  desks.push(desk);
  const keep = async (bytes) => {
    const key = sha(bytes);
    await writeFile(join(dir, key), bytes);
    return key;
  };
  return { dir, spawned, children, store, desk, keep, source: async (key) => join(dir, key), read: (key) => readFile(join(dir, 'made', key)) };
}
const layer = (data, ord) => ({ name: '一层', by: 'agent', place: { in: null, ord }, ...data });
/** 换上一段 gAMA：不是 sRGB 那条曲线的图。 */
const dim = (png) => {
  const parts = chunksOf(png), gamma = Buffer.alloc(4);
  gamma.writeUInt32BE(62_500);
  return Buffer.concat([png.subarray(0, 8), chunk('IHDR', parts.find(([kind]) => kind === 'IHDR')[1]), chunk('gAMA', gamma), ...parts.filter(([kind]) => kind !== 'IHDR').map(([kind, data]) => chunk(kind, data))]);
};

/** 一张 1300 × 700 的图，上面一张小图、一层带光晕的字、圈的一块调色。 */
async function picture(world, { gamma = false } = {}) {
  const r = random(7), [w, h] = [1300, 700], plain = make({ w, h, data: blob(r, w, h, true) }), photo = gamma ? dim(plain) : plain;
  const small = make({ w: 90, h: 60, data: blob(r, 90, 60) }), { documents } = parse(photo);
  const px = await world.keep(small);
  await world.keep(photo);
  documents.set('layers/logo', layer({ kind: 'picture', px, of: [90, 60], at: [1000, 80], size: [181, 120] }, '3'));
  documents.set('layers/word', layer({ kind: 'text', at: [650, 300], text: { t: '周末\n领养日', size: 90, weight: 700, color: '#d02468', align: 'center', line: 1.2 }, glow: { color: '#1040c0', blur: 12, opacity: 0.8, dx: 3, dy: 5 } }, '4'));
  documents.set('layers/warm', layer({ kind: 'adjust', adjust: { type: 'tone', light: 15, contrast: 10, warm: 20, saturation: 0 }, area: { type: 'polygon', points: [[200, 100], [800, 160], [600, 600]], feather: 20, about: [{ layer: 'photo', was: [1, 0, 0, 1, 0, 0], saw: { px: documents.get('canvas').src } }] } }, '5'));
  return { photo, documents, canvas: documents.get('canvas') };
}

/** 照页面的办法拼：原图的几块、字、小图都向后台要，自己合。 */
async function asPage(world, { documents, canvas }, n) {
  const { desk, store, source, read } = world, ask = { canvas, source, store, n }, size = [Math.ceil(canvas.w / n), Math.ceil(canvas.h / n)];
  const spots = [];
  for (let y = 0; y * 1024 < size[1]; y++) for (let x = 0; x * 1024 < size[0]; x++) spots.push([x, y]);
  const word = documents.get('layers/word'), logo = documents.get('layers/logo');
  const [{ tiles }, text, scale] = await Promise.all([desk.tiles({ ...ask, tiles: spots }), desk.text({ ...ask, text: word.text, glow: word.glow }), desk.scale({ ...ask, px: logo.px, size: logo.size })]);
  const raw = async (one) => ({ ...one, data: new Uint8ClampedArray(inflateSync(await read(one.key))) });
  const pieces = { photo: await Promise.all(tiles.map(async ({ tile, key, w, h }) => ({ w, h, at: [tile[0] * 1024, tile[1] * 1024], data: (await look(await read(key))).data }))), word: await raw(text), logo: await raw(scale) };
  const [doc, get] = scene(documents, { n, pieceOf: ({ id }) => pieces[id] });
  return { data: render(doc, get, 0, 0, ...size), text, scale, tiles };
}

for (const gamma of [false, true]) {
  test(`写进文件的和页面照几块拼出来的一个字节不差${gamma ? '（色彩不是 sRGB 的图）' : ''}`, async () => {
    const world = await setup(), it = await picture(world, { gamma }), to = join(world.dir, 'out.part'), marks = [];
    assert.equal(it.canvas.space, gamma ? 'other' : 'srgb');
    const made = await world.desk.out({ documents: it.documents, to, source: world.source, progress: (at) => marks.push(at) });
    const bytes = await readFile(to), now = await open(bytes), page = await asPage(world, it, 1);
    assert.deepEqual([made.hash, made.bytes, made.pixels], [sha(bytes), bytes.length, sha(now.data)]);
    assert.ok(Buffer.from(now.data).equals(Buffer.from(page.data)), '两边不一样');
    assert.ok(!Buffer.from(now.data).equals(Buffer.from((await open(it.photo)).data)), '什么都没改');
    assert.ok(marks.length > 1 && marks.every((at, i) => at > (marks[i - 1] ?? 0) && at <= 1), String(marks));
    assert.equal(page.text.as, 'rgba-deflate');
    assert.deepEqual(page.text.missing, []);
    const same = JSON.stringify(page.text.glow) === JSON.stringify([0x10, 0x40, 0xc0]);
    assert.equal(same, !gamma, '光晕的颜色照图的色彩换过');
    assert.deepEqual([page.scale.w, page.scale.h, page.scale.at], [181, 120, [0, 0]]);
    assert.deepEqual(page.tiles.map(({ w, h }) => [w, h]), [[1024, 700], [276, 700]]);
  });
}

test('看一眼：整张、一块、缩小、一层、数字；再要一次不重做，清掉了重做', async () => {
  const world = await setup(), it = await picture(world), { desk, store, source, read, spawned } = world, ask = { documents: it.documents, source, store };
  const page = await asPage(world, it, 1), whole = { w: 1300, h: 700, data: page.data };
  const full = await desk.look(ask), seen = await look(await read(full.key));
  assert.deepEqual([full.w, full.h], [1300, 700]);
  assert.ok(Buffer.from(seen.data).equals(Buffer.from(page.data)));
  const part = { w: 300, h: 200, data: render(...await sceneAt(world, it), 500, 200, 300, 200) };
  const spot = await desk.look({ ...ask, area: [500, 200, 300, 200] });
  assert.ok(Buffer.from((await look(await read(spot.key))).data).equals(Buffer.from(part.data)));
  assert.deepEqual((await desk.look({ ...ask, area: [500, 200, 300, 200], numbers: true })).numbers, numbersOf(part));
  // 缩小的先缩原料再合，和合好了再缩差不多。
  const tiny = await desk.look({ ...ask, max: 256 }), near = resize(whole, 256, 138), got = await look(await read(tiny.key));
  assert.deepEqual([tiny.w, tiny.h], [256, 138]);
  const off = got.data.reduce((sum, v, i) => sum + Math.abs(v - near.data[i]), 0) / got.data.length;
  assert.ok(off < 4, `平均差 ${off}`);
  const word = await desk.look({ ...ask, only: 'word' }), alone = (await look(await read(word.key))).data;
  assert.equal(alone[3], 0, '只有那一层，别处是透明的');
  assert.ok(alone.some((v, i) => i % 4 === 3 && v === 255));
  assert.equal(spawned.length, 2, '轻的、重的各一个');

  assert.equal((await desk.look(ask)).key, full.key);
  await rm(join(world.dir, 'made', full.key));
  assert.equal((await desk.look(ask)).key, full.key);
  assert.ok((await read(full.key)).length > 0);
  assert.deepEqual((await readdir(join(world.dir, 'made'))).filter((name) => name.endsWith('.part')), []);
});
async function sceneAt(world, it) {
  const pieces = { photo: { ...await open(it.photo), at: [0, 0] } }, ask = { canvas: it.canvas, source: world.source, store: world.store, n: 1 };
  const raw = async (one) => ({ ...one, data: new Uint8ClampedArray(inflateSync(await world.read(one.key))) });
  const word = it.documents.get('layers/word'), logo = it.documents.get('layers/logo');
  pieces.word = await raw(await world.desk.text({ ...ask, text: word.text, glow: word.glow }));
  pieces.logo = await raw(await world.desk.scale({ ...ask, px: logo.px, size: logo.size }));
  return scene(it.documents, { pieceOf: ({ id }) => pieces[id] });
}

test('裁过的照片块：和自己照整块取的一样，页面一格格拼的和整张画的一个字节不差；照片没动过的，和没裁是同一件', async () => {
  const world = await setup(), it = await picture(world), { desk, store, source, read } = world, photo = await open(it.photo), { canvas } = it, ask = { canvas, source, store };
  const cut = { box: { at: [100, -40], size: [1150, 600], tilt: 3.4 }, pose: { turn: 1, mirror: true } }, frame = { ...cut, pad: [30, 0, 50, 7], round: 20, fill: '#102030' }, plane = planeOf(canvas, cut);
  const spots = (n) => [0, 1].flatMap((y) => [0, 1].map((x) => [x, y])).filter(([x, y]) => x * 1024 < plane.w / n && y * 1024 < plane.h / n);
  for (const n of [1, 2, 512]) {
    const size = [Math.ceil(plane.w / n), Math.ceil(plane.h / n)], small = n > 1 ? resize(photo, Math.ceil(canvas.w / n), Math.ceil(canvas.h / n)) : photo, whole = photoOn(canvas, cut, small, size);
    const { tiles } = await desk.tiles({ ...ask, ...cut, n, tiles: spots(n) });
    assert.equal(tiles.length, n === 1 ? 2 : 1);
    for (const { tile: [x, y], key, w, h } of tiles) {
      assert.deepEqual([w, h], [Math.min(1024, size[0] - x * 1024), Math.min(1024, size[1] - y * 1024)]);
      assert.ok(Buffer.from((await look(await read(key))).data).equals(Buffer.from(crop(whole, [x * 1024, y * 1024, w, h]).data)), `n ${n}，${[x, y]}`);
    }
  }
  // 页面照几块拼，另一头整块取、整张画。
  const documents = new Map([...it.documents, ['frame', frame]]), word = documents.get('layers/word'), logo = documents.get('layers/logo'), raw = async (one) => ({ ...one, data: new Uint8ClampedArray(inflateSync(await read(one.key))) });
  const [{ tiles }, text, scale] = await Promise.all([desk.tiles({ ...ask, ...cut, n: 1, tiles: spots(1) }), desk.text({ ...ask, n: 1, text: word.text, glow: word.glow }), desk.scale({ ...ask, n: 1, px: logo.px, size: logo.size })]);
  const pieces = { photo: await Promise.all(tiles.map(async ({ tile, key, w, h }) => ({ w, h, at: tile.map((v) => v * 1024), data: (await look(await read(key))).data }))), word: await raw(text), logo: await raw(scale) };
  const how = { framed: true, sizeOf: () => text.size }, [doc, get] = scene(documents, { ...how, pieceOf: ({ id }) => pieces[id] }), [doc2, get2] = scene(documents, { ...how, pieceOf: ({ id }) => (id === 'photo' ? { ...photoOn(canvas, frame, photo, [plane.w, plane.h]), at: [0, 0] } : pieces[id]) });
  const whole = finish(render(doc2, get2, 0, 0, doc2.w, doc2.h), { x: 0, y: 0, w: doc2.w, h: doc2.h }, doc2, [16, 32, 48]);
  assert.deepEqual([doc.w, doc.h], [600 + 30 + 50, 1150 + 7]);
  for (let y = 0; y < doc.h; y += 256) for (let x = 0; x < doc.w; x += 256) {
    const [w, h] = [Math.min(256, doc.w - x), Math.min(256, doc.h - y)], one = finish(render(doc, get, x, y, w, h), { x, y, w, h }, doc, [16, 32, 48]);
    assert.ok(Buffer.from(one).equals(Buffer.from(crop({ w: doc.w, h: doc.h, data: whole }, [x, y, w, h]).data)), `${[x, y]}`);
  }
  // 照片没动过的：写不写都是同一个编号，不另做。
  const [plain, still] = [await desk.tiles({ ...ask, n: 2, tiles: [[0, 0]] }), await desk.tiles({ ...ask, n: 2, tiles: [[0, 0]], box: { at: [0, 0], size: [1300, 700], tilt: 0 }, pose: { turn: 0 } })];
  assert.deepEqual(still, plain);
  assert.ok(Buffer.from((await look(await read(plain.tiles[0].key))).data).equals(Buffer.from(resize(photo, 650, 350).data)));
});

test('自动摆平：进程里量的和直接量的一样，裁没裁、转没转、拉没拉正都是；写了等于没写的不另量；量不准的也记着', async () => {
  const world = await setup(), { desk, store, source, keep } = world, box = { at: [60, 40], size: [700, 520], tilt: 2 }, quad = [[90, 40], [800, 90], [860, 620], [40, 560]];
  for (const [shot, dimmed] of [[leaning(wall, { lean: 3 })], [leaning(posts, { lean: -4 }), true], [leaning(() => 128)]]) {
    const plain = make(shot), canvas = { ...parse(dimmed ? dim(plain) : plain).documents.get('canvas') }, ask = { canvas, source, store };
    await keep(dimmed ? dim(plain) : plain);
    for (const frame of [{}, { box }, { pose: { turn: 1, mirror: true } }, { box: { ...box, quad }, pose: { turn: 2 } }]) {
      const want = levelOf(shot, CANVAS, frame);
      assert.deepEqual(await desk.level({ ...ask, ...frame }), { level: want && JSON.parse(JSON.stringify(want)) }, JSON.stringify(frame));
    }
  }
  // 原料拿走了，记着的照答：四种都答过了，写了等于没写的和没裁的是同一件。
  const shot = leaning(wall, { lean: 3 }), key = await keep(make(shot)), ask = { canvas: parse(make(shot)).documents.get('canvas'), source, store };
  await rm(join(world.dir, key));
  for (const frame of [{}, { box: { at: [0, 0], size: [900, 660], tilt: 0 }, pose: { turn: 0 } }]) assert.deepEqual(await desk.level({ ...ask, ...frame }), { level: levelOf(shot, CANVAS) });
  await assert.rejects(desk.level({ ...ask, box: { ...box, tilt: 7 } })); // 没量过的才去找原料
});

test('缩到 512 分之一：字、小图不到一个点的给一个点；字没缩的时候多大，哪一档都答一样的', async () => {
  const world = await setup(), it = await picture(world), { desk } = world, ask = { canvas: it.canvas, source: world.source, store: world.store };
  for (const text of [{ t: '小', size: 8, weight: 400, color: '#000000', align: 'left', line: 1 }, it.documents.get('layers/word').text]) {
    const own = await desk.text({ ...ask, n: 1, text });
    assert.deepEqual(own.size, { at: own.at, w: own.w, h: own.h });
    for (const n of [2, 16, 64, 512]) {
      const one = await desk.text({ ...ask, n, text });
      assert.ok(one.w >= 1 && one.h >= 1 && one.w <= Math.ceil(own.w / n) + 4, `${n}：${one.w}×${one.h}`);
      assert.deepEqual(one.size, own.size);
    }
  }
  const tiny = await desk.scale({ ...ask, n: 512, px: it.documents.get('layers/logo').px, size: [3, 700] });
  assert.deepEqual([tiny.w, tiny.h], [1, 1]);
});

test('转存：太大的缩小，颜色照旧；坏的、和编号对不上的说坏了，不用再试', async () => {
  const world = await setup(), { desk, dir, store, source } = world, it = await picture(world), from = join(dir, 'a'), to = join(dir, 'b.part');
  await writeFile(from, it.photo);
  assert.deepEqual(await desk.convert({ src: from, to, max: 100_000 }), { w: 430, h: 232, from: [1300, 700] });
  assert.deepEqual([(await open(await readFile(to))).w], [430]);
  assert.deepEqual(await desk.convert({ src: from, to, side: 650 }), { w: 650, h: 350, from: [1300, 700] });
  assert.deepEqual(await desk.convert({ src: from, to }), { w: 1300, h: 700, from: [1300, 700] });
  assert.ok(Buffer.from((await open(await readFile(to))).data).equals(Buffer.from((await open(it.photo)).data)));

  await writeFile(from, it.photo.subarray(0, it.photo.length / 2));
  await assert.rejects(desk.convert({ src: from, to }), { code: 'bad_file', final: true });
  await writeFile(join(dir, it.canvas.src), make({ w: 1300, h: 700, data: new Uint8ClampedArray(1300 * 700 * 4) }));
  for (const job of [desk.out({ documents: it.documents, to: join(dir, 'c.part'), source }), desk.tiles({ canvas: it.canvas, source, store, n: 1, tiles: [[0, 0]] })]) await assert.rejects(job, { code: 'bad_file', final: true });
  assert.deepEqual((await readdir(dir)).filter((name) => name === 'c.part'), []);
});

test('喊停：进程还在，接着能做', async () => {
  const world = await setup(), it = await picture(world), { desk, dir, source, spawned } = world, to = join(dir, 'x.part'), stop = new AbortController();
  const job = desk.out({ documents: it.documents, to, source, signal: stop.signal, progress: () => stop.abort() });
  await assert.rejects(job, { name: 'AbortError' });
  await desk.out({ documents: it.documents, to, source });
  assert.ok((await readdir(dir)).includes('x.part'));
  assert.equal(spawned.length, 1);
});

test('超内存自己停，说图太大；估出来太大的不开工；闲够了自己走，再要时另起一个', async () => {
  const world = await setup({ megabytes: { heavy: 10, light: 1000 }, idleMs: 400 }), it = await picture(world), { desk, dir, source, store, children } = world;
  await assert.rejects(desk.out({ documents: it.documents, to: join(dir, 'x.part'), source }), { code: 'too_large', final: true, message: '这张图太大，没做成，原图没动' });
  const word = (t) => desk.text({ canvas: it.canvas, source, store, n: 1, text: { t, size: 20, weight: 400, color: '#000000', align: 'left', line: 1 } });
  await word('一');
  const first = children.at(-1);
  assert.equal((await first.exited).code, 0);
  await word('二');
  assert.notEqual(children.at(-1), first);

  const roomy = await setup(), big = await picture(roomy);
  // 单说一层有多大就行：没画到那儿就该拦下。
  for (let i = 0; i < 90; i++) big.documents.set(`layers/big${i}`, layer({ ...big.documents.get('layers/logo'), size: [8000, 3000] }, `6${i}1`));
  await assert.rejects(roomy.desk.out({ documents: big.documents, to: join(roomy.dir, 'x.part'), source: roomy.source }), { code: 'too_large', final: true });
  await roomy.desk.look({ documents: big.documents, source: roomy.source, store: roomy.store, only: 'photo', max: 200 });
  assert.equal(roomy.spawned.length, 1, '没开工，进程还是那一个');
});

test('轻的那条队画完一张大的卡面，占过的还了，下一张接着用同一个', { skip: process.platform !== 'darwin' }, async () => {
  const world = await setup(), { desk, source, store, keep, children } = world;
  for (const [w, h] of [[320, 200], [6000, 4000], [340, 200]]) {
    const bytes = make({ w, h, data: new Uint8ClampedArray(w * h * 4).fill(200) }, { level: 1 });
    await keep(bytes);
    await desk.look({ documents: parse(bytes).documents, source, store, max: 256, quick: true });
  }
  assert.equal(children.length, 1);
});

test('给点选看的缩图写不成：切好的块照交，写了半截的收掉；下一趟照旧顺手做上', { skip: process.getuid() === 0 }, async () => {
  const world = await setup({ models: { paths: async () => ({}) } }), it = await picture(world), ask = { canvas: it.canvas, source: world.source, n: 1 };
  const files = async () => (await readdir(world.store.dir)).sort();
  // 一趟收两回：外面收图块，里面收缩图。缩图那一格先占上一份写不进去的。
  let nth = 0;
  const full = { ...world.store, take: (keys, write) => world.store.take(keys, async (paths) => {
    nth += 1;
    if (nth === 2) await writeFile(paths[0], '半截', { mode: 0o444 });
    return write(paths);
  }) };
  const { tiles: [{ key, w, h }] } = await world.desk.tiles({ ...ask, store: full, tiles: [[0, 0]] });
  assert.deepEqual([nth, w, h, await files()], [2, 1024, 700, [key]]);
  await world.desk.tiles({ ...ask, store: world.store, tiles: [[1, 0]] });
  assert.equal((await files()).length, 3);
});

test('起进程带着两个分配器的开关：放掉的大块、画布库给的整张像素，当场还给系统', { skip: process.platform !== 'darwin' }, async () => {
  const world = await setup(), it = await picture(world);
  await world.desk.tiles({ canvas: it.canvas, source: world.source, store: world.store, n: 1, tiles: [[0, 0]] });
  assert.deepEqual(world.spawned.map(({ options }) => options), [THRIFTY]);
  // 哪天不认这两个开关了，这里会红：那时大图占得多，README「内存」那一段的数要重量。
  const grow = `const from = process.memoryUsage.rss();
    for (const size of [60e6, 90e6, 120e6]) (() => new Uint8Array(size).fill(1))(), gc();
    setTimeout(() => console.log(Math.round((process.memoryUsage.rss() - from) / 1e6)), 50);`;
  const pixels = `const { createCanvas } = require('@napi-rs/canvas'), take = () => { const paper = createCanvas(6000, 4000); paper.getContext('2d').getImageData(0, 0, 6000, 4000); paper.width = paper.height = 1; };
    createCanvas(9, 9).getContext('2d').getImageData(0, 0, 9, 9);
    const from = process.memoryUsage.rss();
    take(), gc();
    setTimeout(() => (gc(), setTimeout(() => console.log(Math.round((process.memoryUsage.rss() - from) / 1e6)), 50)), 50);`;
  const left = async (code, env) => Number((await run(process.execPath, ['--expose-gc', '-e', code], { cwd: PLUGIN, env: { ...process.env, ...env } })).stdout);
  for (const [what, code] of Object.entries({ 大块: grow, 画布库的: pixels })) {
    const [thrifty, plain] = await Promise.all([left(code, THRIFTY.env), left(code, { MallocLargeCache: what === '大块' ? undefined : '0', MIMALLOC_DISALLOW_ARENA_ALLOC: undefined })]);
    assert.ok(thrifty < 60 && plain > 80, `${what}：剩 ${thrifty} MB，不带开关剩 ${plain} MB`);
  }
});

test('标准输入断了、收到 SIGTERM 就走；喊停的不写；认不得的活不会把它弄死', async () => {
  const dir = await tempDir(), to = join(dir, 't.part');
  for (const [end, code] of [[(child) => child.stdin.end(), 0], [(child) => child.kill('SIGTERM'), 143]]) {
    const child = spawn(process.execPath, [CHILD, 'light', '1000']), lines = [];
    let text = '', ended = false;
    child.stdout.setEncoding('utf8').on('data', (chunk) => {
      text += chunk;
      if (lines.push(chunk) === 1) child.stdin.write(`{"id":1,"do":"wat"}\n半句\n${JSON.stringify({ id: 2, do: 'text', n: 1, text: { t: '字', size: 20, weight: 400, color: '#000000', align: 'left', line: 1 }, to })}\n{"cancel":2}\n`);
      if (text.includes('"id":2') && !ended) {
        ended = true;
        end(child);
      }
    });
    assert.equal(await new Promise((resolve) => child.once('close', resolve)), code);
    const said = text.trim().split('\n').map((line) => JSON.parse(line));
    assert.equal(said[0].up, child.pid);
    assert.deepEqual(said.slice(1, 3).map(({ id, ok, code }) => [id, ok, code]).sort(), [[1, false, 'failed'], [2, false, 'stopped']]);
    assert.ok(!(await readdir(dir)).includes('t.part'), '喊停的没写出来');
    if (code === 0) assert.deepEqual(said[3], { bye: 'eof' });
  }
});

test('写回、整张看、另存、看一块、切块：每画完一格、切完一块都报一次做到几成，一次比一次多；看一块的跨着蒙版两块，画的和整张裁出来的一样', async () => {
  const world = await setup(), it = await picture(world), { dir } = world, docs = Object.fromEntries(it.documents), at = (name) => join(dir, name);
  docs['layers/warm'] = { ...docs['layers/warm'], area: { ...docs['layers/warm'].area, points: [[200, 100], [1250, 160], [900, 690]] } };
  const pieces = { [it.canvas.src]: at(it.canvas.src), [docs['layers/logo'].px]: at(docs['layers/logo'].px) }, area = [901, 33, 333, 517];
  const jobs = [{ do: 'out', to: at('写回.part') }, { do: 'look', to: at('整张.png') }, { do: 'look', from: at(it.canvas.src), to: at('另存.png') }, { do: 'look', area, to: at('一块.png') }, { do: 'tiles', src: at(it.canvas.src), n: 1, box: { at: [0, 0], size: [1300, 700], tilt: 3 }, tiles: [[0, 0], [1, 0]].map((tile) => ({ tile, to: at(`块${tile}.png`) })) }];
  const child = spawn(process.execPath, [CHILD, 'heavy', '2500']), gone = new Promise((resolve) => child.once('close', resolve));
  let text = '';
  child.stdout.setEncoding('utf8').on('data', (chunk) => {
    text += chunk;
    if (text.split('"ok":').length > jobs.length) child.stdin.end();
  });
  jobs.forEach((job, id) => child.stdin.write(`${JSON.stringify({ id, docs, pieces, ...job })}\n`));
  await gone;
  const said = text.trim().split('\n').map((line) => JSON.parse(line));
  // 1300 × 700 是 6 × 3 格；[901, 33, 333, 517] 横着从 1024 切开，竖着从 256、512 切开，是 2 × 3 格。
  for (const [id, cells] of [18, 18, 18, 6, 2].entries()) {
    const mine = said.filter((one) => one.id === id), marks = mine.slice(0, -1).map((one) => one.at);
    assert.equal(mine.at(-1).ok, true, JSON.stringify(mine.at(-1)));
    assert.ok(marks.length === cells && marks.every((mark, i) => mark > (marks[i - 1] ?? 0)) && marks.at(-1) === 0.9, `第 ${id} 件：${marks}`);
  }
  const [whole, part] = await Promise.all(['整张.png', '一块.png'].map(async (name) => look(await readFile(at(name)))));
  assert.ok(Buffer.from(part.data).equals(Buffer.from(crop(whole, area).data)));
  assert.ok(Buffer.from((await open(await readFile(at('写回.part')))).data).equals(Buffer.from(whole.data)));
});

test('HEIC 由系统转成 PNG 再算，转好的留着用', { skip: process.platform !== 'darwin' }, async () => {
  const world = await setup(), { desk, dir, store, source, spawned } = world, r = random(3), [w, h] = [320, 200];
  await writeFile(join(dir, 'a.png'), make({ w, h, data: blob(r, w, h, true) }));
  await run('/usr/bin/sips', ['-s', 'format', 'heic', join(dir, 'a.png'), '--out', join(dir, 'a.heic')]);
  const bytes = await readFile(join(dir, 'a.heic')), { documents } = parse(bytes);
  await world.keep(bytes);
  assert.equal(headOf(bytes).kind, 'heic');
  const { tiles: [tile] } = await desk.tiles({ canvas: documents.get('canvas'), source, store, n: 1, tiles: [[0, 0]] });
  assert.deepEqual([tile.w, tile.h], [w, h]);
  await desk.look({ documents, source, store, max: 100 });
  assert.equal(spawned.filter(({ command }) => command === '/usr/bin/sips').length, 1);
  assert.deepEqual(await desk.convert({ src: join(dir, 'a.heic'), to: join(dir, 'b.part') }), { w, h, from: [w, h] });
  assert.ok(!(await readdir(dir)).some((name) => name.endsWith('.part.png')));
});

test('模块这一侧不载入三个图片库', async () => {
  const { stdout } = await run(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(new URL('../plugin/lib/image/desk.mjs', import.meta.url).href)});
    const { default: { _cache } } = await import('node:module'); console.log(JSON.stringify(Object.keys(_cache)));`]);
  assert.deepEqual(JSON.parse(stdout), []);
});
