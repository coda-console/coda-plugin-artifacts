// 圈一块的手和手上的那一圈（image-editor/src/area-hands.ts、area-draft.ts、area-place.ts）：桌面、镜头、换算、手势都是真的，像素和页面元素是假的。
import assert from 'node:assert/strict';
import test from 'node:test';
import * as geometry from '../plugin/lib/image/frame.mjs';
import { createBackstage } from '../vendor/open-artifacts/packages/image-editor/src/area-back.ts';
import { discAt } from '../vendor/open-artifacts/packages/image-editor/src/area-draft.ts';
import { linesOf } from '../vendor/open-artifacts/packages/image-editor/src/area-edge.ts';
import { valueAt } from '../vendor/open-artifacts/packages/image-editor/src/area-mask.ts';
import { doing } from '../vendor/open-artifacts/packages/image-editor/src/area-work.ts';
import { allHit, counter } from './support/frame-rounds.mjs';
import { ringOn } from './support/image-ring.mjs';
import { open } from './support/picture-desk.mjs';
import { random } from './support/random.mjs';

const FROM = Number(process.env.AREA_SEED ?? 1050001), ROUNDS = Number(process.env.AREA_ROUNDS ?? 24);

const CANVAS = { w: 1201, h: 903 };
const FRAMES = {
  没裁: undefined,
  裁小: { box: { at: [200, 150], size: [800, 600], tilt: 0 } },
  右转: { pose: { turn: 1 } },
  左右翻: { pose: { turn: 0, mirror: true } },
  歪五度: { box: { at: [150, 120], size: [900, 650], tilt: 5 } },
  加边: { pad: [40, 60, 20, 80] },
  拉正: { box: { quad: [[80, 60], [1100, 120], [1150, 860], [40, 800]] } },
  全都有: { box: { at: [150, 100], size: [700, 640], tilt: -7.5, quad: [[80, 60], [1100, 120], [1150, 860], [40, 800]] }, pose: { turn: 3, mirror: true }, pad: [10, 20, 30, 40] },
};
const start = (canvas, frame, more) => {
  const it = open(canvas, frame, {}), page = ringOn(it, more);
  it.desk.hold({ tool: 'area' });
  return { it, page, screen: (p) => it.camera.toScreen(p), plane: it.desk.plane() };
};
const copy = (ring) => ring && { ...ring.mask, at: [...ring.mask.at], data: ring.mask.data.slice(), invert: ring.invert };
/** 两张一格不差。 */
function alike(a, b, why) {
  assert.deepEqual(a && [a.at, a.w, a.h, a.invert], b && [b.at, b.w, b.h, b.invert], why);
  if (a) assert.equal(Buffer.compare(Buffer.from(a.data), Buffer.from(b.data)), 0, `${why}：格子不一样`);
}
/** 手上空着没有。别拿整个圈去 deepEqual：不相等时 Node 把两边逐行摊开找差别，内存照行数的平方涨，十几万格的蒙版要一百多 GB。 */
const empty = ({ draft }) => draft.ring() === null;
const unlike = (a, b) => JSON.stringify([a?.at, a?.w, a?.h, a?.invert]) !== JSON.stringify([b?.at, b?.w, b?.h, b?.invert]) || (a !== null && Buffer.compare(Buffer.from(a.data), Buffer.from(b.data)) !== 0);
/** 手画出来的形状（平面上，`inside` 答离边多远、里面是正的）和格子对一遍：离边一格开外的，里面全满、外面全空。 */
function truth({ page, plane }, canvas, distance, why) {
  const { ring, ground } = page.draft, { mask, cell } = ring(), here = ground();
  let [inner, outer] = [0, 0];
  const [cols, rows] = [Math.ceil(canvas.w / cell), Math.ceil(canvas.h / cell)];
  for (let y = 0; y < rows; y += 3) for (let x = 0; x < cols; x += 3) {
    const at = [x + 0.5, y + 0.5], p = geometry.through(plane.map, [at[0] * cell, at[1] * cell]);
    if (!p) continue;
    const far = distance(p) / here.scale(at), value = valueAt(mask, x, y);
    if (far > 1.5) { inner += 1; assert.equal(value, 255, `${why}：${at} 在里头 ${far.toFixed(2)} 格，是 ${value}`); }
    if (far < -1.5) { outer += 1; assert.equal(value, 0, `${why}：${at} 在外头 ${(-far).toFixed(2)} 格，是 ${value}`); }
  }
  assert.ok(inner > 200 && outer > 200, `${why}：量到的太少（${inner}、${outer}）`);
}
const inBox = ([l, t, r, b]) => ([x, y]) => Math.min(x - l, r - x, y - t, b - y);

