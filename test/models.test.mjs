// 下载进程（plugin/lib/models-fetch.mjs）的先后、半截怎么留、哪几种错误、几个地址怎么换：一行一条。全连本机假服务器。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmod, rm, writeFile } from 'node:fs/promises';
import { createServer, request as ask } from 'node:http';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { deadUrl, download, NO_PROXY_ENV, settled, sleep, TUNE, world } from './support/models-world.mjs';

const CHILD = fileURLToPath(new URL('../plugin/lib/models-fetch.mjs', import.meta.url));
const SIZE = 200_000, HALF = 100_000;
/** 上回留下的半截：写它的进程早没了（系统给不出这么大的进程号）。 */
const part = (w, index = 0) => join(w.dir, `${w.files[index].sha256}.999999999-a.part`);
const flipped = (body, at = 100) => { const copy = Buffer.from(body); copy[at] ^= 1; return copy; };
const whole = (index = 0) => [`成品${index}:${SIZE}`];
const failedWith = (state, code) => {
  assert.equal(state.state, 'failed', JSON.stringify(state));
  assert.equal(state.why.code, code, JSON.stringify(state.why));
  assert.ok(state.why.message);
};
const ready = (state) => assert.equal(state.state, 'ready', JSON.stringify(state));
/** 起一回服务、下一回、等进程退干净。 */
const run = async (w, options) => {
  const state = await download(w.service(options));
  await w.exited();
  return state;
};

test('从头下完：几份依次下，各问一次', async (t) => {
  const w = await world(t, { sizes: [SIZE, 1000, 3000] });
  ready(await run(w));
  for (const index of [0, 1, 2]) assert.ok(await w.right(index));
  assert.deepEqual(w.server.seen, ['/0/0 无', '/0/1 无', '/0/2 无']);
  assert.deepEqual(await w.left(), [`成品0:${SIZE}`, '成品1:1000', '成品2:3000']);
});

test('成品已经在：不起进程、不请求', async (t) => {
  const w = await world(t);
  await writeFile(join(w.dir, w.files[0].sha256), w.bodies[0]);
  ready(await run(w));
  assert.equal(w.children.length, 0);
  assert.deepEqual(w.server.seen, []);
});

for (const [name, at] of [['一个字节没收到就断', 0], ['中间断', HALF], ['差最后一个字节断', SIZE - 1]]) {
  test(`${name}：同一回里接上`, async (t) => {
    const w = await world(t);
    w.server.rule('/0/0', (n) => (n === 1 ? { send: at, hold: true } : {}));
    const models = w.service();
    await models.start('thing');
    await w.cut(at);
    ready(await settled(models));
    await w.exited();
    assert.ok(await w.right());
    assert.deepEqual(w.server.seen, ['/0/0 无', `/0/0 ${at ? `bytes=${at}-` : '无'}`]);
    assert.deepEqual(await w.left(), whole());
  });
}

test('一直断、手上不变多：连着几回就放弃，报 net', async (t) => {
  const w = await world(t);
  w.server.rule('/0/0', () => ({ send: 0 }));
  failedWith(await run(w), 'net');
  assert.equal(w.server.seen.length, TUNE.tries);
});

test('一直断、每回都变多：接到完（超过放弃的回数也不放弃）', async (t) => {
  const w = await world(t);
  w.server.rule('/0/0', (n) => (n <= 4 ? { send: 40_000, hold: true } : {}));
  const models = w.service();
  await models.start('thing');
  const done = settled(models);
  for (let count = 1; count <= 4; count += 1) await w.cut(40_000 * count, { count });
  ready(await done);
  await w.exited();
  assert.ok(await w.right());
  assert.deepEqual(w.server.seen, ['/0/0 无', ...[1, 2, 3, 4].map((n) => `/0/0 bytes=${40_000 * n}-`)]);
});

test('半路放弃后半截留着，下回接着下', async (t) => {
  const w = await world(t);
  w.server.rule('/0/0', (n) => (n === 1 ? { send: HALF, hold: true } : { status: 503 }));
  const models = w.service();
  await models.start('thing');
  await w.cut(HALF);
  failedWith(await settled(models), 'net');
  await w.exited();
  assert.deepEqual(await w.left(), [`半截0:${HALF}`]);
  assert.equal((await models.status('thing')).got, HALF);
  w.server.rule('/0/0', () => ({}));
  w.server.seen.length = 0;
  ready(await download(models));
  assert.deepEqual(w.server.seen, [`/0/0 bytes=${HALF}-`]);
});

