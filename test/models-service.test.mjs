// 下载服务（plugin/lib/models.mjs）给页面和别处用的那一面：四种状态、读不出不当没有、开始和停、模块停了、自己挑文件、路由和事件流、诊断那一行。
// 全连本机假服务器；考先后的都把那个先后摆死，不靠随机碰上。
import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, rename, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { isBuiltin } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { createModels, CATALOG } from '../plugin/lib/models.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import * as main from '../plugin/main.mjs';
import { loadLib, startEnv } from './support/env.mjs';
import { pngOf } from './support/image-files.mjs';
import { mockCoda, readEvents, request, tempDir, waitFor, workspaceOf } from './support/mock-coda.mjs';
import { download, settled, sha256, sleep, world } from './support/models-world.mjs';
import { random } from './support/random.mjs';

const SIZE = 200_000, HALF = 100_000;
const held = (w, at = HALF) => w.server.rule('/0/0', (n) => (n === 1 ? { send: at, hold: true } : {}));
const gate = () => {
  let open;
  const passed = new Promise((done) => (open = done));
  return { open, passed };
};
/** 听一样东西，把发来的状态记下。 */
const heard = (models, name = 'thing') => {
  const states = [];
  const off = models.watch(name, (state) => states.push(state));
  return { states, off };
};
/** 排着的消息发完：再挂一个听的，它收到第一条时前面的都发过了。 */
const flushed = (models, name = 'thing') => new Promise((done) => {
  const off = models.watch(name, () => { done(); queueMicrotask(() => off()); });
});

test('四种状态：没有、在下（下了多少）、下好了、没成（为什么），后来的页面也看得到', async (t) => {
  const w = await world(t);
  held(w);
  const models = w.service();
  const before = await models.status('thing');
  assert.deepEqual([before.state, before.got, before.size, before.why], ['absent', 0, SIZE, undefined]);
  assert.deepEqual(before.files, [{ name: 'file-0.bin', size: SIZE, done: false, url: w.files[0].urls[0] }]);
  const page = heard(models);
  await flushed(models);
  assert.equal((await models.start('thing')).state, 'loading');
  await w.partAt(0, HALF);
  await waitFor(() => page.states.at(-1)?.got === HALF, '进度');
  const later = heard(models); // 页面关了又打开
  await flushed(models);
  assert.deepEqual([later.states[0].state, later.states[0].got], ['loading', HALF]);
  w.server.held[0].finish();
  const done = await settled(models);
  await w.exited();
  await flushed(models);
  assert.deepEqual([done.state, done.got, done.files[0].done], ['ready', SIZE, true]);
  assert.equal(page.states[0].state, 'absent');
  assert.equal(page.states.at(-1).state, 'ready');
  const sizes = page.states.filter((state) => state.state === 'loading').map((state) => state.got);
  assert.deepEqual(sizes, [...sizes].sort((a, b) => a - b), '进度只往上走');
  page.off();
  later.off();
});

test('没成的原因记着，到下次叫开始为止', async (t) => {
  const w = await world(t);
  w.server.rule('/0/0', (n) => (n === 1 ? { status: 404 } : {}));
  const models = w.service();
  const failed = await download(models);
  assert.deepEqual([failed.state, failed.why.code], ['failed', 'http']);
  assert.equal((await models.status('thing')).why.code, 'http');
  const again = await models.start('thing');
  assert.equal(again.why, undefined);
  assert.equal((await settled(models)).state, 'ready');
});

/** 听的那一头读盘排在前头：后头照样问几回，都办完了它那一次也完了。线程池忙的时候跟着慢。 */
async function drained(models) {
  for (let i = 0; i < 3; i++) {
    await models.status('thing').catch(() => {});
    await new Promise((done) => setImmediate(done));
  }
}

