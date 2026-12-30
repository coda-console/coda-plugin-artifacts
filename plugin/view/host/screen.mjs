// 这一页是哪个画面、开着哪几份、眼前是哪一份、各停在哪（「上次打开」）。模块那边怎么认、怎么记见 lib/screens.mjs。
// 一个会话一本，只有这一页写：变了就整份报，路上又变了、没报成的自己再来（keep-up.mjs），界面从不等它。
// - 刚载入时问一次自己是谁（enter）。没问成也照常用：之后报的时候再问，问到了把那边记着的几份并进来，眼前的不动。
//   什么都没报、停在首页要列名单的，由首页来催（catchUp）。
//   带着文件来的最多等 ASK_MS，到点当没问成；没带文件的一直等：不知道该开哪一份，慢了外壳会说。
// - 报的时候听到 taken：别的页接手了这个画面，这一页还在，带着自己的名单另领一个编号。没交上的字、没发的批注都不碰。
// - 编号记在客户端替视图存的那一格里，和没交上的改动同一格（unsent.mjs）。那一格按这一页载入时带的文件分，是整份盖的：
//   载入时带着文件的、访客的，一问到编号就当场存（own），重来时模块要靠它才认得出这不是人又点了一次；
//   没带文件的几个会话共用一格，只搭车：有别的要存才带上它，多存一次可能盖掉别页刚存下的字。
//   一格只记得下一个会话的编号：切去别的会话再切回来，回来时再存一次。
// - 单份页（alone，见 turn-to.mjs）的名单就是眼前那一份。模块连别的画面记着的一起说，这一页只放在手边（past），取自己那份停在哪，不列、不报；
//   没带文件的停在首页，没有要认的，不问。
// - 模块还是旧版、没有这两条路由时，照旧版的三条问和记，只管最后那一份。
import { keepUp } from './keep-up.mjs';
import { call } from './service.mjs';

export const MOST = 12; // 和模块的 lib/screens.mjs 一样
/** 带着文件来的，问自己是谁最多等这么久。平常 50～100 毫秒，机器忙时见过 4.8 秒；太短了，系统收掉、回来接着看的那一页会开成带来的那一份。 */
export const ASK_MS = 8000;
const missing = (error) => error?.code === 'not_found';

/**
 * `ask(path, body, { signal, limit })`：问模块；`cell`：那一格里的编号 { read(session, own), write(session, page, own) }；`on`：哪种设备；`order`：旧版那三条用的先后（reload.mjs 的 pageOrder）；
 * `alone`：单份页；`apart`：访客的，只认自己那一格里的画面；`now`、`limit`、`waits`、`patience`（代替 ASK_MS）：测试给的。
 */
