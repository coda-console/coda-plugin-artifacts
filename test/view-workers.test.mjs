// 编辑器的 Worker 脚本压着放在插件里（插件包有大小上限）：页面取来解开，记在编辑器起 Worker 时写的那个地址名下。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { gunzipSync, gzipSync } from 'node:zlib';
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

async function install(answer) {
  const trace = { shims: [], workers: [] }, asked = [], real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    return String(url) === LIST ? new Response(JSON.stringify(['assets/look-1.js.gz'])) : answer();
  };
  try {
    await installWorkers(trace, LIST);
  } finally {
    globalThis.fetch = real;
  }
  return { trace, asked };
}

test('清单里列的每一份都是压着的，解开是单文件经典脚本', async () => {
  const editor = join(PLUGIN, 'view/editor');
  const files = JSON.parse(await readFile(join(editor, 'workers.json'), 'utf8'));
  assert.ok(files.length > 0);
  for (const file of files) {
    assert.match(file, /^assets\/[\w-]+\.js\.gz$/);
    const script = gunzipSync(await readFile(join(editor, file))).toString('utf8').replace(/^\/\*![\s\S]*?\*\/\n/, '');
    assert.ok(script.startsWith('(function(){') && !script.includes('import.meta'), file);
  }
});

test('取压好的那份、解开；编辑器照原来的地址起，起的是解开的脚本', async () => {
  const { trace, asked } = await install(() => new Response(gzipSync(SCRIPT)));
  assert.deepEqual(asked, [LIST, at('assets/look-1.js.gz')]);
  const [[href, script]] = [...trace.workerScripts];
  assert.equal(href, at('assets/look-1.js'));
  assert.equal(script.type, 'text/javascript');
  assert.equal(await script.text(), SCRIPT);
  new window.Worker(href, { type: 'module' });
  assert.equal(trace.workers.at(-1).via, 'blob');
  assert.ok(made.at(-1).startsWith('blob:'));
});

test('取不到、解不开，都说取不到哪一份', async () => {
  const packed = at('assets/look-1.js.gz');
  for (const [answer, why] of [[() => new Response('', { status: 404 }), 'HTTP 404'], [() => new Response(SCRIPT), '解不开'], [() => new Response(gzipSync(SCRIPT).subarray(0, 20)), '解不开']]) {
    await assert.rejects(install(answer), { message: `取不到 Worker 脚本 ${packed}：${why}`, ours: true });
  }
});
