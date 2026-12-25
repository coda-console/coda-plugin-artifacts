// 看手机版（html-editor/src/look.ts）：宽的时候才有、按文件记着、拖窄拖宽、换文件。外框和页面是假的；真的量在 scripts/harness-html.mjs。
import assert from 'node:assert/strict';
import test from 'node:test';
import { PHONE, connectLook } from '../vendor/open-artifacts/packages/html-editor/src/look.ts';

const items = new Map();
globalThis.localStorage = { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => items.set(key, value), removeItem: (key) => items.delete(key) };

function world(scope, wide = true) {
  const w = { groups: undefined, attrs: new Set() };
  const watchers = new Set();
  const layout = { get: () => ({ wide }), subscribe: (watcher) => { watchers.add(watcher); return () => watchers.delete(watcher); } };
  const place = { style: {}, parentElement: { toggleAttribute: (name, on) => (on ? w.attrs.add(name) : w.attrs.delete(name)), removeAttribute: (name) => w.attrs.delete(name) } };
  const stop = connectLook({ layout }, { put: (name, groups) => { assert.equal(name, 'look'); w.groups = groups; } }, { page: { place }, scope });
  return Object.assign(w, {
    stop, resize: (next) => { wide = next; for (const watcher of [...watchers]) watcher(); }, watching: () => watchers.size,
    press: () => w.groups[0][0].run(), on: () => w.groups?.[0][0].on, width: () => place.style.maxWidth,
  });
}

test('点一下收成手机那么宽，再点回来；拖窄了没有这一颗也不收窄，拖宽了接着是手机版', () => {
  const w = world('甲');
  assert.deepEqual([w.on(), w.width(), w.attrs.size], [false, '', 0]);
  w.press();
  assert.deepEqual([w.on(), w.width(), w.attrs.has('data-phone')], [true, `${PHONE}px`, true]);
  w.resize(false);
  assert.deepEqual([w.groups, w.width(), w.attrs.size], [null, '', 0]);
  w.resize(true);
  assert.deepEqual([w.on(), w.width()], [true, `${PHONE}px`]);
  w.press();
  assert.deepEqual([w.on(), w.width(), w.attrs.size], [false, '', 0]);
});

test('按文件分：换到别的文件照它自己的，换回来还是手机版；卸下收干净', () => {
  const one = world('一');
  one.press();
  one.stop();
  assert.deepEqual([one.width(), one.attrs.size, one.watching(), one.groups], ['', 0, 0, null]);
  assert.equal(world('二').on(), false);
  assert.deepEqual([world('一').on(), world('一').width()], [true, `${PHONE}px`]);
  assert.equal(world('一', false).width(), '', '窄的时候打开不收窄');
});
