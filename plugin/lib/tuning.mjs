// 参数文件和转发口之间的那一层（docs/module-api.md 第 18 节）：页面拿哪份取值、视图能做什么、状态怎么告诉视图。
// 只读缓冲层：快照、订阅事件。看效果的取值只在内存里，不写文件、不成版本。
//
// 页面拿到的 = 文件里的，加上视图正在试的那几个键（有的话）。下面几种情况丢掉试的，页面跟回文件：
// 视图 release（面板收起、还原）、那个视图的事件流全断了、文件里正在试的那几个键变了（采纳、撤销、恢复、外部改动）。
// 试着的时候文件里别的键变了：合着推，画面不会先回去一下。两个视图同时拖，后到的算数。
//
// 画面往回报的（live/parts.mjs）在这里对上参数：第几次推送对回文件的第几版，哪些参数画面没认出，点到的东西由哪几个参数管。
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BufferError } from './errors.mjs';
import { confine, readMeta } from './files.mjs';
import { formatFor } from './formats/index.mjs';
import { createLivePort } from './live/port.mjs';
import { isPlainObject } from './proposal/values.mjs';
import { plain } from './text.mjs';

const VIEW = /^[\w.:-]{1,100}$/;
const PREFIX = 'keys/';

const PUSHES = 200; // 记着最近多少次推送各是文件的第几版
const LISTED = 40; // 告诉助手时每张画面最多列几样东西
const CARRIED = 16 * 1024; // 浮窗和参数页之间带的取值、撤销的步子各最多这么多
const TICKETS = 500; // 记着最近多少张浮窗的票
const VIEWS = 500; // 记着最近多少个视图的先后号

const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const valuesOf = (documents) => Object.fromEntries(documents.filter((one) => one.path.startsWith(PREFIX)).map((one) => [one.path.slice(PREFIX.length), one.data.value]));

