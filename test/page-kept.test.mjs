// 网页自己记住的东西，页面这一半：存取那一头（view/host/capabilities/kept.mjs）、网页能力里进出框（page.mjs）。
// 模块是真的（/kept 路由写真的盘），框是假的，照 boot.ts 的规矩说话。框里那一段在 frame-boot.test.mjs，模块在 kept.test.mjs，真的浏览器在 scripts/harness-page.mjs。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { wholeKey } from '../plugin/lib/oa/page-frame.mjs';
import { createForget } from '../plugin/view/host/forget.mjs';
import { connectKept } from '../plugin/view/host/capabilities/kept.mjs';
import { connectPage } from '../plugin/view/host/capabilities/page.mjs';
import { createLink } from '../plugin/view/host/link.mjs';
import { MAX_ITEMS } from '../plugin/lib/html/kept.mjs';
import { mockCoda, request, sleep, tempDir, waitFor as waitLong, workspaceOf } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

const REST = 20;
const waitFor = (check, what, limit = 5000) => waitLong(check, what, limit);
const patch = (before, after) => (before.split('/')[0] === after.split('/')[0] ? (before === after ? [] : [after]) : null);

const desks = new Map(); // 文件编号 → 那一份
globalThis.fetch = async (url, init = {}) => {
  const path = String(url).replace('coda-view://service/files/', '');
  const env = desks.get(path.split('/')[1]);
  const [method, body] = [init.method ?? 'GET', init.body === undefined ? undefined : JSON.parse(init.body)];
  env.calls.push({ method, path, body });
  const how = env.rule(method, path, body);
  if (how === 'fail') throw new TypeError('Failed to fetch');
  if (how === 'old') return new Response(JSON.stringify({ error: { code: 'not_found', message: '没有这个地址' } }), { status: 404 });
  const [before, after] = typeof how === 'number' ? [how, how] : [how?.before, how?.after];
  env.flying += 1;
  try {
    const told = await env.sending?.(method, path, body);
    if (before) await sleep(before);
    const turn = env.line.then(async () => { // 一次一个地收，先后说得清
      const answer = await request(env.handler, method, `/${path}`, body);
      await told?.(await answer.clone().json());
      return answer;
    });
    env.line = turn.catch(() => {});
    const answer = await turn;
    if (after) await sleep(after);
    if (how === 'lost' || how?.lost) throw new TypeError('Failed to fetch');
    return answer;
  } finally {
    env.flying -= 1;
  }
};

/** 一份 page.html，真的模块。`rule(method, path, body)`：回答 'fail'（没发到）、'lost'（收下了，回答丢了）、'old'（没有这条路由），或毫秒数（路上、回来各晚这么久），或 { before, after, lost } 分开说。
 * `sending(method, path, body)`：发出去的那一刻叫；它回答的函数在模块收下以后叫，带着回答。 */
async function desk(t) {
  const [state, workspace] = [await tempDir(), await tempDir()];
  await writeFile(join(workspace, 'page.html'), '<p>一</p>\n');
  const env = { state, workspace, rule: () => null, calls: [], views: new Set(), line: Promise.resolve(), flying: 0, sending: null };
  env.boot = async () => {
    await env.buffer?.close();
    env.mock = mockCoda({ state, threads: { s1: workspaceOf(workspace) } });
    env.buffer = createBuffer({ host: env.mock.host, state, writeDelayMs: 5, watchDelayMs: 5, idleMs: 60_000 });
    const handler = filesHandler(env.buffer, createComments({ host: env.mock.host, state, buffer: env.buffer }), state);
    env.handler = handler;
    const publish = env.buffer.publish;
    env.buffer.publish = (id, event) => { // 事件流：一页一份，晚一点到
      publish.call(env.buffer, id, event);
      if (event.type === 'kept') for (const view of env.views) setTimeout(() => view.event(event), env.late?.() ?? 0);
    };
    env.id = (await env.buffer.open({ session: 's1', path: 'page.html' })).id;
  };
  await env.boot();
  desks.set(env.id, env);
  t.after(async () => {
    for (const view of [...env.views]) view.close();
    await env.buffer.close();
  });
  env.saved = async () => {
    const { items, state: own } = JSON.parse(await readFile(join(state, 'files', env.id, 'kept.json'), 'utf8').catch(() => '{"items":[]}'));
    return { ...Object.fromEntries(items.filter(([name]) => name !== '__proto__')), ...(own === undefined ? {} : { own }), ...(items.some(([name]) => name === '__proto__') ? { proto: items.find(([name]) => name === '__proto__')[1] } : {}) };
  };
  return env;
}

