// 点选的真进程（pick-child.mjs）和给它缩图的算图进程。模型太大不放仓库：最后一条要真模型，
// 设了 CODA_PICK_MODELS（放着那三份文件的目录，文件名是各自的 sha256）才跑，别的用几个字节的假文件，走不到算的那一步。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFile, readdir, truncate, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { deskFor } from '../plugin/lib/image/desk.mjs';
import { parse } from '../plugin/lib/image/head.mjs';
import { unpackSmall } from '../plugin/lib/image/pick.mjs';
import { make } from '../plugin/lib/image/png.mjs';
import { shelfAt } from '../plugin/lib/matter.mjs';
import { exifOf, withParts } from './support/image-files.mjs';
import { mockCoda, PLUGIN, tempDir } from './support/mock-coda.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** 一张 `w`×`h` 的 PNG，`color(x, y)` → [红, 绿, 蓝]。 */
function photoOf(w, h, color) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...color(x, y), 255], (y * w + x) * 4);
  return make({ w, h, data });
}

async function world(t, photo, paths) {
  const dir = await tempDir(), { host, spawned } = mockCoda({ state: dir }), store = shelfAt(join(dir, 'made')), verified = [];
  const desk = deskFor(host, { models: { paths: async () => paths, verify: async (name) => verified.push(name) } });
  t.after(() => desk.close());
  const src = sha(photo), canvas = parse(photo).documents.get('canvas'), source = async (key) => join(dir, key);
  await writeFile(join(dir, src), photo);
  const pick = (points, more) => desk.pick({ canvas, source, store, points, ...more });
  /** 这一格里现在有什么：缩图按头认（宽高对得上的那一份）。 */
  const made = async () => Promise.all((await readdir(store.dir)).map(async (name) => ({ name, bytes: await readFile(store.path(name)) })));
  return { dir, desk, store, canvas, source, pick, made, verified, spawned };
}
/** 几个字节的假模型，文件名照内容起。`broken`：这一份的内容换掉一个字节。 */
async function fakeModels(broken) {
  const dir = await tempDir(), paths = {};
  for (const name of ['encoder', 'decoder', 'runtime']) {
    const bytes = Buffer.from(`假的 ${name}`);
    paths[name] = join(dir, sha(bytes));
    if (name === broken) bytes[0] ^= 1;
    await writeFile(paths[name], bytes);
  }
  return paths;
}

const HALVES = photoOf(60, 40, (x) => (x < 30 ? [255, 0, 0] : [0, 0, 255]));
const smallIn = (files, size) => files.map(({ name, bytes }) => ({ name, small: unpackSmall(bytes, size) })).find((one) => one.small);

test('模型文件换过一个字节：说下载坏了、叫那边核一遍，蒙版和看图结果一样不留', async (t) => {
  for (const broken of ['runtime', 'encoder']) {
    const w = await world(t, HALVES, await fakeModels(broken));
    await assert.rejects(w.pick({ on: [[10, 10]], not: [] }), { code: 'need_model', message: /坏了/ });
    assert.deepEqual(w.verified, ['pick']);
    const files = await w.made();
    assert.equal(files.length, 1, `${broken}：只剩缩图`);
    assert.ok(smallIn(files, [60, 40]));
  }
});

test('缩图残了：进程认得出，删掉；不当成模型坏了', async (t) => {
  const w = await world(t, HALVES, await fakeModels('encoder'));
  await assert.rejects(w.pick({ on: [[10, 10]], not: [] }), { code: 'need_model' });
  const { name } = smallIn(await w.made(), [60, 40]);
  await truncate(w.store.path(name), 100);
  await assert.rejects(w.pick({ on: [[10, 10]], not: [] }), { code: 'unavailable', message: /缩图坏了/ });
  assert.deepEqual(w.verified, ['pick']);
  assert.deepEqual(await w.made(), []);
});

test('缩图：长边 1024，颜色在原处；打开时切块顺手做的和点的时候现做的，一个字节不差', async (t) => {
  const paths = await fakeModels('encoder');
  const later = await world(t, HALVES, paths), first = await world(t, HALVES, paths);
  await assert.rejects(later.pick({ on: [[10, 10]], not: [] }), { code: 'need_model' });
  await first.desk.tiles({ canvas: first.canvas, source: first.source, store: first.store, n: 1, tiles: [[0, 0]] });
  const a = smallIn(await later.made(), [60, 40]), b = smallIn(await first.made(), [60, 40]);
  assert.equal(a.name, b.name);
  assert.deepEqual([a.small.w, a.small.h], [1024, 683]);
  assert.ok(a.small.data.equals(b.small.data));
  const at = (x, y) => [...a.small.data.subarray((y * a.small.w + x) * 4, (y * a.small.w + x) * 4 + 3)];
  assert.deepEqual([at(20, 20), at(1000, 660)], [[255, 0, 0], [0, 0, 255]]);
});