test('裁小、右转、左右翻、歪着、拉正的画面上：点出来的圆、拖出来的框，落在照片上就是手底下那一块', async () => {
  for (const [name, frame] of Object.entries(FRAMES)) for (const canvas of [CANVAS, { w: 8001, h: 1203 }]) {
    if (canvas.w > 5000 && frame?.box) continue; // 长照片一格两个点，只配转、翻、加边
    const one = start(canvas, frame), { page, screen, it } = one, why = `${name} ${canvas.w}`;
    const [l, t, r, b] = page.draft.ground().bounds, spot = (x, y) => [l + (r - l) * x, t + (b - t) * y];
    const middle = spot(0.52, 0.48);
    await page.tap(screen(middle));
    assert.equal(page.draft.ring().cell, canvas.w > 5000 ? 2 : 1, why);
    const [first] = discAt(middle, [l, t, r, b]), radius = Math.hypot(first[0] - middle[0], first[1] - middle[1]);
    // 圆是 120 段直线，弦比弧凹进去一点。
    truth(one, canvas, ([x, y]) => { const far = Math.hypot(x - middle[0], y - middle[1]); return far < radius ? Math.min(radius * Math.cos(Math.PI / 120) - far, radius - far) : radius - far; }, `${why} 圆`);
    it.desk.hold({ tool: 'area' });
    page.draft.clear();
    const [from, to] = [spot(0.3, 0.32), spot(0.68, 0.7)];
    await page.drag([from, spot(0.4, 0.4), to].map(screen));
    truth(one, canvas, inBox([...from, ...to]), `${why} 框`);
    assert.ok(page.draft.ring().area.length >= 4, why);
    page.stop();
  }
});

test('换过的画面上拖一处边：线落在手要它去的地方，离得远的一格不动', async () => {
  for (const [name, frame] of Object.entries(FRAMES)) {
    const { page, screen, it } = start(CANVAS, frame), { zoom } = it.camera.get(), here = page.draft.ground();
    const [l, t, r, b] = here.bounds, middle = [(l + r) / 2, (t + b) / 2];
    await page.tap(screen(middle));
    const radius = (Math.min(r - l, b - t) * 0.4) / 2, was = copy(page.draft.ring());
    const edge = [middle[0] + radius, middle[1]], from = screen(edge).map((v, i) => v + [3, 0][i]), by = [36, 14];
    await page.drag([from, [from[0] + 12, from[1] + 5], [from[0] + by[0], from[1] + by[1]]]);
    const ring = page.draft.ring(), want = here.toCells([edge[0] + by[0] / zoom, edge[1] + by[1] / zoom]);
    const near = Math.min(...linesOf(ring.mask).flatMap((line) => Array.from({ length: line.length / 2 }, (_, i) => Math.hypot(line[i * 2] - want[0], line[i * 2 + 1] - want[1]))));
    assert.ok(near * here.scale(want) * zoom < 2, `${name}：线离该去的地方 ${near} 格`);
    assert.ok(unlike(copy(ring), was), `${name}：没变`);
    // 对面半边离得远，一格都不变。
    let [far, moved] = [0, 0];
    for (let y = 0; y < CANVAS.h; y += 1) for (let x = 0; x < CANVAS.w; x += 1) {
      const p = geometry.through(here.plane.map, [x + 0.5, y + 0.5]);
      if (!p) continue;
      const changed = valueAt(ring.mask, x, y) !== valueAt(was, x, y);
      if (p[0] < middle[0] - radius * 0.7) { far += 1; assert.ok(!changed, `${name}：对面的 ${[x, y]} 动了`); } else moved += changed;
    }
    assert.ok(far > 1000 && moved > 300, `${name}：${far}、${moved}`);
    page.stop();
  }
});

