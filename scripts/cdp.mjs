// 驱动本机无头 Chrome 的最小实现：只用 Node 自带的 WebSocket，不装 puppeteer。
// 环境变量 CHROME 可以指向别的可执行文件；`scale` 给像素比（跨进程的框里，模拟出来的像素比会算错视口，要从启动参数给）。启动的浏览器由 close() 关掉。
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const TOUCH = { enabled: true, maxTouchPoints: 5 };

// 一个请求最多等多久，超了算浏览器不答了。软件渲染、机器忙（负载 8～21）时把白板两种尺寸和文档各量过一遍：绝大多数不到 0.3 秒，最慢的一个 12.4 秒；
// 流程里最近 60 份记录，最慢的一整步是 76 秒，请求不会比它所在的那一步还长。HARNESS_SILENT_MS 可以改短，试它自己时用。
const SILENT_MS = Number(process.env.HARNESS_SILENT_MS) || 90_000;
const TICK_MS = 500;

/**
 * 接上 `child`（本机起的浏览器主进程）的调试口，几个测试台共用。
 * 每个请求都有时限。超了、或者浏览器自己没了：按进程号收掉它，`lost` 记下是哪个请求、等了多久，在等的和之后的请求都以它出错，不会有谁再等。
 */
export async function connect(endpoint, child) {
  const socket = new WebSocket(endpoint);
  let next = 0;
  const waiting = new Map(); // 编号 → { resolve, reject, method, sessionId, since }
  const listeners = new Set();
  let lost = null;
  let leaving = false;
  const { promise: losing, reject: tellLost } = Promise.withResolvers();
  losing.catch(() => {});
  // 只算这边醒着的时间：机器睡了、换页卡住的那一段两边都没在跑，不能算在浏览器头上。
  let clock = 0;
  let looked = performance.now();
  let answered = 0; // 最近一次有回答
  const lose = (why) => {
    if (lost || leaving) return;
    lost = new Error(`${why}；已按进程号 ${child.pid} 收掉`);
    clearInterval(ticking);
    child.kill('SIGKILL'); // 停住的进程收不到别的信号
    // 没人在等的请求也会跟着出错：不让它们抢在汇总前面把测试台弄退。
    process.on('unhandledRejection', (reason) => { if (reason !== lost) throw reason; });
    for (const one of waiting.values()) one.reject(lost);
    waiting.clear();
    tellLost(lost);
  };
  const ticking = setInterval(() => {
    const now = performance.now();
    clock += Math.min(now - looked, TICK_MS * 2);
    looked = now;
    const [oldest] = waiting.values();
    if (!oldest || clock - oldest.since < SILENT_MS) return;
    const seconds = (since) => Math.round((clock - since) / 1000);
    // 别的请求这中间还有回答，就是这一页卡住了，不是整个浏览器。
    lose(`浏览器不答了：${oldest.method} 等了 ${seconds(oldest.since)} 秒没有回答（${answered > oldest.since ? `别的请求 ${seconds(answered)} 秒前还有回答` : '这期间别的也都没有回答'}）`);
  }, TICK_MS);
  ticking.unref();
  /** 等浏览器的一件事，都有时限。`begin(编号)` 去要它，有了结果由 settle 按编号交回。 */
  const ask = (method, sessionId, begin) => new Promise((resolve, reject) => {
    if (lost) return reject(lost);
    const id = (next += 1);
    waiting.set(id, { resolve, reject, method, sessionId, since: clock });
    begin(id);
  });
  const settle = (id, how, value) => {
    const one = waiting.get(id);
    waiting.delete(id);
    one?.[how](value);
  };
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.id !== undefined) {
      answered = clock;
      if (message.error) settle(message.id, 'reject', new Error(`${waiting.get(message.id)?.method}: ${message.error.message}`));
      else settle(message.id, 'resolve', message.result);
      return;
    }
    // 一个框撤掉时，正在问它的那句浏览器不会再答：当场算出错，不让步骤一直等。
    if (message.method === 'Target.detachedFromTarget') {
      for (const [id, { sessionId }] of waiting) if (sessionId === message.params.sessionId) settle(id, 'reject', new Error('那个框已经撤掉了'));
    }
    for (const listener of listeners) listener(message);
  });
  socket.addEventListener('close', () => lose('浏览器自己断了'));
  await ask('接上调试口', undefined, (id) => {
    socket.addEventListener('open', () => settle(id, 'resolve'), { once: true });
    socket.addEventListener('error', () => settle(id, 'reject', new Error('调试口接不上')), { once: true });
  });
  /** 要关浏览器了：之后断开是应该的。 */
  const leave = () => {
    leaving = true;
    clearInterval(ticking);
  };
  return {
    leave,
    send: (method, params = {}, sessionId) => ask(method, sessionId, (id) => socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))),
    listeners,
    /** 等 `match(消息)` 为真的那条消息，和请求一样有时限；`what`：说不答了时怎么称呼它。 */
    event: (what, match, sessionId) => ask(what, sessionId, (id) => {
      const listener = (message) => {
        if (!match(message)) return;
        listeners.delete(listener);
        settle(id, 'resolve', message);
      };
      listeners.add(listener);
    }),
    /** 浏览器不答了（或者自己没了）时是那个错，平常是 null。 */
    get lost() { return lost; },
    /** 等 `work`，浏览器不答了就不等：步骤里把出错当成“还没好”接着问的，也停得下来。 */
    during: (work) => Promise.race([work, losing]),
    close() {
      leave();
      socket.close();
    },
  };
}

