// 参数页（.tune）的测试台：真的插件模块和转发口、真的视图、本机无头 Chrome。旁边再开一页当运行中的画面：一个真的小网页，
// 照技能 tune 里那两行接线，经转发口打开。外框和别的测试台共用一份（harness-host.mjs）。
//   node scripts/harness-tune.mjs                  Mac 的尺寸
//   node scripts/harness-tune.mjs --size=320x700   换一个尺寸
//   node scripts/harness-tune.mjs --ios            iPhone 的尺寸
//   node scripts/harness-tune.mjs --quick [--ios]  只跑要紧的几步（清单在 harness-quick.mjs，项目检查跑的就是它）
// 画面用软件渲染，HARNESS_GPU=1 用这台机器的显卡（和 harness.mjs 一样）。
// 一条走到底：端口被占 → 没有画面 → 不接、点头 → 拖动画面跟着变 → 采纳 → 撤销 → 就地改 → 重新载入 → 助手问、指 → 在画面里选 → 批注 → 画面没用到、没跟上 → 另一处在试
// → 看旧版本 → 浮窗（弹到画面上、让开画面、拖着挪、在画面里选、采纳、带着数回来、自己收掉）→ 接着另一份、换回来 → 画面关了。截图在 .cache/harness-tune/<名字>/。
// 都是真的点、真的拖。测不到的：WebKit、真机键盘、网页预览里两页同时在不在、浮窗真的盖不盖得住网页预览（这里是照客户端的规矩摆在画面那一页上的一个框）。
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as plugin from '../plugin/main.mjs';
import { GRACE_MS } from '../plugin/lib/focus.mjs';
import { ARTIFACT_KIND } from '../plugin/lib/tools.mjs';
import { launch } from './cdp.mjs';
import { chromeTools, openTunePanel } from './chrome-steps.mjs';
import { ENTRY, FLOAT_ENTRY, TYPES, entryHtml, floatScript, hostPage, relay } from './harness-host.mjs';
import { QUICK_STEPS } from './harness-quick.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PLUGIN = join(ROOT, 'plugin');
const IOS = process.argv.includes('--ios');
const QUICK = process.argv.includes('--quick') ? QUICK_STEPS.tune[IOS ? 'ios' : 'mac'] : null;
const SIZE = process.argv.find((arg) => arg.startsWith('--size='))?.slice(7).split('x').map(Number) ?? null;
const [WIDTH, HEIGHT] = SIZE ?? (IOS ? [390, 844] : [760, 720]);
const NAME = IOS ? 'phone' : `mac-${WIDTH}`;
const SHOTS = join(ROOT, '.cache', 'harness-tune', NAME);
const SESSION = 'harness-session';
const HOST = 'coda-harness.test'; // 不是安全上下文，和真机一样
const FILE = 'feel.tune';
const FEEL = { gravity: 1800, jumpSpeed: 620, coyote: 0.1, shake: 2, hitstop: 0.02, trail: true, music: '夜里', offset: -12 };
const PANEL = {
  title: '跳跃手感',
  controls: [{ id: 'gravity', kind: 'slider', label: '重力', min: 800, max: 3200, step: 50, value: 1800 }, { id: 'crisp', kind: 'slider', label: '爽快', min: 0, max: 1, step: 0.05, value: 0 }],
  compute: '(inputs, artifact, kit) => [...kit.set({ gravity: inputs.gravity }), ...kit.toward({ shake: 6 }, inputs.crisp)]',
};
/** 第二块：多一个要打字的控件。 */
const LANDING = {
  title: '落地',
  controls: [...PANEL.controls, { id: 'music', kind: 'text', label: '曲子', value: '夜里', maxLength: 20 }],
  compute: PANEL.compute.replace('...kit.toward', '...kit.set({ music: inputs.music }), ...kit.toward'),
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

// ---- 模块 ----

await rm(SHOTS, { recursive: true, force: true });
await mkdir(SHOTS, { recursive: true });
const WORK = await realpath(await mkdtemp(join(tmpdir(), 'coda-artifacts-tune-')));
const WORKSPACE = join(WORK, 'game');
await mkdir(WORKSPACE);
await mkdir(join(WORK, 'state'));
const [services, providers, operations] = [new Map(), new Map(), new Map()];
const register = (map, key, value) => (map.set(key, value), { dispose: () => map.delete(key) });
const coda = {
  plugin: { id: 'coda-artifacts', path: PLUGIN, state: join(WORK, 'state') },
  views: { register: (id, provider) => register(providers, id, provider) },
  serve: async (id, handler) => register(services, id, handler),
  query: async () => ({ state: 'ready', path: WORKSPACE, project: null }),
  list: async () => [{ id: SESSION, spec: { project: 'harness', parent: null }, status: { title: '做游戏的会话', archived: false } }],
  handle: (kind, operation, handler) => register(operations, `${kind} ${operation}`, handler),
  stream: async () => ({ dispose: () => {} }),
  replace: async () => {},
  error: (code, message, more = {}) => Object.assign(new Error(message), { code, ...more }),
  tell: async () => ({ told: true }),
};
const spare = createServer(); // 先占着转发口：头一步看「端口被占」
const livePort = await listen(spare);
await plugin.activate(coda, { heartbeatMs: 2000, livePort });
const agent = (operation, input) => operations.get(`${ARTIFACT_KIND} ${operation}`)(input, { caller: { local: true, parent: { kind: 'coda/thread@1', id: SESSION } } });
const onDisk = async () => JSON.parse(await readFile(join(WORKSPACE, FILE), 'utf8'));
await writeFile(join(WORKSPACE, FILE), `${JSON.stringify(FEEL, null, 2)}\n`);

// ---- 游戏：照技能里的写法接线、登记 ----

/** 这一次载入的游戏是什么样：`parts` 登记不登记，`without` 页面自己没有的参数，`broken` 一套用就抛错。 */
const scene = { parts: false, without: [], broken: false };
// 游戏抢点按：画布上拦下、抓住指针，还在 window 和 document 上各挂一份。`heard` 是它收到过的。
const gameHtml = () => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, minimum-scale=1"><title>跳一跳</title>
<style>body{margin:0;background:#dfeaf5}canvas{display:block;width:480px;height:270px}#title{position:absolute;left:12px;top:8px;font:600 16px system-ui;pointer-events:none}</style>
<script src="/__tune/tune.js"></script>
<canvas id="stage" width="960" height="540"></canvas><span id="title">跳一跳</span>
<a id="link" href="#gone" style="position:absolute;left:10px;top:280px;width:100px;height:30px">说明</a>
<iframe id="inner" style="position:absolute;left:130px;top:275px;width:100px;height:40px;border:0" srcdoc="<body style='margin:0;height:40px;background:#cde' onpointerdown='parent.heard.push(&quot;inner pointerdown&quot;)' onclick='parent.heard.push(&quot;inner click&quot;)'>子页</body>"></iframe>
<dialog id="box" style="width:120px;height:60px">再来一局</dialog>
<script type="module">
  const scene = ${JSON.stringify(scene)};
  const params = await (await fetch('./${FILE}', { cache: 'no-store' })).json();
  for (const name of scene.without) delete params[name];
  window.told = [];
  window.tune?.(params, (now) => { window.told.push({ ...now }); if (scene.broken) throw new Error('重力不能是这个数'); });
  window.heard = [];
  const hear = (where) => (event) => window.heard.push(where + ' ' + event.type);
  const types = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'touchstart', 'touchend', 'pointermove', 'wheel'];
  for (const type of types) {
    window.addEventListener(type, hear('window'), { capture: true, passive: true });
    document.addEventListener(type, hear('document'), { passive: true });
  }
  stage.addEventListener('pointerdown', (event) => { event.stopPropagation(); stage.setPointerCapture(event.pointerId); hear('stage')(event); });
  // 画布上的像素：主角压着箱子的一角，云没写归谁管。
  const hero = { x: 380, y: 250, w: 120, h: 160 }, crate = { x: 460, y: 330, w: 140, h: 140 }, cloud = { x: 700, y: 60, w: 160, h: 60 };
  if (scene.parts) {
    window.tune?.part?.('箱子', { params: ['shake', 'hitstop'], on: stage, box: () => crate });
    window.tune?.part?.('主角', { params: ['gravity', 'jumpSpeed', 'coyote'], on: stage, box: () => hero });
    window.tune?.part?.('云', { on: stage, box: () => cloud });
    window.tune?.part?.('标题', { params: ['music'], box: title });
    window.tune?.part?.('说明', { params: ['offset'], box: link });
    window.tune?.part?.('子页', { params: ['trail'], box: inner });
    window.tune?.part?.('对话框', { params: ['shake'], box: () => (box.open ? box : null) });
  }
  const g = stage.getContext('2d');
  const frame = () => {
    g.fillStyle = '#dfeaf5'; g.fillRect(0, 0, 960, 540);
    g.fillStyle = '#8fb573'; g.fillRect(0, 470, 960, 70);
    for (const [box, colour] of [[cloud, '#fff'], [crate, '#b98246'], [hero, '#d5533f']]) { g.fillStyle = colour; g.fillRect(box.x, box.y, box.w, box.h); }
    window.now = { ...params };
    requestAnimationFrame(frame);
  };
  frame();
</script>`;
const SPOTS = { both: [240, 185], cloud: [390, 45], title: [30, 20], nothing: [60, 150], link: [60, 295], inner: [180, 295], box: [240, 160] }; // 屏幕上的点
const game = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://game');
  if (pathname === '/') return res.writeHead(200, { 'content-type': TYPES['.html'] }).end(gameHtml());
  if (pathname === `/${FILE}`) return res.writeHead(200, { 'content-type': TYPES['.json'] }).end(await readFile(join(WORKSPACE, FILE)));
  res.writeHead(404).end();
});
const gamePort = await listen(game);

// ---- 给视图的服务 ----

const loaded = new Map(); // 视图自己的文件：路径 → 字节数
const read = async (req) => Buffer.concat(await Array.fromAsync(req));
let view = null;
let kept = null; // 视图最后存的那一格（window.coda.setState），换一页再给它
/** 视图请 Coda 开的浮窗：最近一次的（{ view, args, presentation }）；`refuse`：客户端开不出来。`down`：模块不应声。`fast`：浮窗里长的等待快这么多倍。`homes`：浮窗说要走的话，一条一条；`hold`：这句话先扣着；`away`：回说参数页没开着。 */
const floats = { target: null, refuse: false, down: false, fast: 1, said: new Set(), homes: [], hold: null, away: false };
const streams = new Set();
const FASTER = () => `<script>(() => { const { setInterval: every, setTimeout: after } = window; window.setInterval = (run, ms, ...rest) => every(run, ms >= 1000 ? ms / ${floats.fast} : ms, ...rest); window.setTimeout = (run, ms, ...rest) => after(run, ms >= 15000 ? ms / ${floats.fast} : ms, ...rest); })();</script>`;
const server = createServer(async (req, res) => {
  const url = new URL(req.url, ORIGIN);
  try {
    if (url.pathname === '/') return res.writeHead(200, { 'content-type': TYPES['.html'] }).end(hostPage(ORIGIN));
    if (url.pathname === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      res.write(': open\n\n');
      const handlers = {};
      providers.get('board').open({
        id: 'harness-view', view: 'board', context: { session: SESSION, args: null }, caller: { local: true },
        postMessage: (message) => res.write(`data: ${JSON.stringify(message)}\n\n`), onMessage: (fn) => { handlers.message = fn; }, onContext() {}, onClose(fn) { handlers.close = fn; },
      });
      view = { handlers };
      req.on('close', () => handlers.close?.());
      return;
    }
    if (url.pathname === '/bridge') {
      const { method, params } = JSON.parse(await read(req));
      if (method === 'post') await view?.handlers.message?.(params.message);
      if (method === 'state') kept = params.value;
      if (method === 'open' && params.url) wentTo.push(params.url);
      if (method === 'open' && params.target?.presentation === 'float') {
        if (floats.refuse) return res.writeHead(200, { 'content-type': TYPES['.json'] }).end(JSON.stringify({ error: '开不了浮窗' }));
        floats.target = params.target;
      }
      return res.writeHead(200, { 'content-type': TYPES['.json'] }).end(JSON.stringify({ value: null }));
    }
    if (url.pathname.startsWith('/service/')) {
      if (floats.down) return res.destroy();
      streams.add(res);
      res.on('close', () => streams.delete(res));
      const [, , id, ...rest] = url.pathname.split('/');
      const body = req.method === 'GET' ? null : await read(req);
      const aborted = new AbortController();
      res.on('close', () => aborted.abort());
      if (url.pathname.endsWith('/live/home')) {
        floats.homes.push(JSON.parse(body));
        await floats.hold;
        if (floats.away) return res.writeHead(200, { 'content-type': TYPES['.json'], 'access-control-allow-origin': '*' }).end(JSON.stringify({ there: false }));
      }
      const response = await services.get(id)(new Request(`http://service/${rest.join('/')}${url.search}`, { method: req.method, headers: req.headers, body }), { caller: { local: true }, signal: aborted.signal });
      res.writeHead(response.status, { ...Object.fromEntries(response.headers), 'access-control-allow-origin': '*' });
      return response.body ? await relay(response.body, res, { holdOver: !IOS && rest.at(-1) === 'events' ? 32 * 1024 : null }) : res.end();
    }
    const file = normalize(decodeURIComponent(url.pathname.slice('/view/'.length)));
    const body = url.pathname.startsWith('/view/') && !file.startsWith('..') && await readFile(join(PLUGIN, file)).catch(() => null);
    if (!body) return res.writeHead(404, { 'access-control-allow-origin': '*' }).end();
    loaded.set(file, body.length);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
    if (file === FLOAT_ENTRY) return res.end(entryHtml(body, { origin: ORIGIN, session: null, platform: IOS ? 'ios' : 'mac', args: floats.target.args, view: 'float', float: true, limits: true, state: kept }).replace('<body>', () => `<body>${FASTER()}`));
    res.end(file === ENTRY ? entryHtml(body, { origin: ORIGIN, session: SESSION, platform: IOS ? 'ios' : 'mac', args: { path: FILE }, limits: true, state: kept }) : body);
  } catch (error) {
    if (!res.destroyed && !res.headersSent) res.writeHead(500).end();
    if (error.name !== 'AbortError') console.error('测试台服务出错：', error);
  }
});
let ORIGIN = 'http://localhost';
ORIGIN = `http://${HOST}:${await listen(server)}`;

