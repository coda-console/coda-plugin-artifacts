// 自动摆平（plugin/lib/image/level.mjs）：量到的数写进 `box.tilt`，照着的那条线在眼前真的平了。图都是代码画的。
import assert from 'node:assert/strict';
import test from 'node:test';
import { KIT, planeOf, tilted, toPlane } from '../plugin/lib/image/frame.mjs';
import * as real from '../plugin/lib/image/level.mjs';
import { another, reddens } from './support/image-world.mjs';
import { CANVAS, dashes, photo, posts, shore, wall } from './support/leaning.mjs';
import { random } from './support/random.mjs';

const { cells, gray, level, levelOf } = real, QUAD = [[90, 40], [800, 90], [860, 620], [40, 560]];
const POSES = [0, 1, 2, 3].flatMap((turn) => [{ turn }, { turn, mirror: true }]);
/** 照着的那条线在眼前歪几度，两头照给的先后。 */
const seenAt = (frame, [p, q], canvas = CANVAS) => { const plane = planeOf(canvas, frame), [a, b] = [toPlane(plane, p), toPlane(plane, q)]; return (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI; };
/** 量一次、框照几何换过去写进去：和真歪的度数差不多，那条线从左到右是平的。 */
function flattens({ levelOf }, shot, lean, frame, canvas = CANVAS) {
  const got = levelOf(shot, canvas, frame), say = `歪 ${lean}，${JSON.stringify(frame)} → ${JSON.stringify(got)}`;
  assert.ok(got && Math.abs(got.tilt - lean) <= 0.4, say);
  assert.equal(got.tilt, Math.round(got.tilt * 10) / 10);
  assert.notEqual(got.along, 'vertical', say);
  assert.ok(got.along.flat().every(Number.isInteger) && got.along.every(([x, y]) => x >= 0 && y >= 0 && x <= canvas.w && y <= canvas.h), say);
  const off = seenAt({ ...frame, box: tilted(canvas, frame, got.tilt) }, got.along, canvas);
  assert.ok(Math.abs(off) <= 0.8, `${say}，写进去还歪 ${off}`);
}

const LEANS = [-6, 0, 3.5];
for (const quad of [undefined, QUAD]) test(`八种朝向${quad ? '，四角拉正的' : ''}：量到的写进去，那条线在眼前就平了；已经歪着的回的是该写多少，不是还差多少`, () => {
  const flat = quad ? KIT.flatOf(CANVAS, quad) : CANVAS, inset = { at: [40, 30], size: [Math.round(flat.w * 0.85), Math.round(flat.h * 0.85)] };
  for (const lean of LEANS) {
    const shot = photo(wall, { lean, quad });
    for (const pose of POSES) for (const box of [quad ? { ...inset, quad } : undefined, { ...inset, tilt: 4, ...(quad && { quad }) }]) flattens(real, shot, lean, { pose, ...(box && { box }) });
  }
});

test('写坏了考得出来：翻过的不反正负；回的是还差多少；照片露出来的边当成了线', async () => {
  const shot = photo(wall, { lean: 3 }), box = { at: [40, 30], size: [780, 560], tilt: 4 };
  const run = (one, frame) => () => Promise.resolve().then(() => flattens(one, shot, 3, frame));
  await run(real, { pose: { turn: 1, mirror: true }, box })();
  await reddens(run(await another('level.mjs', [['pose?.mirror ? -found.angle', 'pose?.mirror ? found.angle']]), { pose: { turn: 1, mirror: true }, box }), '翻');
  await reddens(run(await another('level.mjs', [['(box?.tilt ?? 0) + ', '']]), { box }), '还差多少');
  const plain = photo(() => 90), wide = { box: { at: [-200, -200], size: [1300, 1060], tilt: -3 } }, { levelOf: careless } = await another('level.mjs', [['hole[i] = 1; continue;', 'continue;']]);
  assert.equal(levelOf(plain, CANVAS, wide), null);
  assert.notEqual(careless(plain, CANVAS, wide), null);
});

test('随便怎么裁、怎么转，框伸到照片外面也算：写进去都平', () => {
  const shots = new Map();
  for (let seed = 1_008_001; seed < 1_008_061; seed++) {
    const r = random(seed), lean = r.pick([-9, -2.5, 1, 7]), quad = r.pick([undefined, QUAD]), key = `${lean} ${quad}`;
    if (!shots.has(key)) shots.set(key, photo(wall, { lean, quad }));
    const { w, h } = quad ? KIT.flatOf(CANVAS, quad) : CANVAS, size = [w, h].map((v) => Math.round(v * (0.7 + r.next() * 0.6)));
    const box = { at: [w, h].map((v, k) => Math.round((v - size[k]) / 2 + (r.next() - 0.5) * v * 0.2)), size, ...(r.int(3) && { tilt: r.int(200) / 10 - 10 }), ...(quad && { quad }) };
    flattens(real, shots.get(key), lean, { pose: r.pick(POSES), box, pad: [r.int(300), 0, r.int(90), 7] });
  }
});

test('没有线、线太短的说量不准；只有横线的照横线；只有竖边的写明是竖边，横过来看就成了横线', () => {
  const r = random(1_008_000), dots = Array.from({ length: 50 }, () => [r.int(900) - 450, r.int(660) - 330, 20 + r.int(50), r.int(256)]);
  const round = photo((x, y) => dots.find(([a, b, far]) => (x - a) ** 2 + (y - b) ** 2 < far * far)?.[3] ?? 128);
  for (const shot of [round, photo(() => 128), photo(dashes, { lean: 2 })]) for (const pose of [undefined, { turn: 1, mirror: true }]) assert.equal(levelOf(shot, CANVAS, { pose }), null);
  const sea = photo(shore, { lean: 3 });
  flattens(real, sea, 3, {});
  flattens(real, sea, 3, { pose: { turn: 2, mirror: true } });
  assert.equal(levelOf(sea, CANVAS, { pose: { turn: 1 } }).along, 'vertical');
  const fence = photo(posts, { lean: -4 }), upright = levelOf(fence, CANVAS);
  assert.ok(Math.abs(upright.tilt + 4) <= 0.4 && upright.along === 'vertical', JSON.stringify(upright));
  flattens(real, fence, -4, { pose: { turn: 3 } });
});

test('没写框和朝向的，和直接量整张一样；写了等于没写也一样；照片缩过的，回的还是原图的坐标', () => {
  const shot = photo(wall, { lean: 2 }), plain = level(gray(shot)), got = levelOf(shot, CANVAS);
  assert.equal(got.tilt, plain.angle);
  assert.deepEqual(got.along, plain.by.h.map(([x, y]) => [Math.round(x * 900), Math.round(y * 660)]));
  for (const frame of [{}, { pad: [9, 9, 9, 9], round: 5 }, { box: { at: [0, 0], size: [900, 660], tilt: 0 }, pose: { turn: 0 } }]) assert.deepEqual(levelOf(shot, CANVAS, frame), got);
  const canvas = { w: 3600, h: 2640 }, small = photo((x, y) => wall(x / 4, y / 4), { lean: 2, canvas, times: 4 });
  flattens(real, small, 2, {}, canvas);
  flattens(real, small, 2, { box: { at: [300, 200], size: [2800, 2200], tilt: -3 }, pose: { turn: 3 } }, canvas);
});

test('摆平了框里放不下照片的，照样说歪几度：框怎么收不归它', () => {
  const stripes = photo((x, y) => (((Math.floor(y / 20) % 2) + 2) % 2 ? 50 : 200), { lean: 15 }), size = [880, 62];
  flattens(real, stripes, 15, { box: { at: [10, 290], size } });
  const thin = { box: { at: [10, 0], size, tilt: 0 } }, got = levelOf(stripes, CANVAS, thin);
  assert.ok(Math.abs(got.tilt - 15) <= 0.4, JSON.stringify(got));
  assert.equal(tilted(CANVAS, thin, got.tilt), null);
});

test('放不进 ±45 的、框里没有照片的、小得看不出的：量不准，不出错', () => {
  const shot = photo(wall, { lean: 0 }), size = [560, 420], tilt = 40;
  const over = photo(wall, { lean: 48 });
  assert.equal(levelOf(over, CANVAS, { box: { at: [170, 120], size, tilt } }), null);
  assert.ok(levelOf(photo(wall, { lean: 43 }), CANVAS, { box: { at: [170, 120], size, tilt } }), '同一个框，43 度的量得出');
  assert.equal(levelOf(shot, CANVAS, { box: { at: [5000, 5000], size } }), null);
  for (const small of [[16, 16], [900, 1], [1, 660]]) assert.equal(levelOf(shot, CANVAS, { box: { at: [0, 0], size: small } }), null);
  assert.equal(levelOf(photo(wall, { canvas: { w: 2, h: 2 } }), { w: 2, h: 2 }), null);
});

/** 照最直接的写法把整张摊开算：每个像素加进它的格子。 */
function spread({ w, h, data }, most) {
  const k = Math.max(1, Math.max(w, h) / most), W = Math.max(1, Math.round(w / k)), H = Math.max(1, Math.round(h / k)), sum = new Float64Array(W * H), n = new Uint32Array(W * H), fx = w / W, fy = h / H;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, o = Math.min(H - 1, (y / fy) | 0) * W + Math.min(W - 1, (x / fx) | 0);
    sum[o] += 0.3 * data[i] + 0.59 * data[i + 1] + 0.11 * data[i + 2];
    n[o] += 1;
  }
  return { w: W, h: H, g: Uint8Array.from(sum, (one, i) => Math.round(one / n[i])) };
}

