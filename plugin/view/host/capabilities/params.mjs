// params 能力（OA 契约之外，我们加的）：参数文件里现在的每个值、就地改、撤销重做。形状见 runtime/src/capabilities.ts 的 ParamsCapability。
// - 编辑器看到的 = 模块那边的（快照、事件流）盖上这一页改了、还没从事件流回来的。版本号跟着模块那一份走，面板拿它当依据。
// - 写：经 db 能力的 write（重发、对账、保存状态都在那里）。一次只送一批，途中再改的合成下一批；没送到（unavailable）就隔一会儿再送，
//   直到送到、关了或文件没了。改现有的键用 update：后写的赢，不拒绝人的改动。被拒的（参数已经不在了、放不下）收回这处改动，说一句。
// - 撤销：一步是「哪几个参数从什么变成什么」。只把还停在这一步留下的值上的放回去，别人之后改过的不动；一个也放不回去的步子跳过。
//   面板的采纳也是一步：提交前先占位（place），写成了填上。最上面是还没弄清的占位时撤销先等着，不会越过它去撤更早的。
//   占位时留个名字（哪一块面板），跟着这一步走，撤了又重做也还是它：`undoes` 据此说下一次撤销退的是谁的。
// - fits：一个文档写不写得进文件，和模块的适配器同一处判断。
import { ArtifactError } from '../errors.mjs';

const PREFIX = 'keys/';
const RETRY_MS = [250, 500, 1000, 2000, 5000];
// settled 最多等这么久。
const SETTLE_MS = 10_000;

const nameOf = (path) => path.slice(PREFIX.length);
const pathOf = (name) => PREFIX + name;

/**
 * `write(writes)`：db 能力的 write；`report(event)`：报给外壳（editor-sync）；`isPath`、`validate`：模块适配器的同名成员；
 * `timing`：重送的等待、settled 的时限（测试给短的）。回答 { capability, take(event), close() }。
 */
