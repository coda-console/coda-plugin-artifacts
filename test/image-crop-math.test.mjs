// 裁剪那一屏的几何：台面上的框和文档里记的 box 对得上，拖角、拖边、挪照片、换比例、加边都守规矩。换算本身由 image-frame.test.mjs 考，这里只考页面这一层。
import assert from 'node:assert/strict';
import test from 'node:test';
import * as code from '../plugin/lib/image/frame.mjs';
import * as crop from '../vendor/open-artifacts/packages/image-editor/src/crop-math.ts';
import { allHit, counter, POSES, randomFrame, randomQuad } from './support/frame-rounds.mjs';
import { random } from './support/random.mjs';

const FROM = Number(process.env.CROP_FROM ?? 1_005_001), SEEDS = Number(process.env.CROP_SEEDS ?? 400);
const seeds = (count = SEEDS) => Array.from({ length: count }, (_, i) => FROM + i);
const { wide, tall, middle } = crop;
const near = (a, b, slack, why) => assert.ok(a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= slack), `${why}：${a} 该是 ${b}`);
const corners = ([l, t, r, b]) => [[l, t], [r, t], [r, b], [l, b]];

/** 随机的一张照片和一份裁法。 */
function some(r) {
  const canvas = { w: 60 + r.int(2000), h: 60 + r.int(2000), kind: 'png' };
  const frame = r.int(6) ? randomFrame(r, canvas, { calm: true }) : {};
  const pose = r.pick(POSES);
  if (pose) frame.pose = pose;
  else delete frame.pose;
  return { canvas, frame, table: crop.tableOf(code, canvas, frame) };
}
/** 照片里头随便一个没露空的框。 */
function within(r, table) {
  for (let i = 0; i < 40; i++) {
    const box = code.insideOf(table.canvas, { at: [r.int(table.all.size[0]), r.int(table.all.size[1])].map((v) => v - 20), size: [16 + r.int(400), 16 + r.int(400)], tilt: table.tilt, ...(table.quad ? { quad: table.quad } : {}) });
    if (box) return crop.rectOf(table, box);
  }
  return null;
}

test('抓的是哪一个：角比边先认，框小得两边都够得着就抓近的那边', () => {
  const grip = (at, rect, touch = true) => crop.gripAt(at, rect, touch);
  const big = [100, 100, 500, 400];
  assert.deepEqual([[100, 100], [500, 250], [300, 400], [300, 250], [59, 250], [540, 440]].map((at) => grip(at, big)), [[-1, -1], [1, 0], [0, 1], null, null, null]);
  assert.deepEqual([[85, 250], [111, 250]].map((at) => [grip(at, big), grip(at, big, false)]), [[[-1, 0], null], [[-1, 0], null]], '鼠标抓得近一些');
  assert.deepEqual([[103, 103], [108, 103], [103, 108], [108, 108]].map((at) => [grip(at, [100, 100, 110, 110]), grip(at, [100, 100, 110, 110], false)]), [[-1, -1], [1, -1], [-1, 1], [1, 1]].map((one) => [one, one]), '只有 10 × 10');
  const small = [100, 100, 132, 132];
  assert.deepEqual([[104, 104], [128, 104], [104, 128], [128, 128], [140, 116], [92, 116]].map((at) => grip(at, small)), [[-1, -1], [1, -1], [-1, 1], [1, 1], [1, 0], [-1, 0]]);
  const { seen, hit } = counter();
  for (const seed of seeds()) {
    const r = random(seed), touch = r.int(2) === 1, l = r.int(300), t = r.int(300), room = r.pick([12, 60]), rect = [l, t, l + 3 + r.int(room), t + 3 + r.int(room)], at = [l - 45 + r.int(room + 90), t - 45 + r.int(room + 90)];
    const got = grip(at, rect, touch), turned = grip([-at[0], at[1]], [-rect[2], rect[1], -rect[0], rect[3]], touch);
    if (!got) {
      hit('没抓着');
      assert.equal(turned, null, `种子 ${seed}`);
      continue;
    }
    for (const [axis, side] of got.entries()) {
      const [low, high] = [Math.abs(at[axis] - rect[axis]), Math.abs(at[axis] - rect[axis + 2])];
      hit('两边都够得着', at[axis] > rect[axis] && at[axis] < rect[axis + 2] && rect[axis + 2] - rect[axis] < 16);
      if (side) assert.ok(low === high || (low < high) === (side < 0), `种子 ${seed}：抓了远的那边`);
      hit(side ? '一边' : '中间');
    }
    if (at[0] - rect[0] !== rect[2] - at[0]) assert.deepEqual(turned, [0 - got[0], got[1]], `种子 ${seed}：左右对着`);
  }
  allHit(seen, 20);
});

