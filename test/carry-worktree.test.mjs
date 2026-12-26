// 接着用上一份的记录，照真的用法走完：真的 git 工作树、真的插件入口（main.mjs），人的操作经 files 服务、助手的经它的工具。
// 在一个工作树里建文件、批注、改几版，提交、合并、收走工作树；主目录或新的工作树里再打开同一个文件，
// 批注和版本都在，能接着批、接着改、恢复旧版。三种格式各走一遍。随机的一套在 carry-random.test.mjs。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { devNull } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import * as plugin from '../plugin/main.mjs';
import { makeAnchor } from '../plugin/lib/text/anchor.mjs';
import { ARTIFACT_KIND, BOARD_KIND, TEXT_KIND } from '../plugin/lib/protocols.mjs';
import { treeOf } from './support/carry-world.mjs';
import { SAMPLE, mockCoda, request, tempDir, workspaceOf } from './support/mock-coda.mjs';

const WHO = { NAME: 'test', EMAIL: 'test@example.com' };
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_SYSTEM: devNull, ...Object.fromEntries(['AUTHOR', 'COMMITTER'].flatMap((role) => Object.entries(WHO).map(([key, value]) => [`GIT_${role}_${key}`, value]))) };
const run = promisify(execFile);
const git = async (cwd, ...args) => (await run('git', args, { cwd, env: ENV })).stdout.trim();

const LONG = '很长的一段。'.repeat(300); // 大字段：版本记录里只记哈希，内容在 blobs 里
const FORMATS = {
  'docs/发布计划.md': { format: 'markdown', start: '# 发布计划\n\n先备份。\n', words: ['先备份', '先备份，再核对', `先备份，再核对。${LONG}`, '先演练，再备份'] },
  'site/首页.html': { format: 'html', start: '<!doctype html>\n<html><body>\n<h1>说明</h1>\n<p>先备份</p>\n</body></html>\n', words: ['先备份', '先备份，再核对', `先备份，再核对。${LONG}`, '先演练，再备份'] },
  'plan.board.json': { format: 'board', words: ['待办', '待办甲', `待办乙${LONG}`, '待办丙'] },
};

/** 示例白板，便签 e3 上写着 `text`。 */
async function boardOf(text) {
  const board = JSON.parse(await readFile(SAMPLE, 'utf8'));
  board.items.find((one) => one.id === 'e3').text = text;
  return `${JSON.stringify(board, null, 2)}\n`;
}

/** 一个仓库（主目录在 main），一个状态目录。`enter(会话, 目录)`：这个会话在这个目录里干活；`boot()`：插件换一个进程。 */
async function world(t) {
  const [root, state] = [await tempDir('carry-git-'), await tempDir('carry-state-')];
  const main = join(root, 'main');
  await mkdir(main);
  await git(main, 'init', '-q', '-b', 'main');
  await writeFile(join(main, 'README.md'), '# 仓库\n');
  await git(main, 'add', '-A');
  await git(main, 'commit', '-qm', '开头');
  const threads = {};
  const told = [];
  let mock;
  const one = { root, state, main, told };
  one.boot = async () => {
    await plugin.buffer?.close();
    mock = mockCoda({ state, threads, tell: (session) => { told.push(session); return { told: true }; } });
    await plugin.activate(mock.coda, { heartbeatMs: 60_000 });
  };
  t.after(() => plugin.buffer?.close().catch(() => {}));
  one.enter = (session, dir) => { threads[session] = workspaceOf(dir); };
  one.tree = async (name, from = 'main') => { // 真的开一个工作树
    await git(main, 'worktree', 'add', '-q', '-b', name, join(root, name), from);
    return join(root, name);
  };
  one.ask = async (method, path, body) => {
    const response = await request(mock.services.get('files'), method, path, body);
    const answer = await response.json();
    if (!response.ok) throw Object.assign(new Error(answer.error.message), answer.error);
    return answer;
  };
  one.tool = (kind, operation, input, session) => mock.invoke(kind, operation, input, session);
  return one;
}

