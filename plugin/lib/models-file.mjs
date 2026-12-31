// 一份下回来（或人交上来）的文件认不认得、够不够长、内容对不对：只在这里判。模块（models.mjs）和下载进程（models-fetch.mjs）都用它。
// 只有「没有这个文件」算没有；别的读不出（没权限、磁盘出错、打开的文件太多）照样抛出去，不能当成没有。
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';

/**
 * `spec`：{ size, sha256 }。回答 'absent'（没有）、'short'、'long'、'wrong'（够长但内容不对，或者那儿不是个文件）、'good'。
 * 不给 `deep` 只看长短：成品只从核过内容的文件改名得来，平时看长短就够；核内容要把整份读一遍。
 */
export async function judge(path, { size, sha256 }, { deep = false } = {}) {
  let found;
  try {
    found = await stat(path);
  } catch (error) {
    if (error.code === 'ENOENT') return 'absent';
    throw error;
  }
  if (!found.isFile()) return 'wrong';
  if (found.size !== size) return found.size < size ? 'short' : 'long';
  if (!deep) return 'good';
  const hash = createHash('sha256');
  try {
    for await (const chunk of createReadStream(path)) hash.update(chunk);
  } catch (error) {
    if (error.code === 'ENOENT') return 'absent';
    throw error;
  }
  return hash.digest('hex') === sha256 ? 'good' : 'wrong';
}
