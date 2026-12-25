// 测试台里的假 window.coda.embed：照 Coda 客户端的规矩（PluginViewEmbed、PluginViewEmbeds）把插件服务的地址换成隔离框的地址，内容由它来答。
// - 从另一个来源（另一个端口）答，视图的策略只放行它；每次 embed 一个新的地址 /embed/<记号>/<源地址的最后一段>。
// - 只收 GET，别的 405。文档本身向模块要那个地址；同一个记号下别的路径，扩展名在类型表里才去源地址所在的文件夹问，别的 404。
//   空的、`.`、`..`、解码后带斜线和控制字符的一段都不给。去问的时候只有地址，没有请求头和请求体。
// - 类型、策略由它给，来源的回答头只留长度和 charset；来源不是 200 就不给内容，状态照抄（不是 4xx、5xx 的当 502）。
// - 没给过的地址（视图关了以后的旧地址也算）：真的连去都不让去，框停在原处，不响 load。这里收下请求不答，也就不响。
// - 框自己跳走，真的默认拦下，网页留在原处：只有框里滚到 `#…`、视图给它换一个地址放行。拦要在浏览器里拦，规矩是这里的 `mayGo`：
//   Chrome 的在 cdp.mjs（`guard`），WebKit 的在 inside-webkit.swift。Chrome 只拦得住走网络的（去网上的先被视图的 frame-src 挡住，变成浏览器的错误页），about:blank、data: 照样跳走（编辑器当「跳去了别的地方」停掉它）。
// 没有复刻的：框和视图在同一条线上（这里 Chrome 给它另一个进程）。
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

const LIBRARIES = 'https://cdnjs.cloudflare.com https://esm.sh https://cdn.jsdelivr.net https://unpkg.com https://fonts.googleapis.com https://fonts.gstatic.com https://fonts.bunny.net';
const FRAME_POLICY = `default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' coda-html: ${LIBRARIES}; style-src 'unsafe-inline' coda-html: ${LIBRARIES}; img-src data: blob: coda-html: ${LIBRARIES}; font-src data: coda-html: ${LIBRARIES}; media-src data: blob: ${LIBRARIES}; connect-src data: blob:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`;
const SHARED = { css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf' };
const BESIDE = { ...SHARED, svg: 'image/svg+xml', png: 'image/png', apng: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon' };
const SERVICE = 'coda-view://service/';

/** 正放着 `at` 的框能不能去 `url`：换成另一份给过的内容才行，自己重来、去旁边的文件、去网上都不行。 */
export const mayGo = (url, at) => /^\/embed\/[^/]+\/[^/]+$/.test(new URL(url).pathname) && new URL(url).origin === new URL(at).origin && new URL(url).pathname.split('/')[2] !== new URL(at).pathname.split('/')[2];

/**
 * `read(路径)`：向插件的服务 GET 一次（`路径` 是 coda-view://service/ 之后的），回答 Response。`before(路径)`：答之前等它（测试台用来拖住、顶替）。
 * 回答 { origin, embed(地址) → { url }, asked（框来取过的 { method, path, status, cors, cookie }）, close() }。
 */
export async function startEmbeds({ host, read, before = async () => null }) {
  const given = new Map(); // 记号 → { folder, name }
  const asked = [];
  let origin;
  const server = createServer(async (req, res) => {
    const { pathname } = new URL(req.url, origin);
    const answer = (status, headers = {}, body) => {
      asked.push({ method: req.method, path: pathname, status, cors: req.headers['sec-fetch-mode'] === 'cors' || req.headers.origin !== undefined, cookie: req.headers.cookie ?? req.headers.authorization ?? null });
      res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...headers }).end(body);
    };
    if (req.method !== 'GET') return answer(405, { allow: 'GET' });
    const [, , token, ...rest] = pathname.split('/');
    const source = given.get(token);
    const beside = rest.join('/') === source?.name ? null : (/\.([a-z0-9]+)$/i.exec(rest.at(-1) ?? '')?.[1].toLowerCase() ?? '');
    let parts;
    try {
      parts = rest.map(decodeURIComponent);
    } catch {
      return answer(404);
    }
    if (!source) return void asked.push({ method: 'GET', path: pathname, status: null });
    if ((beside !== null && !BESIDE[beside]) || parts.length === 0 || parts.some((part) => /^\.{0,2}$/.test(part) || /[/\\\p{Cc}]/u.test(part))) return answer(404);
    const path = source.folder + rest.join('/');
    const response = (await before(path)) ?? (await read(path));
    if (response.status !== 200) return answer(response.status >= 400 ? response.status : 502);
    const charset = /charset=([^;]+)/i.exec(response.headers.get('content-type') ?? '')?.[1];
    const type = (beside === null ? 'text/html' : BESIDE[beside]) + (charset ? `; charset=${charset}` : '');
    answer(200, {
      'content-type': type, 'x-content-type-options': 'nosniff',
      ...(beside === null ? { 'content-security-policy': FRAME_POLICY.replaceAll('coda-html:', origin) } : SHARED[beside] ? { 'access-control-allow-origin': '*' } : {}),
    }, Buffer.from(await response.arrayBuffer()));
  });
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  origin = `http://${host}:${server.address().port}`;
  return {
    origin,
    asked,
    embed(address) {
      if (typeof address !== 'string' || !address.startsWith(SERVICE)) throw new Error('只能放插件页面读得到的只读地址');
      const path = address.slice(SERVICE.length).replace(/[?#].*$/, '');
      const at = path.lastIndexOf('/') + 1;
      const token = randomUUID();
      given.set(token, { folder: path.slice(0, at), name: path.slice(at) });
      return { url: `${origin}/embed/${token}/${path.slice(at)}` };
    },
    /** 视图关了：给过的地址全部作废。 */
    forget: () => given.clear(),
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}
