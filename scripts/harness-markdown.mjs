// 文档（Markdown）界面的测试台：真的插件模块、真的视图、本机无头 Chrome，外框和白板的测试台共用一份（harness-host.mjs）。
//   node scripts/harness-markdown.mjs            Mac 的尺寸
//   node scripts/harness-markdown.mjs --ios      iPhone 的尺寸
//   node scripts/harness-markdown.mjs --size=320x700   换一个尺寸
//   node scripts/harness-markdown.mjs --only=preview,big   只跑名字以这些开头的
//   node scripts/harness-markdown.mjs --quick [--ios]   只跑要紧的几步（清单在 harness-quick.mjs，项目检查跑的就是它）
// 每项检查用自己的一份文件，经「换文件」（桥的 context 事件）打开，所以每项都顺带走了一次切换。截图在 .cache/harness-markdown/<mac|phone>/shots/。
// 助手的改动走它自己的工具（coda-artifacts/text@1 的 write）；外部改动直接写文件；断网、丢回答、慢由下面的 net 造。
// 测不到的：WebKit、真机的输入法。组字用 CDP 的接口模拟。
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, utimes, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as plugin from '../plugin/main.mjs';
import { headingsOf } from '../plugin/lib/oa/md-headings.mjs';
import { makeAnchor } from '../plugin/lib/text/anchor.mjs';
import { ARTIFACT_KIND, TEXT_KIND } from '../plugin/lib/tools.mjs';
import { launch } from './cdp.mjs';
import { sameComposer } from './composer-shape.mjs';
import { laterToday, reviewBar, reviewBarWrong } from './board-hands.mjs';
import { editorSource } from '../test/support/editor.mjs';
import { HEADING_WAYS, pieced } from '../test/support/heading-ways.mjs';
import { wordsIn } from '../test/support/place-said.mjs';
import { docChromeChecks, openTunePanel } from './chrome-steps.mjs';
import { focusTextChecks } from './harness-focus.mjs';
import { backTextChecks, placeOld } from './harness-back.mjs';
import { mockStart } from './start-rig.mjs';
import { startSteps } from './start-steps.mjs';
import { mermaidChecks } from './harness-mermaid.mjs';
import { severalSteps } from './markdown-steps-several.mjs';
import { wordsSteps } from './markdown-steps-words.mjs';
import { mockTurns } from './turns-rig.mjs';
import { QUICK_STEPS } from './harness-quick.mjs';
import { ENTRY, TYPES, entryHtml, hostPage, relay, spent, spawnHere } from './harness-host.mjs';

const { unwritten } = await editorSource()('markdown-editor/src/opening');
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PLUGIN = join(ROOT, 'plugin');
const IOS = process.argv.includes('--ios');
const NAME = IOS ? 'phone' : 'mac';
const WORK = join(ROOT, '.cache', 'harness-markdown', NAME); // 两种尺寸各用各的，截图不互相盖掉
const SHOTS = join(WORK, 'shots');
// --quick：只跑清单里的步骤（见 harness-quick.mjs）。
const QUICK = process.argv.includes('--quick') ? QUICK_STEPS.markdown[IOS ? 'ios' : 'mac'] : null;
const ONLY = QUICK ?? process.argv.find((arg) => arg.startsWith('--only='))?.slice(7).split(',') ?? null;
const SIZE = process.argv.find((arg) => arg.startsWith('--size='))?.slice(7).split('x').map(Number) ?? null;
const DEVICE = { ...(IOS ? { width: 390, height: 844, mobile: true } : { width: 980, height: 720 }), ...(SIZE ? { width: SIZE[0], height: SIZE[1] } : {}) };
const SESSION = 'harness-session';
const SIBLING = 'harness-sibling'; // 同一个目录的另一个会话
const HOST = 'coda-harness.test'; // 不是安全上下文，和真机一样
const HOLD_OVER = IOS ? null : 32 * 1024;
const TOTAL_MS = 1_800_000; // 软件渲染整组一遍要十分钟上下，机器忙时更久

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---- 模块 ----

const services = new Map();
const providers = new Map();
const operations = new Map();
const turns = mockTurns(SESSION);
await rm(WORK, { recursive: true, force: true });
await mkdir(join(WORK, 'state'), { recursive: true });
await mkdir(SHOTS, { recursive: true });
const WORKSPACE = await realpath(await mkdtemp(join(tmpdir(), 'coda-artifacts-markdown-')));
const elsewhere = new Map(); // 会话 → 别的工作目录。有了才算在一个项目里：只有「接过来」一步要，别的步骤不受影响
let uploads = null; // 宿主给的上传目录；只有看附件的一步给
const register = (map, key, value) => {
  map.set(key, value);
  return { dispose: () => map.delete(key) };
};
const coda = {
  plugin: { id: 'coda-artifacts', path: PLUGIN, state: join(WORK, 'state') },
  views: { register: (id, provider) => register(providers, id, provider) },
  serve: async (id, handler) => register(services, id, handler),
  query: async ({ id }) => ({ state: 'ready', path: elsewhere.get(id) ?? WORKSPACE, project: elsewhere.size > 0 ? { id: 'harness', name: '测试台' } : null, ...(uploads ? { uploadsPath: uploads } : {}) }),
  list: async () => [SESSION, SIBLING].map((id) => ({ id, spec: { project: 'harness', parent: null }, status: { title: id === SESSION ? '改文档的会话' : '另一个会话', archived: false } })),
  handle: (kind, operation, handler) => register(operations, `${kind} ${operation}`, handler),
  stream: async () => ({ dispose: () => {} }),
  replace: async () => {},
  spawn: spawnHere,
  error: (code, message, more = {}) => Object.assign(new Error(message), { code, ...more }),
  watch: turns.watch,
};
const starts = mockStart(turns);
const start = () => plugin.activate(starts.wrap(coda), { heartbeatMs: 2000, ...starts.options });
await start();
const restart = async () => {
  await plugin.buffer.close();
  await start();
};

const at = (name) => join(WORKSPACE, name);
const onDisk = (name) => readFile(at(name), 'utf8');
const asAgent = { caller: { local: true, parent: { kind: 'coda/thread@1', id: SESSION, get turnId() { return turns.id; } } } };
const tool = (operation, input) => operations.get(`${TEXT_KIND} ${operation}`)(input, asAgent);
/** 助手的批注和版本工具。 */
const artifact = (operation, input) => operations.get(`${ARTIFACT_KIND} ${operation}`)(input, asAgent);
/** 助手把 `old` 换成 `next`：和真的助手一样先读再写，人刚好又改了就照工具说的重新读。 */
async function agent(name, old, next, item) {
  for (let tries = 0; tries < 20; tries += 1) {
    for (let from = 1; from;) from = (await tool('read', { file: name, from })).next; // 长文件分段给，要读到底才能改
    const { written, stale, message } = await tool('write', { file: name, edits: [{ old, new: next }], ...(item ? { item } : {}) });
    if (written) return;
    if (!stale) throw new Error(`助手没写进去：${message}`);
  }
  throw new Error('助手一直没写进去');
}

// ---- HTTP ----

// offline：视图连不上模块（写、快照、事件流都断）；lose：下一次写 'request' 没送到、'answer' 送到了但没有回答；delay：每个请求多等多久。
// held：扣住路径里有 part 的请求的回答（模块照办，事件照发）；before 时请求先别交给模块；part 以 /view/ 开头时扣的是视图自己的文件。release() 放行。
// arrived、writes、refused 记到了几次写、交给模块几次、几次对不上依据（409）。
// opened 记下交给系统浏览器开的网页；posted 记下视图交给模块的消息（诊断报告走这里）。
const net = { offline: false, lose: null, delay: 0, held: null, streams: new Set(), arrived: 0, writes: 0, refused: 0, paths: [], opened: [], unheard: null, broken: null, posted: [], fragile: null, recents: [], copied: [], backs: [], pages: new Set(), left: new Set() };
let view = null; // { push(event) }：给宿主页的事件
const read = async (req) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
};

async function serveService(req, res, url) {
  const [, , id, ...rest] = url.pathname.split('/');
  const route = rest.join('/');
  const events = /^files\/[^/]+\/events$/.test(route);
  const writing = /^files\/[^/]+\/write$/.test(route);
  const body = req.method === 'GET' ? null : await read(req);
  if (writing) net.arrived += 1;
  if (net.delay) await sleep(net.delay);
  if (net.offline) return res.destroy();
  if (writing) net.writes += 1;
  const lose = writing ? net.lose : null;
  if (lose) net.lose = null;
  if (lose === 'request') return res.destroy();
  const aborted = new AbortController();
  res.on('close', () => aborted.abort());
  if (events) {
    net.streams.add(res);
    res.on('close', () => net.streams.delete(res));
  }
  if (net.held?.before && `${id}/${route}`.includes(net.held.part) && (await net.held.gate)) return res.writeHead(503, { 'access-control-allow-origin': '*' }).end(); // 放行时说了丢掉。掐连接的话浏览器会自己重发一遍
  if (id === 'boards' && ['enter', 'keep'].includes(route)) {
    const { by } = JSON.parse(body);
    if (net.left.has(by)) return res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }).end('{}');
    net.pages.add(by);
  }
  const response = await services.get(id)(new Request(`http://service/${route}${url.search}`, { method: req.method, headers: req.headers, body }), { caller: { local: true }, signal: aborted.signal });
  if (net.held && !net.held.before && `${id}/${route}`.includes(net.held.part)) await net.held.gate;
  // 每一次「最近改过的」回了什么：点开名字以后手上的是上一次的单子，要等这一次的换上。
  if (route === 'recent' && response.ok) net.recents.push((await response.clone().json()).files.map((file) => file.path));
  if (writing && response.status === 409) net.refused += 1;
  // 做了，回答换成模块自己出错（`broken`：哪些路由）。
  // fragile：{ path, after }，这个文件打开过 after 次以后就打不开了。
  const breaks = net.fragile && route === 'open' && JSON.parse(body).path === net.fragile.path && net.fragile.after-- <= 0;
  if (breaks || net.broken?.test(route)) return res.writeHead(500, { 'content-type': TYPES['.json'], 'access-control-allow-origin': '*' }).end(JSON.stringify({ error: { code: 'internal', message: '测试台造的出错' } }));
  // 做了，回答不给（`unheard`：哪些路由）。
  if (lose === 'answer' || net.unheard?.test(route)) return res.destroy();
  res.writeHead(response.status, { ...Object.fromEntries(response.headers), 'access-control-allow-origin': '*' });
  if (!response.body) return res.end();
  await relay(response.body, res, { holdOver: events ? HOLD_OVER : null });
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, ORIGIN);
  net.paths.push(url.pathname);
  try {
    if (url.pathname === '/') return res.writeHead(200, { 'content-type': TYPES['.html'] }).end(hostPage(ORIGIN));
    if (url.pathname === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      res.write(': open\n\n');
      const handlers = {};
      const mine = { postMessage: (message) => res.write(`data: ${JSON.stringify(message)}\n\n`), onMessage: (fn) => { handlers.message = fn; }, onContext() {}, onClose(fn) { handlers.close = fn; } };
      providers.get('board').open({ id: 'harness-view', view: 'board', context: { session: SESSION, args: null }, caller: { local: true }, ...mine });
      view = { handlers };
      req.on('close', () => handlers.close?.());
      return;
    }
    if (url.pathname === '/bridge') {
      const { method, params } = JSON.parse(await read(req));
      if (method === 'post') {
        net.posted.push(params.message);
        await view?.handlers.message?.(params.message);
      }
      if (method === 'open') net.opened.push(params.url);
      if (method === 'copy') net.copied.push(params.text);
      if (method === 'back') net.backs.push(params.path);
      if (method === 'state') kept = params.value;
      return res.writeHead(200, { 'content-type': TYPES['.json'] }).end(JSON.stringify({ value: null }));
    }
    if (url.pathname.startsWith('/service/')) return await serveService(req, res, url);
    const file = normalize(decodeURIComponent(url.pathname.slice('/view/'.length)));
    if (url.pathname.startsWith('/view/') && !file.startsWith('..')) {
      if (net.held?.part.startsWith('/view/') && url.pathname.includes(net.held.part)) await net.held.gate;
      const body = await readFile(join(PLUGIN, file)).catch(() => null);
      if (body) {
        res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
        return res.end(file === ENTRY ? entryHtml(body, { origin: ORIGIN, session: SESSION, platform: IOS ? 'ios' : 'mac', args: opening, limits: true, state: kept }) : body);
      }
    }
    res.writeHead(404, { 'access-control-allow-origin': '*' }).end();
  } catch (error) {
    if (!res.destroyed && !res.headersSent) res.writeHead(500).end();
    if (!net.offline) console.error('测试台服务出错：', error);
  }
});
let ORIGIN = 'http://localhost';
let opening = null; // 整页打开时给视图的参数
let kept = null; // 视图最后存的那一格（window.coda.setState），换一页再给它
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
ORIGIN = `http://${HOST}:${server.address().port}`;

// ---- 浏览器 ----

// 平时用软件渲染，哪台机器都一样；HARNESS_GPU=1 用这台机器的显卡。和白板、首页的测试台一致。
const DRAW = process.env.HARNESS_GPU ? ['--use-angle=metal', '--enable-gpu-rasterization', '--ignore-gpu-blocklist'] : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const browser = await launch({ args: [`--host-resolver-rules=MAP ${HOST} 127.0.0.1`, ...DRAW], scale: IOS ? 3 : null });
let page; // 宿主页
const pages = []; // 开过的每一页，最后一起核对有没有没处理的错误
let frame; // 视图
const ev = (code) => frame.evaluate(code);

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
    if (left <= 0) throw new Error(`${ms / 1000} 秒内没有等到：${what}（最后是 ${JSON.stringify(last)?.slice(0, 4000)}；栏上：${await status().catch(() => '?')}）`);
    await sleep(40);
  }
}

/** 整页打开宿主页，视图直接打开 `path`（给对象就原样当视图的参数）。 */
async function visit(path, { dark = false } = {}) {
  opening = typeof path === 'string' ? { path } : path;
  net.paths.length = 0;
  if (page) await page.close();
  page = await browser.page({ ...DEVICE, dark });
  pages.push(page);
  await page.goto(`${ORIGIN}/`);
  // 机器忙时浏览器刚起来，头一页要过十秒才有：等不到整套就停了，所以给足。
  frame = await until('视图的框', () => page.frame(), 60_000);
  await until('视图载入', () => ev('document.readyState === "complete"'), 60_000);
}
/** 不重新载入，换一个文件（或会话）：和 Coda 客户端一样经桥的 context 事件。`count`：人每点开一次换一个的编号，旧客户端不给。 */
const go = (path, session = SESSION, count = undefined) => {
  if (session === SESSION) opening = { path }; // 重新载入照最近给的参数给，和真的宿主一样
  return page.evaluate(`document.getElementById('view').contentWindow.postMessage({ codaView: 'event', name: 'context', value: ${JSON.stringify({ session, args: { path }, opening: count })} }, '*')`);
};

const status = () => ev(`document.querySelector('.ca-status').textContent`);
const text = () => ev(`[...document.querySelectorAll('.cm-content .cm-line')].map((line) => line.textContent).join('\\n')`);
const shownIs = (wanted) => until(`正文是 ${JSON.stringify(wanted)}`, async () => (await text()) === wanted || Promise.reject(new Error(await text())));
const saved = (ms) => until('已保存', async () => (await status()) === '已保存', ms);
const diskIs = (name, wanted) => until(`文件是 ${JSON.stringify(wanted)}`, async () => (await onDisk(name)) === wanted || Promise.reject(new Error(await onDisk(name))));

/** 光标放到正文里 `found` 这几个字的后面（经浏览器的选区，和点一下一样）。 */
async function caret(found) {
  // 框还没有焦点时先真的点一下正文：框里的脚本自己要不来焦点。
  if (!(await ev('document.hasFocus()'))) {
    await click('.cm-line');
    await until('框有焦点', () => ev('document.hasFocus()'));
  }
  await ev(`(() => {
    const content = document.querySelector('.cm-content');
    content.focus();
    const walk = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walk.nextNode()) nodes.push(walk.currentNode);
    let all = '';
    const starts = nodes.map((node) => { const at = all.length; all += node.data; return at; });
    const wanted = ${JSON.stringify(found)};
    const end = all.indexOf(wanted) + wanted.length;
    if (end < wanted.length) throw new Error('正文里没有「' + wanted + '」');
    const n = starts.findLastIndex((from) => from < end);
    getSelection().collapse(nodes[n], end - starts[n]);
    // 当场让编辑器读到，不等浏览器晚一步才发的 selectionchange：正文刚拿回焦点时，中间来一次别处的刷新（批注存好了、别人改了），
    // 编辑器会把原来的选区写回去，接着打的字就顶掉那时选着的几个字。
    document.dispatchEvent(new Event('selectionchange'));
  })()`);
  await sleep(30);
}
/** 光标前后各几个字。 */
const around = (n = 4) => ev(`(() => { const s = getSelection(); const line = s.focusNode.parentElement.closest('.cm-line'); const r = document.createRange(); r.setStart(line, 0); r.setEnd(s.focusNode, s.focusOffset); const before = r.toString(); return before.slice(-${n}) + '|' + line.textContent.slice(before.length, before.length + ${n}); })()`);
/**
 * 一次把几个字放进正文（和输入法上屏一样）。后面要撤销一次退掉它们的都用这个，不用 `frame.type`：
 * 编辑器把隔了 500 毫秒以上的两次输入记成两步，一个字一个字打，机器慢时撤一次就只退掉最后几个。
 */
const enter = (words) => frame.insert(words);
const undo = () => frame.key('z', { modifiers: process.platform === 'darwin' ? 4 : 2 });
const redo = () => frame.key('z', { modifiers: (process.platform === 'darwin' ? 4 : 2) | 8 });

// 连 shadow root 里的一起找（批注的卡片、列表画在里面）。
const ALL = `((selector) => { const out = []; const walk = (root) => { out.push(...root.querySelectorAll(selector)); for (const node of root.querySelectorAll('*')) if (node.shadowRoot) walk(node.shadowRoot); }; walk(document); return out; })`;
/** 每个 `selector` 用 `look`（一个函数的源码）看一眼。 */
const each = (selector, look = '(node) => node.textContent') => ev(`${ALL}(${JSON.stringify(selector)}).filter((one) => one.getClientRects().length > 0).map(${look})`);

/**
 * `look`（页面里的一个函数，回答位置）连着四帧量出来一样才算停稳，回答它；没有可量的回答 null。气泡弹出、内容长高、正文滚过去都有动画，
 * 途中量的位置点下去会点到别处；隔固定的时间量两次不够，机器忙的时候那段时间里可能一帧都没画。
 */
const settled = (look) => ev(`(async () => {
  const look = ${look};
  const until = performance.now() + 10_000;
  for (let last = null, same = 0; ; ) {
    const now = look();
    if (!now) return null;
    const seen = JSON.stringify(now);
    same = seen === last ? same + 1 : 0;
    if (same >= 3) return now;
    if (performance.now() > until) throw new Error('10 秒还没停稳');
    last = seen;
    await new Promise((done) => requestAnimationFrame(done));
  }
})()`);


/** 和 `settled` 一个标准，用在要问页面好几次才量得出来的 `probe` 上：连着四帧一样才算停稳，没有可量的就接着等。 */
async function rested(probe) {
  let [last, same] = [null, 0];
  return until('停稳', async () => {
    for (;;) {
      const now = await probe();
      if (!now) return null;
      const seen = JSON.stringify(now);
      same = seen === last ? same + 1 : 0;
      last = seen;
      if (same >= 3) return now;
      if (same === 0) return null;
      await ev('new Promise((done) => requestAnimationFrame(() => done(true)))');
    }
  });
}

/** 等页面画过 `count` 帧。要证明「没有再动」时用它：产品隔几帧才办的事，按帧等才一定等得到，按毫秒等机器慢时可能一帧都没画。 */
const frames = (count) => ev(`new Promise((done) => { const next = (left) => requestAnimationFrame(() => (left > 1 ? next(left - 1) : done(true))); next(${count}); })`);

/** 真的点一下 `selector`（文字含 `label` 的那个），先确认停稳了、没被盖住。 */
async function click(selector, label = '') {
  const spot = await until(`能点「${label || selector}」`, () => settled(`() => {
    const node = ${ALL}(${JSON.stringify(selector)}).find((one) => one.textContent.includes(${JSON.stringify(label)}) && one.getClientRects().length > 0);
    if (!node) return null;
    node.scrollIntoView({ block: 'nearest' });
    const { x, y, width, height } = node.getBoundingClientRect();
    const spot = { x: x + width / 2, y: y + height / 2 };
    let hit = document.elementFromPoint(spot.x, spot.y);
    while (hit?.shadowRoot?.elementFromPoint(spot.x, spot.y)) { const inner = hit.shadowRoot.elementFromPoint(spot.x, spot.y); if (inner === hit) break; hit = inner; }
    if (!node.contains(hit)) throw new Error('被盖住了：' + hit?.outerHTML.slice(0, 120));
    return spot;
  }`));
  await frame.click(spot.x, spot.y);
}

/** 选中 `within` 里的 `found` 这几个字，像人选的一样：Mac 上真的拖，手机上直接给选区（长按弹的系统菜单模拟不了）。 */
async function pick(found, within = '.cm-content') {
  if (!(await ev('document.hasFocus()'))) {
    await click(`${within} > *`);
    await until('框有焦点', () => ev('document.hasFocus()'));
  }
  const [a, b] = await settled(`() => {
    const root = [...document.querySelectorAll(${JSON.stringify(within)})].find((one) => one.getClientRects().length > 0);
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walk.nextNode()) nodes.push(walk.currentNode);
    let all = '';
    const starts = nodes.map((node) => { const at = all.length; all += node.data; return at; });
    const wanted = ${JSON.stringify(found)};
    const from = all.indexOf(wanted);
    if (from < 0) throw new Error('没有「' + wanted + '」');
    const to = from + wanted.length;
    const [n, m] = [starts.findLastIndex((at) => at <= from), starts.findLastIndex((at) => at < to)];
    const range = document.createRange();
    range.setStart(nodes[n], from - starts[n]);
    range.setEnd(nodes[m], to - starts[m]);
    range.startContainer.parentElement.scrollIntoView({ block: 'nearest' });
    ${IOS ? `if (root.isContentEditable) root.focus(); getSelection().setBaseAndExtent(range.startContainer, range.startOffset, range.endContainer, range.endOffset);` : ''}
    const rects = [...range.getClientRects()].filter((rect) => rect.width > 0);
    const [first, last] = [rects[0], rects.at(-1)];
    return [{ x: first.left + 0.5, y: first.top + first.height / 2 }, { x: last.right - 0.5, y: last.top + last.height / 2 }];
  }`);
  if (IOS) return sleep(60);
  const mouse = (type, spot, more = {}) => frame.call('Input.dispatchMouseEvent', { type, ...spot, ...more });
  await mouse('mousePressed', a, { button: 'left', clickCount: 1 });
  await mouse('mouseMoved', { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, { buttons: 1, button: 'left' });
  await mouse('mouseMoved', b, { buttons: 1, button: 'left' });
  await mouse('mouseReleased', b, { button: 'left', clickCount: 1 });
  await sleep(60);
}

/** 扣住路径里有 `part` 的请求：默认扣回答（模块照办），`before` 时请求先别交给模块，这时 release(true) 是丢掉、不再交。 */
function hold(part, { before = false } = {}) {
  const gate = Promise.withResolvers();
  net.held = { part, before, gate: gate.promise, release: (drop = false) => ((net.held = null), gate.resolve(drop)) };
}
const holdCommit = (options) => hold('/commit', options);

async function shot(name) {
  const file = join(SHOTS, `${NAME}-${name}.png`);
  await writeFile(file, await page.screenshot());
  return file;
}

// ---- 检查 ----

let files = 0;
/** 写一份新文件、打开、等正文出来，切到编辑（`editing: false` 留在打开时的预览）。回答文件名。 */
async function open(content, { name = `doc-${++files}.md`, shown = content, editing = true } = {}) {
  await writeFile(at(name), content);
  await go(name);
  await until(`打开 ${name}`, () => ev(`document.querySelector('.ca-path').textContent === ${JSON.stringify(name)} && Boolean(document.querySelector('.cm-content'))`));
  const start = unwritten(content) ? '编辑' : '预览';
  assert.equal(await looking(), start, `打开该是${start}`);
  if (editing) await mode('编辑');
  if (shown !== null) await shownIs(shown);
  await saved();
  return name;
}

const checks = [];
const check = (id, title, run) => checks.push({ id, title, run });
// 有些东西还没搬进界面外框，查它们的几项先跳过。哪一路搬过来了，改到新位置、从这里删掉。
const WAITING = {};
const SKIPPED = new Map(Object.entries(WAITING).flatMap(([lane, ids]) => ids.map((id) => [id, lane])));
const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const DOC = '# 发布计划\n\n第一段。\n\n第二段。\n';
/** 现在是哪一种看法。 */
const looking = () => ev(`document.querySelector('.md-source').hidden ? '预览' : '编辑'`);
/** 文档界面的样子：几个节点的算出来的样式。预览里放齐各种节点，先切过去再切回来。 */
async function lookOfDocument() {
  await mode('编辑');
  const styles = (selectors) => ev(`Object.fromEntries(${JSON.stringify(selectors)}.map((selector) => {
    const node = document.querySelector(selector);
    const style = node && getComputedStyle(node);
    return [selector, style && ['display', 'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'color', 'backgroundColor', 'margin', 'padding', 'listStyleType', 'borderTopWidth', 'boxSizing', 'textDecorationLine', 'verticalAlign', 'overflow'].map((name) => style[name]).join(' / ')];
  }))`);
  const source = await styles(['html', 'body', '#root', '.md-page', '.cm-scroller', '.cm-content', '.cm-line', '.md-h1', '.ca-chrome .cc-tl button']);
  await mode('预览');
  await until('预览', () => ev(`Boolean(document.querySelector('.md-preview:not([hidden]) table'))`));
  const preview = await styles(['h1', 'h2', 'p', 'a', 'ul', 'ol', 'li', 'blockquote', 'table', 'th', 'td', 'pre', 'code', 'strong', 'em', 'hr', 'img'].map((tag) => `.md-preview ${tag}`));
  await mode('编辑');
  for (const [selector, style] of Object.entries({ ...source, ...preview })) assert.ok(style, `没有 ${selector}，比不了`);
  return { ...source, ...preview };
}
const requested = (part) => net.paths.filter((path) => path.includes(part)).length;

check('isolated', '打开文档不载入白板的编辑器，打开白板不载入文档的；来回换，样式互不串', async () => {
  await writeFile(at('first.md'), DOC);
  await writeFile(at('looks.md'), `${SAMPLE}\n---\n\n- 项\n\n![图](${PIXEL})\n`);
  await writeFile(at('demo.board.json'), await readFile(join(PLUGIN, 'fixtures', 'sample.board.json')));
  await visit('first.md');
  await shownIs(DOC);
  await saved();
  assert.deepEqual([requested('/view/editor/'), requested('/view/lib/proposal/kits/board'), requested('board-paths')], [0, 0, 0], '打开文档时取了白板的东西');
  assert.ok(requested('/view/editor-markdown/') > 0);
  const shared = [...new Set(net.paths.filter((path) => path.startsWith('/view/lib/')).map((path) => path.slice('/view/lib/'.length)))].sort();
  assert.deepEqual(shared, ['errors.mjs', 'formats/board-names.mjs', 'json.mjs', 'merge-patch.mjs', 'names.mjs', 'oa/front-matter.mjs', 'proposal/apply.mjs', 'proposal/kits/markdown.mjs', 'proposal/sandbox.mjs', 'proposal/schema.mjs', 'proposal/shelf.mjs', 'proposal/source.mjs', 'proposal/values.mjs',
    'text.mjs', 'text/anchor.mjs', 'text/compare.mjs', 'text/diff.mjs', 'text/drift.mjs', 'text/fuzzy.mjs', 'text/marks.mjs', 'text/merge.mjs', 'text/origin.mjs', 'text/spans.mjs', 'text/sync.mjs', 'text/title.mjs'], '视图多载入了模块的文件');
  if (!IOS) await until('按钮', () => ev(`document.querySelectorAll('.ca-chrome .cc-bar [data-id="mode"] button').length === 2`));
  await go('looks.md');
  await until('打开', async () => (await text()).includes('三季度发布计划'));
  const fresh = await lookOfDocument();

  await visit('demo.board.json');
  await until('白板画出来', () => ev(`Boolean(document.querySelector('[data-element-id], .wb-element, #root canvas, #root svg'))`), 20_000);
  await saved();
  assert.equal(requested('/view/editor-markdown/') + requested('capabilities/text'), 0, '打开白板时取了文档的东西');
  // 指着几个字的算法两边共用（capabilities/words.mjs 引的那几份）。
  assert.deepEqual(net.paths.filter((path) => path.startsWith('/view/lib/text/') && !/\/(anchor|compare|diff|drift|fuzzy|spans)\.mjs$/.test(path)), [], '打开白板时取了文档的东西');
  const look = () => ev(`JSON.stringify([getComputedStyle(document.body).backgroundColor, getComputedStyle(document.body).fontFamily, getComputedStyle(document.body).overflow, getComputedStyle(document.getElementById('root')).overflow])`);
  const board = await look();
  const chromes = () => ev(`document.querySelectorAll('.ca-chrome').length`);
  assert.equal(await chromes(), 1, '白板上的外框不是一套');
  await go('looks.md');
  await until('打开', async () => (await text()).includes('三季度发布计划'));
  assert.deepEqual(await lookOfDocument(), fresh, '从白板换过来的文档，和直接打开的样子不一样');
  await go('first.md');
  await shownIs(DOC);
  assert.equal(await chromes(), 1, '换过来换过去，外框叠了');
  // 预览｜编辑在底边：手机上预览时是右下那颗「编辑」。
  assert.ok(await ev(`Boolean(document.querySelector('.ca-chrome ${IOS ? '.cc-plus [data-id="edit"]' : '.cc-bar [data-id="mode"]'}'))`), '换回文档后底边没有预览、编辑');
  await mode('编辑');
  await caret('第一段');
  await frame.type('X');
  await go('demo.board.json');
  await until('白板回来', () => ev(`document.querySelector('.ca-path').textContent === 'demo.board.json' && Boolean(document.querySelector('[data-element-id], .wb-element, #root canvas, #root svg'))`), 20_000);
  assert.equal(await look(), board, '换回白板后样式不一样了');
  assert.equal(await chromes(), 1, '换回白板后外框叠了');
  assert.equal(await ev(`document.querySelectorAll('.ca-chrome [data-id="mode"], .ca-chrome [data-id="edit"]').length`), 0, '白板上不该有编辑、预览');
  await diskIs('first.md', DOC.replace('第一段', '第一段X'));
  return `文档比了 ${Object.keys(fresh).length} 种节点的样式`;
});

check('late-styles', '文档的编辑器还没取回来就换走：迟到的样式表不生效，白板、首页的样子不变；再打开文档照常', async () => {
  await writeFile(at('late.md'), SAMPLE);
  await writeFile(at('late.board.json'), await readFile(join(PLUGIN, 'fixtures', 'sample.board.json')));
  // 每种编辑器的样式表：载入了没有、开着没有。
  const sheets = (editor) => ev(`[...document.querySelectorAll('link[rel="stylesheet"]')].filter((one) => one.href.includes(${JSON.stringify(`/view/${editor}/`)})).map((one) => [Boolean(one.sheet), matchMedia((one.sheet ? one.sheet.media.mediaText : one.media) || 'all').matches])`);
  const onBoard = () => until('白板画出来', () => ev(`document.querySelector('.ca-path').textContent === 'late.board.json' && Boolean(document.querySelector('[data-element-id], .wb-element, #root canvas, #root svg'))`), 20_000);
  const look = () => ev(`(() => { const [body, root] = [document.body, document.getElementById('root')].map((one) => getComputedStyle(one)); return [body.backgroundColor, body.color, body.fontFamily, body.fontSize, body.overflow, root.overflow, root.position].join(' | '); })()`);
  const PAGE = '/view/editor-markdown/index.html';
  const release = async () => {
    net.held.release();
    await until('迟到的样式表到了', async () => { const all = await sheets('editor-markdown'); return all.length > 0 && all.every(([loaded]) => loaded); });
    await sleep(100);
  };

  await visit('late.board.json');
  await onBoard();
  await saved();
  const board = await look();
  hold(PAGE);
  await go('late.md');
  await until('去取文档的编辑器', () => requested(PAGE) > 0);
  await until('停在载入编辑器', () => ev(`document.querySelector('.ca-path').textContent === 'late.md'`));
  await sleep(200);
  await go('late.board.json');
  await onBoard();
  await saved();
  assert.equal(await look(), board);
  await release();
  assert.deepEqual([await look(), await sheets('editor-markdown'), await sheets('editor')], [board, [[true, false]], [[true, true]]], '白板上，迟到的文档样式表生效了');
  await go('late.md');
  await until('打开文档', async () => (await text()).includes('三季度发布计划'));
  assert.deepEqual([await sheets('editor-markdown'), await sheets('editor')], [[[true, true]], [[true, false]]]);

  // 打不开的文件：退回首页，前一个编辑器的样式也关掉。
  await go('没有这一份.md');
  await atHome();
  assert.deepEqual([await sheets('editor-markdown'), await sheets('editor')], [[[true, false]], [[true, false]]], '退回首页，编辑器的样式还开着');
  await visit('没有这一份.md');
  await atHome();
  const home = await look();
  hold(PAGE);
  await go('late.md');
  await until('停在载入编辑器', () => ev(`document.querySelector('.ca-path').textContent === 'late.md'`));
  await sleep(200);
  await go('没有这一份.md');
  await atHome();
  await release();
  assert.deepEqual([await look(), await sheets('editor-markdown')], [home, [[true, false]]], '首页上，迟到的文档样式表生效了');
});

check('edit', '打字落进文件，保存状态先「保存中」后「已保存」；行尾、空行原样', async () => {
  const raw = '# 题\t\n\n行尾两个空格  \n\n\n- 项\n\t- 缩进\n没有末尾换行';
  const name = await open(raw);
  await caret('没有末尾换行');
  await frame.type('abc');
  await until('保存中', async () => (await status()) === '保存中', 2000);
  await diskIs(name, `${raw}abc`);
  await saved();
  await frame.type('\nend');
  await diskIs(name, `${raw}abc\nend`);
});

check('named', '左上角用标题：边改标题边跟着变，助手改的也跟着变；标题删光了用文件名', async () => {
  const name = await open('# 发布\n\n正文。\n');
  const shown = (title) => until(`左上角是「${title}」`, async () => (await ev(`document.querySelector('.ca-name').textContent`)) === title);
  await shown('发布');
  await caret('# 发布');
  await frame.type('计划');
  await shown('发布计划');
  await diskIs(name, '# 发布计划\n\n正文。\n');
  await saved();
  await writeFile(at(name), '# 上线计划\n\n正文。\n');
  await shown('上线计划');
  await writeFile(at(name), '正文。\n');
  await shown(basename(name, '.md'));
});

check('crlf', '换行是 CRLF、开头有 BOM 的文件：只动改到的那几个字', async () => {
  const name = await open('\uFEFF# 题\r\n\r\n第一段\r\n第二段\r\n', { shown: '# 题\n\n第一段\n第二段\n' });
  await caret('第一段');
  await frame.type('Z\ny');
  await diskIs(name, '\uFEFF# 题\r\n\r\n第一段Z\r\ny\r\n第二段\r\n');
});

check('typing', '人一直打字，助手同时改别处二十次：两边都不丢字，光标不跳', async () => {
  const name = await open('甲段：\n\n乙段：\n\n丙段：');
  await caret('甲段：');
  net.delay = 60;
  let typed = '';
  let other = '';
  const writes = net.writes;
  const refused = net.refused;
  const speak = async (n) => {
    const next = `${other}助${n};`;
    await agent(name, `丙段：${other}`, `丙段：${next}`);
    other = next;
  };
  for (let n = 0; n < 160; n += 1) {
    const char = 'abcdefghij'[n % 10];
    typed += char;
    await frame.type(char);
    if (n % 8 === 5) await speak(n);
    await sleep(12);
    // 停一下，等这份交出去、还在路上时助手又改了：依据对不上，要合并重交。
    if (n % 40 === 39) {
      const { arrived } = net;
      net.delay = 200;
      await until('交了一次', () => net.arrived > arrived, 3000);
      await speak(n);
      net.delay = 60;
    }
  }
  assert.equal(await around(3), `${typed.slice(-3)}|`);
  net.delay = 0;
  const wanted = `甲段：${typed}\n\n乙段：\n\n丙段：${other}`;
  await shownIs(wanted);
  await diskIs(name, wanted);
  assert.equal(await ev(`document.querySelectorAll('.md-version').length`), 0);
  assert.ok(net.refused > refused, '一次依据对不上都没有，没测到合并重交');
  return `打了 ${typed.length} 个字，交了 ${net.writes - writes} 次，其中 ${net.refused - refused} 次对不上依据、合并后重交`;
});

check('undo', '撤销只退自己打的，助手的留着；重做回来', async () => {
  const name = await open(DOC);
  await caret('第一段');
  await enter('mine');
  await agent(name, '第二段', '第二段（助手）');
  await shownIs('# 发布计划\n\n第一段mine。\n\n第二段（助手）。\n');
  await undo();
  await shownIs('# 发布计划\n\n第一段。\n\n第二段（助手）。\n');
  await undo();
  await undo();
  await shownIs('# 发布计划\n\n第一段。\n\n第二段（助手）。\n');
  await redo();
  await diskIs(name, '# 发布计划\n\n第一段mine。\n\n第二段（助手）。\n');
});

/** 我把「周五」改成「周四」的同时助手改成「下周二」：两份都在，等人选。 */
async function clash() {
  const name = await open('# 安排\n\n我们周五发布。\n\n别的不动。\n');
  await caret('我们周五');
  await frame.key('Backspace');
  await frame.type('4');
  await agent(name, '我们周五发布。', '我们下周二发布。');
  await until('标出冲突', async () => (await ev(`document.querySelectorAll('.md-version').length`)) === 2);
  const both = await text();
  assert.ok(both.includes('我们周4发布。') && both.includes('我们下周二发布。') && both.endsWith('别的不动。\n'), both);
  // 只有助手写的那一份亮一下：我的那份、紧挨着的别的行没人改。
  assert.deepEqual(await ev(`[...document.querySelectorAll('.md-fresh')].map((line) => line.textContent)`), ['我们下周二发布。']);
  await diskIs(name, both);
  return name;
}
check('fresh', '「刚改过」只亮助手真改过的行：整行插进来、整行删掉、改几个字，挨着的行都不亮', async () => {
  let now = '一\n\n二二\n三三\n四四\n';
  const name = await open('一\n\n二二\n三三\n四四\n');
  const lit = () => ev(`[...document.querySelectorAll('.md-fresh')].map((line) => line.textContent)`);
  const quiet = () => until('暗下去', async () => (await lit()).length === 0);
  for (const [old, next, wanted] of [['三三', '新的\n三三', ['新的']], ['三三\n四四', '三三\n尾巴\n四四', ['尾巴']], ['尾巴\n', '', []], ['二二', '二二改', ['二二改']], ['四四', '四\n四', ['四', '四']]]) {
    await agent(name, old, next);
    now = now.replace(old, next);
    await shownIs(now);
    await sleep(50);
    assert.deepEqual(await lit(), wanted, `${JSON.stringify(old)} → ${JSON.stringify(next)}`);
    await quiet();
  }
});
/** 界面上（正文以外）的英文：看得见的字、提示、读屏念的字，连自定义元素里面的。键名、文件名不算。 */
const english = () => ev(`(() => {
  const found = new Set();
  const look = (text) => { if (/[A-Za-z]{3,}/.test((text ?? '').replace(/doc-\\d+(\\.md)?|\\S+\\.board\\.json|[\\w-]+\\.md|\\bArtifacts\\b|\\bEsc\\b|\\bMarkdown\\b/g, ''))) found.add(text.trim().slice(0, 80)); };
  const walk = (node) => {
    if (node.nodeType === 3) return look(node.data);
    if (node.nodeType === 1) {
      if (node.matches('script, style, .ca-files-body, .ca-files-opens, .cm-line, .md-preview, .md-row-text, [data-cds-part="body"], [data-cds-part="author"]')) return;
      for (const name of ['aria-label', 'aria-description', 'aria-roledescription', 'title', 'placeholder', 'alt']) look(node.getAttribute(name));
      if (node.shadowRoot) walk(node.shadowRoot);
    }
    node.childNodes.forEach(walk);
  };
  walk(document.body);
  return [...found];
})()`);
/** 每一份上面写的字和按钮。 */
const bars = () => ev(`[...document.querySelectorAll('.md-version')].map((bar) => [...bar.children].map((one) => one.textContent).join(' ')).join('｜')`);
check('conflict', '同一句两边都改：两份都留并写明谁改的；只留一份、都留，能撤销回来', async () => {
  let name = await clash();
  const labels = (await bars()).split('｜').sort().join('｜');
  assert.equal(labels, '助手改的 只留这份｜我改的 都留 只留这份');
  const small = await ev(`[...document.querySelectorAll('.md-version button')].map((button) => { const box = button.getBoundingClientRect(); const before = getComputedStyle(button, '::before'); return box.height - (parseFloat(before.top) || 0) - (parseFloat(before.bottom) || 0); }).filter((height) => height < 44)`);
  assert.deepEqual(small, [], '按钮的点按区不够 44');
  assert.deepEqual(await english(), []);
  await shot('conflict');
  await click('.md-version.mine button', '只留这份');
  await diskIs(name, '# 安排\n\n我们周4发布。\n\n别的不动。\n');
  assert.equal(await ev(`document.querySelectorAll('.md-version, .md-conflict').length`), 0);
  await undo();
  await until('撤回选择', async () => (await text()).includes('我们下周二发布。'));
  name = await clash();
  await click('.md-version.theirs button');
  await diskIs(name, '# 安排\n\n我们下周二发布。\n\n别的不动。\n');
  await saved();
  // 都留：两份本来就在文件里，只收掉标记，文件不动。
  name = await clash();
  const both = await onDisk(name);
  await click('.md-version button', '都留');
  await until('标记收掉', async () => (await ev(`document.querySelectorAll('.md-version, .md-conflict').length`)) === 0);
  await sleep(300);
  assert.equal(await onDisk(name), both);
  assert.equal(await text(), both);
  await caret('别的不动');
  await frame.type('了');
  await diskIs(name, both.replace('别的不动', '别的不动了'));
  assert.equal(await ev(`document.querySelectorAll('.md-version').length`), 0);
  return labels;
});

check('conflict-shapes', '冲突的别的样子：我的那份排在前面；一边删了一边改了', async () => {
  const other = '# 安排\n\n我们下周二发布。\n\n别的不动。\n';
  const start = async (backs, typed) => {
    const name = await open('# 安排\n\n我们周五发布。\n\n别的不动。\n');
    await caret(typed ? '我们周五' : '我们周五发布。');
    for (let n = 0; n < backs; n += 1) await frame.key('Backspace');
    if (typed) await frame.type(typed);
    await agent(name, '我们周五发布。', '我们下周二发布。');
    await until('标出冲突', async () => (await ev(`document.querySelectorAll('.md-version').length`)) === 2);
    return name;
  };
  // 两份按字典序挨着放，「三」在「下」前面。
  let name = await start(2, '三号');
  assert.equal(await bars(), '我改的 只留这份｜助手改的 都留 只留这份');
  await click('.md-version.mine button', '只留这份');
  await diskIs(name, other.replace('下周二', '三号'));
  const seen = [];
  for (const [side, does, wanted] of [['theirs', '留下', other], ['mine', '删掉', null]]) {
    name = await start(7, '');
    seen.push(await bars());
    assert.equal(seen.at(-1), '我删掉了下面这段 删掉｜助手改的 留下');
    await click(`.md-version.${side} button`, does);
    await until('选完', async () => (await ev(`document.querySelectorAll('.md-version').length`)) === 0);
    if (wanted) await diskIs(name, wanted);
    else await until('那句没了', async () => { const now = await onDisk(name); return !now.includes('发布') && now.startsWith('# 安排\n') && now.endsWith('别的不动。\n'); });
  }
  return seen[0];
});

// 「谁改的」那一条是夹在两行中间的一块。紧挨着它上面那一行打的字，编辑器要从画面上读回来：读的时候碰到这一块不能卡住，
// 卡住了 Chrome 里字只留在画面上、状态照样写着「已保存」，WebKit 里整页停住。我的在上面、助手的在上面各来一次。
check('conflict-typing', '同一句两边都改、两份都在时，在上面那一份接着打字：字进了文件，页面不报错', async () => {
  const before = page.problems.length;
  const seen = [];
  for (const [mine, bar, upper] of [
    ['三号', '我改的 只留这份｜助手改的 都留 只留这份', '我们三号发布'],
    ['周4', '助手改的 只留这份｜我改的 都留 只留这份', '我们下周二发布'],
  ]) {
    const name = await open('# 安排\n\n我们周五发布。\n\n别的不动。\n');
    await caret('我们周五');
    await frame.key('Backspace');
    await frame.key('Backspace');
    await frame.type(mine);
    await agent(name, '我们周五发布。', '我们下周二发布。');
    await until('标出冲突', async () => (await bars()) === bar);
    const start = await text();
    await diskIs(name, start);
    await saved();
    await caret(upper);
    await frame.type('，接着写');
    const wanted = start.replace(upper, `${upper}，接着写`);
    assert.notEqual(wanted, start);
    const kept = await diskIs(name, wanted).then(() => true, () => false);
    seen.push({ 上面那份: upper, 画面上是: (await text()).split('\n').filter((line) => line.includes('发布')), 文件里有: kept, 状态: await status(), 报错: [...new Set(page.problems.slice(before).map((one) => one.split('\n')[0]))] });
  }
  assert.ok(seen.every((one) => one.画面上是[0] === `${one.上面那份}，接着写。` && one.文件里有 && one.报错.length === 0), seen.map((one) => JSON.stringify(one)).join('\n'));
});

check('composing', '组字中助手改了别处和同一行：组字不断、拼音不进文件，上屏后都在', async () => {
  const name = await open(DOC);
  await ev(`window.__composition = []; for (const type of ['compositionstart', 'compositionend']) document.addEventListener(type, () => __composition.push(type), true)`);
  await caret('第一段');
  await frame.compose('n');
  await frame.compose('ni');
  assert.deepEqual(await ev('__composition'), ['compositionstart'], '组字没有开始，这项是空的');
  await agent(name, '第二段', '第二段（助手）');
  await agent(name, '第一段。', '第一段，助手接着写。');
  await sleep(1500);
  assert.deepEqual(await ev('__composition'), ['compositionstart'], '组字被打断了');
  assert.ok((await text()).includes('第一段ni。') && !(await text()).includes('助手'), await text());
  assert.ok(!(await onDisk(name)).includes('ni'), '拼音进了文件');
  await frame.compose('nihao');
  await frame.insert('你好');
  await until('两边都在', async () => {
    const now = await onDisk(name);
    return ['你好', '第二段（助手）', '助手接着写'].every((part) => now.includes(part)) && now === await text() && !/ni|hao/.test(now);
  });
  await saved();
  return JSON.stringify((await onDisk(name)).split('\n').filter((line) => line.includes('第一段')));
});

// 上屏把拼音换成字，历史里怎么分步由浏览器和编辑器说了算：这里走浏览器真的组字。
check('ime-undo', '输入法打的一句，上屏前停得久，别处改了一个字：撤销不抽字', async () => {
  const name = await open('', { shown: null });
  await click('.cm-content');
  await until('正文有焦点', () => ev(`document.hasFocus() && document.activeElement === document.querySelector('.cm-content')`));
  await ev(`window.__imeUndo = []; for (const type of ['compositionstart', 'compositionend']) document.addEventListener(type, () => __imeUndo.push(type), true)`);
  // 撤销历史里有几步：认历史那个状态的样子（done、undone 两摞），每一步带着它的改动。
  const steps = () => ev(`(() => {
    const content = document.querySelector('.cm-content');
    const { state } = (content.cmTile ?? content.cmView).view;
    const history = state.values.find((one) => Array.isArray(one?.done) && Array.isArray(one?.undone));
    return history.done.filter((one) => one.changes).length;
  })()`);
  const seen = [];
  for (const [pinyin, word] of [['jintian', '今天'], ['wancheng', '完成'], ['chugao', '初稿。']]) {
    for (let n = 1; n <= pinyin.length; n += 1) await frame.compose(pinyin.slice(0, n));
    assert.ok((await text()).endsWith(pinyin), await text());
    await sleep(750); // 超过撤销历史归拢的间隔（500 毫秒）
    await frame.insert(word);
    seen.push(await steps());
  }
  assert.deepEqual(await ev('__imeUndo'), Array(3).fill(['compositionstart', 'compositionend']).flat(), '没有真的组字');
  await diskIs(name, '今天完成初稿。');
  await agent(name, '初', '终');
  await shownIs('今天完成终稿。');
  const after = await steps();
  const texts = [];
  for (let n = 0; n < 3; n += 1) {
    await undo();
    await sleep(60);
    texts.push(await text());
  }
  const said = `上屏三次后历史各有 ${seen.join('、')} 步，别处改过后 ${after} 步；撤销三次依次是 ${JSON.stringify(texts)}`;
  assert.deepEqual(texts, Array(3).fill('今天完成终稿。'), said);
  await sleep(1200);
  assert.equal(await onDisk(name), '今天完成终稿。');
  return said;
});

check('offline', '断线：接着打字，助手也在改；连上后自己补齐，写了两遍的事没有', async () => {
  const name = await open(DOC);
  await caret('第一段');
  net.offline = true;
  for (const stream of net.streams) stream.destroy();
  await frame.type('offline');
  await agent(name, '第二段', '第二段（助手）');
  await until('写明断开了', async () => /断开|重试|核对/.test(await status()));
  const said = await status();
  assert.deepEqual(await english(), []);
  await sleep(1200);
  await frame.type('-more');
  net.offline = false;
  const wanted = '# 发布计划\n\n第一段offline-more。\n\n第二段（助手）。\n';
  await diskIs(name, wanted);
  await shownIs(wanted);
  await saved(20_000);
  return `断开时栏上：${said}`;
});

check('restart', '写在途时模块重启：没送到的、送到了没回答的都不丢，也不多一份', async () => {
  const seen = [];
  for (const lose of ['request', 'answer']) {
    const name = await open(DOC);
    await caret('第一段');
    net.lose = lose;
    await frame.type('first');
    await until('那次写丢了', () => net.lose === null);
    await restart();
    await frame.type('-second');
    const wanted = DOC.replace('第一段', '第一段first-second');
    await diskIs(name, wanted);
    await shownIs(wanted);
    await saved(20_000);
    await agent(name, '第二段', '第二段（重启后）');
    await shownIs(wanted.replace('第二段', '第二段（重启后）'));
    seen.push(lose);
  }
  return seen.join('、');
});

check('external', '别的程序改了文件：没在打字时直接进来，正在打字时合起来', async () => {
  const name = await open(DOC);
  await writeFile(at(name), DOC.replace('第二段', '第二段（外部）'));
  await shownIs(DOC.replace('第二段', '第二段（外部）'));
  await caret('第一段');
  await frame.type('me');
  await writeFile(at(name), DOC.replace('第二段', '第二段（外部又改）'));
  const wanted = DOC.replace('第一段', '第一段me').replace('第二段', '第二段（外部又改）');
  await shownIs(wanted);
  await diskIs(name, wanted);
  await saved();
});

check('missing', '文件没了：字还在、写明先不写进文件；放回来就接着存', async () => {
  const name = await open(DOC);
  await rm(at(name));
  await until('写明文件不在了', async () => (await status()).includes('文件不在了'));
  const said = await status();
  assert.equal(await text(), DOC);
  await caret('第一段');
  await frame.type('kept');
  await sleep(1200);
  assert.ok(!/已保存/.test(await status()), await status());
  assert.ok((await text()).includes('第一段kept'));
  assert.deepEqual(await english(), []);
  await shot('missing');
  await writeFile(at(name), DOC);
  await until('接着存下', async () => (await onDisk(name)).includes('kept'), 15_000);
  await saved(15_000);
  return said;
});

check('over-limit', '合起来超过 2 MB：写明没写进文件、删短就好，再打的字写明没存上，换文件停在原地；助手删短之后都自己存上', async () => {
  const name = await open('A\nB\n');
  const many = (word) => `${word.repeat(50)}\n`.repeat(22_000).trimEnd(); // 各自没超，合起来超了
  const { id } = await plugin.buffer.open({ session: SESSION, path: name });
  await plugin.buffer.write(id, [{ op: 'set', path: 'text/body', data: { text: `${many('x')}\nB\n` } }], { actor: 'person', session: SESSION });
  await writeFile(at(name), `A\n${many('y')}\n`); // 还没写回，外部先改了
  const held = '文档超过 2 MB，暂时没写进文件；删短就会自己写进去';
  await until('写明没写进文件', async () => (await status()) === held, 20_000);
  await until('两边都在', async () => (await text()).startsWith('xxxx'));
  const note = () => ev(`document.getElementById('ca-notice').hidden ? '' : document.querySelector('.ca-notice-text').textContent`);
  assert.equal(await note(), held, '顶上那一行没了，原因写在提示条里');
  await ev(`document.querySelector('#ca-notice [data-action="dismiss"]').click()`);
  // 名字旁那句放不下：点它在下面写全。
  await corners();
  assert.equal(await ev(`document.querySelector('.ca-chrome .cc-problem .cc-text').textContent`), held);
  await shot('over-limit');
  await click('.ca-chrome .cc-problem .cc-what');
  await until('写全了', () => ev(`(() => { const whole = document.querySelector('.ca-chrome .cc-whole'); return !whole.hidden && whole.textContent === ${JSON.stringify(held)} && whole.scrollWidth <= whole.clientWidth && whole.getBoundingClientRect().right <= innerWidth; })()`));
  await sleep(400);
  await shot('over-limit-whole');
  await click('.ca-chrome .cc-whole');
  await until('点一下收起', () => ev(`document.querySelector('.ca-chrome .cc-whole').hidden`));
  await caret('xxxx');
  await frame.type('刚打的');
  await until('写明没存上', async () => (await status()) === `${held} · 刚写的还没存上，接着改会再试：文档超过 2 MB`, 20_000);
  await switchFile();
  await until('停在原地说清楚', () => ev(`!document.getElementById('ca-leave').hidden && document.querySelector('.ca-leave-text').textContent.startsWith('没能先存上')`));
  const asked = await ev(`document.querySelector('.ca-leave-text').textContent`);
  assert.match(asked, /^没能先存上：刚写的还没存上。现在去全部文件，没存上的改动会丢掉；另有改动已由插件收下，还没写进文档文件，不会丢（.*文档超过 2 MB）。$/);
  assert.deepEqual(await ev(`[...document.querySelectorAll('#ca-leave button')].map((one) => one.textContent)`), ['留在这里', '放弃改动，照样换']);
  assert.deepEqual(await english(), []);
  await shot('over-limit-leave');
  await click('#ca-leave button', '留在这里');
  const now = (await plugin.buffer.snapshot(id)).documents[0].data.text;
  await plugin.buffer.write(id, [{ op: 'set', path: 'text/body', data: { text: now.slice(0, now.indexOf('\ny')) + '\n' } }], { actor: 'agent', session: SESSION });
  await saved(20_000);
  assert.equal(await note(), '');
  assert.match(await onDisk(name), /^xxxx刚打的x+\n/);
  return asked;
});

check('reopen', '文件没了时点「重新打开」：回到首页、写明原因；放回来再开，字都在', async () => {
  await writeFile(at('gone.md'), DOC);
  await visit('gone.md');
  await shownIs(DOC);
  await rm(at('gone.md'));
  await click('button', '重新打开');
  await until('写明原因', () => ev(`!document.getElementById('ca-entry').hidden && document.querySelector('.ca-files-fault')?.textContent.includes('gone.md')`));
  await writeFile(at('gone.md'), DOC);
  await search('gone.md');
  await click('.ca-files-body [data-path]', 'gone');
  await shownIs(DOC);
  await saved();
});

check('switch', '最后几个字没存就换文件、换会话：都落进原来那份，不串到新开的那份', async () => {
  const first = await open(DOC);
  await writeFile(at('other.md'), '另一份\n');
  await caret('第一段');
  await frame.type('tail');
  await go('other.md');
  await shownIs('另一份\n');
  await diskIs(first, DOC.replace('第一段', '第一段tail'));
  await mode('编辑');
  await caret('另一份');
  await frame.type('two');
  await go(first, SIBLING);
  await shownIs(DOC.replace('第一段', '第一段tail'));
  await diskIs('other.md', '另一份two\n');
  assert.equal(await onDisk(first), DOC.replace('第一段', '第一段tail'));
  // 换走的那一刻网络也断着：回来之前一直在后台重试。
  await mode('编辑');
  await caret('第二段');
  net.offline = true;
  await frame.type('late');
  await sleep(100);
  await go('other.md');
  await sleep(600);
  net.offline = false;
  await diskIs(first, DOC.replace('第一段', '第一段tail').replace('第二段', '第二段late'));
});

check('refused', '打不开的文件：写明原因，留在首页，可以换一个', async () => {
  await go('没有这份.md');
  await until('写明原因', () => ev(`!document.getElementById('ca-entry').hidden && Boolean(document.querySelector('.ca-files-fault')?.textContent)`));
  const said = await ev(`document.querySelector('.ca-files-fault').innerText`);
  const name = () => ev(`document.querySelector('.ca-name').textContent`);
  assert.equal(await name(), 'Artifacts', '退回首页，栏上还是上一个文件的叫法');
  assert.deepEqual(await english(), []);
  await shot('refused');
  await writeFile(at('没有这份.md'), '来了\n');
  await search('没有这份');
  // 首页上点了打不开的，也一样。
  await rm(at('没有这份.md'));
  await click('.ca-files-body [data-path]', '没有这份');
  await until('又写明原因', () => ev(`Boolean(document.querySelector('.ca-files-fault')?.textContent)`));
  assert.equal(await name(), 'Artifacts', '首页上点了打不开的，栏上停在它的叫法');
  await writeFile(at('没有这份.md'), '来了\n');
  await click('.ca-files-find input');
  await ev(`document.querySelector('.ca-files-find input').select()`);
  await frame.type('没有'); // 刚才没找到它，字变了才再找一次
  await foundFor('没有');
  await click('.ca-files-body [data-path]', '没有这份');
  await shownIs('来了\n');
  assert.equal(await name(), '没有这份');
  return said;
});

check('click-again', '同一份再点一次：回了首页的、上次没打开成的都打开，正开着的不重来；不是人点的重发不把人从首页拉走', async () => {
  const [name, missing] = [at('again.md'), at('还没有.md')]; // 客户端给的是绝对路径
  await writeFile(name, DOC);
  await visit(name);
  await shownIs(DOC);
  await ev('void (window.__was = window.__codaArtifacts)');
  const home = () => ev(`!document.getElementById('ca-entry').hidden`);
  await go(name, SESSION, 2);
  await sleep(200);
  assert.ok(await ev('window.__was === window.__codaArtifacts'), '正开着，又重来了一遍');
  await saved();
  await switchFile();
  await homeAgain();
  await go(name, SESSION, 2);
  await sleep(200);
  assert.ok(await home(), '不是人点的，把人从首页拉走了');
  await go(name, SESSION, 3);
  await shownIs(DOC);
  await rm(missing, { force: true });
  await go(missing, SESSION, 4);
  await until('写明原因', () => ev(`!document.getElementById('ca-entry').hidden && Boolean(document.querySelector('.ca-files-fault')?.textContent)`));
  await writeFile(missing, '来了\n');
  await go(missing, SESSION, 5);
  await shownIs('来了\n');
});

check('carry', '别的会话里还有批注和版本：名字那一层版本下面有一行，点了当场出来，不弹东西；刚有变化接不上，原地说原因', async () => {
  const there = await realpath(await mkdtemp(join(tmpdir(), 'coda-artifacts-markdown-other-')));
  const [ROW, LAYER] = ['.ca-chrome [data-layer="name"] .cc-carry', '.ca-chrome [data-layer="name"]'];
  const row = () => ev(`(() => { const node = document.querySelector('${ROW}'); return node && { text: node.querySelector('.cc-say').textContent, button: node.querySelector('button')?.textContent ?? null }; })()`);
  elsewhere.set('harness-elsewhere', there);
  try {
    /** 另一个会话的目录里有这份文件的一条批注、两个版本；这里的字又是另一个样子。 */
    const leave = async (name, here) => {
      const who = { caller: { local: true, parent: { kind: 'coda/thread@1', id: 'harness-elsewhere' } } };
      const other = (operation, input) => operations.get(`${TEXT_KIND} ${operation}`)(input, who);
      await writeFile(join(there, name), DOC);
      await other('read', { file: name });
      assert.ok((await other('write', { file: name, edits: [{ old: '第一段', new: '第一段改了' }] })).written);
      assert.ok((await other('write', { file: name, edits: [{ old: '第二段', new: '第二段改了' }] })).written);
      const { id } = await plugin.buffer.open({ session: 'harness-elsewhere', path: name });
      const all = DOC.replace('第一段', '第一段改了').replace('第二段', '第二段改了');
      const from = all.indexOf('第一段');
      await plugin.comments.create(id, { anchor: '', label: '第一段', location: { text: makeAnchor(all, from, from + 3) }, text: '那边说的一句', session: 'harness-elsewhere' });
      await plugin.buffer.flush(id); // 这一步做完目录就删了，别留着没写回的
      await writeFile(at(name), here);
      await visit(name);
      await shownIs(here);
      await saved();
    };
    const mine = DOC.replace('发布计划', '这里的计划');
    await leave('接过来.md', mine);
    const before = await openCount();
    assert.equal(before, '');
    await until('正文画出来了', () => ev(`Boolean(document.querySelector('.md-preview')?.innerText.includes('第二段'))`));
    await shot('carry-before');
    await corners();
    await openNames();
    assert.deepEqual(await until('有那一行', row), { text: '另一个会话里还有 1 条批注、3 个版本', button: '接过来' });
    // 在版本那一段正下方，最近改过的上面；手机上按得着。
    const [versions, line, recent] = await ev(`['.cc-versions', '.cc-carry', '.cc-recent:not([data-id="opened"])'].map((one) => { const box = document.querySelector('${LAYER} ' + one)?.getBoundingClientRect(); return box ? [box.top, box.bottom] : null; })`);
    assert.ok(!versions || versions[1] <= line[0] + 1, `不在版本下面：${JSON.stringify([versions, line])}`);
    assert.ok(!recent || line[1] <= recent[0] + 1, `不在最近改过的上面：${JSON.stringify([line, recent])}`);
    if (IOS) assert.deepEqual(await tooSmall(`${ROW} button`), []);
    await shot('carry');
    // 从点下去起，栏上、名字旁边说过什么，弹过什么，都记着。
    await ev(`(() => { const seen = window.__said = [];
      const look = () => { for (const node of document.querySelectorAll('.ca-status, .cc-problem:not([hidden]), .ca-notice, .cc-notice, #ca-leave, [role="alert"], [role="dialog"]')) if (node.textContent.trim() && (node.matches('.ca-status') || node.getClientRects().length > 0) && seen.at(-1) !== node.textContent) seen.push(node.textContent); };
      look(); new MutationObserver(look).observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true }); })()`);
    await click(`${ROW} button`, '接过来');
    await until('那一行没了', async () => (await row()) === null);
    await until('批注出来了', async () => (await openCount()) === '1');
    await until('版本出来了', async () => (await each(`${LAYER} .cc-versions button`)).length >= 3);
    await shot('carried');
    await frame.key('Escape');
    assert.equal(await text(), mine, '接过来动了正文');
    assert.equal(await onDisk('接过来.md'), mine);
    await sleep(600); // 重新连上还在路上的，再等一等
    const said = await ev('window.__said');
    const bad = /断开|重试|重连|核对|连不上|没存上|失败/;
    assert.ok(said.every((one) => !bad.test(one)), `冒出了别的话：${JSON.stringify(said)}`);
    // 换了一份记录，这一页还是活的：接着打字存得下，助手的改动到得了。
    await mode('编辑');
    await caret('第二段');
    await enter('接着写');
    await diskIs('接过来.md', mine.replace('第二段', '第二段接着写'));
    await agent('接过来.md', '第一段', '头一段');
    await shownIs(mine.replace('第二段', '第二段接着写').replace('第一段', '头一段'));
    assert.deepEqual((await threads('接过来.md')).length, 1);
    // 上面「没冒出别的话」不是没看着：真的断线时记得到。
    net.offline = true;
    for (const stream of net.streams) stream.destroy();
    await until('记得到断线', async () => (await ev('window.__said')).some((one) => bad.test(one)));
    net.offline = false;
    await saved(20_000);

    // 那一行摆着的时候这里有人说了一句：两边都有自己的了，接不上。
    await leave('接不上.md', mine);
    await corners();
    await openNames();
    await until('有那一行', row);
    const { id } = await plugin.buffer.open({ session: SESSION, path: '接不上.md' });
    await plugin.comments.create(id, { anchor: '', label: '这里的计划', location: { text: makeAnchor(mine, 2, 7) }, text: '这里也说了一句', session: SESSION });
    await click(`${ROW} button`, '接过来');
    assert.deepEqual(await until('原地说原因', async () => { const now = await row(); return now?.button === null && now; }), { text: '那边或这里刚有变化，接不上了', button: null });
    await shot('carry-failed');
    await frame.key('Escape');
    assert.equal((await threads('接不上.md')).length, 1, '这里说的那句没了');
    return said;
  } finally {
    elsewhere.clear();
    await rm(there, { recursive: true, force: true });
  }
});

// ---- 首页：白板和文档都从这里进 ----

const rows = () => ev(`[...document.querySelectorAll('.ca-files-body [data-path]')].map((one) => one.dataset.path)`);
const atHome = () => until('首页', () => ev(`!document.getElementById('ca-entry').hidden && document.querySelectorAll('.ca-files-body [data-path]').length > 0`));
/** 首页的搜索框里换成 `query`，等列表是它的。 */
async function search(query) {
  await atHome();
  await click('.ca-files-find input');
  await ev(`document.querySelector('.ca-files-find input').select()`);
  await frame.type(query);
  await foundFor(query);
}
/** 等列表换成搜 `query` 的：每一行标出来的正好是这几个词，或者写着没有找到它。只看行里有没有这些字不够：上一次搜的单子里也可能都有，照着它点，点到一半单子换了就落空。 */
async function foundFor(query) {
  const words = [...new Set(query.toLowerCase().split(/\s+/))].sort().join('\n');
  await until(`搜「${query}」`, async () => {
    const marked = await each('.ca-files-body .ca-files-row', `(node) => [...new Set([...node.querySelectorAll('mark')].map((one) => one.textContent.toLowerCase()))].sort().join('\\n')`);
    return marked.length > 0 ? marked.every((marks) => marks === words) : (await ev(`document.querySelector('.ca-files-no')?.textContent`)) === `没有找到「${query}」`;
  });
}
const lastOpened = async () => (await (await services.get('boards')(new Request('http://service/last', { method: 'POST', body: JSON.stringify({ session: SESSION }) }))).json()).path;
/** 从头来：这个会话开着哪几份、眼前哪一份都不记着。关掉的那几页走的时候还会说最后一次自己开着哪几份，不理。 */
async function afresh() {
  await page?.close();
  page = null;
  for (const by of net.pages) net.left.add(by);
  await rm(join(WORK, 'state', 'last'), { recursive: true, force: true });
}
/** 名字那一层里「最近改过的」；「开着的几份」样子一样，不算。 */
const RECENT = '.ca-chrome [data-layer="name"] .cc-recent:not([data-id="opened"])';
const OPENED = '.ca-chrome [data-layer="name"] .cc-opened';
const boardShown = (path) => until(`白板 ${path}`, () => ev(`document.querySelector('.ca-path').textContent === ${JSON.stringify(path)} && document.querySelectorAll('#root [data-wb-id]').length > 0 && !document.querySelector('#root [data-wb-veil]')`), 20_000);
/** 左上名字里点「全部文件」；没存完时会先问，不问就等回到首页。 */
async function switchFile() {
  await menu('换一个文件');
}
/** 点开左上名字，等这一次问到的「最近改过的」摆出来：先画的是上一次的单子，紧接着照它点、照它查都可能扑空。 */
async function openNames() {
  const before = net.recents.length;
  await click('.ca-chrome .cc-tl [data-opens="name"]');
  await until('这一次的单子摆出来', async () => net.recents.length > before
    && (await each(RECENT, '(node) => node.dataset.path')).join() === net.recents.at(-1).slice(0, 3).join()); // 左上只摆前三个
}
/** 跳回入口之后视图的框换了一页。 */
async function homeAgain() {
  await until('回到首页', async () => {
    frame = await page.frame();
    return frame && ev(`!document.getElementById('ca-entry').hidden && document.querySelectorAll('.ca-files-body [data-path]').length > 0`);
  });
}
/** 首页要用的一批文件：两种格式混着，时间各不同，一份比一份旧。 */
const HOME_FILES = ['发布计划.md', '产品/首页改版.board.json', '产品/访谈记录 2026-12.md', 'docs/architecture.md', 'docs/会议/12-18 周会.md', 'docs/用户旅程.board.json', 'README.md', 'packages/editor/README.md', 'packages/runtime/README.md', '一个名字特别特别长、长到一行怎么也放不下的季度复盘和下一季度安排草稿第三版.md', 'notes/想法.md', 'notes/竞品.board.json'];
async function homeFiles() {
  await rm(at('home'), { recursive: true, force: true });
  const now = Date.now() + 3_600_000; // 比别的检查留下的都新
  for (const [n, path] of HOME_FILES.entries()) {
    const file = at(`home/${path}`);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, path.endsWith('.md') ? `# ${basename(path, '.md')}\n\n正文。\n` : await readFile(join(PLUGIN, 'fixtures', 'sample.board.json')));
    await utimes(file, new Date(now - n * 60_000), new Date(now - n * 60_000));
  }
}

const kinds = () => each('.ca-files-kinds button', '(node) => node.textContent');
/** 首页的一段里列着哪些：section 是格式名。 */
const listed = (section) => each(`.ca-files [data-section="${section}"] [data-path]`, '(node) => node.dataset.path');
check('home', '首页：按种类分段，标题当名字，最近改过的在前；行够高、不横着溢出；点了就开', async () => {
  await homeFiles();
  await afresh();
  await visit(null);
  await atHome();
  assert.deepEqual(await kinds(), ['全部', '白板', '文档']);
  const [boards, documents] = [HOME_FILES.filter((path) => path.endsWith('.json')), HOME_FILES.filter((path) => path.endsWith('.md'))].map((paths) => paths.map((path) => `home/${path}`));
  assert.deepEqual((await listed('board')).slice(0, boards.length), boards);
  const few = IOS ? 6 : 8;
  assert.deepEqual(await listed('markdown'), documents.slice(0, few));
  assert.equal(await ev(`document.querySelector('.ca-name').textContent`), 'Artifacts');
  assert.equal(await ev(`document.querySelectorAll('.ca-chrome').length`), 0, '首页上不该有编辑器的外框');
  assert.deepEqual([requested('/view/editor/'), requested('/view/editor-markdown/')], [0, 0], '还没选文件就取了编辑器');
  assert.match(await ev(`document.querySelector('[data-section="markdown"] [data-path]').getAttribute('aria-label')`), /^文档，发布计划，/);
  const size = await ev(`({ row: Math.min(...[...document.querySelectorAll('.ca-files-body [data-path]')].map((one) => one.getBoundingClientRect().height)), input: parseFloat(getComputedStyle(document.querySelector('.ca-files-find input')).fontSize),
    wide: document.querySelector('.ca-files-scroll').scrollWidth - document.querySelector('.ca-files-scroll').clientWidth, page: document.documentElement.scrollHeight - innerHeight, focus: document.activeElement === document.querySelector('.ca-files-find input'),
    cut: [...document.querySelectorAll('.ca-files-body [data-path]')].filter((one) => one.getBoundingClientRect().right > innerWidth).length })`);
  assert.ok(size.row >= (IOS ? 44 : 32), `行高 ${size.row}`);
  if (IOS) assert.ok(size.input >= 16, `输入框字号 ${size.input}，点进去会放大页面`);
  assert.deepEqual([size.wide > 0, size.page > 0, size.cut, size.focus], [false, false, 0, false], JSON.stringify(size));
  await until('缩略图补上', () => ev(`Boolean(document.querySelector('.ca-files-card .ca-files-pic svg rect'))`));
  assert.deepEqual(await english(), []);
  await shot('home');
  await click('.ca-files-body [data-path]', '首页改版');
  await boardShown('home/产品/首页改版.board.json');
  assert.equal(requested('/view/editor-markdown/'), 0, '开白板时取了文档的编辑器');
});

check('home-kinds', '首页：开着白板 → 全部文件 → 换到「文档」点一篇；搜索里打开收起来的一篇；新建白板、文档各一个；最近里的名字和列表里一样', async () => {
  await homeFiles();
  await writeFile(at('home/会议.md'), '# 十二月 **周会**\n\n正文。\n');
  await mkdir(at('home/test'), { recursive: true });
  await writeFile(at('home/test/样本.md'), '# 收起来的样本\n');
  await Promise.all(['新的画.board.json', '新的记录.md'].map((name) => rm(at(name), { force: true })));
  await visit('home/docs/用户旅程.board.json');
  await boardShown('home/docs/用户旅程.board.json');
  await saved();
  await switchFile();
  await homeAgain();
  await click('.ca-files-kinds button', '文档');
  assert.deepEqual([(await listed('board')).length, (await each('.ca-files-body h2')).length], [0, 0]);
  const name = () => ev(`document.querySelector('.ca-chrome .cc-tl .cc-name')?.textContent`);
  await click('.ca-files-body [data-path]', '十二月 周会');
  await shownIs('# 十二月 **周会**\n\n正文。\n');
  await until('左上是标题', async () => (await name()) === '十二月 周会');

  await switchFile();
  await homeAgain();
  await search('收起来的');
  assert.deepEqual(await rows(), ['home/test/样本.md']);
  await click('.ca-files-body [data-path]', '收起来的样本');
  await shownIs('# 收起来的样本\n');
  await click('.ca-chrome .cc-tl [data-opens="name"]');
  await until('名单里也是标题', async () => (await each(`${OPENED} [data-id="opened"]`, '(node) => node.innerText')).some((one) => one.includes('十二月 周会')));
  await shot('home-recent-title');
  await click('.ca-chrome [data-layer="name"] [data-id="browse"]');
  await homeAgain();

  for (const [kind, title, file, opened] of [['白板', '新的画', '新的画.board.json', () => until('空白板', () => ev(`document.querySelector('.ca-path').textContent === '新的画.board.json' && Boolean(document.querySelector('.ca-chrome'))`), 20_000)], ['文档', '新的记录', '新的记录.md', () => shownIs('# 新的记录\n')]]) {
    await click('.ca-files-new');
    await click('.ca-files-layer .ca-files-seg button', kind);
    await frame.type(title);
    await until('写明存成什么', () => ev(`document.querySelector('.ca-files-foot small').textContent === ${JSON.stringify(`存成 ${file}`)}`));
    await shot(`home-new-${file.endsWith('.md') ? 'document' : 'board'}`);
    await click('.ca-files-foot button', '新建');
    await opened();
    await until('左上是名字', async () => (await name()) === title);
    await saved();
    await switchFile();
    await homeAgain();
  }
});

check('home-search', '首页的搜索：边打边列，整个工作目录都搜；没有就说没有；贴路径能直接开；没动键盘时回车开第一个', async () => {
  await homeFiles();
  await afresh();
  await visit(null);
  await search('readme pack');
  assert.deepEqual(await rows(), ['home/packages/editor/README.md', 'home/packages/runtime/README.md']);
  await shot('home-search');
  if (IOS) {
    // 键盘弹出来时可视的只剩上面一截：搜索框和头几个结果要在里面；手指一拖，键盘收起。
    const spots = await ev(`[document.querySelector('.ca-files-find input'), ...document.querySelectorAll('.ca-files-body [data-path]')].map((one) => one.getBoundingClientRect().bottom)`);
    assert.ok(Math.max(...spots) < DEVICE.height - 340, `被键盘挡住：${spots}`);
    assert.equal(await ev(`document.activeElement === document.querySelector('.ca-files-find input')`), true);
    await ev(`document.querySelector('.ca-files-body [data-path]').dispatchEvent(new Event('touchmove', { bubbles: true }))`);
    assert.equal(await ev(`document.activeElement === document.querySelector('.ca-files-find input')`), false, '拖列表时键盘没收起');
  }
  await search('绝不会有的名字');
  assert.deepEqual(await rows(), []);
  assert.equal(await ev(`document.querySelector('.ca-files-no').textContent`), '没有找到「绝不会有的名字」');
  assert.deepEqual(await each('.ca-files-body [data-make]', '(node) => node.dataset.make'), ['绝不会有的名字.board.json', '绝不会有的名字.md']);
  // 目录太大、没搜全时，找不到不等于没有：写明，并指出还能粘贴路径。
  await ev(`window.realFetch = window.fetch; window.fetch = (url, init) => (String(url).endsWith('boards/files') ? Promise.resolve(new Response('{"files":[],"total":0,"truncated":true}')) : window.realFetch(url, init))`);
  await ev(`document.querySelector('.ca-files-find input').select()`);
  await frame.type('没搜全的');
  await until('写明没搜全', () => ev(`document.querySelector('.ca-files-no')?.textContent === '没有找到「没搜全的」' && [...document.querySelectorAll('.ca-files-hint')].some((one) => one.textContent === '工作目录太大，没有列全，可以粘贴路径打开。')`));
  await ev(`window.fetch = window.realFetch`);
  // 模块答得慢时接着打字：最后列的是最后那几个字的。
  net.delay = 200;
  await click('.ca-files-find input');
  await ev(`document.querySelector('.ca-files-find input').select()`);
  await frame.type('竞');
  await sleep(200);
  await frame.type('品');
  await until('最后的字', async () => JSON.stringify(await rows()) === JSON.stringify(['home/notes/竞品.board.json']));
  await sleep(500);
  net.delay = 0;
  assert.deepEqual(await rows(), ['home/notes/竞品.board.json']);
  const absolute = `"${at('home/notes/想法.md')}"`;
  await ev(`document.querySelector('.ca-files-find input').select()`);
  await frame.type(absolute);
  await until('排在第一的是它', async () => (await rows()).join() === 'home/notes/想法.md');
  await frame.key('Enter');
  await shownIs('# 想法\n\n正文。\n');
  assert.equal(await ev(`document.querySelector('.ca-path').textContent`), 'home/notes/想法.md');
});

check('home-switch', '名字里换文件：没存完先存、存好才换；白板 → 全部文件 → 文档，再从最近改过的直接换回白板，页面全程不重新载入', async () => {
  await homeFiles();
  await afresh();
  await visit(null);
  await search('发布计划');
  await click('.ca-files-body [data-path]', '发布计划');
  const plan = '# 发布计划\n\n正文。\n';
  await shownIs(plan);
  await saved();
  await mode('编辑');
  const began = await ev('performance.timeOrigin');
  const samePage = async () => assert.equal(await ev('performance.timeOrigin'), began, '页面重新载入了');
  // 刚打的字还没交出去（停手不到 0.8 秒）就点「全部文件」：先存，写明在存，不悄悄丢。
  await caret('正文');
  hold('/write', { before: true });
  await frame.type('补');
  await switchFile();
  await until('在存', () => ev(`!document.getElementById('ca-leave').hidden && document.querySelector('.ca-leave-text').textContent.startsWith('正在存下刚写的，存好就去全部文件。')`));
  await shot('home-leave');
  await sleep(300);
  assert.equal(await lastOpened(), 'home/发布计划.md', '还没存完就清掉了「上次打开」');
  assert.equal(await ev(`document.getElementById('ca-entry').hidden`), true, '还没存完就换走了');
  net.held.release();
  await homeAgain();
  await diskIs('home/发布计划.md', plan.replace('正文', '正文补'));
  await until('清掉了上次打开', async () => (await lastOpened()) === null);
  await samePage();

  await click('.ca-files-body [data-path]', '用户旅程');
  await boardShown('home/docs/用户旅程.board.json');
  await saved();
  await openNames();
  assert.ok(!(await each(RECENT, '(node) => node.dataset.path')).includes('home/docs/用户旅程.board.json'), '现在开着的不该在最近里');
  await sleep(500);
  // 白板的名字那一层：上面列着版本，下面是两条动作。
  assert.deepEqual(await ev(`[...document.querySelectorAll('.ca-chrome [data-layer="name"] [data-id]')].filter((one) => !one.closest('.cc-versions, .cc-opened')).map((one) => one.dataset.id)`), ['browse']);
  await until('列着这块白板的版本', () => ev(`document.querySelectorAll('.ca-chrome [data-layer="name"] .cc-versions [data-id]').length > 0`));
  await shot('switch-1-board');
  await click('.ca-chrome [data-layer="name"] [data-id="browse"]');
  await homeAgain();
  await shot('switch-2-home');
  await click('.ca-files-body [data-path]', '访谈记录');
  await shownIs('# 访谈记录 2026-12\n\n正文。\n');
  await saved();
  await shot('switch-3-document');
  await samePage();

  // 开着的在名单里，不在最近改过的里；去掉以后才到那里。最近改过的：点了直接过去，不经首页；上次打开记的是新的那个。
  await openNames();
  for (const path of ['home/发布计划.md', 'home/docs/用户旅程.board.json']) {
    assert.ok(!(await each(RECENT, '(node) => node.dataset.path')).includes(path), `${path} 开着，不该又在最近里`);
    await click(`${OPENED} [data-id="off"][data-path="${path}"]`);
    await until(`${path} 到了最近里`, async () => (await each(RECENT, '(node) => node.dataset.path')).includes(path));
  }
  const recentPaths = () => each(RECENT, '(node) => node.dataset.path');
  assert.ok((await recentPaths()).length <= 3);
  await sleep(500);
  await shot('switch-4-recent');
  // 按最后一次动的时间排：刚离开的白板在最前；助手改了更早打开的那篇，它就排到最前。
  assert.equal((await recentPaths())[0], 'home/docs/用户旅程.board.json');
  await click('.ca-chrome .cc-tl [data-opens="name"]');
  await agent('home/发布计划.md', '正文补', '正文补了');
  await click('.ca-chrome .cc-tl [data-opens="name"]');
  await until('改过的排到最前', async () => (await recentPaths())[0] === 'home/发布计划.md');
  await click(`${RECENT}[data-path="home/docs/用户旅程.board.json"]`);
  await boardShown('home/docs/用户旅程.board.json');
  await until('记下的是新的', async () => (await lastOpened()) === 'home/docs/用户旅程.board.json');
  await samePage();

  // 目标没了：留在原来的文件，说一句。
  await openNames();
  await rm(at('home/产品/访谈记录 2026-12.md'));
  await click(`${OPENED} [data-id="opened"][data-path="home/产品/访谈记录 2026-12.md"]`);
  await until('说换不过去', () => ev(`document.querySelector('.ca-leave-text').textContent.includes('还在原来的文件')`));
  await shot('switch-5-gone');
  await boardShown('home/docs/用户旅程.board.json');
  await click('#ca-leave button', '知道了');
  await samePage();

  // 后台一个请求都不回：首页照样当场出来，写明等了几秒，能再试。
  hold('', { before: true });
  await switchFile();
  await until('首页当场出来', () => ev(`!document.getElementById('ca-entry').hidden && !document.querySelector('.ca-chrome')`), 1000);
  await until('写明在等', () => ev(`document.querySelector('.ca-files-note[role="status"]')?.textContent.startsWith('插件还没回应，已经等了')`), 6000);
  assert.equal(await ev(`document.querySelector('.ca-files-note button').textContent`), '再试一次');
  await shot('switch-6-slow-home');
  net.held.release();
  await homeAgain();
  await samePage();

  // 有刚打的字、后台又整个不回：当场写明在存，过 3 秒写已经等了多久，过 10 秒自己记一份诊断；放弃改动照样能到首页。
  await search('发布计划'); // 刚改过的那篇时间比造出来的都早，分段里不一定摆得到
  await click('.ca-files-body [data-path]', '发布计划');
  await until('打开了发布计划', async () => (await text()).includes('正文补了'));
  await saved();
  await mode('编辑');
  await caret('正文补了');
  hold('', { before: true });
  await frame.type('丢');
  const posted = net.posted.length;
  await switchFile();
  const bar = () => ev(`document.getElementById('ca-leave').hidden ? '' : document.querySelector('.ca-leave-text').textContent`);
  await until('当场写明在存', async () => (await bar()).startsWith('正在存下刚写的'), 1000);
  await until('写明等了多久', async () => (await bar()).includes('插件还没回应，已经等了'), 6000);
  await until('记了一份诊断', () => net.posted.slice(posted).some((one) => JSON.stringify(one).includes('switch-save')), 14_000);
  await click('#ca-leave button', '放弃改动，照样换');
  await until('首页当场出来', () => ev(`!document.getElementById('ca-entry').hidden && !document.querySelector('.ca-chrome')`), 1000);
  await samePage();
  net.held.release();
  await homeAgain();
});

check('recent-late', '名字那一层开着、「最近改过的」的回答这时才到：按着的那一下不丢，松手以后再换上新单子', async () => {
  const older = await open('第一篇\n', { name: 'late-a.md', editing: false });
  const newer = await open('第二篇\n', { name: 'late-b.md', editing: false });
  await afresh(); // 开着的不进「最近改过的」
  await visit(null);
  await open('按着的时候。\n', { name: 'recent-late.md', editing: false });
  const recent = () => each(RECENT, '(node) => node.dataset.path');
  const spotOf = (selector) => ev(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const press = (type, { x, y }) => IOS
    ? frame.call('Input.dispatchTouchEvent', { type: type === 'down' ? 'touchStart' : 'touchEnd', touchPoints: type === 'down' ? [{ x, y }] : [] })
    : frame.call('Input.dispatchMouseEvent', { type: type === 'down' ? 'mousePressed' : 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  /** 助手改了 `touched`，点开名字时扣住那一问；按住 `selector`，放行，等回答到了再松手。 */
  const pressAcross = async (selector, touched, old) => {
    // 先看一眼，好让手上记着的是改之前的单子。
    await click('.ca-chrome .cc-tl [data-opens="name"]');
    await until('单子到了', async () => (await recent()).length >= 2);
    await sleep(300);
    await frame.key('Escape');
    await until('层收了', async () => (await recent()).length === 0);
    await sleep(1100);
    await agent(touched, old, `${old}（改过）`);
    hold('boards/recent', { before: true });
    await click('.ca-chrome .cc-tl [data-opens="name"]');
    await until('层开了', async () => (await recent()).length >= 2);
    await sleep(300);
    assert.notEqual((await recent())[0], touched, '回答还没到就换上了，这一步没摆成');
    const spot = await spotOf(selector);
    await ev(`(window.__under = document.querySelector(${JSON.stringify(selector)}), true)`);
    await press('down', spot);
    await sleep(50);
    net.held.release();
    await sleep(400);
    // 换了节点，有的浏览器点得到新的那个，有的这一下就没了；挪了位置则会点到别的行上。所以按着时一样都不动。
    const same = await ev(`window.__under.isConnected`);
    await press('up', spot);
    assert.ok(same, '手指还按着，那一层就整个换过了');
  };
  // 按在层里不是按钮的地方：松手以后新单子换上。
  await pressAcross('.ca-chrome [data-layer="name"] .cc-head', older, '第一篇');
  await until('松手以后换上新单子', async () => (await recent())[0] === older, 3000);
  await frame.key('Escape');
  await until('层收了', async () => (await recent()).length === 0);
  // 按在「全部文件」上：这一下照样算数。
  await pressAcross('.ca-chrome [data-layer="name"] [data-id="browse"]', newer, '第二篇');
  await until('这一下没丢，到了首页', async () => {
    frame = await page.frame();
    return frame && ev(`!document.getElementById('ca-entry').hidden`);
  }, 3000);
  await homeAgain();
});

check('leave-kept', '选了放弃的改动不会又补回来；换过去第二次打开失败，退回原来的文件，以前没补完的照样补', async () => {
  const name = await open('第一段\n\n第二段\n', { name: 'leave-kept.md' });
  const { id } = await plugin.buffer.open({ session: SESSION, path: name });
  const keptNow = () => ev(`(window.coda.getState()?.unsent ?? []).filter((one) => one.file === '${id}')`); // 前面的步骤留下的不算
  await writeFile(at('leave-other.md'), '另一份\n');
  // 断着网打的字，选放弃：底当场清掉；网好了、再打开，都没有这几个字。
  await caret('第一段');
  net.offline = true;
  for (const stream of net.streams) stream.destroy();
  await frame.type('dropped');
  await until('留了底', async () => (await keptNow()).length === 1);
  await go('leave-other.md');
  await until('在原地问', () => ev(`!document.getElementById('ca-leave').hidden`));
  assert.equal((await keptNow()).length, 1, '还没选，底要在');
  await click('#ca-leave button', '放弃改动，照样换');
  await until('底清掉', async () => (await keptNow()).length === 0);
  await until('另一份也连不上', () => ev(`!document.getElementById('ca-entry').hidden`));
  net.offline = false;
  await go(name);
  await shownIs('第一段\n\n第二段\n');
  await saved();
  await sleep(500);
  assert.equal(await onDisk(name), '第一段\n\n第二段\n');
  await go('leave-other.md'); // 打开过才在名单里
  await shownIs('另一份\n');
  await go(name);
  await shownIs('第一段\n\n第二段\n');

  // 上一页留下、和现在对不上的一条：提示条挂着。换到另一份，预检过了、真打开时坏了：退回来，说原因，提示条还是一条。
  await mode('编辑');
  await caret('第一');
  net.offline = true;
  await frame.type('mine');
  await until('又留了底', async () => (await keptNow()).length === 1);
  await visit(null); // 那一页没了，它留的底还在客户端里
  net.offline = false;
  await agent(name, '第一段', '完全另写的一句');
  await visit(name);
  const bars = () => each('#ca-unsent', '(node) => node.querySelector(".ca-unsent-text").textContent');
  await until('说对不上', async () => (await bars()).length === 1);
  await ev(`document.querySelector('#ca-unsent').dataset.first = '1'`);
  net.fragile = { path: 'leave-other.md', after: 1 };
  try {
    await corners();
    await click('.ca-chrome .cc-tl [data-opens="name"]');
    await click(`${OPENED} [data-id="opened"][data-path="leave-other.md"]`);
    await until('说没能换到', () => ev(`document.body.textContent.includes('没能换到 leave-other.md')`));
  } finally {
    net.fragile = null;
  }
  await until('回到原来的文件', async () => (await text()).includes('完全另写的一句'));
  await until('提示条是新挂上的那一条', async () => (await bars()).length === 1 && !(await ev(`document.querySelector('#ca-unsent').dataset.first`)));
  assert.equal((await keptNow()).length, 1);
  await shot('leave-kept');
  await click('#ca-unsent [data-action="drop"]');
  await until('不要了就清掉', async () => (await keptNow()).length === 0);
});

check('leave-recent', '有没存下的字时从名单里换到另一份：打得开以后写明在存；点「放弃改动，照样换」当场换过去，丢掉的字不补回来', async () => {
  const other = await open('另一份的正文\n', { name: 'leave-recent-other.md', editing: false });
  const name = await open('原来的正文\n', { name: 'leave-recent.md' });
  const { id } = await plugin.buffer.open({ session: SESSION, path: name });
  const keptNow = () => ev(`(window.coda.getState()?.unsent ?? []).filter((one) => one.file === '${id}').length`);
  const bar = () => ev(`document.getElementById('ca-leave').hidden ? '' : document.querySelector('.ca-leave-text').textContent`);
  await caret('原来的正文');
  hold('/write', { before: true });
  await frame.type('丢掉的');
  await until('留了底', async () => (await keptNow()) === 1);
  await corners();
  await openNames();
  net.delay = 1500; // 问打不打得开要一会儿：这时没得放弃，不然点完还要等，接着写的字会跟着丢
  await click(`${OPENED} [data-id="opened"][data-path="${other}"]`);
  await until('写着正在打开', async () => (await bar()).startsWith('正在打开 '), 1000);
  assert.deepEqual(await ev(`[...document.querySelectorAll('#ca-leave button')].map((one) => one.textContent)`), ['留在这里']);
  net.delay = 0;
  await until('写着正在存下', async () => (await bar()).startsWith('正在存下刚写的，存好就换过去。'));
  assert.equal(await ev(`document.querySelector('.ca-path').textContent`), name, '还没点放弃就换走了');
  await shot('leave-recent');
  await click('#ca-leave button', '放弃改动，照样换');
  await shownIs('另一份的正文\n'); // 写请求还扣着就过来了
  assert.equal(await keptNow(), 0, '底要清掉');
  net.held.release(true); // 扣着的那一批没到模块
  await corners();
  await openNames();
  await click(`${OPENED} [data-id="opened"][data-path="${name}"]`);
  await shownIs('原来的正文\n');
  await saved();
  await sleep(1500); // 底还在的话这时已经补回来了
  assert.equal(await text(), '原来的正文\n');
  assert.equal(await onDisk(name), '原来的正文\n');
});

check('leave-back', '选了放弃、换过去却打不开（问过以后才坏的）：退回原来的文件，那几个字照常补上', async () => {
  const other = await open('另一份的正文\n', { name: 'leave-back-other.md', editing: false });
  const { id: otherId } = await plugin.buffer.open({ session: SESSION, path: other });
  const name = await open('原来的正文\n', { name: 'leave-back.md' });
  const { id } = await plugin.buffer.open({ session: SESSION, path: name });
  const keptNow = () => ev(`(window.coda.getState()?.unsent ?? []).filter((one) => one.file === '${id}').length`);
  const bar = () => ev(`document.getElementById('ca-leave').hidden ? '' : document.querySelector('.ca-leave-text').textContent`);
  await caret('原来的正文');
  hold('/write', { before: true });
  await frame.type('留着的');
  await until('留了底', async () => (await keptNow()) === 1);
  await corners();
  await openNames();
  await click(`${OPENED} [data-id="opened"][data-path="${other}"]`);
  await until('写着正在存下', async () => (await bar()).startsWith('正在存下刚写的，存好就换过去。'));
  const stuck = net.held; // 扣着的那一批到最后丢掉；之后的写照常到模块
  net.held = null;
  net.broken = new RegExp(`^files/${otherId}/snapshot$`); // 打得开、快照取不出
  try {
    await click('#ca-leave button', '放弃改动，照样换');
    await until('说没能换到', () => ev(`document.body.textContent.includes('没能换到 ${other}')`));
    await shownIs('原来的正文留着的\n');
    await diskIs(name, '原来的正文留着的\n');
    await until('补交完清掉底', async () => (await keptNow()) === 0);
    await shot('leave-back');
  } finally {
    net.broken = null;
    stuck.release(true);
  }
});

check('long-name', '名字太长：左上中间省略、末尾几个字留着，点开那层里写全', async () => {
  const name = `${'很长的发布计划与复盘记录'.repeat(5)}第三稿`;
  await mkdir(at('home'), { recursive: true });
  await writeFile(at(`home/${name}.md`), '正文。\n');
  await visit(`home/${name}.md`);
  await shownIs('正文。\n');
  const seen = await ev(`(() => {
    const button = document.querySelector('.ca-chrome .cc-tl .cc-name'), lead = button.querySelector('.cc-lead'), tail = button.querySelector('.cc-tail');
    return { lead: lead.textContent, tail: tail.textContent, cut: lead.scrollWidth > lead.clientWidth, inside: tail.getBoundingClientRect().right <= button.getBoundingClientRect().right + 0.5,
      width: button.getBoundingClientRect().width, page: innerWidth };
  })()`);
  assert.equal(seen.lead + seen.tail, name);
  assert.equal(seen.tail, name.slice(-4));
  assert.ok(seen.cut && seen.inside && seen.width <= seen.page * 0.45, JSON.stringify(seen));
  await click('.ca-chrome .cc-tl [data-opens="name"]');
  await until('层里写全', () => ev(`(() => { const head = document.querySelector('.ca-chrome [data-layer="name"] .cc-head b'); return head.textContent === ${JSON.stringify(name)} && head.scrollWidth <= head.clientWidth; })()`));
  await shot('long-name');
});

check('open-stuck', '打开文件一直没回答：栏下给「换一个文件」，点了当场到首页', async () => {
  await homeFiles();
  await writeFile(at('home/停住.md'), '正文。\n');
  hold('files/open', { before: true });
  try {
    await visit('home/停住.md');
    await until('栏下写明在等', () => ev(`document.querySelector('#ca-reload')?.hidden === false && document.querySelector('.ca-reload-text').textContent.includes('「打开文件」已等')`), 20_000);
    assert.equal(await ev(`[...document.querySelectorAll('#ca-reload button')].filter((one) => !one.hidden).map((one) => one.textContent).join()`), '重新载入,换一个文件,关闭');
    await click('#ca-reload [data-action="switch"]');
    await until('首页当场出来', () => ev(`!document.getElementById('ca-entry').hidden && document.getElementById('ca-reload').hidden`), 1000);
  } finally {
    net.held.release();
  }
  await homeAgain();
});

check('home-last', '上次打开：哪种格式都直接回到那一份；文件不在了就到首页，写明原因', async () => {
  await homeFiles();
  await afresh();
  for (const [name, path] of [['想法', 'home/notes/想法.md'], ['竞品', 'home/notes/竞品.board.json']]) {
    await afresh();
    await visit(null);
    await search(name);
    await click('.ca-files-body [data-path]', name);
    await until('记下了', async () => (await lastOpened()) === path);
    await visit(null);
    await until(`直接回到 ${path}`, () => ev(`document.querySelector('.ca-path').textContent === ${JSON.stringify(path)} && document.getElementById('ca-entry').hidden && window.__codaArtifacts.boot?.done`), 20_000);
    assert.equal(requested(path.endsWith('.md') ? '/view/editor/' : '/view/editor-markdown/'), 0, '取了另一种编辑器');
    assert.equal(requested('boards/files'), 0, '直接打开时不用列文件');
  }
  await rm(at('home/notes/竞品.board.json'));
  await visit(null);
  await atHome();
  assert.match(await ev(`document.querySelector('.ca-files-fault').textContent`), /上次打开的 home\/notes\/竞品\.board\.json 打不开/);
  await until('不再记着', async () => (await lastOpened()) === null);
  assert.deepEqual(await english(), []);
});

const HOSTILE = [
  '---', 'title: 元数据不显示', '---', '# 标题', '',
  '<script>window.__hacked = 1</script>', '',
  '<img src=x onerror="window.__hacked = 2">', '',
  '![外面的图](https://evil.example/a.png) ![内嵌](' + PIXEL + ')', '',
  '[点我](javascript:window.__hacked=3) [正常](https://example.com/a) [数据](data:text/html,<script>1</script>)', '',
  '<iframe src="https://evil.example/"></iframe><object data="https://evil.example/"></object><embed src="https://evil.example/">', '',
  '<form action="https://evil.example/"><input name=a><button formaction="https://evil.example/">交</button></form>', '',
  '<style>body { background: url(https://evil.example/b.png) }</style><link rel=stylesheet href="https://evil.example/c.css">', '',
  '<div style="position:fixed;inset:0;background:url(https://evil.example/d.png)" class="ca-more" id="ca-shell" data-x=1 onclick="window.__hacked=4">盖住界面</div>', '',
  '<svg><script>window.__hacked=5</script><image href="https://evil.example/e.png"/></svg><math><mtext><style><img src=x onerror=window.__hacked=6></style></mtext></math>', '',
  '<video poster="https://evil.example/f.png"><source src="https://evil.example/g.mp4"></video><a href="https://example.com" ping="https://evil.example/p" target=_top>跳</a>', '',
  '<meta http-equiv=refresh content="0;url=https://evil.example/"><base href="https://evil.example/">', '',
  '- [ ] 没做', '- [x] 做了', '', '| 列 | 值 |', '| --- | --- |', '| a | **b** |', '',
].join('\n');

check('preview', '预览：排版出来，脚本不跑，不发一个外部请求，界面不能被冒充', async () => {
  const name = await open(HOSTILE, { shown: null }); // 视口外的行不画，正文靠文件核对
  const before = page.requests.length;
  await mode('预览');
  await until('预览出来', () => ev(`Boolean(document.querySelector('.md-preview:not([hidden]) h1'))`));
  await sleep(300);
  // 视图的策略本来就拦外部请求，只看「没请求」分不出是谁挡的，所以逐个核对净化后的节点。
  const left = await ev(`(() => {
    const allowed = new Set(['href', 'src', 'alt', 'title', 'align', 'colspan', 'rowspan', 'start', 'open', 'width', 'height', 'role', 'aria-label', 'class']);
    const out = [];
    for (const node of document.querySelectorAll('.md-body *')) {
      if (/^(script|style|iframe|object|embed|form|input|button|link|meta|base|svg|math|video|source)$/i.test(node.nodeName)) out.push(node.nodeName);
      for (const { name, value } of node.attributes) {
        // 勾选框上给外框认的记号（手机上点它不算点空白）；别处出现算冒充。
        if (name === 'data-ca-own' && value === '' && node.matches('span.md-check[role="img"]')) continue;
        // 链接记着原文（点了按它去开）。
        if (name === 'data-link' && node.nodeName === 'A') continue;
        if (!allowed.has(name) || (name === 'class' && !/^md-[a-z]+$/.test(value))) out.push(node.nodeName + '[' + name + '=' + value + ']');
        if (name === 'src' && !value.startsWith('data:image/')) out.push('src ' + value);
        if (name === 'href' && !/^(https?:|mailto:|#)/.test(value)) out.push('href ' + value);
      }
    }
    return out;
  })()`);
  assert.deepEqual(left, []);
  assert.equal(await ev('window.__hacked ?? null'), null);
  assert.deepEqual(page.requests.slice(before).filter((one) => /evil|example\.com/.test(one)), []);
  assert.deepEqual(await ev(`(window.__codaArtifacts.csp ?? []).map((one) => JSON.stringify(one))`), [], '净化漏了，靠平台的策略才挡住');
  const shown = await ev(`document.querySelector('.md-preview').innerText`);
  assert.ok(!shown.includes('元数据不显示') && shown.includes('外面的图') && shown.includes('盖住界面'), shown);
  assert.equal(await ev(`document.querySelectorAll('.md-preview img').length`), 1, '内嵌的图该留着');
  assert.equal(await ev(`[...document.querySelectorAll('.md-check')].map((one) => one.textContent).join('')`), '☐☑');
  // 网页链接交给系统的浏览器，视图自己不跳；认不得的写法只剩字。
  assert.deepEqual(await ev(`[...document.querySelectorAll('.md-body a')].map((one) => one.textContent)`), ['正常', '跳']);
  net.opened.length = 0;
  await click('.md-preview a', '正常');
  await until('交给了浏览器', () => net.opened.length > 0);
  assert.deepEqual(net.opened, ['https://example.com/a']);
  assert.equal(await ev(`document.querySelector('.ca-path').textContent`), name);
  // 预览开着时助手改了，跟着变；切回编辑还是同一份。
  await agent(name, '# 标题', '# 改过的标题');
  await until('预览跟着变', () => ev(`document.querySelector('.md-preview h1').textContent === '改过的标题'`));
  await diskIs(name, HOSTILE.replace('# 标题', '# 改过的标题'));
  await mode('编辑');
  await until('回到编辑', async () => (await text()).includes('# 改过的标题'));
  await saved();
  await diskIs(name, HOSTILE.replace('# 标题', '# 改过的标题'));
});

/** 不经界面，直接在 `at` 起的 `length` 个字上记一条批注（走视图用的同一条路由）。 */
async function comment(content, at, length) {
  const route = net.paths.findLast((path) => /\/files\/[^/]+\/events$/.test(path)).replace(/^\/service\/files\//, '').replace(/events$/, 'comments/create');
  const text = makeAnchor(content, at, at + length);
  const answer = await services.get('files')(new Request(`http://service/${route}`, { method: 'POST', body: JSON.stringify({ anchor: JSON.stringify(text), label: text.quote, location: { text }, text: '看看这里' }) }), { caller: { local: true } });
  if (!answer.ok) throw new Error(`批注没记下：${answer.status} ${await answer.text()}`);
}

const SECTION = '## 小节标题 heading\n\n这是一段中文正文，夹着 **粗体**、*斜体*、`代码` 和 [链接](https://example.com)。The quick brown fox jumps over the lazy dog.\n\n- 列表项一\n- 列表项二\n\n```js\nconst a = 1;\n```\n\n';
check('type-quiet', '打字时浮在正文上的几条不跟着重画：外框里写着的没变就一处不动', async () => {
  await open(DOC, { shown: null });
  await caret('第一段');
  await frame.type('a'); // 头一个字让「撤销」亮起来，外框该画一次
  await until('能撤了', () => ev(`document.querySelector('.ca-chrome .cc-bar [data-id="undo"]')?.disabled === false`));
  await saved();
  await frames(5);
  // 名字那几个字每重画一遍就换一次节点。
  await ev(`(() => { window.__redrawn = 0; new MutationObserver((list) => { window.__redrawn += list.length; }).observe(document.querySelector('.ca-chrome .cc-lead'), { childList: true }); })()`);
  const KEYS = 30;
  for (let n = 0; n < KEYS; n += 1) await frame.type('x');
  await until('字都进去了', async () => (await text()).includes('x'.repeat(KEYS)));
  await frames(5);
  // 存一次多一版，那时该画；一次打字的工夫里只有几回。
  const redrawn = await ev('window.__redrawn');
  assert.ok(redrawn <= KEYS / 3, `打了 ${KEYS} 个字，外框整个重画了 ${redrawn} 遍`);
  return `打 ${KEYS} 个字，外框重画 ${redrawn} 遍`;
});

/**
 * `big` 守的是我们自己没把打字弄慢：看主线程每键真正用掉多少（线程时间，排队、等屏幕刷新都不算）。同样的活在慢核上还是更费时间，
 * 所以按「尺子」折算：一把是一段固定的活，快核上约 0.6 毫秒。不开 CPU 降速：降速靠空转，等着的时间会算成用掉的。
 * 2026-12-25 量的，Mac、iPhone 尺寸各四遍，机器负载 7 到 54，每键几把：旧布局 4.0～4.6，新布局 4.2～7.6，打字时外框不再重画以后 4.7～6.5；
 * 最长一下 27～115 把。每键的门槛比现在量到的最高高三成：故意让每键多做一倍的活，量到 8.9、10.3，都红；故意卡一下，300 把，也红。
 * 每键多重画一遍外框（4.2～7.6）不到翻倍，这里拦不住，由 type-quiet 守。
 */
const [COST, LONGEST] = [8.5, 250];
/** 按键到画出来要等屏幕给下一帧，空白页也可能几十毫秒，机器换页时一两下能到几秒：只拦彻底卡死，超过这么多毫秒的不止两下才红。 */
const STUCK = 2000;
// 打字要跨过两次整份保存（最长 5 秒交一次），才看得到保存那一下卡不卡。
check('big', '1 MB 的文件：打字跟手，跨过几次保存和助手的改动也不卡', async () => {
  const big = `开头一行\n\n${SECTION.repeat(Math.ceil(1_048_576 / Buffer.byteLength(SECTION)))}末尾一行\n`;
  const began = Date.now();
  const name = await open(big, { shown: null });
  const opened = Date.now() - began;
  // 带着二十条批注量：每次按键都要把它们跟着挪。
  for (let n = 0; n < 20; n += 1) await comment(big, big.indexOf('夹着', Math.floor((big.length * n) / 21)), 2);
  await until('批注都到了', async () => (await openCount()) === '20');
  await caret('开头一行');
  await ev(`(() => {
    const keys = window.__keys = [];
    const long = window.__long = [];
    new PerformanceObserver((list) => { for (const one of list.getEntries()) long.push(Math.round(one.duration)); }).observe({ type: 'longtask' });
    const channel = new MessageChannel();
    let waiting = [];
    channel.port1.onmessage = () => { const now = performance.now(); for (const at of waiting) keys.push(now - at); waiting = []; };
    document.addEventListener('keydown', (event) => { const at = event.timeStamp; requestAnimationFrame(() => { waiting.push(at); channel.port2.postMessage(0); }); }, true);
  })()`);
  await frame.call('Performance.enable', { timeDomain: 'threadTicks' });
  const spent = async () => (await frame.call('Performance.getMetrics')).metrics.find(({ name }) => name === 'TaskDuration').value * 1000;
  // 尺子：一段固定的活，隔几个字量一次。同样的活在慢核上、降了频的时候更费时间，拿它把核的快慢折掉。
  const ruler = async () => {
    const was = await spent();
    await ev(`(() => { const words = window.__ruler ??= Array.from({ length: 4000 }, (_, n) => 'w' + (n * 7919) % 4001); return words.toSorted().map((one) => one.length).join('').length; })()`);
    return (await spent()) - was;
  };
  for (let n = 0; n < 20; n += 1) await ruler(); // 先跑热
  const rulers = [];
  const writes = net.writes;
  const costs = [];
  let typed = '';
  let before = await spent();
  const end = Date.now() + 11_000;
  for (let n = 0; Date.now() < end; n += 1) {
    typed += 'x';
    await frame.type('x');
    if (n === 60) await agent(name, '末尾一行', '末尾一行（助手）');
    await sleep(50);
    const now = await spent();
    costs.push(now - before);
    if (n % 5 === 0) rulers.push(await ruler());
    before = await spent();
  }
  await sleep(300);
  const { keys, long } = await ev('({ keys: __keys, long: __long })');
  await frame.call('Performance.disable');
  const pick = (list, share) => list.toSorted((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * share))];
  const unit = pick(rulers, 0.5);
  const cost = costs.reduce((sum, one) => sum + one, 0) / costs.length;
  const wanted = big.replace('开头一行', `开头一行${typed}`).replace('末尾一行', '末尾一行（助手）');
  try {
    await until('存下', async () => (await onDisk(name)) === wanted, 20_000);
  } catch (error) {
    // 哪一处不一样：打的字在页面上、磁盘上各有几个，助手改的那一处在不在。编辑区只画眼前的，末尾那句要滚过去才看得到。
    const count = (words) => words.match(/开头一行(x*)/)?.[1].length ?? null;
    const disk = await onDisk(name);
    const shown = count(await text());
    await ev(`(() => { const box = document.querySelector('.cm-scroller'); box.scrollTop = box.scrollHeight; })()`);
    await frames(5);
    const [last, on] = [(await text()).includes('末尾一行（助手）'), disk.includes('末尾一行（助手）')];
    const at = [...wanted].findIndex((one, n) => one !== disk[n]);
    throw new Error(`${error.message}；打了 ${typed.length} 个字，页面上 ${shown} 个，磁盘上 ${count(disk)} 个；助手那一处页面上${last ? '在' : '不在'}、磁盘上${on ? '在' : '不在'}；磁盘上 ${disk.length} 字，该是 ${wanted.length} 字${at < 0 ? '' : `，从第 ${at} 个字起不同：${JSON.stringify(disk.slice(Math.max(0, at - 10), at + 20))}`}`);
  }
  await saved(20_000);
  const said = `${(Buffer.byteLength(big) / 1048576).toFixed(2)} MB，打开 ${opened} ms；打了 ${costs.length} 个字，主线程每键 ${(cost / unit).toFixed(1)} 把尺子（${cost.toFixed(1)} ms，一把 ${unit.toFixed(2)} ms）、最长一下 ${Math.round(Math.max(...costs) / unit)} 把（${Math.round(Math.max(...costs))} ms）；按键到画出来：中位 ${Math.round(pick(keys, 0.5))}、p95 ${Math.round(pick(keys, 0.95))}、最长 ${Math.round(Math.max(...keys))} ms；交了 ${net.writes - writes} 次；长任务 ${JSON.stringify(long)}`;
  assert.ok(net.writes - writes >= 2, `保存太少，量不到：${said}`);
  assert.ok(cost <= COST * unit && Math.max(...costs) <= LONGEST * unit && keys.filter((ms) => ms > STUCK).length <= 2, said);
  return said;
});

const SAMPLE = '# 三季度发布计划\n\n这一版只做两件事：**导出**和*搜索*，别的往后放。\n\n## 时间\n\n1. 周三冻结接口，之后只修问题\n2. 周五发内测\n3. 下周二全量\n\n## 还没定的\n\n- [ ] 旧格式要不要兼容，见[讨论](https://example.com)\n- [x] 文案过一遍\n\n> 导出先支持 `.md`，PDF 看反馈再说。\n\n| 平台 | 状态 |\n| --- | --- |\n| Mac | 可以内测 |\n| iPhone | 还差手势 |\n\n```js\nconst format = pick(file);\n```\n';
check('diagnostics', '文档上的平台诊断：能跑完，「文档显示」通过；看得见的字里没有「白板」', async () => {
  await open(SAMPLE, { shown: null });
  assert.ok(!(await ev('document.body.innerText')).includes('白板'), await ev('document.body.innerText'));
  await ev(`window.__codaArtifacts.diagnose()`); // 打开着文件时页面上没有诊断的按钮（首页上有）
  const shown = await until('文档显示这一项', () => ev(`(() => { const row = [...document.querySelectorAll('.ca-diag-body > .ca-diag-list > li')].find((one) => one.textContent.includes('文档显示')); return row?.textContent; })()`), 40_000);
  await until('跑完', () => ev(`document.querySelector('.ca-diag-saved').textContent.length > 0`), 40_000);
  assert.match(shown, /正文画在/);
  const rows = await ev(`[...document.querySelectorAll('.ca-diag-body > .ca-diag-list > li')].map((row) => row.innerText.replace(/\\s+/g, ' ').slice(0, 90))`);
  const bad = rows.filter((row) => /✗|不通过/.test(row));
  await click('#ca-diagnostics [data-action=close]');
  assert.deepEqual(bad, []);
  return `${rows.length} 项；${shown.replace(/\s+/g, ' ')}`;
});

check('looks', '样子：编辑和预览，深浅色；点按区够大，没有横向溢出', async () => {
  const name = await open(SAMPLE);
  await agent(name, '周五发内测', '周四下午发内测');
  await until('助手改的那行有底色', () => ev(`Boolean(document.querySelector('.md-fresh'))`));
  await shot('edit');
  await mode('预览');
  await until('预览', () => ev(`Boolean(document.querySelector('.md-preview:not([hidden]) table'))`));
  await shot('preview');
  const wide = await ev(`[document.documentElement.scrollWidth - innerWidth, document.querySelector('.md-preview').scrollWidth - document.querySelector('.md-preview').clientWidth]`);
  assert.deepEqual(wide, [0, 0]);
  const cramped = await ev(`[...document.querySelectorAll('.ca-chrome button')].filter((one) => one.getClientRects().length > 0).map((one) => { const box = one.getBoundingClientRect(); const after = getComputedStyle(one, '::after'); return [one.getAttribute('aria-label') ?? one.textContent, box.width, box.height - (after.position === 'absolute' ? (parseFloat(after.top) || 0) + (parseFloat(after.bottom) || 0) : 0)]; }).filter(([, width, height]) => width < ${IOS ? 44 : 24} || height < ${IOS ? 44 : 24})`);
  assert.deepEqual(cramped, []);
  // Coda 客户端给视图的颜色（外壳的栏只认它们），深色时换一套。
  await ev(`for (const [name, value] of Object.entries({ background: '#1c1c1e', card: '#242426', foreground: '#f2f2f7', secondary: '#a1a1a6', separator: 'rgba(255,255,255,.14)', hover: 'rgba(255,255,255,.09)' })) document.documentElement.style.setProperty('--coda-' + name, value)`);
  await frame.call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await sleep(200);
  await shot('preview-dark');
  await mode('编辑');
  await sleep(200);
  await shot('edit-dark');
  await remark('旧格式要不要兼容', '要，至少留一版');
  await pressMark((await markIds())[0]);
  await until('气泡', async () => (await cards()).length === 1);
  await sleep(300);
  await shot('bubble-dark');
  await fold();
  await mode('预览');
  await until('预览里的标记', async () => (await markIds()).length === 1);
  await pressMark((await markIds())[0]);
  await sleep(300);
  await shot('preview-mark-dark');
  if (IOS) await fold(); // 手机上气泡开着时底下不摆别的
  await mode('编辑');
  // 后面的检查照浅色跑。
  await ev(`for (const name of ['background', 'card', 'foreground', 'secondary', 'separator', 'hover']) document.documentElement.style.removeProperty('--coda-' + name)`);
  await frame.call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
});

if (!IOS) check('narrowed', '旁边停着东西、文档被挤窄：和窗口真的那么窄排得一样', async () => {
  await open(SAMPLE);
  const look = () => settled(`() => {
    const pads = ['.md-source .cm-line', '.md-preview'].map((one) => { const { paddingLeft, paddingRight } = getComputedStyle(document.querySelector(one)); return [paddingLeft, paddingRight]; });
    return { line: document.querySelector('.md-source .cm-line').getBoundingClientRect().width, pads, mark: getComputedStyle(document.querySelector('.md-page')).getPropertyValue('--md-mark-right') };
  }`);
  const size = (width) => page.call('Emulation.setDeviceMetricsOverride', { width, height: DEVICE.height, deviceScaleFactor: 0, mobile: false });
  const home = (width) => ev(`document.getElementById('root').style.maxWidth = ${JSON.stringify(width ? `${width}px` : '')}`);
  const seen = {};
  try {
    for (const width of [900, 899, 760, 759, 620, 619, 480]) {
      await size(width);
      seen[width] = await look();
      await size(DEVICE.width);
      await home(width);
      assert.deepEqual(await look(), seen[width], `挤到 ${width} 宽时，和窗口就这么宽时排得不一样`);
      if (width === 619) await shot('narrowed');
      await home(null);
    }
  } finally {
    await size(DEVICE.width);
    await home(null);
  }
  const pads = Object.values(seen).map((one) => one.pads[0].join('/'));
  assert.ok(new Set(pads).size > 2, `分档没有起作用：${pads}`);
  return Object.entries(seen).map(([width, one]) => `${width}：${one.pads[0].join('/')}`).join('，');
});

/** 标记有哪几个。 */
const markIds = () => each('[data-mark]', '(node) => node.dataset.mark');
const cards = () => each('[data-comment-card]', '(node) => node.innerText.replace(/\\s+/g, " ")');
const press = (name) => click(`button[aria-label="${name}"]`);
/** 开着的写字框里打字。 */
async function write(words) {
  await until('写字的框', () => each('textarea', '(node) => node.getRootNode().activeElement === node').then((all) => all.includes(true)));
  await frame.type(words);
}
/** 贴着选中的那一条里的一颗。 */
/** 贴着选中的那一条。手机上选着字时它整个在底下（编辑着就在键盘上那一排里）。 */
const POP = IOS ? '.ca-chrome :is(.cc-pop, .cc-bar):not([hidden])' : '.ca-chrome .cc-pop:not([hidden])';
const say = () => click(`${POP} [data-id="say"]`);
/** 选中 `found`，写一条批注发出去，收起气泡。回答线程编号。 */
async function remark(found, words, within) {
  const had = new Set(await markIds());
  await pick(found, within);
  await say();
  await write(words);
  await click('[data-cds-part=keep]');
  const id = await until('多了一条', async () => (await markIds()).find((one) => one !== 'draft' && one !== 'parked' && !had.has(one)));
  await until('气泡是这一条', async () => (await cards()).some((one) => one.includes(words)));
  await fold();
  return id;
}
/** 收起气泡：点一下正文的空白处。 */
async function fold() {
  await frame.key('Escape');
  // 气泡和调整那一块可能都开着：一下只收一样。
  if (await blockOpen()) await frame.key('Escape');
  await until('气泡和面板收起', async () => (await cards()).length === 0 && !(await blockOpen()));
}
/** 调整那一块开着没有。 */
const blockOpen = () => ev(`Boolean(document.querySelector('.ca-chrome [data-block="tune"]')?.getClientRects().length)`);
/** 页面里调整面板的内容（画在 shadow root 里）。 */
const TUNE = `${ALL}('.cds-tune-block')[0]`;
const tuneBox = () => ev(`(() => { const box = ${TUNE}?.getBoundingClientRect(); return box && { left: box.left, top: box.top, right: box.right, bottom: box.bottom }; })()`);
const pressMark = (id) => click(`[data-mark="${id}"]`);
/** 手机上划过以后四角藏着、停下不自己回来：照点了一下空处那样叫回来。 */
async function corners() {
  if (!IOS) return;
  await ev('window.__codaArtifacts?.chrome?.motion.tapped()');
  await until('四角回来', () => ev(`!document.querySelector('.ca-chrome.cc-away')`));
}
/** 原来在标题菜单里的几项，现在各在哪。 */
async function menu(label) {
  await corners();
  if (label === '全部批注') return click('.ca-chrome .cc-tr [data-id="comments"]');
  if (label === '调整') return click('.ca-chrome .cc-tr [data-id="tune"]');
  if (label === '隐藏批注标记') return click(EYE);
  await click('.ca-chrome .cc-tl [data-opens="name"]');
  await click(`.ca-chrome [data-layer="name"] [data-id="${{ 换一个文件: 'browse' }[label]}"]`);
}
const EYE = '.ca-chrome .cc-tr [data-id="marks"]';
/** 右上那颗眼睛现在叫什么；不在就是 null。 */
const eye = () => ev(`(() => { const node = document.querySelector('${EYE}'); return node?.getClientRects().length ? node.getAttribute('aria-label') : null; })()`);
/** 名字那一层里的版本，新的在前：点开、收起。 */
async function versionRows(count = 2) {
  await corners();
  await click('.ca-chrome .cc-tl [data-opens="name"]');
  const rows = await until('版本列出来', async () => { const all = await each('.ca-chrome [data-layer="name"] .cc-versions button'); return all.length >= count && all; });
  await frame.key('Escape');
  await until('收起来了', () => ev(`!document.querySelector('.ca-chrome [data-layer]')`));
  return rows;
}
/** 名字那一层里点一版：`nth` 照列表的顺序，0 是现在，-1 是最早的。等到正文换成它（点现在的就等到收掉）。 */
async function viewVersion(nth, count = 2) {
  await corners();
  await click('.ca-chrome .cc-tl [data-opens="name"]');
  const rows = '.ca-chrome [data-layer="name"] .cc-versions button';
  await until('版本列出来', () => ev(`document.querySelectorAll('${rows}').length >= ${count}`));
  const id = await ev(`[...document.querySelectorAll('${rows}')].at(${nth}).dataset.id`);
  await click(`${rows}[data-id="${id}"]`);
  await until(nth === 0 ? '回到现在' : '换成那一版', () => ev(nth === 0 ? `!document.querySelector('.md-old')` : `Boolean(document.querySelector('.md-old')) && document.querySelector('.ca-chrome .cc-bar').dataset.mode === 'review'`));
}
/** 看旧版本时底边的一颗。 */
const reviewing = (id) => click(`.ca-chrome .cc-bar[data-mode="review"] [data-id="${id}"]`);
const OLD_TEXT = '.md-old :is(.md-preview, .cm-content)';
const oldText = () => ev(`document.querySelector('${OLD_TEXT}')?.innerText ?? null`);
/** 批注列表停在外框的一块里，关掉它用那一块的关闭。 */
const closeList = () => click('.ca-chrome [data-id="close-block"]');
/** 右上「批注」上的数；没有数回答空串。 */
const openCount = () => ev(`document.querySelector('.ca-chrome .cc-tr .cc-count')?.textContent ?? ''`);
const threads = async (file) => (await artifact('threads', { file, status: 'all' })).threads;
const threadOf = async (file, thread) => (await artifact('threads', { file, thread })).thread;
/** 助手读到这一条说的是哪几个字：地址后面带的原话。 */
const quoteOf = async (file, id) => wordsIn(await threadOf(file, id));
/** 标记画在哪一行上：行的文字。 */
const lineOfMark = (id) => ev(`(() => { const mark = document.querySelector('[data-md-marks]') && ${ALL}('[data-mark="${id}"]')[0]; if (!mark) return null; const top = mark.getBoundingClientRect().top + 6; return [...document.querySelectorAll('.cm-line')].find((line) => { const box = line.getBoundingClientRect(); return box.top <= top && box.bottom > top; })?.textContent ?? null; })()`);
/** 引着的字：源码里是一段底色。 */
const lit = () => ev(`[...document.querySelectorAll('.md-quoted')].map((node) => node.textContent).join('')`);
const mode = async (label) => {
  const there = () => ev(label === '预览' ? `!document.querySelector('.md-preview').hidden` : `!document.querySelector('.md-source').hidden`);
  if (!(await there())) {
    // 手机上：预览时右下是「编辑」，编辑时贴着键盘那一排的末尾是「完成」。
    await click(IOS ? (label === '编辑' ? '.ca-chrome .cc-plus [data-id="edit"]' : '.ca-chrome .cc-bar [data-id="done"]')
      : `.ca-chrome .cc-bar [data-id="mode"] [data-value="${label === '预览' ? 'preview' : 'edit'}"]`);
  }
  await until(label, there);
};
const tooSmall = (selector) => each(selector, `(node) => { const box = node.getBoundingClientRect(); let { width, height } = box; for (const more of [getComputedStyle(node, '::before'), node.firstElementChild && getComputedStyle(node.firstElementChild)]) if (more?.position === 'absolute' && more.content !== 'none') { width = Math.max(width, box.width - parseFloat(more.left) - parseFloat(more.right)); height = Math.max(height, box.height - parseFloat(more.top) - parseFloat(more.bottom)); } return [node.className + ' ' + node.textContent, width, height]; }`).then((all) => all.filter(([, width, height]) => width < 44 || height < 44));

/** 留话框、线程由外框贴着引着的字摆：不盖住那几个字；iPhone 从底下升起（键盘弹起时它让到键盘上面），字在它上边。 */
async function nearQuote(what) {
  const placed = () => ev(`(() => { let near = ${ALL}('[data-comment-near-layer]')[0]; while (near && !near.classList?.contains('cc-near')) near = near.parentElement ?? near.getRootNode().host ?? null;
    const box = (node) => { const { left, top, right, bottom } = node.getBoundingClientRect(); return { left, top, right, bottom }; };
    return { inChrome: Boolean(near), quote: box(document.querySelector('.md-quoted')), card: box(${ALL}('[data-comment-card]')[0]) }; })()`);
  await until(`${what}贴着引着的字`, async () => {
    const { inChrome, quote, card } = await placed();
    const apart = card.right <= quote.left + 1 || card.left >= quote.right - 1 || card.bottom <= quote.top + 1 || card.top >= quote.bottom - 1;
    return inChrome && apart && (!IOS || (quote.top > 0 && quote.bottom <= card.top + 1 && card.bottom >= DEVICE.height - 2));
  });
}
check('remarks', '批注：选中字新开一条，边上一个标记，点开是气泡；引着的字开着时才标出来；回复、处理、隐藏', async () => {
  const name = await open(SAMPLE);
  const layout = () => ev(`JSON.stringify([...document.querySelectorAll('.cm-line')].map((line) => { const { x, y, width, height } = line.getBoundingClientRect(); return [x, y, width, height]; }))`);
  const before = await layout();
  await pick('周五发内测');
  await until('说一句', () => ev(`Boolean(document.querySelector('${POP} [data-id="say"]'))`));
  if (IOS) assert.deepEqual(await tooSmall(`${POP} button`), []);
  await shot('select');
  await say();
  await write('改成下周一行不行？');
  assert.equal(await lit(), '周五发内测');
  await sleep(200);
  await shot('draft');
  await nearQuote('留话框');
  await click('[data-cds-part=send]');
  const id = await until('多了一条', async () => (await markIds()).find((one) => one !== 'draft'));
  await until('气泡', async () => (await cards()).some((one) => one.includes('改成下周一行不行')));
  assert.equal(await quoteOf(name, id), '周五发内测');
  assert.equal(await onDisk(name), SAMPLE, '写批注动了正文');
  await fold();
  assert.equal(await lit(), '', '气泡收起了，字还标着');
  // 写话时正文可能让到卡片上面去了，收掉以后回原处。
  await until('有了批注，收掉后正文还在原处', async () => (await layout()) === before);
  assert.deepEqual(await tooSmall('[data-mark]'), []);

  await artifact('reply', { file: name, thread: id, text: '可以，我改成下周一。' });
  await pressMark(id);
  await until('看到助手的回复', async () => (await cards()).some((one) => one.includes('可以，我改成下周一')));
  assert.equal(await lit(), '周五发内测');
  await sleep(300);
  assert.deepEqual(await english(), []);
  await shot('bubble');
  await click('[data-comment-card] textarea');
  await write('那就下周一');
  await sleep(200);
  await nearQuote('线程');
  await shot('reply');
  await click('[data-cds-part=send]');
  await until('回复存下', async () => (await threadOf(name, id)).messages.at(-1)?.text === '那就下周一');
  await until('气泡里有我的回复', async () => (await cards()).some((one) => one.includes('那就下周一')));
  // 点正文别处就收起。
  await click('.cm-line', '三季度发布计划');
  await until('点别处收起', async () => (await cards()).length === 0);

  await menu('隐藏批注标记');
  await until('标记藏起来', () => ev(`getComputedStyle(${ALL}('[data-mark]')[0]).visibility === 'hidden'`));
  await corners();
  assert.equal(await eye(), '显示批注标记');
  await menu('隐藏批注标记');
  await until('标记回来', () => ev(`getComputedStyle(${ALL}('[data-mark]')[0]).visibility === 'visible'`));

  assert.equal(await openCount(), '1');
  await pressMark(id);
  await click('[data-comment-resolve]');
  await until('已处理', async () => (await threadOf(name, id)).status === 'resolved');
  await until('标记收走', async () => (await cards()).length === 0 && (await markIds()).length === 0);
  assert.equal(await openCount(), '');
  await menu('全部批注');
  await until('列表', async () => (await each('[data-comments-panel]')).length === 1);
  assert.ok((await each('[data-comments-panel]'))[0].includes('已处理 1'));
});
severalSteps({ ALL, check, ev, get frame() { return frame; }, get page() { return page; }, DEVICE, until, sleep, click, pick, write, cards, each, shot, open, go, visit, mode, frames, artifact, markIds, menu, IOS, settled, fold, onDisk, writeFile, at });
wordsSteps({ check, ev, get frame() { return frame; }, get page() { return page; }, DEVICE, until, sleep, click, cards, each, shot, open, mode, frames, agent, viewVersion, IOS, fold, onDisk, writeFile, at });
check('eye', '右上的眼睛：没有批注时没有；发一条就出来；藏掉再从列表点开那一条，标记和眼睛都回来；按它不收气泡、不抢打字的焦点', async () => {
  const name = await open(SAMPLE);
  await corners();
  assert.equal(await eye(), null, '一条批注都没有，不该有眼睛');
  // 正在写第一条：还没有可藏的。
  await pick('周五发内测');
  await say();
  await write('改成下周一行不行？');
  assert.equal(await eye(), null, '在写的那一条不算');
  await click('[data-cds-part=send]');
  const id = await until('多了一条', async () => (await markIds()).find((one) => one !== 'draft'));
  await corners();
  await until('眼睛出来', async () => (await eye()) === '隐藏批注标记');
  await fold();

  const visibility = (of = id) => ev(`(() => { const mark = ${ALL}('[data-mark="${of}"]')[0]; return mark ? getComputedStyle(mark).visibility : null; })()`);
  // 气泡开着时按眼睛：只藏标记，气泡留着。
  await pressMark(id);
  await until('气泡', async () => (await cards()).length === 1);
  await corners();
  await click(EYE);
  await until('藏起来', async () => (await visibility()) === 'hidden');
  assert.equal(await eye(), '显示批注标记');
  assert.equal((await cards()).length, 1, '按眼睛不该收气泡');
  await shot('eye-hidden');
  // 开着的还是这一条，从列表再点它一次：标记和眼睛回来。
  await menu('全部批注');
  await click(`[data-comments-panel] [data-comment-row="${id}"]`);
  await until('标记回来', async () => (await visibility()) === 'visible');
  await corners();
  assert.equal(await eye(), '隐藏批注标记');
  if (await each('[data-comments-panel]').then((all) => all.length)) await closeList();
  await fold();

  // 在气泡里写着回复时按眼睛：字和焦点都不动。
  await pressMark(id);
  await click('[data-comment-card] textarea');
  await write('那就');
  await corners();
  await click(EYE);
  await until('又藏起来', async () => (await visibility()) === 'hidden');
  await write('下周一');
  assert.deepEqual(await each('[data-comment-card] textarea', '(node) => node.value'), ['那就下周一']);
  await ev(`(() => { const box = ${ALL}('[data-comment-card] textarea')[0]; box.select(); })()`);
  await frame.key('Backspace');
  await fold();

  // 藏着时助手回了话：标记不自己冒出来。
  await artifact('reply', { file: name, thread: id, text: '可以，我改成下周一。' });
  await corners();
  await menu('全部批注');
  await until('列表里看到回复', async () => (await each('[data-comments-panel] [data-comment-row]')).some((one) => one.includes('可以，我改成下周一')));
  await closeList();
  assert.equal(await visibility(), 'hidden');
  assert.equal(await eye(), '显示批注标记');

  // 处理掉：没有标记可藏，藏着的眼睛还在；显示出来以后才收走。
  await artifact('resolve', { file: name, thread: id });
  await until('标记收走', async () => (await markIds()).length === 0);
  await corners();
  assert.equal(await eye(), '显示批注标记', '藏着时眼睛得在，不然回不去');
  await click(EYE);
  await until('眼睛收走', async () => (await eye()) === null);

  // 带面板的那种滑杆形标记也算：只有它一个，眼睛照样出、照样藏得住。
  const { thread } = await artifact('propose', { file: name, at: '周三冻结接口', say: '给你一块面板', ...PANEL });
  await corners();
  await until('滑杆形标记出来，眼睛也出来', async () => (await visibility(thread)) === 'visible' && (await eye()) === '隐藏批注标记');
  await click(EYE);
  await until('滑杆形标记藏了', async () => (await visibility(thread)) === 'hidden' && (await eye()) === '显示批注标记');
  await click(EYE);
  await until('滑杆形标记回来', async () => (await visibility(thread)) === 'visible');
});

if (IOS) check('gutter', '手机右边的留白：有、没有各拍一张，给人挑', async () => {
  await open(`# 发布说明\n\n${'这次更新修好了登录页在小屏幕上的错位，还加了把整份文档导出去的按钮。'.repeat(2)}\n\n${'升级之前请先备份，备份大约要十分钟，期间可以照常使用，只是不要关掉电脑。'.repeat(3)}\n\n${'遇到问题请联系值班的同事，说清楚用的是哪一版、点了哪里。'.repeat(3)}\n`);
  await remark('这次更新修好了', '写具体点');
  await remark('备份大约要十分钟', '有数据吗');
  await remark('值班的同事', '怎么联系');
  await shot('gutter-on');
  const kept = await ev(`document.querySelector('.md-page').style.getPropertyValue('--md-gutter-narrow')`);
  await ev(`document.querySelector('.md-page').style.setProperty('--md-gutter-narrow', '16px')`);
  await sleep(200);
  await shot('gutter-off');
  return `现在留 ${kept}`;
});

check('untaken', '正文交不上去时：批注不建、旧版本不恢复，各写一句为什么，字留着；连上了再点一次就成；等的时候换了文件也不丢', async () => {
  const name = await open(DOC);
  const notices = async () => (await each('[aria-label="通知"]')).join(' ');
  const typing = () => each('textarea', '(node) => node.value');
  // 刚打的字还没交上去，就选中它写批注。
  hold('/write', { before: true });
  await caret('第一段');
  await frame.type('（待定）');
  await pick('（待定）');
  await say();
  await write('定了吗');
  await click('[data-cds-part=send]');
  await sleep(2500);
  assert.deepEqual([await threads(name), await typing()], [[], ['定了吗']], '正文还没交上，批注先建了');
  await until('说明为什么', async () => /无法保存批注.*批注先留在这里/s.test(await notices()), 12_000);
  assert.deepEqual([await threads(name), await typing()], [[], ['定了吗']]);
  await shot('untaken');
  net.held.release();
  await saved();
  await click('[data-cds-part=send]');
  await until('建好了', async () => (await threads(name)).length === 1);
  assert.equal(await quoteOf(name, (await threads(name))[0].id), '（待定）');
  await until('气泡是这一条', async () => (await cards()).some((one) => one.includes('定了吗') && !one.includes('先记下')));
  await fold();
  await diskIs(name, DOC.replace('第一段', '第一段（待定）'));

  // 恢复旧版本前也等：等不到不恢复，刚打的字不会过后又盖到旧版上。
  hold('/write', { before: true });
  await caret('（待定）');
  await frame.type('甲');
  await viewVersion(-1);
  const restore = () => reviewing('restore');
  await restore();
  await until('说明为什么', async () => /没能回到这一版.*先不恢复/s.test(await notices()), 14_000);
  assert.equal(await onDisk(name), DOC.replace('第一段', '第一段（待定）'));
  net.held.release();
  await saved();
  await restore();
  await diskIs(name, DOC);
  await shownIs(DOC);
  await until('回到现在', () => ev(`!document.querySelector('.md-old')`));

  // 等的时候换了文件：正文收尾交上了，批注跟着建在原来那份上，新开的那份上不冒提示。
  await writeFile(at('after.md'), '另一份\n');
  hold('/write', { before: true });
  await caret('第二段');
  await frame.type('（再想）');
  await pick('（再想）');
  await say();
  await write('换走了');
  await click('[data-cds-part=send]');
  await sleep(200);
  await go('after.md');
  await until('先存再换', () => ev(`!document.getElementById('ca-leave').hidden && document.querySelector('.ca-leave-text').textContent.startsWith('正在存下刚写的')`));
  assert.ok((await text()).includes('（再想）'), '正文还没存上就换走了');
  assert.equal((await threads(name)).length, 1);
  net.held.release();
  await shownIs('另一份\n');
  await until('建在原来那份上', async () => (await threads(name)).length === 2);
  const { id } = (await threads(name)).find((one) => JSON.stringify(one).includes('换走了')) ?? {};
  await until('换走了也照样发给了助手', async () => (await threadOf(name, id)).agent);
  assert.equal(await quoteOf(name, id), '（再想）');
  await diskIs(name, DOC.replace('第二段', '第二段（再想）'));
  assert.doesNotMatch(await notices(), /无法/);
});

check('remark-follow', '批注跟着字走：人打字、助手改、两边撞了都跟得上；字删光了就脱锚，列表里还在，不挂到别处', async () => {
  const name = await open('# 安排\n\n周三冻结接口。\n\n我们周五发内测。\n\n别的不动。\n');
  const id = await remark('周五发内测', '换个日子？');
  await caret('冻结');
  await frame.type('\n多一行\n');
  await until('标记跟着挪', async () => (await lineOfMark(id)) === '我们周五发内测。');
  await caret('我们周五');
  await frame.type('下午');
  await until('存下新的锚', async () => (await quoteOf(name, id)) === '周五下午发内测');
  await agent(name, '周五下午发内测', '周六一早发内测');
  await until('助手改写了还跟着', async () => (await quoteOf(name, id)).includes('发内测') && (await lineOfMark(id)) === '我们周六一早发内测。');
  // 两边同时改这句：标记还在两份中的一份上。
  await caret('我们周六');
  await frame.key('Backspace');
  await frame.type('日');
  await agent(name, '我们周六一早发内测。', '我们下周二发内测。');
  await until('标出冲突', async () => (await ev(`document.querySelectorAll('.md-version').length`)) === 2);
  await until('冲突之后标记还在', async () => /发内测/.test(await lineOfMark(id)));
  await click('.md-version.mine button', '只留这份');
  await until('选完', async () => (await ev(`document.querySelectorAll('.md-version').length`)) === 0);
  const kept = await until('选完还在那句上', async () => { const line = await lineOfMark(id); return /发内测/.test(line) && line; });
  await saved();
  // 整句删光。
  await agent(name, kept, '');
  await until('标记没了', async () => (await markIds()).length === 0);
  await menu('全部批注');
  const row = await until('列表里还在', async () => (await each('[data-comments-panel] [data-comment-row]')).find((one) => one.includes('换个日子')));
  assert.ok(row.includes('原文已改动'), row);
  // 带这句话的那一行两行：上一行是说的哪一处、这句话写全，下一行是最后说的。
  const [remarked] = await each('[data-comments-panel] [data-comment-row][data-remark]', `(one) => { const [where, text] = one.children; const note = where.lastElementChild; return { note: note.textContent, whole: note.scrollWidth <= note.clientWidth && note.getBoundingClientRect().right <= one.getBoundingClientRect().right, under: text.getBoundingClientRect().top >= where.getBoundingClientRect().bottom - 1 }; }`);
  assert.deepEqual(remarked, { note: ' · 原文已改动', whole: true, under: true });
  await shot('remarked-row');
  await click('[data-comments-panel] [data-comment-row]', '换个日子');
  // 记着原话的那一条：标题照旧是当初那几个字，下面只说改掉了，不再引一遍；列表那一行照旧是「原文已改动」。
  await until('气泡写明原文没了', async () => (await each('[data-comment-said]')).join() === '这几个字已经改掉了');
  assert.deepEqual(await each('[data-comment-card] .cds-talk-where'), ['「周五发内测」']);
  await sleep(200);
  const apart = await ev(`(() => { const card = ${ALL}('[data-comment-card]')[0].getBoundingClientRect(), list = ${ALL}('[data-comments-panel]')[0]?.getBoundingClientRect(); return !list || !list.width || card.right <= list.left + 1 || card.left >= list.right - 1; })()`);
  assert.ok(apart, '气泡和「全部批注」叠在一起');
  await shot('detached');
  return row;
});

check('remark-said', '引着的字被改写后照样标着，气泡里写当初说的是什么；没改过的不写', async () => {
  const name = await open('# 安排\n\n我们周五发内测。\n\n别的不动。\n');
  const id = await remark('周五发内测', '换个日子？');
  const said = () => each('[data-comment-said]');
  await click(`[data-mark="${id}"]`);
  await until('气泡开了', async () => (await cards()).some((one) => one.includes('换个日子')));
  assert.deepEqual(await said(), []);
  await agent(name, '周五发内测', '下周二发内测');
  await until('跟到新字上', async () => (await lineOfMark(id)) === '我们下周二发内测。');
  await until('气泡里写着原话', async () => (await said()).join() === '原来说的是「周五发内测」');
  await until('标题写现在的字', async () => (await each('[data-comment-card] .cds-talk-where')).join() === '「下周二发内测」');
  await until('页边标记的名字也是现在的字', async () => (await ev(`${ALL}('[data-mark="${id}"]')[0].getAttribute('aria-label')`)) === '批注 · 「下周二发内测」');
  await agent(name, '下周二发内测', '下周四发内测');
  await until('开着的气泡标题跟着改', async () => (await each('[data-comment-card] .cds-talk-where')).join() === '「下周四发内测」');
  await menu('全部批注');
  const rows = () => each('[data-comments-panel] .cds-talk-row-where');
  await until('列表那一行也写现在的字', async () => (await rows()).some((one) => one.startsWith('「下周四发内测」')));
  await agent(name, '下周四发内测', '下周五发内测');
  await until('开着的列表跟着改', async () => (await rows()).some((one) => one.startsWith('「下周五发内测」')));
  await shot('said');
  return '气泡标题和列表行跟着字走';
});

check('remark-undo', '把批注说的那句删掉再撤销：标记回来', async () => {
  const name = await open(DOC);
  const id = await remark('第二段', '这句留不留');
  await pick('第二段。');
  await frame.key('Backspace');
  await until('标记没了', async () => (await markIds()).length === 0);
  await saved();
  await undo();
  await until('标记回来', async () => (await lineOfMark(id)) === '第二段。');
  await diskIs(name, DOC);
});

check('remark-scroll', '长文档：从列表里点一条，滚到那里、引着的字没被气泡盖住；收起后回到原处；人滚过就不动', async () => {
  const name = await open(Array.from({ length: 200 }, (_, n) => `第 ${n + 1} 段的正文。\n`).join('\n'), { shown: null });
  const id = await remark('第 3 段的正文', '开头那条');
  const top = () => ev(`document.querySelector('.cm-scroller').scrollTop`);
  // 直接滚到后半截，从列表里点回去。
  await ev(`document.querySelector('.cm-scroller').scrollTop = 6000`);
  await sleep(150);
  const from = await top();
  // 焦点在列表里时 Esc 先关列表，所以这里点气泡自己的叉。
  const shut = async () => {
    await click('[data-comment-card] [data-cds-part=close]');
    await until('气泡收起', async () => (await cards()).length === 0);
  };
  const jump = async () => {
    await menu('全部批注');
    await click('[data-comments-panel] [data-comment-row]', '开头那条');
    await until('标出了那条', async () => (await lit()) === '第 3 段的正文');
    // 字先标出来，隔几帧才滚过去：等它露在眼前、停稳了再量。
    const look = () => ev(`[document.querySelector('.md-quoted'), ${ALL}('[data-comment-card]')[0]].map((node) => node?.getBoundingClientRect()).map((box) => box && { top: box.top, bottom: box.bottom, left: box.left, right: box.right })`);
    await until('滚到了那条', async () => { const [quote, card] = await look(); return card && quote?.top >= 40 && quote.bottom <= DEVICE.height; });
    const [quote, card] = await rested(look);
    assert.ok(quote.bottom <= card.top || quote.top >= card.bottom || quote.right <= card.left || quote.left >= card.right, `气泡盖住了引着的字：${JSON.stringify([quote, card])}`);
  };
  await jump();
  await shut();
  await until('回到原处', async () => Math.abs((await top()) - from) < 40);
  await until('列表收着', async () => { if ((await each('[data-comments-panel]')).length > 0) await closeList(); return (await each('[data-comments-panel]')).length === 0; });
  await jump();
  const there = await ev(`document.querySelector('.cm-scroller').scrollTop += 300`);
  await frames(8);
  assert.ok(Math.abs((await top()) - there) < 40, `人滚过了还被拉走：滚到 ${there}，停在 ${await top()}`);
  // 引着的字滚出去了，卡跟着藏起来（滚回来还在）：按 Esc 收掉。
  await frame.key('Escape');
  await until('气泡收起', async () => (await cards()).length === 0);
  await frames(8);
  assert.ok(Math.abs((await top()) - there) < 40, `人滚过了，收起时还被拉走：滚到 ${there}，停在 ${await top()}`);
  assert.equal((await markIds()).filter((one) => one === id).length, 1);
  return name;
});

check('remark-early', '从列表里点一条，刚滚到那里、下一帧还没到人就滚走：不被拉回去，收起也不跳回打开前的地方', async () => {
  await open(Array.from({ length: 200 }, (_, n) => `第 ${n + 1} 段的正文。\n`).join('\n'), { shown: null });
  await remark('第 3 段的正文', '开头那条');
  const top = () => ev(`document.querySelector('.cm-scroller').scrollTop`);
  await ev(`document.querySelector('.cm-scroller').scrollTop = 6000`);
  await frames(8);
  await menu('全部批注');
  // 滚动的事件比同一帧里排着的活先到：在它里面滚，正好赶在「再量一次」前面，和机器快慢无关。
  await ev(`(() => {
    const box = document.querySelector('.cm-scroller');
    window.__early = null;
    const away = () => {
      const quote = document.querySelector('.md-quoted')?.getBoundingClientRect();
      if (!quote || quote.top < 0 || quote.bottom > innerHeight) return;
      box.removeEventListener('scroll', away);
      window.__early = box.scrollTop += 300;
    };
    box.addEventListener('scroll', away);
  })()`);
  await click('[data-comments-panel] [data-comment-row]', '开头那条');
  const there = await until('一到就滚走了', () => ev('window.__early'));
  await frames(8);
  assert.ok(Math.abs((await top()) - there) < 40, `滚走了又被拉回来：滚到 ${there}，停在 ${await top()}`);
  await frame.key('Escape');
  await until('气泡收起', async () => (await cards()).length === 0);
  await frames(8);
  assert.ok(Math.abs((await top()) - there) < 40, `收起时跳回了打开前的地方：滚到 ${there}，停在 ${await top()}`);
});

check('remark-agent', '交给助手：TA 改了、回了，气泡里能「回到这条之前」，打开那一版', async () => {
  const name = await open(SAMPLE);
  await pick('周五发内测');
  await say();
  await write('改成下周一');
  await click('[data-cds-part=send]'); // 箭头就是发给助手
  const id = await until('多了一条', async () => (await markIds()).find((one) => one !== 'draft'));
  const item = await until('交给了会话', async () => (await threadOf(name, id)).agent && `${id}#1`);
  await agent(name, '周五发内测', '下周一发内测', item);
  await artifact('reply', { file: name, thread: item, text: '改好了。', result: 'done' });
  await until('气泡里有回复', async () => (await cards()).some((one) => one.includes('改好了')));
  await shownIs(SAMPLE.replace('周五发内测', '下周一发内测'));
  await click('[data-comment-item]', '回到这条之前');
  await until('打开那一版', async () => (await oldText())?.includes('周五发内测'));
  assert.deepEqual([await cards(), await ev(`document.querySelector('.ca-chrome .cc-bar').dataset.mode`)], [[], 'review'], '气泡没收，或底边没换');
  // 全部批注还打得开；点其中一条，说的是现在的字，回到现在的。
  await menu('全部批注');
  await click('[data-comments-panel] [data-comment-row]', '改好了');
  await until('回到现在', () => ev(`!document.querySelector('.md-old')`));
  await until('气泡开了', async () => (await cards()).some((one) => one.includes('改好了')));
  await closeList().catch(() => {});
  await fold();
});

check('remark-whole', '对整份文档说的：从标题菜单进，列表里开，没有标记；点一条在内容旁边打开', async () => {
  const name = await open(DOC);
  await menu('全部批注');
  await until('列表是空的', async () => (await each('[data-comments-panel]'))[0]?.includes('暂无批注'));
  assert.deepEqual(await english(), []);
  await shot('list-empty');
  // 整份的框常开在列表最上面。
  await click('[data-comments-composer] textarea');
  await write('整份太长了');
  await click('[data-cds-part=keep]');
  const [one] = await until('存下', async () => { const all = await threads(name); return all.length === 1 && all; });
  assert.deepEqual((await threadOf(name, one.id)).places.map(({ at }) => at.replace(/@\d+$/, '')), [name]);
  await shot('whole');
  await until('列表里写明整份', async () => (await each('[data-comments-panel] [data-comment-row]'))[0]?.includes('整份文档'));
  assert.deepEqual(await markIds(), []);
  await sleep(200);
  await shot('list');
  assert.ok(!(await ev('document.body.innerText')).includes('白板') && !(await each('[data-comments-panel]'))[0].includes('白板'));
  // 矮的地方（手机上半屏、键盘上来）：整块框聚着焦时列表也得露出这一行，点得到。
  const tall = (height) => page.call('Emulation.setDeviceMetricsOverride', { width: DEVICE.width, height, deviceScaleFactor: 0, mobile: false });
  if (IOS) {
    await tall(380);
    await click('[data-comments-composer] textarea');
    await sleep(300);
  }
  await click('[data-comments-panel] [data-comment-row]', '整份太长了');
  if (IOS) await tall(DEVICE.height);
  // 宽屏上列表留着、那条在内容旁边打开；窄屏（不到 640）上列表自己先收掉。
  const wide = DEVICE.width >= 640;
  await until('那条打开', async () => (await each('[data-comments-panel]')).length === (wide ? 1 : 0) && (await cards()).some((one) => one.includes('整份太长了')));
  if (wide) await closeList();
  await until('列表关了', async () => (await each('[data-comments-panel]')).length === 0);
});

check('remark-maybe', '别的程序改了批注说的那几个字，指到哪是比出来的：标记画成空心的，气泡和列表里写明可能是；整份改回去就是准的', async () => {
  const [mine, near] = ['每周五交一次周报', '每周一交一次周报'];
  const MAYBE = '内容改过，可能是这一处';
  const whole = `# 安排\n\n- ${mine}\n- 月底对账\n`;
  const name = await open(whole);
  const id = await remark(mine, '周报只留一次');
  assert.equal(await quoteOf(name, id), mine);
  /** 标记看得见的样子：圈、底、里面的头像。 */
  const drawn = () => ev(`(() => { const node = ${ALL}('[data-mark="${id}"]')[0]; if (!node) return null; const parts = [node, ...node.children].map((one) => getComputedStyle(one));
    return { ring: parts.some((one) => /rgb\\(124, 124, 131\\) 0px 0px 0px 2px inset/.test(one.boxShadow)), ground: parts[0].backgroundColor, face: parts.at(-1).visibility }; })()`);
  const solid = await drawn();
  assert.deepEqual([solid.ring, solid.face], [false, 'visible'], '说得准的是实心的');
  await writeFile(at(name), whole.replace(mine, near));
  await until('账上换成新的字', async () => (await quoteOf(name, id)) === near);
  await until('当场画成空心的', async () => (await drawn())?.ring === true);
  await visit(name);
  await until('重新打开还标着', async () => (await markIds()).includes(id));
  assert.deepEqual(await drawn(), { ring: true, ground: 'rgba(255, 255, 255, 0.55)', face: 'hidden' });
  const notes = () => each('[data-comment-card] [data-comment-note]');
  const title = () => each('[data-comment-card] .cds-talk-where');
  await pressMark(id);
  await until('气泡里写着', async () => (await notes()).join() === MAYBE);
  assert.deepEqual([await title(), await each('[data-comment-said]')], [[`「${near}」`], [`原来说的是「${mine}」`]]);
  // 每一句都写得下，不出框、不叠在一起。
  const lines = await each('[data-comment-card] :is(.cds-talk-head, [data-comment-said], [data-comment-note])', '(node) => { const { top, bottom } = node.getBoundingClientRect(); return { top, bottom, whole: node.scrollWidth <= node.clientWidth }; }');
  assert.ok(lines.length === 3 && lines.every((one, n) => one.whole && (n === 0 || one.top >= lines[n - 1].bottom - 1)), JSON.stringify(lines));
  await sleep(300);
  await shot('maybe');
  await fold();
  await menu('全部批注');
  const row = () => each('[data-comments-panel] .cds-talk-row-where');
  await until('列表那一行也写着', async () => (await row()).join() === `「${near}」 · ${MAYBE}`);
  await sleep(300);
  await shot('maybe-row');
  // 别处改了，还是说不准。
  await agent(name, '月底对账', '月底把账对一遍');
  await sleep(1200);
  assert.deepEqual(await row(), [`「${near}」 · ${MAYBE}`]);
  await writeFile(at(name), whole);
  await until('整份改回去，那一句没了', async () => (await row()).join() === `「${mine}」`);
  await until('标记又是实心的', async () => JSON.stringify(await drawn()) === JSON.stringify(solid));
  assert.equal(await quoteOf(name, id), mine);
});

check('remark-preview', '预览里也有标记、能点开；选中的字能对回源码就对准，对不上退到那一段', async () => {
  const name = await open(SAMPLE);
  const id = await remark('**导出**和*搜索*', '先做导出');
  await mode('预览');
  await until('预览里有标记', async () => (await markIds()).includes(id));
  await pressMark(id);
  await until('气泡', async () => (await cards()).length === 1);
  const marked = () => ev(`(() => { const range = [...(CSS.highlights.get('md-quoted') ?? [])][0]; return range ? document.createRange() && (() => { const live = document.createRange(); live.setStart(range.startContainer, range.startOffset); live.setEnd(range.endContainer, range.endOffset); return live.toString(); })() : null; })()`);
  assert.equal(await marked(), '导出和搜索');
  await sleep(200);
  assert.deepEqual(await english(), []);
  await shot('preview-mark');
  await fold();
  assert.equal(await marked(), null);
  const seen = [];
  // 选的字 → 存下的引文。
  for (const [picked, wanted] of [['周五发内测', '周五发内测'], ['件事：导出和', '件事：**导出**和'], ['可以内测', '可以内测'], ['见讨论', '见[讨论'], ['format = pick', 'format = pick'], ['文案过一遍', '文案过一遍']]) {
    const made = await remark(picked, `说 ${picked}`, '.md-body');
    const quote = await quoteOf(name, made);
    seen.push(quote);
    assert.equal(quote, wanted);
  }
  await agent(name, '# 三季度发布计划', '# 四季度发布计划');
  await until('重画', () => ev(`document.querySelector('.md-body h1').textContent === '四季度发布计划'`));
  assert.equal((await markIds()).length, 7);
  await diskIs(name, SAMPLE.replace('三季度', '四季度'));
  await mode('编辑');
  await until('编辑里也在', async () => (await lineOfMark(id))?.includes('导出'));
  return seen.join('｜');
});

check('versions', '旧版本：名字里点一版，正文就换成它，能选不能改；和现在比；回到这一版，还能再回来；Esc 回到现在的', async () => {
  const name = await open(SAMPLE);
  const next = SAMPLE.replace('周五发内测', '周六发内测').replace('- [x] 文案过一遍\n', '').replace('PDF 看反馈再说。', 'PDF 看反馈再说。\n\n图片以后再说。');
  await agent(name, '周五发内测', '周六发内测');
  await agent(name, '- [x] 文案过一遍\n', '');
  await agent(name, 'PDF 看反馈再说。', 'PDF 看反馈再说。\n\n图片以后再说。');
  await shownIs(next);
  const rows = await versionRows();
  assert.ok(rows.length >= 2 && rows[0].includes('助手'), `版本列得不对：${rows}`);
  // 「改了什么」出自模块给这一版算的摘要，经宿主的 summary 带过来。
  assert.match(rows[0], /(加了|改了|删了) \d+ 行|改了「/, `最新一版没写改了什么：${rows[0]}`);
  const compared = [];
  for (const how of ['编辑', '预览']) {
    await mode(how);
    await viewVersion(-1);
    await until('那一版的字', async () => (await oldText())?.includes('周五发内测'));
    // 底边那一条不用滑就看得到「回到这一版」「看现在的」：最窄的宽度上查。
    const size = (width) => page.call('Emulation.setDeviceMetricsOverride', { width, height: DEVICE.height, deviceScaleFactor: 0, mobile: false });
    if (!IOS) await size(320);
    await sleep(300);
    const fit = await ev(`(() => { const bar = document.querySelector('.ca-chrome .cc-bar[data-mode="review"]'), box = bar.getBoundingClientRect();
      return { over: bar.scrollWidth - bar.clientWidth, out: [...bar.querySelectorAll('[data-id]')].filter((n) => n.getClientRects().length).filter((n) => { const r = n.getBoundingClientRect(); return r.left < box.left - 0.5 || r.right > box.right + 0.5 || r.left < 0 || r.right > innerWidth; }).map((n) => n.dataset.id) }; })()`);
    await shot(`versions-bar-${how === '编辑' ? 'edit' : 'preview'}`);
    assert.ok(fit.over <= 0 && fit.out.length === 0, `旧版本那一条要滑才看得全：${JSON.stringify(fit)}`);
    if (!IOS) await size(DEVICE.width);
    assert.equal(await ev(`document.querySelectorAll('.md-old .md-new, .md-old .md-gone, .md-old .md-cut').length`), 0, '没点「和现在比」就标上了');
    if (IOS) assert.deepEqual(await tooSmall('.ca-chrome .cc-bar button'), []);
    await click(`${OLD_TEXT} ${how === '编辑' ? '.cm-line' : 'h1'}`);
    await frame.type('打不进去');
    await sleep(200);
    assert.equal(await onDisk(name), next);
    await reviewing('compare');
    await until('标出来了', () => ev(`document.querySelectorAll('.md-old .md-new').length > 0`));
    compared.push(await ev(`[...document.querySelectorAll('.md-old :is(.md-new, .md-gone)')].map((one) => (one.classList.contains('md-gone') ? '＋' : '') + one.textContent)`));
    await sleep(200);
    assert.deepEqual(await english(), []);
    await shot(`compare-${how === '编辑' ? 'edit' : 'preview'}`);
    await reviewing('compare');
    await until('不标了', () => ev(`document.querySelectorAll('.md-old .md-new').length === 0`));
    // 先取消选中的那一段，再按才回去。
    await frame.key('Escape');
    if (await ev(`Boolean(document.querySelector('.md-old'))`)) await frame.key('Escape');
    await until('Esc 回到现在的', () => ev(`!document.querySelector('.md-old')`));
  }
  assert.deepEqual(compared[0], ['五', '- [x] 文案过一遍', '＋现在多了：图片以后再说。（1 行）']);
  assert.ok(compared[1].length === 3 && compared[1][0] === '五' && compared[1][1].includes('文案过一遍') && compared[1][2] === '＋现在多了：图片以后再说。（1 行）', JSON.stringify(compared[1]));
  await mode('编辑');
  await viewVersion(-1);
  await reviewing('restore');
  await diskIs(name, SAMPLE);
  await until('回到现在', () => ev(`!document.querySelector('.md-old')`));
  await shownIs(SAMPLE);
  // 回到那一版是新的一次改动：再翻回去。
  await until('多了一版', async () => (await versionRows())[0].includes('回到'));
  await viewVersion(1);
  await until('是助手改完的那一版', async () => (await oldText())?.includes('周六发内测'));
  await reviewing('restore');
  await diskIs(name, next);
  await caret('周六');
  await frame.type('x');
  await diskIs(name, next.replace('周六', '周六x'));
  return `${rows.length} 条；${compared[0].join('，')}`;
});

check('restore-wait', '「回到这一版」点下去总有下文：按着时来了改动、还没读完就点、写之前别处又改、断了事件流、回答很慢', async () => {
  const name = await open(SAMPLE);
  const first = SAMPLE.replace('周五发内测', '周六发内测');
  await agent(name, '周五发内测', '周六发内测');
  const BUTTON = '.ca-chrome .cc-bar[data-mode="review"] [data-id="restore"]';
  const button = () => ev(`(() => { const node = document.querySelector('${BUTTON}'); if (!node) return null; const r = node.getBoundingClientRect(), bar = node.closest('.cc-bar'); return { text: node.textContent, disabled: node.disabled, x: r.x + r.width / 2, y: r.y + r.height / 2, left: r.left, right: r.right, over: bar.scrollWidth - bar.clientWidth }; })()`);
  /** 这句话在通知里，而且真的露着（没被旧版本那一层、底边盖住）。 */
  const said = (words) => until(`看得见「${words}」`, () => ev(`[...document.querySelectorAll('[aria-label="通知"] *')].some((node) => { if (!node.textContent.includes(${JSON.stringify(words)})) return false; const r = node.getBoundingClientRect(); return r.width > 0 && node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })`));
  const asked = () => net.paths.filter((path) => path.endsWith('/history/restore')).length;
  const press = (type, { x, y }) => IOS
    ? frame.call('Input.dispatchTouchEvent', { type: type === 'down' ? 'touchStart' : 'touchEnd', touchPoints: type === 'down' ? [{ x, y }] : [] })
    : frame.call('Input.dispatchMouseEvent', { type: type === 'down' ? 'mousePressed' : 'mouseReleased', x, y, button: 'left', clickCount: 1 });

  // 按下和松开之间来了新的一版、列表重读了一遍：这一下照样算数。
  await viewVersion(-1);
  await until('那一版的字', async () => (await oldText())?.includes('周五发内测'));
  const spot = await button();
  const lists = () => net.paths.filter((path) => /\/history$/.test(path)).length;
  await press('down', spot);
  const before = lists();
  await agent(name, 'PDF 看反馈再说。', 'PDF 看反馈再说。\n\n图片以后再说。');
  await until('列表重读了', () => lists() > before);
  await sleep(500);
  const under = await button();
  assert.ok(under.left < spot.x && spot.x < under.right, `按着时按钮挪走了：${JSON.stringify([spot, under])}`);
  await press('up', spot);
  await diskIs(name, SAMPLE);
  await until('回到现在', () => ev(`!document.querySelector('.md-old')`));

  // 那一版还没读到就点：说还在读。
  await corners();
  await click('.ca-chrome .cc-tl [data-opens="name"]');
  const rows = '.ca-chrome [data-layer="name"] .cc-versions button';
  await until('版本列出来', () => ev(`document.querySelectorAll('${rows}').length >= 3`));
  // 倒数第二版还没读过（读过的有缓存，拦不住）。
  const unread = await ev(`[...document.querySelectorAll('${rows}')].at(-2).dataset.id`);
  hold(`/history/${unread}`, { before: true });
  await click(`${rows}[data-id="${unread}"]`);
  await until('底边换了', () => button());
  await reviewing('restore');
  await said('这一版还在读');
  assert.equal(await onDisk(name), SAMPLE);
  net.held.release();
  await until('读到了', async () => (await oldText())?.includes('周六发内测'));
  await reviewing('leave');
  await viewVersion(-1);

  // 写的那一刻别处刚改过（模块回「版本变了」）：不写，说明白，留在这一版。
  await agent(name, '周五发内测', '周四发内测');
  await sleep(600);
  hold('/history/restore', { before: true });
  let sent = asked();
  await reviewing('restore');
  await until('问到模块了', () => asked() > sent);
  await agent(name, '周四发内测', '周三发内测');
  net.held.release();
  await said('刚才又有新的改动');
  await diskIs(name, SAMPLE.replace('周五发内测', '周三发内测'));
  assert.equal((await button())?.text, '回到这一版');

  // 事件流断开着：照样写得进去，或者说出为什么。
  net.unheard = /\/events$/;
  for (const stream of net.streams) stream.destroy();
  await sleep(600);
  await reviewing('restore');
  await diskIs(name, SAMPLE);
  net.unheard = null;
  await until('回到现在', () => ev(`!document.querySelector('.md-old')`));
  await sleep(1500);

  // 回答很慢：按钮一直说在恢复、点不动，不会像没点着；写完才回到现在。
  await agent(name, '周五发内测', '周六发内测');
  await viewVersion(-1);
  await until('那一版的字', async () => (await oldText())?.includes('周五发内测'));
  hold('/history/restore', { before: true });
  sent = asked();
  await reviewing('restore');
  await until('按钮说在恢复', async () => (await button())?.text === '正在恢复…', 2000);
  const busy = await button();
  assert.equal(busy.disabled, true);
  if (!IOS) await page.call('Emulation.setDeviceMetricsOverride', { width: 320, height: DEVICE.height, deviceScaleFactor: 0, mobile: false });
  await sleep(300);
  assert.ok((await button()).over <= 0, '最窄时正在恢复的那一条要滑才看得全');
  await shot('restore-wait');
  if (!IOS) await page.call('Emulation.setDeviceMetricsOverride', { width: DEVICE.width, height: DEVICE.height, deviceScaleFactor: 0, mobile: false });
  await sleep(300);
  const again = await button();
  await frame.click(again.x, again.y);
  await sleep(300);
  assert.equal(asked(), sent + 1, '点了两下问了两次');
  assert.equal(await onDisk(name), first);
  net.held.release();
  await diskIs(name, SAMPLE);
  await said('已回到');
  await until('回到现在', () => ev(`!document.querySelector('.md-old')`));
});

check('version-bar', '看旧版本那一条：隔天、跨年的时间叠两行，两颗按钮不用滑就露全', async () => {
  const name = await open(SAMPLE);
  await agent(name, 'PDF 看反馈再说。', 'PDF 看反馈再说。\n\n图片以后再说。');
  await until('画出助手改的', async () => (await text()).includes('图片以后再说'));
  const size = (width) => page.call('Emulation.setDeviceMetricsOverride', { width, height: DEVICE.height, deviceScaleFactor: 0, mobile: false });
  const bad = [];
  try {
    for (const width of IOS ? [DEVICE.width] : [320, 1200]) {
      if (!IOS) await size(width);
      for (const [what, days] of [['today', 0], ['yesterday', 1], ['last-year', 400]]) {
        await ev(laterToday(days));
        await viewVersion(-1);
        await sleep(200);
        const seen = await ev(reviewBar(IOS));
        if (reviewBarWrong(seen, days) || (width === 1200 && seen.lines !== 1)) bad.push(`${width} ${what} ${JSON.stringify(seen)}`);
        await shot(`old-bar-${width}-${what}`);
        await reviewing('leave');
        await until('回到现在', () => ev(`!document.querySelector('.md-old')`));
      }
    }
  } finally {
    await ev(laterToday(0));
    if (!IOS) await page.call('Emulation.setDeviceMetricsOverride', { width: DEVICE.width, height: DEVICE.height, deviceScaleFactor: 0, mobile: false });
  }
  assert.deepEqual(bad, []);
});

check('version-part', '恢复这一段：点一段或选几个字，只有那几段写回现在的，撤销一次退掉；一样的不给点，认不准的不写、说一句', async () => {
  const old = '# 安排\n\n周五发内测，先给十个人。\n\n文案由小组过一遍。\n\n- 截图\n- 官网\n\n尾巴。\n';
  const name = await open(old);
  const next = old.replace('周五发内测，先给十个人。', '周六发内测，先给二十个人。').replace('- 截图\n', '').replace('尾巴。', '尾巴，新加的。');
  await agent(name, '周五发内测，先给十个人。', '周六发内测，先给二十个人。');
  await agent(name, '- 截图\n', '');
  await agent(name, '尾巴。', '尾巴，新加的。');
  await shownIs(next);
  const part = `${POP} [data-id="restore-part"]`;
  const off = () => ev(`document.querySelector('${part}')?.disabled ?? null`);
  await mode('预览');
  await viewVersion(-1);
  // 和现在一样的那段：点得中，按钮灰着。
  await click('.md-old p', '文案由小组过一遍');
  await until('灰着', async () => (await off()) === true);
  await click('.md-old p', '周五发内测');
  await until('能恢复', async () => (await off()) === false);
  if (IOS) {
    assert.deepEqual(await tooSmall(part), []);
    assert.equal(await ev('window.__codaArtifacts.chrome.state.get().away'), false, '点一段把四角藏起来了');
  }
  await sleep(150);
  await shot('part');
  await click(part);
  const first = next.replace('周六发内测，先给二十个人。', '周五发内测，先给十个人。');
  await diskIs(name, first);
  await until('恢复完就灰了', async () => (await off()) === true);
  // 再点一次那一段是取消。
  await click('.md-old p', '周五发内测');
  await until('取消了', async () => (await off()) === null);
  // 没有了的一项，选几个字也算整段：放回原来的前后之间。
  await pick('截图', '.md-old .md-body');
  await until('能恢复', async () => (await off()) === false);
  await click(part);
  await diskIs(name, first.replace('- 官网', '- 截图\n- 官网'));
  // 手机上字还选着，底下就一直是说这几个字的那一条；放下了，看旧版本的那条回来。
  if (IOS) await ev('getSelection().removeAllRanges()');
  await reviewing('leave');
  await until('回到现在', () => ev(`!document.querySelector('.md-old')`));
  await mode('编辑');
  await shownIs(first.replace('- 官网', '- 截图\n- 官网'));
  await click('.ca-chrome .cc-bar [data-id="undo"]');
  await shownIs(first);
  await click('.ca-chrome .cc-bar [data-id="undo"]');
  await shownIs(next);
  await diskIs(name, next);
  // 看着的时候那一带被整个重写：点下去才认，认不准就不写。
  await viewVersion(-1);
  await click('.md-old .cm-line', '周五发内测');
  await until('能恢复', async () => (await off()) === false);
  const rewritten = '# 换了\n\n全都\n\n不是\n\n原来\n\n的字\n\n了\n';
  await writeFile(at(name), rewritten);
  await until('外部的改动到了', () => ev(`document.querySelector('.md-source .cm-content').textContent.includes('不是')`));
  await sleep(500);
  await click(part);
  await until('说一句', async () => (await each('[aria-label="通知"]')).join(' ').includes('这一段附近已经改过，没有写'));
  assert.equal(await onDisk(name), rewritten);
  await reviewing('leave');
});

check('version-choice', '同位置新段落要确认，Esc 不写，两段都留或替换由人选', async () => {
  const old = '# 安排\n\n周五开会讨论计划\n\n结束\n';
  const name = await open(old);
  const next = old.replace('周五开会讨论计划', '采购已付款');
  await agent(name, '周五开会讨论计划', '采购已付款');
  await shownIs(next);
  await mode('预览');
  await viewVersion(-1);
  const openChoice = async () => {
    await click('.md-old p', '周五开会');
    await click(`${POP} [data-id="restore-part"]`);
    await until('两个确认按钮', async () => (await each(`${POP} :is([data-id="restore-replace"], [data-id="restore-keep"])`)).length === 2);
    assert.ok((await each(`${POP} [data-id="restore-now"]`))[0].includes('采购已付款'));
  };
  await openChoice();
  await frame.key('Escape');
  await until('退出确认', async () => (await each(`${POP} [data-id="restore-keep"]`)).length === 0);
  await diskIs(name, next);
  await click(`${POP} [data-id="restore-part"]`);
  await click(`${POP} [data-id="restore-keep"]`);
  await diskIs(name, old.replace('讨论计划', '讨论计划\n\n采购已付款'));
  await reviewing('leave');
  await mode('编辑');
  await undo();
  await diskIs(name, next);
  await mode('预览');
  await viewVersion(-1);
  await openChoice();
  await click(`${POP} [data-id="restore-replace"]`);
  await diskIs(name, old);
});

check('version-missing', '看着旧版本时文件没了：摊开的确认收起来，「恢复这一段」灰着、写明原因；放回来就能恢复', async () => {
  const old = '# 安排\n\n周五开会讨论计划\n\n结束\n';
  const name = await open(old);
  const next = old.replace('周五开会讨论计划', '采购已付款');
  await agent(name, '周五开会讨论计划', '采购已付款');
  await shownIs(next);
  await mode('预览');
  await viewVersion(-1);
  const part = `${POP} [data-id="restore-part"]`;
  const choices = async () => (await each(`${POP} :is([data-id="restore-replace"], [data-id="restore-keep"])`)).length;
  const button = () => ev(`(() => { const one = document.querySelector('${part}'); return one && [one.disabled, one.title]; })()`);
  await click('.md-old p', '周五开会');
  await click(part);
  await until('两个确认按钮', async () => (await choices()) === 2);
  await rm(at(name));
  await until('确认收起来，按钮灰着', async () => (await choices()) === 0 && (await button())?.[0] === true);
  assert.deepEqual(await button(), [true, '文件不在了，放回来才能恢复']);
  await shot('version-missing');
  await writeFile(at(name), next);
  await until('又能恢复', async () => (await button())?.[0] === false);
  await click(part);
  await until('两个确认按钮', async () => (await choices()) === 2);
  await click(`${POP} [data-id="restore-replace"]`);
  await diskIs(name, old);
  await reviewing('leave');
});

check('version-place', '看旧版本：滚到哪认内容，翻几版、看完回来都停在同一段；看着时别处改了画面不动，回来是最新的；没存的先存下', async () => {
  const long = Array.from({ length: 80 }, (_, n) => `第 ${n + 1} 段，讲第 ${n + 1} 件事，${'写得长一点。'.repeat(n % 4 + 1)}`);
  const name = await open(`${long.join('\n\n')}\n`, { shown: null });
  // 前面加了很多段，又删了几段：同一段的高度差得远。
  await agent(name, long[2], `${long[2]}\n\n${Array.from({ length: 30 }, (_, n) => `新加的 ${n + 1}。`).join('\n\n')}`);
  await agent(name, `${long[40]}\n\n`, '');
  const seen = [];
  /** 眼前画着的那一份里，第 `n` 段离顶多高。 */
  const height = (n) => ev(`(() => {
    const root = document.querySelector('.md-old') ?? document.querySelector('.md-page');
    const scroller = [...root.querySelectorAll('.cm-scroller, .md-preview')].find((one) => one.getClientRects().length > 0);
    const node = [...scroller.querySelectorAll('.cm-line, .md-body > p')].find((one) => one.textContent.startsWith('第 ${n} 段'));
    return node ? Math.round(node.getBoundingClientRect().top - scroller.getBoundingClientRect().top) : null;
  })()`);
  const steady = (n) => rested(() => height(n));
  for (const how of ['编辑', '预览']) {
    await mode(how);
    await ev(`(() => { const box = [...document.querySelectorAll('.cm-scroller, .md-preview')].find((one) => one.getClientRects().length > 0); box.scrollTop = box.scrollHeight * 0.6; })()`);
    await sleep(200);
    const n = Number(await until('滚到的地方画出来了', () => ev(`[...document.querySelectorAll('.md-source:not([hidden]) .cm-line, .md-preview:not([hidden]) .md-body > p')].find((one) => /^第/.test(one.textContent) && one.getBoundingClientRect().top > 80)?.textContent.match(/\\d+/)[0]`)));
    const from = await steady(n);
    await viewVersion(-1);
    const there = await steady(n);
    await reviewing('next').catch(() => {});
    const back = (await ev(`Boolean(document.querySelector('.md-old'))`)) ? await steady(n) : null;
    if (back !== null) await reviewing('leave');
    await until('回到现在', () => ev(`!document.querySelector('.md-old')`));
    const home = await steady(n);
    seen.push(`${how}第 ${n} 段 ${from}→${there}→${back ?? '现在'}→${home}`);
    assert.ok([there, home, ...(back === null ? [] : [back])].every((one) => Math.abs(one - from) <= 2), seen.at(-1));
  }
  // 没存的先存下。
  await mode('编辑');
  await ev(`document.querySelector('.cm-scroller').scrollTop = 0`);
  await until('滚到了头', async () => (await text()).includes('第 1 段'));
  await caret('第 1 段');
  await frame.type('（刚打的）');
  await viewVersion(-1);
  await until('存下了', async () => (await onDisk(name)).includes('第 1 段（刚打的）'), 2000);
  const shown = await oldText();
  assert.ok(!shown.includes('刚打的'));
  await agent(name, long[1], '第 2 段，助手这时候改的。');
  await until('助手的写进文件了', async () => (await onDisk(name)).includes('助手这时候改的'));
  await writeFile(at(name), (await onDisk(name)).replace(long[2], '第 3 段，别的程序改的。'));
  await until('底下的那份收到了', () => ev(`document.querySelector('.md-source .cm-content').textContent.includes('别的程序改的')`));
  await sleep(500);
  assert.equal(await oldText(), shown, '看着旧版本，画面动了');
  await reviewing('compare');
  await until('标的是最新的差别', () => ev(`document.querySelectorAll('.md-old .md-new').length >= 2`));
  await reviewing('leave');
  await until('回到现在', () => ev(`!document.querySelector('.md-old')`));
  const now = await text();
  assert.ok(['刚打的', '助手这时候改的', '别的程序改的'].every((one) => now.includes(one)), now.slice(0, 200));
  return seen.join('；');
});

check('tools', '动手的地方：编辑时标题、粗体、列表、链接改得动，按了不丢焦点，撤销一次退一样；选中了字贴着一条；预览里能复制、说一句', async () => {
  const name = await open('发布计划\n\n第一段的字\n\n第二段的字\n');
  const BAR = '.ca-chrome .cc-bar';
  const onBar = (id) => click(`${BAR} [data-id="${id}"]`);
  const lit = (id, where = BAR) => ev(`document.querySelector('${where} [data-id="${id}"]')?.classList.contains('cc-on') ?? null`);
  const focused = () => ev(`document.activeElement?.classList.contains('cm-content')`);
  await caret('发布');
  await onBar('heading');
  await click('.ca-chrome [data-layer] [data-id="level"] [data-value="1"]');
  await shownIs('# 发布计划\n\n第一段的字\n\n第二段的字\n');
  assert.ok(await focused(), '点了标题，正文丢了焦点');
  await until('亮着', async () => await lit('heading'));
  await frame.key('Escape');
  await caret('第一段');
  await until('光标换了一行就不亮了', async () => !(await lit('heading')));
  const inBar = async (id) => {
    const there = await ev(`(() => { const one = document.querySelector('${BAR} [data-id="${id}"]'); return Boolean(one && !one.hidden && one.getClientRects().length); })()`);
    if (there) return onBar(id);
    // 窄的时候收在标题那一层里。
    await onBar('heading');
    await click(`.ca-chrome [data-layer] [data-id="${id}"]`);
    await frame.key('Escape');
  };
  await inBar('list');
  await shownIs('# 发布计划\n\n- 第一段的字\n\n第二段的字\n');
  await frame.type('X');
  await shownIs('# 发布计划\n\n- 第一段X的字\n\n第二段的字\n');
  await onBar('undo');
  await onBar('undo');
  await shownIs('# 发布计划\n\n第一段的字\n\n第二段的字\n');
  assert.ok(await focused(), '点了撤销，正文丢了焦点');

  await pick('第二段');
  await until('选中了，有「说一句」', () => ev(`Boolean(document.querySelector('${POP} [data-id="say"]'))`));
  const over = await ev(`[...document.querySelectorAll('${POP} button')].map((one) => one.dataset.id)`);
  // 手机上在键盘上那一排的最前面，后面是原来的几颗。
  assert.deepEqual(IOS ? [over.slice(0, 2), over.at(-1)] : over, IOS ? [['say', 'again'], 'done'] : ['bold', 'link', 'say', 'again']);
  await sleep(150);
  await shot('selected');
  if (!IOS) {
    await click(`${POP} [data-id="bold"]`);
    await shownIs('# 发布计划\n\n第一段的字\n\n**第二段**的字\n');
    assert.ok(await focused(), '点了粗体，正文丢了焦点');
    await until('还选着，粗体亮着', () => lit('bold', POP));
    await click(`${POP} [data-id="bold"]`);
    await shownIs('# 发布计划\n\n第一段的字\n\n第二段的字\n');
    // 填网址时焦点在外框里：选中的还算着，那一条不撤。
    await click(`${POP} [data-id="link"]`);
    await click('.ca-chrome [data-layer] input');
    await frame.type('example.com/a');
    await frame.key('Enter');
    await until('链接写上了', async () => (await text()).includes('(https://example.com/a)') || Promise.reject(new Error(`${await text()}／${await ev(`document.querySelector('.ca-chrome .cc-hint')?.innerText`)}`)), 3000);
    await until('焦点回到正文', focused);
    await frame.key('Escape');
    await undo();
    await shownIs('# 发布计划\n\n第一段的字\n\n第二段的字\n');
  }
  await mode('预览');
  await pick('第一段', '.md-preview .md-body');
  await until('预览里也有', () => ev(`Boolean(document.querySelector('${POP} [data-id="copy"]'))`));
  assert.deepEqual(await ev(`[...document.querySelectorAll('${POP} button')].map((one) => one.dataset.id)`), ['copy', 'say', 'again']);
  await ev(`document.addEventListener('copy', () => { window.copied = String(getSelection()); }, { once: true })`);
  await click(`${POP} [data-id="copy"]`);
  await until('复制了', () => ev(`window.copied === '第一段'`));
  await say();
  await write('说这一段');
  await until('写着的时候那一条收了', () => ev(`!document.querySelector('${POP} [data-id="say"]')`));
  await click('[data-cds-part=send]');
  await until('存下', async () => (await threads(name)).length === 1);
  assert.equal(await quoteOf(name, (await threads(name))[0].id), '第一段');
  await until('气泡是这一条', async () => (await cards()).some((one) => one.includes('说这一段') && !one.includes('先记下')));
  await fold();
  return over.join('、');
});

check('tools-compose', '组字时：底边不动正文，组字不断；上屏以后照常', async () => {
  const name = await open('第一段的字\n');
  await caret('第一段');
  await frame.call('Input.imeSetComposition', { text: 'ni', selectionStart: 2, selectionEnd: 2 });
  await until('在组字', async () => (await text()).includes('第一段ni'));
  await click('.ca-chrome .cc-bar [data-id="heading"]');
  await click('.ca-chrome [data-layer] [data-id="level"] [data-value="2"]');
  await sleep(150);
  assert.equal(await text(), '第一段ni的字\n', '组字时改了正文');
  await frame.call('Input.insertText', { text: '你' });
  await diskIs(name, '第一段你的字\n');
  await sleep(200);
  await click('.ca-chrome [data-layer] [data-id="level"] [data-value="2"]');
  await diskIs(name, '## 第一段你的字\n');
  await frame.key('Escape');
});

check('find', '找字：边打边数，前后走、到头绕回来，滚到的地方不被盖住；预览里找画出来的字；Esc 一下只收它，光标留在找到的那处', async () => {
  const lines = Array.from({ length: 80 }, (_, n) => (n % 20 === 7 ? `第 ${n + 1} 段有**苹**果 Apple` : `第 ${n + 1} 段`));
  const name = await open(`${lines.join('\n\n')}\n`, { shown: null });
  const command = { modifiers: process.platform === 'darwin' ? 4 : 2 };
  const count = () => ev(`document.querySelector('.cc-near .md-find span')?.textContent ?? null`);
  const says = (words) => until(`数成「${words}」`, async () => (await count()) === words).catch(async () => assert.equal(await count(), words));
  /** 停着的那一处：画在哪，露着没有。 */
  const now = () => settled(`() => {
    const range = [...(CSS.highlights?.get('md-found-now') ?? [])][0];
    const box = (range ?? document.querySelector('.md-found-now'))?.getBoundingClientRect();
    if (!box) return null;
    const card = document.querySelector('.cc-near').getBoundingClientRect();
    const covers = box.left < card.right && box.right > card.left && box.top < card.bottom && box.bottom > card.top;
    return [Math.round(box.top), box.top > 0 && box.bottom < innerHeight && !covers, range ? range.toString() : document.querySelector('.md-found-now').textContent];
  }`);
  await mode('预览');
  if (IOS) await frame.key('f', command);
  else await click('.ca-chrome .cc-bar [data-id="find"]');
  await until('光标在找字框里', () => ev(`document.activeElement?.matches('.md-find input') ?? false`));
  await frame.call('Input.insertText', { text: '苹果 app' });
  await says('1/4');
  assert.deepEqual((await now()).slice(1), [true, '苹果 App'], '预览里照画出来的字找，跨过粗体');
  const first = await now();
  await frame.key('Enter');
  await says('2/4');
  assert.notDeepEqual(await now(), first, '没有走到下一处');
  assert.equal((await now())[1], true, '找到的那处没露出来');
  await frame.key('Enter', { modifiers: 8 });
  await frame.key('Enter', { modifiers: 8 });
  await says('4/4');
  assert.equal((await now())[1], true);
  await shot('find-preview');
  await frame.key('Escape');
  await until('找字收起', async () => (await count()) === null);
  assert.equal(await ev(`CSS.highlights.has('md-found') || CSS.highlights.has('md-found-now')`), false, '标着的没去掉');

  await mode('编辑');
  await frame.key('f', command);
  await until('光标在找字框里', () => ev(`document.activeElement?.matches('.md-find input') ?? false`));
  await frame.call('Input.insertText', { text: '苹果' });
  await says('没有');
  await ev(`document.querySelector('.md-find input').select()`);
  await frame.call('Input.insertText', { text: '**苹**' });
  await until('数到 4 处', async () => (await count())?.endsWith('/4'));
  assert.equal((await now())[1], true);
  // 别处改了正文：数跟着变，停在原处。
  await writeFile(at(name), `${lines.join('\n\n').replace('第 1 段', '第 1 段 **苹**')}\n`);
  await until('数跟着变', async () => (await count())?.endsWith('/5'));
  await frame.key('Escape');
  await until('找字收起', async () => (await count()) === null);
  if (!IOS) {
    assert.equal(await ev(`document.activeElement?.closest('.cm-content') !== null`), true, '焦点没回到正文');
    await frame.call('Input.insertText', { text: '好' });
    await until('打在找到的那一处', async () => /好\*\*苹\*\*/.test(await onDisk(name)));
  }
  assert.equal(await ev(`document.querySelectorAll('.md-found, .md-found-now').length`), 0);

  // Esc 一下只收一样：别的开着时先收找字，再按才轮到它。
  const finding = () => ev(`Boolean(document.querySelector('.cc-near .md-find'))`);
  const find = async () => {
    await frame.key('f', command);
    await until('找字开了', finding);
  };
  const escOnlyFind = async (left, what) => {
    await frame.key('Escape');
    await until('找字收起', async () => !(await finding()));
    await sleep(150);
    assert.equal(await left(), true, `一下收了两样：${what}也没了`);
  };
  const listed = () => ev(`window.__codaArtifacts.chrome.state.get().block === 'comments'`);
  await menu('全部批注');
  await until('列表开了', listed);
  await find();
  await escOnlyFind(listed, '全部批注');
  await frame.key('Escape');
  await until('再按一下收列表', async () => !(await listed()));
  if (!IOS) {
    await open(DOC);
    const id = await remark('第一段', '看看这里');
    await pressMark(id);
    const talking = async () => (await cards()).length > 0;
    await until('气泡开了', talking);
    // 光标在气泡里时按键不出气泡（事件盾），从底边点开。
    await click('.ca-chrome .cc-bar [data-id="find"]');
    await until('找字开了', finding);
    // 查找和线程的气泡共用外框「贴着出」的那一处，两样不同时开：气泡收了，Esc 收的是查找，气泡不自己回来。
    await until('气泡让给了查找', async () => !(await talking()));
    await frame.key('Escape');
    await until('找字收起', async () => !(await finding()));
    await pressMark(id);
    await until('气泡又点得开', talking);
    await fold();
  }
});

check('last-line', '最后一行滚得到底边那几颗上面；光标在底下打字、旁边停了东西，都露着', async () => {
  const lines = Array.from({ length: 60 }, (_, n) => `第 ${n + 1} 行`);
  await open(`${lines.join('\n\n')}\n`, { shown: null });
  const float = IOS ? { 编辑: '.cc-bar', 预览: '.cc-plus' } : { 编辑: '.cc-bar', 预览: '.cc-bar' };
  const gap = (how) => settled(`() => {
    const scroller = [...document.querySelectorAll('.cm-scroller, .md-preview')].find((one) => one.getClientRects().length > 0);
    const last = [...scroller.querySelectorAll('.cm-line, .md-body > p')].findLast((one) => one.textContent.startsWith('第 60 行'));
    return last && [Math.round(document.querySelector('.ca-chrome ${float[how]}').getBoundingClientRect().top - last.getBoundingClientRect().bottom)];
  }`);
  const seen = {};
  for (const how of ['编辑', '预览']) {
    await mode(how);
    await ev(`(() => { const box = [...document.querySelectorAll('.cm-scroller, .md-preview')].find((one) => one.getClientRects().length > 0); box.scrollTop = box.scrollHeight; })()`);
    await frames(3);
    [seen[how]] = await gap(how);
    assert.ok(seen[how] >= 0, `${how}：最后一行被盖住 ${-seen[how]}`);
  }
  await mode('编辑');
  await ev(`document.querySelector('.cm-scroller').scrollTop = 0`);
  await until('滚到了头', async () => (await text()).includes('第 1 行'));
  await caret('第 1 行');
  // 一路往下打，光标不钻到底边后面。
  for (let n = 0; n < 40; n += 1) await frame.key('ArrowDown');
  const below = () => settled(`() => { const box = getSelection().getRangeAt(0).getClientRects()[0] ?? getSelection().focusNode.parentElement.closest('.cm-line').getBoundingClientRect(); return [Math.round(document.querySelector('.ca-chrome .cc-bar').getBoundingClientRect().top - box.bottom), Math.round(box.top)]; }`);
  const [under, top] = await below();
  assert.ok(under >= 0 && top > 40, `光标离底边 ${under}，离顶 ${top}`);
  return `离底边：编辑 ${seen.编辑}、预览 ${seen.预览}，光标 ${under}`;
});

const LONG = Array.from({ length: 60 }, (_, n) => `## 第 ${n + 1} 节\n\n${'这一节的正文，写得长一点好让它折行。'.repeat(n % 5 + 1)}\n\n- 甲${n + 1}\n- 乙${n + 1}\n\n| 列 | 值 |\n| --- | --- |\n| ${n + 1} | x |\n`).join('\n');
/** 眼前读到第几节，和画出来的每个节标题离顶上多远。编辑里按字认标题：标题的样式要等空闲时分析到那里才有，机器慢时比画面晚。 */
const readingAt = () => ev(`(() => {
  const scroller = [...document.querySelectorAll('.cm-scroller, .md-preview')].find((one) => one.getClientRects().length > 0);
  const edge = scroller.getBoundingClientRect().top;
  const tops = Object.fromEntries([...scroller.querySelectorAll('.cm-line, h2')].flatMap((one) => { const n = one.textContent.match(/^(?:## )?第 (\\d+) 节$/)?.[1]; return n ? [[n, one.getBoundingClientRect().top - edge]] : []; }));
  const above = Object.entries(tops).filter(([, top]) => top <= 60).at(-1);
  return { section: above ? Number(above[0]) : Number(Object.keys(tops)[0]) - 1, tops };
})()`);
const scrollTo = (share) => ev(`(() => { const box = [...document.querySelectorAll('.cm-scroller, .md-preview')].find((one) => one.getClientRects().length > 0); box.scrollTop = box.scrollHeight * ${share}; })()`);

check('place', '编辑、预览来回切，停在读到的地方', async () => {
  await open(LONG, { shown: null, editing: false });
  const seen = [];
  // 打开后在预览里往下读，第一次切到编辑：编辑那边还从没画过。
  await scrollTo(0.5);
  await frames(3);
  const first = await readingAt();
  await mode('编辑');
  await frames(3);
  const landed = await readingAt();
  seen.push(`第一次 ${first.section}→${landed.section}`);
  assert.ok(first.section > 5 && Math.abs(first.section - landed.section) <= 1, `第几节：${seen.at(-1)}`);
  // 标题的样式晚到也好、早就有也好，补上以后眼前那一节还在原处。
  await until('眼前的标题有了样式', () => ev(`(() => { const box = document.querySelector('.md-source .cm-scroller').getBoundingClientRect(); const rows = [...document.querySelectorAll('.md-source .cm-line')].filter((one) => { const { top, bottom } = one.getBoundingClientRect(); return one.textContent.startsWith('## ') && bottom > box.top && top < box.bottom; }); return rows.length > 0 && rows.every((one) => one.querySelector('.md-h2')); })()`));
  await frames(3);
  const styled = await readingAt();
  const jumped = Math.round(Math.abs(styled.tops[landed.section] - landed.tops[landed.section]));
  assert.ok(jumped < 28, `标题的样式补上时画面跳了 ${jumped}`);
  for (const share of [0.3, 0.75]) {
    await scrollTo(share);
    await frames(3);
    const here = await readingAt();
    await mode('预览');
    await frames(3);
    const there = await readingAt();
    await mode('编辑');
    await frames(3);
    const back = await readingAt();
    // 行高有的是估的，来回一趟差不到一行；按同一个标题量，不按「第几节」比（标题正好在线上时会差一节）。
    const moved = Math.round(Math.abs(back.tops[here.section] - here.tops[here.section]));
    seen.push(`${here.section}→${there.section}→${back.section}（挪了 ${moved}）`);
    assert.ok(here.section > 5 && Math.abs(here.section - there.section) <= 1 && moved < 28, `第几节：${seen.at(-1)}`);
  }
  await ev(`document.querySelector('.cm-scroller').scrollTop = 0`);
  await mode('预览');
  assert.equal(await ev(`document.querySelector('.md-preview').scrollTop`), 0);
  await mode('编辑');
  return seen.join('，');
});

check('place-back', '换到别的文件再回来，停在读到的地方；离开时上面被助手加了一节也一样', async () => {
  const seen = [];
  for (const how of ['预览', '编辑']) {
    const name = await open(LONG, { shown: null, editing: how === '编辑' });
    await scrollTo(0.5);
    await frames(3);
    for (const added of [false, true]) {
      const left = await readingAt();
      await open('# 别的\n\n一段。\n\n二段。\n', { editing: false });
      if (added) await agent(name, '## 第 1 节', '## 新的\n\n助手加的一节。\n\n## 第 1 节');
      await go(name);
      await until(`回到 ${name}`, () => ev(`document.querySelector('.ca-path').textContent === ${JSON.stringify(name)} && Boolean(document.querySelector('.cm-content'))`));
      assert.equal(await looking(), how);
      await frames(3);
      const back = await readingAt();
      const moved = Math.round(Math.abs(back.tops[left.section] - left.tops[left.section]));
      seen.push(`${how}${added ? '（上面加了一节）' : ''} ${left.section}→${back.section}（挪了 ${moved}）`);
      assert.ok(left.section > 5 && moved < 28, seen.at(-1));
    }
  }
  return seen.join('，');
});

if (IOS) check('steps', '手机编辑那一排的撤销、重做：没有可退的灰着；只退自己打的；按了键盘不收；看旧版时换成翻版本的', async () => {
  const name = await open(DOC, { name: '一份名字很长的发布计划.md' });
  const off = () => ev(`['undo', 'redo'].map((id) => document.querySelector('.ca-chrome .cc-bar [data-id="' + id + '"]')?.disabled ?? null)`);
  assert.deepEqual(await off(), [true, true]);
  assert.deepEqual(await tooSmall('.ca-chrome .cc-bar button'), []);
  await caret('第一段');
  await enter('mine');
  await until('能撤了', async () => (await off()).join() === 'false,true');
  await agent(name, '第二段', '第二段（助手）');
  await shownIs('# 发布计划\n\n第一段mine。\n\n第二段（助手）。\n');
  await saved();
  await shot('steps');
  await click('.ca-chrome .cc-bar [data-id="undo"]');
  await shownIs('# 发布计划\n\n第一段。\n\n第二段（助手）。\n');
  assert.equal(await ev(`document.activeElement.classList.contains('cm-content')`), true, '正文丢了焦点，键盘会收');
  await until('撤完灰掉，能重做', async () => (await off()).join() === 'true,false');
  await click('.ca-chrome .cc-bar [data-id="redo"]');
  await diskIs(name, '# 发布计划\n\n第一段mine。\n\n第二段（助手）。\n');
  await viewVersion(-1);
  assert.equal(await ev(`document.querySelectorAll('.ca-chrome .cc-bar :is([data-id="undo"], [data-id="redo"])').length`), 0, '看旧版本时底边没换掉');
  await reviewing('leave');
  return '打字后撤销、重做只动自己打的；看旧版时底边换成翻版本的';
});

check('lists', '列表里回车接着下一项，空项回车退出，一次撤销退干净；组字时不插手', async () => {
  const name = await open('- 甲\n\n9. 九\n\n- [x] 做了\n\n> 引\n\n- 外\n  - 缩进\n');
  const steps = [['- 甲', '- 甲\n- 乙'], ['9. 九', '9. 九\n10. 乙'], ['- [x] 做了', '- [x] 做了\n- [ ] 乙'], ['  - 缩进', '  - 缩进\n  - 乙']];
  let wanted = '- 甲\n\n9. 九\n\n- [x] 做了\n\n> 引\n\n- 外\n  - 缩进\n';
  for (const [line, becomes] of steps) {
    await caret(line);
    await frame.key('Enter');
    await frame.type('乙');
    wanted = wanted.replace(line, becomes);
    await shownIs(wanted);
  }
  await caret('- 乙');
  await frame.key('Enter');
  await shownIs(wanted.replace('- 乙', '- 乙\n- '));
  await undo();
  await shownIs(wanted);
  await frame.key('Enter');
  await frame.key('Enter');
  await shownIs(wanted.replace('- 乙', '- 乙\n'));
  wanted = wanted.replace('- 乙', '- 乙\n');
  await diskIs(name, wanted);
  // 组字时的回车是上屏用的。
  await caret('9. 九');
  await frame.compose('hao');
  await frame.call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 }); // 输入法收走的键都是 229
  await frame.insert('好');
  await diskIs(name, wanted.replace('9. 九', '9. 九好'));
});

// ---- 可调面板 ----

const WHY = '## 调整原因\n\n以往访客可以直接上楼，影响办公。\n\n';
const PANEL_DOC = `# 通知\n\n访客进入办公区需要先在前台登记，并佩戴访客证。\n\n${WHY}## 办理方式\n\n前台确认身份后发放访客证。\n`;
const shorter = (content) => content.replace('，并佩戴访客证', '');
const shortest = (content) => shorter(content).replace(WHY, '');
const PANEL = {
  title: '长短',
  controls: [{ id: 'brief', kind: 'slider', label: '详略', min: 0, max: 1, step: 0.1, value: 0 }],
  presets: [{ label: '稍短', inputs: { brief: 0.6 } }, { label: '最短', inputs: { brief: 1 } }],
  compute: `(inputs, artifact, kit) => kit.merge(
    ...(inputs.brief > 0.5 ? [kit.replace('，并佩戴访客证', '')] : []),
    ...(inputs.brief > 0.8 ? [kit.drop('调整原因')] : []),
  )`,
};
/** 写一份文件，批注一处、让助手在那一条上给一块面板，点开气泡。 */
async function offered(content, quote, within) {
  const name = await open(content, within ? { shown: null } : {});
  if (within) await mode(within);
  const thread = await remark(quote, '能不能短一点', within ? '.md-preview:not(.md-effect) .md-body' : undefined);
  await artifact('propose', { file: name, thread, say: '给你一块面板', ...PANEL });
  await openPanel(thread);
  return { name, thread };
}
async function openPanel(thread, preset = '最短') {
  await openTunePanel({ press: (selector) => click(selector), has: async (selector) => (await each(selector)).length > 0, until }, 'markdown', thread);
  await until(`面板里有「${preset}」`, async () => (await each('button')).some((label) => label.trim() === preset));
}
const adoptable = () => until('可以采纳', async () => (await each('button', '(node) => node.textContent.trim() === "采纳" && !node.disabled')).includes(true));
/** 点一个现成组合、等能采纳了、采纳。 */
async function take(preset) {
  await click('button', preset);
  await adoptable();
  await click('button', '采纳');
}
/** 真正文（不算看效果时盖在上面的那一份）。 */
const real = () => ev(`[...document.querySelector('.md-source > .cm-editor').querySelectorAll('.cm-line')].map((line) => line.textContent).join('\\n')`);
/** 看效果时盖着的那一份：源码里是逐行的文字，预览里是画出来的字。没盖着回答 null。 */
const effectShown = () => ev(`(() => {
  const node = [...document.querySelectorAll('.md-effect')].find((one) => !one.hidden && one.getClientRects().length > 0);
  if (!node) return null;
  return node.matches('.md-preview') ? node.textContent : [...node.querySelectorAll('.cm-line')].map((line) => line.textContent).join('\\n');
})()`);
const effectIs = (wanted) => until(`效果是 ${JSON.stringify(wanted)}`, async () => (await effectShown()) === wanted || Promise.reject(new Error(JSON.stringify(await effectShown()))));

check('redo-recipient', '文档请重做：更换助手后同一条消息交给新会话', async () => {
  const { name, thread } = await offered(PANEL_DOC, '影响办公');
  const { id } = await plugin.buffer.open({ session: SESSION, path: name });
  await ev(`(async () => {
    const host = await openartifacts.use('proposals');
    const recipients = await openartifacts.use('recipients');
    await recipients.refresh();
    const panel = host.list().find((p) => p.thread === ${JSON.stringify(thread)});
    if (!await host.askRedo(panel.id)) throw Error('第一次没有送到');
    if (!recipients.choose(${JSON.stringify(SIBLING)})) throw Error('选不到第二个会话');
    if (!await host.askRedo(panel.id)) throw Error('第二次没有送到');
  })()`);
  const { threads } = await plugin.comments.list(id);
  const messageId = threads.find((one) => one.id === thread).messages.at(-1).id;
  for (const to of [SESSION, SIBLING]) {
    const received = await plugin.comments.deliveries(id, { thread, to, messageId });
    assert.equal(received.threads[thread]?.result, 'told');
  }
});

check('panel', '可调面板：看效果不写；采纳写一次；⌘Z、⇧⌘Z；删掉被批注的那一节再拉回来', async () => {
  const { name, thread } = await offered(PANEL_DOC, '影响办公');
  if (IOS) {
    assert.ok((await each('.cds-tune-block button')).length > 2, '没量到面板的按钮');
    assert.deepEqual(await tooSmall('.cds-tune-block button'), []);
  }
  await click('button', '最短');
  await effectIs(shortest(PANEL_DOC));
  assert.equal(await real(), PANEL_DOC, '看效果时正文变了');
  assert.equal(await onDisk(name), PANEL_DOC, '看效果时文件变了');
  await shot('panel-effect');
  const writes = net.arrived;
  await adoptable();
  await click('button', '采纳');
  await diskIs(name, shortest(PANEL_DOC));
  await shownIs(shortest(PANEL_DOC));
  await saved();
  await sleep(200);
  assert.equal(net.arrived, writes, '套进编辑器的采纳又写了一次');
  await shot('panel-adopted');
  // 采纳后焦点不在正文里也退得掉。
  await undo();
  await shownIs(PANEL_DOC);
  await diskIs(name, PANEL_DOC);
  await redo();
  await shownIs(shortest(PANEL_DOC));
  await diskIs(name, shortest(PANEL_DOC));
  // 引着的那一节删掉了：从头再调少一点，节回来，标记回到原处。
  if (!(await blockOpen())) await openPanel(thread);
  await take('稍短');
  await diskIs(name, shorter(PANEL_DOC));
  await shownIs(shorter(PANEL_DOC));
  await saved();
  await until('标记回到引着的那一行', async () => (await lineOfMark(thread))?.includes('影响办公'));
});

check('panel-outline', '描出动了哪几段：停在选项上（iPhone 点一下）描差别，停在名字上描它管着的；编辑、预览都套得准；移开、到点就收', async () => {
  const content = `# 通知\n\n访客先在前台登记。\n\n以往访客可以直接上楼，影响办公。\n\n| 名 | 价 |\n| --- | --- |\n| 苹果 | 3 |\n| 梨 | 5 |\n\n末段。\n`;
  const name = await open(content);
  const thread = await remark('影响办公', '换个说法');
  await artifact('propose', { file: name, thread, say: '给你', title: '说法', controls: [
    { id: 'first', kind: 'choice', label: '开头', options: [{ value: 'a', label: '原样' }, { value: 'b', label: '客气' }], value: 'a' },
    { id: 'price', kind: 'choice', label: '价钱', options: [{ value: '3', label: '三元' }, { value: '4', label: '四元' }], value: '3' },
  ], presets: [{ label: '都换', inputs: { first: 'b', price: '4' } }], compute: `(inputs, artifact, kit) => kit.merge(...(inputs.first === 'b' ? [kit.replace('访客先在前台', '请访客先在前台')] : []), ...(inputs.price === '4' ? [kit.replace('| 苹果 | 3 |', '| 苹果 | 4 |')] : []))` });
  await openPanel(thread, '都换');
  // 描的框，和框正中那一点上画着的字。
  const rings = () => ev(`[...document.querySelectorAll('.md-outlines > [data-tune-outline]')].filter((one) => !one.hidden && one.getClientRects().length > 0).map((one) => {
    const { left, top, width, height } = one.getBoundingClientRect();
    const under = [...document.querySelectorAll('.md-body p, .md-body td, .cm-line')].filter((node) => { const box = node.getBoundingClientRect(); return box.width > 0 && getComputedStyle(node).visibility !== 'hidden' && box.top < top + height / 2 && box.bottom > top + height / 2 && box.left < left + width / 2 && box.right > left + 4; }).map((node) => node.textContent);
    return [one.dataset.tuneOutline, under.at(-1) ?? null, height < 60];
  })`);
  const go = async (selector, label) => {
    if (IOS) return click(selector, label);
    const { x, y } = await until(`找到「${label}」`, () => settled(`() => { const node = ${ALL}('${selector}').find((one) => one.textContent.includes('${label}') && one.getClientRects().length > 0); if (!node) return null; const box = node.getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 2 }; }`));
    await frame.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  };
  const shows = async (what, wanted) => {
    let now;
    await until(what, async () => JSON.stringify(now = await rings()) === JSON.stringify(wanted), 5000).catch(() => { throw new Error(`${what}：${JSON.stringify(now)}`); });
  };
  const away = async () => {
    if (!IOS) await frame.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4 });
    await shows('收了', []);
  };
  for (const kind of ['编辑', '预览']) {
    if (kind === '预览') {
      if (IOS) await fold();
      await mode('预览');
      if (!(await blockOpen())) await click('.ca-chrome .cc-tr [data-id="tune"]');
      if (IOS) { // 上一轮点过了，拨回去
        await click('.cds-tune-segment', '原样');
        await click('.cds-tune-segment', '三元');
        await shows('收了', []);
      }
    }
    const cell = kind === '预览' ? '4' : '| 苹果 | 4 |';
    await go('.cds-tune-segment', '客气');
    await shows(`${kind}：描第一段`, [['changed', '请访客先在前台登记。', true]]);
    await shot(`panel-outline-${kind === '编辑' ? 'source' : 'preview'}`);
    await away();
    await go('.cds-tune-segment', '四元');
    await shows(`${kind}：描那一格`, [['changed', cell, true]]);
    await away();
    await go('.cds-tune-name', '价钱');
    await shows(`${kind}：名字管着那一格`, [['governed', IOS ? cell : cell.replace('4', '3'), true]]);
    await away();
  }
});

/** 滑块点到 part（0～1）处；气泡装进面板还在长，停稳了再点。 */
async function dragTo(part) {
  const track = await until('滑块停稳', () => settled(`() => {
    const node = ${ALL}('.cds-tune-slider-track').find((one) => one.getClientRects().length > 0);
    if (!node) return null;
    const { x, y, width, height } = node.getBoundingClientRect();
    return { x, y: y + height / 2, width };
  }`));
  await frame.click(track.x + 1 + (track.width - 2) * part, track.y);
}
/** 人点一下盖着效果的那一层，回到真正文。 */
async function intoBody() {
  await click('.md-effect:not(.md-preview) .cm-line', '发放访客证');
  await until('回到真正文', async () => (await effectShown()) === null);
}
/** 一直按撤销（或重做）到字不再变：回答一路经过的字。 */
async function allTheWay(key) {
  const seen = [await real()];
  for (let tries = 0; tries < 40; tries += 1) {
    await key();
    const now = await real();
    if (now === seen.at(-1)) return seen;
    seen.push(now);
  }
  throw new Error('按不到头');
}

/** 标记收掉了的面板从右上「调整」进。 */
async function openFromTune() {
  await menu('调整');
  await until('面板开了', async () => (await each('button')).some((label) => label.trim() === '最短'));
}

/** 标记收掉的批注只能从列表里点开。 */
async function openFromList(thread) {
  await menu('全部批注');
  await click(`[data-comments-panel] [data-comment-row="${thread}"]`);
  await until('气泡里有指向面板的小卡片', async () => (await each('[data-comment-panel]')).length === 1);
}

check('bubble', '批注气泡：四角的按钮和底边的条不压住它；从列表点开的，焦点在哪 Esc 都先收气泡、再收列表；点旁边只收气泡', async () => {
  const wide = DEVICE.width >= 640;
  const size = (width) => page.call('Emulation.setDeviceMetricsOverride', { width, height: DEVICE.height, deviceScaleFactor: 0, mobile: false });
  const listed = async () => (await each('[data-comments-panel]')).length;
  const gone = () => until('气泡收掉', async () => (await cards()).length === 0);
  const fromList = async (thread) => {
    if (!(await listed())) await menu('全部批注');
    await click(`[data-comments-panel] [data-comment-row="${thread}"]`);
    await until('气泡开了', async () => (await cards()).length === 1);
    await sleep(500);
  };
  /** 气泡里的按钮、写字框，和它上下两边，点下去落在它自己身上。 */
  const clear = async (what) => {
    const covered = await ev(`(() => {
      const card = ${ALL}('[data-comment-card]')[0], box = card.getBoundingClientRect();
      const at = (x, y) => { let hit = document.elementFromPoint(x, y); while (hit?.shadowRoot) { const inner = hit.shadowRoot.elementFromPoint(x, y); if (!inner || inner === hit) break; hit = inner; } return hit; };
      const within = (node, home) => { for (let one = node; one; one = one.parentNode ?? one.host) if (one === home) return true; return false; };
      const bad = [];
      for (const share of [0.1, 0.3, 0.5, 0.7, 0.9]) for (const y of [box.top + 10, box.bottom - 6]) { const hit = at(box.left + box.width * share, y); if (!within(hit, card)) bad.push(Math.round(box.left + box.width * share) + ',' + Math.round(y) + ' 上面是 ' + (hit?.getAttribute?.('aria-label') ?? hit?.textContent ?? '').slice(0, 20)); }
      for (const node of card.querySelectorAll('button[aria-label="关闭"], [data-comment-resolve], textarea')) {
        const r = node.getBoundingClientRect();
        if (r.width && r.top >= box.top && r.bottom <= box.bottom && !within(at(r.left + r.width / 2, r.top + r.height / 2), card)) bad.push((node.getAttribute('aria-label') ?? node.tagName) + ' 点不到');
      }
      return bad;
    })()`);
    assert.deepEqual(covered, [], what);
  };
  const blur = () => ev(`(() => { let node = document.activeElement; while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement; node?.blur(); return true; })()`);
  const places = {
    列表里那一行: async () => {},
    列表的写字框: () => ev(`(${ALL}('[data-comments-composer] textarea')[0].focus(), true)`),
    正文: async () => {
      await ev(`(document.querySelector('.md-source .cm-content').focus(), true)`);
      await frame.key('ArrowRight'); // 正文里还选着字时，Esc 另有一下用处
    },
    '「批注」按钮': () => ev(`(document.querySelector('.ca-chrome .cc-tr [data-id="comments"]').focus(), true)`),
    哪儿都不在: blur,
  };
  /** 从列表点开，各处焦点按两下 Esc；再点旁边。 */
  const closes = async (thread, kind) => {
    if (!wide) { // 窄的时候列表先收掉，只有气泡
      await fromList(thread);
      await clear(kind);
      if (kind === '带面板的批注') await shot('bubble-panel');
      await blur();
      await frame.key('Escape');
      return gone();
    }
    for (const [where, focus] of Object.entries(places)) {
      await fromList(thread);
      if (where === '列表里那一行') {
        await clear(kind);
        if (kind === '带面板的批注') await shot('bubble-panel');
      }
      await focus();
      await frame.key('Escape');
      await gone().catch(() => { throw new Error(`${kind}，焦点在${where}：Esc 没收掉气泡`); });
      assert.equal(await listed(), 1, `${kind}，焦点在${where}：第一下 Esc 把列表收了`);
      await frame.key('Escape');
      await until(`${kind}，焦点在${where}：第二下收列表`, async () => (await listed()) === 0);
    }
    await fromList(thread);
    const spot = await ev(`(() => { const card = ${ALL}('[data-comment-card]')[0].getBoundingClientRect(); return { x: 40, y: card.top > 150 ? card.top - 40 : card.bottom + 40 }; })()`);
    await frame.click(spot.x, spot.y);
    await gone();
    assert.equal(await listed(), 1, `${kind}：点旁边把列表收了`);
    await closeList();
  };
  try {
    if (wide) await size(760);
    // 开着气泡把引文滚到贴顶、靠右：关闭键不在右上「批注」底下。
    await open(`这一段写得长一些，多添几个字，好让引着的几个字落在右上角那里。\n\n${'后面还有很多内容。\n\n'.repeat(60)}`, { shown: null });
    const top = await remark('右上角那里', '这里要改');
    await corners();
    await pressMark(top);
    await until('气泡开了', async () => (await cards()).length === 1);
    await sleep(600); // 打开时把引文带到眼前的那一下做完了再滚，不然会被它拉回去
    await ev(`(() => { const scroller = document.querySelector('.md-source .cm-scroller'), line = document.querySelector('.md-source .cm-line'); scroller.scrollTop += line.getBoundingClientRect().top + 6; })()`);
    await sleep(500);
    assert.equal((await cards()).length, 1, '滚到顶上以后气泡没了');
    await clear('引文贴着顶上的批注');
    await shot('bubble-top');
    await fold();

    // 整句删掉了的批注没有引文可贴：停在右上，让开「批注」。
    const lost = await open(PANEL_DOC);
    const stray = await remark('影响办公', '这句要不要');
    await agent(lost, '以往访客可以直接上楼，影响办公。', '');
    await until('标记收掉', async () => !(await markIds()).includes(stray));
    await fromList(stray);
    await clear('原文删掉了的批注');
    await shot('bubble-lost');
    await fold();
    if (await listed()) await closeList();

    await open(PANEL_DOC);
    await closes(await remark('影响办公', '能不能短一点'), '普通批注');

    const { thread } = await offered(PANEL_DOC, '影响办公');
    await fold();
    await closes(thread, '带面板的批注');
    // 气泡里只有一张小卡片：点它收气泡、开「调整」那一块。
    await fromList(thread);
    assert.equal((await each('button')).some((label) => label.trim() === '最短'), false, '气泡里还画着面板');
    await click('[data-comment-panel]');
    await until('开了那一块', blockOpen);
    await gone();
    await fold();
    if (await listed()) await closeList();
    // 开着别的气泡时点面板的标记：气泡收掉，只剩那一块。
    const other = await remark('访客证', '这个词换一个');
    await pressMark(other);
    await until('气泡开了', async () => (await cards()).length === 1);
    await pressMark(thread);
    await until('开了那一块', blockOpen);
    await gone();
    await fold();

    const name = await open(PANEL_DOC);
    await menu('全部批注');
    await until('整份的框', async () => (await each('[data-comments-composer] textarea')).length === 1);
    await ev(`(${ALL}('[data-comments-composer] textarea')[0].focus(), true)`);
    await frame.type('整份短一点');
    await click('[data-comments-composer] [data-cds-part=keep]');
    const whole = await until('记下了', async () => (await threads(name))[0]?.id);
    await artifact('propose', { file: name, thread: whole, say: '给你一块面板', ...PANEL });
    await fromList(whole);
    await until('气泡里有指向面板的小卡片', async () => (await each('[data-comment-panel]')).length === 1);
    await clear('整份带面板的批注');
    await shot('bubble-whole-panel');
    await frame.call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    await sleep(400);
    await shot('bubble-whole-panel-dark');
    await frame.call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    await frame.key('Escape');
    await gone();
    if (wide) {
      assert.equal(await listed(), 1, '整份带面板的批注：Esc 把列表收了');
      await closeList();
    }
  } finally {
    if (wide) await size(DEVICE.width);
  }
});

check('panel-tabs', '几块面板时，开着的那一块的名字滚在看得见的地方：点图钉打开、点名字换、采纳以后', async () => {
  const lines = ['第一处要改的地方。', '第二处要改的地方。', '第三处要改的地方。', '第四处要改的地方。'];
  const name = await open(`# 通知\n\n${lines.join('\n\n')}\n`);
  const threads = [];
  for (const [at, line] of lines.entries()) {
    const thread = await remark(line.slice(0, 7), '能不能短一点');
    await artifact('propose', { file: name, thread, say: '给你一块面板', title: `第 ${at + 1} 处的详略与语气`, controls: PANEL.controls, compute: `(inputs, artifact, kit) => inputs.brief > 0.5 ? kit.replace('${line}', '改过的第 ${at + 1} 处。') : []`, presets: PANEL.presets });
    threads.push(thread);
  }
  const TAB = '.ca-chrome [data-block="tune"] .cc-tabs [role="tab"]';
  /** 开着的那个名字在那一排里露出多少：左边、右边各缺多少。 */
  const cut = () => ev(`(() => {
    const tab = document.querySelector('${TAB}[aria-selected="true"]');
    const [own, list] = [tab.getBoundingClientRect(), tab.parentElement.getBoundingClientRect()];
    return { left: Math.max(0, Math.round(list.left - own.left)), right: Math.max(0, Math.round(own.right - list.right)), over: tab.parentElement.scrollWidth - tab.parentElement.clientWidth };
  })()`);
  const seen = async (what) => {
    await sleep(300);
    const at = await rested(cut);
    assert.ok(at.over > 0, `${what}：一排放得下，这一条查不到`);
    const where = await ev(`(() => { const tab = document.querySelector('${TAB}[aria-selected="true"]'), list = tab.parentElement; return [tab.offsetLeft, tab.offsetWidth, list.offsetLeft, list.clientWidth, list.scrollLeft, list.scrollWidth].join(' '); })()`);
    assert.deepEqual([at.left, at.right], [0, 0], `${what}：开着的名字没露全（${where}）`);
    // 淡出的类名是下一帧的滚动事件里切的，切上后还要渐变 0.12 秒：等两头对上了再断言，停在错的样子上照样红。
    const faded = () => ev(`(() => {
      const tab = document.querySelector('${TAB}[aria-selected="true"]'), list = tab.parentElement;
      const [own, seen] = [tab.getBoundingClientRect(), list.getBoundingClientRect()];
      const shown = (side) => Number(getComputedStyle(list, side).opacity) === 1 && parseFloat(getComputedStyle(list, side).width) > 0;
      return {
        before: [list.scrollLeft > 1, shown('::before')],
        after: [list.scrollLeft + list.clientWidth < list.scrollWidth - 1, shown('::after')],
        under: [list.classList.contains('cc-more-l') && own.left < seen.left + 27, list.classList.contains('cc-more-r') && own.right > seen.right - 27 && own.width < seen.width - 56],
      };
    })()`);
    let fade;
    await until(`${what}：两头的淡出对上`, async () => {
      fade = await faded();
      return fade.before[0] === fade.before[1] && fade.after[0] === fade.after[1];
    }, 5000).catch(() => {});
    assert.equal(fade.before[1], fade.before[0], `${what}：左边还有名字时才该淡出（${where}）`);
    assert.equal(fade.after[1], fade.after[0], `${what}：右边还有名字时才该淡出（${where}）`);
    assert.deepEqual(fade.under, [false, false], `${what}：开着的名字压在淡出的那一截下面（${where}）`);
  };
  // 760：块停在右边，第二个名字正好顶着那两颗钮。
  const sizes = IOS ? [DEVICE.width] : [280, 320, 760];
  try {
    for (const width of sizes) {
      if (!IOS) await page.call('Emulation.setDeviceMetricsOverride', { width, height: DEVICE.height, deviceScaleFactor: 0, mobile: false });
      await sleep(300);
      // 从最后一处的标记打开：它的名字排在最右。
      await openTunePanel({ press: (selector) => click(selector), has: async (selector) => (await each(selector)).length > 0, until }, 'markdown', threads.at(-1));
      await seen(`${width} 从标记打开`);
      await shot(`panel-tabs-${width}`);
      if (width === 760) assert.equal(await ev(`document.querySelector('.ca-chrome [data-block="tune"]').classList.contains('cc-dock-right')`), true, '760 宽时块没停在右边，这一档查的不是那个地方');
      // 换到第一个（在左边缺着），再换回最后一个。
      for (const nth of [0, -1]) {
        await ev(`[...document.querySelectorAll('${TAB}')].at(${nth}).click()`);
        await until('换过去了', () => ev(`[...document.querySelectorAll('${TAB}')].at(${nth}).getAttribute('aria-selected') === 'true'`));
        await seen(`${width} 换到第 ${nth === 0 ? 1 : threads.length} 个`);
      }
      // 人自己横着滑开的不抢回来。
      await ev(`document.querySelector('${TAB}').parentElement.scrollLeft = 0`);
      await sleep(400);
      assert.ok((await cut()).right > 0, `${width}：人横着滑开，又被拉回去了`);
      await until(`${width}：右边切掉了名字要淡出`, () => ev(`getComputedStyle(document.querySelector('${TAB}').parentElement, '::after').opacity === '1'`), 5000);
      await fold();
    }
    await openTunePanel({ press: (selector) => click(selector), has: async (selector) => (await each(selector)).length > 0, until }, 'markdown', threads.at(-1));
    await take('最短');
    await until('采纳了', async () => (await real()).includes('改过的第 4 处'));
    // 文件先变，名字后添「✓」：等它添上了再量。
    await until('名字添上了「✓」', () => ev(`document.querySelector('${TAB}[aria-selected="true"]').textContent.includes('✓')`));
    await seen('采纳以后');
    await fold();
  } finally {
    if (!IOS) await page.call('Emulation.setDeviceMetricsOverride', { width: DEVICE.width, height: DEVICE.height, deviceScaleFactor: 0, mobile: false });
  }
});

check('panel-toast', '提示条不盖住面板上的「采纳」：块停在底边、停在右边都是', async () => {
  const linked = PANEL_DOC.replace('# 通知\n\n', '# 通知\n\n[办理须知](https://example.com/notice)\n\n');
  const { thread } = await offered(linked, '影响办公');
  await mode('预览');
  /** 页面上的提示条和「采纳」各占哪。 */
  const boxes = () => ev(`(() => {
    const seen = (selector) => ${ALL}(selector).filter((one) => one.getClientRects().length);
    const of = (node) => node ? (({ left, top, right, bottom }) => ({ left, top, right, bottom }))(node.getBoundingClientRect()) : null;
    return { toast: of(seen('[data-toast]')[0]), adopt: of(seen('button').find((one) => one.textContent.trim() === '采纳')), block: of(seen('.ca-chrome [data-block="tune"]')[0]) };
  })()`);
  const sizes = IOS ? [DEVICE.width] : [DEVICE.width, 390];
  try {
    for (const width of sizes) {
      if (!IOS) await page.call('Emulation.setDeviceMetricsOverride', { width, height: DEVICE.height, deviceScaleFactor: 0, mobile: false });
      await sleep(300);
      await openPanel(thread);
      await rested(tuneBox);
      await click('button', '最短');
      await adoptable();
      // 弄一条提示条出来：链接打不开。
      await ev(`(() => {
        window.__open ??= window.coda;
        window.coda = { ...window.__open, open: () => Promise.reject(new Error('系统没有接这个地址')) };
        document.querySelector('.md-preview:not(.md-effect) .md-body a').click();
      })()`);
      const at = await until('提示条出来了', async () => { const now = await rested(boxes); return now && now.toast && now.adopt && now; });
      await shot(`panel-toast-${width}`);
      const { toast, adopt, block } = at;
      assert.ok(toast.bottom <= adopt.top || toast.top >= adopt.bottom || toast.right <= adopt.left || toast.left >= adopt.right, `${width}：提示条压着「采纳」：${JSON.stringify(at)}`);
      assert.ok(toast.bottom <= block.top + 1 || toast.right <= block.left + 1, `${width}：提示条压着那一块：${JSON.stringify(at)}`);
      assert.ok(toast.top >= 0 && toast.left >= 0 && toast.right <= width && toast.bottom <= DEVICE.height, `${width}：提示条出了屏：${JSON.stringify(at)}`);
      await ev(`${ALL}('[data-toast] button').forEach((one) => one.click())`);
      await until('提示条收了', async () => (await each('[data-toast]')).length === 0);
      await fold();
    }
  } finally {
    await ev('window.__open && (window.coda = window.__open)');
    if (!IOS) await page.call('Emulation.setDeviceMetricsOverride', { width: DEVICE.width, height: DEVICE.height, deviceScaleFactor: 0, mobile: false });
  }
});

check('touch-targets', '点的地方够大、字够大：正文旁的标记、批注气泡和清单里的按钮，手机上 44、电脑上 24；窄屏的提示条不出页面', async () => {
  const min = IOS ? 44 : 24;
  await open('# 通知\n\n[办理须知](https://example.com/notice)\n\n第一处要改的地方。\n');
  await remark('第一处要改', '能不能短一点');
  // 预览里点链接才会打开它（打不开就出提示条）。
  await mode('预览');
  /** `selector` 里绕着自己的中心点不满 `min`×`min` 的那些（热区可以比看得见的大，页边切掉的不算数）。 */
  const small = (selector) => ev(`(() => {
    const deep = (x, y) => { let el = document.elementFromPoint(x, y); while (el?.shadowRoot) { const inner = el.shadowRoot.elementFromPoint(x, y); if (!inner || inner === el) break; el = inner; } return el; };
    const mine = (node, hit) => { for (let at = hit; at; at = at.parentNode ?? at.host) if (at === node) return true; return false; };
    return ${ALL}(${JSON.stringify(selector)}).filter((node) => node.getClientRects().length && !node.disabled && getComputedStyle(node).visibility !== 'hidden' && node.getBoundingClientRect().height > 1).flatMap((node) => {
      const all = [node, ...node.querySelectorAll('*')].map((one) => one.getBoundingClientRect()).filter((r) => r.width && r.height);
      const [x, y] = [(Math.min(...all.map((r) => r.left)) + Math.max(...all.map((r) => r.right))) / 2, (Math.min(...all.map((r) => r.top)) + Math.max(...all.map((r) => r.bottom))) / 2];
      const half = ${min} / 2 - 1;
      const own = node.getBoundingClientRect();
      const ok = [[-1, 0], [1, 0], [0, -1], [0, 1]].every(([sx, sy]) => mine(node, deep(x + sx * half, y + sy * half)));
      if (ok) return [];
      // 报红时说清哪一边点到了别的。
      const missed = [['左', -1, 0], ['右', 1, 0], ['上', 0, -1], ['下', 0, 1]].flatMap(([side, sx, sy]) => { const hit = deep(x + sx * half, y + sy * half); return mine(node, hit) ? [] : [side + '=' + (hit ? hit.tagName + '.' + String(hit.className).split(' ')[0] : '页外')]; });
      return [(node.getAttribute('aria-label') || node.textContent.trim()) + ' ' + Math.round(own.width) + '×' + Math.round(own.height) + ' ' + missed.join(' ')];
    });
  })()`);
  /** 看得见的字里小于 11 号的。 */
  const tiny = (selector) => ev(`(() => {
    const out = [];
    const walk = (root) => { for (const node of root.querySelectorAll('*')) { if (node.shadowRoot) walk(node.shadowRoot); if (!node.getClientRects().length || ![...node.childNodes].some((child) => child.nodeType === 3 && child.textContent.trim())) continue; const size = parseFloat(getComputedStyle(node).fontSize); if (size < 11) out.push(node.textContent.trim().slice(0, 12) + ' ' + size); } };
    for (const root of ${ALL}(${JSON.stringify(selector)})) { walk(root); if (root.shadowRoot) walk(root.shadowRoot); }
    return out;
  })()`);
  try {
    await rested(() => ev(`(() => { const node = ${ALL}('[data-mark]')[0]; if (!node) return null; const { x, y } = node.getBoundingClientRect(); return { x, y }; })()`));
    assert.deepEqual(await small('[data-mark]'), [], '正文旁的标记');
    assert.deepEqual(await tiny('[data-mark]'), [], '标记里的字');
    await click('[data-mark]');
    // 气泡里的东西在自己的影子根里，选择器跨不过去：从它那个根里找。
    await until('气泡开了', async () => (await each('[data-comment-card] button')).length > 0);
    await sleep(300);
    assert.deepEqual(await small('[data-comment-card] button'), [], '批注气泡里的按钮');
    assert.deepEqual(await tiny('.ca-chrome .cc-near'), [], '批注气泡里的字');
    // 提示条在气泡开着的时候也不盖住它（手机上气泡是从底下升起的框）。气泡开着时点链接只是收气泡，所以先出提示条再开气泡。
    await fold();
    await ev(`(() => {
      window.__open ??= window.coda;
      window.coda = { ...window.__open, open: () => Promise.reject(new Error('系统没有接这个地址')) };
      document.querySelector('.md-preview:not(.md-effect) .md-body a').click();
    })()`);
    await until('提示条出来了', async () => (await each('[data-toast]')).length > 0);
    await click('[data-mark]');
    const both = await until('气泡和提示条都在', async () => rested(() => ev(`(() => {
      const of = (selector) => ${ALL}(selector).find((one) => one.getClientRects().length)?.getBoundingClientRect().toJSON();
      const [toast, near] = [of('[data-toast]'), of('.ca-chrome .cc-near')];
      return toast && near ? { toast, near } : null;
    })()`)));
    const { toast: over, near } = both;
    assert.ok(over.bottom <= near.top + 1 || over.top >= near.bottom - 1 || over.right <= near.left + 1 || over.left >= near.right - 1, `提示条盖着批注气泡：${JSON.stringify(both)}`);
    await ev(`${ALL}('[data-toast] button').forEach((one) => one.click())`);
    await until('提示条收了', async () => (await each('[data-toast]')).length === 0);
    await click('.ca-chrome .cc-tr [data-id="comments"]');
    await until('清单开了', async () => (await each('[data-comments-panel]')).length > 0);
    await sleep(300);
    // 清单里一条一行的那几行不是按钮大小的事（手机上本来就 44，电脑上 32）。
    assert.deepEqual(await small('[data-comments-panel] button'), [], '全部批注里的按钮');
    assert.deepEqual(await tiny('.ca-chrome'), [], '外框里的字');
    await ev(`document.querySelector('.ca-chrome .cc-tr [data-id="comments"]').click()`);
    await sleep(300);
    // 提示条：最窄的侧栏里整条在页面里，关闭钮点得到。
    if (!IOS) await page.call('Emulation.setDeviceMetricsOverride', { width: 320, height: DEVICE.height, deviceScaleFactor: 0, mobile: false });
    await sleep(300);
    await ev(`(() => {
      window.__open ??= window.coda;
      window.coda = { ...window.__open, open: () => Promise.reject(new Error('系统没有接这个地址')) };
      document.querySelector('.md-preview:not(.md-effect) .md-body a').click();
    })()`);
    const toast = await until('提示条出来了', async () => rested(() => ev(`(() => { const node = ${ALL}('[data-toast]').find((one) => one.getClientRects().length); if (!node) return null; const { left, right } = node.getBoundingClientRect(); return { left, right, width: innerWidth }; })()`)));
    assert.ok(toast.left >= 0 && toast.right <= toast.width, `提示条出了页面：${JSON.stringify(toast)}`);
    assert.deepEqual(await small('[data-toast] button'), [], '提示条上的按钮');
    await ev(`${ALL}('[data-toast] button').forEach((one) => one.click())`);
  } finally {
    await ev('window.__open && (window.coda = window.__open)');
    if (!IOS) await page.call('Emulation.setDeviceMetricsOverride', { width: DEVICE.width, height: DEVICE.height, deviceScaleFactor: 0, mobile: false });
  }
});

/**
 * 块先只有标题，里头晚画出来：标题时露着的字被后来的内容盖住，要再带一次，收起还回到打开前。
 * 不从点按里打开（点按里 React 当场画完），把 React 排活用的那一条消息扣住，数够帧再放行。
 */
async function lateBlock(at, look, lower, quote, closed) {
  const low = `document.querySelector('${at.scroller}').getBoundingClientRect().bottom`;
  await lower();
  await corners();
  await ev(`document.activeElement?.blur(), window.__codaArtifacts.chrome.open('tune')`);
  await until('面板画出来了', () => ev(`Boolean(${TUNE}?.matches('[data-state="panel"]'))`));
  await rested(tuneBox);
  await frames(8);
  // 整块画出来以后正文露到哪。字放在它下面一点：只有标题时露着，画出来以后盖住。
  const edge = await ev(low);
  await closed();
  await lower();
  await ev(`document.querySelector('${at.scroller}').scrollTop += ${(await quote()).top - edge - 6}`);
  const before = await rested(quote);
  await corners();
  await ev(`(() => {
    const post = MessagePort.prototype.postMessage, held = [];
    MessagePort.prototype.postMessage = function (...args) { args[0] === null ? held.push(() => post.apply(this, args)) : post.apply(this, args); };
    window.__late = () => { MessagePort.prototype.postMessage = post; for (const run of held.splice(0)) run(); };
    document.activeElement?.blur();
    window.__codaArtifacts.chrome.open('tune');
  })()`);
  let now;
  try {
    await until('那一块开了', () => ev(`Boolean(document.querySelector('.ca-chrome [data-block="tune"]')?.getClientRects().length)`));
    // 够产品等稳了办完头一回：那时说的那段字露着。
    await frames(40);
    const bare = { drawn: await ev(`Boolean(${TUNE}?.matches('[data-state="panel"]'))`), low: await ev(low), top: (await quote()).top };
    assert.ok(!bare.drawn && before.bottom <= bare.low && before.bottom > edge, `${look}：场面没摆出来：整块画出来露到 ${edge}，字在 ${before.top}～${before.bottom}，${JSON.stringify(bare)}`);
    near(before.top, bare.top, `${look}：只有标题时那段字露着，却挪了`);
  } finally {
    await ev('window.__late()');
  }
  await until('晚画的内容画出来了', () => ev(`Boolean(${TUNE}?.matches('[data-state="panel"]'))`));
  await until('', async () => {
    now = await quote();
    return now && now.top >= 0 && now.bottom <= (await ev(low)) && Math.abs(now.top - before.top) > 40;
  }).catch(async () => {
    await shot(`panel-return-晚画-${look}`);
    throw new Error(`${look}：块里的内容晚画，那段字被盖住没再带：${before.top} → ${now?.top}，露到 ${await ev(low)}`);
  });
  await shot(`panel-return-晚画-${look}`);
  near(before.top, (await closed()).top, `${look}：内容晚画、补带过一回，收起没回到打开前的地方`);
}

check('panel-return', '「调整」收起时回到打开前的地方：预览里也是；看着效果时人滚过就停在滚到的地方，没滚过照样回去', async () => {
  const many = (from, count) => Array.from({ length: count }, (_, at) => `第 ${from + at} 段：按现有办法办理，遇到例外先问前台。`).join('\n\n');
  const DOC = `# 长段\n\n${many(1, 20)}\n\n引子在这里。\n\n${many(30, 30)}\n\n收尾。\n`;
  const name = await open(DOC, { shown: null });
  // 多存一版，好有旧版本可看；改的在引子下面，不挪它。
  await agent(name, '第 59 段', '第五十九段');
  const SOURCE = '.md-source > .cm-editor';
  await click(`${SOURCE} .cm-content > *`);
  await ev(`document.querySelector('${SOURCE} .cm-scroller').scrollTop = 0`);
  await until('引子画出来了', async () => {
    await sleep(100);
    if ((await lineAt('引子')) !== null) return true;
    await ev(`(() => { const box = document.querySelector('${SOURCE} .cm-scroller'); box.scrollTop += box.clientHeight * 0.8; })()`);
    return false;
  });
  await scrollLineTo('引子', 200);
  await sleep(300);
  const thread = await remark('引子在这里', '能不能短一点');
  await artifact('propose', { file: name, thread, say: '给你一块面板', ...PANEL, compute: `(inputs, artifact, kit) => inputs.brief > 0.5 ? kit.replace('收尾。', '完。') : []` });
  const PREVIEW = '.md-preview:not(.md-effect)';
  const views = {
    预览: { words: `${PREVIEW} .md-body`, scroller: PREVIEW, over: '.md-preview.md-effect' },
    编辑: { words: `${SOURCE} .cm-content`, scroller: `${SOURCE} .cm-scroller`, over: `${GHOST} .cm-scroller` },
  };
  /** 人用滚轮（手机上用手指）往下翻看效果那一层。 */
  const flick = async () => {
    const [x, from] = [120, IOS ? 420 : 400];
    if (!IOS) await frame.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y: from, deltaX: 0, deltaY: 220 });
    else {
      const touch = (type, y) => frame.call('Input.dispatchTouchEvent', { type, touchPoints: y === undefined ? [] : [{ x, y }] });
      await touch('touchStart', from);
      for (let n = 1; n <= 8; n++) await touch('touchMove', from - (220 * n) / 8), await sleep(16);
      await sleep(200);
      await touch('touchEnd');
    }
    await sleep(700);
  };
  const seen = [];
  if (!IOS) await page.call('Emulation.setDeviceMetricsOverride', { width: 600, height: DEVICE.height, deviceScaleFactor: 0, mobile: false });
  try {
  for (const [look, at] of Object.entries(views)) {
    await corners();
    await mode(look);
    const quote = () => wordsAt('引子在这里', at.words);
    const lower = async () => {
      await ev(`document.querySelector('${at.scroller}').scrollTop = 0`);
      // 编辑器只画眼前的行：一屏一屏翻到引子出来，再把它放到靠下的地方。
      await until('引子画出来了', async () => {
        await sleep(100);
        if ((await quote()) !== null) return true;
        await ev(`(() => { const box = document.querySelector('${at.scroller}'); box.scrollTop += box.clientHeight * 0.8; })()`);
        return false;
      });
      for (let n = 0; n < 3; n++) {
        await ev(`(() => { const box = document.querySelector('${at.scroller}'); box.scrollTop += ${(await quote()).top} - box.getBoundingClientRect().top - 620; })()`);
        await sleep(200);
      }
      return rested(quote);
    };
    // 带过去、放回来产品都是数着帧办的，机器忙时一帧要几百毫秒：带过去等它真的挪进露着的那一截，收起以后等够帧数（不该回去的也要等够才算数）。
    const opened = async () => {
      await corners();
      await openPanel(thread);
      await rested(tuneBox);
      let now;
      await until('', async () => {
        now = await quote();
        const seen = await ev(`document.querySelector('${at.scroller}').getBoundingClientRect().bottom`);
        return now && Math.abs(now.top - before.top) > 40 && now.top >= 0 && now.bottom <= seen;
      }).catch(() => { throw new Error(`${look}：打开时没带过去，这一条查不到：${before.top} → ${now?.top}`); });
      return rested(quote);
    };
    const closed = async () => {
      await fold();
      await frames(8);
      await sleep(400);
      return rested(quote);
    };
    // 窄窗口（块停底下）才一定把字带过去。
    let before = await lower();
    await opened();
    near(before.top, (await closed()).top, `${look}：收起后没回到打开前的地方`);
    await lateBlock(at, look, lower, quote, closed);
    // 动过滚轮（手指），哪怕正文一点没挪：也不回去。
    before = await lower();
    let brought = await opened();
    await ev(`document.querySelector('${at.scroller}').dispatchEvent(new ${IOS ? 'TouchEvent' : 'WheelEvent'}(${IOS ? "'touchmove'" : "'wheel'"}, { bubbles: true }))`);
    near(brought.top, (await closed()).top, `${look}：滚轮动过，收起还是跳回去了`);
    // 看着效果、没滚。
    before = await lower();
    await opened();
    await click('button', '最短');
    await until('效果盖上了', () => ev(`[...document.querySelectorAll('${at.over}')].some((one) => one.getClientRects().length > 0)`));
    await sleep(300);
    near(before.top, (await closed()).top, `${look}：看过效果、没滚，收起后没回到打开前的地方`);
    // 看着效果时人滚过。
    before = await lower();
    await opened();
    await click('button', '最短');
    await until('效果盖上了', () => ev(`[...document.querySelectorAll('${at.over}')].some((one) => one.getClientRects().length > 0)`));
    await sleep(300);
    const top = () => ev(`[...document.querySelectorAll('${at.over}')].find((one) => one.getClientRects().length > 0).scrollTop`);
    const was = await top();
    await flick();
    assert.ok((await top()) > was + 60, `${look}：效果那一层没滚动：${was} → ${await top()}`);
    await shot(`panel-return-${look}`);
    const stayed = await closed();
    assert.ok(!stayed || Math.abs(stayed.top - before.top) > 60, `${look}：看效果时滚过，收起又跳回去了：${before.top} → ${stayed?.top}`);
    seen.push(`${look}：打开前 ${Math.round(before.top)}，滚过以后 ${stayed ? Math.round(stayed.top) : '出了屏'}`);
    // 开着「调整」进旧版本：面板收起，画面停在点进去那一刻眼前的地方，不先跳回打开前。
    before = await lower();
    brought = await opened();
    await viewVersion(-1);
    await sleep(600);
    // 编辑里旧版本那一页自己排得高十来像素（不开面板进去也是），只认没跳回打开前。
    const old = (await rested(() => wordsAt('引子在这里', '.md-old :is(.md-body, .cm-content)'))).top;
    assert.ok(Math.abs(old - brought.top) < 16, `${look}：进旧版本时画面挪了：${brought.top} → ${old}`);
    await viewVersion(0);
    await sleep(400);
    near(brought.top, (await rested(quote)).top, `${look}：从旧版本回来，画面挪了`);
  }
  } finally {
    if (!IOS) await page.call('Emulation.setDeviceMetricsOverride', { width: DEVICE.width, height: DEVICE.height, deviceScaleFactor: 0, mobile: false });
  }
  return seen.join('；');
});

check('panel-orphan', '采纳删掉了被批注的那一节：收起、重开页面后从右上「调整」接着调，节回来、标记回到原处', async () => {
  const { name, thread } = await offered(PANEL_DOC, '影响办公');
  await take('最短');
  await diskIs(name, shortest(PANEL_DOC));
  await shownIs(shortest(PANEL_DOC));
  await saved();
  await fold();
  await until('标记收掉', async () => !(await markIds()).includes(thread));
  await openFromList(thread);
  await until('气泡写明原话改掉了', async () => (await each('[data-comment-said]')).join() === '这几个字已经改掉了');
  assert.match((await each('[data-comment-card] .cds-talk-where')).join(), /影响办公/);
  await visit(name);
  await shownIs(shortest(PANEL_DOC));
  await mode('编辑');
  await saved();
  await openFromTune();
  // 拉回「详细」：删掉的节和那半句都回来，一字不差。
  await dragTo(0);
  await adoptable();
  await click('button', '采纳');
  await diskIs(name, PANEL_DOC);
  await shownIs(PANEL_DOC);
  await saved();
  await until('标记回到引着的那一行', async () => (await lineOfMark(thread))?.includes('影响办公'));
});

check('panel-typing', '提交还没回来时人接着打字：两边都在，⌘Z 先退打的字、再退采纳', async () => {
  const { name } = await offered(PANEL_DOC, '影响办公');
  await click('button', '最短');
  await adoptable();
  holdCommit();
  await click('button', '采纳');
  await diskIs(name, shortest(PANEL_DOC));
  assert.equal(await real(), PANEL_DOC, '回执没到编辑器就套上了');
  // 人要打字得先点正文：盖着的那一层点一下就收起，不会打在看不见的地方。
  await click('.md-effect:not(.md-preview) .cm-line', '发放访客证');
  await until('回到真正文', async () => (await effectShown()) === null);
  await caret('发放访客证。');
  await enter('请带证件。');
  const typed = (content) => content.replace('发放访客证。', '发放访客证。请带证件。');
  await shownIs(typed(PANEL_DOC));
  net.held.release();
  const both = typed(shortest(PANEL_DOC));
  await diskIs(name, both);
  await shownIs(both);
  await saved();
  await undo();
  await shownIs(shortest(PANEL_DOC));
  await diskIs(name, shortest(PANEL_DOC));
  await undo();
  await shownIs(PANEL_DOC);
  await diskIs(name, PANEL_DOC);
  await redo();
  await redo();
  await shownIs(both);
  await diskIs(name, both);
});

// 写成了而回执拿不到：正文先到、那一步还没记下。真页面上的撤销键（Mac）、编辑那一排的两个按钮（手机）跟着这件事走。
check('panel-waiting', '采纳的回执拿不到：提交途中撤销不动字；改动到了正文时撤销先等着，记下那一步后退掉采纳，不退更早打的字', async () => {
  const name = await open(PANEL_DOC);
  const off = () => ev(`['undo', 'redo'].map((id) => document.querySelector('.ca-chrome .cc-bar [data-id="' + id + '"]')?.disabled ?? null)`);
  const offIs = async (wanted) => {
    if (IOS) await until(`按钮是 ${wanted}`, async () => (await off()).join() === wanted || Promise.reject(new Error((await off()).join())));
  };
  const press = () => (IOS ? click('.ca-chrome .cc-bar [data-id="undo"]') : undo());
  const again = () => (IOS ? click('.ca-chrome .cc-bar [data-id="redo"]') : redo());
  const typed = PANEL_DOC.replace('发放访客证。', '发放访客证。先打的。');
  await caret('发放访客证。');
  await enter('先打的。');
  await diskIs(name, typed);
  await saved();
  const thread = await remark('影响办公', '能不能短一点');
  await artifact('propose', { file: name, thread, say: '给你一块面板', ...PANEL });
  await openPanel(thread);
  const realIs = (wanted) => until(`真正文是 ${JSON.stringify(wanted)}`, async () => (await real()) === wanted || Promise.reject(new Error(await real())));
  await click('button', '最短');
  await adoptable();
  try {
    holdCommit();
    net.broken = /\/commit/;
    net.unheard = /\/operations/;
    await click('button', '采纳');
    await diskIs(name, shortest(typed));
    if (IOS) await frame.key('Escape'); // 气泡贴着底，收了它那一排才回来
    await offIs('true,true'); // 手机上只有那一颗能按，灰着就是不响应
    if (!IOS) await undo();
    assert.equal(await real(), typed, '提交途中撤销动了字');
    net.held.release();
    await realIs(shortest(typed));
    await offIs('false,true');
    await press();
    assert.equal(await real(), shortest(typed), '那一步还没记下，撤销却动了字');
    await offIs('false,false'); // 能按重做：取消这次等待
    net.unheard = null;
    await realIs(typed);
    await diskIs(name, typed);
    await saved();
    await offIs('false,false');
    await press();
    await realIs(PANEL_DOC);
    await diskIs(name, PANEL_DOC);
    await again();
    await again();
    await realIs(shortest(typed));
    await diskIs(name, shortest(typed));
  } finally {
    net.broken = net.unheard = null;
    net.held?.release();
  }
});

// 采纳提交扣着的时候人在采纳改到的几处前后乱改。固定种子，每轮一份新文件。
const ROUNDS_DOC = `# 通知\n\n开头一段。\n\n访客进入办公区需要先在前台登记，并佩戴访客证。\n\n中间一段。\n\n${WHY}## 办理方式\n\n前台确认身份后发放访客证。\n`;
/** 打字的地方：光标放到这几个字后面。前三处和采纳改的行隔着；后两处压在采纳改的行或删的节上。 */
const APART = ['开头一段。', '中间一段。', '发放访客证。'];
const ACROSS = ['访客进入办公区', '以往访客'];
const seeded = (seed) => () => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let x = Math.imul(seed ^ (seed >>> 15), seed | 1);
  x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
};

check('panel-rounds', '提交扣着时乱改一通（固定种子）：放行后屏上和文件一致，撤销到头回到原文，重做到头回到合并后的', async () => {
  const counted = { apart: 0, across: 0 };
  for (let seed = 1; seed <= 10; seed += 1) {
    const random = seeded(seed);
    const pick_ = (list) => list[Math.floor(random() * list.length)];
    const apart = seed % 5 !== 0; // 每五轮有一轮压在采纳改的地方上
    const log = [];
    try {
      const { name } = await offered(ROUNDS_DOC, '影响办公');
      await click('button', '最短');
      await adoptable();
      holdCommit();
      await click('button', '采纳');
      await diskIs(name, shortest(ROUNDS_DOC));
      await intoBody();
      const count = 1 + Math.floor(random() * 4);
      for (let at = 0; at < count; at += 1) {
        const place = apart ? pick_(APART) : pick_([...ACROSS, ...APART]);
        const word = pick_(['甲', '乙丙', '，丁', '戊己庚']);
        const kind = pick_(['type', 'type', 'delete', 'back']);
        if (random() < 0.4) {
          log.push('隔一会');
          await sleep(650); // 超过撤销历史归拢的间隔：另起一步
        }
        if (!(await real()).includes(place)) continue;
        await caret(place);
        log.push(`${kind} ${place} ${word}`);
        if (kind === 'delete') await frame.key('Backspace');
        else {
          await frame.type(word);
          if (kind === 'back') for (let k = 0; k < [...word].length; k += 1) await frame.key('Backspace');
        }
        if (random() < 0.25) {
          const before = await real();
          await undo();
          log.push('⌘Z');
          assert.equal(await real(), before, '提交途中撤销动了字');
        }
      }
      const typed = await real();
      net.held.release();
      await until('采纳套进来', async () => !(await real()).includes('并佩戴访客证'));
      await saved();
      const merged = await real();
      await diskIs(name, merged);
      const down = await allTheWay(undo);
      assert.equal(down.at(-1), ROUNDS_DOC, '撤销到头不是原文');
      // 打的字和采纳不挨着：撤销一路上经过「只有采纳」的样子（字先退、采纳后退）。
      if (apart) assert.ok(down.includes(shortest(ROUNDS_DOC)) || typed === ROUNDS_DOC, '撤销一路没经过只有采纳的样子');
      await diskIs(name, ROUNDS_DOC);
      const up = await allTheWay(redo);
      assert.equal(up.at(-1), merged, '重做到头不是合并后的');
      await diskIs(name, merged);
      counted[apart ? 'apart' : 'across'] += 1;
    } catch (error) {
      net.held?.release();
      throw new Error(`第 ${seed} 轮（${log.join('；')}）：${error.message}`);
    }
  }
  return `隔开的 ${counted.apart} 轮、压在一起的 ${counted.across} 轮`;
});

check('panel-refused', '提交被拒（文件已被别人改过）：打的字留着、撤销照常，效果不盖到正在打字的正文上', async () => {
  const { name } = await offered(PANEL_DOC, '影响办公');
  await click('button', '最短');
  await adoptable();
  holdCommit({ before: true });
  await click('button', '采纳');
  await intoBody();
  await caret('发放访客证。');
  await enter('请带证件。');
  const typed = (content) => content.replace('发放访客证。', '发放访客证。请带证件。');
  const theirs = (content) => content.replace('## 办理方式', '## 办理办法');
  await agent(name, '## 办理方式', '## 办理办法');
  net.held.release();
  await until('两边的都在', async () => (await real()) === theirs(typed(PANEL_DOC)));
  await saved();
  await diskIs(name, theirs(typed(PANEL_DOC)));
  await sleep(600); // 被拒之后会再算一遍：算完也不该盖上来
  assert.equal(await effectShown(), null, '效果盖在了正在打字的正文上');
  await undo();
  await shownIs(theirs(PANEL_DOC));
  await diskIs(name, theirs(PANEL_DOC));
});

check('panel-preview', '预览里也能看效果和采纳', async () => {
  const { name } = await offered(PANEL_DOC, '影响办公', '预览');
  await click('button', '最短');
  await until('预览里盖着效果', async () => {
    const seen = await effectShown();
    return seen?.includes('前台确认身份后发放访客证') && !seen.includes('并佩戴访客证');
  });
  assert.equal(await onDisk(name), PANEL_DOC);
  await shot('panel-preview');
  await adoptable();
  await click('button', '采纳');
  await diskIs(name, shortest(PANEL_DOC));
  await until('预览是采纳后的', () => ev(`(() => { const body = document.querySelector('.md-preview:not(.md-effect) .md-body'); return !body.textContent.includes('并佩戴访客证') && !body.textContent.includes('调整原因'); })()`));
  await until('盖的那一层收起', async () => (await effectShown()) === null);
  // 手机上面板停在下面时外框收起右下的「编辑」：收起面板它才回来。
  if (IOS) {
    assert.equal(await ev(`Boolean(document.querySelector('.ca-chrome .cc-plus [data-id="edit"]')?.getClientRects().length)`), false, '面板开着时「编辑」压在它上面');
    await fold();
  }
  await mode('编辑');
});

check('panel-entry', '选中归面板管的那段字：贴着的那一条最前面是滑杆，点了开那一块', async () => {
  const name = await open(PANEL_DOC, { shown: null });
  const thread = await remark('访客证', '能不能短一点');
  await artifact('propose', { file: name, thread, say: '给你一块面板', ...PANEL });
  await until('有了面板', async () => (await ev(`document.querySelector('.ca-chrome .cc-tr [data-id="tune"] .cc-count')?.textContent`)) === '1' || !IOS);
  const strip = IOS ? '.ca-chrome .cc-bar' : '.ca-chrome .cc-pop';
  const slider = `${strip} [data-id="panel"]`;
  const shown = () => ev(`Boolean(document.querySelector('${slider}')?.getClientRects().length)`);
  await pick('前台确认');
  await sleep(300);
  assert.equal(await shown(), false, '不归面板管的没有滑杆');
  await ev(`getSelection().removeAllRanges()`);
  await pick('访客证');
  await until('贴着的那一条上有滑杆', shown);
  assert.equal(await ev(`document.querySelector('${slider}') === [...document.querySelector('${strip}').querySelectorAll('button')].filter((node) => node.getClientRects().length)[${IOS ? 2 : 0}]`), true, IOS ? '它跟在「说一句」「再指一处」后面' : '它排在最前面');
  await click(slider);
  await until('开了那一块', blockOpen);
  await until('开的是它的面板', async () => (await each('button')).some((label) => label.trim() === '最短'));
  await fold();
});

check('panel-scroll', '长文：看效果时不跳；改在屏幕外时指出在哪边', async () => {
  const filler = (from, count) => Array.from({ length: count }, (_, at) => `第 ${from + at} 条：按现有办法办理。`).join('\n\n');
  const content = `# 长文\n\n引子在这里。\n\n${filler(1, 40)}\n\n访客进入办公区需要先在前台登记，并佩戴访客证。\n\n${filler(41, 10)}\n`;
  const name = await open(content, { shown: null });
  const thread = await remark('引子在这里', '后面那句能不能短一点');
  await artifact('propose', { file: name, thread, say: '给你一块面板', ...PANEL, compute: `(inputs, artifact, kit) => inputs.brief > 0.5 ? kit.replace('，并佩戴访客证', '') : []` });
  await openPanel(thread);
  const top = () => ev(`document.querySelector('.md-source > .cm-editor .cm-scroller').scrollTop`);
  const before = await top();
  await click('button', '最短');
  await until('指出改在下面', () => ev(`document.querySelector('.md-elsewhere:not([hidden])')?.textContent`));
  const place = () => ev(`[...document.querySelectorAll('.md-effect:not(.md-preview) .cm-line')].find((line) => line.textContent.includes('引子在这里'))?.getBoundingClientRect().top`);
  const was = await ev(`[...document.querySelector('.md-source > .cm-editor').querySelectorAll('.cm-line')].find((line) => line.textContent.includes('引子在这里')).getBoundingClientRect().top`);
  assert.ok(Math.abs((await place()) - was) <= 2, `效果一出来正文挪了：${was} → ${await place()}`);
  await shot('panel-elsewhere');
  const clear = await ev(`(() => { const chip = document.querySelector('.md-elsewhere').getBoundingClientRect(); const card = ${TUNE}.getBoundingClientRect(); return chip.right <= card.left || chip.left >= card.right || chip.bottom <= card.top || chip.top >= card.bottom; })()`);
  assert.ok(clear, '指路的按钮盖在面板上');
  await click('.md-elsewhere');
  await until('改的地方到眼前', () => ev(`!document.querySelector('.md-elsewhere:not([hidden])') && Boolean(document.querySelector('.md-effect:not([hidden]) .md-cut, .md-effect:not([hidden]) .md-new'))`));
  assert.equal(await top(), before, '真正文跟着滚了');
});

check('panel-unsure', '采纳的回答丢到总时限：打字照常存；查到后撤销历史换成平常的一步，页面不跳', async () => {
  const filler = (from, count) => Array.from({ length: count }, (_, at) => `第 ${from + at} 条：按现有办法办理。`).join('\n\n');
  const content = `# 长文\n\n引子在这里。\n\n${filler(1, 40)}\n\n访客进入办公区需要先在前台登记，并佩戴访客证。\n\n${filler(41, 30)}\n`;
  const adopted = content.replace('，并佩戴访客证', '');
  const typed = adopted.replace('引子在这里。', '引子在这里。补一句');
  const name = await open(content, { shown: null });
  const thread = await remark('引子在这里', '后面那句能不能短一点');
  await artifact('propose', { file: name, thread, say: '给你一块面板', ...PANEL, compute: `(inputs, artifact, kit) => inputs.brief > 0.5 ? kit.replace('，并佩戴访客证', '') : []` });
  await openPanel(thread);
  net.unheard = /\/(commit|operations\/[^/]+)$/;
  try {
    await take('最短');
    await diskIs(name, adopted);
    await until('说还不确定', async () => (await each('.cds-tune-block, .cds-tune-block *')).some((words) => words.includes('还不确定写进去没有')), 45_000);
    await caret('引子在这里。');
    await enter('补一句');
    await diskIs(name, typed);
    // 人翻到别处看着：收掉气泡，滚到中间。
    await ev(`document.querySelector('.md-source > .cm-editor .cm-scroller').scrollTop = 600`);
    await sleep(200);
    const top = () => ev(`document.querySelector('.md-source > .cm-editor .cm-scroller').scrollTop`);
    const before = await top();
    net.unheard = null;
    await until('查清了', async () => !(await each('.cds-tune-block, .cds-tune-block *')).some((words) => words.includes('还不确定')), 20_000);
    await sleep(600);
    assert.ok(Math.abs((await top()) - before) <= 2, `查清时页面跳了：${before} → ${await top()}`);
  } finally {
    net.unheard = null;
  }
  // 先退查清之前打的字，再退采纳。
  await undo();
  await diskIs(name, adopted);
  await undo();
  await diskIs(name, content);
});

// ---- 看效果时的界面 ----

const filler = (from, count) => Array.from({ length: count }, (_, at) => `第 ${from + at} 条：按现有办法办理。`).join('\n\n');
const POLISH_DOC = `# 通知\n\n引子在这里。\n\n${filler(1, 8)}\n\n访客进入办公区需要先在前台登记，并佩戴访客证。\n\n${WHY}## 办理方式\n\n前台确认身份后发放访客证。\n\n甲甲甲甲甲甲。\n乙乙乙乙乙乙。\n丙丙丙丙丙丙。\n\n${filler(20, 30)}\n`;
const LEAN = {
  title: '长短',
  controls: PANEL.controls,
  presets: PANEL.presets,
  compute: `(inputs, artifact, kit) => kit.merge(
    ...(inputs.brief > 0.5 ? [kit.replace('，并佩戴访客证', '')] : []),
    ...(inputs.brief > 0.8 ? [kit.drop('调整原因'), kit.replace('甲甲甲甲甲甲。\\n乙乙乙乙乙乙。\\n丙丙丙丙丙丙。', 'xyz')] : []),
  )`,
};
/** 页面上 `text` 开头的那一行（`within` 里的）：上边、正文左右两边。 */
const lineAt = (text, within = '.md-source > .cm-editor') => ev(`(() => {
  const line = [...document.querySelector(${JSON.stringify(within)}).querySelectorAll('.cm-line')].find((one) => one.textContent.startsWith(${JSON.stringify(text)}));
  if (!line) return null;
  const box = line.getBoundingClientRect(), style = getComputedStyle(line);
  return { top: box.top, left: box.left + parseFloat(style.paddingLeft), right: box.right - parseFloat(style.paddingRight) };
})()`);
const GHOST = '.md-effect:not(.md-preview) > .cm-editor';
const near = (a, b, what, by = 2) => assert.ok(Math.abs(a - b) <= by, `${what}：${a} → ${b}`);
const scrollLineTo = (text, y, within = '.md-source > .cm-editor') => ev(`(() => {
  const root = document.querySelector(${JSON.stringify(within)});
  const line = [...root.querySelectorAll('.cm-line')].find((one) => one.textContent.startsWith(${JSON.stringify(text)}));
  root.querySelector('.cm-scroller').scrollTop += line.getBoundingClientRect().top - root.querySelector('.cm-scroller').getBoundingClientRect().top - ${y};
})()`);

/** 一列变窄就要多折几行的长段落。 */
const long = (from, count) => Array.from({ length: count }, (_, at) => `第 ${from + at} 段：${'按现有办法办理，遇到例外先问前台。'.repeat(6)}`).join('\n\n');
const WRAP_DOC = `# 长段\n\n${long(1, 8)}\n\n引子在这里。\n\n${long(9, 8)}\n\n收尾。\n`;
/** 正文（`within` 里的）里这几个字现在画在哪。 */
const wordsAt = (words, within) => ev(`(() => {
  const walk = document.createTreeWalker(document.querySelector(${JSON.stringify(within)}), NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const at = walk.currentNode.data.indexOf(${JSON.stringify(words)});
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(walk.currentNode, at);
    range.setEnd(walk.currentNode, at + ${JSON.stringify(words)}.length);
    const box = range.getClientRects()[0];
    return { top: box.top, left: box.left, right: box.right, bottom: box.bottom };
  }
  return null;
})()`);

check('polish-aside', '「调整」开着时正文让开它、眼前头一行高度不变，关掉复原；重折把引着的字挤出屏时带回来；普通批注不动', async () => {
  const name = await open(WRAP_DOC, { shown: null });
  // 编辑器只画眼前的行：先滚到中间，要选的字才在页面上。
  const middle = async () => {
    // 编辑器只画眼前的行，行高又是估的：从头一屏一屏往下翻到引子画出来。
    await ev(`document.querySelector('.md-source > .cm-editor .cm-scroller').scrollTop = 0`);
    await until('引子画出来了', async () => {
      await sleep(100);
      if ((await lineAt('引子')) !== null) return true;
      await ev(`(() => { const box = document.querySelector('.md-source > .cm-editor .cm-scroller'); box.scrollTop += box.clientHeight * 0.8; })()`);
      return false;
    });
  };
  // 先让框有焦点：不然选字那一步会点第一行，滚回顶上。
  await click('.md-source > .cm-editor .cm-content > *');
  await middle();
  const thread = await remark('引子在这里', '能不能短一点');
  await artifact('propose', { file: name, thread, say: '给你一块面板', ...PANEL, compute: `() => []` });
  const QUOTE = '引子在这里';
  const EDIT = '.md-source > .cm-editor .cm-content';
  const column = () => lineAt('引子');
  // 引着的那一行滚成眼前头一行（顶上留白下面）：让开时留在原地的是它。
  const inEdit = async () => {
    await middle();
    const lead = await ev(`parseFloat(getComputedStyle(document.querySelector('${EDIT}')).paddingTop)`);
    await scrollLineTo(QUOTE, lead - 4);
    await sleep(200);
  };
  /** 正文能滚动的那一片到哪为止。 */
  const floor = () => ev(`document.querySelector('.md-source > .cm-editor .cm-scroller').getBoundingClientRect().bottom`);
  /** 正文能滚动的那一片多大。「调整」一开一收，它隔几帧才跟着变，字跟着重折：量之前先等它变完。 */
  const room = () => ev(`(() => { const { clientWidth, clientHeight } = document.querySelector('.md-source > .cm-editor .cm-scroller'); return clientWidth + '×' + clientHeight; })()`);
  const openBeside = async (size) => {
    await openPanel(thread);
    await until('正文给「调整」让开', async () => (await room()) !== size);
  };
  const foldBack = async (size) => {
    await fold();
    await until(`正文回到原来的大小（${size}）`, async () => (await room()) === size);
  };
  /** 打开、关上「调整」，量正文两边、滚动区的下沿和引着的字。 */
  const see = async (label, width, height) => {
    await inEdit();
    const quote = () => wordsAt(QUOTE, EDIT);
    const size = await rested(room);
    const before = { quote: await rested(quote), column: await rested(column), floor: await rested(floor) };
    await openBeside(size);
    const block = await rested(tuneBox);
    const beside = { quote: await rested(quote), column: await rested(column), floor: await rested(floor) };
    await shot(`polish-aside-${label}`);
    await foldBack(size);
    const after = { quote: await rested(quote), column: await rested(column), floor: await rested(floor) };
    const all = JSON.stringify({ before, block, beside, after });
    near(before.quote.top, beside.quote.top, `${label}：面板开着，引着的那一行挪了`);
    near(before.quote.top, after.quote.top, `${label}：关掉后那一行没回到原处`);
    near(before.column.left, after.column.left, `${label}：关掉后左边没复原`);
    near(before.column.right, after.column.right, `${label}：关掉后右边没复原`);
    near(before.floor, after.floor, `${label}：关掉后下沿没复原`);
    assert.ok(beside.quote.bottom <= height, `${label}：引着的字出了屏：${all}`);
    // 窄于 640 那一块停在底下，宽的停在右边。
    if (width < 640) {
      near(before.column.left, beside.column.left, `${label}：面板停在底下，正文不该左右挪`);
      near(before.column.right, beside.column.right, `${label}：面板停在底下，正文不该左右挪`);
      assert.ok(beside.floor <= block.top + 1, `${label}：正文伸到面板底下去了：${all}`);
    } else {
      assert.ok(beside.column.right <= block.left, `${label}：面板盖着正文：${all}`);
      assert.ok(beside.column.right < before.column.right, `${label}：正文没让开：${all}`);
      assert.ok(beside.column.right - beside.column.left >= 280, `${label}：正文收得太窄：${all}`);
    }
  };
  await see('wide', DEVICE.width, DEVICE.height);

  /** 引着的字原来在屏中下：打开「调整」时正文带过去；收起回到原处，人中间自己滚过就停在人滚到的地方。 */
  const comeBack = async (label, y) => {
    const quote = () => wordsAt(QUOTE, EDIT);
    const lower = async () => {
      await middle();
      await scrollLineTo(QUOTE, y);
      await sleep(300);
      return rested(quote);
    };
    const size = await rested(room);
    // 带过去、放回来都要等正文的尺寸停稳几帧才办：等它真的挪了，再等停稳。
    // 光看挪没挪不够：变窄重折也会把它推走，推到屏外；带过去的才在露着的那一截里。
    const opened = async (from) => {
      await openBeside(size);
      await rested(tuneBox);
      await until(`${label}：打开时把引着的字带过去（原来在 ${from.top}）`, async () => { const at = await quote(); return at && Math.abs(at.top - from.top) > 40 && at.top >= 0 && at.bottom <= (await floor()); });
      return rested(quote);
    };
    let before = await lower();
    await opened(before);
    await foldBack(size);
    await until(`${label}：收起后回到打开前的地方（${before.top}）`, async () => { const at = await quote(); return at && Math.abs(at.top - before.top) <= 2; });
    near(before.top, (await rested(quote)).top, `${label}：收起后没停在打开前的地方`);
    before = await lower();
    await opened(before);
    await ev(`document.querySelector('.md-source > .cm-editor .cm-scroller').scrollTop += 90`);
    await frames(8);
    const scrolled = await rested(quote);
    await foldBack(size);
    await frames(8);
    const stayed = await rested(quote);
    assert.ok(Math.abs(stayed.top - before.top) > 40, `${label}：人自己滚过，收起还是跳回去了：打开前 ${before.top}，滚到 ${scrolled.top}，收起后 ${stayed.top}`);
  };
  if (IOS) await comeBack('底下那一块', 640);

  if (!IOS) {
    // 折行变了之后点下面一段里的字，光标落在点的地方。
    await inEdit();
    const size = await rested(room);
    await openBeside(size);
    await rested(tuneBox);
    const target = await rested(() => wordsAt('第 9 段', EDIT));
    await frame.click(target.right, (target.top + target.bottom) / 2);
    await sleep(100);
    assert.equal(await around(5), '第 9 段|：按现有办', '折行变了之后点字，光标落错了地方');
    await foldBack(size);
    // 停在右边最窄的宽度、和再窄一个像素停到底下。
    for (const width of [640, 639]) {
      await page.call('Emulation.setDeviceMetricsOverride', { width, height: DEVICE.height, deviceScaleFactor: 0, mobile: false });
      try {
        await until(`窗口宽 ${width}`, () => ev(`innerWidth === ${width}`));
        await sleep(200);
        await see(String(width), width, DEVICE.height);
        if (width === 640) {
          // 这么窄时上面几段多折出许多行：引着的字原来在屏中下，会被挤出去。
          await middle();
          await scrollLineTo(QUOTE, 560);
          await sleep(200);
          const size = await rested(room);
          await openBeside(size);
          await rested(tuneBox);
          // 正文的宽停稳几帧以后才带：等它回到眼前。
          await until('引着的字被挤出屏后带回来', async () => { const at = await wordsAt(QUOTE, EDIT); return at && at.top >= 0 && at.bottom <= DEVICE.height; });
          await foldBack(size);
          await comeBack('右停最窄', 560);
        }
      } finally {
        await page.call('Emulation.setDeviceMetricsOverride', { width: DEVICE.width, height: DEVICE.height, deviceScaleFactor: 0, mobile: false });
      }
    }
    await sleep(200);
  }

  // 普通批注：正文不动。
  const plain = await remark('第 9 段', '这句要不要改');
  await inEdit();
  const unmoved = await rested(column);
  await pressMark(plain);
  await until('普通批注开着', async () => (await cards()).length === 1);
  const still = await rested(column);
  await fold();
  near(unmoved.left, still.left, '普通批注开着时正文挪了');
  near(unmoved.right, still.right, '普通批注开着时正文挪了');
});

/**
 * 从占位上面那一块选到下面那一块：选中的字、复制出去的字（预览里走浏览器默认的复制，页面读不到，是空串）。
 */
async function across(within) {
  await ev(`(() => {
    const gone = document.querySelector(${JSON.stringify(within)}).querySelector('.md-gone');
    const range = document.createRange();
    let [above, under] = [gone.previousElementSibling, gone.nextElementSibling];
    while (!above.textContent.trim()) above = above.previousElementSibling;
    while (!under.textContent.trim()) under = under.nextElementSibling;
    range.setStartBefore(above);
    range.setEndAfter(under);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  })()`);
  await sleep(100);
  const read = await ev(`(() => {
    let copied = '';
    const on = (event) => { copied = event.clipboardData.getData('text/plain'); };
    window.addEventListener('copy', on);
    document.execCommand('copy');
    window.removeEventListener('copy', on);
    const loose = document.querySelector(${JSON.stringify(within)}).querySelector('.md-gone');
    loose.style.userSelect = 'text';
    const would = getSelection().toString().includes('去掉了');
    loose.style.userSelect = '';
    return { selected: getSelection().toString(), copied, would };
  })()`);
  await ev('getSelection().removeAllRanges()');
  return read;
}

check('polish-cuts', '看效果时看得出删了什么：句中删的记号在删处，整节删掉留一行占位，记号挨着正文，拖来拖去不乱跳', async () => {
  const name = await open(POLISH_DOC, { shown: null });
  const thread = await remark('引子在这里', '能不能短一点');
  await artifact('propose', { file: name, thread, say: '给你一块面板', ...LEAN });
  await openPanel(thread);
  const put = async (preset) => {
    await click('button', preset);
    await until(`效果是「${preset}」`, async () => {
      const seen = await effectShown();
      return seen !== null && !seen.includes('并佩戴访客证') && seen.includes('以往访客') === (preset === '稍短');
    });
    await sleep(150);
  };
  // 要量的那一行放到屏幕上边：手机上气泡占着下面六成。
  const measure = async (first, ref) => {
    await put('稍短');
    await scrollLineTo(first, 0, GHOST);
    const was = (await rested(() => lineAt(ref, GHOST))).top;
    const at = (await lineAt(first, GHOST)).top - (await ev(`document.querySelector('${GHOST} .cm-scroller').getBoundingClientRect().top`));
    await put('最短');
    const gone = (await rested(() => lineAt(ref, GHOST))).top;
    await put('稍短');
    const back = (await rested(() => lineAt(ref, GHOST))).top;
    return { first, ref, at, was, gone, back };
  };
  await put('稍短');
  await scrollLineTo('访客进入', 60, GHOST);
  await sleep(150);
  await shot('polish-cuts-inline');
  const cut = await each('.md-effect .md-cut');
  const inlineGaps = await each('.md-effect .md-gap, .md-effect .md-gap-end');
  await put('最短');
  await shot('polish-cuts-section');
  const gone = await ev(`[...document.querySelectorAll('${GHOST} .md-gone')].map((node) => ({ text: node.textContent, height: node.getBoundingClientRect().height, select: getComputedStyle(node).userSelect, left: node.getBoundingClientRect().left + parseFloat(getComputedStyle(node).paddingLeft) }))`);
  const line = await lineAt('## 办理方式', GHOST);
  const marker = await ev(`(() => { const line = document.querySelector('${GHOST} .md-gap, ${GHOST} .md-gap-end'); if (!line) return null; const mark = getComputedStyle(line, line.matches('.md-gap') ? '::before' : '::after'); return { short: parseFloat(getComputedStyle(line).paddingLeft) - parseFloat(mark.left) - parseFloat(mark.width) }; })()`);
  const editable = await ev(`document.querySelector('${GHOST} .cm-content').getAttribute('contenteditable')`);
  const jumps = [await measure('访客进入', '访客进入'), await measure('## 办理方式', '前台确认'), await measure('以往访客', '## 办理方式')];
  await put('最短');
  await scrollLineTo('访客进入', 60, GHOST);
  await sleep(150);
  const chosen = await across(`${GHOST} .cm-content`);
  await adoptable();
  await click('button', '采纳');
  await diskIs(name, shortest(POLISH_DOC).replace('甲甲甲甲甲甲。\n乙乙乙乙乙乙。\n丙丙丙丙丙丙。', 'xyz'));
  await until('采纳后没有占位和记号', async () => (await each('.md-gone, .md-cut, .md-gap')).length === 0);
  assert.deepEqual(cut, ['。'], '句中删字的记号');
  assert.equal(inlineGaps.length, 0, '句中删字不该再在行边画短线');
  assert.deepEqual(gone.map((one) => one.text), ['去掉了：调整原因（3 行）']);
  assert.ok(gone[0].height < 40, `占位不止一行：${gone[0].height}`);
  assert.equal(gone[0].select, 'none');
  assert.equal(editable, 'false');
  assert.ok(chosen.would, '占位可选时选区会带上它，下面的断言才有分量');
  for (const words of [chosen.selected, chosen.copied]) {
    assert.ok(words.includes('登记。') && words.includes('办理方式') && !words.includes('去掉了'), `选区没跨过占位，或占位进了选区、复制的字：${JSON.stringify(chosen)}`);
  }
  near(gone[0].left, line.left, '占位没和正文对齐');
  assert.ok(marker && marker.short >= 0 && marker.short <= 8, `行级的短线不挨着正文：${JSON.stringify(marker)}`);
  for (const one of jumps) {
    near(one.at, 0, `「${one.first}」没停在最上面`);
    near(one.was, one.gone, `最上面是「${one.first}」时，去掉那一节后「${one.ref}」跳了`);
    near(one.was, one.back, `最上面是「${one.first}」时，拉回来后「${one.ref}」跳了`);
  }
});

const PREVIEW_DOC = `${PANEL_DOC}\n| 时段 | 地点 |\n| --- | --- |\n| 上午 | 一楼 |\n\n\`\`\`js\nconst floor = 1;\n\`\`\`\n\n1. 带证件\n2. 填表格\n3. 领卡片\n\n${filler(1, 30)}\n`;
/** 浏览器在 `within` 里实际画出来的列表序号（列表项的记号只有无障碍树里读得到）。 */
async function numbers(within) {
  const { result } = await frame.call('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(within)})` });
  const { nodes } = await frame.call('Accessibility.queryAXTree', { objectId: result.objectId, role: 'ListMarker' });
  return nodes.map((node) => node.name?.value?.trim()).filter((name) => /^\d/.test(name));
}
check('polish-preview', '预览里只标改了的字；删掉的有记号和占位；表格、代码块退回整块', async () => {
  const name = await open(PREVIEW_DOC, { shown: null });
  await mode('预览');
  const thread = await remark('影响办公', '能不能短一点', '.md-preview:not(.md-effect) .md-body');
  await artifact('propose', { file: name, thread, say: '给你一块面板', ...PANEL, compute: `(inputs, artifact, kit) => kit.merge(
    ...(inputs.brief > 0.5 ? [kit.replace('，并佩戴访客证', ''), kit.replace('确认身份后发放访客证', '核对身份后发放访客卡')] : []),
    ...(inputs.brief > 0.8 ? [kit.drop('调整原因'), kit.replace('| 一楼 |', '| 二楼 |'), kit.replace('floor = 1', 'floor = 2'), kit.replace('2. 填表格\\n', '')] : []),
  )` });
  await openPanel(thread);
  const look = () => ev(`(() => {
    const body = document.querySelector('.md-preview.md-effect:not([hidden]) .md-body');
    if (!body) return null;
    const all = (selector) => [...body.querySelectorAll(selector)];
    return {
      marked: all('.md-new').map((node) => node.tagName + ':' + node.textContent.replace(/\\s+/g, ' ').trim()),
      cuts: all('.md-cut').map((node) => node.textContent),
      gone: all('.md-gone').map((node) => [node.textContent, getComputedStyle(node).userSelect]),
      table: Boolean(body.querySelector('table')?.closest('.md-new')),
      code: Boolean(body.querySelector('pre')?.matches('.md-new')),
    };
  })()`);
  await click('button', '稍短');
  await until('盖着稍短', async () => (await effectShown())?.includes('访客卡'));
  await shot('polish-preview-words');
  const some = await look();
  await click('button', '最短');
  await until('盖着最短', async () => { const seen = await effectShown(); return seen?.includes('二楼') && !seen.includes('以往访客'); });
  await shot('polish-preview-section');
  const most = await look();
  const counted = await numbers('.md-preview.md-effect:not([hidden]) .md-body');
  const chosen = await across('.md-preview.md-effect:not([hidden]) .md-body');
  // 换来换去页面不跳：最上面分别是要删掉的那一段、删掉那一节下面的标题。
  const OVER = '.md-preview.md-effect';
  const yOf = (text) => ev(`[...document.querySelectorAll('${OVER} .md-body > *')].find((node) => node.textContent.startsWith(${JSON.stringify(text)}))?.getBoundingClientRect().top ?? null`);
  const jumps = [];
  for (const [first, ref] of [['调整原因', '办理方式'], ['以往访客', '办理方式'], ['办理方式', '前台']]) {
    await click('button', '稍短');
    await until('盖着稍短', async () => (await effectShown())?.includes('以往访客'));
    await ev(`(() => { const box = document.querySelector('${OVER}'); box.scrollTop += [...box.querySelectorAll('.md-body > *')].find((node) => node.textContent.startsWith(${JSON.stringify(first)})).getBoundingClientRect().top - box.getBoundingClientRect().top; })()`);
    const was = (await rested(async () => [await yOf(ref)]))[0];
    await click('button', '最短');
    await until('盖着最短', async () => !(await effectShown())?.includes('以往访客'));
    const gone = (await rested(async () => [await yOf(ref)]))[0];
    await click('button', '稍短');
    await until('盖着稍短', async () => (await effectShown())?.includes('以往访客'));
    const back = (await rested(async () => [await yOf(ref)]))[0];
    jumps.push({ first, ref, was, gone, back });
  }
  await fold();
  await mode('编辑');
  assert.deepEqual(some.marked, ['SPAN:核对身份后发放访客卡'], '只标改了的字');
  assert.deepEqual(some.cuts, ['。']);
  assert.deepEqual(most.gone, [['去掉了：调整原因（3 行）', 'none'], ['去掉了：填表格（1 行）', 'none']]);
  assert.deepEqual(counted, ['1.', '2.'], '占位占掉了一个序号');
  // `would`：同一段选区在占位可选时会带上它，这条断言才有分量。
  assert.ok(chosen.would && chosen.selected.includes('访客进入') && chosen.selected.includes('办理方式') && !chosen.selected.includes('去掉了'), `预览里占位进了选区：${JSON.stringify(chosen)}`);
  assert.ok(most.table, '表格整块标出来');
  assert.ok(most.code, '代码块整块标出来');
  assert.ok(most.marked.includes('SPAN:核对身份后发放访客卡'), JSON.stringify(most.marked));
  for (const one of jumps) {
    near(one.was, one.gone, `预览最上面是「${one.first}」时，去掉那一节后「${one.ref}」跳了`);
    near(one.was, one.back, `预览最上面是「${one.first}」时，拉回来后「${one.ref}」跳了`);
  }
});

check('polish-tap', '看效果时拖着选字、选中文字都不算点回正文；没拖动的点击才算', async () => {
  const name = await open(POLISH_DOC, { shown: null });
  const thread = await remark('引子在这里', '能不能短一点');
  await artifact('propose', { file: name, thread, say: '给你一块面板', ...LEAN });
  const seen = [];
  for (const [label, within] of [['编辑', `${GHOST} .cm-content`], ['预览', '.md-preview.md-effect:not([hidden]) .md-body']]) {
    if (label === '预览') await mode('预览');
    await openPanel(thread);
    await click('button', '稍短');
    await until('盖着效果', async () => { const text = await effectShown(); return text !== null && !text.includes('并佩戴访客证'); });
    if (label === '编辑') await scrollLineTo('访客进入', 60, GHOST);
    else await ev(`(() => { const box = document.querySelector('.md-preview.md-effect'); box.scrollTop += [...box.querySelectorAll('p')].find((node) => node.textContent.startsWith('访客进入')).getBoundingClientRect().top - box.getBoundingClientRect().top - 60; })()`);
    // 手机上拖是滚动，长按选字不发点击：没有「拖着选」这一步。
    let dragged = null;
    if (!IOS) {
      await pick('在前台登记', within);
      await sleep(100);
      dragged = { effect: (await effectShown()) !== null, selected: await ev('getSelection().toString()') };
      await ev('getSelection().removeAllRanges()');
    }
    const spot = await rested(() => wordsAt('需要先', within));
    await frame.click(spot.left + 2, (spot.top + spot.bottom) / 2);
    await until('点一下回到正文', async () => (await effectShown()) === null);
    seen.push({ label, dragged });
    // 手机上面板停在下面时外框收起切「编辑」的那一颗：切模式前先收。
    if ((await cards()).length > 0 || (IOS && await blockOpen())) await fold();
  }
  // 拖着选字算划过，手机上四角藏着。
  await corners();
  await mode('编辑');
  if (!IOS) for (const { label, dragged } of seen) assert.deepEqual(dragged, { effect: true, selected: '在前台登记' }, `${label}里拖着选字`);
});

check('polish-early', '刚换上效果、下一帧还没到就滚：停在滚到的地方，不被拉回去', async () => {
  const name = await open(POLISH_DOC, { shown: null });
  const thread = await remark('引子在这里', '能不能短一点');
  await artifact('propose', { file: name, thread, say: '给你一块面板', ...LEAN });
  await openPanel(thread);
  // 点一个组合，等那一份盖上、换好的当场（同一帧里）就把 `first` 滚到离顶上 `y` 处，回答停稳以后它在哪。
  const early = async (preset, first, y, there) => {
    await ev(`(() => {
      window.__early = false;
      const seen = new MutationObserver(() => {
        const box = document.querySelector('${GHOST} .cm-scroller');
        if (!box || !(${there})(box.textContent)) return;
        const line = [...box.querySelectorAll('.cm-line')].find((one) => one.textContent.startsWith(${JSON.stringify(first)}));
        if (!line) return;
        seen.disconnect();
        box.scrollTop += line.getBoundingClientRect().top - box.getBoundingClientRect().top - ${y};
        window.__early = true;
      });
      seen.observe(document.querySelector('.md-source'), { childList: true, subtree: true, characterData: true, attributes: true });
    })()`);
    await click('button', preset);
    // 机器很忙时算法会超过它的时限（每次 250 毫秒），面板照实说停下了：人会再点一下，这里也只在它这么说时再点。
    const slow = () => ev(`Boolean(${TUNE}?.textContent.includes('算得太久'))`);
    for (let tries = 1; ; tries += 1) {
      const done = await until(`「${preset}」换上时滚过了`, async () => (await ev('window.__early')) ? 'early' : (await slow()) && 'slow');
      if (done === 'early') break;
      assert.ok(tries < 5, `「${preset}」连着五次都算得太久`);
      await click('button', preset);
      await sleep(1000); // 比时限长：这句话要等新的一次有了结果才作数
    }
    return (await rested(() => ev(`(() => {
      const box = document.querySelector('${GHOST} .cm-scroller');
      const line = [...box.querySelectorAll('.cm-line')].find((one) => one.textContent.startsWith(${JSON.stringify(first)}));
      return line ? { y: line.getBoundingClientRect().top - box.getBoundingClientRect().top } : null;
    })()`))).y;
  };
  const drawn = await early('稍短', '访客进入', 60, `(text) => !text.includes('并佩戴访客证')`);
  const swapped = await early('最短', '## 办理方式', 0, `(text) => text.includes('去掉了')`);
  await fold();
  near(60, drawn, '刚盖上效果就滚');
  near(0, swapped, '刚换一份效果就滚');
});

check('polish-words', '采纳后那一行一眼读得懂', async () => {
  const name = await open(PANEL_DOC);
  const thread = await remark('影响办公', '能不能短一点');
  await artifact('propose', { file: name, thread, say: '给你一块面板', title: '写法', controls: [
    { id: 'tone', kind: 'choice', label: '语气', options: [{ value: 'formal', label: '正式' }, { value: 'plain', label: '平实' }], value: 'formal' },
    { id: 'brief', kind: 'slider', label: '详略', min: 0, max: 1, step: 0.1, value: 0.5, ends: ['精简', '展开'] },
    { id: 'keep', kind: 'toggle', label: '保留“调整原因”一节', value: true },
  ], presets: [{ label: '收一收', inputs: { tone: 'plain', brief: 0.2, keep: false } }], compute: `(inputs, artifact, kit) => kit.merge(
    ...(inputs.tone === 'plain' ? [kit.replace('需要先在', '先到')] : []),
    ...(inputs.keep ? [] : [kit.drop('调整原因')]),
  )` });
  await openPanel(thread, '收一收');
  await click('button', '收一收');
  await adoptable();
  await click('button', '采纳');
  await until('写着已采纳', async () => (await each('.cds-tune-done'))[0]?.trim() === '已采纳');
  // 半屏放不下时那行取值收着，字照样在。
  const note = await ev(`${TUNE}.querySelector('.cds-tune-block-note').textContent`);
  await shot('polish-words');
  await fold();
  assert.equal(note, '语气：平实 · 详略：偏精简 · 保留“调整原因”一节：关');
});

const TALL = {
  title: '版式',
  controls: [
    ...['语气', '称呼', '开头'].map((label, at) => ({ id: `c${at}`, kind: 'choice', label, look: 'cards', options: [{ value: 'a', label: '照旧', note: '现在的写法' }, { value: 'b', label: '换一种', note: '短一些的写法' }], value: 'a' })),
    { id: 'size', kind: 'slider', label: '详略', min: 0, max: 1, step: 0.1, value: 0.5, ends: ['精简', '展开'] },
    { id: 'keep', kind: 'toggle', label: '保留原因', value: true },
    { id: 'count', kind: 'stepper', label: '几条', min: 1, max: 9, value: 3 },
    { id: 'head', kind: 'text', label: '标题', maxLength: 20, value: '通知' },
    { id: 'last', kind: 'choice', label: '落款', options: [{ value: 'a', label: '有' }, { value: 'b', label: '无' }], value: 'a' },
  ],
  presets: [{ label: '收一收', inputs: { keep: false } }],
  compute: `(inputs, artifact, kit) => inputs.keep ? [] : [kit.drop('调整原因')]`,
};
check('polish-foot', '按钮栏不盖住控件：露一截的控件点得到它，走到按钮栏里的按钮面板不滚', async () => {
  const name = await open(PANEL_DOC);
  const thread = await remark('影响办公', '能不能换个版式');
  await artifact('propose', { file: name, thread, say: '给你一块面板', ...TALL });
  await openPanel(thread, '收一收');
  await rested(tuneBox);
  const region = `${TUNE}.querySelector('.cds-tune-block-scroll')`;
  const foot = `${TUNE}.querySelector('.cds-tune-block-foot')`;
  assert.ok((await ev(`${region}.getBoundingClientRect().bottom - ${foot}.getBoundingClientRect().top`)) <= 0.5, '滚的那一片伸到按钮栏底下去了');
  let tried = 0;
  for (let at = 1; at < TALL.controls.length; at += 1) {
    // 滚到这个控件只露出上面 24px。
    const hit = await ev(`(() => {
      const region = ${region}, control = region.querySelectorAll('.cds-tune-control')[${at}];
      region.scrollTop += control.getBoundingClientRect().top - (region.getBoundingClientRect().bottom - 24);
      const box = control.getBoundingClientRect(), seen = region.getBoundingClientRect();
      if (box.top > seen.bottom - 8) return null;
      const node = region.getRootNode().elementFromPoint(box.left + box.width / 2, Math.min(seen.bottom, box.bottom) - 6);
      return Boolean(node) && region.contains(node);
    })()`);
    if (hit === null) continue;
    tried += 1;
    assert.equal(hit, true, `第 ${at + 1} 个控件露着的那一截被别的东西盖着`);
  }
  assert.ok(tried >= 3, `量到的太少：${tried}`);
  await shot('polish-foot');
  await ev(`(() => { document.activeElement?.blur(); ${region}.scrollTop = 0; })()`);
  await sleep(100);
  await ev(`${foot}.querySelector('button:not([disabled])').focus()`);
  await sleep(250);
  const moved = await ev(`${region}.scrollTop`);
  await fold();
  assert.equal(moved, 0, '走到按钮栏里的按钮，面板自己滚了');
});

check('panel-swipe', '触屏上在滑杆上竖着滑是滚动，值不动；横着拖、点一下照常取值', async () => {
  if (!IOS) return '只在 iPhone 尺寸查';
  const name = await open(PANEL_DOC);
  const thread = await remark('影响办公', '能不能换个版式');
  await artifact('propose', { file: name, thread, say: '给你一块面板', ...TALL });
  await openPanel(thread, '收一收');
  await rested(tuneBox);
  const card = TUNE;
  const region = `${card}.querySelector('.cds-tune-block-scroll')`;
  const value = () => ev(`Number(${card}.querySelector('.cds-tune-slider-thumb').getAttribute('aria-valuenow'))`);
  const scrolled = () => ev(`${region}.scrollTop`);
  const touch = (type, at) => frame.call('Input.dispatchTouchEvent', { type, touchPoints: at ? [at] : [] });
  const swipe = async (from, dx, dy) => {
    await touch('touchStart', { x: from.x, y: from.y });
    for (let n = 1; n <= 8; n++) await touch('touchMove', { x: from.x + (dx * n) / 8, y: from.y + (dy * n) / 8 }), await sleep(16);
    await touch('touchEnd');
    await sleep(500);
  };
  /** 滑杆滚到面板中间，回答它上面靠右的一点。 */
  const onSlider = async () => {
    await ev(`(() => { const region = ${region}, at = region.querySelector('.cds-tune-slider').getBoundingClientRect(), seen = region.getBoundingClientRect(); region.scrollTop += (at.top + at.bottom - seen.top - seen.bottom) / 2; })()`);
    return settled(`() => { const box = ${card}.querySelector('.cds-tune-slider').getBoundingClientRect(); return { x: box.left + box.width * 0.8, y: box.top + box.height / 2, width: box.width }; }`);
  };
  let at = await onSlider();
  const [value0, scroll0] = [await value(), await scrolled()];
  await swipe(at, 4, -90);
  assert.equal(await value(), value0, '竖着滑把值改了');
  assert.ok((await scrolled()) > scroll0, `竖着滑没有滚动：${scroll0} → ${await scrolled()}`);
  at = await onSlider();
  await swipe(at, -at.width * 0.5, 3);
  const dragged = await value();
  assert.notEqual(dragged, value0, '横着拖没改值');
  at = await onSlider();
  await swipe(at, 0, 0);
  assert.notEqual(await value(), dragged, '点一下没取值');
  const seen = `${value0} → 竖滑不动 → 横拖 ${dragged} → 点 ${await value()}`;
  await fold();
  return seen;
});

check('draft-reload', '写到一半的批注：重新载入还在，换到别的文件看不到；发出去以后重新载入不再冒出来', async () => {
  const name = await open(DOC);
  await pick('第一段');
  await say();
  await write('写到一半');
  // 存底隔几十毫秒一次，关页面是硬关（不走 pagehide）：等存全了再关
  // 看宿主手里的那一格，不看页面里的：页面自己记上了，发给宿主的那条消息可能还没到，这时硬关就丢了最后几个字
  const saved = async (text) => (kept?.words ?? []).some((one) => one.text.includes(text));
  await until('存下了', () => saved('写到一半'));
  const words = () => each('[data-comment-card] textarea', '(node) => node.value');
  const parked = async () => (await markIds()).includes('parked');
  await visit(name);
  await until('没发的那条的标记', parked);
  const other = await open('# 另一份\n\n第一段。\n');
  assert.equal(await parked(), false, '别的文件上冒出来了');
  await visit(name);
  await until('没发的那条的标记', parked);
  await click('[data-mark="parked"]');
  await until('字还在', async () => (await words())[0] === '写到一半');
  await write('，写完了');
  await click('[data-cds-part=keep]');
  await until('记下了', async () => (await cards()).some((one) => one.includes('写到一半，写完了')));
  await until('底也清了', async () => !await saved('写到一半'));
  await visit(name);
  await until('发出去的那条', async () => (await markIds()).length > 0);
  await sleep(300);
  assert.deepEqual([await parked(), (await markIds()).length], [false, 1], '发出去的又冒出来了');
  return `${name} 的草稿在 ${other} 上看不到；发出去以后只有那一条批注`;
});

check('comment-once', '写下了、回答丢了：重新载入再点一次还是那一条，不多出来；回复也一样', async () => {
  const name = await open(DOC);
  const words = () => each('[data-comment-card] textarea', '(node) => node.value');
  const lost = async (act) => {
    net.broken = /^files\/[^/]+\/comments\/(create|reply)$/;
    try {
      await act();
      await until('说没存上', async () => (await each('[aria-label="通知"]')).join(' ').includes('测试台造的出错'));
    } finally {
      net.broken = null;
    }
  };
  // 宿主手里的那一格带着编号了，才硬关页面。
  const numbered = (text) => until('连编号一起存下', () => (kept?.words ?? []).some((one) => one.text.includes(text) && /peration/.test(one.text)));
  await pick('第一段');
  await say();
  const same = (state) => sameComposer(ev, `文档 ${IOS ? 'iPhone' : 'Mac'} ${state}`);
  await same('空的');
  await write('写到一半');
  await same('写了字');
  await lost(() => click('[data-cds-part=keep]'));
  assert.equal((await threads(name)).length, 1, '这一条本该已经存下');
  assert.equal((await words())[0], '写到一半');
  await shot('comment-once');
  await numbered('写到一半');
  await visit(name);
  await until('没发成的那条的标记', async () => (await markIds()).includes('parked'));
  await click('[data-mark="parked"]');
  await until('字还在', async () => (await words())[0] === '写到一半');
  await click('[data-cds-part=keep]');
  await until('草稿收走', async () => !(await markIds()).some((one) => one === 'parked' || one === 'draft'));
  const [thread, ...more] = await threads(name);
  assert.deepEqual([more.length, (await markIds()).length], [0, 1], '多出一条');

  await until('气泡是这一条', async () => (await cards()).some((one) => one.includes('写到一半')));
  await click('[data-comment-card] textarea');
  await write('再补一句');
  await lost(() => click('[data-cds-part=keep]'));
  assert.equal((await words())[0], '再补一句');
  await click('[data-cds-part=keep]');
  await until('框空了', async () => (await words())[0] === '');
  assert.deepEqual((await threadOf(name, thread.id)).messages.map((one) => one.text), ['写到一半', '再补一句']);
  await fold();
});

check('opening', '除了标题什么都没写的文档，打开就是编辑；人切过的照人的来', async () => {
  const to = async (name) => {
    await go(name);
    await until(`打开 ${name}`, () => ev(`document.querySelector('.ca-path').textContent === ${JSON.stringify(name)} && Boolean(document.querySelector('.cm-content'))`));
    return looking();
  };
  const names = { 'blank.md': '', 'title.md': '# 只有标题\n', 'written.md': DOC };
  for (const [name, content] of Object.entries(names)) await writeFile(at(name), content);
  assert.deepEqual([await to('blank.md'), await to('title.md'), await to('written.md')], ['编辑', '编辑', '预览']);
  await shot('opening-written');
  await to('title.md');
  await shot('opening-title');
  await mode('预览');
  await to('written.md');
  assert.deepEqual([await to('title.md'), await to('blank.md')], ['预览', '编辑']);
  await click('.md-source .cm-content');
  await until('正文有焦点', () => ev(`document.activeElement?.classList.contains('cm-content')`));
  await frame.type('直接写');
  await diskIs('blank.md', '直接写');
  return '空白的、只有标题的开在编辑，写了的开在预览；在只有标题的那份上切到预览，回来还是预览';
});

check('panel-old-version', '开着面板去看旧版本：面板和效果都收起；点右上「调整」先回到现在再打开，拨到一半的还在', async () => {
  const { name } = await offered(PANEL_DOC, '影响办公', '预览');
  await agent(name, '调整原因', '改这一条的原因');
  await until('多了一版', async () => (await onDisk(name)).includes('改这一条的原因'));
  await click('button', '最短');
  const short = async () => { const seen = await effectShown(); return Boolean(seen) && !seen.includes('并佩戴访客证'); };
  await until('看着效果', short);
  if (IOS) await fold();
  await viewVersion(-1);
  await until('旧版本', async () => (await oldText())?.includes('调整原因'));
  assert.equal(await blockOpen(), false, '面板还开着');
  assert.equal(await effectShown(), null, '效果还画着');
  await click('.ca-chrome .cc-tr [data-id="tune"]');
  await until('回到现在、面板开了', async () => (await oldText()) === null && blockOpen());
  await until('拨到一半的还在', short);
  await adoptable();
  await fold();
});

// 界面外框走通的那条线（和白板共用 chrome-steps.mjs），排在最前面。
checks.unshift(...docChromeChecks({
  ev, until, sleep, IOS, open, mode, caret, click, text, remark, agent, reload: visit,
  type: enter,
  press: (x, y) => frame.click(x, y),
  escape: () => frame.key('Escape'),
  touch: (type, touchPoints) => frame.call('Input.dispatchTouchEvent', { type, touchPoints }),
  hover: (x, y) => frame.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }),
  offline: (on) => { net.offline = on; if (on) for (const stream of net.streams) stream.destroy(); },
  reply: (file, thread, words) => artifact('reply', { file, thread, text: words }),
  slowComments: (on) => { if (on) hold('/comments'); else net.held?.release(); },
  propose: (file, thread) => artifact('propose', { file, thread, say: '给你一块面板', ...PANEL }),
  /** 把窗口改到这么宽；不给就改回原来的。 */
  resize: (width = DEVICE.width) => page.call('Emulation.setDeviceMetricsOverride', { width, height: DEVICE.height, deviceScaleFactor: 0, mobile: false }),
  shot,
}).map(([id, title, run]) => ({ id, title, run })));

const THREAD = 'coda://threads/00000000-0000-4000-8000-000000000001';
const PREVIEW = '.md-preview:not([hidden])';
const nowAt = (path) => until(`换到 ${path}`, async () => (await ev(`document.querySelector('.ca-path').textContent`)) === path);
const toasted = (words) => until(`说了「${words}」`, async () => (await each('[data-toast]')).some((one) => one.includes(words)));
/** 第 `n` 个（从 0 起）`selector` 离它所在滚动框顶上多远。 */
const offTop = (scroller, selector, n = 0, words = '') => ev(`(() => { const box = document.querySelector(${JSON.stringify(scroller)}); const one = [...box.querySelectorAll(${JSON.stringify(selector)})].filter((node) => node.textContent.includes(${JSON.stringify(words)}))[${n}]; return one ? Math.round(one.getBoundingClientRect().top - box.getBoundingClientRect().top) : null; })()`);
const nearTop = (what, ...args) => until(what, async () => { const y = await offTop(...args); return (y !== null && y >= -4 && y < 140) || Promise.reject(new Error(`离顶 ${y}`)); });
/** 退回去：Mac 点名字前面那一颗，iPhone 是 Coda 自己的返回（真客户端给一条 back 事件）。 */
const goBack = () => (IOS
  ? page.evaluate(`document.getElementById('view').contentWindow.postMessage({ codaView: 'event', name: 'back', value: { steps: 1 } }, '*')`)
  : click('.ca-chrome [data-action="back"]'));
/** 现在能退回哪：Mac 看那一颗的字，iPhone 看最后一次报给客户端的。 */
const backTo = async (name) => {
  if (IOS) return until(`能退回 ${name}`, async () => (net.backs.at(-1)?.at(-1) ?? null) === name);
  const title = () => each('.ca-chrome [data-action="back"]', '(node) => node.title');
  return until(`能退回 ${name}`, async () => (await title()).join() === (name ? `回到 ${name}` : ''));
};

check('headings-drawn', '画出来的标题和找标题那一份规则认的一样：几级、什么字、先后', async () => {
  // 元数据、夹着 \r 的各占一份；别的写法接成一篇，再加几篇随机拼的。
  const alone = ({ text }) => text.startsWith('---') || text.includes('\r');
  const docs = [HEADING_WAYS.filter((one) => !alone(one)).map(({ text }) => text).join('\n\n一段隔开。\n\n'), ...HEADING_WAYS.filter(alone).map(({ text }) => text), ...[1, 2, 3, 4, 5].map((seed) => pieced(seed, 60).text)];
  for (const text of docs) {
    await open(text, { shown: null, editing: false });
    const found = headingsOf(text).map(({ level, text: words }) => `${level} ${words}`);
    assert.ok(found.length > 0);
    const drawn = () => ev(`[...document.querySelectorAll('.md-preview :is(h1, h2, h3, h4, h5, h6)')].map((one) => one.localName[1] + ' ' + one.textContent.replace(/\\s+/g, ' ').trim())`);
    await until('标题都画出来了', async () => (await drawn()).length >= found.length, 5000).catch(() => {});
    assert.deepEqual(await drawn(), found);
  }
});

check('links', '链接：各类点了交给谁，文件在本页换过去、带的那一处只滚一次、能连着退回，打不开的说一句', async () => {
  const filler = (n, from = 0) => Array.from({ length: n }, (_, i) => `铺开的第 ${from + i + 1} 段。`).join('\n\n');
  const lines = Array.from({ length: 80 }, (_, i) => `行 ${i + 3}`).join('\n\n');
  await mkdir(at('docs'), { recursive: true });
  const plan = `# 计划\n\n[回总表](../links.md)\n\n${filler(30)}\n\n## 结论\n\n甲\n\n${filler(30, 30)}\n\n## 结论\n\n乙\n\n${filler(30, 60)}\n`;
  await writeFile(at('docs/plan.md'), plan);
  await writeFile(at('docs/草 稿.md'), '# 草稿\n\n只有一句。\n');
  await writeFile(at('docs/lines.md'), `# 按行\n\n${lines}\n`);
  await writeFile(at('docs/x.pdf'), 'x');
  const main = [
    '# 总表', '',
    `[计划](docs/plan.md) [第二个结论](docs/plan.md#结论-1) [草稿](<docs/草 稿.md>) [第 41 行](docs/lines.md#L41) [没有那一处](docs/plan.md#不存在)`, '',
    `[别的文件](docs/x.pdf#L3) [没有这个](nothing.md) [会话](${THREAD}) [邮件](mailto:someone@example.com) [网页](https://example.com/中文) [到末尾](#末尾)`, '',
    '<a href="javascript:window.__hacked=1">脚本</a> <a href="../../x.md">外面</a> [根](/etc/hosts)', '',
    filler(40), '', '## 末尾', '', filler(20), '',
  ].join('\n');
  await open(main, { name: 'links.md', shown: null, editing: false });
  await until('预览出来', () => ev(`Boolean(document.querySelector('${PREVIEW} h1'))`));
  await backTo(null);
  const titles = Object.fromEntries(await ev(`[...document.querySelectorAll('${PREVIEW} a')].map((one) => [one.textContent, one.title])`));
  assert.deepEqual(Object.keys(titles), ['计划', '第二个结论', '草稿', '第 41 行', '没有那一处', '别的文件', '没有这个', '会话', '邮件', '网页', '到末尾'], '走出工作目录的、脚本、根路径只剩字');
  assert.deepEqual([titles['第二个结论'], titles['草稿'], titles['会话'], titles['邮件'], titles['网页'], titles['到末尾']], ['docs/plan.md#结论-1', 'docs/草 稿.md', 'Coda 会话', 'someone@example.com', 'https://example.com/中文', '#末尾']);
  assert.ok((await ev(`document.querySelector('${PREVIEW}').innerText`)).includes('脚本 外面 根'));

  const link = (words) => click(`${PREVIEW} a`, words);
  Object.assign(net, { opened: [], copied: [] });
  await link('会话');
  await link('网页');
  await link('别的文件');
  await until('交出去三样', async () => net.opened.length === 3);
  const pdf = `${pathToFileURL(await realpath(at('docs/x.pdf'))).href}#L3`;
  assert.deepEqual(net.opened, [THREAD, 'https://example.com/%E4%B8%AD%E6%96%87', pdf]);
  await link('邮件');
  await toasted('已复制邮箱');
  assert.deepEqual(net.copied, ['someone@example.com']);
  await link('没有这个');
  await toasted('没有这个文件：nothing.md');
  await link('到末尾');
  await nearTop('滚到末尾那一节', PREVIEW, 'h2', 0, '末尾');
  await nowAt('links.md');

  // 换过去、退回来停在离开时那一处。
  await ev(`document.querySelector('${PREVIEW}').scrollTop = 0`);
  await link('第二个结论');
  await nowAt('docs/plan.md');
  await nearTop('停在第二个结论', PREVIEW, 'h2', 1);
  await backTo('总表');
  if (!IOS) {
    const [box] = await each('.ca-chrome [data-action="back"]', '(node) => { const box = node.getBoundingClientRect(); return [box.width, box.height]; }');
    assert.ok(box[0] >= 24 && box[1] >= 24, `点得到 ${box}`);
    await shot('link-followed');
  }
  await ev(`document.querySelector('${PREVIEW}').scrollTop = 0`);
  await goBack();
  await nowAt('links.md');
  await backTo(null);
  // 那一处只用一次：人自己再打开，停在离开时那一处。
  await go('docs/plan.md');
  await nowAt('docs/plan.md');
  await sleep(400);
  assert.equal(await ev(`document.querySelector('${PREVIEW}').scrollTop`), 0);
  await go('links.md');
  await nowAt('links.md');

  // 能连着退；人自己换了文件，这一串清掉。
  await link('计划');
  await nowAt('docs/plan.md');
  await link('回总表');
  await nowAt('links.md');
  await backTo('计划');
  if (IOS) assert.deepEqual(net.backs.at(-1), ['总表', '计划'], '从头到上一个，一层一个名字');
  await goBack();
  await nowAt('docs/plan.md');
  await backTo('总表');
  await goBack();
  await nowAt('links.md');
  await backTo(null);
  await link('草稿');
  await nowAt('docs/草 稿.md');
  await backTo('总表');
  await go('docs/plan.md');
  await nowAt('docs/plan.md');
  await backTo(null);
  await go('links.md');
  await nowAt('links.md');

  await link('没有那一处');
  await nowAt('docs/plan.md');
  await toasted('没找到那一处');
  await goBack();
  await nowAt('links.md');

  // 按行：打开时停在预览的、停在编辑的都滚到。
  await link('第 41 行');
  await nowAt('docs/lines.md');
  await nearTop('预览停在第 41 行', PREVIEW, 'p', 0, '行 22');
  await mode('编辑');
  await goBack();
  await nowAt('links.md');
  await link('第 41 行');
  await nowAt('docs/lines.md');
  await nearTop('编辑停在第 41 行', '.cm-scroller', '.cm-line', 0, '行 22');
  await goBack();
  await nowAt('links.md');

  // 批注气泡里的链接：相对路径从工作目录根算；「编辑」点得到的范围够大、不压别的。
  await ev(`document.querySelector('${PREVIEW}').scrollTop = 0`);
  // 画出来的字和写的不一样，不走 remark()（它拿写的字认气泡）。
  await pick('总表', PREVIEW);
  await say();
  await write(`看 [计划](docs/plan.md) 和 ${THREAD}。然后 [外面](../x.md) [邮件](mailto:someone@example.com)`);
  await click('[data-cds-part=keep]');
  await until('气泡出来', async () => (await cards()).some((one) => one.includes('然后')));
  const inCard = () => each('[data-comment-card] a', '(node) => [node.textContent, node.title]');
  assert.deepEqual(await inCard(), [['计划', 'docs/plan.md'], [THREAD, 'Coda 会话'], ['邮件', 'someone@example.com']]);
  assert.ok((await cards())[0].includes('[外面](../x.md)'), '打不开的留原文');
  // 「编辑」这种字链接点得到的范围够大、不压别的。（现在卡片认不出自己写的话，「编辑」不出现，照它的样子放一颗量。）
  const [edit] = await each('[data-comment-card] .cds-talk-meta', `(meta) => { const node = document.createElement('button'); node.className = 'cds-talk-link'; node.textContent = '编辑'; meta.append(node); const box = node.getBoundingClientRect(); const hit = [...meta.children].filter((one) => one !== node).some((one) => { const other = one.getBoundingClientRect(); return other.right > box.left + 0.5 && other.left < box.right - 0.5 && other.bottom > box.top && other.top < box.bottom; }); node.remove(); return { width: box.width, height: box.height, hit }; }`);
  assert.ok(edit.width >= (IOS ? 44 : 24) && edit.height >= 24 && !edit.hit, JSON.stringify(edit));
  Object.assign(net, { opened: [], copied: [] });
  // 长地址折成两行，整个框的正中不在字上：点第一行。
  const [spot] = await each('[data-comment-card] a', `(node) => { const [first] = node.getClientRects(); return node.textContent.startsWith('coda://') ? { x: first.left + 8, y: first.top + first.height / 2 } : null; }`).then((all) => all.filter(Boolean));
  await frame.click(spot.x, spot.y);
  await until('交给客户端', async () => net.opened.length === 1);
  assert.deepEqual(net.opened, [THREAD]);
  assert.equal((await cards()).length, 1, '点链接不收气泡');
  await shot('link-comment');
  await click('[data-comment-card] a', '计划');
  await nowAt('docs/plan.md');
  await backTo('总表');
  await goBack();
  await nowAt('links.md');
  assert.equal(await ev('window.__hacked ?? null'), null);
});

check('file-action', '从文件菜单点开（args.file）：照给的绝对路径打开、停在那一行，开着时点了别的换过去，走开了再点回来，大写的扩展名也开，工作目录外面的说清楚', async () => {
  await mkdir(at('docs'), { recursive: true });
  await writeFile(at('docs/点开.md'), `# 按行\n\n${Array.from({ length: 80 }, (_, i) => `行 ${i + 3}`).join('\n\n')}\n`);
  await writeFile(at('READ.MD'), '# 大写\n\n只有一句。\n');
  let opening = 100;
  const argsOf = (path, more) => ({ action: 'open-artifact', file: { name: basename(path), path, writable: true, ...more } });
  /** 视图已经开着，人在菜单里又点了一次「在 Artifacts 中打开」。 */
  const act = (path, more = {}) => page.evaluate(`document.getElementById('view').contentWindow.postMessage({ codaView: 'event', name: 'context', value: ${JSON.stringify({ session: SESSION, opening: ++opening, args: argsOf(path, more) })} }, '*')`);
  await visit(argsOf(at('docs/点开.md'), { line: 41 })); // 视图还没开着：打开它的就是这一次
  await nowAt('docs/点开.md');
  await nearTop('停在第 41 行', PREVIEW, 'p', 0, '行 22');
  await act(at('READ.MD'));
  await nowAt('READ.MD');
  await until('大写扩展名的也画出来', () => ev(`document.querySelector('${PREVIEW} h1')?.textContent === '大写'`));
  await act(at('docs/点开.md'), { line: 61 });
  await nowAt('docs/点开.md');
  await nearTop('照这次的行号', PREVIEW, 'p', 0, '行 32');
  const outside = await mkdtemp(join(tmpdir(), 'coda-artifacts-outside-'));
  try {
    await writeFile(join(outside, '外面的.md'), '# 外面的\n');
    await act(join(outside, '外面的.md'));
    await until('说清为什么打不开', () => ev(`document.querySelector('.ca-files-fault')?.textContent === '「外面的」打不开：文件不在会话的工作目录之内'`));
  } finally {
    await rm(outside, { recursive: true, force: true });
  }
  await act(at('docs/点开.md'));
  await nowAt('docs/点开.md');
});

check('file-uploads', '上传目录里的文件（聊天里的附件）：按绝对路径打开；同一份开着时连点几个行号都跳、不重新载入、正打着的字不丢，看着旧版本时点了回到现在的；附件之间的链接照样走', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'coda-artifacts-uploads-')));
  const long = join(dir, '附件', '长.md');
  const other = join(dir, '附件', '另一份.md');
  uploads = dir;
  try {
    await mkdir(join(dir, '附件'), { recursive: true });
    await writeFile(long, `[另一份](另一份.md)\n\n${Array.from({ length: 80 }, (_, i) => `行 ${i + 3}`).join('\n\n')}\n`);
    await writeFile(other, '# 另一份\n\n只有一句。\n');
    let opening = 200;
    const args = (line) => ({ action: 'open-artifact', file: { name: '长.md', path: long, writable: true, ...(line ? { line } : {}) } });
    const act = (line) => page.evaluate(`document.getElementById('view').contentWindow.postMessage({ codaView: 'event', name: 'context', value: ${JSON.stringify({ session: SESSION, opening: ++opening, args: args(line) })} }, '*')`);
    await visit(args(41));
    await nowAt(long);
    await nearTop('停在第 41 行', PREVIEW, 'p', 0, '行 22');
    await ev(`void (document.querySelector('${PREVIEW}').dataset.kept = '1')`);
    for (const [line, words] of [[61, '行 32'], [101, '行 52'], [21, '行 12']]) {
      await act(line);
      await nearTop(`跳到第 ${line} 行`, PREVIEW, 'p', 0, words);
    }
    await ev(`void (document.querySelector('${PREVIEW}').scrollTop = 0)`);
    await act(21); // 同一行再点一次
    await nearTop('滚走了再点同一行', PREVIEW, 'p', 0, '行 12');
    assert.equal(await ev(`document.querySelector('${PREVIEW}').dataset.kept`), '1', '没有重新挂');

    // 正打着字时点：字还在，也照样跳。
    await mode('编辑');
    await caret('行 12');
    await frame.type('打着的字');
    await act(101);
    await nearTop('编辑时跳到第 101 行', '.cm-scroller', '.cm-line', 0, '行 52');
    await until('打的字进了文件', async () => (await readFile(long, 'utf8')).includes('\n行 12打着的字\n'));

    // 看着旧版本时点：行号说的是现在这一份，回到现在的再跳。
    await viewVersion(-1);
    await until('在看旧版本', () => ev(`Boolean(document.querySelector('.md-old'))`));
    await act(61);
    await until('回到现在的', () => ev(`!document.querySelector('.md-old')`));
    await nearTop('回来以后跳到第 61 行', '.cm-scroller', '.cm-line', 0, '行 32');

    // 附件之间的链接：从这一份的文件夹算起，退得回来。
    await mode('预览');
    await ev(`void (document.querySelector('${PREVIEW}').scrollTop = 0)`);
    await click(`${PREVIEW} a`, '另一份');
    await nowAt(other);
    await goBack();
    await nowAt(long);
    // 页面里换过去又换回来的，再点它还是跳，不重新挂。
    await ev(`void (document.querySelector('${PREVIEW}').dataset.kept = '2')`);
    await act(81);
    await nearTop('换回来以后再点', PREVIEW, 'p', 0, '行 42');
    assert.equal(await ev(`document.querySelector('${PREVIEW}').dataset.kept`), '2');
  } finally {
    uploads = null;
    await rm(dir, { recursive: true, force: true });
  }
});

// 焦点（harness-focus.mjs，和白板的在同一份里）。
checks.push(...focusTextChecks({
  turns, ev, until, sleep, IOS, open, mode, caret, pick, shot, frame: () => frame, agent, artifact, net, viewVersion, reviewing, remark, say, write, ALL, click, each, onDisk, get buffer() { return plugin.buffer; }, SESSION, SIBLING, go, hold, text,
  artifactAs: (session) => (operation, input) => operations.get(`${ARTIFACT_KIND} ${operation}`)(input, { caller: { local: true, parent: { kind: 'coda/thread@1', id: session } } }),
  /** 模块现在记着的指着的，没有是 null。 */
  pointed: async (id) => (await (await services.get('files')(new Request(`http://service/files/${id}/focus`), { caller: { local: true }, signal: new AbortController().signal })).json()).point,
}).map(([id, title, run]) => ({ id, title, run })));

// 指得回（harness-back.mjs）。
checks.push(...backTextChecks({ each, placeOld: (name, version) => placeOld(name, { buffer: plugin.buffer, session: SESSION, workspace: WORKSPACE, state: join(WORK, 'state') }, version), ev, until, sleep, IOS, open, mode, caret, pick, shot, frame: () => frame, agent, artifact, net, viewVersion, reviewing, remark, say, write, click, onDisk, hold, fold, markIds, disk: at, POP }).map(([id, title, run]) => ({ id, title, run })));

// 按 ↑ 当场开始（start-steps.mjs，三种格式一套）。
const STARTED = ['发布前先跑一遍清单，每一项都要有人签字。', '第二段先放着，等数字出来。'];
const startPost = async (file, path, body) => {
  const { id } = await plugin.buffer.open({ session: SESSION, path: file });
  return (await services.get('files')(new Request(`http://service/files/${id}/${path}`, { method: 'POST', body: JSON.stringify(body) }), { caller: { local: true }, signal: new AbortController().signal })).json();
};
checks.push(...startSteps({
  ev, until, sleep, click, artifact, starts, SESSION,
  shot: (name) => shot(`文档-${IOS ? 'iPhone' : 'Mac'}-${name}`),
  open: () => open(`# 当场开始\n\n${STARTED.join('\n\n')}\n`, { shown: null }),
  compose: async (n, words) => {
    await pick(['先跑一遍清单', '等数字出来'][n]);
    await say();
    await write(words);
  },
  card: async (id) => {
    const opened = async () => (await cards()).length > 0;
    const own = await until('气泡自己开了', opened, 3000).then(() => true, () => false);
    if (!own) await pressMark(id);
    await until('气泡开了', opened);
    return own;
  },
  away: () => fold(),
  ask: (file) => artifact('point', { file, at: '先跑一遍清单', say: '这一句还要留着吗？', choices: ['留着', '删掉'] }),
  write: async (file, item) => {
    await tool('read', { file });
    return tool('write', { file, item, edits: [{ old: '第二段先放着', new: '不该写进去的' }] });
  },
  queue: (file, action, body) => startPost(file, `queue/${action}`, body),
  reopen: (file, id) => startPost(file, 'comments/resolve', { thread: id, resolved: false, session: SESSION }),
  comment: (file, body) => startPost(file, 'comments/create', { anchor: '', label: '整份文档', location: {}, session: SESSION, ...body }),
  OTHER: SIBLING, closeList,
}).map(([id, title, run]) => ({ id, title, run })));

// 图（harness-mermaid.mjs）。放在最后：前面的步骤留下的画面不受影响。
checks.push(...mermaidChecks({ ev, until, sleep, IOS, open, mode, caret, pick, shot, frame: () => frame, page: () => page, agent, artifact, net, remark, say, write, ALL, click, each, onDisk, at, settled, frames, cards, markIds, pressMark, fold, threads, hold, visit, go, saved, corners, viewVersion, threadOf, openPanel, effectShown, PLUGIN, ROOT, WORK, POP }).map(([id, title, run]) => ({ id, title, run })));

// ---- 跑 ----

const watchdog = setTimeout(() => {
  console.error(`测试台超过 ${TOTAL_MS / 1000} 秒，停止`);
  finish(1);
}, TOTAL_MS);
async function finish(code) {
  clearTimeout(watchdog);
  await browser.close();
  server.closeAllConnections();
  server.close();
  await plugin.buffer.close().catch((error) => console.error(`缓冲层关闭时出错：${error.message}`));
  await rm(WORKSPACE, { recursive: true, force: true });
  process.exit(code);
}

let failed = 0;
const passedIds = new Set();
try {
  console.log(`${(await browser.version()).product}，${IOS ? 'iPhone' : 'Mac'} ${DEVICE.width}×${DEVICE.height}`);
  // --quick 认整个编号，--only 认开头。
  const wanted = checks.filter(({ id }) => !ONLY || (QUICK ? QUICK.includes(id) : ONLY.some((one) => id.startsWith(one))));
  if (wanted[0]?.id !== 'isolated') { // isolated 自己开页面
    await writeFile(at('first.md'), DOC);
    await visit('first.md');
    await shownIs(DOC);
  }
  let skipped = 0;
  let passed = 0;
  for (const [index, { id, title, run }] of wanted.entries()) {
    if (SKIPPED.has(id)) {
      skipped += 1;
      console.log(`– ${id}  ${title}\n    先跳过：等「${SKIPPED.get(id)}」搬过来再改`);
      continue;
    }
    const began = Date.now();
    // 上一步划过的话四角还藏着：每一步从露着开始。
    await corners().catch(() => {});
    try {
      const seen = await browser.during(run());
      passed += 1;
      passedIds.add(id);
      console.log(`✓ ${id}  ${title}（${((Date.now() - began) / 1000).toFixed(1)} 秒）${seen ? `\n    ${seen}` : ''}`);
    } catch (error) {
      failed += 1;
      console.log(`✗ ${id}  ${title}\n    ${String(error.message ?? error).split('\n').slice(0, 12).join('\n    ')}`);
      if (browser.lost) {
        console.log(`\n停在第 ${index + 1} 步 ${id}，后面 ${wanted.length - index - 1} 步没跑：${browser.lost.message}`);
        break;
      }
      await shot(`failed-${id}`).catch(() => {});
    }
    net.held?.release();
    Object.assign(net, { offline: false, lose: null, delay: 0 });
  }
  // 断线、没有回答时浏览器自己会记一条载入失败，不算。
  const problems = pages.flatMap((one) => one.problems).filter((one) => !/Failed to load resource|net::ERR|focus-without-user-activation/.test(one));
  if (problems.length > 0) {
    failed += 1;
    console.log(`✗ console  页面里有没处理的错误\n    ${problems.slice(0, 8).join('\n    ')}`);
  } else if (!browser.lost) {
    passed += 1;
    console.log('✓ console  页面里没有没处理的错误');
  }
  console.log(`\n${passed} 项通过，${failed} 项不通过，${skipped} 项先跳过；截图在 ${SHOTS}`);
} catch (error) {
  failed += 1;
  console.error('测试台没跑完：', error);
}
// --quick：清单里的每一步都要通过。跳过的、没跑到的不算过；测试台里没有这个编号（改了名、删了）也落在这里。
const missed = (QUICK ?? []).filter((id) => !passedIds.has(id));
if (missed.length) console.log(`--quick 清单里没通过或没跑到：${missed.join('、')}`);
await finish(failed || missed.length ? 1 : 0);
