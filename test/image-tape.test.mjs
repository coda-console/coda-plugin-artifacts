// 图片的图层能力的「录像」：同一串动作（撞了、连不上、换图、重开页面），交出去的每一条请求、每一次画面的样子、报给外壳的、
// 留底那一格，逐条和 fixtures/acts/image-tape.json 一样。那一份是把公用的一半拆进 capabilities/acts.mjs 之前录下的，拆完以及以后改公用那一半，
// 图片这头一点都不该变。录像里的 `left` 是拆之前的页面留下的底，照原样交给现在的页面。
// 图片自己的行为有意改了才重录：IMAGE_TAPE=write node --test test/image-tape.test.mjs，重录的差别逐条看过再提交。
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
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
import { createUnsent } from '../plugin/view/host/unsent.mjs';
import { random } from './support/random.mjs';

const TAPE = new URL('./fixtures/acts/image-tape.json', import.meta.url);
const [SRC, OTHER, PX] = ['9f2c', 'c0de', '51ab'].map((one) => one.padEnd(64, '0'));
const TITLE = { kind: 'text', name: '标题', by: 'agent', place: { in: null, ord: '725' }, at: [2016, 2700], text: { t: '周末领养日', size: 420, weight: 700, color: '#4a2410', align: 'center', line: 1.2 } };
const LOGO = { kind: 'picture', name: '角标', by: 'agent', place: { in: null, ord: '835' }, px: PX, of: [960, 320], at: [120, 120], size: [480, 160], opacity: 0.9 };
const PHOTO = { kind: 'photo', name: '照片', by: 'file', place: { in: null, ord: '1' }, px: SRC };
const CANVAS = { v: 1, w: 4032, h: 3024, src: SRC, kind: 'jpeg', space: 'p3' };
const NOTE = '改过以后，原来那张在版本历史里';
const SAY = { undo: { say: '挪了「标题」' }, redo: null };

const turns = async (n = 8) => {
  for (let i = 0; i < n; i += 1) await new Promise(setImmediate);
};
const pause = async () => {
  await new Promise((resolve) => setTimeout(resolve, 25));
  await turns();
};
const refused = (code, message) => Object.assign(new ServiceError(code, message), { said: true, unknown: code === 'unavailable' });
const HANG = () => new Promise(() => {});

/** 客户端里留底的那一格。钟是假的：每看一次走十秒，每次改了当场就存。 */
function drawer(cell) {
  let now = 0;
  const unsent = createUnsent({ coda: () => ({ getState: () => cell.now ?? null, setState: (value) => { cell.now = structuredClone(value); } }), clock: { now: () => (now += 10_000), setTimeout, clearTimeout }, tick: () => 0 });
  unsent.opened('f1', 's1');
  return unsent;
}
/** 底里和哪一页、几点无关的那些。 */
const kept = (cell) => cell.now && { ...cell.now, unsent: cell.now.unsent?.map(({ id: _id, at: _at, ...rest }) => rest) };

/**
 * 开一页。`line(…)` 记一条；`world` 是模块现在的样子，几页共用：snapshot、steps、answers（下一次 /act 依次怎么答）。
 */
function open(line, world, cell, page) {
  const unsent = drawer(cell);
  unsent.listen((result) => line('告诉人', page, result));
  const link = createLink();
  let shown = new Map(), order = '';
  let part = null;
  part = connectLayers({
    id: 'f1', session: 's1', link, unsent, page, code: { doc, core, scene, frame: geometry, warp, base, items, area }, timing: { retryMs: [1], conflictMs: 1, settleMs: 40 },
    report: (event) => line('报外壳', page, event),
    async ask(path, body) {
      const route = path.replace('files/files/f1/', '');
      line('问', page, route, body ?? null);
      if (route.startsWith('steps')) return structuredClone(world.steps);
      if (route === 'snapshot') return structuredClone(world.snapshot);
      const answer = world.answers.shift();
      assert.ok(answer, `没料到的请求：${route} ${JSON.stringify(body)}`);
      return answer(body);
    },
  });
  const layers = part.capability;
  layers.onChange((event) => {
    const docs = layers.docs();
    const changed = {};
    for (const path of new Set([...shown.keys(), ...docs.keys()])) if (shown.get(path) !== docs.get(path)) changed[path] = docs.get(path) ?? null;
    const now = [...docs.keys()].join(' ');
    line('画', page, { changed, ...(now === order ? {} : { order: now }), steps: layers.steps(), readOnly: layers.readOnly(), version: layers.version(), ready: layers.ready(), caughtUp: layers.caughtUp(), ...(event.said ? { said: event.said } : {}), ...(event.agent ? { agent: event.agent } : {}) });
    shown = docs;
    order = now;
  });
  const act = (action) => {
    const name = `${action.do} ${action.layer ?? ''}`;
    return layers.act(action).then((result) => line('准话', page, name, result));
  };
  const take = (event) => part.take(event);
  take({ type: 'connection', connected: true });
  take(world.snapshot);
  return { part, layers, unsent, act, take, page };
}

