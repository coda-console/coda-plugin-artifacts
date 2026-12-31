// 页面要哪几块原图（pieces.ts）：同一格只要一次；裁过以后整块落在照片外面的不要、也不等。模块是假的，照接口收和拒。
import assert from 'node:assert/strict';
import test from 'node:test';
import * as doc from '../plugin/lib/image/doc.mjs';
import * as geometry from '../plugin/lib/image/frame.mjs';
import * as scene from '../plugin/lib/image/scene.mjs';
import * as warp from '../plugin/lib/image/warp.mjs';
import * as core from '../plugin/lib/image/core.mjs';
import { createPieces } from '../vendor/open-artifacts/packages/image-editor/src/pieces.ts';
import { createThumbs } from '../vendor/open-artifacts/packages/image-editor/src/thumbs.ts';
import { randomQuad } from './support/frame-rounds.mjs';
import { png } from './support/image-fake.mjs';
import { random } from './support/random.mjs';

const SRC = 'a'.repeat(64);
const TILE = 1024;
// 页面解图前要问一下屏幕认不认得 P3：这里当认不得。
globalThis.document ??= { createElement: () => ({ getContext: (_, more) => (more?.colorSpace === 'display-p3' ? null : { putImageData() {} }) }) };
globalThis.ImageData ??= class { constructor(data, width, height) { Object.assign(this, { data, width, height }); } };
const turns = async (n = 20) => { for (let i = 0; i < n; i += 1) await new Promise(setImmediate); };
/** 页面解 PNG 走流，回话要过几拍：等到 `done` 为止，不按毫秒。 */
async function until(done, why) {
  for (let i = 0; i < 2000 && !done(); i += 1) await new Promise(setImmediate);
  assert.ok(done(), why);
}

/** 假模块：`refuse` 收一趟请求，回真模块会拒的话就抛；别的照要的几格回不透明的小块。`gate`：头一趟先扣住。 */
function module_({ w, h }, { gate, refuse = () => null } = {}) {
  const asked = [];
  const tile = png({ w: 4, h: 4, data: new Uint8Array(64).fill(255) });
  return {
    asked,
    layers: {
      page: 'p-one',
      code: { doc, frame: geometry, scene, warp, core },
      async made(body) {
        if (body.do !== 'tiles') return {};
        asked.push({ n: body.n, tiles: body.tiles, cut: Boolean(body.box || body.pose) });
        if (asked.length === 1) await gate;
        const no = refuse(body);
        if (no) throw Object.assign(new Error(no), { code: 'invalid' });
        if (new Set(body.tiles.map(String)).size < body.tiles.length) throw Object.assign(new Error('tiles 里同一块写了两次'), { code: 'invalid' });
        return { tiles: body.tiles.map((one) => ({ tile: one, key: 'k' })) };
      },
      bytes: async () => tile,
    },
  };
}

function piecesOn(t, fake, budget = 64e6) {
  const failed = [];
  const pieces = createPieces({ layers: fake.layers, budget, arrived() {}, failed: (why) => failed.push(why) });
  t.after(() => pieces.stop());
  return { pieces, failed };
}

test('画面要的和裁剪小图要的同一格：一趟里只写一次，画面要的排在前头；断了线再试，没有一格被拒掉', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const canvas = { src: SRC, w: 1600, h: 1200, kind: 'png', space: 'srgb' };
  let drop;
  const fake = module_(canvas, { gate: new Promise((_, reject) => { drop = reject; }) });
  const { pieces, failed } = piecesOn(t, fake);
  pieces.picture(canvas);
  pieces.want(1, [[0, 1]]); // 画面正看着左下那一格，头一趟扣着
  pieces.cropping(true); // 进了裁剪：没裁的小图也是这一档，整张都要
  drop(Object.assign(new Error('当前离线'), { code: 'unavailable' }));
  await turns();
  t.mock.timers.tick(400); // 断线等一等再试
  const all = [[0, 0], [1, 0], [0, 1], [1, 1]];
  await until(() => failed.length > 0 || all.every((one) => pieces.has(1, one)), '四格没到齐');
  assert.deepEqual(failed, [], '没有一趟被拒');
  assert.deepEqual(fake.asked.map(({ tiles }) => tiles), [[[0, 1]], [[0, 1], [0, 0], [1, 0], [1, 1]]]);
  assert.deepEqual(all.map((one) => [pieces.has(1, one), pieces.coming(1, one)]), all.map(() => [true, false]));
  assert.equal(pieces.settled(), true);
});

