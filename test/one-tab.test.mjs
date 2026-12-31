// 一份文件一个标签：看另一份走哪（view/host/turn-to.mjs）、请宿主开之前先问一声（/where）、单份页和访客怎么认自己、怎么报（lib/screens.mjs）。
// 真的页面一起走在 scripts/harness-several.mjs 的「标签」那几步。
import assert from 'node:assert/strict';
import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { boardsHandler } from '../plugin/lib/boards.mjs';
import { registerFile, sha256 } from '../plugin/lib/files.mjs';
import { createLinks } from '../plugin/view/host/capabilities/links.mjs';
import { said } from '../plugin/view/host/errors.mjs';
import { pageOrder } from '../plugin/view/host/reload.mjs';
import { createScreen } from '../plugin/view/host/screen.mjs';
import { createStrays, strayText } from '../plugin/view/host/strays.mjs';
import { createTurn, pageKind, STALE } from '../plugin/view/host/turn-to.mjs';
import { connectStatus } from '../vendor/open-artifacts/packages/image-editor/src/status.ts';
import { mockCoda, readJson, request, SAMPLE, tempDir, workspaceOf } from './support/mock-coda.mjs';
import { failRead, failStat } from './support/faults.mjs';

const S = 's1';
const settle = () => new Promise((done) => setTimeout(done, 5));

/* ---- 看另一份走哪 ---- */

/** 一页的口子。`ask` 是模块的回答，`open` 是宿主的。 */
function turning({ one = true, ask = async () => ({ id: 'x', path: '计划.md', absolute: '/w/计划.md' }), open = async () => {}, wait = 100_000 } = {}) {
  const opened = [], told = [], untold = [], asked = [];
  const turn = createTurn({
    one, wait, limit: 50, tell: (text) => told.push(text), untell: (text) => untold.push(text),
    ask: (path, body, how) => { asked.push([path, body, how]); return ask(path, body, how); },
    coda: { open: (target) => { opened.push(target); return open(target); } },
  });
  return { turn, opened, told, untold, asked };
}

test('单份页只认有隔离框的；访客、好友，没有隔离框的旧客户端，都还是一页里换着看', () => {
  assert.deepEqual([{ embed() {} }, { embed: undefined }, {}].map(pageKind), [{ one: true, apart: false }, { one: false, apart: true }, { one: false, apart: false }]);
});

test('多份页看另一份：在自己这里换，不问模块、不叫宿主', async () => {
  const { turn, opened, asked } = turning({ one: false });
  assert.equal(await turn.to({ path: '计划.md' }, async ({ path }) => `换到 ${path}`), '换到 计划.md');
  assert.deepEqual([opened, asked], [[], []]);
});

test('单份页看另一份：先问在哪，再请宿主照绝对路径开；自己不换；要到的那一处一起带上', async () => {
  const { turn, opened, asked, told } = turning();
  const here = () => assert.fail('单份页不在自己这里换');
  assert.equal(await turn.to({ session: S, path: '计划.md', id: 'x' }, here), true);
  assert.equal(await turn.to({ session: S, path: '计划.md', fragment: '第三季度' }, here), true);
  assert.deepEqual(opened, [
    { view: 'board', args: { file: { path: '/w/计划.md', name: '计划.md' } } },
    { view: 'board', args: { file: { path: '/w/计划.md', name: '计划.md' }, at: '第三季度' } },
  ]);
  assert.deepEqual(asked.map(([path, body, { limit }]) => [path, body, limit]), [
    ['boards/where', { session: S, path: '计划.md', id: 'x' }, 50],
    ['boards/where', { session: S, path: '计划.md' }, 50],
  ]);
  assert.deepEqual(told, []);
});

test('没开成在原处说原因，不悄悄在自己这里换；刚建好的说清文件还在', async () => {
  const fail = (error) => async () => { throw error; };
  const coded = (message) => Object.assign(new Error(message), { code: 'not_found', said: true });
  const cases = [
    [{ ask: fail(coded('文件不存在：/w/计划.md')) }, '没能打开「计划」：文件不在了'],
    [{ ask: fail(coded('没有这个地址')) }, `没能打开「计划」：${STALE}`],
    [{ ask: fail(Object.assign(new Error('等了 8 秒'), { unknown: true, timedOut: true })) }, '没能打开「计划」：连不上'],
    [{ open: fail(new Error('主窗口已关闭')) }, '没能打开「计划」：主窗口已关闭'],
  ];
  for (const [how, words] of cases) for (const made of [false, true]) {
    const { turn, opened, told } = turning(how);
    assert.equal(await turn.to({ session: S, path: '计划.md', made }, () => assert.fail('换了')), false);
    assert.deepEqual([told, opened.length], [[made ? words.replace('没能打开「计划」', '「计划」已经建好，没能打开') : words], how.open ? 1 : 0]);
  }
});

