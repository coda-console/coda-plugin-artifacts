// 整页打开网页的小台子：模块、起跑包、框里的手、capabilities/page.mjs 都是真的，外壳只有一块地方；客户端的隔离框是假的（harness-embeds.mjs）。
// harness-page.mjs 用它走一遍；要拿一批真实的网页各起跑一次，也从这里起。
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { TYPES, VIEW_POLICY } from './harness-host.mjs';
import { startEmbeds } from './harness-embeds.mjs';
import { PLUGIN, mockCoda, workspaceOf } from '../test/support/mock-coda.mjs';

const SESSION = 'page';
/** 页面：`#编号&frames=yes|update|no`。策略和真的一样，答的时候填上；沙箱也一样（来源不透明，所以取自己的东西也要允许跨来源）。`rig.view` 是能力对象，`rig.log` 按先后记下外壳听到的。 */
export const VIEW = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="POLICY"><meta name="viewport" content="width=device-width, initial-scale=1"><style>html,body{margin:0;height:100%}#place{height:100%}</style></head><body><div id="place"></div><script type="module">
const real = window.fetch.bind(window), service = 'coda-view://service/';
window.fetch = (input, init) => real(typeof input === 'string' && input.startsWith(service) ? '/service/' + input.slice(service.length) : input, init);
const [id, frames] = location.hash.slice(1).split('&frames=');
const rig = window.rig = { log: [], opened: [], errors: [] };
window.addEventListener('error', (event) => rig.errors.push(String(event.message)));
window.addEventListener('unhandledrejection', (event) => rig.errors.push(String(event.reason?.message ?? event.reason)));
window.coda = { open: async (url) => void rig.opened.push(url), ...(frames === 'update' ? {} : { embed: frames === 'no' ? undefined : async (url) => (await real('/embed', { method: 'POST', body: url })).json() }) };
// 框里的网页肯答话的（样张带着这一段）：在它里面算一句。另加的探针自己说来的在 rig.probe。
let asked = 0;
const waiting = new Map();
window.addEventListener('message', ({ data }) => { if (data?.probe) rig.probe = data.probe; if (data?.ran) { waiting.get(data.ran)?.(data.value); waiting.delete(data.ran); } });
rig.inside = (code) => new Promise((done, fail) => {
  const n = ++asked, frame = [...document.querySelectorAll('iframe')].find((one) => one.style.visibility !== 'hidden');
  if (!frame) return fail(new Error('没有看得见的框'));
  waiting.set(n, done);
  setTimeout(() => waiting.delete(n) && done('没答'), 3000);
  frame.contentWindow.postMessage({ run: n, code }, '*');
});
const [{ connectDb }, { connectPage }, { createAsker }] = await Promise.all(['db', 'page', 'why'].map((name) => import('/plugin/view/host/capabilities/' + name + '.mjs')));
// 问「样子由谁决定」的答话：都记在 rig.answers；rig.hold 是真的时候先扣着，rig.release() 才交上去。
rig.answers = [];
const held = [];
rig.release = () => { rig.hold = false; for (const go of held.splice(0)) go(); };
const asker = (options) => {
  const real = createAsker(options);
  return { ...real, hear(message) { rig.answers.push(message); if (rig.hold && message.kind === 'why') held.push(() => real.hear(message)); else real.hear(message); } };
};
const page = connectPage({ id, signal: undefined, asker });
rig.view = page.capability.attach(document.getElementById('place'), {
  title: '样张',
  changed: (state) => rig.log.push({ state }),
  shown: (one) => rig.log.push({ shown: one.text?.length ?? null, version: one.version, trial: one.trial }),
  heard: (message) => rig.log.push({ heard: message }),
  failed: (error) => rig.log.push({ failed: error.message }),
});
await connectDb({ id, session: '${SESSION}', report: (event) => page.take(event) });
rig.ready = true;
</script></body></html>`;

/**
 * `workspace`：网页所在的文件夹（会话的工作目录）。`host`：用哪个域名打开（默认回环地址，是安全上下文；真客户端不是）。`before(路径, 读)`：给框的内容换成别的（批量试真实网页时加一段探针），回答 Response 或 null。
 * 回答 { address(编号, 能不能放框), open(相对路径) → 编号, write(编号, 整份文字, 谁) → 第几版, text(编号), embeds, close() }。
 */
export async function startPageRig({ workspace, host: name = '127.0.0.1', before = async () => null }) {
  const state = await mkdtemp(join(tmpdir(), 'page-rig-'));
  await mkdir(join(state, 'data'));
  const { host } = mockCoda({ state: join(state, 'data'), threads: { [SESSION]: workspaceOf(workspace) } });
  const buffer = createBuffer({ host, state: join(state, 'data') });
  const handler = filesHandler(buffer, createComments({ host, state: join(state, 'data'), buffer }), join(state, 'data'));
  const service = (method, path, body, signal = new AbortController().signal) => handler(new Request(`http://service/${path}`, { method, ...(body === undefined ? {} : { body }) }), { caller: { local: true }, signal });
  const read = (path) => service('GET', path.replace(/^files\//, ''));
  const embeds = await startEmbeds({ host: name, read, before: (path) => before(path, read) });
  const open = { 'access-control-allow-origin': '*' };
  const policy = () => VIEW_POLICY.replace("frame-src 'none'", `frame-src ${embeds.origin}`).replaceAll('coda-view:', `http://${name}:${server.address().port}`);
  const server = createServer(async (req, res) => {
    const { pathname, search } = new URL(req.url, 'http://rig');
    const gone = new AbortController();
    res.on('close', () => gone.abort());
    const body = req.method === 'POST' ? Buffer.concat(await req.toArray()) : undefined;
    if (pathname === '/') return res.writeHead(200, { 'content-type': TYPES['.html'], 'content-security-policy': 'sandbox allow-scripts' }).end(VIEW.replace('POLICY', policy()));
    if (pathname === '/embed') return res.writeHead(200, { 'content-type': TYPES['.json'], ...open }).end(JSON.stringify(embeds.embed(String(body))));
    if (pathname.startsWith('/service/files/')) {
      const answer = await service(req.method, pathname.slice('/service/files/'.length) + search, body, gone.signal);
      res.writeHead(answer.status, { ...Object.fromEntries(answer.headers), ...open });
      return answer.body ? void Readable.fromWeb(answer.body).on('error', () => res.end()).pipe(res) : res.end();
    }
    const file = resolve(PLUGIN, `.${pathname.replace(/^\/plugin/, '')}`);
    const type = TYPES[/\.\w+$/.exec(file)?.[0]];
    const content = pathname.startsWith('/plugin/') && file.startsWith(PLUGIN) && type ? await readFile(file).catch(() => null) : null;
    res.writeHead(content ? 200 : 404, { 'content-type': type ?? 'text/plain', ...open }).end(content);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return {
    embeds,
    address: (id, frames = 'yes') => `http://${name}:${server.address().port}/#${id}&frames=${frames}`,
    async open(path) {
      const answer = await (await service('POST', 'open', JSON.stringify({ session: SESSION, path, format: 'html' }))).json();
      if (!answer.id) throw Object.assign(new Error(answer.error?.message ?? '打不开'), { code: answer.error?.code });
      return answer.id;
    },
    text: async (id) => (await buffer.document(id, 'text/body')).text,
    write: async (id, text, actor = 'person') => (await buffer.write(id, [{ op: 'set', path: 'text/body', data: { text } }], { actor, session: SESSION })).version,
    async close() {
      server.closeAllConnections();
      server.close();
      embeds.close();
      await buffer.close();
      await rm(state, { recursive: true, force: true, maxRetries: 5 }); // 刚划掉的那一笔可能还在写
    },
  };
}
