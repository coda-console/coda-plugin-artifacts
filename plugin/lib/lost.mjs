// 找回：没提交就归档的文件（docs/module-api.md 第 19 节）。同一个项目里，原来的工作目录没了、Git 里又从来没有过的，记录里还有它最后的样子：
// 列出来，能放回来；真的收走了的满 30 天清掉。放回来的批注和版本靠 carry.mjs 接上。
//
// - 有东西的一份不列，唯一的理由是装着它的那一份（within）这次自己也列着，或者那份文件现在就打得开。拿不准的一律列。
// - 清的只是插件自己的记录，不碰工作目录里的文件。
// - 原来的目录是不是真的收走了只问 gone.mjs；它说不准的只列、能放回，不起算、不清。
// - 接走、放回来、清掉按记录排同一个队（turns.mjs 的 inLine）；轮到清时重新核对一遍，先改名挪走再删。
import { randomBytes } from 'node:crypto';
import { lstat, mkdir, readdir, realpath, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { forgetLinks } from './blobs.mjs';
import { each, hasOwn, marksOf, passes, readBook, worth } from './carry.mjs';
import { BufferError } from './errors.mjs';
import { fileAt, fileDir, fileIdOf, inside, readMeta, registerFile, workspaceOf, writeMeta } from './files.mjs';
import { runGit } from './find-files.mjs';
import { formatFor, formatOf } from './formats/index.mjs';
import { takenAway } from './gone.mjs';
import { forgetHistory, stateAt } from './history.mjs';
import { placeNew } from './home.mjs';
import { stemOf } from './names.mjs';
import { inLine, swapIn, writeIn } from './turns.mjs';

const DAY = 86_400_000;
/** 从头一次发现目录收走了那天起，留这么多天。 */
export const KEEP_DAYS = 30;
/** 要清的先挪到这里再删；在里面的都是定了要清的，断在半路下次接着删。 */
export const REMOVING_DIR = 'removing';
const SHOWN = 50;
const NAMES = 1000; // 换名字最多数到这里
const PATHS_AT_ONCE = 200; // 一条 git 命令问这么多个路径

const absent = (error) => (error.code === 'ENOENT' ? null : Promise.reject(error));
const isGone = (path) => stat(path).then(() => false, (error) => error.code === 'ENOENT');
const nfc = (path) => path.normalize('NFC');
const noFolder = (error) => Promise.reject(new BufferError('unavailable', `原来的文件夹建不了（${error.code ?? error.message}）`));

// 仓库或人自己的设置会改 git log 的回答：头一次提交不给看、合并换个写法、路径从子目录数。都定死。
const PLAIN_LOG = ['log.showRoot=true', 'log.diffMerges=separate', 'diff.relative=false'].flatMap((one) => ['-c', one]);

/** `git log --raw -z` 里的路径。一项是两段：以 `:` 开头的头、一字不差的路径。读头的地方只许另有提交之间的空行，别的抛错。 */
function* rawPaths(out) {
  const parts = out.split('\0');
  for (let at = 0; at < parts.length; at += 1) {
    if (/^\n*$/.test(parts[at])) continue;
    if (!/^\n*:\d{6} \d{6} [0-9a-f]+ [0-9a-f]+ [A-Z]\d*$/.test(parts[at]) || !parts[at + 1]) throw new Error('git log 的回答读不懂');
    at += 1;
    yield parts[at];
  }
}

/**
 * 这几份（登记信息）里，Git 的任何一个分支、任何时候提交过那个路径的：编号的 Set。问不出来（不是仓库、没有 git）为 null。
 * 记着是从工作树的根登记的，路径就从仓库根数；别的说不准，`checkout` 是仓库里的子目录时两种都算。
 */
async function committedOf(checkout, metas, git) {
  try {
    const prefix = (await git(checkout, ['rev-parse', '--show-prefix'])).out.replace(/\n$/, '');
    const namesOf = ({ path, seat }) => (seat?.entry ? [path] : [path, prefix + path]);
    const asked = [...new Set(metas.flatMap(namesOf).flatMap((path) => [path, nfc(path)]))];
    const found = new Set();
    for (let at = 0; at < asked.length; at += PATHS_AT_ONCE) {
      // --full-history、-m：合并时丢掉的那一边也算提交过。
      const { out } = await git(checkout, [...PLAIN_LOG, 'log', '--all', '--full-history', '-m', '--no-show-signature', '--no-renames', '--no-ext-diff', '--format=', '--raw', '-z', '--', ...asked.slice(at, at + PATHS_AT_ONCE).map((path) => `:(top,literal)${path}`)]);
      for (const path of rawPaths(out)) found.add(nfc(path));
    }
    return new Set(metas.filter((meta) => namesOf(meta).some((path) => found.has(nfc(path)))).map(({ id }) => id));
  } catch {
    return null;
  }
}

/**
 * `one` 的东西全在 `other` 里（都是 { meta, facts }）：来历里有它、它自己的改动和批注都经过了，它最后的那一版也在。
 * passes 只管自己的改动和批注：接走以后又从外面改过的，它照样说经过了，最后的样子却只有原来那份有。
 */
const within = (one, other) => {
  const [mine, theirs] = [one.facts.book, other.facts.book];
  const last = mine.history.versions.at(-1).entries[0].b;
  return theirs.history.carried.some((line) => line.from.file === one.meta.id) && passes(mine, theirs) && theirs.history.versions.some(({ entries }) => entries[0].b === last);
};

/** 这个路径占没占着：文件、文件夹、断了的链接都算。只问磁盘，名字算不算同一个（大小写、重音）由它说了算，这里不比。 */
const occupied = (path) => lstat(path).then(() => true, absent).then(Boolean);

/** 起算以后还剩几天；到期了为 0，没起算为 null。 */
const daysLeft = ({ goneSince }, now) => {
  const since = Date.parse(goneSince);
  return Number.isFinite(since) ? Math.min(KEEP_DAYS, Math.max(0, Math.ceil((since + KEEP_DAYS * DAY - now) / DAY))) : null;
};

/**
 * `host`、`state`、`buffer`：同缓冲层。`step(名字)`：清掉、放回来每一步做之前叫一声（测试在这里断）。
 */
export function createLost({ host, state, buffer, now = Date.now, git = runGit, step = () => {} }) {
  const known = new Map(); // 记录编号 → { stamp, facts }：记录没写过就不重读
  const dirOf = (id) => fileDir(state, id);
  const putting = []; // 有人点了、还没放完的几份：不清
  const line = (id, task) => {
    const run = inLine(dirOf(id), task);
    step('queued');
    return run;
  };

  /** 一份记录里要用的几样；读不出、没有可放回的内容为 null。 */
  async function factsOf(meta) {
    const { id } = meta;
    try {
      const marks = await marksOf(state, id); // 在读之前
      const had = known.get(id);
      if (had && isDeepStrictEqual(had.marks, marks)) return had.facts;
      const format = formatOf(meta.path);
      const book = await readBook(state, id, format);
      let facts = null;
      if (book.book !== null) {
        facts = {
          // 判谁经过了谁（carry.mjs 的 passes）只用到这些；整本版本记录不留在内存里。
          book: { ...book, ledger: book.ledger && {}, history: { carried: book.history.carried, versions: book.history.versions.map(({ entries }) => ({ entries: [{ b: entries[0].b }] })) } },
          worth: worth(book),
          at: book.history.versions.at(-1).at,
        };
      }
      known.set(id, { marks, facts });
      return facts;
    } catch {
      return null;
    }
  }

  /** 记录里最后的样子，写成文件的文字。 */
  async function textOf(meta) {
    const format = formatOf(meta.path);
    const { history } = await readBook(state, meta.id, format);
    return history.head === 0 ? null : format.serialize(await stateAt(state, meta.id, history.head, history));
  }

  /** 最后的样子里列的时候要用的：{ title（和列文件时一个算法，读不出用文件名）, empty（没有内容可找回） }，记在 facts 上。 */
  async function lookOf({ meta, facts }) {
    if (facts.title === undefined) {
      const format = formatOf(meta.path);
      const { home } = format;
      const stem = stemOf(format, basename(meta.path));
      const text = await textOf(meta).catch(() => null);
      // 一个字都没有、新建出来没动过、一个元素都没有的白板。留过批注、改过的不算：那些还在记录里。
      facts.empty = !facts.worth && text !== null && (text.trim() === '' || text === home.blank?.(stem) || home.thumb?.(text)?.blank === true);
      facts.title = (text !== null && home.titleOf(text.slice(0, home.headBytes))) || stem || basename(meta.path);
    }
    return facts;
  }

  const metasOf = async (project) => {
    if (!project?.id) return [];
    const ids = await readdir(join(state, 'files')).catch(() => []);
    // 上传目录不会收走，里面的不进找回。
    return (await each(ids, (id) => readMeta(state, id).catch(() => null))).filter((meta) => meta?.project?.id === project.id && meta.place !== 'uploads' && !formatFor(meta.path)?.derived); // 成品的从文件读不回文档，还不能这样找回
  };

  /** 在 `checkout` 看来没了的：{ meta, facts }。原来的目录没了、有最后的样子（只打开看过的也有）、Git 里从来没有过。列不列另说（list）。`committed`：查到提交过的那几份的编号，Git 问不出来为 null。 */
  async function goneFrom(checkout, metas) {
    const others = metas.filter((meta) => meta.checkout !== checkout);
    const dirs = [...new Set(others.map((meta) => meta.checkout))];
    const gone = new Set((await each(dirs, async (dir) => (await isGone(dir)) && dir)).filter(Boolean));
    const mine = others.filter((meta) => gone.has(meta.checkout));
    const committed = mine.length > 0 ? await committedOf(checkout, mine, git) : null;
    const lost = await each(mine.filter((meta) => !committed?.has(meta.id)), async (meta) => {
      const one = { meta, facts: await factsOf(meta) };
      return one.facts && one;
    });
    return { lost: lost.filter(Boolean), committed };
  }

  /** 装着它的（放回来过、或接走了）、文件现在打开还是那一份的：回答那一份的登记，没有为 null。 */
  async function heldBy(one, metas) {
    for (const meta of metas) {
      if (meta.id === one.meta.id) continue;
      const other = { meta, facts: await factsOf(meta) };
      if (other.facts && within(one, other) && await fileAt(meta.checkout, meta.path).catch(() => null) === meta.path) return meta;
    }
    return null;
  }

  /** 要列的几份里，装在另一份里的去掉。一份一份去，去的时候装着它的还在；从编号大的去起，互相装着的留编号小的。 */
  function apart(lost) {
    const left = new Set(lost.toSorted((a, b) => (a.meta.id < b.meta.id ? 1 : -1)));
    for (const one of left) if ([...left].some((other) => other !== one && within(one, other))) left.delete(one);
    return [...left];
  }

  /** 登记信息里改一项，别的照现在的。 */
  const remark = (id, change) => writeIn(dirOf(id), null, async () => writeMeta(state, change(await readMeta(state, id))));

  /** 满了日子的一份清掉。轮到它时从头核对，差一样、有一样说不准都不清。 */
  const remove = (checkout, project, id) => line(id, async () => {
    const meta = await readMeta(state, id);
    if (meta.project?.id !== project.id || daysLeft(meta, now()) !== 0) return;
    const { lost, committed } = await goneFrom(checkout, [meta]);
    if (committed === null || lost.length === 0) return;
    await step('aside');
    await mkdir(join(state, REMOVING_DIR), { recursive: true });
    const aside = join(state, REMOVING_DIR, `${id}-${randomBytes(6).toString('hex')}`);
    await step('away');
    const away = await swapIn(dirOf(id), async (flip) => {
      if (!(await takenAway(state, meta))) return false;
      if (buffer.loaded().includes(id) || putting.includes(id)) return false; // 看完立刻挪，中间没有等待
      await rename(dirOf(id), aside);
      flip();
      forgetHistory(state, id);
      forgetLinks(state, id);
      known.delete(id);
      buffer.dropped(id);
      return true;
    });
    if (!away) return;
    await step('delete');
    await rm(aside, { recursive: true, force: true });
  });

  /** 起算、去掉日子、清掉到期的，都在答复之后做。一份出错不影响别的。 */
  async function tidy(checkout, project, metas, lost, committed) {
    for (const name of await readdir(join(state, REMOVING_DIR)).catch(() => [])) await rm(join(state, REMOVING_DIR, name), { recursive: true, force: true }).catch(() => {});
    const counted = new Set(committed ? lost.map(({ meta }) => meta.id) : []);
    for (const meta of metas) {
      try {
        if (!counted.has(meta.id) && meta.goneSince === undefined) continue;
        const left = daysLeft(meta, now());
        if (committed?.has(meta.id) || !(await takenAway(state, meta))) { // 又提交过的也从头算：那个分支以后删了，不能照老日子当场清掉
          if (meta.goneSince !== undefined) await remark(meta.id, ({ goneSince: _goneSince, ...rest }) => rest);
        } else if (!counted.has(meta.id)) continue;
        else if (left === null) await remark(meta.id, (one) => ({ ...one, goneSince: new Date(now()).toISOString() }));
        else if (left === 0) await remove(checkout, project, meta.id);
      } catch (error) {
        console.warn(`找回的记录没收拾好（${meta.path}）：${error.stack ?? error.message}`);
      }
    }
  }
  let tidying = Promise.resolve();

  /** 放文件的那个文件夹现在在哪（真实路径），还没有为 null；经链接出了工作目录的抛错。 */
  async function folderAt(checkout, path) {
    const dir = dirname(join(checkout, path));
    for (let at = dir; ; at = dirname(at)) {
      const real = await realpath(at).catch(absent).catch(noFolder);
      if (real === null) continue;
      if (!inside(checkout, real)) throw new BufferError('outside_workspace', '原来的文件夹现在通到工作目录外面');
      return at === dir ? real : null;
    }
  }

  /** 同上，没有就建。 */
  async function folderFor(checkout, path) {
    await folderAt(checkout, path);
    await mkdir(dirname(join(checkout, path)), { recursive: true }).catch(noFolder);
    return await folderAt(checkout, path) ?? noFolder({ code: 'ENOENT' });
  }

  /**
   * 放一个新文件，不覆盖：`parent` 里原来的名字，占着就 `名字 2`、`名字 3`……在这里留过批注或版本的名字也不用。`again`：原来的名字不试了。
   * 回答放在哪；要用原来的名字、那里却有了的为 null。一个名字只试一次，写的那一刻才被占的也往下数。
   */
  async function placeIn(checkout, parent, format, name, text, again) {
    const stem = stemOf(format, name);
    for (let n = again ? 2 : 1; n <= NAMES; n += 1) {
      const path = join(parent, n === 1 ? name : `${stem} ${n}${name.slice(stem.length)}`);
      if (!(await occupied(path))) {
        const facts = await readMeta(state, fileIdOf(checkout, path.slice(checkout.length + 1))).then(factsOf, () => null);
        if (facts && hasOwn(facts.book)) continue;
        await step('file');
        const placed = await placeNew(path, text).then(() => true, (error) => (error.code === 'EEXIST' ? false : Promise.reject(error)));
        if (placed) return path;
        if (!(await occupied(path))) throw new BufferError('unavailable', '没有放成：磁盘先后说得不一样，再试一次');
      }
      if (n === 1) return null;
    }
    throw new BufferError('unavailable', '没有放成：同名的太多了');
  }

  /** 放回来的一下（putBack），同一份一下一下来。 */
  async function putOne({ session, id, again, checkout, project }) {
    // 排着队的只到放好文件：接的时候 buffer 自己排，这里还占着就会互相等。
    const put = await line(id, async () => {
      const meta = await readMeta(state, id).catch((error) => (error.code === 'not_found' ? null : Promise.reject(error)));
      if (meta === null) return { answer: { expired: true } };
      if (!project?.id || meta.project?.id !== project.id) throw new BufferError('not_found', '这个项目里没有这一份');
      if (!(await isGone(meta.checkout))) throw new BufferError('conflict', '原来的会话又接着用了，文件在它那边');
      const facts = await factsOf(meta);
      const held = facts && await heldBy({ meta, facts }, (await metasOf(project)).filter((one) => one.checkout === checkout));
      if (held) return { answer: { path: held.path } }; // 上次放成了、回答没送到
      const format = formatOf(meta.path);
      const marks = await marksOf(state, id); // 在读之前
      const text = await textOf(meta);
      if (text === null) throw new BufferError('not_found', '记录里没有它的内容');
      const parent = await folderFor(checkout, meta.path);
      const path = await placeIn(checkout, parent, format, basename(meta.path), text, again).catch((error) => {
        throw error instanceof BufferError || !error.code ? error : new BufferError('unavailable', error.code === 'ENAMETOOLONG' ? '文件名太长了' : `写不进去（${error.code}）`);
      });
      return path === null ? { answer: { taken: true } } : { path, format, marks, placed: await stat(path) };
    });
    if (put.answer) return put.answer;
    const { path, format, marks, placed } = put;
    try {
      await step('register');
      const made = await registerFile(host, state, { session, path, only: format });
      await step('carry');
      if (!(await buffer.receive(made.id, { from: id, marks, gone: true, placed: true }))) throw new BufferError('unavailable', '批注和版本没接上');
      return { path: made.path };
    } catch (error) {
      // 没接上的不留：不然再点一次就多出一份。这当口被人改过的不动。
      const { ino, mtimeMs } = await stat(path).catch(() => ({}));
      if (ino === placed.ino && mtimeMs === placed.mtimeMs) await rm(path, { force: true });
      throw error;
    }
  }

  return {
    /** 「全部文件」最下面那一段：{ files: [{ id, path, format, title, at, left（还剩几天，不倒计时的为 null）, taken?（那里已经有同名的） }], total }，新的在前。 */
    async list(session) {
      const { checkout, project } = await workspaceOf(host, session);
      const metas = await metasOf(project);
      const { lost, committed } = await goneFrom(checkout, metas);
      // 「全部文件」不列的格式这里也不列；日子照算，到期照清，拿着编号来的照样放回。
      const able = await each(lost.filter(({ meta }) => formatOf(meta.path).home), async (one) => {
        const left = committed && await takenAway(state, one.meta) ? daysLeft(one.meta, now()) ?? KEEP_DAYS : null;
        return left !== 0 && !(await heldBy(one, metas)) && !(await lookOf(one)).empty && { ...one, left };
      });
      const rows = apart(able.filter(Boolean)).sort(({ facts: a, meta: { id } }, { facts: b, meta }) => (a.at < b.at ? 1 : a.at > b.at ? -1 : id < meta.id ? -1 : 1));
      const files = await each(rows.slice(0, SHOWN), async ({ meta: { id, path }, facts: { title, at }, left }) => {
        // 文件夹还没有、在外面、看不了的，不说有同名的：点了由 putBack 说清楚。
        const taken = await folderAt(checkout, path).then((dir) => dir !== null && occupied(join(dir, basename(path)))).catch(() => false);
        return { id, path, format: formatOf(path).name, title, at, left, ...(taken && { taken }) };
      });
      tidying = tidying.then(() => tidy(checkout, project, metas, lost, committed)).catch((error) => console.warn(`找回没收拾好：${error.stack ?? error.message}`));
      return { files, total: rows.length };
    },

    /**
     * 把 `id` 那一份最后的样子放回原来的相对路径，批注和版本接上。`rename`：换个名字放。
     * 回答 { path }（放在哪，相对工作目录）；放过了、文件还在的，回答上次放在哪；{ taken: true }：那里已经有同名文件，什么都没动；{ expired: true }：记录已经清掉了。没放成抛错，也什么都不留。
     */
    async putBack({ session, id, rename: again = false }) {
      if (typeof id !== 'string' || !id) throw new BufferError('invalid', '没说放回哪一份');
      const { checkout, project } = await workspaceOf(host, session);
      putting.push(id);
      // 同一份点了两下：前一下全放完（接上了）再看后一下，它才认得出已经放过。另排一队，接的时候要用记录那一队。
      return inLine(join(dirOf(id), 'back'), () => putOne({ session, id, again, checkout, project })).finally(() => putting.splice(putting.indexOf(id), 1));
    },

    /** 答复之后的那些做完了（测试用）。 */
    settled: () => tidying,
  };
}
