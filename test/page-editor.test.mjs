// 网页编辑器里不要浏览器就能查的：锚和编辑器之间的换算（view/host/capabilities/page-comments.mjs），
// 几路往网页上放的东西合成一句、说回来的分回去（vendor 的 html-editor/src/page.ts）。界面在 scripts/harness-html.mjs 里走。
import assert from 'node:assert/strict';
import test from 'node:test';
import { pageOf } from '../plugin/lib/html/page.mjs';
import { pageComments, pageTools, locationOf } from '../plugin/view/host/capabilities/page-comments.mjs';
import { inView, openPage } from '../vendor/open-artifacts/packages/html-editor/src/page.ts';
import { createSpot } from '../vendor/open-artifacts/packages/html-editor/src/spot.ts';
import { editorSource } from './support/editor.mjs';

const { connectLinks } = await editorSource()('html-editor/src/links');

globalThis.DOMRect ??= class DOMRect { constructor(x, y, width, height) { Object.assign(this, { x, y, width, height }); } };

const PAGE = '<!doctype html><html><body><h1>题</h1><div><p>第一段</p><p>第二段</p></div></body></html>';
const tick = () => new Promise((done) => setImmediate(done));

const at = (needle, own = {}) => {
  const { n, tag, words } = pageOf(PAGE).elements.find((one) => one.start === PAGE.indexOf(needle));
  return { n, tag, words, drawn: false, rect: { x: 0, y: 0, width: 90, height: 40 }, size: [90, 40], wide: 700, ...own };
};

test('批注的锚：说得出在哪的原样来回，整份的是空串；换锚时位置那几个整套换掉，别处记上去的键留着', async () => {
  let threads = [];
  const comments = {
    list: async () => threads,
    create: async (one) => (threads = [...threads, { id: `t${threads.length}`, ...one }]).at(-1),
    move: async (id, anchor, location, { was } = {}) => Object.assign(threads.find((one) => one.id === id), { anchor, location, was }),
    onChange: () => () => {},
  };
  const capability = pageComments(comments);
  const [one, two] = [pageTools.anchor(PAGE, at('<p>第一段')), pageTools.anchor(PAGE, at('<div', { empty: true, spot: [0.5, 0.5] }))];
  const made = await capability.create({ anchor: two, text: '这里空' });
  assert.equal(made.anchor, two);
  assert.deepEqual(threads[0].location, JSON.parse(two));
  assert.equal(threads[0].anchor, '', '模块的账上锚只在 location 里');
  threads[0].location.later = 1;
  assert.equal((await capability.list())[0].anchor, two, '别处记上去的键不混进锚');
  assert.equal((await capability.move('t0', one, threads[0].location, { from: two })).anchor, one);
  assert.deepEqual(threads[0].location, { ...JSON.parse(one), later: 1 }, '空处的那几个键没留下');
  assert.deepEqual(threads[0].was, { ...JSON.parse(two), later: 1 });
  assert.equal((await capability.create({ anchor: '', text: '整页' })).anchor, '');
  assert.deepEqual(threads[1].location, { whole: true });
  for (const none of ['', '{}', '{"whole":true}', '坏的', '[]', 'null']) assert.equal(locationOf(none), null);
});

