// 找回没提交就归档的文件（docs/module-api.md 第 19 节）：哪些列、放回来、换个名字放、起算和清理。真的 git 工作树、真的插件入口。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';
import { chmod, cp, mkdir, readFile, readdir, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { devNull } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { boardsHandler } from '../plugin/lib/boards.mjs';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { fileIdOf } from '../plugin/lib/files.mjs';
import { imageFormatOn } from '../plugin/lib/formats/image.mjs';
import { registerFormat } from '../plugin/lib/formats/index.mjs';
import { runGit } from '../plugin/lib/find-files.mjs';
import { seatOf, takenAway } from '../plugin/lib/gone.mjs';
import { createLost } from '../plugin/lib/lost.mjs';
import { sharedMade } from '../plugin/lib/matter.mjs';
import { proposalsFor } from '../plugin/lib/proposals.mjs';
import { inLine } from '../plugin/lib/turns.mjs';
import { treeOf } from './support/carry-world.mjs';
import { failLink } from './support/faults.mjs';
import { picture } from './support/image-fake.mjs';
import { withMusic } from './support/music-listed.mjs';
import { withThreeD } from './support/three-d-listed.mjs';
import { builder } from './fixtures/three-d/make.mjs';
import { SAMPLE, mockCoda, readLines, request, tempDir, workspaceOf } from './support/mock-coda.mjs';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 10);
const run = promisify(execFile);
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_SYSTEM: devNull, ...Object.fromEntries(['AUTHOR', 'COMMITTER'].flatMap((role) => [[`GIT_${role}_NAME`, 'test'], [`GIT_${role}_EMAIL`, 'test@example.com']])) };
const git = async (cwd, ...args) => (await run('git', args, { cwd, env: ENV })).stdout.trim();
/** 按 inode 问还在不在只有 macOS 行；别处从不倒计时。 */
const BY_INODE = await stat('/.vol').then(() => true, () => false);
const counts = { skip: !BY_INODE && '这个系统不能按 inode 问，从不倒计时' };
/** 卡在管道上的读靠整条用例的期限发现，不另外计时：列表先要跑 git，机器忙时要多久说不准。到点开一下管道放它走，不然进程退不出。 */
const letGo = (t, pipe) => t.signal.addEventListener('abort', () => closeSync(openSync(pipe, 'r+')));

/** 临时目录那块盘把这两个名字当成同一个吗。 */
const alike = async (a, b) => {
  const dir = await tempDir('lost-disk-');
  await writeFile(join(dir, a), '');
  return stat(join(dir, b)).then(() => true, () => false);
};
const FOLDS = await alike('case.md', 'Case.md');
const sigma = { skip: !(await alike('ος.md', 'ΟΣ.md')) && '这块盘分大小写，两个名字本来就能并存', timeout: 60_000 };

const TEXTS = {
  'docs/计划.md': '# 发布计划\n\n先备份。\n',
  'site/首页.html': '<!doctype html>\n<html><head><title>首页</title></head><body>\n<p>先备份</p>\n</body></html>\n',
  '图/流程.board.json': await readFile(SAMPLE, 'utf8'),
};

/** 一个仓库，主目录里是会话 now；`tree(名字)` 开一个工作树，会话同名。`clock.now` 是现在。 */
async function world(t, { steps } = {}) {
  const [root, state] = [await tempDir('lost-git-'), await tempDir('lost-state-')];
  const main = join(root, 'main');
  await mkdir(main);
  await git(main, 'init', '-q', '-b', 'main');
  await writeFile(join(main, 'README.md'), '# 仓库\n');
  await git(main, 'add', '-A');
  await git(main, 'commit', '-qm', '开头');
  const threads = { now: workspaceOf(main) };
  const env = { root, state, main, threads, clock: { now: T0 }, steps, git: runGit };
  env.boot = async () => {
    await env.buffer?.close();
    env.mock = mockCoda({ state, threads });
    const { host } = env.mock;
    env.buffer = createBuffer({ host, state, writeDelayMs: 5, watchDelayMs: 5, idleMs: 60_000 });
    env.comments = createComments({ host, state, buffer: env.buffer });
    env.proposals = proposalsFor(env.buffer, state);
    env.lost = createLost({ host, state, buffer: env.buffer, now: () => env.clock.now, git: (...args) => env.git(...args), step: (name) => env.steps?.(name) });
    env.boards = boardsHandler(host, SAMPLE, state, { lost: env.lost });
  };
  await env.boot();
  t.after(async () => {
    await env.lost.settled();
    await env.buffer.close().catch(() => {});
  });
  env.tree = async (name) => {
    await git(main, 'worktree', 'add', '-q', '-b', name, join(root, name), 'main');
    threads[name] = workspaceOf(join(root, name));
    return join(root, name);
  };
  /** 会话 `session` 在 `path` 写一份，留一条批注、改一句。 */
  env.work = async (session, path = 'docs/计划.md', text = TEXTS[path] ?? '# 一份\n') => {
    const file = join(threads[session].path, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text);
    const { id } = await env.buffer.open({ session, path, only: undefined });
    await env.comments.create(id, { anchor: '', label: '一处', location: { note: 1 }, text: `${session} 说的`, session });
    const { documents } = await env.buffer.snapshot(id);
    const doc = documents.find((one) => one.path === 'elements/e3') ?? documents.find((one) => one.path === 'text/body');
    const next = path.endsWith('.html') ? doc.data.text.replace('先备份', `${session} 改的`) : `${doc.data.text}${session} 改的\n`;
    await env.buffer.write(id, [{ op: 'set', path: doc.path, data: { ...doc.data, text: next } }], { actor: 'agent', session });
    await env.buffer.flush(id);
    return { id, last: await readFile(file, 'utf8') };
  };
  /** 会话 `session` 里有 `path` 这一份，只在 Artifacts 里打开看过。回答编号。 */
  env.look = async (session, path, text = TEXTS[path]) => {
    const file = join(threads[session].path, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text);
    return (await env.buffer.open({ session, path, only: undefined })).id;
  };
  /** 会话归档，工作树收走。 */
  env.leave = async (...names) => {
    await env.boot();
    for (const name of names) await git(main, 'worktree', 'remove', '--force', join(root, name));
  };
  env.ask = async (route, body = {}, session = 'now') => {
    const response = await request(env.boards, 'POST', route, { session, ...body });
    const answer = await response.json();
    if (!response.ok) throw Object.assign(new Error(answer.error.message), answer.error);
    return answer;
  };
  env.list = async (session) => {
    const { files } = await env.ask('/lost', {}, session);
    await env.lost.settled();
    return files;
  };
  env.meta = async (id) => JSON.parse(await readFile(join(state, 'files', id, 'meta.json'), 'utf8'));
  env.kept = (id) => stat(join(state, 'files', id)).then(() => true, () => false);
  env.said = async (path, session = 'now') => {
    const { id } = await env.buffer.open({ session, path });
    return (await env.comments.list(id)).threads.map((one) => one.messages[0].text);
  };
  return env;
}
/** 归档了一份、列过一次。 */
async function away(t, options) {
  const env = await world(t, options);
  await env.tree('a');
  const one = await env.work('a');
  await env.leave('a');
  return Object.assign(env, one);
}