async function record() {
  const tape = [];
  const line = (...parts) => tape.push(JSON.stringify(parts));
  const real = { random: Math.random, error: console.error };
  Math.random = random(7).next;
  console.error = (...said) => line('控制台', ...said);
  try {
    let seq = 12;
    const snapshot = (extra = {}) => ({
      type: 'snapshot', epoch: '9f2c', seq, version: 7, saved: true, problem: null, documents: [
        { path: 'canvas', data: CANVAS }, { path: 'layers/logo', data: LOGO }, { path: 'layers/photo', data: PHOTO }, { path: 'layers/title', data: TITLE },
      ], ...extra,
    });
    const world = { snapshot: snapshot({ note: NOTE }), steps: { undo: null, redo: null }, answers: [] };
    const ok = (documents, more = {}) => () => ({ epoch: '9f2c', seq: (seq += 1), documents, version: 8, steps: SAY, ...more });
    const no = (code, message = `模块说的 ${code}`) => () => {
      throw refused(code, message);
    };
    const change = (changes, actor = 'agent', more = {}) => ({ type: 'change', epoch: '9f2c', seq: (seq += 1), version: 9, actor, changes, ...more });
    const cell = {};

    line('—— 甲页');
    const a = open(line, world, cell, 'p-a');
    await pause();
    world.answers.push(ok({ 'layers/title': { ...TITLE, at: [1, 1] } }));
    await a.act({ do: 'move', layer: 'title', to: [1, 1] });
    world.answers.push(ok({ 'layers/logo': { ...LOGO, hidden: true } }), ok({ 'layers/logo': LOGO }, { undone: { say: '藏了「角标」' }, steps: { undo: null, redo: { say: '藏了「角标」' } } }), ok({ 'layers/logo': { ...LOGO, hidden: true } }, { undone: { say: '藏了「角标」' } }));
    await a.act({ do: 'hide', layer: 'logo', hidden: true });
    await a.act({ do: 'undo' });
    await a.act({ do: 'redo' });

    line('—— 撞了两回以后收下；撞四回放下');
    world.answers.push(no('conflict'), no('conflict'), ok({ 'layers/title': { ...TITLE, at: [2, 2] } }));
    await a.act({ do: 'move', layer: 'title', to: [2, 2] });
    world.answers.push(no('conflict'), no('conflict'), no('conflict'), no('conflict'));
    await a.act({ do: 'move', layer: 'title', to: [3, 3] });

    line('—— 没听到准话，同一个编号再送');
    world.answers.push(no('unavailable'), no('unavailable'), ok({ 'layers/title': { ...TITLE, at: [4, 4] } }));
    await a.act({ do: 'move', layer: 'title', to: [4, 4] });

    line('—— 加的一层没收：动它的、撤它的跟着放下');
    const words = { t: '新的一行', size: 300, weight: 700, color: '#4a2410', align: 'center', line: 1.2 };
    world.answers.push(no('too_large', '放不下'), ok({ 'layers/logo': { ...LOGO, at: [9, 9] } }));
    await Promise.all([
      a.act({ do: 'add', layer: 'text-1', data: { kind: 'text', name: '新的一行', at: [9, 9], text: words } }),
      a.act({ do: 'set', layer: 'text-1', set: { 'text.size': 200 } }),
      a.act({ do: 'move', layer: 'logo', to: [9, 9] }),
      a.act({ do: 'order', layer: 'text-1', after: 'logo' }),
    ]);
    world.answers.push(no('too_large', '放不下'), ok({ 'layers/title': TITLE }));
    await Promise.all([a.act({ do: 'add', layer: 'text-2', data: { kind: 'text', name: '又一行', at: [9, 9], text: words } }), a.act({ do: 'undo' }), a.act({ do: 'move', layer: 'title', to: [5, 5] })]);

    line('—— 收下了可是没成为一步；撤它的跟着放下');
    world.answers.push(ok({}, { idle: true }));
    await Promise.all([a.act({ do: 'remove', layer: 'logo' }), a.act({ do: 'undo' })]);

    line('—— 模块说的几种不收');
    for (const [code, action] of [['invalid', { do: 'set', layer: 'title', set: { 'text.size': -1 } }], ['missing_document', { do: 'move', layer: 'logo', to: [6, 6] }], ['read_only', { do: 'hide', layer: 'logo', hidden: false }]]) {
      world.answers.push(no(code));
      await a.act(action);
      await pause();
    }

    line('—— 助手改的、别的页改的、事件流走一步、断了又连上');
    a.take(change({ 'layers/title': { ...TITLE, at: [7, 7] }, 'layers/logo': null }));
    a.take(change({ 'layers/logo': LOGO }));
    await pause();
    world.steps = { undo: { say: '那边加的' }, redo: null };
    a.take(change({ 'layers/title': TITLE }, 'person', { origin: 'p-other' }));
    await pause();
    a.take({ type: 'status', epoch: '9f2c', seq: (seq += 1), saved: true, problem: null });
    a.take({ type: 'connection', connected: false });
    a.take({ type: 'connection', connected: true });
    await pause();

    line('—— 只能看，又能改了');
    a.take({ type: 'status', epoch: '9f2c', seq: (seq += 1), problem: { code: 'read_only', message: '这张图只能看', saveAs: true } });
    await a.act({ do: 'move', layer: 'title', to: [8, 8] });
    a.take({ type: 'status', epoch: '9f2c', seq: (seq += 1), problem: null });

    line('—— 交的时候图在外面换过：同一张旧图上做的一起放下');
    world.answers.push(no('stale'));
    world.snapshot = snapshot({ seq: (seq += 1), documents: snapshot().documents.map((one) => (one.path === 'canvas' ? { path: 'canvas', data: { ...CANVAS, src: OTHER } } : one)) });
    world.steps = { undo: null, redo: null };
    await Promise.all([a.act({ do: 'move', layer: 'title', to: [9, 1] }), a.act({ do: 'hide', layer: 'logo', hidden: true })]);
    await pause();

    line('—— 事件里看见外面换了图');
    world.answers.push(ok({ 'layers/title': { ...TITLE, at: [9, 2] } }));
    await a.act({ do: 'move', layer: 'title', to: [9, 2] });
    a.take(change({ canvas: CANVAS }, 'external'));
    await pause();
    line('等到了', await a.layers.settled());

    line('—— 手上还没算一步的，加上连不上，页面就关了');
    const hand = { steps: [{ do: 'add', layer: 'text-3', data: { kind: 'text', name: '正打着的', at: [1, 2], text: { ...words, t: '正打着的' } } }], coming: ['猫.png'] };
    const held = a.layers.inHand(() => hand);
    held();
    hand.steps[0].data.text.t = '又打了几个字';
    held();
    line('底', kept(cell));
    world.answers.push(HANG);
    void a.act({ do: 'move', layer: 'title', to: [11, 11] });
    void a.act({ do: 'hide', layer: 'logo', hidden: true });
    void a.act({ do: 'remove', layer: 'logo' });
    await turns();
    line('等不到', await a.layers.settled());
    a.unsent.leave();
    line('底', kept(cell));
    const left = structuredClone(cell.now);
    a.part.close();
    await turns();

    line('—— 乙页：上次留下的先交；加的那一层没收，跟它的放下，别的照交');
    world.snapshot = snapshot({ seq: (seq += 1) });
    world.answers.push(
      ok({ 'layers/title': { ...TITLE, at: [11, 11] } }), no('missing_document', '那一层已经不在了'), ok({ 'layers/logo': null }),
      no('too_large', '放不下'), ok({ 'layers/title': TITLE }),
    );
    const b = open(line, world, cell, 'p-b');
    await b.act({ do: 'move', layer: 'title', to: [12, 12] });
    await pause();
    b.unsent.leave();
    line('底', kept(cell));
    b.part.close();

    line('—— 丙页：没做成的摆着，不再交；多出一种不认识的文档就只能看；文件没了');
    world.snapshot = snapshot({ seq: (seq += 1) });
    const c = open(line, world, cell, 'p-c');
    await pause();
    c.take(change({ 'later/thing': { v: 9 } }));
    await c.act({ do: 'move', layer: 'title', to: [1, 1] });
    c.take(change({ 'later/thing': null }));
    c.take({ type: 'gone', epoch: '9f2c', seq: (seq += 1) });
    await c.act({ do: 'move', layer: 'title', to: [1, 1] });
    line('底', kept(cell));
    line('给出来的', Object.keys(c.part).sort(), Object.keys(c.layers).sort());

    line('—— 另一格：只有一张没传完的图');
    world.snapshot = snapshot({ seq: (seq += 1) });
    const half = {};
    const d = open(line, world, half, 'p-d');
    await pause();
    d.layers.inHand(() => ({ steps: [], coming: ['狗.png'] }))();
    d.unsent.leave();
    line('底', kept(half));
    d.part.close();
    const e = open(line, world, half, 'p-e');
    await pause();
    line('底', kept(half));
    e.part.close();
    assert.deepEqual(world.answers, []);
    return { tape, left };
  } finally {
    Math.random = real.random;
    console.error = real.error;
  }
}