let names = 0;
/** 一个画面：真的 kept、page，假的框。框照 boot.ts：自己改的带序号往外说，别处来的若自己刚改过、那句还没到就不听。 */
function open(env, { first = 'a/1', versions = [first], rest = REST, longest = 60, load = 5 } = {}) {
  const view = `v${++names}`;
  const link = createLink();
  const kept = connectKept({ id: env.id, view, link, rest, longest, limit: 2000 });
  let text = first;
  const frames = {
    here: 'yes',
    async start(body) {
      const wanted = body.version === undefined ? text : versions[body.version];
      if (one.held) return { go: false, held: true };
      return body.key === wholeKey(env.id, wanted) ? { go: true, url: wanted } : { go: false, changed: true };
    },
    watch: async () => {}, pulse: async () => {}, hold: () => () => {},
  };
  const all = [];
  const body = () => ({
    guard: () => ({ pressed() {}, close() {} }),
    frame({ url, kept: given, state, on, hand }) {
      const mine = { text: url, seen: false, items: new Map(given), own: state?.value ?? null, given: given && [...given], events: [], n: 0, unsaid: [], since: new Map(), closed: false };
      let heard = 0;
      let told = state?.value;
      mine.set = (name, value) => {
        if (mine.closed) return;
        if (value === null) mine.items.delete(name); else mine.items.set(name, value);
        mine.n += 1;
        const n = mine.n;
        mine.since.set(name, n);
        mine.unsaid.push(() => {
          heard = n;
          on.kept({ kind: 'kept', n, set: value === null ? [] : [[name, value]], drop: value === null ? [name] : [] });
        });
        setTimeout(mine.drain, 1);
      };
      mine.drain = () => { for (const say of mine.unsaid.splice(0)) if (!mine.closed) say(); }; // 换内容、答滚到哪以前先说完
      mine.save = (value) => {
        mine.own = value;
        const was = told;
        told = value;
        if (!state.save(value)) told = was;
      };
      mine.over = () => on.kept({ kind: 'kept', n: (mine.n += 1), over: true });
      all.push(mine);
      setTimeout(() => {
        if (mine.closed) return;
        hand.open((message) => {
          if (message.kind === 'patch') setTimeout(() => {
            if (mine.closed) return;
            mine.drain();
            mine.text = message.changes[0] ?? url;
            hand.hear({ kind: 'patched', id: message.id, ok: true });
          }, 2);
        });
        one.starts?.(mine);
        setTimeout(() => mine.closed || on.up(), 2);
      }, load);
      return {
        spots: async () => { await sleep(1); mine.drain(); return []; },
        tellKept({ set, drop }) {
          const seen = heard;
          setTimeout(() => {
            for (const [name, value] of [...drop.map((each) => [each, null]), ...set]) {
              if (mine.since.get(name) > seen) continue;
              if (value === null) mine.items.delete(name); else mine.items.set(name, value);
              mine.events.push([name, value]);
            }
          }, 1);
        },
        tellState() {
          if (state.value === told || state.isOwn(state.value)) return;
          told = state.value;
          mine.own = state.value ?? null;
        },
        show: () => { mine.seen = true; },
        close: () => { mine.closed = true; all.splice(all.indexOf(mine), 1); },
      };
    },
    still: () => ({ drawn: Promise.resolve(0), close() {} }),
    remove() {},
  });
  const page = connectPage({ id: env.id, link, frames, body, patch, kept: kept.page, read: async (version) => versions[version], open: async () => {} });
  const one = {
    view, kept, page, all, held: false, starts: null,
    event: (event) => { if (env.views.has(one)) kept.take(event); },
    write(next) { text = next; versions.push(next); page.take({ type: 'change', seq: 1, changes: { 'text/body': { text } }, hashes: {} }); return versions.length - 1; },
    epoch: (epoch) => { const event = { type: 'snapshot', epoch, seq: 1, documents: [{ path: 'text/body', sha256: 'x', data: { text } }] }; page.take(event); kept.take(event); },
    front: () => all.find((each) => each.seen),
    ready: () => waitFor(() => one.front() !== undefined && one.at.state().how === 'running' && !one.at.state().behind && all.length === 1),
    close() { env.views.delete(one); page.close(); kept.close(); },
  };
  env.views.add(one);
  one.at = page.capability.attach(null, {});
  one.epoch('e1');
  return one;
}
const now = (frame) => Object.fromEntries(frame.items);

/** 只有存取那一头的一个窗口，没有框。 */
function windowOf(env, { rest = 5, longest = 20, limit = 2000, waits } = {}) {
  const [view, link] = [`w${++names}`, createLink()];
  const kept = connectKept({ id: env.id, view, link, rest, longest, limit, waits });
  const one = {
    view, kept, page: kept.page, clear: kept.capability.clear,
    event: (event) => { if (env.views.has(one)) kept.take(event); },
    close() { if (env.views.delete(one)) kept.close(); },
    now: () => { const at = kept.page.now(); return at && { ...Object.fromEntries([...at.items].map(([name, value]) => [name === '__proto__' ? 'proto' : name, value])), ...(at.state === null ? {} : { own: at.state }) }; },
  };
  env.views.add(one);
  kept.take({ type: 'snapshot', epoch: 'e1', seq: 1, documents: [] });
  return one;
}
const same = (a, b) => isDeepStrictEqual(a, b);

test('拨、关、重开：还在；一开始就带在框上；模块重启过也一样', async (t) => {
  const env = await desk(t);
  const a = open(env);
  await a.ready();
  assert.deepEqual(a.front().given, []);
  a.front().set('count', '1');
  a.front().set('count', '2');
  a.front().set('__proto__', '怪');
  a.front().save('{"tab":2}');
  await waitFor(async () => (await env.saved()).count === '2');
  assert.deepEqual(await env.saved(), { count: '2', proto: '怪', own: '{"tab":2}' });
  a.front().set('count', '3');
  await sleep(3); // 说到页面了，还没到交的时候
  a.close(); // 关掉的那一刻补上
  await waitFor(async () => (await env.saved()).count === '3');
  await env.boot();
  const b = open(env);
  await b.ready();
  assert.deepEqual([b.front().given, b.front().own], [[['count', '3'], ['__proto__', '怪']], '{"tab":2}']);
});

test('两个画面：别处改了当场告诉另一个，不同的项都留，同一项后存的算数；自己的不再说回来', async (t) => {
  const env = await desk(t);
  const [a, b] = [open(env), open(env)];
  await Promise.all([a.ready(), b.ready()]);
  a.front().set('x', '1');
  await waitFor(() => b.front().items.get('x') === '1');
  assert.deepEqual([b.front().events, a.front().events], [[['x', '1']], []]);
  a.front().set('a', 'A');
  b.front().set('b', 'B');
  await waitFor(() => a.front().items.has('b') && b.front().items.has('a'));
  assert.deepEqual(await env.saved(), { x: '1', a: 'A', b: 'B' });
  a.front().save('"甲"');
  await waitFor(() => b.front().own === '"甲"');
  b.front().set('x', null);
  await waitFor(() => !a.front().items.has('x'));
});

test('一直在写的也存得下：不等停手，隔一阵交一次', async (t) => {
  const env = await desk(t);
  const a = open(env, { rest: 40, longest: 120 });
  await a.ready();
  const posts = () => env.calls.filter(({ method, path }) => method === 'POST' && path.endsWith('/kept')).length;
  const until = Date.now() + 700;
  let n = 0;
  while (Date.now() < until) { a.front().set('t', String(n += 1)); await sleep(5); }
  const [middle, saved] = [posts(), Number((await env.saved()).t)];
  assert.ok(middle >= 2 && middle <= 8, `交了 ${middle} 次`);
  assert.ok(saved > 0 && saved < n);
  await waitFor(async () => (await env.saved()).t === String(n));
});

test('看旧版本：写了不存；回到现在一律整页重来，拿的是记着的；没写过的当场换回来', async (t) => {
  const env = await desk(t);
  const a = open(env, { first: 'a/1' });
  await a.ready();
  a.front().set('count', '1');
  await waitFor(async () => (await env.saved()).count === '1');
  a.write('a/2');
  await a.ready();
  const frame = a.front();
  await a.at.look(0);
  await waitFor(() => a.front().text === 'a/1' && !a.at.state().behind);
  await a.at.look(null);
  await waitFor(() => a.front().text === 'a/2' && !a.at.state().behind);
  assert.equal(a.front(), frame, '没写过：框没动');
  frame.set('count', '5'); // 换之前刚写的，照存
  await a.at.look(0);
  await waitFor(() => frame.text === 'a/1' && !a.at.state().behind);
  frame.set('count', '99');
  frame.save('"旧的"');
  await waitFor(async () => (await env.saved()).count === '5');
  await a.at.look(null);
  assert.equal(a.at.state().behind, true);
  await waitFor(() => a.front() !== frame && a.all.length === 1);
  assert.deepEqual([a.front().text, now(a.front()), a.front().own], ['a/2', { count: '5' }, null]);
  a.front().set('count', '6');
  await waitFor(async () => (await env.saved()).count === '6');
  assert.deepEqual(await env.saved(), { count: '6' });
});