for (const path of Object.keys(TEXTS)) {
  test(`${path}：没提交就归档，列得出来；放回来和没了的那份一个字节不差，批注、版本都在，接着能批能改`, async (t) => {
    const env = await world(t);
    await env.tree('a');
    const { id, last } = await env.work('a', path);
    await env.leave('a');
    const rows = await env.list();
    assert.deepEqual(rows.map(({ id: one, path: at, left, taken }) => ({ one, at, left, taken })), [{ one: id, at: path, left: BY_INODE ? 30 : null, taken: undefined }]);
    assert.equal(rows[0].title, { md: '发布计划', html: '首页', json: 'Coda Artifacts 示例白板' }[path.split('.').at(-1)]);
    const before = await treeOf(join(env.state, 'files', id));

    assert.deepEqual(await env.ask('/back', { id }), { path });
    assert.equal(await readFile(join(env.main, path), 'utf8'), last);
    assert.deepEqual(await treeOf(join(env.state, 'files', id)), before, '原来那本不动');
    assert.deepEqual(await env.said(path), ['a 说的']);
    const made = await env.buffer.open({ session: 'now', path });
    const own = (await readLines(join(env.state, 'files', made.id, 'ops.jsonl'))).filter((line) => line.actor === 'agent');
    assert.equal(own.length, 1);
    await env.comments.create(made.id, { anchor: '', label: '一处', location: { note: 2 }, text: '接着批', session: 'now' });
    const { version } = await env.buffer.restore(made.id, { version: 1, actor: 'person', session: 'now' });
    assert.ok(version > 0);
    assert.deepEqual(await env.list(), [], '放回来了就不再列');
  });
}

test('哪些列：没提交的，只打开看过的也列；提交过的（合并没合并都算）、别的项目的、目录还在的，都不列', async (t) => {
  const env = await world(t);
  for (const name of ['done', 'half', 'seen', 'other', 'live', 'gone']) await env.tree(name);
  for (const name of ['done', 'half', 'live', 'gone']) await env.work(name, `docs/${name}.md`);
  await writeFile(join(env.root, 'seen', '看过.md'), '# 看过\n\n助手写好的。\n');
  await env.buffer.open({ session: 'seen', path: '看过.md', only: undefined });
  env.threads.other = { ...env.threads.other, project: { id: 'project-2' } };
  await env.work('other', 'docs/other.md');
  for (const name of ['done', 'half']) {
    await git(join(env.root, name), 'add', '-A');
    await git(join(env.root, name), 'commit', '-qm', name);
  }
  await git(env.main, 'merge', '-q', '--no-ff', '-m', '合并', 'done');
  await git(env.main, 'rm', '-q', 'docs/done.md');
  await git(env.main, 'commit', '-qm', '后来删了');
  await env.leave('done', 'half', 'seen', 'other', 'gone');
  assert.deepEqual((await env.list()).map((one) => one.path).sort(), ['docs/gone.md', '看过.md']);
  await git(env.main, 'branch', '-qD', 'half');
  assert.deepEqual((await env.list()).map((one) => one.path).sort(), ['docs/gone.md', 'docs/half.md', '看过.md'], '分支删了，那次提交就找不回来了');
});

for (const [path, second] of [['docs/计划.md', 'docs/计划 2.md'], ['图/流程.board.json', '图/流程 2.board.json'], ['site/首页.html', 'site/首页 2.html']]) {
  test(`${path}：只打开看过就归档的，也列；放回来字一样，之后改了也不再列；换个名字也能放`, async (t) => {
    for (const rename of [false, true]) {
      const env = await world(t);
      await env.tree('a');
      const id = await env.look('a', path);
      await env.leave('a');
      if (rename) {
        await mkdir(dirname(join(env.main, path)), { recursive: true });
        await writeFile(join(env.main, path), path.endsWith('.json') ? TEXTS[path].replace('示例白板', '助手又建的') : '# 助手又建的\n');
        await env.buffer.open({ session: 'now', path, only: undefined }); // 打开过也不会接上：没有批注和改动可接
      }
      assert.deepEqual((await env.list()).map((one) => [one.id, one.left, one.taken]), [[id, BY_INODE ? 30 : null, rename || undefined]]);
      const put = rename ? second : path;
      assert.deepEqual(await env.ask('/back', { id, rename }), { path: put });
      assert.equal(await readFile(join(env.main, put), 'utf8'), TEXTS[path]);
      assert.deepEqual(await env.list(), []);
      const made = await env.buffer.open({ session: 'now', path: put, only: undefined });
      const doc = (await env.buffer.snapshot(made.id)).documents.find((one) => typeof one.data.text === 'string');
      await env.buffer.write(made.id, [{ op: 'set', path: doc.path, data: { ...doc.data, text: `${doc.data.text} ` } }], { actor: 'person', session: 'now' });
      await env.buffer.flush(made.id);
      assert.deepEqual(await env.list(), [], '认得出放回来过');
    }
  });
}

test('参数文件不列在找回里（首页也不列）：记录原样留着，别的文件照常列、照常放回；拿着编号来的照样放回，取值、批注、版本都在', async (t) => {
  const env = await world(t);
  await env.tree('a');
  const id = await env.look('a', '参数/跳跃.tune', '{\n  "速度": 1e3,\n  "10": true,\n  "名字": "主角"\n}\n');
  await env.comments.create(id, { anchor: '', label: '速度', location: { keys: ['速度'] }, text: 'a 说的', session: 'a' });
  await env.buffer.write(id, [{ op: 'set', path: 'keys/重力', data: { value: 9.8 } }], { actor: 'agent', session: 'a' });
  await env.buffer.flush(id);
  const doc = await env.look('a', '打算.md', '# 打算\n\n先做图片\n');
  await env.look('now', '开着.tune', '{ "速度": 1 }\n');
  await env.leave('a');
  assert.deepEqual((await env.list()).map((one) => one.id), [doc]);
  assert.deepEqual(await env.ask('/back', { id: doc }), { path: '打算.md' });
  assert.deepEqual(await env.list(), []);
  // 升级前就开着的页面手里有编号。那里已经有同名的照样先问，换个名字放扩展名留着。
  await mkdir(join(env.main, '参数'));
  await writeFile(join(env.main, '参数/跳跃.tune'), '{ "速度": 1 }\n');
  assert.deepEqual(await env.ask('/back', { id }), { taken: true });
  assert.deepEqual(await env.ask('/back', { id, rename: true }), { path: '参数/跳跃 2.tune' });
  assert.equal(await readFile(join(env.main, '参数/跳跃 2.tune'), 'utf8'), '{\n  "10": true,\n  "名字": "主角",\n  "速度": 1000,\n  "重力": 9.8\n}\n');
  assert.deepEqual(await env.said('参数/跳跃 2.tune'), ['a 说的']);
  const back = await env.buffer.open({ session: 'now', path: '参数/跳跃 2.tune', only: undefined });
  assert.equal((await readLines(join(env.state, 'files', back.id, 'ops.jsonl'))).filter((line) => line.actor === 'agent').length, 1);
});

test('图片不列在找回里（首页列它）：记录里有一份图片，别的照列、照常放回，不报错', async (t) => {
  const env = await world(t);
  t.after(registerFormat(imageFormatOn({}, { made: sharedMade(env.state) })));
  await env.tree('a');
  const image = await env.look('a', '照片/海边.png', picture(8, 8));
  const doc = await env.look('a', '打算.md', '# 打算\n\n先做图片\n');
  await env.leave('a');
  assert.deepEqual((await env.list()).map((one) => one.id), [doc]);
  assert.equal(await env.kept(image), true, '记录原样留着');
  assert.deepEqual(await env.ask('/back', { id: doc }), { path: '打算.md' });
});

test('三维和图片一样不列在找回里：记录原样留着，别的照列', async (t) => {
  const env = await world(t);
  t.after(withThreeD());
  t.after(withMusic());
  await env.tree('a');
  const b = builder();
  b.roots(b.node({ name: '椅子', mesh: b.mesh([b.shape([1, 1, 1], 4)]) }));
  b.finish();
  const model = await env.look('a', '模型/椅子.glb', b.bytes());
  const doc = await env.look('a', '打算.md', '# 打算\n\n先做模型\n');
  await env.leave('a');
  assert.deepEqual((await env.list()).map((one) => one.id), [doc]);
  assert.equal(await env.kept(model), true, '记录原样留着');
});

