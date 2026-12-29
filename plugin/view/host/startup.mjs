// 启动的分步记录和等待上限，全在这一处：boot.mjs、入口（entry.mjs）用 step() 跑每一步，外壳和诊断都读 trace.steps、trace.boot。
// - 每一步记 { id, label, start, end, error, slow }，时间是页面时钟（performance.now()，毫秒），没结束的 end 为 null。
// - 有上限的步骤（LIMITS_MS）过了上限还没回答：只提示，不中止。记下 slow，交给 onSlow（外壳写明「某一步已等 N 秒还没回答」、
//   给「重新载入」「关掉视图」，自动存一份诊断）；这一步照常等下去，回答到了就接着往下走，交给 onLate（外壳收起提示，诊断记下迟到完成的时间）。
//   真机上「载入变慢」多半是慢、不是死：过了上限就判失败只会把慢变成卡死。
// - 只有启动真的出错（fail）才停下：中止整次启动的 signal（事件流随之断开），交给 onStop 一次。启动完成（done）后不再停。
// - 步骤被拒（如打开失败）照常抛给调用方：首页写明原因、可以换一个再试，不算启动停下。
// - 首页选定了文件（chosen）：首页那几步（ENTRY_STEPS）还没回答的就不再等——计时作废、不告警，记为「不再等」，迟到的回答也不交给首页
//   （回答一个永远不落定的 Promise）。启动完成（done）后，任何步骤都不再触发 onSlow。
// - 记下上次打开（remember）用 track：只记录、不挡打开、不提示；过了上限就当它落定了。
// - 不属于启动的请求（外壳取会话列表）用 deadline() 限时：过了上限以失败落定，请求本身不中止。
// 不碰页面，单元测试直接用（test/startup.test.mjs）。

export const STEPS = {
  shims: '垫片',
  shell: '外壳',
  last: '上次打开',
  list: '列出文件',
  create: '新建文件',
  sample: '新建示例白板',
  open: '打开文件',
  snapshot: '取快照', // 经请求取 /snapshot（capabilities/db.mjs）；事件流不在启动链上
  remember: '记下上次打开',
  workers: 'Worker 脚本',
  runtime: '运行时',
  'editor-load': '编辑器载入',
  editor: '编辑器起来',
  boot: '启动', // 出错时不在任何一步里
};

/**
 * 等待上限（毫秒）。2026-12-11 用真实规模测（白板 64 KB，含 45 KB 内嵌图；ops.jsonl 830 KB；测试台的 Chrome 加真实模块）：
 * 整个启动 40～230 毫秒；上次打开、打开文件各 1～12 毫秒，第一份快照（当时还走事件流）1～3 毫秒，Worker 脚本 2～15 毫秒，编辑器载入 26～61 毫秒、起来 2～10 毫秒；
 * 正常打开、关掉再开、连续快速重载都一样。真机上 Coda 后台的事件循环卡过 1～1.5 秒，所以模块请求和取快照留到 10 秒；
 * 编辑器的脚本约 3 MB，iPhone 上解析慢，留到 30 秒。sessions 是外壳取会话列表，probes 是自动存诊断时跑可选探针的时间。
 */
import { said } from './errors.mjs';
import { asError } from './report-words.mjs';

export const LIMITS_MS = {
  last: 10_000, list: 10_000, create: 10_000, sample: 10_000, open: 10_000, snapshot: 10_000, remember: 10_000,
  workers: 15_000, 'editor-load': 30_000, editor: 30_000, sessions: 10_000, probes: 20_000,
};

/** 首页阶段的步骤：选定文件后还没回答的就不再等。 */
const ENTRY_STEPS = new Set(['list', 'create', 'sample']);
const DROPPED = '已选定文件，不再等';

const never = () => new Promise(() => {});

/** 启动现在在哪：停下的、正在跑的那一步；都没有时在首页等选文件；完成了是「启动完成后」。 */
export function whereNow(trace) {
  const boot = trace.boot;
  if (!boot) return '载入启动脚本';
  if (boot.done) return '启动完成后';
  if (boot.stopped) return boot.stopped.label;
  const running = trace.steps.findLast((step) => step.end === null && step.id !== 'remember');
  return running?.label ?? '首页（等选文件）';
}

/** 这一步走完了（结束了、没出错）。 */
export const reached = (trace, id) => Boolean(trace.steps?.some((step) => step.id === id && step.end !== null && !step.error));

/** 过了上限、还在等的步骤（先开始的在前）。 */
export const waiting = (trace) => (trace.steps ?? []).filter((step) => step.slow && step.end === null && step.id !== 'remember');

/** 外壳上的一句：某一步过了上限还在等，`now` 是现在的页面时钟。 */
export const slowText = (step, now) => `「${step.label}」已等 ${Math.round((now - step.start) / 1000)} 秒还没回答。`;

