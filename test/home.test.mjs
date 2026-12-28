// 「全部文件」这一页的模块侧（plugin/lib/home.mjs，经 boards 服务的 /files、/thumbs、/new、/adopt）。归类的规则在 file-groups.test.mjs，名字的在 names.test.mjs。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fsPromises, { mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { boardText } from '../plugin/lib/board-format.mjs';
import { boardsHandler } from '../plugin/lib/boards.mjs';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { isTempOf } from '../plugin/lib/files.mjs';
import { listFiles, runGit } from '../plugin/lib/find-files.mjs';
import { imageFormatOn } from '../plugin/lib/formats/image.mjs';
import { registerFormat } from '../plugin/lib/formats/index.mjs';
import { COLORS, LIGHT, boardThumb } from '../plugin/lib/formats/board-thumb.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { FILLS, LIGHT as DRAWN_LIGHT, NOTES } from '../plugin/view/host/formats/board-thumb.mjs';
import { SAMPLE, request, setup } from './support/mock-coda.mjs';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 1);
async function put(workspace, path, text = 'x\n', at = T0) {
  await mkdir(dirname(join(workspace, path)), { recursive: true });
  await writeFile(join(workspace, path), text);
  await utimes(join(workspace, path), at / 1000, at / 1000);
}
const board = (title, items = [], format = 'open-artifacts-whiteboard') => JSON.stringify({ format, version: 1, title, items });
const note = (id, more = {}) => ({ type: 'note', id, x: 0, y: 0, w: 100, h: 100, text: '一', color: 'yellow', ...more });

async function start() {
  const env = await setup();
  await rm(join(env.workspace, 'board.board.json'));
  const handler = boardsHandler(env.mock.host, SAMPLE, env.state);
  const ask = async (route, body = {}) => {
    const response = await request(handler, 'POST', route, { session: 's1', ...body });
    return { status: response.status, body: await response.json() };
  };
  return { ...env, ask, put: (...args) => put(env.workspace, ...args), read: (path) => readFile(join(env.workspace, path), 'utf8').catch(() => null) };
}
const git = (cwd, at) => (...args) => promisify(execFile)('git', ['-c', 'user.name=a', '-c', 'user.email=a@b', '-c', 'commit.gpgsign=false', ...args], { cwd, env: { ...process.env, ...(at && { GIT_AUTHOR_DATE: `${at / 1000} +0000`, GIT_COMMITTER_DATE: `${at / 1000} +0000` }) } });
const timesOf = async (dir, options) => Object.fromEntries((await listFiles(dir, { commitTimesMs: 20_000, ...options })).files.map(({ path, at }) => [path, at]));

test('/files 里的网页：标题只看开头，构建产物收着，不能新建', async () => {
  const { ask, put: add } = await start();
  await add('报价.html', '<title>报价 &amp; 方案</title><h1>大标题</h1>', T0 + 2 * DAY);
  await add('旧/a.htm', `<style>${'x'.repeat(20_000)}</style><title>开头里读不到</title>`, T0 + DAY);
  for (const n of [1, 2, 3]) await add(`coverage/${n}.html`, '<title>覆盖率</title>', T0 + 3 * DAY);
  const [group] = (await ask('/files')).body.groups;
  assert.deepEqual([group.format, group.total, group.files.map((one) => one.title), group.aside.total, group.aside.why], ['html', 2, ['报价 & 方案', 'a'], 3, ['构建产物']]);
  assert.deepEqual((await ask('/files', { query: '覆盖率' })).body.total, 3);
  assert.equal((await ask('/new', { name: 'x', format: 'html' })).status, 400);
  assert.equal((await ask('/new', { name: 'x.html', format: 'markdown', dry: true })).body.reason, '不能新建网页');
});

test('/new：打了参数文件的扩展名说不能新建，不当成名字的一部分去建别的', async () => {
  const { ask, workspace } = await start();
  for (const name of ['x.tune', 'X.TUNE', 'x.md.tune']) {
    for (const format of ['board', 'markdown']) {
      assert.deepEqual((await ask('/new', { name, format, dry: true })).body, { format: 'tune', forced: true, path: null, exists: false, reason: '不能新建参数文件' }, name);
      const made = await ask('/new', { name, format });
      assert.deepEqual([made.status, made.body.error], [400, { code: 'invalid', message: '不能新建参数文件' }], name);
    }
  }
  assert.equal((await ask('/new', { name: 'x', format: 'tune' })).body.error.code, 'invalid');
  assert.deepEqual(await readdir(workspace), []);
});

