// 图片页面上的几样，各接上真的图层能力和桌面走：打字的留底、放图照的是哪张底图、面板最近一次采纳、拖图层落在哪、断过网的原图、看着第几版。
// 页面元素是假的，只有用得着的几样；模块的回答照接口写。
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import * as core from '../plugin/lib/image/core.mjs';
import * as doc from '../plugin/lib/image/doc.mjs';
import * as geometry from '../plugin/lib/image/frame.mjs';
import * as scene from '../plugin/lib/image/scene.mjs';
import * as base from '../plugin/lib/image/base.mjs';
import * as items from '../plugin/lib/image/items.mjs';
import * as area from '../plugin/lib/image/area.mjs';
import * as warp from '../plugin/lib/image/warp.mjs';
import { connectLayers } from '../plugin/view/host/capabilities/layers.mjs';
import { createLink } from '../plugin/view/host/link.mjs';
import { ServiceError } from '../plugin/view/host/service.mjs';
import { createDesk } from '../vendor/open-artifacts/packages/image-editor/src/desk.ts';
import { createPieces } from '../vendor/open-artifacts/packages/image-editor/src/pieces.ts';
import { createPlacing } from '../vendor/open-artifacts/packages/image-editor/src/place.ts';
import { createSight } from '../vendor/open-artifacts/packages/image-editor/src/sight.ts';
import { createTyping } from '../vendor/open-artifacts/packages/image-editor/src/typing.ts';
import { editorSource } from './support/editor.mjs';
import { frame, imageWorld, openPage, until } from './support/image-desk.mjs';
import { picture } from './support/image-fake.mjs';
import { slot } from './support/kept.mjs';

// 图层清单引了 editor-kit 里的「什么时候开着」：直接读源码，包名在这儿指到源码上。
const hooks = registerHooks({
  resolve(name, context, next) {
    const match = /^@openartifactsai\/([^/]+)(?:\/(.+))?$/.exec(name);
    if (!match) return next(name, context);
    return next(new URL(`../vendor/open-artifacts/packages/${match[1]}/src/${match[2] ?? 'index'}.ts`, import.meta.url).href, context);
  },
});
const { connectLayers: connectList } = await import('../vendor/open-artifacts/packages/image-editor/src/layers.ts');
hooks.deregister();

const TEXT = { kind: 'text', name: '标题', by: 'person', place: { in: null, ord: '5' }, at: [30, 80], text: { t: '周末领养', size: 40, weight: 700, color: '#ff2200', align: 'left', line: 1.3 } };
const [OLD, NEW] = ['a', 'b'].map((one) => one.repeat(64));
const NO_STEPS = { undo: null, redo: null };
const turns = async (n = 10) => { for (let i = 0; i < n; i += 1) await new Promise(setImmediate); };
const snapshot = (src, seq = 1, more = [['title', TEXT]]) => ({
  type: 'snapshot', epoch: 'e', seq, version: seq, saved: true, problem: null, documents: [
    { path: 'canvas', data: { v: 1, w: 300, h: 200, src, kind: 'png', space: 'srgb' } },
    { path: 'layers/photo', data: { kind: 'photo', name: '照片', by: 'file', place: { in: null, ord: '1' }, px: src } },
    ...more.map(([id, data]) => ({ path: `layers/${id}`, data })),
  ],
});

/** 一页：真的图层能力和桌面。`act` 是模块收到一步时的回答；`cell` 是客户端留底的那一格，重开一页照它。 */
function page(t, { act = () => new Promise(() => {}), raw, cell = slot(), name = 'p-one' } = {}) {
  const { unsent } = cell.page();
  unsent.opened('f1', 's1');
  const [acts, said] = [[], []];
  const part = connectLayers({
    id: 'f1', session: 's1', page: name, link: createLink(), unsent, raw, code: { doc, core, scene, frame: geometry, warp, base, items, area }, timing: { retryMs: [1], conflictMs: 1 },
    async ask(route, body) {
      if (!route.endsWith('/act')) return route.endsWith('/snapshot') ? snapshot(NEW, 9) : NO_STEPS;
      acts.push(structuredClone(body));
      return act(body);
    },
  });
  part.take({ type: 'connection', connected: true });
  part.take(snapshot(OLD));
  const camera = { get: () => ({ x: 0, y: 0, zoom: 1 }), middle: () => [150, 100], fromScreen: (point) => point, toScreen: (point) => point, boxToScreen: (box) => box, release() {} };
  const desk = createDesk({ layers: part.capability, camera, sight: createSight({ doc, frame: geometry }, { held: () => null }), touch: false, say: (text) => said.push(text), changed() {} });
  t.after(() => {
    desk.stop();
    part.close();
  });
  return { part, desk, unsent, cell, acts, said, docs: () => [...part.capability.docs().keys()] };
}
const receipt = (documents, seq = 2) => ({ epoch: 'e', seq, version: seq, documents, steps: NO_STEPS });

