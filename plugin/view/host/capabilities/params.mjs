// params 能力（OA 契约之外，我们加的）：参数文件里现在的每个值、就地改、撤销重做。形状见 runtime/src/capabilities.ts 的 ParamsCapability。
// - 编辑器看到的 = 模块那边的（快照、事件流）盖上这一页改了、还没从事件流回来的。版本号跟着模块那一份走，面板拿它当依据。
// - 写：经 db 能力的 write（重发、对账、保存状态都在那里）。一次只送一批，途中再改的合成下一批；没送到（unavailable）就隔一会儿再送，
//   直到送到、关了或文件没了。改现有的键用 update：后写的赢，不拒绝人的改动。被拒的（参数已经不在了、放不下）收回这处改动，说一句。
//   是改还是建看动手那一刻有没有它：改到一半被别处删了的，不又建出来。
// - 撤销、重做的写带上「我以为现在是什么」（ifMatch）：文件里已经是别人的，就不写那一个，说一句；人直接改的不带，照旧后写的赢。
// - 结果不明的一批（db 以 unavailable 失败、没带 notWritten）：可能已经写进去了。照约定原样再交（write 的 again，db 沿用原来的编号，
//   模块认得出，不会再写一遍），直到有明确的答复；这中间不发新的，后来的改动和撤销排在它后面，留底也一直带着它。
//   确定没写进去的（notWritten）、排在前一批后面没发的（held）退回待发，改回去就抵掉。
// - 留底：没确认的改动每次变了都交给 `unsent`（形状同编辑器交给 db 的，见 db.mjs），页面没了、宿主停了，下次打开时补交：文件里还是人动手那一刻的值才写，
//   外面在那以后改成别的就不写，留一条给人看（unsent-board.mjs）。离开时选了放弃，写会被拒，这里等着，关掉就停。
// - 撤销：一步是「哪几个参数从什么变成什么」。只把还停在这一步留下的值上的放回去，别人之后改过的不动；一个也放不回去的步子跳过。
//   面板的采纳也是一步：提交前先占位（place），写成了填上。最上面是还没弄清的占位时撤销先等着，不会越过它去撤更早的。
//   占位时留个名字（哪一块面板），跟着这一步走，撤了又重做也还是它：`undoes` 据此说下一次撤销退的是谁的。
// - 步子能带到同一份文件的另一页去（弹成浮窗、停回来）：`steps` 交出来，那边 `merge`。每一步有编号、做的时刻（at）、最后一次
//   撤销或重做的时刻（moved）。合的时候同一步照后动过的那份，按做的先后排；重做的只留比最近一步更晚撤的（又做了新的就不能重做更早撤的）。
// - fits：一个文档写不写得进文件，和模块的适配器同一处判断。
import { ArtifactError } from '../errors.mjs';
import { createLink } from '../link.mjs';
import { sha256 } from '../sha256.mjs';

const PREFIX = 'keys/';
const RETRY_MS = [250, 500, 1000, 2000, 5000];
// settled 最多等这么久。
const SETTLE_MS = 10_000;
// 带走步子时，还没弄清写进去没有的采纳最多等这么久；一次最多带这么多（JSON 的长度，和模块收的一样）。
const STEPS_WAIT_MS = 1000;
const STEPS_MAX = 16 * 1024;

const nameOf = (path) => path.slice(PREFIX.length);
const pathOf = (name) => PREFIX + name;
/** 值是 `value` 的那份文档的哈希，和模块的 documentHash 一样；没有它为 null。 */
const hashOf = (value) => (value === undefined ? null : sha256(JSON.stringify({ value })));

/**
 * `link`：认纪元的那一处；`write(writes, again)`：db 能力的 write；`report(event)`：报给外壳（editor-sync）；`isPath`、`validate`：模块适配器的同名成员；
 * `unsent(changes)`：没确认的改动 [{ write, base（改之前的文档）, sent（在途的） }]，从旧到新；
 * `timing`：重送的等待、settled、steps 的时限（测试给短的），钟。回答 { capability, take(event), close() }。
 */