test('参数文件不列，日子照算、到期照清；这一版之前就起算了的接着算', counts, async (t) => {
  const env = await world(t);
  await env.tree('a');
  const fresh = await env.look('a', '新的.tune', '{ "速度": 1 }\n');
  const counting = await env.look('a', '算着的.tune', '{ "速度": 2 }\n');
  await env.leave('a');
  const since = (days) => new Date(T0 + days * DAY).toISOString();
  await writeFile(join(env.state, 'files', counting, 'meta.json'), JSON.stringify({ ...(await env.meta(counting)), goneSince: since(-29) }));
  assert.deepEqual(await env.list(), []);
  assert.deepEqual([(await env.meta(fresh)).goneSince, (await env.meta(counting)).goneSince], [since(0), since(-29)]);
  env.clock.now = T0 + DAY;
  assert.deepEqual(await env.list(), []);
  assert.deepEqual([await env.kept(fresh), await env.kept(counting)], [true, false]);
  env.clock.now = T0 + 30 * DAY;
  await env.list();
  assert.equal(await env.kept(fresh), false);
});

test('没有内容的不列：一个元素都没有的白板、一个字都没有的、新建出来没动过的；日子照算，到期照清。留过批注的空文件照列', counts, async (t) => {
  const env = await world(t);
  await env.tree('a');
  const { markdownFormat } = await import('../plugin/lib/formats/markdown.mjs');
  const { boardFormat } = await import('../plugin/lib/formats/board.mjs');
  const empty = { '空.md': '', '空行.md': '\n  \n', 'a_b.md': markdownFormat.home.blank('a_b'), '空.html': '\n', '空.board.json': boardFormat.home.blank('起了名字') };
  const ids = [];
  for (const [path, text] of Object.entries(empty)) ids.push(await env.look('a', path, text));
  await env.look('a', '写了标题.md', '# 第三季度的打算\n');
  await env.look('a', '批过.md', '');
  const said = await env.buffer.open({ session: 'a', path: '批过.md', only: undefined });
  await env.comments.create(said.id, { anchor: '', label: '整份', location: { note: 1 }, text: '这里写什么', session: 'a' });
  await env.leave('a');
  assert.deepEqual((await env.list()).map((one) => one.path).sort(), ['写了标题.md', '批过.md']);
  for (const id of ids) assert.equal((await env.meta(id)).goneSince, new Date(T0).toISOString());
  env.clock.now = T0 + 30 * DAY;
  await env.list();
  for (const id of ids) assert.equal(await env.kept(id), false);
});

test('项目是仓库里的子目录、工作树从根开：路径按根数，提交过的照样认得出', async (t) => {
  const env = await world(t);
  await mkdir(join(env.main, 'app/docs'), { recursive: true });
  await writeFile(join(env.main, 'app/docs/在库里.md'), '# 在库里\n');
  await git(env.main, 'add', '-A');
  await git(env.main, 'commit', '-qm', '子目录');
  env.threads.now = workspaceOf(join(env.main, 'app'));
  await env.tree('a');
  await env.work('a', 'app/docs/在库里.md');
  await env.work('a', 'app/docs/新的.md');
  await env.leave('a');
  assert.deepEqual((await env.list()).map((one) => one.path), ['app/docs/新的.md']);
});

test('这里有同名的一份、还没打开过：一模一样的也列，写明有同名的；打开以后接上了才不列', async (t) => {
  for (const same of [true, false]) {
    const env = await away(t);
    await mkdir(join(env.main, 'docs'));
    await writeFile(join(env.main, 'docs/计划.md'), same ? env.last : '# 又写了一份\n');
    assert.deepEqual((await env.list()).map((one) => [one.id, one.taken]), [[env.id, true]]);
    assert.deepEqual(await env.said('docs/计划.md'), ['a 说的'], '第 17 节：上一份没了，自动接');
    assert.deepEqual(await env.list(), [], '最后的样子在它的版本列表里');
  }
});

test('只打开看过的，这里有一模一样的一份：照列，打开了也没有东西可接，还列着', async (t) => {
  const env = await world(t);
  await env.tree('a');
  const id = await env.look('a', 'docs/计划.md');
  await env.leave('a');
  await env.look('now', 'docs/计划.md');
  assert.deepEqual((await env.list()).map((one) => [one.id, one.taken]), [[id, true]]);
});

test('两份内容一样、批注不一样的都没了，这里有一模一样的一份：两份都列；打开它接上一份，另一份还列着', async (t) => {
  const env = await world(t);
  const ids = [];
  for (const name of ['a', 'b']) {
    await env.tree(name);
    ids.push(await env.look(name, 'same.md', '# 一样的\n'));
  }
  for (const [n, name] of ['a', 'b'].entries()) await env.comments.create(ids[n], { anchor: '', label: '一处', location: { note: 1 }, text: `${name} 说的`, session: name });
  await env.leave('a', 'b');
  await writeFile(join(env.main, 'same.md'), '# 一样的\n');
  assert.deepEqual((await env.list()).map((one) => [one.id, one.taken]).sort(), ids.map((id) => [id, true]).sort());
  const [said, ...more] = await env.said('same.md');
  assert.deepEqual(more, []);
  assert.deepEqual((await env.list()).map((one) => one.id), [ids[said === 'a 说的' ? 1 : 0]]);
});

test('文件夹是通到工作目录外面的链接：外面那份一字不差也照列；放回来过的，原处后来成了这样，也照列，点了不拿打不开的来答', async (t) => {
  for (const put of [false, true]) {
    const env = await away(t);
    if (put) {
      assert.deepEqual(await env.ask('/back', { id: env.id }), { path: 'docs/计划.md' });
      assert.deepEqual(await env.list(), []);
      await env.boot();
      await rename(join(env.main, 'docs'), join(env.root, '外面'));
    } else {
      await mkdir(join(env.root, '外面'));
      await writeFile(join(env.root, '外面/计划.md'), env.last);
    }
    await symlink(join(env.root, '外面'), join(env.main, 'docs'));
    assert.deepEqual((await env.list()).map((one) => [one.id, one.taken]), [[env.id, undefined]], '外面有没有同名的不去看');
    for (const again of [false, true]) await assert.rejects(env.ask('/back', { id: env.id, rename: again }), { code: 'outside_workspace' });
    // 通到工作目录里面别处的，打开的是另一个文件，也不算
    await rm(join(env.main, 'docs'));
    await rename(join(env.root, '外面'), join(env.main, '别处'));
    await symlink(join(env.main, '别处'), join(env.main, 'docs'));
    assert.deepEqual((await env.list()).map((one) => one.id), [env.id], String(put));
  }
});

test('换了名字放回来，只提交了新名字的那份又归档：接走它的那份自己不列，原来那份要列', async (t) => {
  const env = await away(t);
  const there = join(await env.tree('b'), 'docs');
  await mkdir(there);
  await writeFile(join(there, '计划.md'), '# 助手又建的\n');
  assert.deepEqual(await env.ask('/back', { id: env.id, rename: true }, 'b'), { path: 'docs/计划 2.md' });
  assert.deepEqual(await env.list(), []);
  await git(join(env.root, 'b'), 'add', 'docs/计划 2.md');
  await git(join(env.root, 'b'), 'commit', '-qm', '只提交新的');
  await env.leave('b');
  assert.deepEqual((await env.list()).map((one) => one.id), [env.id]);
});