test('指中的一处建成锚，照同一份文字找得回来、跟得上改动；画面是旧的一份建不成；整页的没有哪一处', () => {
  const anchor = pageTools.anchor(PAGE, at('<p>第二段'));
  assert.equal(pageTools.target(PAGE, anchor).at.n, at('<p>第二段').n);
  const next = PAGE.replace('<h1>', '<p>新的</p><h1>').replace('第二段', '第二段话');
  const moved = pageTools.follow(anchor, PAGE, next);
  assert.equal(pageTools.target(next, moved).at.n, at('<p>第二段').n + 1);
  assert.equal(pageTools.label(PAGE, anchor), '段落「第二段」');
  assert.equal(pageTools.anchor(PAGE, { ...at('<p>第二段'), n: 99 }), null);
  assert.deepEqual(pageTools.target(PAGE, ''), { sure: 'exact', at: null });
  assert.equal(pageTools.label(PAGE, ''), '整页');
  // 画面上的几样写在哪几行：里面还装着别的，只算开始标签。
  const rows = '<body>\n<div>\n<p>一</p>\n<p>二\n二</p>\n</div>\n<p>三</p>\n</body>';
  const number = (words) => pageOf(rows).elements.find((one) => one.start === rows.indexOf(words)).n;
  assert.deepEqual(pageTools.lines(rows, [number('<p>二'), number('<div')]), { from: 4, to: 5 }, '装着它的不算');
  assert.deepEqual(pageTools.lines(rows, [number('<body'), number('<p>三'), number('<p>二')]), { from: 4, to: 7 });
  assert.deepEqual([pageTools.lines(rows, [number('<div')]), pageTools.lines(rows, [99]), pageTools.lines(rows, [])], [{ from: 2, to: 2 }, null, null]);
  assert.equal(pageTools.follow('', PAGE, next), '');
});

/** 一份假的整页能力：记下对框里说的每一句，`says` 当框里的手说。 */
function world() {
  const said = [];
  const hands = {};
  let bound = null;
  let fileHeard = null;
  let file = { text: '甲', version: 1 };
  const view = {
    state: () => ({ how: 'running', running: true, behind: false }), shown: () => ({ text: file.text, trial: false }), again() {}, stop() {}, trial() {}, look: async () => true, detach() { hands.gone = true; },
    hand: { set: (name, what) => { hands[name] = what; said.push(name); }, say: (message) => { said.push(message); return true; } },
  };
  const capability = { tools: pageTools, file: () => file, onFile: (listener) => { fileHeard = listener; return () => { fileHeard = null; }; }, attach: (place, on) => { bound = on; return view; } };
  // 挪是渐渐挪到的：`now` 是画面上这一刻挪了多少。
  const place = { dataset: {}, style: { transform: '' }, now: 0, getBoundingClientRect: () => ({ left: 10, top: 20 - place.now, right: 110, bottom: 220 - place.now }) };
  const page = openPage(capability, place, '题');
  return { page, place, said, hands, says: (message) => bound.heard(message, view.shown()), state: (state) => bound.changed(state), link: (href) => bound.linked(href), showing: () => bound.shown(view.shown()), write: (text) => { file = { text, version: file.version + 1 }; fileHeard?.(file); }, listening: () => fileHeard !== null };
}

test('几路各放各的标记和位置：合成一句说，一轮里只说一次；说回来的只给自己那一路，换成页面坐标', async () => {
  const w = world();
  const got = [];
  const a = w.page.marks('批注', { draw: (shown) => [{ id: '1', at: { n: 3 }, tone: shown.text }], press: (id, rect) => got.push(['批注', id, rect.x, rect.y]) });
  w.page.marks('调整', { draw: () => [{ id: '1', at: { n: 5 } }], press: (id) => got.push(['调整', id]) });
  a.again();
  a.again();
  await tick();
  assert.equal(w.said.filter((one) => one === 'marks').length, 1);
  const { marks } = w.hands.marks({ text: '甲' });
  assert.deepEqual(marks.map(({ at }) => at.n), [3, 5]);
  assert.notEqual(marks[0].id, marks[1].id, '两路同一个编号不撞');
  w.says({ kind: 'mark', id: marks[0].id, rect: { x: 1, y: 2, width: 3, height: 4 } });
  assert.deepEqual(got, [['批注', '1', 11, 22]]);

  const moved = [];
  w.page.places('甲', { places: () => [{ id: 'x', at: { n: 1 } }], moved: (map) => moved.push(['甲', [...map]]) });
  const b = w.page.places('乙', { places: () => [{ id: 'x', at: { n: 2 } }], moved: (map) => moved.push(['乙', [...map]]) });
  await tick();
  const { places } = w.hands.follow({ text: '甲' });
  const selected = [];
  w.page.on('selected', (rect) => selected.push(rect));
  w.says({ kind: 'where', select: { x: 0, y: 0, width: 1, height: 1, spot: { x: 5, y: 6 } }, places: [{ id: places[1].id, rect: { x: 1, y: 1, width: 1, height: 1 } }, { id: places[0].id, rect: null }] });
  assert.deepEqual(moved, [['甲', [['x', null]]], ['乙', [['x', { x: 11, y: 21, width: 1, height: 1 }]]]]);
  assert.deepEqual(selected, [{ x: 10, y: 20, width: 1, height: 1, spot: { x: 15, y: 26 } }]);

  b.stop();
  a.stop();
  await tick();
  assert.deepEqual(w.hands.follow({ text: '甲' }).places.map(({ at }) => at.n), [1]);
  assert.deepEqual(w.hands.marks({ text: '甲' }).marks.map(({ at }) => at.n), [5]);
});

