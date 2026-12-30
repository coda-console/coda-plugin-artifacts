// 视图的启动顺序：记下平台原本的表现并垫上（shims）→ 外壳 → 首页（entry.mjs）：这个会话上次打开过文件就直接打开它，否则（或打不开）选一个。
// 回首页、换到另一个文件不重新载入页面：卸掉现在的、在同一页照这个顺序再挂一次（entry.mjs 的 bindContexts 给的 go），和 context 变了走同一条路。
// 这一页开着哪几份、眼前是哪一份由 screen.mjs 在后台记，页面从不等它。
// 定了打开哪个，才按路径取格式说明（formats/），下面用哪个编辑器、接哪些能力、怎么称呼都从它问：
// 交给模块打开（files 服务的 /open），经请求取它的快照（事件流随后在后台连，启动不等它），记下「上次打开」（不等它）；Worker 脚本和编辑器入口这时就去取，和这些并行
// → 外壳接上发给哪个会话、送达状态 → 装 window.openartifacts（capabilities/，给哪几项由格式说明定）→ 加载这种格式的编辑器。
// 每一步（含入口的列出、新建示例、清掉上次打开）经 startup.mjs 记录、限时：某一步过了上限，外壳写明它已等多久、给「重新载入」「关掉视图」，
// 自动存一份诊断，这一步照常等，回答到了就接着装完；启动出错才停下。
// 每种格式的编辑器只载入一次（editor-load.mjs），只有别的格式用的一个字节都不取。每次打开调用它的 mount，切换前同步卸载；两种编辑器的样式表都管 html、body，只让正在用的那份生效；
// 样式表插进来时，只有它的格式正用着才开，换走、退回首页都关掉，迟到的不会盖到别的上面。
import { connectFile, createCapabilities, resendAsk } from './capabilities/index.mjs';
import { editorStore, scriptsFailed } from './editor-load.mjs';
import { tuckedStore } from './tucked.mjs';
import { bindContexts, chooseFile, titleOf } from './entry.mjs';
import { said } from './errors.mjs';
import { formatFor } from './formats/index.mjs';
import { lateNotice } from './late-notice.mjs';
import { createOpened } from './opened.mjs';
import { pageOrder } from './reload.mjs';
import { asError } from './report-words.mjs';
import { installRuntime } from './runtime.mjs';
import { createScreen } from './screen.mjs';
import { call } from './service.mjs';
import { mountShell } from './shell.mjs';
import { createShown } from './shown.mjs';
import { installShims, installWorkers } from './shims.mjs';
import { deadline, startup, unlessStopped } from './startup.mjs';
import { createStrays } from './strays.mjs';
import { createTrail } from './trail.mjs';
import { createTouched } from './touched.mjs';
import { createTurn, pageKind } from './turn-to.mjs';
import { createViewed } from './viewed.mjs';
import { showUnsent } from './unsent-bar.mjs';
import { unsent, watchLeaving } from './unsent.mjs';

const platform = window.__codaArtifacts;

/** 相对 view/ 的路径 → 地址。 */
const resolve = (path) => new URL(path, new URL('../', import.meta.url)).href;

const editors = editorStore(resolve);
/** 人点的那一处，写成链接里 `#` 之后那样。没说为 undefined。 */
const spotOf = (format, { line, place }) => place ?? (line ? format.spotOfLine?.(line) : undefined);
const POINTED_MS = 3000; // 编辑器挂上前，等「助手指着哪」取到最多这么久：平常早到了，到了才知道该停在哪
const REMEMBER_MS = 3000; // 重新载入前，等「上次打开」记下最多这么久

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
const { one, apart } = pageKind(window.coda); // 单份页，还是一页里换着看几份：只在这里判，别处不再自己认
const screen = createScreen({ cell: unsent.page, on: window.coda?.platform, order: pageOrder(), alone: one, apart });
const alone = one ? { on: window.coda?.platform, touched: window.coda?.platform === 'ios' ? createTouched() : null, by: screen.by } : null;
watchLeaving(window.coda); // 排在下一行前面：客户端说藏起来了，先存底
const visible = createShown(window.coda); // 这一页露着没有：只在这里认，别处都问它
const opened = createOpened({ screen, alone, shown: visible });
const late = lateNotice();
const turn = createTurn({ one, coda: window.coda, tell: late.say, untell: late.unsay });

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