test('收全了没改名：不请求，核完改名', async (t) => {
  const w = await world(t);
  await writeFile(part(w), w.bodies[0]);
  ready(await run(w));
  assert.ok(await w.right());
  assert.deepEqual(w.server.seen, []);
});

test('半截比应有的长：扔掉从头', async (t) => {
  const w = await world(t);
  await writeFile(part(w), Buffer.alloc(SIZE + 1));
  ready(await run(w));
  assert.deepEqual(w.server.seen, ['/0/0 无']);
  assert.deepEqual(await w.left(), whole());
});

test('服务器不认接着下（回 200 整份）：从头写', async (t) => {
  const w = await world(t);
  await writeFile(part(w), w.bodies[0].subarray(0, HALF));
  w.server.rule('/0/0', () => ({ noRange: true }));
  ready(await run(w));
  assert.ok(await w.right());
  assert.deepEqual(w.server.seen, [`/0/0 bytes=${HALF}-`]);
});

test('回 200 又不报长度：照样从头写', async (t) => {
  const w = await world(t);
  await writeFile(part(w), w.bodies[0].subarray(0, HALF));
  w.server.rule('/0/0', () => ({ noRange: true, chunked: true }));
  ready(await run(w));
  assert.ok(await w.right());
});

test('服务器答 416：扔掉半截从头', async (t) => {
  const w = await world(t);
  await writeFile(part(w), w.bodies[0].subarray(0, HALF));
  w.server.rule('/0/0', (n) => (n === 1 ? { status: 416 } : {}));
  ready(await run(w));
  assert.deepEqual(w.server.seen, [`/0/0 bytes=${HALF}-`, '/0/0 无']);
});

test('206 的起点不对：扔掉从头', async (t) => {
  const w = await world(t);
  await writeFile(part(w), w.bodies[0].subarray(0, HALF));
  w.server.rule('/0/0', () => ({ badRange: true }));
  ready(await run(w));
  assert.ok(await w.right());
  assert.deepEqual(w.server.seen, [`/0/0 bytes=${HALF}-`, '/0/0 无']);
});

test('跳转到另一个端口，Range 还带着', async (t) => {
  const w = await world(t), elsewhere = await world(t);
  elsewhere.server.serve('/x', w.bodies[0]);
  await writeFile(part(w), w.bodies[0].subarray(0, HALF));
  w.server.rule('/0/0', () => ({ redirect: elsewhere.server.url('/x') }));
  ready(await run(w));
  assert.deepEqual(w.server.seen, [`/0/0 bytes=${HALF}-`]);
  assert.deepEqual(elsewhere.server.seen, [`/x bytes=${HALF}-`]);
});

test('内容不对（从头下的）：什么都不留，报 bad', async (t) => {
  const w = await world(t);
  w.server.rule('/0/0', () => ({ data: flipped(w.bodies[0]) }));
  failedWith(await run(w), 'bad');
  assert.deepEqual(await w.left(), []);
  assert.equal(w.server.seen.length, 1);
});

test('内容不对（坏在上回的半截里）：再从头要一次', async (t) => {
  const w = await world(t);
  await writeFile(part(w), flipped(w.bodies[0].subarray(0, HALF)));
  ready(await run(w));
  assert.ok(await w.right());
  assert.deepEqual(w.server.seen, [`/0/0 bytes=${HALF}-`, '/0/0 无']);
});

test('回来的比应有的长：什么都不留，报 bad', async (t) => {
  const w = await world(t);
  const long = Buffer.concat([w.bodies[0], Buffer.alloc(9)]);
  w.server.rule('/0/0', () => ({ data: long }));
  failedWith(await run(w), 'bad'); // 报的长度就不对
  assert.deepEqual(await w.left(), []);
  w.server.rule('/0/0', () => ({ data: long, chunked: true }));
  failedWith(await run(w), 'bad'); // 不报长度，收着收着超了
  assert.deepEqual(await w.left(), []);
});

test('超了应有的长度当场掐，不等它发完', async (t) => {
  const w = await world(t);
  const long = Buffer.concat([w.bodies[0], Buffer.alloc(9)]);
  // 发过头以后一直挂着不收尾：等它发完才判的话，这一条等不到结果。
  w.server.rule('/0/0', () => ({ data: long, chunked: true, send: long.length, hold: true }));
  failedWith(await run(w), 'bad');
  assert.deepEqual(await w.left(), []);
});

