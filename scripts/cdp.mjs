// 驱动本机无头 Chrome 的最小实现：只用 Node 自带的 WebSocket，不装 puppeteer。
// 环境变量 CHROME 可以指向别的可执行文件；`scale` 给像素比（跨进程的框里，模拟出来的像素比会算错视口，要从启动参数给）。启动的浏览器由 close() 关掉。
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const TOUCH = { enabled: true, maxTouchPoints: 5 };

export async function launch({ args = [], scale = null } = {}) {
  const profile = await mkdtemp(join(tmpdir(), 'cdp-'));
  const child = spawn(CHROME, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--mute-audio', ...(scale ? [`--force-device-scale-factor=${scale}`] : []), ...args, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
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

  const socket = new WebSocket(endpoint);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  let next = 0;
  const waiting = new Map();
  const listeners = new Set();
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.id !== undefined) {
      const call = waiting.get(message.id);
      waiting.delete(message.id);
      if (message.error) call?.reject(new Error(`${call.method}: ${message.error.message}`));
      else call?.resolve(message.result);
    } else for (const listener of listeners) listener(message);
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    next += 1;
    waiting.set(next, { resolve, reject, method });
    socket.send(JSON.stringify({ id: next, method, params, ...(sessionId ? { sessionId } : {}) }));
  });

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
        if (guard) {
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
        /** 点一下：手机上是手指。 */
        async click(x, y) {
          if (mobile) {
            await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
            return call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
          }
          for (const type of ['mousePressed', 'mouseReleased']) await call('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
        },
      };
    };
    async function goto(url) {
      const loaded = new Promise((resolve) => {
        const listener = (message) => {
          if (message.sessionId === sessionId && message.method === 'Page.loadEventFired') {
            listeners.delete(listener);
            resolve();
          }
        };
        listeners.add(listener);
      });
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
    async close() {
      const gone = new Promise((resolve) => child.once('exit', resolve));
      await send('Browser.close').catch(() => child.kill());
      const force = setTimeout(() => child.kill('SIGKILL'), 5_000);
      await gone;
      clearTimeout(force);
      socket.close();
      child.stderr.destroy(); // 浏览器的子进程还可能握着这条管道，不松开这边退不出来
      await rm(profile, { recursive: true, force: true }).catch(() => {});
    },
  };
}