test('磁盘一时读不出：抛 unavailable，不当成「没有」；也不起下载、听的人收不到「没有」', async (t) => {
  const w = await world(t);
  const notADir = join(w.root, 'file');
  await writeFile(notADir, 'x');
  const models = w.service({ dir: notADir }); // stat 得到 ENOTDIR，和没权限、磁盘出错走同一条路
  for (const call of [() => models.status('thing'), () => models.start('thing'), () => models.paths('thing'), () => models.stop('thing'), () => models.verify('thing')]) {
    await assert.rejects(call(), (error) => error.code === 'unavailable' && /一时读不出/.test(error.message));
  }
  const page = heard(models);
  await drained(models);
  assert.deepEqual(page.states, []);
  assert.equal(w.children.length, 0);
});

for (const [name, first] of [['刚听上那一下读不出', true], ['变了要发的那一下读不出', false]]) {
  test(`${name}：这次不发，读得出以后自己补发，不用别的事推`, async (t) => {
    const w = await world(t);
    const models = w.service({ retryMs: 1 });
    const final = join(w.dir, w.files[0].sha256);
    const warned = t.mock.method(console, 'warn', () => {});
    // 自己指自己的链接：stat 它得到 ELOOP，这一份一时看不了。
    const spoil = () => symlink(w.files[0].sha256, final);
    if (first) await spoil();
    const page = heard(models);
    if (!first) {
      await waitFor(() => page.states.length === 1, '头一条');
      await spoil();
      await assert.rejects(models.stop('thing'), { code: 'unavailable' }); // 叫停本身也要发一次状态
    }
    // 读不出一回记一行日志。后一种情形里叫停自己回话也读一回，所以要等到第二行才是「要发的那一下」也没读出。
    await waitFor(() => warned.mock.callCount() >= (first ? 1 : 2), '发不出去');
    assert.equal(page.states.length, first ? 0 : 1);
    await writeFile(`${final}.tmp`, w.bodies[0]);
    await rename(`${final}.tmp`, final); // 一步换上成品
    await waitFor(() => page.states.at(-1)?.state === 'ready', '补发');
    // 补了几回不记几行：除了叫停那一下自己回话记的，这一阵只有一行。
    assert.equal(warned.mock.callCount(), first ? 1 : 2);
  });
}

test('目录列得出、偏偏某一份看不了：成品看不了、半截看不了，都不当成「没有」', async (t) => {
  const w = await world(t);
  const models = w.service();
  // 自己指自己的链接：stat 它得到 ELOOP，列目录照常。
  for (const name of [w.files[0].sha256, `${w.files[0].sha256}.1-a.part`]) {
    await symlink(name, join(w.dir, name));
    await assert.rejects(models.status('thing'), { code: 'unavailable' });
    await assert.rejects(models.start('thing'), { code: 'unavailable' });
    await rm(join(w.dir, name));
  }
  assert.equal(w.children.length, 0);
  assert.equal((await models.status('thing')).state, 'absent');
});

test('一份有两个地址：给人自己下的是排头那个', async (t) => {
  const w = await world(t, { mirrors: 2 });
  const { files } = await w.service().status('thing');
  assert.equal(files[0].url, w.files[0].urls[0]);
  assert.notEqual(w.files[0].urls[0], w.files[0].urls[1]);
});

test('两个页面同时点开始：只起一个进程', async (t) => {
  const w = await world(t);
  const models = w.service();
  const both = await Promise.all([models.start('thing'), models.start('thing')]);
  assert.equal(both.every((state) => ['loading', 'ready'].includes(state.state)), true);
  assert.equal((await settled(models)).state, 'ready');
  await w.exited();
  assert.equal(w.children.length, 1);
  assert.equal(w.server.seen.length, 1);
});

test('已经下好了再点开始：不起进程', async (t) => {
  const w = await world(t);
  const models = w.service();
  await download(models);
  await w.exited();
  assert.equal((await models.start('thing')).state, 'ready');
  assert.equal(w.children.length, 1);
});

