// 「白板放一份文件」的测试台：真的模块（plugin/main.mjs）、真的视图和编辑器、照客户端规矩的假隔离框，照检验白板（test/fixtures/formats/）一步步走。
//   zsh browser.sh node scripts/harness-cards.mjs [--ios] [--webkit-limits]
//   --only=打开,里面   只跑名字以这些开头的步骤
//   --all            标着「等……」的步骤也跑（拿来试）
//   --shots <目录>   打开以后、哪一步没过时各存一张图
//   --fake           不起模块和编辑器，只拿一张假页面核对认记号的那几个助手（cards-hands.mjs）
// 退出码：跑了的步骤有一步没过就是 1；标着「等……」没跑的照样列出来。
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pageKey } from '../plugin/lib/oa/board-core.mjs';
import { activate, buffer } from '../plugin/main.mjs';
import { webpOf } from '../test/support/image-files.mjs';
import { realFolderWatch } from '../test/support/folder-watch.mjs';
import { kindOf, mockCoda, workspaceOf } from '../test/support/mock-coda.mjs';
import { toolHands } from './board-hands.mjs';
import { cardHands } from './cards-hands.mjs';
import { launch } from './cdp.mjs';
import { startEmbeds } from './harness-embeds.mjs';
import { ENTRY, TYPES, entryHtml, hostPage, inPlace, relay, spent } from './harness-host.mjs';