export function createScreen({ ask = call, cell = { read: () => null, write() {} }, on = 'other', order, alone = false, apart = false, now = () => Date.now(), limit, waits, patience = ASK_MS }) {
  const by = order().page;
  const rooms = new Map(); // 会话 → 那一本
  const listeners = new Set();
  let own; // 编号当场存，还是只搭车：看这一页载入时带没带文件
  let here = null; // 现在是哪个会话
  const told = (room) => {
    for (const listener of [...listeners]) listener(room.session);
  };
  const come = (session, asked) => {
    own ??= apart || Boolean(asked);
    here = session;
  };
  const mark = (room) => {
    if (room.session === here && room.page) cell.write(room.session, room.page, own);
  };

  const kind = { ...(alone ? { alone } : {}), ...(apart ? { apart } : {}) };
  /** 问自己是谁，把模块记着的几份并进来：这一页自己已经动过的照这一页的。 */
  async function enter(room, signal, wait) {
    const page = cell.read(room.session, own);
    const { opening, asked } = room;
    const answer = await ask('boards/enter', { session: room.session, by, on, opening, asked, ...(page ? { page } : {}), ...kind }, { signal, ...(wait === undefined ? {} : { limit: wait }) });
    if (room.known) return answer;
    room.known = true;
    room.page = answer.page;
    mark(room);
    const mine = new Map(room.files.map((one) => [one.id, one]));
    // 自己动过的照自己的；没说过停在哪的，带上记着的。
    const theirs = answer.files.filter((one) => !room.gone.has(one.id)).map((one) => (mine.has(one.id) ? { ...(one.spot ? { spot: one.spot } : {}), ...mine.get(one.id) } : one));
    if (alone) room.past = new Map(theirs.map((one) => [one.id, one]));
    if (alone) room.files = room.files.map((one) => room.past.get(one.id) ?? one);
    else room.files = fewer([...theirs, ...room.files.filter(({ id }) => !theirs.some((one) => one.id === id))], room.current);
    told(room);
    return answer;
  }
  async function report(room, signal) {
    if (!room.known) {
      const answer = await enter(room, signal);
      // 开不成、停在首页的，不是人回了首页：眼前那份照模块记着的。
      if (!room.touched && answer.again && !alone) room.current = answer.current;
    }
    if (!room.touched) return;
    const body = () => ({
      session: room.session, by, on, opening: room.opening, asked: room.asked, n: (room.n += 1), current: room.current,
      ...(room.page ? { page: room.page } : {}), ...kind, files: room.files.map(({ id, at, spot }) => ({ id, at, ...(spot ? { spot } : {}) })),
    });
    let answer = await ask('boards/keep', body(), { signal });
    if (answer.taken) {
      room.page = null;
      answer = await ask('boards/keep', body(), { signal });
    }
    if (!answer.page || answer.page === room.page) return;
    room.page = answer.page;
    mark(room);
  }
  /** 旧版模块：只记眼前那一份。 */
  const legacy = (room, signal) => {
    if (!room.touched) return undefined;
    const { session, current: id } = room;
    return ask(id ? 'boards/remember' : 'boards/forget', { session, ...(id ? { id } : {}), order: order() }, { signal });
  };

  const make = (session, opening, asked) => {
    const room = { session, opening, asked, page: null, files: [], past: new Map(), gone: new Set(), current: null, known: false, touched: false, n: 0 };
    room.line = keepUp({
      ...(limit === undefined ? {} : { limit }), ...(waits === undefined ? {} : { waits }),
      run: (signal) => report(room, signal).catch((error) => (missing(error) ? legacy(room, signal) : Promise.reject(error))),
    });
    rooms.set(session, room);
    return room;
  };
  const fewer = (files, current) => {
    const out = files.filter((one) => one.id !== current).toSorted((a, b) => a.at - b.at).slice(0, Math.max(0, files.length - MOST));
    return files.filter((one) => !out.includes(one));
  };
  const take = (room, id) => {
    room.gone.add(id);
    room.files = room.files.filter((one) => one.id !== id);
  };
  /** 动了：记下是哪一次打开的结果，报出去。 */
  const change = (room, more = {}) => {
    Object.assign(room, more, { touched: true });
    room.files = fewer(room.files, room.current);
    told(room);
    room.line.nudge();
  };

  return {
    /** 这一页载入时取的编号，换文件、去首页都还是它。 */
    by,
    /**
     * 会话 `session` 第一次在这一页里挂上时问一次：回答 { again, name, id }。`again`：是重来，该开 `name` 那一份（没有为 null，停在首页）；不是就听这一次带的文件。
     * 早就问过的（页面里换文件、又点了一次）、单份页没带文件的，回答 null；`moved`：这一页刚从别的会话切回来，规矩和重来一样，自己记着就不用问模块。问不到、带着文件的到点了还没回答，抛错。
     */
    async enter({ session, opening = null, asked = null, moved = false }, signal) {
      const was = rooms.get(session);
      if (was && !moved) return null;
      come(session, asked);
      if (alone && !asked) return null;
      if (was?.known || was?.touched) {
        mark(was);
        const front = was.files.find((one) => one.id === was.current);
        const same = was.opening === opening && was.asked === (asked || null) && (opening !== null || !asked);
        return { again: same, id: front?.id ?? null, name: front?.name ?? null };
      }
      const room = was ? Object.assign(was, { opening, asked: asked || null }) : make(session, opening, asked || null);
      let answer;
      try {
        answer = await enter(room, signal, room.asked ? patience : undefined);
      } catch (error) {
        if (!missing(error)) throw error;
        if (room.asked) return { again: false, id: null, name: null };
        const { path } = await ask('boards/last', { session }, { signal });
        return { again: true, id: null, name: path };
      }
      const front = answer.files.find((one) => one.id === answer.current);
      if (answer.again) room.current = front?.id ?? null;
      return { again: answer.again, id: front?.id ?? null, name: front?.name ?? null };
    },
    /**
     * 眼前换成了 `file`（{ id, name }，在首页是 null）；这是听的哪一次打开。`closes`：换过来是为了从名单里去掉哪一份（编号）。
     * 真换成了别的、到了首页才去掉，和换过来是同一次改动；打不开又退回来的就是它自己，照样留着，停在哪也在。
     */
    front({ session, opening = null, asked = null, closes = null }, file) {
      come(session, asked);
      const room = rooms.get(session) ?? make(session, null, null);
      if (file) {
        const was = room.files.find((one) => one.id === file.id) ?? room.past.get(file.id);
        const next = { ...was, id: file.id, name: file.name, at: now() };
        room.files = room.files.includes(was) ? room.files.map((one) => (one === was ? next : one)) : [...room.files, next];
        room.gone.delete(file.id);
      }
      if (closes && closes !== file?.id) take(room, closes);
      change(room, { opening, asked: asked || null, current: file?.id ?? null });
    },
    /** 眼前这一份停在哪、怎么看（编辑器说的，这里不认识）。 */
    stay(session, id, spot) {
      const room = rooms.get(session);
      if (!room?.files.some((one) => one.id === id)) return;
      change(room, { files: room.files.map((one) => (one.id === id ? { ...one, spot } : one)) });
    },
    /** 上次停在哪；没记着为 undefined。 */
    stayed: (session, id) => (rooms.get(session)?.files.find((one) => one.id === id) ?? rooms.get(session)?.past.get(id))?.spot,
    /** 人又点了一次眼前这一份：画面不动，只是换了一次打开。 */
    asked({ session, opening = null, asked = null }) {
      const room = rooms.get(session);
      if (room?.touched || room?.known) change(room, { opening, asked: asked || null });
    },
    /** 从名单里去掉一份。眼前这份要先换到别的，见 front 的 `closes`；这里去掉的正是它（上次停着的那一份打不开了），就没有眼前那份了。 */
    remove(session, id) {
      const room = rooms.get(session);
      if (!room) return;
      take(room, id);
      change(room, room.current === id ? { current: null } : {});
    },
    /** 去掉 `id` 以后该换到哪一份：它后面那份，没有就前面那份，都没有为 null。 */
    beside(session, id) {
      const list = this.files(session);
      const n = list.findIndex((one) => one.id === id);
      return list[n + 1] ?? list[n - 1] ?? null;
    },
    /** 要列名单了，还没问到就接着问；问到了走 onChange。 */
    catchUp(session) {
      const room = rooms.get(session);
      if (room && !room.known) room.line.nudge();
    },
    /** 名单，照打开的先后：[{ id, name, at, spot? }]；这会儿照名字打不开的不列。单份页只有眼前那一份。 */
    files: (session) => (rooms.get(session)?.files ?? []).filter((one) => one.name !== null && (!alone || one.id === rooms.get(session).current)),
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** 报到了为止。 */
    settled: (session) => rooms.get(session)?.line.settled() ?? Promise.resolve(),
  };
}