/** 页面元素：听得到事件，收掉了记着。 */
function element() {
  const it = Object.assign(new EventTarget(), {
    heard: {},
    addEventListener(type, run) {
      it.heard[type] = run;
      EventTarget.prototype.addEventListener.call(it, type, run);
    },
    style: {}, dataset: {}, children: [], gone: false, scrollTop: 0, offsetHeight: 48,
    append: (...nodes) => void it.children.push(...nodes), replaceChildren: (...nodes) => { it.children = nodes; }, remove: () => { it.gone = true; },
    before() {}, focus() {}, blur() {}, setAttribute() {}, setSelectionRange() {}, setPointerCapture() {}, getBoundingClientRect: () => ({ x: 0, y: 0, top: 0, bottom: 480 }),
    querySelector: () => null, querySelectorAll: () => it.children.filter((node) => node.className === 'im-row' && !node.gone),
    getContext: () => ({ drawImage() {}, measureText: () => ({ width: 20, fontBoundingBoxAscent: 18, fontBoundingBoxDescent: 2 }) }),
  });
  return it;
}
/** 换上假的页面，走完还原。回答造过的元素。 */
function pretend(t, more = {}) {
  const made = [];
  const createElement = () => made[made.push(element()) - 1];
  for (const [name, value] of Object.entries({ window: new EventTarget(), document: { createElement, hasFocus: () => true, activeElement: null }, ...more })) {
    const was = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    t.after(() => (was ? Object.defineProperty(globalThis, name, was) : delete globalThis[name]));
  }
  return made;
}

/* ---- 打字 ---- */

function typingOn(t, it) {
  let typing;
  t.after(() => typing.stop()); // 要赶在换回真的页面之前
  const made = pretend(t);
  typing = createTyping({ desk: it.desk, content: element(), before: element(), fonts: { need() {} }, pieces: { coarse: () => 1, fresh: () => false }, stage: { look: () => null, facts: () => ({ n: 1 }) }, changed() {}, again() {}, top: () => 0 });
  return {
    ...typing,
    write(text) {
      const box = made.findLast(({ className }) => className === 'im-edit');
      box.value = text;
      box.dispatchEvent(new Event('input'));
      return box;
    },
  };
}

test('有的字删空了还没打完，页面就没了：重开照样是删掉这一层；打完也是同一步，只交一次', async (t) => {
  const it = page(t);
  const typing = typingOn(t, it);
  typing.begin('title', null);
  typing.write('');
  it.unsent.leave();
  assert.deepEqual(it.cell.entries().flatMap(({ steps }) => steps.map(({ body }) => [body.do, body.layer])), [['remove', 'title']], '留底里有这一步');

  const again = page(t, { cell: it.cell, name: 'p-two', act: () => receipt({ 'layers/title': null }) });
  await turns();
  assert.deepEqual([again.acts.map((one) => [one.do, one.layer]), again.docs()], [[['remove', 'title']], ['canvas', 'layers/photo']]);

  const box = typing.write('');
  typing.end();
  await turns();
  assert.deepEqual([it.acts.map((one) => [one.do, one.layer]), it.docs(), box.gone, typing.on()], [[['remove', 'title']], ['canvas', 'layers/photo'], true, false]);
});