export function connectParams({ link = createLink(), write, report = () => {}, unsent: keep = () => {}, isPath, validate, timing: { retryMs = RETRY_MS, settleMs = SETTLE_MS, stepsMs = STEPS_WAIT_MS, clock = Date.now } = {} }) {
  let base = new Map(); // 名字 → 值：模块那边的
  let position = null; // 它在事件流里的位置 { epoch, seq }
  let version = null;
  let ready = false;
  // 还没确认的改动：名字 → { value（undefined：删掉）, was（动手那一刻文件里是什么；自己前一批写成了就是那一批的）, back（撤销、重做来的） }
  const own = new Map();
  const landed = new Map(); // 写成了、事件流还没到那里的：名字 → { value, epoch, seq }
  let docs = Object.freeze({});
  let theirs = 0; // 别处的改动进来过几次
  const undos = []; // 每一步是 Map(名字 → [原来的, 改成的])，带 { id, at, moved, by（谁占的位，可省） }；或占位 { place: true, … }
  const redos = [];
  const page = Math.random().toString(36).slice(2, 12);
  let made = 0;
  let last = 0;
  /** 现在的时刻，一次比一次大：同一毫秒做的、别处带来的都排得出先后。 */
  const stamp = () => (last = Math.max(clock(), last + 1));
  const mark = (by) => {
    const at = stamp();
    return { id: `${page}-${made += 1}`, at, moved: at, by };
  };
  const gone = []; // 撤了、也不能重做了的：只剩编号和时刻，带过去好让还留着它的那一页也放下
  const bury = ({ id, at, moved }) => void gone.push(Object.assign(new Map(), { id, at, moved }));
  /** 做了 `at` 这一步：在它之前撤的不能重做了。 */
  const forgetRedos = (at) => {
    for (const one of redos.splice(0)) one.moved > at ? redos.push(one) : bury(one);
  };
  const listeners = new Set();
  const waiters = new Set();
  let sending = false;
  let flying = []; // 在路上的那一批；结果不明、等着原样再交的也算
  let doubtful = null; // 结果不明的那一批交给 db 的数组：再交要用同一个
  let timer;
  let wake = null;
  let stopped = false;

  /** 文件里现在的，就这一页知道的。 */
  const known = (name) => (landed.has(name) ? landed.get(name).value : base.get(name));
  const current = (name) => (own.has(name) ? own.get(name).value : known(name));

  /** 现在的整份，原来的先后；新加的在后面。一样时是同一个对象：面板据此知道有没有变。 */
  function rebuild() {
    const names = [...new Set([...base.keys(), ...landed.keys(), ...own.keys()])].filter((name) => current(name) !== undefined);
    const same = names.length === Object.keys(docs).length && names.every((name) => docs[pathOf(name)]?.value === current(name));
    if (!same) docs = Object.freeze(Object.fromEntries(names.map((name) => [pathOf(name), Object.freeze({ value: current(name) })])));
  }
  const tell = (event = {}) => {
    rebuild();
    stash();
    for (const check of [...waiters]) check();
    for (const listener of [...listeners]) listener(event);
  };
  const synced = () => report({ type: 'editor-sync', pending: own.size, parked: [] });

  /** 事件流到了的，不用再盖着。 */
  function settle() {
    // 写进了新纪元、它的快照还没到的留着。
    for (const [name, at] of landed) if (position && (at.epoch === position.epoch ? at.seq <= position.seq : !link.ahead())) landed.delete(name);
  }

  const writeOf = (name, was, value) => {
    const path = pathOf(name);
    if (value === undefined) return { op: 'delete', path };
    return was === undefined ? { op: 'set', path, data: { value } } : { op: 'update', path, patch: { value } };
  };
  let kept = false; // 上次交出去的不是空的
  /** 没确认的都交去留底：在途的在前，同一个名字后来又改的接在它后面。关了以后交出去的那几处由 db 自己收尾。 */
  function stash() {
    if (stopped) return;
    const changes = [];
    const values = new Map(); // 名字 → 走到这一处时是什么
    for (const [list, sent] of [[flying, true], [waiting(), false]]) {
      for (const [name, { value, was: from }] of list) {
        const was = values.has(name) ? values.get(name) : from;
        values.set(name, value);
        if (was !== value) changes.push({ write: writeOf(name, was, value), base: was === undefined ? undefined : { value: was }, sent });
      }
    }
    if (changes.length > 0 || kept) keep(changes);
    kept = changes.length > 0;
  }

  const reasonOf = (error, names) => {
    if (error.code === 'not_found') return `参数 ${names.join('、')} 已经不在文件里了，没有改`;
    if (error.code === 'conflict') return '刚才别处也改了，没有写。再看一眼，还要改就再来一次';
    return `没有改成：${error.message}`;
  };

  /** 还没送的。 */
  const waiting = () => [...own].filter(([, one]) => !flying.some(([, sent]) => sent === one));
  /** `was`：撤销、重做以为文件里现在是什么。 */
  const writesOf = (batch) => batch.flatMap(([name, { value, was, back }]) => {
    const path = pathOf(name);
    const there = known(name) !== undefined;
    const match = back ? { ifMatch: hashOf(was) } : {};
    if (value === undefined) return there || back ? [{ op: 'delete', path, ...match }] : [];
    return [was === undefined && !there ? { op: 'set', path, data: { value }, ...match } : { op: 'update', path, patch: { value }, ...match }];
  });

  /** 这会儿送得出去的。撤销、重做先和知道的比一遍：已经是那样的不用写，成了别人的放下（记进 `clashed`）。 */
  function sendable(clashed) {
    const out = [];
    for (const [name, one] of own) {
      if (one.back && known(name) !== one.was) {
        own.delete(name);
        if (known(name) !== one.value) clashed.push(name);
      } else if (one.back && one.value === one.was) own.delete(name);
      else out.push([name, one]);
    }
    return out;
  }

  async function pump() {
    if (sending) return;
    sending = true;
    let single = false; // 一批被拒了：拆开一个一个送，别的不受牵连
    for (let failures = 0; !stopped;) {
      const again = doubtful !== null;
      let batch = flying;
      if (!again) {
        const clashed = [];
        const before = own.size;
        batch = sendable(clashed).slice(0, single ? 1 : undefined);
        if (own.size < before) {
          synced();
          tell(clashed.length > 0 ? { said: reasonOf({ code: 'conflict' }, clashed) } : {});
        }
      }
      if (batch.length === 0) break;
      const writes = doubtful ?? writesOf(batch);
      flying = batch;
      try {
        const going = writes.length > 0 ? write(writes, again) : { epoch: position?.epoch, seq: position?.seq };
        stash(); // 交出去了才有写入编号
        const { epoch, seq } = await going;
        failures = 0;
        flying = [];
        doubtful = null;
        for (const [name, one] of batch) {
          landed.set(name, { value: one.value, epoch, seq });
          if (own.get(name) === one) own.delete(name);
          else if (own.has(name)) own.get(name).was = one.value;
        }
        settle();
        tell();
      } catch (error) {
        if (stopped) break; // 关掉时在途的由 db 收尾，留底里还算在途
        const unclear = error.code === 'unavailable' && (again || !(error.notWritten || error.held));
        doubtful = unclear ? writes : null;
        if (!unclear) flying = [];
        if (error.code === 'unavailable') {
          stash();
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
    sending = false;
  }

  /** 照 `values`（名字 → 值，undefined 是删掉）改，回答真的变了的：Map(名字 → [原来的, 改成的])。`back`：是撤销、重做。 */
  function put(values, back = false) {
    const step = new Map();
    for (const [name, given] of values) {
      const value = given === 0 ? 0 : given; // -0 写进文件就是 0
      const was = current(name);
      if (was === value) continue;
      step.set(name, [was, value]);
      own.set(name, { value, was: own.has(name) ? own.get(name).was : known(name), back });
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
      if (back.length === 0) { // 之后都被别人改过了
        if (from === redos) bury(step);
        continue;
      }
      const done = put(back.map(([name, pair]) => [name, pair[1 - side]]), true);
      const other = side === 1 ? new Map([...done].map(([name, [was, now]]) => [name, [now, was]])) : done;
      const next = Object.assign(other, { id: step.id, at: step.at, moved: stamp(), by: step.by });
      // 重做回来的排回它做的时候：撤了以后别处又做过的（合进来的）仍在它上面。
      if (to === undos) to.splice(to.findLastIndex((one) => one.at < next.at) + 1, 0, next);
      else to.push(next);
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
    /** 别处改过几次：没变就是这一阵都是自己改的。 */
    theirs: () => theirs,
    caughtUp: () => ready && own.size === 0 && landed.size === 0,
    settled: () => new Promise((resolve) => {
      if (stopped) return resolve(false);
      if (own.size === 0 && landed.size === 0) return resolve(true);
      const done = (ok) => {
        clearTimeout(late);
        waiters.delete(check);
        resolve(ok);
      };
      const check = () => (stopped ? done(false) : own.size === 0 && landed.size === 0 && done(true));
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
      undos.push(Object.assign(step, mark()));
      forgetRedos(step.at);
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
      return (!step?.place && step?.by) || null;
    },
    /** 占一个位置（`by`：谁的）：fill 把采纳改了的放进来（before、after 是两份文档），drop 不要了。各只算一次。 */
    place(by) {
      const held = { place: true, ...mark(by) };
      undos.push(held);
      tell();
      const take = (step) => {
        const at = undos.indexOf(held);
        if (at < 0) return;
        undos.splice(at, 1, ...step);
        if (step.length > 0) forgetRedos(held.at);
        tell();
      };
      return {
        fill(before, now) {
          const step = new Map();
          for (const path of new Set([...Object.keys(before), ...Object.keys(now)])) {
            const pair = [before[path]?.value, now[path]?.value];
            if (pair[0] !== pair[1]) step.set(nameOf(path), pair);
          }
          take(step.size > 0 ? [Object.assign(step, { id: held.id, at: held.at, moved: held.at, by })] : []);
        },
        drop: () => take([]),
      };
    },
    /** 带到另一页去的步子，撤了还能重做的也在里面；从最近动过的往回装，装不下就到此为止。还没弄清的采纳等一小会儿，等不到就不带它。 */
    async steps() {
      await new Promise((resolve) => {
        const check = () => {
          if (!stopped && undos.some((one) => one.place)) return;
          clearTimeout(late);
          waiters.delete(check);
          resolve();
        };
        const late = setTimeout(() => (waiters.delete(check), resolve()), stepsMs);
        waiters.add(check);
        check();
      });
      const all = [...undos.filter((one) => !one.place).map((step) => [step, false]), ...[...redos, ...gone].map((step) => [step, true])];
      const out = [];
      let size = 2;
      for (const [step, undone] of all.sort(([a], [b]) => b.moved - a.moved)) {
        const { id, at, moved, by } = step;
        const one = { id, at, moved, undone, ...(by === undefined ? {} : { by }), pairs: [...step].map(([name, [was, now]]) => [name, was ?? null, now ?? null]) };
        size += JSON.stringify(one).length + 1;
        if (size > STEPS_MAX) break;
        out.push(one);
      }
      return out;
    },
    /** 把另一页的步子合进来，见文件头。 */
    merge(steps) {
      const all = new Map([...undos.filter((one) => !one.place).map((step) => [step.id, { step, undone: false }]), ...[...redos, ...gone.splice(0)].map((step) => [step.id, { step, undone: true }])]);
      for (const { id, at, moved, undone, by, pairs } of steps) {
        last = Math.max(last, at, moved);
        if (all.get(id)?.step.moved >= moved) continue;
        const step = new Map(pairs.map(([name, was, now]) => [name, [was ?? undefined, now ?? undefined]]));
        all.set(id, { step: Object.assign(step, { id, at, moved, by }), undone });
      }
      const of = (which) => [...all.values()].filter((one) => one.undone === which).map((one) => one.step);
      undos.splice(0, undos.length, ...[...undos.filter((one) => one.place), ...of(false)].sort((a, b) => a.at - b.at));
      redos.splice(0, redos.length, ...of(true).sort((a, b) => a.moved - b.moved));
      forgetRedos(Math.max(0, ...[...all.values()].map((one) => one.step.at)));
      tell();
    },
    fits,
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  return {
    capability,
    take(raw) {
      for (const event of link.take(raw)) {
        if (event.type === 'snapshot') {
          if (!event.turned && event.seq < position?.seq) continue; // 晚到的旧快照
          base = new Map(event.documents.filter((one) => one.path.startsWith(PREFIX)).map(({ path, data }) => [nameOf(path), data.value]));
          version = Number.isInteger(event.version) ? event.version : null;
          ready = true;
        } else if (event.type === 'change') {
          if (event.seq <= position?.seq) continue;
          for (const [path, data] of Object.entries(event.changes)) {
            if (!path.startsWith(PREFIX)) continue;
            if (data === null) base.delete(nameOf(path));
            else base.set(nameOf(path), data.value);
          }
          if (Number.isInteger(event.version)) version = event.version;
        } else {
          if (event.type === 'connection' && event.connected) wake?.(); // 连上了就马上再送
          if (event.type === 'gone') {
            stopped = true;
            wake?.();
            tell();
          }
          continue;
        }
        position = { epoch: event.epoch, seq: event.seq };
        settle();
        // 自己写的早就算上了，事件到了样子不变；变了就是别处改的。
        const before = docs;
        rebuild();
        if (docs !== before) theirs += 1;
        tell();
      }
    },
    // 还没送的交给 db 送一次：它关掉之前排好队的那几批送得出去，前一批没交到，后面的也不送。
    close() {
      if (!stopped && doubtful && wake) Promise.resolve(write(doubtful, true)).catch(() => {}); // 正歇着的那一批先再交一次
      // 撤销的等不到前一批的结果了：照它写成了算。对不上就不写，底还留着。
      const sent = new Map(flying.map(([name, { value }]) => [name, value]));
      const batches = [[], []]; // 撤销的另送一批：它被拒了，人直接改的照样写进去
      const rest = stopped ? [] : waiting().filter(([name, one]) => {
        const was = !one.back ? one.was : sent.has(name) ? sent.get(name) : known(name);
        if (one.back && (was === one.value || (!sent.has(name) && was !== one.was))) return false;
        return batches[one.back ? 1 : 0].push(...writesOf([[name, { ...one, was }]])) > 0;
      });
      if (rest.length > 0) {
        for (const writes of batches) if (writes.length > 0) Promise.resolve(write(writes, false)).catch(() => {});
        flying = [...flying, ...rest];
        stash();
      }
      stopped = true;
      clearTimeout(timer);
      wake?.();
      listeners.clear();
      for (const check of [...waiters]) check();
    },
  };
}
