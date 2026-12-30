// 裁剪的几何（plugin/lib/image/frame.mjs）：什么画在哪、成品多大。随机的几条在 support/frame-rounds.mjs，每条配故意写坏的几份。
import assert from 'node:assert/strict';
import test from 'node:test';
import { megabytesOf, MEGABYTES, pointsFor } from '../plugin/lib/image/doc.mjs';
import * as frame from '../plugin/lib/image/frame.mjs';
import { MOST } from '../plugin/lib/image/head.mjs';
import { allHit, keysAgree, kitStands, mapsAgree, offsetsAgree, outsAgree, overlapsAgree, papersAgree, posesAgree, ringsAgree } from './support/frame-rounds.mjs';
import { another, reddens } from './support/image-world.mjs';
import { random } from './support/random.mjs';

const { frameOf, KIT, offsetOnPaper, offsetOnPlane, overlapOf, planeOf, posed, ringOn, toPaper, toPlane } = frame;
const { flatOf, turnBy } = KIT;
const canvas = (w, h, kind = 'jpeg') => ({ v: 1, w, h, src: '9f'.repeat(32), kind, space: 'srgb' });
const docs = (w, h, frame, kind) => new Map([['canvas', canvas(w, h, kind)], ...(frame ? [['frame', frame]] : [])]);
const outOf = (...args) => { const { out: { w, h, held } } = frameOf(docs(...args)); return [w, h, held]; };

const FROM = 1_006_000, SEEDS = Number(process.env.FRAME_SEEDS ?? 800);
const seeds = (count = SEEDS) => Array.from({ length: count }, (_, i) => FROM + i);

// ---- 照着例子写死的 ----
test('方向：八种朝向各把原图的四个角送到哪，写死；没翻没转、写了等于没写的一位不差', () => {
  const at = canvas(300, 200), corners = [[0, 0], [300, 0], [300, 200], [0, 200]]; // 左上、右上、右下、左下
  const wide = [[0, 0], [300, 0], [300, 200], [0, 200]], tall = [[0, 0], [200, 0], [200, 300], [0, 300]];
  for (const [pose, size, to] of [
    [undefined, wide, [0, 1, 2, 3]], [{ turn: 1 }, tall, [1, 2, 3, 0]], [{ turn: 2 }, wide, [2, 3, 0, 1]], [{ turn: 3 }, tall, [3, 0, 1, 2]],
    [{ turn: 0, mirror: true }, wide, [1, 0, 3, 2]], [{ turn: 1, mirror: true }, tall, [2, 1, 0, 3]], [{ turn: 2, mirror: true }, wide, [3, 2, 1, 0]], [{ turn: 3, mirror: true }, tall, [0, 3, 2, 1]],
  ]) {
    const plane = planeOf(at, { pose });
    assert.deepEqual(corners.map((p) => toPlane(plane, p)), to.map((i) => size[i]), JSON.stringify(pose));
    assert.deepEqual([plane.w, plane.h], size[2]);
  }
  for (const nothing of [undefined, null, {}, { pad: [0, 0, 0, 0] }, { box: { at: [0, 0], size: [300, 200], tilt: 0 } }, { box: { at: [0, 0], size: [300, 200], tilt: 0, quad: corners } }]) {
    assert.deepEqual(planeOf(at, nothing), { w: 300, h: 200, map: [1, 0, 0, 0, 1, 0, 0, 0, 1], back: [1, 0, 0, 0, 1, 0, 0, 0, 1], shot: [0, 0, 300, 200], key: null }, JSON.stringify(nothing));
  }
});

