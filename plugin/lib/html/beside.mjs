// 网页旁边的文件：框里的网页按相对地址要样式、脚本、图片、字体时，由这里读。只有模块用（引 node:）。
// 框里的网页不可信：不给的一律回答 null，不说为什么（不在、不许、太大、读不了都一样）。
import { constants } from 'node:fs';
import { open, readlink, realpath } from 'node:fs/promises';
import { dirname, extname, join, relative, sep } from 'node:path';
import { inside } from '../files.mjs';

/** 单个文件的上限（字节）。 */
export const MAX_BESIDE_BYTES = 32 * 1024 * 1024;
const CHUNK = 256 * 1024;

/** 扩展名 → 类型：和客户端给隔离框放行的那张表一样，都是网页不用读内容就能用的。 */
const TYPES = {
  '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.apng': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.bmp': 'image/bmp', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
};
const typeOf = (path) => TYPES[extname(path).toLowerCase()] ?? null;

/** 地址里的一段段名字，只解码一次；有一段不许就是 null。点开头的包括 . 和 ..。 */
function namesOf(path) {
  if (typeof path !== 'string' || /[?#]/.test(path)) return null;
  try {
    const names = path.split('/').map(decodeURIComponent);
    return names.some((name) => name === '' || name.startsWith('.') || /[/\\\0]|^[a-z]:/i.test(name)) ? null : names;
  } catch {
    return null; // 解不开的 %
  }
}

/**
 * 打开 `real`（解开链接后的路径），打开的一定就是它：核过之后有人把路上哪一段换成了链接，就不打开。
 * macOS 打开时路上有链接就失败；Linux 打开以后问系统打开的是哪个；别的系统没有办法核，不给。
 */
export async function openReal(real) {
  const flags = constants.O_RDONLY | constants.O_NONBLOCK;
  if (process.platform === 'darwin') return open(real, flags | 0x20000000); // O_NOFOLLOW_ANY，node 没有给名字
  if (process.platform !== 'linux') return null;
  const handle = await open(real, flags | constants.O_NOFOLLOW);
  if ((await readlink(`/proc/self/fd/${handle.fd}`).catch(() => null)) === real) return handle;
  await handle.close();
  return null;
}

/** 边读边给，恰好 `size` 字节；读完、读不下去、调用方停了都关掉文件。读的中间文件变短了按出错算，不拿半份充数。 */
function streamOf(handle, size, signal) {
  let at = 0;
  let abort;
  const close = () => {
    signal?.removeEventListener('abort', abort);
    return handle.close().catch(() => {});
  };
  return new ReadableStream({
    start(controller) {
      abort = () => {
        controller.error(signal.reason);
        close();
      };
      if (signal?.aborted) abort();
      else signal?.addEventListener('abort', abort, { once: true });
    },
    async pull(controller) {
      try {
        if (at < size) {
          const { bytesRead, buffer } = await handle.read(new Uint8Array(Math.min(CHUNK, size - at)), 0, undefined, at);
          if (signal?.aborted) return;
          if (bytesRead === 0) throw new Error('文件读到一半变短了');
          at += bytesRead;
          controller.enqueue(buffer.subarray(0, bytesRead));
        }
        if (at < size) return;
        await close();
        controller.close();
      } catch (error) {
        await close();
        controller.error(error);
      }
    },
    cancel: close,
  }, { highWaterMark: 0 });
}

/**
 * 读网页旁边的一个文件：{ type, size, body（ReadableStream） }，不给的回答 null。
 * - `file`：网页文件的真实路径（登记时核过在工作目录里）。文件按解开链接后的路径核，要在这个文件夹里，也就在工作目录里；文件夹后来被换成链接的，一个都不给。
 * - `path`：地址里网页所在文件夹之后的那一段，还没解码，不带 `?`、`#`。
 * - `signal`：调用方停了就停。拿到的 body 要读完、取消，或让 signal 停下，否则文件一直开着。
 */
export async function readBeside({ file, path, signal }) {
  const names = namesOf(path);
  const type = names && typeOf(names.at(-1));
  if (!type) return null;
  const folder = dirname(file);
  let handle = null;
  try {
    const real = await realpath(join(folder, ...names));
    // 解开链接后再认一次：链到文件夹外面的、点开头的、别的类型的不给。
    if (!inside(folder, real) || typeOf(real) !== type || relative(folder, real).split(sep).some((name) => name.startsWith('.'))) return null;
    handle = await openReal(real);
    const info = await handle?.stat();
    if (!info?.isFile() || info.size > MAX_BESIDE_BYTES) {
      await handle?.close();
      return null;
    }
    return { type, size: info.size, body: streamOf(handle, info.size, signal) };
  } catch {
    await handle?.close().catch(() => {});
    return null;
  }
}
