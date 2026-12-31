// 改背景露出来的边（area-mend.ts、selection.ts、knobs.ts）：铺在照片上的一张小图，圈钉在照片上。拿到手上的是照片露着的那一块，和改抠过的照片一个样；写回去的是小图自己的圈。
import assert from 'node:assert/strict';
import test from 'node:test';
import { knobsOf } from '../vendor/open-artifacts/packages/image-editor/src/knobs.ts';
import { greyPng } from '../vendor/open-artifacts/packages/image-editor/src/area-png.ts';
import { at as cellsAt } from './support/image-area-look.mjs';
import { areaWorld } from './support/image-area-desk.mjs';
import { until } from './support/image-desk.mjs';
import { png } from './support/image-fake.mjs';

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
    assert.deepEqual([ring.invert, [x, y, x + w, y + h].map((v) => v * cell), page.mend.now()], [false, [L, T, R, B], { layer: 'back', photo: true }]);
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
