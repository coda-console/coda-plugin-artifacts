// 外框哪几块收着记在哪：模块这一头（lib/tucked.mjs、/open 和 /tucked 两条路），视图那一头（view/host/tucked.mjs）。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { createTucked, DEVICES, PARTS, TUCKED_FILE } from '../plugin/lib/tucked.mjs';
import { deviceOf, tuckedStore } from '../plugin/view/host/tucked.mjs';
import { readJson, request, setup, sleep, tempDir } from './support/mock-coda.mjs';

const random = (seed) => {
  let s = seed >>> 0 || 1;
  return (n) => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s % n;
  };
};

test('按格式、按 Mac 和 iPhone 各记各的；几个同时记也不互相盖掉；换一个服务读得回来', async () => {
  const state = await tempDir('coda-artifacts-tucked-');
  const store = createTucked(state);
  const next = random(5);
  const naive = new Map();
  const formats = ['board', 'markdown'];
  for (let round = 0; round < 25; round += 1) {
    const writes = Array.from({ length: 1 + next(4) }, () => {
      const [format, device] = [formats[next(2)], DEVICES[next(2)]];
      const value = Object.fromEntries(PARTS.filter(() => next(2) === 0).map((part) => [part, true]));
      naive.set(`${format}/${device}`, value);
      return store.set(format, device, value);
    });
    await Promise.all(writes);
    for (const format of formats) {
      for (const device of DEVICES) assert.deepEqual(await store.get(format, device), naive.get(`${format}/${device}`) ?? {}, `第 ${round} 轮 ${format}/${device}`);
    }
  }
  assert.deepEqual(await createTucked(state).get('board', 'mac'), naive.get('board/mac') ?? {});
});

test('只认那三块；文件坏了当没收着，下一次记整份换掉', async () => {
  const state = await tempDir('coda-artifacts-tucked-');
  const store = createTucked(state);
  await store.set('board', 'mac', { file: true, assistant: false, bar: 'yes', other: true });
  assert.deepEqual(await store.get('board', 'mac'), { file: true });
  for (const broken of ['{', '[]', '{"v":2,"board":{"mac":{"file":true}}}']) {
    await writeFile(join(state, TUCKED_FILE), broken);
    assert.deepEqual(await store.get('board', 'mac'), {}, broken);
  }
  await store.set('markdown', 'ios', { bar: true });
  assert.deepEqual(await readJson(join(state, TUCKED_FILE)), { v: 1, markdown: { ios: { bar: true } } });
});

test('打开时带 device 才顺便交回；记走 /tucked；认不得的设备和格式不收', async (t) => {
  const env = await setup();
  const buffer = createBuffer({ host: env.mock.host, state: env.state, writeDelayMs: 40 });
  t.after(() => buffer.close());
  const handler = filesHandler(buffer, null, env.state);
  const ask = async (path, body) => {
    const response = await request(handler, 'POST', path, body);
    return { status: response.status, body: await response.json() };
  };
  const open = (device) => ask('/open', { session: 's1', path: 'board.board.json', ...(device === undefined ? {} : { device }) });
  assert.deepEqual((await open('mac')).body.tucked, {});
  assert.equal((await ask('/tucked', { format: 'board', device: 'ios', tucked: { assistant: true } })).status, 200);
  assert.deepEqual((await open('ios')).body.tucked, { assistant: true });
  assert.deepEqual((await open('mac')).body.tucked, {}, 'Mac 的不跟着变');
  assert.equal('tucked' in (await open()).body, false);
  assert.equal('tucked' in (await open('tv')).body, false);
  assert.equal((await ask('/tucked', { format: 'board', device: 'tv', tucked: {} })).status, 400);
  assert.notEqual((await ask('/tucked', { format: 'nope', device: 'mac', tucked: {} })).status, 200);
  assert.deepEqual(JSON.parse(await readFile(join(env.state, TUCKED_FILE), 'utf8')), { v: 1, board: { ios: { assistant: true } } });
});

test('视图认 Mac 和 iPhone：客户端报的优先，没报看有没有悬停', () => {
  const media = (matches) => ({ matchMedia: () => ({ matches }) });
  assert.deepEqual([deviceOf({ coda: { platform: 'ios' } }), deviceOf({ coda: { platform: 'macos' }, ...media(true) }), deviceOf(media(true)), deviceOf(media(false)), deviceOf({})], ['ios', 'mac', 'ios', 'mac', 'mac']);
});

test('视图这一头：当场记在页里，一个接一个交给模块；没记上的换文件回来还照用', async () => {
  const saved = [];
  let fail = false;
  let release = () => {};
  let gate = null;
  const of = tuckedStore({
    device: 'mac',
    save: async (body) => {
      await gate;
      if (fail) throw new Error('连不上');
      saved.push(body);
    },
  });
  const board = of('board', { file: true });
  assert.deepEqual(board.get(), { file: true });
  gate = new Promise((resolve) => { release = resolve; });
  board.set({ assistant: true });
  board.set({ bar: true });
  assert.deepEqual(board.get(), { bar: true });
  assert.deepEqual(of('board', { file: true }).get(), { bar: true }, '还没记上：不用模块的旧值');
  release();
  await sleep(10);
  assert.deepEqual(saved, [{ format: 'board', device: 'mac', tucked: { assistant: true } }, { format: 'board', device: 'mac', tucked: { bar: true } }]);
  assert.deepEqual(of('board', { file: true }).get(), { file: true }, '记上了：听模块的');
  fail = true;
  of('board', {}).set({ file: true, bar: true });
  await sleep(10);
  assert.deepEqual(of('board', {}).get(), { file: true, bar: true }, '记失败：这一页照用');
  assert.deepEqual(of('markdown', undefined).get(), {}, '格式之间不串');
  fail = false;
  of('markdown', {}).set({ file: true });
  await sleep(10);
  assert.equal(saved.length, 3, '前面失败过也接着记');
});

test('视图这一头：前一个没记完不发后一个；前一个记上时后一个还没记上，不能当成都记上了', async () => {
  const started = [];
  const of = tuckedStore({ device: 'ios', save: (body) => new Promise((resolve) => started.push({ body, resolve })) });
  const board = of('board', {});
  board.set({ file: true });
  board.set({ bar: true });
  await sleep(5);
  assert.equal(started.length, 1, '后一个排着');
  started[0].resolve();
  await sleep(5);
  assert.equal(started.length, 2);
  assert.deepEqual(of('board', { file: true }).get(), { bar: true }, '后一个还在路上：模块交来的是旧的，不用它');
  started[1].resolve();
  await sleep(5);
  assert.deepEqual(of('board', { assistant: true }).get(), { assistant: true });
});
