// 多页台子：同一个模块、同一个会话，浏览器里真的开几页。每一页有自己的打开参数、视图实例、断网开关；
// 「没交上的改动」那一格照设备和打开参数分，载入时给一份、之后整份盖。
// 要照「一份文件一个标签」走的，用 `rig.side()`（tabs-rig.mjs）：标签、格子、藏几页、重启都由它管，这里只管页面和模块。
// 视图直接当顶层页（沙箱来源，和 harness-html.mjs 一样），外面那一半在同一页里做。用它的是 harness-several.mjs。
import { mkdir, mkdtemp, readdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { focusFor } from '../plugin/lib/focus.mjs';
import { ARTIFACT_KIND, TEXT_KIND } from '../plugin/lib/tools.mjs';
import * as plugin from '../plugin/main.mjs';
import { launch } from './cdp.mjs';
import { mayGo, startEmbeds } from './harness-embeds.mjs';
import { ENTRY, TYPES, entryHtml, relay } from './harness-host.mjs';
import { createSide } from './tabs-rig.mjs';
import { mockTurns } from './turns-rig.mjs';
import { mockStart } from './start-rig.mjs';

const PLUGIN = fileURLToPath(new URL('../plugin/', import.meta.url));
export const SHOTS = fileURLToPath(new URL('../.cache/harness-several/', import.meta.url));
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
export const ALL = `((selector) => { const out = []; const walk = (root) => { out.push(...root.querySelectorAll(selector)); for (const node of root.querySelectorAll('*')) if (node.shadowRoot) walk(node.shadowRoot); }; walk(document); return out; })`;
const BASE = 'coda-harness.test';
const KIND = 'view/host/turn-to.mjs'; // 页面在这里认自己是哪一种

export async function until(what, probe, ms = 12_000) {
  let last;
  for (const end = Date.now() + ms; Date.now() < end; await sleep(40)) {
    try { last = await probe(); if (last) return last; } catch (error) { last = error.message; }
  }
  throw new Error(`${ms / 1000} 秒没等到：${what}（最后 ${JSON.stringify(last)?.slice(0, 500)}）`);
}

/** `sameHost`：所有页走同一个主机名，受浏览器一台主机六条连接的限制；不然每页一个主机名。`engine`：换一个浏览器来开（系统的 WebKit：不认测试用的主机名，走回环地址）。 */
export async function createRig({ sameHost = false, scale = null, engine = null } = {}) {
  const services = new Map(), providers = new Map(), operations = new Map();
  const register = (map, key, value) => { map.set(key, value); return { dispose: () => map.delete(key) }; };
  const root = await mkdtemp(join(tmpdir(), 'multi-'));
  await mkdir(join(root, 'state')); await mkdir(join(root, 'workspace')); await mkdir(SHOTS, { recursive: true });
  const workspace = await realpath(join(root, 'workspace'));
  const SESSION = 'multi-session';
  const sessions = new Set([SESSION]);
  let cwd = workspace; // 会话的工作目录，能中途换
  const turns = mockTurns(SESSION);
  const told = [];
  const rig = { tell: () => ({ told: true }) }; // 会话那头怎么答，能换
  const starts = mockStart(turns);
  const coda = {
    plugin: { id: 'coda-artifacts', path: PLUGIN, state: join(root, 'state') },
    views: { register: (id, provider) => register(providers, id, provider) },
    serve: async (id, handler) => register(services, id, handler),
    query: async () => ({ state: 'ready', path: cwd, project: null }),
    list: async () => [...sessions].map((id) => ({ id, spec: { project: 'harness', parent: null }, status: { title: '开了几页的会话', archived: false } })),
    handle: (kind, operation, handler) => register(operations, `${kind} ${operation}`, handler),
    stream: async () => ({ dispose: () => {} }),
    // 图片的算图进程是真的。
    async spawn(command, args = [], options = {}) {
      const child = spawn(command, args, { cwd: options.cwd ?? PLUGIN, env: { ...process.env, ...options.env }, stdio: 'pipe' });
      const exited = new Promise((done) => child.once('close', (code, signal) => done({ code, signal })));
      await new Promise((done, fail) => child.once('spawn', done).once('error', fail));
      child.stdin.on('error', () => {});
      return { pid: child.pid, stdin: child.stdin, stdout: child.stdout, stderr: child.stderr, exited, kill: (signal = 'SIGTERM') => void child.kill(signal) };
    },
    replace: async () => {},
    error: (code, message, more = {}) => Object.assign(new Error(message), { code, ...more }),
    watch: (...args) => turns.watch(...args),
    tell: async (...said) => { told.push(said); return rig.tell(); },
  };
  const activate = () => plugin.activate(starts.wrap(coda), { heartbeatMs: 2000, livePort: 0, ...starts.options });
  await activate();

  const net = { down: false, log: [] }; // down：模块停着
  const instead = new Map(); // 插件目录里的文件 → 换成什么内容给页面
  const pages = new Map();
  const slots = new Map(); // `设备|打开参数` → 那一格
  const slotKey = (p) => p.key; // 建这一页时定死，之后换了参数也不变
  const asService = (method, path) => services.get('files')(new Request(`http://service/${path}`, { method }), { caller: { local: true }, signal: new AbortController().signal });
  const embeds = await startEmbeds({ host: `frames.${BASE}`, read: (path) => asService('GET', path.replace(/^files\//, '')) });
  let port;
  const originOf = (n) => engine ? `http://127.0.0.1:${port}` : `http://${sameHost ? 'one' : `p${n}`}.${BASE}:${port}`;

  const HOSTING = (n) => `<script>(() => {
    const base = ${JSON.stringify(`${originOf(n)}/p/${n}`)}, rig = window.__rig = { errors: [], asked: 0, waiting: new Map() };
    addEventListener('error', (event) => rig.errors.push(String(event.message)));
    addEventListener('unhandledrejection', (event) => rig.errors.push(String(event.reason?.message ?? event.reason)));
    const real = window.fetch.bind(window);
    addEventListener('message', async ({ data, source }) => {
      if (data?.ran) { rig.waiting.get(data.ran)?.(data.value); rig.waiting.delete(data.ran); return; }
      if (source !== window || data?.codaView !== 'call') return;
      let reply;
      // 存底当场就要到：紧接着就重新载入的，新的一页读到的是这一份。
      if (data.method === 'state') { const now = new XMLHttpRequest(); now.open('POST', base + '/bridge', false); now.send(JSON.stringify({ method: data.method, params: data.params ?? null })); window.postMessage({ codaView: 'reply', id: data.id, value: null }, '*'); return; }
      try { reply = await (await real(base + '/bridge', { method: 'POST', body: JSON.stringify({ method: data.method, params: data.params ?? null }) })).json(); } catch (error) { reply = { error: String(error?.message ?? error) }; }
      window.postMessage({ codaView: 'reply', id: data.id, ...reply }, '*');
    }, true);
    new EventSource(base + '/events').addEventListener('message', (event) => window.postMessage({ codaView: 'event', name: 'message', value: { message: JSON.parse(event.data), machine: 'harness' } }, '*'));
    rig.event = (name, value) => window.postMessage({ codaView: 'event', name, value }, '*');
    rig.inside = (code) => new Promise((done, fail) => {
      const n = ++rig.asked, frame = [...document.querySelectorAll('.hp-page iframe')].find((one) => one.style.visibility !== 'hidden');
      if (!frame) return fail(new Error('没有看得见的框'));
      rig.waiting.set(n, done);
      setTimeout(() => rig.waiting.delete(n) && fail(new Error('网页没答')), 3000);
      frame.contentWindow.postMessage({ run: n, code }, '*');
    });
  })();</script>`;

  async function serve(req, res) {
    const open = { 'access-control-allow-origin': '*' };
    const [, , which, ...tail] = req.url.split('/');
    const p = pages.get(Number(which));
    if (!p) return res.writeHead(404, open).end();
    const url = new URL(`/${tail.join('/')}`, originOf(p.n));
    const body = req.method === 'GET' ? null : Buffer.concat(await req.toArray());
    if (url.pathname === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', ...open });
      res.write(': open\n\n');
      let closed = () => {};
      p.told = (message) => res.write(`data: ${JSON.stringify(message)}\n\n`);
      providers.get('board')?.open({ id: `view-${p.n}-${++p.opens}`, view: 'board', context: { session: p.session, args: p.args }, caller: { local: true }, postMessage: p.told, onMessage: (fn) => { p.hear = fn; }, onContext() {}, onClose: (fn) => { closed = fn; } });
      return void req.on('close', () => closed());
    }
    if (url.pathname === '/bridge') {
      const { method, params } = JSON.parse(body);
      let value = null;
      p.calls.push([method, params]);
      if (method === 'post') await p.hear?.(params.message);
      if (method === 'state') { slots.set(slotKey(p), params.value); }
      if (method === 'embed') value = embeds.embed(params.url);
      if (method === 'open' && params.target && !p.onOpen) throw new Error(`第 ${p.n} 页叫了 coda.open，没有人接：${JSON.stringify(params.target)}`);
      if (method === 'open' && p.onOpen) {
        try { await p.onOpen(params.target ?? { url: params.url }); } catch (error) { return res.writeHead(200, { 'content-type': TYPES['.json'], ...open }).end(JSON.stringify({ error: error.message })); }
      }
      return res.writeHead(200, { 'content-type': TYPES['.json'], ...open }).end(JSON.stringify({ value }));
    }
    if (url.pathname.startsWith('/service/')) {
      const [, , id, ...rest] = url.pathname.split('/');
      const route = rest.join('/');
      if (p.offline || net.down || p.block?.test(route)) return res.destroy();
      const gone = new AbortController();
      res.on('close', () => gone.abort());
      p.streams.set(res, route);
      res.on('close', () => p.streams.delete(res));
      if (p.hold?.part.test(route, url.search)) await p.hold.gate;
      const began = Date.now();
      const answer = await services.get(id)(new Request(`http://service/${route}${url.search}`, { method: req.method, headers: req.headers, ...(body?.length ? { body } : {}) }), { caller: { local: true }, signal: gone.signal });
      if (req.method === 'POST' && answer.ok && /^files\/[^/]+\/focus$/.test(route)) p.saws.add(JSON.parse(body).saw);
      if (net.watch?.test(route)) { const said = await answer.clone().json().catch(() => null); net.log.push({ page: p.n, route, at: began, body: body?.length ? JSON.parse(body) : null, status: answer.status, said }); }
      res.writeHead(answer.status, { ...Object.fromEntries(answer.headers), ...open });
      return answer.body ? relay(answer.body, res) : res.end();
    }
    const file = url.pathname === '/' ? ENTRY : normalize(decodeURIComponent(url.pathname.slice('/view/'.length)));
    const content = instead.get(file) ?? (file === ENTRY || (url.pathname.startsWith('/view/') && !file.startsWith('..')) ? await readFile(join(PLUGIN, file)).catch(() => null) : null);
    if (!content) return res.writeHead(404, open).end();
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store', ...open, ...(file === ENTRY ? { 'content-security-policy': 'sandbox allow-scripts' } : {}) });
    if (file === ENTRY && p.served) await sleep(100); // 重新载入的：路上的存底先到
    if (file === ENTRY) p.served = true;
    if (file === KIND && p.frames === 'both' && !instead.has(file)) return res.end(`${String(content).replace('export function pageKind(', 'function pageKindFor(')}\nexport const pageKind = () => ({ one: false, apart: false });\n`);
    if (file !== ENTRY) return res.end(content);
    const origin = originOf(p.n);
    const page = entryHtml(content, { origin, session: p.session, platform: p.phone ? 'ios' : 'mac', args: p.args, limits: true, state: slots.get(slotKey(p)) ?? null, embeds: ['yes', 'both'].includes(p.frames) ? embeds.origin : null, frames: p.frames })
      .replaceAll(`${origin}/service/`, `${origin}/p/${p.n}/service/`).replace('opening:1', p.bare ? 'machine:null' : `opening:${p.opening}`);
    return res.end(page.replace('<head>', () => `<head><base href="${origin}/p/${p.n}/view/view/">${HOSTING(p.n)}`));
  }
  const server = createServer((req, res) => serve(req, res).catch((error) => { if (!res.destroyed && !res.headersSent) res.writeHead(500, { 'access-control-allow-origin': '*' }).end(); if (!net.down) console.error('台子出错', error.message); }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  port = server.address().port;

  const DRAW = process.env.HARNESS_GPU ? ['--use-angle=metal', '--enable-gpu-rasterization', '--ignore-gpu-blocklist'] : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
  const browser = engine ?? (process.env.NO_BROWSER ? { close() {} } : await launch({ scale, args: [`--host-resolver-rules=MAP *.${BASE} 127.0.0.1`, '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', ...DRAW] }));

  let made = 0;
  let openings = 0; // 打开的编号：整台设备一起数
  /** 开一页。`file`：打开参数里的那份，null 是没给参数。`bare`：宿主不说是第几次打开。`device`：同一台设备的页共用存底的格子。`args` 直接给参数；`frames`：放不放得了隔离框（harness-host.mjs 的 entryHtml），页面靠它认自己是哪一种：'yes' 是只管一份的，'update' 是没有隔离框的旧客户端，'no' 是访客，后两种都在一页里换着看；默认的 'both' 是照 'update' 认、框又放得了：考一页里换着看的时候，网页也跑得起来；`hold`：一开始就扣着哪几条请求的回答 { part, gate }。 */
  async function open(file, { phone = false, device = phone ? 'phone' : 'mac', args = file === null ? null : { path: file }, wait = true, opening = (openings += 1), bare = false, hold = null, session = SESSION, key = `${device}|${JSON.stringify(args)}`, frames = 'both', opens = null } = {}) {
    sessions.add(session);
    const n = ++made;
    const p = { n, key, session, frames, onOpen: opens, args, phone, device, opening, bare, opens: 0, calls: [], streams: new Map(), saws: new Set(), offline: false, block: null, hold, hear: null };
    pages.set(n, p);
    const page = await browser.page({ width: phone ? 390 : 1000, height: phone ? 780 : 760, mobile: phone, newWindow: true, guard: mayGo });
    p.page = page;
    p.ev = page.evaluate;
    p.each = (selector, look = '(node) => node.textContent') => p.ev(`${ALL}(${JSON.stringify(selector)}).filter((one) => one.getClientRects().length > 0).map(${look})`);
    p.has = async (selector, label = '') => (await p.each(selector)).some((text) => text.includes(label));
    p.path = () => p.ev(`document.querySelector('.ca-path')?.textContent ?? null`);
    p.status = () => p.ev(`document.querySelector('.ca-status')?.textContent ?? null`);
    p.done = () => p.ev('Boolean(window.__codaArtifacts?.boot?.done)');
    p.home = () => p.ev(`(() => { const e = document.getElementById('ca-entry'); return Boolean(e && !e.hidden); })()`);
    p.ready = (ms = 30_000) => until(`第 ${n} 页（${file}）打开`, async () => (await p.done()) || (await p.home()), ms);
    p.text = () => p.ev(`[...document.querySelectorAll('.cm-content .cm-line')].map((line) => line.textContent).join('\\n')`);
    /** 人在会话里又点了一次：给这一页换打开参数，不重新载入。重来时照新的参数。 */
    p.go = (name, more = {}) => ((p.args = name === null ? null : { path: name }), p.ev(`void __rig.event('context', ${JSON.stringify({ session: SESSION, args: name === null ? null : { path: name }, ...(p.bare ? {} : { opening: (p.opening = openings += 1) }), ...more })})`));
    /** 宿主把新的打开参数给这一页，不重新载入。 */
    p.tell = (next, number) => ((p.args = next), (p.opening = number), p.ev(`void __rig.event('context', ${JSON.stringify({ session: p.session, args: next, opening: number })})`));
    /** 网页自己的 visibilityState 变了。 */
    p.seen = (yes) => p.ev(`(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => ${yes ? "'visible'" : "'hidden'"} }); Object.defineProperty(document, 'hidden', { configurable: true, get: () => ${!yes} }); document.dispatchEvent(new Event('visibilitychange')); })()`);
    /** 宿主说这一页露着没有。 */
    p.visible = (yes) => p.ev(`void __rig.event('visibility', ${JSON.stringify({ visible: yes })})`);
    p.inside = (code) => p.ev(`__rig.inside(${JSON.stringify(code)})`);
    p.errors = async () => [...await p.ev('__rig.errors').catch(() => []), ...page.problems.filter((one) => !one.includes("status of 404"))];
    p.settled = (look) => p.ev(`(async () => { const look = ${look}, end = performance.now() + 5000; for (let last = null, same = 0; ; ) { const now = look(); if (!now) return null; const seen = JSON.stringify(now); same = seen === last ? same + 1 : 0; if (same >= 3) return now; if (performance.now() > end) throw new Error('没停稳'); last = seen; await new Promise((done) => requestAnimationFrame(done)); } })()`);
    p.spot = (selector, label = '') => until(`第 ${n} 页能点「${label || selector}」`, () => p.settled(`() => {
      const node = ${ALL}(${JSON.stringify(selector)}).find((one) => (one.textContent.includes(${JSON.stringify(label)}) || one.getAttribute('aria-label')?.includes(${JSON.stringify(label)})) && one.getClientRects().length > 0);
      if (!node) return null;
      node.scrollIntoView({ block: 'nearest' });
      const { x, y, width, height } = node.getBoundingClientRect();
      const spot = { x: x + width / 2, y: y + height / 2 };
      let hit = document.elementFromPoint(spot.x, spot.y);
      while (hit?.shadowRoot?.elementFromPoint(spot.x, spot.y)) { const inner = hit.shadowRoot.elementFromPoint(spot.x, spot.y); if (inner === hit) break; hit = inner; }
      if (!node.contains(hit)) throw new Error('被盖住：' + hit?.outerHTML.slice(0, 120));
      return spot; }`));
    p.click = async (selector, label = '') => { const { x, y } = await p.spot(selector, label); if (!phone) await page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await page.click(x, y); };
    p.drag = async (selector, dx, dy) => {
      const { x, y } = await p.spot(selector);
      const mouse = (type, at, more = {}) => page.call('Input.dispatchMouseEvent', { type, ...at, ...more });
      await mouse('mouseMoved', { x, y }); await mouse('mousePressed', { x, y }, { button: 'left', clickCount: 1 });
      for (let i = 1; i <= 5; i += 1) await mouse('mouseMoved', { x: x + dx * i / 5, y: y + dy * i / 5 }, { button: 'left', buttons: 1 });
      await mouse('mouseReleased', { x: x + dx, y: y + dy }, { button: 'left', clickCount: 1 });
    };
    p.undo = () => page.key('z', { modifiers: 4 });
    p.redo = () => page.key('z', { modifiers: 12 });
    p.mode = async (label) => {
      const there = () => p.ev(label === '预览' ? `!document.querySelector('.md-preview').hidden` : `!document.querySelector('.md-source').hidden`);
      if (!await there()) await p.click(phone ? (label === '编辑' ? '.ca-chrome .cc-plus [data-id="edit"]' : '.ca-chrome .cc-bar [data-id="done"]') : `.ca-chrome .cc-bar [data-id="mode"] [data-value="${label === '预览' ? 'preview' : 'edit'}"]`);
      await until(label, there);
    };
    /** 光标放到 `found` 后面，插 `words`。 */
    p.write = async (found, words) => {
      await p.mode('编辑');
      if (!await p.ev('document.hasFocus()')) await p.click('.cm-line');
      await p.ev(`(() => { const content = document.querySelector('.cm-content'); content.focus(); const walk = document.createTreeWalker(content, NodeFilter.SHOW_TEXT); const nodes = []; while (walk.nextNode()) nodes.push(walk.currentNode); let all = ''; const starts = nodes.map((node) => { const at = all.length; all += node.data; return at; }); const wanted = ${JSON.stringify(found)}; const end = all.indexOf(wanted) + wanted.length; if (end < wanted.length) throw new Error('没有「' + wanted + '」'); const n = starts.findLastIndex((from) => from < end); getSelection().collapse(nodes[n], end - starts[n]); document.dispatchEvent(new Event('selectionchange')); })()`);
      await sleep(40);
      await page.insert(words);
    };
    /** 真的拖着选中 `found`。 */
    p.pick = async (found, within = '.cm-content') => {
      if (!await p.ev('document.hasFocus()')) await p.click(`${within} > *`);
      const [a, b] = await p.settled(`() => { const root = [...document.querySelectorAll(${JSON.stringify(within)})].find((one) => one.getClientRects().length > 0); const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); const nodes = []; while (walk.nextNode()) nodes.push(walk.currentNode); let all = ''; const starts = nodes.map((node) => { const at = all.length; all += node.data; return at; }); const wanted = ${JSON.stringify(found)}, from = all.indexOf(wanted); if (from < 0) throw new Error('没有「' + wanted + '」'); const to = from + wanted.length; const [n, m] = [starts.findLastIndex((at) => at <= from), starts.findLastIndex((at) => at < to)]; const range = document.createRange(); range.setStart(nodes[n], from - starts[n]); range.setEnd(nodes[m], to - starts[m]); range.startContainer.parentElement.scrollIntoView({ block: 'nearest' }); const rects = [...range.getClientRects()].filter((rect) => rect.width > 0); const [first, last] = [rects[0], rects.at(-1)]; return [{ x: first.left + 0.5, y: first.top + first.height / 2 }, { x: last.right - 0.5, y: last.top + last.height / 2 }]; }`);
      const mouse = (type, at, more = {}) => page.call('Input.dispatchMouseEvent', { type, ...at, ...more });
      await mouse('mousePressed', a, { button: 'left', clickCount: 1 }); await mouse('mouseMoved', { x: (a.x + b.x) / 2, y: a.y }, { button: 'left', buttons: 1 }); await mouse('mouseMoved', b, { button: 'left', buttons: 1 }); await mouse('mouseReleased', b, { button: 'left', clickCount: 1 });
      await sleep(80);
    };
    /** 选中几个字写批注，`send: false` 停在写着。 */
    p.remark = async (found, words, { within, send = true } = {}) => {
      await p.pick(found, within);
      await p.click('.ca-chrome :is(.cc-pop, .cc-bar):not([hidden]) [data-id="say"]');
      await until('写字的框', () => p.each('textarea', '(node) => node.getRootNode().activeElement === node').then((all) => all.includes(true)));
      await page.insert(words);
      if (send) { await p.click('[data-cds-part=keep]'); await sleep(200); }
    };
    p.shot = async (name) => writeFile(join(SHOTS, `${name}.png`), await page.screenshot());
    /** 断网：在路上的也掐掉。 */
    p.cut = (yes) => { p.offline = yes; if (yes) for (const res of p.streams.keys()) res.destroy(); };
    p.close = async () => { if (p.gone) return; p.gone = true; await page.close(); await sleep(150); };
    const began = performance.now();
    await page.goto(`${originOf(n)}/p/${n}/`);
    if (wait) { await p.ready(); p.took = Math.round(performance.now() - began); }
    p.began = began;
    return p;
  }

  const asAgent = { caller: { local: true, parent: { kind: 'coda/thread@1', id: SESSION, get turnId() { return turns.id; } } } };
  const op = (kind) => (operation, input) => operations.get(`${kind} ${operation}`)(input, asAgent);
  const text = op(TEXT_KIND), artifact = op(ARTIFACT_KIND);
  const all = {
    rig, SESSION, workspace, root, net, instead, slots, told, turns, pages, browser, embeds, operations, open, text, artifact, plugin,
    at: (name) => join(workspace, name),
    put: (name, content) => writeFile(join(workspace, name), content),
    disk: (name) => readFile(join(workspace, name), 'utf8'),
    /** 会话换到另一个工作目录（没有就建一个），里面放这几个文件；不给 `name` 换回原来的。 */
    async moveTo(name, files = {}) {
      if (!name) return void (cwd = workspace);
      const dir = join(root, name);
      await mkdir(dir, { recursive: true });
      for (const [file, content] of Object.entries(files)) await writeFile(join(dir, file), content);
      cwd = await realpath(dir);
    },
    /** 助手换几个字。 */
    async agent(name, old, next) {
      for (let tries = 0; tries < 10; tries += 1) {
        for (let from = 1; from;) from = (await text('read', { file: name, from })).next;
        const { written, stale, message } = await text('write', { file: name, edits: [{ old, new: next }] });
        if (written) return;
        if (!stale) throw new Error(message);
      }
    },
    /** 页面被丢掉再重来：同样的参数、同一格存底，别的都没有。 */
    again: async (p, more) => { await p.close(); return open(null, { args: p.args, phone: p.phone, device: p.device, opening: p.opening, bare: p.bare, ...more }); },
    /** 渲染进程各占多少内存（MB，RSS），从大到小。 */
    async memory() {
      const run = async (...args) => (await promisify(execFile)(...args)).stdout.trim().split('\n');
      const all = (await run('ps', ['-axo', 'pid=,ppid=,rss=,command='])).map((line) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line)).filter(Boolean).map(([, pid, parent, kb, command]) => ({ pid: Number(pid), parent: Number(parent), mb: Math.round(kb / 1024), command }));
      const own = all.filter((one) => one.parent === process.pid && one.command.includes('Chrome'));
      return all.filter((one) => own.some((top) => top.pid === one.parent) && one.command.includes('--type=renderer')).map((one) => one.mb).sort((x, y) => y - x);
    },
    ask: async (method, path, body) => { const r = await services.get(path.split('/')[0])(new Request(`http://service/${path.split('/').slice(1).join('/')}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) }), { caller: { local: true }, signal: new AbortController().signal }); return r.headers.get('content-type')?.includes('json') ? r.json() : r; },
    last: async () => JSON.parse(await (await services.get('boards')(new Request('http://service/last', { method: 'POST', body: JSON.stringify({ session: SESSION }) }), { caller: { local: true }, signal: new AbortController().signal })).text()),
    /** 模块记着的：最近报过、又有这份文件的那个画面里，它停在哪。 */
    async spotOf(name) {
      const dir = join(root, 'state', 'last');
      const { views } = JSON.parse(await readFile(join(dir, (await readdir(dir))[0]), 'utf8'));
      return views.toSorted((a, b) => b.at - a.at).map(({ files }) => files.find(({ path }) => path.endsWith(name))).find(Boolean)?.spot;
    },
    /** 模块听到了：助手此刻在 `name` 上指着的那一处，这一页报过「画出来过」。点灭不灭只看它；名字旁的点只说没在眼前的几份，换过去当场就没了。 */
    async heard(p, name) {
      const { id } = await plugin.buffer.open({ session: SESSION, path: name });
      const { point } = focusFor(plugin.buffer).current(id, SESSION);
      return point !== null && p.saws.has(point.id);
    },
    /** 模块停下、过 `ms` 再起来，状态目录不动。 */
    async restart(ms = 0) {
      net.down = true;
      for (const p of pages.values()) for (const res of p.streams.keys()) res.destroy();
      await plugin.buffer.close();
      await sleep(ms);
      await activate();
      net.down = false;
    },
    async close() {
      await browser.close();
      for (const one of [server, embeds]) { one.closeAllConnections?.(); one.close(); }
      await plugin.buffer.close().catch(() => {});
    },
  };
  /** 一台设备上会管标签的侧栏，见 tabs-rig.mjs。 */
  all.side = (options) => createSide(all, options);
  return all;
}
