// 网页停在哪（html-editor/src/stay.ts）：记的是源码里的那个元素和它站在哪；重来以后摆回去，图和脚本画的晚到就一直试到稳，人一动手就不管了。
import assert from 'node:assert/strict';
import test from 'node:test';
import { pageOf } from '../plugin/lib/html/page.mjs';
import { pageTools } from '../plugin/view/host/capabilities/page-comments.mjs';
import { createStay } from '../vendor/open-artifacts/packages/html-editor/src/stay.ts';

const page = (...lines) => `<!doctype html><html><body>${lines.map((one) => `<p>${one}</p>`).join('\n')}</body></html>`;
const NOW = page('第一段', '第二段', '第三段');
const WAS = page('第一段', '旧的第二段', '第三段');
const nOf = (text, words) => pageOf(text).elements.find((one) => one.tag === 'p' && text.slice(one.start, one.end).includes(words)).n;

/** `versions`：旧版本 { 第几版: 文字 }；`gone`：那一版没有了。 */
function world({ stayed, text = NOW, versions = { 2: WAS }, gone = false, reach = () => true } = {}) {
  const listeners = {};
  const stood = [];
  let state = { viewing: null, error: null };
  const watching = new Set();
  const set = (more) => {
    state = { ...state, ...more };
    for (const run of watching) run(state);
  };
  const one = { shown: null, old: null, file: text, running: true };
  const tell = (kind, event) => listeners[kind]?.(event);
  const draw = (next, trial = false) => {
    one.shown = { text: next, trial };
    tell('shown', one.shown);
  };
  const viewer = {
    store: { getState: () => state, subscribe: (run) => (watching.add(run), () => watching.delete(run)) },
    async show(n) {
      set({ viewing: { n } });
      await null;
      if (gone) return set({ error: '这一版已经没有了' });
      one.old = { version: n, text: versions[n] };
      draw(versions[n]);
    },
    now() {
      set({ viewing: null, error: null });
      one.old = null;
      draw(one.file);
    },
  };
  const stay = createStay({
    stayed,
    page: {
      tools: pageTools, on: (kind, listener) => ((listeners[kind] = listener), () => delete listeners[kind]),
      shown: () => one.shown, old: () => one.old, file: () => ({ text: one.file, version: 5 }), state: () => ({ running: one.running }),
      stand: async (at, y) => (stood.push([one.shown.text.slice(pageOf(one.shown.text).elements[at.n].start).split('</p>')[0].slice(3), y]), reach(stood.length)),
    },
    viewer,
  });
  const seen = (words, y) => tell('heard', { message: { kind: 'seen', at: [], first: { n: nOf(one.shown.text, words), y } }, shown: one.shown });
  return { stay, one, set, state: () => state, viewer, watching, stood, draw, seen, heard: (kind) => tell('heard', { message: { kind }, shown: one.shown }) };
}
/** 等几回 100 毫秒的重试。 */
const later = async (until) => { for (let i = 0; i < 100 && !until(); i += 1) await new Promise((done) => setTimeout(done, 50)); assert.ok(until()); };

test('记的是那个元素：上面多了几段、换了一版文字，照样认得到它', async () => {
  const a = world();
  a.stay.start();
  assert.equal(a.stay.now(), null, '还没跑起来');
  a.draw(NOW);
  assert.equal(a.stay.now(), null, '还没说露着什么');
  a.seen('第三段', 0.25);
  const kept = a.stay.now();
  assert.equal(kept.y, 0.25);
  const more = page('新加的', '又一段', '第一段', '第二段', '第三段');
  const b = world({ stayed: JSON.parse(JSON.stringify(kept)), text: more });
  b.stay.start();
  b.draw(more);
  assert.equal(b.stay.now(), null, '还没摆好：半路上的不说');
  await later(() => b.stood.length === 3);
  assert.deepEqual(b.stood[0], ['第三段', 0.25]);
  b.seen('第三段', 0.25);
  await later(() => b.stay.now() !== null);
  assert.equal(b.stay.now().y, 0.25);
});

