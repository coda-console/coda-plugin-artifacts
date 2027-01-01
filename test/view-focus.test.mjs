// focus 能力（plugin/view/host/capabilities/focus.mjs）接真的模块：多久报一次、失焦时的「没选」不算、重连后重报、
// 指着的取来和收掉、旧版模块没有这几条路由时照旧能用。
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { focusFor } from '../plugin/lib/focus.mjs';
import { makeAnchor } from '../plugin/lib/text/anchor.mjs';
import { connectDb } from '../plugin/view/host/capabilities/db.mjs';
import { connectFocus, fitted, PRESS_MS, REST_MS } from '../plugin/view/host/capabilities/focus.mjs';
import { createTouched } from '../plugin/view/host/touched.mjs';
import { baselineEnv } from './support/baseline.mjs';
import { FILE } from './support/env.mjs';
import { failRead } from './support/faults.mjs';
import { hide } from './support/hide.mjs';
import { request, sleep, waitFor } from './support/mock-coda.mjs';
import { idsIn, wordsIn } from './support/place-said.mjs';
import { random } from './support/random.mjs';

/**
 * 一页：真的 db、focus 两样接到模块上。`old`：模块是旧版，没有 /focus，也不认 view。`down()`、`up()`：断网、连上。
 * `one.rule(method, path)` 回答 'fail'（马上失败）、'hang'（一直没有回答，中止才结束）、'lost'（模块收下了，回答丢了）或别的（照常）。
 */
async function page(t, env, { view = 'v-page', session = 's1', old = false, limit, opened, alone, brought } = {}) {
  const real = globalThis.fetch;
  const calls = [];
  let down = false;
  const one = { rule: () => null };
  const streams = new Set();
  const fetch = async (url, init = {}) => {
    const path = String(url).replace('coda-view://service/files/', '');
    const method = init.method ?? 'GET';
    const body = init.body === undefined ? undefined : JSON.parse(init.body);
    calls.push({ method, path, body });
    if (down) throw new TypeError('Failed to fetch');
    const how = one.rule(method, path, body);
    if (how === 'fail') throw new TypeError('Failed to fetch');
    if (how === 'hang') return new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal.reason)));
    if (how === 'lost') {
      await request(env.handler, method, `/${path}`, body);
      throw new TypeError('Failed to fetch');
    }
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
    focused: true,
    hasFocus: () => document.focused,
    addEventListener: (type, listener) => (listeners[type] = listener),
    defaultView: { addEventListener: (type, listener) => (listeners[type] = listener) },
  };
  const { shown, turns } = hide();
  const recipients = { get: () => ({ options: [{ id: 's1', label: '本会话' }, { id: 's2', label: '写周报' }] }) };
  const focus = connectFocus({ id: env.id, view, session, recipients, page: document, shown, limit, ...(opened ? { opened } : {}), ...(alone ? { alone } : {}), ...(brought ? { brought } : {}) });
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
  return Object.assign(one, {
    focus, db, calls, document, turns, close,
    fire: (type) => listeners[type]?.(),
    reports: () => calls.filter(({ method, path }) => method === 'POST' && path.endsWith('/focus')).map(({ body }) => body),
    down() {
      down = true;
      for (const cut of streams) cut.abort();
      streams.clear();
    },
    up: () => (down = false),
  });
}
const REST = REST_MS + 150;
const SEEING = { x: 0, y: 0, w: 800, h: 600, zoom: 1, ids: [] };
const open = async (env, session = 's1') => (await env.call('focus', {}, session)).open;

/** 只有「停在哪」那一半的一页：模块不在。 */
function stays(t, stayed) {
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { code: 'not_found', message: '没有' } }), { status: 404 });
  t.after(() => { globalThis.fetch = real; });
  const kept = [];
  const { shown, turns } = hide();
  const focus = connectFocus({ id: 'f', view: 'v-1', session: 's1', page: { hasFocus: () => true }, shown, stayed: () => stayed, keepStay: (one) => kept.push(one) });
  t.after(() => focus.close());
  return { focus, kept, hide: () => turns('hidden') };
}

test('停在哪：停手才交出去，说不出的留着上次的，没变不交；藏起来、换走的那一下当场再记一次', async (t) => {
  const { focus, kept, hide } = stays(t, { line: 7 });
  assert.deepEqual([focus.capability.stayed(), focus.capability.stayed()], [{ line: 7 }, undefined], '只给一次');
  let at = { line: 7 };
  const sight = focus.capability.watch(() => ({ seeing: null }), () => at);
  await waitFor(() => kept.length === 1);
  at = { line: 8 };
  sight.moved();
  await new Promise((done) => setImmediate(done));
  assert.equal(kept.length, 1, '还在动');
  focus.leave();
  assert.deepEqual(kept.at(-1), { line: 8 }, '滚完当场就走：这一下记上了');
  at = null;
  focus.leave();
  at = { line: 8 };
  focus.leave();
  assert.equal(kept.length, 2, '说不出的、没变的都不交');
  at = { line: 9 };
  hide();
  assert.deepEqual(kept.at(-1), { line: 9 });
  at = { line: 10 };
  sight.stop();
  focus.leave();
  assert.equal(kept.length, 3, '编辑器卸下以后不再问它');
});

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
  await waitFor(async () => (await open(env))[0]?.seeing?.x === x);
  const rested = one.reports().length;
  assert.ok(rested <= during + 1);
  assert.deepEqual(idsIn((await open(env))[0].selected), ['e3']);
  for (let i = 0; i < 5; i += 1) sight.moved();
  await sleep(500);
  assert.equal(one.reports().length, rested);
  // 别人改了文件，画面上还是原来那一版：不报。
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
  assert.deepEqual(idsIn((await open(env))[0].selected), ['e4']);
  one.turns('hidden');
  await waitFor(async () => (await open(env))[0].away === true);
  assert.deepEqual(idsIn((await open(env))[0].selected), ['e4'], '藏起来了也还是它');
  one.turns('visible');
  one.document.focused = true;
  one.fire('focus');
  await waitFor(async () => (await open(env))[0].selected === undefined);
});

