// 参数页（.tune）的测试台：真的插件模块和转发口、真的视图、本机无头 Chrome。旁边再开一页当运行中的画面：一个真的小网页，
// 照技能 tune 里那两行接线，经转发口打开。外框和别的测试台共用一份（harness-host.mjs）。
//   node scripts/harness-tune.mjs                  Mac 的尺寸
//   node scripts/harness-tune.mjs --size=320x700   换一个尺寸
//   node scripts/harness-tune.mjs --ios            iPhone 的尺寸
// 画面用软件渲染，HARNESS_GPU=1 用这台机器的显卡（和 harness.mjs 一样）。
// 一条走到底：端口被占 → 没有画面 → 不接、点头 → 拖动画面跟着变 → 采纳 → 撤销 → 就地改 → 重新载入 → 看旧版本 → 接着另一份、换回来 → 画面关了。截图在 .cache/harness-tune/<名字>/。
// 调整那一块还没接上：开面板、动滑杆经页面留的口子（__codaArtifacts.panels），别的都是真的点。测不到的：WebKit、真机键盘、网页预览里两页同时在不在。
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as plugin from '../plugin/main.mjs';
import { ARTIFACT_KIND } from '../plugin/lib/tools.mjs';
import { launch } from './cdp.mjs';
import { chromeTools } from './chrome-steps.mjs';
import { ENTRY, TYPES, entryHtml, hostPage, relay } from './harness-host.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PLUGIN = join(ROOT, 'plugin');
const IOS = process.argv.includes('--ios');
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
  compute: '(inputs, artifact, kit) => [...(inputs.gravity === 1800 ? [] : kit.set({ gravity: inputs.gravity })), ...kit.toward({ shake: 6 }, inputs.crisp)]',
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

// ---- 游戏：照技能里的两行接线 ----

const GAME = `<!doctype html><meta charset="utf-8"><title>跳一跳</title><p id="ball">●</p>
<script src="/__tune/tune.js"></script>
<script type="module">
  const params = await (await fetch('./${FILE}', { cache: 'no-store' })).json();
  window.tune?.(params, (now) => { window.told = { ...now }; });
  const frame = () => { ball.style.transform = 'translateY(' + params.gravity / 20 + 'px)'; window.now = { ...params }; requestAnimationFrame(frame); };
  frame();
</script>`;
const game = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://game');
  if (pathname === '/') return res.writeHead(200, { 'content-type': TYPES['.html'] }).end(GAME);
  if (pathname === `/${FILE}`) return res.writeHead(200, { 'content-type': TYPES['.json'] }).end(await readFile(join(WORKSPACE, FILE)));
  res.writeHead(404).end();
});
const gamePort = await listen(game);

// ---- 给视图的服务 ----

