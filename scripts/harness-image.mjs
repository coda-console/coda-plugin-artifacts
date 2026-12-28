// 图片界面的测试台：真的插件模块、真的视图，图片自己的那几条请求由假模块答（test/support/image-fake.mjs）；本机无头 Chrome 或系统的 WebKit。
//   node scripts/harness-image.mjs              Mac 的尺寸（1000×760）
//   node scripts/harness-image.mjs --ios        iPhone 的尺寸，用手指
//   node scripts/harness-image.mjs --webkit     系统的 WebKit（只在 macOS 上）；再加 --ios 是 iPhone 的尺寸，手指是造的事件
//   node scripts/harness-image.mjs --only=open,remark   只跑名字以这些开头的
//   node scripts/harness-image.mjs --photo=/某处/一张.png   截图用这张当底图（8 位、不隔行的 PNG）
// 图片的格式还没登记进插件：模块这边、页面那边都由这里临时登记。截图在 .cache/harness-image/<mac|phone|webkit…>/shots/。
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as plugin from '../plugin/main.mjs';
import { registerFormat } from '../plugin/lib/formats/index.mjs';
import { matterFor } from '../plugin/lib/matter.mjs';
import { fakeImages, picture, png } from '../test/support/image-fake.mjs';
import { ENTRY, TYPES, entryHtml, relay, spent } from './harness-host.mjs';
import { chrome, webkit } from './inside-browsers.mjs';
import { mockTurns } from './turns-rig.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PLUGIN = join(ROOT, 'plugin');
const option = (name) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const IOS = process.argv.includes('--ios');
const WEBKIT = process.argv.includes('--webkit');
const ONLY = option('only')?.split(',') ?? null;
const [width, height] = option('size')?.split('x').map(Number) ?? (IOS ? [390, 844] : [1000, 760]);
const WORK = join(ROOT, '.cache', 'harness-image', option('as') ?? `${WEBKIT ? 'webkit' : ''}${IOS ? 'phone' : WEBKIT ? '' : 'mac'}`);
const SHOTS = join(WORK, 'shots');
const SESSION = 'harness-session';
const HOST = 'coda-harness.test'; // 不是安全上下文，和真机一样；WebKit 没法改域名，用回环地址
const TOTAL_MS = 600_000;
const STEP_MS = 60_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ---- 模块 ---- */

await rm(WORK, { recursive: true, force: true });
await mkdir(join(WORK, 'state'), { recursive: true });
await mkdir(SHOTS, { recursive: true });
const STATE = join(WORK, 'state');
const WORKSPACE = await realpath(await mkdtemp(join(tmpdir(), 'coda-artifacts-image-')));
const [services, providers] = [new Map(), new Map()];
const register = (map, key, value) => {
  map.set(key, value);
  return { dispose: () => map.delete(key) };
};
let painter = null; // 画字用的那一页
const fake = fakeImages({ state: STATE, buffer: () => plugin.buffer, words: (text, n) => drawWords(text, n) });
registerFormat(fake.format);
await plugin.activate({
  plugin: { id: 'coda-artifacts', path: PLUGIN, state: STATE },
  views: { register: (id, provider) => register(providers, id, provider) },
  serve: async (id, handler) => register(services, id, id === 'files' ? fake.wrap(handler) : handler),
  query: async () => ({ state: 'ready', path: WORKSPACE, project: null }),
  list: async () => [{ id: SESSION, spec: { project: 'harness', parent: null }, status: { title: '改图的会话', archived: false } }],
  handle: () => ({ dispose() {} }), stream: async () => ({ dispose() {} }), replace: async () => {},
  error: (code, message, more = {}) => Object.assign(new Error(message), { code, ...more }),
  watch: (...args) => mockTurns(SESSION).watch(...args),
  tell: async () => ({ told: true }),
}, { heartbeatMs: 2000, livePort: 0 });

const [W, H] = [1600, 1200];
const PHOTO = option('photo') ? await readFile(option('photo')) : picture(W, H);
const { w: PW, h: PH } = { w: PHOTO.readUInt32BE(16), h: PHOTO.readUInt32BE(20) };
/** 一个圆角小标，四角透明。 */
const LOGO = (() => {
  const [w, h] = [480, 160];
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const [dx, dy] = [Math.max(0, 40 - x, x - w + 41), Math.max(0, 40 - y, y - h + 41)];
    if (Math.hypot(dx, dy) <= 40) data.set([232, 93, 47, 255], (y * w + x) * 4);
    if (Math.hypot(x - 80, y - 80) < 34 || (y > 60 && y < 100 && x > 150 && x < 420)) data.set([255, 247, 236, 255], (y * w + x) * 4);
  }
  return png({ w, h, data });
})();
const at = (name) => join(WORKSPACE, name);
let count = 0;
const u = (x, y) => [Math.round(x * PW), Math.round(y * PH)];
/** 叠了几层的一份：照片、圈一块调亮、整张暖一点、一行标题、一个小标。回答 { name, id }。 */
async function layered(name = `图-${count += 1}.png`) {
  await writeFile(at(name), PHOTO);
  const { id } = await plugin.buffer.open({ session: SESSION, path: name });
  const { data: { px } } = (await plugin.buffer.snapshot(id)).documents.find((one) => one.path === 'layers/photo');
  const logo = await matterFor(STATE).put(id, LOGO);
  const base = (kind, called, ord) => ({ kind, name: called, by: 'agent', place: { in: null, ord } });
  await plugin.buffer.write(id, [
    { op: 'set', path: 'layers/face', data: { ...base('adjust', '这一块亮一点', '3'), adjust: { type: 'curves', rgb: [[0, 0], [110, 150], [255, 255]] }, area: { type: 'polygon', points: [u(0.5, 0.25), u(0.74, 0.28), u(0.72, 0.6), u(0.48, 0.55)], feather: Math.round(PW / 40), about: [{ layer: 'photo', was: [1, 0, 0, 1, 0, 0], saw: { px } }] } } },
    { op: 'set', path: 'layers/warm', data: { ...base('adjust', '整张暖一点', '5'), adjust: { type: 'tone', light: 0, contrast: 0, warm: 30, saturation: 0 } } },
    { op: 'set', path: 'layers/title', data: { ...base('text', '标题', '7'), at: u(0.5, 0.86), text: { t: '周末领养日', size: Math.round(PW / 10), weight: 700, color: '#4a2410', align: 'center', line: 1.2 }, glow: { color: '#fff4e4', blur: Math.round(PW / 90), opacity: 0.85, dx: 0, dy: 0 } } },
    { op: 'set', path: 'layers/logo', data: { ...base('picture', '角标', '8'), px: logo, of: [480, 160], at: u(0.05, 0.06), size: [Math.round(PW * 0.2), Math.round((PW * 0.2) / 3)], opacity: 0.95 } },
  ], { actor: 'agent', session: SESSION });
  return { name, id };
}
const stored = async (id) => Object.fromEntries((await plugin.buffer.snapshot(id)).documents.map(({ path, data }) => [path.replace('layers/', ''), data]));