test('灰度的格子现算现给：逐格和整张摊开算的一个数不差', () => {
  const r = random(1_008_100);
  for (let i = 0; i < 600; i++) {
    const w = 1 + r.int(70), h = 1 + r.int(50), data = Uint8ClampedArray.from({ length: w * h * 4 }, (_, k) => (k % 4 === 3 ? 255 : r.int(256)));
    // 缩多少：随便一个数、只缩一点点、不缩。
    const most = r.pick([1 + r.int(90), Math.max(w, h) * (0.6 + r.next() * 0.4), 1000]), want = spread({ w, h, data }, most), got = cells({ w, h, data }, most), why = `${w}×${h} 缩到 ${most}`;
    assert.deepEqual([got.w, got.h], [want.w, want.h], why);
    assert.ok(Buffer.from(Array.from({ length: want.g.length }, (_, k) => got.at(k % want.w, Math.floor(k / want.w)))).equals(Buffer.from(want.g)), why);
    assert.ok(Buffer.from(gray({ w, h, data }, most).g).equals(Buffer.from(want.g)), why);
    assert.equal(gray({ w, h, data }, most).hole, undefined, why);
  }
});

/** 带透明度的照最直接的写法：一格里照透明度加权平均；透明度加起来不到一半的是空洞。 */
function veiled({ w, h, data }, most) {
  const k = Math.max(1, Math.max(w, h) / most), W = Math.max(1, Math.round(w / k)), H = Math.max(1, Math.round(h / k)), fx = w / W, fy = h / H;
  const [sum, seen, n] = [new Float64Array(W * H), new Uint32Array(W * H), new Uint32Array(W * H)];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, o = Math.min(H - 1, (y / fy) | 0) * W + Math.min(W - 1, (x / fx) | 0);
    sum[o] += (data[i + 3] / 255) * (0.3 * data[i] + 0.59 * data[i + 1] + 0.11 * data[i + 2]);
    seen[o] += data[i + 3];
    n[o] += 1;
  }
  const hole = Uint8Array.from(seen, (one, i) => (one * 2 < n[i] * 255 ? 1 : 0));
  return { g: Uint8Array.from(sum, (one, i) => (hole[i] ? 0 : Math.round(one / (seen[i] / 255)))), hole };
}

