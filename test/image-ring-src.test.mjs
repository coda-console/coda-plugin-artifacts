// 圈能当一张图交进来、读出去：助手写 `area: { src, box? }`，`read` 带 `ids` 给回 `file` 和 `ring`。经真的缓冲层、工具、算图进程走。
// 单算的那两步（取哪个数、怎么铺到格子上）在 image/pick.mjs。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { fileDir } from '../plugin/lib/files.mjs';
import { ARTIFACT_KIND } from '../plugin/lib/tools.mjs';
import { boxIn } from '../plugin/lib/image/area.mjs';
import { polygon } from '../plugin/lib/image/core.mjs';
import { FAINT, maskIn, ringFrom, ringOver } from '../plugin/lib/image/pick.mjs';
import { greyOf, greyPng } from '../plugin/lib/image/png.mjs';
import { imageEnv } from './support/image-env.mjs';
import { look, pngOf } from './support/image-files.mjs';
import { tempDir } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const set = (path, data) => ({ op: 'set', path, data });
const invert = (area, more) => ({ kind: 'adjust', name: '圈', adjust: { type: 'invert' }, area, ...more });

// ---- 样本：画出来的图 ----
const image = (w, h, type, at) => {
  const samples = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) samples.push(...[at(x, y)].flat());
  return pngOf({ w, h, bits: 8, type, samples }, random(1));
};
const photoOf = (w = 60, h = 40, seed = 3) => {
  const r = random(seed);
  return image(w, h, 6, () => [r.int(256), r.int(256), r.int(256), 255]);
};
/** 软边椭圆，说的是照片上的点：交界约一个点宽。 */
const ellipse = (cx, cy, rx, ry) => (x, y) => Math.round(255 * Math.min(1, Math.max(0, (1 - Math.hypot((x - cx) / rx, (y - cy) / ry)) * Math.min(rx, ry) + 0.5)));
/** 这个形状铺成 w × h 的一张，盖着照片上的 `box`。`kind`：透明底抠图、黑白蒙版、不透明的 RGBA 黑白。 */
function cut(shape, w, h, [bx, by, bw, bh], kind = 'cut') {
  const at = (x, y) => shape(bx + ((x + 0.5) * bw) / w, by + ((y + 0.5) * bh) / h);
  if (kind === 'grey') return image(w, h, 0, at);
  if (kind === 'opaque') return image(w, h, 6, (x, y) => [at(x, y), at(x, y), at(x, y), 255]);
  const r = random(9);
  return image(w, h, 6, (x, y) => [r.int(256), r.int(256), r.int(256), at(x, y)]);
}

// ---- 落账的那一圈摊回格子上看 ----
/** 一张格子数的蒙版：`at(列, 行)` 说的是从原图左上角数起的格号。 */
function gridOf(bytes, [bx, by, bw]) {
  const { w, h, data } = greyOf(bytes), k = bw / w;
  return {
    k, w, h, data, box: [bx / k, by / k, w, h],
    at: (gx, gy) => {
      const x = gx - bx / k, y = gy - by / k;
      return x >= 0 && y >= 0 && x < w && y < h ? data[y * w + x] : 0;
    },
    /** 占了多少个原图点（按深浅算）。 */
    covers: () => data.reduce((sum, v) => sum + v, 0) / 255 * k * k,
  };
}
const ringIn = async (env, id) => {
  const { area } = (await env.documents()).get(`layers/${id}`);
  return { area, ...gridOf(await readFile(join(fileDir(env.state, env.id), 'matter', area.px)), area.box) };
};
/** 头一处不一样的格子：[列, 行, 左边的, 右边的]；一样是 null。`skip` 说哪些不算。 */
function differ(a, b, [x0, y0, x1, y1], skip = () => false) {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (a(x, y) !== b(x, y) && !skip(a(x, y), b(x, y))) return [x, y, a(x, y), b(x, y)];
  return null;
}
/** 圈上（过半的）两边互相挨得着：一边有的那一格，另一边一格以内一定有。回头一处挨不着的。 */
function apart(ring, truth, [x0, y0, x1, y1]) {
  for (const [a, b] of [[ring, truth], [truth, ring]]) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    if (a(x, y) < 128) continue;
    let found = false;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) found ||= b(x + i, y + j) >= 128;
    if (!found) return [x, y];
  }
  return null;
}
const matter = (env) => readdir(join(fileDir(env.state, env.id), 'matter')).catch(() => []);
const put = (env, name, bytes) => writeFile(join(env.checkout, name), bytes);
const open = async (t, files, options) => {
  const env = await imageEnv(t, files, options);
  await env.open();
  return env;
};
const write = (env, ...writes) => env.call('write', { writes });
const full = async (env, id) => (await env.call('read', { ids: [id] })).full.find((one) => one.id === id);
/** 改一层：带上现在这一版的 hash。 */
const update = async (env, id, patch) => {
  const { layers } = await env.call('read');
  return write(env, { op: 'update', path: `layers/${id}`, patch, ifMatch: layers.find((one) => one.id === id).hash });
};
const seen = async (env) => look(Buffer.from(await (await env.mock.openStream(ARTIFACT_KIND, 'look', { file: env.path }, 's1')).arrayBuffer()));

