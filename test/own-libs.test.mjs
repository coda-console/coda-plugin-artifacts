// 自己的两种压缩脚本（画图的 Mermaid、编辑器的 Worker）：插件里用 brotli 压着放（插件包有大小上限），页面解不开这种压法，
// 由模块解开、照递库的那条路递过来（lib/libs.mjs 的 `own/<内容哈希前 12 位>/<名字>`）。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { createCapabilities } from '../plugin/view/host/capabilities/index.mjs';
import { mockCoda, PLUGIN, request, tempDir } from './support/mock-coda.mjs';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const hashOf = (bytes) => sha256(bytes).slice(0, 12);

/** 插件里自家的每一份：{ name（递出去叫什么）, file（插件里压着的那一份） }。 */
async function own() {
  const workers = JSON.parse(await readFile(join(PLUGIN, 'view/editor/workers.json'), 'utf8'));
  return [
    { name: 'mermaid.js', file: join(PLUGIN, 'view/mermaid/mermaid.js.br') },
    ...workers.map(({ name, hash }) => ({ name, hash, file: join(PLUGIN, 'view/editor/assets', `${name}.br`) })),
  ];
}

async function module() {
  const root = await tempDir(), state = join(root, 'state');
  await mkdir(state);
  const { host } = mockCoda({ state });
  const buffer = createBuffer({ host, state });
  const handler = filesHandler(buffer, createComments({ host, state, buffer }), state);
  return { ask: (path) => request(handler, 'GET', path), close: () => buffer.close() };
}

test('安装包里没有 .js.gz：两种脚本都是 brotli 压着的', async () => {
  const packed = (await readdir(join(PLUGIN, 'view'), { recursive: true })).filter((name) => /\.(gz|br)$/.test(name)).sort();
  assert.deepEqual(packed.filter((name) => name.endsWith('.gz')), []);
  assert.deepEqual(packed, (await own()).map(({ file }) => file.slice(join(PLUGIN, 'view').length + 1)).sort());
});

test('名单上的：解开和插件里那一份一字不差，照递库的样子递（gzip、长缓存），地址里是内容的哈希', async (t) => {
  const m = await module();
  t.after(m.close);
  const sources = [];
  for (const { name, hash: listed, file } of await own()) {
    const content = brotliDecompressSync(await readFile(file));
    const hash = hashOf(content);
    if (listed) assert.equal(listed, hash, name);
    const res = await m.ask(`/libs/own/${hash}/${name}`);
    assert.equal(res.status, 200, name);
    assert.equal(res.headers.get('content-encoding'), 'gzip');
    assert.equal(res.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.equal(res.headers.get('content-type'), 'text/javascript; charset=utf-8');
    const sent = Buffer.from(await res.arrayBuffer());
    assert.equal(res.headers.get('content-length'), String(sent.length));
    assert.ok(gunzipSync(sent).equals(content), name);
    sources.push({ name, sha: sha256(content) });
  }
  // Mermaid 递出去的就是发布的那一份：散列和 vendor/mermaid/README.md 里记着的一样。
  assert.ok((await readFile(join(PLUGIN, '..', 'vendor/mermaid/README.md'), 'utf8')).includes(sources[0].sha));
});

test('名单以外的没有：名字、哈希对不上，或想借地址走到别的文件', async (t) => {
  const m = await module();
  t.after(m.close);
  const [mermaid] = await own();
  const hash = hashOf(brotliDecompressSync(await readFile(mermaid.file)));
  for (const path of [
    `own/${hash}/mermaid.min.js`, `own/000000000000/mermaid.js`, `own/${hash}/mermaid.js.br`, `own/${hash}/`, `own/${hash}`, 'own', 'own/',
    `own/${hash}/workers.json`, `own/${hash}/../mermaid.js`, `own/${hash}/mermaid.js/x`, `own/${hash}%2Fmermaid.js`, `own/constructor/mermaid.js`, `own/${hash}/constructor`,
  ]) {
    const res = await m.ask(`/libs/${path}`);
    assert.equal(res.status, 404, path);
    assert.equal((await res.json()).error.code, 'not_found', path);
  }
});

test('宿主递给编辑器的画图脚本地址就是模块名单上的那个', async (t) => {
  const m = await module();
  t.after(m.close);
  const capabilities = createCapabilities({ id: 'f', session: 's', signal: new AbortController().signal });
  const address = capabilities.libs.mermaid;
  assert.ok(address.startsWith('coda-view://service/files/libs/own/'), address);
  assert.equal((await m.ask(address.slice('coda-view://service/files'.length))).status, 200);
});
