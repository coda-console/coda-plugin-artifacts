// 「开着的几份」：左上那一层最上面一段、「全部文件」里的头一段，和小点。开着哪几份归 screen.mjs，这里配上标题、图标，记着哪几份该亮点。
// 该亮点的：助手指着、人还没看过的。眼前有文件时随助手指着的一起取来（capabilities/focus.mjs）；停在首页没有事件流，露着的时候隔几秒问一次，
// 模块也靠这一问知道首页还开着（lib/focus.mjs 的 home）。模块是旧版、没有这条路由时就不问了。
// 一份文件一个标签的页没有名单，也不亮哪几份的点：模块说这个会话开过的几份里助手指着哪几份，这里配上名字，
// 左上那一层和首页各列几行（pointed）。名字、现在照名字打不打得开先问一声：确认开不到的不列；说不清的、没问成的照文件名列，下回收到（lit）再问，都问清了才算数。
import { formatFor, listedName } from './formats/index.mjs';
import { call } from './service.mjs';
import { ALWAYS } from './shown.mjs';

export const ASK_MS = 5000;

/** `screen`：screen.mjs 的那一份；`alone`：一份文件一个标签的页，是 { on, touched }（同 focus.mjs 的）；`shown`：这一页露着没有（shown.mjs）；`ask`、`timers`：测试给的。 */
export function createOpened({ screen, alone = null, ask = call, shown = ALWAYS, timers = globalThis }) {
  const titles = new Map(); // 文件编号 → 标题
  const dots = new Map(); // 会话 → 该亮点的几份
  const away = new Set(); // 模块没说照名字开得到的（换了工作目录、文件没了、一时读不出）
  const points = new Map(); // 会话 → { key, rows: [{ id, path, say }]（收到的原样）, names: Map(编号 → 对外的名字；null 确认开不到；undefined 问过、说不清), asking, told（上回说出去时列着的） }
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
  /** 一句话里说到的这一份（「正开着的」那个叫法）。 */
  const called = (id, path) => formatFor(path)?.nameOf(path, titles.get(id)) ?? path;
  const listed = (id, path) => listedName(formatFor(path), path, titles.get(id));
  /** 还没问过的先不列，确认开不到的不列。 */
  const pointed = (session) => {
    const { rows = [], names } = points.get(session) ?? {};
    return rows.flatMap((one) => {
      if (!names.has(one.id) || names.get(one.id) === null) return [];
      const path = names.get(one.id) ?? one.path;
      return [{ ...one, path, name: listed(one.id, path) }];
    });
  };
  const point = async (session, rows) => {
    const key = JSON.stringify(rows);
    const was = points.get(session) ?? { key: '[]', rows: [], names: new Map(), told: '[]' };
    const mine = was.key === key ? was : { key, rows, names: new Map([...was.names].filter(([id, path]) => path !== null && rows.some((one) => one.id === id))), told: was.told }; // 只是话变了的，名字早知道
    const owed = rows.map((one) => one.id).filter((id) => mine.names.get(id) === undefined);
    if (mine === was && (was.asking || owed.length === 0)) return;
    points.set(session, mine);
    if (owed.length > 0) {
      mine.asking = true;
      const { opened = [], unsure } = await ask('boards/recent', { session, opened: owed }, { limit: ASK_MS }).catch(() => ({ unsure: owed }));
      mine.asking = false;
      if (points.get(session) !== mine) return;
      const known = new Map(opened.map((one) => [one.id, one]));
      for (const { id, title } of opened) titled(id, title);
      for (const id of owed) {
        if (known.has(id)) mine.names.set(id, known.get(id).path);
        else if (unsure) mine.names.set(id, unsure.includes(id) ? undefined : null);
        else mine.names.delete(id); // 旧版模块没这一项，分不出是没有还是说不清：先不列，下回再问
      }
    }
    const told = JSON.stringify(pointed(session));
    if (told === mine.told) return;
    mine.told = told;
    changed(session);
  };
  /** 现在该亮点的是 `list`；一份文件一个标签的，助手指着的是 `pointed` 那几份。 */
  const lit = (session, list, pointed) => {
    if (alone) return void point(session, Array.isArray(pointed) ? pointed : []);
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
      return { id, path, name: listed(id, path), icon: formatFor(path)?.icon ?? '', ...(id === here ? { here: true } : {}), ...(id !== here && dotted(session, id) ? { dot: true } : {}) };
    }),
    /** 助手指着的别的几份：[{ id, path, name, say }]，后指的在前。只有一份文件一个标签的页有。 */
    pointed,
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
      const mine = () => (alone ? { alone: true, on: alone.on, ...(alone.touched ? { touched: alone.touched.at() } : {}), files: [] } : { files: ids(session) });
      const view = `h-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      let timer = null;
      let met = false;
      const look = async () => {
        timers.clearTimeout(timer);
        if (signal.aborted || !shown.now()) return;
        name();
        try {
          const { beside, pointed } = await ask('files/home', { view, session, ...mine() }, { signal, limit: ASK_MS });
          met = true;
          if (signal.aborted) return;
          lit(session, beside, pointed);
        } catch (error) {
          if (error?.code === 'not_found') return;
        }
        timers.clearTimeout(timer);
        if (!signal.aborted) timer = timers.setTimeout(look, ASK_MS);
      };
      shown.onChange(look, signal);
      signal.addEventListener('abort', () => {
        timers.clearTimeout(timer);
        if (met) ask('files/home', { view, session, ...mine(), gone: true }, {}).catch(() => {});
      }, { once: true });
      void look();
    },
  };
}
