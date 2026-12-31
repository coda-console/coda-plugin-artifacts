// 图片的图层能力（view/host/capabilities/layers.mjs）：动作怎么交、当场看得见什么、没做成怎么办、批注的位置怎么存。
// 前半用照接口例子写死的回答；后半接上假图片模块（support/image-fake.mjs），走一遍真的缓冲层。
import assert from 'node:assert/strict';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { BufferError } from '../plugin/lib/errors.mjs';
import { registerFormat } from '../plugin/lib/formats/index.mjs';
import * as core from '../plugin/lib/image/core.mjs';
import * as doc from '../plugin/lib/image/doc.mjs';
import * as geometry from '../plugin/lib/image/frame.mjs';
import * as scene from '../plugin/lib/image/scene.mjs';
import * as base from '../plugin/lib/image/base.mjs';
import * as items from '../plugin/lib/image/items.mjs';
import * as area from '../plugin/lib/image/area.mjs';
import * as warp from '../plugin/lib/image/warp.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { ahead, connectLayers, places } from '../plugin/view/host/capabilities/layers.mjs';
import { createLink } from '../plugin/view/host/link.mjs';
import { saveState } from '../plugin/view/host/save-state.mjs';
import { ServiceError, failureOf } from '../plugin/view/host/service.mjs';
import { createDesk, stuck } from '../vendor/open-artifacts/packages/image-editor/src/desk.ts';
import { decodePng, inflate } from '../vendor/open-artifacts/packages/image-editor/src/png.ts';
import { createUnsent } from '../plugin/view/host/unsent.mjs';
import { random } from './support/random.mjs';
import { NOTE, VIEW_ONLY, picture } from './support/image-fake.mjs';
import { imageWorld as world } from './support/image-desk.mjs';

const SRC = '9f2c'.padEnd(64, '0');
const PX = '51ab'.padEnd(64, '0');
const TITLE = { kind: 'text', name: '标题', by: 'agent', place: { in: null, ord: '725' }, at: [2016, 2700], text: { t: '周末领养日', size: 420, weight: 700, color: '#4a2410', align: 'center', line: 1.2 }, glow: { color: '#fff4e4', blur: 40, opacity: 0.85, dx: 0, dy: 0 } };
const FACE = {
  kind: 'adjust', name: '脸颊亮一点', by: 'agent', place: { in: null, ord: '515' }, adjust: { type: 'curves', rgb: [[0, 0], [110, 134], [255, 255]] },
  area: { type: 'polygon', points: [[1200, 1500], [1500, 1420], [1620, 1700], [1350, 1840]], feather: 60, about: [{ layer: 'photo', was: [1, 0, 0, 1, 0, 0], saw: { px: SRC } }] },
};
const LOGO = { kind: 'picture', name: '角标', by: 'agent', place: { in: null, ord: '835' }, px: PX, of: [960, 320], at: [120, 120], size: [480, 160], opacity: 0.9 };
/** 接口第 1 节那份快照。 */
const SNAPSHOT = {
  type: 'snapshot', epoch: '9f2c', seq: 12, version: 7, log: '3fa2c41d9e07', saved: true, problem: null, documents: [
    { path: 'canvas', data: { v: 1, w: 4032, h: 3024, src: SRC, kind: 'jpeg', space: 'p3' } },
    { path: 'layers/face', data: FACE }, { path: 'layers/logo', data: LOGO },
    { path: 'layers/photo', data: { kind: 'photo', name: '照片', by: 'file', place: { in: null, ord: '1' }, px: SRC } },
    { path: 'layers/title', data: TITLE },
  ],
};
const EMPTY = { undo: null, redo: null };
const turns = async (n = 5) => {
  for (let i = 0; i < n; i += 1) await new Promise(setImmediate);
};
const refused = (code, message, more = {}) => Object.assign(new ServiceError(code, message), { said: true, unknown: code === 'unavailable' }, more);

/** 客户端里留底的那一格：`cell` 是它现在存着什么，重开一页就是照它再建一份。 */
function drawer(cell = {}) {
  const unsent = createUnsent({ coda: () => ({ getState: () => cell.now ?? null, setState: (value) => { cell.now = structuredClone(value); } }) });
  unsent.opened('f1', 's1');
  return Object.assign(unsent, { cell });
}

/** 接上一份：`answer(路由, 请求体, 第几回)` 是模块的回答；抛出来的是错误。 */
function desk(answer, { snapshot = SNAPSHOT, code = { doc, core, scene, frame: geometry, warp, base, items, area }, unsent = drawer(), page = 'p-7k2m', steps = () => EMPTY, settleMs, link = createLink(), heard = () => {} } = {}) {
  const asked = [];
  const [said, pending] = [[], []];
  const part = connectLayers({
    id: 'f1', session: 's1', link, code, unsent, page, timing: { retryMs: [1], conflictMs: 1, settleMs },
    report(event) {
      if (event.type === 'editor-sync') pending.push(event.pending);
      heard(event);
    },
    async ask(path, body) {
      const route = path.replace('files/files/f1/', '');
      asked.push([route, structuredClone(body)]);
      if (route.startsWith('steps')) return steps();
      return answer(route, body, asked.filter(([one]) => one === route).length);
    },
  });
  part.capability.onChange((event) => event.said && said.push(event.said));
  part.take({ type: 'connection', connected: true });
  part.take(snapshot);
  return { ...part, layers: part.capability, asked, said, pending, acts: () => asked.filter(([route]) => route === 'act').map(([, body]) => body), at: (id) => part.capability.docs().get(`layers/${id}`) };
}
const receipt = (documents, seq = 13, more = {}) => ({ epoch: '9f2c', seq, documents, hashes: {}, named: Object.keys(documents), version: 8, steps: { undo: { say: '挪了「标题」' }, redo: null }, ...more });

test('动作照接口的样子交：每一步带会话、画面、写入编号、那一栈和现在的底图；当场就看得见，回执到了照回执', async () => {
  const moved = { ...TITLE, at: [1800, 2600] };
  let settle;
  const it = desk((route) => (route === 'act' ? new Promise((done) => { settle = () => done(receipt({ 'layers/title': moved })); }) : null));
  const done = it.layers.act({ do: 'move', layer: 'title', to: [1800, 2600] });
  assert.deepEqual(it.at('title').at, [1800, 2600], '不等模块');
  await turns();
  const [body] = it.acts();
  assert.match(body.stack, /^s-[a-z0-9]+$/);
  assert.deepEqual({ ...body, stack: 's' }, { session: 's1', origin: 'p-7k2m', writeId: 'p-7k2m-1', stack: 's', src: SRC, do: 'move', layer: 'title', to: [1800, 2600] });
  settle();
  assert.deepEqual(await done, { version: 8 });
  assert.deepEqual(it.layers.steps(), { undo: { say: '挪了「标题」' }, redo: null });
  assert.equal(it.at('title').at[0], 1800, '事件流还没到也不闪回去');
  it.take({ type: 'change', epoch: '9f2c', seq: 13, version: 8, actor: 'person', origin: 'p-7k2m', changes: { 'layers/title': moved } });
  it.take({ type: 'change', epoch: '9f2c', seq: 14, version: 9, actor: 'agent', changes: { 'layers/title': { ...moved, at: [1, 2] } } });
  assert.deepEqual(it.at('title').at, [1, 2], '之后别人改的照样到');
});

