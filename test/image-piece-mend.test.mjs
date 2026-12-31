// 改背景露出来的边（area-mend.ts、selection.ts、knobs.ts）：铺在照片上的一张小图，圈钉在照片上。拿到手上的是照片露着的那一块，和改抠过的照片一个样；写回去的是小图自己的圈。
import assert from 'node:assert/strict';
import test from 'node:test';
import { BufferError } from '../plugin/lib/errors.mjs';
import * as geometry from '../plugin/lib/image/frame.mjs';
import { knobsOf } from '../vendor/open-artifacts/packages/image-editor/src/knobs.ts';
import { greyPng } from '../vendor/open-artifacts/packages/image-editor/src/area-png.ts';
import { at as cellsAt } from './support/image-area-look.mjs';
import { areaWorld } from './support/image-area-desk.mjs';
import { until } from './support/image-desk.mjs';
import { randomFrame } from './support/frame-rounds.mjs';
import { png } from './support/image-fake.mjs';
import { random } from './support/random.mjs';

const [W, H] = [900, 600], [L, T, R, B] = [300, 150, 600, 450]; // 主体是一个框
const steps = ({ layers }) => layers.steps().undo?.id ?? null;
const inside = ([x, y]) => x >= L && x < R && y >= T && y < B;

/** 背景铺好了、主体露着的一页。`kind`：圈是一张蒙版，还是一圈点；`own`：圈着小图自己。 */
async function backed(t, { kind = 'pixels', own = false } = {}) {
  const world = await areaWorld(t), { page, layers } = world, plain = page.pixels();
  const { key } = await layers.upload(new Blob([png({ w: 300, h: 200, data: Uint8Array.from({ length: 300 * 200 * 4 }, (_, i) => [30, 160, (i >> 4) & 127, 255][i % 4]) })]));
  const data = Uint8Array.from({ length: W * H }, (_, i) => (inside([i % W, Math.floor(i / W)]) ? 255 : 0));
  const ring = kind === 'pixels' ? { type: 'pixels', px: (await layers.upload(new Blob([await greyPng({ at: [0, 0], w: W, h: H, data }, [0, 0, W, H])]), { as: 'mask' })).key, of: [W, H], box: [0, 0, W, H] }
    : { type: 'polygon', points: [[L, T], [R, T], [R, B], [L, B]] };
  await page.desk.act({ do: 'add', layer: 'back', data: { kind: 'picture', name: '背景', px: key, of: [300, 200], at: [-45, -30], size: [990, 660], area: { ...ring, feather: 2, invert: true, ...(own ? { about: [{ layer: 'back' }] } : {}) } } });
  await page.calm();
  await page.settled();
  return { ...world, plain, was: page.layerOf('back'), step: steps(world) };
}
async function opened(page) {
  page.mend.open('back');
  await until(() => page.draft.ring(), '圈一直没拿到手上');
  await page.rest();
  await page.settled();
}
const turn = async (page, way) => { page.draft.turn(way); await page.rest(); };
const done = async (page) => { page.mend.done(); await page.calm(); await page.settled(); };

test('改背景的圈：背景先收起来、照片整张显着；手上拿的是主体那一块，不反着；什么都没改就完成，一步不多', async (t) => {
  for (const kind of ['pixels', 'polygon']) {
    const world = await backed(t, { kind }), { page, plain, was, step } = world, before = page.pixels();
    assert.ok(!before.equals(plain));
    await opened(page);
    assert.ok(page.pixels().equals(plain), '照片该整张显着');
    const ring = page.draft.ring(), { at: [x, y], w, h } = ring.mask, { cell } = ring;
    assert.deepEqual([ring.invert, [x, y, x + w, y + h].map((v) => v * cell), page.mend.now()], [false, [L, T, R, B], { layer: 'back', photo: true, over: true }]);
    await done(page);
    assert.deepEqual([page.layerOf('back'), steps(world), page.mend.now()], [was, step, null]);
    assert.ok(page.pixels().equals(before));
  }
});

