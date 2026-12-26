// 助手刚改过的闪一下（whiteboard-editor 的 collab/flash-who.ts、flash.ts）：谁该闪、让开谁、闪多久。
// 前一半：真的模块推、真的 db 能力收，只看交给编辑器的那几条里哪些算「刚改过」；后一半：真的 flash.ts，画面和各处状态是替身。
import assert from 'node:assert/strict';
import test from 'node:test';
import { FLASH_MS, JOIN_MS, Rounds, justWritten, marksPath } from '../vendor/open-artifacts/packages/whiteboard-editor/src/collab/flash-who.ts';
import { connectDb } from '../plugin/view/host/capabilities/db.mjs';
import { baselineEnv, editFile } from './support/baseline.mjs';
import { editorSource } from './support/editor.mjs';
import { FILE } from './support/env.mjs';
import { request, waitFor } from './support/mock-coda.mjs';

const update = (id, patch) => ({ op: 'update', path: `elements/${id}`, patch });
const note = (id, text = id) => ({ op: 'set', path: `elements/${id}`, data: { type: 'note', x: 900, y: 600, w: 100, h: 100, text }, ifMatch: null });

/** 一页：收到的每一条说「刚改过」的是哪几个。`cut()` 断开事件流，`blocked` 为真时连不上，`epoch` 换掉重连时带的纪元。 */
async function page(t, env) {
  const real = globalThis.fetch;
  const net = { blocked: false, epoch: null, streams: new Set() };
  globalThis.fetch = async (url, init = {}) => {
    let path = String(url).replace('coda-view://service/files/', '');
    if (!path.includes('/events')) return request(env.handler, init.method ?? 'GET', `/${path}`, init.body && JSON.parse(init.body));
    if (net.blocked) throw new TypeError('Failed to fetch');
    if (net.epoch) path = path.replace(/epoch=[^&]+/, `epoch=${net.epoch}`);
    const cut = new AbortController();
    net.streams.add(cut);
    init.signal?.addEventListener('abort', () => cut.abort(), { once: true });
    return request(env.handler, 'GET', `/${path}`, undefined, { signal: cut.signal });
  };
  const halt = new AbortController();
  t.after(() => {
    halt.abort();
    globalThis.fetch = real;
  });
  const db = await connectDb({ id: env.id, session: 's1', signal: halt.signal, report() {} });
  const heard = [];
  db.capability.onChange((event) => heard.push({ paths: Object.keys(event.changes), marked: justWritten(event), resync: event.resync === true }));
  return { db, net, heard, connected: () => waitFor(() => db.sync.connected, '连上') };
}
const cut = (net) => {
  for (const one of net.streams) one.abort();
  net.streams.clear();
};

test('助手写的算：新加的、改过的；删掉的、白板的标题不算。人在别处改的、采纳、回到这一版、文件在外面被改都不算', async (t) => {
  const env = await baselineEnv(t);
  const { heard, connected } = await page(t, env);
  await connected();
  const agent = (writes) => env.buffer.write(env.id, writes, { actor: 'agent', session: 's1' });
  const next = async (what, run) => {
    const from = heard.length;
    await run();
    await waitFor(() => heard.length > from, what);
    return heard.slice(from);
  };
  assert.deepEqual((await next('助手改', () => agent([update('e3', { text: '助手改的' }), note('n1'), { op: 'update', path: 'board/meta', patch: { title: '新标题' } }]))).flatMap((one) => one.marked), ['e3', 'n1']);
  const gone = await next('助手删', () => agent([{ op: 'delete', path: 'elements/n1' }]));
  assert.ok(gone.some((one) => one.paths.includes('elements/n1')) && gone.every((one) => one.marked.length === 0));

  const unmarked = async (what, run) => assert.deepEqual((await next(what, run)).flatMap((one) => one.marked), [], what);
  await unmarked('别的窗口里人改', () => env.svc('POST', `/files/${env.id}/write`, { session: 's2', origin: 'page-2', writes: [update('e3', { text: '人改的' })] }));
  const { version } = await env.buffer.snapshot(env.id);
  await unmarked('采纳', async () => {
    const { status } = await env.svc('POST', `/files/${env.id}/commit`, { session: 's2', basis: { kind: 'artifact', version }, operation: 'c-1', writes: [update('e3', { x: 500 })] });
    assert.equal(status, 200);
  });
  await unmarked('回到这一版', async () => {
    const { status } = await env.svc('POST', `/files/${env.id}/history/restore`, { session: 's2', version: 1, current: (await env.buffer.snapshot(env.id)).version });
    assert.equal(status, 200);
  });
  await env.buffer.flush(env.id);
  await unmarked('外面改了文件', () => editFile(env, (value) => (value.items.find((item) => item.id === 'e3').text = '外面改的')));
});