test('图片的录像：请求、画面、报外壳的、留底，逐条和拆之前一样', async () => {
  const now = await record();
  if (process.env.IMAGE_TAPE === 'write') {
    await mkdir(new URL('./', TAPE), { recursive: true });
    await writeFile(TAPE, `{\n"left": ${JSON.stringify(now.left)},\n"tape": [\n${now.tape.map((one) => JSON.stringify(one)).join(',\n')}\n]\n}\n`);
  }
  const was = JSON.parse(await readFile(TAPE, 'utf8'));
  for (let i = 0; i < Math.max(was.tape.length, now.tape.length); i += 1) assert.equal(now.tape[i], was.tape[i], `第 ${i + 1} 条不一样（前一条：${was.tape[i - 1]}）`);
  assert.deepEqual(now.left, was.left);
});

test('拆之前的页面留下的底，现在的页面照原编号、原样送得出去，只送一次', async () => {
  const { left } = JSON.parse(await readFile(TAPE, 'utf8'));
  const cell = { now: structuredClone(left) };
  const old = left.unsent[0].steps.filter(({ body }) => body);
  assert.ok(old.length >= 4 && left.unsent[0].kind === 'image', '录像里那份底不对，这一条是空的');
  const sent = [];
  const world = {
    snapshot: { type: 'snapshot', epoch: '9f2c', seq: 40, version: 7, problem: null, documents: [{ path: 'canvas', data: CANVAS }, { path: 'layers/photo', data: PHOTO }, { path: 'layers/title', data: TITLE }, { path: 'layers/logo', data: LOGO }] },
    steps: { undo: null, redo: null },
    answers: old.map(() => (body) => (sent.push(body), { epoch: '9f2c', seq: 40 + sent.length, documents: {}, version: 8, steps: SAY })),
  };
  const page = open(() => {}, world, cell, 'p-new');
  await pause();
  assert.deepEqual(sent, old.map(({ body }) => body));
  assert.equal(page.part.stack, old[0].body.stack, '撤销那一栈还是原来的名字（ca-image-stack: 那个键认得出）');
  const resent = [];
  const again = open((what, _page, route) => void (what === '问' && route === 'act' && resent.push(route)), world, cell, 'p-newer');
  await pause();
  assert.deepEqual([resent, sent.length], [[], old.length], '送成了的，再开一页不再送');
  again.part.close();
  page.part.close();
});