test('按在宿主听不见的框里：编辑器转告一声，刚点掉的选中照报；圈不出来的缘故跟着报，变了不算人动过', async (t) => {
  const env = await baselineEnv(t);
  const one = await page(t, env);
  let [selected, blank] = [{ ids: ['e4'] }, undefined];
  const sight = one.focus.capability.watch(() => ({ seeing: SEEING, selected, blank }));
  await waitFor(async () => (await open(env))[0]?.selected);
  await sleep(300);
  blank = '网页没在跑';
  sight.moved();
  await waitFor(() => one.reports().at(-1).blank === blank);
  assert.ok(one.reports().at(-1).idle >= 300, `${one.reports().at(-1).idle}`);
  blank = undefined;
  sight.moved();
  await waitFor(() => !('blank' in one.reports().at(-1)));
  one.document.focused = false;
  sight.pressed();
  selected = null;
  sight.moved();
  await waitFor(async () => (await open(env))[0].selected === undefined);
});

test('失焦时选中的变少了也不算：选着元素里的几个字，只剩整张时还是那几个字；换成别的照样换', async (t) => {
  const env = await baselineEnv(t);
  const one = await page(t, env);
  const { text } = (await env.buffer.snapshot(env.id)).documents.find((doc) => doc.path === 'elements/e4').data;
  const words = { ids: ['e4'], part: 'text', text: makeAnchor(text, 0, 2) };
  let selected = words;
  const sight = one.focus.capability.watch(() => ({ seeing: SEEING, selected }));
  await waitFor(async () => wordsIn((await open(env))[0]?.selected) === text.slice(0, 2));
  one.document.focused = false;
  selected = { ids: ['e4'] };
  sight.moved();
  await sleep(500);
  assert.equal(wordsIn((await open(env))[0].selected), text.slice(0, 2));
  selected = { ids: ['e8'] };
  sight.moved();
  await waitFor(async () => idsIn((await open(env))[0].selected)?.join() === 'e8');
});

test('失焦时刚在这一页里点过，选中的变少了就是人改的：点空处取消、慢慢点的一下都报；过后再没了的还是不算', async (t) => {
  const env = await baselineEnv(t);
  const one = await page(t, env);
  one.document.focused = false; // 手机上点了画布，页面不一定拿到焦点
  let selected = null;
  const sight = one.focus.capability.watch(() => ({ seeing: SEEING, selected }));
  const pick = (next) => {
    selected = next;
    sight.moved();
  };
  const picked = async () => idsIn((await open(env))[0]?.selected)?.join();
  await waitFor(async () => (await open(env)).length === 1);
  pick({ ids: ['e4'] });
  await waitFor(async () => (await picked()) === 'e4');
  one.fire('pointerdown');
  one.fire('pointerup');
  pick(null);
  await waitFor(async () => (await picked()) === undefined);
  // 按着不放、过了好一会儿才抬起：抬起那一下取消的也算。
  one.fire('pointerdown');
  one.fire('pointerup');
  pick({ ids: ['e4'] });
  await waitFor(async () => (await picked()) === 'e4');
  one.fire('pointerdown');
  await sleep(PRESS_MS + 200);
  one.fire('pointerup');
  pick(null);
  await waitFor(async () => (await picked()) === undefined);
  // 点了选上，随后去聊天框打字：选区没了，还是刚才那一样。
  one.fire('pointerdown');
  one.fire('pointerup');
  pick({ ids: ['e4'] });
  await waitFor(async () => (await picked()) === 'e4');
  await sleep(PRESS_MS + 100);
  pick(null);
  await sleep(600);
  assert.equal(await picked(), 'e4');
});

test('按下时页面有焦点、一转眼就去了聊天框：选区没了不算，还是刚才选的', async (t) => {
  const env = await baselineEnv(t);
  const one = await page(t, env);
  let selected = { ids: ['e4'] };
  const sight = one.focus.capability.watch(() => ({ seeing: SEEING, selected }));
  await waitFor(async () => (await open(env))[0]?.selected);
  one.fire('pointerdown');
  one.fire('pointerup');
  one.document.focused = false;
  selected = null;
  sight.moved();
  await sleep(600);
  assert.deepEqual(idsIn((await open(env))[0].selected), ['e4']);
});