test('有没有同名的问那块磁盘：只差大小写的，它当成一个就写明有同名的，当成两个就并存；文件夹、断了的链接也算占着', async (t) => {
  const env = await world(t);
  await env.tree('a');
  const { id, last } = await env.work('a', 'Case.md');
  await env.leave('a');
  await writeFile(join(env.main, 'case.md'), '# 小写的\n');
  assert.deepEqual((await env.list()).map((one) => [one.id, one.taken]), [[id, FOLDS || undefined]]);
  assert.deepEqual(await env.ask('/back', { id }), FOLDS ? { taken: true } : { path: 'Case.md' });
  if (!FOLDS) assert.equal(await readFile(join(env.main, 'Case.md'), 'utf8'), last);
  assert.equal(await readFile(join(env.main, 'case.md'), 'utf8'), '# 小写的\n');

  const other = await away(t);
  await mkdir(join(other.main, 'docs/计划.md'), { recursive: true });
  await symlink('没有这个文件', join(other.main, 'docs/计划 2.md'));
  assert.deepEqual((await other.list()).map((one) => one.taken), [true]);
  assert.deepEqual(await other.ask('/back', { id: other.id }), { taken: true });
  assert.deepEqual(await other.ask('/back', { id: other.id, rename: true }), { path: 'docs/计划 3.md' });
});

/** 放文件的那一步走了太多回就断开：没有尽头的重来在这里红，不卡住。 */
const few = (env, act = () => {}) => {
  let times = 0;
  env.steps = async (name) => {
    if (name !== 'file') return;
    if ((times += 1) > 5) throw new Error('放文件没有尽头地重来');
    await act(times);
  };
};

test('磁盘当成同一个、我们看着不一样的名字（ΟΣ.md 和 ος.md）：写明有同名的；换名字时一样往后数，不在一个名字上打转', sigma, async (t) => {
  const env = await world(t);
  await env.tree('a');
  const { id, last } = await env.work('a', 'ΟΣ.md');
  await env.leave('a');
  await writeFile(join(env.main, 'ος.md'), '# 这里的\n');
  few(env);
  assert.deepEqual((await env.list()).map((one) => [one.id, one.taken]), [[id, true]]);
  assert.deepEqual(await env.ask('/back', { id }), { taken: true });
  await writeFile(join(env.main, 'οσ 2.md'), '# 这里的第二份\n');
  assert.deepEqual(await env.ask('/back', { id, rename: true }), { path: 'ΟΣ 3.md' });
  assert.equal(await readFile(join(env.main, 'ΟΣ 3.md'), 'utf8'), last);
  assert.deepEqual([await readFile(join(env.main, 'ος.md'), 'utf8'), await readFile(join(env.main, 'οσ 2.md'), 'utf8')], ['# 这里的\n', '# 这里的第二份\n']);
});

for (const [mine, theirs, options] of [['计划', '计划', {}], ['ΟΣ', 'οσ', sigma]]) {
  test(`要写 ${mine}.md 的那一刻冒出 ${theirs}.md：原名的说有同名的，换名字的接着试下一个`, options, async (t) => {
    const env = await world(t);
    await env.tree('a');
    const { id, last } = await env.work('a', `${mine}.md`);
    await env.leave('a');
    const file = (name) => join(env.main, `${name}.md`);
    few(env, () => writeFile(file(theirs), '# 刚建的\n'));
    assert.deepEqual(await env.ask('/back', { id }), { taken: true });
    few(env, (times) => times < 3 && writeFile(file(`${theirs} ${times + 1}`), '# 刚建的\n'));
    assert.deepEqual(await env.ask('/back', { id, rename: true }), { path: `${mine} 4.md` });
    assert.equal(await readFile(file(`${mine} 4`), 'utf8'), last);
    for (const name of ['', ' 2', ' 3']) assert.equal(await readFile(file(theirs + name), 'utf8'), '# 刚建的\n');
  });
}

test('磁盘两次答得不一样（看着没有，写时说有）、一千个名字都占着：说清楚就停，什么都不留', { timeout: 60_000 }, async (t) => {
  const env = await away(t);
  few(env);
  const undo = failLink((path) => path.startsWith(join(env.main, 'docs')), 'EEXIST');
  t.after(undo);
  for (const rename of [false, true]) await assert.rejects(env.ask('/back', { id: env.id, rename }), { code: 'unavailable', message: /磁盘/ });
  assert.deepEqual(await readdir(join(env.main, 'docs')), []);
  undo();
  await Promise.all(Array.from({ length: 1000 }, (_, n) => writeFile(join(env.main, `docs/计划 ${n + 1}.md`), '')));
  await assert.rejects(env.ask('/back', { id: env.id, rename: true }), { code: 'unavailable', message: /同名的太多/ });
  assert.deepEqual(await env.ask('/back', { id: env.id }), { path: 'docs/计划.md' });
});

for (const [path, second, third] of [['docs/计划.md', 'docs/计划 2.md', 'docs/计划 3.md'], ['图/流程.board.json', '图/流程 2.board.json', '图/流程 3.board.json'], ['说明.htm', '说明 2.htm', '说明 3.htm']]) {
  test(`${path}：那里已经有同名文件，不覆盖；换个名字放成头一个没被占的，批注、版本、方案都在，原来那份一个字不动`, async (t) => {
    const env = await world(t);
    await env.tree('a');
    const { id, last } = await env.work('a', path);
    const thread = (await env.comments.list(id)).threads[0].id;
    const here = path.endsWith('.json') ? (await readFile(SAMPLE, 'utf8')).replace('示例白板', '助手又建的') : '# 助手又建的\n';
    await mkdir(dirname(join(env.main, path)), { recursive: true });
    await writeFile(join(env.main, path), here);
    const mine = await env.buffer.open({ session: 'now', path, only: undefined });
    await env.comments.create(mine.id, { anchor: '', label: '一处', location: { note: 1 }, text: '这里说的', session: 'now' }); // 两边各有各的，不会自动接
    await env.leave('a');
    await writeFile(join(env.state, 'files', id, 'proposals.json'), `${JSON.stringify({ rev: 1, proposals: [], marker: thread })}\n`);

    assert.deepEqual(await env.ask('/back', { id }), { taken: true });
    assert.deepEqual((await env.list()).map((one) => [one.id, one.taken]), [[id, true]]);
    await mkdir(join(env.main, second)); // 文件夹也算占着
    assert.deepEqual(await env.ask('/back', { id, rename: true }), { path: third });
    assert.equal(await readFile(join(env.main, third), 'utf8'), last);
    assert.equal(await readFile(join(env.main, path), 'utf8'), here);
    assert.deepEqual([await env.said(third), await env.said(path)], [['a 说的'], ['这里说的']]);
    const made = await env.buffer.open({ session: 'now', path: third, only: undefined });
    assert.equal((await readLines(join(env.state, 'files', made.id, 'ops.jsonl'))).filter((line) => line.actor === 'agent').length, 1);
    assert.equal(JSON.parse(await readFile(join(env.state, 'files', made.id, 'proposals.json'), 'utf8')).marker, thread, '方案也抄来了');
    assert.deepEqual(await env.list(), [], '名字换了也认得出放回来过');
  });
}

test('同名的那份没在这里打开过：换个名字放好以后再打开它，字不动，批注照第 17 节也接上', async (t) => {
  const env = await away(t);
  await mkdir(join(env.main, 'docs'));
  await writeFile(join(env.main, 'docs/计划.md'), '# 助手又建的\n');
  assert.deepEqual(await env.ask('/back', { id: env.id, rename: true }), { path: 'docs/计划 2.md' });
  assert.equal(await readFile(join(env.main, 'docs/计划 2.md'), 'utf8'), env.last);
  assert.deepEqual([await env.said('docs/计划 2.md'), await env.said('docs/计划.md')], [['a 说的'], ['a 说的']], '同名的头一次打开，照第 17 节也接上一份：两边都有');
  assert.equal(await readFile(join(env.main, 'docs/计划.md'), 'utf8'), '# 助手又建的\n');
  assert.deepEqual(await env.list(), []);
});