test('图片「另存一份」：存好了宿主不让开，说的是已经建好；不另外问一遍这个文件在不在', async () => {
  const { turn, told, asked } = turning({ open: async () => { throw new Error('主窗口已关闭'); } });
  const links = createLinks({ session: S, path: '照片.heic', id: 'p', follow: (path, fragment, made) => void turn.to({ session: S, path, fragment, made }) });
  let act;
  connectStatus(
    { notice: (item) => { act = item.act; }, hint: (text) => assert.fail(text) },
    { ready: () => true, readOnly: () => ({ message: '只读', saveAs: true }), saveAs: async () => ({ path: '照片.png' }) },
    links,
    () => false,
  )();
  act.run();
  await settle();
  assert.deepEqual([told, asked.map(([path]) => path)], [['「照片」已经建好，没能打开：主窗口已关闭'], ['boards/where']]);
});

test('到点没有回音就算了：晚到的回答不再把标签开出来', async () => {
  let late;
  const { turn, opened, told } = turning({ ask: (path, body, { limit }) => new Promise((done, fail) => {
    late = () => done({ absolute: '/w/计划.md' });
    setTimeout(() => fail(Object.assign(new Error('没有回答'), { unknown: true, timedOut: true })), limit);
  }) });
  assert.equal(await turn.to({ session: S, path: '计划.md' }), false);
  late();
  await settle();
  assert.deepEqual([opened, told], [[], ['没能打开「计划」：连不上']]);
});

test('慢了才写「正在打开」，开成、没开成都收掉；开着这一份又点别的，各说各的', async () => {
  const gates = {};
  const { turn, told, untold, opened } = turning({ wait: 1, ask: (_, { path }) => new Promise((done, fail) => { gates[path] = { done: () => done({ absolute: `/w/${path}` }), fail }; }) });
  const both = [turn.to({ session: S, path: '计划.md' }), turn.to({ session: S, path: '账本.md' })];
  await settle();
  assert.deepEqual([told, untold], [['正在打开 计划…', '正在打开 账本…'], []]);
  gates['账本.md'].done();
  assert.equal(await both[1], true);
  gates['计划.md'].fail(said('读不出'));
  assert.equal(await both[0], false);
  assert.deepEqual([untold, told.at(-1), opened.length], [['正在打开 账本…', '正在打开 计划…'], '没能打开「计划」：读不出', 1]);
});

test('话另有地方写的写在那里；那里已经不在了，照旧说', async () => {
  const wrote = [];
  let there = true;
  const show = { waiting: (text) => wrote.push(text), over: (text) => wrote.push(`收 ${text}`), failed: (text) => there && wrote.push(text) > 0 };
  const { turn, told, untold } = turning({ wait: 1, open: async () => { await settle(); throw new Error('主窗口已关闭'); } });
  assert.equal(await turn.to({ session: S, path: '计划.md' }, null, show), false);
  assert.deepEqual([wrote, told, untold], [['正在打开 计划…', '收 正在打开 计划…', '没能打开「计划」：主窗口已关闭'], [], []]);
  there = false;
  await turn.to({ session: S, path: '计划.md' }, null, show);
  assert.deepEqual(told, ['没能打开「计划」：主窗口已关闭']);
});

/* ---- 旧格子里的字，一行怎么写 ---- */

