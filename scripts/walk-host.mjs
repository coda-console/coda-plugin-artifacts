// 走查对着产品时的宿主：真的插件模块、真的视图、和另外两个测试台同一个外框（harness-host.mjs），不带造故障的那一套。
// 每开一页都换一份干净的工作目录和模块账本，同一个种子走两遍看到的是同一个起点。
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as plugin from '../plugin/main.mjs';
import { ARTIFACT_KIND, TEXT_KIND } from '../plugin/lib/tools.mjs';
import { ENTRY, TYPES, entryHtml, hostPage, relay } from './harness-host.mjs';
import { mockStart } from './start-rig.mjs';

const PLUGIN = fileURLToPath(new URL('../plugin', import.meta.url));
const SESSION = 'walk-session';
export const HOST = 'coda-harness.test'; // 不是安全上下文，和真机一样

export async function createHost({ touch }) {
  const services = new Map(), providers = new Map(), operations = new Map();
  const register = (map, key, value) => {
    map.set(key, value);
    return { dispose: () => map.delete(key) };
  };
  let root = null, workspace = null, running = false, view = null, opening = null, origin = 'http://localhost';
  const streams = new Set();
  const coda = () => ({
    plugin: { id: 'coda-artifacts', path: PLUGIN, state: join(root, 'state') },
    views: { register: (id, provider) => register(providers, id, provider) },
    serve: async (id, handler) => register(services, id, handler),
    query: async () => ({ state: 'ready', path: workspace, project: null }),
    list: async () => [{ id: SESSION, spec: { project: 'harness', parent: null }, status: { title: '走查的会话', archived: false } }],
    handle: (kind, operation, handler) => register(operations, `${kind} ${operation}`, handler),
    stream: async () => ({ dispose: () => {} }),
    replace: async () => {},
    error: (code, message, more = {}) => Object.assign(new Error(message), { code, ...more }),
  });

  const read = async (req) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    return Buffer.concat(chunks);
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, origin);
    try {
      if (url.pathname === '/') return res.writeHead(200, { 'content-type': TYPES['.html'] }).end(hostPage(origin));
      if (url.pathname === '/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
        res.write(': open\n\n');
        const handlers = {};
        providers.get('board').open({ id: 'walk-view', view: 'board', context: { session: SESSION, args: null }, caller: { local: true }, postMessage: (message) => res.write(`data: ${JSON.stringify(message)}\n\n`), onMessage: (fn) => { handlers.message = fn; }, onContext() {}, onClose(fn) { handlers.close = fn; } });
        view = handlers;
        req.on('close', () => handlers.close?.());
        return undefined;
      }
      if (url.pathname === '/bridge') {
        const { method, params } = JSON.parse(await read(req));
        if (method === 'post') await view?.message?.(params.message);
        return res.writeHead(200, { 'content-type': TYPES['.json'] }).end(JSON.stringify({ value: null }));
      }
      if (url.pathname.startsWith('/service/')) {
        const [, , id, ...rest] = url.pathname.split('/');
        const route = rest.join('/');
        const body = req.method === 'GET' ? null : await read(req);
        const aborted = new AbortController();
        res.on('close', () => aborted.abort());
        if (/\/events$/.test(route)) {
          streams.add(res);
          res.on('close', () => streams.delete(res));
        }
        const response = await services.get(id)(new Request(`http://service/${route}${url.search}`, { method: req.method, headers: req.headers, body }), { caller: { local: true }, signal: aborted.signal });
        res.writeHead(response.status, { ...Object.fromEntries(response.headers), 'access-control-allow-origin': '*' });
        if (!response.body) return res.end();
        return await relay(response.body, res, {});
      }
      const file = normalize(decodeURIComponent(url.pathname.slice('/view/'.length)));
      if (url.pathname.startsWith('/view/') && !file.startsWith('..')) {
        const body = await readFile(join(PLUGIN, file)).catch(() => null);
        if (body) {
          res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
          return res.end(file === ENTRY ? entryHtml(body, { origin, session: SESSION, platform: touch ? 'ios' : 'mac', args: opening, limits: true }) : body);
        }
      }
      return res.writeHead(404, { 'access-control-allow-origin': '*' }).end();
    } catch (error) {
      if (!res.destroyed && !res.headersSent) res.writeHead(500).end();
      return undefined;
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://${HOST}:${server.address().port}`;

  async function stop() {
    if (!running) return;
    running = false;
    for (const res of streams) res.destroy();
    await plugin.buffer.close();
    await rm(root, { recursive: true, force: true });
  }

  const asAgent = { caller: { local: true, parent: { kind: 'coda/thread@1', id: SESSION } } };
  return {
    origin,
    session: SESSION,
    plugin,
    /** 换一份干净的工作目录和账本，返回工作目录。 */
    async fresh(path) {
      await stop();
      root = await mkdtemp(join(tmpdir(), 'coda-artifacts-walk-'));
      await mkdir(join(root, 'state'));
      await mkdir(join(root, 'workspace'));
      workspace = await realpath(join(root, 'workspace'));
      opening = { path };
      await plugin.activate(mockStart().wrap(coda()), { heartbeatMs: 2000 });
      running = true;
      return workspace;
    },
    put: (name, content) => writeFile(join(workspace, name), content),
    bytes: (name) => readFile(join(workspace, name), 'utf8'),
    text: (operation, input) => operations.get(`${TEXT_KIND} ${operation}`)(input, asAgent),
    artifact: (operation, input) => operations.get(`${ARTIFACT_KIND} ${operation}`)(input, asAgent),
    async close() {
      await stop();
      server.close();
      server.closeAllConnections();
    },
  };
}
