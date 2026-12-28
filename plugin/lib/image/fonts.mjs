// 改字时页面用的字体：就是后台画字的那一套（type.mjs 的 fontHome）。GET /fonts/index.css、/fonts/files/<名字>.woff2。
// 能取的只有 index.css 和它自己列着的那几块，别的一律没有；头一回有人要才读名单。
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BufferError } from '../errors.mjs';
import { fontHome } from './type.mjs';

let names = null;

/** `path`：index.css，或 files/ 下的一块 → { bytes, type }。 */
export async function fontFile(path) {
  const home = fontHome(), css = 'index.css';
  names ??= new Set([css, ...(await readFile(join(home, css), 'utf8')).matchAll(/url\(\.\/(files\/[\w-]+\.woff2)\)/g).map(([, name]) => name)]);
  if (!names.has(path)) throw new BufferError('not_found', '没有这个字体文件');
  return { bytes: await readFile(join(home, path)), type: path === css ? 'text/css; charset=utf-8' : 'font/woff2' };
}
