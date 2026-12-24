// 工作目录里有哪些能打开的文件（plugin/lib/find-files.mjs 怎么扫），按格式打开（files 服务的 /open）。标题、分段、搜索见 home.test.mjs，别的路由见 boards.test.mjs。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, mkdir, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { listFiles } from '../plugin/lib/find-files.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { request, setup } from './support/mock-coda.mjs';

// 在工作目录里放文件；minute 越大改得越晚。
async function put(workspace, path, minute = 0, text = 'x\n') {
  const file = join(workspace, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text);
  const at = new Date(Date.UTC(2026, 0, 1, 0, minute));
  await utimes(file, at, at);
}
const gitIn = (cwd) => (...args) => promisify(execFile)('git', args, { cwd });
const post = async (handler, path, body) => {
  const response = await request(handler, 'POST', path, body);
  return { status: response.status, body: await response.json() };
};

const PLACES = ['node_modules/x', 'vendor/x', 'Pods/x', 'venv/x', 'docs/.cache'];
/** listFiles 的回答，最近改过的在前。 */
const newest = async (workspace, options) => {
  const { files, ...more } = await listFiles(workspace, options);
  return { files: files.sort((a, b) => b.mtime - a.mtime).map(({ path, mtime }) => ({ path, modifiedAt: new Date(mtime).toISOString() })), ...more };
};
const paths = async (workspace, options) => (await newest(workspace, options)).files.map((one) => one.path);

test('各种格式一起列；依赖目录、点开头的目录、链接、别的扩展名不列', async () => {
  const { workspace } = await setup();
  await put(workspace, 'board.board.json', 4, '{}');
  await put(workspace, 'a.md', 1);
  await put(workspace, 'docs/b.md', 3);
  await put(workspace, 'docs/deep/c.md', 2);
  await put(workspace, 'notes.txt', 9);
  for (const dir of PLACES) await put(workspace, `${dir}/skip.md`, 9);
  await symlink(join(workspace, 'a.md'), join(workspace, 'link.md'));

  assert.deepEqual(await newest(workspace), { files: [
    { path: 'board.board.json', modifiedAt: '2026-01-01T00:04:00.000Z' },
    { path: 'docs/b.md', modifiedAt: '2026-01-01T00:03:00.000Z' },
    { path: 'docs/deep/c.md', modifiedAt: '2026-01-01T00:02:00.000Z' },
    { path: 'a.md', modifiedAt: '2026-01-01T00:01:00.000Z' },
  ] });
});

test('自己扫时的上限：扫到的目录项到了就停，浅的先扫，带 truncated；读不了的子目录记个数，工作目录读不了报错', async () => {
  const { workspace } = await setup();
  await rm(join(workspace, 'board.board.json'));
  await put(workspace, 'old.md', 1);
  await put(workspace, 'new.md', 5);
  await put(workspace, 'sub/newest.md', 9);
  // 根下有 new.md、old.md、sub 三项：只够看这三项时，子目录里的扫不到。
  assert.deepEqual([await paths(workspace, { maxEntries: 3 }), (await newest(workspace, { maxEntries: 3 })).truncated], [['new.md', 'old.md'], true]);
  assert.equal((await newest(workspace, { maxEntries: 4 })).truncated, undefined);
  await chmod(join(workspace, 'sub'), 0o000);
  try {
    assert.deepEqual([await paths(workspace), (await newest(workspace)).skipped], [['new.md', 'old.md'], 1]);
  } finally {
    await chmod(join(workspace, 'sub'), 0o755);
  }
  await assert.rejects(newest(join(workspace, 'old.md')), { code: 'unavailable', message: /无法读取工作目录/ });
});

