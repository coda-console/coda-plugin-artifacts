// 测试台共用的部分：照 Coda 客户端复刻的视图外框（策略、宿主页、桥、真机的限制）和事件流压末尾的规则。
// 白板的（harness.mjs）和文档的（harness-markdown.mjs）都从这里取，保证两边跑的是同一个外框。复刻的依据见 harness.mjs 开头。

import { spawn } from 'node:child_process';

export const ENTRY = 'view/index.html';
export const FLOAT_ENTRY = 'view/float.html';

// Coda 客户端的视图策略，原文（PluginViewDocument.policy）。有隔离框的客户端 frame-src 是 coda-html:，见 entryHtml。
export const VIEW_POLICY = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' coda-view: blob:; style-src 'unsafe-inline' coda-view:; img-src coda-view: data: blob:; media-src coda-view: data: blob:; font-src coda-view: data:; connect-src coda-view: data: blob:; worker-src coda-view: blob:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

export const TYPES = {
  '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png',
};

// 模块的 ping（心跳、冲刷块）一行。
const PING = `${JSON.stringify({ type: 'ping' })}\n`;

/** 宿主页：一个沙箱 iframe，替它转桥的调用和模块的消息。 */
export const hostPage = (origin) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-src ${origin}; connect-src ${origin}"><style>html,body{margin:0;height:100%;overflow:hidden;background:transparent}iframe{display:block;border:0;width:100%;height:100%}</style></head><body><iframe id="view" title="插件视图" sandbox="allow-scripts" allow="autoplay; fullscreen"></iframe><script>
const frame = document.getElementById('view');
const report = (body) => fetch('/log', { method: 'POST', body: JSON.stringify(body) });
window.addEventListener('message', async (event) => {
  if (event.source !== frame.contentWindow) return;
  const data = event.data;
  // OA 外壳协议的消息（编辑器以为自己在 OA 外壳里时才会发）：记下来，应为零条。
  if (data && typeof data === 'object' && ('openArtifacts' in data || 'openArtifact' in data)) return report({ kind: 'oa-shell', data });
  if (!data || data.codaView !== 'call' || !Number.isSafeInteger(data.id)) return;
  let reply;
  try {
    if (JSON.stringify(data.params ?? null).length > 128 * 1024) throw new Error('调用的内容过大');
    const answer = await (await fetch('/bridge', { method: 'POST', body: JSON.stringify({ method: data.method, params: data.params ?? null }) })).json();
    if (answer.context) frame.contentWindow.postMessage({ codaView: 'event', name: 'context', value: answer.context }, '*');
    reply = 'error' in answer ? { codaView: 'reply', id: data.id, error: answer.error } : { codaView: 'reply', id: data.id, value: answer.value };
  } catch (error) {
    reply = { codaView: 'reply', id: data.id, error: String(error && error.message || error) };
  }
  frame.contentWindow.postMessage(reply, '*');
});
const events = new EventSource('/events');
events.addEventListener('message', (event) => frame.contentWindow.postMessage({ codaView: 'event', name: 'message', value: { message: JSON.parse(event.data), machine: 'harness' } }, '*'));
events.addEventListener('open', () => { if (!frame.getAttribute('src')) frame.src = ${JSON.stringify(`${origin}/view/${ENTRY}`)}; });
</script></body></html>`;

// 页面里的 fetch：coda-view://service/ 改到台子本地的 `to`。几个台子的桥都用这一份（整个函数抄进页面里，只能用页面有的东西）。
// 真客户端里视图的地址是自定义的，WebKit 在自定义地址上不交 Blob 请求体：对方收到空的，也不报错。台子走 http，什么都交得到，
// 所以在这里照真的严：发给插件服务的请求体是 Blob、FormData 的，当场抛错。
function bridgeFetch(to) {
  const real = window.fetch.bind(window), service = 'coda-view://service/';
  const local = (url) => (String(url).startsWith(service) ? to + String(url).slice(service.length) : url);
  window.fetch = (input, init) => {
    const body = init?.body;
    if (local(input) !== input && (body instanceof Blob || body instanceof FormData)) {
      const said = `测试台：请求体是 ${body instanceof Blob ? 'Blob' : 'FormData'}，真客户端里会丢（${String(input)}）`;
      console.error(said);
      throw new TypeError(said);
    }
    return real(local(input), init);
  };
  return local;
}
export const fetchBridge = (to) => `(${bridgeFetch})(${JSON.stringify(to)})`;

// 注入入口 <head> 最前的桥（真实客户端的 PluginViewDocument.runtime 的子集：call、reply、模块消息、window.coda）。
// `float`：Coda 的浮窗，桥上多几样（place、screens；layout 哪种都有）。`open` 给字符串是地址，给对象是开一个视图，原样交出去。
// `state`：上一页最后存的那一格（真实客户端留在 App 的内存里，换一页还取得回来）；`embed`：window.coda.embed 那一项的写法，没有为空。
const bridge = ({ origin, session, platform, args, view = 'board', float = false, state, embed = '' }) => `(()=>{const host=parent,pending=new Map(),listeners=new Map();let next=0,state=${JSON.stringify(state ?? undefined)};
const call=(method,params)=>new Promise((resolve,reject)=>{const id=++next;pending.set(id,{resolve,reject});host.postMessage({codaView:'call',id,method,params:params??null},'*');});
window.addEventListener('message',event=>{const data=event.data;if(event.source!==host||!data||typeof data.codaView!=='string')return;event.stopImmediatePropagation();
if(data.codaView==='reply'){const p=pending.get(data.id);if(!p)return;pending.delete(data.id);'error' in data?p.reject(new Error(data.error)):p.resolve(data.value);return;}
if(data.codaView==='event'){if(data.name==='message'){window.dispatchEvent(new MessageEvent('message',{data:data.value.message}));return;}for(const f of listeners.get(data.name)??[])f(data.value);}},true);
document.addEventListener('DOMContentLoaded',()=>call('ready').catch(()=>{}),{once:true});
const local=${fetchBridge(origin + '/service/')};
const source=Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'src');
Object.defineProperty(HTMLImageElement.prototype,'src',{...source,set(url){source.set.call(this,local(url));}});
window.coda=Object.freeze({machine:{id:'harness',name:'测试台'},plugin:'coda-artifacts',view:${JSON.stringify(view)},float:${float},args:${JSON.stringify(args)},session:${JSON.stringify(session)},project:null,platform:${JSON.stringify(platform)},context:Object.freeze({session:${JSON.stringify(session)},args:${JSON.stringify(args)},project:null,composer:true,opening:1}),
postMessage:message=>call('post',{message:message??null,machine:null}),toolbar:items=>call('toolbar',{items}),header:value=>call('header',{value:value??null}),close:()=>call('close'),${embed}open:target=>call('open',target&&typeof target==='object'?{target}:{url:String(target)}),back:path=>call('back',{path:path??[]}),layout:value=>call('layout',value),place:rect=>call('place',{rect:rect??null}),screens:()=>call('screens'),copy:text=>window.__harnessBridgeCopyFails?Promise.reject(new Error('测试台让桥的 copy 失败')):call('copy',{text:String(text)}),
getState:()=>state,setState:value=>{state=value;return call('state',{value:value??null});},on:(name,f)=>{listeners.set(name,[...(listeners.get(name)??[]),f]);}});})();`;

// --webkit-limits：在入口 <head> 最前（桥之后、编辑器和宿主代码之前）装上真机的限制。
// Worker：只放行 blob: 地址；别的地址照常构造出 Worker，但它随即以 error 事件失败（换成一个立刻抛错的 blob 脚本），与真机一致。
// 真机上是加载失败，不会冒到页面成为未捕获的错误；脚本里抛的错默认会冒上来，所以在 Worker 上把它的 error 事件标为已处理（preventDefault）。
// 安全上下文：假域名本来就不是安全上下文；这里再确认一遍，万一 crypto.randomUUID、crypto.subtle 还在就删掉。
const WEBKIT_LIMITS = `(()=>{const Native=window.Worker,refused=URL.createObjectURL(new Blob(['throw new Error("harness --webkit-limits: Worker 只放行 blob: 地址")'],{type:'text/javascript'}));
function Worker(url,options){if(String(url).startsWith('blob:'))return new Native(url,options);const worker=new Native(refused);worker.addEventListener('error',(event)=>event.preventDefault());return worker;}
Worker.prototype=Native.prototype;window.Worker=Worker;
const proto=Object.getPrototypeOf(crypto);for(const key of ['randomUUID','subtle'])if(key in crypto)delete proto[key];
if(window.isSecureContext)Object.defineProperty(window,'isSecureContext',{value:false});})();`;

/**
 * 页面请宿主开另一份文件时，这几个台子照没有「一份文件一个标签」的旧客户端办：还是这一页，给它换打开参数、编号加一。回答要给它的 context，请的不是文件为 null。
 * 真的多出一个标签的在 tabs-rig.mjs。
 */
let openings = 1;
export const inPlace = (session, target) => (target?.args?.file ? { session, args: target.args, opening: (openings += 1) } : null);

/**
 * 入口 HTML：在 <head> 最前注入策略、桥（和 `limits` 为真时真机的限制）。`args` 是视图的打开参数（{ path } 等）。
 * `embeds`：隔离框的来源（harness-embeds.mjs），给了就有 window.coda.embed、策略放行它；不给就没有，像 `frames` 说的那样：
 * 'update' 是老客户端（连名字都没有），'no' 是访客打开的视图、好友分享的界面（名字在，值是 undefined）。
 */
export function entryHtml(html, { origin, session, platform, args = null, limits = false, state = null, embeds = null, frames = 'update', view, float }) {
  const policy = VIEW_POLICY.replace("frame-src 'none'", embeds ? `frame-src ${embeds}` : "frame-src 'none'").replaceAll('coda-view:', origin);
  const embed = embeds ? "embed:url=>call('embed',{url:String(url??'')})," : frames === 'no' ? 'embed:undefined,' : '';
  return html.toString('utf8').replace('<head>', () => `<head><meta http-equiv="Content-Security-Policy" content="${policy}"><script>${bridge({ origin, session, platform, args, state, embed, view, float }).replaceAll('</', '<\\/')}</script>${limits ? `<script>${WEBKIT_LIMITS}</script>` : ''}`);
}

/**
 * 在一页里（真机上是网页预览）摆一个 Coda 的浮窗：一个盖在上面的沙箱 iframe，替它回桥。照客户端的规矩（PluginViewFloats、PluginViewFloatPlacement）：
 * 一开始 160×200；只有报过的那几块（surfaces）接点按，别处落到底下这一页上，没报过时整个窗口都接；`layout`、`place`、`close` 记在 window.__float 里。
 * `follows` 为真是新客户端：page 请它跟手，它答应并自己跟（测试台把指针的位置经 __float.pointer 告诉它）；为假是老客户端，不认 drag。
 * 截图时 `__float.bare(true)`：不照 surfaces 裁，影子看得全。
 */
export const floatScript = ({ src, follows, inset = { top: 0, bottom: 0 } }) => `(() => {
  window.__float?.frame.remove();
  const frame = document.createElement('iframe');
  frame.sandbox = 'allow-scripts';
  frame.popover = 'manual';
  frame.style.cssText = 'position:fixed;inset:auto;margin:0;padding:0;border:0;background:transparent;overflow:hidden';
  const mine = window.__float = { frame, rect: { x: innerWidth - 176, y: innerHeight - 216, width: 160, height: 200 }, surfaces: null, calls: [], closed: false, drag: null, at: null, released: null };
  const visible = () => ({ x: 0, y: ${inset.top}, width: innerWidth, height: innerHeight - ${inset.top + inset.bottom} });
  const screens = () => [{ frame: { x: 0, y: 0, width: innerWidth, height: innerHeight }, visible: visible(), main: true }];
  const draw = () => {
    const { x, y, width, height } = mine.rect;
    Object.assign(frame.style, { left: x + 'px', top: y + 'px', width: width + 'px', height: height + 'px' });
    const [one] = mine.surfaces ?? [{ x: 0, y: 0, width, height }];
    // 一处都没报时不裁（真机也不裁）：整个裁掉的话，浏览器会停掉框里的画图。
    frame.style.clipPath = mine.showAll || !one ? 'none' : 'inset(' + [one.y, width - one.x - one.width, height - one.y - one.height, one.x].map((n) => n + 'px').join(' ') + ')';
    frame.style.pointerEvents = one ? 'auto' : 'none';
  };
  mine.bare = (on) => { mine.showAll = on; draw(); };
  mine.turned = () => frame.contentWindow.postMessage({ codaView: 'event', name: 'screens', value: { screens: screens(), frame: mine.rect } }, '*');
  // 客户端自己跟着手指走：窗口可以出去的只有透明边（insets）。
  mine.pointer = (x, y) => {
    mine.at = { x, y };
    const d = mine.drag;
    if (!d) return;
    const v = visible(), i = d.insets ?? {}, n = (k) => i[k] ?? 0;
    mine.rect = { ...mine.rect, x: Math.max(v.x - n('left'), Math.min(x - d.x, v.x + v.width - d.width + n('right'))), y: Math.max(v.y - n('top'), Math.min(y - d.y, v.y + v.height - d.height + n('bottom'))) };
    draw();
  };
  mine.lift = () => { if (mine.drag) mine.released = mine.drag.id; mine.drag = null; mine.at = null; };
  const answer = (method, params) => {
    if (method === 'screens') return screens();
    if (method === 'layout') { mine.surfaces = params.surfaces; draw(); return null; }
    if (method === 'close') { mine.closed = true; frame.remove(); return null; }
    if (method !== 'place') return null;
    const { drag, ...rect } = params.rect ?? {};
    if (drag && ${Boolean(follows)}) {
      if (drag.end && drag.end === mine.released) { mine.released = null; return { ...mine.rect, drag: drag.end, cancelled: false }; }
      if (!drag.end && mine.at) { mine.drag = drag; mine.pointer(mine.at.x, mine.at.y); return { ...mine.rect, drag: drag.id, cancelled: false }; }
      return mine.rect;
    }
    if (mine.drag || mine.released) return mine.rect;
    mine.rect = { ...mine.rect, ...rect };
    draw();
    return mine.rect;
  };
  addEventListener('message', (event) => {
    const data = event.data;
    if (event.source !== frame.contentWindow || data?.codaView !== 'call') return;
    mine.calls.push([data.method, data.params]);
    const value = answer(data.method, data.params);
    if (!mine.closed) event.source.postMessage({ codaView: 'reply', id: data.id, value }, '*');
  });
  frame.src = ${JSON.stringify(src)};
  document.documentElement.append(frame);
  draw();
  frame.showPopover();
})()`;

/**
 * 等一件事时，隔了 `gap` 毫秒才又看一次，算用掉多少：最多算 `every`（本来隔多久看一次）加四分之一秒。机器卡住的那一下（换页、被别的活压住）
 * 页面和测试台一起停着，看一次能隔几秒，照实算会把等的次数一下用光。
 */
export const spent = (gap, every) => Math.min(gap, every + 250);

/**
 * 把模块回答的响应体 `body` 交给页面的响应 `res`。`holdOver`：事件流压末尾的界线（字节），不压为 null；其余是记数和开关。
 */
export async function relay(body, res, { holdOver = null, flushIgnored = () => false, onHeld = () => {}, onSwallowed = () => {}, onReleased = () => {} } = {}) {
  // 调用方断开时取消读取，下面的循环随即结束，不靠处理函数自己收尾。
  // Mac 跑法的事件流压末尾：读到的一块就是模块的一次写出（enqueue）。超过 holdOver 字节的，交出前 holdOver 字节，其余的压住；
  // 压住时排一个 setImmediate，在它之前读到的块是同一个宏任务里紧跟着写的（模块同步写的、之后微任务里写的都在这之前读到），接在压着的后面；
  // 之后读到的第一块是单独的写出（冲刷块、心跳、下一条事件：模块的计时器回调都在 setImmediate 之后），先把压着的交给页面，再照常处理这一块。
  // flushIgnored（压住那一刻为真）时，压着的只由心跳放出：冲刷块和别的事件都接着压住（每接一块又开一个同样的宏任务窗口）。
  // 心跳是不紧跟在事件后面的 ping（紧跟在事件后的 ping 是冲刷块）。流结束时压着的照常交出。
  const reader = body.getReader();
  let held = null; // 压着的块
  let sameTask = false; // 压住（或接住）的那次写出所在的宏任务还没过去
  let onlyHeartbeat = false; // 这次压住的只由心跳放出
  let afterPing = true; // 上一块是 ping
  let pingsInTask = 0; // 这次压住时当作同一个宏任务接住的 ping（应为 0：冲刷块、心跳都是单独的写出）
  const take = (chunk) => {
    held.push(chunk);
    sameTask = true;
    setImmediate(() => { sameTask = false; });
  };
  const release = (by) => {
    for (const chunk of held) res.write(chunk);
    held = null;
    onReleased({ at: Date.now(), by, pingsInTask });
  };
  res.on('close', () => reader.cancel().catch(() => {}));
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const text = Buffer.from(value).toString('utf8');
      const ping = text === PING || /^\{"type":"ping","at":\d+\}\n$/.test(text); // 连上时的第一个带着位置
      const heartbeat = ping && afterPing;
      afterPing = ping;
      if (held && sameTask) {
        held.push(value);
        if (ping) pingsInTask += 1;
        continue;
      }
      if (held && onlyHeartbeat && !heartbeat) {
        onSwallowed();
        take(value);
        continue;
      }
      if (held) release(onlyHeartbeat ? 'heartbeat' : ping ? 'ping' : 'event');
      if (holdOver !== null && value.byteLength > holdOver) {
        res.write(value.subarray(0, holdOver));
        held = [];
        pingsInTask = 0;
        take(value.subarray(holdOver));
        onlyHeartbeat = flushIgnored();
        onHeld();
      } else {
        res.write(value);
      }
    }
  } catch {
    // 处理函数以出错终止了响应体（调用方断开）。
  }
  if (held && !res.destroyed) release('end');
  res.end();
}

/** 模块起进程（平台的 `coda.spawn`）：本机真起一个，把手的形状同平台。诊断里「算图能不能用」要它。 */
export async function spawnHere(command, args = [], options = {}) {
  const child = spawn(command, args, { cwd: options.cwd, env: { ...process.env, ...options.env }, stdio: 'pipe' });
  const exited = new Promise((resolve) => child.once('close', (code, signal) => resolve({ code, signal })));
  await new Promise((resolve, reject) => child.once('spawn', resolve).once('error', reject));
  child.stdin.on('error', () => {});
  return { pid: child.pid, stdin: child.stdin, stdout: child.stdout, stderr: child.stderr, exited, kill: (signal = 'SIGTERM') => void child.kill(signal) };
}
