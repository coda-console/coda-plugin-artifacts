// 平台检查：诊断面板在真实设备上跑，测试台（scripts/harness.mjs）跑同一份。只在从外壳「⋯」打开诊断时才载入（shell.mjs 动态 import），平时不载入。
// 每项 { id, label, status, detail }：status 为 pass（可用）、fail（编辑器或候选方案用不了）、info（平台限制，已有绕过或只作记录）、
// unverified（没观察到能判定的结果）、skipped（启动还没走到这一项要看的那一步，不算失败；按 trace.steps 判断，见 startup.mjs）。
// 启动有一步过了上限或出错时，自动存的报告（evidence.mjs）在限定时间内也跑一遍，所以每项都要在启动没走完时也能回答。
// 「启动的各步」「未捕获的错误」两项和 meta 在 evidence.mjs（自动存时不等这里载入）。
// 不读也不写用户正在编辑的白板：渲染只看画面上画出了几个元素，快照和事件流只看同步状态（trace.sync）。
// 传输测试不在这里（transport.mjs）：自动存诊断时也跑这里的检查，传输测试只在点按钮时跑。
import { NativeWorker } from './shims.mjs';
import { errorsCheck, reportMeta, startupCheck } from './evidence.mjs';
import { forReport } from './report-words.mjs';
import { call } from './service.mjs';
import { reached, whereNow } from './startup.mjs';

const INITIAL_RENDER_TIMEOUT_MS = 15000;
const REPLY_TIMEOUT_MS = 10000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 在 `ms` 内等到 `check()` 为真；回答是否等到。 */
async function waitFor(check, ms) {
  const deadline = performance.now() + ms;
  while (performance.now() < deadline) {
    if (check()) return true;
    await sleep(50);
  }
  return check();
}

/** 起一个 Worker，等它的第一条消息；回答 { ok, data } 或 { ok: false, error }。 */
function workerReply(create, ms = 3000) {
  return new Promise((resolve) => {
    let worker;
    const timer = setTimeout(() => finish({ ok: false, error: `${ms} 毫秒内没有回音` }), ms);
    const finish = (result) => {
      clearTimeout(timer);
      worker?.terminate();
      resolve(result);
    };
    try {
      worker = create();
      worker.addEventListener('message', (event) => finish({ ok: true, data: event.data }));
      worker.addEventListener('error', (event) => finish({ ok: false, error: forReport(event) }));
    } catch (error) {
      finish({ ok: false, error: forReport(error) });
    }
  });
}

const check = (id, label, status, detail) => ({ id, label, status, detail });

/** 启动的步骤 `step` 还没走完、也不是停下的那一步：这一项记为未到这一步；否则为 null，照常检查。 */
function notYet(trace, step, id, label) {
  if (reached(trace, step) || trace.boot?.stopped?.id === step) return null;
  return check(id, label, 'skipped', `未到这一步（启动停在「${whereNow(trace)}」）`);
}

function editorStarted(trace) {
  const skip = notYet(trace, 'editor', 'editor-started', '编辑器启动');
  if (skip) return skip;
  const root = document.getElementById('root');
  const ok = root.childElementCount > 0 && Boolean(trace.sync?.snapshots);
  return check('editor-started', '编辑器启动', ok ? 'pass' : 'fail',
    ok ? `编辑器已挂载，快照经请求取到` : `#root 子元素 ${root.childElementCount}，经请求取到的快照 ${trace.sync?.snapshots ?? 0} 份`);
}

// 停在首页、还没选文件时没有格式。
const renderedOf = (trace) => trace.format?.rendered ?? { id: 'file-rendered', label: '文件显示', empty: '还没有打开文件', look: () => null };

/** 打开的文件在画面上画出来没有：怎么算画出来由格式说明的 rendered 定（formats/）。 */
async function fileRendered(trace) {
  const { id, label, empty, look } = renderedOf(trace);
  const skip = notYet(trace, 'editor', id, label);
  if (skip) return skip;
  if (!look(trace)) return check(id, label, 'fail', empty);
  await waitFor(() => look(trace).ok, INITIAL_RENDER_TIMEOUT_MS);
  const { ok, detail } = look(trace);
  return check(id, label, ok ? 'pass' : 'fail', detail);
}