/** 照 `frame` 裁着的那一份切块。`plane` 是眼前的那一张（带四边的）。 */
function cropped(t, canvas, frame) {
  const fake = module_(canvas);
  const it = piecesOn(t, fake);
  it.pieces.picture(canvas, frame, geometry.planeOf(canvas, frame));
  return { ...it, fake, cuts: () => fake.asked.filter(({ cut }) => cut).map(({ n, tiles }) => [n, tiles]) };
}

test('框伸到照片左边一万点：整块在照片外的不去取、当场算到了、不算在路上；都是空的那一档什么也不问', async (t) => {
  const canvas = { src: SRC, w: 400, h: 300, kind: 'png', space: 'srgb' };
  const { pieces, failed, cuts } = cropped(t, canvas, { box: { at: [-10_000, 0], size: [12_000, 1000], tilt: 0 } });
  assert.equal(pieces.coarse(), 8);
  const state = () => [[0, 0], [1, 0]].map((one) => [pieces.has(8, one), pieces.coming(8, one)]);
  assert.deepEqual(state(), [[true, false], [false, true]], '一块还没取');
  pieces.want(8, [[0, 0], [1, 0]]);
  await until(() => pieces.settled(), '照片那一块没到');
  assert.deepEqual([cuts(), failed], [[[8, [[1, 0]]]], []]);
  assert.deepEqual(state(), [[true, false], [true, false]]);
  assert.equal(pieces.mark(8).includes('顶着'), false, '都齐了，不用小图顶着');
  pieces.want(2, [[0, 0], [1, 0]]); // 那一档的头两块全在照片外
  assert.deepEqual([pieces.settled(), cuts().length], [true, 1]);
});

test('图层前面那张小图：照片只在右下那一块里，等那一块到了才画，不拿头几块空的画好了就存着', async (t) => {
  const canvas = { src: SRC, w: 400, h: 300, kind: 'png', space: 'srgb' };
  const frame = { box: { at: [-17_000, -17_000], size: [20_000, 20_000], tilt: 0 } };
  const { pieces, fake } = cropped(t, canvas, frame);
  const n = pieces.coarse();
  assert.deepEqual([[0, 0], [1, 0], [0, 1], [1, 1]].map((one) => pieces.has(n, one)), [true, true, true, false]);
  const photo = { kind: 'photo', name: '照片', by: 'file', place: { in: null, ord: '1' }, px: SRC };
  const { of } = createThumbs(fake.layers.code, pieces, { of: () => null, coming: () => false });
  const thumb = () => of(new Map([['canvas', canvas], ['frame', frame], ['layers/photo', photo]]), { id: 'photo', ...photo });
  await until(() => pieces.color(), '颜色没到');
  assert.equal(thumb(), null);
  pieces.want(n, [[1, 1]]);
  await until(() => pieces.has(n, [1, 1]), '那一块没到');
  assert.ok(thumb());
});

/** 说是空的那几格，照后台切块的办法真取回来，每个点都得是透明的。回碰到几格。 */
function blanks(t, canvas, frame, hits, why) {
  const { pieces } = cropped(t, canvas, frame);
  const cut = { box: frame.box, pose: frame.pose };
  const plane = geometry.planeOf(canvas, cut);
  for (const n of [1, 2, 4, 8]) {
    const [W, H] = [Math.ceil(plane.w / n), Math.ceil(plane.h / n)];
    const [across, down] = [Math.ceil(W / TILE), Math.ceil(H / TILE)];
    if (across * down > 36) continue;
    const [w, h] = [Math.ceil(canvas.w / n), Math.ceil(canvas.h / n)];
    const photo = { w, h, data: new Uint8ClampedArray(w * h * 4).fill(255) };
    for (let v = 0; v < down; v += 1) for (let u = 0; u < across; u += 1) {
      const empty = pieces.has(n, [u, v]);
      assert.equal(pieces.coming(n, [u, v]), !empty, why);
      const [x, y] = [u * TILE, v * TILE];
      const { data } = warp.photoOn(canvas, cut, photo, [W, H], [x, y, Math.min(TILE, W - x), Math.min(TILE, H - y)]);
      let bare = true;
      for (let i = 3; bare && i < data.length; i += 4) bare = data[i] === 0;
      if (empty) assert.ok(bare, `${why}\n${n} 档第 ${u},${v} 块说是空的，取回来有照片`);
      hits.empty += empty;
      hits.full += !empty;
      hits.spare += bare && !empty;
    }
  }
  pieces.stop();
}