const W = 60, H = 40, WHOLE = [0, 0, W, H], SHAPE = ellipse(27, 19, 17, 12);

// ---- 取哪个数 ----
test('有透明的地方照透明度，一点透明都没有的照亮度', () => {
  const data = (alpha) => ({ w: 2, h: 1, data: Uint8Array.from([255, 255, 255, alpha, 10, 20, 30, 255]) });
  assert.deepEqual([...maskIn(data(7)).data], [7, 255], '有一个点透明，整张照透明度');
  assert.deepEqual([...maskIn(data(255)).data], [255, Math.round(0.299 * 10 + 0.587 * 20 + 0.114 * 30)]);
});

test('淡于 4 的不算圈上：判空、收框不看它；框里的照给的存', () => {
  const mask = (values) => ({ w: 10, h: 10, data: Uint8Array.from({ length: 100 }, (_, i) => values(i % 10, (i / 10) | 0)) });
  assert.equal(ringOver(mask(() => FAINT - 1), [0, 0, 10, 10], [10, 10]), null);
  const ring = ringOver(mask((x, y) => (x === 5 && y === 5 ? FAINT : x === 4 ? 2 : x === 0 && y === 0 ? 3 : 0)), [0, 0, 10, 10], [10, 10]);
  assert.deepEqual(ring.box, [3, 3, 5, 5], '只看够 4 的那一格，收到它周围两格');
  assert.equal(ring.data[ring.of[0] + 1], 2, '框里淡的那些原样');
});

// ---- 交进来 ----
test('和照片一样大的：透明底抠图、黑白蒙版、不透明的黑白 RGBA，一格不差', async (t) => {
  const truth = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : SHAPE(x + 0.5, y + 0.5));
  const env = await open(t, { '图.png': photoOf(), 'cut.png': cut(SHAPE, W, H, WHOLE), 'grey.png': cut(SHAPE, W, H, WHOLE, 'grey'), 'opaque.png': cut(SHAPE, W, H, WHOLE, 'opaque') });
  for (const name of ['cut', 'grey', 'opaque']) {
    const wrote = await write(env, set(`layers/${name}`, invert({ src: `${name}.png` })));
    assert.equal(wrote.written, true);
    const ring = await ringIn(env, name);
    assert.equal(ring.k, 1);
    assert.equal(differ(ring.at, truth, [0, 0, W, H], (a, b) => a === 0 && b < FAINT), null, name);
    assert.deepEqual(wrote.picked[name], { box: ring.area.box, percent: Math.round((ring.covers() / (W * H)) * 1000) / 10, say: '看一眼对不对' });
    assert.deepEqual([ring.area.type, ring.area.of, ring.area.feather], ['pixels', [ring.w, ring.h], 0]);
  }
  assert.equal((await env.documents()).get('layers/cut').area.px, (await env.documents()).get('layers/grey').area.px, '同一个形状是同一块原料');
});

