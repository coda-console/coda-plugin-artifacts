// 圈的一块按像素存时的算式（plugin/lib/image/area.mjs）：格子怎么定、画布上一块的蒙版怎么从格子里取。
import assert from 'node:assert/strict';
import test from 'node:test';
import * as area from '../plugin/lib/image/area.mjs';
import { BLOCK, blur, boundsOf } from '../plugin/lib/image/core.mjs';
import { LIMITS } from '../plugin/lib/image/doc.mjs';
import { followed, offsetOnPlane, planeOf, visibleOf } from '../plugin/lib/image/frame.mjs';
import { randomFrame } from './support/frame-rounds.mjs';
import { another, reddens } from './support/image-world.mjs';
import { random } from './support/random.mjs';

const FROM = 1_056_001, seeds = (count) => Array.from({ length: count }, (_, i) => FROM + i);

/* ---- 格子 ---- */

test('一格多大只看照片多大：长边最多 4096 格', () => {
  for (const [w, h, cell] of [[1, 1, 1], [4096, 3000, 1], [4097, 10, 2], [10, 8192, 2], [8193, 8193, 3], [12000, 9000, 3], [1_000_000, 1, 245]]) assert.equal(area.cellOf(w, h), cell, `${w} × ${h}`);
});

test('地界往外凑成整格，差在小数末位的不多凑；一边最多 4896 格，以圈的正中为准两头收，不出地界', () => {
  assert.deepEqual(area.roomOf([[0, 0], [4000.0000001, 0], [4000, 2999.5], [-0.0000001, 3000]], 1), [0, 0, 4000, 3000]);
  assert.ok(area.roomOf([[-0.0000001, 0], [10, 10]], 1).every((v) => !Object.is(v, -0)));
  assert.deepEqual(area.roomOf([[-10, 5], [23, 31]], 3), [-4, 1, 8, 11]);
  const wide = [[0, 0], [20_000, 0], [20_000, 50], [0, 50]];
  assert.deepEqual(area.roomOf(wide, 1), [7552, 0, 12_448, 50]);
  assert.deepEqual(area.roomOf(wide, 1, [100, 0]), [0, 0, 4896, 50]);
  assert.deepEqual(area.roomOf(wide, 1, [19_999, 0]), [15_104, 0, 20_000, 50]);
  assert.deepEqual(area.roomOf(wide, 1, [9000.4, 0]), [6552, 0, 11_448, 50]);
});

test('地界连上原来占着的；存的框四边留两格空，碰到地界的不留', () => {
  assert.deepEqual(area.roomWith([0, 0, 10, 10], null), [0, 0, 10, 10]);
  assert.deepEqual(area.roomWith([0, 0, 10, 10], [-5, 3, 4, 20]), [-5, 0, 10, 20]);
  assert.deepEqual(area.boxIn([0, 0, 100, 100], [1, 40, 60, 99]), [0, 38, 62, 100]);
});

function capped({ roomWith }) {
  const most = LIMITS.cells, room = [100, 0, 4100, 3000]; // 横着还剩 896 格，竖着 1896
  assert.deepEqual(roomWith(room, [90, -3, 4107, 40]), [90, -3, 4107, 3000], '伸出去一点点的一格不少');
  assert.deepEqual(roomWith(room, [-796, 0, 200, 10]), [-796, 0, 4100, 3000], '正好到头');
  assert.deepEqual(roomWith(room, [-200_000, 0, 200, 10]), [-796, 0, 4100, 3000], '一头很远：份额都给它');
  assert.deepEqual(roomWith(room, [200, 0, 200_000, 10]), [100, 0, 4996, 3000]);
  assert.deepEqual(roomWith(room, [-200_000, 0, 200_000, 10]), [-348, 0, 4548, 3000], '两头都远：对半分');
  assert.deepEqual(roomWith(room, [90, 0, 200_000, 10]), [90, 0, 4986, 3000], '一头用不完的给另一头');
  assert.deepEqual(roomWith(room, [-200_000, 0, 4110, 10]), [-786, 0, 4110, 3000]);
  for (let seed = 1_059_001; seed < 1_059_301; seed++) {
    const r = random(seed), far = () => r.pick([r.int(40), r.int(3000), r.int(200_000)]), left = r.int(9000) - 3000, top = r.int(9000) - 3000;
    const some = [left, top, left + 1 + r.int(most), top + 1 + r.int(most)], x = some[0] + r.pick([-1, 1]) * far(), y = some[1] + r.pick([-1, 1]) * far(), box = [x, y, x + 1 + far(), y + 1 + far()];
    const made = roomWith(some, box), why = `种子 ${seed} ${some} ${box}`;
    assert.deepEqual(made, roomWith([...some], [...box]), why);
    for (const i of [0, 1]) {
      const [low, high] = [Math.min(some[i], box[i]), Math.max(some[i + 2], box[i + 2])];
      assert.ok(Number.isInteger(made[i]) && Number.isInteger(made[i + 2]) && made[i] >= low && made[i + 2] <= high, why);
      assert.ok(made[i] <= some[i] && made[i + 2] >= some[i + 2], `${why}：地界没整个留着`);
      assert.equal(made[i + 2] - made[i], Math.min(most, high - low), `${why}：份额没用完，或超了`);
    }
  }
}
test('框远在画外的，并起来不超过上限：地界整个留着，剩下的两头分', async () => {
  capped(area);
  for (const [name, change] of [['不收', ['before + after <= spare ? before', 'true ? before']], ['不让给另一头', ['Math.max(Math.floor(spare / 2), spare - after)', 'Math.floor(spare / 2)']]]) await reddens(async () => capped(await another('area.mjs', [change])), name);
});

