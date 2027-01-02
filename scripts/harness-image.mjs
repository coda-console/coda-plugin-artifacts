// 图片界面的测试台：真的插件模块（算图的进程也是真的）、真的视图；本机无头 Chrome 或系统的 WebKit。
//   node scripts/harness-image.mjs              Mac 的尺寸（1000×760）
//   node scripts/harness-image.mjs --ios        iPhone 的尺寸，用手指
//   node scripts/harness-image.mjs --webkit     系统的 WebKit（只在 macOS 上）；再加 --ios 是 iPhone 的尺寸，手指是造的事件
//   node scripts/harness-image.mjs --only=open,remark   只跑名字以这些开头的
//   node scripts/harness-image.mjs --photo=/某处/一张.jpg   用这张当底图
// HEIC 和 Display P3 的样本由系统自带的 sips 现转，只在 macOS 上有。截图在 .cache/harness-image/<mac|phone|webkit…>/shots/。
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import * as plugin from '../plugin/main.mjs';
import { headOf } from '../plugin/lib/image/head.mjs';
import { matterFor } from '../plugin/lib/matter.mjs';
import { ARTIFACT_KIND } from '../plugin/lib/tools.mjs';
import { picture, png } from '../test/support/image-fake.mjs';
import { P3, SRGB, convert } from '../plugin/lib/image/icc.mjs';
import { exifOf, look as decode, webpOf, withParts } from '../test/support/image-files.mjs';
import { ENTRY, TYPES, entryHtml, relay, spent } from './harness-host.mjs';
import { chrome, webkit } from './inside-browsers.mjs';
import { barsBeside, openTunePanel } from './chrome-steps.mjs';
import { areaSteps } from './image-steps-area.mjs';
import { askSteps } from './image-steps-ask.mjs';
import { cropSteps } from './image-steps-crop.mjs';
import { pickSteps } from './image-steps-pick.mjs';
import { pickRealSteps } from './image-steps-pick-real.mjs';
import { pickGetSteps } from './image-steps-pick-get.mjs';
import { pieceSteps } from './image-steps-piece.mjs';
import { imageStartSteps } from './image-steps-start.mjs';
import { toneSteps } from './image-steps-tone.mjs';
import { pickFake } from './pick-fake.mjs';
import { pickRig } from './pick-rig.mjs';
import { itemsIn, learnt, mockStart } from './start-rig.mjs';
import { mockTurns } from './turns-rig.mjs';
import { backImageSteps, placeOld } from './harness-back.mjs';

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
const TOTAL_MS = 900_000;
const STEP_MS = 60_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ---- 模块 ---- */

await rm(WORK, { recursive: true, force: true });
await mkdir(join(WORK, 'state'), { recursive: true });
await mkdir(SHOTS, { recursive: true });
const STATE = join(WORK, 'state');
const WORKSPACE = await realpath(await mkdtemp(join(tmpdir(), 'coda-artifacts-image-')));
const [services, providers, operations] = [new Map(), new Map(), new Map()];
const register = (map, key, value) => {
  map.set(key, value);
  return { dispose: () => map.delete(key) };
};
const turns = mockTurns(SESSION);
const streamed = new Map(); // 助手读的流
const told = []; // 交给会话的那几条字
const kids = []; // 起过的算图进程
const matter = matterFor(STATE);
const starts = mockStart(turns);
const REAL = option('pick'); // 点选下好的真文件在哪；给了就用真的模型，见 image-steps-pick-real.mjs
const fake = pickFake();
const pick = await pickRig({ state: STATE, ask: (method, path) => service(method, path) });
if (REAL) {
  await mkdir(join(STATE, 'models'), { recursive: true });
  for (const name of await readdir(REAL)) await copyFile(join(REAL, name), join(STATE, 'models', name));
}
await plugin.activate(starts.wrap({
  plugin: { id: 'coda-artifacts', path: PLUGIN, state: STATE },
  views: { register: (id, provider) => register(providers, id, provider) },
  serve: async (id, handler) => register(services, id, handler),
  query: async () => ({ state: 'ready', path: WORKSPACE, project: null }),
  list: async () => [{ id: SESSION, spec: { project: 'harness', parent: null }, status: { title: '改图的会话', archived: false } }],
  handle: (kind, operation, handler) => register(operations, `${kind} ${operation}`, handler), stream: async (kind, name, handler) => register(streamed, name, handler), replace: async () => {},
  error: (code, message, more = {}) => Object.assign(new Error(message), { code, ...more }),
  watch: turns.watch,
  tell: async (session, text) => {
    await net.mail;
    if (net.deaf) return { told: false };
    told.push(text);
    return { told: true };
  },
  async spawn(command, args = [], options = {}) {
    const pretend = REAL ? null : fake.spawn(args);
    if (pretend) return pretend;
    const child = spawn(command, args, { cwd: options.cwd ?? PLUGIN, env: { ...process.env, ...options.env }, stdio: 'pipe' });
    const exited = new Promise((resolve) => child.once('close', (code, signal) => resolve({ code, signal })));
    await new Promise((resolve, reject) => child.once('spawn', resolve).once('error', reject));
    child.stdin.on('error', () => {});
    kids.push({ pid: child.pid, exited });
    return { pid: child.pid, stdin: child.stdin, stdout: child.stdout, stderr: child.stderr, exited, kill: (signal = 'SIGTERM') => void child.kill(signal) };
  },
}), { heartbeatMs: 2000, livePort: 0, ...(REAL ? {} : pick.options), ...starts.options });

const [W, H] = [1600, 1200];
const PHOTO = option('photo') ? await readFile(option('photo')) : picture(W, H);
const { w: PW, h: PH, kind: KIND } = headOf(PHOTO);
const EXT = { png: '.png', jpeg: '.jpg', webp: '.webp' }[KIND];
const convertBy = promisify(execFile);
/** 系统自带的 sips 转一份：真的 HEIC、真的带着色彩配置的。 */
async function sips(bytes, to, ...how) {
  const [from, out] = [join(WORK, `sips-${++sipped}.png`), join(WORK, `sips-${sipped}-out${to}`)];
  await writeFile(from, bytes);
  await convertBy('/usr/bin/sips', [...how, from, '--out', out]);
  return readFile(out);
}
let sipped = 0;
const heicOf = (bytes) => sips(bytes, '.heic', '-s', 'format', 'heic');
const p3Of = (bytes) => sips(bytes, '.png', '-m', '/System/Library/ColorSync/Profiles/Display P3.icc');
const adobeOf = (bytes) => sips(bytes, '.png', '-m', '/System/Library/ColorSync/Profiles/AdobeRGB1998.icc');
/** 系统把它换成 sRGB 是什么样：转正以后的 { w, h, at(x, y) }。 */
async function srgbOf(bytes) {
  const { decodePng } = await import('../vendor/open-artifacts/packages/image-editor/src/png.ts');
  const { w, h, data } = await decodePng(await sips(bytes, '.png', '--matchTo', '/System/Library/ColorSync/Profiles/sRGB Profile.icc', '-s', 'format', 'png'));
  const { turn } = headOf(bytes);
  if (![1, 6].includes(turn)) throw new Error(`这种方向没写：${turn}`);
  const pick = turn === 6 ? (x, y) => (h - 1 - x) * w + y : (x, y) => y * w + x;
  return { ...(turn === 6 ? { w: h, h: w } : { w, h }), at: (x, y) => data.subarray(pick(x, y) * 4, pick(x, y) * 4 + 3) };
}
/** 一张色块图：四十八块，都不怎么艳，换成 sRGB 也装得下。 */
function patches() {
  const [w, h] = [1200, 900], data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const n = Math.floor(y / 150) * 8 + Math.floor(x / 150);
    data.set([60 + ((n * 53) % 140), 60 + ((n * 29) % 140), 60 + ((n * 97) % 140), 255], (y * w + x) * 4);
  }
  return { w, h, data };
}
/** 一块的平均色，和里面的数散得多开。边可以不在整点上：只盖着一点的一部分，就只算那一部分。 */
function meanOf(at, x0, y0, x1, y1) {
  const [sum, square] = [[0, 0, 0], [0, 0, 0]], count = (x1 - x0) * (y1 - y0);
  for (let y = Math.floor(y0); y < y1; y += 1) for (let x = Math.floor(x0); x < x1; x += 1) {
    const share = (Math.min(x + 1, x1) - Math.max(x, x0)) * (Math.min(y + 1, y1) - Math.max(y, y0));
    at(x, y).forEach((v, c) => { sum[c] += v * share; square[c] += v * v * share; });
  }
  return { mean: sum.map((v) => v / count), spread: Math.max(...square.map((v, c) => Math.sqrt(Math.max(0, v / count - (sum[c] / count) ** 2)))) };
}
/** 截一张，数照截图自己的色彩配置换成 sRGB；`k` 是截图的几点合页面一点。 */
async function screenNow() {
  const { decodePng } = await import('../vendor/open-artifacts/packages/image-editor/src/png.ts');
  const bytes = await page.shot(), { profile } = headOf(bytes), { w, h, data } = await decodePng(bytes);
  const out = convert(data, profile, SRGB);
  return { w, h, k: w / width, profile: profile.name, at: (x, y) => out.subarray((y * w + x) * 4, (y * w + x) * 4 + 3) };
}
const jpgOf = (bytes, quality = 92) => sips(bytes, '.jpg', '-s', 'format', 'jpeg', '-s', 'formatOptions', String(quality));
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
/** 助手的批注、版本、面板、指一指这些工具。 */
const tool = (operation, input) => operations.get(`${ARTIFACT_KIND} ${operation}`)(input, { caller: { local: true, parent: { kind: 'coda/thread@1', id: SESSION, get turnId() { return turns.id; } } } });
/** 助手看一眼：参数像平台那样拼成字符串，回一张 PNG。 */
async function lookAt(input) {
  const query = new URLSearchParams(input);
  const answer = await streamed.get('look')(new Request(`http://stream/?${query}`), { input: Object.fromEntries(query), caller: { plugin: 'coda-artifacts', local: true, parent: { kind: 'coda/thread@1', id: SESSION, turnId: turns.id } }, signal: new AbortController().signal });
  return Buffer.from(await answer.arrayBuffer());
}
const at = (name) => join(WORKSPACE, name);
/** 四周一圈白边、里面才是画面的一张：上右下左各留多少。 */
async function blankFile(name, [top, right, bottom, left]) {
  const [w, h] = [800, 600], data = new Uint8Array(w * h * 4).fill(255);
  for (let y = top; y < h - bottom; y += 1) for (let x = left; x < w - right; x += 1) data.set([30 + (x % 90), 80 + (y % 90), 120], (y * w + x) * 4);
  await writeFile(at(name), png({ w, h, data }));
  return (await plugin.buffer.open({ session: SESSION, path: name })).id;
}
/** 代码画的一张：`{ w, h, data }`。回答编号。 */
async function paintedFile(name, image) {
  await writeFile(at(name), png(image));
  return (await plugin.buffer.open({ session: SESSION, path: name })).id;
}
async function jpgFile(name) {
  await writeFile(at(name), KIND === 'jpeg' ? PHOTO : await jpgOf(PHOTO));
  return (await plugin.buffer.open({ session: SESSION, path: name })).id;
}
let count = 0;
const u = (x, y) => [Math.round(x * PW), Math.round(y * PH)];
/** 叠了几层的一份：照片、圈一块调亮、整张暖一点、一行标题、一个小标。回答 { name, id }。 */
async function layered(name = `图-${count += 1}${EXT}`) {
  await writeFile(at(name), PHOTO);
  const { id } = await plugin.buffer.open({ session: SESSION, path: name });
  const { data: { px } } = (await plugin.buffer.snapshot(id)).documents.find((one) => one.path === 'layers/photo');
  const logo = await matter.put(id, LOGO);
  const base = (kind, called, ord) => ({ kind, name: called, by: 'agent', place: { in: null, ord } });
  await plugin.buffer.write(id, [
    { op: 'set', path: 'layers/face', data: { ...base('adjust', '这一块亮一点', '3'), adjust: { type: 'curves', rgb: [[0, 0], [110, 150], [255, 255]] }, area: { type: 'polygon', points: [u(0.5, 0.25), u(0.74, 0.28), u(0.72, 0.6), u(0.48, 0.55)], feather: Math.round(PW / 40), about: [{ layer: 'photo', was: [1, 0, 0, 1, 0, 0], saw: { px } }] } } },
    { op: 'set', path: 'layers/warm', data: { ...base('adjust', '整张暖一点', '5'), adjust: { type: 'tone', light: 0, contrast: 0, warm: 30, saturation: 0 } } },
    { op: 'set', path: 'layers/title', data: { ...base('text', '标题', '7'), at: u(0.5, 0.86), text: { t: '周末领养日', size: Math.round(PW / 10), weight: 700, color: '#4a2410', align: 'center', line: 1.2 }, glow: { color: '#fff4e4', blur: Math.round(PW / 90), opacity: 0.85, dx: 0, dy: 0 } } },
    { op: 'set', path: 'layers/logo', data: { ...base('picture', '角标', '8'), px: logo, of: [480, 160], at: u(0.05, 0.06), size: [Math.round(PW * 0.2), Math.round((PW * 0.2) / 3)], opacity: 0.95 } },
  ], { actor: 'agent', session: SESSION });
  return { name, id };
}
/** 工作目录里那张图现在什么样：等写进文件，照文件解开。`at([x, y])` 是那一点起 `side` 见方的平均色，`same(另一份, [x, y])` 是那一块一个点没变。 */
async function onDisk(id, name, side = 40) {
  await plugin.buffer.flush(id);
  const { w, h, data } = await decode(await readFile(at(name)));
  const cut = ([x, y]) => Buffer.concat(Array.from({ length: side }, (_, i) => Buffer.from(data.buffer, data.byteOffset + ((y + i) * w + x) * 4, side * 4)));
  const mean = (spot) => { const all = cut(spot); return [0, 1, 2].map((c) => all.reduce((sum, v, i) => sum + (i % 4 === c ? v : 0), 0) / (side * side)); };
  return { w, h, data, cut, mean, light: (spot) => { const [red, green, blue] = mean(spot); return 0.2126 * red + 0.7152 * green + 0.0722 * blue; }, same: (other, spot) => cut(spot).equals(other.cut(spot)) };
}
/** 助手改几层：`null` 是删掉。 */
/** 直接叫模块的接口。 */
const service = async (method, path, body) => (await services.get('files')(new Request(`http://service${path}`, { method, ...(body ? { body: JSON.stringify({ ...body, session: SESSION }) } : {}) }), { caller: { local: true }, signal: new AbortController().signal })).json();
const agent = (id, changes) => plugin.buffer.write(id, Object.entries(changes).map(([layer, data]) => (data ? { op: 'set', path: `layers/${layer}`, data } : { op: 'delete', path: `layers/${layer}` })), { actor: 'agent', session: SESSION });
const stored = async (id) => Object.fromEntries((await plugin.buffer.snapshot(id)).documents.map(({ path, data }) => [path.replace('layers/', ''), data]));

/* ---- HTTP ---- */

/** `mail`：信卡在路上，等它；`deaf`：会话收不到；`lose`：模块照做，回答丢了（路径里含这几个字的下一次）；`how`：账上写着这一轮是怎么交的（模块还不记这一项）。 */
const net = { offline: false, mail: null, deaf: false, lose: null, how: null };
/**
 * 扣着不给的回答：路径的结尾 → 等什么。`hold('/act')` 起，模块照做，回答等到叫它回答的那个函数才给；`/events` 是事件流。
 * `only`：请求里有这几个字的才扣。同一处最多六条连接，两条长的一直开着，再扣满四条，别的请求就都发不出去了。
 */
const held = new Map();
function hold(path, only = '') {
  let go;
  held.set(path, Object.assign(new Promise((done) => { go = done; }), { only }));
  const free = () => {
    if (held.get(path)?.free === free) held.delete(path);
    go();
  };
  held.get(path).free = free;
  return free;
}
const streams = new Set();
const opened = []; // 页面叫 Coda 打开过的地址（桥上的 window.coda.open）
const saws = []; // 页面报过「人看过了」的那几处
const reports = []; // 这一页报来的「看着哪」，一条一条
let origin;
let view = {};
// 视图外面那一半：宿主页在真客户端里做的事，这里就在同一页里做。
const HOSTING = `<script>(() => {
  const base = ORIGIN, rig = window.__rig = { errors: [], said: [] }, real = window.fetch.bind(window);
  window.addEventListener('error', (event) => rig.errors.push(String(event.message)));
  window.addEventListener('unhandledrejection', (event) => rig.errors.push(String(event.reason?.message ?? event.reason)));
  // 说过的每一句，从一开始记起：一闪的那句、名字旁的、顶上那一条。
  new MutationObserver(() => { for (const node of document.querySelectorAll('.cc-hint:not([hidden]), .cc-problem:not([hidden]) .cc-text, #ca-unsent .ca-unsent-text, [data-toast] [data-toast-body]')) { const text = node.textContent.trim(); if (text && !rig.said.includes(text)) rig.said.push(text); } }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  window.addEventListener('message', async ({ data, source }) => {
    if (source !== window || data?.codaView !== 'call') return;
    let reply;
    try { reply = await (await real(base + '/bridge', { method: 'POST', body: JSON.stringify({ method: data.method, params: data.params ?? null }) })).json(); } catch (error) { reply = { error: String(error?.message ?? error) }; }
    window.postMessage({ codaView: 'reply', id: data.id, ...reply }, '*');
  }, true);
  new EventSource(base + '/events').addEventListener('message', (event) => window.postMessage({ codaView: 'event', name: 'message', value: { message: JSON.parse(event.data), machine: 'harness' } }, '*'));
  rig.go = (value) => window.postMessage({ codaView: 'event', name: 'context', value }, '*');
})();</script>`;