test('/files 按格式分段：标题、时间、收起来的另放；读不出标题的用文件名', async () => {
  const { ask, put: add } = await start();
  await add('图.board.json', board('  架构图.json '), T0 + 3 * DAY);
  await add('坏.json.board.json', '{"title": 3', T0 + 2 * DAY);
  await add('docs/a.md', '# 甲 **一**\n', T0 + DAY);
  await add('docs/b.md', '没有标题\n', T0 + 2 * DAY);
  await add('二进制.md', Buffer.from([0xff, 0xfe, 0x23, 0]), T0);
  await add('test/x.md', '# 样本\n', T0);
  const iso = (days) => new Date(T0 + days * DAY).toISOString();
  assert.deepEqual((await ask('/files')).body, { groups: [
    { format: 'board', total: 2, files: [{ path: '图.board.json', format: 'board', title: '架构图', modifiedAt: iso(3) }, { path: '坏.json.board.json', format: 'board', title: '坏', modifiedAt: iso(2) }], aside: { total: 0, why: [], files: [] } },
    { format: 'markdown', total: 3, files: [{ path: 'docs/b.md', format: 'markdown', title: 'b', modifiedAt: iso(2) }, { path: 'docs/a.md', format: 'markdown', title: '甲 一', modifiedAt: iso(1) }, { path: '二进制.md', format: 'markdown', title: '二进制', modifiedAt: iso(0) }],
      aside: { total: 1, why: ['测试数据'], files: [{ path: 'test/x.md', format: 'markdown', title: '样本', modifiedAt: iso(0), aside: '测试数据' }] } },
  ] });
  // 改了标题马上看得到。
  await add('docs/a.md', '# 换了\n', T0 + 5 * DAY);
  assert.equal((await ask('/files')).body.groups[1].files[0].title, '换了');
  for (const body of [{ query: 3 }, { format: 'pdf' }]) assert.equal((await ask('/files', body)).body.error.code, 'invalid');
});

test('打的正好是一个文件的路径：它排第一，别的再新、标题更像也不排到它前面；引号、file:// 由视图先去掉', async () => {
  const { ask, workspace, put: add } = await start();
  await Promise.all(Array.from({ length: 60 }, (_, n) => add(`many/${n}/README.md`, 'x\n', T0 + n * DAY)));
  for (const [day, path] of ['test/README.md', 'README.md', 'docs/README.md', 'old/docs/README.md', '说 明.md', 'b/说 明.md'].entries()) await add(path, 'x\n', T0 + (day - 100) * DAY);
  const first = async (query) => (await ask('/files', { query })).body.files[0].path;
  for (const [query, path] of [['README.md', 'README.md'], [' ./README.md ', 'README.md'], ['readme.md', 'README.md'], ['docs/README.md', 'docs/README.md'], ['说 明.md', '说 明.md'], ['test/README.md', 'test/README.md'], [join(workspace, 'README.md'), 'README.md']]) {
    assert.equal(await first(query), path, query);
  }
  assert.equal(await first('README'), 'many/59/README.md', '不带扩展名不是路径');
});

