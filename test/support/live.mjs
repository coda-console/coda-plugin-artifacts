// 接画面的测试共用：问转发口（能自己给请求头）、读它的事件流、一个记下收到什么的假开发服务器。
import dgram from 'node:dgram';
import http from 'node:http';
import { waitFor } from './mock-coda.mjs';

/** 向本机 `port` 发一个请求，回答 { status, headers, body }。`headers` 里能改 Host、Origin。 */
export function ask(port, path, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port, path, method, headers, agent: false }, (response) => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { text += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: text }));
      response.on('error', reject);
    });
    request.on('error', reject);
    request.on('upgrade', (response, socket) => {
      socket.destroy();
      resolve({ status: response.statusCode, headers: response.headers, body: '' });
    });
    request.end(body);
  });
}

/** 一张页面订着的事件流：events 是收到的 { event, data }，values() 是最后一次的取值，ended 是连接结束了没有。 */
export function listen(port, target) {
  const page = { events: [], ended: false, status: null };
  const request = http.request({ host: '127.0.0.1', port, path: `/__tune/events?for=${encodeURIComponent(target)}`, agent: false }, (response) => {
    page.status = response.statusCode;
    let rest = '';
    response.setEncoding('utf8');
    response.on('data', (chunk) => {
      rest += chunk;
      const blocks = rest.split('\n\n');
      rest = blocks.pop();
      for (const block of blocks) {
        const data = /^data: (.*)$/m.exec(block);
        if (data) page.events.push({ event: /^event: (.*)$/m.exec(block)?.[1] ?? 'message', data: JSON.parse(data[1]) });
      }
    });
    response.on('close', () => { page.ended = true; });
    response.on('error', () => { page.ended = true; });
  });
  request.on('error', () => { page.ended = true; });
  request.end();
  page.values = () => page.events.filter((one) => one.event === 'message').at(-1)?.data.values;
  page.until = (predicate, what) => waitFor(() => predicate(page.values()), what);
  page.close = () => request.destroy();
  return page;
}

/** 页面的脚本里写着的接哪一个（`<编号>:<端口>`，没接为 null）。 */
export async function targetOf(port) {
  const { body } = await ask(port, '/__tune/tune.js');
  return JSON.parse(/\}\)\(("(?:[^"\\]|\\.)*"|null)\);\s*$/.exec(body)[1]);
}

/** 假开发服务器：`handle(request, response)` 默认回一页话；requests 记下收到的 { method, url, headers }。用完 close()。 */
export async function upstream(handle) {
  const requests = [];
  const sockets = new Set();
  const server = http.createServer((request, response) => {
    requests.push({ method: request.method, url: request.url, headers: request.headers });
    if (handle) return handle(request, response);
    response.writeHead(200, { 'content-type': 'text/html' }).end('<p>游戏</p>');
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: server.address().port,
    requests,
    sockets,
    close: () => new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    }),
  };
}

let next = 20_000;
/** 开始听（或占）一个口，回答成了没有。 */
const took = (socket, start) => new Promise((resolve) => {
  socket.once('error', () => resolve(false));
  start(() => resolve(true));
});
/**
 * 现在没人听的一个端口，过一会儿才用（要先告诉模块，停了再起还得是同一个）。这中间替它占着的是同一个号码的 UDP 口，占到进程结束：
 * 系统保证一个号码只有一家占得到，并行的别的测试挑不到它；进程没了自己就松开，也不碍着 TCP 这边。
 * 只在系统随手分配的那一段（Linux 从 32768 起，macOS 从 49152 起）以外挑：那里的号码别人往外连一下就可能占走。
 */
export async function freePort() {
  while (next < 32_768) {
    const port = next++;
    const claim = dgram.createSocket('udp4').unref();
    const server = http.createServer();
    if (await took(claim, (done) => claim.bind(port, '127.0.0.1', done)) && await took(server, (done) => server.listen(port, '127.0.0.1', done))) {
      await new Promise((resolve) => server.close(resolve));
      return port;
    }
    claim.close();
  }
  throw new Error('没有空着的端口');
}