test('旧格子里的字：先问最近的，不回的再单独问在哪；真没有了才给「不要了」，一时读不出的过会儿再问', async () => {
  const gone = Object.assign(new Error('文件不存在'), { code: 'not_found' });
  const answers = { a: '季度计划', b: { path: '/w2/账本.md' }, c: gone, d: Object.assign(new Error('一时读不出'), { code: 'unavailable' }), e: Object.assign(new Error('没有这个地址'), { code: 'not_found' }), f: Object.assign(new Error('在原来的目录里'), { code: 'elsewhere' }) };
  let kept = Object.keys(answers);
  const listeners = [], drawn = [], recents = [];
  const unsent = { strays: (session, except) => (assert.equal(session, S), kept.filter((id) => !except.includes(id))), watch: (run) => void listeners.push(run), said: (session, id) => (id === 'c' ? ['第一句', '第二句'] : assert.fail('只问没有了的')), forsake: (session, id) => { kept = kept.filter((one) => one !== id); for (const run of listeners) run(); } };
  const stop = new AbortController();
  const strays = createStrays({
    session: S, except: () => ['f'], unsent, signal: stop.signal, waits: [1],
    async ask(path, { opened, id }) {
      if (path === 'boards/recent') return recents.push(opened), { files: [], opened: opened.filter((one) => typeof answers[one] === 'string').map((one) => ({ id: one, path: `${answers[one]}.md`, title: answers[one] })) };
      if (answers[id] instanceof Error) throw answers[id];
      return { id, ...answers[id], absolute: '/x' };
    },
  });
  strays.watch((rows) => drawn.push(rows), stop.signal);
  const until = async (probe) => { for (let n = 0; n < 200 && !probe(); n += 1) await settle(); assert.ok(probe(), JSON.stringify(drawn.at(-1))); };
  await until(() => drawn.at(-1)?.length === 5);
  assert.deepEqual(drawn.at(-1), [
    { id: 'a', path: '季度计划.md', name: '季度计划' }, { id: 'b', path: '/w2/账本.md', name: '账本' },
    { id: 'd', why: '一时读不出' }, { id: 'e', why: STALE }, { id: 'c', gone: true, words: ['第一句', '第二句'] },
  ]);
  assert.deepEqual(drawn.at(-1).map(strayText), ['「季度计划」有没交上的字，只在这一页里找得回来', '「账本」有没交上的字，只在这一页里找得回来', `一份文件有没交上的字，现在打不开：一时读不出`, `一份文件有没交上的字，现在打不开：${STALE}`, '一份打不开的文件有没交上的字：\n第一句\n第二句']);
  assert.equal(strayText({ id: 'c', gone: true, words: [] }), '一份打不开的文件有没交上的改动');
  answers.d = '读出来了';
  await until(() => drawn.at(-1).find((one) => one.id === 'd').name === '读出来了');
  strays.drop('c');
  await until(() => !drawn.at(-1).some((one) => one.id === 'c'));
  stop.abort();
  assert.ok(recents.every((ids) => ids.length <= 12));
});

test('旧格子里的字：问「最近的」一直没有回音，到点照样单独问，入口出得来；页面走了，单独问的也跟着停', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const stop = new AbortController();
  const asked = [], stops = [];
  let rows = null;
  createStrays({ session: S, except: () => [], unsent: { strays: () => ['b'], watch() {} }, signal: stop.signal, ask: (path, _, { limit, signal }) => {
    asked.push(path);
    stops.push(signal);
    if (path === 'boards/where') return Promise.resolve({ id: 'b', path: 'B.md' });
    return new Promise((_, fail) => setTimeout(() => fail(new Error('到点了')), limit));
  } }).watch((now) => { rows = now; }, stop.signal);
  t.mock.timers.tick(8000);
  for (let n = 0; n < 5; n += 1) await new Promise((done) => setImmediate(done));
  assert.deepEqual([asked, rows], [['boards/recent', 'boards/where'], [{ id: 'b', path: 'B.md', name: 'B' }]]);
  stop.abort();
  assert.deepEqual(stops.map((one) => one.aborted), [true, true]);
});

test('一次最多问 12 份；连「最近的」都问不到时照样一份份问；没有就一次也不问', async () => {
  const kept = Array.from({ length: 14 }, (_, n) => `f${n}`);
  const run = async (strays, recent) => {
    const asked = [];
    let rows = null;
    const stop = new AbortController();
    createStrays({ session: S, except: () => [], unsent: { strays: () => strays, watch() {} }, signal: stop.signal, waits: [1e6], ask: async (path, { opened, id }) => {
      asked.push(path === 'boards/recent' ? opened.length : id);
      if (path !== 'boards/recent') return { id, path: `${id}.md` };
      if (!recent) throw said('连不上');
      return { files: [], opened: opened.map((one) => ({ id: one, path: `${one}.md`, title: one })) };
    } }).watch((now) => { rows = now; }, stop.signal);
    for (let n = 0; n < 5; n += 1) await settle();
    stop.abort();
    return [asked, rows.map((one) => one.name)];
  };
  assert.deepEqual(await run(kept, true), [[12, 2], kept]);
  assert.deepEqual(await run(['f1'], false), [[1, 'f1'], ['f1']]);
  assert.deepEqual(await run([], true), [[], []]);
});

/* ---- 在哪 ---- */