test('什么都没改、删空了又打回来、新加的没写字：都不算一步；新加的写了字是加一层', async (t) => {
  const it = page(t);
  const typing = typingOn(t, it);
  const kept = () => {
    it.unsent.leave();
    return it.cell.entries().flatMap(({ steps }) => steps.map(({ body }) => body.do));
  };
  typing.begin('title', null);
  assert.deepEqual(kept(), []);
  typing.write('');
  typing.write('周末领养');
  assert.deepEqual(kept(), []);
  typing.write('周末');
  assert.deepEqual(kept(), ['set']);
  typing.write('周末领养');
  it.part.take({ type: 'change', epoch: 'e', seq: 2, version: 2, actor: 'agent', changes: { 'layers/title': { ...TEXT, text: { ...TEXT.text, t: '助手改的' } } } });
  assert.deepEqual(kept(), [], '人没改，助手这时改的不盖回去');
  typing.end();
  typing.add([50, 50]);
  assert.deepEqual(kept(), []);
  typing.write('\n ');
  typing.end();
  assert.deepEqual([kept(), it.acts, typing.on()], [[], [], false]);
  typing.add([50, 50]);
  typing.write('加的');
  assert.deepEqual(kept(), ['add']);
});

/* ---- 放图 ---- */

/** 拖进来一张，字节先扣着。`land()`：交上去了。 */
function placingOn(t, act) {
  let land, placing;
  t.after(() => placing.stop());
  const it = page(t, { act, raw: () => new Promise((done) => { land = () => done({ key: 'c'.repeat(64), size: 5 }); }) });
  const made = pretend(t, { Image: class { naturalWidth = 50; naturalHeight = 50; decode = async () => {}; } });
  placing = createPlacing({ desk: it.desk, content: element(), before: element(), chrome: {}, pieces: { fresh: () => false }, stage: { facts: () => ({ n: 1 }), shown: () => false }, free: () => false, again() {} });
  window.dispatchEvent(Object.assign(new Event('paste', { cancelable: true }), { clipboardData: { files: [new File(['x'], '小黑.png', { type: 'image/png' })] } }));
  return { ...it, tick: placing.tick, land: async () => { land(); await turns(); }, box: made.find(({ className }) => className === 'im-coming') };
}
/** 模块照接口：底图对不上就不收。 */
const strict = (src) => (body) => {
  if (body.src !== src) throw Object.assign(new ServiceError('stale', '图在外面换过，这一步没做'), { said: true });
  return receipt({ [`layers/${body.layer}`]: { kind: 'picture', name: '小黑', by: 'person', place: { in: null, ord: '8' }, px: body.data.px, of: [50, 50], at: [114, 64], size: [72, 72] } }, 3);
};

test('放图的框照着哪张底图算的，就跟着哪一张：传着的时候图在外面换了，不拿旧坐标放进新图，占位的小框收掉，说一句', async (t) => {
  const it = placingOn(t, strict(NEW));
  it.tick();
  assert.equal(it.box.hidden, false);
  it.part.take(snapshot(NEW, 2));
  it.tick();
  assert.equal(it.box.hidden, true, '换了图，占位的先不画');
  await it.land();
  assert.deepEqual([it.acts.map(({ do: what, src }) => [what, src]), it.said.at(-1), it.box.gone], [[['add', OLD]], '图在外面换过，这一步没做', true]);
});

test('放图传好时正看着旧版本：先留着的那一步、它的留底，都还认原来的底图', async (t) => {
  const it = placingOn(t, strict(NEW));
  const { layers } = it.desk;
  it.desk.see(new Map(layers.docs()));
  await it.land();
  it.part.take(snapshot(NEW, 2));
  it.unsent.leave();
  assert.deepEqual(it.cell.entries().flatMap(({ steps }) => steps.map(({ body }) => [body.do, body.src])), [['add', OLD]]);
  it.desk.see(null);
  await turns();
  assert.deepEqual([it.acts.map(({ src }) => src), it.said.at(-1), it.box.gone], [[OLD], '图在外面换过，这一步没做', true]);
});

test('底图没换过的，照常放进来', async (t) => {
  const same = placingOn(t, strict(OLD));
  await same.land();
  assert.deepEqual([same.acts.map(({ src, data }) => [src, data.fit]), same.said, same.docs().length], [[[OLD, [114, 64, 72, 72]]], [], 4]);
});

/* ---- 面板 ---- */