/** 一条事件流连接的时序：开始（页面时钟）、回答头、第一块，各是开始后多少毫秒。 */
const connectionLine = (c) => `第 ${(c.start / 1000).toFixed(1)} 秒连${c.query ? '（续）' : ''}：回答头 ${c.headers === null ? '没到' : `${c.headers - c.start} 毫秒`}，`
  + `第一块 ${c.chunks[0] ? `${c.chunks[0].at - c.start} 毫秒` : '没到'}，共 ${c.count} 块 ${c.bytes} 字节${c.reset ? '，收到 reset' : ''}${c.error ? `，${forReport(c.error)}` : ''}`;

/**
 * db 的同步（capabilities/db.mjs 记在 trace.sync）：快照经请求取到（启动只等它）；事件流连着才通过，还在第一次连时记录（不算失败），
 * 断开在重连、不再重连（gone）不通过。不读也不写白板。
 */
function dbStream(trace) {
  const skip = notYet(trace, 'snapshot', 'db-subscription', 'db 同步（快照经请求，事件流接模块）');
  if (skip) return skip;
  const sync = trace.sync;
  if (!sync) return check('db-subscription', 'db 同步（快照经请求，事件流接模块）', 'fail', '还没有打开白板');
  const connecting = !sync.connected && !sync.gone && sync.connections.every((c) => c.headers === null && !c.error);
  const status = sync.snapshots > 0 && sync.connected ? 'pass' : sync.snapshots > 0 && connecting ? 'info' : 'fail';
  return check('db-subscription', 'db 同步（快照经请求，事件流接模块）', status, [
    `快照经请求取到 ${sync.snapshots} 份`,
    `事件流${sync.connected ? '连着' : sync.gone ? `不再重连：${forReport(sync.gone)}` : connecting ? '正在连' : `断开了（${sync.error ? forReport(sync.error) : '原因不明'}），正在重连`}；纪元 ${sync.position?.epoch ?? '无'}，序号 ${sync.position?.seq ?? '无'}`,
    `收到事件 ${sync.events} 条，reset ${sync.resets} 次，重连 ${sync.reconnects} 次`,
    ...sync.connections.slice(-5).map(connectionLine),
  ].join('\n'));
}

async function moduleImport() {
  const results = [];
  try {
    const module = await import(new URL('./probe/module.mjs', import.meta.url).href);
    results.push(`插件文件：${module.loaded ? '可以' : '导入了但内容不对'}`);
  } catch (error) {
    results.push(`插件文件：${forReport(error)}`);
  }
  const blob = URL.createObjectURL(new Blob(['export const loaded = true;'], { type: 'text/javascript' }));
  try {
    results.push(`blob 地址：${(await import(blob)).loaded ? '可以' : '导入了但内容不对'}`);
  } catch (error) {
    results.push(`blob 地址：${forReport(error)}`);
  }
  const ok = results.every((r) => r.endsWith('可以'));
  return check('module-import', 'ES 模块动态加载', ok ? 'pass' : 'fail', results.join('\n'));
}

/**
 * 编辑器的 Worker 能不能起来。只有确实观察到示例白板的 whiteboard-looks 回过包（它给水彩图上色），且编辑器起的清单里的 Worker 都回过包才算通过。
 * 判定按顺序：
 * - 启动报错：trace.workers 里任何一个有 error（不按清单过滤，清单外的和构造时同步抛的也算），或清单里的 Worker 没经 blob 起，
 *   或清单里的脚本按编辑器的起法起不来，或 window.Worker 没换成包装：不通过；
 * - 没起：还没观察到编辑器起 whiteboard-looks（水彩图没进视口时编辑器不会起它）：未验证；
 * - 起了没回包：等 REPLY_TIMEOUT_MS 后，whiteboard-looks 或清单里别的已起的 Worker 仍没回过包：不通过；
 * - 否则通过。
 * 清单里的脚本各起一次是用编辑器同样的起法（blob 地址的经典 Worker），脚本末尾加一句回报：收到说明整份脚本的顶层代码跑完了。
 * 平台原本的三种起法只作记录。导出给测试台，用造出来的 trace.workers 验证三种反例能区分开。
 */
