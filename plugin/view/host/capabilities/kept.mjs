// 网页自己记住的东西（localStorage、boardEmbed），页面这一头（docs/module-api.md 第 20 节）。框里改了什么交给它，它攒着交给模块；别的画面改了、清了，取回来告诉 page.mjs。
//
// 手里三层：`base` 是模块说的那一份，`sent` 是交出去、还没听到准话的那一批（最多一批），`mine` 是那以后又改的。现在的 = base 套 sent 套 mine。
// - 停手 REST_MS 交；一直在写的（动画网页）最多隔 LIMIT_MS 交一次。人走开、关掉时 flush() 马上交。
// - 交、取、换一本（清掉、撤销）各是一条「跟上」（keep-up.mjs）：没成自己再来。
// - 交出去的那一批钉住：没听到准话就原样再交，编号、内容都不变，模块认得出是同一次，不再套一遍（别处可能已经改过同一项了）。
//   听到了才把 mine 整个搬成下一批、编号加一。回来的不是现在这一批的，不理。
// - 放不下的那一批退回 mine 底下，等下一次改动再交。`over` 只说框里自己放不下。
// - mine 里改回和下面两层一样的，拿掉：反复加了又删的名字不会越攒越多。
// - 取到的比已经知道的旧（rev 小）：是交到以前取的，不要，再取一次。换了纪元从头认。
// - 清过几次（cleared）变了：别处清掉了，或整本换成了另一份。没交上的都不要，叫页面拿新的重来；照旧的去交，模块也不收（stale）。
// - 换一本：先把手里的交完再换，模块清掉的那一份里才有这边最后几下。网页一直在写的，也只多等一批；等着的时候别的先不交。
//   照的是第几本写在请求里，没听到准话就原样再来，模块明确不让动的才算没成。换成了靠再取一次知道新的样子，不自己拼。
// - 一开始没取到以前：网页照跑，它写的先放着、不交。取到以后，那边有的听那边的（网页没见到记着的，写的多半是默认值），那边没有的才算数。
// - 模块是旧版没有这条路由、或记着的是新版写的不让动：安静地歇着，不存也不说。
import { withChanges } from '../../../lib/html/kept.mjs';
import { keepUp, LIMIT_MS as ATTEMPT_MS } from '../keep-up.mjs';
import { createLink } from '../link.mjs';
import { call } from '../service.mjs';

export const REST_MS = 1000;
export const LIMIT_MS = 5000;
const missing = (error) => error.code === 'not_found';
const refused = (error) => missing(error) || error.code === 'conflict';
const isEmpty = ({ items, state }) => items.size === 0 && state === null;
const split = (changes) => ({ set: changes.filter(([, value]) => value !== null), drop: changes.filter(([, value]) => value === null).map(([name]) => name) });

/**
 * `id`：文件编号；`view`：这个画面的编号，事件流带的也是它。`rest`、`longest`、`limit`、`waits` 测试给短的。
 * 回答 { page（给 page.mjs 的）, capability（给外壳的）, take(event), close() }。
 */
