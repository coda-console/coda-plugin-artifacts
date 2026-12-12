// 视图的启动顺序：记下平台原本的表现并垫上（shims）→ 外壳 → 入口：这个会话上次打开过白板就直接打开它，否则（或打不开）选一个，
// 交给模块打开（files 服务的 /open），经请求取它的快照（事件流随后在后台连，启动不等它），记下「上次打开」（不等它）；Worker 脚本和编辑器入口一开始就去取，和这些并行
// → 外壳接上发给哪个会话、送达状态 → 装 window.openartifacts（capabilities/，db 接模块的缓冲层，comments 接模块里的批注，history 接模块的版本）→ 加载 OA 编辑器。
// 每一步（含入口的列出、新建示例、清掉上次打开）经 startup.mjs 记录、限时：某一步过了上限，外壳写明它已等多久、给「重新载入」「关掉视图」，
// 自动存一份诊断，这一步照常等，回答到了就接着装完；启动出错才停下。
// 编辑器产物（view/editor/）不改：这里读它的 index.html，取里面引用的样式和单文件脚本，接管 React 根的挂载和卸载。
import { connectBoard, createCapabilities, resendAsk } from './capabilities/index.mjs';
import { bindContexts, chooseBoard } from './entry.mjs';
import { installRuntime } from './runtime.mjs';
import { call } from './service.mjs';
import { mountShell } from './shell.mjs';
import { installShims, installWorkers, memoryStorage } from './shims.mjs';
import { startup } from './startup.mjs';

const platform = window.__codaArtifacts;
const EDITOR = './editor/index.html';
const WORKERS = './editor/workers.json';

/** 相对 view/ 的路径 → 地址。 */
const resolve = (path) => new URL(path, new URL('../', import.meta.url)).href;