test('打的正好是一个在的、打得开、这次没搜到的文件：另给 exact；在结果里的、不在的、打不开的、在外面的都没有', async (t) => {
  const { ask, workspace, put: add } = await start();
  const root = await mkdtemp(join(tmpdir(), 'ca-outside-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, '外面.md'), 'x\n');
  await symlink(join(root, '外面.md'), join(workspace, '出去.md'));
  await symlink(join(workspace, 'node_modules/a/说明.md'), join(workspace, '链接.md'));
  for (const path of ['跳.tune.md', 'node_modules/a/说明.md', 'b.txt', '有.tune.md', '有.tune', 'deep/有.tune', 'x.tune/里面.md']) await add(path);
  const answer = async (query, more) => {
    const { body } = await ask('/files', { query, ...more });
    return [body.exact ?? null, body.files.map(({ path }) => path)];
  };
  assert.deepEqual(await answer('跳.tune'), [null, ['跳.tune.md']], '没有这个参数文件，只给文档');
  assert.deepEqual(await answer('有.tune'), ['有.tune', ['有.tune.md']]);
  assert.deepEqual(await answer(' ./有.tune '), ['有.tune', ['有.tune.md']]);
  assert.deepEqual(await answer(join(workspace, 'deep/有.tune')), ['deep/有.tune', []]);
  assert.deepEqual(await answer('node_modules/a/说明.md'), ['node_modules/a/说明.md', []], '不列的目录里的');
  assert.deepEqual(await answer('链接.md'), ['node_modules/a/说明.md', []], '链接给真的那个');
  assert.deepEqual(await answer('有.tune.md'), [null, ['有.tune.md']], '在结果里');
  assert.deepEqual(await answer('有.tune.md', { format: 'board' }), ['有.tune.md', []], '只看白板时没列它');
  for (const query of ['没有.md', 'b.txt', '出去.md', 'x.tune', join(root, '外面.md'), '../外面.md', '.md', '有 tune', '\0.md']) assert.equal((await answer(query))[0], null, query);
});

test('每种先给 50 个，个数是真的；搜索搜得到全部，标题和路径都搜，收起来的在最后；绝对路径按里面的搜', async () => {
  const { ask, workspace, put: add } = await start();
  await Promise.all(Array.from({ length: 70 }, (_, n) => add(`many/${n}.md`, `# 第 ${n} 篇\n`, T0 + n * DAY)));
  await add('old/plan.md', '# 旧的 Café 计划\n', T0 - DAY);
  await add('test/plan.md', '# 样本\n', T0 + 99 * DAY);
  await add('café.board.json', board('画'), T0);
  const { groups } = (await ask('/files')).body;
  assert.deepEqual(groups.map(({ format, total, files, aside }) => [format, total, files.length, aside.total]), [['board', 1, 1, 0], ['markdown', 71, 50, 1]]);
  const search = async (query, format) => (await ask('/files', { query, ...(format && { format }) })).body;
  const paths = async (...args) => (await search(...args)).files.map((one) => one.path);
  assert.deepEqual(await paths('PLAN'), ['old/plan.md', 'test/plan.md']);
  assert.deepEqual(await paths('计划 旧'), ['old/plan.md']);
  assert.deepEqual((await paths('cafe\u0301')).sort(), ['café.board.json', 'old/plan.md'].sort());
  assert.deepEqual(await paths('café', 'board'), ['café.board.json']);
  assert.deepEqual(await paths('篇 many/13.md'), ['many/13.md']);
  assert.deepEqual(await paths(join(workspace, 'old/plan.md')), ['old/plan.md']);
  assert.deepEqual([(await search('many')).files.length, (await search('many')).total], [50, 70]);
  assert.deepEqual(await search('没有的'), { files: [], total: 0 });
});

test('在这里改过的收起文件照列：人改、助手改都算，只打开看过不算', async (t) => {
  const { ask, mock, state, put: add } = await start();
  const buffer = createBuffer({ host: mock.host, state, writeDelayMs: 1, idleMs: 60_000, heartbeatMs: 60_000 });
  t.after(() => buffer.close().catch(() => {}));
  for (const name of ['人改', '助手改', '看过', '没碰']) await add(`test/${name}.md`, `# ${name}\n`);
  for (const name of ['a', 'b', 'c', 'd', 'e']) await add(`${name}.md`);
  for (const [name, actor] of [['人改', 'person'], ['助手改', 'agent'], ['看过', null]]) {
    const { id } = await buffer.open({ session: 's1', path: `test/${name}.md` });
    await buffer.snapshot(id);
    if (actor) await buffer.write(id, [{ op: 'set', path: 'text/body', data: { text: `# ${name}了，"actor":"person"\n` } }], { actor, session: 's1' });
  }
  await buffer.close();
  const [{ files, aside }] = (await ask('/files')).body.groups;
  assert.deepEqual(files.map((one) => one.path).filter((path) => path.startsWith('test/')).sort(), ['test/人改.md', 'test/助手改.md'].sort());
  assert.deepEqual(aside.files.map((one) => one.path).sort(), ['test/没碰.md', 'test/看过.md'].sort());
});

test('时间：没有未提交改动的用最后一次提交的，改了的、暂存了的、没进 git 的用文件时间；子目录、套着的仓库都一样', async () => {
  const { workspace, put: add } = await start();
  const at = (days) => git(workspace, T0 + days * DAY);
  await at(1)('init', '-q');
  for (const path of ['一.md', 'READ.MD', 'sub/二 号.md', 'sub/改了.md', 'sub/暂存.md', 'sub/旧名.md']) await add(path, 'v1\n');
  await at(1)('add', '-A');
  await at(1)('commit', '-qm', '1');
  await add('sub/二 号.md', '第二版\n');
  await at(2)('commit', '-qam', '2');
  const now = T0 + 9 * DAY;
  for (const path of ['一.md', 'READ.MD', 'sub/二 号.md']) await utimes(join(workspace, path), now / 1000, now / 1000); // 像刚克隆下来
  await add('sub/改了.md', '第二版\n', now);
  await add('sub/暂存.md', '第二版\n', now);
  await at(3)('add', 'sub/暂存.md');
  await rename(join(workspace, 'sub/旧名.md'), join(workspace, 'sub/新名.md'));
  await at(3)('add', '-A', 'sub/旧名.md', 'sub/新名.md');
  await add('sub/没进.md', 'v1\n', now + 1000);
  await add('inner/里.md', 'v1\n', now);
  const inner = git(join(workspace, 'inner'), T0 + 4 * DAY);
  await inner('init', '-q');
  await inner('add', '-A');
  await inner('commit', '-qm', '1');
  const sub = { '二 号.md': T0 + 2 * DAY, '改了.md': now, '暂存.md': now, '新名.md': T0, '没进.md': now + 1000 };
  const prefixed = Object.fromEntries(Object.entries(sub).map(([path, time]) => [`sub/${path}`, time]));
  assert.deepEqual(await timesOf(workspace), { '一.md': T0 + DAY, 'READ.MD': T0 + DAY, ...prefixed, 'inner/里.md': T0 + 4 * DAY });
  assert.deepEqual(await timesOf(join(workspace, 'sub')), sub);
});

test('git 问提交时间慢、出错、没有提交：都用文件时间，列表不等它', async () => {
  const { workspace, put: add } = await start();
  await add('a.md', 'x\n', T0 + 5 * DAY);
  const run = git(workspace, T0);
  await run('init', '-q');
  assert.deepEqual(await timesOf(workspace), { 'a.md': T0 + 5 * DAY }); // 一次都没提交过
  await run('add', '-A');
  await run('commit', '-qm', '1');
  assert.deepEqual(await timesOf(workspace), { 'a.md': T0 });
  // 「现在是哪一次提交」当场回答：真去问的话，机器忙时 60 毫秒里问不完，就走不到翻提交记录那一步。
  let head = (await run('rev-parse', 'HEAD')).stdout;
  const replaced = (log) => async (cwd, args, options) => (args[0] === 'log' ? log() : args.join(' ') === 'rev-parse HEAD' ? { out: head } : runGit(cwd, args, options));
  const began = performance.now();
  assert.deepEqual(await timesOf(workspace, { git: replaced(() => new Promise(() => {})), commitTimesMs: 60 }), { 'a.md': T0 + 5 * DAY });
  assert.ok(performance.now() - began < 10_000); // 远没到 `timesOf` 平时肯等的 20 秒
  // 没赶上的在后面跑完：下一次列就有，不再翻一遍；又提交了才重翻。
  let logs = 0;
  let finish;
  const slow = replaced(() => {
    logs += 1;
    return new Promise((resolve) => { finish = () => resolve(runGit(workspace, ['log', '--format=%x01%ct', '--name-only', '-z'])); });
  });
  assert.deepEqual(await timesOf(workspace, { git: slow, commitTimesMs: 60 }), { 'a.md': T0 + 5 * DAY });
  finish();
  for (let n = 0; n < 2; n++) assert.deepEqual(await timesOf(workspace, { git: slow }), { 'a.md': T0 });
  assert.equal(logs, 1);
  await git(workspace, T0 + DAY)('commit', '-q', '--allow-empty', '-m', '2');
  head = (await run('rev-parse', 'HEAD')).stdout;
  await timesOf(workspace, { git: slow, commitTimesMs: 60 });
  assert.equal(logs, 2);
  assert.deepEqual(await timesOf(workspace, { git: replaced(() => Promise.reject(new Error('坏了'))) }), { 'a.md': T0 + 5 * DAY });
  assert.deepEqual(await timesOf(workspace, { git: () => Promise.reject(new Error('没有 git')) }), { 'a.md': T0 + 5 * DAY });
});

test('忽略清单里单独写的文件照列，整个被忽略的目录不进去；依赖目录、点开头的目录照旧不列', async () => {
  const { workspace, ask, put: add } = await start();
  await add('.gitignore', 'build/\n*.draft.md\n/keep/solo.board.json\n');
  for (const path of ['a.md', 'b.draft.md', 'only/c.draft.md', 'only/deep/d.draft.md', 'build/e.md', 'build/x/f.draft.md', 'node_modules/p/g.draft.md', '.cache/h.draft.md']) await add(path);
  await add('keep/solo.board.json', board('独'));
  await git(workspace, T0)('init', '-q');
  assert.deepEqual(Object.keys(await timesOf(workspace)).sort(), ['a.md', 'b.draft.md', 'keep/solo.board.json', 'only/c.draft.md', 'only/deep/d.draft.md']);
});

test('随机造的仓库：列出来的和时间，与一个一个问出来的一样', async (t) => {
  let seed = 5;
  const next = (n) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * n);
  };
  for (let round = 0; round < 4; round++) {
    const { workspace } = await start();
    const dirs = ['', 'docs/', 'docs/a b/', 'out/', 'test/'];
    const names = ['一.md', 'b.md', 'c.draft.md', 'd.board.json', 'e.txt'];
    const pick = () => dirs[next(dirs.length)] + names[next(names.length)];
    await writeFile(join(workspace, '.gitignore'), 'out/\n*.draft.md\n');
    await git(workspace)('init', '-q');
    const committed = new Map();
    for (let commit = 1; commit <= 6; commit++) {
      const at = T0 + commit * DAY;
      for (let n = next(5) + 1; n > 0; n--) {
        const path = pick();
        if (next(5) === 0) await rm(join(workspace, path), { force: true });
        else await put(workspace, path, `${round} ${commit} ${n}\n`, at + 500_000);
      }
      if (commit === 6) break; // 最后一批不提交
      await git(workspace, at)('add', '-A');
      await git(workspace, at)('commit', '-q', '--allow-empty', '-m', String(commit));
    }
    // 笨办法：自己走一遍目录，每个文件各问一次。
    const expected = {};
    const walk = async (dir) => {
      for (const entry of await readdir(join(workspace, dir), { withFileTypes: true })) {
        const path = dir + entry.name;
        if (entry.isDirectory()) {
          if (!['.git', 'out'].includes(entry.name)) await walk(`${path}/`);
        } else if (/\.md$|\.board\.json$/.test(path)) {
          const [{ stdout: status }, { stdout: last }] = await Promise.all([git(workspace)('status', '--porcelain', '--ignored', '--', path), git(workspace)('log', '-1', '--format=%ct', '--', path)]);
          committed.set(path, last.trim());
          expected[path] = status || !last ? null : Number(last) * 1000;
        }
      }
    };
    await walk('');
    const { files } = await listFiles(workspace, { commitTimesMs: 20_000 });
    assert.deepEqual(Object.fromEntries(files.map(({ path, at }) => [path, at]).sort()), Object.fromEntries(files.map(({ path, mtime }) => [path, expected[path] ?? mtime]).sort()), `第 ${round} 个`);
    assert.deepEqual(files.map((one) => one.path).sort(), Object.keys(expected).sort());
  }
});