export function connectKept({ id, view, link = createLink(), rest = REST_MS, longest = LIMIT_MS, limit = ATTEMPT_MS, waits }) {
  const path = `files/files/${id}/kept`;
  let base = null; // { cleared, items（Map）, state }
  let rev = -1; // 知道的最新的一份
  let sent = null; // { n, cleared, items（Map，名字 → 值，null 是去掉了）, state（undefined 是没改过）, over }
  let mine = new Map(); // 写法同 sent.items
  let mineState;
  let over = false; // 框里记的太多，放不下，没把内容交过来
  let overTold = false; // 模块那头记着的是不是超了
  let count = 0;
  let trade = null; // 正换着的 { what（'clear'、'undo'）, cleared, spare（还能再交一批）, heard, resolve, reject }
  let line = Promise.resolve(); // 换一本一次一个
  let barred = false; // 模块不让交：换一本的不等它了
  let closed = false;
  let timer = null;
  let since = null;
  let first = true;
  let opened;
  const ready = new Promise((resolve) => { opened = resolve; });
  const hears = new Set(); // page.mjs 的：(what) => void，what 是 'items'（对一对手里的）、'renew'（整页重来）
  const watchers = new Set(); // 外壳的
  let shown = null;

  /** `one`（{ items, state }）套上改的几项。 */
  const laid = (one, items, state) => ({ items: withChanges(one.items, items), state: state === undefined ? one.state : state });
  const under = () => (sent ? laid(base, sent.items, sent.state) : base);
  const now = () => base && laid(under(), mine, mineState);
  const any = () => base !== null && !isEmpty(now());
  const tell = (what) => {
    for (const hear of [...hears]) hear(what);
    if (any() === shown) return;
    shown = any();
    for (const watcher of [...watchers]) watcher();
  };
  /** 没交上的都不要。 */
  const forget = () => {
    sent = null;
    mine = new Map();
    mineState = undefined;
    over = overTold = false;
  };
  /** 和下面两层一样的，不用交。 */
  const tidy = () => {
    if (base === null) return;
    const { items, state } = under();
    for (const [name, value] of mine) if ((items.get(name) ?? null) === value) mine.delete(name);
    if (mineState === state) mineState = undefined;
  };
  /** 从模块知道的（`told`：它那头超没超）以来，又有要交的。 */
  const more = (told) => mine.size > 0 || mineState !== undefined || over !== told;
  const batch = () => {
    const one = { n: (count += 1), cleared: base.cleared, items: mine, state: mineState, over };
    mine = new Map();
    mineState = undefined;
    return one;
  };
  const letter = ({ n, cleared, items, state, over: full }) => ({ view, n, cleared, ...split(full ? [] : [...items]), ...(state === undefined ? {} : { state }), ...(full ? { over: true } : {}) });

  const pull = keepUp({
    link, limit, waits,
    run: (signal) => call(path, undefined, { signal }),
    landed(got) {
      if (got.rev < rev) return void pull.nudge();
      rev = got.rev;
      const next = { cleared: got.cleared, items: new Map(got.items), state: got.state };
      const renewed = base !== null && base.cleared !== next.cleared;
      if (base === null) {
        for (const name of [...mine.keys()]) if (next.items.has(name)) mine.delete(name);
        if (next.state !== null) mineState = undefined;
      }
      base = next;
      if (renewed) forget();
      tidy();
      opened();
      tell(renewed ? 'renew' : 'items');
      if (first && more(overTold)) later();
      first = false;
    },
    rests: missing,
    missed: () => opened(),
  });
  const push = keepUp({
    link, limit, waits,
    async run(signal) {
      barred = false;
      if (base === null || !(sent || more(overTold))) return null;
      if (!sent && trade) {
        if (!trade.spare) return null;
        trade.spare = false;
      }
      const one = (sent ??= batch());
      return { one, got: await call(path, letter(one), { signal }) };
    },
    landed(answer) {
      if (!answer) return void swap.nudge(); // 等着换的时候又改回原样，没有要交的了
      if (answer.one !== sent) return goOn();
      const { one, got } = answer;
      const waits = more(one.over) && timer === null; // 路上又改的，那时叫过的一声已经用在再交上了
      sent = null;
      if (got.stale) {
        forget();
        goOn();
        return void pull.nudge();
      }
      if (got.rev > rev) { // 不比它新的，取来的那一份里已经有这一次的了
        rev = got.rev;
        base = { ...base, ...laid(base, got.over ? [] : one.items, one.state) };
      }
      overTold = got.over === true;
      if (got.over) {
        mine = new Map([...one.items, ...mine]);
        complain();
      }
      tidy();
      tell('items');
      if (waits) push.nudge();
      goOn();
    },
    rests: refused,
    missed(error) {
      barred = refused(error);
      if (barred) swap.nudge();
    },
  });
  const swap = keepUp({
    link, limit, waits,
    async run(signal) {
      const one = trade;
      if (!one || one.heard || (!barred && (sent || (one.spare && more(overTold))))) return null;
      return { one, got: await call(`${path}/${one.what}`, { view, cleared: one.cleared }, { signal }) };
    },
    landed(answer) {
      if (!answer || answer.one !== trade) return;
      trade.heard = true;
      trade.resolve(answer.got);
    },
    missed: (error) => refused(error) && trade?.reject(error),
  });
  /** 等着换的，手里的少了一批（交完了、作废了）就再看一眼轮到它没有。 */
  function goOn() {
    if (!trade) return;
    push.nudge();
    swap.nudge();
  }
  /** 换一本，回答模块说的；页面这时已经照新的重来了。`book`：轮到它时照的是第几本。 */
  const exchange = (what, book) => {
    const run = async () => {
      if (closed || base === null) throw new Error('现在换不了');
      try {
        const got = await new Promise((resolve, reject) => {
          trade = { what, cleared: book(), spare: true, heard: false, resolve, reject };
          goOn();
        });
        pull.nudge();
        await pull.settled({ through: true });
        return got;
      } finally {
        trade = null;
        pull.nudge(); // 不让动的，也看一眼现在是什么样
        later();
      }
    };
    const done = line.then(run);
    line = done.catch(() => {});
    return done;
  };
  // 换了纪元：模块可能换过进程，编号从头认。要赶在上面两条自己再走以前。
  link.on((what) => { if (what === 'turn') rev = -1; });

  let complained = false;
  const complain = () => {
    if (complained) return;
    complained = true;
    console.warn('这份网页自己记的东西太多，放不下的没有存：重开以后是上一次存下的样子。');
  };
  const flush = () => {
    clearTimeout(timer);
    timer = null;
    since = null;
    if (!closed) push.nudge();
  };
  /** 攒一攒再交。 */
  function later() {
    if (closed) return;
    const at = performance.now();
    since ??= at;
    clearTimeout(timer);
    timer = setTimeout(flush, Math.max(0, Math.min(rest, since + longest - at)));
  }

  return {
    page: {
      /** 头一次问到了（或问不到）。 */
      ready,
      /** 现在的 { items（Map）, state（没有为 null）}；还没取到为 null。 */
      now,
      /** 网页改了几项：[名字, 值]，值为 null 是去掉了。 */
      change(changes) {
        if (changes.length === 0) return;
        over = false;
        for (const [name, value] of changes) mine.set(name, value);
        tidy();
        tell('items');
        later();
      },
      /** 网页存了 `boardEmbed` 的那一份。 */
      state(text) {
        mineState = text;
        tidy();
        tell('items');
        later();
      },
      /** 网页记的超过了上限：它改的先没说，降下来再一起说。 */
      full() {
        over = true;
        complain();
        later();
      },
      flush,
      on(hear) {
        hears.add(hear);
        return () => hears.delete(hear);
      },
    },
    capability: {
      /** 记着东西没有。 */
      any,
      onChange(watcher) {
        watchers.add(watcher);
        return () => watchers.delete(watcher);
      },
      /**
       * 清掉，整页重来。模块不让动、那一本已经换成别的了，会抛错。
       * 回答撤销它的函数：清掉的整份放回去，再重来一次，回答 true。只对这一次清掉有效：别处后来又清过的，什么都不写，回答 false。
       * 清成了、可是等到准话时那一份已经不在了，回答 null。
       */
      async clear() {
        const { cleared, stale, gone } = await exchange('clear', () => base.cleared);
        if (stale) throw new Error('要清的那一本已经换掉了');
        return gone ? null : async () => !(await exchange('undo', () => cleared)).stale;
      },
    },
    take(event) {
      for (const { type, by } of link.take(event)) if (type === 'kept' && by !== view) pull.nudge();
    },
    close() {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      push.close();
      pull.close();
      swap.close();
      const last = trade && !trade.heard ? trade : null;
      trade?.reject(new Error('页面关了'));
      // 不跟着页面中止：正要靠它把最后几项交上。
      if (base === null) return;
      if (more(sent ? sent.over : overTold)) {
        // 又改过的，两层合成一批。上一批其实收下了、别的窗口又正好改了同一项的，会盖掉它：分不出来，认了。
        const { items = new Map(), state } = sent ?? {};
        mine = new Map([...items, ...mine]);
        if (mineState === undefined) mineState = state;
        sent = batch();
      }
      const saved = sent && call(path, letter(sent), { limit }).catch(() => {});
      if (last) void Promise.resolve(saved).then(() => call(`${path}/${last.what}`, { view, cleared: last.cleared }, { limit })).catch(() => {}); // 先交完再换
    },
  };
}