test('大一倍、小一半、照片长边超过 4096（一格两个点）：占比差不过半个百分点，边差不过一格', async (t) => {
  const far = ellipse(1900, 150, 900, 120);
  const env = await open(t, { '图.png': photoOf(), 'double.png': cut(SHAPE, W * 2, H * 2, WHOLE), 'half.png': cut(SHAPE, W / 2, H / 2, WHOLE) });
  const big = await open(t, { '图.png': photoOf(5000, 300), 'same.png': cut(far, 5000, 300, [0, 0, 5000, 300], 'grey'), 'half.png': cut(far, 2500, 150, [0, 0, 5000, 300], 'grey') });
  for (const [at, shape, size, k, names] of [[env, SHAPE, [W, H], 1, ['double', 'half']], [big, far, [5000, 300], 2, ['same', 'half']]]) {
    for (const name of names) {
      await write(at, set(`layers/${name}`, invert({ src: `${name}.png` })));
      const ring = await ringIn(at, name), grid = [0, 0, Math.ceil(size[0] / k), Math.ceil(size[1] / k)];
      const truth = (x, y) => (x < 0 || y < 0 || x >= grid[2] || y >= grid[3] ? 0 : shape((x + 0.5) * k, (y + 0.5) * k));
      let whole = 0;
      for (let y = 0; y < grid[3]; y++) for (let x = 0; x < grid[2]; x++) whole += (truth(x, y) / 255) * k * k;
      const why = `${size[0]} 宽，${name}`;
      assert.equal(ring.k, k, why);
      assert.ok(Math.abs(ring.covers() - whole) / (size[0] * size[1]) <= 0.005, `${why}：${ring.covers()} 和 ${whole}`);
      assert.equal(apart(ring.at, truth, grid), null, why);
    }
  }
});

test('给了 box 的盖在那一块上；不对齐格子、伸到照片外面也行', async (t) => {
  const env = await open(t, { '图.png': photoOf(), 'whole.png': image(20, 10, 0, () => 255), 'out.png': image(30, 20, 0, () => 255) });
  await write(env, set('layers/a', invert({ src: 'whole.png', box: [10, 5, 20, 10] })));
  assert.deepEqual((await ringIn(env, 'a')).area.box, [10, 5, 20, 10]);
  await write(env, set('layers/b', invert({ src: 'out.png', box: [-10, -5, 30, 20] })));
  const off = await ringIn(env, 'b');
  assert.deepEqual([off.area.box, off.at(-10, -5), off.at(19, 14), off.at(20, 0)], [[-10, -5, 30, 20], 255, 255, 0]);

  const big = await open(t, { '图.png': photoOf(5000, 300), 'odd.png': image(101, 51, 0, () => 255) });
  await write(big, set('layers/c', invert({ src: 'odd.png', box: [101, 33, 101, 51] })));
  const odd = await ringIn(big, 'c');
  assert.equal(odd.k, 2);
  // 101～202、33～84：正中落在里头的格是 50..100、16..41。
  assert.equal(differ(odd.at, (x, y) => (x >= 50 && x <= 100 && y >= 16 && y <= 41 ? 255 : 0), [40, 5, 115, 55]), null);
});

