// 三维界面的测试台：真的插件模块、真的视图、照客户端复刻的策略和桥；本机无头 Chrome 或系统的 WebKit。
//   node scripts/harness-three-d.mjs             Mac 的尺寸（1180×812）
//   node scripts/harness-three-d.mjs --ios       iPhone 的尺寸，用手指
//   node scripts/harness-three-d.mjs --webkit    系统的 WebKit（只在 macOS 上）
//   node scripts/harness-three-d.mjs --only=open,say   只跑名字以这些开头的
//   --plugin=<目录>  换一份插件（量改之前的那一版用）
// 三维的库由模块递（/libs/）。桥只改写 fetch 的地址，`import()` 不经过它：这里用一张 import map 把那几个脚本的地址指到测试台上，
// 脚本之间的相对引用、解码器的地址都照脚本自己的地址算，不用再指。
// 样本是进仓库的机器人，加上 test/fixtures/three-d/fetch.mjs 取到 .cache/three-d/ 的；没取到的步骤说出来、跳过。截图在 .cache/harness-three-d/<mac|phone…>/shots/。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { builder, glb } from '../test/fixtures/three-d/make.mjs';
import { ENTRY, TYPES, entryHtml, relay } from './harness-host.mjs';
import { chrome, webkit } from './inside-browsers.mjs';
import { mockStart } from './start-rig.mjs';
import { askSteps } from './three-d-steps-ask.mjs';
import { mockTurns } from './turns-rig.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const option = (name) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const IOS = process.argv.includes('--ios');
const WEBKIT = process.argv.includes('--webkit');
const FINGERS = IOS && !WEBKIT; // WebKit 的台子发不了手指事件，拖用鼠标
const ONLY = option('only')?.split(',') ?? null;
const PLUGIN = resolve(option('plugin') ?? join(ROOT, 'plugin'));
const [width, height] = option('size')?.split('x').map(Number) ?? (IOS ? [390, 844] : [1180, 812]);
const WORK = join(ROOT, '.cache', 'harness-three-d', option('as') ?? `${WEBKIT ? 'webkit-' : ''}${IOS ? 'phone' : 'mac'}`);
const SHOTS = join(WORK, 'shots');
const SESSION = 'harness-session';
const HOST = 'coda-harness.test';
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const fromPlugin = (path) => import(pathToFileURL(join(PLUGIN, path)).href);
const plugin = await fromPlugin('main.mjs');
const libs = await fromPlugin('lib/libs.mjs');
const { ARTIFACT_KIND } = await fromPlugin('lib/tools.mjs');

/* ---- 模块 ---- */

await rm(WORK, { recursive: true, force: true });
await mkdir(join(WORK, 'state'), { recursive: true });
await mkdir(SHOTS, { recursive: true });
const WORKSPACE = await realpath(await mkdtemp(join(tmpdir(), 'coda-artifacts-three-d-')));
const [services, providers, operations, streams] = [new Map(), new Map(), new Map(), new Map()];
const register = (map, key, value) => {
  map.set(key, value);
  return { dispose: () => map.delete(key) };
};
const turns = mockTurns(SESSION);
const starts = mockStart(turns);
const told = [];
await plugin.activate(starts.wrap({
  plugin: { id: 'coda-artifacts', path: PLUGIN, state: join(WORK, 'state') },
  views: { register: (id, provider) => register(providers, id, provider) },
  serve: async (id, handler) => register(services, id, handler),
  query: async () => ({ state: 'ready', path: WORKSPACE, project: null }),
  list: async () => [{ id: SESSION, spec: { project: 'harness', parent: null }, status: { title: '做模型的会话', archived: false } }],
  handle: (kind, operation, handler) => register(operations, `${kind} ${operation}`, handler),
  stream: async (kind, name, handler) => register(streams, `${kind} ${name}`, handler),
  replace: async () => {},
  error: (code, message, more = {}) => Object.assign(new Error(message), { code, ...more }),
  watch: turns.watch,
  tell: async (session, text) => {
    told.push(text);
    return { told: true };
  },
  async spawn(command, args = [], options = {}) {
    const child = spawn(command, args, { cwd: options.cwd ?? PLUGIN, stdio: 'pipe' });
    const exited = new Promise((done) => child.once('close', (code, signal) => done({ code, signal })));
    await new Promise((done, fail) => child.once('spawn', done).once('error', fail));
    child.stdin.on('error', () => {});
    return { pid: child.pid, stdin: child.stdin, stdout: child.stdout, stderr: child.stderr, exited, kill: (signal = 'SIGTERM') => void child.kill(signal) };
  },
}), { heartbeatMs: 2000, livePort: 0, ...starts.options });
const tool = (operation, input) => operations.get(`${ARTIFACT_KIND} ${operation}`)(input, { caller: { local: true, parent: { kind: 'coda/thread@1', id: SESSION, get turnId() { return turns.id; } } } });

/** 助手看一张（读的流 look），回图的字节。 */
const seen = async (input) => {
  const caller = { plugin: 'coda-artifacts', parent: { kind: 'coda/thread@1', id: SESSION, turnId: turns.id } };
  const answer = await streams.get(`${ARTIFACT_KIND} look`)(new Request(`http://stream/?${new URLSearchParams(input)}`), { input, caller, signal: new AbortController().signal });
  return Buffer.from(await answer.arrayBuffer());
};

/* ---- 样本 ---- */

const fixture = (name) => readFile(join(ROOT, 'test', 'fixtures', 'three-d', name));
const fetched = (name) => readFile(join(ROOT, '.cache', 'three-d', name)).catch(() => null);
const ROBOT = await fixture('robot.glb');
const at = (name) => join(WORKSPACE, name);
const put = async (name, bytes) => {
  // 先写在旁边再换过去：别让模块读到写了一半的。
  await writeFile(at(`.${name}.new`), bytes);
  await rename(at(`.${name}.new`), at(name));
};
/** 一份 .glb 拆成说明和数据块，`change(json)` 改完装回去。 */
function changed(bytes, change) {
  const long = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.subarray(20, 20 + long).toString('utf8'));
  change(json);
  const rest = bytes.subarray(20 + long);
  return glb(json, rest.length > 8 ? rest.subarray(8, 8 + rest.readUInt32LE(0)) : Buffer.alloc(0));
}
/** 节点往后轮两格、号全换：叫法、形状、摆处都不动。 */
const renumbered = (bytes) => changed(bytes, (json) => {
  const moved = (n) => (n + 2) % json.nodes.length;
  json.nodes = [...json.nodes.slice(-2), ...json.nodes.slice(0, -2)];
  for (const node of json.nodes) if (node.children) node.children = node.children.map(moved);
  for (const scene of json.scenes) scene.nodes = scene.nodes.map(moved);
});
/** 拿掉叫 `name` 的那一件（节点号不动）。 */
const without = (bytes, name) => changed(bytes, (json) => {
  const at = json.nodes.findIndex((node) => node.name === name);
  for (const node of json.nodes) if (node.children) node.children = node.children.filter((n) => n !== at);
});
/** 颜色换成一种、节点次序和名字不动：认得回原来那几件。 */
const painted = (bytes, color) => changed(bytes, (json) => {
  for (const material of json.materials ?? []) material.pbrMetallicRoughness = { ...material.pbrMetallicRoughness, baseColorFactor: [...color, 1] };
});

/* ---- HTTP ---- */

const requests = []; // { path, began, ended, bytes }
let view = {};
let lost = null; // 这个脚本的地址指到没有的地方：看取不到库时页面说什么
let down = false; // 断网：页面到服务的请求一律掐掉
let blocked = false; // 原件取不到：表照样换，页面画不出来
let held = null; // 页面最后交给客户端留着的那一格（window.coda.setState）；`visit(…, { keeps: true })` 打开时交还给它，和关掉再开一样
const live = new Set(); // 还没回完的服务应答，断网时一起掐
let origin;
const HOSTING = `<script>(() => {
  const base = ORIGIN, rig = window.__rig = { errors: [], said: [] }, real = window.fetch.bind(window);
  window.addEventListener('error', (event) => rig.errors.push(String(event.message)));
  window.addEventListener('unhandledrejection', (event) => rig.errors.push(String(event.reason?.stack ?? event.reason?.message ?? event.reason)));
  document.addEventListener('securitypolicyviolation', (event) => rig.errors.push('安全策略拦下：' + event.violatedDirective + ' ' + event.blockedURI));
  new MutationObserver(() => { for (const node of document.querySelectorAll('.cc-hint:not([hidden]), .cc-problem:not([hidden]) .cc-text, .td-blank:not([hidden]), [data-toast] [data-toast-body]')) { const text = node.textContent.trim(); if (text && !rig.said.includes(text)) rig.said.push(text); } }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  window.addEventListener('message', async ({ data, source }) => {
    if (source !== window || data?.codaView !== 'call') return;
    let reply;
    try { reply = await (await real(base + '/bridge', { method: 'POST', body: JSON.stringify({ method: data.method, params: data.params ?? null }) })).json(); } catch (error) { reply = { error: String(error?.message ?? error) }; }
    window.postMessage({ codaView: 'reply', id: data.id, ...reply }, '*');
  }, true);
  new EventSource(base + '/events').addEventListener('message', (event) => window.postMessage({ codaView: 'event', name: 'message', value: { message: JSON.parse(event.data), machine: 'harness' } }, '*'));
})();</script>`;
const importMap = () => `<script type="importmap">${JSON.stringify({ imports: Object.fromEntries(libs.SCRIPTS.map((path) => [`coda-view://service/files/libs/three/${libs.THREE}/${path}`, lost && path.endsWith(lost) ? `${origin}/nothing` : `${origin}/service/files/libs/three/${libs.THREE}/${path}`])) })}</script>`;

async function serve(req, res) {
  const url = new URL(req.url, origin);
  const open = { 'access-control-allow-origin': '*' };
  const body = req.method === 'GET' ? null : Buffer.concat(await req.toArray());
  if (url.pathname === '/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', ...open });
    res.write(': open\n\n');
    let closed = () => {};
    providers.get('board').open({ id: 'harness-view', view: 'board', context: { session: SESSION, args: null }, caller: { local: true }, postMessage: (message) => res.write(`data: ${JSON.stringify(message)}\n\n`), onMessage() {}, onContext() {}, onClose: (fn) => { closed = fn; } });
    return void req.on('close', () => closed());
  }
  if (url.pathname === '/favicon.ico') return res.writeHead(204, open).end();
  if (url.pathname === '/bridge') {
    const asked = JSON.parse(body);
    if (asked.method === 'state') held = asked.params.value;
    return res.writeHead(200, { 'content-type': TYPES['.json'], ...open }).end('{"value":null}');
  }
  const asked = { path: url.pathname, began: performance.now(), ended: null, bytes: 0 };
  requests.push(asked);
  res.on('finish', () => { asked.ended = performance.now(); if (process.env.HARNESS_LOG) console.log('    请求', res.statusCode, url.pathname, Math.round(asked.ended - asked.began)); });
  if (url.pathname.startsWith('/service/')) {
    if (down) return void req.socket.destroy();
    if (blocked && url.pathname.includes('/matter/')) return res.writeHead(404, open).end();
    live.add(res);
    res.on('close', () => live.delete(res));
    const [, , id, ...rest] = url.pathname.split('/');
    const gone = new AbortController();
    res.on('close', () => gone.abort());
    const answer = await services.get(id)(new Request(`http://service/${rest.join('/')}${url.search}`, { method: req.method, headers: req.headers, ...(body?.length ? { body } : {}) }), { caller: { local: true }, signal: gone.signal });
    res.writeHead(answer.status, { ...Object.fromEntries(answer.headers), ...open });
    asked.bytes = Number(answer.headers.get('content-length')) || 0;
    return answer.body ? relay(answer.body, res) : res.end();
  }
  const file = url.pathname === '/' ? ENTRY : normalize(decodeURIComponent(url.pathname.slice('/view/'.length)));
  const content = file === ENTRY || (url.pathname.startsWith('/view/') && !file.startsWith('..')) ? await readFile(join(PLUGIN, file)).catch(() => null) : null;
  if (!content) return res.writeHead(404, open).end();
  asked.bytes = content.length;
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store', ...open, ...(file === ENTRY ? { 'content-security-policy': 'sandbox allow-scripts' } : {}) });
  if (file !== ENTRY) return res.end(content);
  const page = entryHtml(content, { origin, session: SESSION, platform: IOS ? 'ios' : 'mac', args: view.opening, limits: true, state: view.keeps ? held : null });
  return res.end(page.replace('<head>', () => `<head><base href="${origin}/view/view/">${importMap()}${HOSTING.replace('ORIGIN', JSON.stringify(origin))}`));
}
const server = createServer((req, res) => serve(req, res).catch((error) => {
  if (!res.destroyed && !res.headersSent) res.writeHead(500).end();
  console.error('测试台服务出错：', error);
}));
await new Promise((done) => server.listen(0, '127.0.0.1', done));
origin = `http://${WEBKIT ? '127.0.0.1' : HOST}:${server.address().port}`;

/* ---- 浏览器 ---- */

const DRAW = process.env.HARNESS_GPU ? ['--use-angle=metal', '--enable-gpu-rasterization', '--ignore-gpu-blocklist'] : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const browser = await (WEBKIT ? webkit({ width, height }) : chrome({ width, height, touch: IOS, launch: { args: [`--host-resolver-rules=MAP ${HOST} 127.0.0.1`, '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', ...DRAW] } }));
const problems = [];
let page = null;
const run = (code) => page.evaluate(code);
const json = async (code) => JSON.parse((await run(`JSON.stringify(${code}) ?? 'null'`)) ?? 'null');
async function until(what, probe, ms = 8000) {
  let last;
  for (const end = performance.now() + ms; ;) {
    try {
      last = await probe();
      if (last) return last;
    } catch (error) {
      last = error.message;
    }
    if (performance.now() > end) throw new Error(`等「${what}」${ms} 毫秒仍不成立：${JSON.stringify(last)?.slice(0, 300)}`);
    await sleep(60);
  }
}

/** 页里常用的几样：找按钮（进影子树）、撒网找眼前点得到的零件。 */
const TOOLS = `(() => {
  window.find = (q, all) => { const got = [], walk = (n) => { for (const e of n.querySelectorAll('*')) { if (e.shadowRoot) walk(e.shadowRoot); if (e.matches(q)) got.push(e); } }; walk(document); const on = got.filter((e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.opacity !== '0'; }); return all ? on : on[0]; };
  window.named = (t) => find('button', true).find((e) => e.textContent.trim() === t || e.getAttribute('aria-label') === t);
  window.middle = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; };
  window.words = () => find('*', true).flatMap((e) => [...e.childNodes].filter((c) => c.nodeType === 3).map((c) => c.data)).join('|');
  window.visible = (skip) => { const m = window.__codaArtifacts.model, w = m.stage.world(), hit = new Map(), STEP = innerWidth > 600 ? 36 : 22; for (let y = 52; y < innerHeight - 60; y += STEP) for (let x = 10; x < innerWidth - 10; x += STEP) { if (skip?.(x, y) || !document.elementFromPoint(x, y)?.closest('.td-stage')) continue; const h = m.stage.hitAt([x, y]); if (!h) continue; const p = w.partOf(h.object).path; (hit.get(p) ?? hit.set(p, new Map()).get(p)).set(x + ',' + y, [x, y]); } const near = (all, [x, y]) => { let n = 0; for (const dx of [-STEP, 0, STEP]) for (const dy of [-STEP, 0, STEP]) if (all.has((x + dx) + ',' + (y + dy))) n++; return n; }; return new Map([...hit].map(([p, all]) => [p, [...all.values()].sort((a, b) => near(all, b) - near(all, a))[0]])); };
  window.partAt = (label) => { const pins = find('[data-comment-pin], [data-comment-spare]', true).map((e) => e.getBoundingClientRect()); const had = visible((x, y) => pins.some((r) => Math.hypot(x - r.x - r.width / 2, y - r.y - r.height / 2) < 48)).get(label) ?? visible().get(label); if (had) return had; const m = window.__codaArtifacts.model, w = m.stage.world(), part = w.leaves.find((one) => one.path === label), b = part && m.stage.frame(part); if (!b) return null; const c = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; for (const k of [0, .5, .9]) for (const q of w.points(part).map((v) => m.stage.onScreen(v))) { const at = [q[0] * k + c[0] * (1 - k), q[1] * k + c[1] * (1 - k)]; if (!document.elementFromPoint(...at)?.closest('.td-stage')) continue; const h = m.stage.hitAt(at); if (h && w.partOf(h.object) === part) return at; if (k === 0) break; } return null; };
  return true;
})()`;
const M = 'window.__codaArtifacts.model';
async function visit(path, { ready = true, keeps = false } = {}) {
  if (page) await leave();
  view = { opening: { path }, keeps };
  page = await browser.open(`${origin}/`);
  await until('页面起来了', () => run('Boolean(window.__codaArtifacts)'), 20_000);
  await run(TOOLS);
  if (ready) {
    await until('模型画出来了', () => run(`Boolean(${M}?.now?.())`), 30_000);
    await sleep(300);
  }
}
async function leave() {
  problems.push(...page.problems.splice(0), ...(await json('window.__rig?.errors ?? []').catch(() => [])));
  await page.close();
  page = null;
}
const shot = async (name) => writeFile(join(SHOTS, `${name}.png`), await page.shot());
async function click([x, y], wait = 300) {
  await page.act({ type: 'click', x, y });
  await sleep(wait);
}
async function press(label) {
  // 看旧版本那一条在 320 宽上放不下、要横着滑：人是滑到眼前再点。别处的钮不替它滑。
  const spot = await until(`有「${label}」这颗`, () => json(`(() => { const one = named(${JSON.stringify(label)}); if (one?.closest('.cc-bar[data-mode=review]')) one.scrollIntoView({ block: 'nearest', inline: 'nearest' }); return middle(one); })()`));
  await click(spot);
}
async function tap(label) {
  const spot = await until(`点得到「${label}」`, () => json(`partAt(${JSON.stringify(label)})`));
  await click(spot);
}
/** 角度按文件记着，前几步转到哪、凑到多近都留着：要点空处、要两件都看得见的步子先摆回刚打开的样子。 */
async function framed() {
  await run(`(${M}.stage.lookFrom(Math.PI / 6, Math.PI / 10), ${M}.stage.fit(), true)`);
  await still();
}
/** 「多选」：Mac 在底边，iPhone 在「＋」里。开着的不再开。 */
async function many() {
  if (await json(`Boolean(named('完成'))`)) return;
  if (IOS) await press('加东西');
  await press('多选');
  await until('进了多选', () => json(`Boolean(named('完成'))`));
}
/** 加一件、去一件：Mac 按着 ⇧ 点，iPhone 在「多选」里点。 */
async function add(label) {
  if (IOS) await many();
  const [x, y] = await until(`点得到「${label}」`, () => json(`partAt(${JSON.stringify(label)})`));
  await page.act({ type: 'click', x, y, shift: !IOS });
  await sleep(350);
}
/** 打开零件清单：宽的 Mac 一打开就停着；iPhone 在「＋」里。 */
async function parts() {
  if (await json(`Boolean(find('.td-list'))`)) return;
  if (IOS) await press('加东西');
  await press('零件');
  await until('清单出来了', () => json(`Boolean(find('.td-row'))`));
  await sleep(350);
}
/** iPhone 上清单是从底下出来的一张，盖着选中条和「＋」：收起来。 */
const shut = async () => { await press('关闭'); await until('清单收起了', () => json(`!find('.td-list')`)); await sleep(300); };
/** 清单里画着的行：是哪件、写的什么、亮没亮。 */
const rows = () => json(`find('.td-row', true).map((e) => ({ id: e.dataset.part, name: e.querySelector('.td-name b').textContent, on: e.hasAttribute('data-on') }))`);
const rowMiddle = (id) => until(`清单里有 ${id} 那一行`, () => json(`middle(find('.td-row[data-part=${JSON.stringify(id)}] .td-name'))`));
/** 按名字找：先清掉原来的字。 */
async function search(word) {
  await run(`(() => { const box = find('.td-find'); box.value = ''; box.focus(); box.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  if (word) await type(word);
  await sleep(200);
}
/** 一个合得上的方块（四面八方都挡得住后面的东西）。 */
function cube(b, size) {
  const corners = [];
  for (let n = 0; n < 8; n += 1) corners.push(...size.map((v, k) => (((n >> k) & 1) ? v : -v) / 2));
  const faces = [[0, 2, 6, 4], [1, 5, 7, 3], [0, 4, 5, 1], [2, 3, 7, 6], [0, 1, 3, 2], [4, 6, 7, 5]];
  const position = b.accessor(new Float32Array(corners), 5126, 'VEC3', { min: size.map((v) => -Math.fround(v / 2)), max: size.map((v) => Math.fround(v / 2)) });
  const indices = b.accessor(new Uint16Array(faces.flatMap(([a, c, d, e]) => [a, d, c, a, e, d])), 5123, 'SCALAR');
  return b.mesh([{ attributes: { POSITION: position }, indices }]);
}
/** 一间小屋：椅子（坐面、靠背）、合着的箱子、关在箱子里的那件、地板。 */
function room({ crate: boxed = true } = {}) {
  const b = builder();
  // 里头那件比箱子每边缩进半个多单位：小了手机上扫不着，贴得近了隔着一层也算看得见（view.reach 留的余量随远近长）。
  const [seat, back, crate, core, floor] = [cube(b, [2, 0.3, 2]), cube(b, [2, 2, 0.3]), cube(b, [2.4, 2.4, 2.4]), cube(b, [1.3, 1.3, 1.3]), cube(b, [12, 0.2, 5])];
  b.roots(b.node({ name: 'room' }, [
    b.node({ name: '椅子' }, [b.node({ name: '坐面', translation: [-3.5, 1, 0], mesh: seat }), b.node({ name: '靠背', translation: [-3.5, 2.1, -0.85], mesh: back })]),
    ...(boxed ? [b.node({ name: '箱子', translation: [1.5, 1.3, 0], mesh: crate })] : []),
    b.node({ name: '藏着的', translation: [1.5, 1.3, 0], mesh: core }),
    b.node({ name: '地板', translation: [0, -0.1, 0], mesh: floor }),
  ]));
  return b.bytes();
}
/** 清单里按名字找到那一件点一下（`shift`：加上）。 */
async function listed(name, { shift = false } = {}) {
  await parts();
  await search(name);
  const row = await until(`清单里有「${name}」`, async () => (await rows()).find((each) => each.name.endsWith(name)));
  const [x, y] = await rowMiddle(row.id);
  await page.act({ type: 'click', x, y, shift });
  await sleep(350);
  await search('');
  if (IOS) await shut();
}
/** 点「说一句」（「多选」开着时先完成），等留话框出来。 */
async function speak() {
  if (await json(`Boolean(named('完成'))`)) await press('完成');
  await press('说一句');
  await until('开了留话框', () => run(`Boolean(find('[data-cds="CommentComposer"]'))`));
  await sleep(400);
}
/** 头上说的是哪几处、哪一刻，也算在里头。 */
const composer = () => run(`[...(find('.ask .ask-head, .ask [data-cds="CommentComposer"], [data-cds="CommentComposer"]', true))].map((e) => e.textContent).join(' ')`);
/** 打的字现在进哪一种格子（进影子树里找）。 */
const focused = () => run(`(() => { let at = document.activeElement; while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement; return at?.tagName; })()`);
/** 一条批注记着的每一处。 */
const everywhere = async (file, text) => {
  const thread = await plugin.comments.thread((await plugin.buffer.open({ session: SESSION, path: file })).id, await about(file, text));
  return [thread.location, ...(thread.places ?? [])];
};
/** 画面上画着几颗：批注标记、小点、背面的淡点。 */
const marks = () => json(`({ pins: find('[data-comment-pin]', true).length, dots: find('[data-comment-spare]', true).length, ghosts: [...document.querySelectorAll('.td-ghost')].filter((e) => !e.hidden).length })`);
/** 打开批注列表：按顶上那颗。画面上的标记名字也以「批注」开头，跳过它们；iPhone 上钮的字只有个数，名字在 aria-label。 */
const listComments = async () => click(await until('有批注那颗', () => json(`middle(find('button', true).find((e) => !e.hasAttribute('data-comment-pin') && /^批注\\s*\\d*$/.test(e.getAttribute('aria-label') || e.textContent.trim())))`)), 500);
/** 按名字认一件（连带着零件的那几层也算）。 */
const idOf = (label) => json(`(() => { const all = new Set(); for (const leaf of ${M}.now().leaves) for (let p = leaf; p; p = p.up) all.add(p); return [...all].find((p) => p.label === ${JSON.stringify(label)})?.id ?? null; })()`);
/** 这几件在页面上占着的那一块，往外让 `pad`。 */
async function around(labels, pad = 10) {
  const ids = [];
  for (const label of labels) ids.push(await idOf(label));
  return json(`(() => { const o = document.querySelector('#root canvas').getBoundingClientRect(); const all = ${JSON.stringify(ids)}.map((id) => ${M}.stage.frame(${M}.now().part(id)));
    return [o.x + Math.min(...all.map((r) => r[0])) - ${pad}, o.y + Math.min(...all.map((r) => r[1])) - ${pad}, o.x + Math.max(...all.map((r) => r[2])) + ${pad}, o.y + Math.max(...all.map((r) => r[3])) + ${pad}]; })()`);
}
const finger = (how, ...points) => page.act({ type: 'touch', how, points });
/** 手指按住 `wait` 毫秒再拖到另一角；不给另一角就是原地松手。`stop`：到了那一角先不松。 */
async function holdDrag([x0, y0, x1, y1], { wait = 550, move = true, stop = false } = {}) {
  // 系统 WebKit 的台子没有手指这一种动作（发了什么也不做）：和 haul 一样用鼠标按住拖，手指的页面两样走同一条路。
  if (FINGERS) await finger('touchStart', [x0, y0]);
  else {
    await page.act({ type: 'move', x: x0, y: y0 });
    await page.act({ type: 'down', x: x0, y: y0 });
  }
  await sleep(wait);
  if (move) for (let i = 1; i <= 5; i += 1) {
    const [x, y] = [x0 + ((x1 - x0) * i) / 5, y0 + ((y1 - y0) * i) / 5];
    if (FINGERS) await finger('touchMove', [x, y]);
    else await page.act({ type: 'move', how: 'down', x, y });
  }
  if (!stop) await (FINGERS ? finger('touchEnd') : page.act({ type: 'up', x: move ? x1 : x0, y: move ? y1 : y0 }));
  await sleep(350);
}
/** 框一下：Mac 按着 ⇧ 拖，iPhone 按住再拖。 */
async function box(corners) {
  if (IOS) return holdDrag(corners);
  await page.act({ type: 'drag', x: corners[0], y: corners[1], toX: corners[2], toY: corners[3], shift: true });
  await sleep(350);
}
/** 换到哪一段。已经是它就不开菜单：菜单开着时按名字找，先找到的是换段那颗自己。 */
async function choose(clip) {
  const current = () => run(`${M}.now().model.clips[${M}.stage.clip()].name`);
  if ((await current()) === clip) return;
  // 很窄的手机上时间条不带段名那一颗，换段收在右下的 ＋ 里，钮上写着现在的段名。
  if (!(await run(`Boolean(find('.td-clip'))`))) await press('加东西');
  await press(await current());
  // 矮屏上这一列装不下：先滑到那一段，再点。
  await run(`(find('button', true).find((button) => button.textContent.trim() === ${JSON.stringify(clip)})?.scrollIntoView({ block: 'nearest' }), true)`);
  await sleep(200);
  await press(clip);
}
async function still() {
  await until('镜头停了', async () => !(await run(`${M}.stage.gliding()`)));
  await sleep(150);
}
const turn = () => json(`${M}.stage.eye.now()`);
async function type(text) {
  await page.act({ type: 'text', text });
  await sleep(150);
}
/** 在开着的留话框里写一句、交上。 */
async function send(text) {
  await type(text);
  const spot = await json(`middle(find('[data-cds-part="send"]'))`);
  if (spot) await click(spot, 500);
  else await page.act({ type: 'key', key: 'Enter' });
  await sleep(300);
}
/** 只记下、不交：交出去的先由「请助手做」那一排说着，标记和淡点等它收了才画。要看标记的步子用它。 */
async function jot(text) {
  await type(text);
  await click(await until('有「先记下」', () => json(`middle(named('先记下'))`)), 500);
  await sleep(300);
}
const threads = async (file) => (await tool('threads', { file, status: 'all' })).threads;
const stored = async (file, n) => (await plugin.comments.thread((await plugin.buffer.open({ session: SESSION, path: file })).id, n)).location;
/** 末一句是 `text` 的那一条批注的编号。 */
const about = async (file, text) => (await threads(file)).find((one) => one.last?.text === text)?.id;
const hex = (value) => value?.slice(0, 16);
const shown = () => json(`({ src: ${M}.now()?.model.src, parts: ${M}.now()?.table.size })`);
/** 画布上有没有东西：中间一块的颜色不全一样。 */
const canvas = () => json(`(() => { const c = document.querySelector('#root canvas'); const r = c?.getBoundingClientRect(); return r ? [r.width, r.height] : null; })()`);

/* ---- 动手：挪、换色 ---- */

/** 小餐厅：桌上放着碗，两把一样的椅子共用一份木料，一块有花纹（顶点颜色）的地毯；椅子 1 另能歪着缩。 */
function dining() {
  const b = builder();
  const dye = (name, color, rough) => {
    const n = b.material(name);
    b.json.materials[n].pbrMetallicRoughness = { baseColorFactor: [...color, 1], roughnessFactor: rough, metallicFactor: 0 };
    return n;
  };
  const [wood, cloth, china, wool] = [dye('木料', [0.45, 0.24, 0.1], 0.6), dye('布', [0.8, 0.74, 0.6], 0.9), dye('瓷', [0.85, 0.86, 0.9], 0.2), dye('毛线', [1, 1, 1], 1)];
  const of = (size, material) => {
    const n = cube(b, size);
    b.json.meshes[n].primitives[0].material = material;
    return n;
  };
  const rug = of([3.4, 0.03, 2.2], wool);
  b.json.meshes[rug].primitives[0].attributes.COLOR_0 = b.accessor(new Float32Array([0.1, 0.1, 0.4, 0.5, 0.1, 0.3, 0.1, 0.1, 0.4, 0.5, 0.1, 0.3, 0.1, 0.3, 0.4, 0.3, 0.1, 0.4, 0.1, 0.3, 0.4, 0.3, 0.1, 0.4]), 5126, 'VEC3');
  const [seat, back, leg, top, bowl, foot] = [of([0.5, 0.08, 0.5], cloth), of([0.5, 0.55, 0.06], wood), of([0.5, 0.42, 0.06], wood), of([1.1, 0.06, 0.8], wood), of([0.26, 0.12, 0.26], china), of([0.12, 0.7, 0.12], wood)];
  const chair = (name, x) => b.node({ name, translation: [x, 0, 0.1] }, [
    b.node({ name: '座面', mesh: seat, translation: [0, 0.46, 0] }), b.node({ name: '靠背', mesh: back, translation: [0, 0.78, -0.22] }), b.node({ name: '椅腿', mesh: leg, translation: [0, 0.21, 0] }),
  ]);
  b.roots(b.node({ name: '小餐厅' }, [
    b.node({ name: '地毯', mesh: rug }),
    b.node({ name: '桌子', mesh: top, translation: [0, 0.73, 0] }, [b.node({ name: '碗', mesh: bowl, translation: [0.2, 0.09, 0.1] }), b.node({ name: '桌脚', mesh: foot, translation: [0, -0.38, 0] })]),
    chair('椅子 1', -1.05), chair('椅子 2', 1.05),
  ]));
  return b.bytes();
}
/** 交出去了几笔。 */
const acts = () => requests.filter((one) => one.path.endsWith('/act')).length;
/** 助手改一件。 */
async function agentEdits(file, path, patch) {
  const { parts: all } = await tool('read', { file });
  const { hash } = all.find((one) => one.at.includes(`#${path}@`) || one.at.includes(`#${path}「`));
  return tool('write', { file, writes: [{ op: 'update', path, patch, ifMatch: hash }] });
}
/** 画面上这一件现在占着哪儿：模型坐标里的外框。 */
const boxOf = (id) => json(`(() => { const w = ${M}.stage.world(), p = w.points(w.part(${JSON.stringify(id)}), true).map((v) => v.toArray()); return { min: [0, 1, 2].map((k) => Math.min(...p.map((v) => v[k]))), max: [0, 1, 2].map((k) => Math.max(...p.map((v) => v[k]))) }; })()`);
const middleOf = async (id) => { const { min, max } = await boxOf(id); return min.map((v, k) => (v + max[k]) / 2); };
const gripAt = (axis) => until(`有第 ${axis} 个手柄`, () => json(`${M}.moving().grips.spots().find((one) => one.axis === ${axis})?.at`));
/** 从一处拖到另一处，`pressed` 在按下去还没动时叫，`midway` 在松手之前叫。 */
async function haul([x0, y0], [x1, y1], midway = async () => {}, pressed = async () => {}) {
  const to = (k) => [x0 + ((x1 - x0) * k) / 8, y0 + ((y1 - y0) * k) / 8];
  if (FINGERS) await finger('touchStart', [x0, y0]);
  else {
    await page.act({ type: 'move', x: x0, y: y0 });
    await page.act({ type: 'down', x: x0, y: y0 });
  }
  await pressed();
  for (let k = 1; k <= 8; k += 1) {
    const [x, y] = to(k);
    if (FINGERS) await finger('touchMove', [x, y]);
    else await page.act({ type: 'move', how: 'down', x, y });
  }
  await sleep(120);
  await midway();
  if (FINGERS) await finger('touchEnd');
  else await page.act({ type: 'up', x: x1, y: y1 });
  await sleep(350);
}
const readout = () => run(`document.querySelector('.td-read text')?.textContent ?? ''`);
const undone = () => json('window.__rig.said');
/** 「这一件」里的一格：写着什么；填一个数。 */
const field = (label) => json(`find('input[aria-label^=${JSON.stringify(label)}]')?.value ?? null`);
async function fill(label, value) {
  await run(`(find('input[aria-label^=${JSON.stringify(label)}]')?.scrollIntoView({ block: 'center' }), true)`);
  await sleep(150);
  await click(await until(`有「${label}」那一格`, () => json(`middle(find('input[aria-label^=${JSON.stringify(label)}]'))`)), 150);
  await page.act({ type: 'text', text: String(value) });
  await page.act({ type: 'key', key: 'Enter' });
  await sleep(300);
}
/** iPhone 上「这一件」是底下那块的第二页。 */
async function onePage() {
  await parts();
  if (IOS) await press('这一件');
}
async function dine(name) {
  await put(name, dining());
  await visit(name);
  if (await json(`Boolean(named('知道了'))`)) await press('知道了');
}
/** 磁盘上那一份的描述。 */
const onDisk = async (name) => { const bytes = await readFile(at(name)); return JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString('utf8')); };

