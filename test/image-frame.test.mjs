// 裁剪的几何（plugin/lib/image/frame.mjs）：什么画在哪、成品多大。随机的几条在 support/frame-rounds.mjs，每条配故意写坏的几份。
import assert from 'node:assert/strict';
import test from 'node:test';
import { megabytesOf, MEGABYTES, pointsFor } from '../plugin/lib/image/doc.mjs';
import * as frame from '../plugin/lib/image/frame.mjs';
import { MOST } from '../plugin/lib/image/head.mjs';
import { problemOf } from '../plugin/lib/image/doc.mjs';
import { allHit, keysAgree, kitStands, mapsAgree, offsetsAgree, outsAgree, ownsAgree, papersAgree, posesAgree, ringsAgree, ringsBack, showsAgree, shrinksAgree, visiblesAgree } from './support/frame-rounds.mjs';
import { another, reddens } from './support/image-world.mjs';
import { random } from './support/random.mjs';

const { bareOf, enough, frameOf, frameProblem, insideOf, KIT, offsetOnPaper, offsetOnPlane, outlineOf, overlapOf, planeOf, posed, ringOnPaper, ringOnPlane, spelled, tilted, toPaper, toPlane } = frame;
const { turnBy } = KIT, { flatOf } = frame;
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
  const right = planeOf(at, { box: { at: [0, 0], size: [w, h], tilt: 0, quad }, pad: [0, 100 * w, 0, 0] }), spread = [95 * w, h / 3], hit = [0, 1, 2].map((k) => right.back[3 * k] * spread[0] + right.back[3 * k + 1] * spread[1] + right.back[3 * k + 2]);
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

test('露着多少一点不差：没歪的；歪着、整个在照片里的', () => {
  const at = canvas(4000, 3000);
  assert.equal(overlapOf(at, { at: [-84, -84], size: [100, 100], tilt: 0 }), 256);
  assert.equal(overlapOf(at, { at: [3984, 2984], size: [200_000, 200_000], tilt: 0 }), 256);
  assert.equal(overlapOf(at, { at: [4000, 0], size: [100, 100], tilt: 0 }), 0);
  assert.equal(overlapOf(at, { at: [-200_000, -200_000], size: [16, 16], tilt: 45 }), 0);
  for (let i = -450; i <= 450; i += 7) assert.equal(overlapOf(at, { at: [1000, 900], size: [16, 16], tilt: i / 10 }), 256);
});

test('露着的够不够：64 个点。最小的框歪 45 度、伸出去一半都收得下，只蹭到一个角的收不下', () => {
  const at = canvas(400, 300), small = { size: [16, 16], tilt: 0 };
  for (let i = -450; i <= 450; i += 9) for (const spot of [[0, 0], [384, 284], [200, 0]]) assert.ok(enough(at, { ...small, at: spot, tilt: i / 10 }), `贴着边歪 ${i / 10} 度`);
  for (const spot of [[-8, 100], [392, 100], [100, -8], [-8, -8]]) assert.ok(enough(at, { ...small, at: spot }), `伸出去一半 ${spot}`);
  for (const [spot, tilt] of [[[-9, -8], 0], [[-13, 100], 0], [[-13, 100], 45], [[-12, -12], 45]]) assert.ok(!enough(at, { ...small, at: spot, tilt }), `只蹭到一点 ${spot}`);
  assert.ok(enough(at, { ...small, at: [-12, 100] }), '正好 4 × 16');
});

test('拉正的照露着多少照片算：四个角整个在外面的没有；一半在外面的少一截；框在四个角外面、还在照片上的算露着', () => {
  const at = canvas(400, 300), of = ([x, y], box) => overlapOf(at, { at: [0, 0], size: [100, 80], tilt: 0, ...box, quad: [[x, y], [x + 100, y], [x + 100, y + 80], [x, y + 80]] });
  assert.equal(of([500, 100]), 0, '四个角都在右边外面');
  assert.equal(of([350, 100]), 50 * 80, '露着左半截');
  assert.equal(of([100, 100], { at: [-60, 0], size: [50, 80] }), 50 * 80, '框挪到四个角左边，还在照片上');
  assert.equal(of([500, 100], { at: [-150, 0] }), 50 * 80, '四个角在外面，框一半回到照片上');
  assert.equal(of([100, 100], { at: [300, 0] }), 0);
});

