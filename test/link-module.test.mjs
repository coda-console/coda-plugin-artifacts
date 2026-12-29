// 页面上点了指向文件的链接，模块那一问（boards 服务的 /link）：在不在、在不在工作目录里、能不能开。
import assert from 'node:assert/strict';
import { chmod, mkdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { boardsHandler } from '../plugin/lib/boards.mjs';
import { mockCoda, request, SAMPLE, tempDir, workspaceOf } from './support/mock-coda.mjs';

async function start(t) {
  const [workspace, outside, state] = await Promise.all(['coda-artifacts-ws-', 'coda-artifacts-out-', 'coda-artifacts-state-'].map(tempDir));
  t.after(() => Promise.all([workspace, outside, state].map((dir) => rm(dir, { recursive: true, force: true }))));
  const mock = mockCoda({ state, threads: { s1: workspaceOf(workspace), gone: workspaceOf(join(workspace, 'nowhere')) } });
  const handler = boardsHandler(mock.host, SAMPLE, state);
  const ask = async (path, session = 's1') => {
    const response = await request(handler, 'POST', '/link', { session, path });
    const body = await response.json();
    return response.ok ? body : { status: response.status, code: body.error.code, message: body.error.message };
  };
  await mkdir(join(workspace, 'docs', 'sub'), { recursive: true });
  for (const name of ['docs/plan.md', 'docs/a.board.json', 'docs/x.pdf', 'docs/计 划.md', 'docs/sub/deep.md']) await writeFile(join(workspace, name), 'x\n');
  await writeFile(join(outside, 'secret.md'), 'x\n');
  return { workspace: await realpath(workspace), outside: await realpath(outside), ask };
}

test('在工作目录里的文件：真实路径、能不能开', async (t) => {
  const { workspace, ask } = await start(t);
  assert.deepEqual(await ask('docs/plan.md'), { path: 'docs/plan.md', absolute: join(workspace, 'docs/plan.md'), format: 'markdown' });
  assert.equal((await ask('docs/a.board.json')).format, 'board');
  assert.equal((await ask('docs/计 划.md')).format, 'markdown');
  assert.deepEqual(await ask('docs/x.pdf'), { path: 'docs/x.pdf', absolute: join(workspace, 'docs/x.pdf'), format: null });
});

test('没有、是文件夹、写法不对：打不开，说清原因', async (t) => {
  const { ask } = await start(t);
  for (const [path, code, words] of [
    ['docs/none.md', 'not_found', /没有这个文件/],
    ['docs/plan.md/x', 'not_found', /没有这个文件/],
    ['docs', 'not_found', /是文件夹/],
    ['docs/sub', 'not_found', /是文件夹/],
    ['../x.md', 'invalid', /写得不对/],
    ['docs/../../x.md', 'invalid', /写得不对/],
    ['/etc/hosts', 'invalid', /写得不对/],
    ['', 'invalid', /写得不对/],
    ['.', 'outside_workspace', /不在工作目录里/],
  ]) {
    const answer = await ask(path);
    assert.equal(answer.code, code, path);
    assert.match(answer.message, words, path);
  }
  assert.equal((await ask('docs/plan.md', 'gone')).code, 'no_workspace');
});

test('一时进不去那个文件夹：说一时读不出，不说成没有；进得去了照旧，真没了才说没有', async (t) => {
  const { workspace, ask } = await start(t);
  const dir = join(workspace, 'docs/sub');
  await chmod(dir, 0);
  const { status, code, message } = await ask('docs/sub/deep.md').finally(() => chmod(dir, 0o700));
  assert.deepEqual([status, code], [503, 'unavailable']);
  assert.match(message, /^docs\/sub\/deep\.md 一时读不出，过一会儿再试：/);
  assert.equal((await ask('docs/sub/deep.md')).format, 'markdown');
  await rm(join(dir, 'deep.md'));
  assert.equal((await ask('docs/sub/deep.md')).code, 'not_found');
});

test('符号链接指到外面、上级目录被换成链接：不认', async (t) => {
  const { workspace, outside, ask } = await start(t);
  await symlink(join(outside, 'secret.md'), join(workspace, 'docs/leak.md'));
  await symlink(outside, join(workspace, 'docs/out'));
  await symlink(join(workspace, 'nowhere'), join(workspace, 'docs/broken.md'));
  for (const path of ['docs/leak.md', 'docs/out/secret.md']) assert.equal((await ask(path)).code, 'outside_workspace', path);
  assert.equal((await ask('docs/broken.md')).code, 'not_found');
  // 原来好好的上级目录，后来换成指向外面的链接。
  assert.equal((await ask('docs/sub/deep.md')).path, 'docs/sub/deep.md');
  await rename(join(workspace, 'docs/sub'), join(workspace, 'docs/was'));
  await writeFile(join(outside, 'deep.md'), 'x\n');
  await symlink(outside, join(workspace, 'docs/sub'));
  assert.equal((await ask('docs/sub/deep.md')).code, 'outside_workspace');
});

test('指到工作目录里面的链接：给真实路径；两头扩展名对不上的不算打得开', async (t) => {
  const { workspace, ask } = await start(t);
  await symlink(join(workspace, 'docs/plan.md'), join(workspace, 'short.md'));
  await symlink(join(workspace, 'docs/x.pdf'), join(workspace, 'as.md'));
  assert.deepEqual(await ask('short.md'), { path: 'docs/plan.md', absolute: join(workspace, 'docs/plan.md'), format: 'markdown' });
  assert.equal((await ask('as.md')).format, null);
});