/* ---- 可调面板 ---- */

/** 零件表里叫这个名字的那一件。 */
const called = (name) => json(`[...${M}.now().table].find(([, one]) => one.name === ${JSON.stringify(name)})?.[0] ?? null`);
/** 助手给一块面板（抬高桌子、把碗换个颜色），点它的标记打开。→ 桌子和碗是哪两件、颜色此刻是什么。 */
async function tuned(file) {
  await framed();
  const [table, bowl] = [await called('桌子'), await called('碗')];
  const { parts: all } = await tool('read', { file });
  const { thread } = await tool('propose', {
    file, at: all.find((one) => one.at.includes(`#${table}@`) || one.at.includes(`#${table}「`)).at, say: '高矮和颜色你自己挑', title: '桌子多高',
    controls: [{ id: 'up', kind: 'slider', label: '抬高', min: 0, max: 0.4, step: 0.01, value: 0, unit: '米' }, { id: 'red', kind: 'toggle', label: '碗换成红的', value: false }],
    presets: [{ label: '吧台高', inputs: { up: 0.3, red: true } }],
    compute: `(inputs, artifact, kit) => kit.merge(inputs.up ? kit.move('${table}', [0, inputs.up, 0]) : [], inputs.red ? kit.paint('${bowl}', 0, { color: '#C0392B' }) : [])`,
  });
  const pin = `find('[data-comment-pin="${thread}"][data-opens="tune"]')`;
  await until('面板的标记到了', () => json(`Boolean(${pin})`), 15_000);
  await click(await json(`middle(${pin})`));
  await until('面板开了', () => json(`Boolean(find('[data-tune-panel]') && named('采纳'))`));
  await sleep(500);
  requests.length = 0;
  return { table, bowl };
}
const lineOf = () => run(`find('[data-tune-panel]')?.innerText ?? ''`);
const canAdopt = () => until('能采纳', () => json(`named('采纳')?.disabled === false`));
const dyeOf = (id) => json(`${M}.stage.world().part(${JSON.stringify(id)}).own[0].material.color.getHexString()`);
const commits = () => requests.filter((one) => one.path.endsWith('/commit')).length;
const lift = async (file, id, from) => (await onDisk(file)).nodes[Number(id.slice(6))].translation[1] - from;

/** 撤一步：手机上不在「挪」里时，撤销在「＋」里。 */
async function undoStep() {
  if (IOS && !(await json(`Boolean(named('撤销'))`))) {
    await press('加东西');
    await sleep(500);
  }
  await press('撤销');
}
/** 三段没名字的动画（叫法只在一份文件里作数），动件各往一个方向走 2 单位：看它在哪儿就知道放的是哪一段。`order`：三段在文件里的先后。 */
function unnamed(order) {
  const b = builder();
  const base = b.node({ name: '底座', mesh: cube(b, [2, 2, 2]), translation: [-3, 0, 0] });
  const mover = b.node({ name: '动件', mesh: cube(b, [0.5, 0.5, 0.5]) });
  b.roots(base, mover);
  const input = b.accessor(new Float32Array([0, 2]), 5126, 'SCALAR', { min: [0], max: [2] });
  const ways = [[2, 0, 0], [0, 2, 0], [0, 0, 2]].map((to) => b.accessor(new Float32Array([0, 0, 0, ...to]), 5126, 'VEC3'));
  const { json: file, bin } = b.finish();
  file.animations = order.map((k) => ({ samplers: [{ input, output: ways[k], interpolation: 'LINEAR' }], channels: [{ sampler: 0, target: { node: mover, path: 'translation' } }] }));
  return glb(file, bin);
}
/** 现在放着第几段、第几秒、动件摆在哪儿。 */
const playing = () => json(`(() => { const s = ${M}.stage, w = s.world(); s.hitAt([0, 0]); return { clip: s.clip(), time: Math.round(s.time() * 100) / 100, at: w.root.getObjectByName('动件').position.toArray().map((v) => Math.round(v * 100) / 100) }; })()`);
/** 停到第 `n` 段（从 0 数）的 `time` 秒，从 `yaw` 看。 */
async function stopAt(n, time, yaw) {
  await run(`(${M}.stage.play(false), ${M}.stage.choose(${n}), ${M}.stage.seek(${time}), ${M}.stage.lookFrom(${yaw}, 0.3), true)`);
  await still();
  // 整个看着的时候角度不记：先放大一点。
  await run(`(${M}.stage.zoom(0.8), true)`);
  await still();
}
/** 页面开着换一份，等画面换上。 */
async function swapped(name, bytes) {
  const had = (await shown()).src;
  await put(name, bytes);
  await until('画面换了', async () => (await shown()).src !== had, 15_000);
  await sleep(600);
}
/** 关掉页面，换一份，再打开。 */
async function swappedShut(name, bytes) {
  await sleep(2500);
  await leave();
  await put(name, bytes);
  await visit(name);
  await sleep(600);
}

/* ---- 步骤 ---- */

