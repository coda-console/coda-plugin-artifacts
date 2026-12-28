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

/** 回答 { ok, detail }，不抛错。`script`、`timeoutMs` 只给测试用。 */
export async function checkImaging(host, { script = CHILD, timeoutMs = TIMEOUT_MS } = {}) {
  const started = performance.now();
  let child;
  try {
    child = await host.spawn(process.execPath, [script]);
  } catch (error) {
    return no(`起不了进程（${error?.code ?? error?.name ?? '原因不明'}）`);
  }
  child.stderr.resume(); // 两条输出都要读走
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve(null);
    }, timeoutMs);
  });
  const done = Promise.all([text(child.stdout), child.exited]).catch(() => undefined);
  const got = await Promise.race([done, late]);
  clearTimeout(timer);
  if (got === null) return no(`进程 ${timeoutMs / 1000} 秒没有回答，已停掉`);
  if (!got) return no('进程半路被收掉了');
  const [said, { code, signal }] = got;
  const ending = signal ? `信号 ${signal}` : `退出码 ${code}`;
  let result;
  try {
    result = JSON.parse(said.trim().split('\n').at(-1));
  } catch {
    return no(`进程没给结果就退了（${ending}）`);
  }
  if (!result?.ok) return no(String(result?.reason ?? '原因不明'));
  // 说了能用，收尾时却崩了、被停了（这时 code 是 null）：不算能用。
  if (code !== 0) return no(`进程说能用，却没有正常退出（${ending}）`);
  return { ok: true, detail: `能用（起进程、画中文字、存成 JPG 再读回来，共 ${Math.round(performance.now() - started)} 毫秒）` };
}

/** `GET /check` → { ok, detail }。连着问几次只起一个进程。 */
export function imagingHandler(host) {
  let running = null;
  return async (request) => {
    const url = new URL(request.url);
    if (request.method !== 'GET' || url.pathname !== '/check') return failure(new BufferError('not_found', '没有这个地址'));
    running ??= checkImaging(host).finally(() => (running = null));
    return json(await running);
  };
}