test('停：进程退了才回来，半截留着；再开始从断处接', async (t) => {
  const w = await world(t);
  held(w);
  const models = w.service();
  await models.start('thing');
  await w.partAt(0, HALF);
  const stopped = await models.stop('thing');
  assert.deepEqual([stopped.state, stopped.got, stopped.why], ['absent', HALF, undefined]);
  assert.equal((await w.children[0].exited).signal, 'SIGKILL');
  assert.deepEqual(await w.left(), [`半截0:${HALF}`]);
  assert.equal((await download(models)).state, 'ready');
  assert.equal(w.server.seen.at(-1), `/0/0 bytes=${HALF}-`);
});

test('停了马上又开始：旧进程晚到的退出不把新的这件记掉', async (t) => {
  const w = await world(t);
  w.server.rule('/0/0', (n) => ({ send: n === 1 ? HALF : 1000, hold: true }));
  const models = w.service();
  await models.start('thing');
  await w.partAt(0, HALF);
  const stopping = models.stop('thing'), starting = models.start('thing');
  await Promise.all([stopping, starting]);
  await w.children[0].exited;
  while (w.server.held.length < 2) await sleep(5);
  assert.equal((await models.status('thing')).state, 'loading');
  w.server.held[1].finish();
  assert.equal((await settled(models)).state, 'ready');
});

test('叫开始还在看磁盘，停就来了：后来的算数，不起进程', async (t) => {
  const w = await world(t);
  const models = w.service();
  const starting = models.start('thing'), stopping = models.stop('thing');
  await Promise.all([starting, stopping]);
  assert.deepEqual([w.children.length, (await models.status('thing')).state], [0, 'absent']);
});

test('交上来一份、正停掉重起时叫停：不再起来', async (t) => {
  const w = await world(t, { sizes: [SIZE, 3000] });
  held(w);
  const dying = gate();
  let killed = false;
  const host = { spawn: async (...args) => {
    const child = await w.host.spawn(...args);
    return { ...child, exited: child.exited.then(async (ending) => { await dying.passed; return ending; }), kill: (signal) => { killed = true; child.kill(signal); } };
  } };
  const models = w.service({ host });
  await models.start('thing');
  await w.partAt(0, HALF);
  const handing = hand(models, w.bodies[0]);
  await waitFor(() => killed, '交上来以后停掉旧的'); // 这时卡在等旧进程退
  const stopping = models.stop('thing');
  dying.open();
  await stopping;
  assert.equal((await handing).state, 'absent');
  assert.equal(w.children.length, 1);
});

test('模块停了、插件换版：进程跟着退，半截留着；新的一版接着下，不自己开始', async (t) => {
  const w = await world(t);
  held(w);
  const old = w.service();
  await old.start('thing');
  await w.partAt(0, HALF);
  await old.close();
  assert.equal((await w.children[0].exited).signal, 'SIGKILL');
  assert.deepEqual(await w.left(), [`半截0:${HALF}`]);
  await assert.rejects(old.start('thing'), { code: 'unavailable' });
  const next = w.service();
  assert.deepEqual([(await next.status('thing')).state, w.children.length], ['absent', 1]);
  assert.equal((await download(next)).state, 'ready');
  assert.equal(w.server.seen.at(-1), `/0/0 bytes=${HALF}-`);
});

for (const [name, leave] of [['叫停', (models) => models.stop('thing')], ['模块停了', (models) => models.close()]]) {
  test(`进程还没起来就${name}：当场回来，起来以后收掉`, async (t) => {
    const w = await world(t), arrive = gate();
    const host = { spawn: async (...args) => { await arrive.passed; return w.host.spawn(...args); } };
    const models = w.service({ host });
    await models.start('thing');
    await leave(models);
    assert.equal(w.children.length, 0);
    arrive.open();
    await waitFor(() => w.children.length === 1, '进程起来');
    assert.equal((await w.children[0].exited).signal, 'SIGKILL');
    assert.deepEqual([(await models.status('thing')).state, w.server.seen.length], ['absent', 0]);
  });
}

test('进程一直起不来：到时限记没成；过后才起来的收掉', async (t) => {
  const w = await world(t), arrive = gate();
  const host = { spawn: async (...args) => { await arrive.passed; return w.host.spawn(...args); } };
  const models = w.service({ host, startMs: 20 });
  await models.start('thing');
  const failed = await settled(models);
  assert.deepEqual([failed.state, failed.why.code], ['failed', 'died']);
  arrive.open();
  await waitFor(() => w.children.length === 1, '进程起来');
  assert.equal((await w.children[0].exited).signal, 'SIGKILL');
  assert.equal(w.server.seen.length, 0);
});

