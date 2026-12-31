// 阴影、高光在后台：写回没裁的、写回裁过的、看一眼、看一块、只要数字，都和页面照几块拼出来的一个字节不差。
// 随机的把算图进程的活搬到本进程里做（support/image-inside.mjs）；真起进程的一条在最后。每条「一样」另配「真的变了」。随机种子从 1040001 起。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { inflateSync } from 'node:zlib';
import { basesOf, needing } from '../plugin/lib/image/base.mjs';
import { finish, render, soft } from '../plugin/lib/image/core.mjs';
import { deskFor } from '../plugin/lib/image/desk.mjs';
import { layersOf } from '../plugin/lib/image/doc.mjs';
import { open } from '../plugin/lib/image/file.mjs';
import { frameOf } from '../plugin/lib/image/frame.mjs';
import { headOf } from '../plugin/lib/image/head.mjs';
import { convert, packProfile, SRGB } from '../plugin/lib/image/icc.mjs';
import { crop, numbersOf, resize } from '../plugin/lib/image/pixels.mjs';
import { scene, shotAt } from '../plugin/lib/image/scene.mjs';
import { draw } from '../plugin/lib/image/type.mjs';
import { photoOn } from '../plugin/lib/image/warp.mjs';
import { shelfAt } from '../plugin/lib/matter.mjs';
import { allHit, counter, randomFrame } from './support/frame-rounds.mjs';
import { cellsOf } from './support/framed-rounds.mjs';
import { randomBox, randomMask } from './support/image-cells.mjs';
import { iccOf, look, pngOf } from './support/image-files.mjs';
import { fileOf, inside, maskFile, opened } from './support/image-inside.mjs';
import { blob, randomTone, reddens } from './support/image-world.mjs';
import { mockCoda, tempDir } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

const SEED = 1_040_001, sha = (data) => createHash('sha256').update(data).digest('hex');
const ZERO = { type: 'tone', light: 0, contrast: 0, warm: 0, saturation: 0 };
const KINDS = ['png', 'jpeg', 'webp', '16 位的', '别的色彩', 'P3'], TAGGED = { 别的色彩: () => ['iCCP', packProfile(iccOf())], P3: () => ['cICP', [12, 13, 0, 1]] };

async function photoFile(r, what, w, h) {
  if (what === '16 位的') return pngOf({ w, h, bits: 16, type: 6, samples: Array.from({ length: w * h * 4 }, (_, i) => (i % 4 === 3 ? r.pick([65_535, 65_535, 40_000]) : r.int(65_536))) }, r);
  const data = blob(r, w, h, what === 'jpeg' || r.int(2) === 0);
  if (TAGGED[what]) return pngOf({ w, h, bits: 8, type: 6, samples: [...data], extra: [TAGGED[what]()] }, r);
  return fileOf(what, { w, h, data }, r.pick([0, 0, 3, 6]));
}
/** 一张图加几层：小图、带光晕的字、一到三层拨了阴影高光的（夹在中间，有的圈着、有的半透明、有的藏了），照片有时也藏了。 */
async function busy(r, what) {
  const it = opened(await photoFile(r, what, 60 + r.int(300), 60 + r.int(200))), small = opened(await fileOf('png', { w: 30, h: 20, data: blob(r, 30, 20) }, 0)), { canvas, documents } = it;
  const spot = () => [r.int(canvas.w), r.int(canvas.h)], masks = new Map(), files = {};
  /** 圈的一块：按点的、按像素的都有，有的反过来。 */
  const ring = () => {
    let shape = { type: 'polygon', points: [spot(), spot(), spot()] };
    if (r.int(2)) {
      const { of, box } = randomBox(r, canvas), mask = randomMask(r, ...of), { px, path } = maskFile(r, mask);
      masks.set(px, mask);
      files[px] = path;
      shape = { type: 'pixels', px, of, box };
    }
    return { ...shape, feather: r.pick([0, r.int(20)]), ...(r.int(3) ? {} : { invert: true }), about: [{ layer: 'photo', was: [1, 0, 0, 1, 0, 0], saw: { px: canvas.src } }] };
  };
  let ord = 1;
  const put = (id, data) => documents.set(`layers/${id}`, { name: id, by: 'person', place: { in: null, ord: String(ord += 1) }, ...data });
  const tone = (id) => put(id, {
    kind: 'adjust', adjust: randomTone(r), ...(r.int(3) ? {} : { opacity: 0.6 }), ...(r.int(4) ? {} : { blend: 'multiply' }), ...(r.int(5) ? {} : { hidden: true }),
    ...(r.int(2) ? {} : { area: ring() }),
  });
  if (r.int(2)) tone('low');
  if (r.int(4)) put('logo', { kind: 'picture', px: small.canvas.src, of: [30, 20], at: spot(), size: [20 + r.int(90), 20 + r.int(60)] });
  if (r.int(3)) put('word', { kind: 'text', at: spot(), text: { t: '猫', size: 12 + r.int(50), weight: 700, color: '#d02468', align: 'left', line: 1.2 }, ...(r.int(2) ? { glow: { color: '#1040c0', blur: 6, opacity: 0.8, dx: 3, dy: 5 } } : {}) });
  tone('mid');
  if (r.int(3) === 0) tone('top');
  if (r.int(5) === 0) documents.set('layers/photo', { ...documents.get('layers/photo'), hidden: true });
  if (r.int(3) === 0) documents.set('layers/photo', { ...documents.get('layers/photo'), area: ring() });
  return { ...it, pieces: { ...it.pieces, ...small.pieces, ...files }, maskOf: ({ area }) => masks.get(area.px) };
}
/** 切成随便几块，每块都是另一份。 */
const tilesOf = (r, it, size) => cellsOf(r, it.w, it.h, size).map(([x, y, w, h]) => ({ ...crop(it, [x, y, w, h]), at: [x, y] }));