test('正好半透明的一格算看得见，少一级就是空洞；和点的先后没关系', () => {
  const r = random(1_008_102), of = (alphas) => cells({ w: alphas.length, h: 1, data: Uint8ClampedArray.from(alphas.flatMap((a) => [200, 200, 200, a])) }, 1).at(0, 0);
  assert.deepEqual([of([0, 16, 251, 243]), of([0, 16, 243, 251])], [200, 200]);
  for (let i = 0; i < 2000; i++) {
    // 两个一对，一对加起来正好是 255。
    const alphas = Array.from({ length: 1 + r.int(8) }, () => r.int(256)).flatMap((a) => [a, 255 - a]).sort(() => r.next() - 0.5);
    assert.equal(of(alphas), 200, `${alphas}`);
    const most = alphas.indexOf(Math.max(...alphas));
    assert.equal(of(alphas.map((a, k) => (k === most ? a - 1 : a))), 256, `少一级 ${alphas}`);
  }
});

test('透明的点不照它藏着的颜色算：一格照透明度加权，大半透明的标成空洞', () => {
  const r = random(1_008_101);
  let holes = 0, mixed = 0;
  for (let i = 0; i < 600; i++) {
    const w = 1 + r.int(70), h = 1 + r.int(50), clear = r.int(5), data = Uint8ClampedArray.from({ length: w * h * 4 }, (_, k) => (k % 4 < 3 ? r.int(256) : r.int(5) < clear ? 0 : r.pick([255, 255, r.int(256)])));
    const most = r.pick([1 + r.int(90), Math.max(w, h) * (0.6 + r.next() * 0.4), 1000]), want = veiled({ w, h, data }, most), got = gray({ w, h, data }, most), why = `${w}×${h} 缩到 ${most}`;
    assert.ok(Buffer.from(got.g).equals(Buffer.from(want.g)), why);
    assert.ok(Buffer.from(got.hole ?? new Uint8Array(want.g.length)).equals(Buffer.from(want.hole)), why);
    if (want.hole.includes(1)) holes++;
    if (want.hole.includes(1) && want.hole.includes(0)) mixed++;
  }
  assert.ok(holes > 200 && mixed > 100, `碰到的：有空洞 ${holes}、半有半无 ${mixed}`);
});