test('接口里每一种动作，动手那一刻看得出变成什么样的都看得见；看不出的（撤销、放进框里）等回执', () => {
  const docs = new Map(SNAPSHOT.documents.map(({ path, data }) => [path, data]));
  const now = (action) => ahead(action, docs, doc);
  const ordOf = (action) => Object.values(now(action))[0].place.ord;
  assert.ok(ordOf({ do: 'order', layer: 'title', after: 'photo' }) < '515');
  assert.ok(ordOf({ do: 'order', layer: 'face', after: 'logo' }) > '835');
  assert.equal(now({ do: 'order', layer: 'title', after: 'nobody' }), null);
  assert.equal(now({ do: 'hide', layer: 'logo', hidden: true })['layers/logo'].hidden, true);
  assert.equal('hidden' in now({ do: 'hide', layer: 'logo', hidden: false })['layers/logo'], false);
  const set = now({ do: 'set', layer: 'title', set: { 'text.size': 360, at: [2016, 2660], glow: null } })['layers/title'];
  assert.deepEqual([set.text.size, set.text.t, set.at, 'glow' in set], [360, '周末领养日', [2016, 2660], false]);
  assert.equal(now({ do: 'set', layer: 'face', set: { 'area.feather': 80 } })['layers/face'].area.feather, 80);
  assert.deepEqual(now({ do: 'remove', layer: 'logo' }), { 'layers/logo': null });
  const added = now({ do: 'add', layer: 'text-7k2m-1', data: { kind: 'text', name: '周末', at: [900, 700], text: { ...TITLE.text, t: '周末' } } })['layers/text-7k2m-1'];
  assert.equal(doc.problemOf('layers/text-7k2m-1', added), undefined);
  assert.ok(added.place.ord > '835' && added.by === 'person');
  assert.equal(now({ do: 'add', layer: 'pic-7k2m-2', data: { kind: 'picture', name: '小黑', px: PX, fit: [1200, 900, 1400, 1000] } }), null);
  assert.equal(now({ do: 'undo' }), null);
  assert.deepEqual(docs.get('layers/title'), TITLE, '原来那份没动');
});

test('撤销：回执里说退了哪一步、哪几项没退成，照原样交给画面；一步没退成也是有准话的', async () => {
  const undone = { done: true, say: '采纳了「标题样式」', skipped: [{ layer: 'title', item: 'text.color', by: 'agent', why: '后来又改过' }] };
  const it = desk(() => receipt({ 'layers/title': TITLE }, 13, { version: 9, steps: { undo: null, redo: { say: '采纳了「标题样式」' } }, undone }));
  assert.deepEqual(await it.layers.act({ do: 'undo' }), { version: 9, undone });
  assert.deepEqual(it.layers.steps(), { undo: null, redo: { say: '采纳了「标题样式」' } });
});

test('一次交一个，照做的先后；没听到准话用同一个编号再交，正在换图的等一等再来、最多三次', async () => {
  const it = desk((route, body, nth) => {
    if (nth <= 2) throw refused('unavailable', '算图没做成');
    if (nth === 3) throw Object.assign(new ServiceError('unavailable', '连不上插件'), { unknown: true });
    return receipt({ [`layers/${body.layer}`]: { ...it.at(body.layer) } }, 10 + nth);
  });
  const both = [it.layers.act({ do: 'move', layer: 'title', to: [1, 1] }), it.layers.act({ do: 'move', layer: 'logo', to: [2, 2] })];
  await Promise.all(both);
  assert.deepEqual(it.acts().map(({ writeId }) => writeId), ['p-7k2m-1', 'p-7k2m-1', 'p-7k2m-1', 'p-7k2m-1', 'p-7k2m-2']);

  const busy = desk(() => {
    throw refused('conflict', '外面正在换图，这一次没接住');
  });
  assert.equal(await busy.layers.act({ do: 'move', layer: 'title', to: [1, 1] }), null);
  assert.equal(busy.acts().length, 4, '头一次，再来三次');
  assert.deepEqual([busy.said, busy.at('title').at], [['外面正在换图，这一次没接住'], TITLE.at]);
});

test('图在外面换过：这一步和后面排着的都不做，照模块现在的重来，说一句；那一层没了也重来，别的不收只放下那一个', async () => {
  for (const [code, message, sent] of [['stale', '图在外面换过，这一步没做', 1], ['missing_document', '那一层已经不在了', 2]]) {
    const fresh = { ...SNAPSHOT, seq: 20, version: 14, documents: SNAPSHOT.documents.filter(({ path }) => path !== 'layers/logo') };
    const it = desk((route) => {
      if (route === 'snapshot') return fresh;
      throw refused(code, message, { status: 409 });
    });
    const both = await Promise.all([it.layers.act({ do: 'move', layer: 'title', to: [1, 1] }), it.layers.act({ do: 'hide', layer: 'title', hidden: true })]);
    await turns();
    assert.deepEqual([both, it.acts().length, it.said], [[null, null], sent, Array(sent).fill(message)], code);
    assert.deepEqual([it.at('title'), it.at('logo'), it.layers.version()], [TITLE, undefined, 14]);
  }
  const it = desk((route, body, nth) => {
    if (nth === 1) throw refused('invalid', '这一项不收');
    return receipt({ 'layers/title': { ...TITLE, hidden: true } });
  });
  const both = await Promise.all([it.layers.act({ do: 'set', layer: 'title', set: { nope: 1 } }), it.layers.act({ do: 'hide', layer: 'title', hidden: true })]);
  assert.deepEqual([both, it.acts().length, it.said], [[null, { version: 8 }], 2, ['这一步没做成']]);

  for (const [code, message] of [['locked', '那一层锁着'], ['too_many_elements', '最多 100 层'], ['too_large', '再加就存不回去了'], ['bad_file', '这张图坏了']]) {
    const one = desk(() => {
      throw refused(code, message);
    });
    assert.equal(await one.layers.act({ do: 'move', layer: 'title', to: [1, 1] }), null);
    assert.deepEqual([one.said, one.at('title').at, one.asked.some(([route]) => route === 'snapshot')], [[message], TITLE.at, false], code);
  }
});

test('要动的那一层没了：只放下动它的；排在后面动别的层的照样画着、留在底里、交得上去，撤它的跟着放下', async () => {
  let open;
  const gate = new Promise((resolve) => { open = resolve; });
  const it = desk(async (route, body) => {
    if (route === 'snapshot') return new Promise(() => {});
    if (body.layer === 'title') throw refused('missing_document', '那一层已经不在了，这一步没做', { status: 404 });
    await gate;
    return receipt({ 'layers/logo': { ...LOGO, at: body.to } });
  });
  const { act } = it.layers;
  const all = [act({ do: 'move', layer: 'title', to: [1, 1] }), act({ do: 'undo' }), act({ do: 'move', layer: 'logo', to: [5, 5] }), act({ do: 'hide', layer: 'title', hidden: true })];
  await turns(10);
  assert.deepEqual([it.acts().map((one) => [one.do, one.layer]), it.at('logo').at, it.pending.at(-1), it.said], [[['move', 'title'], ['move', 'logo']], [5, 5], 2, ['那一层已经不在了，这一步没做']]);
  open();
  assert.deepEqual((await Promise.all(all)).map(Boolean), [false, false, true, false]);
  assert.deepEqual([it.at('logo').at, it.pending.at(-1)], [[5, 5], 0]);
});

