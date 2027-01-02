// 交给格式适配器办事用的东西：算出来的放哪、原料在哪、放图要的几样。和文件格式无关，适配器自己不碰登记和目录。
import { randomBytes } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { BufferError } from './errors.mjs';
import { besideOf, confine, locateFile, nameOf } from './files.mjs';
import { placeNew } from './home.mjs';
import { inLine } from './turns.mjs';

const LOST = '原料不在了，或者坏了';

/**
 * 一份成品文件（编号 `id`，登记信息 `meta`）的一套：
 * - `beside(path)`：它旁边的一个文件（files.mjs 的 besideOf），和 parse 拿到的是同一个；
 * - `store`：算出来的那一格（matter.mjs 的 made）；`signal`：不要了；
 * - `held(原料编号)` → 路径，没留着为 null（算出来的不算原料）；`source(原料编号)` → 路径，没留着就抛；
 * - `past`：照从前的一版算的，它的原件可能已经清掉了（格式的 originals）；
 * - `from(src, run)`：要用到原图 `src` 的活。用工作目录的文件时，期间换过就丢掉这次结果并重做（buffer.mjs 的 original）。
 */
export function handFor({ buffer, matter, id, meta, signal, past = false }) {
  const held = async (key) => (await matter.hold(id, key))?.path ?? null;
  const source = async (key) => {
    const path = await held(key);
    if (path === null) throw new BufferError('bad_file', LOST, { final: true });
    return path;
  };
  return {
    id, signal, past, held, source, store: matter.made(id), put: (path) => matter.putFile(id, path), beside: besideOf(meta),
    from: (src, run) => buffer.original(id, src, (path) => run((key) => (key === src ? path : source(key)))),
  };
}

/**
 * 放图要的几样（格式适配器的 intake）：`locate(路径)` 照会话的规矩找文件，`held(原料编号)` → 路径，没交上来为 null，`original(原图编号, run)` 同 buffer.mjs 的，
 * `put(绝对路径)` 留成原料，`convert(绝对路径, { max, side })` 转一份，`store` 是这份文件算出来的那一格，`signal` 不要了。
 * 转出来的临时放着，用完叫 `done()`。
 */
export function intakeHands({ buffer, host, state, session, matter, id, format, signal }) {
  return {
    async locate(path) {
      const { checkout, path: rel } = await locateFile(host, state, { session, path, only: format }).catch((error) => {
        if (error.code === 'not_board') throw new BufferError('invalid', error.message);
        throw error;
      });
      return join(checkout, rel);
    },
    original: (src, run) => buffer.original(id, src, run),
    store: matter.made(id), signal,
    ...stepHands({ matter, id, format, signal }),
  };
}

/** 人的动作要的几样（格式适配器的 ready）：`held(原料编号)` → 路径，没交上来为 null；`put`、`convert`、`done` 同上。 */
export function stepHands({ matter, id, format, signal }) {
  const made = [];
  return {
    held: async (key) => (await matter.hold(id, key))?.path ?? null,
    put: (path) => matter.putFile(id, path),
    async convert(path, { max, side }) {
      const { dir } = matter.made(id), to = join(dir, `${randomBytes(12).toString('hex')}.part`);
      await mkdir(dir, { recursive: true });
      made.push(to);
      return { path: to, ...await format.convert({ src: path, to, max, side, signal }) };
    },
    done: () => Promise.all(made.map((path) => rm(path, { force: true }).catch(() => {}))),
  };
}

/** 把一份新文件放在 `meta` 旁边，叫「原名 2」，有了就 3，不盖掉已有的。`read()`：内容（字节或流），每试一个名字要一回。回答对外的名字。 */
export async function placeBeside(meta, extension, read) {
  await confine(meta);
  const folder = dirname(meta.path), stem = basename(meta.path, extname(meta.path));
  for (let n = 2; ; n += 1) {
    const path = join(folder, `${stem} ${n}${extension}`), absolute = join(meta.checkout, path);
    try {
      await inLine(absolute, () => placeNew(absolute, read()));
      return nameOf({ ...meta, path });
    } catch (error) {
      if (error.code !== 'EEXIST') throw new BufferError('write_failed', `没存成：${error instanceof BufferError ? error.message : `写不进这个文件夹（${error.code ?? error.message}）`}`);
    }
  }
}
