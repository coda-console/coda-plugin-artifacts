// 「开着的几份」：左上那一层最上面一段、「全部文件」里的头一段，和小点。开着哪几份归 screen.mjs，这里配上标题、图标，记着哪几份该亮点。
// 该亮点的：助手指着、人还没看过的。眼前有文件时随助手指着的一起取来（capabilities/focus.mjs）；停在首页没有事件流，露着的时候隔几秒问一次，
// 模块也靠这一问知道首页还开着（lib/focus.mjs 的 home）。模块是旧版、没有这条路由时就不问了。
import { formatFor } from './formats/index.mjs';
import { call } from './service.mjs';

export const ASK_MS = 5000;

/** `screen`：screen.mjs 的那一份；`page`、`ask`、`timers`：测试给的。 */
export function createOpened({ screen, ask = call, page = globalThis.document, timers = globalThis }) {
  const titles = new Map(); // 文件编号 → 标题
  const dots = new Map(); // 会话 → 该亮点的几份
  const away = new Set(); // 模块没说照名字开得到的（换了工作目录、文件没了、一时读不出）
  const listeners = new Set();
  const changed = (session) => {
    for (const listener of [...listeners]) listener(session);
  };
  screen.onChange(changed);
  const ids = (session) => screen.files(session).map((one) => one.id);
  const dotted = (session, id) => dots.get(session)?.has(id) === true;
  const titled = (id, title) => {
    if (title === undefined || titles.get(id) === title) return false;
    titles.set(id, title);
    return true;
  };
  const called = (id, path) => formatFor(path)?.nameOf(path, titles.get(id)) ?? path;
  /** 现在该亮点的是 `list`。 */
  const lit = (session, list) => {
    const next = new Set(Array.isArray(list) ? list : []);
    if (next.symmetricDifference(dots.get(session) ?? new Set()).size === 0) return;
    dots.set(session, next);
    changed(session);
  };

  return {
    ids,
    dotted,
    lit,
    /** 这一份的人看过了。 */
    saw: (session, id) => lit(session, [...dots.get(session) ?? []].filter((one) => one !== id)),
    /** 这一份叫什么：编辑器说的，或模块的 /recent 连名单一起说的 [{ id, title }]。 */
    titled,
    called,
    /** `asked`：问的是哪几份；没说到的，会话现在照名字开不到，或一时说不清：都不占名字。 */
    named(session, list, asked = []) {
      const known = new Set((list ?? []).map((one) => one.id));
      const moved = list ? asked.filter((id) => away.has(id) === known.has(id)) : [];
      for (const id of moved) if (!away.delete(id)) away.add(id);
      if ((list ?? []).map(({ id, title }) => titled(id, title)).some(Boolean) || moved.length > 0) changed(session);
    },
    /** 名单占着的名字，别处不再列；开不到的不占：同一个名字现在是另一份。 */
    taken: (session) => screen.files(session).filter((one) => !away.has(one.id)).map((one) => one.name),
    /** 名单，照打开的先后：[{ id, path, name, icon, here?, dot? }]；`here`：眼前那一份的编号。 */
    rows: (session, here = null) => screen.files(session).map(({ id, name: path }) => {
      return { id, path, name: called(id, path), icon: formatFor(path)?.icon ?? '', ...(id === here ? { here: true } : {}), ...(id !== here && dotted(session, id) ? { dot: true } : {}) };
    }),
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /**
     * 停在首页，`signal` 中止时说一声不在首页了：名单还没问到就接着问；名单上的（后到的也是）问标题、照名字开不开得到，没问成的下一趟再问；
     * 露着的时候隔一会儿问一趟哪几份该亮点。
     */
    watch(session, signal) {
      let asked = new Set(); // 问过标题的；没问成的不算
      const name = () => {
        const list = ids(session);
        const more = list.some((id) => !asked.has(id));
        asked = new Set(list);
        if (more) ask('boards/recent', { session, opened: list }, { signal }).then(({ opened }) => signal.aborted || this.named(session, opened, list)).catch(() => {
          for (const id of list) asked.delete(id);
        });
      };
      signal.addEventListener('abort', this.onChange((of) => of === session && name()), { once: true });
      name();
      screen.catchUp(session);
      const view = `h-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      let timer = null;
      let met = false;
      const look = async () => {
        timers.clearTimeout(timer);
        if (signal.aborted || page?.visibilityState === 'hidden') return;
        name();
        try {
          const { beside } = await ask('files/home', { view, session, files: ids(session) }, { signal, limit: ASK_MS });
          met = true;
          if (signal.aborted) return;
          lit(session, beside);
        } catch (error) {
          if (error?.code === 'not_found') return;
        }
        timers.clearTimeout(timer);
        if (!signal.aborted) timer = timers.setTimeout(look, ASK_MS);
      };
      page?.addEventListener?.('visibilitychange', look, { signal });
      signal.addEventListener('abort', () => {
        timers.clearTimeout(timer);
        if (met) ask('files/home', { view, session, files: ids(session), gone: true }, {}).catch(() => {});
      }, { once: true });
      void look();
    },
  };
}