export async function editorWorkerCheck(trace) {
  const probe = new URL('./probe/worker.mjs', import.meta.url).href;
  const blob = (...parts) => URL.createObjectURL(new Blob(parts, { type: 'text/javascript' }));
  const native = await workerReply(() => new NativeWorker(probe, { type: 'module' }));
  const classic = await workerReply(() => new NativeWorker(blob('postMessage({ ok: true })')));
  const blobModule = await workerReply(() => new NativeWorker(blob('postMessage({ ok: true })'), { type: 'module' }));
  const scripts = [...(trace.workerScripts ?? [])];
  const started = [];
  for (const [href, script] of scripts) {
    started.push([href.split('/').pop(), await workerReply(() => new NativeWorker(blob(script, '\n;postMessage({ codaWorkerReady: true });')), 10000)]);
  }
  const nameOf = (w) => w.name || w.url.split('/').pop();
  const editor = trace.workers.filter((w) => scripts.some(([href]) => href === w.url));
  const looks = editor.filter((w) => w.name === 'whiteboard-looks');
  // 编辑器起的 Worker 可能还在忙第一个请求：等它们都回过包或出错，至多 REPLY_TIMEOUT_MS。
  const settled = await waitFor(() => trace.workers.every((w) => w.messages > 0 || w.error), REPLY_TIMEOUT_MS);
  const wrapped = window.Worker !== NativeWorker;
  const broken = [
    ...trace.workers.filter((w) => w.error).map((w) => `${nameOf(w)} 出错：${w.error}`),
    ...editor.filter((w) => !w.error && w.via !== 'blob').map((w) => `${nameOf(w)} 没经 blob 起（${w.via}）`),
    ...started.filter(([, r]) => !r.ok).map(([name, r]) => `${name} 按编辑器的起法起不来：${r.error}`),
    ...(wrapped ? [] : ['window.Worker 没换成包装']),
    ...(scripts.length ? [] : ['清单没取到']),
  ];
  const silent = editor.filter((w) => !w.messages);
  const [status, verdict] = broken.length ? ['fail', `不通过（启动报错）：${broken.join('；')}`]
    : !looks.length ? ['unverified', '未验证（没起）：还没观察到编辑器起 whiteboard-looks（示例的水彩图进了视口才会起）']
      : silent.length ? ['fail', `不通过（起了没回包）：${silent.map(nameOf).join('、')} 等了 ${REPLY_TIMEOUT_MS} 毫秒${settled ? '' : '仍'}没有回包`]
        : ['pass', `通过：whiteboard-looks 回过 ${looks.reduce((n, w) => n + w.messages, 0)} 条，编辑器起的 ${editor.length} 个清单里的 Worker 都回过包`];
  return check('worker', '编辑器的 Worker', status, [
    verdict,
    `编辑器起过的：${trace.workers.map((w) => `${nameOf(w)}（${w.via}，收到消息 ${w.messages} 条${w.error ? `，出错：${w.error}` : ''}）`).join('、') || '还没有'}`,
    `编辑器的 Worker 脚本 ${scripts.length} 个，按编辑器的起法（blob 地址的经典 Worker）各起一次：${started.map(([name, r]) => `${name} ${r.ok ? '起来了' : r.error}`).join('；') || '没有（清单没取到）'}`,
    `window.Worker：${wrapped ? '已换成 blob 起法的包装' : '没换（编辑器的 Worker 会照原样用插件文件地址起）'}`,
    `平台原本（只作记录）：插件文件地址的模块 Worker ${native.ok ? '可以' : native.error}；blob 地址的经典 Worker ${classic.ok ? '可以' : classic.error}；blob 地址的模块 Worker ${blobModule.ok ? '可以' : blobModule.error}`,
  ].join('\n'));
}

/**
 * 安全上下文和只在安全上下文里有的接口。编辑器生成 id 用 crypto.getRandomValues（非安全上下文也有），没有它判不通过；
 * 其余的缺了只影响列出的功能，记为 info。用途据 OA 源码和构建产物，见 docs/spike/platform-findings.md「真机结果」。
 */