test('两份同名的都没了：各列一行，放回一份以后另一份写明有同名的，换个名字放', async (t) => {
  const env = await world(t);
  for (const name of ['a', 'b']) await env.tree(name);
  const [a, b] = [await env.work('a'), await env.work('b')];
  await env.leave('a', 'b');
  assert.equal((await env.list()).length, 2);
  assert.deepEqual(await env.ask('/back', { id: a.id }), { path: 'docs/计划.md' });
  assert.deepEqual((await env.list()).map((one) => [one.id, one.taken]), [[b.id, true]]);
  assert.deepEqual(await env.ask('/back', { id: b.id, rename: true }), { path: 'docs/计划 2.md' });
  assert.deepEqual([await env.said('docs/计划.md'), await env.said('docs/计划 2.md')], [['a 说的'], ['b 说的']]);
});

test('放回来以后又没提交就归档：列最后那一份，前一份不重复列；放回来又删掉的，还能再放', async (t) => {
  const env = await away(t);
  await env.tree('b');
  assert.deepEqual(await env.ask('/back', { id: env.id }, 'b'), { path: 'docs/计划.md' });
  assert.deepEqual(await env.list(), [], '在别的会话里放回来的也算');
  await env.leave('b');
  const [row, ...rest] = await env.list();
  assert.deepEqual([row.id === env.id, rest], [false, []]);
  assert.deepEqual(await env.ask('/back', { id: row.id }), { path: 'docs/计划.md' });
  await env.boot();
  await rm(join(env.main, 'docs/计划.md'));
  const again = await env.list();
  assert.equal(again.length, 1);
  assert.deepEqual(await env.ask('/back', { id: again[0].id }), { path: 'docs/计划 2.md' }, '原来的名字在这里留过批注：不混在一起');
  assert.deepEqual(await env.said('docs/计划 2.md'), ['a 说的']);
});

test('放过的再点一次：答放在哪，不再放一份；两下连着点也只放一份；放回来又删掉的能再放', async (t) => {
  for (const rename of [false, true]) {
    const env = await away(t);
    if (rename) {
      await mkdir(join(env.main, 'docs'));
      await writeFile(join(env.main, 'docs/计划.md'), '# 助手又建的\n');
    }
    const put = rename ? 'docs/计划 2.md' : 'docs/计划.md';
    const ask = (again = rename) => env.ask('/back', { id: env.id, rename: again });
    assert.deepEqual(await Promise.all([ask(), ask()]), [{ path: put }, { path: put }]);
    await writeFile(join(env.main, put), `${env.last}又写了一句\n`);
    for (const again of [false, true]) assert.deepEqual(await ask(again), { path: put });
    assert.equal(await readFile(join(env.main, put), 'utf8'), `${env.last}又写了一句\n`);
    assert.deepEqual((await readdir(join(env.main, 'docs'))).sort(), rename ? ['计划 2.md', '计划.md'] : ['计划.md']);
    // 别的检出里放的不算这里的
    await env.tree('b');
    assert.deepEqual(await env.ask('/back', { id: env.id }, 'b'), { path: 'docs/计划.md' });
    await rm(join(env.main, put));
    const { path } = await ask();
    assert.equal(await readFile(join(env.main, path), 'utf8'), env.last);
  }
});

test('两边接来接去过，那边没了、东西都接回来了：不列，这里的文件后来改过也一样；点了答这里的那一份', async (t) => {
  const env = await world(t);
  await env.tree('b');
  // 两边的编号谁大谁小，两种各来一份
  const small = (path) => fileIdOf(join(env.root, 'b'), path) < fileIdOf(env.main, path);
  const paths = [true, false].map((want) => Array.from({ length: 200 }, (_, n) => `${n}.md`).find((path) => small(path) === want));
  const ids = [];
  for (const path of paths) {
    await env.work('now', path);
    await writeFile(join(env.root, 'b', path), await readFile(join(env.main, path)));
    const { id } = await env.buffer.open({ session: 'b', path, only: undefined }); // 接过去，又说了一句
    await env.comments.create(id, { anchor: '', label: '一处', location: { note: 2 }, text: 'b 说的', session: 'b' });
    ids.push(id);
  }
  await env.leave('b');
  for (const [n, path] of paths.entries()) {
    assert.deepEqual((await env.said(path)).sort(), ['b 说的', 'now 说的']); // 又接回来
    await writeFile(join(env.main, path), '# 后来改的\n');
    assert.deepEqual(await env.ask('/back', { id: ids[n], rename: true }), { path });
  }
  assert.deepEqual(await env.list(), []);
});

/** a 写了一份，b 打开一样的、接了过去；`before`、`after`：接之前、之后从外面改 a 的那份。回答两份的编号。 */
async function carried(env, { before, after }) {
  const path = 'docs/计划.md';
  for (const name of ['a', 'b']) await env.tree(name);
  const a = await env.work('a', path);
  const [there, here] = ['a', 'b'].map((name) => join(env.root, name, path));
  const outside = async (text) => {
    if (text === undefined) return;
    await writeFile(there, text);
    await env.buffer.open({ session: 'a', path, only: undefined }); // 打开时认出外面改过，记成一版
  };
  await outside(before);
  await mkdir(dirname(here), { recursive: true });
  await writeFile(here, await readFile(there));
  const b = await env.buffer.open({ session: 'b', path, only: undefined });
  assert.deepEqual(await env.said(path, 'b'), ['a 说的'], '接过去了');
  await outside(after);
  return { a: a.id, b: b.id, path };
}

test('接走以后，原来那份又从外面改过：照列，放回来的是它最后的样子，不拿接走的那份来答', async (t) => {
  const env = await world(t);
  const last = '# 接走以后才改的\n';
  const { a, path } = await carried(env, { after: last });
  await env.leave('a');
  assert.deepEqual((await env.list()).map((one) => [one.id, one.taken]), [[a, undefined]]);
  assert.deepEqual((await env.list('b')).map((one) => [one.id, one.taken]), [[a, true]], '在接走的那边看也一样');
  assert.deepEqual(await env.ask('/back', { id: a }, 'b'), { taken: true });
  const second = 'docs/计划 2.md';
  assert.deepEqual(await env.ask('/back', { id: a, rename: true }, 'b'), { path: second });
  assert.equal(await readFile(join(env.root, 'b', second), 'utf8'), last);
  assert.deepEqual(await env.said(second, 'b'), ['a 说的']);
  assert.deepEqual(await env.list(), [], '这回都在了');
  assert.deepEqual(await env.ask('/back', { id: a }), { path });
  assert.equal(await readFile(join(env.main, path), 'utf8'), last);
});

test('从外面改完才接走的：都在接走的那份里，不列', async (t) => {
  const env = await world(t);
  await carried(env, { before: '# 接走之前改的\n' });
  await env.leave('a');
  assert.deepEqual(await env.list(), []);
});

test('接走的和原来的都没了：原来那份多一版外部改动的，要列；没多的只列一份', async (t) => {
  for (const [after, both] of [['# 接走以后才改的\n', true], [undefined, false]]) {
    const env = await world(t);
    const { a, b } = await carried(env, { after });
    await env.leave('a', 'b');
    assert.deepEqual((await env.list()).map((one) => one.id).sort(), (both ? [a, b] : [b]).sort());
  }
});