/** 照着 `alpha(x, y)` 换掉透明度。 */
const veil = ({ w, h, data }, alpha) => ({ w, h, data: data.map((v, i) => (i % 4 < 3 ? v : alpha((i >> 2) % w, Math.floor((i >> 2) / w)))) });
/** 整张量和照着裁法量是两条取样的路。 */
const BOTH = [{}, { box: { at: [20, 20], size: [860, 620], tilt: 1 } }, { box: { at: [40, 30], size: [780, 560], tilt: -2 }, pose: { turn: 1 } }];

test('透明处藏着的不投票：全透明的量不准；看得见的线说了算；透明的边不是画面里的线', () => {
  const clear = veil(photo(wall, { lean: 3 }), () => 0);
  for (const frame of BOTH) assert.equal(levelOf(clear, CANVAS, frame), null, `全透明 ${JSON.stringify(frame)}`);
  // 下面一半看得见、歪 3 度；上面一半全透明，里头藏着歪 -6 度的。
  const shown = photo(wall, { lean: 3 }), under = photo(wall, { lean: -6 }), half = veil(under, (x, y) => (y >= 330 ? 255 : 0));
  half.data.set(shown.data.subarray(330 * 900 * 4), 330 * 900 * 4);
  for (const frame of BOTH) {
    const got = levelOf(half, CANVAS, frame), say = `半张 ${JSON.stringify(frame)} → ${JSON.stringify(got)}`;
    assert.ok(got && Math.abs(got.tilt - 3) <= 0.4, say);
  }
  // 几道斜条，亮的那几道连边一起抠掉：剩下看得见的是一个颜色，只有透明的边是斜的。
  const rung = (y) => ((y % 150) + 150) % 150, cut = photo((x, y) => (rung(y - x * 0.1) < 75 ? 250 : 60));
  const hidden = veil(cut, (x, y) => (rung(y - 330 - (x - 450) * 0.1 + 3) < 81 ? 0 : 255));
  assert.notEqual(levelOf(cut, CANVAS), null, '不透明时这些边量得出来');
  for (const frame of BOTH) assert.equal(levelOf(hidden, CANVAS, frame), null, `透明的边 ${JSON.stringify(frame)}`);
  // 大半看得见的照量，大半透明的当没有。
  const faint = photo(wall, { lean: 3 });
  for (const frame of BOTH) {
    assert.ok(levelOf(veil(faint, () => 200), CANVAS, frame), `透明度 200 ${JSON.stringify(frame)}`);
    assert.equal(levelOf(veil(faint, () => 100), CANVAS, frame), null, `透明度 100 ${JSON.stringify(frame)}`);
  }
});

/** 做 `run` 的时候开过的最长的数组有多长。 */
function longest(run) {
  const names = ['Float64Array', 'Float32Array', 'Uint32Array', 'Int32Array', 'Uint8Array', 'Uint8ClampedArray'], were = names.map((name) => globalThis[name]);
  let most = 0;
  names.forEach((name, i) => { globalThis[name] = class extends were[i] { constructor(...args) { super(...args); most = Math.max(most, this.length); } }; });
  try {
    run();
  } finally {
    names.forEach((name, i) => { globalThis[name] = were[i]; });
  }
  return most;
}

test('不管框多大、拉得多斜，都不照整张照片开数组', () => {
  const canvas = { w: 3000, h: 2000 }, shot = { ...canvas, data: new Uint8ClampedArray(canvas.w * canvas.h * 4).fill(128) };
  // 本子是最长的那一份，定长；整张照片有它的六倍。
  const most = 1 << 20, squeezed = [[2881, 192], [2911, 189], [2987, 1868], [14, 1483]];
  const flat = KIT.flatOf(canvas, squeezed), far = { quad: squeezed, size: [800, 1000], at: [(flat.w - 800) >> 2, flat.h - 1000], tilt: 45 };
  for (const frame of [{}, { pose: { turn: 1 } }, { box: { at: [100, 100], size: [900, 700], tilt: 5 } }, { box: far }]) {
    assert.ok(longest(() => levelOf(shot, canvas, frame)) <= most, JSON.stringify(frame));
  }
});

test('本子小得一直在撞，量出来的还是一样', async () => {
  const { levelOf: crowded } = await another('level.mjs', [['1 << 20', '1 << 3']]), shot = photo(wall, { lean: 3 });
  for (const frame of [{ box: { at: [40, 30], size: [780, 560], tilt: 4 } }, { box: { at: [300, 200], size: [420, 320], tilt: 0 }, pose: { turn: 2 } }]) {
    const want = levelOf(shot, CANVAS, frame);
    assert.ok(want);
    assert.deepEqual(crowded(shot, CANVAS, frame), want);
  }
});