test('照片右边、下边最外一格只有一个点在照片里：盖着它的算圈上，没盖着的不算；照着格子存的一格不变', () => {
  const size = [8194, 100], white = (w, h) => ({ w, h, data: new Uint8Array(w * h).fill(255) }); // 一格三个点：2732 × 34 格，最外一列、一行都只露着一个点
  const at = ({ data, of, box }, x, y) => {
    const [i, j] = [x - box[0] / 3, y - box[1] / 3];
    return i >= 0 && j >= 0 && i < of[0] && j < of[1] ? data[j * of[0] + i] : 0;
  };
  for (const mask of [white(4097, 50), white(8194, 100), white(820, 10)]) {
    const ring = ringOver(mask, [0, 0, ...size], size);
    assert.deepEqual([ring.box, ring.share], [[0, 0, 8196, 102], 1], `${mask.w}`);
    assert.ok(ring.data.every((v) => v === 255), `${mask.w}：一格都不淡`);
  }
  // 只有最外一列是白的：最外那一格满着，挨着的那一格只沾着一点。
  const edge = { w: 4097, h: 50, data: Uint8Array.from({ length: 4097 * 50 }, (_, i) => (i % 4097 === 4096 ? 255 : 0)) }, rim = ringOver(edge, [0, 0, ...size], size);
  assert.deepEqual([at(rim, 2731, 33), at(rim, 2730, 33) < 128, at(rim, 2729, 33)], [255, true, 0]);
  // 离右边、下边还差两个点就停了的框，最外那一格露着的点它没盖着。
  const short = ringOver(white(4096, 49), [0, 0, 8192, 98], size);
  assert.deepEqual([at(short, 2730, 32), at(short, 2731, 32), at(short, 2730, 33)], [255, 0, 0]);
  // 不在照片边上的框不往外抹：正中不在框里的格子不算。
  const inside = ringOver(white(4, 4), [300, 30, 4, 4], size);
  assert.deepEqual([at(inside, 100, 10), at(inside, 101, 10), at(inside, 100, 11)], [255, 0, 0]);
  const r = random(5), own = { w: 2732, h: 34, data: Uint8Array.from({ length: 2732 * 34 }, () => r.int(256)) }, same = ringOver(own, [0, 0, 8196, 102], size);
  assert.equal(Buffer.compare(same.data, own.data), 0);
});

test('照片最外一格盖没盖着，只看露在照片里的那一截：框两头各落在哪儿都试，右边、下边一样', () => {
  const short = 102, dot = { w: 1, h: 1, data: Uint8Array.of(255) };
  // 一格三个点。露着一个点的：那一截的正中 8193.5，整格的正中 8194.5；露着两个点的：8194 和 8194.5。
  for (const [end, rows] of [[8194, [[8194, 0.25, 0], [8194, 3, 0], [8193.6, 0.5, 0], [8193.6, 5, 0], [8194, 30, 0], [8190, 3.4, 0], [8193, 1, 255], [8193.5, 0.5, 255], [8190, 3.5, 255], [8193, 3, 255], [8190, 90, 255]]],
    [8195, [[8194.1, 0.2, 0], [8194.1, 3, 0], [8190, 3.9, 0], [8193, 1, 255], [8194, 0.1, 255], [8193, 2, 255], [8190, 90, 255]]]]) {
    for (const [from, long, want] of rows) for (const down of [false, true]) {
      const turn = ([x, y]) => (down ? [y, x] : [x, y]), [x, y] = turn([from, 0]), [w, h] = turn([long, short]);
      const ring = ringOver(dot, [x, y, w, h], turn([end, short])), why = `${end}，${from} 起 ${long} 长，${down ? '下' : '右'}边`;
      // 这一圈在照片最外那一格上的数，没圈到是 0。
      const [i, j] = ring ? turn([2731, 0]).map((v, k) => v - ring.box[k] / 3) : [-1, -1], inside = ring && i >= 0 && j >= 0 && i < ring.of[0] && j < ring.of[1];
      assert.equal(inside ? ring.data[j * ring.of[0] + i] : 0, want, why);
      // 只贴在照片外面、连外面也没盖着一格正中的，等于什么都没圈上。
      if (want === 0 && from >= 8190.1 && from + long < 8197.5) assert.equal(ring, null, why);
    }
  }
});

test('框比能存的还长（很小的照片上放得很大的小图）：以照片正中为准两头收，照片上的一格不少', () => {
  const size = [60, 40], mask = { w: 100, h: 2, data: Uint8Array.from({ length: 200 }, (_, i) => (i % 100 < 50 ? 255 : 0)) };
  const ring = ringOver(mask, [-8000, 0, 16_000, 40], size), { of, box, data } = ring;
  assert.deepEqual([of[0] <= 4896, box[0] <= 0, box[0] + box[2] >= 2], [true, true, true], '白的那一半到照片左边为止');
  assert.deepEqual([data[-box[0] - 100], data[-box[0] + 1]].map((v) => v > 127), [true, false]);
  const all = ringOver({ w: 100, h: 2, data: new Uint8Array(200).fill(255) }, [-8000, 0, 16_000, 40], size);
  assert.deepEqual([all.of, all.box, all.share], [[4896, 40], [-2418, 0, 4896, 40], 1]);
});