/** 照页面的办法画：料一档一档要，底图自己用缩 8 倍的合，画面一格格补。`framed`：成品的样子；不给照原图。 */
async function asPage(r, { documents, canvas, pieces, maskOf }, photo, { framed = false } = {}) {
  const to = headOf(photo.bytes).profile ?? SRGB, open_ = new Map();
  for (const layer of layersOf(documents)) if (layer.kind === 'picture') open_.set(layer.px, await open(readFileSync(pieces[layer.px])));
  const at = (n) => {
    const made = new Map(), small = n === 1 ? photo : resize(photo, Math.ceil(canvas.w / n), Math.ceil(canvas.h / n));
    return (layer) => {
      if (!made.has(layer.id)) made.set(layer.id, layer.kind === 'photo' ? tilesOf(r, small, 40 + r.int(90)) : layer.kind === 'text' ? draw(layer.text, { n, to, glow: layer.glow })
        : (() => { const one = resize(open_.get(layer.px), ...layer.size.map((v) => Math.max(1, Math.round(v / n)))); return { ...one, data: convert(one.data, SRGB, to), at: [0, 0] }; })());
      return made.get(layer.id);
    };
  };
  const bases = basesOf(documents, { pieceOf: at(8), maskOf }), one = at(1), plane = frameOf(documents), { out } = plane;
  const cells = (doc, get, w, h, end = (cell) => cell) => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (const [x, y, cw, ch] of cellsOf(r, w, h, 150)) { const cell = end(render(doc, get, x, y, cw, ch), { x, y, w: cw, h: ch }); for (let j = 0; j < ch; j++) data.set(cell.subarray(j * cw * 4, (j + 1) * cw * 4), ((y + j) * w + x) * 4); }
    return { w, h, data };
  };
  if (!framed || plane.way === 'same') { const [doc, get] = scene(documents, { pieceOf: one, maskOf, bases }); return { ...cells(doc, get, doc.w, doc.h), lacks: doc.lacks, picture: [doc, get] }; }
  if (plane.n !== 1 || out.w !== plane.w || out.h !== plane.h) return null;
  const [, , W, H] = shotAt(plane, 1, [out.w, out.h]), shot = tilesOf(r, { ...photoOn(canvas, documents.get('frame'), photo, [W, H]) }, 128);
  const [doc, get] = scene(documents, { framed: true, size: [out.w, out.h], bases, maskOf, pieceOf: (layer) => (layer.kind === 'photo' ? shot : one(layer)), sizeOf: ({ text }) => (({ at, w, h }) => ({ at, w, h }))(draw(text)) });
  const { fill } = doc.end, color = fill && fill !== 'blur' && convert(new Uint8ClampedArray([1, 3, 5].map((i) => Number.parseInt(fill.slice(i, i + 2), 16)).concat(255)), SRGB, to).slice(0, 3);
  const under = fill === 'blur' ? soft(render(doc, get, plane.shot[0], plane.shot[1], W, H), W, H) : color && [...color];
  return { ...cells(doc, get, out.w, out.h, (cell, spot) => finish(cell, spot, doc, under)), lacks: doc.lacks };
}
/** 那几层的阴影、高光拿掉以后的样子：核「真的变了」。 */
const flat = (it) => ({ ...it, documents: new Map([...it.documents].map(([path, data]) => [path, data.kind === 'adjust' ? { ...data, adjust: (({ shadows, highlights, ...rest }) => rest)(data.adjust) } : data])) });

