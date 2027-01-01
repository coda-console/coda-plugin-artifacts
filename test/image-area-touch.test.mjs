// 「加一块」「减一块」点一下怎么合（image-editor/src/area-touch.ts）：摆好的各来一条，再随机和照规矩直着写的笨办法逐格比。
import assert from 'node:assert/strict';
import test from 'node:test';
import { lay, trim } from '../vendor/open-artifacts/packages/image-editor/src/area-mask.ts';
import { partOf, thinOf, touched } from '../vendor/open-artifacts/packages/image-editor/src/area-touch.ts';
import { random } from './support/random.mjs';

/* ---- 笨办法：整张、一格一格、没有一处抄近路 ---- */

/** 每一格看四周 `r` 格方块里的（图外头的不看），`worst` 从里头挑一个。 */
const round = (a, w, h, r, better) => a.map((_, i) => {
  const [x, y] = [i % w, Math.floor(i / w)];
  let v = a[i];
  for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) for (let u = Math.max(0, x - r); u <= Math.min(w - 1, x + r); u++) if (better(a[k * w + u], v)) v = a[k * w + u];
  return v;
});
const more = (a, b) => a > b, less = (a, b) => a < b;
/** 连着的一片（斜着也算），从 `at` 方圆 `near` 格里最近的一格找起。 */
function piece(on, w, h, [px, py], near) {
  let from = -1, best = Infinity;
  on.forEach((v, i) => {
    const [dx, dy] = [(i % w) - px, Math.floor(i / w) - py], far = dx * dx + dy * dy;
    if (v && Math.abs(dx) <= near && Math.abs(dy) <= near && far < best) [from, best] = [i, far];
  });
  if (from < 0) return null;
  const out = new Uint8Array(w * h), line = [from];
  out[from] = 1;
  while (line.length) {
    const i = line.pop(), x = i % w, y = (i - x) / w;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const [u, v] = [x + dx, y + dy], j = v * w + u;
      if (u >= 0 && v >= 0 && u < w && v < h && on[j] && !out[j]) line.push(j), out[j] = 1;
    }
  }
  return out;
}
/** 都是整张 `w`×`h` 的。回 { out, K, seam } 或 `null`；`seen` 数碰到了哪些情形。 */
function plain(M, S, add, [px, py], t, w, h, seen = {}) {
  const hit = (name, yes = true) => { if (yes) seen[name] = (seen[name] ?? 0) + 1; };
  const want = M.map((v, i) => (add ? Math.max(v, S[i]) : Math.min(v, 255 - S[i]))), D = want.map((v, i) => (Math.abs(v - M[i]) > 127 ? 1 : 0)), at = [Math.floor(px), Math.floor(py)];
  const thick = round(round(D, w, h, t, less), w, h, t, more), core = piece(thick, w, h, at, t + 2), straight = piece(D, w, h, at, 2);
  const K = core ? round(core, w, h, t, more).map((v, i) => v & D[i]) : straight;
  if (!K) return hit('没成'), null;
  hit('本来就细', !core);
  hit('掐断了脖子', core && straight && straight.some((v, i) => v && !K[i]));
  hit('几片只动一片', D.some((v, i) => v && !K[i]));
  hit('贴着边', K.some((v, i) => v && (i % w === 0 || i % w === w - 1 || i < w || i >= w * (h - 1))));
  const by = round(K, w, h, 2, more), V = M.map((v, i) => (K[i] || (by[i] && !D[i]) ? want[i] : v));
  const [first, then] = add ? [more, less] : [less, more], smooth = round(round(V, w, h, t, first), w, h, t, then);
  const near = round(K, w, h, 3 * t - 1, more), had = add ? round(M.map((v) => (v > 127 ? 1 : 0)), w, h, 3 * t - 1, more) : near;
  const out = V.map((v, i) => (near[i] && had[i] ? smooth[i] : v));
  hit('接缝真补了', out.some((v, i) => v !== V[i]));
  hit(`t${t}`);
  hit(add ? '加' : '减');
  return { out, K, V, may: M.map((_, i) => (by[i] || (near[i] && had[i]) ? 1 : 0)) };
}

/** 一张画好的：`#` 是满的；`(x, y) => 0～255`。 */
const grid = (w, h, of) => Uint8Array.from({ length: w * h }, (_, i) => of(i % w, Math.floor(i / w)));
const box = (l, t, r, b) => (x, y) => (x >= l && x < r && y >= t && y < b ? 255 : 0);
const or = (...all) => (x, y) => Math.max(...all.map((one) => one(x, y)));
const maskOf = (data, w, h, [x, y] = [0, 0]) => trim({ at: [x, y], w, h, data });