test('两边接来接去过、都没了：后来又从外面改过的那一份一定列，另一份在它里面；编号谁大谁小都一样', async (t) => {
  const env = await world(t);
  for (const name of ['a', 'b']) await env.tree(name);
  const small = (path) => fileIdOf(join(env.root, 'a'), path) < fileIdOf(join(env.root, 'b'), path);
  const paths = [true, false].map((want) => Array.from({ length: 200 }, (_, n) => `${n}.md`).find((path) => small(path) === want));
  const lasts = [];
  for (const path of paths) {
    const file = (name) => join(env.root, name, path);
    const { id } = await env.work('a', path);
    await writeFile(file('b'), await readFile(file('a')));
    const b = await env.buffer.open({ session: 'b', path, only: undefined }); // 接过去，又说了一句
    await env.comments.create(b.id, { anchor: '', label: '一处', location: { note: 2 }, text: 'b 说的', session: 'b' });
    await env.boot();
    assert.deepEqual((await env.said(path, 'a')).sort(), ['a 说的', 'b 说的'], '又接回来');
    await writeFile(file('a'), '# 后来改的\n');
    await env.buffer.open({ session: 'a', path, only: undefined });
    lasts.push(id);
  }
  await env.leave('a', 'b');
  assert.deepEqual((await env.list()).map((one) => one.id).sort(), lasts.sort());
});

test('提交过的按路径一字不差地认：名字以换行开头的、子目录里的、合并进来的都认得，不列、不起算', async (t) => {
  const env = await world(t);
  const paths = ['\n开头.md', '\n\n:100644 像头.md', 'docs/\n里面.md', '普通.md'];
  for (const name of ['a', 'b']) await env.tree(name);
  const ids = [];
  for (const path of [...paths, '开头.md']) ids.push((await env.work('a', path)).id);
  for (const path of paths) {
    const file = join(env.root, 'b', path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, '# 提交的\n');
    await git(join(env.root, 'b'), 'add', '-A');
    await git(join(env.root, 'b'), 'commit', '-qm', '一份');
  }
  await writeFile(join(env.main, '别的.md'), '# 别的\n');
  await git(env.main, 'add', '-A');
  await git(env.main, 'commit', '-qm', '别的');
  await git(env.main, 'merge', '-q', '--no-ff', '-m', '合并', 'b');
  await env.leave('a');
  assert.deepEqual((await env.list()).map((one) => one.path), ['开头.md'], '去掉换行才一样的是另一个文件');
  for (const id of ids.slice(0, -1)) assert.equal((await env.meta(id)).goneSince, undefined);
});

test('仓库或人自己的 Git 设置改了输出的样子：提交过的照样认得出', async (t) => {
  const env = await world(t);
  await mkdir(join(env.main, 'app'));
  await env.tree('a');
  await env.work('a', 'README.md'); // 头一次提交里就有
  await env.work('a', 'app/新的.md');
  await git(join(env.root, 'a'), 'add', 'app');
  await git(join(env.root, 'a'), 'commit', '-qm', '子目录');
  await writeFile(join(env.main, '别的.md'), '# 别的\n');
  await git(env.main, 'add', '-A');
  await git(env.main, 'commit', '-qm', '别的');
  await env.work('a', '合并时才有.md');
  await git(env.main, 'merge', '-q', '--no-ff', '--no-commit', 'a');
  await writeFile(join(env.main, '合并时才有.md'), '# 合并时才有\n');
  await git(env.main, 'add', '-A');
  await git(env.main, 'commit', '-qm', '合并');
  await env.leave('a');
  env.threads.now = workspaceOf(join(env.main, 'app'));
  for (const [key, value] of [['log.showRoot', 'false'], ['diff.relative', 'true'], ['log.diffMerges', 'combined']]) {
    await git(env.main, 'config', key, value);
    assert.deepEqual((await env.list()).map((one) => one.path), [], key);
    await git(env.main, 'config', '--unset', key);
  }
});

test('项目是子目录：工作树里根下那份没提交过，子目录里提交过同名的，不当成它', async (t) => {
  const env = await world(t);
  await mkdir(join(env.main, 'app'), { recursive: true });
  await writeFile(join(env.main, 'app/说明.md'), '# 子目录的\n');
  await git(env.main, 'add', '-A');
  await git(env.main, 'commit', '-qm', '子目录');
  await env.tree('a');
  await env.work('a', '说明.md');
  await env.leave('a');
  env.threads.now = workspaceOf(join(env.main, 'app'));
  assert.deepEqual((await env.list()).map((one) => one.path), ['说明.md']);
});

test('那个位置上不是普通文件（命名管道、链接）：列表不等它，写明有同名的，换个名字放得成', { timeout: 60_000 }, async (t) => {
  for (const kind of ['pipe', 'link']) {
    const env = await away(t);
    const file = join(env.main, 'docs/计划.md');
    await mkdir(dirname(file));
    if (kind === 'pipe') {
      await run('mkfifo', [file]);
      letGo(t, file);
    } else {
      await writeFile(join(env.root, '别处.md'), env.last);
      await symlink(join(env.root, '别处.md'), file);
    }
    assert.deepEqual((await env.list()).map((one) => [one.id, one.taken]), [[env.id, true]], kind);
    assert.deepEqual(await env.ask('/back', { id: env.id }), { taken: true });
    assert.deepEqual(await env.ask('/back', { id: env.id, rename: true }), { path: 'docs/计划 2.md' });
    // 放回来的那份，原处后来换成了管道：打不开了，不算还在
    await env.boot();
    await rm(join(env.main, 'docs/计划 2.md'));
    await run('mkfifo', [join(env.main, 'docs/计划 2.md')]);
    letGo(t, join(env.main, 'docs/计划 2.md'));
    assert.deepEqual((await env.list()).map((one) => one.id), [env.id]);
  }
});

test('认目录：.git 是命名管道的不等它，记不出来', { timeout: 60_000 }, async (t) => {
  const dir = await tempDir('lost-pipe-');
  await run('mkfifo', [join(dir, '.git')]);
  letGo(t, join(dir, '.git'));
  assert.equal(await seatOf(dir, dir), null);
});

test('放不成的说清原因，什么都不留；再点一次照样能放', async (t) => {
  const env = await away(t);
  // 原来的文件夹现在是个链接，通到外面
  await symlink(env.root, join(env.main, 'docs'));
  await assert.rejects(env.ask('/back', { id: env.id }), { code: 'outside_workspace' });
  await rm(join(env.main, 'docs'));
  // 现在是个文件
  await writeFile(join(env.main, 'docs'), '');
  await assert.rejects(env.ask('/back', { id: env.id }), { code: 'unavailable', message: /文件夹建不了/ });
  await rm(join(env.main, 'docs'));
  // 写不进去
  await mkdir(join(env.main, 'docs'));
  await chmod(join(env.main, 'docs'), 0o500);
  await assert.rejects(env.ask('/back', { id: env.id }), { code: 'unavailable', message: /写不进去/ });
  await chmod(join(env.main, 'docs'), 0o700);
  // 登记、接的时候出错
  for (const at of ['register', 'carry']) {
    env.steps = (name) => { if (name === at) throw new Error('断在这里'); };
    await assert.rejects(env.ask('/back', { id: env.id }), /断在这里/);
    assert.deepEqual(await readdir(join(env.main, 'docs')), [], at);
  }
  // 抄的当口那本又写过：没接上
  env.steps = async (name) => { if (name === 'carry') await writeFile(join(env.state, 'files', env.id, 'proposals.json'), '{}\n'); };
  await assert.rejects(env.ask('/back', { id: env.id }), { code: 'unavailable', message: /没接上/ });
  assert.deepEqual(await readdir(join(env.main, 'docs')), []);
  env.steps = null;
  assert.deepEqual(await env.ask('/back', { id: env.id }), { path: 'docs/计划.md' });
  assert.deepEqual(await env.said('docs/计划.md'), ['a 说的']);
  await assert.rejects(env.ask('/back', {}), { code: 'invalid' });
});

