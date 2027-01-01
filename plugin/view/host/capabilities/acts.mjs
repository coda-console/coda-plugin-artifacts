// 一份文件上「人做一步、模块照做」的公用那一半：页面能力（layers.mjs，以后三维的 parts.mjs）接上它，格式自己只说怎么画、交给谁看什么话。
// - 看到的 = 模块那边的（快照、事件流）盖上这一页做了、还没从事件流回来的。撤销、重做算不出会变成什么样，等回执。
// - 动作走 /act，不走 /write：一次送一个，照做的先后。没做成（unavailable、没听到准话）用同一个写入编号再送，直到有准话；外面正在换文件的（conflict）隔一秒再来，最多三次。
//   文件在外面换过（stale）：照着旧的那份做的都不算数，一起放下，取一份快照，说一句。别的不收（要动的那一处没了也是）只放下这一个，后面的收不收由模块一步一步说。
//   放下一步，后面靠着它的跟着放下（fallen）：撤的、重做的就是它，动的是它加的那一个（动作带 `layer`、`do: 'add'` 的）。不然那一下「撤销」会退掉更早的一步。
//   收下了、可是没成为一步的（回执带 idle：别处已经是这个样子了；撤的那一步一样都没退成）也一样：撤它的、重做它的跟着放下。
// - 没有准话的动作一直在留底里（../unsent.mjs，连交出去的那一份原样记着）：页面没了、宿主停了，下次打开时排在最前接着交，编号不变，做过的模块认得出。
//   上次留下的没做成，只放下它自己那一串，不牵连这一页新做的；留在格子里，顶上说一条、看得到原话，人点了「不要了」才清，不再自己重交。
// - 手上还没算一步的（inHand：正打着的字、正拨着的、等着加的图）也一起留底、也算没存的；页面还在的话照常由人做完。补交时它们各有各的编号，不占这一页的号。
//   还在往上传的存不下，记着叫什么，下次打开说一句。
// - 「撤」那一栈的名字（stack）记在同一格留底里，重开以后还撤得了。撤、重做的下一步是什么由模块说（回执带着，载入、重连、采纳、恢复、别处换了文件时另取）。
//   文件在外面换过，栈就空了：原来撤得了的说一句。换了原件模块还接得住步的格式（follows，三维）不自己清，和「说不清是谁换的」（断线期间）一样：
//   问到栈真的空了再说。回到旧版本、撤销那次恢复也换底稿，栈还在。
// - 第一次改之前要说的那句（快照的 note）：这份头一回改（人的、助手的都算）时说一次。以后还要不要说由模块定：改过的快照里就没有了。
import { inOrder } from '../link.mjs';
import { call } from '../service.mjs';
import { unsent as pageUnsent } from '../unsent.mjs';

const RETRY_MS = [250, 500, 1000, 2000, 5000];
const CONFLICT_MS = 1000;
const CONFLICTS = 3;
const ACT_MS = 10_000;
// settled 最多等这么久。
const SETTLE_MS = 10_000;

const random = () => Math.random().toString(36).slice(2, 8).padEnd(4, '0');

/**
 * 格式给的：
 * - `kind`：留底的种类；`stackKey`：撤销那一栈的名字记在留底的哪个键下；`page`：这一页的编号，写入编号以它开头。
 * - `baseOf(docs)`：这几份是照着哪一份底稿的，交的每一步带着它（`src`）。
 * - `docs(now)`：模块那边的几份盖上回执里的以后、拿来画之前过一道（认不得的就地去掉）。
 * - `ahead(action, docs)`：动手那一刻就看得出变成什么样的，路径 → 新的文档（null 是没了）；说不准的回答 null。
 * - `leftOf(steps)`：没做成的几步给人看的那一份 { count, words }。
 * - `refusal()`：现在为什么不能改 { message }，能改回答 null。`hear(event)`：事件先给格式自己看一眼。
 * - `follows`：外面换过底稿以后，先前的步模块接得住（不给就当接不住：当场清掉）。
 * - `words`：{ swapped, stopped, already, notDone（不该发生的不收说这一句；不给就说模块的原话）, log（控制台里怎么称呼）, unfinished(names)（留底里只剩没传完的几样） }。
 * `report(event)`、`ask`、`unsent`、`timing` 同 layers.mjs。回答里的 `act(action)` → { done, why? }：`done` 是 { version, step?, undone?, also?（做完要多说的几句，交的人当场说一次） }，没做成是 null；
 * `submit(action, done)` 是同一件事，直接叫回调。
 */