test('整页重来：新的里要跟的一处都没有，上一个框留下的位置收掉；还有要跟的，等它说了再换，不先空一下', async () => {
  const w = world();
  const got = [];
  let there = true;
  w.page.places('指着的', { places: () => (there ? [{ id: '1', at: { n: 3 } }] : []), moved: (places) => got.push([...places.keys()]) });
  await tick();
  const [{ id }] = w.hands.follow({ text: '甲' }).places;
  const rect = { x: 0, y: 0, width: 9, height: 9 };
  w.says({ kind: 'where', select: rect, places: [{ id, rect }] });
  assert.deepEqual([got, w.page.selected()?.width], [[['1']], 9]);
  w.says({ kind: 'ready' });
  assert.deepEqual(got, [['1']], '那一处还在，手会说它在哪');
  there = false;
  w.says({ kind: 'ready' }); // 手没有要跟的就不说 where
  assert.deepEqual([got, w.page.selected()], [[['1'], []], null]);
});

test('整块往上挪：位置照挪完的算，正挪着、正往回挪的时候也是；滚过去时盖住多少照挪了以后的说', (t) => {
  const w = world();
  const was = [globalThis.DOMMatrixReadOnly, globalThis.getComputedStyle];
  globalThis.getComputedStyle = (node) => ({ transform: node.now });
  globalThis.DOMMatrixReadOnly = class { constructor(now) { this.m42 = -now; } };
  t.after(() => ([globalThis.DOMMatrixReadOnly, globalThis.getComputedStyle] = was));
  const selected = [];
  w.page.on('selected', (rect) => selected.push(rect.y));
  w.says({ kind: 'where', select: { x: 0, y: 5, width: 1, height: 1 }, places: [] });
  assert.equal(w.page.lift(60.4), 60);
  assert.equal(w.place.style.transform, 'translateY(-60px)');
  for (const now of [0, 25, 60]) {
    w.place.now = now;
    assert.deepEqual(w.page.box(), { left: 10, top: -40, right: 110, bottom: 160 }, `画面上挪到 ${now}`);
    assert.equal(w.page.selected().y, -35);
  }
  void w.page.reveal({ n: 1 }, { top: 10, bottom: 100 });
  assert.deepEqual(w.said.at(-1), { kind: 'reveal', id: 1, at: { n: 1 }, top: 70, bottom: 40 });
  assert.equal(w.page.lift(-5), 0, '不往下挪');
  assert.equal(w.place.style.transform, '', '回去了不留着');
  assert.deepEqual(w.page.box(), { left: 10, top: 20, right: 110, bottom: 220 });
  assert.deepEqual(selected, [25, -35, 25], '挪一次各路都重新知道在哪');
  w.says({ kind: 'revealed', id: 1, ok: true });
});

test('放第二次换掉第一次的；第一次留下的 again、stop 不再管用', async () => {
  const w = world();
  const first = w.page.marks('批注', { draw: () => [{ id: '1', at: { n: 1 } }] });
  w.page.marks('批注', { draw: () => [{ id: '1', at: { n: 2 } }] });
  first.stop();
  await tick();
  assert.deepEqual(w.hands.marks({ text: '甲' }).marks.map(({ at }) => at.n), [2]);
});