test('一直连不上：等「都交上去了」有个头，到点回答没有；排着的不丢，连上以后接着交，再等就等得到', async () => {
  let up = false;
  const it = desk((route, body) => {
    if (!up) throw refused('unavailable', '连不上');
    return receipt({ 'layers/title': { ...TITLE, at: body.to } });
  }, { settleMs: 5 });
  const moved = it.layers.act({ do: 'move', layer: 'title', to: [1, 1] });
  assert.equal(await it.layers.settled(), false);
  assert.deepEqual([it.at('title').at, it.pending.at(-1), it.said], [[1, 1], 1, []]);
  up = true;
  assert.deepEqual(await moved, { version: 8 });
  it.take({ type: 'change', epoch: '9f2c', seq: 13, version: 8, actor: 'person', origin: 'p-7k2m', changes: { 'layers/title': { ...TITLE, at: [1, 1] } } });
  assert.equal(await it.layers.settled(), true);
});

/** 外壳栏上那一句：事件流来的、图层报的都过同一个纪元（接法照 capabilities/index.mjs）。`lines` 是每来一件事之后写的。 */
function bar() {
  const [link, state, lines] = [createLink(), saveState(), []];
  const heard = (event) => {
    for (const one of link.take(event)) state.take(one);
    lines.push(state.text());
  };
  heard(SNAPSHOT);
  return { link, heard, lines };
}
const own = (seq, changes) => ({ type: 'change', epoch: '9f2c', seq, version: 8, actor: 'person', origin: 'p-7k2m', changes });

test('收下了还没进文件：栏上一直是「保存中」，中间不闪一下「已保存」；写进文件了才说', async () => {
  const shown = bar();
  assert.deepEqual(shown.lines.splice(0), ['已保存']);
  const moved = { 'layers/title': { ...TITLE, at: [1, 1] } };
  const it = desk(() => receipt(moved), shown);
  await it.layers.act({ do: 'move', layer: 'title', to: [1, 1] });
  shown.heard(own(13, moved));
  assert.deepEqual([...new Set(shown.lines)], ['保存中']);
  shown.heard({ type: 'saved', epoch: '9f2c', seq: 14, hash: PX });
  assert.equal(shown.lines.at(-1), '已保存');
});

test('没成为一步的、模块重启后照记录认出来的：没有新东西要存，不停在「保存中」', async () => {
  const same = { 'layers/logo': LOGO };
  for (const [what, answer] of [
    ['一样都没退成', receipt({}, 20, { idle: true, undone: { done: false, say: '挪了「标题」', skipped: [] } })],
    ['什么都没变', receipt(same, 20, { idle: true })],
    ['照记录认出来的', receipt(same, 20, { recorded: true })],
  ]) {
    const shown = bar();
    await desk(() => answer, shown).layers.act({ do: 'undo' });
    assert.equal(shown.lines.at(-1), '已保存', what);
  }
});

test('回执的序号落在一条别的事件上（有人说话、写回了）：走到那里就算都交上去了', async () => {
  const it = desk(() => receipt({ 'layers/title': TITLE }, 15, { recorded: true }), { settleMs: 2000 });
  await it.layers.act({ do: 'move', layer: 'title', to: [1, 1] });
  it.take(own(13, { 'layers/title': TITLE }));
  assert.equal(it.layers.caughtUp(), false);
  const waiting = it.layers.settled();
  it.take({ type: 'threads', epoch: '9f2c', seq: 15 });
  assert.equal(await waiting, true);
});

test('没人回答的：算一块、取一块、取字、交一片、另存，到点都收，不一直等着', { timeout: 10_000 }, async (t) => {
  const real = globalThis.fetch;
  t.after(() => (globalThis.fetch = real));
  globalThis.fetch = (url, { signal }) => new Promise((_, reject) => { signal?.addEventListener('abort', () => reject(signal.reason)); });
  const part = connectLayers({ id: 'f1', session: 's1', link: createLink(), code: { doc, core, scene, frame: geometry, warp, base, items, area }, unsent: drawer(), timing: { retryMs: [1], limits: { slice: 5, block: 5, copy: 5 } } });
  const { capability: layers } = part;
  const failed = (run) => run.then(() => assert.fail('应当失败'), (error) => error);
  for (const run of [layers.made({}), layers.bytes('k'), layers.font('f'), layers.upload(new Blob(['x']))]) {
    const error = await failed(run);
    assert.deepEqual([error.code, error.unknown, error.timedOut], ['unavailable', true, true]);
  }
  assert.equal((await failed(layers.saveAs())).message, '没听到回音，存没存成说不准，到文件夹里看一眼');
  part.close();
});

test('只能看的：照模块说的原因，能不能另存也照它；这一版不认识的只留画布和原图。都交不出动作', async () => {
  const looked = desk(() => assert.fail('不该问'), { snapshot: { ...SNAPSHOT, problem: { code: 'read_only', message: VIEW_ONLY, saveAs: true } } });
  assert.deepEqual(looked.layers.readOnly(), { message: VIEW_ONLY, saveAs: true });
  assert.equal(await looked.layers.act({ do: 'undo' }), null);

  const documents = [...SNAPSHOT.documents, { path: 'layers/new', data: { kind: 'video', name: '一段', by: 'agent', place: { in: null, ord: '9' } } }];
  const newer = desk(() => assert.fail('不该问'), { snapshot: { ...SNAPSHOT, documents } });
  assert.deepEqual([...newer.layers.docs().keys()].sort(), ['canvas', 'layers/photo']);
  assert.deepEqual(newer.layers.readOnly(), { message: '这张图是更新的版本改过的，更新插件以后才能接着改', saveAs: false });
});

test('下一步撤什么：载入、外面换了图时另问；问的时候又做了一步，旧的回答不算', async () => {
  const it = desk(() => receipt({ 'layers/title': TITLE }));
  await turns();
  const asks = () => it.asked.filter(([route]) => route.startsWith('steps')).length;
  assert.equal(asks(), 1);
  it.take({ type: 'change', epoch: '9f2c', seq: 13, version: 8, actor: 'agent', changes: {} });
  assert.equal(asks(), 1);
  it.take({ type: 'change', epoch: '9f2c', seq: 14, version: 9, actor: 'external', changes: {} });
  assert.equal(asks(), 2);
  await it.layers.act({ do: 'move', layer: 'title', to: [1, 1] });
  await turns();
  assert.deepEqual(it.layers.steps().undo, { say: '挪了「标题」' });
  // 同一份文件开在两处，用的是同一栈：那边做了一步也重问；自己做的不用。
  it.take({ type: 'change', epoch: '9f2c', seq: 15, version: 10, actor: 'person', origin: it.layers.page, changes: {} });
  assert.equal(asks(), 2);
  it.take({ type: 'change', epoch: '9f2c', seq: 16, version: 11, actor: 'person', origin: 'p-else', changes: {} });
  assert.equal(asks(), 3);
});

