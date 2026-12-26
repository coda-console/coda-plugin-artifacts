// 参数页的焦点（tune-editor/src/focus.ts）：答给助手的那一份，和圈画在哪几行。圈和那句话怎么画是公用的，另有测试（focus-pointed）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';

const load = editorSource({ 'editor-kit/src/focus/index': 'export const RING_GAP = 6; export const createPointed = (focus, surface) => { globalThis.__surface = surface; return { moved: () => { surface.moves = (surface.moves ?? 0) + 1; }, tap() {}, dismiss: () => true, stop() {} }; };' });
const { connectPageFocus } = await load('tune-editor/src/focus');

function open(now = {}) {
  const page = { seen: ['a', 'b'], keys: [], from: undefined, version: 7, old: null, trying: null, typing: null, gone: [], ...now };
  let look;
  let told = 0;
  const focus = connectPageFocus({
    focus: { watch: (next) => ((look = next), { moved: () => (told += 1), pressed() {}, stop() {} }) }, frame: '框', page: '清单',
    seen: () => page.seen, selected: () => ({ keys: page.keys, ...(page.from === undefined ? {} : { from: page.from }) }),
    version: () => page.version, old: () => page.old, trying: () => page.trying, typing: () => page.typing,
    around: (names) => ({ x: names.length, y: 100, w: 300, h: 44 }), gapOf: (name) => ({ gap: name }), go: (name) => page.gone.push(name),
  });
  return { page, focus, look: () => look(), told: () => told, surface: globalThis.__surface };
}

test('答得上眼前是哪几个、选着哪几个；连哪一版一起说', () => {
  const { page, look } = open();
  assert.deepEqual(look(), { at: 7, seeing: { ids: ['a', 'b'] }, selected: null });
  Object.assign(page, { keys: ['b'], from: '主角', version: null });
  assert.deepEqual(look(), { at: null, seeing: { ids: ['a', 'b'] }, selected: { keys: ['b'], from: '主角' } }, '有没存好的：说不准是哪一版');
});

test('看旧版本、正试着面板的效果：说清楚，这时候不圈；看着旧版本时不说在试', () => {
  const { page, look, surface } = open();
  assert.equal(surface.hidden(), false);
  page.trying = '手感';
  assert.deepEqual(look(), { at: null, seeing: { ids: ['a', 'b'] }, selected: null, trying: '手感' });
  assert.equal(surface.hidden(), true);
  page.old = 3;
  assert.deepEqual(look(), { at: 3, seeing: { ids: ['a', 'b'] }, selected: null, old: true });
  page.trying = null;
  assert.equal(surface.hidden(), true);
});

test('圈在它说的那几行上，边上那条带人过去；正在改值的那一行让开', () => {
  const { page, focus, surface, told } = open();
  const spot = { anchor: '', label: 'b、c', location: { keys: ['b', 'c'] } };
  assert.deepEqual(surface.box(spot), { x: 8, y: 106, w: 288, h: 32 }, '画出来的圈正好是行框：挨着的两行不叠');
  assert.deepEqual(surface.tail(spot), { gap: 'b' }, '那句话放在名字和值之间');
  surface.go(spot);
  assert.deepEqual(page.gone, ['b']);
  assert.equal(surface.typing(), null);
  page.typing = 'a';
  assert.deepEqual(surface.typing(), { x: 1, y: 100, w: 300, h: 44 });
  focus.moved();
  assert.deepEqual([told(), surface.moves], [1, 1], '两半都跟着');
  assert.equal(focus.dismiss(), true);
});
