// 框里那只手（vendor/open-artifacts/packages/editor-kit/src/frame/inside.ts）在真的浏览器里跑一遍：指一处、贴着走、不碰网页、当场换、快不快。
// 用法：node scripts/harness-inside.mjs [--webkit] [--touch] [--insecure] [几步的名字…]。默认 Chrome；--insecure 不是安全上下文，和真客户端一样（只有 Chrome）；--webkit 用系统的 WebKit（现编一个小程序，只在 macOS 上）；--touch 用手指（只有 Chrome）。
// HAND=<文件> 测那一份打包好的脚本，不给就把源码拼起来测。
import { createServer } from 'node:http';
import { chrome, webkit } from './inside-browsers.mjs';
import { pageOf } from './inside-page.mjs';
import { handScript } from './inside-script.mjs';
import { readInside } from '../vendor/open-artifacts/packages/editor-kit/src/frame/inside-talk.ts';

const flags = new Set(process.argv.slice(2).filter((one) => one.startsWith('--')));
const only = process.argv.slice(2).filter((one) => !one.startsWith('--'));
const touch = flags.has('--touch');
const STEPS = ['贴着走', '不挂到别的上', '不挂到别的上 2', '不挂到别的上 3', '指一处', '标记点得到', '不碰网页', '选中的字', '滚过去', '带人过去只滚人滚得动的', '外面在写', '当场换', '快不快', '网页整个重写', '改写了浏览器的方法', '手指', '空处', '一圈一圈', '跟着那一点', '跟着那一点 2', '跟着那一点 3', '看穿盖层', '连着指', '嵌着的网页', '几个字', '点在圈里', '划和空处', '没写body', '没写body 2', '开始用网页'];
const FINE = new Set(['空处', '一圈一圈', '跟着那一点', '看穿盖层', '连着指', '几个字', '点在圈里', '划和空处', '开始用网页']); // 在另一页上（inside-fine.mjs）
const MOUSE = new Set(['选中的字', '外面在写', '带人过去只滚人滚得动的', '指一处', '连着指', '开始用网页']); // 有悬停、拖选、焦点的只用鼠标跑
const FINGER = new Set(['手指', '划和空处']); // 只用手指跑

const hand = await handScript();
const few = await handScript('inside-few.ts', 'few');
const band = await handScript('inside-band.ts', 'band');
// 客户端给隔离框的规矩：只有内联的能跑，不连别的地方。
const POLICY = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; frame-src 'none'; base-uri 'none'; form-action 'none'";
const server = createServer((request, response) => {
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': POLICY });
  response.end(pageOf(hand, { few, band, hostile: request.url.includes('hostile'), fineOne: request.url.includes('fine'), bare: request.url.includes('half') ? 'half' : request.url.includes('bare') }));
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const HOST = flags.has('--insecure') ? 'coda-harness.test' : '127.0.0.1';
const url = (name, part) => `http://${HOST}:${server.address().port}/${name === '改写了浏览器的方法' ? '?hostile' : FINE.has(name) ? '?fine' : name === '没写body' ? (part === '2' ? '?half' : '?bare') : ''}`;

const steps = STEPS.filter((one) => (only.length === 0 || only.includes(one.split(' ')[0])) && (touch || !FINGER.has(one)) && !(touch && MOUSE.has(one)));
let bad = 0;
let said = 0;
const started = Date.now();
/** 跑一步，跑完就打印。 */
async function run(browser, step) {
  const [name, part = '1'] = step.split(' ');
  const page = await browser.open(url(name, part));
  await page.evaluate(`void (window.__result = null, __run(${JSON.stringify(name)}, ${Number(part) - 1}))`);
  let result;
  for (const end = Date.now() + 60_000; !result && Date.now() < end;) {
    const { want, done } = JSON.parse(await page.evaluate('JSON.stringify({ want: window.__want, done: window.__result })'));
    if (want) {
      await page.act(want);
      await page.evaluate('void __did()');
    } else if (done) result = done;
    else await new Promise((next) => setTimeout(next, 5));
  }
  result ??= { bad: ['一分钟没跑完'], note: '' };
  // 手说的每一句都要过得了框外的那道核对（readInside）：真话被当成不对的丢掉，别处只看得到「没反应」。
  const every = JSON.parse(await page.evaluate("JSON.stringify(window.__test.every)"));
  const odd = every.filter((one) => !readInside(one));
  if (odd.length > 0) result.bad.push(`${odd.length} 句框外会当成不合形状丢掉：${odd.slice(0, 3).map((one) => JSON.stringify(one).slice(0, 300)).join('；')}`);
  said += every.length;
  console.log([`${result.bad.length === 0 ? '过' : '不过'}  ${step}${result.note ? `：${result.note}` : ''}`, ...result.bad.map((one) => `    ${one}`)].join('\n'));
  bad += result.bad.length;
  await page.close();
}
const browser = await (flags.has('--webkit') ? webkit() : chrome({ touch, launch: { args: [`--host-resolver-rules=MAP ${HOST} 127.0.0.1`] } }));
try {
  // Chrome 里几页一起跑；看快慢、看惯性的最后单独跑。WebKit 只有一个窗口，挨个来。
  const ALONE = ['划和空处', '开始用网页', '快不快'];
  const queue = steps.filter((one) => !ALONE.includes(one));
  await Promise.all(Array.from({ length: flags.has('--webkit') ? 1 : 4 }, async () => {
    while (queue.length > 0) await run(browser, queue.shift());
  }));
  for (const step of ALONE) if (steps.includes(step)) await run(browser, step);
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
console.log(`手一共说了 ${said} 句，都拿去核对过形状`);
console.log(`${bad === 0 ? '全过' : `${bad} 处不对`}，${Math.round((Date.now() - started) / 1000)} 秒`);
process.exitCode = bad === 0 ? 0 : 1;