test('没成以后又叫开始：上回的原因清掉，下好的文件后来没了是「没有」不是「没成」', async (t) => {
  const w = await world(t);
  w.server.rule('/0/0', (n) => (n === 1 ? { status: 404 } : {}));
  const models = w.service();
  failedWith(await download(models), 'http');
  ready(await download(models));
  await w.exited();
  await rm(join(w.dir, w.files[0].sha256));
  const state = await models.status('thing');
  assert.equal(state.state, 'absent', JSON.stringify(state));
  assert.equal(state.why, undefined);
});

test('404：不重试，报 http', async (t) => {
  const w = await world(t);
  w.server.rule('/0/0', () => ({ status: 404 }));
  failedWith(await run(w), 'http');
  assert.equal(w.server.seen.length, 1);
});

test('429、5xx 当断了：重试', async (t) => {
  const w = await world(t);
  w.server.rule('/0/0', (n) => (n === 1 ? { status: 429 } : n === 2 ? { status: 502 } : {}));
  ready(await run(w));
  assert.equal(w.server.seen.length, 3);
});

test('没动静：掐掉重连接上', async (t) => {
  const w = await world(t);
  w.server.rule('/0/0', (n) => (n === 1 ? { send: HALF, hold: true } : {}));
  // 只有这一条给短的时限；机器忙时多掐一两回也照样接得上。
  ready(await run(w, { tune: { ...TUNE, idle: 1500, tries: 20 } }));
  assert.ok(await w.right());
  assert.ok(w.server.seen.length >= 2);
});

test('连不上服务器：报 net', async (t) => {
  const w = await world(t);
  w.files[0].urls = [await deadUrl()];
  failedWith(await run(w), 'net');
});

test('下载进程被 SIGKILL：报 died，半截留着，下回接上', async (t) => {
  const w = await world(t);
  w.server.rule('/0/0', (n) => (n === 1 ? { send: HALF, hold: true } : {}));
  const models = w.service();
  await models.start('thing');
  await w.partAt(0, HALF);
  const done = settled(models);
  w.children[0].kill('SIGKILL');
  failedWith(await done, 'died');
  assert.deepEqual(await w.left(), [`半截0:${HALF}`]);
  ready(await download(models));
  assert.equal(w.server.seen.at(-1), `/0/0 bytes=${HALF}-`);
});

test('模块（父进程）被 SIGKILL：下载进程跟着走', async (t) => {
  const w = await world(t);
  w.server.rule('/0/0', () => ({ send: HALF, hold: true }));
  const config = JSON.stringify({ dir: w.dir, files: w.files.map(({ sha256, size, urls }) => ({ sha256, size, urls })), ...TUNE });
  const script = `const {spawn}=require('node:child_process');const c=spawn(process.execPath,${JSON.stringify([CHILD, config])},{stdio:['pipe','ignore','ignore']});process.stdout.write(c.pid+'\\n');setInterval(()=>{},1000)`;
  const parent = spawn(process.execPath, ['-e', script], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, ...NO_PROXY_ENV } });
  t.after(() => parent.kill('SIGKILL'));
  const pid = await new Promise((done) => parent.stdout.once('data', (data) => done(Number(String(data)))));
  await w.partAt(0, HALF);
  parent.kill('SIGKILL');
  const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  t.after(() => { if (alive()) process.kill(pid, 'SIGKILL'); });
  while (alive()) await sleep(10); // 一直活着就由整条的时限判红
  assert.deepEqual(await w.left(), [`半截0:${HALF}`]);
});

test('目录不能写：报 disk', { skip: process.getuid?.() === 0 && '以 root 跑时权限拦不住' }, async (t) => {
  const w = await world(t);
  await chmod(w.dir, 0o500);
  try {
    failedWith(await run(w), 'disk');
  } finally {
    await chmod(w.dir, 0o700);
  }
});

test('磁盘满：报 disk，写到哪算哪的半截留着；腾出地方后接上', async (t) => {
  const w = await world(t);
  // 让下载进程写到一半时真的收到 ENOSPC：不挂盘，在它里面换掉写文件的那一下。
  const full = `data:text/javascript,import fs from 'node:fs/promises';import {syncBuiltinESMExports} from 'node:module';const open=fs.open;fs.open=async(...a)=>{const f=await open(...a);const write=f.writeFile.bind(f);let n=0;f.writeFile=async(c)=>{if(n+c.length>${HALF}){await write(c.subarray(0,${HALF}-n));throw Object.assign(new Error('full'),{code:'ENOSPC'})}n+=c.length;return write(c)};return f};syncBuiltinESMExports();`;
  const host = { spawn: (command, args, options) => w.host.spawn(command, ['--import', full, ...args], options) };
  failedWith(await run(w, { host }), 'disk');
  assert.deepEqual(await w.left(), [`半截0:${HALF}`]);
  assert.equal(w.server.seen.length, 1);
  ready(await run(w));
  assert.equal(w.server.seen.at(-1), `/0/0 bytes=${HALF}-`);
  assert.ok(await w.right());
});