test('试面板时照常存；采纳以后整页重来，还在；新的在起时两边都写了，后写的算数', async (t) => {
  const env = await desk(t);
  const a = open(env, { load: 40 });
  await a.ready();
  a.at.trial('a/试');
  await waitFor(() => a.front().text === 'a/试');
  a.front().set('dark', '1');
  await waitFor(async () => (await env.saved()).dark === '1');
  a.starts = (frame) => { frame.set('visits', String(Number(frame.items.get('visits') ?? 0) + 1)); };
  a.at.trial(null);
  a.write('b/采纳');
  await waitFor(() => a.all.length === 2, '起第二个');
  a.front().set('late', '1');
  await a.ready();
  await waitFor(() => a.front().items.has('late'), '后写的到了新的里');
  assert.deepEqual([a.front().text, now(a.front())], ['b/采纳', { dark: '1', visits: '1', late: '1' }]);
  await waitFor(async () => (await env.saved()).visits === '1');
});

test('清掉：整页重来是空的，外壳知道有没有；另一个开着的画面也重来、写不回旧的；撤销整份回来', async (t) => {
  const env = await desk(t);
  const [a, b] = [open(env), open(env)];
  await Promise.all([a.ready(), b.ready()]);
  const seen = [];
  a.kept.capability.onChange(() => seen.push(a.kept.capability.any()));
  a.front().set('count', '7');
  a.front().save('"x"');
  await waitFor(() => b.front().items.get('count') === '7');
  assert.deepEqual([a.kept.capability.any(), seen], [true, [true]]);
  await waitFor(async () => (await env.saved()).own === '"x"');
  const [was, other] = [a.front(), b.front()];
  env.late = () => 60; // 那个画面晚些才知道
  const undo = await a.kept.capability.clear();
  was.set('count', '8');
  other.set('count', '9'); // 手里还是旧的那个网页，又写了一次
  await waitFor(() => a.front() && a.front() !== was && b.front() && b.front() !== other && a.all.length === 1 && b.all.length === 1);
  env.late = null;
  await sleep(100);
  assert.deepEqual([now(a.front()), now(b.front()), a.front().own, await env.saved(), a.kept.capability.any()], [{}, {}, null, {}, false]);
  const again = a.front();
  a.front().set('new', '1');
  await waitFor(async () => (await env.saved()).new === '1');
  assert.equal(await undo(), true);
  await waitFor(() => a.front() && a.front() !== again && a.all.length === 1);
  assert.deepEqual([now(a.front()), a.front().own], [{ count: '7' }, '"x"']);
  await waitFor(async () => (await env.saved()).count === '7');
  assert.deepEqual(await env.saved(), { count: '7', own: '"x"' });
  await waitFor(() => b.front()?.items.get('count') === '7' && !b.front().items.has('new'));
});

test('清掉的时候上一次交的还在路上：回来得晚，说的是旧的，不把清掉以后新写的带走', async (t) => {
  const env = await desk(t);
  const a = open(env);
  await a.ready();
  env.rule = (method, path) => (method === 'POST' && path.endsWith('/kept') ? 60 : null);
  const was = a.front();
  was.set('count', '1');
  await waitFor(() => env.calls.some(({ method, path }) => method === 'POST' && path.endsWith('/kept')));
  env.rule = () => null;
  await a.kept.capability.clear();
  await waitFor(() => a.front() && a.front() !== was && a.all.length === 1);
  a.front().set('new', '1');
  await waitFor(async () => (await env.saved()).new === '1', '新写的存下了', 1500);
  await sleep(100);
  assert.deepEqual([await env.saved(), now(a.front())], [{ new: '1' }, { new: '1' }]);
});

test('交的那一趟还在路上，同一项又改了：后写的留着、随后交上，网页手里的不倒回去', async (t) => {
  const env = await desk(t);
  const a = open(env);
  await a.ready();
  env.rule = (method) => (method === 'POST' ? 40 : null);
  const posts = () => env.calls.filter(({ method }) => method === 'POST').length;
  a.front().set('count', '1');
  a.front().save('1');
  await waitFor(() => posts() === 1);
  a.front().set('count', '2');
  a.front().save('2');
  await waitFor(async () => (await env.saved()).count === '1');
  await waitFor(async () => (await env.saved()).count === '2');
  assert.deepEqual([await env.saved(), now(a.front()), a.front().own, a.front().events], [{ count: '2', own: '2' }, { count: '2' }, '2', []]);
});

test('第一个框还在载入，别处清掉了：手里那份是旧的，重新起一个，不停在「在起」', async (t) => {
  const env = await desk(t);
  const a = open(env);
  await a.ready();
  a.front().set('count', '1');
  await waitFor(async () => (await env.saved()).count === '1');
  const b = open(env, { load: 80 });
  await waitFor(() => b.all.length === 1);
  assert.deepEqual(b.all[0].given, [['count', '1']]);
  await a.kept.capability.clear();
  await b.ready();
  assert.deepEqual([b.at.state().how, b.front().given], ['running', []]);
});

test('停着的清掉：只清，不放它跑；模块不让动的抛错，什么都没变', async (t) => {
  const env = await desk(t);
  const a = open(env);
  await a.ready();
  a.front().set('count', '1');
  await waitFor(async () => (await env.saved()).count === '1');
  a.at.stop();
  env.rule = (method, path) => (path.endsWith('/clear') ? 'old' : null);
  await assert.rejects(a.kept.capability.clear());
  assert.equal(a.kept.capability.any(), true);
  env.rule = () => null;
  await a.kept.capability.clear();
  await sleep(30);
  assert.deepEqual([a.all.length, a.at.state().how, await env.saved()], [0, 'stopped', {}]);
  a.at.again();
  await a.ready();
  assert.deepEqual(a.front().given, []);
});

test('一开始没取到：网页照跑；取到以后记着的盖过它写的默认值，那边没有的才存', async (t) => {
  const env = await desk(t);
  const seed = open(env);
  await seed.ready();
  seed.front().set('count', '42');
  await waitFor(async () => (await env.saved()).count === '42');
  seed.close();
  env.rule = () => 'fail';
  const a = open(env);
  a.starts = (frame) => { frame.set('count', '0'); frame.set('fresh', '1'); };
  await a.ready();
  await sleep(80);
  assert.deepEqual(now(a.front()), { count: '0', fresh: '1' });
  env.rule = () => null;
  await waitFor(() => a.front().items.get('count') === '42');
  await waitFor(async () => (await env.saved()).fresh === '1');
  assert.deepEqual([await env.saved(), now(a.front())], [{ count: '42', fresh: '1' }, { count: '42', fresh: '1' }]);
});

