// 外框收没收、那句话说过没有记在哪：模块这一头（lib/tucked.mjs、/open 和 /tucked 两条路），视图那一头（view/host/tucked.mjs）。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { createTucked, TUCKED_FILE } from '../plugin/lib/tucked.mjs';
import { tuckedStore } from '../plugin/view/host/tucked.mjs';
import { failRead } from './support/faults.mjs';
import { readJson, request, setup, sleep, tempDir, waitFor } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

test('按格式记一个是或否，说没说过另记；几个同时记不互相盖掉；换一个服务读得回来', async () => {
  const state = await tempDir('coda-artifacts-tucked-');
  const store = createTucked(state);
  const { int: next } = random(5);
  const naive = new Map();
  let said = false;
  const formats = ['board', 'markdown'];
  for (let round = 0; round < 25; round += 1) {
    const writes = Array.from({ length: 1 + next(4) }, () => {
      if (next(6) === 0) {
        said = true;
        return store.said();
      }
      const format = formats[next(2)];
      const value = next(2) === 0;
      naive.set(format, value);
      return store.set(format, value);
    });
    await Promise.all(writes);
    for (const format of formats) assert.equal(await store.get(format), naive.get(format) ?? false, `第 ${round} 轮 ${format}`);
    assert.equal(await store.hinted(), said, `第 ${round} 轮`);
  }
  const again = createTucked(state);
  assert.equal(await again.get('board'), naive.get('board') ?? false);
  assert.equal(await again.hinted(), said);
});

test('只认 true；文件坏了、旧版存的那一种当没收着，下一次记整份换掉', async () => {
  const state = await tempDir('coda-artifacts-tucked-');
  const store = createTucked(state);
  await store.set('board', 'yes');
  assert.equal(await store.get('board'), false);
  for (const broken of ['{', '[]', '{"v":2,"board":true}', '{"v":1,"board":{"file":true}}']) {
    await writeFile(join(state, TUCKED_FILE), broken);
    assert.equal(await store.get('board'), false, broken);
  }
  await writeFile(join(state, TUCKED_FILE), '{');
  await store.set('markdown', true);
  assert.deepEqual(await readJson(join(state, TUCKED_FILE)), { v: 1, markdown: true });
});

test('一时读不出（打开的文件太多、没权限）：问的当没收着，记的不写、说读不出，读得出以后都还在', async () => {
  const state = await tempDir('coda-artifacts-tucked-');
  const store = createTucked(state);
  await store.set('markdown', true);
  for (const code of ['EMFILE', 'EACCES']) {
    const undo = failRead(join(state, TUCKED_FILE), code);
    assert.deepEqual([await store.get('markdown'), await store.hinted()], [false, false]);
    await assert.rejects(store.set('board', true), { code: 'unavailable' });
    await assert.rejects(store.said(), { code: 'unavailable' });
    undo();
    assert.deepEqual(await readJson(join(state, TUCKED_FILE)), { v: 1, markdown: true }, code);
  }
  await store.set('board', true);
  assert.deepEqual(await readJson(join(state, TUCKED_FILE)), { v: 1, markdown: true, board: true });
});

test('打开时顺便交回；记走 /tucked；认不得的格式不收', async (t) => {
  const env = await setup();
  const buffer = createBuffer({ host: env.mock.host, state: env.state, writeDelayMs: 40 });
  t.after(() => buffer.close());
  const handler = filesHandler(buffer, null, env.state);
  const ask = async (path, body) => {
    const response = await request(handler, 'POST', path, body);
    return { status: response.status, body: await response.json() };
  };
  const open = async () => {
    const { tucked, tuckHint } = (await ask('/open', { session: 's1', path: 'board.board.json' })).body;
    return { tucked, tuckHint };
  };
  assert.deepEqual(await open(), { tucked: false, tuckHint: true });
  assert.equal((await ask('/tucked', { format: 'board', tucked: true })).status, 200);
  assert.deepEqual(await open(), { tucked: true, tuckHint: true });
  assert.equal((await ask('/tucked', { format: 'board', hinted: true })).status, 200);
  assert.deepEqual(await open(), { tucked: true, tuckHint: false }, '说过了不动收没收');
  assert.notEqual((await ask('/tucked', { format: 'nope', tucked: true })).status, 200);
  for (const odd of [{ page: 'x' }, { page: 'pagepage1', turn: 0 }, { page: 'pagepage1' }, { turn: 2 }, { page: 'PAGE-0001', turn: 1 }]) {
    assert.deepEqual([(await ask('/tucked', { format: 'board', tucked: false, ...odd })).status, (await open()).tucked], [400, true], JSON.stringify(odd));
  }
  assert.deepEqual(JSON.parse(await readFile(join(env.state, TUCKED_FILE), 'utf8')), { v: 1, board: true, hinted: true });
});

