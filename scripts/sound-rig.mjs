// 放音的台子：真的插件模块、真的宿主页（外面一页、沙箱框、安全策略、桥都照客户端复刻，harness-host.mjs），本机无头 Chrome 或系统的 WebKit。
// 框里先垫一段（INSIDE）：
// - 不出声：凡是接到扬声器的都先过一层 -120 dB。不用零：输出全是零时系统会把声音线程降速。Chrome 另带 --mute-audio。
// - 收声：同一处把混好的那一份原样收回来，带帧号，交给台子逐点比。
// - 听外面吩咐：框是跨来源的，外面够不着它，所以用 postMessage 递一句进去、把答话递出来，两个浏览器一个走法。
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import * as plugin from '../plugin/main.mjs';
import { ARTIFACT_KIND } from '../plugin/lib/protocols.mjs';
import { ENTRY, TYPES, entryHtml, hostPage, relay, spawnHere } from './harness-host.mjs';
import { chrome, webkit } from './inside-browsers.mjs';
import { mockStart } from './start-rig.mjs';
import { mockTurns } from './turns-rig.mjs';

const PLUGIN = fileURLToPath(new URL('../plugin/', import.meta.url));
export const SESSION = 'harness-session';
const QUIET = 1e-6;
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const BLOCK = 128, HELD = 64; // 声音线程一次给 128 帧，攒 64 次交一回
const TAP = `class Tap extends AudioWorkletProcessor {
  constructor() { super(); this.fresh(); }
  fresh() { this.data = new Float32Array(${2 * BLOCK * HELD}); this.frames = new Float64Array(${HELD}); this.n = 0; }
  process([input], [output]) {
    const left = input[0], right = input[1] ?? left, from = this.n * ${2 * BLOCK};
    this.frames[this.n] = currentFrame;
    if (left) for (let i = 0; i < ${BLOCK}; i += 1) { this.data[from + 2 * i] = left[i]; this.data[from + 2 * i + 1] = right[i]; }
    for (const [i, to] of output.entries()) if (input[i] ?? left) to.set(input[i] ?? left);
    this.n += 1;
    if (this.n === ${HELD}) { this.port.postMessage([this.frames.buffer, this.data.buffer], [this.frames.buffer, this.data.buffer]); this.fresh(); }
    return true;
  }
}
registerProcessor('tap', Tap);`;