test('撤销有几样没动：说得清是谁、改了哪几样就说；说不清的照模块给的原因说', () => {
  const layers = { title: { name: '标题', kind: 'text' }, warm: { name: '整张暖一点', kind: 'adjust' } };
  const say = (skipped, done = false, way = '撤') => stuck({ done, say: null, skipped }, way, (id) => layers[id] ?? null);
  const one = (item, more = {}) => ({ layer: 'title', item, by: 'agent', why: '后来又改过', ...more });
  assert.equal(say([one('text.t')]), '撤不了：助手后来又改过「标题」的字');
  assert.equal(say([one('text.t')], true), '助手后来又改过「标题」的字，那里没动');
  assert.equal(say([one('at'), one('text.size')], true, '重做'), '助手后来又改过「标题」的位置、大小，那里没动');
  assert.equal(say([one(null, { why: '后来在上面改过', touched: ['at', 'text.t'] })]), '撤不了：助手后来又改过「标题」的位置、字');
  assert.equal(say([one('text.t', { by: 'person' })], false, '重做'), '重做不了：后来又改过「标题」的字');
  assert.equal(say([one('opacity', { layer: 'warm' })]), '撤不了：助手后来又改过「整张暖一点」的强弱');
  // 说不清的：不认识的项、整层没了、不止一层、太多样。
  assert.equal(say([one('locked')]), '撤不了：「标题」后来又改过');
  assert.equal(say([one(null, { why: '有一块圈着它' })]), '撤不了：「标题」有一块圈着它');
  assert.equal(say([one('at', { layer: 'gone', why: '那一层已经不在了' })]), '撤不了：那一层已经不在了');
  assert.equal(say([one('at'), one('at', { layer: 'warm' })], true), '有 2 处后来又改过，留着没动');
});

test('模块重启后认出来的重交：没有 undone 也照样算做成了', async () => {
  const it = desk(() => receipt({ 'layers/title': TITLE }, 13, { version: 9, recorded: true }));
  assert.deepEqual(await it.layers.act({ do: 'undo' }), { version: 9 });
  assert.deepEqual([it.layers.steps().undo, it.said], [{ say: '挪了「标题」' }, []]);
});

test('批注的位置：三种样子都照原样来回；认不出的当整张图，记着是对哪一张说的', () => {
  const how = places(() => SRC.slice(0, 16));
  const src = SRC.slice(0, 16);
  for (const location of [
    { layer: 'title', p: [40, -120], at: [2056, 2580], src },
    { layer: 'photo', p: [1620, 1420], at: [1620, 1420], src, area: { type: 'polygon', points: [[1200, 1500], [1500, 1420], [1620, 1700]] } },
  ]) assert.deepEqual(how.stored(how.shown(location)), location);
  assert.equal(how.shown({ whole: true, src }), '');
  assert.deepEqual(how.stored(''), { whole: true, src });
  assert.deepEqual(how.stored('', { layer: 'title', p: [1, 2], at: [3, 4], src: 'x', kept: 1 }), { kept: 1, whole: true, src });
});

test('没送到的留底：重开一页原样再交，编号、画面、那一栈都不变；做成了就清掉，说补上了几处；栈的名字一直在', async () => {
  const unsent = drawer();
  const first = desk(() => new Promise(() => {}), { unsent });
  void first.layers.act({ do: 'move', layer: 'title', to: [7, 7] });
  void first.layers.act({ do: 'hide', layer: 'logo', hidden: true });
  await turns();
  const [sent] = first.acts();
  unsent.leave();
  assert.equal(unsent.cell.now.unsent[0].steps.length, 2);

  const later = drawer(unsent.cell);
  const told = [];
  later.listen((result) => told.push(result));
  const again = desk((route, body) => receipt({ [`layers/${body.layer}`]: again.at(body.layer) }, 13), { unsent: later, page: 'p-9999' });
  assert.equal(again.stack, first.stack);
  const mine = again.layers.act({ do: 'move', layer: 'logo', to: [3, 3] });
  await mine;
  later.leave();
  assert.deepEqual(again.acts().map(({ writeId, origin }) => [writeId, origin]), [['p-7k2m-1', 'p-7k2m'], ['p-7k2m-2', 'p-7k2m'], ['p-9999-1', 'p-9999']]);
  assert.deepEqual(again.acts()[0], sent, '一个字不差');
  assert.deepEqual([told, unsent.cell.now.unsent], [[{ id: 'f1', restored: 2, lost: 0 }], []]);
  assert.equal(desk(() => null, { unsent: drawer(unsent.cell) }).stack, first.stack, '什么都没欠着，栈的名字也还在');
});

test('上次留下的那一串没做成，不牵连这一页新做的；人说了不要的不再交', async () => {
  const unsent = drawer();
  const first = desk(() => new Promise(() => {}), { unsent });
  void first.layers.act({ do: 'move', layer: 'logo', to: [7, 7] });
  void first.layers.act({ do: 'hide', layer: 'logo', hidden: true });
  unsent.leave();
  const next = drawer(unsent.cell);
  const again = desk((route, body) => {
    if (route === 'snapshot') return SNAPSHOT;
    if (body.origin === 'p-7k2m') throw refused('missing_document', '那一层已经不在了');
    return receipt({ 'layers/title': { ...TITLE, at: [3, 3] } });
  }, { unsent: next, page: 'p-9999' });
  assert.deepEqual(await again.layers.act({ do: 'move', layer: 'title', to: [3, 3] }), { version: 8 });
  next.leave();
  assert.deepEqual([again.acts().length, again.said, unsent.cell.now.unsent.map((one) => one.stuck)], [3, [], [{ count: 1, words: [], why: '那一层已经不在了' }]], '底里那一条留着，顶上说，不另闪一句');

  const other = drawer();
  const gone = desk(() => {
    throw refused('unavailable', '连不上');
  }, { unsent: other });
  void gone.layers.act({ do: 'move', layer: 'title', to: [1, 1] });
  await turns();
  other.discard('f1');
  const before = gone.acts().length;
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(gone.acts().length <= before + 1);
  assert.equal(drawer(other.cell).leftovers('f1', 'image').length, 0);
});

test('图在外面换过：原来撤得了的说一句，栈就空了；没得撤的不说', async () => {
  const swapped = { type: 'change', epoch: '9f2c', seq: 14, version: 9, actor: 'external', changes: { canvas: { ...SNAPSHOT.documents[0].data, src: PX } } };
  const quiet = desk(() => null);
  await turns();
  quiet.take(swapped);
  assert.deepEqual(quiet.said, []);
  const it = desk(() => receipt({ 'layers/title': TITLE }));
  await it.layers.act({ do: 'move', layer: 'title', to: [1, 1] });
  it.take(swapped);
  assert.deepEqual([it.said, it.layers.steps()], [['图在外面换过，之前的撤销用不上了，要回去看旧版本'], EMPTY]);
});

test('第一次改之前要说的那句：头一回改时说一次，人的、助手的都算；助手改了哪几层告诉画面', async () => {
  const snapshot = { ...SNAPSHOT, note: NOTE };
  const it = desk(() => receipt({ 'layers/title': TITLE }), { snapshot });
  await it.layers.act({ do: 'move', layer: 'title', to: [1, 1] });
  await it.layers.act({ do: 'move', layer: 'title', to: [2, 1] });
  assert.deepEqual(it.said, [NOTE]);
  const by = desk(() => null, { snapshot });
  const agents = [];
  by.layers.onChange(({ agent }) => agent && agents.push(agent));
  by.take({ type: 'change', epoch: '9f2c', seq: 13, version: 8, actor: 'agent', changes: { 'layers/title': TITLE, 'layers/logo': null } });
  assert.deepEqual([by.said, agents], [[NOTE], [['layers/title']]]);
});

/** 一层新的字。 */
const line = (t) => ({ do: 'add', layer: `text-${t}`, data: { kind: 'text', name: t, at: [9, 9], text: { ...TITLE.text, t } } });