/* ---- HTTP ---- */

const net = { offline: false };
const streams = new Set();
let origin;
let view = {};
// 视图外面那一半：宿主页在真客户端里做的事，这里就在同一页里做。
const HOSTING = `<script>(() => {
  const base = ORIGIN, rig = window.__rig = { errors: [] }, real = window.fetch.bind(window);
  window.addEventListener('error', (event) => rig.errors.push(String(event.message)));
  window.addEventListener('unhandledrejection', (event) => rig.errors.push(String(event.reason?.message ?? event.reason)));
  window.addEventListener('message', async ({ data, source }) => {
    if (source !== window || data?.codaView !== 'call') return;
    let reply;
    try { reply = await (await real(base + '/bridge', { method: 'POST', body: JSON.stringify({ method: data.method, params: data.params ?? null }) })).json(); } catch (error) { reply = { error: String(error?.message ?? error) }; }
    window.postMessage({ codaView: 'reply', id: data.id, ...reply }, '*');
  }, true);
  new EventSource(base + '/events').addEventListener('message', (event) => window.postMessage({ codaView: 'event', name: 'message', value: { message: JSON.parse(event.data), machine: 'harness' } }, '*'));
  rig.go = (value) => window.postMessage({ codaView: 'event', name: 'context', value }, '*');
})();</script><script type="module">import { FORMATS } from './host/formats/index.mjs'; import { image } from './host/formats/image.mjs'; FORMATS.push(image);</script>`;

async function serve(req, res) {
  const url = new URL(req.url, origin);
  const open = { 'access-control-allow-origin': '*' };
  const body = req.method === 'GET' ? null : Buffer.concat(await req.toArray());
  if (url.pathname === '/blank') return res.writeHead(200, { 'content-type': TYPES['.html'] }).end('<!doctype html><title>画字</title>');
  if (url.pathname === '/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', ...open });
    res.write(': open\n\n');
    let closed = () => {};
    providers.get('board').open({ id: 'harness-view', view: 'board', context: { session: SESSION, args: null }, caller: { local: true }, postMessage: (message) => res.write(`data: ${JSON.stringify(message)}\n\n`), onMessage: (fn) => { view.hear = fn; }, onContext() {}, onClose: (fn) => { closed = fn; } });
    return void req.on('close', () => closed());
  }
  if (url.pathname === '/bridge') {
    const { method, params } = JSON.parse(body);
    if (method === 'post') await view.hear?.(params.message);
    if (method === 'state') view.kept = params.value;
    return res.writeHead(200, { 'content-type': TYPES['.json'], ...open }).end('{"value":null}');
  }
  if (url.pathname.startsWith('/service/')) {
    if (net.offline) return res.destroy();
    const [, , id, ...rest] = url.pathname.split('/');
    const gone = new AbortController();
    streams.add(res);
    res.on('close', () => { gone.abort(); streams.delete(res); });
    const answer = await services.get(id)(new Request(`http://service/${rest.join('/')}${url.search}`, { method: req.method, headers: req.headers, ...(body?.length ? { body } : {}) }), { caller: { local: true }, signal: gone.signal });
    res.writeHead(answer.status, { ...Object.fromEntries(answer.headers), ...open });
    return answer.body ? relay(answer.body, res) : res.end();
  }
  const file = url.pathname === '/' ? ENTRY : normalize(decodeURIComponent(url.pathname.slice('/view/'.length)));
  const content = file === ENTRY || (url.pathname.startsWith('/view/') && !file.startsWith('..')) ? await readFile(join(PLUGIN, file)).catch(() => null) : null;
  if (!content) return res.writeHead(404, open).end();
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store', ...open, ...(file === ENTRY ? { 'content-security-policy': 'sandbox allow-scripts' } : {}) });
  if (file !== ENTRY) return res.end(content);
  const page = entryHtml(content, { origin, session: SESSION, platform: IOS ? 'ios' : 'mac', args: view.opening, limits: true, state: view.kept });
  return res.end(page.replace('<head>', () => `<head><base href="${origin}/view/view/">${HOSTING.replace('ORIGIN', JSON.stringify(origin))}`));
}
const server = createServer((req, res) => serve(req, res).catch((error) => {
  if (!res.destroyed && !res.headersSent) res.writeHead(500).end();
  if (!net.offline) console.error('测试台服务出错：', error);
}));
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
origin = `http://${WEBKIT ? '127.0.0.1' : HOST}:${server.address().port}`;

/* ---- 浏览器 ---- */