test('模块这一头：同一页早的一次晚到、同一次说重了都不写，照样算成；另一种格式、另一个窗口、不带编号的照写', async () => {
  const state = await tempDir('coda-artifacts-tucked-');
  const store = createTucked(state);
  const [a, b] = ['pageaaaa', 'pagebbbb'];
  const say = async (format, tucked, page, turn) => (await store.set(format, tucked, { page, turn }), store.get(format));
  assert.equal(await say('board', true, a, 1), true);
  assert.equal(await say('board', false, a, 4), false);
  assert.equal(await say('board', true, a, 3), false, '第 3 次晚到');
  assert.equal(await say('markdown', true, a, 2), true, '那种格式没听到过后面的');
  assert.equal(await say('board', true, b, 1), true, '另一个窗口：后到的算');
  assert.equal(await say('board', true, a, 3), true);
  assert.equal(await say('board', false, a, 5), false);
  await store.set('board', true);
  assert.equal(await store.get('board'), true);
  // 随机：几页的话打乱了到，有几阵写不成。留下的总是照到的先后、去掉晚到的和说重了的以后最后写成的那一次。
  const { int } = random(11);
  const last = new Map();
  let now = true;
  for (let round = 0; round < 60; round += 1) {
    const batch = Array.from({ length: 1 + int(4) }, () => ({ page: `page000${int(3)}`, turn: 1 + round + int(4), tucked: int(2) === 0 }));
    const broken = int(4) === 0 && failRead(join(state, TUCKED_FILE), 'EMFILE'); // 这一阵都写不成
    await Promise.allSettled(batch.map(({ page, turn, tucked }) => store.set('board', tucked, { page, turn })));
    if (broken) broken();
    for (const { page, turn, tucked } of batch) {
      const { at = 0, done } = last.get(page) ?? {};
      if (turn < at || (turn === at && done)) continue;
      last.set(page, { at: turn, done: !broken });
      if (!broken) now = tucked;
    }
    assert.equal(await store.get('board'), now, `第 ${round} 轮`);
  }
});

test('视图这一头：当场记在页里，路上又收放了几次只补记最后一次；没记上的换文件回来还照用，隔一会自己补记', async () => {
  const saved = [];
  let fail = false;
  let release = () => {};
  let gate = null;
  const of = tuckedStore({
    save: async (body) => {
      await gate;
      if (fail) throw new Error('连不上');
      saved.push(body);
    },
  });
  const board = of('board', true);
  assert.equal(board.get(), true);
  gate = new Promise((resolve) => { release = resolve; });
  board.set(false);
  board.set(true);
  board.set(false);
  assert.equal(board.get(), false);
  assert.equal(of('board', true).get(), false, '还没记上：不用模块的旧值');
  release();
  await sleep(10);
  assert.deepEqual(saved.map(({ tucked, turn }) => [tucked, turn]), [[false, 1], [false, 3]]);
  assert.equal(of('board', true).get(), true, '记上了：听模块的');
  fail = true;
  of('board', false).set(true);
  await sleep(10);
  assert.equal(of('board', false).get(), true, '记失败：这一页照用');
  assert.equal(of('markdown', undefined).get(), false, '格式之间不串');
  of('markdown', false).set(true);
  await sleep(10);
  assert.equal(saved.length, 2);
  fail = false; // 网好了，人没再碰
  await waitFor(() => saved.length === 4);
  assert.deepEqual(saved.slice(2).map(({ format, tucked, turn }) => [format, tucked, turn]), [['board', true, 4], ['markdown', true, 5]]);
  assert.equal(of('board', false).get(), false, '补记上了：听模块的');
});

test('视图这一头：收、放、收，头一次记上了不算最后那次记上了；每次带着同一个编号和往上加的序号', async () => {
  const started = [];
  const of = tuckedStore({ save: (body) => new Promise((resolve) => started.push({ body, resolve })) });
  const board = of('board', false);
  board.set(true);
  for (let i = 0; i < 3; i += 1) {
    if (i < 2) for (const value of [false, true]) board.set(value);
    assert.equal(of('board', false).get(), true, `记上了 ${i} 次：最后那次还没有回执，不用模块交来的旧值`);
    await sleep(5);
    started[i].resolve();
    await sleep(5);
  }
  assert.equal(of('board', false).get(), false, '都记上了：听模块的');
  const [{ page }] = started.map((one) => one.body);
  assert.match(page, /^[0-9a-z]{8,32}$/);
  assert.deepEqual(started.map((one) => one.body), [1, 3, 5].map((turn) => ({ format: 'board', tucked: true, page, turn })));
});