test('圈到四边：最外一圈和中间一样实；离边 3 格就停的，边上还是空的', async () => {
  for (const [name, frame] of Object.entries(FRAMES)) for (const canvas of [CANVAS, { w: 4099, h: 301 }]) {
    if (canvas.w > 4096 && frame?.box) continue;
    const { page, screen, plane } = start(canvas, frame), why = `${name} ${canvas.w}`;
    const { w, h } = plane, corner = screen([0, 0]), end = screen([w, h]);
    await page.drag([corner, [(corner[0] + end[0]) / 2, (corner[1] + end[1]) / 2], end]);
    const { mask, cell } = page.draft.ring(), here = page.draft.ground(), shown = here.shown;
    /** 离露着的照片的边多远，格；里面是正的。 */
    const inside = (p, at) => {
      const turn = Math.sign(shown.reduce((sum, [ax, ay], i) => { const [bx, by] = shown[(i + 1) % shown.length]; return sum + ax * by - ay * bx; }, 0));
      return Math.min(...shown.map(([ax, ay], i) => { const [bx, by] = shown[(i + 1) % shown.length]; return (turn * ((bx - ax) * (p[1] - ay) - (by - ay) * (p[0] - ax))) / Math.hypot(bx - ax, by - ay); })) / here.scale(at);
    };
    let count = 0;
    for (let y = 0; y < Math.ceil(canvas.h / cell); y += 1) for (let x = 0; x < Math.ceil(canvas.w / cell); x += 1) {
      const at = [x + 0.5, y + 0.5], p = geometry.through(plane.map, [Math.min(at[0] * cell, canvas.w - 1e-6), Math.min(at[1] * cell, canvas.h - 1e-6)]);
      if (!p) continue;
      const far = inside(p, at);
      if (far < 0 || far > 3) continue;
      count += 1;
      assert.equal(valueAt(mask, x, y), 255, `${why}：边上 ${at}（离边 ${far.toFixed(2)} 格）是 ${valueAt(mask, x, y)}`);
    }
    assert.ok(count > 300, `${why}：只量到 ${count} 格`);
    page.stop();
  }
  // 真的停在边里面的，不许被推到边上去。
  const { page } = start(CANVAS, undefined);
  await page.draft.box([3, 3, CANVAS.w - 3, CANVAS.h - 3], false);
  const { mask } = page.draft.ring();
  for (let x = 0; x < CANVAS.w; x += 1) for (const y of [0, 1, 2, CANVAS.h - 3, CANVAS.h - 2, CANVAS.h - 1]) assert.equal(valueAt(mask, x, y), 0, `${[x, y]}`);
  assert.equal(valueAt(mask, 3, 3), 255);
  page.stop();
});

test('同一处来回改十趟：别处一格不变，边不越来越宽；打开、圈着、放下，图里什么都没写', async () => {
  const { page, screen, it } = start(CANVAS, FRAMES.歪五度);
  const [l, t, r, b] = page.draft.ground().bounds, middle = [(l + r) / 2, (t + b) / 2], radius = (Math.min(r - l, b - t) * 0.4) / 2, { zoom } = it.camera.get();
  await page.tap(screen(middle));
  const was = copy(page.draft.ring()), soft = ({ data }) => data.reduce((n, v) => n + (v > 0 && v < 255), 0), widths = [];
  for (let n = 0; n < 10; n += 1) for (const way of [1, -1]) {
    const at = screen([middle[0] + radius + (way < 0 ? 30 / zoom : 0), middle[1]]);
    await page.drag([at, [at[0] + way * 15, at[1]], [at[0] + way * 30, at[1]]]);
    if (way < 0) widths.push(soft(page.draft.ring().mask));
  }
  assert.equal(page.draft.steps().undo, true);
  assert.ok(widths.at(-1) < widths[1] * 1.15, `半透的格子：${widths}`);
  const now = copy(page.draft.ring());
  assert.ok(unlike(now, was));
  for (let y = 0; y < CANVAS.h; y += 1) for (let x = 0; x < CANVAS.w; x += 1) {
    const p = geometry.through(page.draft.ground().plane.map, [x + 0.5, y + 0.5]);
    if (p[0] < middle[0] - radius * 0.7) assert.equal(valueAt(now, x, y), valueAt(was, x, y), `${[x, y]}`);
  }
  it.desk.hold({});
  assert.ok(page.draft.ring() === null);
  assert.deepEqual(it.acts, []);
  page.stop();
});