test('露空：整张外面多一行就算，刚歪一点不到一个点宽的不算；伸到照片外面的照空着几成说', () => {
  const at = canvas(400, 300), whole = { at: [0, 0], size: [400, 300], tilt: 0 };
  assert.deepEqual([bareOf(at, whole), bareOf(at, { ...whole, size: [400, 301] }), bareOf(at, { ...whole, size: [401, 300] }), bareOf(at, { ...whole, at: [200, 0] }), bareOf(at, { ...whole, at: [400, 0] })], [0, 1 / 301, 0, 0.5, 1]);
  assert.equal(bareOf(at, { at: [0, 0], size: [100, 100], tilt: 0.1 }), 0, '左上角翘出去一丝');
  assert.ok(bareOf(at, { ...whole, tilt: 1 }) > 0);
  assert.deepEqual(outlineOf(at, planeOf(at, { box: { at: [10, 20], size: [50, 50], tilt: 0 }, pad: [1, 2, 3, 4], pose: { turn: 0, mirror: true } })), [[62, -19], [-338, -19], [-338, 281], [62, 281]], '平面带不带四边、翻没翻都行');
});

test('往里收：正中不动、方的还是方的；收不成的回空；拨尺子拨回 0 度一个数不变', () => {
  const at = canvas(400, 300), whole = { at: [0, 0], size: [400, 300], tilt: 0 }, square = { at: [0, 0], size: [300, 300], tilt: 10 };
  assert.deepEqual(insideOf(at, whole), whole);
  assert.deepEqual(insideOf(at, { ...whole, tilt: 45 }), { at: [79, 60], size: [242, 180], tilt: 45 }, '放到 300 ÷ (700 × √½) 成，再往里取整');
  assert.deepEqual(insideOf(at, { at: [-50, 100], size: [200, 100], tilt: 0 }), { at: [0, 125], size: [100, 50], tilt: 0 }, '正好是整数的不多收');
  const { at: [x, y], size: [w, h] } = insideOf(at, square);
  assert.ok(w === h && x === y && w < 300 && 2 * x + w === 300);
  assert.equal(insideOf(at, { at: [-150, 100], size: [200, 100], tilt: 0 }), null, '正中在照片外面');
  assert.equal(insideOf(at, { at: [-92, 100], size: [200, 100], tilt: 0 }), null, '收完高只剩 8');
  assert.equal(insideOf(at, { ...whole, quad: [[500, 0], [900, 0], [900, 300], [500, 300]] }), null);
  assert.deepEqual([tilted(at, undefined, 0), tilted(at, {}, 45), tilted(at, { box: whole }, 45)], [whole, insideOf(at, { ...whole, tilt: 45 }), insideOf(at, { ...whole, tilt: 45 })]);
  for (const box of [undefined, whole, { ...square, tilt: 0 }]) for (const tilt of [3, 45, -20, 0]) { const got = tilted(at, { box }, tilt); if (tilt === 0) assert.deepEqual(got, box ?? whole); else assert.equal(bareOf(at, got), 0); }
  const wide = { at: [-100, 0], size: [600, 300], tilt: 0 };
  assert.deepEqual(tilted(at, { box: wide }, 5), { ...wide, tilt: 5 }, '人自己要的边，不收');
  for (const box of [undefined, square, wide]) assert.deepEqual(tilted(at, { box, pad: [0, 0, 1, 0] }, 5), { ...(box ?? whole), tilt: 5 }, '四边加过边的也一样，空角归底色');
  assert.deepEqual(tilted(at, { pad: [0, 0, 0, 0] }, 45), tilted(at, undefined, 45), '四个零不算加过');
});

