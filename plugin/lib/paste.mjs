// 粘贴图片的服务（coda.serve 的 paste 服务，视图里是 coda-view://service/paste/…）。
// Mac 上在 Finder 里复制图片，剪贴板里只有文件的路径（视图读不到文件本身），编辑器贴进来的是路径文字。
// 编辑器认出「图片文件的路径」时经这里按路径读文件，当作粘贴的图片插入。只认会话工作目录之内的文件、图片扩展名（都按解开链接后的路径），有大小上限。
//   POST /image   { session, path } → { name, type, size, data（base64） }
//   path 是绝对路径、file:// 地址，或相对会话工作目录的路径。
// 错误码：invalid（参数不对、不是图片）、outside_workspace（不在工作目录内）、not_found（没有这个文件）、too_large（超过上限）。
import { readFile, realpath, stat } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BufferError } from './errors.mjs';
import { workspaceOf } from './files.mjs';
import { failure, json, readBody } from './service.mjs';

/** 扩展名 → 类型：OA 编辑器能插入的图片。 */
export const IMAGE_TYPES = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.avif': 'image/avif', '.bmp': 'image/bmp',
};
/** 读的上限（字节）。编辑器插入时还会再压小（没有上传时压到 70 KB 以内）。 */
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

const inside = (root, path) => {
  const rel = relative(root, path);
  return rel !== '' && !isAbsolute(rel) && rel.split(sep)[0] !== '..';
};

/** 按路径读工作目录里的一张图片：{ name, type, size, data }。 */
export async function readWorkspaceImage(checkout, path) {
  if (typeof path !== 'string' || !path) throw new BufferError('invalid', '要给出图片路径');
  let file = path;
  if (file.startsWith('file://')) {
    try {
      file = fileURLToPath(file);
    } catch {
      throw new BufferError('invalid', `不是本机文件地址：${path}`);
    }
  }
  const type = IMAGE_TYPES[extname(file).toLowerCase()];
  if (!type) throw new BufferError('invalid', `不是图片文件：${basename(file)}`);
  let real;
  try {
    real = await realpath(isAbsolute(file) ? file : join(checkout, file));
  } catch {
    throw new BufferError('not_found', `文件不存在：${path}`);
  }
  if (!inside(checkout, real)) throw new BufferError('outside_workspace', '只能贴会话工作目录里的图片');
  // 解开链接后再认一次扩展名：x.png 链到工作目录里别的文件时不读。
  if (IMAGE_TYPES[extname(real).toLowerCase()] !== type) throw new BufferError('invalid', `不是图片文件：${basename(real)}`);
  const info = await stat(real);
  if (!info.isFile()) throw new BufferError('not_found', `不是文件：${path}`);
  if (info.size > MAX_IMAGE_BYTES) throw new BufferError('too_large', `图片超过 ${MAX_IMAGE_BYTES / 1024 / 1024} MB`);
  const bytes = await readFile(real);
  return { name: basename(real), type, size: bytes.length, data: bytes.toString('base64') };
}

export function pasteHandler(host) {
  return async (request) => {
    const url = new URL(request.url);
    try {
      if (request.method !== 'POST' || url.pathname !== '/image') throw new BufferError('not_found', '没有这个地址');
      const { session, path } = await readBody(request);
      if (typeof session !== 'string' || !session) throw new BufferError('invalid', '要给出会话');
      const { checkout } = await workspaceOf(host, session);
      return json(await readWorkspaceImage(checkout, path));
    } catch (error) {
      return failure(error);
    }
  };
}
