// 视图的启动顺序：记下平台原本的表现并垫上（shims）→ 外壳 → 首页（entry.mjs）：这个会话上次打开过文件就直接打开它，否则（或打不开）选一个。
// 回首页、换到另一个文件不重新载入页面：卸掉现在的、在同一页照这个顺序再挂一次（entry.mjs 的 bindContexts 给的 go），和 context 变了走同一条路。
// 「上次打开」的记和清按先后在后台发（reload.mjs 的 inTurn），页面从不等它。
// 定了打开哪个，才按路径取格式说明（formats/），下面用哪个编辑器、接哪些能力、怎么称呼都从它问：
// 交给模块打开（files 服务的 /open），经请求取它的快照（事件流随后在后台连，启动不等它），记下「上次打开」（不等它）；Worker 脚本和编辑器入口这时就去取，和这些并行
// → 外壳接上发给哪个会话、送达状态 → 装 window.openartifacts（capabilities/，给哪几项由格式说明定）→ 加载这种格式的编辑器。
// 每一步（含入口的列出、新建示例、清掉上次打开）经 startup.mjs 记录、限时：某一步过了上限，外壳写明它已等多久、给「重新载入」「关掉视图」，
// 自动存一份诊断，这一步照常等，回答到了就接着装完；启动出错才停下。
// 每种格式的编辑器只载入一次，别的格式的一个字节都不取。每次打开调用它的 mount，切换前同步卸载；两种编辑器的样式表都管 html、body，只让正在用的那份生效；
// 样式表插进来时，只有它的格式正用着才开，换走、退回首页都关掉，迟到的不会盖到别的上面。
import { connectFile, createCapabilities, resendAsk } from './capabilities/index.mjs';
import { tuckedStore } from './tucked.mjs';
import { bindContexts, chooseFile } from './entry.mjs';
import { said } from './errors.mjs';
import { formatFor } from './formats/index.mjs';
import { inTurn, pageOrder } from './reload.mjs';
import { asError } from './report-words.mjs';
import { installRuntime } from './runtime.mjs';
import { call } from './service.mjs';
import { mountShell } from './shell.mjs';
import { installShims, installWorkers } from './shims.mjs';
import { startup } from './startup.mjs';
import { showStyle, styled } from './stylesheet.mjs';
import { createTrail } from './trail.mjs';
import { showUnsent } from './unsent-bar.mjs';
import { unsent, watchLeaving } from './unsent.mjs';

const platform = window.__codaArtifacts;

/** 相对 view/ 的路径 → 地址。 */
const resolve = (path) => new URL(path, new URL('../', import.meta.url)).href;

/** 按编辑器入口（`own.page`：它的 HTML，`editor`：格式说明的 editor）加载样式表和 <script type="module">，等它们都载入完。样式表放进 `own.styles`。 */
async function loadEditor(own, editor) {
  const entry = resolve(editor.page);
  const html = await own.page;
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const loaded = [];
  for (const link of parsed.querySelectorAll('link[rel="stylesheet"][href]')) {
    const style = document.createElement('link');
    style.rel = 'stylesheet';
    style.crossOrigin = '';
    style.href = new URL(link.getAttribute('href'), entry).href;
    showStyle(style, own === using); // 等入口页的时候可能已经换走了
    style.addEventListener('load', () => showStyle(style, own === using)); // 载入途中换走、换回来的，这时对齐
    loaded.push(styled(style));
    document.head.append(style);
    own.styles.push(style);
  }
  for (const script of parsed.querySelectorAll('script[type="module"][src]')) {
    const module = document.createElement('script');
    module.type = 'module';
    module.crossOrigin = '';
    module.src = new URL(script.getAttribute('src'), entry).href;
    loaded.push(new Promise((done, failed) => {
      module.onload = done;
      module.onerror = () => failed(said(`编辑器脚本载入失败：${module.src}`));
    }));
    document.head.append(module);
  }
  await Promise.all(loaded);
  return window[editor.global];
}

