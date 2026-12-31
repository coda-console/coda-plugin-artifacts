// 下载服务（plugin/lib/models.mjs）的测试夹具：本机假服务器（一次请求怎么答由测试说）、一样小的东西、经假平台起真进程的服务。全在本机。
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createModels } from '../../plugin/lib/models.mjs';
import { mockCoda, tempDir } from './mock-coda.mjs';

/** 下载进程不许照本机的代理设置走：这几个盖成空的。 */
export const NO_PROXY_ENV = Object.freeze({ HTTP_PROXY: '', HTTPS_PROXY: '', NO_PROXY: '', http_proxy: '', https_proxy: '', no_proxy: '', NODE_USE_ENV_PROXY: '' });
/** 没动静多久算断给得很长（机器忙也不会误掐），重试间隔几乎没有。 */
export const TUNE = Object.freeze({ idle: 600_000, tries: 3, pause: 1 });

export const sha256 = (data) => createHash('sha256').update(data).digest('hex');
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const listen = (server) => new Promise((done) => server.listen(0, '127.0.0.1', done));

/**
 * 假服务器。`serve(路径, 内容)` 放一份；`rule(路径, 函数)`：函数（第几次问这个路径, 从第几字节起, 请求）回答这一次怎么办：
 * { status } 直接回这个码；{ redirect } 跳走；{ data } 换一份内容；{ noRange } 不认接着下；{ badRange } 206 的起点报错；
 * { headers } 加几个头；{ chunked } 不报长度；{ send: n } 只发 n 个字节然后掐线；{ send: n, hold: true } 发 n 个字节然后挂着（用 `holding` 拿，finish() 发完，drop() 掐线）。
 * 掐线时客户端没读走的字节可能丢掉，要核「从第几字节接」的用挂着、等落盘、再掐（world 的 cut）。
 * `seen` 是问过的每一次（「路径 range」，没带 range 写「无」）。
 */