test('裁剪的框收不收：里头没有照片的不收；答案靠的那几个数都没变的，收下过就留着', () => {
  const on = { at: [0, 0], size: [100, 100], tilt: 0 }, off = { ...on, at: [500, 0] }, none = /^box 里几乎没有照片，至少要露着 8 × 8 那么大一块照片$/;
  const why = (frame, before, [w, h] = [400, 300]) => frameProblem(docs(w, h, frame), docs(400, 300, before));
  for (const frame of [undefined, {}, { pad: [9, 9, 9, 9] }, { box: on }, { box: { ...on, at: [-92, -92] } }]) assert.equal(why(frame), undefined, JSON.stringify(frame));
  for (const before of [undefined, { box: on }, { box: { ...off, tilt: 1 } }]) assert.match(why({ box: off }, before), none);
  assert.match(why({ box: { ...off, quad: [[0, 0], [400, 0], [400, 300], [0, 300]] } }), /没有照片[^（]*（写了 quad 的，at、size 说的是拉正以后那张图上的位置）$/);
  assert.equal(why({ box: { tilt: 0, size: [100, 100], at: [500, 0] }, round: 5 }, { box: off }), undefined, '框没变，改的是别的');
  const right = { box: { ...on, at: [300, 0] } };
  assert.deepEqual([why(right, right), none.test(why(right, right, [250, 300]))], [undefined, true], '底图换成窄的，要再问一遍');
});

test('写进来的框补全：只写四个角的是拉正以后整张，四个角正好在平面的四个角上；另带了一两样的不猜；别的原样回', () => {
  const { int } = random(1_016_501), at = canvas(1200, 900);
  for (let i = 0; i < 300; i += 1) {
    const quad = [[0, 0], [700, 0], [700, 500], [0, 500]].map(([x, y]) => [x + 100 + int(300), y + 50 + int(250)]);
    const box = spelled(at, { quad }), plane = planeOf(at, { box }), corners = [[0, 0], [plane.w, 0], [plane.w, plane.h], [0, plane.h]];
    assert.deepEqual([problemOf('frame', { box }), box.at, box.size, box.tilt, box.quad], [undefined, [0, 0], [plane.w, plane.h], 0, quad]);
    quad.forEach((point, k) => toPlane(plane, point).forEach((v, j) => assert.ok(Math.abs(v - corners[k][j]) < 1e-6, `第 ${k + 1} 个角`)));
    assert.equal(spelled(at, box), box);
  }
  const quad = [[200, 150], [1000, 220], [960, 760], [170, 700]], whole = spelled(at, { quad });
  assert.deepEqual(spelled(at, { quad, at: null, size: null, tilt: null }), whole);
  assert.deepEqual(spelled(at, { quad, tilt: 0 }), { quad, at: null, size: null, tilt: 0 });
  for (const same of [undefined, null, { quad: null }, { at: [1, 2] }, { quad: 1 }, { quad: [] }, { quad: [1, 2, 3, 4] }, { quad: [[0, 0], [1, 0], [1], [0, 1]] }, { quad: [[5, 5], [5, 5], [5, 5], [5, 5]] }]) assert.equal(spelled(at, same), same, JSON.stringify(same));
});

test('按钮：八种朝向各点两次左右翻、上下翻，左转再右转，回到原来的写法', () => {
  for (const pose of [null, { turn: 1 }, { turn: 2 }, { turn: 3 }, { turn: 0, mirror: true }, { turn: 1, mirror: true }, { turn: 2, mirror: true }, { turn: 3, mirror: true }]) {
    for (const [one, two] of [['mirror', 'mirror'], ['flip', 'flip'], ['left', 'right'], ['right', 'left']]) assert.deepEqual(posed(posed(pose, one), two), pose, `${JSON.stringify(pose)} ${one}`);
    assert.deepEqual(['right', 'right', 'right', 'right'].reduce(posed, pose), pose);
    assert.deepEqual(['mirror', 'flip'].reduce(posed, pose), ['right', 'right'].reduce(posed, pose));
  }
});