test('面板照最近一次采纳算：先问的后答、后问的先答都一样；没打开过的面板也跟着换，问到了叫一声', async (t) => {
  const { createPanels } = await editorSource()('image-editor/src/panels');
  for (const order of [['一', '二'], ['二', '一']]) {
    const made = (name, version) => ({ operation: name, version, inputs: {} });
    let [proposal, changed] = [{ id: 'panel', adopted: [made('一', 1)], controls: [] }, null];
    const answers = new Map();
    const host = { list: () => [proposal], version: () => undefined, onChange(run) { changed = run; return () => {}; }, statesOf: (name) => new Promise((done) => answers.set(name, () => done({ before: {}, after: { [`layers/第${name}层`]: TEXT } }))) };
    const docs = new Map();
    const heard = []; // 每叫一声时说的是哪几层
    const panels = createPanels(host, { layers: { docs: () => docs, code: { doc, items }, ready: () => false, onChange: () => () => {} } }, () => {}, () => heard.push(panels.about('panel').join()));
    t.after(() => panels.stop());
    proposal = { ...proposal, adopted: [...proposal.adopted, made('二', 2)] };
    changed();
    for (const name of order) {
      answers.get(name)();
      await turns();
      if (name === '一' && order[0] === '一') assert.deepEqual(panels.about('panel'), [], '前一次的回答不算');
    }
    assert.deepEqual([panels.about('panel'), heard], [['第二层'], ['第二层']], order.join());
    // 已经记着第二次的，又采纳了第三次。
    proposal = { ...proposal, adopted: [...proposal.adopted, made('三', 3)] };
    changed();
    assert.deepEqual(panels.about('panel'), [], '还没问到就是不知道，不照旧的说');
    answers.get('三')();
    await turns();
    assert.deepEqual([panels.about('panel'), heard], [['第三层'], ['第二层', '第三层']]);
  }
});

/* ---- 图层那一块 ---- */

/** 列表从上到下是「甲、乙、丙、原图」，把丙拖到甲、乙之间，还按着。 */
function dragging(t, from = 2) {
  const layer = (id) => ({ id, name: id, kind: id === '原图' ? 'photo' : 'text' });
  const [acts, said] = [[], []];
  const it = { layers: ['甲', '乙', '丙', '原图'].map(layer), acts, said };
  let block;
  const list = connectList({
    chrome: { block(_, value) { block = value; }, state: { get: () => ({ block: 'layers' }), subscribe: () => () => {} }, layout: { get: () => ({ wide: true }) } },
    desk: {
      touch: false, sight: { list: () => it.layers, cropped: () => false }, docs: () => new Map(), layers: { ready: () => false }, hand: { get: () => ({ picked: null }) }, mayEdit: () => true, steps: () => ({}),
      layer: (id) => it.layers.find((one) => one.id === id) ?? null, act: ({ layer: id, after }) => void acts.push([id, after]), say: (text) => void said.push(text),
    },
    thumb: () => null, was: null, mount: () => () => {},
  });
  const host = element();
  const close = block.content(host);
  const box = host.children[0].children[0];
  const rows = box.querySelectorAll();
  rows.forEach((row, i) => { row.offsetTop = i * 48; });
  const target = { closest: (selector) => (selector === '.im-row' ? rows[from] : null) };
  // 真发一个事件，target 会是列表自己：指针的几样直接叫。
  const fire = (type, y) => box.heard[type]({ type, target, pointerId: 1, button: 0, clientX: 10, clientY: y });
  t.after(() => {
    close();
    list.stop();
  });
  return Object.assign(it, { layer, change(next) { it.layers = next; list.draw(); }, fire, box });
}

test('拖着图层时别处加了一层、删了一层：松手落在看着的那条线上', (t) => {
  pretend(t);
  const it = dragging(t);
  it.fire('pointerdown', 110);
  it.fire('pointermove', 50);
  it.change([it.layer('新来的'), ...it.layers]);
  it.fire('pointerup', 50);
  assert.deepEqual([it.acts, it.said], [[['丙', '乙']], []]);

  const less = dragging(t);
  less.fire('pointerdown', 110);
  less.fire('pointermove', 50);
  less.change(less.layers.slice(1));
  less.fire('pointerup', 50);
  assert.deepEqual(less.acts, [['丙', '乙']]);

  // 拖到最底下：落在原图上面。
  const low = dragging(t, 0);
  low.fire('pointerdown', 10);
  low.fire('pointermove', 400);
  low.fire('pointerup', 400);
  assert.deepEqual([low.acts, low.said], [[['甲', '原图']], []]);
});