test('放大了，一下就拖到屏幕边上停住：一动不动画面也接着挪，线一直在手底下；停在中间的不挪', async () => {
  for (const [at, moves] of [[[995, 400], true], [[700, 400], false]]) {
    const { page, it } = start(CANVAS, undefined), { camera } = it;
    camera.zoomTo(camera.get().zoom * 4, [500, 350]);
    const from = [400, 300], first = camera.get(), corner = camera.fromScreen(from);
    page.down(from);
    await page.rest();
    page.hands.move({ pointerId: 1 }, at); // 只来这一下，以后手不动
    const count = page.frames(40), now = camera.get();
    assert.equal(count === 40, moves, `${at} 走了 ${count} 帧`);
    assert.equal(now.x < first.x - 30, moves, `${at}：${first.x} → ${now.x}`);
    assert.equal(now.zoom, first.zoom);
    const { box } = page.hands.tugging().what, hand = camera.fromScreen(at);
    [...corner, ...hand].forEach((v, i) => assert.ok(Math.abs(box[i] - v) < 1e-6, `${box} 该是 ${[corner, hand]}`));
    page.up(at);
    await page.rest();
    const stopped = camera.get();
    page.frames(10);
    assert.deepEqual(camera.get(), stopped, '松手就停');
    page.stop();
  }
});

/* ---- 一步一步 ---- */