test('有焦点时点空处取消了选中，没停够 0.3 秒就去了聊天框：是人取消的，助手问到的是没选；接着滚画面也一样，不多发请求', async (t) => {
  const env = await baselineEnv(t);
  const one = await page(t, env);
  let selected = null;
  let x = 0;
  const sight = one.focus.capability.watch(() => ({ seeing: { ...SEEING, x }, selected }));
  const picked = async () => idsIn((await open(env))[0]?.selected)?.join();
  const pick = async () => {
    one.document.focused = true;
    selected = { ids: ['e4'] };
    sight.moved();
    await waitFor(async () => (await picked()) === 'e4');
    await waitFor(() => one.reports().at(-1).selected);
  };
  const clear = (pressing = () => {}) => {
    one.fire('pointerdown');
    pressing();
    one.fire('pointerup');
    selected = null;
    sight.moved();
  };
  /** 过一会儿焦点去了聊天框；回答过了多久（机器忙时会停住，停够了就等于停手，那一次可以报）。 */
  const leave = async () => {
    const from = performance.now();
    await sleep(100);
    one.document.focused = false;
    return performance.now() - from;
  };

  await pick();
  let before = one.reports().length;
  clear();
  if ((await leave()) < 250) assert.equal(one.reports().length, before, '当场只记下，不发');
  await sleep(700);
  assert.equal(await picked(), undefined, '按下、抬起都有焦点');
  assert.equal(one.reports().length, before + 1);

  // 手机上：按下时页面还没有焦点，抬起时有了，转眼又没了。
  await pick();
  one.document.focused = false;
  clear(() => (one.document.focused = true));
  await leave();
  await sleep(700);
  assert.equal(await picked(), undefined, '按下时没有焦点、抬起时有');

  // 取消以后接着滚：停不下来，要到两秒才报，报的也是没选。
  await pick();
  before = one.reports().length;
  clear();
  await leave();
  const began = performance.now();
  while (performance.now() - began < 2400) {
    x += 1;
    sight.moved();
    await sleep(40);
  }
  await waitFor(async () => (await open(env))[0]?.seeing?.x === x);
  assert.equal(await picked(), undefined, '一直滚着');
  assert.ok(one.reports().length > before);
  for (const body of one.reports().slice(before)) assert.equal(body.selected, null);
});

test('系统先把选区清了、紧接着才说失焦（手机上点聊天框）：没人按过、敲过，还是刚才选的；人按了、敲了才没的照旧算没选', async (t) => {
  const env = await baselineEnv(t);
  const one = await page(t, env);
  const { text } = (await env.buffer.snapshot(env.id)).documents.find((doc) => doc.path === 'elements/e4').data;
  let selected = null;
  const sight = one.focus.capability.watch(() => ({ seeing: SEEING, selected }));
  const picked = async () => (await open(env))[0]?.selected;
  const pick = async () => {
    one.document.focused = true;
    one.fire('focus');
    selected = { ids: ['e4'], part: 'text', text: makeAnchor(text, 0, 2) };
    sight.moved();
    await waitFor(async () => wordsIn(await picked()) === text.slice(0, 2));
    await sleep(PRESS_MS + 50);
  };
  const lose = async (...steps) => {
    for (const step of steps) {
      selected = step;
      sight.moved();
      await null; // 各是各的一下
    }
    one.document.focused = false;
    one.fire('blur');
    await sleep(600);
  };
  await pick();
  await lose(null);
  assert.equal(wordsIn(await picked()), text.slice(0, 2));
  await pick();
  await lose({ ids: ['e4'] }, null);
  assert.equal(wordsIn(await picked()), text.slice(0, 2), '先退出打字、再清掉');
  const acts = { 按了: () => one.fire('pointerdown'), 敲了: () => one.fire('keydown'), 按在宿主听不见的框里: () => sight.pressed() };
  for (const [how, act] of Object.entries(acts)) {
    await pick();
    act();
    await lose(null);
    assert.equal(await picked(), undefined, how);
  }
  // 没人按、没失焦：别人删了那一样，就是没选。
  await pick();
  selected = null;
  sight.moved();
  await waitFor(async () => (await picked()) === undefined);
  await lose(null);
  assert.equal(await picked(), undefined, '早就没了的，后来失焦不找回来');
});

test('页面没有焦点时效果盖上了：编辑器说没有选着的就是没有，不拿盖上之前选的来答；收起以后照编辑器说的', async (t) => {
  const env = await baselineEnv(t);
  const one = await page(t, env);
  let now = { at: 1, seeing: SEEING, selected: { ids: ['e4'] } };
  const sight = one.focus.capability.watch(() => now);
  await waitFor(async () => (await open(env))[0]?.selected);
  one.document.focused = false;
  now = { at: null, seeing: null, selected: null, trying: '长短' };
  sight.moved();
  await waitFor(async () => (await open(env))[0].trying === '长短');
  assert.equal((await open(env))[0].selected, undefined);
  now = { at: 1, seeing: SEEING, selected: { ids: ['e4'] } };
  sight.moved();
  await waitFor(async () => idsIn((await open(env))[0].selected)?.join() === 'e4');
});

test('动了当场记下：同一下里叫几次只看一次，那时编辑器答不上来的等停手再看', async (t) => {
  const env = await baselineEnv(t);
  const one = await page(t, env);
  let looks = 0;
  let broken = false;
  let selected = null;
  const sight = one.focus.capability.watch(() => {
    looks += 1;
    if (broken) throw new RangeError('正文换了，画面还没重画');
    return { seeing: SEEING, selected };
  });
  await waitFor(async () => (await open(env)).length === 1);
  await sleep(400);
  looks = 0;
  for (let i = 0; i < 20; i += 1) sight.moved();
  assert.equal(looks, 0, '叫的那一刻编辑器可能正改到一半，不在里面看');
  await null;
  assert.equal(looks, 1);
  broken = true;
  selected = { ids: ['e4'] };
  sight.moved();
  await null;
  broken = false;
  assert.equal(looks, 2);
  await waitFor(async () => idsIn((await open(env))[0].selected)?.join() === 'e4');
});

