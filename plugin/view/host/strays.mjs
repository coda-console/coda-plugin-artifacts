// 旧格子里的字：从前在这一页里换着看留下的，别的文件没交上的改动、没发的批注（unsent.mjs 的 strays）。别的标签读不到这一页的格子，
// 光把那一份开出来字回不来，所以首页（files-page.mjs）和有文件的页（unsent-bar.mjs）各提一行，点了就在这一页里打开，补交、看一看、草稿回来都照旧。
// 格子里只有编号：叫什么先问「最近的」（带标题），不回的、到点没回音的再单独问在哪。真没有了的才给「不要了」，一时读不出的过会儿再问。
import { formatFor, listedName } from './formats/index.mjs';
import { call } from './service.mjs';
import { STALE, WHERE_MS, whereIs } from './turn-to.mjs';
import { unsent as pageUnsent } from './unsent.mjs';

const AT_ONCE = 12; // 模块一次最多答这么多份（lib/screens.mjs 的 LISTED）
const WAITS = [5000, 15_000, 60_000];

/** 一行怎么说。 */
export const strayText = ({ name, why, gone, words = [] }) => (gone ? `一份打不开的文件有没交上的${words.length > 0 ? `字：\n${words.join('\n')}` : '改动'}` : why ? `一份文件有没交上的字，现在打不开：${why}` : `「${name}」有没交上的字，只在这一页里找得回来`);

/**
 * `except()`：现在开着的、参数里那一份的编号，不列。回答 { watch(draw, signal), drop(id) }。
 * draw 每次给全部的行，有名字的在前：{ id, path, name } 打得开；{ id, why } 一时读不出；{ id, gone, words } 真没有了，扔之前看得到写的是什么。还没问到的先不给。
 */
export function createStrays({ session, except, signal, unsent = pageUnsent, ask = call, waits = WAITS }) {
  const known = new Map(); // 编号 → 问到的那一行；why 的下一次再问
  const rank = ({ why, gone }) => (gone ? 2 : why ? 1 : 0);
  const named = async (ids) => {
    const { opened } = await ask('boards/recent', { session, opened: ids }, { signal, limit: WHERE_MS });
    for (const { id, path, title } of opened ?? []) known.set(id, { id, path, name: listedName(formatFor(path), path, title) });
  };
  const alone = async (id) => {
    try {
      const { path } = await whereIs({ session, id }, { ask, signal });
      known.set(id, { id, path, name: listedName(formatFor(path), path) });
    } catch (error) {
      known.set(id, error.code === 'not_found' && error.message !== STALE ? { id, gone: true } : { id, why: error.message });
    }
  };
  return {
    watch(draw, until) {
      const stop = AbortSignal.any([signal, until]);
      let turn = 0, timer = null, tries = 0;
      const look = async () => {
        clearTimeout(timer);
        const mine = (turn += 1);
        const ids = unsent.strays(session, except());
        const show = () => draw(ids.flatMap((id) => known.get(id) ?? []).map((one) => (one.gone ? { ...one, words: unsent.said(session, one.id) } : one)).toSorted((a, b) => rank(a) - rank(b)));
        show();
        const left = ids.filter((id) => !known.has(id) || known.get(id).why);
        const some = Array.from({ length: Math.ceil(left.length / AT_ONCE) }, (_, n) => left.slice(n * AT_ONCE, (n + 1) * AT_ONCE));
        await Promise.all(some.map((ids) => named(ids).catch(() => {})));
        await Promise.all(left.filter((id) => !known.has(id) || known.get(id).why).map(alone));
        if (stop.aborted || mine !== turn || left.length === 0) return;
        show();
        if (left.some((id) => known.get(id).why)) timer = setTimeout(look, waits[Math.min(tries++, waits.length - 1)]);
      };
      unsent.watch(look, stop);
      stop.addEventListener('abort', () => clearTimeout(timer), { once: true });
      void look();
    },
    drop: (id) => unsent.forsake(session, id),
  };
}
