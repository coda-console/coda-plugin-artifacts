// 转发口：本机回环上的一个固定端口。`/__tune/…` 自己答（取值从这里推给页面），其余原样转给人点过头的那个本机端口。
// 只认「编号 → 取值」：编号是谁、取值从哪来都由调用方给（lib/tuning.mjs），这里不认文件、批注、白板。
//
// - 端口用到时才开，只听 127.0.0.1。开不成只影响这一项：state().problem 写明原因，下一次用到再试。
// - 一次接一个画面：（编号，上游端口）。人点过头的记在 live.json 里，重启后还认得。
// - 推取值时可以另给「安稳的那份」（文件里的）：换接、不再接、停下之前，先让正试着的画面回到它。
// - 页面卡住不读，攒着没发出去的超过 BACKLOG 就断开那一条：它自己会重连，连上拿最新的。
// - 这里没有「允许」的路由：允许、不再接只能经调用方（视图的服务）来。
// - 页面往回只有一条 POST /__tune/report：用上了哪次推送、登记了什么、点到了谁（parts.mjs）。都是页面自己说的，只当线索，碰不到「允许」和文件。
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { join } from 'node:path';
import { writeAtomic } from '../files.mjs';
import { clientScript } from './client.mjs';
import { BLOCKED, forward, ownsOf, refusal } from './forward.mjs';
import { REPORT_BYTES, createParts } from './parts.mjs';
import { badPortPage, deniedPage, downPage, nothingPage, unknownPage, waitingPage } from './pages.mjs';

export const LIVE_PORT = 47831;
const HOST = '127.0.0.1';
const BACKLOG = 1024 * 1024; // 一条连接最多攒这么多字节
const DRAIN_MS = 500; // 停下时最多等这么久让最后一份取值送出去（宿主一共只给两秒）
const MAX_SCREENS = 20; // 同时接着的画面
const CONNECTIONS = 400; // 同时开着的连接：一张画面最多六条，留足余量
const MAX_PENDING = 20;
const MAX_APPROVED = 200;
const ID = /^[\w-]{1,64}$/;

const isPort = (port) => Number.isInteger(port) && port >= 1 && port <= 65535;
const isPair = (one) => typeof one?.file === 'string' && ID.test(one.file) && isPort(one.port);
const same = (one, file, port) => one !== null && one.file === file && one.port === port;
const targetOf = (current) => (current ? `${current.file}:${current.port}` : null);

/** 链接里的 to：只认这个口上的一个路径。不对回答 '/'。 */
function pathOf(to) {
  if (typeof to !== 'string' || !to.startsWith('/')) return '/';
  try {
    const url = new URL(to, 'http://here.invalid');
    if (url.host !== 'here.invalid' || url.pathname.startsWith('//') || url.pathname.startsWith('/__tune/')) return '/';
    return url.pathname + url.search + url.hash;
  } catch {
    return '/';
  }
}

/**
 * `stateDir`：记录放哪；`port`：听哪个端口（测试给 0 用随机端口）；`known(编号)`：这个编号接不接画面（异步）；
 * `changed(编号)`：这个编号的 state() 变了（编号为 undefined：都变了，端口开没开成）。
 */