test('没连上时错过的不算：打开那一刻夹在中间的、断线后补来的、续不上重取的；补完以后照常', async (t) => {
  const env = await baselineEnv(t);
  const agent = (id, text) => env.buffer.write(env.id, [update(id, { text })], { actor: 'agent', session: 's1' });
  const { db, net, heard, connected } = await page(t, env);
  await connected();
  net.blocked = true;
  cut(net);
  await waitFor(() => !db.sync.connected, '断开');
  await agent('e3', '断着时改的');
  await agent('e4', '断着时又改的');
  net.blocked = false;
  await waitFor(() => heard.length === 2, '补来两条');
  assert.deepEqual(heard.map((one) => [one.paths, one.marked]), [[['elements/e3'], []], [['elements/e4'], []]]);
  await agent('e3', '连上以后改的');
  await waitFor(() => heard.length === 3, '实时的');
  assert.deepEqual(heard[2].marked, ['e3']);

  net.epoch = '0'.repeat(16); // 续不上：重取快照
  cut(net);
  await agent('e4', '续不上时改的');
  await waitFor(() => heard.some((one) => one.resync), '重取');
  net.epoch = null;
  assert.deepEqual(heard.slice(3).flatMap((one) => one.marked), []);
  await waitFor(() => db.sync.connected, '又连上');
  const from = heard.length;
  await agent('e4', '又连上以后改的');
  await waitFor(() => heard.length > from, '实时的');
  assert.deepEqual(heard.at(-1).marked, ['e4']);
});

test('打开时快照和事件流之间助手改的：补来的，不算', async (t) => {
  const env = await baselineEnv(t);
  const opening = page(t, env);
  const real = env.buffer.snapshot;
  env.buffer.snapshot = async (...args) => {
    const value = await real.apply(env.buffer, args);
    env.buffer.snapshot = real;
    await env.buffer.write(env.id, [update('e3', { text: '夹在中间的' })], { actor: 'agent', session: 's1' });
    return value;
  };
  const { heard } = await opening;
  await waitFor(() => heard.length === 1, '补来的');
  assert.deepEqual([heard[0].paths, heard[0].marked], [['elements/e3'], []]);
});

test('一轮多久：挨着来的并成一轮，隔得久的另起；又被改的从头算；拿掉的不回来', () => {
  const rounds = new Rounds();
  const now = (at) => rounds.at(at).map((round) => [round.from, [...round.ids]]);
  rounds.add(['a', 'b'], 0);
  rounds.add(['c'], JOIN_MS - 1);
  assert.deepEqual(now(JOIN_MS), [[0, ['a', 'b', 'c']]]);
  rounds.add(['a', 'd'], 1000);
  assert.deepEqual(now(1000), [[0, ['b', 'c']], [1000, ['a', 'd']]]);
  rounds.drop(['b', 'd']);
  assert.deepEqual(now(FLASH_MS - 1), [[0, ['c']], [1000, ['a']]]);
  assert.deepEqual(now(FLASH_MS), [[1000, ['a']]]);
  assert.deepEqual(now(1000 + FLASH_MS), []);
  rounds.add([], 9000);
  assert.deepEqual(now(9000), []);
});

test('画的那条路径只含眼前的', () => {
  const boxes = [{ x: 10, y: 10, w: 100, h: 50 }, { x: 900, y: 10, w: 100, h: 50 }, { x: 10, y: -80, w: 100, h: 50 }, { x: 803, y: 10, w: 9, h: 9 }];
  const path = marksPath(boxes, 800, 600);
  assert.equal(path.split('M').length - 1, 2);
  assert.ok(path.startsWith('M14 6h92'), path);
  assert.equal(marksPath([boxes[1]], 800, 600), '');
});

// ---- 接线 ----