export function connectParams({ write, report = () => {}, isPath, validate, timing: { retryMs = RETRY_MS, settleMs = SETTLE_MS } = {} }) {
  let base = new Map(); // 名字 → 值：模块那边的
  let position = null; // 它在事件流里的位置 { epoch, seq }
  let version = null;
  let ready = false;
  const own = new Map(); // 名字 → { value（undefined：删掉）, at（写成了的回执 { epoch, seq }，等事件流到那里） }
  let docs = Object.freeze({});
  const undos = []; // 每一步是 Map(名字 → [原来的, 改成的])，可以带 by（谁占的位）；或占位 { place: true }
  const redos = [];
  const listeners = new Set();
  const waiters = new Set();
  let sending = false;
  let flying = []; // 在路上的那一批
  let timer;
  let wake = null;
  let stopped = false;

  const current = (name) => (own.has(name) ? own.get(name).value : base.get(name));

  /** 现在的整份，原来的先后；新加的在后面。一样时是同一个对象：面板据此知道有没有变。 */
  function rebuild() {
    const names = [...new Set([...base.keys(), ...own.keys()])].filter((name) => current(name) !== undefined);
    const same = names.length === Object.keys(docs).length && names.every((name) => docs[pathOf(name)]?.value === current(name));
    if (!same) docs = Object.freeze(Object.fromEntries(names.map((name) => [pathOf(name), Object.freeze({ value: current(name) })])));
  }
  const pending = () => [...own.values()].filter((one) => !one.at).length;
  const tell = (event = {}) => {
    rebuild();
    for (const check of [...waiters]) check();
    for (const listener of [...listeners]) listener(event);
  };
  const synced = () => report({ type: 'editor-sync', pending: pending(), parked: [] });

  /** 事件流到了的，不用再盖着。 */
  function settle() {
    for (const [name, { at }] of own) if (at && position && (at.epoch !== position.epoch || at.seq <= position.seq)) own.delete(name);
  }

  const reasonOf = (error, names) => {
    if (error.code === 'not_found') return `参数 ${names.join('、')} 已经不在文件里了，没有改`;
    if (error.code === 'conflict') return '刚才别处也改了，没有写。再看一眼，还要改就再来一次';
    return `没有改成：${error.message}`;
  };

  const unsent = () => [...own].filter(([, one]) => !one.at);
  const writesOf = (batch) => batch.flatMap(([name, { value }]) => {
    const path = pathOf(name);
    if (value === undefined) return base.has(name) ? [{ op: 'delete', path }] : [];
    return [base.has(name) ? { op: 'update', path, patch: { value } } : { op: 'set', path, data: { value } }];
  });

  async function pump() {
    if (sending) return;
    sending = true;
    let single = false; // 一批被拒了：拆开一个一个送，别的不受牵连
    for (let failures = 0; !stopped;) {
      const batch = unsent().slice(0, single ? 1 : undefined);
      if (batch.length === 0) break;
      const writes = writesOf(batch);
      flying = batch;
      try {
        const { epoch, seq } = writes.length > 0 ? await write(writes) : { epoch: position?.epoch, seq: position?.seq };
        failures = 0;
        for (const [name, one] of batch) if (own.get(name) === one) one.at = { epoch, seq };
        settle();
        tell();
      } catch (error) {
        if (stopped) break;
        if (error.code === 'unavailable') {
          await new Promise((resolve) => {
            wake = resolve;
            timer = setTimeout(resolve, retryMs[Math.min(failures++, retryMs.length - 1)]);
          });
          clearTimeout(timer);
          wake = null;
          continue;
        }
        if (batch.length > 1) {
          single = true;
          continue;
        }
        for (const [name, one] of batch) if (own.get(name) === one) own.delete(name);
        tell({ said: reasonOf(error, batch.map(([name]) => name)) });
      }
      synced();
    }
    flying = [];
    sending = false;
  }

  /** 照 `values`（名字 → 值，undefined 是删掉）改，回答真的变了的：Map(名字 → [原来的, 改成的])。 */
  function put(values) {
    const step = new Map();
    for (const [name, given] of values) {
      const value = given === 0 ? 0 : given; // -0 写进文件就是 0
      const was = current(name);
      if (was === value) continue;
      step.set(name, [was, value]);
      own.set(name, { value });
    }
    return step;
  }
  const after = () => {
    synced();
    tell({ mine: true });
    pump();
  };

  /** 这一步里还放得回去的（`side`：停在哪一边才算）。 */
  const live = (step, side) => (step.place ? [] : [...step].filter(([name, pair]) => current(name) === pair[side]));
  const usable = (stack, side) => {
    for (const step of stack.toReversed()) {
      if (step.place) return 'waiting';
      if (live(step, side).length > 0) return true;
    }
    return false;
  };
  function move(from, to, side) {
    while (from.length > 0) {
      if (from.at(-1).place) return 'waiting';
      const step = from.pop();
      const back = live(step, side);
      if (back.length === 0) continue; // 之后都被别人改过了
      const done = put(back.map(([name, pair]) => [name, pair[1 - side]]));
      const other = side === 1 ? new Map([...done].map(([name, [was, now]]) => [name, [now, was]])) : done;
      to.push(Object.assign(other, { by: step.by }));
      after();
      return true;
    }
    tell();
    return false;
  }

  const fits = (path, data) => {
    if (!isPath(path)) return `不认识的参数 ${path}`;
    return validate(path, data);
  };

  const capability = {
    /** 还没取到快照时是空的。 */
    ready: () => ready,
    docs: () => docs,
    entries: () => Object.entries(docs).map(([path, { value }]) => [nameOf(path), value]),
    version: () => version,
    caughtUp: () => ready && own.size === 0,
    settled: () => new Promise((resolve) => {
      if (stopped) return resolve(false);
      if (own.size === 0) return resolve(true);
      const done = (ok) => {
        clearTimeout(late);
        waiters.delete(check);
        resolve(ok);
      };
      const check = () => (stopped ? done(false) : own.size === 0 && done(true));
      const late = setTimeout(done, settleMs, false);
      waiters.add(check);
    }),
    /** 人改了一个（或几个）值：写进文件，算一步。写不进的抛出，什么都不变。 */
    set(values) {
      for (const [name, value] of Object.entries(values)) {
        const problem = fits(pathOf(name), { value });
        if (problem !== undefined) throw new ArtifactError('invalid', problem);
      }
      const step = put(Object.entries(values));
      if (step.size === 0) return false;
      undos.push(step);
      redos.length = 0;
      after();
      return true;
    },
    canUndo: () => usable(undos, 1),
    canRedo: () => usable(redos, 0),
    undo: () => move(undos, redos, 1),
    redo: () => move(redos, undos, 0),
    /** 下一次撤销退的那一步是谁占的位；人自己改的、没得撤、还等着的是 null。 */
    undoes() {
      const step = undos.findLast((one) => one.place || live(one, 1).length > 0);
      return step?.by ?? null;
    },
    /** 占一个位置（`by`：谁的）：fill 把采纳改了的放进来（before、after 是两份文档），drop 不要了。各只算一次。 */
    place(by) {
      const held = { place: true };
      undos.push(held);
      tell();
      const take = (step) => {
        const at = undos.indexOf(held);
        if (at < 0) return;
        undos.splice(at, 1, ...step);
        if (step.length > 0) redos.length = 0;
        tell();
      };
      return {
        fill(before, now) {
          const step = new Map();
          for (const path of new Set([...Object.keys(before), ...Object.keys(now)])) {
            const pair = [before[path]?.value, now[path]?.value];
            if (pair[0] !== pair[1]) step.set(nameOf(path), pair);
          }
          take(step.size > 0 ? [Object.assign(step, { by })] : []);
        },
        drop: () => take([]),
      };
    },
    fits,
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  return {
    capability,
    take(event) {
      if (event.type === 'snapshot') {
        const same = position?.epoch === event.epoch;
        if (same && event.seq < position.seq) return; // 晚到的旧快照
        base = new Map(event.documents.filter((one) => one.path.startsWith(PREFIX)).map(({ path, data }) => [nameOf(path), data.value]));
        position = { epoch: event.epoch, seq: event.seq };
        version = Number.isInteger(event.version) ? event.version : null;
        ready = true;
      } else if (event.type === 'change') {
        if (position?.epoch === event.epoch && event.seq <= position.seq) return;
        for (const [path, data] of Object.entries(event.changes)) {
          if (!path.startsWith(PREFIX)) continue;
          if (data === null) base.delete(nameOf(path));
          else base.set(nameOf(path), data.value);
        }
        position = { epoch: event.epoch, seq: event.seq };
        if (Number.isInteger(event.version)) version = event.version;
      } else {
        if (event.type === 'connection' && event.connected) wake?.(); // 连上了就马上再送
        if (event.type === 'gone') {
          stopped = true;
          wake?.();
          tell();
        }
        return;
      }
      settle();
      tell();
    },
    // 还没送的交给 db 送一次：它关掉之前排好队的那一批送得出去。
    close() {
      const rest = stopped ? [] : writesOf(unsent().filter((one) => !flying.some(([, sent]) => sent === one[1])));
      if (rest.length > 0) Promise.resolve(write(rest)).catch(() => {});
      stopped = true;
      clearTimeout(timer);
      wake?.();
      listeners.clear();
      for (const check of [...waiters]) check();
    },
  };
}
