// 裁剪那一屏的模糊垫底和边上的颜色照哪一份像素、切哪一块（crop-frame.ts）；舞台什么时候给新的一份（stage.ts 的 small）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createCropFrame } from '../vendor/open-artifacts/packages/image-editor/src/crop-frame.ts';
import { imageWorld, openPage } from './support/image-desk.mjs';
import { picture } from './support/image-fake.mjs';

/* ---- 舞台 ---- */

test('舞台的小样：像素和台面没换就原样还交来的那一份；到了像素、改了东西才重取', async (t) => {
  const it = await imageWorld(t, { 'a.png': picture(600, 300) }), { layers, again, id } = await it.open('a.png');
  const page = openPage(layers);
  t.after(() => page.stop());
  await page.settled();
  const first = page.stage.small(192);
  assert.equal(page.stage.small(192, first), first, '什么都没变');
  page.stage.arrived(); // 有像素到了：舞台说不清换了哪些，重取一份
  const second = page.stage.small(192, first);
  assert.notEqual(second, first);
  assert.deepEqual(second.block, first.block);
  assert.equal(page.stage.small(192, second), second);
  await it.buffer.write(id, [{ op: 'set', path: 'layers/dim', data: { kind: 'adjust', name: '反相', by: 'agent', place: { in: null, ord: '5' }, adjust: { type: 'invert' } } }], { actor: 'agent', session: 's1' });
  await again();
  await page.settled();
  const third = page.stage.small(192, second);
  assert.notEqual(third, second);
  assert.notDeepEqual(third.block, second.block);
});

/* ---- 垫底 ---- */

/**
 * 只有裁剪那一屏是真的。舞台的小样是假的：`pixels(批次)` 换一批像素，`pixels(null)` 是还没到齐。
 * 小样 8 × 4 个点，一个点记着自己在哪、是哪一批，所以糊的那一下看得出切的是哪一批的哪一块。
 */
function bed(t) {
  const state = { peek: false, tool: null, holding: null, quad: null, line: null, along: null, lit: false };
  const it = { state, rect: [0, 0, 4, 4], tilt: 'a', trial: null, soft: [] };
  const element = () => ({
    style: {}, dataset: {}, append() {}, prepend() {}, remove() {}, setAttribute() {}, toggleAttribute() {},
    getContext() {
      const node = this;
      return { putImageData(image) { node.data = image.data; }, getImageData: () => ({ data: node.data }) };
    },
  });
  const page = { createElement: element, createElementNS: element, defaultView: {} };
  const was = Object.getOwnPropertyDescriptor(globalThis, 'ImageData');
  globalThis.ImageData = class { constructor(data) { this.data = data; } };
  t.after(() => (was ? Object.defineProperty(globalThis, 'ImageData', was) : delete globalThis.ImageData));
  let batch = 0, stamp = 0, taken = 0;
  const block = () => ({ w: 8, h: 4, data: new Uint8ClampedArray(Array.from({ length: 32 }, (_, i) => [(i % 8) * 10, Math.floor(i / 8) * 10, batch, 255]).flat()) });
  it.pixels = (next) => { batch = next; stamp += 1; };
  it.pixels(100);
  const frame = createCropFrame({
    crop: {
      on: () => true, live: () => false, state: { get: () => state },
      table: () => ({ plane: { key: it.tilt, w: 8, h: 4, shot: [0, 0, 8, 4] }, photo: [[0, 0], [8, 0], [8, 4], [0, 4]] }),
      rect: () => it.rect, whole: () => it.rect,
      look: () => ({ fill: 'blur', pad: [0, 0, 0, 0], round: 0, tilt: 0, out: { w: 4, h: 4 } }),
    },
    desk: { camera: { boxToScreen: (box) => box, toScreen: (point) => point }, touch: false, paper: () => ({ kind: 'png' }), docs: () => docs, trial: () => it.trial, sight: {} },
    stage: { ...element(), ownerDocument: page, clientWidth: 100, clientHeight: 100 }, over: element(), canvas: element,
    small: (_, had) => {
      if (batch === null) return null;
      if (had?.stamp === stamp) return had;
      taken += 1;
      return { k: 1, block: block(), stamp };
    },
    pieces: { color: () => ({ space: 'srgb', paint: (pixels) => pixels }) },
    core: { soft: (data, w, h) => (it.soft.push({ from: [data[0] / 10, data[1] / 10, w, h], batch: data[2] }), { w, h, data }) },
  });
  const docs = new Map();
  it.draw = () => frame.draw();
  it.tone = () => frame.tone();
  it.taken = () => taken;
  /** 眼下的底是照哪一批的哪一块糊的。 */
  it.shown = () => it.soft.at(-1);
  return it;
}
const HELD = { id: 'frame', set: {}, held: true };

test('同一份文档，像素换了（照片清楚了、字到了）：底和边上的颜色跟着换；没换的不重糊', (t) => {
  const it = bed(t);
  it.draw();
  const tone = it.tone();
  assert.deepEqual(it.shown(), { from: [0, 0, 4, 4], batch: 100 });
  it.draw();
  assert.deepEqual([it.soft.length, it.taken()], [1, 1], '什么都没变');
  it.pixels(200);
  it.draw();
  assert.deepEqual(it.shown(), { from: [0, 0, 4, 4], batch: 200 });
  assert.notEqual(it.tone(), tone);
});

test('拖着框（台面没换）：照现在的框切；手还按着，新像素到了也跟上', (t) => {
  const it = bed(t);
  it.draw();
  it.trial = HELD;
  it.rect = [2, 1, 6, 4];
  it.draw();
  assert.deepEqual(it.shown(), { from: [2, 1, 4, 3], batch: 100 });
  it.pixels(200);
  it.draw();
  assert.deepEqual(it.shown(), { from: [2, 1, 4, 3], batch: 200 });
});

test('拨尺子（手按着、台面也在换）不重取：底还是原来切的那一块；松了手取新的、照新的框切', (t) => {
  const it = bed(t);
  it.draw();
  it.rect = [1, 0, 5, 4];
  it.draw();
  it.trial = HELD;
  [it.tilt, it.rect] = ['b', [3, 1, 7, 3]];
  it.pixels(200);
  it.draw();
  assert.deepEqual([it.shown(), it.taken()], [{ from: [1, 0, 4, 4], batch: 100 }, 1]);
  it.trial = null;
  it.draw();
  assert.deepEqual(it.shown(), { from: [3, 1, 4, 2], batch: 200 });
});

test('换了角度、新的还没到：底还是原来切的那一块，不是拿新的框去切旧的样', (t) => {
  const it = bed(t);
  it.draw();
  [it.tilt, it.rect] = ['b', [3, 1, 7, 3]];
  it.pixels(null);
  it.draw();
  assert.deepEqual(it.shown(), { from: [0, 0, 4, 4], batch: 100 });
  it.pixels(200);
  it.draw();
  assert.deepEqual(it.shown(), { from: [3, 1, 4, 2], batch: 200 });
});

test('看原来的那一会儿台面上摆的不是算的那一张：不照它取样', (t) => {
  const it = bed(t);
  it.draw();
  const tone = it.tone();
  it.state.peek = true;
  it.tilt = 'original';
  it.pixels(200);
  assert.deepEqual([it.tone(), it.taken()], [tone, 1]);
  it.state.peek = false;
  it.tilt = 'a';
  it.draw();
  assert.deepEqual(it.shown(), { from: [0, 0, 4, 4], batch: 200 });
});
