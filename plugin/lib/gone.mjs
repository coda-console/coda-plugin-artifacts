// 一份文件登记时的工作目录，是不是真的收走了（docs/module-api.md 第 19 节）。找回的倒计时和清理只问这里的 takenAway，别处不自己判。
//
// 光看路径不在了不够：目录改了名、挪了地方，或那块盘没挂上，原来的路径也是 ENOENT，里面的文件其实还活着。所以三样都没了才算：
// 1. 路径；2. 仓库里给这个工作树的登记（.git/worktrees/<名字>）；3. 目录的 inode（改名、挪地方都不变，macOS 能直接拿它问还在不在）。
// 拿不准的（不是工作树、不在同一块盘、旧登记、不是 macOS、一时读不出）一律回答没有收走。
import { access, readFile, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

/** 按 inode 找东西的地方，只有 macOS 有：/.vol/<盘号>/<inode>。 */
const BY_INODE = '/.vol';

const isText = (value) => typeof value === 'string' && value !== '';
/** 只有 ENOENT 算没了。没权限、读不到的抛出去。 */
const missing = (path) => stat(path).then(() => false, (error) => (error.code === 'ENOENT' ? true : Promise.reject(error)));

/** 登记时记下的三样：{ entry（仓库里的登记在哪）, inode（目录的）, home（状态目录的 inode） }。记不全（不是工作树的根、和状态目录不在同一块盘）回答 null。 */
export async function seatOf(state, checkout) {
  try {
    const link = join(checkout, '.git');
    if (!(await stat(link)).isFile()) return null; // 命名管道会一直等
    const said = /^gitdir: (.+?)\s*$/.exec(await readFile(link, 'utf8'));
    const entry = said && resolve(checkout, said[1]);
    if (!entry || basename(dirname(entry)) !== 'worktrees') return null; // 子模块的 .git 也是个小文件
    await access(join(entry, 'commondir'));
    const [dir, home] = await Promise.all([checkout, state].map((path) => stat(path, { bigint: true })));
    return dir.dev === home.dev ? { entry, inode: String(dir.ino), home: String(home.ino) } : null;
  } catch {
    return null;
  }
}

/**
 * 再打开一次，记号该记成什么。`before`：上次记下的，没有这一项是 undefined；`now`：这次的。
 * 不是同一个目录了（原来那个挪走了、原处又建了一个），就说不准记录是哪一个的：记成 null，以后一直是 null。
 */
export const seatAfter = (before, now) => (before === undefined || (before && now && before.inode === now.inode && before.home === now.home) ? now : null);

/** `meta`（登记信息）的工作目录真的收走了没有。 */
export async function takenAway(state, { checkout, seat }) {
  if (![seat?.entry, seat?.inode, seat?.home].every(isText)) return false;
  try {
    if (!(await missing(checkout)) || !(await missing(seat.entry))) return false;
    // 先拿状态目录自己问一次：盘号用现在的（重启后会变）；和登记时不是同一个（整机搬过家）、按 inode 问不到（不是 macOS）的，下面那一问不算数。
    const home = await stat(state, { bigint: true });
    if (String(home.ino) !== seat.home || (await stat(`${BY_INODE}/${home.dev}/${home.ino}`, { bigint: true })).ino !== home.ino) return false;
    return await missing(`${BY_INODE}/${home.dev}/${seat.inode}`);
  } catch {
    return false;
  }
}
