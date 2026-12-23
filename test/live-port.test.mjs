// 转发口（lib/live/）：点头、取值推送、断开、重启后还认得，以及挡住别的网页的那几条。
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import test from 'node:test';
import { createLivePort } from '../plugin/lib/live/port.mjs';
import { ask, freePort, listen, targetOf, upstream } from './support/live.mjs';
import { tempDir, waitFor } from './support/mock-coda.mjs';

const FILE = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const OTHER = 'bbbbbbbbbbbbbbbbbbbbbbbb';

/** 起一个转发口（随机端口）和它用的状态目录。 */
async function start(t, { state, handle, port = 0 } = {}) {
  const stateDir = state ?? await tempDir('coda-artifacts-live-');
  const changes = [];
  const live = createLivePort({ stateDir, port, known: async (id) => id === FILE || id === OTHER, changed: (id) => changes.push(id) });
  t.after(() => live.close());
  await live.ensure();
  const own = () => Number(new URL(live.link(FILE)).port);
  const game = await upstream(handle);
  t.after(() => game.close());
  return { live, stateDir, game, changes, port: own() };
}

const openPath = (file, port, more = '') => `/__tune/open?file=${file}&port=${port}${more}`;

test('没点过头的链接停在一页话上，不往上游发任何请求；点了头那一页自己接着打开', async (t) => {
  const { live, game, port } = await start(t);
  const waiting = await ask(port, openPath(FILE, game.port, '&to=/play.html'));
  assert.equal(waiting.status, 200);
  assert.match(waiting.body, /点「允许」/);
  assert.match(waiting.body, new RegExp(`url=/__tune/open\\?file=${FILE}&amp;port=${game.port}&amp;wait=1&amp;to=%2Fplay\\.html"`));
  assert.deepEqual(live.state(FILE).pending, [game.port]);
  assert.equal((await ask(port, '/')).status, 503);
  assert.equal(game.requests.length, 0);

  await live.allow(FILE, game.port);
  assert.deepEqual(live.state(FILE), { listening: true, problem: null, current: game.port, elsewhere: false, pending: [], allowed: [game.port], pages: 0 });
  const again = await ask(port, openPath(FILE, game.port, '&wait=1&to=%2Fplay.html'));
  assert.equal(again.status, 302);
  assert.equal(again.headers.location, '/play.html');
  assert.equal((await ask(port, '/play.html')).body, '<p>游戏</p>');
});

test('不再接：忘掉点过的头、断开；停着的那一页不会把自己重新记成在等', async (t) => {
  const { live, game, port } = await start(t);
  await ask(port, openPath(FILE, game.port));
  await live.deny(FILE, game.port);
  const after = await ask(port, openPath(FILE, game.port, '&wait=1'));
  assert.doesNotMatch(after.body, /http-equiv="refresh"/);
  assert.deepEqual(live.state(FILE).pending, []);
  // 人重新点链接，才又记一次。
  await ask(port, openPath(FILE, game.port));
  assert.deepEqual(live.state(FILE).pending, [game.port]);
  await live.allow(FILE, game.port);
  await live.deny(FILE, game.port);
  assert.equal(live.state(FILE).current, null);
  assert.equal((await ask(port, '/')).status, 503);
  assert.match((await ask(port, openPath(FILE, game.port))).body, /点「允许」/);
});