async function sameAsPage(tasks, from, count) {
  const { seen, hit } = counter();
  for (let seed = from; seed < from + count; seed++) {
    const r = random(seed), what = KINDS[seed % KINDS.length], it = await busy(r, what), photo = await open(readFileSync(it.pieces[it.canvas.src])), why = `种子 ${seed}，${what}`;
    const plain = await asPage(random(seed), it, photo), wanted = needing(it.documents);
    assert.equal(plain.lacks, undefined, why);
    assert.equal((await tasks.out(it)).pixels, sha(plain.data), `${why}：写回`);
    hit(what);
    hit('要两层以上', wanted.length > 1);
    hit('下面有字或小图', layersOf(it.documents).findIndex(({ id }) => id === wanted.at(-1)?.id) > 1 + (it.documents.has('layers/low') ? 1 : 0));
    for (const { kind, area, hidden } of layersOf(it.documents)) if (area && !hidden) hit(`${kind === 'photo' ? '照片' : '调色'}带${area.type === 'pixels' ? '像素圈' : '点圈'}`), hit('反过来的', !!area.invert);
    hit('真的变了', wanted.length > 0 && sha((await asPage(random(seed), flat(it), photo)).data) !== sha(plain.data));
    const area = [r.int(it.canvas.w - 20), r.int(it.canvas.h - 20), 20, 20], part = crop(plain, area);
    assert.deepEqual((await tasks.look({ ...it, area, numbers: true })).numbers, numbersOf(part), `${why}：数字`);
    if (part.data.every((v, i) => i % 4 < 3 || v === 255) && !TAGGED[what]) assert.equal(sha((await look((await tasks.look({ ...it, area })).bytes)).data), sha(part.data), `${why}：一块`);
    const { size, pad, ...frame } = randomFrame(r, it.canvas, { calm: true });
    it.documents.set('frame', { ...frame, ...(pad ? { pad: pad.map((v) => v % 90) } : {}) });
    if (frameOf(it.documents).way === 'same') continue;
    const page = await asPage(r, it, photo, { framed: true });
    if (!page) continue;
    const { pixels, marks } = await tasks.out(it);
    assert.equal(pixels, sha(page.data), `${why}：裁过的 ${JSON.stringify(frame)}`);
    assert.ok(marks.every((at, i) => at > (marks[i - 1] ?? 0) && at < 1), `${why}：进度 ${marks}`);
    hit('裁过的');
    hit('歪的、拉正的', !!(frame.box?.tilt || frame.box?.quad));
    if (!TAGGED[what] && page.data.every((v, i) => i % 4 < 3 || v === 255)) assert.equal(sha((await look((await tasks.look(it)).bytes)).data), pixels, `${why}：裁过的，看一眼`);
  }
  return seen;
}
test('写回、裁过的写回、看一眼、看一块、要数字：和页面照几块拼的一个字节不差', async () => allHit(await sameAsPage(await inside(), SEED, 150), 8));

test('写坏的几份，上面这条得红', async () => {
  for (const [name, changes] of Object.entries({
    '底图的照片不是整张缩八倍': [['Math.ceil(photo.w / BASE_N), Math.ceil(photo.h / BASE_N)', 'Math.ceil(photo.w / 4), Math.ceil(photo.h / 4)']],
    '底图里的字没换色彩': [['draw(layer.text, { n: BASE_N, to, glow: layer.glow })', 'draw(layer.text, { n: BASE_N, glow: layer.glow })']],
    '底图里的小图没换色彩': [['layer.size, BASE_N, to)', 'layer.size, BASE_N, SRGB)']],
    '底图里的字没带光晕的颜色': [['draw(layer.text, { n: BASE_N, to, glow: layer.glow })', 'draw(layer.text, { n: BASE_N, to })']],
    '底图底下的圈没给蒙版': [['?? null, maskOf: await masksFor(below, pieces) }', '?? null }']],
    '合成时没给蒙版': [['made.get(layer.id), maskOf, bases,', 'made.get(layer.id), bases,']],
  })) await reddens(async () => {
    try {
      await sameAsPage(await inside(changes), SEED, 90);
    } catch (error) { // 料不对，底图就不做，写文件的不肯照没有它的写：也算红
      if (/底图没备好/.test(error.message)) assert.fail(error.message);
      throw error;
    }
  }, name);
});

