// 调插件模块的服务（coda.serve）：视图里的地址是 coda-view://service/<服务>/<路径>，请求体和回答都是 JSON（docs/module-api.md）。
// 地址一律用字符串传给 fetch（测试台的桥只改写字符串地址）。
// POST 的请求体是 JSON 文本，但不设 content-type（按 text/plain 发）：视图的来源不透明，设成 application/json 就不是「简单请求」，
// 浏览器要先发 OPTIONS 预检；模块按 JSON 解析请求体，不看 content-type。

export const SERVICE = 'coda-view://service/';

/**
 * 模块回答的错误：code 是模块的错误码（docs/module-api.md 第 4 节），conflict 另带 paths。连不上模块时 code 为 unavailable。
 * unknown 为真表示请求的结果不明（可能已经做了，只是回答没到）、可以原样重发：没收到回答（fetch 失败）、回答成功但正文读不出（读到一半断了、解析不了）、
 * 5xx 而不是模块的回答（正文里没有模块的错误码：桥接层、平台可能拿自己的错误换掉了模块的回答），或模块自己回答 unavailable。
 * 别的失败为假：模块带着别的错误码回答的；4xx 而不是模块的回答（平台拒收，没到模块）；要交的内容没读出来（code 为 unread，压根没发）。
 * said 为真：是模块自己回答的（带着它的错误码）。
 * noEcho 为真：模块叫了助手、没听到回音（它可能已经收到了）；undelivered、unrecorded：几组一起交、都没成而原因不一样时，每条各是哪一样。
 */
export class ServiceError extends Error {
  constructor(code, message, paths) {
    super(message);
    this.name = 'ServiceError';
    this.code = code;
    if (paths) this.paths = paths;
  }
}

/** 回答失败时转成 ServiceError。 */
export async function failureOf(response) {
  const error = (await response.json().catch(() => null))?.error;
  const unknown = typeof error?.code === 'string' ? error.code === 'unavailable' : response.status >= 500;
  return Object.assign(new ServiceError(error?.code ?? 'unavailable', error?.message ?? `插件出错了（HTTP ${response.status}）`, error?.paths), { unknown, status: response.status, said: typeof error?.code === 'string' }, error?.unexpected ? { unexpected: true } : {}, error?.noEcho === true ? { noEcho: true } : {}, error?.undelivered ? { undelivered: error.undelivered } : {}, error?.unrecorded ? { unrecorded: error.unrecorded } : {}, typeof error?.say === 'string' && error.say ? { say: error.say } : {});
}

/** 给人看的那句：没听到准话时是 `words`；模块自己说了什么（包括 internal：「已送达，但没能记下」），照它的原话。 */
export const orUnsure = (error, words) => (unheard(error) && !error.said ? Object.assign(error, { message: words }) : error);
/** 没听到准话：可能做了，只是不知道。模块说了 unavailable 的是准话（没送到、现在不行）；internal 不是，可能是做完以后才抛的。 */
export const unheard = (error) => error.code === 'internal' || (error.unknown === true && !error.said);

// 浏览器自己的话（Failed to fetch、Load failed 之类）不写给人看，留在 cause 里。
// 解析报错带着一截回答的原文，不接。
const because = (error) => (error?.name !== 'SyntaxError' && /[\u4e00-\u9fff]/.test(error?.message ?? '') ? `：${error.message}` : '');
const unknown = (said, error) => Object.assign(new ServiceError('unavailable', `${said}${because(error)}`), { unknown: true, cause: error });

/**
 * `path`：服务名开头的路径，如 `files/open`。给了 `body` 就 POST。`signal`：中止这次请求（中止后以 unavailable 失败）。
 * `limit`：连回答的正文一起，最多等这么久（毫秒）。到点就中止，按结果不明失败，错误另带 timedOut；外面 `signal` 中止的不带。
 */
export function call(path, body, { signal, limit } = {}) {
  return exchange(path, body === undefined ? undefined : JSON.stringify(body), { signal, limit, read: asJson });
}

/** 回答怎么读：JSON、一串字节。 */
export const asJson = (response) => response.json();
export const asBytes = async (response) => new Uint8Array(await response.arrayBuffer());

/** 和 `call` 一样，只是请求体是字节（给 Blob 的，见 bytesOf），回答照 `read(response)` 读。回答读不出也是结果不明。 */
export function exchange(path, body, { signal, limit, read }) {
  // 不带时限的原样还，不多包一层：成了、没成都不晚到。
  return limit === undefined ? ask(path, body, signal, read) : within(limit, path, body, signal, read);
}

async function within(limit, path, body, signal, read) {
  const own = new AbortController();
  let timedOut = false;
  const stop = () => own.abort(signal.reason);
  const timer = setTimeout(() => {
    timedOut = true;
    own.abort(new Error(`${limit / 1000} 秒没有回答`));
  }, limit);
  signal?.addEventListener('abort', stop);
  if (signal?.aborted) stop();
  try {
    return await ask(path, body, own.signal, read);
  } catch (error) {
    throw timedOut && error.unknown && !signal?.aborted ? Object.assign(error, { timedOut }) : error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

/**
 * Blob 读成字节再发：WebKit 在自定义地址（coda-view:）上不交 Blob 请求体，对方收到空的，也不报错。请求体因此只有两种：文字、字节。
 * 读不出（文件刚被挪走之类）、没读完就中止了：一个字节都没发出去，不是结果不明，上面不该当成能原样重发的。
 */
async function bytesOf(blob, signal) {
  let stop;
  try {
    signal?.throwIfAborted();
    const stopped = new Promise((_, reject) => signal?.addEventListener('abort', (stop = () => reject(signal.reason))));
    return await Promise.race([blob.arrayBuffer(), stopped]);
  } catch (error) {
    throw Object.assign(new ServiceError('unread', '要交的内容没读出来，没发出去'), { unknown: false, cause: error });
  } finally {
    signal?.removeEventListener('abort', stop);
  }
}

async function ask(path, body, signal, read) {
  if (body instanceof Blob) body = await bytesOf(body, signal);
  let response;
  try {
    response = await fetch(SERVICE + path, { ...(body === undefined ? {} : { method: 'POST', body }), signal });
  } catch (error) {
    throw unknown('连不上插件', error);
  }
  if (!response.ok) throw await failureOf(response);
  try {
    return await read(response);
  } catch (error) {
    throw unknown('读不出插件的回答', error);
  }
}