for (const first of ['后来的那个', '先来的那个']) {
  test(`两个模块进程同时下同一样，${first}先完`, async (t) => {
    const w = await world(t);
    w.server.rule('/0/0', (n) => (n === 1 ? { send: 80_000, hold: true } : n === 2 ? { send: 40_000, hold: true } : {}));
    const one = w.service(), two = w.service();
    await one.start('thing');
    await w.partAt(0, 80_000);
    const a = settled(one);
    await two.start('thing'); // 第二个把第一个的半截复制一份，自己接着要；第一个照写它的
    await w.partAt(0, 120_000);
    while (w.server.held.length < 2) await sleep(5);
    assert.deepEqual(w.server.seen, ['/0/0 无', '/0/0 bytes=80000-']);
    const b = settled(two), [early, late] = w.server.held;
    for (const [held, state] of first === '后来的那个' ? [[late, b], [early, a]] : [[early, a], [late, b]]) {
      held.finish();
      ready(await state);
    }
    await w.exited();
    assert.equal(w.server.seen.length, 2); // 谁都没有从头再要
    assert.ok(await w.right());
    assert.deepEqual(await w.left(), whole());
  });
}

test('两个模块进程同时下、都停在半路：各自报过的进度都还在，下回从最长的接，没人写了的收掉', async (t) => {
  const w = await world(t);
  w.server.rule('/0/0', (n) => ({ send: [80_000, 0, 10_000][n - 1], hold: true }));
  const one = w.service(), two = w.service(), next = w.service();
  await one.start('thing');
  await w.partAt(0, 80_000);
  await two.start('thing');
  while (w.server.held.length < 2) await sleep(5); // 第二个复制好了，自己接着要
  w.server.held[0].response.write(w.bodies[0].subarray(80_000, 160_000)); // 第一个还在写它自己那份
  while ((await one.status('thing')).got < 160_000) await sleep(5);
  await Promise.all([one.stop('thing'), two.stop('thing')]);
  assert.deepEqual(await w.left(), ['半截0:160000', '半截0:80000']);
  assert.equal((await next.start('thing')).state, 'loading');
  await w.partAt(0, 170_000);
  assert.deepEqual(await w.left(), ['半截0:170000']);
  w.server.held[2].finish();
  ready(await settled(next));
  assert.ok(await w.right());
  assert.deepEqual(w.server.seen, ['/0/0 无', '/0/0 bytes=80000-', '/0/0 bytes=160000-']);
});

// ---- 一份文件有几个地址 ----

test('头一个连不上：换下一个', async (t) => {
  const w = await world(t, { mirrors: 2 });
  w.files[0].urls[0] = await deadUrl();
  ready(await run(w));
  assert.deepEqual(w.server.seen, ['/1/0 无']);
});

for (const status of [404, 403, 503, 301]) {
  test(`头一个答 ${status}：换下一个`, async (t) => {
    const w = await world(t, { mirrors: 2 });
    w.server.rule('/0/0', () => ({ status }));
    ready(await run(w));
    assert.deepEqual(w.server.seen, ['/0/0 无', '/1/0 无']);
  });
}

test('换了地址照样从断处接', async (t) => {
  const w = await world(t, { mirrors: 2 });
  w.server.rule('/0/0', (n) => (n === 1 ? { send: HALF, hold: true } : { status: 503 }));
  const models = w.service();
  await models.start('thing');
  await w.cut(HALF);
  ready(await settled(models));
  await w.exited();
  assert.ok(await w.right());
  assert.deepEqual(w.server.seen, ['/0/0 无', `/0/0 bytes=${HALF}-`, `/1/0 bytes=${HALF}-`]);
});

test('换过去的那个不认接着下（公开镜像就是这样）：从头写，照样下成', async (t) => {
  const w = await world(t, { mirrors: 2 });
  await writeFile(part(w), w.bodies[0].subarray(0, HALF));
  w.server.rule('/0/0', () => ({ status: 404 }));
  w.server.rule('/1/0', (n) => (n === 1 ? { noRange: true, send: 40_000 } : { noRange: true }));
  ready(await run(w));
  assert.ok(await w.right());
});

