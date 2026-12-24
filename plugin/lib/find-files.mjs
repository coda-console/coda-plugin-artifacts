// 工作目录里有哪些能打开的文件（boards 服务的 /files）：各种格式一起列，最近改过的在前，能按名字和路径搜。
// - 目录在 git 仓库里时问 git（ls-files）：跟踪着的，加上没跟踪也没被忽略的；没有深度限制。里头套着的仓库、子模块各问各的。
// - 不在仓库里、或 git 用不了时自己一层一层扫，最深 MAX_DEPTH 层，最多看 maxEntries 个目录项（大目录里列一次的开销有上限），浅的先扫。
// 「全部文件」这一页用 listFiles：同一套扫法，另加忽略清单里单独写的文件（整个被忽略的目录不进去看），时间用最后一次提交的。
// - 两种办法都不进点开头的目录和装依赖的目录（仓库里跟踪着的 vendor/ 也不列），不跟随链接。
import { execFile } from 'node:child_process';
import { access, lstat, readdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { BufferError } from './errors.mjs';
import { allFormats, formatFor } from './formats/index.mjs';
import { folded } from './names.mjs';

const MAX_FILES = 50; // 一次最多回答这么多个：首页只列最近的一批，其余靠搜
const MAX_DEPTH = 6;
const MAX_ENTRIES = 20_000;
const MAX_STATS = 20_000; // 对得上的文件再多也只看这么多个的修改时间
const MAX_COMMITS = 2000; // 提交时间只往回看这么多次
const MAX_REPOSITORIES = 20; // 套着很多仓库时，只给先扫到的这么多个问提交时间
const MAX_LOGS = 50; // 记住这么多个仓库翻过的提交记录
const COMMIT_TIMES_MS = 100; // 从开始列算起，提交时间最多等这么久；没赶上的在后面跑完，下次用
const GIT_LIMITS = { timeout: 10_000, maxBuffer: 64 * 1024 * 1024 };
/** 装依赖的目录：里面的文件不是这个项目的人写的。 */
const DEPENDENCY_DIRS = new Set(['node_modules', 'vendor', 'bower_components', 'Pods', 'venv', '__pycache__']);

const enters = (name) => !name.startsWith('.') && !DEPENDENCY_DIRS.has(name);
const exists = (path) => access(path).then(() => true, () => false);

/** 跑一条只读的 git 命令，回答 { out, err }；退出码不为 0、超时、被 `signal` 中止、没有 git 都抛错。fsmonitor 是仓库配置里能写成任意命令的一项，关掉。 */
export const runGit = (cwd, args, { signal } = {}) => new Promise((resolve, reject) => {
  execFile('git', ['-c', 'core.fsmonitor=false', ...args], { cwd, signal, ...GIT_LIMITS, env: { ...process.env, LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0' } }, (error, out, err) => (error ? reject(error) : resolve({ out, err })));
});

/** `checkout` 是不是归某个仓库管。自己没有 .git 时往上找；上面那个仓库忽略了它（人专门打开了一个被忽略的目录）就不算，不然什么都列不出来。 */
async function inRepository(checkout, git) {
  if (await exists(join(checkout, '.git'))) return true;
  for (let dir = dirname(checkout); ; dir = dirname(dir)) {
    if (await exists(join(dir, '.git'))) return git(dirname(checkout), ['check-ignore', '-q', '--no-index', '--', basename(checkout)]).then(() => false, ({ code }) => code === 1);
    if (dir === dirname(dir)) return false;
  }
}

/**
 * `dir` 里归 git 管的：{ tracked, others（没跟踪的）, nested（套着的仓库、子模块）, skipped（读不了的目录有几个） }，路径都相对 `dir`。
 * `ignored`：others 里另加单独被忽略的文件。`--directory` 让整个被忽略的目录只报一个目录名（末尾带 /），不进去看。
 */
async function gitFiles(dir, git, ignored) {
  const [cached, untracked, kept] = await Promise.all([
    git(dir, ['ls-files', '-z', '--stage']),
    git(dir, ['ls-files', '-z', '--others', '--exclude-standard']),
    ignored ? git(dir, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory']).catch(() => ({ out: '' })) : { out: '' },
  ]);
  const [tracked, others, nested] = [new Set(), new Set(), new Set()]; // 合并到一半时同一个文件有好几行
  for (const line of cached.out.split('\0')) {
    if (line) (line.startsWith('160000 ') ? nested : tracked).add(line.slice(line.indexOf('\t') + 1));
  }
  for (const path of untracked.out.split('\0')) {
    if (path.endsWith('/')) nested.add(path.slice(0, -1));
    else if (path) others.add(path);
  }
  for (const path of kept.out.split('\0')) if (path && !path.endsWith('/')) others.add(path);
  return { tracked, others, nested, skipped: untracked.err.split('could not open directory').length - 1 };
}

const patterns = () => allFormats().flatMap((format) => format.extensions).map((extension) => `*${extension}`);

/** 最近 MAX_COMMITS 次碰过这些文件的提交：{ last（路径 → 最后一次的时间）, oldest（看到的最老一次） }，oldest 只在没看完时有。 */
async function readLog(dir, git) {
  const { out } = await git(dir, ['log', '-n', String(MAX_COMMITS), '--no-show-signature', '--format=%x01%ct', '--name-only', '--no-renames', '--relative', '-z', '--', ...patterns()]);
  const last = new Map();
  let at = 0, commits = 0;
  for (const part of out.split('\0')) {
    const path = part.replace(/^\n/, '');
    if (/^\x01\d+$/.test(path)) {
      at = Number(path.slice(1)) * 1000;
      commits++;
    } else if (path && !last.has(path)) last.set(path, at);
  }
  return { last, oldest: commits < MAX_COMMITS ? null : at };
}

// 提交没变，翻提交记录的结果就不变：按仓库记住，没赶上这一次的，下一次就有。按 git 分开只是为了测试里换掉它时不串。
const logs = new WeakMap();
function logOf(dir, head, git) {
  const kept = logs.get(git) ?? logs.set(git, new Map()).get(git);
  const stamp = `${head} ${patterns()}`;
  if (kept.get(dir)?.stamp !== stamp) {
    const entry = { stamp, log: readLog(dir, git) };
    entry.log.catch(() => kept.get(dir) === entry && kept.delete(dir));
    kept.delete(dir);
    kept.set(dir, entry);
    if (kept.size > MAX_LOGS) kept.delete(kept.keys().next().value);
  }
  return kept.get(dir).log;
}

/**
 * `dir` 这个仓库里各文件最后一次提交的时间（毫秒）：回答 of(path, mtime)。有没提交的改动的用文件时间。
 * 看不到那么远的只知道不晚于看到的最老一次，不能用文件时间：刚克隆下来的仓库里那是克隆的时候，老文件会全跑到最前面。
 */
async function commitTimes(dir, git, signal) {
  const [{ last, oldest }, changed] = await Promise.all([
    git(dir, ['rev-parse', 'HEAD'], { signal }).then(({ out }) => logOf(dir, out.trim(), git)),
    git(dir, ['diff', '--name-only', '--no-renames', '--no-ext-diff', '--ignore-submodules', '--relative', '-z', 'HEAD', '--', ...patterns()], { signal }),
  ]);
  const dirty = new Set(changed.out.split('\0'));
  return (path, mtime) => (dirty.has(path) ? mtime : last.get(path) ?? (oldest === null ? mtime : Math.min(mtime, oldest)));
}

/**
 * 工作目录里全部能打开的文件：{ paths, truncated, skipped, times }。
 * `ignored`：连单独被忽略的文件一起列；`signal` 给了就同时去问提交时间，times 是每个仓库一个 { rel, tracked, of（Promise，问不到为 null） }。
 */
async function scan(checkout, { maxEntries, ignored = false, signal, git }) {
  const paths = [];
  const times = [];
  let truncated = false, skipped = 0, seen = 0;
  const take = (path) => formatFor(path) && paths.push(path);
  let level = [{ rel: '', repository: await inRepository(checkout, git) }];
  for (let depth = 0; level.length > 0 && !truncated; depth++) {
    const below = [];
    for (const { rel, repository } of level) {
      const of = (name) => (rel ? `${rel}/${name}` : name);
      let entries;
      try {
        entries = await readdir(join(checkout, rel), { withFileTypes: true });
      } catch (error) {
        if (!rel) throw new BufferError('unavailable', `无法读取工作目录（${error.code ?? error.message}）`);
        skipped++;
        continue;
      }
      let listed = null;
      if (repository || entries.some((entry) => entry.name === '.git')) {
        const dir = join(checkout, rel);
        const asked = signal && times.length < MAX_REPOSITORIES ? commitTimes(dir, git, signal).catch(() => null) : null;
        listed = await gitFiles(dir, git, ignored).catch(() => null);
        if (listed && asked) times.push({ rel, tracked: listed.tracked, of: asked });
      }
      if (listed) {
        const reachable = (path) => path.split('/').slice(0, -1).every(enters);
        for (const path of new Set([...listed.tracked, ...listed.others])) if (reachable(path)) take(of(path));
        for (const path of listed.nested) if (reachable(`${path}/`)) below.push({ rel: of(path), repository: false });
        skipped += listed.skipped;
        continue;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      if (entries.length > maxEntries - seen) {
        entries = entries.slice(0, maxEntries - seen);
        truncated = true;
      }
      seen += entries.length;
      for (const entry of entries) {
        if (entry.isFile()) take(of(entry.name));
        else if (entry.isDirectory() && depth < MAX_DEPTH && enters(entry.name)) below.push({ rel: of(entry.name), repository: false });
      }
      if (truncated) break;
    }
    level = below;
  }
  return { paths, truncated, skipped, times };
}

/** 看一眼每个文件：刚列出来又没了的、跟踪着却已经删了的、链接都不要。 */
const statAll = async (checkout, paths) => (await Promise.all(paths.slice(0, MAX_STATS).map((path) => lstat(join(checkout, path)).then((one) => one.isFile() && { path, mtime: one.mtimeMs, size: one.size }, () => null)))).filter(Boolean);

/**
 * 工作目录里能打开的文件，最近改过的在前，最多 `limit` 个：{ files: [{ path, modifiedAt }], truncated?, skipped? }。
 * `query`：空格隔开的几个词都要在路径里（不分大小写），文件名里就全有的排在前面。
 * 对得上的比 `limit` 多、或没扫完，带 truncated；有读不了的子目录，skipped 是几个。
 */
export async function findFiles(checkout, { query = '', limit = MAX_FILES, maxEntries = MAX_ENTRIES } = {}) {
  const { paths, truncated, skipped } = await scan(checkout, { maxEntries, git: runGit });
  const words = folded(query).split(/\s+/).filter(Boolean);
  const has = (text) => words.every((word) => folded(text).includes(word));
  const matches = paths.filter(has);
  const found = (await statAll(checkout, matches)).map((one) => ({ ...one, named: has(one.path.split('/').at(-1)) }))
    .sort((a, b) => b.named - a.named || b.mtime - a.mtime || a.path.localeCompare(b.path));
  const files = found.slice(0, limit).map(({ path, mtime }) => ({ path, modifiedAt: new Date(mtime).toISOString() }));
  return { files, ...((truncated || matches.length > MAX_STATS || found.length > limit) && { truncated: true }), ...(skipped && { skipped }) };
}

/**
 * 「全部文件」这一页要的整份清单，不排序不截断：{ files: [{ path, mtime, size, at }], truncated?, skipped? }，时间都是毫秒。
 * `at`：没有未提交改动的文件是最后一次提交的时间，别的是文件时间。问提交时间到了 `commitTimesMs` 还没回答，那个仓库的整批用文件时间：列表不等它；翻提交记录的接着跑完，下一次列就有。
 */
export async function listFiles(checkout, { maxEntries = MAX_ENTRIES, commitTimesMs = COMMIT_TIMES_MS, git = runGit } = {}) {
  const late = new AbortController();
  let expired;
  const deadline = new Promise((resolve) => {
    expired = setTimeout(() => {
      late.abort();
      resolve(null);
    }, commitTimesMs);
  });
  try {
    const { paths, truncated, skipped, times } = await scan(checkout, { maxEntries, ignored: true, signal: late.signal, git });
    const [files, ...known] = await Promise.all([statAll(checkout, paths), ...times.map(async ({ rel, tracked, of }) => ({ prefix: rel && `${rel}/`, tracked, of: await Promise.race([of, deadline]) }))]);
    const atOf = ({ path, mtime }) => {
      // 套着的仓库在后面，取最里面的那一个。
      const repository = known.findLast(({ prefix, tracked }) => path.startsWith(prefix) && tracked.has(path.slice(prefix.length)));
      return repository?.of?.(path.slice(repository.prefix.length), mtime) ?? mtime;
    };
    return { files: files.map((file) => ({ ...file, at: atOf(file) })), ...((truncated || paths.length > MAX_STATS) && { truncated: true }), ...(skipped && { skipped }) };
  } finally {
    clearTimeout(expired);
    late.abort();
  }
}