test('起不了进程、宿主停了（exited 抛错）：记没成', async (t) => {
  const w = await world(t);
  const refuse = w.service({ host: { spawn: async () => { throw new Error('不行'); } } });
  await refuse.start('thing');
  assert.equal((await settled(refuse)).why.code, 'died');
  held(w);
  const host = { spawn: async (...args) => {
    const child = await w.host.spawn(...args);
    return { ...child, exited: child.exited.then(() => Promise.reject(Object.assign(new Error('停了'), { code: 'interrupted' }))) };
  } };
  const cut = w.service({ host });
  await cut.start('thing');
  await w.partAt(0, HALF);
  w.children.at(-1).kill('SIGKILL');
  assert.equal((await settled(cut)).why.code, 'died');
});

// ---- 自己挑一个文件交上来 ----

const hand = async (models, data, { upload = 'u1', chunk = 70_000 } = {}) => {
  let answer;
  for (let at = 0; at < data.length; at += chunk) {
    answer = await models.piece('thing', { upload, at, done: at + chunk >= data.length }, data.subarray(at, at + chunk));
  }
  return answer;
};

test('自己挑的文件：分片交上来，对得上就收下；几份里认得出是哪一份', async (t) => {
  const w = await world(t, { sizes: [SIZE, 3000] });
  const models = w.service(), page = heard(models);
  const second = await hand(models, w.bodies[1]);
  assert.deepEqual([second.accepted, second.state, second.got], ['file-1.bin', 'absent', 3000]);
  const first = await hand(models, w.bodies[0], { upload: 'u2' });
  assert.deepEqual([first.accepted, first.state], ['file-0.bin', 'ready']);
  assert.ok(await w.right(0));
  assert.deepEqual(await w.left(), [`成品0:${SIZE}`, '成品1:3000']);
  assert.deepEqual(await models.paths('thing'), { f0: join(w.dir, w.files[0].sha256), f1: join(w.dir, w.files[1].sha256) });
  await flushed(models);
  assert.equal(page.states.at(-1).state, 'ready');
  assert.equal(w.children.length, 0);
});

test('不对的文件不收，什么都不留', async (t) => {
  const w = await world(t);
  const models = w.service();
  const wrong = Buffer.from(w.bodies[0]);
  wrong[5] ^= 1;
  for (const data of [wrong, w.bodies[0].subarray(0, HALF)]) {
    await assert.rejects(hand(models, data), { code: 'invalid' });
    assert.deepEqual(await w.left(), []);
  }
  await assert.rejects(hand(models, Buffer.alloc(SIZE + 1)), { code: 'too_large' });
  assert.deepEqual(await w.left(), []);
  assert.equal((await models.status('thing')).state, 'absent');
});

test('交文件的参数：编号不对、接不上前面的不收；同一片重交一遍不坏', async (t) => {
  const w = await world(t);
  const models = w.service(), data = w.bodies[0];
  for (const bad of [{ upload: '../x', at: 0 }, { upload: 'a', at: -1 }, { upload: 'a', at: NaN }, { upload: null, at: 0 }]) {
    await assert.rejects(models.piece('thing', bad, data), { code: 'invalid' });
  }
  await assert.rejects(models.piece('thing', { upload: 'a', at: 10 }, data.subarray(10)), { code: 'invalid' });
  await models.piece('thing', { upload: 'a', at: 0 }, data.subarray(0, HALF));
  await assert.rejects(models.piece('thing', { upload: 'a', at: HALF + 1 }, data.subarray(HALF + 1)), { code: 'invalid' });
  await models.piece('thing', { upload: 'a', at: 0 }, data.subarray(0, HALF));
  await Promise.all([
    models.piece('thing', { upload: 'a', at: HALF }, data.subarray(HALF, HALF + 500)),
    models.piece('thing', { upload: 'a', at: HALF }, data.subarray(HALF, HALF + 500)),
  ]);
  const done = await models.piece('thing', { upload: 'a', at: HALF + 500, done: true }, data.subarray(HALF + 500));
  assert.equal(done.state, 'ready');
});