async function serve(req, res) {
  const url = new URL(req.url, origin);
  const open = { 'access-control-allow-origin': '*' };
  const body = req.method === 'GET' ? null : Buffer.concat(await req.toArray());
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
    if (method === 'open') opened.push(params.url ?? params.target);
    return res.writeHead(200, { 'content-type': TYPES['.json'], ...open }).end('{"value":null}');
  }
  if (url.pathname.startsWith('/service/')) {
    if (net.offline) return res.destroy();
    if (url.pathname.endsWith('/focus') && body?.length) saws.push(...[JSON.parse(body).saw].filter(Boolean));
    if (req.method === 'POST' && url.pathname.endsWith('/focus') && body.length > 0) reports.push(JSON.parse(body));
    const [, , id, ...rest] = url.pathname.split('/');
    const gone = new AbortController();
    streams.add(res);
    res.on('close', () => { gone.abort(); streams.delete(res); });
    const answer = await services.get(id)(new Request(`http://service/${rest.join('/')}${url.search}`, { method: req.method, headers: req.headers, ...(body?.length ? { body } : {}) }), { caller: { local: true }, signal: gone.signal });
    if (url.pathname.endsWith('/events') && answer.body) {
      res.writeHead(answer.status, { ...Object.fromEntries(answer.headers), ...open });
      return relay(answer.body.pipeThrough(new TransformStream({ async transform(chunk, to) { await held.get('/events'); to.enqueue(chunk); } })), res);
    }
    for (const [path, gate] of held) if (url.pathname.endsWith(path) && String(body).includes(gate.only)) await gate;
    if (net.lose && url.pathname.includes(net.lose)) {
      net.lose = null;
      await answer.text();
      return res.writeHead(503, open).end();
    }
    if (net.how && url.pathname.endsWith('/items') && answer.ok) {
      const { items, ...more } = await answer.json();
      return res.writeHead(200, { 'content-type': TYPES['.json'], ...open }).end(JSON.stringify({ ...more, items: items.map(({ how: _how, ...one }) => ({ ...one, ...(net.how === 'none' ? {} : { how: net.how }) })) }));
    }
    res.writeHead(answer.status, { ...Object.fromEntries(answer.headers), ...open });
    return answer.body ? relay(answer.body, res) : res.end();
  }
  const file = url.pathname === '/' ? ENTRY : normalize(decodeURIComponent(url.pathname.slice('/view/'.length)));
  const content = file === ENTRY || (url.pathname.startsWith('/view/') && !file.startsWith('..')) ? await readFile(join(PLUGIN, file)).catch(() => null) : null;
  if (!content) return res.writeHead(404, open).end();
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store', ...open, ...(file === ENTRY ? { 'content-security-policy': 'sandbox allow-scripts' } : {}) });
  if (file !== ENTRY) return res.end(content);
  const page = entryHtml(content, { origin, session: SESSION, platform: IOS ? 'ios' : 'mac', args: view.opening, limits: true, state: view.kept });
  return res.end(page.replace('<head>', () => `<head><base href="${origin}/view/view/">${view.behind ? "<script>Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });</script>" : ''}${HOSTING.replace('ORIGIN', JSON.stringify(origin))}`));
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
/** 双击。两下是分两趟送进去的，机器忙时隔得太久、不算双击：只有这时才再来一遍。 */
async function twice(x, y) {
  for (let i = 0; ; i += 1) {
    await run("(window.__ups = [], window.__upping ??= (addEventListener('pointerup', (event) => window.__ups.push(event.timeStamp), true), true), null)");
    await press(x, y);
    await press(x, y);
    const [one, two] = await run('window.__ups');
    if (two - one < (IOS ? 380 : 480) || i === 4) return;
    slow.push(Math.round(two - one));
    await sleep(600);
  }
}
const slow = [];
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
const onPage = ([x, y]) => run(`(() => { const box = document.querySelector('.im-stage').getBoundingClientRect(), at = ${DESK}.camera.toScreen([${x}, ${y}]); return [box.x + at[0], box.y + at[1]]; })()`);
/** 页面上的一点在画布的哪。 */
const onPaper = ([x, y]) => run(`(() => { const box = document.querySelector('.im-stage').getBoundingClientRect(); return ${DESK}.camera.fromScreen([${x} - box.x, ${y} - box.y]); })()`);
const tapPaper = async (point) => press(...await onPage(point));
/** 字里一处有笔画的地方，画布上的。 */
const inkOf = (id) => run(`(() => { const layer = ${DESK}.layer(${JSON.stringify(id)}), { n, block: { w, h, at, data } } = ${DESK}.pieces.held(layer); let best = null, far = Infinity; for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if (data[(y * w + x) * 4 + 3] > 200) { const d = Math.hypot(x - w / 2, y - h / 2); if (d < far) { far = d; best = [x, y]; } } return [layer.at[0] + (at[0] + best[0]) * n, layer.at[1] + (at[1] + best[1]) * n]; })()`);
/** 底边的一颗；iPhone 在 ＋ 里，「请助手做」在左下。 */
async function bar(id) {
  if (IOS && id === 'ask') return click('.ca-chrome .cc-ask [data-id="ask"]');
  if (!IOS) return click(`.ca-chrome .cc-bar [data-id="${id}"]`);
  if (!(await has('.ca-chrome [data-layer="add"]'))) await click('.ca-chrome .cc-plus button', '');
  await click(`.ca-chrome [data-layer="add"] [data-id="${id}"]`);
}
const type = (text) => page.act({ type: 'text', text });
/** 点选没下过：人说一回「先不下」，往后点一下就是圆。拿着「圈一块」时叫，一页一回。 */
async function noPick() {
  if (await run('window.__noPick === true')) return;
  await tapPaper([Math.round(PW / 2), Math.round(PH / 2)]);
  await click('.im-dl:not([hidden]) [data-id="pick-close"]');
  await run("(window.__noPick = true, null)");
  await sleep(500); // 和下一下隔开，不算双击
}
/** 不缩的那一档里 `[x, y]` 起 60 见方的一块。 */
const patchOf = async ([x, y]) => {
  const tiles = [...new Set([[x, y], [x + 59, y], [x, y + 59], [x + 59, y + 59]].map((at) => JSON.stringify(at.map((v) => Math.floor(v / 1024)))))]; // 大图上可能正好跨两片
  await run(`(${DESK}.pieces.want(1, [${tiles.join()}]), null)`);
  return until('那一块到了', () => run(`(() => { const data = ${DESK}.stage.look(1, ${x}, ${y}, 60, 60); return data && [...data].join(); })()`));
};
/** 屏幕上深棕色、米白色的字占着哪一块：左上右下，页面坐标。照整页的截图数。 */
async function textBox() {
  const { decodePng } = await import('../vendor/open-artifacts/packages/image-editor/src/png.ts');
  const lines = (on) => run(`(document.querySelectorAll('.im-back').forEach((one) => { one.style.visibility = ${on} ? '' : 'hidden'; }), document.querySelectorAll('.im-edit').forEach((one) => { one.style.caretColor = ${on} ? '' : 'transparent'; }), null)`); // 描边的白底、插入点光标和米白的字一个颜色
  await lines(false);
  const { w, h, data } = await decodePng(await page.shot());
  await lines(true);
  const k = w / width;
  const [px, py] = u(0.2, 0.4); // 那行字从这儿起，窗口只圈它，别的米白的东西不算
  const [[x0, y0], [x1, y1]] = [await onPage([px - 40, py - 110]), await onPage([px + 440, py + 70])];
  let [l, t, r, b] = [w, h, 0, 0];
  for (let y = Math.max(0, Math.round(y0 * k)); y < Math.min(h, y1 * k); y += 1) for (let x = Math.max(0, Math.round(x0 * k)); x < Math.min(w, x1 * k); x += 1) {
    const i = (y * w + x) * 4;
    const [red, green, blue] = [data[i], data[i + 1], data[i + 2]];
    if (Math.hypot(red - 0x4a, green - 0x24, blue - 0x10) > 40 && Math.hypot(red - 0xff, green - 0xf6, blue - 0xe6) > 12) continue;
    [l, t, r, b] = [Math.min(l, x), Math.min(t, y), Math.max(r, x), Math.max(b, y)];
  }
  return [l / k, t / k, r / k, b / k];
}

/** 整页重新打开 `name`。 */
async function visit(name, { image = true, opening = { path: name } } = {}) {
  if (page) await leave();
  view = { opening, kept: null };
  page = await browser.open(`${origin}/`);
  await until('编辑器挂上了', () => page.evaluate(image ? `Boolean(window.__codaArtifacts?.desk?.stage)` : 'Boolean(document.querySelector(".ca-chrome .cc-tr"))'), 30_000);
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

/** 假装键盘上来、下去：只改看得见的高。 */
const KEYS = 336; // iPhone 竖着的中文键盘连候选那一排
const keyboard = (on) => run(`(() => { if (${on}) { Object.defineProperty(visualViewport, 'height', { configurable: true, get: () => innerHeight - ${KEYS} }); } else delete visualViewport.height; visualViewport.dispatchEvent(new Event('resize')); return null; })()`);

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
/** 光标在哪个输入框里，里面写着什么；不在输入框里是 null。 */
const field = `(() => { let node = document.activeElement; while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement; return node?.tagName === 'TEXTAREA' ? node.value : null; })()`;
/** 选着的那处说一句：`send` 直接发给助手（回答连条目编号一起），不然先记下。 */
async function say(words, send = false, from = '.cc-pop') {
  await click(`.ca-chrome ${from} button`, '说一句');
  await until('留话框里有光标', async () => (await run(field)) === '');
  await type(words);
  await until('字写进去了', async () => (await run(field)) === words);
  const letters = told.length;
  await click(send ? '[data-cds-part=send]' : 'button', send ? '' : '先记下');
  if (send) await until('发出去了', () => told.length > letters);
  const saved = await until('存下了', async () => (await threads()).find((one) => one.text === words));
  return send ? { ...saved, item: itemsIn(told.at(-1))[0], letter: await learnt(plugin.comments, (await plugin.buffer.open({ session: SESSION, path: view.opening.path })).id, told.at(-1), SESSION) } : saved;
}
/** 圈着的时候「说一句」在哪：iPhone 上和撤销一排，不贴着圈。 */
const BY_RING = IOS ? '.cc-beside' : '.cc-pop';
const hint = async () => (await each('.ca-chrome .cc-hint')).join();
/** 那一句看得见：两头和中间都没被别的盖着。它平时不接手，量的这一下先接着。 */
const hintSeen = () => run("(() => { const node = document.querySelector('.ca-chrome .cc-hint'), { x, y, width, height } = node.getBoundingClientRect(), was = node.style.pointerEvents; node.style.pointerEvents = 'auto'; const seen = [0.1, 0.5, 0.9].every((k) => node.contains(document.elementFromPoint(x + width * k, y + height / 2))); node.style.pointerEvents = was; return seen; })()");
/** 下一步撤什么、重做什么，页面上的。 */
const tops = async () => { const { undo, redo } = await run(`${DESK}.layers.steps()`); return [undo?.say ?? null, redo?.say ?? null]; };
/** 说过的，从 `clear` 以后算起。 */
const said = (clear = false) => run(`(() => { const all = [...window.__rig.said]; if (${clear}) window.__rig.said.length = 0; return all; })()`);
/** 「这一层」里每一行都一行排得下：名字、数、选项里的字不折，互不压着。 */
async function oneLine(what) {
  const rows = await each('[data-tune-panel] .cds-tune-field:not(:has(.cds-tune-swatches))', `(field) => {
    // 只量字，不量包着它的框。
    const words = (node) => { const all = [], walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT); while (walk.nextNode()) { const range = document.createRange(); range.selectNodeContents(walk.currentNode); all.push(...[...range.getClientRects()].filter((one) => one.width > 1)); } return all; };
    const folded = (node) => { const tops = words(node).map((one) => one.top); return Math.max(...tops) - Math.min(...tops) > 8; };
    const box = (one) => field.querySelector(one)?.getBoundingClientRect(), [value, track, segments] = ['.cds-tune-value', '.cds-tune-slider', '.cds-tune-segments'].map(box);
    const name = Math.max(...words(field.querySelector('.cds-tune-label')).map((one) => one.right)), next = value ?? segments;
    return [field.textContent, [
      ...[...field.querySelectorAll('.cds-tune-label, .cds-tune-value, .cds-tune-segments > *')].filter(folded).map((one) => '折行：' + one.textContent),
      ...(next && name + 4 > next.left ? ['挤着下一样'] : []),
      ...(value && track && value.right > track.left ? ['数压着拨杆'] : []),
    ]]; }`);
  assert.ok(rows.length > 0, `${what}：一行都没有`);
  assert.deepEqual(rows.filter(([, wrong]) => wrong.length > 0), [], what);
}
/** 正开着的输入框里写着什么；没开着是 `null`。 */
const typed = () => run("document.querySelector('.im-edit:not([data-done])')?.value ?? null");
/** 双击一行字，等输入框开了。 */
async function retype(layer) {
  await twice(...await onPage(await inkOf(layer)));
  await until('输入框开了', async () => (await typed()) !== null);
}
const escape = () => run("(document.querySelector('.im-edit:not([data-done])').dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' })), null)");
/** 页面要走了的那个信号。回答这时客户端里存着的底。 */
async function leaving() {
  await run("(window.dispatchEvent(new Event('pagehide')), null)");
  await sleep(200);
  return view.kept;
}
/**
 * 藏起来、露出来。`page`：页面自己知道；`client`：页面自己不知道，宿主说一声。
 */
const TURN = `(yes, how) => { const gone = () => document.documentElement.hasAttribute('data-ca-away');
  if (how === 'client') return new Promise((done) => { addEventListener('openartifacts:away', () => done(gone()), { once: true }); window.postMessage({ codaView: 'event', name: 'visibility', value: yes }, '*'); });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (yes ? 'visible' : 'hidden') });
  document.dispatchEvent(new Event('visibilitychange'));
  return gone(); }`;
const TAB = IOS ? 'client' : 'page';
const show = (yes, how = TAB) => run(`(${TURN})(${yes}, '${how}')`);
/** 页面没了，过后带着留的底重开。`between`：中间这段时间别处做了什么；`bye`：怎么没的，回答留的底。 */
async function reborn(name, between = async () => {}, bye = leaving) {
  const kept = await bye();
  await leave();
  if (WEBKIT) await browser.open(`${origin}/none`); // 那边关不掉一页，只能换成空的：不然旧的那页还在接着交
  net.offline = false;
  await between();
  view = { opening: { path: name }, kept };
  page = await browser.open(`${origin}/`);
  await until('编辑器挂上了', () => page.evaluate(`Boolean(window.__codaArtifacts?.desk?.stage)`), 30_000);
  await settled();
}
/** 拖一张小标进来。 */
const giveLogo = () => run(`(() => { const data = new DataTransfer(), box = document.querySelector('#root').getBoundingClientRect(); data.items.add(new File([Uint8Array.from(atob('${LOGO.toString('base64')}'), (c) => c.charCodeAt(0))], '小标.png', { type: 'image/png' }));
  document.querySelector('.im-stage').dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 })); return null; })()`);
/** 手上的都有了准话，画面也画好了。 */
const landed = async () => { await until('手上的都写成了', () => run(`${DESK}.layers.caughtUp()`)); await settled(); };
/** 画面滑到头了：手机上拿起、放下「圈一块」，画面要让一下。 */
async function still() {
  let last = '';
  await until('画面停稳了', async () => {
    const now = JSON.stringify(await run(`${DESK}.camera.get()`)), same = now === last;
    last = now;
    return same;
  });
}
const near = (a, b, slack, what) => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) <= slack, `${what}：${a.map(Math.round)} 离 ${b.map(Math.round)} 太远`);