/** 随机的一份裁法：歪的、拉正的、翻过转过的、加过边的；框比照片大得多、偏出去很远的多给。 */
function farFrame(r, canvas) {
  for (;;) {
    const quad = r.int(2) ? randomQuad(r, canvas) : undefined;
    const base = quad ? geometry.flatOf(canvas, quad) : canvas;
    const size = [base.w, base.h].map((v) => Math.min(20_000, Math.max(16, Math.round(v * r.pick([1, 1.5, 3, 8])))));
    const at = [base.w, base.h].map((v, i) => Math.round(r.next() * (v + size[i]) - size[i]));
    const box = { at, size, tilt: r.int(3) ? r.pick([-45, 45, 0.3, -0.3, (r.int(901) - 450) / 10]) : 0, ...(quad ? { quad } : {}) };
    if (!geometry.enough(canvas, box)) continue;
    const pose = r.int(2) ? { turn: r.int(4), ...(r.int(2) ? { mirror: true } : {}) } : undefined;
    return { box, ...(pose ? { pose } : {}), ...(r.int(4) ? {} : { pad: [40, 0, 300, 2000] }) };
  }
}

const SEEDS = Number(process.env.TILE_SEEDS ?? 40);
const FROM = Number(process.env.TILE_FROM ?? 1);

test('说是空的那几格真取回来每个点都透明：歪着的、拉正的随机一批', (t) => {
  const hits = { empty: 0, full: 0, spare: 0 };
  for (let seed = FROM; seed < FROM + SEEDS; seed += 1) {
    const r = random(seed);
    const canvas = { src: SRC, w: 60 + r.int(1500), h: 60 + r.int(1500), kind: 'png', space: 'srgb' };
    const frame = farFrame(r, canvas);
    blanks(t, canvas, frame, hits, `种子 ${seed} ${JSON.stringify([canvas.w, canvas.h, frame])}`);
  }
  t.diagnostic(JSON.stringify(hits));
  assert.ok(hits.empty > 0 && hits.full > 0, JSON.stringify(hits));
});

test('照片只有一个尖角探进那一格的：拉正放大得厉害的也不当成空的', (t) => {
  const hits = { empty: 0, full: 0, spare: 0 };
  for (let seed = FROM; seed < FROM + SEEDS; seed += 1) {
    const r = random(seed + 7000);
    const canvas = { src: SRC, w: 60 + r.int(600), h: 60 + r.int(600), kind: 'png', space: 'srgb' };
    const quad = r.int(4) ? randomQuad(r, canvas) : undefined;
    const tilt = r.int(2) ? 0 : (r.int(901) - 450) / 10;
    const size = [6000, 6000];
    const from = { at: [-2000, -2000], size, tilt, ...(quad ? { quad } : {}) };
    const ring = geometry.outlineOf(canvas, geometry.planeOf(canvas, { box: from }));
    if (ring.length === 0) continue;
    // 挑最靠一边的那个尖角，把框挪到它正好越过一条格线一两个点。
    const [axis, side] = [r.int(2), r.pick([1, -1])];
    const tip = ring.reduce((a, b) => (b[axis] * side > a[axis] * side ? b : a));
    const line = TILE * (side > 0 ? 1 : 2);
    const shift = [0, 0];
    shift[axis] = line + side * r.pick([0.2, 0.6, 1, 2, 4]) - tip[axis];
    const rad = (tilt * Math.PI) / 180;
    const move = [-(Math.cos(rad) * shift[0] - Math.sin(rad) * shift[1]), -(Math.sin(rad) * shift[0] + Math.cos(rad) * shift[1])];
    const box = { ...from, at: from.at.map((v, i) => Math.round(v + move[i])) };
    if (!geometry.enough(canvas, box)) continue;
    blanks(t, canvas, { box }, hits, `种子 ${seed} ${JSON.stringify([canvas.w, canvas.h, box])}`);
  }
  t.diagnostic(JSON.stringify(hits));
  assert.ok(hits.empty > 0 && hits.full > 0, JSON.stringify(hits));
});