test('随机混着点、拖、加、减、挪、大小、反过来：每一步都撤得回、重做得回，一格不差；存得成多边形的只有没改过形状的', async () => {
  const { seen, hit } = counter();
  for (let round = 0; round < ROUNDS; round += 1) {
    const r = random(FROM + round), canvas = { w: 200 + r.int(300), h: 160 + r.int(240) };
    const frame = r.pick([undefined, undefined, { pose: { turn: r.int(4), mirror: true } }, { box: { at: [20, 20], size: [canvas.w - 50, canvas.h - 50], tilt: r.pick([0, 6, -12]) } }]);
    const { page, it } = start(canvas, frame), why = `种子 ${FROM + round}`, { draft } = page;
    const any = () => { const [l, t, a, b] = draft.ground().bounds; return it.camera.toScreen([l + r.next() * (a - l), t + r.next() * (b - t)]); };
    /** 线上随便一点，屏幕上的。 */
    const onLine = () => { const [line] = linesOf(draft.ring().mask); if (!line) return any(); const i = r.int(line.length / 2) * 2; return it.camera.toScreen(draft.ground().toPlane([line[i], line[i + 1]])); };
    const snaps = [null], facts = [];
    const look = () => { const ring = draft.ring(); return ring && { ...copy(ring), size: ring.size, area: ring.area, live: ring.live, off: ring.off }; };
    for (let n = 0; n < 14; n += 1) {
      const what = draft.ring() ? r.pick(['tap', 'box', 'add', 'sub', 'tapAdd', 'tapSub', 'edge', 'edge', 'edge', 'shift', 'big', 'big', 'small', 'small', 'flip']) : r.pick(['tap', 'box']);
      const mode = { add: 'add', tapAdd: 'add', sub: 'sub', tapSub: 'sub' }[what] ?? null;
      if (mode) draft.light(mode);
      const before = draft.ring();
      if (what.startsWith('tap')) await page.tap(any());
      else if (what === 'box' || what === 'add' || what === 'sub') await page.drag([any(), any(), any()]);
      else if (what === 'edge') { const at = onLine(); await page.drag([at, [at[0] + 20 - r.int(40), at[1] + 9], [at[0] + 90 - r.int(180), at[1] + 90 - r.int(180)]]); }
      else if (what === 'shift') await draft.shift([r.int(30) - 15, r.int(30) - 15]);
      else if (what === 'flip') draft.turn(draft.invert);
      else draft.turn(() => draft.resize(what === 'big' ? 1 : -1));
      await page.rest();
      if (draft.mode()) draft.dark();
      if (draft.ring() === before) continue; // 没圈成、没变化：不算一步
      hit(what);
      const now = look();
      assert.ok(now.data.every?.((v) => v >= 0), why);
      assert.equal(now.w === 0, false, `${why}：空的不该收下`);
      if (now.area) { hit('存得成多边形'); assert.ok(now.area.length >= 3 && now.area.length <= 200, why); }
      snaps.push(now);
      facts.push(what);
    }
    const check = (i) => {
      alike(look(), snaps[i], `${why}：第 ${i} 步（${facts[i - 1]}）`);
      if (snaps[i]) assert.deepEqual([look().size, look().area, look().live, look().off], [snaps[i].size, snaps[i].area, snaps[i].live, snaps[i].off], `${why}：第 ${i} 步`);
    };
    for (let pass = 0; pass < 2; pass += 1) {
      for (let i = snaps.length - 2; i >= 0; i -= 1) { assert.ok(it.desk.hand.get().tool === 'area' && draft.back('undo'), why); await page.rest(); check(i); }
      assert.deepEqual([empty(page), draft.steps().undo], [true, false], why);
      for (let i = 1; i < snaps.length; i += 1) { assert.ok(draft.back('redo')); await page.rest(); check(i); }
      assert.equal(draft.steps().redo, false);
    }
    page.stop();
  }
  if (ROUNDS >= 24) allHit(seen, 3);
});

test('大一圈从哪一张起：一步步退出来的，和手边留着的那张一样；连着按几下和一下一下按一样', async () => {
  const grown = async (between) => {
    const { page, screen, plane } = start(CANVAS, undefined), { draft } = page, at = screen([plane.w / 2, plane.h / 2]);
    await page.tap(at);
    await page.drag([screen([plane.w / 2 + 0.2 * plane.h, plane.h / 2]), [at[0] + 180, at[1]], [at[0] + 220, at[1] + 20]]);
    draft.turn(() => draft.resize(1));
    draft.turn(() => draft.resize(1));
    await page.rest();
    await between(page);
    draft.turn(() => draft.resize(-1));
    draft.turn(() => draft.resize(-1));
    draft.turn(() => draft.resize(1));
    await page.rest();
    const out = copy(draft.ring());
    page.stop();
    return out;
  };
  const kept = await grown(async () => {});
  // 撤到底再重做回来：留着的那张丢了，要从账上退出来。
  const stepped = await grown(async ({ draft, rest }) => { for (const way of ['undo', 'undo', 'undo', 'undo', 'redo', 'redo', 'redo', 'redo']) draft.back(way); await rest(); });
  alike(stepped, kept, '退出来的');
});

/* ---- 先后 ---- */

/** 等着人给答案的点选。 */
function slowPick() {
  const asked = [];
  const pick = (one) => new Promise((give) => asked.push({ ...one, give }));
  return { asked, pick };
}
const settle = async (page) => { for (let i = 0; i < 5; i += 1) await new Promise((done) => setImmediate(done)); await page.rest(); };

