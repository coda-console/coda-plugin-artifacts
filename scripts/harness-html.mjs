// 网页（.html）界面的测试台：真的插件模块、真的视图、照客户端规矩的假隔离框（harness-embeds.mjs），本机无头 Chrome 或系统的 WebKit。
//   node scripts/harness-html.mjs              Mac 的尺寸（760×700）
//   node scripts/harness-html.mjs --ios        iPhone 的尺寸，用手指（只有 Chrome）
//   node scripts/harness-html.mjs --webkit     系统的 WebKit（只在 macOS 上，鼠标和键盘）
//   node scripts/harness-html.mjs --size=1200x800   换一个尺寸
//   node scripts/harness-html.mjs --only=open,point   只跑名字以这些开头的
//   node scripts/harness-html.mjs --quick [--ios]   只跑要紧的几步（清单在 harness-quick.mjs，项目检查跑的就是它）
//   node scripts/harness-html.mjs --lag=300    框里的手说的话晚这么多毫秒才到外面：偶尔红的多半是这个先后，用它摆成每次都有
//   node scripts/harness-html.mjs --lag=where:300   只晚这一种话（种类见 frame/inside-talk.ts 的 InsideSays）：全都晚时先后不变，摆不出哪一句抢了先
//   node scripts/harness-html.mjs --as=mac-2   截图另放一处，分几份同时跑时用
// 步骤按路分文件，这里只列有哪几份（STEPS）。一份导出 `steps(h)`，回答一串 { id, title, run }；`h` 有什么见 vendor/open-artifacts/packages/html-editor/README.md。
// 每一步自己开一份文件（h.open），所以每步都顺带走了一次换文件。截图在 .cache/harness-html/<mac|phone|webkit>/shots/。
// 和白板、文档的测试台不一样的一处：视图不套在宿主页里，自己就是最外层（来源照样不透明），这样两种浏览器问话的办法一样。
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as plugin from '../plugin/main.mjs';
import { ARTIFACT_KIND, TEXT_KIND } from '../plugin/lib/tools.mjs';
import { mayGo, startEmbeds } from './harness-embeds.mjs';
import { ENTRY, TYPES, entryHtml, inPlace, relay, spent } from './harness-host.mjs';
import { QUICK_STEPS } from './harness-quick.mjs';
import { backHtmlSteps, placeOld } from './harness-back.mjs';
import { talking } from './html-talking.mjs';
import { samplePage } from './html-sample.mjs';
import { learnt, mockStart } from './start-rig.mjs';
import { mockTurns } from './turns-rig.mjs';
import { chrome, webkit } from './inside-browsers.mjs';

const STEPS = ['page', 'point', 'together', 'why', 'tune', 'files', 'guard', 'focus', 'remember', 'load', 'start', 'several', 'ask'];

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PLUGIN = join(ROOT, 'plugin');
const option = (name) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const IOS = process.argv.includes('--ios');
const WEBKIT = process.argv.includes('--webkit');
if (IOS && WEBKIT) throw new Error('系统的 WebKit 没有手指，--ios 只能用 Chrome');
// --quick：只跑清单里的步骤（见 harness-quick.mjs）。
const QUICK = process.argv.includes('--quick') ? QUICK_STEPS.html[IOS ? 'ios' : 'mac'] : null;
const ONLY = QUICK ?? option('only')?.split(',') ?? null;
const [width, height] = option('size')?.split('x').map(Number) ?? (IOS ? [390, 844] : [760, 700]);
const [, LATE, LAG] = /^(?:(\w[\w-]*):)?(\d+)$/.exec(option('lag') ?? '0');
const WORK = join(ROOT, '.cache', 'harness-html', option('as') ?? (WEBKIT ? 'webkit' : IOS ? 'phone' : 'mac'));
const SHOTS = join(WORK, 'shots');
const SESSION = 'harness-session';
const HOST = 'coda-harness.test'; // 不是安全上下文，和真机一样；WebKit 没法改域名，用回环地址
const TOTAL_MS = 1_800_000;
const STEP_MS = 120_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ---- 模块 ---- */

