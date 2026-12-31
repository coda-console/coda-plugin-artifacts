// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
// 独立的试验页：不经模块，把编辑器包打出来，在浏览器里开一份 .glb。宿主是假的（host.mjs），零件表、认件、角度时刻用的是 plugin/lib/three-d/ 那一份。
// 用法：node trial/serve.mjs [端口]，要先构建过一次编辑器（用它装好的依赖），three 从 THREE（装好的 three 0.188.0 那个目录）或 plugin/node_modules/three 取。
// 页面：/?file=robot，还能带 &platform=ios、&time=0（没有动画条的看法不用带）。文件是 test/fixtures/three-d/ 里的，加上 fetch.mjs 取到 .cache/three-d/ 的。
import { execFile } from 'node:child_process';
import { cp, mkdir, readdir, readFile, rm, stat, symlink } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import { DECODERS, libFile, SCRIPTS, VERSION } from './libs.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = fileURLToPath(new URL('../../../../../', import.meta.url));
const packages = join(root, 'vendor', 'open-artifacts', 'packages');
const deps = join(root, '.cache', 'editor-build', 'node_modules');
export const THREE = process.env.THREE ?? join(root, 'plugin', 'node_modules', 'three');
const SAMPLES = [join(root, 'test', 'fixtures', 'three-d'), join(root, '.cache', 'three-d')];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary' };

/** 打包，和产品同一份打包脚本（build/bundle.mjs），产物不进 plugin/。回答产物在哪。 */
export async function build(work = join(root, '.cache', 'model-trial'), editors = { 'editor-model': 'model-editor' }) {
  await rm(work, { recursive: true, force: true });
  await mkdir(join(work, 'node_modules', '@openartifactsai'), { recursive: true });
  await cp(packages, join(work, 'packages'), { recursive: true });
  await cp(join(root, 'vendor', 'open-artifacts', 'tsconfig.json'), join(work, 'tsconfig.json'));
  await cp(join(root, 'build', 'bundle.mjs'), join(work, 'bundle.mjs'));
  for (const name of await readdir(deps)) if (name !== '@openartifactsai' && !name.startsWith('.')) await symlink(join(deps, name), join(work, 'node_modules', name));
  for (const dir of await readdir(join(work, 'packages'))) {
    const { name } = JSON.parse(await readFile(join(work, 'packages', dir, 'package.json'), 'utf8'));
    await symlink(join('..', '..', 'packages', dir), join(work, 'node_modules', name));
  }
  const out = join(work, 'dist');
  await promisify(execFile)(process.execPath, [join(work, 'bundle.mjs'), JSON.stringify({ editors, out })], { cwd: work, maxBuffer: 1e8 });
  return out;
}

const isFile = (path) => stat(path).then((one) => one.isFile(), () => false);
const within = (dir, path) => {
  const full = resolve(dir, `.${sep}${path}`);
  return full.startsWith(dir.replace(/\/?$/, sep)) ? full : null;
};

/** 起来 → { url, asked: 取过的地址, more: 另加的样本（名字 → 字节）, stop }。 */
export async function serve({ dist, port = 0 }) {
  const asked = [];
  const more = new Map();
  /** 地址 → [内容, 类型]；没有回 null。 */
  async function answer(path) {
    if (path === '/') return [Buffer.from(await page(dist)), TYPES['.html']];
    if (path === '/favicon.ico') return [Buffer.alloc(0), 'image/x-icon'];
    const lib = `/libs/three/${VERSION}/`;
    if (path.startsWith(lib)) {
      const found = await libFile(THREE, path.slice(lib.length));
      return found && [found.body, found.type];
    }
    if (path === '/files') {
      const names = (await Promise.all(SAMPLES.map((dir) => readdir(dir).catch(() => [])))).flat().filter((name) => name.endsWith('.glb')).map((name) => name.slice(0, -4));
      return [Buffer.from(JSON.stringify([...names, ...more.keys()])), 'application/json'];
    }
    const own = { '/trial/': here, '/three-d/': join(root, 'plugin', 'lib', 'three-d'), '/view/': dist };
    for (const [at, dir] of Object.entries(own)) {
      const file = path.startsWith(at) ? within(dir, path.slice(at.length)) : null;
      if (file && await isFile(file)) return [await readFile(file), TYPES[extname(file)] ?? 'application/octet-stream'];
    }
    const sample = /^\/files\/([\w-]+)\.glb$/.exec(path)?.[1];
    if (sample && more.has(sample)) return [more.get(sample), TYPES['.glb']];
    for (const dir of sample ? SAMPLES : []) if (await isFile(join(dir, `${sample}.glb`))) return [await readFile(join(dir, `${sample}.glb`)), TYPES['.glb']];
    return null;
  }
  const server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url, 'http://trial').pathname);
    asked.push(path);
    void answer(path).catch(() => null).then((found) => {
      if (!found) return response.writeHead(404).end();
      const [body, type] = found;
      // 模型不压：页面照 content-length 说到百分之几。
      const packed = type === TYPES['.glb'] || body.length === 0 ? body : gzipSync(body);
      response.writeHead(200, { 'content-type': type, 'content-length': packed.length, 'cache-control': path.startsWith('/libs/') ? 'public, max-age=31536000, immutable' : 'no-store', ...(packed === body ? {} : { 'content-encoding': 'gzip' }) });
      response.end(packed);
    });
  });
  await new Promise((done) => server.listen(port, '127.0.0.1', done));
  return { url: `http://127.0.0.1:${server.address().port}`, asked, more, stop: () => new Promise((done) => {
    server.closeAllConnections();
    server.close(done);
  }) };
}

/** 编辑器打出来的入口页，前面加上假宿主：`window.openartifacts` 要在编辑器载入前就在。 */
async function page(dist) {
  const html = await readFile(join(dist, 'model-editor', 'index.html'), 'utf8');
  const libs = JSON.stringify({ base: `/libs/three/${VERSION}/`, scripts: SCRIPTS, decoders: DECODERS });
  return html.replaceAll('"../', '"/view/').replace('<head>', `<head>\n<script>window.__libs = ${libs};</script>\n<script type="module" src="/trial/host.mjs"></script>`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { url } = await serve({ dist: await build(), port: Number(process.argv[2] ?? 0) });
  console.log(`${url}/?file=robot`);
}