test('模块是旧版：不存、不说、不反复问，网页照用', async (t) => {
  const env = await desk(t);
  env.rule = () => 'old';
  const a = open(env);
  await a.ready();
  a.front().set('count', '1');
  await sleep(120);
  assert.deepEqual([a.kept.capability.any(), env.calls.length, await env.saved()], [false, 1, {}]);
});

test('存满了：盘上留着上一次放得下的，说一句；降下来以后补上', async (t) => {
  const env = await desk(t);
  const said = [];
  t.mock.method(console, 'warn', (text) => said.push(text));
  const a = open(env);
  await a.ready();
  a.front().set('count', '1');
  await waitFor(async () => (await env.saved()).count === '1');
  a.front().over();
  a.front().save('"照存"');
  await waitFor(async () => (await env.saved()).own === '"照存"');
  a.front().over();
  assert.equal(said.length, 1);
  a.front().set('count', '2');
  await waitFor(async () => (await env.saved()).count === '2');
});

/* ---- 交出去的那一批 ---- */

test('一批存进去了、回答丢了，另一个窗口又存了同一项：再来的那一次不盖掉它', async (t) => {
  const env = await desk(t);
  const [a, b] = [windowOf(env), windowOf(env)];
  await Promise.all([a.page.ready, b.page.ready]);
  const posts = () => env.calls.filter(({ method, body }) => method === 'POST' && body.view === a.view).map(({ body }) => body);
  env.rule = (method, path, body) => (body?.view === a.view ? 'lost' : null);
  a.page.change([['x', '甲'], ['别的', '1']]);
  await waitFor(async () => (await env.saved()).x === '甲');
  b.page.change([['x', '乙']]);
  await waitFor(async () => (await env.saved()).x === '乙');
  env.rule = () => null;
  a.page.change([['后来', '2']]);
  await waitFor(async () => (await env.saved()).后来 === '2');
  const want = { x: '乙', 别的: '1', 后来: '2' };
  assert.deepEqual(await env.saved(), want);
  await waitFor(() => same(a.now(), want) && same(b.now(), want), '两个窗口都是后存的那个');
  assert.deepEqual(posts()[1], posts()[0], '原样再交');
  // 关掉的那一刻：没听到准话的原样再交一次。
  env.rule = (method, path, body) => (body?.view === a.view ? 'lost' : null);
  a.page.change([['x', '丙']]);
  await waitFor(async () => (await env.saved()).x === '丙');
  b.page.change([['x', '丁']]);
  await waitFor(async () => (await env.saved()).x === '丁');
  env.rule = () => null;
  const n = posts().length;
  a.close();
  await waitFor(() => posts().length > n && env.flying === 0);
  assert.equal((await env.saved()).x, '丁');
});

test('没交到又改过的时候关掉：两批合着交，一样不丢，后改的算数；和上面那条一样，超了的回答丢了也再说一遍', async (t) => {
  const env = await desk(t);
  t.mock.method(console, 'warn', () => {});
  const a = windowOf(env);
  await a.page.ready;
  env.rule = (method) => (method === 'POST' ? 'fail' : null);
  a.page.change([['x', '1'], ['y', '1']]);
  a.page.state('1');
  await waitFor(() => env.calls.some(({ method }) => method === 'POST'));
  a.page.change([['y', '2'], ['z', '2']]);
  env.rule = () => null;
  a.close();
  await waitFor(async () => (await env.saved()).z === '2');
  assert.deepEqual(await env.saved(), { x: '1', y: '2', z: '2', own: '1' });
  const save = async (n) => (await request(env.handler, 'POST', `/files/${env.id}/kept`, { view: 'v', n, cleared: 0, set: [['大', 'x'.repeat(MAX_ITEMS)]] })).json();
  const said = await save(1);
  assert.equal(said.over, true);
  assert.deepEqual(await save(1), said);
});

test('先放不下、降下来以后旧回答才到：降下来的那次存得进去；一直放不下的不反复交', async (t) => {
  const env = await desk(t);
  t.mock.method(console, 'warn', () => {});
  const [a, b] = [windowOf(env), windowOf(env)];
  await Promise.all([a.page.ready, b.page.ready]);
  b.page.change([['大', 'x'.repeat(MAX_ITEMS - 100)]]);
  await waitFor(async () => (await env.saved()).大);
  const posts = () => env.calls.filter(({ method, body }) => method === 'POST' && body.view === a.view).length;
  env.rule = (method, path, body) => (body?.view === a.view ? { after: 60 } : null);
  a.page.change([['a', 'y'.repeat(200)], ['b', '1']]);
  await waitFor(() => posts() === 1);
  await sleep(20);
  a.page.change([['a', '短']]);
  await waitFor(async () => (await env.saved()).a === '短', '降下来的那次', 2000);
  assert.equal((await env.saved()).b, '1');
  env.rule = () => null;
  const n = posts();
  a.page.change([['a', 'y'.repeat(200)]]);
  await waitFor(() => posts() > n && env.flying === 0);
  await sleep(80);
  assert.deepEqual([posts(), (await env.saved()).a, a.now().a.length], [n + 1, '短', 200]);
});

test('加了又删的名字不越攒越多：改回原样的不交', async (t) => {
  const env = await desk(t);
  const a = windowOf(env, { rest: 30 });
  await a.page.ready;
  for (let n = 0; n < 50; n += 1) { a.page.change([[`临时${n}`, '1']]); a.page.change([[`临时${n}`, null]]); }
  await sleep(60);
  assert.equal(env.calls.filter(({ method }) => method === 'POST').length, 0);
  a.page.change([['留下', '1'], ['又一个', '1']]);
  a.page.change([['又一个', null]]);
  await waitFor(async () => (await env.saved()).留下 === '1');
  const { set, drop } = env.calls.findLast(({ method }) => method === 'POST').body;
  assert.deepEqual([set, drop], [[['留下', '1']], []]);
});

test('撤销只管它那一次清掉：别处后来又清过，什么都不写回', async (t) => {
  const env = await desk(t);
  const [a, b] = [windowOf(env), windowOf(env)];
  await Promise.all([a.page.ready, b.page.ready]);
  a.page.change([['count', '7']]);
  await waitFor(() => b.now().count === '7');
  const undo = await a.clear();
  await waitFor(() => same(b.now(), {}));
  await b.clear();
  assert.equal(await undo(), false);
  await sleep(60);
  assert.deepEqual([await env.saved(), a.now()], [{}, {}]);
  a.page.change([['count', '8']]);
  await waitFor(async () => (await env.saved()).count === '8');
  const again = await a.clear();
  assert.equal(await again(), true);
  await waitFor(async () => (await env.saved()).count === '8', '有效的照旧撤');
});