test('贴着边的往外推两格：里外一格以内的推，哪个方向绕都一样；角上两边都推；别处不动', () => {
  const shown = [[0, 0], [100, 0], [100, 60], [0, 60]];
  for (const ring of [shown, shown.toReversed()]) {
    assert.deepEqual(area.pushedOut([50, 1.5], ring, 2), [50, -2.5]);
    assert.deepEqual(area.pushedOut([99, 59], ring, 2), [103, 63]);
    assert.deepEqual(area.pushedOut([-1, 30], ring, 2), [-5, 30]);
    for (const still of [[50, 30], [50, 2], [-2, 30]]) assert.deepEqual(area.pushedOut(still, ring, 2), still);
  }
});

/* ---- 取样 ---- */

/** 一张随机的蒙版：几块实心的、一块渐变的、四边有的碰着有的不碰。 */
function maskOf(r, w, h) {
  const data = new Uint8Array(w * h);
  for (let i = 0; i < 4; i++) {
    const [x0, y0, x1, y1] = [r.int(w), r.int(h), r.int(w + 1), r.int(h + 1)], value = r.pick([255, 255, 128, 0, null]);
    for (let y = Math.min(y0, y1); y < Math.max(y0, y1); y++) for (let x = Math.min(x0, x1); x < Math.max(x0, x1); x++) data[y * w + x] = value ?? (x * 7 + y * 3) & 255;
  }
  return { w, h, data };
}
/** 一个随机的摆法：照片、裁法、跟着谁、画布多大、格子多大。回 pixelSource 要的，和「画布上一点 → 第几格」的笨办法。 */
function laid(r) {
  const canvas = { v: 1, w: 60 + r.int(500), h: 60 + r.int(400), kind: 'png' }, frame = r.int(4) ? randomFrame(r, canvas, { calm: true }) : undefined;
  const ridden = r.int(3) === 0, at = [r.int(canvas.w), r.int(canvas.h)], size = [10 + r.int(100), 10 + r.int(100)], pic = { kind: 'picture', name: '图', px: 'p', of: [50, 40], at, size };
  const layer = { kind: 'adjust', area: { type: 'polygon', points: [], about: ridden ? [{ layer: 'pic', was: [r.pick([1, 2]), 0, 0, 1.5, r.int(200), r.int(200)], saw: { px: 'p' } }] : [{ layer: 'photo', was: [1, 0, 0, 1, 0, 0], saw: { px: 's' } }] } };
  const documents = new Map([['canvas', canvas], ['layers/photo', { kind: 'photo', px: 's' }], ['layers/pic', pic], ['layers/spot', layer], ...(frame ? [['frame', frame]] : [])]);
  const plane = planeOf(canvas, frame), by = followed(documents, plane, layer, () => [...at, ...size]);
  const cell = 1 + r.int(4), of = [3 + r.int(120), 3 + r.int(100)], box = [(r.int(80) - 30) * cell, (r.int(60) - 20) * cell, of[0] * cell, of[1] * cell];
  const n = r.pick([1, 1, 2, 3.7, Math.max(1, Math.max(plane.w, plane.h) / 200)]), [w, h] = [Math.min(700, Math.ceil(plane.w / n)), Math.min(700, Math.ceil(plane.h / n))], [across, down] = [plane.w / w, plane.h / h];
  const [x, y, bw, bh] = box, ring = by.ring([[x, y], [x + bw, y], [x + bw, y + bh], [x, y + bh]])?.points.map(([u, v]) => [u / across, v / down]);
  const map = (code) => code.gridMap({ ...(by.rider ? { by: offsetOnPlane(plane, [...at, ...size]) } : { back: plane.back }), across, down, aim: by.map, box, of });
  return { of, ring, map, w, h, rider: by.rider, bent: !!frame?.box?.quad, slow: (X, Y) => { const p = by.from([(X + 0.5) * across, (Y + 0.5) * down]); return p && [(p[0] - x) / cell, (p[1] - y) / cell]; } };
}