test('单看一层的不要底图，也不为它多解一遍原图；几十层叠着，做完一层报一声，看得到有没有喊停', async () => {
  const r = random(SEED), it = opened(await photoFile(r, 'png', 300, 200)), tasks = await inside();
  const tone = (i) => it.documents.set(`layers/t${i}`, { kind: 'adjust', name: '调', by: 'person', place: { in: null, ord: `5${String(i).padStart(2, '0')}5` }, adjust: { ...ZERO, shadows: 40 - i } });
  it.documents.set('layers/word', { kind: 'text', name: '字', by: 'person', place: { in: null, ord: '9' }, at: [40, 90], text: { t: '猫', size: 60, weight: 700, color: '#d02468', align: 'left', line: 1.2 } });
  for (let i = 0; i < 30; i++) tone(i);
  const lone = await inside([['      photo = await load(bytes);\n', '      throw new Error("解了原图");\n']]);
  assert.ok((await lone.look({ ...it, only: 'word' })).w > 0);
  const { marks } = await tasks.out(it);
  assert.equal(marks.filter((at) => at <= 0.0009).length, 30, String(marks));
  assert.ok(marks.every((at, i) => at > (marks[i - 1] ?? 0)), String(marks));
});

test('真起进程的：页面照接口要缩八倍的料做底图，和写进文件的一个字节不差', async (t) => {
  const dir = await tempDir(), { host } = mockCoda({ state: dir }), store = shelfAt(join(dir, 'made')), desk = deskFor(host);
  t.after(() => desk.close());
  const r = random(SEED + 9), it = opened(await photoFile(r, 'png', 1300, 700)), { documents, canvas } = it, source = async (key) => it.pieces[key];
  documents.set('layers/word', { kind: 'text', name: '字', by: 'person', place: { in: null, ord: '2' }, at: [300, 400], text: { t: '周末', size: 200, weight: 700, color: '#d02468', align: 'left', line: 1.2 }, glow: { color: '#1040c0', blur: 12, opacity: 0.8, dx: 3, dy: 5 } });
  documents.set('layers/t', { kind: 'adjust', name: '调', by: 'person', place: { in: null, ord: '3' }, adjust: { ...ZERO, shadows: 70, highlights: -40, vibrance: 20, greens: { hue: 10, saturation: 30, lightness: 0 } } });
  const read = (key) => readFile(join(dir, 'made', key)), word = documents.get('layers/word');
  const at = async (n) => {
    const ask = { canvas, source, store, n }, tiles = [[0, 0], [1, 0], [0, 1]].filter(([x, y]) => x * 1024 < canvas.w / n && y * 1024 < canvas.h / n);
    const photo = await Promise.all((await desk.tiles({ ...ask, tiles })).tiles.map(async ({ tile, key, w, h }) => ({ w, h, at: [tile[0] * 1024, tile[1] * 1024], data: (await look(await read(key))).data })));
    const text = await desk.text({ ...ask, text: word.text, glow: word.glow }), made = { photo, word: { ...text, data: new Uint8ClampedArray(inflateSync(await read(text.key))) } };
    return ({ id }) => made[id];
  };
  const bases = basesOf(documents, { pieceOf: await at(8) }), [doc, get] = scene(documents, { pieceOf: await at(1), bases }), page = render(doc, get, 0, 0, canvas.w, canvas.h);
  const made = await desk.out({ documents, to: join(dir, 'out.part'), source });
  assert.equal(made.pixels, sha(page));
  const [bare, had] = scene(flat({ documents }).documents, { pieceOf: await at(1) });
  assert.notEqual(made.pixels, sha(render(bare, had, 0, 0, canvas.w, canvas.h)));
});