test('放下一步：后面撤它的、重做它的、动它那一层的跟着放下；撤别的照交', async () => {
  let open;
  const gate = new Promise((resolve) => { open = resolve; });
  const it = desk(async (route, body) => {
    await gate;
    if (body.layer === 'text-甲') throw refused('too_large', '这张图放不下更多了');
    return receipt({});
  });
  const { act } = it.layers;
  const all = [act({ do: 'move', layer: 'title', to: [1, 1] }), act(line('甲')), act({ do: 'move', layer: 'text-甲', to: [2, 2] }), act({ do: 'undo' }), act({ do: 'undo' }), act({ do: 'undo' }), act({ do: 'redo' }), act({ do: 'hide', layer: 'logo', hidden: true })];
  open();
  const got = await Promise.all(all);
  assert.deepEqual(it.acts().map((one) => one.do), ['move', 'add', 'undo', 'redo', 'hide'], '第三下撤的是挪标题，重做的也是它');
  assert.deepEqual([got.map(Boolean), it.said], [[true, false, false, false, false, true, true, true], ['这张图放不下更多了']]);
});

test('收下了、可是没成为一步：撤它的、重做它的跟着放下，不去退更早的那一步', async () => {
  const steps = { undo: { say: '更早的一步' }, redo: null };
  const run = async (first, answer) => {
    let open;
    const gate = new Promise((resolve) => { open = resolve; });
    const it = desk(async (route, body, nth) => {
      await gate;
      return nth === 1 ? { ...answer, steps } : receipt({});
    });
    const { act } = it.layers;
    const all = [...first, { do: 'move', layer: 'title', to: [1, 1] }, { do: 'undo' }].map(act);
    open();
    return [(await Promise.all(all)).map(Boolean), it.acts().map((one) => one.do), it.said];
  };
  assert.deepEqual(
    await run([{ do: 'hide', layer: 'logo', hidden: true }, { do: 'undo' }, { do: 'redo' }], receipt({ 'layers/logo': { ...LOGO, hidden: true } }, 13, { idle: true })),
    [[true, false, false, true, true], ['hide', 'move', 'undo'], ['别处已经改成这样了，这一步没有可撤的']],
  );
  // 撤不成的，为什么由画面照 undone 说，这里不多说。
  assert.deepEqual(
    await run([{ do: 'undo' }, { do: 'redo' }], receipt({}, 13, { idle: true, undone: { done: false, say: '更早的一步', skipped: [] } })),
    [[true, false, true, true], ['undo', 'move', 'undo'], []],
  );
});

/** 一步的名字：加的是哪一层，挪的是哪一层的第几下。 */
const stepOf = ({ layer, to }) => (to ? `${layer}@${to[0]}` : layer);
/** 照种子随机地加、挪、撤、重做，都排着没有回音；角标那一层有一半的时候被助手删了。回答人这边最后留下的、不收的。 */
function shuffle(seed, act) {
  const r = random(seed);
  const [mine, back, bad, log] = [[], [], new Set(), []];
  const gone = r.int(2) === 0 ? 'logo' : null;
  for (let i = 0; i < 12; i += 1) {
    const what = r.pick(['add', 'add', 'move', 'undo', 'undo', 'redo']);
    if (what === 'add' || what === 'move') {
      const step = what === 'add' ? line(`字${i}`) : { do: 'move', layer: r.pick(['logo', 'title']), to: [i, i] };
      if (what === 'add' ? r.int(3) === 0 : step.layer === gone) bad.add(stepOf(step));
      mine.push(stepOf(step));
      back.length = 0;
      void act(step);
    } else {
      const [from, to] = what === 'undo' ? [mine, back] : [back, mine];
      if (from.length === 0) continue; // 没得撤的按不动
      to.push(from.pop());
      void act({ do: what });
    }
    log.push(what);
  }
  return { mine, bad, log: `种子 ${seed}：${log.join('、')}，没收的 ${[...bad]}` };
}
/** 模块那边的栈：`refuse(哪一步)` 是收不收，不收的抛什么。 */
function stackOf(refuse) {
  const [made, unmade] = [[], []];
  return { made, answer(body) {
    if (body.do === 'undo' || body.do === 'redo') {
      const [from, to] = body.do === 'undo' ? [made, unmade] : [unmade, made];
      if (from.length > 0) to.push(from.pop());
      return receipt({});
    }
    const no = refuse(stepOf(body));
    if (no) throw no;
    made.push(stepOf(body));
    unmade.length = 0;
    return receipt({});
  } };
}

/** 加的放不下，挪的那一层没了。 */
const whyNot = (step) => (step.startsWith('text-') ? refused('too_large', '放不下') : refused('missing_document', '那一层已经不在了'));

test('随便什么先后、随便哪几步没收：做成的正好是人留下的减去没收的；关掉重开再补交也一样，留给人看的正好是没收的那几句', async () => {
  for (let seed = 1; seed <= 200; seed += 1) {
    let open;
    const gate = new Promise((resolve) => { open = resolve; });
    let bad;
    const module = stackOf((step) => bad.has(step) && whyNot(step));
    const it = desk(async (route, body) => {
      await gate;
      return module.answer(body);
    });
    const now = shuffle(seed, it.layers.act);
    bad = now.bad;
    open();
    await turns(60);
    assert.deepEqual(module.made, now.mine.filter((one) => !bad.has(one)), now.log);

    // 没有一步收到回音就关了；`all`：图在外面换过，全都不收。
    for (const all of [false, true]) {
      const unsent = drawer();
      const { mine, log } = shuffle(seed, desk(() => new Promise(() => {}), { unsent }).layers.act);
      unsent.leave();
      const next = drawer(unsent.cell);
      const told = [];
      next.listen((result) => told.push(result));
      const later = stackOf((step) => (all ? refused('stale', '图在外面换过，这一步没做') : bad.has(step) && whyNot(step)));
      desk((route, body) => (route === 'snapshot' ? SNAPSHOT : later.answer(body)), { unsent: next, page: 'p-9999' });
      await turns(60);
      const lost = mine.filter((one) => one.startsWith('text-') && (all || bad.has(one))).map((one) => one.replace('text-', ''));
      assert.deepEqual([told.length > 0 ? told[0].stuck?.stuck.words ?? [] : [], later.made], [lost, mine.filter((one) => !all && !bad.has(one))], `${log}，全不收：${all}`);
    }
  }
});