const STEPS = [
  {
    id: 'open', title: '打开：名字、图层都在，宽的时候图层停在右边；普通照片不开图层',
    async run() {
      const { name } = await layered(`小猫${EXT}`);
      await visit(name);
      assert.equal((await each('.ca-chrome .cc-tl'))[0].trim().startsWith('小猫'), true);
      assert.deepEqual(Object.keys(await docs()).sort(), ['canvas', 'face', 'logo', 'photo', 'title', 'warm']);
      assert.equal(await has('.im-layers'), !IOS && width >= 900);
      assert.ok((await run(`${DESK}.stage.facts()`)).drawn > 0);
      await shot('打开');
      await writeFile(at(`普通${EXT}`), PHOTO);
      await visit(`普通${EXT}`, { opening: { file: { name: `普通${EXT}`, path: at(`普通${EXT}`), writable: true } } }); // Coda 文件菜单里「在 Artifacts 中打开」交来的样子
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
      const exact = KIND === 'png'; // 拿 JPG 当底图时，存进去本来就差一点，只看平均差多少
      const file = await readFile(at(name));
      const { data } = exact ? await (await import('../vendor/open-artifacts/packages/image-editor/src/png.ts')).decodePng(file) : await decode(file);
      const [w, h] = [Math.min(PW, 700), Math.min(PH, 600)];
      const [left, top] = [PW - w, PH - h];
      await run(`(${DESK}.pieces.want(1, [[0, 0], [1, 0], [0, 1], [1, 1]].filter(([x, y]) => x * 1024 < ${PW} && y * 1024 < ${PH})), null)`);
      const got = Buffer.from(await until('那一块的像素到齐', () => run(`(() => { const data = ${DESK}.stage.look(1, ${left}, ${top}, ${w}, ${h}); if (!data || !['title', 'logo'].every((id) => ${DESK}.pieces.held(${DESK}.layer(id))?.n === 1)) return null; let out = ''; for (let i = 0; i < data.length; i += 32768) out += String.fromCharCode(...data.subarray(i, i + 32768)); return btoa(out); })()`)), 'base64');
      let [off, far] = [0, 0];
      for (let y = 0; y < h; y += 1) for (let x = 0; x < w * 4; x += 1) {
        const gap = Math.abs(got[y * w * 4 + x] - data[((top + y) * PW + left) * 4 + x]);
        off += gap > 0;
        far += gap;
      }
      if (exact) assert.equal(off, 0, `有 ${off} 个数不一样`);
      else assert.ok(far / got.length < 3, `平均差 ${far / got.length}`);
      return `${w}×${h}，${got.length} 个数${exact ? '' : `，平均差 ${(far / got.length).toFixed(2)}`}`;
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
        await twice(...middle);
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
    id: 'bottom', title: '底边一排：次序，窄了怎么收，一颗都不少、不溢出',
    async run() {
      const { name } = await layered();
      await visit(name);
      const ids = () => each(IOS ? '.ca-chrome [data-layer="add"] [data-id]' : '.ca-chrome .cc-bar [data-id]', '(node) => node.dataset.id').then((all) => all.filter((id) => id !== 'tuck')); // 「收起」是外框的
      if (IOS) {
        await click('.ca-chrome .cc-plus button', '');
        await until('＋ 开了', () => has('.ca-chrome [data-layer="add"]'));
        await shot('加号');
        assert.deepEqual(await ids(), ['add-text', 'add-image', 'area', 'crop', 'layers', 'undo', 'redo', 'fit']);
      } else assert.deepEqual(await ids(), ['ask', 'add-text', 'add-image', 'area', 'crop', 'layers', 'undo', 'redo', 'out', 'fit', 'in']);
      if (IOS || WEBKIT) return;
      if (await has('.im-layers')) await bar('layers');
      const seen = [];
      for (const wide of [880, 700, 660, 620, 600, 599, 400, 320]) {
        await page.act({ type: 'size', x: wide, y: height });
        await sleep(350);
        const { over, out } = await run("(() => { const bar = document.querySelector('.ca-chrome .cc-bar'), box = bar.getBoundingClientRect(); return { over: bar.scrollWidth - bar.clientWidth, out: box.left < 0 || box.right > innerWidth }; })()");
        assert.ok(over <= 0 && !out, `${wide} 宽时底边溢出`);
        const now = await ids();
        assert.ok(now.includes('ask') && now.includes('area'), `${wide} 宽时少了：${now.join()}`);
        if (!['crop', 'layers', 'fit'].every((id) => now.includes(id))) {
          await click('.ca-chrome .cc-bar [data-opens="more"]');
          const more = await until('⋯ 开了', async () => { const all = await each('.ca-chrome [data-layer="more"] [data-id]', '(node) => node.dataset.id'); return all.length > 0 && all; });
          assert.ok(['crop', 'layers', 'fit'].every((id) => now.includes(id) || more.includes(id)), `${wide} 宽时哪儿都没有：${more.join()}`);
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
    id: 'near', title: '一直开着的那张卡片（外框的 `near`，拿一张空的试）：停在底边上面，让开指的地方；点画面、换选不收；Esc、开了别的层、又来一张才收；键盘上来让到上面',
    async run() {
      const { name } = await layered();
      await visit(name);
      const box = (selector) => each(selector, '(node) => { const { x, y, width, height } = node.getBoundingClientRect(); return [x, y, width, height]; }').then(([one]) => one);
      const card = async () => { let last = ''; return until('卡片停稳了', async () => { const now = await box('.ca-chrome .cc-near'); const same = now && JSON.stringify(now) === last; last = JSON.stringify(now); return same && now; }); };
      const open = () => has('.ca-chrome .cc-near');
      const closed = () => run('window.__closed');
      const apart = (a, b) => a[0] >= b[0] + b[2] || b[0] >= a[0] + a[2] || a[1] >= b[1] + b[3] || b[1] >= a[1] + a[3];
      const put = (tall) => run(`(window.__closed = 0, window.__avoid = [], window.__near = __codaArtifacts.chrome.near({
        stays: true, tall: 340, anchor: () => null, avoid: () => window.__avoid, closed: () => { window.__closed += 1; },
        content: (host) => { const card = document.createElement('div'); card.id = 'blank'; card.style.cssText = 'box-sizing: border-box; width: ${IOS ? 'auto' : '428px'}; height: ${tall}px; max-height: var(--ca-near-room); overflow: auto; padding: 12px'; card.innerHTML = '<input>'; host.append(card); return () => card.remove(); },
      }), null)`);

      await put(600);
      let at = await card();
      if (IOS) {
        near([at[0], at[0] + at[2]], [0, width], 1, '占满一行');
        assert.ok(at[3] <= height * 0.6 + 1 && Math.abs(at[1] + at[3] - height) < 1, `从底下升起，不过六成：${at}`);
      } else {
        assert.equal(at[3], 340);
        assert.ok(apart(at, await box('.ca-chrome .cc-bar')), '不压底边那条');
        assert.ok((await box('.ca-chrome .cc-bar'))[1] - (at[1] + at[3]) < 24, '挨着底边那条');
        await run(`(window.__avoid = [{ x: ${at[0] + 60}, y: ${at[1] + 200}, w: 300, h: 60 }], __codaArtifacts.chrome.moved(), null)`);
        const moved = await card();
        assert.ok(apart(moved, [at[0] + 60, at[1] + 200, 300, 60]), `让开指的地方：${moved}`);
        await run('(window.__avoid = [], __codaArtifacts.chrome.hint("闪一下的一句"), null)');
        assert.ok(apart(await card(), await box('.ca-chrome .cc-hint')), '闪一下的那句让着它');
      }
      await shot('空卡片');

      // 点画面选一样、换选另一样、点空处：都不收，选中的跟着换。
      await tapPaper(u(0.12, 0.1));
      await until('选中了角标', () => run(`${DESK}.hand.get().picked?.id === 'logo'`));
      await tapPaper(u(0.5, 0.05));
      await until('换成别的一层', () => run(`${DESK}.hand.get().picked?.id !== 'logo'`));
      assert.deepEqual([await open(), await closed()], [true, 0]);
      assert.equal(await has('.ca-chrome .cc-pop'), false, '它开着时选中条不出来');

      // Esc 收，告诉它一声；自己收的不用告诉。
      await run('(document.activeElement?.blur?.(), null)');
      if (!(WEBKIT && IOS)) await page.act({ type: 'key', key: 'Escape' });
      else await run('(__codaArtifacts.chrome.close(), null)');
      await until('收了', async () => !(await open()) && (await closed()) === 1);
      await put(200);
      await card();
      await run('(window.__near(), null)');
      assert.deepEqual([await open(), await closed()], [false, 0]);

      // 开了别的一层先收它；反过来也一样。
      await put(200);
      await card();
      await click('.ca-chrome .cc-name');
      await until('名字那一层开着，它收了', async () => (await has('.ca-chrome [data-layer="name"]')) && !(await open()) && (await closed()) === 1);
      await put(200);
      await until('它开着，那一层收了', async () => (await open()) && !(await has('.ca-chrome [data-layer="name"]')));

      // 又来一张平常的：高度、宽度不沾它的，点旁边照旧收。
      await run(`(__codaArtifacts.chrome.near({ anchor: () => null, closed: () => { window.__other = 1; }, content: (host) => { const one = document.createElement('div'); one.style.height = '80px'; host.append(one); return () => one.remove(); } }), null)`);
      at = await card();
      assert.equal(await closed(), 1);
      assert.deepEqual(await run(`(() => { const { style, className } = document.querySelector('.ca-chrome .cc-near'); return [style.maxHeight, style.getPropertyValue('--ca-near-room'), className]; })()`), ['', '', 'cc-float cc-near']);
      if (!IOS) assert.ok(at[2] === 288 && at[1] < 100, `平常的没有东西可贴，照旧停右上：${at}`);
      await tapPaper(u(0.3, 0.4));
      await until('点旁边收了', async () => (await run('window.__other')) === 1 && !(await open()));

      if (IOS) {
        await put(600);
        const before = await card();
        await keyboard(true);
        const now = await until('让到键盘上面', async () => { const one = await card(); return one[1] + one[3] <= height - KEYS + 1 && one; });
        assert.ok(now[1] >= 59, `顶上还留着：${now}`);
        await shot('空卡片，键盘上来');
        await keyboard(false);
        await until('键盘下去，回到原处', async () => JSON.stringify(await card()) === JSON.stringify(before));
      }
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
    id: 'over', title: '放到一层的紧上面：先后一样的、写到顶的，页面先画的次序就是文件里的，回来以后不跳',
    async run() {
      const NINES = '9'.repeat(400);
      const orders = async (all) => Object.fromEntries(Object.entries(all).filter(([one, data]) => one !== 'photo' && data?.place).map(([one, { place }]) => [one, place.ord]));
      /** 动一下手：模块的回答和事件都扣着，看页面先画成什么；放开以后还得是它。回答动手以后各层的先后。 */
      const same = async (id, act) => {
        const before = JSON.stringify(await orders(await stored(id)));
        await run('(window.__orders = [], window.__rows?.disconnect(), window.__rows = new MutationObserver(() => { const now = [...document.querySelectorAll(".im-row")].map((row) => row.dataset.layerId).join(); if (now && now !== window.__orders.at(-1)) window.__orders.push(now); }), window.__rows.observe(document.body, { childList: true, subtree: true }), null)');
        const frees = [hold('/act'), hold('/events')];
        await act();
        const wrote = await until('模块写了', async () => { const now = await orders(await stored(id)); return JSON.stringify(now) !== before && now; });
        const drawn = await until('页面先画了', async () => { const now = await orders(await docs()); return JSON.stringify(now) !== before && now; });
        assert.deepEqual(drawn, wrote, '页面先画的和文件里的');
        const rows = async () => (await each('.im-row', '(row) => row.dataset.layerId')).join();
        const first = [...Object.keys(wrote).sort((a, b) => (wrote[a] < wrote[b] ? 1 : wrote[a] > wrote[b] ? -1 : a < b ? 1 : -1)), 'photo'].join();
        const open = await has('.im-row'); // 手机上图层那一层在画布上点一下就收了
        if (open) await until('图层栏也先列好了', async () => (await rows()) === first);
        await run('(window.__orders.length = 0, null)');
        for (const free of frees) free();
        await settled();
        await sleep(400);
        assert.deepEqual(await orders(await docs()), wrote, '回来以后还是它');
        if (open) assert.equal(await rows(), first);
        assert.ok((await run('window.__orders')).every((one) => one === first), '图层栏没有跳过');
        return wrote;
      };
      const spot = async (one) => (await each(`.im-row[data-layer-id="${one}"] .im-grip`, '(node) => { const r = node.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }'))[0];
      const drag = async (one, over) => {
        await sleep(300);
        const [from, to] = [await spot(one), await spot(over)];
        await stroke(IOS ? line(from, [to[0], to[1] - 12]) : [from, [to[0], to[1] - 12]]);
      };
      const { name, id } = await layered();
      const put = (ords) => plugin.buffer.write(id, Object.entries(ords).map(([one, ord]) => ({ op: 'update', path: `layers/${one}`, patch: { place: { ord } } })), { actor: 'agent', session: SESSION });
      const listed = (order) => until('列成这样', async () => (await each('.im-row', '(row) => row.dataset.layerId')).join() === order);
      await put({ face: '5', title: '5', warm: '5', logo: '8' });
      await visit(name);
      if (!(await has('.im-layers'))) await bar('layers');
      await listed('logo,warm,title,face,photo');
      // 夹在两层一样的中间：上面的跟着让开。
      const tied = await same(id, () => drag('logo', 'face'));
      await listed('warm,title,logo,face,photo');
      assert.ok(tied.face < tied.logo && tied.logo < tied.title && tied.title < tied.warm, JSON.stringify(tied));
      // 最上面的写到顶了：再加一层，整摞重新编号。
      await put({ face: '3', logo: '4', title: '5', warm: NINES });
      await listed('warm,title,logo,face,photo');
      if (IOS) await click('.ca-chrome [data-id="close-block"]', '');
      const full = await same(id, async () => {
        await bar('add-text');
        await until('拿着字', () => run(`${DESK}.hand.get().tool === 'text'`));
        await tapPaper(u(0.2, 0.4));
        await until('输入框开了', () => run("document.activeElement?.classList.contains('im-edit') ?? false"));
        await type('最上面');
        await tapPaper(u(0.05, 0.65));
      });
      assert.equal(Object.keys(full).length, 5);
      assert.ok(Object.values(full).every((ord) => ord.length < 5), JSON.stringify(full).slice(0, 300));
      const [added] = Object.keys(full).filter((one) => !['face', 'logo', 'title', 'warm'].includes(one));
      assert.deepEqual(Object.keys(full).sort((a, b) => (full[a] < full[b] ? -1 : 1)), ['face', 'logo', 'title', 'warm', added]);
      await shot('紧上面');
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
        // 拖一层松手四角就回来，划动画面才一直藏着；藏着时点原图只叫它们回来，选中的不放。
        const away = () => run('window.__codaArtifacts.chrome.state.get().away');
        await until('拖完四角在', async () => !(await away()));
        assert.equal(await picked(), 'title');
        await stroke(line(await onPage(u(0.5, 0.12)), await onPage(u(0.5, 0.2))));
        await until('划动画面，四角藏了', away);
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
    id: 'type', title: '加字、改字：原处打，和画上去的叠得上；点别处、Esc 算完；输入法没定的不算；删空就是删掉；一样一步，撤得回',
    async run() {
      const { name, id } = await layered();
      await visit(name);
      const field = (code) => run(`(() => { const box = document.querySelector('.im-edit:not([data-done])'); return ${code}; })()`);
      const opened = () => until('输入框开了，光标在里面', () => field('box !== null && document.activeElement === box'));
      const closed = () => until('输入框收了', async () => !(await has('.im-edit')), 12_000);
      const picked = () => run(`${DESK}.hand.get().picked?.id ?? null`);
      // 加一行。
      await bar('add-text');
      await until('拿着字', () => run(`${DESK}.hand.get().tool === 'text'`));
      await tapPaper(u(0.2, 0.4));
      await opened();
      const before = await run(`${DESK}.camera.get()`);
      await type('你好小猫');
      await until('宽了', () => field('box.offsetWidth > 100'));
      if (IOS) {
        const seen = await field('(() => { const { x, y, width, height } = box.getBoundingClientRect(); return { size: parseFloat(getComputedStyle(box).fontSize), top: y, bottom: y + height, x, right: x + width }; })()');
        assert.ok(seen.size >= 16.9, `字只有 ${seen.size}`);
        assert.ok(seen.top > 40 && seen.bottom < height * 0.5, `键盘上来会挡住：${JSON.stringify(seen)}`);
      }
      await sleep(500);
      await shot('加字');
      assert.equal((await run(`${DESK}.layers.steps()`)).undo, null, '还没打完，不算一步');
      await tapPaper(IOS ? u(0.05, 0.9) : u(0.9, 0.1)); // 手机上正放大着，右边在屏幕外
      await until('加上了', async () => Object.keys(await stored(id)).length === 7);
      const [added, made] = Object.entries(await stored(id)).find(([key]) => key.startsWith('text-'));
      assert.deepEqual([made.text.t, made.name, made.by], ['你好小猫', '你好小猫', 'person']);
      assert.equal(await picked(), added, '点别处只是打完，选着的还是它');
      await closed();
      await until('镜头回到原来', async () => { const now = await run(`${DESK}.camera.get()`); return now.fitted && Math.abs(now.zoom - before.zoom) < (IOS ? 9 : 0.001); });
      await settled();
      // 双击改：输入框里的字和画上去的差不到一点。
      const ink = await inkOf(added);
      const [px, py] = await onPage(ink);
      await run(`(${DESK}.hold({}), null)`); // 贴着的那一条也是黑字
      await sleep(500);
      const inked = await textBox();
      const papered = [...await onPaper(inked.slice(0, 2)), ...await onPaper(inked.slice(2))];
      await twice(px, py);
      await opened();
      await sleep(400);
      // 输入框里的字和画上去的叠得上：手机上打字时镜头挪了、放大了，打字前量的先换成画布上的数，再按现在的镜头放回来。
      const typed = await textBox();
      const [l, t] = await onPage(papered.slice(0, 2)), [r, b] = await onPage(papered.slice(2));
      near(typed.slice(0, 2), [l, t], 1.5, '左上角叠得上');
      near(typed.slice(2), [r, b], 1.5, '右下角叠得上');
      await field('(box.setSelectionRange(box.value.length, box.value.length), null)');
      await type('来了');
      const key = (more) => field(`box.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...${JSON.stringify(more)} }))`);
      assert.equal(await key({ key: 'Escape', isComposing: true }), true, '输入法里的 Esc 归输入法');
      assert.equal(await key({ key: 'Enter', metaKey: true, isComposing: true }), true);
      await opened();
      await shot('改字');
      await key({ key: 'Escape' });
      await until('改了', async () => (await stored(id))[added].text.t === '你好小猫来了');
      assert.equal((await stored(id))[added].name, '你好小猫来了', '名字跟着字走');
      await closed();
      // 没变的不算一步。
      const { undo } = await run(`${DESK}.layers.steps()`);
      await twice(px, py);
      await opened();
      await key({ key: 'Escape' });
      await closed();
      assert.deepEqual((await run(`${DESK}.layers.steps()`)).undo, undo);
      // 删空就是删掉；撤回来，再撤是原来的字，再撤就没有这一层了。
      await twice(px, py);
      await opened();
      await field('(box.select(), null)');
      if (WEBKIT) await field("(box.value = '', box.dispatchEvent(new InputEvent('input', { bubbles: true })), null)");
      else await page.act({ type: 'key', key: 'Backspace' });
      await until('空了', () => field("box.value === ''"));
      await key({ key: 'Escape' });
      await until('删了', async () => !(added in await stored(id)));
      const undoOnce = async (what, done) => {
        await until('撤得了', () => run(`${DESK}.layers.steps().undo !== null`));
        await run(`(${DESK}.undo(), null)`);
        await until(what, done);
      };
      await undoOnce('回来了', async () => (await stored(id))[added]?.text.t === '你好小猫来了');
      await undoOnce('字也回来了', async () => (await stored(id))[added]?.text.t === '你好小猫');
      await undoOnce('没加过', async () => !(added in await stored(id)));
      // 新加的没写字，当没加。
      await bar('add-text');
      await tapPaper(u(0.3, 0.3));
      await opened();
      await key({ key: 'Escape' });
      await closed();
      assert.equal(Object.keys(await stored(id)).length, 6);
    },
  },
  {
    id: 'steps', title: '按步撤销：连按三次退到头、再重做回来，画面和栈顶那句都对；助手后来改的不动，正撞上的说清楚、下一次退更早的；刷新以后还退得回去',
    async run() {
      const { name, id } = await layered();
      await visit(name);
      const press3 = async (way) => { for (let i = 0; i < 3; i += 1) { await until('按得动', () => run(`${DESK}.steps().${way}`)); await bar(way); } };
      const at = async () => [await drawnNow(), await stored(id)];
      const marks = [await at()];
      for (const action of [{ do: 'move', layer: 'title', to: u(0.45, 0.6) }, { do: 'set', layer: 'title', set: { 'text.t': '周日领养日' } }, { do: 'remove', layer: 'logo' }]) {
        await run(`(${DESK}.act(${JSON.stringify(action)}), null)`);
        await landed();
        marks.push(await at());
      }
      const SAYS = ['挪了「标题」', '改了「标题」的字', '删了「角标」'];
      const is = async (n) => {
        await until(`到第 ${n} 步`, async () => JSON.stringify(await tops()) === JSON.stringify([SAYS[n - 1] ?? null, SAYS[n] ?? null]));
        await landed();
        const [drawn, docs] = await at();
        assert.deepEqual(docs, marks[n][1], `第 ${n} 步的图层`);
        assert.equal(drawn, marks[n][0], `第 ${n} 步的画面`);
      };
      await is(3);
      await press3('undo');
      await is(0);
      await press3('redo');
      await is(3);
      for (const n of [2, 1, 0]) { await bar('undo'); await is(n); }
      for (const n of [1, 2, 3]) { await bar('redo'); await is(n); }
      // 版本列表上，撤了又重做的说得出。
      const says = (await tool('versions', { file: name })).versions.map((one) => one.say ?? '').join('｜');
      assert.match(says, /重做了：删了「角标」/, says);

      // 自己挪了，助手接着改了它的字：退回去的只有位置。
      await bar('undo'); // 角标回来
      await is(2);
      const { at: where } = (await stored(id)).title;
      await run(`(${DESK}.act({ do: 'move', layer: 'title', to: ${JSON.stringify(u(0.5, 0.4))} }), null)`);
      await landed();
      const helps = async (layer, patch) => {
        const ifMatch = (await tool('read', { file: name })).layers.find((one) => one.id === layer).hash;
        const wrote = await tool('write', { file: name, writes: [{ op: 'update', path: `layers/${layer}`, ifMatch, patch }] });
        assert.equal(wrote.written, true, JSON.stringify(wrote));
      };
      await helps('title', { text: { t: '助手改的字' } });
      await until('助手改的到了', () => run(`${DESK}.layer('title').text.t === '助手改的字'`));
      await landed();
      assert.equal((await tops())[0], '挪了「标题」');
      await bar('undo');
      await until('位置回去', async () => JSON.stringify((await stored(id)).title.at) === JSON.stringify(where));
      assert.equal((await stored(id)).title.text.t, '助手改的字', '助手的字还在');
      await landed();
      // 再往前一步正是改字：助手改过了，说清楚没退成，文件不动；下一次按退更早的（挪标题）。
      assert.equal((await tops())[0], '改了「标题」的字');
      const before = await stored(id);
      await bar('undo');
      await until('说清楚没退成', async () => /撤不了：助手后来又改过「标题」的字/.test(await hint()));
      assert.ok(await hintSeen(), '那一句被别的盖住了');
      await shot('撤不了');
      await until('栈往前走', async () => (await tops())[0] === '挪了「标题」');
      assert.deepEqual(await stored(id), before);
      await bar('undo');
      await until('退了更早的一步', async () => JSON.stringify((await stored(id)).title.at) === JSON.stringify(marks[0][1].title.at));
      assert.equal((await stored(id)).title.text.t, '助手改的字');
      await until('没得撤了', async () => (await tops())[0] === null);
      // 整层没退成的说得出是哪几样。
      await landed();
      await run(`(${DESK}.act({ do: 'add', layer: 'text-mine', data: { kind: 'text', name: '副标题', at: ${JSON.stringify(u(0.5, 0.2))}, text: { t: '副标题', size: ${Math.round(PW / 20)}, weight: 400, color: '#ffffff', align: 'center', line: 1.2 } } }), null)`);
      await landed();
      await helps('text-mine', { at: u(0.4, 0.2), text: { color: '#c8322b' } });
      await until('助手改的到了', () => run(`${DESK}.layer('text-mine').text.color === '#c8322b'`));
      await landed();
      await bar('undo');
      await until('说得出哪几样', async () => /撤不了：助手后来又改过「副标题」的(位置、颜色|颜色、位置)/.test(await hint()));
      assert.ok((await stored(id))['text-mine'], '那一层还在');

      // 刷新页面，还退得回去。
      await landed();
      await run(`(${DESK}.act({ do: 'hide', layer: 'logo', hidden: true }), ${DESK}.act({ do: 'move', layer: 'text-mine', to: ${JSON.stringify(u(0.3, 0.3))} }), null)`);
      await landed();
      const { kept } = view;
      await leave();
      view = { opening: { path: name }, kept };
      page = await browser.open(`${origin}/`);
      await until('编辑器挂上了', () => page.evaluate(`Boolean(window.__codaArtifacts?.desk?.stage)`), 30_000);
      await until('还记得上一步', async () => (await tops())[0] === '挪了「副标题」');
      await landed();
      await bar('undo');
      await until('位置回去', async () => JSON.stringify((await stored(id))['text-mine'].at) === JSON.stringify(u(0.4, 0.2)));
      await until('下一步是藏角标', async () => JSON.stringify(await tops()) === JSON.stringify(['藏了「角标」', '挪了「副标题」']));
      await bar('undo');
      await until('角标放出来', async () => !(await stored(id)).logo.hidden);
      return says;
    },
  },
  {
    id: 'pull', title: '拖角放大缩小：对面那个角钉住，松手一步；删一层、撤销；照片删不掉说一句',
    async run() {
      const { name, id } = await layered();
      await visit(name);
      const pick = async (one) => { await run(`(${DESK}.hold({ picked: { id: '${one}', p: null } }), null)`); await sleep(500); };
      const box = (one) => run(`${DESK}.sight.box(${DESK}.docs(), '${one}')`);
      for (const [one, by] of [['logo', IOS ? 30 : 90], ['title', IOS ? -40 : -80]]) {
        await pick(one);
        const grabs = await run("[...document.querySelectorAll('.im-grab')].map((node) => { const { x, y, width } = node.getBoundingClientRect(); return [x + width / 2, y + width / 2]; })");
        assert.equal(grabs.length, 4);
        const [was, whole] = [await box(one), JSON.stringify((await stored(id))[one])];
        const [x, y] = grabs[2];
        await stroke(IOS ? line([x, y], [x + by, y + by / 3]) : [[x, y], [x + by, y + by / 3]]);
        await until('大小变了', async () => { const now = (await stored(id))[one]; return one === 'title' ? now.text.size < Math.round(PW / 10) - 5 : now.size[0] > PW * 0.2 + 20; });
        await settled();
        const now = await box(one);
        near(now.slice(0, 2), was.slice(0, 2), one === 'title' ? 4 : 1, `「${one}」左上角钉住`);
        assert.ok(Math.abs((now[2] - now[0]) / (now[3] - now[1]) - (was[2] - was[0]) / (was[3] - was[1])) < 0.1, '不变形');
        if (IOS) await until('四角又回来了', () => run('!window.__codaArtifacts.chrome.state.get().away'));
        await shot(`拖角-${one}`);
        await until('撤得了', () => run(`${DESK}.layers.steps().undo !== null`));
        await run(`(${DESK}.undo(), null)`);
        await until('撤一次就回去', async () => JSON.stringify((await stored(id))[one]) === whole);
        near((await box(one)).slice(0, 2), was.slice(0, 2), 3, '框也回去'); // 照手上最细的那一份量，差一两点
      }
      await pick('logo');
      await click('.ca-chrome .cc-pop [data-id="remove"]');
      await until('删了', async () => !('logo' in await stored(id)));
      await until('撤得了', () => run(`${DESK}.layers.steps().undo !== null`));
      await run(`(${DESK}.undo(), null)`);
      await until('回来了', async () => 'logo' in await stored(id));
      await run(`(${DESK}.remove('photo'), null)`);
      await until('说一句', async () => (await each('.ca-chrome .cc-hint')).join().includes('照片删不掉'));
    },
  },
  {
    id: 'tight', title: '小图夹在两行字中间：选中条不压着它；四个角都露着、抓得到，抓的就是那个角；点两下字是改字，按不到条上',
    async run() {
      const { name, id } = await layered();
      const { logo, title } = await stored(id);
      const line2 = (called, t, at) => ({ ...title, name: called, at, text: { ...title.text, t, size: Math.round(PW * 0.05) } });
      await agent(id, { logo: { ...logo, at: u(0.4, 0.422), size: [Math.round(PW * 0.2), Math.round(PH * 0.178)] }, title: line2('上行', '周末领养日上行字', u(0.5, 0.267)), low: line2('下行', '周末领养日下行字', u(0.5, 0.689)) });
      await visit(name);
      await settled();
      const pop = () => each('.ca-chrome .cc-pop', '(node) => { const { left, top, right, bottom } = node.getBoundingClientRect(); return [left, top, right, bottom]; }').then(([one]) => one);
      const steady = async () => { let last = ''; return until('选中条停稳了', async () => { const now = JSON.stringify(await pop()); const same = now && now === last; last = now; await sleep(60); return same && JSON.parse(now); }); };
      const boxOf = async (one) => { const [l, t, r, b] = await run(`${DESK}.sight.box(${DESK}.docs(), '${one}')`); return [...await onPage([l, t]), ...await onPage([r, b])]; };
      await tapPaper(u(0.5, 0.51));
      await until('选中小图', () => run(`${DESK}.hand.get().picked?.id === 'logo'`));
      const [bar, mine] = [await steady(), await boxOf('logo')];
      assert.ok(bar[0] >= mine[2] || bar[2] <= mine[0] || bar[1] >= mine[3] || bar[3] <= mine[1], `选中条压着小图：${bar}；${mine}`);
      await shot('选中条让开小图');
      const grabs = await run("[...document.querySelectorAll('.im-grab')].map((node) => { const { x, y, width } = node.getBoundingClientRect(); return [x + width / 2, y + width / 2]; })");
      assert.deepEqual(await run(`${JSON.stringify(grabs)}.map(([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('.im-stage, .im-over')))`), [true, true, true, true], '四个角上面没有别的');
      // 四个角各往外拖一点：对面那个角不动。
      for (const [i, [dx, dy]] of [[-1, -1], [1, -1], [1, 1], [-1, 1]].entries()) {
        const was = (await stored(id)).logo, [x, y] = grabs[i];
        await stroke(IOS ? line([x, y], [x + dx * 24, y + dy * 12]) : [[x, y], [x + dx * 24, y + dy * 12]]);
        const now = await until(`第 ${i + 1} 个角拖大了`, async () => { const { logo: one } = await stored(id); return one.size[0] > was.size[0] + 5 && one; });
        const [far, still] = [was, now].map(({ at: [l, t], size: [w, h] }) => [dx < 0 ? l + w : l, dy < 0 ? t + h : t]);
        near(still, far, 2, `第 ${i + 1} 个角：对面钉住`);
        await until('撤得了', () => run(`${DESK}.layers.steps().undo !== null`));
        await run(`(${DESK}.undo(), null)`);
        await until('撤回去了', async () => JSON.stringify((await stored(id)).logo) === JSON.stringify(was));
        await steady();
      }
      await run(`(${DESK}.hold({}), null)`);
      await twice(...await onPage(await inkOf('low')));
      await until('点两下就是改字', () => run("document.activeElement?.classList.contains('im-edit') ?? false"));
      await run(`(${DESK}.typing.end(), null)`);
    },
  },
  {
    id: 'props', title: '「这一层」：拨杆拨着只在画面上变，松手一步；颜色、整张调色、只调圈着的一块',
    async run() {
      const { name, id } = await layered();
      await visit(name);
      const panel = '[data-tune-panel]';
      const SLIDER = '(node) => { node.scrollIntoView({ block: "nearest" }); const { x, y, width, height } = node.getBoundingClientRect(), thumb = node.querySelector(".cds-tune-slider-thumb").getBoundingClientRect(); return [node.closest(".cds-tune-field").textContent, x, y + height / 2, width, thumb.x + thumb.width / 2]; }';
      const labels = () => each(`${panel} .cds-tune-label`).then((all) => all.map((one) => one.trim()));
      const open = async () => { if (IOS || !(await has(panel))) await click('.ca-chrome .cc-pop [data-id="props"]'); await until('「这一层」出来了', () => has(panel)); };
      /** 一根拨杆拖到几分之几。 */
      const slide = async (label, to) => {
        const [, x, y, w, thumb] = (await until(`有「${label}」`, async () => (await run(`${ALL}(${JSON.stringify(`${panel} .cds-tune-slider`)}).filter((node) => node.closest(".cds-tune-field").textContent.includes(${JSON.stringify(label)})).slice(0, 1).map(${SLIDER})`))[0])); // 只滚要拖的这一根：别的也滚一遍，先量的就不作数了
        const [from, end] = [[thumb, y], [x + w * to, y]];
        await stroke(IOS ? line(from, end) : [from, end]);
      };
      await tapPaper(await inkOf('title'));
      await sleep(500);
      await open();
      assert.deepEqual((await labels()).filter((one) => ['大小', '粗细', '颜色', '对齐', '行距'].some((name) => one.startsWith(name))).length, 5, (await labels()).join());
      const rows = await each(`${panel} fieldset:has(.cds-tune-segments)`, '(node) => { const [a, b] = [node.querySelector("legend"), node.querySelector(".cds-tune-segments")].map((one) => one.getBoundingClientRect()); return [a.y + a.height / 2 - b.y - b.height / 2, b.x - a.right]; }');
      assert.ok(rows.length === 2 && rows.every(([up, gap]) => Math.abs(up) < 2 && gap >= 0), `名字和选项在一行：${JSON.stringify(rows)}`);
      await oneLine('字的那几行');
      await shot('这一层');
      const was = (await stored(id)).title;
      await slide('大小', 0.1);
      await until('小了', async () => (await stored(id)).title.text.size < was.text.size);
      const [, x, , w, thumb] = (await each(`${panel} .cds-tune-slider`, SLIDER))[0];
      assert.ok(Math.abs((thumb - x) / w - 0.1) < 0.03, '一路跟到松手的地方');
      await settled();
      await until('撤得了', () => run(`${DESK}.layers.steps().undo !== null`));
      await run(`(${DESK}.undo(), null)`);
      await until('一步就回去', async () => JSON.stringify((await stored(id)).title) === JSON.stringify(was));
      await click(`${panel} .cds-tune-swatch[title="红"]`);
      await until('换了颜色', async () => (await stored(id)).title.text.color === '#c8372d');
      // 和「黑」看不出差别的：不多出一块一样的。
      await agent(id, { title: { ...(await stored(id)).title, text: { ...was.text, color: '#1a1a1a' } } });
      await until('颜色那一排照新的画', async () => (await each(`${panel} .cds-tune-swatch`, '(node) => [node.title, node.hasAttribute("data-on")]')).some(([title, on]) => title === '黑' && on));
      assert.equal((await each(`${panel} .cds-tune-swatch`)).length, 8);
      assert.equal(await has(`${panel} .cds-tune-swatch[title="现在的"]`), false);
      await shot('颜色只出一块');
      // 小图的「不透明度 100」是最长的一行。
      await agent(id, { logo: { ...(await stored(id)).logo, opacity: 1 } });
      await run(`(${DESK}.hold({ picked: { id: 'logo', p: null } }), null)`);
      await until('有不透明度', async () => (await each(`${panel} .cds-tune-field`)).some((one) => /^不透明度\s*100/.test(one)));
      await oneLine('小图的那几行');
      await shot('小图的这一层');
      if (IOS) await run('(window.__codaArtifacts.chrome.close(), null)');
      // 整张调色：点照片，加一层；再点一次还是那一层。
      for (let i = 0; i < 2; i += 1) {
        await run(`(${DESK}.hold({ picked: { id: 'photo', p: null } }), null)`);
        await click('.ca-chrome .cc-pop [data-id="tone"]');
        await until('有明暗', async () => (await labels()).some((one) => one.startsWith('明暗')));
        if (i === 0) {
          await oneLine('调色的那几行');
          await shot('冷暖两端');
        }
        if (IOS) { await sleep(300); await run('(window.__codaArtifacts.chrome.close(), null)'); }
      }
      const tones = await until('加了一层', async () => { const all = Object.entries(await stored(id)).filter(([key]) => key.startsWith('tone-')); return all.length > 0 && all; });
      assert.equal(tones.length, 1);
      assert.equal(tones[0][1].name, '照片调色');
      // 圈一块，只调这一块。
      if (IOS) await sleep(300);
      await bar('area');
      const [a, b] = [await onPage(u(0.55, 0.3)), await onPage(u(0.8, 0.5))];
      await stroke(IOS ? line(a, b) : [a, b]);
      await click('.ca-chrome :is(.cc-pop, .cc-beside) [data-id="spot"]');
      await until('有羽化', async () => (await labels()).some((one) => one.startsWith('羽化')));
      const [spot, made] = await until('圈的一块加上了', async () => Object.entries(await stored(id)).find(([key]) => key.startsWith('spot-')));
      assert.equal(made.area.about[0].layer, 'photo');
      const outside = await patchOf(u(0.1, 0.6));
      await slide('明暗', 0.85);
      await until('亮了', async () => (await stored(id))[spot].adjust.light > 60);
      await settled();
      assert.deepEqual(await patchOf(u(0.1, 0.6)), outside, '圈外一个点都没动');
      await shot('只调这一块');
    },
  },
  {
    id: 'list', title: '用过「这一层」以后点「图层」，看到的是列表；已经开着的照旧收起来；选中条上的「这一层」照旧直接到那一页',
    skip: !IOS && WEBKIT, // 改不了窗口的大小
    async run() {
      const { name } = await layered();
      await visit(name);
      if (!IOS) { await page.act({ type: 'size', x: 480, y: height }); await sleep(400); }
      const panel = '[data-tune-panel]';
      const open = () => run("window.__codaArtifacts.chrome.state.get().block === 'layers'");
      const props = async () => {
        await sleep(600); // 刚收起来的，画面还在归位
        await run(`(${DESK}.hold({ picked: { id: 'title', p: null } }), null)`);
        await sleep(500);
        await click('.ca-chrome .cc-pop [data-id="props"]');
        await until('到了「这一层」那一页', async () => (await has(panel)) && !(await has('.im-row')));
      };
      const list = async () => {
        if (!IOS && !(await has('.ca-chrome .cc-bar [data-id="layers"]'))) {
          await click('.ca-chrome .cc-bar [data-opens="more"]');
          return click('.ca-chrome [data-layer="more"] [data-id="layers"]');
        }
        return bar('layers');
      };
      if (await open()) await run('(window.__codaArtifacts.chrome.close(), null)');
      for (const picked of [true, false]) {
        await props();
        await run('(window.__codaArtifacts.chrome.close(), null)');
        await until('收了', async () => !(await open()));
        if (!picked) await run(`(${DESK}.hold({}), null)`);
        await sleep(300);
        await list();
        await until('开的是图层列表', async () => (await each('.im-row')).length === 5 && !(await has(panel)));
        await shot(picked ? '用过这一层再点图层' : '放下以后点图层');
        if (!IOS) {
          await list();
          await until('再点一次收起来', async () => !(await open()));
        } else await run('(window.__codaArtifacts.chrome.close(), null)');
      }
      await props();
      if (!IOS) await page.act({ type: 'size', x: width, y: height });
    },
  },
  {
    id: 'gap', title: '点在字缝里：小字正中间点一下选中它、拖得动，双击就是改字；字的框外还是照片',
    async run() {
      const { name, id } = await layered();
      const { title } = await stored(id);
      await agent(id, { title: { ...title, name: '小字', at: u(0.5, 0.62), text: { ...title.text, t: '报名　　从速', size: Math.round(PW * 0.06) } } });
      await visit(name);
      const middle = async () => { const [l, t, r, b] = await run(`${DESK}.sight.box(${DESK}.docs(), 'title')`); return [(l + r) / 2, (t + b) / 2]; };
      const picked = () => run(`${DESK}.hand.get().picked?.id ?? null`);
      const slack = (IOS ? 12 : 5) / (await run(`${DESK}.camera.get().zoom`));
      const at = await middle();
      const far = await run(`(() => { const layer = ${DESK}.layer('title'), { n, block: { w, h, at, data } } = ${DESK}.pieces.held(layer); let far = Infinity; for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if (data[(y * w + x) * 4 + 3] >= 26) far = Math.min(far, Math.max(Math.abs(layer.at[0] + (at[0] + x) * n - ${at[0]}), Math.abs(layer.at[1] + (at[1] + y) * n - ${at[1]}))); return far; })()`);
      assert.ok(far > slack, `正中间离笔画够远，不靠容差：${far}、${slack}`);
      await twice(...await onPage(at));
      await until('双击就是改字', async () => (await typed()) === '报名　　从速', 3000);
      await run(`(${DESK}.typing.end(), null)`);
      await run(`(${DESK}.hold({}), null)`);
      await sleep(700); // 和下一下不凑成双击
      await tapPaper(at);
      await until('点一下选中它', async () => (await picked()) === 'title');
      const said = await until('选中条出来', async () => { const all = await each('.ca-chrome .cc-pop [data-id]', '(node) => node.textContent.trim()'); return all.length > 0 && all; });
      assert.ok(said.some((one) => one === '下面是照片'), said.join());
      await shot('点在字缝里');
      const was = (await stored(id)).title.at;
      const [x, y] = await onPage(at);
      await stroke(IOS ? line([x, y], [x, y - 60]) : [[x, y], [x, y - 60]]);
      await until('从字缝里拖得动', async () => (await stored(id)).title.at[1] < was[1] - 20);
      await sleep(700);
      const [l, t, , b] = await run(`${DESK}.sight.box(${DESK}.docs(), 'title')`);
      await tapPaper([l - 30 / (await run(`${DESK}.camera.get().zoom`)), (t + b) / 2]); // 上面是选中条，点左边
      await until('框外是照片', async () => (await picked()) === 'photo');
      // 字底下垫一张小图、盖一张小图：从字缝里点到的都是小图，那段字在它上面还是下面要说对。
      const other = async (words) => until(`选中条写着「${words}」`, async () => (await each('.ca-chrome .cc-pop [data-id="other"]')).join().trim() === words, 4000);
      const [cx, cy] = await middle();
      const size = [Math.round(PW * 0.04), Math.round(PW * 0.02)];
      for (const [ord, words] of [['6', '上面是小字'], ['9', '下面是小字']]) {
        await run(`(${DESK}.hold({}), null)`);
        const { logo } = await stored(id);
        await agent(id, { logo: { ...logo, at: [Math.round(cx - size[0] / 2), Math.round(cy - size[1] / 2)], size, place: { in: null, ord } } });
        await until('小图到了', () => run(`${DESK}.layer('logo').place.ord === '${ord}'`));
        await settled();
        await sleep(700);
        await tapPaper([cx, cy]);
        await until('选中的是小图', async () => (await picked()) === 'logo');
        await other(words);
        await shot(words);
      }
    },
  },
  {
    id: 'place', title: '放图：粘贴一张，先垫着，画上来就换；选着它，拖得动；不是图的说一句',
    async run() {
      const { name, id } = await layered();
      await visit(name);
      const give = (type, how) => run(`(async () => { const data = new DataTransfer(), c = document.createElement('canvas'); c.width = 300; c.height = 200; const g = c.getContext('2d'); g.fillStyle = '#2f6d4f'; g.fillRect(0, 0, 300, 200); g.fillStyle = '#fff'; g.fillRect(30, 30, 120, 60);
        const blob = await new Promise((done) => c.toBlob(done, 'image/png')); data.items.add(new File([${JSON.stringify(type)} === 'image/png' ? blob : 'x'], '小旗.png', { type: ${JSON.stringify(type)} }));
        const at = document.querySelector('#root').getBoundingClientRect();
        ${how === 'paste' ? "window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))" : "document.querySelector('.im-stage').dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true, clientX: at.x + at.width / 2, clientY: at.y + at.height / 2 }))"}; return null; })()`);
      await give('image/png', WEBKIT ? 'drop' : 'paste');
      const [pic, made] = await until('加上了', async () => Object.entries(await stored(id)).find(([key]) => key.startsWith('pic-')));
      assert.deepEqual([made.name, made.of, made.by], ['小旗', [300, 200], 'person']);
      assert.ok(Math.abs(made.size[0] / made.size[1] - 1.5) < 0.02);
      await until('选着它', () => run(`${DESK}.hand.get().picked?.id === '${pic}'`));
      await until('垫着的收了', async () => !(await has('.im-coming')));
      await settled();
      await shot('放图');
      if (!WEBKIT) {
        await give('text/plain', 'drop').catch(() => {});
        await until('说一句', async () => (await each('.ca-chrome .cc-hint')).join().includes('只能放图片'));
      }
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
      // 说的是字：挂在字的右上角外面，不压着字。
      const words = async () => { const [l, t, r, b] = await run(`${DESK}.sight.box(${DESK}.docs(), 'title')`); return [...await onPage([l, t]), ...await onPage([r, b])]; };
      const pinned = () => each('[data-comment-pin]', '(node) => { const { left, top, right, bottom } = node.getBoundingClientRect(); return [left, top, right, bottom]; }');
      const off = ([l, t, r, b], [x, y, x2, y2]) => l > x2 - 1 || r < x + 1 || t > y2 - 1 || b < y + 1;
      const [[pin], ink2] = [await pinned(), await words()];
      assert.ok(off(pin, ink2) && Math.abs(pin[0] - ink2[2]) < 8, `标记在字的右上角外面：${pin}；字：${ink2}`);
      await shot('标记在字外面');
      // 改这几个字的时候先藏起来，改完又在。
      await run(`(${DESK}.typing.begin('title', null), null)`);
      await until('改字时标记藏了', async () => (await pinned()).length === 0);
      await run(`(${DESK}.typing.end(), null)`);
      await until('改完又在', async () => (await pinned()).length === 1);
      await run(`(${DESK}.hold({}), null)`);
      await until('画面停稳了', async () => { const [now] = await pins(); return now && Math.hypot(now[0] - first[0], now[1] - first[1]) < 3; });
      const was = (await stored(id)).title.at;
      await run(`(${DESK}.act({ do: 'move', layer: 'title', to: [${was[0]}, ${was[1] - Math.round(PH * 0.3)}] }), null)`);
      const zoom = await run(`${DESK}.camera.get().zoom`);
      await until('标记跟着走', async () => { const [now] = await pins(); return Math.abs(now[1] - (first[1] - PH * 0.3 * zoom)) < 3 && Math.abs(now[0] - first[0]) < 3; });

      await bar('area');
      await until('拿着圈', () => run(`${DESK}.hand.get().tool === 'area'`));
      const [from, to] = [await onPage(u(0.6, 0.12)), await onPage(u(0.8, 0.3))];
      await stroke(IOS ? line(from, to) : [from, to]);
      const area = await until('圈好了', () => run(`${DESK}.ring.ring()?.area`));
      assert.ok(area.length >= 4 && area.length <= 200, `${area.length} 个点`);
      if (IOS) await until('四角又回来了', () => run("!window.__codaArtifacts.chrome.state.get().away"));
      await shot('圈一块');
      const two = await say('这一块再暖一点', false, BY_RING);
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
      // 助手回过、人还没关的，重开照样画标记（各格式都一样）。
      await tool('reply', { file: name, thread: two.id, text: '暖了一点' });
      await visit(name);
      await until('回过的重开还画着', async () => (await pins()).length === 2);
      await run(`(${DESK}.act({ do: 'hide', layer: 'title', hidden: true }), null)`);
      const [px, py] = await onPage([PW, 0]);
      await until('那一层藏了，标记停到右上角里', async () => (await pins()).some(([x, y]) => Math.abs(x - px) < 60 && Math.abs(y - py) < 60));
      // 对着藏着的一层说一句，再对整张说一句：助手的信里说得清指的是哪儿。
      await run(`(${DESK}.hold({ picked: { id: 'title', p: null } }), null)`);
      const dim = await say('先别放出来', true);
      assert.equal(dim.anchor.layer, 'title');
      assert.match(dim.letter, /标题/);
      await run(`(${store}.setActive(null), ${DESK}.hold({}), null)`);
      await click('.ca-chrome .cc-tr [data-id="comments"]');
      const letters = told.length;
      await click('[data-comments-composer] textarea');
      if (WEBKIT && IOS) await run(`(${ALL}('[data-comments-composer] textarea')[0].focus(), null)`); // 这里的手指是造的事件，点了不会给光标
      await until('光标在里面', async () => (await run(field)) === '');
      await type('人物再亮一点');
      await click('[data-comments-composer] [data-cds-part=send]');
      await until('整张的也发出去了', () => told.length > letters);
      assert.match(told.at(-1), /整张图/);
      assert.equal((await threads()).find((one) => one.text === '人物再亮一点').anchor.layer ?? null, null);
    },
  },
  {
    id: 'remark-one', title: '图片一句话只说一处：选中条、底边、写着的和记下的卡片、列表、写到一半换走再回来，都没有多选那几样；说一句照旧',
    async run() {
      const { name } = await layered();
      await visit(name);
      const more = '[data-id="again"], [data-id="many"], [data-id^="pick-"], [data-place-add], [data-place-lines], [data-place-line], [data-place-more], [data-comment-spare]';
      const single = async (when) => {
        assert.deepEqual(await each(more, '(node) => node.outerHTML.slice(0, 120)'), [], when);
        assert.deepEqual((await each('button')).filter((words) => /再指一处|多选|已选/.test(words)), [], when);
      };
      await bar('area').then(() => single('底边'));
      await page.act({ type: 'key', key: 'Escape' });
      await sleep(400); // 收起那一条以后画面才开始挪回去：马上看会当它早停稳了，点就落在字外面
      await still();
      const ink = await inkOf('title');
      await tapPaper(ink);
      await until('选中条', () => has('.ca-chrome .cc-pop button'));
      const pop = await each('.ca-chrome .cc-pop button');
      assert.ok(pop.some((words) => words.includes('说一句')) && !pop.some((words) => words.includes('取消')), pop.join());
      await single('选中条');
      await click('.ca-chrome .cc-pop button', '说一句');
      await until('光标在留话框里', async () => (await run(field)) === '');
      await type('写到一半');
      await until('字写进去了', async () => (await run(field)) === '写到一半');
      await single('写着');
      await shot('写着一处');
      // 换走再回来：标记还在那儿，点开接着写，说的还是那一处。
      await reborn(name);
      await until('半截的标记', () => has('[data-comment-parked]'));
      await single('重开以后');
      await click('[data-comment-parked]');
      await until('字还在', async () => (await run(field)) === '写到一半');
      await single('接着写');
      await click('button', '先记下');
      const one = await until('存下了', async () => (await threads()).find((it) => it.text === '写到一半'));
      assert.equal(one.anchor.layer, 'title');
      await until('记下就收起，留一个标记', async () => (await pins()).length === 1 && !(await has('[data-comment-parked]')) && !(await has('[data-comment-card]')));
      await click('[data-comment-pin]');
      await until('记下的卡片开着', async () => (await each('[data-comment-card]')).join().includes('写到一半'));
      await single('记下的卡片');
      // 助手做完、人还没关：标记照画。
      await tool('reply', { file: name, thread: one.id, text: '改好了' });
      await until('回话到了', async () => (await each('[data-comment-card]')).join().includes('改好了'));
      await single('做完以后的卡片');
      await run(`(${store}.setActive(null), null)`);
      await until('标记还在', async () => (await pins()).length === 1);
      await click('.ca-chrome .cc-tr [data-id="comments"]');
      await until('列表开了', () => has('[data-comments-composer] textarea'));
      await single('列表');
    },
  },
  {
    id: 'agent', title: '助手那边来的：改了哪一层亮一下；指一处、「在改这儿」画在那一层现在的地方，拖着跟着走，指着的那处改了就收；写到一点、一块的只圈那一处；人看着哪儿、选中了什么问得到',
    async run() {
      const { name, id } = await layered();
      await visit(name);
      const was = (await stored(id)).title;
      await agent(id, { title: { ...was, at: [was.at[0], was.at[1] - 60] } });
      await until('亮了一下', () => has('.im-fresh'));
      await until('过一会儿收掉', async () => !(await has('.im-fresh')));
      const box = async (layer) => { const [l, t, r, b] = await run(`${DESK}.sight.box(${DESK}.docs(), '${layer}')`); return [...await onPage([l, t]), ...await onPage([r, b])]; };
      const ring = (kind) => each(`.ca-${kind}-ring`, '(node) => { const r = node.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; }').then(([one]) => one);
      const around = async (kind, layer) => {
        const [now, at] = [await ring(kind), await box(layer)];
        return now && at.every((one, i) => Math.abs(one - now[i]) < 24) && now;
      };
      await tool('point', { file: name, at: ['logo'], say: '这个角标太小了' });
      await until('圈着角标', () => around('point', 'logo'));
      assert.ok((await each('.ca-point-say')).join().includes('角标太小'));
      await sleep(300);
      await shot('助手指一处');
      // 别的一层改了，圈着的不动；拖着它，圈跟着；松了手，指着的那处算是改过了，圈就收（哪种格式都这样）。
      await run(`(${DESK}.act({ do: 'move', layer: 'title', to: [${u(0.5, 0.7)}] }), null)`);
      await until('标题挪了', async () => (await stored(id)).title.at[1] === u(0.5, 0.7)[1]);
      await settled();
      assert.ok(await around('point', 'logo'), '别的层挪了，还圈着');
      const from = await ring('point');
      await run(`(${DESK}.attempt('logo', { at: [${u(0.4, 0.3)}] }, true), null)`);
      await until('拖着也圈着', async () => { const now = await around('point', 'logo'); return now && Math.abs(now[0] - from[0]) > 60; });
      await run(`(${DESK}.land(), null)`);
      await until('松手就收了', async () => !(await ring('point')));
      await tool('point', { file: name, at: ['title'], work: true, say: '在改标题' });
      await until('标题上圈着「在改这儿」', () => around('work', 'title'));
      await shot('在改这儿');
      const was2 = await ring('work');
      await run(`(${DESK}.act({ do: 'move', layer: 'title', to: [${u(0.5, 0.5)}] }), null)`);
      await until('挪了还圈着', async () => { const now = await around('work', 'title'); return now && Math.abs(now[1] - was2[1]) > 40; });
      await tool('point', { file: name, at: [], work: true });
      await until('收了', async () => !(await ring('work')));
      // 写到照片上一块的，框就是那一块；写到一层里一点的，哪一层都只圈那一点。
      const near = (now, want, slack) => now && want.every((one, i) => Math.abs(one - now[i]) < slack) && now;
      const [bx, by] = u(0.3, 0.3), [bw, bh] = u(0.2, 0.25);
      const block = [...await onPage([bx, by]), ...await onPage([bx + bw, by + bh])];
      await tool('point', { file: name, at: [bx, by, bw, bh], work: true, say: '在改这一块' });
      await until('框就是那一块，不是整张照片', async () => near(await ring('work'), block, 24));
      await shot('在改照片上一块');
      await tool('point', { file: name, at: [], work: true });
      await until('又收了', async () => !(await ring('work')));
      const spot = await onPage(await run(`${DESK}.sight.toPlane(${DESK}.docs(), ${DESK}.layer('logo'), [4, 4])`));
      await tool('point', { file: name, at: `${name}#layers/logo[4,4]`, say: '这个角' });
      await until('圈着角标里那一点，不是整个角标', async () => near(await ring('point'), [spot[0] - 22, spot[1] - 22, spot[0] + 22, spot[1] + 22], 24));
      await tool('point', { file: name, at: [] });
      await until('点也收了', async () => !(await ring('point')));
      await run(`(${DESK}.hold({ picked: { id: 'title', p: null } }), null)`);
      const seen = await until('问得到', async () => { const { open: [one] } = await tool('focus', { file: name }); return one?.selected?.places[0].at.includes('#layers/title') && one; });
      assert.deepEqual([seen.seeing.x, seen.seeing.y, seen.seeing.w, seen.seeing.h], [0, 0, PW, PH]);
      assert.deepEqual(seen.seeing.ids, ['logo', 'title', 'warm', 'face', 'photo']);
      if (IOS) return;
      const [x, y] = await onPage(await run(`${DESK}.sight.box(${DESK}.docs(), 'title').slice(0, 2)`));
      await press(x - 60, y - 30);
      return `${JSON.stringify(seen.seeing)}`;
    },
  },
  {
    id: 'seen', title: '看着第几版，照屏幕上真的画着的报：原图没到不报，画出来补报；助手改的字没到不报，换上了补报；看旧版本也一样',
    async run() {
      const { name, id } = await layered();
      const now = async () => (await plugin.buffer.snapshot(id)).version;
      const last = () => reports.at(-1);
      const mine = () => reports.filter(({ view: by }) => by === last()?.view); // 上一页关掉前还会报一条，不算
      let free = hold('/made', '"do":"tiles"');
      reports.length = 0;
      try {
        await visit(name, { image: false });
        await until('报了一条，说图还没画出来', () => last()?.blank === '图还没画出来');
        await sleep(800);
        assert.ok(mine().every((one) => one.version === undefined), `没画出来就说了第几版：${JSON.stringify(mine())}`);
      } finally { free(); }
      await settled();
      await until('画出来以后补报了版本，没有别的动静', async () => last().version === await now() && last().blank === undefined);

      const was = await now();
      const { title } = await stored(id);
      free = hold('/made', '"do":"text"');
      try {
        reports.length = 0;
        await agent(id, { title: { ...title, text: { ...title.text, t: '助手改的字' } } });
        await until('助手改的到了', () => run(`${DESK}.layer('title').text.t === '助手改的字'`));
        await until('又报了一条', () => reports.length > 0);
        await sleep(800);
        assert.ok(reports.every((one) => one.version === undefined), `屏幕上还是旧字：${JSON.stringify(reports)}`);
      } finally { free(); }
      await until('换上新字以后补报', async () => last().version === was + 1);

      await run(`(${DESK}.versions.open(1), null)`);
      await until('看着第 1 版', () => last().old && last().version === 1);
      await run(`(${DESK}.versions.leave(), null)`);
      await until('回到现在', () => !last().old && last().version === was + 1);
      reports.length = 0;
      await sleep(1000);
      assert.equal(reports.length, 0, '没人动，不再报');
    },
  },
  {
    id: 'panel', title: '调整面板：试看只在画面上，盘上不动；采纳是一步，撤得回；人在「这一层」又拨了，面板跟着停过去',
    async run() {
      const { name, id } = await layered();
      await visit(name);
      const was = (await stored(id)).title;
      const big = Math.round(PW / 6);
      const { thread } = await tool('propose', {
        file: name, at: 'title', say: '大小你自己挑', title: '标题的大小',
        controls: [{ id: 'size', kind: 'slider', label: '字号', min: 20, max: Math.round(PW / 4), step: 1, value: was.text.size }, { id: 'warm', kind: 'toggle', label: '去掉暖色', value: false }],
        presets: [{ label: '大一号', inputs: { size: big } }],
        compute: "(inputs, artifact, kit) => [...kit.set('title', { 'text.size': inputs.size }), ...kit.set('warm', { hidden: inputs.warm ? true : null })]",
      });
      const first = await until('先记着原来的画面', () => drawnNow());
      await until('提议到了页面上', () => has(`[data-comment-pin="${thread}"][data-opens="tune"]`)); // 机器忙时会晚到：没等到就开，面板里还是空的
      await openTunePanel({ press: (selector) => click(selector), has, until }, 'board', thread);
      const grip = () => each('[data-tune-panel] .cds-tune-slider', '(node) => { const { x, y, width, height } = node.getBoundingClientRect(), thumb = node.querySelector(".cds-tune-slider-thumb").getBoundingClientRect(); return [x, y + height / 2, width, thumb.x + thumb.width / 2]; }').then(([one]) => one);
      const [x, y, w, thumb] = await grip();
      await stroke(IOS ? line([thumb, y], [x + w * 0.9, y]) : [[thumb, y], [x + w * 0.9, y]]);
      await until('一路跟到松手的地方', async () => { const [x2, , w2, thumb2] = await grip(); return Math.abs((thumb2 - x2) / w2 - 0.9) < 0.03; });
      await click('button', '大一号');
      const size = () => run(`${DESK}.layer('title').text.size`);
      await until('画面上大了', async () => (await size()) === big);
      await settled();
      assert.notEqual(await drawnNow(), first);
      assert.equal((await stored(id)).title.text.size, was.text.size, '还没采纳，文件里不动');
      await until('看效果时标记让开', async () => (await each('[data-comment-pin]', '(node) => getComputedStyle(node).visibility')).join() === 'hidden');
      await sleep(300);
      await shot('试看');
      // 手机上面板写完一行字高矮会变，画布跟着让：比画上的一块，不比整张画布。
      const same = () => (IOS ? until('最细的那一档停稳了', async () => { const one = await patchOf(u(0.5, 0.7)); await sleep(400); return one === await patchOf(u(0.5, 0.7)) && one; }) : drawnNow());
      const shown = await same();
      await until('能采纳', async () => (await each('button', '(node) => node.textContent.trim() === "采纳" && !node.disabled')).includes(true));
      await click('button', '采纳');
      await until('写进去了', async () => (await stored(id)).title.text.size === big);
      await until('采纳算一步', async () => (await tops())[0] === '采纳了「标题的大小」');
      await settled();
      assert.equal(await same(), shown, '采纳前后画面一样');
      const at = () => each('[data-tune-panel] [role="slider"], [data-tune-panel] input[type="range"]', '(node) => Number(node.getAttribute("aria-valuenow") ?? node.value)').then(([one]) => one);
      assert.equal(await at(), big);
      await run(`(${DESK}.act({ do: 'set', layer: 'title', set: { 'text.size': 100 } }), null)`);
      await until('面板停到现在的数', async () => (await at()) === 100);
      assert.equal(await size(), 100, '画面不跳回面板的数');
      for (const want of [big, was.text.size]) {
        await until('撤得了', () => run(`${DESK}.layers.steps().undo !== null && ${DESK}.layers.caughtUp()`));
        await run(`(${DESK}.undo(), null)`);
        await until(`撤回 ${want}`, async () => (await stored(id)).title.text.size === want);
      }
      assert.deepEqual((await stored(id)).title, was);
    },
  },
  {
    id: 'version', title: '旧版本：换成那一版的画面，图层开着看，不能改；和现在比；Esc 回来；回到那一版，撤得回；有不认识的内容说一句不画',
    async run() {
      const { name, id } = await layered();
      await visit(name);
      const first = await drawnNow();
      await run(`(${DESK}.act({ do: 'remove', layer: 'logo' }), null)`);
      await until('删了', async () => !('logo' in await stored(id)));
      await agent(id, { title: { ...(await stored(id)).title, at: u(0.5, 0.5) } });
      await until('助手挪了', () => run(`${DESK}.layers.caughtUp() && ${DESK}.layer('title').at[1] === ${u(0.5, 0.5)[1]}`));
      await settled();
      const now = await drawnNow();
      const { versions } = await tool('versions', { file: name });
      assert.ok(versions.length >= 3, JSON.stringify(versions).slice(0, 400));
      const layeredAt = versions.map((one) => one.version ?? one.n).sort((a, b) => a - b);
      const rows = '.ca-chrome [data-layer="name"] .cc-versions button';
      const view = async (nth) => {
        if (IOS) await run('(window.__codaArtifacts.chrome.motion.tapped(), null)');
        await click('.ca-chrome .cc-tl [data-opens="name"]');
        await until('版本列出来', async () => (await each(rows)).length >= 3);
        const listed = await each(rows, '(node) => [node.dataset.id, node.textContent]');
        await click(`${rows}[data-id="${listed.at(nth)[0]}"]`);
        await until('看着旧版本', () => run(`${DESK}.viewing()`));
        return listed;
      };
      // 第二行是助手挪之前：角标已经删了，标题在原处。
      const listed = await view(1);
      await settled();
      assert.ok(listed.at(-1)[1].includes('原图'), `最底那一条是原图：${JSON.stringify(listed.at(-1))}`);
      assert.ok(listed.some(([, words]) => words.includes('删') && words.includes('角标')), `版本里说得出改了什么：${JSON.stringify(listed)}`);
      assert.deepEqual(await run(`[${DESK}.layer('logo'), ${DESK}.layer('title').at]`), [null, u(0.5, 0.86)]);
      await until('图层开着', () => has('.im-row[data-layer-id="title"]'));
      assert.equal(await has('.im-row[data-layer-id="logo"]'), false);
      if (!IOS) await tapPaper(await run(`${DESK}.layer('title').at`));
      assert.equal(await run(`${DESK}.hand.get().picked`), null, '旧版本里选不中');
      await sleep(300);
      await shot('旧版本');
      const review = (one) => click(`.ca-chrome .cc-bar[data-mode="review"] [data-id="${one}"]`);
      await review('compare');
      await until('不一样的描出来', () => has('.im-differs'));
      assert.equal((await each('.im-differs')).length, 1, '只有标题不一样');
      await shot('和现在比');
      await review('compare');
      await until('不描了', async () => !(await has('.im-differs')));
      if (IOS) await review('leave');
      else await page.act({ type: 'key', key: 'Escape' });
      await until('回到现在', () => run(`!${DESK}.viewing()`));
      if (IOS) await run('(window.__codaArtifacts.chrome.close(), window.__codaArtifacts.chrome.motion.tapped(), null)');
      await settled();
      await until('画面是现在的', async () => (await drawnNow()) === now);
      // 回到那一版：算人的一步，撤得回。
      await view(1);
      await review('restore');
      await until('标题回到原处', async () => JSON.stringify((await stored(id)).title.at) === JSON.stringify(u(0.5, 0.86)));
      await until('回到现在', () => run(`!${DESK}.viewing()`));
      await until('恢复算一步', async () => /^回到第 \d+ 版$/.test((await tops())[0] ?? '') && run(`${DESK}.layers.caughtUp()`));
      await run(`(${DESK}.undo(), null)`);
      await until('撤回来', async () => JSON.stringify((await stored(id)).title.at) === JSON.stringify(u(0.5, 0.5)));
      await until('再撤，角标回来', async () => { if (await run(`${DESK}.layers.steps().undo !== null && ${DESK}.layers.caughtUp()`)) await run(`(${DESK}.undo(), null)`); return 'logo' in await stored(id); });
      return `${layeredAt.length} 版；第一版的画面 ${first === now ? '一样' : '不一样'}`;
    },
  },
  {
    id: 'version-framed', title: '旧版本和现在只差裁剪：开着「和现在比」时底边写着「裁剪不一样」，关掉就没有；那一条字没被切，几颗都点得到',
    async run() {
      const { name, id } = await layered();
      await visit(name);
      // 助手裁一下：现在的和上一版只差裁剪这一样。
      await plugin.buffer.write(id, [{ op: 'set', path: 'frame', data: { box: { at: u(0.2, 0.2), size: u(0.6, 0.6), tilt: 0 } } }], { actor: 'agent', session: SESSION });
      await until('换成裁过的', () => run(`${DESK}.layers.caughtUp() && ${DESK}.plane().w === ${u(0.6, 0.6)[0]}`));
      await settled();
      const rows = '.ca-chrome [data-layer="name"] .cc-versions button';
      if (IOS) await run('(window.__codaArtifacts.chrome.motion.tapped(), null)');
      await click('.ca-chrome .cc-tl [data-opens="name"]');
      await until('三版都列出来：裁了的、加了几层的、原图', async () => (await each(rows)).length >= 3);
      const listed = await each(rows, '(node) => node.dataset.id');
      // 第二行是裁之前那一版。
      await click(`${rows}[data-id="${listed.at(1)}"]`);
      await until('看着旧版本', () => run(`${DESK}.viewing()`));
      await settled();
      const bar = '.ca-chrome .cc-bar[data-mode="review"]';
      const words = async () => (await each(`${bar} [data-id="version"]`))[0];
      assert.doesNotMatch(await words(), /裁剪/);
      await click(`${bar} [data-id="compare"]`);
      await until('写上了', async () => /裁剪不一样/.test(await words()));
      await sleep(300);
      assert.equal(await has('.im-differs'), false, '只差裁剪，没有哪一层可描');
      await shot('和现在比-只差裁剪');
      // 每一颗滑到眼前都点得中、字装得下。
      const bad = await run(`${ALL}(${JSON.stringify(`${bar} button`)}).filter((node) => {
        node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        const r = node.getBoundingClientRect();
        let hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        while (hit?.shadowRoot) hit = hit.shadowRoot.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) ?? hit;
        const cut = [node, ...node.querySelectorAll('*')].some((one) => one.clientWidth > 0 && one.scrollWidth > one.clientWidth + 1);
        return r.left < -0.5 || r.right > innerWidth + 0.5 || cut || !(node === hit || node.contains(hit) || node.disabled);
      }).map((node) => [node.dataset.id, node.textContent])`);
      assert.deepEqual(bad, []);
      // 320 宽上这一条不带那一小句时就装不下、要滑一下；375 起不用滑。
      if (width >= 375) assert.ok(await run(`${ALL}(${JSON.stringify(bar)}).every((node) => node.scrollWidth <= node.clientWidth)`), '那一条装不下了');
      await run(`(${ALL}(${JSON.stringify(bar)}).forEach((node) => { node.scrollLeft = 0; }), null)`);
      const said = await words();
      await click(`${bar} [data-id="compare"]`);
      await until('关掉就没有', async () => !/裁剪/.test(await words()));
      await click(`${bar} [data-id="leave"]`);
      await until('回到现在', () => run(`!${DESK}.viewing()`));
      return JSON.stringify(said);
    },
  },
  {
    id: 'lost', title: '断线时做的几步：画面当场就变，关掉重开还在；连上补交，一步不多一步不少',
    async run() {
      const { name, id } = await layered();
      await visit(name);
      const was = await stored(id);
      net.offline = true;
      for (const res of streams) res.destroy();
      await run(`(${DESK}.act({ do: 'move', layer: 'title', to: [500, 500] }), ${DESK}.act({ do: 'hide', layer: 'logo', hidden: true }), null)`);
      assert.deepEqual(await run(`[${DESK}.layer('title').at, ${DESK}.layer('logo').hidden]`), [[500, 500], true]);
      await sleep(300);
      assert.deepEqual(await stored(id), was);
      const { kept } = view;
      await leave();
      net.offline = false;
      view = { opening: { path: name }, kept };
      page = await browser.open(`${origin}/`);
      await until('补上了', async () => { const now = await stored(id); return now.logo.hidden === true && now.title.at[0] === 500; }, 20_000);
      await until('编辑器挂上了', () => page.evaluate(`Boolean(window.__codaArtifacts?.desk?.stage)`), 30_000);
      await settled();
      // 撤两次正好回到原样：没有做两遍。
      for (let i = 0; i < 2; i += 1) {
        await until('撤得了', () => run(`${DESK}.layers.steps().undo !== null && ${DESK}.layers.caughtUp()`));
        await run(`(${DESK}.undo(), null)`);
      }
      await until('回到原样', async () => JSON.stringify(await stored(id)) === JSON.stringify(was));
      await until('没得撤了', () => run(`${DESK}.layers.steps().undo === null`));
    },
  },
  {
    id: 'kept', title: '字打到一半、拨到一半页面没了：重开补上，说一句；只是切出去又回来的，框还在、接着打，打完只有一份',
    async run() {
      const { name, id } = await layered();
      await visit(name);
      const title = async () => (await stored(id)).title;
      const was = await title();
      await retype('title');
      await type('刚写的');
      await until('写进去了', async () => (await typed()).includes('刚写的'));
      await leaving();
      const half = await typed();
      assert.ok(half?.includes('刚写的'), '只存底，不收框');
      await type('这句');
      const words = half.replace('刚写的', '刚写的这句');
      await until('接着打', async () => (await typed()) === words);
      assert.deepEqual(await title(), was, '还没打完，不算一步');
      await reborn(name);
      await until('补上了', async () => (await title()).text.t === words);
      await until('说一句', async () => (await said()).includes('刚写的补上了'));
      await until('撤得了', async () => (await tops())[0] !== null);
      await run(`(${DESK}.undo(), null)`);
      await until('是一步，撤得回', async () => JSON.stringify(await title()) === JSON.stringify(was));
      await until('没得撤了', async () => (await tops())[0] === null);

      // 存了底以后又改回原样：没有要补的。
      await retype('title');
      await type('多');
      await until('写进去了', async () => (await typed()).includes('多'));
      await leaving();
      await page.act({ type: 'key', key: 'Backspace' });
      await until('改回来了', async () => (await typed()) === was.text.t);
      await escape();
      await reborn(name);
      assert.deepEqual([await title(), (await said()).includes('刚写的补上了')], [was, false]);

      // 新加的一行，存了底以后接着打完：只有一层，字是全的。
      await bar('add-text');
      await tapPaper(u(0.2, 0.4));
      await until('输入框开了', async () => (await typed()) !== null);
      await type('新的');
      await until('写进去了', async () => (await typed()) === '新的');
      await leaving();
      await type('一行');
      await until('写进去了', async () => (await typed()) === '新的一行');
      await escape();
      const added = async () => Object.entries(await stored(id)).filter(([key]) => key.startsWith('text-')).map(([, one]) => one.text.t);
      await until('加上了', async () => (await added()).length === 1);
      await landed();
      await reborn(name);
      assert.deepEqual([await added(), await said()], [['新的一行'], []]);

      // 面板里用键盘拨的，不到半秒就没了。
      await run(`(${DESK}.hold({ picked: { id: 'title', p: null } }), ${DESK}.attempt('title', { 'text.size': 120 }, false), window.dispatchEvent(new Event('pagehide')), null)`);
      await reborn(name);
      await until('拨的那一下也在', async () => (await title()).text.size === 120);

      // 图传到一半页面没了：图存不下，说得出是哪一张。
      const free = hold('/matter');
      await giveLogo();
      await until('垫着', () => has('.im-coming'));
      await reborn(name);
      free(); // 那一页已经不在了
      await until('顶上说一句', async () => (await each('#ca-unsent .ca-unsent-text'))[0] === '有一处没存上的改动，写不进去：「小标」没传完，页面就关了，要的话再放一次');
      if (!IOS) { // 图层停在右边：那一条到它的左沿为止，第一行点得到
        const [bar] = await each('#ca-unsent', '(node) => node.getBoundingClientRect().right');
        const [panel] = await each('.ca-chrome .cc-block.cc-dock-right', '(node) => node.getBoundingClientRect().left');
        assert.equal(bar, panel);
      }
      await shot('没传完');
      assert.deepEqual(Object.values(await stored(id)).filter((one) => one.name === '小标'), [], '没有加进来');
      await click('#ca-unsent [data-action=drop]');
      await until('清了', async () => !(await has('#ca-unsent')));
      await sleep(300); // 那一条没了，画面挪回去
      await settled();

      // 框开着就去别处：先算完、存好再走，不停在「正在存下」。
      await retype('title');
      await type('走之前');
      await until('写进去了', async () => (await typed()).includes('走之前'));
      if (IOS) await run('(window.__codaArtifacts.chrome.motion.tapped(), null)');
      await click('.ca-chrome .cc-tl [data-opens="name"]');
      assert.ok((await typed())?.includes('走之前'), '点开名字那一层，框还开着');
      await click('.ca-chrome button', '全部文件');
      await until('到首页了', () => page.evaluate("!document.getElementById('ca-entry').hidden && !document.querySelector('.im-canvas')"), 12_000);
      assert.ok((await title()).text.t.includes('走之前'));
      assert.deepEqual(await run('__rig.errors'), []);
    },
  },
  {
    id: 'away', title: '转到后台：画布放掉，框、写到一半的都留着；露回来先粗后细，一个点不差，停在哪、选着什么都不动；断网停在粗的；写到一半、拨到一半被卸掉，再开都还在',
    async run() {
      const { name, id } = await layered();
      await visit(name);
      const title = async () => (await stored(id)).title;
      const empty = async (what) => assert.deepEqual(await run(`(() => { const { width, height } = document.querySelector('.im-canvas'), { stage, pieces } = ${DESK}; return [width, height, stage.facts().cells, stage.painted(), pieces.has(1, [0, 0]), pieces.has(2, [0, 0])]; })()`), [0, 0, 0, false, false, true], what);
      const wide = (to) => run(`(document.querySelector('#root').style.width = '${to}', null)`);
      await retype('title');
      await type('刚写的');
      await until('写进去了', async () => (await typed()).includes('刚写的'));
      const words = await typed();
      for (const how of ['page', 'client']) {
        assert.equal(await show(false, how), true);
        await empty('藏起来');
        await wide('99%'); // 只是变透明的，地方变了照样听得到
        await sleep(300);
        await empty('藏着过了一会儿');
        await wide('');
        assert.equal(await show(true, how), false);
        assert.equal(await typed(), words, '框还在');
      }
      await type('这句');
      await until('接着打', async () => (await typed()) === words.replace('刚写的', '刚写的这句'));
      assert.equal((await title()).text.t, '周末领养日', '还没打完，不算一步');

      // 藏着，接着被卸掉：重开补上。
      const unloaded = (half) => async () => {
        await show(false);
        if (TAB !== 'client') await run("(window.postMessage({ codaView: 'event', name: 'visibility', value: false }, '*'), null)");
        await until('留了底', () => JSON.stringify(view.kept).includes(half));
        return view.kept;
      };
      await reborn(name, undefined, unloaded('刚写的这句'));
      await until('写到一半的补上了', async () => (await title()).text.t === words.replace('刚写的', '刚写的这句'));
      await run(`(${DESK}.hold({ picked: { id: 'title', p: null } }), ${DESK}.attempt('title', { 'text.size': 120 }, false), null)`);
      await reborn(name, undefined, unloaded('"text.size":120'));
      await until('拨到一半的也在', async () => (await title()).text.size === 120);
      await landed();
      await run(`(${DESK}.hold({ picked: { id: 'title', p: null } }), null)`);

      // 放大看着一处、选着标题、一句话写到一半：来回十趟，什么都没动。
      await click('.ca-chrome .cc-pop button', '说一句');
      await until('留话框里有光标', async () => (await run(field)) === '');
      await type('写到一半');
      await until('字写进去了', async () => (await run(field)) === '写到一半');
      await run(`(${DESK}.camera.put({ zoom: 1 / devicePixelRatio, x: ${Math.round(PW * 0.45)}, y: ${Math.round(PH * 0.6)} }), null)`);
      await landed();
      await sleep(400);
      await settled();
      const how = () => run(`[${DESK}.camera.get(), ${DESK}.hand.get(), ${DESK}.layers.steps(), ${DESK}.stage.facts().n, document.querySelector('.ca-chrome .cc-block')?.getBoundingClientRect().toJSON() ?? null, (${field})]`);
      const [was, stood] = [await drawnNow(), await how()];
      assert.equal(stood[3], 1, '眼前是不缩的那一档');
      await said(true);
      await run(`(async () => { const turn = ${TURN}; for (let i = 0; i < 10; i += 1) { await turn(false, '${TAB}'); if (i % 2) await new Promise((done) => setTimeout(done, 30)); await turn(true, '${TAB}'); if (i % 3) await new Promise((done) => setTimeout(done, 30)); } return null; })()`);
      await settled();
      const quiet = async () => (await said()).filter((one) => one !== '刚写的补上了'); // 那是上面重开时说的，还摆着
      assert.deepEqual([await drawnNow(), await how(), await quiet()], [was, stood, []]);

      // 断着网露回来：停在粗的，不催人；连上再变细。
      net.offline = true;
      await show(false);
      await show(true);
      await until('粗的画满了', () => run(`${DESK}.stage.painted()`));
      await sleep(600);
      assert.deepEqual([await run(`[${DESK}.stage.shown(), ${DESK}.pieces.has(1, [0, 0])]`), await quiet()], [[false, false], []]);
      await shot('断着网露回来');
      net.offline = false;
      await until('变细了', () => run(`${DESK}.stage.settled()`), 20_000);
      assert.deepEqual([await drawnNow(), await how()], [was, stood]);

      // 那句话收了、镜头不再让着它：下面要和重新打开的比。
      await run(`(${DESK}.remarks.putAway(), null)`);
      await sleep(400);
      await run(`(${DESK}.camera.put(${DESK}.camera.stays()), null)`);
      const spot = await run(`${DESK}.camera.get()`);

      // 藏着时助手改了图、又指了一处：露回来是新的；重新画满一会儿才算人看过。
      await show(false);
      saws.length = 0;
      await agent(id, { title: { ...await title(), text: { ...(await title()).text, t: '助手改过', size: 160 } } });
      await tool('point', { file: name, at: ['title'], say: '换了一句' });
      await until('新的字先取来了', () => run(`${DESK}.layer('title').text.t === '助手改过' && ${DESK}.pieces.fresh(${DESK}.pieces.coarse(), ${DESK}.layer('title'))`));
      await empty('助手改过');
      await sleep(600);
      const rings = () => each('.ca-point-ring', '() => 1');
      assert.deepEqual([await rings(), saws], [[], []], '藏着不算看过');
      await show(true);
      await until('圈出来了', async () => (await rings()).length === 1);
      assert.deepEqual(await run(`(async () => { const turn = ${TURN}, count = () => document.querySelectorAll('.ca-point-ring').length; await turn(false, '${TAB}'); const gone = count(); await turn(true, '${TAB}'); return [gone, count()]; })()`), [0, 1], '圈跟着收、跟着来：先前画着的那一会儿不算');
      await until('看过了', () => saws.length > 0);
      await settled();
      const [now, place] = [await drawnNow(), await run(`${DESK}.camera.stays()`)];
      await visit(name);
      await run(`(${DESK}.hold({ picked: { id: 'title', p: null } }), ${DESK}.camera.put(${JSON.stringify(place)}), null)`);
      await settled();
      assert.deepEqual([await run(`${DESK}.camera.get()`), await drawnNow()], [spot, now], '和重新打开的一样');

      // 一打开就在后台：不开画布，露出来才画。
      await leave();
      view = { opening: { path: name }, kept: null, behind: true };
      page = await browser.open(`${origin}/`);
      await until('粗的取来了', () => run(`${DESK}?.pieces?.has(2, [0, 0]) === true`), 30_000);
      await empty('一打开就在后台');
      await show(true, 'page');
      await settled();
    },
  },
  {
    id: 'stale', title: '断线时写了一行字、关掉，图在外面换过再打开：顶上留一条，看得到原话；再开还在，点了「不要了」才清',
    async run() {
      const { name, id } = await layered();
      await visit(name);
      net.offline = true;
      for (const res of streams) res.destroy();
      await run(`(${DESK}.act({ do: 'add', layer: 'text-zz', data: { kind: 'text', name: '断线时写的', at: ${JSON.stringify(u(0.4, 0.4))}, text: { t: '断线时写的一整段话', size: 90, weight: 700, color: '#4a2410', align: 'left', line: 1.2 } } }), null)`);
      await reborn(name, async () => {
        await plugin.buffer.flush(id);
        await writeFile(at(name), picture(W, H, { seed: 9 }));
        await plugin.buffer.snapshot(id, { checkDisk: true });
      });
      for (const what of ['头一回', '不点，关掉再开']) {
        await until(`顶上有一条：${what}`, async () => (await each('#ca-unsent .ca-unsent-text'))[0] === '有一处没存上的改动，和现在的内容对不上');
        await click('#ca-unsent [data-action=look]');
        assert.deepEqual(await each('#ca-unsent .ca-unsent-words'), ['断线时写的一整段话']);
        await shot(`没存上-${what}`);
        assert.equal('text-zz' in await stored(id), false);
        if (what === '头一回') await reborn(name);
      }
      await click('#ca-unsent [data-action=drop]');
      await until('清了', async () => !(await has('#ca-unsent')));
      await reborn(name);
      assert.deepEqual([await said(), view.kept?.unsent ?? []], [[], []]);
    },
  },
  {
    id: 'arrive', title: '放的图晚到：人正打着字，框不收、手上的不换，退格删的还是字；看着旧版本，回到现在再加',
    async run() {
      const { name, id } = await layered();
      await visit(name);
      const pics = async () => Object.keys(await stored(id)).filter((key) => key.startsWith('pic-'));
      let free = hold('/matter');
      await giveLogo();
      await until('垫着', () => has('.im-coming'));
      await retype('title');
      await type('第一截');
      const first = await typed();
      free();
      await until('图加上了', async () => (await pics()).length === 1);
      await landed();
      assert.equal(await typed(), first, '框还开着');
      await type('第二');
      await until('接着打', async () => (await typed()).includes('第一截第二'));
      await page.act({ type: 'key', key: 'Backspace' });
      await until('退的是字', async () => (await typed()) === first.replace('第一截', '第一截第'));
      await escape();
      await until('字都在', async () => (await stored(id)).title.text.t === first.replace('第一截', '第一截第'));
      assert.deepEqual([(await pics()).length, await run(`${DESK}.hand.get().picked?.id`)], [1, 'title']);

      // 正拖着的也一样。
      free = hold('/matter');
      await giveLogo();
      await until('垫着', () => has('.im-coming'));
      const spot = u(0.5, 0.6);
      await run(`(${DESK}.hold({ picked: { id: 'title', p: null } }), ${DESK}.attempt('title', { at: ${JSON.stringify(spot)} }, true), null)`);
      free();
      await until('图加上了', async () => (await pics()).length === 2);
      assert.deepEqual(await run(`[${DESK}.trial()?.set.at, ${DESK}.hand.get().picked.id]`), [spot, 'title'], '还拖着');
      await run(`(${DESK}.land(), null)`);
      await until('松手算一步', async () => JSON.stringify((await stored(id)).title.at) === JSON.stringify(spot));

      // 看着旧版本时到的：先留着。
      free = hold('/matter');
      await giveLogo();
      await until('垫着', () => has('.im-coming'));
      const n = await run(`${DESK}.layers.version()`);
      await run(`(${DESK}.versions.open(${n - 1}), null)`);
      await until('看着旧版', () => run(`${DESK}.viewing()`));
      const sent = page.problems.length;
      free();
      await sleep(600);
      assert.deepEqual([(await pics()).length, await has('.im-coming'), page.problems.length], [2, false, sent], '旧版本上不垫，也还没加');
      await run(`(${DESK}.versions.leave(), null)`);
      await until('回到现在就加上', async () => (await pics()).length === 3);
    },
  },
  {
    id: 'swap', title: '回到换图以前那一版、再撤销：撤销重做和模块说的一样，不说用不上了；回答和事件哪个先到都一样',
    async run() {
      for (const first of ['事件先到', '回答先到']) {
        const { name, id } = await layered();
        await visit(name);
        const old = await run(`${DESK}.layers.version()`);
        const { src } = (await stored(id)).canvas;
        await plugin.buffer.flush(id);
        await writeFile(at(name), picture(W, H, { seed: 9 }));
        await plugin.buffer.snapshot(id, { checkDisk: true });
        await until('换了', async () => Object.keys(await docs()).length === 2);
        await run(`(${DESK}.act({ do: 'add', layer: 'text-zz', data: { kind: 'text', name: '新字', at: ${JSON.stringify(u(0.4, 0.4))}, text: { t: '新字', size: 90, weight: 700, color: '#4a2410', align: 'left', line: 1.2 } } }), null)`);
        await until('记下了', async () => (await tops())[0] === '加了「新字」');
        await landed();
        await run(`(${DESK}.versions.open(${old}), null)`);
        await until('看着旧版', () => run(`${DESK}.viewing()`));
        await said(true);
        await click('.ca-chrome .cc-bar[data-mode="review"] [data-id="restore"]');
        await until('回到那一版了', async () => (await docs()).canvas.src === src && (await run(`!${DESK}.viewing()`)));
        await until('撤得了那次恢复', async () => (await tops())[0] === `回到第 ${old} 版`);
        const swapped = (all) => all.filter((one) => one.includes('撤销用不上'));
        assert.deepEqual(swapped(await said(true)), [], first);
        const free = hold(first === '事件先到' ? '/act' : '/events');
        await run(`(${DESK}.undo(), null)`);
        if (first === '事件先到') await until('画面换回去了', async () => (await docs()).canvas.src !== src);
        else await until('回答到了', async () => (await tops())[0] !== `回到第 ${old} 版`);
        free();
        await landed();
        await until('和模块说的一样', async () => JSON.stringify(await tops()) === JSON.stringify(['加了「新字」', `回到第 ${old} 版`]));
        await sleep(300);
        assert.deepEqual([await tops(), swapped(await said())], [['加了「新字」', `回到第 ${old} 版`], []], first);
      }
    },
  },
  {
    id: 'gone', title: '正改着的那一层被别处删了：框不收，接着打；打完照原处另放一层，说一句',
    async run() {
      const { name, id } = await layered();
      await visit(name);
      const { title } = await stored(id);
      await retype('title');
      await type('改过');
      await until('写进去了', async () => (await typed()).includes('改过'));
      await agent(id, { title: null });
      await until('说一句', async () => (await said()).includes('那一层刚被删了，你打的字另放了一层'));
      const now = await typed();
      assert.ok(now?.includes('改过'), '框还开着');
      await type('的字');
      await until('接着打', async () => (await typed()).includes('改过的字'));
      const words = await typed();
      await escape();
      const [made] = await until('另放了一层', async () => { const all = Object.values(await stored(id)).filter((one) => one.kind === 'text'); return all.length > 0 && all; });
      assert.deepEqual([made.text, made.at, made.by, made.glow], [{ ...title.text, t: words }, title.at, 'person', title.glow]);
      await landed();
      await run(`(${DESK}.undo(), null)`);
      await until('是一步，撤得回', async () => !Object.values(await stored(id)).some((one) => one.kind === 'text'));

      // 图在外面换成一张小的：框也不收，打的字放进新图里。
      const next = await layered();
      await visit(next.name);
      await retype('title');
      await type('换图前');
      await until('写进去了', async () => (await typed()).includes('换图前'));
      const kept = await typed();
      await plugin.buffer.flush(next.id);
      await writeFile(at(next.name), picture(W / 2, H / 2, { seed: 9 }));
      await plugin.buffer.snapshot(next.id, { checkDisk: true });
      await until('说一句', async () => (await said()).includes('图在外面换过，你打的字另放了一层'));
      assert.equal(await typed(), kept, '框还开着');
      await escape();
      const [moved] = await until('另放了一层', async () => { const all = Object.values(await stored(next.id)).filter((one) => one.kind === 'text'); return all.length > 0 && all; });
      assert.equal(moved.text.t, kept);
      assert.ok(moved.at[0] >= 0 && moved.at[0] < W / 2 && moved.at[1] > 0 && moved.at[1] <= H / 2, `放在图里：${moved.at}`);
    },
  },
  {
    id: 'story', title: '一件真事，助手全用工具：写标题 → 人挪 → 说「这片太暗」→ 助手量一次、只亮那一块、再量、回话 → 人撤销 → 重开 → 圈一块说「偏冷」→ 照条目只调它 → 拖角、改字 → 看旧版本再回来；每一步都看文件',
    async run() {
      const name = '真事.jpg';
      await writeFile(at(name), KIND === 'jpeg' ? PHOTO : await jpgOf(PHOTO));
      await visit(name);
      const { id } = await plugin.buffer.open({ session: SESSION, path: name });
      const [dark, far, empty] = [u(0.25, 0.35), u(0.8, 0.12), u(0.1, 0.72)];
      const disk0 = await onDisk(id, name);
      const { canvas, layers: [photo], note } = await tool('read', { file: name });
      assert.deepEqual([canvas.w, canvas.h, canvas.kind, photo.id, note], [PW, PH, 'jpeg', 'photo', undefined]);
      const made = u(0.5, 0.86);
      const wrote = await tool('write', { file: name, writes: [{ op: 'set', path: 'layers/title', data: { kind: 'text', name: '周末领养日', at: made, text: { t: '周末领养日', size: Math.round(PW / 10), weight: 700, color: '#fff6e6', align: 'center', line: 1.2 } } }] });
      assert.deepEqual([wrote.written, wrote.landed ?? true, wrote.missing], [true, true, undefined], JSON.stringify(wrote));
      await until('标题来了', () => run(`${DESK}.layer('title') !== null`));
      await settled();
      // 助手说的框，就是页面上那行字占的地方。
      const [l0, t0, r0, b0] = await run(`${DESK}.sight.box(${DESK}.docs(), 'title')`);
      const [bx, by, bw, bh] = wrote.boxes.title.box;
      assert.ok([l0 - bx, t0 - by, r0 - bx - bw, b0 - by - bh].every((one) => Math.abs(one) <= 4), `框对不上：页面 ${[l0, t0, r0, b0]}，助手 ${wrote.boxes.title.box}`);
      const ink = await inkOf('title');
      /** 文件里那一点旁边 9 见方，有没有一个点是字的颜色（JPG 边上会糊一点）。 */
      const inked = async ([x, y]) => { const { cut } = await onDisk(id, name, 9), all = cut([Math.round(x) - 4, Math.round(y) - 4]); return Array.from({ length: 81 }, (_, i) => all.subarray(i * 4, i * 4 + 3)).some((one) => [0xff, 0xf6, 0xe6].every((want, c) => Math.abs(one[c] - want) < 24)); };
      assert.ok(await inked(ink), '文件里那一笔不是字的颜色');
      const seenAll = await decode(await lookAt({ file: name }));
      assert.equal(Math.max(seenAll.w, seenAll.h), Math.min(2000, Math.max(PW, PH)));
      // 人挪标题。
      await tapPaper(ink);
      await until('选中', () => run(`${DESK}.hand.get().picked?.id === 'title'`));
      await sleep(500);
      const [x, y] = await onPage(ink);
      await stroke(IOS ? line([x, y], [x, y - 70]) : [[x, y], [x, y - 90]]);
      const moved = await until('挪了', async () => { const { at: now } = (await stored(id)).title; return now[1] < made[1] - 50 && now; });
      const disk2 = await onDisk(id, name);
      assert.ok(disk2.same(disk0, far) && disk2.same(disk0, dark), '标题以外的地方变了');
      assert.ok(await inked([ink[0] + moved[0] - made[0], ink[1] + moved[1] - made[1]]), '文件里挪过去的地方没有字');
      if (IOS) await run('(window.__codaArtifacts.chrome.motion.tapped(), null)');
      // 点着一处说一句，直接发给助手。
      await run(`(${DESK}.hold({}), null)`);
      await sleep(500);
      await tapPaper(dark);
      const said = await say('这片太暗', true);
      assert.equal(said.anchor.layer, 'photo');
      near(said.anchor.p, dark, 8, '记着点的那一处');
      await run(`(${store}.setActive(null), null)`);
      const [near0, far0] = [await patchOf(dark), await patchOf(far)];
      const [l, t, r, b] = [...u(0.12, 0.2), ...u(0.38, 0.5)];
      const area = [l, t, r - l, b - t];
      const before = (await tool('read', { file: name, area })).numbers;
      const lighter = await tool('write', { file: name, item: said.item, writes: [{ op: 'set', path: 'layers/lighter', data: { kind: 'adjust', name: '这一片亮一点', adjust: { type: 'tone', light: 45, contrast: 0, warm: 0, saturation: 0 }, area: { type: 'polygon', points: [[l, t], [r, t], [r, b], [l, b]], feather: 20 } } }] });
      assert.deepEqual([lighter.written, lighter.item], [true, said.item], JSON.stringify(lighter));
      const after = (await tool('read', { file: name, area })).numbers;
      assert.ok(after.light[1] > before.light[1] + 5, `亮度没上去：${JSON.stringify([before, after])}`);
      await tool('reply', { file: name, thread: said.item, result: 'done', text: `亮了一点：中间亮度 ${before.light[1]} → ${after.light[1]}，别的地方没动。` });
      await until('亮了一块', () => run(`${DESK}.layer('lighter') !== null`));
      const lit = await patchOf(dark);
      assert.notEqual(lit, near0);
      assert.equal(await patchOf(far), far0, '别处一个点没动');
      const disk3 = await onDisk(id, name);
      assert.ok(disk3.light(dark) > disk0.light(dark) + 5 && disk3.same(disk0, far), `文件里：那一片 ${disk0.light(dark)} → ${disk3.light(dark)}，天空${disk3.same(disk0, far) ? '没动' : '动了'}`);
      const numbers = [before.light[1], after.light[1]];
      await until('回话到了页面', () => run(`${store}.threads.some((one) => one.messages.some((said) => said.text.includes('中间亮度')))`));
      // 人撤销：标题回原处，那一块还亮。
      await bar('undo');
      await until('标题回原处', async () => JSON.stringify((await stored(id)).title.at) === JSON.stringify(made));
      await until('页面也回了', () => run(`${DESK}.layers.caughtUp() && ${DESK}.layer('title').at[1] === ${made[1]}`));
      assert.equal(await patchOf(dark), lit);
      const disk4 = await onDisk(id, name);
      assert.ok(disk4.same(disk3, dark), '文件里那一块不亮了');
      // 关掉重开：做完了、人还没关的，标记还在原来那处。
      await visit(name);
      await until('批注到了页面', () => run(`${store}.threads.length === 1`));
      const [again] = await until('标记还在', async () => { const all = await pins(); return all.length === 1 && all; });
      near(again, await onPage(said.anchor.at), 6, '还指着原来那处');
      // 圈一块说一句，助手照那一条的条目只调它：点由模块照批注填。
      await bar('area');
      const [c, d] = [await onPage(u(0.6, 0.2)), await onPage(u(0.85, 0.45))];
      await stroke(IOS ? line(c, d) : [c, d]);
      assert.equal((await each('.ca-chrome .cc-hint')).join(), '', '圈成了，怎么圈的那句收掉');
      const cold = await say('这里偏冷一点', true, BY_RING);
      const { points } = cold.anchor.area;
      // 方正的一块在信里就是一行地址，方括号里是它的外框。
      const frame = /#layers\/photo\[(\d+),(\d+),(\d+),(\d+)\]/.exec(cold.letter)?.slice(1).map(Number);
      assert.ok(frame, `信里没有圈的那一块：${cold.letter.slice(0, 2000)}`);
      await run(`(${store}.setActive(null), null)`);
      const out = await patchOf(empty);
      const blue = ({ mean }) => Number.parseInt(mean.slice(5, 7), 16) - Number.parseInt(mean.slice(1, 3), 16);
      const was = (await tool('read', { file: name, area: frame })).numbers;
      const warmer = await tool('write', { file: name, item: cold.item, writes: [{ op: 'set', path: 'layers/warmer', data: { kind: 'adjust', name: '圈的这块暖一点', adjust: { type: 'tone', light: 0, contrast: 0, warm: 60, saturation: 0 }, area: { item: cold.item, feather: 40 } } }] });
      assert.equal(warmer.written, true, JSON.stringify(warmer));
      const now2 = (await tool('read', { file: name, area: frame })).numbers;
      assert.ok(blue(now2) < blue(was) - 5, `没暖：${was.mean} → ${now2.mean}`);
      await tool('reply', { file: name, thread: cold.item, result: 'done', text: `圈的这块暖了一点：平均色 ${was.mean} → ${now2.mean}。` });
      assert.deepEqual((await stored(id)).warmer.area.points, points, '圈的点照批注填');
      await until('页面上暖了', () => run(`${DESK}.layer('warmer') !== null`));
      assert.equal(await patchOf(empty), out);
      const disk5 = await onDisk(id, name);
      const [red, , blueNow] = disk5.mean(u(0.72, 0.32)), [red4, , blue4] = disk4.mean(u(0.72, 0.32));
      assert.ok(blueNow - red < blue4 - red4 - 5 && disk5.same(disk4, dark) && disk5.same(disk4, empty), '文件里：圈的那块没暖，或别处动了');
      // 人自己也圈一块，只调这一块。
      await bar('area');
      await stroke(IOS ? line(c, d) : [c, d]);
      await click('.ca-chrome :is(.cc-pop, .cc-beside) [data-id="spot"]');
      const [spot] = await until('加上了', async () => Object.entries(await stored(id)).find(([one]) => one.startsWith('spot-')));
      await run(`(${DESK}.attempt('${spot}', { 'adjust.warm': 60 }, false), ${DESK}.settle(), null)`);
      await until('暖了', async () => (await stored(id))[spot].adjust.warm === 60);
      assert.equal(await patchOf(empty), out);
      if (IOS) await run('(window.__codaArtifacts.chrome.close(), window.__codaArtifacts.chrome.motion.tapped(), null)');
      await shot('真事：两处都调好');
      // 拖角、改字。
      await run(`(${DESK}.hold({ picked: { id: 'title', p: null } }), null)`);
      await sleep(500);
      const grab = await run("(() => { const { x, y, width } = document.querySelectorAll('.im-grab')[2].getBoundingClientRect(); return [x + width / 2, y + width / 2]; })()");
      await stroke(IOS ? line(grab, [grab[0] - 40, grab[1] - 14]) : [grab, [grab[0] - 80, grab[1] - 26]]);
      await until('小了', async () => (await stored(id)).title.text.size < Math.round(PW / 10));
      await settled();
      await sleep(500);
      const words = await onPage(await inkOf('title'));
      await twice(...words);
      await until('输入框开了', () => has('.im-edit'));
      await run("(() => { const box = document.querySelector('.im-edit'); box.setSelectionRange(box.value.length, box.value.length); return null; })()");
      await type('！');
      await sleep(200);
      await shot('真事：改字');
      assert.equal((await each('.ca-chrome .cc-hint')).join().includes('改字'), false, '已经在改了，教怎么改的那句收掉');
      if (IOS) await click('.ca-chrome button', '完成');
      else await tapPaper(u(0.05, 0.05));
      await until('改了', async () => (await stored(id)).title.text.t === '周末领养日！');
      await until('输入框收了', async () => !(await has('.im-edit')), 12_000);
      await settled();
      const now = await drawnNow();
      // 看旧版本再回来。
      if (IOS) await run('(window.__codaArtifacts.chrome.motion.tapped(), null)');
      await click('.ca-chrome .cc-tl [data-opens="name"]');
      const rows = '.ca-chrome [data-layer="name"] .cc-versions button';
      await until('版本列出来', async () => (await each(rows)).length >= 3);
      const [oldest] = (await each(rows, '(node) => node.dataset.id')).slice(-1);
      await click(`${rows}[data-id="${oldest}"]`);
      await until('那一版还没有标题', () => run(`${DESK}.viewing() && ${DESK}.layer('title') === null`));
      await settled();
      await sleep(300);
      await shot('真事：旧版本');
      await click('.ca-chrome .cc-bar[data-mode="review"] [data-id="leave"]');
      await until('回来了', () => run(`!${DESK}.viewing()`));
      if (IOS) await run('(window.__codaArtifacts.chrome.close(), window.__codaArtifacts.chrome.motion.tapped(), null)');
      await settled();
      await until('和去看之前一样', async () => (await drawnNow()) === now);
      return `中间亮度 ${numbers.join(' → ')}；平均色 ${was.mean} → ${now2.mean}`;
    },
  },
  {
    id: 'photo', title: '手机照片：竖着拍的、Display P3 的 JPG 照样摆正；写回去方向和色彩照旧，没碰的地方一个点不变；数出来的和文件对得上',
    async run() {
      const name = '竖着拍.jpg';
      const [w, h] = [1600, 1200];
      await writeFile(at(name), withParts(await jpgOf(await p3Of(picture(w, h, { seed: 20 }))), [[0xe1, exifOf({ turn: 6 })]]));
      await visit(name);
      const { id } = await plugin.buffer.open({ session: SESSION, path: name });
      const { w: sw, h: sh, space, kind } = (await stored(id)).canvas;
      assert.deepEqual([sw, sh, space, kind], [h, w, 'p3', 'jpeg']);
      assert.equal(await run("document.querySelector('.im-canvas').getContext('2d').getContextAttributes().colorSpace"), 'display-p3');
      const first = headOf(await readFile(at(name)));
      const spot = [700, 1100];
      const mine = (await patchOf(spot)).split(',').map(Number);
      const { numbers } = await tool('read', { file: name, area: [...spot, 60, 60] });
      const mean = [0, 1, 2].map((c) => mine.reduce((sum, v, i) => sum + (i % 4 === c ? v : 0), 0) / 3600);
      [1, 3, 5].forEach((at, c) => assert.ok(Math.abs(Number.parseInt(numbers.mean.slice(at, at + 2), 16) - mean[c]) <= 1.5, `助手数的 ${numbers.mean}，页面画的 ${mean.map(Math.round)}`));
      const old = await onDisk(id, name);
      await bar('add-text');
      await tapPaper([300, 400]);
      await until('输入框开了', () => has('.im-edit'));
      await type('竖着');
      await until('字进去了', () => run("document.querySelector('.im-edit').value === '竖着'"));
      if (IOS) await click('.ca-chrome button', '完成');
      else await tapPaper([60, 1500]);
      await until('写上了', async () => Object.values(await stored(id)).some((one) => one.text?.t === '竖着'));
      const now = await onDisk(id, name), again = headOf(await readFile(at(name)));
      assert.deepEqual([again.turn, again.space, again.w, again.h, again.icc.equals(first.icc)], [6, 'p3', h, w, true]);
      assert.ok(now.same(old, spot) && now.same(old, [900, 200]), '没碰的地方变了');
      await shot('竖着拍的');
    },
  },
  {
    id: 'color', title: '带 Adobe RGB 这类配置的图：屏幕上和系统自己换出来的一样，图层的小图也是；量出来的还是文件自己的数',
    async run() {
      const own = option('photo') && headOf(PHOTO).space === 'other';
      const name = `相机的${own ? EXT : '.png'}`, bytes = own ? PHOTO : await adobeOf(png(patches()));
      await writeFile(at(name), bytes);
      assert.equal(headOf(bytes).space, 'other');
      await visit(name);
      await run('document.fonts.ready.then(() => null)');
      // 先验尺子：页面上直接写的两块 CSS 颜色，截图里读出来得是它。
      await run(`(() => { for (const [i, color] of ['rgb(200 100 50)', 'color(display-p3 0.5 0.62 0.35)'].entries()) { const box = document.createElement('div'); box.className = 'ruler'; box.style.cssText = \`position:fixed;z-index:99999;left:\${100 + i * 60}px;top:300px;width:50px;height:50px;background:\${color}\`; document.body.append(box); } return null; })()`);
      await sleep(200);
      const ruler = await screenNow();
      const cssOf = (i) => meanOf(ruler.at, ...[110 + i * 60, 310, 140 + i * 60, 340].map((v) => Math.round(v * ruler.k))).mean;
      const p3 = [...convert(Uint8ClampedArray.of(...[0.5, 0.62, 0.35].map((v) => Math.round(v * 255)), 255), P3, SRGB).subarray(0, 3)];
      [[200, 100, 50], p3].forEach((wanted, i) => assert.ok(cssOf(i).every((v, c) => Math.abs(v - wanted[c]) <= 1.5), `尺子不准：第 ${i + 1} 块读出 ${cssOf(i)}，该是 ${wanted}`));
      await run("(document.querySelectorAll('.ruler').forEach((one) => one.remove()), null)");
      await sleep(100);

      if (!own) {
        const { decodePng } = await import('../vendor/open-artifacts/packages/image-editor/src/png.ts'), { w, data } = await decodePng(bytes);
        const part = Array.from({ length: 60 }, (_, y) => [...data.subarray(((200 + y) * w + 200) * 4, ((200 + y) * w + 260) * 4)]).flat();
        assert.equal(await patchOf([200, 200]), part.join());
      }
      const wanted = await srgbOf(bytes), seen = await screenNow();
      await writeFile(join(SHOTS, '颜色.png'), await page.shot());
      // 一半挑平的（里面的数差不多），一半挑艳的，颜色尽量各不一样；sRGB 装不下的、图被压着的地方不挑。
      const { zoom } = await run(`${DESK}.camera.get()`), side = Math.round(Math.max(Math.min(wanted.w, wanted.h) / 28, 16 / zoom)), found = []; // 屏幕上至少 16 点见方：再小，缩放时边上混进来的就占得多了
      for (let y = side; y + side * 2 < wanted.h; y += side) for (let x = side; x + side * 2 < wanted.w; x += side) {
        const { mean, spread } = meanOf(wanted.at, x, y, x + side, y + side);
        if (mean.every((v) => v > 6 && v < 249)) found.push({ x, y, mean, spread });
      }
      const spots = [];
      const vivid = ({ mean }) => Math.max(...mean) - Math.min(...mean), flat = [...found].sort((a, b) => a.spread - b.spread), bright = [...found].sort((a, b) => vivid(b) - vivid(a));
      for (const one of flat.slice(0, 120).flatMap((one, i) => (bright[i] ? [one, bright[i]] : [one]))) {
        const [l, t] = await onPage([one.x, one.y]), [r, b] = await onPage([one.x + side, one.y + side]);
        if (spots.length >= 12 || spots.some(({ mean }) => Math.hypot(...mean.map((v, c) => v - one.mean[c])) < 24)) continue;
        if (!(await run(`[[${l}, ${t}], [${r}, ${b}]].every(([x, y]) => document.elementFromPoint(x, y)?.closest('.im-stage'))`))) continue;
        // 截图上取整点，再倒回图上是哪一块：两边量的是同一片。
        const cut = [l, t, r, b].map((v) => Math.round(v * seen.k)), scale = side / (r - l);
        const back = cut.map((v, i) => (i % 2 ? one.y + (v / seen.k - t) * scale : one.x + (v / seen.k - l) * scale));
        spots.push({ ...one, mean: meanOf(wanted.at, ...back).mean, got: meanOf(seen.at, ...cut).mean });
      }
      assert.ok(spots.length >= 6, `只挑出 ${spots.length} 处`);
      const off = spots.map(({ mean, got }) => Math.max(...mean.map((v, c) => Math.abs(v - got[c]))));
      const list = spots.map(({ x, y, mean, got }, i) => `(${x},${y}) 该是 ${mean.map((v) => v.toFixed(1))} 画的 ${got.map((v) => v.toFixed(1))} 差 ${off[i].toFixed(1)}`);
      assert.ok(Math.max(...off) <= 2, `有几处差过 2：\n${list.join('\n')}`);
      // 图层里照片的小图：中间一块正方的，平均色也得对。
      if (!(await has('.im-layers'))) await bar('layers');
      await until('小图画好了', () => has('.im-row[data-layer-id="photo"] .im-thumb canvas'));
      const thumb = await run(`(() => { const node = document.querySelector('.im-row[data-layer-id="photo"] .im-thumb canvas'), { data } = node.getContext('2d').getImageData(0, 0, node.width, node.height); return [0, 1, 2].map((c) => data.reduce((sum, v, i) => sum + (i % 4 === c ? v : 0), 0) / (data.length / 4)); })()`);
      const n = await run(`${DESK}.pieces.coarse()`), [cw, ch] = [Math.ceil(wanted.w / n), Math.ceil(wanted.h / n)], box = Math.floor(Math.min(cw, ch) / 72) * 72;
      const [left, top] = [(cw - box) >> 1, Math.round((ch - box) * 0.42)].map((v) => v * n), whole = meanOf(wanted.at, left, top, Math.min(wanted.w, left + box * n), Math.min(wanted.h, top + box * n)).mean;
      assert.ok(thumb.every((v, c) => Math.abs(v - whole[c]) <= 3), `小图平均 ${thumb.map((v) => v.toFixed(1))}，该是 ${whole.map((v) => v.toFixed(1))}`);
      await shot('颜色-图层');
      return `小图平均差 ${Math.max(...thumb.map((v, c) => Math.abs(v - whole[c]))).toFixed(1)}；截图是 ${seen.profile} 的，画布是 ${await run("document.querySelector('.im-canvas').getContext('2d').getContextAttributes().colorSpace")}；${spots.length} 处最多差 ${Math.max(...off).toFixed(1)}${option('photo') ? `\n    ${list.join('\n    ')}` : ''}`;
    },
  },
  {
    id: 'webp', title: '有损的 WebP：第一次改的时候页面说一句「存回去是无损的」，只说一回；存出来是无损的，没碰的地方不变',
    async run() {
      const name = '网上存的.webp';
      const { w, h, data } = await decode(picture(900, 600));
      await writeFile(at(name), await webpOf({ w, h, data }, 80));
      await visit(name);
      const { id } = await plugin.buffer.open({ session: SESSION, path: name });
      const old = await onDisk(id, name);
      assert.match((await tool('read', { file: name })).note, /无损/);
      assert.equal(/无损/.test((await each('.ca-chrome .cc-hint')).join()), false, '还没改就说了');
      await run(`(${DESK}.act({ do: 'add', layer: ${DESK}.newId('text'), data: { kind: 'text', name: '字', at: [100, 200], text: { t: '好', size: 90, weight: 700, color: '#c02020', align: 'left', line: 1.2 } } }), null)`);
      await until('说了一句', async () => (await each('.ca-chrome .cc-hint')).join().includes('无损'));
      await shot('存回去是无损的');
      assert.equal((await until('写进去了', async () => { const one = await tool('read', { file: name }); return one.layers.length === 2 && one; })).note, undefined);
      const now = await onDisk(id, name);
      assert.ok(now.same(old, [600, 400]));
      assert.equal(headOf(await readFile(at(name))).note, undefined, '存出来的还是有损的');
    },
  },
  {
    id: 'tools', title: '助手用工具：放一张自己的图、看一眼只看一层和放大一块；写错的说得出为什么；页面跟着变',
    async run() {
      const { name, id } = await layered();
      await visit(name);
      const { layers } = await tool('read', { file: name });
      assert.deepEqual(layers.map((one) => one.id), ['photo', 'face', 'warm', 'title', 'logo']);
      await writeFile(at('素材.png'), picture(500, 250, { seed: 90 }));
      const wrote = await tool('write', { file: name, writes: [{ op: 'set', path: 'layers/badge', data: { kind: 'picture', name: '素材', src: '素材.png', at: u(0.7, 0.7), size: [250, 125] } }] });
      assert.deepEqual([wrote.boxes.badge.box, wrote.touched], [[...u(0.7, 0.7), 250, 125], undefined]);
      assert.deepEqual((await stored(id)).badge.of, [500, 250]);
      await until('页面上有了', () => run(`${DESK}.layer('badge') !== null`));
      await settled();
      const spot = u(0.7, 0.7).map((v) => v + 30);
      await patchOf(spot);
      await until('小图换成不缩的那一档', () => run(`${DESK}.pieces.held(${DESK}.layer('badge'))?.n === 1`));
      const [mine, seen] = [(await patchOf(spot)).split(',').map(Number), await decode(await lookAt({ file: name, area: [...spot, 60, 60] }))];
      // 小块整数倍放大到长边 800 左右交给助手：60 见方是 13 倍，取每一格正中那一点比。
      const times = seen.w / 60;
      assert.deepEqual([times, seen.h], [13, seen.w]);
      const centre = (at) => { const spot = at >> 2, [x, y] = [spot % 60, Math.floor(spot / 60)].map((v) => v * times + 6); return seen.data[(y * seen.w + x) * 4 + (at & 3)]; };
      const most = Math.max(...mine.map((v, i) => Math.abs(v - centre(i))));
      assert.ok(most <= 1, `助手看到的和页面画的差 ${most}`);
      const one = await decode(await lookAt({ file: name, only: 'badge' }));
      assert.ok(one.w > 0 && one.h > 0);
      await assert.rejects(lookAt({ file: name, only: 'warm' }), /没有样子/);
      const bad = await tool('write', { file: name, writes: [{ op: 'delete', path: 'layers/photo', ifMatch: layers[0].hash }] }).catch((error) => error);
      assert.match(bad.message, /删不掉/);
      const hash = (await tool('read', { file: name, ids: ['badge'] })).full[0].hash;
      assert.equal((await tool('write', { file: name, writes: [{ op: 'delete', path: 'layers/badge', ifMatch: hash }] })).written, true);
      await until('页面上没了', () => run(`${DESK}.layer('badge') === null`));
      await until('助手的素材没被动', async () => (await readFile(at('素材.png'))).length > 0);
    },
  },
  {
    id: 'keys', title: 'iPhone 改字：抬起手指的那一下就拿到光标；键盘占掉下半边，那行字和「完成」都露着；补的鼠标事件不抢光标；打完回到原来看着的地方', skip: !IOS,
    async run() {
      const { name, id } = await layered();
      await visit(name);
      const caret = () => run("document.activeElement === document.querySelector('.im-edit:not([data-done])')");
      const [x, y] = await onPage(await inkOf('title'));
      const before = await run(`${DESK}.camera.get()`);
      await press(x, y);
      // 第二下的抬起自己造：同一段脚本里就看光标，晚一步 iPhone 就不出键盘。
      const got = await run(`(() => { const send = ${FINGER}, at = [[${x}, ${y}]]; send(['pointerdown'], at); send(['pointerup'], at, window.__held); return document.activeElement === document.querySelector('.im-edit'); })()`);
      assert.equal(got, true, '抬起的那一下就拿到光标');
      // 手指点完系统补的那套鼠标事件：落在画面上的 mousedown 得拦下（不拦，真浏览器里焦点就从输入框走了）。造出来的事件本来就挪不动焦点，看的是拦没拦。
      const kept = await run("(() => { const stage = document.querySelector('.im-stage'), { x, y } = stage.getBoundingClientRect(); const stopped = () => !stage.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true, cancelable: true, clientX: x + 5, clientY: y + 200, detail: 1 })); return stopped(); })()");
      assert.equal(kept, true, '点在画面上的 mousedown 拦下了');
      assert.equal(await caret(), true);
      await keyboard(true);
      const low = height - KEYS;
      const seen = () => run("(() => { const box = document.querySelector('.im-edit').getBoundingClientRect(), done = [...document.querySelectorAll('.ca-chrome button')].find((one) => one.textContent === '完成').getBoundingClientRect(); return { box: [box.top, box.bottom], done: [done.top, done.bottom], size: parseFloat(getComputedStyle(document.querySelector('.im-edit')).fontSize) }; })()");
      await until('那行字和「完成」都在键盘上面', async () => { const { box, done } = await seen(); return box[0] > 50 && box[1] < done[0] && done[1] <= low; });
      assert.ok((await seen()).size >= 16.9, '小于 17 点系统会自己把整页放大');
      // 输入法里的字：没选定时换行、Esc 都不算打完；WebKit 先说定了、再给那一下回车，键码是 229。
      const field = (code) => run(`(() => { const box = document.querySelector('.im-edit'); ${code}; return null; })()`);
      await field("box.setSelectionRange(box.value.length, box.value.length); box.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })); box.setRangeText('kai xin', box.value.length, box.value.length, 'end'); box.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }))");
      await field("box.value = box.value.replace('kai xin', '开心'); box.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true })); box.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '开心' })); box.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape', keyCode: 229 }))");
      assert.equal(await caret(), true, '选定的那一下键归输入法');
      // 一直打到好几行，光标还露着。
      await field("box.value += '\\n第二行\\n第三行\\n第四行'; box.setSelectionRange(box.value.length, box.value.length); box.dispatchEvent(new InputEvent('input', { bubbles: true }))");
      await until('最后一行也露着', async () => { const { box, done } = await seen(); return box[1] <= done[0] + 1; });
      await sleep(300);
      await shot('键盘上来');
      // 打到一屏放不下，光标再挪回头一行：不能钻到左上、右上那两块底下。
      await field("box.value += '\\n五\\n六\\n七\\n八\\n九\\n十\\n十一\\n十二'; box.setSelectionRange(box.value.length, box.value.length); box.dispatchEvent(new InputEvent('input', { bubbles: true }))");
      await until('光标那一行又露着', async () => { const { box, done } = await seen(); return box[1] <= done[0] + 1 && box[0] < 0; });
      await field("box.setSelectionRange(0, 0); box.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowUp' }))");
      await until('头一行在左上、右上那两块下面', () => run("document.querySelector('.im-edit').getBoundingClientRect().top >= Math.max(...['.cc-tl', '.cc-tr'].map((one) => document.querySelector(`.ca-chrome ${one}`).getBoundingClientRect().bottom))"));
      await shot('光标回到头一行');
      await click('.ca-chrome button', '完成');
      await until('写进去了', async () => (await stored(id)).title.text.t === '周末领养日开心\n第二行\n第三行\n第四行\n五\n六\n七\n八\n九\n十\n十一\n十二');
      await keyboard(false);
      await until('回到原来看着的地方', async () => { const now = await run(`${DESK}.camera.get()`); return now.fitted === before.fitted && Math.abs(now.zoom - before.zoom) < 0.01; });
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
      const heic = await heicOf(picture(900, 700));
      await writeFile(at('相机里的.heic'), heic);
      await visit('相机里的.heic');
      await until('写着原因', async () => (await each('.ca-chrome .cc-notice')).join().includes('这种图看得了，存不回去'));
      if (!IOS) assert.deepEqual(await each('.ca-chrome .cc-bar [data-id]', '(node) => node.dataset.id'), ['layers', 'out', 'fit', 'in', 'tuck']);
      assert.deepEqual(await each('.ca-chrome .cc-problem .cc-text'), ['只能看'], '名字旁只说只能看，不说没存上');
      await tapPaper([300, 300]);
      await shot('只能看');
      await click('.ca-chrome .cc-notice button', '另存一份');
      await until('换到新的那份', () => run(`${DESK}?.layers.readOnly() === null && ${DESK}.docs().get('canvas')?.w === 900`), 15_000);
      assert.equal(await has('.ca-chrome .cc-notice'), false);
      assert.equal(headOf(await readFile(at('相机里的 2.png'))).kind, 'png');
      assert.ok((await readFile(at('相机里的.heic'))).equals(heic), '原来那份动了');
      const { id } = await plugin.buffer.open({ session: SESSION, path: '相机里的 2.png' });
      await run(`(${DESK}.act({ do: 'add', layer: ${DESK}.newId('text'), data: { kind: 'text', name: '字', at: [100, 200], text: { t: '好', size: 90, weight: 700, color: '#c02020', align: 'left', line: 1.2 } } }), null)`);
      await until('改得了', async () => Object.keys(await stored(id)).length === 3);
    },
  },
  {
    id: 'outside', title: '图在外面换过：换成新的那张，手上的放下；p3 的图画布跟着换颜色',
    async run() {
      const { name, id } = await layered();
      await visit(name);
      const dead = async (way) => { if (IOS && !(await has('.ca-chrome [data-layer="add"]'))) await click('.ca-chrome .cc-plus button', ''); return (await each(`.ca-chrome ${IOS ? '[data-layer="add"]' : '.cc-bar'} [data-id="${way}"]`, '(node) => node.disabled || node.getAttribute("aria-disabled") === "true"'))[0]; };
      await run(`(${DESK}.act({ do: 'move', layer: 'title', to: ${JSON.stringify(u(0.5, 0.5))} }), null)`);
      await landed();
      assert.equal(await dead('undo'), false);
      if (IOS) await tapPaper(u(0.5, 0.1));
      await tapPaper(await inkOf('title'));
      await plugin.buffer.flush(id);
      await writeFile(at(name), await p3Of(picture(800, 1000, { seed: 30 })));
      await until('换了', () => run(`${DESK}.docs().get('canvas').w === 800`), 15_000);
      await settled();
      assert.deepEqual(await run(`[${DESK}.hand.get().picked, document.querySelector('.im-canvas').getContext('2d').getContextAttributes().colorSpace]`), [null, 'display-p3']);
      assert.equal((await run(`${DESK}.camera.get()`)).fitted, true);
      // 撤销变灰、不报错；接着改，照样一步一步退。
      assert.match(await hint(), /图在外面换过，之前的撤销用不上了/);
      assert.deepEqual([await tops(), await dead('undo'), await dead('redo')], [[null, null], true, true]);
      await run(`(${DESK}.undo(), ${DESK}.act({ do: 'hide', layer: 'photo', hidden: true }), null)`);
      await until('又有得撤', async () => (await tops())[0] === '藏了「照片」');
      await landed();
      await run(`(${DESK}.undo(), null)`);
      await until('照片回来', async () => !(await stored(id)).photo.hidden);
    },
  },
  {
    id: 'trouble', title: '断线：名字再长也不挤出事的那句，点开看得到整句；连上就好',
    async run() {
      const { name } = await layered('一张名字特别特别长的照片，手机上放不下这么多字' + EXT);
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
  ...askSteps({ starts, SESSION,
    IOS, WEBKIT, DESK, ALL, KEYS, height, width, told, plugin, page: { current: () => page }, store, field, sleep, u,
    run, until, has, each, click, press, bar, shot, type, stroke, onPage, tapPaper, inkOf, layered, visit, keyboard, threads, tool, agent, stored, settled, net, hold, pins, service, retype, typed, escape, said, blankFile,
  }),
  ...cropSteps({ DESK, PW, PH, plugin, SESSION, run, until, shot, layered, visit, settled, patchOf, onPage, stored, bar, click, stroke, line, has, each, press, page: () => page, blankFile, paintedFile, said, hintSeen, told, IOS, WEBKIT }),
  ...areaSteps({ tool, putImage: (name, image) => writeFile(at(name), png(image)), noPick, DESK, PW, PH, sleep, run, until, shot, layered, visit, settled, onPage, stored, bar, click, each, has, press, page: () => page, hold, tapPaper, say, paintedFile, jpgFile, savedFile: (name) => readFile(at(name)), said, plugin, SESSION, IOS, WEBKIT, width, height }),
  ...pickSteps({ DESK, SESSION, plugin, pick, fake, run, until, sleep, shot, visit, settled, paintedFile, onPage, stored, bar, click, each, has, press, stroke, line, said, page: () => page, IOS }),
  ...pickRealSteps({ DESK, SESSION, photos: REAL && option('pick-photos'), plugin, at, run, until, shot, visit, onPage, bar, click, press, said }),
  ...pickGetSteps({ opened, DESK, PW, PH, pick, run, until, sleep, shot, layered, visit, settled, onPage, bar, click, each, has, press, stroke, line, said, IOS, width, height }),
  ...pieceSteps({ DESK, plugin, SESSION, run, until, sleep, shot, visit, settled, paintedFile, onPage, onPaper, tapPaper, stored, click, stroke, line, each, say, pins, store, tool, said, at, png, IOS, width, height }),
  ...toneSteps({ DESK, PW, PH, plugin, SESSION, run, until, sleep, shot, layered, visit, settled, patchOf, stored, agent, click, stroke, line, each, page: () => page, hold, drawnNow, oneLine, tool, png: at, IOS, WEBKIT,
    async propose(input) { // 助手给一块面板，点开它
      const { thread } = await tool('propose', input);
      await until('提议到了页面上', () => has(`[data-comment-pin="${thread}"][data-opens="tune"]`));
      await openTunePanel({ press: (selector) => click(selector), has, until }, 'board', thread);
      return thread;
    } }),
  ...imageStartSteps({
    IOS, WEBKIT, ALL, SESSION, store, run, until, sleep, has, each, click, bar, shot, type, tapPaper, inkOf, layered, visit, tool, service, told, starts, pins,
  }),
];

/* ---- 跑 ---- */

let ended = false;
async function finish(code) {
  if (ended) return;
  ended = true;
  clearTimeout(watchdog);
  await browser.close();
  server.closeAllConnections?.();
  server.close();
  await plugin.buffer.close().catch((error) => console.error(`缓冲层关闭时出错：${error.message}`));
  await plugin.deactivate();
  pick.close();
  const left = await Promise.race([Promise.all(kids.map(({ exited }) => exited)).then(() => false), sleep(5000).then(() => true)]);
  if (left) {
    console.error('✗ 算图的进程没停下来');
    code = 1;
  }
  await rm(WORKSPACE, { recursive: true, force: true });
  process.exit(code);
}
STEPS.push(...backImageSteps({
  run, each, until, sleep, IOS, DESK, onPage, u, layered, visit, say, tapPaper, inkOf, stored, tool, bar, stroke, line, click, has, shot, agent, BY_RING, type, twice, workspace: WORKSPACE,
  openTunePanel: (thread) => openTunePanel({ press: (selector) => click(selector), has, until }, 'board', thread),
  placeOld: (name, version) => placeOld(name, { buffer: plugin.buffer, session: SESSION, workspace: WORKSPACE, state: STATE }, version),
}));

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
    Object.assign(net, { offline: false, mail: null, deaf: false, lose: null, how: null });
    for (const { free } of [...held.values()]) free();
  }
  if (page && !browser.lost) await leave();
  const real = problems.filter((one) => !/Failed to load resource|net::ERR|Load failed|allow-same-origin|willReadFrequently/.test(one));
  if (real.length > 0) {
    failed += 1;
    console.log(`✗ console  页面里有没处理的错误\n    ${[...new Set(real)].slice(0, 8).join('\n    ')}`);
  } else if (!browser.lost) console.log('✓ console  页面里没有没处理的错误');
  if (slow.length > 0) console.log(`双击重来了 ${slow.length} 回：两下隔了 ${slow.join('、')} 毫秒`);
  console.log(`\n${failed ? `${failed} 项不通过` : '都通过'}；截图在 ${SHOTS}`);
} catch (error) {
  failed += 1;
  console.error('测试台没跑完：', error);
}
await finish(failed ? 1 : 0);
