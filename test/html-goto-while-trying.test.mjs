// 拨着「调整」里的控件（画面是试着的那一份，本来就和文件不同）时，点「来自批注：…」：照画面上的那一份找到、滚过去。
// 网页能力、服务、方案、面板、remarks.ts 都是真的；框和画标记是假的。
import assert from 'node:assert/strict';
import test from 'node:test';
import { pageTools } from '../plugin/view/host/capabilities/page-comments.mjs';
import { editorSource } from './support/editor.mjs';
import { waitFor } from './support/mock-coda.mjs';
import { webPage } from './support/tune-web.mjs';

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const load = editorSource({ 'editor-kit/src/ask/react': ['shelf', 'ask', 'cover'].map((name) => `export * from '@openartifactsai/editor-kit/ask/${name}';`).join(''), 'editor-kit/src/collab/restore-points': 'export const createRestorePoints = () => ({ reset() {}, useItems: () => [] }), useRestoreItems = () => [], forgetRestorePoints = () => {};' });
const { createRemarks } = await load('html-editor/src/remarks');

const PAGE = '<!doctype html>\n<meta charset="utf-8">\n<style>\n  .card { padding: 20px; }\n</style>\n<h1>标题</h1>\n<div class="card">内容</div>\n';
const SIZE = {
  at: '内容',
  controls: [{ id: 'pad', kind: 'slider', label: '留白', min: 8, max: 48, step: 1, value: 20 }],
  compute: "function (inputs, artifact, kit) { return kit.set('.card', 'padding', inputs.pad + 'px'); }",
  start: "function (artifact, kit) { return { pad: kit.number('.card', 'padding') }; }",
};
const still = (value) => ({ get: () => value, subscribe: () => () => {} });

/** 开着一份网页，配一套真的批注；`shown` 可以换掉画面上是哪一份。`told()` 是说一声「画面换过了」。 */
async function desk(t, { shown } = {}) {
  const env = await webPage(t, { content: PAGE, panels: [SIZE] });
  const open = await env.open();
  const reveals = [];
  const heard = new Map();
  const owner = () => ({ again() {}, stop() {} });
  const rings = [];
  const page = {
    tools: pageTools, file: () => ({ text: open.file(), version: open.version() }), shown: shown ?? (() => open.view.shown()), state: () => open.view.state(),
    on: (kind, listener) => (heard.set(kind, (heard.get(kind) ?? new Set()).add(listener)), () => heard.get(kind).delete(listener)),
    marks: (name, source) => {
      if (name === 'flash') rings.push(source.draw(page.shown()));
      return owner();
    },
    places: owner, skin() {}, lift: () => 0, box: () => ({ left: 0, top: 0, right: 800, bottom: 600 }), onPage: (rect) => rect,
    reveal: async (at) => (reveals.push(at.n), true),
  };
  const told = () => [...heard.get('shown') ?? []].forEach((listener) => listener(page.shown()));
  t.after(open.onShown(told));
  const remarks = createRemarks({
    scope: 'x', page, old: { ...still({ n: null }), now() {}, show() {} },
    pointing: { ...still({ on: false, picked: null }), drop() {}, onto() {} }, panels: still({ source: null }), caps: { comments: null, history: null, links: null, agent: null },
    notify() {}, covered: () => ({ top: 0, bottom: 0 }),
  });
  t.after(() => remarks.stop());
  const { anchor } = open.listed()[0]; // 面板自己那条批注的锚
  assert.ok(anchor);
  return { open, page, remarks, anchor, reveals, rings, told };
}
const cardIn = (text, anchor) => pageTools.target(text, anchor).at.n;

for (const trying of [false, true]) {
  test(trying ? '拨着控件：当场滚过去、闪一下' : '没拨控件：也一样', { timeout: 30_000 }, async (t) => {
    const { open, remarks, anchor, reveals, rings } = await desk(t);
    if (trying) {
      open.panel().set('pad', 32);
      await waitFor(() => open.seen()?.includes('padding: 32px'), '画上');
    }
    const { text, trial } = open.view.shown();
    assert.deepEqual([trial, text !== open.file()], [trying, trying]);
    const went = await Promise.race([remarks.goto(anchor), new Promise((done) => setTimeout(done, 2000, '还在等'))]);
    assert.deepEqual([went, reveals], [true, [cardIn(text, anchor)]]);
    assert.deepEqual(rings.map((marks) => marks.map(({ look, tone }) => [look, tone])), [[['ring', 'flash']]]);
  });
}

test('还不是该看的那一份：先不滚，换上来再滚，照换上来的那一份找', { timeout: 30_000 }, async (t) => {
  let now = null;
  const { open, remarks, anchor, reveals, told } = await desk(t, { shown: () => now });
  const tried = open.file().replace('<h1>', '<p>试着多一段</p>\n<h1>');
  const pending = [
    null,
    { text: '<p>旧版本</p>', version: 1, trial: false },
    { text: null, trial: true }, // 试着的没换上，说不准框里是什么
  ];
  const going = remarks.goto(anchor);
  for (const one of pending) {
    now = one;
    told();
    await new Promise((done) => setImmediate(done));
    assert.deepEqual(reveals, [], JSON.stringify(one));
  }
  now = { text: tried, trial: true };
  told();
  assert.equal(await going, true);
  assert.deepEqual(reveals, [cardIn(tried, anchor)]);
  assert.notEqual(cardIn(tried, anchor), cardIn(open.file(), anchor));
});