function secureContext() {
  const has = (value) => (value ? '有' : '没有');
  const lines = [
    `isSecureContext：${window.isSecureContext}`,
    `crypto.getRandomValues：${has(typeof globalThis.crypto?.getRandomValues === 'function')}（编辑器生成 id 用）`,
    `crypto.randomUUID：${has(typeof globalThis.crypto?.randomUUID === 'function')}（编辑器没用到）`,
    `crypto.subtle：${has(globalThis.crypto?.subtle)}（编辑器没用到）`,
    `navigator.clipboard：${has(navigator.clipboard)}（复制文字用到，没有时复制失败）`,
    `navigator.locks：${has(navigator.locks)}（没有时编辑器退回 sessionStorage）`,
  ];
  const status = typeof globalThis.crypto?.getRandomValues !== 'function' ? 'fail' : window.isSecureContext ? 'pass' : 'info';
  return check('secure-context', '安全上下文与加密接口', status, lines.join('\n'));
}

async function webAssembly() {
  // (func (export "add") (param i32 i32) (result i32) local.get 0 local.get 1 i32.add)
  const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 7, 1, 96, 2, 127, 127, 1, 127, 3, 2, 1, 0, 7, 7, 1, 3, 97, 100, 100, 0, 0, 10, 9, 1, 7, 0, 32, 0, 32, 1, 106, 11]);
  try {
    const { instance } = await WebAssembly.instantiate(bytes);
    const sum = instance.exports.add(2, 3);
    return check('wasm', 'WebAssembly', sum === 5 ? 'pass' : 'fail', `编译并调用 add(2, 3) = ${sum}`);
  } catch (error) {
    return check('wasm', 'WebAssembly', 'fail', forReport(error));
  }
}