// ---- 浏览器 ----

const RENDER = process.env.HARNESS_GPU ? ['--use-angle=metal', '--enable-gpu-rasterization', '--ignore-gpu-blocklist'] : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const browser = await launch({ args: [`--host-resolver-rules=MAP ${HOST} 127.0.0.1`, ...RENDER], scale: IOS ? 3 : 2 });
const pages = [];
let page;
let frame;
let screen = null; // 画面那一页
let gameLink;
const wentTo = []; // 交给系统浏览器的地址
let proposal; // 助手交来的那块面板
let thread; // 它挂着的那条批注
const ev = (code) => frame.evaluate(code);
async function until(what, probe, ms = 10_000) {
  const end = Date.now() + ms;
  for (let last; ;) {
    try {
      last = await probe();
      if (last) return last;
    } catch (error) {
      last = error.message;
    }
    if (Date.now() > end) throw new Error(`${ms / 1000} 秒内没有等到：${what}（最后是 ${JSON.stringify(last)?.slice(0, 600)}）`);
    await sleep(30);
  }
}
let closedAt = 0; // 上一个画面是什么时候关的
async function visit({ dark = false } = {}) {
  if (page) {
    await page.close();
    closedAt = Date.now();
  }
  page = await browser.page({ width: WIDTH, height: HEIGHT, mobile: IOS, dark });
  pages.push(page);
  await page.goto(`${ORIGIN}/`);
  frame = await until('视图的框', () => page.frame());
  await until('清单画出来', async () => (await rows()).length === Object.keys(FEEL).length);
}
/** 框是另一个进程画的：等它画出两帧再拍，不然拍到的是上一帧。 */
const shot = async (name) => ev('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 60))))').then(async () => writeFile(join(SHOTS, `${name}.png`), await page.screenshot()));

/** 清单上看得见的：[名字, 写着的字, 变淡了没有]。 */
const rows = () => ev(`[...document.querySelectorAll('.tn-row')].map((row) => [row.dataset.key, row.querySelector('.tn-switch') ? (row.querySelector('.tn-on') ? '开' : '关') : (row.querySelector('.tn-value')?.innerText.replace(/\\s+/g, ' ') ?? '改着'), row.classList.contains('tn-dim')])`);
const word = async (name) => (await rows()).find(([key]) => key === name)?.[1];
const wordIs = (name, wanted) => until(`清单上 ${name} 是「${wanted}」`, async () => (await word(name)) === wanted || Promise.reject(new Error(await word(name))));
const live = () => ev(`(() => { const row = document.querySelector('.tn-live'); return { kind: row.dataset.kind, text: row.querySelector('.tn-said').textContent, acts: [...row.querySelectorAll('button')].map((one) => one.textContent) }; })()`);
const liveIs = (kind) => until(`画面那一行是 ${kind}`, async () => { const now = await live(); return now.kind === kind ? now : Promise.reject(new Error(JSON.stringify(now))); });

const DEEP = `((selector) => { const out = []; const walk = (root) => { out.push(...root.querySelectorAll(selector)); for (const node of root.querySelectorAll('*')) if (node.shadowRoot) walk(node.shadowRoot); }; walk(document); return out.filter((one) => one.getClientRects().length > 0); })`;
/** 看得见的，连 shadow root 里的（批注的卡片、调整面板画在那里面）。 */
const each = (selector, look = '(node) => node.textContent.trim()') => ev(`${DEEP}(${JSON.stringify(selector)}).map(${look})`);
/** 点得到的地方：停稳了、没被盖住。`text`：按钮上的字。 */
const spotOf = (selector, text = null) => until(`能点 ${selector}${text ? `「${text}」` : ''}`, () => ev(`(async () => {
  const look = () => { const node = ${DEEP}(${JSON.stringify(selector)}).find((one) => !one.disabled && (${JSON.stringify(text)} === null || one.textContent.trim() === ${JSON.stringify(text)})); const box = node?.getBoundingClientRect(); return node && { node, x: box.x + box.width / 2, y: box.y + box.height / 2 }; };
  const row = look()?.node.closest('.tn-row');
  if (row) row.scrollIntoView({ block: 'nearest' });
  const first = look();
  for (let i = 0; i < 3; i += 1) await new Promise((done) => requestAnimationFrame(done));
  const now = look();
  if (!now || first?.x !== now.x || first.y !== now.y) return null;
  let hit = document.elementFromPoint(now.x, now.y);
  while (hit?.shadowRoot?.elementFromPoint(now.x, now.y)) hit = hit.shadowRoot.elementFromPoint(now.x, now.y);
  if (!now.node.contains(hit)) throw new Error('被盖住了：' + hit?.outerHTML.slice(0, 160));
  return { x: now.x, y: now.y };
})()`));
const click = async (selector, text) => {
  const { x, y } = await spotOf(selector, text);
  await frame.click(x, y);
};
/** 底边的一颗；手机上先点开右下那颗，用完收掉。 */
async function act(id) {
  if (!IOS || id === 'restore-part') return click(`.ca-chrome [data-id="${id}"]`);
  await chrome.closeAll(); // 面板停在下面时右下那颗收着
  await click('.ca-chrome .cc-plus button');
  await click(`.ca-chrome [data-layer] [data-id="${id}"]`);
  await chrome.closeAll();
}
const hinted = (part) => until(`底中说「${part}」`, async () => (await ev(`document.querySelector('.ca-chrome').innerText`)).includes(part));

/** 画面里现在的值（游戏自己读到的）。 */
const seen = () => screen.evaluate('window.now');
const seenIs = (name, wanted) => until(`画面里 ${name} 是 ${wanted}`, async () => (await seen())?.[name] === wanted || Promise.reject(new Error(JSON.stringify(await seen()))));
const openGame = async () => {
  if (screen) return screen.goto(gameLink);
  const answer = await agent('propose', { file: FILE, at: ['gravity', 'shake'], say: '拖着试试', ...PANEL });
  ({ proposal, thread } = answer);
  screen = await browser.page({ width: 480, height: 320, mobile: IOS }); // 手机上是手指点
  gameLink = answer.live.link.replace('PORT', String(gamePort));
  await screen.goto(gameLink);
};
const versions = async () => (await agent('versions', { file: FILE })).versions.length;
const blockOpen = () => ev(`Boolean(document.querySelector('.ca-chrome [data-block="tune"]')?.getClientRects().length)`);
const openPanel = async () => {
  await openTunePanel({ press: click, has: async (selector) => (await each(selector)).length > 0, until }, 'tune', thread, proposal);
  await until('面板里有滑杆', async () => (await each('[data-tune-panel] [role="slider"]')).length === 2);
};
/** 看着旧版本时没有标记，从右上开。 */
const openPanelFromCorner = async () => {
  await click('.ca-chrome [data-opens="tune"]');
  await until('面板里有滑杆', async () => (await each('[data-tune-panel] [role="slider"]')).length === 2);
};
/** 把正在打字的框清空。 */
const clear = async () => {
  await frame.key('a', { modifiers: 4 });
  await ev(`(() => { let at = document.activeElement; while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement; at.select(); })()`);
  await frame.key('Backspace');
};
/** 一帧一帧拖那根滑杆，路过 `stops` 这几个值，松手。 */
async function drag(label, [min, max], stops) {
  const at = await until('滑杆停稳', () => ev(`(async () => {
    const look = () => { const thumb = ${DEEP}('[data-tune-panel] [role="slider"]').find((one) => one.getAttribute('aria-label') === ${JSON.stringify(label)}); const box = thumb?.closest('.cds-tune-slider').getBoundingClientRect(), dot = thumb?.getBoundingClientRect(); return box && { left: box.left, width: box.width, x: dot.x + dot.width / 2, y: dot.y + dot.height / 2 }; };
    const first = JSON.stringify(look());
    for (let i = 0; i < 4; i += 1) await new Promise((done) => requestAnimationFrame(done));
    return JSON.stringify(look()) === first && look();
  })()`));
  const send = IOS
    ? (type, x) => frame.call('Input.dispatchTouchEvent', { type: { down: 'touchStart', move: 'touchMove', up: 'touchEnd' }[type], touchPoints: type === 'up' ? [] : [{ x, y: at.y }] })
    : (type, x) => frame.call('Input.dispatchMouseEvent', { type: { down: 'mousePressed', move: 'mouseMoved', up: 'mouseReleased' }[type], x, y: at.y, button: 'left', buttons: type === 'up' ? 0 : 1, clickCount: 1 });
  await send('down', at.x);
  let x = at.x;
  for (const value of stops) {
    x = at.left + (at.width * (value - min)) / (max - min);
    await send('move', x);
    await sleep(30);
  }
  await send('up', x);
}
const gravityTo = (...stops) => drag('重力', [800, 3200], stops);
const rowsWith = (name) => ev(`[...document.querySelectorAll('.tn-row.${name}')].map((row) => row.dataset.key)`);
const cards = () => each('[data-comment-card]', '(node) => node.innerText.replace(/\\s+/g, " ")');
/** 换一个样子的游戏，重新载入。 */
async function restage(change) {
  Object.assign(scene, change);
  await screen.goto(gameLink);
  await until('游戏跑起来了', () => screen.evaluate('Boolean(window.now)'));
}
const pickable = () => ev(`Boolean(document.querySelector('.ca-chrome [data-id="pick"]'))`);
/** 在参数页上按「在画面里选」，等到画面真的在等着点。 */
async function startPicking() {
  await act('pick');
  await until('那一行说在画面里点一下', async () => (await live()).text === '在画面里点一下');
  await until('画面盖上了罩子', () => screen.evaluate(`[...document.documentElement.children].some((one) => one.style.cursor === 'crosshair')`));
}
const notPicking = async () => {
  await until('那一行不等了', async () => (await live()).text !== '在画面里点一下');
  await until('画面的罩子撤了', () => screen.evaluate(`![...document.documentElement.children].some((one) => one.style.cursor === 'crosshair')`));
};

// ---- 浮窗 ----