test('按（文件, 端口）记：换端口要再点一次；另一份文件点了头就换过去，旧页面收到 gone、拿不到别人的值', async (t) => {
  const { live, game, port } = await start(t);
  const second = await upstream();
  t.after(() => second.close());
  await live.allow(FILE, game.port);
  assert.match((await ask(port, openPath(FILE, second.port))).body, /点「允许」/);
  assert.equal(live.state(FILE).current, game.port);

  live.set(FILE, { gravity: 1 });
  live.set(OTHER, { speed: 2 });
  const target = await targetOf(port);
  assert.equal(target, `${FILE}:${game.port}`);
  const old = listen(port, target);
  await old.until((values) => values?.gravity === 1, '旧页面拿到值');
  assert.equal(live.state(FILE).pages, 1);

  await live.allow(OTHER, second.port);
  await waitFor(() => old.ended, '旧页面断开');
  assert.equal(old.events.at(-1).event, 'gone');
  assert.equal(live.state(FILE).elsewhere, true);
  assert.equal(live.state(FILE).pages, 0);
  const stale = listen(port, target);
  await waitFor(() => stale.ended, '旧页面重连被拒');
  assert.deepEqual(stale.events.map((one) => one.event), ['gone']);
  // 点过头的链接直接换回来。
  assert.equal((await ask(port, openPath(FILE, game.port))).status, 302);
  assert.equal(live.state(FILE).current, game.port);
});

test('取值推给接着的页面，重新载入也推得到；页面走了计数跟着减', async (t) => {
  const { live, game, port, changes } = await start(t);
  await live.allow(FILE, game.port);
  const target = await targetOf(port);
  const page = listen(port, target);
  await waitFor(() => live.state(FILE).pages === 1, '接上');
  live.set(FILE, { gravity: 1800, double: false });
  await page.until((values) => values?.gravity === 1800, '收到值');
  live.set(FILE, { gravity: 900, double: true });
  await page.until((values) => values?.gravity === 900, '收到新值');
  const late = listen(port, target);
  await late.until((values) => values?.gravity === 900, '后来的页面一接上就有');
  assert.equal(live.reload(FILE), 2);
  assert.equal(live.reload(OTHER), 0);
  await waitFor(() => page.events.some((one) => one.event === 'reload'), '收到重新载入');
  changes.length = 0;
  page.close();
  late.close();
  await waitFor(() => live.state(FILE).pages === 0, '页面走了');
  assert.ok(changes.includes(FILE));
});

test('重启后还认得：点过的头、在等的、接着哪一个都在；上次接着画面的把端口开回来', async (t) => {
  const state = await tempDir('coda-artifacts-live-');
  const fixed = await freePort();
  const first = await start(t, { state, port: fixed });
  await first.live.allow(FILE, first.game.port);
  await ask(fixed, openPath(OTHER, first.game.port));
  await first.live.close();
  await assert.rejects(ask(fixed, '/'), { code: 'ECONNREFUSED' });

  const again = createLivePort({ stateDir: state, port: fixed, known: async () => true });
  t.after(() => again.close());
  await again.resume();
  assert.equal(again.state(FILE).listening, true);
  assert.equal(again.state(FILE).current, first.game.port);
  assert.deepEqual(again.state(FILE).allowed, [first.game.port]);
  assert.deepEqual(again.state(OTHER).pending, [first.game.port]);
  assert.equal((await ask(fixed, openPath(FILE, first.game.port))).status, 302);
  assert.equal((await ask(fixed, '/')).body, '<p>游戏</p>');
});

test('没接过画面的不在启动时开端口', async (t) => {
  const fixed = await freePort();
  const live = createLivePort({ stateDir: await tempDir('coda-artifacts-live-'), port: fixed, known: async () => true });
  t.after(() => live.close());
  await live.resume();
  assert.equal(live.state(FILE).listening, false);
  await assert.rejects(ask(fixed, '/'), { code: 'ECONNREFUSED' });
});

test('端口被占：状态里写明原因，空出来后下一次用到再开成', async (t) => {
  const squatter = await upstream();
  const live = createLivePort({ stateDir: await tempDir('coda-artifacts-live-'), port: squatter.port, known: async () => true });
  t.after(() => live.close());
  await live.ensure();
  assert.equal(live.state(FILE).listening, false);
  assert.equal(live.state(FILE).problem.code, 'port_in_use');
  assert.match(live.state(FILE).problem.message, new RegExp(String(squatter.port)));
  assert.match(live.link(FILE), new RegExp(`127\\.0\\.0\\.1:${squatter.port}/__tune/open`));
  await squatter.close();
  await live.ensure();
  assert.equal(live.state(FILE).listening, true);
  assert.equal(live.state(FILE).problem, null);
});

