// 转发口（lib/live/）：点头、取值推送、断开、重启后还认得，以及挡住别的网页的那几条。
import assert from 'node:assert/strict';
import { chmod, readFile } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import { join } from 'node:path';
import test from 'node:test';
import { rewriteLocation } from '../plugin/lib/live/forward.mjs';
import { createParts } from '../plugin/lib/live/parts.mjs';
import { createLivePort } from '../plugin/lib/live/port.mjs';
import { ask, freePort, listen, targetOf, upstream } from './support/live.mjs';
import { tempDir, waitFor } from './support/mock-coda.mjs';

const FILE = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const OTHER = 'bbbbbbbbbbbbbbbbbbbbbbbb';

/** 起一个转发口（随机端口）和它用的状态目录。 */
async function start(t, { state, handle, port = 0, ...more } = {}) {
  const stateDir = state ?? await tempDir('coda-artifacts-live-');
  const changes = [];
  const live = createLivePort({ stateDir, port, known: async (id) => id === FILE || id === OTHER, changed: (id) => changes.push(id), ...more });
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

test('正试着的取值带着文件里的那份；换接、不再接、停模块都只说 gone；同一份文件换端口，新画面照样拿试着的', async (t) => {
  const { live, game, port } = await start(t);
  const second = await upstream();
  t.after(() => second.close());
  const [file, tried] = [{ gravity: 1800 }, { gravity: 2600 }];
  const join = async (upstreamPort) => {
    const page = listen(port, `${FILE}:${upstreamPort}`);
    await page.until((values) => values?.gravity === 2600, '拿到试着的');
    return page;
  };
  const last = (page) => page.events.slice(-2).map(({ event, data }) => [event, data.values, data.calm]);
  const left = [['message', tried, file], ['gone', undefined, undefined]];
  await live.allow(FILE, game.port);
  live.set(FILE, tried, file);

  const first = await join(game.port);
  await live.allow(FILE, second.port);
  await waitFor(() => first.ended, '旧画面断开');
  assert.deepEqual(last(first), left);
  const next = await join(second.port);
  await live.allow(OTHER, second.port);
  await waitFor(() => next.ended, '换成别的文件');
  assert.deepEqual(last(next), left);

  await live.allow(FILE, game.port);
  const third = await join(game.port);
  await live.deny(FILE, game.port);
  await waitFor(() => third.ended, '不再接');
  assert.deepEqual(last(third), left);

  await live.allow(FILE, game.port);
  const fourth = await join(game.port);
  await live.close();
  await waitFor(() => fourth.ended, '停了');
  assert.deepEqual(last(fourth), left);
});

test('等点头的那一页只看、不换：两边先后点了头，先点的那一页不把画面换回去；换回来了它就跳过去', async (t) => {
  const { live, game, port } = await start(t);
  const second = await upstream();
  t.after(() => second.close());
  const waiting = () => ask(port, openPath(FILE, game.port, '&wait=1&to=%2Fplay.html'));
  await ask(port, openPath(FILE, game.port, '&to=/play.html'));
  await ask(port, openPath(OTHER, second.port));
  await live.allow(FILE, game.port);
  await live.allow(OTHER, second.port);

  const stays = await waiting();
  assert.equal(stays.status, 200);
  assert.match(stays.body, /接的不是这个画面/);
  assert.match(stays.body, /http-equiv="refresh" content="2;url=[^"]*wait=1&amp;to=%2Fplay\.html"/, '照旧过一会儿再看');
  assert.deepEqual([live.state(OTHER).current, live.state(FILE).current], [second.port, null]);

  await live.allow(FILE, game.port); // 参数页里换回来
  const goes = await waiting();
  assert.deepEqual([goes.status, goes.headers.location], [302, '/play.html']);
  // 人自己打开的链接照旧会换。
  await live.allow(OTHER, second.port);
  assert.equal((await ask(port, openPath(FILE, game.port))).status, 302);
  assert.equal(live.state(FILE).current, game.port);
});

test('「允许」「不再接」没记下来：当场照办，回答没记上；写得进去了再点就记上', async (t) => {
  const { live, stateDir, game } = await start(t);
  t.mock.method(console, 'warn', () => {});
  t.after(() => chmod(stateDir, 0o700));
  await chmod(stateDir, 0o500);
  // 头一回点、已经接着再点一次，都没记上。
  for (const time of [1, 2]) {
    assert.equal(await live.allow(FILE, game.port), false);
    assert.deepEqual([live.state(FILE).current, console.warn.mock.callCount()], [game.port, time]);
  }
  await chmod(stateDir, 0o700);
  assert.equal(await live.allow(FILE, game.port), true);
  assert.deepEqual(JSON.parse(await readFile(join(stateDir, 'live.json'), 'utf8')).approved, [{ file: FILE, port: game.port }]);

  await chmod(stateDir, 0o500);
  assert.equal(await live.deny(FILE, game.port), false);
  assert.equal(live.state(FILE).current, null);
  assert.equal(console.warn.mock.callCount(), 3);
  await chmod(stateDir, 0o700);
  assert.equal(await live.deny(FILE, game.port), true);
  assert.deepEqual(JSON.parse(await readFile(join(stateDir, 'live.json'), 'utf8')), { v: 1, approved: [], pending: [], current: null });
});

test('页面卡住不读：积压超过一个数就断开那一条，不越攒越多，别的画面照常', async (t) => {
  const { live, game, port } = await start(t, { backlog: 300_000 });
  await live.allow(FILE, game.port);
  const target = `${FILE}:${game.port}`;
  const stuck = net.connect({ host: '127.0.0.1', port }, () => stuck.write(`GET /__tune/events?for=${target} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n\r\n`));
  stuck.pause();
  stuck.on('error', () => {});
  t.after(() => stuck.destroy());
  const good = listen(port, target);
  t.after(() => good.close());
  await waitFor(() => live.state(FILE).pages === 2, '两张都接上');
  const long = 'x'.repeat(50_000);
  let pushed = 0;
  for (; pushed < 400 && live.state(FILE).pages === 2; pushed += 1) {
    live.set(FILE, { long, n: pushed });
    await good.until((values) => values?.n === pushed, '好的那张跟得上');
  }
  assert.equal(live.state(FILE).pages, 1, '卡住的断开了');
  live.set(FILE, { n: 'last' });
  await good.until((values) => values?.n === 'last', '好的那张照常');
});

test('停的时候不等卡住不读的画面', async (t) => {
  const { live, game, port } = await start(t, { backlog: Infinity });
  await live.allow(FILE, game.port);
  const stuck = net.connect({ host: '127.0.0.1', port }, () => stuck.write(`GET /__tune/events?for=${FILE}:${game.port} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n\r\n`));
  stuck.pause();
  stuck.on('error', () => {});
  t.after(() => stuck.destroy());
  await waitFor(() => live.state(FILE).pages === 1, '接上');
  for (let i = 0; i < 100; i += 1) live.set(FILE, { long: 'x'.repeat(50_000), i });
  const began = Date.now();
  await live.close();
  assert.ok(Date.now() - began < 4000, `停了 ${Date.now() - began} 毫秒`); // 卡住的那张一直不读：等它就永远停不下来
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

test('测试挑端口：各挑各的两份（两个测试进程就是这样）挑不到同一个', async () => {
  const [one, two] = await Promise.all(['one', 'two'].map((name) => import(`./support/live.mjs?${name}`)));
  const picked = [];
  for (let turn = 0; turn < 5; turn += 1) picked.push(...await Promise.all([one.freePort(), two.freePort()]));
  assert.equal(new Set(picked).size, picked.length, picked.join(' '));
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

  assert.equal(await live.allow(FILE, port), null);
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

test('上游的绝对跳转改成相对地址以后，浏览器解出来还在自己这个口上、还是那个路径', () => {
  const mine = 'http://127.0.0.1:47831';
  for (const path of ['/there?x=1#h', '//evil.example/x', '///evil.example/x?a=1', '/\\evil.example/x', '//', '/a//b', '/\t/evil.example/x', '/.//evil.example/x', '/%2F/evil.example']) {
    const theirs = `http://localhost:5173${path}`;
    const seen = new URL(rewriteLocation(theirs, 5173), `${mine}/deep/page.html`);
    const meant = new URL(theirs);
    assert.deepEqual([seen.origin, seen.pathname + seen.search + seen.hash], [mine, meant.pathname + meant.search + meant.hash], path);
    const short = new URL(rewriteLocation(theirs.slice('http:'.length), 5173), `${mine}/deep/page.html`);
    assert.equal(short.href, seen.href, `不带协议的：${path}`);
  }
  for (const [from, to] of [['//localhost:5173/play', '/play'], ['//127.0.0.1:5173', '/'], ['/\\localhost:5173/play', '/play'], ['//localhost:5174/play', '//localhost:5174/play'], ['//evil.example/x', '//evil.example/x'], ['play?x=1', 'play?x=1'], ['/play', '/play']]) {
    assert.equal(rewriteLocation(from, 5173), to, from);
  }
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

// ---- 页面往回报（parts.mjs） ----

const keyOf = async (page) => {
  await waitFor(() => page.events.some((one) => one.event === 'screen'), '拿到这一代的编号');
  return page.events.findLast((one) => one.event === 'screen').data.key;
};
const send = (port, key, body, headers = {}) => ask(port, `/__tune/report?key=${key}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const said = (more = {}) => ({ applied: null, failed: null, tuned: true, hidden: false, missing: [], ...more });
const HERO = { name: '主角', keys: ['gravity', 'jumpSpeed'] };
const FOE = { name: '敌人', keys: ['speed'] };

test('往回报只收冲着这个口来的、带着接着的编号的 application/json；别的一律不收，也不碰现有的', async (t) => {
  const { live, game, port } = await start(t);
  await live.allow(FILE, game.port);
  live.set(FILE, { gravity: 1 });
  const page = listen(port, await targetOf(port));
  t.after(() => page.close());
  const key = await keyOf(page);
  assert.match(key, /^[0-9a-f]{32}$/);
  assert.equal((await send(port, key, said({ applied: 1, parts: [HERO] }))).status, 204);
  const before = live.screens(FILE);
  assert.deepEqual(before, [{ applied: 1, late: false, failed: null, tuned: true, missing: [], parts: [HERO] }]);

  const other = said({ parts: [FOE] });
  assert.equal((await send(port, key, other, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await send(port, key, other, { 'content-type': 'application/x-www-form-urlencoded' })).status, 415);
  assert.equal((await send(port, key, other, { origin: 'http://evil.example' })).status, 403);
  assert.equal((await send(port, key, other, { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' })).status, 403);
  assert.equal((await send(port, key, other, { host: 'evil.example' })).status, 403);
  assert.equal((await send(port, 'f'.repeat(32), other)).status, 404);
  assert.equal((await send(port, '', other)).status, 404);
  assert.equal((await send(port, key, '{')).status, 400);
  assert.equal((await send(port, key, '[]')).status, 400);
  assert.equal((await send(port, key, `"${'x'.repeat(64 * 1024)}"`)).status, 413);
  /** 正文由 `write` 分块送，不先说多长。 */
  const pour = (to, write) => new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port, path: `/__tune/report?key=${to}`, method: 'POST', headers: { 'content-type': 'application/json' }, agent: false }, (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    request.on('error', reject);
    t.after(() => request.destroy());
    write(request);
  });
  assert.equal(await pour('f'.repeat(32), (request) => request.write('x')), 404, '编号不对的当场答，不等正文送完');
  // 一口气送很多：收完才答，对面读得到回答。没收完就答的话，关连接时它还在送，看到的是断线（每次都这样送，十几次里总有一次）。
  for (let round = 0; round < 60; round += 1) {
    assert.equal(await pour(key, (request) => {
      for (let i = 0; i < 40; i += 1) request.write('x'.repeat(20_000));
      request.end();
    }), 413);
  }
  assert.equal((await ask(port, `/__tune/report?key=${key}`)).status, 404);
  assert.equal((await ask(port, '/__tune/events', { method: 'POST' })).status, 405);
  assert.equal((await ask(port, '/__tune/report', { method: 'OPTIONS', headers: { origin: 'http://evil.example' } })).status, 403);
  assert.deepEqual(live.screens(FILE), before);
  assert.equal(game.requests.length, 0, '一条都没转给上游');
  // 取值照常推。
  live.set(FILE, { gravity: 2 });
  await page.until((values) => values?.gravity === 2, '取值照常');
});

test('页面走不到「允许」：往回报里写什么、去问哪个地址都不会点头', async (t) => {
  const { live, game, port } = await start(t);
  await live.allow(FILE, game.port);
  const page = listen(port, await targetOf(port));
  t.after(() => page.close());
  const key = await keyOf(page);
  const second = await upstream();
  t.after(() => second.close());
  await ask(port, openPath(FILE, second.port));
  await send(port, key, { ...said(), allow: second.port, port: second.port, approved: [second.port], hit: { n: 1, names: [], allow: second.port } });
  for (const path of ['allow', 'deny', 'live/allow', 'pick', 'values', 'commit']) for (const method of ['GET', 'POST']) {
    const { status } = await ask(port, `/__tune/${path}?file=${FILE}&port=${second.port}&key=${key}`, { method, headers: { 'content-type': 'application/json' }, body: method === 'POST' ? JSON.stringify({ port: second.port }) : undefined });
    assert.ok([404, 405].includes(status), `${method} ${path}：${status}`);
  }
  assert.deepEqual([live.state(FILE).allowed, live.state(FILE).pending, live.state(FILE).current], [[game.port], [second.port], game.port]);
});

test('一秒收 20 次，多的回 429；过了这一秒又收。乱写的、超过上限的压到上限里，名字压成一行', () => {
  let clock = 1000;
  const parts = createParts({ now: () => clock });
  const key = parts.join(FILE, () => {});
  const answers = Array.from({ length: 25 }, () => parts.report(key, said()));
  assert.deepEqual([answers.filter((one) => one === 204).length, answers.filter((one) => one === 429).length], [20, 5]);
  clock += 1000;
  const names = Array.from({ length: 150 }, (_, i) => ({ name: `东西${i}`, keys: Array.from({ length: 50 }, (__, n) => `键${n}`) }));
  parts.report(key, said({ parts: [{ name: '甲\n\u202e乙\u0000 丙'.padEnd(80, '长'), keys: ['a', 'a', 5, '', 'x'.repeat(201)] }, null, { name: 5 }, { name: ' ' }, ...names], failed: '错'.repeat(500), missing: ['b', 7, {}] }));
  const [one] = parts.of(FILE);
  assert.deepEqual([one.parts.length, one.parts[1].keys.length, one.parts[0].keys, one.parts[0].name.length, one.failed.length, one.missing], [100, 20, ['a'], 40, 200, ['b']]);
  assert.match(one.parts[0].name, /^甲 乙 丙长+…$/);
  for (const wrong of [{ parts: 'x' }, { parts: { length: 5 } }, { applied: 'x', missing: {}, hit: 5 }, { hit: { n: 1, names: 'x' } }]) assert.equal(parts.report(key, wrong), 204);
  parts.close();
});

test('重新接上是新的一代：旧编号不收，没重新登记的不留；关一张，另一张报过的逐字不变', async (t) => {
  const { live, game, port, changes } = await start(t);
  await live.allow(FILE, game.port);
  live.set(FILE, { gravity: 1 });
  const target = await targetOf(port);
  const [first, second] = [listen(port, target), listen(port, target)];
  t.after(() => second.close());
  const keys = [await keyOf(first), await keyOf(second)];
  assert.notEqual(keys[0], keys[1]);
  await send(port, keys[0], said({ applied: 1, parts: [HERO, FOE] }));
  await send(port, keys[1], said({ applied: 1, parts: [FOE], missing: ['gravity'], failed: '坏了' }));
  const other = live.screens(FILE).find((one) => one.failed);
  changes.length = 0;
  first.close();
  await waitFor(() => live.state(FILE).pages === 1, '走了一张');
  assert.deepEqual(live.screens(FILE), [other]);
  assert.ok(changes.includes(FILE));
  assert.equal((await send(port, keys[0], said({ parts: [HERO] }))).status, 404);

  const again = listen(port, target);
  t.after(() => again.close());
  const key = await keyOf(again);
  assert.equal(live.screens(FILE).length, 2);
  await send(port, key, said({ applied: 1, parts: [FOE] }));
  assert.deepEqual(live.screens(FILE).map((one) => one.parts), [[FOE], [FOE]], '主角没重新登记，不留');
  // 换接别的文件：报过的全忘掉。
  await live.allow(OTHER, game.port);
  assert.deepEqual([live.screens(FILE), live.screens(OTHER)], [[], []]);
  assert.equal((await send(port, key, said())).status, 404);
});

test('在画面里选：每张都等，先点到的算数，别的不用再等；旧的第几次不收；关一张还能在另一张上点；新接上的补发', async (t) => {
  const { live, game, port } = await start(t);
  await live.allow(FILE, game.port);
  const target = await targetOf(port);
  assert.equal(live.pick(FILE, 'v1', () => {}), false, '没有画面接着');
  const pages = [listen(port, target), listen(port, target)];
  const keys = [await keyOf(pages[0]), await keyOf(pages[1])];
  for (const key of keys) await send(port, key, said({ parts: [HERO, FOE] }));
  const got = [];
  const ask1 = (who) => live.pick(FILE, who, (parts) => got.push([who, parts]));
  const asks = (page) => page.events.filter((one) => one.event === 'pick' || one.event === 'unpick').map((one) => [one.event, one.data.n]);

  assert.equal(ask1('v1'), true);
  assert.equal(live.picking(FILE), 'v1');
  await waitFor(() => asks(pages[0]).length === 1 && asks(pages[1]).length === 1, '两张都收到');
  // 答的名字对回登记过的；没登记过的名字、自己带来的参数不算。
  await send(port, keys[1], said({ hit: { n: 1, names: ['敌人', '没有这个', '主角', '敌人'], keys: ['title'] } }));
  assert.deepEqual(got, [['v1', [FOE, HERO]]]);
  assert.equal(live.picking(FILE), null);
  await waitFor(() => asks(pages[0]).length === 2, '另一张不用再等');
  assert.deepEqual([asks(pages[0]), asks(pages[1])], [[['pick', 1], ['unpick', 1]], [['pick', 1]]]);
  await send(port, keys[0], said({ hit: { n: 1, names: ['主角'] } }));
  assert.equal(got.length, 1, '晚到的不算');

  // 别处后来又选：归后来的，先选的取消不掉它。
  ask1('v1');
  ask1('v2');
  assert.equal(live.picking(FILE), 'v2');
  assert.equal(live.unpick(FILE, 'v1'), false);
  await send(port, keys[0], said({ hit: { n: 2, names: ['主角'] } }));
  assert.equal(got.length, 1, '旧的第几次不收');
  pages[0].close();
  await waitFor(() => live.state(FILE).pages === 1, '关一张');
  const late = listen(port, target);
  t.after(() => late.close());
  await waitFor(() => asks(late).length === 1, '新接上的补发');
  assert.deepEqual(asks(late), [['pick', 3]]);
  await send(port, keys[1], said({ hit: { n: 3, names: [] } }));
  assert.deepEqual(got.at(-1), ['v2', []]);

  // 画面里按 Esc；取消。
  ask1('v1');
  await send(port, keys[1], said({ hit: { n: 4, stop: true } }));
  assert.equal(live.picking(FILE), null);
  ask1('v1');
  assert.equal(live.unpick(FILE, 'v1'), true);
  assert.equal(got.length, 2);
  pages[1].close();
});

test('同时最多接 20 张画面：再来的回 503，走掉一张就又接得上；连接的总数也有顶', async (t) => {
  const { live, game, port } = await start(t);
  await live.allow(FILE, game.port);
  live.set(FILE, { gravity: 1 });
  const target = await targetOf(port);
  const pages = Array.from({ length: 20 }, () => listen(port, target));
  t.after(() => pages.forEach((page) => page.close()));
  await waitFor(() => pages.every((page) => page.values()), '20 张都接上');
  const more = await ask(port, `/__tune/events?for=${encodeURIComponent(target)}`);
  assert.equal(more.status, 503);
  assert.equal(live.state(FILE).pages, 20);
  assert.equal((await ask(port, '/play')).status, 200, '别的请求照常');
  pages.pop().close();
  await waitFor(() => live.state(FILE).pages === 19, '走了一张');
  pages.push(listen(port, target));
  await waitFor(() => pages.at(-1).values(), '又接得上');

  const few = await start(t, { connections: 2 });
  const held = [0, 1].map(() => net.connect(few.port, '127.0.0.1'));
  t.after(() => held.forEach((socket) => socket.destroy()));
  await Promise.all(held.map((socket) => new Promise((resolve) => socket.once('connect', resolve))));
  await assert.rejects(ask(few.port, '/__tune/tune.js'), '满了，当场断开');
  held.pop().destroy();
  await waitFor(() => ask(few.port, '/__tune/tune.js').then((answer) => answer.status === 200, () => false), '空出来就又收');
});

test('没人点，过了时限自己取消', async (t) => {
  const { live, game, port } = await start(t, { pickMs: 60 });
  await live.allow(FILE, game.port);
  const page = listen(port, await targetOf(port));
  t.after(() => page.close());
  await keyOf(page);
  live.pick(FILE, 'v1', () => assert.fail('没人点'));
  await waitFor(() => live.picking(FILE) === null, '到时限');
  await waitFor(() => page.events.at(-1).event === 'unpick', '画面也放开');
});

test('跟没跟上：推了没用上过一会儿算没跟上，用上就好；一直有进展的不算；没报过的、藏在后台的不判断', async () => {
  const changes = [];
  const parts = createParts({ lateMs: 60, changed: (id) => changes.push(id) });
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const key = parts.join(FILE, () => {});
  const late = () => parts.of(FILE)[0].late;
  parts.pushed(FILE, 1);
  await wait(120);
  assert.equal(late(), false, '老页面从来不报，不判断');
  parts.report(key, said({ applied: 1 }));
  for (let seq = 2; seq < 12; seq += 1) {
    parts.pushed(FILE, seq);
    await wait(20);
    parts.report(key, said({ applied: seq - 1 }));
    assert.equal(late(), false, '拖着的时候总差一次，不算');
  }
  changes.length = 0;
  await wait(120);
  assert.equal(late(), true);
  assert.deepEqual(changes, [FILE], '只在变了那一下说');
  parts.report(key, said({ applied: 99 }));
  assert.deepEqual([late(), parts.of(FILE)[0].applied], [true, 10], '没发过的第几次不算数');
  parts.report(key, said({ applied: 11 }));
  assert.equal(late(), false);
  parts.report(key, said({ applied: 11, hidden: true }));
  parts.pushed(FILE, 12);
  await wait(120);
  assert.equal(late(), false);
  parts.close();
});