/** 会话 `session` 手里的一份文件：人的操作和助手的操作。 */
async function hold(env, session, file) {
  const { format } = FORMATS[file];
  const { id } = await env.ask('POST', '/open', { session, path: file, format });
  const threads = async () => (await env.ask('GET', `/files/${id}/comments`)).threads;
  return {
    id,
    threads,
    talk: async () => (await threads()).map((one) => [one.status, ...one.messages.map((said) => said.text)].join('｜')),
    versions: async () => (await env.tool(ARTIFACT_KIND, 'versions', { file }, session)).versions,
    say: async (text) => (await env.ask('POST', `/files/${id}/comments/create`, { anchor: '', label: '一处', location: { note: 1 }, text, session })).thread,
    reply: (thread, text) => env.tool(ARTIFACT_KIND, 'reply', { file, thread, text }, session),
    resolve: (thread) => env.tool(ARTIFACT_KIND, 'resolve', { file, thread }, session),
    /** 助手把 `old` 改成 `next`，等写进文件。 */
    edit: async (old, next) => {
      if (format === 'board') {
        await env.tool(BOARD_KIND, 'read', { file }, session); // 改已有内容要先读
        const { documents } = await env.ask('GET', `/files/${id}/snapshot`);
        const doc = documents.find((one) => one.data?.text === old);
        assert.ok((await env.tool(BOARD_KIND, 'write', { file, writes: [{ op: 'set', path: doc.path, data: { ...doc.data, text: next }, ifMatch: doc.sha256 }] }, session)).written);
      } else {
        for (let from = 1; from;) from = (await env.tool(TEXT_KIND, 'read', { file, from }, session)).next;
        const answer = await env.tool(TEXT_KIND, 'write', { file, edits: [{ old, new: next }] }, session);
        assert.ok(answer.written, answer.message);
      }
      await plugin.buffer.flush(id);
    },
    restore: async (version) => {
      const { current } = await env.ask('POST', `/files/${id}/history`, { session, scope: 'file' });
      const answer = await env.ask('POST', `/files/${id}/history/restore`, { session, version, current });
      await plugin.buffer.flush(id);
      return answer;
    },
    offered: async () => (await env.ask('GET', `/files/${id}/carry`)).found,
    carry: async () => env.ask('POST', `/files/${id}/carry`, { from: (await env.ask('GET', `/files/${id}/carry`)).found.from }),
  };
}

for (const [file, { start, words }] of Object.entries(FORMATS)) {
  test(`${file}：工作树里做的，合并、收走以后，主目录和下一个工作树都接得上`, async (t) => {
    const env = await world(t);
    const first = await env.tree('one');
    env.enter('s1', first);
    await env.boot();
    await mkdir(join(first, file, '..'), { recursive: true });
    await writeFile(join(first, file), start ?? await boardOf(words[0]));

    // 建文件、批注、改几版、回复、处理
    const old = await hold(env, 's1', file);
    const talk = await old.say('这里要先演练');
    const done = await old.say('错别字');
    for (const n of [1, 2, 3]) await old.edit(words[n - 1], words[n]);
    await old.reply(talk.id, '改好了');
    await old.resolve(done.id);
    const [said, kept] = [await old.talk(), await old.versions()];
    assert.equal(said.length, 2);
    assert.ok(kept.length >= 3);
    const final = await readFile(join(first, file), 'utf8');

    // 提交、合并、归档；插件也换了一个进程
    await git(first, 'add', '-A');
    await git(first, 'commit', '-qm', '写计划');
    await env.boot();
    await git(env.main, 'merge', '-q', '--squash', 'one');
    await git(env.main, 'commit', '-qm', '合并');
    await git(env.main, 'worktree', 'remove', first);
    await git(env.main, 'branch', '-qD', 'one');
    assert.equal(await stat(first).then(() => true, () => false), false);
    const source = await treeOf(join(env.state, 'files', old.id));

    // 同仓库的新会话，新的工作树
    const second = await env.tree('two');
    env.enter('s2', second);
    const next = await hold(env, 's2', file);
    assert.notEqual(next.id, old.id);
    assert.deepEqual(await next.talk(), said, '批注都在');
    assert.deepEqual((await next.versions()).map((one) => one.version), kept.map((one) => one.version), '版本都在');
    assert.equal(await next.offered(), null, '自动接上了，不用再点');
    assert.equal(await readFile(join(second, file), 'utf8'), final);
    assert.equal(await git(second, 'status', '--porcelain'), '', '打开没有动工作树里的任何东西');
    assert.deepEqual(await treeOf(join(env.state, 'files', old.id)), source, '上一份一个字节不变');

    // 接着批、接着改、恢复旧版
    await next.reply(talk.id, '还差一句');
    await next.say('新会话里说的');
    await next.edit(words[3], '接着改的');
    await next.restore(kept.at(-2).version); // 最早的一条是打开时的样子
    const now = await readFile(join(second, file), 'utf8');
    assert.ok(now.includes(words[1]) && !now.includes('接着改的'), '恢复成第一次改过的样子');
    await next.restore(kept.at(-3).version); // 那一版里有大字段
    assert.ok((await readFile(join(second, file), 'utf8')).includes(LONG));
    const later = await next.talk();
    assert.deepEqual(later.map((one) => one.split('｜').length - 1), [3, 1, 1]);
    assert.deepEqual(await treeOf(join(env.state, 'files', old.id)), source, '之后也不动上一份');

    // 第二个会话也合并、收走；回到主目录里打开，三段的都在。接过来的不再送一次信。
    await git(second, 'commit', '-qam', '接着改');
    await env.boot();
    await git(env.main, 'merge', '-q', '--ff-only', 'two');
    await git(env.main, 'worktree', 'remove', second);
    env.enter('s3', env.main);
    const home = await hold(env, 's3', file);
    assert.deepEqual(await home.talk(), later);
    const homeVersions = (await home.versions()).map((one) => one.version);
assert.ok(kept.every((was) => homeVersions.includes(was.version)), '头一个会话里的版本也都在');
    assert.equal(await git(env.main, 'status', '--porcelain'), '');
    assert.deepEqual(env.told, [], '没有哪一步替人送过信');
    assert.deepEqual(await readdir(join(env.state, 'replaced')).catch(() => []), [], '都是刚登记的新的一份，没有换下来的');
  });
}