const editors = new Map(); // 格式名 → { page, workers, styles, loaded }，取过的留着
let using = null; // 正用着的那一个；首页上、换文件的途中没有

/** 这种格式的编辑器；第一次用到时开始取它的入口页。 */
function editorOf(format) {
  let own = editors.get(format.name);
  if (!own) {
    const page = fetch(resolve(format.editor.page)).then((response) => response.text());
    page.catch(() => {});
    editors.set(format.name, (own = { page, workers: null, styles: [], loaded: null }));
  }
  return own;
}

/** 只让 `own` 的样式表生效（null：都关掉），之后才插进来的也照这个。用 media 开关，不重新取。 */
function useStyles(own) {
  using = own;
  for (const one of editors.values()) for (const style of one.styles) showStyle(style, one === using);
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
const recall = inTurn();
const nextOrder = pageOrder();
const rememberIntent = (route, body, order = nextOrder()) => {
  return recall(() => call(`boards/${route}`, { ...body, order }));
};
watchLeaving(window.coda);

// 点链接换过来的那一串（trail.mjs）。iPhone 上用 Coda 现成的返回（左缘滑一下也行）；Mac 不声明，客户端会另画一条导航，和名字前面的 ‹ 重复。
const trail = createTrail();
const tuckedOf = tuckedStore();
const nativeBack = window.coda?.platform === 'ios' && typeof window.coda.back === 'function' && typeof window.coda.on === 'function';
let shown = null; // 现在这一页的外壳
let declared = '[]';
/** 告诉客户端上面还有几层（叫什么）。没变不重复说；`again`：客户端要退、这边没得退，再说一遍现在在哪。 */
function declareBack(again = false) {
  if (!nativeBack) return;
  const names = trail.list().map((one) => one.name);
  const said = JSON.stringify(names);
  if (!again && said === declared) return;
  declared = said;
  window.coda.back(names)?.catch?.(() => {});
}
if (nativeBack) window.coda.on('back', (event) => {
  if (!shown?.back(event?.steps)) declareBack(true);
});

bindContexts(window.coda, async ({ session, path, home, switched, fallback, via, go, generation, signal, current, setLeave }) => {
  platform.workers = []; // Worker 脚本共用，实例和报错只记本次挂载
  const trace = { ...platform, format: null, marks: { start: performance.now() } };
  window.__codaArtifacts = trace;
  let shell;
  let unmount;
  const boot = startup({
    trace,
    onSlow: (step) => current() && shell?.slow(step),
    onLate: (step) => current() && shell?.late(step),
    onStop: (stopped) => shell?.stop(stopped),
    onDone: () => shell?.done(),
  });
  signal.addEventListener('abort', () => {
    unmount?.();
    useStyles(null);
    for (const name of Object.keys(runtime)) delete runtime[name];
    document.body.replaceChildren(...template.cloneNode(true).childNodes);
  }, { once: true });

  try {
    await boot.step('shims', () => {
      if (generation === 1) installShims(platform);
    });
    if (!current()) return;
    // 换过去会卸掉正在处理这次点按的外框，所以等点按处理完再动。
    // 会话换了、回首页、刚打开页面：这一串不作数了。换文件（switched）的要等打开成了才知道。
    if (!switched) {
      trail.clear();
      declareBack();
    }
    shell = await boot.step('shell', () => mountShell({ trace, session, signal, generation, go, discard: (id, how) => unsent.discard(id, how), trail, nativeBack }));
    if (!current()) return;
    shown = shell;
    setLeave(shell.switchTo);
    const forgetOrder = nextOrder();
    const forget = () => rememberIntent('forget', { session }, forgetOrder);
    // 回首页：清「上次打开」放到后台，清不掉也照样到首页（记进诊断）。
    if (home && session) forget().catch((error) => current() && shell.note({ step: 'forget', label: '清掉「上次打开」', error: asError(error) }));
    const last = session && !path && !home ? (await boot.step('last', () => call('boards/last', { session }, { signal })).catch(() => null))?.path : null;
    if (!current()) return;
    let format, own, ready; // 现在打开的（或正在试的）这一种
    const { meta, tuckedAsked, ...parts } = await chooseFile({
      session, path, signal, last, switched, fallback, fallbackNotice: shell.showNotice, diagnose: trace.diagnose,
      step: boot.step,
      forget: () => boot.step('forget', forget),
      async open(path) {
        const order = nextOrder();
        trace.format = format = formatFor(path);
        shell.setFormat(format);
        own = editorOf(format);
        ready = format.editor.workers ? boot.step('workers', async () => {
          await (own.workers ??= installWorkers(platform, resolve(format.editor.workers)));
          trace.workerScripts = platform.workerScripts;
        }) : Promise.resolve();
        ready.catch(() => {});
        let meta, connected;
        const tuckedAsked = tuckedOf.asking(format.name); // 等回答时人可能又收放过
        try {
          meta = await boot.step('open', () => call('files/open', { session, path, format: format.name }, { signal }));
          signal.throwIfAborted();
          unsent.opened(meta.id, session); // 上次没交上的改动按会话和文件编号找
          connected = await boot.step('snapshot', () => connectFile({
            id: meta.id, session, connect: format.connect, versionText: format.versionText, target: shell.target, recipients: shell.recipients, report: shell.report, signal: AbortSignal.any([boot.signal, signal]),
          }));
          signal.throwIfAborted();
          unsent.arrived(meta.id); // 快照也取到了才算换过去：换文件时放一边的底这时定去留
        } catch (error) {
          // 退回首页：栏上不留这个文件的叫法。
          if (current()) shell.setFormat(trace.format = null);
          throw error;
        }
        // 记不下只是下次要从首页选，所以不等它。
        boot.track('remember', rememberIntent('remember', { session, id: meta.id }, order));
        return { meta, tuckedAsked, ...connected };
      },
    });
    if (!current()) return;
    const { db, comments } = parts;
    boot.chosen(); // 首页里还没回答的列出文件等不再等
    const arrival = trail.arrived(meta.path, via, switched ? path : undefined);
    declareBack();
    shell.setFile(meta.path, meta.id);
    shell.setSessions(() => call('boards/sessions', { session, id: meta.id }, { signal }));
    trace.sync = db.sync;
    Object.assign(trace, format.inspect({ path: meta.path, documents: db.initial.documents }));
    await ready;
    if (!current()) return;
    await boot.step('runtime', () => {
      const granted = Object.fromEntries(format.capabilities.map((name) => [name, parts[name].capability]));
      const opened = { path: meta.path, follow: shell.follow, arrival };
      const capabilities = createCapabilities({ ...granted, id: meta.id, session, signal, target: shell.target, recipients: shell.recipients, opened, numbers: comments.numbers });
      shell.setDeliveries({
        load: () => call(`files/files/${meta.id}/deliveries`, undefined, { signal }),
        resend: (row) => (row.thread ? comments.capability.sendToAgent(row.thread) : resendAsk({ id: meta.id, session, signal, numbers: comments.numbers, to: shell.target(), delivery: row.delivery })),
        labelOf: (thread) => comments.label(thread),
        agents: () => comments.agents(),
      });
      // file：名字、位置和出错的话，编辑器里的外框画左上那一块用。上次没交上的补没补上，也在这里说。
      Object.assign(runtime, capabilities, { file: showUnsent({ id: meta.id, file: shell.file, signal }), tucked: tuckedOf(format.name, meta.tucked, meta.tuckHint, tuckedAsked) });
      if (!window.openartifacts) installRuntime(runtime);
    });
    trace.marks.editorLoading = performance.now();
    useStyles(own);
    const editor = await boot.step('editor-load', () => (own.loaded ??= loadEditor(own, format.editor)));
    if (!current()) return;
    await boot.step('editor', () => {
      unmount = editor.mount(document.getElementById('root'), JSON.stringify([session, meta.id]));
      return editorMounted(signal);
    });
    if (current()) boot.done();
  } catch (error) {
    if (current()) boot.fail(error);
  }
});