/** 按编辑器入口（`page`：它的 HTML）加载样式表和 <script type="module">，等脚本都载入完。 */
async function loadEditor(page) {
  const entry = resolve(EDITOR);
  const html = await page;
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  for (const link of parsed.querySelectorAll('link[rel="stylesheet"][href]')) {
    const style = document.createElement('link');
    style.rel = 'stylesheet';
    style.crossOrigin = '';
    style.href = new URL(link.getAttribute('href'), entry).href;
    document.head.append(style);
  }
  // OA 单文件入口会自行 createRoot(...).render(...)，没有导出卸载函数。把入口包成可重复调用的函数，
  // 每次有独立的模块状态、存储和 Worker。只接管根的创建，保留 React 的 unmount（含 doc.flush）。
  const script = parsed.querySelector('script[type="module"][src]');
  const url = new URL(script.getAttribute('src'), entry).href;
  const source = await (await fetch(url)).text();
  const root = /([\w$]+\.createRoot)\(document\.getElementById\("root"\)\)\.render\(/;
  if (!root.test(source)) throw new Error('编辑器入口没有预期的 createRoot 挂载点');
  const code = source.replace(root, 'mountEditor($1,').replaceAll('import.meta.url', JSON.stringify(url));
  const blob = URL.createObjectURL(new Blob([
    'export default function(mountEditor, Worker, localStorage, sessionStorage){\n', code, '\n}',
  ], { type: 'text/javascript' }));
  try {
    return (await import(blob)).default;
  } finally {
    URL.revokeObjectURL(blob);
  }
}

// 入口的输入法保护、加载保护和 React 在 document 上的 selectionchange 都在组件外注册，
// unmount 不会移除。只在同步初始化期间收集这些监听，随后立即还原。
function withListeners(target, signal, run) {
  const own = Object.hasOwn(target, 'addEventListener');
  const add = target.addEventListener;
  target.addEventListener = function (type, listener, options) {
    add.call(this, type, listener, options);
    signal.addEventListener('abort', () => {
      target.removeEventListener(type, listener, options);
      if (type === 'pagehide') listener(); // 结束加载保护的逐帧检查
    }, { once: true });
  };
  try {
    return run();
  } finally {
    if (own) target.addEventListener = add;
    else delete target.addEventListener;
  }
}

/** 编辑器挂上了：#root 里有了子元素。 */
const editorMounted = (signal) => new Promise((done) => {
  const root = document.getElementById('root');
  const observer = new MutationObserver(() => check());
  const check = () => {
    if (root.childElementCount === 0) return;
    observer.disconnect();
    done();
  };
  signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  observer.observe(root, { childList: true });
  check();
});

// 冻结的运行时只安装一次。use() 每次取当前命名空间，旧编辑器拿到的对象始终绑定旧文件。
const runtime = {};
const template = document.body.cloneNode(true);
let workers;
let editorPage;
let editor;

bindContexts(window.coda, async ({ session, path, generation, signal, current }) => {
  platform.workers = []; // Worker 脚本共用，实例和报错只记本次挂载
  const trace = { ...platform, marks: { start: performance.now() } };
  window.__codaArtifacts = trace;
  let shell;
  let root;
  const boot = startup({
    trace,
    onSlow: (step) => current() && shell?.slow(step),
    onLate: (step) => current() && shell?.late(step),
    onStop: (stopped) => shell?.stop(stopped),
    onDone: () => shell?.done(),
  });
  signal.addEventListener('abort', () => {
    root?.unmount();
    for (const name of Object.keys(runtime)) delete runtime[name];
    document.body.replaceChildren(...template.cloneNode(true).childNodes);
  }, { once: true });

  try {
    await boot.step('shims', () => {
      if (generation === 1) installShims(platform);
    });
    if (!current()) return;
    shell = await boot.step('shell', () => mountShell({ trace, session, signal, generation }));
    if (!current()) return;
    editorPage ??= fetch(resolve(EDITOR)).then((response) => response.text());
    editorPage.catch(() => {});
    const ready = boot.step('workers', async () => {
      await (workers ??= installWorkers(platform, resolve(WORKERS)));
      trace.workerScripts = platform.workerScripts;
    });
    ready.catch(() => {});
    const last = session && !path ? (await boot.step('last', () => call('boards/last', { session }, { signal })).catch(() => null))?.path : null;
    if (!current()) return;
    let remembered = Promise.resolve();
    const { meta, db, comments, history } = await chooseBoard({
      session, path, signal, last,
      step: boot.step,
      forget: () => boot.step('forget', () => call('boards/forget', { session }, { signal })),
      async open(path) {
        const meta = await boot.step('open', () => call('files/open', { session, path }, { signal }));
        signal.throwIfAborted();
        const board = await boot.step('snapshot', () => connectBoard({
          id: meta.id, session, target: shell.target, report: shell.report, signal: AbortSignal.any([boot.signal, signal]),
        }));
        signal.throwIfAborted();
        // 记不下只是下次要从入口选，所以不等它；「换一个白板」等它落定再清（外壳的 setFile）。
        remembered = boot.track('remember', call('boards/remember', { session, id: meta.id }));
        return { meta, ...board };
      },
    });
    if (!current()) return;
    boot.chosen(); // 入口里还没回答的列出白板等不再等
    shell.setFile(meta.path, remembered);
    shell.setSessions(() => call('boards/sessions', { session, id: meta.id }, { signal }));
    trace.sync = db.sync;
    trace.board = { name: meta.path, ids: db.initial.documents.filter((doc) => doc.path.startsWith('elements/')).map((doc) => doc.path.slice('elements/'.length)) };
    await ready;
    if (!current()) return;
    await boot.step('runtime', () => {
      const capabilities = createCapabilities({ db: db.capability, comments: comments.capability, history: history.capability, id: meta.id, session, signal, target: shell.target });
      shell.setDeliveries({
        load: () => call(`files/files/${meta.id}/deliveries`, undefined, { signal }),
        resend: (row) => (row.thread ? comments.capability.sendToAgent(row.thread) : resendAsk({ id: meta.id, session, signal, to: shell.target(), delivery: row.delivery })),
        labelOf: (thread) => comments.label(thread),
        agents: () => comments.agents(),
      });
      Object.assign(runtime, capabilities);
      if (!window.openartifacts) installRuntime(runtime);
    });
    const launch = await boot.step('editor-load', () => (editor ??= loadEditor(editorPage)));
    if (!current()) return;
    trace.marks.editorLoading = performance.now();
    await boot.step('editor', () => {
      withListeners(window, signal, () => launch((createRoot, tree) => {
        if (!current()) return;
        root = withListeners(document, signal, () => createRoot(document.getElementById('root')));
        root.render(tree);
      }, function Worker(url, options) {
        signal.throwIfAborted();
        const worker = new window.Worker(url, options);
        signal.addEventListener('abort', () => worker.terminate(), { once: true });
        return worker;
      }, memoryStorage(), memoryStorage()));
      return editorMounted(signal);
    });
    if (current()) boot.done();
  } catch (error) {
    if (current()) boot.fail(error);
  }
});