test('松手时要落的那一层已经没了：不放，说一句；正拖着的自己没了：当没拖', (t) => {
  pretend(t);
  const it = dragging(t);
  it.fire('pointerdown', 110);
  it.fire('pointermove', 50);
  it.change(it.layers.filter(({ id }) => id !== '乙'));
  it.fire('pointerup', 50);
  assert.deepEqual([it.acts, it.said], [[], ['那一层刚被删了，再拖一次']]);

  const own = dragging(t);
  own.fire('pointerdown', 110);
  own.fire('pointermove', 50);
  own.change(own.layers.filter(({ id }) => id !== '丙'));
  own.fire('pointerup', 50);
  assert.deepEqual([own.acts, own.said], [[], []]);
});

/* ---- 像素、看着第几版 ---- */

test('断着网放大，等着再试的时候又缩小了：网好了再放大，那一档照样去取', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let asked = 0;
  const pieces = createPieces({ layers: { page: 'p', async made({ do: what }) {
    if (what === 'tiles') asked += 1;
    throw Object.assign(new Error('连不上插件'), { code: 'unavailable' });
  } }, budget: 16e6, arrived() {}, failed() {} });
  t.after(() => pieces.stop());
  pieces.picture({ src: 'a', w: 1600, h: 1200, space: 'srgb' });
  pieces.want(1, [[0, 0]]);
  await turns();
  assert.equal(asked, 1);
  pieces.want(1, []);
  t.mock.timers.tick(60_000);
  await turns();
  assert.equal(asked, 1, '没有要的，不取');
  pieces.want(1, [[0, 0]]);
  await turns();
  assert.equal(asked, 2);
});

test('只有底图要的取不到：不作声，记下为什么；画面自己要到同一份，照样另去取，取不到再说', async (t) => {
  let asked = 0;
  const said = [], photo = { id: 'photo', kind: 'photo' }, words = { id: 'words', kind: 'text', text: { t: '字', size: 20 } };
  const pieces = createPieces({ layers: { page: 'p', code: { base: { BASE_N: 8 } }, async made() {
    asked += 1;
    throw Object.assign(new Error('太大'), { code: 'too_large' });
  } }, budget: 16e6, arrived() {}, failed: (why) => said.push(why) });
  t.after(() => pieces.stop());
  pieces.picture({ src: 'a', w: 1600, h: 1200, space: 'srgb' });
  for (const [layer, base, own] of [[photo, () => pieces.basing(true), () => pieces.want(8, [[0, 0]])], [words, () => pieces.low(words), () => pieces.of(8, words)]]) {
    Object.assign(said, { length: 0 });
    asked = 0;
    base();
    assert.equal(pieces.lowComing(layer), true);
    await turns();
    base();
    await turns();
    assert.deepEqual([asked, said, pieces.lowComing(layer), pieces.lowLost(layer)], [1, [], false, '太大'], layer.kind);
    own();
    await turns();
    assert.deepEqual([asked, said], [2, ['太大']], layer.kind);
  }
});