test('记着的框摆到台面上再记回去一个数都不变；它就是真裁出来的那一块；整张照片都在台面上', () => {
  const { seen, hit } = counter();
  for (const seed of seeds()) {
    const r = random(seed), { canvas, frame, table } = some(r), why = `种子 ${seed} ${JSON.stringify([canvas, frame])}`;
    const rect = crop.rectOf(table, frame.box), back = crop.kept(code, table, rect);
    assert.deepEqual(back, frame.box ? crop.plainer(table, frame.box) : table.tilt === 0 ? null : undefined, why);
    // 真裁出来的那一张的四角，经原图换到台面上，还是框的四角。
    const real = code.planeOf(canvas, { ...(frame.box ? { box: frame.box } : {}), ...(frame.pose ? { pose: frame.pose } : {}) }), [x, y, w, h] = real.shot;
    corners([x, y, x + w, y + h]).forEach((corner, i) => {
      const paper = code.toPaper(real, corner), on = paper && code.toPlane(table.plane, paper);
      hit('换得过去的角', on !== null);
      if (on) near(on, corners(rect)[i], Math.max(wide(rect), tall(rect)) / 1000 + 0.01, `${why}\n第 ${i} 个角`);
    });
    if (!table.quad) for (const [px, py] of table.photo) assert.ok(px > -1 && py > -1 && px < table.plane.w + 1 && py < table.plane.h + 1, `${why}\n照片露在台面外面`);
    hit('歪的', table.tilt !== 0);
    hit('拉正的', Boolean(table.quad));
    hit('没有 frame 可换的', table.frame === null);
    if (table.frame === null) assert.equal(table.plane.key, null, why);
  }
  allHit(seen, 10);
});

test('记下来的有三种说法：收不成是 undefined，和整张一样是 null，别的是那个框', () => {
  const canvas = { w: 100, h: 100 }, leaning = crop.tableOf(code, canvas, { box: { at: [-2, 83], size: [32, 16], tilt: 5 } }), rect = crop.rectOf(leaning, { at: [-2, 83], size: [32, 16], tilt: 5 });
  assert.equal(crop.kept(code, leaning, crop.pull(code, leaning, rect, [1, 1], [12, 0], { ratio: null, stick: 4, least: 16 }), true), undefined);
  const flat = crop.tableOf(code, canvas, null);
  assert.equal(crop.kept(code, flat, [0, 0, 100, 100]), null);
  assert.deepEqual(crop.kept(code, flat, [10, 0, 100, 100]), { at: [10, 0], size: [90, 100], tilt: 0 });
});

test('平面上的一点换回照片：和换过去正好是反的；拉正过的四个角就是那四点，对边连成的线还是直的', () => {
  for (const seed of seeds(300)) {
    const r = random(seed), canvas = { w: 200 + r.int(3000), h: 200 + r.int(3000) }, quad = randomQuad(r, canvas), { w, h } = code.flatOf(canvas, quad);
    const plane = code.planeOf(canvas, { box: { at: [0, 0], size: [w, h], tilt: 0, quad } }), at = (u, v) => crop.under(code, plane, [u * w, v * h]), why = `种子 ${seed}`;
    [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([u, v], i) => near(at(u, v), quad[i], 1e-6 * Math.max(canvas.w, canvas.h), why));
    for (const part of [1 / 3, 2 / 3]) {
      const [a, b, c] = [at(part, 0), at(part, 0.5), at(part, 1)];
      assert.ok(Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) < 1e-4 * canvas.w * canvas.h, why);
      near(code.toPlane(plane, b), [part * w, h / 2], 1e-5 * Math.max(w, h), why);
    }
  }
});

test('同样的角度、朝向，框怎么变台面都是同一张', () => {
  for (const seed of seeds(60)) {
    const r = random(seed), { canvas, frame, table } = some(r);
    if (!frame.box) continue;
    const other = crop.tableOf(code, canvas, { ...frame, box: { ...frame.box, at: [r.int(50), r.int(50)], size: [40, 50] }, pad: [9, 9, 9, 9], round: 5, fill: '#000000', size: { w: 9 } });
    assert.deepEqual(other.frame, table.frame);
  }
});