test('正在下的时候交上来同一份（还没下到）：收下，停掉重起，跳过它接着下别的', async (t) => {
  const w = await world(t, { sizes: [SIZE, 3000] });
  held(w);
  const models = w.service();
  await models.start('thing');
  await w.partAt(0, HALF);
  const answer = await hand(models, w.bodies[0]);
  assert.equal(answer.accepted, 'file-0.bin');
  assert.equal((await settled(models)).state, 'ready');
  await w.exited();
  assert.equal(w.children.length, 2);
  assert.equal((await w.children[0].exited).signal, 'SIGKILL');
  assert.deepEqual(w.server.seen, ['/0/0 无', '/0/1 无']);
  assert.deepEqual(await w.left(), [`成品0:${SIZE}`, '成品1:3000']);
});

test('那一份先下完了、人才交完：照样收下，不坏', async (t) => {
  const w = await world(t, { sizes: [SIZE, 3000] });
  w.server.rule('/0/1', () => ({ send: 1000, hold: true }));
  const models = w.service();
  await models.start('thing');
  await w.partAt(1, 1000); // 第一份已经成了，在下第二份
  assert.equal((await hand(models, w.bodies[0])).accepted, 'file-0.bin');
  while (w.server.held.length < 2) await sleep(5);
  w.server.held[1].finish();
  assert.equal((await settled(models)).state, 'ready');
  assert.ok(await w.right(0));
});

test('交到一半丢下的临时文件：过一天清掉，下载进程不把它当半截', async (t) => {
  const w = await world(t);
  const models = w.service(), data = w.bodies[0];
  await models.piece('thing', { upload: 'old', at: 0 }, data.subarray(0, HALF));
  await models.piece('thing', { upload: 'fresh', at: 0 }, data.subarray(0, HALF));
  await utimes(join(w.dir, 'upload-thing-old'), new Date(0), new Date(0));
  await models.piece('thing', { upload: 'new', at: 0 }, data.subarray(0, 100));
  assert.deepEqual((await readdir(w.dir)).sort(), ['upload-thing-fresh', 'upload-thing-new']);
  assert.equal((await download(models)).state, 'ready');
  await w.exited();
  assert.deepEqual(w.server.seen, ['/0/0 无']);
  assert.ok((await readdir(w.dir)).includes('upload-thing-fresh'));
});

test('成品被换了一个字节：看长短还算下好了；核内容（用的一方载入出错时叫）删掉，重下', async (t) => {
  const w = await world(t, { sizes: [SIZE, 3000] });
  const models = w.service();
  await download(models);
  await w.exited();
  const path = join(w.dir, w.files[0].sha256), bad = Buffer.from(w.bodies[0]);
  bad[9] ^= 1;
  await writeFile(path, bad);
  assert.equal((await models.status('thing')).state, 'ready');
  const after = await models.verify('thing');
  assert.deepEqual([after.state, after.got], ['absent', 3000]);
  assert.equal(await models.paths('thing'), null);
  w.server.seen.length = 0;
  assert.equal((await download(models)).state, 'ready');
  assert.deepEqual(w.server.seen, ['/0/0 无']);
  assert.ok(await w.right(0));
});

test('别的几份缺着、这一份同长却不对：下载进程核得出来，重下它', async (t) => {
  const w = await world(t, { sizes: [SIZE, 3000] });
  await mkdir(w.dir, { recursive: true });
  const bad = Buffer.from(w.bodies[0]);
  bad[9] ^= 1;
  await writeFile(join(w.dir, w.files[0].sha256), bad);
  assert.equal((await download(w.service())).state, 'ready');
  await w.exited();
  assert.ok(await w.right(0));
});

// ---- 路由和事件流 ----