async function rig(files = ['a.md', 'b.md']) {
  const real = await tempDir('one-tab-ws-');
  const state = await tempDir('one-tab-state-');
  const { host, threads } = mockCoda({ state, threads: { [S]: workspaceOf(real) } });
  for (const path of files) await writeFile(join(real, path), '字');
  let at = 1_800_000_000_000;
  const now = () => (at += 1);
  const handler = boardsHandler(host, SAMPLE, state, { now });
  const post = async (path, body) => {
    const response = await request(handler, 'POST', path, body);
    const answer = await response.json();
    if (!response.ok) throw Object.assign(new Error(answer.error.message), { code: answer.error.code });
    return answer;
  };
  return { real, state, host, threads, post, now, saved: () => readJson(join(state, 'last', `${sha256(S).slice(0, 24)}.json`)) };
}

test('/where：目录照宿主给的原样，里面的链接解开；几种写法只有一个答案；不登记', async () => {
  const env = await rig();
  const { real, state, threads, post } = env;
  const holder = await tempDir('one-tab-link-');
  const given = join(holder, '工作');
  await symlink(real, given);
  await symlink('a.md', join(real, '别名.md'));
  threads[S] = workspaceOf(given);
  const answers = [];
  for (const path of ['a.md', './a.md', '别名.md', join(real, 'a.md'), join(given, 'a.md'), join(given, '别名.md')]) answers.push(await post('/where', { session: S, path }));
  assert.deepEqual(new Set(answers.map((one) => JSON.stringify(one))).size, 1);
  assert.deepEqual([answers[0].path, answers[0].absolute], ['a.md', join(given, 'a.md')]);
  await assert.rejects(readFile(join(state, 'files', answers[0].id, 'meta.json')), { code: 'ENOENT' });
});

test('/where：上传目录里的也是；只给编号的照登记的名字找；换过目录、不在了、不是能开的分得清', async () => {
  const { real, state, host, threads, post } = await rig();
  const holder = await tempDir('one-tab-up-');
  const [up, given] = [join(holder, 'real'), join(holder, '上传')];
  await mkdir(up);
  await symlink(up, given);
  await writeFile(join(up, 'c.md'), '字');
  threads[S] = { ...workspaceOf(real), uploadsPath: given };
  assert.equal((await post('/where', { session: S, path: join(up, 'c.md') })).absolute, join(given, 'c.md'));
  const { id } = await registerFile(host, state, { session: S, path: 'b.md' });
  assert.deepEqual(await post('/where', { session: S, id }), { id, path: 'b.md', absolute: join(real, 'b.md') });
  await assert.rejects(post('/where', { session: S, path: 'a.md', id }), { code: 'elsewhere' }, '名字对着的是另一份');
  await assert.rejects(post('/where', { session: S, path: '没有.md' }), { code: 'not_found' });
  await assert.rejects(post('/where', { session: S, path: 'a.txt' }), { code: 'not_board' });
  await assert.rejects(post('/where', { session: S, path: '/etc/没有.md' }));
  await assert.rejects(post('/where', { session: S }));
  await assert.rejects(post('/where', { path: 'a.md' }), { code: 'invalid' });
  await rm(join(real, 'b.md'));
  await assert.rejects(post('/where', { session: S, id }), { code: 'not_found' });
  threads[S] = workspaceOf(holder);
  await assert.rejects(post('/where', { session: S, id }), { code: 'elsewhere' });
});

