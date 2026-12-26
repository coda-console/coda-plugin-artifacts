// 「找回」的随机场地：真的缓冲层、批注、状态目录，几个会话的工作目录随手建、归档，互相接来接去、放回、提交、从外面改。
// 守一条：没列出来的，沿着「谁装着它」总能走到一份列着的，或者现在打得开的。谁装着谁不问产品，自己拿盘上的记录比。
// 仓库是摆出来的样子（.git 里的几个小文件），git 的回答由场地给：一轮只要零点几秒。
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, realpath, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { createBuffer } from '../../plugin/lib/buffer.mjs';
import { createComments } from '../../plugin/lib/comments.mjs';
import { fileIdOf } from '../../plugin/lib/files.mjs';
import { createLost } from '../../plugin/lib/lost.mjs';
import { mockCoda, readLines, tempDir, workspaceOf } from './mock-coda.mjs';
import { random } from './random.mjs';

const DAY = 86_400_000;
const PATHS = ['a.md', 'a.md', 'docs/b.md'];
const TEXTS = ['# 一份\n\n先备份。\n', '# 一份\n\n先备份。\n', '# 另一份\n', ''];
const WEIGHTS = { tree: 9, copy: 14, open: 3, say: 7, write: 5, outside: 4, back: 9, commit: 3, forget: 3, archive: 11, drop: 1, elsewhere: 1, again: 1, wait: 5 };
const KINDS = Object.entries(WEIGHTS).flatMap(([kind, n]) => Array(n).fill(kind));
const json = (path) => readFile(path, 'utf8').then(JSON.parse, () => null);

