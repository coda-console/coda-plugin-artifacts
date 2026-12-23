// 工作目录里有哪些能打开的文件（boards 服务的 /files）：各种格式一起列（适配器标了 unlisted 的除外），最近改过的在前，能按名字和路径搜。
// - 目录在 git 仓库里时问 git（ls-files）：跟踪着的，加上没跟踪也没被忽略的；没有深度限制。里头套着的仓库、子模块各问各的。
// - 不在仓库里、或 git 用不了时自己一层一层扫，最深 MAX_DEPTH 层，最多看 maxEntries 个目录项（大目录里列一次的开销有上限），浅的先扫。
// - 两种办法都不进点开头的目录和装依赖的目录（仓库里跟踪着的 vendor/ 也不列），不跟随链接。
import { execFile } from 'node:child_process';
import { access, lstat, readdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { BufferError } from './errors.mjs';
import { formatFor } from './formats/index.mjs';

const MAX_FILES = 50; // 一次最多回答这么多个：首页只列最近的一批，其余靠搜
const MAX_DEPTH = 6;
const MAX_ENTRIES = 20_000;
const MAX_STATS = 20_000; // 对得上的文件再多也只看这么多个的修改时间
const GIT_LIMITS = { timeout: 10_000, maxBuffer: 64 * 1024 * 1024 };
/** 装依赖的目录：里面的文件不是这个项目的人写的。 */
const DEPENDENCY_DIRS = new Set(['node_modules', 'vendor', 'bower_components', 'Pods', 'venv', '__pycache__']);

const enters = (name) => !name.startsWith('.') && !DEPENDENCY_DIRS.has(name);
const exists = (path) => access(path).then(() => true, () => false);

/** 跑一条只读的 git 命令，回答 { out, err }；退出码不为 0、超时、没有 git 都抛错。fsmonitor 是仓库配置里能写成任意命令的一项，关掉。 */
const git = (cwd, args) => new Promise((resolve, reject) => {
  execFile('git', ['-c', 'core.fsmonitor=false', ...args], { cwd, ...GIT_LIMITS, env: { ...process.env, LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0' } }, (error, out, err) => (error ? reject(error) : resolve({ out, err })));
});

/** `checkout` 是不是归某个仓库管。自己没有 .git 时往上找；上面那个仓库忽略了它（人专门打开了一个被忽略的目录）就不算，不然什么都列不出来。 */
async function inRepository(checkout) {
  if (await exists(join(checkout, '.git'))) return true;
  for (let dir = dirname(checkout); ; dir = dirname(dir)) {
    if (await exists(join(dir, '.git'))) return git(dirname(checkout), ['check-ignore', '-q', '--no-index', '--', basename(checkout)]).then(() => false, ({ code }) => code === 1);
    if (dir === dirname(dir)) return false;
  }
}

/** `dir` 里归 git 管的：{ paths, nested（套着的仓库、子模块）, skipped（读不了的目录有几个） }，路径都相对 `dir`。 */
async function gitFiles(dir) {
  const [cached, others] = await Promise.all([git(dir, ['ls-files', '-z', '--stage']), git(dir, ['ls-files', '-z', '--others', '--exclude-standard'])]);
  const [paths, nested] = [new Set(), new Set()]; // 合并到一半时同一个文件有好几行
  for (const line of cached.out.split('\0')) {
    if (line) (line.startsWith('160000 ') ? nested : paths).add(line.slice(line.indexOf('\t') + 1));
  }
  for (const path of others.out.split('\0')) {
    if (path.endsWith('/')) nested.add(path.slice(0, -1));
    else if (path) paths.add(path);
  }
  return { paths, nested, skipped: others.err.split('could not open directory').length - 1 };
}

/** 工作目录里全部能打开的文件的路径。 */
async function scan(checkout, maxEntries) {
  const paths = [];
  let truncated = false, skipped = 0, seen = 0;
  const take = (path) => {
    const format = formatFor(path);
    if (format && !format.unlisted) paths.push(path);
  };
  let level = [{ rel: '', repository: await inRepository(checkout) }];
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
      const listed = repository || entries.some((entry) => entry.name === '.git') ? await gitFiles(join(checkout, rel)).catch(() => null) : null;
      if (listed) {
        const reachable = (path) => path.split('/').slice(0, -1).every(enters);
        for (const path of listed.paths) if (reachable(path)) take(of(path));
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
  return { paths, truncated, skipped };
}

// macOS 上的文件名可能是拆开的写法（NFD），打字打出来的是合起来的。
const folded = (text) => text.normalize('NFC').toLowerCase();

/**
 * 工作目录里能打开的文件，最近改过的在前，最多 `limit` 个：{ files: [{ path, modifiedAt }], truncated?, skipped? }。
 * `query`：空格隔开的几个词都要在路径里（不分大小写），文件名里就全有的排在前面。
 * 对得上的比 `limit` 多、或没扫完，带 truncated；有读不了的子目录，skipped 是几个。
 */
export async function findFiles(checkout, { query = '', limit = MAX_FILES, maxEntries = MAX_ENTRIES } = {}) {
  const { paths, truncated, skipped } = await scan(checkout, maxEntries);
  const words = folded(query).split(/\s+/).filter(Boolean);
  const has = (text) => words.every((word) => folded(text).includes(word));
  const matches = paths.filter(has);
  // 刚列出来又没了的、跟踪着却已经删了的、链接都不列。
  const stats = await Promise.all(matches.slice(0, MAX_STATS).map((path) => lstat(join(checkout, path)).then((one) => one.isFile() && { path, mtime: one.mtime, named: has(path.split('/').at(-1)) }, () => null)));
  const found = stats.filter(Boolean).sort((a, b) => b.named - a.named || b.mtime - a.mtime || a.path.localeCompare(b.path));
  const files = found.slice(0, limit).map(({ path, mtime }) => ({ path, modifiedAt: mtime.toISOString() }));
  return { files, ...((truncated || matches.length > MAX_STATS || found.length > limit) && { truncated: true }), ...(skipped && { skipped }) };
}