test('白板的「文件」那一层搜名字（every）：图片也列得出，首页的搜和分段里都没有它；只列不登记', async (t) => {
  t.after(registerFormat(imageFormatOn({}, { made: {} })));
  for (const inGit of [false, true]) {
    const { ask, put: add, workspace, state } = await start();
    if (inGit) await git(workspace)('init', '-q');
    await add('照片/海边.jpg', 'x', T0 + 2 * DAY);
    await add('海边笔记.md', '# 海边笔记\n', T0 + DAY);
    await add('别的.png', 'x', T0);
    const found = async (body) => (await ask('/files', body)).body.files.map((one) => [one.path, one.format, one.title]);
    assert.deepEqual(await found({ query: '海边', every: true }), [['照片/海边.jpg', 'image', '海边.jpg'], ['海边笔记.md', 'markdown', '海边笔记']], `inGit ${inGit}`);
    assert.deepEqual(await found({ query: '海边' }), [['海边笔记.md', 'markdown', '海边笔记']], `inGit ${inGit}`);
    // 两种问法交替着来，各记各的。
    assert.equal((await found({ query: 'png', every: true })).length, 1, `inGit ${inGit}`);
    assert.equal((await found({ query: 'png' })).length, 0, `inGit ${inGit}`);
    const groups = (await ask('/files', { every: true })).body.groups;
    assert.deepEqual(groups.map((one) => one.format), ['markdown'], '首页的分段里不列图片');
    assert.equal((await readdir(join(state, 'files')).catch(() => [])).length, 0, '只列不登记');
  }
});