/** 一套缓冲层加一个服务处理函数：白板这种格式当作用得着 thing。 */
async function served(t, w, modelsOf = { board: ['thing'] }) {
  const workspace = await tempDir(), state = join(w.root, 'plugin-state');
  await writeFile(join(workspace, 'a.board.json'), await readFile(new URL('../plugin/fixtures/sample.board.json', import.meta.url)));
  const env = await startEnv({ lib: await loadLib(), workspace, state, open: false });
  t.after(() => env.buffer.close());
  const models = w.service();
  const handler = filesHandler(env.buffer, env.comments, state, { models, modelsOf });
  const ask = async (method, path, body) => {
    const response = await request(handler, method, path, body);
    return { status: response.status, body: await response.json() };
  };
  const events = async (id) => {
    const controller = new AbortController();
    const stream = readEvents(await request(handler, 'GET', `/files/${id}/events`, undefined, { signal: controller.signal }), controller);
    t.after(() => stream.close());
    return stream;
  };
  const opened = await ask('POST', '/open', { session: 's1', path: 'a.board.json' });
  return { handler, models, ask, events, id: opened.body.id };
}
const told = (stream) => stream.events.filter((event) => event.type === 'model').map((event) => event.model);

test('路由：看、开始、停、交文件；不认识的回 404，读不出回 503', async (t) => {
  const w = await world(t);
  held(w);
  const { ask, handler } = await served(t, w);
  assert.deepEqual((await ask('GET', '/models/thing')).body.state, 'absent');
  assert.equal((await ask('POST', '/models/thing/start')).body.state, 'loading');
  await w.partAt(0, HALF);
  assert.deepEqual([(await ask('POST', '/models/thing/stop')).body.state], ['absent']);
  const piece = async (query, data) => {
    const response = await handler(new Request(`http://service/models/thing/file?${query}`, { method: 'POST', body: data }), { signal: new AbortController().signal });
    return { status: response.status, body: await response.json() };
  };
  assert.deepEqual((await piece('upload=r1&at=0', w.bodies[0].subarray(0, HALF))).body, { at: HALF });
  const done = await piece(`upload=r1&at=${HALF}&done=1`, w.bodies[0].subarray(HALF));
  assert.deepEqual([done.status, done.body.accepted, done.body.state], [200, 'file-0.bin', 'ready']);
  assert.equal((await piece('upload=r2&at=x', Buffer.alloc(1))).status, 400);
  assert.equal((await ask('GET', '/models/nothing')).status, 404);
  assert.equal((await ask('GET', '/models/constructor')).status, 404);
  assert.equal((await ask('GET', '/models/thing/start')).status, 404);
  assert.equal((await ask('POST', '/models/thing/eat')).status, 404);
  assert.equal((await ask('GET', '/models/thing/a/b')).status, 404);
  const none = filesHandler({}, {}, w.root, { proposals: {}, focus: {}, kept: {} });
  assert.equal((await request(none, 'GET', '/models/thing')).status, 404);
  const notADir = join(w.root, 'file');
  await writeFile(notADir, 'x');
  const broken = filesHandler({}, {}, w.root, { proposals: {}, focus: {}, kept: {}, models: w.service({ dir: notADir }) });
  const response = await request(broken, 'GET', '/models/thing');
  assert.deepEqual([response.status, (await response.json()).error.code], [503, 'unavailable']);
});

test('页面关了照样下：叫开始的请求取消、事件流断了，都不影响', async (t) => {
  const w = await world(t);
  held(w);
  const { handler, models, events, id } = await served(t, w);
  const controller = new AbortController();
  await handler(new Request('http://service/models/thing/start', { method: 'POST' }), { signal: controller.signal });
  const stream = await events(id);
  await w.partAt(0, HALF);
  controller.abort();
  stream.close();
  await waitFor(() => stream.ended, '事件流断开');
  w.server.held[0].finish();
  assert.equal((await settled(models)).state, 'ready');
  const again = await events(id); // 再打开看得到
  await waitFor(() => told(again).length > 0, '状态');
  assert.deepEqual([told(again)[0].state, told(again)[0].got], ['ready', SIZE]);
});