test('在 git 仓库里：整个被忽略的目录不列，里面跟踪着的和单独被忽略的文件照列，多深都列；依赖目录即使跟踪着也不列；删了的不列', async () => {
  const { workspace } = await setup();
  const git = gitIn(workspace);
  await rm(join(workspace, 'board.board.json'));
  await put(workspace, '.gitignore', 0, 'build/\ndist/\n*.tmp.md\n');
  await put(workspace, 'dist/out.md', 9);
  await put(workspace, 'build/kept.md', 5);
  await put(workspace, 'x.tmp.md', 6);
  await put(workspace, 'new.md', 4);
  await put(workspace, '文档/说 明.md', 3);
  await put(workspace, 'a/b/c/d/e/f/g/h/deep.md', 2);
  await put(workspace, 'gone.md', 9);
  for (const dir of PLACES) await put(workspace, `${dir}/skip.md`, 9);
  await symlink(join(workspace, 'new.md'), join(workspace, 'link.md'));
  await git('init', '-q');
  await git('add', '-f', 'build/kept.md', 'gone.md', 'vendor', 'link.md');
  await rm(join(workspace, 'gone.md'));
  assert.deepEqual(await newest(workspace), { files: ['x.tmp.md', 'build/kept.md', 'new.md', '文档/说 明.md', 'a/b/c/d/e/f/g/h/deep.md'].map((path, n) => ({ path, modifiedAt: `2026-01-01T00:0${6 - n}:00.000Z` })) });

  // 工作目录是仓库里的一个子目录：照样认上面的 .gitignore；是个被忽略的目录时，人就是要看它，全列。
  await put(workspace, 'a/y.tmp.md', 9);
  assert.deepEqual(await paths(join(workspace, 'a')), ['y.tmp.md', 'b/c/d/e/f/g/h/deep.md']);
  assert.deepEqual(await paths(join(workspace, 'dist')), ['out.md']);
});

test('套着的仓库各认各的 .gitignore：工作目录自己不是仓库、或外面也是仓库都行；仓库坏了退回自己扫', async () => {
  const { workspace } = await setup();
  await rm(join(workspace, 'board.board.json'));
  await put(workspace, 'plain.md', 5);
  await put(workspace, 'one/readme.md', 4);
  await put(workspace, 'one/.gitignore', 0, 'dist/\n');
  await put(workspace, 'one/dist/x.md', 9);
  await gitIn(join(workspace, 'one'))('init', '-q');
  await put(workspace, 'broken/.git/HEAD', 0, '坏的');
  await put(workspace, 'broken/b.md', 3);
  assert.deepEqual(await paths(workspace), ['plain.md', 'one/readme.md', 'broken/b.md']);
  await rm(join(workspace, 'broken'), { recursive: true });
  await gitIn(workspace)('init', '-q');
  assert.deepEqual(await paths(workspace), ['plain.md', 'one/readme.md']);
});

test('/open 不给 format 只收白板（原来的报错照旧）；给了只收那一种', async (t) => {
  const { mock, workspace, state } = await setup();
  await put(workspace, 'notes.md');
  await put(workspace, 'notes.txt');
  const buffer = createBuffer({ host: mock.host, state, writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000 });
  t.after(() => buffer.close().catch(() => {}));
  const handler = filesHandler(buffer, createComments({ host: mock.host, state, buffer }), state);
  const open = async (more) => {
    const { status, body } = await post(handler, '/open', { session: 's1', ...more });
    return status === 200 ? [200, body.path] : [status, body.error.code, body.error.message];
  };
  assert.deepEqual(await open({ path: 'notes.md' }), [400, 'not_board', 'notes.md 不是白板文件，只收 .board.json']);
  assert.deepEqual(await open({ path: 'notes.txt' }), [400, 'not_board', '只能打开 .board.json 文件']);
  assert.deepEqual(await open({ path: 'notes.md', format: 'markdown' }), [200, 'notes.md']);
  assert.deepEqual(await open({ path: 'board.board.json', format: 'markdown' }), [400, 'not_board', 'board.board.json 不是文档文件，只收 .md']);
  assert.deepEqual(await open({ path: 'board.board.json' }), [200, 'board.board.json']);
  assert.equal((await open({ path: 'notes.md', format: 'pdf' }))[1], 'invalid');
});