/** 产品的和笨办法的一格不差；回笨办法的。 */
function same(M, S, add, p, t, w, h, why, { seen, off = [0, 0] } = {}) {
  const plainly = plain(M, S, add, p, t, w, h, seen), room = [off[0], off[1], off[0] + w, off[1] + h];
  const got = touched(maskOf(M, w, h, off), maskOf(S, w, h, off), add, [p[0] + off[0], p[1] + off[1]], t, room);
  if (!plainly) return assert.ok(got === null, `${why}：该没成`), null;
  assert.ok(got, `${why}：不该没成`);
  const data = lay(got, room).data, at = data.findIndex((v, i) => v !== plainly.out[i]);
  if (at >= 0) assert.fail(`${why}：(${at % w}, ${Math.floor(at / w)}) 是 ${data[at]}，该是 ${plainly.out[at]}`);
  for (let i = 0; i < data.length; i++) if (!plainly.may[i]) assert.equal(data[i], M[i], `${why}：离那一片远的动了`);
  return plainly;
}
const count = (data, l, t, r, b, w) => { let n = 0; for (let y = t; y < b; y++) for (let x = l; x < r; x++) n += data[y * w + x] > 127; return n; };

test('多细算细照格子的长边：每 400 格一格', () => {
  assert.deepEqual([1, 400, 401, 4096, 4896].map(thinOf), [1, 1, 2, 11, 13]);
});

test('两大块中间一根脖子：细过 2t 的只动点着的那一块，宽过的一起动', () => {
  const [w, h, t] = [90, 50, 3];
  for (const [neck, both] of [[2 * t - 1, false], [2 * t + 1, true]]) for (const add of [false, true]) {
    const S = grid(w, h, or(box(5, 10, 35, 40), box(35, 20, 55, 20 + neck), box(55, 10, 85, 40))), M = add ? grid(w, h, box(0, 0, 4, 4)) : grid(w, h, () => 255);
    const { out } = same(M, S, add, [20.5, 25.5], t, w, h, `脖子 ${neck}`), far = count(out, 58, 13, 82, 37, w);
    assert.equal(far, (add === both) ? 24 * 24 : 0, `脖子 ${neck}，${add ? '加' : '减'}：远的那一块`);
    assert.equal(count(out, 8, 13, 32, 37, w), add ? 24 * 24 : 0);
  }
});

test('整条都细的照样整条动；点在两块中间那根细长脖子上，直接连着的都算', () => {
  const [w, h, t] = [90, 50, 3], M = grid(w, h, box(2, 2, 88, 48));
  const collar = same(M, grid(w, h, box(10, 20, 80, 23)), false, [40, 21], t, w, h, '项圈');
  assert.equal(collar.K.reduce((a, b) => a + b), 70 * 3);
  const necked = same(M, grid(w, h, or(box(5, 10, 25, 40), box(25, 23, 65, 26), box(65, 10, 85, 40))), false, [45, 24], t, w, h, '点在脖子上');
  assert.equal(count(necked.out, 7, 12, 23, 38, w) + count(necked.out, 67, 12, 83, 38, w), 0);
});

test('点在片的边上、差一两格没点着，找最近的那一块；离得远的没成', () => {
  const [w, h, t] = [70, 50, 2], M = grid(w, h, box(3, 3, 67, 47)), S = grid(w, h, or(box(10, 10, 25, 40), box(33, 10, 60, 40)));
  for (const p of [[24.9, 25], [26, 25], [27.5, 25]]) assert.equal(count(same(M, S, false, p, t, w, h, `点 ${p}`).out, 35, 12, 58, 38, w), 23 * 26);
  assert.ok(same(M, S, false, [29.5, 45], t, w, h, '点得远') === null);
  assert.ok(same(M, S, true, [15, 15], t, w, h, '加的已经都在里面') === null);
});

test('几片都碰着，只动点着的那一片', () => {
  const [w, h, t] = [90, 40, 2], S = grid(w, h, or(box(5, 5, 25, 35), box(32, 5, 52, 35), box(60, 5, 85, 35)));
  const { out } = same(grid(w, h, () => 255), S, false, [40, 20], t, w, h, '三片');
  assert.deepEqual([count(out, 5, 5, 25, 35, w), count(out, 32, 5, 52, 35, w), count(out, 60, 5, 85, 35, w)], [600, 0, 750]);
});

/** 手上是一大块，新的那一张和它的边错开 `gap` 格。 */
test('两张的边错开 1 格、t 格、2t 格：减完不留细边，加完不留细缝', () => {
  const [w, h, t] = [100, 60, 3];
  for (const gap of [1, t, 2 * t]) {
    // 减右边一半：新的那张上、下、右都比手上的小一圈，照直减会留一道框
    const M = grid(w, h, box(10, 10, 90, 50)), sub = same(M, grid(w, h, box(50, 10 + gap, 90 - gap, 50 - gap)), false, [70, 30], t, w, h, `减，错开 ${gap}`);
    assert.ok(count(sub.V, 56, 0, 100, 60, w) > 0, '照直减真的留了一道');
    assert.equal(count(sub.out, 56, 0, 100, 60, w), 0, `减，错开 ${gap}：还留着细边`);
    // 加右边一块：和手上的隔着一条
    const half = grid(w, h, box(10, 10, 50, 50)), add = same(half, grid(w, h, box(50 + gap, 10, 90, 50)), true, [70, 30], t, w, h, `加，错开 ${gap}`);
    assert.equal(count(add.V, 50, 10, 50 + gap, 50, w), 0, '照直加真的留了一条');
    assert.equal(count(add.out, 10, 10, 90, 50, w), 80 * 40, `加，错开 ${gap}：还留着细缝`);
  }
});