/** 外壳上的一句：启动出错停在哪一步。 */
export const stopText = (stopped) => `启动停在「${stopped.label}」：${stopped.error?.message ?? stopped.error}`;

/** `promise` 在 `ms` 内落定就照它，否则以「等了 N 秒没有回答」失败（promise 本身照常跑完，结果没人要）。 */
export function deadline(promise, ms, { setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimer(() => reject(said(`等了 ${Math.round(ms / 1000)} 秒没有回答`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimer(timer));
}

/** `promise` 落定就照它；`signal` 先中止就以它的原因失败，promise 以后怎样都没人听。 */
export function unlessStopped(promise, signal) {
  if (signal.aborted) {
    promise.catch(() => {});
    return Promise.reject(signal.reason);
  }
  let stop;
  const stopped = new Promise((_, fail) => {
    stop = () => fail(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
  });
  return Promise.race([promise, stopped]).finally(() => signal.removeEventListener('abort', stop));
}

/**
 * 开始一次启动。回调（都可省）：
 * - onSlow(step)：某一步过了上限（每步至多一次）；
 * - onLate(step)：过了上限的那一步终于落定了（回答了或被拒，看 step.error）；
 * - onStop(stopped)：启动出错停下（一次），stopped 是 { id, label, error }；
 * - onDone()：启动完成。
 * 回答：
 * - signal：启动出错停下时中止（交给事件流这类一直连着的请求）；
 * - step(id, run)：跑一步，回答 run() 的结果；
 * - track(id, promise)：只记录（不挡后面、不提示），回答一个总会兑现的 Promise：promise 落定或过了上限时兑现；
 * - fail(error)：启动出错，停在抛出它的那一步（不是步骤抛的就是正在跑的那一步，都没有是「启动」）；
 * - chosen()：首页选定了文件，首页那几步还没回答的不再等；
 * - done()：启动完成。
 */
export function startup({ trace, onSlow = () => {}, onLate = () => {}, onStop = () => {}, onDone = () => {}, now = () => performance.now(), setTimer = setTimeout, clearTimer = clearTimeout }) {
  const steps = (trace.steps = []);
  const boot = (trace.boot = { done: false, stopped: null });
  const abort = new AbortController();
  const thrownBy = new WeakMap(); // 步骤抛出的错误 → 那一步：fail 拿到它时停在那一步
  const timers = new WeakMap(); // 步骤 → 它的上限计时（不放进 trace.steps：报告要把它们转成 JSON）
  trace.where = () => whereNow(trace);

  const begin = (id) => {
    const entry = { id, label: STEPS[id] ?? id, start: now(), end: null, error: null };
    steps.push(entry);
    return entry;
  };

  return {
    signal: abort.signal,
    async step(id, run) {
      const entry = begin(id);
      const limit = LIMITS_MS[id];
      timers.set(entry, limit ? setTimer(() => {
        if (boot.done) return;
        entry.slow = true;
        onSlow(entry);
      }, limit) : null);
      try {
        const value = await run();
        if (entry.dropped) return never();
        entry.end = now();
        return value;
      } catch (error) {
        if (entry.dropped) return never();
        entry.end = now();
        entry.error = asError(error);
        if (Object(error) === error) thrownBy.set(error, entry);
        throw error;
      } finally {
        clearTimer(timers.get(entry));
        if (entry.slow && !entry.dropped) onLate(entry);
      }
    },
    track(id, promise) {
      const entry = begin(id);
      const limit = LIMITS_MS[id];
      let timer = null;
      const settled = Promise.resolve(promise).then(() => { entry.end = now(); }, (error) => {
        entry.end = now();
        entry.error = asError(error);
      }).finally(() => clearTimer(timer));
      const timeout = new Promise((resolve) => {
        if (limit) {
          timer = setTimer(() => {
            entry.slow = true;
            resolve();
          }, limit);
        }
      });
      return Promise.race([settled, timeout]);
    },
    fail(error) {
      if (boot.stopped || boot.done) return;
      const entry = thrownBy.get(Object(error))
        ?? steps.findLast((step) => step.end === null && step.id !== 'remember')
        ?? begin('boot');
      entry.error ??= asError(error);
      boot.stopped = { id: entry.id, label: entry.label, error: entry.error };
      abort.abort(new Error(stopText(boot.stopped)));
      onStop(boot.stopped);
    },
    chosen() {
      for (const entry of steps.filter((step) => ENTRY_STEPS.has(step.id) && step.end === null)) {
        clearTimer(timers.get(entry));
        entry.dropped = true;
        entry.end = now();
        entry.error = DROPPED;
        if (entry.slow) onLate(entry); // 已经告警过的：外壳收起提示，证据里记下不再等
      }
    },
    done() {
      boot.done = true;
      onDone();
    },
  };
}