/** 左上那一行和顶上的提示，接在真的存取上：said 是说过的，换过几次样子记在 seen。 */
function shellOf(one) {
  const [said, seen] = [[], []];
  const forget = createForget({ kept: one.kept.capability, signal: new AbortController().signal, changed: () => {}, tell: (...what) => said.push(what) });
  one.page.on((what) => what === 'renew' && seen.push(one.now()));
  return { forget, said, seen };
}

test('甲清掉、乙又清了一次、通知还没到甲，甲点撤销：不恢复，也不先冒出来再被清空；说一声撤不回来了', async (t) => {
  const env = await desk(t);
  const [a, b] = [windowOf(env), windowOf(env)];
  await Promise.all([a.page.ready, b.page.ready]);
  const { forget, said, seen } = shellOf(a);
  a.page.change([['count', '7']]);
  await waitFor(() => b.now().count === '7');
  await forget.row().go();
  assert.deepEqual([said.length, said[0][1].label], [1, '撤销']);
  await waitFor(() => same(b.now(), {}));
  env.late = () => 60_000; // 乙的通知到不了甲
  await b.clear();
  assert.equal(JSON.parse(await readFile(join(env.state, 'files', env.id, 'kept.json'), 'utf8')).cleared, 2);
  seen.length = 0;
  const shown = [];
  a.page.on(() => shown.push(a.now()));
  await said[0][1].run();
  await waitFor(() => said.length === 2);
  assert.deepEqual(said[1], ['撤不回来了，清掉的那一份已经不在了']);
  await sleep(60);
  assert.ok([...seen, ...shown].every((each) => same(each, {})), JSON.stringify([seen, shown]));
  const disk = JSON.parse(await readFile(join(env.state, 'files', env.id, 'kept.json'), 'utf8'));
  assert.deepEqual([disk.items, disk.cleared, a.now()], [[], 2, {}]);
});

test('清掉的请求没到模块：不报错，那一行一直忙着，什么都没动；通了自己清成，只清一遍，撤得回来', async (t) => {
  const env = await desk(t);
  const a = windowOf(env);
  await a.page.ready;
  const { forget, said } = shellOf(a);
  a.page.change([['count', '7']]);
  await waitFor(async () => (await env.saved()).count === '7');
  const disk = async () => JSON.parse(await readFile(join(env.state, 'files', env.id, 'kept.json'), 'utf8'));
  env.rule = (method, path) => (path.endsWith('/clear') ? 'fail' : null);
  const going = forget.row().go();
  await waitFor(() => env.calls.filter(({ path }) => path.endsWith('/clear')).length >= 2);
  assert.deepEqual([said, forget.row().busy, (await disk()).cleared, await env.saved(), a.now()], [[], true, 0, { count: '7' }, { count: '7' }]);
  env.rule = () => null;
  await going;
  assert.deepEqual([said.map(([text]) => text), (await disk()).cleared, a.now()], [['网页记住的东西清掉了'], 1, {}]);
  await said[0][1].run();
  assert.deepEqual([await env.saved(), a.now()], [{ count: '7' }, { count: '7' }]);
});

test('清掉已经写进去了，回答在路上丢了：再来一次不又清一遍；说清掉了，点撤销拿得回来', async (t) => {
  const env = await desk(t);
  const a = windowOf(env);
  await a.page.ready;
  const { forget, said } = shellOf(a);
  a.page.change([['count', '7']]);
  await waitFor(async () => (await env.saved()).count === '7');
  const disk = async () => JSON.parse(await readFile(join(env.state, 'files', env.id, 'kept.json'), 'utf8'));
  let lost = null;
  env.rule = (method, path) => (path.endsWith('/clear') && lost === null ? (lost = 'yes', 'lost') : null);
  await forget.row().go();
  assert.deepEqual([said.length, said[0][0], said[0][1]?.label], [1, '网页记住的东西清掉了', '撤销']);
  const { cleared, items } = await disk();
  assert.deepEqual([cleared, items, a.now(), forget.row()], [1, [], {}, undefined]);
  assert.equal(env.calls.filter(({ path }) => path.endsWith('/clear')).length, 2);
  await said[0][1].run();
  await waitFor(async () => (await env.saved()).count === '7');
  assert.deepEqual([a.now(), said.length], [{ count: '7' }, 1]);
});

test('清掉的回答晚到，这中间别处又清过：停在新的上，接着写的存得进去', async (t) => {
  const env = await desk(t);
  const [a, b] = [windowOf(env), windowOf(env)];
  await Promise.all([a.page.ready, b.page.ready]);
  a.page.change([['count', '7']]);
  await waitFor(() => b.now().count === '7');
  env.rule = (method, path, body) => (path.endsWith('/clear') && body.view === a.view ? { after: 80 } : null);
  const late = a.clear();
  await waitFor(() => same(b.now(), {}));
  await b.clear();
  const undo = await late;
  a.page.change([['新的', '1']]);
  await sleep(60);
  assert.deepEqual([await env.saved(), a.now()], [{ 新的: '1' }, { 新的: '1' }]);
  assert.equal(await undo(), false);
});

const clears = (env) => env.calls.filter(({ path }) => path.endsWith('/clear'));

test('清掉的是模块里那一整份：别的窗口刚存、这边还没听说的，撤销一起回来；另一个窗口也重来', async (t) => {
  const env = await desk(t);
  const [a, b] = [windowOf(env), windowOf(env)];
  await Promise.all([a.page.ready, b.page.ready]);
  a.page.change([['tab', 'A']]);
  await waitFor(() => b.now().tab === 'A');
  env.late = () => 150;
  b.page.change([['tab', 'B'], ['乙的', '1']]);
  await waitFor(async () => (await env.saved()).tab === 'B');
  assert.equal(a.now().tab, 'A');
  const undo = await a.clear();
  assert.deepEqual([await env.saved(), a.now()], [{}, {}]);
  assert.equal(await undo(), true);
  const whole = { tab: 'B', 乙的: '1' };
  assert.deepEqual([await env.saved(), a.now()], [whole, whole]);
  await waitFor(() => same(b.now(), whole));
});

