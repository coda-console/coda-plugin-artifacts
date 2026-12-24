// 启动的证据：启动记录（各步耗时、在等哪一步、错误）随外壳一起载入，不用等 probes.mjs 载入也能马上存。
// 诊断面板的报告（probes.mjs 的 runChecks）也用这里的几项和 meta，格式一样。
// autoEvidence：某一步过了上限（或启动出错）时，自动往插件的 diagnostics/ 存一份报告，同一次启动只有一个文件：
// - 一过上限就存启动记录（只有「启动的各步」「未捕获的错误」两项和 meta），不等别的；
// - 然后在 LIMITS_MS.probes 内跑可选的探针（runChecks），跑完了把结果补进同一份；没跑完写明；
// - 之后每有一步迟到完成、启动完成或出错，都把最新的启动记录补进同一份；
// - 启动之外的事（note：换文件慢了、失败了）也进同一份，meta.actions 是最近点过什么。
// 每次都发整份报告，带上这次启动的编号（boot）：模块按编号认出是同一份，覆盖同一个文件（lib/diagnostics.mjs）。各次依次发。
import { LIMITS_MS, deadline, waiting, whereNow } from './startup.mjs';

const check = (id, label, status, detail) => ({ id, label, status, detail });
const seconds = (ms) => `${(ms / 1000).toFixed(1)} 秒`;
const describe = (error) => `${error?.name ?? 'Error'}: ${error?.message ?? error}`;

/**
 * 启动的各步：用了多久、在等哪一步（trace.steps，startup.mjs 记的）。
 * 完成了通过（有过了上限的记录）；出错停下了、或还有过了上限还在等的不通过；还在走（或在首页等选文件）记录。
 */
export function startupCheck(trace, now = performance.now()) {
  const steps = trace.steps ?? [];
  const boot = trace.boot;
  const lines = steps.map((step) => {
    const how = step.end !== null
      ? `${Math.round(step.end - step.start)} 毫秒${step.slow ? '（过了上限）' : ''}${step.error ? `，出错：${step.error}` : ''}`
      : step.slow ? `已等 ${seconds(now - step.start)}，过了上限，还没回答` : '还在等';
    return `${step.label}：${how}（第 ${seconds(step.start)} 开始）`;
  });
  const late = steps.filter((step) => step.slow && step.end !== null && step.id !== 'remember');
  const slow = waiting(trace);
  const status = !boot || boot.stopped || slow.length ? 'fail' : boot.done ? (late.length ? 'info' : 'pass') : 'info';
  const head = boot?.stopped ? `启动停在「${boot.stopped.label}」：${boot.stopped.error}`
    : slow.length ? `启动在等「${slow[0].label}」，已等 ${seconds(now - slow[0].start)}`
      : boot?.done ? `启动完成${late.length ? `；过了上限才完成的：${late.map((step) => `「${step.label}」第 ${seconds(step.end)}`).join('、')}` : ''}`
        : `启动在「${whereNow(trace)}」`;
  return check('startup', '启动的各步', status, [head, ...lines].join('\n'));
}

// 每条带上发生时启动走到哪、页面时钟（index.html 记的）：「Script error.」这类细节被屏蔽的，只能靠这两样对上。
export function errorsCheck(trace) {
  return check('uncaught-errors', '未捕获的错误', trace.errors.length ? 'fail' : 'pass',
    trace.errors.length ? trace.errors.slice(0, 10).map((e) => `[${e.kind}] ${e.message.split('\n')[0]}${e.step ? `（${e.step}，第 ${seconds(e.at)}）` : ''}`).join('\n') : '没有');
}

/** 事件流的情况（capabilities/db.mjs 记在 trace.sync）：快照经请求取到几份、收到事件和 reset 几条，每条连接的时序（页面时钟，毫秒）。 */
const streamOf = (sync) => (sync ? {
  connected: sync.connected, snapshots: sync.snapshots, events: sync.events, resets: sync.resets, reconnects: sync.reconnects,
  error: sync.error, gone: sync.gone, connections: sync.connections,
} : null);