test('比例不对、空的、不是图片、找不到、目录外面、几样混着写：整批没写，话说得清', async (t) => {
  const env = await open(t, { '图.png': photoOf(), 'tall.png': image(W, H + 2, 0, () => 255), 'fine.png': image(W, H + 1, 0, () => 255), 'clear.png': image(W, H, 6, () => [255, 255, 255, 0]),
    'black.png': image(W, H, 0, () => 0), 'faint.png': image(W, H, 0, () => FAINT - 1), 'text.png': Buffer.from('不是图片，只是写成了这个名字'), 'note.txt': Buffer.from('a') });
  await writeFile(join(env.checkout, '..', 'outside.png'), photoOf());
  const title = { kind: 'text', name: '标题', at: [4, 24], text: { t: '好', size: 20, weight: 700, color: '#ff0000', align: 'left', line: 1.2 } };
  const bad = async (area, code, message) => {
    await assert.rejects(write(env, set('layers/title', title), set('layers/a', invert(area))), (error) => {
      assert.equal(error.code, code, error.message);
      assert.match(error.message, message, error.message);
      return true;
    });
    assert.deepEqual([...(await env.documents()).keys()], ['canvas', 'layers/photo'], '整批没写');
  };
  await bad({ src: 'tall.png' }, 'invalid', /^layers\/a：tall\.png：图是 60×42，照片摆正以后是 60×40，比例对不上，不像整张。只盖着一块的，写上 box$/);
  for (const name of ['clear', 'black', 'faint']) await bad({ src: `${name}.png` }, 'invalid', new RegExp(`layers/a：${name}\\.png：这张图里没有圈得上的地方`));
  await bad({ src: 'text.png' }, 'bad_file', /layers\/a：text\.png：/);
  await bad({ src: 'nothing.png' }, 'not_found', /layers\/a：nothing\.png：/);
  await bad({ src: '../outside.png' }, 'outside_workspace', /layers\/a：\.\.\/outside\.png：/);
  await bad({ src: 'note.txt' }, 'invalid', /layers\/a：note\.txt：/);
  await bad({ src: 'fine.png', box: [0, 0, 0, 10] }, 'invalid', /box 应为/);
  await bad({ src: 'fine.png', box: [0, 0, 2_000_000, 10] }, 'invalid', /box 应为/);
  await bad({ src: 'fine.png', box: null }, 'invalid', /box 应为/);
  for (const [key, value] of [['pick', [3, 3]], ['type', 'polygon'], ['points', [[0, 0]]], ['px', 'a'.repeat(64)], ['item', 't-abcd']]) {
    await bad({ src: 'fine.png', [key]: value }, 'invalid', new RegExp(`只给一个`));
  }
  assert.equal((await write(env, set('layers/a', invert({ src: 'fine.png' })))).written, true, '差一个点的收');
});

test('太大的、16 位的先走放小图那一道', async (t) => {
  const shape = ellipse(300, 20, 200, 15);
  const deep = (() => {
    const samples = [];
    for (let y = 0; y < 40; y++) for (let x = 0; x < 600; x++) samples.push(0, 0, 0, shape(x + 0.5, y + 0.5) * 257);
    return pngOf({ w: 600, h: 40, bits: 16, type: 6, samples }, random(1));
  })();
  const env = await open(t, { '图.png': photoOf(600, 40), 'long.png': cut(shape, 9000, 600, [0, 0, 600, 40], 'grey'), 'deep.png': deep });
  for (const name of ['long', 'deep']) {
    await write(env, set(`layers/${name}`, invert({ src: `${name}.png` })));
    const ring = await ringIn(env, name);
    assert.equal(apart(ring.at, (x, y) => (x < 0 || y < 0 || x >= 600 || y >= 40 ? 0 : shape(x + 0.5, y + 0.5)), [0, 0, 600, 40]), null, name);
  }
  assert.deepEqual((await readdir(join(fileDir(env.state, env.id), 'made'))).filter((name) => name.endsWith('.part')), [], '转出来的临时收掉了');
});

