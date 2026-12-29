// 「上次看过的」：手机上重新进来，原来那几个标签不一定还在，从首页这一行找回来。只有没带文件的那个首页有。
// 页面不知道哪份关了、什么时候重新进来的，只看时刻：那一格（unsent.mjs 的 seen）里没有这个会话的记号，就当是重新进来头一次，
// 问模块要最近看过的几份，连同模块那边的时刻一起记下；以后露出来就带着记号再问，记下以后又看过的、现在有页开着的不列，都没有了这一行就没了。
import { formatFor } from './formats/index.mjs';
import { call } from './service.mjs';

/** 刚退出又进来的，模块还当原来那几页开着：过这么久再问一次（比 lib/focus.mjs 的 GRACE_MS 长）。 */
const LATER_MS = 12_000;

/** `cell`：那一格里的记号 { read(session), write(session, { at, ids }) }；`coda`、`page`、`ask`、`timers`：测试给的。回答 { watch(draw, signal) }：draw 每次给全部的行 [{ id, path, name, icon }]。 */
export function createViewed({ session, on, cell, ask = call, coda = globalThis.window?.coda, page = globalThis.document, timers = globalThis }) {
  return {
    watch(draw, signal) {
      let turn = 0;
      let timer = null;
      const look = async (later = true) => {
        timers.clearTimeout(timer);
        if (signal.aborted || page?.visibilityState === 'hidden') return;
        const mine = (turn += 1);
        const mark = cell.read(session);
        if (mark?.ids.length === 0) return draw([]);
        try {
          const { at, ids, files } = await ask('boards/viewed', { session, on, ...(mark ? { since: mark.at, ids: mark.ids } : {}) }, { signal });
          if (signal.aborted || mine !== turn) return;
          if (!mark) cell.write(session, { at, ids });
          draw(files.flatMap(({ id, path, title }) => (formatFor(path) ? [{ id, path, name: formatFor(path).nameOf(path, title), icon: formatFor(path).icon }] : [])));
          if (later && files.length < ids.length) timer = timers.setTimeout(() => look(false), LATER_MS);
        } catch {
          // 问不到就先没有这一行：旧版模块没有这条路由，一时连不上的下次露出来再问。
        }
      };
      page?.addEventListener?.('visibilitychange', () => look(), { signal });
      const off = coda?.on?.('visibility', (value) => {
        if (value !== false && value?.visible !== false) look();
      });
      signal.addEventListener('abort', () => {
        timers.clearTimeout(timer);
        off?.dispose?.();
        if (typeof off === 'function') off();
      }, { once: true });
      void look();
    },
  };
}