export function createLivePort({ stateDir, port = LIVE_PORT, known, changed = () => {}, beatMs = 15_000, backlog = BACKLOG, connections = CONNECTIONS, lateMs, pickMs }) {
  const record = join(stateDir, 'live.json');
  let approved = []; // [{ file, port }]，按先后
  let pending = []; // 打开过链接、还没点头的
  let current = null; // 现在接着的 { file, port }
  let server = null;
  let opening = null;
  let problem = null;
  let closed = false;
  let seq = 0;
  let saving = Promise.resolve();
  const values = new Map(); // 编号 → { seq, values, calm }：现在该给页面的取值，它是第几次推送，试着的时候文件里的是什么（没在试就没有）
  const streams = new Map(); // res → { target, key }：它要的哪一个、这一代的编号
  const parts = createParts({ changed, lateMs, pickMs });
  const beat = setInterval(() => {
    for (const res of streams.keys()) say(res, ': beat\n\n');
  }, beatMs);
  beat.unref();

  const ready = readFile(record, 'utf8').then((text) => {
    const saved = JSON.parse(text);
    approved = (saved.approved ?? []).filter(isPair);
    pending = (saved.pending ?? []).filter(isPair);
    current = isPair(saved.current) ? saved.current : null;
  }).catch((error) => {
    if (error.code !== 'ENOENT') console.warn(`转发口的记录读不了，当作还没有点过头：${error.message}`);
  });

  const save = () => {
    const text = `${JSON.stringify({ v: 1, approved, pending, current })}\n`;
    saving = saving.then(() => writeAtomic(record, text)).catch((error) => console.warn(`转发口的记录写不了：${error.message}`));
    return saving;
  };

  const boundPort = () => server?.address()?.port ?? port;
  const isOwn = (one) => one === port || one === boundPort();

  const eventOf = (seq, now) => `data: ${JSON.stringify({ seq, values: now })}\n\n`;
  const event = (file) => eventOf(values.get(file).seq, values.get(file).values);
  /** 告别时先说的：正试着的，回到文件里的那份。 */
  const calmed = ({ target }) => {
    const held = values.get(target.slice(0, target.lastIndexOf(':')));
    return held?.calm ? eventOf(held.seq, held.calm) : '';
  };

  /** 往一条事件流里写。它不读、攒得太多了就断开。 */
  function say(res, text) {
    if (res.destroyed) return;
    if (res.writableLength > backlog) res.destroy();
    else res.write(text);
  }

  /** 一张画面走了，它报过的跟着忘掉。早就走了的回答 false。 */
  function part(res) {
    const one = streams.get(res);
    if (!one) return false;
    streams.delete(res);
    parts.leave(one.key);
    return true;
  }

  /** 换接（或不接）之后：原来那一个的页面先回到文件里的数，再收 gone。 */
  function retarget(next) {
    current = next;
    for (const [res, one] of streams) {
      if (one.target === targetOf(current)) continue;
      part(res);
      res.end(`${calmed(one)}event: gone\ndata: {}\n\n`);
    }
    changed(undefined); // 别的编号的 elsewhere 也变了
  }

  const isApproved = (file, upstream) => approved.some((one) => same(one, file, upstream));
  const isPending = (file, upstream) => pending.some((one) => same(one, file, upstream));
  const drop = (list, file, upstream) => list.filter((one) => !same(one, file, upstream));

  /** 接上点过头的那一个。 */
  function use(file, upstream) {
    if (same(current, file, upstream)) return Promise.resolve();
    retarget({ file, port: upstream });
    const saved = save();
    changed(file);
    return saved;
  }

  // ---- /__tune/… ----

  const html = (res, status, body) => res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(body);

  async function open(res, params) {
    const file = params.get('file') ?? '';
    if (!ID.test(file) || !(await known(file))) return html(res, 404, unknownPage());
    const text = params.get('port') ?? '';
    const upstream = /^\d{1,5}$/.test(text) ? Number(text) : 0;
    if (!isPort(upstream) || isOwn(upstream)) return html(res, 400, badPortPage());
    const to = pathOf(params.get('to') ?? '/');
    if (isApproved(file, upstream)) {
      await use(file, upstream);
      return res.writeHead(302, { location: to, 'cache-control': 'no-store' }).end();
    }
    // 只有人点开链接那一次记下「在等点头」；这一页自己再来（wait=1）不记，免得「不再接」之后又冒出来。
    if (!params.has('wait') && !isPending(file, upstream)) {
      pending = [...pending, { file, port: upstream }].slice(-MAX_PENDING);
      await save();
      changed(file);
    }
    if (!isPending(file, upstream)) return html(res, 200, deniedPage());
    const again = `/__tune/open?file=${file}&port=${upstream}&wait=1${to === '/' ? '' : `&to=${encodeURIComponent(to)}`}`;
    return html(res, 200, waitingPage(upstream, again));
  }

  function events(res, target) {
    // 页面收到 503 会隔一会儿自己再来。
    if (target !== null && target === targetOf(current) && streams.size >= MAX_SCREENS) return res.writeHead(503, { 'cache-control': 'no-store' }).end();
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store' });
    if (target === null || target !== targetOf(current)) return res.end('event: gone\ndata: {}\n\n');
    const { file } = current;
    res.write(': hello\n\n'); // 应用内预览要有第一块才把响应交给页面
    const key = parts.join(file, (name, data) => say(res, `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`));
    streams.set(res, { target, key });
    res.on('close', () => {
      if (part(res)) changed(file);
    });
    if (values.has(file)) {
      say(res, event(file));
      parts.pushed(file, values.get(file).seq, key);
    }
    parts.welcome(key);
    changed(file);
  }

  /** 正文，一超过上限就回答 null。后面来的接着收下、扔掉：不收的话连接会断，对面读不到回答。 */
  function bodyOf(req) {
    return new Promise((resolve, reject) => {
      let chunks = [];
      let size = 0;
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size <= REPORT_BYTES) return chunks.push(chunk);
        chunks = [];
        return resolve(null);
      });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }

  // 页面往回报。要 application/json：别的网站不先问一声就发不出这种请求，而这里从不答应它们问的那一声。
  async function report(req, res, key) {
    const refuse = (status) => res.writeHead(status, { connection: 'close' }).end();
    if (!/^application\/json\s*(;|$)/i.test(req.headers['content-type'] ?? '')) return refuse(415);
    if (!parts.has(key)) return refuse(404);
    const text = await bodyOf(req);
    if (text === null) return res.writeHead(413).end(); // 不掐连接，等它送完
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return refuse(400);
    }
    return res.writeHead(parts.report(key, body), { 'cache-control': 'no-store' }).end();
  }

  async function answer(req, res) {
    if (refusal(req, ownsOf(boundPort())) || !req.url.startsWith('/')) return res.writeHead(403, { connection: 'close' }).end();
    await ready;
    const at = req.url.indexOf('?');
    const path = at < 0 ? req.url : req.url.slice(0, at);
    if (BLOCKED.test(path)) return res.writeHead(403).end();
    if (path === '/__tune' || path.startsWith('/__tune/')) {
      const params = new URLSearchParams(at < 0 ? '' : req.url.slice(at + 1));
      if (path === '/__tune/report' && req.method === 'POST') return report(req, res, params.get('key'));
      if (req.method !== 'GET') return res.writeHead(405, { allow: path === '/__tune/report' ? 'POST' : 'GET' }).end();
      if (path === '/__tune/open') return open(res, params);
      if (path === '/__tune/tune.js') return res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' }).end(clientScript(targetOf(current)));
      if (path === '/__tune/events') return events(res, params.get('for'));
      return res.writeHead(404).end();
    }
    // 记录可能是上一次的端口号留下的：别转给自己。
    if (!current || isOwn(current.port)) return html(res, 503, nothingPage());
    const upstream = current.port;
    return forward(req, res, upstream, () => downPage(upstream));
  }

  function listen() {
    return new Promise((resolve) => {
      const made = http.createServer((req, res) => {
        answer(req, res).catch((error) => {
          console.warn(`转发口处理请求出错：${error.message}`);
          if (res.headersSent) res.destroy();
          else res.writeHead(500).end();
        });
      });
      // 这一版不转协议升级（WebSocket），CONNECT 没人接，node 自己掐断。
      made.on('upgrade', (req, socket) => socket.destroy());
      made.maxConnections = connections;
      made.once('error', (error) => {
        problem = error.code === 'EADDRINUSE'
          ? { code: 'port_in_use', message: `端口 ${port} 被别的程序占着，画面接不上；别的功能照常。` }
          : { code: 'listen_failed', message: `端口 ${port} 开不了（${error.code ?? error.message}），画面接不上；别的功能照常。` };
        resolve();
      });
      made.listen(port, HOST, () => {
        made.on('error', (error) => console.warn(`转发口出错：${error.message}`));
        server = made;
        problem = null;
        resolve();
      });
    });
  }

  /** 端口没开就开一次。开没开成看 state()。 */
  async function ensure() {
    await ready;
    if (server || closed) return;
    opening ??= (async () => {
      const before = problem?.code;
      await listen();
      opening = null;
      if (server || problem?.code !== before) changed(undefined);
    })();
    await opening;
  }

  return {
    ensure,
    /** 重启后：上次接着一个画面就把端口开回来，开着的页面自己连回来。 */
    async resume() {
      await ready;
      if (current) await ensure();
    },
    /** 人点了「允许」：记住这一对，并换成接它。 */
    async allow(file, upstream) {
      await ensure();
      if (!isPort(upstream) || isOwn(upstream)) return false;
      pending = drop(pending, file, upstream);
      if (!isApproved(file, upstream)) approved = [...approved, { file, port: upstream }].slice(-MAX_APPROVED);
      if (same(current, file, upstream)) await save();
      else await use(file, upstream);
      changed(file);
      return true;
    },
    /** 不再接：忘掉点过的头和还没点的；正接着就断开。 */
    async deny(file, upstream) {
      await ready;
      approved = drop(approved, file, upstream);
      pending = drop(pending, file, upstream);
      if (same(current, file, upstream)) retarget(null);
      await save();
      changed(file);
    },
    /** 这个编号现在该给页面的取值；`calm`：它是试着的，这是安稳的那份。回答这是第几次推送。 */
    set(file, next, calm) {
      seq += 1;
      values.set(file, { seq, values: next, calm });
      if (current?.file === file) {
        for (const res of streams.keys()) say(res, event(file));
        parts.pushed(file, seq);
      }
      return seq;
    },
    /** 不再跟着这个编号的取值了（没有页面接着时）。 */
    clear(file) {
      values.delete(file);
    },
    /** 让接着的页面重新载入。回答发给了几张。 */
    reload(file) {
      if (current?.file !== file) return 0;
      for (const res of streams.keys()) say(res, 'event: reload\ndata: {}\n\n');
      return streams.size;
    },
    state(file) {
      return {
        listening: server !== null,
        problem,
        current: current?.file === file ? current.port : null,
        elsewhere: current !== null && current.file !== file,
        pending: pending.filter((one) => one.file === file).map((one) => one.port),
        allowed: approved.filter((one) => one.file === file).map((one) => one.port),
        pages: current?.file === file ? streams.size : 0,
      };
    },
    /** 接着的每张画面报过什么（parts.mjs 的 of）。 */
    screens: (file) => parts.of(file),
    picking: (file) => parts.picking(file),
    /** 请人在画面里点一样东西。没有画面接着回答 false。 */
    pick(file, by, answer) {
      if (current?.file !== file || streams.size === 0) return false;
      parts.pick(file, by, answer);
      return true;
    },
    unpick: (file, by) => parts.unpick(file, by),
    /** 给人点开的链接，端口号那一处由助手填。 */
    link: (file) => `http://${HOST}:${boundPort()}/__tune/open?file=${file}&port=PORT`,
    /** 断干净：正试着的画面先回到文件里的数，结束事件流，关监听，掐掉还开着的连接（转发中的上游请求跟着断）。 */
    async close() {
      closed = true;
      clearInterval(beat);
      await opening;
      let late;
      const said = [...streams].map(([res, one]) => new Promise((resolve) => {
        res.on('close', resolve);
        res.end(calmed(one), resolve);
      }));
      streams.clear();
      await Promise.race([Promise.all(said), new Promise((resolve) => { late = setTimeout(resolve, DRAIN_MS); })]);
      clearTimeout(late);
      parts.close();
      if (server) {
        const stopping = server;
        server = null;
        await new Promise((resolve) => {
          stopping.close(resolve);
          stopping.closeAllConnections();
        });
      }
      await ready;
      await saving;
    },
  };
}
