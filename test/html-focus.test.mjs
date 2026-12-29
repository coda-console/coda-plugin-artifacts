// 网页的焦点报给模块什么（html-editor 的 focus.ts、page.ts）：露着的是空的也算有人在看；停下以后选着的字不再答。
import assert from 'node:assert/strict';
import test from 'node:test';
import { pageOf } from '../plugin/lib/html/page.mjs';
import { pageTools } from '../plugin/view/host/capabilities/page-comments.mjs';
import { fresh } from '../vendor/open-artifacts/packages/editor-kit/src/frame/inside-pick.ts';
import { openPage } from '../vendor/open-artifacts/packages/html-editor/src/page.ts';
import { editorSource } from './support/editor.mjs';

const { createFocus } = await editorSource({ 'editor-kit/src/focus/index': 'export const cornersAway = () => false; export const createPointed = (focus, surface) => ({ moved() { focus.moves += 1; }, tap(x, y, away, id = focus.point()?.id) { focus.taps += id === focus.point()?.id ? 1 : 0; }, surface: focus.surface = surface, dismiss: () => false, stop() {} }); export const createWorking = () => ({ moved() {}, stop() {} }); export const around = () => null; export const RING_GAP = 6;' })('html-editor/src/focus');
const TEXT = '<!doctype html><html><body><div style="position:fixed;inset:0"><p>第一段</p></div></body></html>';
const still = (value) => ({ get: () => value, subscribe: () => () => {} });

