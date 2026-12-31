// 「上次看过的」：手机上重新进来，原来那几个标签不一定还在，从首页这一行找回来。只有没带文件的那个首页有。
// 载入时问模块要最近看过的几份，连同模块那边的时刻一起记着；以后带着记号再问，记下以后又看过的、现在有页开着的不列，都没有了就不再问。
// - 记号只记在这一页里，不存进客户端替视图留的那一格：那一格几个会话共用、存是整份盖，为它存一次就可能盖掉别的会话刚存下的字。
//   代价：首页这一页被收掉再来，这一行从头问一遍，标签还在、页面被收掉的那几份会又列出来，点了照样切过去。
// - 什么时候再问：露出来时；人碰到这一页、离上回问过了 LATER_MS；碰过以后 FRESH_MS 里还有没了结的，每隔 LATER_MS。
//   久没碰就停：手机上被盖住的首页说不准自己藏没藏着，剩下的又常常空不了，不停就会一直问到页面被收掉。
import { formatFor, listedName } from './formats/index.mjs';
import { call } from './service.mjs';
import { ALWAYS } from './shown.mjs';

/** 隔这么久再问。刚关掉的那一页模块还当开着，要比 lib/focus.mjs 的 GRACE_MS 长。一次也最多等这么久。 */
const LATER_MS = 12_000;
/** 人碰过这一页以后，接着问这么久。 */
const FRESH_MS = 60_000;

/**
 * `touched`：人碰了这一页，由它来说一声（touched.mjs）；`shown`：这一页露着没有（shown.mjs）；`ask`、`timers`、`now`：测试给的。
 * 回答 { watch(draw, signal) }：draw 每次给全部的行 [{ id, path, name, icon }]。
 */
export function createViewed({ session, on, touched, shown = ALWAYS, ask = call, timers = globalThis, now = () => performance.now() }) {
  return {
    watch(draw, signal) {
      let mark = null; // { at（头一回答的时刻）, ids（还有可能列出来的） }
      let over = false; // 都了结了，或模块没有这条路由：不再问
      let last = -Infinity; // 上回问是什么时候
      let fresh = now(); // 人最后碰这一页，刚列出来也算。只数过了多久，所以和 last 一个钟，不拿 touched 里那个设备的钟减：对一次时就会跳
      let turn = 0;
      let timer = null;
      const rest = () => {
        timers.clearTimeout(timer);
        timer = null;
      };
      const later = () => {
        if (timer === null && !over && !signal.aborted && now() - fresh + LATER_MS <= FRESH_MS) timer = timers.setTimeout(look, LATER_MS);
      };
      async function look() {
        rest();
        if (over || signal.aborted || !shown.now()) return;
        const mine = (turn += 1);
        last = now();
        try {
          const { at, ids, files } = await ask('boards/viewed', { session, on, ...(mark ? { since: mark.at, ids: mark.ids } : {}) }, { signal, limit: LATER_MS });
          if (signal.aborted || mine !== turn) return;
          mark = { at: mark?.at ?? at, ids };
          over = ids.length === 0;
          draw(files.flatMap(({ id, path, title }) => (formatFor(path) ? [{ id, path, name: listedName(formatFor(path), path, title), icon: formatFor(path).icon }] : [])));
        } catch (error) {
          if (mine !== turn) return;
          over = error?.code === 'not_found';
        }
        later();
      }
      shown.onChange(look, signal);
      signal.addEventListener('abort', rest, { once: true });
      signal.addEventListener('abort', touched.onMark(() => {
        fresh = now();
        if (fresh - last > LATER_MS) void look();
        else later();
      }), { once: true });
      void look();
    },
  };
}