test('模块清成了、回答丢了：原样再来，不报错，撤得回来；只清了一遍', async (t) => {
  const env = await desk(t);
  const [a, b] = [windowOf(env), windowOf(env)];
  await Promise.all([a.page.ready, b.page.ready]);
  a.page.change([['count', '7']]);
  await waitFor(() => b.now().count === '7');
  env.rule = (method, path) => (path.endsWith('/clear') ? 'lost' : null);
  const going = a.clear();
  going.catch(() => {});
  await waitFor(() => same(b.now(), {}));
  b.page.change([['清掉以后', '1']]);
  await waitFor(async () => (await env.saved()).清掉以后 === '1');
  env.rule = (method, path) => (path.endsWith('/undo') && !env.calls.some((one) => one.path === path && one.lost) ? (env.calls.at(-1).lost = true, 'lost') : null);
  const undo = await going;
  assert.deepEqual([await env.saved(), a.now()], [{ 清掉以后: '1' }, { 清掉以后: '1' }], '再来的那次没有又清一遍');
  assert.ok(clears(env).length >= 2 && clears(env).every(({ body }) => same(body, clears(env)[0].body)), '原样再来');
  assert.equal(await undo(), true, '撤销的回答丢了也一样');
  assert.deepEqual([await env.saved(), a.now()], [{ count: '7' }, { count: '7' }]);
  await waitFor(() => same(b.now(), { count: '7' }));
});

test('清成了、回答丢了，别的窗口又写了、又清掉：说清掉了、撤不回来，不拿别人那一次的来撤', async (t) => {
  const env = await desk(t);
  const [a, b] = [windowOf(env), windowOf(env)];
  await Promise.all([a.page.ready, b.page.ready]);
  a.page.change([['count', '7']]);
  await waitFor(() => b.now().count === '7');
  const { forget, said } = shellOf(a);
  env.rule = (method, path, body) => (path.endsWith('/clear') && body.view === a.view ? 'lost' : null);
  const going = forget.row().go();
  await waitFor(() => same(b.now(), {}));
  b.page.change([['count', '8']]);
  await waitFor(async () => (await env.saved()).count === '8');
  const undo = await b.clear();
  env.rule = () => null;
  await going;
  assert.deepEqual([said, a.now()], [[['网页记住的东西清掉了，这次撤不回来']], {}]);
  assert.equal(await undo(), true);
  assert.deepEqual(await env.saved(), { count: '8' });
});

for (const [name, more] of [['空着', null], ['别的窗口又写了', { 乙写的: '1' }]]) test(`清成了、回答丢了，模块又重启过（${name}）：说清掉了、撤不回来，写的都还在`, async (t) => {
  const env = await desk(t);
  const [a, b] = [windowOf(env), windowOf(env)];
  await Promise.all([a.page.ready, b.page.ready]);
  a.page.change([['count', '7']]);
  await waitFor(() => b.now().count === '7');
  const { forget, said } = shellOf(a);
  env.rule = (method, path) => (path.endsWith('/clear') ? 'lost' : null);
  const going = forget.row().go();
  await waitFor(() => same(b.now(), {}));
  if (more) b.page.change(Object.entries(more));
  await waitFor(async () => same(await env.saved(), more ?? {}));
  await env.boot();
  env.rule = () => null;
  for (const one of [a, b]) one.kept.take({ type: 'snapshot', epoch: 'e2', seq: 1, documents: [] });
  await going;
  assert.deepEqual([said, await env.saved(), a.now()], [[['网页记住的东西清掉了，这次撤不回来']], more ?? {}, more ?? {}]);
});

test('先把手里的交完再换：撤得回这个窗口最后几下；网页一直在写也只等这一阵', async (t) => {
  const env = await desk(t);
  const a = windowOf(env);
  await a.page.ready;
  env.rule = (method) => (method === 'POST' ? 15 : null);
  a.page.change([['x', '1']]);
  await waitFor(() => env.calls.some(({ method }) => method === 'POST')); // 这一批在路上
  a.page.change([['y', '2']]);
  a.page.state('3');
  let n = 0;
  const busy = setInterval(() => a.page.change([['一直写', String(n += 1)]]), 2);
  const going = a.clear();
  const undo = await going.finally(() => clearInterval(busy));
  const posts = env.calls.filter(({ method }) => method === 'POST').map(({ path }) => path.split('/').at(-1));
  assert.deepEqual(posts, ['kept', 'kept', 'clear'], '等着换的时候不起新的');
  await waitFor(() => env.flying === 0);
  assert.equal(await undo(), true);
  const { 一直写: last, ...rest } = await env.saved();
  assert.deepEqual([rest, Number(last) > 0], [{ x: '1', y: '2', own: '3' }, true]);
  await waitFor(async () => same(a.now(), await env.saved()));
});

test('还没听到准话就关了页面：最后那一批和「换一本」照先后再送一次', async (t) => {
  const env = await desk(t);
  const a = windowOf(env);
  await a.page.ready;
  a.page.change([['x', '1']]);
  await waitFor(async () => (await env.saved()).x === '1');
  env.rule = (method) => (method === 'POST' ? 'fail' : null);
  a.page.change([['x', '2']]);
  const going = a.clear();
  const failed = assert.rejects(going);
  await sleep(20);
  env.rule = (method, path) => (path.endsWith('/kept') ? 30 : null);
  const from = env.calls.length;
  a.close();
  await failed;
  await waitFor(async () => env.calls.length === from + 2 && same(await env.saved(), {}));
  assert.deepEqual(env.calls.slice(from).map(({ path }) => path.split('/').at(-1)), ['kept', 'clear']);
  await request(env.handler, 'POST', `/files/${env.id}/kept/undo`, { view: 'v', cleared: 1 });
  assert.deepEqual(await env.saved(), { x: '2' }, '清掉的那一份里有最后那一批');
});

test('等着交完再清的时候，别处先清掉了：手里那一批作废，照样有结果', async (t) => {
  const env = await desk(t);
  const [a, b] = [windowOf(env), windowOf(env)];
  await Promise.all([a.page.ready, b.page.ready]);
  a.page.change([['x', '1']]);
  await waitFor(() => b.now().x === '1');
  let tries = 0;
  env.rule = (method, path, body) => (body?.view === a.view && path.endsWith('/kept') ? (tries += 1) === 1 ? 'fail' : 150 : null);
  a.page.change([['x', '2']]);
  await waitFor(() => tries === 1);
  const going = a.clear();
  await waitFor(() => tries === 2); // 原样再交的那一趟在路上
  await b.clear();
  await waitFor(() => same(a.now(), {}));
  assert.equal(await Promise.race([going.then(() => '清成了'), sleep(2000)]), '清成了');
  assert.deepEqual([await env.saved(), a.now(), b.now()], [{}, {}, {}]);
});

test('模块连存都不让：点清掉当场说没清成，不干等；让了以后再点照常', async (t) => {
  const env = await desk(t);
  const a = windowOf(env);
  await a.page.ready;
  a.page.change([['x', '1']]);
  await waitFor(async () => (await env.saved()).x === '1');
  env.rule = (method) => (method === 'POST' ? 'old' : null);
  a.page.change([['x', '2']]);
  assert.equal(await Promise.race([a.clear().then(() => '清成了', () => '没清成'), sleep(1000)]), '没清成');
  assert.equal(await Promise.race([a.clear().then(() => '清成了', () => '没清成'), sleep(1000)]), '没清成', '再点一次也说');
  assert.deepEqual([await env.saved(), a.now()], [{ x: '1' }, { x: '2' }]);
  env.rule = () => null;
  await a.clear();
  assert.deepEqual([await env.saved(), a.now()], [{}, {}]);
});