let hung; // 上一次挂的是哪个会话
let mine = null; // 单份页：打开参数里那一份的编号。这一页也会看别的（旧格子里留着字的），那几份不记进停在哪
bindContexts(window.coda, async ({ session, path, id: wanted, line, place, home, switched, fallback, via, closes, go, at, onJump, generation, signal, current, setLeave, instead, onAsked, ...clicked }) => {
  const moved = hung !== session; // 当场记：切得快的，这一次可能还没挂好就又被换走
  hung = session;
  platform.workers = []; // Worker 脚本共用，实例和报错只记本次挂载
  const trace = { ...platform, format: null, marks: { start: performance.now() } };
  window.__codaArtifacts = trace;
  let shell;
  let unmount;
  let leave; // 换走的那一下再记一次停在哪
  const boot = startup({
    trace,
    onSlow: (step) => current() && shell?.slow(step),
    onLate: (step) => current() && shell?.late(step),
    onStop: (stopped) => shell?.stop(stopped),
    onDone: () => shell?.done(),
  });
  signal.addEventListener('abort', () => {
    leave?.();
    unmount?.();
    editors.use(null);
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
    shell = await boot.step('shell', () => mountShell({ trace, opened, screen, shown: visible, turn, session, signal, generation, go, discard: (id, how) => unsent.discard(id, how), trail, nativeBack }));
    if (!current()) return;
    shown = shell;
    late.on(shell.showNotice, signal, shell.hideNotice);
    setLeave(shell.switchTo);
    const where = { session, opening: clicked.opening, asked: clicked.asked, moved, closes };
    // 停在首页：放到后台记，记不下也照样到首页（记进诊断）。
    const atHome = () => {
      screen.front(where, null);
      screen.settled(session).catch((error) => current() && shell.note({ step: 'forget', label: '记下回了首页', error: asError(error) }));
    };
    // 这一页刚载入：问自己是哪个画面。重来的回到上次停着的那一份，人刚点的听它带的文件。页面里换文件的不用问。
    // 带着文件的问不到（到点了也算）就照它开；问完了，这一次开哪一份才定下，那时登记 onAsked（entry.mjs）。
    const back = session ? await boot.step('last', () => screen.enter(where, signal)).catch(() => ({ failed: true })) : null;
    if (!current()) return;
    const again = back?.again && !home && !switched;
    // 单份页重来永远开参数里那一份，只是停在上次那儿，不再去那一次点的那一处。
    if (again) place = line = undefined;
    if (again && !one) {
      instead();
      path = undefined;
    }
    const last = again && !one ? back.name : null;
    // 问不到自己是谁时停在首页，不是人要回的，不记。单份页只是在这儿挑下一份，参数里那一份还是它的：也不记。
    if (session && !path && !again && !back?.failed && !one) atHome();
    let rang = false; // 还在打开就又点了一次
    let bring = () => { rang = true; };
    onAsked(({ going, ...now }) => {
      screen.asked({ session, ...now });
      alone?.touched?.mark(false);
      if (one && !going) bring();
    });
    let arrival; // 这一次要到的那一处：有它就不管上次停在哪
    const asked = path;
    if (!home && !switched) mine = null;
    const [front] = one ? screen.files(session) : [];
    const base = one && home && clicked.asked ? { path: clicked.asked, id: mine ?? undefined, name: front ? opened.called(front.id, front.name) : titleOf(clicked.asked) } : null;
    let came = null; // 从列表上进了旧格子里留着字的一份：名字前面给一行回去
    let fileId = null;
    const strays = one ? createStrays({ session, except: () => [mine, fileId], signal }) : null;
    const viewed = one && !clicked.asked && window.coda?.platform === 'ios' ? createViewed({ session, on: 'ios', touched: alone.touched, shown: visible }) : null;
    const { meta, format, own, ready, remembered, tuckedAsked, spot, ...parts } = await chooseFile({
      session, path, id: wanted, signal, last, lastId: back?.id ?? undefined, switched, opened, screen, turn, base, strays, viewed, fallback, fallbackNotice: shell.showNotice, diagnose: trace.diagnose,
      step: boot.step,
      forget: async () => screen.remove(session, back.id),
      // `stop`：这一趟的中止。中止以后栏上写着哪一种、开着的是哪一份都是后一趟的了，这一趟成没成都不再动。
      async open(path, known, stop) {
        const format = formatFor(path);
        const step = (id, run) => boot.step(id, () => unlessStopped(run(), stop));
        shell.setFormat(trace.format = format);
        const own = editors.of(format);
        const ready = format.editor.workers ? step('workers', async () => {
          await own.workers(() => installWorkers(platform, resolve(format.editor.workers)));
          trace.workerScripts = platform.workerScripts;
        }) : Promise.resolve();
        ready.catch(() => {});
        let meta, connected;
        const tuckedAsked = tuckedOf.asking(format.name); // 等回答时人可能又收放过
        /** 连上了：断着时没报成的（停在哪、开着哪几份）当场再报，不等它自己下一次再试，这几秒里页面可能就被收掉。 */
        const arrived = (event) => {
          if (event.type === 'connection' && event.connected) screen.settled(session).catch(() => {});
          shell.report(event);
        };
        try {
          meta = await step('open', () => call('files/open', { session, path, format: format.name, ...(known ? { id: known } : {}) }, { signal: stop }));
          unsent.opened(meta.id, session); // 上次没交上的改动按会话和文件编号找
          const { id } = meta;
          // 看见点才换过来的：带到助手指的那一处，不回上次停的地方。单份页看不到来的那一页亮没亮点：人点着打开的、没说去哪一处，那一处又没看过，就带；重来的不带。
          const brought = opened.dotted(session, id) ? 'dot' : one && path === clicked.asked && (!again || rang) && !line && !place ? 'click' : null;
          connected = await step('snapshot', () => connectFile({
            id: meta.id, path: meta.path, session, connect: format.connect, versionText: format.versionText, target: shell.target, recipients: shell.recipients, report: arrived, signal: AbortSignal.any([boot.signal, stop]),
            opened: { others: () => opened.ids(session).filter((one) => one !== id), all: () => opened.ids(session), lit: (ids, pointed) => opened.lit(session, ids, pointed), saw: () => opened.saw(session, id), onChange: opened.onChange }, brought, alone, shown: visible,
            away: (text) => late.say(`「${opened.called(id, meta.path)}」里${text}`),
            stayed: () => (arrival === undefined && brought !== 'dot' ? screen.stayed(session, id) : undefined), keepStay: (spot) => screen.stay(session, id, spot),
          }));
          stop.throwIfAborted();
          fileId = meta.id;
          if (path === clicked.asked) mine = meta.id;
          else if (base && meta.id !== mine) came = { via: { kind: 'follow', from: base }, to: meta.path };
          unsent.arrived(meta.id); // 快照也取到了才算换过去：换文件时放一边的底这时定去留
        } catch (error) {
          if (!stop.aborted) {
            shell.setFormat(trace.format = null); // 退回首页：栏上不留这个文件的叫法
            if (path === clicked.asked) mine = null; // 自己这一份也打不开：它的字照样要提
            at(null);
          }
          throw error;
        }
        // 记不下只是下次要从首页选，所以不等它。
        if (!one || meta.id === mine) screen.front(where, { id: meta.id, name: meta.path });
        const remembered = screen.settled(session);
        boot.track('remember', remembered);
        return { ...connected, meta, format, own, ready, remembered, tuckedAsked, spot: path === asked ? spotOf(format, { line, place }) : undefined };
      },
    });
    if (!current()) return;
    const { db, comments } = parts;
    if (scriptsFailed()) {
      // 这一页有脚本没取到过，编辑器载不进来了：重新载入。先等「上次打开」记下这一份，新的一页直接开它。
      await deadline(remembered, REMEMBER_MS).catch(() => {});
      if (current()) shell.reopen();
      return;
    }
    boot.chosen(); // 首页里还没回答的列出文件等不再等
    arrival = trail.arrived(meta.path, came?.via ?? via, came?.to ?? (switched ? path : undefined)) ?? spot;
    declareBack();
    shell.setFile(meta.path, meta.id);
    if (parts.kept) shell.setKept(parts.kept.capability);
    at(meta.path, meta.path.startsWith('/') ? meta.path : `${meta.checkout}/${meta.path}`);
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
        watch: comments.watchDeliveries,
        refresh: comments.refreshDeliveries,
        resend: comments.resend,
        resendAsk: (delivery) => resendAsk({ id: meta.id, session, signal, numbers: comments.numbers, to: shell.target(), delivery }),
      });
      // file：名字、位置和出错的话，编辑器里的外框画左上那一块用。上次没交上的补没补上，也在这里说。
      Object.assign(runtime, capabilities, { file: showUnsent({ id: meta.id, file: shell.file, signal, strays: strays && { ...strays, open: shell.visit, all: shell.browse } }), tucked: tuckedOf(format.name, meta.tucked, meta.tuckHint, tuckedAsked) });
      if (!window.openartifacts) installRuntime(runtime);
      // 开着时又点到某一处：和页内链接 `#L12` 走同一条路。
      onJump((to) => {
        const spot = spotOf(format, to);
        if (spot) capabilities.links.arrive(spot);
      });
    });
    trace.marks.editorLoading = performance.now();
    editors.use(own);
    const editor = await boot.step('editor-load', own.load);
    if (one) await deadline(parts.focus.pulled(), POINTED_MS).catch(() => {});
    if (!current()) return;
    bring = parts.focus.bring;
    if (rang) bring();
    await boot.step('editor', () => {
      leave = parts.focus.leave;
      unmount = editor.mount(document.getElementById('root'), JSON.stringify([session, meta.id]));
      return editorMounted(signal);
    });
    if (current()) boot.done();
  } catch (error) {
    if (current()) boot.fail(error);
  }
});