let floating = null; // 浮窗在哪一页上：{ on, frame }
/** 画面那一页在真机上是整屏（手机）或一个大窗口（Mac）：摆浮窗之前换成那么大。 */
const roomy = (one, [width, height] = IOS ? [390, 844] : [900, 700]) => one.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: IOS ? 3 : 2, mobile: IOS });
/** 照最近一次请 Coda 开的，把浮窗摆在 `on` 那一页上。`follows`：客户端会不会跟着手指挪窗口。 */
async function mountFloat(on, { follows = true } = {}) {
  await roomy(on);
  const before = on.frames.length;
  await on.evaluate(floatScript({ src: `${ORIGIN}/view/${FLOAT_ENTRY}`, follows, inset: IOS ? { top: 47, bottom: 34 } : { top: 0, bottom: 0 } }));
  await until('浮窗的框', () => on.frames.length > before);
  floating = { on, frame: on.frame() };
}
const windowed = () => floating.on.evaluate('({ rect: __float.rect, surfaces: __float.surfaces, closed: __float.closed })');
const inFloat = async (run) => {
  const was = frame;
  frame = floating.frame;
  try {
    return await run();
  } finally {
    frame = was;
  }
};
/** 接点按的那一块在这一页上的哪里，和卡片画的对得上。 */
const cardAt = () => until('卡片停稳，接点按的就是它那么大', async () => {
  const { rect, surfaces } = await windowed();
  const card = await floating.frame.evaluate(`(() => { const box = document.querySelector('[data-float-card]')?.getBoundingClientRect(); return box && { x: box.x, y: box.y, w: box.width, h: box.height }; })()`);
  const [one] = surfaces ?? [];
  if (!one || !card || Math.abs(one.x - card.x) > 1 || Math.abs(one.y - card.y) > 1 || Math.abs(one.width - card.w) > 2 || Math.abs(one.height - card.h) > 2) throw new Error(JSON.stringify({ surfaces, card }));
  // 浏览器照上一帧认点按落在谁身上：等这个样子画出来。
  await floating.on.evaluate('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 50))))');
  if (JSON.stringify((await windowed()).surfaces) !== JSON.stringify(surfaces)) return null;
  return { x: rect.x + card.x, y: rect.y + card.y, w: card.w, h: card.h };
});
const shotFloat = async (name) => {
  await floating.on.evaluate('__float.bare(true)');
  await floating.frame.evaluate('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 80))))');
  await writeFile(join(SHOTS, `${name}.png`), await floating.on.screenshot());
  await floating.on.evaluate('__float.bare(false)');
};
const line = () => inFloat(() => ev(`(() => { const row = document.querySelector('.tf-line'); return row.hidden ? null : { text: row.querySelector('.tf-text').textContent, acts: [...row.querySelectorAll('button')].map((one) => one.textContent) }; })()`));
/**
 * 抓着浮窗的头，从 `from` 拖到 `to`（那一页上的点）。手指的真的落在那一页上，由浏览器认是谁的；
 * 鼠标的直接发给浮窗：真机上它是一个窗口，按下以后的移动、松开都归它，浏览器里的框挪走了却会丢。
 */
async function haul(from, to) {
  const { on } = floating;
  const send = async (kind, [x, y]) => (IOS
    ? on.call('Input.dispatchTouchEvent', { type: { down: 'touchStart', move: 'touchMove', up: 'touchEnd' }[kind], touchPoints: kind === 'up' ? [] : [{ x, y }] })
    : floating.frame.call('Input.dispatchMouseEvent', { type: { down: 'mousePressed', move: 'mouseMoved', up: 'mouseReleased' }[kind], ...(await inside(x, y)), button: 'left', buttons: kind === 'up' ? 0 : 1, clickCount: 1 }));
  const inside = async (x, y) => { const now = (await windowed()).rect; return { x: x - now.x, y: y - now.y }; };
  const follow = ([x, y]) => on.evaluate(`__float.pointer(${x}, ${y})`);
  const start = (await windowed()).rect;
  await follow(from);
  await send('down', from);
  for (const part of [0.1, 0.25, 0.4, 0.55, 0.7, 0.85, 1]) {
    const at = [from[0] + (to[0] - from[0]) * part, from[1] + (to[1] - from[1]) * part];
    await send('move', at);
    await follow(at);
    await sleep(25);
  }
  // 框刚挪走那一下，浏览器报的屏幕坐标还是旧的：停着再报最后的地方，连着三次都在手那里才算跟上（不然松手那一下又报旧的）。
  let right = 0;
  await until('跟到了手那里', async () => {
    await send('move', to);
    await sleep(80);
    const now = (await windowed()).rect;
    const off = [now.x - start.x - to[0] + from[0], now.y - start.y - to[1] + from[1]];
    if (await on.evaluate('__float.drag !== null')) return true;
    right = off.every((one) => Math.abs(one) <= 2) ? right + 1 : 0;
    return right === 3 || Promise.reject(new Error(off.join()));
  });
  await on.evaluate('__float.lift()');
  await send('up', to);
}
/** 从参数页把「调整」弹出去，摆到 `on` 那一页上，等它画出来。 */
async function popOut(on, options) {
  floats.target = null;
  await click('.ca-chrome [data-id="pop"]');
  await until('请 Coda 开浮窗', () => floats.target);
  await until('参数页上那一块收了', async () => !(await blockOpen()));
  await mountFloat(on, options);
  await until('浮窗画出来了', () => inFloat(async () => (await each('[data-tune-panel]')).length > 0));
  await cardAt();
}
/** 卡片贴着窗口的哪一边，窗口整个在屏幕里：拖完重摆过了。 */
const edgeIs = (edge) => until(`贴着窗口的${edge === 'top' ? '上' : '下'}边`, async () => (await floating.frame.evaluate('document.documentElement.dataset.edge')) === edge && floating.on.evaluate('__float.drag === null && __float.rect.y >= 0 && __float.rect.y + __float.rect.height <= innerHeight'));
const floatClosed = (what) => until(what, async () => (await windowed()).closed);
const valueOf = (label) => inFloat(() => ev(`${DEEP}('[data-tune-panel] [role="slider"]').find((one) => one.getAttribute('aria-label') === ${JSON.stringify(label)})?.getAttribute('aria-valuenow')`));

const names = () => ev(`[...document.querySelectorAll('.tn-part')].map((one) => [one.textContent, one.getAttribute('aria-pressed')])`);

// ---- 走 ----