test('点一下要等的：后点的算数，先点的晚到了作废；又动了别的、放下了也作废；等着的时候还能拖、能按', async () => {
  const { asked, pick } = slowPick(), { page, screen, it } = start(CANVAS, undefined, { pick }), { draft } = page;
  const square = (x, y) => ({ points: [[x - 50, y - 50], [x + 50, y - 50], [x + 50, y + 50], [x - 50, y + 50]] });
  await page.tap(screen([300, 300]));
  assert.deepEqual([empty(page), draft.asking().mode, draft.asking().p.map(Math.round)], [true, null, [300, 300]]);
  await page.tap(screen([800, 500]));
  assert.equal(asked.length, 2);
  assert.deepEqual([asked[0].signal.aborted, asked[1].signal.aborted], [true, false], '前一次的收到了「不用了」');
  asked[1].give(square(800, 500));
  await settle(page);
  assert.ok(page.has(800, 500) && !page.has(300, 300));
  const second = copy(draft.ring());
  asked[0].give(square(300, 300));
  await settle(page);
  alike(copy(draft.ring()), second, '先点的晚到，不许换掉');
  // 等着的时候拖了一个框：那一次点按作废。
  await page.tap(screen([300, 300]));
  assert.ok(draft.asking());
  await page.drag([[100, 100], [130, 130], [200, 200]].map(([x, y]) => screen([x, y])));
  const framed = copy(draft.ring());
  assert.ok(unlike(framed, second));
  assert.deepEqual([asked[2].signal.aborted, draft.asking()], [true, null]);
  asked[2].give(square(300, 300));
  await settle(page);
  alike(copy(draft.ring()), framed, '拖过以后才到的');
  // 等着的时候按了「大一圈」、撤销、放下，也都作废。
  for (const go of [() => draft.turn(() => draft.resize(1)), () => draft.back('undo'), () => it.desk.hold({})]) {
    it.desk.hold({ tool: 'area' });
    await page.drag([[100, 100], [130, 130], [200, 200]].map(([x, y]) => screen([x, y])));
    await page.tap(screen([600, 600]));
    go();
    await page.rest();
    const now = copy(draft.ring());
    asked.at(-1).give(square(600, 600));
    await settle(page);
    alike(copy(draft.ring()), now, String(go));
    draft.clear();
  }
  // 先点的先到、后点的还没到：还在等后点的那一处。
  it.desk.hold({ tool: 'area' });
  await page.tap(screen([300, 300]));
  await page.tap(screen([800, 500]));
  asked.at(-2).give(square(300, 300));
  await settle(page);
  assert.deepEqual([empty(page), draft.asking()?.p.map(Math.round)], [true, [800, 500]]);
  // 到了、还排着队没换上，又点了别处：也作废。
  let free;
  draft.turn(() => new Promise((done) => { free = done; }));
  asked.at(-1).give(square(800, 500));
  for (let i = 0; i < 3; i += 1) await new Promise((done) => setImmediate(done));
  draft.forget();
  free();
  await settle(page);
  assert.ok(draft.ring() === null, '排着队的时候作废了的，不许换上');
  // 没认出来：手上空着的就地放一个圆，说一句。
  it.desk.hold({ tool: 'area' });
  await page.tap(screen([600, 600]));
  asked.at(-1).give(null);
  await settle(page);
  assert.deepEqual([empty(page), page.has(600, 600), it.said.at(-1)], [false, true, '没认出来，先放个圆，拖边改']);
  page.stop();
});

test('只认按下的那一根手指；第二根下来、系统收走，这一下不算，线回到原样；一帧还没画就松手的照样算', async () => {
  const { page, screen, plane } = start(CANVAS, undefined), { draft, hands } = page, at = screen([plane.w / 2, plane.h / 2]);
  await page.tap(at);
  const was = copy(draft.ring()), edge = screen([plane.w / 2 + 0.2 * plane.h, plane.h / 2]), steps = JSON.stringify(draft.steps());
  const half = () => { page.down(edge, 7); page.move([edge[0] + 20, edge[1]], 7); page.move([edge[0] + 40, edge[1]], 7); assert.equal(hands.tugging().what.do, 'edge'); };
  half();
  assert.equal(hands.owns(8), false);
  page.move([edge[0] + 300, edge[1] + 300], 8); // 别的手指挪，不关它的事
  assert.equal(hands.cancel(), true); // 第二根下来
  assert.equal(hands.tugging(), null);
  page.up([edge[0] + 40, edge[1]], 7);
  await page.rest();
  alike(copy(draft.ring()), was, '第二根手指');
  half();
  page.up([edge[0] + 40, edge[1]], 7, false);
  await page.rest();
  alike(copy(draft.ring()), was, '系统收走');
  assert.equal(JSON.stringify(draft.steps()), steps);
  // 快得一帧都没画。
  hands.down({ pointerId: 7 }, edge);
  hands.move({ pointerId: 7 }, [edge[0] + 40, edge[1]]);
  hands.up({ pointerId: 7 }, [edge[0] + 40, edge[1]], true);
  await page.rest();
  assert.ok(unlike(copy(draft.ring()), was), '快的一下没算');
  page.stop();
});