test('缩略图：位置和大小是整数，颜色只有编号，太多的先丢小的，太长的只取开头', () => {
  const picture = (items) => boardThumb(board('x', items));
  assert.deepEqual(picture([{ type: 'container', id: 'z', x: 0, y: 0, w: 480, h: 200 }, note('a', { x: 20, y: 20 }), { type: 'shape', id: 'b', x: 300, y: 20, w: 100, h: 60, color: 'blue' }, { type: 'arrow', id: 'c', from: 'a', to: 'b' }]),
    { size: [240, 100], shapes: [[0, 0, 0, 0, 240, 100], [6, 0, 35, 35, 175, 25], [2, 1, 10, 10, 50, 50], [1, 5, 150, 10, 50, 30]] });
  assert.deepEqual([picture([]), picture([{ type: 'stroke', id: 'a', x: 1, y: 1 }]), boardThumb('坏的'), boardThumb('null'), boardThumb('{"items":3}')], [{ blank: true }, null, null, null, null]);
  const many = picture([...Array.from({ length: 6000 }, (_, n) => note(`n${n}`, { x: (n % 80) * 10, y: n, w: 5, h: 5 })), note('big', { x: 0, y: 0 })]);
  assert.ok(many.shapes.length <= 160);
  assert.equal(picture([note('a'), note('b', { y: 90_000 })]).size[1], 192);
  const color = (value) => picture([note('a', { color: value })]).shapes[0][1];
  assert.deepEqual(['pink', '#ff0000', '#fff3bf', '#123', 'url(x)', '"><script>', 3, null, '#808080'].map(color), [3, 3, 1 + LIGHT, 0, 0, 0, 0, 0, 0]);
});

test('缩略图：乱写的元素不出错，出来的只有封了顶的整数', () => {
  let seed = 3;
  const next = (n) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * n);
  };
  const odd = [0, -5, 1e308, -1e308, 'x', null, {}, [], '120', 1e-9, 7, 300, true, '__proto__', 'constructor', '长'.repeat(5000)];
  const any = () => odd[next(odd.length)];
  const types = ['container', 'shape', 'note', 'text', 'table', 'image', 'arrow', 'stroke', 'constructor', any()];
  for (let round = 0; round < 1500; round++) {
    const items = Array.from({ length: 1 + next(6) }, (_, n) => (next(9) === 0 ? any() : { type: types[next(types.length)], id: next(5) ? `n${n}` : any(), x: next(3) ? next(900) : any(), y: next(3) ? next(900) : any(), w: any(), h: any(), color: any(), size: any(), text: any(), cols: next(2) ? { a: any(), b: { w: any() } } : any(), rows: any(), from: `n${next(6)}`, to: `n${next(6)}` }));
    const found = boardThumb(JSON.stringify({ items }));
    if (!found) continue;
    assert.ok(found.size[0] === 240 && found.size[1] >= 1 && found.size[1] <= 192);
    for (const shape of found.shapes) assert.ok(shape.length === 6 && shape.every((one) => Number.isSafeInteger(one)) && shape[0] <= 6 && shape[1] <= 16 && shape.every((one) => Math.abs(one) <= 1920), JSON.stringify([shape, items]));
  }
});

test('缩略图的颜色和白板用的是同一套', async () => {
  const theme = await readFile(new URL('../vendor/open-artifacts/packages/whiteboard-core/src/theme.ts', import.meta.url), 'utf8');
  const table = (name) => Object.fromEntries([...new RegExp(`export const ${name}[^{]*\\{([^}]*)\\}`).exec(theme)[1].matchAll(/(\w+): '(#\w+)'/g)].map(([, key, hex]) => [key, hex]));
  assert.deepEqual(table('BLOCK_COLORS'), { ...COLORS });
  assert.deepEqual(NOTES, Object.values(COLORS));
  assert.equal(DRAWN_LIGHT, LIGHT);
  const fills = table('SHAPE_FILL_COLORS');
  assert.deepEqual(FILLS, [/WHITE_SHAPE_FILL = '(#\w+)'/.exec(theme)[1], ...Object.keys(COLORS).slice(1).map((name) => fills[name])]);
});

test('/thumbs 逐个算，坏的、太大的、指到外面的、不该给的回答 null，不影响别的', async () => {
  const { ask, workspace, state, put: add } = await start();
  await add('好.board.json', board('好', [note('a')]));
  await add('空.board.json', board('空'));
  await add('坏.board.json', '{');
  await add('太大.board.json', board('大', [note('a', { text: 'x'.repeat(5 * 1024 * 1024) })]));
  await add('a.md');
  await writeFile(join(state, '外面.board.json'), board('外', [note('a')]));
  await symlink(join(state, '外面.board.json'), join(workspace, '链.board.json'));
  await symlink(state, join(workspace, '目录链'));
  const ok = { size: [240, 192], shapes: [[2, 1, 0, 0, 240, 240]] };
  const { body } = await ask('/thumbs', { paths: ['好.board.json', '坏.board.json', '太大.board.json', '空.board.json', 'a.md', '没有.board.json', '链.board.json', '目录链/外面.board.json', join(workspace, '好.board.json'), '../好.board.json', 3, '好.board.json'] });
  assert.deepEqual(body.thumbs, [ok, null, null, { blank: true }, null, null, null, null, null, null, null, ok]);
  // 太大的照样列着，标题也有。
  assert.ok((await ask('/files')).body.groups[0].files.some((one) => one.title === '大'));
  for (const paths of [undefined, 'x', Array(25).fill('a')]) assert.equal((await ask('/thumbs', { paths })).body.error.code, 'invalid');
});