test('东西很多时报之前先截短：选中的先保，看得见的后丢，一共几个另外说；换了选中的当场问得到', async (t) => {
  const env = await baselineEnv(t);
  const one = await page(t, env);
  const ids = Array.from({ length: 2000 }, (_, i) => `el_${String(i).padStart(9, '0')}`);
  let now = { at: 1, seeing: { ...SEEING, ids }, selected: { ids: ['e3'] } };
  const sight = one.focus.capability.watch(() => now);
  const answer = async () => (await open(env))[0];
  await waitFor(async () => idsIn((await answer())?.selected)?.join() === 'e3');
  assert.deepEqual([(await answer()).seeing.ids.length, (await answer()).seeing.more], [40, 1960]);
  now = { ...now, selected: { ids: ['e4'] } };
  sight.moved();
  await waitFor(async () => idsIn((await answer()).selected)?.join() === 'e4');
  // 全选。
  now = { ...now, selected: { ids } };
  sight.moved();
  await waitFor(async () => idsIn((await answer()).selected).length === 40);
  assert.equal((await answer()).selected.total, 2000);
  // 全选以后去掉截掉的那一截里的一个：数变了，也报得上去。
  now = { ...now, selected: { ids: ids.slice(0, -1) } };
  sight.moved();
  await waitFor(async () => (await answer()).selected.total === 1999);
  for (const body of one.reports()) assert.ok(JSON.stringify({ seeing: body.seeing, selected: body.selected }).length <= 16_384);
  // 一万六千字的线划在哪不要紧：长短随机，选中的总不比看得见的先丢。
  const { int } = random(7);
  for (let i = 0; i < 300; i += 1) {
    const list = () => Array.from({ length: int(700) }, (_, n) => `${n}${'x'.repeat(int(36))}`);
    const [seen, picked] = [list(), list()];
    const cut = fitted({ seeing: { ...SEEING, ids: seen }, selected: { ids: picked } });
    assert.ok(JSON.stringify(cut).length <= 16_384, `第 ${i} 个`);
    for (const [mine, all] of [[cut.seeing, seen], [cut.selected, picked]]) {
      assert.deepEqual(mine.ids, all.slice(0, mine.ids.length));
      assert.equal(mine.total ?? mine.ids.length, all.length);
      if (mine.total === undefined) assert.equal(mine.ids.length, all.length);
    }
    if (cut.selected.total !== undefined) assert.equal(cut.seeing.ids.length, 0, `第 ${i} 个：选中的截了，看得见的却还有`);
  }
  const words = { seeing: { from: 1, to: 3 }, selected: { text: { quote: '几个字' } } };
  assert.equal(fitted(words), words, '不长的原样');
});

