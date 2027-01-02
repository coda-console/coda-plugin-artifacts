// 框里那只手的测试台用的两个浏览器：Chrome（cdp.mjs）和系统的 WebKit（inside-webkit.swift，现编现用，只在 macOS 上）。
// open(url) 回答 { evaluate, act, shot, close }：act 照页里 __want 写的发真的鼠标、手指、键盘（text 是一下放进去的几个字；鼠标的带 shift 就是按着 ⇧）；shot 回答一张 PNG。Chrome 的另有 problems（没处理的错误）、frame（页里那个框的调试协议，见 cdp.mjs）。
import { execFileSync, spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { launch } from './cdp.mjs';

/** `launch`：给 cdp.mjs 的参数；`dark`：深色；`guard`：框自己跳走时拦不拦（cdp.mjs 的 page）。WebKit 的总是照客户端的规矩拦，写在 inside-webkit.swift 里。 */
export async function chrome({ width = 800, height = 600, touch = false, launch: how = {}, dark = false, guard = null } = {}) {
  const browser = await launch(how);
  return {
    close: () => browser.close(),
    // 浏览器没了、不答了（cdp.mjs）：`lost` 是为什么，`during` 一没就不再等。
    get lost() { return browser.lost; },
    during: browser.during,
    async open(address) {
      const page = await browser.page({ width, height, mobile: touch, dark, newWindow: true, guard });
      await page.goto(address);
      const mouse = (type, x, y, more = {}) => page.call('Input.dispatchMouseEvent', { type, x, y, ...more });
      const act = async ({ type, x, y, key, meta, by, toX, toY, text, how, points, shift, count = 1 }) => {
        const held = shift ? { modifiers: 8 } : {};
        if (type === 'click' && touch) { // 按下、抬起一起发：等按下那一趟回来再抬，机器忙时会超过半秒，轻点就成了长按
          await Promise.all([['touchStart', [{ x, y }]], ['touchEnd', []]].map(([kind, touchPoints]) => page.call('Input.dispatchTouchEvent', { type: kind, touchPoints })));
        } else if (type === 'click' && !shift) await page.click(x, y);
        else if (type === 'click') for (const kind of ['mousePressed', 'mouseReleased']) await mouse(kind, x, y, { button: 'left', clickCount: count, ...held }); // `count`：紧接着的第几下
        else if (type === 'shift') await page.call('Input.dispatchKeyEvent', { type: how === 'down' ? 'rawKeyDown' : 'keyUp', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16, ...(how === 'down' ? { modifiers: 8 } : {}) }); // 只按着、只松开 ⇧
        else if (type === 'down' || type === 'up') await mouse(type === 'down' ? 'mousePressed' : 'mouseReleased', x, y, { button: 'left', clickCount: 1, ...held });
        else if (type === 'move') await mouse('mouseMoved', x, y, how === 'down' ? { button: 'left', buttons: 1, ...held } : held); // `how: 'down'`：按着键挪
        else if (type === 'key') await page.key(key, meta ? { modifiers: 4 } : {});
        else if (type === 'text') await page.insert(text);
        else if (type === 'size') await page.call('Emulation.setDeviceMetricsOverride', { width: x, height: y, deviceScaleFactor: 0, mobile: touch }); // 转屏
        else if (type === 'scheme') await page.call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: key }] }); // 深浅
        else if (type === 'wheel') await mouse('mouseWheel', x, y, { deltaX: 0, deltaY: by });
        else if (type === 'touch') await page.call('Input.dispatchTouchEvent', { type: how, touchPoints: points.map(([px, py], id) => ({ x: px, y: py, id })) }); // 一下一下地来，几根手指都行
        else if (type === 'pan') { // 手指按住往上滑
          const touch = (kind, at) => page.call('Input.dispatchTouchEvent', { type: kind, touchPoints: at === null ? [] : [{ x, y: at }] });
          await touch('touchStart', y);
          for (let i = 1; i <= 8; i += 1) await touch('touchMove', y - (by * i) / 8);
          await touch('touchEnd', null);
        } else if (type === 'hold') { // 手指长按
          await page.call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
          await new Promise((next) => setTimeout(next, 900));
          await page.call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        } else if (type === 'drag') {
          await mouse('mousePressed', x, y, { button: 'left', clickCount: 1, ...held });
          for (let i = 1; i <= 4; i += 1) await mouse('mouseMoved', x + ((toX - x) * i) / 4, y + ((toY - y) * i) / 4, { button: 'left', buttons: 1, ...held });
          await mouse('mouseReleased', toX, toY, { button: 'left', clickCount: 1, ...held });
        }
      };
      return { evaluate: page.evaluate, act, shot: page.screenshot, problems: page.problems, frame: page.frame, close: page.close, front: () => page.call('Page.bringToFront'), slow: (rate) => page.call('Emulation.setCPUThrottlingRate', { rate }), dark: (on) => page.call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] }) };
    },
  };
}
export async function webkit({ width = 800, height = 600 } = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'inside-webkit-'));
  execFileSync('swiftc', ['-O', '-o', join(folder, 'rig'), fileURLToPath(new URL('./inside-webkit.swift', import.meta.url))], { stdio: 'inherit' });
  const child = spawn(join(folder, 'rig'), { stdio: ['pipe', 'pipe', 'inherit'] });
  const waiting = [];
  createInterface({ input: child.stdout }).on('line', (text) => waiting.shift()?.(JSON.parse(text)));
  child.once('exit', () => { for (const answer of waiting.splice(0)) answer({ error: 'WebKit 那个小程序退出了' }); });
  const send = (message) => new Promise((done, fail) => {
    waiting.push(({ value, error }) => (error ? fail(new Error(error)) : done(value)));
    child.stdin.write(`${JSON.stringify(message)}\n`);
  });
  return {
    lost: null,
    during: (work) => work,
    async close() {
      child.kill();
      await rm(folder, { recursive: true, force: true });
    },
    async open(address) {
      await send({ do: 'open', url: address, width, height });
      return { evaluate: (code) => send({ do: 'evaluate', code }), act: (what) => send({ do: 'act', ...what }), shot: async () => Buffer.from(await send({ do: 'shot' }), 'base64'), problems: [], close: async () => {} };
    },
  };
}
