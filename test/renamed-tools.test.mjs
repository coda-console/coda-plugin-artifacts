// 读、写、看是哪种文件都用的一套（0.2.10 改的名）：发给助手的每一处拼出来的工具名都在清单里，插件里不再提旧名，新的几种回答。
import assert from 'node:assert/strict';
import { readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import test from 'node:test';
import { ARTIFACT_KIND, TEXT_KIND } from '../plugin/lib/protocols.mjs';
import { baselineEnv } from './support/baseline.mjs';
import { FILE } from './support/env.mjs';
import { PLUGIN } from './support/mock-coda.mjs';

const manifest = JSON.parse(await readFile(join(PLUGIN, 'package.json'), 'utf8'));
// 自己写的部分：view、lib/oa、lib/parse5 是构建出来的和第三方的。
const BUILT = new Set(['view', 'lib/oa', 'lib/parse5']);
async function sources(dir = PLUGIN) {
  const found = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (BUILT.has(relative(PLUGIN, path))) continue;
    if (entry.isDirectory()) found.push(...await sources(path));
    else if (/\.(mjs|json|md)$/.test(entry.name)) found.push([relative(PLUGIN, path), await readFile(path, 'utf8')]);
  }
  return found;
}
/** 旧名：三个白板工具、单数的读线程和读版本、那个协议。 */
const OLD = /(?<![A-Za-z0-9])board_(read|write|image|\*)|artifact_thread(?![s_])|artifact_version(?!s)|coda-artifacts\/board@|BOARD_KIND/;

test('插件里搜不到旧的工具名和旧协议', async () => {
  const found = (await sources()).flatMap(([file, text]) => text.split('\n').map((line, n) => (OLD.test(line) ? `${file}:${n + 1}: ${line.trim().slice(0, 100)}` : null)).filter(Boolean));
  assert.deepEqual(found, []);
});

test('代码里按协议和操作拼给助手的每个工具名，清单里都有、也开给会话', async () => {
  const opened = new Map(manifest.contributes.protocols.map((protocol) => [protocol.name, Object.values(protocol.permissions).flatMap((one) => (one.sessions ? [...one.operations ?? [], ...one.streams ?? []] : []))]));
  const kinds = { ARTIFACT_KIND, TEXT_KIND };
  const named = (await sources()).flatMap(([file, text]) => [...text.matchAll(/toolName\((\w+_KIND),\s*'(\w+)'\)/g)].map(([, kind, operation]) => ({ file, kind, operation })));
  assert.ok(named.length >= 10, `只扫到 ${named.length} 处`);
  for (const { file, kind, operation } of named) assert.ok(opened.get(kinds[kind])?.includes(operation), `${file}：${kind} 的 ${operation} 不是清单里开给会话的工具`);
});

test('看：只给 only 取得到图片元素的原图；整张、别的元素说白板还画不出来', async (t) => {
  const env = await baselineEnv(t);
  const look = (input) => env.mock.openStream(ARTIFACT_KIND, 'look', input, 's1');
  assert.equal((await look({ file: FILE, only: 'e12' })).status, 200);
  await assert.rejects(look({ file: FILE }), { code: 'invalid', message: /白板还画不出来/ });
  await assert.rejects(look({ file: FILE, only: 'e3' }), { code: 'invalid', message: /白板还画不出来/ });
  await assert.rejects(look({ file: FILE, only: 'zz' }), { code: 'not_found', message: '没有这个元素：zz' });
});

test('拿文档和网页去读、写、看：码还是 not_board，话里指到 text 那一对；链接指过去的也一样；别的文件照旧', async (t) => {
  const env = await baselineEnv(t);
  const workspace = dirname(env.file);
  await writeFile(join(workspace, 'a.md'), '# 一\n');
  await writeFile(join(workspace, 'b.html'), '<!doctype html><p>一</p>');
  await symlink(join(workspace, 'a.md'), join(workspace, 'alias.board.json'));
  for (const file of ['a.md', 'b.html', 'alias.board.json']) {
    await assert.rejects(env.call('read', { file }), { code: 'not_board', message: '文档和网页用 text_read' }, file);
    await assert.rejects(env.call('write', { file, writes: [{ op: 'delete', path: 'elements/e3' }] }), { code: 'not_board', message: '文档和网页用 text_write' }, file);
    await assert.rejects(env.mock.openStream(ARTIFACT_KIND, 'look', { file, only: 'e1' }, 's1'), { code: 'not_board', message: '文档和网页用 text_read' }, file);
  }
  await writeFile(join(workspace, 'c.txt'), '一');
  await assert.rejects(env.call('read', { file: 'c.txt' }), { code: 'not_board', message: '只能打开 .board.json 文件' });
});

test('读版本：给 version 没给 file 说清楚；线程和版本的两种读法按给没给那一项分', async (t) => {
  const env = await baselineEnv(t);
  await assert.rejects(env.call('versions', { version: 1 }), { code: 'invalid', message: /file/ });
  await env.call('read', { file: FILE });
  assert.equal((await env.call('versions', { file: FILE, version: 1 })).version, 1);
  assert.ok(Array.isArray((await env.call('versions', { file: FILE })).versions));
  const thread = await env.comments.create(env.id, { anchor: '', label: 'Whole board', text: '看看' });
  assert.equal((await env.call('threads', { file: FILE, thread: thread.id })).thread.id, thread.id);
  // 给了 thread 就是读那一条，status 不管。
  assert.equal((await env.call('threads', { file: FILE, thread: `${thread.id}#1`, status: 'resolved' })).thread.id, thread.id);
  assert.equal((await env.call('threads', { file: FILE })).threads.length, 1);
});
