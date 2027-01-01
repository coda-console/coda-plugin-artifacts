// 编辑器的 Worker 脚本压着放在插件里（插件包有大小上限）：页面向模块取解开的，记在编辑器起 Worker 时写的那个地址名下。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { brotliDecompressSync } from 'node:zlib';
import { PLUGIN } from './support/mock-coda.mjs';

const made = []; // 起过的 Worker 用的地址
globalThis.Worker = class extends EventTarget {
  constructor(url) {
    super();
    made.push(String(url));
  }
};
globalThis.window = globalThis;
globalThis.document = { baseURI: 'coda-view://view/view/index.html' };
const { installWorkers } = await import('../plugin/view/host/shims.mjs');

const LIST = 'coda-view://view/view/editor/workers.json', SCRIPT = '(function(){postMessage("好")})();';
const at = (name) => new URL(name, LIST).href;
const FROM = 'coda-view://service/files/libs/own/0123456789ab/look-1.js';

async function install(answer) {
  const trace = { shims: [], workers: [] }, asked = [], real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    return String(url) === LIST ? new Response(JSON.stringify([{ name: 'look-1.js', hash: '0123456789ab' }])) : answer();
  };
  try {
    await installWorkers(trace, LIST);
  } finally {
    globalThis.fetch = real;
  }
  return { trace, asked };
}

test('清单里列的每一份都压着放，解开是单文件经典脚本，哈希是内容的', async () => {
  const editor = join(PLUGIN, 'view/editor');
  const files = JSON.parse(await readFile(join(editor, 'workers.json'), 'utf8'));
  assert.ok(files.length > 0);
  for (const { name, hash } of files) {
    assert.match(name, /^[\w-]+\.js$/);
    const whole = brotliDecompressSync(await readFile(join(editor, 'assets', `${name}.br`)));
    assert.equal(hash, createHash('sha256').update(whole).digest('hex').slice(0, 12), name);
    const script = whole.toString('utf8').replace(/^\/\*![\s\S]*?\*\/\n/, '');
    assert.ok(script.startsWith('(function(){') && !script.includes('import.meta'), name);
  }
});

test('向模块取解开的那份；编辑器照原来的地址起，起的就是它', async () => {
  const { trace, asked } = await install(() => new Response(SCRIPT));
  assert.deepEqual(asked, [LIST, FROM]);
  const [[href, script]] = [...trace.workerScripts];
  assert.equal(href, at('assets/look-1.js'));
  assert.equal(script.type, 'text/javascript');
  assert.equal(await script.text(), SCRIPT);
  new window.Worker(href, { type: 'module' });
  assert.equal(trace.workers.at(-1).via, 'blob');
  assert.ok(made.at(-1).startsWith('blob:'));
});

test('取不到、读不全、连不上插件，都说取不到哪一份', async () => {
  const cut = () => new Response(new ReadableStream({ start: (stream) => stream.error(new TypeError('断了')) }));
  for (const [answer, why] of [[() => new Response('', { status: 404 }), 'HTTP 404'], [cut, '读不全'], [() => Promise.reject(new TypeError('Failed to fetch')), '连不上插件']]) {
    await assert.rejects(install(answer), { message: `取不到 Worker 脚本 ${FROM}：${why}`, ours: true });
  }
});
