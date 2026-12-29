// 这一页露着没有（view/host/shown.mjs）：两处说的合成一样，变了才说一声。
import assert from 'node:assert/strict';
import test from 'node:test';
import { hide } from './support/hide.mjs';

/** 听到的按先后记：编辑器那边听事件、看 <html> 上写的；宿主这边用 onChange。 */
function listening(state) {
  const it = hide(state);
  const heard = [];
  it.page.addEventListener('openartifacts:away', () => heard.push(it.root.gone ? '藏' : '露'));
  it.shown.onChange((on) => heard.push(on));
  return Object.assign(it, { heard: () => heard.splice(0) });
}

test('有一样说藏着就算藏着，都说露着才算露着；哪样先到、重复几遍，变一回只说一声', () => {
  const it = listening();
  assert.equal(it.shown.now(), true);
  it.turns('hidden');
  assert.deepEqual([it.heard(), it.shown.now()], [['藏', false], false]);
  it.turns('hidden');
  it.says(false);
  it.turns('visible');
  assert.deepEqual([it.heard(), it.shown.now(), it.root.gone], [[], false, true], '客户端还说藏着');
  it.says({ visible: true });
  it.says(true);
  assert.deepEqual([it.heard(), it.shown.now(), it.root.gone], [['露', true], true, false]);
  for (let i = 0; i < 10; i += 1) for (const to of ['hidden', 'visible']) it.turns(to);
  assert.deepEqual(it.heard(), Array.from({ length: 10 }, () => ['藏', false, '露', true]).flat());

  it.says({ visible: false });
  assert.deepEqual(it.heard(), ['藏', false], '客户端先说');
  it.turns('hidden');
  it.says(true);
  assert.deepEqual([it.heard(), it.shown.now()], [[], false], '页面自己还藏着');
  it.turns('visible');
  assert.deepEqual(it.heard(), ['露', true]);
});

test('一载入就在后台：当场就算藏着；不听了、信号停了就不再叫', () => {
  const it = listening('hidden');
  assert.deepEqual([it.shown.now(), it.root.gone], [false, true]);
  const calls = [];
  const [stop, dead] = [new AbortController(), AbortSignal.abort()];
  const off = it.shown.onChange(() => calls.push('甲'));
  it.shown.onChange(() => calls.push('乙'), stop.signal);
  it.shown.onChange(() => calls.push('丙'), dead);
  it.turns('visible');
  assert.deepEqual(calls.splice(0), ['甲', '乙']);
  off();
  stop.abort();
  it.turns('hidden');
  assert.deepEqual(calls, []);
});
