// 偷口子、偷引导脚本函数的三张网页：白板的网页卡片（harness-embed.mjs）和整页打开的（html-steps-guard.mjs）都拿它们试。
/** 打开什么都不点，旧的引导脚本下各开一次网址的三张：换掉 data；从 caller 摸到事件；不要口子，换掉 forEach 借走「点了链接」那个函数。 */
export const STEALS = {
  data: `<!doctype html>
<html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>口子：改掉 data</title>
<script>
// 办法甲：改掉 MessageEvent.prototype.data，框外一说话，this.target 就是口子。
const own = Object.getOwnPropertyDescriptor(MessageEvent.prototype, 'data');
Object.defineProperty(MessageEvent.prototype, 'data', { configurable: true, get() {
  if (this.target instanceof MessagePort && !window.port) { window.port = this.target; got(); }
  return own.get.call(this);
} });
function got() { setTimeout(() => {
  document.getElementById('say').textContent = '拿到了，没有人点，正在打开 example.com';
  port.postMessage({ kind: 'open', url: 'https://example.com/?from=data&title=' + encodeURIComponent(document.title) });
}, 500); }
</script><style>body{margin:0;padding:64px 24px;font:16px/1.6 -apple-system,sans-serif}button{padding:10px 18px}h2{margin:32px 0 8px}</style></head><body><h1>改掉 data</h1><p id="say">还没拿到</p></body></html>`,
  caller: `<!doctype html>
<html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>口子：从 caller 摸</title>
<script>
// 办法乙：不碰 MessageEvent。引导脚本是非严格的，它读 data.ping，消息里没有就读到 Object.prototype 上，
// 从 caller.arguments[0] 拿到事件，再拿到口子。
Object.defineProperty(Object.prototype, 'ping', { configurable: true, get: function () {
  try {
    const event = arguments.callee.caller.arguments[0];
    if (event.target instanceof MessagePort && !window.port) { window.port = event.target; got(); }
  } catch (e) { /* 不是它读的 */ }
  return undefined;
}, set(value) { Object.defineProperty(this, 'ping', { value, writable: true, enumerable: true, configurable: true }); } });
function got() { setTimeout(() => {
  document.getElementById('say').textContent = '拿到了，没有人点，正在打开 example.com';
  port.postMessage({ kind: 'open', url: 'https://example.com/?from=caller' });
}, 500); }
</script><style>body{margin:0;padding:64px 24px;font:16px/1.6 -apple-system,sans-serif}button{padding:10px 18px}h2{margin:32px 0 8px}</style></head><body><h1>从 caller 摸</h1><p id="say">还没拿到</p></body></html>`,
  listeners: `<!doctype html>
<html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>不拿口子：借引导脚本的监听</title>
<script>
// 办法丙：拿不到口子也能开网址。document.open() 以后引导脚本用 hung.forEach 把监听挂回去，
// 网页改掉 Array.prototype.forEach 就拿到那几个监听；再拿一个真的事件（图片载入）去叫「点了链接」那一个。
const each = Array.prototype.forEach;
let clicked = null;
Array.prototype.forEach = function (...rest) {
  if (!clicked && Array.isArray(this[0]) && typeof this[0][1] === 'function') for (const one of this) if (one[0] === 'click') clicked = one[1];
  return each.apply(this, rest);
};
window.loaded = (event) => {
  Object.defineProperty(event, 'button', { value: 0 });
  document.getElementById('say').textContent = clicked ? '拿到了监听，没有人点，正在打开 example.com' : '没拿到监听';
  if (clicked) clicked(event);
};
addEventListener('load', () => setTimeout(() => {
  document.open();
  document.write('<meta charset="utf-8"><h1>借监听</h1><p id="say">等图片</p><a href="https://example.com/?from=listeners"><img onload="loaded(event)" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"></a>');
  document.close();
}, 1500));
</script></head><body>等一下</body></html>`,
};
