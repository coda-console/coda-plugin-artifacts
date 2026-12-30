// 自动摆平（plugin/lib/image/level.mjs）：量到的数写进 `box.tilt`，照着的那条线在眼前真的平了。图都是代码画的。
import assert from 'node:assert/strict';
import test from 'node:test';
import { KIT, planeOf, toPlane } from '../plugin/lib/image/frame.mjs';
import * as real from '../plugin/lib/image/level.mjs';
import { another, reddens } from './support/image-world.mjs';
import { random } from './support/random.mjs';

const { gray, level, levelOf } = real, CANVAS = { w: 900, h: 660 }, QUAD = [[90, 40], [800, 90], [860, 620], [40, 560]];
const turned = (degrees, [x, y]) => { const a = (degrees * Math.PI) / 180; return [Math.cos(a) * x + Math.sin(a) * y, Math.cos(a) * y - Math.sin(a) * x]; };

/** 一张照片：`paint(x, y)` 画的东西（从正中量起），整个顺时针歪 `lean` 度。有 `quad` 的，是拉正以后看着歪这么多。`times`：照片比画布小几倍。 */
function photo(paint, { lean = 0, quad, canvas = CANVAS, times = 1 } = {}) {
  const flat = quad ? KIT.flatOf(canvas, quad) : { w: canvas.w, h: canvas.h, map: [1, 0, 0, 0, 1, 0, 0, 0, 1] }, w = canvas.w / times, h = canvas.h / times, data = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let k = 0; k < 4; k++) {
      const at = KIT.through(flat.map, [(x + ((k & 1) + 0.5) / 2) * times, (y + ((k >> 1) + 0.5) / 2) * times]);
      sum += at ? paint(...turned(lean, [at[0] - flat.w / 2, at[1] - flat.h / 2])) : 128;
    }
    data.fill(Math.round(sum / 4), (y * w + x) * 4, (y * w + x) * 4 + 3);
  }
  return { w, h, data };
}
const inside = (v, from, to, every) => { const at = ((v % every) + every) % every; return at > from && at < to; };
/** 一面墙，几排几列深色的窗；三条天色、水、地；只有竖条；只有几小段横的。 */
const wall = (x, y) => (inside(x, 60, 160, 200) && inside(y, 40, 115, 150) ? 50 : 200);
const shore = (x, y) => (y < -60 ? 220 : y < 90 ? 130 : 50);
const posts = (x) => (inside(x, 20, 75, 120) ? 40 : 210);
const dashes = (x, y) => (Math.abs(y) < 9 && inside(x, 0, 26, 220) ? 40 : 200);

const POSES = [0, 1, 2, 3].flatMap((turn) => [{ turn }, { turn, mirror: true }]);
/** 照着的那条线在眼前歪几度，两头照给的先后。 */
const seenAt = (frame, [p, q], canvas = CANVAS) => { const plane = planeOf(canvas, frame), [a, b] = [toPlane(plane, p), toPlane(plane, q)]; return (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI; };
/** 量一次、写进去：和真歪的度数差不多，那条线从左到右是平的。 */
function flattens({ levelOf }, shot, lean, frame, canvas = CANVAS) {
  const got = levelOf(shot, canvas, frame), say = `歪 ${lean}，${JSON.stringify(frame)} → ${JSON.stringify(got)}`;
  assert.ok(got && Math.abs(got.tilt - lean) <= 0.4, say);
  assert.equal(got.tilt, Math.round(got.tilt * 10) / 10);
  assert.notEqual(got.along, 'vertical', say);
  assert.ok(got.along.flat().every(Number.isInteger) && got.along.every(([x, y]) => x >= 0 && y >= 0 && x <= canvas.w && y <= canvas.h), say);
  const box = { at: [0, 0], size: [canvas.w, canvas.h], ...frame.box, tilt: got.tilt }, off = seenAt({ ...frame, box }, got.along, canvas);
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

test('放不进 ±45 的、框里没有照片的、小得看不出的：量不准，不出错', () => {
  const shot = photo(wall, { lean: 0 }), size = [560, 420], tilt = 40;
  const over = photo(wall, { lean: 48 });
  assert.equal(levelOf(over, CANVAS, { box: { at: [170, 120], size, tilt } }), null);
  assert.ok(levelOf(photo(wall, { lean: 43 }), CANVAS, { box: { at: [170, 120], size, tilt } }), '同一个框，43 度的量得出');
  assert.equal(levelOf(shot, CANVAS, { box: { at: [5000, 5000], size } }), null);
  for (const small of [[16, 16], [900, 1], [1, 660]]) assert.equal(levelOf(shot, CANVAS, { box: { at: [0, 0], size: small } }), null);
  assert.equal(levelOf(photo(wall, { canvas: { w: 2, h: 2 } }), { w: 2, h: 2 }), null);
});
