// 「全部文件」这一页的模块侧（boards 服务的 /files、/thumbs、/new、/adopt，形状见 docs/module-api.md 第 9 节）：
// 按格式分段列文件、搜索、缩略图、新建、把普通 .json 里的内容另存一份。
// 不认识任何一种格式：标题、缩略图、新文件的内容都问适配器的 home（formats/index.mjs）。
// 文件是别人能写的：标题只当一行字、限长（names.mjs）；读之前先看大小；坏的、太大的照列，只是没有标题或缩略图。
// 缩略图读的一定是核过的那一个文件：路上换成了链接、换成了别的文件的不给。
import { constants } from 'node:fs';
import { link, lstat, open, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { BufferError, reasonOf } from './errors.mjs';
import { asideOf, reasonsOf, setAside } from './file-groups.mjs';
import { fileAt, fileDir, fileIdOf, inside, isGone, tempPathOf } from './files.mjs';
import { listFiles } from './find-files.mjs';
import { allFormats, formatFor, formatNamed } from './formats/index.mjs';
import { openReal } from './html/beside.mjs';
import { sharedMade } from './matter.mjs';
import { folded, planName, stemOf } from './names.mjs';

const SHOWN = 50; // 每种格式先给这么多个，收起来的另算这么多个；搜到的也最多这么多
const MAX_TITLES = 5000; // 搜索时最多读这么多份的标题，再多的只按路径搜
const READS = 32; // 同时读这么多个文件
const MAX_THUMBS = 24; // 一次最多要这么多张
const THUMB_BYTES = 4 * 1024 * 1024; // 再大的白板不算缩略图
const PICTURE_BYTES = 256 * 1024 * 1024; // 再大的图片不画小图：画的时候整份要读进内存
const THUMBS_MS = 1500; // 一次请求算到这时候为止，剩下的说还没轮到
const ANSWER_BYTES = 1024 * 1024; // 一次回答里的小图合起来最多这么多个字符，再往后的也算还没轮到
/** 画不了、文件不变就一直画不了的：记下来，不一遍遍试。别的下回再试。 */
const HOPELESS = new Set(['bad_file', 'too_large']);
const stamp = (info) => `${info.dev} ${info.ino} ${info.mtimeNs} ${info.ctimeNs} ${info.size}`;
const ADOPT_BYTES = 8 * 1024 * 1024;
const REMEMBERED = 10_000;
// 卷不支持硬链接时 link 的回答（exFAT、有的网络共享）。
const NO_LINKS = new Set(['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EPERM']);

const homes = () => allFormats().filter((format) => format.home);

/** 一次处理 `limit` 个，回答照原来的先后。 */
async function each(items, limit, run) {
  const answers = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const at = next++;
      answers[at] = await run(items[at]);
    }
  }));
  return answers;
}

/** 按 `键 + 文件时间 + 大小` 记住算过的结果；文件变了重算。满了就清掉最早的。 */
function remembering() {
  const kept = new Map();
  return async (key, stamp, make) => {
    const had = kept.get(key);
    if (had?.stamp === stamp) return had.value;
    const value = await make();
    kept.delete(key);
    kept.set(key, { stamp, value });
    if (kept.size > REMEMBERED) kept.delete(kept.keys().next().value);
    return value;
  };
}

/**
 * 放一个新文件，不覆盖已有的（EEXIST）。先把整份写进同目录的临时文件再链接过去：写到一半失败、意外退出，`path` 上都不会有半份。
 * 临时文件清不掉不影响结果，打开这个文件时会清（buffer.mjs）。没有硬链接的卷上不放：别的放法要么会盖掉同时建出来的，要么会留下半份。
 */
export async function placeNew(path, text) {
  const temp = tempPathOf(path);
  try {
    await writeFile(temp, text, { flag: 'wx' });
  } catch (error) {
    if (error.code === 'EEXIST') throw new BufferError('unavailable', '没有建成：临时文件重名了，再试一次'); // 那份不是这里建的，不动它
    await rm(temp, { force: true }).catch(() => {});
    throw error;
  }
  try {
    await link(temp, path).catch((error) => {
      throw NO_LINKS.has(error.code) ? new BufferError('unavailable', '没有建成：这个文件夹所在的磁盘不支持硬链接，请建在别处') : error;
    });
  } finally {
    await rm(temp, { force: true }).catch(() => {});
  }
}