test('几个目录都开着：往前走的那一份能接，点了只换记录、字不动；两边各有各的，合并以后也不盖', async (t) => {
  const env = await world(t);
  const file = 'docs/发布计划.md';
  const { start, words } = FORMATS[file];
  await mkdir(join(env.main, 'docs'));
  await writeFile(join(env.main, file), start);
  await git(env.main, 'add', '-A');
  await git(env.main, 'commit', '-qm', '计划');
  const [first, second] = [await env.tree('one'), await env.tree('two')];
  env.enter('s0', env.main);
  env.enter('s1', first);
  env.enter('s2', second);
  await env.boot();
  const main = await hold(env, 's0', file);
  await main.say('主目录里说的');
  // 字和主目录一样：打开就接上
  const old = await hold(env, 's1', file);
  assert.deepEqual(await old.talk(), ['open｜主目录里说的']);
  await old.say('工作树里说的');
  await old.edit(words[0], words[1]);
  await git(first, 'commit', '-qam', '改');
  const both = ['open｜主目录里说的', 'open｜工作树里说的'];

  // 还没合并，另一个工作树里字是旧的，那边还开着：等人点
  const other = await hold(env, 's2', file);
  assert.deepEqual(await other.talk(), []);
  assert.equal((await other.offered()).threads, 2);
  await other.carry();
  assert.deepEqual(await other.talk(), both);
  assert.equal(await readFile(join(second, file), 'utf8'), start, '只接记录，字不动');
  assert.equal(await git(second, 'status', '--porcelain'), '');
  assert.equal(await other.offered(), null);

  // 主目录这期间又说了一句：合并以后字一样了，也不盖
  await main.say('主目录里又说的');
  await git(env.main, 'merge', '-q', '--ff-only', 'one');
  await env.boot();
  const again = await hold(env, 's0', file);
  assert.deepEqual(await again.talk(), ['open｜主目录里说的', 'open｜主目录里又说的']);
  assert.equal(await again.offered(), null);
  assert.deepEqual(await (await hold(env, 's1', file)).talk(), both, '工作树里的也还是自己的');
});

