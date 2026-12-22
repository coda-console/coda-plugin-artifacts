// 粘贴图片的服务（plugin/lib/paste.mjs）：按路径读会话工作目录里的图片（Finder 复制图片时剪贴板里只有路径）。
// 只认工作目录之内（解开链接后）、图片扩展名、不超过上限；绝对路径、file:// 地址、相对路径都行。
import assert from 'node:assert/strict';
import { mkdir, symlink, truncate, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { MAX_IMAGE_BYTES, pasteHandler } from '../plugin/lib/paste.mjs';
import { mockCoda, request, tempDir, workspaceOf } from './support/mock-coda.mjs';

// 1×1 的 PNG。
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function start() {
  const workspace = await tempDir('coda-artifacts-ws-');
  const outside = await tempDir('coda-artifacts-outside-');
  const { host } = mockCoda({ state: await tempDir('coda-artifacts-state-'), threads: { s1: workspaceOf(workspace) } });
  const handler = pasteHandler(host);
  const read = async (path, session = 's1') => {
    const response = await request(handler, 'POST', '/image', { session, path });
    const body = await response.json();
    return response.ok ? body : body.error;
  };
  return { workspace, outside, read };
}

test('读工作目录里的图片：绝对路径、file:// 地址、相对路径都行，回答名字、类型和内容', async () => {
  const { workspace, read } = await start();
  await mkdir(join(workspace, 'pics'));
  await writeFile(join(workspace, 'pics', '截图 1.png'), PNG);
  for (const path of [join(workspace, 'pics', '截图 1.png'), pathToFileURL(join(workspace, 'pics', '截图 1.png')).href, 'pics/截图 1.png']) {
    const answer = await read(path);
    assert.deepEqual([answer.name, answer.type, answer.size], ['截图 1.png', 'image/png', PNG.length], path);
    assert.deepEqual(Buffer.from(answer.data, 'base64'), PNG);
  }
});

test('工作目录之外的、链接指到外面的、链到非图片文件的、不是图片的、没有的、太大的都不读', async () => {
  const { workspace, outside, read } = await start();
  await writeFile(join(outside, 'secret.png'), PNG);
  await symlink(join(outside, 'secret.png'), join(workspace, 'link.png'));
  await writeFile(join(workspace, 'secret.env'), 'TOKEN=x');
  await symlink(join(workspace, 'secret.env'), join(workspace, 'disguised.png'));
  await writeFile(join(workspace, 'notes.txt'), 'x');
  await writeFile(join(workspace, 'big.png'), '');
  await truncate(join(workspace, 'big.png'), MAX_IMAGE_BYTES + 1);
  assert.equal((await read(join(outside, 'secret.png'))).code, 'outside_workspace');
  assert.equal((await read('link.png')).code, 'outside_workspace');
  assert.equal((await read('../' + 'x.png')).code, 'not_found');
  assert.equal((await read('notes.txt')).code, 'invalid');
  assert.equal((await read('disguised.png')).code, 'invalid', '链到工作目录里别的文件的 .png 不读');
  assert.equal((await read('missing.png')).code, 'not_found');
  assert.equal((await read('big.png')).code, 'too_large');
  assert.equal((await read('a.png', 'unknown-session')).code !== undefined, true);
});