/** 假的后台线程：真的算，`hold` 时先不答。 */
class Thread {
  waiting = [];
  postMessage(message) {
    const { n, asked } = structuredClone(message);
    this.waiting.push(() => doing(asked).then((done) => this.onmessage({ data: { n, done: structuredClone(done) } })));
    if (!this.held) setImmediate(() => this.flush());
  }
  flush() { for (const go of this.waiting.splice(0)) go(); }
  terminate() { this.gone = true; }
}

test('算着的时候：线照松手那一刻画着，排着的一件件来；放下了，晚到的不许把圈放回来', async () => {
  const thread = new Thread(), { page, screen, plane, it } = start(CANVAS, undefined, { backstage: createBackstage(() => thread) }), { draft, hands } = page, at = screen([plane.w / 2, plane.h / 2]);
  await page.tap(at);
  const edge = screen([plane.w / 2 + 0.2 * plane.h, plane.h / 2]), one = copy(draft.ring());
  thread.held = true;
  page.down(edge);
  page.move([edge[0] + 40, edge[1]]);
  page.up([edge[0] + 50, edge[1]]);
  const drawn = hands.tugging();
  assert.deepEqual(drawn.now, [edge[0] + 50, edge[1]], '松手以后还画着最后那一刻');
  page.move([edge[0] + 200, edge[1]]);
  assert.deepEqual(hands.tugging().now, [edge[0] + 50, edge[1]], '松手以后线不许自己动');
  alike(copy(draft.ring()), one, '还没算完，手上的还是原来那一圈');
  draft.turn(() => draft.resize(1));
  draft.back('undo');
  thread.held = false;
  thread.flush();
  await page.rest();
  assert.equal(hands.tugging(), null);
  const pulled = copy(draft.ring());
  assert.ok(unlike(pulled, one));
  assert.equal(draft.steps().redo, true, '大一圈做了又撤了');
  thread.held = true;
  draft.turn(() => draft.resize(1));
  it.desk.hold({});
  thread.held = false;
  thread.flush();
  await settle(page);
  assert.deepEqual([empty(page), draft.steps(), it.desk.hand.get().tool], [true, { undo: false, redo: false }, null]);
  // 再拿起来是新的一回，照样能用。
  it.desk.hold({ tool: 'area' });
  await page.tap(at);
  alike(copy(draft.ring()), one, '新的一回');
  page.stop();
});

test('后台线程起不来、算到一半没了：在页面里接着算，结果一样，不会没反应', async () => {
  const run = async (start_) => {
    const { page, screen, plane } = start(CANVAS, undefined, { backstage: createBackstage(start_) }), { draft } = page, at = screen([plane.w / 2, plane.h / 2]);
    await page.tap(at);
    draft.turn(() => draft.resize(1));
    await page.rest();
    const out = copy(draft.ring());
    page.stop();
    return out;
  };
  const good = await run(() => new Thread());
  alike(await run(null), good, '没有线程');
  alike(await run(() => { throw new Error('不许起'); }), good, '一起就报错');
  class Dies extends Thread { postMessage() { setImmediate(() => this.onerror({ preventDefault() {} })); } }
  alike(await run(() => new Dies()), good, '算着算着没了');
  class Refuses extends Thread { postMessage() { throw new Error('送不进去'); } }
  alike(await run(() => new Refuses()), good, '送不进去');
});