test('点之前面板、批注、走到第几版都读进过内存：点了以后全照接来的那一本，接着写也不混进旧的', async (t) => {
  const env = await world(t);
  const file = 'docs/发布计划.md';
  const { start, words } = FORMATS[file];
  await mkdir(join(env.main, 'docs'));
  await writeFile(join(env.main, file), start);
  await git(env.main, 'add', '-A');
  await git(env.main, 'commit', '-qm', '计划');
  const [first, second] = [await env.tree('one'), await env.tree('two')];
  env.enter('s1', first);
  env.enter('s2', second);
  await env.boot();
  const panels = async (one) => (await env.ask('GET', `/files/${one.id}/proposals`)).proposals.map((panel) => panel.title);
  const old = await hold(env, 's1', file);
  const talk = await old.say('松一点行不行'); // 不指着字的，账上不记跟到第几版
  await old.edit(words[0], words[1]);
  await env.tool(ARTIFACT_KIND, 'propose', { file, thread: talk.id, title: '松紧', compute: '() => []', controls: [{ id: 'gap', label: '间距', kind: 'slider', min: 0, max: 80, value: 24 }] }, 's1');
  assert.deepEqual(await panels(old), ['松紧']);

  const final = await readFile(join(first, file), 'utf8');

  // 另一个工作树里，文件在外面改过好多回：版本号走得比那一本远，批注和面板都读过（都是空的）。最后改成和那边一样，接上以后不会再出一版
  const next = await hold(env, 's2', file);
  for (let n = 1; n <= 8; n += 1) {
    await writeFile(join(second, file), n < 8 ? `${start}外面改 ${n}\n` : final);
    await plugin.buffer.snapshot(next.id, { checkDisk: true });
  }
  assert.ok(await plugin.buffer.version(next.id) >= 8);
  assert.deepEqual([await next.talk(), await panels(next)], [[], []]);

  await next.carry();
  assert.equal(await plugin.buffer.version(next.id), await plugin.buffer.version(old.id), '版本号照接来的那一本');
  assert.deepEqual([await next.talk(), await panels(next)], [['open｜松一点行不行｜松紧'], ['松紧']]);

  // 走到第几版还记着旧那本的话，新写的一条会以为后面几版都跟过了，停在原处
  const here = await readFile(join(second, file), 'utf8');
  const at = here.indexOf('先备份');
  const { thread } = await env.ask('POST', `/files/${next.id}/comments/create`, { anchor: '', label: '先备份', location: { text: makeAnchor(here, at, at + 3) }, text: '这里', session: 's2' });
  await next.edit('# 发布计划', '# 今年的发布计划');
  const placed = async () => (await next.threads()).find((one) => one.id === thread.id).location.text;
  assert.deepEqual([(await placed()).quote, (await placed()).start], ['先备份', at + 3]);
  // 面板接着能改，写进的是接来的那一本；换一个进程还在
  await env.tool(ARTIFACT_KIND, 'propose', { file, thread: talk.id, title: '再松一点', compute: '() => []', controls: [{ id: 'gap', label: '间距', kind: 'slider', min: 0, max: 80, value: 40 }] }, 's2');
  const now = await panels(next);
  assert.ok(now.includes('再松一点'));
  await env.boot();
  assert.deepEqual(await panels(next), now);
  assert.deepEqual(await panels(old), ['松紧'], '那边的不变');
});

test('重启以后页面先读批注和面板、再载入文件：载入时接上了，先读到的空的不算数', async (t) => {
  const env = await world(t);
  const file = 'docs/发布计划.md';
  const { start, words } = FORMATS[file];
  await mkdir(join(env.main, 'docs'));
  await writeFile(join(env.main, file), start);
  await git(env.main, 'add', '-A');
  await git(env.main, 'commit', '-qm', '计划');
  const first = await env.tree('one');
  env.enter('s0', env.main);
  env.enter('s1', first);
  await env.boot();
  const main = await hold(env, 's0', file); // 登记过，什么也没做
  const old = await hold(env, 's1', file);
  const talk = await old.say('松一点行不行');
  await old.edit(words[0], words[1]);
  await env.tool(ARTIFACT_KIND, 'propose', { file, thread: talk.id, title: '松紧', compute: '() => []', controls: [{ id: 'gap', label: '间距', kind: 'slider', min: 0, max: 80, value: 24 }] }, 's1');
  const said = await old.talk();
  await git(first, 'commit', '-qam', '改');
  await env.boot();
  await git(env.main, 'merge', '-q', '--ff-only', 'one');
  const panels = async () => (await env.ask('GET', `/files/${main.id}/proposals`)).proposals.map((panel) => panel.title);
  assert.deepEqual([await main.talk(), await panels(), plugin.buffer.loaded()], [[], [], []]);
  await env.ask('GET', `/files/${main.id}/snapshot`);
  assert.deepEqual([await main.talk(), await panels()], [said, ['松紧']]);
});