test('看着的位置和它照的那一版是一对：人没动、只是换了一版，攒一攒补报一次，不算人动过；说不准就不带版本', async (t) => {
  const env = await baselineEnv(t);
  const one = await page(t, env);
  let at = 1;
  one.focus.capability.watch(() => ({ at, seeing: SEEING, selected: { ids: ['e8'] } }));
  const answer = async () => (await open(env))[0];
  await waitFor(async () => (await answer())?.version === 1);
  const before = one.reports().length;
  const change = (text) => env.buffer.write(env.id, [{ op: 'update', path: 'elements/e8', patch: { text } }], { actor: 'agent', session: 's1' });
  const { selected } = await answer();
  await sleep(1200); // 「多久前」按秒说
  // 事件先到，画面还没换上：不报，照旧是第 1 版的样子。
  const [first] = [await change('改过的一句')];
  await waitFor(() => one.db.sync.position?.seq === first.seq);
  await sleep(500);
  assert.equal(one.reports().length, before);
  assert.deepEqual([(await answer()).version, (await answer()).selected], [1, selected]);
  // 画面换上了几版，后面的事件叫它看一眼：几版只补报一次。
  at = 2;
  await change('改过的两句');
  at = 3;
  await change('改过的三句');
  at = 4;
  await waitFor(async () => (await answer()).version === 4);
  await sleep(500);
  assert.equal(one.reports().length, before + 1);
  assert.deepEqual((await answer()).selected.places, [{ at: `${FILE}@4#elements/e8`, note: '形状「改过的三句」' }]);
  assert.ok(one.reports().at(-1).idle >= 1000 && (await answer()).ago >= 1, '人没动过');
  // 手上有没交上的：说不准，不带版本，也不拿现在的来配。
  at = null;
  one.focus.take({ type: 'editor-sync', pending: 1, parked: [] });
  await waitFor(async () => !('version' in (await answer())));
  assert.deepEqual([(await answer()).selected, 'version' in one.reports().at(-1)], [{ places: [{ note: 'elements/e8' }] }, false]);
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
  assert.deepEqual(idsIn(selected), ['e4']);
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

test('看过了只认编辑器说的「画上了」，而且那时页面露着；还没取到、没说就换走的，名单里还亮着', async (t) => {
  const env = await baselineEnv(t);
  const focus = focusFor(env.buffer);
  let off = 0;
  const opened = { others: () => [], all: () => [env.id], lit() {}, saw: () => (off += 1), onChange: () => () => {} };
  const pointed = (say) => focus.point(env.id, { session: 's1', say, spots: [{ anchor: '#x', label: 'x', location: { ids: ['e3'] } }] });
  /** 名单里有这一份、停在首页的另一页：亮点没有。 */
  const dotted = () => focus.home({ view: 'v-home', session: 's1', files: [env.id] }).beside.length === 1;
  const saws = (one) => one.reports().map((body) => body.saw ?? null);
  const at = { seeing: SEEING, selected: null };
  /** 开一页，取到了 `say` 那一处；编辑器还没说画没画。 */
  const got = async (view, say) => {
    const one = await page(t, env, { view, opened });
    one.focus.capability.watch(() => at);
    await waitFor(() => one.focus.capability.point()?.say === say);
    return one;
  };
  /** 走的那一声说了，模块也处理完了。 */
  const gone = (one) => waitFor(() => one.reports().at(-1).gone && (focus.list()[0]?.views.length ?? 0) === 0);

  const quick = await page(t, env, { view: 'v-1', opened });
  quick.focus.capability.watch(() => at);
  await waitFor(() => quick.reports().length === 1);
  quick.rule = (method, path) => (method === 'GET' && path.includes('/focus') ? 'hang' : null);
  assert.equal(pointed('一').length, 1);
  await waitFor(() => quick.calls.filter(({ method, path }) => method === 'GET' && path.includes('/focus')).length === 2);
  assert.equal(dotted(), true, '露着，没取到');
  quick.close();
  await gone(quick);
  assert.equal(dotted(), true, '换走了，还亮着');
  assert.deepEqual(saws(quick), [null, null]);

  const busy = await got('v-2', '一');
  await waitFor(() => busy.reports().length === 1);
  busy.focus.capability.drew('别的一处');
  busy.close();
  await gone(busy);
  assert.deepEqual([saws(busy), dotted(), off], [[null, null], true, 0], '取到了，编辑器没说画上这一处');

  const slow = await got('v-3', '一');
  slow.focus.capability.drew(slow.focus.capability.point().id);
  await waitFor(() => !dotted());
  const [first] = slow.reports();
  assert.deepEqual([first.saw, slow.reports().length], [slow.focus.capability.point().id, 1], '换回来：头一次报就带上');
  pointed('二');
  await waitFor(() => slow.focus.capability.point()?.say === '二');
  await sleep(REST);
  assert.deepEqual([slow.reports().length, dotted()], [1, true], '说的是上一处');
  slow.focus.capability.drew(slow.focus.capability.point().id);
  await waitFor(() => slow.reports().length === 2);
  const [, second] = slow.reports();
  assert.equal(second.saw, slow.focus.capability.point().id);
  assert.ok(second.idle >= first.idle + 200, '不算人动过');
  await waitFor(() => !dotted());
  pointed('三');
  await waitFor(() => slow.focus.capability.point()?.say === '三');
  slow.focus.capability.drew(slow.focus.capability.point().id);
  slow.focus.capability.drew(null); // 编辑器先收圈，宿主后关
  slow.close();
  await gone(slow);
  assert.deepEqual([saws(slow).at(-1) !== null, dotted(), off], [true, false, 1], '画出来过的，收了照样算；不等停手');

  pointed('四');
  const hidden = await got('v-4', '四');
  hidden.turns('hidden');
  hidden.focus.capability.drew(hidden.focus.capability.point().id);
  await sleep(REST);
  assert.deepEqual([dotted(), saws(hidden).at(-1)], [true, null], '画的时候人看不见');
  hidden.turns('visible');
  await waitFor(() => !dotted());
  hidden.turns('hidden');
  await waitFor(() => hidden.reports().at(-1).visible === false);
  assert.equal(hidden.reports().at(-1).saw, hidden.focus.capability.point().id, '看过了再藏起来，还算');
});

test('指着的只给一个会话时：页面取的时候说自己是哪个会话，不是给它的一下都不亮', async (t) => {
  const env = await baselineEnv(t);
  const mine = await page(t, env);
  const theirs = await page(t, env, { view: 'v-other', session: 's2' }); // 后起的这一页的替身，两页的请求都记
  for (const one of [mine, theirs]) one.focus.capability.watch(() => ({ seeing: SEEING, selected: null }));
  const focus = focusFor(env.buffer);
  await waitFor(() => focus.list()[0]?.views.length === 2);
  const shown = [];
  theirs.focus.capability.onChange(() => shown.push(theirs.focus.capability.point()?.say ?? null));
  const point = (session, say) => focus.point(env.id, { session, only: session, say, spots: [{ anchor: '#x', label: 'x', location: { ids: ['e3'] } }] });
  const asked = () => theirs.calls.filter(({ method, path }) => method === 'GET' && path.includes('/focus?session=s2&')).length;
  const before = asked();
  assert.equal(point('s1', '看这里').length, 1);
  await waitFor(() => mine.focus.capability.point()?.say === '看这里');
  await waitFor(() => asked() > before);
  await sleep(20); // 那一次的回答也到了
  point('s2', '看那里');
  await waitFor(() => theirs.focus.capability.point()?.say === '看那里');
  await waitFor(() => mine.focus.capability.point() === null);
  assert.deepEqual(shown, ['看那里']);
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

const isReport = (method, path) => method === 'POST' && path.endsWith('/focus');
/** 选着 e3、报到了、歇下来的一页；`pick(编号)`：改选。`nth(判断, 第几次, 怎样)`：只有那一次出事。 */
async function resting(t, env, options) {
  const one = await page(t, env, options);
  let selected = { ids: ['e3'] };
  const sight = one.focus.capability.watch(() => ({ seeing: SEEING, selected }));
  const picked = async () => idsIn((await open(env))[0]?.selected)?.join();
  await waitFor(async () => (await picked()) === 'e3');
  await waitFor(() => one.reports().length === 1);
  await sleep(400);
  return Object.assign(one, {
    sight, picked,
    pick(id) {
      selected = { ids: [id] };
      sight.moved();
    },
    once(is, how) {
      let seen = 0;
      one.rule = (method, path) => (is(method, path) && (seen += 1) === 1 ? how : null);
      return () => seen;
    },
  });
}

test('模块收下了、回答丢了，人又选回去：照样再报', async (t) => {
  const env = await baselineEnv(t);
  const one = await resting(t, env);
  const times = one.once(isReport, 'lost');
  one.pick('e4');
  await waitFor(() => times() === 1);
  one.pick('e3');
  await waitFor(() => times() === 2);
  await waitFor(async () => (await one.picked()) === 'e3');
});

test('换了纪元重报、没成再报，都等停手', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const [sent, answers] = [[], []];
  t.mock.method(globalThis, 'fetch', (_url, { body } = {}) => {
    if (!body) return Promise.resolve(new Response('{"rev":0,"point":null}'));
    sent.push(JSON.parse(body).selected.ids[0]);
    return Promise.resolve(answers.shift() ?? new Response('{"rev":0}'));
  });
  const tick = async (ms) => {
    t.mock.timers.tick(ms);
    await new Promise((done) => setImmediate(done));
  };
  const focus = connectFocus({ id: 'doc', view: 'v1', session: 's1', page: { hasFocus: () => true } });
  t.after(() => focus.close());
  let picked = 'e1';
  const sight = focus.capability.watch(() => ({ at: 1, seeing: null, selected: { ids: [picked] } }));
  focus.take({ type: 'snapshot', epoch: 'a' });
  await tick(299);
  assert.deepEqual(sent, []);
  await tick(1);
  assert.deepEqual(sent, ['e1']);
  focus.take({ type: 'snapshot', epoch: 'b' });
  await tick(299);
  assert.deepEqual(sent, ['e1']);
  answers.push(new Response('{}', { status: 502 }));
  await tick(1);
  assert.deepEqual(sent, ['e1', 'e1'], '新模块没见过，重报');
  await tick(200);
  picked = 'e2';
  sight.moved();
  await tick(299); // 其间到了再试的时候
  assert.deepEqual(sent, ['e1', 'e1']);
  await tick(1);
  assert.deepEqual(sent, ['e1', 'e1', 'e2']);
});

test('指着的：换了纪元重取；收掉了、模块还没听到时取回来也不亮；说成了不再说；模块说没有这条路由就收起来', async (t) => {
  const point = (id) => ({ id, session: 's1', over: false, say: null, spots: [] });
  let now = point('p1');
  let none = false;
  const [gets, clears] = [[], []];
  t.mock.method(globalThis, 'fetch', (url, { body } = {}) => {
    if (none) return Promise.resolve(new Response('{"error":{"code":"not_found","message":"没有"}}', { status: 404 }));
    if (!url.endsWith('/clear')) return (gets.push(url), Promise.resolve(Response.json({ rev: 0, point: now })));
    clears.push(JSON.parse(body).point);
    return Promise.resolve(clears.length === 1 ? new Response('{}', { status: 502 }) : Response.json({ rev: 1 }));
  });
  const settle = () => new Promise((done) => setTimeout(done, 5));
  const { capability, take, close } = connectFocus({ id: 'doc', view: 'v1', session: 's1', page: { hasFocus: () => true } });
  t.after(close);
  take({ type: 'snapshot', epoch: 'a' });
  await settle();
  assert.equal(capability.point().id, 'p1');
  capability.clear('p1');
  await settle();
  const lit = [];
  capability.onChange(() => lit.push(capability.point()));
  take({ type: 'focus' });
  await settle();
  assert.deepEqual([capability.point(), lit, clears], [null, [], ['p1', 'p1']], '取回来它还在：不亮，再说一遍');
  now = null;
  take({ type: 'snapshot', epoch: 'a' });
  await settle();
  assert.equal(clears.length, 2, '说成了');
  now = point('p2');
  take({ type: 'snapshot', epoch: 'b' });
  await settle();
  assert.deepEqual([capability.point().id, gets.length, clears.length], ['p2', 4, 2]);
  none = true;
  take({ type: 'snapshot', epoch: 'c' });
  await settle();
  assert.equal(capability.point(), null);
});

test('一直报不上：隔得越来越久，恢复了报的是最新的；编辑器停了、文件关了就不再报', async (t) => {
  const env = await baselineEnv(t);
  const one = await resting(t, env);
  let tries = [];
  one.rule = (method, path) => (isReport(method, path) ? (tries.push(performance.now()), 'fail') : null);
  one.pick('e4');
  await waitFor(() => tries.length === 3);
  assert.ok(tries[1] - tries[0] >= 200 && tries[2] - tries[1] >= 450, `隔了 ${tries.map((at) => Math.round(at - tries[0]))}`);
  one.rule = () => null;
  await waitFor(async () => (await one.picked()) === 'e4');
  for (const stop of [() => one.sight.stop(), () => one.close()]) {
    tries = [];
    one.rule = (method, path) => (isReport(method, path) ? (tries.push(0), 'fail') : null);
    const sight = one.focus.capability.watch(() => ({ seeing: SEEING, selected: { ids: ['e8'] } }));
    one.sight = sight;
    await waitFor(() => tries.length === 1);
    stop();
    tries = [];
    await sleep(1200);
    assert.equal(tries.length, 0);
  }
});

test('模块读登记信息失败一次：不当成旧模块，读得出以后自己报上、自己取到', async (t) => {
  const env = await baselineEnv(t);
  const one = await resting(t, env);
  const undo = failRead(join(env.state, 'files', env.id, 'meta.json'));
  t.after(undo);
  const probe = await env.svc('POST', `/files/${env.id}/focus`, { view: 'v-probe', n: 1, gone: true });
  assert.deepEqual([probe.status, probe.body.error.code], [503, 'unavailable']);
  one.pick('e4');
  await waitFor(() => undo.state.count >= 2);
  undo();
  await waitFor(async () => (await one.picked()) === 'e4');
  one.pick('e5');
  await waitFor(async () => (await one.picked()) === 'e5');
});

test('模块说过没有这几条路由：连上时重新试', async (t) => {
  const env = await baselineEnv(t);
  const one = await resting(t, env);
  const real = one.rule;
  const meta = failRead(join(env.state, 'files', env.id, 'meta.json'), 'ENOENT'); // 登记信息不在：模块答 not_found
  t.after(meta);
  one.pick('e4');
  await waitFor(() => meta.state.count >= 1);
  await sleep(200);
  meta();
  one.rule = real;
  await sleep(900);
  assert.equal(await one.picked(), 'e3', '说没有就停着');
  one.down();
  await waitFor(() => !one.db.sync.connected);
  one.up();
  await waitFor(async () => (await one.picked()) === 'e4');
});

test('人收掉的那一次没告诉成：自己再说，说成了，助手原样再指一次又亮；已经不在了的、文件关了的不再说', async (t) => {
  const env = await baselineEnv(t);
  const one = await resting(t, env, { limit: 300 });
  const { capability } = one.focus;
  const isClear = (_method, path) => path.endsWith('/clear');
  const lit = async () => (await env.svc('GET', `/files/${env.id}/focus`)).body.point;
  for (const how of ['fail', 'hang']) {
    await env.call('point', { file: FILE, at: 'e3', say: '这个？' });
    await waitFor(() => capability.point());
    const times = one.once(isClear, how);
    capability.clear(capability.point().id);
    await waitFor(async () => (await lit()) === null);
    assert.equal(times(), 2, how);
    await sleep(700);
    assert.equal(times(), 2, `${how}：说成了就不再说`);
  }
  let tries = 0;
  one.rule = (method, path) => (isClear(method, path) ? ((tries += 1), 'fail') : null);
  await env.call('point', { file: FILE, at: 'e3', say: '这个？' });
  await waitFor(() => capability.point());
  capability.clear(capability.point().id);
  await waitFor(() => tries === 1);
  await env.call('point', { file: FILE, at: 'e4', say: '换一个' });
  await waitFor(() => capability.point()?.say === '换一个');
  tries = 0;
  await sleep(1200);
  assert.equal(tries, 0, '那一份已经被顶掉了');
  capability.clear(capability.point().id);
  await waitFor(() => tries === 1);
  one.close();
  await sleep(1200);
  assert.equal(tries, 1, '文件关了');
});

test('模块说过没有这几条路由：换了纪元、重新给了快照，也重新试', async (t) => {
  const env = await baselineEnv(t);
  const one = await resting(t, env);
  const meta = failRead(join(env.state, 'files', env.id, 'meta.json'), 'ENOENT');
  t.after(meta);
  one.pick('e4');
  await waitFor(() => meta.state.count >= 1);
  await sleep(200);
  meta();
  one.focus.take({ type: 'snapshot', epoch: 'e-2', version: 1 });
  await waitFor(async () => (await one.picked()) === 'e4');
});

/* ---- 一份文件一个标签的页 ---- */

test('一份文件一个标签：报的是「就这一份、在哪种设备上」，不带名单；助手指着的别的几份随取来的一起说', async (t) => {
  const env = await baselineEnv(t);
  const lit = [];
  const opened = { others: () => ['别的'], all: () => [env.id, '别的'], lit: (...all) => lit.push(all), saw() {}, onChange: () => () => {} };
  const one = await page(t, env, { opened, alone: { on: 'mac' } });
  one.focus.capability.watch(() => ({ seeing: SEEING, selected: null }));
  await waitFor(() => one.reports().length === 1 && lit.length > 0);
  const [{ alone, on, beside }] = one.reports();
  assert.deepEqual([alone, on, beside, lit.at(-1)[1]], [true, 'mac', undefined, []]);
  const env2 = await baselineEnv(t);
  const many = await page(t, env2, { opened });
  many.focus.capability.watch(() => ({ seeing: SEEING, selected: null }));
  await waitFor(() => many.reports().length === 1);
  assert.deepEqual([many.reports()[0].alone, many.reports()[0].beside], [undefined, ['别的']], '一页里换着看几份的照旧');
});

test('人点着打开的，带他去还没看过的那一处；看过的不带，后来指的不带', async (t) => {
  const env = await baselineEnv(t);
  const focus = focusFor(env.buffer);
  const pointed = (say) => focus.point(env.id, { session: 's1', say, spots: [{ anchor: '#x', label: 'x', location: { ids: ['e3'] } }] });
  const enter = async (view, how = {}) => {
    const one = await page(t, env, { view, alone: { on: 'mac' }, brought: 'click', ...how });
    one.focus.capability.watch(() => ({ seeing: SEEING, selected: null }));
    await one.focus.pulled();
    return one;
  };
  focus.viewed('s1', [{ id: 'v-0', alone: true, on: 'mac', at: Date.now(), files: [{ id: env.id, name: FILE, at: Date.now() }] }]);
  pointed('一');
  const first = await enter('v-1');
  const { id } = first.focus.capability.point();
  assert.deepEqual([first.focus.capability.stayed(), first.focus.capability.brought(id), first.focus.capability.brought(id)], [undefined, true, false]);
  first.focus.capability.drew(id);
  await waitFor(() => first.reports().some((body) => body.saw === id));
  pointed('二');
  await waitFor(() => first.focus.capability.point()?.say === '二');
  assert.equal(first.focus.capability.brought(first.focus.capability.point().id), false, '开着时来的只画出来，不挪画面');
  first.focus.capability.drew(first.focus.capability.point().id);
  await waitFor(() => first.reports().some((body) => body.saw === first.focus.capability.point().id));
  first.close();

  const again = await enter('v-2');
  assert.equal(again.focus.capability.brought(again.focus.capability.point().id), false, '看过了：回上次停的地方');
  again.close();
  const dot = await enter('v-3', { brought: 'dot' });
  assert.equal(dot.focus.capability.brought(dot.focus.capability.point().id), true, '看见点才换过来的照旧带');
  dot.close();
  pointed('三');
  const back = await enter('v-4', { brought: undefined });
  assert.equal(back.focus.capability.brought(back.focus.capability.point().id), false, '重来的不带');
});

test('开着时人又点了这一份：带他去还没看过的那一处，手上的、藏着时新指的都算；编辑器晚一步画也带得到；看过的不挪', async (t) => {
  const env = await baselineEnv(t);
  const focus = focusFor(env.buffer);
  const pointed = (say) => focus.point(env.id, { session: 's1', say, spots: [{ anchor: '#x', label: 'x', location: { ids: ['e3'] } }] });
  const one = await page(t, env, { alone: { on: 'mac' } });
  one.focus.capability.watch(() => ({ seeing: SEEING, selected: null }));
  await one.focus.pulled();
  const show = (yes) => {
    one.turns(yes ? 'visible' : 'hidden');
  };
  const at = () => one.focus.capability.point();
  const gets = () => one.calls.filter(({ method, path }) => method === 'GET' && path.includes('/focus')).length;
  const bring = async () => {
    const was = gets();
    one.focus.bring();
    await waitFor(() => gets() > was);
    await one.focus.pulled();
    return one.focus.capability.brought(at()?.id);
  };
  assert.equal(await bring(), false, '什么都没指');

  // 藏着的时候指的，画也画了：人没看见。
  show(false);
  pointed('一');
  await waitFor(() => at()?.say === '一');
  one.focus.capability.drew(at().id);
  show(true);
  assert.equal(await bring(), true, '切过来');
  one.focus.capability.drew(at().id);
  assert.equal(await bring(), false, '带过了，再点不挪');
  show(false);
  show(true);
  assert.equal(await bring(), false, '看过了再切走切回，也不挪');

  // 藏着时指的，还没取到人就点了。
  show(false);
  one.rule = (method, path) => (method === 'GET' && path.includes('/focus') ? 'fail' : null);
  pointed('二');
  await sleep(50);
  assert.equal(at().say, '一');
  one.focus.bring();
  show(true);
  one.rule = () => null;
  await waitFor(() => at()?.say === '二');
  assert.equal(one.focus.capability.brought(at().id), true, '取到的是新的一处，照样带');
});

test('手机上一份文件一个标签：画出来不等于人看过，点过来照样带他去；带过、或画着时碰了这一页才算；光是碰了也报，几秒里合成一次，不碰不报', async (t) => {
  const env = await baselineEnv(t);
  const focus = focusFor(env.buffer);
  const marks = new Set();
  let at = 1000; // 手机的钟，和这边的不相干
  const touched = { at: () => at, onMark: (run) => (marks.add(run), () => marks.delete(run)), mark(pressed) { at += 7; for (const run of [...marks]) run(pressed); } };
  const one = await page(t, env, { alone: { on: 'ios', touched } });
  const sight = one.focus.capability.watch(() => ({ seeing: SEEING, selected: null }));
  await waitFor(() => one.reports().length === 1);
  await sleep(REST);
  const [first] = one.reports();
  assert.deepEqual([one.reports().length, first.on, first.touched], [1, 'ios', 1000]);

  sight.pressed(); // 按在隔离框里的
  await waitFor(() => one.reports().length === 2);
  assert.equal(one.reports()[1].touched, 1007, '刚碰的');
  for (let i = 0; i < 5; i += 1) touched.mark(true);
  await sleep(REST);
  assert.equal(one.reports().length, 2, '几秒里合成一次');
  await waitFor(() => one.reports().length === 3);
  await sleep(REST);
  assert.deepEqual(one.reports().map((body) => body.touched), [1000, 1007, 1042]);
  one.down();
  await sleep(50);
  one.up();
  await waitFor(() => one.reports().length >= 4);
  assert.equal(one.reports().at(-1).touched, 1042, '断了又连上、重报一次，还是那一刻');

  focus.point(env.id, { session: 's1', say: '一', spots: [{ anchor: '#x', label: 'x', location: { ids: ['e3'] } }] });
  await waitFor(() => one.focus.capability.point()?.say === '一');
  const { id } = one.focus.capability.point();
  one.focus.capability.drew(id); // 也许在看不见的地方画的
  touched.mark(false); // 又点开了：先记下，再带他去
  one.focus.bring();
  assert.equal(one.focus.capability.brought(id), true);
  await one.focus.pulled();
  one.focus.bring();
  assert.equal(one.focus.capability.brought(id), false, '带过了');
  await one.focus.pulled();

  focus.point(env.id, { session: 's1', say: '二', spots: [{ anchor: '#x', label: 'x', location: { ids: ['e3'] } }] });
  await waitFor(() => one.focus.capability.point()?.say === '二');
  const two = one.focus.capability.point().id;
  touched.mark(true); // 还没画出来就碰的，不算
  one.focus.capability.drew(two);
  one.focus.capability.drew(null);
  one.focus.capability.drew(two);
  touched.mark(true);
  await one.focus.pulled();
  one.focus.bring();
  assert.equal(one.focus.capability.brought(two), false, '画着时碰过：人看见了');
  one.close();
  assert.equal(marks.size, 0);
  await waitFor(() => one.reports().at(-1).gone);
  assert.equal(one.reports().at(-1).touched, at, '关掉的那一报也带');
});

test('人最后碰这一页的时刻：看这台设备的钟，两页各自载入也比得出先后', () => {
  let clock = 5000;
  const make = () => {
    const heard = {};
    return Object.assign(createTouched({ addEventListener: (type, run) => (heard[type] = run) }, () => clock), { heard });
  };
  const one = make();
  clock += 100;
  const two = make();
  assert.deepEqual([one.at(), two.at()], [5000, 5100]);
  clock += 50;
  one.heard.pointerdown();
  clock += 5;
  assert.deepEqual([one.at(), two.at()], [5150, 5100]);
});