const SHARED = 'globalThis.__flash';
const at = (file) => `whiteboard-editor/src/${file}`;
// 模块只载入一次，每条测试换一个世界：都到用的时候再取。
const store = (name, key) => `export const ${name} = new Proxy({}, { get: (_, field) => ${SHARED}.${key}[field] });`;

const flash = editorSource({
  [at('canvas/surface')]: store('surfaceRef', 'surface'),
  [at('services/session')]: `export const maybeSession = () => ${SHARED}.session;`,
  [at('selection/store')]: store('useInteraction', 'interaction'),
  [at('state/board')]: store('useBoard', 'board'),
  [at('state/camera')]: store('useCamera', 'camera'),
  [at('state/looking-back')]: `${store('useLookingBack', 'looking')} export const lookingBack = () => useLookingBack.getState().on;`,
  [at('state/measures')]: `${store('useMeasures', 'measures')} export const currentMeasures = () => useMeasures.getState().real;`,
  [at('state/selection')]: store('useSelection', 'selection'),
  [at('state/shown-board')]: store('useShownBoard', 'shown'),
  [at('collab/focus')]: `export const trying = () => ${SHARED}.trying; export const boundsOf = (id) => { const e = ${SHARED}.board.getState().byId.get(id); return e && { x: e.x, y: e.y, w: e.w, h: e.h }; };`,
})(at('collab/flash'));

/** 一个最小的 zustand 式状态。 */
function state(value) {
  const listeners = new Set();
  return {
    getState: () => value,
    set(change) {
      const before = value;
      value = { ...value, ...change };
      for (const listener of [...listeners]) listener(value, before);
    },
    subscribe: (listener) => (listeners.add(listener), () => listeners.delete(listener)),
  };
}

class Node {
  children = [];
  attributes = {};
  constructor(tag) { this.tag = tag; }
  append(...nodes) { for (const node of nodes) { node.parent = this; this.children.push(node); } }
  remove() { this.parent.children = this.parent.children.filter((one) => one !== this); }
  setAttribute(name, value) { this.attributes[name] = value; }
  get ownerSVGElement() { return this.parent; }
}

/** 一块放着 a、b、c 三张（各 100 见方，横着排，隔 200）的白板，flash.ts 接在上面。 */
async function board(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const element = (id, x) => ({ type: 'note', id, x, y: 100, w: 100, h: 100, text: id, color: 'yellow' });
  const elements = [element('a', 100), element('b', 300), element('c', 500)];
  const content = (list) => ({ board: { content: { elements: list } }, byId: new Map(list.map((one) => [one.id, one])) });
  const surface = new Node('div');
  let clock = 0;
  let frames = [];
  const listeners = { db: null, focus: null };
  const world = {
    surface: { current: surface },
    board: state({ revealed: true, ...content(elements) }),
    camera: state({ camera: { x: 0, y: 0, zoom: 1 }, width: 800, height: 600 }),
    looking: state({ on: false }),
    measures: state({ measures: new Map(), real: new Map() }),
    selection: state({ ids: [], editing: null, cropping: null }),
    shown: state({}),
    interaction: state({ transform: null }),
    trying: false,
    point: null,
    session: {
      db: { onChange: (listener) => ((listeners.db = listener), () => (listeners.db = null)) },
      focus: { point: () => world.point, onChange: (listener) => ((listeners.focus = listener), () => (listeners.focus = null)) },
    },
  };
  globalThis.__flash = world;
  const was = { document: globalThis.document, raf: globalThis.requestAnimationFrame, caf: globalThis.cancelAnimationFrame };
  globalThis.document = { createElement: (tag) => new Node(tag), createElementNS: (_, tag) => new Node(tag) };
  globalThis.requestAnimationFrame = (run) => frames.push(run);
  globalThis.cancelAnimationFrame = () => {};
  t.mock.method(performance, 'now', () => clock);
  const { startFlash } = await flash;
  const stop = startFlash();
  t.after(() => {
    stop();
    Object.assign(globalThis, { document: was.document, requestAnimationFrame: was.raf, cancelAnimationFrame: was.caf });
    delete globalThis.__flash;
  });
  const settle = () => {
    for (const run of frames.splice(0)) run();
  };
  return {
    world, surface, settle, stop, listeners,
    agent(...ids) {
      listeners.db({ author: 'agent', changes: Object.fromEntries(ids.map((id) => [`elements/${id}`, { type: 'note' }])) });
      settle();
    },
    /** 现在圈着的那几张（按横的位置认）。 */
    ringed: () => (surface.children[0]?.children ?? []).flatMap((svg) => [...svg.children[0].attributes.d.matchAll(/M([\d.-]+) /g)].map(([, x]) => ({ 104: 'a', 304: 'b', 504: 'c' })[x] ?? x)).sort(),
    pass(ms) {
      clock += ms;
      t.mock.timers.tick(ms);
      settle();
    },
    put(list) {
      world.board.set(content(list));
      settle();
    },
    elements, element,
  };
}

