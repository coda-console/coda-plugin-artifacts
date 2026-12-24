// 参数页弹出去的那块「调整」（view/float.html，Coda 的 presentation: 'float'）：自己另开这份文件、另连一条事件流，参数页关了它照样在。
// 要用的都在 args 里（capabilities/live.mjs 的 float 给的）：session（弹出它的会话）、path、to（发给哪个会话）、home（那一页的编号）、ticket、at、proposal、inputs、steps（能撤的步子）。
//
// 客户端会记着开过的浮窗，App 重开时照原样再开一遍；窗口又是浮在一切上面的。所以没好之前什么都不画、一处点按也不接，下面几种情况自己收掉
// （coda.close 连客户端记着的一起去掉），不留一块坏的：
// - App 重开：票只认头一页（模块的 live/claim），弹出来的时候也过去太久了；
// - 文件没了：打开时模块说没有，或开着的时候删掉、挪走了（隔 GONE_MS 还没回来：有的程序存盘是先删再写）；
// - 模块没起来：START_MS 里没好；开着以后断了 LOST_TICKS 秒还没连回来（一秒数一下，手机退到后台不数，回来接着数）；
// - 编辑器没装上，或 args 不全。
import { connectFile, createCapabilities } from './capabilities/index.mjs';
import { loadEditor } from './editor-load.mjs';
import { floatWindow } from './float-window.mjs';
import { tune } from './formats/tune.mjs';
import { installRuntime } from './runtime.mjs';
import { call } from './service.mjs';
import { installShims } from './shims.mjs';

const FRESH_MS = 60_000; // 弹出来到这一页跑起来，最多隔这么久（同一台设备的钟）
const START_MS = 20_000;
const LOST_TICKS = 15;
const GONE_MS = 2000;
const RETRY_MS = 500;
const HAND_MS = 3000; // 关掉时，等带回去的话送到最多这么久

const coda = window.coda;
const trace = window.__codaArtifacts;
const controller = new AbortController();
const { signal } = controller;
let unmount = null;
let left = false;

/** 收掉。`why` 记给测试台和控制台看。 */
function leave(why) {
  if (left) return;
  left = true;
  trace.left = why;
  try {
    unmount?.();
  } catch (error) {
    console.warn(error);
  }
  controller.abort();
  document.getElementById('root').hidden = true;
  coda.layout({ surfaces: [] }).catch(() => {});
  coda.close();
}

/** 模块一时不应就再试，别的错照抛。总共多久由 START_MS 管。 */
async function insist(run) {
  for (;;) {
    try {
      return await run();
    } catch (error) {
      signal.throwIfAborted();
      if (!error.unknown && error.code !== 'unavailable') throw error;
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
      signal.throwIfAborted();
    }
  }
}

async function start() {
  const { session, path, to = session, home, ticket, at, proposal = null, inputs = null, steps } = coda.args ?? {};
  if (![session, path, home, ticket].every((one) => typeof one === 'string' && one)) return leave('args 不全');
  const age = Date.now() - at;
  if (!(age >= -FRESH_MS && age <= FRESH_MS)) return leave('不是刚弹出来的');
  const kind = coda.platform === 'ios' ? 'phone' : 'mac';
  installShims(trace);
  const placed = floatWindow({ coda, kind, signal });

  const entry = new URL(tune.editor.page, new URL('../', import.meta.url)).href;
  const editor = fetch(entry).then((answer) => answer.text()).then((html) => loadEditor(entry, html));
  editor.catch(() => {});

  const { id } = await insist(() => call('files/open', { session, path, format: tune.name }, { signal }));
  const page = `page-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const claimed = await insist(() => call(`files/files/${id}/live/claim`, { ticket, page }, { signal }));
  if (!claimed.ok) return leave('这张票用过了');

  let lost = 0;
  let ticker = null;
  const connected = (on) => {
    if (!on && ticker) return;
    lost = 0;
    clearInterval(ticker);
    ticker = on || left ? null : setInterval(() => (lost += 1) >= LOST_TICKS && leave('连不上插件模块'), 1000);
  };
  let missing = null;
  const there = (is) => {
    if (!is && missing) return;
    clearTimeout(missing);
    missing = is || left ? null : setTimeout(() => leave('文件没了'), GONE_MS);
  };
  signal.addEventListener('abort', () => {
    clearInterval(ticker);
    clearTimeout(missing);
  }, { once: true });
  const parts = await insist(() => connectFile({
    id, path, session, connect: tune.connect, target: () => to, signal,
    report(event) {
      if (event.type === 'gone') leave('文件没了');
      if (event.type === 'connection') connected(event.connected);
      if (event.type === 'snapshot' || event.type === 'status') there(event.problem?.code !== 'missing');
    },
  }));
  const granted = Object.fromEntries(tune.capabilities.map((name) => [name, parts[name].capability]));
  installRuntime(createCapabilities({ ...granted, id, session, signal, target: () => to }));
  await Promise.all([editor, placed.ready]);
  if (left) return;

  /** 告诉弹出它的那一页；回答那一页还开着没有。 */
  const tell = (act, carried) => call(`files/files/${id}/live/home`, { view: home, act, ...carried }, { signal }).then(({ there }) => there);
  await new Promise((shown, failed) => {
    unmount = window[tune.editor.global].mountFloat(document.getElementById('root'), {
      phone: kind === 'phone',
      proposal, inputs, steps,
      shown, failed,
      /** 停回去、去看那条批注：那一页开着才收。回答收了没有。 */
      async back(act, carried) {
        const there = await tell(act, carried);
        if (there) leave('回参数页了');
        return there;
      },
      /** 关掉。停着的取值、能撤的步子先带回去；带不回去也关。 */
      close: (carried) => void Promise.race([tell('keep', carried).catch(() => {}), new Promise((resolve) => setTimeout(resolve, HAND_MS))]).then(() => leave('人关的')),
    });
  });
}

const late = setTimeout(() => leave('太久没好'), START_MS);
start().then(() => clearTimeout(late), (error) => {
  clearTimeout(late);
  if (!left) console.warn(`浮窗没开成：${error?.message ?? error}`);
  leave(error?.message ?? String(error));
});
