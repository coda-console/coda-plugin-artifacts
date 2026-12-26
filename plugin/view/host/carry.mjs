// 「另一个会话里还有 3 条批注、12 个版本　接过来」：左上名字那一层、版本下面的那一行（docs/module-api.md 第 17 节）。
// 能自动接的模块在打开时已经接了，这里只有等人点的。接上了不弹东西：模块叫页面重取（事件流里的 reset），页面自己重新连上，批注和版本当场出来。
import { call } from './service.mjs';

const LIMIT_MS = 30_000; // 图多的一本要抄一会儿

/** 各有几条，没有的不说。 */
export function carryText({ threads, versions }) {
  const parts = [threads > 0 && `${threads} 条批注`, versions > 0 && `${versions} 个版本`].filter(Boolean);
  return `另一个会话里还有 ${parts.join('、')}`;
}

/**
 * `id`：文件编号；`changed()`：那一行变了。回答 { row(), ask() }：
 * row() 是给外框的那一行 { text, go?（没有就只有字）, busy? }，没有为 undefined；ask() 去问一次有没有。
 */
export function createCarry({ id, signal, changed }) {
  const path = `files/files/${id}/carry`;
  let found = null; // { from, threads, versions }
  let failed = null; // 上一次没接上的原因
  let busy = false;
  let asked = 0;
  const set = (next) => {
    ({ found = found, failed = failed, busy = busy } = next);
    if (!signal.aborted) changed();
  };
  async function ask() {
    if (busy) return;
    const mine = ++asked;
    try {
      const answer = await call(path, undefined, { signal });
      if (mine === asked && !busy) set({ found: answer.found, failed: null });
    } catch {
      // 问不到就照上一次的
    }
  }
  async function go() {
    if (busy || !found) return;
    asked += 1; // 路上的那次问的是接之前的
    const { from } = found; // 接的就是这一行说的那一份
    set({ busy: true, failed: null });
    try {
      await call(path, { from }, { signal, limit: LIMIT_MS });
      set({ busy: false, found: null });
    } catch (error) {
      // 说是没接上，或者没听到准话：都再问一次还有没有，照现在的说。
      const { found: left } = await call(path, undefined, { signal }).catch(() => ({ found }));
      // 换成另一份了：这一行直接说现在的，再点才接。
      if (left && left.from !== from) set({ busy: false, found: left, failed: null });
      else set({ busy: false, found: left, failed: error.code === 'conflict' ? error.message : left ? '没接上，再点一次' : null });
    }
  }
  return {
    row: () => (found || failed ? { text: failed ?? carryText(found), ...(found ? { go, busy } : {}) } : undefined),
    ask,
  };
}