test('手机拍的带方向的 JPEG：缩图照转正以后的样子，和画布一样大', async (t) => {
  const { createCanvas } = createRequire(join(PLUGIN, 'x.js'))('@napi-rs/canvas');
  // 存着的是横的 60×40、左半红；方向 6 是看的时候顺转 90 度：画布 40×60，上半红。
  const stored = createCanvas(60, 40), g = stored.getContext('2d');
  g.fillStyle = '#0000ff'; g.fillRect(0, 0, 60, 40);
  g.fillStyle = '#ff0000'; g.fillRect(0, 0, 30, 40);
  const photo = withParts(stored.toBuffer('image/jpeg', 100), [[0xe1, exifOf({ turn: 6 })]]);
  const w = await world(t, photo, await fakeModels('encoder'));
  assert.deepEqual([w.canvas.w, w.canvas.h], [40, 60]);
  await assert.rejects(w.pick({ on: [[10, 10]], not: [] }), { code: 'need_model' });
  const { small } = smallIn(await w.made(), [40, 60]);
  assert.deepEqual([small.w, small.h], [683, 1024]);
  const at = (x, y) => [...small.data.subarray((y * small.w + x) * 4, (y * small.w + x) * 4 + 3)];
  for (const [x, y, colour] of [[20, 20, [255, 0, 0]], [660, 20, [255, 0, 0]], [20, 1000, [0, 0, 255]], [660, 1000, [0, 0, 255]]]) {
    assert.ok(at(x, y).every((v, i) => Math.abs(v - colour[i]) <= 4), `(${x}, ${y}) ${at(x, y)}`);
  }
});

const REAL = process.env.CODA_PICK_MODELS;
test('真模型：灰底上一个红圆，点圆里圈出的就是那个圆；不要的那一处、框，都真的改了结果', { skip: !REAL && '没设 CODA_PICK_MODELS', timeout: 180_000 }, async (t) => {
  const [W, H, cx, cy, r] = [1600, 1200, 600, 500, 260];
  const photo = photoOf(W, H, (x, y) => (Math.hypot(x - cx, y - cy) <= r ? [210, 40, 30] : [140, 140, 140]));
  const at = (name) => join(REAL, name);
  const w = await world(t, photo, {
    encoder: at('580f5fb648ea1062c0aabc26217aed56921985f03f0cbbd852bba81d760cc749'),
    decoder: at('8976b90a87ba50a6a72217a5ff994f7d25ce16f2229fcc1ed259e1294c622ffe'),
    runtime: at('4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d'),
  });
  assert.deepEqual(await w.pick(null), {});
  const disc = await w.pick({ on: [[cx, cy]], not: [] });
  const { box, share, of } = disc.found;
  for (const [i, v] of [cx - r, cy - r, 2 * r, 2 * r].entries()) assert.ok(Math.abs(box[i] - v) <= 14, `框 ${box}`);
  assert.ok(Math.abs(share - (Math.PI * r * r) / (W * H)) < 0.006, `占 ${share}`);
  assert.deepEqual(of, [box[2], box[3]]);
  assert.equal((await readFile(w.store.path(disc.key))).subarray(1, 4).toString(), 'PNG');
  const ground = await w.pick({ on: [[1400, 1000]], not: [] });
  assert.ok(ground.found.share > 0.8, `底 ${ground.found.share}`);
  const boxed = await w.pick({ on: [], not: [], box: [cx - r - 10, cy - r - 10, 2 * r + 20, 2 * r + 20] });
  assert.ok(Math.abs(boxed.found.share - share) < 0.006, `框出来的占 ${boxed.found.share}`);
  const without = await w.pick({ on: [[1400, 1000]], not: [[cx, cy]] });
  assert.notEqual(without.key, disc.key);
  assert.ok(without.found.share > 0.8, `不要圆 ${without.found.share}`);
  const { found: sizes } = await w.pick({ on: [[cx, cy]], not: [] }, { every: true });
  assert.ok(sizes.length >= 1 && sizes.length <= 3, `${sizes.length} 张`);
  assert.deepEqual((({ key, ...one }) => one)(sizes[0]), disc.found, '头一张就是不带 every 的那张');
  const masks = await Promise.all([disc.key, ...sizes.map(({ key }) => key)].map((key) => readFile(w.store.path(key))));
  assert.ok(masks[0].equals(masks[1]));
  assert.equal(new Set(masks.slice(1).map(sha)).size, sizes.length);
});