const t0 = Date.now();
let bad = 0;
const steps = [];
const step = (id, title, run) => steps.push({ id, title, run });
async function escape(where = frame) {
  for (const type of ['rawKeyDown', 'keyUp']) await where.call('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await where.evaluate('new Promise((done) => setTimeout(done, 50))'); // 外框等这一下传完了才收块
}
/** 输入法刚收尾时的那一下键（WebKit：键码 229，已经不算在组字）。按在有焦点的那一处。 */
const composing = (key) => ev(`(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, keyCode: 229, bubbles: true, cancelable: true, composed: true }))`);
const chrome = chromeTools({ ev, until, sleep, click, IOS, escape, press: (x, y) => frame.click(x, y), shot: async () => {} });

step('port', '端口被别的程序占着：照实说，清单照样能用', async () => {
  await visit();
  const { text, acts } = await liveIs('problem');
  assert.match(text, /被别的程序占着/);
  assert.deepEqual(acts, []);
  await shot('端口被占');
  await new Promise((resolve) => spare.close(resolve));
  loaded.clear();
});

step('open', '打开：清单照文件里的先后，画面那一行说还没有画面；只载入自己的编辑器', async () => {
  await visit();
  assert.deepEqual((await rows()).map(([name, value]) => [name, value]), [['gravity', '1800'], ['jumpSpeed', '620'], ['coyote', '0.1'], ['shake', '2'], ['hitstop', '0.02'], ['trail', '开'], ['music', '夜里'], ['offset', '-12']]);
  const { text, acts } = await liveIs('none');
  assert.match(text, /还没打开/);
  assert.deepEqual(acts, []);
  const files = [...loaded.keys()];
  assert.deepEqual(files.filter((file) => /^view\/(editor|editor-markdown)\/|codemirror|kits\/(board|markdown)|\/lib\/text\//.test(file)), [], '取了别的编辑器的东西');
  await chrome.corners();
  assert.equal(await blockOpen(), false, '没有面板也开着那一块');
  await shot('没有画面');
  const total = [...loaded.values()].reduce((sum, bytes) => sum + bytes, 0);
  const own = files.filter((file) => file.startsWith('view/editor-tune/')).reduce((sum, file) => sum + loaded.get(file), 0);
  return `编辑器 ${(own / 1000).toFixed(1)} KB，打开这一页一共 ${(total / 1000).toFixed(1)} KB、${files.length} 个文件（没压缩）`;
});

step('drafts', '写到一半的话：「想怎么调」、一行上的批注，重新载入都还在；清空了就不再冒出来', async () => {
  const wish = '[data-tune-panel] .cds-tune-wish';
  await click('.ca-chrome [data-opens="tune"]');
  await click(wish);
  await frame.type('落地重一点');
  await click('[data-id="close-block"]');
  await click('[data-key="shake"] .tn-name');
  await click('.ca-chrome .cc-pop:not([hidden]) [data-id="say"]');
  await until('写字的框', async () => (await each('textarea', '(node) => node.getRootNode().activeElement === node')).includes(true));
  await frame.type('抖得太久');
  await until('存了底', () => JSON.stringify(kept ?? '').includes('抖得太久') && JSON.stringify(kept).includes('落地重一点'));
  await visit();
  await click('[data-key="shake"] .tn-mark.tn-draft');
  await until('批注的字还在', async () => (await each('textarea', '(node) => node.value')).includes('抖得太久'));
  await clear();
  await escape();
  await until('没有草稿了', () => ev(`!document.querySelector('.tn-mark.tn-draft')`));
  await click('.ca-chrome [data-opens="tune"]');
  await until('「想怎么调」的字还在', async () => (await each(wish, '(node) => node.value'))[0] === '落地重一点');
  await shot('想怎么调还在');
  await click(wish);
  await clear();
  await click('[data-id="close-block"]');
  await until('那一格也清了', () => !kept?.words?.length);
  await visit();
  assert.equal(await ev(`Boolean(document.querySelector('.tn-mark'))`), false);
  assert.deepEqual(await each(wish, '(node) => node.value'), []);
});

step('lost', '改了没写进去、页面就没了：再打开补上，左上说一句；外面已经改成别的就不盖，留一条「看一看」', async () => {
  const jump = async (value) => {
    floats.down = true;
    for (const one of [...streams]) one.destroy();
    await click('[data-value="jumpSpeed"]');
    await frame.type(String(value));
    await frame.key('Enter');
    await until('留了底', () => JSON.stringify(kept?.unsent ?? '').includes(String(value)));
    for (const said of page.problems) if (/ERR_EMPTY_RESPONSE|ERR_INCOMPLETE_CHUNKED/.test(said)) floats.said.add(said); // 故意断的
    await page.close();
    page = null;
    await sleep(200); // 关页那一下还在路上的也不让它到：到了就是写进去过，不用补
    floats.down = false;
  };
  // 补交先按编号问写进去过没有，没有就是 409（不会写）；别处的 409 照样算没处理的错误。
  const asked = () => page.problems.splice(0, page.problems.length, ...page.problems.filter((one) => !/status of 409/.test(one)));
  const start = await onDisk();
  await jump(700);
  assert.equal((await onDisk()).jumpSpeed, 620);
  await visit();
  await until('左上说补上了', async () => (await ev(`document.querySelector('.ca-chrome .cc-tl').innerText`)).includes('刚写的补上了'));
  await until('写进文件', async () => (await onDisk()).jumpSpeed === 700);
  await wordIs('jumpSpeed', '700');
  await until('底清了', () => !kept);
  asked();

  await jump(800);
  await writeFile(join(WORKSPACE, FILE), `${JSON.stringify({ ...start, jumpSpeed: 555 }, null, 2)}\n`);
  await visit();
  const bar = await until('留了一条', () => ev(`document.querySelector('#ca-unsent .ca-unsent-text')?.textContent`));
  assert.equal(bar, '有一处没存上的改动，和现在的内容对不上');
  await click('#ca-unsent [data-action="look"]');
  assert.equal(await ev(`document.querySelector('.ca-unsent-words').textContent`), 'jumpSpeed：800');
  assert.ok(await ev(`document.querySelector('.tn-live').getBoundingClientRect().top >= document.querySelector('#ca-unsent').getBoundingClientRect().bottom - 1`), '压住了画面那一行');
  await wordIs('jumpSpeed', '555');
  await shot('对不上的改动');
  await click('#ca-unsent [data-action="drop"]');
  await until('收了、清了', async () => !kept && !(await ev(`Boolean(document.querySelector('#ca-unsent'))`)));
  assert.equal((await onDisk()).jumpSpeed, 555);
  asked();
  await writeFile(join(WORKSPACE, FILE), `${JSON.stringify(start, null, 2)}\n`);
  await wordIs('jumpSpeed', '620');
});

step('link', '人点了链接：清单上出来「允许」；画面那边先看不到游戏', async () => {
  await openGame();
  const { text, acts } = await liveIs('ask');
  assert.ok(text.includes(String(gamePort)));
  assert.deepEqual(acts, ['允许', '不接']);
  assert.equal(await screen.evaluate('Boolean(window.ball)'), false, '没点头就给看了');
  await shot('有画面在等');
});

step('refuse', '点「不接」：不问了，画面还是看不到游戏；再点一次链接又问', async () => {
  await click('.tn-live [data-live="deny"]');
  await liveIs('none');
  assert.equal(await screen.evaluate('Boolean(window.ball)'), false);
  await openGame();
  await liveIs('ask');
});

step('allow', `${IOS ? '在浮窗里点「允许」' : '点「允许」'}：画面自己进到游戏，值就是文件里的`, async () => {
  if (IOS) {
    // 手机上网页盖着参数页：画面还没进来的时候，浮窗已经浮在上面了。
    const stand = await browser.page({ width: 390, height: 844, mobile: true });
    // 空白页没写宽度，手机会照 980 宽排再缩小，点的地方就对不上了。
    await stand.evaluate(`document.head.innerHTML = '<meta name="viewport" content="width=device-width, initial-scale=1, minimum-scale=1">'`);
    await click('.ca-chrome .cc-tr [data-id="tune"]');
    await until('那一块开了', blockOpen);
    await popOut(stand);
    assert.deepEqual(await line(), { text: `画面想接上（端口 ${gamePort}）`, acts: ['允许', '不接'] });
    await shotFloat('浮窗有画面在等');
    await inFloat(() => click('.tf-card [data-live="allow"]'));
    await until('不问了', async () => (await line()) === null);
    await inFloat(() => click('[data-id="close"]'));
    await floatClosed('关掉了');
    await stand.close();
  } else await click('.tn-live [data-live="allow"]');
  await liveIs('on');
  await seenIs('gravity', 1800);
  await sleep(300);
  assert.equal(await pickable(), false, '什么都没登记也给了「在画面里选」');
  assert.deepEqual(await each('.tn-unread'), []);
  await shot('接着');
});

step('panel', '批注标记旁边开「调整」，拖动：画面当场跟着变，清单写着 1800 → 3000、没变的变淡；文件不动，不成版本', async () => {
  const before = await versions();
  await openPanel();
  const { block, page: all, root } = await until('内容让开了', async () => { const now = await chrome.boxes(); return now.block && now.root.h + (WIDTH < 640 ? now.block.h : 0) <= now.page.h && now; });
  if (WIDTH < 640) {
    assert.ok(block.h <= Math.round(all.h * 0.6) + 1, `面板超过六成高：${block.h}`);
    assert.ok(root.h >= 44 * 3, `清单只剩 ${root.h}`);
  }
  await gravityTo(2000, 2400, 2700, 3000);
  await seenIs('gravity', 3000);
  await wordIs('gravity', '1800 → 3000');
  assert.deepEqual((await rows()).filter(([, , dim]) => !dim).map(([name]) => name), ['gravity']);
  assert.deepEqual(await onDisk(), FEEL);
  assert.equal(await versions(), before);
  assert.equal((await screen.evaluate('window.told')).at(-1).gravity, 3000);
  await shot('正在拖');
});

step('adopt', '采纳：写进文件，成一版，画面停在这儿', async () => {
  const before = await versions();
  await click('.cds-tune-block button', '采纳');
  await until('写进文件', async () => (await onDisk()).gravity === 3000);
  await wordIs('gravity', '3000');
  assert.ok((await rows()).every(([, , dim]) => !dim));
  await seenIs('gravity', 3000);
  assert.equal(await versions(), before + 1);
  await shot('采纳后');
});

step('undo', '撤销、重做：文件、清单、画面一起回去、回来；刚点完「采纳」，焦点还在面板里，⌘Z 也撤得了', async () => {
  if (IOS) await act('undo');
  else await frame.key('z', { modifiers: 4 });
  await wordIs('gravity', '1800');
  await until('写回文件', async () => (await onDisk()).gravity === 1800);
  await seenIs('gravity', 1800);
  await shot('撤销后');
  await act('redo');
  await wordIs('gravity', '3000');
  await seenIs('gravity', 3000);
  await act('undo');
  await seenIs('gravity', 1800);
});

step('edit', '就地改：点值、打字、回车，画面跟着变，能撤；不是数的说一句；真假点一下就换', async () => {
  await click('[data-value="jumpSpeed"]');
  await until('框里全选着', () => ev(`(() => { const one = document.activeElement; return one.classList.contains('tn-input') && one.selectionEnd - one.selectionStart === 3; })()`));
  if (IOS) await until('底下有「完成」', () => ev(`document.querySelector('.ca-chrome').innerText.includes('完成')`));
  await frame.type('700');
  await shot('就地改');
  await frame.key('Enter');
  await wordIs('jumpSpeed', '700');
  await seenIs('jumpSpeed', 700);
  assert.equal(await ev(`document.activeElement.closest('.tn-row') === null`), true, '改完了框还在');
  await until('写进文件', async () => (await onDisk()).jumpSpeed === 700);
  await click('[data-value="shake"]');
  await frame.type('abc');
  await frame.key('Enter');
  await hinted('这里要填一个数');
  await shot('说一句');
  assert.equal(await word('shake'), '2');
  await click('[data-value="trail"]');
  await wordIs('trail', '关');
  await seenIs('trail', false);
  await act('undo');
  await act('undo');
  await until('两处都撤了', async () => JSON.stringify(await onDisk()) === JSON.stringify(FEEL));
  // 点到别处也算改完；Esc 不要了。
  await click('[data-value="offset"]');
  await frame.type('-3');
  await composing('Enter');
  await composing('Escape');
  assert.equal(await ev(`document.activeElement.value`), '-3', '组字时的回车、Esc 把框收了');
  await click('[data-key="gravity"] .tn-name');
  await wordIs('offset', '-3');
  await composing('Escape');
  assert.deepEqual(await rowsWith('tn-picked'), ['gravity'], '组字时的 Esc 放开了选中的');
  await act('undo');
  await wordIs('offset', '-12');
});

step('edit-trying', '试着的时候就地改别的：试着的还在，画面从头到尾没跳回去过', async () => {
  await openPanel();
  await gravityTo(2700, 2500);
  await seenIs('gravity', 2500);
  await screen.evaluate('window.told.length = 0');
  await click('[data-value="coyote"]');
  await frame.type('0.2');
  await frame.key('Enter');
  await seenIs('coyote', 0.2);
  await wordIs('gravity', '1800 → 2500');
  await until('写进文件', async () => (await onDisk()).coyote === 0.2);
  await sleep(300);
  const through = await screen.evaluate('window.told');
  assert.ok(through.length > 0 && through.every((now) => now.gravity === 2500), `画面跳过：${JSON.stringify(through.map((now) => [now.gravity, now.coyote]))}`);
  await chrome.closeAll(); // 收起面板，试着的也收回
  await seenIs('gravity', 1800);
  await wordIs('gravity', '1800');
  await act('undo');
  await seenIs('coyote', 0.1);
});

step('reload', '重新载入画面：游戏那一页真的重新载入，值还是文件里的', async () => {
  await screen.evaluate('window.before = true');
  await act('reload');
  await until('重新载入了', async () => (await screen.evaluate('window.before === undefined && Boolean(window.now)')) === true);
  await seenIs('gravity', 1800);
  await liveIs('on');
});

step('agent', '助手改了文件：清单和画面都跟上', async () => {
  await writeFile(join(WORKSPACE, FILE), `${JSON.stringify({ ...FEEL, hitstop: 0.05 }, null, 2)}\n`);
  await wordIs('hitstop', '0.05');
  await seenIs('hitstop', 0.05);
});

step('focus', '助手问得到眼前几个、选着哪个；它指的两行圈出来、话贴着，正试着效果时不画、收了就亮，Esc、点别处收掉', async () => {
  const asked = async () => (await agent('focus', {})).open.find((one) => one.file === FILE);
  const rings = () => ev(`[...document.querySelectorAll('.ca-point-ring')].filter((one) => one.getClientRects().length > 0).map((one) => { const box = one.getBoundingClientRect(); return [box.top, box.bottom]; })`);
  const point = () => agent('point', { file: FILE, at: ['gravity', 'jumpSpeed'], say: '先调这两个' });
  // 刚关掉的画面这么久之内还算开着（当它在重连），指的时候会连它一起答。快查走到这里正好差不多这么久，等它过去。
  await sleep(Math.max(0, closedAt + GRACE_MS + 500 - Date.now()));
  await click('[data-key="shake"] .tn-name');
  const now = await until('问得到选中的', async () => { const one = await asked(); return one?.selected?.keys?.join() === 'shake' && one; });
  assert.equal(now.selected.where, '参数 shake（现在是 2）');
  assert.ok(now.seeing.keys.includes('gravity') && now.here === true && !now.trying, JSON.stringify(now));
  assert.equal((await point()).shown, true);
  await until('两行都圈了', async () => (await rings()).length === 2);
  const boxes = await ev(`['gravity', 'jumpSpeed'].map((name) => { const box = document.querySelector('[data-key="' + name + '"]').getBoundingClientRect(); return [box.top, box.bottom]; })`);
  for (const [i, [top, bottom]] of (await rings()).entries()) assert.ok(Math.abs(top - boxes[i][0]) <= 1 && Math.abs(bottom - boxes[i][1]) <= 1, JSON.stringify([boxes, await rings()]));
  const [said] = await each('.ca-point-say', '(node) => { const box = node.getBoundingClientRect(); return [node.textContent, box.top, box.bottom]; }');
  assert.ok(said[0].includes('先调这两个') && said[1] >= boxes[0][0] && said[2] <= boxes[0][1], `那句话没放在头一行里：${JSON.stringify([said, boxes])}`);
  await shot('助手指着');
  await escape();
  await until('先放开选中的', async () => (await rowsWith('tn-picked')).length === 0);
  assert.equal((await rings()).length, 2, '一下 Esc 收了两样');
  await escape();
  await until('再一下收掉圈', async () => (await rings()).length === 0);
  await openPanel();
  await gravityTo(2500);
  await until('答得上正试着哪块', async () => (await asked())?.trying === PANEL.title);
  const { shown, message } = await point();
  assert.equal(shown, false);
  assert.match(message, /正套着「跳跃手感」/);
  assert.equal((await rings()).length, 0);
  await chrome.closeAll();
  await until('效果收了就亮', async () => (await rings()).length === 2);
  // 手机上松开滑杆过 600ms 四角才回来；正回来的当口点一下，算把它们叫出来的，不收圈。
  await until('四角回来了', () => ev(`!document.querySelector('.ca-chrome.cc-away')`));
  await click('[data-key="trail"] .tn-name');
  await until('点别处收掉', async () => (await rings()).length === 0);
  await escape();
});

step('pick', '在画面里选：登记了才有这一颗；点中叠着的两样，游戏一个事件没收到，管它的几行亮着；点另一个名字就换', async () => {
  await restage({ parts: true });
  if (IOS) await click('.ca-chrome .cc-plus button');
  await until('有了「在画面里选」', pickable);
  if (IOS) await chrome.closeAll();
  if (!IOS) await frame.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: HEIGHT / 2 });
  await shot('平时');
  await startPicking();
  if (!IOS) assert.equal(await ev(`document.querySelector('.ca-chrome [data-id="pick"]').textContent.trim()`), '取消');
  else assert.deepEqual((await live()).acts, ['取消']);
  await shot('等着点');
  await screen.evaluate('window.heard.length = 0');
  await screen.click(...SPOTS.both);
  await until('名字出来了', async () => (await names()).length === 2);
  assert.deepEqual(await names(), [['主角', 'true'], ['箱子', 'false']]);
  assert.deepEqual(await rowsWith('tn-picked'), ['gravity', 'jumpSpeed', 'coyote']);
  assert.equal(await screen.evaluate(`document.querySelectorAll('[data-tune-ring]').length`), 1, '没有描一圈');
  await sleep(600);
  assert.deepEqual((await screen.evaluate('window.heard')).filter((one) => !/move/.test(one)), [], '游戏收到了那一下');
  await shot('点到了');
  const covers = await ev(`(() => { const pop = document.querySelector('.ca-chrome .cc-pop:not([hidden])').getBoundingClientRect(); return [...document.querySelectorAll('.tn-picked, .tn-part')].filter((one) => { const box = one.getBoundingClientRect(); return Math.min(box.bottom, pop.bottom) - Math.max(box.top, pop.top) > 1; }).map((one) => one.innerText); })()`);
  assert.deepEqual(covers, [], '「说一句」压在点到的几行上');
  await click('.tn-part', '箱子');
  await until('换成箱子的', async () => (await rowsWith('tn-picked')).join() === 'shake,hitstop');
  // 选完了，点按照常归游戏。
  await screen.click(...SPOTS.both);
  await until('游戏照常收到', async () => { const heard = await screen.evaluate('window.heard'); return ['stage pointerdown', 'window pointerup', 'document click'].every((one) => heard.includes(one)); });
  assert.deepEqual(await rowsWith('tn-picked'), ['shake', 'hitstop'], '没在选的时候点画面，参数页跟着动了');
  // 「说一句」贴在点到的几行下面，压着紧挨着的那一行：点远一点的。
  await click('[data-key="offset"] .tn-name');
  await until('点了别的行，名字收了', async () => (await names()).length === 0);
  await click('[data-key="offset"] .tn-name');
});

step('pick-page', '链接、子页、对话框上也点得到，它们自己一下都没收到；下一次照常', async () => {
  const tap = async (spot, name, key) => {
    await startPicking();
    await screen.evaluate('window.heard.length = 0');
    await screen.click(...SPOTS[spot]);
    await until(`点到「${name}」`, async () => (await names())[0]?.join() === `${name},true` && (await rowsWith('tn-picked')).join() === key);
    await sleep(600);
    assert.deepEqual((await screen.evaluate('window.heard')).filter((one) => !/move/.test(one)), [], `「${name}」收到了那一下`);
  };
  await tap('link', '说明', 'offset');
  assert.equal(await screen.evaluate('location.hash'), '', '链接被点开了');
  await tap('inner', '子页', 'trail');
  await screen.evaluate('box.showModal()');
  await tap('box', '对话框', 'shake');
  await screen.evaluate('box.close()');
  await screen.click(...SPOTS.inner);
  await until('子页照常收到', async () => (await screen.evaluate('window.heard')).includes('inner click'));
  await screen.click(...SPOTS.link);
  await until('链接照常能点', async () => (await screen.evaluate('location.hash')) === '#gone');
  await escape();
});

step('pick-nothing', '没写归谁管的只有名字；没登记的地方说一句、过一会儿自己收；网页的元素、三种取消都行', async () => {
  await startPicking();
  await screen.click(...SPOTS.cloud);
  await until('只有名字', async () => JSON.stringify(await names()) === '[["云","true"]]');
  assert.deepEqual(await rowsWith('tn-picked'), []);
  await startPicking();
  await screen.click(...SPOTS.title);
  await until('标题归 music 管', async () => (await rowsWith('tn-picked')).join() === 'music');
  await startPicking();
  assert.deepEqual(await rowsWith('tn-picked'), [], '重新选的时候上一次的还亮着');
  await screen.click(...SPOTS.nothing);
  await until('说没登记过', async () => (await live()).text === '这里没有登记过的东西');
  await until('自己收了', async () => (await live()).text === '画面接上了');
  // 参数页上取消、参数页上 Esc、画面里 Esc。
  await startPicking();
  if (IOS) await click('.tn-live [data-live="unpick"]');
  else await act('pick');
  await notPicking();
  await startPicking();
  await escape();
  await notPicking();
  await startPicking();
  await escape(screen);
  await notPicking();
  assert.equal((await live()).text, '画面接上了');
});

step('say', '点到以后「说一句」：批注挂在管它的几个参数上，助手读得到是从「主角」点过来的；标记点开、处理掉就收', async () => {
  await startPicking();
  await screen.click(...SPOTS.both);
  await until('亮着', async () => (await rowsWith('tn-picked')).length === 3);
  await click('.ca-chrome .cc-pop:not([hidden]) [data-id="say"]');
  await until('写字的框', async () => (await each('textarea', '(node) => node.getRootNode().activeElement === node')).includes(true));
  assert.deepEqual(await rowsWith('tn-picked'), ['gravity', 'jumpSpeed', 'coyote'], '写的时候看不出说的是哪几个');
  await frame.type('落地太软');
  await shot('说一句');
  await click('[data-cds-part=keep]');
  const made = await until('存下了', async () => (await agent('threads', { file: FILE, status: 'all' })).threads.find((one) => JSON.stringify(one).includes('落地太软')));
  assert.deepEqual((await agent('thread', { file: FILE, thread: made.id })).thread.location, { keys: ['gravity', 'jumpSpeed', 'coyote'], from: '主角' });
  await until('卡片是这一条', async () => (await cards()).some((one) => one.includes('落地太软')));
  await escape();
  await until('卡片收了', async () => (await cards()).length === 0);
  // 头一行归还没采纳的面板；这一条另挂一行看。
  await click('[data-key="trail"] .tn-name');
  await click('.ca-chrome .cc-pop:not([hidden]) [data-id="say"]');
  await until('写字的框', async () => (await each('textarea', '(node) => node.getRootNode().activeElement === node')).includes(true));
  await frame.type('先关掉');
  await click('[data-cds-part=keep]');
  await until('卡片是这一条', async () => (await cards()).some((one) => one.includes('先关掉')));
  await escape();
  await until('卡片收了', async () => (await cards()).length === 0);
  await click('[data-key="trail"] .tn-mark');
  await until('点标记开了卡片', async () => (await cards()).some((one) => one.includes('先关掉')));
  await shot('批注');
  // 写了一半的：行尾是草稿的标记，点开接着写。
  await escape();
  await click('[data-key="hitstop"] .tn-name');
  await click('.ca-chrome .cc-pop:not([hidden]) [data-id="say"]');
  await until('写字的框', async () => (await each('textarea', '(node) => node.getRootNode().activeElement === node')).includes(true));
  await frame.type('还没想好');
  await escape();
  await until('写字的框收了', async () => (await each('textarea')).length === 0);
  await click('[data-key="hitstop"] .tn-mark.tn-draft');
  await until('字还在', async () => (await each('textarea', '(node) => node.value')).includes('还没想好'));
  await click('[data-cds-part=keep]');
  await until('存下了', () => ev(`Boolean(document.querySelector('[data-key="hitstop"] .tn-mark:not(.tn-draft)'))`));
  await escape();
  await until('卡片收了', async () => (await cards()).length === 0);
  await click('[data-key="trail"] .tn-mark');
  await until('点标记开了卡片', async () => (await cards()).some((one) => one.includes('先关掉')));
  await click('[data-comment-resolve]');
  await until('处理掉了，标记收了', () => ev(`!document.querySelector('[data-key="trail"] .tn-mark')`));
  await chrome.closeAll();
  if ((await cards()).length > 0) await escape();
  await until('卡片收了', async () => (await cards()).length === 0);
});

step('marks', '开着一条点另一条的标记：换成那一条，不会一起收掉；右上的眼睛藏起标记，再点回来', async () => {
  const marks = () => ev(`document.querySelectorAll('.tn-mark').length`);
  for (const [key, words] of [['music', '换一首'], ['offset', '往左一点']]) {
    await click(`[data-key="${key}"] .tn-name`);
    await click('.ca-chrome .cc-pop:not([hidden]) [data-id="say"]');
    await until('写字的框', async () => (await each('textarea', '(node) => node.getRootNode().activeElement === node')).includes(true));
    await frame.type(words);
    await click('[data-cds-part=keep]');
    await until('卡片是这一条', async () => (await cards()).some((one) => one.includes(words)));
    await escape();
    await until('卡片收了', async () => (await cards()).length === 0);
  }
  await click('[data-key="hitstop"] .tn-mark');
  await until('开了头一条', async () => (await cards()).some((one) => one.includes('还没想好')));
  await click('[data-key="shake"] .tn-name'); // 点旁边收掉，再连着点两条
  await until('收了', async () => (await cards()).length === 0);
  const lone = (words) => until(`只开着「${words}」`, async () => { const now = await cards(); return now.length === 1 && now[0].includes(words) || Promise.reject(new Error(now.join())); });
  const press = (key) => ev(`document.querySelector('[data-key="${key}"] .tn-mark').click()`); // 卡片可能正盖着那一行
  await press('music');
  await lone('换一首');
  await press('offset');
  await lone('往左一点');
  await press('music');
  await sleep(200);
  await lone('换一首');
  await escape();
  await until('卡片收了', async () => (await cards()).length === 0);
  await chrome.closeAll();

  const before = await marks();
  assert.ok(before >= 3);
  await click('.ca-chrome .cc-tr [data-id="marks"]');
  await until('标记都收了', async () => (await marks()) === 0);
  await shot('藏了标记');
  await click('.ca-chrome .cc-tr [data-id="marks"]');
  await until('标记回来了', async () => (await marks()) === before);
  for (const { id } of (await agent('threads', { file: FILE })).threads) if (id !== thread) await agent('resolve', { file: FILE, thread: id });
  await until('只剩面板那一颗', async () => (await marks()) === 1);
});

step('comments', '右上「批注」、名字那一层：和白板、文档一样', async () => {
  const said = await chrome.comments(WIDTH < 640);
  await chrome.nameLayer(FILE);
  return said;
});

step('links', '批注里的链接：网页交给系统浏览器，「#参数名」选中那一行，没有这个参数就说一句', async () => {
  await click('[data-key="trail"] .tn-name');
  await click('.ca-chrome .cc-pop:not([hidden]) [data-id="say"]');
  await until('写字的框', async () => (await each('textarea', '(node) => node.getRootNode().activeElement === node')).includes(true));
  // 后面垫一行字：手机上「编辑」点得到的范围往上借了一截，盖着最后一行，链接在那一行会点不到。
  await frame.type('照[这篇](https://example.com/a)改[抖动](#shake)，还有[旧的](#gone)。别的先不动，等手感定下来以后再回头看这几处，到时候一起改');
  await click('[data-cds-part=keep]');
  await until('三个都点得开', async () => (await each('[data-comment-card] a[data-link]')).length === 3);
  await click('[data-comment-card] a[data-link]', '这篇');
  await until('交给系统浏览器', () => wentTo.at(-1) === 'https://example.com/a');
  await click('[data-comment-card] a[data-link]', '旧的');
  await until('说没找到', async () => (await each('[data-toast]')).some((one) => one.includes('没找到那一处')));
  await shot('批注里的链接');
  await click('[data-comment-card] a[data-link]', '抖动');
  await until('卡片收了，选中的是抖动', async () => (await cards()).length === 0 && JSON.stringify(await rowsWith('tn-picked')) === '["shake"]');
  await escape();
  // 同一个链接再点一次，还是到那一行。
  await click('[data-key="trail"] .tn-mark');
  await click('[data-comment-card] a[data-link]', '抖动');
  await until('又选中了', async () => (await cards()).length === 0 && JSON.stringify(await rowsWith('tn-picked')) === '["shake"]');
  await escape();
  for (const { id } of (await agent('threads', { file: FILE })).threads) if (id !== thread) await agent('resolve', { file: FILE, thread: id });
  await until('只剩面板那一颗', () => ev(`document.querySelectorAll('.tn-mark').length === 1`));
});

step('links-other', '批注里指着另一份参数文件的一个参数：换到那一份，选中的就是它', async () => {
  await writeFile(join(WORKSPACE, 'other.tune'), `${JSON.stringify({ speed: 3, gravity: 1 }, null, 2)}\n`);
  await click('[data-key="trail"] .tn-name');
  await click('.ca-chrome .cc-pop:not([hidden]) [data-id="say"]');
  await until('写字的框', async () => (await each('textarea', '(node) => node.getRootNode().activeElement === node')).includes(true));
  await frame.type('和[那一份](other.tune#gravity)的重力对一下。后面垫一行字：手机上「编辑」点得到的范围盖着最后一行，链接在那一行会点不到');
  await click('[data-cds-part=keep]');
  await until('链接点得开', async () => (await each('[data-comment-card] a[data-link]')).length === 1);
  await click('[data-comment-card] a[data-link]', '那一份');
  await until('换过去了，选中的是那边的重力', async () => (await rows()).map(([name]) => name).join() === 'speed,gravity' && JSON.stringify(await rowsWith('tn-picked')) === '["gravity"]');
  assert.deepEqual(await each('[data-toast]'), []);
  await visit();
  await liveIs('on');
  for (const { id } of (await agent('threads', { file: FILE })).threads) if (id !== thread) await agent('resolve', { file: FILE, thread: id });
  await until('只剩面板那一颗', () => ev(`document.querySelectorAll('.tn-mark').length === 1`));
});

/** 收着没有：Mac 三块都不在、只剩细条；手机四角藏着。 */
const tucked = () => ev(IOS ? `Boolean(document.querySelector('.ca-chrome.cc-away'))`
  : `['.cc-tl', '.cc-tr', '.cc-bar'].every((one) => getComputedStyle(document.querySelector('.ca-chrome ' + one)).visibility === 'hidden') && Boolean(document.querySelector('.ca-chrome [data-id="show"]')?.getClientRects().length)`);
const rowTops = () => ev(`[...document.querySelectorAll('.tn-row')].map((row) => Math.round(row.getBoundingClientRect().top)).join()`);

if (!IOS) step('away', '收起：左上、右上、底边一起收成一条细条，清单一动不动；换一次页还收着；滚动、选一行都不自己回来，点细条才回来', async () => {
  await chrome.closeAll();
  const before = await rowTops();
  await click('.ca-chrome [data-id="tuck"]');
  await until('收起了', tucked);
  assert.equal(await rowTops(), before, '清单挪了');
  await sleep(300);
  await shot('收起');
  await click('[data-key="trail"] .tn-name');
  await until('选得中', async () => (await rowsWith('tn-picked')).join() === 'trail');
  await escape();
  await sleep(600); // 收没收是发出去就不等的
  await visit();
  await until('重新打开还收着', tucked);
  await until('细条点得到', () => ev(`(() => { const one = document.querySelector('.ca-chrome [data-id="show"]'), box = one.getBoundingClientRect(), hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height - 6); return one === hit || one.contains(hit); })()`));
  await click('.ca-chrome [data-id="show"]');
  await until('回来了', async () => !(await tucked()));
  await sleep(600);
  assert.equal(await rowTops(), before, '放回来以后清单挪了');
  await liveIs('on');
});
else step('away', '手指往下划四角就藏，收了面板也不自己回来，点空处才出来；右下「收起」也一样', async () => {
  const blank = async () => {
    const { x, y } = await until('清单下面有空处', () => ev(`(() => { const box = document.querySelector('.tn-page').getBoundingClientRect(), last = [...document.querySelectorAll('.tn-row')].at(-1).getBoundingClientRect(); const y = last.bottom + 40; return y < box.bottom - 20 && { x: box.x + box.width / 2, y }; })()`));
    await frame.click(x, y);
  };
  await roomy(page, [WIDTH, 640]); // 面板停着时清单放不下，收了就放得下
  await openPanel();
  const { root } = await until('内容让开了', async () => { const now = await chrome.boxes(); return now.block && now.root.h + now.block.h <= now.page.h && now; });
  const touch = (type, points) => frame.call('Input.dispatchTouchEvent', { type, touchPoints: points });
  const x = root.x + root.w / 2;
  const y = root.y + root.h - 30;
  await touch('touchStart', [{ x, y }]);
  for (let n = 1; n <= 6; n += 1) await touch('touchMove', [{ x, y: y - n * 14 }]);
  await sleep(150); // 停住再抬手：不甩出惯性
  await touch('touchEnd', []);
  await until('往下划藏起来了', tucked, 3000);
  await escape();
  await until('面板收了', async () => (await each('[data-tune-panel]')).length === 0);
  await roomy(page, [WIDTH, HEIGHT]);
  await sleep(500);
  assert.equal(await tucked(), true, '自己回来了');
  await blank();
  await until('点空处出来了', async () => !(await tucked()), 3000);
  await sleep(300);
  await click('.ca-chrome .cc-plus [data-id="tuck"]');
  await until('「收起」藏起来了', tucked, 3000);
  await sleep(400);
  await shot('收起');
  await blank();
  await until('又出来了', async () => !(await tucked()), 3000);
  await sleep(300);
});

step('unread', '画面没用到的：名字后面一句小灰字，别的不加；套用时抛错：灯变橙、说「画面没跟上」', async () => {
  await restage({ without: ['offset'] });
  await until('写明了', async () => (await each('.tn-unread')).length === 1);
  assert.deepEqual(await ev(`[...document.querySelectorAll('.tn-unread')].map((one) => [one.closest('.tn-row').dataset.key, one.innerText.trim()])`), [['offset', WIDTH < 480 ? '没用到' : '画面没用到']]);
  await liveIs('on');
  await shot('有一个没用到');
  await restage({ without: [], broken: true });
  const { text } = await liveIs('behind');
  assert.equal(text, '画面没跟上');
  assert.deepEqual(await each('.tn-unread'), []);
  await shot('没跟上');
  await restage({ broken: false });
  await liveIs('on');
});

step('elsewhere', '另一处正在试：这一处写明，画面收回以后就不写', async () => {
  const service = (route, body) => services.get('files')(new Request(`http://service${route}`, body ? { method: 'POST', body: JSON.stringify(body) } : {}), { caller: { local: true }, signal: gone.signal });
  const gone = new AbortController();
  const { id } = await (await service('/open', { session: SESSION, path: FILE, format: 'tune' })).json();
  const reader = (await service(`/files/${id}/events?view=view-other`)).body.getReader();
  await reader.read();
  const { version } = await (await service(`/files/${id}/snapshot`)).json();
  assert.equal((await service(`/files/${id}/live/values`, { view: 'view-other', values: { ...FEEL, hitstop: 0.05, gravity: 2222 }, version })).status, 200);
  await until('写明另一处', async () => (await live()).text === '另一处正在试');
  await seenIs('gravity', 2222);
  await wordIs('gravity', '1800');
  gone.abort();
  await reader.cancel().catch(() => {});
  await until('那一处关了，不写了', async () => (await live()).text === '画面接上了');
  await seenIs('gravity', 1800);
});

step('old', '看旧版本：整张清单换成那一版、只能看；选中一个「恢复这一个」，回到现在', async () => {
  await click('.ca-chrome [data-opens="name"]');
  const old = await until('列表里有旧版本', () => ev(`(() => { const list = [...document.querySelectorAll('.ca-chrome .cc-versions [data-id]')]; return list.length > 2 && list.at(-1).dataset.id; })()`));
  await ev(`document.querySelector('.ca-chrome .cc-versions').scrollTo(0, 9999)`);
  await click(`.ca-chrome .cc-versions [data-id="${old}"]`);
  await until('清单只能看了', () => ev(`Boolean(document.querySelector('.tn-page.tn-old'))`));
  await wordIs('hitstop', '0.02');
  assert.equal(await ev(`[...document.querySelectorAll('.tn-value')].every((one) => one.disabled)`), true);
  assert.equal(await ev(`document.querySelector('.tn-live').getClientRects().length`), 0);
  if (IOS) await chrome.closeAll();
  await click('.ca-chrome [data-id="compare"]');
  await until('和现在不一样的框出来', async () => (await rowsWith('tn-differs')).includes('hitstop'));
  assert.equal(await word('hitstop'), '0.02 现在 0.05');
  await shot('看旧版本');
  await click('.ca-chrome [data-id="compare"]');
  await until('比完了', async () => (await rowsWith('tn-differs')).length === 0);
  await click('[data-key="hitstop"] .tn-name');
  await shot('选中一行');
  await act('restore-part');
  await until('写进文件', async () => (await onDisk()).hitstop === 0.02);
  await click('.ca-chrome [data-id="leave"]');
  await until('回到现在', () => ev(`!document.querySelector('.tn-page.tn-old')`));
  await wordIs('hitstop', '0.02');
  await seenIs('hitstop', 0.02);
});

step('dark', '深色；助手新交来一块面板，打开就开着它', async () => {
  ({ proposal, thread } = await agent('propose', { file: FILE, at: ['gravity', 'shake'], say: '落地也调一调', ...LANDING }));
  await visit({ dark: true });
  await liveIs('on');
  await until('一打开面板就在', async () => (await blockOpen()) && (await each('[data-tune-panel] [role="slider"]')).length === 2);
  assert.equal(await ev(`document.querySelector('[data-key="gravity"] .tn-mark').dataset.opens`), 'tune', '有没采纳的面板时，标记该是它，不是批注');
  // 藏了标记，选中这一行照样有「调整」。
  if (IOS || WIDTH < 640) await chrome.closeAll();
  await click('.ca-chrome .cc-tr [data-id="marks"]');
  await until('标记收了', () => ev(`!document.querySelector('.tn-mark')`));
  await click('[data-key="gravity"] .tn-name');
  await click('.ca-chrome .cc-pop:not([hidden]) [data-id="panel"]');
  await until('开着它', async () => (await blockOpen()) && (await each('[data-tune-panel] [role="slider"]')).length === 2);
  await click('.ca-chrome .cc-tr [data-id="marks"]');
  await until('标记回来了', () => ev(`Boolean(document.querySelector('.tn-mark'))`));
  await gravityTo(3000);
  await wordIs('gravity', '1800 → 3000');
  await seenIs('gravity', 3000);
  await shot('深色');
});

step('float', '弹成浮窗：参数页上那一块收了，正在试的数带过去，画面没跳；窗口只有卡片那么大的地方接点按', async () => {
  const { gravity } = await seen();
  assert.equal(gravity, 3000);
  await popOut(screen);
  const { args, presentation, view: of } = floats.target;
  assert.deepEqual([of, presentation, args.path, args.session, args.inputs?.gravity], ['float', 'float', FILE, SESSION, 3000]);
  await until('滑杆停在带过去的数上', async () => (await valueOf('重力')) === '3000');
  await seenIs('gravity', 3000);
  assert.equal((await live()).text, '另一处正在试');
  assert.equal(await line(), null, '接着的时候多说了话');
  const card = await cardAt();
  const { width, height } = await screen.evaluate('({ width: innerWidth, height: innerHeight })');
  assert.ok(card.x >= 8 && card.x + card.w <= width - 8 && card.y + card.h <= height - 8, `卡片出了屏幕：${JSON.stringify(card)}`);
  if (IOS) assert.ok(card.y >= height / 2 - 30, `盖了不止下半屏：${JSON.stringify(card)}`);
  await screen.evaluate('window.heard.length = 0');
  await screen.click(card.x + 18, card.y + 20); // 头上那盏灯
  await sleep(150);
  assert.deepEqual((await screen.evaluate('window.heard')).filter((one) => /down|up|click|touch/.test(one)), [], '点在卡片上，画面收到了');
  await screen.click(card.x + 40, card.y - 30);
  await until('卡片外面的点按归画面', async () => (await screen.evaluate('window.heard')).includes('window pointerdown'));
  await shotFloat('浮窗');
  return `卡片 ${Math.round(card.w)}×${Math.round(card.h)}`;
});

step('float-drag', '在浮窗里拖：画面跟着变，文件不动；字小的、能点的都够大', async () => {
  await inFloat(() => gravityTo(2600, 2200, 2000));
  await seenIs('gravity', 2000);
  assert.equal((await onDisk()).gravity, 1800);
  const small = await inFloat(() => ev(`[...document.querySelectorAll('.tf-card button')].filter((one) => one.getClientRects().length).flatMap((one) => { const box = one.getBoundingClientRect(); return Math.min(box.width, box.height) >= ${IOS ? 34 : 24} ? [] : [[one.getAttribute('aria-label') ?? one.textContent, box.width, box.height]]; })`));
  assert.deepEqual(small, []);
  const words = await inFloat(() => ev(`${DEEP}('.cds-tune-read').map((one) => one.innerText.replace(/\\s+/g, ' '))`));
  if (IOS) {
    const gap = await inFloat(() => ev(`(() => { const small = ${DEEP}('.cds-tune-read-value small')[0], value = document.createRange(); value.selectNode(small.previousSibling); return small.getBoundingClientRect().left - value.getBoundingClientRect().right; })()`));
    assert.ok(gap >= 6, `值和「在参数页里改」贴在一起了：隔 ${gap}`);
  }
  assert.deepEqual([words, await inFloat(async () => (await each('[data-tune-panel] input[type="text"]')).length)], IOS ? [['曲子 夜里在参数页里改'], 0] : [[], 1], '手机的浮窗没有键盘，要打字的只写着值');
});

step('float-move', '抓着头挪：新客户端自己跟手、老客户端由页面挪，都不出屏幕；挪到上半屏就往下长', async () => {
  const room = await screen.evaluate('({ w: innerWidth, h: innerHeight })');
  for (const follows of [true, false]) {
    if (!follows) {
      await inFloat(() => click('[data-id="close"]'));
      await floatClosed('关掉了');
      await openPanel();
      await popOut(screen, { follows });
    }
    const from = await cardAt();
    await haul([from.x + 70, from.y + 14], [from.x + 70 - (IOS ? 0 : 200), 60]);
    const up = await until('停在上面', async () => { const now = await cardAt(); return now.y < room.h / 3 && now; });
    assert.ok(up.y >= (IOS ? 47 : 0), `顶出去了：${JSON.stringify(up)}`);
    await edgeIs('top');
    if (!IOS) assert.ok(Math.abs(up.x - (from.x - 200)) <= 2, `横着没跟上：${from.x} → ${up.x}`);
    await haul([up.x + 70, up.y + 14], [up.x + 70, room.h - 40]);
    const down = await until('停回下面', async () => { const now = await cardAt(); return now.y > room.h / 3 && now; });
    assert.ok(down.y + down.h <= room.h - (IOS ? 34 : 0), `底下出去了：${JSON.stringify(down)}`);
    await edgeIs('bottom');
  }
});

step('float-pick', '在浮窗里选：缩成一条让开画面，刚才被它盖着的也点得到；点到了展开，管它的亮着', async () => {
  const room = await screen.evaluate('({ w: innerWidth, h: innerHeight })');
  const before = await cardAt();
  // 先把它挪到主角身上。
  await haul([before.x + 70, before.y + 14], [before.x + 70 - (IOS ? 0 : before.x - 100), 40]);
  const over = await until('挪到了上面', async () => { const now = await cardAt(); return now.y < room.h / 3 && now; });
  const [x, y] = SPOTS.both;
  assert.ok(x > over.x && x < over.x + over.w && y > over.y && y < over.y + over.h, `没盖住主角：${JSON.stringify(over)}`);
  await inFloat(() => click('[data-id="pick"]'));
  await until('画面盖上了罩子', () => screen.evaluate(`[...document.documentElement.children].some((one) => one.style.cursor === 'crosshair')`));
  const small = await until('缩成一条', async () => { const now = await cardAt(); return now.h < 60 && now; });
  assert.ok(!(y > small.y && y < small.y + small.h), '缩了还盖着');
  assert.match(await inFloat(() => ev(`document.querySelector('.tf-ask').innerText`)), /在画面里点一下/);
  await shotFloat('浮窗等着点');
  await inFloat(() => composing('Escape'));
  await sleep(100);
  assert.ok((await cardAt()).h < 60, '组字时的 Esc 把「在画面里点」取消了');
  await screen.evaluate('window.heard.length = 0');
  await screen.click(x, y);
  await until('展开了', async () => (await cardAt()).h > 100);
  const found = () => inFloat(() => ev(`({ parts: [...document.querySelectorAll('.tf-part')].map((one) => [one.textContent, one.getAttribute('aria-pressed')]), others: [...document.querySelectorAll('.tf-others div')].map((one) => one.innerText.replace(/\\s+/g, ' ')), lit: ${DEEP}('[data-lit]').map((one) => one.querySelector('.cds-tune-label').textContent) })`));
  assert.deepEqual(await found(), { parts: [['主角', 'true'], ['箱子', 'false']], others: ['jumpSpeed 620', 'coyote 0.1'], lit: ['重力'] });
  assert.equal(await inFloat(() => ev(`getComputedStyle(${DEEP}('.cds-tune-control[data-lit]')[0], '::before').borderTopStyle`)), 'solid', '亮着的控件外面要真的画出框');
  await sleep(600);
  assert.deepEqual((await screen.evaluate('window.heard')).filter((one) => /down|up|click|touch/.test(one)), [], '游戏收到了那一下');
  await shotFloat('浮窗点到了');
  await inFloat(() => click('.tf-part', '箱子'));
  assert.deepEqual(await until('换成箱子的', async () => { const now = await found(); return now.parts[1][1] === 'true' && now; }), { parts: [['主角', 'false'], ['箱子', 'true']], others: ['shake 2', 'hitstop 0.02'], lit: [] });
  await inFloat(() => click('.tf-part', '箱子'));
  await until('再点一次不看了', async () => (await found()).parts.length === 0);
  // 取消、点在没登记的地方。
  await inFloat(() => click('[data-id="pick"]'));
  await inFloat(() => click('[data-id="unpick"]'));
  await until('取消了', async () => (await cardAt()).h > 100);
  await until('画面的罩子撤了', () => screen.evaluate(`![...document.documentElement.children].some((one) => one.style.cursor === 'crosshair')`));
  await inFloat(() => click('[data-id="pick"]'));
  await until('画面盖上了罩子', () => screen.evaluate(`[...document.documentElement.children].some((one) => one.style.cursor === 'crosshair')`));
  await cardAt();
  await screen.click(IOS ? 60 : 850, IOS ? 420 : 650);
  await until('说没登记过', async () => (await line())?.text === '这里没有登记过的东西');
  await until('自己收了', async () => (await line()) === null);
});

step('float-adopt', '在浮窗里采纳：写进文件、成一版，参数页的清单跟上', async () => {
  const before = await versions();
  await inFloat(() => gravityTo(2400));
  await seenIs('gravity', 2400);
  await inFloat(() => click('.cds-tune-block button', '采纳'));
  await until('写进文件', async () => (await onDisk()).gravity === 2400);
  assert.equal(await versions(), before + 1);
  await wordIs('gravity', '2400');
  await inFloat(() => until('写着已采纳', async () => (await each('.cds-tune-done')).length === 1));
  if (IOS) await inFloat(() => click('.cds-tune-actions button', '撤销'));
  else await floating.frame.key('z', { modifiers: 4 });
  await until('撤了', async () => (await onDisk()).gravity === 1800);
  await wordIs('gravity', '1800');
  await seenIs('gravity', 1800);
});

step('float-undo', '采纳了就地退：「还原」那颗换成「撤销」，数、文件、画面都回去；动了滑杆、换了面板又是「还原」；别处改过的不动', async () => {
  const foot = () => inFloat(() => each('.cds-tune-actions button, .cds-tune-done'));
  const footIs = (...wanted) => until(`脚上是「${wanted.join('」「')}」`, async () => JSON.stringify(await foot()) === JSON.stringify(wanted) || Promise.reject(new Error((await foot()).join())));
  const press = (name) => inFloat(() => click('.cds-tune-actions button', name));
  /** 名字那一排：采纳过的后面有勾，撤掉了就没有。 */
  const ticked = (on) => inFloat(() => until(on ? '名字后面有勾' : '勾没了', async () => (await each(`[role="tab"][data-id="${proposal}"]`)).some((one) => one.includes('✓') === on)));
  await ticked(false);
  await footIs('还原', '采纳');
  await inFloat(() => gravityTo(2400));
  await footIs('还原', '采纳');
  await press('采纳');
  await footIs('撤销', '已采纳');
  await until('写进文件', async () => (await onDisk()).gravity === 2400);
  await ticked(true);
  await shotFloat('浮窗采纳了');
  await press('撤销');
  await until('文件回来了', async () => (await onDisk()).gravity === 1800);
  await ticked(false);
  await footIs('还原', '采纳');
  assert.equal(await valueOf('重力'), '1800');
  await seenIs('gravity', 1800);
  await wordIs('gravity', '1800');

  // 采纳了又动：退回的是采纳后的数。
  await inFloat(() => gravityTo(2600));
  await press('采纳');
  await footIs('撤销', '已采纳');
  await inFloat(() => gravityTo(2900));
  await footIs('还原', '采纳');
  await press('还原');
  await footIs('撤销', '已采纳');
  assert.equal(await valueOf('重力'), '2600');
  await until('文件没动', async () => (await onDisk()).gravity === 2600);
  const other = `[role="tab"]:not([data-id="${proposal}"])`;
  const back = async () => {
    await inFloat(() => click(`[role="tab"][data-id="${proposal}"]`));
    await footIs('撤销', '已采纳');
  };
  await inFloat(() => click(other));
  await footIs('还原', '采纳');
  const theirs = await valueOf('重力');
  await back();
  // 换到另一块、还没重画的那一下，手上的旧滑杆又动了：不写到新的那块上。
  await inFloat(() => ev(`(() => { const thumb = ${DEEP}('[data-tune-panel] [role="slider"]')[0]; document.querySelector(${JSON.stringify(other)}).click(); thumb.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true, composed: true })); })()`));
  await footIs('还原', '采纳');
  assert.equal(await valueOf('重力'), theirs, '旧滑杆动了新面板');
  await back();
  await press('撤销');
  await until('文件回来了', async () => (await onDisk()).gravity === 1800);

  // 一次采纳改了几个，别处又改了其中一个：退得了的照退，别处改的不动。
  const before = await onDisk();
  await inFloat(() => gravityTo(2600));
  await inFloat(() => drag('爽快', [0, 1], [1]));
  await press('采纳');
  await footIs('撤销', '已采纳');
  const adopted = await until('写进文件', async () => { const now = await onDisk(); return now.gravity === 2600 && now; });
  assert.notEqual(adopted.shake, before.shake);
  await writeFile(join(WORKSPACE, FILE), `${JSON.stringify({ ...adopted, gravity: 2222 }, null, 2)}\n`);
  await footIs('撤销', '采纳');
  await press('撤销');
  await until('别的退了', async () => (await onDisk()).shake === before.shake);
  assert.deepEqual(await onDisk(), { ...before, gravity: 2222 });
  await footIs('还原', '采纳');
  await writeFile(join(WORKSPACE, FILE), `${JSON.stringify(before, null, 2)}\n`);
  await seenIs('gravity', 1800);
});

step('float-steps', `撤销跟着浮窗来回：浮窗里采纳的，${IOS ? '关掉' : '停回'}以后页内退得了；页内采纳的，弹出去浮窗里退得了；两边都改过，按做的先后一步步退`, async () => {
  const start = await onDisk();
  const press = (name) => inFloat(() => click('.cds-tune-actions button', name));
  const canPress = (name) => inFloat(() => until(`脚上有「${name}」`, async () => (await each('.cds-tune-actions button')).includes(name)));
  const home = async () => {
    // 点了要走，紧跟着的撤销键不算。
    await inFloat(() => ev(`(() => { document.querySelector('${IOS ? '[data-id="close"]' : '[data-id="back"]'}').click(); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true })); })()`));
    await floatClosed('浮窗收了');
  };
  const jumpTo = async (value) => {
    await click('[data-value="jumpSpeed"]');
    await frame.type(String(value));
    await frame.key('Enter');
    await until('写进文件', async () => (await onDisk()).jumpSpeed === value);
  };
  /** 文件、清单、画面都是这两个数，别的没动。 */
  const all = async (gravity, jumpSpeed) => {
    const now = JSON.stringify({ ...start, gravity, jumpSpeed });
    await until(`文件是 ${gravity}、${jumpSpeed}`, async () => { const text = JSON.stringify(await onDisk()); return text === now || Promise.reject(new Error(text)); });
    await wordIs('gravity', String(gravity));
    await wordIs('jumpSpeed', String(jumpSpeed));
    await seenIs('gravity', gravity);
    await seenIs('jumpSpeed', jumpSpeed);
  };

  await inFloat(() => gravityTo(2400));
  await press('采纳');
  await all(2400, 620);
  await home();
  await shot('浮窗里采纳的带回来了');
  await act('undo');
  await all(1800, 620);
  await act('redo');
  await all(2400, 620);
  await act('undo');
  await all(1800, 620);

  await openPanel();
  await gravityTo(2600);
  await click('.cds-tune-block button', '采纳');
  await all(2600, 620);
  await popOut(screen);
  await canPress('撤销');
  await shotFloat('页内采纳的带出去了');
  await press('撤销');
  await all(1800, 620);

  // 页内、浮窗、页内各改一步，再合到一起。
  await jumpTo(700);
  await inFloat(() => gravityTo(2400));
  await press('采纳');
  await all(2400, 700);
  await jumpTo(800);
  await home();
  await all(2400, 800);
  for (const now of [[2400, 700], [1800, 700], [1800, 620]]) {
    await act('undo');
    await all(...now);
  }
  await openPanel();
  await popOut(screen);
  await canPress('还原');
});

step('float-back', IOS ? '关掉浮窗：画面回到文件里的，参数页接着用刚才的数' : '停回右边：参数页上那一块开了，接着用刚才的数；浮窗收了', async () => {
  await inFloat(() => gravityTo(2900));
  await seenIs('gravity', 2900);
  const text = await onDisk();
  const go = IOS ? '[data-id="close"]' : '[data-id="back"]';
  const { promise, resolve } = Promise.withResolvers();
  floats.homes.length = 0;
  if (!IOS) {
    // 参数页没开着：浮窗留着，说一句，接着能用。
    floats.away = true;
    await inFloat(() => click(go));
    await until('说参数页没开着', async () => (await line())?.text.includes('参数页没开着'));
    floats.away = false;
    await inFloat(() => gravityTo(2800));
    await seenIs('gravity', 2800);
    await inFloat(() => gravityTo(2900));
    await seenIs('gravity', 2900);
  }
  // 点了要走，话还在路上：再点、再拖、按键、采纳、换面板都不算，也只说一遍。
  floats.homes.length = 0;
  floats.hold = promise;
  await inFloat(() => ev(`(() => {
    const go = document.querySelector(${JSON.stringify(go)});
    const thumb = ${DEEP}('[data-tune-panel] [role="slider"]')[0];
    const key = (on, more) => on.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, composed: true, ...more }));
    window.__meddle = () => {
      go.click();
      document.querySelector('[data-id="close"]').click();
      key(thumb, { key: 'ArrowRight' });
      key(window, { key: 'z', metaKey: true });
      const buttons = (of) => ${DEEP}('button').filter((one) => one.matches(of));
      if (buttons('.cds-tune-actions button').length === 0) throw new Error('脚上没有按钮');
      for (const one of [...buttons('.cds-tune-actions button').reverse(), ...buttons('[role="tab"]')]) one.click();
    };
    go.click();
    __meddle(); // 还没重画的那一下
  })()`));
  await until('话送出去了', () => floats.homes.length === 1);
  await inFloat(() => ev('__meddle()'));
  await sleep(150);
  assert.equal(await valueOf('重力'), '2900', '要走了还动得了');
  assert.equal((await windowed()).closed, false, '话没送到就关了');
  resolve();
  floats.hold = null;
  await floatClosed('浮窗收了');
  assert.deepEqual([floats.homes.length, floats.homes[0].act, floats.homes[0].inputs.gravity], [1, IOS ? 'keep' : 'panel', 2900]);
  assert.deepEqual(await onDisk(), text, '要走了还采纳了');
  if (IOS) {
    await seenIs('gravity', 1800);
    await openPanel();
  }
  await until('参数页的面板停在带回来的数上', async () => (await each('[data-tune-panel] [role="slider"]', '(node) => node.getAttribute("aria-valuenow")'))[0] === '2900');
  await seenIs('gravity', 2900);
  await wordIs('gravity', '1800 → 2900');
});

step('float-old', '进旧版本：那一块收起、试着的收回、取值留着；浮窗说的是现在的，不跟着变，在浮窗里拖画面照样变', async () => {
  const look = async () => {
    await click('.ca-chrome [data-opens="name"]');
    const old = await until('列表里有旧版本', () => ev(`(() => { const list = [...document.querySelectorAll('.ca-chrome .cc-versions [data-id]')]; return list.length > 2 && list.at(-1).dataset.id; })()`));
    await ev(`document.querySelector('.ca-chrome .cc-versions').scrollTo(0, 9999)`);
    await click(`.ca-chrome .cc-versions [data-id="${old}"]`);
    await until('清单只能看了', () => ev(`Boolean(document.querySelector('.tn-page.tn-old'))`));
  };
  const reading = () => ev(`Boolean(document.querySelector('.tn-page.tn-old'))`);
  const text = await onDisk();
  // 先在参数页上留半句没发的话：浮窗和参数页共用客户端那一格，它不能把这句盖掉。
  if (IOS) await click('[data-id="close-block"]');
  await click('[data-key="coyote"] .tn-name');
  await click('.ca-chrome .cc-pop:not([hidden]) [data-id="say"]');
  await until('写字的框', async () => (await each('textarea', '(node) => node.getRootNode().activeElement === node')).includes(true));
  await frame.type('再宽一点');
  await until('存了底', () => JSON.stringify(kept ?? '').includes('再宽一点'));
  await escape();
  await until('卡片收了', async () => (await cards()).length === 0);
  if (IOS) await openPanelFromCorner();
  await look();
  assert.equal(await blockOpen(), false, '那一块没收');
  await seenIs('gravity', 1800);
  await click('.ca-chrome [data-id="leave"]');
  await until('回到现在', async () => !(await reading()));
  await openPanel();
  await until('接着用刚才的数', async () => (await each('[data-tune-panel] [role="slider"]', '(node) => node.getAttribute("aria-valuenow")'))[0] === '2900');
  await seenIs('gravity', 2900);

  await popOut(screen);
  await look();
  if (IOS) await chrome.closeAll();
  await seenIs('gravity', 2900);
  assert.equal(await valueOf('重力'), '2900');
  await inFloat(() => gravityTo(2500));
  await seenIs('gravity', 2500);
  assert.equal(await reading(), true, '在浮窗里拖，把旧版本收了');
  await wordIs('gravity', '1800');
  await shot('看旧版本时浮窗开着');
  await inFloat(() => click(IOS ? '[data-id="close"]' : '[data-id="back"]'));
  await floatClosed('浮窗收了');
  if (IOS) {
    await seenIs('gravity', 1800);
    assert.equal(await reading(), true, '关掉浮窗，把旧版本收了');
    await openPanelFromCorner();
  }
  await until('回到现在', async () => !(await reading()));
  await until('那一块开着，是浮窗里的数', async () => (await each('[data-tune-panel] [role="slider"]', '(node) => node.getAttribute("aria-valuenow")'))[0] === '2500');
  await seenIs('gravity', 2500);
  await wordIs('gravity', '1800 → 2500');
  assert.deepEqual(await onDisk(), text);
  assert.deepEqual(await floating.on.evaluate(`__float.calls.filter(([method]) => method === 'state').length`), 0, '浮窗动了留底的那一格');
  assert.ok(JSON.stringify(kept).includes('再宽一点'), '参数页上写到一半的话没了');
  if (IOS) await click('[data-id="close-block"]');
  await click('[data-key="coyote"] .tn-mark.tn-draft');
  await until('那句还在', async () => (await each('textarea', '(node) => node.value')).includes('再宽一点'));
  await clear();
  await escape();
  await until('清了', () => !kept?.words?.length);
  if (IOS) await openPanelFromCorner();
  await seenIs('gravity', 2500);
});

step('float-refused', IOS ? '客户端开不出浮窗：底中说一句，面板还在' : WIDTH < 640 ? '客户端开不出浮窗：底中说一句，面板还在' : '客户端开不出浮窗：照旧弹成页内的小窗，能停回去', async () => {
  floats.refuse = true;
  await click('.ca-chrome [data-id="pop"]');
  if (WIDTH < 640) await hinted('没弹出去');
  else {
    await until('页内的小窗', () => ev(`Boolean(document.querySelector('.ca-chrome .cc-dock-float'))`));
    await click('.ca-chrome [data-id="pop"]');
    await until('停回去了', () => ev(`!document.querySelector('.ca-chrome .cc-dock-float')`));
  }
  floats.refuse = false;
  assert.equal(await blockOpen(), true);
});

step('float-gone', 'App 重开、文件没了、模块不应：都自己收掉，没画出来过坏的', async () => {
  await popOut(screen);
  const again = floats.target;
  const drew = () => floating.on.evaluate(`__float.calls.some(([method, params]) => method === 'layout' && params.surfaces.length > 0)`);
  // App 重开：客户端照原样再开一遍（带着同一份 args）。
  await inFloat(() => click('[data-id="close"]'));
  await floatClosed('关掉了');
  floats.target = again;
  await mountFloat(screen);
  await floatClosed('再开一遍的自己收了');
  assert.equal(await drew(), false, '再开一遍的画出来过');
  // 后端也重启过、票都忘了：弹出来太久的照样不开。
  floats.target = { ...again, args: { ...again.args, ticket: 'ticket-old', at: Date.now() - 61_000 } };
  await mountFloat(screen);
  await floatClosed('太久的自己收了');
  assert.equal(await drew(), false, '太久的画出来过');
  // 文件没了：隔一会儿收；存盘那种一删一写不算。
  await openPanel();
  await popOut(screen);
  const text = await readFile(join(WORKSPACE, FILE), 'utf8');
  await rm(join(WORKSPACE, FILE));
  await sleep(700);
  await writeFile(join(WORKSPACE, FILE), text);
  await sleep(1700);
  assert.equal((await windowed()).closed, false, '一删一写也收了');
  await rm(join(WORKSPACE, FILE));
  await floatClosed('文件没了，收了');
  await writeFile(join(WORKSPACE, FILE), text);
  // 模块不应：开着的断了会等一阵，没开成的也只等一阵。
  floats.fast = 30;
  // 文件不在时顶上多一行字，清单被推下去；等它缓过来、跳回原处，再点。
  await until('参数页缓过来', () => ev(`document.querySelector('.ca-status').textContent === '已保存'`));
  await openPanel();
  await popOut(screen);
  floats.down = true;
  for (const one of streams) one.destroy();
  await floatClosed('断了收了');
  floats.target = { ...again, args: { ...again.args, ticket: 'ticket-new', at: Date.now() } };
  await mountFloat(screen);
  await floatClosed('没开成收了');
  assert.equal(await drew(), false, '没开成的画出来过');
  floats.down = false;
  floats.fast = 1;
  for (const one of [page, screen]) for (const said of one.problems) if (/ERR_EMPTY_RESPONSE|ERR_INCOMPLETE_CHUNKED/.test(said)) floats.said.add(said); // 刚才故意断的
  await visit({ dark: true });
  await liveIs('on');
  await roomy(screen, [480, 320]);
});

step('bar', IOS ? '右下那颗是「更多」：撤销、重做、在画面里选、重新载入画面都在里面' : '底边一排：撤销、重做、在画面里选、重新载入画面', async () => {
  const names = (where) => ev(`[...document.querySelectorAll('.ca-chrome ${where} button[data-id]')].filter((one) => one.getClientRects().length).map((one) => one.dataset.id)`);
  if (!IOS) return assert.deepEqual((await names('')).filter((id) => ['undo', 'redo', 'pick', 'reload'].includes(id)), ['undo', 'redo', 'pick', 'reload']);
  await chrome.closeAll();
  assert.equal(await ev(`document.querySelector('.ca-chrome .cc-plus button').getAttribute('aria-label')`), '更多');
  await click('.ca-chrome .cc-plus button');
  await until('四样都在', async () => { const now = await names('[data-layer]'); return JSON.stringify(now) === JSON.stringify(['undo', 'redo', 'pick', 'reload']) || Promise.reject(new Error(now.join())); });
  await shot('更多');
  await chrome.closeAll();
});

step('switched', '画面换去接另一份：照实说，点「换到这份」换回来', async () => {
  await writeFile(join(WORKSPACE, 'other.tune'), '{ "gravity": 1 }\n');
  const service = async (route, body) => (await services.get('files')(new Request(`http://service${route}`, { method: 'POST', body: JSON.stringify(body) }), { caller: { local: true }, signal: new AbortController().signal })).json();
  const other = await service('/open', { session: SESSION, path: 'other.tune', format: 'tune' });
  await service(`/files/${other.id}/live/allow`, { port: gamePort }); // 人在另一份的参数页上点的
  const { acts } = await liveIs('elsewhere');
  assert.deepEqual(acts, ['换到这份']);
  await shot('正接着另一份');
  await click('.tn-live [data-live="allow"]');
  const now = await until('换回来了', async () => { const { kind } = await live(); return ['on', 'closed'].includes(kind) && kind; });
  if (now === 'closed') await openGame();
  await liveIs('on');
});

step('closed', '整页关了：画面收回试着的；再打开接着用，不用再点头', async () => {
  await visit();
  await seenIs('gravity', 1800);
  await liveIs('on');
});

step('screen-off', '画面关了：照实说，「重新载入画面」点不了', async () => {
  await screen.close();
  screen = null;
  const { text } = await liveIs('closed');
  assert.match(text, /画面关了/);
  await chrome.closeAll();
  if (IOS) await click('.ca-chrome .cc-plus button');
  await until('点不了了', () => ev(`document.querySelector('.ca-chrome [data-id="reload"]').disabled || document.querySelector('.ca-chrome [data-id="reload"]').getAttribute('aria-disabled') === 'true'`));
  await shot('画面关了');
});

step('errors', '没有没处理的错误', async () => {
  const trace = await ev('({ errors: __codaArtifacts.errors, csp: __codaArtifacts.csp })');
  assert.deepEqual(trace, { errors: [], csp: [] });
  // 面板自己打开时把焦点给它；人还没点过这个框，测试台这种跨进程的框里不许。
  assert.deepEqual(pages.flatMap((one) => one.problems).filter((one) => !one.includes('focus-without-user-activation') && !one.includes('重力不能是这个数') && !floats.said.has(one)), []);
});

const passed = new Set();
const timer = setTimeout(() => {
  console.error('测试台超过 180 秒，停下');
  process.exit(1);
}, 180_000);
try {
  for (const { id, title, run } of steps) {
    if (QUICK && !QUICK.includes(id)) continue;
    try {
      const note = await run();
      passed.add(id);
      console.log(`ok  ${id}  ${title}${note ? `：${note}` : ''}`);
    } catch (error) {
      bad += 1;
      await shot(`失败-${bad}`).catch(() => {});
      console.log(`不对  ${id}  ${title}\n    ${error.message}`);
      break; // 一条走到底：后面的都靠前面的
    }
  }
} finally {
  clearTimeout(timer);
  await browser.close();
  await plugin.deactivate();
  await plugin.buffer.close();
  for (const one of [server, game]) {
    one.close();
    one.closeAllConnections();
  }
  await rm(WORK, { recursive: true, force: true });
}
// --quick：清单里的每一步都要通过。没跑到的不算过；这里没有这个编号（改了名、删了）也落在这里。
const missed = (QUICK ?? []).filter((id) => !passed.has(id));
if (missed.length) console.log(`--quick 清单里没通过或没跑到：${missed.join('、')}`);
console.log(`${NAME}（${WIDTH}×${HEIGHT}）：${bad ? '没走完' : `${passed.size} 步都对`}，${((Date.now() - t0) / 1000).toFixed(1)} 秒`);
process.exitCode = bad || missed.length ? 1 : 0;