test('事件流：用得着它的格式连上先发现在的，之后一变就发，不占序号', async (t) => {
  const w = await world(t);
  held(w);
  const { ask, events, id } = await served(t, w);
  const stream = await events(id);
  await waitFor(() => told(stream).length > 0, '头一条');
  assert.equal(told(stream)[0].state, 'absent');
  await ask('POST', '/models/thing/start');
  await w.partAt(0, HALF);
  await waitFor(() => told(stream).at(-1).got === HALF, '进度');
  w.server.held[0].finish();
  await waitFor(() => told(stream).at(-1).state === 'ready', '下好');
  for (const event of stream.events.filter((one) => one.type === 'model')) assert.deepEqual(Object.keys(event).sort(), ['model', 'type']);
});

test('用不着它的格式：事件流里一条都没有', async (t) => {
  const w = await world(t);
  const { events, id } = await served(t, w, { image: ['thing'] });
  const stream = await events(id);
  await waitFor(() => stream.pings > 0 || stream.events.length > 0, '连上');
  await sleep(50);
  await drained(w.service()); // 要是发了，得先读盘：等排在它后头的几次读办完
  assert.deepEqual(told(stream), []);
});

test('整个模块起来：不起进程；打开图片的事件流里带点选的状态；停模块不留进程', async () => {
  const root = await tempDir(), work = join(root, 'work'), state = join(root, 'state');
  await mkdir(work);
  await mkdir(state);
  const png = pngOf({ w: 8, h: 8, bits: 8, type: 6, samples: Array.from({ length: 256 }, () => 255) }, random(1));
  await writeFile(join(work, 'a.png'), png);
  const mock = mockCoda({ state, threads: { s1: workspaceOf(work) } });
  await main.activate(mock.coda, { livePort: 0, heartbeatMs: 60_000 });
  const files = mock.services.get('files'), controller = new AbortController();
  const opened = await (await request(files, 'POST', '/open', { session: 's1', path: 'a.png', format: 'image' })).json();
  const stream = readEvents(await request(files, 'GET', `/files/${opened.id}/events`, undefined, { signal: controller.signal }), controller);
  await waitFor(() => stream.events.some((event) => event.type === 'model'), '点选的状态');
  const { model } = stream.events.find((event) => event.type === 'model');
  assert.deepEqual([model.name, model.state, model.size], ['pick', 'absent', 59_502_504]);
  assert.equal((await (await request(files, 'GET', '/models/pick')).json()).state, 'absent');
  stream.close();
  assert.deepEqual(mock.spawned.filter((one) => String(one.args[0]).includes('models-fetch')), []);
  await main.buffer.close();
  // 停了模块，下载服务也收了：不再起。起进程先换成拒绝，没收掉的话这里也不会真去连外网。
  mock.coda.spawn = async () => { throw new Error('测试里不许起下载'); };
  await main.deactivate();
  assert.equal((await request(files, 'POST', '/models/pick/start')).status, 503);
});