await rm(WORK, { recursive: true, force: true });
await mkdir(join(WORK, 'state'), { recursive: true });
await mkdir(SHOTS, { recursive: true });
const WORKSPACE = await realpath(await mkdtemp(join(tmpdir(), 'coda-artifacts-html-')));
const [services, providers, operations] = [new Map(), new Map(), new Map()];
const register = (map, key, value) => {
  map.set(key, value);
  return { dispose: () => map.delete(key) };
};
const told = []; // 交给会话的：[会话, 字]
const turns = mockTurns(SESSION);
const starts = mockStart(turns);
await plugin.activate(starts.wrap({
  plugin: { id: 'coda-artifacts', path: PLUGIN, state: join(WORK, 'state') },
  views: { register: (id, provider) => register(providers, id, provider) },
  serve: async (id, handler) => register(services, id, handler),
  query: async () => ({ state: 'ready', path: WORKSPACE, project: null }),
  list: async () => [{ id: SESSION, spec: { project: 'harness', parent: null }, status: { title: '改网页的会话', archived: false } }],
  handle: (kind, operation, handler) => register(operations, `${kind} ${operation}`, handler),
  stream: async () => ({ dispose: () => {} }),
  replace: async () => {},
  error: (code, message, more = {}) => Object.assign(new Error(message), { code, ...more }),
  watch: (...args) => turns.watch(...args),
  tell: async (...said) => {
    told.push(said);
    return { told: true };
  },
}), { heartbeatMs: 2000, livePort: 0, ...starts.options }); // 参数页的转发口用随机的：固定的那个这台机器上可能正被占着

const at = (name) => join(WORKSPACE, name);
const disk = (name) => readFile(at(name), 'utf8');
const write = (name, text) => writeFile(at(name), text);
const asAgent = { caller: { local: true, parent: { kind: 'coda/thread@1', id: SESSION, get turnId() { return turns.id; } } } };
/** 助手的工具：`tool` 读写文字，`artifact` 批注、版本、面板。 */
const tool = (operation, input) => operations.get(`${TEXT_KIND} ${operation}`)(input, asAgent);
const artifact = (operation, input) => operations.get(`${ARTIFACT_KIND} ${operation}`)(input, asAgent);
/** 助手把 `old` 换成 `next`：和真的助手一样先读再写，刚好又变了就重新读。 */
async function agent(name, old, next) {
  for (let tries = 0; tries < 20; tries += 1) {
    for (let from = 1; from;) from = (await tool('read', { file: name, from })).next;
    const { written, stale, message } = await tool('write', { file: name, edits: [{ old, new: next }] });
    if (written) return;
    if (!stale) throw new Error(`助手没写进去：${message}`);
  }
  throw new Error('助手一直没写进去');
}

/* ---- HTTP ---- */

