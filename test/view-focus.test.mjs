// focus 能力（plugin/view/host/capabilities/focus.mjs）接真的模块：多久报一次、失焦时的「没选」不算、重连后重报、
// 指着的取来和收掉、旧版模块没有这几条路由时照旧能用。
import assert from 'node:assert/strict';
import test from 'node:test';
import { makeAnchor } from '../plugin/lib/text/anchor.mjs';
import { connectDb } from '../plugin/view/host/capabilities/db.mjs';
import { connectFocus } from '../plugin/view/host/capabilities/focus.mjs';
import { baselineEnv } from './support/baseline.mjs';
import { FILE } from './support/env.mjs';
import { request, sleep, waitFor } from './support/mock-coda.mjs';

/** 一页：真的 db、focus 两样接到模块上。`old`：模块是旧版，没有 /focus，也不认 view。`down()`、`up()`：断网、连上。 */
async function page(t, env, { view = 'v-page', session = 's1', old = false } = {}) {
  const real = globalThis.fetch;
  const calls = [];
  let down = false;
  const streams = new Set();
  const fetch = async (url, init = {}) => {
    const path = String(url).replace('coda-view://service/files/', '');
    const method = init.method ?? 'GET';
    const body = init.body === undefined ? undefined : JSON.parse(init.body);
    calls.push({ method, path, body });
    if (down) throw new TypeError('Failed to fetch');
    if (old && path.includes('/focus')) return new Response(JSON.stringify({ error: { code: 'not_found', message: '没有这个地址' } }), { status: 404 });
    if (!path.includes('/events')) return request(env.handler, method, `/${path}`, body);
    const cut = new AbortController();
    streams.add(cut);
    init.signal?.addEventListener('abort', () => cut.abort(), { once: true });
    return request(env.handler, method, `/${old ? path.replace(/[?&]view=[\w-]+/, '') : path}`, undefined, { signal: cut.signal });
  };
  globalThis.fetch = fetch;
  const listeners = {};
  const document = {
    visibilityState: 'visible', focused: true,
    hasFocus: () => document.focused,
    addEventListener: (type, listener) => (listeners[type] = listener),
    defaultView: { addEventListener: (type, listener) => (listeners[type] = listener) },
  };
  const recipients = { get: () => ({ options: [{ id: 's1', label: '本会话' }, { id: 's2', label: '写周报' }] }) };
  const focus = connectFocus({ id: env.id, view, session, recipients, page: document, coda: undefined });
  const halt = new AbortController();
  const db = await connectDb({ id: env.id, session, view, signal: halt.signal, report: focus.take });
  const close = () => {
    halt.abort();
    focus.close();
  };
  t.after(() => {
    close();
    globalThis.fetch = real;
  });
  await waitFor(() => db.sync.connected);
  return {
    focus, db, calls, document, close,
    fire: (type) => listeners[type]?.(),
    reports: () => calls.filter(({ method, path }) => method === 'POST' && path.endsWith('/focus')).map(({ body }) => body),
    down() {
      down = true;
      for (const cut of streams) cut.abort();
      streams.clear();
    },
    up: () => (down = false),
  };
}
const SEEING = { x: 0, y: 0, w: 800, h: 600, zoom: 1, ids: [] };
const open = async (env, session = 's1') => (await env.call('focus', {}, session)).open;

test('停手才报，一直在动时最多两秒一次，没变不报；多久没动按这一页的钟', async (t) => {
  const env = await baselineEnv(t);
  const one = await page(t, env);
  let x = 0;
  const sight = one.focus.capability.watch(() => ({ seeing: { ...SEEING, x }, selected: { ids: ['e3'] } }));
  const began = performance.now();
  let stalls = 0; // 机器忙时这里自己会停住，停得够久就等于停手
  for (let before = began; performance.now() - began < 2600; ) {
    x += 1;
    sight.moved();
    await sleep(40);
    if (performance.now() - before > 200) stalls += 1;
    before = performance.now();
  }
  const during = one.reports().length;
  assert.ok(during >= 1 && during <= 1 + stalls, `一直在动：两秒那一次；报了 ${during} 次，停住 ${stalls} 次`);
  // 停手那一次：请求发出去了还要等模块收下。
  await waitFor(async () => (await open(env))[0].seeing.x === x);
  const rested = one.reports().length;
  assert.ok(rested <= during + 1);
  assert.deepEqual((await open(env))[0].selected.ids, ['e3']);
  for (let i = 0; i < 5; i += 1) sight.moved();
  await sleep(500);
  assert.equal(one.reports().length, rested);
  // 别人改了文件、版本往前走：人没动，不报。
  await env.buffer.write(env.id, [{ op: 'update', path: 'elements/e8', patch: { text: '别处' } }], { actor: 'person', session: 's1' });
  sight.moved();
  await sleep(500);
  assert.equal(one.reports().length, rested);
});