test('域名重绑定、别的来源读不到也打不到上游；整页打开放行', async (t) => {
  const { live, game, port } = await start(t);
  await live.allow(FILE, game.port);
  live.set(FILE, { secret: 1 });
  const paths = ['/', '/__tune/tune.js', `/__tune/events?for=${FILE}:${game.port}`, openPath(FILE, game.port)];
  const refused = [
    { host: 'evil.example' },
    { host: `evil.example:${port}` },
    { host: '127.0.0.1' },
    { origin: 'http://evil.example' },
    { origin: 'null' },
    { origin: `http://127.0.0.1:${game.port}` },
    { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image' },
    { 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' },
    { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' },
  ];
  for (const headers of refused) {
    for (const path of paths) assert.equal((await ask(port, path, { headers })).status, 403, `${JSON.stringify(headers)} ${path}`);
  }
  assert.equal((await ask(port, '/', { method: 'POST', headers: { origin: 'http://evil.example' }, body: 'x' })).status, 403);
  assert.equal(game.requests.length, 0);

  assert.equal((await ask(port, '/', { headers: { host: `localhost:${port}`, origin: `http://localhost:${port}` } })).status, 200);
  assert.equal((await ask(port, '/', { headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' } })).status, 200);
});

test('只到登记的上游；这个口上没有点头的路由；转发口自己不能当目标', async (t) => {
  const { live, game, port } = await start(t);
  const other = await upstream();
  t.after(() => other.close());
  await live.allow(FILE, game.port);

  // 请求行写别处的绝对地址。
  assert.equal((await ask(port, `http://127.0.0.1:${other.port}/x`)).status, 403);
  // CONNECT 直接断。
  await new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port }, () => socket.write(`CONNECT 127.0.0.1:${other.port} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n\r\n`));
    let answer = '';
    socket.on('data', (chunk) => { answer += chunk; });
    socket.on('error', () => {});
    socket.on('close', () => {
      assert.doesNotMatch(answer, /^HTTP\/1\.1 200/);
      resolve();
    });
  });
  assert.equal(other.requests.length, 0);

  // 协议升级不转。
  await assert.rejects(ask(port, '/hmr', { headers: { connection: 'Upgrade', upgrade: 'websocket' } }));
  assert.equal(game.requests.length, 0);

  for (const path of ['/__tune/allow', `/__tune/allow?file=${FILE}&port=${other.port}`, '/__tune/', '/__tune']) assert.equal((await ask(port, path)).status, 404, path);
  assert.equal((await ask(port, '/__tune/open', { method: 'POST' })).status, 405);
  assert.equal((await ask(port, '/__open-in-editor?file=x')).status, 403);
  assert.equal((await ask(port, '/base/__OPEN-IN-EDITOR')).status, 403);
  assert.equal(game.requests.length, 0);

  assert.equal(await live.allow(FILE, port), false);
  assert.equal((await ask(port, openPath(FILE, port))).status, 400);
  for (const bad of ['PORT', '0', '65536', '-1', '80a', '']) assert.equal((await ask(port, openPath(FILE, bad))).status, 400, bad);
  assert.equal((await ask(port, openPath('cccccccccccccccccccccccc', game.port))).status, 404);
  assert.equal((await ask(port, openPath('..%2F..%2Fx', game.port))).status, 404);
  assert.deepEqual(live.state(FILE).pending, []);
});

test('链接里的字不进页面正文；to 只能是这个口上的一个路径', async (t) => {
  const { live, game, port } = await start(t);
  const nasty = encodeURIComponent('/a"><script>alert(1)</script>');
  const waiting = await ask(port, openPath(FILE, game.port, `&to=${nasty}`));
  assert.doesNotMatch(waiting.body, /<script>/);
  await live.allow(FILE, game.port);
  for (const [to, expected] of [
    ['//evil.example/x', '/'],
    ['/\\evil.example/x', '/'],
    ['http://evil.example/x', '/'],
    ['/__tune/open', '/'],
    ['/a/../__tune/events', '/'],
    ['/a b?q=1#h', '/a%20b?q=1#h'],
    ['/x\r\nset-cookie: a=1', '/xset-cookie:%20a=1'],
  ]) {
    const answer = await ask(port, openPath(FILE, game.port, `&to=${encodeURIComponent(to)}`));
    assert.equal(answer.status, 302, to);
    assert.equal(answer.headers.location, expected, to);
    assert.equal(answer.headers['set-cookie'], undefined);
  }
});

test('转给上游时换 Host、Origin、Referer，上游自己的绝对跳转改成相对地址，请求体和回答原样流过', async (t) => {
  const handle = (request, response) => {
    const port = request.socket.localPort;
    if (request.url === '/go') return response.writeHead(302, { location: `http://localhost:${port}/there?x=1` }).end();
    if (request.url === '/away') return response.writeHead(302, { location: 'http://example.com/there' }).end();
    let body = '';
    request.on('data', (chunk) => { body += chunk; });
    request.on('end', () => response.writeHead(201, { 'content-type': 'text/plain', 'x-game': 'yes' }).end(`${request.method} ${request.url} ${body}`));
  };
  const { live, game, port } = await start(t, { handle });
  await live.allow(FILE, game.port);
  const mine = `http://127.0.0.1:${port}`;
  const answer = await ask(port, '/save?a=1', { method: 'POST', headers: { origin: mine, referer: `${mine}/play.html`, 'content-type': 'text/plain' }, body: '你好' });
  assert.deepEqual([answer.status, answer.headers['x-game'], answer.body], [201, 'yes', 'POST /save?a=1 你好']);
  const seen = game.requests.at(-1).headers;
  assert.deepEqual([seen.host, seen.origin, seen.referer], [`localhost:${game.port}`, `http://localhost:${game.port}`, `http://localhost:${game.port}/play.html`]);
  assert.equal((await ask(port, '/go')).headers.location, '/there?x=1');
  assert.equal((await ask(port, '/away')).headers.location, 'http://example.com/there');
});

test('上游没在跑回一页自己会重试的话，起来之后照常', async (t) => {
  const { live, port } = await start(t);
  const later = await freePort();
  await live.allow(FILE, later);
  const down = await ask(port, '/');
  assert.equal(down.status, 502);
  assert.match(down.body, /http-equiv="refresh" content="2"/);
  const server = http.createServer((request, response) => response.end('好了'));
  await new Promise((resolve) => server.listen(later, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
  assert.equal((await ask(port, '/')).body, '好了');
});

test('只听 ::1 的上游也转得到', async (t) => {
  const { live, port } = await start(t);
  const server = http.createServer((request, response) => response.end('v6'));
  await new Promise((resolve) => server.listen(0, '::1', resolve));
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
  await live.allow(FILE, server.address().port);
  assert.equal((await ask(port, '/')).body, 'v6');
});

test('关掉时断干净：事件流结束，转发中的上游请求跟着断，端口不再接', async (t) => {
  let hanging = null;
  const handle = (request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write('data: 1\n\n');
    hanging = { closed: false };
    response.on('close', () => { hanging.closed = true; });
  };
  const { live, game, port } = await start(t, { handle });
  await live.allow(FILE, game.port);
  const page = listen(port, `${FILE}:${game.port}`);
  await waitFor(() => live.state(FILE).pages === 1, '接上');
  let ended = false;
  const request = http.request({ host: '127.0.0.1', port, path: '/sse', agent: false }, (response) => {
    response.resume();
    response.on('close', () => { ended = true; });
  });
  request.on('error', () => { ended = true; });
  request.end();
  await waitFor(() => hanging !== null, '上游收到');
  await live.close();
  await waitFor(() => page.ended && ended && hanging.closed, '都断开');
  await assert.rejects(ask(port, '/'), { code: 'ECONNREFUSED' });
  await live.ensure();
  assert.equal(live.state(FILE).listening, false);
});