test('HEIC 的蒙版先由系统转过再认', { skip: process.platform !== 'darwin' && '这台机器打不开 HEIC' }, async (t) => {
  const dir = await tempDir(), grey = cut(SHAPE, W, H, WHOLE, 'opaque');
  await writeFile(join(dir, 'in.png'), grey);
  await promisify(execFile)('/usr/bin/sips', ['-s', 'format', 'heic', '-s', 'formatOptions', '100', join(dir, 'in.png'), '--out', join(dir, 'out.heic')]);
  const env = await open(t, { '图.png': photoOf(), 'cut.heic': await readFile(join(dir, 'out.heic')) });
  await write(env, set('layers/a', invert({ src: 'cut.heic' })));
  const ring = await ringIn(env, 'a');
  assert.equal(apart(ring.at, (x, y) => SHAPE(x + 0.5, y + 0.5), [0, 0, W, H]), null);
});

test('改已有的圈：没写的 feather、invert 照原来的；原图那一层也能用', async (t) => {
  const env = await open(t, { '图.png': photoOf(), 'cut.png': cut(SHAPE, W, H, WHOLE) });
  await write(env, set('layers/a', invert({ type: 'polygon', points: [[1, 1], [9, 1], [9, 9]], feather: 20, invert: true })));
  await update(env, 'a', { area: { src: 'cut.png' } });
  const ring = (await env.documents()).get('layers/a').area;
  assert.deepEqual([ring.type, ring.feather, ring.invert, ring.points], ['pixels', 20, true, undefined]);
  await update(env, 'photo', { area: { src: 'cut.png' } });
  assert.equal((await env.documents()).get('layers/photo').area.px, ring.px);
});

test('同一个路径换了内容再交一次，收到的是新的', async (t) => {
  const env = await open(t, { '图.png': photoOf(), 'cut.png': cut(SHAPE, W, H, WHOLE) });
  await write(env, set('layers/a', invert({ src: 'cut.png' })));
  const first = (await env.documents()).get('layers/a').area;
  await put(env, 'cut.png', cut(ellipse(45, 20, 10, 8), W, H, WHOLE));
  await update(env, 'a', { area: { src: 'cut.png' } });
  const next = await ringIn(env, 'a');
  assert.notEqual(next.area.px, first.px);
  assert.equal(apart(next.at, (x, y) => ellipse(45, 20, 10, 8)(x + 0.5, y + 0.5), [0, 0, W, H]), null);
});

// ---- 读出去 ----
/** 一张放进账里的蒙版当一圈（人画的、点选认的都是这样存的）→ 落到 `id` 那一层。 */
async function stored(env, id, { data, of, box }, more) {
  const px = await env.matter.put(env.id, greyPng({ w: of[0], h: of[1], data }));
  await write(env, set(`layers/${id}`, invert({ type: 'pixels', px, box, feather: 4 }, more)));
}
/** 人画的一圈（软边）：围出来的蒙版收到两格空的，和页面存的一样。 */
function drawn(points, [x0, y0, x1, y1]) {
  const { at: [ax, ay], w, h, px } = polygon(points.map(([x, y]) => [x - x0, y - y0]), 0, x1 - x0, y1 - y0);
  let [l, t, r, b] = [w, h, 0, 0];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (px[y * w + x] >= FAINT) [l, t, r, b] = [Math.min(l, x), Math.min(t, y), Math.max(r, x + 1), Math.max(b, y + 1)];
  const [kl, kt, kr, kb] = boxIn([0, 0, x1 - x0, y1 - y0], [l + ax, t + ay, r + ax, b + ay]), of = [kr - kl, kb - kt], data = new Uint8Array(of[0] * of[1]);
  for (let y = 0; y < of[1]; y++) for (let x = 0; x < of[0]; x++) data[y * of[0] + x] = px[(y + kt - ay) * w + x + kl - ax] ?? 0;
  return { data, of, box: [x0 + kl, y0 + kt, ...of] };
}