test('写死的清单：几份、字节数、sha256、地址和许可都齐；我们的发布页排头一个', () => {
  const { pick } = CATALOG;
  assert.deepEqual(pick.files.map((file) => file.key), ['encoder', 'decoder', 'runtime']);
  for (const file of pick.files) {
    assert.match(file.sha256, /^[0-9a-f]{64}$/);
    assert.ok(Number.isSafeInteger(file.size) && file.size > 0);
    assert.ok(file.license);
    assert.equal(file.urls.length, file.key === 'runtime' ? 3 : 2);
    for (const url of file.urls) assert.match(url, /^https:\/\//);
  }
  for (const file of pick.files.slice(0, 2)) {
    assert.match(file.urls[0], /^https:\/\/github\.com\/coda-console\/coda-plugin-artifacts\/releases\/download\//);
    assert.match(file.urls[1], /\/resolve\/[0-9a-f]{40}\//);
  }
  assert.deepEqual(pick.files[2].urls.map((url) => new URL(url).host), ['fastly.jsdelivr.net', 'cdn.jsdelivr.net', 'unpkg.com']);
  assert.equal(new URL(pick.files[2].urls[0]).pathname, new URL(pick.files[2].urls[1]).pathname);
  for (const url of pick.files[2].urls) assert.match(url, /onnxruntime-web@\d+\.\d+\.\d+\//);
});

// ---- 诊断那一页 ----

test('诊断多一行「点选装没装」：装了记通过，没装、在下、没成只记一笔', async () => {
  const window = { coda: { platform: 'mac' }, isSecureContext: false, sessionStorage: { setItem() {}, removeItem() {} } };
  Object.assign(globalThis, {
    __codaArtifacts: { errors: [], workers: [], csp: [], shims: {}, sync: null, steps: [], boot: null },
    window, location: { href: 'coda-view://view/view/index.html' }, self: { origin: 'null' }, document: { baseURI: 'coda-view://view/view/index.html' },
  });
  const { pickCheck } = await import('../plugin/view/host/probes.mjs');
  const real = globalThis.fetch;
  const line = async (answer) => {
    const asked = [];
    globalThis.fetch = async (url) => { asked.push(String(url)); return answer(); };
    try {
      return { ...(await pickCheck()), asked };
    } finally {
      globalThis.fetch = real;
    }
  };
  const size = 59_502_504;
  const ready = await line(() => Response.json({ state: 'ready', got: size, size }));
  assert.deepEqual([ready.asked, ready.id, ready.label, ready.status, ready.detail], [['coda-view://service/files/models/pick'], 'pick', '点选装没装', 'pass', '装了（60 MB）']);
  assert.deepEqual(await line(() => Response.json({ state: 'absent', got: 0, size })).then((one) => [one.status, one.detail]), ['info', '没装。要下 60 MB']);
  assert.equal((await line(() => Response.json({ state: 'absent', got: 20e6, size }))).detail, '没装。要下 60 MB，手上已有 20 MB');
  assert.equal((await line(() => Response.json({ state: 'loading', got: 30e6, size }))).detail, '在下：30 MB，共 60 MB');
  assert.match((await line(() => Response.json({ state: 'failed', got: 0, size, why: { message: '服务器没给这个文件' } }))).detail, /^没下成：服务器没给这个文件/);
  const broken = await line(() => Response.json({ error: { code: 'unavailable', message: '一时读不出下载的文件' } }, { status: 503 }));
  assert.deepEqual([broken.status, /一时读不出/.test(broken.detail)], ['info', true]);
});

// ---- 跑模型的两个脚本 ----

test('lib/ort 的两个脚本：和要下的 wasm 是同一版，只引 Node 自带的模块，载得进来，带着许可', async () => {
  const dir = new URL('../plugin/lib/ort/', import.meta.url);
  const version = JSON.parse(await readFile(new URL('../build/ort/package.json', import.meta.url), 'utf8')).dependencies['onnxruntime-web'];
  for (const url of CATALOG.pick.files.find((file) => file.key === 'runtime').urls) assert.ok(url.includes(`/onnxruntime-web@${version}/`), url);
  const names = (await readdir(dir)).sort();
  assert.deepEqual(names, ['LICENSE', 'README.md', 'ort-wasm-simd-threaded.mjs', 'ort.mjs']);
  assert.ok((await readFile(new URL('ort.mjs', dir), 'utf8')).split('\n')[0].includes(`onnxruntime-web ${version}`));
  for (const name of names.filter((one) => one.endsWith('.mjs'))) {
    const code = await readFile(new URL(name, dir), 'utf8');
    for (const [, specifier] of code.matchAll(/(?:\bfrom ?|\brequire\(|\bimport\()["']([^"']+)["']/g)) assert.ok(isBuiltin(specifier), `${name} 引了 ${specifier}`);
  }
  const ort = await import(new URL('ort.mjs', dir));
  assert.equal(typeof ort.InferenceSession.create, 'function');
  assert.match(await readFile(new URL('LICENSE', dir), 'utf8'), /MIT License[\s\S]*Microsoft/);
});
