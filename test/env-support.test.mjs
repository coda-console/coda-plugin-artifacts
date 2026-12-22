// 测试助手 test/support/env.mjs 的 acceptsHost：按目标插件的 main.mjs 是否装配了适配层（createCodaHost）判断内核认 host 还是 coda，
// 不看 lib/host/ 的文件在不在（只加了适配层文件、内核还没迁的中间版本，内核仍读宿主对象）。
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { acceptsHost } from './support/env.mjs';
import { PLUGIN, tempDir } from './support/mock-coda.mjs';

// 拼一个最小的假插件目录：`hostFiles` 为真时有 lib/host/coda.mjs；`main` 是 main.mjs 的内容（null 为没有这个文件）。
async function fakePlugin({ hostFiles, main }) {
  const dir = await tempDir('coda-artifacts-fake-plugin-');
  await mkdir(join(dir, 'lib', 'host'), { recursive: true });
  if (hostFiles) await writeFile(join(dir, 'lib', 'host', 'coda.mjs'), 'export const createCodaHost = (coda) => coda;\n');
  if (main !== null) await writeFile(join(dir, 'main.mjs'), main);
  return dir;
}

test('内核已迁（main.mjs 装配了适配层）：认 host', async () => {
  const dir = await fakePlugin({ hostFiles: true, main: "import { createCodaHost } from './lib/host/coda.mjs';\nexport const activate = (coda) => createCodaHost(coda);\n" });
  assert.equal(acceptsHost(dir), true);
});

test('只有适配层文件、内核没迁（main.mjs 没用适配层）：认 coda，不因为 lib/host/ 存在就当成已迁', async () => {
  const dir = await fakePlugin({ hostFiles: true, main: 'export const activate = (coda) => coda.plugin.state;\n' });
  assert.equal(acceptsHost(dir), false);
});

test('更早的版本（没有适配层文件）、没有 main.mjs：认 coda', async () => {
  assert.equal(acceptsHost(await fakePlugin({ hostFiles: false, main: 'export const activate = (coda) => coda.plugin.state;\n' })), false);
  assert.equal(acceptsHost(await fakePlugin({ hostFiles: false, main: null })), false);
});

test('本仓库的 plugin/：认 host', () => {
  assert.equal(acceptsHost(PLUGIN), true);
});