test('闪 3.2 秒就没；镜头动了当场跟着；晚一点才出现的，出现了再画；停下以后什么都不留', async (t) => {
  const one = await board(t);
  one.agent('a', 'n9');
  assert.deepEqual(one.ringed(), ['a']);
  one.put([...one.elements, one.element('n9', 700)]);
  assert.deepEqual(one.ringed(), ['704', 'a']);
  one.world.camera.set({ camera: { x: 50, y: 0, zoom: 1 } });
  assert.notDeepEqual(one.ringed(), ['704', 'a']);
  one.world.camera.set({ camera: { x: 0, y: 0, zoom: 1 } });
  one.pass(FLASH_MS - 10);
  assert.deepEqual(one.ringed(), ['704', 'a']);
  one.pass(20);
  assert.deepEqual([one.ringed(), one.surface.children[0].children.length], [[], 0]);
  one.stop();
  assert.equal(one.surface.children.length, 0);
});

test('正指着的只画指着的圈，收掉了接着闪完；别的照闪', async (t) => {
  const one = await board(t);
  one.world.point = { spots: [{ location: { ids: ['a'] } }] };
  one.agent('a', 'b');
  assert.deepEqual(one.ringed(), ['b']);
  one.world.point = null;
  one.listeners.focus();
  one.settle();
  assert.deepEqual(one.ringed(), ['a', 'b']);
});

test('手里拖着的（连跟着走的）、打着字的不闪，放下了也不补；闪着时拿起来的当场没', async (t) => {
  const one = await board(t);
  one.world.selection.set({ ids: ['b'] });
  one.agent('a', 'b');
  assert.deepEqual(one.ringed(), ['a', 'b'], '只是选中照闪');
  one.world.interaction.set({ transform: 'move' });
  one.settle();
  assert.deepEqual(one.ringed(), ['a']);
  one.agent('b', 'c');
  assert.deepEqual(one.ringed(), ['a', 'c']);
  one.world.interaction.set({ transform: null });
  one.settle();
  assert.deepEqual(one.ringed(), ['a', 'c']);
  one.world.selection.set({ ids: ['c'], editing: { kind: 'element', id: 'c' } });
  one.settle();
  assert.deepEqual(one.ringed(), ['a']);
  one.agent('c');
  assert.deepEqual(one.ringed(), ['a']);

  one.world.selection.set({ ids: ['s'], editing: null });
  one.put([{ type: 'container', id: 's', x: 60, y: 60, w: 400, h: 200, text: '', color: 'gray' }, ...one.elements]);
  one.world.interaction.set({ transform: 'move' });
  one.agent('b', 'c');
  assert.deepEqual(one.ringed(), ['c'], '分区里的跟着走，也算在手里');
});

test('看旧版本、套着面板的效果、还没露出来时不闪，回来也不补；正闪着时切过去当场没', async (t) => {
  for (const [what, on, off] of [
    ['旧版本', (w) => w.looking.set({ on: true }), (w) => w.looking.set({ on: false })],
    ['面板的效果', (w) => { w.trying = true; w.shown.set({}); }, (w) => { w.trying = false; w.shown.set({}); }],
    ['没露出来', (w) => w.board.set({ revealed: false }), (w) => w.board.set({ revealed: true })],
  ]) {
    await t.test(what, async (t) => {
      const one = await board(t);
      one.agent('a');
      on(one.world);
      one.settle();
      assert.deepEqual(one.ringed(), []);
      one.agent('b');
      one.listeners.db({ author: 'agent', changes: { 'elements/b': { type: 'note' } } }); // 还没轮到画就切回来了
      off(one.world);
      one.settle();
      assert.deepEqual(one.ringed(), []);
      one.agent('c');
      assert.deepEqual(one.ringed(), ['c']);
    });
  }
});