/** `path` 写不写得回去：写回时的临时文件名还要长一截，这块磁盘放不放得下。各种磁盘数法不一样（有的按字，有的按字节），所以问它，不自己数。 */
const fitsDisk = (path) => lstat(tempPathOf(path)).then(() => true, (error) => error.code !== 'ENAMETOOLONG');

/** 从开好的句柄读开头 `limit` 字节。 */
async function readFrom(file, size, limit) {
  const bytes = Buffer.alloc(Math.min(limit, size));
  let length = 0;
  while (length < bytes.length) {
    const { bytesRead } = await file.read(bytes, length, bytes.length - length, length);
    if (bytesRead === 0) break;
    length += bytesRead;
  }
  return bytes.subarray(0, length);
}

/** 读开头 `limit` 字节；`whole` 时比它大的不读，回答 null。不是普通文件的也是 null，不等它（命名管道）。不跟随链接。 */
async function readHead(path, limit, whole = false) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || (whole && info.size > limit)) return null;
    return await readFrom(file, info.size, limit);
  } finally {
    await file.close();
  }
}

/** 整个文件的 sha256，从开好的句柄读。 */
async function hashOf(file) {
  const hash = createHash('sha256');
  for await (const chunk of file.createReadStream({ start: 0, autoClose: false })) hash.update(chunk);
  return hash.digest('hex');
}

// 末尾断在一个字中间没关系；中间不是 UTF-8 的抛错。
const decode = (bytes) => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes, { stream: true });

