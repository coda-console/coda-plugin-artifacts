// 页面会载的每个文件，浏览器都载得了：从页面的入口顺着静态和动态的 import 走到的，不引 node:、不用 Buffer、process。
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';

test('页面的入口一路引到的文件：不引 node: 模块，不用 Buffer、process', async () => {
  const host = new URL('../plugin/view/host/', import.meta.url);
  const queue = (await readdir(host, { recursive: true })).filter((name) => name.endsWith('.mjs')).map((name) => new URL(name, host));
  const seen = new Set();
  while (queue.length > 0) {
    const url = queue.pop();
    if (seen.has(url.href)) continue;
    seen.add(url.href);
    const code = (await readFile(url, 'utf8')).replace(/^\s*(?:\/\/|\/?\*).*$/gm, '').replace(/\s\/\/ .*$/gm, '');
    assert.doesNotMatch(code, /\bBuffer\s*[.(]|\bprocess\s*\.|\brequire\s*\(/, url.pathname);
    for (const [, stated, bare] of code.matchAll(/^(?:import|export)\b[^';]*?\bfrom\s+'([^']+)'|\bimport[\s(]+'([^']+)'/gm)) {
      const from = stated ?? bare;
      assert.ok(from.startsWith('.'), `${url.pathname} 引了 ${from}`);
      queue.push(new URL(from, url));
    }
  }
  // 参数页的格式连它认一处的做法一起进页面，三维认件的三份是打开 .glb 时才动态载的：走不到它们，说明没顺着走下去。
  for (const file of ['formats/tune-places.mjs', 'three-d/glb.mjs', 'three-d/parts.mjs', 'three-d/view.mjs']) {
    assert.ok([...seen].some((href) => href.endsWith(`/lib/${file}`)), `没走到 ${file}`);
  }
});