test('圈：没拉正的照照片换、羽化不变；跨过消失线的只留照片这一头', () => {
  const points = [[10, 20], [60, 20], [60, 80]], never = () => assert.fail('圈着照片的不问框');
  const on = (frame, points) => { const all = docs(500, 500, frame).set('layers/photo', { kind: 'photo' }), plane = planeOf(all.get('canvas'), frame); return [ringOnPlane(all, plane, [{ layer: 'photo' }], points, never), plane]; };
  assert.deepEqual(on({ box: { at: [5, 5], size: [300, 200], tilt: 0 }, pose: { turn: 1 } }, points)[0], { points: [[185, 5], [185, 55], [125, 55]], grow: 1 });
  assert.equal(on({ box: { at: [5, 5], size: [300, 200], tilt: 12.3 } }, points)[0].grow, 1, '只是歪了，倍数正好是 1');
  const quad = [[200, 300], [300, 300], [480, 480], [20, 480]], { w, h } = flatOf(canvas(500, 500), quad), frame = { box: { at: [0, 0], size: [w, h], tilt: 0, quad }, pad: [h, 0, 0, 0] };
  const [ring, plane] = on(frame, [[200, 10], [300, 10], [300, 400], [200, 400]]);
  assert.ok(toPlane(plane, [250, 10]) === null && ring.points.length === 4, '圈的上半截在消失线那一头');
  const [low, high] = [Math.min(...ring.points.map((p) => p[1])), Math.max(...ring.points.map((p) => p[1]))];
  assert.ok(low < 0 && Math.abs(high - toPlane(plane, [250, 400])[1]) < 1e-6, '往上一直铺出画面，往下到圈的底边');
  assert.equal(on(frame, [[200, 10], [300, 10], [250, 100]])[0], null, '整圈在那一头');
});

test('平面上的圈换回照片：正看着的那一块；绕着照片外面的、都在加的边上的、小到没有的回空', () => {
  const at = canvas(400, 300), of = (frame, points) => { // 从哪一点数起都行，这里一律从最靠左上的数起
    const ring = ringOnPaper(at, planeOf(at, frame), points), first = ring && ring.indexOf(ring.toSorted((a, b) => a[0] + a[1] - b[0] - b[1])[0]);
    return ring && [...ring.slice(first), ...ring.slice(0, first)];
  }, all = [[0, 0], [400, 0], [400, 300], [0, 300]];
  assert.deepEqual(of(undefined, [[-50, -50], [900, -50], [900, 900], [-50, 900]]), all);
  assert.deepEqual(of({ box: { at: [100, 50], size: [200, 100], tilt: 0 }, pad: [10, 10, 10, 10] }, [[0, 0], [220, 0], [220, 120], [0, 120]]), [[100, 50], [300, 50], [300, 150], [100, 150]], '四边不算');
  assert.deepEqual(of({ pose: { turn: 1 } }, [[0, 0], [300, 0], [300, 100], [0, 100]]).map(String).sort(), ['0,0', '0,300', '100,0', '100,300'], '右转过的，上面那一条是原来的左边');
  assert.deepEqual(of(undefined, [[10, 10], [20, 10], [20, 20], [10, 10]]), [[10, 10], [20, 10], [20, 20]], '头尾同一个点的只留一个');
  const pad = { pad: [100, 100, 100, 100] };
  assert.equal(of(pad, [[0, 0], [600, 0], [600, 90], [0, 90]]), null, '都在加的边上');
  assert.equal(of(pad, [[90, 90], [510, 90], [510, 410], [80, 410], [80, 80], [520, 80], [520, 70], [70, 70], [70, 420], [520, 420], [520, 80], [90, 80]]), null, '在照片外面绕了一圈多，里头空着');
  assert.equal(of(undefined, [[10, 10], [10.4, 10], [10.4, 10.4]]), null);
  assert.equal(of(undefined, [[0.4, 10], [0.4, 50], [0, 50], [0, 10]]), null, '取整以后成了一条线');
  assert.ok(of(undefined, [[10, 10], [60, 60], [60, 10], [10, 60]]), '交叉的，两边一样大也不算空');
});