test('文件变了带着上一份；没有在跑的框时选中的位置当场没了；关了以后都不再听', async () => {
  const w = world();
  const files = [];
  const selected = [];
  w.page.on('file', (event) => files.push([event.before, event.text]));
  w.page.on('selected', (rect) => selected.push(rect));
  w.write('乙');
  w.write('丙');
  assert.deepEqual(files, [['甲', '乙'], ['乙', '丙']]);
  w.says({ kind: 'where', select: { x: 0, y: 0, width: 1, height: 1 }, places: [] });
  w.state({ how: 'stopped', running: false });
  assert.equal(selected.at(-1), null);
  assert.equal(w.page.selected(), null);
  w.page.select(() => ({ n: 1 }));
  w.page.close();
  await tick();
  assert.equal(w.hands.select, undefined, '关了以后不再对框里说');
  assert.equal(w.listening(), false);
  assert.equal(w.hands.gone, true);
});

test('滚过去：答话认编号。等不及的那一回晚到的回答，不算给后面那一回；新框的「准备好了」不把刚问的作废，换框时没答的由宿主补一句', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = world();
  const seen = [];
  const go = (n) => {
    void w.page.reveal({ n }, { top: 60 }).then((ok) => seen.push([n, ok]));
    return w.said.at(-1);
  };
  const first = go(1);
  assert.deepEqual([first.kind, first.at, first.top], ['reveal', { n: 1 }, 60]);
  t.mock.timers.tick(2000);
  await tick();
  assert.deepEqual(seen.splice(0), [[1, false]], '两秒没答');
  const [second, third] = [go(2), go(3)];
  w.says({ kind: 'revealed', id: first.id, ok: true }); // 第一回的，这时才到
  await tick();
  assert.deepEqual(seen, [], '不当成第二回的');
  w.says({ kind: 'revealed', id: third.id, ok: true });
  w.says({ kind: 'revealed', id: second.id, ok: false });
  await tick();
  assert.deepEqual(seen.splice(0), [[3, true], [2, false]]);
  const last = go(4);
  w.says({ kind: 'ready' });
  await tick();
  assert.deepEqual(seen, [], '刚换上来就问的，准备好了那一句晚到');
  w.says({ kind: 'revealed', id: last.id, ok: false });
  await tick();
  assert.deepEqual(seen.splice(0), [[4, false]]);
  w.says({ kind: 'revealed', id: last.id, ok: true });
  t.mock.timers.tick(5000);
  await tick();
  assert.deepEqual(seen, []);
});

test('点到旁边别的文件：按开着的网页所在的文件夹拼好交给宿主；本页的一处滚过去；打不开的说一声', async () => {
  const w = world();
  const [opened, told, revealed] = [[], [], []];
  w.page.reveal = async (at) => (revealed.push(at.n), at.n !== 99);
  let here;
  const links = { path: 'site/a.html', arrival: () => undefined, open: async (target) => { opened.push(target); if (target.path?.endsWith('坏.html')) throw new Error('文件不在'); return here === undefined ? {} : { here }; } };
  const stop = connectLinks({ page: w.page, old: {}, caps: { links }, notify: (message) => told.push(message) });
  w.write('<h1 id="甲">题</h1><p id="p">字</p>');
  w.link('b.html#x');
  w.link('../doc/c.md');
  w.link('../../out.html');
  w.link('坏.html');
  await tick();
  assert.deepEqual(opened.slice(0, 2).map(({ kind, path, fragment }) => [kind, path, fragment]), [['file', 'site/b.html', 'x'], ['file', 'doc/c.md', undefined]]);
  assert.deepEqual(told.map(({ description }) => description), ['不在工作目录里。', '文件不在']);
  here = '%E7%94%B2';
  w.link('a.html#%E7%94%B2');
  await tick();
  assert.deepEqual(revealed, [0], '编过码的也认得');
  here = '没有';
  w.link('a.html#没有');
  await tick();
  assert.equal(told.at(-1).title, '没找到那一处');
  stop();
  w.link('b.html');
  assert.equal(opened.length, 5);
});