const PLUGIN = fileURLToPath(new URL('../plugin/', import.meta.url));
const FIXTURES = fileURLToPath(new URL('../test/fixtures/formats/', import.meta.url));
const has = (name) => process.argv.includes(name);
const IOS = has('--ios');
const LIMITS = has('--webkit-limits');
const ALL = has('--all');
const SHOTS = has('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : null;
const ONLY = process.argv.find((arg) => arg.startsWith('--only='))?.slice(7).split(',') ?? [''];
const HOST = LIMITS ? 'coda-harness.test' : '127.0.0.1';
const SESSION = 'cards';
// 检验白板放在子文件夹里，名字带中文和空格。
const DIR = '检验 夹';
const BOARD = `${DIR}/检验.board.json`;
// 一块板上同时真跑的文件大卡最多几张。
const LIVE = IOS ? 2 : 4;
/** 还跑不了的步骤在等什么。接上以后从这里删掉，那些步骤就算数了。 */
const WAITING = {};

/** 代码画的风景：天、太阳、两层山、一片水。`seed` 换颜色和山形。 */
async function landscape(w, h, seed) {
  const data = new Uint8ClampedArray(w * h * 4), turn = (seed * 47) % 360;
  const tone = (hue, light) => {
    const part = (n) => {
      const k = (n + hue / 30) % 12;
      return Math.round(255 * (light - 0.55 * Math.min(light, 1 - light) * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
    };
    return [part(0), part(8), part(4)];
  };
  const hill = (x, at, high, waves) => h * (at - high * (0.6 * Math.abs(Math.sin((x / w) * waves + seed)) + 0.4 * Math.abs(Math.sin((x / w) * waves * 2.7 + seed * 3))));
  for (let x = 0; x < w; x += 1) {
    const [far, near] = [hill(x, 0.66, 0.26, 4), hill(x, 0.74, 0.18, 7)];
    for (let y = 0; y < h; y += 1) {
      const sun = Math.hypot(x - w * (0.3 + (seed % 5) * 0.1), y - h * 0.26) < Math.min(w, h) * 0.09;
      const [r, g, b] = y > h * 0.74 ? tone(turn + 200, 0.34 + 0.16 * ((y / h - 0.74) / 0.26) + (((y * 7 + Math.floor(x / 40)) % 23 === 0) ? 0.12 : 0))
        : y > near ? tone(turn + 140, 0.24) : y > far ? tone(turn + 170, 0.42) : sun ? tone(turn + 40, 0.82) : tone(turn + 205, 0.58 + 0.34 * (y / h));
      const o = (y * w + x) * 4;
      // 水里的细芦苇、天上的小点：放大了看得出清楚不清楚。
      const fine = (y > h * 0.74 && x % 11 < 2 && (y + x * 7) % 31 < 17) || (y < h * 0.4 && !sun && x % 37 < 3 && y % 41 < 3) ? 70 : 0;
      data[o] = Math.min(255, r + fine);
      data[o + 1] = Math.min(255, g + fine);
      data[o + 2] = Math.min(255, b + fine);
      data[o + 3] = 255;
    }
  }
  return webpOf({ w, h, data }, 88, 'jpeg');
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const q = JSON.stringify;
async function until(what, probe, ms = 10_000) {
  let left = ms;
  for (let last = Date.now(); ;) {
    const answer = await probe();
    if (answer) return answer;
    const now = Date.now();
    left -= spent(now - last, 50);
    last = now;
    if (left <= 0) throw new Error(`没有等到：${what}`);
    await sleep(50);
  }
}
const browser = () => launch({
  args: [...(process.env.HARNESS_GPU ? ['--use-angle=metal', '--enable-gpu-rasterization', '--ignore-gpu-blocklist'] : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']), `--host-resolver-rules=MAP coda-harness.test 127.0.0.1`],
  ...(IOS && { scale: 3 }),
});

/** 一张照接口第 8 节摆的假页面：助手认得出状态、点得到钮、等不到时说得清。 */
async function fake() {
  const PAGE = `<!doctype html><meta charset="utf-8"><style>.wb-el{display:inline-block;width:200px;height:120px;margin:8px;border:1px solid}</style>
<div class="wb-el" data-wb-id="a" data-wb-card="a.md" data-wb-card-state="wait"><button data-wb-card-open>打开</button><div data-wb-card-in></div></div>
<div class="wb-el" data-wb-id="b" data-wb-card="b.md" data-wb-card-state="none"><span data-wb-card-why>没有这个文件</span></div>
<div class="wb-el" data-wb-id="c" data-wb-card="c.html" data-wb-card-state="still"><button data-wb-card-run>换它跑</button></div>
<script>
window.did = [];
const [a, , c] = document.querySelectorAll('.wb-el');
const inside = a.querySelector('[data-wb-card-in]').appendChild(document.createElement('div')).attachShadow({ mode: 'open' });
setTimeout(() => { inside.textContent = '开头的记号'; a.dataset.wbCardRev = 'r1'; a.dataset.wbCardState = 'still'; }, 200);
a.querySelector('button').onclick = () => did.push('open');
c.querySelector('button').onclick = () => { did.push('run'); c.dataset.wbCardState = 'live'; };
window.bump = () => setTimeout(() => { a.dataset.wbCardRev = 'r2'; }, 100);
</script>`;
  const server = createServer((req, res) => res.writeHead(200, { 'content-type': TYPES['.html'] }).end(PAGE));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const chrome = await browser();
  try {
    const tab = await chrome.page(IOS ? { width: 390, height: 844, mobile: true } : { width: 900, height: 600 });
    await tab.goto(`http://127.0.0.1:${server.address().port}/`);
    const cards = cardHands({ evaluate: tab.evaluate, until, click: ({ x, y }) => tab.click(x, y) });
    const first = await cards.state('a', ['still']);
    assert.deepEqual([first.href, first.rev, first.inside], ['a.md', 'r1', '开头的记号']);
    assert.equal((await cards.card('b')).why, '没有这个文件');
    await cards.press('a', 'open');
    assert.equal((await cards.card('c')).run, '换它跑');
    await cards.press('c', 'run');
    await cards.state('c', ['live']);
    assert.deepEqual(await tab.evaluate('did'), ['open', 'run']);
    await tab.evaluate('bump()');
    assert.equal((await cards.changed('a', 'r1')).rev, 'r2');
    await assert.rejects(cards.state('b', ['live'], 300), /没有等到：b 到 live；现在：a a\.md still；b b\.md none（没有这个文件）；c c\.html live/);
    assert.deepEqual(tab.problems, []);
    console.log('✓ 认记号的助手在假页面上都对');
  } finally {
    await chrome.close();
    server.close();
  }
}

async function run() {
  realFolderWatch(); // 跑的是真的模块，盯目录也照真的
  const root = await realpath(await mkdtemp(join(tmpdir(), 'harness-cards-')));
  const state = join(root, 'state');
  const workspace = join(root, 'workspace');
  const at = (path) => join(workspace, DIR, path);
  await mkdir(state);
  await cp(FIXTURES, join(workspace, DIR), { recursive: true });
  await mkdir(join(root, '外面'));
  await writeFile(join(root, '外面/外面的.md'), '# 外面的文件\n');
  await symlink(join(root, '外面/外面的.md'), at('指到外面.md'));
  const stamps = async () => Object.fromEntries(await Promise.all(['说明.md', '小样.html', '另一块.board.json', '没人认.xyz'].map(async (name) => [name, (await stat(at(name))).mtimeMs])));
  const untouched = await stamps();

  const mock = mockCoda({ state, threads: { [SESSION]: workspaceOf(workspace) } });
  await activate(mock.coda, { heartbeatMs: 2000 });

  // ---- 外壳：宿主页、桥、服务、假隔离框 ----
  const net = { starts: [], blocked: false, streams: new Set(), held: null, opened: [], faces: [] };
  /** 扣住下一次 `route` 的回答；回答 { taken（扣到了）, release() }。 */
  net.hold = (route) => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    return (net.held = { route, gate, taken: false, release: () => release() });
  };
  net.holdFace = () => net.hold(/\/face$/);
  let view = null; // 模块眼里的这一页
  let kept = null;
  let hostArgs = { path: BOARD }; // 宿主最近给的打开参数
  let origin;
  const open = { 'access-control-allow-origin': '*' };
  const body = async (req) => Buffer.concat(await req.toArray());
  async function service(req, res, url) {
    const [, , id, ...rest] = url.pathname.split('/');
    const handler = mock.services.get(id);
    if (!handler) return res.writeHead(404, open).end();
    const route = rest.join('/');
    const events = id === 'files' && /^files\/[^/]+\/events$/.test(route);
    if (events && net.blocked) return res.writeHead(503, open).end();
    if (events) {
      net.streams.add(res);
      res.on('close', () => net.streams.delete(res));
    }
    const gone = new AbortController();
    res.on('close', () => gone.abort());
    const sent = req.method === 'GET' || req.method === 'HEAD' ? null : await body(req);
    if (/(?:^|\/)frames\/start$/.test(route)) net.starts.push(JSON.parse(sent));
    const response = await handler(new Request(`http://service/${route}${url.search}`, { method: req.method, headers: req.headers, body: sent }), { caller: { local: true }, signal: gone.signal });
    if (/\/face$/.test(route)) net.faces.push(JSON.parse(sent));
    const hold = net.held;
    if (hold && !hold.taken && hold.route.test(route)) {
      hold.taken = true;
      await hold.gate;
    }
    res.writeHead(response.status, { ...Object.fromEntries(response.headers), ...open });
    if (!response.body) return res.end();
    await relay(response.body, res);
  }
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, origin);
    try {
      if (url.pathname === '/') return res.writeHead(200, { 'content-type': TYPES['.html'] }).end(hostPage(origin));
      if (url.pathname === '/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
        res.write(': open\n\n');
        const handlers = {};
        embeds.forget();
        view = {
          id: 'harness-view', view: 'board', context: { session: SESSION, args: null }, caller: { local: true }, handlers,
          postMessage: (message) => res.write(`data: ${q(message)}\n\n`),
          onMessage: (fn) => { handlers.message = fn; }, onContext: (fn) => { handlers.context = fn; }, onClose: (fn) => { handlers.close = fn; },
        };
        mock.views.get('board').open(view);
        return void req.on('close', () => handlers.close?.());
      }
      if (url.pathname === '/bridge') {
        const { method, params } = JSON.parse(await body(req));
        let value = null;
        const context = method === 'open' ? inPlace(SESSION, params?.target) : null;
        if (context) hostArgs = context.args;
        else if (method === 'open') net.opened.push(params?.url);
        if (method === 'state') kept = params.value;
        if (method === 'post') value = (await view?.handlers.message?.(params.message), {});
        if (method === 'embed') value = embeds.embed(params?.url);
        return res.writeHead(200, { 'content-type': TYPES['.json'] }).end(q({ value, ...(context ? { context } : {}) }));
      }
      if (url.pathname === '/log') return res.writeHead(204).end();
      if (url.pathname.startsWith('/service/')) return await service(req, res, url);
      const file = normalize(decodeURIComponent(url.pathname.slice('/view/'.length)));
      const content = url.pathname.startsWith('/view/') && !file.startsWith('..') ? await readFile(join(PLUGIN, file)).catch(() => null) : null;
      if (!content) return res.writeHead(404, open).end();
      const page = file === ENTRY ? entryHtml(content, { origin, session: SESSION, platform: IOS ? 'ios' : 'mac', args: hostArgs, limits: LIMITS, state: kept, embeds: embeds.origin }) : content;
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store', ...open }).end(page);
    } catch (error) {
      console.error('测试台服务出错：', error);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://${HOST}:${server.address().port}`;
  const embeds = await startEmbeds({
    host: HOST,
    read(path) {
      const [id, ...rest] = path.split('/');
      return mock.services.get(id)(new Request(`http://service/${rest.join('/')}`), { caller: { local: true }, signal: new AbortController().signal });
    },
  });

  // ---- 浏览器和手 ----
  const chrome = await browser();
  const tab = await chrome.page(IOS ? { width: 390, height: 844, mobile: true } : { width: 1200, height: 800 });
  await tab.goto(`${origin}/`);
  let inner = null;
  await until('视图接上、启动完成', async () => {
    inner ??= tab.frame();
    return inner?.evaluate('Boolean(window.__codaArtifacts?.boot?.done)').catch(() => false);
  }, 30_000);
  const ev = (code) => inner.evaluate(code);
  const click = ({ x, y }) => tab.click(x, y);
  const cards = cardHands({ evaluate: ev, until, click });
  const ui = toolHands({
    evaluate: (_, code) => ev(code), view: () => null, until, mouseClick: click, IOS,
    tool: (operation, input) => mock.invoke(kindOf(operation), operation, input, SESSION),
    async key(key, code, keyCode) {
      for (const type of ['rawKeyDown', 'keyUp']) await tab.call('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: keyCode });
    },
  });
  const path = () => ev("document.querySelector('#ca-shell .ca-path')?.textContent ?? ''");
  const drawn = () => ev("Boolean(document.querySelector('#root [data-wb-id]') && !document.querySelector('#root [data-wb-veil]'))");
  const camera = () => ev("[...document.querySelectorAll('#root .wb-surface *')].find((node) => node.style?.transform?.includes('scale'))?.style.transform ?? ''");
  const settled = async () => {
    for (let last = await camera(), same = 0; ;) {
      await sleep(60);
      const now = await camera();
      same = now === last ? same + 1 : 0;
      if (same >= 5) return now;
      last = now;
    }
  };
  const zoom = async () => Number(/scale\(([\d.]+)\)/.exec(await camera())?.[1] ?? 1);
  /** 捏合（带 ctrl 的滚轮）到大约这个缩放；`point` 那一处停在原地。 */
  async function zoomTo(point, want) {
    for (let tries = 0; tries < 60; tries += 1) {
      const now = await zoom();
      if (Math.abs(now / want - 1) < 0.12) break;
      const delta = Math.max(-24, Math.min(24, -Math.log(want / now) * 100));
      await tab.call('Input.dispatchMouseEvent', { type: 'mouseWheel', ...point, deltaX: 0, deltaY: delta, modifiers: 2 });
      await settled();
    }
    assert.ok(Math.abs((await zoom()) / want - 1) < 0.2, `缩放到不了 ${want}：${await zoom()}`);
    await corners();
  }
  /** 白板卡里那张画布：多宽、用了几种颜色、画面的一个和。没画出来时是 null。 */
  const painted = (id) => ev(`(() => {
    const canvas = document.querySelector('#root [data-wb-id=${q(id)}] [data-wb-card-in] > *')?.shadowRoot?.querySelector('canvas[data-painted]');
    if (!canvas?.width) return null;
    const small = document.createElement('canvas');
    small.width = 120; small.height = 90;
    const context = small.getContext('2d', { willReadFrequently: true });
    context.drawImage(canvas, 0, 0, 120, 90);
    const data = context.getImageData(0, 0, 120, 90).data;
    const colors = new Set();
    let sum = 0;
    for (let n = 0; n < data.length; n += 4) {
      colors.add((data[n] >> 4) << 8 | (data[n + 1] >> 4) << 4 | data[n + 2] >> 4);
      sum = (sum * 31 + (data[n] >> 4) + (data[n + 1] >> 4) * 17 + (data[n + 2] >> 4) * 289) % 1000000007;
    }
    return { width: canvas.width, colors: colors.size, sum };
  })()`);
  const rect = (id) => ev(`(() => { const box = document.querySelector('#root [data-wb-id=${q(id)}]')?.getBoundingClientRect(); return box && { x: box.x, y: box.y }; })()`);
  /** iPhone 上划过（挪画布、拖手柄）以后四角藏着，停下也不自己回来；后面要点它们。 */
  const corners = async () => {
    if (IOS) await ev('window.__codaArtifacts?.chrome?.motion.tapped()');
  };
  /** 元素左上角往里 (dx, dy)（白板上的长度）那一点，不在眼前就先把画布挪过去。小卡、大卡左上角一样，所以两种都认。 */
  async function inBox(id, dx, dy) {
    for (let tries = 0; ; tries += 1) {
      const [box, z, size] = [await until(`画出 ${id}`, () => rect(id)), await zoom(), await ev('({ w: innerWidth, h: innerHeight })')];
      const point = { x: box.x + dx * z, y: box.y + dy * z };
      if (point.x >= 24 && point.x <= size.w - 24 && point.y >= 80 && point.y <= size.h - 110) return point;
      assert.ok(tries < 5, `${id} 挪不进眼前：${q(point)}`);
      await tab.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 6, y: size.h / 2, deltaX: point.x - size.w / 2, deltaY: point.y - size.h / 2 });
      await settled();
      await corners();
    }
  }
  // 左上写文件名的地方，小卡、大卡都有；靠下的地方只有大卡有。
  const NAME = [100, 28];
  const LOW = [240, 250];
  const twice = async (point) => {
    await click(point);
    await click(point);
  };
  const double = async (id) => twice(await inBox(id, ...NAME));
  /** 单击大卡里靠下的地方：只选中。 */
  const select = async (id) => click(await inBox(id, ...LOW));
  const nowAt = async (want) => {
    await until(`换到 ${want}（现在 ${await path()}）`, async () => (await path()) === want, 20_000);
  };
  const onBoard = async (want = BOARD) => {
    await nowAt(want);
    await until('白板画出来', drawn, 20_000);
    await settled();
  };
  /** 同一页里换一块白板。 */
  const go = async (want) => {
    await tab.evaluate(`document.getElementById('view').contentWindow.postMessage(${q({ codaView: 'event', name: 'context', value: { session: SESSION, args: { path: want } } })}, '*')`);
    await onBoard(want);
  };
  /** 回到 `want`：一份文件一个标签，退回去就是人点了它的标签；这个台子照旧客户端办，是给这一页换打开参数。 */
  const back = (want) => tab.evaluate(`document.getElementById('view').contentWindow.postMessage(${q({ codaView: 'event', name: 'context', value: inPlace(SESSION, { args: { file: { path: want } } }) })}, '*')`);
  /** 进去再回来，白板的镜头一点没动。要点的那一处先挪到眼前，再记镜头。 */
  async function thereAndBack(id, spot, enter, want, board = BOARD) {
    const point = await inBox(id, ...spot);
    const before = await settled();
    await enter(point);
    await nowAt(want);
    await back(board);
    await onBoard(board);
    assert.equal(await camera(), before, '返回以后镜头动了');
  }
  const toast = () => ev("[...document.querySelectorAll('[data-toast]')].map((node) => node.innerText).join(' | ')");
  const fileId = (await buffer.open({ session: SESSION, path: BOARD })).id;
  const element = async (id) => (await buffer.snapshot(fileId)).documents.find((one) => one.path === `elements/${id}`)?.data;
  const sized = (id, what, test) => until(`${id} ${what}`, async () => {
    const one = await element(id);
    return test(one) && one;
  });
  /** 另摆一块板（给个别步骤用），回答它相对工作目录的路径。 */
  const boardOf = async (name, items) => {
    await writeFile(at(name), q({ format: 'open-artifacts-whiteboard', version: 1, title: name, items }));
    return `${DIR}/${name}`;
  };
  const link = (id, x, y, href, size = { w: 480, h: 360 }) => ({ type: 'link', id, x, y, ...size, href });
  async function drag(from, dx, dy) {
    const points = Array.from({ length: 9 }, (_, n) => ({ x: from.x + (dx * n) / 8, y: from.y + (dy * n) / 8 }));
    if (IOS) {
      await tab.call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [points[0]] });
      for (const point of points.slice(1)) await tab.call('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point] });
      await tab.call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      const mouse = (type, point, buttons) => tab.call('Input.dispatchMouseEvent', { type, ...point, button: 'left', buttons, clickCount: 1 });
      await mouse('mousePressed', points[0], 1);
      for (const point of points.slice(1)) await mouse('mouseMoved', point, 1);
      await mouse('mouseReleased', points.at(-1), 0);
    }
    await corners();
  }
  /** 右键；iPhone 上是长按。 */
  async function hold(point) {
    if (IOS) {
      await tab.call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
      await sleep(900);
      await tab.call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else for (const type of ['mousePressed', 'mouseReleased']) await tab.call('Input.dispatchMouseEvent', { type, ...point, button: 'right', buttons: type === 'mousePressed' ? 2 : 0, clickCount: 1 });
  }
  const shot = async (name) => {
    if (!SHOTS) return;
    await mkdir(SHOTS, { recursive: true });
    await writeFile(join(SHOTS, `${IOS ? 'ios' : 'mac'}-${name}.png`), await tab.screenshot());
  };

  // ---- 步骤 ----
  const failed = [];
  const waiting = [];
  let passed = 0;
  async function step(name, needs, work) {
    if (!ONLY.some((one) => name.startsWith(one))) return;
    const left = needs.filter((one) => WAITING[one]);
    if (left.length > 0 && !ALL) return void waiting.push(`${name}（${left.map((one) => WAITING[one]).join('；')}）`);
    const began = Date.now();
    try {
      // 上一步没过时可能停在别处：每一步都从检验白板开始。
      if ((await path()) !== BOARD) await go(BOARD);
      await chrome.during(work());
      passed += 1;
      console.log(`✓ ${name}（${Date.now() - began} 毫秒）`);
    } catch (error) {
      failed.push(name);
      console.log(`✗ ${name}\n  ${error.message}`);
      await shot(`没过-${failed.length}`);
      if (chrome.lost) throw chrome.lost;
    }
  }

  try {
    await onBoard();
    await step('打开：指着文件的六张卡都在', [], async () => {
      const ids = await ev("[...document.querySelectorAll('#root [data-wb-id]')].map((node) => node.dataset.wbId)");
      for (const id of ['c2', 'c4', 'c6', 'c8', 'c10', 'c12']) assert.ok(ids.includes(id), `少了 ${id}：${ids}`);
      await shot('打开');
    });

    await step('里面：文档、网页、白板看得到，坏的三张各说一句', ['卡'], async () => {
      await inBox('c2', 240, 180);
      const doc = await cards.state('c2', ['still']);
      assert.match(doc.inside, /开头的记号/);
      assert.doesNotMatch(doc.inside, /末尾的记号/);
      await inBox('c4', 240, 180);
      await cards.state('c4', ['live'], 20_000);
      await inBox('c6', 240, 180);
      await cards.state('c6', ['still']);
      await until('白板卡画出来', async () => (await painted('c6'))?.colors > 8);
      for (const id of ['c8', 'c10', 'c12']) {
        await inBox(id, 240, 180);
        assert.ok((await cards.state(id, ['none'])).why, `${id} 没说为什么`);
      }
    });

    await step('看了等于没打开：只登记了白板自己，几份文件没动过', ['卡'], async () => {
      await inBox('c2', 240, 180);
      await cards.state('c2', ['still']);
      await inBox('c4', 240, 180);
      await cards.state('c4', ['live'], 20_000);
      // 挪远，网页收掉以后再核对。
      await tab.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 6, y: 300, deltaX: 6000, deltaY: 0 });
      await until('网页收掉', async () => (await cards.card('c4'))?.state !== 'live');
      assert.deepEqual(await readdir(join(state, 'files')), [fileId]);
      assert.deepEqual(await stamps(), untouched);
    });

    await step('改文档，卡片跟着变', ['卡'], async () => {
      await inBox('c2', 240, 180);
      const before = await cards.state('c2', ['still']);
      const text = await readFile(at('说明.md'), 'utf8');
      try {
        // 元数据后面紧跟着又是两条线夹着的字：那是正文，和打开时一样看得到。
        await writeFile(at('说明.md'), `---\n作者: 甲\n---\n---\n改过的记号\n---\n\n${text}`);
        const { inside } = await cards.changed('c2', before.rev, 30_000);
        assert.match(inside, /改过的记号/);
        assert.doesNotMatch(inside, /作者/);
      } finally {
        await writeFile(at('说明.md'), text);
      }
    });

    await step('白板卡：画出里面的字，放大了按新大小重画，文件改了跟着换', ['卡', '产物'], async () => {
      const at6 = await inBox('c6', 240, 180);
      await cards.state('c6', ['still']);
      const first = await until('画出来', async () => {
        const now = await painted('c6');
        return now?.colors > 8 && now;
      });
      const before = await zoom();
      await zoomTo(at6, before * 1.6);
      await until(`按放大后的大小重画（原来 ${first.width}）`, async () => (await painted('c6'))?.width > first.width * 1.3);
      await zoomTo(await inBox('c6', 240, 180), before);
      const inner = at('另一块.board.json');
      const text = await readFile(inner, 'utf8');
      const then = await cards.state('c6', ['still']);
      try {
        await writeFile(inner, text.replace('"items": [', '"items": [{"type":"shape","id":"new1","kind":"rect","x":0,"y":400,"w":460,"h":200,"color":"red","fill":"solid","text":"新添的一块"},'));
        await cards.changed('c6', then.rev, 30_000);
        await until('画的是改过的', async () => {
          const now = await painted('c6');
          return now?.sum !== undefined && now.sum !== first.sum;
        });
      } finally {
        await writeFile(inner, text);
      }
    });

    await step('卡画得窄又选中着时，卡角不画「打开」', ['卡', '产物'], async () => {
      const opens = () => ev(`Boolean(document.querySelector('[data-wb-id="c6"] [data-wb-card-open]'))`);
      await select('c6');
      await until('选中时卡角有「打开」', opens);
      const before = await zoom();
      // 480 宽的卡画成 120 到 200 像素之间。
      await zoomTo(await inBox('c6', 240, 180), 0.34);
      await until('窄了以后卡角没有「打开」', async () => !(await opens()));
      await ui.escape();
      await until('不选中时还在', opens);
      await zoomTo(await inBox('c6', 240, 180), before);
    });

    await step('收成小卡、看里面、拉大，各是一步撤销', ['产物'], async () => {
      const was = await sized('c2', '是大卡', (one) => one.w === 480 && one.h === 360);
      await select('c2');
      await ui.pop('shrink-card');
      await sized('c2', '收成小卡', (one) => one.w === undefined && one.h === undefined);
      await ui.pop('look-inside');
      await sized('c2', '拉回 480×360', (one) => one.w === 480 && one.h === 360);
      const z = await zoom();
      await drag(await cards.spot('#root .wb-handle[data-handle="se"]'), 120 * z, 90 * z);
      const bigger = await sized('c2', '拉大', (one) => one.w > 560 && one.h > 420);
      await ui.pop('shrink-card');
      await sized('c2', '再收', (one) => one.w === undefined);
      for (const [what, want] of [['撤销收小', bigger], ['撤销拉大', was], ['撤销看里面', {}], ['撤销第一次收小', was]]) {
        await ui.bar('undo');
        await sized('c2', what, (one) => one.w === want.w && one.h === want.h);
      }
    });

    await step('网页卡：双击进去，点一下变字', ['卡'], async () => {
      await inBox('c4', 240, 180);
      await cards.state('c4', ['live'], 20_000);
      await ev("window.__samples = []; addEventListener('message', (event) => event.data?.sample && __samples.push(event.data.sample))");
      await double('c4');
      // 框刚接鼠标：浏览器按上一帧派发，同一瞬间就点会落在白板上。人点不了这么快，等画面出过两帧。
      await cards.spot('[data-wb-id="c4"] [data-wb-card-in] iframe');
      await ev('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done))))');
      await cards.tap('[data-wb-id="c4"] [data-wb-card-in] iframe');
      await until('网页里说点过了', () => ev("window.__samples.includes('点过了')"));
      await ui.escape();
    });

    await step('双击进文档，返回后镜头没动', [], () => thereAndBack('c2', NAME, twice, `${DIR}/说明.md`));
    await step('双击进白板，返回后镜头没动', [], () => thereAndBack('c6', NAME, twice, `${DIR}/另一块.board.json`));

    await step('选中条的「打开」进网页，返回后镜头没动', ['产物'], () => thereAndBack('c4', LOW, async (point) => {
      await click(point);
      await ui.pop('open');
    }, `${DIR}/小样.html`));

    await step('卡上的「打开」进网页，返回后镜头没动', ['卡'], () => thereAndBack('c4', LOW, async (point) => {
      await click(point);
      await cards.press('c4', 'open');
    }, `${DIR}/小样.html`));

    const photo = `${DIR}/照片.jpg`;
    /** 卡里那张图：长边多少点、摆法、底色；没有时 null。 */
    const shownPhoto = (id) => ev(`(() => {
      const image = document.querySelector('#root [data-wb-id=${q(id)}] [data-wb-card-in] > *')?.shadowRoot?.querySelector('img');
      if (!image?.complete || !image.naturalWidth) return null;
      const box = image.getBoundingClientRect(), room = image.closest?.('*') && image.getRootNode().host.getBoundingClientRect(), style = getComputedStyle(image);
      return { side: Math.max(image.naturalWidth, image.naturalHeight), w: image.naturalWidth, h: image.naturalHeight, fit: style.objectFit, ground: style.backgroundColor,
        inside: box.width <= room.width + 1 && box.height <= room.height + 1, src: image.src };
    })()`);
    const photoOn = (id, what = '画出照片', test = () => true) => until(`${id} ${what}`, async () => {
      const one = await shownPhoto(id);
      return one && test(one) && one;
    }, 30_000);
    const paper = () => ev("(() => { const probe = document.createElement('i'); probe.style.background = 'var(--wb-paper)'; document.querySelector('#root .wb-surface').append(probe); const color = getComputedStyle(probe).backgroundColor; probe.remove(); return color; })()");
    const asked = (path) => net.faces.filter((one) => one.path === path).map(({ width, height }) => Math.max(width, height));
    await writeFile(at('照片.jpg'), await landscape(3000, 2250, 1));
    await writeFile(at('竖的.jpg'), await landscape(900, 1200, 2));
    await writeFile(at('坏照片.jpg'), '这不是一张图');

    await step('照片：小卡和大卡都在，右键有「看里面」；大卡里是整张照片，画不了的只写文件名和一句话', ['卡'], async () => {
      const board = await boardOf('照片.board.json', [link('q1', 0, 0, '照片.jpg', {}), link('q2', 0, 120, '照片.jpg'), link('q3', 520, 120, '竖的.jpg'), link('q4', 0, 540, '坏照片.jpg'), link('q5', 320, 0, '说明.md', {})]);
      await go(board);
      for (const id of ['q5', 'q1']) {
        await hold(await inBox(id, ...NAME));
        const rows = await until(`${id} 的右键那一层开了`, async () => {
          const text = await ev(`document.querySelector('.ca-chrome [data-layer="menu"]')?.innerText ?? ''`);
          return /^打开 /m.test(text) && text;
        });
        assert.ok(rows.includes('看里面'), `${id} 的右键：${rows}`);
        await click({ x: IOS ? 90 : 1000, y: 760 }); // 点空白处收起来
        await until('右键那一层收了', async () => !(await ui.has('.ca-chrome [data-layer]')));
        await corners();
      }
      await inBox('q2', 240, 180);
      const wide = await photoOn('q2');
      assert.deepEqual([wide.fit, wide.inside, wide.ground === await paper()], ['contain', true, true], q(wide));
      assert.ok(Math.abs(wide.w / wide.h - 4 / 3) < 0.01, `没按原来的样子：${wide.w}×${wide.h}`);
      await inBox('q3', 240, 180);
      const tall = await photoOn('q3');
      assert.ok(Math.abs(tall.w / tall.h - 3 / 4) < 0.01, `竖的：${tall.w}×${tall.h}`);
      await inBox('q4', 240, 180);
      assert.match((await cards.state('q4', ['none'])).why, /图/);
      assert.equal(await ev("document.querySelector('#root [data-wb-id=\"q4\"] .wb-file-name').textContent"), '坏照片.jpg');
      if (!SHOTS) return;
      const alone = async (name, items, ready) => {
        await go(await boardOf(`${name}.board.json`, items));
        await ready();
        await sleep(2600); // 缩放的提示、刚开板的东西收掉再拍
        await shot(`照片-${name}`);
      };
      await alone('小卡', [link('s1', 0, 0, '照片.jpg', {}), link('s2', 0, 90, '竖的.jpg', {})], () => cards.card('s1'));
      await alone('拉大', [link('s1', 0, 0, '照片.jpg'), link('s2', 0, 390, '竖的.jpg')], () => photoOn('s2'));
      await alone('画不了', [link('s1', 0, 0, '坏照片.jpg')], () => cards.state('s1', ['none']));
    });

    await step('照片：从最小一档放大，每一档要一张清楚的、只要一次，缩回去不再要', ['卡'], async () => {
      const board = await boardOf('放大.board.json', [link('z1', 0, 0, '照片.jpg')]);
      await go(board);
      const ratio = await ev('devicePixelRatio');
      // 卡在屏幕上窄于 120 只写名字、不要图，所以三倍屏（手机）没有 256 那一档。
      const sides = [256, 512, 1024, 2048].filter((side) => side >= 120 * ratio);
      // 从最小那一档看起，每一档才都走得到：先缩小，换走再回来（镜头是记着的），这时卡片从头要图。
      await zoomTo(await inBox('z1', 20, 20), sides[0] * 0.9 / ratio / 480);
      await go(`${DIR}/照片.board.json`);
      net.faces.length = 0;
      await go(board);
      const got = [(await photoOn('z1')).side];
      for (const side of sides.slice(1)) {
        const last = side === sides.at(-1);
        const held = last && SHOTS ? net.holdFace() : null;
        await zoomTo(await inBox('z1', 240, 270), side * 0.9 / ratio / 480);
        if (held) {
          await until('换大的那一次扣住了', () => held.taken);
          await sleep(2600);
          await shot('照片-放大-刚放大');
          held.release();
        }
        got.push((await photoOn('z1', `换成 ${side}`, (one) => one.side === Math.min(side, 3000))).side);
      }
      assert.deepEqual(got, sides);
      assert.deepEqual(asked(`${DIR}/照片.jpg`), sides, `每一档要一次（${sides}）`);
      console.log(`    照片各档要的长边：${asked(`${DIR}/照片.jpg`)}`);
      await shot('照片-放大-换好');
      await zoomTo(await inBox('z1', 20, 20), 0.8);
      await sleep(900);
      assert.deepEqual(asked(`${DIR}/照片.jpg`), sides, '缩回去又要了');
    });

    await step('照片：改了文件，卡片跟着换；清掉画好的小样，回来时自己画回来', ['卡'], async () => {
      await go(`${DIR}/照片.board.json`);
      await inBox('q2', 240, 180);
      const before = await photoOn('q2');
      await writeFile(at('照片.jpg'), await landscape(3000, 2250, 3));
      const after = await photoOn('q2', '换成新的那张', (one) => one.src !== before.src);
      const rev = await ev("document.querySelector('#root [data-wb-id=\"q2\"]').dataset.wbCardRev");
      // 在图片里改一笔（和编辑器、助手走同一条写回文件的路），卡片也跟着换。
      await writeFile(at('改.jpg'), await landscape(1200, 900, 2));
      const edited = await boardOf('改图.board.json', [link('e1', 0, 0, '改.jpg')]);
      await go(edited);
      await inBox('e1', 240, 180);
      const first = await photoOn('e1');
      const wroteAt = (await stat(at('改.jpg'))).mtimeMs;
      const wrote = await mock.invoke(kindOf('write'), 'write', { file: `${DIR}/改.jpg`, writes: [{ op: 'set', path: 'layers/flip', data: { kind: 'adjust', name: '反相', adjust: { type: 'invert' } } }] }, SESSION);
      assert.equal(wrote.written, true, q(wrote));
      assert.ok((await stat(at('改.jpg'))).mtimeMs > wroteAt, '没写回文件');
      await photoOn('e1', '换成改过的', (one) => one.src !== first.src);
      await shot('照片-改一笔');
      await go(`${DIR}/照片.board.json`);
      await rm(join(state, 'made'), { recursive: true });
      await go(`${DIR}/放大.board.json`); // 换走再换回：这块板重新要卡面
      await go(`${DIR}/照片.board.json`);
      await inBox('q2', 240, 180);
      const back = await photoOn('q2', '清掉以后画回来');
      assert.equal(await ev("document.querySelector('#root [data-wb-id=\"q2\"]').dataset.wbCardRev"), rev);
      assert.equal(back.side, after.side);
      assert.ok((await readdir(join(state, 'made'))).length > 0);
    });

    await step('照片：小卡点一下只是选中、双击才进图片编辑器；大卡双击、卡上的「打开」也进，返回后镜头没动', ['卡'], async () => {
      const board = `${DIR}/照片.board.json`;
      await go(board);
      const drawnPhoto = () => until('照片画出来', () => ev('window.__codaArtifacts?.desk?.stage?.settled?.() === true').catch(() => false), 20_000);
      await thereAndBack('q1', NAME, async (point) => {
        await click(point); // 小卡点一下只是选中
        await sleep(700);
        assert.equal(await path(), board, '点一下就离开了白板');
        await twice(point);
        await nowAt(photo);
        await drawnPhoto();
      }, photo, board);
      await inBox('q2', 240, 180);
      await photoOn('q2');
      await thereAndBack('q2', LOW, twice, photo, board);
      await inBox('q2', 240, 180);
      await photoOn('q2');
      await thereAndBack('q2', LOW, async (point) => {
        await click(point);
        // 手机上这张卡画得窄，选中时卡角不画「打开」，走选中条那一颗。
        await (IOS ? ui.pop('open') : cards.press('q2', 'open'));
        await nowAt(photo);
        await drawnPhoto();
        // 一份文件一个标签：没有「开着的几份」，名字前面也没有 ‹。
        await ui.click('.ca-chrome .cc-tl [data-opens="name"]');
        await until('那一层开了', () => ui.has('.ca-chrome [data-layer="name"] [data-id="browse"]'));
        assert.deepEqual([await ui.has('.ca-chrome [data-layer="name"] [data-id="opened"]'), await ui.has('.ca-chrome [data-action="back"]')], [false, false]);
        await ui.click('.ca-chrome .cc-tl [data-opens="name"]');
      }, photo, board);
    });

    await step('照片：和文档卡、网页卡摆在一起', ['卡'], async () => {
      const board = await boardOf('一起.board.json', [link('m1', 0, 0, '照片.jpg'), link('m2', 510, 0, '说明.md'), link('m3', 0, 390, '小样.html'), link('m4', 510, 390, '竖的.jpg')]);
      await go(board);
      await zoomTo(await inBox('m1', 20, 20), IOS ? 0.3 : 0.75);
      await photoOn('m1');
      await photoOn('m4');
      await cards.state('m2', ['still']);
      await cards.state('m3', ['live', 'still'], 20_000);
      await sleep(600);
      await shot('照片-一起');
    });

    await step('照片：三十张摆在一块板上，都画得出来，拖着走不报错', ['卡'], async () => {
      const names = Array.from({ length: 30 }, (_, n) => `一组-${String(n + 1).padStart(2, '0')}.jpg`);
      for (const [n, name] of names.entries()) await writeFile(at(name), await landscape(1600, 1200, n + 10));
      const board = await boardOf('三十张.board.json', names.map((name, n) => link(`t${n}`, (n % 6) * 260, Math.floor(n / 6) * 200, name, { w: 240, h: 180 })));
      await go(board);
      await zoomTo(await inBox('t0', 20, 20), IOS ? 0.52 : 0.72);
      const count = () => ev("[...document.querySelectorAll('#root [data-wb-card-state=\"still\"]')].length");
      const near = await until('眼前的都画出来', async () => {
        const [still, waiting] = [await count(), await ev("[...document.querySelectorAll('#root [data-wb-card-state=\"wait\"]')].length")];
        return still > 0 && still;
      }, 30_000);
      const size = await ev('({ w: innerWidth, h: innerHeight })');
      for (let n = 0; n < 12; n += 1) await tab.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 6, y: size.h / 2, deltaX: n < 6 ? 120 : -120, deltaY: n % 2 ? 40 : -40 });
      await settled();
      await until('停下以后眼前的画齐', async () => (await count()) >= Math.min(near, 4), 30_000);
      await shot('照片-三十张');
    });

    await step('文档里点指着照片的链接：进图片编辑器，返回还停在原来那一段', [], async () => {
      await writeFile(at('照片.jpg'), await landscape(1200, 900, 1));
      const filler = (from) => Array.from({ length: 60 }, (_, n) => `铺开的第 ${from + n} 段。`).join('\n\n');
      await writeFile(at('带照片.md'), `# 带照片的\n\n${filler(1)}\n\n看[这张照片](照片.jpg)。\n\n${filler(61)}\n`);
      const doc = `${DIR}/带照片.md`;
      await tab.evaluate(`document.getElementById('view').contentWindow.postMessage(${q({ codaView: 'event', name: 'context', value: { session: SESSION, args: { path: doc } } })}, '*')`);
      await nowAt(doc);
      /** 那条链接现在在哪、它那一页滚了多少；`by`：先滚这么多。 */
      const seen = (by = 0) => ev(`(() => {
        const link = [...document.querySelectorAll('#root a')].find((node) => node.textContent === '这张照片');
        let page = link?.parentElement;
        while (page && !(page.scrollHeight > page.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(page).overflowY))) page = page.parentElement;
        if (!page) return null;
        page.scrollTop += ${by};
        const box = link.getBoundingClientRect();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2, top: Math.round(page.scrollTop) };
      })()`);
      const first = await until('预览里有那条链接', () => seen());
      await seen(Math.round(first.y - 380));
      await sleep(300);
      await corners();
      const link = await seen();
      assert.ok(link.top > 500 && link.y > 200 && link.y < 560, `没滚到眼前：${q(link)}`);
      await click(link);
      await nowAt(`${DIR}/照片.jpg`);
      await until('照片画出来', () => ev('window.__codaArtifacts?.desk?.stage?.settled?.() === true').catch(() => false), 20_000);
      await back(doc);
      await nowAt(doc);
      await until(`回到原来那一段（${q(link)}）`, async () => {
        const now = await seen();
        return now && Math.abs(now.top - link.top) <= 2 && Math.abs(now.y - link.y) <= 2;
      });
    });

    await step('中文、空格编码的路径加 #标题，停在那一节', [], async () => {
      const filler = Array.from({ length: 60 }, (_, n) => `铺开的第 ${n + 1} 段。`).join('\n\n');
      await mkdir(at('资料'), { recursive: true });
      await writeFile(at('资料/发布 说明.md'), `# 发布说明\n\n${filler}\n\n## 那一节\n\n到了。\n\n${filler}\n`);
      const board = await boardOf('路径.board.json', [link('p1', 0, 0, ['资料', '发布 说明.md'].map(encodeURIComponent).join('/') + `#${encodeURIComponent('那一节')}`)]);
      await go(board);
      await double('p1');
      await nowAt(`${DIR}/资料/发布 说明.md`);
      await until('那一节在眼前', async () => {
        const top = await ev(`[...document.querySelectorAll('h2, .cm-line')].find((node) => node.textContent.includes('那一节') && node.getClientRects().length)?.getBoundingClientRect().top ?? null`);
        return top !== null && top >= 0 && top < 260;
      });
    });

    let refused = null;
    await step('指到外面的软链接打不开，停在原处', [], async () => {
      await double('c10');
      refused = await until('说了打不开', async () => (await toast()) || null);
      assert.match(refused, /工作目录/);
      assert.equal(await path(), BOARD);
    });

    await step('指到外面的软链接：卡上和打开时说同一句', ['卡'], async () => {
      await inBox('c10', 240, 180);
      const { why } = await cards.state('c10', ['none']);
      assert.ok(refused, '打开时那一句还没有：先跑上一步（--only=指到外面）');
      assert.ok(refused.includes(why), `卡上：${why}；打开时：${refused}`);
    });

    await step('晚到的旧结果不盖现在的，走了的卡不挂回来', ['卡'], async () => {
      const original = await readFile(at('说明.md'), 'utf8');
      const board = await boardOf('晚到.board.json', [link('t1', 0, 0, '说明.md'), link('t2', 520, 0, `说明.md#${encodeURIComponent('最后一节')}`)]);
      const held = net.holdFace();
      try {
        await go(board);
        await until('扣到第一份回答', () => held.taken);
        const id = (await buffer.open({ session: SESSION, path: board })).id;
        await buffer.write(id, [{ op: 'delete', path: 'elements/t2' }], { actor: 'agent', session: SESSION });
        await rename(at('说明.md'), at('说明-旧.md'));
        await writeFile(at('说明.md'), '# 新的一份\n\n重建的记号。\n');
        await ui.look(1);
        await ui.back();
        held.release();
        await until('画的是重建的那份', async () => (await cards.card('t1'))?.inside?.includes('重建的记号'), 30_000);
        assert.equal(await cards.card('t2'), null, '移走的卡又挂上来了');
      } finally {
        held.release();
        net.held = null;
        await rm(at('说明-旧.md'), { force: true });
        await writeFile(at('说明.md'), original);
      }
    });

    await step(`同时最多跑 ${LIVE} 张网页，多出的那张点一下换它跑`, ['卡'], async () => {
      const names = Array.from({ length: LIVE + 1 }, (_, n) => `网页${n + 1}.html`);
      for (const name of names) await cp(at('小样.html'), at(name));
      const columns = IOS ? 1 : 3;
      const board = await boardOf('很多网页.board.json', names.map((name, n) => link(`w${n + 1}`, (n % columns) * 340, Math.floor(n / columns) * 260, name, { w: 320, h: 240 })));
      await go(board);
      const ids = names.map((_, n) => `w${n + 1}`);
      const running = async () => (await cards.cards()).filter((one) => one.state === 'live').map((one) => one.id);
      const left = await until(`${LIVE} 张在跑、一张静着`, async () => {
        const all = await cards.cards();
        const idle = all.filter((one) => one.state === 'still' && one.run);
        return all.length === ids.length && (await running()).length === LIVE && idle.length === 1 && idle[0];
      }, 30_000);
      await cards.press(left.id, 'run');
      await cards.state(left.id, ['live'], 20_000);
      await until('同时跑的还是那么多', async () => (await running()).length === LIVE);
    });

    // ---- 双击网页大卡：人要进去，不管它这时走到哪一步 ----
    /** 收按键的网页：收到什么键告诉外面一声，带着自己的名字。 */
    const keyed = (name) => `<!doctype html><meta charset="utf-8"><title>${name}</title><h1>${name}</h1><script>addEventListener('keydown', (event) => parent.postMessage({ sample: '${name} ' + event.key }, '*'))</script>`;
    const press = async (key) => {
      for (const type of ['keyDown', 'keyUp']) await tab.call('Input.dispatchKeyEvent', { type, key, code: `Key${key.toUpperCase()}`, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0), ...(type === 'keyDown' ? { text: key } : {}) });
    };
    const listen = () => ev("(window.__samples = [], window.__listens ??= (addEventListener('message', (event) => event.data?.sample && __samples.push(event.data.sample)), true))");
    /** 按一个键，进了 `name` 那一张。 */
    const typesInto = async (name, key) => {
      await press(key);
      await until(`按键进了${name}`, () => ev(`window.__samples.includes(${q(`${name} ${key}`)})`), 15_000);
    };
    const inFrame = () => ev("document.activeElement?.tagName === 'IFRAME'");
    /** 摆一块只有这几张网页的板，卡片依次是 p1、p2……；回答它的路径。 */
    async function pagesBoard(name, pages) {
      const columns = IOS ? 1 : 3;
      for (const page of pages) await writeFile(at(`${page}.html`), keyed(page));
      return boardOf(`${name}.board.json`, pages.map((page, n) => link(`p${n + 1}`, (n % columns) * 340, Math.floor(n / columns) * 260, `${encodeURIComponent(page)}.html`, { w: 320, h: 240 })));
    }

    await step('候补的网页双击一次：换它跑，露出来键盘就在里面', ['卡'], async () => {
      const pages = Array.from({ length: LIVE + 1 }, (_, n) => `候补${n + 1}`);
      await go(await pagesBoard('候补', pages));
      await listen();
      const left = await until(`${LIVE} 张在跑、一张静着`, async () => {
        const all = await cards.cards();
        const idle = all.filter((one) => one.state === 'still' && one.run);
        return all.filter((one) => one.state === 'live').length === LIVE && idle.length === 1 && idle[0];
      }, 30_000);
      await double(left.id);
      await cards.state(left.id, ['live'], 20_000);
      await until('键盘到了框里', inFrame, 15_000);
      await typesInto(pages[left.id.slice(1) - 1], 'a');
      await ui.escape();
    });

    await step('卡面扣着时双击：留在白板上，放行以后跑起来，键盘在里面', ['卡'], async () => {
      const held = net.holdFace();
      try {
        await go(await pagesBoard('扣卡面', ['扣着的']));
        await listen();
        await until('扣到卡面的回答', () => held.taken);
        await double('p1');
        await sleep(300);
        assert.deepEqual([await path(), await toast()], [`${DIR}/扣卡面.board.json`, ''], '离开了白板');
        assert.equal((await cards.card('p1')).state, 'wait');
        held.release();
        await cards.state('p1', ['live'], 20_000);
        await until('键盘到了框里', inFrame, 15_000);
        await typesInto('扣着的', 'b');
        assert.equal(await path(), `${DIR}/扣卡面.board.json`);
        await ui.escape();
      } finally {
        held.release();
        net.held = null;
      }
    });

    await step('起跑扣着时双击、回车都算：放行以后键盘在里面', ['卡'], async () => {
      for (const [name, enter] of [['扣起跑', () => double('p1')], ['扣起跑回车', async () => {
        await click(await inBox('p1', 160, 200));
        await tab.call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
        await tab.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
      }]]) {
        const held = net.hold(/^frames\/start$/);
        try {
          await go(await pagesBoard(name, ['慢的']));
          await listen();
          await until('扣到起跑的回答', () => held.taken);
          await enter();
          await sleep(300);
          assert.equal(await inFrame(), false);
          held.release();
          await cards.state('p1', ['live'], 20_000);
          await until('键盘到了框里', inFrame, 15_000);
          await typesInto('慢的', 'c');
          assert.equal(await path(), `${DIR}/${name}.board.json`);
          await ui.escape();
        } finally {
          held.release();
          net.held = null;
        }
      }
    });

    await step('双击以后去写批注：露出来也不抢光标', ['卡'], async () => {
      const held = net.hold(/^frames\/start$/);
      try {
        await go(await pagesBoard('写批注', ['等着的']));
        await listen();
        await until('扣到起跑的回答', () => held.taken);
        await double('p1');
        await ui.pop('say');
        // 写批注的框在影子里，光标要一层层往里认。
        const writing = () => ev("(() => { let on = document.activeElement; while (on?.shadowRoot?.activeElement) on = on.shadowRoot.activeElement; return on?.matches('textarea') ? on.value : on?.isContentEditable ? on.textContent : null; })()");
        await until('光标在写批注的地方', async () => (await writing()) === '');
        held.release();
        await cards.state('p1', ['live'], 20_000);
        await sleep(300);
        await tab.call('Input.insertText', { text: '看这里' });
        assert.equal(await writing(), '看这里');
        assert.deepEqual(await ev('window.__samples'), []);
        await ui.escape();
      } finally {
        held.release();
        net.held = null;
      }
    });

    await step('双击以后卡面说读不了：不离开白板，再双击一次才去开', ['卡'], async () => {
      const board = await pagesBoard('读不了', ['没了的']);
      await rm(at('没了的.html'));
      const held = net.holdFace();
      try {
        await go(board);
        await until('扣到卡面的回答', () => held.taken);
        await double('p1');
        held.release();
        assert.match((await cards.state('p1', ['none'])).why, /没有这个文件/);
        await sleep(800);
        assert.deepEqual([await path(), await toast()], [`${DIR}/读不了.board.json`, ''], '迟到地去开了链接');
        await double('p1');
        await until('这回去开了，说打不开', toast);
      } finally {
        held.release();
        net.held = null;
      }
    });

    await step('停下的网页划走再回来：不占名额，别的都跑着；点「重新运行」、按回车都跑得起来', ['卡'], async () => {
      const others = Array.from({ length: LIVE }, (_, n) => `别的${n + 1}`);
      const board = await pagesBoard('停下的', ['抢键盘', ...others]);
      // 在它里面按一下 g，它就开始反复把键盘要回去（人没动过手的网页，浏览器不让它抢）。
      await writeFile(at('抢键盘.html'), `${keyed('抢键盘')}<input id="i"><script>addEventListener('keydown', (event) => event.key === 'g' && setInterval(() => { window.focus(); i.focus(); }, 120))</script>`);
      await go(board);
      const stopped = () => ev(`Boolean(document.querySelector('[data-wb-id="p1"] .pf-stopped'))`);
      const running = async () => (await cards.cards()).filter((one) => one.state === 'live').map((one) => one.id).sort();
      const allRun = () => until(`别的 ${LIVE} 张都在跑`, async () => q(await running()) === q(others.map((_, n) => `p${n + 2}`)), 30_000);
      /** 点进去再出来，等它抢到被停。在跑、在等名额都一样：双击就进（iPhone 上头一张和末一张离中间一样远，谁先跑不一定）。 */
      const provoke = async () => {
        await double('p1');
        await until('键盘到了框里', inFrame, 20_000);
        await listen();
        await typesInto('抢键盘', 'g');
        await ui.escape();
        await until('抢了几次被停下', stopped, 20_000);
      };
      await provoke();
      await allRun();
      const wheel = (deltaX) => tab.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 6, y: 300, deltaX, deltaY: 0 });
      await wheel(6000);
      await until('都划走了，也收了', async () => (await ev(`document.querySelectorAll('[data-wb-card-in] iframe').length`)) === 0 && (await running()).length === 0);
      await sleep(1300); // 离开满一秒才算走（near.ts 的 LEAVE_MS）
      await wheel(-6000);
      await settled();
      await corners();
      await until('回来还是停着的', stopped);
      await allRun();
      assert.equal(await ev(`document.querySelector('[data-wb-id="p1"] .wb-file-foot')?.textContent ?? ''`), '', '停下的卡上又多说一句');
      await inBox('p1', 160, 120);
      await cards.tap('[data-wb-id="p1"] .pf-again');
      await provoke();
      await allRun();
      // 框在另一个进程里抢着键盘时被拆掉，Chrome 偶尔还把按键派给它，页面这边怎么点都收不到（二十来次里一次）；借别的框过一下才认回来。
      // 客户端里框和页面在同一个进程，没有这回事。
      await ev(`(async () => {
        const turn = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        document.querySelector('[data-wb-id="p2"] iframe').focus();
        await turn();
        document.querySelector('.wb-surface').focus();
        await turn();
        return true;
      })()`);
      await click(await inBox('p1', 160, 225));
      await tab.call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
      await tab.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
      await cards.state('p1', ['live'], 20_000);
      assert.equal(await path(), `${DIR}/停下的.board.json`, '去开链接了');
    });

    await step('断线时改了文件，连回来卡片是新的', ['卡'], async () => {
      await inBox('c2', 240, 180);
      const before = await cards.state('c2', ['still']);
      const text = await readFile(at('说明.md'), 'utf8');
      try {
        net.blocked = true;
        for (const stream of net.streams) stream.destroy();
        await writeFile(at('说明.md'), text.replace('开头的记号', '断线时改的记号'));
        net.blocked = false;
        assert.match((await cards.changed('c2', before.rev, 30_000)).inside, /断线时改的记号/);
      } finally {
        net.blocked = false;
        await writeFile(at('说明.md'), text);
      }
    });

    // ---- 文档卡里的图 ----
    const FENCE = (code) => `\`\`\`mermaid\n${code}\n\`\`\`\n`;
    const FLOW = (word) => `flowchart LR\n  a[${word}] --> b[后一步]`;
    const WIDE = `flowchart LR\n${Array.from({ length: 24 }, (_, n) => `  n${n}[第 ${n} 步要做的事] --> n${n + 1}[第 ${n + 1} 步要做的事]`).join('\n')}`;
    const HELD = '上次画到一半没画完，打开文档再画';
    /** 一张卡里的图：每一段是画出来了还是源码，图超出卡片多宽、头一格露没露着。 */
    const figures = (id) => ev(`(() => {
      const root = document.querySelector('[data-wb-id=${q(id)}] [data-wb-card-in] > *')?.shadowRoot;
      return root && [...root.querySelectorAll('.md-figure')].map((one) => {
        const svg = one.querySelector('svg');
        return { words: (svg?.querySelector('g.node') ?? one.querySelector('pre')).textContent.trim(), drawn: Boolean(svg), code: !one.querySelector('pre').hidden, said: one.querySelector('.md-figure-say')?.textContent ?? null,
          over: svg ? svg.clientWidth - one.clientWidth : 0, head: svg ? (([a, b]) => a.left >= b.left - 1 && a.right <= b.right + 1)([svg.querySelector('g.node'), one].map((el) => el.getBoundingClientRect())) : null };
      });
    })()`);
    const drew = (id, want, ms) => until(`${id} 的图：${want}`, async () => {
      const now = (await figures(id))?.map((one) => (one.drawn ? '图' : '码')).join('') ?? '';
      return now === want && figures(id);
    }, ms);
    const fetched = () => tab.requests.filter((url) => /mermaid|\/figures-|\/shelf-/.test(url)).length;

    await step('图：没有图的文档卡，画图的东西一样都不取，也不记账', ['卡'], async () => {
      await writeFile(at('没图.md'), `# 没图\n\n\`\`\`js\nlet a = 1;\n\`\`\`\n`);
      const board = await boardOf('没图.board.json', [link('n1', 0, 0, '没图.md'), link('n2', 520, 0, '说明.md')]);
      const [before, noted] = [fetched(), net.starts.filter((one) => one.each).length];
      await go(board);
      await cards.state('n1', ['still']);
      await sleep(1500);
      assert.deepEqual([fetched(), net.starts.filter((one) => one.each).length], [before, noted]);
    });

    await step('图：画出来，放不下的先缩、露着头一格；画不出来的照样是源码，别的卡不受影响；点在格子上只选中卡片', ['卡'], async () => {
      await writeFile(at('有图.md'), `# 有图\n\n${FENCE(FLOW('第一格'))}\n${FENCE(WIDE)}\n${FENCE('flowchart LR\n  a[没写完 -->')}\n后面的一段。\n`);
      await writeFile(at('也有图.md'), `# 也有图\n\n${FENCE(FLOW('别的卡'))}`);
      // 只有前一截的：截在图中间的那一段是源码。
      const long = `# 很长\n\n${FENCE(FLOW('前面的'))}\n${'铺一段字。'.repeat(1500)}\n\n${FENCE(FLOW('截掉的'))}`;
      await writeFile(at('很长.md'), long.replace('铺一段字。'.repeat(1500), '铺一段字。\n\n'.repeat(1130)).replace('截掉的]', `截掉的]\n${'  a --> c\n\n'.repeat(120)}`));
      const board = await boardOf('有图.board.json', [link('f1', 0, 0, '有图.md'), link('f2', 520, 0, '也有图.md'), link('f3', 0, 400, '很长.md'), link('f4', 520, 400, '小样.html')]);
      await go(board);
      const [small, wide, bad] = await drew('f1', '图图码', 20_000);
      assert.match(small.words, /第一格/);
      assert.ok(!small.code && !wide.code && bad.code && bad.said === null, q([small, wide, bad]));
      assert.ok(small.over <= 0 && small.head && wide.over > 0 && wide.head, `小的整张放得下，太宽的露着头一格：${q([small, wide])}`);
      if (!IOS) await drew('f2', '图');
      const third = await inBox('f3', 240, 180).then(() => until('很长的那份', async () => (await figures('f3'))?.[0]?.drawn && figures('f3'), 20_000));
      assert.ok(third.slice(1).every((one) => !one.drawn), q(third));
      await inBox('f4', 240, 180);
      await cards.state('f4', ['live'], 20_000);
      await inBox('f1', 240, 180);
      await drew('f1', '图图码');
      const spot = await ev(`(() => { const box = document.querySelector('[data-wb-id="f1"] [data-wb-card-in] > *').shadowRoot.querySelector('g.node').getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; })()`);
      await click(spot);
      await until('选中了卡片', () => ev(`document.querySelector('[data-wb-id="f1"]').hasAttribute('data-wb-picked')`));
      assert.equal(await ev(`document.querySelector('[data-wb-id="f1"] [data-wb-card-in] > *').shadowRoot.querySelectorAll('.md-ring').length`), 0);
      await shot('图');
      await ui.escape();
    });

    await step('图：别处改了字，画好的还是那一张，不重画；移开再回来也是', ['卡'], async () => {
      const board = `${DIR}/有图.board.json`;
      await go(board);
      await inBox('f1', 240, 180);
      await drew('f1', '图图码', 20_000);
      const node = (what) => ev(`(() => { const svg = document.querySelector('[data-wb-id="f1"] [data-wb-card-in] > *').shadowRoot.querySelector('svg'); ${what} })()`);
      await node('window.__svg = svg;');
      const { rev } = await cards.card('f1');
      const before = net.starts.length;
      await writeFile(at('有图.md'), (await readFile(at('有图.md'), 'utf8')).replace('后面的一段', '改过的一段'));
      await cards.changed('f1', rev, 30_000);
      await drew('f1', '图图码');
      assert.equal(await node('return svg === window.__svg;'), true);
      await tab.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 6, y: 300, deltaX: 6000, deltaY: 0 });
      await until('收掉了', async () => !(await figures('f1')));
      await inBox('f1', 240, 180);
      await drew('f1', '图图码');
      assert.equal(await node('return svg === window.__svg;'), true);
      assert.equal(net.starts.slice(before).filter((one) => one.each).length, 0, '没再记账');
    });

    await step('图：按着的时候不画，松开才画', ['卡'], async () => {
      await writeFile(at('等停.md'), '# 等停\n\n还没有图。\n');
      const board = await boardOf('等停.board.json', [link('w1', 0, 0, '等停.md')]);
      await go(board);
      const { rev } = await cards.state('w1', ['still']);
      // 按在空处不放，这时文件里多了一张图：卡片自己照换，图等着。
      const size = await ev('({ w: innerWidth, h: innerHeight })');
      const [x, y] = [size.w / 2, size.h - 150];
      if (IOS) await tab.call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      else await tab.call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
      await writeFile(at('等停.md'), `# 等停\n\n${FENCE(FLOW('等停下来'))}`);
      await cards.changed('w1', rev, 30_000);
      await sleep(1200);
      assert.equal((await figures('w1'))[0].drawn, false, '按着的时候画了');
      if (IOS) await tab.call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      else await tab.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
      await drew('w1', '图', 20_000);
    });

    await step('图：卡死过的，卡片和打开的文档都先不画；在文档里点着画好了，卡片也画', ['卡'], async () => {
      const [bad, good] = [FLOW('会卡死的'), FLOW('没事的')];
      const key = pageKey(`${bad}\n`); // 围栏里的字连最后那个换行
      await writeFile(at('卡过.md'), `# 卡过\n\n${FENCE(good)}\n${FENCE(bad)}`);
      const board = await boardOf('卡过.board.json', [link('h1', 0, 0, '卡过.md'), link('h2', 520, 0, '也有图.md')]);
      // 当成上次画到这一张、整页没了。
      const ledger = join(state, 'cards.json');
      const book = JSON.parse(await readFile(ledger, 'utf8').catch(() => '{"v":1,"runs":{},"stuck":{}}'));
      await writeFile(ledger, q({ ...book, stuck: { ...book.stuck, [key]: Date.now() } }));
      await go(board);
      const [, held] = await until('先不画的说了一句', async () => { const all = await figures('h1'); return all?.[1]?.said && all[0].drawn && all; }, 20_000);
      assert.deepEqual([held.drawn, held.code, held.said], [false, true, HELD]);
      if (!IOS) await drew('h2', '图', 20_000);
      await double('h1');
      await nowAt(`${DIR}/卡过.md`);
      const doc = () => ev(`[...document.querySelectorAll('.md-page > .md-preview .md-figure')].map((one) => ({ drawn: Boolean(one.querySelector('svg')), button: one.querySelector('.md-figure-say button')?.textContent ?? null }))`);
      await until('文档里也先不画那一张，另一张照画', async () => { const all = await doc(); return all.length === 2 && all[0].drawn && !all[1].drawn && all[1].button; }, 20_000);
      await cards.tap('.md-page > .md-preview .md-figure-say button');
      await until('点了就画', async () => (await doc())[1]?.drawn, 20_000);
      await sleep(900);
      await back(board);
      await onBoard(board);
      await drew('h1', '图图', 20_000);
      const mine = net.starts.filter((one) => one.each?.includes(key));
      assert.ok(mine.some((one) => one.each.length > 1) && mine.some((one) => one.each.length === 1), '卡片、文档记的是同一个指纹');
    });

    await step('人自己放一份文件：清单按格式画图标，照片放下是画得出的大卡，文档是小卡，各能撤销', ['卡'], async () => {
      // 新的几份，登记完就是「最近改过的」最上面那几行；放在白板外面的文件夹里，指过去要带 `..`。
      await mkdir(join(workspace, '放一放'), { recursive: true });
      const made = {
        md: '放一放/周会记录.md', html: '放一放/价格页.html', board: '放一放/发布流程.board.json', jpg: '放一放/风景.jpg',
      };
      await writeFile(join(workspace, made.md), '# 周会记录\n\n放上白板的那一份。\n');
      await writeFile(join(workspace, made.html), '<!doctype html><title>价格页</title><h1>价格</h1>');
      await writeFile(join(workspace, made.board), q({ format: 'open-artifacts-whiteboard', version: 1, title: '发布流程', items: [] }));
      await writeFile(join(workspace, made.jpg), await landscape(1200, 900, 5));
      for (const file of Object.values(made)) {
        await buffer.open({ session: SESSION, path: file });
        await sleep(15);
      }
      const board = await boardOf('放文件.board.json', [{ type: 'note', id: 'n1', x: 0, y: 0, color: 'yellow', text: '把资料放上来' }]);
      await go(board);
      const id = (await buffer.open({ session: SESSION, path: board })).id;
      const links = async () => (await buffer.snapshot(id)).documents.filter((one) => one.path.startsWith('elements/') && one.data.type === 'link').map((one) => ({ ...one.data, id: one.path.slice('elements/'.length) }));
      const layer = '.ca-chrome [data-layer="files"]';
      const rows = () => ev(`[...document.querySelectorAll(${q(`${layer} .cc-recent[data-path]`)})].map((row) => ({ path: row.dataset.path, icon: row.querySelector('svg path')?.getAttribute('d') ?? null }))`);
      const openFiles = async () => {
        if (IOS) await ui.open('add', '.cc-plus');
        await ui.click('.ca-chrome [data-opens="files"]');
        await until('「文件」那一层开了', () => ui.has(layer));
      };
      /** 放下一份以后：多出的那一个元素。 */
      const putNew = async (path) => {
        const before = new Set((await links()).map((one) => one.id));
        await ui.click(`${layer} .cc-recent[data-path=${q(path)}]`);
        const one = await until(`放下 ${path}`, async () => (await links()).find((each) => !before.has(each.id)));
        await until('放下以后那一层收了', async () => !(await ui.has(layer)));
        await until('放下就选中', async () => (await ui.popIds()).length > 0);
        return one;
      };
      const iconOn = (element, part) => until(`${element} 的图标`, () => ev(`document.querySelector(${q(`#root [data-wb-id="${element}"] ${part} svg path`)})?.getAttribute('d') ?? null`));

      await openFiles();
      const listed = await until('最近改过的列出来', async () => {
        const all = await rows();
        return Object.values(made).every((file) => all.some((row) => row.path === file)) && all;
      });
      const iconOf = Object.fromEntries(Object.entries(made).map(([kind, file]) => [kind, listed.find((row) => row.path === file).icon]));
      assert.ok(Object.values(iconOf).every(Boolean), `有的行没有图标：${q(iconOf)}`);
      assert.equal(new Set(Object.values(iconOf)).size, 4, `四种格式的图标该各不一样：${q(iconOf)}`);
      await shot('放文件-层');

      // 换了词、新的还没到：摆着的还是上一回搜到的，按 ↓ 再回车、点它，都放不下它；到了放新搜到的头一个。
      await ui.click(`${layer} input`);
      await inner.insert('价格');
      await until('只剩价格页', async () => (await rows()).map((row) => row.path).join() === made.html);
      const old = await ev(`(() => { const { x, y, width, height } = document.querySelector(${q(`${layer} .cc-recent[data-path]`)}).getBoundingClientRect(); return { x: x + width / 2, y: y + height / 2 }; })()`);
      const late = net.hold(/^files$/);
      await ev(`document.querySelector(${q(`${layer} input`)}).select()`);
      await inner.insert('发布');
      await until('新的那次问出去了', () => late.taken);
      for (const [name, code] of [['ArrowDown', 40], ['Enter', 13]]) for (const type of ['rawKeyDown', 'keyUp']) await tab.call('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: code });
      await click(old);
      await settled();
      assert.deepEqual([await links(), await ui.has(layer)], [[], true], '上一回搜到的放下去了');
      late.release();
      const [first] = await until('到了放新搜到的头一个', async () => { const all = await links(); return all.length > 0 && all; });
      assert.equal(first.href, `../${made.board}`);
      await until('放下以后那一层收了', async () => !(await ui.has(layer)));
      await ui.noLayer();
      await ui.bar('undo');
      await until('撤掉它', async () => (await links()).length === 0);
      await ui.noLayer();
      await openFiles();

      // 搜名字找到照片，放下是看得见画面的大卡。
      await ui.click(`${layer} input`);
      await inner.insert('风景');
      await until('只剩搜到的那一份', async () => {
        const all = await rows();
        return all.length === 1 && all[0].path === made.jpg;
      });
      await shot('放文件-搜');
      const photoCard = await putNew(made.jpg);
      assert.deepEqual([photoCard.w, photoCard.h], [480, 360]);
      assert.equal(photoCard.href, `../${made.jpg}`);
      await photoOn(photoCard.id);
      // 手机比大卡窄：画面要缩到整张看得见，卡本身不变小。
      await until('整张卡在屏幕里', () => ev(`(() => {
        const box = document.querySelector(${q(`#root [data-wb-id="${photoCard.id}"]`)}).getBoundingClientRect();
        return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight;
      })()`), 3000);
      assert.equal(await iconOn(photoCard.id, ''), iconOf.jpg, '照片卡的图标和清单里不一样');
      await shot('放文件-照片放下');

      // 文档放下是小卡，图标和清单里一样。
      await openFiles();
      const docCard = await putNew(made.md);
      assert.ok((docCard.h ?? 0) < 200, `文档该是小卡：${q(docCard)}`);
      assert.equal(await cards.card(docCard.id), null, '文档放下成了大卡');
      assert.equal(await iconOn(docCard.id, '.al-icon'), iconOf.md, '小卡的图标和清单里不一样');
      await shot('放文件-文档放下');

      // 左上「最近改过的」一样带图标。
      await ui.open('name', '.cc-tl');
      await until('左上列出来', () => ev(`(() => {
        const all = [...document.querySelectorAll('.ca-chrome [data-layer="name"] .cc-recent:not([data-id="opened"])')];
        return all.length === 3 && all.every((row) => row.querySelector('svg path'));
      })()`));
      await shot('放文件-左上');
      await ui.noLayer();

      // 两张各是一步撤销。
      await ui.bar('undo');
      await until('撤掉文档那一张', async () => (await links()).map((one) => one.id).join() === photoCard.id);
      await ui.noLayer();
      await ui.bar('undo');
      await until('撤掉照片那一张', async () => (await links()).length === 0);
      await ui.noLayer();
    });

    await step('页面里没有报错', [], async () => {
      assert.deepEqual(tab.problems.filter((one) => !/Failed to load resource|status of (404|503)/.test(one)), []);
    });
  } finally {
    console.log(`过 ${passed} 步，没过 ${failed.length} 步${failed.length > 0 ? `（${failed.join('、')}）` : ''}；没跑 ${waiting.length} 步`);
    for (const one of waiting) console.log(`  · ${one}`);
    await chrome.close();
    server.closeAllConnections();
    server.close();
    embeds.close();
    await buffer.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
  return failed.length;
}

process.exit(has('--fake') ? (await fake(), 0) : (await run()) > 0 ? 1 : 0);