test('/new：先问会存成什么，再建；多打的扩展名去掉；新文档第一行是标题', async () => {
  const { ask, read, workspace, put: add } = await start();
  await mkdir(join(workspace, 'docs'));
  const plan = async (name, format = 'board') => (await ask('/new', { name, format, dry: true })).body;
  assert.deepEqual(await plan('登录流程.json'), { format: 'board', forced: true, path: '登录流程.board.json', exists: false });
  assert.deepEqual(await plan('docs/会议.md'), { format: 'markdown', forced: true, path: 'docs/会议.md', exists: false });
  assert.deepEqual(await plan(''), { format: 'board', forced: false, path: null, exists: false });
  assert.deepEqual(await readdir(workspace), ['docs']);

  assert.deepEqual((await ask('/new', { name: '登录流程.json', format: 'board' })).body, { format: 'board', path: '登录流程.board.json', exists: false });
  assert.equal(await read('登录流程.board.json'), boardText(new Map([['board/meta', { v: 1, title: '登录流程', order: [] }]])));
  assert.deepEqual((await ask('/new', { name: 'docs/会议.md', format: 'board' })).body, { format: 'markdown', path: 'docs/会议.md', exists: false });
  assert.equal(await read('docs/会议.md'), '# 会议\n');

  // 同名：不分大小写、多打的扩展名、拆开写的重音都算；回答已有的那个，不动它。
  await add('Fetch.json.board.json', board('F'));
  await add('cafe\u0301.md', '原文');
  for (const [name, format, path] of [['fetch', 'board', 'Fetch.json.board.json'], ['FETCH.board.json', 'board', 'Fetch.json.board.json'], ['caf\u00e9', 'markdown', 'cafe\u0301.md']]) {
    for (const dry of [true, false]) {
      const { status, body } = await ask('/new', { name, format, dry });
      assert.deepEqual([status, body.exists, body.path.normalize('NFC')], [200, true, path.normalize('NFC')], name);
    }
  }
  assert.deepEqual([await read('Fetch.json.board.json'), await read('cafe\u0301.md')], [board('F'), '原文']);
  assert.equal((await plan('Fetch', 'markdown')).exists, false); // 别的格式不算同名
  await mkdir(join(workspace, '夹.md'));
  assert.equal((await plan('夹', 'markdown')).reason, '已经有叫 夹.md 的文件夹');
  // 两个一起建同一个：只建一次。
  const both = await Promise.all([1, 2].map(() => ask('/new', { name: '抢', format: 'markdown' })));
  assert.deepEqual(both.map(({ status, body }) => [status, body.path, body.exists]).sort((a, b) => a[2] - b[2]), [[200, '抢.md', false], [200, '抢.md', true]]);
  for (const body of [{ format: 'board' }, { name: 'x' }, { name: 'x', format: 'pdf' }]) assert.equal((await ask('/new', body)).body.error.code, 'invalid');
});

test('/new：没有的文件夹说没有，不替人建；指到工作目录外面的不收，经链接出去的也不收', async () => {
  const { ask, workspace, state, put: add } = await start();
  await add('docs/a.md');
  await symlink(state, join(workspace, '出去'));
  await symlink(join(workspace, 'docs'), join(workspace, '里面'));
  const before = await readdir(state);
  for (const [name, reason] of [['设计/首页', '没有 设计 这个文件夹'], ['docs/a.md/x', '没有 docs/a.md 这个文件夹'], ['出去/x', '只能建在这个工作目录里'], ['../x', '只能建在这个工作目录里'], [join(state, 'x'), '只能建在这个工作目录里'], ['a:b', /名字不能/], ['.x', /名字不能/]]) {
    const dry = (await ask('/new', { name, format: 'board', dry: true })).body;
    const real = await ask('/new', { name, format: 'board' });
    assert.match(dry.reason, new RegExp(reason), name);
    assert.deepEqual([dry.path, real.status, real.body.error.code, real.body.error.message], [null, 400, 'invalid', dry.reason]);
  }
  assert.deepEqual(await readdir(state), before);
  assert.deepEqual((await readdir(workspace)).sort(), ['docs', '出去', '里面'].sort());
  assert.equal((await ask('/new', { name: '里面/b', format: 'markdown' })).body.path, 'docs/b.md'); // 链到里面的，建在真正的地方
});

