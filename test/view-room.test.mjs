// 看效果时视角怎么动（whiteboard-editor/src/lib/room.ts）：看得全就不动；看不全只缩不放、尽量少动，不压在工具栏和气泡下面。
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const hooks = registerHooks({
  resolve(name, context, next) {
    const match = /^@openartifactsai\/([^/]+)(?:\/(.+))?$/.exec(name);
    if (!match) return next(name, context);
    return next(new URL(`../vendor/open-artifacts/packages/${match[1]}/src/${match[2] ?? 'index'}.ts`, import.meta.url).href, context);
  },
});
const { bringIntoSight, onScreen, crosses } = await import('../vendor/open-artifacts/packages/whiteboard-editor/src/lib/room.ts');
hooks.deregister();

const insets = { left: 16, top: 56, right: 16, bottom: 88 };
const mac = { width: 1200, height: 680, insets, card: { left: 8, top: 56, right: 338, bottom: 580 } };
const phone = { width: 390, height: 792, insets, card: { left: 8, top: 274, right: 382, bottom: 696 } };
const inSight = (area, camera, surface) => {
  const at = onScreen(camera, area);
  return at.left >= 15 && at.top >= 55 && at.right <= surface.width - 15 && at.bottom <= surface.height - 87 && !crosses(at, surface.card);
};

test('看得全就不动', () => {
  assert.equal(bringIntoSight({ x: 400, y: 100, w: 300, h: 300 }, { x: 0, y: 0, zoom: 1 }, mac), null);
  assert.equal(bringIntoSight({ x: 50, y: 60, w: 100, h: 100 }, { x: 0, y: 0, zoom: 1 }, { ...phone, card: null }), null);
});

test('放得下就只平移，不放大也不缩小，只挪够用的距离', () => {
  const area = { x: 1100, y: 100, w: 300, h: 300 };
  const camera = bringIntoSight(area, { x: 0, y: 0, zoom: 1 }, mac);
  assert.deepEqual(camera, { x: 1400 - 1184, y: 0, zoom: 1 });
});

test('放不下就缩到刚好，几种大小都看得全', () => {
  for (const surface of [mac, phone]) for (const area of [{ x: -200, y: -100, w: 1100, h: 1100 }, { x: 0, y: 0, w: 4400, h: 160 }, { x: 0, y: 0, w: 100, h: 3000 }, { x: 10, y: 300, w: 200, h: 100 }]) {
    const from = { x: 0, y: 0, zoom: 0.6 };
    const camera = bringIntoSight(area, from, surface) ?? from;
    assert.ok(camera.zoom <= 0.6);
    assert.ok(inSight(area, camera, surface), JSON.stringify({ area, at: onScreen(camera, area) }));
  }
});

test('缩到头还放不下：摆在正中', () => {
  const camera = bringIntoSight({ x: 0, y: 0, w: 40000, h: 100 }, { x: 0, y: 0, zoom: 1 }, phone);
  const at = onScreen(camera, { x: 0, y: 0, w: 40000, h: 100 });
  assert.equal(Math.round((at.left + at.right) / 2), 195);
});

test('再看一次就不动了', () => {
  for (const surface of [mac, phone]) {
    const area = { x: -300, y: 50, w: 1500, h: 900 };
    assert.equal(bringIntoSight(area, bringIntoSight(area, { x: 0, y: 0, zoom: 1 }, surface), surface), null);
  }
});