test('许差多少照画面大小放宽：4032×3024、四角拉正、加了边，远的那条边上放得下', () => {
  const at = canvas(4032, 3024), quad = [[1200, 700], [2000, 700], [3000, 2600], [200, 2600]], { w, h } = flatOf(at, quad), plane = planeOf(at, { box: { at: [0, 0], size: [w, h], tilt: 0, quad }, pad: [Math.round(h / 5), 0, 0, 0] });
  let more = 0;
  for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) {
    const p = [(x + 0.37) * (w / 40), (y + 0.37) * (h / 200)], got = toPaper(plane, p);
    assert.ok(got, `${p} 该放得下`);
    more += toPlane(plane, got.map(Math.round)).some((v, i) => Math.abs(v - p[i]) > 2);
  }
  assert.ok(more > 100, `照死的两个点会有 ${more} 处不让放`);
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
    不管取整以后差多少: [['return seen && Math.abs(seen[0] - x) <= slack && Math.abs(seen[1] - y) <= slack ? at : null;', 'return seen && at;']],
    只看横着差多少: [[' && Math.abs(seen[1] - y) <= slack', '']],
    消失线那一头的照样换: [['if (!(k > 0)) return null;', 'if (k === 0) return null;']],
    取了整才回: [['Math.abs(seen[1] - y) <= slack ? at : null', 'Math.abs(seen[1] - y) <= slack ? at.map(Math.round) : null']],
    画面多大都卡在两个点: [['return Math.max(2, plane.w / 200, plane.h / 200);', 'return 2;']],
    只照宽算许差多少: [['Math.max(2, plane.w / 200, plane.h / 200)', 'Math.max(2, plane.w / 200)']],
    画面小的不保底两个点: [['Math.max(2, plane.w / 200, plane.h / 200)', 'Math.max(plane.w / 200, plane.h / 200)']],
  }],
  '字和小图的位置': [offsetsAgree, {
    '回了 -0': [['Math.round(at[0] - x - w / 2) + 0', 'Math.round(at[0] - x - w / 2)']],
    照左上角走: [['through(plane.map, [x + w / 2, y + h / 2]);\n  return at && [Math.round(at[0] - x - w / 2) + 0, Math.round(at[1] - y - h / 2) + 0]', 'through(plane.map, [x, y]);\n  return at && [Math.round(at[0] - x) + 0, Math.round(at[1] - y) + 0]']],
    已经在那儿的也挪: [['  if (Math.max(...missBy([0, 0])) === 0) return [0, 0];\n', '']],
    '只四舍五入，不挑准的': [['for (const move of [[Math.floor(dx), Math.floor(dy)], [Math.ceil(dx), Math.floor(dy)], [Math.floor(dx), Math.ceil(dy)], [Math.ceil(dx), Math.ceil(dy)]])', 'for (const move of [[Math.round(dx), Math.round(dy)]])']],
    差多少都收: [['|| Math.max(...least) > slackOf(plane)', '']],
    另卡一条两个点: [['Math.max(...least) > slackOf(plane)', 'Math.max(...least) > 2']],
    挪出二十万也收: [['Math.abs(v) > 200_000) ? null : [mx + 0', 'Math.abs(v) > 900_000) ? null : [mx + 0']],
    换回来没算上半个框: [['through(plane.back, [spot[0] + w / 2, spot[1] + h / 2])', 'through(plane.back, spot)']],
  }],
  '成品多大': [outsAgree, {
    收住的四舍五入: [['Math.max(1, Math.floor(v))) : !size', 'Math.max(1, Math.round(v))) : !size']],
    '一条也没有时不收': [['for (const [name, top, to] of lines) if', 'if (size) for (const [name, top, to] of lines) if']],
    碰到哪条算哪条: [['if (top < k) [held, k, fit]', 'if (!fit && top < k) [held, k, fit]']],
    '不看转没转过 90 度': [['(size.w !== undefined) === ((pose?.turn ?? 0) % 2 === 0)', 'size.w !== undefined']],
    另一边进上去超出五千万: [['return want * near > Math.min(points, room) ? Math.max(1, Math.floor((other * want) / one)) : near;', 'return near;']],
    每边都照一种格式的: [['sideOf(canvas.kind)', '1_000_000']],
    最多几倍没管: [['const TIMES = 4;', 'const TIMES = 40;']],
    '内存那一条没管': [["['room', ...area(room)]", "['room', Infinity, null]"], ['Math.min(points, room)', 'points']],
    最小到了零: [['fit(h, w)].map((v) => Math.max(1, Math.floor(v)))', 'fit(h, w)].map((v) => Math.floor(v))'], ['Math.max(1, Math.round((other * want) / one))', 'Math.round((other * want) / one)'], ['Math.max(1, Math.floor((other * want) / one))', 'Math.floor((other * want) / one)']],
    只在顶到头的时候到了零: [['Math.max(1, Math.floor((other * want) / one))', 'Math.floor((other * want) / one)']],
    '放大的也照成品合成': [['n: Math.max(1, 1 / k)', 'n: 1 / k']],
    照写了哪几个键分: [["way: !plain ? 'full'", "way: frame.box || frame.pad || frame.round !== undefined || size || fill ? 'full'"]],
    垫了底色也当没写: [["(fill === undefined || canvas.kind === 'jpeg')", 'true']],
    切了圆角也当没写: [['&& round === 0 ', '']],
  }],
  '没裁过的就是原图自己那么大': [ownsAgree, {
    '每边多长那一条，原图自己也收': [['Math.max(sideOf(canvas.kind), canvas.w, canvas.h)', 'sideOf(canvas.kind)']],
    '点数那一条，原图自己也收': [['Math.max(POINTS, own)', 'POINTS']],
    '内存那一条，原图自己也收': [['room = pointsFor(documents)', 'room = Math.min(20e6, pointsFor(documents))']],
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
  '平面上的圈换回照片': [ringsBack, {
    四边里头没切: [['[([x]) => x - x0, ([x]) => x0 + w - x, ([, y]) => y - y0, ([, y]) => y0 + h - y].reduce(cut, points)', 'points']],
    少切一边: [['([, y]) => y - y0, ([, y]) => y0 + h - y]', '([, y]) => y - y0]']],
    照片外面的没切: [['return [X, (p) => canvas.w * K(p) - X(p), Y, (p) => canvas.h * K(p) - Y(p)].reduce(cut, points);', 'return points;']],
    右边没切: [['[X, (p) => canvas.w * K(p) - X(p), Y,', '[X, Y,']],
    没取整: [['Math.max(0, Math.round(v))', 'Math.max(0, v)']],
    重复的点没去: [['spots.filter((p, j) => String(p) !== String(spots.at(j - 1)))', 'spots']],
    头尾重复的没去: [['String(spots.at(j - 1))', 'String(spots[j - 1])']],
    空的照样回: [['|| roughly(inside) < 1) return null', ') return null']],
    点在一条线上的照样回: [['q && ring.some((one) => (q[0] - p[0]) * (one[1] - p[1]) !== (q[1] - p[1]) * (one[0] - p[0]))', 'q']],
  }],
  '左转、右转、翻的按钮': [posesAgree, {
    左右转反了: [['right: [t + 1, m], left: [t + 3, m]', 'right: [t + 3, m], left: [t + 1, m]']],
    翻的时候不看转过几次: [['mirror: [4 - t, !m]', 'mirror: [t, !m]']],
    上下翻差半圈: [['flip: [6 - t, !m]', 'flip: [4 - t, !m]']],
    转回原样还留着: [['return turn % 4 === 0 && !mirror ? null : {', 'return {']],
    没翻也写上: [['...(mirror ? { mirror: true } : {}) };', 'mirror };']],
  }],
  '照片露着的那一块': [visiblesAgree, {
    '框里都算露着，空处也算': [['  return onPhoto(canvas, plane, [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);', '  return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];']],
    加的边也算: [['  const [x, y, w, h] = plane.shot;\n  return onPhoto(', '  const [x, y, w, h] = [0, 0, plane.w, plane.h];\n  return onPhoto(']],
    右边没切: [['[X, (p) => canvas.w * K(p) - X(p), Y,', '[X, Y,']],
    下边没切: [['Y, (p) => canvas.h * K(p) - Y(p)].reduce', 'Y].reduce']],
    照整张原图回: [['  return onPhoto(canvas, plane, [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);', '  return outlineOf(canvas, plane);']],
  }],
  '框里露着多少照片': [showsAgree, {
    不看歪: [['visibleOf(canvas, planeOf(canvas, { box }));', 'visibleOf(canvas, planeOf(canvas, { box: { ...box, tilt: 0 } }));']],
    拉正的照原图算: [['visibleOf(canvas, planeOf(canvas, { box }));', 'visibleOf(canvas, planeOf(canvas, { box: { ...box, quad: undefined } }));']],
    只算四个角围着的那块: [['const ring = visibleOf(canvas, planeOf(canvas, { box }));', 'const all = box.quad ? flatOf(canvas, box.quad) : canvas, ring = visibleOf(all, planeOf(all, { box: { ...box, quad: undefined } }));']],
    少切一边: [['Y, (p) => canvas.h * K(p) - Y(p)].reduce', 'Y].reduce']],
    空一点点也算: [['return bare < Math.max(w, h) ? 0 : bare / (w * h);', 'return bare / (w * h);']],
    '线还是 256': [['>= 64;', '>= 256;']],
    '正好 64 的不收': [['>= 64;', '> 64;']],
    正好空一个点宽的没算: [['bare < Math.max(w, h) ? 0', 'bare <= Math.max(w, h) ? 0']],
    照短的那边算一个点宽: [['bare < Math.max(w, h) ? 0', 'bare < Math.min(w, h) ? 0']],
  }],
  '往里收、换角度': [shrinksAgree, {
    不看歪: [['outlineOf(canvas, planeOf(canvas, { box }));', 'outlineOf(canvas, planeOf(canvas, { box: { ...box, tilt: 0 } }));']],
    拉正的照原图算: [['outlineOf(canvas, planeOf(canvas, { box }));', 'outlineOf(canvas, planeOf(canvas, { box: { ...box, quad: undefined } }));']],
    只往里取整一边: [['at: [box.at[0] + dx, box.at[1] + dy], size }', 'at: [...box.at], size }']],
    往外取整: [['Math.ceil((long * (1 - most)) / 2 - 1e-6)', 'Math.floor((long * (1 - most)) / 2)']],
    '收多了一个点': [['Math.ceil((long * (1 - most)) / 2 - 1e-6)', 'Math.ceil((long * (1 - most)) / 2 + 1)']],
    只收宽: [['const size = [w - 2 * dx, h - 2 * dy];', 'const size = [w - 2 * dx, h];']],
    挑了最松的一条边: [['const most = Math.min(...edges', 'const most = Math.max(...edges']],
    太小的也给: [['return Math.min(...size) < 16 ? null : {', 'return {']],
    拨尺子不收: [['=== 0 ? insideOf(canvas, to) : to;', '=== 0 ? to : to;']],
    人自己要的边也收: [['return !edged && bareOf(canvas, from) === 0 ? insideOf(canvas, to) : to;', 'return insideOf(canvas, to);']],
    四边加过边的也收: [['return !edged && bareOf', 'return bareOf']],
  }],
  '送进 Worker 的几个自己站得住': [kitStands, {
    引了文件里的常数: [['const [cos, sin] = turnBy(tilt), ', 'const [cos, sin] = turnBy(tilt * (TIMES / 4)), ']],
    只在回空的那一支引了: [['if (!(k > 0)) return null;', 'if (!(k > 0)) return TIMES ? null : null;']],
    名单少一个: [['Object.freeze({ turnBy, times,', 'Object.freeze({ turnBy,']],
    名单少了切圈的: [['offsetOnPaper, cut, ringOnPlane,', 'offsetOnPaper, ringOnPlane,']],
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