test('/adopt：两种标记的白板都能另存，原文件不动，存出来的打得开；已经有同名的是打开它', async (t) => {
  const { ask, read, mock, state, workspace, put: add } = await start();
  const buffer = createBuffer({ host: mock.host, state, writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000 });
  t.after(() => buffer.close().catch(() => {}));
  const files = filesHandler(buffer, createComments({ host: mock.host, state, buffer }), state);
  for (const [name, format, title] of [['新的', 'open-artifacts-whiteboard', '标题'], ['旧的', 'open-artifact-whiteboard', undefined]]) {
    const text = JSON.stringify({ format, version: 1, title, url: 'https://a.b/c', items: [note('a'), note('b', { x: 200 })] });
    await add(`存/${name}.json`, `\ufeff${text}`);
    const given = name === '新的' ? join(workspace, `存/${name}.json`) : `存/${name}.json`;
    const path = `存/${name}.board.json`;
    assert.deepEqual((await ask('/adopt', { path: given, dry: true })).body, { state: 'ready', format: 'board', title: title ?? name, path, exists: false });
    assert.equal(await read(path), null);
    assert.deepEqual((await ask('/adopt', { path: given })).body, { path, exists: false });
    const saved = JSON.parse(await read(path));
    assert.deepEqual([saved.format, saved.title, saved.url, saved.items.map((one) => one.id)], ['open-artifacts-whiteboard', title ?? name, 'https://a.b/c', ['a', 'b']]);
    assert.equal(await read(`存/${name}.json`), `\ufeff${text}`);
    const opened = await request(files, 'POST', '/open', { session: 's1', path });
    assert.equal(opened.status, 200);
    const snapshot = await (await request(files, 'GET', `/files/${(await opened.json()).id}/snapshot`)).json();
    assert.equal(snapshot.documents.filter((doc) => doc.path.startsWith('elements/')).length, 2);
    const kept = await read(path);
    assert.deepEqual([(await ask('/adopt', { path: given, dry: true })).body.exists, (await ask('/adopt', { path: given })).body, await read(path)], [true, { path, exists: true }, kept]);
  }
});

/**
 * 跑 `run` 的时候磁盘出毛病：`half`：文件写进一半就报 ENOSPC；`refused`：硬链接报这个错误码；`meanwhile()` 在临时文件写好、放上去之前跑；
 * `stuck`：临时文件删不掉；`same`：临时文件的名字每次都一样（12 个 a）。
 */
