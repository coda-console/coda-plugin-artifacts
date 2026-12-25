// 网页旁边的文件（plugin/lib/html/beside.mjs）：框里的网页按相对地址要的样式、脚本、图片、字体。网页不可信：不给的都是同一个 null。
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { appendFile, chmod, mkdir, readdir, rename, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { MAX_BESIDE_BYTES, readBeside } from '../plugin/lib/html/beside.mjs';
import { tempDir } from './support/mock-coda.mjs';

const textOf = async (found) => found && Buffer.from(await new Response(found.body).arrayBuffer()).toString();

/** 一个工作目录，网页在 site/ 里；外面、旁边各有一份不该读到的。 */
async function start() {
  const workspace = await tempDir('coda-artifacts-ws-');
  const outside = await tempDir('coda-artifacts-outside-');
  const site = join(workspace, 'site');
  await mkdir(join(site, 'css', 'deep'), { recursive: true });
  const file = join(site, 'page.html');
  await writeFile(file, '<p>页面</p>');
  await writeFile(join(site, 'css', 'a.css'), 'p{}');
  await writeFile(join(workspace, 'up.css'), '上一层');
  await writeFile(join(outside, 'secret.css'), '外面的');
  const ask = (path) => readBeside({ file, path });
  return { workspace, outside, site, file, ask, read: async (path) => textOf(await ask(path)) };
}

/** 这个进程现在开着几个文件。 */
const opened = async () => (await readdir('/dev/fd')).length;

test('旁边和下层文件夹里的样式、脚本、图片、字体给；类型按扩展名，大小写不分', async () => {
  const { site, ask, read } = await start();
  const types = {
    css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', svg: 'image/svg+xml', png: 'image/png', apng: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
    gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
  };
  for (const [extension, type] of Object.entries(types)) {
    await writeFile(join(site, `f.${extension}`), extension);
    const found = await ask(`f.${extension}`);
    assert.deepEqual([found.type, found.size, await textOf(found)], [type, extension.length, extension]);
  }
  await writeFile(join(site, 'css', 'deep', '图 1#?.PNG'), '图');
  assert.equal(await read(`css/deep/${encodeURIComponent('图 1#?.PNG')}`), '图');
  await writeFile(join(site, '空.css'), '');
  assert.equal(await read('%E7%A9%BA.css'), '');
});

test('别的类型、没有的、文件夹、点开头的都不给', async () => {
  const { site, ask } = await start();
  for (const name of ['other.html', 'data.json', 'notes.txt', 'a.mp4', 'a.css.map', 'css', '.hidden.css', 'a.wasm', 'x.pdf']) if (name !== 'css') await writeFile(join(site, name), 'x');
  await mkdir(join(site, '.git'));
  await writeFile(join(site, '.git', 'a.css'), 'x');
  await mkdir(join(site, 'folder.css'));
  for (const path of ['page.html', 'other.html', 'data.json', 'notes.txt', 'a.mp4', 'a.css.map', 'a.wasm', 'x.pdf', 'css', '.hidden.css', '.git/a.css', '%2Egit/a.css', 'folder.css', 'missing.css', 'css/a.css/b.css']) {
    assert.equal(await ask(path), null, path);
  }
});

test('地址只解码一次，跳出文件夹的各种写法都不给', async () => {
  const { workspace, site, ask, read } = await start();
  assert.equal(await read('css/a.css'), 'p{}');
  const paths = [
    '../up.css', 'css/../../up.css', '%2e%2e/up.css', '%2E%2E/up.css', '.%2e/up.css', '..%2Fup.css', '%2e%2e%2fup.css', '..\\up.css', '..%5Cup.css', 'css\\a.css', 'css%5Ca.css', 'css%2Fa.css',
    './css/a.css', 'css/./a.css', 'css//a.css', '/css/a.css', 'css/a.css/', '', '/', '.', '..', join(workspace, 'up.css'), encodeURIComponent(join(workspace, 'up.css')),
    'file:///etc/a.css', 'C:/a.css', 'c%3A/a.css', 'css/a.css%00', '%00.css', 'css/a.css%00.png', 'css/a.css?x', 'css/a.css#x', '%', '%zz.css', '%ff.css', 'css/%61.cs%', '~/a.css', null, undefined, 7, ['css/a.css'],
  ];
  for (const path of paths) assert.equal(await ask(path), null, String(path));
  // 解码过一次的不再解：名字里真有 %2e 的文件按名字给，写两层的不会变成 ..。
  await writeFile(join(site, '%2e%2e.css'), '名字就是这样');
  assert.equal(await read('%252e%252e.css'), '名字就是这样');
  assert.equal(await ask('%252e%252e/up.css'), null);
});

test('按真实路径核：链到文件夹外面、点开头的、别的类型的不给；链到文件夹里面的给', async () => {
  const { workspace, outside, site, ask, read } = await start();
  await writeFile(join(site, 'secret.env'), 'TOKEN=x');
  await writeFile(join(site, '.secret.css'), 'x');
  await symlink(join(outside, 'secret.css'), join(site, 'out.css'));
  await symlink(outside, join(site, 'outdir'));
  await symlink(join(workspace, 'up.css'), join(site, 'beside.css')); // 在工作目录里，不在网页的文件夹里
  await symlink(join(site, 'secret.env'), join(site, 'env.css'));
  await symlink(join(site, '.secret.css'), join(site, 'dot.css'));
  await symlink('loop.css', join(site, 'loop.css'));
  await symlink('nowhere.css', join(site, 'broken.css'));
  for (const path of ['out.css', 'outdir/secret.css', 'beside.css', 'env.css', 'dot.css', 'loop.css', 'broken.css']) assert.equal(await ask(path), null, path);
  await symlink(join('css', 'a.css'), join(site, 'inner.css'));
  await symlink('css', join(site, 'styles'));
  assert.equal(await read('inner.css'), 'p{}');
  assert.equal(await read('styles/a.css'), 'p{}');
});

test('网页的文件夹后来被换成链接的，一个都不给', async () => {
  const { outside, site, ask, read } = await start();
  await writeFile(join(outside, 'a.css'), '外面的');
  assert.equal(await read('css/a.css'), 'p{}');
  await rename(site, `${site}-old`);
  await symlink(outside, site);
  assert.equal(await ask('a.css'), null);
});

test('核的和读的是同一个文件：一边读一边把文件夹换来换去，读到的从来不是外面的', async () => {
  const { outside, site, ask } = await start();
  await writeFile(join(outside, 'a.css'), '外面的');
  const [css, kept, link] = ['css', 'kept', 'link'].map((name) => join(site, name));
  await symlink(outside, link);
  const swapper = spawn(process.execPath, ['-e', `
    const { renameSync } = require('node:fs');
    const [css, kept, link] = process.argv.slice(1);
    for (const until = Date.now() + 20_000; Date.now() < until;) for (let n = 0; n < 500; n += 1) { renameSync(css, kept); renameSync(link, css); renameSync(css, link); renameSync(kept, css); }
  `, css, kept, link], { stdio: 'ignore' });
  const ended = once(swapper, 'exit');
  const got = {};
  try {
    for (let round = 0; round < 1500 || ((got.null ?? 0) === 0 && round < 100_000); round += 1) {
      for (const text of await Promise.all(Array.from({ length: 4 }, async () => textOf(await ask('css/a.css'))))) got[text] = (got[text] ?? 0) + 1;
    }
  } finally {
    swapper.kill();
    await ended;
  }
  assert.deepEqual(Object.keys(got).sort(), ['null', 'p{}'], JSON.stringify(got));
  assert.ok(got['p{}'] > 0 && got.null > 0, `两种都要碰到过：${JSON.stringify(got)}`);
});

test('只给普通文件，读不了的不给；不会卡在管道上', async () => {
  const { site, ask } = await start();
  execFileSync('mkfifo', [join(site, 'pipe.css')]);
  assert.equal(await ask('pipe.css'), null);
  if (process.getuid() === 0) return;
  await writeFile(join(site, 'locked.css'), 'x');
  await chmod(join(site, 'locked.css'), 0);
  assert.equal(await ask('locked.css'), null);
});

test('32 MB 封顶；大文件边读边给，不整份进内存', async () => {
  const { site, ask } = await start();
  const big = join(site, 'big.png');
  await writeFile(big, '头');
  await truncate(big, MAX_BESIDE_BYTES + 1);
  assert.equal(await ask('big.png'), null);
  await truncate(big, MAX_BESIDE_BYTES);
  const found = await ask('big.png');
  assert.equal(found.size, MAX_BESIDE_BYTES);
  let [bytes, largest] = [0, 0];
  for await (const chunk of found.body) [bytes, largest] = [bytes + chunk.length, Math.max(largest, chunk.length)];
  assert.equal(bytes, MAX_BESIDE_BYTES);
  assert.ok(largest <= 1024 * 1024, `一次给了 ${largest} 字节`);
});

test('读完、取消、停下、不给、读到一半变短，文件都关上', async () => {
  const { site, file, ask, read } = await start();
  const big = join(site, 'big.png');
  await writeFile(big, Buffer.alloc(4 * 1024 * 1024, 7));
  const before = await opened();
  await read('big.png');
  await ask('page.html');
  assert.equal(await opened(), before, '读完');

  const some = (await ask('big.png')).body.getReader();
  await some.read();
  assert.equal(await opened(), before + 1, '还没停的开着');
  await some.cancel();
  assert.equal(await opened(), before, '取消');

  const stop = new AbortController();
  const reader = (await readBeside({ file, path: 'big.png', signal: stop.signal })).body.getReader();
  await reader.read();
  stop.abort(new Error('停'));
  await assert.rejects(reader.read(), /停/);
  const late = await readBeside({ file, path: 'big.png', signal: stop.signal });
  await assert.rejects(new Response(late.body).arrayBuffer(), /停/);
  await new Promise((done) => setTimeout(done, 20));
  assert.equal(await opened(), before, '停下');

  const cut = (await ask('big.png')).body.getReader();
  await cut.read();
  await truncate(big, 10);
  await assert.rejects(async () => { while (!(await cut.read()).done); }, /变短/);
  assert.equal(await opened(), before, '变短');

  const grown = await ask('big.png');
  await appendFile(big, '后来加的');
  assert.equal((await new Response(grown.body).arrayBuffer()).byteLength, 10, '变长的只给打开时的那么多');
  const gone = await ask('css/a.css');
  await rm(join(site, 'css', 'a.css'));
  assert.equal(await textOf(gone), 'p{}', '打开之后删掉的照样读完');
});