test('换过来时带着 `#…`：跑起来的第一下滚过去，以后重来不再滚', async () => {
  const w = world();
  w.write('<h1 id="x">题</h1>');
  let running = false;
  const shown = w.page.shown;
  w.page.shown = () => (running ? shown() : null);
  const revealed = [];
  w.page.reveal = async (at) => (revealed.push(at.n), true);
  connectLinks({ page: w.page, old: {}, caps: { links: { path: 'a.html', arrival: () => 'x', open: async () => ({}) } }, notify() {} });
  assert.deepEqual(revealed, []);
  running = true;
  w.showing();
  w.showing();
  assert.deepEqual(revealed, [0]);
});

test('开着时又被点到某一处：当场滚过去；正重来的等它好了再滚，后点的顶掉先点的；看着旧版本的先回到现在；没有那一处说一声', async () => {
  const w = world();
  w.write('<h1 id="甲">题</h1><p id="乙">字</p>');
  const [revealed, told] = [[], []];
  w.page.reveal = async (at) => (revealed.push(at.n), true);
  let arrive, off = 0, running = true, past = false, nowed = 0;
  const { shown } = w.page;
  w.page.shown = () => (running ? shown() : null);
  w.page.old = () => past;
  const links = { path: 'a.html', arrival: () => undefined, open: async () => ({}), onArrival: (run) => { arrive = run; return () => { off += 1; }; } };
  const stop = connectLinks({ page: w.page, old: { now: () => { nowed += 1; } }, caps: { links }, notify: (one) => told.push(one.title) });
  arrive('甲');
  await tick();
  w.showing();
  await tick();
  assert.deepEqual(revealed.splice(0), [0], '滚一次，以后重来不再滚');
  running = false;
  arrive('甲');
  arrive('乙');
  assert.deepEqual(revealed, []);
  running = true;
  w.showing();
  await tick();
  assert.deepEqual(revealed.splice(0), [1]);
  past = true;
  arrive('甲');
  assert.deepEqual([nowed, revealed.length], [1, 0]);
  past = false;
  w.showing();
  await tick();
  assert.deepEqual(revealed.splice(0), [0]);
  arrive('没有');
  await tick();
  assert.deepEqual([told, revealed], [['没找到那一处'], []]);
  stop();
  assert.equal(off, 1);
});

test('在网页自己的滚动框里滚出去的：框落在画面里也算看不见，贴着的条、气泡、批注的标记都不拿它的位置', async () => {
  const w = world();
  const rect = { x: 1, y: 2, width: 3, height: 4 };
  assert.ok(inView(w.page, w.page.onPage(rect)));
  assert.equal(inView(w.page, w.page.onPage({ ...rect, out: 'down' })), null);

  w.page.marks('批注', { draw: () => [{ id: '1', at: { n: 3 }, look: 'mark' }] });
  const pins = w.page.pins(() => {});
  const spot = createSpot(w.page);
  spot.hold({ id: 'a', anchor: pageTools.anchor(PAGE, at('<p>第一段')) });
  await tick();
  const told = (out) => w.says({ kind: 'where', select: null, places: w.hands.follow({ text: PAGE }).places.map(({ id }) => ({ id, rect: { ...rect, ...out } })) });
  told({ out: 'down' });
  assert.deepEqual([pins.placed(), spot.get().at], [[], undefined], '还没见过它在哪，先等等');
  told({});
  assert.deepEqual([pins.placed().length, spot.get().at], [1, { x: 11, y: 22, width: 3, height: 4 }]);
  told({ out: 'up' });
  assert.equal(pins.placed().length, 0);
  await new Promise((done) => setTimeout(done, 450));
  assert.equal(spot.get().at, null);
  spot.stop();
  pins.stop();
});