const DRAW = process.env.HARNESS_GPU ? ['--use-angle=metal', '--enable-gpu-rasterization', '--ignore-gpu-blocklist'] : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const launch = (size) => (WEBKIT ? webkit(size) : chrome({ ...size, touch: IOS, launch: { args: [`--host-resolver-rules=MAP ${HOST} 127.0.0.1`, '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', ...DRAW] } }));
const browser = await launch({ width, height });
const inks = WEBKIT ? await launch({ width: 200, height: 100 }) : browser;
painter = await inks.open(`${origin}/blank`);
/** 真的字：浏览器画的，画好的像素交给假模块。 */
async function drawWords(text, n) {
  const { w, h, at: from, data } = JSON.parse(await painter.evaluate(`(() => {
    const it = ${JSON.stringify(text)}, size = it.size / ${n}, c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
    const look = () => { g.font = it.weight + ' ' + size + 'px -apple-system, "PingFang SC", "Noto Sans CJK SC", sans-serif'; g.textAlign = it.align; g.fillStyle = it.color; };
    look();
    const lines = it.t.split('\\n'), long = Math.ceil(Math.max(...lines.map((one) => g.measureText(one).width))) + 4, up = Math.ceil(size * 1.05), step = size * it.line, share = { left: 0, center: 0.5, right: 1 }[it.align];
    c.width = long; c.height = Math.ceil(up + size * 0.35 + step * (lines.length - 1)); look();
    lines.forEach((one, i) => g.fillText(one, long * share, up + step * i));
    const { data } = g.getImageData(0, 0, c.width, c.height); let out = '';
    for (let i = 0; i < data.length; i += 32768) out += String.fromCharCode(...data.subarray(i, i + 32768));
    return JSON.stringify({ w: c.width, h: c.height, at: [-Math.round(long * share), -up], data: btoa(out) });
  })()`));
  return { w, h, at: from, data: new Uint8Array(Buffer.from(data, 'base64')), missing: [] };
}

const problems = [];
const DESK = 'window.__codaArtifacts.desk';
const DOCS = `Object.fromEntries([...${DESK}.docs()].map(([path, data]) => [path.replace('layers/', ''), data]))`;
let page = null;
let calls = 0;
async function until(what, probe, ms = 8000) {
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
    if (left <= 0) throw new Error(`${ms / 1000} 秒内没有等到：${what}（最后是 ${JSON.stringify(last)?.slice(0, 1200)}）`);
    await sleep(40);
  }
}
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
  throw new Error(`十五秒没答：${code.slice(0, 200)}`);
}
// 连影子树里的一起找（批注的卡片、标记画在里面）。
const ALL = '((selector) => { const out = []; const walk = (root) => { out.push(...root.querySelectorAll(selector)); for (const node of root.querySelectorAll("*")) if (node.shadowRoot) walk(node.shadowRoot); }; walk(document); return out.filter((one) => one.getClientRects().length > 0); })';
const each = (selector, look = '(node) => node.textContent') => run(`${ALL}(${JSON.stringify(selector)}).map(${look})`);
const has = async (selector) => (await each(selector, '() => 1')).length > 0;
const docs = () => run(DOCS);
const settled = () => until('画面都画好了', () => run(`${DESK}.stage.settled()`), 15_000);

/* ---- 手 ---- */

// 系统的 WebKit 送不进手指：在页里造同样的指针事件和跟着它的触摸事件（isTrusted 是假的；Mac 上没有 Touch 这个构造，用普通事件带上那几栏）。
const FINGER = `(types, points, target) => { for (const [id, [x, y]] of points.entries()) { let node = target ?? document.elementFromPoint(x, y); while (!target && node?.shadowRoot?.elementFromPoint(x, y) && node.shadowRoot.elementFromPoint(x, y) !== node) node = node.shadowRoot.elementFromPoint(x, y);
  for (const type of types) { node.dispatchEvent(type === 'click' ? new MouseEvent(type, { bubbles: true, composed: true, cancelable: true, clientX: x, clientY: y, detail: 1 }) : new PointerEvent(type, { bubbles: true, composed: true, cancelable: true, clientX: x, clientY: y, pointerId: 31 + id, pointerType: 'touch', isPrimary: id === 0, button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1 }));
    const touch = ${IOS} && { pointerdown: 'touchstart', pointermove: 'touchmove', pointerup: 'touchend' }[type];
    if (touch) { const one = { identifier: 31 + id, clientX: x, clientY: y, target: node }, on = touch === 'touchend' ? [] : [one]; node.dispatchEvent(Object.assign(new Event(touch, { bubbles: true, composed: true, cancelable: true }), { changedTouches: [one], touches: on, targetTouches: on })); } }
  window.__held = node; } }`;