test('两个都不认接着下、一直断在半路、再没有变多：放弃，不会没完', async (t) => {
  const w = await world(t, { mirrors: 2 });
  for (const path of ['/0/0', '/1/0']) w.server.rule(path, (n) => ({ noRange: true, send: n % 2 ? HALF : 40_000 }));
  failedWith(await run(w), 'net');
  assert.ok(w.server.seen.length < 20, w.server.seen.join());
});

test('两个都答 404：报 http，各问一次', async (t) => {
  const w = await world(t, { mirrors: 2 });
  for (const path of ['/0/0', '/1/0']) w.server.rule(path, () => ({ status: 404 }));
  failedWith(await run(w), 'http');
  assert.deepEqual(w.server.seen, ['/0/0 无', '/1/0 无']);
});

test('一个 404、另一个连不上：报 net（过一会儿再试可能就好）', async (t) => {
  const w = await world(t, { mirrors: 2 });
  w.server.rule('/0/0', () => ({ status: 404 }));
  w.files[0].urls[1] = await deadUrl();
  failedWith(await run(w), 'net');
  assert.equal(w.server.seen.length, 1);
});

test('头一个回 200、长度不对（登录页之类）：手上的半截留着，换下一个接', async (t) => {
  const w = await world(t, { mirrors: 2 });
  await writeFile(part(w), w.bodies[0].subarray(0, HALF));
  w.server.rule('/0/0', () => ({ noRange: true, data: Buffer.from('<html>请先登录</html>') }));
  ready(await run(w));
  assert.deepEqual(w.server.seen, [`/0/0 bytes=${HALF}-`, `/1/0 bytes=${HALF}-`]);
});

test('头一个给的内容不对（长短一样）：换下一个', async (t) => {
  const w = await world(t, { mirrors: 2 });
  w.server.rule('/0/0', () => ({ data: flipped(w.bodies[0]) }));
  ready(await run(w));
  assert.ok(await w.right());
  assert.deepEqual(w.server.seen, ['/0/0 无', '/1/0 无']);
});

test('头一个给了半份坏的，换到第二个接上以后对不上：不怪第二个，从头再问它', async (t) => {
  const w = await world(t, { mirrors: 2 });
  w.server.rule('/0/0', (n) => (n === 1 ? { data: flipped(w.bodies[0]), send: HALF, hold: true } : { status: 404 }));
  const models = w.service();
  await models.start('thing');
  await w.cut(HALF);
  ready(await settled(models));
  await w.exited();
  assert.ok(await w.right());
  assert.deepEqual(w.server.seen, ['/0/0 无', `/0/0 bytes=${HALF}-`, `/1/0 bytes=${HALF}-`, '/1/0 无']);
});

// ---- 代理 ----

/** 本机假代理：记下收到的请求，照样转给目标。 */
async function proxy(t) {
  const hits = [];
  const server = createServer((request, response) => {
    hits.push(request.url);
    ask(request.url, { headers: request.headers }, (up) => {
      response.writeHead(up.statusCode, up.headers);
      up.pipe(response);
    }).end();
  });
  server.on('connect', (request, socket, head) => {
    hits.push(request.url);
    const [host, port] = request.url.split(':');
    import('node:net').then(({ connect }) => {
      const up = connect(Number(port), host, () => {
        socket.write('HTTP/1.1 200 OK\r\n\r\n');
        up.write(head);
        up.pipe(socket);
        socket.pipe(up);
      });
      up.on('error', () => socket.destroy());
      socket.on('error', () => up.destroy());
    });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return { hits, address: `127.0.0.1:${server.address().port}` };
}

for (const [name, env] of [['HTTP_PROXY 带 http://', (address) => ({ HTTP_PROXY: `http://${address}` })], ['只有小写、不带协议头', (address) => ({ http_proxy: address })]]) {
  test(`照环境变量走代理：${name}`, async (t) => {
    const w = await world(t), through = await proxy(t);
    ready(await run(w, { env: { ...NO_PROXY_ENV, ...env(through.address) } }));
    assert.ok(through.hits.length > 0, '代理没收到');
    assert.ok(await w.right());
  });
}

test('代理变量写得认不得：直接连', async (t) => {
  const w = await world(t);
  ready(await run(w, { env: { ...NO_PROXY_ENV, HTTP_PROXY: '::::' } }));
  assert.ok(await w.right());
});