/** 跑一轮：`seed` 定全部经过。回答这一轮看了几份没列的、各因为什么；不守规矩的抛出，带着经过。 */
export async function lostRound(seed, { steps = 45 } = {}) {
  const r = random(seed);
  const [root, state] = [await tempDir('lost-ws-'), await tempDir('lost-state-')];
  const main = join(root, 'main');
  await mkdir(join(main, '.git/worktrees'), { recursive: true });
  const threads = { now: workspaceOf(main) };
  const live = new Set(['now']);
  const committed = new Set(); // 提交过的路径
  const counts = { 列着: 0, 装在打得开的里: 0, 装在列着的里: 0, 提交过: 0, 到期: 0, 空的: 0, 放回: 0, 清掉: 0 };
  const trail = [];
  let now = Date.UTC(2026, 0, 10);
  let tag = 0;
  let buffer;
  let comments;
  let lost;
  const git = async (_cwd, args) => ({ out: args.includes('log') ? [...committed].map((path) => `:000000 100644 0000000 1111111 A\0${path}\0`).join('') : '\n' });
  const boot = async () => {
    await buffer?.close();
    const { host } = mockCoda({ state, threads });
    buffer = createBuffer({ host, state, writeDelayMs: 1, watchDelayMs: 1, idleMs: 60_000 });
    comments = createComments({ host, state, buffer });
    lost = createLost({ host, state, buffer, now: () => now, git });
  };
  const fileOf = (session, path) => join(threads[session].path, path);
  const open = (session, path) => buffer.open({ session, path, only: undefined });
  const put = async (session, path, text) => {
    await mkdir(dirname(fileOf(session, path)), { recursive: true });
    await writeFile(fileOf(session, path), text);
    return open(session, path); // 打开时认出外面写过的
  };
  const settle = async () => {
    for (const id of buffer.loaded()) await buffer.flush(id);
  };
  const appear = async (name) => {
    const [dir, entry] = [join(root, name), join(main, '.git/worktrees', name)];
    await mkdir(entry, { recursive: true });
    await writeFile(join(entry, 'commondir'), '../..\n');
    await mkdir(dir);
    await writeFile(join(dir, '.git'), `gitdir: ${entry}\n`);
    threads[name] = workspaceOf(dir);
    live.add(name);
  };
  /** 现在看得见的文件：[会话, 路径]。 */
  const seen = async () => (await Promise.all([...live].map(async (session) => (await readdir(threads[session].path, { recursive: true })).filter((path) => path.endsWith('.md')).map((path) => [session, path])))).flat().sort();

  /** 盘上的一份：里面有哪几批改动、哪几句批注，最后是什么样子。 */
  async function recordOf(id) {
    const dir = join(state, 'files', id);
    const [meta, ledger, lines] = [await json(join(dir, 'meta.json')), await json(join(dir, 'comments.json')), await readLines(join(dir, 'ops.jsonl')).catch(() => [])];
    const entries = lines.filter((line) => line.v && line.path);
    const has = new Set([...entries.map((line) => line.b), ...(ledger?.threads ?? []).flatMap((thread) => thread.messages.map((one) => one.id))]);
    return { id, meta, has, worth: Boolean(ledger?.threads.length) || entries.some((line) => line.actor !== 'external'), blank: !String(entries.at(-1)?.after?.text ?? '').trim(), any: entries.length > 0 };
  }
  const opens = async ({ meta }) => {
    const real = await realpath(join(meta.checkout, meta.path)).catch(() => null);
    return real !== null && relative(meta.checkout, real) === meta.path && (await stat(real)).isFile();
  };

  async function look(session) {
    await settle();
    await lost.settled();
    const ids = await readdir(join(state, 'files')).catch(() => []);
    const all = (await Promise.all(ids.map(recordOf))).filter((one) => one.meta && one.any);
    const { files, total } = await lost.list(session);
    assert.equal(files.length, total);
    const shown = new Set(files.map((one) => one.id));
    counts.列着 += shown.size;
    for (const one of all) {
      if (shown.has(one.id) || await stat(one.meta.checkout).then(() => true, () => false)) continue;
      if (committed.has(one.meta.path)) counts.提交过 += 1;
      else if (now >= Date.parse(one.meta.goneSince) + 30 * DAY) counts.到期 += 1;
      else if (!one.worth && one.blank) counts.空的 += 1;
      else {
        // 装着它的，再装着那一份的……一层层走出去
        const reached = new Set([one]);
        let end = null;
        for (const at of reached) {
          if (at !== one) end = await opens(at) ? '装在打得开的里' : shown.has(at.id) ? '装在列着的里' : null;
          if (end) break;
          for (const other of all) if (other.meta.path.endsWith('.md') && [...at.has].every((part) => other.has.has(part))) reached.add(other);
        }
        assert.ok(end, `${relative(root, one.meta.checkout)}/${one.meta.path}（${one.id}）没列，也走不到一份列着的、打得开的`);
        counts[end] += 1;
      }
    }
    await lost.settled();
    counts.清掉 += all.length - (await readdir(join(state, 'files')).catch(() => [])).filter((id) => all.some((one) => one.id === id)).length;
    return { files, all };
  }

  const acts = {
    async tree() {
      if (live.size < 5) await appear(`t${tag += 1}`);
    },
    /** 把一份原样拷到另一个工作目录里打开：多半自动接上。 */
    async copy() {
      const files = await seen();
      if (files.length === 0) return put(r.pick([...live]), r.pick(PATHS), r.pick(TEXTS));
      const [from, path] = r.pick(files);
      await settle();
      const empty = [...live].filter((session) => !files.some(([one, at]) => one === session && at === path)); // 多半挑还没有它的
      return put(r.pick(empty.length > 0 && r.int(4) > 0 ? empty : [...live]), path, await readFile(fileOf(from, path), 'utf8'));
    },
    open: () => put(r.pick([...live]), r.pick(PATHS), r.pick(TEXTS)),
    async say() {
      const files = await seen();
      if (files.length === 0) return;
      const [session, path] = r.pick(files);
      const { id } = await open(session, path);
      await comments.create(id, { anchor: '', label: '一处', location: { note: tag += 1 }, text: `第 ${tag} 句`, session });
    },
    async write() {
      const files = await seen();
      if (files.length === 0) return;
      const [session, path] = r.pick(files);
      const { id } = await open(session, path);
      const doc = (await buffer.snapshot(id)).documents.find((one) => one.path === 'text/body');
      await buffer.write(id, [{ op: 'set', path: doc.path, data: { ...doc.data, text: `${doc.data.text}\n第 ${tag += 1} 处\n` } }], { actor: 'agent', session });
    },
    async outside() {
      const files = await seen();
      if (files.length === 0) return;
      await settle();
      const [session, path] = r.pick(files);
      await put(session, path, r.int(5) === 0 ? '' : `# 外面改的 ${tag += 1}\n`);
    },
    async back() {
      const session = r.pick([...live]);
      const { files, all } = await look(session);
      const gone = r.int(4) === 0 ? all.filter((one) => !live.has(relative(root, one.meta.checkout))).map((one) => one.id) : files.map((one) => one.id); // 有时点的是没列的
      if (gone.length === 0) return;
      const id = r.pick(gone);
      const answer = await lost.putBack({ session, id, rename: r.int(2) === 0 }).catch((error) => {
        if (!['conflict', 'outside_workspace'].includes(error.code)) throw error;
        return {};
      });
      if (!answer.path) return;
      counts.放回 += 1;
      await settle();
      const [one, here] = [await recordOf(id), await recordOf(fileIdOf(threads[session].path, answer.path))];
      assert.ok(await opens(here), `放在 ${answer.path}，却打不开`);
      assert.ok([...one.has].every((part) => here.has.has(part)), `放在 ${answer.path} 的那份里东西不全`);
    },
    async commit() {
      const files = await seen();
      const renamed = files.filter(([, path]) => / \d+\.md$/.test(path)); // 多半提交换了名字放回来的
      if (files.length > 0) committed.add(r.pick(renamed.length > 0 && r.int(4) > 0 ? renamed : files)[1]);
    },
    /** 提交过它的那个分支没合并就删了。 */
    async forget() {
      if (committed.size > 0) committed.delete(r.pick([...committed]));
    },
    async archive() {
      const names = [...live].filter((name) => name !== 'now');
      if (names.length === 0) return;
      const name = r.pick(names);
      await settle();
      await boot();
      await rm(threads[name].path, { recursive: true });
      await rm(join(main, '.git/worktrees', name), { recursive: true });
      live.delete(name);
    },
    async drop() {
      const files = await seen();
      if (files.length === 0) return;
      await settle();
      await boot();
      await rm(fileOf(...r.pick(files)));
    },
    /** 文件、或装着它的文件夹挪到了工作目录外面，原处是个通过去的链接：那一份打不开了。 */
    async elsewhere() {
      const files = await seen();
      if (files.length === 0) return;
      const [session, path] = r.pick(files);
      const at = fileOf(session, path.split('/')[0]);
      await settle();
      await boot();
      const outside = join(root, `外面 ${tag += 1}`);
      await rename(at, outside);
      await symlink(outside, at);
    },
    /** 收走了的目录，原处又建一个。 */
    async again() {
      const names = Object.keys(threads).filter((name) => !live.has(name));
      if (names.length > 0) await appear(r.pick(names));
    },
    async wait() {
      now += (3 + r.int(25)) * DAY;
    },
  };

  await boot();
  try {
    for (let n = 0; n < steps; n += 1) {
      const kind = r.pick(KINDS);
      trail.push(kind);
      await acts[kind]().catch((error) => {
        if (error.code !== 'outside_workspace') throw error; // 碰到了通到外面的链接
      });
      if (r.int(3) === 0) await look(r.pick([...live]));
    }
    for (const session of live) await look(session);
    return counts;
  } catch (error) {
    throw new Error(`种子 ${seed}，第 ${trail.length} 步：${error.message}\n经过：${trail.join(' ')}`, { cause: error });
  } finally {
    await lost.settled();
    await buffer.close();
  }
}