async function press(x, y) {
  if (WEBKIT && IOS) return void (await run(`(${FINGER})(['pointerdown', 'pointerup', 'click'], [[${x}, ${y}]])`));
  if (!IOS) await page.act({ type: 'move', x, y });
  await page.act({ type: 'click', x, y });
}
/** 沿着几个点划过去；`fingers` 是几根手指各自的一路。 */
async function stroke(...fingers) {
  const long = fingers[0].length;
  const now = (i) => fingers.map((one) => one[i]);
  if (!IOS) {
    const [path] = fingers;
    await page.act({ type: 'move', x: path[0][0], y: path[0][1] });
    if (path.length === 2) return void (await page.act({ type: 'drag', x: path[0][0], y: path[0][1], toX: path[1][0], toY: path[1][1] }));
    // 绕着走的一圈：真鼠标按下，路上的点造出来（两种浏览器的驱动都没有带按键的移动）。
    return void (await run(`(async () => { const send = ${FINGER}; send(['pointerdown'], [${JSON.stringify(path[0])}]); const node = window.__held; for (const at of ${JSON.stringify(path.slice(1))}) { send(['pointermove'], [at], node); await new Promise(requestAnimationFrame); } send(['pointerup'], [${JSON.stringify(path.at(-1))}], node); })()`));
  }
  if (WEBKIT) return void (await run(`(async () => { const send = ${FINGER}, all = ${JSON.stringify(fingers)}; send(['pointerdown'], all.map((one) => one[0])); const node = window.__held; for (let i = 1; i < ${long}; i += 1) { send(['pointermove'], all.map((one) => one[i]), node); await new Promise(requestAnimationFrame); } send(['pointerup'], all.map((one) => one.at(-1)), node); })()`));
  await page.act({ type: 'touch', how: 'touchStart', points: now(0) });
  for (let i = 1; i < long; i += 1) {
    await page.act({ type: 'touch', how: 'touchMove', points: now(i) });
    await sleep(12);
  }
  await page.act({ type: 'touch', how: 'touchEnd', points: [] });
}
const line = ([x0, y0], [x1, y1], steps = 8) => Array.from({ length: steps + 1 }, (_, i) => [x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps]);
/** 点一下 `selector`（文字或叫法含 `label` 的那个），先确认停稳了、没被盖住。 */
async function click(selector, label = '') {
  let last = '';
  const spot = await until(`能点「${label || selector}」`, async () => {
    const now = await run(`(() => {
      const node = ${ALL}(${JSON.stringify(selector)}).find((one) => !one.disabled && (one.textContent.includes(${JSON.stringify(label)}) || one.getAttribute('aria-label')?.includes(${JSON.stringify(label)})));
      if (!node) return null;
      node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const { x, y, width, height } = node.getBoundingClientRect(), spot = { x: x + width / 2, y: y + height / 2 };
      let hit = document.elementFromPoint(spot.x, spot.y);
      while (hit?.shadowRoot?.elementFromPoint(spot.x, spot.y) && hit.shadowRoot.elementFromPoint(spot.x, spot.y) !== hit) hit = hit.shadowRoot.elementFromPoint(spot.x, spot.y);
      if (!node.contains(hit)) throw new Error('被盖住了：' + hit?.outerHTML.slice(0, 160));
      return spot;
    })()`);
    const seen = JSON.stringify(now);
    const same = now !== null && seen === last;
    last = seen;
    return same && now;
  });
  await press(spot.x, spot.y);
}
/** 画布上的一点此刻在页面的哪儿。 */
const onPage = ([x, y]) => run(`(() => { const box = document.querySelector('.im-stage').getBoundingClientRect(), view = ${DESK}.camera.get(); return [box.x + ${x} * view.zoom + view.x, box.y + ${y} * view.zoom + view.y]; })()`);
const tapPaper = async (point) => press(...await onPage(point));
/** 字里一处有笔画的地方，画布上的。 */
const inkOf = (id) => run(`(() => { const layer = ${DESK}.layer(${JSON.stringify(id)}), { n, block: { w, h, at, data } } = ${DESK}.pieces.held(layer); let best = null, far = Infinity; for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if (data[(y * w + x) * 4 + 3] > 200) { const d = Math.hypot(x - w / 2, y - h / 2); if (d < far) { far = d; best = [x, y]; } } return [layer.at[0] + (at[0] + best[0]) * n, layer.at[1] + (at[1] + best[1]) * n]; })()`);
/** 底边的一颗；iPhone 在 ＋ 里。 */
async function bar(id) {
  if (!IOS) return click(`.ca-chrome .cc-bar [data-id="${id}"]`);
  if (!(await has('.ca-chrome [data-layer="add"]'))) await click('.ca-chrome .cc-plus button', '');
  await click(`.ca-chrome [data-layer="add"] [data-id="${id}"]`);
}
const type = (text) => page.act({ type: 'text', text });

/** 整页重新打开 `name`。 */
async function visit(name, { image = true } = {}) {
  if (page) await leave();
  view = { opening: { path: name }, kept: null };
  page = await browser.open(`${origin}/`);
  await until('编辑器挂上了', () => page.evaluate(image ? `Boolean(${DESK}?.stage)` : 'Boolean(document.querySelector(".ca-chrome .cc-tr"))'), 30_000);
  if (image) await settled();
}
async function leave() {
  problems.push(...page.problems.splice(0), ...(await run('__rig.errors').catch(() => [])));
  await page.close();
  page = null;
}
const shot = async (name) => writeFile(join(SHOTS, `${name}.png`), await page.shot());
/** 画布上画着的，交回一段编号：两次一样就是一个点都没差。 */
const drawnNow = () => run(`(() => { const c = document.querySelector('.im-canvas'), g = c.getContext('2d'), { data } = g.getImageData(0, 0, c.width, c.height); let sum = 0; for (let i = 0; i < data.length; i += 1) sum = (Math.imul(sum, 31) + data[i]) | 0; return c.width + 'x' + c.height + ':' + sum; })()`);
/** 右上角那几颗：叫什么、图形、相对右上角的位置和大小、圆角、底色。 */
const corner = () => run(`(() => { const chip = document.querySelector('.ca-chrome .cc-tr'), box = chip.getBoundingClientRect(), look = getComputedStyle(chip); return { chip: [innerWidth - box.right, box.top, box.width, box.height, look.borderRadius, look.backgroundColor, look.boxShadow], buttons: [...chip.querySelectorAll('button')].filter((one) => one.getClientRects().length).map((one) => { const r = one.getBoundingClientRect(), s = getComputedStyle(one); return { id: one.dataset.id, label: one.getAttribute('aria-label') ?? one.title, words: one.textContent, icon: [...one.querySelectorAll('svg')].map((svg) => svg.outerHTML), at: [innerWidth - r.right, r.top, r.width, r.height], look: [s.padding, s.gap, s.font, s.color, s.borderRadius] }; }) }; })()`);

/* ---- 步骤 ---- */

const store = `${DESK}.remarks.comments.store.getState()`;
const threads = () => run(`${store}.threads.map((one) => ({ id: one.id, text: one.messages[0]?.text, anchor: one.anchor && JSON.parse(one.anchor) }))`);
/** 标记指着页面的哪儿，停稳了的。尖在左上角，靠下时翻到点的上面、尖在左下角；离那一点都是 4。 */
async function pins() {
  for (let last = '', i = 0; i < 40; i += 1) {
    const now = await each('[data-comment-pin]', '(node) => { const { x, top, bottom } = node.getBoundingClientRect(); return [x, getComputedStyle(node).borderBottomLeftRadius === "0px" ? bottom + 4 : top - 4]; }');
    if (JSON.stringify(now) === last) return now;
    last = JSON.stringify(now);
    await sleep(50);
  }
  throw new Error('标记一直在动');
}
async function say(words) {
  await click('.ca-chrome .cc-pop button', '说一句');
  const field = `(() => { let node = document.activeElement; while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement; return node?.tagName === 'TEXTAREA' ? node.value : null; })()`;
  await until('留话框里有光标', async () => (await run(field)) === '');
  await type(words);
  await until('字写进去了', async () => (await run(field)) === words);
  await click('button', '先记下');
  return until('存下了', async () => (await threads()).find((one) => one.text === words));
}
const near = (a, b, slack, what) => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) <= slack, `${what}：${a.map(Math.round)} 离 ${b.map(Math.round)} 太远`);