function agrees(code, count) {
  const met = { 跟着一层: 0, 拉正的: 0, 缩过的: 0, 有东西: 0, 反过来: 0, 羽化: 0 };
  for (const seed of seeds(count)) {
    const r = random(seed), it = laid(r), mask = maskOf(r, ...it.of), why = `种子 ${seed}`;
    if (!it.ring) continue;
    const src = code.pixelSource(code.mipsOf(mask), it.map(code), it.ring), feather = r.pick([0, 0, r.int(30)]) / r.pick([1, 3]), invert = r.int(2) === 1;
    const whole = code.pixels(src, 0, false, it.w, it.h), at = (x, y) => (x >= whole.at[0] && y >= whole.at[1] && x < whole.at[0] + whole.w && y < whole.at[1] + whole.h ? whole.px[(y - whole.at[1]) * whole.w + x - whole.at[0]] : 0);
    // 一点一点照 frame.mjs 的去和回另算：哪一格、格子之间照远近掺。
    if (src.level === 0) for (let k = 0; k < 60; k++) {
      const [X, Y] = [r.int(it.w), r.int(it.h)], p = it.slow(X, Y);
      const near = p && [0, 1].some((i) => Math.abs(p[i]) < 1e-3 || Math.abs(p[i] - it.of[i]) < 1e-3);
      if (near) continue; // 正压在框边上的，算里算外只看小数末位
      let want = 0;
      if (p && p[0] > 0 && p[1] > 0 && p[0] < it.of[0] && p[1] < it.of[1]) {
        const c = p.map((v, i) => Math.min(it.of[i] - 1, Math.max(0, v - 0.5))), [x, y] = c.map(Math.floor), [fx, fy] = [c[0] - x, c[1] - y], get = (x, y) => mask.data[Math.min(it.of[1] - 1, y) * it.of[0] + Math.min(it.of[0] - 1, x)];
        want = (get(x, y) * (1 - fx) + get(x + 1, y) * fx) * (1 - fy) + (get(x, y + 1) * (1 - fx) + get(x + 1, y + 1) * fx) * fy;
      }
      assert.ok(Math.abs(at(X, Y) - want) <= 2.6, `${why} (${X}, ${Y})：${at(X, Y)}，另算的 ${want}`);
      if (want > 0) met.有东西++;
    }
    // 整张的，和切成块拼的一样；羽化是取完样再模糊；反过来就是 255 减它，占整张画布。
    const all = code.pixels(src, feather, invert, it.w, it.h), bounds = code.pixelBounds(src, feather, invert, it.w, it.h);
    assert.deepEqual([all.at, all.w, all.h], bounds.w && bounds.h ? [bounds.at, bounds.w, bounds.h] : [all.at, 0, 0], why);
    if (invert) assert.deepEqual([all.at, all.w, all.h], [[0, 0], it.w, it.h], `${why}：反过来的占整张画布`);
    const side = 40 + r.int(120), got = new Uint8Array(all.w * all.h);
    for (let y = 0; y < it.h; y += side) for (let x = 0; x < it.w; x += side) {
      const part = code.pixels(src, feather, invert, it.w, it.h, [x, y, Math.min(it.w, x + side), Math.min(it.h, y + side)]);
      for (let v = 0; v < part.h; v++) got.set(part.px.subarray(v * part.w, (v + 1) * part.w), (part.at[1] + v - all.at[1]) * all.w + part.at[0] - all.at[0]);
    }
    assert.ok(Buffer.from(got).equals(Buffer.from(all.px)), `${why}：切成 ${side} 的块拼起来不一样`);
    const { at: [bx, by], w: bw, h: bh } = boundsOf(it.ring, feather, it.w, it.h), hard = new Uint8Array(bw * bh);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) hard[y * bw + x] = at(bx + x, by + y);
    const soft = blur(hard, bw, bh, Math.round(feather)), want = Uint8Array.from({ length: all.w * all.h }, (_, i) => {
      const [x, y] = [all.at[0] + (i % all.w) - bx, all.at[1] + Math.floor(i / all.w) - by], v = x >= 0 && y >= 0 && x < bw && y < bh ? soft[y * bw + x] : 0;
      return invert ? 255 - v : v;
    });
    assert.ok(Buffer.from(want).equals(Buffer.from(all.px)), `${why}：羽化 ${feather}，反过来 ${invert}`);
    for (const [name, on] of Object.entries({ 跟着一层: it.rider !== null, 拉正的: it.bent, 缩过的: src.level > 0, 反过来: invert, 羽化: Math.round(feather) > 0 })) if (on) met[name]++;
  }
  return met;
}