test('上次留下的没做成：留在格子里，看得到原话；再开还在，不再自己重交；人撤掉的不算；点了不要了才清', async () => {
  const unsent = drawer();
  const first = desk(() => new Promise(() => {}), { unsent });
  void first.layers.act(line('一整段话'));
  void first.layers.act({ do: 'set', layer: 'text-一整段话', set: { 'text.t': '一整段话，改过' } });
  void first.layers.act({ do: 'move', layer: 'title', to: [7, 7] });
  void first.layers.act(line('写了又撤的'));
  void first.layers.act({ do: 'undo' });
  unsent.leave();
  for (const what of ['重交，没做成', '再开一次']) {
    const next = drawer(unsent.cell);
    const told = [];
    next.listen((result) => told.push(result));
    const again = desk((route) => {
      if (route === 'snapshot') return SNAPSHOT;
      throw refused('stale', '图在外面换过，这一步没做');
    }, { unsent: next, page: 'p-9999' });
    await turns(20);
    assert.equal(again.acts().length, what === '再开一次' ? 0 : 1, what);
    const [{ stuck: one, restored }] = told;
    assert.deepEqual([told.length, restored, one.stuck, again.said], [1, 0, { count: 2, words: ['一整段话，改过'] }, []], what);
    if (what === '再开一次') next.settle(one);
    next.leave();
    assert.equal((unsent.cell.now?.unsent ?? []).length, what === '再开一次' ? 0 : 1);
  }
  // 说得出为什么的带上。
  const some = drawer();
  void desk(() => new Promise(() => {}), { unsent: some }).layers.act(line('字'));
  some.leave();
  const later = drawer(some.cell);
  const told = [];
  later.listen((result) => told.push(result));
  desk(() => { throw refused('too_large', '这张图放不下更多了'); }, { unsent: later, page: 'p-9999' });
  await turns(20);
  assert.equal(told[0].stuck.stuck.why, '这张图放不下更多了');
});

test('手上还没算一步的也存底、也算没存的；不算「没写成」。重开照样子补上，一样一个编号，样子变了就换号', async () => {
  const unsent = drawer();
  const it = desk(() => receipt({ 'layers/title': TITLE }), { unsent });
  const hand = { steps: [], coming: [] };
  const changed = it.layers.inHand(() => hand);
  const kept = () => (unsent.leave(), unsent.cell.now?.unsent ?? []);
  await turns();
  assert.deepEqual(kept(), []);
  hand.steps = [line('打了一半')];
  changed();
  assert.deepEqual([it.pending.at(-1), it.layers.caughtUp(), await it.layers.settled(), it.acts()], [1, true, true, []]);
  const [{ steps: [one] }] = kept();
  hand.steps = [line('打了一半')];
  changed();
  assert.equal(kept()[0].steps[0].body.writeId, one.body.writeId, '没变还是它');
  hand.steps = [line('打了一半又接着')];
  changed();
  const [{ steps: [two] }] = kept();
  assert.notEqual(two.body.writeId, one.body.writeId, '别的页可能已经照旧样子补交过');
  // 做成一步以后，手上的排在它后面。
  await it.layers.act({ do: 'move', layer: 'title', to: [1, 1] });
  assert.ok(kept()[0].steps[0].after >= 1 && kept()[0].steps[0].body.writeId !== it.acts()[0].writeId);

  const later = drawer(unsent.cell);
  const told = [];
  later.listen((result) => told.push(result));
  const again = desk(() => receipt({}), { unsent: later, page: 'p-9999' });
  await turns(20);
  assert.deepEqual(again.acts(), [two.body], '一个字不差');
  assert.deepEqual([told, again.stack], [[{ id: 'f1', restored: 1, lost: 0 }], it.stack], '撤得回：还是那一栈');
  hand.steps = [];
  changed();
  assert.equal(it.pending.at(-1), 0);
});

test('上次留下的裁剪没做成：改了几回都算一处，和图层分开数', async () => {
  const unsent = drawer(), first = desk(() => new Promise(() => {}), { unsent });
  void first.layers.act({ do: 'frame', set: { round: 3 } });
  void first.layers.act({ do: 'frame', set: { fill: 'blur' } });
  void first.layers.act({ do: 'move', layer: 'title', to: [7, 7] });
  unsent.leave();
  const next = drawer(unsent.cell), told = [];
  next.listen((result) => told.push(result));
  desk((route) => {
    if (route === 'snapshot') return SNAPSHOT;
    throw refused('stale', '图在外面换过，这一步没做');
  }, { unsent: next, page: 'p-9999' });
  await turns(20);
  assert.deepEqual(told.map(({ stuck }) => stuck.stuck), [{ count: 2, words: [] }]);
});

test('图传到一半页面没了：下次打开说得出是哪一张；传完了就不提', async () => {
  const unsent = drawer();
  const it = desk(() => receipt({}), { unsent });
  let coming = ['小标'];
  const changed = it.layers.inHand(() => ({ steps: [], coming }));
  changed();
  assert.equal(it.pending.at(-1), 1);
  unsent.leave();
  const later = drawer(unsent.cell);
  const told = [];
  later.listen((result) => told.push(result));
  const again = desk(() => receipt({}), { unsent: later, page: 'p-9999' });
  await turns(20);
  assert.deepEqual([again.acts(), told[0].stuck.stuck], [[], { count: 1, words: ['「小标」这张图（没传完）'], why: '「小标」没传完，页面就关了，要的话再放一次' }]);
  coming = [];
  changed();
  unsent.leave();
  assert.equal(it.pending.at(-1), 0);
});

test('不能改的时候做一步：说为什么，不闷着', async () => {
  const locked = desk(() => null, { snapshot: { ...SNAPSHOT, problem: { code: 'read_only', message: '这一种只能看', saveAs: true } } });
  assert.equal(await locked.layers.act({ do: 'move', layer: 'title', to: [1, 1] }), null);
  const over = desk(() => null);
  over.take({ type: 'gone' });
  assert.equal(await over.layers.act({ do: 'move', layer: 'title', to: [1, 1] }), null);
  assert.deepEqual([locked.said, over.said, locked.acts(), over.acts()], [['这一种只能看'], ['这张图已经停止同步，这一步没做'], [], []]);
});

test('放弃了改动、没走成：连上以后接着交，不停在「保存中」', async () => {
  const unsent = drawer();
  let off = true;
  const it = desk(() => {
    if (off) throw refused('unavailable', '连不上');
    return receipt({ 'layers/title': TITLE });
  }, { unsent });
  void it.layers.act({ do: 'move', layer: 'title', to: [1, 1] });
  await turns();
  const undo = unsent.discard('f1');
  await new Promise((resolve) => setTimeout(resolve, 20));
  const before = it.acts().length;
  undo();
  off = false;
  it.take({ type: 'connection', connected: true });
  for (let i = 0; i < 200 && !it.layers.caughtUp(); i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual([it.acts().length > before, it.pending.at(-1)], [true, 0]);
});

test('断线期间底图换了：问到栈真的空了才说；还有得撤就不说。问不到再问', async () => {
  const swapped = { ...SNAPSHOT, seq: 20, version: 9, documents: SNAPSHOT.documents.map((one) => (one.path === 'canvas' ? { ...one, data: { ...one.data, src: PX } } : one)) };
  const top = { undo: { say: '挪了「标题」' }, redo: null };
  for (const [now, said] of [[EMPTY, ['图在外面换过，之前的撤销用不上了，要回去看旧版本']], [top, []]]) {
    let [answer, broken] = [EMPTY, 0];
    const it = desk(() => receipt({ 'layers/title': TITLE }), { steps: () => {
      if (broken-- > 0) throw refused('unavailable', '连不上');
      return answer;
    } });
    await it.layers.act({ do: 'move', layer: 'title', to: [1, 1] });
    [answer, broken] = [now, 1];
    it.take(swapped);
    assert.deepEqual([it.said, it.layers.steps().undo !== null], [[], true], '还不知道，先不说');
    for (let i = 0; i < 100 && broken >= 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 2));
    await turns();
    assert.deepEqual([it.said, it.layers.steps()], [said, now]);
  }
});