export async function launch({ args = [], scale = null } = {}) {
  const profile = await mkdtemp(join(tmpdir(), 'cdp-'));
  const child = spawn(CHROME, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--mute-audio', ...(scale ? [`--force-device-scale-factor=${scale}`] : []), ...args, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  // 一启动就记着：外面按整个进程组停的时候，浏览器会先退，那时再去等就永远等不到。
  const gone = new Promise((resolve) => child.once('exit', resolve));
  const endpoint = await new Promise((resolve, reject) => {
    let log = '';
    const timer = setTimeout(() => reject(new Error(`Chrome 没启动起来：${log.slice(-500)}`)), 60_000);
    child.stderr.on('data', (chunk) => {
      log += chunk;
      const found = /DevTools listening on (ws:\/\/\S+)/.exec(log);
      if (found) {
        clearTimeout(timer);
        resolve(found[1]);
      }
    });
    child.on('exit', (code) => reject(new Error(`Chrome 退出了（${code}）`)));
  });

  const link = await connect(endpoint, child);
  const { send, listeners } = link;

  /**
   * 开一页。`guard(要去的地址, 现在的地址)`：跨进程的框要换地址时问它，回答假就拦下、网页留在原处，再替它响一次 load（WebKit 拦下时会响）。
   * `width`、`height`、`dark`、`mobile` 决定视口和配色；`newWindow`：自己一个窗口，别的页照样在画（同一个窗口里，后面的页签不画）。 */
  async function page({ width = 900, height = 700, dark = false, mobile = false, newWindow = false, scale: ratio = scale ? 0 : 1, guard = null } = {}) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', newWindow });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const problems = [];
    const requests = [];
    const frames = [];
    const places = new Map(); // 跨进程的框（会话）→ 它是哪个框
    listeners.add((message) => {
      if (message.sessionId !== sessionId && !frames.includes(message.sessionId)) return;
      const { method, params } = message;
      if (method === 'Runtime.exceptionThrown') problems.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
      if (method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(params.type)) problems.push(params.args.map((arg) => arg.value ?? arg.description).join(' '));
      if (method === 'Log.entryAdded' && ['error', 'warning'].includes(params.entry.level)) problems.push(params.entry.text);
      if (method === 'Network.requestWillBeSent') requests.push(params.request.url);
      if (method === 'Target.attachedToTarget') {
        frames.push(params.sessionId);
        for (const domain of ['Runtime', 'Log', 'Network']) send(`${domain}.enable`, {}, params.sessionId).catch(() => {});
        if (mobile) send('Emulation.setTouchEmulationEnabled', TOUCH, params.sessionId).catch(() => {});
        const { type } = params.targetInfo;
        if (guard && type !== 'iframe') send('Runtime.runIfWaitingForDebugger', {}, params.sessionId).catch(() => {}); // Worker 不会跳走，也不认 Fetch
        else if (guard) {
          places.set(params.sessionId, { frame: params.targetInfo.targetId });
          send('Fetch.enable', { patterns: [{ urlPattern: '*', resourceType: 'Document' }] }, params.sessionId)
            .then(() => send('Runtime.runIfWaitingForDebugger', {}, params.sessionId)).catch(() => {});
        }
      }
      if (method === 'Fetch.requestPaused') void decide(message.sessionId, params).catch(() => {});
    });
    async function decide(session, { requestId, request: { url } }) {
      const place = places.get(session);
      const at = place && (await send('Runtime.evaluate', { expression: 'location.href' }, session)).result.value;
      if (!place || !/^http/.test(at) || guard(url, at)) return send('Fetch.continueRequest', { requestId }, session);
      await send('Fetch.failRequest', { requestId, errorReason: 'Aborted' }, session);
      const { backendNodeId } = await call('DOM.getFrameOwner', { frameId: place.frame });
      const { object } = await call('DOM.resolveNode', { backendNodeId });
      await call('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: "function () { this.dispatchEvent(new Event('load')); }" });
    }
    const call = (method, params) => send(method, params, sessionId);
    for (const domain of ['Page', 'Runtime', 'Log', 'Network']) await call(`${domain}.enable`);
    await call('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: Boolean(guard), flatten: true });
    await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: ratio, mobile });
    if (mobile) await call('Emulation.setTouchEmulationEnabled', TOUCH);
    await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    await call('Emulation.setFocusEmulationEnabled', { enabled: true });

    const inputs = (session) => {
      const call = (method, params) => send(method, params, session);
      const evaluate = async (expression) => {
        const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, session);
        if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        return result.value;
      };
      const KEYS = {
        Enter: { code: 'Enter', keyCode: 13, text: '\r' },
        Backspace: { code: 'Backspace', keyCode: 8 },
        ArrowLeft: { code: 'ArrowLeft', keyCode: 37 },
        ArrowRight: { code: 'ArrowRight', keyCode: 39 },
        End: { code: 'End', keyCode: 35 },
        Home: { code: 'Home', keyCode: 36 },
        Tab: { code: 'Tab', keyCode: 9 },
        PageDown: { code: 'PageDown', keyCode: 34 },
        '\\': { code: 'Backslash', keyCode: 220 },
      };
      // 修饰键位：Alt 1、Ctrl 2、Meta 4、Shift 8。
      async function key(name, { modifiers = 0 } = {}) {
        const known = KEYS[name] ?? { code: `Key${name.toUpperCase()}`, keyCode: name.toUpperCase().charCodeAt(0) };
        const base = { key: name, code: known.code, windowsVirtualKeyCode: known.keyCode, nativeVirtualKeyCode: known.keyCode, modifiers };
        await call('Input.dispatchKeyEvent', { type: known.text ? 'keyDown' : 'rawKeyDown', ...base, ...(known.text ? { text: known.text, unmodifiedText: known.text } : {}) });
        await call('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
      }
      async function type(text) {
        for (const char of text) {
          if (char === '\n') await key('Enter');
          else {
            await call('Input.dispatchKeyEvent', { type: 'keyDown', key: char, text: char, unmodifiedText: char });
            await call('Input.dispatchKeyEvent', { type: 'keyUp', key: char });
          }
        }
      }
      return {
        evaluate,
        key,
        type,
        call,
        /** 输入法组字中：`text` 是现在的预编辑串，光标在它末尾。 */
        compose: (text) => call('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length }),
        /** 上屏（也用来结束组字）。 */
        insert: (text) => call('Input.insertText', { text }),
        /** 点一下：手机上是手指。按下、抬起连着发，不等按下的回执：机器忙时这一来一回能过半秒，产品就当成按住不放了。 */
        async click(x, y) {
          if (mobile) {
            return (await Promise.all([['touchStart', [{ x, y }]], ['touchEnd', []]].map(([type, touchPoints]) => call('Input.dispatchTouchEvent', { type, touchPoints })))).at(-1);
          }
          for (const type of ['mousePressed', 'mouseReleased']) await call('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
        },
      };
    };
    async function goto(url) {
      const loaded = link.event(`等 ${url} 载入`, (message) => message.sessionId === sessionId && message.method === 'Page.loadEventFired', sessionId);
      loaded.catch(() => {});
      await call('Page.navigate', { url });
      await loaded;
    }
    return {
      ...inputs(sessionId),
      frames,
      problems,
      requests,
      goto,
      /** 页里最近接上的那个跨进程的框（沙盒 iframe）：求值、按键、组字、点击都直接发给它，坐标是框里的。 */
      frame: () => (frames.length > 0 ? inputs(frames.at(-1)) : null),
      async screenshot() {
        const { data } = await call('Page.captureScreenshot', { format: 'png' });
        return Buffer.from(data, 'base64');
      },
      close: () => send('Target.closeTarget', { targetId }),
    };
  }

  return {
    page,
    version: () => send('Browser.getVersion'),
    get lost() { return link.lost; },
    during: link.during,
    async close() {
      link.leave();
      const force = setTimeout(() => child.kill('SIGKILL'), 5_000);
      await Promise.race([gone, send('Browser.close').catch(() => child.kill())]);
      await gone;
      clearTimeout(force);
      link.close();
      child.stderr.destroy(); // 浏览器的子进程还可能握着这条管道，不松开这边退不出来
      await rm(profile, { recursive: true, force: true }).catch(() => {});
    },
  };
}