test('看着第几版，照屏幕上真的画着的说：原图没到、改的字没到，都先说不准；画完补报一回，平常不多说', async (t) => {
  const { connectFocus } = await editorSource({ 'editor-kit/src/focus/index': 'export const createPointed = () => ({ stop() {}, moved() {} }), createWorking = createPointed;' })('image-editor/src/focus');
  const it = await imageWorld(t, { 'a.png': picture(1040, 256, { seed: 3 }) });
  const { id, layers, again } = await it.open('a.png');
  let gate = {}, old = null, drawn = true;
  const hold = (what) => { let go; gate = { what, until: new Promise((done) => { go = done; }) }; return () => { gate = {}; go(); }; };
  const helps = async (t) => {
    const ord = String(3 + (await it.buffer.snapshot(id)).documents.length);
    await it.buffer.write(id, [{ op: 'set', path: 'layers/title', data: { ...TEXT, by: 'agent', place: { in: null, ord }, at: [300, 120], text: { ...TEXT.text, t } } }], { actor: 'agent', session: 's1' });
    await again();
  };
  let go = hold('tiles');
  const view = openPage({ ...layers, async made(body, ...more) {
    if (body.do === gate.what) await gate.until;
    return layers.made(body, ...more);
  } });
  t.after(() => view.stop());
  let look;
  const focus = connectFocus({
    desk: Object.assign(Object.create(view.desk), { camera: { get: () => ({ zoom: 1 }), fromScreen: (p) => p } }), focus: { watch(sample) { look = sample; return { stop() {}, moved() {} }; } },
    content: { clientWidth: 1040, clientHeight: 256, addEventListener() {}, removeEventListener() {} }, old: () => old, blank: () => null, painted: view.stage.painted,
    shown: () => drawn && view.stage.shown(), fresh: (layer) => view.pieces.fresh(view.stage.facts().n, layer), trying: () => null,
  });
  t.after(() => focus.stop());
  await frame();
  assert.deepEqual([look().at, view.drews()], [null, 0], '一块原图都没到');
  go();
  await view.settled();
  assert.deepEqual([look().at, view.drews()], [layers.version(), 1]);

  await helps('先来一句');
  await view.settled();
  look();
  const [was, times] = [layers.version(), view.drews()];
  go = hold('text');
  await helps('改过的字');
  assert.equal(layers.version(), was + 1);
  await until(() => view.stage.shown(), '格子一直没算完');
  assert.equal(look().at, null, '屏幕上还是先垫着的旧字');
  go();
  await view.settled();
  assert.equal(look().at, was + 1);

  view.stage.arrived(); // 没人问的时候重画多少遍都不说
  await view.settled();
  assert.ok(view.drews() - times <= 1, `说了 ${view.drews() - times} 回`);

  old = 1;
  assert.deepEqual([look().at, look().old], [1, true]);
  drawn = false;
  assert.deepEqual([look().at, look().old], [null, true], '那一版还没读出来');
});

/* ---- 整页接起来的那一层 ---- */

/** 什么都能叫、什么属性都有的替身。 */
const ANY = `const any = () => new Proxy(function () {}, { get: (_, key) => (key === Symbol.toPrimitive ? () => 0 : key === 'then' ? undefined : any()), apply: () => any() });\n`;
const anyOf = (...names) => ANY + names.map((name) => `export const ${name} = any();`).join('\n');

test('没有底图的时候也问裁剪那一屏该不该离场', async (t) => {
  const seen = { checked: 0, drawn: 0, listeners: [], paper: { src: OLD, w: 300, h: 200 } };
  globalThis.wired = seen;
  t.after(() => delete globalThis.wired);
  pretend(t, { requestAnimationFrame: () => 1, cancelAnimationFrame() {}, ResizeObserver: class { observe() {} disconnect() {} } });
  const load = editorSource({
    'editor-kit/src/chrome/facts': anyOf('fileFacts', 'touchLayout', 'tuckedStore'), 'editor-kit/src/chrome/halves': anyOf('assistantHalves'), 'editor-kit/src/chrome/mount': anyOf('mountChrome'),
    'editor-kit/src/react': anyOf('connectTalk'), 'editor-kit/src/ask/react': anyOf('createStrips'), 'ui/src/index': anyOf('toast'),
    'editor-kit/src/session': `export const connectHost = async () => ({ caps: { layers: { ready: () => true, readOnly: () => null, onChange: () => () => {}, code: {} } } });`,
    ...Object.fromEntries(Object.entries({
      'area-bar': ['createAreaBar'], 'area-back': ['createBackstage'], 'area-draft': ['createDraft', 'disc'], pick: ['createPicker'], 'pick-ask': ['createPickAsk', 'createSeer'], 'pick-gate': ['createPickGate'], 'area-draw': ['createAreaDraw'], 'area-hands': ['connectAreaHands'], 'area-keep': ['createAreaKeep'], 'area-mend': ['createAreaMend'], 'area-store': ['createAreaStore', 'unsaved'], masks: ['createMasks'], rims: ['createRims'], ask: ['createPictureAsk'], bottom: ['connectBottom'], camera: ['createCamera'], focus: ['connectFocus', 'placeIn'], fonts: ['createFonts', 'inkOf'], hands: ['connectHands'], layers: ['connectLayers'],
      'old-version': ['connectVersions'], outline: ['createOutline'], over: ['mountOver'], pieces: ['createPieces'], place: ['createPlacing'], props: ['mountProps'], remarks: ['createRemarks'],
      RemarksView: ['RemarksView'], selection: ['connectSelection'], sight: ['boundsOf', 'createSight', 'FRAME'], status: ['connectStatus'], thumbs: ['createThumbs'], tune: ['connectTune'], typing: ['createTyping'], 'styles.css': [],
    }).map(([file, names]) => [`image-editor/src/${file}`, anyOf(...names)])),
    'image-editor/src/area-worker.ts?worker&inline': 'export default class {}',
    'image-editor/src/stage': `${ANY}export const createStage = () => new Proxy({ show: () => { globalThis.wired.drawn += 1; } }, { get: (it, key) => it[key] ?? any() });`,
    'image-editor/src/desk': `${ANY}export const createDesk = () => {
      const seen = globalThis.wired;
      const desk = { paper: () => seen.paper, plane: () => ({ w: 300, h: 200, map: [] }), docs: () => new Map(), trial: () => null, hand: { get: () => ({ picked: null }) }, onChange: (run) => (seen.listeners.push(run), () => {}) };
      return new Proxy(desk, { get: (it, key) => it[key] ?? any() });
    };`,
    'image-editor/src/crop-screen': `${ANY}export const connectCrop = () => {
      const part = (own) => new Proxy(own, { get: (it, key) => it[key] ?? any() });
      return part({ check: () => (globalThis.wired.checked += 1, false), room: () => null, crop: part({ on: () => true, follow: () => false, live: () => false }) });
    };`,
  });
  await load('image-editor/src/main');
  globalThis.document.documentElement = { hasAttribute: () => false };
  const content = element();
  Object.assign(content, { ownerDocument: { body: element(), defaultView: new EventTarget() }, clientWidth: 600, clientHeight: 400 });
  t.after(globalThis.window.codaImage.mount(content, 'f1'));
  await turns();
  const [checked, drawn] = [seen.checked, seen.drawn];
  assert.ok(drawn > 0, '接起来以后画过');
  seen.paper = null;
  for (const run of seen.listeners) run();
  assert.deepEqual([seen.checked - checked, seen.drawn - drawn], [1, 0]);
});