test('歪：框绕自己正中顺时针转，照片里往右下斜的一条线就平了；框的四个角落在照片那一块的四个角', () => {
  const at = [100, 40], size = [120, 60], a = (30 * Math.PI) / 180, plane = planeOf(canvas(400, 300), { box: { at, size, tilt: 30 }, pad: [5, 6, 7, 8] });
  const [p, q] = [toPlane(plane, [160, 70]), toPlane(plane, [160 + 50 * Math.cos(a), 70 + 50 * Math.sin(a)])];
  assert.ok(Math.abs(p[1] - q[1]) < 1e-9 && Math.abs(q[0] - p[0] - 50) < 1e-9, '往右下斜 30 度的线平了');
  assert.deepEqual(plane.shot, [8, 5, 120, 60]);
  const [x, y, w, h] = plane.shot;
  for (const [corner, to] of [[[-60, -30], [x, y]], [[60, -30], [x + w, y]], [[60, 30], [x + w, y + h]], [[-60, 30], [x, y + h]]]) {
    const on = [160 + corner[0] * Math.cos(a) - corner[1] * Math.sin(a), 70 + corner[0] * Math.sin(a) + corner[1] * Math.cos(a)], got = toPlane(plane, on);
    assert.ok(Math.hypot(got[0] - to[0], got[1] - to[1]) < 1e-9, `${got} 该在 ${to}`);
  }
});

test('自己算的 cos、sin：九百零一档都和 Math 的差不到末两位', () => {
  for (let i = -450; i <= 450; i++) {
    const [cos, sin] = turnBy(i / 10), a = ((i / 10) * Math.PI) / 180;
    assert.ok(Math.abs(cos - Math.cos(a)) < 3e-16 && Math.abs(sin - Math.sin(a)) < 3e-16, `${i / 10} 度`);
  }
  assert.deepEqual(turnBy(0), [1, 0]);
});