/** `state`：插件状态目录；`list`、`now` 测试用。`made`：matter.mjs 的 sharedMade，图片卡面画好的那张放在哪。 */
export function createHome({ state, list = listFiles, now = () => performance.now(), made = sharedMade(state) }) {
  const titles = remembering();
  const thumbs = remembering();
  const pictures = remembering();
  const edited = remembering();

  /** 在这里打开后改过没有：版本记录里有人或助手写的一行（打开时记的那几行是 external）。只问收起来的，别的不用知道。 */
  async function changedHere(checkout, paths) {
    const known = new Set(await readdir(join(state, 'files')).catch(() => []));
    const asked = paths.map((path) => ({ path, id: fileIdOf(checkout, path) })).filter(({ id }) => known.has(id));
    const found = await each(asked, READS, async ({ path, id }) => {
      const log = join(fileDir(state, id), 'ops.jsonl');
      const { size } = await stat(log).catch(() => ({ size: 0 }));
      return size > 0 && (await edited(id, size, async () => (await readFile(log, 'utf8').catch(() => '')).split('\n').some((line) => {
        if (!/"actor":"(?:person|agent)"/.test(line)) return false; // 大多数行不用解开
        try {
          return ['person', 'agent'].includes(JSON.parse(line).actor);
        } catch {
          return false; // 没写完的半行
        }
      }))) ? path : null;
    });
    return new Set(found.filter(Boolean));
  }

  // 没有 titleOf 的格式（图片）没有标题：不读文件，名字就是带扩展名的文件名。
  const titleOf = async (checkout, { path, format, mtime, size }) => (!format.home?.titleOf ? null : titles(`${checkout}\0${path}`, `${mtime} ${size}`, async () => {
    try {
      return format.home.titleOf(decode(await readHead(join(checkout, path), format.home.headBytes)));
    } catch {
      return null;
    }
  }));
  const nameOf = ({ format, path }) => (format.home?.titleOf && stemOf(format, basename(path))) || basename(path);
  /** 交给视图的一行。 */
  const rowOf = ({ path, format, at, aside }, title) => ({ path, format: format.name, title: title ?? nameOf({ format, path }), modifiedAt: new Date(at).toISOString(), ...(aside && { aside }) });
  const rowsOf = async (checkout, files) => {
    const found = await each(files, READS, (file) => titleOf(checkout, file));
    return files.map((file, at) => rowOf(file, found[at]));
  };

  /** 归好类的全部文件，新的在前。 */
  async function all(checkout) {
    const { files, truncated, skipped } = await list(checkout);
    const mine = files.map((file) => ({ ...file, format: formatFor(file.path) })).filter(({ format }) => format?.home);
    const changed = await changedHere(checkout, mine.map(({ path }) => path).filter(asideOf));
    return { files: setAside(mine, (path) => changed.has(path)).sort((a, b) => b.at - a.at || (a.path < b.path ? -1 : 1)), more: { ...(truncated && { truncated }), ...(skipped && { skipped }) } };
  }

  /** 打的字 → { words（都要有）, whole（整个当作一个路径）}。粘贴来的绝对路径在工作目录里时，按里面的相对路径搜。 */
  async function wantedOf(checkout, query) {
    const text = query.trim().replace(/^(?:\.\/)+/, '');
    if (!isAbsolute(text)) return { words: folded(text).split(/\s+/).filter(Boolean), whole: folded(text) };
    const real = await realpath(text).catch(() => text);
    const whole = folded(inside(checkout, real) ? relative(checkout, real) : text);
    return { words: [whole], whole };
  }

  /** 打的正好是一个在的、打得开的文件：它的路径，不然 null。列不列它不管（不列的目录里的、首页不列的格式都算）。 */
  async function exactOf(checkout, text) {
    const path = await fileAt(checkout, text).catch(() => null); // 不在、是文件夹、在外面、写得不像路径
    return path && formatFor(path) ? path : null;
  }

  async function search(checkout, { query, format }) {
    const { files, more } = await all(checkout);
    const { words, whole } = await wantedOf(checkout, query);
    const has = (text) => words.every((word) => folded(text).includes(word));
    const wanted = files.filter((file) => !format || file.format.name === format);
    const titled = wanted.filter((file) => file.format.home.titleOf).slice(0, MAX_TITLES); // 图片没有标题，不占名额
    const found = new Map(await each(titled, READS, async (file) => [file, await titleOf(checkout, file)]));
    const hits = wanted.map((file) => ({ file, title: found.get(file) ?? null }))
      .filter(({ file, title }) => has(`${title ?? ''} ${file.path}`))
      // 打的正好是它的路径，排第一；收起来的在后；标题或文件名里就全有的在前；其余照时间。
      .map((hit) => ({ ...hit, rank: folded(hit.file.path) === whole ? -1 : (hit.file.aside ? 2 : 0) + (has(hit.title ?? '') || has(basename(hit.file.path)) ? 0 : 1) }))
      .sort((a, b) => a.rank - b.rank);
    const exact = await exactOf(checkout, query.trim());
    return { files: hits.slice(0, SHOWN).map(({ file, title }) => rowOf(file, title)), total: hits.length, ...(exact && !hits.some(({ file }) => folded(file.path) === folded(exact)) && { exact }), ...more };
  }

  async function groups(checkout) {
    const { files, more } = await all(checkout);
    const of = (format, hidden) => files.filter((file) => file.format === format && Boolean(file.aside) === hidden);
    const answer = await Promise.all(homes().map(async (format) => {
      const [shown, hidden] = [of(format, false), of(format, true)];
      const [rows, asides] = await Promise.all([shown, hidden].map((some) => rowsOf(checkout, some.slice(0, SHOWN))));
      return { format: format.name, total: shown.length, files: rows, aside: { total: hidden.length, why: reasonsOf(hidden), files: asides } };
    }));
    return { groups: answer.filter(({ total, aside }) => total + aside.total > 0), ...more };
  }

  /** 画好的那一张，写成页面直接能放的样子；那一张清掉了为 null。 */
  const pictureAt = async (key) => (await made.has(key) ? { picture: `data:image/webp;base64,${(await readFile(made.path(key))).toString('base64')}` } : null);

  /**
   * 照适配器的卡面（face）画的小图：`handle` 是核过的那一个。画的时候按名字重读，所以画完对一下它读到的是不是句柄里的这一份。
   * 记着的只是那一张在 made 里的编号。
   */
  async function drawn(format, real, handle, info, signal) {
    if (info.size > PICTURE_BYTES) return null;
    const side = format.home.face;
    const make = async () => {
      try {
        const face = await format.face({ real, width: side, height: side, signal });
        if (face.content !== await hashOf(handle)) throw new BufferError('unavailable', '文件刚换过');
        return face.made;
      } catch (error) {
        if (HOPELESS.has(error.code)) return null;
        throw error;
      }
    };
    const key = await pictures(real, stamp(info), make);
    if (key === null) return null;
    const had = await pictureAt(key);
    if (had) return had;
    const again = await make(); // 记着的那一张清掉了
    return again === null ? null : pictureAt(again);
  }

  /** 一张小图；没有（坏的、太大、画不了、不给的）是 null。这会儿没做成（读不出、算图没回来、文件刚换过）抛错：有没有还不知道。 */
  async function thumb(checkout, path, signal) {
    const format = typeof path === 'string' && !isAbsolute(path) ? formatFor(path) : undefined;
    const pixels = Boolean(format?.home?.face && format.face);
    if (!pixels && !format?.home?.thumb) return null;
    const file = join(checkout, path);
    if (!inside(checkout, file)) return null;
    const real = await realpath(file);
    if (real.normalize('NFC') !== file.normalize('NFC')) return null; // 列出来的都不经链接
    // 打开时整条路上不许有链接（核完到打开之间换上的也算），之后读的都认这个句柄。
    const handle = await openReal(real);
    if (!handle) return null;
    try {
      const info = await handle.stat({ bigint: true });
      if (!info.isFile()) return null;
      if (pixels) return await drawn(format, real, handle, info, signal);
      return await thumbs(real, stamp(info), async () => {
        if (info.size > THUMB_BYTES) return null;
        const bytes = await readFrom(handle, Number(info.size), THUMB_BYTES);
        try {
          return format.home.thumb(decode(bytes));
        } catch {
          return null; // 读到了，内容是坏的
        }
      });
    } finally {
      await handle.close();
    }
  }

  /**
   * 一个名字在 `parent`（真实路径）里落在哪：{ path, exists, reason? }，路径相对工作目录。
   * 同名按去掉扩展名以后比，不分大小写：已经有 `x.json.board.json` 时，新建 x 是打开它。
   */
  async function landing(checkout, parent, format, stem) {
    const place = (name) => join(relative(checkout, parent), name);
    const wanted = stem + format.extensions[0];
    const same = (await readdir(parent, { withFileTypes: true }))
      .filter(({ name }) => folded(name) === folded(wanted) || (formatFor(name) === format && folded(stemOf(format, name)) === folded(stem)))
      .sort((a, b) => (b.name === wanted) - (a.name === wanted) || (a.name < b.name ? -1 : 1));
    const file = same.find((entry) => !entry.isDirectory());
    if (file) return { path: place(file.name), exists: true };
    if (same.length > 0) return { path: place(wanted), exists: false, reason: `已经有叫 ${same[0].name} 的文件夹` };
    return { path: place(wanted), exists: false };
  }

  async function plan(checkout, { name, format }) {
    if (typeof name !== 'string' || !formatNamed(format).home?.blank) throw new BufferError('invalid', '要给出名字和能新建的格式');
    const planned = planName(name, format, allFormats());
    const answer = { format: planned.format, forced: planned.forced };
    if (!planned.path) return { ...answer, path: null, exists: false, ...(planned.reason && { reason: planned.reason }) };
    const own = formatNamed(planned.format);
    if (!own.home?.blank) return { ...answer, path: null, exists: false, reason: `不能新建${own.labels.file}` };
    const missing = { ...answer, path: null, exists: false, reason: `没有 ${planned.dir} 这个文件夹` };
    let parent;
    try {
      parent = await realpath(join(checkout, planned.dir));
      if (!(await stat(parent)).isDirectory()) return missing;
    } catch {
      return missing;
    }
    if (!inside(checkout, parent)) return { ...answer, path: null, exists: false, reason: '只能建在这个工作目录里' };
    return { ...answer, stem: planned.stem, ...(await landing(checkout, parent, own, planned.stem)) };
  }

  /** 建一个新文件；这一刻刚被别处建出来的不覆盖，回答 exists 让视图改成打开它。 */
  async function put(checkout, path, text) {
    try {
      await placeNew(join(checkout, path), text);
      return { path, exists: false };
    } catch (error) {
      if (error.code === 'EEXIST') return { path, exists: true };
      if (error instanceof BufferError) throw error;
      throw new BufferError('unavailable', `没有建成：${reasonOf(error, '没有建成')}`);
    }
  }

  return {
    /** 几个已知的文件（{ path, mtime, size }）各叫什么：{ path, title }，和 files 里的同一个标题。 */
    async named(checkout, files) {
      return Promise.all(files.map(async (file) => {
        const known = { ...file, format: formatFor(file.path) };
        return { path: file.path, title: await titleOf(checkout, known) ?? nameOf(known) };
      }));
    },

    async files(checkout, { query = '', format }) {
      if (typeof query !== 'string') throw new BufferError('invalid', 'query 应为字符串');
      if (format !== undefined) formatNamed(format);
      return query.trim() ? search(checkout, { query, format }) : groups(checkout);
    },

    /**
     * 回答 { thumbs, later?, failed? }：`thumbs` 和 `paths` 一一对应，没有的是 null。另两样是下标，它们在 thumbs 里也是 null，可不是「没有」：
     * `later` 这一次没轮到，页面接着再要；`failed` 轮到了、这会儿没做成，页面别记，下回画列表再要。
     * 头一个总是做完的，不会没完没了地问。`signal`：页面不要了，手上这一张停下，后面的不做。
     */
    async thumbs(checkout, { paths }, signal) {
      if (!Array.isArray(paths) || paths.length > MAX_THUMBS) throw new BufferError('invalid', `paths 应为最多 ${MAX_THUMBS} 个路径`);
      const until = now() + THUMBS_MS;
      const found = paths.map(() => null), later = [], failed = [];
      let size = 0, full = false;
      // 一个一个来：解析是同步的，中间让别的请求插进来。
      for (const [at, path] of paths.entries()) {
        if (signal?.aborted || full || (at > 0 && now() > until)) {
          later.push(at);
          continue;
        }
        const one = await thumb(checkout, path, signal).catch((error) => (isGone(error) ? null : undefined)); // undefined：没做成
        const length = one?.picture?.length ?? 0;
        if (signal?.aborted && !one) later.push(at);
        else if (one === undefined) failed.push(at);
        else if (at > 0 && size + length > ANSWER_BYTES) {
          full = true;
          later.push(at);
        } else {
          found[at] = one;
          size += length;
        }
      }
      return { thumbs: found, ...(later.length > 0 && { later }), ...(failed.length > 0 && { failed }) };
    },

    /** `dry`：只回答会存成什么。 */
    async create(checkout, { name, format, dry }) {
      const { stem, ...planned } = await plan(checkout, { name, format });
      if (dry) return planned;
      if (planned.reason || !planned.path) throw new BufferError('invalid', planned.reason ?? '先起个名字');
      if (planned.exists) return { format: planned.format, path: planned.path, exists: true };
      return { format: planned.format, ...(await put(checkout, planned.path, formatNamed(planned.format).home.blank(stem))) };
    },

    /**
     * 路径指着一个不列出来的文件（普通 .json），里面是不是哪一种格式的内容。`dry` 时回答
     * { state: 'missing' }、{ state: 'refused', reason } 或 { state: 'ready', format, title, path（会存成哪个文件）, exists }；否则在旁边另存一份，回答 { path, exists }。原文件不动。
     */
    async adopt(checkout, { path, dry }) {
      if (typeof path !== 'string' || !path.trim()) throw new BufferError('invalid', '要给出文件路径');
      const refuse = (reason) => {
        if (dry) return { state: 'refused', reason };
        throw new BufferError('bad_file', reason);
      };
      const missing = () => {
        if (dry) return { state: 'missing' };
        throw new BufferError('not_found', `文件不存在：${path}`);
      };
      const given = path.trim();
      const real = await realpath(isAbsolute(given) ? given : join(checkout, given)).catch(() => null);
      if (!real) return missing();
      const name = basename(real);
      if (!inside(checkout, real)) return refuse(`${name} 不在这个工作目录里`);
      const format = formatFor(name) ? undefined : homes().find(({ home }) => home.adopt?.extensions.some((end) => name.toLowerCase().endsWith(end)));
      if (!format || !(await stat(real)).isFile()) return missing();
      const bytes = await readHead(real, ADOPT_BYTES, true).catch(() => undefined);
      if (!bytes) return refuse(`${name} ${bytes === null ? '太大了，打不开' : '读不出来'}`);
      let content;
      try {
        content = format.home.adopt.read(decode(bytes));
      } catch (error) {
        return refuse(`${name} ${error instanceof BufferError ? error.message : '读不出来'}`);
      }
      const stem = stemOf(format, name) || name;
      const { reason, ...place } = await landing(checkout, dirname(real), format, stem);
      if (reason) return refuse(reason);
      if (!place.exists && !(await fitsDisk(join(checkout, place.path)))) return refuse('文件名太长了，改短一点再另存');
      if (dry) return { state: 'ready', format: format.name, title: content.title ?? stem, ...place };
      return place.exists ? place : put(checkout, place.path, content.text(content.title ?? stem));
    },
  };
}