test('放好的那一刻正好有人打开它：不互相等，照样算放成', { timeout: 60_000 }, async (t) => {
  const env = await away(t);
  let opened;
  env.steps = async (name) => {
    if (name !== 'register') return;
    opened = env.buffer.open({ session: 'now', path: 'docs/计划.md', only: undefined });
    await opened;
  };
  assert.deepEqual(await env.ask('/back', { id: env.id }), { path: 'docs/计划.md' });
  env.steps = null;
  assert.deepEqual(await env.said('docs/计划.md'), ['a 说的']);
});

test('原来的目录又回来了：不列，点了也不放', async (t) => {
  const env = await away(t);
  await mkdir(join(env.root, 'a'));
  assert.deepEqual(await env.list(), []);
  await assert.rejects(env.ask('/back', { id: env.id }), { code: 'conflict' });
});

// —— 起算和清理 ——

test('头一次发现收走了那天起算，满 30 天清掉；清掉以后页面上那一行点了说已经过期', counts, async (t) => {
  const env = await away(t);
  await env.list();
  assert.equal((await env.meta(env.id)).goneSince, new Date(T0).toISOString());
  env.clock.now = T0 + 28 * DAY;
  assert.equal((await env.list())[0].left, 2);
  assert.equal((await env.meta(env.id)).goneSince, new Date(T0).toISOString(), '日子不往后挪');
  env.clock.now = T0 + 30 * DAY - 1;
  assert.equal((await env.list())[0].left, 1);
  assert.equal(await env.kept(env.id), true);
  env.clock.now = T0 + 30 * DAY;
  assert.deepEqual(await env.list(), []);
  assert.equal(await env.kept(env.id), false);
  assert.deepEqual(await readdir(join(env.state, 'removing')), []);
  assert.deepEqual(await env.ask('/back', { id: env.id }), { expired: true });
  assert.deepEqual(await readdir(env.main), ['.git', 'README.md'], '工作目录里什么都没动');
});

test('三样各缺一样都不起算，起算了的去掉日子，满了也不清：路径、仓库里的登记、inode', counts, async (t) => {
  const cases = {
    路径还在: async (env) => { await mkdir(join(env.root, 'a')); },
    登记还在: async (env, { entry }) => { await mkdir(entry, { recursive: true }); },
    目录只是挪走了: async (env) => { await rename(join(env.root, 'moved'), join(env.root, 'again')); },
  };
  for (const [what, back] of Object.entries(cases)) {
    for (const begun of [false, true]) {
      const env = await world(t);
      await env.tree('a');
      const { id } = await env.work('a');
      const { seat } = await env.meta(id);
      await env.boot();
      if (what === '目录只是挪走了') { // 人自己挪的，仓库随后清了登记
        await rename(join(env.root, 'a'), join(env.root, 'moved'));
        await git(env.main, 'worktree', 'prune');
      } else await env.leave('a');
      if (begun) { // 早就记着起算的日子
        const meta = await env.meta(id);
        await writeFile(join(env.state, 'files', id, 'meta.json'), JSON.stringify({ ...meta, goneSince: new Date(T0 - 40 * DAY).toISOString() }));
      }
      await back(env, seat);
      const rows = await env.list();
      assert.deepEqual(rows.map((one) => one.left), what === '路径还在' ? [] : [null], `${what}，${begun}`);
      const meta = await env.meta(id);
      assert.equal(meta.goneSince, undefined, `${what}，${begun}`);
      env.clock.now = T0 + 90 * DAY;
      await env.list();
      assert.equal(await env.kept(id), true, `${what}，${begun}`);
      env.clock.now = T0;
    }
  }
});

test('目录回来又没了：从新发现的那天起算', counts, async (t) => {
  const env = await away(t);
  await env.list();
  await mkdir(join(env.root, 'a'));
  env.clock.now = T0 + 20 * DAY;
  await env.list();
  assert.equal((await env.meta(env.id)).goneSince, undefined);
  await rm(join(env.root, 'a'), { recursive: true });
  env.clock.now = T0 + 25 * DAY;
  await env.list();
  env.clock.now = T0 + 40 * DAY;
  assert.equal((await env.list())[0].left, 15);
});

test('起算以后提交过，那个分支后来没合并就删了：日子从头算，不当场清掉', counts, async (t) => {
  const env = await away(t);
  await env.list();
  await env.tree('b');
  await mkdir(join(env.root, 'b/docs'));
  await writeFile(join(env.root, 'b/docs/计划.md'), env.last);
  await git(join(env.root, 'b'), 'add', '-A');
  await git(join(env.root, 'b'), 'commit', '-qm', '提交了');
  env.clock.now = T0 + 10 * DAY;
  assert.deepEqual(await env.list(), []);
  assert.equal((await env.meta(env.id)).goneSince, undefined);
  await git(env.main, 'worktree', 'remove', '--force', join(env.root, 'b'));
  await git(env.main, 'branch', '-qD', 'b');
  env.clock.now = T0 + 45 * DAY;
  assert.equal((await env.list())[0].left, 30);
  assert.equal(await env.kept(env.id), true);
  // 这里有一模一样的一份：日子照算
  await mkdir(join(env.main, 'docs'));
  await writeFile(join(env.main, 'docs/计划.md'), env.last);
  env.clock.now = T0 + 50 * DAY;
  assert.deepEqual((await env.list()).map((one) => [one.left, one.taken]), [[25, true]]);
  assert.equal((await env.meta(env.id)).goneSince, new Date(T0 + 45 * DAY).toISOString());
});

test('登记里没有这几样的旧记录、不是工作树的目录：列出来、能放回，从不倒计时、不清', async (t) => {
  const env = await world(t);
  await env.tree('a');
  const old = await env.work('a', 'docs/旧的.md');
  const plain = join(env.root, 'plain'); // 人自己的一个目录
  await mkdir(plain);
  env.threads.plain = workspaceOf(plain);
  const own = await env.work('plain', 'docs/自己的.md');
  assert.equal((await env.meta(own.id)).seat ?? null, null);
  const { seat: _seat, ...meta } = await env.meta(old.id);
  await env.leave('a');
  await writeFile(join(env.state, 'files', old.id, 'meta.json'), JSON.stringify(meta));
  await rm(plain, { recursive: true });
  for (const days of [0, 31, 400]) {
    env.clock.now = T0 + days * DAY;
    assert.deepEqual((await env.list()).map((one) => one.left), [null, null], String(days));
  }
  for (const id of [old.id, own.id]) assert.equal((await env.meta(id)).goneSince, undefined);
  assert.deepEqual(await env.ask('/back', { id: old.id }), { path: 'docs/旧的.md' });
  assert.deepEqual(await env.said('docs/旧的.md'), ['a 说的']);
});

