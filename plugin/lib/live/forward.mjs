// 转发口里「原样转给开发服务器」的那一半：核对进来的请求是不是冲着自己来的、改写请求头、流式转发、跳转改回相对地址。
// 上游端口只来自人点过头的登记，不从请求里取；不跟着重定向走。
import http from 'node:http';
import net from 'node:net';

const HOP = ['connection', 'keep-alive', 'proxy-authorization', 'proxy-authenticate', 'te', 'trailer', 'transfer-encoding', 'upgrade'];
const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];
/** 会在后端那台上启动程序的路由，不转（Vite 按前缀、不分大小写匹配它）。 */
export const BLOCKED = /\/__open-in-editor/i;

/** 这个监听口认的 Host：只听回环，别的名字解析到这里的（域名重绑定）对不上。 */
export const ownsOf = (port) => [`127.0.0.1:${port}`, `localhost:${port}`];

/**
 * 进来的请求是不是冲着这个监听口自己来的：回拒绝原因，能收为 null。
 * `Origin` 有就得是自己；`Sec-Fetch-Site` 有且说来自别处的，只放行人点开的整页打开（应用内预览两个都不带）。
 */
export function refusal(req, owns) {
  if (!owns.includes(req.headers.host)) return 'host';
  const { origin, 'sec-fetch-site': site, 'sec-fetch-mode': mode, 'sec-fetch-dest': dest } = req.headers;
  if (origin !== undefined && !owns.some((own) => origin === `http://${own}`)) return 'origin';
  const opened = req.method === 'GET' && mode === 'navigate' && dest === 'document';
  if (site !== undefined && site !== 'same-origin' && site !== 'none' && !opened) return 'site';
  return null;
}

const canConnect = (host, port) => new Promise((resolve) => {
  const socket = net.connect({ host, port });
  const done = (answer) => {
    socket.destroy();
    resolve(answer);
  };
  socket.once('connect', () => done(true));
  socket.once('error', () => done(false));
});

// 按 `localhost` 起的开发服务器可能只听 127.0.0.1，也可能只听 ::1。试出来的记着（一个大页面几百个请求），连不上了再重新试。
const reached = new Map();
async function addressOf(port) {
  const known = reached.get(port);
  if (known) return known;
  const host = (await canConnect('127.0.0.1', port)) ? '127.0.0.1' : (await canConnect('::1', port)) ? '::1' : null;
  if (host) reached.set(port, host);
  return host;
}

/** 发给上游的请求头：`Host`、`Origin`、`Referer` 换成上游自己的（调用前已经核过来的是我们自己）。 */
export function upstreamHeaders(headers, port) {
  const sent = { ...headers };
  const mine = `http://${headers.host}`;
  for (const name of [...HOP, ...String(headers.connection ?? '').toLowerCase().split(',').map((one) => one.trim())]) delete sent[name];
  const theirs = `http://localhost:${port}`;
  sent.host = `localhost:${port}`;
  if (sent.origin === mine) sent.origin = theirs;
  if (sent.referer?.startsWith(`${mine}/`)) sent.referer = theirs + sent.referer.slice(mine.length);
  return sent;
}

/** 指向上游自己的绝对跳转（不带协议的 `//主机/…` 也是）改成相对地址（否则浏览器跳去上游端口，应用内预览直接丢掉）。指向别处的原样。路径以 // 开头的前面垫一个 `/.`：光一个 //x 浏览器会当成主机 x。 */
export function rewriteLocation(location, port) {
  try {
    const url = /^[\\/]{2}/.test(location) ? new URL(location, 'http://localhost') : new URL(location);
    if (url.protocol === 'http:' && LOOPBACK.includes(url.hostname) && Number(url.port || 80) === port) return (url.pathname.startsWith('//') ? '/.' : '') + url.pathname + url.search + url.hash;
  } catch {
    // 相对地址，原样
  }
  return location;
}

/**
 * 把一个请求转给本机的 `port`，回答原样流回去。上游连不上时回 `down()`（一页 HTML）。
 * 调用方断开（或监听口关掉、连接被掐断）时上游那一条跟着断。
 */
export async function forward(req, res, port, down) {
  const gone = () => {
    reached.delete(port);
    if (res.headersSent) return res.destroy();
    res.writeHead(502, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(down());
  };
  const host = await addressOf(port);
  if (res.destroyed) return;
  if (!host) return gone();
  let out;
  try {
    out = http.request({ host, port, method: req.method, path: req.url, headers: upstreamHeaders(req.headers, port), agent: false });
  } catch {
    return gone(); // 请求行里有发不出去的字符
  }
  out.on('response', (answer) => {
    const headers = { ...answer.headers };
    for (const name of HOP) delete headers[name];
    if (headers.location) headers.location = rewriteLocation(headers.location, port);
    res.writeHead(answer.statusCode, headers);
    res.flushHeaders();
    answer.pipe(res);
    answer.on('error', () => res.destroy());
  });
  // 上游要求升级协议（101）：这里不转。
  out.on('upgrade', (answer, socket) => {
    socket.destroy();
    gone();
  });
  out.on('error', gone);
  res.on('close', () => {
    if (!res.writableFinished) out.destroy();
  });
  req.pipe(out);
}