test('read 到的 ring 复制成 png 原样写回：点选认的、人画的、伸到照片外面的、一格两个点的，像素一格不变', async (t) => {
  const scores = Float32Array.from({ length: W * H }, (_, i) => (SHAPE((i % W) + 0.5, ((i / W) | 0) + 0.5) - 128) / 20);
  const picked = ringFrom(scores, [W, H], [W, H]);
  const cases = [['picked', picked], ['drawn', drawn([[8.3, 5.5], [41, 9.2], [29.7, 31.4], [12, 22]], [0, 0, W, H])], ['outside', drawn([[-18, -6], [22, 3], [4, 27]], [-20, -10, W, H])]];
  const env = await open(t, { '图.png': photoOf() });
  for (const [name, ring] of cases) await stored(env, name, ring);
  const wide = await open(t, { '图.png': photoOf(5000, 300) });
  const small = drawn([[40, 20], [900, 50], [420, 130]], [0, 0, 2500, 150]);
  await stored(wide, 'two', { ...small, box: small.box.map((v) => v * 2) });
  for (const [at, name] of [...cases.map(([name]) => [env, name]), [wide, 'two']]) {
    const before = await ringIn(at, name), { ring } = await full(at, name);
    assert.deepEqual(ring.box, before.area.box, name);
    assert.equal(sha(await readFile(ring.src)), before.area.px);
    await put(at, 'again.png', await readFile(ring.src));
    await update(at, name, { area: { src: 'again.png', box: ring.box } });
    const after = await ringIn(at, name), [x, y, w, h] = before.box;
    assert.equal(differ(after.at, before.at, [x - 3, y - 3, x + w + 3, y + h + 3]), null, name);
    assert.deepEqual([after.area.feather, after.area.box], [4, before.area.box], name);
  }
});

test('圈着小图、跟着字的圈：挪过、放大过、单边拉长压扁过，ring.box 跟着换；写回以后画面不变', async (t) => {
  const inside = ellipse(20, 10, 9, 6), pic = [10, 5, 20, 10];
  const env = await open(t, { '图.png': photoOf(), '贴.png': photoOf(20, 10, 8), 'mask.png': cut(inside, 20, 10, pic, 'grey') });
  const same = async (id, src) => {
    const before = await seen(env);
    await put(env, 'back.png', await readFile(src.src));
    await update(env, id, { area: { src: 'back.png', box: src.box } });
    const after = await seen(env);
    let worst = 0;
    for (let i = 0; i < before.data.length; i++) worst = Math.max(worst, Math.abs(before.data[i] - after.data[i]));
    assert.ok(worst <= 2, `${id} 画面差了 ${worst}`);
  };
  // 末一种放大到比一张蒙版能存的还长。
  for (const [i, [at, size]] of [[[15, 12], [40, 20]], [[3, 20], [50, 10]], [[22, 1], [20, 33]], [[12, 6], [5, 10]], [[12, 6], [20, 3]], [[-2000, -1000], [5000, 2500]]].entries()) {
    const id = `pic${i}`, k = [size[0] / 20, size[1] / 10];
    await write(env, set(`layers/${id}`, { kind: 'picture', name: '贴', src: '贴.png', at: [10, 5], size: [20, 10] }));
    await update(env, id, { area: { src: 'mask.png', box: pic, about: [{ layer: id }] } });
    await write(env, set(`layers/over${i}`, invert({ src: 'mask.png', box: pic, about: [{ layer: id }] })));
    const [x, y, w, h] = (await ringIn(env, id)).area.box;
    await update(env, id, { at, size });
    for (const one of [id, `over${i}`]) {
      const { ring, file } = await full(env, one);
      assert.deepEqual(ring.box, [at[0] + (x - 10) * k[0], at[1] + (y - 5) * k[1], w * k[0], h * k[1]].map((v) => Math.round(v * 1e6) / 1e6), one);
      if (one === id) assert.equal(sha(await readFile(file)), (await env.documents()).get(`layers/${id}`).px, '小图给它自己那张');
      await same(one, ring);
    }
  }

  await write(env, set('layers/title', { kind: 'text', name: '字', at: [4, 30], text: { t: '好', size: 16, weight: 700, color: '#ff0000', align: 'left', line: 1.2 } }));
  await write(env, set('layers/tint', invert({ src: 'mask.png', box: pic, about: [{ layer: 'title' }] })));
  const tinted = await ringIn(env, 'tint');
  await update(env, 'title', { at: [11, 27] });
  const moved = await full(env, 'tint');
  assert.deepEqual(moved.ring.box, [tinted.area.box[0] + 7, tinted.area.box[1] - 3, tinted.area.box[2], tinted.area.box[3]]);
  assert.equal(moved.file, undefined, '调色层自己没有图');
  await same('tint', moved.ring);
  await update(env, 'title', { hidden: true });
  assert.deepEqual([(await full(env, 'tint')).ring, (await full(env, 'title')).file], [undefined, undefined], '停用的圈不给，字没有图');
});