test('一个路径先后是两个目录：挪走、原处又建一个再打开过的，说不准是哪一个，从此不倒计时、不清', counts, async (t) => {
  const env = await world(t);
  await env.tree('a');
  const { id } = await env.work('a');
  const first = (await env.meta(id)).seat;
  await env.buffer.open({ session: 'a', path: 'docs/计划.md', only: undefined });
  assert.deepEqual((await env.meta(id)).seat, first, '同一个目录，再打开还是它');
  await env.boot();
  await rename(join(env.root, 'a'), join(env.root, 'moved'));
  await git(env.main, 'worktree', 'prune');
  await git(env.main, 'worktree', 'add', '-q', '--detach', join(env.root, 'a'));
  for (let n = 0; n < 2; n += 1) { // 以后一直是
    await env.look('a', 'docs/计划.md', '# 又一份\n');
    assert.equal((await env.meta(id)).seat, null);
  }
  await env.leave('a');
  for (const days of [0, 31, 90]) {
    env.clock.now = T0 + days * DAY;
    assert.deepEqual((await env.list()).map((one) => [one.id, one.left]), [[id, null]], String(days));
  }
  assert.deepEqual(await env.ask('/back', { id }), { path: 'docs/计划.md' });
  assert.deepEqual(await env.said('docs/计划.md'), ['a 说的']);
});

test('旧登记没有记号的，再打开时补上', counts, async (t) => {
  const env = await world(t);
  await env.tree('a');
  const { id } = await env.work('a');
  const { seat, ...meta } = await env.meta(id);
  await writeFile(join(env.state, 'files', id, 'meta.json'), JSON.stringify(meta));
  await env.buffer.open({ session: 'a', path: 'docs/计划.md', only: undefined });
  assert.deepEqual((await env.meta(id)).seat, seat);
});

test('认目录：拷一份换掉状态目录（整机搬过家）、子模块、登记信息写坏的，都不当收走了', async (t) => {
  const env = await away(t);
  const meta = await env.meta(env.id);
  assert.equal(await takenAway(env.state, meta), BY_INODE);
  const copied = join(env.root, 'state');
  await cp(env.state, copied, { recursive: true });
  assert.equal(await takenAway(copied, meta), false);
  for (const seat of [undefined, null, {}, { ...meta.seat, inode: 1 }, { ...meta.seat, home: '1' }, { ...meta.seat, entry: '' }]) assert.equal(await takenAway(env.state, { ...meta, seat }), false, JSON.stringify(seat));
  const sub = join(env.root, 'sub');
  await mkdir(join(env.main, '.git/modules/sub'), { recursive: true });
  await mkdir(sub);
  await writeFile(join(sub, '.git'), `gitdir: ${join(env.main, '.git/modules/sub')}\n`);
  assert.equal(await seatOf(env.state, sub), null);
  assert.equal(await seatOf(env.state, env.main), null);
});

test('Git 问不出来：照列、能放回，这一次不倒计时、不起算、不清', async (t) => {
  const env = await away(t);
  await env.list();
  env.git = async () => { throw new Error('没有 git'); };
  env.clock.now = T0 + 31 * DAY;
  assert.deepEqual((await env.list()).map((one) => one.left), [null]);
  assert.equal(await env.kept(env.id), true);
  assert.deepEqual(await env.ask('/back', { id: env.id }), { path: 'docs/计划.md' }, '写着一直留着，点了就放得成');
  assert.deepEqual(await env.said('docs/计划.md'), ['a 说的']);
});

test('到期那一刻又提交了、还开着：不清', counts, async (t) => {
  const env = await away(t);
  await env.list();
  env.clock.now = T0 + 31 * DAY;
  // 列的时候还没提交，轮到清时已经提交了
  let calls = 0;
  env.git = async (cwd, args, options) => {
    if (args.includes('log') && ++calls === 2) {
      await mkdir(join(env.main, 'docs'), { recursive: true });
      await writeFile(join(env.main, 'docs/计划.md'), '# 提交了\n');
      await git(env.main, 'add', '-A');
      await git(env.main, 'commit', '-qm', '提交了');
    }
    return runGit(cwd, args, options);
  };
  await env.list();
  assert.equal(calls, 2);
  assert.equal(await env.kept(env.id), true);

  const open = await world(t);
  await open.tree('a');
  const { id } = await open.work('a');
  await git(open.main, 'worktree', 'remove', '--force', join(open.root, 'a')); // 页面还开着
  await open.list();
  open.clock.now = T0 + 31 * DAY;
  await open.list();
  assert.equal(await open.kept(id), true);
  await open.boot();
  await open.list();
  assert.equal(await open.kept(id), false, '关了以后下一次列时清');
});

// 什么时候点：两件都排上了（谁先谁后）、清的那一件正要挪、已经挪走了
for (const when of ['先点', '先清', 'aside', 'away', 'delete']) {
  test(`放回来和清同时来（${when}）：记录还在就放得成、东西都在，换个名字也一样；已经挪走了才说过期，什么都没留`, counts, async (t) => {
    for (const rename of [false, true]) {
      const env = await away(t);
      const what = `${when}，${rename ? '换个名字' : '原来的名字'}`;
      if (rename) {
        await mkdir(join(env.main, 'docs'));
        await writeFile(join(env.main, 'docs/计划.md'), '# 助手又建的\n');
      }
      await env.list();
      env.clock.now = T0 + 30 * DAY;
      let back;
      const ask = () => { back = env.ask('/back', { id: env.id, rename }); };
      if (when.startsWith('先')) {
        const gate = Promise.withResolvers();
        const queued = [Promise.withResolvers(), Promise.withResolvers()];
        let count = 0;
        env.steps = (name) => { if (name === 'queued') queued[count++].resolve(); };
        const holding = inLine(join(env.state, 'files', env.id), () => gate.promise);
        const clear = () => env.ask('/lost');
        await (when === '先点' ? ask : clear)();
        await queued[0].promise;
        await (when === '先点' ? clear : ask)();
        await queued[1].promise;
        gate.resolve();
        await holding;
      } else {
        const asked = Promise.withResolvers();
        env.steps = async (name) => {
          if (name === when) ask();
          if (name === 'queued' && back) asked.resolve();
          if (name === when) await asked.promise;
        };
        await env.ask('/lost');
        await asked.promise;
      }
      const answer = await back;
      await env.lost.settled();
      const put = rename ? 'docs/计划 2.md' : 'docs/计划.md';
      assert.deepEqual(answer, when === 'delete' ? { expired: true } : { path: put }, what);
      assert.equal(await env.kept(env.id), when !== 'delete', what);
      if (when === 'delete') assert.equal(await stat(join(env.main, put)).catch((error) => error.code), 'ENOENT', what);
      else assert.deepEqual([await readFile(join(env.main, put), 'utf8'), await env.said(put)], [env.last, ['a 说的']], what);
    }
  });
}

test('清到一半进程没了：每一步都断一次。要么记录整个还在，要么整个没了，下次接着清干净', counts, async (t) => {
  const script = fileURLToPath(new URL('support/crash-lost.mjs', import.meta.url));
  const env = await away(t);
  await env.list();
  await env.buffer.close();
  const saved = join(env.root, 'saved');
  await cp(join(env.state, 'files', env.id), saved, { recursive: true });
  const whole = await treeOf(saved);
  const names = [];
  for (let stop = 0; ; stop += 1) {
    if (!(await env.kept(env.id))) await cp(saved, join(env.state, 'files', env.id), { recursive: true });
    const { code, stdout } = await run(process.execPath, [script, env.state, env.main, String(T0 + 31 * DAY), String(stop)]).then((done) => ({ code: 0, ...done }), (error) => error);
    if (code === 0) break;
    assert.equal(code, 7, stdout);
    names.push(stdout.trim());
    if (await env.kept(env.id)) assert.deepEqual(await treeOf(join(env.state, 'files', env.id)), whole, names.at(-1));
    else assert.equal((await readdir(join(env.state, 'removing'))).length, 1);
  }
  assert.deepEqual(names, ['queued', 'aside', 'away', 'delete']);
  assert.deepEqual([await env.kept(env.id), await readdir(join(env.state, 'removing'))], [false, []]);
});
