// 网页的焦点报给模块什么（html-editor 的 focus.ts、page.ts）：露着的是空的也算有人在看；停下以后选着的字不再答。
import assert from 'node:assert/strict';
import test from 'node:test';
import { pageOf } from '../plugin/lib/html/page.mjs';
import { pageTools } from '../plugin/view/host/capabilities/page-comments.mjs';
import { fresh } from '../vendor/open-artifacts/packages/editor-kit/src/frame/inside-pick.ts';
import { openPage } from '../vendor/open-artifacts/packages/html-editor/src/page.ts';
import { editorSource } from './support/editor.mjs';

const { createFocus } = await editorSource({ 'editor-kit/src/focus/index': 'export const cornersAway = () => false; export const createPointed = () => ({ moved() {}, tap() {}, dismiss: () => false, stop() {} });' })('html-editor/src/focus');
const TEXT = '<!doctype html><html><body><div style="position:fixed;inset:0"><p>第一段</p></div></body></html>';
const still = (value) => ({ get: () => value, subscribe: () => () => {} });

function world() {
  let bound, sight, state = { how: 'running', running: true, behind: false, trial: null };
  const shown = () => ({ text: TEXT, trial: false });
  const view = { state: () => state, shown, again() {}, stop() {}, trial() {}, look: async () => true, detach() {}, hand: { set() {}, say: () => true } };
  const place = { dataset: {}, style: {}, getBoundingClientRect: () => ({ left: 0, top: 0, right: 9, bottom: 9 }) };
  const page = openPage({ tools: pageTools, file: () => ({ text: TEXT, version: 1 }), onFile: () => () => {}, attach: (_, on) => ((bound = on), view) }, place, '题');
  createFocus({
    focus: { watch: (look) => ((sight = look), { moved() {}, pressed() {}, stop() {} }), point: () => null, onChange: () => () => {}, clear() {} },
    page, pointing: still({ on: false, picked: null }), old: still({ n: null }), panels: still({ source: null }), layer: {}, covered: () => ({ top: 0, bottom: 0 }),
  });
  return { sight: () => sight(), says: (message) => bound.heard(message, shown()), state: (next) => bound.changed(state = { ...state, ...next }) };
}

test('头一次总说，空的也说；没变不再说', () => {
  const news = fresh();
  assert.deepEqual(['', '', '3', '3', '', ''].map(news), [true, false, true, false, true, false]);
});

test('整屏都装在固定的一层里：说了露着的是空的，就算有人在看', () => {
  const w = world();
  w.says({ kind: 'ready' });
  assert.equal(w.sight(), null, '还没说过');
  w.says({ kind: 'seen', at: [] });
  assert.equal(w.sight()?.selected, null);
});

test('选着几个字时停下：不再答还选着', () => {
  const w = world();
  w.says({ kind: 'ready' });
  w.says({ kind: 'seen', at: [] });
  const { n } = pageOf(TEXT).elements.find(({ tag }) => tag === 'p');
  w.says({ kind: 'words', at: { n, tag: 'p', words: '第一段', drawn: false, rect: { x: 0, y: 0, width: 90, height: 40 }, size: [90, 40], wide: 700 }, text: '第一', before: '', after: '段' });
  assert.ok(w.sight().selected, '选着');
  w.state({ how: 'stopped', running: false });
  assert.equal(w.sight().selected, null, '停下了');
  w.state({ how: 'running', running: true });
  assert.equal(w.sight().selected, null, '再跑起来也不会自己回来');
});