/** 报告的 meta：设备、环境、垫片、Worker，启动记录，以及事件流的连接时序。 */
export function reportMeta(trace) {
  return {
    at: new Date().toISOString(),
    platform: window.coda?.platform ?? 'unknown',
    userAgent: navigator.userAgent,
    href: location.href,
    origin: self.origin,
    isSecureContext: window.isSecureContext,
    cryptoSubtle: Boolean(globalThis.crypto?.subtle),
    cryptoRandomUUID: typeof globalThis.crypto?.randomUUID === 'function',
    contract: window.openartifacts?.version ?? null,
    shims: trace.shims,
    workers: trace.workers.map(({ url, name, via, messages, error }) => ({ url, name, via, messages, ...(error ? { error } : {}) })),
    boot: trace.boot ?? null,
    steps: trace.steps ?? [],
    actions: trace.actions ?? [],
    stream: streamOf(trace.sync),
  };
}

/**
 * 自动留证据。`post(message)`：交给模块（window.coda.postMessage）；`probe()`：跑全部探针，回答 runChecks 的报告。回答：
 * - slow(step)：某一步过了上限；
 * - late(step)：过了上限的那一步落定了；
 * - stop(stopped)：启动出错停下；
 * - done()：启动完成。
 * 第一次 slow 或 stop 时建报告、存下、跑探针；之后的只在已有报告时补进去。
 */
export function autoEvidence({ trace, post, probe, probeMs = LIMITS_MS.probes, now = () => performance.now() }) {
  const boot = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  let report = null;
  let sending = Promise.resolve();

  const save = () => {
    const message = { type: 'diagnostics', boot, report: JSON.parse(JSON.stringify(report)) }; // 发出时的样子
    sending = sending.then(() => post(message)).catch(() => {}); // 存不上的，下一次补进来时整份再发
    return sending;
  };
  // 换上最新的启动记录两项和 meta，探针的结果留着。
  const refresh = (auto = {}) => {
    report.meta = { ...reportMeta(trace), auto: { ...report.meta.auto, ...auto } };
    for (const item of [startupCheck(trace, now()), errorsCheck(trace)]) {
      const at = report.checks.findIndex((one) => one.id === item.id);
      if (at >= 0) report.checks[at] = item;
      else report.checks.push(item);
    }
  };
  let probing = false; // 探针跑过（或正在跑）没有
  const create = (auto) => {
    report = { meta: { auto: { boot, ...auto } }, checks: [] };
    refresh();
    save();
  };
  const begin = (auto) => {
    if (report) refresh(auto);
    else create(auto);
    probing = true;
    const started = now();
    deadline(probe(), probeMs).then((full) => {
      report.checks = full.checks;
      refresh({ probes: `跑完了，用了 ${Math.round(now() - started)} 毫秒` });
    }, (error) => {
      refresh({ probes: `没在 ${probeMs / 1000} 秒内跑完：${describe(error)}` });
    }).then(save);
  };

  return {
    slow(step) {
      if (!probing) return begin({ reason: 'slow', step: step.id, label: step.label, waitedMs: Math.round(now() - step.start) });
      refresh();
      save();
    },
    late(step) {
      if (!report) return;
      refresh({ late: [...(report.meta.auto.late ?? []), { step: step.id, label: step.label, completedMs: Math.round(step.end), ...(step.error ? { error: step.error } : {}) }] });
      save();
    },
    stop(stopped) {
      if (!probing) return begin({ reason: 'failed', step: stopped.id, label: stopped.label, error: stopped.error });
      refresh({ stopped });
      save();
    },
    done() {
      if (!report) return;
      refresh({ doneMs: Math.round(now()) });
      save();
    },
    /**
     * 启动之外要留据的事（换文件慢了、失败了）：{ step, label, waitedMs?, error? }。记在 meta.auto.notes 里。
     * 只存记录、不跑探针：探针会另起 Worker、写存储去试平台，不该在人正用着的时候做。
     */
    note(what) {
      if (!report) return create({ reason: 'note', ...what, notes: [what] });
      refresh({ notes: [...(report.meta.auto.notes ?? []), what] });
      save();
    },
  };
}
