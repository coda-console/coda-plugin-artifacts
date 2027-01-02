// 文件登记：文件身份是「根 + 相对路径」，文件编号由它派生（同一份文件总是同一个编号）。
// 根是会话的工作目录，或宿主给的上传目录（rootsOf）；登记信息的 checkout 写的就是这个根的真实路径，上传目录里的另记 place: 'uploads'、没有项目。
// 同一个目录在这个会话是工作目录、在那个会话是上传目录的，算两个根：叫什么、给谁看都不一样，各登记各的。
// 状态目录下每个文件一个 files/<文件编号>/：meta.json（项目、根、相对路径、当前内容哈希）、ops.jsonl、snapshots/；
// comments.json、deliveries.jsonl 由后面的块加。
// 打开时只认两种路径：扩展名登记过（formats/index.mjs），且（解开链接后）在某个根之内；根经适配层的 host.workspace 取得（host/interface.mjs），每次现问。
// 登记之后的读写只认文件编号。
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { access, chmod, mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { BufferError, reasonOf } from './errors.mjs';
import { formatOf } from './formats/index.mjs';
import { seatAfter, seatOf } from './gone.mjs';
import { settle } from './jsonl.mjs';
import { writeIn } from './turns.mjs';

// 认不认这个文件由格式登记处（formats/index.mjs 的 formatOf）定。
const FILE_ID = /^[0-9a-f]{24}$/;

export const inside = (root, path) => {
  const rel = relative(root, path);
  return !isAbsolute(rel) && rel.split(sep)[0] !== '..';
};

export const sha256 = (text) => createHash('sha256').update(text).digest('hex');
/** 内容的摘要：整份字节现算；按段读的那种（matter.mjs 的 sourceOf）早算好了。 */
export const digest = (content) => content.hash ?? sha256(content);
export const fileDir = (state, id) => join(state, 'files', id);
/** 读的时候那里真的没有（不是这一次没读成）。 */
export const isAbsent = (error) => error.code === 'ENOENT' || error.code === 'ENOTDIR';

/** `path` 的临时文件：同目录、`<文件名>.<12 位十六进制>.tmp`。进程意外退出留下的，下次载入时按 isTempOf 认出删掉。 */
export const tempPathOf = (path) => `${path}.${randomBytes(6).toString('hex')}.tmp`;
export const isTempOf = (name, base) => name.length === base.length + 17 && name.startsWith(`${base}.`) && /^\.[0-9a-f]{12}\.tmp$/.test(name.slice(base.length));

/** 抄附加属性用的系统工具，一次写回总共等它多久。对象是给测试换的。 */
export const xattrTool = { path: '/usr/bin/xattr', ms: 2000 };
// 读出来的十六进制最多收这么多字节；超过的反正也放不进命令行。
const XATTR_OUTPUT = 4 * 1024 * 1024;

/** 叫一次 xattr。到 `deadline` 还没回的杀掉、抛超时，不等它收尾。 */
const runXattr = (args, deadline) => new Promise((resolve, reject) => {
  let timer = null;
  // 参数太长（E2BIG）是当场抛的，其余的错走回调。
  const child = execFile(xattrTool.path, args, { maxBuffer: XATTR_OUTPUT }, (error, stdout, stderr) => {
    clearTimeout(timer);
    if (error) reject(Object.assign(error, { stderr }));
    else resolve(stdout);
  });
  timer = setTimeout(() => {
    child.kill('SIGKILL');
    child.stdout.destroy();
    child.stderr.destroy();
    reject(Object.assign(new Error('超时'), { timedOut: true }));
  }, Math.max(0, deadline - Date.now()));
});

// 错误的 message 带着整条命令（连属性的内容），日志里不用它。
const xattrReason = (error) => {
  if (error.timedOut) return '超时';
  if (error.code === 'E2BIG' || error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return '太长，放不进命令行';
  return error.stderr?.trim() || error.code;
};

/**
 * 把 `from` 的附加属性（访达标签、自定图标、下载来源这些）抄到 `to` 上，只在 macOS 上抄；ACL 不抄。只有系统自己记的
 * com.apple.provenance 时只起一个进程。抄不成不抛，记一句日志：内容比标签要紧。总共过了 {@link xattrTool} 的时限就不再等。
 */
async function copyXattrs(from, to) {
  if (process.platform !== 'darwin') return;
  const deadline = Date.now() + xattrTool.ms;
  let names;
  try {
    names = (await runXattr([from], deadline)).split('\n').filter((name) => name && name !== 'com.apple.provenance');
  } catch (error) {
    console.warn(`附加属性没抄成（${from}）：${xattrReason(error)}`);
    return;
  }
  for (const name of names) {
    try {
      const hex = (await runXattr(['-px', name, from], deadline)).replace(/\s/g, '');
      await runXattr(['-wx', name, hex, to], deadline);
    } catch (error) {
      console.warn(`附加属性 ${name} 没抄过去（${from}）：${xattrReason(error)}`);
      if (error.timedOut) return;
    }
  }
}

/**
 * 写回用户的文件是另写一份、改名换上去：换上去之前让临时文件 `temp` 带上 `path` 现在的权限和附加属性（{@link copyXattrs}）。
 * `path` 不可写的（只读、访达里锁住的）不换，抛 write_failed。`path` 还没有文件的不管。
 * 写回靠换上去那份的文件身份认是不是自己写的：取 `temp` 的身份要在这之后。
 */
export async function keepTraits(path, temp) {
  let mode;
  try {
    ({ mode } = await stat(path));
    await access(path, constants.W_OK);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    if (['EACCES', 'EPERM'].includes(error.code)) throw new BufferError('write_failed', '这个文件是只读的');
    throw error;
  }
  await copyXattrs(path, temp); // 在改权限之前：这时临时文件一定写得进
  await chmod(temp, mode & 0o777);
}

/** 先写同目录的临时文件再改名：任何时候读到的都是完整的旧文件或新文件。`durable`：改名之前等它真的落盘。 */
export async function writeAtomic(path, text, { durable = false } = {}) {
  const temp = tempPathOf(path);
  try {
    await writeFile(temp, text);
    if (durable) await settle(temp);
    await rename(temp, path);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

/**
 * 这个会话能打开文件的几个根，工作目录在前：[{ checkout（真实路径）, given（宿主给的原样，链接没解开）, project, place? }]。没有可用的工作目录时抛 no_workspace。
 * 宿主给了上传目录（绝对路径、解得开）就多一个 { place: 'uploads', project: null }；没给、写得不对、目录不在，就只有工作目录。
 */
export async function rootsOf(host, session) {
  let detail;
  try {
    detail = await host.workspace(session);
  } catch (error) {
    throw new BufferError('unavailable', `查不到会话的工作目录：${error?.message ?? error}`);
  }
  if (!detail) throw new BufferError('no_workspace', '会话没有可用的工作目录');
  let checkout;
  try {
    checkout = await realpath(detail.path);
  } catch {
    throw new BufferError('no_workspace', '会话的工作目录已不在');
  }
  const roots = [{ checkout, given: detail.path, project: detail.project }];
  const { uploadsPath } = detail;
  const uploads = typeof uploadsPath === 'string' && isAbsolute(uploadsPath) ? await realpath(uploadsPath).catch(() => null) : null;
  if (uploads !== null && uploads !== checkout) roots.push({ checkout: uploads, given: uploadsPath, project: null, place: 'uploads' });
  return roots;
}

/** 会话的工作目录（realpath）和所在项目。只管工作目录的用它：首页、新建、找回这些不碰上传目录。 */
export async function workspaceOf(host, session) {
  const [{ checkout, project }] = await rootsOf(host, session);
  return { checkout, project };
}

/** 对外叫什么（页面、工具回答、信里写的路径、报错）：工作目录里的写相对路径，上传目录里的写绝对路径。原样交回来认得出是同一份。 */
export const nameOf = ({ checkout, path, place }) => (place === 'uploads' ? join(checkout, path) : path);

/** 真实路径 `real` 落在哪个根里：那个根另带 path（相对它），都不在为 null。靠前的优先，所以两个根套着时算工作目录的。 */
function rootHolding(roots, real) {
  for (const root of roots) {
    const rel = relative(root.checkout, real);
    if (rel !== '' && inside(root.checkout, real)) return { ...root, path: rel };
  }
  return null;
}

// 相对路径永远相对工作目录：写着就出了工作目录的（..），不因为落进了别的根就收。
const rootsFor = (roots, path) => (isAbsolute(path) || inside(roots[0].checkout, join(roots[0].checkout, path)) ? roots : roots.slice(0, 1));
const absoluteIn = (roots, path) => (isAbsolute(path) ? path : join(roots[0].checkout, path));
const outsideOf = (roots) => new BufferError('outside_workspace', `文件不在会话的工作目录${roots.length > 1 ? '和上传目录' : ''}之内`);

/** 会话 `roots` 照 `meta` 对外的名字去打开，开到的是不是 `meta` 这一份（同一个编号）。 */
export const reaches = (roots, meta) => {
  const name = nameOf(meta);
  const found = rootHolding(rootsFor(roots, name), absoluteIn(roots, name));
  return found !== null && fileIdOf(found.checkout, found.path, found.place) === fileIdOf(meta.checkout, meta.path, meta.place);
};

/** 照这个路径确实没有东西。别的（打开的文件太多、没权限）是一时读不出，不能说成没有。 */
export const isGone = (error) => ['ENOENT', 'ENOTDIR', 'ELOOP', 'ENAMETOOLONG', 'ERR_INVALID_ARG_VALUE'].includes(error.code);

/** `path` 现在打开的是哪个根里的哪个文件。不在、出了这几个根、不是普通文件的抛错。`check`：认出真实路径以后还要核对的。 */
async function locate(roots, path, check) {
  let real;
  try {
    real = await realpath(absoluteIn(roots, path));
  } catch (error) {
    if (!isGone(error)) throw new BufferError('unavailable', `${path} 一时读不出，过一会儿再试：${reasonOf(error, '一时读不出')}`);
    throw new BufferError('not_found', `文件不存在：${path}`);
  }
  const found = rootHolding(rootsFor(roots, path), real);
  if (!found) throw outsideOf(roots);
  check(real);
  if (!(await stat(real)).isFile()) throw new BufferError('not_found', `不是文件：${path}`);
  return found;
}

// 路径的扩展名要登记过；给了 `only`（一种格式，或几种的数组）时还要是其中的。哪个格式都不认的扩展名，报错里只说这次收的那几种。
function accept(path, only) {
  const wanted = only ? [only].flat() : null;
  const extensions = wanted?.flatMap((one) => one.extensions).join('、');
  let format;
  try {
    format = formatOf(path);
  } catch (error) {
    if (!wanted) throw error;
    throw new BufferError(error.code, `只能打开 ${extensions} 文件`);
  }
  if (wanted && !wanted.includes(format)) throw new BufferError('not_board', `${path} 不是${wanted.map((one) => one.labels.file).join('、')}文件，只收 ${extensions}`);
}

/**
 * 格式要读它旁边的文件（工程里指着的录音）时用的 `beside(path)`。格式拿不到目录和工作区：这份文件在哪只有缓冲层知道，读不出它登记的那个根也由这里保证。
 * 相对的照这份文件所在的目录，绝对的照原样；解开链接以后还在根里的普通文件（根自己被换成了链接的，什么都落不进去）回 { path: 真路径, size }，不然回 { lack: 'outside' | 'missing' }。
 * 找不到的，写法本身指在根外面的也答 outside：外面有没有这么个东西，不让人问出来。
 */
export const besideOf = (meta) => async (path) => {
  const absolute = resolve(meta.checkout, dirname(meta.path), path);
  try {
    const real = await realpath(absolute);
    if (!inside(meta.checkout, real)) return { lack: 'outside' };
    const info = await stat(real);
    return info.isFile() ? { path: real, size: info.size } : { lack: 'missing' };
  } catch (error) {
    if (!isGone(error) && error.code !== 'EACCES' && error.code !== 'EPERM') throw error;
    return { lack: inside(meta.checkout, absolute) ? 'missing' : 'outside' };
  }
};

/**
 * 校验并登记一个文件，规矩见 {@link locateFile}。回答 { id, project, checkout, path（相对 checkout）, place?, hash }（hash 是登记过的上次内容哈希，没有为 null）。
 */
export async function registerFile(host, state, where, { keep } = {}) {
  const located = await locateFile(host, state, where);
  const { id, checkout } = located;
  return writeIn(fileDir(state, id), null, async () => {
    if (keep && formatOf(located.path).newer && await keep(located)) return readMeta(state, id);
    await mkdir(join(fileDir(state, id), 'snapshots'), { recursive: true });
    // 以后认得出这个工作目录是不是真的收走了（gone.mjs）。每次打开整份重写，起算的日子（goneSince）跟着没了。上传目录不会收走，不记。
    const before = await readMeta(state, id).catch(absentOr(() => null));
    const meta = located.place ? located : { ...located, seat: seatAfter(before?.seat, await seatOf(state, checkout)) };
    await writeMeta(state, meta);
    return meta;
  });
}

/** 只认一个目录时的 {@link locate}：回答解开链接以后相对 `checkout` 的路径。 */
export const fileAt = async (checkout, path, check = () => {}) => (await locate([{ checkout }], path, check)).path;

/**
 * 校验一个文件、算出它的登记信息，不登记。`path` 是绝对路径或相对会话工作目录的路径。
 * `only`：只收这个格式的文件（格式适配器，或几个的数组）；按给的路径和解开链接后的真实路径各认一次，不是它的抛 not_board，这时还没有登记任何东西。
 * `within`：先前认出的根，会话已经换到别的的抛 outside_workspace：换到上一层的，绝对路径还在里面，别的核对拦不住。
 * `expected`：要开的是哪一份（编号）。会话换了目录，同一个名字已经是另一份的，抛 elsewhere。
 * `known`：刚问来的根，不再问一遍。
 */
export async function locateFile(host, state, { session, path, only, within, expected, known }) {
  if (typeof session !== 'string' || !session) throw new BufferError('invalid', '要给出会话');
  if (typeof path !== 'string' || !path) throw new BufferError('invalid', '要给出文件路径');
  accept(path, only);
  const roots = known ?? await rootsOf(host, session);
  const moved = () => new BufferError('outside_workspace', '会话的工作目录刚换过，这个文件不在原来认出的那个里。再试一次');
  if (within !== undefined && !roots.some((root) => root.checkout === within)) throw moved();
  const elsewhere = () => new BufferError('elsewhere', '它在会话原来的目录里，现在打不开');
  const wanted = expected === undefined ? null : await readMeta(state, expected).catch(absentOr(() => null));
  if (wanted && !reaches(roots, wanted)) throw elsewhere(); // 先于「文件不存在」：新目录里没有同名的也是这个缘故
  const { checkout, project, place, path: rel } = await locate(roots, path, (real) => accept(real, only));
  if (within !== undefined && checkout !== within) throw moved();
  const id = fileIdOf(checkout, rel, place);
  if (expected !== undefined && id !== expected) throw elsewhere();
  const previous = await readMeta(state, id).catch(absentOr(() => null)); // 读不出的不当没登记过：下面会整份写掉
  return { id, project, checkout, path: rel, ...(place ? { place } : {}), hash: previous?.hash ?? null };
}

/**
 * 请宿主开一份文件之前先问：在不在、打不打得开、是不是原来那一份（规矩见 {@link locateFile}），不登记。只给编号的，照它登记的名字找。
 * 回答 { id, path（对外的名字）, absolute }。`absolute` 是宿主给的目录原样接上解开链接后的相对路径：宿主照绝对路径认标签、自己也是这样补全的，
 * 一份文件只能有这一种写法，不然会开成两个标签。
 */
export async function whereIs(host, state, { session, path, id }) {
  if (typeof session !== 'string' || !session) throw new BufferError('invalid', '要给出会话');
  const known = await rootsOf(host, session);
  const found = await locateFile(host, state, { session, path: path ?? nameOf(await readMeta(state, id)), expected: id, known });
  const { given } = known.find((root) => root.checkout === found.checkout && root.place === found.place);
  return { id: found.id, path: nameOf(found), absolute: join(given, found.path) };
}

/**
 * 页面上点了一个指向文件的链接。`path` 是页面拼好的路径（没有 `..`）：一般相对工作目录；从上传目录里的文档点的是绝对路径，
 * 另带 `from`（那份的文件编号），只认它那个上传目录里的。页面拼得对不对这里不信，解开链接后自己再判。
 * 回答 { path（对外的名字）, absolute（真实路径）, format（打得开的格式名，打不开为 null） }。
 * 卡面另要 id、根和纳秒 stat；一轮轮询里同一个真实路径只查一次 stat。
 */
export async function linkedFile(host, state, { session, path, from }, details) {
  if (typeof path !== 'string' || !path || path.split('/').includes('..')) throw new BufferError('invalid', '这个路径写得不对');
  const absolute = isAbsolute(path);
  if (absolute && from === undefined) throw new BufferError('invalid', '这个路径写得不对');
  const roots = await (details?.roots ?? rootsOf(host, session));
  let [base] = roots;
  if (absolute) {
    const meta = await readMeta(state, from);
    base = meta.place === 'uploads' ? roots.find((root) => root.checkout === meta.checkout && (!details || root.place === 'uploads')) : undefined;
    if (!base) throw outsideOf(roots);
  }
  let real;
  try {
    real = await realpath(absolute ? path : join(base.checkout, path));
  } catch (error) {
    if (details && error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
    if (!details && !isGone(error)) throw new BufferError('unavailable', `${path} 一时读不出，过一会儿再试：${reasonOf(error, '一时读不出')}`);
    throw new BufferError('not_found', `没有这个文件：${path}`);
  }
  if (real === base.checkout || !inside(base.checkout, real)) throw new BufferError('outside_workspace', `不在${absolute ? '上传' : '工作'}目录里：${path}`);
  const stats = details?.stats;
  if (stats && !stats.has(real)) stats.set(real, stat(real, { bigint: true }));
  const found = await (stats?.get(real) ?? stat(real, { bigint: Boolean(details) }));
  if (found.isDirectory()) throw new BufferError('not_found', `是文件夹：${path}`);
  if (!found.isFile()) throw new BufferError('not_found', `不是文件：${path}`);
  // 和登记一样：按写的路径和真实路径各认一次，都认得且是同一种才算打得开。
  const [written, actual] = [path, real].map((one) => {
    if (details) return details.formatFor(one)?.name ?? null;
    try {
      return formatOf(one).name;
    } catch {
      return null;
    }
  });
  const meta = rootHolding(roots, real);
  const result = { path: nameOf(meta), absolute: real, format: written === actual ? written : null };
  if (!details) return result;
  return { ...result, id: fileIdOf(meta.checkout, meta.path, meta.place), root: base.checkout, place: base.place, stat: found };
}

/** 文件编号：`checkout` 是真实路径，`rel` 相对它；上传目录里的再加上 `place`。 */
export const fileIdOf = (checkout, rel, place) => sha256([checkout, rel, ...(place ? [place] : [])].join('\0')).slice(0, 24);

/**
 * 只读历史用：按调用会话的根和路径找登记过的文件，不要求文件还在（删掉了也能读它的版本）。
 * 规则同 registerFile：扩展名、在根之内；文件还在时解开链接，不在时按字面。回答登记信息，没登记过抛 not_found。
 */
export async function registeredFile(host, state, { session, path }) {
  formatOf(path);
  const roots = await rootsOf(host, session);
  const absolute = absoluteIn(roots, path);
  const real = await realpath(absolute).catch(() => absolute);
  const found = rootHolding(rootsFor(roots, path), real);
  if (!found) throw outsideOf(roots);
  const meta = await readMeta(state, fileIdOf(found.checkout, found.path, found.place)).catch(absentOr(() => Promise.reject(new BufferError('not_found', `没有 ${path} 的版本记录`))));
  if (meta.checkout !== found.checkout) throw new BufferError('not_found', `没有 ${path} 的版本记录`);
  return meta;
}

/** 登记过的文件；编号不合法、没登记过、登记信息坏了抛 not_found。一时读不出（打开的文件太多、没权限）抛 unavailable：不能说成没有。 */
export async function readMeta(state, id) {
  if (typeof id !== 'string' || !FILE_ID.test(id)) throw new BufferError('not_found', '没有这个文件编号');
  try {
    return JSON.parse(await readFile(join(fileDir(state, id), 'meta.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) throw new BufferError('not_found', '没有这个文件编号');
    throw new BufferError('unavailable', `这个文件的登记信息一时读不出，过一会儿再试：${reasonOf(error, '一时读不出')}`);
  }
}

/** 不是「没有」的照样抛。 */
const absentOr = (fallback) => (error) => {
  if (error.code !== 'not_found') throw error;
  return fallback();
};

export const writeMeta = (state, meta) => writeAtomic(join(fileDir(state, meta.id), 'meta.json'), JSON.stringify(meta, null, 2) + '\n');

/**
 * 每次读写文件前重新核对：登记时的检出目录（真实路径）还是它自己，文件所在目录、文件本身（在的话）解开链接后仍在它之内。
 * 登记后有人把上级目录换成指向别处的链接，这里就拒绝（outside_workspace）；目录不在了抛 not_found。
 */
export async function confine(meta) {
  const absolute = join(meta.checkout, meta.path);
  let root, dir;
  try {
    root = await realpath(meta.checkout);
    dir = await realpath(dirname(absolute));
  } catch (error) {
    if (!isGone(error)) throw error;
    throw new BufferError('not_found', `文件所在目录不在了：${nameOf(meta)}`);
  }
  const file = await realpath(absolute).catch((error) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
  if (root !== meta.checkout || !inside(root, dir) || (file !== null && !inside(root, file))) {
    throw new BufferError('outside_workspace', '文件已不在登记时的那个目录之内（目录被换成了链接？），拒绝读写');
  }
}