export function connectActs({ id, session, link, kind, stackKey, page, baseOf, docs: trim = () => {}, ahead, leftOf, refusal = () => null, hear = () => {}, follows = false, words, report = () => {}, ask = call, unsent = pageUnsent, timing: { retryMs = RETRY_MS, conflictMs = CONFLICT_MS, actMs = ACT_MS, settleMs = SETTLE_MS } = {} }) {
  const base = `files/files/${id}`;
  const kept = unsent.words.all().find(([key]) => key === stackKey)?.[1];
  const stack = kept ?? `s-${random()}${random()}`;
  const halt = new AbortController();
  let there = new Map(); // 路径 → 文档：模块那边的
  let position = null; // 它在事件流里的位置 { epoch, seq }
  let version = null;
  let ready = false;
  let problem = null;
  const landed = new Map(); // 写成了、事件流还没到那里的：路径 → { data, epoch, seq }
  const queue = []; // 还没有准话的动作，排在最前的那个在路上：{ body（交出去的整份）, n（这一页的第几个）, done, left（上次留下的哪一条）, step（它在那一条里的样子） }
  let look = () => ({ steps: [], coming: [] }); // 人手上还没算一步的，编辑器给
  let hand = { count: 0, said: '', rev: 0 }; // 手上有几样；最近存进底里的样子和它的号
  let note = null; // 第一次改之前要说的
  let recovered = false; // 上次留下的排好了
  let docs = there;
  let steps = { undo: null, redo: null };
  let owed = false; // 底图换了，还没问到栈空了没有：空了要说一句
  let asked = 0; // 问过几回「下一步撤什么」：晚到的旧回答不算
  let count = 0;
  let pumping = false;
  let wake = null;
  let stopped = false;
  const listeners = new Set();
  const fresh = inOrder();

  /** 现在画着的那一份；没变还是同一个对象。 */
  function rebuild() {
    const now = new Map(there);
    const put = (path, data) => void (data === null ? now.delete(path) : now.set(path, data));
    for (const [path, { data }] of landed) put(path, data);
    trim(now);
    for (const one of queue) {
      const guessed = one.body.src === baseOf(now) ? ahead(one.body, now) : null;
      for (const [path, data] of Object.entries(guessed ?? {})) put(path, data);
    }
    if (now.size !== docs.size || [...now].some(([path, data]) => docs.get(path) !== data && JSON.stringify(docs.get(path)) !== JSON.stringify(data))) docs = now;
  }
  const tell = (event = {}) => {
    rebuild();
    for (const listener of [...listeners]) listener(event);
  };
  const bodyOf = (writeId, action) => ({ session, origin: page, writeId, stack, src: baseOf(docs), ...action });
  /** 头一回动手：把那一栈的名字记下来，重开以后还是它。 */
  const naming = () => void (count === 0 && !kept && unsent.words.write(stackKey, stack));
  /** 手上的也各算一步。样子变了就换编号：别的页可能已经照旧样子补交过，同一个编号模块只认头一回。 */
  function inHand() {
    const { steps: all, coming } = look();
    const said = JSON.stringify(all);
    if (said !== hand.said) hand = { ...hand, said, rev: hand.rev + 1 };
    return [
      ...all.map((action, i) => { const writeId = `${page}-h${hand.rev}.${i}`; return { key: writeId, after: count, body: bodyOf(writeId, action) }; }),
      ...coming.map((name, i) => ({ key: `${page}-c${i}`, after: count, coming: name })),
    ];
  }
  const draft = unsent.keep(id, kind, () => {
    const mine = [...queue.filter((one) => !one.left).map(({ body, n }) => ({ key: body.writeId, after: n - 1, body })), ...inHand()];
    return mine.length > 0 ? { prefix: `${page}-`, last: count, steps: mine } : null;
  }, () => void pump());
  const synced = () => {
    draft.changed();
    report({ type: 'editor-sync', pending: queue.length + hand.count, parked: [] });
  };
  const once = () => {
    const said = note;
    note = null;
    return said ? { said } : {};
  };
  const settle = () => {
    for (const [path, at] of landed) if (position && (at.epoch === position.epoch ? at.seq <= position.seq : !link.ahead())) landed.delete(path);
  };

  /** 上次留下的排到最前，交出去的还是原来那一份。同一页刚放一边的，等它在途的有了结果再看。 */
  async function recover() {
    await unsent.handed(id);
    if (stopped) return;
    const old = unsent.leftovers(id, kind).flatMap((entry) => {
      if (entry.stuck) { // 上回就没做成的：照旧摆着，等人看
        unsent.tell({ id, restored: 0, lost: 0, stuck: entry });
        return [];
      }
      const steps = entry.steps.filter(({ body }) => body);
      const left = { entry, waiting: steps.length, done: 0, rest: entry.steps.filter(({ body }) => !body), why: null };
      if (entry.lost?.length > 0) unsent.tell({ id, restored: 0, lost: entry.lost.length });
      if (left.waiting === 0) over(left);
      return steps.map((step) => ({ body: { ...step.body, session }, step, left, done: () => {} }));
    });
    recovered = true;
    queue.unshift(...old);
    if (old.length > 0) {
      synced();
      tell();
    }
    pump();
  }
  /** 上次留下的那一串都有了准话：做成的清掉，没做成的留给人看。 */
  function over({ entry, done, rest, why: reason }) {
    const why = reason ?? (rest.length > 0 && rest.every(({ coming }) => coming) ? words.unfinished(rest.map(({ coming }) => coming)) : null);
    const stuck = rest.length > 0 ? { ...entry, steps: rest, lost: undefined, stuck: { ...leftOf(rest), ...(why ? { why } : {}) } } : null;
    unsent.settle(entry, stuck);
    unsent.tell({ id, restored: done, lost: 0, ...(stuck ? { stuck } : {}) });
  }
  /** 有了准话。`kept`：没做成、要留给人看的，带着 `why`（说得出原因的）。 */
  function finish(one, receipt, kept = false, why = null, said = undefined) {
    const { left } = one;
    if (left) {
      if (receipt) left.done += 1;
      if (kept) {
        left.rest.push(one.step);
        left.why ??= why;
      }
      left.waiting -= 1;
      if (left.waiting === 0) over(left);
    }
    one.done(receipt, said);
  }
  /**
   * 放下 `gone` 这几步，还有哪些得跟着放下。照人做的先后走一遍：撤销、重做对着的是哪一步；加的那一层没加上，动它的也不算。
   * 回答 { off：放下的, still：里面人没有自己撤掉的 }。
   */
  function fallen(gone) {
    const off = new Set(gone);
    const missing = new Set(); // 没加上的层
    const [made, unmade] = [[], []]; // 做了的，撤了、还能重做的
    const VOID = {}; // 没走成的一次撤销（重做）：接着的重做（撤销）对着的就是它，也不算
    for (const one of queue) {
      const { do: what, layer, after } = one.body;
      if (what === 'undo' || what === 'redo') {
        const [from, to] = what === 'undo' ? [made, unmade] : [unmade, made];
        // 它自己没走成，对着的那步还在。对着的也放下了，就当人已经撤掉（重做回来）了。
        if (off.has(one) && from.at(-1) !== VOID && !off.has(from.at(-1))) {
          to.push(VOID);
          continue;
        }
        const top = from.pop();
        if (top === VOID || off.has(top)) off.add(one);
        if (top !== VOID) to.push(top ?? null); // null：这一队以前做的
        continue;
      }
      if (missing.has(layer) || missing.has(after)) off.add(one);
      if (off.has(one) && what === 'add') missing.add(layer);
      made.push(one);
      unmade.length = 0;
    }
    return { off, still: new Set(made.filter((one) => off.has(one))) };
  }

  /** 知道了下一步撤什么。回答要说的那一句。 */
  function learn({ undo, redo }) {
    const said = owed && !undo && !redo ? { said: words.swapped } : null;
    owed = false;
    steps = { undo, redo };
    return said;
  }
  /** 问不到就隔一会儿再问，几回都不行等重新连上。 */
  async function refreshSteps() {
    const mine = ++asked;
    for (const ms of [0, ...retryMs]) {
      if (ms > 0) await new Promise((resolve) => setTimeout(resolve, ms));
      if (stopped || mine !== asked) return;
      const answer = await ask(`${base}/steps?stack=${stack}`, undefined, { signal: halt.signal, limit: actMs }).catch(() => null);
      if (stopped || mine !== asked) return;
      if (answer) return tell(learn(answer) ?? {});
    }
  }
  /** 照模块现在的重来：文件在外面换过，事件多半还在路上。 */
  async function refresh() {
    const value = await ask(`${base}/snapshot`, undefined, { signal: halt.signal, limit: actMs }).catch(() => null);
    if (stopped || !value) return;
    const event = { type: 'snapshot', ...value };
    take(event);
    report(event);
  }
  const wait = (ms) => new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    wake = () => {
      clearTimeout(timer);
      resolve();
    };
  });

  async function pump() {
    if (pumping || !recovered) return;
    pumping = true;
    for (let failures = 0, conflicts = 0; queue.length > 0 && !stopped;) {
      const [one] = queue;
      if (draft.dropped() && !one.left) break; // 人说了不要了
      const left = link.era; // 出发时的纪元
      let receipt;
      try {
        receipt = await ask(`${base}/act`, one.body, { signal: halt.signal, limit: actMs });
      } catch (error) {
        if (stopped) break;
        const unheard = error.code === 'unavailable' || error.unknown;
        if (unheard || (error.code === 'conflict' && conflicts++ < CONFLICTS)) {
          await wait(unheard ? retryMs[Math.min(failures++, retryMs.length - 1)] : conflictMs);
          wake = null;
          continue;
        }
        const swapped = error.code === 'stale';
        // 照着同一张旧图做的，模块一步也不会收，一起放下；上次留下的和这一页做的各算各的。
        const { off, still } = fallen(swapped ? queue.filter(({ body }) => body.src === one.body.src && body.origin === one.body.origin) : [one]);
        for (const each of off) queue.splice(queue.indexOf(each), 1);
        failures = conflicts = 0;
        if (['stale', 'missing_document', 'read_only'].includes(error.code)) void refresh();
        synced();
        const odd = error.code === 'invalid' || error.code === 'missing_pieces';
        if (odd) console.error(`${words.log}的一步没收：${one.body.do} ${one.body.layer ?? ''}：${error.message}`);
        const mute = odd && words.notDone; // 有这一句的格式，这两样是不该发生的，不给人看模块的原话
        const said = mute ? words.notDone : error.message;
        // 上次留下的没做成，顶上另有一条，带着原话。
        tell(one.left ? {} : { said });
        for (const each of off) finish(each, null, still.has(each), swapped || mute ? null : error.message, said);
        continue;
      }
      failures = conflicts = 0;
      const off = receipt.idle ? fallen([one]).off : new Set([one]);
      for (const each of off) queue.splice(queue.indexOf(each), 1);
      for (const [path, data] of Object.entries(receipt.documents)) landed.set(path, { data, epoch: receipt.epoch, seq: receipt.seq });
      // 收下了、还没进文件，栏上仍是「保存中」；赶在下面说「没有要交的了」之前，中间不闪一下「已保存」。
      report({ type: 'write-end', left, receipt });
      asked += 1; // 这之前问的不算了
      const more = receipt.steps && learn(receipt.steps);
      settle();
      synced();
      tell(receipt.idle ? {} : once());
      if (more) tell(more);
      const { id: step } = receipt.steps?.[one.body.do === 'undo' ? 'redo' : 'undo'] ?? {};
      finish(one, { version: receipt.version, ...(step && !receipt.idle ? { step } : {}), ...(receipt.undone ? { undone: receipt.undone } : {}), ...(receipt.also ? { also: receipt.also } : {}) });
      if (receipt.also && one.left) tell({ said: receipt.also.join('。') }); // 上次留下的没有人等着回答，在这里说
      off.delete(one);
      if (off.size > 0 && !receipt.undone) tell({ said: words.already }); // 撤不成的，为什么已经在 undone 里
      for (const each of off) finish(each, null, false, null, receipt.undone ? undefined : words.already);
    }
    pumping = false;
  }

  function take(raw) {
    hear(raw);
    for (const event of link.take(raw)) {
      const more = {};
      const src = baseOf(there);
      const outside = event.type === 'change' && event.actor === 'external';
      let look = event.type === 'snapshot';
      if (event.type === 'snapshot') {
        if (fresh(event)) problem = event.problem;
        if (!event.turned && event.seq < position?.seq) continue;
        if (!ready) note = event.note ?? null;
        there = new Map(event.documents.map(({ path, data }) => [path, data]));
        version = Number.isInteger(event.version) ? event.version : null;
        if (!ready) void recover();
        ready = true;
      } else if (event.type === 'change') {
        if (event.seq <= position?.seq) continue;
        there = new Map(there);
        for (const [path, data] of Object.entries(event.changes)) data === null ? there.delete(path) : there.set(path, data);
        if (Number.isInteger(event.version)) version = event.version;
        // 同一份文件开在两处，用的是同一栈：那边做一步，这边的下一步也变了。
        look = outside || (event.actor === 'person' && event.origin !== page);
        if (event.actor === 'agent') Object.assign(more, once(), { agent: Object.keys(event.changes).filter((path) => event.changes[path] !== null) });
      } else {
        const held = landed.size;
        // 图层没变，只是事件流又走了一步（存上了、有人说话）。
        if (event.seq > position?.seq) {
          position = { epoch: event.epoch, seq: event.seq };
          settle();
        }
        if (event.type === 'status' && fresh(event)) problem = event.problem;
        if (event.type === 'connection' && event.connected) {
          wake?.();
          if (ready) void refreshSteps();
          void pump();
        }
        if (event.type === 'gone') stop();
        if (event.type === 'status' || event.type === 'gone' || landed.size !== held) tell();
        continue;
      }
      position = { epoch: event.epoch, seq: event.seq };
      settle();
      if (src !== undefined && baseOf(there) !== src) {
        const had = steps.undo !== null || steps.redo !== null;
        if (outside && !follows) {
          if (had) more.said = words.swapped;
          steps = { undo: null, redo: null };
        } else {
          owed ||= had;
          look = true;
        }
      }
      tell(more);
      if (look) void refreshSteps();
    }
  }
  function stop() {
    if (stopped) return;
    stopped = true;
    halt.abort(new Error('这份文件关了'));
    wake?.();
    draft.release(); // 剩下的留给下次打开
    for (const one of queue.splice(0)) if (!one.left) one.done(null, words.stopped);
  }

  const onChange = (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const caughtUp = () => queue.length === 0 && landed.size === 0;
  /** 交一步；有了准话叫 `done(结果, 没做成时的那句)`。回音要赶在下一个回答前头的（图片）直接给回调，不多绕一层 promise。 */
  function submit(action, done) {
    const why = stopped ? words.stopped : refusal()?.message;
    if (why) {
      tell({ said: why });
      return done(null, why);
    }
    naming();
    count += 1;
    // `src` 是动手那一刻画着的那份：以后外面换了文件，这一步就不做。
    queue.push({ body: bodyOf(`${page}-${count}`, action), n: count, done });
    synced();
    tell();
    pump();
  }
  const act = (action) => new Promise((resolve) => submit(action, (done, why) => resolve(why ? { done, why } : { done })));

  return {
    act, submit,
    undo: () => act({ do: 'undo' }),
    redo: () => act({ do: 'redo' }),
    steps: () => steps,
    take,
    onChange,
    /** 这份文件关了。 */
    stop() {
      stop();
      listeners.clear();
    },
    stack,
    signal: halt.signal,
    again: () => void refreshSteps(),
    ready: () => ready,
    docs: () => docs,
    version: () => version,
    problem: () => problem,
    inHand(now) {
      look = now;
      return () => {
        const { steps: all, coming } = look();
        const last = hand.count;
        hand.count = all.length + coming.length;
        if (all.length > 0) naming();
        if (hand.count !== last) synced();
        else if (last > 0) draft.changed();
      };
    },
    caughtUp,
    settled: () => new Promise((resolve) => {
      let off = () => {};
      const done = (ok) => {
        clearTimeout(late);
        off();
        resolve(ok);
      };
      const look = () => {
        if (stopped || refusal() !== null) done(false);
        else if (caughtUp()) done(true);
      };
      const late = setTimeout(done, settleMs, false);
      off = onChange(look);
      look();
    }),
  };
}