test('照名字打不打得开只有一种说法：「最近的」「上次看过的」列着的，点下去 /where 就开得到；说不清的都说不清', async () => {
  const OUT = ['not_found', 'outside_workspace', 'elsewhere', 'not_board'];
  const swap = async (path, to) => { await rm(path, { recursive: true }); await symlink(to, path); };
  const cases = {
    好好的: [() => {}, 'ok'],
    换成指向同目录另一份的链接: [({ real }) => swap(join(real, '里/a.md'), 'b.md'), 'elsewhere'],
    换成指向目录外的链接: [async ({ real }) => { const out = join(await tempDir('one-tab-out-'), 'a.md'); await writeFile(out, '字'); await swap(join(real, '里/a.md'), out); }, 'outside_workspace'],
    '换成指向 .txt 的链接': [async ({ real }) => { await writeFile(join(real, '里/a.txt'), '字'); await swap(join(real, '里/a.md'), 'a.txt'); }, 'not_board'],
    换成文件夹: [async ({ real }) => { await rm(join(real, '里/a.md')); await mkdir(join(real, '里/a.md')); }, 'not_found'],
    删了: [({ real }) => rm(join(real, '里/a.md')), 'not_found'],
    上一级换成了指向旁边目录的链接: [({ real }) => swap(join(real, '里'), '旁'), 'elsewhere'],
    会话换了工作目录: [async ({ threads }) => { const next = await tempDir('one-tab-next-'); await mkdir(join(next, '里')); await writeFile(join(next, '里/a.md'), '字'); threads[S] = workspaceOf(next); }, 'elsewhere'],
    登记信息一时读不出: [({ state, id }) => failRead(join(state, 'files', id, 'meta.json')), 'unavailable'],
    文件一时读不出: [({ real }) => failStat(join(real, '里/a.md')), 'internal'],
  };
  const wrong = [];
  for (const [what, [turn, code]] of Object.entries(cases)) {
    const env = await rig([]);
    for (const dir of ['里', '旁']) {
      await mkdir(join(env.real, dir));
      for (const name of ['a.md', 'b.md']) await writeFile(join(env.real, dir, name), '字');
    }
    const { id } = await registerFile(env.host, env.state, { session: S, path: '里/a.md' });
    await env.post('/keep', { session: S, by: 'p1', n: 1, on: 'ios', opening: 1, asked: '里/a.md', alone: true, current: id, files: [{ id, at: env.now() }] });
    const undo = await turn({ ...env, id });
    const ask = (more) => env.post('/where', { session: S, id, ...more }).then(() => 'ok', (error) => error.code);
    const has = (list) => list.some((one) => (one.id ?? one) === id);
    try {
      assert.deepEqual([await ask({}), await ask({ path: '里/a.md' })], [code, code], what);
      const [named, recent, viewed] = [await env.post('/recent', { session: S, opened: [id] }), await env.post('/recent', { session: S }), await env.post('/viewed', { session: S, on: 'ios' })];
      const open = code === 'ok', doubt = !open && !OUT.includes(code);
      const got = { opened: has(named.opened), unsure: has(named.unsure), files: has(recent.files), viewed: has(viewed.files), ids: has(viewed.ids) };
      const want = { opened: open, unsure: doubt, files: open, viewed: open, ids: open || doubt };
      for (const key of Object.keys(want)) if (got[key] !== want[key]) wrong.push(`${what}（/where：${code}）：${key} 说${got[key] ? '有' : '没有'}`);
    } finally {
      if (typeof undo === 'function') undo();
    }
  }
  assert.deepEqual(wrong, []);
});

/* ---- 这一页是谁、停在哪 ---- */

/** 真模块上的一页。`cell`：客户端替它存的那一格，几页可以共用；`calls`：它问过模块什么。 */
function pageOn(env, { cell = {}, alone = false, apart = false } = {}) {
  const calls = [];
  const kept = [];
  const screen = createScreen({
    on: 'mac', alone, apart, now: env.now, order: pageOrder(env.now), waits: [1],
    cell: { read: () => cell.page ?? null, write: (_, page, own) => { kept.push(own); if (own) cell.page = page; } },
    ask: (path, body) => { calls.push([path, structuredClone(body)]); return env.post(path.replace('boards', ''), structuredClone(body)); },
  });
  return { screen, calls, cell, kept };
}
const where = (opening, asked) => ({ session: S, opening, asked });
const list = (screen) => screen.files(S).map((one) => one.name);

/** 有几份登记过、停过的：一个 0.2.14 那样的画面，开着 `paths`，最后停在最后一份。 */
async function before(env, paths, cell) {
  const page = pageOn(env, { cell });
  const ids = {};
  const args = where(1, `/w/${paths[0]}`);
  await page.screen.enter(args);
  for (const [n, path] of paths.entries()) {
    ids[path] = (await registerFile(env.host, env.state, { session: S, path })).id;
    page.screen.front(args, { id: ids[path], name: path });
    page.screen.stay(S, ids[path], { place: n });
  }
  await page.screen.settled(S);
  return { page, ids };
}