test('一时摆不到就接着试，稳了才停；人动了手、页面收掉，当场不再摆', async () => {
  const kept = (() => { const a = world(); a.draw(NOW); a.seen('第二段', -0.5); return a.stay.now(); })();
  const late = world({ stayed: kept, reach: (n) => n > 3 });
  late.stay.start();
  late.draw(NOW);
  await later(() => late.stood.length === 6);
  await new Promise((done) => setTimeout(done, 250));
  assert.equal(late.stood.length, 6, '连着三次都在原处就不再动它');
  for (const how of ['down', 'swiped', 'rolled', 'stop']) {
    const hand = world({ stayed: kept, reach: () => false });
    hand.stay.start();
    hand.draw(NOW);
    await later(() => hand.stood.length === 2);
    if (how === 'stop') hand.stay.stop();
    else hand.heard(how);
    await new Promise((done) => setTimeout(done, 250));
    assert.equal(hand.stood.length, 2, how);
  }
});

test('看着旧版本：重来还是那一版、那一处；那一版没有了就是现在的', async () => {
  const a = world();
  a.draw(NOW);
  await a.stay.start();
  a.set({ viewing: { n: 2 } });
  a.seen('第二段', 0.1);
  assert.equal(a.stay.now(), null, '正换着：画面还是前一份');
  a.one.old = { version: 2, text: WAS };
  a.draw(WAS);
  a.seen('旧的第二段', 0.1);
  const kept = a.stay.now();
  assert.equal(kept.old, 2);
  const b = world({ stayed: kept });
  b.draw(NOW); // 现在的先跑起来了：不能摆到它上面
  b.stay.start();
  await later(() => b.stood.length === 3);
  assert.deepEqual(b.stood[0], ['旧的第二段', 0.1]);
  const c = world({ stayed: kept, gone: true });
  c.stay.start();
  await later(() => c.state().viewing === null);
  assert.deepEqual([c.one.shown.text === NOW, c.stood], [true, []]);
  c.seen('第一段', 0);
  assert.equal(c.stay.now().old, undefined);
});

test('要回到旧的一版、还没摆稳人就回到现在：不再替他摆，照眼前的说', async () => {
  const place = JSON.parse(pageTools.mark(WAS, nOf(WAS, '旧的第二段')));
  const old = world({ stayed: { old: 2, place, y: 0.1 }, reach: () => false });
  old.stay.start();
  await later(() => old.stood.length > 0);
  old.seen('旧的第二段', 0.4);
  assert.equal(old.stay.now(), null, '还没摆好');
  old.viewer.now();
  old.seen('第三段', 0.25);
  const now = old.stay.now();
  const times = old.stood.length;
  assert.deepEqual([now?.old, now?.y], [undefined, 0.25]);
  await new Promise((done) => setTimeout(done, 250));
  assert.equal(old.stood.length, times, '不再摆');
});

test('本来就在现在、还没摆稳人就去看旧的一版，再回来：都照眼前的说', async () => {
  const here = world({ stayed: { place: JSON.parse(pageTools.mark(NOW, nOf(NOW, '第三段'))), y: 0.1 }, reach: () => false });
  here.stay.start();
  here.draw(NOW);
  await later(() => here.stood.length > 0);
  await here.viewer.show(2);
  here.seen('旧的第二段', 0.3);
  assert.deepEqual([here.stay.now()?.old, here.stay.now()?.y], [2, 0.3]);
  here.viewer.now();
  here.seen('第一段', 0);
  assert.deepEqual([here.stay.now()?.old, here.stay.now()?.y], [undefined, 0]);
  here.stay.stop();
  assert.equal(here.watching.size, 0);
});

test('试着面板的效果、网页停着：说不出，留着上次的', () => {
  const a = world();
  a.draw(NOW);
  a.seen('第一段', 0);
  assert.ok(a.stay.now());
  a.one.running = false;
  assert.equal(a.stay.now(), null);
  a.one.running = true;
  a.draw(WAS, true);
  a.seen('第一段', 0);
  assert.equal(a.stay.now(), null);
});
