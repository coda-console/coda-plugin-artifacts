// 「开着的几份」和小点的页面侧：名单配标题、哪几份亮点、停在首页时怎么问（view/host/opened.mjs），助手指着的随取来的一起说（capabilities/focus.mjs）。
import assert from 'node:assert/strict';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { boardsHandler } from '../plugin/lib/boards.mjs';
import { registerFile } from '../plugin/lib/files.mjs';
import { connectFocus } from '../plugin/view/host/capabilities/focus.mjs';
import { ASK_MS, createOpened } from '../plugin/view/host/opened.mjs';
import { layoutOf } from '../plugin/view/host/files-page.mjs';
import { failRead } from './support/faults.mjs';
import { hide } from './support/hide.mjs';
import { mockCoda, request, SAMPLE, tempDir, waitFor, workspaceOf } from './support/mock-coda.mjs';

/** 名单是 `files` 的一页。 */
function pageOf(files, { answer = () => ({ beside: [] }), recent = () => ({ opened: [] }) } = {}) {
  const listeners = new Set();
  const asked = [];
  const dots = () => asked.filter(([path]) => path === 'files/home');
  const waiting = [];
  const { shown, turns, says } = hide();
  const late = [];
  const screen = { files: () => files, onChange: (run) => listeners.add(run), catchUp: (session) => late.push(session) };
  const opened = createOpened({
    screen, shown, timers: { setTimeout: (run, ms) => (waiting.push({ run, ms }), waiting.length), clearTimeout: (n) => { if (n) waiting[n - 1] = null; } },
    ask: async (path, body, how) => { asked.push([path, body, how]); return path === 'boards/recent' ? recent(body) : answer(body); },
  });
  /** 名单上多了、少了几份。 */
  const lists = (next) => { files = next; for (const run of listeners) run('s'); };
  return { opened, lists, late, asked: { get length() { return dots().length; }, at: (n) => dots().at(n) }, titles: () => asked.filter(([path]) => path === 'boards/recent').map(([, body]) => body), turns, says, later: () => waiting.filter(Boolean), tick: () => { const [one] = waiting.filter(Boolean); waiting.fill(null); one.run(); } };
}
const settle = () => new Promise((done) => setImmediate(done));

test('名单照打开的先后，叫标题、没有标题的叫文件名；眼前那份不亮点；没变不喊', () => {
  const { opened } = pageOf([{ id: 'a', name: 'docs/甲.md' }, { id: 'b', name: '乙.board.json' }]);
  let told = 0;
  opened.onChange(() => { told += 1; });
  opened.named('s', [{ id: 'a', title: '发布安排' }]);
  opened.lit('s', ['a', 'b']);
  opened.lit('s', ['b', 'a']);
  opened.named('s', [{ id: 'a', title: '发布安排' }]);
  assert.equal(told, 2, '标题一次、点一次');
  opened.saw('s', 'a');
  assert.equal(opened.dotted('s', 'a'), false);
  opened.lit('s', ['b', 'a']);
  const [one, two] = opened.rows('s', 'b');
  assert.deepEqual([one.name, one.path, one.dot, one.here, two.name, two.dot, two.here], ['发布安排', 'docs/甲.md', true, undefined, '乙', undefined, true]);
  assert.deepEqual([opened.dotted('s', 'b'), opened.dotted('别的', 'b')], [true, false]);
});

test('停在首页：当场问，隔几秒再问；藏起来不问，露出来马上问；走了说一声；旧版模块没有这条就不再问', async () => {
  const one = pageOf([{ id: 'a', name: 'a.md' }], { answer: () => ({ beside: ['a'] }) });
  const stop = new AbortController();
  one.opened.watch('s', stop.signal);
  await settle();
  assert.deepEqual([one.asked.length, one.asked.at(0)[1].files, one.opened.dotted('s', 'a'), one.later().map(({ ms }) => ms)], [1, ['a'], true, [ASK_MS]]);
  assert.equal(one.asked.at(0)[2].limit, ASK_MS, '一次没有回答，不能从此不问了');
  one.tick();
  await settle();
  one.turns('hidden');
  await settle();
  assert.deepEqual([one.asked.length, one.later().length], [2, 0]);
  one.turns('visible');
  await settle();
  assert.equal(one.asked.length, 3);
  stop.abort();
  assert.deepEqual([one.asked.at(-1)[1].gone && one.asked.at(-1)[1].files.length === 1, one.asked.at(-1)[1].view === one.asked.at(0)[1].view, one.later().length], [true, true, 0]);

  const old = pageOf([{ id: 'a', name: 'a.md' }], { answer: () => Promise.reject(Object.assign(new Error('没有'), { code: 'not_found' })) });
  old.opened.watch('s', new AbortController().signal);
  await settle();
  assert.deepEqual([old.asked.length, old.later().length], [1, 0]);
});