test('单份页：没了格子（重开过 App、关了再开）也停在上次那儿；第 13 份以后还记得；别的几份不列、不抄进画面', async () => {
  const names = Array.from({ length: 15 }, (_, n) => `f${String(n).padStart(2, '0')}.md`);
  const env = await rig(names);
  for (const [n, path] of names.entries()) {
    const { id } = await registerFile(env.host, env.state, { session: S, path });
    const one = pageOn(env, { alone: true });
    assert.equal((await one.screen.enter(where(n + 1, `/w/${path}`))).again, false);
    one.screen.front(where(n + 1, `/w/${path}`), { id, name: path });
    assert.deepEqual(list(one.screen), [path]);
    one.screen.stay(S, id, { place: n });
    await one.screen.settled(S);
  }
  const { views } = await env.saved();
  assert.deepEqual([views.length, new Set(views.map((one) => one.files.length))], [15, new Set([1])]);
  const { id } = await registerFile(env.host, env.state, { session: S, path: 'f00.md' });
  const again = pageOn(env, { alone: true });
  assert.equal((await again.screen.enter(where(1, '/w/f00.md'))).again, false, '编号从头数、正好一样，也不当重来');
  again.screen.front(where(1, '/w/f00.md'), { id, name: 'f00.md' });
  assert.deepEqual([again.screen.stayed(S, id), list(again.screen)], [{ place: 0 }, ['f00.md']]);
});

test('单份页接着用 0.2.14 留下的画面：只报自己那一份，别的几份停在哪都还在', async () => {
  const env = await rig(['a.md', 'b.md', 'c.md']);
  const cell = {};
  const { ids } = await before(env, ['a.md', 'b.md', 'c.md'], cell);
  const one = pageOn(env, { cell, alone: true });
  const { again } = await one.screen.enter(where(1, '/w/a.md'));
  assert.equal(again, true);
  one.screen.front(where(1, '/w/a.md'), { id: ids['a.md'], name: 'a.md' });
  one.screen.stay(S, ids['a.md'], { place: '新' });
  await one.screen.settled(S);
  const { views } = await env.saved();
  assert.deepEqual([views.length, views[0].current], [1, ids['a.md']]);
  assert.deepEqual(Object.fromEntries(views[0].files.map((each) => [each.path, each.spot])), { 'a.md': { place: '新' }, 'b.md': { place: 1 }, 'c.md': { place: 2 } });
  assert.deepEqual(one.calls.filter(([path]) => /keep/.test(path)).map(([, { files }]) => files.length), [1, 1].slice(0, one.calls.filter(([path]) => /keep/.test(path)).length));
});

test('没带文件的单份页停在首页：不问自己是谁、不存编号、不多出画面', async () => {
  const env = await rig();
  await before(env, ['a.md'], {});
  const blank = pageOn(env, { alone: true });
  assert.equal(await blank.screen.enter(where(0, null)), null);
  assert.deepEqual([blank.calls, blank.kept, list(blank.screen), (await env.saved()).views.length], [[], [], [], 1]);
});

test('访客：不接手主人的画面、听不到主人开过哪几份；一页里换着看，编号当场存，重来认得自己', async () => {
  const env = await rig(['a.md', 'b.md', 'c.md']);
  const { ids } = await before(env, ['a.md', 'b.md'], {});
  const cell = {};
  const guest = pageOn(env, { cell, apart: true });
  assert.equal((await guest.screen.enter(where(1, null))).again, false);
  assert.deepEqual([list(guest.screen), guest.kept], [[], [true]]);
  const c = (await registerFile(env.host, env.state, { session: S, path: 'c.md' })).id;
  guest.screen.front(where(1, null), { id: c, name: 'c.md' });
  guest.screen.front(where(1, null), { id: ids['a.md'], name: 'a.md' });
  assert.equal(guest.screen.stayed(S, ids['a.md']), undefined, '主人停在哪也不给');
  await guest.screen.settled(S);
  const back = pageOn(env, { cell, apart: true });
  assert.deepEqual([(await back.screen.enter(where(1, null))).name, list(back.screen)], ['a.md', ['c.md', 'a.md']]);
  assert.equal((await env.saved()).views.length, 2);
});

test('旧格子里留着字的那几行：图片带扩展名，带标题问到的和单独问到在哪的都一样', async (t) => {
  const stop = new AbortController();
  t.after(() => stop.abort());
  let rows = [];
  createStrays({ session: 's', except: () => [], unsent: { strays: () => ['a', 'b'], watch() {} }, signal: stop.signal, waits: [1e6], ask: async (path, { id }) => (path === 'boards/recent' ? { opened: [{ id: 'a', path: '照片/风景.jpg', title: '风景.jpg' }] } : { id, path: '照片/海边.png' }) })
    .watch((now) => { rows = now; }, stop.signal);
  for (let n = 0; n < 8; n += 1) await new Promise((done) => setImmediate(done));
  assert.deepEqual(rows.map((row) => row.name).sort(), ['海边.png', '风景.jpg'].sort());
});
