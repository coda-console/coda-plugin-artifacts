// 一个会话开着、开过哪几份（「上次打开」）存在 last/<散列>.json，这里只管读。怎么认、怎么记见 screens.mjs，写和路由在 boards.mjs；
// 焦点（focus.mjs）重启以后也从这里补一次：助手指着的那份人开过没有，靠它说。
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BufferError } from './errors.mjs';
import { sha256 } from './files.mjs';
import { viewsOf } from './screens.mjs';

/** 会话编号来自请求体，散列后作文件名。 */
export const lastPath = (state, session) => join(state, 'last', `${sha256(session).slice(0, 24)}.json`);

/** 没有、坏了都当没有记录。一时读不出的不能当没有：接着就会拿空的整份盖掉。 */
export const readLast = (state, session) => readFile(lastPath(state, session), 'utf8').then(JSON.parse).catch((error) => {
  if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
  throw new BufferError('unavailable', '开着哪几份的记录一时读不出，过一会儿再试');
});

/** 记着的几个画面：{ saved（整份，不是这个会话的为 null）, views }。 */
export async function readViews(state, session) {
  const saved = await readLast(state, session);
  return saved?.session === session ? { saved, views: viewsOf(saved) } : { saved: null, views: [] };
}