/** `port`：转发口听哪个端口（测试给 0）。回答给服务、工具和 main 用的几个调用。 */
export function createTuning({ buffer, state, port, beatMs, lateMs, pickMs }) {
  const tracked = new Map(); // 文件编号 → 正在跟着的状态
  const watchers = new Map(); // 文件编号 → Set<{ send, view }>（视图的事件流）
  const queues = new Map(); // 文件编号 → 这个文件排着的活的尾巴
  const tickets = new Map(); // 浮窗的票 → 用掉它的那一页
  const turns = new Map(); // `文件编号 视图` → 见过的最大的先后号（视图的事件流断了也留着：断之前发的可能更晚才到）
  let closed = false;

  /** 这个编号是不是登记过的、能接画面的文件；是就回答它的格式。 */
  async function formatIfLive(id) {
    try {
      const format = formatFor((await readMeta(state, id)).path);
      return format?.live ? format : null;
    } catch (error) {
      if (error.code === 'not_found') return null;
      throw error;
    }
  }

  const live = createLivePort({
    stateDir: state,
    port,
    beatMs,
    lateMs,
    pickMs,
    known: async (id) => (await formatIfLive(id)) !== null,
    changed: (id) => {
      for (const one of id === undefined ? new Set([...watchers.keys(), ...tracked.keys()]) : [id]) refreshed(one);
    },
  });

  /** 画面没认出的参数：调过 window.tune 的每一张都没认出才算。还不知道文件里有什么、没有画面说得上来时是空的。 */
  function unreadOf(id, screens = live.screens(id)) {
    const file = tracked.get(id)?.file;
    const knowing = screens.filter((one) => one.tuned && one.applied !== null);
    if (!file || knowing.length === 0) return [];
    return knowing[0].missing.filter((name) => has(file, name) && knowing.every((one) => one.missing.includes(name)));
  }

  // trying、picking 带上是哪个视图（tryingBy、pickingBy），各视图自己认是不是自己。
  function stateOf(id) {
    const preview = tracked.get(id)?.preview;
    const screens = live.screens(id);
    return {
      ...live.state(id),
      trying: Boolean(preview), tryingBy: preview?.view ?? null, pickingBy: live.picking(id),
      screens: screens.map(({ late, failed, parts }) => ({ late, failed, parts })),
      unread: unreadOf(id, screens),
    };
  }

  /** 人点的「允许」「不再接」：当场照办了，没记下来的（重启后读回旧的）说一声。 */
  function decided(id, kept, done, later) {
    if (!kept) throw new BufferError('write_failed', `${done}，但没能记下来（磁盘写不进去），重启以后${later}`);
    return stateOf(id);
  }

  /** 把现在的状态发给看着这个编号的视图（和上次发的一样就不发）。 */
  function tell(id) {
    const list = watchers.get(id);
    if (!list) return;
    const now = stateOf(id);
    const text = JSON.stringify(now);
    for (const watcher of list) {
      if (watcher.last === text) continue;
      watcher.last = text;
      watcher.send(now);
    }
  }

  buffer.onReplace?.((id) => tracked.get(id)?.pushes.clear()); // 记着的是旧那本的版本号

  function entry(id) {
    let one = tracked.get(id);
    if (!one) {
      one = { subscription: null, preview: null, file: null, version: null, pushes: new Map() };
      tracked.set(id, one);
    }
    return one;
  }

  /** 同一个文件的读取和改试着的那份，一个接一个。 */
  const inTurn = (id, task) => {
    const done = (queues.get(id) ?? Promise.resolve()).then(task);
    const tail = done.catch(() => {});
    queues.set(id, tail);
    tail.then(() => queues.get(id) === tail && queues.delete(id));
    return done;
  };

  /** 读一次文件里现在的值；正在试的哪个键在文件里变了，哪个就不再试，别的留着，一个都不剩才算不试了。回答快照。 */
  async function read(id, one) {
    const snapshot = await buffer.snapshot(id, { checkDisk: false });
    const file = valuesOf(snapshot.documents);
    const was = one.file;
    if (one.preview) {
      const left = Object.entries(one.preview.changed).filter(([name]) => has(was, name) === has(file, name) && was[name] === file[name]);
      one.preview = left.length > 0 ? { ...one.preview, changed: Object.fromEntries(left) } : null;
    }
    one.file = file;
    one.version = snapshot.version;
    return snapshot;
  }

  const push = (id, one) => {
    if (!one.file) return;
    const values = { ...one.file, ...one.preview?.changed };
    for (const [name, value] of Object.entries(values)) if (value === undefined) delete values[name];
    one.pushes.set(live.set(id, values, one.preview ? one.file : undefined), { version: one.version, trying: one.preview !== null });
    if (one.pushes.size > PUSHES) one.pushes.delete(one.pushes.keys().next().value);
  };

  /** 试着的整份取值和文件里不一样的那几个键；试的效果里没有了的键记成 undefined。 */
  const changedOf = (file, given) => ({
    ...Object.fromEntries(Object.entries(given).filter(([name, value]) => !has(file, name) || file[name] !== value)),
    ...Object.fromEntries(Object.keys(file).filter((name) => !has(given, name)).map((name) => [name, undefined])),
  });

  const follow = (id, one) => {
    if (one.subscription || closed) return;
    const subscription = { stop: null, dropped: false };
    one.subscription = subscription;
    const again = () => inTurn(id, async () => {
      if (subscription.dropped) return;
      await read(id, one);
      push(id, one);
      tell(id);
    }).catch((error) => {
      if (!closed) console.warn(`画面的取值读不出来：${error.message}`);
    });
    buffer.connect(id, {}, {
      // 心跳不带东西；别的事件（改动、重置、存盘、批注）都重读一次，值没变就什么也不发生。
      send: (event) => {
        if (event.type === 'change' || event.type === 'reset') again();
      },
      // 记录整本换掉了（carry.mjs）：这份缓冲收走，紧接着又载入。等它换好再跟上。
      end: () => {
        if (one.subscription !== subscription) return;
        one.subscription = null;
        queueMicrotask(() => refreshed(id));
      },
    }).then((stop) => {
      if (subscription.dropped) stop();
      else subscription.stop = stop;
    }, (error) => {
      if (one.subscription === subscription) one.subscription = null;
      if (!closed) console.warn(`画面跟不上文件的改动：${error.message}`);
    });
  };

  const unfollow = (id, one) => {
    if (one.subscription) {
      one.subscription.dropped = true;
      one.subscription.stop?.();
      one.subscription = null;
    }
    tracked.delete(id);
    live.clear(id);
  };

  /** 有页面接着、或有视图在试：跟着文件；都没有就放开（缓冲层好按空闲释放它）。然后把状态告诉视图。 */
  function refreshed(id) {
    if (closed) return;
    const wanted = live.state(id).pages > 0 || Boolean(tracked.get(id)?.preview);
    if (wanted) {
      const one = entry(id);
      const fresh = !one.subscription;
      follow(id, one);
      // 订阅上会先收到一条 reset；已经订着的，页面新接上时端口自己发缓存的值。
      if (fresh && one.file) push(id, one);
    } else if (tracked.has(id)) {
      unfollow(id, tracked.get(id));
    }
    tell(id);
  }

  function dropPreview(id, view) {
    const one = tracked.get(id);
    if (!one?.preview || one.preview.view !== view) return false;
    one.preview = null;
    push(id, one);
    refreshed(id);
    return true;
  }

  const viewOpen = (id, view) => [...(watchers.get(id) ?? [])].some((watcher) => watcher.view === view);

  async function requireLive(id) {
    const format = await formatIfLive(id);
    if (!format) throw new BufferError('invalid', '只有参数文件（.tune）能接画面');
    return format;
  }

  const portFrom = (value) => {
    if (!Number.isInteger(value) || value < 1 || value > 65535) throw new BufferError('invalid', 'port 应为 1～65535 的整数');
    return value;
  };
  const viewFrom = (value) => {
    if (typeof value !== 'string' || !VIEW.test(value)) throw new BufferError('invalid', 'view 应为画面的编号（和事件流带的一致）');
    return value;
  };

  const turnFrom = (value) => {
    if (value !== undefined && !(Number.isSafeInteger(value) && value >= 0)) throw new BufferError('invalid', 'turn 应为往上数的非负整数');
    return value;
  };
  /** 这个视图后发的已经到过了：这一条是迟到的，不算数。没带号的都算。 */
  const isLate = (id, view, turn) => {
    if (turn === undefined) return false;
    const key = `${id} ${view}`;
    if (turn < (turns.get(key) ?? 0)) return true;
    turns.delete(key);
    turns.set(key, turn);
    if (turns.size > VIEWS) turns.delete(turns.keys().next().value);
    return false;
  };

  const isStep = (one) => isPlainObject(one) && typeof one.id === 'string' && Number.isFinite(one.at) && Number.isFinite(one.moved) && typeof one.undone === 'boolean'
    && (one.by === undefined || typeof one.by === 'string')
    && Array.isArray(one.pairs) && one.pairs.every((pair) => Array.isArray(pair) && pair.length === 3 && typeof pair[0] === 'string' && pair.slice(1).every((value) => value === null || ['number', 'string', 'boolean'].includes(typeof value)));

  /** 两边带着走的：哪一块面板、控件编号 → 取值（给不出来的是 null）、能撤的步子（可省，原样转交）。 */
  const carriedFrom = ({ proposal = null, inputs = null, steps }) => {
    if (proposal !== null && (typeof proposal !== 'string' || proposal.length > 100)) throw new BufferError('invalid', 'proposal 应为面板的编号');
    if (inputs !== null && (!isPlainObject(inputs) || JSON.stringify(inputs).length > CARRIED)) throw new BufferError('invalid', `inputs 应为 控件编号 → 取值 的对象，不超过 ${CARRIED} 字节`);
    if (steps !== undefined && (!Array.isArray(steps) || !steps.every(isStep) || JSON.stringify(steps).length > CARRIED)) throw new BufferError('invalid', `steps 应为撤销的步子，不超过 ${CARRIED} 字节`);
    return { proposal, inputs, ...(steps === undefined ? {} : { steps }) };
  };

  /** 视图交来的整份取值：和文件里能放的一样（键、值、个数、大小）。 */
  function checked(format, values) {
    if (!isPlainObject(values)) throw new BufferError('invalid', 'values 应为 键名 → 值 的对象');
    const entries = Object.entries(values);
    if (entries.length > format.limits.entities) throw new BufferError('invalid', `values 最多 ${format.limits.entities} 个键`);
    const documents = new Map();
    for (const [name, value] of entries) {
      const path = PREFIX + name;
      const reason = format.isPath(path) ? format.validate(path, { value }) : `键名不能用：${JSON.stringify(name).slice(0, 60)}`;
      if (reason !== undefined) throw new BufferError('invalid', reason);
      documents.set(path, { value });
    }
    format.normalize(documents, [...documents.keys()]); // 超过文件大小上限在这里报
    return Object.fromEntries(entries);
  }

  return {
    /** 这个编号是不是能接画面的文件（事件流据此决定要不要带状态）。 */
    handles: async (id) => (await formatIfLive(id)) !== null,

    /**
     * 参数文件的快照按文件里的先后排（缓冲层按路径排，助手把相关的写在一起就看不出来了）；文件里还没有的接在最后，和写回时一样。
     * 别的格式（看路径就知道，不为它们读盘）、读不出来时原样回答。
     */
    async arranged(id, snapshot) {
      if (!snapshot.documents[0]?.path.startsWith(PREFIX)) return snapshot;
      try {
        const format = await formatIfLive(id);
        if (!format) return snapshot;
        const meta = await readMeta(state, id);
        await confine(meta); // 换成了指到外面的链接的不读，按原样回答
        const at = new Map([...format.parse(await readFile(join(meta.checkout, meta.path), 'utf8')).documents.keys()].map((one, i) => [one, i]));
        const place = (one) => at.get(one.path) ?? Infinity;
        return { ...snapshot, documents: snapshot.documents.toSorted((a, b) => (place(a) === place(b) ? 0 : place(a) - place(b))) };
      } catch {
        return snapshot;
      }
    },

    /** 重启后把上次接着的画面开回来。开不成不影响别的。 */
    resume: () => live.resume().catch((error) => console.warn(`画面没能接回来：${error.message}`)),

    /** 视图打开参数页：开端口（如果还没开），回答状态。 */
    async state(id) {
      await requireLive(id);
      await live.ensure();
      return stateOf(id);
    },

    /** 给助手的链接：{ link, problem? }。 */
    async link(id) {
      await live.ensure();
      const { problem } = live.state(id);
      return { link: live.link(id), ...(problem ? { problem: problem.message } : {}) };
    },

    async allow(id, upstream) {
      await requireLive(id);
      const kept = await live.allow(id, portFrom(upstream));
      if (kept === null) throw new BufferError('invalid', '不能把画面接到转发口自己');
      return decided(id, kept, '已经接上', '要再点一次');
    },

    async deny(id, upstream) {
      await requireLive(id);
      return decided(id, await live.deny(id, portFrom(upstream)), '画面已经断开', '可能又接上');
    },

    /** 让接着的页面重新载入。回答 { pages }（发给了几张）。 */
    async reload(id) {
      await requireLive(id);
      return { pages: live.reload(id) };
    },

    /**
     * 看效果：整份取值推给页面。`view` 要有一条开着的事件流（断了好收回）；`version` 是算这份取值时看到的版本，
     * 之后文件又成了新版本的（比如刚采纳），回 stale，不让晚到的旧值盖上去。`turn`：这个视图第几次发（和 release 一起数，可省），
     * 比见过的小就是迟到的，不推，回答带 late。
     */
    async values(id, { view, values, version, turn }) {
      const format = await requireLive(id);
      const viewer = viewFrom(view);
      const order = turnFrom(turn);
      const given = checked(format, values);
      if (version !== null && !Number.isInteger(version)) throw new BufferError('invalid', 'version 应为快照里的版本号');
      return inTurn(id, async () => {
        if (isLate(id, viewer, order)) return { pages: live.state(id).pages, late: true };
        const one = entry(id);
        const snapshot = await read(id, one);
        if (!viewOpen(id, viewer)) throw new BufferError('unavailable', '这个视图的事件流没连着（events 要带同一个 view），连上后再发');
        if (version !== null && snapshot.version !== null && version !== snapshot.version) {
          push(id, one);
          throw new BufferError('stale', `文件现在是版本 ${snapshot.version}，按新的样子重新算了再发`, { current: snapshot.version });
        }
        // 读的当口页面可能走光、这份状态被放开了：以现在登记着的那个为准。
        const now = entry(id);
        now.file = one.file;
        now.version = one.version;
        now.preview = { view: viewer, changed: changedOf(one.file, given) };
        follow(id, now);
        push(id, now);
        tell(id);
        return { pages: live.state(id).pages };
      }).finally(() => refreshed(id));
    },

    /** 面板收起、还原：这个视图试着的那份丢掉，页面回到文件里的值。不是它的（别的视图后来盖过了）、迟到的（`turn`）就不动。 */
    async release(id, { view, turn }) {
      await requireLive(id);
      const viewer = viewFrom(view);
      const order = turnFrom(turn);
      return { released: await inTurn(id, () => !isLate(id, viewer, order) && dropPreview(id, viewer)) };
    },

    /**
     * 请人在画面里点一样东西。`view` 要有一条开着的事件流：点到的从那里回去（只给按的这一个视图），流断了就算取消。
     * 别的视图正在选的，归这一次。
     */
    async pick(id, { view }) {
      await requireLive(id);
      const viewer = viewFrom(view);
      if (!viewOpen(id, viewer)) throw new BufferError('unavailable', '这个视图的事件流没连着（events 要带同一个 view），连上后再选');
      const asked = live.pick(id, viewer, (found) => {
        const file = tracked.get(id)?.file ?? {};
        const picked = found.map(({ name, keys }) => ({ name, keys: keys.filter((one) => has(file, one)) }));
        for (const watcher of watchers.get(id) ?? []) if (watcher.view === viewer) watcher.picked(picked);
      });
      if (!asked) throw new BufferError('unavailable', '没有画面接着');
      return stateOf(id);
    },

    async unpick(id, { view }) {
      await requireLive(id);
      live.unpick(id, viewFrom(view));
      return stateOf(id);
    },

    /**
     * 浮窗打开时交票：每次弹出去一张新的，只认头一页（`page`：那一页自己取的编号，没收到回答再交一次还是它）。
     * App 重开时客户端会照原样再开一遍，那是另一页，回 { ok: false }，它自己收掉。
     */
    async claim(id, { ticket, page }) {
      await requireLive(id);
      const [mine, by] = [viewFrom(ticket), viewFrom(page)];
      if (!tickets.has(mine)) {
        tickets.set(mine, by);
        if (tickets.size > TICKETS) tickets.delete(tickets.keys().next().value);
      }
      return { ok: tickets.get(mine) === by };
    },

    /**
     * 浮窗告诉弹出它的那一页（`view`）：收起了（keep）、停回去（panel）、去看那条批注（thread）；带上停着的取值和能撤的步子，那一页接着用。
     * 回答 { there }：那一页还开着没有。
     */
    async home(id, { view, act, ...carried }) {
      await requireLive(id);
      const viewer = viewFrom(view);
      if (!['keep', 'panel', 'thread'].includes(act)) throw new BufferError('invalid', 'act 应为 keep、panel 或 thread');
      const message = { act, ...carriedFrom(carried) };
      const there = [...(watchers.get(id) ?? [])].filter((one) => one.view === viewer);
      for (const watcher of there) watcher.home(message);
      return { there: there.length > 0 };
    },

    /**
     * 告诉助手画面那边怎么样：每张画面用上了文件的第几版（trying：上面还加着人正在试的）、出没出错、登记了哪些东西；
     * unread：没有画面认得的参数；unclaimed：登记的东西都没提到的参数。都是画面自己说的。没接着画面回答 null。
     */
    async report(id) {
      const screens = live.screens(id);
      if (screens.length === 0 || !(await formatIfLive(id))) return null;
      const { file, pushes } = tracked.get(id) ?? {};
      const claimed = new Set(screens.flatMap((one) => one.parts.flatMap((part) => part.keys)));
      const unread = unreadOf(id, screens);
      const unclaimed = file && screens.some((one) => one.parts.length > 0) ? Object.keys(file).filter((name) => !claimed.has(name)) : [];
      return {
        screens: screens.map(({ applied, late, failed, parts }) => {
          const at = pushes?.get(applied);
          return {
            version: at?.version ?? null,
            ...(at?.trying ? { trying: true } : {}),
            ...(late ? { late: true } : {}),
            ...(failed ? { error: failed } : {}),
            parts: parts.slice(0, LISTED).map(({ name, keys }) => {
              const unknown = file ? keys.filter((one) => !has(file, one)).map((one) => plain(one, 40)) : [];
              return { name, params: keys.filter((one) => !file || has(file, one)), ...(unknown.length > 0 ? { unknown } : {}) };
            }),
            ...(parts.length > LISTED ? { moreParts: parts.length - LISTED } : {}),
          };
        }),
        ...(unread.length > 0 ? { unread } : {}),
        ...(unclaimed.length > 0 ? { unclaimed } : {}),
      };
    },

    /**
     * 视图的事件流（参数文件的）：之后状态一变就调 `send(state)`，挂上时先发一次。回答取消的函数。
     * `picked([{ name, keys }])`：这个视图请人在画面里点的，点到了（从上到下，空的是点在没登记的地方）。
     * `home({ act, proposal, inputs, steps? })`：从这个视图弹出去的浮窗回来的话（见 home）。
     * `view` 给了的话，这个视图的事件流全断了就收回它试着的取值、取消它正在选的。
     */
    watch(id, { view, send, picked = () => {}, home = () => {} }) {
      let list = watchers.get(id);
      if (!list) watchers.set(id, (list = new Set()));
      const watcher = { send, picked, home, view: view && VIEW.test(view) ? view : null, last: null };
      list.add(watcher);
      live.ensure().then(() => tell(id), (error) => console.warn(`画面的状态发不出来：${error.message}`));
      return () => {
        if (!list.delete(watcher)) return;
        if (list.size === 0 && watchers.get(id) === list) watchers.delete(id);
        if (closed || !watcher.view || viewOpen(id, watcher.view)) return;
        live.unpick(id, watcher.view);
        inTurn(id, () => dropPreview(id, watcher.view)).catch((error) => console.warn(`画面没能跟回文件里的值：${error.message}`));
      };
    },

    /** 停模块：放开订阅，关端口。 */
    async close() {
      closed = true;
      await live.close(); // 先于放开：画面收到 gone，正试着的自己退回文件里的数
      for (const [id, one] of [...tracked]) unfollow(id, one);
      watchers.clear();
    },
  };
}