test('大一圈、加一块再完成：一步；多出来的地方露照片；羽化、圈着谁、大小位置都不动；撤一下回到原样', async (t) => {
  const world = await backed(t), { page, whole, was, step, plain } = world, before = page.pixels();
  await opened(page);
  await page.drag([[R - 40, T + 40], [R + 60, T + 90], [R + 120, T + 160]], () => {}, { shiftKey: true });
  await turn(page, () => page.draft.resize(1));
  const ring = page.draft.ring();
  assert.ok(page.pixels().equals(plain), '改的时候一直看着整张照片');
  assert.equal(steps(world), step, '没按完成就写了');
  await done(page);
  const now = page.layerOf('back');
  assert.deepEqual({ ...now, area: null }, { ...was, area: null });
  assert.deepEqual([now.area.type, now.area.invert, now.area.feather, now.area.about], ['pixels', true, 2, was.area.about]);
  assert.deepEqual(await cellsAt(page.masks, now.area), cellsAt.ring(ring), '写进文件的和手上的不是同一份');
  const seen = page.pixels();
  assert.ok(seen.equals(await whole()) && !seen.equals(before));
  const dot = (from, x, y) => [...from.subarray((y * W + x) * 4, (y * W + x) * 4 + 4)];
  assert.deepEqual(dot(seen, R + 80, T + 100), dot(plain, R + 80, T + 100), '加进来的那一块露着照片');
  assert.deepEqual(dot(seen, 40, 40), dot(before, 40, 40), '远处还是背景');
  assert.deepEqual([page.desk.under([R + 80, T + 100])[0], page.desk.under([40, 40])[0]], ['photo', 'back']);
  page.desk.undo();
  await page.calm();
  await page.settled();
  assert.deepEqual(page.layerOf('back'), was);
  assert.ok(page.pixels().equals(before));
});

test('取消：只退圈，中间拨过的羽化留着；反过来只记一下，再反回来不多一步', async (t) => {
  const world = await backed(t), { page, whole, was } = world;
  await opened(page);
  await turn(page, () => page.draft.resize(1));
  await page.desk.act({ do: 'set', layer: 'back', set: { 'area.feather': 9 } });
  await page.calm();
  page.mend.cancel();
  await page.settled();
  assert.deepEqual([page.layerOf('back').area, page.mend.now()], [{ ...was.area, feather: 9 }, null]);
  assert.ok(page.pixels().equals(await whole()));
  const count = page.sending.count, step = steps(world);
  await opened(page);
  await turn(page, page.draft.invert);
  await turn(page, page.draft.invert);
  await done(page);
  assert.equal(steps(world), step);
  await opened(page);
  await turn(page, page.draft.invert);
  await done(page);
  const { invert, ...area } = { ...was.area, feather: 9 };
  assert.deepEqual([invert, page.layerOf('back').area, page.sending.count], [true, area, count], '主体那一块换成背景，蒙版不用再交');
  assert.ok(page.pixels().equals(await whole()));
});

test('改着背景的圈，写入被拒：圈回到手上，改着的还是那张背景；再按完成，写进去的是小图自己那一圈', async (t) => {
  const world = await backed(t), { page, it, whole, was, step, plain } = world;
  await opened(page);
  await turn(page, () => page.draft.resize(1));
  const ring = page.draft.ring(), cells = cellsAt.ring(ring), sent = page.sending.count;
  it.fake.once('act', new BufferError('too_large', '这张图太大了'), (body) => Boolean(body.set?.area));
  await done(page);
  assert.equal(page.sending.count, sent + 1);
  assert.ok(page.said.includes('这张图太大了'));
  assert.deepEqual([page.layerOf('back'), steps(world)], [was, step], '账上该还是原来的圈');
  assert.deepEqual([page.mend.now(), page.draft.opened(), page.desk.hand.get().tool, page.desk.hand.get().picked?.id], [{ layer: 'back', photo: true, over: true }, 'back', 'area', 'back']);
  assert.deepEqual([page.draft.ring().invert, cellsAt.ring(page.draft.ring())], [false, cells], '手上的还是主体那一块');
  assert.ok(page.pixels().equals(plain), '背景还收着，照片整张显着');
  await done(page);
  const { area } = page.layerOf('back');
  assert.deepEqual([area.invert, area.about, await cellsAt(page.masks, area), page.mend.now()], [true, was.area.about, cells, null]);
  assert.ok(page.pixels().equals(await whole()));
});