const INSIDE = (origin) => `<script>(() => {
  const real = window.fetch.bind(window), rig = window.rig = { errors: [], tapped: null, context: null, secure: window.isSecureContext };
  window.addEventListener('error', (event) => rig.errors.push(String(event.message)));
  window.addEventListener('unhandledrejection', (event) => rig.errors.push(String(event.reason?.stack ?? event.reason)));
  document.addEventListener('securitypolicyviolation', (event) => rig.errors.push('安全策略拦下：' + event.violatedDirective + ' ' + event.blockedURI));
  const connect = AudioNode.prototype.connect, sinks = new WeakMap();
  const sinkOf = (context) => {
    if (sinks.has(context)) return sinks.get(context);
    const sink = context.createGain(), quiet = context.createGain();
    quiet.gain.value = ${QUIET};
    connect.call(sink, quiet);
    connect.call(quiet, context.destination);
    sinks.set(context, sink);
    rig.context = context;
    rig.sent = Promise.resolve();
    rig.tapped = context.audioWorklet ? context.audioWorklet.addModule(${JSON.stringify(origin)} + '/tap.js').then(() => {
      const tap = new AudioWorkletNode(context, 'tap', { channelCount: 2, channelCountMode: 'explicit', outputChannelCount: [2] });
      tap.port.onmessage = ({ data }) => { rig.sent = rig.sent.then(async () => real(${JSON.stringify(origin)} + '/capture', { method: 'POST', body: new Uint8Array(await new Blob(data).arrayBuffer()) })); };
      connect.call(sink, tap);
      connect.call(tap, quiet);
      return true;
    }) : Promise.resolve(false);
    return sink;
  };
  AudioNode.prototype.connect = function (to, ...rest) {
    if (!(to instanceof AudioDestinationNode) || to.context instanceof OfflineAudioContext) return connect.call(this, to, ...rest);
    connect.call(this, sinkOf(this.context), ...rest);
    return to;
  };
  // 起了几个源、放完了几个：放完的才放得掉它那块声音。
  const start = AudioBufferSourceNode.prototype.start;
  Object.assign(rig, { started: 0, ended: 0 });
  AudioBufferSourceNode.prototype.start = function (...given) {
    rig.started += 1;
    this.addEventListener('ended', () => { rig.ended += 1; }, { once: true });
    return start.apply(this, given);
  };
  window.addEventListener('message', async ({ data, source }) => {
    if (source !== parent || !data?.rig) return;
    let answer;
    try { answer = { value: JSON.stringify(await (0, eval)(data.code)) ?? 'null' }; } catch (error) { answer = { error: String(error?.stack ?? error) }; }
    parent.postMessage({ rigAnswer: data.rig, ...answer }, '*');
  });
})();</script>`;
const OUTSIDE = `<script>(() => {
  const answers = window.rigAnswers = {};
  window.rigAsk = (id, code) => { document.getElementById('view').contentWindow.postMessage({ rig: id, code }, '*'); return true; };
  window.addEventListener('message', ({ data }) => { if (data?.rigAnswer) answers[data.rigAnswer] = data; });
  window.rigTake = (id) => { const one = answers[id]; if (!one) return null; delete answers[id]; return JSON.stringify(one); };
})();</script>`;

/**
 * 起台子。`files`：网址（/bench/…）→ 内容或 () => 内容，页面里 import 它；`fault(网址)`：这个请求 { wait 多等多少毫秒 }，或者 { status } 当场答别的，照常的回 null。
 * `touch`：照 iPhone 开，手指点；`dark`：深色（都只有 Chrome 有）。
 * 回答 { ask(代码) → 框里算出来的值, visit(路径) 打开一份, away(走没走), until, heard() 收到的声音, requests 取了什么, … }。
 */