test('页面没有焦点时的「没选」不算：问到的还是刚才选的那一样；有焦点时取消了选中就是没选', async (t) => {
  const env = await baselineEnv(t);
  const one = await page(t, env);
  let selected = { ids: ['e4'] };
  const sight = one.focus.capability.watch(() => ({ seeing: SEEING, selected }));
  await waitFor(async () => (await open(env))[0]?.selected);
  one.document.focused = false;
  selected = null;
  sight.moved();
  await sleep(500);
  assert.deepEqual((await open(env))[0].selected.ids, ['e4']);
  one.document.visibilityState = 'hidden';
  one.fire('visibilitychange');
  await waitFor(async () => (await open(env))[0].away === true);
  assert.deepEqual((await open(env))[0].selected.ids, ['e4'], '藏起来了也还是它');
  one.document.visibilityState = 'visible';
  one.document.focused = true;
  one.fire('focus');
  await waitFor(async () => (await open(env))[0].selected === undefined);
});

test('失焦时选中的变少了也不算：选着元素里的几个字，只剩整张时还是那几个字；换成别的照样换', async (t) => {
  const env = await baselineEnv(t);
  const one = await page(t, env);
  const { text } = (await env.buffer.snapshot(env.id)).documents.find((doc) => doc.path === 'elements/e4').data;
  const words = { ids: ['e4'], part: 'text', text: makeAnchor(text, 0, 2) };
  let selected = words;
  const sight = one.focus.capability.watch(() => ({ seeing: SEEING, selected }));
  await waitFor(async () => (await open(env))[0]?.selected?.quote === text.slice(0, 2));
  one.document.focused = false;
  selected = { ids: ['e4'] };
  sight.moved();
  await sleep(500);
  assert.equal((await open(env))[0].selected.quote, text.slice(0, 2));
  selected = { ids: ['e8'] };
  sight.moved();
  await waitFor(async () => (await open(env))[0].selected.ids.join() === 'e8');
});

test('断线再连上：重报一次，不算动过；断着的时候标 away；关掉当场没', async (t) => {
  const env = await baselineEnv(t);
  const one = await page(t, env);
  one.focus.capability.watch(() => ({ seeing: SEEING, selected: { ids: ['e4'] } }));
  await waitFor(async () => (await open(env)).length === 1);
  await sleep(1100);
  one.down();
  await waitFor(async () => (await open(env))[0].away === true);
  one.up();
  await waitFor(async () => (await open(env))[0].away === undefined, '连上了');
  await waitFor(() => one.reports().length >= 2);
  const [{ ago, selected }] = await open(env);
  assert.ok(ago >= 1, `重报不算动过：${ago}`);
  assert.deepEqual(selected.ids, ['e4']);
  one.close();
  await waitFor(async () => (await open(env)).length === 0);
});

test('指着的：来了就给，换成人话说是谁；人收掉当场没，断网时收的连上再告诉模块', async (t) => {
  const env = await baselineEnv(t);
  const one = await page(t, env);
  const { capability } = one.focus;
  let told = 0;
  capability.onChange(() => (told += 1));
  await env.call('point', { file: FILE, at: ['e3', 'e4'], say: '这两个？' });
  await waitFor(() => capability.point());
  const point = capability.point();
  assert.deepEqual([point.say, point.from, point.spots.map((spot) => spot.location.ids[0])], ['这两个？', null, ['e3', 'e4']]);
  await env.call('point', { file: FILE, at: 'e5', say: '还是这个' }, 's2');
  await waitFor(() => capability.point().id !== point.id);
  assert.equal(capability.point().from, '写周报');
  one.down();
  const before = told;
  capability.clear(capability.point().id);
  assert.equal(capability.point(), null);
  const relit = [];
  const watching = capability.onChange(() => capability.point() && relit.push(capability.point().say));
  assert.equal(told, before + 1);
  assert.ok((await env.svc('GET', `/files/${env.id}/focus`)).body.point, '模块还不知道');
  one.up();
  await waitFor(async () => (await env.svc('GET', `/files/${env.id}/focus`)).body.point === null);
  assert.equal(capability.point(), null);
  assert.deepEqual(relit, [], '取回来它还在，也不会闪一下再灭');
  watching();
  // 模块那边收掉的（改了那一处）。
  await env.call('point', { file: FILE, at: 'e5' });
  await waitFor(() => capability.point());
  await env.buffer.write(env.id, [{ op: 'update', path: 'elements/e5', patch: { x: 1 } }], { actor: 'person', session: 's1' });
  await waitFor(() => capability.point() === null);
});

test('新页面配旧模块：没有这几条路由，安静地停着，别的照旧', async (t) => {
  const env = await baselineEnv(t);
  const one = await page(t, env, { old: true });
  const sight = one.focus.capability.watch(() => ({ seeing: SEEING, selected: null }));
  await waitFor(() => one.calls.some(({ path }) => path.endsWith('/focus')));
  await sleep(500);
  const asked = one.calls.filter(({ path }) => path.includes('/focus')).length;
  for (let i = 0; i < 3; i += 1) {
    sight.moved();
    await sleep(400);
  }
  assert.equal(one.calls.filter(({ path }) => path.includes('/focus')).length, asked, '试过一次就不再问');
  assert.equal(one.focus.capability.point(), null);
  await env.buffer.write(env.id, [{ op: 'update', path: 'elements/e5', patch: { x: 1 } }], { actor: 'agent', session: 's1' });
  await waitFor(() => one.db.sync.events > 0);
});