test('随机：几个窗口改、删、存 state、清、撤销，回答丢、晚到、乱序，通知晚到，模块重启，中途关一个：最后都一样，每一项是模块第一次收到它时先后最后的那一次；撤销是清掉那一刻的整份', async (t) => {
  t.mock.method(console, 'warn', () => {});
  // 一批 12 份，道理同下一条。重试也给短的：到时候还没有结果的，就是真卡住了，不是还在等。
  // 没成的照真的那样越等越久：一趟只等 40 毫秒，老是马上再来的话，机器一忙，放弃了的还排在前面，新的永远轮不到。
  const from = Number(process.env.FROM ?? 1);
  const seeds = Array.from({ length: Number(process.env.SEEDS ?? 40) }, (_, at) => from + at);
  while (seeds.length > 0) await Promise.all(seeds.splice(0, 12).map(async (seed) => {
    const { int, pick } = random(seed * 6151);
    const env = await desk(t);
    const all = Array.from({ length: 2 + int(2) }, () => windowOf(env, { rest: 3, longest: 10, limit: 40, waits: [5, 10, 20, 40, 80, 160, 320, 640] }));
    await Promise.all(all.map((one) => one.page.ready));
    // 笨办法：每个窗口按项记下改过的每一次；模块收到一封，里面是第几次改的一查就知道，收到过的那一次不再算。
    const OWN = '\0own';
    const wrote = new Map(all.map((one) => [one.view, new Map()]));
    const landed = new Map(all.map((one) => [one.view, new Map()]));
    const letters = new Map();
    const model = { cleared: 0, items: new Map(), was: null, back: new Map() }; // was：清掉那一刻的整份 { cleared, items }；back：放回过的，清出来的那一本 → 换成的那一本
    const cleaned = new Map(); // 哪个窗口照哪一本清的 → 清出来的那一本
    const want = () => ({ ...Object.fromEntries([...model.items].map(([name, value]) => [name === '__proto__' ? 'proto' : name === OWN ? 'own' : name, value])) });
    const wrong = [];
    const write = (one, name, value) => { const own = wrote.get(one.view); if (!own.has(name)) own.set(name, []); own.get(name).push(value); };
    env.sending = async (method, path, body) => {
      if (method !== 'POST') return undefined;
      if (path.endsWith('/clear')) return async ({ error, cleared, stale, gone }) => {
        if (error || stale) return;
        const key = `${body.view} ${body.cleared}`;
        if (cleared !== body.cleared + 1) wrong.push(`清掉的回答不是它自己那一次的 ${JSON.stringify([body, cleared])}`);
        if (cleared > model.cleared) {
          if (cleaned.has(key)) wrong.push(`同一次清掉清了两遍 ${key}`);
          cleaned.set(key, cleared);
          model.was = { cleared, items: new Map(model.items) };
          model.cleared = cleared;
          model.items.clear();
        }
        if (Boolean(gone) === (model.was?.cleared === cleared && model.cleared === cleared)) wrong.push('撤不撤得回来答得不对');
        if (!same(await env.saved(), want())) wrong.push('清掉以后不对');
      };
      if (path.endsWith('/undo')) return async ({ error, cleared, stale }) => {
        if (error) return;
        const back = model.back.get(body.cleared);
        const able = model.was?.cleared === body.cleared && model.cleared === body.cleared;
        if (back !== undefined ? cleared !== back : Boolean(stale) === able) wrong.push(`撤销答得不对 ${JSON.stringify([body, cleared, stale, back, able])}`);
        if (stale || back !== undefined) return;
        model.items = new Map(model.was.items);
        model.back.set(body.cleared, cleared);
        Object.assign(model, { was: null, cleared });
        if (!same(await env.saved(), want())) wrong.push(`撤销回来的不是清掉那一刻的整份：该是 ${JSON.stringify(want()).slice(0, 300)}`);
      };
      const closing = !all.some((one) => one.view === body.view && env.views.has(one));
      const entries = [...body.drop.map((name) => [name, null]), ...body.set, ...(body.state === undefined ? [] : [[OWN, body.state]])].map(([name, value]) => [name, value, wrote.get(body.view).get(name)?.lastIndexOf(value) ?? -1]);
      if (entries.some(([, value, at]) => at < 0 && value !== null)) wrong.push(`交了没写过的 ${JSON.stringify(entries).slice(0, 200)}`);
      return ({ error, stale, over }) => {
        if (error) return;
        if (stale !== (body.cleared !== model.cleared || undefined)) wrong.push('stale 答得不对');
        if (stale) return;
        const text = JSON.stringify(body);
        const last = letters.get(body.view);
        if (last && body.n <= last.n) { if (body.n === last.n && text !== last.text) wrong.push('同一个编号换了内容'); return; }
        letters.set(body.view, { n: body.n, text });
        const got = landed.get(body.view);
        for (const [name, value, at] of entries) {
          if (over && name !== OWN) continue;
          if (!closing && at <= (got.get(name) ?? -1)) continue; // 关掉的那一刻两层合着再交，会盖掉，认了
          got.set(name, at);
          if (value === null) model.items.delete(name); else model.items.set(name, value);
        }
      };
    };
    env.rule = () => pick([null, null, null, 'fail', 'lost', { before: int(12) }, { after: int(12) }, { before: int(70), after: int(20) }, { before: int(10), after: int(70), lost: int(2) === 0 }]);
    env.late = () => int(25);
    const undos = [];
    const big = seed % 5 === 0;
    const busy = [];
    for (let step = 0; step < 50; step += 1) {
      if (int(3) === 0) await sleep(int(8));
      const one = pick(all.filter((each) => env.views.has(each)));
      const does = int(20);
      const change = (name, value) => { write(one, name, value); return [name, value]; };
      if (does <= 8) one.page.change(Array.from({ length: 1 + int(2) }, () => change(pick(['a', 'b', 'c', '__proto__']), `${one.view}-${step}-${int(99)}`)));
      else if (does <= 11) one.page.change([change(pick(['a', 'b', 'c', '__proto__']), null)]);
      else if (does <= 13) { write(one, OWN, `${step}`); one.page.state(`${step}`); }
      else if (does === 14) {
        busy.push(one.clear().then((undo) => undo && undos.push([one, undo]), () => {
          const last = env.calls.findLast(({ path, body }) => path.endsWith('/clear') && body.view === one.view);
          const got = last && cleaned.get(`${one.view} ${last.body.cleared}`);
          if (env.views.has(one) && got !== undefined && !model.back.has(got)) wrong.push(`清成了却说没清掉 ${one.view}`); // 又被别的窗口撤销了的，算没清掉
        }));
      }
      else if (does === 15 && undos.length > 0) {
        const [who, undo] = undos.splice(int(undos.length), 1)[0];
        if (!env.views.has(who)) continue;
        busy.push(Promise.resolve(undo()).catch(() => { if (env.views.has(who)) wrong.push('撤销报错了'); }));
      } else if (does === 16 && step > 20 && env.views.size === all.length) one.close();
      else if (does === 17 && big) one.page.change([change(pick(['大1', '大2', '大3']), `${step}`.padEnd(100_000, 'x'))]);
      else if (does === 18) one.page.flush();
      else if (does === 19 && int(4) === 0) {
        env.line = env.line.then(async () => { // 内存里的都没了：清掉的那一份、每个画面最后一批
          await env.boot();
          letters.clear();
          for (const got of landed.values()) got.clear();
          model.was = null;
          for (const each of env.views) each.kept.take({ type: 'snapshot', epoch: `e${step}`, seq: 1, documents: [] });
        });
        await env.line;
      }
    }
    env.rule = () => null;
    env.late = null;
    const results = await Promise.race([Promise.all(busy), sleep(60_000).then(() => 'late')]); // 机器忙时也够：到时候还没有的是真卡住了
    if (results === 'late') wrong.push('清掉、撤销一直没有结果');
    const alive = all.filter((one) => env.views.has(one));
    for (const one of alive) one.page.change(['大1', '大2', '大3'].map((name) => { write(one, name, null); return [name, null]; }));
    const settled = async () => { const saved = await env.saved(); return env.flying === 0 && same(saved, want()) && alive.every((one) => same(one.now(), saved)); };
    await waitFor(async () => await settled() && (await sleep(20), await settled()), '一样', 60_000).catch(async () => {
      const short = (value) => JSON.stringify(value, (_, each) => (typeof each === 'string' ? each.slice(0, 30) : each));
      wrong.push(`该是 ${short(want())}，盘上 ${short(await env.saved())}，窗口 ${short(alive.map((one) => one.now()))}`);
    });
    for (const one of alive) one.close();
    assert.deepEqual(wrong, [], `种子 ${seed}`);
  }));
});

