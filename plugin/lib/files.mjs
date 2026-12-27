// 文件登记：文件身份是「检出目录 + 相对路径」，文件编号由它派生（同一份文件总是同一个编号）。
// 状态目录下每个文件一个 files/<文件编号>/：meta.json（项目、检出目录、相对路径、当前内容哈希）、ops.jsonl、snapshots/；
// comments.json、deliveries.jsonl 由后面的块加。
// 打开时只认两种路径：扩展名登记过（formats/index.mjs），且（解开链接后）在会话的工作目录之内；工作目录经适配层的 host.workspace 取得（host/interface.mjs）。
// 登记之后的读写只认文件编号。
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { BufferError } from './errors.mjs';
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
export const fileDir = (state, id) => join(state, 'files', id);

/** `path` 的临时文件：同目录、`<文件名>.<12 位十六进制>.tmp`。进程意外退出留下的，下次载入时按 isTempOf 认出删掉。 */
export const tempPathOf = (path) => `${path}.${randomBytes(6).toString('hex')}.tmp`;
export const isTempOf = (name, base) => name.length === base.length + 17 && name.startsWith(`${base}.`) && /^\.[0-9a-f]{12}\.tmp$/.test(name.slice(base.length));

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

/** 会话的工作目录（realpath）和所在项目；没有可用的工作目录时抛 no_workspace。 */
export async function workspaceOf(host, session) {
  let detail;
  try {
    detail = await host.workspace(session);
  } catch (error) {
    throw new BufferError('unavailable', `查不到会话的工作目录：${error?.message ?? error}`);
  }
  if (!detail) throw new BufferError('no_workspace', '会话没有可用的工作目录');
  try {
    return { checkout: await realpath(detail.path), project: detail.project };
  } catch {
    throw new BufferError('no_workspace', '会话的工作目录已不在');
  }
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
 * 校验并登记一个文件，规矩见 {@link locateFile}。回答 { id, project, checkout, path（相对检出目录）, hash }（hash 是登记过的上次内容哈希，没有为 null）。
 */
export async function registerFile(host, state, where) {
  const located = await locateFile(host, state, where);
  const { id, checkout } = located;
  return writeIn(fileDir(state, id), null, async () => {
    await mkdir(join(fileDir(state, id), 'snapshots'), { recursive: true });
    // 以后认得出这个工作目录是不是真的收走了（gone.mjs）。每次打开整份重写，起算的日子（goneSince）跟着没了。
    const before = await readMeta(state, id).catch(absentOr(() => null));
    const meta = { ...located, seat: seatAfter(before?.seat, await seatOf(state, checkout)) };
    await writeMeta(state, meta);
    return meta;
  });
}

/**
 * `path`（绝对的，或相对 `checkout`）现在打开的是哪个文件：解开链接以后相对 `checkout` 的路径。不在、出了工作目录、不是普通文件的抛错。
 * `check`：认出真实路径以后还要核对的。
 */
export async function fileAt(checkout, path, check = () => {}) {
  let real;
  try {
    real = await realpath(isAbsolute(path) ? path : join(checkout, path));
  } catch {
    throw new BufferError('not_found', `文件不存在：${path}`);
  }
  const rel = relative(checkout, real);
  if (rel === '' || !inside(checkout, real)) throw new BufferError('outside_workspace', '文件不在会话的工作目录之内');
  check(real);
  if (!(await stat(real)).isFile()) throw new BufferError('not_found', `不是文件：${path}`);
  return rel;
}

/**
 * 校验一个文件、算出它的登记信息，不登记。`path` 是绝对路径或相对会话工作目录的路径。
 * `only`：只收这个格式的文件（格式适配器，或几个的数组）；按给的路径和解开链接后的真实路径各认一次，不是它的抛 not_board，这时还没有登记任何东西。
 * `within`：先前认出的工作目录，会话已经换到别的的抛 outside_workspace：换到上一层的，绝对路径还在里面，别的核对拦不住。
 */
export async function locateFile(host, state, { session, path, only, within }) {
  if (typeof session !== 'string' || !session) throw new BufferError('invalid', '要给出会话');
  if (typeof path !== 'string' || !path) throw new BufferError('invalid', '要给出文件路径');
  accept(path, only);
  const { checkout, project } = await workspaceOf(host, session);
  if (within !== undefined && checkout !== within) throw new BufferError('outside_workspace', '会话的工作目录刚换过，这个文件不在原来认出的那个里。再试一次');
  const rel = await fileAt(checkout, path, (real) => accept(real, only));
  const id = fileIdOf(checkout, rel);
  const previous = await readMeta(state, id).catch(absentOr(() => null)); // 读不出的不当没登记过：下面会整份写掉
  return { id, project, checkout, path: rel, hash: previous?.hash ?? null };
}

/**
 * 页面上点了一个指向文件的链接：`path` 是页面拼好的相对工作目录的路径（没有 `..`）。页面拼得对不对这里不信，解开链接后自己再判。
 * 回答 { path（真实路径相对工作目录的）, absolute（真实路径）, format（打得开的格式名，打不开为 null） }。
 */
export async function linkedFile(host, { session, path }) {
  if (typeof path !== 'string' || !path || isAbsolute(path) || path.split('/').includes('..')) throw new BufferError('invalid', '这个路径写得不对');
  const { checkout } = await workspaceOf(host, session);
  let real;
  try {
    real = await realpath(join(checkout, path));
  } catch {
    throw new BufferError('not_found', `没有这个文件：${path}`);
  }
  const rel = relative(checkout, real);
  if (rel === '' || !inside(checkout, real)) throw new BufferError('outside_workspace', `不在工作目录里：${path}`);
  const found = await stat(real);
  if (found.isDirectory()) throw new BufferError('not_found', `是文件夹：${path}`);
  if (!found.isFile()) throw new BufferError('not_found', `不是文件：${path}`);
  // 和登记一样：按写的路径和真实路径各认一次，都认得且是同一种才算打得开。
  const [written, actual] = [path, real].map((one) => {
    try {
      return formatOf(one).name;
    } catch {
      return null;
    }
  });
  return { path: rel.split(sep).join('/'), absolute: real, format: written === actual ? written : null };
}

/** 文件编号：`checkout` 是真实路径，`rel` 相对它。 */
export const fileIdOf = (checkout, rel) => sha256(`${checkout}\0${rel}`).slice(0, 24);

/**
 * 只读历史用：按调用会话的工作目录和路径找登记过的文件，不要求文件还在（删掉了也能读它的版本）。
 * 规则同 registerFile：扩展名、在工作目录之内；文件还在时解开链接，不在时按字面。回答登记信息，没登记过抛 not_found。
 */
export async function registeredFile(host, state, { session, path }) {
  formatOf(path);
  const { checkout } = await workspaceOf(host, session);
  const absolute = isAbsolute(path) ? path : join(checkout, path);
  const real = await realpath(absolute).catch(() => absolute);
  const rel = relative(checkout, real);
  if (rel === '' || !inside(checkout, real)) throw new BufferError('outside_workspace', '文件不在会话的工作目录之内');
  const meta = await readMeta(state, fileIdOf(checkout, rel)).catch(absentOr(() => Promise.reject(new BufferError('not_found', `没有 ${path} 的版本记录`))));
  if (meta.checkout !== checkout) throw new BufferError('not_found', `没有 ${path} 的版本记录`);
  return meta;
}

/** 登记过的文件；编号不合法、没登记过、登记信息坏了抛 not_found。一时读不出（打开的文件太多、没权限）抛 unavailable：不能说成没有。 */
export async function readMeta(state, id) {
  if (typeof id !== 'string' || !FILE_ID.test(id)) throw new BufferError('not_found', '没有这个文件编号');
  try {
    return JSON.parse(await readFile(join(fileDir(state, id), 'meta.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) throw new BufferError('not_found', '没有这个文件编号');
    throw new BufferError('unavailable', `这个文件的登记信息一时读不出，过一会儿再试：${error.message}`);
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
  } catch {
    throw new BufferError('not_found', `文件所在目录不在了：${meta.path}`);
  }
  const file = await realpath(absolute).catch((error) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
  if (root !== meta.checkout || !inside(root, dir) || (file !== null && !inside(root, file))) {
    throw new BufferError('outside_workspace', '文件已不在登记时的工作目录之内（目录被换成了链接？），拒绝读写');
  }
}