test('视图这一头：打开的回答在路上时人又收放过，或问的时候还有没记上的，都不照它摆', async () => {
  const started = [];
  const of = tuckedStore({ save: () => new Promise((resolve) => started.push(resolve)) });
  const board = of('board', false);
  // 问出去以后收起，回答到时已经记上了。
  let asked = of.asking('board');
  board.set(true);
  await sleep(5);
  started.shift()();
  await sleep(5);
  assert.equal(of('board', false, false, asked).get(), true, '问出去以后收的');
  // 问的时候展开那次还在路上，回答到时已经记上了。
  board.set(false);
  await sleep(5);
  asked = of.asking('board');
  started.shift()();
  await sleep(5);
  assert.equal(of('board', true, false, asked).get(), false, '问的时候模块可能还没收到');
  // 都记上了才问的：听模块的（别的窗口收了）。
  asked = of.asking('board');
  board.get();
  assert.equal(of('board', true, false, asked).get(), true);
  assert.equal(of('markdown', true, false, of.asking('markdown')).get(), true, '格式之间不串');
});

test('不等了的那次收起，晚到模块时已经展开过：不盖掉后来的展开', async (t) => {
  const env = await setup();
  const buffer = createBuffer({ host: env.mock.host, state: env.state, writeDelayMs: 40 });
  const handler = filesHandler(buffer, null, env.state);
  const real = globalThis.fetch;
  t.after(async () => {
    globalThis.fetch = real;
    await buffer.close();
  });
  let deliver;
  const landed = Promise.withResolvers();
  globalThis.fetch = async (_url, { body, signal }) => {
    const send = () => request(handler, 'POST', '/tucked', JSON.parse(body));
    if (deliver) return send().finally(landed.resolve);
    deliver = send;
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  };
  const board = tuckedStore({ limit: 30 })('board', false);
  board.set(true);
  board.set(false);
  await landed.promise;
  assert.equal((await deliver()).status, 200, '照样回成功');
  assert.deepEqual(await readJson(join(env.state, TUCKED_FILE)), { v: 1, board: false });
});

test('收起记上了、没听到回答，另一个窗口又放出来：这一窗口再说一遍不盖掉；没写成的再说一遍照写，这以前晚到的早一次不写', async () => {
  const state = await tempDir('coda-artifacts-tucked-');
  const store = createTucked(state);
  let cut = true;
  const save = async ({ format, tucked, page, turn }) => {
    await store.set(format, tucked, { page, turn });
    if (cut) throw new Error('断了');
  };
  tuckedStore({ save, page: 'pageaaaa' })('board', false).set(true);
  await waitFor(async () => store.get('board'));
  await store.set('board', false, { page: 'pagebbbb', turn: 1 });
  cut = false;
  await sleep(400); // 隔 0.25 秒再说一遍
  assert.equal(await store.get('board'), false);

  const say = (tucked, turn) => store.set('board', tucked, { page: 'pagebbbb', turn });
  const undo = failRead(join(state, TUCKED_FILE), 'EMFILE');
  await assert.rejects(say(true, 3), { code: 'unavailable' });
  undo();
  await say(false, 2);
  assert.equal(await store.get('board'), false);
  await say(true, 3);
  assert.equal(await store.get('board'), true);
  await say(false, 4);
  const again = failRead(join(state, TUCKED_FILE), 'EMFILE');
  await assert.rejects(say(false, 6), { code: 'unavailable' });
  again();
  await say(true, 5);
  assert.equal(await store.get('board'), false, '第 6 次没写成，晚到的第 5 次也不写');
});

test('视图这一头：「点空白处就回来」一页里最多说一次，说了记回模块；模块说过了就不说', async () => {
  const saved = [];
  const of = tuckedStore({ save: async (body) => saved.push(body) });
  assert.equal(of('board', false, false).hint(), false);
  assert.equal(of('board', false, undefined).hint(), false);
  assert.equal(of('board', false, true).hint(), true);
  assert.equal(of('board', false, true).hint(), false);
  assert.equal(of('markdown', false, true).hint(), false, '不分格式');
  await sleep(10);
  assert.deepEqual(saved, [{ format: 'board', hinted: true }]);
});

test('视图这一头：记的一次一直没有回答，到时限不等了，隔一会原样再记；晚到的回答不算记上。「说过了」没记上也再记，记上了不再说', async () => {
  const sent = [];
  const of = tuckedStore({ limit: 30, save: (body) => new Promise((resolve) => sent.push({ body, resolve })) });
  const board = of('board', false);
  board.set(true);
  await waitFor(() => sent.length === 2);
  assert.deepEqual(sent[1].body, sent[0].body);
  sent[0].resolve();
  await sleep(5);
  assert.equal(of.asking('board'), -1);
  sent[1].resolve();
  await sleep(5);
  assert.equal(of.asking('board'), 1);
  of('board', false, true).hint();
  await waitFor(() => sent.length === 4);
  sent[3].resolve();
  await sleep(5);
  board.set(false);
  sent[4].resolve();
  await sleep(5);
  assert.deepEqual(sent.slice(2).map(({ body }) => body.hinted ?? body.tucked), [true, true, false]);
});