test('手上的东西归谁：等来的不收框、不换手上的；看着旧版本先留着，回到现在再加', async () => {
  const it = desk((route, body) => receipt({}, 13), {});
  const said = [];
  const camera = { get: () => ({ x: 0, y: 0, zoom: 1, fitted: true }), subscribe: () => () => {} };
  const one = createDesk({ layers: it.layers, sight: {}, camera, touch: false, say: (text) => said.push(text), changed() {} });
  const typing = { on: true, ended: 0 };
  one.onTyping({ on: () => typing.on, end: () => { typing.ended += 1; }, step: () => null });
  await turns();
  const pictured = { do: 'add', layer: 'pic-1', data: { kind: 'picture', name: '小标', px: PX, at: [1, 1], size: [9, 9] } };
  await one.arrive(pictured);
  assert.deepEqual([it.acts().length, typing.ended, one.offer({ picked: { id: 'title', p: null } }), one.hand.get().picked], [1, 0, false, null]);
  typing.on = false;
  assert.equal(one.offer({ picked: { id: 'title', p: null } }), true);

  const old = new Map(it.layers.docs());
  one.see(old);
  const late = one.arrive({ ...pictured, layer: 'pic-2' });
  assert.deepEqual([one.offer({}), await one.act({ do: 'move', layer: 'title', to: [1, 1] }), said], [false, null, ['正在看旧版本，回到现在再改']]);
  assert.deepEqual([it.acts().length, it.pending.at(-1)], [1, 1], '留着，也算没存的');
  one.see(null);
  assert.ok(await late);
  assert.deepEqual([it.acts().length, it.acts()[1].layer, it.pending.at(-1)], [2, 'pic-2', 0]);

  // 看着旧版本时要换文件了：留着的交出去，眼前的不变。
  one.see(old);
  const third = one.arrive({ ...pictured, layer: 'pic-3' });
  one.finish();
  assert.ok(await third);
  assert.deepEqual([one.viewing(), it.acts().length, it.pending.at(-1)], [true, 3, 0]);
  one.stop();
});