function world({ was = null, title = null } = {}) {
  let bound, sight, focus, point = { id: 'p1' }, text = was?.text ?? TEXT, trial = false, state = { how: 'running', running: true, behind: false, trial: null };
  const shown = () => ({ text, trial }); // 看现在的时候，真的宿主也不带第几版（page-view 里有一条核对）
  const hands = {};
  const view = { state: () => state, shown, again() {}, stop() {}, trial() {}, look: async () => true, old: () => was, detach() {}, hand: { set: (name, what) => (hands[name] = what), say: () => true } };
  const place = { dataset: {}, style: {}, getBoundingClientRect: () => ({ left: 0, top: 0, right: 9, bottom: 9 }) };
  const page = openPage({ tools: pageTools, file: () => ({ text: TEXT, version: 5 }), onFile: () => () => {}, attach: (_, on) => ((bound = on), view) }, place, '题');
  createFocus({
    focus: focus = { taps: 0, moves: 0, watch: (look) => ((sight = look), { moved() {}, pressed() {}, stop() {} }), point: () => point, onChange: () => () => {}, clear() {} },
    page, pointing: still({ on: false, picked: null }), chosen: still([]), old: still({ n: was?.version ?? null }), panels: still({ source: title && { title: () => title } }), layer: {}, covered: () => ({ top: 0, bottom: 0 }),
  });
  return { point: (next) => (point = next), draws: (next, tried = false) => ([text, trial] = [next, tried]), hands, shown, taps: () => focus.taps, moves: () => focus.moves, ready: () => focus.surface.ready(), swapped: () => bound.shown(shown()), paint: (spots) => focus.surface.paint(spots), sight: () => sight(), says: (message) => bound.heard(message, shown()), state: (next) => bound.changed(state = { ...state, ...next }) };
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

test('手指点开折着的：指着的那一处这时才露出来，这一下不收它；再点别处才收', async () => {
  const w = world();
  w.says({ kind: 'ready' });
  const { n } = pageOf(TEXT).elements.find(({ tag }) => tag === 'p');
  const anchor = pageTools.anchor(TEXT, { n, tag: 'p', words: '第一段', drawn: false, rect: { x: 0, y: 0, width: 90, height: 40 }, size: [90, 40], wide: 700 });
  w.paint([{ location: JSON.parse(anchor) }]);
  await new Promise((done) => setImmediate(done));
  const where = (rect) => w.says({ kind: 'where', select: null, places: w.hands.follow(w.shown()).places.map(({ id }) => ({ id, rect })) });
  const tap = () => w.says({ kind: 'pressed', at: [5, 5] });
  where(null);
  w.says({ kind: 'down' });
  where({ x: 1, y: 2, width: 3, height: 4 });
  tap();
  assert.equal(w.taps(), 0, '露出来的就是这一下');
  w.says({ kind: 'down' });
  tap();
  assert.equal(w.taps(), 1);
  tap();
  assert.equal(w.taps(), 2, '鼠标没有先报按下，照常算');
  w.says({ kind: 'down' });
  w.point({ id: 'p2' });
  tap();
  assert.equal(w.taps(), 2, '按下以后换了一处指的，不收新的');
});

test('看着的位置连同它照的那一版一起说：画面上是文件现在的、是在看的旧版本才说得出；试着面板的、还没换到新的是 null', () => {
  const w = world();
  w.says({ kind: 'seen', at: [] });
  assert.deepEqual([w.sight().at, 'old' in w.sight()], [5, false]);
  w.draws(TEXT.replace('一', '二'));
  w.says({ kind: 'seen', at: [] });
  assert.equal(w.sight().at, null, '不是文件里的那一份');
  w.state({ how: 'stopped', running: false });
  assert.equal(w.sight().at, 5, '没在跑，选着的照文件现在的说');
  const old = world({ was: { version: 2, text: TEXT.replace('一', '零') } });
  old.says({ kind: 'seen', at: [] });
  assert.deepEqual([old.sight().at, old.sight().old], [2, true]);
  old.state({ how: 'held', running: false });
  assert.deepEqual([old.sight().at, old.sight().old], [2, true], '没在跑，看的还是那一版');
});

test('试着面板的效果：画面换上了才报正在试，那时不是任何一版；拨了、画面还没换上，和收起以后照平常', () => {
  const w = world({ title: '松紧' });
  w.says({ kind: 'seen', at: [] });
  const now = () => [w.sight().at, w.sight().trying];
  assert.deepEqual(now(), [5, undefined], '面板开着，没拨');
  w.state({ trial: 'on' });
  assert.deepEqual(now(), [5, undefined], '拨了，画面还是文件现在的');
  w.draws(TEXT.replace('一', '二'), true);
  w.says({ kind: 'seen', at: [] });
  assert.deepEqual(now(), [null, '松紧'], '换上了');
  w.draws(TEXT);
  w.says({ kind: 'seen', at: [] });
  w.state({ trial: 'none' });
  assert.deepEqual(now(), [5, undefined], '收起了');
});

test('要问的几处框里都回了话，才说得出画上了：回说不在画面上也算；没问的、画面上是套着效果的另说', async () => {
  const w = world();
  w.says({ kind: 'ready' });
  const { n } = pageOf(TEXT).elements.find(({ tag }) => tag === 'p');
  const p = { location: JSON.parse(pageTools.anchor(TEXT, { n, tag: 'p', words: '第一段', drawn: false, rect: { x: 0, y: 0, width: 90, height: 40 }, size: [90, 40], wide: 700 })) };
  const asked = async () => { await new Promise((done) => setImmediate(done)); return w.hands.follow(w.shown()).places.map(({ id }) => id); };
  const where = (ids, rect = null) => w.says({ kind: 'where', select: null, places: ids.map((id) => ({ id, rect })) });
  w.paint([p, p]);
  const first = await asked();
  assert.deepEqual([first.length, w.ready()], [2, false], '还没回话');
  where(first.slice(0, 1));
  assert.equal(w.ready(), false, '只回了一处');
  where(first);
  assert.equal(w.ready(), true, '折着的、没打开的回 null，也算');
  // 换了一处指：框里还没听到新的，这时说来的还是上一回问的。
  w.paint(null);
  w.paint([p]);
  const second = await asked();
  where(first, { x: 1, y: 2, width: 3, height: 4 });
  assert.equal(w.ready(), false, '上一回的回话不算这一回的');
  where(second);
  assert.equal(w.ready(), true);
  w.draws(TEXT, true);
  assert.equal(w.ready(), false, '画面上还是套着效果的');
  w.draws(TEXT);
  const before = w.moves();
  w.swapped();
  assert.ok(w.moves() > before, '画面换了一份，再看一次');
  assert.equal(w.ready(), true);
  w.draws(undefined);
  assert.equal(w.ready(), false, '画面上是哪一份还说不准');
  w.draws(TEXT);
  w.paint(null);
  w.paint([{ location: { css: '没有这一处' } }]);
  assert.deepEqual([await asked(), w.ready()], [[], true], '一处都认不出：没什么要问的');
});