const STEPS = [
  {
    id: 'open', title: '打开：名字、图层都在，宽的时候图层停在右边；普通照片不开图层',
    async run() {
      const { name } = await layered('小猫.png');
      await visit(name);
      assert.equal((await each('.ca-chrome .cc-tl'))[0].trim().startsWith('小猫'), true);
      assert.deepEqual(Object.keys(await docs()).sort(), ['canvas', 'face', 'logo', 'photo', 'title', 'warm']);
      assert.equal(await has('.im-layers'), !IOS && width >= 900);
      assert.ok((await run(`${DESK}.stage.facts()`)).drawn > 0);
      await shot('打开');
      await writeFile(at('普通.png'), PHOTO);
      await visit('普通.png');
      assert.equal(await has('.im-layers'), false);
      await shot('一张普通照片');
    },
  },
  {
    id: 'same', title: '不缩的那一档，和写进文件的那一张逐点一样',
    async run() {
      const { name, id } = await layered();
      await visit(name);
      await plugin.buffer.flush(id);
      const { data } = await (await import('../vendor/open-artifacts/packages/image-editor/src/png.ts')).decodePng(await readFile(at(name)));
      const [w, h] = [Math.min(PW, 700), Math.min(PH, 600)];
      const [left, top] = [PW - w, PH - h];
      await run(`(${DESK}.pieces.want(1, [[0, 0], [1, 0], [0, 1], [1, 1]].filter(([x, y]) => x * 1024 < ${PW} && y * 1024 < ${PH})), null)`);
      const got = Buffer.from(await until('那一块的像素到齐', () => run(`(() => { const data = ${DESK}.stage.look(1, ${left}, ${top}, ${w}, ${h}); if (!data || !['title', 'logo'].every((id) => ${DESK}.pieces.held(${DESK}.layer(id))?.n === 1)) return null; let out = ''; for (let i = 0; i < data.length; i += 32768) out += String.fromCharCode(...data.subarray(i, i + 32768)); return btoa(out); })()`)), 'base64');
      let off = 0;
      for (let y = 0; y < h; y += 1) for (let x = 0; x < w * 4; x += 1) off += got[y * w * 4 + x] !== data[((top + y) * PW + left) * 4 + x];
      assert.equal(off, 0, `有 ${off} 个数不一样`);
      return `${w}×${h}，${got.length} 个数`;
    },
  },
  {
    id: 'patch', title: '藏、挪、换先后以后，一格格补出来的画面和重新打开整张算的一个点不差',
    async run() {
      const { name } = await layered();
      await visit(name);
      const act = (action) => run(`(${DESK}.act(${JSON.stringify(action)}), null)`);
      for (const action of [{ do: 'hide', layer: 'warm', hidden: true }, { do: 'move', layer: 'title', to: u(0.42, 0.5) }, { do: 'order', layer: 'title', after: 'photo' }, { do: 'move', layer: 'logo', to: u(0.6, 0.3) }, { do: 'hide', layer: 'warm', hidden: false }]) {
        await act(action);
        await sleep(60);
      }
      await until('都记下了', () => run(`${DESK}.steps().undo && ${DESK}.layers.steps().undo !== null`));
      await settled();
      await sleep(80);
      const patched = await drawnNow();
      await visit(name);
      await sleep(80);
      assert.equal(patched, await drawnNow());
    },
  },
  {
    id: 'look', title: '放大、挪着看、看全部；越放越细，四边收得住',
    async run() {
      const { name } = await layered();
      await visit(name);
      const before = await run(`({ ...${DESK}.camera.get(), n: ${DESK}.stage.facts().n })`);
      const middle = [width * (IOS ? 0.5 : 0.35), height * 0.45];
      if (IOS) await stroke(line([middle[0] - 20, middle[1]], [middle[0] - 160, middle[1] - 60]), line([middle[0] + 20, middle[1]], [middle[0] + 160, middle[1] + 60]));
      else for (let i = 0; i < 4; i += 1) await bar('in');
      const now = await until('放大了', async () => { const one = await run(`${DESK}.camera.get()`); return one.zoom > before.zoom * 2 && one; });
      await settled();
      assert.ok((await run(`${DESK}.stage.facts().n`)) < before.n, '换到更细的一档');
      await shot('放大');
      if (IOS) await stroke(line(middle, [middle[0] + 60, middle[1] + 60]));
      else await stroke([middle, [middle[0] + 60, middle[1] + 60]]);
      await until('跟着挪', async () => { const one = await run(`${DESK}.camera.get()`); return Math.abs(one.x - now.x) > 30 && Math.abs(one.y - now.y) > 30; });
      for (let i = 0; i < 6; i += 1) await stroke(IOS ? line(middle, [middle[0] + 150, middle[1] + 200]) : [middle, [middle[0] + 200, middle[1] + 200]]);
      const end = await run(`${DESK}.camera.get()`);
      assert.ok(end.x < width && end.y < height, '拖不出画面外面去');
      await run(`(${DESK}.hold({}), null)`);
      if (IOS) { // 点两下看全部
        await press(...middle);
        await press(...middle);
      } else await bar('fit');
      await until('回到看全部', async () => { const one = await run(`${DESK}.camera.get()`); return one.fitted && Math.abs(one.zoom - before.zoom) < 0.01; });
    },
  },
  {
    id: 'corner', title: '右上角三颗和白板逐项比：图形、次序、大小、间距、字、颜色都一样',
    async run() {
      const { name } = await layered();
      const say = async (id, location) => {
        const answer = await services.get('files')(new Request(`http://service/files/${id}/comments/create`, { method: 'POST', body: JSON.stringify({ anchor: '', label: '一处', location, text: '看看这里', session: SESSION }) }), { caller: { local: true }, signal: new AbortController().signal });
        assert.equal(answer.status, 200, await answer.clone().text());
      };
      const board = 'a.board.json';
      await writeFile(at(board), await readFile(join(PLUGIN, 'fixtures', 'sample.board.json')));
      await visit(board, { image: false });
      await until('白板画好了', async () => (await corner()).buttons.length >= 2);
      const bare = await corner();
      await visit(name);
      // 宽的时候图层停在右边，右上角跟着内容的边走：收起来再比。
      if (await has('.im-layers')) await bar('layers');
      await until('图层收了', async () => !(await has('.im-layers')));
      await sleep(400);
      assert.deepEqual(await corner(), bare);
      const { id } = await plugin.buffer.open({ session: SESSION, path: name });
      await say(id, { layer: 'photo', p: [200, 200], at: [200, 200], src: 'x' });
      const marked = await until('有了标记，眼睛出来', async () => { const now = await corner(); return now.buttons.length === 3 && now; });
      assert.deepEqual(marked.buttons.map((one) => one.id), ['marks', 'tune', 'comments']);
      await shot('右上角');
      return `${bare.buttons.length} 颗；有标记时 ${marked.buttons.length} 颗：${marked.buttons.map((one) => one.label).join('、')}`;
    },
  },
  {
    id: 'bottom', title: '底边一排：次序，窄了怎么收，一颗都不少、不溢出；还没接的三颗点了没有反应、不出错',
    async run() {
      const { name } = await layered();
      await visit(name);
      const ids = () => each(IOS ? '.ca-chrome [data-layer="add"] [data-id]' : '.ca-chrome .cc-bar [data-id]', '(node) => node.dataset.id').then((all) => all.filter((id) => id !== 'tuck')); // 「收起」是外框的
      if (IOS) {
        await click('.ca-chrome .cc-plus button', '');
        await until('＋ 开了', () => has('.ca-chrome [data-layer="add"]'));
        await shot('加号');
        assert.deepEqual(await ids(), ['add-text', 'add-image', 'area', 'layers', 'ask', 'undo', 'redo', 'fit']);
      } else assert.deepEqual(await ids(), ['add-text', 'add-image', 'area', 'layers', 'ask', 'undo', 'redo', 'out', 'fit', 'in']);
      const before = await docs();
      for (const id of ['add-text', 'add-image', 'ask']) await bar(id);
      assert.deepEqual(await docs(), before);
      if (IOS || WEBKIT) return;
      if (await has('.im-layers')) await bar('layers');
      const seen = [];
      for (const wide of [880, 599, 400, 320]) {
        await page.act({ type: 'size', x: wide, y: height });
        await sleep(350);
        const { over, out } = await run("(() => { const bar = document.querySelector('.ca-chrome .cc-bar'), box = bar.getBoundingClientRect(); return { over: bar.scrollWidth - bar.clientWidth, out: box.left < 0 || box.right > innerWidth }; })()");
        assert.ok(over <= 0 && !out, `${wide} 宽时底边溢出`);
        const now = await ids();
        assert.ok(now.includes('ask') && now.includes('area'), `${wide} 宽时少了：${now.join()}`);
        if (!now.includes('layers') || !now.includes('fit')) {
          await click('.ca-chrome .cc-bar [data-opens="more"]');
          const more = await until('⋯ 开了', async () => { const all = await each('.ca-chrome [data-layer="more"] [data-id]', '(node) => node.dataset.id'); return all.length > 0 && all; });
          assert.ok(['layers', 'fit'].every((id) => now.includes(id) || more.includes(id)), `${wide} 宽时哪儿都没有：${more.join()}`);
          await page.act({ type: 'key', key: 'Escape' });
        }
        seen.push(`${wide}：${now.length} 颗`);
        await shot(`宽 ${wide}`);
      }
      await page.act({ type: 'size', x: width, y: height });
      return seen.join('，');
    },
  },
  {
    id: 'layers', title: '图层那一块：小图、名字、「助手加的」；打勾的小方块藏了又显；拖着换先后',
    async run() {
      const { name, id } = await layered();
      await visit(name);
      if (!(await has('.im-layers'))) await bar('layers');
      const rows = () => each('.im-row', '(row) => [row.dataset.layerId, row.querySelector("b").textContent, row.querySelector("small")?.textContent ?? null, row.querySelector(".im-check").getAttribute("aria-checked"), row.querySelector("svg") !== null]');
      assert.deepEqual((await until('列出来了', async () => { const all = await rows(); return all.length === 5 && all; })).map((one) => one.slice(0, 4)), [
        ['logo', '角标', '助手加的', 'true'], ['title', '标题', '助手加的', 'true'], ['warm', '整张暖一点', '助手加的', 'true'], ['face', '这一块亮一点', '助手加的', 'true'], ['photo', '照片', null, 'true'],
      ]);
      const blank = await each('.im-thumb canvas', '(node) => new Set(new Uint32Array(node.getContext("2d").getImageData(0, 0, node.width, node.height).data.buffer)).size > 1');
      assert.deepEqual(blank, [true, true, true, true, true], '小图都画了');
      await sleep(400);
      await shot('图层');
      const first = await drawnNow();
      const check = '.im-row[data-layer-id="title"] .im-check';
      await click(check);
      await until('藏了', async () => (await stored(id)).title.hidden === true);
      await settled();
      assert.notEqual(await drawnNow(), first);
      await click(check);
      await until('又有了', async () => !('hidden' in (await stored(id)).title));
      await settled();
      await until('画面回到原样', async () => (await drawnNow()) === first);
      // 角标拖到「整张暖一点」下面。
      const spot = async (one) => (await each(`.im-row[data-layer-id="${one}"] .im-grip`, '(node) => { const r = node.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }'))[0];
      const [from, to] = [await spot('logo'), await spot('warm')];
      await stroke(IOS ? line(from, [to[0], to[1] + 12]) : [from, [to[0], to[1] + 12]]);
      await until('换了先后', async () => (await rows()).map(([one]) => one).join() === 'title,warm,logo,face,photo');
      await until('记进文件', async () => { const all = await stored(id); return all.logo.place.ord > all.face.place.ord && all.logo.place.ord < all.warm.place.ord; });
      assert.equal((await each('.im-row[data-layer-id="photo"] .im-grip svg', '() => 1')).length, 0, '原图没有拖柄');
    },
  },
  {
    id: 'pick', title: '点中字：选中条写着是谁、下面是谁；拖着挪，松手记一步；撤销重做；点到下面那一层',
    async run() {
      const { name, id } = await layered();
      await visit(name);
      const ink = await inkOf('title');
      await tapPaper(ink);
      const picked = () => run(`${DESK}.hand.get().picked?.id ?? null`);
      await until('选中标题', async () => (await picked()) === 'title');
      const said = await until('选中条出来', async () => { const all = await each('.ca-chrome .cc-pop [data-id]', '(node) => node.textContent.trim() || node.getAttribute("aria-label")'); return all.length > 0 && all; });
      assert.ok(said.some((one) => one.includes('照片')) && said.some((one) => one.includes('说一句')), said.join());
      await shot('选中');
      const was = (await stored(id)).title.at;
      const [x, y] = await onPage(ink);
      const by = IOS ? [-30, -90] : [-60, -120];
      await stroke(IOS ? line([x, y], [x + by[0], y + by[1]]) : [[x, y], [x + by[0], y + by[1]]]);
      const zoom = await run(`${DESK}.camera.get().zoom`);
      const now = await until('挪了', async () => { const { at: to } = (await stored(id)).title; return to[1] < was[1] - 20 && to; });
      near(now, [was[0] + by[0] / zoom, was[1] + by[1] / zoom], 12 / zoom, '挪到松手的地方');
      await until('撤得了', () => run(`${DESK}.layers.steps().undo !== null`));
      if (IOS) {
        // 拖东西也算划过，四角藏着；点原图只叫它们回来，选中的不放。
        const away = () => run('window.__codaArtifacts.chrome.state.get().away');
        assert.equal(await away(), true, '拖着挪也算划过');
        await tapPaper(u(0.5, 0.1));
        await until('四角回来', async () => !(await away()));
        assert.equal(await picked(), 'title', '这一下只叫控件回来');
      }
      await bar('undo');
      await until('撤回去', async () => JSON.stringify((await stored(id)).title.at) === JSON.stringify(was));
      await until('重做得了', () => run(`${DESK}.layers.steps().redo !== null`));
      await bar('redo');
      await until('又挪了', async () => JSON.stringify((await stored(id)).title.at) === JSON.stringify(now));
      await run(`(${DESK}.hold({}), null)`);
      if (IOS && await has('.ca-chrome [data-layer="add"]')) await tapPaper(u(0.5, 0.1));
      await until('放下了', async () => (await picked()) === null || run(`(${DESK}.hold({}), false)`));
      await sleep(500);
      await tapPaper([ink[0] + now[0] - was[0], ink[1] + now[1] - was[1]]);
      await click('.ca-chrome .cc-pop [data-id="other"]');
      await until('换到照片', async () => (await picked()) === 'photo');
    },
  },
  {
    id: 'remark', title: '批注：点着一处、圈着一块说一句；标记跟着层走；关掉重开还在',
    async run() {
      const { name, id } = await layered();
      await visit(name);
      const ink = await inkOf('title');
      await tapPaper(ink);
      const one = await say('字再大一点');
      assert.equal(one.anchor.layer, 'title');
      near([one.anchor.p[0] + (await stored(id)).title.at[0], one.anchor.p[1] + (await stored(id)).title.at[1]], ink, 8, '记着点的那一点');
      await run(`(${store}.setActive(null), null)`);
      const [first] = await until('标记出来', async () => { const all = await pins(); return all.length === 1 && all; });
      near(first, await onPage(one.anchor.at), 6, '标记在点的地方');
      const was = (await stored(id)).title.at;
      await run(`(${DESK}.act({ do: 'move', layer: 'title', to: [${was[0]}, ${was[1] - Math.round(PH * 0.3)}] }), null)`);
      const zoom = await run(`${DESK}.camera.get().zoom`);
      await until('标记跟着走', async () => { const [now] = await pins(); return Math.abs(now[1] - (first[1] - PH * 0.3 * zoom)) < 3 && Math.abs(now[0] - first[0]) < 3; });

      await bar('area');
      await until('拿着圈', () => run(`${DESK}.hand.get().tool === 'area'`));
      const [cx, cy] = await onPage(u(0.6, 0.42));
      const r = IOS ? 40 : 60;
      const loop = Array.from({ length: 25 }, (_, i) => [cx + Math.cos((i / 24) * Math.PI * 2) * r, cy + Math.sin((i / 24) * Math.PI * 2) * r * 0.8]);
      await stroke(loop);
      const area = await until('圈好了', () => run(`${DESK}.hand.get().area`));
      assert.ok(area.length > 6 && area.length <= 120, `${area.length} 个点`);
      if (IOS) await until('四角又回来了', () => run("!window.__codaArtifacts.chrome.state.get().away"));
      await shot('圈一块');
      const two = await say('这一块再暖一点');
      assert.deepEqual([two.anchor.layer, two.anchor.area.type, two.anchor.area.points.length], ['photo', 'polygon', area.length]);
      await sleep(300);
      await shot('批注');
      await run(`(${store}.setActive(null), null)`);
      await until('两个标记', async () => (await pins()).length === 2);
      const spots = await pins();
      await visit(name);
      const again = await until('重开还在', async () => { const all = await pins(); return all.length === 2 && all; });
      again.forEach((spot, i) => near(spot, spots[i], 3, `第 ${i + 1} 个标记`));
      assert.deepEqual((await threads()).map(({ text }) => text).sort(), ['字再大一点', '这一块再暖一点'].sort());
      await run(`(${DESK}.act({ do: 'hide', layer: 'title', hidden: true }), null)`);
      const [px, py] = await onPage([PW, 0]);
      await until('那一层藏了，标记停到右上角里', async () => (await pins()).some(([x, y]) => Math.abs(x - px) < 60 && Math.abs(y - py) < 60));
    },
  },
  {
    id: 'swipe', title: 'iPhone：手指一滑四角藏起来，点一下回来', skip: !IOS,
    async run() {
      const { name } = await layered();
      await visit(name);
      const away = () => run('window.__codaArtifacts.chrome.state.get().away');
      const middle = [width / 2, height * 0.5];
      await stroke(line([middle[0] - 20, middle[1]], [middle[0] - 150, middle[1] - 60]), line([middle[0] + 20, middle[1]], [middle[0] + 150, middle[1] + 60]));
      await press(...middle);
      await until('先都在', async () => (await away()) === false);
      await sleep(500);
      await stroke(line([middle[0], middle[1] + 100], [middle[0], middle[1] - 120], 12));
      await until('藏了', away);
      await sleep(400);
      await shot('藏起四角');
      const held = await run(`${DESK}.hand.get().picked`);
      await press(...middle);
      await until('回来了', async () => (await away()) === false);
      assert.deepEqual(await run(`${DESK}.hand.get().picked`), held, '这一下只叫控件回来');
    },
  },
  {
    id: 'readonly', title: '只能看的图：写着为什么，能改的都收起来；另存一份就换过去，能改了',
    async run() {
      await writeFile(at('相机里的.heic'), picture(900, 700, { kind: 'heic' }));
      await visit('相机里的.heic');
      await until('写着原因', async () => (await each('.ca-chrome .cc-notice')).join().includes('这种图看得了，存不回去'));
      if (!IOS) assert.deepEqual(await each('.ca-chrome .cc-bar [data-id]', '(node) => node.dataset.id'), ['layers', 'out', 'fit', 'in', 'tuck']);
      assert.deepEqual(await each('.ca-chrome .cc-problem .cc-text'), ['只能看'], '名字旁只说只能看，不说没存上');
      await tapPaper([300, 300]);
      await shot('只能看');
      await click('.ca-chrome .cc-notice button', '另存一份');
      await until('换到新的那份', () => run(`${DESK}?.layers.readOnly() === null && ${DESK}.docs().get('canvas')?.w === 900`), 15_000);
      assert.equal(await has('.ca-chrome .cc-notice'), false);
    },
  },
  {
    id: 'outside', title: '图在外面换过：换成新的那张，手上的放下；p3 的图画布跟着换颜色',
    async run() {
      const { name, id } = await layered();
      await visit(name);
      await tapPaper(await inkOf('title'));
      await plugin.buffer.flush(id);
      await writeFile(at(name), picture(800, 1000, { seed: 30, space: 'p3' }));
      await until('换了', () => run(`${DESK}.docs().get('canvas').w === 800`), 15_000);
      await settled();
      assert.deepEqual(await run(`[${DESK}.hand.get().picked, document.querySelector('.im-canvas').getContext('2d').getContextAttributes().colorSpace]`), [null, 'display-p3']);
      assert.equal((await run(`${DESK}.camera.get()`)).fitted, true);
    },
  },
  {
    id: 'trouble', title: '断线：名字再长也不挤出事的那句，点开看得到整句；连上就好',
    async run() {
      const { name } = await layered('一张名字特别特别长的照片，手机上放不下这么多字.png');
      await visit(name);
      net.offline = true;
      for (const res of streams) res.destroy();
      const seen = await until('写着断线', async () => (await each('.ca-chrome .cc-problem', '(node) => { const said = node.querySelector(".cc-text"), box = said.getBoundingClientRect(); return [said.textContent, box.width >= Math.min(said.scrollWidth, innerWidth * 0.3) - 1, node.getBoundingClientRect().right <= innerWidth]; }'))[0], 20_000);
      const [name2] = await each('.ca-chrome .cc-name', '(node) => node.getBoundingClientRect().width');
      await shot('断线');
      await click('.ca-chrome .cc-problem .cc-what');
      await until('点开是整句', async () => (await each('.ca-chrome .cc-whole')).join() === seen[0]);
      net.offline = false;
      assert.deepEqual(seen.slice(1), [true, true], seen[0]);
      assert.ok(name2 >= 40, `名字只剩 ${name2}`);
      await until('连上了', async () => !(await has('.ca-chrome .cc-problem')), 20_000);
      return `「${seen[0]}」，名字留 ${Math.round(name2)} 点`;
    },
  },
];