/* ---- 接上假模块 ---- */
for (const late of [false, true]) test(`假模块：恢复到换图以前、再撤销那次恢复，${late ? '回答先到' : '事件先到'}：撤销重做和模块说的一样，不说用不上了`, async (t) => {
  const it = await world(t, { 'a.png': picture(300, 200) });
  const { id, part, layers, again } = await it.open('a.png');
  const [said, held] = [[], []];
  let hold = false;
  layers.onChange((event) => event.said && said.push(event.said));
  const from = await it.buffer.snapshot(id);
  const stop = await it.buffer.connect(id, { since: from.seq, epoch: from.epoch }, { send: (event) => event.type === 'change' && (hold ? held.push(event) : part.take(event)) });
  t.after(() => stop?.());
  const truth = async () => (await it.ask(`files/files/${id}/steps?stack=${part.stack}`)).json();
  const agree = async () => {
    for (let i = 0; i < 100; i += 1) {
      const [{ undo, redo }, now] = [await truth(), layers.steps()];
      if (JSON.stringify([undo, redo]) === JSON.stringify([now.undo, now.redo]) && layers.caughtUp()) return now;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.fail(`一直不一样：页面 ${JSON.stringify(layers.steps())}，模块 ${JSON.stringify(await truth())}`);
  };
  const add = (n, at) => layers.act({ do: 'add', layer: `text-${n}`, data: { kind: 'text', name: `字${n}`, at, text: words } });
  await add(1, [150, 100]);
  await it.put('a.png', picture(300, 200, { seed: 9 }));
  await it.buffer.snapshot(id, { checkDisk: true });
  await again();
  await add(2, [50, 60]);
  await agree();
  said.length = 0;
  const { current, versions } = await (await it.ask(`files/files/${id}/history`, { session: 's1', scope: 'all' })).json();
  const target = versions.find((one) => one.say === '加了「字1」');
  await it.ask(`files/files/${id}/history/restore`, { session: 's1', stack: part.stack, current, version: target.n ?? target.version });
  part.again();
  assert.ok((await agree()).undo);
  hold = late;
  assert.ok(await layers.act({ do: 'undo' }));
  hold = false;
  for (const event of held.splice(0)) part.take(event);
  await agree();
  assert.deepEqual(said, []);
});

const words = { t: '周末 AB', size: 40, weight: 700, color: '#4a2410', align: 'center', line: 1.2 };

test('假模块：加字、挪、藏、换先后、撤销重做，写进文件的就是合成的那一张', async (t) => {
  const it = await world(t, { 'a.png': picture(300, 200) });
  const { id, layers, at, again } = await it.open('a.png');
  assert.equal((await layers.act({ do: 'add', layer: 'text-1', data: { kind: 'text', name: '周末', at: [150, 100], text: words } })).version > 0, true);
  await layers.act({ do: 'add', layer: 'spot-1', data: { kind: 'adjust', name: '圈的一块', adjust: { type: 'tone', light: 40, contrast: 0, warm: 0, saturation: 0 }, area: { type: 'polygon', points: [[10, 10], [200, 20], [90, 150]], feather: 4 } } });
  assert.deepEqual(at('spot-1').area.about.map((one) => one.layer), ['photo'], '圈的是哪一层由模块填');
  await layers.act({ do: 'move', layer: 'text-1', to: [120, 90] });
  const ordered = await layers.act({ do: 'order', layer: 'text-1', after: 'spot-1' });
  assert.deepEqual(doc.layersOf(layers.docs()).map((one) => one.id), ['photo', 'spot-1', 'text-1']);
  assert.deepEqual([layers.steps().undo.say, layers.steps().redo], ['换了「周末」的先后', null]);
  assert.equal(ordered.step, layers.steps().undo.id, '做成的一步带着它在账上的编号');
  const undone = await layers.act({ do: 'undo' });
  assert.deepEqual([undone.undone.say, undone.undone.of, layers.steps().redo], ['换了「周末」的先后', ordered.step, { id: undone.step, say: '换了「周末」的先后' }]);
  await layers.act({ do: 'undo' });
  assert.deepEqual(at('text-1').at, [150, 100]);
  const redone = await layers.act({ do: 'redo' });
  assert.deepEqual([redone.undone.of !== ordered.step, redone.step], [true, layers.steps().undo.id]);
  assert.deepEqual(at('text-1').at, [120, 90]);

  await it.buffer.flush(id);
  const written = await decodePng(await it.disk('a.png'));
  const text = await layers.made({ do: 'text', n: 1, slot: 's', text: words, glow: null });
  const block = { w: text.w, h: text.h, at: text.at, data: await inflate(await layers.bytes(text.key)) };
  const base = await decodePng(picture(300, 200));
  const [stack, get] = scene.scene(layers.docs(), { n: 1, pieceOf: (layer) => (layer.kind === 'photo' ? { ...base, at: [0, 0] } : block) });
  assert.ok(Buffer.from(core.render(stack, get, 0, 0, 300, 200)).equals(Buffer.from(written.data)));
  await again();
  assert.equal(at('text-1').name, '周末', '写回以后还是一层一层的');
});

/** 两层先后一样：挪走 `m`，别的画面在原处加了 `n`，再把那一下挪撤销。模块那边走一遍，页面照事件跟上。 */
async function tied(t) {
  const it = await world(t, { 'a.png': picture(300, 200) });
  const { id, layers, again } = await it.open('a.png');
  const text = (layer, more) => ({ do: 'add', layer, data: { kind: 'text', name: layer, at: [150, 100], text: words }, ...more });
  for (const action of [text('a'), text('z'), text('m', { after: 'a' }), { do: 'order', layer: 'm', after: 'z' }]) assert.ok(await layers.act(action));
  const src = layers.docs().get('canvas').src;
  await it.ask(`files/files/${id}/act`, { session: 's1', origin: 'p-other', writeId: 'p-other-1', stack: 's-other', src, ...text('n', { after: 'a' }) });
  await again();
  assert.ok(await layers.act({ do: 'undo' }));
  const order = () => doc.layersOf(layers.docs()).map((one) => one.id);
  assert.equal(layers.docs().get('layers/m').place.ord, layers.docs().get('layers/n').place.ord);
  assert.deepEqual(order(), ['photo', 'a', 'm', 'n', 'z']);
  return { layers, again, order, text };
}
for (const [what, action, want] of [
  ['加在那一层上面', (text) => text('new', { after: 'm' }), ['photo', 'a', 'm', 'new', 'n', 'z']],
  ['换到那一层上面', () => ({ do: 'order', layer: 'z', after: 'm' }), ['photo', 'a', 'm', 'z', 'n']],
]) test(`先后一样时，${what}：页面先画的次序和模块算完的一样，不跳`, async (t) => {
  const { layers, again, order, text } = await tied(t);
  const made = layers.act(action(text));
  const [drawn, first] = [order(), layers.docs()];
  assert.ok(await made);
  await again();
  assert.deepEqual([drawn, order()], [want, want]);
  assert.deepEqual(new Map([...layers.docs()].sort()), new Map([...first].sort()), '每一层都和模块写下的一模一样');
});

test('假模块：切块、缩小图、只能看、另存、图在外面换过', async (t) => {
  const it = await world(t, { 'a.png': picture(1100, 300), 'b.heic': picture(40, 30, { kind: 'heic' }) });
  const { id, layers, again } = await it.open('a.png');
  const { src } = layers.docs().get('canvas');
  const { tiles } = await layers.made({ do: 'tiles', n: 1, slot: 't', src, tiles: [[0, 0], [1, 0]] });
  assert.deepEqual(tiles.map(({ w, h }) => [w, h]), [[1024, 300], [76, 300]]);
  const [half] = (await layers.made({ do: 'tiles', n: 8, slot: 't', src, tiles: [[0, 0]] })).tiles;
  const { w, h, data } = await decodePng(await layers.bytes(half.key));
  assert.deepEqual([w, h, data.length], [138, 38, 138 * 38 * 4]);
  const small = await layers.made({ do: 'scale', n: 2, slot: 'p', px: src, size: [480, 160] });
  assert.deepEqual([small.as, small.w, small.h, small.at], ['rgba-deflate', 240, 80, [0, 0]]);
  assert.deepEqual(await layers.saveAs(), { path: 'a 2.png', w: 1100, h: 300 });

  const seen = await it.open('b.heic');
  assert.deepEqual(seen.layers.readOnly(), { message: VIEW_ONLY, saveAs: true });
  assert.deepEqual(await seen.layers.saveAs(), { path: 'b 2.png', w: 40, h: 30 });

  await it.put('a.png', picture(500, 300, { seed: 9 }));
  await it.buffer.snapshot(id, { checkDisk: true });
  let said = null;
  layers.onChange((event) => { said ??= event.said ?? null; });
  assert.equal(await layers.act({ do: 'hide', layer: 'photo', hidden: true }), null);
  assert.equal(said, '图在外面换过，这一步没做');
  await again();
  assert.equal(layers.docs().get('canvas').w, 500);
  it.fake.once('made', new BufferError('unavailable', '算图没做成'));
  await assert.rejects(layers.made({ do: 'tiles', n: 1, slot: 't', src: layers.docs().get('canvas').src, tiles: [[0, 0]] }), { code: 'unavailable' });
});

test('假模块：交一张图上去再放进框里；撤销只退自己的，助手后来改过的留着、说清是哪一项', async (t) => {
  const it = await world(t, { 'a.png': picture(300, 200) });
  const { id, layers, at, again } = await it.open('a.png');
  const { key, size } = await layers.upload(new Blob([picture(1200, 700, { seed: 3 })]));
  assert.ok(size > 0);
  await layers.act({ do: 'add', layer: 'pic-1', data: { kind: 'picture', name: '小图', px: key, fit: [100, 50, 60, 60] } });
  assert.deepEqual([at('pic-1').of, at('pic-1').size, at('pic-1').at], [[1200, 700], [60, 35], [100, 63]]);
  await layers.act({ do: 'add', layer: 'text-1', data: { kind: 'text', name: '周末', at: [150, 100], text: words } });
  await layers.act({ do: 'set', layer: 'text-1', set: { 'text.size': 60, at: [150, 120] } });
  await it.buffer.write(id, [{ op: 'update', path: 'layers/text-1', patch: { text: { size: 50 } } }], { actor: 'agent', session: 's2' });
  await again();
  const { undone } = await layers.act({ do: 'undo' });
  assert.deepEqual(undone, { done: true, of: undone.of, say: '改了「周末」的大小', skipped: [{ layer: 'text-1', item: 'text.size', by: 'agent', why: '后来又改过' }] });
  assert.deepEqual([at('text-1').text.size, at('text-1').at], [50, [150, 100]]);
  assert.equal((await layers.act({ do: 'undo' })).undone.done, false, '助手改过的那一层不删');
  await layers.act({ do: 'undo' });
  assert.deepEqual([at('pic-1'), layers.steps().undo], [undefined, null]);
});

test('假模块：采纳、恢复带上那一栈，撤得回；旧的那张图还切得出块；字体要得到', async (t) => {
  const it = await world(t, { 'a.webp': picture(300, 200, { kind: 'webp' }) });
  const { id, part, layers, at, again } = await it.open('a.webp');
  const said = [];
  layers.onChange((event) => event.said && said.push(event.said));
  await layers.act({ do: 'add', layer: 'text-1', data: { kind: 'text', name: '周末', at: [150, 100], text: words } });
  assert.deepEqual(said, [NOTE]);
  await layers.act({ do: 'move', layer: 'text-1', to: [10, 90] });
  const { current, versions } = await (await it.ask(`files/files/${id}/history`, { session: 's1', scope: 'all' })).json();
  assert.match(versions[0].say, /挪了「周末」/);
  await it.ask(`files/files/${id}/history/restore`, { session: 's1', stack: part.stack, current, version: current - 1 });
  await again();
  assert.deepEqual(at('text-1').at, [150, 100]);
  assert.equal((await layers.act({ do: 'undo' })).undone.say, '回到第 2 版');
  assert.deepEqual(at('text-1').at, [10, 90]);
  const { src } = layers.docs().get('canvas');
  await it.put('a.webp', picture(300, 200, { seed: 9 }));
  await it.buffer.snapshot(id, { checkDisk: true });
  await again();
  assert.notEqual(layers.docs().get('canvas').src, src);
  assert.equal((await layers.made({ do: 'tiles', n: 1, slot: 't', src, tiles: [[0, 0]] })).tiles.length, 1);
  assert.deepEqual((await layers.made({ do: 'text', n: 1, slot: 's', text: words, glow: { color: '#102030', blur: 3, opacity: 1, dx: 0, dy: 0 } })).glow, [16, 32, 48]);
  assert.match(new TextDecoder().decode(await layers.font('index.css')), /unicode-range/);
});