test('手上本来就细的（胡须），离那一片远的一截一格不少', () => {
  const [w, h, t] = [120, 50, 3], M = grid(w, h, or(box(10, 10, 60, 40), box(60, 24, 115, 26)));
  const { out } = same(M, grid(w, h, box(10, 10, 58, 40)), false, [30, 25], t, w, h, '胡须');
  assert.equal(count(out, 58 + 3 * t, 24, 115, 26, w), (115 - 58 - 3 * t) * 2);
});

test('新的一张整个在能圈的地方外头：没成', () => {
  const one = (l, t, r, b) => ({ at: [l, t], w: r - l, h: b - t, data: new Uint8Array((r - l) * (b - t)).fill(255) });
  assert.ok(touched(one(0, 0, 9, 9), one(50, 50, 60, 60), true, [55, 55], 1, [0, 0, 20, 20]) === null);
});

test('减挑哪一张：盖住点的那一处，又不到手上的 45%', () => {
  const one = (l, r, v = 255) => ({ at: [l, 0], w: r - l, h: 10, data: new Uint8Array((r - l) * 10).fill(v) }), now = one(0, 100);
  assert.ok(partOf(now, one(10, 54), [20, 5]));
  assert.ok(!partOf(now, one(10, 55), [20, 5]), '正好 45% 不行');
  assert.ok(!partOf(now, one(10, 54), [9.9, 5]), '没盖住');
  assert.ok(!partOf(now, one(10, 54, 127), [20, 5]), '半透的不算盖住');
  assert.ok(partOf(now, one(60, 900), [70, 5]), '伸到外头的不算重叠');
});

/* ---- 随机 ---- */

const FROM = Number(process.env.TOUCH_FROM ?? 1_080_001), SEEDS = Number(process.env.TOUCH_SEEDS ?? 360);
/** 毛边的圆、方块、细条、碎点叠起来；`near` 是另一张：在它上头错开几格，边就差一点。 */
function drawn(r, w, h, near) {
  const data = near ? near.slice() : new Uint8Array(w * h);
  if (near) {
    const [dx, dy] = [r.int(7) - 3, r.int(7) - 3];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [u, v] = [x - dx, y - dy]; data[y * w + x] = u >= 0 && v >= 0 && u < w && v < h ? near[v * w + u] : 0; }
  }
  for (let k = r.int(4) + (near ? 0 : 1); k > 0; k--) {
    const [cx, cy, a, b] = [r.next() * w, r.next() * h, 1 + r.next() * w * 0.4, 1 + r.next() * h * 0.4], kind = r.int(3), value = r.pick([255, 255, 200, 120, 0]), soft = r.pick([0.5, 2, 6]);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const far = kind === 0 ? (1 - Math.hypot((x - cx) / a, (y - cy) / b)) * Math.min(a, b) : kind === 1 ? Math.min(a - Math.abs(x - cx), b - Math.abs(y - cy)) : 1.5 - Math.abs((x - cx) * 0.6 + (y - cy) * 0.8);
      const part = Math.max(0, Math.min(1, far / soft + 0.5));
      data[y * w + x] = Math.round(data[y * w + x] * (1 - part) + value * part);
    }
  }
  return data;
}
test('随机的两张、随机的一点：和直着写的逐格一样，离得远的一个字节没变', () => {
  const seen = {};
  // 头一颗：手上的离新的那一张有 3t 格多，还要补
  for (const seed of [1_101_280, ...Array.from({ length: SEEDS }, (_, i) => FROM + i)]) {
    const r = random(seed), big = seed % 12 === 0, [w, h] = big ? [100 + r.int(60), 90 + r.int(30)] : [8 + r.int(60), 8 + r.int(40)], t = 1 + r.int(big ? 2 : 4), add = r.int(2) === 0;
    const M = drawn(r, w, h), S = drawn(r, w, h, r.int(3) ? M : null);
    // 多半点在会变的地方，偶尔乱点
    const change = [...M.keys()].filter((i) => (add ? S[i] > 127 && M[i] <= 127 : S[i] > 127 && M[i] > 127)), i = change.length && r.int(6) ? change[r.int(change.length)] : r.int(w * h);
    same(M, S, add, [(i % w) + r.next(), Math.floor(i / w) + r.next()], t, w, h, `种子 ${seed}`, { seen, off: [r.int(50) - 25, r.int(50) - 25] });
    if (big) seen['跨过几小块'] = (seen['跨过几小块'] ?? 0) + 1;
  }
  for (const [name, least] of Object.entries({ 没成: 10, 本来就细: 20, 掐断了脖子: 10, 几片只动一片: 40, 贴着边: 40, 接缝真补了: 60, 加: 60, 减: 60, 跨过几小块: 20, t1: 20, t2: 20, t3: 20, t4: 20 })) assert.ok((seen[name] ?? 0) >= Math.floor((least * SEEDS) / 360), `${name} 只碰到 ${seen[name] ?? 0} 次`);
});