/* ---- 跑 ---- */

let ended = false;
async function finish(code) {
  if (ended) return;
  ended = true;
  clearTimeout(watchdog);
  await Promise.all([browser.close(), inks === browser ? null : inks.close()]);
  server.closeAllConnections?.();
  server.close();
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
try {
  const wanted = STEPS.filter(({ id, skip }) => !skip && (!ONLY || ONLY.some((one) => id.startsWith(one))));
  if (wanted.length === 0) throw new Error(`没有名字以 ${ONLY?.join('、')} 开头的步骤；有的是：${STEPS.map(({ id }) => id).join(' ')}`);
  console.log(`${WEBKIT ? 'WebKit' : 'Chrome'}，${IOS ? 'iPhone' : 'Mac'} ${width}×${height}，${wanted.length} 步`);
  for (const { id, title, run: walk } of wanted) {
    const began = Date.now();
    try {
      let late;
      const seen = await Promise.race([browser.during(walk()), new Promise((_, fail) => { late = setTimeout(() => fail(new Error(`${STEP_MS / 1000} 秒还没走完`)), STEP_MS); })]).finally(() => clearTimeout(late));
      console.log(`✓ ${id}  ${title}（${((Date.now() - began) / 1000).toFixed(1)} 秒）${seen ? `\n    ${seen}` : ''}`);
    } catch (error) {
      failed += 1;
      console.log(`✗ ${id}  ${title}\n    ${String(error.stack ?? error).split('\n').slice(0, 14).join('\n    ')}`);
      if (browser.lost) break;
      await shot(`failed-${id}`).catch(() => {});
    }
    net.offline = false;
  }
  if (page && !browser.lost) await leave();
  const real = problems.filter((one) => !/Failed to load resource|net::ERR|Load failed|allow-same-origin|willReadFrequently/.test(one));
  if (real.length > 0) {
    failed += 1;
    console.log(`✗ console  页面里有没处理的错误\n    ${[...new Set(real)].slice(0, 8).join('\n    ')}`);
  } else if (!browser.lost) console.log('✓ console  页面里没有没处理的错误');
  console.log(`\n${failed ? `${failed} 项不通过` : '都通过'}；截图在 ${SHOTS}`);
} catch (error) {
  failed += 1;
  console.error('测试台没跑完：', error);
}
await finish(failed ? 1 : 0);