export async function fileServer(t) {
  const files = new Map(), rules = new Map(), counts = new Map(), seen = [], held = [];
  const server = createServer((request, response) => {
    const path = request.url;
    const from = Number(/^bytes=(\d+)-$/.exec(request.headers.range ?? '')?.[1] ?? 0);
    seen.push(`${path} ${request.headers.range ?? '无'}`);
    counts.set(path, (counts.get(path) ?? 0) + 1);
    const how = rules.get(path)?.(counts.get(path), from, request) ?? {};
    response.on('error', () => {});
    if (how.redirect) return void response.writeHead(302, { location: how.redirect }).end();
    const data = how.data ?? files.get(path);
    if (how.status || data === undefined) return void response.writeHead(how.status ?? 404).end();
    const ranged = Boolean(request.headers.range) && !how.noRange, start = ranged ? from : 0;
    if (start >= data.length) return void response.writeHead(416, { 'content-range': `bytes */${data.length}` }).end();
    const head = { ...(how.chunked ? {} : { 'content-length': data.length - start }), ...how.headers };
    if (ranged) head['content-range'] = `bytes ${how.badRange ? 0 : start}-${data.length - 1}/${data.length}`;
    response.writeHead(ranged ? 206 : 200, head);
    response.flushHeaders();
    const rest = data.subarray(start);
    if (how.send === undefined) return void response.end(rest);
    const drop = () => response.socket?.destroy();
    const send = (then) => (how.send > 0 ? response.write(rest.subarray(0, how.send), () => setImmediate(then)) : setImmediate(then));
    if (how.hold) held.push(new Promise((ready) => send(() => ready({ response, drop, finish: () => response.end(rest.subarray(how.send)) }))));
    else send(drop);
  });
  await listen(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  /** 第 `count` 次挂着的回答，照来问的先后数；这一次的字节都发出去了才给。`recount()` 以后从头数。 */
  const holding = async (count) => {
    while (held.length < count) await sleep(5);
    return held[count - 1];
  };
  return {
    base, seen, holding,
    recount: () => { held.length = 0; },
    url: (path) => `${base}${path}`,
    serve: (path, data) => files.set(path, data),
    rule: (path, how) => rules.set(path, how),
  };
}

/** 一个没人听的地址：连不上。 */
export async function deadUrl() {
  const server = createServer();
  await listen(server);
  const { port } = server.address();
  await new Promise((done) => server.close(done));
  return `http://127.0.0.1:${port}/gone`;
}

/**
 * 一套：假服务器、一个空目录、几份小内容拼成的一样东西（名字 thing）。
 * `sizes`：几份各多大。`mirrors`：每份几个地址（路径是 /<第几个地址>/<第几份>）。
 */
export async function world(t, { sizes = [200_000], mirrors = 1 } = {}) {
  const server = await fileServer(t);
  const root = await tempDir();
  const dir = join(root, 'models');
  await mkdir(dir);
  const bodies = sizes.map((size) => randomBytes(size));
  const files = bodies.map((body, index) => ({
    key: `f${index}`, name: `file-${index}.bin`, size: body.length, license: 'test', sha256: sha256(body),
    urls: Array.from({ length: mirrors }, (_, mirror) => {
      server.serve(`/${mirror}/${index}`, body);
      return server.url(`/${mirror}/${index}`);
    }),
  }));
  const catalog = { thing: { title: '一样东西', files } };
  const children = []; // 起过的下载进程
  const mock = mockCoda({ state: join(root, 'state') });
  const host = {
    ...mock.host,
    spawn: async (...args) => {
      const child = await mock.host.spawn(...args);
      children.push(child);
      return child;
    },
  };
  const made = [];
  t.after(async () => {
    await Promise.all(made.map((one) => one.close()));
    await rm(root, { recursive: true, force: true });
  });
  /** 一个模块进程里的那一份服务。 */
  const service = (options = {}) => {
    const one = createModels({ host, dir, catalog, env: NO_PROXY_ENV, tune: TUNE, ...options });
    made.push(one);
    return one;
  };
  const exited = () => Promise.all(children.map((child) => child.exited));
  return {
    server, root, dir, bodies, files, catalog, host, mock, children, service, exited,
    /** 目录里有什么：「成品0:长度」「半截0:长度」，别的照原名。 */
    async left() {
      const names = await readdir(dir).catch(() => []);
      const said = await Promise.all(names.map(async (name) => {
        const index = files.findIndex((file) => name.startsWith(file.sha256));
        const label = index < 0 ? name : `${name.endsWith('.part') ? '半截' : '成品'}${index}`;
        return `${label}:${(await stat(join(dir, name))).size}`;
      }));
      return said.sort();
    },
    /** 等第 `count` 次挂着的回答到位、第 `index` 份的半截长到 `size`，再掐线。 */
    async cut(size, { index = 0, count = 1 } = {}) {
      const held = await server.holding(count);
      if (size > 0) await this.partAt(index, size);
      held.drop();
    },
    /** 成品和原来的一个字节不差。 */
    async right(index = 0) {
      return sha256(await readFile(join(dir, files[index].sha256))) === files[index].sha256;
    },
    /** 等到第 `index` 份的某个半截有这么大。 */
    async partAt(index, size) {
      for (;;) {
        for (const name of await readdir(dir)) {
          if (!name.startsWith(files[index].sha256) || !name.endsWith('.part')) continue;
          if ((await stat(join(dir, name)).catch(() => ({ size: -1 }))).size >= size) return;
        }
        await sleep(5);
      }
    },
  };
}

/** 等到不是「在下」。回答那时的状态。 */
export const settled = (models, name = 'thing') => new Promise((resolve) => {
  let done = false;
  const off = models.watch(name, (state) => {
    if (done || state.state === 'loading') return;
    done = true;
    queueMicrotask(() => off());
    resolve(state);
  });
});

/** 叫开始，等到有个结果。 */
export async function download(models, name = 'thing') {
  const first = await models.start(name);
  return first.state === 'loading' ? settled(models, name) : first;
}