test('裁过、叠过字、抠过的照片：file 给的还是原来那份字节；原图还没留底的也给得出', async (t) => {
  const photo = photoOf(), env = await open(t, { '图.png': photo, 'cut.png': cut(SHAPE, W, H, WHOLE) }, { clones: false });
  assert.deepEqual(await matter(env), [], '这台磁盘不能写时复制：打开时没留底');
  const first = await env.call('read', { ids: ['canvas', 'photo'] });
  for (const one of first.full) assert.equal(sha(await readFile(one.file)), sha(photo), one.path);
  await update(env, 'photo', { area: { src: 'cut.png' } });
  await write(env, set('layers/title', { kind: 'text', name: '字', at: [4, 30], text: { t: '好', size: 16, weight: 700, color: '#ff0000', align: 'left', line: 1.2 } }),
    set('frame', { box: { at: [5, 5], size: [30, 20], tilt: 0 } }));
  await env.buffer.flush(env.id);
  assert.notEqual(sha(await env.disk()), sha(photo), '文件已经是抠过的了');
  const now = await full(env, 'photo');
  assert.equal(sha(await readFile(now.file)), sha(photo));
  assert.equal(now.ring.box[2] > 0, true);
});

test('给出去的是副本：原地改坏了，原料没动，再读还是对的', async (t) => {
  const env = await open(t, { '图.png': photoOf(), 'cut.png': cut(SHAPE, W, H, WHOLE) });
  await update(env, 'photo', { area: { src: 'cut.png' } });
  const { area } = (await env.documents()).get('layers/photo'), { src } = (await env.documents()).get('canvas');
  const first = await full(env, 'photo');
  for (const path of [first.file, first.ring.src]) await writeFile(path, '改坏了');
  for (const key of [src, area.px]) assert.equal(sha(await readFile(join(fileDir(env.state, env.id), 'matter', key))), key, '原料没动');
  const next = await full(env, 'photo');
  assert.deepEqual([sha(await readFile(next.file)), sha(await readFile(next.ring.src))], [src, area.px]);
});

test('原料坏了、副本抄不出来：那一项说拿不到，内容照给', async (t) => {
  const env = await open(t, { '图.png': photoOf(), 'cut.png': cut(SHAPE, W, H, WHOLE) });
  await write(env, set('layers/a', invert({ src: 'cut.png' })));
  const { area } = (await env.documents()).get('layers/a');
  // 副本该在的地方被别的东西占着：系统报的错，不是我们自己的。
  const { ring } = await full(env, 'a');
  await rm(ring.src);
  await mkdir(join(ring.src, '占着'), { recursive: true });
  assert.equal(typeof (await full(env, 'a')).ring.error, 'string');
  await rm(ring.src, { recursive: true });
  await writeFile(join(fileDir(env.state, env.id), 'matter', area.px), '坏了');
  const got = await full(env, 'a');
  assert.deepEqual([got.data.area.px, typeof got.ring.error], [area.px, 'string']);
});