/* ---- 看旧版本 ---- */

test('和现在比、只有裁剪不一样：写在底边那一条上，换到裁得一样的那版就没有，换回来还有；不另闪一句', async (t) => {
  const { connectVersions } = await editorSource()('image-editor/src/old-version');
  const canvas = { v: 1, w: 300, h: 200, src: OLD, kind: 'png', space: 'srgb' };
  const framed = { box: { at: [0, 0], size: [100, 100], tilt: 0 } };
  // 第 1 版没裁，第 2 版裁得和现在一样，第 3 版是现在。
  const files = { 1: { canvas }, 2: { canvas, frame: framed }, 3: { canvas, frame: framed } };
  const history = {
    list: async () => ({ canRestore: true, versions: [3, 2, 1].map((n) => ({ n, first: '2026-12-24T09:05:00Z', at: '2026-12-24T09:05:00Z', author: { kind: 'agent', id: 'agent:s1', name: '助手' }, files: [] })) }),
    onChange: () => () => {},
    files: async (n) => Object.fromEntries(Object.keys(files[n]).map((path) => [`db/${path}`, ''])),
    read: async (n, path) => JSON.stringify(files[n][path.slice(3)]),
  };
  const bars = [], said = [];
  const chrome = { review: (bar) => bars.push(bar), versions() {}, state: { get: () => ({ layer: null }), subscribe: () => () => {} } };
  const desk = { layers: { code: { doc }, docs: () => new Map(Object.entries(files[3])), onChange: () => () => {} }, see() {}, settle() {}, say: (text) => said.push(text) };
  const versions = connectVersions({ chrome, desk, history, entered() {}, redraw() {} });
  t.after(() => versions.stop());
  await turns();
  const label = () => (({ label: title, note }) => (note === undefined ? title : `${title}，${note}`))(bars.at(-1));
  const see = async (n) => {
    versions.open(n);
    await turns();
  };
  await see(1);
  const plain = label();
  bars.at(-1).compare.toggle();
  assert.equal(label(), `${plain}，裁剪不一样`);
  await see(2);
  assert.doesNotMatch(label(), /裁剪/);
  await see(1);
  assert.equal(label(), `${plain}，裁剪不一样`);
  bars.at(-1).compare.toggle();
  assert.equal(label(), plain);
  assert.deepEqual(said, []);
});
