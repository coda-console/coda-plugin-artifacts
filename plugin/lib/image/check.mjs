// 诊断里「算图能不能用」（服务 imaging，只在人打开诊断面板时问）：起一个子进程（check-child.mjs）画一小块图，拿它的一句话。
// 没人问就不起进程；算图用的库只在子进程里载入。
import { text } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { BufferError } from '../errors.mjs';
import { failure, json } from '../service.mjs';

const CHILD = fileURLToPath(new URL('./check-child.mjs', import.meta.url));
/** 比视图等回答的时限短（view/host/probes.mjs）：卡住了也由模块说清楚。 */
const TIMEOUT_MS = 12_000;

const no = (reason) => ({ ok: false, detail: `不能用：${reason}` });

/** 等进程说完、退掉。说了能用、又正常退出才回答 null，不然回答为什么不能用。 */
async function trouble(child) {
  child.stderr.resume(); // 两条输出都要读走
  let said, code, signal;
  try {
    [said, { code, signal }] = await Promise.all([text(child.stdout), child.exited]);
  } catch {
    return no('进程半路被收掉了');
  }
  const ending = signal ? `信号 ${signal}` : `退出码 ${code}`;
  let result;
  try {
    result = JSON.parse(said.trim().split('\n').at(-1));
  } catch {
    return no(`进程没给结果就退了（${ending}）`);
  }
  if (!result?.ok) return no(String(result?.reason ?? '原因不明'));
  // 说了能用，收尾时却崩了、被停了（这时 code 是 null）。
  return code === 0 ? null : no(`进程说能用，却没有正常退出（${ending}）`);
}

/** 回答 { ok, detail }，不抛错。时限从叫平台起进程那一刻算起。`script`、`timeoutMs` 只给测试用。 */
export async function checkImaging(host, { script = CHILD, timeoutMs = TIMEOUT_MS } = {}) {
  const started = performance.now();
  let child, timer;
  let over = false; // 到时限了
  // 叫、等、收都在这一段里：平台当场抛错和过后才说不行，是同一条出路；到时限以后才起来的，也由它收掉。
  const check = async () => {
    try {
      child = await host.spawn(process.execPath, [script]);
    } catch (error) {
      return no(`起不了进程（${error?.code ?? error?.name ?? '原因不明'}）`);
    }
    if (over) child.kill('SIGKILL');
    return (await trouble(child)) ?? { ok: true, detail: `能用（起进程、画中文字、存成 JPG 再读回来，共 ${Math.round(performance.now() - started)} 毫秒）` };
  };
  const late = new Promise((resolve) => {
    timer = setTimeout(() => {
      over = true;
      resolve(no(child ? `进程 ${timeoutMs / 1000} 秒没有回答，已停掉` : `等了 ${timeoutMs / 1000} 秒，进程还没起来`));
      child?.kill('SIGKILL');
    }, timeoutMs);
  });
  return Promise.race([check(), late]).finally(() => clearTimeout(timer));
}

/** `GET /check` → { ok, detail }。连着问几次只起一个进程。`options` 只给测试用。 */
export function imagingHandler(host, options) {
  let running = null;
  return async (request) => {
    const url = new URL(request.url);
    if (request.method !== 'GET' || url.pathname !== '/check') return failure(new BufferError('not_found', '没有这个地址'));
    running ??= checkImaging(host, options).finally(() => (running = null));
    return json(await running);
  };
}