test('取样：和照几何一点一点另算的一样；一块块取、整张取一个字节不差；先取样再羽化，最后反过来', (t) => {
  const met = agrees(area, 260);
  t.diagnostic(JSON.stringify(met));
  assert.deepEqual(Object.entries(met).filter(([, many]) => many < 15), [], JSON.stringify(met));
});

test('一格就是画布一格的：原样照抄，一个字节不变；缩一半的是四格的平均，单数的那一边照抄最后一格', () => {
  const r = random(FROM), mask = maskOf(r, 37, 23), box = [5, 9, 37, 23], ring = [[5, 9], [42, 9], [42, 32], [5, 32]];
  const src = area.pixelSource(area.mipsOf(mask), area.gridMap({ box, of: [37, 23] }), ring), { at, w, h, px } = area.pixels(src, 0, false, 60, 50);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [u, v] = [at[0] + x - 5, at[1] + y - 9];
    assert.equal(px[y * w + x], u >= 0 && v >= 0 && u < 37 && v < 23 ? mask.data[v * 37 + u] : 0);
  }
  const half = area.mipsOf({ w: 3, h: 1, data: Uint8Array.of(10, 21, 40) }).level(1);
  assert.deepEqual([half.w, half.h, [...half.data]], [2, 1, [16, 40]]);
});

test('露着的照片换回格子：没歪的裁剪，照片边上的格子都在地界里', () => {
  for (const seed of seeds(200)) {
    const r = random(seed), canvas = { w: 60 + r.int(9000), h: 60 + r.int(9000) }, plane = planeOf(canvas, randomFrame(r, canvas, { calm: true })), cell = area.cellOf(canvas.w, canvas.h);
    const documents = new Map([['canvas', canvas], ['layers/photo', { px: 's' }]]), layer = { area: { points: [], about: [{ layer: 'photo', was: [1, 0, 0, 1, 0, 0], saw: { px: 's' } }] } };
    const shown = visibleOf(canvas, plane).map(followed(documents, plane, layer, () => null).from), room = area.roomOf(shown, cell);
    for (const [x, y] of shown) assert.ok(x / cell >= room[0] - 1e-5 && y / cell >= room[1] - 1e-5 && x / cell <= room[2] + 1e-5 && y / cell <= room[3] + 1e-5, `种子 ${seed}`);
    assert.ok(room[2] - room[0] <= Math.ceil(canvas.w / cell) && room[3] - room[1] <= Math.ceil(canvas.h / cell), `种子 ${seed}：露着的总在照片里`);
  }
});

test('故意写坏的几份，取样那条都得红', async () => {
  assert.equal(BLOCK, 1024);
  for (const [name, changes] of Object.entries({
    取样没照格子的正中: [['let cx = px * s - 0.5, cy', 'let cx = px * s, cy']],
    按块取的从这一块自己起算: [['const u = x0 + x + 0.5;', 'const u = x + 0.5 + (x0 & 1);']],
    羽化没多算一圈: [['Math.max(x0, cx0 - more)', 'Math.max(x0, cx0 - (more >> 2))']],
    反过来的只反框里: [['invert ? { at: [0, 0], w, h } : boundsOf', 'false ? { at: [0, 0], w, h } : boundsOf']],
    没照圈的那一刻换回去: [['if (aim) m =', 'if (false) m =']],
    跟着一层的也照照片: [['by ? [1, 0, -by[0], 0, 1, -by[1], 0, 0, 1] : back', 'back']],
    横竖用同一个比例: [['[across, 0, 0, 0, down, 0, 0, 0, 1]', '[across, 0, 0, 0, across * 1.02, 0, 0, 0, 1]']],
  })) await reddens(async () => agrees(await another('area.mjs', changes), 80), name);
});