async function faulty(t, { half = false, refused, meanwhile = () => {}, stuck = false, same = false }, run) {
  const real = { ...fsPromises };
  const fail = (code) => Object.assign(new Error('模拟磁盘出毛病'), { code });
  t.mock.method(fsPromises, 'writeFile', async (path, text, options) => {
    if (!half) return real.writeFile(path, text, options);
    await real.writeFile(path, Buffer.from(text).subarray(0, Buffer.byteLength(text) >> 1), options);
    throw fail('ENOSPC');
  });
  t.mock.method(fsPromises, 'link', async (from, to) => {
    await meanwhile();
    if (refused) throw fail(refused);
    return real.link(from, to);
  });
  t.mock.method(fsPromises, 'rm', (path, options) => (stuck && String(path).endsWith('.tmp') ? Promise.reject(fail('EACCES')) : real.rm(path, options)));
  if (same) t.mock.method(crypto, 'randomBytes', (size) => Buffer.alloc(size, 0xaa));
  syncBuiltinESMExports();
  try {
    return await run();
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
}

// 新建和另存各走一遍：`path` 是会存成的那个，`whole` 核对整份的内容。
const both = async (run) => {
  for (const [route, body, path, whole] of [
    ['/new', { name: '会议', format: 'markdown' }, '会议.md', (text) => assert.equal(text, '# 会议\n')],
    ['/adopt', { path: '画.json' }, '画.board.json', (text) => assert.equal(JSON.parse(text).items.length, 1)],
  ]) {
    const env = await start();
    await env.put('画.json', board('画', [note('a')]));
    const ask = async () => {
      const { status, body: answer } = await env.ask(route, body);
      return { status, path: answer.path, exists: answer.exists, error: answer.error?.message };
    };
    const others = async () => (await readdir(env.workspace)).filter((name) => name !== '画.json');
    await run({ ...env, ask, path, whole, others });
  }
};
const built = (path) => ({ status: 200, path, exists: false, error: undefined });
const failed = (error) => ({ status: 503, path: undefined, exists: undefined, error });

test('新建、另存写到一半失败，不留半份文件；再试一次是新建的、内容完整', (t) => both(async ({ ask, read, path, whole, others }) => {
  assert.deepEqual(await faulty(t, { half: true }, ask), failed('没有建成（ENOSPC）'));
  assert.deepEqual(await others(), []);
  assert.deepEqual(await ask(), built(path));
  whole(await read(path));
  assert.deepEqual(await others(), [path]);
}));

test('写到一半失败、那半份又删不掉：它不在要建的名字上，再试一次照样是新建的', (t) => both(async ({ ask, read, path, whole, others }) => {
  assert.deepEqual(await faulty(t, { half: true, stuck: true }, ask), failed('没有建成（ENOSPC）'));
  const left = await others();
  assert.deepEqual(left.map((name) => isTempOf(name, path)), [true]);
  assert.deepEqual(await ask(), built(path));
  whole(await read(path));
}));

test('放上去之前别处建出了同名文件，不覆盖，回答已经有了；本来就有的也不动', (t) => both(async ({ ask, read, path, others, put: add }) => {
  let raced = 0;
  const meanwhile = () => (raced++, add(path, '别人的'));
  for (const round of ['刚建出来', '本来就有']) {
    assert.deepEqual(await faulty(t, { meanwhile }, ask), { status: 200, path, exists: true, error: undefined }, round);
    assert.deepEqual([await read(path), await others(), raced], ['别人的', [path], 1], round);
  }
}));

test('临时文件清不掉，照样算建成', (t) => both(async ({ ask, read, path, whole, others }) => {
  assert.deepEqual(await faulty(t, { stuck: true }, ask), built(path));
  whole(await read(path));
  assert.equal((await others()).filter((name) => isTempOf(name, path)).length, 1); // 名字认得出，打开这个文件时会清
}));

test('临时文件碰巧和别的重名：不说成已经有了，也不动那一份；再试一次是新建的', (t) => both(async ({ ask, read, path, whole, others, put: add }) => {
  const temp = `${path}.${'a'.repeat(12)}.tmp`;
  await add(temp, '别人的');
  assert.deepEqual(await faulty(t, { same: true }, ask), failed('没有建成：临时文件重名了，再试一次'));
  assert.deepEqual([await others(), await read(temp)], [[temp], '别人的']);
  assert.deepEqual(await ask(), built(path));
  whole(await read(path));
}));

test('放不上去：不建，说清原因，什么都不留；本来就有的照样打开', (t) => both(async ({ ask, read, path, others, put: add }) => {
  const unsupported = '没有建成：这个文件夹所在的磁盘不支持硬链接，请建在别处';
  for (const [refused, error] of [['ENOTSUP', unsupported], ['EPERM', unsupported], ['EIO', '没有建成（EIO）']]) {
    assert.deepEqual(await faulty(t, { refused }, ask), failed(error));
    assert.deepEqual(await others(), []);
  }
  await add(path, '别人的');
  assert.deepEqual(await faulty(t, { refused: 'ENOTSUP' }, ask), { status: 200, path, exists: true, error: undefined });
  assert.equal(await read(path), '别人的');
}));

test('/adopt：名字太长、存出来以后写不回去的，先说清楚，不等真存了才失败；多长算太长由磁盘说了算', async () => {
  const { ask, workspace, put: add, read } = await start();
  const makes = async (name) => {
    const made = await writeFile(join(workspace, name), '').then(() => true, () => false);
    await rm(join(workspace, name), { force: true }).catch(() => {});
    return made;
  };
  const seen = { true: 0, false: 0 };
  for (const [letter, counts] of [['a', [200, 227, 228, 240]], ['界', [60, 77, 227, 228]], ['😀', [50, 113, 114]], ['e\u0301', [70, 113, 114]]]) {
    for (const count of counts) {
      const stem = letter.repeat(count);
      if (!(await makes(`${stem}.json`))) continue; // 这块磁盘上本来就不会有这样的文件
      await add(`${stem}.json`, board('长'));
      const path = `${stem}.board.json`;
      const fits = await makes(`${path}.${'a'.repeat(12)}.tmp`); // 写回时要建的那个名字
      seen[fits] += 1;
      const which = `${letter} × ${count}`;
      const { body } = await ask('/adopt', { path: `${stem}.json`, dry: true });
      const saved = await ask('/adopt', { path: `${stem}.json` });
      if (fits) assert.deepEqual([body.state, saved.body, JSON.parse(await read(path)).items], ['ready', { path, exists: false }, []], which);
      else assert.deepEqual([body, saved.status, saved.body.error.message, await read(path)], [{ state: 'refused', reason: '文件名太长了，改短一点再另存' }, 422, '文件名太长了，改短一点再另存', null], which);
    }
  }
  assert.ok(seen.true >= 2 && seen.false >= 1, JSON.stringify(seen));
});

test('/adopt：不是白板的、读不完整的、太大的、在外面的说清楚；没有这个文件是 missing', async () => {
  const { ask, workspace, state, put: add, read } = await start();
  await writeFile(join(state, '外.json'), board('外'));
  await symlink(join(state, '外.json'), join(workspace, '链.json'));
  const cases = {
    'package.json': ['{"name":"x"}', 'package.json 不是白板，打不开'],
    '数组.json': ['[]', '数组.json 不是白板，打不开'],
    '空值.json': ['null', '空值.json 不是白板，打不开'],
    '坏.json': ['{', '坏.json 不是合法的 JSON，打不开'],
    '编码.json': [Buffer.from([0xff, 0xfe, 0x7b, 0]), '编码.json 读不出来'],
    '以后的.json': [JSON.stringify({ format: 'open-artifacts-whiteboard', version: 9, items: [] }), /以后的\.json 是白板，但读不完整，没有另存：只认 version 1/],
    '少了的.json': [board('x', [note('a'), { type: '不认识', id: 'q' }]), /没有另存：.*q$/],
    '太大.json': [`${board('x')}${' '.repeat(9 * 1024 * 1024)}`, '太大.json 太大了，打不开'],
  };
  for (const [path, [text, reason]] of Object.entries(cases)) {
    await add(path, text);
    const { body } = await ask('/adopt', { path, dry: true });
    assert.equal(body.state, 'refused', path);
    if (typeof reason === 'string') assert.equal(body.reason, reason);
    else assert.match(body.reason, reason);
    const real = await ask('/adopt', { path });
    assert.deepEqual([real.status, real.body.error.message, await read(path.replace('.json', '.board.json'))], [422, body.reason, null]);
  }
  for (const path of ['链.json', join(state, '外.json'), relative(workspace, join(state, '外.json'))]) assert.equal((await ask('/adopt', { path, dry: true })).body.reason, '外.json 不在这个工作目录里', path);
  await add('a.md');
  await add('b.board.json', board('b'));
  await mkdir(join(workspace, '夹.json'));
  for (const path of ['没有.json', 'a.md', 'b.board.json', '夹.json']) assert.deepEqual((await ask('/adopt', { path, dry: true })).body, { state: 'missing' }, path);
  assert.equal((await ask('/adopt', { path: '没有.json' })).status, 404);
  assert.equal((await ask('/adopt', { path: ' ' })).body.error.code, 'invalid');
});