const loaded = new Map(); // 视图自己的文件：路径 → 字节数
const read = async (req) => Buffer.concat(await Array.fromAsync(req));
let view = null;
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
      return res.writeHead(200, { 'content-type': TYPES['.json'] }).end(JSON.stringify({ value: null }));
    }
    if (url.pathname.startsWith('/service/')) {
      const [, , id, ...rest] = url.pathname.split('/');
      const body = req.method === 'GET' ? null : await read(req);
      const aborted = new AbortController();
      res.on('close', () => aborted.abort());
      const response = await services.get(id)(new Request(`http://service/${rest.join('/')}${url.search}`, { method: req.method, headers: req.headers, body }), { caller: { local: true }, signal: aborted.signal });
      res.writeHead(response.status, { ...Object.fromEntries(response.headers), 'access-control-allow-origin': '*' });
      return response.body ? await relay(response.body, res, { holdOver: !IOS && rest.at(-1) === 'events' ? 32 * 1024 : null }) : res.end();
    }
    const file = normalize(decodeURIComponent(url.pathname.slice('/view/'.length)));
    const body = url.pathname.startsWith('/view/') && !file.startsWith('..') && await readFile(join(PLUGIN, file)).catch(() => null);
    if (!body) return res.writeHead(404, { 'access-control-allow-origin': '*' }).end();
    loaded.set(file, body.length);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
    res.end(file === ENTRY ? entryHtml(body, { origin: ORIGIN, session: SESSION, platform: IOS ? 'ios' : 'mac', args: { path: FILE }, limits: true }) : body);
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
let proposal; // 助手交来的那块面板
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
async function visit({ dark = false } = {}) {
  if (page) await page.close();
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

/** 点得到的地方：停稳了、没被盖住。 */
const spotOf = (selector) => until(`能点 ${selector}`, () => ev(`(async () => {
  const look = () => { const node = [...document.querySelectorAll(${JSON.stringify(selector)})].find((one) => one.getClientRects().length > 0 && !one.disabled); const box = node?.getBoundingClientRect(); return node && { node, x: box.x + box.width / 2, y: box.y + box.height / 2 }; };
  const first = look();
  for (let i = 0; i < 3; i += 1) await new Promise((done) => requestAnimationFrame(done));
  const now = look();
  if (!now || first?.x !== now.x || first.y !== now.y) return null;
  const hit = document.elementFromPoint(now.x, now.y);
  if (!now.node.contains(hit)) throw new Error('被盖住了：' + hit?.outerHTML.slice(0, 160));
  return { x: now.x, y: now.y };
})()`));
const click = async (selector) => {
  const { x, y } = await spotOf(selector);
  await frame.click(x, y);
};
/** 底边的一颗；手机上先点开右下那颗，用完收掉。 */
async function act(id) {
  if (!IOS || id === 'restore-part') return click(`.ca-chrome [data-id="${id}"]`);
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
  proposal = answer.proposal;
  screen = await browser.page({ width: 480, height: 320 });
  gameLink = answer.live.link.replace('PORT', String(gamePort));
  await screen.goto(gameLink);
};
const versions = async () => (await agent('versions', { file: FILE })).versions.length;
const panel = (code) => ev(`(async () => { const { panels } = window.__codaArtifacts; ${code} })()`);

// ---- 走 ----

const t0 = Date.now();
let bad = 0;
const steps = [];
const step = (title, run) => steps.push({ title, run });
async function escape() {
  for (const type of ['rawKeyDown', 'keyUp']) await frame.call('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
}
const chrome = chromeTools({ ev, until, sleep, click, IOS, escape, press: (x, y) => frame.click(x, y), shot: async () => {} });

step('端口被别的程序占着：照实说，清单照样能用', async () => {
  await visit();
  const { text, acts } = await liveIs('problem');
  assert.match(text, /被别的程序占着/);
  assert.deepEqual(acts, []);
  await shot('端口被占');
  await new Promise((resolve) => spare.close(resolve));
  loaded.clear();
});

step('打开：清单照文件里的先后，画面那一行说还没有画面；只载入自己的编辑器', async () => {
  await visit();
  assert.deepEqual((await rows()).map(([name, value]) => [name, value]), [['gravity', '1800'], ['jumpSpeed', '620'], ['coyote', '0.1'], ['shake', '2'], ['hitstop', '0.02'], ['trail', '开'], ['music', '夜里'], ['offset', '-12']]);
  const { text, acts } = await liveIs('none');
  assert.match(text, /还没打开/);
  assert.deepEqual(acts, []);
  const files = [...loaded.keys()];
  assert.deepEqual(files.filter((file) => /^view\/(editor|editor-markdown)\/|codemirror|kits\/(board|markdown)|\/lib\/text\//.test(file)), [], '取了别的编辑器的东西');
  // 右上的「调整」「批注」还没接，公用的四角检查等接上再用。
  const now = await chrome.boxes();
  const [corner, other] = [now.tl, IOS ? now.plus : now.bar];
  assert.ok(corner && other && !now.shell, JSON.stringify(now));
  for (const { x, y, w, h } of [corner, other]) assert.ok(x >= 0 && y >= 0 && x + w <= WIDTH && y + h <= HEIGHT, `出了页面：${JSON.stringify(now)}`);
  await shot('没有画面');
  const total = [...loaded.values()].reduce((sum, bytes) => sum + bytes, 0);
  const own = files.filter((file) => file.startsWith('view/editor-tune/')).reduce((sum, file) => sum + loaded.get(file), 0);
  return `编辑器 ${(own / 1000).toFixed(1)} KB，打开这一页一共 ${(total / 1000).toFixed(1)} KB、${files.length} 个文件（没压缩）`;
});

step('人点了链接：清单上出来「允许」；画面那边先看不到游戏', async () => {
  await openGame();
  const { text, acts } = await liveIs('ask');
  assert.ok(text.includes(String(gamePort)));
  assert.deepEqual(acts, ['允许', '不接']);
  assert.equal(await screen.evaluate('Boolean(window.ball)'), false, '没点头就给看了');
  await shot('有画面在等');
});

step('点「不接」：不问了，画面还是看不到游戏；再点一次链接又问', async () => {
  await click('.tn-live [data-live="deny"]');
  await liveIs('none');
  assert.equal(await screen.evaluate('Boolean(window.ball)'), false);
  await openGame();
  await liveIs('ask');
});

step('点「允许」：画面自己进到游戏，值就是文件里的', async () => {
  await click('.tn-live [data-live="allow"]');
  await liveIs('on');
  await seenIs('gravity', 1800);
  await shot('接着');
});

step('拖动：画面当场跟着变，清单写着 1800 → 3000、没变的变淡；文件不动，不成版本', async () => {
  const before = await versions();
  await panel(`window.held = panels.open(${JSON.stringify(proposal)});`);
  for (const gravity of [2000, 2400, 2700, 3000]) {
    await panel(`held.set({ gravity: ${gravity} });`);
    await sleep(30);
  }
  await seenIs('gravity', 3000);
  await wordIs('gravity', '1800 → 3000');
  assert.deepEqual((await rows()).filter(([, , dim]) => !dim).map(([name]) => name), ['gravity']);
  assert.deepEqual(await onDisk(), FEEL);
  assert.equal(await versions(), before);
  assert.equal((await screen.evaluate('window.told')).gravity, 3000);
  await shot('正在拖');
});

step('采纳：写进文件，成一版，画面停在这儿', async () => {
  const before = await versions();
  await panel('await held.adopt(); return true;');
  await until('写进文件', async () => (await onDisk()).gravity === 3000);
  await wordIs('gravity', '3000');
  assert.ok((await rows()).every(([, , dim]) => !dim));
  await seenIs('gravity', 3000);
  assert.equal(await versions(), before + 1);
  await shot('采纳后');
});

step('撤销、重做：文件、清单、画面一起回去、回来', async () => {
  await act('undo');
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

step('就地改：点值、打字、回车，画面跟着变，能撤；不是数的说一句；真假点一下就换', async () => {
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
  await click('[data-key="gravity"] .tn-name');
  await wordIs('offset', '-3');
  await act('undo');
  await wordIs('offset', '-12');
});

step('试着的时候就地改别的：试着的还在，两样一起到画面', async () => {
  await panel('held.set({ gravity: 2500 });');
  await seenIs('gravity', 2500);
  await click('[data-value="coyote"]');
  await frame.type('0.2');
  await frame.key('Enter');
  await seenIs('coyote', 0.2);
  await wordIs('gravity', '1800 → 2500');
  await seenIs('gravity', 2500); // 文件一变模块先收回，面板重算了再推
  await panel('held.dismiss();');
  await seenIs('gravity', 1800);
  await act('undo');
  await seenIs('coyote', 0.1);
});

step('重新载入画面：游戏那一页真的重新载入，值还是文件里的', async () => {
  await screen.evaluate('window.before = true');
  await act('reload');
  await until('重新载入了', async () => (await screen.evaluate('window.before === undefined && Boolean(window.now)')) === true);
  await seenIs('gravity', 1800);
  await liveIs('on');
});

step('助手改了文件：清单和画面都跟上', async () => {
  await writeFile(join(WORKSPACE, FILE), `${JSON.stringify({ ...FEEL, hitstop: 0.05 }, null, 2)}\n`);
  await wordIs('hitstop', '0.05');
  await seenIs('hitstop', 0.05);
});

step('看旧版本：整张清单换成那一版、只能看；选中一个「恢复这一个」，回到现在', async () => {
  await click('.ca-chrome [data-opens="name"]');
  const old = await until('列表里有旧版本', () => ev(`(() => { const list = [...document.querySelectorAll('.ca-chrome .cc-versions [data-id]')]; return list.length > 2 && list.at(-1).dataset.id; })()`));
  await ev(`document.querySelector('.ca-chrome .cc-versions').scrollTo(0, 9999)`);
  await click(`.ca-chrome .cc-versions [data-id="${old}"]`);
  await until('清单只能看了', () => ev(`Boolean(document.querySelector('.tn-page.tn-old'))`));
  await wordIs('hitstop', '0.02');
  assert.equal(await ev(`[...document.querySelectorAll('.tn-value')].every((one) => one.disabled)`), true);
  assert.equal(await ev(`document.querySelector('.tn-live').getClientRects().length`), 0);
  await shot('看旧版本');
  await click('[data-key="hitstop"] .tn-name');
  await shot('选中一行');
  await act('restore-part');
  await until('写进文件', async () => (await onDisk()).hitstop === 0.02);
  // 窄处那一条放不下「看现在的」（外框正在改），先按 Esc 回来。
  if (WIDTH < 480) {
    await escape();
    await until('先放开选中的', () => ev(`!document.querySelector('.tn-picked') && Boolean(document.querySelector('.tn-page.tn-old'))`));
    await escape();
  }
  else await click('.ca-chrome [data-id="leave"]');
  await until('回到现在', () => ev(`!document.querySelector('.tn-page.tn-old')`));
  await wordIs('hitstop', '0.02');
  await seenIs('hitstop', 0.02);
});

step('深色', async () => {
  await visit({ dark: true });
  await liveIs('on');
  await panel(`window.held = panels.open(${JSON.stringify(proposal)}); held.set({ gravity: 3000 });`);
  await wordIs('gravity', '1800 → 3000');
  await seenIs('gravity', 3000);
  await shot('深色');
});

step('画面换去接另一份：照实说，点「换到这份」换回来', async () => {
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

step('整页关了：画面收回试着的；再打开接着用，不用再点头', async () => {
  await visit();
  await seenIs('gravity', 1800);
  await liveIs('on');
});

step('画面关了：照实说，「重新载入画面」点不了', async () => {
  await screen.close();
  screen = null;
  const { text } = await liveIs('closed');
  assert.match(text, /画面关了/);
  if (IOS) await click('.ca-chrome .cc-plus button');
  await until('点不了了', () => ev(`document.querySelector('.ca-chrome [data-id="reload"]').disabled || document.querySelector('.ca-chrome [data-id="reload"]').getAttribute('aria-disabled') === 'true'`));
  await shot('画面关了');
});

step('没有没处理的错误', async () => {
  const trace = await ev('({ errors: __codaArtifacts.errors, csp: __codaArtifacts.csp })');
  assert.deepEqual(trace, { errors: [], csp: [] });
  assert.deepEqual(pages.flatMap((one) => one.problems), []);
});

const timer = setTimeout(() => {
  console.error('测试台超过 90 秒，停下');
  process.exit(1);
}, 90_000);
try {
  for (const { title, run } of steps) {
    try {
      const note = await run();
      console.log(`ok  ${title}${note ? `：${note}` : ''}`);
    } catch (error) {
      bad += 1;
      await shot(`失败-${bad}`).catch(() => {});
      console.log(`不对  ${title}\n    ${error.message}`);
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
console.log(`${NAME}（${WIDTH}×${HEIGHT}）：${bad ? '没走完' : `${steps.length} 步都对`}，${((Date.now() - t0) / 1000).toFixed(1)} 秒`);
process.exitCode = bad ? 1 : 0;