test('尺子往右拨，八种朝向的画面都往右转', () => {
  for (const pose of POSES) for (const v of [0.1, 7.3, -30, 45]) {
    const [flat, turned] = [0, crop.keptTilt(v, pose)].map((tilt) => crop.tableOf(code, { w: 400, h: 300 }, { box: { at: [0, 0], size: [400, 300], tilt }, ...(pose ? { pose } : {}) }));
    const angle = ({ plane }) => {
      const [p, q] = [[200, 150], [300, 150]].map((at) => code.toPlane(plane, at));
      return (Math.atan2(q[1] - p[1], q[0] - p[0]) * 180) / Math.PI;
    };
    const by = ((angle(turned) - angle(flat) + 540) % 360) - 180;
    near([by], [v], 1e-6, JSON.stringify([pose, v]));
    assert.equal(crop.shownTilt(crop.keptTilt(v, pose), pose), v);
  }
});

test('四边：眼前看到的换成记的，再换回来不变；和真裁出来的一样宽', () => {
  for (const pose of POSES) {
    const seen = [10, 20, 30, 40], pad = crop.padKept(code, seen, pose);
    assert.deepEqual(crop.padSeen(code, pad, pose), seen, JSON.stringify(pose));
    const { w, h, shot: [x, y, sw, sh] } = code.planeOf({ w: 300, h: 200 }, { pad, ...(pose ? { pose } : {}) });
    assert.deepEqual([y, w - x - sw, h - y - sh, x], seen, JSON.stringify(pose));
  }
  assert.equal(crop.padKept(code, [0, 0, 0, 0], undefined), null);
  assert.deepEqual(crop.padKept(code, [0, -3, 0.6, 0], undefined), [0, 0, 1, 0]);
});

test('拖角、拖边：对面钉住，锁着的比例不变，不小于最小的；没露空的拖过头一点停在边上，再拖才露', () => {
  const { seen, hit } = counter();
  for (const seed of seeds()) {
    const r = random(seed), { table } = some(r), why = `种子 ${seed}`, from = r.int(4) ? within(r, table) : crop.rectOf(table, undefined);
    if (!from) continue;
    const hand = r.pick([[-1, -1], [1, -1], [1, 1], [-1, 1], [1, 0], [-1, 0], [0, 1], [0, -1]]), by = [r.int(800) - 400, r.int(800) - 400];
    const twice = r.int(4) === 0, ratio = r.int(2) ? wide(from) / tall(from) : null, stick = r.int(3) ? 12 : 0, least = 20;
    const to = crop.pull(code, table, from, hand, by, { ratio, stick, least, middle: twice }), full = crop.inside(code, table, from);
    assert.ok(Math.min(wide(to), tall(to)) >= Math.min(least, wide(from), tall(from)) - 1e-6, why);
    if (ratio) near([wide(to) / tall(to)], [ratio], ratio * 1e-9, `${why} 比例`);
    if (twice) near(middle(to), middle(from), 1e-6, `${why} 正中`);
    else {
      if (hand[0]) near([to[hand[0] < 0 ? 2 : 0]], [from[hand[0] < 0 ? 2 : 0]], 1e-6, `${why} 左右对面`);
      if (hand[1]) near([to[hand[1] < 0 ? 3 : 1]], [from[hand[1] < 0 ? 3 : 1]], 1e-6, `${why} 上下对面`);
    }
    if (!ratio && !hand[0]) near([to[0], to[2]], [from[0], from[2]], 1e-6, `${why} 没抓的那一向`);
    hit('露空了', full && !crop.inside(code, table, to));
    hit('还没露空', full && crop.inside(code, table, to));
    hit('锁着比例', Boolean(ratio));
  }
  allHit(seen, 20);
  // 走近、走远照数说：照片 400 × 300，抓右边。
  const table = crop.tableOf(code, { w: 400, h: 300 }, null), at = (by, stick = 10) => crop.pull(code, table, [50, 50, 300, 200], [1, 0], [by, 0], { ratio: null, stick, least: 20 })[2];
  assert.deepEqual([at(80), at(92), at(100), at(108), at(120)], [380, 400, 400, 400, 420]);
  const locked = (by) => crop.pull(code, table, [100, 100, 300, 250], [1, 1], by, { ratio: 4 / 3, stick: 10, least: 20 });
  near(locked([68, 51]), [100, 100, 1100 / 3, 300], 0.01, '锁着比例，下边先到');
  assert.ok(locked([90, 68])[3] > 310);
});

