// 锁形标记只在 DOM 里（elements/LockMarks.tsx），画布导出（版本预览、复制成图片等）从元素本身画图，不认它：
// 导出路径的源码里不能出现这个标记，也不能有「把页面 DOM 截成图」的做法（那样标记会被带进图里）。
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../vendor/open-artifacts/packages/whiteboard-editor/src/', import.meta.url));

async function sources(dir) {
  const found = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...(await sources(path)));
    else if (/\.(ts|tsx)$/.test(entry.name)) found.push(path);
  }
  return found;
}

test('锁形标记不进导出：导出和预览画图的源码不认 LockMarks、不用把页面截成图的库；标记不吃点击、对读屏隐藏', async () => {
  const exporters = await sources(join(SRC, 'export'));
  assert.ok(exporters.length > 0);
  for (const file of exporters) {
    const text = await readFile(file, 'utf8');
    assert.doesNotMatch(text, /LockMarks|wb-lock-mark|html-to-image|dom-to-image|domToImage|toPng\b/, file);
  }
  const marks = await readFile(join(SRC, 'elements', 'LockMarks.tsx'), 'utf8');
  assert.match(marks, /aria-hidden="true"/);
  const css = await readFile(join(SRC, 'elements', 'elements.css'), 'utf8');
  assert.match(css, /\.wb-lock-mark \{[^}]*pointer-events: none/s);
  // 只有元素层引用它（画布导出另有一套从元素画图的代码）。
  const users = [];
  for (const file of await sources(SRC)) if (/LockMarks/.test(await readFile(file, 'utf8')) && !file.endsWith('LockMarks.tsx')) users.push(file.slice(SRC.length));
  assert.deepEqual(users, [join('elements', 'ElementsLayer.tsx')]);
});
