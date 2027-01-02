// 助手的回话里，哪几个链接指着它这一轮新做出来的文件：小条上那颗「打开」照这个画（docs/module-api.md 第 10 节「点着词说的」）。
import { stat } from 'node:fs/promises';
import { isAbsolute, relative } from 'node:path';
import { fileDir, linkedFile, rootsOf } from './files.mjs';
import { formatFor } from './formats/index.mjs';
import { hrefsIn } from './oa/comment-links.mjs';

const MOST = 3; // 一句话最多记几份

/** 一份文件什么时候建的，毫秒；系统不记这个的是 0，没有这份文件的也是。 */
export const bornAt = (path) => stat(path).then(({ birthtimeMs }) => birthtimeMs, () => 0);

/** 写的地址 → 相对工作目录的路径；不是这样的文件是 undefined。绝对路径落在工作目录里的也认。 */
function pathOf(href, root) {
  let path;
  try {
    path = decodeURIComponent(href.split(/[?#]/)[0]);
  } catch {
    return undefined;
  }
  if (isAbsolute(path)) path = [root.given, root.checkout].map((base) => relative(base, path)).find((one) => one && !one.startsWith('..') && !isAbsolute(one));
  return !path || /^[a-z][a-z0-9+.-]*:/i.test(path) ? undefined : path.replace(/^(?:\.\/)+/, '');
}

/**
 * `text` 里的链接指着的文件，回答相对工作目录的路径，最多 {@link MOST} 个。要都对上：在会话 `session` 的工作目录里、不是 `id` 自己、
 * 建立时间不早于 `since`（这一轮什么时候交出去的）、早于 `until`（下一轮什么时候交出去的，没有下一轮不给）。系统不记建立时间的不算。认不出、读不到的跳过，从不抛。
 * 整份换掉的写法会让老文件的建立时间变新：在这一轮以前就登记过的，也不算新的。
 */
export async function filesMade({ host, state, born = bornAt }, { id, session, text, since, until }) {
  const hrefs = hrefsIn(text);
  const [from, to] = [Date.parse(since), until === undefined ? Infinity : Date.parse(until)];
  if (hrefs.length === 0 || Number.isNaN(from)) return [];
  const roots = await rootsOf(host, session).catch(() => []);
  const found = [];
  for (const href of hrefs) {
    const path = roots.length > 0 && pathOf(href, roots[0]);
    if (!path) continue;
    try {
      const file = await linkedFile(host, state, { session, path }, { roots, formatFor });
      if (file.id === id || file.place || found.includes(file.path)) continue;
      const known = await born(fileDir(state, file.id));
      const made = await born(file.absolute);
      if (!(made >= from) || (to !== Infinity && made >= to) || (known > 0 && known < from)) continue;
      found.push(file.path);
    } catch {
      continue;
    }
    if (found.length === MOST) break;
  }
  return found;
}