// offline：视图连不上模块；frames：哪一种客户端（yes 有隔离框，update 老客户端，no 访客）；held：扣住路径里有 part 的请求，release() 放行，before 时先别交给模块；
// lose：路径合这个正则的下一次请求，模块照做、回答丢掉；broken：视图自己的文件里，路径合这个正则的都回 503，清掉为止（掐断连接的话浏览器会自己再取一遍）；before(路径)：框来取内容时换一份（回答 Response 或 null）；paths：来过哪些请求；opened：交给系统浏览器的地址；backs：告诉客户端上面还有几层（iPhone 的返回由客户端画）。
const net = { offline: false, frames: 'yes', held: null, lose: null, broken: null, before: async () => null, paths: [], opened: [], backs: [] };
const call = (method, path, body, signal = new AbortController().signal) => services.get('files')(new Request(`http://service/${path}`, { method, ...(body ? { body } : {}) }), { caller: { local: true }, signal });
const base = WEBKIT ? '127.0.0.1' : HOST;
const embeds = await startEmbeds({ host: base, read: (path) => call('GET', path.replace(/^files\//, '')), before: (path) => net.before(path) });
const streams = new Set();
let origin;
const views = new Map(); // 开着的窗口：编号 → { opening 先打开哪一份, kept 视图最后存的那一格, hear }
let afresh = false; // 载入时不给上次存的那一格
/** 视图外面那一半：宿主页在真客户端里做的事，这里就在同一页里做。另有 `rig.inside`：在网页里算一句；`rig.sent`：说给框里的话；
 *  `rig.forge(话)`：冒充框里说一句（网页拿到了口子就能这样）；`rig.raw(话)`：同上，连引导脚本的话也能冒充；`rig.first = { kind, say }`：下一次对框里说 `kind` 时抢在它前面答，只抢一次；`rig.dropped`：形状不对、被框外丢掉的话；`rig.kept`：框里最后说的「存储改了哪几项」。 */
const HOSTING = `<script>(() => {
  const base = ORIGIN, view = VIEW, rig = window.__rig = { errors: [], sent: {}, dropped: [], first: null, forge: null };
  // 说给框里的话各记最后一份：画在网页上的东西在封闭的影子里，长什么样只有这里看得到。
  const tell = MessagePort.prototype.postMessage;
  MessagePort.prototype.postMessage = function (message, ...rest) { const kind = message?.inside?.kind; if (kind) rig.sent[kind] = message.inside; if (kind && rig.first?.kind === kind) { const { say } = rig.first; rig.first = null; queueMicrotask(() => rig.forge(say)); } return tell.call(this, message, ...rest); };
  const port = Object.getOwnPropertyDescriptor(MessagePort.prototype, 'onmessage');
  Object.defineProperty(MessagePort.prototype, 'onmessage', { ...port, set(hear) { port.set.call(this, hear && ((event) => {
    rig.raw = (data) => hear.call(this, { data });
    if (event.data?.kind === 'kept') rig.kept = event.data;
    if (!event.data?.inside) return hear.call(this, event);
    rig.forge = (inside) => hear.call(this, { data: { inside } });
    if (LAG && (!LATE || LATE === event.data.inside.kind)) setTimeout(() => hear.call(this, event), LAG); else hear.call(this, event);
  })); } });
  const warn = console.warn;
  console.warn = (...said) => { if (String(said[0]).startsWith('网页说的一句不合形状')) rig.dropped.push(said.map(String).join(' ')); warn.apply(console, said); };
  window.addEventListener('error', (event) => rig.errors.push(String(event.message)));
  window.addEventListener('unhandledrejection', (event) => rig.errors.push(String(event.reason?.message ?? event.reason)));
  const real = window.fetch.bind(window);
  const waiting = new Map();
  let asked = 0;
  window.addEventListener('message', async ({ data, source }) => {
    if (data?.ran) { waiting.get(data.ran)?.(data.value); waiting.delete(data.ran); return; }
    if (source !== window || data?.codaView !== 'call') return;
    let reply;
    try { reply = await (await real(base + '/bridge', { method: 'POST', body: JSON.stringify({ view, method: data.method, params: data.params ?? null }) })).json(); } catch (error) { reply = { error: String(error?.message ?? error) }; }
    if (reply.context) rig.go(reply.context);
    window.postMessage({ codaView: 'reply', id: data.id, ...reply }, '*');
  }, true);
  new EventSource(base + '/events?view=' + view).addEventListener('message', (event) => window.postMessage({ codaView: 'event', name: 'message', value: { message: JSON.parse(event.data), machine: 'harness' } }, '*'));
  rig.back = () => window.postMessage({ codaView: 'event', name: 'back', value: { steps: 1 } }, '*');
  rig.go = (value) => window.postMessage({ codaView: 'event', name: 'context', value }, '*');
  rig.inside = (code) => new Promise((done, fail) => {
    const n = ++asked, frame = [...document.querySelectorAll('.hp-page iframe')].find((one) => one.style.visibility !== 'hidden'); // 还没换到前面的藏着
    if (!frame) return fail(new Error('没有看得见的框'));
    waiting.set(n, done);
    setTimeout(() => waiting.delete(n) && fail(new Error('网页没答')), 5000);
    frame.contentWindow.postMessage({ run: n, code }, '*');
  });
})();</script>`;

async function serve(req, res) {
  const url = new URL(req.url, origin);
  const open = { 'access-control-allow-origin': '*' };
  const body = req.method === 'GET' ? null : Buffer.concat(await req.toArray());
  net.paths.push(url.pathname);
  if (url.pathname === '/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', ...open });
    res.write(': open\n\n');
    let closed = () => {};
    const view = views.get(url.searchParams.get('view')) ?? {};
    providers.get('board').open({ id: `harness-view-${url.searchParams.get('view')}`, view: 'board', context: { session: SESSION, args: null }, caller: { local: true }, postMessage: (message) => res.write(`data: ${JSON.stringify(message)}\n\n`), onMessage: (fn) => { view.hear = fn; }, onContext() {}, onClose: (fn) => { closed = fn; } });
    return void req.on('close', () => closed());
  }
  if (url.pathname === '/bridge') {
    const { view: which, method, params } = JSON.parse(body);
    const view = views.get(which) ?? {};
    let value = null;
    if (method === 'post') await view.hear?.(params.message);
    const context = method === 'open' ? inPlace(SESSION, params.target) : null;
    if (context) view.opening = context.args;
    else if (method === 'open') net.opened.push(params.url);
    if (method === 'back') net.backs.push(params.path);
    if (method === 'state') view.kept = params.value;
    if (method === 'embed') value = embeds.embed(params.url);
    return res.writeHead(200, { 'content-type': TYPES['.json'], ...open }).end(JSON.stringify({ value, ...(context ? { context } : {}) }));
  }
  if (url.pathname.startsWith('/service/')) {
    if (net.offline) return res.destroy();
    const [, , id, ...rest] = url.pathname.split('/');
    const route = rest.join('/');
    const gone = new AbortController();
    res.on('close', () => gone.abort());
    streams.add(res);
    res.on('close', () => streams.delete(res));
    const held = net.held && `${id}/${route}`.includes(net.held.part) ? net.held : null;
    if (held?.before) await held.gate;
    const answer = await services.get(id)(new Request(`http://service/${route}${url.search}`, { method: req.method, headers: req.headers, ...(body?.length ? { body } : {}) }), { caller: { local: true }, signal: gone.signal });
    if (held && !held.before) await held.gate;
    if (net.lose?.test(route)) {
      net.lose = null;
      return res.writeHead(503, open).end();
    }
    res.writeHead(answer.status, { ...Object.fromEntries(answer.headers), ...open });
    return answer.body ? relay(answer.body, res) : res.end();
  }
  if (net.broken?.test(url.pathname)) return res.writeHead(503, open).end();
  const file = url.pathname === '/' ? ENTRY : normalize(decodeURIComponent(url.pathname.slice('/view/'.length)));
  const content = file === ENTRY || (url.pathname.startsWith('/view/') && !file.startsWith('..')) ? await readFile(join(PLUGIN, file)).catch(() => null) : null;
  if (!content) return res.writeHead(404, open).end();
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store', ...open, ...(file === ENTRY ? { 'content-security-policy': 'sandbox allow-scripts' } : {}) });
  if (file !== ENTRY) return res.end(content);
  const which = url.searchParams.get('view');
  const { opening = null, kept = null } = views.get(which) ?? {};
  const page = entryHtml(content, { origin, session: SESSION, platform: IOS ? 'ios' : 'mac', args: opening, limits: true, state: afresh ? null : kept, embeds: net.frames === 'yes' ? embeds.origin : null, frames: net.frames });
  return res.end(page.replace('<head>', () => `<head><base href="${origin}/view/view/">${HOSTING.replace('ORIGIN', JSON.stringify(origin)).replace('VIEW', JSON.stringify(which)).replaceAll('LATE', JSON.stringify(LATE ?? '')).replaceAll('LAG', LAG)}`));
}
const server = createServer((req, res) => serve(req, res).catch((error) => {
  if (!res.destroyed && !res.headersSent) res.writeHead(500).end();
  if (!net.offline) console.error('测试台服务出错：', error);
}));
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
origin = `http://${base}:${server.address().port}`;

/** 扣住地址里有 `part` 的请求，回答放行的办法。`before`：模块也先收不到。 */
function hold(part, { before = false } = {}) {
  let release;
  net.held = { part, before, gate: new Promise((done) => { release = done; }) };
  return () => {
    net.held = null;
    release();
  };
}
/** 断网、恢复：事件流也断。 */
function offline(yes) {
  net.offline = yes;
  if (yes) for (const res of streams) res.destroy();
}

/* ---- 浏览器 ---- */

const DRAW = process.env.HARNESS_GPU ? ['--use-angle=metal', '--enable-gpu-rasterization', '--ignore-gpu-blocklist'] : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const browser = await (WEBKIT ? webkit({ width, height }) : chrome({ width, height, guard: mayGo, touch: IOS, dark: process.argv.includes('--dark'), launch: { args: [`--host-resolver-rules=MAP ${HOST} 127.0.0.1`, '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', ...DRAW], scale: IOS ? 3 : null } }));
const problems = [];
const spilled = []; // 关掉的窗口里丢掉的话
/** 编辑器手里的那一面（README.md 的 desk），在页里用。 */
const DESK = 'window.__codaArtifacts.desk';
let made = 0;
async function until(what, probe, ms = 10_000) {
  let left = ms;
  let last;
  for (let looked = Date.now(); ;) {
    try {
      last = await probe();
      if (last) return last;
    } catch (error) {
      last = error.message;
    }
    const now = Date.now();
    left -= spent(now - looked, 40);
    looked = now;
    if (left <= 0) throw new Error(`${ms / 1000} 秒内没有等到：${what}（最后是 ${JSON.stringify(last)?.slice(0, 3000)}）`);
    await sleep(40);
  }
}
// 连影子树里的一起找（批注的卡片、列表画在里面）。
const ALL = `((selector) => { const out = []; const walk = (root) => { out.push(...root.querySelectorAll(selector)); for (const node of root.querySelectorAll('*')) if (node.shadowRoot) walk(node.shadowRoot); }; walk(document); return out; })`;

/** 一个窗口，和对它看、等、动手的办法。 */
function screen() {
  const id = String(views.size + 1);
  const view = {};
  views.set(id, view);
  let page = null;
  let calls = 0;
  /** 在视图里算一句，可以是异步的（WebKit 那边不会等，所以结果放在页里再来取）。 */
  async function run(code) {
    const n = ++calls;
    await page.evaluate(`void (async () => { try { window.__r${n} = JSON.stringify({ value: await (async () => (${code}))() }); } catch (error) { window.__r${n} = JSON.stringify({ error: String(error?.stack ?? error) }); } })()`);
    for (const end = Date.now() + 15_000; Date.now() < end; await sleep(8)) {
      const said = await page.evaluate(`window.__r${n} ?? ''`);
      if (!said) continue;
      await page.evaluate(`void delete window.__r${n}`);
      const { value, error } = JSON.parse(said);
      if (error) throw new Error(error);
      return value;
    }
    throw new Error(`十五秒没答：${code}`);
  }
  /** 在看得见的那个网页里算一句（样张里带着听话的那一段）。 */
  const inside = (code) => run(`__rig.inside(${JSON.stringify(code)})`);
  /** 每个看得见的 `selector` 用 `look`（函数的源码）看一眼。 */
  const each = (selector, look = '(node) => node.textContent') => run(`${ALL}(${JSON.stringify(selector)}).filter((one) => one.getClientRects().length > 0).map(${look})`);
  /** `look`（页面里的函数，回答位置）连着四帧一样才算停稳。 */
  const settled = (look) => run(`(async () => { const look = ${look}, until = performance.now() + 10_000; for (let last = null, same = 0; ; ) { const now = look(); if (!now) return null; const seen = JSON.stringify(now); same = seen === last ? same + 1 : 0; if (same >= 3) return now; if (performance.now() > until) throw new Error('10 秒还没停稳'); last = seen; await new Promise((done) => requestAnimationFrame(done)); } })()`);
  /**
   * 真的动手。Chrome 的调试协议把鼠标直接放进网页那个框里，外面这一页听不见它走了，还当它停在原来那颗钮上：外框的「鼠标停在上面就不让开」会一直算数。
   * 真的鼠标（系统的 WebKit 里核对过）进框时外面会听见离开，这里补上：先挪出窗口，再到那里。滚轮也是在鼠标停着的地方滚。
   */
  let within = false;
  const act = async (what) => {
    if (!IOS && !WEBKIT && what.x !== undefined) {
      const { x, y } = what;
      const enters = await run(`document.elementFromPoint(${x}, ${y})?.tagName === 'IFRAME'`);
      if (enters && !within) await page.act({ type: 'move', x: -1, y: -1 });
      within = enters;
      if (what.type === 'wheel') await page.act({ type: 'move', x, y });
    }
    await page.act(what);
  };
  /** 点一下（iPhone 上是手指）。坐标是页面的，网页里的也这么点。 */
  const press = async (x, y) => {
    if (!IOS) await act({ type: 'move', x, y });
    await act({ type: 'click', x, y });
  };
  /** 真的点一下 `selector`（文字含 `label` 的那个），先确认停稳了、没被盖住。 */
  async function click(selector, label = '') {
    const spot = await until(`能点「${label || selector}」`, () => settled(`() => {
      const node = ${ALL}(${JSON.stringify(selector)}).find((one) => (one.textContent.includes(${JSON.stringify(label)}) || one.getAttribute('aria-label')?.includes(${JSON.stringify(label)})) && one.getClientRects().length > 0);
      if (!node) return null;
      node.scrollIntoView({ block: 'nearest' });
      const { x, y, width, height } = node.getBoundingClientRect();
      const spot = { x: x + width / 2, y: y + height / 2 };
      let hit = document.elementFromPoint(spot.x, spot.y);
      while (hit?.shadowRoot?.elementFromPoint(spot.x, spot.y)) { const inner = hit.shadowRoot.elementFromPoint(spot.x, spot.y); if (inner === hit) break; hit = inner; }
      if (!node.contains(hit)) throw new Error('被盖住了：' + hit?.outerHTML.slice(0, 120));
      return spot;
    }`));
    await press(spot.x, spot.y);
  }
  /**
   * 网页里 `selector` 的第 `n` 个在页面上的哪里：滚到看得见的地方，停稳了再量。`x`、`y` 是中间。
   * 整页重来以后，网页每 50 毫秒把滚动拉回原来的位置，对上几次才停；人动手就停（editor-kit/src/frame/boot.ts 的 back），这里是脚本滚的，不算动手。
   * 所以滚完在网页里等一拍，比它的长：被拉走了就再滚，稳住了才量。不然量好以后、点下去之前被拉走，点到的是别的东西。
   */
  async function spotOf(selector, n = 0) {
    await inside(`(async () => {
      const node = document.querySelectorAll(${JSON.stringify(selector)})[${n}];
      const where = () => { const { x, y } = node.getBoundingClientRect(); return x + ' ' + y; };
      for (let more = 60; more > 0; more -= 1) {
        node.scrollIntoView({ block: 'center', behavior: 'instant' });
        const was = where();
        await new Promise((done) => setTimeout(done, 60));
        if (where() === was) return;
      }
    })()`);
    return until(`量「${selector}」`, async () => {
      const look = async () => JSON.stringify(await inside(`(() => { const r = document.querySelectorAll(${JSON.stringify(selector)})[${n}].getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()`));
      const [one, two] = [await look(), (await sleep(30), await look())];
      if (one !== two) return null;
      const [x, y, w, h] = JSON.parse(two);
      const place = await run("(() => { const r = document.querySelector('.hp-page').getBoundingClientRect(); return { x: r.x, y: r.y }; })()");
      return { left: place.x + x, top: place.y + y, width: w, height: h, x: place.x + x + w / 2, y: place.y + y + h / 2 };
    });
  }
  /** 真的点一下网页里的 `selector`：外框的东西压在上面就报出来。`fx`、`fy` 是点在它的几成处。回答点的位置。 */
  async function touch(selector, n = 0, { fx = 0.5, fy = 0.5 } = {}) {
    const box = await spotOf(selector, n);
    const [x, y] = [box.left + box.width * fx, box.top + box.height * fy];
    // 刚滚过的话，贴着那一处的留话框要等框里报了新位置才跟上（隔着一条消息和一次渲染）：跟上了还压着才算点不到。
    await until(`网页里的「${selector}」点得到`, () => run(`(() => { const hit = document.elementFromPoint(${x}, ${y}); if (hit?.closest('.hp-page')) return true; throw new Error('上面是：' + (hit?.outerHTML.slice(0, 160) ?? '不在画面里')); })()`), 1000);
    await press(x, y);
    return { ...box, x, y };
  }

  const state = () => run(`${DESK}?.page.state() ?? null`);
  /** 网页在跑，画面就是该有的那一份，而且已经画出来了：框刚换到前面、浏览器还没画过它时，手指点下去会落空。 */
  async function running() {
    const now = await until('网页在跑', async () => { const now = await state(); return now?.how === 'running' && !now.behind && now; }, 20_000);
    const frames = 'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 30))))';
    await inside(frames).catch(() => {}); // 有的网页不带听话的那一段
    await run(frames);
    return now;
  }
  const showing = (text) => until('画面换成了这一份', () => run(`${DESK}?.page.shown()?.text === ${JSON.stringify(text)}`)).then(running);

  /** 写一份网页，换过去，等它跑起来。回答文件名。`wait: false` 不等。 */
  async function open(text = samplePage(), { name = `page-${++made}.html`, wait = true } = {}) {
    if (text !== null) await write(name, text);
    await go(name, { wait });
    return name;
  }
  /** 宿主换参数，不等。重新载入照最近给的给，和真的宿主一样。 */
  function send(name) {
    view.opening = { path: name };
    return run(`void __rig.go(${JSON.stringify({ session: SESSION, args: { path: name } })})`);
  }
  /** 换到一份已经在的文件，和 Coda 客户端一样经桥的 context 事件。 */
  async function go(name, { wait = true } = {}) {
    await send(name);
    await until(`换到 ${name}`, () => run(`window.__codaArtifacts?.page?.name === ${JSON.stringify(name)} && Boolean(${DESK})`), 20_000);
    if (wait) await running();
  }
  /** 整页重新打开，直接打开 `name`（null：客户端没说开哪一份）。`ready`：等到这一句成立，默认等网页的编辑器。 */
  async function visit(name, { wait = true, ready = `Boolean(${DESK})` } = {}) {
    view.opening = name === null ? null : { path: name };
    if (page) spilled.push(...(await dropped().catch(() => [])));
    if (page) problems.push(...page.problems.splice(0), ...(await run('__rig.errors').catch(() => [])));
    await page?.close();
    page = await browser.open(`${origin}/?view=${id}`);
    within = false;
    await until('编辑器挂上了', () => page.evaluate(ready), 60_000);
    if (wait) await running();
  }
  const shot = async (name) => {
    const path = join(SHOTS, `${name}.png`);
    await writeFile(path, await page.shot());
    return path;
  };
  /** 到现在为止被框外丢掉的话，拿走就清空。没拿走的，那一步算没过：手说的真话要是被当成形状不对丢掉，别处只会看到「没反应」。 */
  const dropped = () => run('__rig.dropped.splice(0)');
  async function close() {
    spilled.push(...(await dropped().catch(() => [])));
    problems.push(...page.problems.splice(0), ...(await run('__rig.errors').catch(() => [])));
    await page.close();
  }
  return {
    front: () => page.front?.(),
    run, inside, each, settled, press, click, spotOf, touch, state, running, showing, open, go, send, visit, shot, dropped, close, act,
    key: (key) => page.act({ type: 'key', key }), type: (text) => page.act({ type: 'text', text }),
  };
}

const h = {
  IOS, WEBKIT, width, height, DESK, work: WORK, sleep, until, ...screen(),
  at, disk, write, agent, tool, artifact, turns, told, samplePage, net, hold, offline, embeds, buffer: plugin.buffer, starts,
  /** 会话照聊天里那条能知道的全部（start-rig.mjs）。 */
  learnt: async (name, words, session) => learnt(plugin.comments, (await plugin.buffer.open({ session: SESSION, path: name })).id, words, session),
  /** 页面向模块要的那一种请求，直接交过去；回答里的 JSON。 */
  service: async (method, path, body) => (await call(method, path, body && JSON.stringify(body))).json(),
  /** 再开一个窗口，打开 `name`。用完 close()。 */
  second: WEBKIT ? null : async (name) => {
    const other = screen();
    await other.visit(name);
    // 关了以后把原来那个窗口放回前面：后面的窗口收不到手指。
    return { ...h, ...other, close: async () => { await other.close(); await h.front(); } };
  },
};

/* ---- 跑 ---- */

let ended = false;
async function finish(code) {
  if (ended) return;
  ended = true;
  clearTimeout(watchdog);
  await browser.close();
  for (const one of [server, embeds]) {
    one.closeAllConnections?.();
    one.close();
  }
  await plugin.buffer.close().catch((error) => console.error(`缓冲层关闭时出错：${error.message}`));
  await rm(WORKSPACE, { recursive: true, force: true });
  process.exit(code);
}
const watchdog = setTimeout(() => {
  console.error(`测试台超过 ${TOTAL_MS / 1000} 秒，停止`);
  void finish(1);
}, TOTAL_MS);
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void finish(1));

let failed = 0;
const passedIds = new Set();
try {
  const all = [];
  for (const name of STEPS) all.push(...(await import(`./html-steps-${name}.mjs`)).steps(h));
  all.push(...backHtmlSteps({ ...h, placeOld: (name, version) => placeOld(name, { buffer: plugin.buffer, session: SESSION, workspace: WORKSPACE, state: join(WORK, 'state') }, version) }, talking));
  // --quick 认整个编号，--only 认开头。
  const wanted = all.filter(({ id }) => !ONLY || (QUICK ? QUICK.includes(id) : ONLY.some((one) => id.startsWith(one))));
  // 名字写错了、一步都没挑中，不能算过。
  if (wanted.length === 0) throw new Error(`没有名字以 ${ONLY?.join('、')} 开头的步骤；有的是：${all.map(({ id }) => id).join(' ')}`);
  console.log(`${WEBKIT ? 'WebKit' : 'Chrome'}，${IOS ? 'iPhone' : 'Mac'} ${width}×${height}，${wanted.length} 步`);
  await write('first.html', samplePage());
  for (const [index, { id, title, run: walk }] of wanted.entries()) {
    // 上一步留着没交的话，换到别的文件时顶上会一直挂着一条说这件事：清掉，每一步都从什么也没留着开始。
    afresh = true;
    await h.visit('first.html');
    afresh = false;
    const began = Date.now();
    try {
      // 浏览器哪一下没回话就停在那里：说出是哪一步，别让整轮挂着。
      let late;
      const seen = await Promise.race([browser.during(walk()), new Promise((_, fail) => { late = setTimeout(() => fail(new Error(`${STEP_MS / 1000} 秒还没走完`)), STEP_MS); })]).finally(() => clearTimeout(late));
      const lost = [...spilled.splice(0), ...(await h.dropped())];
      if (lost.length > 0) throw new Error(`框里说的话被当成形状不对丢掉了：\n${lost.slice(0, 5).join('\n')}`);
      passedIds.add(id);
      console.log(`✓ ${id}  ${title}（${((Date.now() - began) / 1000).toFixed(1)} 秒）${seen ? `\n    ${seen}` : ''}`);
    } catch (error) {
      failed += 1;
      console.log(`✗ ${id}  ${title}\n    ${String(error.stack ?? error).split('\n').slice(0, 12).join('\n    ')}`);
      if (browser.lost) {
        console.log(`\n停在第 ${index + 1} 步 ${id}，后面 ${wanted.length - index - 1} 步没跑：${browser.lost.message}`);
        break;
      }
      await h.shot(`failed-${id}`).catch(() => {});
      // 停在收着的时候：收没收是记着的，会带累后面每一步，先放回来。
      await h.run('(() => { const chrome = window.__codaArtifacts?.chrome; if (chrome?.state.get().tucked) chrome.toggleTucked(); })()').catch(() => {});
      await h.dropped().catch(() => {});
    }
    net.held?.release?.();
    Object.assign(net, { offline: false, held: null, lose: null, broken: null, frames: 'yes', before: async () => null });
  }
  if (!browser.lost) await h.close();
  // 网页自己的脚本去连模块、被内容安全策略拦下的（start-script 故意的）也不算。
  // 断线、没有回答时浏览器自己会记一条载入失败，步骤故意放的网上的图（example.com、example.org）会记一条被拦，都不算；形状不对丢掉的话每一步自己核对过了。
  const real = problems.filter((one) => !/Failed to load resource|net::ERR|focus-without-user-activation|Blocked autofocusing|Load failed|allow-same-origin|网页说的一句不合形状|(?:Connecting to|Fetch API cannot load) '?http:\/\/[^ ]+\/(?:comments\/send|queue\/handout)|Loading the image 'https:\/\/example\.(?:com|org)\//.test(one));
  if (real.length > 0) {
    failed += 1;
    console.log(`✗ console  页面里有没处理的错误\n    ${[...new Set(real)].slice(0, 8).join('\n    ')}`);
  } else if (!browser.lost) console.log('✓ console  页面里没有没处理的错误');
  if (!browser.lost) console.log(`\n${wanted.length + 1 - failed} 项通过，${failed} 项不通过；截图在 ${SHOTS}`);
} catch (error) {
  failed += 1;
  console.error('测试台没跑完：', error);
}
// --quick：清单里的每一步都要通过。没跑到的不算过；测试台里没有这个编号（改了名、删了）也落在这里。
const missed = (QUICK ?? []).filter((id) => !passedIds.has(id));
if (missed.length) console.log(`--quick 清单里没通过或没跑到：${missed.join('、')}`);
await finish(failed || missed.length ? 1 : 0);