test('按住框里拖：框多大不变；没露空的怎么拖都不露，贴着边还能沿着滑', () => {
  const { seen, hit } = counter();
  for (const seed of seeds()) {
    const r = random(seed), { table } = some(r), from = within(r, table), why = `种子 ${seed}`;
    if (!from) continue;
    const by = [r.int(900) - 450, r.int(900) - 450], to = crop.slide(code, table, from, by);
    near([wide(to), tall(to)], [wide(from), tall(from)], 1e-6, why);
    assert.ok(crop.inside(code, table, to), `${why} 露空了`);
    const free = to[0] === from[0] - by[0] && to[1] === from[1] - by[1];
    hit('走得到', free);
    hit('走到头', !free);
  }
  allHit(seen, 20);
  const table = crop.tableOf(code, { w: 400, h: 300 }, null);
  near(crop.slide(code, table, [100, 100, 300, 200], [500, 30]), [0, 70, 200, 170], 0.01, '左边到头，上下照走');
  assert.deepEqual(crop.slide(code, table, [-50, 100, 300, 200], [100, 0]), [-150, 100, 200, 200]); // 本来就伸在外面的不拦
});

test('换比例：正中不动，不比原来大，没露空的还是不露；成品要正好多大的找得到一对整数', () => {
  for (const seed of seeds()) {
    const r = random(seed), { table } = some(r), from = within(r, table);
    if (!from) continue;
    const start = crop.kept(code, table, from) ?? table.all, ratio = r.pick([1, 4 / 3, 9 / 16, 900 / 383, 0.2]), box = crop.shaped(code, table.canvas, start, ratio), why = `种子 ${seed}`;
    if (!box) continue;
    assert.equal(code.bareOf(table.canvas, box), 0, why);
    assert.ok(box.size[0] <= start.size[0] && box.size[1] <= start.size[1], why);
    assert.ok(Math.abs(box.size[0] - box.size[1] * ratio) <= 1 + ratio * 1.5, `${why} ${box.size} ${ratio}`);
    near(box.at.map((v, i) => v + box.size[i] / 2), start.at.map((v, i) => v + start.size[i] / 2), 1.01, why);
  }
  for (const out of [[1920, 1080], [900, 383], [1080, 1440], [3508, 2480]]) for (const long of [500, 1234, 3999]) {
    const have = out[0] > out[1] ? [long, Math.round((long * out[1]) / out[0])] : [Math.round((long * out[0]) / out[1]), long], [x, y] = crop.exact(have, out);
    assert.equal(Math.round((y * out[0]) / x), out[1], `${out} ${long} → ${x} ${y}`);
    assert.ok(x <= have[0] && y <= have[1]);
  }
});

test('改宽改高：左上角钉着；没露空的大到照片边上为止，本来就伸出去的随便大', () => {
  for (const seed of seeds()) {
    const r = random(seed), { table } = some(r), from = within(r, table);
    if (!from) continue;
    const next = crop.grown(code, table, from, 40 + r.int(6000), 40 + r.int(6000)), why = `种子 ${seed}`;
    assert.deepEqual(next.slice(0, 2), from.slice(0, 2), why);
    if (crop.inside(code, table, from)) assert.ok(crop.inside(code, table, next), why);
  }
  const table = crop.tableOf(code, { w: 400, h: 300 }, null);
  assert.deepEqual(crop.grown(code, table, [-10, 0, 100, 100], 900, 50), [-10, 0, 890, 50]);
});

test('四周的空白：四边各去几行几列；一个角上压着东西也认得出底色；透明的边算空白，整张一色的说没有', () => {
  const [w, h] = [300, 200];
  const picture = (edge, corner) => (x, y) => (corner && x < 20 && y < 10 ? [200, 0, 0, 255] : x >= 40 && x < 250 && y >= 30 && y < 180 ? [10, 90, 160, 255] : edge);
  assert.deepEqual(crop.blank(picture([250, 250, 250, 255]), w, h), [40, 30, 50, 20]);
  assert.deepEqual(crop.blank(picture([0, 0, 0, 0]), w, h), [40, 30, 50, 20]);
  assert.deepEqual(crop.blank(picture([250, 250, 250, 255], true), w, h).slice(2), [50, 20], '压着的那一角留着，另两边照去');
  assert.equal(crop.blank(() => [9, 9, 9, 255], w, h), null);
});