test('停在首页时名单还没问到：接着去问；后到的那几份也问标题、照名字开不开得到，问过的、去掉的不再问', async () => {
  const [a, b] = [{ id: 'a', name: 'a.md' }, { id: 'b', name: 'b.md' }];
  const one = pageOf([], { recent: ({ opened }) => ({ opened: opened.filter((id) => id !== 'a').map((id) => ({ id, title: `标题 ${id}` })) }) });
  const stop = new AbortController();
  one.opened.watch('s', stop.signal);
  assert.deepEqual([one.late, one.titles()], [['s'], []]);
  one.lists([a, b]);
  await settle();
  assert.deepEqual([one.titles(), one.opened.rows('s').map((row) => row.name), one.opened.taken('s')], [[{ session: 's', opened: ['a', 'b'] }], ['a', '标题 b'], ['b.md']]);
  one.lists([b]);
  one.lists([b, { id: 'c', name: 'c.md' }]);
  await settle();
  assert.deepEqual(one.titles().slice(1), [{ session: 's', opened: ['b', 'c'] }]);
  stop.abort();
  one.lists([b, { id: 'd', name: 'd.md' }]);
  assert.equal(one.titles().length, 2, '不在首页了，不问');
});

test('停在首页，问标题没问成：跟着问小点的那一趟再问，藏起来不问；问成了就不再问，别人占着的名字也放开了', async () => {
  let broken = true;
  const one = pageOf([{ id: 'a', name: '甲.md' }, { id: 'b', name: '乙.md' }], { recent: () => (broken ? Promise.reject(Object.assign(new Error('一时连不上'), { code: 'unavailable' })) : { opened: [{ id: 'a', title: '发布安排' }] }) });
  const stop = new AbortController();
  one.opened.watch('s', stop.signal);
  await settle();
  assert.deepEqual([one.titles().length, one.later().map(({ ms }) => ms), one.opened.taken('s')], [1, [ASK_MS], ['甲.md', '乙.md']], '没问成的不当场再问，名字照旧占着');
  one.tick();
  await settle();
  assert.equal(one.titles().length, 2);
  one.says(false);
  await settle();
  assert.deepEqual([one.titles().length, one.later()], [2, []], '只有客户端说藏起来了：也不问，不留着等');
  broken = false;
  one.says(true);
  await settle();
  assert.deepEqual([one.titles().at(-1), one.opened.rows('s')[0].name, one.opened.taken('s')], [{ session: 's', opened: ['a', 'b'] }, '发布安排', ['甲.md']]);
  one.tick();
  await settle();
  assert.deepEqual([one.titles().length, one.asked.length], [3, 4], '问成了：小点照问，标题不再问');
  stop.abort();
});