test('随机：两个画面乱拨、看旧版本、采纳、清掉、断线、模块重启，最后一样，也和盘上一样；看旧版本时写的一个都没进去', async (t) => {
  // 一批 12 份：几百份挤在一个进程里同时起，光是打开就过了等的时限。FROM 是从第几个种子起。
  const from = Number(process.env.FROM ?? 1);
  const seeds = Array.from({ length: Number(process.env.SEEDS ?? 12) }, (_, at) => from + at);
  while (seeds.length > 0) await Promise.all(seeds.splice(0, 12).map(async (seed) => {
    const { int, pick } = random(seed * 7919);
    const env = await desk(t);
    const versions = ['a/1'];
    const both = [open(env, { versions }), open(env, { versions })];
    await Promise.all(both.map((one) => one.ready()));
    // 那一版和现在一字不差时，回来不换内容，框里最后那一点还没说出来的分不清是哪边写的；是同一份网页，不拦（真的那边是 100 毫秒）。所以先让它说完。
    const home = async (one) => {
      if (one.at.shown()?.text === one.page.capability.file().text) { one.front()?.drain?.(); await sleep(1); }
      await one.at.look(null);
    };
    let step = 0;
    let bad = 0;
    env.rule = () => (bad > 0 && (bad -= 1, true) ? pick(['fail', 'lost', 3]) : pick([null, null, 2]));
    env.late = () => int(8);
    for (; step < 80; step += 1) {
      if (int(3) === 0) await sleep(int(10));
      const one = pick(both);
      const frame = one.front();
      const does = int(14);
      if (does <= 6 && frame) {
        const old = one.at.shown()?.version !== undefined;
        frame.set(pick(['a', 'b', '__proto__']), old ? `旧${step}` : pick([`新${step}`, `新${step}`, null]));
      } else if (does === 7 && frame && one.at.shown()?.version === undefined) frame.save(`"新${step}"`);
      else if (does === 8) await one.at.look(int(versions.length));
      else if (does === 9) await home(one);
      else if (does === 10) {
        const next = `${pick(['a', 'b'])}/${step}`;
        for (const each of both) each.write(next);
        versions.pop(); // 两边都记了一次
      }
      else if (does === 11 && int(3) === 0) await one.kept.capability.clear().catch(() => {});
      else if (does === 12) bad = 1 + int(3);
      else if (does === 13 && int(3) === 0) {
        await env.boot();
        for (const each of both) each.epoch(`e${step + 2}`);
      }
      else await sleep(int(12));
    }
    bad = 0;
    env.rule = () => null;
    for (const one of both) await home(one);
    await Promise.all(both.map((one) => one.ready()));
    const settled = async () => {
      const saved = await env.saved();
      const seen = both.map((one) => { const frame = one.front(); if (!frame || one.all.length !== 1) return null; return { ...Object.fromEntries([...frame.items].map(([name, value]) => [name === '__proto__' ? 'proto' : name, value])), ...(frame.own === null ? {} : { own: frame.own }) }; });
      return seen.every((each) => each && JSON.stringify(Object.entries(each).sort()) === JSON.stringify(Object.entries(saved).sort())) && saved;
    };
    let saved;
    await waitFor(async () => (saved = await settled()), '两边和盘上一样', 6000).catch(async () => assert.fail(`种子 ${seed}：盘上 ${JSON.stringify(await env.saved())}，两边 ${JSON.stringify(both.map((one) => one.front() && [now(one.front()), one.front().own]))}`));
    assert.ok(!JSON.stringify(saved).includes('旧'), `种子 ${seed}：${JSON.stringify(saved)}`);
    // 安静以后各写一样，盘上、两边都要有（全丢光也算「一样」，所以另查）。写的那个框随后因为别处「清掉」被换掉的，照规矩不要，再写；框没换，写的就得在。
    const wrote = [null, null];
    const last = () => ['末0', '末1'].map((name) => [name, String(seed)]);
    await waitFor(async () => {
      for (const [at, one] of both.entries()) {
        if (one.front() === wrote[at] || one.all.length !== 1 || one.at.state().behind) continue;
        wrote[at] = one.front();
        wrote[at].set(`末${at}`, String(seed));
      }
      const got = await env.saved();
      return last().every(([name, value]) => got[name] === value) && await settled();
    }, `种子 ${seed}：最后写的都在`);
    for (const one of both) one.close();
  }));
});