test('羽化那根：圈钉在照片上的小图有，圈着自己的、没圈的没有；拨到多少就是多少，一下是一步', async (t) => {
  const { page, was, whole } = await backed(t), mine = await backed(t, { own: true });
  const ids = (layer) => knobsOf(layer, null, W).map(({ control }) => control.id);
  assert.deepEqual([ids(was), ids(mine.was), ids({ ...was, area: undefined })], [['size', 'opacity', 'area.feather'], ['size', 'opacity'], ['size', 'opacity']]);
  const { control, set } = knobsOf(was, null, W).at(-1);
  assert.deepEqual([control.min, control.max, control.step, control.value, set(12)], [0, 200, 1, 2, { 'area.feather': 12 }]);
  await page.desk.act({ do: 'set', layer: 'back', set: set(12) });
  await page.calm();
  await page.settled();
  assert.deepEqual(page.layerOf('back').area, { ...was.area, feather: 12 });
  assert.ok(page.pixels().equals(await whole()));
});

test('改着的时候，图层名单上背景还是「显示着」：勾说的是人藏没藏；这时点它真的藏起来', async (t) => {
  const { page } = await backed(t), { desk } = page;
  await opened(page);
  assert.deepEqual([desk.sight.list(desk.docs()).map(({ id }) => id), desk.layer('back').hidden], [['back', 'photo'], undefined]);
  await desk.act({ do: 'hide', layer: 'back', hidden: !desk.layer('back').hidden }); // 名单上那颗就是这么写的
  await page.calm();
  assert.equal(page.layerOf('back').hidden, true);
  page.mend.cancel();
  await page.settled();
  assert.deepEqual([page.layerOf('back').hidden, page.layerOf('back').opacity], [true, undefined]);
});

test('裁过、转过、拉正过的图上改背景的边：照样先收起来，画着的、写进文件的是同一份', async (t) => {
  let [seed, tried] = [1_096_000, 0];
  while (tried < 6) {
    const frame = randomFrame(random(seed += 1), { w: W, h: H, kind: 'png' }, { calm: true });
    const { w, h } = geometry.planeOf({ v: 1, src: 'a'.repeat(64), kind: 'png', space: 'srgb', w: W, h: H }, frame);
    if (!frame.box || frame.fill === 'blur' || w * h > 600_000 || Math.max(w, h) > 2400) continue; // 太大的眼前看不全；糊的底照看着的那一档做，和写进文件的本来就差一点
    const { page, layers, it, id, again, whole } = await backed(t), why = `种子 ${seed}：${JSON.stringify(frame)}`;
    await it.buffer.write(id, [{ op: 'set', path: 'frame', data: frame }], { actor: 'agent', session: 's1' });
    await again();
    await page.settled();
    if (!page.sight.box(layers.docs(), 'photo')) continue;
    const before = page.pixels();
    assert.ok(before.equals(await whole()), why);
    await opened(page);
    assert.equal(page.draft.ring().invert, false, why);
    const size = page.draft.ring().size;
    await turn(page, () => page.draft.resize(1));
    const ring = page.draft.ring();
    assert.ok(ring.size > size, why);
    await done(page);
    const { area } = page.layerOf('back');
    assert.deepEqual([area.invert, await cellsAt(page.masks, area)], [true, cellsAt.ring(ring)], why);
    assert.ok(page.pixels().equals(await whole()), why);
    page.desk.undo();
    await page.calm();
    await page.settled();
    assert.ok(page.pixels().equals(before), why);
    tried += 1;
  }
});