const SCRIPTS_TOP = ['three.module.js', 'three.core.js', 'GLTFLoader.js'];
const STEPS = [
  {
    id: 'weigh', title: '没有三维文件的人：打开文档、白板时取了哪些文件、多少字节',
    async walk() {
      await put('说明.md', Buffer.from('# 说明\n\n一段话。\n'));
      const out = {};
      for (const [name, file, ready] of [['markdown', '说明.md', `document.querySelector('#root .cm-content')`], ['board', '看板.board.json', `document.querySelector('.ca-chrome .cc-tr')`]]) {
        if (name === 'board') await put(file, await readFile(join(PLUGIN, 'fixtures', 'sample.board.json')));
        requests.length = 0;
        view = { opening: { path: file } };
        if (page) await leave();
        page = await browser.open(`${origin}/`);
        await until(`${name} 打开了`, () => run(`Boolean(${ready})`), 30_000);
        await sleep(1500);
        const got = requests.filter((one) => one.path.startsWith('/view/') || one.path.startsWith('/service/files/libs/'));
        const seen = new Map(got.map((one) => [one.path, one.bytes]));
        out[name] = Object.fromEntries([...seen].sort());
        assert.deepEqual([...seen.keys()].filter((path) => path.includes('editor-model') || path.includes('/libs/')), [], '取了三维的东西');
      }
      await writeFile(join(WORK, 'weigh.json'), JSON.stringify(out, null, 1));
      return Object.entries(out).map(([name, files]) => `${name} ${Object.keys(files).length} 个文件 ${Object.values(files).reduce((a, b) => a + b, 0)} 字节`).join('；');
    },
  },
  {
    id: 'open', title: '打开：画出来了；库一起开始取，没用到解码器；件数对',
    async walk() {
      await put('机器人.glb', ROBOT);
      requests.length = 0;
      await visit('机器人.glb');
      const lib = requests.filter((one) => one.path.includes('/libs/'));
      assert.equal(lib.length, libs.SCRIPTS.length, lib.map((one) => one.path).join(' '));
      // 发起的先后在页里量：测试台这边看到的是浏览器按每个主机六条连接排过队的样子，客户端里没有这一层。
      const timed = await json(`performance.getEntriesByType('resource').filter((e) => e.name.includes('/libs/three/')).map((e) => [e.name.split('/').pop(), e.startTime, e.responseEnd])`);
      const entry = SCRIPTS_TOP.map((name) => timed.find((one) => one[0] === name));
      assert.ok(entry.every(Boolean), JSON.stringify(timed));
      const first = Math.min(...timed.map((one) => one[2]));
      const together = timed.filter((one) => one[1] < first).length;
      assert.equal(together, libs.SCRIPTS.length, `头一个回来前只发起了 ${together} 个：${JSON.stringify(timed)}`);
      assert.ok(!lib.some((one) => /draco\/|basis\//.test(one.path)), '没压缩的文件取了解码器');
      const read = await tool('read', { file: '机器人.glb' });
      assert.equal((await shown()).parts, read.parts.length + 1);
      assert.ok((await canvas())?.[0] > 100);
      await shot('打开');
      return `${read.parts.length} 件；库 ${lib.length} 份，头一个回来前发起 ${together} 个，压着传 ${lib.reduce((a, b) => a + b.bytes, 0)} 字节`;
    },
  },
  {
    id: 'packed', title: '压缩过的：按客户端的安全策略起得了解码线程和 wasm（tokyo 是 Draco，chess 还带 KTX2 贴图）',
    async walk() {
      const out = [];
      for (const [name, wants] of [['tokyo.glb', /draco\/.*\.wasm$/], ['chess.glb', /basis\/.*\.wasm$/]]) {
        const bytes = await fetched(name);
        if (!bytes) { out.push(`${name} 没取到，跳过`); continue; }
        await put(name, bytes);
        requests.length = 0;
        const began = performance.now();
        await visit(name);
        const asked = requests.filter((one) => one.path.includes('/libs/') && /draco\/|basis\//.test(one.path)).map((one) => one.path.split('/').pop());
        assert.ok(requests.some((one) => wants.test(one.path)), `没取解码器：${asked.join(' ')}`);
        await shot(name.replace('.glb', ''));
        out.push(`${name} 打开 ${Math.round(performance.now() - began)} 毫秒，解码器 ${asked.join(' ')}`);
      }
      return out.join('；');
    },
  },
  {
    id: 'home', title: '全部文件：.glb 列在「三维」一段里，小图是模型画出来的；换掉文件小图跟着换，点了打开',
    async walk() {
      await put('说明.md', Buffer.from('# 说明\n\n一段话。\n')); // 有两种文件，类型那一排才出来
      await put('小图.glb', ROBOT);
      if (page) await leave();
      view = { opening: {} };
      page = await browser.open(`${origin}/`);
      await until('列出来了', () => run(`Boolean(document.querySelector('[data-section="three-d"] .ca-files-card'))`), 20_000);
      await run(TOOLS);
      const got = await json(`(() => { const s = document.querySelector('[data-section="three-d"]'); return { label: s.getAttribute('aria-label'), names: [...s.querySelectorAll('.ca-files-name')].map((e) => e.textContent), types: [...document.querySelectorAll('.ca-files-scroll button')].map((e) => e.textContent.trim()).filter(Boolean) }; })()`);
      assert.equal(got.label, '三维');
      const card = `[...document.querySelectorAll('[data-section="three-d"] .ca-files-card')].find((one) => one.querySelector('.ca-files-name').textContent.startsWith('小图'))`;
      const picture = () => run(`(() => { const img = (${card})?.querySelector('img'); return img && img.complete && img.naturalWidth > 0 ? img.src : ''; })()`);
      const first = await until('小图画出来了', picture, 30_000);
      assert.ok(first.startsWith('data:image/webp'), first.slice(0, 40));
      // 卡面不是正方的：整张放得下，露出来的两边和图底一个颜色
      const fit = await json(`(() => { const img = (${card}).querySelector('img'); const style = getComputedStyle(img); return [style.objectFit, style.backgroundColor]; })()`);
      const { BACKGROUND } = await fromPlugin('lib/three-d/background.mjs');
      assert.deepEqual(fit, ['contain', `rgb(${BACKGROUND.join(', ')})`]);
      assert.ok(got.types.includes('三维'), JSON.stringify(got.types));
      await shot('全部文件');
      // 换掉文件：下次列首页，小图是新样子的（首页开着时外面换了不自己重列，各格式一样）
      await put('小图.glb', painted(ROBOT, [0.95, 0.15, 0.1]));
      await leave();
      page = await browser.open(`${origin}/`);
      await until('又列出来了', () => run(`Boolean(document.querySelector('[data-section="three-d"] .ca-files-card'))`), 20_000);
      await run(TOOLS);
      await until('小图换了', async () => { const now = await picture(); return now && now !== first; }, 30_000);
      await shot('全部文件-换过');
      await run(`((${card}).scrollIntoView({ block: 'center' }), true)`);
      await sleep(300);
      await click(await json(`middle(${card})`));
      await until('打开了模型', () => run(`Boolean(${M}?.now?.())`), 30_000);
      return got.names.join('、');
    },
  },
  {
    id: 'card', title: '白板上指着 .glb 的链接卡：卡里是模型的样子；换掉文件跟着换',
    async walk() {
      await put('卡里.glb', ROBOT);
      await put('卡.board.json', Buffer.from(JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: '卡', items: [{ type: 'link', id: 'L1', x: 0, y: 0, w: 480, h: 360, href: '卡里.glb', title: '模型' }] })));
      if (page) await leave();
      view = { opening: { path: '卡.board.json' } };
      page = await browser.open(`${origin}/`);
      await until('白板打开了', () => run(`Boolean(document.querySelector('.ca-chrome .cc-tr'))`), 30_000);
      await run(TOOLS);
      const picture = () => run(`find('img', true).find((img) => img.complete && img.naturalWidth > 64)?.src ?? ''`);
      const first = await until('卡里有图', picture, 30_000);
      await sleep(500);
      await shot('白板的卡');
      await put('卡里.glb', painted(ROBOT, [0.95, 0.15, 0.1]));
      await until('卡里的图换了', async () => { const now = await picture(); return now && now !== first; }, 30_000);
      await sleep(500);
      await shot('白板的卡-换过');
    },
  },
  {
    id: 'turn', title: '转、平移放大、看全部',
    async walk() {
      await visit('机器人.glb');
      const from = await turn();
      const [x, y] = [width / 2, height / 2 - 40];
      if (!FINGERS) await page.act({ type: 'drag', x, y, toX: x + 80, toY: y + 30 });
      else {
        await page.act({ type: 'touch', how: 'touchStart', points: [[x, y]] });
        for (let k = 1; k <= 6; k += 1) await page.act({ type: 'touch', how: 'touchMove', points: [[x + k * 14, y + k * 5]] });
        await page.act({ type: 'touch', how: 'touchEnd', points: [] });
      }
      await sleep(300);
      const now = await turn();
      assert.ok(Math.abs(now.yaw - from.yaw) > 0.1, JSON.stringify([from, now]));
      assert.ok(Math.abs(now.dist - from.dist) < 1e-9);
      const fingers = async (from2, to) => {
        await page.act({ type: 'touch', how: 'touchStart', points: from2 });
        for (let k = 1; k <= 6; k += 1) await page.act({ type: 'touch', how: 'touchMove', points: from2.map(([px, py], n) => [px + (to[n][0] - px) * k / 6, py + (to[n][1] - py) * k / 6]) });
      };
      const lift = () => page.act({ type: 'touch', how: 'touchEnd', points: [] });
      let notes = '';
      if (FINGERS) {
        // 手指转着看时底下几条（时间条、右下的 ＋）收起，松手回来。
        const shown = (name) => json(`(() => { const b = document.querySelector('${name}'); return b && b.getClientRects().length ? Number(getComputedStyle(b).opacity) : null; })()`);
        const low = async (want) => (await shown('.td-time')) === want && (await shown('.ca-chrome .cc-plus')) === want;
        await until('时间条和右下那颗都在', () => low(1), 3000);
        await fingers([[x, y]], [[x + 60, y]]);
        await until('手指转着看时底下几条收起', () => low(0), 3000);
        await lift();
        await until('松手以后底下几条回来', () => low(1), 3000);
        const one = await turn();
        await fingers([[x - 40, y], [x + 40, y]], [[x - 100, y], [x + 100, y]]);
        await lift();
        await sleep(300);
        const two = await turn();
        assert.ok(two.dist < one.dist * 0.9, '两指张开没放大 ' + JSON.stringify([one.dist, two.dist]));
        await fingers([[x - 40, y], [x + 40, y]], [[x - 40, y + 60], [x + 40, y + 60]]);
        await lift();
        await sleep(300);
        const three = await turn();
        assert.ok(Math.hypot(...three.target.map((v, n) => v - two.target[n])) > 0.01 && Math.abs(three.yaw - two.yaw) < 1e-9, '两指一起拖没平移');
        notes = '手指转时底边收起；';
      } else if (!WEBKIT) {
        const one = await turn();
        await page.act({ type: 'wheel', x, y, by: -200 }); // 鼠标滚轮：一格是一百以上的整数，放大
        await sleep(600);
        const two = await turn();
        assert.ok(two.dist < one.dist * 0.95, '滚轮没放大 ' + JSON.stringify([one.dist, two.dist]));
        await page.act({ type: 'wheel', x, y, by: 40 }); // 触控板两指滑：小的数，平移
        await sleep(600);
        const three = await turn();
        assert.ok(Math.hypot(...three.target.map((v, n) => v - two.target[n])) > 0.001 && Math.abs(three.dist - two.dist) < 1e-9, '两指滑没平移');
      }
      // iPhone 上这几颗收在右下的 ＋ 里。
      const fromBottom = async (label) => {
        if (!(await json(`Boolean(named(${JSON.stringify(label)}))`))) await press('加东西');
        await press(label);
      };
      await fromBottom('视角');
      await press('正面');
      await still();
      const front = await turn();
      assert.ok(Math.abs(front.yaw) < 1e-6, '没转到正面 ' + front.yaw);
      await fromBottom('看全部');
      await still();
      const all = await turn();
      assert.ok(Math.abs(all.yaw - front.yaw) < 1e-6 && all.dist > 0, JSON.stringify(all));
      await shot('正面看全部');
      return `绕着转了 ${((now.yaw - from.yaw) * 180 / Math.PI).toFixed(1)} 度；${notes}正面、看全部都到了`;
    },
  },
  {
    id: 'near', title: '点一件、凑近（双击）',
    async walk() {
      await visit('机器人.glb');
      await tap('Torso');
      assert.match(await run(`${M}.picked()`), /^parts\/\d+$/);
      const far = (await turn()).dist;
      const spot = await json(`partAt('Torso')`);
      await sleep(500); // 和上面选中的那一下隔开，不然这三下连成一串，第三下把正走着的镜头按停
      await click(spot, 60);
      await click(spot, 60);
      await still();
      const near = (await turn()).dist;
      assert.ok(near < far * 0.8, JSON.stringify([far, near]));
      await sleep(400);
      await shot('凑近');
      return `离得 ${far.toFixed(2)} → ${near.toFixed(2)}`;
    },
  },
  {
    id: 'sizes', title: '点小件、大一圈、小一圈；播着时点，停住并选中',
    async walk() {
      // 机器人的零件是平的，一层套一层的用自己造的一把椅子。
      const b = builder();
      const piece = (name, x, y, size) => b.node({ name, translation: [x, y, 0], mesh: b.mesh([b.shape(size, 4)]) });
      b.roots(b.node({ name: 'room' }, [b.node({ name: '椅子' }, [piece('靠背', 0, 2, [2, 2, 0.4]), piece('坐面', 0, 0, [2, 0.4, 2])]), piece('桌子', 5, 0, [2, 1, 2])]));
      await put('圈.glb', b.bytes());
      await visit('圈.glb');
      const picked = () => run(`${M}.picked()`);
      await tap('椅子 › 靠背');
      const first = await picked();
      await press('大一圈');
      await until('换大一圈', async () => (await picked()) !== first);
      await sleep(400);
      await shot('大一圈');
      const bigger = await picked();
      await press('小一圈');
      await until('换回来', async () => (await picked()) === first);
      await put('机器人.glb', ROBOT);
      await visit('机器人.glb');
      await choose('Walking');
      await press('播');
      await sleep(400);
      assert.ok(await run(`${M}.stage.playing()`));
      await tap('Torso');
      await sleep(300);
      assert.equal(await run(`${M}.stage.playing()`), false, '播着时点零件没停');
      assert.match(await picked(), /^parts\/\d+$/);
      return `靠背 ${first} → 大一圈 ${bigger} → 小一圈 ${first}；播着时点停在 ${(await run(`${M}.stage.time()`)).toFixed(2)} 秒`;
    },
  },
  {
    id: 'several', title: '选几件：⇧ 点（iPhone 上「多选」里点），报给助手的是几件；再点去掉；完成；大一圈、小一圈换掉那一处',
    async walk() {
      await put('机器人.glb', ROBOT);
      await visit('机器人.glb');
      await framed();
      await tap('Head');
      await add('Torso');
      const chosen = () => json(`${M}.chosen()`);
      assert.equal((await chosen()).length, 2, '第二件没加上');
      const told = await until('助手看到两件', async () => { const { open: [one] } = await tool('focus', { file: '机器人.glb' }); return one?.selected?.places.length === 2 && one.selected.places; });
      for (const name of ['「Head」', '「Torso」']) assert.ok(told.some((one) => one.at.endsWith(name)), JSON.stringify(told));
      assert.match(await run('words()'), IOS ? /已选 2 处/ : /已选 2 件/);
      await shot('选了两件');
      // 再点一下去掉
      await add('Head');
      assert.equal((await chosen()).length, 1, '再点没去掉');
      await add('Head');
      await add('Torso');
      await add('Torso');
      assert.equal((await chosen()).length, 2);
      if (IOS) await press('完成');
      assert.equal((await chosen()).length, 2, '完成把选着的放掉了');
      // 空处点一下：放掉
      await click([12, 60]);

      assert.deepEqual(await chosen(), []);
      // 大一圈、小一圈换掉那一处，不是另加
      const b = builder();
      const piece = (name, x, y, size) => b.node({ name, translation: [x, y, 0], mesh: b.mesh([b.shape(size, 4)]) });
      b.roots(b.node({ name: 'room' }, [b.node({ name: '椅子' }, [piece('靠背', 0, 2, [2, 2, 0.4]), piece('坐面', 0, 0, [2, 0.4, 2])]), piece('桌子', 5, 0, [2, 1, 2])]));
      await put('圈二.glb', b.bytes());
      await visit('圈二.glb');
      await tap('桌子');
      await add('椅子 › 靠背');
      const [table, back] = await chosen();
      // 两件都选着时没有大一圈（在「多选」条里：正好一件才有）
      assert.equal(await run(`Boolean(named('大一圈'))`), false);
      await add('桌子');
      if (!(await json(`Boolean(named('大一圈'))`))) await press('完成');
      await press('大一圈');
      const up = await until('换大一圈', async () => { const [now] = await chosen(); return now !== back && now; });
      assert.equal((await chosen()).length, 1);
      await press('小一圈');
      await until('换回来', async () => (await chosen())[0] === back);
      return `两件 ${table}、${back}；大一圈 ${up}`;
    },
  },
  {
    id: 'list', title: '零件清单：点一行，画面描的、选中条写的是同一件；打开清单只画眼前的行，两千件也一样；超过两千件说一句',
    async walk() {
      await put('机器人.glb', ROBOT);
      await visit('机器人.glb');
      await framed();
      const chosen = () => json(`${M}.chosen()`);
      const marked = () => json(`${M}.marked()`);
      /** 这几件的那些片。 */
      const meshes = (ids) => json(`${JSON.stringify(ids)}.flatMap((id) => ${M}.meshes(id)).sort()`);
      // 画面上点一件，清单展开到看得见它、那一行亮着
      await tap('Head');
      const [head] = await chosen();
      await parts();
      assert.ok((await rows()).some((row) => row.id === head && row.on), `清单里没亮着点的那件：${JSON.stringify(await rows())}`);
      await shot('清单开着');
      // 清单里点另一行：画面描的、选中条写的是同一件
      await search('Torso');
      const found = (await rows()).filter((row) => row.name.endsWith('Torso'));
      assert.ok(found.length > 0, JSON.stringify(await rows()));
      await click(await rowMiddle(found[0].id));
      assert.deepEqual(await chosen(), [found[0].id]);
      assert.deepEqual(await marked(), await meshes([found[0].id]));
      assert.deepEqual((await rows()).filter((row) => row.on).map((row) => row.id), [found[0].id]);
      // 选中条写的也是它（iPhone 上清单盖着那一条，收起来看）
      if (IOS) await shut();
      await until('选中条写着这一件', () => (IOS
        ? json(`(find('.td-said')?.textContent ?? '').includes(${JSON.stringify(found[0].name)})`)
        : json(`find('.cc-still', true).some((e) => e.textContent.trim() === ${JSON.stringify(found[0].name)})`)));
      if (IOS) await parts();
      // 再点同一行：还是选着它
      await search('Torso');
      await click(await rowMiddle(found[0].id));
      assert.deepEqual(await chosen(), [found[0].id]);
      // ⇧ 点另一行：两件（iPhone 没有 ⇧，清单盖着时「＋」也够不着）
      if (!IOS) {
        await search('Head');
        const other = (await rows()).find((row) => row.name.endsWith('Head'));
        const [x, y] = await rowMiddle(other.id);
        await page.act({ type: 'click', x, y, shift: true });
        await sleep(350);
        assert.deepEqual((await chosen()).sort(), [found[0].id, other.id].sort());
        assert.deepEqual(await marked(), await meshes(await chosen()));
      } else await shut();
      // 手停在一行上：画面描那一件（iPhone 没有这回事）
      await click([12, 60]);
      assert.deepEqual(await chosen(), []);
      await parts();
      await search('Torso');
      if (!IOS) {
        const want = JSON.stringify(await meshes([found[0].id]));
        const [hx, hy] = await rowMiddle(found[0].id);
        await page.act({ type: 'move', x: hx, y: hy });
        await until('手停着的那件描出来了', async () => JSON.stringify(await marked()) === want);
        await page.act({ type: 'move', x: 12, y: 200 });
        await until('手走开就不描了', async () => (await marked()).length === 0);
      }
      await search('没有这个');
      assert.match(await run('words()'), /没有叫这个的零件/);

      // 大一圈到头是整个模型：助手照说选着它，一行地址不带部件
      if (IOS) await shut();
      await click([12, 60]);
      await tap('Head');
      for (let n = 0; n < 12 && (await chosen())[0] !== 'model'; n += 1) {
        const was = (await chosen())[0];
        await press('大一圈');
        await until('大了一圈', async () => (await chosen())[0] !== was);
      }
      assert.deepEqual(await chosen(), ['model']);
      await until('助手看到整个模型', async () => {
        const { open: [one] } = await tool('focus', { file: '机器人.glb' });
        const places = one?.selected?.places;
        return places?.length === 1 && /^机器人\.glb@\d+$/.test(places[0].at);
      });
      await click([12, 60]);

      // 将近两千件：只画眼前的行
      const b = builder();
      const one = b.mesh([b.shape([0.6, 0.6, 0.6], 4)]);
      const group = (name, from) => b.node({ name }, Array.from({ length: 995 }, (_, n) => b.node({ name: `件${from + n}`, translation: [(from + n) % 45, Math.floor((from + n) / 45), 0], mesh: one })));
      b.roots(b.node({ name: 'room' }, [group('甲堆', 0), group('乙堆', 995)]));
      await put('两千件.glb', b.bytes());
      await visit('两千件.glb');
      await parts();
      // 树默认收着：先只有最上面那两堆
      assert.deepEqual((await rows()).map((row) => row.name), ['甲堆', '乙堆']);
      await click(await json(`middle(find('.td-row .td-fold'))`));
      const drawn = await rows();
      assert.ok(drawn.length > 5 && drawn.length < 60, `画了 ${drawn.length} 行`);
      const tall = await run(`find('.td-space').offsetHeight / find('.td-row').offsetHeight`);
      assert.equal(Math.round(tall), 997);
      await run(`(find('.td-list').scrollTop = 1e7, true)`);
      await until('滚到底看得见最后一行', async () => (await rows()).some((row) => row.name === '乙堆'));
      assert.ok((await rows()).length < 60);
      // 查得到的超过两百：列两百行，末一行说还有几件
      await search('件');
      await run(`(find('.td-list').scrollTop = 1e7, true)`);
      await until('末一行', async () => /还有 1790 件，多打几个字/.test(await run('words()')));
      await until('小图画出来了', () => run(`Boolean(find('.td-thumb canvas'))`));
      // 超过两千件
      const c = builder();
      const two = c.mesh([c.shape([0.6, 0.6, 0.6], 4)]);
      c.roots(c.node({ name: 'room' }, Array.from({ length: 2100 }, (_, n) => c.node({ name: `件${n}`, translation: [n % 50, Math.floor(n / 50), 0], mesh: two }))));
      await put('太多.glb', c.bytes());
      await visit('太多.glb');
      if (IOS) await press('加东西');
      await press('零件');
      await until('说只能说整个模型', async () => /超过 2,000 件，只能说整个模型/.test(await run('words()')));
      assert.equal((await rows()).length, 0);
      return `两千件的表画了 ${drawn.length} 行`;
    },
  },
  {
    id: 'frame', title: '框选：整件在框里、露着一点才算，收最上面那一件；Esc、第二根手指作废；按住不拖松手什么都不发生',
    async walk() {
      if (IOS && WEBKIT) return 'WebKit 台子发不了手指事件：按住再拖这一步没走';
      await put('框.glb', room());
      await visit('框.glb');
      await framed();
      const chosen = () => json(`${M}.chosen()`);
      const names = async () => json(`${M}.chosen().map((id) => ${M}.now().part(id).label).sort()`);
      const [chair, crated] = [await around(['椅子']), await around(['箱子'])];
      // 只框到半把椅子：没有整件在里头
      await box([chair[0], chair[1], (chair[0] + chair[2]) / 2, chair[3]]);
      assert.deepEqual(await names(), []);
      assert.match((await json('window.__rig.said')).join('|'), /没框住：要整件都在框里才算/);
      // 整把椅子和半块地板：框到的只有椅子，而且是一件
      await box(chair);
      assert.deepEqual(await names(), ['椅子']);
      await shot('框了椅子');
      if (IOS) {
        await until('框完进了多选', () => json(`Boolean(named('完成'))`));
        await tap('箱子');
        assert.deepEqual(await names(), ['椅子', '箱子'].sort());
        await press('完成');
        assert.deepEqual(await names(), ['椅子', '箱子'].sort());
        await click([12, 60]);
      } else {
        // 箱子里头那件被挡死了，不算；⇧ 框是加上
        await box(crated);
        assert.deepEqual(await names(), ['椅子', '箱子'].sort());
        await click([12, 60]);
        assert.deepEqual(await names(), []);
        await box(crated);
        assert.deepEqual(await names(), ['箱子']);
      }
      const had = await chosen();
      const eye = await turn();
      // Esc 作废（iPhone 上是第二根手指）：选着的照旧，眼睛没动
      if (IOS) {
        await holdDrag(chair, { stop: true });
        assert.match(await run('words()'), /框到 1 件/);
        await shot('框着');
        await finger('touchStart', [chair[2], chair[3]], [chair[2] + 40, chair[3] + 40]);
        await finger('touchEnd');
        await sleep(350);
      } else {
        await page.act({ type: 'down', x: chair[0], y: chair[1], shift: true });
        await page.act({ type: 'move', x: chair[2], y: chair[3], how: 'down', shift: true });
        await sleep(200);
        await shot('框着');
        assert.equal((await json(`${M}.marked()`)).length, 2 + (await json(`${M}.meshes(${JSON.stringify(had[0] ?? '')})`)).length, '拖着的时候框到的没描出来');
        // 框着时镜头不动
        await page.act({ type: 'wheel', x: chair[2], y: chair[3], by: -200 });
        await page.act({ type: 'wheel', x: chair[2], y: chair[3], by: 40 });
        await sleep(300);
        assert.deepEqual(await turn(), eye, '框着时滚轮动了镜头');
        await page.act({ type: 'key', key: 'Escape' });
        await page.act({ type: 'up', x: chair[2], y: chair[3], shift: true });
        await sleep(350);
      }
      assert.deepEqual(await chosen(), had);
      assert.equal(await run(`Boolean(find('.td-box'))`), false, '框没收掉');
      assert.deepEqual(await turn(), eye);
      if (IOS) {
        // 按住不拖就松手：什么都不发生
        await holdDrag(chair, { move: false, wait: 700 });
        assert.deepEqual(await chosen(), had);
        assert.deepEqual(await turn(), eye);
        // 不按住直接拖：还是转着看
        await holdDrag(chair, { wait: 0 });
        assert.notDeepEqual(await turn(), eye);
        assert.deepEqual(await chosen(), had);
      }
    },
  },
  {
    id: 'together', title: '一句话说几件：记的是按「说一句」那一刻；清单里选的不带点；背面的也说得了；写一半再点它字还在；标记在朝着人的上，别的画小点',
    async walk() {
      // 另起一份：别在机器人身上留下批注和版本，后面的步子照头一版认
      await put('几件.glb', ROBOT);
      await visit('几件.glb');
      await framed();
      await choose('Walking');
      await run(`(${M}.stage.seek(0.2), true)`);
      await sleep(300);
      await tap('Head');
      await add('Torso');
      // 选好以后又拖了时间条：记的是按「说一句」那一刻
      await run(`(${M}.stage.seek(0.8), true)`);
      await sleep(300);
      await speak();
      assert.equal(await json(`find('[data-place-line]', true).length`), 2, '留话框里没有一处一行');
      assert.match(await composer(), /Walking 0\.8 秒/);
      await send('一起抬高');
      const two = await until('记下了两处', async () => { const all = await everywhere('几件.glb', '一起抬高'); return all.length === 2 && all; });
      for (const place of two) {
        assert.deepEqual([place.clip, place.time, Boolean(place.turn), Boolean(place.point)], ['Walking', 0.8, true, true], JSON.stringify(place));
      }
      assert.deepEqual(two[0].turn, two[1].turn);
      // × 一次去掉每一处的时刻
      await run(`(${M}.stage.seek(0.6), true)`);
      await sleep(300);
      await tap('Head');
      await add('Torso');
      await speak();
      await click(await json(`middle(find('[data-when]'))`));
      assert.doesNotMatch(await composer(), /Walking/);
      assert.equal(await focused(), 'TEXTAREA', '去掉时刻以后，打字还该进留话框');
      await send('整段都是');
      const timeless = await until('记下了', async () => { const all = await everywhere('几件.glb', '整段都是'); return all.length === 2 && all; });
      assert.deepEqual(timeless.map((one) => [one.clip, one.time]), [[undefined, undefined], [undefined, undefined]]);

      await put('屋.glb', room());
      await visit('屋.glb');
      await framed();
      // 清单里选的：不编一个点；关在箱子里的也说得了，画成淡点
      await listed('藏着的');
      await speak();
      await jot('里面这件');
      const [inside] = await until('记下了', async () => { const all = await everywhere('屋.glb', '里面这件'); return all.length === 1 && all; });
      assert.deepEqual([inside.point, Boolean(inside.turn)], [undefined, true], JSON.stringify(inside));
      // 开着的那条收掉以后：背面没有朝着人的，是一颗淡点
      await click([12, 60]);
      await until('看不见的那件是一颗淡点', async () => (await marks()).ghosts === 1);
      // 同一件上写了一半，再点它另一处：字还在
      // 淡点正画在箱子当中：凑近了点箱子左下、右下两处
      await run(`(${M}.stage.closeTo(${M}.now().part(${JSON.stringify(await idOf('箱子'))})), true)`);
      await still();
      const [left, top, right, bottom] = await around(['箱子'], 0);
      const face = (kx) => [left + (right - left) * kx, top + (bottom - top) * 0.78];
      await click(face(0.2));
      assert.equal((await json(`${M}.chosen()`)).length, 1, '箱子没点中');
      await speak();
      await type('改成');
      await click([12, 60]);
      await until('留话框收了', () => run(`!find('[data-cds="CommentComposer"]')`));
      await click(face(0.75));
      assert.equal((await json(`${M}.chosen()`)).length, 1, '箱子没点中');
      await speak();
      assert.match(await composer(), /改成/);
      await jot('圆角');
      await until('记下了', async () => about('屋.glb', '改成圆角'));
      await click([12, 60]);
      await framed();
      // 几处一条：标记站在头一处朝着人的上，别的朝着人的是小点
      const had = await marks();
      // 用椅子的两片：箱子那儿已经有标记和淡点盖着
      await tap('椅子 › 坐面');
      await add('椅子 › 靠背');
      if (!IOS) await listed('藏着的', { shift: true });
      await speak();
      await jot('这几件');
      await until('记下了', async () => about('屋.glb', '这几件'));
      await sleep(600);
      const now = await marks();
      // 那条开着的留话框收掉以后再数
      await click([12, 60]);
      await sleep(600);
      const after = await marks();
      assert.deepEqual([after.pins - had.pins, after.dots - had.dots, after.ghosts - had.ghosts], [1, 1, 0], JSON.stringify({ had, now, after }));
      await shot('几处一条');
    },
  },
  {
    id: 'three', title: '三件一句话：助手那头是三行地址；留话框里去掉一处接着打字，交上去是两行',
    async walk() {
      await put('三件.glb', room());
      await visit('三件.glb');
      await framed();
      const pick = async () => {
        await tap('椅子 › 坐面');
        await add('椅子 › 靠背');
        await add('地板');
        await speak();
        assert.equal(await json(`find('[data-place-line]', true).length`), 3, '留话框里没有一处一行');
      };
      const said = (file, text) => until('记下了', async () => (await threads(file)).find((each) => each.last?.text === text));
      await pick();
      await send('三件都要圆角');
      const three = await said('三件.glb', '三件都要圆角');
      assert.equal(three.places?.length, 3, JSON.stringify(three));
      for (const place of three.places) assert.match(place.at, /^三件\.glb@1#parts\/\d+/);
      // 第二轮另起一份：头一句的标记和小点盖着这几件，手机上件小，再点会点到标记上。
      await put('三件二.glb', room());
      await visit('三件二.glb');
      await framed();
      await pick();
      await click(await json(`middle(find('[data-place-drop]', true)[0])`));
      await until('少了一行', async () => (await json(`find('[data-place-line]', true).length`)) === 2);
      assert.equal(await focused(), 'TEXTAREA', '去掉一处以后，打字还该进留话框');
      await shot('几处去掉一处');
      await send('这两件留着');
      assert.equal((await said('三件二.glb', '这两件留着')).places?.length, 2);
    },
  },
  {
    id: 'hide', title: '藏：勾掉、只看它、全露出来；藏了上层底下也点不中；点批注露出它，「回刚才的视角」又藏回去；藏着的不出标记；助手指着它只有淡点',
    async walk() {
      await put('藏.glb', room());
      await visit('藏.glb');
      await framed();
      const seen = () => json(`[...visible().keys()].sort()`);
      const hidden = async () => (await json(`${M}.shown().hidden`)).sort();
      const [crate, chair] = [await idOf('箱子'), await idOf('椅子')];
      const tick = async (id) => {
        await parts();
        await click(await until('有那一行的勾', () => json(`middle(find('.td-row[data-part=${JSON.stringify(id)}] .td-tick'))`)));
        // 手停在行上画面会描那一件（藏着的也描）：挪开
        if (IOS) await shut();
        else await page.act({ type: 'move', x: 12, y: 200 });
      };
      assert.ok((await seen()).includes('箱子') && !(await seen()).includes('藏着的'));
      await tick(crate);
      assert.deepEqual(await hidden(), [crate]);
      assert.ok((await seen()).includes('藏着的') && !(await seen()).includes('箱子'), JSON.stringify(await seen()));
      assert.match(await run('words()'), /藏着 1 件/);
      await shot('藏了屋顶');
      // 藏了上层，底下那几件一起点不中
      await tick(chair);
      assert.deepEqual((await seen()).filter((name) => name.startsWith('椅子')), []);
      // 对里头那件说一句：记着当时藏着什么
      await tap('藏着的');
      await speak();
      await jot('里面的灯');
      const [said] = await until('记下了', async () => { const all = await everywhere('藏.glb', '里面的灯'); return all.length === 1 && all; });
      assert.deepEqual([...said.hidden].sort(), [crate, chair].sort(), JSON.stringify(said));
      await click([12, 60]);
      await press('全露出来');
      assert.deepEqual(await hidden(), []);
      assert.doesNotMatch(await run('words()'), /藏着 \d/);
      // 它现在关在箱子里看不见：点它的淡点，照当时藏的藏起来
      const eye = await turn();
      await click(await until('有淡点', () => json(`middle(document.querySelector('.td-ghost:not([hidden])'))`)));
      await still();
      assert.deepEqual(await hidden(), [crate, chair].sort());
      assert.ok((await seen()).includes('藏着的'));
      await click([12, 60]);
      await press('回刚才的视角');
      await still();
      assert.deepEqual(await hidden(), []);
      assert.deepEqual(await turn(), eye);
      // 批注说的那件正藏着：不出标记，列表那行写「零件藏着」，点它露出来
      await framed();
      await tap('椅子 › 靠背');
      await speak();
      await jot('靠背矮了');
      await click([12, 60]);
      await sleep(400);
      const before = await marks();
      await tick(chair);
      await sleep(400);
      const after = await marks();
      assert.equal(after.pins + after.ghosts, before.pins + before.ghosts - 1, JSON.stringify({ before, after }));
      await press(await json(`find('button', true).map((e) => e.getAttribute('aria-label') || e.textContent.trim()).find((t) => t.startsWith('批注'))`));
      await until('列表里写着零件藏着', async () => /零件藏着/.test(await run('words()')));
      await click(await until('有那一行', () => json(`middle(find('*', true).filter((e) => e.children.length === 0 && e.textContent.includes('靠背矮了')).at(-1))`)), 600);
      await still();
      assert.deepEqual(await hidden(), []);
      await visit('藏.glb');
      await framed();
      // 助手指一件藏着的：画面不露，只有淡点；人点了才露
      await tick(chair);
      const read = await tool('read', { file: '藏.glb' });
      const back = read.parts.find((part) => part.at.endsWith('「椅子 › 靠背」')).at;
      await tool('point', { file: '藏.glb', at: back, say: '是这片吗' });
      await until('指着的那件是一颗淡点', () => json(`Boolean(document.querySelector('.td-ghost[data-pointed]:not([hidden])'))`));
      assert.equal(await run(`${M}.marked().length`), 0);
      assert.deepEqual(await hidden(), [chair]);
      await click(await json(`middle(document.querySelector('.td-ghost[data-pointed]'))`));
      await still();
      // 只露指着的那一片：同一把椅子的另一片还藏着
      assert.deepEqual(await hidden(), [await idOf('坐面')]);
      await press('回刚才的视角');
      await still();
      assert.deepEqual(await hidden(), [chair]);
      await press('全露出来');
      // 只看它（另起一份：这一份箱子上盖着别的批注的标记，点不着箱子）
      await put('看.glb', room());
      await visit('看.glb');
      await framed();
      await tap('箱子');
      // 选着的那件被藏起来：不描线；Mac 的选中条没有东西可贴，收掉；清单那行照旧亮着；iPhone 的条固定在底边，留着
      const box = await idOf('箱子');
      const tickBox = async () => {
        await parts();
        await click(await until('有箱子那一行的勾', () => json(`middle(find('.td-row[data-part=${JSON.stringify(box)}] .td-tick'))`)));
        assert.ok((await rows()).some((row) => row.id === box && row.on), '清单里那一行没亮着');
        if (IOS) await shut();
        else await page.act({ type: 'move', x: 12, y: 200 });
        await sleep(300);
      };
      const bar = () => json(`Boolean(named('说一句'))`);
      await until('有选中条', bar);
      await tickBox();
      assert.deepEqual(await json(`${M}.chosen()`), [box], '藏起来把它放掉了');
      assert.equal(await run(`${M}.marked().length`), 0);
      assert.equal(await bar(), IOS, IOS ? 'iPhone 的选中条没了' : 'Mac 上没有东西可贴，选中条还在');
      await tickBox();
      await until('露回来选中条也回来', bar);
      await parts();
      await press('只看它');
      if (IOS) await shut();
      assert.deepEqual(await seen(), ['箱子']);
      assert.match(await run('words()'), /只看着 1 件/);
      await press('全露出来');
      assert.deepEqual(await json(`${M}.shown()`), { hidden: [], solo: [] });
      assert.ok((await seen()).includes('地板'));
      // 露没露只问一处：只看着椅子的一片时，说椅子的那条（清单里选的，没带点）算露着，带点说在另一片上的算藏着。
      await put('问.glb', room());
      await visit('问.glb');
      await framed();
      await listed('椅子');
      await speak();
      await jot('整把椅子');
      await click([12, 60]);
      await framed();
      // 坐面上挑离标记最远的那一点：窄屏上椅子很小、刚说的那条的标记就压在旁边，手指点在标记边上会点开那条批注。
      await click(await until('坐面上有点得到的地方', () => json(`(() => { const m = ${M}, w = m.stage.world(), part = w.leaves.find((one) => one.path === '椅子 › 坐面'), b = m.stage.frame(part), pins = find('[data-comment-pin]', true).map((e) => e.getBoundingClientRect()); let best = null, far = -1; for (let x = b[0]; x <= b[2]; x += 2) for (let y = b[1]; y <= b[3]; y += 2) { if (!document.elementFromPoint(x, y)?.closest('.td-stage')) continue; const hit = m.stage.hitAt([x, y]); if (!hit || w.partOf(hit.object) !== part) continue; const away = Math.min(...pins.map((r) => Math.hypot(x - r.x - r.width / 2, y - r.y - r.height / 2))); if (away > far) [best, far] = [[x, y], away]; } return best; })()`)));
      await speak();
      await jot('坐面这一处');
      await click([12, 60]);
      const [backId, seatId] = [await idOf('靠背'), await idOf('坐面')];
      const lookOnly = async (name) => {
        await listed(name);
        await parts();
        await press('只看它');
        if (IOS) await shut();
        await click([12, 60]);
        await sleep(400);
      };
      const drawn = async () => { const now = await marks(); return now.pins + now.ghosts; };
      const noted = async () => (await run('words()')).match(/零件藏着/g)?.length ?? 0;
      const openList = async () => {
        await listComments();
        await until('列表开了', async () => /整把椅子/.test(await run('words()')));
      };
      const openRow = async (text) => {
        const row = () => json(`middle(find('*', true).filter((e) => e.children.length === 0 && e.textContent.includes(${JSON.stringify(text)})).at(-1))`);
        // iPhone 上点过一行开的是那一条的卡片：要点的那一行不在眼前就再开列表。
        if (!(await row())) await openList();
        await click(await until(`列表里有「${text}」`, row), 600);
        await still();
      };
      await lookOnly('靠背');
      assert.equal(await drawn(), 1, '只看靠背：说椅子的那颗还在，说坐面的不画');
      await openList();
      assert.equal(await noted(), 1, '只有说坐面那一点的写着零件藏着');
      await openRow('整把椅子');
      assert.deepEqual(await json(`${M}.shown()`), { hidden: [], solo: [backId] }, '点说椅子的那条不换藏露');
      await openRow('坐面这一处');
      assert.deepEqual(await json(`${M}.shown()`), { hidden: [], solo: [] }, '点说坐面那一点的换成它当时的看法');
      await click([12, 60]);
      await press('回刚才的视角');
      await still();
      assert.deepEqual(await json(`${M}.shown()`), { hidden: [], solo: [backId] });
      await press('全露出来');
      await lookOnly('坐面');
      // 手机上镜头可能停在别处，另一颗落在屏幕外：摆回去再数。
      await framed();
      await sleep(400);
      assert.equal(await drawn(), 2, '只看坐面：两颗都画');
      await openList();
      assert.equal(await noted(), 0);
      await openRow('整把椅子');
      assert.deepEqual(await json(`${M}.shown()`), { hidden: [], solo: [seatId] });
      await shot('只看一片');
      await click([12, 60]);
      await sleep(300);
      // 助手指着「椅子」这个组上的一点：问那一点落在的那一片，和组露着没有是两回事。
      await press('全露出来');
      await lookOnly('靠背');
      const chairAt = (await tool('read', { file: '问.glb' })).parts.find((part) => part.at.endsWith('「椅子」')).at;
      const ghost = '.td-ghost[data-pointed]:not([hidden])';
      const pointAt = async (spot) => {
        await tool('point', { file: '问.glb', at: chairAt.replace('「', `[${spot}]「`), say: '这里' });
        await sleep(800);
        return json(`document.querySelectorAll(${JSON.stringify(ghost)}).length`);
      };
      assert.equal(await pointAt('-3.5,2.1,-0.7'), 0, '指在画着的靠背上：看得见');
      assert.equal(await pointAt('-3.5,1.15,0'), 1, '指在没画的坐面上：一颗淡点');
      await click(await json(`middle(document.querySelector(${JSON.stringify(ghost)}))`));
      await still();
      assert.deepEqual((await json(`${M}.shown()`)).solo.sort(), [backId, seatId].sort(), '点了把那一片露出来');
      // 一条说着两处、头一处换文件以后找不到了：点这条带人去看后面找得到的那一处。
      await put('两处.glb', room());
      await visit('两处.glb');
      await framed();
      await tap('箱子');
      await add('地板');
      await speak();
      await jot('箱子和地板');
      await click([12, 60]);
      const was = (await shown()).src;
      await put('两处.glb', room({ crate: false }));
      await until('换成了没有箱子的那一份', async () => (await shown()).src !== was);
      await sleep(500);
      const floor = await idOf('地板');
      await parts();
      await click(await until('有地板那一行的勾', () => json(`middle(find('.td-row[data-part=${JSON.stringify(floor)}] .td-tick'))`)));
      if (IOS) await shut();
      else await page.act({ type: 'move', x: 12, y: 200 });
      assert.deepEqual(await hidden(), [floor]);
      await listComments();
      await click(await until('列表里有那一条', () => json(`middle(find('*', true).filter((e) => e.children.length === 0 && e.textContent.includes('箱子和地板')).at(-1))`)), 600);
      await still();
      assert.deepEqual(await hidden(), [], '头一处找不到，照第二处看：地板露出来');
    },
  },
  {
    id: 'borrow', title: '看法分自己的和借来的：连点两条批注、关掉再开、进旧版本回来，「回刚才的视角」都回到自己那一份',
    async walk() {
      await put('借.glb', ROBOT);
      await visit('借.glb');
      await framed();
      const at = async (yaw, time) => {
        await run(`(${M}.stage.play(false), ${M}.stage.seek(${time}), ${M}.stage.lookFrom(${yaw}, 0.1), true)`);
        await still();
        await run(`(${M}.stage.fit(), true)`);
        await still();
      };
      const view = async () => ({ turn: await turn(), time: await run(`${M}.stage.time()`), hidden: (await json(`${M}.shown().hidden`)).sort() });
      const near = (a, b) => Math.abs(a - b) < 0.02;
      const same = (a, b) => near(a.turn.yaw, b.turn.yaw) && near(a.turn.pitch, b.turn.pitch) && near(a.turn.dist, b.turn.dist) && near(a.time, b.time) && JSON.stringify(a.hidden) === JSON.stringify(b.hidden);
      const is = async (want, why) => {
        await still();
        const got = await view();
        assert.ok(same(got, want), `${why}：${JSON.stringify({ got, want })}`);
      };
      const back = () => json(`Boolean(named('回刚才的视角'))`);
      // 手机上批注卡从底下出来盖着那一颗：先点空处收起
      const goBack = async () => {
        await click([12, 60]);
        await press('回刚才的视角');
      };
      // 两句话：一句从背面、停在 0.8 秒，一句从正面、停在 0.4 秒
      for (const [yaw, time, part, text] of [['Math.PI', 0.8, 'Head', '后脑勺'], [0, 0.4, 'Torso', '胸口']]) {
        await at(yaw, time);
        await still();
        await tap(part);
        await speak();
        await send(text);
        await until(`记下「${text}」`, async () => (await everywhere('借.glb', text)).length === 1);
        await click([12, 60]);
      }
      const ids = await json(`${M}.remarks.comments.store.getState().threads.map((each) => each.id)`);
      const show = async (n) => {
        await run(`(${M}.remarks.comments.show(${M}.remarks.comments.store.getState().threads.find((each) => each.id === ${JSON.stringify(ids[n])})), true)`);
        await sleep(300);
        await still();
      };
      // 自己的：从正面看、藏着一条胳膊、停在 0.2 秒
      await at(0, 0.2);
      await parts();
      await search('Arm');
      await click(await until('有胳膊那一行的勾', () => json(`middle(find('.td-tick'))`)));
      await search('');
      if (IOS) await shut();
      else await page.act({ type: 'move', x: 12, y: 200 });
      await still();
      const mine = await view();
      assert.equal(mine.hidden.length, 1, JSON.stringify(mine));
      assert.equal(await back(), false);
      await show(0);
      const first = await view();
      assert.ok(!same(first, mine) && first.hidden.length === 0 && near(first.time, 0.8), `点背面那条没换过去：${JSON.stringify(first)}`);
      await show(1);
      const second = await view();
      await goBack();
      await is(mine, '连点两条以后回去');
      assert.equal(await back(), false);
      // 关掉再开：眼前还是那一条的样子，回去的那颗还在
      await show(0);
      await show(1);
      await sleep(1500);
      await visit('借.glb');
      await until('回到那一条的样子', async () => same(await view(), second));
      assert.equal(await back(), true, '重开以后回去的那一颗没了');
      await goBack();
      await is(mine, '重开以后回去');
      // 进旧版本再回来：看着旧的时不出那一颗，回来还在
      const had = (await shown()).src;
      await put('借.glb', painted(ROBOT, [0.2, 0.4, 0.9]));
      await until('画面换了', async () => (await shown()).src !== had, 15_000);
      await sleep(500);
      await show(0);
      await run(`(${M}.versions.again(1), true)`);
      await until('看着第 1 版', async () => (await run(`${M}.versions.n()`)) === 1, 15_000);
      await sleep(600);
      assert.equal(await back(), false, '看旧版本时出了「回刚才的视角」');
      await run(`(${M}.versions.leave(), true)`);
      await sleep(600);
      assert.equal(await back(), true, '从旧版本回来那一颗没了');
      await goBack();
      await is(mine, '进过旧版本以后回去');

      // 没名字的动画段（第1段、第2段…）换了文件号就变：原来的 [甲, 乙, 丙] 换成 [丙, 甲, 乙]，乙从第 2 段到了第 3 段。
      const [before, after] = [unnamed([0, 1, 2]), unnamed([2, 0, 1])];
      const B = { clip: 1, time: 1.2, at: [0, 1.2, 0] };
      const moved = { ...B, clip: 2 };
      const start = { clip: 0, time: 0, at: [0, 0, 0] };
      const heard = () => json('window.__rig.said.filter((text) => /当时那段动画/.test(text))');
      /** 停在乙，再点开一句从背面、停在甲说的批注：看法是借来的。 */
      const borrowed = async (name) => {
        await put(name, before);
        await visit(name);
        await stopAt(0, 0.4, 'Math.PI');
        await tap('底座');
        await speak();
        await send('背面');
        await until('记下了', async () => (await everywhere(name, '背面')).length === 1);
        await click([12, 60]);
        await stopAt(1, 1.2, 0);
        assert.deepEqual(await playing(), B);
        await run(`(${M}.remarks.comments.show(${M}.remarks.comments.store.getState().threads[0]), true)`);
        await sleep(300);
        await still();
        assert.deepEqual([(await playing()).clip, await back()], [0, true], '点批注没借到它的看法');
        await click([12, 60]);
      };
      // 借着的时候页面开着换了文件：回来还是乙的 1.2 秒
      await borrowed('段.glb');
      await swapped('段.glb', after);
      await run('(window.__rig.said.length = 0, true)');
      await press('回刚才的视角');
      await still();
      await sleep(300);
      assert.deepEqual(await playing(), moved, '换过文件以后回刚才的视角，不是原来那一段那一刻');
      assert.deepEqual(await heard(), [], '那一段还在，却说找不到了');

      // 停在第2段关掉页面：原样打开还在那儿；换了文件再打开，不停到别的段上
      await put('停.glb', before);
      await visit('停.glb');
      await stopAt(1, 1.2, 0.9);
      await sleep(2500);
      await visit('停.glb');
      await until('原样打开还停在那一刻', async () => JSON.stringify(await playing()) === JSON.stringify(B));
      await swappedShut('停.glb', after);
      assert.ok(Math.abs((await turn()).yaw - 0.9) < 1e-3, '停在哪没记下，下一条考不出东西');
      assert.deepEqual(await playing(), start, '关着时换了文件，停到别的段上了');
      assert.deepEqual(await heard(), []);

      // 借着的时候关掉页面、换文件：打开以后又记了一次，再打开也不把旧号当成新文件的
      await borrowed('借段.glb');
      await swappedShut('借段.glb', after);
      await run(`(${M}.stage.lookFrom(0.5, 0.3), true)`);
      await still();
      await sleep(2500);
      await visit('借段.glb');
      await sleep(600);
      assert.equal(await back(), true, '借着的看法没了');
      await press('回刚才的视角');
      await still();
      await until('回到那一刻', async () => JSON.stringify(await playing()) === JSON.stringify(start)).catch(() => {});
      assert.deepEqual(await playing(), start, '放着的那一份认错了段');
      assert.equal((await heard()).length, 1, '那一段认不出，该说一声');

      // 看着旧版本时停在它的第2段关掉：再打开还是那一版的那一段
      await put('旧段.glb', before);
      await visit('旧段.glb');
      await swapped('旧段.glb', after);
      await run(`(${M}.versions.again(1), true)`);
      await until('看着第 1 版', async () => (await run(`${M}.versions.n()`)) === 1 && (await run(`${M}.old()?.model.src === ${M}.stage.world()?.model.src`)), 15_000);
      await sleep(600);
      await stopAt(1, 1.2, 0.9);
      assert.deepEqual(await playing(), B);
      await sleep(2500);
      await visit('旧段.glb');
      await until('回到第 1 版', async () => (await run(`${M}.versions.n()`)) === 1 && (await run(`${M}.old()?.model.src === ${M}.stage.world()?.model.src`)), 15_000);
      await sleep(600);
      assert.deepEqual(await playing(), B, '再打开看旧版本，停到别的段上了');
    },
  },
  {
    id: 'borrow-doors', title: '两扇一样的门、两段一样的动画，只凭门在哪儿分得出：借之前挪一扇、借着时挪另一扇，再换成重编号、段换了先后的，「回刚才的视角」还是那扇门的那一刻',
    async walk() {
      const two = builder(), leaf = two.mesh([two.shape([1, 2, 0.1], 12)]);
      const doors = [0, 5].map((x) => two.node({ name: '门', translation: [x, 0, 0], mesh: leaf }));
      two.roots(two.node({ name: '底座', translation: [2.5, -2, 0], mesh: cube(two, [2, 1, 2]) }), two.node({ name: '墙' }, doors));
      const swing = { input: two.accessor(new Float32Array([0, 1]), 5126, 'SCALAR', { min: [0], max: [1] }), output: two.accessor(new Float32Array([0, 0, 0, 1, 0, 1, 0, 0]), 5126, 'VEC4') };
      two.json.animations = doors.map((node) => ({ samplers: [swing], channels: [{ sampler: 0, target: { node, path: 'rotation' } }] }));
      const walls = two.finish(), original = glb(walls.json, walls.bin);
      const moment = () => json(`[${M}.stage.clip(), ${M}.stage.time()]`);
      const shift = async (n, by) => {
        await agentEdits('借门.glb', `parts/${doors[n]}`, { move: [by, 0, 0] });
        await until('门挪了', () => run(`Math.abs(${M}.stage.world().table.get('parts/${doors[n]}').box.center[0] - ${[0, 5][n] + by}) < 0.01`));
      };
      await put('借门.glb', original);
      await visit('借门.glb');
      await stopAt(0, 0.25, 'Math.PI');
      await tap('底座');
      await speak();
      await send('背面');
      await until('记下了', async () => (await everywhere('借门.glb', '背面')).length === 1);
      await click([12, 60]);
      await shift(0, -2);
      await stopAt(1, 0.5, 0);
      await run(`(${M}.remarks.comments.show(${M}.remarks.comments.store.getState().threads[0]), true)`);
      await sleep(300);
      await still();
      assert.deepEqual([await moment(), await json(`Boolean(named('回刚才的视角'))`)], [[0, 0.25], true], '点批注没借到它的看法');
      await click([12, 60]);
      await shift(1, 2);
      const written = await until('两扇门都写进了文件', async () => {
        const bytes = await readFile(at('借门.glb')), { nodes } = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString('utf8'));
        // 带动画的，挪的那一下写在它外面垫的那层上：一层层加上去。
        const x = (n) => (n < 0 ? 0 : (nodes[n].matrix?.[12] ?? nodes[n].translation?.[0] ?? 0) + x(nodes.findIndex((one) => one.children?.includes(n))));
        return doors.every((n, k) => Math.abs(x(n) - [-2, 7][k]) < 0.01) && bytes;
      });
      await swapped('借门.glb', changed(written, (json) => {
        const to = (n) => json.nodes.length - 1 - n;
        json.nodes.reverse();
        for (const node of json.nodes) if (node.children) node.children = node.children.map(to);
        json.scenes[0].nodes = json.scenes[0].nodes.map(to);
        for (const { channels } of json.animations) channels[0].target.node = to(channels[0].target.node);
        json.animations.reverse();
      }));
      await run('(window.__rig.said.length = 0, true)');
      await press('回刚才的视角');
      await still();
      await sleep(300);
      assert.deepEqual(await moment(), [0, 0.5], '门挪过、借着看法时换了文件，回来不是那扇门的那一段那一刻');
      assert.deepEqual(await json('window.__rig.said.filter((text) => /当时那段动画/.test(text))'), [], '那一段还在，却说找不到了');
    },
  },
  {
    id: 'carry', title: '换文件、关掉再开：藏着、只看着的认得到就继续藏着，认不准的露出来说一句；停在哪记着它，原件对不上就不还原',
    async walk() {
      const first = room();
      await put('跟.glb', first);
      await visit('跟.glb');
      await framed();
      const names = async (list) => json(`${M}.shown().${list}.map((id) => ${M}.now().part(id)?.label ?? id).sort()`);
      const seen = () => json(`[...visible().keys()].sort()`);
      const said = () => json('window.__rig.said.join("|")');
      /** 在清单里按名字找到那一行，点它的勾。 */
      const tick = async (name) => {
        await parts();
        await search(name);
        const row = await until(`清单里有「${name}」`, async () => (await rows()).find((each) => each.name.endsWith(name)));
        await click(await json(`middle(find('.td-row[data-part=${JSON.stringify(row.id)}] .td-tick'))`));
        await search('');
        if (IOS) await shut();
        else await page.act({ type: 'move', x: 12, y: 200 });
      };
      /** 换一份，等画面换上。 */
      const swap = async (bytes) => {
        const had = await run(`${M}.now().model.src`);
        await run('(window.__rig.said.length = 0, true)');
        await put('跟.glb', bytes);
        await until('画面换了', async () => (await run(`${M}.now().model.src`)) !== had, 15_000);
        await sleep(500);
      };
      await tick('箱子');
      await tick('靠背');
      assert.deepEqual(await names('hidden'), ['箱子', '靠背'].sort());
      // 重新编过号的同一份：藏着的还是那两件
      const old = await idOf('箱子');
      await swap(renumbered(first));
      assert.notEqual(await idOf('箱子'), old, '前提不成立：号没换');
      assert.deepEqual(await names('hidden'), ['箱子', '靠背'].sort());
      assert.ok(!(await seen()).includes('箱子') && (await seen()).includes('藏着的'), JSON.stringify(await seen()));
      assert.match(await said(), /模型在外面换过，已经换成新的/);
      assert.doesNotMatch(await said(), /认不准/);
      await shot('换过-藏着的跟过去');
      // 拿掉一件藏着的：认得到的继续藏着，那一件说一声
      await swap(without(renumbered(first), '靠背'));
      assert.deepEqual(await names('hidden'), ['箱子']);
      assert.match(await said(), /已经换成新的。藏着的有 1 件认不准，露出来了/);
      await shot('换过-认不准的露出来');
      // 这一句长，窄屏上要换行：量字本身，不只量框。
      const hint = await json(`(() => { const box = find('.cc-hint'), r = box.getBoundingClientRect(), words = document.createRange(); words.selectNodeContents(box.firstElementChild); const lines = [...words.getClientRects()]; return { box: [r.left, r.top, r.right, r.bottom], lines: lines.map((l) => [l.left, l.top, l.right, l.bottom]), screen: innerWidth }; })()`);
      const [left, top, right, bottom] = hint.box;
      assert.ok(left >= 0 && right <= hint.screen && hint.lines.every(([a, b, c, d]) => a >= left - 0.5 && c <= right + 0.5 && b >= top - 0.5 && d <= bottom + 0.5), `那句提示没放下：${JSON.stringify(hint)}`);
      // 只看着的：认得到就照旧只看着它
      await press('全露出来');
      await tap('箱子');
      await parts();
      await press('只看它');
      if (IOS) await shut();
      await swap(first);
      assert.deepEqual(await names('solo'), ['箱子']);
      assert.deepEqual(await seen(), ['箱子']);
      // 只看着的那件没了：全露着
      await swap(without(renumbered(first), '箱子'));
      assert.deepEqual(await json(`${M}.shown()`), { hidden: [], solo: [] });
      assert.match(await said(), /认不准，露出来了/);

      // 关掉再开：角度和藏着的都回来
      await swap(first);
      await framed();
      await tick('箱子');
      // 整个看着的时候角度不记：先放大一点。
      await run(`(${M}.stage.lookFrom(0.9, 0.3), true)`);
      await still();
      await run(`(${M}.stage.zoom(0.8), true)`);
      await still();
      await sleep(2500);
      await visit('跟.glb');
      await until('角度回来了', async () => Math.abs((await turn()).yaw - 0.9) < 1e-3);
      assert.deepEqual(await names('hidden'), ['箱子']);
      assert.ok(!(await seen()).includes('箱子'));
      // 关着的时候换了一份：藏着的不还原，角度照旧
      await leave();
      await put('跟.glb', renumbered(first));
      await visit('跟.glb');
      await until('角度照旧', async () => Math.abs((await turn()).yaw - 0.9) < 1e-3);
      assert.deepEqual(await json(`${M}.shown()`), { hidden: [], solo: [] });

      // 看着旧版本时文件换了：回到现在，藏着的、写了一半的批注都跟过去了
      await swap(first);
      await framed();
      await tick('箱子');
      await tap('藏着的');
      await speak();
      await type('灯太小');
      await click([12, 60]);
      await until('留话框收了', () => run(`!find('[data-cds="CommentComposer"]')`));
      const version = await until('有旧版本', async () => (await run(`(${M}.versions.again(1), true)`), run(`${M}.versions.n()`)));
      assert.equal(version, 1);
      await sleep(600);
      const had = await run(`${M}.now().model.src`);
      await put('跟.glb', renumbered(first));
      await until('现在那一份换了', async () => (await run(`${M}.now().model.src`)) !== had, 15_000);
      await sleep(600);
      await run('(window.__rig.said.length = 0, true)');
      await press('看现在的');
      await until('回到现在', async () => (await run(`${M}.versions.n()`)) === null);
      await sleep(400);
      assert.deepEqual(await names('hidden'), ['箱子']);
      assert.ok(!(await seen()).includes('箱子'), JSON.stringify(await seen()));
      await click(await until('有草稿标记', () => json(`middle(find('button[aria-label="批注草稿"]'))`)), 600);
      assert.match(await composer(), /灯太小/);
      await jot('了');
      const [place] = await until('记下了', async () => { const all = await everywhere('跟.glb', '灯太小了'); return all.length === 1 && all; });
      assert.deepEqual(place.hidden, [await idOf('箱子')], JSON.stringify(place));
      assert.equal(place.src, hex(await run(`${M}.now().model.src`)));
      // 点批注转过去以后换了文件：「回刚才的视角」换回的是跟过去的那几件
      await click([12, 60]);
      await press('全露出来');
      await framed();
      await tick('地板');
      await click(await until('有淡点', () => json(`middle(document.querySelector('.td-ghost:not([hidden])'))`)));
      await still();
      assert.deepEqual(await names('hidden'), ['箱子']);
      await click([12, 60]);
      await swap(first);
      await press('回刚才的视角');
      await still();
      assert.deepEqual(await names('hidden'), ['地板']);
    },
  },
  {
    id: 'random', title: '随便点、框、藏、说、换旧版本：描着的、清单亮着的、选中条写的、报给助手的总是同一批；点批注再回去是原样；文件一个字节不动',
    async walk() {
      const SEED = Number(process.env.THREE_D_SEE_SEED ?? 20270101);
      const ROUNDS = Number(process.env.THREE_D_SEE_ROUNDS ?? 40);
      let s = SEED >>> 0 || 1;
      const next = (n) => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s % n; };
      const one = (list) => list[next(list.length)];
      const NAMES = ['椅子', '坐面', '靠背', '箱子', '藏着的', '地板'];
      await put('随.glb', room());
      await visit('随.glb');
      const first = (await shown()).src;
      await put('随.glb', changed(room(), (json) => { json.nodes.find((node) => node.name === '靠背').translation = [-3.5, 2.6, -0.85]; }));
      await until('画面换了', async () => (await shown()).src !== first, 15_000);
      await framed();
      const bytes = await readFile(at('随.glb')), touched = (await stat(at('随.glb'))).mtimeMs;
      const did = [];
      const adding = () => json(`Boolean(named('完成'))`);
      const chosen = () => json(`${M}.chosen()`);
      const done = async () => { if (await adding()) await press('完成'); };
      const calm = async () => {
        await run(`(${M}.remarks.dismiss(), true)`);
        if (!IOS) await page.act({ type: 'move', x: 12, y: 200 });
        await still();
      };
      /** 清单里 `name` 那一行上的东西点一下。 */
      const inList = async (name, part, shift = false) => {
        if (IOS) await done();
        await parts();
        await search(name);
        const row = (await rows()).find((each) => each.name.endsWith(name));
        const spot = row && await json(`middle(find('.td-row[data-part=${JSON.stringify(row.id)}] ${part}'))`);
        if (spot) { await page.act({ type: 'click', x: spot[0], y: spot[1], shift }); await sleep(300); }
        await search('');
        if (IOS) await shut();
      };
      const has = (label) => json(`Boolean(named(${JSON.stringify(label)}))`);
      const seen = () => json(`[...visible().keys()]`);
      let said = 0, back = 0;
      const ACTS = {
        async tap() { const list = await seen(); if (list.length) { const label = one(list); await tap(label); return label; } },
        async add() {
          // 选着整个模型时只能单独说：iPhone 上进不了「多选」。
          if (IOS && (await chosen()).includes('model')) return;
          const list = await seen();
          if (list.length) { const label = one(list); await add(label); return label; }
        },
        async row() { const name = one(NAMES), shift = !IOS && next(2) === 1; await inList(name, '.td-name', shift); return `${name}${shift ? ' ⇧' : ''}`; },
        async tick() { const name = one(NAMES); await inList(name, '.td-tick'); return name; },
        async only() {
          if ((await chosen()).length !== 1) return;
          if (IOS) await done();
          await parts();
          const there = await has('只看它');
          if (there) await press('只看它');
          if (IOS) await shut();
          return there ? '' : undefined;
        },
        async all() { if (await has('全露出来')) { await press('全露出来'); return ''; } },
        async bigger() { if (await has('大一圈')) { await press('大一圈'); return ''; } },
        async smaller() { if (await has('小一圈')) { await press('小一圈'); return ''; } },
        async finish() { if (await adding()) { await press('完成'); return ''; } },
        async empty() { await click([12, 60]); return ''; },
        async box() {
          const name = one(NAMES);
          if (!(await seen()).some((label) => label.endsWith(name))) return;
          await box(await around([name]));
          return name;
        },
        async say() {
          const count = (await chosen()).length;
          if (count === 0 || count > 12 || !((await adding()) || (await has('说一句')))) return;
          await speak();
          await jot(`第 ${said += 1} 句`); // 交出去的那几排会挪位置，随便点的那一下可能点到「撤回」上
          return `第 ${said} 句`;
        },
        async old() {
          await run(`(${M}.versions.again(1), true)`);
          await until('看着第 1 版', () => run(`${M}.versions.n() === 1`), 15_000);
          await sleep(500);
          assert.deepEqual(await chosen(), []);
          assert.deepEqual(await json(`${M}.marked()`), []);
          const comparing = next(2) === 1;
          if (comparing) await press('和现在比');
          await press('看现在的');
          await until('回到现在', async () => (await run(`${M}.versions.n()`)) === null);
          return comparing ? '比了一下' : '';
        },
        /** 点一条批注，再「回刚才的视角」：角度、藏着的都回到点之前。 */
        async revisit() {
          const ids = await json(`${M}.remarks.comments.store.getState().threads.map((each) => each.id)`);
          if (ids.length === 0) return;
          await done();
          await calm();
          const id = one(ids);
          const [eye, look] = [await turn(), await json(`${M}.shown()`)];
          await run(`(${M}.remarks.comments.show(${M}.remarks.comments.store.getState().threads.find((each) => each.id === ${JSON.stringify(id)})), true)`);
          await sleep(300);
          await calm();
          const went = await has('回刚才的视角');
          if (went) {
            back += 1;
            await press('回刚才的视角');
            await still();
          }
          const now = await turn();
          const near = (a, b) => Math.abs(a - b) < 1e-6;
          assert.ok(near(now.yaw, eye.yaw) && near(now.pitch, eye.pitch) && near(now.dist, eye.dist) && now.target.every((v, n) => near(v, eye.target[n])), `${went ? '回去以后' : '没转走却'}角度变了：${JSON.stringify([eye, now])}`);
          assert.deepEqual(await json(`${M}.shown()`), look, went ? '回去以后藏着的没回来' : '没转走却改了藏着的');
          return went ? '转走又回来' : '看得见，没转';
        },
      };
      /** 四处说的是同一批。 */
      async function same() {
        await calm();
        const picked = await chosen();
        const parts_ = await json(`${M}.chosen().map((id) => { const part = ${M}.now().part(id); return { id, path: part.path, meshes: part.all.filter((mesh) => mesh.layers.mask !== 0).map((mesh) => mesh.uuid) }; })`);
        const drawn = [...new Set(parts_.flatMap((part) => part.meshes))].sort();
        assert.deepEqual(await json(`${M}.marked()`), drawn, '画面描的和选着的对不上');
        const multi = await adding();
        if (!(IOS && multi)) {
          await parts();
          const lit = (await rows()).filter((row) => row.on).map((row) => row.id).sort();
          assert.deepEqual(lit, picked.filter((id) => id !== 'model').sort(), '清单亮着的和选着的对不上');
          if (IOS) await shut();
        }
        const text = parts_.length === 1 ? parts_[0].path : `已选 ${parts_.length} 件`;
        if (!multi && picked.length > 0 && (IOS || drawn.length > 0)) {
          await until(`选中条写着「${text}」`, async () => (await json(IOS ? `find('.td-said')?.textContent ?? ''` : `find('.cc-still', true).map((e) => e.textContent.trim()).join('|')`)) === text, 3000);
        } else if (!multi) await until('没有选中条', async () => !(await has('说一句')), 3000);
        const want = parts_.filter((part) => part.id !== 'model').map((part) => part.path).sort();
        await until(`助手看到的是 ${want.join('、') || '没选着'}`, async () => {
          const { open: [view] } = await tool('focus', { file: '随.glb' });
          const told = (view?.selected?.places ?? []).map((place) => /「([^」]*)」[^「]*$/.exec(place.at ?? place.note)?.[1]).sort();
          // 整个模型的那一行地址不带部件，也就没有名字。
          const whole = picked.includes('model') && picked.length === 1;
          if (whole) return view.selected?.places.length === 1 && /^随\.glb@\d+$/.test(view.selected.places[0].at);
          return JSON.stringify(told) === JSON.stringify(want);
        });
      }
      const weights = { tap: 4, add: 3, row: 3, tick: 4, only: 1, all: 1, bigger: 2, smaller: 1, finish: 1, empty: 1, box: 2, say: 2, old: 1, revisit: 3 };
      const bag = Object.entries(weights).flatMap(([name, n]) => Array(n).fill(name));
      try {
        while (did.length < ROUNDS) {
          const name = one(bag);
          const more = await ACTS[name]();
          if (more === undefined) continue;
          did.push(`${name} ${more}`.trim());
          await same();
          assert.equal((await stat(at('随.glb'))).mtimeMs, touched, '文件的修改时间变了');
        }
        assert.ok(bytes.equals(await readFile(at('随.glb'))), '文件的字节变了');
      } catch (error) {
        error.message = `种子 ${SEED}，动过：${did.join('；')}\n${error.message}`;
        throw error;
      }
      const times = Object.entries(did.reduce((sum, each) => ({ ...sum, [each.split(' ')[0]]: (sum[each.split(' ')[0]] ?? 0) + 1 }), {})).map(([name, n]) => `${name}×${n}`).join(' ');
      return `种子 ${SEED}，${did.length} 下（${times}；说了 ${said} 句，转走又回来 ${back} 回）`;
    },
  },
  {
    id: 'clips', title: '换段、播和停',
    async walk() {
      await visit('机器人.glb');
      const names = await json(`${M}.now().model.clips.map((c) => c.name)`);
      await choose('Walking');
      await until('换到走路', async () => (await json(`${M}.now().model.clips[${M}.stage.clip()].name`)) === 'Walking');
      await press('播');
      await sleep(500);
      assert.ok(await run(`${M}.stage.playing() && ${M}.stage.time() > 0`));
      await press('停');
      const t = await run(`${M}.stage.time()`);
      await sleep(200);
      assert.equal(await run(`${M}.stage.time()`), t);
      // 段名那一颗：点开，再点收起。
      const listed = () => run(`Boolean(find('button[data-id="clip-0"]'))`);
      const narrow = !(await run(`Boolean(find('.td-clip'))`));
      const name = async () => {
        if (!narrow) return click(await json(`middle(find('.td-clip'))`));
        if (!(await json(`Boolean(named('Walking'))`))) await press('加东西');
        await press('Walking');
      };
      await name();
      await until('段名点开了', listed);
      await name();
      await sleep(300);
      assert.equal(await listed(), false, '菜单开着时再点段名，没收起');
      const b = builder();
      const node = b.node({ name: '跳变件', mesh: b.mesh([b.shape([1, 1, 1], 4)]) });
      b.roots(node);
      const input = b.accessor(new Float32Array([0, 1]), 5126, 'SCALAR', { min: [0], max: [1] });
      const output = b.accessor(new Float32Array([0, 0, 0, 10, 0, 0]), 5126, 'VEC3');
      const back = b.accessor(new Float32Array([0, 0, 0, -10, 0, 0]), 5126, 'VEC3');
      const { json: file, bin } = b.finish();
      const animation = (output) => ({ name: '跳变', samplers: [{ input, output, interpolation: 'STEP' }], channels: [{ sampler: 0, target: { node, path: 'translation' } }] });
      file.animations = [animation(output), animation(back)];
      await put('末帧.glb', glb(file, bin));
      await visit('末帧.glb');
      const xAt = (time) => run(`(() => { const s = ${M}.stage, w = s.world(); s.seek(${time}); s.hitAt([0, 0]); return w.root.getObjectByName('跳变件').position.x; })()`);
      assert.equal(await xAt(0.99), 0, 'STEP 末帧之前');
      assert.equal(await xAt(1), 10, 'STEP 末帧位置');
      const first = (await shown()).src;
      const moment = () => json(`[${M}.stage.clip(), ${M}.stage.time()]`);
      file.animations.reverse();
      await put('末帧.glb', glb(file, bin));
      await until('动画换过次序', async () => (await shown()).src !== first);
      assert.deepEqual(await moment(), [1, 1], '换文件后续到同一动作的末尾');
      await run(`(${M}.versions.again(1), true)`);
      await until('旧动画上屏', () => run(`${M}.old()?.model.src === ${JSON.stringify(first)}`));
      assert.deepEqual(await moment(), [0, 1], '翻到旧版后续到同一动作的末尾');
      // 停在末尾关掉再开，还在最后一帧：长短写不成两位小数的、整段不到 5 毫秒的。
      for (const long of [1.234, 0.004]) {
        const b = builder(), node = b.node({ name: '跳变件', mesh: b.mesh([b.shape([1, 1, 1], 4)]) });
        b.roots(node);
        const input = b.accessor(new Float32Array([0, long]), 5126, 'SCALAR', { min: [0], max: [long] }), output = b.accessor(new Float32Array([0, 0, 0, 10, 0, 0]), 5126, 'VEC3');
        b.json.animations = [{ name: '跳变', samplers: [{ input, output, interpolation: 'STEP' }], channels: [{ sampler: 0, target: { node, path: 'translation' } }] }];
        const { json: file, bin } = b.finish();
        await put(`短${long}.glb`, glb(file, bin));
        await visit(`短${long}.glb`);
        await run(`(${M}.stage.seek(${long}), true)`);
        await sleep(2500);
        await visit(`短${long}.glb`);
        const x = () => run(`(() => { const s = ${M}.stage; s.hitAt([0, 0]); return s.world().root.getObjectByName('跳变件').position.x; })()`);
        assert.equal(await x(), 10, `${long} 秒的段停在末尾，再打开不在最后一帧`);
      }
      // 两扇一样的门、两段没名字的动画：停在第二段上，门都挪过，脚本再重编号、段换先后存回；翻旧版本也照那一版穿着的样子认。
      const two = builder(), leaf = two.mesh([two.shape([1, 2, 0.1], 12)]);
      const doors = [0, 5].map((x) => two.node({ name: '门', translation: [x, 0, 0], mesh: leaf }));
      two.roots(two.node({ name: '墙' }, doors));
      const swing = { input: two.accessor(new Float32Array([0, 1]), 5126, 'SCALAR', { min: [0], max: [1] }), output: two.accessor(new Float32Array([0, 0, 0, 1, 0, 1, 0, 0]), 5126, 'VEC4') };
      two.json.animations = doors.map((node) => ({ samplers: [swing], channels: [{ sampler: 0, target: { node, path: 'rotation' } }] }));
      const made = two.finish(), original = glb(made.json, made.bin);
      await put('两扇门.glb', original);
      await visit('两扇门.glb');
      const opened = (await shown()).src;
      await run(`(${M}.stage.choose(1, 0.5), true)`);
      for (const [i, node] of doors.entries()) await agentEdits('两扇门.glb', `parts/${node}`, { move: [[-2, 2][i], 0, 0] });
      const written = await until('两扇门都挪了、写进了文件', async () => {
        const bytes = await readFile(at('两扇门.glb'));
        return !bytes.equals(original) && (await run(`['${doors[0]}', '${doors[1]}'].every((n) => Math.abs(${M}.stage.world().table.get('parts/' + n).box.center[0] - ${M}.stage.world().facts.get('parts/' + n).box.center[0]) > 1)`)) && bytes;
      });
      assert.deepEqual(await moment(), [1, 0.5], '挪动不换段');
      const edited = (await tool('versions', { file: '两扇门.glb' })).current;
      await put('两扇门.glb', changed(written, (json) => {
        const to = (n) => json.nodes.length - 1 - n;
        json.nodes.reverse();
        for (const node of json.nodes) if (node.children) node.children = node.children.map(to);
        json.scenes[0].nodes = json.scenes[0].nodes.map(to);
        for (const { channels } of json.animations) channels[0].target.node = to(channels[0].target.node);
        json.animations.reverse();
      }));
      await until('重编号的上屏', async () => (await shown()).src !== opened);
      assert.deepEqual(await moment(), [0, 0.5], '门挪过再换文件，停着的还是那扇门的那一段');
      await run(`(${M}.versions.again(${edited}), true)`);
      await until('挪过的那一版上屏', () => run(`${M}.old()?.model.src === ${JSON.stringify(opened)}`));
      assert.deepEqual(await moment(), [1, 0.5], '翻到挪过的那一版，停着的还是那一段');
      return `${names.length} 段`;
    },
  },
  {
    id: 'say', title: '停在走路 0.8 秒点一件说一句：账上记着哪件、哪一版、哪一刻；转到背面标记变淡、点了转回来',
    async walk() {
      await put('机器人.glb', ROBOT);
      await visit('机器人.glb');
      await choose('Walking');
      // 角度按文件记着：摆回刚打开的样子，不然点到哪一面随前几步转到哪而变，「背面」就不一定是背面。
      await run(`(${M}.stage.lookFrom(Math.PI / 6, Math.PI / 10), ${M}.stage.fit(), true)`);
      await still();
      await run(`(${M}.stage.seek(0.8), true)`);
      await sleep(400);
      await shot('走路0.8秒');
      await tap('Torso');
      await press('说一句');
      await until('开了留话框', () => run(`Boolean(find('[data-cds="CommentComposer"]'))`));
      await sleep(400);
      await shot('留话框');
      assert.match(await run('words()'), /Walking 0\.8 秒/);
      // 写到一半拖着转一下：卡片留着，话和那一刻都在。收起来以后留在草稿标记里，点它回来。
      await type('胳膊抬高');
      const [fx, fy] = [80, 160];
      if (FINGERS) {
        await page.act({ type: 'touch', how: 'touchStart', points: [[fx, fy]] });
        for (let k = 1; k <= 6; k += 1) await page.act({ type: 'touch', how: 'touchMove', points: [[fx + k * 12, fy]] });
        await page.act({ type: 'touch', how: 'touchEnd', points: [] });
      } else await page.act({ type: 'drag', x: fx, y: fy, toX: fx + 90, toY: fy + 20 });
      await still();
      assert.match(await composer(), /Walking 0\.8 秒.*胳膊抬高/);
      await click([12, 60]);
      await until('留话框收了', () => run(`!find('[data-cds="CommentComposer"]')`));
      await click(await until('有草稿标记', () => json(`middle(find('button[aria-label="批注草稿"]'))`)), 600);
      assert.match(await composer(), /Walking 0\.8 秒.*胳膊抬高/);
      await send('一点');
      const one = await until('记下了', async () => (await threads('机器人.glb')).find((each) => each.last?.text === '胳膊抬高一点'));
      const location = await stored('机器人.glb', await about('机器人.glb', '胳膊抬高一点'));
      const src = (await shown()).src;
      assert.equal(location.src, hex(src), '位置里没带照哪一份原件说的');
      assert.equal(location.clip, 'Walking');
      assert.equal(location.time, 0.8);
      assert.match(location.part, /^parts\/\d+$/);
      assert.equal(location.point.length, 3);
      assert.match(one.places?.[0]?.at ?? one.at, /^机器人\.glb@1#parts\/\d+\[.*\]\[Walking 0\.8s\]「Torso」$/);
      // 交上以后那一条开着：收掉它（开着的那一条转到背面也照样画标记）。
      await page.act({ type: 'key', key: 'Escape' });
      await until('批注卡收了', () => run(`!find('[data-cds-part="send"]') && !${M}.remarks.talking()`));
      await press('看全部').catch(() => {});
      await run(`(${M}.stage.lookFrom(Math.PI, 0.08), true)`);
      await still();
      await sleep(300);
      await shot('标记在背面');
      // 先守住这一步的前提：从背后看，那一点确实被挡着。不成立是点偏到了两面都看得见的地方，和「淡点没画出来」分开报。
      assert.equal(await run(`${M}.stage.sight(${JSON.stringify(location)}, 'harness')`), 'back', '前提不成立：这一点从背后也看得见');
      const returned = async (how) => {
        await still();
        const back = (await turn()).yaw - location.turn.yaw;
        assert.ok(Math.abs(Math.atan2(Math.sin(back), Math.cos(back))) < 1e-4, `点${how}没转回说话时的角度 ${back}`);
      };
      // 正交着的由那一排说着，不另画淡点：点它转回来。
      assert.equal(await json(`Boolean(find('.td-ghost:not([hidden])'))`), false);
      await click(await until('那一排还在', () => json(`middle(find('.ask-strip .ask-say'))`)), 600);
      await returned('那一排');
      // 那一排收了：标记在背面是一颗淡点，点它也转回来。
      await page.act({ type: 'key', key: 'Escape' });
      await sleep(300);
      await tool('threads', { file: '机器人.glb', thread: `${one.id}#1` });
      await tool('reply', { file: '机器人.glb', thread: `${one.id}#1`, result: 'done', text: '抬高了。' });
      await until('做完了', () => json(`Boolean(find('.ask-strip[data-state=done]'))`));
      await run(`(${M}.strips.touched(), ${M}.stage.lookFrom(Math.PI, 0.08), true)`);
      await still();
      await click(await until('背面那颗淡点', () => json(`middle(find('.td-ghost:not([hidden])'))`)));
      await returned('淡点');
      // 助手看这一条：照人说话时的角度和时刻画。图存下来和页面那两张对着看。
      const png = await seen({ file: '机器人.glb', only: one.id + ':1' });
      assert.equal(png.subarray(1, 4).toString(), 'PNG');
      await writeFile(join(SHOTS, '助手看这一条.png'), png);
      return one.places?.[0]?.at ?? one.at;
    },
  },
  {
    id: 'moment', title: '停着时说一句、去掉时刻再说一句；时间条上的小点点回那一刻、开那一条',
    async walk() {
      await put('时.glb', ROBOT);
      await visit('时.glb');
      await choose('Walking');
      const say = async (text, timeless) => {
        await run(`(${M}.stage.seek(0.8), true)`);
        await sleep(400);
        await tap('Torso');
        await press('说一句');
        await until('开了留话框', () => run(`Boolean(find('[data-cds="CommentComposer"]'))`));
        await sleep(300);
        if (timeless) {
          await click(await until('带着时刻那一颗', () => json(`middle(find('button[title="去掉，就是说整段"]'))`)));
          await until('去掉了', () => run(`!find('button[title="去掉，就是说整段"]')`));
          assert.equal(await focused(), 'TEXTAREA', '去掉时刻以后，打字还该进留话框');
        }
        await send(text);
        await until('记下了', () => about('时.glb', text));
        await page.act({ type: 'key', key: 'Escape' });
        await until('批注卡收了', () => run(`!find('[data-cds-part="send"]') && !${M}.remarks.talking()`));
        return stored('时.glb', await about('时.glb', text));
      };
      const timed = await say('胳膊高一点', false);
      assert.deepEqual([timed.clip, timed.time], ['Walking', 0.8]);
      const whole = await say('整段都直一点', true);
      assert.equal(whole.time, undefined, '去掉时刻以后还带着 ' + JSON.stringify(whole));
      await run(`(${M}.stage.seek(0.2), true)`);
      await sleep(500);
      const dot = await until('时间条上有小点', () => json(`middle(find('.td-dot'))`));
      await shot('时间条小点');
      await click(dot, 700);
      await still();
      assert.ok(Math.abs((await run(`${M}.stage.time()`)) - 0.8) < 1e-6, '没回到那一刻');
      assert.ok(await run(`Boolean(${M}.remarks.talking())`), '没开那一条');
      return '带时刻的记着 0.8 秒，去掉的不带；小点点回 0.8 秒';
    },
  },
  {
    id: 'point', title: '助手指一件：画面描线；助手回一句，页面看得见',
    async walk() {
      await put('机器人.glb', ROBOT);
      await visit('机器人.glb');
      const read = await tool('read', { file: '机器人.glb' });
      const head = read.parts.find((part) => part.at.endsWith('「Head」')).at;
      const pointed = await tool('point', { file: '机器人.glb', at: head, say: '是这一件吗' });
      assert.ok(pointed.shown !== false, JSON.stringify(pointed));
      await until('描上线了', async () => (await run(`${M}.focus().lit().length`)) > 0);
      await sleep(600);
      await shot('助手指着');
      return head;
    },
  },
  {
    id: 'agree', title: '挂在一件上的那一点，页面和后台算得一样：机器人停在 Walking 0.8 秒，胳膊、腿、头、手各几点，位置和挡没挡',
    async walk() {
      await put('两份.glb', ROBOT);
      await visit('两份.glb');
      // 手是带骨骼的网格，胳膊、腿、头是跟着节点走的整件：两样算法不同，都取。
      await choose('Walking');
      await run(`(${M}.stage.play(false), ${M}.stage.seek(0.8), true)`);
      await sleep(400);
      const views = [await turn()];
      views.push({ ...views[0], yaw: views[0].yaw + Math.PI });
      const look = async (view) => {
        await run(`(${M}.stage.put(${JSON.stringify(view)}), true)`);
        await sleep(400);
        await still();
      };
      const spots = [];
      for (const view of views) {
        await look(view);
        spots.push(...await json(`(() => { const m = ${M}, w = m.stage.world(), got = new Map(); for (let y = 52; y < innerHeight - 60; y += 5) for (let x = 10; x < innerWidth - 10; x += 5) { if (!document.elementFromPoint(x, y)?.closest('.td-stage')) continue; const h = m.stage.hitAt([x, y]); if (!h) continue; const part = w.partOf(h.object); if (!/Arm\\.|Leg\\.|Hand\\.|^Head/.test(part.label)) continue; (got.get(part.label) ?? got.set(part.label, []).get(part.label)).push([h, part]); } return [...got].flatMap(([name, all]) => [0.1, 0.35, 0.65, 0.9].map((k) => all[Math.floor(k * all.length)]).map(([h, part]) => ({ name, bones: h.object.isSkinnedMesh === true, spot: w.spot(part, h) }))); })()`));
      }
      for (const kind of [/Arm\./, /Leg\./, /^Head/, /Hand\./]) assert.ok(spots.some((one) => kind.test(one.name)), `没取到 ${kind}：${[...new Set(spots.map((one) => one.name))]}`);
      assert.ok(spots.some((one) => one.bones), '没取到带骨骼的点');

      const lib = (name) => import(pathToFileURL(join(PLUGIN, 'lib', 'three-d', name)).href);
      const [{ readGlb }, { tableOf, partOfNode }, scene, { spotAt, covered }, { clipIndex, extent }] = await Promise.all(['glb.mjs', 'parts.mjs', 'draw/scene.mjs', 'draw/spot.mjs', 'view.mjs'].map(lib));
      const read = readGlb(ROBOT), table = tableOf(read.json), loaded = await scene.load(ROBOT, read.json);
      const posed = scene.pose(loaded, 0.8, clipIndex(table.get('model').clips, 'Walking')), items = await scene.itemsOf(loaded, posed);
      const big = extent(items.map((one) => one.position)).radius;

      let far = 0, hidden = 0, asked = 0;
      const wrong = [];
      for (const [v, view] of views.entries()) {
        await look(view);
        const page = await json(`(() => { const m = ${M}, w = m.stage.world(); return { eye: m.stage.eye.camera.position.toArray(), spots: ${JSON.stringify(spots)}.map((one, n) => ({ at: w.at(one.spot).toArray(), sight: m.stage.sight(one.spot, 'agree-${v}-' + n) })) }; })()`);
        for (const [n, { name, bones, spot }] of spots.entries()) {
          const q = spotAt(items, posed, spot, (node) => (partOfNode(table, node) ?? 'model') === spot.part);
          const off = Math.hypot(...q.map((value, k) => value - page.spots[n].at[k])) / big;
          const back = await covered(items, page.eye, q, big) ? 'back' : 'front';
          far = Math.max(far, off);
          asked += 1;
          hidden += back === 'back';
          if (off > 1e-3 || back !== page.spots[n].sight) wrong.push({ view: v, name, bones, off, page: page.spots[n].sight, here: back });
        }
      }
      assert.deepEqual(wrong, [], `${wrong.length}/${asked} 次对不上`);
      assert.ok(hidden > 0 && hidden < asked, `挡住的 ${hidden}/${asked}，两种都要有`);
      return `${spots.length} 点（带骨骼 ${spots.filter((one) => one.bones).length}）× 正背两个角度 ${asked} 次，挡住 ${hidden} 次，位置最多差模型半径的 ${far.toExponential(1)}，挡没挡全一样`;
    },
  },
  {
    id: 'swap', title: '文件在外面换过：画面换新、角度不动、批注还在那一件上',
    async walk() {
      // 用自己的一份：别的步骤留过批注的话，点那一件可能点到它的标记上。
      await put('换.glb', ROBOT);
      await visit('换.glb');
      await tap('Torso');
      await press('说一句');
      await jot('这里换个颜色');
      await run(`(${M}.stage.lookFrom(0.9, 0.3), true)`);
      await still();
      const [before, camera, part] = [await shown(), await turn(), (await stored('换.glb', await about('换.glb', '这里换个颜色'))).part];
      await put('换.glb', painted(ROBOT, [0.1, 0.5, 0.9]));
      await until('画面换了', async () => (await shown()).src !== before.src, 15_000);
      await sleep(600);
      await shot('换过以后');
      const after = await stored('换.glb', await about('换.glb', '这里换个颜色'));
      assert.equal(after.part, part);
      assert.equal(after.src, hex((await shown()).src));
      assert.deepEqual((await turn()).yaw, camera.yaw);
      await until('标记还在', () => run(`Boolean(find('[data-comment-pin]'))`));
      assert.ok((await json('window.__rig.said')).some((text) => text.includes('模型在外面换过')));
      return `${hex(before.src)} → ${after.src}`;
    },
  },
  {
    id: 'unsure', title: '那一件先改名、再拿掉：说不准，卡片上叫最后认得的名字，和工具说的一样',
    async walk() {
      const box = (b, name, x, tall, tris) => b.node({ name, translation: [x, 0, 0], mesh: b.mesh([b.shape([1, tall, 1], tris)]) });
      const room = (list) => {
        const b = builder();
        b.roots(b.node({ name: 'room' }, list.map((one) => box(b, ...one))));
        return b.bytes();
      };
      const others = [['桌子', 3, 0.5, 6], ['灯', 6, 2, 8]];
      await put('名.glb', room([['椅子', 0, 1, 4], ...others]));
      await visit('名.glb');
      await tap('椅子');
      await press('说一句');
      await send('腿短一点');
      const id = () => about('名.glb', '腿短一点');
      const first = (await shown()).src;
      await put('名.glb', room([['凳子', 0, 1, 4], ...others]));
      await until('画面换了', async () => (await shown()).src !== first, 15_000);
      await until('账跟着叫凳子', async () => (await stored('名.glb', await id())).words === '凳子');
      const second = (await shown()).src;
      await put('名.glb', room(others));
      await until('画面又换了', async () => (await shown()).src !== second, 15_000);
      const [place] = (await tool('threads', { file: '名.glb', thread: await id() })).thread.places;
      assert.match(place.note, /说不准，可能是「凳子」/);
      await press('批注');
      await until('列表里叫凳子', async () => (await run('words()')).includes('说不准是哪件'));
      await shot('说不准');
      assert.match(await run('words()'), /凳子/);
      return place.note;
    },
  },
  {
    id: 'draft-clip', title: '正写着的一句停在重名的动画上，文件换掉了那一件和那一段：交上去不指到别的段',
    async walk() {
      const made = (parts, clips) => {
        const b = builder();
        const nodes = parts.map(([name, x, tall, tris]) => b.node({ name, translation: [x, 0, 0], mesh: b.mesh([b.shape([1, tall, 1], tris)]) }));
        b.roots(b.node({ name: 'room' }, nodes));
        const animations = clips.map((long) => {
          const time = b.accessor(new Float32Array([0, long]), 5126, 'SCALAR', { min: [0], max: [long] });
          const move = b.accessor(new Float32Array(6), 5126, 'VEC3');
          return { name: 'Walk', channels: [{ sampler: 0, target: { node: nodes[0], path: 'translation' } }], samplers: [{ input: time, output: move }] };
        });
        const file = b.finish();
        file.json.animations = animations;
        return glb(file.json, file.bin);
      };
      const others = [['桌子', 3, 0.5, 6], ['灯', 6, 2, 8]];
      await put('段.glb', made([['椅子', 0, 1, 4], ...others], [2, 3]));
      await visit('段.glb');
      await run(`(${M}.stage.choose(1), ${M}.stage.seek(1), true)`);
      await sleep(300);
      await tap('椅子');
      await press('说一句');
      await until('开了留话框', () => run(`Boolean(find('[data-cds="CommentComposer"]'))`));
      const first = (await shown()).src;
      await put('段.glb', made(others, [2]));
      await until('画面换了', async () => (await shown()).src !== first, 15_000);
      await sleep(600);
      await send('这一下太快');
      await until('记下了', () => about('段.glb', '这一下太快'));
      const location = await stored('段.glb', await about('段.glb', '这一下太快'));
      assert.deepEqual([location.part, location.clip], ['model', '']);
      return JSON.stringify(location);
    },
  },
  {
    id: 'draft-lost', title: '写了一半、说着两件的那句，文件换掉了一件：换完交得上去，只剩认得的那件；中间断过一版、看着旧版本时换的一样',
    async walk() {
      const next = () => without(room(), '椅子');
      const places = () => json(`[${M}.remarks.comments.store.getState().open, ...${M}.remarks.comments.store.getState().drafts].filter(Boolean).flatMap((one) => one.places.map((each) => JSON.parse(each.anchor).part))`);
      /** 框两件（框的不带点，Mac、手机一样），开卡片写一半。 */
      const begin = async (file) => {
        await put(file, room());
        await visit(file);
        await framed();
        await box(await around(['椅子', '箱子']));
        assert.equal((await json(`${M}.chosen()`)).length, 2, '没框上两件');
        await speak();
        await type('这两件太挤');
      };
      const swap = async (file, bytes) => {
        const had = (await shown()).src;
        await put(file, bytes);
        await until('画面换了', async () => (await shown()).src && (await shown()).src !== had, 15_000);
        await sleep(600);
      };
      /** 交上去，记下的是不是只有箱子那一处。 */
      const handed = async (file) => {
        await send('。');
        await until('记下了', () => about(file, '这两件太挤。'));
        const crate = await idOf('箱子');
        assert.deepEqual((await everywhere(file, '这两件太挤。')).map((one) => one.part), [crate], file);
      };
      const told = async () => assert.ok((await json('window.__rig.said')).some((text) => /没写完的话里有 1 件认不准，去掉了/.test(text)), JSON.stringify(await json('window.__rig.said')));

      await begin('少一件.glb');
      await swap('少一件.glb', next());
      await told();
      await shot('草稿少了一件');
      await handed('少一件.glb');

      await begin('断一版.glb');
      const had = (await shown()).src;
      blocked = true;
      try {
        await put('断一版.glb', next());
        await until('说打不开了', () => run(`Boolean(find('.td-blank'))`), 20_000);
      } finally {
        blocked = false;
      }
      await put('断一版.glb', changed(next(), (json) => { json.asset.generator = '另存了一次'; }));
      await until('又画出来了', async () => { const now = await shown(); return now.src && now.src !== had; }, 20_000);
      await sleep(600);
      await until('写了一半的那张卡片还在', () => run(`Boolean(find('[data-cds="CommentComposer"]'))`));
      await handed('断一版.glb');

      await begin('看旧的.glb');
      await swap('看旧的.glb', changed(room(), (json) => { json.asset.generator = '另存了一次'; }));
      await run(`(${M}.versions.again(1), true)`);
      await until('看着第 1 版', () => run(`Boolean(${M}.old())`), 15_000);
      await sleep(600);
      const first = (await shown()).src;
      await put('看旧的.glb', next());
      await until('现在的换了', async () => (await shown()).src !== first, 15_000);
      await sleep(600);
      assert.equal((await places()).length, 1, '看着旧版本时换的，草稿没去掉那一件');
      await press('看现在的');
      await until('回到现在', async () => (await run(`${M}.versions.n()`)) === null);
      await sleep(600);
      await told();
      await listed('箱子');
      await speak();
      assert.match(await composer(), /这两件太挤/, '写了一半的没接上');
      await handed('看旧的.glb');
      page.problems.splice(0, page.problems.length, ...page.problems.filter((one) => !/status of 4\d\d/.test(one)));
      return '三种走法交上去的都只剩箱子那一处';
    },
  },
  {
    id: 'draft-reopen', title: '写了一半关掉：原样再开接着写；文件换过再开，那句还交得上去',
    async walk() {
      const drafts = () => json(`${M}.remarks.comments.store.getState().drafts.map((one) => one.places.map((each) => JSON.parse(each.anchor).part))`);
      const kept = () => (held?.words ?? []).map((one) => one.text).join('');
      held = null;
      await put('重开.glb', room());
      await visit('重开.glb', { keeps: true });
      await framed();
      await box(await around(['椅子', '箱子']));
      assert.equal((await json(`${M}.chosen()`)).length, 2, '没框上两件');
      await speak();
      await type('这两件太挤');
      await until('存下了', () => kept().includes('这两件太挤'));

      await visit('重开.glb', { keeps: true });
      await sleep(600);
      assert.deepEqual((await drafts()).map((one) => one.length), [2], '原样再开，两处该都在');
      assert.deepEqual((await json('window.__rig.said')).filter((text) => /认不准|说不准/.test(text)), []);

      await leave();
      await put('重开.glb', without(room(), '椅子'));
      await visit('重开.glb', { keeps: true });
      await until('那句跟完了', async () => JSON.stringify(await drafts()) === '[["model"]]').catch(() => {});
      assert.deepEqual(await drafts(), [['model']], '换过文件再开，认不准的没改说整个模型');
      await until('说了一声', async () => (await json('window.__rig.said')).some((text) => /说不准是哪件了：先算说整个模型的/.test(text)));
      await click(await until('有草稿标记', () => json(`middle(find('button[aria-label="批注草稿"]'))`)), 600);
      assert.match(await composer(), /这两件太挤/, '写了一半的没接上');
      await shot('重开的草稿');
      await send('。');
      await until('记下了', () => about('重开.glb', '这两件太挤。'));
      assert.deepEqual((await everywhere('重开.glb', '这两件太挤。')).map((one) => one.part), ['model']);
      return '原样再开两处都在；换过再开改说整个模型，交上去了';
    },
  },
  {
    id: 'old', title: '翻旧版本看得到旧样子；看的时候不画标记、底边有「回到这一版」；清单跟着那一版、点不动',
    async walk() {
      await put('旧.glb', ROBOT);
      await visit('旧.glb');
      const first = (await shown()).src;
      await put('旧.glb', painted(ROBOT, [0.9, 0.2, 0.2]));
      await until('画面换了', async () => (await shown()).src !== first, 15_000);
      await run(`(${M}.versions.again(1), true)`);
      await until('看着第 1 版', async () => (await run(`${M}.old()?.model.src`)) === first, 15_000);
      await sleep(600);
      await shot('旧版本');
      const bar = await run(`find('.cc-bar')?.textContent ?? ''`);
      assert.match(bar, /看现在的/);
      assert.match(bar, /回到这一版/);
      await press('看现在的');
      await until('回到现在', async () => (await run(`${M}.versions.n()`)) === null);
      // 看旧版本时清单开着，列的是那一版的零件，勾灰着、点行不做事（和图片的图层一样）；回来照旧能用
      await put('旧二.glb', room());
      await visit('旧二.glb');
      const had = (await shown()).src;
      await put('旧二.glb', without(room(), '地板'));
      await until('画面换了', async () => (await shown()).src !== had, 15_000);
      await framed();
      await parts();
      const ticks = () => json(`find('.td-tick', true).map((e) => e.disabled)`);
      const named = async (name) => { await search(name); return (await rows()).filter((row) => row.name.endsWith(name)).map((row) => row.id); };
      assert.deepEqual(await named('地板'), []);
      await search('');
      await run(`(${M}.versions.again(1), true)`);
      await until('看着第 1 版', async () => (await run(`${M}.old()?.model.src`)) === had, 15_000);
      await sleep(600);
      await parts();
      const [floor] = await named('地板');
      assert.ok(floor, '清单列的不是那一版的零件');
      assert.deepEqual(await ticks(), [true], '看着旧版本时勾还能点');
      await click(await rowMiddle(floor));
      assert.deepEqual(await json(`${M}.chosen()`), []);
      await click(await json(`middle(find('.td-tick'))`));
      assert.deepEqual(await json(`${M}.shown()`), { hidden: [], solo: [] });
      await search('');
      await shot('旧版本的清单');
      if (IOS) await shut();
      await press('看现在的');
      await until('回到现在', async () => (await run(`${M}.versions.n()`)) === null);
      await parts();
      assert.deepEqual(await named('地板'), []);
      await search('');
      assert.ok((await ticks()).every((off) => !off), '回来以后勾还灰着');
      return '第 1 版看得到，能回来；清单跟着那一版、点不动';
    },
  },
  {
    id: 'old-swap', title: '旧版本还没出来时文件换了，再看现在的：画的是新的这一份；看着旧版本时现在的换成打不开的：旧的还画着',
    async walk() {
      await put('旧三.glb', room());
      await visit('旧三.glb');
      const first = (await shown()).src;
      const swap = async (bytes) => {
        const had = (await shown()).src;
        await put('旧三.glb', bytes);
        await until('现在的换了', async () => { const now = (await shown()).src; return now && now !== had; }, 15_000);
        await sleep(600);
      };
      await swap(without(room(), '地板'));
      await framed();
      const chair = await idOf('椅子');
      await parts();
      await click(await until('有椅子那一行的勾', () => json(`middle(find('.td-row[data-part=${JSON.stringify(chair)}] .td-tick'))`)));
      if (IOS) await shut();
      const hidden = () => json(`${M}.shown().hidden`);
      assert.deepEqual(await hidden(), [chair]);
      /** 画面上的是不是记着的那一份。 */
      const drawn = (which) => json(`${M}.stage.world() !== null && ${M}.stage.world() === ${M}.${which}()`);
      const viewing = () => json(`${M}.versions.n()`);
      // 第一版的原件按住不给，旧版本就一直在取。
      await run(`(() => { const real = window.fetch.bind(window); const gate = new Promise((done) => (window.__release = done)); window.fetch = async (...given) => { if (String(given[0]?.url ?? given[0]).includes(${JSON.stringify(first)})) await gate; return real(...given); }; return true; })()`);
      await run(`(${M}.versions.again(1), true)`);
      await until('点了第 1 版', async () => (await viewing()) === 1);
      await sleep(300);
      assert.equal(await run(`Boolean(${M}.old())`), false, '原件没按住');
      assert.deepEqual(await hidden(), [chair], '旧原件还没到时仍照现在的藏法');
      await swap(without(without(room(), '地板'), '箱子'));
      const { current } = await tool('versions', { file: '旧三.glb' });
      await until('焦点报正在画的新版', async () => {
        const { open: [one] } = await tool('focus', { file: '旧三.glb' });
        return one && one.version === current && !one.old;
      });
      await press('看现在的');
      await until('回到现在', async () => (await viewing()) === null);
      await run('(window.__release(), true)');
      await sleep(800);
      assert.ok(await drawn('now'), '画面停在了收掉的那一份上');
      assert.equal(await run(`Boolean(${M}.old())`), false);
      await shot('旧版本没到就回来');
      // 看着旧版本时现在的打不开。
      await run(`(${M}.versions.again(1), true)`);
      await until('看着第 1 版', () => run(`Boolean(${M}.old())`), 15_000);
      await sleep(600);
      assert.ok(await drawn('old'));
      blocked = true;
      try {
        await put('旧三.glb', room());
        await put('旧三.glb', without(room(), '藏着的'));
        await until('现在的打不开了', () => run(`!${M}.now()`), 20_000);
        await sleep(600);
        assert.ok(await drawn('old'), '旧的跟着没了');
        assert.equal(await run(`Boolean(find('.td-blank'))`), false, '旧版本上写着现在那一份的话');
        await shot('旧版本在、现在的打不开');
        await press('看现在的');
        await until('回到现在', async () => (await viewing()) === null);
        await until('说打不开', () => run(`Boolean(find('.td-blank'))`));
        assert.equal(await json(`${M}.stage.world() === null`), true);
      } finally {
        blocked = false;
      }
      await swap(room());
      assert.ok(await drawn('now'));
      page.problems.splice(0, page.problems.length, ...page.problems.filter((one) => !/status of 404/.test(one)));
      return '两处都画对了';
    },
  },
  {
    id: 'compare', title: '和现在比：旧画面上只描改了的那几件；现在多出来的说几件；只换颜色的也描得出；一件都说不出来的写明；回来藏着的还在',
    async walk() {
      const node = (json, name) => json.nodes.find((one) => one.name === name);
      const versions = {
        moved: changed(room(), (json) => { node(json, '靠背').translation = [-3.5, 2.6, -0.85]; }),
        grown: changed(room(), (json) => {
          for (const [name, x] of [['灯', -1], ['花', 4]]) {
            json.nodes.push({ name, translation: [x, 3, 1], mesh: node(json, '坐面').mesh });
            node(json, 'room').children.push(json.nodes.length - 1);
          }
        }),
        red: changed(room(), (json) => {
          json.materials = [{ pbrMetallicRoughness: { baseColorFactor: [0.9, 0.1, 0.1, 1] } }];
          json.meshes[node(json, '箱子').mesh].primitives[0].material = 0;
        }),
        same: changed(room(), (json) => { json.asset.generator = '另存了一次'; }),
      };
      await put('比.glb', room());
      await visit('比.glb');
      await framed();
      const first = (await shown()).src;
      // 藏着地板进去，回来还藏着
      await parts();
      await search('地板');
      await click(await until('有地板那一行的勾', () => json(`middle(find('.td-tick'))`)));
      await search('');
      if (IOS) await shut();
      else await page.act({ type: 'move', x: 12, y: 200 });
      const floor = await json(`${M}.shown().hidden`);
      assert.equal(floor.length, 1);
      const bar = () => run(`find('.cc-bar')?.textContent ?? ''`);
      /** 旧版里叫 `name` 的那一件的几片。 */
      const oldMeshes = (name) => json(`(() => { const w = ${M}.old(); let found = null; for (const leaf of w.leaves) for (let at = leaf; at; at = at.up) if (at.label === ${JSON.stringify(name)}) found = at; return found.all.map((mesh) => mesh.uuid).sort(); })()`);
      /** 现在换成 `bytes`，看第 1 版、开「和现在比」，回答描着的几片和底边那一条。 */
      const compare = async (bytes, shot_) => {
        const had = (await shown()).src;
        await put('比.glb', bytes);
        await until('画面换了', async () => (await shown()).src !== had, 15_000);
        await sleep(500);
        await run(`(${M}.versions.again(1), true)`);
        await until('看着第 1 版', async () => (await run(`${M}.old()?.model.src`)) === first && (await run(`${M}.versions.n()`)) === 1, 15_000);
        await sleep(600);
        assert.deepEqual(await json(`${M}.marked()`), [], '还没开「和现在比」就描了');
        await press('和现在比');
        await sleep(500);
        const got = { marked: await json(`${M}.marked()`), bar: await bar() };
        if (shot_) await shot(shot_);
        return got;
      };
      const back = async () => {
        await press('看现在的');
        await until('回到现在', async () => (await run(`${M}.versions.n()`)) === null);
        await sleep(400);
      };
      let got = await compare(versions.moved, '和现在比-挪了靠背');
      assert.deepEqual(got.marked, await oldMeshes('靠背'), '只该描靠背');
      assert.doesNotMatch(got.bar, /多出|说不出/);
      assert.match(got.bar, /回到这一版/);
      await back();
      assert.deepEqual(await json(`${M}.shown().hidden`), floor, '回来藏着的没了');
      assert.ok(!(await json(`[...visible().keys()]`)).includes('地板'));
      got = await compare(versions.grown, '和现在比-多出两件');
      assert.match(got.bar, /现在多出 2 件/);
      assert.deepEqual(got.marked, []);
      await back();
      got = await compare(versions.red);
      assert.deepEqual(got.marked, await oldMeshes('箱子'), '只换了颜色的没描出来');
      await back();
      got = await compare(versions.same, '和现在比-说不出');
      // 退回现在的那颗要整颗在屏里；320 宽带着那一小句放不下，滑过去以后整颗露得出来（和图片那一屏一样，375 起不用滑）。
      const [left, right, screen] = await json(`(() => { const one = named('看现在的'); if (innerWidth < 375) one.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const box = one.getBoundingClientRect(); return [box.left, box.right, innerWidth]; })()`);
      assert.ok(left >= 0 && right <= screen, `「看现在的」没整颗在屏里：${left}～${right}，屏宽 ${screen}`);
      assert.match(got.bar, /说不出改了哪几件/);
      assert.deepEqual(got.marked, []);
      await back();
    },
  },
  {
    id: 'hand-one', title: '「这一件」：颜色、粗糙、金属、大小、位置、转动都是眼前的数；选两件时不一样的写「不一样」',
    async walk() {
      await dine('餐厅一.glb');
      await listed('座面');
      await onePage();
      const id = await json(`${M}.chosen()[0]`);
      assert.equal(await field('位置高'), '42', '高写的是底边离地多高');
      assert.deepEqual([await field('转动左右'), await json(`Boolean(find('[role=slider][aria-label=粗糙]'))`)], ['0', true]);
      await shot('这一件');
      // 读不成一个数的不改，框里回到原来的；全角的照读。
      const still = acts();
      const afresh = async (text) => {
        await run('(document.activeElement?.blur(), true)'); // 回车以后还停在格子里，再点就接着写了
        await fill('位置高', text);
      };
      for (const text of ['1.2.3', '12abc']) {
        await afresh(text);
        assert.deepEqual([await field('位置高'), acts()], ['42', still], `打了 ${text}`);
      }
      await afresh('５０。５');
      await until('全角的照读，交了一笔', async () => acts() === still + 1 && (await field('位置高')) === '50.5');
      await agentEdits('餐厅一.glb', id, { move: [0, 0.1, 0], rotate: [0, 30, 0] });
      await until('助手改了，数跟着变', async () => (await field('位置高')) === '52' && (await field('转动左右')) === '30');
      if (IOS) await shut();
      await add('椅子 2 › 座面');
      if (IOS) await press('完成');
      await onePage();
      await until('两件高不一样', async () => (await field('位置高')) === '');
      assert.equal(await json(`find('input[aria-label^=位置高]').placeholder`), '不一样');
      assert.deepEqual([await field('转动仰俯'), await field('转动左右')], ['0', '']);
      await shot('这一件-两件');
      if (IOS) await shut();
      return '座面底边高 42，助手挪完 52；两件不一样的没写成 0';
    },
  },
  {
    id: 'hand-move', title: '挪：拖箭头时一笔都不交，松手一笔；拖空白仍是转着看；点另一件手柄跟过去；完成',
    async walk() {
      await dine('餐厅二.glb');
      await framed();
      await tap('椅子 1 › 座面');
      const id = await json(`${M}.chosen()[0]`);
      await press('挪');
      await sleep(300);
      const [was, before] = [await middleOf(id), acts()];
      const [x, y] = await gripAt(1);
      let read = '';
      await haul([x, y], [x, y - 40], async () => {
        read = await readout();
        assert.equal(acts(), before, '拖着就交了');
        assert.ok((await middleOf(id))[1] > was[1] + 0.05, '画面没跟着走');
        assert.equal(Number(await field('位置高')), IOS ? 0 : Math.round((await boxOf(id)).min[1] * 1000) / 10, '右边的数没跟着变');
        await shot('挪座面');
      });
      assert.match(read, /^往上 [\d.]+ 厘米$/);
      await until('松手交了一笔', async () => acts() === before + 1);
      const now = await middleOf(id);
      assert.ok(Math.abs(now[0] - was[0]) < 1e-4 && Math.abs(now[2] - was[2]) < 1e-4, '只往上');
      const node = Number(id.slice(6));
      await until('写进了文件', async () => Math.abs((await onDisk('餐厅二.glb')).nodes[node].translation[1] - 0.46 - (now[1] - was[1])) < 1e-4);
      // 拖空白是转着看。
      const eye = await turn();
      await haul([width / 2, 120], [width / 2 + 70, 130]);
      assert.ok(Math.abs((await turn()).yaw - eye.yaw) > 0.1);
      assert.equal(acts(), before + 1);
      // 点另一件：手柄跟过去，不用再按。
      await framed();
      await tap('椅子 2 › 座面');
      assert.equal(await json(`${M}.moving().mode()`), 'move');
      const other = await json(`${M}.chosen()[0]`);
      assert.notEqual(other, id);
      const [ox, oy] = await gripAt(1);
      await haul([ox, oy], [ox, oy - 24]);
      await until('又交了一笔', async () => acts() === before + 2);
      await press('完成');
      assert.equal(await json(`${M}.moving().mode()`), null);
      assert.equal(await json(`document.querySelectorAll('.td-grips *').length`), 0);
      await shot('挪完');
      return `${read}；文件里对得上`;
    },
  },
  {
    id: 'hand-turn', title: '转到 90 度吸住，大小；上一层转过 90 度时拖向右的箭头还是往右走，填「左右」也是',
    async walk() {
      await dine('餐厅三.glb');
      await framed();
      const chair = await idOf('椅子 1');
      await agentEdits('餐厅三.glb', chair, { rotate: [0, 90, 0] });
      await until('椅子转了', async () => (await run(`${M}.stage.world().table.get(${JSON.stringify(chair)}) && ${M}.desk.edited()`)));
      await tap('椅子 1 › 座面');
      const id = await json(`${M}.chosen()[0]`);
      await press('挪');
      const was = await middleOf(id);
      const [x, y] = await gripAt(0);
      const center = await json(`${M}.stage.onScreen(${M}.stage.world().points(${M}.stage.world().part(${JSON.stringify(id)}), true).reduce((a, b) => a.add(b)).multiplyScalar(1 / ${M}.stage.world().points(${M}.stage.world().part(${JSON.stringify(id)}), true).length))`);
      const way = [x - center[0], y - center[1]].map((v) => v / Math.hypot(x - center[0], y - center[1]));
      await haul([x, y], [x + way[0] * 40, y + way[1] * 40]);
      const now = await middleOf(id);
      assert.ok(now[0] > was[0] + 0.03 && Math.abs(now[1] - was[1]) < 1e-3 && Math.abs(now[2] - was[2]) < 1e-3, JSON.stringify([was, now]));
      await press('完成');
      await onePage();
      const shown = Number(await field('位置左右'));
      await fill('位置左右', shown + 10);
      await until('填了就往右走十厘米', async () => Math.abs((await middleOf(id))[0] - now[0] - 0.1) < 2e-3);
      if (IOS) await shut();
      // 转：拖圈，到整档吸一下。
      if (!IOS) {
        await press('挪');
        await press('转');
      } else {
        await press('挪');
        await press('转');
      }
      await sleep(200);
      assert.equal(await json(`${M}.moving().grips.spots().length`), IOS ? 1 : 3);
      const ring = await json(`(() => { const s = ${M}.moving().grips.spots().find((one) => one.axis === 1); return s.at; })()`);
      let read = '';
      const middle = await json(`${M}.stage.onScreen(${M}.stage.world().points(${M}.stage.world().part(${JSON.stringify(id)}), true).reduce((a, b) => a.add(b)).multiplyScalar(1 / ${M}.stage.world().points(${M}.stage.world().part(${JSON.stringify(id)}), true).length))`);
      await haul(ring, [2 * middle[0] - ring[0], ring[1] + 4], async () => { read = await readout(); await shot('转'); });
      assert.match(read, /^−?\d+°$/);
      // 拖到 90 度附近（落点是整数像素，总差一两度）：吸在整档上。
      const near90 = await json(`(() => { const s = ${M}.stage, grips = ${M}.moving().grips, V = s.eye.camera.position.constructor, id = ${JSON.stringify(id)}; const from = grips.spots().find((one) => one.axis === 1).at; const ps = s.world().points(s.world().part(id), true); const lo = [0, 1, 2].map((k) => Math.min(...ps.map((v) => v.toArray()[k]))), hi = [0, 1, 2].map((k) => Math.max(...ps.map((v) => v.toArray()[k]))); const c = new V(...lo.map((v, k) => (v + hi[k]) / 2)); const r = s.eye.ray(...from).ray; const on = r.origin.clone().addScaledVector(r.direction, (c.y - r.origin.y) / r.direction.y).sub(c); const a = Math.atan2(on.x, on.z); const long = Math.hypot(on.x, on.z); const to = [90, -90].map((d) => a + d * Math.PI / 180).map((v) => s.onScreen(new V(c.x + Math.sin(v) * long, c.y, c.z + Math.cos(v) * long))); return { from, to: to.find((p) => p[1] > s.onScreen(c)[1]) ?? to[0] }; })()`);
      let notch = '';
      // 手指最后那一下移动常晚到一帧：读数等到位了再看。
      await haul(near90.from, near90.to, async () => { notch = await until('读数到整档', async () => { const now = await readout(); return /^−?90°$/.test(now) && now; }, 4000).catch(readout); });
      assert.match(notch, /^−?90°$/, `没吸在整档上：${notch}`);
      await press('大小');
      const grip = await gripAt(0);
      const [a, b] = [await boxOf(id), acts()];
      await haul(grip, [grip[0] + 20, grip[1] - 20], async () => { read += ` ${await readout()}`; await shot('大小'); });
      const c = await boxOf(id);
      assert.ok(c.max[1] - c.min[1] > (a.max[1] - a.min[1]) * 1.1, '没变大');
      await until('交了', async () => acts() === b + 1);
      await press('完成');
      return read;
    },
  },
  {
    id: 'hand-clip', title: '停在动画中间：手柄在看得见的那一件身上，往右拖、转、填数都照眼前的；和不动的一起选，手柄在正中间；拖时间条「位置」跟着变',
    async walk() {
      const b = builder();
      const [car, tree] = [b.node({ name: '车', mesh: cube(b, [0.5, 0.3, 0.3]), translation: [0, 0.15, 0] }), b.node({ name: '树', mesh: cube(b, [0.2, 0.8, 0.2]), translation: [0, 0.4, -1] })];
      b.roots(b.node({ name: '路' }, [car, tree]));
      b.json.animations = [{ name: '开', channels: [{ sampler: 0, target: { node: car, path: 'translation' } }], samplers: [{ input: b.accessor(new Float32Array([0, 2]), 5126, 'SCALAR', { min: [0], max: [2] }), output: b.accessor(new Float32Array([0, 0.15, 0, 2, 0.15, 0]), 5126, 'VEC3') }] }];
      await put('开车.glb', b.bytes());
      await visit('开车.glb');
      if (await json(`Boolean(named('知道了'))`)) await press('知道了');
      await run(`(${M}.stage.play(false), ${M}.stage.seek(1), true)`);
      await framed();
      const ids = [`parts/${car}`, `parts/${tree}`];
      const onScreen = (p) => json(`${M}.stage.onScreen(new (${M}.stage.eye.camera.position.constructor)(${p.join()}))`);
      const close = (a, c, far, why) => assert.ok(a.every((v, k) => Math.abs(v - c[k]) < far), `${why}：${a}，该在 ${c}`);
      await listed('车');
      const was = await middleOf(ids[0]);
      close(was, [1, 0.15, 0], 1e-3, '画面没停在第 1 秒');
      await onePage();
      await until('「位置」是眼前的', async () => (await field('位置左右')) === '100');
      await run(`(${M}.stage.seek(0.5), true)`);
      await until('拖到半秒，「位置」跟着变', async () => (await field('位置左右')) === '50');
      await run(`(${M}.stage.seek(1), true)`);
      await until('拖回来', async () => (await field('位置左右')) === '100');
      if (IOS) await shut();
      await press('挪');
      await sleep(300);
      // 朝上的箭头竖在中心的正上方：横着对得上，就是在那一件身上。
      const above = async (p, why) => close([(await gripAt(1))[0]], [(await onScreen(p))[0]], 2, why);
      await above(was, '手柄不在看得见的那一件身上');
      await shot('手柄在车上');
      const [tip, from] = [await gripAt(0), await onScreen(was)];
      const long = Math.hypot(tip[0] - from[0], tip[1] - from[1]);
      await haul(tip, tip.map((v, k) => v + ((v - from[k]) / long) * 40));
      const moved = await middleOf(ids[0]);
      assert.ok(moved[0] > was[0] + 0.03, `没往右走：${moved}`);
      close(moved.slice(1), was.slice(1), 1e-3, '往右拖却走歪了');
      await press('转');
      await sleep(200);
      const ring = await gripAt(1), middle = await onScreen(moved), before = acts();
      await haul(ring, [2 * middle[0] - ring[0], ring[1] + 4]);
      await until('转的交了一笔', async () => acts() === before + 1);
      close(await middleOf(ids[0]), moved, 2e-3, '转了一下，看得见的那一件跑了');
      await press('完成');
      await onePage();
      await fill('位置左右', 150);
      await until('填 150 就在 1.5 米', async () => Math.abs((await middleOf(ids[0]))[0] - 1.5) < 1e-3);
      if (IOS) await shut();
      await framed();
      await add('树');
      await press('挪');
      await until('进了挪', async () => (await json(`${M}.moving().mode()`)) === 'move');
      assert.deepEqual((await json(`${M}.chosen()`)).sort(), [...ids].sort());
      await sleep(300);
      const [a, c] = [await middleOf(ids[0]), await middleOf(ids[1])];
      await above(a.map((v, k) => (v + c[k]) / 2), '两件一起的手柄不在正中间');
      await shot('两件一起');
      await press('完成');
      return `车从 ${was[0].toFixed(2)} 拖到 ${moved[0].toFixed(2)}`;
    },
  },
  {
    id: 'hand-stuck', title: '挪不了的：带骨骼的描线撑大、说一句，整个一起挪',
    async walk() {
      await put('机器人.glb', ROBOT);
      await visit('机器人.glb');
      await framed();
      const label = await json(`[...visible().keys()].find((name) => { const w = ${M}.now(), p = w.leaves.find((one) => one.path === name); return w.facts.get(p.id).carrier !== undefined; }) ?? null`);
      const loose = await json(`[...${M}.now().table].filter(([, one]) => one.carrier !== undefined).length`);
      assert.ok(label, `没有点得到的带骨骼的件（一共 ${loose} 件）`);
      await tap(label);
      const was = await json(`${M}.chosen()[0]`);
      await press('挪');
      const to = await until('描线撑大了', async () => { const now = await json(`${M}.chosen()[0]`); return now !== was && now; });
      const said = await until('说了为什么', async () => (IOS ? [await run(`document.querySelector('.td-said')?.textContent ?? ''`)] : await undone()).find((one) => /它连着骨骼，只能.*一起挪/.test(one)));
      if (IOS) {
        // 那句话、撤销那一排、底下那一条、时间条谁也不压谁。
        const tops = await json(`['.td-said', '.cc-undo', '.cc-bar'].map((q) => { const r = document.querySelector(q + ':not([hidden])').getBoundingClientRect(); return [r.top, r.bottom]; })`);
        assert.ok(tops[0][1] <= tops[1][0] && tops[1][1] <= tops[2][0], `压着了 ${JSON.stringify(tops)}`);
        assert.equal(await json(`Boolean(find('.td-time'))`), false, '时间条压着底下那一条');
      }
      await shot('连着骨骼');
      const before = acts();
      const [x, y] = await gripAt(1);
      await haul([x, y], [x, y - 30]);
      await until('整个一起挪了', async () => acts() === before + 1);
      await press('完成');
      await put('机器人.glb', ROBOT);
      await sleep(500);
      return `${label} → ${to}：${said}`;
    },
  },
  {
    id: 'hand-dye', title: '换色：共用的料只改这一件；有花纹的能关掉花纹；拨着不交，松手一笔',
    async walk() {
      await dine('餐厅四.glb');
      await framed();
      await tap('椅子 1 › 靠背');
      const id = await json(`${M}.chosen()[0]`);
      const colorOf = (part) => json(`'#' + ${M}.stage.world().part(${JSON.stringify(part)}).own[0].material.color.getHexString()`);
      const wood = await colorOf(id);
      const before = acts();
      await press('颜色');
      await press('蓝');
      await until('换成蓝的', async () => (await colorOf(id)) === '#2f62b5');
      await until('交了一笔', async () => acts() === before + 1);
      await page.act({ type: 'key', key: 'Escape' });
      const [other] = await json(`${M}.now().leaves.filter((one) => one.path === '椅子 2 › 靠背').map((one) => one.id)`);
      assert.equal(await colorOf(other), wood, '另一把跟着变了');
      await shot('换成蓝的');
      await until('文件里另抄了一份木料', async () => (await onDisk('餐厅四.glb')).materials.filter((one) => one.name === '木料').length === 2);
      // 拨着粗糙：只画，松手一笔。
      if (!(await json(`${M}.chosen().length`))) await tap('椅子 1 › 靠背');
      await onePage();
      const words = await run('words()');
      assert.match(words, /另外 \d+ 件也是这种材质，改这一件不影响它们/);
      await run(`(find('[role=slider][aria-label=粗糙]').scrollIntoView({ block: 'center' }), true)`);
      await sleep(150);
      const thumb = await json(`middle(find('[role=slider][aria-label=粗糙]'))`);
      await haul(thumb, [thumb[0] - 50, thumb[1]], async () => assert.equal(acts(), before + 1, '拨着就交了'));
      await until('松手一笔', async () => acts() === before + 2);
      if (IOS) await shut();
      await listed('地毯');
      await onePage();
      const rug = await json(`${M}.chosen()[0]`);
      const plain = () => json(`${M}.stage.world().part(${JSON.stringify(rug)}).own[0].material.vertexColors`);
      assert.equal(await plain(), true);
      await run(`(find('.cds-tune-control', true).find((e) => e.textContent.includes('花纹'))?.scrollIntoView({ block: 'center' }), true)`);
      await sleep(150);
      await click(await until('有花纹开关', () => json(`middle(find('[role=switch][aria-label=花纹], input[aria-label=花纹]') ?? find('.cds-tune-control', true).find((e) => e.textContent.includes('花纹'))?.querySelector('button, input, [role=switch]'))`)));
      await until('花纹关了', async () => (await plain()) === false);
      await shot('花纹关了');
      // 再开回来。
      await sleep(400);
      await click(await json(`middle(find('[role=switch][aria-label=花纹], input[aria-label=花纹]') ?? find('.cds-tune-control', true).find((e) => e.textContent.includes('花纹'))?.querySelector('button, input, [role=switch]'))`));
      await until('花纹开回来了', async () => (await plain()) === true);
      if (IOS) await shut();
      return `木料 ${wood}，靠背 #2f62b5`;
    },
  },
  {
    id: 'hand-ground', title: '「高」填 0 就落在地上：斜着的那一件也是，重新打开写出的文件量出来一样',
    async walk() {
      await dine('餐厅七.glb');
      await framed();
      await tap('椅子 1 › 靠背');
      const id = await json(`${M}.chosen()[0]`);
      await agentEdits('餐厅七.glb', id, { rotate: [30, 0, 20] });
      await onePage();
      const before = acts();
      await until('数是斜着以后的底边', async () => Number(await field('位置高')) === Math.round((await boxOf(id)).min[1] * 1000) / 10);
      const side = [await field('位置左右'), await field('位置前后')];
      await fill('位置高', 0);
      await until('交了一笔', async () => acts() === before + 1);
      await until('落在地上', async () => Math.abs((await boxOf(id)).min[1]) < 2e-4);
      assert.deepEqual([await field('位置高'), await field('位置左右'), await field('位置前后')], ['0', ...side]);
      await shot('填高零');
      await sleep(800);
      await visit('餐厅七.glb');
      await until('重新打开还在地上', async () => Math.abs((await boxOf(id)).min[1]) < 2e-4);
      return `底边 ${((await boxOf(id)).min[1] * 100).toFixed(4)} 厘米`;
    },
  },
  {
    id: 'hand-keys', title: 'iPhone 在「这一件」里打数：键盘上来，正打着的那一格整个在键盘上面；− ＋ 照改；键盘下去回到原处', skip: !IOS,
    async walk() {
      await dine('餐厅九.glb');
      await framed();
      await tap('椅子 1 › 座面');
      await onePage();
      /** 假装键盘上来、下去：只改看得见的高。 */
      const KEYS = 336; // iPhone 竖着的中文键盘连候选那一排
      const keyboard = (on) => run(`(() => { if (${on}) { Object.defineProperty(visualViewport, 'height', { configurable: true, get: () => innerHeight - ${KEYS} }); } else delete visualViewport.height; visualViewport.dispatchEvent(new Event('resize')); return null; })()`);
      const height = await json('innerHeight');
      for (const label of ['位置高', '转动左右']) {
        await run(`(find('input[aria-label^=${JSON.stringify(label)}]').scrollIntoView({ block: 'center' }), true)`);
        await sleep(200);
        const rest = await json(`middle(find('input[aria-label^=${JSON.stringify(label)}]'))`);
        await click(rest, 150);
        await keyboard(true);
        await sleep(400);
        const box = await json(`(() => { let e = document.activeElement; while (e.shadowRoot?.activeElement) e = e.shadowRoot.activeElement; const r = e.getBoundingClientRect(); return [r.top, r.bottom, e.getAttribute('aria-label')]; })()`);
        assert.ok(box[2]?.startsWith(label), `光标在「${box[2]}」`);
        assert.ok(box[0] >= 0 && box[1] <= height - KEYS, `键盘盖住了「${label}」那一格：它在 ${Math.round(box[0])}～${Math.round(box[1])}，键盘从 ${height - KEYS} 起`);
        await shot(`键盘上来-${label}`);
        // 没被那一块里别的东西盖住，那一块的头也还在屏幕里。
        const [bare, head] = await json(`(() => { let e = document.activeElement; while (e.shadowRoot?.activeElement) e = e.shadowRoot.activeElement; const r = e.getBoundingClientRect(); const at = (root) => root.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); let hit = at(document); while (hit?.shadowRoot) { const inner = at(hit.shadowRoot); if (!inner || inner === hit) break; hit = inner; } return [hit === e, document.querySelector('.ca-chrome .cc-block').getBoundingClientRect().top]; })()`);
        assert.ok(bare, `「${label}」那一格被别的盖着`);
        assert.ok(head >= 0, `那一块的头出了屏幕：${Math.round(head)}`);
        const before = acts();
        await page.act({ type: 'text', text: '50' });
        await page.act({ type: 'key', key: 'Enter' });
        await until('交了一笔', async () => acts() === before + 1);
        await run('(() => { let e = document.activeElement; while (e?.shadowRoot?.activeElement) e = e.shadowRoot.activeElement; e?.blur(); return true; })()');
        await keyboard(false);
        await sleep(400);
      }
      // 不起键盘的那一路：按 ＋ 加一档，是一笔。
      await run(`(find('button[aria-label^=位置高][aria-label$=加一点]').scrollIntoView({ block: 'center' }), true)`);
      await sleep(200);
      const [was, before] = [Number(await field('位置高')), acts()];
      await click(await json(`middle(find('button[aria-label^=位置高][aria-label$=加一点]'))`), 150);
      await until('加了一档', async () => acts() === before + 1 && Number(await field('位置高')) > was);
    },
  },
  {
    id: 'hand-shared', title: '一份摆多处的只能一起挪；动画带着的整段一起挪；「大小」拨到一百二十上下是一笔',
    async walk() {
      const b = builder();
      const box = () => b.mesh([b.shape([0.4, 0.4, 0.4], 12)]);
      const copies = { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: b.accessor(new Float32Array([-0.8, 0, 0, 0, 0, 0, 0.8, 0, 0]), 5126, 'VEC3') } } };
      const beads = b.node({ name: '珠子', mesh: box(), extensions: copies });
      const ball = b.node({ name: '球', mesh: box(), translation: [0, 0.9, 0] });
      b.roots(b.node({ name: '架子' }, [beads, ball]));
      b.json.extensionsUsed = ['EXT_mesh_gpu_instancing'];
      b.json.animations = [{ channels: [{ sampler: 0, target: { node: ball, path: 'translation' } }], samplers: [{ input: b.accessor(new Float32Array([0, 1]), 5126, 'SCALAR', { min: [0], max: [1] }), output: b.accessor(new Float32Array([0, 0.9, 0, 0, 1.4, 0]), 5126, 'VEC3') }] }];
      await put('架子.glb', b.bytes());
      await visit('架子.glb');
      await framed();
      const heard = async () => (IOS ? [await run(`document.querySelector('.td-said')?.textContent ?? ''`)] : await undone());
      const out = [];
      for (const [name, id, words] of [['珠子', `parts/${beads}`, /这 3 处是一份，只能一起挪/], ['球', `parts/${ball}`, /整段动画都跟着挪/]]) {
        await listed(name);
        await until(`选着${name}`, async () => (await json(`${M}.chosen()[0]`)) === id);
        await press('挪');
        await until('说了一句', async () => (await heard()).some((one) => words.test(one)));
        await sleep(300);
        const [was, before] = [await boxOf(id), acts()];
        const [x, y] = await gripAt(0);
        await haul([x, y], [x + 30, y]);
        await until('交了一笔', async () => acts() === before + 1);
        const now = await boxOf(id);
        const moved = [now.min[0] - was.min[0], now.max[0] - was.max[0]];
        assert.ok(Math.abs(moved[0]) > 0.02 && Math.abs(moved[0] - moved[1]) < 1e-3, `没有整个一起走：${JSON.stringify(moved)}`);
        await shot(`一起挪-${name}`);
        await press('完成');
        out.push(`${name} 挪了 ${(moved[0] * 100).toFixed(1)} 厘米`);
      }
      // 大小：拨那一根。
      await listed('珠子');
      await onePage();
      await run(`(find('[role=slider][aria-label=大小]').scrollIntoView({ block: 'center' }), true)`);
      await sleep(150);
      const thumb = await json(`middle(find('[role=slider][aria-label=大小]'))`);
      const [was, before] = [await boxOf(`parts/${beads}`), acts()];
      await haul(thumb, [thumb[0] + (IOS ? 24 : 16), thumb[1]]);
      await until('松手一笔', async () => acts() === before + 1);
      const now = await boxOf(`parts/${beads}`);
      const grown = (now.max[1] - now.min[1]) / (was.max[1] - was.min[1]);
      assert.ok(grown > 1.05 && grown < 1.6, `大了 ${grown}`);
      await shot('大小拨大');
      if (IOS) await shut();
      out.push(`大小 ${Math.round(grown * 100)} %`);
      return out.join('；');
    },
  },
  {
    id: 'hand-many', title: '几件一起：「多选」那一条上有「挪」「颜色」；一起换色一步、撤一次全回去；写着另外几件也用这种料',
    async walk() {
      await dine('餐厅八.glb');
      await framed();
      const [one, two] = ['椅子 1 › 靠背', '椅子 2 › 靠背'];
      await tap(one);
      await many();
      /** 底下那一条上的几颗不用滑就都看得到（最右的「完成」也是）。 */
      const fits = async () => { await sleep(300); const [need, has] = await json(`[document.querySelector('.ca-chrome .cc-bar').scrollWidth, document.querySelector('.ca-chrome .cc-bar').clientWidth]`); assert.ok(need <= has, `「多选」那一条放不下：要 ${need}，只有 ${has}`); };
      await fits();
      await add(two);
      await fits();
      const ids = await json(`${M}.chosen()`);
      assert.equal(ids.length, 2);
      const colors = () => json(`${JSON.stringify(ids)}.map((id) => ${M}.stage.world().part(id).own[0].material.color.getHexString())`);
      const wood = await colors();
      const before = acts();
      await press('颜色');
      await sleep(300);
      await shot('多选换色-开着');
      const [low, top] = await json(`[document.querySelector('.ca-chrome .cc-swatches').getBoundingClientRect().bottom, document.querySelector('.ca-chrome .cc-bar').getBoundingClientRect().top]`);
      assert.ok(low <= top, `色块盖住了底下那一条：色块到 ${low}，那一条从 ${top} 起`);
      await press('蓝');
      await until('两件都换了', async () => (await colors()).every((c) => c === '2f62b5'));
      await until('交了一笔', async () => acts() === before + 1);
      await page.act({ type: 'key', key: 'Escape' });
      await sleep(300);
      await shot('多选换色');
      await many();
      await press('挪');
      await until('进了挪', async () => (await json(`${M}.moving().mode()`)) === 'move');
      assert.deepEqual(await json(`${M}.chosen()`), ids, '选着的丢了');
      await sleep(300);
      const were = [await middleOf(ids[0]), await middleOf(ids[1])];
      const [x, y] = await gripAt(1);
      await haul([x, y], [x, y - 40]);
      await until('又交了一笔', async () => acts() === before + 2);
      const now = [await middleOf(ids[0]), await middleOf(ids[1])];
      for (const k of [0, 1]) assert.ok(now[k][1] > were[k][1] + 0.05 && Math.abs(now[k][1] - were[k][1] - (now[0][1] - were[0][1])) < 1e-4, '没一起走');
      await press('撤销');
      await until('挪的撤一次全回去', async () => Math.abs((await middleOf(ids[0]))[1] - were[0][1]) < 1e-4 && Math.abs((await middleOf(ids[1]))[1] - were[1][1]) < 1e-4);
      await press('完成');
      await press('撤销').catch(() => {});
      await until('颜色撤一次全回去', async () => JSON.stringify(await colors()) === JSON.stringify(wood));
      if (!(await json(`${M}.chosen().length`))) {
        await tap(one);
        await add(two);
        if (IOS) await press('完成');
      }
      await onePage();
      const said = (await run('words()')).split('|').find((word) => word.includes('也是这种材质'));
      assert.equal(said, '另外 4 件也是这种材质，改这几件不影响它们');
      await shot('几件-另外');
      if (IOS) await shut();
      return said;
    },
  },
  {
    id: 'hand-back', title: '撤销、重做说退了什么；按住「看原来的」是原件的样子、一笔不交；没得退说视角在哪换',
    async walk() {
      await dine('餐厅五.glb');
      await framed();
      const key = (shift) => (IOS ? press(shift ? '重做' : '撤销') : page.act({ type: 'key', key: 'z', meta: true }).then(() => sleep(300)));
      await page.act({ type: 'key', key: 'z', meta: true });
      await until('没得退时说一句', async () => (await undone()).includes('撤销只管改动；换着看，点「视角」'));
      await tap('椅子 1 › 座面');
      const id = await json(`${M}.chosen()[0]`);
      const was = await middleOf(id);
      await press('挪');
      const [x, y] = await gripAt(1);
      await haul([x, y], [x, y - 40]);
      const now = await middleOf(id);
      assert.ok(now[1] > was[1] + 0.05);
      if (!IOS) {
        const before = acts();
        // 手里又拖着还没松，按了撤销：只放下这一下，先前那一步还在。
        const [hx, hy] = await gripAt(1);
        await haul([hx, hy], [hx, hy - 30], async () => {
          assert.ok((await middleOf(id))[1] > now[1] + 0.03, '没拖起来');
          await key(false);
          assert.deepEqual([(await middleOf(id)).map((v) => v.toFixed(4)), acts()], [now.map((v) => v.toFixed(4)), before]);
        });
        assert.deepEqual([(await middleOf(id)).map((v) => v.toFixed(4)), acts()], [now.map((v) => v.toFixed(4)), before], '松手又算了一笔');
        const [bx, by] = await json(`middle(find('[data-id=before]'))`);
        const eye = await turn();
        await page.act({ type: 'move', x: bx, y: by });
        await page.act({ type: 'down', x: bx, y: by });
        await sleep(250);
        assert.deepEqual((await middleOf(id)).map((v) => v.toFixed(4)), was.map((v) => v.toFixed(4)), '按住不是原件的样子');
        await shot('看原来的');
        await page.act({ type: 'up', x: bx, y: by });
        await sleep(250);
        assert.deepEqual([(await middleOf(id)).map((v) => v.toFixed(4)), acts(), await turn()], [now.map((v) => v.toFixed(4)), before, eye]);
      }
      await key(false);
      const said = await until('说退了什么', async () => (await undone()).find((one) => /^撤销了：座面往上 [\d.]+ 厘米$/.test(one)));
      assert.ok(Math.abs((await middleOf(id))[1] - was[1]) < 1e-4);
      await press('重做');
      await until('重做回来了', async () => Math.abs((await middleOf(id))[1] - now[1]) < 1e-4);
      // 助手换了颜色，人撤自己的，颜色还在。
      await agentEdits('餐厅五.glb', id, { paint: { 0: { color: '#3355aa' } } });
      await until('看得到助手换的色', () => json(`${M}.stage.world().part(${JSON.stringify(id)}).own[0].material.color.getHexString() === '3355aa'`));
      await press('撤销');
      await until('挪的退了', async () => Math.abs((await middleOf(id))[1] - was[1]) < 1e-4);
      assert.equal(await json(`${M}.stage.world().part(${JSON.stringify(id)}).own[0].material.color.getHexString()`), '3355aa');
      await press('完成');
      return said;
    },
  },
  {
    id: 'hand-table', title: '交的时候：断网画面留着、接上再送一次；拖着时文件换了这一步不做、说清楚；关掉再开改动还在',
    async walk() {
      await dine('餐厅六.glb');
      await framed();
      await tap('椅子 1 › 座面');
      const id = await json(`${M}.chosen()[0]`);
      const was = await middleOf(id);
      await press('挪');
      const pullUp = async (midway) => { const [x, y] = await gripAt(1); await haul([x, y], [x, y - 30], midway); };
      // 断网：画面留着，底边说还没存上，接上了照原来的再送。
      down = true;
      for (const res of live) res.destroy();
      await pullUp();
      const now = await middleOf(id);
      assert.ok(now[1] > was[1] + 0.05, '断着网画面没留着');
      const said = await until('说还没存上', async () => (await run('words()')).match(/[^|]*(没存上|连不上|断开)[^|]*/)?.[0], 15_000);
      await shot('断网');
      down = false;
      await until('接上了写进文件', async () => Math.abs((await onDisk('餐厅六.glb')).nodes[Number(id.slice(6))].translation[1] - 0.46 - (now[1] - was[1])) < 1e-4, 20_000);
      assert.ok(Math.abs((await middleOf(id))[1] - now[1]) < 1e-4);
      // 关掉再开：改动还在，还撤得了。
      await press('完成');
      await visit('餐厅六.glb');
      assert.ok(Math.abs((await middleOf(id))[1] - now[1]) < 1e-4, '再打开改动没了');
      // 断着网挪一下、关掉页面，接上了再开：留底照原来的送上，只做一次。
      await framed();
      await tap('椅子 2 › 座面');
      const other = await json(`${M}.chosen()[0]`);
      const low = await middleOf(other);
      await press('挪');
      down = true;
      for (const res of live) res.destroy();
      await pullUp();
      const high = await middleOf(other);
      assert.ok(high[1] > low[1] + 0.05);
      await sleep(400);
      await page.close();
      page = null;
      assert.ok(Math.abs((await onDisk('餐厅六.glb')).nodes[Number(other.slice(6))].translation[1] - 0.46) < 1e-6, '断着网就写进去了');
      down = false;
      await visit('餐厅六.glb', { keeps: true });
      await until('留底送上了', async () => Math.abs((await onDisk('餐厅六.glb')).nodes[Number(other.slice(6))].translation[1] - 0.46 - (high[1] - low[1])) < 1e-4, 20_000);
      assert.ok(Math.abs((await middleOf(other))[1] - high[1]) < 1e-4, '画面上没有');
      // 拖着的时候外面换了文件：这一步不做，画面换成新的。
      await framed();
      await tap('椅子 1 › 座面');
      await press('挪');
      const before = acts();
      const fresh = painted(dining(), [0.2, 0.5, 0.3]);
      await pullUp(async () => {
        await put('餐厅六.glb', fresh);
        await until('换成新的了', async () => (await run(`${M}.stage.world().part(${JSON.stringify(id)})?.own[0].material.color.getHexString() === ${M}.stage.world().top.all.at(-1).material.color.getHexString()`)), 15_000);
      });
      await until('说这一步没做', async () => (await undone()).includes('模型在外面换过，这一步没做'));
      assert.equal(acts(), before, '换了文件还交了');
      assert.ok(Math.abs((await middleOf(await idOf('椅子 1').then(() => json(`[...${M}.now().leaves].find((one) => one.path === '椅子 1 › 座面').id`))))[1] - 0.46) < 1e-4);
      assert.ok((await readFile(at('餐厅六.glb'))).equals(fresh), '外面换进来的那份被改了');
      return said;
    },
  },
  {
    id: 'hand-swapped', title: '人挪过以后外面换文件（改别处、重编号、只另存）再撤销：退的是那一件、数对；认不准的说清、文件一个字节不动',
    async walk() {
      const seatAt = () => json(`[...${M}.now().leaves].find((one) => one.path === '椅子 1 › 座面')?.id ?? null`);
      const height = async () => (await middleOf(await seatAt()))[1];
      /** 打开一份新的，把座面往上挪，记进文件以后换上 `swap(文件)`。→ 挪之前的高度。 */
      const round = async (file, swap) => {
        await dine(file);
        await framed();
        const opened = await readFile(at(file));
        await tap('椅子 1 › 座面');
        const low = await height();
        await press('挪');
        const [x, y] = await gripAt(1);
        await haul([x, y], [x, y - 40]);
        await until('挪写进了文件', async () => !(await readFile(at(file))).equals(opened), 20_000);
        await press('完成');
        await sleep(800);
        assert.ok((await height()) > low + 0.05, '没挪上去');
        const had = await run(`${M}.now().model.src`);
        const next = swap(await readFile(at(file)));
        await put(file, next);
        await until('画面换了', async () => (await run(`${M}.now().model.src`)) !== had, 15_000);
        await sleep(1200);
        await run('(window.__rig.said.length = 0, true)');
        return { low, next };
      };
      const heard = [];
      /** 认不准：说清是哪一件，文件一个字节、画面一处都不动。 */
      const kept = async (way, file, next) => {
        const seats = () => json(`[...${M}.now().leaves].filter((one) => one.label === '座面').map((one) => one.id)`);
        const before = await Promise.all((await seats()).map(middleOf));
        await undoStep();
        const said = await until(`${way}：认不准要说清`, async () => (await undone()).find((one) => /^撤不了：(「椅子 1 › 座面」)?[^「]*$/.test(one)));
        await sleep(1500);
        assert.ok((await readFile(at(file))).equals(next), `${way}：认不准还动了文件`);
        assert.deepEqual(await Promise.all((await seats()).map(middleOf)), before, `${way}：认不准还动了画面`);
        heard.push(`${way}：${said}`);
        await shot(`换文件撤销-${way}`);
      };
      const ways = [
        ['改别处', (bytes) => changed(bytes, (json) => { json.nodes.find((node) => node.name === '地毯').translation = [0, 0, 0.4]; })],
        ['只另存', (bytes) => changed(bytes, (json) => { json.asset.generator = '另存了一份'; })],
      ];
      for (const [n, [way, swap]] of ways.entries()) {
        const file = `餐厅换${n + 1}.glb`;
        const { low, next } = await round(file, swap);
        await undoStep();
        const said = await until(`${way}：说退了什么`, async () => (await undone()).find((one) => /^撤销了：座面往上 [\d.]+ 厘米$/.test(one)));
        await until(`${way}：座面回去了`, async () => Math.abs((await height()) - low) < 1e-4, 15_000);
        await until(`${way}：写进了文件`, async () => !(await readFile(at(file))).equals(next), 20_000);
        heard.push(`${way}：${said}`);
        await shot(`换文件撤销-${way}`);
      }
      // 节点号全换了的，认到的只算推的；挪过的那一件没了的，另一把椅子那块一模一样，不能退到它头上。
      for (const [n, [way, swap]] of [['重编号', renumbered], ['拿掉', (bytes) => without(bytes, '座面')]].entries()) {
        const file = `餐厅换${n + 3}.glb`;
        const { next } = await round(file, swap);
        await kept(way, file, next);
      }
      return heard.join('；');
    },
  },
  {
    id: 'tune-try', title: '调整面板：拨旋钮、点一档都只在画面上，文件不动；采纳是一步，画面不变，撤得回',
    async walk() {
      const file = '餐厅调一.glb';
      await dine(file);
      const { table, bowl } = await tuned(file);
      const [was, plain, saved] = [await middleOf(table), await dyeOf(bowl), await readFile(at(file))];
      const grip = () => json(`(() => { const node = find('[data-tune-panel] .cds-tune-slider'), { x, y, width, height } = node.getBoundingClientRect(), thumb = node.querySelector('.cds-tune-slider-thumb').getBoundingClientRect(); return [x, y + height / 2, width, thumb.x + thumb.width / 2]; })()`);
      const [x, y, w, thumb] = await grip();
      await haul([thumb, y], [x + w * 0.5, y]);
      const up = async () => (await middleOf(table))[1] - was[1];
      await until('桌子跟着高了', async () => Math.abs((await up()) - 0.2) < 0.03);
      assert.equal(await dyeOf(bowl), plain);
      await press('吧台高');
      await until('这一档画出来了', async () => Math.abs((await up()) - 0.3) < 1e-4 && (await dyeOf(bowl)) !== plain);
      await sleep(300);
      await shot('面板开着在试');
      assert.deepEqual([acts(), commits()], [0, 0]);
      assert.ok((await readFile(at(file))).equals(saved), '没采纳，文件里不动');
      assert.deepEqual(await json(`[...${M}.now().table.get(${JSON.stringify(table)}).move ?? []]`), []);
      await canAdopt();
      await press('采纳');
      await until('写进了文件', async () => Math.abs((await lift(file, table, 0.73)) - 0.3) < 1e-4, 15_000);
      assert.ok(Math.abs((await up()) - 0.3) < 1e-4);
      assert.deepEqual([acts(), commits()], [0, 1]);
      await sleep(600);
      await shot('面板采纳以后');
      await run(`(${M}.desk.undo(), true)`);
      await until('一步撤回去', async () => Math.abs(await up()) < 1e-4 && (await dyeOf(bowl)) === plain);
      return '试看不写，采纳一步';
    },
  },
  {
    id: 'tune-hand', title: '试着摆放时拿起「挪」：面板的摆放先收、颜色还在，按下手柄画面不动；头一下「采纳」画出来，再一下才写；再拨旋钮工具先收',
    async walk() {
      const file = '餐厅调二.glb';
      await dine(file);
      const { table, bowl } = await tuned(file);
      const [was, plain] = [await middleOf(table), await dyeOf(bowl)];
      const up = async () => (await middleOf(table))[1] - was[1];
      await press('吧台高');
      await until('画出来了', async () => Math.abs((await up()) - 0.3) < 1e-4 && (await dyeOf(bowl)) !== plain);
      const red = await dyeOf(bowl);
      if (IOS) {
        // 手机上面板那一张盖着选中条，「挪」按不到：两只手碰不到一起。拿着「挪」去开面板，工具先收。
        await tap('椅子 2 › 座面');
        assert.equal(await json(`Boolean(named('挪'))`), false);
        await press('关闭');
        await until('面板收了，效果收掉', async () => Math.abs(await up()) < 1e-4 && (await dyeOf(bowl)) === plain);
        await sleep(400);
        await press('挪');
        const [x, y] = await gripAt(1);
        await haul([x, y], [x, y - 30]);
        await until('人那一笔交了', async () => acts() === 1);
        await shot('手机上面板收着时挪');
        await click(await json(`middle(find('.ca-chrome .cc-tr [data-id="tune"]'))`));
        await until('面板开了，工具收了，效果画回来', async () => (await json(`${M}.moving().mode()`)) === null && Math.abs((await up()) - 0.3) < 1e-4);
        await sleep(400);
        await shot('手机上拿着挪去开面板');
        await canAdopt();
        await press('采纳');
        await until('写进去', async () => Math.abs((await lift(file, table, 0.73)) - 0.3) < 1e-4, 15_000);
        assert.equal(commits(), 1);
        return '两只手碰不到一起';
      }
      await tap('椅子 2 › 座面');
      assert.ok(await json(`Boolean(find('[data-tune-panel]'))`), '点一件，面板还开着');
      await press('挪');
      await until('摆放收了', async () => Math.abs(await up()) < 1e-4);
      assert.equal(await dyeOf(bowl), red, '颜色还在');
      assert.ok(await json(`Boolean(find('[data-tune-panel]'))`), '拿起工具，面板还开着');
      await until('底下说了一句', async () => (await lineOf()).includes('先收着'));
      await sleep(300);
      await shot('试着摆放时点了挪');
      const seat = await json(`${M}.chosen()[0]`), [x, y] = await gripAt(1), low = await middleOf(seat);
      // 按下去还没拖：整个画面的点一个不动。
      const every = () => run(`(() => { const w = ${M}.stage.world(); return [...w.facts.keys()].flatMap((id) => w.points(w.part(id)).map((v) => v.toArray().map((n) => n.toFixed(6)).join())).join('|'); })()`);
      const still0 = await every();
      let pressed;
      await haul([x, y], [x, y - 30], undefined, async () => {
        await sleep(120);
        pressed = await every();
      });
      assert.ok(pressed === still0, '按下手柄画面动了');
      await until('人那一笔交了', async () => acts() === 1);
      assert.ok((await middleOf(seat))[1] > low[1] + 0.05);
      assert.ok(Math.abs(await up()) < 1e-4, '交完面板的摆放还收着');
      await canAdopt();
      await press('采纳');
      await until('头一下只画出来', async () => Math.abs((await up()) - 0.3) < 1e-4);
      assert.equal(await json(`${M}.moving().mode()`), null, '工具收了');
      assert.equal(commits(), 0);
      assert.ok(!(await lineOf()).includes('先收着'));
      await canAdopt();
      await shot('头一下采纳画出来');
      await press('采纳');
      await until('再一下写进去', async () => Math.abs((await lift(file, table, 0.73)) - 0.3) < 1e-4, 15_000);
      assert.equal(commits(), 1);
      // 采纳以后再拿起工具，又去拨旋钮：工具先收。
      await tap('椅子 2 › 座面');
      await press('挪');
      assert.equal(await json(`${M}.moving().mode()`), 'move');
      const [sx, sy, sw, thumb] = await json(`(() => { const node = find('[data-tune-panel] .cds-tune-slider'), { x, y, width, height } = node.getBoundingClientRect(), t = node.querySelector('.cds-tune-slider-thumb').getBoundingClientRect(); return [x, y + height / 2, width, t.x + t.width / 2]; })()`);
      await haul([thumb, sy], [sx + sw * 0.25, sy]);
      await until('工具收了，面板的画着', async () => (await json(`${M}.moving().mode()`)) === null && Math.abs((await up()) - 0.1) < 0.03);
      return '只有一只手';
    },
  },
  {
    id: 'tune-swapped', title: '面板开着时外面换了原件：停下、说为什么，效果收掉，采纳点不动',
    async walk() {
      const file = '餐厅调三.glb';
      await dine(file);
      await tuned(file);
      await press('吧台高');
      await canAdopt();
      await swapped(file, renumbered(await readFile(at(file))));
      const line = await until('说了为什么停', async () => (await lineOf()).match(/[^\n]*换过[^\n]*/)?.[0]);
      assert.equal(await json(`named('采纳')?.disabled ?? true`), true);
      const table = await called('桌子');
      assert.ok(Math.abs((await middleOf(table))[1] - (await json(`${M}.now().table.get(${JSON.stringify(table)}).box.center[1]`))) < 1e-3, '效果收掉了');
      assert.deepEqual(await json(`${M}.tune().panels.lit()`), [], '换过以前描着的也收掉');
      const saved = await readFile(at(file));
      await sleep(300);
      await shot('换了原件面板停了');
      await sleep(600);
      assert.deepEqual([commits(), (await readFile(at(file))).equals(saved)], [0, true]);
      return line;
    },
  },
  ...askSteps({ WEBKIT, width, height, size: async (x, y) => { await page.act({ type: 'size', x, y }); await sleep(600); }, scheme: (key) => page.act({ type: 'scheme', key }), IOS, M, run, json, until, click, press, shot, sleep, type, dine, listed, tap, called, framed, still, tool, threads, told, requests, readFile, at, swapped, renumbered, middleOf, acts, commits, canAdopt, haul, undoStep, everywhere, add, painted, choose, walker: async () => { await put('走路.glb', ROBOT); await visit('走路.glb'); await framed(); } }),
  {
    id: 'old-edits', title: '旧版本穿的是那一版记下的改动，两版来回翻各是各的；「回到这一版」再撤销，文件一个字节不差',
    async walk() {
      const file = '餐厅旧.glb';
      await dine(file);
      await framed();
      const id = await idOf('座面');
      /** 画面上这一件的颜色和中心。 */
      const look = async () => [await json(`${M}.stage.world().part(${JSON.stringify(id)}).own[0].material.color.getHexString()`), ...(await middleOf(id)).map((v) => v.toFixed(4))];
      const current = async () => (await tool('versions', { file })).current;
      const edit = async (patch, changed) => {
        const [before, n] = [await look(), await current()];
        await agentEdits(file, id, patch);
        await until('画面上看得到', async () => (await look())[changed] !== before[changed]);
        await until('记成一版', async () => (await current()) > n);
        return [await current(), await look()];
      };
      const first = [await current(), await look()];
      const dyed = await edit({ paint: { 0: { color: '#3355aa' } } }, 0);
      const moved = await edit({ move: [0, 0.3, 0] }, 2);
      const viewing = () => json(`${M}.versions.n()`);
      const view = async (n) => {
        await run(`(${M}.versions.again(${n}), true)`);
        await until(`看着第 ${n} 版`, async () => (await viewing()) === n && (await run(`Boolean(${M}.old())`)), 15_000);
        await sleep(600);
      };
      const back = async () => {
        await press('看现在的');
        await until('回到现在', async () => (await viewing()) === null);
        await sleep(500);
      };
      const wrong = [];
      const same = async (want, what) => { const got = await look(); if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`${what}：量到 ${got.join(' ')}，当时是 ${want.join(' ')}`); };
      await view(dyed[0]);
      await same(dyed[1], '前一版');
      await shot('旧版本-那一版的改动');
      await view(first[0]);
      await same(first[1], '从一版旧的翻到另一版旧的');
      await view(dyed[0]);
      await same(dyed[1], '再翻回来');
      await back();
      await same(moved[1], '回到现在');
      // 「看原来的」按住是打开时的样子，松开回来：Mac 在底边，iPhone 在「＋」里。
      if (IOS) {
        await press('加东西');
        await sleep(500);
      }
      const [bx, by] = await until('有「看原来的」这颗', () => json(`middle(find('[data-id=before]'))`));
      if (FINGERS) await finger('touchStart', [bx, by]);
      else {
        await page.act({ type: 'move', x: bx, y: by });
        await page.act({ type: 'down', x: bx, y: by });
      }
      await sleep(400);
      await same(first[1], '按住「看原来的」');
      await shot('旧版本-看原来的');
      if (FINGERS) await finger('touchEnd');
      else await page.act({ type: 'up', x: bx, y: by });
      await sleep(400);
      await same(moved[1], '松开「看原来的」');
      assert.deepEqual(wrong.splice(0), []);
      // 底边那一条不折行。375 起不用滑；320 宽放不下时横着滑（和图片那一屏一样），每一颗滑到眼前都整个露得出来。
      await view(dyed[0]);
      await shot('旧版本-底边');
      const [wide, need, has, rows, cut] = await json(`(() => { const bar = document.querySelector('.ca-chrome .cc-bar'); const all = [...bar.querySelectorAll('button')].filter((one) => one.getBoundingClientRect().width > 0); const rows = new Set(all.map((one) => { const r = one.getBoundingClientRect(); return Math.round(r.top + r.height / 2); })).size; const need = bar.scrollWidth, has = bar.clientWidth; const cut = all.filter((one) => { one.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const r = one.getBoundingClientRect(); return r.left < -0.5 || r.right > innerWidth + 0.5; }).map((one) => one.textContent); bar.scrollLeft = 0; return [innerWidth, need, has, rows, cut]; })()`);
      assert.ok(rows === 1 && cut.length === 0 && (wide < 375 || need <= has), `底边放不下：宽 ${wide}，要 ${need}，有 ${has}，${rows} 行，滑不出来的 ${cut}`);
      // 看着旧版本时撤销不做事。
      const bytes = await readFile(at(file));
      const before = acts();
      if (!IOS) await page.act({ type: 'key', key: 'z', meta: true });
      await sleep(600);
      assert.equal(acts(), before, '看着旧版本时撤销交出去了');
      await back();
      assert.ok((await readFile(at(file))).equals(bytes), '只是看了看旧版本，文件变了');
      // 回到这一版：文件成那一版的样子；撤销回来一个字节不差。
      await view(dyed[0]);
      await press('回到这一版');
      await until('回到现在', async () => (await viewing()) === null, 15_000);
      await until('画面是那一版的样子', async () => JSON.stringify(await look()) === JSON.stringify(dyed[1]), 15_000);
      await until('写进了文件', async () => !(await readFile(at(file))).equals(bytes), 20_000);
      await shot('回到这一版以后');
      await undoStep();
      await until('撤回来，字节一样', async () => (await readFile(at(file))).equals(bytes), 20_000);
      await same(moved[1], '撤销以后');
      // 外面换进来一份别的原件：看从前那一版，是从前那份原件穿着那一版的改动。
      const had = (await shown()).src;
      const heard = async () => (await undone()).filter((one) => one.includes('在外面换过')).length;
      const outside = painted(dining(), [0.2, 0.5, 0.3]);
      await put(file, outside);
      await until('换成新的了', async () => (await shown()).src !== had, 15_000);
      await sleep(800);
      const fresh = await look();
      // 「在外面换过」该在这时说一次。记话的本子同样的话只记一回，所以等这一句收掉、清空本子，后头再看说没说。
      assert.equal(await heard(), 1, '换进来一份别的原件，没说是在外面换的');
      await until('那句话收掉', () => json(`![...document.querySelectorAll('.cc-hint:not([hidden])')].some((node) => node.textContent.includes('在外面换过'))`), 20_000);
      await run('(window.__rig.said.length = 0, true)');
      await view(dyed[0]);
      await same(dyed[1], '换过原件以后看前一版');
      await view(first[0]);
      await same(first[1], '换过原件以后看头一版');
      await view(dyed[0]);
      await press('回到这一版');
      await until('回到现在', async () => (await viewing()) === null, 15_000);
      await until('画面是那一版的样子（换过原件）', async () => JSON.stringify(await look()) === JSON.stringify(dyed[1]), 20_000);
      await until('写进了文件', async () => !(await readFile(at(file))).equals(outside), 20_000);
      await undoStep();
      await until('撤回到换进来的那一份，字节一样', async () => (await readFile(at(file))).equals(outside), 20_000);
      await until('画面也回来', async () => JSON.stringify(await look()) === JSON.stringify(fresh), 20_000);
      await sleep(800);
      assert.equal(await heard(), 0, '自己回到旧版本、撤销换的原件，说成了在外面换的');
      assert.deepEqual(wrong, []);
    },
  },
  ...['tokyo', 'chess', 'chair-damask', 'plant', 'sunglasses', 'traffic-cone'].map((name) => ({
    id: `real-${name}`, title: `真文件 ${name}：几件的每种料各换一个色、挪一件；画面和把写出的文件重新打开一样`,
    async walk() {
      const bytes = await fetched(`${name}.glb`);
      if (!bytes) return '样本没取到，跳过';
      const [one, two] = [`真-${name}.glb`, `真-${name}-再开.glb`];
      await put(one, bytes);
      await visit(one);
      // 每片画成什么样：外框、颜色、粗糙、金属、有没有花纹，照件号排。
      const look = () => json(`(() => { const w = ${M}.stage.world(), out = {}; for (const part of w.leaves) { const p = w.points(part, true).map((v) => v.toArray()); out[part.id] = { box: [0, 1, 2].flatMap((k) => [Math.min(...p.map((v) => v[k])), Math.max(...p.map((v) => v[k]))]), looks: part.own.map(({ material: m, geometry: g }) => [m.color?.getHexString(), m.roughness, m.metalness, Boolean(m.map), Boolean(m.vertexColors && g.attributes.color)]) }; } return out; })()`);
      const first = await look();
      const plan = await json(`(() => { const { facts } = ${M}.stage.world(); const size = Math.hypot(...facts.get('model').box.size); const list = [...facts].filter(([id, one]) => id !== 'model' && one.looks.length > 0).sort((a, b) => b[1].looks.length - a[1].looks.length).slice(0, 6); return { size, many: Math.max(0, ...list.map(([, one]) => one.looks.length)), set: list.map(([id, one], n) => [id, { paint: Object.fromEntries(one.looks.map((look, k) => [k, look.fixed ? null : { color: '#' + [(n + 1) * 40 + k * 7, 128, 50 + k * 30 + n * 5].map((v) => (v % 256).toString(16).padStart(2, '0')).join(''), rough: 0.3, ...(look.pic && !look.keep && n % 2 === 0 ? { plain: true } : {}) }]).filter(([, paint]) => paint)), ...(one.carrier === undefined && n < 2 ? { move: [0, size * 0.1, 0], rotate: [0, 30, 0] } : {}) }]) }; })()`);
      for (const [id, patch] of plan.set) await agentEdits(one, id, patch);
      const edited = plan.set.length;
      await until('画面都穿上了', async () => (await json(`${M}.desk.edited() && [...${M}.stage.world().table.keys()].length > 0`)) && JSON.stringify(await look()) !== JSON.stringify(first));
      await sleep(800);
      const drawn = await look();
      await until('写进了文件', async () => !(await readFile(at(one))).equals(bytes));
      await sleep(700);
      await shot(`真-${name}`);
      await put(two, await readFile(at(one)));
      await visit(two);
      const again = await look();
      assert.deepEqual(Object.keys(again).sort(), Object.keys(drawn).sort(), '件号对不上');
      for (const id of Object.keys(drawn)) {
        assert.deepEqual(again[id].looks, drawn[id].looks, `${id} 的料`);
        const off = Math.max(...again[id].box.map((v, k) => Math.abs(v - drawn[id].box[k])));
        assert.ok(off <= 1e-4 * plan.size, `${id} 差了 ${off}，模型 ${plan.size}`);
      }
      await rm(at(two), { force: true });
      return `${Object.keys(drawn).length} 件，改了 ${edited} 件，一件最多 ${plan.many} 种料`;
    },
  })),
  ...['chair-sheen', 'coals'].map((name) => ({
    id: `fixed-${name}`, title: `换不了色的真文件 ${name}：选中条上照样有「颜色」，点了在原地说为什么、不打开色块；「这一件」里是同一句，一笔不交`,
    async walk() {
      const bytes = await fetched(`${name}.glb`);
      if (!bytes) return '样本没取到，跳过';
      await put(`真-${name}.glb`, bytes);
      await visit(`真-${name}.glb`);
      const part = await json(`(() => { const { facts } = ${M}.stage.world(); const got = ${M}.now().leaves.find((one) => facts.get(one.id).looks.length > 0 && facts.get(one.id).looks.every((look) => look.fixed)); return got ? { id: got.id, name: got.label, why: facts.get(got.id).looks[0].fixed } : null; })()`);
      assert.ok(part, '没有换不了色的那一件');
      const before = acts();
      await listed(part.name);
      await until('选着它', async () => (await json(`${M}.chosen()[0]`)) === part.id);
      const heard = (await undone()).length;
      await press('颜色');
      const told = await until('点了说为什么', async () => (await undone()).slice(heard).find((one) => /换不了|改不了|失灵/.test(one)));
      assert.equal(await json(`Boolean(find('.cc-swatches, .cds-tune-swatches'))`), false, '色块打开了');
      if (IOS) assert.equal(await json(`Boolean(find('.td-list'))`), false, '翻到第二页去了');
      await shot(`换不了-${name}-选中条`);
      await onePage();
      const said = (await run('words()')).split('|').find((one) => /换不了|改不了|失灵/.test(one));
      assert.equal(said, told, '两处不是同一句');
      assert.equal(await json(`Boolean(find('.cds-tune-swatches'))`), false);
      assert.equal(acts(), before);
      assert.ok((await readFile(at(`真-${name}.glb`))).equals(bytes));
      await shot(`换不了-${name}`);
      if (IOS) await shut();
      return `${part.name}（${part.why}）：${said}`;
    },
  })),
  {
    id: 'broken', title: '坏文件：说一句，别的文件照开',
    async walk() {
      await put('坏.glb', Buffer.from('不是一份模型'));
      await visit('坏.glb', { ready: false });
      await sleep(1500);
      const said = await run('document.body.innerText');
      assert.match(said, /glb|模型/, said.slice(0, 300));
      await shot('坏文件');
      await put('好.glb', ROBOT);
      await visit('好.glb');
      return said.replace(/\s+/g, ' ').slice(0, 80);
    },
  },
  {
    id: 'half', title: '.glb 正写到一半：说一句、不白屏；写完了换上',
    async walk() {
      await put('半.glb', ROBOT);
      await visit('半.glb');
      const first = (await shown()).src;
      await writeFile(at('半.glb'), ROBOT.subarray(0, Math.floor(ROBOT.length * 0.6))); // 就地写了一半
      const said = await until('说了', async () => { const text = await run('words()'); return /打不开|读不|没写|不是|坏/.test(text) && text; }, 20_000);
      await shot('写到一半');
      assert.ok((await canvas())?.[0] > 100, '画面没了');
      assert.ok(await run(`Boolean(${M}.now())`), '原来那份没留着');
      // 三维是要写回文件的（人换色、挪）：和图片一样说先不写进文件。
      const top = await until('左上那一句', () => run(`find('.cc-problem .cc-text')?.textContent`));
      assert.match(top, /^文件读不了，先不写进文件/);
      await rm(at('半.glb'));
      await until('说不在了', async () => (await run('words()')).includes('文件不在了，先不写进文件'), 20_000);
      const gone = await run(`document.getElementById('ca-gone')?.textContent ?? ''`);
      assert.match(gone, /这个模型的文件不在了。文件回来之前，改动只留在插件里，不会写进文件。/);
      await put('半.glb', painted(ROBOT, [0.2, 0.8, 0.3]));
      await until('写完了换上', async () => (await shown()).src !== first, 20_000);
      page.problems.splice(0, page.problems.length, ...page.problems.filter((one) => !/status of 4\d\d/.test(one)));
      return said.split('|').find((text) => /打不开|读不|没写|不是|坏/.test(text));
    },
  },
  {
    id: 'reconnect', title: '断网后重连：断着时画面还在、说一句；连上以后跟上外面的改动',
    async walk() {
      await put('断.glb', ROBOT);
      await visit('断.glb');
      const first = (await shown()).src;
      down = true;
      for (const res of live) res.destroy();
      try {
        await put('断.glb', painted(ROBOT, [0.9, 0.8, 0.1]));
        const said = await until('说了', async () => { const text = await run('words()'); return /连不上|断了|重连|连接|没连/.test(text) && text; }, 25_000);
        await shot('断网');
        assert.ok((await canvas())?.[0] > 100, '断着时画面没了');
        assert.equal((await shown()).src, first);
        down = false;
        await until('连上以后换上了', async () => (await shown()).src !== first, 40_000);
        await sleep(500);
        await shot('重连以后');
        return said.split('|').find((text) => /连不上|断了|重连|连接|没连/.test(text));
      } finally {
        down = false;
        // 断着的那一阵请求失败是意料之中的。
        page.problems.splice(0);
        await run('(window.__rig.errors.length = 0, true)');
      }
    },
  },
  {
    id: 'lacks', title: '画不准的几件底边说一句，点知道了收掉；椅子（布料）不说',
    async walk() {
      const [glasses, chair] = [await fetched('sunglasses.glb'), await fetched('chair-damask.glb')];
      if (!glasses || !chair) return '样本没取到，跳过';
      await put('墨镜.glb', glasses);
      await visit('墨镜.glb');
      const line = /有 \d+ 件[^|]*画得不太准/;
      const said = await until('说了', async () => line.exec(await run('words()'))?.[0]);
      await shot('墨镜');
      await press('知道了');
      await until('收了', async () => !line.test(await run('words()')));
      await put('椅子.glb', chair);
      await visit('椅子.glb');
      await sleep(600);
      await shot('椅子');
      assert.ok(!line.test(await run('words()')));
      return said;
    },
  },
  {
    id: 'heavy', title: '27.7 MB 那份：多久画出来',
    async walk() {
      const bytes = await fetched('scan-chair-big.glb');
      if (!bytes) return 'scan-chair-big.glb 没取到，跳过';
      const took = [];
      for (const name of ['大椅子.glb', '大椅子又一份.glb']) { // 头一份连抄原件一起，第二份同样
        await put(name, bytes);
        if (page) await leave();
        const began = performance.now();
        await visit(name);
        took.push(Math.round(performance.now() - began - 300)); // visit 画出来以后多等 300 毫秒
      }
      await shot('大椅子');
      return `${(bytes.length / 1e6).toFixed(1)} MB，${took.join('、')} 毫秒`;
    },
  },
  {
    id: 'nolibs', title: '三维的库没取到：照说该怎么办',
    async walk() {
      lost = 'meshopt_decoder.module.js';
      try {
        await visit('机器人.glb', { ready: false });
        const said = await until('说了', async () => (await json('window.__rig.said')).find((text) => !text.includes('正在打开')), 20_000);
        assert.match(said, /没取到，重新打开/);
        await shot('没取到库');
        // 这一步里脚本取不到、页面记一条错都是意料之中的。
        page.problems.splice(0);
        await run('(window.__rig.errors.length = 0, true)');
        return said;
      } finally {
        lost = null;
      }
    },
  },
  {
    id: 'big', title: '超大的当场停：iPhone 过 60 MB 不开',
    skip: !IOS,
    async walk() {
      const heavy = changed(ROBOT, (json) => { json.extras = { pad: 'x'.repeat(8) }; });
      const bin = Buffer.alloc(61e6);
      const long = heavy.readUInt32LE(12);
      const doc = JSON.parse(heavy.subarray(20, 20 + long).toString('utf8'));
      heavy.subarray(20 + long + 8).copy(bin);
      doc.buffers[0].byteLength = bin.length;
      await put('大.glb', glb(doc, bin));
      try {
        requests.length = 0;
        await visit('大.glb', { ready: false });
        await until('说超了', async () => (await json('window.__rig.said')).some((text) => text.includes('超过 60 MB')), 20_000);
        await shot('超大');
        return (await json('window.__rig.said')).find((text) => text.includes('超过'));
      } finally {
        await rm(at('大.glb'), { force: true });
      }
    },
  },
  {
    id: 'huge', title: '超大的当场停：电脑上过 100 MB 不开，原件一个字节都不取',
    skip: IOS,
    async walk() {
      const long = ROBOT.readUInt32LE(12);
      const doc = JSON.parse(ROBOT.subarray(20, 20 + long).toString('utf8'));
      const bin = Buffer.alloc(106e6);
      ROBOT.subarray(20 + long + 8).copy(bin);
      doc.buffers[0].byteLength = bin.length;
      await put('特大.glb', glb(doc, bin));
      try {
        requests.length = 0;
        await visit('特大.glb', { ready: false });
        const said = await until('说超了', async () => { const text = await run('document.body.innerText'); return /100 MB|超过/.test(text) && text; }, 20_000);
        assert.ok(!requests.some((one) => one.path.includes('/matter/')), '取了原件');
        await shot('特大');
        page.problems.splice(0, page.problems.length, ...page.problems.filter((one) => !/status of 422/.test(one))); // 模块回「打不开」就是这个状态
        return said.match(/[^\n]*(100 MB|超过)[^\n]*/)[0];
      } finally {
        await rm(at('特大.glb'), { force: true });
      }
    },
  },
];

