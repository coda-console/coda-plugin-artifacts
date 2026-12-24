// 参数文件和转发口之间的那一层（docs/module-api.md 第 16 节）：页面拿哪份取值、视图能做什么、状态怎么告诉视图。
// 只读缓冲层：快照、订阅事件。看效果的取值只在内存里，不写文件、不成版本。
//
// 页面拿到的 = 视图正在试的那份（有的话），否则文件里的。下面几种情况丢掉试的那份，页面跟回文件：
// 视图 release（面板收起、还原）、那个视图的事件流全断了、文件里的值变了（采纳、撤销、恢复、外部改动）。
// 两个视图同时拖，后到的算数。
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BufferError } from './errors.mjs';
import { readMeta } from './files.mjs';
import { formatFor } from './formats/index.mjs';
import { createLivePort } from './live/port.mjs';
import { isPlainObject } from './proposal/values.mjs';

const VIEW = /^[\w.:-]{1,100}$/;
const PREFIX = 'keys/';

const valuesOf = (documents) => Object.fromEntries(documents.filter((one) => one.path.startsWith(PREFIX)).map((one) => [one.path.slice(PREFIX.length), one.data.value]));

/** `port`：转发口听哪个端口（测试给 0）。回答给服务、工具和 main 用的几个调用。 */
export function createTuning({ buffer, state, port, beatMs }) {
  const tracked = new Map(); // 文件编号 → 正在跟着的状态
  const watchers = new Map(); // 文件编号 → Set<{ send, view }>（视图的事件流）
  const queues = new Map(); // 文件编号 → 这个文件排着的活的尾巴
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
    known: async (id) => (await formatIfLive(id)) !== null,
    changed: (id) => {
      for (const one of id === undefined ? new Set([...watchers.keys(), ...tracked.keys()]) : [id]) refreshed(one);
    },
  });

  const stateOf = (id) => ({ ...live.state(id), trying: Boolean(tracked.get(id)?.preview) });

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

  function entry(id) {
    let one = tracked.get(id);
    if (!one) {
      one = { subscription: null, preview: null, file: null, text: null };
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

  /** 读一次文件里现在的值；变了就丢掉试着的那份。回答快照。 */
  async function read(id, one) {
    const snapshot = await buffer.snapshot(id, { checkDisk: false });
    const file = valuesOf(snapshot.documents);
    const text = JSON.stringify(file);
    if (one.preview && one.preview.base !== text) one.preview = null;
    one.file = file;
    one.text = text;
    return snapshot;
  }

  const push = (id, one) => {
    if (one.file) live.set(id, one.preview?.values ?? one.file);
  };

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
      end: () => {
        if (one.subscription === subscription) one.subscription = null;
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
    if (typeof value !== 'string' || !VIEW.test(value)) throw new BufferError('invalid', 'view 应为视图自己取的编号（和事件流的 live 参数一致）');
    return value;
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
        const { checkout, path } = await readMeta(state, id);
        const at = new Map([...format.parse(await readFile(join(checkout, path), 'utf8')).documents.keys()].map((one, i) => [one, i]));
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
      if (!(await live.allow(id, portFrom(upstream)))) throw new BufferError('invalid', '不能把画面接到转发口自己');
      return stateOf(id);
    },

    async deny(id, upstream) {
      await requireLive(id);
      await live.deny(id, portFrom(upstream));
      return stateOf(id);
    },

    /** 让接着的页面重新载入。回答 { pages }（发给了几张）。 */
    async reload(id) {
      await requireLive(id);
      return { pages: live.reload(id) };
    },

    /**
     * 看效果：整份取值推给页面。`view` 要有一条开着的事件流（断了好收回）；`version` 是算这份取值时看到的版本，
     * 之后文件又成了新版本的（比如刚采纳），回 stale，不让晚到的旧值盖上去。
     */
    async values(id, { view, values, version }) {
      const format = await requireLive(id);
      const viewer = viewFrom(view);
      const given = checked(format, values);
      if (version !== null && !Number.isInteger(version)) throw new BufferError('invalid', 'version 应为快照里的版本号');
      return inTurn(id, async () => {
        const one = entry(id);
        const snapshot = await read(id, one);
        if (!viewOpen(id, viewer)) throw new BufferError('unavailable', '这个视图的事件流没连着（events 要带 live=<view>），连上后再发');
        if (version !== null && snapshot.version !== null && version !== snapshot.version) {
          push(id, one);
          throw new BufferError('stale', `文件现在是版本 ${snapshot.version}，按新的样子重新算了再发`, { current: snapshot.version });
        }
        // 读的当口页面可能走光、这份状态被放开了：以现在登记着的那个为准。
        const now = entry(id);
        now.file = one.file;
        now.text = one.text;
        now.preview = { view: viewer, values: given, base: one.text };
        follow(id, now);
        push(id, now);
        tell(id);
        return { pages: live.state(id).pages };
      }).finally(() => refreshed(id));
    },

    /** 面板收起、还原：这个视图试着的那份丢掉，页面回到文件里的值。不是它的（别的视图后来盖过了）就不动。 */
    async release(id, { view }) {
      await requireLive(id);
      const viewer = viewFrom(view);
      return { released: await inTurn(id, () => dropPreview(id, viewer)) };
    },

    /**
     * 视图的事件流（参数文件的）：之后状态一变就调 `send(state)`，挂上时先发一次。回答取消的函数。
     * `view` 给了的话，这个视图的事件流全断了就收回它试着的取值。
     */
    watch(id, { view, send }) {
      let list = watchers.get(id);
      if (!list) watchers.set(id, (list = new Set()));
      const watcher = { send, view: view && VIEW.test(view) ? view : null, last: null };
      list.add(watcher);
      live.ensure().then(() => tell(id), (error) => console.warn(`画面的状态发不出来：${error.message}`));
      return () => {
        if (!list.delete(watcher)) return;
        if (list.size === 0 && watchers.get(id) === list) watchers.delete(id);
        if (closed || !watcher.view || viewOpen(id, watcher.view)) return;
        inTurn(id, () => dropPreview(id, watcher.view)).catch((error) => console.warn(`画面没能跟回文件里的值：${error.message}`));
      };
    },

    /** 停模块：放开订阅，关端口。 */
    async close() {
      closed = true;
      for (const [id, one] of [...tracked]) unfollow(id, one);
      watchers.clear();
      await live.close();
    },
  };
}