test('四角拉正：正着的一块就是那么大；面积不变；照假相机拍一张知道长宽的纸，比例差不到 17%', () => {
  const at = canvas(1600, 1200), r = random(FROM);
  assert.deepEqual([flatOf(at, [[683, 245], [1234, 251], [1066, 1134], [327, 948]])].map(({ w, h }) => [w, h]), [[615, 872]]); // 样图里的那张纸
  for (let i = 0; i < 2000; i++) {
    const [x, y, w, h] = [r.int(800), r.int(600), 24 + r.int(776), 24 + r.int(576)], it = flatOf(at, [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);
    assert.deepEqual([it.w, it.h, it.map, it.back].map(String), [w, h, [1, 0, -x, 0, 1, -y, 0, 0, 1], [1, 0, x, 0, 1, y, 0, 0, 1]].map(String));
  }
  let worst = 0;
  for (let i = 0; i < 4000; i++) {
    const h = 0.5 + r.next() * 1.5, one = i % 2, f = one ? 1150 + r.next() * 250 : 1100 + r.next() * 1500, side = () => (r.int(2) ? 1 : -1);
    const a = (0.15 + r.next() * 0.5) * side(), b = one ? 0 : (0.2 + r.next() * 0.45) * side(), c = one ? 0 : (r.next() - 0.5) * 0.5;
    const quad = [[-1, -h], [1, -h], [1, h], [-1, h]].map(([x, y]) => {
      let [X, Y, Z] = [x * Math.cos(c) - y * Math.sin(c), x * Math.sin(c) + y * Math.cos(c), 0];
      [Y, Z] = [Y * Math.cos(a), Y * Math.sin(a)];
      [X, Z] = [X * Math.cos(b) + Z * Math.sin(b), Z * Math.cos(b) - X * Math.sin(b)];
      return [800 + (f * X) / (Z + 3.5), 600 + (f * Y) / (Z + 3.5)].map(Math.round);
    });
    const it = flatOf(at, quad), area = Math.abs(quad.reduce((s, [x, y], k) => s + x * quad[(k + 1) % 4][1] - quad[(k + 1) % 4][0] * y, 0)) / 2;
    assert.ok(Math.abs(it.w * it.h - area) <= it.w + it.h, '面积');
    worst = Math.max(worst, Math.abs(it.w / it.h / (1 / h) - 1));
  }
  assert.ok(worst < 0.17, `最多差 ${worst}`);
});

test('换不回来的点：四个点 (0,0) (500,0) (500,250) (0,500)，左边加两倍宽', () => {
  const at = canvas(500, 500), quad = [[0, 0], [500, 0], [500, 250], [0, 500]], { w, h } = flatOf(at, quad), plane = planeOf(at, { box: { at: [0, 0], size: [w, h], tilt: 0, quad }, pad: [0, 0, 0, 2 * w] });
  const [g, , i] = plane.back.slice(6), zero = -i / g; // 分母正好是 0 的那一条竖线
  assert.ok(zero > 0 && zero < 2 * w, '消失线在加的边里');
  const nulls = { '翻到背后的': zero - 100, 分母是零: zero, 分母接近零: zero + 1e-9, 超出二十万: zero + 0.5 };
  for (const [what, x] of Object.entries(nulls)) {
    assert.equal(toPaper(plane, [x, h / 3]), null, what);
    assert.equal(offsetOnPaper(plane, [10, 10, 30, 20], [Math.round(x) - 15, Math.round(h / 3) - 10]), null, what);
  }
  // 取整以后差太多的在另一头：离消失线越远，原图上的一个点摊得越开。
  const right = planeOf(at, { box: { at: [0, 0], size: [w, h], tilt: 0, quad }, pad: [0, 20 * w, 0, 0] }), spread = [18 * w, h / 3], hit = [0, 1, 2].map((k) => right.back[3 * k] * spread[0] + right.back[3 * k + 1] * spread[1] + right.back[3 * k + 2]);
  assert.ok(hit[2] > 0 && Math.abs(hit[0] / hit[2]) < 2000, '那里有对应的点，也不远');
  assert.equal(toPaper(right, spread), null);
  assert.equal(offsetOnPaper(right, [10, 10, 31, 21], spread.map(Math.round)), null);
  const [there, big] = [toPlane(plane, [250, 100]), toPaper(plane, [2 * w + w / 2, h / 2])];
  assert.ok(there && big, '照片里的都换得过去');
  assert.equal(toPlane(plane, [500 * 5, 100]), null, '原图上消失线那一头的点');
  assert.equal(offsetOnPlane(plane, [500 * 5, 100, 10, 10]), null);
});

test('成品多大：收住的几条、没收住的', () => {
  assert.deepEqual(outOf(1600, 1200), [1600, 1200, null]);
  assert.deepEqual(outOf(9999, 5000), [9999, 5000, null]);
  assert.deepEqual(outOf(9999, 5000, { pad: [1, 0, 0, 0] }), [9998, 5000, 'pixels']);
  assert.deepEqual(outOf(10_000, 5000, { box: { at: [0, 0], size: [10_000, 5000], tilt: 0 } }), [10_000, 5000, null]);
  assert.deepEqual(outOf(1179, 24_000, { box: { at: [0, 100], size: [1179, 23_900], tilt: 0 } }), [1179, 23_900, null], '长截图裁掉一点不变小');
  assert.deepEqual(outOf(300, 24_000, { pad: [0, 0, 60_000, 0] }), [234, 65_535, 'side']);
  assert.deepEqual(outOf(1000, 1000, { pad: [0, 30_000, 0, 0] }, 'webp'), [16_383, 528, 'side']);
  assert.deepEqual(outOf(1000, 1000, { size: { w: 4000 } }), [4000, 4000, null]);
  assert.deepEqual(outOf(1000, 1000, { size: { w: 4001 } }), [4000, 4000, 'times']);
  assert.deepEqual(outOf(1001, 1000, { size: { w: 500 } }), [500, 500, null]);
  assert.deepEqual(outOf(1600, 1200, { size: { w: 800 }, pose: { turn: 1 } }), [600, 800, null], '`size` 照没转的样子记');
  assert.deepEqual(outOf(1600, 1200, { size: { h: 600 }, pose: { turn: 3 } }), [600, 800, null]);
  assert.deepEqual(outOf(4000, 16, { size: { w: 20 } }), [20, 1, null], '至少一个点');
  // 要的宽正好放得下、另一边进上去就超了：宽照要的，另一边不进。
  assert.deepEqual(outOf(3003, 4001, { size: { w: 6126 } }), [6126, 8161, null], '6126 × 8162 就过五千万了');
  const n = (...args) => frameOf(docs(...args)).n;
  assert.deepEqual([n(1600, 1200), n(1600, 1200, { size: { w: 800 } }), n(1600, 1200, { size: { w: 3200 } }), n(1600, 1200, { size: { h: 400 }, pose: { turn: 1 } })], [1, 2, 1, 3]);
  // 只能看的大图比五千万大：没有 frame 就是原来那么大。
  const large = frameOf(docs(12_000, 9000));
  assert.deepEqual([large.out, large.way, large.n], [{ w: 12_000, h: 9000, held: null }, 'same', 1]);
  assert.equal(MOST.edit, 50e6, '成品的上限和「能改的最大一张」是同一个数');
});

test('内存剩多少就合成多大：最少是原图那么多；照它合成，估出来不超过那条线', () => {
  const with_ = (count, w, h, kind) => { const all = docs(w, h, undefined, kind); for (let i = 0; i < count; i++) all.set(`layers/p${i}`, { kind: 'picture', of: [6000, 4000], size: [600, 400], at: [0, 0] }); return all; };
  assert.equal(pointsFor(with_(0, 4000, 3000)), Math.floor((2125 / 13) * 1e6));
  assert.equal(pointsFor(with_(20, 4000, 3000)), Math.floor(((2125 - 4 * 480) / 13) * 1e6));
  assert.equal(pointsFor(with_(30, 4000, 3000)), 12e6, '层把内存占满了，还是放得下原图那么多');
  assert.equal(pointsFor(with_(0, 4000, 3000, 'png')), 85e6);
  for (const [kind, bits] of [['jpeg'], ['webp'], ['png', 16]]) for (const count of [0, 5, 12, 19]) {
    const all = with_(count, 4000, 3000, kind), points = pointsFor(all);
    if (points === 12e6) continue;
    const stack = megabytesOf({ kind, bits, w: 1e6, h: 1 }, 100) - 230 - 400; // 层多的时候，算的就是合成那一步
    assert.ok(230 + (points / 1e6) * stack + 4 * 24 * count <= MEGABYTES + 1e-6, `${kind} ${count}`);
  }
  assert.deepEqual(frameOf(with_(20, 4000, 3000).set('frame', { pad: [3000, 0, 0, 0] })).out, { w: 3242, h: 4863, held: 'room' });
  // 图很小、层却占满了内存，画布又拉得极细长：放得下的点比一行还少，也至少留一个点高。
  const thin = { box: { at: [0, 0], size: [16, 16], tilt: 0 }, pad: [0, 200_000, 0, 200_000] };
  assert.deepEqual(frameOf(with_(30, 100, 100).set('frame', { ...thin, size: { w: 12_000 } })).out, { w: 12_000, h: 1, held: null });
  assert.deepEqual(frameOf(with_(30, 100, 100).set('frame', thin)).out, { w: 15_811, h: 1, held: 'room' });
});

test('照结果分，不照写了哪几个键分', () => {
  const way = (...args) => frameOf(docs(300, 200, ...args)).way, full = { at: [0, 0], size: [300, 200], tilt: 0 };
  for (const nothing of [undefined, {}, { round: 0 }, { pad: [0, 0, 0, 0] }, { box: full }, { size: { w: 300 } }, { size: { h: 200 } }, { fill: 'blur' }, { box: { ...full, quad: [[0, 0], [300, 0], [300, 200], [0, 200]] } }]) assert.equal(way(nothing), 'same', JSON.stringify(nothing));
  assert.equal(way({ fill: '#ffffff' }, 'png'), 'full', 'PNG 写了底色算数');
  assert.equal(way({ pose: { turn: 1 }, round: 0, size: { w: 300 } }), 'pose');
  for (const some of [{ round: 1 }, { pad: [1, 0, 0, 0] }, { box: { ...full, tilt: 0.1 } }, { box: { ...full, at: [1, 0] } }, { size: { w: 299 } }, { size: { w: 301 } }]) assert.equal(way({ ...some, pose: { turn: 2 } }), 'full', JSON.stringify(some));
});

test('重叠正好 256 个点的算够；没歪的一点不差', () => {
  const at = canvas(4000, 3000);
  assert.equal(overlapOf(at, { at: [-84, -84], size: [100, 100], tilt: 0 }), 256);
  assert.equal(overlapOf(at, { at: [3984, 2984], size: [200_000, 200_000], tilt: 0 }), 256);
  assert.equal(overlapOf(at, { at: [4000, 0], size: [100, 100], tilt: 0 }), 0);
  assert.equal(overlapOf(at, { at: [-200_000, -200_000], size: [16, 16], tilt: 45 }), 0);
  const quad = [[100, 100], [400, 120], [380, 500], [90, 460]], { w, h } = flatOf(at, quad);
  assert.ok(Math.abs(overlapOf(at, { at: [w - 16, h - 16], size: [300, 300], tilt: 0, quad }) - 256) < 1e-6, '有四个点的照拉正以后那块算');
});

test('按钮：八种朝向各点两次左右翻、上下翻，左转再右转，回到原来的写法', () => {
  for (const pose of [null, { turn: 1 }, { turn: 2 }, { turn: 3 }, { turn: 0, mirror: true }, { turn: 1, mirror: true }, { turn: 2, mirror: true }, { turn: 3, mirror: true }]) {
    for (const [one, two] of [['mirror', 'mirror'], ['flip', 'flip'], ['left', 'right'], ['right', 'left']]) assert.deepEqual(posed(posed(pose, one), two), pose, `${JSON.stringify(pose)} ${one}`);
    assert.deepEqual(['right', 'right', 'right', 'right'].reduce(posed, pose), pose);
    assert.deepEqual(['mirror', 'flip'].reduce(posed, pose), ['right', 'right'].reduce(posed, pose));
  }
});

test('圈：没拉正的照照片换、羽化不变；跨过消失线的只留照片这一头', () => {
  const layer = { area: { about: [{ layer: 'photo' }] } }, points = [[10, 20], [60, 20], [60, 80]], never = () => assert.fail('圈着照片的不问框');
  const on = (frame, points) => { const all = docs(500, 500, frame).set('layers/photo', { kind: 'photo' }), plane = planeOf(all.get('canvas'), frame); return [ringOn(all, plane, layer, points, never), plane]; };
  assert.deepEqual(on({ box: { at: [5, 5], size: [300, 200], tilt: 0 }, pose: { turn: 1 } }, points)[0], { points: [[185, 5], [185, 55], [125, 55]], grow: 1 });
  assert.equal(on({ box: { at: [5, 5], size: [300, 200], tilt: 12.3 } }, points)[0].grow, 1, '只是歪了，倍数正好是 1');
  const quad = [[200, 300], [300, 300], [480, 480], [20, 480]], { w, h } = flatOf(canvas(500, 500), quad), frame = { box: { at: [0, 0], size: [w, h], tilt: 0, quad }, pad: [h, 0, 0, 0] };
  const [ring, plane] = on(frame, [[200, 10], [300, 10], [300, 400], [200, 400]]);
  assert.ok(toPlane(plane, [250, 10]) === null && ring.points.length === 4, '圈的上半截在消失线那一头');
  const [low, high] = [Math.min(...ring.points.map((p) => p[1])), Math.max(...ring.points.map((p) => p[1]))];
  assert.ok(low < 0 && Math.abs(high - toPlane(plane, [250, 400])[1]) < 1e-6, '往上一直铺出画面，往下到圈的底边');
  assert.equal(on(frame, [[200, 10], [300, 10], [250, 100]])[0], null, '整圈在那一头');
});

// ---- 随机 ----
const rules = {
  '原图和平面来回换': [mapsAgree, {
    歪反了: [['const [cos, sin] = turnBy(tilt)', 'const [cos, sin] = turnBy(-tilt)']],
    绕着左上角歪: [['const [cos, sin] = turnBy(tilt), [cx, cy, ox, oy] = [x + bw / 2, y + bh / 2, left + bw / 2, top + bh / 2];', 'const [cos, sin] = turnBy(tilt), [cx, cy, ox, oy] = [x, y, left, top];']],
    先转后翻: [['go = mirror ? [-1, 0, w, 0, 1, 0, 0, 0, 1] : still, undo = go;', 'go = still, undo = go;'], ['  const map = times(go,', '  if (mirror) { go = times([-1, 0, w, 0, 1, 0, 0, 0, 1], go); undo = times(undo, [-1, 0, w, 0, 1, 0, 0, 0, 1]); }\n  const map = times(go,']],
    转反了: [['go = times([0, -1, h, 1, 0, 0, 0, 0, 1], go);', 'go = times([0, 1, 0, -1, 0, w, 0, 0, 1], go);'], ['undo = times(undo, [0, 1, 0, -1, 0, h, 0, 0, 1]);', 'undo = times(undo, [0, -1, w, 1, 0, 0, 0, 0, 1]);']],
    四边的左右写反了: [['[top, right, bottom, left] = pad', '[top, left, bottom, right] = pad']],
    反的那一份忘了让出四边: [['cx - cos * ox + sin * oy', 'cx - cos * bw / 2 + sin * bh / 2']],
    转过去宽高没换: [['    [w, h] = [h, w];\n', '    if (i > 0) [w, h] = [h, w];\n']],
    照片那一块没跟着转: [['const [p, q] = [through(go, [left, top]), through(go, [left + bw, top + bh])];', 'const [p, q] = [[left, top], [left + bw, top + bh]];']],
    消失线那一头的照样换: [['if (!(k > 0)) return null;', 'if (k === 0) return null;']],
    拉正的正负整个反了: [['.map((v) => v / all);', '.map((v) => -v / all);']],
    拉正以后宽高写反了: [['return { w, h, map, back: [A', 'return { w: h, h: w, map, back: [A']],
    级数少了几项: [['k < 12', 'k < 3']],
  }],
  '换回原图，换不回来的三种': [papersAgree, {
    不管超没超出二十万: [['|| at.some((v) => Math.abs(v) > 200_000)', '']],
    不管取整以后差多少: [['return seen && Math.abs(seen[0] - x) <= 2 && Math.abs(seen[1] - y) <= 2 ? at : null;', 'return seen && at;']],
    只看横着差多少: [[' && Math.abs(seen[1] - y) <= 2', '']],
    消失线那一头的照样换: [['if (!(k > 0)) return null;', 'if (k === 0) return null;']],
    取了整才回: [['Math.abs(seen[1] - y) <= 2 ? at : null', 'Math.abs(seen[1] - y) <= 2 ? at.map(Math.round) : null']],
  }],
  '字和小图的位置': [offsetsAgree, {
    '回了 -0': [['Math.round(at[0] - x - w / 2) + 0', 'Math.round(at[0] - x - w / 2)']],
    照左上角走: [['through(plane.map, [x + w / 2, y + h / 2]);\n  return at && [Math.round(at[0] - x - w / 2) + 0, Math.round(at[1] - y - h / 2) + 0]', 'through(plane.map, [x, y]);\n  return at && [Math.round(at[0] - x) + 0, Math.round(at[1] - y) + 0]']],
    已经在那儿的也挪: [['  if (Math.max(...missBy([0, 0])) === 0) return [0, 0];\n', '']],
    '只四舍五入，不挑准的': [['for (const move of [[Math.floor(dx), Math.floor(dy)], [Math.ceil(dx), Math.floor(dy)], [Math.floor(dx), Math.ceil(dy)], [Math.ceil(dx), Math.ceil(dy)]])', 'for (const move of [[Math.round(dx), Math.round(dy)]])']],
    差多少都收: [['|| Math.max(...least) > 2', '']],
    挪出二十万也收: [['Math.abs(v) > 200_000) ? null : [mx + 0', 'Math.abs(v) > 900_000) ? null : [mx + 0']],
    换回来没算上半个框: [['through(plane.back, [spot[0] + w / 2, spot[1] + h / 2])', 'through(plane.back, spot)']],
  }],
  '成品多大': [outsAgree, {
    收住的四舍五入: [['Math.max(1, Math.floor(v))) : !size', 'Math.max(1, Math.round(v))) : !size']],
    '一条也没有时不收': [['for (const [name, top, to] of lines) if', 'if (size) for (const [name, top, to] of lines) if']],
    碰到哪条算哪条: [['if (top < k) [held, k, fit]', 'if (!fit && top < k) [held, k, fit]']],
    '不看转没转过 90 度': [['(size.w !== undefined) === ((pose?.turn ?? 0) % 2 === 0)', 'size.w !== undefined']],
    另一边进上去超出五千万: [['return want * near > Math.min(points, room) ? Math.max(1, Math.floor((other * want) / one)) : near;', 'return near;']],
    每边都照一种格式的: [['SIDES[canvas.kind] ?? 1_000_000', '1_000_000']],
    最多几倍没管: [['const TIMES = 4;', 'const TIMES = 40;']],
    '内存那一条没管': [["['room', ...area(room)]", "['room', Infinity, null]"], ['Math.min(points, room)', 'points']],
    最小到了零: [['fit(h, w)].map((v) => Math.max(1, Math.floor(v)))', 'fit(h, w)].map((v) => Math.floor(v))'], ['Math.max(1, Math.round((other * want) / one))', 'Math.round((other * want) / one)'], ['Math.max(1, Math.floor((other * want) / one))', 'Math.floor((other * want) / one)']],
    只在顶到头的时候到了零: [['Math.max(1, Math.floor((other * want) / one))', 'Math.floor((other * want) / one)']],
    '放大的也照成品合成': [['n: Math.max(1, 1 / k)', 'n: 1 / k']],
    照写了哪几个键分: [["way: !plain ? 'full'", "way: frame.box || frame.pad || frame.round !== undefined || size || fill ? 'full'"]],
    垫了底色也当没写: [["(fill === undefined || canvas.kind === 'jpeg')", 'true']],
    切了圆角也当没写: [['&& round === 0 ', '']],
  }],
  '取样那串字': [keysAgree, {
    把四边也写进去: [['JSON.stringify([x, y, bw,', 'JSON.stringify([pad, x, y, bw,']],
    漏了歪几度: [['bw, bh, tilt, quad,', 'bw, bh, quad,']],
    漏了朝哪边: [['quad, turn, mirror])', 'quad, turn])']],
    '框正好整张、只翻了，也当没动': [['[1, 0, shot[0], 0, 1, shot[1], 0, 0, 1].every((v, i) => map[i] === v)', '[0, 4].every((i) => Math.abs(map[i]) === 1)']],
    只挪了位置也当没动: [['[1, 0, shot[0], 0, 1, shot[1], 0, 0, 1].every((v, i) => map[i] === v)', '[1, 0, 0, 0, 1, 0, 0, 0, 1].every((v, i) => i % 3 === 2 || map[i] === v)']],
  }],
  '圈换到平面上': [ringsAgree, {
    不切消失线: [['const near = cut(points, ([x, y]) => G * x + H * y + I - 1 / (2 * farthest));', 'const near = points;'], ['near.map((point) => through(plane.map, point))', 'near.map(([x, y]) => { const m = plane.map, k = m[6] * x + m[7] * y + m[8]; return [(m[0] * x + m[1] * y + m[2]) / k, (m[3] * x + m[4] * y + m[5]) / k]; })'], ['under * under * under)', 'Math.abs(under * under * under))']],
    切多了: [['1 / (2 * farthest)', '2 / farthest']],
    切掉的是这一头: [['G * x + H * y + I - 1 / (2 * farthest)', '1 / (2 * farthest) - G * x - H * y - I']],
    羽化不跟着放大: [['grow: Math.round(Math.sqrt(all / (under * under * under)) * 1e6) / 1e6', 'grow: 1']],
    倍数没开方: [['Math.sqrt(all / (under * under * under))', '(all / (under * under * under))']],
    圈着一个字也照照片走: [["it?.kind === 'text' || ", '']],
    圈着两样的只跟着头一样: [['about.length === 1 ? documents.get(`layers/${about[0].layer}`)', 'about.length ? documents.get(`layers/${about.at(-1).layer}`)']],
  }],
  '左转、右转、翻的按钮': [posesAgree, {
    左右转反了: [['right: [t + 1, m], left: [t + 3, m]', 'right: [t + 3, m], left: [t + 1, m]']],
    翻的时候不看转过几次: [['mirror: [4 - t, !m]', 'mirror: [t, !m]']],
    上下翻差半圈: [['flip: [6 - t, !m]', 'flip: [4 - t, !m]']],
    转回原样还留着: [['return turn % 4 === 0 && !mirror ? null : {', 'return {']],
    没翻也写上: [['...(mirror ? { mirror: true } : {}) };', 'mirror };']],
  }],
  '框和照片重叠多少': [overlapsAgree, {
    不看歪: [['const plane = planeOf(canvas, { box }), { w, h } = plane;', 'const plane = planeOf(canvas, { box: { ...box, tilt: 0 } }), { w, h } = plane;']],
    拉正的照原图算: [['planeOf(canvas, { box }), { w, h } = plane;', 'planeOf(canvas, { box: { ...box, quad: undefined } }), { w, h } = plane;']],
    少切一边: [["([, y]) => y, ([, y]) => h - y].reduce", '([, y]) => y].reduce']],
  }],
  '送进 Worker 的几个自己站得住': [kitStands, {
    引了文件里的常数: [['const [cos, sin] = turnBy(tilt), ', 'const [cos, sin] = turnBy(tilt * (TIMES / 4)), ']],
    只在回空的那一支引了: [['if (!(k > 0)) return null;', 'if (!(k > 0)) return TIMES ? null : null;']],
    名单少一个: [['Object.freeze({ turnBy, times,', 'Object.freeze({ turnBy,']],
    引了别处的名字: [['const flat = quad ? flatOf', 'const flat = quad && pointsFor ? flatOf']],
  }],
};

test('故意把内存那一条的数算坏，「成品多大」也得红', async () => {
  for (const [what, changes] of Object.entries({
    没算层: [['LAYER * layersIn(documents) * w * h', '0']],
    'PNG 照 8 位的算': [["kind === 'png' ? 'deep' : kind] ?? EACH.deep", 'kind] ?? EACH.deep']],
    没保底原图那么多: [['Math.max(w * h, Math.floor(((MEGABYTES', 'Math.max(1, Math.floor(((MEGABYTES']],
  })) {
    const doc = await another('doc.mjs', changes), bad = await another('frame.mjs', [], { './doc.mjs': doc.url });
    await reddens(async () => outsAgree(bad, seeds()), what);
  }
});

for (const [name, [run, broken]] of Object.entries(rules)) {
  test(`随机：${name}`, (t) => {
    const seen = run(frame, seeds());
    t.diagnostic(JSON.stringify(seen));
    allHit(seen, 5);
  });
  test(`故意写坏的几种，上面这条都得红：${name}`, async () => {
    for (const [what, changes] of Object.entries(broken)) {
      const bad = await another('frame.mjs', changes);
      await reddens(async () => run(bad, seeds()), `${name}：${what}`);
    }
  });
}