function webGL() {
  const lines = [];
  let any = false;
  for (const kind of ['webgl2', 'webgl']) {
    const gl = document.createElement('canvas').getContext(kind);
    if (!gl) {
      lines.push(`${kind}：拿不到上下文`);
      continue;
    }
    any = true;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    lines.push(`${kind}：可以（${info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)}）`);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
  return check('webgl', 'WebGL', any ? 'pass' : 'fail', lines.join('\n'));
}

async function indexedDBProbe() {
  try {
    const request = indexedDB.open('coda-artifacts-probe');
    return await new Promise((resolve) => {
      request.onsuccess = () => {
        request.result.close();
        indexedDB.deleteDatabase('coda-artifacts-probe');
        resolve('可以');
      };
      request.onerror = () => resolve(forReport(request.error));
    });
  } catch (error) {
    return forReport(error);
  }
}

async function storage(trace) {
  const local = trace.native.localStorage;
  const session = trace.native.sessionStorage;
  const idb = await indexedDBProbe();
  const lines = [
    `localStorage：${local.ok ? '可以' : local.error}`,
    `sessionStorage：${session.ok ? '可以' : session.error}`,
    `IndexedDB：${idb}`,
    `垫片：${trace.shims.filter((s) => s.includes('Storage')).join('；') || '没有'}`,
  ];
  const shimmedFine = ['localStorage', 'sessionStorage'].every((name) => {
    try {
      window[name].setItem('coda-artifacts-probe', '1');
      window[name].removeItem('coda-artifacts-probe');
      return true;
    } catch {
      return false;
    }
  });
  const status = !shimmedFine ? 'fail' : local.ok && session.ok && idb === '可以' ? 'pass' : 'info';
  return check('storage', 'localStorage 与 IndexedDB', status, lines.join('\n'));
}

/** 视图取过的地址里，插件文件（coda-view://view/）和本插件服务（coda-view://service/）之外的（应为空）。 */
function foreignRequests(viewBase) {
  const own = [viewBase, viewBase.replace(/view\/$/, 'service/'), 'blob:', 'data:'];
  return performance.getEntriesByType('resource').map((e) => e.name).filter((url) => !own.some((prefix) => url.startsWith(prefix)));
}

// 运行时还没装（启动没走到）而又没有别的问题时，这一项记为未到这一步；插件之外的请求、CSP 拦截照样算不通过。
function ourRuntime(trace, viewBase) {
  const foreign = foreignRequests(viewBase);
  const clean = foreign.length === 0 && trace.csp.length === 0;
  const skip = clean && notYet(trace, 'runtime', 'runtime', '用我们装的运行时，不连 OA 类型服务');
  if (skip) return skip;
  const ok = typeof window.openartifacts?.use === 'function' && clean;
  const lines = [
    `window.openartifacts ${window.openartifacts?.version ?? '没有'}`,
    `插件之外的请求：${foreign.join(' ') || '没有'}`,
    `CSP 拦截：${trace.csp.map((v) => `${v.directive} ${v.blocked}`).join(' ') || '没有'}`,
  ];
  return check('runtime', '用我们装的运行时，不连 OA 类型服务', ok ? 'pass' : 'fail', lines.join('\n'));
}

/**
 * 「算图能不能用」：问模块（服务 imaging），模块起一个进程画一小块图。只给人打开的诊断面板问；runChecks 不带它，启动慢、出错时自动存的报告不起进程。
 * 不能用算不通过：图片打不开、也改不了。没问到模块不知道能不能用，只记一笔。
 */
export async function imagingCheck() {
  const line = (status, detail) => check('imaging', '算图能不能用', status, detail);
  try {
    const { ok, detail } = await call('imaging/check', undefined, { limit: 15_000 });
    return ok ? line('pass', detail) : line('fail', `${detail}。图片打不开、也改不了，别的照常`);
  } catch (error) {
    return line('info', `没问到模块：${forReport(error)}`);
  }
}

/** 「点选装没装」：问模块这一样大件下到哪了（lib/models.mjs）。没装不算不通过：人点一下才下。和上一项一样，只给人打开的面板问。 */
export async function pickCheck() {
  const line = (status, detail) => check('pick', '点选装没装', status, detail);
  const mb = (bytes) => `${Math.round(bytes / 1e6)} MB`;
  try {
    const { state, got, size, why } = await call('files/models/pick', undefined, { limit: 15_000 });
    if (state === 'ready') return line('pass', `装了（${mb(size)}）`);
    if (state === 'loading') return line('info', `在下：${mb(got)}，共 ${mb(size)}`);
    if (state === 'failed') return line('info', `没下成：${why?.message}。手上有 ${mb(got)}，共 ${mb(size)}`);
    if (state === 'absent') return line('info', `没装。要下 ${mb(size)}${got ? `，手上已有 ${mb(got)}` : ''}`);
    return line('info', '模块的回答看不懂');
  } catch (error) {
    return line('info', `没问到：${forReport(error)}`);
  }
}

/** 人打开的诊断面板要的整份报告：平台检查，另加「点选装没装」「算图能不能用」。参数同 runChecks。 */
export async function panelChecks(options) {
  const [report, pick, imaging] = await Promise.all([runChecks(options), pickCheck(), imagingCheck()]);
  report.checks.push(pick, imaging);
  return report;
}

/** 跑全部检查。`viewBase` 是插件目录的地址（coda-view://view/）。 */
export async function runChecks({ trace, viewBase }) {
  // 每项单独兜住：一项的检查本身出错（例如启动没走完，示例没读到）记成这一项不通过，其余照跑、报告照常交给模块。
  const run = async (id, label, probe) => {
    try {
      return await probe();
    } catch (error) {
      return check(id, label, 'fail', `检查本身出错：${forReport(error)}`);
    }
  };
  const checks = [
    await run('startup', '启动的各步', () => startupCheck(trace)),
    await run('editor-started', '编辑器启动', () => editorStarted(trace)),
    errorsCheck(trace),
    await run(renderedOf(trace).id, renderedOf(trace).label, () => fileRendered(trace)),
    await run('db-subscription', 'db 同步（快照经请求，事件流接模块）', () => dbStream(trace)),
    await run('module-import', 'ES 模块动态加载', () => moduleImport()),
    ...(trace.format?.editor.workers ? [await run('worker', '编辑器的 Worker', () => editorWorkerCheck(trace))] : []),
    await run('secure-context', '安全上下文与加密接口', () => secureContext()),
    await run('wasm', 'WebAssembly', () => webAssembly()),
    await run('webgl', 'WebGL', () => webGL()),
    await run('storage', 'localStorage 与 IndexedDB', () => storage(trace)),
    await run('runtime', '用我们装的运行时，不连 OA 类型服务', () => ourRuntime(trace, viewBase)),
  ];
  // 检查过程中出的错也算（放在最后重看一遍）。
  checks[checks.findIndex((c) => c.id === 'uncaught-errors')] = errorsCheck(trace);
  return {
    meta: reportMeta(trace),
    checks,
  };
}