export async function soundRig({ system = false, state, files = {}, fault = () => null, width = 1180, height = 812, touch = false, dark = false }) {
  const workspace = await realpath(await mkdtemp(join(tmpdir(), 'coda-artifacts-sound-')));
  const services = new Map(), providers = new Map(), operations = new Map(), turns = mockTurns(SESSION), starts = mockStart(turns);
  const register = (map, key, value) => { map.set(key, value); return { dispose: () => map.delete(key) }; };
  await plugin.activate(starts.wrap({
    plugin: { id: 'coda-artifacts', path: PLUGIN, state },
    views: { register: (id, provider) => register(providers, id, provider) },
    serve: async (id, handler) => register(services, id, handler),
    query: async () => ({ state: 'ready', path: workspace, project: null }),
    list: async () => [{ id: SESSION, spec: { project: 'harness', parent: null }, status: { title: '听歌的会话', archived: false } }],
    handle: (kind, operation, handler) => register(operations, `${kind} ${operation}`, handler), stream: async () => ({ dispose() {} }), replace: async () => {},
    error: (code, message, more = {}) => Object.assign(new Error(message), { code, ...more }),
    watch: turns.watch, tell: async (_, { text }) => { told.push(text); return { told: true }; }, spawn: spawnHere,
  }), { heartbeatMs: 2000, livePort: 0, ...starts.options });

  const tapped = [], requests = [], told = [], lines = new Set(); // lines：和模块正连着的
  let down = false; // 断着网
  let handed = 0;
  let held = null, keeping = false; // 页面交给客户端留着的那一格；和关掉再开一样，打开时交还给它
  let args = null, origin;
  const open = { 'access-control-allow-origin': '*' };
  async function serve(req, res) {
    const url = new URL(req.url, origin), body = req.method === 'POST' ? Buffer.concat(await req.toArray()) : undefined;
    const give = (type, content) => res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', ...open }).end(content);
    if (url.pathname === '/') return give(TYPES['.html'], hostPage(origin).replace('<body>', `<body>${OUTSIDE}`));
    if (url.pathname === '/tap.js') return give(TYPES['.js'], TAP); // WebKit 不许它从 blob 地址装
    if (url.pathname === '/none') return give(TYPES['.html'], '');
    if (url.pathname === '/capture') {
      const all = body.buffer.slice(body.byteOffset, body.byteOffset + body.length), data = new Float32Array(all, 8 * HELD);
      for (const [n, frame] of new Float64Array(all, 0, HELD).entries()) tapped.push({ frame, data: data.subarray(2 * BLOCK * n, 2 * BLOCK * (n + 1)) });
      return give(TYPES['.json'], '{}');
    }
    if (url.pathname === '/bridge') {
      const said = JSON.parse(body?.toString() || '{}');
      if (said.method === 'state') held = said.params.value;
      return give(TYPES['.json'], '{"value":null}');
    }
    if (url.pathname === '/log' || url.pathname === '/favicon.ico') return res.writeHead(204, open).end();
    if (url.pathname === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      res.write(': open\n\n');
      let closed = () => {};
      providers.get('board').open({ id: 'harness-view', view: 'board', context: { session: SESSION, args: null }, caller: { local: true }, postMessage: (message) => res.write(`data: ${JSON.stringify(message)}\n\n`), onMessage() {}, onContext() {}, onClose: (fn) => { closed = fn; } });
      return void req.on('close', () => closed());
    }
    if (Object.hasOwn(files, url.pathname)) return give(TYPES[extname(url.pathname)], typeof files[url.pathname] === 'function' ? await files[url.pathname]() : files[url.pathname]);
    if (url.pathname.startsWith('/service/')) {
      const asked = { path: url.pathname, method: req.method, search: url.search, began: performance.now(), status: 0, bytes: 0 };
      requests.push(asked);
      if (down) return res.destroy();
      lines.add(res);
      res.on('close', () => lines.delete(res));
      const wrong = fault(url);
      if (wrong?.wait) await sleep(wrong.wait);
      if (wrong?.status) return res.writeHead(asked.status = wrong.status, open).end();
      const [, , id, ...rest] = url.pathname.split('/'), gone = new AbortController();
      res.on('close', () => gone.abort());
      const answer = await services.get(id)(new Request(`http://service/${rest.join('/')}${url.search}`, { method: req.method, headers: req.headers, ...(body?.length ? { body } : {}) }), { caller: { local: true }, signal: gone.signal });
      res.writeHead(asked.status = answer.status, { ...Object.fromEntries(answer.headers), ...open });
      asked.bytes = Number(answer.headers.get('content-length')) || 0;
      if (!answer.body) return res.end();
      // 事件流照客户端压末尾的规矩转；大块的字节直接接过去，别一块块当文字看；页面中途不要了，那一头跟着关。
      return url.pathname.includes('/matter/') ? pipeline(Readable.fromWeb(answer.body), res).catch(() => {}) : relay(answer.body, res);
    }
    const file = normalize(decodeURIComponent(url.pathname.slice('/view/'.length)));
    const content = url.pathname.startsWith('/view/') && !file.startsWith('..') ? await readFile(join(PLUGIN, file)).catch(() => null) : null;
    if (!content) return res.writeHead(404, open).end();
    if (file !== ENTRY) return give(TYPES[extname(file)] ?? 'application/octet-stream', content);
    return give(TYPES['.html'], entryHtml(content, { origin, session: SESSION, platform: touch ? 'ios' : 'mac', args, limits: true, state: keeping ? held : null }).replace('<script>', () => `${INSIDE(origin)}<script>`));
  }
  const server = createServer((req, res) => serve(req, res).catch((error) => {
    console.error('测试台服务出错：', error);
    if (!res.headersSent) res.writeHead(500, open).end();
  }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  // 127.0.0.1 是安全上下文，收声要用的 AudioWorklet 只在那里有；真客户端不是，产品代码一样都不许用。
  origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await (system ? webkit({ width, height }) : chrome({ width, height, touch, dark, launch: { args: ['--disable-backgrounding-occluded-windows', ...(process.env.HARNESS_GPU ? ['--use-angle=metal', '--enable-gpu-rasterization', '--ignore-gpu-blocklist'] : [])] } }));
  let page = null, asked = 0;
  async function until(what, probe, ms = 10_000) {
    for (const end = performance.now() + ms; ;) {
      const got = await probe();
      if (got) return got;
      if (performance.now() > end) throw new Error(`等「${what}」${ms} 毫秒仍不成立`);
      await sleep(20);
    }
  }
  /**
   * 上回以后收到的 [{ frame, data（左右交错的 128 帧） }]。
   * Chrome 的声音线程偶尔有一两次把帧号报偏 128、随后又对：拿前后各四次的中位数当准，真断了的（一直偏下去）照样看得出来。最后四次留到下回。
   */
  function heard() {
    const slide = (n) => tapped[n].frame - n * BLOCK, out = [];
    for (; handed + 4 < tapped.length; handed += 1) {
      const near = Array.from({ length: 9 }, (_, i) => slide(Math.max(0, handed - 4 + i))).sort((a, b) => a - b);
      out.push({ frame: near[4] + handed * BLOCK, data: tapped[handed].data });
    }
    return out;
  }
  async function ask(code, ms = 30_000) {
    const id = (asked += 1);
    await page.evaluate(`rigAsk(${id}, ${JSON.stringify(code)})`);
    const { value, error } = JSON.parse(await until('框里答话', () => page.evaluate(`rigTake(${id})`), ms));
    if (error) throw new Error(`框里出错：${error}`);
    return JSON.parse(value);
  }
  return {
    /** 助手用一次工具，和真的一样从模块登记的那一处走。 */
    tool: (operation, input) => operations.get(`${ARTIFACT_KIND} ${operation}`)(input, { caller: { local: true, parent: { kind: 'coda/thread@1', id: SESSION, get turnId() { return turns.id; } } } }),
    /** 交给会话的那几封信。 */
    told,
    workspace, services, plugin, heard, requests, origin, ask, until,
    get page() { return page; },
    /** 断网、接上：断着时和模块一句话都说不成，正连着的事件流也断。 */
    cut(on) { down = on; if (on) for (const res of lines) res.destroy(); },
    /** 走开、回来。WebKit 真的把窗口收起来，网页自己知道；无头 Chrome 收不起来，照客户端的样子说一声（shown.mjs 两样都认）。 */
    away: (on) => (system ? page.act({ type: 'window', how: on ? 'away' : 'back' }) : page.evaluate(`document.getElementById('view').contentWindow.postMessage({ codaView: 'event', name: 'visibility', value: ${!on} }, '*')`)),
    /** 打开一份文件，等编辑器画出来；`null` 是首页，`keeps` 是关掉又打开。 */
    async visit(path, { keeps = false } = {}) {
      keeping = keeps;
      args = path === null ? null : { path };
      // 每页占着一条事件流，旧的不关，开到第七页浏览器就没有连接给它了。
      await page?.close();
      page = await browser.open(`${origin}/`);
      await until('框里起来了', () => page.evaluate("Boolean(document.getElementById('view').getAttribute('src'))"));
      await until('宿主代码跑起来了', () => ask(path === null ? 'Boolean(window.rig)' : "Boolean(window.rig && document.querySelector('#root > *'))", 2000).catch(() => false), 30_000);
    },
    async close() {
      await browser.close();
      server.closeAllConnections();
      server.close();
      await plugin.deactivate();
      await rm(workspace, { recursive: true, force: true });
    },
  };
}
