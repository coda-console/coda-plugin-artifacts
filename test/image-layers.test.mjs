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
import { filesHandler } from '../plugin/lib/service.mjs';
import { ahead, connectLayers, places } from '../plugin/view/host/capabilities/layers.mjs';
import { createLink } from '../plugin/view/host/link.mjs';
import { ServiceError, failureOf } from '../plugin/view/host/service.mjs';
import { decodePng, inflate } from '../vendor/open-artifacts/packages/image-editor/src/png.ts';
import { createUnsent } from '../plugin/view/host/unsent.mjs';
import { NOTE, VIEW_ONLY, fakeImages, picture } from './support/image-fake.mjs';
import { mockCoda, tempDir, workspaceOf } from './support/mock-coda.mjs';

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
function desk(answer, { snapshot = SNAPSHOT, code = { doc, core }, unsent = drawer(), page = 'p-7k2m' } = {}) {
  const asked = [];
  const said = [];
  const part = connectLayers({
    id: 'f1', session: 's1', link: createLink(), code, unsent, page, timing: { retryMs: [1], conflictMs: 1 },
    async ask(path, body) {
      const route = path.replace('files/files/f1/', '');
      asked.push([route, structuredClone(body)]);
      if (route.startsWith('steps')) return EMPTY;
      return answer(route, body, asked.filter(([one]) => one === route).length);
    },
  });
  part.capability.onChange((event) => event.said && said.push(event.said));
  part.take({ type: 'connection', connected: true });
  part.take(snapshot);
  return { ...part, layers: part.capability, asked, said, acts: () => asked.filter(([route]) => route === 'act').map(([, body]) => body), at: (id) => part.capability.docs().get(`layers/${id}`) };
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

test('图在外面换过、那一层没了：这一步和后面排着的都不做，照模块现在的重来，说一句；别的不收只放下那一个', async () => {
  for (const [code, message] of [['stale', '图在外面换过，这一步没做'], ['missing_document', '那一层已经不在了']]) {
    const fresh = { ...SNAPSHOT, seq: 20, version: 14, documents: SNAPSHOT.documents.filter(({ path }) => path !== 'layers/logo') };
    const it = desk((route) => {
      if (route === 'snapshot') return fresh;
      throw refused(code, message, { status: 409 });
    });
    const both = await Promise.all([it.layers.act({ do: 'move', layer: 'title', to: [1, 1] }), it.layers.act({ do: 'hide', layer: 'title', hidden: true })]);
    await turns();
    assert.deepEqual([both, it.acts().length, it.said], [[null, null], 1, [message]], code);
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
  assert.deepEqual([again.acts().length, again.said, unsent.cell.now.unsent], [2, ['那一层已经不在了'], []]);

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

/* ---- 接上假模块 ---- */

async function world(t, files) {
  const root = await realpath(await tempDir());
  const [state, work] = [join(root, 'state'), join(root, 'work')];
  await Promise.all([mkdir(state), mkdir(work)]);
  for (const [name, bytes] of Object.entries(files)) await writeFile(join(work, name), bytes);
  const { host } = mockCoda({ state, threads: { s1: workspaceOf(work) } });
  const buffer = createBuffer({ host, state, writeDelayMs: 60_000, watchDelayMs: 60_000, heartbeatMs: 60_000 });
  const fake = fakeImages({ state, buffer: () => buffer });
  const unregister = registerFormat(fake.format);
  const handler = fake.wrap(filesHandler(buffer, createComments({ host, state, buffer }), state));
  t.after(async () => {
    await buffer.close();
    unregister();
  });
  const raw = async (path, body) => {
    const answer = await handler(new Request(`http://service/${path.replace(/^files\//, '')}`, body === undefined ? {} : { method: 'POST', body }), { caller: { local: true }, signal: new AbortController().signal });
    if (!answer.ok) throw await failureOf(answer);
    return answer;
  };
  const ask = (path, body) => raw(path, body === undefined ? undefined : JSON.stringify(body));
  return {
    ask, fake, buffer, disk: (name) => readFile(join(work, name)), put: (name, bytes) => writeFile(join(work, name), bytes),
    async open(name) {
      const { id } = await (await ask('files/open', { session: 's1', path: name, format: 'image' })).json();
      const part = connectLayers({ id, session: 's1', link: createLink(), code: { doc, core }, unsent: createUnsent(), timing: { retryMs: [1], conflictMs: 1 }, ask: async (...args) => (await ask(...args)).json(), raw });
      const again = async () => part.take({ type: 'snapshot', ...await (await ask(`files/files/${id}/snapshot`)).json() });
      await again();
      return { id, part, again, layers: part.capability, at: (one) => part.capability.docs().get(`layers/${one}`) };
    },
  };
}
const words = { t: '周末 AB', size: 40, weight: 700, color: '#4a2410', align: 'center', line: 1.2 };

test('假模块：加字、挪、藏、换先后、撤销重做，写进文件的就是合成的那一张', async (t) => {
  const it = await world(t, { 'a.png': picture(300, 200) });
  const { id, layers, at, again } = await it.open('a.png');
  assert.equal((await layers.act({ do: 'add', layer: 'text-1', data: { kind: 'text', name: '周末', at: [150, 100], text: words } })).version > 0, true);
  await layers.act({ do: 'add', layer: 'spot-1', data: { kind: 'adjust', name: '圈的一块', adjust: { type: 'tone', light: 40, contrast: 0, warm: 0, saturation: 0 }, area: { type: 'polygon', points: [[10, 10], [200, 20], [90, 150]], feather: 4 } } });
  assert.deepEqual(at('spot-1').area.about.map((one) => one.layer), ['photo'], '圈的是哪一层由模块填');
  await layers.act({ do: 'move', layer: 'text-1', to: [120, 90] });
  await layers.act({ do: 'order', layer: 'text-1', after: 'spot-1' });
  assert.deepEqual(doc.layersOf(layers.docs()).map((one) => one.id), ['photo', 'spot-1', 'text-1']);
  assert.deepEqual(layers.steps(), { undo: { say: '换了「周末」的先后' }, redo: null });
  const undone = await layers.act({ do: 'undo' });
  assert.deepEqual([undone.undone.say, layers.steps().redo], ['换了「周末」的先后', { say: '换了「周末」的先后' }]);
  await layers.act({ do: 'undo' });
  assert.deepEqual(at('text-1').at, [150, 100]);
  await layers.act({ do: 'redo' });
  assert.deepEqual(at('text-1').at, [120, 90]);

  await it.buffer.flush(id);
  const written = await decodePng(await it.disk('a.png'));
  const text = await layers.made({ do: 'text', n: 1, slot: 's', text: words, glow: null });
  const block = { w: text.w, h: text.h, at: text.at, data: await inflate(await layers.bytes(text.key)) };
  const base = await decodePng(picture(300, 200));
  const [stack, get] = doc.scene(layers.docs(), { n: 1, pieceOf: (layer) => (layer.kind === 'photo' ? { ...base, at: [0, 0] } : block) });
  assert.ok(Buffer.from(core.render(stack, get, 0, 0, 300, 200)).equals(Buffer.from(written.data)));
  await again();
  assert.equal(at('text-1').name, '周末', '写回以后还是一层一层的');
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
  assert.deepEqual(undone, { done: true, say: '改了「周末」的大小', skipped: [{ layer: 'text-1', item: 'text.size', by: 'agent', why: '后来又改过' }] });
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
  assert.equal((await layers.act({ do: 'undo' })).undone.say, '回到以前的一版');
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