test('名单随报告走，报成了再取哪几份该亮点；为它换过来的只说一次', async (t) => {
  const real = globalThis.fetch;
  const posts = [];
  let gets = 0;
  let beside = ['b', 'c'];
  let point = { id: 'p-1', session: 's1', say: null, over: false, spots: [] };
  globalThis.fetch = async (url, init = {}) => {
    if (init.method === 'POST') {
      posts.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ rev: 1 }));
    }
    gets += 1;
    return new Response(JSON.stringify({ rev: 1, point, work: [], beside: posts.length > 0 ? ['c'] : [] }));
  };
  const lit = [];
  let change;
  const focus = connectFocus({
    id: 'a', view: 'v-1', session: 's1', page: { hasFocus: () => true, addEventListener() {} }, brought: 'dot',
    opened: { others: () => beside, all: () => ['a', ...beside], lit: (ids) => lit.push(ids), saw: () => lit.push('看过'), onChange: (run) => { change = run; return () => { change = null; }; } },
  });
  t.after(() => { globalThis.fetch = real; });
  focus.capability.watch(() => ({ seeing: { from: 1 }, selected: null }));
  await waitFor(() => lit.length === 1);
  assert.deepEqual([posts.length, posts[0].beside, lit, gets], [1, ['b', 'c'], [['c']], 2], '报成以前取到的不作数');
  assert.deepEqual([focus.capability.brought('p-0'), focus.capability.brought('p-1'), focus.capability.brought('p-1')], [false, true, false]);
  point = { ...point, id: 'p-2' };
  focus.take({ type: 'focus', rev: 2 });
  await waitFor(() => focus.capability.point()?.id === 'p-2');
  assert.equal(focus.capability.brought('p-2'), false, '后来指的不挪画面');
  focus.capability.drew('p-2');
  change(); // 名单没变
  beside = [];
  change();
  await waitFor(() => posts.length === 2);
  assert.equal('beside' in posts[1], false);
  focus.take({ type: 'snapshot', epoch: 'e1', rev: 1 }); // 接上了
  beside = ['d'];
  focus.close();
  assert.equal(lit.at(-1), '看过');
  await waitFor(() => posts.at(-1).gone);
  assert.equal(posts.at(-1).saw, 'p-2', '画出来过的，走的时候说一声');
  assert.deepEqual(posts.at(-1).beside, ['a', 'd'], '走的时候的名单连刚离开的这份');
  assert.equal(change, null);
});

test('「最近改过的」不列名单里有的，名单里的一并说标题；不在了的不说', async (t) => {
  const workspace = await tempDir('coda-artifacts-ws-');
  const state = await tempDir('coda-artifacts-state-');
  await mkdir(join(workspace, 'docs'));
  const { host } = mockCoda({ state, threads: { s1: workspaceOf(workspace) } });
  const ids = {};
  for (const path of ['a.md', 'b.md', 'docs/c.md', 'd.md', 'e.md', 'f.md']) {
    await writeFile(join(workspace, path), `# 标题 ${path}\n`);
    ids[path] = (await registerFile(host, state, { session: 's1', path })).id;
  }
  const ask = async (body) => (await request(boardsHandler(host, SAMPLE, state), 'POST', '/recent', { session: 's1', ...body })).json();
  const opened = [ids['a.md'], ids['docs/c.md'], ids['e.md'], 'nope'];
  await rm(join(workspace, 'e.md'));
  const answer = await ask({ id: ids['a.md'], opened });
  assert.deepEqual(answer.files.map((one) => one.path).sort(), ['b.md', 'd.md', 'f.md'], '去掉名单里的再取头几个');
  assert.deepEqual(answer.opened, [{ id: ids['a.md'], path: 'a.md', title: '标题 a.md' }, { id: ids['docs/c.md'], path: 'docs/c.md', title: '标题 docs/c.md' }]);
  assert.deepEqual([(await ask({ id: ids['a.md'] })).opened, answer.unsure], [[], []], '没登记过的、文件不在了的都确认开不到');
  const undo = failRead(join(state, 'files', ids['docs/c.md'], 'meta.json'));
  t.after(undo);
  const doubt = await ask({ id: ids['a.md'], opened });
  assert.deepEqual([doubt.opened, doubt.unsure], [[{ id: ids['a.md'], path: 'a.md', title: '标题 a.md' }], [ids['docs/c.md']]], '登记信息一时读不出的不说开得到，另说说不清');
});

test('首页的「最近」不重复列上面有的，后面的补上来', () => {
  const group = (format) => ({ format, total: 3, files: [1, 2, 3].map((n) => ({ path: `${format}${n}`, format, modifiedAt: `2026-01-0${n}` })), aside: { total: 0, why: [], files: [] } });
  const { recent, sections } = layoutOf([group('board'), group('markdown'), group('html')], { opened: ['html3', 'board2'] });
  assert.deepEqual([recent.length, recent.some((one) => ['html3', 'board2'].includes(one.path)), sections.length], [3, false, 3]);
});

test('开着的几份里图片带扩展名；说一句话里的（正开着的这一份）不带', () => {
  const { opened } = pageOf([{ id: 'a', name: '照片/风景.jpg' }]);
  opened.named('s', [{ id: 'a', title: '风景.jpg' }]);
  assert.deepEqual(opened.rows('s').map((row) => row.name), ['风景.jpg']);
  assert.equal(opened.called('a', '照片/风景.jpg'), '风景');
});