await put('机器人.glb', ROBOT); // 几步共用；要改它的步骤自己先摆回原样
let failed = 0;
const wanted = STEPS.filter(({ id, skip }) => skip !== true && (!ONLY || ONLY.some((one) => id.startsWith(one))));
if (wanted.length === 0) throw new Error(`没有名字以 ${ONLY?.join('、')} 开头的步骤；有的是：${STEPS.map(({ id }) => id).join(' ')}`);
console.log(`${WEBKIT ? 'WebKit' : 'Chrome'}，${IOS ? 'iPhone' : 'Mac'} ${width}×${height}，${wanted.length} 步`);
for (const { id, title, walk, skip } of wanted) {
  if (skip) {
    console.log(`－ ${id}  没跑：${skip}`);
    continue;
  }
  const began = performance.now();
  try {
    const note = await walk();
    if (page) {
      const errors = [...page.problems.splice(0), ...(await json('window.__rig?.errors ?? []').catch(() => []))].filter((one) => !/GPU stall|ReadPixels/.test(one));
      await run('(window.__rig && (window.__rig.errors.length = 0), true)').catch(() => {});
      assert.deepEqual(errors, [], '页面里有没处理的错误');
    }
    console.log(`✓ ${id}  ${title}（${((performance.now() - began) / 1000).toFixed(1)} 秒）\n    ${note ?? ''}`);
  } catch (error) {
    failed += 1;
    console.log(`✗ ${id}  ${title}\n    ${error.message.split('\n').slice(0, 6).join('\n    ')}`);
    if (page) await shot(`红-${id}`).catch(() => {});
    if (page) console.log('    说过的：', JSON.stringify(await json('window.__rig?.said ?? []').catch(() => [])), '\n    错误：', JSON.stringify([...page.problems, ...(await json('window.__rig?.errors ?? []').catch(() => []))]).slice(0, 900));
  }
}
if (page) await leave().catch(() => {});
await browser.close();
server.closeAllConnections();
server.close();
await plugin.deactivate?.();
await rm(WORKSPACE, { recursive: true, force: true });
console.log(`${wanted.filter(({ skip }) => !skip).length - failed} 项通过，${failed} 项不通过；截图在 ${SHOTS}`);
process.exit(failed ? 1 : 0);
